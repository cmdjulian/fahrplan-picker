// The three-way merge in the page, and data that older versions of the app have saved.
import {at, events, expect, programme, test} from './harness.js';

test.use({inner: true, plan: null});

const DAY = '2026-12-27', lunch = {start: 1000, end: 2000, label: 'Lunch'}, tea = {start: 3000, end: 4000, label: 'Tea'};
/** A plan in the form the page saves. */
const plan = (picks = {}, more = {}) => ({picks, skipped: {}, breaks: {}, done: {}, accepted: {}, at: 1, ...more});

test.describe('merging', () => {
  let merge;
  test.beforeEach(async ({app}) => {
    await app.open();
    // [last synced copy, here, there] as JSON, the way they come from the disk and from Google Drive.
    merge = (...sides) => app.X('([b,l,r])=>weave(b,l,r)', sides);
  });

  test('both sides changed different talks', async () => {
    const base = plan({a: 'go', b: 'go', c: 'later'});
    const m = await merge(base, plan({a: 'later', b: 'go', c: 'later', here: 'go'}), plan({a: 'go', b: 'later', c: 'later', there: 'later'}));
    expect(m.picks).toEqual({a: 'later', b: 'later', c: 'later', here: 'go', there: 'later'});
  });

  test('both sides changed the same talk: the newer plan wins on both', async () => {
    const base = plan({a: 'go'}), older = plan({a: 'later'}, {done: {a: 'no'}, at: 5}), newer = plan({a: 'go'}, {done: {a: 'yes:up'}, at: 6});
    for (const m of [await merge(base, older, newer), await merge(base, newer, older)]) expect(m.done).toEqual({a: 'yes:up'});
    // Only the older side has changed this one, so it counts.
    expect((await merge(base, older, newer)).picks).toEqual({a: 'later'});
    expect((await merge(null, plan({a: 'go'}, {at: 5}), plan({a: 'later'}, {at: 5}))).picks, 'the own one if both are equally old').toEqual({a: 'go'});
  });

  test('deletions', async () => {
    const base = plan({a: 'go', b: 'go', c: 'go', d: 'go'}, {done: {a: 'yes'}, skipped: {r: 1}, accepted: {'a|b': 1}});
    const m = await merge(base, plan({b: 'go', c: 'later', d: 'go'}), plan({a: 'go', c: 'go'}, {done: {a: 'yes'}, skipped: {r: 1}, accepted: {'a|b': 1}}));
    expect(m, 'a removed here, b and d there, c changed here').toEqual({picks: {c: 'later'}, skipped: {}, breaks: {}, done: {}, accepted: {}});
    // A change is worth more than a removal, no matter which is newer.
    for (const [x, y] of [[1, 2], [2, 1]]) {
      expect((await merge(plan({a: 'go'}), plan({}, {at: x}), plan({a: 'later'}, {at: y}))).picks).toEqual({a: 'later'});
      expect((await merge(plan({a: 'go'}), plan({a: 'later'}, {at: x}), plan({}, {at: y}))).picks).toEqual({a: 'later'});
    }
    expect((await merge(null, plan({a: 'go'}), plan({b: 'go'}))).picks, 'nothing is taken for a removal without a synced copy').toEqual({a: 'go', b: 'go'});
  });

  test('breaks', async () => {
    const base = plan({}, {breaks: {[DAY]: [lunch]}}), of = (...list) => plan({}, {breaks: {[DAY]: list}});
    const both = async (l, r) => (await merge(base, l, r)).breaks;
    expect(await both(of(lunch, tea), plan({}, {breaks: {[DAY]: [lunch], '2026-12-28': [tea]}}))).toEqual({[DAY]: [lunch, tea], '2026-12-28': [tea]});
    expect(await both(of(tea), of(lunch)), 'one removed, one added').toEqual({[DAY]: [tea]});
    expect(await both(of(lunch), plan())).toEqual({});
    const early = {...lunch, start: 900}, late = {...lunch, start: 1100};
    expect(await both(of(late), of(early)), 'both moved: both stay, in order').toEqual({[DAY]: [early, late]});
    expect(await both(of(lunch, tea), of(lunch, tea)), 'the same one added twice').toEqual({[DAY]: [lunch, tea]});
    expect(await both(of(lunch, {start: 5, end: 6}), of(lunch)), 'without a name').toEqual({[DAY]: [{start: 5, end: 6}, lunch]});
    expect(await both(of({...lunch, label: 'a|b'}), of(lunch))).toEqual({[DAY]: [{...lunch, label: 'a|b'}]});
  });

  test('unknown ids and unknown fields', async () => {
    // Talks that are cancelled or not known yet, old numbers as ids, and values of a later version.
    const here = plan({'not-in-the-schedule': 'go', 4711: 'later'}, {future: {x: 1}}), there = plan({z: 'front row'}, {done: {z: 'yes:up.deep.loud'}, plan: [{title: 'x'}], breaks: {[DAY]: [{...lunch, color: 'red'}]}});
    const m = await merge(null, here, there);
    expect(m.picks).toEqual({'not-in-the-schedule': 'go', 4711: 'later', z: 'front row'});
    expect(m.done).toEqual({z: 'yes:up.deep.loud'});
    expect(m.breaks).toEqual({[DAY]: [{...lunch, color: 'red'}]});
    expect(m.future).toEqual({x: 1});
  });

  test('data of a later version is kept, saved and synced', async ({app}) => {
    const base = plan({a: 'go'}, {future: {b: 1, a: [1, 2]}, note: 'old'});
    // The other device changed it, this one a pick. The order of the keys is no change.
    const both = await merge(base, plan({a: 'go', c: 'go'}, {future: {a: [1, 2], b: 1}, note: 'old'}), plan({a: 'go'}, {future: {a: [1, 2], b: 2}, note: 'old'}));
    expect(both).toMatchObject({picks: {a: 'go', c: 'go'}, future: {a: [1, 2], b: 2}, note: 'old'});
    expect(await app.X('([a,b])=>canon(a)===canon(b)', [base, plan({a: 'go'}, {note: 'old', future: {a: [1, 2], b: 1}})])).toBe(true);
    await app.X("s=>{adopt(s);choose(talks[0].guid,'go')}", {...base, at: Date.now()});
    await expect.poll(() => app.server.picks()?.note).toBe('old');
    await app.reload();
    expect(await app.X('()=>state()')).toMatchObject({future: base.future, note: 'old'});
    await app.X("()=>choose(talks[1].guid,'go')");
    await expect.poll(() => Object.keys(app.server.picks().picks).length).toBe(3);
    expect(app.server.picks()).toMatchObject({future: base.future, note: 'old'});
  });

  test('ratings of old versions', async ({app}) => {
    const old = {a: 'yes', b: 'no', c: 'full', d: 'yes:more', e: 'yes:good', f: 'yes:deep', g: 'yes:nope'}, keys = Object.keys(old), base = plan({}, {done: old});
    expect((await merge(null, base, plan())).done).toEqual(old);
    expect((await merge(null, plan(), base)).done).toEqual(old);
    expect((await merge(base, plan({}, {done: {...old, d: 'yes:down'}, at: 1}), plan({}, {done: {...old, e: 'yes:ok.basic'}, at: 2}))).done).toEqual({...old, d: 'yes:down', e: 'yes:ok.basic'});
    expect(await app.X('([s,keys])=>{adopt(s);return keys.map(g=>[was(g),out(g),rated(g).mood,rated(g).depth])}', [base, keys])).toEqual([
      [true, false, '', ''], [false, true, '', ''], [false, true, '', ''], [true, false, 'up', ''], [true, false, 'up', ''], [true, false, '', 'deep'], [true, false, 'down', ''],
    ]);
  });

  test('empty sides', async () => {
    const full = plan({a: 'go'}, {breaks: {[DAY]: [lunch]}, done: {a: 'yes'}, skipped: {r: 1}, accepted: {'a|b': 1}}), {at: _, ...rest} = full, nothing = {picks: {}, skipped: {}, breaks: {}, done: {}, accepted: {}};
    for (const empty of [plan(), {picks: {}}, {}]) {
      expect(await merge(null, full, empty)).toEqual(rest);
      expect(await merge(null, empty, full)).toEqual(rest);
      expect(await merge(empty, empty, full)).toEqual(rest);
      expect(await merge(full, empty, full), 'cleared on purpose').toEqual(nothing);
      expect(await merge(null, empty, empty)).toEqual(nothing);
    }
    expect(await merge(null, full, null), 'nothing in Google Drive yet').toEqual(rest);
  });

  test('at random: nothing is lost and all devices agree', async ({page}) => {
    const result = await page.evaluate(() => {
      const weave = self.X('()=>weave'), canon = self.X('()=>canon'), copy = x => JSON.parse(JSON.stringify(x));
      let seed = 40, now = 1;
      const random = n => {seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % n};
      const one = list => list[random(list.length)], VALUES = {picks: ['go', 'later'], done: ['yes', 'no', 'full', 'yes:more', 'yes:good', 'yes:deep', 'yes:nope', 'yes:up.deep', 'yes:down'], skipped: [1], accepted: [1]};
      const empty = () => ({picks: {}, skipped: {}, breaks: {}, done: {}, accepted: {}, at: 0});
      const check = (ok, what, ...data) => {if (!ok) throw Error(`${what}: ${JSON.stringify(data)}`)};
      // A list of its own for comparing, so that a mistake in the page's flat() is noticed.
      const items = s => new Map([...Object.keys(VALUES).flatMap(k => Object.entries(s[k]).map(([g, v]) => [`${k} ${g}`, v])), ...Object.entries(s.breaks).flatMap(([d, l]) => l.map(b => [`break ${d} ${b.start} ${b.end} ${b.label}`, true]))]);
      // owner keeps the talks and days of the devices apart.
      const change = (s, owner = '') => {
        const kind = one(['picks', 'picks', 'picks', 'done', 'skipped', 'accepted', 'breaks']), id = `${owner}${random(9)}`;
        s.at = ++now;
        if (kind !== 'breaks') {if (random(3)) s[kind][id] = one(VALUES[kind]); else delete s[kind][id]; return}
        const day = `day${owner}${random(2)}`, list = s.breaks[day] ?? [], start = random(5);
        s.breaks[day] = random(3) ? [...list.filter(b => b.start !== start), {start, end: start + 1 + random(2), label: one(['Lunch', 'Tea|time', ''])}] : list.slice(1);
      };
      const edit = (s, n, owner) => {const next = copy(s); for (let i = 0; i < n; i++) change(next, owner); return next};

      let conflicts = 0;
      for (let round = 0; round < 5000; round++) {
        const base = edit(empty(), random(25)), l = edit(base, random(12)), r = edit(base, random(12));
        const m = weave(base, l, r), [B, L, R, M, U] = [base, l, r, m, weave(null, l, r)].map(items);
        for (const k of new Set([...L.keys(), ...R.keys(), ...B.keys()])) {
          const [b, x, y, f] = [B, L, R, M].map(s => s.get(k));
          if (x === b) check(f === y, 'a change there is lost', k, b, x, y, f);
          else if (y === b) check(f === x, 'a change here is lost', k, b, x, y, f);
          else {conflicts++; check(x === undefined && y === undefined ? f === undefined : f !== undefined && (f === x || f === y), 'a conflict has another result', k, b, x, y, f)}
          check(U.has(k) === (L.has(k) || R.has(k)), 'without a synced copy everything stays', k);
        }
        check([...M.keys()].every(k => L.has(k) || R.has(k)), 'something was made up');
        const c = canon(m), stamped = {...copy(m), at: ++now};
        check(canon(weave(base, stamped, r)) === c && canon(weave(base, l, stamped)) === c && canon(weave(stamped, stamped, stamped)) === c && canon(weave(r, stamped, r)) === c, 'merging again changes something');
        if (l.at !== r.at) check(canon(weave(base, r, l)) === c, 'the two sides disagree', base, l, r);
      }

      // Three devices that change and sync in any order, each step like share() in the page.
      for (let round = 0; round < 400; round++) {
        const shared = round % 2, devices = ['a', 'b', 'c'].map(name => ({name, mine: empty(), base: null, own: empty()}));
        let drive = null;
        const sync = d => {
          const m = weave(drive ? d.base : null, d.mine, drive);
          if (canon(m) !== canon(d.mine)) d.mine = {...m, at: Math.max(++now, d.mine.at + 1, (drive?.at ?? 0) + 1)};
          if (!drive || canon(drive) !== canon(m)) drive = copy(d.mine);
          d.base = copy(drive);
        };
        for (let step = 0; step < 30; step++) {
          const d = one(devices);
          if (random(3)) {d.mine = edit(d.mine, 1 + random(3), shared ? '' : d.name)}
          else sync(d);
        }
        // What each device has at the end is what it wants to keep of its own talks.
        const wanted = devices.map(d => [...items(d.mine)].filter(([k]) => k.split(' ')[1].replace('day', '')[0] === d.name));
        for (const d of [...devices, ...devices]) sync(d);
        const [a, b, c] = devices.map(d => canon(d.mine));
        check(a === b && b === c && c === canon(drive), 'the devices differ', a, b, c);
        if (!shared) check(JSON.stringify(wanted.flat().sort()) === JSON.stringify([...items(drive)].sort()), 'a device lost something of its own', wanted, drive);
      }
      return {conflicts};
    });
    expect(result.conflicts, 'the test has met enough conflicts').toBeGreaterThan(1000);
  });
});

test.describe('saved by an older version', () => {
  const {schedule, workshops} = programme(), talks = events(schedule), shops = events(workshops);
  const plain = x => x.replace(/\[([^\]]*)\]\([^)]*\)+/g, '$1').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
  /** An event the way versions up to 1.4.1 stored it: at most 900 characters of text and no description. */
  const strip = t => ({id: t.id, guid: t.guid, date: t.date, duration: `${Math.floor((t.end - t.start) / 36e5)}:${(t.end - t.start) / 6e4 % 60}`, title: t.title, language: t.language, track: t.track ?? '', type: t.type, url: t.url, do_not_record: !!t.do_not_record,
    abstract: plain(t.abstract || t.description || '').slice(0, 900), persons: t.persons.length ? [{public_name: t.persons.map(p => p.public_name).join(', ')}] : [], room: t.room});
  const days = list => [...new Set(list.map(t => t.day))].map(date => ({date, rooms: Object.groupBy(list.filter(t => t.day === date).map(strip), t => t.room)}));
  // A talk that only the stored schedule has, and one that is in no schedule any more.
  const extra = {...talks[7], guid: '00000000-0000-4000-8000-000000000001', id: 1, title: 'Only in the stored schedule'}, gone = '00000000-0000-4000-8000-000000000002';

  /** Every third talk, with the kinds of answers that version knew. at is 10:00 on the first day. */
  const saved = (answers, withShops) => {
    const picks = {[extra.guid]: 'go', [gone]: 'later'}, done = {};
    talks.filter((_, i) => i % 3 === 0).forEach((t, i) => {picks[t.guid] = i % 4 ? 'go' : 'later'; if (i < 14) {done[t.guid] = answers[i % answers.length]; picks[t.guid] = done[t.guid].startsWith('yes') ? 'go' : 'later'}});
    if (withShops) shops.filter((_, i) => i % 9 === 0).forEach((s, i) => {picks[s.guid] = i % 2 ? 'go' : 'later'});
    const start = at(`${DAY} 12:30`).getTime(), breaks = {[DAY]: [{start, end: start + 27e5, label: 'Lunch'}], '2026-12-28': [{start: start + 864e5, end: start + 891e5, label: 'Break'}]};
    return {picks, skipped: {[talks[1].guid]: 1}, breaks, done, accepted: {[[talks[0].guid, talks[3].guid].sort().join('|')]: 1}, at: at(`${DAY} 10:00`).getTime()};
  };
  const VERSIONS = {
    'v1.0.1': {plan: saved(['yes', 'no'])},
    'v1.2.0': {plan: saved(['yes', 'no', 'full', 'yes:more', 'yes:good', 'yes:deep', 'yes:nope'])},
    'v1.4.1': {plan: saved(['yes', 'no', 'full', 'yes:up', 'yes:ok.basic', 'yes:up.deep', 'yes:down', 'yes:right', 'yes:more', 'yes:nope'], true), more: {query: {q: 'radio', word: false, exact: false, regex: false, f: {}}, recent: ['radio'], laterUpdate: '1.5.0'}},
  };
  const kept = ({picks, skipped, breaks, done, accepted}) => ({picks, skipped, breaks, done, accepted});

  /** Fills the browser's storage before the page starts for the first time. */
  const fill = (page, values) => page.addInitScript(values => {
    if (location.protocol === 'http:' && !localStorage.length) for (const [k, v] of Object.entries(values)) localStorage.setItem(`fp-${k}`, JSON.stringify(v));
  }, values);

  for (const [version, {plan: old, more}] of Object.entries(VERSIONS)) {
    // "plan" in picks.json repeats what is ahead for the phone. The page writes it but never reads it.
    const file = {...old, plan: [{kind: 'talk', start: talks[0].date, end: talks[0].date, title: talks[0].title, room: talks[0].room, color: '#ebedf0', guid: talks[0].guid, attended: '', conflict: false}]};
    const browser = {...kept(old), at: old.at, pos: {day: DAY, round: 2}, ...more,
      schedule: {schedule: {version: 'an old one', conference: {title: schedule.schedule.conference.title, days: days([...talks, extra].sort((a, b) => a.start - b.start))}}},
      workshops: {schedule: {conference: {days: days(shops)}}},
      news: {version: 'an old one', seen: true, list: [{kind: 'new', guid: extra.guid, title: extra.title, mine: '', now: {day: extra.day, at: '12:00', to: '13:00', room: extra.room}, was: null}]}};
    const shown = async (app, page, plan, count) => {
      // The page is on screen a moment before it has read picks.json.
      await expect.poll(async () => kept(await app.X('()=>state()'))).toEqual(kept(plan));
      expect(kept(await app.saved())).toEqual(kept(plan));
      await app.go('plan');
      await expect(page.locator('#plan .line')).toHaveCount(count);
    };
    const breaks = 2, all = Object.keys(old.picks).length + breaks;

    test.describe(version, () => {
      test('in the browser, with a stored schedule', async ({app, page}) => {
        await fill(page, browser);
        await app.open();
        // Every pick has its line, except the one that is in no schedule.
        await shown(app, page, old, all - 1);
        await expect(page.locator('#plan')).toContainText(extra.title);
        await app.reload();
        await shown(app, page, old, all - 1);
        // The stored schedule has no full texts, so they come from the one in the app.
        const long = talks.find(t => t.description?.length > 1000), shop = shops.find(s => s.description?.length > 1000);
        expect(await app.X('g=>get(g).desc', long.guid)).toBe(long.description.trim());
        expect(await app.X('g=>get(g).desc', shop.guid)).toBe(shop.description.trim());
      });

      test('a change afterwards keeps the rest', async ({app, page}) => {
        await fill(page, browser);
        await app.open();
        const free = talks.find(t => !old.picks[t.guid]).guid;
        await app.X("g=>choose(g,'later')", free);
        expect(kept(await app.saved())).toEqual({...kept(old), picks: {...old.picks, [free]: 'later'}});
      });

      test.describe('in picks.json', () => {
        test.use({plan: file});

        test('in a new browser', async ({app, page}) => {
          await app.open();
          await shown(app, page, old, all - 2);
        });

        test('a pick in a new browser before picks.json was read', async ({app, page}) => {
          let read;
          const wait = new Promise(done => {read = done});
          await page.route('**/picks.json', async route => {if (route.request().method() === 'GET') await wait; await route.continue()});
          const free = talks.find(t => !old.picks[t.guid]).guid;
          const opened = app.open();
          await page.waitForFunction(() => document.getElementById('status')?.hidden);
          await app.X("g=>choose(g,'go')", free);
          read();
          await opened;
          await expect.poll(() => app.server.picks().picks).toEqual({...old.picks, [free]: 'go'});
          await expect.poll(async () => (await app.X('()=>state()')).picks).toEqual({...old.picks, [free]: 'go'});
        });

        test('a new schedule does not bring back what the page had before', async ({app}) => {
          await app.open();
          await expect.poll(async () => (await app.X('()=>state()')).picks).toEqual(old.picks);
          const newer = {...old, picks: {...old.picks, [talks[1].guid]: 'go'}, at: old.at + 1000};
          await fetch(`${app.server.url}/picks.json`, {method: 'PUT', body: JSON.stringify(newer), headers: {Origin: app.server.url}});
          await app.X('()=>push()');
          await expect.poll(async () => (await app.X('()=>state()')).picks).toEqual(newer.picks);
          expect(app.server.picks().picks).toEqual(newer.picks);
        });

        test('newer than what the browser has', async ({app, page}) => {
          await fill(page, {...browser, picks: {[talks[1].guid]: 'go'}, done: {}, at: old.at - 1000});
          await app.open();
          await shown(app, page, old, all - 1);
        });

        test('older than what the browser has', async ({app, page}) => {
          const newer = {...old, picks: {...old.picks, [talks[1].guid]: 'go'}, at: old.at + 1000};
          await fill(page, {...browser, ...newer});
          await app.open();
          await shown(app, page, newer, all);
        });
      });
    });
  }

  for (const part of ['picks', 'skipped', 'breaks']) test(`a browser that has only ${part}, without a time`, async ({app, page}) => {
    const only = plan({}, {[part]: VERSIONS['v1.0.1'].plan[part]});
    await fill(page, {[part]: only[part]});
    await app.open();
    await expect.poll(() => app.server.picks() && kept(app.server.picks())).toEqual(kept(only));
  });

  test('a damaged picks.json does not harm what the browser has', async ({app, page}) => {
    const {plan: old} = VERSIONS['v1.4.1'];
    await fill(page, old);
    await page.route('**/picks.json', (route, request) => request.method() === 'GET' ? route.fulfill({body: '{"picks": {"a": "g'}) : route.fallback());
    await app.open();
    expect(kept(await app.X('()=>state()'))).toEqual(kept(old));
  });
});
