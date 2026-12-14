//! GUARDED FILE — default numerical tolerances for the solver.
//!
//! Loosening any value to make a test pass is forbidden without owner approval (plan §17.3).
//! CI fails a pull request that changes this file unless it carries the `owner-approved` label.
//! Record the reason for any change in docs/architecture/decisions/ADR-003-solver-strategy.md.
//!
//! M0 values are unchanged. M3 added the limit, sampling, drag and rate settings (new fields,
//! nothing loosened); see ADR-003 "M3 additions".

use crate::solver::SolveOptions;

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
