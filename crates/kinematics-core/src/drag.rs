//! Drag solving (plan §9.6): move a point on a body toward a target while keeping every joint
//! equation satisfied. Drivers are released during a drag (their rows are not used); the
//! result reports the driver coordinates at the new pose so the caller can update its inputs.
//!
//! Each iteration minimises `‖p(q) − target‖² + λ‖δ‖²` over steps `δ = N α` in the null space
//! `N` of the joint Jacobian (from its SVD), i.e. a Levenberg-damped Gauss–Newton step that
//! cannot leave the constraint manifold to first order. The step is capped, applied, and then
//! corrected back onto `Φ = 0` with Newton. A step is accepted only if the correction converges
//! and the distance to the target decreases; otherwise it is halved. If the target is out of
//! reach the point ends as close as it can get, and the status says so. Constraints are never
//! violated to follow the cursor.

use nalgebra::{DMatrix, DVector};

use crate::constraints::{coord_value, pose_of, world_point};
use crate::error::SolverError;
use crate::model::{BodyIdx, CompiledModel, JointCoord};
use crate::rope::{self, RopeTurns};
use crate::solver::{Factor, SolveOptions, SolveStatus, check_len, chord, diagnose, newton, scaled_jacobian, scaling};

#[derive(Debug, Clone, PartialEq)]
pub struct DragTarget {
    /// The moving body being dragged.
    pub body: String,
    /// The grabbed point in that body's local frame (m).
    pub point: [f64; 2],
    /// Where the point should go (world, m).
    pub target: [f64; 2],
}

#[derive(Debug, Clone, PartialEq)]
pub struct DragResult {
    pub q: Vec<f64>,
    /// Joint equations only (drivers released). `converged` means the constraints hold.
    pub status: SolveStatus,
    /// The point reached the target (within the position tolerance).
    pub reached: bool,
    /// Nothing more to do for this target: reached, or no allowed motion gets closer. When
    /// false the per-call work cap was hit; calling again with the same target continues.
    pub settled: bool,
    /// Remaining distance from the point to the target (m).
    pub distance: f64,
    /// Driver coordinates at the result, in driver order.
    pub inputs: Vec<f64>,
}

fn point_and_error(model: &CompiledModel, q: &[f64], b: BodyIdx, p: [f64; 2], target: [f64; 2]) -> [f64; 2] {
    let (x, y, th) = pose_of(model, q, b);
    let w = world_point(x, y, th, p);
    [w[0] - target[0], w[1] - target[1]]
}

/// Driver coordinate values at pose `q`, in driver order.
pub fn driver_inputs(model: &CompiledModel, q: &[f64]) -> Vec<f64> {
    model
        .driver_joint
        .iter()
        .map(|&ji| {
            model.joints[ji]
                .coord
                .map_or(f64::NAN, |c: JointCoord| coord_value(model, q, c))
        })
        .collect()
}

pub fn drag_solve(
    model: &CompiledModel,
    current: &[f64],
    drag: &DragTarget,
    opts: &SolveOptions,
) -> Result<DragResult, SolverError> {
    let n = model.n_coords();
    check_len("current pose", n, current.len())?;
    let body = match model.body(&drag.body) {
        Some(BodyIdx::Moving(i)) => i,
        Some(BodyIdx::Ground) => return Err(SolverError::InvalidModel("the ground body cannot be dragged".into())),
        None => {
            return Err(SolverError::InvalidModel(format!(
                "drag references unknown body '{}'",
                drag.body
            )));
        }
    };
    let bidx = BodyIdx::Moving(body);
    let finite = current
        .iter()
        .chain(&drag.point)
        .chain(&drag.target)
        .all(|v| v.is_finite());
    if !finite {
        let status = SolveStatus::empty("Not moved: the drag contains a non-finite value.".into());
        return Ok(DragResult {
            settled: true,
            q: current.to_vec(),
            status,
            reached: false,
            distance: f64::NAN,
            inputs: driver_inputs(model, current),
        });
    }
    let sc = scaling(model);
    let l = model.char_length;
    let rows = model.n_joint_rows;
    let tol = opts.residual_tol * l;
    let mut q = current.to_vec();
    // Driver rows are not used; the residual routine still needs a value per input.
    let free = vec![0.0; model.n_inputs()];

    // Start from a pose that satisfies the joints.
    let mut turns = RopeTurns::at(model, current);
    let mut out = newton(model, &sc, rows, &free, &mut q, &mut turns, opts, opts.max_iterations);
    let mut iterations = out.iterations;
    if !out.converged || rope::problem(model, &q, &turns).is_some() {
        let mut status = diagnose(model, &sc, rows, &q, &turns, &out, opts);
        status.message = format!(
            "Not moved: the current pose does not satisfy the joints. {}",
            status.message
        );
        let e = point_and_error(model, current, bidx, drag.point, drag.target);
        return Ok(DragResult {
            settled: true,
            q: current.to_vec(),
            status,
            reached: false,
            distance: e[0].hypot(e[1]),
            inputs: driver_inputs(model, current),
        });
    }

    let mut j = DMatrix::zeros(rows, n);
    let mut e = point_and_error(model, &q, bidx, drag.point, drag.target);
    let mut dist = e[0].hypot(e[1]);
    // One factorisation of the joint Jacobian gives the null space and the corrector (chord
    // iterations). A pointer moves little between frames, so it is reused across iterations and
    // refreshed only when a step had to be cut back or failed with a stale factorisation.
    let mut fac: Option<Factor> = None;
    let mut basis = DMatrix::identity(n, n);
    let mut fresh = false;
    let mut refresh = true;
    let mut settled = false;
    for _ in 0..opts.drag_iterations {
        if dist <= tol {
            settled = true;
            break;
        }
        if refresh && rows > 0 {
            scaled_jacobian(model, &sc, &q, &mut j);
            let Some(f) = Factor::new(&j) else { break };
            basis = f.null_space(opts.rank_rel_tol);
            fac = Some(f);
            fresh = true;
        }
        let k = basis.ncols();
        if k == 0 {
            settled = true;
            break; // locked: nothing can move
        }
        // ∂(error / L)/∂z for the grabbed point (z = scaled coordinates).
        let (_, _, th) = pose_of(model, &q, bidx);
        let (s, c) = th.sin_cos();
        let bp = [
            -s * drag.point[0] - c * drag.point[1],
            c * drag.point[0] - s * drag.point[1],
        ];
        let mut jp = DMatrix::zeros(2, n);
        jp[(0, 3 * body)] = 1.0;
        jp[(1, 3 * body + 1)] = 1.0;
        jp[(0, 3 * body + 2)] = bp[0] / l;
        jp[(1, 3 * body + 2)] = bp[1] / l;
        let a = &jp * &basis;
        let es = DVector::from_vec(vec![e[0] / l, e[1] / l]);
        let mut lhs = a.transpose() * &a;
        for d in 0..k {
            lhs[(d, d)] += opts.drag_lambda;
        }
        let rhs = -(a.transpose() * &es);
        // Stationary: no allowed motion reduces the distance (closest reachable point).
        if rhs.norm() <= opts.drag_stationary_tol * a.norm() * es.norm() {
            settled = true;
            break;
        }
        let Some(alpha) = lhs.lu().solve(&rhs) else { break };
        let mut dz = &basis * alpha;
        let norm = dz.norm();
        if norm < 1e-14 {
            settled = true;
            break; // no direction reduces the distance: as close as it gets
        }
        if norm > opts.drag_max_step {
            dz *= opts.drag_max_step / norm;
        }
        let mut accepted = false;
        let mut cut = false;
        for attempt in 0..5 {
            cut = attempt > 0;
            let mut qt: Vec<f64> = (0..n).map(|c| q[c] + sc.col_d[c] * dz[c]).collect();
            let mut tt = turns.clone();
            // Chord only: a failure means the step went too far (or the factorisation is
            // stale, which the outer loop handles by refreshing once). At a fold, where the
            // mechanism cannot go further, full Newton fallbacks would only waste the frame.
            let mut o = match &fac {
                Some(f) => chord(model, &sc, f, &free, &mut qt, &mut tt, opts),
                None => newton(model, &sc, rows, &free, &mut qt, &mut tt, opts, 1),
            };
            // Across a path corner the Jacobian jumps and no reused factorisation can correct
            // the step: re-linearise (only models with such a corner pay for this).
            if !o.converged && model.has_corners {
                iterations += o.iterations;
                qt = (0..n).map(|c| q[c] + sc.col_d[c] * dz[c]).collect();
                tt = turns.clone();
                let max = opts.corrector_iterations;
                o = newton(model, &sc, rows, &free, &mut qt, &mut tt, opts, max);
            }
            iterations += o.iterations;
            // A rope that would have to push or run through a pulley stops the part there.
            if o.converged && rope::problem(model, &qt, &tt).is_none() {
                let et = point_and_error(model, &qt, bidx, drag.point, drag.target);
                let dt = et[0].hypot(et[1]);
                if dt < dist {
                    q = qt;
                    turns = tt;
                    e = et;
                    dist = dt;
                    out = o;
                    accepted = true;
                    break;
                }
            }
            dz *= 0.5;
        }
        if !accepted {
            if fresh {
                settled = true;
                break; // even a fresh factorisation finds no better pose: as close as it gets
            }
            refresh = true;
            continue;
        }
        fresh = false;
        refresh = cut;
    }
    out.iterations = iterations;
    let reached = dist <= tol.max(1e-9 * l);
    settled |= reached;
    let mut status = diagnose(model, &sc, rows, &q, &turns, &out, opts);
    status.message = if reached {
        format!("Moved to the target. {}", status.message)
    } else if !settled {
        format!(
            "Moving towards the target ({:.3} mm to go). {}",
            dist * 1000.0,
            status.message
        )
    } else {
        format!(
            "Target out of reach: moved as close as possible ({:.3} mm away). {}",
            dist * 1000.0,
            status.message
        )
    };
    Ok(DragResult {
        settled,
        inputs: driver_inputs(model, &q),
        q,
        status,
        reached,
        distance: dist,
    })
}
