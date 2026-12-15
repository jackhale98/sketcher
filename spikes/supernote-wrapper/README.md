# Supernote wrapper spike (ADR-010, option 2)

Throwaway. Answers one question: **with the Supernote's own pen path, is drawing in the
sketchbook good enough on the device?** Never imported by app code.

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

## Build

CI builds it (`.github/workflows/supernote-spike.yml`) whenever this folder changes and
publishes the APK to the `supernote-spike` pre-release. Locally, with the Android SDK:
`ANDROID_HOME=… bash spikes/supernote-wrapper/build.sh`.

## Install on the Supernote

1. Settings → Security & Privacy → turn on **Sideloading**.
2. In the Supernote's browser, open
   https://github.com/jackhale98/sketcher/releases/download/supernote-spike/sketcher-supernote-spike.apk
   (or copy the APK to the Supernote's `EXPORT` folder over USB and open it in the file manager).
3. Open **Sketcher (Supernote spike)**. It needs Wi-Fi the first time; after that the web app is
   cached and works offline.

Signing: every build uses one key, kept in the repository's Actions cache, so a new build
installs over the last one and keeps your sketches. GitHub drops a cache entry unused for 7
days; if that happens the next build makes a new key and its log says so: then uninstall the
old build first (which deletes the sketches saved in it). A `SPIKE_KEYSTORE` secret (base64
PKCS12, passwords `spikepass`, alias `spike`) overrides the cache if one is ever added.

## What to try

1. Choose the Pen tool and draw in each of the three modes. Which feels right?
2. In firmware mode: does the ink appear as fast as in Supernote's Notes? Does it disappear and
   reappear (or flash) when the stroke ends? Does pen ink ever land on toolbars or panels?
3. Tap buttons and toolbars with the pen, and pan/zoom with a finger: all should work as before.
4. Read out the status line in Settings → Pen ink.

## Known gaps (spike)

- Exports and project file downloads do not save (WebView does not handle `blob:` downloads).
- The firmware overlay draws black at a fixed width; the stored stroke uses the app's ink style.
