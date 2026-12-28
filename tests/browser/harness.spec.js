// Shows every part of the harness once, and makes sure that the harness itself does what it promises.
import {readFileSync} from 'node:fs';
import {at, events, expect, feed, makePlan, programme, test} from './harness.js';
import {withInner} from './server.js';

test('starts on Today with the plan', async ({app, page, server}) => {
  await app.open();
  expect(await app.view()).toBe('now');
  await expect(page.locator('#now .clash')).toBeVisible();
  await app.go('plan');
  await expect(page.locator('#plan .line')).toHaveCount(Object.keys(makePlan().picks).length + 2);
  expect(server.log()).toContain('GET /schedule.json');
});

test.describe('a first start', () => {
  test.use({plan: null});

  test('has no plan', async ({app, page}) => {
    await app.open();
    expect(await app.view()).toBe('pick');
    const before = await app.saved();
    expect(before).toBeNull();
    await page.locator('#deck [data-act=go]').first().click();
    expect(Object.values((await app.saved()).picks)).toEqual(['go']);
  });
});

test.describe('inside the page', () => {
  test.use({inner: true, now: '2026-12-28 16:40', plan: makePlan({rated: '2026-12-28 15:00'})});

  test('app.X reaches inner functions, and the clock stands still', async ({app, page, server}) => {
    await app.open('calendar');
    expect(await app.X('()=>clock(Date.now())')).toBe('16:40');
    expect(await app.X('d=>going(d).length', '2026-12-28')).toBeGreaterThan(5);
    await app.X("()=>{const t=talks.find(t=>!picks[t.guid]&&t.start>Date.now());self.K=t.guid;choose(t.guid,'later')}");
    const guid = await page.evaluate(() => self.K);
    expect((await app.saved()).picks[guid]).toBe('later');
    await app.setNow('2026-12-29 12:00');
    expect(await app.X('()=>clock(Date.now())')).toBe('12:00');
    await app.reload();
    expect(server.picks().picks[guid]).toBe('later');
  });
});

test.describe('a changed schedule', () => {
  const plan = makePlan(), mine = events(programme().schedule).find(t => plan.picks[t.guid] === 'go' && t.start > at('2026-12-28 09:00'));
  const shop = events(programme().workshops).find(s => s.day === '2026-12-27' && s.end > at('2026-12-27 14:50'));
  const change = e => e.guid === mine.guid || e.guid === shop.guid ? {...e, title: `RENAMED ${e.title}`} : e;
  test.use({plan, feeds: {schedule: feed(change), workshops: feed(change)}});

  test('shows the news window, which can be closed', async ({app, page}) => {
    await app.open();
    await expect(page.locator('#dlg')).toContainText(`New title: RENAMED ${mine.title}`);
    await app.closeNews();
    await page.locator('#tabs [data-view=workshops]').click();
    await expect(page.locator('#workshops .head')).toContainText('Updated at 14:50');
    await expect(page.locator('#workshops .line b', {hasText: 'RENAMED'})).toHaveCount(1);
  });
});

test.describe('a running clock', () => {
  test.use({clock: 'running'});

  test('redraws Today every half minute', async ({app, page}) => {
    await app.open();
    await page.evaluate(() => {document.querySelector('#now .board').dataset.old = '1'});
    await page.clock.runFor(31_000);
    await expect(page.locator('#now .board')).not.toHaveAttribute('data-old', '1');
  });
});

test('swiping on a phone, in a context of its own', async ({newApp}) => {
  const phone = await newApp({viewport: {width: 412, height: 892}, hasTouch: true, isMobile: true});
  await phone.open();
  await phone.swipe(330, 80);
  await expect.poll(() => phone.view()).toBe('calendar');
  await phone.swipe(80, 330, {y: 820});
  await expect.poll(() => phone.view()).toBe('now');
  await phone.swipe(300, 270);
  expect(await phone.view()).toBe('now');
});

test('the internet is out of reach', async ({app, page}) => {
  await app.open();
  expect(await page.evaluate(() => fetch('https://example.org/').then(() => 'reached', () => 'blocked'))).toBe('blocked');
  expect(app.outside.splice(0)).toEqual(['https://example.org/']);
});

for (const clock of ['fixed', 'running']) test.describe(`errors with a ${clock} clock`, () => {
  test.use({clock});

  test('are noticed, also in timers', async ({app, page}) => {
    await app.open();
    await page.evaluate(() => {
      setTimeout(() => {throw Error('timer')}, 20);
      requestAnimationFrame(() => {throw Error('frame')});
      Promise.reject(Error('promise'));
    });
    await expect.poll(() => app.errors.map(e => e.replace('Error: ', '')).sort()).toEqual(['frame', 'promise', 'timer']);
    app.errors.splice(0);
  });
});

test('the test data is stable', () => {
  expect(makePlan()).toEqual(makePlan());
  const kinds = Object.values(makePlan().picks);
  expect(kinds.length).toBeGreaterThanOrEqual(65);
  expect(new Set(kinds)).toEqual(new Set(['go', 'later']));
});

test('a page without the place for app.X is refused', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  expect(html).not.toContain('self.X=');
  expect(withInner(html)).toContain('self.X=');
  expect(() => withInner(html.replace('const meter=(', 'const gauge=('))).toThrow('0 times instead of once');
});
