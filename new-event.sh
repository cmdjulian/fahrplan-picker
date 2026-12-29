#!/usr/bin/env bash
# Switch the picker to another congress. Usage: ./new-event.sh 41C3 [schedule URL] [workshops URL]
set -euo pipefail
cd "$(dirname "$0")"
name="${1:?name of the event, for example 41C3}"
id="$(tr '[:upper:]' '[:lower:]' <<< "$name" | tr -cs 'a-z0-9\n' '-')"
if [[ "$name" =~ ^([0-9]+)C3$ ]]; then
  schedule="https://cfp.cccv.de/$id/schedule/export/schedule.json"
  workshops="https://api.events.ccc.de/congress/$((1986 + BASH_REMATCH[1]))/schedule.json"
  map="https://$id.c3nav.de/l/"
fi
schedule="${2:-${schedule:?pass the address of the schedule}}"
workshops="${3:-${workshops:-$schedule}}"
old="$(jq -r .id event.json)"
[ "$id" != "$old" ] || { echo "event.json is already for $name. To refresh the schedule, run ./update.sh"; exit 1; }
# Nothing is changed before the new schedule is really there.
new="$(mktemp)"; trap 'rm -f "$new"' EXIT
curl -fsSL -m 60 "$schedule" -o "$new" || { echo "No schedule at $schedule yet."; exit 1; }
jq -e '[.schedule.conference.days[].rooms[][]]|length>0' "$new" >/dev/null || { echo "The schedule at $schedule has no talks yet."; exit 1; }

mkdir -p archive
[ -e "archive/notes-$old.psv" ] || cp notes.psv "archive/notes-$old.psv"
[ -e "archive/event-$old.json" ] || cp event.json "archive/event-$old.json"
: > notes.psv
jq -n --arg site "$(jq -r .site event.json)" --arg id "$id" --arg name "$name" --arg schedule "$schedule" --arg workshops "$workshops" --arg map "${map:-}" \
  '{$id,$name,$site,$schedule,$workshops,$map,places:{},ratings:""}' > event.json
# The name shown until the page has loaded.
sed -i.bak -E "s#(<title>|<h1 id=\"title\">)[^<]* talk picker#\1$name talk picker#" index.html && rm index.html.bak
echo '{"schedule":{"conference":{"days":[]}}}' > workshops.json
./update.sh "$new" | { grep -v "no rating yet" || true; }
echo "The picker is now for $name. Look at it with: python3 serve.py"
