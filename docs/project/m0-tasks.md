# Milestone 0 — task list

Small, testable tasks (plan §17.5). Status as of 2026-12-14. ✅ done · 👤 needs the owner · ⏭ moved to M1 (recorded, not built early).

| #   | Task                                                           | Acceptance criteria                                                                                                   | Status                                    |
| --- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | Monorepo structure (pnpm workspaces + Cargo workspace)         | `pnpm install`, `cargo test --workspace` work from a clean clone                                                      | ✅                                        |
| 2   | AGENTS.md, plan in `docs/product/plan.md`                      | Matches plan §18; links to commands and guarded files                                                                 | ✅                                        |
| 3   | ADR drafts 001–012                                             | Each has context, options, decision, trade-offs, revisit conditions                                                   | ✅ (005, 010, 012 await the owner)        |
| 4   | Coordinate/unit conventions doc + transform tests              | `screenToWorld`/`worldToScreen` round-trip, y-flip, zoom-about-point, DPR matrix tested                               | ✅ 10 tests                               |
| 5   | JSON Schema v1 + valid/invalid examples                        | 3 valid examples pass; 14 invalid examples fail at the expected layer (schema vs integrity) for the stated reason     | ✅ 19 tests                               |
| 6   | Generated TS types + CI staleness check                        | `pnpm check:generated` clean                                                                                          | ✅                                        |
| 7   | Rust serde types round-trip schema examples                    | All valid examples round-trip exactly; shape-invalid rejected                                                         | ✅                                        |
| 8   | Solver API contract + array layouts                            | `docs/architecture/solver-api.md`; TS types in app-core                                                               | ✅                                        |
| 9   | Rust core: revolute + angle driver, analytic Jacobians         | Residual tests; FD Jacobian proptest                                                                                  | ✅                                        |
| 10  | Damped Gauss–Newton/SVD solver with full status                | Converges from a rough sketch pose; redundant, unreachable, non-finite and wrong-length cases reported; deterministic | ✅                                        |
| 11  | Four-bar fixture with closed-form comparison                   | Both branches, full cycle, within 1e-9 m / 1e-9 rad; ≤ 6 iterations per 15° step                                      | ✅                                        |
| 12  | DOF report                                                     | Four-bar: structural 1, mobility 1, free after driver 0                                                               | ✅                                        |
| 13  | WASM build with wasm-bindgen CLI + wasm-opt                    | `pnpm build:wasm` produces bindings; version pin checked                                                              | ✅                                        |
| 14  | Typed worker boundary with latest-wins                         | Handler tested against real WASM in Node; latest-wins and transfer semantics tested                                   | ✅ 4 + 7 tests                            |
| 15  | Svelte/Vite PWA shell, design tokens, version + commit visible | E2E: loads, version/commit in About                                                                                   | ✅                                        |
| 16  | Offline                                                        | E2E: reload with network off still solves                                                                             | ✅                                        |
| 17  | Rendering spike (`/spikes`)                                    | Canvas 2D vs Konva at 1k/5k/10k; results recorded                                                                     | ✅ sandbox · 👤 devices                   |
| 18  | Bare ink page for the Supernote test                           | Records pointer type, rate, pressure, palm, cancels, support table; report export                                     | ✅ · 👤 run on Supernote                  |
| 19  | CI with per-PR preview deployment                              | Workflow: rust, web, guarded paths, Cloudflare Pages deploy + PR comment                                              | ✅ written · 👤 needs repo + secrets      |
| 20  | Boundary enforcement                                           | DOM-free app-core (tsconfig + script); no spike imports                                                               | ✅                                        |
| 21  | Performance measurement path                                   | In-app benchmark; budgets and results docs                                                                            | ✅ sandbox · 👤 devices                   |
| 22  | Choose license                                                 | ADR-012                                                                                                               | 👤                                        |
| 23  | ESLint configuration                                           | Lint clean in CI                                                                                                      | ⏭ M1 (new dependency → owner approval)    |
| 24  | Ajv standalone precompiled validator                           | Validation in the app bundle without `new Function`                                                                   | ⏭ M1 (first time the app loads documents) |

## Gate G0 checklist (owner)

1. Open the preview on phone and tablet: solver check converges, steps and branch switch work, ⓘ shows version and commit.
2. Run ⓘ → _Run benchmark_ on each device; paste into docs/testing/performance.md.
3. Run `/spikes/rendering/` → _Run both_ at 5000 on phone and tablet; paste results. Confirm or change ADR-005.
4. Open `/ink-test/` on phone/tablet with stylus and on the **Supernote browser**; download the report; fill ADR-010's evidence table.
5. Choose the license (ADR-012).
6. Create the GitHub repo and Cloudflare Pages project, add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and create the `owner-approved` label.
