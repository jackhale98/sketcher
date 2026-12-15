# M4 — Mechanisms and motion: tasks

Plan §15 M4. Exit: the owner can build and drive every fixture without help; failures are visible and recoverable. Gate G3: the owner accepts the drag feel and the failure messages.

| #   | Task                                                                                                                                                                                                               | Status                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 1   | Document → solver mapping (`mechanism.ts`): mechanism joints, a study's own sweep joints, drivers, path joints (ADR-013), parts held for sweeps                                                                    | Done                                                                                |
| 2   | Studies evaluated by the solver in the editor (async, newest result wins); stops, out-of-range and unsolved steps shown in the study panel                                                                         | Done; the direct evaluation is now a test oracle only                               |
| 3   | Joint tools: pin, weld, slider, pin in slot, gears (pins unpinned gears to ground), Fix to ground; joint list in the inspector; joint symbols on the canvas                                                        | Done, including Curved slot (path joint with the owner-approved `free` orientation) |
| 4   | Mechanism session: model reloaded after each change, status (DOF, driven, redundant, conflicts, not assembled with Assemble) in the status bar, drag-to-explore with `dragSolve`, committed on release as one step | Done                                                                                |
| 5   | Drivers and motion: Drive joint → motion study, step and play, inspector for joints and drivers, drawer list, context-menu entries                                                                                 | Next                                                                                |
| 6   | Rendering: joint symbols, ground hatch, limits, traces, stop banner on canvas                                                                                                                                      |                                                                                     |
| 7   | E2E: build and drive every fixture mechanism at phone/tablet/desktop; docs; deploy                                                                                                                                 |                                                                                     |

Notes

- Sweeps run through the solver from task 2. A sweep can follow a path drawn on another part: that part stays put during the sweep (a solver-only fixed joint; the document is not changed) unless a mechanism joint ties it to ground.
- `free` orientation for path joints approved by the owner (2026-12-14): Joint tool → Curved slot.
- Owner feedback (2026-12-14): on phones the selection inspector is a bottom sheet, collapsed to one row (name, a summary, delete, close); tap or swipe the handle to expand or collapse it. The choice is kept between selections.

- Joints are created assembled: the points are chosen so that each equation already holds (a tap at the shared point; a slider at its pivot's projection onto the guide; a pin projected onto its slot; gears from touching pitch circles, within 5 % of the smaller radius). Tested through the WASM solver: it converges without moving anything.
- What a tap touches: geometry within 12 px, and also a circle's or arc's centre (a wheel is pinned at its centre). Loose ink is ground. Tapping one part alone pins it to the ground.
- Drag-to-explore: a jointed part is dragged by the solver (drivers released): the grabbed point goes as close to the pointer as the joints allow, and nothing breaks a joint. A part with no mechanism joints still moves rigidly. Escape or a cancelled pointer drops the drag; release commits every moved part as one step ("Move mechanism").
