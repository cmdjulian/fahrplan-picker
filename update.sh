#!/usr/bin/env bash
# Refresh schedule.json and notes.json.
# Usage: ./update.sh [schedule.json file or URL]   (default: 40C3 main programme)
set -euo pipefail
cd "$(dirname "$0")"
src="${1:-https://cfp.cccv.de/40c3/schedule/export/schedule.json}"
raw="$(mktemp)"; trap 'rm -f "$raw"' EXIT
case "$src" in http://*|https://*) curl -fsSL -m 60 "$src" -o "$raw" ;; *) cat "$src" > "$raw" ;; esac

# Keep the export's own structure, drop the fields the page doesn't use.
jq -c '{schedule:{version:.schedule.version, conference:{title:.schedule.conference.title, tracks:[.schedule.conference.tracks[]?|{name,color}],
  days:[.schedule.conference.days[]|{date, rooms:(.rooms|map_values(map({id,guid,date,duration,title,language,track,type,url,do_not_record,
    abstract:((.abstract//"")|.[0:900]), persons:[.persons[]?|{public_name:(.public_name//.name)}]})))}]}}}' "$raw" > schedule.json.new
jq -e '[.schedule.conference.days[].rooms[][]]|length>0' schedule.json.new >/dev/null
mv schedule.json.new schedule.json

# Workshops are only in the feed with every event. Without a connection the last copy stays.
if curl -fsSL -m 60 https://api.events.ccc.de/congress/2026/schedule.json -o "$raw"; then
  jq -c '{schedule:{conference:{days:[.schedule.conference.days[]|{date, rooms:(.rooms|with_entries(.key as $room|.value|=map(select("\(.type) \($room)"|test("workshop";"i"))
    |{id,guid,date,duration,title,language,type,url,abstract:((if (.abstract//"")=="" then .description else .abstract end//"")|.[0:900]),persons:[.persons[]?|{public_name:(.public_name//.name)}]}))|with_entries(select(.value|length>0)))}]}}}' "$raw" > workshops.json.new
  mv workshops.json.new workshops.json
fi

# notes.psv: id|buzz|quality|tags|short German summary|long summary|assessment (last two optional)
jq -Rn '[inputs|select(length>0)|split("|")|{id:(.[0]|tonumber),buzz:(.[1]|tonumber),quality:(.[2]|tonumber),tags:(.[3]|split(",")),short:.[4],long:.[5],why:.[6]}]' notes.psv \
  | jq -r '"[\n"+(map(tojson)|join(",\n"))+"\n]"' > notes.json

jq -rn --slurpfile s schedule.json --slurpfile n notes.json '
  [$s[0].schedule.conference.days[].rooms[][]] as $t | ($n[0]|map(.id)) as $ids |
  "\($t|length) talks, version \($s[0].schedule.version)",
  ($t[]|select(.id as $i|$ids|index($i)|not)|"no rating yet: \(.id) \(.title)"),
  ($ids-($t|map(.id))|if length>0 then "rated but not in schedule: \(.)" else empty end)'
