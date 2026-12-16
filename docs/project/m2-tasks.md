# Milestone 2 — measurement, bodies, moves, sweeps

Status as of 2026-12-14. ✅ done · 👤 needs the owner.

| #   | Task                         | Acceptance criteria                                                                                                                      | Status           |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | Make part (body grouping)    | Selected loose geometry becomes a part; geometry stored in the part's frame; Ungroup restores it exactly; one undo step each             | ✅ unit + E2E    |
| 2   | Move and rotate parts        | Drag to move, round handle to rotate (angle snap), typed Move by / Rotate by, Set pivot; live Δx/Δy/rotation readout                     | ✅ unit + E2E    |
| 3   | Pinned measurements          | Distance (point–point, point–line), Δ, angle (two lines, three points), position; attach to snapped key points or part reference points  | ✅ unit + E2E    |
| 4   | Broken references            | Deleting what a measurement uses marks it broken (never silently removed); Reattach keeps name/target; undo restores                     | ✅ unit + E2E    |
| 5   | Targets and tolerances       | ≥, ≤, = with ± tolerance; pass/fail on canvas, list and inspector                                                                        | ✅ unit + E2E    |
| 6   | Clearance between parts      | Exact for segments/polylines; circles/arcs within 0.01 mm; strokes simplified to a stated tolerance; overlap reported as overlap         | ✅ analytic unit |
| 7   | Image underlays              | PNG/JPEG/WebP import, stored as blobs in IndexedDB (ADR-007); opacity, rotation, lock, hide; calibrate from two points and a length      | ✅ E2E           |
| 8   | Sweep studies                | Slide (direction presets or angle) or rotate (picked centre); from/to/steps; stored as joint + driver + Study (ADR-003 addendum)         | ✅ unit + E2E    |
| 9   | Probe table, plot, step mode | Now/min/max per measurement; plot with gaps for invalid samples and target band; slider, ◀ ▶, tap the plot; minimum clearance + Go to it | ✅ E2E           |
| 10  | Calibration with parts       | Calibration scales owned geometry, part poses, reference points, joint limits, displacement drivers, uncalibrated underlays              | ✅ unit          |
| 11  | Save/reload preserves all    | Parts, measurements, targets, sweeps and images (blob) survive reload                                                                    | ✅ E2E           |
| 12  | 👤 G2: a real fit check      | Owner uses it on a real part                                                                                                             | Done, 2026-12-16 |
