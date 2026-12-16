# ADR-015: Recognition assistance

**Status:** Accepted (M6) · **Date:** 2026-12-15

## Context

Plan §10: recognition is assistance, never a requirement. Manual authoring (Make part, the Joint tool) already works on freehand ink. M6 adds suggestions that save the taps, without touching the ink.

## Decision

- **Where it runs:** `packages/app-core/src/recognize.ts`, a pure function of the document: `recognize(doc, options) → Suggestion[]`. It is DOM-free and deterministic, and it never edits the document.
- **What it looks at:** loose ink (strokes and primitives with no part) and existing parts. Loose ink is the ground, as everywhere else in the app.
- **Pipeline:**
  1. **Fit** each loose stroke as a line, circle, arc or free curve. A fit is only a reading of the stroke; it changes nothing.
  2. **Ends:** collect stroke ends and cluster those that nearly meet. Also find an end lying on another stroke (a T) and two strokes crossing mid-length (an X).
  3. **Roles:** a loose stroke becomes a _link_ (suggested part) when its ends take part in a junction. It stays _ground_ when it is a ground cue: a long line that links end on (not meet end to end), hatching, or a small pivot mark (a little circle or triangle at a link's end).
  4. **Suggestions:**
     - one **part** per link stroke;
     - a **pin** at each cluster of link ends, T or X (between the parts there);
     - a **ground pin** at a link end on a ground cue;
     - a **shape**: a stroke that is clearly a line, circle or arc can become that geometry. The new primitive records the stroke in `sourceStrokeIds`, and the ink stays.
     - **gears**: two circles (hand-drawn or Circle tool) that touch, outside or one inside the other, within 6% of the smaller radius;
     - a **belt**: two circles joined by two straight lines, each with an end on each circle and tangent to both. It is crossed when a line passes between the centres. "Open belt instead" / "Crossed instead" flips it.

     Accepting a gear or belt fits a circle to each hand-drawn wheel (the ink stays, and the circle names it in `sourceStrokeIds`), makes each wheel a part, and adds the joint. Axles to the ground come automatically, as with the Joint tool. Circles in a gear or belt take precedence over the pivot-mark and slider-block readings.
- **Every suggestion carries a reason** in words and numbers ("ends within 0.8 mm", "end on the ground line", "strokes cross"), plus the strokes and points it rests on.
- **Tolerance:** relative to the drawing, not the screen: the larger of 2.5 × the median pen width and 4% of the median link length. Recognition reads the whole sketch, not the current view.
- **Accept** applies one ordinary, undoable command: Make part, then the joint, through the same functions the tools use. A pin whose parts are only suggested accepts those parts in the same step. Accepted entities are ordinary entities. Provenance: parts own their strokes, joints sit on those parts, and primitives name their strokes in `sourceStrokeIds`.
- **Edit:** a pin can become a weld; two suggested parts that share a pin can be joined into one part. **Dismiss** hides a suggestion for this session; dismissals are not saved (no schema change) and "Show dismissed" brings them back.
- **Never:** delete, move or smooth ink; apply anything without a tap; snap silently.
- **Measured:** sketch fixtures in `fixtures/sketches/` (noisy, incomplete and ambiguous by design) carry the expected parts and joints. A test scores precision and recall against a baseline recorded in `docs/testing/recognition.md`. The baseline can only rise without owner approval.

## Also in M6

- **Suggest tool** (rail, key G): suggestions are drawn in the accent colour and dashed: a halo along a part's ink, a ring at a pin, with ticks under it for the ground. Tap one to see its reason and act on it. **Accept all** is one undo step.
- **Lasso** (Select → Lasso): a freehand loop selects what it encloses. An item counts as enclosed when 80% of its points are inside, because a hand-drawn loop often clips an end.
- **Layers** (settings → Show): ink, lines and shapes, joints, measurements and notes, images. This is a setting of the device, not of the document. Hidden ink and shapes leave the scene index, so they are neither drawn, tapped nor snapped to. Exports always show everything.
- **Notes** (Measure → Note): `annotations` in the document (schema v1, optional; added without a version bump, owner 2026-12-15). A note tapped onto a part stores its point in the part's frame, so it moves with the part and is deleted with it. Calibration scales notes with the drawing. Notes can be edited and deleted from the inspector, appear in SVG and PDF, and are shown with the measurements layer.

## Amendment 2026-12-16 (owner-approved: "Do it")

The owner asked for sliders and more, which was this ADR's revisit trigger. Added:

- **Rack and pinion:** a circle touching a straight line (within 6% of the radius), away from the line's ends, the line loose ink or on another part. A line with hatching on it is the ground, not a rack. Accepting fits the circle and line, makes the parts, and adds the mesh, with the pinion's axle and the rack's slider as the Joint tool does.
- **Cam:** a closed shape on a part pinned somewhere (it turns), and an end of another part or loose stroke on its edge (within the tolerance). When nothing else holds the follower, accepting also guides it in a straight line toward the cam's pivot, as the Cam joint offers; "Without the guide" leaves it free.
- **Slide:** a block whose centre sits on a straight line, or a straight rod lying along one, the line on the ground or another part. A rod's ends on its guide are not offered as pins to it.
- **Freedoms:** each joint suggestion is counted (3 per part, less 2 per pin or slider, 3 per weld, 1 per gear, belt, rack, cam, slot or rope, with axles and sliders the accept would add; loose ink that would become a part counts as a free part). A suggestion that would take the parts it touches from one freedom or more to none is left out, and the Suggest card says how many were left out. A count, not a solve: redundant joints can fool it, so it only leaves out what plainly locks.

## Out of scope

Slots (a pin between two parallel lines) and ropes are not suggested (the Joint tool does them). There is no learning from the user's accepts and dismisses.

## Revisit if

The fixtures show a ground-cue rule that misfires often, the freedom count hides a suggestion that was wanted, or the owner wants slots suggested.
