// Swiping between the tabs on a phone.
import {expect, makePlan, test} from './harness.js';

const TABS = ['now', 'calendar', 'pick', 'workshops', 'ratings'];
test.use({viewport: {width: 412, height: 892}, hasTouch: true, isMobile: true, inner: true});

const left = app => app.swipe(330, 80), right = app => app.swipe(80, 330);
/** The list is drawn again when the update arrives. A finger that is just coming down on it then loses its hold. */
const shopsUpdated = page => expect(page.locator('#workshops .head')).toContainText('Updated at');
const deck = page => page.locator('#deck');

/** Moves the cards at once, and waits until the page has heard of it. */
const scrollDeck = (page, x) => deck(page).evaluate(async (d, x) => {
  d.style.scrollBehavior = 'auto';
  d.scrollLeft = x;
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
}, x);

/** Opens a round with several talks at once, and returns a height on the screen that lies on its cards. */
async function manyTalks(app, page) {
  await app.open('pick');
  await page.locator(`[data-round="${await app.X('()=>day().rounds.findIndex(r=>r.length>2)')}"]`).click();
  await expect(page.locator('#rtitle')).toHaveText(/ talks at once$/);
  await scrollDeck(page, 0);
  return (await deck(page).boundingBox()).y + 150;
}

test('there are five tabs', async ({app, page}) => {
  await app.open();
  expect(await page.locator('#tabs button:visible').evaluateAll(l => l.map(b => b.dataset.view))).toEqual(TABS);
});

test('swiping walks through the tabs and stops at both ends', async ({app, page}) => {
  await app.open('calendar');
  await right(app);
  await expect.poll(() => app.view()).toBe('now');
  await right(app);
  expect(await app.view()).toBe('now');
  // Low on the screen, below the cards of Pick talks.
  for (const tab of TABS.slice(1)) {
    await app.swipe(330, 80, {y: 820});
    await expect.poll(() => app.view()).toBe(tab);
    await expect(page.locator(`#tabs [data-view=${tab}]`)).toHaveAttribute('aria-current', 'true');
    if (tab === 'workshops') await shopsUpdated(page);
  }
  await left(app);
  expect(await app.view()).toBe('ratings');
  for (const tab of TABS.slice(0, -1).reverse()) {
    await app.swipe(80, 330, {y: 820});
    await expect.poll(() => app.view()).toBe(tab);
  }
});

test('the next tab follows the finger', async ({app, page}) => {
  await app.open();
  await app.swipe(330, 150, {hold: async () => {
    // The browser may hand over the last movement a moment later.
    await expect.poll(() => page.evaluate(() => ['now', 'calendar'].map(v => document.getElementById(v).getBoundingClientRect().left))).toEqual([-180, 412 - 180]);
  }});
  await expect.poll(() => app.view()).toBe('calendar');
});

test('swiping to the calendar shows the current time', async ({app, page}) => {
  await app.open();
  await left(app);
  await expect.poll(() => app.view()).toBe('calendar');
  const place = await page.evaluate(() => {
    const line = document.querySelector('#calendar .nl').getBoundingClientRect(), view = document.getElementById('calendar').getBoundingClientRect();
    return (line.top - view.top) / view.height;
  });
  expect(place).toBeGreaterThan(.4);
  expect(place).toBeLessThan(.6);
});

test('a swipe on the cards of a round does not change the tab', async ({app, page}) => {
  const y = await manyTalks(app, page);
  await app.swipe(330, 120, {y});
  expect(await app.view()).toBe('pick');
});

test('a swipe on the cards of a round scrolls them', async ({app, page, browserName}) => {
  test.skip(browserName === 'webkit', 'Playwright has no real touches in WebKit, so nothing scrolls natively.');
  const y = await manyTalks(app, page);
  await app.swipe(330, 120, {y});
  await expect.poll(() => deck(page).evaluate(d => d.scrollLeft)).toBeGreaterThan(50);
  expect(await app.view()).toBe('pick');
});

test('a swipe on the last card goes on to Workshops', async ({app, page}) => {
  const y = await manyTalks(app, page);
  await scrollDeck(page, 1e5);
  expect(await deck(page).evaluate(d => d.scrollLeft)).toBeGreaterThan(50);
  await app.swipe(330, 80, {y});
  await expect.poll(() => app.view()).toBe('workshops');
});

test('views without a tab cannot be swiped away', async ({app, page}) => {
  await app.open();
  await page.locator('#gear').click();
  await expect.poll(() => app.view()).toBe('settings');
  await right(app);
  expect(await app.view()).toBe('settings');
  await left(app);
  expect(await app.view()).toBe('settings');
});

test('a small nudge does nothing', async ({app}) => {
  await app.open('calendar');
  for (const [from, to] of [[300, 270], [270, 300]]) {
    await app.swipe(from, to);
    expect(await app.view()).toBe('calendar');
  }
});

test('moving up or down does not change the tab', async ({app}) => {
  await app.open('workshops');
  for (const [from, to, y, dy] of [[300, 200, 300, 400], [200, 300, 700, -400]]) {
    await app.swipe(from, to, {y, dy});
    expect(await app.view()).toBe('workshops');
  }
});

test('the back button returns to the view before', async ({app, page}) => {
  await app.open();
  await page.locator('#gear').click();
  await page.locator('#tabs [data-view=workshops]').click();
  await shopsUpdated(page);
  await left(app);
  await expect.poll(() => app.view()).toBe('ratings');
  for (const view of ['workshops', 'settings', 'now']) {
    await page.goBack();
    await expect.poll(() => app.view()).toBe(view);
  }
});

test('swiping leaves no traces on the page or in the plan', async ({app, page}) => {
  await app.open();
  await left(app);
  await expect.poll(() => app.view()).toBe('calendar');
  await app.swipe(300, 270);
  await right(app);
  await expect.poll(() => app.view()).toBe('now');
  const traces = await page.evaluate(() => [...document.querySelectorAll('main>section')].filter(s => s.className || s.style.cssText).map(s => s.id));
  expect(traces).toEqual([]);
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('main')].map(e => e.scrollWidth))).toEqual([412, 412]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fp-picks')))).toEqual(makePlan().picks);
});

test('a plan that arrives during a swipe does not leave a view out of place', async ({app, page, server}) => {
  // A first start on this device: Pick talks is shown until the plan is there.
  await app.open();
  await page.evaluate(() => localStorage.clear());
  let release;
  const wait = new Promise(done => {release = done});
  await page.route('**/picks.json', async route => {await wait; await route.continue()});
  await page.goto(`${server.url}/`);
  await expect.poll(() => app.view()).toBe('pick');
  await app.swipe(330, 80, {y: 820, hold: async () => {
    release();
    await expect.poll(() => app.X('()=>Object.keys(picks).length')).toBeGreaterThan(0);
  }});
  // The plan makes Today the first tab, and the finished swipe leads on from Pick talks.
  await expect.poll(() => app.view()).toBe('workshops');
  expect(await page.evaluate(() => [...document.querySelectorAll('main>section')].filter(e => e.style.cssText || !e.hidden).map(e => e.id))).toEqual(['workshops']);
});
