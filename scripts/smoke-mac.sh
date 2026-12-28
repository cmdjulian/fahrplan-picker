#!/usr/bin/env bash
# Checks that the finished Mac app starts, that its page runs inside the window, and that a plan survives a restart.
# Usage: scripts/smoke-mac.sh "40C3 Talk Picker.app" or file.dmg
#
# Opens the app's window three times for some seconds. The app gets its own port, data folder and home folder, so it runs
# next to an installed one and does not touch its picks. Logs go to SMOKE_OUT, or to a new temporary folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
given="${1:?Usage: $0 app-or-dmg}"
[[ -e "$given" ]] || { echo "There is no $given." >&2; exit 2; }
out="${SMOKE_OUT:-$(mktemp -d)}"
mkdir -p "$out"
work="$(cd "$(mktemp -d)" && pwd -P)"
app_pid=
feed_pid=
mounted=false

say() { echo "[mac] $*"; }
fail() { echo "[mac] FAILED: $*" >&2; exit 1; }
check() { python3 "$here/smoke-mac.py" "$@"; }

stop() {
  [[ -n "$app_pid" ]] || return 0
  kill "$app_pid" 2>/dev/null || true
  for _ in $(seq 20); do kill -0 "$app_pid" 2>/dev/null || break; sleep 0.5; done
  kill -9 "$app_pid" 2>/dev/null || true
  wait "$app_pid" 2>/dev/null || true
  app_pid=
}

finish() {
  status=$?
  trap - EXIT
  set +e
  stop
  [[ -z "$feed_pid" ]] || kill "$feed_pid" 2>/dev/null
  [[ "$mounted" = false ]] || hdiutil detach "$work/dmg" -quiet || hdiutil detach "$work/dmg" -force -quiet
  if [[ $status != 0 ]]; then for log in "$out"/app-*.log; do echo "--- $log" >&2; tail -30 "$log" >&2; done; fi
  rm -rf "$work"
  echo "[mac] Logs: $out"
  exit $status
}
trap finish EXIT

if [[ "$given" = *.dmg ]]; then
  mkdir "$work/dmg"
  hdiutil attach "$given" -nobrowse -readonly -noautoopen -mountpoint "$work/dmg" -quiet
  mounted=true
  ditto "$work"/dmg/*.app "$work/app.app"
  bundle="$work/app.app"
else
  bundle="$(cd "$given" && pwd)"
fi
binary="$bundle/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$bundle/Contents/Info.plist")"
version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$bundle/Contents/Info.plist")"

mkdir "$work/data" "$work/home"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
url="http://127.0.0.1:$port"
# The app asks here for updates, but only when the page tells it to. That is how we know the page got that far.
check feed "$work/feed-port" > "$out/feed.log" 2>&1 &
feed_pid=$!
for _ in $(seq 50); do [[ -s "$work/feed-port" ]] && break; sleep 0.2; done
[[ -s "$work/feed-port" ]] || fail "The update feed of this test does not start."
feed="http://127.0.0.1:$(cat "$work/feed-port")"

start() { # number of the start
  log="$out/app-$1.log"
  # CFFIXED_USER_HOME gives macOS another home folder, there WebKit keeps what the page stores.
  # The proxy does not exist, so the app cannot load a newer schedule. When one arrives, the page saves its own state again,
  # which would replace the plan that this test writes behind its back.
  local options="-Dfahrplan.home=$work/data -Dfahrplan.port=$port -Dfahrplan.updates=$feed -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=1"
  (cd "$work" && CFFIXED_USER_HOME="$work/home" JAVA_TOOL_OPTIONS="$options" exec "$binary") > "$log" 2>&1 &
  app_pid=$!
  check answers "$url" "$version" "$app_pid" || fail "The app does not answer as it should."
  check page "$url" "$app_pid" || fail "The app answers, but its page does not run in the window."
}

healthy() {
  sleep 8
  kill -0 "$app_pid" 2>/dev/null || fail "The app is no longer running."
  curl -fsS -o /dev/null "$url/" || fail "The app no longer answers."
  if grep -iE 'exception|error|fatal|^[[:space:]]+at ' "$log" >&2 || ls "$work"/hs_err* >&2 2>/dev/null; then fail "The log has errors."; fi
}

start 1
say "Version $version answers, and its page runs in the window."
check write "$url" || fail "The plan cannot be saved."
healthy
stop

start 2
check kept "$url" || fail "The plan is gone after the restart."
healthy
say "The plan is still there after a restart."
stop

# The page now knows the plan. At its next start it saves it again and adds the times and titles, which only the page can do.
start 3
check saved "$url" "$app_pid" || fail "The page did not save the plan."
check kept "$url" || fail "The plan is gone after the page saved it."
healthy
say "The page itself saved the plan with titles and times."
stop
say "OK"
