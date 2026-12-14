# Milestone 1 report

**Date:** 2026-12-14 · **Status:** complete. Gate G1: the owner accepted the drawing feel on 2026-12-14 (phone).

## Exit criteria and evidence

| Exit criterion (plan §15 M1)                                | Evidence                                                                                                                            | Met?                           |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Drawing stable through zoom/pan/resize/orientation          | E2E at phone, tablet and desktop sizes: wheel and pinch zoom, pan, reload; view stored with the document                            | ✅ (orientation: 👤 on device) |
| No lost strokes in cancel/background tests                  | Unit: cancel and page-hide end the gesture with reason `cancel` and the pen tool commits; E2E: `pointercancel` keeps all 11 samples | ✅                             |
| Calibration round-trips through save/load                   | E2E: calibrate, read the saved document from IndexedDB, undo/redo, reload                                                           | ✅                             |
| Readout values match unit tests                             | Readouts computed by `readout.ts` (unit tested); E2E checks `L ~55.0 mm` for a 221 px drag at 0.25 mm/px with 1 mm snapping         | ✅                             |
| 👤 G1: owner draws and calibrates on phone, tablet, desktop | Owner: "The drawing is good" (phone)                                                                                                | ✅                             |

## Tests

| Suite                                                                                                                                            | Result                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| app-core (commands, history, calibration, spatial index, hit testing, snapping, input router, tools, autosave, transforms, units, solver client) | 74 passed                             |
| sketch (stroke builder, outline, scale-independence)                                                                                             | 7 passed                              |
| schema (examples + precompiled validator equivalence)                                                                                            | 37 passed                             |
| web worker handler vs real WASM                                                                                                                  | 4 passed                              |
| Rust (unchanged since M0)                                                                                                                        | 18 passed                             |
| E2E (phone, tablet, desktop): sketch flows, solver check, offline, no service worker, device pages                                               | 62 passed, 1 skipped (wheel on phone) |

## Decisions

- Calibration scales content **and** the nominal scale about the reference start (ADR-001), so the view stays put and later input is at true scale.
- perfect-freehand outlines are computed in pen-width units and scaled back to metres: the library's thresholds are absolute and produced blobs at metre scale (caught in screenshots, now covered by a scale test).
- ULID is a local 60-line implementation (no dependency); Bits UI not needed yet.
- The validator is precompiled (Ajv standalone, first error only) so loading works under strict CSPs; Ajv is build-time only.
- The M0 solver check moved to `#solver-check`.

## Performance (sandbox: headless Chrome, software rendering, 2 vCPU)

- 2,000 strokes all on screen (worst case, no culling): zoom frame median 23 ms, p95 42 ms (≈ 43 fps). Budget: 60 fps target, ≥ 30 fps floor at 5,000 strokes on a mid-range phone. Needs a device check; if short, cache the static scene as a bitmap during gestures.
- App JS 395 KB (104 KB gzip): Svelte runtime, Dexie and the validator dominate. Revisit in M8.

## Known limits

- One finger on a phone draws until a stylus is used; there is no visible "pan" mode for finger-only phones besides two fingers (by design, §5.2).
- Moving or rotating strokes is not in M1; it arrives with bodies in M2.
- Lasso, annotations and layers are M6.
