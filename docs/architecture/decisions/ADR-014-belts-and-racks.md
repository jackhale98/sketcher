# ADR-014: Belt/chain and rack-and-pinion joints

**Status:** Accepted (owner, 2026-12-15, after the Brown's 507 bench showed belts and racks as the largest gaps) · **Date:** 2026-12-15

## Context

The 507 bench (`docs/testing/brown-507.md`) found about 40 belt or chain movements and about 25 rack movements that the app could not model. Both are single-equation couplings between two parts, like the gear pair.

## Decision

Two new joint kinds in the project schema (`project.v1.schema.json`, additive; existing documents are unchanged):

| Kind         | Bodies             | Stored                                                                           | Equation                                                                                        |
| ------------ | ------------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `belt`       | pulley A, pulley B | `radiusA`, `radiusB`, `crossed`, optional `style` (`belt`/`chain`), `thetaA0/B0` | `r_A(θ_A − θ_A0) ∓ r_B(θ_B − θ_B0) = 0`: open (−) turns both the same way, crossed (+) opposite |
| `rackPinion` | pinion A, rack B   | `radius`, `axisAngle` (ground frame), `thetaA0`, `originB0` (ground frame)       | `r(θ_A − θ_g − θ_A0) − u·(p_B − originB0) = 0`, `u = R(θ_g)(cos α, sin α)`                      |

- **Solver.** A belt is the gear equation without the mesh check, so the app maps it to the solver's existing `gear` joint (open belt → the internal-mesh sign, crossed → external); the solver API gains only `rackPinion` (residual, Jacobian; linear in `q`, so `γ = 0`). Derivatives are covered by the kitchen-sink finite-difference tests, and rack motion by a closed-form test (`drag_clearance.rs`) and the 507 bench (Nos. 1, 2, 113).
- **MVP restrictions, as for gears.** Pulleys and pinions turn on ground pins; the rack slides on the ground (a prismatic joint to ground). The compiler refuses anything else with a plain message. The Joint tool adds the missing axle pins and the rack's slider in the same step.
- **Authoring.** Joint tool modes Belt, Crossed belt (tap two circles) and Rack (tap the pinion's circle, then the rack's straight pitch line, which must touch the circle within 5 %). The rack's direction follows from which side of the pinion it lies on.
- **Drawing.** Belts as their two straight runs (crossing for a crossed belt, dashed for a chain); racks as teeth at the pitch point.
- **Not drivable.** Like gears, these joints have no coordinate: drive an axle or the rack's slider.

## Consequences

- A document using these joints is refused by older builds of the app (unknown joint kind). Acceptable before any public release; from then on, such additions come with a schema version bump (plan §12).
- Gears and belts on moving axes (epicyclic trains, sun and planet) are still out; that needs the equation relative to a carrier.

## Owner feedback (2026-12-15)

- **Racks:** the rack's line sets the pitch radius: a rack meshes where it is drawn (its line within 0.5–1.5× the pinion's radius from the centre). The old 5% tangency rule was too tight to hit by hand.
- **Gears:** circles drawn within 25% of touching mesh, with their pitch radii scaled to the centre distance. This keeps the drawn ratio, which is what the gears do.
- **Pen-drawn wheels and racks:** a pen stroke on a part that is clearly a circle or a straight line can be tapped for a gear, belt or rack. A fitted circle or line is added to the part (naming the stroke in `sourceStrokeIds`), and the ink stays.
- **Two racks on one pinion** (or more) work: the pinion keeps its one axle, and each rack gets its own guide. Regression tests: `apps/web/test/brown-507.test.ts` (owner case) and `apps/web/e2e/racks.spec.ts`.
- **Welded shafts** (planes, ADR-016): a gear, pulley or pinion may turn on another part's ground pin through a weld (a compound gear). The solver's fixed-axis rule follows weld groups.
