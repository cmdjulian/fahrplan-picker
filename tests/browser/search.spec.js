// The search window: words, typos, regular expressions, filters, keyboard and phone.
import {events, expect, makePlan, programme, test} from './harness.js';

test.use({inner: true, now: '2026-12-27 14:50', viewport: {width: 1180, height: 860}});

const type = (page, text) => page.locator('#q').fill(text);
/** The number of results the page claims to have. */
const count = async page => {
  const line = page.locator('#found > .dim');
  await expect(line).toHaveText(/^\d+ results?/);
  return parseInt(await line.textContent(), 10);
};
const results = n => `${n} ${n === 1 ? 'result' : 'results'}`;
const openSearch = async (app, page) => {await app.open('now'); await page.keyboard.press('/'); await expect(page.locator('#q')).toBeFocused()};

test('"/" and Ctrl or Cmd with K open it with the cursor in the field, Escape and a click outside close it', async ({app, page}) => {
  await openSearch(app, page);
  const behind = () => page.evaluate(() => document.querySelector('main').inert);
  expect(await behind()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#finder')).toBeHidden();
  expect(await behind()).toBe(false);
  for (const key of ['Control+k', 'Meta+k']) {
    await page.keyboard.press(key);
    await expect(page.locator('#q')).toBeFocused();
    await page.mouse.click(20, 840);
    await expect(page.locator('#finder')).toBeHidden();
  }
});

test('"Match whole word" finds only the word itself, by click and with Alt+W', async ({app, page}) => {
  await openSearch(app, page);
  await type(page, 'rust');
  const all = await count(page);
  await page.locator('[data-qmode=word]').click();
  const whole = await app.X('() => every().filter(t => FIELDS(t).some(x => x && /(^|[^\\p{L}\\p{N}_])rust($|[^\\p{L}\\p{N}_])/iu.test(x))).length');
  expect(whole).toBeGreaterThan(0);
  expect(all).toBeGreaterThan(whole);
  await expect(page.locator('#found > .dim')).toHaveText(results(whole));
  const marks = await page.locator('#found mark').allTextContents();
  expect(marks.length).toBeGreaterThan(0);
  expect(new Set(marks.map(x => x.toLowerCase()))).toEqual(new Set(['rust']));
  await expect(page.locator('#q')).toBeFocused();
  await page.keyboard.press('Alt+w');
  await expect(page.locator('#found > .dim')).toHaveText(results(all));
});

test('small typos still find something, unless the case has to match', async ({app, page}) => {
  await openSearch(app, page);
  for (const [typo, word] of [['survelliance', /surveillance/i], ['satelite', /satellite/i]]) {
    await type(page, typo);
    await expect(page.locator('#found > .dim')).toHaveText(/^[1-9]\d* results? for similar words: /);
    expect((await page.locator('#found mark.like').allTextContents()).some(x => word.test(x))).toBe(true);
  }
  await page.locator('[data-qmode=exact]').click();
  await expect(page.locator('#found > .dim')).toHaveText('0 results');
});

test('nonsense finds nothing', async ({app, page}) => {
  await openSearch(app, page);
  await type(page, 'xqzvwk');
  await expect(page.locator('#found > .dim')).toHaveText('0 results');
  await expect(page.locator('#found .hit')).toHaveCount(0);
});

test('hits in the title come first', async ({app, page}) => {
  await openSearch(app, page);
  await type(page, 'privacy');
  const {schedule, workshops} = programme(), titles = [...events(schedule), ...events(workshops)].filter(t => /privacy/i.test(t.title)).length;
  expect(titles).toBeGreaterThan(0);
  expect(await count(page)).toBeGreaterThan(titles);
  const shown = await page.locator('#found .hit b').allTextContents();
  expect(shown.slice(0, titles).filter(t => !/privacy/i.test(t))).toEqual([]);
});

test('regular expressions work, and one that is not finished is explained', async ({app, page}) => {
  await openSearch(app, page);
  await page.locator('[data-qmode=regex]').click();
  await type(page, '\\bsatellit|rust\\b');
  const want = await app.X('() => every().filter(t => FIELDS(t).some(x => x && /\\bsatellit|rust\\b/i.test(x))).length');
  expect(want).toBeGreaterThan(0);
  await expect(page.locator('#found > .dim')).toHaveText(results(want));
  await type(page, '(rust|');
  await expect(page.locator('#found')).toContainText('not complete or not valid yet');
});

test('special characters are ordinary text in a plain search', async ({app, page}) => {
  await openSearch(app, page);
  for (const text of ['c++ (x', '[a-z]+', '.*', '\\']) {
    await type(page, text);
    const want = await app.X("q => every().filter(t => q.toLowerCase().split(' ').every(w => FIELDS(t).some(x => x && x.toLowerCase().includes(w)))).length", text);
    await expect(page.locator('#found > .dim')).toHaveText(results(want));
  }
});

test('the arrow keys and Enter open a result, and Escape leads back to the list', async ({app, page}) => {
  await openSearch(app, page);
  await type(page, 'security');
  const second = page.locator('#found .hit').nth(1), title = await second.locator('b').textContent();
  await page.keyboard.press('ArrowDown');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dlg h3')).toHaveText(title);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dlg')).toBeHidden();
  await expect(page.locator('#finder')).toBeVisible();
  await expect(second).toBeVisible();
});

test('the star adds a talk without leaving the search, and Undo can be reached above it', async ({app, page}) => {
  await openSearch(app, page);
  const {guid, title} = await app.X('() => {const {guid, title} = talks.find(t => !picks[t.guid] && t.start > Date.now() && clashes(t).length); return {guid, title}}');
  await type(page, `"${title.replaceAll('"', '')}"`);
  await page.locator(`#found [data-star="${guid}"]`).click();
  await expect(page.locator('#toast')).toContainText('Overlaps');
  await expect(page.locator('#finder')).toBeVisible();
  expect((await app.saved()).picks[guid]).toBe('go');
  await page.locator('#undo').click();
  await expect(page.locator(`#found [data-star="${guid}"]`)).toHaveAttribute('aria-pressed', 'false');
  expect((await app.saved()).picks).toEqual(makePlan().picks);
});

test('every filter shows exactly what it says', async ({app, page}) => {
  await openSearch(app, page);
  await page.locator('#filterbtn').click();
  for (const [name, value, rule] of [
    ['kind', 'shop', 't.shop'], ['kind', 'talk', '!t.shop'], ['rec', 'no', 't.norec'], ['rec', 'yes', '!t.norec'],
    ['mine', 'go', "picks[t.guid]==='go'"], ['mine', 'later', "picks[t.guid]==='later'"], ['mine', 'none', '!picks[t.guid]'],
    ['lang', 'de', "t.lang==='de'"], ['day', '2026-12-29', "t.day==='2026-12-29'"], ['track', 'Science', "t.track==='Science'"],
    ['room', 'fork', "t.room==='fork'"], ['time', 'next', 't.end>Date.now()'],
  ]) await test.step(`${name}: ${value}`, async () => {
    await page.locator(`[data-filter=${name}]`).selectOption(value);
    const want = await app.X(`() => every().filter(t => ${rule}).length`);
    expect(want).toBeGreaterThan(0);
    await expect(page.locator('#found > .dim')).toHaveText(results(want));
    await page.locator(`[data-filter=${name}]`).selectOption('');
  });
});

test('active filters are counted, and shown as chips that remove them', async ({app, page}) => {
  await openSearch(app, page);
  await page.locator('#filterbtn').click();
  await page.locator('[data-filter=kind]').selectOption('shop');
  await page.locator('[data-filter=day]').selectOption('2026-12-28');
  const day = events(programme().workshops).filter(s => s.day === '2026-12-28').length;
  await expect(page.locator('#found > .dim')).toHaveText(results(day));
  await page.locator('#filterbtn').click();
  await expect(page.locator('#filterbtn i')).toHaveText('2');
  const chips = page.locator('#chips .on');
  await expect(chips).toHaveCount(2);
  await chips.first().click();
  await expect(chips).toHaveCount(1);
  await chips.first().click();
  await expect(chips).toHaveCount(0);
  await expect(page.locator('#filterbtn i')).toBeHidden();
});

test('earlier searches are offered again', async ({app, page}) => {
  await openSearch(app, page);
  await type(page, 'privacy');
  await page.keyboard.press('Escape');
  // Chromium takes the cursor out of the hidden field with the next frame. Until then "/" is text.
  await expect(page.locator('#q')).not.toBeFocused();
  await page.keyboard.press('/');
  await type(page, '');
  await page.locator('#chips [data-ask="privacy"]').click();
  await expect(page.locator('#q')).toHaveValue('privacy');
  expect(await count(page)).toBeGreaterThan(0);
});

test.describe('on a small phone', () => {
  test.use({viewport: {width: 360, height: 740}, hasTouch: true, isMobile: true, deviceScaleFactor: 2});

  test('nothing overflows, and the back key closes the search', async ({app, page}) => {
    await app.open('now');
    await page.locator('#find').click();
    await type(page, 'hacking');
    expect(await count(page)).toBeGreaterThan(0);
    const outside = () => page.evaluate(() => [...document.querySelectorAll('.bar>*, #filters:not([hidden]) select, #found .hit')].filter(e => {
      const {left, right} = e.getBoundingClientRect();
      return left < 0 || right > innerWidth;
    }).map(e => e.outerHTML.slice(0, 80)));
    expect(await outside()).toEqual([]);
    await page.locator('#filterbtn').click();
    await expect(page.locator('#filters')).toBeVisible();
    expect(await outside()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.evaluate(() => self.pickerBack())).toBe(true);
    await expect(page.locator('#finder')).toBeHidden();
    expect(await app.view()).toBe('now');
  });

  test('it answers quickly on a slow processor', async ({app, page, browserName}) => {
    test.skip(browserName !== 'chromium', 'Only Chromium can slow down the processor');
    await app.open('now');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
    // The best of several runs, so that other work on the computer does not count.
    const ms = await app.X(`() => Object.fromEntries(['rust', 'security', 'satelite', 'kubernets cloud'].map(q => {
      query.q = q;
      return [q, Math.min(...Array.from({length: 8}, () => {const from = performance.now(); found(); return performance.now() - from}))];
    }))`);
    for (const [q, time] of Object.entries(ms)) {
      expect(time, q).toBeGreaterThan(0);
      expect(time, q).toBeLessThan(120);
    }
  });
});
