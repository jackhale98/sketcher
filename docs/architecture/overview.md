# Architecture overview

Summary of the architecture as built in M0, audited against plan §7. Details live in the ADRs.

```text
┌───────────────────────────────────────────────────────────────┐
│ apps/web — Svelte 5 PWA (Vite, vite-plugin-pwa)               │
│   components · renderer (Canvas 2D) · pwa update prompt       │
│   lib/solver: worker.ts ─ handler.ts ─ generated WASM glue    │
├───────────────────────────────────────────────────────────────┤
│ packages/app-core — TS, no DOM (tsconfig lib: ES2022 only)    │
│   coords (screen↔world) · units · solver API + latest-wins    │
├───────────────────────────────────────────────────────────────┤
│ packages/schema — JSON Schema v1 (canonical) · generated TS   │
│   types · Ajv validation · referential integrity              │
├───────────────────────────────────────────────────────────────┤
│ crates/kinematics-wasm — wasm-bindgen boundary                │
│ crates/kinematics-core — Rust: constraints, Jacobians,        │
│   damped Gauss–Newton/SVD, status, DOF (no platform deps)     │
│ crates/project-model — serde mirror of the schema             │
└───────────────────────────────────────────────────────────────┘
```

`packages/sketch` (strokes, fitting) is created in M1 when it has real content; the boundary check already covers it.

## Audit against plan §7.2 (hard boundaries)

| Rule                                          | How it is enforced                                                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Document is the source of truth               | Schema v1 is canonical; TS types generated from it; Rust round-trip tested. M0 has no editable document yet.           |
| app-core/sketch have no DOM, Canvas or Svelte | `lib: ["ES2022"]`, `types: []` in app-core's tsconfig (DOM use fails typecheck) + `scripts/check-boundaries.mjs` in CI |
| Rust core has no browser/UI/platform deps     | `kinematics-core` depends only on nalgebra, serde, serde_json; WASM glue is a separate crate                           |
| UI components contain no solver maths         | Components call `SolverApi`; the renderer only transforms points for drawing (`bodyPointToWorld` from app-core)        |
| Persisted format defined by schema            | Ajv + integrity validation; serde types tested against examples                                                        |
| Every quantity has explicit units and frame   | conventions.md; schema descriptions state units/frames; SI everywhere in storage and solver                            |

## Audit against plan §7.3 (stack)

| Area            | Plan                                              | M0                                                                      | Note                                                         |
| --------------- | ------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| App             | Svelte 5 + TS + Vite                              | ✓ Svelte 5.61, Vite 8.4, TS 6.0                                         |                                                              |
| UI primitives   | Bits UI + own                                     | Own components, native `<dialog>`                                       | Bits UI added in M1 when tool/inspector UI needs it          |
| Ink             | Canvas 2D + perfect-freehand                      | Ink test page uses raw Canvas 2D                                        | perfect-freehand added in M1                                 |
| Scene rendering | Custom Canvas 2D                                  | Custom Canvas 2D (solver check); spike done                             | ADR-005 proposed, owner confirms at G0                       |
| Maths           | Rust + nalgebra                                   | ✓                                                                       |                                                              |
| WASM build      | wasm-bindgen CLI + wasm-opt                       | ✓ 0.2.130 + binaryen 132                                                | wasm-pack status note in dependencies.md                     |
| Solver          | In-house damped Newton/SVD                        | ✓                                                                       | Basin not evaluated yet (optional cross-check)               |
| Worker          | Dedicated worker + WASM                           | ✓ module worker, transferable Float64Arrays                             |                                                              |
| Schema          | JSON Schema canonical, TS generated, serde tested | ✓                                                                       |                                                              |
| IDs             | ULID                                              | Schema enforces ULID pattern                                            | `ulid` package added in M1                                   |
| Persistence     | Dexie                                             | —                                                                       | M1 (ADR-009)                                                 |
| PWA             | vite-plugin-pwa, versioned SW                     | ✓ prompt-to-update, version + commit in About                           |                                                              |
| Plots           | custom or uPlot                                   | —                                                                       | M2                                                           |
| Tests           | Vitest, Playwright, cargo test, proptest          | ✓ all four                                                              |                                                              |
| Hosting         | Static                                            | GitHub Pages from CI on every push to main (owner's choice, 2026-12-14) | No per-PR previews (Pages has one site); PRs are tested only |
