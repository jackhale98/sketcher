# ADR-011: Export formats and metadata

**Status:** Accepted; implemented in M5 · **Date:** 2026-12-14

## Decision

| Export       | Content                                                                                      | Metadata                                                                                                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project JSON | The document per ADR-007 (underlays embedded)                                                | `schemaVersion`, app version, export time                                                                                                                                                   |
| SVG          | Current view; true scale (`mm` user units, `width/height` in mm) when calibrated or declared | title, scale status, units as `<metadata>`                                                                                                                                                  |
| PDF          | Snapshot: drawing, title, scale bar, units, measurement table                                | same as SVG plus measurement targets/pass-fail                                                                                                                                              |
| CSV          | One row per sample; columns = study parameter + probes, with units in headers                | header block (`# key: value`): units, scale status, freehand tolerances, solver tolerances, app version and commit, study definition; invalid samples are empty cells with a `valid` column |

All generated offline in the browser. PDF generation library is chosen in M5 via the dependency register (small, maintained, offline).

## M5 implementation

- **Project JSON** carries an optional `exportedBy` (app, version, commit, export time), set on export and dropped on import. Added to schema v1 without a version bump (pre-release; owner, 2026-12-15).
- **SVG and PDF** show the part of the drawing on screen, cropped to the drawing plus a 5% margin, so empty canvas is left out. They use the displayed poses: a motion at its current step, which the PDF names.
- **Study overlays (optional, owner request 2026-12-15)**: SVG and PDF can add the open study's point paths (red; unsolved steps break them) and the moving parts at 8 steps spread over it (light grey, under the drawing; a full turn is not drawn twice). SVG marks them `class="trace"` / `class="ghost"`; the PDF subtitle names them.
- **PDF**: A4 landscape, written in app-core with no library (base-14 Helvetica, WinAnsi text). At true scale it is printed 1:1 when it fits, otherwise the largest standard reduction that fits; drawings that would fill under a quarter of the page are enlarged (2:1, 5:1, 10:1). Uncalibrated drawings are fitted to the page and marked "not to scale". The table lists up to 11 measurements and refers to the CSV for the rest.
- **CSV**: values in the document's display units (lengths in its unit, angles in degrees, time in s), named in each header. Status column: `valid`, `outside a joint range` (values kept, valid 0) or `not solved` (empty cells). Velocities and accelerations assume a constant input speed, chosen in the study panel and recorded in the header; it is not stored in the document.
- Solver tolerances in the header come from `solver/tolerances.ts`, a mirror of `tolerances.rs` that a test keeps equal.

## Revisit if

Users need DXF or other CAD interchange — currently an explicit non-goal (§2).
