// Ideas for free time, what they are based on, conflicts on Today, and the full texts of talks and workshops.
import {at, events, expect, makePlan, programme, test} from './harness.js';

const NOW = '2026-12-28 16:40', HOUR = 36e5;
const DAYS = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'];
const talks = events(programme().schedule), shops = events(programme().workshops);
const shopGuids = new Set(shops.map(s => s.guid)), byGuid = new Map([...talks, ...shops].map(t => [t.guid, t]));
const plan = makePlan({rated: '2026-12-28 14:00'});
const letters = text => text.replace(/[^\p{L}\p{N}]+/gu, '');

test.use({inner: true, now: NOW, plan});

/** How many groups of overlapping entries a plan has in which at least two are not over. Written apart from the page's own count. */
function conflicts({picks, breaks}, time) {
  const all = [...Object.keys(picks).filter(g => picks[g] === 'go').map(g => byGuid.get(g)).filter(t => !(shopGuids.has(t.guid) && t.end - t.start >= 4 * HOUR)), ...Object.values(breaks).flat()].sort((a, b) => a.start - b.start);
  const groups = [];
  for (const x of all) {
    const last = groups.at(-1);
    if (last && x.start < Math.max(...last.map(o => o.end))) last.push(x); else groups.push([x]);
  }
  return groups.filter(g => g.length > 1 && g.filter(x => x.end > at(time).getTime()).length > 1).length;
}

for (const [size, use] of [['a wide window', {viewport: {width: 1207, height: 800}}], ['a phone', {viewport: {width: 412, height: 860}}]]) test.describe(`on ${size}`, () => {
  test.use(use);

  const showDay = async (app, day) => {await app.X("d => {pos.day = d; save(); go('calendar')}", day); await expect(app.page.locator('#calendar .dayno')).toHaveText(`Day ${DAYS.indexOf(day) + 1}`)};

  test('Today offers something for free time, one tap plans it, and Undo takes it back', async ({app, page}) => {
    await app.open('now');
    const card = page.locator('#now .slot-free:has([data-take])').first();
    await expect(card).toContainText('How about this?');
    const take = card.locator('[data-take]').first(), guid = await take.getAttribute('data-take');
    await take.click();
    await expect(page.locator('#toast')).toContainText('is in your plan');
    expect((await app.saved()).picks).toEqual({...plan.picks, [guid]: 'go'});
    await page.locator('#undo').click();
    await expect(page.locator('#toast')).toBeHidden();
    expect((await app.saved()).picks).toEqual(plan.picks);
  });

  test('free time in the calendar opens a window with ideas, and can still become a break', async ({app, page}) => {
    await app.open('calendar');
    const tile = page.locator('.ev.free.tips').first(), start = Number(await tile.getAttribute('data-gap'));
    await tile.click();
    await expect(page.locator('#dlg .idea [data-take]').first()).toBeVisible();
    await page.locator('#dlg [data-free]').click();
    await page.locator('#bsave').click();
    await expect(page.locator('#dlg')).toBeHidden();
    await expect(page.locator('.me .ev.break')).toHaveCount(plan.breaks['2026-12-28'].length + 1);
    expect((await app.saved()).breaks['2026-12-28'].map(b => b.start)).toContain(start);
  });

  test('a break is offered when nothing suits, and one tap keeps the time free', async ({app, page}) => {
    await app.open('calendar');
    const tile = page.locator('.ev.free[data-gap]:not(.tips)').first();
    await expect(tile).toContainText(/time for/);
    await tile.click();
    await expect(page.locator('#dlg .rest-tip')).toContainText('Nothing here is close to what you like');
    await page.locator('#dlg [data-rest]').click();
    await expect(page.locator('#dlg')).toBeHidden();
    expect((await app.saved()).breaks['2026-12-28']).toHaveLength(plan.breaks['2026-12-28'].length + 1);
    await page.locator('#undo').click();
    expect((await app.saved()).breaks).toEqual(plan.breaks);
  });

  test('ideas that are workshops are marked as such, talks are not', async ({app, page}) => {
    await app.open('calendar');
    const seen = [];
    for (const [day, start, end] of await app.X('() => days.flatMap(d => freeTimes(d.date).map(g => [d.date, g.start, g.end]))')) {
      await app.X('([d, a, b]) => gapSheet(d, a, b)', [day, start, end]);
      seen.push(...await page.locator('#dlg .idea:has([data-take])').evaluateAll(l => l.map(e => ({guid: e.querySelector('[data-take]').dataset.take, marked: e.querySelector('.shopmark')?.textContent === 'Workshop'}))));
    }
    expect(new Set(seen.map(x => x.marked))).toEqual(new Set([true, false]));
    expect(seen.filter(x => x.marked !== shopGuids.has(x.guid))).toEqual([]);
  });

  test('the number at "Suggest talks" is the number of free times with ideas on the next page', async ({app, page}) => {
    await app.open('calendar');
    let total = 0;
    for (const day of DAYS) {
      await showDay(app, day);
      if (size === 'a phone') await page.locator('#dayplan').click();
      const button = page.locator(size === 'a phone' ? '#dlg [data-sug]' : '#calendar [data-sug]');
      const n = Number((await button.textContent()).match(/\d+/)?.[0] ?? 0);
      total += n;
      await button.click();
      await expect(page.locator('#recommendations .dayno')).toHaveText(`Day ${DAYS.indexOf(day) + 1}`);
      await expect(page.locator('#recommendations .slot-free:has([data-take])'), day).toHaveCount(n);
      const guids = async (selector, name) => page.locator(`#recommendations ${selector}`).evaluateAll((l, k) => l.map(b => b.dataset[k]), name);
      const offered = await guids('[data-take]', 'take'), below = await guids('.item [data-act=go]', 'g');
      expect(offered.filter(g => below.includes(g)), `${day}: offered twice`).toEqual([]);
    }
    expect(total).toBeGreaterThan(1);
  });

  test('a window shows the summary first, and the full text on request', async ({app, page}) => {
    await app.open('calendar');
    await page.locator('.ev.free.tips').first().click();
    // Texts in the test data are mostly shortened, so the talk with the longest one is opened.
    await app.X('() => showTalk(talks.toSorted((a, b) => whole(b).length - whole(a).length)[0].guid)');
    const about = page.locator('#dlg .about'), summary = await about.innerText();
    await expect(about.locator('.fold')).toHaveCount(1);
    await about.locator('.fold').click();
    expect((await about.innerText()).length).toBeGreaterThan(summary.length * 1.3);
    await expect(about.locator('.fold'), 'one way back is enough').toHaveCount(1);
    await about.locator('.fold').click();
    expect(await about.innerText()).toBe(summary);
  });

  for (const [view, box] of [['pick', '#detail'], ['recommendations', '#recommendations'], ['conflicts', '#conflicts']]) test(`texts unfold in place: ${view}`, async ({app, page}) => {
    await app.open(view);
    await page.locator(`${box} .fold`).first().click();
    const open = page.locator(`${box} .about.open`);
    await expect(open).toHaveCount(1);
    // No card within the card.
    await expect(open).toHaveCSS('padding-left', '0px');
    await expect(open).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await open.locator('.fold').first().click();
    await expect(open).toHaveCount(0);
  });

  test('a workshop shows its whole text', async ({app, page}) => {
    await app.open('workshops');
    const length = s => Math.max(s.abstract?.length ?? 0, s.description?.length ?? 0), shop = shops.toSorted((a, b) => length(b) - length(a))[0];
    expect(length(shop)).toBeGreaterThan(2500);
    await app.X('g => openShop(g)', shop.guid);
    await page.locator('#dlg .fold').first().click();
    // Marks of Markdown and addresses are not shown, so a little is missing.
    expect((await page.locator('#dlg .full').innerText()).length).toBeGreaterThan(length(shop) * .8);
  });

  test('conflicts are a number on the house and a card on Today, and both go away when all are solved', async ({app, page}) => {
    const count = conflicts(plan, NOW);
    expect(count).toBeGreaterThan(1);
    await app.open('now');
    await expect(page.locator('#home i')).toHaveText(String(count));
    await expect(page.locator('#now .clash')).toHaveCount(1);
    await expect(page.locator('#tabs>button:visible')).toHaveCount(5);
    await page.locator('#now .clash [data-view=conflicts]').click();
    await expect(page.locator('#conflicts .duel')).toBeVisible();
    await expect(page.locator('#home')).toHaveAttribute('aria-current', 'true');
    for (let left = count; left > 0; left--) {
      await expect(page.locator('#home i')).toHaveText(String(left));
      await page.locator('[data-solve="0"]').click();
    }
    await expect(page.locator('#conflicts')).toContainText('No conflicts left');
    await page.locator('#home').click();
    await expect(page.locator('#home i')).toBeHidden();
    await expect(page.locator('#now .clash')).toHaveCount(0);
    await expect(page.locator('#tabs>button:visible')).toHaveCount(5);
    expect(conflicts(await app.saved(), NOW)).toBe(0);
  });
});

test('a conflict that is over does not count any more', async ({app, page}) => {
  const times = ['2026-12-27 10:00', '2026-12-27 15:29', '2026-12-27 15:31', NOW, '2026-12-29 13:31', '2026-12-30 13:51'];
  const counts = times.map(t => conflicts(plan, t));
  expect(new Set(counts).size).toBeGreaterThan(3);
  expect(counts.at(-1)).toBe(0);
  // The first open() sets the clock itself.
  await app.open();
  for (const [i, time] of times.entries()) await test.step(time, async () => {
    await app.setNow(time);
    await app.open('now');
    await expect(page.locator('#home')).toHaveAttribute('aria-label', counts[i] ? new RegExp(`^Today, ${counts[i]} conflicts?$`) : 'Today');
    await expect(page.locator('#now .clash')).toHaveCount(counts[i] ? 1 : 0);
    if (counts[i]) await expect(page.locator('#now .clash')).toContainText(new RegExp(`^${counts[i]} conflicts? in your plan`));
  });
});

test('ideas always fit into the free time and overlap nothing in the plan', async ({app}) => {
  await app.open();
  const gaps = await app.X('() => days.flatMap(d => openGaps(d.date).map(g => ({start: g.start, end: g.end, ideas: g.l.map(x => x.t.guid)})))');
  const mine = [...Object.keys(plan.picks).filter(g => plan.picks[g] === 'go').map(g => byGuid.get(g)), ...Object.values(plan.breaks).flat()];
  const long = t => shopGuids.has(t.guid) && t.end - t.start >= 4 * HOUR;
  expect(gaps.length).toBeGreaterThan(1);
  for (const gap of gaps) for (const guid of gap.ideas) {
    const t = byGuid.get(guid);
    expect(plan.picks[guid], t.title).not.toBe('go');
    // Something open for hours has to be open all the time instead.
    if (long(t)) {expect(t.end, t.title).toBeGreaterThanOrEqual(gap.end); continue}
    expect(t.start, t.title).toBeGreaterThanOrEqual(gap.start);
    expect(t.end, t.title).toBeLessThanOrEqual(gap.end);
    expect(mine.filter(x => !long(x) && x.start < t.end && t.start < x.end), t.title).toEqual([]);
  }
});

test.describe('reasons for a suggestion', () => {
  // All talks that are over were visited: one third liked, one third okay, one third not.
  const over = talks.filter(t => t.end < at(NOW).getTime()), titles = i => over.filter((_, n) => n % 3 === i).map(t => t.title);
  const rated = {picks: {}, skipped: {}, breaks: {}, accepted: {}, at: 1, done: {}};
  over.forEach((t, i) => {rated.picks[t.guid] = 'go'; rated.done[t.guid] = ['yes:up', 'yes:ok', 'yes:down'][i % 3]});
  test.use({plan: rated});

  test('name only talks that were liked, never "okay" ones', async ({app, page}) => {
    await app.open('recommendations');
    const named = [];
    for (const day of ['2026-12-29', '2026-12-30']) {
      await app.X('d => {recDay = d; render()}', day);
      await expect(page.locator('#recommendations .dayno')).toHaveText(`Day ${DAYS.indexOf(day) + 1}`);
      named.push(...(await page.locator('#recommendations').textContent()).matchAll(/(?:Because you liked|Similar to) “([^”]+)”/g).map(m => m[1]));
    }
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter(t => !titles(0).includes(t))).toEqual([]);
    const cited = await app.X('() => days.flatMap(d => ranked(d.date)).map(x => x.like?.title).filter(Boolean)');
    expect(cited.filter(t => !titles(0).includes(t))).toEqual([]);
  });

  test('"okay" is neutral, a liked talk counts for its topics and a disliked one against them', async ({app}) => {
    await app.open();
    const [up, okay, down] = await app.X(`g => ['yes:up', 'yes:ok.deep', 'yes:down'].map(x => {
      picks = {[g]: 'go'};
      done = {[g]: x};
      return Object.values(profile().p).reduce((a, b) => a + b, 0);
    })`, over[0].guid);
    expect(up).toBeGreaterThan(0);
    expect(okay).toBe(0);
    expect(down).toBeLessThan(0);
  });
});

test.describe('texts of the organisers', () => {
  test('are shown completely and contain nothing that could run', async ({app}) => {
    await app.open();
    const shown = await app.X(`() => every().map(t => {
      const box = document.createElement('div');
      box.innerHTML = rich(whole(t));
      return {title: t.title, source: whole(t), text: box.textContent, bad: box.querySelectorAll('script, img, iframe, [onerror]').length + [...box.querySelectorAll('a')].filter(a => !/^https?:/.test(a.getAttribute('href'))).length};
    })`);
    expect(shown).toHaveLength(talks.length + shops.length);
    expect(shown.filter(x => x.source).length).toBeGreaterThan(300);
    expect(shown.filter(x => x.bad)).toEqual([]);
    // Without the addresses behind links. The numbers of lists may be missing too.
    expect(shown.filter(x => letters(x.text).length < letters(x.source.replace(/\]\(https?:[^)]*\)/g, '')).length * .93).map(x => x.title)).toEqual([]);
  });

  test('cannot smuggle in HTML', async ({app}) => {
    await app.open();
    const {tags, attributes, links} = await app.X(`text => {
      const box = document.createElement('div');
      box.innerHTML = rich(text);
      const all = [...box.querySelectorAll('*')];
      return {tags: all.map(e => e.localName), attributes: all.flatMap(e => [...e.attributes].map(a => a.name)), links: [...box.querySelectorAll('a')].map(a => a.href)};
    }`, '<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.de/"onmouseover="y) **<script>z</script>**');
    expect(tags.filter(t => !['p', 'b', 'a', 'br'].includes(t))).toEqual([]);
    expect(attributes.filter(a => !['href', 'target', 'rel'].includes(a))).toEqual([]);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/^https:\/\/x\.de\//);
  });

  test('come back if an old version of the app has saved a schedule with cut texts', async ({app, page}) => {
    await app.open();
    const texts = () => app.X('() => Object.fromEntries(talks.map(t => [t.guid, [t.about, t.desc]]))'), before = await texts();
    const whole = Object.values(before).filter(([, d]) => d).length;
    expect(whole).toBeGreaterThan(100);
    await page.evaluate(async () => {
      const json = await (await fetch('schedule.json')).json();
      for (const e of json.schedule.conference.days.flatMap(d => Object.values(d.rooms).flat())) {delete e.description; e.abstract = (e.abstract ?? '').slice(0, 100)}
      localStorage.setItem('fp-schedule', JSON.stringify(json));
    });
    await app.reload();
    const after = await texts();
    expect(Object.keys(after)).toHaveLength(talks.length);
    for (const [guid, [about, desc]] of Object.entries(before)) if (desc) expect(after[guid]).toEqual([about, desc]);
  });

  test('are kept when a schedule is loaded and saved', async ({app, page}) => {
    await app.open();
    await app.X("async () => loadSchedule(await (await fetch('schedule.json')).json())");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fp-schedule')).schedule.conference.days.flatMap(d => Object.values(d.rooms).flat()));
    expect(Object.fromEntries(saved.map(e => [e.guid, e.description]))).toEqual(Object.fromEntries(talks.map(t => [t.guid, (t.description ?? '').trim()])));
  });
});

test('a workshop that loses a conflict moves to Maybe, and says so', async ({app, page}) => {
  await app.open();
  await app.X("()=>{picks={};breaks={};done={};const s=shops.find(s=>!openEnd(s)&&s.start>Date.now()&&talks.some(t=>overlap(s,t))),t=talks.find(t=>overlap(s,t));picks[s.guid]=picks[t.guid]='go';save();go('conflicts')}");
  const missed = page.locator('#conflicts .lost li');
  await expect(missed.filter({hasText: 'Moves to Maybe'})).toHaveCount(1);
});
