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

## Gate G2 feedback, round 1 (2026-12-14)

| Feedback                                             | Change                                                                                                                                                                                                                                                                               | Evidence                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Angle "does nothing"; 3-point angle not shown        | Angles were created but hard to see. Now drawn with dashed extension lines to the vertex, a larger arc and a label; when the vertex is off-screen the label sits between the lines. Line angle explains that freehand lines need 3-point angle.                                      | `e2e/sheet.spec.ts` angles test, screenshots per size |
| No origin / reference frame                          | Origin axes drawn at (0, 0). **Set origin** (status bar ⌖, `O`, right-click) moves the whole document rigidly so the chosen point becomes (0, 0); the view follows so nothing moves on screen; one undo step. Translation only, axes stay aligned with the screen. No schema change. | `app-core/test/sheet.test.ts`, E2E set-origin test    |
| Right-click menus on desktop                         | Canvas: tools, measure modes, set scale/origin, fit. Line/stroke: make part, set scale from it, delete. Part: sweep, set pivot, ungroup, delete. Mouse only (touch keeps its gestures). Keyboard-navigable.                                                                          | E2E right-click tests (desktop)                       |
| Scale should add a dimension that rescales the sheet | Set scale pins a "Scale" distance dimension on the reference, in the same undo step. Editing its length in the inspector recalibrates the whole sheet. Identified geometrically, no schema change.                                                                                   | `sheet.test.ts`, E2E scale test                       |

Also fixed: the status bar no longer wraps on phones (a wrap resized the canvas mid-session).

## Gate G2 feedback, round 2 (2026-12-14): sweep along a drawn path

The owner approved a new path joint (ADR-013): a solver-backed joint, both orientations, Line-tool shapes and freehand strokes.

- **Sweep dialog → "Along a path":**
  - Tap a line, arc or circle: every piece joined to it end to end is used, and the chain stops at a branch. Or tap a stroke: it is smoothed, and the ink is untouched.
  - Choose "Stays upright" or "Turns with path". A path with a sharp corner can only be used with "Stays upright"; trying to turn round it gives the reason.
  - The point that rides the path is the part centre by default, or a picked point.
  - The range is measured along the path (the whole path by default). Reverse flips the direction.
- **Desktop right-click** on a path: "Sweep a part along this…", then tap the part.
- **Canvas:** the active path is highlighted, with a ring at its start, an arrow at its end, and the pin's position.
- **Removing a path:** erasing the path, or grouping it into a part, removes its sweep in the same undo step. The app names what went ("Also removed …"), and undo brings it back.
- **Tests:**
  - schema examples (one valid, three invalid);
  - Rust path and derivative tests and 4 new fixtures;
  - 13 app-core path tests;
  - 5 WASM integration tests (solver against direct evaluation);
  - 3 E2E flows at phone/tablet/desktop with screenshots.
- **Found and fixed on the way:**
  - The dialog's close event could arrive after the dialog reopened from a canvas pick, which closed it again. This affected "Pick…" for a rotation centre too.
  - A UI proxy could reach the document and make saving fail. Paths are now stored as plain copies, and a test covers it.
