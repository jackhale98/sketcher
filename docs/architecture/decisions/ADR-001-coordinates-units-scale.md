# ADR-001: Coordinates, units, screen/world transform, scale state

**Status:** Accepted · **Date:** 2026-12-14

## Context

Sketch input arrives in CSS pixels with y down; engineering values must be SI with y up. Mixing the two is the classic source of sign and scale bugs, and the plan requires that solver state never contains pixels (§8.1) and that every document has an explicit scale state (§8.2).

## Options

1. Store screen coordinates and convert on demand. Rejected: makes the model depend on zoom and device.
2. Store world SI coordinates; convert at the input/render edge through one tested pair of functions. **Chosen.**
3. Store in "document units" chosen by the user. Rejected: display units are a setting, not a storage format.

## Decision

- World frame: metres, radians, x right, y up, CCW positive. Body-local frames for owned geometry.
- Screen: CSS pixels, y down. `screenToWorld`/`worldToScreen` in app-core are the only conversions; `worldToDeviceMatrix` derives the Canvas matrix.
- View = `{centerX, centerY, zoom, metresPerCssPx, width, height}`; `metresPerCssPx` comes from the document's `ScaleState.nominalMetresPerCssPx` (default 0.25 mm).
- `ScaleState.status ∈ {uncalibrated, calibrated, declared}`; uncalibrated values display with `~`.
- Details and formulas: [conventions.md](../conventions.md).

## Calibration semantics (implemented in M1)

Calibrating from a reference of current length `L` to a real length `R` scales **all** sketch content by `k = R/L` about the reference's start point, scales ink widths by `k`, and multiplies `nominalMetresPerCssPx` by `k`. The view is rescaled about the same point (`scaleView`), so the drawing does not move on screen and new input continues at the calibrated scale. Typed segment lengths are preserved (start scaled, direction kept); a typed reference takes the new real length. The reference may be a segment, a freehand stroke's chord, or a line drawn for the purpose (added in the same undo step). Recalibrating rescales everything again (to correct a mistake). The whole operation is one undoable command whose inverse restores content and scale exactly.

## Trade-offs

Every input path must convert explicitly; this is intended. Calibration rescales existing uncalibrated content (a command, M1) rather than changing a global factor, so stored values stay meaningful.

## Revisit if

Underlays or exports need a second persisted frame, or E Ink rendering needs device-pixel snapping at the model level.
