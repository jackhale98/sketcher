# AGENTS.md

Read docs/product/plan.md and the relevant ADRs in docs/architecture/decisions/ before changing code.

## Rules

1. The document (schema) is the source of truth. Never make renderer or framework state authoritative.
2. app-core and sketch packages must not import DOM, Canvas or Svelte. Rust core must not depend on browser or platform APIs.
3. All stored values are SI in the world frame (x right, y up, radians, CCW+). Never put pixels in model or solver state.
4. Every maths change needs tests: residuals, analytic vs finite-difference Jacobians, and fixtures.
5. Never hide solver failure, branch problems, limit violations, broken references or non-finite values.
6. Every entity has a manual authoring path. Assistance only suggests. Never alter raw ink.
7. Every persistent change is an undoable command and survives interruption.
8. No placeholder implementations outside /spikes. Spikes are throwaway and never imported by app code.
9. Work only on the current milestone. A milestone is complete only when its exit criteria, tests and owner gate pass.
10. The app must work fully offline.
11. Stop and ask the owner for any trigger in plan §17.3 (schema/API change, new dependency, ADR change, loosened tolerance, skipped test).
12. UI changes include phone/tablet/desktop screenshots and follow the design principles; no generic dashboard layouts.

## Definition of done

Acceptance criteria met · tests added and passing · lint, format, typecheck clean · no unexplained warnings or dead code · docs/ADRs updated · integrated with existing architecture, not a parallel path.

## Where things are

- `crates/kinematics-core` — Rust solver (constraints, Jacobians, position solve, sampling, drag, rates, clearance, DOF, drawn paths for the path joint — ADR-013, ropes — ADR-017). Tolerances: `src/tolerances.rs` (guarded).
- `crates/kinematics-wasm` — wasm-bindgen boundary. Build with `pnpm build:wasm` (wasm-bindgen CLI, never wasm-pack).
- `crates/project-model` — serde mirror of the project schema, round-trip tested.
- `packages/schema` — canonical JSON Schema, examples, generated TS types (`pnpm gen:types`), validation.
- `packages/app-core` — DOM-free core: commands/undo, calibration, input router, tools, snapping, spatial index, autosave, coordinates, units, solver API.
- `packages/sketch` — DOM-free stroke samples and ink outlines.
- `apps/web` — Svelte 5 PWA shell, solver worker, renderer, E2E tests.
- `apps/supernote` — the Supernote app: Android WebView with native pen ink (ADR-010; plain Java, `build.sh`, tests in `test/`; APK by `.github/workflows/supernote.yml`).
- `spikes/` — throwaway experiments. `fixtures/` — mechanism fixtures with expected values; `fixtures/sketches/` — recognition fixtures (`python3 scripts/gen_sketch_fixtures.py`).
- Milestone task lists and reports: `docs/project/m<N>-tasks.md`, `m<N>-report.md` (M0–M4 done, Gates G2 and G3 accepted; M5 and M6 done, awaiting owner review; M7 open for the owner's device check and Gate G4; M8 done, see m8-report.md). Releases: docs/project/releasing.md. Guarded paths: `.github/guarded-paths.txt`.
- Deploy: CI publishes `main` to GitHub Pages (https://jackhale98.github.io/sketcher/).

## Commands

`pnpm build:wasm` · `python3 scripts/gen_mechanism_fixtures.py` (fixtures; numpy + scipy) · `python3 scripts/gen_path_fixtures.py` (path-joint fixtures; numpy) · `pnpm test` · `pnpm test:rust` · `pnpm test:e2e` · `pnpm typecheck` · `pnpm check:boundaries` · `pnpm check:generated` · `pnpm format:check` · `pnpm dev`
