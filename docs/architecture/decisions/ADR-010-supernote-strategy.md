# ADR-010: Supernote strategy

**Status:** Accepted 2026-12-15 (owner): hybrid native wrapper (option 2) · **Date:** 2026-12-14

## Context

The owner uses a Supernote E Ink tablet. Supernote support is milestone M7, but early choices must keep it possible (§13).

## Already in place (rules from day one)

- app-core is DOM-free and enforced by tsconfig (no DOM lib) and `scripts/check-boundaries.mjs`.
- Step mode and "readouts on stroke end" are planned as first-class features (M1/M2).
- The ink test page (`/ink-test/`) is plain ES2015 with no build step, to run in older embedded browsers.

## Evidence (owner's Supernote, 2026-12-14, live build be3f4c3)

Ink test page (`/ink-test/`) and the solver check, run by the owner. Verdict on drawing: **"very slow and poor"**.

| Item                                                    | Result                                                                                                                                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser                                                 | Android 11 WebView, Chrome 109                                                                                                                                                                                                       |
| Stylus                                                  | Reported as `pen`; pressure 0.033–0.34 in a normal stroke; tilt reported                                                                                                                                                             |
| Event stream                                            | Continuous: 129 Hz, median interval 3 ms, max gap 46 ms; coalesced and predicted events available                                                                                                                                    |
| Input → next frame (browser only, before E Ink refresh) | median 34 ms, p95 70 ms                                                                                                                                                                                                              |
| Palm                                                    | No touch events while the pen was down; no cancels or lost captures                                                                                                                                                                  |
| Platform                                                | All green: WASM (reference types, bulk memory), module workers, service worker, IndexedDB, OffscreenCanvas, dialog, dvh; DPR 1.875, 749×999 CSS px; prefers-reduced-motion on                                                        |
| Solver (worker)                                         | Works, 360/360 converged. Single solve 0.85 ms (budget 0.5); four-bar 360-sample cycle 64 ms, gripper 207 ms (budget 50); drag mean 1.4 ms four-bar, 6.3 ms gripper (worst 17.6; budget 4). About 25× slower than the owner's iPhone |

Reading: input data is excellent and everything the app needs exists, so the web app _runs_ on the Supernote. Drawing is the problem: the browser adds ~34–70 ms before the e-paper update even starts, then the panel refreshes through the normal path, not the fast pen path Supernote's own notes app uses. Reports from Supernote users say the same of other third-party apps (pen latency unusable), which makes option 2 (an Android wrapper with its own ink surface) doubtful unless Supernote exposes that fast path.

New information: Supernote has an official plugin system (React Native, `sn-plugin-lib`; docs.supernote.com) whose API reads stroke elements from NOTE files (including lasso selections) and inserts elements back. That suggests an option the plan did not consider (option 4 below): draw in Supernote's own notes app with its native ink, and let a plugin bring the strokes into the sketchbook model. Not yet evaluated.

## Options

1. **PWA with an E Ink display profile** if latency is acceptable and the platform table is green.
2. **Hybrid Android wrapper**: the same web app in a WebView, with a native ink surface passing strokes into app-core. No reimplementation of commands, undo or schema in Kotlin.
3. Undocumented firmware APIs only with a documented fallback.
4. **(New, from the evidence)** Supernote plugin: sketch with Supernote's native ink; a plugin reads the strokes (page or lasso) through the official plugin API and hands them to app-core (DOM-free TypeScript suits a React Native plugin); results could be inserted back as geometry/text. Open questions: whether WASM runs in the plugin runtime (otherwise a native or JS solver build), plugin distribution, and round-tripping ids.

## Known risk

The WASM build uses reference types and bulk memory (Rust's default wasm32 features) and the app uses module workers. Older WebViews may lack these; the ink page reports both. Fallbacks if missing: build with those features disabled (`-C target-cpu=mvp` with build-std), and/or a classic-worker build.

## Decision

**Option 2, a hybrid Android wrapper** (owner, 2026-12-15). The same web app runs in a WebView. A native ink surface draws the pen stroke itself, on the device's fast pen path where the firmware allows it, and passes each finished stroke (x, y, t, pressure samples) into app-core as an ordinary stroke command. Commands, undo, the schema, the solver and the UI stay in the shared web code; nothing is rewritten in Kotlin.

Consequences:

- app-core stays DOM-free, and a stroke arriving from native ink must go through the same command path as a web stroke. That is already the case for strokes from the PWA.
- M7 starts with a spike: can a third-party app reach the Supernote's fast pen refresh? If not, the wrapper's own surface still avoids the browser's 34–70 ms. That spike decides whether option 4 (plugin) is needed as well.
- Project files stay interchangeable with the web build (plan M7 exit).
