# ADR-005: Rendering architecture and hit testing

**Status:** Proposed — the owner confirms at Gate G0 after running the spike on real devices · **Date:** 2026-12-14

## Context

The canvas must pan/zoom 5,000 strokes at 60 fps on a mid-range phone (never below 30), add no ink latency, and support hit testing for selection. The plan defaults to custom Canvas 2D and allows Konva only with a measured advantage (§7.3).

## Options measured (spike: `spikes/rendering`, served at `/spikes/rendering/`)

1. **Custom Canvas 2D**: world-space `Path2D` per stroke built once, uniform-grid spatial index (5 cm cells) for viewport culling and hit-test candidates, one `setTransform` per frame, analytic point–segment distance for hits.
2. **Konva**: one `Konva.Line` per stroke, stage scale/position for pan/zoom, Konva hit canvas for hits.

## Sandbox evidence (headless Chrome, software rendering, 2 vCPU — indicative only)

| 5,000 strokes    | Setup  | Render median / p95 | Hit test |
| ---------------- | ------ | ------------------- | -------- |
| Canvas 2D + grid | 31 ms  | 0.9 / 4.0 ms        | 0.015 ms |
| Konva            | 122 ms | 39.3 / 51.0 ms      | 0.101 ms |

Frame rates in this environment are capped by software compositing and are not meaningful; render time inside the frame is the comparable number. **Device runs are required** (phone, tablet, desktop, Supernote) and go into docs/testing/performance.md.

## Proposed decision

Custom Canvas 2D with a spatial index, as the plan defaults. Layers: a static layer (cached ink/primitives) and an interaction layer (live stroke, handles, readouts) as separate canvases so live ink never re-renders the scene. Konva is not added to the app.

## Trade-offs

We own hit testing, layering and dirty-region logic. In exchange: ~40× faster render in the spike, no scene-graph dependency, and a renderer we can adapt for E Ink partial refresh (ADR-010).

## Revisit if

Device measurements contradict the sandbox ordering, or M6 annotations/layers need scene-graph features that would cost more to build than to adopt.
