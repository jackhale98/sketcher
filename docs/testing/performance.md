# Performance measurements

Budgets: [budgets.md](budgets.md). Measure on real hardware; sandbox numbers are indicative only.

## How to measure

- **Solver:** open the app → ⓘ → _Run benchmark_ → _Copy result_. 360 four-bar solves in the worker, warm-started.
- **Rendering:** open `/spikes/rendering/` → _Run both_ at 5000 → _Copy results_.
- **Cold offline start:** load once online, close the tab, enable airplane mode, open; time from tap to "Converged".
- Paste results below with device, browser and date.

## Results

### 2026-12-14 · CI sandbox (headless Chrome, software rendering, 2 vCPU) — indicative only

Solver (WASM in worker, release build + wasm-opt -O3):

| Metric                           | Result                                 | Budget     |
| -------------------------------- | -------------------------------------- | ---------- |
| Four-bar single solve, mean      | ≈ 0.047 ms (360 solves: 16.9 ms total) | < 0.5 ms ✓ |
| 360-sample cycle (sum of solves) | 16.9 ms                                | < 50 ms ✓  |
| Round trip, median               | 0.10 ms (timer resolution 0.1 ms)      | —          |
| Converged                        | 360 / 360                              | —          |
| WASM size                        | 278 KB (120 KB gzip)                   | —          |
| App JS (main)                    | 79 KB (30 KB gzip)                     | —          |

Rendering spike, 5,000 strokes, 240 frames pan + zoom:

| Renderer               | Setup  | Render median / p95 | Hit test / query |
| ---------------------- | ------ | ------------------- | ---------------- |
| Canvas 2D + grid index | 31 ms  | 0.9 / 4.0 ms        | 0.015 ms         |
| Konva                  | 122 ms | 39.3 / 51.0 ms      | 0.101 ms         |

(Frame rate is not meaningful here: software compositing dominates.)

### 2026-12-14 · M1 sketch engine · same sandbox — indicative only

| Metric                                                                 | Result                | Budget                                   |
| ---------------------------------------------------------------------- | --------------------- | ---------------------------------------- |
| 2,000 strokes all visible, zoom frame median / p95                     | 23 / 42 ms (≈ 43 fps) | 60 fps target, ≥ 30 fps at 5,000 strokes |
| Draw 2,000 strokes of 30 samples through the full input → command path | 0.36 ms per stroke    | —                                        |
| App JS                                                                 | 395 KB (104 KB gzip)  | —                                        |

### Devices (to be filled at Gates G0/G1)

| Device     | Browser | Solver mean | Cycle | Canvas 2D fps @5k | Konva fps @5k | Cold offline start |
| ---------- | ------- | ----------- | ----- | ----------------- | ------------- | ------------------ |
| Phone:     |         |             |       |                   |               |                    |
| Tablet:    |         |             |       |                   |               |                    |
| Desktop:   |         |             |       |                   |               |                    |
| Supernote: |         |             |       |                   |               |                    |

### 2026-12-14 · M2 measurements and sweeps · same sandbox (Node, 2 vCPU) — indicative only

| Measurement                                         | Result                      | Budget                      |
| --------------------------------------------------- | --------------------------- | --------------------------- |
| Clearance, two parts of 1,000 freehand samples each | 0.29 ms per evaluation      | Readout every frame (16 ms) |
| 200-step slide sweep of the same, with probes       | 18 ms (14 ms after an edit) | — (runs after each edit)    |
| App JS                                              | 464 KB (124 KB gzip)        | —                           |

Before caching part outlines and ordering the pair search: 1.9 ms and 187 ms. Device numbers still owed (G0).

### 2026-12-14 · M3 solver core · sandbox — indicative only

Native: `cargo test --release -p kinematics-core --test budgets -- --ignored --nocapture`. WASM: the app's `#solver-check` → About → Run benchmark (headless Chrome here; browsers round timers to 0.1 ms).

| Measurement                                                                | Native         | WASM (worker)      | Budget   |
| -------------------------------------------------------------------------- | -------------- | ------------------ | -------- |
| Four-bar single solve, warm start                                          | 0.020 ms       | 0.08 ms mean       | < 0.5 ms |
| 360-sample cycle with velocities + accelerations, four-bar                 | 1.3 ms         | 9.7 ms¹            | < 50 ms  |
| 360-sample cycle, worst fixture (9-body compound gripper)                  | 6.3 ms         | 10.3 ms            | < 50 ms  |
| Drag step, four-bar coupler (mean / worst)                                 | 0.03 / 0.10 ms | 0.07 / 1.0 ms²     | < 4 ms   |
| Drag step, gripper finger pushed toward unreachable targets (mean / worst) | 0.25 / 1.7 ms  | 0.35 / 1.0 ms²     | < 4 ms   |
| WASM size                                                                  | —              | 454 KB (178 KB gz) | —        |

¹ First call into the freshly loaded module includes warm-up. ² Timer resolution 0.1 ms; single-frame maxima are rounded.

How it got there: the first M3 sampler did about nine SVDs per step (138 ms native for the gripper). One factorisation per accepted pose shared by predictor, corrector (chord iterations), branch monitor and rate outputs, LU instead of SVD for square full-rank Jacobians, and a LAPACK-style condition estimate instead of singular values brought it to 6.3 ms. Drag: chord-only correction, factorisation reuse across a frame, a stationarity stop and a per-frame cap took the gripper's worst frame from 14.9 ms to 1.7 ms. Device numbers still owed (G0).

### 2026-12-14 · M3 on the owner's iPhone · build 4e6c555 — first device numbers

Safari on iOS (UA: iPhone OS 18_7, Version/26.6.1), the live GitHub Pages build, `#solver-check` → Run benchmark. Safari rounds timers to 1 ms, so per-call medians and maxima read 0 or 1; means over many calls are the reliable figures.

| Measurement                                                  | iPhone (WASM worker) | Budget   |
| ------------------------------------------------------------ | -------------------- | -------- |
| Four-bar single solve, mean                                  | 0.128 ms             | < 0.5 ms |
| 360-sample cycle with velocities + accelerations, four-bar   | 5.0 ms               | < 50 ms  |
| 360-sample cycle, compound gripper (worst fixture)           | 8.0 ms               | < 50 ms  |
| Drag step, four-bar (mean / worst)                           | 0.065 / ≤ 1 ms       | < 4 ms   |
| Drag step, gripper toward unreachable targets (mean / worst) | 0.255 / ≤ 1 ms       | < 4 ms   |
| 360 separate single solves, summed (M0 check; not a budget)  | 46 ms                | —        |

All solver budgets met on a real phone with ≥ 6× headroom. Still owed: tablet, Supernote, and the drawing budgets (5,000-stroke pan/zoom, cold start).

### 2026-12-14 · M3 on the owner's Supernote · build be3f4c3

Android 11 WebView (Chrome 109). Works; not within the phone budgets (which target a mid-range phone, not an e-ink tablet). Details and drawing latency in ADR-010.

| Measurement                                | Supernote               | Budget   |
| ------------------------------------------ | ----------------------- | -------- |
| Four-bar single solve, mean                | 0.85 ms                 | < 0.5 ms |
| 360-sample cycle, four-bar / gripper       | 64 / 207 ms             | < 50 ms  |
| Drag step mean (worst), four-bar / gripper | 1.4 (5) / 6.3 (17.6) ms | < 4 ms   |

### 2026-12-16 · M8 regression suite · CI sandbox (headless Chrome, software rendering) — indicative only

Checked on every CI run (`apps/web/e2e/perf.spec.ts`, and the benchmark in `e2e/app.spec.ts`); the test fails if a budget is missed on this machine. Drawing times are the app's own `sketch:scene` / `sketch:overlay` performance measures (visible in DevTools); start-up is its `sketcher:ready` mark.

| Metric                                                       | Result (desktop / tablet / phone sizes)             | Budget (§14.4)                     |
| ------------------------------------------------------------ | --------------------------------------------------- | ---------------------------------- |
| Pan and zoom, 5,000 strokes all on screen: redraw            | median 6.2 / 6.5 / 6.9 ms, p95 9.8 / 11.1 / 11.0 ms | 60 fps (16.7 ms); never < 30 fps   |
| Live ink while drawing over 5,000 strokes: overlay per frame | median 0.1 ms, worst 1.4 ms                         | no added frames (< 8.3 ms checked) |
| Stroke landing over 5,000 strokes: full redraw               | 9.2–9.9 ms                                          | < 33 ms                            |
| Cold offline start, 5,000-stroke sketch open                 | ready 215 ms, sketch drawn 353 ms                   | < 2 s                              |
| Four-bar single solve (WASM worker), mean                    | 0.10 ms                                             | < 0.5 ms                           |
| 360-sample cycle with rates (four-bar / compound gripper)    | 13.9 / 15.3 ms                                      | < 50 ms                            |
| Drag step, mean / worst (four-bar; gripper)                  | 0.10 / 2.7 ms; 0.42 / 1.3 ms                        | < 4 ms                             |

Still to measure on a mid-range phone and the Supernote: pan and zoom at 5,000 strokes (import the dense sketch from the test, or run `/spikes/rendering/`). The iPhone met the solver budgets (M3).
