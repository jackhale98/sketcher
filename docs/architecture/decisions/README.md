# Architecture decision records

Each ADR states context, options, decision, trade-offs and conditions for revisiting. Changing or overriding an ADR is a stop-and-ask trigger (plan §17.3). If the plan and an ADR conflict, the newer ADR wins and the plan is updated in the same change.

| ADR                                                | Title                                                       | Status                                                                                   |
| -------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [001](ADR-001-coordinates-units-scale.md)          | Coordinates, units, screen/world transform, scale state     | Accepted                                                                                 |
| [002](ADR-002-domain-model-schema-solver-api.md)   | Domain model, schema ownership, type generation, solver API | Accepted (M0; solver API extended in M3)                                                 |
| [003](ADR-003-solver-strategy.md)                  | Position, drag and sampling solver strategy                 | Accepted (position M0; sampling, drag, rates M3; M2 sweeps addendum; amended 2026-12-22) |
| [004](ADR-004-jacobian-policy.md)                  | Analytic vs numerical Jacobians                             | Accepted                                                                                 |
| [005](ADR-005-rendering-architecture.md)           | Rendering architecture and hit testing                      | **Proposed — owner confirms at G0**                                                      |
| [006](ADR-006-input-semantics.md)                  | Input semantics for mouse, touch and stylus                 | Accepted (M1)                                                                            |
| [007](ADR-007-file-format-underlays-migrations.md) | Project file format, underlay storage, migrations           | Accepted                                                                                 |
| [008](ADR-008-undo-redo.md)                        | Undo/redo command model                                     | Accepted (M1)                                                                            |
| [009](ADR-009-persistence-autosave-recovery.md)    | Persistence, autosave and recovery                          | Accepted (M1; amended 2026-12-22)                                                        |
| [010](ADR-010-supernote-strategy.md)               | Supernote strategy                                          | Accepted (owner): hybrid native wrapper                                                  |
| [011](ADR-011-export-formats.md)                   | Export formats and metadata                                 | Accepted (M5)                                                                            |
| [012](ADR-012-license-and-dependency-policy.md)    | License and dependency policy                               | **Proposed — owner chooses license**                                                     |
| [013](ADR-013-path-joint.md)                       | Path joint (pin follows a drawn path)                       | Accepted (owner, G2 feedback)                                                            |
| [014](ADR-014-belts-and-racks.md)                  | Belt/chain and rack-and-pinion joints                       | Accepted (owner, M5)                                                                     |
| [015](ADR-015-recognition.md)                      | Recognition assistance (suggested parts and joints)         | Accepted (M6)                                                                            |
| [016](ADR-016-layers.md)                           | Drawing layers (organise, colour, compare options)          | Accepted (owner)                                                                         |
| [017](ADR-017-ropes.md)                            | Ropes and pulleys (block and tackle, cable drives)          | Accepted (owner)                                                                         |
