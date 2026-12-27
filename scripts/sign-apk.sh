#!/usr/bin/env bash
# Sign an APK with the release key.
# Usage: KEYSTORE=key.p12 KEY_ALIAS=name KEYSTORE_PASSWORD=... scripts/sign-apk.sh in.apk out.apk
#
# The first installs were signed with a debug key. signing/lineage.bin proves that the release key replaces it, so those
# installs can still be updated. It holds no secret. Every release has to be signed with it.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
tools="$sdk/build-tools/$(ls "$sdk/build-tools" | sort -V | tail -1)"
aligned="$(mktemp -d)/aligned.apk"; trap 'rm -rf "$(dirname "$aligned")"' EXIT
"$tools/zipalign" -P 16 -f 4 "$1" "$aligned"
"$tools/apksigner" sign --ks "$KEYSTORE" --ks-type PKCS12 --ks-key-alias "$KEY_ALIAS" --ks-pass env:KEYSTORE_PASSWORD \
  --lineage "$here/signing/lineage.bin" --rotation-min-sdk-version 28 --min-sdk-version 29 \
  --v1-signing-enabled false --v2-signing-enabled false --out "$2" "$aligned"
"$tools/apksigner" verify --min-sdk-version 29 "$2"
