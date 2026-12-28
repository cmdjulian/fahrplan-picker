// Finds text that is wider or taller than its button, and buttons that stick out of their box.
import {expect, test} from './harness.js';
import {problems} from './helpers-layout.js';

test.use({inner: true});

function cutOff() {
  const out = [];
  for (const e of document.querySelectorAll('button,.opts>label,a.btn,.tier')) {
    if (!e.offsetParent && getComputedStyle(e).position !== 'fixed') continue;
    const box = e.getBoundingClientRect();
    // The narrow room columns of the calendar have no text on a phone, and cut it on purpose elsewhere.
    if (!box.width || e.matches('.lane .ev')) continue;
    // The calendar shortens long titles with "…", so only the lines that are left have to fit there.
    const range = document.createRange();
    range.selectNodeContents(e);
    const parts = e.matches('.ev') ? [...e.children].map(c => c.getBoundingClientRect()) : range.getClientRects();
    let wide = 0, tall = 0;
    for (const r of parts) {
      if (!r.width) continue;
      wide = Math.max(wide, r.right - box.right, box.left - r.left);
      tall = Math.max(tall, r.bottom - box.bottom, box.top - r.top);
    }
    const parent = e.closest('.card,.next,dialog,.side')?.getBoundingClientRect();
    const beyond = e.closest('.scroll,#deck') ? 0 : parent ? Math.max(box.right - parent.right, parent.left - box.left) : box.right - innerWidth;
    // The page itself accepts a pixel when it fits the day names.
    if (wide > 1.5 || tall > 1.5 || beyond > 1.5) out.push(`"${(e.innerText || e.ariaLabel || e.id).replace(/\s+/g, ' ').slice(0, 40)}" is ${Math.round(wide)} px too wide, ${Math.round(tall)} px too tall, ${Math.round(beyond)} px outside of its box`);
  }
  return out;
}

for (const [width, zoom] of [[320, 1], [360, 1], [412, 1], [360, 1.15], [412, 1.3], [448, 1.15]]) test.describe(`${width} px wide, text x${zoom}`, () => {
  test.use({viewport: {width, height: 850}});
  test('every button has room for its text', async ({app}) => {
    expect(await problems(app, zoom, cutOff)).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({viewport: {width: 412, height: 850}});

  test('a break has room for its name, also next to other plans', async ({app, page}) => {
    await app.open('calendar');
    await page.getByRole('button', {name: 'Next: Monday 28 December'}).click();
    const lunch = page.locator('.me .ev.break.hit');
    await expect(lunch).toContainText('Lunch');
    const {box, name} = await lunch.evaluate(e => ({box: e.getBoundingClientRect().toJSON(), name: e.querySelector('b').getBoundingClientRect().toJSON()}));
    expect(name.top).toBeGreaterThanOrEqual(box.top);
    expect(name.bottom).toBeLessThanOrEqual(box.bottom);
  });
});
