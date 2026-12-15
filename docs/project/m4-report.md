# M4 report — Mechanisms and motion

**Status:** tasks 1–7 done (docs/project/m4-tasks.md). **Gate G3 (owner): accepted 2026-12-15** — the six checks below passed on the owner's phone; follow-up taken: motion stop messages shortened to one line (locks / can't reach / leaves its range) with the full account under Why.

## Exit criteria and evidence

| Criterion (plan §15 M4)                       | Evidence                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grounding, joint tools, drivers, inspector    | Joint tool (pin, weld, slider, pin in slot, curved slot, gears), Fix to ground, joint list with Drive / Range / delete; `packages/app-core/test/joints.test.ts`                                                                                                                                                                           |
| DOF / status display                          | Status bar: `n DOF`, `Driven`, `· n redundant`, `Joints conflict`, `Not assembled` + Assemble; `apps/web/test/mechanism-session.test.ts`                                                                                                                                                                                                  |
| Drag-to-explore                               | Solver drag (joints always hold), one undo step per drag; session test (four-bar: ground pivots stay, still assembled), E2E drag + undo                                                                                                                                                                                                   |
| Motion studies, ghosts, traces, step and play | Drive → motion study (range, steps, play/pause), ghosts, point-measurement traces (coupler curves); E2E                                                                                                                                                                                                                                   |
| Limits shown on canvas                        | Range editor; arc at pins, ticks on slider/slot axes; out-of-range steps counted in the panel and flagged on the canvas                                                                                                                                                                                                                   |
| Sweeps on solver-backed joints                | Studies evaluated in the solver worker; the direct evaluation is a test oracle                                                                                                                                                                                                                                                            |
| Owner can build and drive every fixture       | `apps/web/e2e/fixtures-built.spec.ts` (slider-crank, gears, quick-return, change point, parallel cranks) and `mechanism.spec.ts` (four-bar from lines and from freehand strokes), at phone/tablet/desktop; curved-slot lever through WASM. The compound gripper is covered by the solver fixtures (too intricate for a scripted drawing). |
| Failures visible and recoverable              | Stops explained in plain words, step numbers as shown; unsolved / out-of-range steps flagged on the canvas; nothing jumps branches; undo for every change                                                                                                                                                                                 |

Owner decisions taken during M4: path joint `free` orientation (curved slots); bottom-sheet inspector on phones; pins on hand-drawn parts go where the ends meet.

## For Gate G3 (what to try)

1. Draw a four-bar (lines or pen), Make part for each link, Joint → Pin at the four joints (two on ground). The status bar should read `1 DOF`.
2. Drag the coupler: the linkage follows, joints never break; Undo puts it back in one step.
3. Select the crank → Drive on "Pin to ground" → play, step, change the range.
4. Pin a Point on the coupler (Measure → Point): its curve is traced.
5. Make it a parallelogram, drive it: it stops at the change point and says why.
6. Phone: the selection sheet collapses to one row; tap or swipe its handle.

## Known limits

- Driving a joint uses its coordinate relative to the part's frame (0 = the pose when the part was made), not the link's drawn direction.
- Drag uses the solver's drag (drivers released); dragging a driven part changes the pose, not the driver's range.
- A Driven motion's range is edited in the study panel; expression laws are not editable in the UI yet.
