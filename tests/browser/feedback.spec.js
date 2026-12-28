// What people tell the app after a talk, workshops in the plan, and the export of all of it.
import {readFileSync} from 'node:fs';
import {at, events, expect, makePlan, programme, test} from './harness.js';

const NOW = '2026-12-27 14:50';
const talks = events(programme().schedule), shops = events(programme().workshops);
const over = talks.filter(t => t.end < at(NOW).getTime());

test.use({inner: true, now: NOW, viewport: {width: 412, height: 950}, hasTouch: true, isMobile: true});

test.describe('How was it?', () => {
  const openQuestions = async (app, page) => {
    await app.open('now');
    const ask = page.locator('details[data-fold=ask]');
    await ask.locator('summary').click();
    return ask.locator('.item').first();
  };

  test('one tap on a thumb says that I was there and liked it', async ({app, page}) => {
    const item = await openQuestions(app, page), guid = await item.locator('[data-mood=up]').getAttribute('data-g');
    expect(makePlan().done[guid]).toBeUndefined();
    await item.locator('[data-mood=up]').click();
    await expect(page.locator('#dlg [data-mood=up]')).toHaveAttribute('aria-pressed', 'true');
    const {picks, done} = await app.saved();
    expect(done[guid]).toBe('yes:up');
    expect(picks[guid]).toBe('go');
  });

  test('a talk can be liked and too deep at the same time, and each answer changes alone', async ({app, page}) => {
    const item = await openQuestions(app, page), guid = await item.locator('[data-mood=up]').getAttribute('data-g');
    await item.locator('[data-mood=up]').click();
    await page.locator('#depth').fill('2');
    await expect(page.locator('#depthnow')).toHaveText('Too deep');
    expect((await app.saved()).done[guid]).toBe('yes:up.deep');
    await page.locator('#dlg [data-mood=ok]').click();
    await expect(page.locator('#dlg [data-mood=ok]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#depth')).toHaveValue('2');
    expect((await app.saved()).done[guid]).toBe('yes:ok.deep');
  });
});

test.describe('ratings', () => {
  // Version 1 of the app saved "more" and "nope". Such plans still come in through syncing.
  const [full, more, okay, nope] = over;
  test.use({plan: {...makePlan(), picks: {[full.guid]: 'later', [more.guid]: 'go', [okay.guid]: 'go', [nope.guid]: 'go'}, done: {[full.guid]: 'full', [more.guid]: 'yes:more', [okay.guid]: 'yes:ok', [nope.guid]: 'yes:nope'}}});

  test('are grouped in an overview, also those from an old version of the app', async ({app, page}) => {
    await app.open('ratings');
    await expect(page.locator('#ratings h2.sub')).toHaveText(['Liked it (1)', 'It was okay (1)', 'Not for me (1)', 'Not seen (1)']);
    await expect(page.locator('#ratings .line b')).toHaveText([more, okay, nope, full].map(t => t.title));
    await page.locator('#ratings [data-sheet]').first().click();
    await expect(page.locator('#dlg h3')).toHaveText(more.title);
    await expect(page.locator('#depth')).toBeVisible();
  });
});

test('the better a talk was, the more its topics count', async ({app}) => {
  await app.open();
  const [up, deep, okay, down] = await app.X(`g => ['yes:up', 'yes:up.deep', 'yes:ok', 'yes:down'].map(x => {
    done[g] = x;
    const {p} = profile();
    return get(g).tags.reduce((sum, k) => sum + (p[k] || 0), 0);
  })`, over[1].guid);
  expect(up).toBeGreaterThan(deep);
  expect(deep).toBeGreaterThan(okay);
  expect(okay).toBeGreaterThan(down);
});

test.describe('workshops in the plan', () => {
  const {picks} = makePlan(), LONG = 4 * 36e5, meets = (a, b) => a.start < b.end && b.start < a.end;
  const mine = [...talks, ...shops].filter(t => picks[t.guid] === 'go');
  const free = shops.filter(s => !picks[s.guid] && s.start > at(NOW).getTime());
  // The first workshop that overlaps exactly one talk of the plan and nothing else.
  const single = s => {const hit = mine.filter(t => meets(s, t) && t.end - t.start < LONG); return hit.length === 1 && talks.includes(hit[0]) && hit[0]};
  const shop = free.find(s => s.end - s.start < LONG && s.day !== '2026-12-28' && single(s)), talk = single(shop);

  const star = async (app, page) => {
    await app.open('workshops');
    await app.X('d => {shopDay = d; render()}', shop.day);
    await page.locator(`[data-star="${shop.guid}"]`).click();
    await expect(page.locator(`[data-star="${shop.guid}"]`)).toHaveAttribute('aria-pressed', 'true');
  };

  test('one that is open for hours is no conflict', async ({app, page}) => {
    const drop = free.find(s => s.end - s.start >= LONG && mine.some(t => meets(s, t)));
    await app.open('now');
    const before = await page.locator('#home i').textContent();
    await app.X("g => choose(g, 'go')", drop.guid);
    expect((await app.saved()).picks[drop.guid]).toBe('go');
    await expect(page.locator('#home i')).toHaveText(before);
    await expect(page.locator('#toast')).toBeHidden();
  });

  test('the star puts one into the saved plan and into the conflicts', async ({app, page}) => {
    await star(app, page);
    const saved = await app.saved();
    expect(saved.picks[shop.guid]).toBe('go');
    expect(saved.plan.find(x => x.guid === shop.guid)).toMatchObject({title: shop.title, room: shop.room, conflict: true});
    await page.locator('#toast [data-view=conflicts]').click();
    await app.X('g => {cpos = clashGroups().findIndex(l => l.some(x => x.guid === g)); render()}', shop.guid);
    await expect(page.locator('#conflicts')).toContainText(shop.title);
    await expect(page.locator('#conflicts')).toContainText(talk.title);
  });

  test('one that loses against a talk is kept as Maybe', async ({app, page}) => {
    await star(app, page);
    await app.go('conflicts');
    await app.X('g => {cpos = clashGroups().findIndex(l => l.some(x => x.guid === g)); render()}', shop.guid);
    const lost = page.locator('#conflicts .side').filter({has: page.locator('.lost li', {hasText: shop.title})}).first();
    await lost.locator('[data-solve]').click();
    await expect(page.locator('#toast')).toContainText('Going to');
    const saved = await app.saved();
    expect(saved.picks[shop.guid]).toBe('later');
    expect(saved.picks[talk.guid]).toBe('go');
  });

  test('one I go to is in my calendar, also after a restart, and nothing is suggested against it', async ({app, page}) => {
    await star(app, page);
    await app.saved();
    await app.X('d => {pos.day = d; save()}', shop.day);
    await app.go('calendar');
    await expect(page.locator(`.me [data-open="${shop.guid}"]`)).toBeVisible();
    const against = await app.X('g => {const s = get(g); return recommend(s.day).list.filter(x => overlap(x.t, s)).map(x => x.t.guid)}', shop.guid);
    expect(against.filter(g => picks[g] !== 'go')).toEqual([]);
    await app.reload();
    expect(await app.X('g => going().some(t => t.guid === g)', shop.guid)).toBe(true);
  });
});

test('a break shows up in my day in the calendar', async ({app, page}) => {
  await app.open('calendar');
  const start = at('2026-12-27 18:00').getTime();
  await app.X("([a, b]) => {addBreak(day().date, a, b, 'Lunch'); render()}", [start, start + 45 * 6e4]);
  const box = page.locator('.me .ev.break');
  await expect(box).toHaveText(/Lunch\s*18:00 to 18:45/);
  expect((await app.saved()).breaks['2026-12-27']).toEqual([{start, end: start + 45 * 6e4, label: 'Lunch'}]);
});

test.describe('the export', () => {
  const plan = makePlan();
  const rated = over.find(t => plan.done[t.guid]?.startsWith('yes'));
  plan.done[rated.guid] = 'yes:ok.deep';
  test.use({plan});

  test('has every pick, break and rating, and loses none', async ({app, page}) => {
    await app.open('settings');
    const waiting = page.waitForEvent('download');
    await page.locator('#export').click();
    const download = await waiting, json = JSON.parse(readFileSync(await download.path(), 'utf8'));
    expect(download.suggestedFilename()).toBe('40c3-plan-2026-12-27.json');
    expect(json.plan.map(x => x.guid).sort()).toEqual([...new Set([...Object.keys(plan.picks), ...Object.keys(plan.done)])].sort());
    expect(json.raw).toMatchObject({picks: plan.picks, done: plan.done, breaks: plan.breaks});
    expect(json.breaks.map(b => b.label)).toEqual(['Lunch', 'Dinner']);
    const shopGuids = new Set(shops.map(s => s.guid));
    expect(json.plan.filter(x => x.kind === 'workshop').map(x => x.guid).sort()).toEqual(Object.keys(plan.picks).filter(g => shopGuids.has(g)).sort());
    expect(json.plan.find(x => x.guid === rated.guid)).toMatchObject({title: rated.title, room: rated.room, attended: true, liked: 'okay', depth: 'too deep'});
    expect((await app.saved()).picks).toEqual(plan.picks);
  });
});
