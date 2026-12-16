# ADR-017: Ropes and pulleys (block and tackle, cable drives)

**Status:** Accepted (owner, 2026-12-15: "we'd want both block and tackle and cable driven"; guide offer agreed) · **Date:** 2026-12-15

## Context

The owner asked for pulleys that chain together: block and tackle, and cable-driven mechanisms. A rope touches any number of parts (anchors, pulleys on moving blocks and on the ground, drums), so it is the first joint that is not between two bodies.

## Decision

- **Model: always taut, frictionless pulleys, no gravity.** A rope keeps its length along its route: `Σ straight runs + Σ r·wrap on each pulley + drum winding = L`. One scalar equation; it removes one degree of freedom and has no coordinate (drive an anchor's slider or a drum's axle).
- **Route.** An ordered list of stops. Each stop is a circle on a body (radius 0 for an anchor point or eyelet), passed counter-clockwise (the centre on the rope's left as it travels from the start) or clockwise. Only an end may be a drum: turning the drum's body winds rope on (`σ r Δθ`). Runs are the tangents between consecutive circles; wraps are tracked continuously from their authored value.
- **Derivatives.** Because the taut rope is the shortest path round its pulleys, moving a stop by `δ` changes the length by `(u_in − u_out)·δ`; the Jacobian and the acceleration term `γ` are analytic (constraints.rs) and checked against finite differences on random poses (`tests/rope.rs`).
- **Schema.** New joint kind `rope` (`stops`: body, centre in the body's frame, radius, side, optional `primitiveId` of the circle it wraps and `drum {theta0, phi0}` for an end; `length`). `bodyA`/`bodyB` are the first and last stops' bodies and may be the same. Integrity: stops' bodies exist, drums only at ends, a wrapped circle belongs to its stop's body. Additive, like ADR-014's kinds.
- **Authoring.** Joint → Rope: tap the start (a point, or a drum), each pulley on the side the rope passes, then a point to tie the end, or "End on this drum". The length is the route as drawn.
- **Free blocks.** A part that only ropes hold can swing: the rope fixes only how far it moves along the pull. After a rope is made, the app offers "Guide along the rope": a straight ground guide through the stop in the direction the rope pulls (the sum of its runs' directions) and a slider on it, one undo step. Free-hanging blocks positioned by their loads need gravity and a rest-position solve: the next step ("loads"), with rope tension and slack.

## Consequences

- Joints are no longer all two-body: code that asks which parts a joint touches uses `jointBodies` (deletion, layers, mechanism tying).
- A rope that would go slack is still solved as taut; only the loads step can say when it is slack.
- Bench: 2:1 and 4:1 tackles move the block 1/2 and 1/4 as far as the free end; a drum lifts a 4:1 block by `r·θ/4` (`apps/web/test/brown-507.test.ts`).
