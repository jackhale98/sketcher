# Supernote app (ADR-010, option 2)

The Android app that is built and released for the Supernote. It began as a spike asking whether
the Supernote's own pen path is good enough for the sketchbook; it is, and the app moved here on
2026-12-22 (M7 task 6). The package id, the key's names and `SPIKE_KEYSTORE` keep "spike": changing
the id or the key would make a different app, without the sketches saved in this one.

## What it is

An Android app (plain Java, no libraries, no Gradle) that opens the deployed web app
(https://jackhale98.github.io/sketcher/) in a WebView, with a transparent layer on top for the
pen. With the **Pen** tool chosen, a pen stroke that starts on the drawing shows at once, and
when it ends it goes into the web app through the same input path as a browser stroke (same
commands, same undo, same saved ink). Everything else (fingers, toolbars, panels, other tools)
reaches the web app unchanged.

**Settings → Pen ink** (only shown inside this app) picks who shows the stroke while drawing:

| Mode                     | Who draws the wet ink                                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supernote pen (firmware) | The firmware's own pen overlay, as in Supernote's Notes app (`FirmwarePen.java`). Undocumented; if it fails, the wrapper draws instead and the status line says why |
| Wrapper draws            | This app's own view, without the browser's 34–70 ms                                                                                                                 |
| Browser draws            | The web app as on any browser: the baseline from the 2026-12-14 test                                                                                                |

The status line under it shows the mode, whether the firmware pen is on (or the error), and, for
"Wrapper draws", the input-to-frame time measured in the app (the E Ink refresh comes after).

## Research behind it (2026-12-15)

- Supernote's official plugin API (React Native, `sn-plugin-lib`) reads and writes NOTE/DOC
  elements and adds buttons; it exposes no pen or display control.
- Sideloaded apps can reach the firmware's pen-write overlay through `View.getPWInterFace()`:
  inkread (docs/EINK-LIMITS.md), AnimInk and MonoPaint use it. inkread: no app-side render path
  beats it, and per-update waveform and partial refresh are not available to sideloaded apps.
- Direct `/dev/ebc` region updates (fasteink, MIT) also work but depend on per-device buffer
  layouts and firmware-specific planes. Not tried here.

## Pen strokes while the page is busy

Whether a pen-down is on the drawing is asked of the page, and after a stroke in a large sketch
the page can be busy for a good part of a second. `Strokes.java` keeps every stroke drawn
meanwhile and hands them over in order; the quick copies stay on screen until the page shows
all of them. A stroke Android cancels is kept as far as it was drawn, as in the browser.

## Project files

Export writes into EXPORT/Sketcher (Supernote Cloud syncs it), and the sketch list opens
project files from EXPORT/Sketcher, Document and INBOX (`DeviceFiles.java`). An export replaces
only the same sketch's own earlier file; any other file of that name stays, and the new one is
numbered ("Arm (2).mechsketch.json"). The first export asks for storage access; the app targets
API 29 with legacy storage for those folders.

## When something goes wrong

A page that cannot load, or that Android stops for memory, is shown as a message with **Try
again**. Back closes what is open in the page (`apps/web/src/lib/back.ts`) before it leaves the
app. The page can be inspected over USB only in a build marked debuggable.

## Icon

`res/` holds the launcher icon: the PWA's icon (`apps/web/public/icons/icon.svg`) at each
density, and the maskable icon as an adaptive icon. Made with
`rsvg-convert -w N icon.svg` and `convert icon-maskable-512.png -resize N`; the build stops if
the app has no icon.

## Build

CI builds it (`.github/workflows/supernote.yml`) whenever this folder changes and
publishes the APK to the `supernote` pre-release (builds up to 11 are on the older `supernote-spike` one). Locally, with the Android SDK:
`ANDROID_HOME=… bash apps/supernote/build.sh` (build-tools 35 or later with a recent JDK).
The build first runs the tests of the plain Java parts (`test/`), and in CI it stops rather than
sign with a new key (docs/project/releasing.md, Signing key).

## Install on the Supernote

Supernote has no home-screen launcher, and opening a downloaded APK on the device may do
nothing. The dependable route is from a computer with Android platform tools (`adb`):

1. Supernote: Settings → Security & Privacy → turn on **Sideloading** (accept the notice).
2. Download
   https://github.com/jackhale98/sketcher/releases/download/supernote/sketcher-supernote.apk
   (always the newest build; the release notes also name the numbered file of the newest build,
   e.g. `sketcher-supernote-12.apk`, handy when a browser keeps an old copy) on the
   computer, connect the Supernote by USB, and run
   `adb install -r sketcher-supernote.apk` (`adb devices` should list the Supernote first).
3. Supernote: Settings → Apps → Supernote App Store → **Sketcher** → Open.
   After the first open it stays in the sidebar.
4. It needs Wi-Fi the first time; after that the web app is cached and works offline.

If the page does not load, the app says why on screen (and shows the device's WebView version).
If it crashed, the next start shows the crash.

## What to try

1. Choose the Pen tool and draw in each of the three modes. Which feels right?
2. In firmware mode: does the ink appear as fast as in Supernote's Notes? Does it disappear and
   reappear (or flash) when the stroke ends? Does pen ink ever land on toolbars or panels?
3. Tap buttons and toolbars with the pen, and pan/zoom with a finger: all should work as before.
4. Read out the status line in Settings → Pen ink.

## Known gaps

- The firmware overlay draws black at a fixed width; the stored stroke uses the app's ink style.
