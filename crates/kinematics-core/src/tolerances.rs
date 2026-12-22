//! GUARDED FILE — default numerical tolerances for the solver.
//!
//! Loosening any value to make a test pass is forbidden without owner approval (plan §17.3).
//! CI fails a pull request that changes this file unless it carries the `owner-approved` label.
//! Record the reason for any change in docs/architecture/decisions/ADR-003-solver-strategy.md.
//!
//! M0 values are unchanged. M3 added the limit, sampling, drag and rate settings (new fields,
//! nothing loosened); see ADR-003 "M3 additions". The constants below came with the audit fixes of
//! 2026-12-22 (again new, nothing loosened); see the ADR-003 amendment of that date.

use crate::solver::SolveOptions;

// ---------- sampling ----------

/// A step whose correction is more than this part of its prediction is halved, down to
/// [`BEND_MIN_STEP`] of a sample interval, before `corrector_ratio` decides about it: the motion
/// bends within the step, and may do so round a stretch that cannot be reached.
pub(crate) const BEND_RATIO: f64 = 0.05;
pub(crate) const BEND_MIN_STEP: f64 = 1.0 / 32.0;
/// Most the rate may fall within one step. Moving off a dead point it goes as `1/√x`, for which
/// `corrector_ratio` allows no more than a factor of 3.
pub(crate) const RATE_DROP: f64 = 4.0;

// ---------- ropes ----------

/// A rope this far (radians) short of touching a pulley still touches it: rounding of a rope
/// that runs straight past.
pub(crate) const TOUCH_TOL: f64 = 1e-6;
/// Two centres must be further apart than their tangent offset by this (metres).
pub(crate) const RUN_TOL: f64 = 1e-12;
/// A stored pose holds the rope's length, up to whole turns, within this fraction of it.
pub(crate) const LAP_FIT: f64 = 1e-6;
/// Largest driver move (radians, or characteristic lengths) a rope model solves in one go.
pub(crate) const ROPE_WALK_STEP: f64 = 0.5;
/// Most steps of that walk; a longer way takes longer steps.
pub(crate) const ROPE_WALK_MAX: f64 = 400.0;

impl Default for SolveOptions {
    fn default() -> Self {
        SolveOptions {
            residual_tol: 1e-10,
            max_iterations: 50,
            max_damping_attempts: 12,
            truncation_rel_tol: 1e-10,
            rank_rel_tol: 1e-9,
            singular_condition: 1e8,
            limit_tol: 1e-9,
            corrector_iterations: 8,
            corrector_ratio: 0.5,
            max_halvings: 10,
            drag_iterations: 8,
            drag_lambda: 1e-6,
            drag_max_step: 0.25,
            drag_stationary_tol: 1e-6,
            rate_tol: 1e-8,
        }
    }
}
