// The line of the day in Pick talks.
import {expect, test} from './harness.js';

test.use({inner: true});
const round = app => app.X('()=>pos.round');
const centre = async (page, i) => {const b = await page.locator(`#rounds [data-round="${i}"]`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]};

test('the mouse goes along the line, and the talks follow', async ({app, page}) => {
  await app.open('pick');
  const [x, y] = await centre(page, 1), [far] = await centre(page, 4), bubble = page.locator('#rounds output');
  await page.mouse.move(x, y);
  await expect(bubble, 'the time shows before the click').toBeVisible();
  await page.mouse.down();
  expect(await round(app)).toBe(1);
  await page.mouse.move(far + 3, y + 60, {steps: 8});
  expect(await round(app), 'also next to the line').toBe(4);
  const time = await app.X('()=>day().rounds[4][0].at');
  await expect(bubble).toContainText(time);
  await expect(page.locator('#rtitle')).toContainText(time);
  await page.mouse.up();
  await page.mouse.move(5, 5);
  await expect(bubble).toBeHidden();
  expect(await round(app)).toBe(4);
});

test('the arrow keys go from round to round', async ({app, page}) => {
  await app.open('pick');
  await page.locator('#rounds').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  expect(await round(app)).toBe(1);
  await expect(page.locator('#rounds')).toBeFocused();
  await expect(page.locator('#rounds')).toHaveAttribute('aria-valuetext', /^\d\d:\d\d, /);
});

test.describe('on a phone', () => {
  test.use({viewport: {width: 360, height: 740}, hasTouch: true, isMobile: true});

  test('the thumb goes from dot to dot without letting go', async ({app, page}) => {
    await app.open('pick');
    const count = await app.X('()=>day().rounds.length'), places = [];
    for (let i = 0; i < count; i++) places.push((await centre(page, i))[0]);
    for (let i = 1; i < count; i++) expect(places[i] - places[i - 1], 'room for a finger').toBeGreaterThan(14);
    const y = (await centre(page, 0))[1], touch = (type, x, dy = 0) => page.evaluate(([t, a, b]) => {
      document.getElementById('rounds').dispatchEvent(new PointerEvent(t, {pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: a, clientY: b, bubbles: true}));
    }, [type, x, y + dy]);
    await touch('pointerdown', places[0]);
    await page.waitForTimeout(150);
    for (let i = 0; i < count; i++) {
      await touch('pointermove', places[i] + 4, 25);
      expect(await round(app)).toBe(i);
    }
    await expect(page.locator('#rounds output')).toBeVisible();
    await touch('pointerup', places.at(-1));
    expect(await round(app)).toBe(count - 1);
    // Scrolling the page over the line changes nothing.
    await touch('pointerdown', places[0]);
    await touch('pointercancel', places[0]);
    expect(await round(app)).toBe(count - 1);
    // A short tap is enough.
    await touch('pointerdown', places[2]);
    await touch('pointerup', places[2]);
    expect(await round(app)).toBe(2);
    expect(await app.view(), 'and the tab stays').toBe('pick');
  });
});
