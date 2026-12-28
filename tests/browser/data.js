// The frozen programme, the full congress feed made from it, and a made-up plan. Nothing here is random.
import {readFileSync} from 'node:fs';

const read = name => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'));
const MIN = 6e4, HOUR = 60 * MIN;

/** The moment of a congress time such as "2026-12-27 14:50". Berlin is one hour ahead of UTC on all four days. */
export const at = time => new Date(`${time.replace(' ', 'T')}:00+01:00`);

/** What the page loads at the start. A fresh copy on every call, so a test may change it. */
export const programme = () => ({schedule: read('schedule'), notes: read('notes'), workshops: read('workshops'), event: read('event')});

/** All events of a schedule in order, each with its day, room, start and end (in ms). */
export const events = json => json.schedule.conference.days
  .flatMap(d => Object.entries(d.rooms).flatMap(([room, list]) => list.map(e => {
    const [h, m] = e.duration.split(':').map(Number), start = Date.parse(e.date);
    return {...e, day: d.date, room, start, end: start + h * HOUR + m * MIN};
  })))
  .sort((a, b) => a.start - b.start || (a.room < b.room ? -1 : a.room > b.room ? 1 : 0) || a.id - b.id);

/**
 * The schedule of the whole congress like the one from api.events.ccc.de: talks, workshops and everything else.
 * change gets every event ({guid, title, date, room, ...}) and returns it, a changed copy, or null to cancel it.
 */
export function feed(change = e => e) {
  const {schedule, workshops} = programme(), all = [...events(schedule), ...events(workshops), ...read('others')];
  const days = [...new Set(all.map(e => e.day))].sort().map((date, i) => ({index: i + 1, date, day_start: `${date}T06:00:00+01:00`, day_end: `${date}T23:59:59+01:00`, rooms: {}}));
  for (const event of all) {
    const next = change(event);
    if (!next) continue;
    const {day: _, start: __, end: ___, ...e} = next, day = days.find(d => d.date === e.date.slice(0, 10)) ?? days.find(d => d.date === event.day);
    (day.rooms[e.room] ??= []).push({...e, start: e.date.slice(11, 16), slug: `40c3-${e.id}`, subtitle: null, logo: null, links: [], track: e.track ?? null, persons: e.persons.map(p => ({name: p.public_name, ...p}))});
  }
  const {title, tracks} = schedule.schedule.conference;
  return {$schema: 'https://c3voc.de/schedule/schema.json', schedule: {version: '40c3 test feed', conference: {acronym: '40c3', title, daysCount: days.length, time_zone_name: 'Europe/Berlin', tracks, days}}};
}

const overlap = (a, b) => a.start < b.end && b.start < a.end;
const RATINGS = ['yes:up', 'yes:ok', 'yes:up.deep', 'full', 'yes:down', 'yes', 'yes:up.right', 'no'];

/**
 * A plan of about 70 talks and workshops, in the form the page saves. It is made by position in the programme, not by taste:
 * every third talk is a "go" if it is free then, otherwise "Watch later", and some of those are kept as overlaps.
 * rated: talks that ended before this time have an answer to "How was it?".
 */
export function makePlan({rated = '2026-12-27 13:00'} = {}) {
  const {schedule, workshops} = programme(), picks = {}, done = {}, breaks = {}, going = [];
  const talks = events(schedule), shops = events(workshops), limit = at(rated).getTime();
  const take = (e, kind) => {picks[e.guid] = kind; if (kind === 'go') going.push(e)};

  // Early evenings stay free, so there is room for suggestions on every day.
  const evening = t => overlap(t, {start: at(`${t.day} 17:45`).getTime(), end: at(`${t.day} 20:15`).getTime()});
  talks.filter((_, i) => i % 3 === 0).forEach((t, i) => take(t, !evening(t) && (i % 6 === 5 || !going.some(g => overlap(g, t))) ? 'go' : 'later'));
  shops.filter(s => s.end - s.start < 4 * HOUR).filter((_, i) => i % 9 === 4).forEach((s, i) => take(s, i % 3 || evening(s) ? 'later' : 'go'));
  take(shops.filter(s => s.end - s.start >= 4 * HOUR)[3], 'go');

  // Lunch on the second day, where it may overlap, and dinner on the third.
  for (const [day, from, to, label] of [['2026-12-28', '12:30', '13:15', 'Lunch'], ['2026-12-29', '18:30', '19:30', 'Dinner']]) breaks[day] = [{start: at(`${day} ${from}`).getTime(), end: at(`${day} ${to}`).getTime(), label}];

  talks.filter(t => picks[t.guid] === 'go' && t.end <= limit).forEach((t, i) => {
    done[t.guid] = RATINGS[i % RATINGS.length];
    if (!done[t.guid].startsWith('yes')) picks[t.guid] = 'later';
  });
  return {picks, skipped: {}, breaks, done, accepted: {}, at: at('2026-12-27 08:00').getTime()};
}
