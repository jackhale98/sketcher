# Mechanical Sketchbook & Kinematics Explorer

## Agent-Ready Product and Implementation Plan — Version 2

**Status:** Implementation specification for coding agents
**Product:** Offline-first PWA for measured mechanical sketching and planar kinematics
**Build model:** Implemented by AI coding agents, directed and reviewed by one human owner
**Platforms:** Web/PWA (phone, tablet, desktop). Supernote E Ink support is a planned later milestone; the architecture must not preclude it.
**License:** Open source. Choose and record the license (ADR-012) before the first public push.

---

## 0. How to use this document

This document is the source of truth for product scope and architecture. Agents must:

1. Read this whole document once, then read `AGENTS.md` and the ADRs in `docs/architecture/decisions/` before each task.
2. Work one milestone at a time. Do not build features from later milestones early.
3. Treat anything marked **MUST** as a requirement, **SHOULD** as a strong default that needs an ADR to change, and **MAY** as optional.
4. Stop and ask the human owner whenever a trigger in §17.3 applies.
5. Never mark a milestone complete without its exit criteria, its tests and (where listed) the human sign-off gate.

If this document conflicts with an ADR, the newer ADR wins, and the agent must update this document in the same change.

### Changes from version 1

- Added a **measurement-first workflow** (calibrated scale, live readouts, pinned dimensions, rigid moves, sweeps, clearance) as the product's first shippable layer (§4, §6).
- Resolved the missing **sketch-to-real-world scale** problem (§8.2).
- Moved **recognition later**; the first vertical slice is manual (§15, §16).
- Added **drag solving**, **sweeps** and **range limits** to the solver (§9).
- Replaced `wasm-pack` (archived in 2025) with the `wasm-bindgen` CLI plus `wasm-opt` (§7.3).
- Default solver is a small in-house damped Newton/SVD solver; Basin is a cross-check (§9.4).
- Supernote moved to a late milestone with an early, cheap browser test and a portability rule (§13).
- Cut agent roles from seven to three, added human sign-off gates, preview deployments and stop-and-ask triggers (§17).
- Shortened `AGENTS.md` to essential rules (§18).
- Removed all external CAD interchange targets from scope.

---

## 1. Product vision

An offline-first mechanical sketchbook where someone can draw at real scale, measure as they draw, move parts to check fit and clearance, and then — when they want motion — connect those parts with joints, drive them and measure what happens.

The workflow is a ladder. Each rung is useful on its own:

1. **Sketch** freely with stylus, finger or mouse.
2. **Scale** the sketch to real units by calibrating against a known length or an image underlay.
3. **Measure** lengths, offsets and angles live while drawing, and pin dimensions between points.
4. **Group** strokes into rigid parts and **move** them; pinned dimensions update live.
5. **Sweep** a part (slide along a line, rotate about a point, or follow a drawn path) and read off measurements and minimum clearance across the sweep.
6. **Connect** parts with joints, add a driver, and explore the motion of a mechanism.
7. **Analyse** trajectories, velocities, accelerations and plots; export data.

This is not a parametric CAD replacement. It should make early mechanical thinking — sizing, fit, motion — much faster than opening CAD. It should feel like a precise engineering notebook, not a generic drawing app or a CAD clone.

### Product principles

- **Sketch first, structure second.** Freehand drawing is first-class.
- **Measured from the start.** Every document has a known (or explicitly unknown) scale. Values never pretend to more precision than the input supports.
- **Manual control always.** Assistance proposes; the user decides. Every entity has a manual authoring path.
- **One model.** Measurements, rigid parts, sweeps and mechanisms are built from the same bodies, joints, drivers and measurements. No special-case solver paths.
- **Immediate feedback.** Editing a value, moving a part or dragging an input updates results at interactive speed.
- **Offline by default.** No account, server or network needed.
- **Portable data.** Versioned, human-readable project files the user owns.
- **Platform-appropriate interaction.** Desktop, touch tablet and E Ink do not get identical interaction patterns.
- **Engineering credibility.** Units, solver status, precision and failures are always visible and tested.
- **Quiet, deliberate visual design.** Minimal, precise, legible. No heavy shadows, gradients, glass effects or generic dashboard styling.

---

## 2. Users, jobs and non-goals

### Users

- Mechanical engineers exploring concepts.
- Product designers and inventors sketching moving assemblies or checking fit.
- Students learning linkage geometry and kinematics.
- Robotics practitioners working on planar linkages and grippers.
- The project owner, using phone, tablet, desktop and a Supernote E Ink tablet.

### Core jobs

1. Capture an idea quickly at real scale.
2. Check sizes, offsets and fit before any mechanism exists.
3. Move or sweep parts and see how distances and clearances change.
4. Turn sketched parts into a constrained planar mechanism.
5. Understand whether and how a mechanism moves.
6. Measure positions, angles, trajectories, velocities and accelerations.
7. Save, reopen and export self-contained projects.

### Non-goals for the MVP

- 3D modelling or simulation.
- Dynamics: forces, torques, inertia, motor sizing.
- Contact mechanics, collision response or physics simulation. (Clearance *measurement* is in scope; contact *response* is not.)
- General parametric sketch constraints (e.g. "make these tangent, then solve the sketch"). Typing a length for a single line or link is in scope; a general sketch constraint solver is not.
- Cams, ratchets, springs, friction, backlash, compliance.
- Automatic synthesis of mechanisms from desired motion.
- Cloud accounts, collaboration, hosted storage.
- Opaque AI interpretation of whole sketches.
- Interchange with any external CAD system.
- Manufacturing-ready analysis or certification claims.

The data model should leave room for future additions, but none of them may delay a reliable planar product.

---

## 3. Glossary

| Term | Meaning |
|---|---|
| World frame | The single model coordinate frame. Right-handed, x right, y up, lengths in metres, angles in radians, counter-clockwise positive. |
| Stroke | Raw freehand ink: pointer samples plus style. Never modified destructively. |
| Primitive | A fitted or authored geometric item: point, segment, circle, arc, polyline. |
| Body | A planar rigid body with a pose. May own primitives and strokes. One special body is **ground**. |
| Joint | A relationship between two bodies that generates constraint equations. |
| Driver | A prescribed value of a coordinate (angle or displacement) as a function of an input parameter. |
| Measurement | A named quantity (distance, Δx/Δy, angle, position, clearance) defined on stable point references. Evaluated live and over samples. |
| Probe | A measurement evaluated across a set of samples (motion or sweep), producing a series. |
| Sweep | A temporary driver on a body (slide, rotate, or along a drawn path) used to explore fit. Implemented with ordinary joints and drivers flagged `purpose: "sweep"`. |
| Range limit | A one-sided bound (slot end, slider travel, angle limit). Checked, never solved as an equation. |
| Step mode | Static exploration: current pose solid, neighbouring samples ghosted, discrete stepping. Used on all platforms and required for E Ink. |

---

## 4. MVP scope

### 4.1 Sketchbook

- Large canvas with pan and zoom.
- Freehand strokes from mouse, touch and stylus; pressure-aware rendering when the device supplies pressure.
- Select, erase, undo, redo. (Lasso, annotations and layers arrive in a later milestone; see §15.)
- Line, circle and arc authoring tools in addition to freehand.
- Autosave and crash recovery.

### 4.2 Scale and measurement (the first shippable layer)

- Document scale state: calibrated or uncalibrated (§8.2).
- Scale calibration by drawing a reference line and typing its real length.
- Image underlay import with its own calibration.
- Live readout while drawing: length, Δx, Δy, angle.
- Optional snapping: length increments, angle increments, endpoint snapping.
- Pinned measurements between points: distance, Δx/Δy, angle.
- Typed lengths for a single segment or link (direct entry, not a constraint system).
- Group strokes/primitives into rigid bodies; translate and rotate bodies; measurements update live.
- Sweeps: slide a body along a direction, rotate it about a point, or move it along a drawn path (keeping its angle or turning with the path, ADR-013); read values at each step.
- Minimum-clearance measurement between two bodies, with intersection reported explicitly.

### 4.3 Mechanism authoring

- Grounding.
- Revolute, prismatic, fixed and pin-in-slot joints.
- Gear-pair relation (fixed-axis gears for the MVP).
- Belt/chain and rack-and-pinion relations (fixed axes, rack sliding on ground; ADR-014).
- Rotary and linear drivers.
- Range limits on slots, sliders and revolute joints.
- Degrees-of-freedom and constraint status display.

### 4.4 Kinematics

- Planar rigid-body position, velocity and acceleration analysis.
- Driven sampling over a range or cycle with branch continuity.
- Drag-to-explore solving (§9.6).
- Clear detection and explanation of non-convergence, singularity, redundancy, range-limit violation and invalid geometry.

### 4.5 Analysis and output

- Probes over motion or sweep samples.
- Trajectory traces and ghosted poses.
- Plots against input angle, input displacement or sweep parameter; selecting a plot point moves the model to that sample.
- Exports: project JSON, SVG view, PDF snapshot, CSV probe data.

### 4.6 Assistance (later milestone)

- Line/circle/arc fitting from freehand strokes, endpoint clustering, candidate pivots, candidate body grouping — always as suggestions.

### 4.7 Validation fixtures (not hard-coded types)

Four-bar, slider-crank, offset slider-crank, gear pair, quick-return (pin-in-slot), compound gripper, a deliberately singular linkage, and a redundant parallel linkage. Each MUST be expressible with the general model.

---

## 5. User experience and interaction model

### 5.1 Workspace

The canvas dominates. Regions:

- **Canvas:** ink, primitives, bodies, joints, ghosts, traces, measurements, underlays.
- **Tool rail:** select, pen, line, circle/arc, measure, body, joint, driver, sweep.
- **Readout chip:** a small fixed corner element showing live values for the active tool (e.g. `L 42.3 mm · Δx 30.1 · Δy 29.7 · 44.6°`).
- **Context inspector:** properties of the selected item, including typed dimensions.
- **Motion bar:** input value, range, step, play/pause where supported, step forward/back.
- **Status line:** scale state, units, solver state, DOF, warnings.

Regions are contextual and responsive; do not show every panel on every screen size.

### 5.2 Input semantics

Define and test explicitly:

- **Mouse:** click/drag acts with the current tool; middle-drag or space-drag pans; wheel zooms about the cursor.
- **Touch:** with a drawing tool active, one finger draws only if no stylus has been seen this session; once a stylus is seen, finger input pans and stylus draws. Two-finger pan/zoom always works. The user can override this in settings.
- **Stylus:** prioritised over touch; palm/finger input is ignored while a pen is in contact.
- **Pressure:** used only when supplied; never required.
- **Robustness:** pointer cancel, lost capture, orientation change and app backgrounding must never corrupt or lose a stroke.
- **Transforms:** correct under zoom, pan, device pixel ratio and resize.

### 5.3 Measurement UX

- While drawing a line or stroke, the readout chip updates live. On E Ink it updates on stroke end only.
- Values show the document's display unit and a precision appropriate to the source (§8.3). In an uncalibrated document, values are prefixed with `~` and the status line says "Scale not set".
- Calibration: choose "Set scale", draw or pick a line, type its real length and unit. Calibration is an undoable command.
- Pinning: with the measure tool, tap two points (or a point and a line) to create a pinned measurement. It is drawn as a dimension with its value and stays attached to the referenced entities.
- Moving a body updates all attached measurements every frame.
- Sweep: select a body, choose slide (pick a direction), rotate (pick a centre) or along a path (tap a line/arc/circle chain or a stroke; or right-click the path, "Sweep a part along this…"), set a range and step, then drag the sweep handle or step through samples. The readout and plots show every pinned measurement across the sweep; clearance minima are highlighted on the canvas.

### 5.4 Mechanism UX

- Joints are created by selecting two bodies and a location (revolute), an axis (prismatic), or a pin and slot.
- Drivers attach to a joint coordinate.
- Dragging any body when no driver is active uses drag solving (§9.6); with a driver, dragging the driven body changes the input.
- Branch changes, singularities and limit violations are shown on the canvas and in the status line; motion stops rather than jumping.

### 5.5 Step mode

Available on every platform; the only motion mode on E Ink:

- Current pose drawn solid; previous/next samples drawn as light ghosts.
- Trajectories as thin or dotted lines.
- Discrete step controls with large targets.
- No reliance on animation or hover.

### 5.6 Visual direction

- Warm neutral canvas; high-contrast geometry.
- One restrained accent for selection, active input and warnings.
- Consistent visual grammar: ink, primitives, bodies, ground hatching, joints, drivers, measurements, ghosts, traces.
- Raw ink clearly distinct from fitted/solved geometry.
- Typography tuned for dimensions and dense numbers (tabular figures).
- Large touch targets on mobile and E Ink; tool slots never shrink below 44 px (phones: a six-slot bottom bar, the rest behind Shapes and More).
- Panels and dialogs are sheets and cards on soft shadows, with grouped rows and one filled primary action each; secondary and warning text keep ≥4.5:1 contrast.
- Dark theme only if it preserves contrast for every element.
- No decorative animation.

---

## 6. Measurement-first features in detail

This section specifies the features that ship before the mechanism solver is complete. They are built on the same domain model as mechanisms, so nothing here is throwaway.

### 6.1 Scale

- New documents start **uncalibrated**, using a nominal scale (default: 1 CSS pixel at 100% zoom = 0.25 mm) so geometry has world units immediately.
- Calibrating applies a uniform scale about a chosen point to all sketch content not already calibrated, and marks the document calibrated. Existing typed dimensions are preserved.
- The user may also start a document at a stated scale (e.g. "1:1, mm") and skip calibration.
- Changing display units never changes stored values.

### 6.2 Image underlays

- Import PNG/JPEG/WebP as an underlay with its own transform (position, rotation, scale) and opacity.
- Calibrate an underlay independently: pick two points on the image, type the real distance.
- Underlays are reference only; they can be locked, hidden, or dimmed. They are stored in the project (as binary blobs in IndexedDB and embedded or alongside in exports; see §12).

### 6.3 Live readout

- Shown for line, circle, arc, freehand and measure tools, and while moving a body.
- Line: length, Δx, Δy, angle from +x. Circle: radius/diameter. Arc: radius, sweep angle. Freehand: chord length, Δx, Δy. Moving a body: translation and rotation from the start of the drag.
- Snapping (toggleable): length increment (e.g. 1 mm), angle increment (e.g. 15°), endpoint and midpoint snap with visible snap indicators.

### 6.4 Pinned measurements

Kinds: distance (point–point, point–line), Δx/Δy, angle (line–line, three points), point position, minimum clearance (body–body).

- References are stable IDs (§8.5), never screen positions.
- Deleting a referenced entity marks the measurement **broken** (shown, not silently removed); the user can reattach or delete it.
- Optional target and tolerance on a measurement (e.g. `≥ 2.0 mm`) with pass/fail colouring; failures over a sweep or motion are listed with their sample positions.

### 6.5 Rigid bodies and moves

- Select strokes/primitives → "Make body". The body owns them; they render with the body's pose.
- Move: drag to translate; rotate with a handle about a chosen centre; or type an exact translation/rotation.
- With no joints, moving a body is a direct pose edit (no solver needed). Once joints exist, moves go through drag solving.

### 6.6 Sweeps

- A sweep is a temporary prismatic, revolute or path (`pinOnPath`, ADR-013) joint from the body to ground, plus a driver, all flagged `purpose: "sweep"`. The solver treats them like any other joint/driver. Erasing or grouping a sweep's path removes the sweep in the same undo step, and the app says so.
- Sweeps are saved as named "studies" and can be re-run; they do not appear as permanent mechanism joints in the inspector.
- Results: all pinned measurements as probes over the sweep parameter, plus the minimum clearance and the sample where it occurred.

### 6.7 Clearance

- Computes minimum distance between the geometry of two bodies: segments, arcs, circles and polylines (strokes simplified with a stated tolerance).
- Reports intersection explicitly (value shown as "overlap", not a negative distance unless signed distance is well-defined for closed shapes).
- States the geometric tolerance used for freehand strokes.
- This is measurement, not contact simulation. Bodies pass through each other; the app reports it.

---

## 7. Architecture

### 7.1 Layers

```text
┌──────────────────────────────────────────────────────────┐
│ Platform shell                                           │
│   Web/PWA (all devices)  |  later: Supernote wrapper     │
├──────────────────────────────────────────────────────────┤
│ UI layer (Svelte)                                        │
│   tools · inspectors · readouts · plots · layout         │
├──────────────────────────────────────────────────────────┤
│ App core (TypeScript, no DOM)                            │
│   document store · commands · undo/redo · selection ·    │
│   measurement evaluation · sweep/study orchestration     │
├───────────────────────────┬──────────────────────────────┤
│ Sketch (TS, no DOM)       │ Renderer (Canvas 2D)         │
│   strokes · fitting ·     │   scene · hit testing ·      │
│   recognition (later)     │   spatial index · export     │
├───────────────────────────┴──────────────────────────────┤
│ Solver API (worker + WASM boundary)                      │
├──────────────────────────────────────────────────────────┤
│ Rust core                                                │
│   geometry · constraints · Jacobians · solver ·          │
│   kinematics · clearance                                 │
├──────────────────────────────────────────────────────────┤
│ Persistence: JSON schema · IndexedDB · import/export     │
└──────────────────────────────────────────────────────────┘
```

### 7.2 Hard boundaries (MUST)

- The document is the source of truth. Renderer and framework state are views.
- `app-core` and `sketch` contain **no DOM, Canvas or Svelte imports**. This keeps them portable to a future Supernote wrapper and testable in Node.
- The Rust core has no browser, UI or platform dependencies.
- UI components contain no solver maths.
- The persisted format is defined by the schema, not by serialising framework state.
- Every quantity has explicit units and frame.

### 7.3 Stack

| Area | Choice | Notes |
|---|---|---|
| App | Svelte 5 + TypeScript + Vite | Static SPA/PWA. No server framework. |
| UI primitives | Bits UI + own components | Headless and accessible; own the visual system. |
| Ink | Canvas 2D + `perfect-freehand` | Keep raw samples; smoothing is render-only. |
| Scene rendering | Custom Canvas 2D with a spatial index | Default. Konva only if the M0 spike shows a clear, measured advantage. |
| Maths | Rust + `nalgebra` | Small, tested core. |
| WASM build | `wasm-bindgen` CLI + `wasm-opt` (Binaryen) | `wasm-pack` was archived in 2025; do not use it. Pin tool versions; verify where `wasm-bindgen` is currently maintained at setup time. |
| Solver | In-house damped Newton / Gauss–Newton with SVD | Basin MAY be used as a test cross-check or an evaluated alternative (§9.4). |
| Worker | Dedicated Web Worker hosting the WASM module | Keeps the UI thread responsive during sampling. |
| Schema | JSON Schema as canonical contract | TS types generated from it; Rust `serde` types tested against schema-valid fixtures. |
| IDs | ULID | Sortable, collision-safe, offline. |
| Persistence | IndexedDB via Dexie | Autosave, migrations, recovery. |
| PWA | `vite-plugin-pwa` | Versioned service worker; visible app version. |
| Plots | Small custom Canvas/SVG plot, or uPlot after evaluation | Must support sample selection → model pose. |
| Tests | Vitest, Playwright, `cargo test`, `proptest` | |
| Hosting | Static (GitHub Pages or Cloudflare Pages) | With per-PR preview deployments (§17.4). |

Before adding any dependency, record maintenance status, license, bundle impact and why a small local implementation is insufficient (dependency register in `docs/architecture/dependencies.md`).

### 7.4 Solver boundary

- The model is loaded into the worker once and referenced by a handle. Edits are sent as small diffs or full reloads when structure changes — never a full JSON round trip per frame.
- Bulk results (poses, series) cross the boundary as `Float64Array`s with a documented layout.
- Requests are **latest-wins**: a newer drag/solve request supersedes queued ones.
- Every result carries a status object (§9.8). There is no result without a status.

Indicative API (refine in ADR-002):

```ts
loadModel(model: SolverModel): ModelHandle
solvePose(h, inputs: Float64Array, guess?: Float64Array): PoseResult
dragSolve(h, target: DragTarget, current: Float64Array): PoseResult
sample(h, spec: SampleSpec, start: Float64Array): SampleResult
velocities(h, pose, inputRates): RateResult
accelerations(h, pose, rates, inputAccels): RateResult
clearance(h, bodyA, bodyB, pose): ClearanceResult
dof(h, pose): DofReport
```

---

## 8. Domain model

### 8.1 Coordinates and units

- World: right-handed, x right, y up, metres, radians, CCW positive, seconds where time is used.
- Screen: CSS pixels, y down. `screenToWorld`/`worldToScreen` are single, tested functions in `app-core`.
- Solver state never contains pixels.
- Display units (mm, cm, m, in) and display precision are user settings; stored values are always SI.

### 8.2 Scale state

```ts
interface ScaleState {
  status: "uncalibrated" | "calibrated" | "declared"; // declared = user stated scale at creation
  nominalMetresPerCssPx: number;                    // used while uncalibrated
  calibration?: { referenceIds: Id[]; realLength: number; appliedAt: string };
}
```

### 8.3 Precision

- Typed values are exact.
- Values derived from freehand input are computed from fitted primitives, and displayed no finer than the user's display precision.
- Clearance on freehand geometry states its simplification tolerance.
- Exports include units and, for derived values, the tolerance used.

### 8.4 Core entities (conceptual; refine into the JSON Schema)

```ts
type Id = string; // ULID

interface ProjectDocument {
  schemaVersion: number;
  id: Id;
  title: string;
  units: UnitSettings;          // display unit, precision, angle display
  scale: ScaleState;
  sketch: SketchModel;
  model: MechanismModel;
  measurements: Measurement[];
  studies: Study[];             // sweeps and motion samplings
  underlays: Underlay[];
  view?: ViewState;
}

interface SketchModel {
  strokes: Stroke[];            // raw samples, style, optional ownerBodyId
  primitives: Primitive[];      // point, segment, circle, arc, polyline; optional ownerBodyId
}

interface MechanismModel {
  groundBodyId: Id;
  bodies: Body[];
  joints: Joint[];              // revolute | prismatic | fixed | pinInSlot | gear | pinOnPath | belt | rackPinion
  drivers: Driver[];
}

interface Body {
  id: Id; name: string;
  pose: Pose2;                  // current authored pose (x, y, theta) in world
  referencePoints: LocalPoint[];// named points in body frame
}

interface JointBase {
  id: Id; bodyA: Id; bodyB: Id;
  purpose: "mechanism" | "sweep";
  limits?: RangeLimit;          // checked, not solved
}

interface Driver {
  id: Id; jointId: Id;
  coordinate: "angle" | "displacement";
  law: { kind: "linear"; start: number; end: number } | { kind: "expression"; expr: string };
  purpose: "mechanism" | "sweep";
}

type PointRef =
  | { kind: "bodyPoint"; bodyId: Id; pointId: Id }
  | { kind: "primitivePoint"; primitiveId: Id; role: "start" | "end" | "center" | "mid" }
  | { kind: "world"; x: number; y: number };

interface Measurement {
  id: Id; name: string;
  kind: "distance" | "delta" | "angle" | "position" | "clearance";
  refs: PointRef[] | { bodyA: Id; bodyB: Id };
  target?: { op: ">=" | "<=" | "=="; value: number; tolerance?: number };
}

interface Study {
  id: Id; name: string;
  kind: "sweep" | "motion";
  driverIds: Id[]; range: [number, number]; steps: number;
  measurementIds: Id[];
}
```

Ownership rule: a stroke or primitive belongs to at most one body. Owned geometry is stored in the body's local frame, so moving a body is a single pose change.

### 8.5 Identity, integrity and editing

- IDs are ULIDs, stable across save/load and edits.
- Referential integrity is validated on load and after every command.
- Deleting an entity: dependent joints/drivers are deleted with it (in the same undo step); dependent measurements become **broken**, not deleted.
- Undo/redo uses reversible domain commands. Continuous drags and strokes are one undo step each. Calibration, grouping and sweeps are undoable.

### 8.6 Composition rule

Quick-return = links + revolutes + pin-in-slot. Gripper = a graph of bodies and joints. Sweep = temporary joint + driver. There MUST NOT be special solver paths for named mechanism types. Authoring shortcuts MAY create ordinary entities.

---

## 9. Kinematics and solver

The highest-risk subsystem. Build it in Rust, test it against fixtures, and expose it only through the solver API.

### 9.1 Formulation

Absolute coordinates per moving body:

```text
q = [x_1, y_1, θ_1, …, x_n, y_n, θ_n]ᵀ          (ground excluded)

Constraints:      Φ(q, s) = 0                    s = input parameter(s)
Jacobian:         Φ_q = ∂Φ/∂q

Velocity:         Φ_q · q'  = −Φ_s               (q' = dq/ds)
Acceleration:     Φ_q · q'' = −(Φ_q q')_q q' − 2 Φ_qs q' − Φ_ss
```

Use derivatives with respect to the input parameter `s` as the primary form. Time derivatives follow from the driver law (q̇ = q' · ṡ, q̈ = q'' · ṡ² + q' · s̈). Document per constraint type which terms vanish.

### 9.2 Constraint set (MVP)

| Constraint | Equations | Notes |
|---|---|---|
| Revolute | 2 | Coincident points on two bodies |
| Prismatic | 2 | Point on line + fixed relative angle |
| Fixed | 3 | |
| Pin-in-slot | 1 | Point on line; slot ends are range limits |
| Gear (fixed axes) | 1 | r_A·(θ_A − θ_A0) ± r_B·(θ_B − θ_B0) = 0; plus for external mesh, minus for internal; both gear centres pinned to ground for the MVP |
| Driver | 1 | Coordinate equals law(s) |

Each constraint provides residual, analytic Jacobian, and the `s`-derivative terms.

### 9.3 Range limits

Slot ends, slider travel and joint angle limits are **inequalities**. They are never added as equations. After every solve, limits are checked; a violation is reported in the status, the sample is marked invalid, and sampling stops or continues per the study setting.

### 9.4 Position solver

- Damped Newton / Gauss–Newton (Levenberg–Marquardt style) using SVD of the Jacobian.
- Handles redundant constraints (rank-deficient but consistent systems) via the pseudo-inverse.
- Under-constrained systems take the minimum-norm step from the current pose (so free parts do not drift).
- Fixed iteration cap and documented tolerances (residual and step norms), scaled to the model's characteristic length.
- Deterministic for identical inputs and initial guesses.
- Basin MAY be used in tests as an independent cross-check on fixture solutions. Adopting it as the runtime solver requires an ADR with benchmark results on the fixture set.

### 9.5 Sampling and branch continuity

- Predictor–corrector: predict with `q + q'·Δs`, correct with Newton.
- Accept a step only if the corrector converges within a small iteration budget and the correction is small relative to the prediction; otherwise halve `Δs` (to a minimum).
- Detect branch changes by monitoring the singular values / sign of the reduced Jacobian determinant and jumps relative to the prediction.
- At a singularity or failed continuation: stop, mark the remaining samples invalid, report why. Never jump branches silently.

### 9.6 Drag solving

Drag moves a chosen point on a body toward a target while keeping constraints satisfied:

```text
minimise   ‖ p(q) − target ‖²  +  λ ‖ q − q_prev ‖²
subject to Φ(q) = 0
```

Implement as Gauss–Newton steps projected onto the constraint manifold (null-space method using the SVD), followed by a Newton correction back onto Φ = 0. If the target is unreachable, the point moves as close as possible and the status says so. Drag must never violate constraints to follow the cursor.

### 9.7 Degrees of freedom

Report separately: structural estimate (Grübler-type count), numerical rank at the current pose, free coordinates after drivers, and redundant constraint count. Never present the structural count as definitive.

### 9.8 Status object

Every solver result includes:

```ts
interface SolveStatus {
  converged: boolean;
  iterations: number;
  residualNorm: number;
  rank: number; conditionEstimate: number;
  singularityWarning: boolean;
  redundantConstraints: Id[];       // where identifiable
  conflictingConstraints: Id[];     // where identifiable
  limitViolations: { jointId: Id; limit: string }[];
  branchEvent?: "stopped-at-singularity" | "continuation-failed";
  message: string;                  // human-readable explanation
}
```

The UI MUST show non-converged, singular, conflicting and limit-violating states. Never animate through a failed solve.

### 9.9 Clearance computation

Rust function: minimum distance and closest points between two sets of primitives (segments, arcs, circles, simplified polylines) in their current poses; returns intersection flag. Uses a broad-phase bounding-box filter.

### 9.10 Solver validation

Every constraint: residual unit tests, analytic vs finite-difference Jacobian tests, `s`-derivative tests, known valid/invalid configurations, near-singular tests, `proptest` invariants (e.g. rigid transform invariance).

Fixtures (stored in `fixtures/mechanisms/` with expected poses, velocities, accelerations, tolerances):

| Fixture | Validates |
|---|---|
| Four-bar (crank-rocker, both assembly branches) | Loop closure, branch continuity, analytic comparison |
| Slider-crank and offset slider-crank | Prismatic, slider position vs closed form |
| Gear pair | Ratio and direction |
| Quick-return | Pin-in-slot, slot limits |
| Compound gripper | Multi-loop graph |
| Singular linkage (change-point four-bar) | Rank loss, stop-and-report |
| Parallel-link redundant mechanism | Redundant constraint handling |
| Free body sweep with clearance | Sweep path, clearance minimum vs analytic |

Analytic solutions are used wherever they exist (four-bar and slider-crank closed forms).

---

## 10. Sketch processing and recognition (later milestone)

Recognition is assistance, never a requirement. It arrives after manual authoring and mechanisms work.

Pipeline:

1. Raw samples captured with timestamp and pressure (from M1).
2. Display smoothing without altering raw data (from M1).
3. Segment strokes; fit lines, circles, arcs (fitting for measurement readouts exists from M1–M2; recognition reuses it).
4. Endpoint clustering, intersections, candidate pivots.
5. Candidate body grouping and joint suggestions.
6. Overlay suggestions distinctly; each is accepted, edited or dismissed individually, with a short reason ("endpoints within 1.2 mm").
7. Accepted suggestions become ordinary entities with provenance links to source strokes.

Never delete or reinterpret ink silently. No automatic destructive snapping. Test on noisy, incomplete and ambiguous sketches in `fixtures/sketches/`.

---

## 11. Probes, plots and exports

### 11.1 Probes

Any measurement can become a probe over a study (sweep or motion). Additional mechanism probes: point trajectory, joint angle/displacement, linear and angular velocity and acceleration. Rates come from the solver per unit of input and are shown at a constant input speed chosen in the study panel (M5).

### 11.2 Plots

- X axis: input angle, input displacement or sweep parameter (and time where a driver defines speed).
- Multiple series with units and labels.
- Invalid samples shown as gaps, never interpolated.
- Tapping a sample moves the model to that pose.
- Target/tolerance bands shown where a measurement has a target.

### 11.3 Exports (MVP)

- Project JSON (with underlay images embedded as data or packaged alongside in a `.zip`; decide in ADR-007).
- SVG of the current view, at true scale when calibrated.
- PDF snapshot with title, scale, units and measurement table.
- CSV probe data with a header block: units, scale status, tolerances, solver tolerances, app version.

---

## 12. Persistence

- IndexedDB via Dexie: documents, underlay blobs, recovery snapshots.
- Autosave debounced (~1 s) with explicit flush on `visibilitychange`/`pagehide`.
- Recovery after crash or termination.
- Versioned schema with tested migrations; a failed migration keeps the original document intact and offers export of the raw data.
- Storage quota and failed writes surfaced to the user.
- Import/export without a server. Bundled sample projects.
- Do not persist solver caches; recompute.

The JSON schema is a public contract. Changes require a version bump, a migration and migration tests.

---

## 13. Supernote and E Ink

The owner uses a Supernote E Ink tablet and wants it in their workflow. It is **not** in the first pass, but early choices must keep it possible.

### 13.1 Rules from day one

- `app-core` and `sketch` stay DOM-free (§7.2).
- Step mode (§5.5) is a first-class web feature, not an E Ink afterthought.
- Readouts support "update on stroke end".
- All interactions work without hover and with large targets.

### 13.2 M0 browser test (human-run, about an hour)

A bare canvas drawing page is deployed with the M0 preview. The owner opens it in the Supernote's browser and records: stylus-to-ink latency (subjective and, if possible, video-measured), whether pen events stream continuously, pressure availability, palm handling, and refresh/ghosting behaviour. Results go into ADR-010 as evidence.

### 13.3 Strategy (decide in ADR-010 using that evidence)

1. **If browser latency is acceptable:** the Supernote uses the PWA with an E Ink display profile (high contrast, step mode, readouts on stroke end, reduced redraws).
2. **If not:** a hybrid Android wrapper hosting the same web app in a WebView, with a native ink surface that captures strokes and passes them into `app-core`. No Kotlin reimplementation of commands, undo or the schema.
3. Do not depend on undocumented firmware APIs without a documented fallback.

### 13.4 E Ink display profile

- Black/white geometry, minimal grey.
- Ghosts and traces as dotted/thin lines.
- Explicit refresh after meaningful changes; redraw only changed regions where possible.
- No animation; playback replaced by stepping.

---

## 14. Testing and quality

### 14.1 Rust core

Unit, property and fixture regression tests (§9.10); tests for invalid references, degenerate geometry and non-finite values; determinism tests.

### 14.2 TypeScript

- Unit tests: commands and undo, coordinate transforms, scale calibration, measurement evaluation, snapping, stroke fitting, schema validation and migrations.
- Component tests: tools, inspectors, readout chip, responsive layouts.
- E2E (Playwright): draw → calibrate → measure → group → move → sweep; build and drive each fixture mechanism; save, reload, export, recover; offline with network disabled.
- Input tests: mouse, touch, pen, pointer cancel, lost capture.
- Accessibility: keyboard paths for all non-drawing actions; labelled controls; contrast checks.

### 14.3 Visual review

Screenshots at phone, tablet and desktop sizes for every user-facing change, attached to the PR.

### 14.4 Initial performance budgets (revise with measurements)

| Metric | Budget |
|---|---|
| Pan/zoom with 5,000 strokes on a mid-range phone | 60 fps target, never below 30 fps |
| Ink latency | No added frames beyond the platform's own pointer pipeline |
| Readout update while drawing/moving | Every frame |
| Four-bar single pose solve (WASM) | < 0.5 ms |
| 360-sample cycle for any fixture | < 50 ms |
| Drag solve step | < 4 ms for fixtures |
| Cold offline start on mid-range phone | < 2 s |

Measure on real hardware, not only a development desktop. Record results in `docs/testing/performance.md`.

---

## 15. Milestones

Each milestone is a vertical slice with tests. **Gates** marked 👤 require explicit human sign-off after trying the preview build on real devices.

M3 (solver core) MAY run in parallel with M1–M2 once M0 contracts exist.

### M0 — Foundations and spikes

**Deliverables:** repo structure, `AGENTS.md`, ADR drafts (§20), JSON Schema v1 draft, design tokens, Svelte/Vite PWA shell, Rust→WASM build with the `wasm-bindgen` CLI and a typed worker boundary, CI with per-PR preview deployment, rendering spike (custom Canvas 2D vs Konva) in `/spikes`, bare ink page for the Supernote browser test, four-bar position solve with a closed-form comparison test.

**Exit:** app loads offline; WASM callable from TS in a worker; four-bar test passes; rendering decision recorded with measurements; Supernote browser evidence recorded.
👤 **Gate G0:** owner confirms the rendering choice and ink feel on phone/tablet, and reports the Supernote browser result.

### M1 — Thin sketch engine with scale and live readouts

**Deliverables:** pan/zoom, mouse/touch/stylus input rules (§5.2), freehand ink, line/circle/arc tools, erase, select, undo/redo, autosave and recovery, scale state, calibration, live readout chip, snapping, display units/precision.

**Exit:** drawing stable through zoom/pan/resize/orientation; no lost strokes in cancel/background tests; calibration round-trips through save/load; readout values match unit tests.
👤 **Gate G1:** owner draws and calibrates on phone, tablet and desktop and accepts the feel.

### M2 — Measurement, bodies, moves, sweeps (first useful release)

**Deliverables:** pinned measurements (distance, Δ, angle, position), broken-reference handling, targets/tolerances, image underlays with calibration, make-body grouping, move/rotate with typed values, clearance between bodies, sweep studies (using the M3 solver if ready; otherwise direct pose sweeps for single free bodies, behind the same `Study` interface), probe table and simple plot over a sweep, step mode for sweeps.

**Exit:** E2E "draw → calibrate → pin → group → move → sweep → read minimum clearance" passes; clearance matches analytic fixture; save/reload preserves everything.
👤 **Gate G2:** owner uses it for a real fit check.

### M3 — Solver core (Rust)

**Deliverables:** constraints in §9.2 with analytic Jacobians, position solver (§9.4), range limits, velocity and acceleration, sampling with branch continuity, drag solving, DOF report, status object, clearance function, all fixtures.

**Exit:** all fixtures pass within documented tolerances; finite-difference checks pass; no silent branch jumps; singular and redundant fixtures report correctly; budgets in §14.4 met or deviations recorded.

### M4 — Mechanisms and motion

**Deliverables:** grounding, joint tools, drivers, inspector, DOF/status display, drag-to-explore, motion studies, ghosts and traces, step mode and playback, limits shown on canvas, sweeps migrated to solver-backed joints if not already.

**Exit:** owner-level user can build and drive every fixture without recognition; failures are visible and recoverable.
👤 **Gate G3:** owner accepts drag feel and failure messaging.

### M5 — Analysis and exports

**Deliverables:** mechanism probes (trajectory, velocity, acceleration), multi-series plots with sample selection, CSV/SVG/PDF/JSON exports with metadata.

**Exit:** probe values match fixtures; exports open correctly in external tools; invalid samples clearly represented.

### M6 — Recognition assistance

**Deliverables:** §10 pipeline, suggestion overlay, accept/edit/dismiss, provenance links, lasso, annotations, layer visibility.

**Exit:** suggestions on sketch fixtures meet a recorded precision/recall baseline; every suggestion is reversible; ink untouched.

### M7 — Supernote

**Deliverables:** per ADR-010: either E Ink profile for the PWA, or hybrid wrapper with native ink surface; install/update instructions.

**Exit:** real-device drawing, measuring and step mode meet the owner's criteria; projects are interchangeable with the web build.
👤 **Gate G4:** owner uses it in their daily workflow.

### M8 — Release hardening

**Deliverables:** onboarding and sample projects, docs and shortcuts, migration coverage, accessibility and responsive polish, performance regression suite, license and dependency inventory, release automation.

**Exit:** CI green; offline, recovery and migration tests pass on supported browsers; known limitations documented.

---

## 16. First vertical slice

Build this before broadening any milestone. It spans M0–M4 at minimum depth.

1. Draw three rough lines and a ground mark on the canvas.
2. Calibrate scale using one line ("this is 60 mm").
3. See live length/Δx/Δy while drawing.
4. Turn each line into a body (manual), pin two revolutes to ground and two between links.
5. Solve the initial pose in Rust/WASM (in the worker).
6. Add a rotary driver to the crank and step it through a cycle.
7. Show ghost poses and a coupler-point trajectory.
8. Pin a distance measurement and see it live and as a plot over the cycle.
9. Save, reload, and confirm everything is intact.
10. View the same project in step mode on the Supernote browser.

**Acceptance:** no JSON or code editing; solver matches the four-bar closed form within tolerance; failure states are understandable; 👤 owner judges it faster than doing the same in CAD. If it is not compelling, revise the interaction model before expanding scope.

---

## 17. Agent operating model

### 17.1 Roles

Three roles, each a focused agent session with its own brief. The human owner is product lead and final reviewer.

| Role | Owns |
|---|---|
| **Architect / integrator** | ADRs, schema, solver API contract, dependency register, integration, review of all cross-cutting changes. Only this role edits the schema and public interfaces. |
| **Core engineer** | Rust geometry, constraints, solver, kinematics, clearance, WASM bindings, fixtures and numerical tests. |
| **App engineer** | Svelte UI, renderer, input, app-core commands, measurement, persistence, PWA, E2E tests; later recognition and the Supernote shell. |

Solver and schema changes get an **independent review** by a fresh agent session that did not write the change, checking it against fixtures and this document.

### 17.2 Contracts before parallel work

Before roles work in parallel, these MUST exist and be enforced by CI:

- JSON Schema v1 with valid and invalid example documents.
- Generated TS types; Rust serde types round-tripping the schema fixtures.
- Solver API signatures and the result array layouts.
- Coordinate/unit conventions document and transform tests.
- The first mechanism fixture.

### 17.3 Stop-and-ask triggers

Agents MUST stop and ask the owner before:

- Changing the JSON Schema or the solver API.
- Adding, removing or replacing a dependency.
- Changing or overriding an ADR.
- Loosening any numerical tolerance, test threshold or performance budget to make a test pass.
- Skipping, disabling or deleting a failing test.
- Changing input semantics (§5.2) or the measurement precision rules (§8.3).
- Deviating from the milestone order.
- Anything that would require network access at runtime.

### 17.4 Feedback loop

- CI deploys every PR to a preview URL; the app shows its version and commit in settings.
- Service worker caching on previews must not trap the owner on stale builds (use a versioned SW and an update prompt).
- PRs include screenshots at three sizes for UI changes and a short note of what to try on device.

### 17.5 Task shape

Tasks are small: one behaviour, its tests, its docs. Each PR description lists acceptance criteria, tests run with results, screenshots if UI, and any open questions.

---

## 18. `AGENTS.md`

Place this in the repository root. Keep it short; link to this document and the ADRs for detail.

```markdown
# AGENTS.md

Read docs/product/plan.md and the relevant ADRs before changing code.

## Rules
1. The document (schema) is the source of truth. Never make renderer or framework state authoritative.
2. app-core and sketch packages must not import DOM, Canvas or Svelte. Rust core must not depend on browser or platform APIs.
3. All stored values are SI in the world frame (x right, y up, radians, CCW+). Never put pixels in model or solver state.
4. Every maths change needs tests: residuals, analytic vs finite-difference Jacobians, and fixtures.
5. Never hide solver failure, branch problems, limit violations, broken references or non-finite values.
6. Every entity has a manual authoring path. Assistance only suggests. Never alter raw ink.
7. Every persistent change is an undoable command and survives interruption.
8. No placeholder implementations outside /spikes. Spikes are throwaway and never imported by app code.
9. Work only on the current milestone. A milestone is complete only when its exit criteria, tests and owner gate pass.
10. The app must work fully offline.
11. Stop and ask the owner for any trigger in plan §17.3 (schema/API change, new dependency, ADR change, loosened tolerance, skipped test).
12. UI changes include phone/tablet/desktop screenshots and follow the design principles; no generic dashboard layouts.

## Definition of done
Acceptance criteria met · tests added and passing · lint, format, typecheck clean · no unexplained warnings or dead code · docs/ADRs updated · integrated with existing architecture, not a parallel path.
```

---

## 19. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Solver complexity grows | Small constraint set, fixture-driven development, analytic comparisons, in-house solver with full diagnostics. |
| Silent wrong motion | Status object on every result, predictor–corrector with stop-on-doubt, invalid samples shown as gaps. |
| Drag feels poor | Dedicated drag-solve mode, worker with latest-wins requests, owner gate G3. |
| Measurement implies false precision | Precision rules (§8.3), `~` prefix while uncalibrated, stated tolerances on freehand geometry. |
| Scope creep into parametric CAD | Explicit non-goal; typed lengths only on single entities. |
| Recognition becomes a research project | Moved to M6; fully optional; manual paths first. |
| Supernote input too slow in browser | Early human-run test; hybrid wrapper plan; DOM-free core. |
| Agents drift or invent parallel models | Executable contracts, single schema owner, independent review, stop-and-ask triggers. |
| Agents weaken tests to pass | Explicit trigger; CI tracks tolerance and threshold files with required review. |
| Build tooling rot | No archived tools; pinned versions; dependency register. |
| Stale PWA builds during testing | Versioned service worker, visible version, update prompt. |

---

## 20. ADRs to write in M0

1. Coordinates, units, screen/world transform, scale state.
2. Domain model, schema ownership, type generation, solver API and array layouts.
3. Position, drag and sampling solver strategy (including Basin evaluation outcome).
4. Analytic vs numerical Jacobian policy.
5. Rendering architecture and hit testing (with spike measurements).
6. Input semantics for mouse, touch and stylus.
7. Project file format, underlay storage and migration policy.
8. Undo/redo command model.
9. Persistence, autosave and recovery.
10. Supernote strategy (with browser test evidence).
11. Export formats and metadata.
12. License and dependency policy.

Each ADR states context, options, decision, trade-offs and conditions for revisiting.

---

## 21. Kickoff prompt for the lead agent

> You are the architect and integrator for an open-source, offline-first PWA: a measured mechanical sketchbook with planar kinematics. The full specification is `docs/product/plan.md` (this document). Follow `AGENTS.md`.
>
> First, inspect the repository and report what exists. Then produce, for owner review:
> 1. An architecture summary and dependency audit against §7.
> 2. ADR drafts for the list in §20 (Supernote ADR may be marked pending evidence).
> 3. JSON Schema v1 draft with valid and invalid examples, plus the coordinate/unit conventions doc.
> 4. The solver API contract and result array layouts.
> 5. A Milestone 0 task list of small, testable tasks with acceptance criteria.
> 6. A risk register noting what needs a prototype or a human device test.
>
> Do not invent certainty where a device test or numerical benchmark is needed. After the owner approves, implement Milestone 0 only: CI with preview deployments, the PWA shell, the Rust→WASM worker boundary using the `wasm-bindgen` CLI (not `wasm-pack`), the four-bar fixture test, the rendering spike in `/spikes`, and the bare ink page for the Supernote browser test.
>
> At the end, report changed files, decisions, tests and results, performance measurements, open risks, and the evidence for each exit criterion. Then stop for Gate G0.

---

## 22. Release success criteria

The MVP succeeds when a user can:

- Open the app offline and start drawing immediately.
- Set a real scale and see trustworthy live dimensions while drawing.
- Pin dimensions, group parts, move and sweep them, and read clearance — before any mechanism exists.
- Turn those parts into a planar mechanism with manual tools, drive it and drag it.
- Understand solver status and recover from invalid configurations.
- Probe, plot and export results with units and metadata.
- Reopen the project on another device without loss.
- (After M7) Use a step-based, measured workflow on the Supernote.

The quality bar is not the number of tools. It is whether sketch → measure → move → mechanism feels fast, coherent and trustworthy enough that an engineer reaches for it before CAD.
