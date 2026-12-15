# M4 — Mechanisms and motion: tasks

Plan §15 M4. Exit: the owner can build and drive every fixture without help; failures are visible and recoverable. Gate G3: the owner accepts the drag feel and the failure messages.

| #   | Task                                                                                                                                            | Status                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Document → solver mapping (`mechanism.ts`): mechanism joints, a study's own sweep joints, drivers, path joints (ADR-013), parts held for sweeps | Done                                                  |
| 2   | Studies evaluated by the solver in the editor (async, newest result wins); stops, out-of-range and unsolved steps shown in the study panel      | Done; the direct evaluation is now a test oracle only |
| 3   | Joint tools: revolute, fixed, slider, pin-in-slot, path, gear (auto-pin), Fix to ground; tests                                                  | Next                                                  |
| 4   | Mechanism session: model loaded by key, solve status, DOF in the status bar, drag-to-explore with `dragSolve`, committed on release             |                                                       |
| 5   | Drivers and motion: Drive joint → motion study, step and play, inspector for joints and drivers, drawer list, context-menu entries              |                                                       |
| 6   | Rendering: joint symbols, ground hatch, limits, traces, stop banner on canvas                                                                   |                                                       |
| 7   | E2E: build and drive every fixture mechanism at phone/tablet/desktop; docs; deploy                                                              |                                                       |

Notes

- Sweeps run through the solver from task 2. A sweep can follow a path drawn on another part: that part stays put during the sweep (a solver-only fixed joint; the document is not changed) unless a mechanism joint ties it to ground.
- A `free` orientation for path joints (a curved slot the pin turns in) would be a schema change. Ask the owner before task 3 adds curved slots.
