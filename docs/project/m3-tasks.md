# Milestone 3 — solver core (Rust)

Status as of 2026-12-14. ✅ done · 👤 needs the owner.

| #   | Task                                   | Acceptance criteria                                                                                                                               | Status                |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1   | Constraint set (§9.2)                  | Revolute, prismatic, fixed, pin-in-slot, gear (fixed axes), angle and displacement drivers, from four primitive equations; no per-mechanism paths | ✅                    |
| 2   | Analytic derivatives (ADR-004)         | Φ_q, Φ_s, γ per primitive; finite-difference proptests on a model with every joint kind; residual and invariance tests                            | ✅                    |
| 3   | Position solver (§9.4)                 | M0 solver refactored into a shared core; unchanged behaviour (all M0 tests pass)                                                                  | ✅                    |
| 4   | Range limits (§9.3)                    | Checked after every solve and per sample, never equations; slot ends are limits; reported in status with values                                   | ✅                    |
| 5   | Velocity and acceleration (§9.1)       | `q'` and `q''` per pose and per sample; inconsistency at singular poses reported                                                                  | ✅                    |
| 6   | Sampling with branch continuity (§9.5) | Predictor–corrector with step halving; stop at singularity or failed continuation; remaining samples invalid; never jumps branches                | ✅                    |
| 7   | Drag solving (§9.6)                    | Null-space Gauss–Newton with Newton (chord) correction; unreachable targets as close as possible; unrelated parts untouched; joints always hold   | ✅                    |
| 8   | DOF report (§9.7)                      | Structural, numerical mobility, free after drivers, redundant equations and constraints (M0, checked on new fixtures)                             | ✅                    |
| 9   | Status object (§9.8)                   | Every result carries one; branch events and limit violations populated                                                                            | ✅                    |
| 10  | Clearance in Rust (§9.9)               | Segments, circles, arcs, polylines; bounding-box broad phase; overlap flag; matches the TS clearance                                              | ✅                    |
| 11  | Fixtures (§9.10)                       | All eight kinds (ten files) with expected poses, velocities, accelerations from independent formulations                                          | ✅                    |
| 12  | WASM and TS API                        | `sample`, `dragSolve`, `velocities`, `accelerations`, `clearance`, `jointCoords` through worker and client; handler tests against real WASM       | ✅                    |
| 13  | Budgets (§14.4)                        | Single solve, 360-sample cycle for every fixture, drag step — native and WASM                                                                     | ✅ sandbox; 👤 device |
