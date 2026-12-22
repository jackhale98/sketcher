#!/usr/bin/env bash
# Builds the Supernote APK with the Android SDK's own tools (no Gradle, no libraries).
# Needs ANDROID_HOME (GitHub's Ubuntu runners have it) and a JDK. Output: build/sketcher-supernote.apk
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?set ANDROID_HOME}}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
JAR="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
# Version code: the number of commits, so every later build (test or release) installs over an
# earlier one. Version name: the release's version, or "test build N".
VERSION_CODE="${VERSION_CODE:-$(git rev-list --count HEAD 2>/dev/null || echo 1)}"
VERSION_NAME="${VERSION_NAME:-test build $VERSION_CODE}"
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/dex"

# The plain Java parts (strokes waiting for a busy page, file names) are tested first, on the JDK.
mkdir -p "$OUT/test"
javac -source 8 -target 8 -Xlint:-options -d "$OUT/test" \
  src/io/github/jackhale98/sketcher/{Strokes,FileNames}.java $(find test -name '*.java')
java -cp "$OUT/test" io.github.jackhale98.sketcher.WrapperTest

# API 29: shared folders (EXPORT, Document, INBOX) through legacy storage, see DeviceFiles.java.
# The launcher icon (res/: the PWA's icons at each density, made from apps/web/public/icons).
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -R "$OUT/res.zip" --auto-add-overlay \
  --min-sdk-version 29 --target-sdk-version 29 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" -o "$OUT/base.apk"
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$JAR" -d "$OUT/classes" $(find src -name '*.java')
# The launcher activity must be a class we compiled (a wrong name crashes before any code runs).
ACT="$("$BT/aapt2" dump badging "$OUT/base.apk" | sed -n "s/^launchable-activity: name='\([^']*\)'.*/\1/p")"
if [ -z "$ACT" ] || [ ! -f "$OUT/classes/${ACT//.//}.class" ]; then
  echo "launcher activity '$ACT' is not among the compiled classes" >&2
  exit 1
fi
echo "launcher activity: $ACT"
# And it must carry the icon (a missing one falls back to Android's default robot).
"$BT/aapt2" dump badging "$OUT/base.apk" | grep -q "^application: .*icon='res/mipmap" || {
  echo "the app has no launcher icon" >&2
  exit 1
}
"$BT/d8" --release --min-api 29 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

# Signing: one key for every build, so a new build installs over the last one and keeps the
# sketches saved in it. Taken from SPIKE_KEYSTORE (base64) if set, else from keystore/spike.p12
# (CI keeps that file in the repository's Actions cache), else made there once.
KS="$OUT/spike.keystore"
KEEP=keystore/spike.p12
if [ -n "${SPIKE_KEYSTORE:-}" ]; then
  printf '%s' "$SPIKE_KEYSTORE" | base64 -d > "$KS"
else
  if [ ! -s "$KEEP" ]; then
    # Never quietly in CI: an app signed with a new key does not install over the old one, and
    # uninstalling that deletes the sketches in it (docs/project/releasing.md).
    if [ -n "${CI:-}" ] && [ -z "${ALLOW_NEW_KEY:-}" ]; then
      echo "::error::the signing key is gone from the Actions cache; see docs/project/releasing.md, Signing key" >&2
      exit 1
    fi
    mkdir -p keystore
    keytool -genkeypair -keystore "$KEEP" -storetype PKCS12 -storepass spikepass -keypass spikepass \
      -alias spike -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Sketcher spike" >/dev/null 2>&1
    echo "made a new signing key: uninstall earlier builds before installing this one"
  fi
  cp "$KEEP" "$KS"
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:spikepass --ks-key-alias spike \
  --out "$OUT/sketcher-supernote.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/sketcher-supernote.apk"
echo "built $OUT/sketcher-supernote.apk"
