# M8 — Release hardening: tasks

Plan §15 M8. Deliverables: onboarding and sample projects, docs and shortcuts, migration coverage, accessibility and responsive polish, performance regression suite, license and dependency inventory, release automation. Exit: CI green; offline, recovery and migration tests pass on supported browsers; known limitations documented. Started 2026-12-16 at the owner's request, with M7 open only for the owner's device check of project files and Gate G4.

| #   | Task                                                                                                          | Status                      |
| --- | ------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Sample projects: hand-drawn mechanisms that open as sketches of their own, offline                            | Done                        |
| 2   | Onboarding: a first-run welcome (draw, make parts, join, move) with the samples one tap away                  | Done                        |
| 3   | Help and shortcuts: tools, gestures and keys in the app                                                       | Done                        |
| 4   | Migration coverage: schema versioning from the first release on; old files keep opening                       | Done                        |
| 5   | Accessibility and responsive polish: keyboard-only use, screen readers, odd sizes                             | Done                        |
| 6   | Performance regression suite: render and solve budgets in CI, dense sketches                                  | Done (CI); 👤 device run    |
| 7   | License and dependency inventory: AGPL-3.0-or-later (owner, 2026-12-16; ADR-012); register in dependencies.md | Done                        |
| 8   | Release automation: versions, changelog, tagged releases of the web app and the APK                           | Done                        |
| 9   | Known limitations documented; offline, recovery and migration tests on supported browsers; M8 report          | Done (report: m8-report.md) |

## Samples and the welcome (tasks 1–2)

- **Samples:** the eleven landing-page mechanisms, drawn by hand in the app by `e2e/landing-shots.spec.ts`; `SAMPLES=1` saves each finished sketch to `apps/web/public/samples/` (about 240 KB in all, precached for offline use). The catalog and one-line descriptions are `src/lib/samples.ts`. The sketch list has a Samples section with thumbnails; a sample opens as a fresh sketch under its own title, its motion open, fitted beside or above the motion panel. An end-to-end test opens, solves and steps every sample.
- **Welcome:** on a new install (nothing saved, not seen before) a sheet shows the four steps (draw, make parts, join, make it move), a note on setting the scale, three samples and "All 11 samples". It is shown once (`prefs.welcomed`), never under browser automation (every end-to-end test would meet it), and again from Settings → About → Welcome and tips (the `#welcome` address).
- Imported project files now fit the view on opening: a file from elsewhere may have been drawn anywhere on its sheet.

## Help (task 3)

Settings → About → Help and shortcuts, the ? key, `#help`, or the link at the foot of the welcome. It lists every tool with its key, the touch and pen gestures, and the mouse and keyboard shortcuts (⌘ on Apple devices, Ctrl elsewhere). An end-to-end test presses each listed tool key and checks it picks that tool, so the help cannot drift from the keys.

## Migrations (task 4)

ADR-007's policy, now in code: one load path (`loadDocument`: migrate, then validate) for project files and stored sketches; frozen version 1 files and a schema lock in the schema package's tests; sketches that cannot be opened are kept and can be saved as files from the sketch list; a sketch saved by a newer version of the app says so instead of "could not be read". No format change: version 1 stays, with no migrations yet.

## Accessibility and odd sizes (task 5)

- `e2e/a11y.spec.ts` checks every main screen (empty sketch, settings, sketch list, a sample with its motion open, the joint picker, welcome, help, E Ink mode) with an in-page audit (`e2e/a11y-audit.ts`: names, contrast, targets of 24 px or more per WCAG 2.2 AA, nothing wider than the screen) and with axe-core's WCAG 2.2 A/AA rules (`@axe-core/playwright`, test-only, owner approved).
- Odd sizes (320×568, 568×320, 844×390, 1920×1080): nothing off the screen, every tool slot 44 px or more and on screen. Fixed: the header pushed a 320 px page 27 px wide (the title now truncates); a phone on its side cut the rail off (short screens get a two-column rail).
- Keyboard: every tool reachable with a visible focus ring; the Select, Shapes and More menus open with the arrow keys (and Enter, Space, Shift+F10), move with the arrows, Home and End, and close to their button with Escape.
- Fixed: buttons whose spoken name did not contain their visible text (WCAG 2.5.3): sketch and sample cards, the sketch title. The motion panel's grip and slider were under 24 px. On wide screens the tool card sat under the motion panel; it now sits beside it.
- The drawing area tells screen readers what is drawn ("Sketch: 3 parts, 4 joints, 12 strokes. Tool: pen.").

## Performance (task 6)

Every CI run now fails if a §14.4 budget is missed on the CI machine: pan and zoom with 5,000 strokes on screen (median within a 60 fps frame, p95 within 30 fps), the live ink while drawing over them (under half a frame), the redraw when a stroke lands, a cold offline start with that sketch open (under 2 s to the sketch on screen), and the solver (single solve, 360-sample cycles, drag steps). The app records its redraws as standard performance measures (`sketch:scene`, `sketch:overlay`) and start-up as a mark (`sketcher:ready`). Figures: docs/testing/performance.md. The budgets are for a mid-range phone, so a device run is still owed.
