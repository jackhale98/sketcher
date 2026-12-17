# Dependency register

Required by plan §7.3 and ADR-012. Adding, removing or replacing an entry is a stop-and-ask trigger. "Bundle" is what reaches users; dev-only tools have no runtime cost. Checked 2026-12-14.

## Runtime (reaches users)

| Package           | Version  | License        | Purpose                                                           | Maintenance                                                                           | Impact                                                      | Why not local                                                              |
| ----------------- | -------- | -------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| svelte            | 5.61     | MIT            | UI framework (plan stack)                                         | Very active                                                                           | ~25 KB gz in app bundle                                     | Framework                                                                  |
| workbox-window    | 7.4      | MIT            | SW registration/update prompt (via vite-plugin-pwa)               | Active (Google)                                                                       | 2 KB gz                                                     | Correct SW update flows are subtle                                         |
| perfect-freehand  | 1.2.3    | MIT            | Ink outlines from raw samples (render-only), in `packages/sketch` | Maintained (Feb 2026 release)                                                         | ~4 KB                                                       | Good pressure-aware outlines are fiddly; plan §7.3 choice                  |
| dexie             | 4.4.7    | Apache-2.0     | IndexedDB persistence (ADR-009)                                   | Very active (Oct 2026 release)                                                        | ~30 KB gz                                                   | Transactions, migrations and querying over raw IndexedDB; plan §7.3 choice |
| nalgebra          | 0.35     | Apache-2.0     | Dense matrices, SVD, symmetric eigen in the solver                | Active (dimforge)                                                                     | Main share of the 454 KB WASM (178 KB gz; M0 was 278 / 120) | Robust SVD is not a small local job                                        |
| serde, serde_json | 1.0      | MIT/Apache-2.0 | Solver model and status (de)serialisation                         | Very active                                                                           | In WASM                                                     | De-facto standard                                                          |
| wasm-bindgen      | =0.2.130 | MIT/Apache-2.0 | JS ↔ WASM bindings                                                | Active; repository github.com/wasm-bindgen/wasm-bindgen (moved from rustwasm in 2025) | Small glue JS (14 KB)                                       | Required by build model                                                    |

Not added: `ulid` (a 60-line local implementation in app-core instead, monotonic and tested), `bits-ui` (native `<dialog>`, `<select>` and buttons have covered M0–M1; revisit when menus or popovers are needed), uPlot (M2, evaluate first).

## Build and test tooling

| Package                         | Version    | License        | Purpose                                                                                             |
| ------------------------------- | ---------- | -------------- | --------------------------------------------------------------------------------------------------- |
| vite                            | 8.4        | MIT            | Dev server and bundler                                                                              |
| @sveltejs/vite-plugin-svelte    | 7.3        | MIT            | Svelte compilation                                                                                  |
| vite-plugin-pwa                 | 2.0        | MIT            | Manifest + Workbox service worker (versioned, prompt-to-update)                                     |
| typescript                      | ~6.0.3     | Apache-2.0     | Types. 7.x (native port) not yet supported by svelte-check at the time of writing                   |
| svelte-check                    | 4.8        | MIT            | Svelte/TS typecheck                                                                                 |
| json-schema-to-typescript       | 16.0       | MIT            | Generate TS types from the schema                                                                   |
| ajv + ajv-formats               | 8.20 / 3.0 | MIT            | Build time only: precompiles the standalone validator; tests check it against runtime Ajv           |
| vitest                          | 5.1        | MIT            | Unit tests                                                                                          |
| @playwright/test                | 1.63.0     | Apache-2.0     | E2E tests, screenshots                                                                              |
| @axe-core/playwright (axe-core) | 4.14.1     | MPL-2.0        | Accessibility rules in the E2E tests (WCAG A/AA); test-only, not shipped. Owner approved 2026-12-16 |
| binaryen                        | 132.0.0    | Apache-2.0     | `wasm-opt` for the WASM build                                                                       |
| prettier (+ plugin-svelte)      | 3.10 / 4.2 | MIT            | Formatting                                                                                          |
| wasm-bindgen-cli (cargo)        | 0.2.130    | MIT/Apache-2.0 | Generates JS bindings. Used instead of wasm-pack per plan §7.3                                      |
| proptest (cargo, dev)           | 1.12       | MIT/Apache-2.0 | Property tests (Jacobians, invariance)                                                              |

CI-only readers for the export tests (M5 exit: exports open in external tools), installed with apt in the E2E job; nothing ships (owner-approved 2026-12-15): qpdf (Apache-2.0, `qpdf --check`), poppler-utils (GPL-2.0, `pdfinfo`, `pdftotext`, `pdftoppm`), librsvg2-bin (LGPL-2.1, `rsvg-convert`). Python's standard `csv` and `xml.etree` read the CSV and SVG. The PDF writer is ~250 lines in app-core (`export-pdf.ts`), so no PDF library was added (ADR-011).

ESLint is not yet configured: TypeScript strict mode, svelte-check and the boundary script cover M0. Adding ESLint is an M1 task in docs/project/m0-tasks.md (needs owner approval as a new dependency).

## Fixture generation (not shipped, not run in CI or the build)

| Package        | Version | License      | Purpose                                                                                                                                                 |
| -------------- | ------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| numpy (Python) | 2.x     | BSD-3-Clause | `scripts/gen_mechanism_fixtures.py`: linear solves for vector-loop velocities/accelerations                                                             |
| scipy (Python) | 1.18    | BSD-3-Clause | Same script: the independent loop-closure solve for the compound gripper (no closed form). Owner-approved 2026-12-15 (added in M3 without asking first) |

The generated fixtures are committed; nothing in the app, the build or CI needs Python. The M0 four-bar generator uses the standard library only.

### Note on wasm-pack (owner decision pending)

Plan §7.3 says wasm-pack "was archived in 2025". Checked 2026-12-14: the **rustwasm GitHub organisation** was archived in September 2025, but wasm-pack itself was transferred to the new `wasm-bindgen` organisation and has had releases since (0.14 and 0.15 in 2026; crates.io lists 0.15.1 with repository `github.com/wasm-bindgen/wasm-pack`). The M0 build uses the wasm-bindgen CLI + wasm-opt as the plan specifies; it works and has fewer moving parts, so there is no need to switch. The plan's stated reason should be corrected; that is an owner edit (stop-and-ask: ADR/plan change).

## Spike-only (never in app bundles)

| Package | Version | License | Purpose                                   |
| ------- | ------- | ------- | ----------------------------------------- |
| konva   | 10.14   | MIT     | Comparison renderer in `spikes/rendering` |

## Transitive Rust licenses (cargo metadata)

All MIT, Apache-2.0, or dual/triple permissive (Zlib, Unlicense, Unicode-3.0 for data). `nalgebra`, `simba`, `approx` are Apache-2.0 only.
