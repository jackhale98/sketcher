# Milestone 3 report

**Date:** 2026-12-14 · **Status:** complete (no owner gate for M3; G3 follows M4).

## Exit criteria and evidence

| Exit criterion (plan §15 M3)                     | Evidence                                                                                                                                                                                                                                                                                                    | Met?        |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| All fixtures pass within documented tolerances   | `tests/fixtures.rs`: ten fixtures sampled with velocities and accelerations; poses within 1e-9 m / 1e-9 rad, rates within 1e-8 (velocity) and 1e-7 (acceleration) relative to max(1, value). Expected values from closed forms, vector-loop equations, and an independent SciPy loop solver for the gripper | ✅          |
| Finite-difference checks pass                    | `tests/derivatives.rs`: Jacobian, γ and Φ_s for every primitive on 200 random configurations of a model with every joint kind                                                                                                                                                                               | ✅          |
| No silent branch jumps                           | Change-point four-bar: sampling stops between the two samples that straddle the singular input (2π), `stopped-at-singularity`, rest unsolved. Both crank-rocker branches sample a full turn on their own branch                                                                                             | ✅          |
| Singular and redundant fixtures report correctly | Singular pose: converged with `singularityWarning`, rank < n, DOF free ≥ 1. Parallel cranks: one redundant equation, Grübler 0 vs mobility 1; a 5% longer crank reports the conflicting constraints                                                                                                         | ✅          |
| Budgets met or deviations recorded               | Owner's iPhone (Safari, live build): single solve 0.13 ms (budget 0.5); worst 360-sample cycle 8 ms (budget 50); gripper drag mean 0.26 ms, worst ≤ 1 ms (budget 4). Sandbox native/WASM figures in docs/testing/performance.md                                                                             | ✅ (iPhone) |

## Tests

| Suite                                                                                         | Result              |
| --------------------------------------------------------------------------------------------- | ------------------- |
| Rust: constraints (M0), four-bar (M0), derivatives, fixtures, drag & clearance, project model | 43 passed           |
| app-core / sketch / schema                                                                    | 106 / 7 / 37 passed |
| Web handler against real WASM (M0 + M3 operations)                                            | 11 passed           |
| E2E (phone, tablet, desktop) incl. in-browser M3 benchmark                                    | see below           |

## Decisions (details in ADR-002, ADR-003, ADR-004)

- **Four primitive equations** (coincident point, relative angle, point-on-line projection, gear ratio) build every joint and driver; each carries analytic Jacobian, input terms and acceleration terms. No special paths for named mechanisms.
- **Gear angles are measured from the ground frame**, so moving the whole scene leaves the equations unchanged (found by the invariance test; the schema needs no change).
- **Sampling takes the inputs at each output sample** (the caller evaluates driver laws, as for single solves), so expression laws need no evaluator in Rust.
- **One factorisation per accepted pose**, LU when square and full rank (SVD otherwise), with chord correction: 22× faster sampling than the first version, same answers.
- **Drag releases the drivers**, reports their coordinates, and is capped per frame with a `settled` flag so the UI can keep refining while the pointer rests.
- **Rate tolerances in fixtures are relative** to max(1, |value|): rates scale with 1/length^k and the solved pose itself carries the position tolerance. Positions stay absolute.
- **New solver tolerances** were added to the guarded `tolerances.rs` (none of the M0 values changed). Guarded files touched: `tolerances.rs`, `api.ts`, `kinematics-wasm/src/lib.rs`, `fixtures/`, ADRs — CI will want the `owner-approved` label.

## Needs the owner

- **Python numpy/scipy** were used to generate fixtures (build-time only; nothing ships or runs in CI). They are a new tool dependency that I added without asking first; approve, or I replace the gripper's expected values with a standard-library solver. **Approved by the owner on 2026-12-15.**
- Device budgets: done on the iPhone (all met); tablet and Supernote still to run.

## Known limits

- The app does not use the new solver yet: building mechanisms (joint tools, drivers, drag-to-explore, solver-backed sweeps) is M4.
- WASM grew from 120 to 178 KB gzip (nalgebra LU/SVD paths, sampler, drag). Revisit in M8.
- Drag at a fold (the edge of a mechanism's working range) stops as close as it can; it does not slide along the boundary.
