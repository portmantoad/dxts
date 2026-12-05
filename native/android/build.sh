#!/bin/bash
# Builds the Android pilot app (native/android/HomuncPilot) without Gradle: aapt2 for the resources and R, javac against
# the platform's android.jar, d8 to dex, zipalign and apksigner with a local debug key. Writes
# runs/native-build/android/HomuncPilot.apk. Needs the SDK's build-tools and a platform (sdkmanager).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
SDK=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home}
BT=$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)
JAR=$SDK/platforms/$(ls "$SDK/platforms" | sort -V | tail -1)/android.jar
app=$here/HomuncPilot
out=$repo/runs/native-build/android
rm -rf "$out/build"; mkdir -p "$out/build/gen" "$out/build/classes" "$out/build/dex"
"$BT/aapt2" compile --dir "$app/res" -o "$out/build/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest "$app/AndroidManifest.xml" -o "$out/build/unsigned.apk" --java "$out/build/gen" "$out/build/res.zip"
"$JAVA_HOME/bin/javac" -nowarn --release 17 -classpath "$JAR" -d "$out/build/classes" $(find "$app/src" "$out/build/gen" -name '*.java')
"$BT/d8" --lib "$JAR" --min-api 29 --output "$out/build/dex" $(find "$out/build/classes" -name '*.class')
(cd "$out/build/dex" && zip -qj "$out/build/unsigned.apk" classes.dex)
"$BT/zipalign" -f 4 "$out/build/unsigned.apk" "$out/build/aligned.apk"
[ -f "$out/debug.keystore" ] || "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$out/debug.keystore" -storepass android -keypass android \
  -alias pilot -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=homunculus pilot" >/dev/null 2>&1
"$BT/apksigner" sign --ks "$out/debug.keystore" --ks-pass pass:android --out "$out/HomuncPilot.apk" "$out/build/aligned.apk"
echo "$out/HomuncPilot.apk"
