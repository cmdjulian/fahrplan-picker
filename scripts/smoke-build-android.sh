#!/usr/bin/env bash
# Builds two APKs for smoke-android.sh: this source as new.apk, and an earlier release as old.apk.
# Usage: scripts/smoke-build-android.sh out-folder [old-tag]
#
# Both are signed with a key that is made here and deleted again, because Android only installs an update from the same
# signer. new.apk gets a very high version, so it always counts as newer. The old tag has to be in the clone.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:?Usage: $0 out-folder [old-tag]}"
tag="${2:-v1.4.1}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
tools="$sdk/build-tools/$(ls "$sdk/build-tools" | sort -V | tail -1)"
keytool="${JAVA_HOME:+$JAVA_HOME/bin/}keytool"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"

cleanup() {
  git -C "$here" worktree remove --force "$work/old" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

build() { # source, version, result
  "$1/gradlew" -p "$1/android" --console=plain --quiet assembleRelease -PappVersion="$2"
  "$tools/zipalign" -P 16 -f 4 "$1/android/app/build/outputs/apk/release/app-release-unsigned.apk" "$work/aligned.apk"
  "$tools/apksigner" sign --ks "$work/key.p12" --ks-type PKCS12 --ks-key-alias smoke --ks-pass pass:throwaway --v4-signing-enabled false --out "$3" "$work/aligned.apk"
  "$tools/apksigner" verify "$3"
  echo "Built $3, version $2"
}

"$keytool" -genkeypair -keystore "$work/key.p12" -storetype PKCS12 -storepass throwaway -alias smoke \
  -keyalg RSA -keysize 2048 -validity 2 -dname "CN=Smoke test" 2>/dev/null
git -C "$here" worktree add --quiet --detach "$work/old" "$tag"
build "$work/old" "${tag#v}" "$out/old.apk"
build "$here" 999.0.0 "$out/new.apk"
