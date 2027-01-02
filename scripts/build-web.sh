#!/usr/bin/env bash
# Collects the files of the website in a new folder. Usage: scripts/build-web.sh <folder>
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:?folder}"
mkdir -p "$out"
cp event.json index.html player.js schedule.json notes.json workshops.json web/web.js web/sw.js web/icon.png web/icon-home.png web/app.webmanifest "$out/"
cp -R fonts "$out/"
