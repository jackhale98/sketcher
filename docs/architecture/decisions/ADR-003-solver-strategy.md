# ADR-003: Position, drag and sampling solver strategy

**Status:** Accepted. Position solving implemented in M0; sampling, drag, rates and limits in M3. · **Date:** 2026-12-14

## Context

The solver is the highest-risk subsystem (§9). It must be deterministic, report every failure, handle redundant and under-constrained systems, and never jump branches silently.

## Options

1. In-house damped Gauss–Newton with SVD on `nalgebra`. **Chosen** (plan default).
2. Basin (external solver) as runtime. Deferred: may be a test cross-check; adopting it needs benchmark evidence on the fixture set (§9.4). Not evaluated in M0 — no Basin dependency was added.
3. General nonlinear least-squares libraries. Rejected: we need control over status reporting and continuation.

## Decision (implemented)

- Absolute coordinates per body; residuals and analytic Jacobians per constraint.
- Dimensionless scaling: length rows ÷ L, position columns × L (L = characteristic length, given or derived from geometry). Tolerances are therefore model-size independent.
- Step `δz = −Σ v_i σ_i/(σ_i²+μ) (u_iᵀ r)` over singular triplets with σ_i > 1e-10·σ_max. With μ = 0 this is the minimum-norm Gauss–Newton step: redundant-but-consistent systems converge, under-constrained bodies do not drift. If a step does not reduce ‖r‖, μ grows (×10 from 1e-6·σ_max²) up to 12 times; otherwise μ shrinks.
- Converged when max scaled residual ≤ 1e-10; cap 50 iterations. Defaults live in `crates/kinematics-core/src/tolerances.rs` (guarded in CI).
- Diagnostics at the final iterate: rank (σ > 1e-9·σ_max), condition estimate, singularity warning (rank-deficient or condition > 1e8), redundant constraints (left null space via eigen-decomposition of JJᵀ, which covers m > n), conflicting constraints (rows with large residual at a least-squares stall, since Jᵀr ≈ 0 puts r in the left null space).
- Deterministic: no randomness, fixed iteration order; tested bit-for-bit.

## Decision (M3, implemented)

**Factorisation reuse.** One factorisation of the scaled Jacobian at an accepted pose serves the predictor, the corrector, the branch monitor and the rate outputs there. When the Jacobian is square and clearly full rank (the usual driven mechanism) it is an **LU** with a 1-norm condition estimate (Hager's method, as in LAPACK `gecon`, within a factor n of the 2-norm); otherwise a **full SVD** (redundant or under-constrained systems keep minimum-norm behaviour). Statuses still report the exact SVD condition. Correction uses **chord iterations** on that factorisation (one extra iteration after reaching the tolerance, because chord converges linearly and would otherwise stop just inside it), falling back to full damped Newton if it does not converge.

**Sampling (§9.5).** The caller passes the inputs at each output sample (it evaluates driver laws, as for single solves); between samples they are interpolated linearly for the intermediate continuation steps only — every output pose is solved exactly at its own inputs. Predictor: tangent `Φ_q q_t = Δu`. A step is accepted only if the corrector converges within `corrector_iterations` (8) and ‖correction‖ ≤ `corrector_ratio` (0.5) × ‖prediction‖ (+ 1e3·residual tolerance); otherwise the step is halved, at most `max_halvings` (10) times, then sampling stops with `continuation-failed`. Branch monitor: when the system is fully determined, a square set of independent rows is chosen at the start and the sign of its determinant is tracked; a sign change means the path crossed a singular configuration where branches meet, and sampling stops with `stopped-at-singularity`. A condition estimate above 1e8 inside an interval also stops it. Remaining samples are marked unsolved (code 2, NaN rows). Range limits are checked at every sample (code 1); the study's `onInvalid` decides whether to stop. Velocities and accelerations per sample, when input rates are given, come from the same factorisation.

**Drag (§9.6).** Drivers are released (only joint rows are used); the result reports the driver coordinates at the new pose. Each iteration takes a Levenberg-damped Gauss–Newton step `α = −(AᵀA + λI)⁻¹Aᵀe` in the null space `N` of the joint Jacobian (`A = ∂p/∂q · N`), capped in size, then corrects back onto Φ = 0 with chord iterations, halving the step until the distance decreases. The plan's `λ‖q − q_prev‖²` is applied per iteration (q_prev = the previous iterate): α lies in the range of Aᵀ, so directions that do not move the grabbed point are never used and unrelated parts stay exactly where they were (tested). The factorisation is reused across a frame's iterations and refreshed only when a step had to be cut back. A call stops when the point reaches the target, when it is stationary (projected gradient ≤ 1e-6 relative: the closest reachable point), or at the per-call cap of 8 iterations; `settled` tells the caller whether calling again with the same target would do more. Constraints are never violated to follow the cursor.

**Rates (§9.1).** `Φ_q q' = u'` and `Φ_q q'' = −γ + u''`, with the analytic γ terms per primitive listed in `constraints.rs`; minimum-norm through the same factorisation. At a singular pose the system may be inconsistent: the status says so (`converged: false`) and the values are least-squares.

**Gear angles** are measured from the ground frame (both axes are fixed to it), so a rigid motion of the whole scene leaves every equation invariant.

**New tolerances** (added to the guarded `tolerances.rs`; no M0 value changed): `limit_tol` 1e-9, `corrector_iterations` 8, `corrector_ratio` 0.5, `max_halvings` 10, `drag_iterations` 8, `drag_lambda` 1e-6, `drag_max_step` 0.25 (scaled), `drag_stationary_tol` 1e-6, `rate_tol` 1e-8.

## Evidence

M3: 43 Rust tests. Ten fixtures (plan §9.10) sampled with velocities and accelerations against independently computed values (closed forms; vector-loop equations; a separate SciPy loop solver for the multi-loop gripper); the change-point four-bar stops between the samples that straddle its singular input; parallel cranks report one redundant equation and, with a lengthened crank, the conflicting constraints; analytic Jacobians and γ terms match finite differences on random configurations of a model containing every joint kind. Budgets (native / WASM in headless Chrome on the sandbox): worst 360-sample cycle 6.3 / 10.3 ms (budget 50), worst gripper drag step 1.7 / 1.0 ms (budget 4; the WASM figure is timer-rounded). Device numbers are still owed.

M0: 16 Rust tests including the four-bar closed form on both branches through a full cycle (≤ 6 iterations per 15° step), rigid-transform invariance (proptest), redundant and unreachable cases. Sandbox benchmark: ~0.05 ms mean per four-bar solve in WASM (budget 0.5 ms). Device numbers: docs/testing/performance.md.

## Revisit if

Fixture benchmarks miss budgets on mid-range phones, or M3 fixtures (singular, redundant parallel, compound gripper) expose diagnostics that SVD alone cannot explain.

## Addendum (M2, owner-approved 2026-12-14): direct pose sweeps until M3

The plan allows M2 sweeps to run before the M3 solver exists. M2 implements them as **direct pose sweeps for a single free part**, behind the same model the solver will use:

- A sweep is stored as ordinary model data: a ground reference point and a part reference point at the anchor, a `prismatic` (slide) or `revolute` (rotate) joint with `purpose: "sweep"`, a linear driver, and a `Study` over `s ∈ [0, 1]`. Nothing in the file is sweep-specific beyond `purpose`.
- `evaluateStudy` (app-core, TypeScript) computes each pose in closed form from the joint and the driver law. It refuses, with a plain message, anything that needs the solver: more than one driver, expression laws, or a swept part that is joined to anything else.
- In M3/M4 the same studies are evaluated by the WASM solver instead; the closed-form path stays as a test oracle. No schema change is needed for the switch.
