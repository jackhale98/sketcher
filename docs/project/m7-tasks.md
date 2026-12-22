# M7 — Supernote: tasks

Plan §15 M7, §13, ADR-010 (option 2: hybrid Android wrapper). Deliverables: the wrapper with a native ink path, the E Ink display profile, install/update instructions. Exit: real-device drawing, measuring and step mode meet the owner's criteria; projects are interchangeable with the web build. Gate G4: the owner uses it in their daily workflow.

| #   | Task                                                                                                                                                                                                                   | Status                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | Wrapper spike: WebView, firmware pen path, strokes into the input router (now `apps/supernote`, builds 1–10)                                                                                                           | Done (pen works, build 10)                                                                    |
| 2   | Palm rejection while the pen is down (browser pen and wrapper pen)                                                                                                                                                     | Done                                                                                          |
| 3   | E Ink display profile (§13.4): black on white, outlines for shadows, no animation, step-only motion, readouts on stroke end, 10 Hz redraws, clean-screen flash; automatic in the wrapper and on `update: slow` screens | Done                                                                                          |
| 4   | Owner device check of the E Ink profile: legibility, ghosting, whether the automatic clean is welcome                                                                                                                  | Done (owner, 2026-12-16: looks good)                                                          |
| 5   | Offline on the device: service worker cache inside the wrapper's WebView                                                                                                                                               | Done (owner, 2026-12-16: works offline)                                                       |
| 6   | Wrapper out of /spikes: production build, signing, update path; install/update instructions                                                                                                                            | Done 2026-12-22 (`apps/supernote`); open: the signing key into a secret (owner, releasing.md) |
| 7   | Projects interchangeable with the web build: export and import of project files inside the wrapper (WebView downloads and file picker). Pictures not needed on the Supernote (owner)                                   |                                                                                               |
| 8   | E2E at three sizes; M7 report; Gate G4                                                                                                                                                                                 |                                                                                               |

## E Ink profile notes

- Greys: a slow panel shows them poorly, and its fast two-level mode not at all, so the profile draws black on white only. What is faint on a normal screen is drawn at full black in another form: study ghosts and parked layers as hollow ink and dotted geometry, traces and the path highlight dotted, suggestion halos as bold or dotted traces of the ink they rest on, the grid as dots at major crossings. Selection is shown by weight. Disabled buttons keep one light grey so they stay readable.
- Floating cards keep their edges through a box-shadow with no blur (a crisp outline), so every card, chip and sheet gets a border without per-component changes. Dialogs have no scrim.
- Redraws of the drawing are at least 100 ms apart (`EINK_FRAME_MS`); the last state is always drawn.
- Clean screen: the whole page flashes black, then white (160 ms each), as readers do on a page turn. The firmware does not let sideloaded apps pick a refresh waveform (apps/supernote/README.md), so this is done from the page. It runs from the header button, from Settings, and (on by default) when another sketch opens or a full sheet closes.
- Detection: the wrapper's bridge, or `@media (update: slow)`. The Supernote's browser also reports `prefers-reduced-motion` (ADR-010 evidence), which the app already honours.

## Logo

The owner chose option D of the logo mockups (2026-12-16): the four-bar on its ground line, heavier, with open pins, no hatching and no red, so it is the same in black and white on the Supernote. `apps/web/public/icons/icon.svg` is the source; the PNGs, the maskable icon (mark at 80 %, full-bleed paper) and the APK's launcher icons are rendered from it with `rsvg-convert`.

## Project files in the Supernote app (task 7)

Owner, 2026-12-16: files move through Supernote Cloud, and only on Export. A bare WebView ignores downloads and the Supernote has no system file browser, so the wrapper offers the web app three calls (`saveFile`, `listFiles`, `readFile`; `apps/web/src/lib/native-files.ts`, `DeviceFiles.java`):

- Export (project file, SVG, PDF) writes into **EXPORT/Sketcher**, which Supernote Cloud syncs; Settings says where it went.
- "Open a project file…" lists `*.json` files from EXPORT/Sketcher, Document/Sketcher, Document, INBOX, EXPORT and Download, newest first, and opens the one tapped (a copy when that sketch is already here). Failures show in the list.
- Shared folders need the storage permission (asked the first time) and legacy storage, so the APK now targets API 29.

Since the 2026-12-22 audit an export replaces only the same sketch's own file (`saveFileFor`); another file of that name stays and the new one is numbered.

The spike's diagnostic lines (pen status, page input) are gone from Settings (owner).

## Audit fixes (2026-12-22)

Owner: "Do the fixes". Checked in Chromium with a stand-in wrapper and on the JDK (`apps/supernote/test`); still to be tried on the device:

- Quick strokes while the page is busy all arrive (`Strokes.java`); a stroke Android cancels is kept.
- The quick ink stays until the drawing shows the stroke, with no gap between them.
- A finger pans again as soon as the pen has left a toolbar (it was ignored for up to 8 s).
- Clean screen covers an open sheet too.
- Back closes what is open first; a failed load and a stopped page offer Try again; storage access refused for good opens the app's settings.
- USB inspection is off; the build stops in CI rather than sign with a new key (docs/project/releasing.md).
