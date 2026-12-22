//! Sampling with branch continuity (plan §9.5).
//!
//! The caller gives the driver inputs at each output sample (it evaluates the driver laws).
//! Between consecutive samples the inputs are interpolated linearly, which only shapes the
//! intermediate continuation steps: every output pose is solved exactly at its own inputs.
//!
//! Each step is predictor–corrector: predict with `q + q_t Δt`, where `Φ_q q_t = Δu` (driver
//! rows), then correct with a few Newton iterations. A step is accepted only if the corrector
//! converges within `corrector_iterations` and the correction is at most `corrector_ratio`
//! times the prediction (or, for a path joint, the step passes a corner of its path, where the
//! tangent prediction cannot be right); otherwise the step is halved, at most `max_halvings`
//! times.
//!
//! A step that needs more than a small correction is also halved a few times, though it would
//! pass: next to a dead point the motion bends sharply, and a coarse sample interval could
//! otherwise step right over a stretch of inputs the mechanism cannot reach.
//!
//! Branch monitoring: while the system is fully determined (rank = number of coordinates), the
//! orientation of the Jacobian's columns is compared between consecutive accepted poses: the
//! sign of its determinant when it is square, and of `det(Q₀ᵀ Q₁)` for the orthonormal bases of
//! its column space when there are more equations than coordinates. It flips where the path
//! crosses a singular configuration, where branches meet; the sampler stops there and marks the
//! rest invalid instead of continuing on a branch it cannot vouch for. With redundant equations
//! a large step can also turn the column space that far without any singularity, so a flip only
//! counts once it persists in the smallest step. A condition estimate above
//! `singular_condition` also stops it.
//!
//! Ropes: their turns are followed from pose to pose. A run that swings round by half a turn in
//! one step has stops moving on arcs, which the straight prediction misses by far: such steps are
//! halved, so no turn is lost. A step that ends where no rope can lie (stops overlapping, a
//! pulley the rope has left; see rope.rs) stops the sampler like a pose that cannot be reached.

use nalgebra::{DMatrix, DVector};

use crate::constraints::{gamma, velocity_rhs};
use crate::error::SolverError;
use crate::model::CompiledModel;
use crate::rope::{self, RopeTurns};
use crate::solver::{
    BranchEvent, Factor, LimitViolation, Scaling, SolveOptions, SolveStatus, check_len, chord, limit_violations,
    newton, scaled_jacobian, scaling, si_residual, solve_from,
};

/// Validity code of each sample.
pub const SAMPLE_VALID: u8 = 0;
/// Solved, but a range limit is violated.
pub const SAMPLE_LIMIT: u8 = 1;
/// Not solved (sampling stopped before or at this sample).
pub const SAMPLE_UNSOLVED: u8 = 2;

/// A step whose correction is more than this part of its prediction is halved, down to
/// [`BEND_MIN_STEP`] of a sample interval, before `corrector_ratio` decides about it: the motion
/// bends within the step, and may do so round a stretch that cannot be reached.
const BEND_RATIO: f64 = 0.05;
const BEND_MIN_STEP: f64 = 1.0 / 32.0;
/// Most the rate may fall within one step. Moving off a dead point it goes as `1/√x`, for which
/// `corrector_ratio` allows no more than a factor of 3.
const RATE_DROP: f64 = 4.0;

#[derive(Debug, Clone, PartialEq, Default)]
pub struct SampleSpec {
    /// Driver inputs at each sample, row-major `steps × n_inputs`.
    pub inputs: Vec<f64>,
    /// Optional `du/ds` at each sample (`steps × n_inputs`): velocities are returned when given.
    pub input_rates: Option<Vec<f64>>,
    /// Optional `d²u/ds²` at each sample: accelerations are returned when given (needs rates).
    pub input_accels: Option<Vec<f64>>,
    /// Stop at the first limit violation (study `onInvalid: "stop"`); otherwise continue.
    pub stop_on_limit: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SampleResult {
    /// Poses, row-major `steps × n_coords`; `NaN` rows for unsolved samples.
    pub q: Vec<f64>,
    /// Velocities `dq/ds` when input rates were given (same layout; `NaN` where unsolved).
    pub qd: Option<Vec<f64>>,
    /// Accelerations `d²q/ds²` when input accelerations were given.
    pub qdd: Option<Vec<f64>>,
    /// One code per sample: `SAMPLE_VALID`, `SAMPLE_LIMIT` or `SAMPLE_UNSOLVED`.
    pub codes: Vec<u8>,
    /// First sample that was not solved, if sampling stopped early.
    pub stopped_at: Option<usize>,
    /// Summary: `converged` means every sample was solved; `branchEvent` says why it stopped.
    pub status: SolveStatus,
}

/// Which way round the columns of a full-column-rank Jacobian lie, compared from pose to pose.
enum Orientation {
    /// As many equations as coordinates: the sign of the determinant.
    Square(f64),
    /// More equations: an orthonormal basis of the column space, `J = Q R`, and `sign det R`.
    Tall { q: DMatrix<f64>, sign: f64 },
}

/// Sign of a square matrix's determinant (0 when exactly singular), without forming it: the
/// product of many pivots can underflow.
fn det_sign(m: DMatrix<f64>) -> f64 {
    let lu = m.lu();
    let pivots = lu.u().diagonal().iter().fold(1.0, |s, &d| s * sign(d));
    pivots * lu.p().determinant::<f64>()
}

fn sign(x: f64) -> f64 {
    if x == 0.0 { 0.0 } else { x.signum() }
}

impl Orientation {
    fn of(j: &DMatrix<f64>) -> Orientation {
        if j.nrows() == j.ncols() {
            return Orientation::Square(det_sign(j.clone()));
        }
        let qr = j.clone().qr();
        Orientation::Tall {
            q: qr.q(),
            sign: qr.r().diagonal().iter().fold(1.0, |s, &d| s * sign(d)),
        }
    }

    fn flipped(&self, to: &Orientation) -> bool {
        match (self, to) {
            (Orientation::Square(a), Orientation::Square(b)) => a * b < 0.0,
            (Orientation::Tall { q: qa, sign: a }, Orientation::Tall { q: qb, sign: b }) => {
                a * b * det_sign(qa.transpose() * qb) < 0.0
            }
            _ => false,
        }
    }
}

/// Rates at a pose from its factorisation: solve `J x = rhs` (SI rows), return `x` (SI coords).
fn rates_from(model: &CompiledModel, sc: &Scaling, f: &Factor, rhs: &DVector<f64>, opts: &SolveOptions) -> Vec<f64> {
    let b = DVector::from_iterator(rhs.len(), rhs.iter().zip(&sc.row_w).map(|(v, w)| v * w));
    let z = f.solve(&b, opts.truncation_rel_tol);
    (0..model.n_coords()).map(|c| z[c] * sc.col_d[c]).collect()
}

/// Size of a change of `q` in scaled coordinates.
fn scaled_norm(sc: &Scaling, dq: &[f64]) -> f64 {
    dq.iter()
        .zip(&sc.col_d)
        .map(|(v, d)| (v / d).powi(2))
        .sum::<f64>()
        .sqrt()
}

fn passed_singular(i: usize) -> String {
    format!(
        "between steps {} and {} the mechanism passed a singular position, where it could carry on in two ways (links lining up); it stopped there rather than guess",
        i,
        i + 1
    )
}

/// Sample the mechanism along the given inputs, starting from `start` (initial guess for the
/// first sample).
pub fn sample(
    model: &CompiledModel,
    spec: &SampleSpec,
    start: &[f64],
    opts: &SolveOptions,
) -> Result<SampleResult, SolverError> {
    let ni = model.n_inputs();
    let n = model.n_coords();
    let m = model.n_rows();
    if ni == 0 {
        return Err(SolverError::InvalidModel("sampling needs at least one driver".into()));
    }
    check_len("start", n, start.len())?;
    if spec.inputs.is_empty() || !spec.inputs.len().is_multiple_of(ni) {
        return Err(SolverError::WrongLength {
            what: "sample inputs",
            expected: ni * (spec.inputs.len() / ni).max(1),
            got: spec.inputs.len(),
        });
    }
    let steps = spec.inputs.len() / ni;
    if let Some(r) = &spec.input_rates {
        check_len("sample input rates", steps * ni, r.len())?;
    }
    if let Some(a) = &spec.input_accels {
        check_len("sample input accelerations", steps * ni, a.len())?;
        if spec.input_rates.is_none() {
            return Err(SolverError::InvalidModel("input accelerations need input rates".into()));
        }
    }
    let u_at = |i: usize| &spec.inputs[i * ni..(i + 1) * ni];

    let sc = scaling(model);
    let mut q_out = vec![f64::NAN; steps * n];
    let mut qd_out = spec.input_rates.as_ref().map(|_| vec![f64::NAN; steps * n]);
    let mut qdd_out = spec.input_accels.as_ref().map(|_| vec![f64::NAN; steps * n]);
    let mut codes = vec![SAMPLE_UNSOLVED; steps];
    let mut limits: Vec<LimitViolation> = Vec::new();
    let mut limit_text: Vec<String> = Vec::new();
    let mut worst_residual = 0.0_f64;
    let mut near_singular = false;
    let mut iterations = 0u32;
    let mut event: Option<BranchEvent> = None;
    let mut stop_reason = String::new();

    let non_finite = spec.inputs.iter().any(|v| !v.is_finite()) || start.iter().any(|v| !v.is_finite());

    // First sample: a full solve from the start guess.
    let mut q = start.to_vec();
    let mut turns = RopeTurns::default();
    let first = if non_finite {
        None
    } else {
        turns = RopeTurns::at(model, start);
        Some(solve_from(model, &sc, u_at(0), &mut q, &mut turns, opts))
    };
    let impossible = match &first {
        Some(o) if o.converged => rope::problem(model, &q, &turns),
        _ => None,
    };
    let mut j = DMatrix::zeros(m, n);
    let mut orientation: Option<Orientation> = None;
    let mut stopped_at = None;
    // Factorisation of the Jacobian at the current accepted pose.
    let mut fac: Option<Factor> = None;

    match first {
        Some(o) if o.converged && impossible.is_none() => {
            iterations += o.iterations;
            worst_residual = worst_residual.max(si_residual(&sc, &o.r));
            scaled_jacobian(model, &sc, &q, &mut j);
            let f = Factor::for_continuation(&j, opts).ok_or_else(|| SolverError::InvalidModel("SVD failed".into()))?;
            if f.condition().is_none_or(|c| c > opts.singular_condition) {
                near_singular = true;
            } else if f.rank(opts.rank_rel_tol) == n {
                orientation = Some(Orientation::of(&j));
            }
            fac = Some(f);
        }
        _ => {
            event = Some(BranchEvent::ContinuationFailed);
            stop_reason = if non_finite {
                "the inputs or start pose contain a non-finite value".into()
            } else if let Some((_, why)) = impossible {
                format!("the first pose is not possible: {why}")
            } else {
                "the first pose could not be solved from the start guess".into()
            };
            stopped_at = Some(0);
        }
    }

    let floor = 1e3 * opts.residual_tol;
    let mut rhs = DVector::zeros(m);
    let mut i = 0;
    while stopped_at.is_none() && i < steps {
        if i > 0 {
            // Continue from sample i−1 to sample i.
            let u0 = u_at(i - 1).to_vec();
            let du: Vec<f64> = u_at(i).iter().zip(&u0).map(|(a, b)| a - b).collect();
            let mut t = 0.0_f64;
            let mut h = 1.0_f64;
            // A step in this interval turned the Jacobian over: a singular pose lies ahead,
            // unless smaller steps show otherwise.
            let mut suspect = false;
            let min_h = 0.5_f64.powi(opts.max_halvings as i32);
            while t < 1.0 {
                let f = fac.as_ref().expect("factorised at the accepted pose");
                let t_new = (t + h).min(1.0);
                let dt = t_new - t;
                let ut: Vec<f64> = if t_new >= 1.0 {
                    u_at(i).to_vec()
                } else {
                    u0.iter().zip(&du).map(|(a, d)| a + t_new * d).collect()
                };
                // Predictor: tangent with respect to t, from the factorisation at q.
                let rate: Vec<f64> = du.iter().map(|d| d * dt).collect();
                velocity_rhs(model, &rate, &mut rhs);
                let pred = rates_from(model, &sc, f, &rhs, opts);
                let mut qn: Vec<f64> = q.iter().zip(&pred).map(|(a, b)| a + b).collect();
                let q_pred = qn.clone();
                let pred_norm = scaled_norm(&sc, &pred);
                // Corrector: chord iterations on the same factorisation, then full Newton.
                let mut tn = turns.clone();
                let mut o = chord(model, &sc, f, &ut, &mut qn, &mut tn, opts);
                if !o.converged {
                    qn.copy_from_slice(&q_pred);
                    tn = turns.clone();
                    let max = opts.corrector_iterations;
                    o = newton(model, &sc, m, &ut, &mut qn, &mut tn, opts, max);
                }
                let corr = (0..n)
                    .map(|c| ((qn[c] - q_pred[c]) / sc.col_d[c]).powi(2))
                    .sum::<f64>()
                    .sqrt();
                // At a path corner the tangent jumps, so the prediction misses by design: a
                // converged step that passes the corner is accepted (ADR-013). The branch
                // monitor below still applies.
                let ok =
                    o.converged && (corr <= opts.corrector_ratio * pred_norm + floor || model.crosses_corner(&q, &qn));
                // A correction that is not small against the step means the motion bends within it,
                // as it does next to a dead point: look between, or the step could jump over a
                // stretch the mechanism cannot reach.
                let bends = corr > BEND_RATIO * pred_norm + floor && !model.crosses_corner(&q, &qn);
                let mut ok = ok && !(bends && h > BEND_MIN_STEP);
                let mut turned = None;
                if ok {
                    // Branch monitor at the new point.
                    scaled_jacobian(model, &sc, &qn, &mut j);
                    if let Some(before) = &orientation {
                        let now = Orientation::of(&j);
                        if before.flipped(&now) {
                            suspect = true;
                            if m > n && h * 0.5 >= min_h {
                                ok = false; // look closer
                            } else {
                                event = Some(BranchEvent::StoppedAtSingularity);
                                stop_reason = passed_singular(i);
                                stopped_at = Some(i);
                                break;
                            }
                        }
                        turned = Some(now);
                    }
                }
                let mut next = None;
                if ok {
                    let fnew = Factor::for_continuation(&j, opts)
                        .ok_or_else(|| SolverError::InvalidModel("SVD failed".into()))?;
                    velocity_rhs(model, &rate, &mut rhs);
                    let end = scaled_norm(&sc, &rates_from(model, &sc, &fnew, &rhs, opts));
                    // Next to a dead point the tangent is nearly infinite: however far it leads,
                    // the correction there is small against the step, but whole turns are made up.
                    // The rate at the end gives it away.
                    if pred_norm <= RATE_DROP * end + floor || model.crosses_corner(&q, &qn) {
                        next = Some(fnew);
                    }
                }
                if let Some(fnew) = next {
                    if let Some((_, why)) = rope::problem(model, &qn, &tn) {
                        event = Some(BranchEvent::ContinuationFailed);
                        stop_reason = format!("after step {i} the mechanism cannot go on: {why}");
                        stopped_at = Some(i);
                        break;
                    }
                    let cond = fnew.condition();
                    // Rounding decides the orientation at a singular pose: keep the last clear
                    // one, or start from the first pose that has one.
                    if cond.is_some_and(|c| c <= opts.singular_condition)
                        && (turned.is_some() || fnew.rank(opts.rank_rel_tol) == n)
                    {
                        orientation = Some(turned.unwrap_or_else(|| Orientation::of(&j)));
                    }
                    fac = Some(fnew);
                    iterations += o.iterations;
                    worst_residual = worst_residual.max(si_residual(&sc, &o.r));
                    q = qn;
                    turns = tn;
                    t = t_new;
                    h = (h * 2.0).min(1.0);
                    if cond.is_none_or(|c| c > opts.singular_condition) {
                        near_singular = true;
                        if t < 1.0 {
                            event = Some(BranchEvent::StoppedAtSingularity);
                            stop_reason = format!(
                                "between steps {} and {} the mechanism reached a singular position (a dead point or change point: links line up)",
                                i,
                                i + 1
                            );
                            stopped_at = Some(i);
                            break;
                        }
                    }
                } else {
                    h *= 0.5;
                    if h < min_h && suspect {
                        event = Some(BranchEvent::StoppedAtSingularity);
                        stop_reason = passed_singular(i);
                        stopped_at = Some(i);
                        break;
                    }
                    if h < min_h {
                        let singular = f.condition().is_none_or(|c| c > opts.singular_condition);
                        event = Some(BranchEvent::ContinuationFailed);
                        stop_reason = if singular {
                            format!(
                                "after step {} the mechanism is at a singular position (a dead point or change point: links line up), so this input cannot drive it further; try a smaller range or drive another joint",
                                i
                            )
                        } else {
                            format!(
                                "after step {} the motion could not be continued: the input may be beyond what the mechanism can reach",
                                i
                            )
                        };
                        stopped_at = Some(i);
                        break;
                    }
                }
            }
            if stopped_at.is_some() {
                break;
            }
        }

        // Sample i is solved; `fac` is the factorisation at this pose.
        q_out[i * n..(i + 1) * n].copy_from_slice(&q);
        let (viol, text) = limit_violations(model, &q, opts);
        codes[i] = if viol.is_empty() { SAMPLE_VALID } else { SAMPLE_LIMIT };
        for (v, t) in viol.into_iter().zip(text) {
            if !limits.contains(&v) {
                limits.push(v);
                limit_text.push(t);
            }
        }
        if let (Some(out), Some(rates), Some(f)) = (qd_out.as_mut(), spec.input_rates.as_ref(), fac.as_ref()) {
            velocity_rhs(model, &rates[i * ni..(i + 1) * ni], &mut rhs);
            let qd = rates_from(model, &sc, f, &rhs, opts);
            out[i * n..(i + 1) * n].copy_from_slice(&qd);
            if let (Some(aout), Some(acc)) = (qdd_out.as_mut(), spec.input_accels.as_ref()) {
                let mut g = DVector::zeros(m);
                gamma(model, &q, &qd, &mut g);
                velocity_rhs(model, &acc[i * ni..(i + 1) * ni], &mut rhs);
                rhs -= g;
                let qdd = rates_from(model, &sc, f, &rhs, opts);
                aout[i * n..(i + 1) * n].copy_from_slice(&qdd);
            }
        }
        if codes[i] == SAMPLE_LIMIT && spec.stop_on_limit {
            stopped_at = Some(i + 1).filter(|&k| k < steps);
            if stopped_at.is_some() {
                stop_reason =
                    format!("a range limit was exceeded at sample {i} and the study stops on invalid samples");
            }
            break;
        }
        i += 1;
    }

    // Status at the last solved pose.
    let last_solved = (0..steps).rev().find(|&k| codes[k] != SAMPLE_UNSOLVED);
    let (rank, condition_estimate) = match last_solved {
        Some(k) => {
            scaled_jacobian(model, &sc, &q_out[k * n..(k + 1) * n], &mut j);
            match Factor::new(&j) {
                Some(f) => (f.rank(opts.rank_rel_tol), f.condition()),
                None => (0, None),
            }
        }
        None => (0, None),
    };
    let solved = codes.iter().filter(|&&c| c != SAMPLE_UNSOLVED).count();
    let mut message = if stopped_at.is_none() {
        format!("Solved all {steps} steps.")
    } else {
        format!("Solved {solved} of {steps} steps, then stopped: {stop_reason}. The remaining steps are not solved.")
    };
    if !limit_text.is_empty() {
        let n_lim = codes.iter().filter(|&&c| c == SAMPLE_LIMIT).count();
        message.push_str(&format!(
            " {n_lim} sample(s) exceed a range limit: {}.",
            limit_text.join("; ")
        ));
    }
    if near_singular && event.is_none() {
        message.push_str(" Passed close to a singular configuration.");
    }

    Ok(SampleResult {
        q: q_out,
        qd: qd_out,
        qdd: qdd_out,
        codes,
        stopped_at,
        status: SolveStatus {
            converged: stopped_at.is_none(),
            iterations,
            residual_norm: worst_residual,
            rank,
            condition_estimate,
            singularity_warning: near_singular || event == Some(BranchEvent::StoppedAtSingularity),
            redundant_constraints: Vec::new(),
            conflicting_constraints: Vec::new(),
            limit_violations: limits,
            branch_event: event,
            message,
        },
    })
}
