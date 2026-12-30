// The tour on the first start.
import {expect, test} from './harness.js';

test.use({tour: true, inner: true});
const title = page => page.locator('#tourname'), next = page => page.locator('#tournext');

for (const [width, height] of [[320, 568], [390, 780], [844, 390], [1280, 800]]) test(`every step shows its place and stays in sight: ${width} x ${height}`, async ({newApp}) => {
  const phone = width < 1000, app = await newApp({viewport: {width, height}, hasTouch: phone, isMobile: phone}), {page} = app;
  await app.open('calendar');
  const chosen = () => {const {picks, skipped, breaks, done, accepted} = app.server.picks(); return {picks, skipped, breaks, done, accepted}}, saved = chosen();
  const count = await app.X('()=>TOUR.length');
  for (let i = 0; i < count; i++) {
    await expect(page.locator('#tourat')).toHaveText(`${i + 1} of ${count}`);
    await page.waitForTimeout(600);
    const {box, hole, inner} = await page.evaluate(() => {
      const r = s => {const b = document.querySelector(s).getBoundingClientRect(); return {left: b.left, right: b.right, top: b.top, bottom: b.bottom}};
      return {box: r('#tour .step'), hole: r('#tour .hole'), inner: [innerWidth, innerHeight]};
    });
    for (const b of [box, hole]) expect(b.left >= 0 && b.top >= 0 && b.right <= inner[0] + 1 && b.bottom <= inner[1] + 1, `step ${i + 1} ${JSON.stringify(b)}`).toBe(true);
    if (i) {
      // What is outlined is really the place, and nothing lies above it.
      expect(await app.X(`()=>TOUR[tourAt].at().filter(Boolean).every(e=>{const b=e.getBoundingClientRect(),t=$('tour');t.style.visibility='hidden';t.querySelector('.step').style.visibility='hidden';
        const l=document.elementsFromPoint(b.left+b.width/2,b.top+b.height/2).filter(x=>!t.contains(x));t.style.visibility=t.querySelector('.step').style.visibility='';return l[0]&&(e.contains(l[0])||l[0].contains(e))})`), `step ${i + 1} is not hidden`).toBe(true);
      expect(hole.right - hole.left, `step ${i + 1} points at something`).toBeGreaterThan(30);
      if (height > 500) expect(box.top >= hole.bottom || box.bottom <= hole.top, `step ${i + 1} does not cover it`).toBe(true);
    }
    await next(page).click();
  }
  await expect(page.locator('#tour')).toBeHidden();
  await expect(page.locator('#dlg')).toBeHidden();
  expect(await app.view(), 'back where it began').toBe('calendar');
  expect(chosen(), 'nothing was chosen').toEqual(saved);
  await app.reload();
  await expect(page.locator('#tour'), 'only once').toBeHidden();
});

test('it can be skipped, and repeated from the settings', async ({app, page}) => {
  await app.open();
  await expect(title(page)).toContainText('Welcome');
  await page.getByRole('button', {name: 'Skip the tour'}).click();
  await expect(page.locator('#tour')).toBeHidden();
  await app.go('settings');
  await page.getByRole('button', {name: 'Show the tour again'}).click();
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('Talks at the same time');
  await page.keyboard.press('ArrowLeft');
  await expect(title(page)).toContainText('Welcome');
  for (let i = 0; i < 4; i++) await next(page).click();
  await expect(page.locator('#dlg')).toBeVisible();
  // The back button of a phone ends it.
  expect(await page.evaluate(() => self.pickerBack())).toBe(true);
  await expect(page.locator('#tour')).toBeHidden();
  await expect(page.locator('#dlg')).toBeHidden();
  expect(await app.view()).toBe('settings');
});

test('Escape ends it, and a shared link comes first', async ({app, page}) => {
  await app.open();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tour')).toBeHidden();
  await page.evaluate(() => { delete localStorage['fp-tour']; });
  await app.open(`talk=${await app.X('()=>linkId(talks[3])')}`);
  await expect(page.locator('#dlg')).toBeVisible();
  await expect(page.locator('#tour')).toBeHidden();
});
