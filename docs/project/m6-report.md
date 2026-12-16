# M6 report — Recognition assistance

**Status:** tasks 1–8 done (docs/project/m6-tasks.md). Waiting on the owner's review (no gate is named for M6 in plan §15).

## Exit criteria and evidence

| Criterion (plan §15 M6)                               | Evidence                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Suggestions meet a recorded precision/recall baseline | 9 sketch fixtures (`fixtures/sketches/`), deliberately noisy, incomplete and ambiguous. Parts 0.92 / 0.96, joints 0.97 / 0.97, shapes 1.00 / 1.00 (precision / recall), enforced by `packages/app-core/test/recognize.test.ts`. Details and known misses in `docs/testing/recognition.md`. |
| Every suggestion is reversible                        | Each accept is one command; the test applies every suggestion of every fixture and checks that its inverse restores the document exactly. E2E: accepting a pin with its parts, then one undo; Accept all, then one undo.                                                                   |
| Ink untouched                                         | Recognition never edits the document (deep-equal check). After accepting everything, every stroke's samples (in world terms), times, pressures, width and colour are as drawn. A shape adds new geometry, which names its stroke in `sourceStrokeIds`; the ink stays.                      |

Deliverables: the §10 pipeline (`recognize.ts`), suggestion overlay, and accept / edit (weld instead, join into one part) / dismiss / accept all. Provenance: parts own their strokes, and shapes name their strokes. Also lasso, layer visibility and notes (also in the SVG and PDF exports).

## Added after M6: drawing layers (ADR-016)

Named layers with colours, show/hide, lock and "in the mechanism", plus options to compare (one in use at a time; the others are drawn faint and kept out of the mechanism). They live in the Layers tab of the side panel, and the status bar shows the layer you are drawing on. Tested by `packages/app-core/test/layers.test.ts`, the layer export tests and `apps/web/e2e/layers.spec.ts` at three sizes.

## Added after M6: planes, owner fixes

- **Planes:** layer thickness and stacking, plane-aware clearance and meshes, compound gear trains on welded shafts, side view (ADR-016).
- **Racks** mesh where drawn; **gears** drawn within 25% of touching mesh at the drawn ratio; **pen-drawn** wheels and racks work with the Joint tool (ADR-014 owner feedback). Two opposing racks on one pinion are tested end to end.
- **Pins anywhere inside a closed part** (a disc, a cam, a plate), not only on its outline.
- **Hand-drawn cams go all the way round** (owner report): a stroke used as a curved slot or path whose ends meet (within the larger of 2 mm and 6% of its length, around a real area) is a closed loop; the overshoot is trimmed and a gap bridged, smoothly. Before, a drawn loop was always an open path, so a cam drawn from anywhere but the follower's contact ran off its end after part of a turn. Bench: four drawn eccentric cams track e·cosθ + √(R² − e²sin²θ) within 0.25 mm over a full turn. Open for the owner: whether the motion should stop where a pin reaches the end of a truly open path (ADR-013 reports it as a limit and continues).
- **Ropes** (ADR-017): Joint → Rope (tap the start, each pulley on the side the rope passes, then where it is tied, or End on this drum); always taut over frictionless pulleys; a part only ropes hold is offered "Guide along the rope". Drawn along its route on the canvas and in exports. Bench: 2:1 and 4:1 block and tackle, and a drum winding a 4:1 tackle (r·θ/4).
- **Shared shafts:** a part whose circle shares a centre with a part on another layer lists it under "Same shaft", with **Turn together** (weld; when both already have an axle there, one is kept) and **Turn freely** (pin). The Joint tool's Weld hint mentions stacked gears too.
- **Layer order** is set with up/down arrows on each layer row.
- **Supernote wrapper spike** (ADR-010): `spikes/supernote-wrapper`, APK on the `supernote-spike` pre-release; the web app's side is `native-ink.ts` (Settings → Pen ink, inside the wrapper only).
- **Dimensions inside a part:** a part's details list its lines (length) and circles and arcs (diameter), all editable. A line keeps its start; pins on its end move with it. Gears and belts on a resized circle take the new size. One undo step each.
- **Suggest** offers gears and belts (ADR-015).
- **Pictures** can be pasted (Ctrl/⌘+V, or Paste image in the Images tab) or dropped onto the sheet.

## Owner decisions taken during M6

- Supernote: hybrid native wrapper (ADR-010).
- Notes added to schema v1 as an optional `annotations` list, without a version bump (pre-release).
- Drawing layers with colours and options to compare (ADR-016), also in schema v1 without a bump.

## For the owner to try

1. Draw a linkage with the pen: a ground line, and links whose ends meet and end on the line (or small triangles under the ground pivots). Pick **Suggest**. Tap a pin to see why it is suggested, then **Accept all**. One undo takes it all back.
2. Draw an L bracket as two strokes: it is offered as two parts. Tap the corner pin and choose **Join into one part**.
3. **Select → Lasso**: draw a loop around a few strokes, then Make part.
4. **Menu → Show**: hide the ink, or the joints.
5. **Measure → Note**: tap on a part and type a note, then move the part; the note goes with it.

## Known limits

- Sliders, slots, gears and belts are not suggested (ADR-015); the Joint tool does them.
- Dismissed suggestions come back in a new session (they are not saved).
- On a phone the tool rail now scrolls a little to reach Set scale.
- Notes can't be dragged yet: delete and add again to move one.
