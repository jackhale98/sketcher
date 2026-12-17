# M8 report — Release hardening

**Status:** tasks 1–9 done (docs/project/m8-tasks.md). Ready for a first release once the owner chooses the version and when; a device run of the rendering budget is still owed. M7 stays open for the owner's check of project files on the Supernote and Gate G4.

## Exit criteria and evidence

| Criterion (plan §15 M8)                                          | Evidence                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI green                                                         | Every push: Rust (fmt, clippy, tests), web (contracts, format, typecheck, unit tests, build, 340 E2E tests at phone, tablet and desktop sizes, including accessibility and performance), and the browsers job. A release waits for all of it on its commit.                                                                              |
| Offline, recovery and migration tests pass on supported browsers | Tests tagged `@browsers` (offline start, offline sample, offline reopen, recovery of a damaged sketch, a sketch from a newer version, project file round trip) run on Chrome at three sizes and on WebKit (iPhone) and Firefox in CI's browsers job. Migrations: `loadDocument` on every path, frozen v1 files, a schema lock (ADR-007). |
| Known limitations documented                                     | docs/product/known-limitations.md, linked from the README and from Help in the app.                                                                                                                                                                                                                                                      |

## Deliverables

| Deliverable                         | Where                                                                                                                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding and sample projects      | Eleven hand-drawn samples (`public/samples/`, made by `e2e/landing-shots.spec.ts` with `SAMPLES=1`), a Samples section in the sketch list, a first-run welcome (`WelcomeSheet.svelte`). Each sample opens, solves and steps in a test. |
| Docs and shortcuts                  | Help and shortcuts in the app (Settings, `?`, `#help`); a test presses every listed tool key. CHANGELOG.md, docs/project/releasing.md, docs/product/known-limitations.md.                                                              |
| Migration coverage                  | `migrateDocument` and `loadDocument` in `@mechsketch/schema`; frozen v1 fixtures and `schema-lock.json`; kept copies of unreadable sketches can be saved from the sketch list.                                                         |
| Accessibility and responsive polish | `e2e/a11y.spec.ts`: an in-page audit and axe-core (WCAG 2.2 A/AA) on every main screen in normal and E Ink mode; odd sizes; keyboard paths with visible focus; names that match visible text; a spoken summary of the drawing.         |
| Performance regression suite        | `e2e/perf.spec.ts` and the solver benchmark test: the §14.4 budgets on every CI run (5,000-stroke pan and zoom, live ink, stroke landing, cold offline start, solver). Figures in docs/testing/performance.md.                         |
| License and dependency inventory    | AGPL-3.0-or-later (ADR-012 accepted by the owner); `LICENSE`; docs/architecture/dependencies.md with every dependency and its license (axe-core added, test-only, owner approved).                                                     |
| Release automation                  | `pnpm release X.Y.Z`; `.github/workflows/release.yml` publishes the release with the APK and a self-hostable web build after CI passes; APK version codes from the commit count so every build installs over the last.                 |

## Also in M8

- Update notice: a card at the top with full-size buttons, tested with a real new build.
- Sheets no longer close themselves when reopened at once; opened files and samples are saved straight away.
- Supernote app: project files in EXPORT/Sketcher (Supernote Cloud), the app named Sketcher, the new logo (option D), E Ink mode.

## For the owner

1. **The first release:** the version (1.0.0, or 0.9.0 while M7's Gate G4 is open) and when. Then `pnpm release <version>` and push, or ask the agent to.
2. **Device runs:** pan and zoom with 5,000 strokes on a mid-range phone and the Supernote; project files on the Supernote (build 14 or later).
3. Still open from earlier milestones: M5 and M6 review; ADR-013 (stop at the end of an open path?); tablet budgets; Gate G4.
