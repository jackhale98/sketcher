# M5 report — Analysis and exports

**Status:** tasks 1–8 done (docs/project/m5-tasks.md). Waiting on the owner's review (no gate is named for M5 in plan §15).

## Exit criteria and evidence

| Criterion (plan §15 M5)              | Evidence                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Probe values match fixtures          | Slider-crank through the WASM solver: block velocity and acceleration match the closed form to 1e-9 / 1e-7, per radian and at 10 rad/s, crank ω equals the input speed (`apps/web/test/brown-507.test.ts`). Rates come from the solver's `qd`/`qdd`, which the Rust tests check against finite differences. |
| Multi-series plots, sample selection | Study panel: Add a plot… (measurements, point velocity and acceleration, joint angle or travel, part angle and rates), stacked plots sharing the cursor, input speed, input or time axis, tap a plot to go to that step. E2E `mechanism.spec.ts` "M5 plots" at three sizes.                                 |
| Exports open in external tools       | `e2e/exports.spec.ts`: SVG read by Python's XML parser and drawn by `rsvg-convert`; PDF checked by `qpdf --check`, `pdfinfo` and `pdftotext`, then drawn by `pdftoppm`; CSV read by Python's `csv` module; the project file is opened again in the app, with its image.                                     |
| Invalid samples clearly represented  | Plots leave gaps. In the CSV, `not solved` rows have empty cells and `valid` = 0; rows `outside a joint range` keep their values with `valid` = 0 (`packages/app-core/test/export-csv.test.ts`).                                                                                                            |

Also in M5: belt and chain drives (open or crossed) and rack and pinion (ADR-014), approved by the owner on 2026-12-15.

## Owner decisions taken during M5

- Belt, chain and rack-and-pinion joints (ADR-014).
- No backwards compatibility needed before release. The project file's `exportedBy` was added to schema v1 without a version bump.
- CI installs qpdf, poppler-utils and librsvg for the export tests (test-only). The ADR-011 and ADR-007 implementation notes are accepted (2026-12-15).

## For the owner to try

1. Drive a four-bar, add a Point on the coupler, and open the study panel. Add a plot of the point's speed and of the crank's angular velocity, then change the input speed (rpm).
2. Switch to Against time, then tap a plot to jump to that step.
3. Export CSV and open it in a spreadsheet: the header block is at the top, and units are in the column names.
4. Menu → Export: Project file, Drawing (SVG), Snapshot (PDF). With a motion open, tick Point paths and Motion to add the traces and the parts at 8 steps. Open the SVG and PDF on the computer, and print the PDF of a sketch with its scale set: it should be full size.
5. Menu → Open: pick the project file. It opens as "(copy)", with any images.

## Known limits

- The input speed is set in the study panel and is not saved with the study.
- The PDF table lists 11 measurements and points to the CSV for the rest. Underlay images are not drawn in the SVG or PDF.
- Exports show the part of the drawing on screen. Zoom to fit first to export the whole drawing.
