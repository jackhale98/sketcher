# Milestone 2 report

**Date:** 2026-12-14 · **Status:** built; waiting for Gate G2 (owner's real fit check).

## Exit criteria and evidence

| Exit criterion (plan §15 M2)                                    | Evidence                                                                                                                                                                                               | Met? |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| E2E draw → calibrate → pin → group → move → sweep → min. clear. | `e2e/m2.spec.ts` at phone, tablet and desktop sizes. Every value is worked out by hand in the test: 15.0 mm before the move, 25.0 mm ✓ after moving 10 mm, sweep minimum 25.0 mm at 0, maximum 40.3 mm | ✅   |
| Clearance matches analytic fixture                              | `clearance.test.ts`: circle–circle and circle–segment closed forms within 0.01 mm; brute-force equivalence on random sets; overlap; stroke tolerance. `study.test.ts`: slide sweep 15 mm − travel      | ✅   |
| Save/reload preserves everything                                | E2E reads the stored document before and after reload: parts, measurement with target, sweep; images: blob present after reload and underlay still calibrated                                          | ✅   |
| 👤 G2: owner uses it for a real fit check                       | —                                                                                                                                                                                                      | 👤   |

## Tests

| Suite                                                                                                          | Result                                |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| app-core (M1 suites + parts, clearance, measurements, sweeps, measure/pick/select tools, calibration of parts) | 106 passed                            |
| sketch                                                                                                         | 7 passed                              |
| schema                                                                                                         | 37 passed                             |
| web worker handler vs real WASM                                                                                | 4 passed                              |
| Rust (unchanged since M0)                                                                                      | 18 passed                             |
| E2E (phone, tablet, desktop)                                                                                   | 74 passed, 1 skipped (wheel on phone) |

Two E2E races fixed on the way: the status bar showed "Saved" before the sketch had loaded (now "Opening…", a real fix, not only a test one), and the eraser test read the saved copy before autosave caught up (now polls).

## Decisions

- **Sweeps without the solver** (owner-approved): direct closed-form poses for one free part, stored as ordinary joint + driver + Study data. Details in the ADR-003 addendum. Anything needing the solver is refused with a message rather than approximated.
- **Images** are stored inside the project's IndexedDB as blobs (ADR-007 as written); nothing leaves the device.
- **Pivot is set from the inspector, not dragged.** A draggable pivot marker sat on top of part geometry and stole taps meant for the part. "Set pivot" then a tap is unambiguous. The pivot is a view aid and is not saved with the document.
- **Measurements attach to what you tap.** Snapped key points of loose geometry are referenced directly; tapping part geometry adds a named reference point on that part, so measurements follow the part when it moves or sweeps.
- **Clearance is measured between centrelines.** Ink width is ignored and the inspector says so; freehand strokes are simplified to 0.1 mm by default.
- No new dependencies. Plot is a small local SVG component.
- **Straight lines are drawn in device pixels.** On iPhone (WebKit), finished straight lines vanished while their previews showed: WebKit drops single straight segments stroked in metre coordinates under the large world transform. Curves and ink were unaffected. Segments, polylines, dots and centre crosses are now transformed to pixels before stroking; an E2E test fails if any straight line is drawn under the world transform (verified to fail on the old renderer).

## Performance (sandbox: Node on 2 vCPU; device checks still owed)

- Clearance between two 1,000-sample freehand parts: 0.29 ms per evaluation (it runs on every frame while dragging).
- 200-step sweep of the same: 18 ms. Part outlines are simplified once per shape and moved per pose; the pair search visits segments nearest-first and stops early (exact, checked against brute force). Before this: 1.9 ms and 187 ms.
- App JS 464 KB (124 KB gzip), up from 395 KB / 104 KB in M1.

## Known limits

- Sweeps move one free part. Chains, linkages and coupled motion wait for the solver (M3/M4).
- Clearance is not contact: parts pass through each other in sweeps and the overlap is reported.
- Underlays are not exported yet (export is M5); they live in this browser's storage with the sketch.
- Measurement labels step aside when they would overlap, but crowded drawings still get busy; hide measurements from the inspector.
