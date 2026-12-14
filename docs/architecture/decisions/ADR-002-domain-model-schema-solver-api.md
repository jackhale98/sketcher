# ADR-002: Domain model, schema ownership, type generation, solver API and array layouts

**Status:** Accepted (M0 subset; solver API extended in M3, additively) · **Date:** 2026-12-14

## Context

Three languages touch the data: TypeScript (app), Rust (solver, future tooling) and JSON (files). Agents working in parallel drift unless one artefact is canonical and others are generated or tested against it (§17.2).

## Decision

1. **JSON Schema v1** (`packages/schema/schema/project.v1.schema.json`, draft 2020-12) is canonical. Only the architect role edits it; changes need a version bump, a migration and migration tests (§12).
2. **TS types are generated** (`json-schema-to-typescript`); CI fails if the committed output is stale (`pnpm check:generated`).
3. **Rust serde types** (`crates/project-model`) are hand-written and round-trip tested against every valid example; shape-invalid examples must be rejected.
4. **Validation** = a **precompiled** Ajv standalone validator (`src/generated/validate-v1.js`, generated with the TS types; no runtime code generation, so it runs under a strict CSP; Ajv itself is build-time only) + `checkIntegrity` (referential integrity, which JSON Schema cannot express). Dangling measurement references are reported as _broken_, not errors (§6.4).
5. **The solver never sees the document.** app-core derives a compact `SolverModel` (ids, poses, joint points in body frames, drivers). See [solver-api.md](../solver-api.md).

## Refinements of plan §8.4 made in schema v1

- Joints reference **body reference points by id** (not raw coordinates), so measurements and joints share stable point identities.
- Measurements are a discriminated union by `kind` with explicit fields (`from`/`to`, `between`, `point`, `bodyA`/`bodyB`) instead of `refs: PointRef[] | {...}`. Distance may target a `LineRef` (segment). Clearance carries `strokeTolerance`.
- Strokes store samples flat with `sampleLayout: "x,y,t,p"` (pressure −1 when absent) for compactness while staying readable.
- `createdAt`/`modifiedAt` added; `Study.onInvalid` added (§9.3 "per the study setting").
- Underlay `source` is `blob` (IndexedDB working copy) or `embedded` (base64, in exports) — see ADR-007.
- `PrimitivePoint.role` adds `at` for point primitives.

## Solver API refinements of plan §7.4 / §9.8

- `residualNorm` and `conditionEstimate` are nullable: `null` = non-finite (JSON has no NaN/Infinity).
- Driver inputs are coordinate values, one per driver; driver laws are evaluated by the caller. This keeps expression parsing out of the solver.
- Status objects cross as JSON strings (small); numeric arrays as transferred `Float64Array`s.

## M3 additions to the solver API (additive; M0 calls unchanged)

- `SolverModel` gains every joint of §9.2 with points as coordinates in body frames: `prismatic` carries `axisAngle` and an explicit `relativeAngle` (app-core computes it from the authored poses; the schema's prismatic joint fixes it implicitly), `pinInSlot` carries `slotStart`/`slotEnd`/`pin`, `gear` carries radii, mesh and reference angles **measured from the ground frame**. Joints may carry `limits`. Bodies and ground may carry `geometry` (local frame) for clearance. Drivers gain `displacement`.
- New operations: `jointCoords`, `velocities`, `accelerations`, `sample`, `dragSolve`, `clearance`. `sample` returns `steps × nCoords` series with a per-sample code array (0 valid, 1 limit violated, 2 unsolved) and `stoppedAt`; `dragSolve` returns `reached`, `settled`, the remaining distance and the driver coordinates at the result. See [solver-api.md](../solver-api.md).
- No schema change: the schema already had every joint kind, limits and `Study.onInvalid`.

## Trade-offs

Hand-written Rust types can drift; the round-trip test catches drift for every example. serde cannot combine `flatten` with `deny_unknown_fields`, so unknown fields inside primitives/joints/measurements are rejected by the JSON Schema only — TS validation is the gate on load.

## Revisit if

Rust needs to _write_ documents (then generate Rust types too, e.g. with typify), or the solver needs document-level context.
