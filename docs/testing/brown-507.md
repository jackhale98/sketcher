# Brown's 507 Mechanical Movements as a test bench

Henry T. Brown, _Five Hundred and Seven Mechanical Movements_ (1868, public domain), via the owner's
offline edition (github.com/jackhale98/507mechanical-movements). Purpose: get a feel for how far
the app's joints and solver reach on real mechanisms, and what to build next. Owner request,
2026-12-15, during Gate G3.

## What was run

**Solver bench** (`apps/web/test/brown-507.test.ts`, real WASM solver). Twelve planar movements
were built with the app's own authoring commands (Make part, Pin, Slider, Pin in slot, Curved
slot, Gears, Fix to ground, Drive). Each was driven through a motion, and the results were checked
against closed-form kinematics:

| No. | Movement                                   | Joints used                                   | Check                                                 | Result                                                               |
| --- | ------------------------------------------ | --------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- |
| 92  | Crank and connecting rod                   | pin, slider                                   | slider x = r cos θ + √(L² − r² sin² θ), full turn     | exact (1e-4 mm)                                                      |
| 93  | Scotch yoke                                | pin, slider, pin in slot                      | yoke x = r cos θ                                      | exact                                                                |
| 100 | Quick-return crank                         | pin, pin in slot                              | lever ±30°, return 2× faster than cut                 | exact                                                                |
| 231 | Drag link (double crank)                   | 4 pins                                        | follower makes one full turn per crank turn           | exact                                                                |
| 344 | Oscillating engine                         | pins, slider between two moving parts         | cylinder points at the crank pin                      | exact                                                                |
| 335 | Watt's parallel motion                     | 4 pins                                        | coupler midpoint within 0.5 % of its travel of a line | passes                                                               |
| 339 | Scott Russell straight line                | pins, pin in slot                             | bar end on an exact line                              | exact                                                                |
| 152 | Ellipsograph                               | two pins in slots                             | pencil on an exact ellipse                            | exact                                                                |
| 246 | Pantograph (2:1)                           | 5 pins, pin in slot (tracer led along a line) | pencil = 2 × tracer                                   | exact                                                                |
| 144 | Lazy tongs (3 pairs, 6 bars, 17 equations) | pins, pin in slot                             | tip travel from the scissor geometry                  | exact; driving too far stops at full stretch and says how far it got |
| 34  | Internal gear and pinion                   | gears (internal)                              | pinion turns the same way, 3:1                        | exact                                                                |
| 97  | Grooved heart cam (drawn with the pen)     | pin, slider, curved slot on the turning cam   | uniform traverse, 20 mm per half turn                 | within 0.1 mm away from the heart's two points                       |

**Workflow trace** (`apps/web/e2e/brown-trace.spec.ts`, phone, tablet and desktop). The 1868 plate
of No. 100 was imported as an image. The lever and crank were drawn over it with the Line tool,
made into parts, then pinned and slotted with the Joint tool. The crank was driven a full turn
with a point traced on the rod end. Screenshots: `*-brown-100-traced.png` and
`*-brown-100-driven.png`.

## Findings

- **Planar linkages, cranks, yokes, slotted levers, sliders, straight-line motions and drawing
  instruments work.** They build with the existing tools and match theory to solver tolerance.
  So do fixed-axis spur and internal gears, and grooved (slot) cams.
- **Reach limits are reported.** In one case the solver was right and the test was wrong: lazy
  tongs driven past full stretch. The app said where the linkage stopped ("got as far as 23.3 mm").
- **Drawn cams.** Pen strokes are smoothed, so a heart cam's sharp points are rounded and the
  follower starts 0.55 mm off at the inner point. A "keep corners" option for strokes used as paths
  would fix this. So would a spiral or curve primitive.
- **Tracing a plate is quick**, but it takes many taps: two parts, two pins and a slot for No. 100.
  Lazy tongs need 9 pins. A "pin every meeting point" action would help.

## Coverage of the 507, by family (estimate)

Planar kinematics only. Dynamics (governors' balance of forces, flywheels), fluids (pumps,
turbines) and 3-D movements (bevel gears, universal joints, screws) are out of the app's scope.

| Family (count)                                          | Can model now                                           | Missing                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Levers, linkages, straight-line motions (29)            | most                                                    | —                                                                                           |
| Cranks, cams, eccentrics (63)                           | cranks, yokes, slotted levers, eccentrics, grooved cams | open cams held by a spring or weight (one-sided contact; a curved slot approximates them)   |
| Gears and trains (60)                                   | fixed-axis spur and internal gears, trains              | gears on a moving arm (sun and planet, epicyclic), non-circular gears, bevel and worm (3-D) |
| Racks (20)                                              | —                                                       | rack and pinion joint                                                                       |
| Belts, pulleys, chains (41)                             | —                                                       | belt or chain coupling (a ratio between two shafts, crossed or open)                        |
| Ratchets and intermittent motion (58)                   | —                                                       | engagement that switches on and off (Geneva, pawl and ratchet, part-toothed gears)          |
| Clocks and escapements (40)                             | the gear trains                                         | escapements (intermittent contact)                                                          |
| Engines and valve gear (35), governors (11), pumps (32) | the linkages and cranks in them                         | valves, dynamics, fluids                                                                    |
| Screws (17), couplings (15), water (25), misc. (35)     | a few planar cases                                      | mostly 3-D or fluid                                                                         |

## What to build next, by movements unlocked

1. **Belt / chain coupling**: a speed ratio between two shafts with no mesh distance check
   (open = same direction, crossed = reversed). Small: same equation as gears. About 40 movements.
2. **Rack and pinion**: a ratio between a pin's rotation and a slider's travel. Small. About 25.
3. **Gears on a moving arm**: the gear equation relative to the carrier. Moderate. Sun and planet
   and the epicyclic trains (about 15).
4. **One-sided contact**: cam and follower held by a spring, then intermittent engagement (Geneva,
   ratchet). Large: needs contact and switching in the solver. About 100 movements, including most
   clocks.

## Update (M5, ADR-014)

Belts/chains and rack and pinion were added. The bench now also checks No. 1 and 2 (open and crossed belts: speed ratio and direction) and No. 113 (rack and pinion, driven from either side), against closed form, exactly.
