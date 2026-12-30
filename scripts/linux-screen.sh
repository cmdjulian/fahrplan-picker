#!/usr/bin/env bash
# Runs a command on a Wayland desktop that nobody sees, for tests. Needs sway and dbus-run-session.
# Usage: scripts/linux-screen.sh command [arguments]
set -euo pipefail
run="$(mktemp -d)"
chmod 700 "$run"
export XDG_RUNTIME_DIR="$run" WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1
unset DISPLAY WAYLAND_DISPLAY
printf 'output HEADLESS-1 resolution 1280x900\nxwayland disable\n' > "$run/config"
sway -c "$run/config" --unsupported-gpu > "$run/sway.log" 2>&1 &
sway=$!
cleanup() {
  kill "$sway" 2>/dev/null || true
  wait "$sway" 2>/dev/null || true
  # The desktop may still have its document folder mounted here. What stays behind says nothing about the test.
  fusermount3 -uz "$run/doc" 2>/dev/null || fusermount -uz "$run/doc" 2>/dev/null || true
  rm -rf "$run" 2>/dev/null || true
}
trap cleanup EXIT
for _ in $(seq 50); do
  socket="$(find "$run" -maxdepth 1 -name 'wayland-?' | head -n 1)"
  [[ -z "$socket" ]] || break
  sleep 0.2
done
[[ -n "$socket" ]] || { cat "$run/sway.log" >&2; exit 1; }
WAYLAND_DISPLAY="$(basename "$socket")" dbus-run-session -- "$@"
