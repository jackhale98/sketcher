# Milestone 0 report

**Date:** 2026-12-14 · **Status:** implementation complete; waiting on Gate G0 (owner device tests and decisions).

## Exit criteria and evidence

| Exit criterion (plan §15 M0)                  | Evidence                                                                                                                                                                                                                    | Met?                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| App loads offline                             | Playwright `works offline after the first visit`: load, wait for the service worker, go offline, reload, the solver converges and matches the closed form. Passes at phone, tablet and desktop sizes.                       | ✅                                |
| WASM callable from TS in a worker             | `apps/web/test/handler.test.ts` runs the worker handler against the real release WASM in Node (4 tests). E2E drives the real module worker in Chrome.                                                                       | ✅                                |
| Four-bar test passes                          | `crates/kinematics-core/tests/four_bar.rs`: fixture checked against an independent closed form; solver tracks both branches through a full cycle within 1e-9 m / 1e-9 rad; rough-sketch start converges in ≤ 10 iterations. | ✅                                |
| Rendering decision recorded with measurements | ADR-005 (Proposed) with spike measurements from the sandbox.                                                                                                                                                                | ✅ sandbox · 👤 device runs at G0 |
| Supernote browser evidence recorded           | Ink test page built and served at `/ink-test/`; ADR-010 has the evidence table.                                                                                                                                             | 👤 owner runs it                  |

## Tests and results

| Suite                                                              | Command                                                                 | Result    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------- | --------- |
| Rust (solver, fixtures, FD Jacobians, proptest, schema round-trip) | `cargo test --workspace`                                                | 18 passed |
| Rust lint/format                                                   | `cargo clippy -- -D warnings`, `cargo fmt --check`                      | clean     |
| Schema (valid/invalid examples)                                    | `pnpm --filter @mechsketch/schema test`                                 | 19 passed |
| app-core (transforms, units, latest-wins, client)                  | `pnpm --filter @mechsketch/app-core test`                               | 24 passed |
| Worker handler vs real WASM                                        | `pnpm --filter @mechsketch/web test`                                    | 4 passed  |
| E2E (phone, tablet, desktop; incl. offline and no-service-worker)  | `pnpm test:e2e`                                                         | 21 passed |
| Typecheck, format, boundaries, generated types                     | `pnpm typecheck`, `format:check`, `check:boundaries`, `check:generated` | clean     |

## Decisions made (see ADRs)

- Schema v1 refinements of plan §8.4 (ADR-002): joints reference body reference points by id; measurements are a discriminated union; flat stroke samples; `onInvalid` on studies; `createdAt`/`modifiedAt`.
- Solver API refinements (ADR-002): nullable `residualNorm`/`conditionEstimate`; driver inputs are coordinate values with laws evaluated by the caller.
- Solver details (ADR-003): dimensionless scaling; minimum-norm LM steps; conflicting constraints identified from the residual at a least-squares stall; tolerances in a guarded file.
- Hosting for previews: Cloudflare Pages (native per-branch preview URLs).
- Native `<dialog>` instead of Bits UI in M0; Bits UI arrives with M1's tools.

## Performance (sandbox: headless Chrome, software rendering, 2 vCPU)

- Four-bar solve ≈ 0.05 ms mean in WASM (budget 0.5 ms); 360-step cycle 16.9 ms (budget 50 ms).
- WASM 278 KB (120 KB gzip); app JS 79 KB (30 KB gzip).
- Rendering spike at 5,000 strokes: Canvas 2D render 0.9 ms median vs Konva 39 ms.
  Device numbers are still needed: docs/testing/performance.md.

## Open risks (docs/project/risks.md)

- The WASM build uses reference types and bulk memory, and the app uses module workers. Older E Ink browsers may lack them; the ink page checks all of them.
- Preview deployments need the owner's repo and Cloudflare secrets.
- Plan §7.3's reason for excluding wasm-pack is outdated: it was transferred to the `wasm-bindgen` org, not abandoned. The build follows the plan anyway.

## Environment note

The agent sandbox could not download Rust's prebuilt wasm32 standard library, so the WASM build here used `KS_BUILD_STD=1` (std built from the official Rust source on GitHub). CI and normal machines use the standard `rustup` target from `rust-toolchain.toml`; the script supports both.

## Next: Milestone 1 (after G0 sign-off)

Thin sketch engine: pan/zoom and input rules (ADR-006), freehand ink with perfect-freehand, line/circle/arc tools, select/erase, undo/redo (ADR-008), autosave and recovery (ADR-009), scale state and calibration, live readout chip, snapping, display units. Also ESLint and the Ajv standalone validator.
