#!/usr/bin/env bash
# Builds the Supernote spike APK with the Android SDK's own tools (no Gradle, no libraries).
# Needs ANDROID_HOME (GitHub's Ubuntu runners have it) and a JDK. Output: build/sketcher-supernote-spike.apk
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?set ANDROID_HOME}}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
JAR="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
VERSION_CODE="${GITHUB_RUN_NUMBER:-1}"
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/dex"

"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml \
  --min-sdk-version 30 --target-sdk-version 30 \
  --version-code "$VERSION_CODE" --version-name "spike-$VERSION_CODE" -o "$OUT/base.apk"
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$JAR" -d "$OUT/classes" $(find src -name '*.java')
"$BT/d8" --release --min-api 30 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

# Signing: the key in SPIKE_KEYSTORE (base64, a GitHub secret) keeps updates installable over
# the last build. Without it a throwaway key is made, and the old build must be uninstalled first.
KS="$OUT/spike.keystore"
if [ -n "${SPIKE_KEYSTORE:-}" ]; then
  printf '%s' "$SPIKE_KEYSTORE" | base64 -d > "$KS"
else
  keytool -genkeypair -keystore "$KS" -storepass spikepass -keypass spikepass -alias spike \
    -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Sketcher spike" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:spikepass --ks-key-alias spike \
  --out "$OUT/sketcher-supernote-spike.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/sketcher-supernote-spike.apk"
echo "built $OUT/sketcher-supernote-spike.apk"
