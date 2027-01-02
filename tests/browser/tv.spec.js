// Recordings on a television: AirPlay, Google Cast in the browser, and Google Cast in the Android app.
import {events, expect, makePlan, programme, test} from './harness.js';
import {media} from './media.js';

const all = events(programme().schedule), [first, second] = all.filter(t => !t.do_not_record);
const end = Math.max(...all.map(t => {const [h, m] = t.duration.split(':').map(Number); return Date.parse(t.date) + (h * 60 + m) * 60e3}));
const plan = {...makePlan(), picks: {[first.guid]: 'later', [second.guid]: 'later'}, done: {}, accepted: {}, breaks: {}};
test.use({inner: true, plan});
test.beforeEach(async ({app, page}) => {
  app.now = new Date(end + 2 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  await media(page, [first.guid, second.guid]);
});

const button = page => page.locator('#dlg [data-tv]');
/** A button of the player, and its clock. */
const control = (page, name) => page.locator('#dlg .stage').getByRole('button', {name, exact: true}), clock = page => page.locator('#dlg media-time-display');
const openTalk = async (app, page, talk) => {
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(2);
  await app.X('g=>showTalk(g)', talk.guid);
  await expect(page.locator('#dlg :is(video, .tv)')).toBeVisible();
};

/** Google's script with one television. self.told holds what the page asked of it, self.tv changes what it reports. */
async function chromecast(page, {answer = 'ok', running = null} = {}) {
  const loads = [];
  await page.addInitScript(() => {
    self.chrome = {...self.chrome};
    if (!navigator.presentation) Object.defineProperty(navigator, 'presentation', {value: {}});
  });
  await page.route('https://www.gstatic.com/cv/js/sender/v1/cast_sender.js', route => {
    loads.push(1);
    return route.fulfill({contentType: 'text/javascript', body: `(${fake})(${JSON.stringify(answer)},${JSON.stringify(running)})`});
  });
  return loads;
  function fake(answer, running) {
    self.told = [];
    const make = info => {
      const hears = [], m = {media: {duration: 3000, ...info}, playerState: 'PLAYING', idleReason: null, at: 0, getEstimatedTime: () => m.at, addUpdateListener: f => hears.push(f)};
      for (const act of ['play', 'pause', 'seek']) m[act] = (r, ok) => {self.told.push(act === 'seek' ? [act, Math.round(r.currentTime)] : [act]); ok()};
      self.tv = change => {Object.assign(m, change); for (const f of hears) f(true)};
      return m;
    };
    const session = () => {
      const hears = [], s = {status: 'connected', receiver: {friendlyName: 'Living room'}, media: [], addUpdateListener: f => hears.push(f)};
      s.loadMedia = (r, ok, no) => {
        self.told.push(['load', r.media.contentId, Math.round(r.currentTime), r.media.metadata.title]);
        if (answer === 'broken') return no({code: 'load_media_failed'});
        const m = make(r.media);
        m.at = r.currentTime;
        ok(m);
      };
      s.stop = ok => {self.told.push(['stop']); s.status = 'stopped'; ok(); for (const f of hears) f(false)};
      self.lost = () => {s.status = 'disconnected'; for (const f of hears) f(true)};
      return s;
    };
    const Any = class {constructor(x) {this.contentId = x; this.media = x}};
    self.chrome.cast = {
      AutoJoinPolicy: {ORIGIN_SCOPED: 'origin_scoped'}, ApiConfig: class {constructor(r, back) {this.back = back}}, SessionRequest: Any, Image: Any,
      media: {DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845', MediaInfo: Any, GenericMediaMetadata: Any, LoadRequest: Any, PlayRequest: Any, PauseRequest: Any, SeekRequest: Any},
      initialize: (config, ok) => {ok(); if (running) {const s = session(); s.media = [Object.assign(make({customData: {g: running}}), {at: 700})]; setTimeout(() => config.back(s), 50)}},
      requestSession: (ok, no) => {self.told.push(['ask']); if (['cancel', 'receiver_unavailable'].includes(answer)) no({code: answer}); else ok(session())},
    };
    self.__onGCastApiAvailable(answer !== 'none');
  }
}
const told = page => page.evaluate(() => self.told.splice(0));

test('without a way to a television there is no button', async ({app, page}) => {
  await page.addInitScript(() => {delete self.chrome; self.chrome = undefined});
  await app.open();
  await openTalk(app, page, first);
  await expect(page.locator('#dlg [data-tv]')).toBeHidden();
});

test('a Chromecast takes the video over at the same place, and the page steers it', async ({app, page}) => {
  const loads = await chromecast(page);
  await app.open();
  await app.X('g=>{heard={[g]:[600,3000]}}', first.guid);
  await openTalk(app, page, first);
  expect(loads, 'Google is not asked before somebody wants it').toEqual([]);
  await button(page).click();
  const tv = page.locator('#dlg .tv');
  await expect(tv).toContainText('Playing on Living room');
  await expect(clock(page)).toHaveText(/^\s*10:00\s*\/\s*50:00\s*$/);
  if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/desk-${test.info().project.name}.png`});
  await expect(page.locator('#dlg video')).toHaveCount(0);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await told(page)).toEqual([['ask'], ['load', 'https://cdn.media.ccc.de/congress/2026/eng.mp4', 600, first.title]]);

  await control(page, 'pause').click();
  await control(page, 'seek forward 10 seconds').click();
  await expect.poll(() => page.evaluate(() => self.told.length)).toBe(2);
  await control(page, 'seek back 10 seconds').click();
  await expect.poll(() => page.evaluate(() => self.told.length)).toBe(3);
  await page.locator('#dlg media-time-range').evaluate(r => {for (const at of [300, 700, 1200]) r.dispatchEvent(new CustomEvent('mediaseekrequest', {bubbles: true, composed: true, detail: at}))});
  await expect.poll(() => page.evaluate(() => self.told.length), 'dragging asks the television once').toBe(4);
  await control(page, 'play').click();
  const acts = await told(page);
  expect(acts.map(x => x[0])).toEqual(['pause', 'seek', 'seek', 'seek', 'play']);
  expect(acts[3]).toEqual(['seek', 1200]);
  expect(acts[1][1] - acts[2][1]).toBe(10);

  await page.evaluate(() => self.tv({at: 1500, playerState: 'PAUSED'}));
  await expect(clock(page), 'paused with another remote control').toHaveText(/25:00/);
  await expect(control(page, 'play')).toBeVisible();
  expect(await app.X('g=>heard[g]', first.guid)).toEqual([1500, 3000]);

  await page.locator('#dlg select').selectOption('1');
  expect(await told(page)).toEqual([['load', 'https://cdn.media.ccc.de/congress/2026/deu.mp4', 1500, first.title]]);
});

test('the television goes on with a bar at the bottom, until Stop', async ({app, page}) => {
  await chromecast(page);
  await app.open('calendar');
  await openTalk(app, page, first);
  await button(page).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
  await page.evaluate(() => self.tv({at: 65, playerState: 'PAUSED'}));
  await page.locator('#dlg .x').click();
  const mini = page.locator('#mini');
  await expect(mini).toHaveClass('up');
  await expect(mini).toContainText('1:05 of 50:00 on Living room');
  await expect(mini.locator('.name small')).toBeVisible();
  expect(await mini.locator('.name small').evaluate(x => x.getBoundingClientRect().bottom <= innerHeight && x.getBoundingClientRect().height > 10)).toBe(true);
  if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/bar-${test.info().project.name}.png`});
  await mini.hover();
  if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/bar-${test.info().project.name}.png`});
  const line = await mini.getByRole('slider', {name: 'Position'}).boundingBox();
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await expect.poll(() => page.evaluate(() => self.told.at(-1)[0])).toBe('seek');
  // The browsers differ by a pixel or two.
  expect(Math.abs(await page.evaluate(() => self.told.at(-1)[1]) - 1500)).toBeLessThan(20);
  await expect(mini).toContainText(/2[45]:\d\d of 50:00/);
  await expect(page.locator('#dlg'), 'the talk stays closed').toBeHidden();
  await mini.getByRole('button', {name: 'Play', exact: true}).click();
  await mini.getByRole('button', {name: first.title}).click();
  await expect(page.locator('#dlg .tv')).toContainText('Living room');
  await expect(mini).toBeHidden();
  await app.X('g=>showTalk(g)', second.guid);
  await expect(mini, 'another talk in the same window leaves it alone').toBeVisible();
  await expect(page.locator('#dlg video')).toBeVisible();
  expect((await told(page)).map(x => x[0])).toEqual(['ask', 'load', 'seek', 'play']);
  await button(page).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
  await expect(mini, 'there is one television').toBeHidden();
  expect((await told(page)).map(x => [x[0], x[3]]), 'nobody has to choose the device again').toEqual([['load', second.title]]);
  await page.locator('#dlg .x').click();
  await mini.getByRole('button', {name: 'Stop'}).click();
  await expect(mini).toBeHidden();
  expect((await told(page)).at(-1)).toEqual(['stop']);
});

test('back from the television the player offers to go on', async ({app, page}) => {
  await chromecast(page);
  await app.open();
  await openTalk(app, page, first);
  await button(page).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
  await page.evaluate(() => self.tv({at: 900, playerState: 'PAUSED'}));
  await page.locator('#dlg').getByRole('button', {name: 'Stop playing on Living room'}).click();
  await expect(page.locator('#dlg video')).toBeVisible();
  await expect(page.locator('#dlg').getByRole('button', {name: 'Continue at 15:00'})).toBeVisible();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  expect((await told(page)).at(-1)).toEqual(['stop']);
  await button(page).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
  await page.evaluate(() => self.lost());
  await expect(page.locator('#dlg video')).toBeVisible();
  await expect(page.locator('#dlg')).toContainText('The connection to the TV ended.');
});

test('watched to the end on the television ticks the talk off', async ({app, page}) => {
  await chromecast(page);
  await app.open('later');
  await openTalk(app, page, first);
  await button(page).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
  await page.locator('#dlg .x').click();
  await page.evaluate(() => self.tv({playerState: 'IDLE', idleReason: 'FINISHED'}));
  await expect(page.locator('#mini')).toBeHidden();
  expect(await app.X('g=>watched(g)', first.guid)).toBe(true);
});

for (const [answer, text] of [['receiver_unavailable', 'No Chromecast was found'], ['none', 'This browser cannot send videos'], ['broken', 'The TV could not play this video']]) {
  test(`when it does not work the video stays here: ${answer}`, async ({app, page}) => {
    await chromecast(page, {answer});
    await app.open();
    await openTalk(app, page, first);
    await button(page).click();
    await expect(page.locator('#dlg')).toContainText(text);
    await expect(page.locator('#dlg video')).toBeVisible();
  });
}

test('closing the list of devices changes nothing', async ({app, page}) => {
  await chromecast(page, {answer: 'cancel'});
  await app.open();
  await openTalk(app, page, first);
  await button(page).click();
  await expect.poll(() => page.evaluate(() => self.told?.length)).toBe(1);
  await expect(page.locator('#dlg video')).toBeVisible();
  await expect(page.locator('#dlg .film>p')).toBeHidden();
});

test('after loading the page again the television is still steered', async ({app, page}) => {
  const loads = await chromecast(page, {running: first.guid});
  await page.addInitScript(g => {localStorage['fp-tv'] = JSON.stringify(g); localStorage['fp-videos'] = JSON.stringify({[g]: 'a-talk'})}, first.guid);
  await app.open();
  const mini = page.locator('#mini');
  await expect(mini).toContainText('11:40 of 50:00 on Living room');
  expect(loads).toHaveLength(1);
  await mini.getByRole('button', {name: 'Pause'}).click();
  expect(await told(page)).toEqual([['pause']]);
  await mini.getByRole('button', {name: first.title}).click();
  await expect(page.locator('#dlg .tv')).toBeVisible();
});

test('AirPlay: the button comes with the first device, and the video stays the player', async ({app, page}) => {
  await page.addInitScript(() => {
    self.chrome = undefined;
    HTMLVideoElement.prototype.webkitShowPlaybackTargetPicker = function () {self.pickers = (self.pickers || 0) + 1; this.air = true; this.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))};
    Object.defineProperty(HTMLMediaElement.prototype, 'webkitCurrentPlaybackTargetIsWireless', {configurable: true, get() {return !!this.air}});
  });
  await app.open();
  await openTalk(app, page, first);
  await expect(page.locator('#dlg [data-tv]')).toBeHidden();
  await page.locator('#dlg video').evaluate(v => v.dispatchEvent(Object.assign(new Event('webkitplaybacktargetavailabilitychanged'), {availability: 'available'})));
  await button(page).click();
  expect(await page.evaluate(() => self.pickers)).toBe(1);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#dlg .x').click();
  await expect(page.locator('#mini'), 'the cross does not end it').toHaveClass('up');
  await page.locator('#mini video').evaluate(v => {v.air = false; v.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged'))});
  await expect(page.locator('#mini'), 'paused, and no longer on the television').toBeHidden();
});

test('in the Android app the page lists the devices and steers the chosen one', async ({app, page}) => {
  await page.addInitScript(() => {self.chrome = undefined});
  await app.open();
  await page.evaluate(() => {
    self.told = [];
    self.Phone = Object.fromEntries(['tvLook', 'tvConnect', 'tvLoad', 'tvDo'].map(name => [name, (...x) => self.told.push([name, ...x])]));
    self.says = detail => dispatchEvent(new CustomEvent('phone-tv', {detail: {devices: [{id: 'a', name: 'Kitchen <TV>'}], session: '', failed: false, media: null, ...detail}}));
  });
  await app.X('g=>{heard={[g]:[600,3000]}}', first.guid);
  await openTalk(app, page, first);
  await expect(page.locator('#dlg').getByRole('button', {name: 'Continue at 10:00'})).toBeVisible();
  await expect(page.locator('#dlg [data-tv]')).toBeHidden();
  expect(await told(page)).toEqual([['tvLook', true]]);
  await page.evaluate(() => self.says({}));
  await button(page).click();
  const device = await page.locator('#dlg').getByRole('button', {name: 'Kitchen <TV>'}).elementHandle();
  await page.evaluate(() => self.says({}));
  expect(await device.evaluate(b => b.isConnected), 'the same news do not draw the button again').toBe(true);
  await page.locator('#dlg').getByRole('button', {name: 'Kitchen <TV>'}).click();
  await expect(page.locator('#dlg')).toContainText('Connecting to Kitchen <TV>');
  await page.evaluate(() => self.says({failed: true}));
  await expect(page.locator('#dlg')).toContainText('There is no connection to the TV');
  await button(page).click();
  await page.locator('#dlg').getByRole('button', {name: 'Kitchen <TV>'}).click();
  await page.evaluate(() => self.says({session: 'Kitchen <TV>'}));
  const tv = page.locator('#dlg .tv');
  await expect(tv).toContainText('Playing on Kitchen <TV>');
  const acts = await told(page), load = JSON.parse(acts.at(-1)[1]);
  expect(acts.map(x => x[0])).toEqual(['tvConnect', 'tvConnect', 'tvLoad']);
  expect(load).toMatchObject({g: first.guid, at: 600, n: 1, title: first.title});
  const report = change => page.evaluate(x => self.says({session: 'Kitchen <TV>', media: x}), {g: first.guid, n: 1, at: 100, len: 3000, run: true, wait: false, over: '', ...change});
  await report({n: 0, over: 'finished'});
  await expect(tv, 'news about an earlier video do not count').toContainText(/loading/i);
  await report({});
  await expect(clock(page)).toHaveText(/1:40/);
  await control(page, 'pause').click();
  expect(await told(page)).toEqual([['tvDo', 'pause', 0]]);
  await page.evaluate(() => self.says({}));
  await expect(page.locator('#dlg video')).toBeVisible();
});

test('the television fits into the window of a talk on a phone', async ({app, page}) => {
  await chromecast(page);
  await page.setViewportSize({width: 360, height: 740});
  await app.open();
  await openTalk(app, page, first);
  await button(page).click();
  const tv = page.locator('#dlg .tv');
  await expect(clock(page)).toHaveText(/50:00/);
  if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/phone-${test.info().project.name}.png`});
  expect(await tv.evaluate(v => {
    const a = v.getBoundingClientRect();
    return [...v.querySelectorAll('p'), ...v.closest('.stage').querySelectorAll('media-play-button,media-time-range,[data-tv]')].every(x => {const b = x.getBoundingClientRect(); return b.top >= a.top && b.bottom <= a.bottom && b.left >= a.left && b.right <= a.right});
  })).toBe(true);
});
