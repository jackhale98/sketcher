# Milestone 1 — thin sketch engine with scale and live readouts

Status as of 2026-12-14. ✅ done · 👤 needs the owner.

| #   | Task                            | Acceptance criteria                                                                                                     | Status                                      |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1   | Pan/zoom                        | Wheel zooms about the cursor; two-finger pinch; Space/middle-drag; fit, 100%, ±                                         | ✅ E2E                                      |
| 2   | Input rules (ADR-006)           | Pen priority, palm rejection, finger draws until a pen is seen, pinch takeover, cancel commits                          | ✅ unit + E2E                               |
| 3   | Freehand ink                    | Raw samples x,y,t,p stored; pressure only from pens; perfect-freehand outline render-only                               | ✅                                          |
| 4   | Line, circle, arc tools         | Drag or tap-tap line; centre-radius circle; centre-start-sweep arc past 180°                                            | ✅ unit                                     |
| 5   | Erase, select                   | Eraser removes all touched in one step; tap/box/shift selection; Delete                                                 | ✅                                          |
| 6   | Undo/redo (ADR-008)             | Exact inverses; one step per gesture; buttons + Ctrl/⌘Z, ⇧Ctrl/⌘Z, Ctrl+Y                                               | ✅                                          |
| 7   | Autosave and recovery (ADR-009) | Debounced 1 s, flush on hide; snapshots; invalid saved doc → quarantine + snapshot                                      | ✅ E2E                                      |
| 8   | Scale state and calibration     | Tap or draw a reference, type its real length; everything scales; one undo step                                         | ✅ E2E                                      |
| 9   | Live readout chip               | Line L/Δx/Δy/∠, circle R/Ø, arc R/sweep/arc length, freehand chord; `~` when uncalibrated; E Ink "on stroke end" option | ✅                                          |
| 10  | Snapping                        | Endpoint/midpoint/centre with markers; length and angle steps; Alt bypass; settings                                     | ✅ unit                                     |
| 11  | Display units and precision     | mm/cm/m/in, decimals, deg/rad; stored values unchanged                                                                  | ✅ E2E                                      |
| 12  | Typed dimensions                | Segment length and circle/arc radius in the inspector                                                                   | ✅ E2E                                      |
| 13  | Precompiled validator           | No runtime code generation; verdicts equal to runtime Ajv on all examples                                               | ✅                                          |
| 14  | Offline                         | Reopen and keep drawing with the network off                                                                            | ✅ E2E                                      |
| 15  | Gate G1                         | Owner draws and calibrates on phone, tablet and desktop and accepts the feel                                            | ✅ accepted by the owner 2026-12-14 (phone) |

Carried from G0 (still open): device runs of the solver benchmark and rendering spike, the Supernote ink test, the license choice, repo + Cloudflare secrets.
