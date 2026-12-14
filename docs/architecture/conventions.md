# Coordinate and unit conventions

Normative. Implements plan §8.1–8.3 and ADR-001. Tested by `packages/app-core/test/coords.test.ts` and `units.test.ts`.

## Frames

| Frame      | Origin                               | Axes                            | Units                                     | Used by                                                  |
| ---------- | ------------------------------------ | ------------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| World      | document origin                      | x right, **y up**, right-handed | metres, radians, CCW positive             | model, solver, persistence                               |
| Body local | body pose `(x, y, θ)` in world       | rotated by θ                    | metres                                    | owned strokes/primitives, reference points, joint points |
| Screen     | top-left of the viewport             | x right, **y down**             | CSS pixels                                | input events, overlays                                   |
| Device     | top-left of the canvas backing store | x right, y down                 | device pixels = CSS px × devicePixelRatio | Canvas 2D drawing only                                   |
| Image      | top-left of an underlay image        | x right, y down                 | image pixels                              | underlay transform only                                  |

A body-local point `p` has world position `r + R(θ) p` (`bodyPointToWorld` in app-core, `world_point` in Rust).

## Transforms

`screenToWorld` / `worldToScreen` in `packages/app-core/src/coords.ts` are the **only** screen/world conversions. A view is `{centerX, centerY, zoom, metresPerCssPx, width, height}`:

```text
k = zoom / metresPerCssPx                 CSS px per metre
screen.x = width/2  + (world.x − centerX)·k
screen.y = height/2 − (world.y − centerY)·k
```

`worldToDeviceMatrix(view, dpr)` gives the Canvas 2D matrix for drawing directly in world units. Line widths that must stay constant on screen are divided by `k·dpr`.

## Scale

- Every document has a `ScaleState` (plan §8.2). `nominalMetresPerCssPx` (default 0.00025 = 0.25 mm per CSS px at 100% zoom) places new input while uncalibrated.
- `uncalibrated`: values display with a `~` prefix and the status line says "Scale not set".
- `calibrated`: set from a reference length (undoable command, M1). `declared`: stated by the user at creation.

## Units and precision

- Stored values are always SI. Display unit (`mm`, `cm`, `m`, `in`) and decimal places are user settings; changing them never changes stored values.
- Formatting (`formatLength`, `formatAngle`) uses U+2212 for negatives, never shows `-0`, and shows `—` for non-finite values.
- Typed values are exact. Values derived from freehand input are computed from fitted primitives and displayed no finer than the display precision. Clearance on freehand geometry states its simplification tolerance (schema: `strokeTolerance`).
- Time, where used: seconds in the model; stroke sample times are milliseconds since stroke start.

## Solver coordinates

`q = [x₁, y₁, θ₁, …, xₙ, yₙ, θₙ]` over moving bodies in model order; ground is excluded. Angles are not wrapped by the solver (continuity across a cycle is preserved); wrap only for display (`wrapAngle` → (−π, π]).
