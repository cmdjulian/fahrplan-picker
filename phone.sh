#!/usr/bin/env bash
# Build the Android app from the working copy, sign it with the release key and install it on the phone connected with adb.
# For development. Everyone else gets the app from the releases.
# Usage: KEYSTORE=key.p12 KEY_ALIAS=name KEYSTORE_PASSWORD=... ./phone.sh [adb serial]
set -euo pipefail
cd "$(dirname "$0")"
version="$(git describe --tags --abbrev=0 2>/dev/null || echo v0.0.1)"
./gradlew -q -p android assembleDebug -PappVersion="${version#v}"
scripts/sign-apk.sh android/app/build/outputs/apk/debug/app-debug.apk picker.apk
adb="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
s=(); [ -n "${1:-}" ] && s=(-s "$1")
"$adb" ${s[@]+"${s[@]}"} install -r picker.apk          # -r keeps the picks already on the phone
"$adb" ${s[@]+"${s[@]}"} reverse tcp:8040 tcp:8040  # lets the app reach the picker on this computer
"$adb" ${s[@]+"${s[@]}"} shell am start -n dev.cmdjulian.fahrplan/.MainActivity
