# ADR-013: Path joint (pin follows a drawn path)

**Status:** Accepted by the owner 2026-12-14 (Gate G2 feedback: "let a sweep be a drawn path"). · **Date:** 2026-12-14

## Context

Sweeps (§6.6) could only slide in a straight line or rotate about a point, and the only slot was straight (`pinInSlot`). The owner asked for sweeps along a drawn path. The same idea is a curved slot or a guide track in a mechanism (M4), so it should be a real joint the solver handles, not a sweep-only shortcut. This changes the JSON Schema and the solver API, so it needed the owner's approval (§17.3). The owner chose:

- a solver-backed joint, over a sweep-only path;
- both orientations: the part keeps its angle, or it turns with the path;
- both path sources: Line-tool shapes and freehand strokes.

## Options

1. **Path joint with a path coordinate.** Add one unknown per joint, the position along the path, and solve `pin = path(s)`. **Chosen.**
2. Sweep-only path. Store the path on the study and step the part along it without the solver. Rejected by the owner: it gives no curved slots in mechanisms.
3. An implicit "distance to curve = 0" equation. Rejected: it is not smooth at the medial axis and has no natural coordinate to drive or limit.

## Decision

**Document (schema v1, additive).** There is a new joint kind, `pinOnPath`:

- `pin`: a reference point on body B.
- `path`: drawn geometry owned by body A. For loose ink with A = ground it is in the world frame. It is either:
  - `{primitiveIds: [...]}`: a chain of segments, arcs, polylines, or one circle, listed in path order and joined end to end;
  - `{strokeId}`: one freehand stroke.
  - Optionally, `reversed` flips the path's direction.
- `orientation`: `fixed` means `θ_B − θ_A = relativeAngle`. `tangent` means `θ_B − θ_A − φ(s) = relativeAngle`, where φ is the path's direction angle.
- `relativeAngle`.

The path is a reference, so editing the drawing changes the path. Raw ink is never changed (rule 6): a stroke is smoothed on the fly each time the model is built.

**Coordinate.** The coordinate is the distance `s` along the path from its start, in metres.

- On an open path the ends are range limits `[0, L]`, reported and never solved as equations, like slot ends. Past an end, the path continues straight along its end tangent, so the equations stay smooth while the violation is reported.
- A closed path (one circle, or a chain whose end meets its start) has no limits. `s` wraps with period L, and φ gains the path's total turning each lap.
- Drivers use the existing `displacement` coordinate.

**Path order of a chain.** The first primitive is oriented so that its far end meets the second. Each later primitive continues from where the previous one ended. A single primitive keeps its own direction: start→end, or CCW for arcs and circles. Ends must meet within 1e-6 m, after the snapping that Line-tool chains already have.

**Solver model (solver API, additive).** `pinOnPath { bodyA, bodyB, pin, path: { segments, closed }, orientation, relativeAngle, limits? }`.

- Each segment is `line {a, b}`, `arc {center, radius, start, sweep}`, or `cubic {p0, p1, t0, t1}`. A cubic is a Hermite piece with tangents taken with respect to u ∈ [0, 1].
- Lines and arcs are parametrised exactly by arc length.
- A cubic's length comes from 8-point Gauss–Legendre, and `u = s_local / length`. Its parameter is therefore close to arc length but not exact; that is acceptable for a smoothed freehand path.
- app-core builds the segments:
  - Segments, arcs, polylines and circles map directly.
  - A stroke's centreline is resampled at uniform spacing, lightly smoothed, and joined with Catmull–Rom tangents.

**Equations.** Each path joint appends one coordinate to `q`, after all body coordinates (layout `q = [x, y, θ per body…, s per path joint…]`). The column is scaled as a length. The new primitives are:

- `PathPoint` (2 rows): `r_A + R(θ_A) c(s) − (r_B + R(θ_B) p_B)`.
  - ∂/∂θ_A = `B(θ_A) c`, ∂/∂s = `R(θ_A) c'`.
  - `γ = −R_A c θ_A'² + 2 B_A c' θ_A' s' + R_A c'' s'² + R_B p_B θ_B'²`.
- `PathAngle` (1 row, tangent mode): `θ_B − θ_A − φ(s) − c`.
  - ∂/∂s = `−κ`, where `κ = (c'×c'')/|c'|²`.
  - `γ = −κ' s'²`, where `κ' = (c'×c''')/|c'|² − 2(c'×c'')(c'·c'')/|c'|⁴`.
- `CoordEq` (1 row, path driver): `s − u_k`.
- Fixed mode reuses `RelAngle`.

**Validation.** A model is rejected, with a reason, when:

- segments do not join;
- any segment has zero length;
- a cubic turns more than 90° (the stroke builder never makes one);
- `tangent` orientation is used on a path with a corner sharper than 1°. Following the tangent would make the part snap round the corner, so it is refused instead of hidden (rule 5). Fixed orientation allows corners.

**Corners in sampling and drag.** At a corner the tangent jumps, so a predictor along the old tangent misses by design, and a reused factorisation cannot correct across the corner. The sampler accepts a converged step whose path coordinate passes a corner, even though the correction is large compared with the prediction; the branch monitor still applies. Drag re-linearises (full Newton) when a reused factorisation fails, but only in models whose paths have corners, so other models keep the M3 drag budget. Both are tested: dragging and driving round a 90° corner.

**Initial position.** The solver projects the pin's authored position onto the path (closest point; exact for lines and arcs, Newton from the best of 32 samples for cubics). That gives the starting `s`.

## Evidence

- Rust: path evaluation against finite differences (`c′, c″, c‴, κ, κ′`); analytic Jacobian and γ terms with three path joints in the randomised checks (open and closed paths, the path on a moving body, both orientations); rigid-motion invariance.
- Fixtures from `scripts/gen_path_fixtures.py`, an independent evaluation with rates by complex step and differences: line + arc (tangent, including running 20 % past the end), Hermite cubics (tangent and fixed), and a closed path on a turning disc over 1.5 laps. All match to 1e-9 m / 1e-9 rad (velocities 1e-8, accelerations 1e-7 relative).
- Through WASM, solver sweeps match app-core's own path evaluation to 1e-9 m, including a smoothed freehand stroke.
- Budgets unchanged; the M3 benchmark has no path joints.

## Consequences

- Sweeps gain a third kind, "Along a path". The part's pivot is the pin by default. The sweep runs over the whole path, or a typed range.
- M4 mechanisms can use the same joint as a curved slot or cam track.
- Every q vector the app reads is still 3 per body first, so pose extraction is unchanged; `nCoords` grows by one per path joint.
- No tolerance changes.
- Since M4 task 2 the editor's sweeps run through the solver, so a path can also be drawn on another part. During the sweep that part stays where it is (a solver-only fixed joint to ground), unless a mechanism joint ties it to ground.
- **`free` orientation (owner-approved 2026-12-14, M4):** no angle equation; the pin turns freely in the path like `pinInSlot` (a curved slot or cam track). `relativeAngle` is ignored, and corners are allowed. It is used by the Joint tool's "Curved slot" mode and is not offered for sweeps, where it would leave the part's rotation undetermined. Evidence: a free path joint in the randomised derivative checks, and the `path-curved-slot-lever` fixture (closed-form lever angle; all rates at tight tolerance). Through WASM, a crank pin driven along an arc slot stays on the slot within 1e-9 m.
