# Releasing

How a version of Mechanical Sketchbook is cut and published (M8 task 8).

## What a release is

- **The site** (https://jackhale98.github.io/sketcher/) is deployed by CI from every push to `main`, release or not. People get a new build through the in-app update notice.
- **A release** is a tagged version, `vX.Y.Z`, with its notes from `CHANGELOG.md` on the GitHub Releases page, plus:
  - `sketcher-supernote-X.Y.Z.apk`, the Supernote app, version name `X.Y.Z`;
  - `sketcher-web-X.Y.Z.zip`, the built web app, to serve from the root of any site (it works offline once loaded).
- **Test builds** of the APK keep coming from `main` as before (the `supernote` pre-release, version name "test build N").

Versions follow Semantic Versioning: a schema version bump (ADR-007) or anything that changes what a saved sketch means is a major version.

## Version numbers

- One version for the whole repository: the five `package.json` files, the Cargo workspace and `Cargo.lock`. The app shows it in Settings → About.
- The APK's version code is the number of commits on `main`, for test builds and releases alike. It only goes up, so any later APK installs over an earlier one and keeps the sketches saved in the app. Every APK is signed with the same key (see below).

## Signing key

An APK installs over an earlier one only if both are signed with the same key; with another key the old app must be uninstalled, **which deletes the sketches in it**. Both APK workflows take the key from the repository secret `SPIKE_KEYSTORE`, and without that from the Actions cache. Both stop rather than make a new one.

The cache is not a safe place for it: GitHub removes an entry nobody used for 7 days, and a pull request's workflow can read it (the repository is public). So keep the key in the secret. To set it up, once, on a computer with a JDK:

1. On the Supernote, export every sketch worth keeping (Settings → Export → Project file).
2. `keytool -genkeypair -keystore sketcher.p12 -storetype PKCS12 -storepass spikepass -keypass spikepass -alias spike -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Sketcher"`
3. `base64 < sketcher.p12 | tr -d '\n'`, and save the output as the secret `SPIKE_KEYSTORE` (GitHub: Settings → Secrets and variables → Actions). Keep `sketcher.p12` somewhere safe and private: it is what matters, the password in `build.sh` is public.
4. Run the "Supernote APK" workflow, uninstall the app, install the new build, and open the exported files (they stay in EXPORT/Sketcher). Later builds install over it.

## Steps

1. As work lands, add a line under `## [Unreleased]` in `CHANGELOG.md`: what changed, for the person using the app.
2. Before a release, on the live build:
   - the owner's device checks still open (see the milestone task lists);
   - one Lighthouse run in Chrome DevTools (performance, best practices) to catch anything like an oversized download. Accessibility is already checked by axe-core in CI.
3. On a clean, up-to-date `main`: `pnpm release X.Y.Z --dry-run`, read the plan and the notes, then `pnpm release X.Y.Z`. It bumps every version, moves the Unreleased notes under `## [X.Y.Z] - date`, commits "Release vX.Y.Z" and tags `vX.Y.Z`. Nothing is pushed.
4. `git push origin main vX.Y.Z`. CI runs on the commit as usual; the Release workflow waits for it to pass (Chrome at three sizes, and WebKit and Firefox for offline, recovery and migration), then builds the APK and the web zip and publishes the release.
5. If CI fails, the release is not published: fix on `main`, then cut the next patch version (tags are never moved).

## Supported browsers

Checked on every CI run: Chrome and Chromium-based browsers (Edge, Android, the Supernote app's WebView) at phone, tablet and desktop sizes, everything; WebKit (Safari on iPhone, iPad and Mac) and Firefox, the tests tagged `@browsers`: offline start, a stroke drawn just before the page is left, recovery of a damaged sketch, a sketch from a newer version, and project files. Run those locally with `PW_BROWSERS=1 pnpm --filter @mechsketch/web exec playwright test --project=webkit --project=firefox` after `playwright install webkit firefox`.
