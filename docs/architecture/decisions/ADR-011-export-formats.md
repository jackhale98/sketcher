# ADR-011: Export formats and metadata

**Status:** Proposed; implemented in M5 (project JSON export earlier, with persistence) · **Date:** 2026-12-14

## Decision

| Export       | Content                                                                                      | Metadata                                                                                                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project JSON | The document per ADR-007 (underlays embedded)                                                | `schemaVersion`, app version, export time                                                                                                                                                   |
| SVG          | Current view; true scale (`mm` user units, `width/height` in mm) when calibrated or declared | title, scale status, units as `<metadata>`                                                                                                                                                  |
| PDF          | Snapshot: drawing, title, scale bar, units, measurement table                                | same as SVG plus measurement targets/pass-fail                                                                                                                                              |
| CSV          | One row per sample; columns = study parameter + probes, with units in headers                | header block (`# key: value`): units, scale status, freehand tolerances, solver tolerances, app version and commit, study definition; invalid samples are empty cells with a `valid` column |

All generated offline in the browser. PDF generation library is chosen in M5 via the dependency register (small, maintained, offline).

## Revisit if

Users need DXF or other CAD interchange — currently an explicit non-goal (§2).
