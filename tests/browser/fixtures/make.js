// Cuts the frozen test data out of the public programme. Run it only on purpose: tests may count on what is in there.
//   npm run fixtures                    schedule.json, notes.json and workshops.json
//   npm run fixtures -- feed.json       also others.json, from a saved copy of the full congress feed
// The rules only look at positions, so the result is the same for the same input.
import {readFileSync, writeFileSync} from 'node:fs';

const repo = new URL('../../../', import.meta.url), here = new URL('./', import.meta.url);
const read = path => JSON.parse(readFileSync(path, 'utf8'));
// One event per line keeps the files small and diffs readable.
const lines = list => `[\n${list.map(x => JSON.stringify(x)).join(',\n')}\n]\n`;
const events = json => json.schedule.conference.days
  .flatMap(d => Object.entries(d.rooms).flatMap(([room, list]) => list.map(e => ({day: d.date, room, e}))))
  .sort((a, b) => Date.parse(a.e.date) - Date.parse(b.e.date) || (a.room < b.room ? -1 : a.room > b.room ? 1 : a.e.id - b.e.id));

/** Shortens a text at the end of a line, so no Markdown is cut in half, or else at the end of a sentence or word. */
function cut(text, max) {
  if (text.length <= max) return text;
  const start = text.slice(0, max), line = start.lastIndexOf('\n'), sentence = start.lastIndexOf('. ') + 1;
  return start.slice(0, line > max / 2 ? line : sentence > max / 2 ? sentence : start.lastIndexOf(' ')).trimEnd();
}
const shorten = (e, abstract, description) => ({...e, abstract: cut(e.abstract, abstract), description: cut(e.description, description)});

function schedule(json, rows) {
  const days = [...new Set(rows.map(r => r.day))].sort().map(date => {
    const rooms = {};
    for (const r of rows.filter(r => r.day === date)) (rooms[r.room] ??= []).push(r.e);
    return {date, rooms};
  });
  const {version, conference} = json.schedule, head = {title: conference.title, tracks: conference.tracks};
  const body = days.map(d => `{"date":"${d.date}","rooms":{\n${Object.entries(d.rooms).map(([room, list]) => `${JSON.stringify(room)}:${lines(list).trimEnd()}`).join(',\n')}}}`);
  return `{"schedule":{"version":${JSON.stringify(version ?? 'test')},"conference":{${JSON.stringify(head).slice(1, -1)}${conference.title ? ',' : ''}"days":[\n${body.join(',\n')}\n]}}}\n`;
}

// Three of four talks. Every tenth keeps its whole text.
const main = read(new URL('schedule.json', repo));
const talks = events(main).filter((_, i) => i % 4 !== 3).map((r, i) => ({...r, e: i % 10 ? shorten(r.e, 400, 650) : r.e}));
writeFileSync(new URL('schedule.json', here), schedule(main, talks));

// Two talks have no rating, like new ones that were added after the ratings were written.
const kept = new Map(talks.map((r, i) => [r.e.id, i]));
writeFileSync(new URL('notes.json', here), lines(read(new URL('notes.json', repo)).filter(n => kept.has(n.id) && kept.get(n.id) % 70 !== 69)));

// Two of three workshops, and all that are open for hours. Only very long texts stay whole.
const all = read(new URL('workshops.json', repo)), hours = e => Number(e.duration.split(':')[0]);
const shops = events(all).filter((r, i) => i % 3 !== 2 || hours(r.e) >= 4).map(r => ({...r, e: r.e.description.length > 2500 ? r.e : shorten(r.e, 160, 220)}));
writeFileSync(new URL('workshops.json', here), schedule(all, shops));

// Events that are neither, from many other rooms: what the full congress feed has on top.
const feed = process.argv[2];
if (feed) {
  const skip = new Set([...events(main), ...events(all)].map(r => r.e.guid)), turn = {};
  const other = events(read(feed)).filter(r => !skip.has(r.e.guid) && !/workshop/i.test(`${r.e.type} ${r.room}`))
    .filter(r => (turn[r.room] = (turn[r.room] ?? -1) + 1) % 20 === 0)
    .map(({day, room, e: {id, guid, date, duration, title, language, track, type, url}}) => ({day, room, id, guid, date, duration, title, language, track, type, url, persons: [], abstract: '', description: ''}));
  writeFileSync(new URL('others.json', here), lines(other));
}
