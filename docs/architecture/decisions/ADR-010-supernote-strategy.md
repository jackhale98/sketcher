# ADR-010: Supernote strategy

**Status:** Pending evidence — decided at Gate G0 from the browser test · **Date:** 2026-12-14

## Context

The owner uses a Supernote E Ink tablet. Supernote support is milestone M7, but early choices must keep it possible (§13).

## Already in place (rules from day one)

- app-core is DOM-free and enforced by tsconfig (no DOM lib) and `scripts/check-boundaries.mjs`.
- Step mode and "readouts on stroke end" are planned as first-class features (M1/M2).
- The ink test page (`/ink-test/`) is plain ES2015 with no build step, to run in older embedded browsers.

## Evidence to record here (owner, ~1 hour on the device)

Open `<preview URL>/ink-test/` in the Supernote browser and record:

| Item                                                                                     | Result |
| ---------------------------------------------------------------------------------------- | ------ |
| Device / firmware / browser version (user agent from the page)                           |        |
| Stylus reported as `pen`? Pressure range? Tilt?                                          |        |
| Pen events stream continuously while drawing? Sample rate, max gap                       |        |
| Coalesced events available?                                                              |        |
| Subjective latency (1–5) and video-measured latency (frames at known fps)                |        |
| Palm handling: touch events while pen down, any stray marks                              |        |
| Ghosting after Fill black → Clear; refresh time                                          |        |
| Platform support table (WASM reference types, module workers, service worker, IndexedDB) |        |

Then open the app root: does the solver check converge, and how does the step buttons' redraw look?

## Options

1. **PWA with an E Ink display profile** if latency is acceptable and the platform table is green.
2. **Hybrid Android wrapper**: the same web app in a WebView, with a native ink surface passing strokes into app-core. No reimplementation of commands, undo or schema in Kotlin.
3. Undocumented firmware APIs only with a documented fallback.

## Known risk

The WASM build uses reference types and bulk memory (Rust's default wasm32 features) and the app uses module workers. Older WebViews may lack these; the ink page reports both. Fallbacks if missing: build with those features disabled (`-C target-cpu=mvp` with build-std), and/or a classic-worker build.

## Decision

_To be written after the test._
