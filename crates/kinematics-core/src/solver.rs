//! Position solver: damped Gauss–Newton (Levenberg–Marquardt style) with SVD, plus range-limit
//! checks, velocity and acceleration analysis.
//!
//! The system is solved in a dimensionless form. Rows measuring lengths are divided by the
//! characteristic length `L`; position coordinates are scaled by `1/L`. This makes the
//! tolerances independent of model size and makes the minimum-norm step treat translations
//! and rotations comparably.
//!
//! Each step is `δz = −Σ_i v_i · σ_i/(σ_i² + μ) · (u_iᵀ r)` over singular triplets of the
//! scaled Jacobian with `σ_i > truncation_rel_tol · σ_max`. With `μ = 0` this is the
//! minimum-norm Gauss–Newton step (pseudo-inverse), so redundant-but-consistent systems
//! solve and under-constrained bodies do not drift. If a step does not reduce the
//! residual, `μ` is increased and the step retried.

use nalgebra::{DMatrix, DVector};
use serde::{Deserialize, Serialize};

use crate::constraints::{coord_value, gamma, jacobian, residual, velocity_rhs};
use crate::error::SolverError;
use crate::model::{CompiledModel, RowKind};
use crate::rope::{self, RopeTurns};

/// Solver tolerances. Defaults live in `tolerances.rs`, a guarded file: changing them requires
/// owner approval (plan §17.3) and CI enforces it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveOptions {
    /// Converged when the scaled residual's max-norm is at or below this (dimensionless;
    /// multiply by L for metres).
    pub residual_tol: f64,
    /// Maximum outer Gauss–Newton iterations.
    pub max_iterations: u32,
    /// Maximum damping increases per iteration before declaring a stall.
    pub max_damping_attempts: u32,
    /// Singular values below this fraction of σ_max are treated as zero when stepping.
    pub truncation_rel_tol: f64,
    /// Singular values below this fraction of σ_max count as rank loss in diagnostics.
    pub rank_rel_tol: f64,
    /// A condition estimate above this raises `singularityWarning`.
    pub singular_condition: f64,
    /// A limit counts as violated only beyond this (scaled: × L for lengths, radians for angles).
    pub limit_tol: f64,
    /// Sampling: corrector iteration budget per step.
    pub corrector_iterations: u32,
    /// Sampling: accept a step only if ‖correction‖ ≤ this × ‖prediction‖ (+ residual tolerance).
    pub corrector_ratio: f64,
    /// Sampling: maximum number of halvings of a sample interval.
    pub max_halvings: u32,
    /// Drag: maximum outer iterations per drag call (a frame's work cap; the next call
    /// continues from the result, see `DragResult::settled`).
    pub drag_iterations: u32,
    /// Drag: regularisation weight λ on ‖q − q_prev‖² (scaled coordinates).
    pub drag_lambda: f64,
    /// Drag: largest scaled step per iteration (keeps the Newton correction in its basin).
    pub drag_max_step: f64,
    /// Drag: stop at a stationary point (closest reachable position) when the projected
    /// gradient is at most this × ‖A‖‖e‖ (relative first-order optimality).
    pub drag_stationary_tol: f64,
    /// Velocity/acceleration: the linear system counts as consistent when its scaled residual
    /// is at most this × (1 + |right-hand side|).
    pub rate_tol: f64,
}

/// Status attached to every solver result (plan §9.8).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveStatus {
    pub converged: bool,
    pub iterations: u32,
    /// Max-norm of the residual in SI units (metres for length rows, radians for angle rows,
    /// whichever is larger after scaling back).
    pub residual_norm: f64,
    pub rank: usize,
    /// σ_max/σ_min of the scaled Jacobian; `null` when numerically infinite.
    pub condition_estimate: Option<f64>,
    pub singularity_warning: bool,
    pub redundant_constraints: Vec<String>,
    pub conflicting_constraints: Vec<String>,
    pub limit_violations: Vec<LimitViolation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch_event: Option<BranchEvent>,
    pub message: String,
}

impl SolveStatus {
    pub(crate) fn empty(message: String) -> Self {
        SolveStatus {
            converged: false,
            iterations: 0,
            residual_norm: f64::NAN,
            rank: 0,
            condition_estimate: None,
            singularity_warning: false,
            redundant_constraints: Vec::new(),
            conflicting_constraints: Vec::new(),
            limit_violations: Vec::new(),
            branch_event: None,
            message,
        }
    }
}

/// A joint coordinate outside its range. `limit` is `"min"` or `"max"`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitViolation {
    pub joint_id: String,
    pub limit: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BranchEvent {
    StoppedAtSingularity,
    ContinuationFailed,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PoseResult {
    /// Solved coordinates (see model.rs for layout). On failure, the best iterate found.
    pub q: Vec<f64>,
    pub status: SolveStatus,
}

pub(crate) struct Scaling {
    pub row_w: Vec<f64>,
    pub col_d: Vec<f64>,
}

pub(crate) fn scaling(model: &CompiledModel) -> Scaling {
    let l = model.char_length;
    let row_w = model
        .row_kinds
        .iter()
        .map(|k| match k {
            RowKind::Length => 1.0 / l,
            RowKind::Angle => 1.0,
        })
        .collect();
    let col_d = (0..model.n_coords())
        // Angle columns are θ of each body; x, y and path coordinates are lengths.
        .map(|c| if c < model.n_body_coords && c % 3 == 2 { 1.0 } else { l })
        .collect();
    Scaling { row_w, col_d }
}

/// Scaled residual of the leading `buf.len()` rows (all rows, or joint rows only).
pub(crate) fn scaled_residual(
    model: &CompiledModel,
    s: &Scaling,
    q: &[f64],
    u: &[f64],
    turns: &RopeTurns,
    buf: &mut DVector<f64>,
) {
    let rows = buf.len();
    if rows == model.n_rows() {
        residual(model, q, u, turns, buf);
    } else {
        let mut full = DVector::zeros(model.n_rows());
        residual(model, q, u, turns, &mut full);
        buf.copy_from(&full.rows(0, rows));
    }
    for (r, w) in buf.iter_mut().zip(&s.row_w) {
        *r *= w;
    }
}

/// Scaled Jacobian of the leading `j.nrows()` rows.
pub(crate) fn scaled_jacobian(model: &CompiledModel, s: &Scaling, q: &[f64], j: &mut DMatrix<f64>) {
    let rows = j.nrows();
    if rows == model.n_rows() {
        jacobian(model, q, j);
    } else {
        let mut full = DMatrix::zeros(model.n_rows(), model.n_coords());
        jacobian(model, q, &mut full);
        j.copy_from(&full.rows(0, rows));
    }
    for r in 0..j.nrows() {
        for c in 0..j.ncols() {
            j[(r, c)] *= s.row_w[r] * s.col_d[c];
        }
    }
}

pub(crate) fn max_abs(v: &DVector<f64>) -> f64 {
    v.iter().fold(0.0_f64, |m, x| nan_max(m, x.abs()))
}

/// The larger of two values, NaN if either is (`f64::max` would drop it).
fn nan_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }
}

/// The SVD iteration never ends on NaN: callers check before factorising.
fn finite_matrix(j: &DMatrix<f64>) -> bool {
    j.iter().all(|v| v.is_finite())
}

/// Singular values in descending order; empty for an empty or non-finite matrix.
pub(crate) fn singular_values(j: &DMatrix<f64>) -> Vec<f64> {
    if j.nrows() == 0 || j.ncols() == 0 || !finite_matrix(j) {
        return Vec::new();
    }
    let mut sv: Vec<f64> = j.clone().svd(false, false).singular_values.iter().copied().collect();
    sv.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    sv
}

pub(crate) fn rank_of(sv: &[f64], rel_tol: f64) -> usize {
    let smax = sv.first().copied().unwrap_or(0.0);
    if smax <= 0.0 {
        return 0;
    }
    sv.iter().filter(|&&s| s > rel_tol * smax).count()
}

fn ids_of(model: &CompiledModel, mut owners: Vec<usize>) -> Vec<String> {
    owners.sort_unstable();
    owners.dedup();
    owners.into_iter().map(|o| model.owner_ids[o].clone()).collect()
}

/// Constraint ids whose rows participate in the left null space of `j` (rows that are
/// linearly dependent on others): the null space of `Jᵀ`, from its SVD, at the same relative
/// tolerance as the rank. (Eigenvalues of `J Jᵀ` would be squared singular values, whose rounding
/// noise is far above the square of that tolerance.)
fn dependent_constraint_ids(model: &CompiledModel, j: &DMatrix<f64>, rel_tol: f64) -> Vec<String> {
    let Some(f) = Factor::new(&j.transpose()) else {
        return Vec::new();
    };
    let mut owners: Vec<usize> = Vec::new();
    for w in f.null_space(rel_tol).column_iter() {
        let wmax = w.iter().fold(0.0_f64, |a, &b| a.max(b.abs()));
        for (row, &val) in w.iter().enumerate() {
            if wmax > 0.0 && val.abs() >= 0.1 * wmax {
                owners.push(model.row_owner[row]);
            }
        }
    }
    ids_of(model, owners)
}

/// Constraint ids whose scaled residual is at least 10% of the largest.
fn unsatisfied_constraint_ids(model: &CompiledModel, r: &DVector<f64>) -> Vec<String> {
    let rmax = max_abs(r);
    // Also rejects NaN.
    if rmax.is_nan() || rmax <= 0.0 {
        return Vec::new();
    }
    let owners = r
        .iter()
        .enumerate()
        .filter(|(_, v)| v.abs() >= 0.1 * rmax)
        .map(|(i, _)| model.row_owner[i])
        .collect();
    ids_of(model, owners)
}

pub(crate) fn check_len(what: &'static str, expected: usize, got: usize) -> Result<(), SolverError> {
    if expected != got {
        return Err(SolverError::WrongLength { what, expected, got });
    }
    Ok(())
}

pub(crate) fn check_finite(what: &'static str, v: &[f64]) -> Result<(), SolverError> {
    if v.iter().any(|x| !x.is_finite()) {
        return Err(SolverError::NonFinite { what });
    }
    Ok(())
}

fn non_finite_status(what: &str) -> SolveStatus {
    SolveStatus::empty(format!(
        "Not solved: the {what} contains a non-finite value (NaN or infinity)."
    ))
}

/// Range limits violated at pose `q`, with a human-readable description of each.
pub(crate) fn limit_violations(
    model: &CompiledModel,
    q: &[f64],
    opts: &SolveOptions,
) -> (Vec<LimitViolation>, Vec<String>) {
    let mut out = Vec::new();
    let mut text = Vec::new();
    for j in &model.joints {
        let Some(c) = j.coord else { continue };
        if j.min.is_none() && j.max.is_none() {
            continue;
        }
        let mut v = coord_value(model, q, c);
        if let (Some(lap), Some(lo), Some(hi)) = (j.lap, j.min, j.max) {
            // A stretch of a closed track: the lap whose copy of `v` is nearest to the range.
            v += lap * ((0.5 * (lo + hi) - v) / lap).round();
        }
        let angle = matches!(c, crate::model::JointCoord::Angle { .. });
        let tol = if angle {
            opts.limit_tol
        } else {
            opts.limit_tol * model.char_length
        };
        let fmt = |x: f64| {
            if angle {
                format!("{:.2}°", x.to_degrees())
            } else {
                format!("{:.3} mm", x * 1000.0)
            }
        };
        if let Some(lo) = j.min
            && v < lo - tol
        {
            out.push(LimitViolation {
                joint_id: j.id.clone(),
                limit: "min".into(),
            });
            text.push(format!("{} at {} is below its minimum {}", j.id, fmt(v), fmt(lo)));
        }
        if let Some(hi) = j.max
            && v > hi + tol
        {
            out.push(LimitViolation {
                joint_id: j.id.clone(),
                limit: "max".into(),
            });
            text.push(format!("{} at {} is above its maximum {}", j.id, fmt(v), fmt(hi)));
        }
    }
    (out, text)
}

/// A factorisation of a scaled Jacobian, kept so one decomposition serves the predictor, the
/// corrector (chord iterations), the branch monitor and the rate outputs at the same pose.
///
/// - `Svd`: always valid; minimum-norm solutions for redundant or under-constrained systems.
///   Matrices with fewer rows than columns are zero-padded to square so the full right
///   singular basis is available (the padding contributes nothing to solutions).
/// - `Lu`: used during continuation when the Jacobian is square and full rank (the usual
///   driven mechanism), where the solution is unique and LU is an order of magnitude cheaper.
///   Its condition number is the 1-norm estimate from the LU factors (Hager's method, as in
///   LAPACK `gecon`), within a factor n of the 2-norm value; exact SVD conditions are still
///   reported in statuses.
pub(crate) enum Factor {
    Svd {
        u: DMatrix<f64>,
        vt: DMatrix<f64>,
        sv: Vec<f64>,
        smax: f64,
        rows: usize,
        cols: usize,
    },
    Lu {
        lu: nalgebra::LU<f64, nalgebra::Dyn, nalgebra::Dyn>,
        /// 1-norm condition estimate.
        cond: f64,
        n: usize,
    },
}

impl Factor {
    /// Full SVD factorisation; `None` for an empty or non-finite matrix.
    pub(crate) fn new(j: &DMatrix<f64>) -> Option<Factor> {
        let (rows, cols) = (j.nrows(), j.ncols());
        if rows == 0 || cols == 0 || !finite_matrix(j) {
            return None;
        }
        let padded = if rows < cols {
            j.clone().resize_vertically(cols, 0.0)
        } else {
            j.clone()
        };
        let svd = padded.svd(true, true);
        let sv: Vec<f64> = svd.singular_values.iter().copied().collect();
        let smax = sv.iter().fold(0.0_f64, |a, &b| a.max(b));
        Some(Factor::Svd {
            u: svd.u?,
            vt: svd.v_t?,
            sv,
            smax,
            rows,
            cols,
        })
    }

    /// LU when square and clearly full rank (condition estimate below `1/rank_rel_tol`),
    /// otherwise full SVD.
    pub(crate) fn for_continuation(j: &DMatrix<f64>, opts: &SolveOptions) -> Option<Factor> {
        let n = j.nrows();
        if n == j.ncols() && n > 0 {
            let lu = j.clone().lu();
            if lu.is_invertible() {
                let lut = j.transpose().lu();
                let cond = norm1(j) * inverse_norm1_estimate(&lu, &lut, n);
                if cond.is_finite() && cond * opts.rank_rel_tol < 1.0 {
                    return Some(Factor::Lu { lu, cond, n });
                }
            }
        }
        Factor::new(j)
    }

    fn rows(&self) -> usize {
        match self {
            Factor::Svd { rows, .. } => *rows,
            Factor::Lu { n, .. } => *n,
        }
    }

    /// Minimum-norm least-squares solution of `J z = b` (SVD: singular values below
    /// `trunc · σ_max` treated as zero; LU: the unique solution).
    pub(crate) fn solve(&self, b: &DVector<f64>, trunc: f64) -> DVector<f64> {
        match self {
            Factor::Lu { lu, n, .. } => lu.solve(b).unwrap_or_else(|| DVector::zeros(*n)),
            Factor::Svd {
                u,
                vt,
                sv,
                smax,
                rows,
                cols,
            } => {
                let mut z = DVector::zeros(*cols);
                if *smax == 0.0 {
                    return z;
                }
                for (i, &s) in sv.iter().enumerate() {
                    if s <= trunc * smax {
                        continue;
                    }
                    let ui = u.column(i);
                    let mut dot = 0.0;
                    for r in 0..*rows {
                        dot += ui[r] * b[r];
                    }
                    z.axpy(dot / s, &vt.row(i).transpose(), 1.0);
                }
                z
            }
        }
    }

    /// The `min(rows, cols)` largest singular values, descending (SVD only).
    fn leading(&self) -> Vec<f64> {
        match self {
            Factor::Lu { .. } => Vec::new(),
            Factor::Svd { sv, rows, cols, .. } => {
                let mut sv = sv.clone();
                sv.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
                sv.truncate((*rows).min(*cols));
                sv
            }
        }
    }

    pub(crate) fn rank(&self, rel_tol: f64) -> usize {
        match self {
            Factor::Lu { n, .. } => *n,
            Factor::Svd { .. } => rank_of(&self.leading(), rel_tol),
        }
    }

    /// Condition number (SVD: σ_max/σ_min; LU: 1-norm estimate); `None` when infinite.
    pub(crate) fn condition(&self) -> Option<f64> {
        if let Factor::Lu { cond, .. } = self {
            return Some(*cond);
        }
        let sv = self.leading();
        match (sv.first(), sv.last()) {
            (Some(&a), Some(&b)) if b > 0.0 => Some(a / b),
            (Some(_), Some(_)) => None,
            _ => Some(1.0),
        }
    }

    /// Orthonormal basis (columns) of the null space (SVD factorisations only; an LU
    /// factorisation is full rank, so its null space is empty).
    pub(crate) fn null_space(&self, rel_tol: f64) -> DMatrix<f64> {
        match self {
            Factor::Lu { n, .. } => DMatrix::zeros(*n, 0),
            Factor::Svd { vt, sv, smax, cols, .. } => {
                let keep: Vec<usize> = (0..sv.len()).filter(|&k| sv[k] <= rel_tol * smax).collect();
                DMatrix::from_fn(*cols, keep.len(), |r, c| vt[(keep[c], r)])
            }
        }
    }
}

fn norm1(j: &DMatrix<f64>) -> f64 {
    (0..j.ncols())
        .map(|c| j.column(c).iter().map(|v| v.abs()).sum::<f64>())
        .fold(0.0, f64::max)
}

/// Hager's estimate of ‖J⁻¹‖₁ from LU factorisations of J and Jᵀ (Higham, "Accuracy and
/// Stability of Numerical Algorithms", alg. 15.1). A lower bound that is almost always within
/// a small factor of the true value.
fn inverse_norm1_estimate(
    lu: &nalgebra::LU<f64, nalgebra::Dyn, nalgebra::Dyn>,
    lut: &nalgebra::LU<f64, nalgebra::Dyn, nalgebra::Dyn>,
    n: usize,
) -> f64 {
    let mut x = DVector::from_element(n, 1.0 / n as f64);
    let mut est = 0.0;
    for _ in 0..5 {
        let Some(y) = lu.solve(&x) else { return f64::INFINITY };
        est = y.iter().map(|v| v.abs()).sum::<f64>();
        let xi = y.map(|v| if v >= 0.0 { 1.0 } else { -1.0 });
        let Some(z) = lut.solve(&xi) else { return f64::INFINITY };
        let (jmax, zmax) = z
            .iter()
            .enumerate()
            .fold((0, 0.0_f64), |a, (i, v)| if v.abs() > a.1 { (i, v.abs()) } else { a });
        if zmax <= z.dot(&x) {
            break;
        }
        x = DVector::zeros(n);
        x[jmax] = 1.0;
    }
    est
}

/// Chord (simplified Newton) iterations with a fixed factorisation of the Jacobian at a nearby
/// pose. Cheap per iteration; callers fall back to [`newton`] if it does not converge.
pub(crate) fn chord(
    model: &CompiledModel,
    sc: &Scaling,
    f: &Factor,
    inputs: &[f64],
    q: &mut [f64],
    turns: &mut RopeTurns,
    opts: &SolveOptions,
) -> NewtonOutcome {
    let max_iterations = opts.corrector_iterations;
    let rows = f.rows();
    let mut r = DVector::zeros(rows);
    scaled_residual(model, sc, q, inputs, turns, &mut r);
    turns.advance(model, q);
    let mut rn = r.norm();
    let mut iterations = 0;
    let mut converged = false;
    let mut polished = false;
    while rn.is_finite() {
        if max_abs(&r) <= opts.residual_tol {
            converged = true;
            // Chord converges linearly and stops just inside the tolerance, where full Newton
            // would overshoot to near machine precision; one more cheap iteration closes the gap.
            if polished {
                break;
            }
            polished = true;
        } else if iterations >= max_iterations {
            break;
        }
        iterations += 1;
        let dz = f.solve(&r, opts.truncation_rel_tol);
        for c in 0..q.len() {
            q[c] -= sc.col_d[c] * dz[c];
        }
        scaled_residual(model, sc, q, inputs, turns, &mut r);
        turns.advance(model, q);
        let rn_new = r.norm();
        if rn_new.is_nan() || rn_new >= rn {
            // Not contracting. After convergence (the polish step) keep it only if still within
            // tolerance; otherwise this is a failure.
            converged = converged && max_abs(&r) <= opts.residual_tol;
            break;
        }
        rn = rn_new;
    }
    NewtonOutcome {
        converged,
        stalled: !converged,
        iterations,
        r,
    }
}

/// Outcome of the core Newton iteration.
pub(crate) struct NewtonOutcome {
    pub converged: bool,
    pub stalled: bool,
    pub iterations: u32,
    /// Scaled residual at the final iterate.
    pub r: DVector<f64>,
}

/// Damped minimum-norm Gauss–Newton on the leading `rows` equations, in place on `q` (and on
/// the ropes' `turns`, which follow the iterates).
#[allow(clippy::too_many_arguments)]
pub(crate) fn newton(
    model: &CompiledModel,
    sc: &Scaling,
    rows: usize,
    inputs: &[f64],
    q: &mut Vec<f64>,
    turns: &mut RopeTurns,
    opts: &SolveOptions,
    max_iterations: u32,
) -> NewtonOutcome {
    let n = model.n_coords();
    let mut r = DVector::zeros(rows);
    let mut r_trial = DVector::zeros(rows);
    let mut j = DMatrix::zeros(rows, n);
    let mut q_trial = vec![0.0; n];
    let mut mu = 0.0_f64;
    let mut iterations = 0u32;
    let mut converged = false;
    let mut stalled = false;

    scaled_residual(model, sc, q, inputs, turns, &mut r);
    turns.advance(model, q);
    let mut rn = r.norm();

    while iterations < max_iterations {
        if !rn.is_finite() {
            break;
        }
        if max_abs(&r) <= opts.residual_tol {
            converged = true;
            break;
        }
        iterations += 1;
        scaled_jacobian(model, sc, q, &mut j);
        if n == 0 || !finite_matrix(&j) {
            stalled = true; // nothing can move, or the pose is out of numerical range
            break;
        }
        let svd = j.clone().svd(true, true);
        let (Some(u), Some(vt)) = (svd.u.as_ref(), svd.v_t.as_ref()) else {
            stalled = true;
            break;
        };
        let sv = &svd.singular_values;
        let smax = sv.iter().fold(0.0_f64, |a, &b| a.max(b));
        if smax == 0.0 {
            stalled = true;
            break;
        }
        // Projections of the residual onto the left singular vectors.
        let utr: Vec<f64> = (0..sv.len()).map(|i| u.column(i).dot(&r)).collect();

        let mut accepted = false;
        for _ in 0..=opts.max_damping_attempts {
            let mut dz = DVector::zeros(n);
            for i in 0..sv.len() {
                let s = sv[i];
                if s <= opts.truncation_rel_tol * smax {
                    continue;
                }
                let coef = -s / (s * s + mu) * utr[i];
                dz.axpy(coef, &vt.row(i).transpose(), 1.0);
            }
            for c in 0..n {
                q_trial[c] = q[c] + sc.col_d[c] * dz[c];
            }
            scaled_residual(model, sc, &q_trial, inputs, turns, &mut r_trial);
            let rn_trial = r_trial.norm();
            if rn_trial.is_finite() && rn_trial < rn {
                std::mem::swap(q, &mut q_trial);
                turns.advance(model, q);
                std::mem::swap(&mut r, &mut r_trial);
                rn = rn_trial;
                mu = if mu < 1e-14 * smax * smax { 0.0 } else { mu / 10.0 };
                accepted = true;
                break;
            }
            mu = if mu == 0.0 { 1e-6 * smax * smax } else { mu * 10.0 };
        }
        if !accepted {
            stalled = true;
            break;
        }
    }
    if !converged && rn.is_finite() && max_abs(&r) <= opts.residual_tol {
        converged = true;
    }
    NewtonOutcome {
        converged,
        stalled,
        iterations,
        r,
    }
}

/// Residual max-norm in SI units (undo the row weights).
pub(crate) fn si_residual(sc: &Scaling, r: &DVector<f64>) -> f64 {
    r.iter()
        .zip(&sc.row_w)
        .fold(0.0_f64, |a, (v, w)| nan_max(a, (v / w).abs()))
}

/// Diagnostics at a final iterate: rank, condition, redundancy/conflicts, limits, message.
pub(crate) fn diagnose(
    model: &CompiledModel,
    sc: &Scaling,
    rows: usize,
    q: &[f64],
    turns: &RopeTurns,
    out: &NewtonOutcome,
    opts: &SolveOptions,
) -> SolveStatus {
    let n = model.n_coords();
    let m = rows;
    let mut j = DMatrix::zeros(m, n);
    scaled_jacobian(model, sc, q, &mut j);
    let sv = singular_values(&j);
    let rank = rank_of(&sv, opts.rank_rel_tol);
    let full = m.min(n);
    let condition_estimate = match (sv.first(), sv.get(full.saturating_sub(1))) {
        (Some(&smax), Some(&smin)) if full > 0 && smin > 0.0 => Some(smax / smin),
        (Some(_), Some(_)) => None,
        _ => Some(1.0),
    };
    let rank_deficient = rank < full;
    let singularity_warning = rank_deficient || condition_estimate.is_none_or(|c| c > opts.singular_condition);
    let rn_finite = out.r.norm().is_finite();
    // The equations hold, but no rope can lie that way: not a solution.
    let impossible = if out.converged {
        rope::problem(model, q, turns)
    } else {
        None
    };
    let converged = out.converged && impossible.is_none();
    let (redundant_constraints, conflicting_constraints) = if converged {
        let dependent = if rank < m {
            dependent_constraint_ids(model, &j, opts.rank_rel_tol)
        } else {
            Vec::new()
        };
        (dependent, Vec::new())
    } else if let Some((owner, _)) = &impossible {
        (Vec::new(), ids_of(model, vec![*owner]))
    } else if rn_finite {
        // At a least-squares stall Jᵀr ≈ 0: the leftover residual lies in the left null space
        // and names the equations that cannot be satisfied together.
        (Vec::new(), unsatisfied_constraint_ids(model, &out.r))
    } else {
        (Vec::new(), Vec::new())
    };
    let residual_norm = si_residual(sc, &out.r);
    let iterations = out.iterations;

    let mut message = if converged {
        if redundant_constraints.is_empty() {
            format!("Converged in {iterations} iteration(s).")
        } else {
            format!(
                "Converged in {iterations} iteration(s). {} redundant equation(s): the mechanism is over-constrained but consistent ({}).",
                m - rank,
                redundant_constraints.join(", ")
            )
        }
    } else if let Some((_, why)) = &impossible {
        format!("Not a possible position: {why}.")
    } else if !rn_finite {
        "Did not converge: the residual became non-finite.".to_string()
    } else if !conflicting_constraints.is_empty() {
        format!(
            "Did not converge: the constraints cannot all be satisfied here (the input may be unreachable). Involved: {}.",
            conflicting_constraints.join(", ")
        )
    } else if out.stalled {
        format!(
            "Did not converge: the solver stalled after {iterations} iteration(s) with residual {residual_norm:.3e}."
        )
    } else {
        format!("Did not converge within {iterations} iterations (residual {residual_norm:.3e}).")
    };
    if converged && singularity_warning && redundant_constraints.is_empty() {
        match condition_estimate {
            Some(c) => message.push_str(&format!(" Near a singular configuration (condition ≈ {c:.1e}).")),
            None => message.push_str(" At a singular configuration."),
        }
    }
    let limit_violations = if converged {
        let (v, text) = limit_violations(model, q, opts);
        if !text.is_empty() {
            message.push_str(&format!(" Limit exceeded: {}.", text.join("; ")));
        }
        v
    } else {
        Vec::new()
    };

    SolveStatus {
        converged,
        iterations,
        residual_norm,
        rank,
        condition_estimate,
        singularity_warning,
        redundant_constraints,
        conflicting_constraints,
        limit_violations,
        branch_event: None,
        message,
    }
}

/// Solve the position problem Φ(q, u) = 0 starting from `guess`.
///
/// Deterministic: identical inputs and guesses produce bit-identical results. Range limits
/// are checked after a converged solve and reported in `status.limitViolations`.
pub fn solve_pose(
    model: &CompiledModel,
    inputs: &[f64],
    guess: &[f64],
    opts: &SolveOptions,
) -> Result<PoseResult, SolverError> {
    check_len("inputs", model.n_inputs(), inputs.len())?;
    check_len("guess", model.n_coords(), guess.len())?;
    if inputs.iter().any(|v| !v.is_finite()) {
        return Ok(PoseResult {
            q: guess.to_vec(),
            status: non_finite_status("input vector"),
        });
    }
    if guess.iter().any(|v| !v.is_finite()) {
        return Ok(PoseResult {
            q: guess.to_vec(),
            status: non_finite_status("initial guess"),
        });
    }
    let sc = scaling(model);
    let mut q = guess.to_vec();
    let mut turns = RopeTurns::at(model, guess);
    let out = solve_from(model, &sc, inputs, &mut q, &mut turns, opts);
    let status = diagnose(model, &sc, model.n_rows(), &q, &turns, &out, opts);
    Ok(PoseResult { q, status })
}

/// Largest driver move (radians, or characteristic lengths) a rope model solves in one go.
const ROPE_WALK_STEP: f64 = 0.5;
/// Most steps of that walk; a longer way takes longer steps.
const ROPE_WALK_MAX: f64 = 400.0;

/// Newton from `q` to `inputs`. With ropes and an assembled start, the drivers walk there in
/// steps: how many turns the rope is wound depends on the way, which one leap does not show.
pub(crate) fn solve_from(
    model: &CompiledModel,
    sc: &Scaling,
    inputs: &[f64],
    q: &mut Vec<f64>,
    turns: &mut RopeTurns,
    opts: &SolveOptions,
) -> NewtonOutcome {
    let rows = model.n_rows();
    let max = opts.max_iterations;
    if !model.ropes.is_empty() && model.n_inputs() > 0 {
        let from = crate::drag::driver_inputs(model, q);
        let far = (0..inputs.len())
            .map(|k| ((inputs[k] - from[k]) * sc.row_w[model.n_joint_rows + k]).abs())
            .fold(0.0, f64::max);
        let steps = (far / ROPE_WALK_STEP).ceil().min(ROPE_WALK_MAX) as usize;
        let mut r = DVector::zeros(rows);
        scaled_residual(model, sc, q, &from, turns, &mut r);
        if steps > 1 && max_abs(&r) <= 1e3 * opts.residual_tol {
            let (mut qw, mut tw) = (q.clone(), turns.clone());
            let arrived = (1..steps).all(|s| {
                let t = s as f64 / steps as f64;
                let u: Vec<f64> = from.iter().zip(inputs).map(|(a, b)| a + t * (b - a)).collect();
                newton(model, sc, rows, &u, &mut qw, &mut tw, opts, max).converged
                    && rope::problem(model, &qw, &tw).is_none()
            });
            if arrived {
                (*q, *turns) = (qw, tw);
            }
        }
    }
    newton(model, sc, rows, inputs, q, turns, opts, max)
}

/// Result of a velocity or acceleration solve.
#[derive(Debug, Clone, PartialEq)]
pub struct RateResult {
    /// `q'` or `q''` (same layout as `q`), derivatives with respect to the input parameter `s`.
    pub rates: Vec<f64>,
    /// `converged` means the linear system was consistent (a unique or minimum-norm solution
    /// satisfies it); at a singular pose it may be inconsistent and the rates are least-squares.
    pub status: SolveStatus,
}

fn non_finite_rates(n: usize, what: &str) -> RateResult {
    RateResult {
        rates: vec![f64::NAN; n],
        status: non_finite_status(what),
    }
}

/// Solve `J x = rhs` (SI) in scaled form with the truncated pseudo-inverse and report.
fn solve_linear(model: &CompiledModel, q: &[f64], rhs: &DVector<f64>, opts: &SolveOptions, what: &str) -> RateResult {
    let sc = scaling(model);
    let (m, n) = (model.n_rows(), model.n_coords());
    let mut j = DMatrix::zeros(m, n);
    scaled_jacobian(model, &sc, q, &mut j);
    if n == 0 || !finite_matrix(&j) || rhs.iter().any(|v| !v.is_finite()) {
        return non_finite_rates(n, "system at this pose");
    }
    let b = DVector::from_iterator(m, rhs.iter().zip(&sc.row_w).map(|(v, w)| v * w));
    let svd = j.clone().svd(true, true);
    let sv = svd.singular_values.clone();
    let smax = sv.iter().fold(0.0_f64, |a, &x| a.max(x));
    let mut z = DVector::zeros(n);
    if let (Some(u), Some(vt)) = (svd.u.as_ref(), svd.v_t.as_ref())
        && smax > 0.0
    {
        for i in 0..sv.len() {
            if sv[i] <= opts.truncation_rel_tol * smax {
                continue;
            }
            let coef = u.column(i).dot(&b) / sv[i];
            z.axpy(coef, &vt.row(i).transpose(), 1.0);
        }
    }
    let rates: Vec<f64> = (0..n).map(|c| z[c] * sc.col_d[c]).collect();
    let res = &j * &z - &b;
    let scale = 1.0 + max_abs(&b);
    let consistent = max_abs(&res) <= opts.rate_tol * scale;
    let svs = singular_values(&j);
    let rank = rank_of(&svs, opts.rank_rel_tol);
    let full = m.min(n);
    let condition_estimate = match (svs.first(), svs.get(full.saturating_sub(1))) {
        (Some(&a), Some(&b)) if full > 0 && b > 0.0 => Some(a / b),
        (Some(_), Some(_)) => None,
        _ => Some(1.0),
    };
    let singularity_warning = rank < full || condition_estimate.is_none_or(|c| c > opts.singular_condition);
    let message = if !consistent {
        format!("No exact {what} here: the pose is singular for this input, so the result is a least-squares estimate.")
    } else if rank < n {
        format!(
            "{what} computed; {} coordinate(s) are free, shown at zero rate (minimum-norm).",
            n - rank
        )
    } else if singularity_warning {
        format!("{what} computed near a singular configuration; values may be very large.")
    } else {
        format!("{what} computed.")
    };
    RateResult {
        rates,
        status: SolveStatus {
            converged: consistent,
            iterations: 0,
            residual_norm: si_residual(&sc, &res),
            rank,
            condition_estimate,
            singularity_warning,
            redundant_constraints: Vec::new(),
            conflicting_constraints: Vec::new(),
            limit_violations: Vec::new(),
            branch_event: None,
            message,
        },
    }
}

/// Velocities `q' = dq/ds` at pose `q` for input rates `ud = du/ds` (one per driver).
/// Time derivatives follow as `q̇ = q' ṡ`.
pub fn velocities(
    model: &CompiledModel,
    q: &[f64],
    ud: &[f64],
    opts: &SolveOptions,
) -> Result<RateResult, SolverError> {
    check_len("pose", model.n_coords(), q.len())?;
    check_len("input rates", model.n_inputs(), ud.len())?;
    if q.iter().chain(ud).any(|v| !v.is_finite()) {
        return Ok(non_finite_rates(model.n_coords(), "pose or an input rate"));
    }
    let mut rhs = DVector::zeros(model.n_rows());
    velocity_rhs(model, ud, &mut rhs);
    Ok(solve_linear(model, q, &rhs, opts, "Velocities"))
}

/// Accelerations `q'' = d²q/ds²` at pose `q` with velocities `qd = q'` and input second
/// derivatives `udd = u''`. Time derivatives: `q̈ = q'' ṡ² + q' s̈`.
pub fn accelerations(
    model: &CompiledModel,
    q: &[f64],
    qd: &[f64],
    udd: &[f64],
    opts: &SolveOptions,
) -> Result<RateResult, SolverError> {
    check_len("pose", model.n_coords(), q.len())?;
    check_len("velocities", model.n_coords(), qd.len())?;
    check_len("input accelerations", model.n_inputs(), udd.len())?;
    if q.iter().chain(qd).chain(udd).any(|v| !v.is_finite()) {
        return Ok(non_finite_rates(
            model.n_coords(),
            "pose, a velocity or an input acceleration",
        ));
    }
    let m = model.n_rows();
    let mut g = DVector::zeros(m);
    gamma(model, q, qd, &mut g);
    let mut rhs = DVector::zeros(m);
    velocity_rhs(model, udd, &mut rhs);
    rhs -= g;
    Ok(solve_linear(model, q, &rhs, opts, "Accelerations"))
}

/// Degrees-of-freedom report (plan §9.7). The structural count is an estimate only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DofReport {
    /// Grübler-type count: 3·(moving bodies) − Σ joint equations (drivers excluded).
    pub structural: i64,
    /// Coordinates minus rank of the joint Jacobian at this pose (drivers excluded).
    pub numerical_mobility: usize,
    /// Coordinates minus rank of the full Jacobian including drivers.
    pub free_after_drivers: usize,
    /// Equations (including drivers) minus rank of the full Jacobian.
    pub redundant_equations: usize,
    /// Constraints involved in the redundancy, where identifiable.
    pub redundant_constraints: Vec<String>,
}

pub fn dof(model: &CompiledModel, q: &[f64], opts: &SolveOptions) -> Result<DofReport, SolverError> {
    check_len("pose", model.n_coords(), q.len())?;
    // The report carries no status, so a pose it cannot be made for is an error.
    check_finite("pose", q)?;
    let sc = scaling(model);
    let (m, n) = (model.n_rows(), model.n_coords());
    let mut j = DMatrix::zeros(m, n);
    scaled_jacobian(model, &sc, q, &mut j);
    let rank_all = rank_of(&singular_values(&j), opts.rank_rel_tol);
    let jj = j.rows(0, model.n_joint_rows).into_owned();
    let rank_joints = rank_of(&singular_values(&jj), opts.rank_rel_tol);
    let redundant_constraints = if rank_all < m {
        dependent_constraint_ids(model, &j, opts.rank_rel_tol)
    } else {
        Vec::new()
    };
    Ok(DofReport {
        structural: n as i64 - model.n_joint_rows as i64,
        numerical_mobility: n - rank_joints,
        free_after_drivers: n - rank_all,
        redundant_equations: m - rank_all,
        redundant_constraints,
    })
}
