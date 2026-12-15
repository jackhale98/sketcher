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
//! Branch monitoring: when the system is fully determined (rank = number of coordinates), a
//! square set of independent rows is chosen at the start and the sign of its determinant is
//! tracked. A sign change means the path crossed a singular configuration, where branches
//! meet; the sampler stops there and marks the rest invalid instead of continuing on a
//! branch it cannot vouch for. A condition estimate above `singular_condition` also stops it.

use nalgebra::{DMatrix, DVector};

use crate::constraints::{gamma, velocity_rhs};
use crate::error::SolverError;
use crate::model::CompiledModel;
use crate::solver::{
    BranchEvent, Factor, LimitViolation, Scaling, SolveOptions, SolveStatus, check_len, chord, limit_violations,
    newton, scaled_jacobian, scaling, si_residual,
};

/// Validity code of each sample.
pub const SAMPLE_VALID: u8 = 0;
/// Solved, but a range limit is violated.
pub const SAMPLE_LIMIT: u8 = 1;
/// Not solved (sampling stopped before or at this sample).
pub const SAMPLE_UNSOLVED: u8 = 2;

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

/// Indices of a maximal set of independent rows (greedy Gram–Schmidt, in row order).
fn independent_rows(j: &DMatrix<f64>, want: usize) -> Vec<usize> {
    let n = j.ncols();
    let mut basis: Vec<DVector<f64>> = Vec::new();
    let mut rows = Vec::new();
    let scale = (0..j.nrows()).map(|r| j.row(r).norm()).fold(0.0_f64, f64::max);
    for r in 0..j.nrows() {
        if rows.len() == want {
            break;
        }
        let mut v = DVector::from_iterator(n, j.row(r).iter().copied());
        for b in &basis {
            let c = b.dot(&v);
            v.axpy(-c, b, 1.0);
        }
        let norm = v.norm();
        if norm > 1e-6 * scale {
            basis.push(v / norm);
            rows.push(r);
        }
    }
    rows
}

fn det_sign(j: &DMatrix<f64>, rows: &[usize]) -> f64 {
    let sub = DMatrix::from_fn(rows.len(), j.ncols(), |r, c| j[(rows[r], c)]);
    sub.determinant().signum()
}

/// Rates at a pose from its factorisation: solve `J x = rhs` (SI rows), return `x` (SI coords).
fn rates_from(model: &CompiledModel, sc: &Scaling, f: &Factor, rhs: &DVector<f64>, opts: &SolveOptions) -> Vec<f64> {
    let b = DVector::from_iterator(rhs.len(), rhs.iter().zip(&sc.row_w).map(|(v, w)| v * w));
    let z = f.solve(&b, opts.truncation_rel_tol);
    (0..model.n_coords()).map(|c| z[c] * sc.col_d[c]).collect()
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
    let first = if non_finite {
        None
    } else {
        Some(newton(model, &sc, m, u_at(0), &mut q, opts, opts.max_iterations))
    };
    let mut j = DMatrix::zeros(m, n);
    let mut rows: Vec<usize> = Vec::new();
    let mut sign = 0.0;
    let mut stopped_at = None;
    // Factorisation of the Jacobian at the current accepted pose.
    let mut fac: Option<Factor> = None;

    match first {
        Some(o) if o.converged => {
            iterations += o.iterations;
            worst_residual = worst_residual.max(si_residual(&sc, &o.r));
            scaled_jacobian(model, &sc, &q, &mut j);
            let f = Factor::for_continuation(&j, opts).ok_or_else(|| SolverError::InvalidModel("SVD failed".into()))?;
            if f.rank(opts.rank_rel_tol) == n && n > 0 {
                rows = independent_rows(&j, n);
                sign = det_sign(&j, &rows);
            }
            if f.condition().is_none_or(|c| c > opts.singular_condition) {
                near_singular = true;
            }
            fac = Some(f);
        }
        _ => {
            event = Some(BranchEvent::ContinuationFailed);
            stop_reason = if non_finite {
                "the inputs or start pose contain a non-finite value".into()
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
                let pred_norm = (0..n).map(|c| (pred[c] / sc.col_d[c]).powi(2)).sum::<f64>().sqrt();
                // Corrector: chord iterations on the same factorisation, then full Newton.
                let mut o = chord(model, &sc, f, &ut, &mut qn, opts, opts.corrector_iterations);
                if !o.converged {
                    qn.copy_from_slice(&q_pred);
                    o = newton(model, &sc, m, &ut, &mut qn, opts, opts.corrector_iterations);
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
                if ok {
                    // Branch monitor at the new point.
                    scaled_jacobian(model, &sc, &qn, &mut j);
                    let crossed = !rows.is_empty() && det_sign(&j, &rows) != sign;
                    if crossed {
                        event = Some(BranchEvent::StoppedAtSingularity);
                        stop_reason = format!(
                            "between steps {} and {} the mechanism passed a singular position, where it could carry on in two ways (links lining up); it stopped there rather than guess",
                            i,
                            i + 1
                        );
                        stopped_at = Some(i);
                        break;
                    }
                    let fnew = Factor::for_continuation(&j, opts)
                        .ok_or_else(|| SolverError::InvalidModel("SVD failed".into()))?;
                    let cond = fnew.condition();
                    fac = Some(fnew);
                    iterations += o.iterations;
                    worst_residual = worst_residual.max(si_residual(&sc, &o.r));
                    q = qn;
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
