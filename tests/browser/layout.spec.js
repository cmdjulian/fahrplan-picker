// The header in every width, the way through the days, the calendar's marks, and what happens under the mouse.
import {events, expect, makePlan, programme, test} from './harness.js';

const DAYS = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'];
const VIEWS = ['calendar', 'pick', 'workshops', 'shuffle', 'recommendations', 'conflicts'];

test.use({inner: true, now: '2026-12-27 14:50', viewport: {width: 1207, height: 740}});

/** Changes the window and waits until the page has been laid out for it. */
async function resize(page, width, height = 740) {
  await page.setViewportSize({width, height});
  await page.waitForFunction(w => innerWidth === w, width);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** How the header looks: "words", "icons" or "bottom", and what is wrong with it. */
const header = page => page.evaluate(() => {
  const head = document.querySelector('header'), shown = e => e.offsetParent || getComputedStyle(e).position === 'fixed';
  const buttons = [...head.querySelectorAll('button')].filter(shown), rect = e => e.getBoundingClientRect(), wrong = [];
  const words = [...head.querySelectorAll('button>span')].some(e => e.offsetWidth && /[a-z]/i.test(e.textContent));
  if (new Set([...document.querySelectorAll('#tabs button')].map(b => Math.round(rect(b).top))).size !== 1) wrong.push('tabs in several rows');
  if (buttons.some(b => rect(b).right > innerWidth + 1 || rect(b).left < -1)) wrong.push('button outside');
  if (buttons.some(b => !rect(b).width || !b.querySelector('svg').getBoundingClientRect().width)) wrong.push('button without its icon');
  if (document.documentElement.scrollWidth > innerWidth) wrong.push('page scrolls sideways');
  if (innerWidth > 820) {
    // The box of the title is wider than its text.
    const text = document.createRange();
    text.selectNodeContents(head.querySelector('h1'));
    const boxes = [text, ...buttons].map(rect).filter(b => b.width);
    if (boxes.some((a, i) => boxes.some((b, j) => j > i && a.left < b.right + 3 && b.left < a.right + 3 && a.top < b.bottom && b.top < a.bottom))) wrong.push('overlap');
  }
  return {look: words ? 'words' : innerWidth <= 820 ? 'bottom' : 'icons', wrong};
});

test.describe('the header', () => {
  test('shows icons in one row in every width, and moves to the bottom once', async ({app, page}) => {
    await app.open('now');
    for (let width = 1300; width >= 600; width -= width > 830 || width <= 815 ? 5 : 1) {
      await resize(page, width);
      expect(await header(page), `${width} px`).toEqual({look: width > 820 ? 'icons' : 'bottom', wrong: []});
    }
  });

  // The Mac app's window is tiny for a moment when it starts.
  test('shows icons and not words in a window that starts tiny and grows', async ({newApp}) => {
    const app = await newApp({viewport: {width: 100, height: 60}});
    await app.open('now');
    await resize(app.page, 1207);
    await expect.poll(() => header(app.page)).toEqual({look: 'icons', wrong: []});
    await expect(app.page.locator('#title')).toBeVisible();
    await expect(app.page.locator('header button svg:visible')).toHaveCount(7);
    await expect(app.page.locator('header button span:visible')).toHaveCount(0);
  });
});

test('settings have two columns in a wide window and one on a phone', async ({app, page}) => {
  await app.open('settings');
  const columns = () => page.locator('.sets>div:visible').evaluateAll(l => new Set(l.map(e => Math.round(e.getBoundingClientRect().left))).size);
  expect(await columns()).toBe(2);
  await resize(page, 412);
  expect(await columns()).toBe(1);
});

test.describe('chosen workshops', () => {
  // By position: two maybes and one to go to among the workshops of the second day.
  const day = events(programme().workshops).filter(s => s.day === '2026-12-28' && s.end - s.start < 4 * 36e5);
  const [maybe, sure, other] = [day[2], day[8], day[20]];
  const talks = Object.fromEntries(Object.entries(makePlan().picks).filter(([g]) => events(programme().schedule).some(t => t.guid === g)));
  test.use({plan: {...makePlan(), picks: {...talks, [maybe.guid]: 'later', [sure.guid]: 'go', [other.guid]: 'later'}}});

  test('are listed under Mine, where the star switches between going and maybe', async ({app, page}) => {
    await app.open('workshops');
    await page.locator('[data-shopmode=mine]').click();
    await expect(page.locator('#workshops .mark b')).toHaveText([maybe, sure, other].sort((a, b) => a.start - b.start).map(s => s.title));
    await expect(page.locator('#workshops .head')).toContainText("1 I'll go, 2 maybe");
    const star = page.locator(`[data-star="${maybe.guid}"]`);
    await star.click();
    await expect(page.locator('#workshops .head')).toContainText("2 I'll go, 1 maybe");
    expect((await app.saved()).picks[maybe.guid]).toBe('go');
    await star.click();
    await expect(page.locator('#workshops .head')).toContainText("1 I'll go, 2 maybe");
    expect((await app.saved()).picks[maybe.guid]).toBe('later');
    await page.locator('[data-shopmode=all]').click();
    await expect(page.locator('#workshops .mark')).toHaveCount(events(programme().workshops).filter(s => s.day === '2026-12-27').length);
  });

  test('have a lane of their own in the calendar', async ({app, page}) => {
    await app.open();
    await app.X("d => {pos.day = d; save(); go('calendar')}", '2026-12-28');
    await expect(page.locator('b.lane', {hasText: 'workshops'})).toHaveCount(1);
    for (const s of [maybe, sure, other]) await expect(page.locator(`.lane [data-open="${s.guid}"]`)).toHaveCount(1);
  });
});

test('in the calendar only talks I go to have a border, and only those for later a bookmark', async ({app, page}) => {
  await app.open();
  for (const day of DAYS) {
    await app.X("d => {pos.day = d; save(); go('calendar')}", day);
    const tiles = await page.locator('.lane .ev').evaluateAll(l => l.map(e => ({
      go: e.classList.contains('go'), later: e.classList.contains('later'), border: getComputedStyle(e).boxShadow !== 'none', flag: !!e.querySelector('.flag'),
    })));
    expect(tiles.filter(t => t.go).length).toBeGreaterThan(0);
    expect(tiles.filter(t => t.later).length).toBeGreaterThan(0);
    expect(tiles.filter(t => t.border !== t.go || t.flag !== t.later)).toEqual([]);
  }
});

test('times in talks with a conflict are readable', async ({app, page}) => {
  await app.open();
  await app.X("d => {pos.day = d; save(); go('calendar')}", '2026-12-28');
  const times = page.locator('.me .ev.hit.go small');
  expect(await times.count()).toBeGreaterThan(1);
  for (const time of await times.all()) await expect(time).toHaveCSS('color', 'rgb(11, 20, 11)');
});

test('a window has one cross, which stays in its corner while scrolling and closes it', async ({app, page}) => {
  await app.open();
  await app.X('() => showTalk(talks.toSorted((a, b) => b.desc.length - a.desc.length)[0].guid)');
  const cross = page.locator('#dlg .x');
  await expect(cross).toHaveCount(1);
  await expect(page.locator('#dlg').getByRole('button', {name: 'Close', exact: true})).toHaveCount(1);
  await page.locator('#dlg .fold').click();
  await page.evaluate(() => {document.getElementById('dlg').scrollTop = 400});
  expect(await page.evaluate(() => document.getElementById('dlg').scrollTop)).toBe(400);
  const [x, box] = [await cross.boundingBox(), await page.locator('#dlg').boundingBox()];
  expect(x.y).toBeGreaterThanOrEqual(box.y - 10);
  expect(x.y).toBeLessThan(box.y + 40);
  expect(x.x + x.width).toBeLessThanOrEqual(box.x + box.width + 2);
  await cross.click();
  await expect(page.locator('#dlg')).toBeHidden();
});

for (const view of VIEWS) test(`the way through the days: ${view}`, async ({app, page}) => {
  await app.open(view);
  const nav = page.locator(`#${view} .daynav`), shown = nav.locator('.dayno');
  // Only days with a conflict can be reached there. This plan has one on each day.
  const first = Number((await shown.textContent()).replace('Day ', ''));
  await nav.locator('.go').last().click();
  await expect(shown).toHaveText(`Day ${first + 1}`);
  await nav.locator('.go').first().click();
  await expect(shown).toHaveText(`Day ${first}`);
  await nav.locator('.name').click();
  const list = page.locator('#dlg .daylist button');
  await expect(list).toHaveCount(4);
  await list.last().click();
  await expect(page.locator('#dlg')).toBeHidden();
  await expect(shown).toHaveText('Day 4');
  await expect(nav.locator('.stack>span:not(.off)')).toHaveText('Wednesday 30 December');
  await expect(nav.locator('.go').last()).toBeDisabled();
});

for (const view of VIEWS) test(`the arrows next to the date stay where they are on every day: ${view}`, async ({app, page}) => {
  await app.open(view);
  for (const width of [1207, 900, 412, 360, 320]) {
    await resize(page, width, 800);
    const places = {};
    for (const day of DAYS) {
      await app.X('d => {pos.day = recDay = shopDay = d; pos.round = 0; pos.cur = null; cpos = Math.max(0, clashGroups().findIndex(g => g[0].day === d)); render()}', day);
      const {no, left, outside, arrow} = await page.evaluate(v => {
        const nav = document.querySelector(`#${v} .daynav`), x = e => Math.round(e.getBoundingClientRect().left * 2) / 2;
        const parts = [...nav.children, ...nav.querySelectorAll('.stack, .name>svg, .dayno'), ...(v === 'calendar' ? document.querySelectorAll('#cal .grid>b') : [])];
        return {
          no: nav.querySelector('.dayno').textContent, left: parts.map(x).join(' '),
          outside: [...nav.children].some(e => e.getBoundingClientRect().left < 0 || e.getBoundingClientRect().right > innerWidth), arrow: nav.querySelector('.name>svg').getBoundingClientRect().width,
        };
      }, view);
      expect(outside, `${width} px, ${no}: something is outside`).toBe(false);
      expect(arrow, `${width} px, ${no}: width of the small arrow`).toBeGreaterThanOrEqual(14);
      places[no] = left;
    }
    expect(Object.keys(places)).toEqual(['Day 1', 'Day 2', 'Day 3', 'Day 4']);
    expect(new Set(Object.values(places)).size, `${width} px: ${JSON.stringify(places)}`).toBe(1);
  }
});

test('the date fits into one line on small phones', async ({app, page}) => {
  await app.open('calendar');
  for (const width of [412, 360, 320]) {
    await resize(page, width, 860);
    for (const day of DAYS) {
      await app.X('d => {pos.day = d; save(); render()}', day);
      const wrong = await page.evaluate(() => {
        const nav = document.querySelector('#calendar .daynav'), name = nav.querySelector('.name');
        return {nav: nav.scrollWidth > innerWidth, name: name.scrollWidth > name.clientWidth + 1, lines: name.getBoundingClientRect().height >= 60, page: document.documentElement.scrollWidth > innerWidth};
      });
      expect(wrong, `${width} px, ${day}`).toEqual({nav: false, name: false, lines: false, page: false});
    }
  }
  await expect(page.locator('#tabs [data-view=ratings]')).toBeVisible();
});

test.describe('the mouse', () => {
  /** What the names of the header's icons look like. They are drawn by ::after. */
  const labels = page => page.locator('body>header button').evaluateAll(l => l.map(b => getComputedStyle(b, '::after')).filter(s => s.content !== 'none' && s.opacity !== '0').length);

  for (const width of [1207, 824]) test(`over an icon shows its name inside the window at ${width} px`, async ({app, page}) => {
    await app.open('now');
    await resize(page, width);
    for (const button of await page.locator('body>header button:visible').all()) {
      const look = () => button.evaluate(b => {const {backgroundColor, color, borderColor} = getComputedStyle(b); return [backgroundColor, color, borderColor].join()});
      await page.mouse.move(600, 500);
      await expect(button).not.toHaveClass(/over/);
      const before = await look(), name = await button.getAttribute('data-tip') ?? await button.getAttribute('aria-label');
      await button.hover();
      await expect(button).toHaveClass(/over/);
      expect(await look(), name).not.toBe(before);
      const label = await button.evaluate(b => {
        const s = getComputedStyle(b, '::after'), box = b.getBoundingClientRect(), pad = s.boxSizing === 'border-box' ? 0 : parseFloat(s.paddingLeft) * 2, w = parseFloat(s.width) + pad;
        const left = b.id === 'gear' ? box.right - w : box.left + box.width / 2 - w / 2;
        return {text: s.content, opacity: s.opacity, visibility: s.visibility, inside: left >= 0 && left + w <= innerWidth};
      });
      expect(label).toMatchObject({opacity: '1', visibility: 'visible', inside: true});
      // WebKit reports the attr() and not its value.
      expect([JSON.stringify(name), 'attr(aria-label)', 'attr(data-tip)']).toContain(label.text);
      expect(await labels(page)).toBe(1);
    }
  });

  test('over a tab at the bottom shows no name', async ({app, page}) => {
    await app.open('now');
    await resize(page, 700);
    for (const button of await page.locator('body>header button:visible').all()) {
      await button.hover();
      expect(await button.evaluate(b => getComputedStyle(b, '::after').content)).toBe('none');
    }
  });

  test('marks a talk in the calendar, and nothing once it has left the window', async ({app, page}) => {
    await app.open('calendar');
    const tile = page.locator('.me .ev').first();
    await tile.hover();
    await expect(tile).toHaveClass(/over/);
    await page.evaluate(() => self.hoverAt());
    await expect(page.locator('.over')).toHaveCount(0);
  });

  test('leaves nothing marked behind after a click', async ({app, page}) => {
    await app.open('now');
    const tab = page.locator('#tabs [data-view=calendar]');
    await tab.hover();
    expect(await labels(page)).toBe(1);
    await tab.click();
    expect(await app.view()).toBe('calendar');
    await page.mouse.move(600, 500);
    await expect(tab).not.toHaveClass(/over/);
    expect(await labels(page)).toBe(0);
    await page.evaluate(() => self.hoverAt());
    await expect(page.locator('.over')).toHaveCount(0);
  });

  // The window of the Mac app passes on clicks but no movement: the app reports that with hoverAt. The browser's own
  // :hover never hears that the mouse is gone, so a rule with it would stay on after a click.
  test('is never followed with :hover', async ({app, page}) => {
    await app.open();
    const rules = await page.evaluate(() => {
      const all = list => [...list].flatMap(r => [...(r.selectorText ? [r.selectorText] : []), ...(r.cssRules ? all(r.cssRules) : [])]);
      return [...document.styleSheets].flatMap(s => all(s.cssRules));
    });
    expect(rules.length).toBeGreaterThan(100);
    expect(rules.filter(r => r.includes(':hover'))).toEqual([]);
  });
});

test('a tap never marks anything', async ({newApp}) => {
  const phone = await newApp({viewport: {width: 412, height: 860}, hasTouch: true, isMobile: true});
  await phone.open('now');
  await phone.page.locator('#tabs [data-view=calendar]').tap();
  await expect.poll(() => phone.view()).toBe('calendar');
  await expect(phone.page.locator('.over')).toHaveCount(0);
  await phone.page.locator('#calendar .daynav .go').last().tap();
  await expect(phone.page.locator('#calendar .dayno')).toHaveText('Day 2');
  await expect(phone.page.locator('.over')).toHaveCount(0);
});

for (const width of [1440, 900, 821]) test(`the calendar has no scroll area of its own, and date and rooms stay in sight: ${width} px`, async ({app, page}) => {
  await page.setViewportSize({width, height: 800});
  await app.open('calendar');
  const look = () => page.evaluate(() => {
    const place = e => {const {top, bottom, left, right} = e.getBoundingClientRect(); return {top, bottom, left, right}};
    return {
      areas: [...document.querySelectorAll('main, main *')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && e.checkVisibility()).map(e => e.id || e.className),
      sideways: document.documentElement.scrollWidth > innerWidth, y: scrollY, date: place(document.querySelector('#calendar .daynav')), rooms: [...document.querySelectorAll('#cal .grid>b')].map(place),
    };
  });
  expect(await look()).toMatchObject({areas: [], sideways: false, y: 0});
  // The mouse may be anywhere, on the calendar or next to it.
  for (const x of [width / 2, 3]) {
    const before = (await look()).y;
    await page.mouse.move(x, 500);
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await look()).y).toBeGreaterThan(before + 300);
    // Some browsers scroll smoothly, so this waits until the page stands still.
    await page.evaluate(() => new Promise(done => {
      let last = scrollY, still = 0;
      const step = () => {still = scrollY === last ? still + 1 : 0; last = scrollY; if (still > 20) done(); else requestAnimationFrame(step)};
      step();
    }));
  }
  const {date, rooms} = await look();
  expect(date.top).toBe(0);
  for (const room of rooms) {expect(Math.abs(room.top - date.bottom)).toBeLessThan(1); expect(room.right).toBeLessThanOrEqual(width)}
  // Changing a pick draws the calendar again and must not move it.
  const y = (await look()).y;
  await app.X('()=>render()');
  expect((await look()).y).toBe(y);
});

test('an address with a view does not scroll the header away', async ({app, page}) => {
  await page.setViewportSize({width: 1100, height: 700});
  await app.open('calendar');
  for (const view of ['workshops', 'calendar', 'settings']) {
    await page.evaluate(v => { location.hash = v; }, view);
    await expect(page.locator(`#${view}`)).toBeVisible();
    expect(await page.evaluate(() => scrollY), view).toBe(0);
  }
});
