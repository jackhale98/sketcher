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
- **Supernote wrapper spike** (ADR-010): `spikes/supernote-wrapper` (now `apps/supernote`), APK on the `supernote-spike` pre-release; the web app's side is `native-ink.ts` (Settings → Pen ink, inside the wrapper only).
- **Dimensions inside a part:** a part's details list its lines (length) and circles and arcs (diameter), all editable. A line keeps its start; pins on its end move with it. Gears and belts on a resized circle take the new size. One undo step each.
- **Suggest** offers gears and belts (ADR-015).
- **Pictures** can be pasted (Ctrl/⌘+V, or Paste image in the Images tab) or dropped onto the sheet.
- **Design pass** (owner-approved mockups, 2026-12-15): new tokens (sheets and cards on soft shadows, warning text in a darker red with ≥4.5:1 contrast, larger type). Phones get a **six-slot bottom bar** (Select, Pen, Shapes, Joint, Measure, More) whose slots never shrink below 44 px; line, circle and arc sit behind Shapes, and Erase, Suggest, Set scale, Set origin and All sketches behind More. Wide screens get a grouped rail. The status footer is gone: save state and units sit under the title, status chips on the drawing, zoom in the header (Fit and 100% on phones). Each tool's options and its hint, with **Step n of m**, are in one **tool card** above the bar. The **joint picker** has six families (Pin, Ground, Slide, Cam, Drive, Rope); a family's variants are chips in the tool card. **Cam** (new): tap the follower's tip, then the cam's edge; a follower nothing else holds is offered **Guide it toward the cam** (a straight ground guide through the tip, pointing at the cam's pivot). **Part details** open with **Make it move…**, then Size, Position, Joints and Actions as rows. **Settings** are grouped rows with switches; the **sketch library** is its own screen (title button, or More → All sketches) with thumbnails, search, ⋯ → Delete and Recently deleted. The desktop **right-click menu** on a part adds **Pin here** and **Weld here**. **Duplicate** (part details, right-click, Ctrl/⌘D) copies a part's ink, shapes, notes and reference points, without its joints, a little down and right, and selects the copy.
- **Landing page**: four more recordings, drawn and driven in the app: a heart cam on the Cam joint with its offered guide, gears and a belt, a 2:1 block and tackle, and a rack and pinion (11 in all, now two to a row). `scripts/landing_animations.py` can rebuild just the named recordings.
- **Switch a joint in place** (part details): a pin becomes a weld (holding the current angle) and back, an open belt becomes crossed and back (its zero angles move to where the pulleys are). The joint keeps its id; driven joints keep their kind until the drive is stopped.
- **Suggest** (ADR-015 amendment, owner-approved 2026-12-16) now offers racks and pinions, cams (with the follower's guide) and slides, and leaves out joints that would stop the mechanism moving (the card says how many). Suggestion highlights on ink that belongs to a part were drawn in the wrong place; fixed.
- **Palm rejection**: touches while the pen is down, hovering or lifted under 600 ms ago are the hand, as is a contact wider than 32 px once a pen has been seen. In the Supernote app the wrapper reports each pen-down (the page sees no pen events while the firmware draws). New finger setting: Does nothing (two fingers pan). _Revised 2026-12-26 for iPad (owner report): Safari there reports fingertips 42–83 px wide, so in browsers the width limit is 90 px (32 px stays in the Supernote app). In browsers, two fingers landing within 250 ms of each other pinch even near a pen that is not down. Everywhere, the view follows only after a few px of movement, and a hand that landed or began moving the view under 600 ms before the pen leaves no mark and no pan or zoom. The drawing prevents the default of its touch events, so Scribble and Safari's gestures do not take pen strokes._
- **Joint taps on loose ink**: the card says the lines aren't parts yet (loose ink is fixed like the ground) and offers **Make them parts**, which makes each loose item under the tap its own part and makes the same tap again, as one undo step (History.mergeLast).
- **Make part folds the details** to one line on every size (wide screens gained a fold button, and keep the fold between selections), so many lines can be made parts in a row; the folded header has the quick Make part.
- **Rope pulleys drawn with the pen on the ground** count as pulleys (a fitted circle in the ground's frame), as on parts; before, the tap was taken as a tie point.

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
