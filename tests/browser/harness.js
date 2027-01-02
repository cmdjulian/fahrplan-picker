// Every spec imports test and expect from here. tests/README.md explains how to use them.
import {test as base, expect} from '@playwright/test';
import {at, feed, makePlan} from './data.js';
import {startServer} from './server.js';

export {expect};
export * from './data.js';

/** The page of one test, together with what it needs to be steered and checked. */
class App {
  /** Messages of uncaught errors in the page. Any that is left makes the test fail. */
  errors = [];
  /** Addresses outside of the test server that the page asked for. They are blocked, and any that is left makes the test fail. */
  outside = [];
  #ready = false;

  constructor(page, server, {now, clock, inner, tour}) {Object.assign(this, {page, server, now, clock, inner, tour})}

  async #prepare() {
    if (this.#ready) return;
    this.#ready = true;
    this.page.on('pageerror', e => this.errors.push(e.message));
    await this.page.context().route(url => /^(http|ws)s?:$/.test(url.protocol) && url.origin !== this.server.url, route => {
      this.outside.push(route.request().url());
      return route.abort();
    });
    if (!this.tour) await this.page.addInitScript(() => {try {localStorage['fp-tour'] = '1'} catch { /* No storage. */ }});
    // WebKit looks for real AirPlay devices around this computer. Only what a test puts in their place may show up.
    await this.page.addInitScript(() => {
      const real = self.HTMLMediaElement?.prototype;
      for (const at of [real, self.HTMLVideoElement?.prototype]) if (at && Object.prototype.hasOwnProperty.call(at, 'webkitShowPlaybackTargetPicker') && String(at.webkitShowPlaybackTargetPicker).includes('[native code]')) delete at.webkitShowPlaybackTargetPicker;
    });
    // No recordings, unless a test brings its own. See video.spec.js.
    await this.page.context().route('https://media.ccc.de/graphql', route => route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {data: {conference: {lectures: {nodes: [], pageInfo: {endCursor: null, hasNextPage: false}}}}}}));
    if (this.clock === 'running') await this.page.clock.install({time: at(this.now)});
    else await this.setNow(this.now);
    // Playwright's clock swallows errors thrown in timers. Throwing them again outside of the timer makes them count.
    await this.page.addInitScript(() => {
      for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame']) {
        const real = self[name];
        self[name] = (run, ...rest) => real(typeof run !== 'function' ? run : (...args) => {
          try {return run(...args)} catch (e) {queueMicrotask(() => {throw e})}
        }, ...rest);
      }
    });
  }

  /** Stops the clock at a congress time such as "2026-12-28 16:40". The page notices with its next redraw. */
  async setNow(time) {await this.page.clock.setFixedTime(at(time))}

  /** Loads the page from scratch and waits until the plan is there. view is what follows the # in the address. */
  async open(view = '') {
    await this.#prepare();
    // A change of the # alone would not load the page again.
    if (this.page.url() !== 'about:blank') await this.page.goto('about:blank');
    await this.page.goto(`${this.server.url}/${view && `#${view}`}`);
    await this.settled();
  }

  /** Loads the page again, keeping what the browser stored. */
  async reload() {await this.page.reload(); await this.settled()}

  async settled() {
    await expect(this.page.locator('#status')).toBeHidden();
    // The page fills this line once it has read the saved plan.
    await expect(this.page.locator('#sync')).toHaveText(/picks\.json|could not/);
    await this.page.evaluate(() => document.fonts.ready.then(() => {}));
  }

  /** Switches to a view the way a link does, also to those without a tab. */
  async go(view) {
    await this.page.evaluate(v => {location.hash = v}, view);
    await expect.poll(() => this.view()).toBe(view);
  }

  /** The id of the view on the screen, such as "now" or "calendar". */
  view() {return this.page.evaluate(() => [...document.querySelectorAll('main>section')].filter(s => !s.hidden).map(s => s.id).join())}

  /** Calls a function inside the page's own script, where talks, picks, render() and so on exist. Needs test.use({inner: true}). */
  async X(source, arg) {
    if (!this.inner) throw Error('app.X needs test.use({inner: true}).');
    return this.page.evaluate(([f, a]) => self.X(f, a), [String(source), arg]);
  }

  /** Waits until serve.py has saved the plan the page has now, and returns it. */
  async saved() {
    const mine = () => this.page.evaluate(() => JSON.parse(localStorage.getItem('fp-at') ?? '0'));
    await expect.poll(async () => (this.server.picks()?.at ?? 0) === await mine(), 'the plan is saved').toBe(true);
    return this.server.picks();
  }

  /** Waits for the window that lists schedule changes and closes it. Fails if there is none. */
  async closeNews() {
    await this.page.locator('#newsok').click();
    await expect(this.page.locator('#dlg')).toBeHidden();
  }

  /** Swipes with one finger from x to x2. dy moves it down on the way, hold runs before the finger is lifted.
   *  Chromium gets real touches. WebKit gets made-up events: the page hears them, but nothing scrolls natively. */
  async swipe(x, x2, {y = 500, dy = 0, hold} = {}) {
    const chromium = this.page.context().browser().browserType().name() === 'chromium';
    const cdp = chromium ? await this.page.context().newCDPSession(this.page) : null;
    if (!chromium) await this.page.evaluate(([x, y]) => {self.finger = document.elementFromPoint(x, y)}, [x, y]);
    const send = (type, x, y) => cdp ? cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]}) :
      this.page.evaluate(([type, x, y]) => {
        // WebKit on a computer has touch events but no way to make a Touch, so the lists are put on a plain event.
        const touch = {identifier: 1, target: self.finger, clientX: x, clientY: y}, on = type === 'touchend' ? [] : [touch];
        self.finger.dispatchEvent(Object.assign(new Event(type, {bubbles: true, cancelable: true, composed: true}), {touches: on, targetTouches: on, changedTouches: [touch]}));
      }, [type.toLowerCase(), x, y]);
    await send('touchStart', x, y);
    for (let i = 1; i <= 8; i++) {await send('touchMove', x + (x2 - x) * i / 8, y + dy * i / 8); await this.page.waitForTimeout(12)}
    if (hold) await hold();
    await send('touchEnd', x2, y + dy);
    await cdp?.detach();
    // The views stop following the finger once the slide has ended.
    await expect.poll(() => this.page.evaluate(() => [...document.querySelectorAll('main>section')].some(s => s.style.transform))).toBe(false);
  }
}

export const test = base.extend({
  /** Congress time at the start. */
  now: ['2026-12-27 14:50', {option: true}],
  /** "fixed": Date stands still, timers run. "running": time goes on and page.clock.runFor() works. */
  clock: ['fixed', {option: true}],
  /** Serve a copy of the page with app.X. */
  inner: [false, {option: true}],
  /** Whether the tour comes up on the first start. */
  tour: [false, {option: true}],
  /** The saved plan, or null for a first start. */
  plan: [makePlan(), {option: true}],
  /** What the internet would answer: {schedule, workshops}. Without a schedule there is no news window. */
  feeds: [{workshops: feed()}, {option: true}],

  /** The running serve.py: url, root, home, picks(), stop(), log(). */
  server: async ({plan, feeds, inner}, use, info) => {
    const server = await startServer({plan, feeds, inner});
    try {
      await use(server);
      if (info.status !== info.expectedStatus) await info.attach('serve.py', {body: server.log(), contentType: 'text/plain'});
    } finally {await server.remove()}
  },

  /** Makes further apps on the same server in a browser context of their own: await newApp({viewport: {...}}). */
  newApp: async ({browser, server, now, clock, inner, tour}, use) => {
    const open = [];
    await use(async (options = {}) => {
      const context = await browser.newContext(options), app = new App(await context.newPage(), server, {now, clock, inner, tour});
      open.push({context, app});
      return app;
    });
    for (const {context} of open) await context.close();
    for (const {app} of open) clean(app);
  },

  /** The app in the test's own page. Call app.open() first. */
  app: async ({page, server, now, clock, inner, tour}, use) => {
    const app = new App(page, server, {now, clock, inner, tour});
    await use(app);
    clean(app);
  },
});

function clean(app) {
  expect(app.errors, 'errors in the page').toEqual([]);
  expect(app.outside, 'requests to the internet').toEqual([]);
}
