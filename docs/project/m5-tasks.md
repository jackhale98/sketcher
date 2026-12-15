# M5 — Analysis and exports: tasks

Plan §15 M5. Deliverables: mechanism probes (trajectory, velocity, acceleration), multi-series plots with sample selection, CSV/SVG/PDF/JSON exports with metadata. Exit: probe values match fixtures; exports open correctly in external tools; invalid samples clearly represented.

| #   | Task                                                                                                                                                                                                                | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Belt/chain and rack-and-pinion joints (owner-approved, ADR-014): schema, model mirror, solver `rackPinion`, Joint tool modes Belt / Crossed belt / Rack, drawing, tests (FD Jacobians, closed form, 507 bench, E2E) | Done   |
| 2   | Mechanism probes: point trajectory, velocity and acceleration, part angular velocity and acceleration, from the solver's rates; per unit of input, or per second at an input speed                                  |        | Done |
| 3   | Multi-series plots: pick any probes, small multiples sharing the input axis, gaps for invalid samples, target bands; tapping a plot moves the model to that sample                                                  |        | Done |
| 4   | CSV export of a study's probes with the ADR-011 header block                                                                                                                                                        |        | Done |
| 5   | SVG export of the drawing, at true scale when calibrated or declared                                                                                                                                                |        | Done |
| 6   | PDF snapshot: drawing, title, scale bar, units, measurement table (written in-house, no new dependency)                                                                                                             |        | Done |
| 7   | Project JSON export and import, underlays embedded (ADR-007)                                                                                                                                                        |        | Done |
| 8   | E2E: exports parsed by external tools; invalid samples shown as gaps and empty cells                                                                                                                                |        | Done |
