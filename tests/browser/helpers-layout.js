// Walks through every view on every day, at one screen size, and hands each screen to a check. Used by fit.spec.js and collide.spec.js.
import {programme} from './harness.js';

export const DAYS = programme().schedule.schedule.conference.days.map(d => d.date);
const BY_DAY = ['calendar', 'pick', 'workshops', 'conflicts', 'shuffle', 'recommendations'];
const VIEWS = ['now', 'ratings', 'settings', 'plan', ...BY_DAY];

/** Windows, each with the view it is opened from and what is clicked there. */
const WINDOWS = {
  'a talk': ['calendar', '.me .ev[data-open]'],
  'a workshop': ['workshops', '.line'],
  'plan this day': ['calendar', '#dayplan'],
  'free time': ['calendar', '.ev.free'],
  'add a break': ['calendar', '#addbreak'],
  'choose a day': ['conflicts', '.daynav .name'],
};

/** Makes all text larger, like the font size in the settings of Android. */
function zoomText(zoom) {
  for (const e of document.querySelectorAll('[data-zoomed]')) {e.style.fontSize = ''; delete e.dataset.zoomed}
  if (zoom !== 1) {
    const sizes = [...document.querySelectorAll('body *')].map(e => [e, parseFloat(getComputedStyle(e).fontSize)]);
    for (const [e, size] of sizes) {e.style.fontSize = `${size * zoom}px`; e.dataset.zoomed = ''}
  }
  // The page measures its header and the day names again.
  dispatchEvent(new Event('resize'));
}

/** Folds are opened, and the parts of the settings that only show on a phone or with an account. */
function showAll() {
  for (const e of document.querySelectorAll('#settings [hidden]')) e.hidden = false;
  for (const e of document.querySelectorAll('main details')) e.open = true;
}

/** scan runs in the page and returns a list of problems. The result has one line per problem, with the place it was seen. */
export async function problems(app, zoom, scan) {
  const {page} = app, found = [];
  const look = async place => {
    await page.evaluate(showAll);
    await page.evaluate(zoomText, zoom);
    // A view may be the first to need a font.
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    for (const problem of await page.evaluate(scan)) found.push(`${place}: ${problem}`);
  };
  const go = (view, day) => app.X(`([v,d])=>{go(v);if(!d)return;pos.day=recDay=shopDay=d;pos.round=0;pos.cur=null;
    const i=clashGroups().findIndex(g=>g[0].day===d);if(i>=0)cpos=i;render()}`, [view, day]);

  await app.open();
  for (const view of VIEWS) for (const day of BY_DAY.includes(view) ? DAYS : [null]) {
    await go(view, day);
    await look(day ? `${view} ${day}` : view);
  }
  for (const [name, [view, button]] of Object.entries(WINDOWS)) {
    await go(view, DAYS[0]);
    // Some buttons are hidden at some sizes, the page still knows what they do.
    await page.evaluate(s => document.querySelector(s).click(), `#${view} ${button}`);
    if (!await page.locator('#dlg').evaluate(d => d.open)) throw Error(`The window "${name}" did not open.`);
    await look(`window "${name}"`);
    await page.evaluate(() => document.getElementById('dlg').close());
  }
  await go('conflicts', DAYS[0]);
  await page.locator('[data-solve]').first().click();
  await page.locator('#toast').waitFor();
  await look('message after a decision');
  return found;
}
