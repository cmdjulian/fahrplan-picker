#!/usr/bin/env bash
# Makes the .deb and the AppImage from the app folder that "gradlew -p desktop createDistributable" builds.
# Usage: scripts/package-linux.sh <app folder> <version> <new folder>, on Linux. The files are for the processor it runs on.
set -euo pipefail
cd "$(dirname "$0")/.."
app="${1:?app folder}" version="${2:?version}" out="${3:?new folder}"
event="$(jq -r .id event.json)" name="$(jq -r .name event.json) Talk Picker"
case "$(uname -m)" in x86_64) arch=amd64 machine=x86_64 ;; aarch64) arch=arm64 machine=aarch64 ;; *) echo "No package for $(uname -m)." >&2; exit 2 ;; esac
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

desktop_file() { # command
  cat <<END
[Desktop Entry]
Type=Application
Name=$name
Comment=Plan your talks and workshops
Exec=$1 %u
Icon=talk-picker
Categories=Office;Calendar;
MimeType=x-scheme-handler/talkpicker;
StartupNotify=true
END
}

# The web view comes from the system, where it gets security updates.
deb="$work/deb"
mkdir -p "$deb/DEBIAN" "$deb/opt/talk-picker" "$deb/usr/bin" "$deb/usr/share/applications" "$deb/usr/share/icons/hicolor/256x256/apps"
cp -a "$app/." "$deb/opt/talk-picker/"
ln -s "/opt/talk-picker/bin/talk-picker" "$deb/usr/bin/talk-picker"
desktop_file /usr/bin/talk-picker > "$deb/usr/share/applications/talk-picker.desktop"
cp desktop/icon/icon.png "$deb/usr/share/icons/hicolor/256x256/apps/talk-picker.png"
cat > "$deb/DEBIAN/control" <<END
Package: talk-picker
Version: $version
Architecture: $arch
Maintainer: cmdjulian <cmdjulian@users.noreply.github.com>
Installed-Size: $(du -sk "$deb/opt" | cut -f 1)
Depends: libwebkit2gtk-4.1-0, libgtk-3-0t64 | libgtk-3-0, libgl1, xdg-utils
Recommends: gstreamer1.0-plugins-good, gstreamer1.0-libav
Section: utils
Priority: optional
Homepage: https://github.com/cmdjulian/fahrplan-picker
Description: Plan your talks for the Chaos Communication Congress
 Conflicts, suggestions, recordings and sync through your own Google Drive.
 Unofficial.
END
chmod -R u+rwX,go+rX,go-w "$deb"
dpkg-deb --root-owner-group -Zxz --build "$deb" "$out/$event-talk-picker-$version-linux-$arch.deb" > /dev/null

# An AppImage is a small program with the same folder behind it, compressed. It needs WebKitGTK on the computer too.
RUNTIME_VERSION=20251108
RUNTIME_SHA256_amd64=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
RUNTIME_SHA256_arm64=00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444
runtime="${APPIMAGE_RUNTIME:-}"
if [[ -z "$runtime" ]]; then
  runtime="$work/runtime"
  curl -fsSL --retry 5 -o "$runtime" "https://github.com/AppImage/type2-runtime/releases/download/$RUNTIME_VERSION/runtime-$machine"
  sum="RUNTIME_SHA256_$arch"
  echo "${!sum}  $runtime" | sha256sum --check --quiet
fi
dir="$work/AppDir"
mkdir -p "$dir/app"
cp -a "$app/." "$dir/app/"
desktop_file talk-picker > "$dir/talk-picker.desktop"
cp desktop/icon/icon.png "$dir/talk-picker.png"
cp desktop/icon/icon.png "$dir/.DirIcon"
cp desktop/linux/AppRun "$dir/AppRun"
chmod -R u+rwX,go+rX,go-w "$dir"
chmod 755 "$dir/AppRun"
mksquashfs "$dir" "$work/app.squashfs" -root-owned -noappend -comp zstd -quiet -no-progress
image="$out/$event-talk-picker-$version-linux-$arch.AppImage"
cat "$runtime" "$work/app.squashfs" > "$image"
chmod 755 "$image"
ls -l "$out"
