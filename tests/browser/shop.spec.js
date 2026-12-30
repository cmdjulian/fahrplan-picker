// The list of workshops.
import {at, events, expect, feed, makePlan, programme, test} from './harness.js';

const NOW = at('2026-12-27 14:50').getTime(), HOUR = 36e5, plan = makePlan();
const shops = events(programme().workshops), on = day => shops.filter(s => s.day === day), ids = l => l.map(s => s.guid).sort();
const today = on('2026-12-27'), renamed = today.find(s => s.end > NOW);
const live = feed(e => e.guid === renamed.guid ? {...e, title: `RENAMED ${e.title}`} : e);

test.use({viewport: {width: 412, height: 892}, plan, feeds: {workshops: live}});

const lines = page => page.locator('#workshops .line');
const listed = page => lines(page).evaluateAll(l => l.map(b => b.dataset.shop).sort());
const fresh = page => page.locator('#workshops .line b', {hasText: 'RENAMED'});
const head = page => page.locator('#workshops .head');
async function openShops(app, page) {
  await app.open();
  await page.locator('#tabs [data-view=workshops]').click();
  await expect(head(page)).toContainText('Updated at 14:50.');
}

test('lists the workshops of today from the live feed', async ({app, page}) => {
  await openShops(app, page);
  expect(await listed(page)).toEqual(ids(today));
  await expect(fresh(page)).toHaveCount(1);
  await expect(head(page)).toContainText(`${today.filter(s => s.end > NOW).length} still to come`);
});

test('folds away what is over', async ({app, page}) => {
  await openShops(app, page);
  const over = today.filter(s => s.end <= NOW), fold = page.locator('#workshops details');
  await expect(fold.locator('summary')).toHaveText(`Already over (${over.length})`);
  expect(await fold.locator('.line').evaluateAll(l => l.map(b => b.dataset.shop).sort())).toEqual(ids(over));
  await expect(fold.locator('.line').first()).toBeHidden();
  await fold.locator('summary').click();
  await expect(fold.locator('.line').first()).toBeVisible();
});

test('"Fits my plan" leaves out what overlaps the plan', async ({app, page}) => {
  // Workshops of four hours or more are open doors: they never overlap anything.
  const open = s => shops.includes(s) && s.end - s.start >= 4 * HOUR;
  const mine = [...events(programme().schedule), ...shops].filter(e => plan.picks[e.guid] === 'go' && !['no', 'full'].includes(plan.done[e.guid]) && !open(e)).concat(Object.values(plan.breaks).flat());
  const fits = s => open(s) || !mine.some(e => e.guid !== s.guid && e.start < s.end && s.start < e.end);
  expect(today.filter(fits).length).toBeLessThan(today.length);

  await openShops(app, page);
  await expect(page.locator('#workshops em').first()).toContainText('During ');
  await page.getByRole('button', {name: 'Fits my plan'}).click();
  expect(await listed(page)).toEqual(ids(today.filter(fits)));
  await expect(page.locator('#workshops em')).toHaveCount(0);
  await page.getByRole('button', {name: 'All', exact: true}).click();
  expect(await listed(page)).toEqual(ids(today));
});

test('shows the workshops of another day', async ({app, page}) => {
  await openShops(app, page);
  await page.locator('#workshops .daynav [data-shopday="2026-12-28"]').click();
  expect(await listed(page)).toEqual(ids(on('2026-12-28')));
  await expect(page.locator('#workshops details')).toHaveCount(0);
});

test('opening a workshop shows the details and picks nothing', async ({app, page}) => {
  await openShops(app, page);
  const shop = today.find(s => s.start > NOW && !plan.picks[s.guid] && s.url && s !== renamed), badge = page.locator('#home i'), conflicts = await badge.textContent();
  await page.locator(`#workshops .line[data-shop="${shop.guid}"]`).click();
  const dialog = page.locator('#dlg');
  await expect(dialog.locator('h3')).toHaveText(shop.title);
  await expect(dialog.locator('[data-act]')).toHaveText(["I'll go", 'Maybe']);
  await expect(dialog.getByRole('link', {name: 'Open in the congress hub'})).toHaveAttribute('href', shop.url);
  await dialog.locator('[data-close]').click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fp-picks')))).toEqual(plan.picks);
  expect(Number(conflicts)).toBeGreaterThan(0);
  await expect(badge).toHaveText(conflicts);
});

test('only picked workshops show up in other views, and none in Pick talks', async ({app, page}) => {
  await openShops(app, page);
  const all = new Set(shops.map(s => s.guid)), named = async view => new Set((await page.locator(`#${view} :is([data-open],[data-g],[data-slot])`).evaluateAll(l => l.map(e => e.dataset.open || e.dataset.g || e.dataset.slot))).filter(g => all.has(g)));

  for (const day of [1, 2, 3, 4]) {
    const date = `2026-12-${26 + day}`;
    await app.go('calendar');
    if (day > 1) await page.locator(`#calendar .daynav [data-calday="${date}"][data-slide="1"]`).click();
    expect([...await named('calendar')].sort(), date).toEqual(ids(on(date).filter(s => plan.picks[s.guid])));

    await app.go('pick');
    const rounds = page.locator('#rounds [data-round]'), seen = [];
    for (let i = 0; i < await rounds.count(); i++) {await rounds.nth(i).click(); seen.push(...await named('pick'))}
    expect(seen, date).toEqual([]);
  }

  await app.go('conflicts');
  const count = Number(await page.locator('#home i').textContent()), decided = [];
  for (let i = 0; i < count; i++) {
    decided.push(...await named('conflicts'));
    if (count > 1) await page.locator('#cskip').click();
  }
  expect(decided.filter(g => plan.picks[g] !== 'go')).toEqual([]);
});

test('without a connection the last copy stays', async ({app, page}) => {
  await openShops(app, page);
  await page.route('**/workshops-latest.json', route => route.abort());
  await app.go('now');
  await app.reload();
  await page.locator('#tabs [data-view=workshops]').click();
  await expect(head(page)).toContainText('Could not update the workshops, showing the last copy.');
  expect(await listed(page)).toEqual(ids(today));
  // The last copy is the one from the feed, not the one that came with the app.
  await expect(fresh(page)).toHaveCount(1);
});

test.describe('a first start without a connection', () => {
  test.use({feeds: {}, plan: null});

  test('shows the workshops that came with the app', async ({app, page}) => {
    await app.open('now');
    await app.go('workshops');
    await expect(head(page)).toContainText('showing the last copy');
    expect(await listed(page)).toEqual(ids(today));
  });
});

test('the workshops are updated when the app starts on this tab', async ({app, page}) => {
  await app.open('workshops');
  expect(await listed(page)).toEqual(ids(today));
  await expect(head(page)).toContainText('Updated at 14:50.', {timeout: 3000});
});
