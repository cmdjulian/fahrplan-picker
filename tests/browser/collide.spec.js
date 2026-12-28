// Finds texts and icons that lie on top of each other or leave the screen.
import {expect, test} from './harness.js';
import {DAYS, problems} from './helpers-layout.js';

test.use({inner: true});

function collisions() {
  const items = [], out = [], dialog = document.querySelector('dialog[open]'), root = dialog || document.body;
  // The part of a box that is not cut off. A box that only has to be scrolled into view counts, unless onScreen is set.
  const visible = (e, box, onScreen) => {
    const x = {left: box.left, top: box.top, right: box.right, bottom: box.bottom};
    for (let p = e; p && p !== document.documentElement; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (c.visibility === 'hidden' || c.opacity === '0' || c.display === 'none') return null;
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        const q = p.getBoundingClientRect();
        x.left = Math.max(x.left, q.left);
        x.right = Math.min(x.right, q.right);
        if (onScreen || !p.matches('main>section,dialog')) {
          x.top = Math.max(x.top, q.top);
          x.bottom = Math.min(x.bottom, q.bottom);
        }
      }
      if (c.position === 'fixed') break;
    }
    return x.right - x.left > 2 && x.bottom - x.top > 2 ? x : null;
  };
  const add = (e, box, more) => {
    const seen = visible(e, box);
    if (seen) items.push({e, seen, shown: visible(e, box, true), view: e.closest('main>section'), ...more});
  };
  const skip = e => !e || e.closest('details:not([open])') && !e.closest('summary') || e.closest('#glow,script,style,.lane,.hours,option,.nl');

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const e = n.parentElement;
    if (!n.data.trim() || skip(e)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      // The box of a line is higher than its letters.
      const h = Math.min(r.height, parseFloat(getComputedStyle(e).fontSize) * .72), middle = (r.top + r.bottom) / 2;
      add(e, {left: r.left, right: r.right, top: middle - h / 2, bottom: middle + h / 2}, {name: n.data.trim().slice(0, 28), line: r});
    }
  }
  for (const e of root.querySelectorAll('svg')) {
    if (!skip(e)) add(e, e.getBoundingClientRect(), {name: `icon in ${(e.closest('button')?.ariaLabel || e.parentElement.className || e.parentElement.innerText || '').slice(0, 24)}`});
  }

  // Bars that stay in place may cover what scrolls below them.
  const layer = e => {
    for (let p = e; p && p !== document.body; p = p.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(p).position)) return p;
    return null;
  };
  items.forEach((a, i) => {
    if (a.line && (a.line.right > innerWidth + 1 || a.line.left < -1) && !a.e.closest('.scroll,#cal,#deck')) out.push(`"${a.name}" leaves the screen`);
    for (const b of items.slice(i + 1)) {
      // Only what is in the same view scrolls together.
      const [p, q] = a.view === b.view ? [a.seen, b.seen] : [a.shown, b.shown];
      if (!p || !q) continue;
      const x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (x <= 1.5 || y <= 1.5 || a.e === b.e || layer(a.e) !== layer(b.e)) continue;
      // The number of conflicts sits on the icon of its tab.
      if (a.e.closest('#tabs') && b.e.closest('#tabs') && !(a.line && b.line)) continue;
      // Known problem, see "plans in My day never cover each other" below.
      if (a.e.closest('.me .ev') && b.e.closest('.me .ev') && a.e.closest('.ev') !== b.e.closest('.ev')) continue;
      out.push(`"${a.name}" on "${b.name}", ${Math.round(x)}x${Math.round(y)} px`);
    }
  });

  if (!dialog) {
    const badge = document.querySelector('#home i').getBoundingClientRect(), title = document.querySelector('h1'), t = title.getBoundingClientRect();
    if (badge.width && (badge.right > innerWidth || badge.height > badge.width * 1.6 || badge.height > 34)) out.push('the number of conflicts is squashed');
    if (t.width && t.height > parseFloat(getComputedStyle(title).fontSize) * 1.7) out.push('the title wraps');
    if (document.querySelector('#gear').getBoundingClientRect().right > innerWidth + 1) out.push('the settings icon leaves the screen');
  }
  return [...new Set(out)];
}

for (const [width, zoom] of [[320, 1], [345, 1], [360, 1], [384, 1], [411, 1], [430, 1], [600, 1], [824, 1], [1207, 1], [360, 1.15], [411, 1.3]]) test.describe(`${width} px wide, text x${zoom}`, () => {
  test.use({viewport: {width, height: 820}});
  test('nothing overlaps or leaves the screen', async ({app}) => {
    expect(await problems(app, zoom, collisions)).toEqual([]);
  });
});

test.describe('My day in the calendar', () => {
  // The boxes of all plans on a day, without the free time between them.
  const plans = (app, day) => app.X(`day=>{go('calendar');pos.day=day;render();return [...document.querySelectorAll('#calendar .me .ev:not(.free)')].map(e=>({...e.getBoundingClientRect().toJSON(),name:e.innerText.split('\\n')[0]}))}`, day);

  test('shows every plan of every day', async ({app}) => {
    await app.open();
    for (const day of DAYS) expect(await plans(app, day), day).toHaveLength(await app.X('d=>agenda(d).length', day));
  });

  test('plans in My day never cover each other', async ({app}) => {
    await app.open();
    const covered = [];
    for (const day of DAYS) {
      const boxes = await plans(app, day);
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) covered.push(`${day}: "${a.name}" and "${b.name}"`);
      }));
    }
    expect(covered).toEqual([]);
  });
});
