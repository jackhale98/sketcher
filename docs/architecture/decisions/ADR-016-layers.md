# ADR-016: Drawing layers

**Status:** Accepted (owner, 2026-12-15) · **Date:** 2026-12-15

## Context

The owner wants layers to organise complex assemblies (frame, linkage, gripper) and to compare design options drawn over the same ground pivots, with colours. The M6 "Show" settings only filter by kind (ink, shapes, joints…), per device.

## Decision

- **Schema v1, optional, no version bump** (pre-release): `layers: Layer[]` (bottom first) with `id`, `name`, optional `color`, `visible`, `locked`, `inMechanism` and optional `alternative`. Strokes, primitives and notes carry an optional `layerId`. An item without one is on the first layer. A document without `layers` has one implicit layer.
- **First extra layer:** adding it makes the implicit layer explicit ("Layer 1") and puts everything on it, in one undo step.
- **Parts take the layer of their geometry.** "Move to layer" on a part moves all its geometry and notes. Joints have no layer and may join parts on different layers (an assembly across layers solves as one).
- **Active layer** (not saved): new ink, geometry and notes go on it. Every command the editor runs passes through `onLayer`, which tags new items, so no tool needs to know about layers. If the active layer is hidden or locked, the top usable layer is used instead.
- **Visible / locked:** hidden layers are neither drawn nor tapped, snapped to, or suggested from. Locked layers are drawn but not tapped. This is done in the scene index (`query` for interaction, `visible` for drawing).
- **In the mechanism:** joints touching a part on a layer that is not in the mechanism are left out of the solver model (`mechanismView`), along with their drivers, so those parts neither move nor solve. Their joints are drawn faint, and their motions say why they can't run.
- **Alternatives:** of the layers marked as options, at most one is in the mechanism. Turning one on parks the others, as one undo step. Parked layers are drawn at 35% strength in their colour.
- **Colours:** a preset palette of 8 (Default plus seven distinct colours, no red, since red marks selection, suggestions and warnings). A layer's colour is a display setting: stroke colours in the document are never rewritten.
- **Suggest** reads loose ink on the active layer only, plus parts on shown layers in the mechanism.
- **Exports:** hidden layers are left out, colours carry over, and parked layers are faint (SVG opacity; PDF tinted towards white). The PDF has a legend when more than one layer is shown.

## Planes (owner, 2026-12-15)

Layers are planes ("2.5D"), not 3D:

- **Thickness:** each layer has an optional `thickness` (default 3 mm). Layers stack bottom-up in list order, so reordering moves them in depth. Options to compare are alternatives in the same space, so they share one slot (as deep as the thickest).
- **Clearance knows about planes:** two parts on planes that don't overlap in depth pass over each other. Their clearance measurement says so instead of giving a value (not a broken reference), and such pairs are left out of the minimum clearance.
- **Meshes need a shared plane:** gears, belts and racks between parts on planes that don't meet are refused when made. If one already exists (say after a part is moved to another layer), the Layers panel lists it in red, and the side view draws its tie in red. Suggest doesn't offer them.
- **Gear trains:** a gear welded to another on the same shaft turns on that gear's axle. The Joint tool doesn't add a second axle, and the solver accepts a gear whose weld group is pinned to the ground (a relaxation of ADR-014's MVP rule; Rust test `compound_gear_on_a_welded_shaft`, solved in WASM in `brown-507.test.ts`).
- **Side view:** in the Layers panel, an elevation of the stack. Each layer is a slab; parts are bars across their x extent on their slab; axles, pins and welds are vertical lines through the slabs they join; meshes are dashed ties. It follows the motion. Depth is drawn larger than x so thin layers show.

## Not now

Per-layer opacity sliders, nested groups, layer-specific measurements, and a side-by-side table comparing measurement values between options (a natural next step).
