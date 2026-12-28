// A walk through the app on a phone in the middle of the first day.
import {at, events, expect, makePlan, programme, test} from './harness.js';

const VIEWS = ['now', 'calendar', 'pick', 'workshops', 'ratings', 'conflicts', 'settings', 'plan', 'shuffle', 'recommendations'];
const plan = makePlan(), talks = events(programme().schedule), sunday = talks.filter(t => t.day === '2026-12-27');

// A talk later today with at least two others at the same time.
const beside = t => sunday.filter(o => o !== t && o.start < t.end && t.start < o.end);
const talk = sunday.find(t => t.start > at('2026-12-27 15:00') && beside(t).length > 1);

test.use({viewport: {width: 412, height: 892}, hasTouch: true});

test.describe('while time goes on', () => {
  test.use({clock: 'running'});

  test('"How was it?" stays open when Today redraws itself', async ({app, page}) => {
    await app.open();
    expect(await app.view()).toBe('now');
    await page.getByText('How was it?', {exact: false}).first().click();
    const answers = page.locator('#now [data-fold=ask] [data-mood=up]');
    await expect(answers.first()).toBeVisible();
    // Today waits with its redraw as long as something in it has the focus.
    await page.evaluate(() => {document.activeElement.blur(); document.querySelector('#now .board').dataset.old = '1'});
    await page.clock.runFor(31_000);
    await expect(page.locator('#now .board')).not.toHaveAttribute('data-old', '1');
    await expect(answers.first()).toBeVisible();
  });
});

test('the calendar opens with the current time in the middle', async ({app, page}) => {
  await app.open();
  await page.locator('#tabs [data-view=calendar]').click();
  const place = await page.evaluate(() => {
    const line = document.querySelector('#calendar .nl').getBoundingClientRect(), view = document.getElementById('calendar').getBoundingClientRect();
    return (line.top - view.top) / view.height;
  });
  expect(place).toBeGreaterThan(.4);
  expect(place).toBeLessThan(.6);
});

for (const width of [412, 360]) test.describe(`${width} px wide`, () => {
  test.use({viewport: {width, height: 760}});

  test('no view can be moved sideways', async ({app, page}) => {
    await app.open();
    for (const view of VIEWS) {
      await app.go(view);
      // Everything that may be wider than the screen, except for lists that are meant to scroll sideways.
      const wide = await page.evaluate(v => [document.documentElement, document.getElementById(v), document.getElementById('cal')]
        .filter(e => e?.checkVisibility() && e.scrollWidth > innerWidth).map(e => `${e.id || 'page'}: ${e.scrollWidth}`), view);
      expect(wide, view).toEqual([]);
    }
  });
});

test('a tap on a talk in the calendar opens it, and leads to others at the same time', async ({app, page}) => {
  await app.open('calendar');
  const others = beside(talk), dialog = page.locator('#dlg');
  await page.locator(`.lane [data-open="${talk.guid}"]`).tap();
  await expect(dialog.locator('h3')).toHaveText(talk.title);
  const alternatives = dialog.locator('[data-alt]');
  expect((await alternatives.evaluateAll(l => l.map(b => b.dataset.alt))).sort()).toEqual(others.map(t => t.guid).sort());
  await dialog.locator(`[data-alt="${others[0].guid}"]`).click();
  await expect(dialog.locator('h3')).toHaveText(others[0].title);
  await dialog.getByRole('button', {name: 'Close'}).click();
  await expect(dialog).toBeHidden();
});

test.describe('"Plan this day"', () => {
  test.beforeEach(async ({app, page}) => {
    await app.open('calendar');
    await page.getByRole('button', {name: 'Plan this day'}).click();
  });

  test('offers four ways to go on', async ({page}) => {
    await expect(page.locator('#dlg .menu button')).toHaveText([/^Shuffle my day/, /^Suggest talks/, /^Find time for lunch/, /^Add a break/]);
  });

  test('suggests talks for the day of the calendar', async ({app, page}) => {
    await page.locator('#dlg [data-sug]').click();
    await expect.poll(() => app.view()).toBe('recommendations');
    await expect(page.locator('#recommendations h2').first()).toHaveText('Your Sunday');
  });

  test('opens the form for a break', async ({page}) => {
    await page.locator('#dlg #addbreak').click();
    await expect(page.locator('#dlg #bstart')).toBeVisible();
    await expect(page.locator('#dlg h3')).toHaveText('Add a break');
    await page.locator('#dlg').getByRole('button', {name: 'Close'}).click();
    await expect(page.locator('#dlg')).toBeHidden();
  });
});

test('the settings lead to the whole plan, where every entry can be opened', async ({app, page}) => {
  await app.open();
  await page.locator('#gear').click();
  await expect(page.locator('#latest')).toBeVisible();
  await expect(page.locator('#sync')).toBeVisible();
  await page.getByRole('button', {name: 'My whole plan as a list'}).click();
  const lines = page.locator('#plan .line');
  await expect(lines).toHaveCount(Object.keys(plan.picks).length + Object.values(plan.breaks).flat().length);
  const title = await lines.nth(2).locator('b').first().textContent();
  await lines.nth(2).click();
  await expect(page.locator('#dlg h3')).toContainText(title);
  await expect(page.locator('#dlg [data-act=go]')).toBeVisible();
});

test('the conflicts on Today lead to a suggestion', async ({app, page}) => {
  await app.open();
  await page.locator('#now .clash [data-view=conflicts]').click();
  await expect.poll(() => app.view()).toBe('conflicts');
  await expect(page.locator('#conflicts .best')).toContainText('My suggestion.');
});

test('Pick talks goes on to the next round', async ({app, page}) => {
  await app.open('pick');
  await expect(page.locator('#rsub')).toHaveText(/^Round 1 of \d+$/);
  await page.locator('#next').click();
  await expect(page.locator('#rsub')).toHaveText(/^Round 2 of \d+$/);
});

test('looking around does not change the plan', async ({app, page, server}) => {
  await app.open();
  const stored = () => page.evaluate(() => ['picks', 'breaks', 'done', 'skipped', 'accepted', 'at'].map(k => localStorage.getItem(`fp-${k}`)));
  const before = await stored();
  expect(JSON.parse(before[0])).toEqual(plan.picks);
  for (const view of VIEWS) await app.go(view);
  await app.go('calendar');
  await page.locator('#dayplan').click();
  await page.locator('#dlg #addbreak').click();
  await page.locator('#dlg [data-close]').click();
  await page.locator(`.lane [data-open="${talk.guid}"]`).click();
  await page.locator('#dlg [data-alt]').first().click();
  await page.locator('#dlg [data-close]').click();
  await app.go('pick');
  await page.locator('#next').click();
  expect(await stored()).toEqual(before);
  expect(server.picks().picks).toEqual(plan.picks);
});
