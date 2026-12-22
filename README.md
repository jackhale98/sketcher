# Mechanical Sketchbook & Kinematics Explorer

An offline-first PWA for measured mechanical sketching and planar kinematics: draw at real scale, measure as you draw, move parts to check fit and clearance, then connect them with joints and explore the motion.

**Status: Milestone 3 (solver core) complete; Gate G2 (fit check) still open.** The Rust solver now handles revolute, prismatic, fixed, pin-in-slot and gear joints with range limits, velocities and accelerations, sampling that stops at singularities instead of jumping branches, drag solving and clearance, all checked against ten independent fixtures. The app uses it from M4 (mechanisms and motion). The M2 features (parts, measurements, sweeps, images) are what you can use today. See [docs/project/m3-report.md](docs/project/m3-report.md).

**Live:** https://jackhale98.github.io/sketcher/ — deployed by CI (GitHub Pages) on every push to `main`. The solver check is at `#solver-check`.

- Product and implementation plan: [docs/product/plan.md](docs/product/plan.md)
- Rules for coding agents: [AGENTS.md](AGENTS.md)
- Architecture: [docs/architecture/overview.md](docs/architecture/overview.md) and [ADRs](docs/architecture/decisions/)

## Getting started

Requirements: Node 22+, pnpm 10, Rust (installed automatically from `rust-toolchain.toml` by rustup), and the wasm-bindgen CLI at the pinned version:

```sh
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install
pnpm build:wasm        # Rust → WASM (wasm-bindgen CLI + wasm-opt)
pnpm dev               # http://localhost:5173
```

Tests:

```sh
pnpm test:rust         # solver, fixtures, Jacobian checks, schema round-trip
pnpm test              # schema validation, app-core, worker handler against the real WASM
pnpm build && pnpm build:spikes && pnpm test:e2e   # Playwright at phone/tablet/desktop sizes
```

## Repository layout

```text
crates/kinematics-core   Rust planar solver (no platform deps)
crates/kinematics-wasm   wasm-bindgen boundary
crates/project-model     serde types for the project schema
packages/schema          JSON Schema v1 (canonical), examples, generated TS types, validation
packages/app-core        DOM-free core: document commands, undo, calibration, input rules, tools, snapping, spatial index, solver API
packages/sketch          DOM-free stroke samples and ink outlines
apps/web                 Svelte 5 PWA: shell, solver worker, renderer, ink test page
apps/supernote           Supernote app (Android): the web app plus the firmware pen (ADR-010)
spikes/rendering         throwaway: Canvas 2D vs Konva benchmark
fixtures/mechanisms      mechanism fixtures with expected values
docs/                    plan, ADRs, conventions, API, risks, performance
```

## Device test pages (served with every build)

- `/ink-test/` — stylus/touch input and platform-support test for the Supernote browser (plan §13.2).
- `/spikes/rendering/` — rendering benchmark at 1k/5k/10k strokes.
- In the app, ⓘ → _Run benchmark_ measures solver timing on the device.

## Known limitations

What the app does not do, or does only in part: [docs/product/known-limitations.md](docs/product/known-limitations.md). Releases and their notes: [CHANGELOG.md](CHANGELOG.md), [docs/project/releasing.md](docs/project/releasing.md).

## License

Copyright (C) 2026 the Mechanical Sketchbook authors.

Free software under the GNU Affero General Public License, version 3 or (at your option) any later version ([LICENSE](LICENSE), ADR-012). Every copy and every modified version must stay open source, including one that is only run as a website: its users must be offered its source. The landing page's typeface, Source Serif 4, is under the SIL Open Font License. Third-party components and their licenses: [docs/architecture/dependencies.md](docs/architecture/dependencies.md).
