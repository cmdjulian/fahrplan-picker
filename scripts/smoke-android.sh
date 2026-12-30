#!/usr/bin/env bash
# Checks on a running emulator that the finished Android app starts and shows its talks.
# With an older APK it also checks that an update keeps the picks.
# Usage: ANDROID_SERIAL=emulator-5554 scripts/smoke-android.sh new.apk [old.apk]
#
# Both APKs need the same signer, smoke-build-android.sh makes such a pair. Needs Android 11 or later and python3.
# Screenshots and logs go to SMOKE_OUT, or to a new temporary folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app=dev.cmdjulian.fahrplan
usage="Usage: ANDROID_SERIAL=emulator-5554 $0 new.apk [old.apk]"
new="${1:?$usage}"
old="${2:-}"
serial="${ANDROID_SERIAL:-}"
# Never a real phone: this installs and uninstalls the app.
[[ "$serial" =~ ^emulator-[0-9]+$ ]] || { echo "ANDROID_SERIAL has to name an emulator, for example emulator-5554." >&2; exit 2; }
for apk in "$new" ${old:+"$old"}; do [[ -f "$apk" ]] || { echo "There is no file $apk." >&2; exit 2; }; done
adb="$(command -v adb || echo "${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb")"
out="${SMOKE_OUT:-$(mktemp -d)}"
mkdir -p "$out"
work="$(mktemp -d)"
installed=false
airplane=
dialogs=
since=

device() { "$adb" -s "$serial" "$@" < /dev/null; }
# The connection to an emulator can break for a moment, mostly soon after it has started.
read_log() { # file
  for _ in 1 2 3; do
    device wait-for-device
    if device logcat -d -T "$since" > "$1"; then return; fi
    sleep 2
  done
  fail "The log cannot be read."
}
say() { echo "[android] $*"; }
fail() { echo "[android] FAILED: $*" >&2; exit 1; }

finish() {
  status=$?
  trap - EXIT
  set +e
  ((status < 3)) || echo "[android] FAILED: a command ended with $status, see above." >&2
  [[ -z "$since" ]] || device logcat -d -T "$since" > "$out/logcat.txt"
  if [[ $status != 0 && "$installed" = true ]]; then
    device exec-out screencap -p > "$out/failed.png"
    echo "The screen at the end:" >&2
    python3 "$here/smoke-screen.py" texts < "$work/screen.xml" 2>&1 | head -40 | sed 's/^/  /' >&2
  fi
  [[ "$installed" = false ]] || device uninstall "$app" > /dev/null
  [[ "$airplane" != 0 ]] || device shell cmd connectivity airplane-mode disable
  case "$dialogs" in
    '') ;;
    null) device shell settings delete global hide_error_dialogs > /dev/null ;;
    *) device shell settings put global hide_error_dialogs "$dialogs" ;;
  esac
  rm -rf "$work"
  echo "[android] Screenshots and log: $out"
  exit $status
}
trap finish EXIT

# The page's texts are in the accessibility tree. The WebView only builds it after the first request.
# uiautomator can hang, so it gets 30 seconds. macOS has no timeout command, but perl.
read_screen() { perl -e 'alarm 30; exec @ARGV' "$adb" -s "$serial" exec-out uiautomator dump /dev/tty < /dev/null > "$work/screen.xml" 2>/dev/null || true; }
screen() { python3 "$here/smoke-screen.py" "$@" < "$work/screen.xml" 2>/dev/null; }

wait_for() { # what is expected, then the arguments of smoke-screen.py
  local what="$1" end=$((SECONDS + 90))
  shift
  while ((SECONDS < end)); do
    read_screen
    # The first start shows a tour above everything else. The back button ends it.
    if screen has 'Skip the tour' > /dev/null; then
      device shell input keyevent KEYCODE_BACK
      sleep 1
      continue
    fi
    if screen "$@" > "$work/found"; then return; fi
    sleep 1
  done
  problems
  fail "$what did not appear within 90 seconds."
}

start() { # view
  device shell am force-stop "$app"
  device shell am start -W -n "$app/.MainActivity" --es view "$1" > "$work/start"
  grep -q '^Status: ok' "$work/start" || { cat "$work/start" >&2; fail "The app does not start."; }
  pid="$(device shell pidof "$app" || true)"
  [[ -n "$pid" ]] || { problems; fail "The app is gone right after its start."; }
}

# Crashes and page errors since the test began, and whether the app is still the same process.
problems() {
  read_log "$work/log"
  if grep -E "Process: $app|>>> $app|ANR in $app|Process $app .*has died: fg" "$work/log" >&2; then
    device logcat -d -b crash -T "$since" | tail -40 >&2
    fail "The app crashed or hangs."
  fi
  if grep -E 'chromium.*CONSOLE.*(Uncaught|Error)' "$work/log" >&2; then fail "The page reports an error."; fi
  [[ "$(device shell pidof "$app" || true)" = "$pid" ]] || fail "The app is no longer running."
}

version() { device shell dumpsys package "$app" | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -1; }

install() { # APK, further options
  local apk="$1"
  shift
  device install "$@" "$apk" > "$work/install" 2>&1 || { cat "$work/install" >&2; fail "$apk cannot be installed."; }
}

# Shows "Pick talks" and compares it with the schedule inside the APK. Leaves the title of the first talk in $title.
see_talks() { # APK, name of the screenshot
  unzip -p "$1" assets/schedule.json > "$work/schedule.json"
  start pick
  wait_for "A talk from the schedule" talk "$work/schedule.json"
  title="$(sed -n 1p "$work/found")"
  device exec-out screencap -p > "$out/$2.png"
  problems
}

pick() {
  local spot before='' tries=0
  while ((tries++ < 20)); do
    read_screen
    screen talk "$work/schedule.json" > "$work/found" || continue
    [[ "$(sed -n 1p "$work/found")" = "$title" ]] || fail "The first talk changed while it was being picked."
    spot="$(sed -n 2p "$work/found")"
    if [[ "$spot" = scroll ]]; then
      device shell input swipe $((width / 2)) $((height * 6 / 10)) $((width / 2)) $((height * 4 / 10)) 500
    elif [[ "$spot" = "$before" ]]; then
      # shellcheck disable=SC2086 # x and y
      device shell input tap $spot
      sleep 2
      return
    fi
    before="$spot"
  done
  fail "The button \"I'll go\" cannot be reached."
}

see_plan() { # name of the screenshot
  start plan
  wait_for "A plan that is not empty" has 'My plan'
  screen has "$title" || fail "\"$title\" is not in the plan."
  device exec-out screencap -p > "$out/$1.png"
  problems
}

[[ "$("$adb" devices)" == *"$serial"$'\t'device* ]] || fail "$serial is not running."
# Ready means that it has answered for ten seconds in a row.
ready=0
for _ in $(seq 60); do
  if [[ "$(device shell getprop sys.boot_completed || true)" = 1 ]]; then ((ready += 1)); else ready=0; fi
  ((ready < 6)) || break
  sleep 2
done
((ready >= 6)) || fail "$serial has not finished starting."
if device shell pm path "$app" | grep -q .; then
  fail "The app is already on $serial. This test needs an empty app and does not delete existing picks. Uninstall it first."
fi
since="$(device shell "date '+%m-%d %H:%M:%S.000'")"
read -r width height <<< "$(device shell wm size | tail -1 | sed 's/.*: //; s/x/ /')"
# Offline, so that the talks come from the APK and no news about the schedule covers them.
airplane="$(device shell settings get global airplane_mode_on)"
device shell cmd connectivity airplane-mode enable
# Slow emulators complain about other apps. Problems of this app are found in the log.
dialogs="$(device shell settings get global hide_error_dialogs)"
device shell settings put global hide_error_dialogs 1
device shell input keyevent KEYCODE_WAKEUP
device shell wm dismiss-keyguard

installed=true
if [[ -n "$old" ]]; then
  install "$old" -g
  before="$(version)"
  see_talks "$old" 1-old
  pick
  see_plan 2-old-plan
  say "The old version runs, picked \"$title\"."
  # Android opens an app again if it was on the screen during its update, which would get in the way of the next start.
  device shell input keyevent KEYCODE_HOME
  device shell am force-stop "$app"
  install "$new" -r
  after="$(version)"
  ((after > before)) || fail "The new APK has version code $after, that is not newer than $before."
  see_plan 3-updated-plan
  say "The pick is still there after the update from version code $before to $after."
else
  install "$new" -g
fi
see_talks "$new" 4-talks
sleep 5
problems
say "The app shows its talks, the first is \"$title\". No crash."
if [[ "$(device shell getprop ro.debuggable)" != 1 ]]; then
  say "Note: this system image hides the page's own error messages. Images without the Play Store show them."
fi
say "OK"
