# Solver API contract

Normative. Implements plan §7.4 and ADR-002. Types: `packages/app-core/src/solver/api.ts` (TS) and `crates/kinematics-core` (Rust). Changing this contract is a stop-and-ask trigger (plan §17.3); the files are guarded in CI.

## Layers

```text
UI (Svelte) ──▶ SolverApi (app-core, async, latest-wins) ──postMessage──▶ worker.ts ──▶ handler.ts ──▶ WASM (kinematics-wasm) ──▶ kinematics-core
```

- The model is loaded **once** per structural change and referred to by a `ModelHandle`. Per-frame calls send only inputs and a guess.
- Bulk numbers cross as `Float64Array` and are **transferred**. The client copies caller arrays before transfer so callers keep theirs.
- Requests on a channel are **latest-wins**: one in flight, one queued; a newer request supersedes the queued one, which rejects with `SupersededError`. Callers ignore `isSuperseded(e)`.
- Every pose result has a `status`. There is no result without a status. Contract errors (unknown handle, wrong array length, invalid model) are returned as `{ok: false, error}` responses and surface as `SolverWorkerError`; numerical problems are never errors, they are statuses. The exception: `dof` and `clearance` have no status, so a pose with NaN or infinity in it is an error there.
- JSON has no NaN or Infinity (they would arrive as "not given"), so a model containing one is refused before it is sent on.
- **A worker that dies** (a crash in the WASM module, out of memory, a script that did not load) does not take the client with it: unanswered calls reject with `SolverWorkerError`, and the next call starts a new worker, which first gets the loaded models back. Handles stay valid. A model that kills the new worker while it is being loaded again is dropped (`unknown model handle`). (`apps/web/src/lib/solver/port.ts`)

## Operations

| Call                                             | Request                                                                                           | Result                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `info()`                                         | —                                                                                                 | `{solverVersion}`                                                                                                     |
| `loadModel(model)`                               | `SolverModel`                                                                                     | `ModelInfo {handle, bodyIds, jointIds, nCoords, nInputs, initialPose: Float64Array}`                                  |
| `solvePose(h, inputs, guess?, {channel?})`       | `inputs`: one value per driver, driver order; `guess`: `nCoords` values (default: authored poses) | `PoseResult {q, status, solveMs}`; `status.limitViolations` lists joints outside their limits                         |
| `dof(h, q)`                                      | pose                                                                                              | `DofReport`                                                                                                           |
| `jointCoords(h, q)` (M3)                         | pose                                                                                              | `Float64Array`, one per joint in `jointIds` order (angle or displacement; `NaN` for fixed, gear, rackPinion and rope) |
| `velocities(h, q, inputRates)` (M3)              | `du/ds` per driver                                                                                | `RateResult {rates = dq/ds, status}`                                                                                  |
| `accelerations(h, q, qd, inputAccels)` (M3)      | `qd = dq/ds`, `d²u/ds²` per driver                                                                | `RateResult {rates = d²q/ds², status}`                                                                                |
| `sample(h, spec, {channel?})` (M3)               | `SampleSpec {inputs (steps × nInputs), start?, inputRates?, inputAccels?, stopOnLimit?}`          | `SampleResult {q, qd?, qdd?, codes, stoppedAt, status, solveMs}`                                                      |
| `dragSolve(h, current, target, {channel?})` (M3) | `DragTarget {body, point (body frame), target (world)}`                                           | `DragResult {q, inputs, reached, settled, distance, status, solveMs}`                                                 |
| `clearance(h, q, bodyA, bodyB)` (M3)             | pose, two body ids (ground allowed)                                                               | `{distance, overlap, a, b, tolerance}` or `null` when either body has no geometry                                     |
| `unload(h)`                                      | —                                                                                                 | —                                                                                                                     |

`solvePose`, `sample` and `dragSolve` are latest-wins per channel (defaults: one channel per model and operation).

**Time derivatives.** Rates are with respect to the input parameter `s`. With a driver law `u(s)` and `s(t)`: `q̇ = q' ṡ`, `q̈ = q'' ṡ² + q' s̈` (plan §9.1).

**Sampling.** Branch continuity as ADR-003. `codes[k]`: `0` valid, `1` solved but a range limit is violated, `2` not solved (sampling stopped at or before it; its rows are `NaN`). `status.converged` means every sample was solved; `status.branchEvent` is `stopped-at-singularity` or `continuation-failed` when it stopped; `status.limitViolations` lists each violated limit once. A step that needs more than a small correction is refined, so that a coarse sample interval does not step over a stretch of inputs the mechanism cannot reach. A start within about 0.1° of a dead centre may be too close to follow: sampling then stops there. Redundant equations do not cause a stop by themselves: only a pose where the Jacobian loses rank does.

**Drag.** Drivers are released; only joint equations hold. `inputs` are the driver coordinates at the result, so the UI can update its sliders. `settled` is false when the per-call work cap was hit: call again with the same target (for example while the pointer rests) to continue. An unreachable target ends as close as possible and `reached` is false; constraints are never violated. The message says "out of reach" only once the drag has settled; until then it is still moving.

## Array layouts

| Array                       | Layout                                                                                                                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`, `guess`, `initialPose` | `[x₁, y₁, θ₁, x₂, y₂, θ₂, …]` for moving bodies in `ModelInfo.bodyIds` order, then one `s` (metres along the path) per `pinOnPath` joint in joint order. Metres, radians, world frame. |
| `inputs`                    | One coordinate value per driver in `SolverModel.drivers` order (radians for `angle`, metres for `displacement`). The caller evaluates laws.                                            |
| sample series               | `Float64Array` of `steps × nCoords`, row-major by sample, plus a `Uint8Array` of codes of length `steps`.                                                                              |
| sample inputs, rates        | `Float64Array` of `steps × nInputs`, row-major by sample.                                                                                                                              |

## SolverModel

```jsonc
{
  "ground": { "id": "ground", "pose": { "x": 0, "y": 0, "theta": 0 }, "geometry": [] },
  "bodies": [
    {
      "id": "crank",
      "pose": { "x": 0, "y": 0, "theta": 1.047 },
      "geometry": [{ "kind": "segment", "a": [0, 0], "b": [0.04, 0] }], // optional, for clearance
    },
  ],
  "joints": [
    {
      "kind": "revolute",
      "id": "j1",
      "bodyA": "ground",
      "bodyB": "crank",
      "pointA": [0, 0],
      "pointB": [0, 0],
      "limits": { "min": -1.0, "max": 1.0 },
    }, // optional
    {
      "kind": "prismatic",
      "id": "j2",
      "bodyA": "ground",
      "bodyB": "slider",
      "pointA": [0, 0.015],
      "pointB": [0, 0],
      "axisAngle": 0,
      "relativeAngle": 0,
    },
    {
      "kind": "fixed",
      "id": "j3",
      "bodyA": "a",
      "bodyB": "b",
      "pointA": [0.05, 0],
      "pointB": [0, 0],
      "relativeAngle": 0.3,
    },
    {
      "kind": "pinInSlot",
      "id": "j4",
      "bodyA": "rocker",
      "bodyB": "crank",
      "slotStart": [0.05, 0],
      "slotEnd": [0.13, 0],
      "pin": [0.04, 0],
    },
    {
      "kind": "gear",
      "id": "j5",
      "bodyA": "gear-a",
      "bodyB": "gear-b",
      "radiusA": 0.02,
      "radiusB": 0.05,
      "mesh": "external",
      "thetaA0": 0,
      "thetaB0": 0,
    },
    {
      "kind": "rope",
      "id": "j6",
      "elements": [
        // stops in route order; radius 0 = an anchor or eyelet, sides "ccw" | "cw"
        { "body": "ground", "center": [0, 0.1], "radius": 0, "side": "ccw" },
        { "body": "block", "center": [0, 0], "radius": 0.02, "side": "ccw" },
        {
          "body": "winch",
          "center": [0, 0],
          "radius": 0.03,
          "side": "ccw",
          "drum": { "theta0": 0, "phi0": 1.2 }, // ends only: winds rope on
        },
      ],
      "length": 0.31,
    },
  ],
  "drivers": [{ "id": "d1", "jointId": "j1", "coordinate": "angle" }], // or "displacement"
  "characteristicLength": 0.1, // optional, metres
}
```

| Joint        | Equations                         | Coordinate (limits, drivers)                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | --------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `revolute`   | 2                                 | angle `θ_B − θ_A`                                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `prismatic`  | 2                                 | displacement of `pointB` from `pointA` along the axis | axis direction `axisAngle` in A's frame; `θ_B − θ_A = relativeAngle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `fixed`      | 3                                 | —                                                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pinInSlot`  | 1                                 | displacement of the pin from `slotStart`              | the slot ends are limits `[0, length]`, intersected with any `limits` given                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `gear`       | 1                                 | —                                                     | `r_A(θ_A − θ_A0) ± r_B(θ_B − θ_B0) = 0`, angles from the ground frame; both pinned to ground by revolutes                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `rackPinion` | 1                                 | —                                                     | `r(θ_A − θ_g − θ_A0) − u·(p_B − originB0) = 0`, `u` from `axisAngle` (ground frame); pinion pinned to ground, rack on a ground prismatic (ADR-014). Belts reach the solver as `gear` joints.                                                                                                                                                                                                                                                                                                                                                   |
| `pinOnPath`  | 3, or 2 when free (+1 coordinate) | distance `s` along `path` (its own coordinate in `q`) | ADR-013. `path: {segments, closed?}` in A's frame; segments `line {a, b}`, `arc {center, radius, start, sweep}`, `cubic {p0, p1, t0, t1}` joined end to end (1e-6 m). `orientation: fixed` (`θ_B − θ_A = relativeAngle`), `tangent` (`θ_B − θ_A − φ(s) = relativeAngle`; refused if the path has a corner over 1°) or `free` (no angle equation: a curved slot, 2 equations). Open path: ends are limits `[0, L]` and the path continues straight past them; closed: wraps. Initial `s` = the pin's authored position projected onto the path. |
| `rope`       | 1                                 | —                                                     | ADR-017, below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Closed paths and limits.** On a closed path a range (`min` and `max`) shorter than one lap is a stretch of the track: it holds on every lap and may lie across the seam (`min` −20 mm, `max` 20 mm). A range of a lap or more, or one with a single end, counts laps from the authored position.

**Ropes.** `Σ straight runs + Σ r·wrap + drum winding = length`, always taut (ADR-017: slack is still solved as taut). At least two stops; a drum only at an end, with `theta0` its body's angle and `phi0` the run's direction (both from the ground frame) in the position `length` was measured in.

- Turns: a pose stores angles, not how often a rope goes round. Solves follow the turns from the start pose, one large input change included; a pose given alone (a guess, a stored pose) gets the whole turns that make `length` fit, on a drum if there is one, else on a pulley.
- Positions no rope can take are failures, not solutions: two stops overlapping (no straight run between them), or a rope that has left a pulley (it would have to push). `solvePose` then has `converged: false`, the rope in `conflictingConstraints` and the reason in `message`; `sample` stops with `continuation-failed`; `dragSolve` stops at the last possible position.

Geometry kinds: `segment {a, b}`, `circle {center, radius}`, `arc {center, radius, start, sweep}`, `polyline {points, closed?}`. Clearance reduces circles and arcs to inscribed polygons with chord error ≤ 0.01 mm (`tolerance` in the result), matching app-core's TypeScript clearance.

Unknown fields and kinds are rejected. `app-core` derives this from the project document (M4); the solver never sees the document.

## SolveStatus

As plan §9.8, with two refinements recorded in ADR-002:

- `residualNorm` and `conditionEstimate` are `number | null`. `null` means non-finite (NaN residual, or a numerically infinite condition number), because JSON cannot carry NaN or Infinity.
- `redundantConstraints` lists constraints in the left null space of the Jacobian when the solve converged. `conflictingConstraints` lists constraints whose residual stays large at a least-squares stall (the equations that cannot be satisfied together).

| Field                | Meaning                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `converged`          | max scaled residual ≤ `residualTol` (1e-10 × L for lengths, 1e-10 rad for angles), and every rope can lie that way |
| `iterations`         | outer Gauss–Newton iterations used (cap 50)                                                                        |
| `rank`               | numerical rank of the scaled Jacobian at the final iterate                                                         |
| `singularityWarning` | rank below `min(m, n)` or condition estimate above 1e8                                                             |
| `limitViolations`    | joints outside their range limits (checked after converged solves and per sample)                                  |
| `branchEvent`        | present only for sampling: why it stopped                                                                          |
| `message`            | human-readable explanation, shown by the UI on failure                                                             |

## DofReport

`structural` (3n − joint equations, an estimate only) · `numericalMobility` (n − rank of joint Jacobian) · `freeAfterDrivers` (n − rank of full Jacobian) · `redundantEquations` · `redundantConstraints`.
