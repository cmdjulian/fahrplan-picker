// Recordings from media.ccc.de, the list of talks to watch later, and the congress in numbers.
import {events, expect, makePlan, programme, test} from './harness.js';

const {schedule, workshops} = programme(), all = events(schedule), talks = all.filter(t => !t.do_not_record), shop = events(workshops)[2];
const [first, second, third] = talks, secret = all.find(t => t.do_not_record), end = Math.max(...all.map(t => {const [h, m] = t.duration.split(':').map(Number); return Date.parse(t.date) + (h * 60 + m) * 60e3}));
const plan = extra => ({...makePlan(), picks: {}, done: {}, accepted: {}, breaks: {}, ...extra});
test.use({inner: true, plan: plan({picks: {[first.guid]: 'later', [second.guid]: 'later'}})});

/** Stands in for media.ccc.de. The list can be changed while the page is open. */
async function media(page, released, {files = true} = {}) {
  const state = {released, asked: 0, down: false}, link = name => `https://cdn.media.ccc.de/congress/2026/${name}.mp4`;
  await page.route('https://media.ccc.de/graphql', route => {
    state.asked++;
    if (state.down) return route.abort();
    const from = Number(JSON.parse(route.request().postData()).variables.after || 0);
    return route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {data: {conference: {lectures: {nodes: state.released.slice(from, from + 2).map(guid => ({guid, slug: `40c3-${guid.slice(0, 4)}-talk`})), pageInfo: {endCursor: String(from + 2), hasNextPage: from + 2 < state.released.length}}}}}});
  });
  await page.route('https://api.media.ccc.de/**', route => files ? route.fulfill({headers: {'access-control-allow-origin': '*'}, json: {original_language: 'eng', poster_url: 'https://static.media.ccc.de/a.jpg', recordings: [
    {mime_type: 'video/webm', language: 'eng', high_quality: true, recording_url: link('webm')}, {mime_type: 'video/mp4', language: 'eng-deu', high_quality: true, recording_url: link('both')},
    {mime_type: 'video/mp4', language: 'deu', high_quality: true, size: 200, recording_url: link('deu')}, {mime_type: 'video/mp4', language: 'eng', high_quality: true, size: 210, recording_url: link('eng')},
    {mime_type: 'video/mp4', language: 'eng-deu', high_quality: false, size: 90, recording_url: link('small')}, {mime_type: 'video/mp4', language: 'fra', high_quality: true, recording_url: 'https://example.org/evil.mp4'},
  ]}}) : route.fulfill({status: 404, body: ''}));
  for (const host of ['cdn', 'static']) await page.route(`https://${host}.media.ccc.de/**`, route => route.fulfill({status: 404, body: ''}));
  return state;
}
const berlin = ms => new Date(ms + 3600e3).toISOString().slice(0, 16).replace('T', ' ');
/** Sets the time for the next app.open(). */
const after = app => {app.now = berlin(end + 3600e3)};

test('a video shows up at its talk by itself, also in an open window', async ({app, page}) => {
  after(app);
  const state = await media(page, [second.guid]);
  await app.open();
  await app.X('g=>showTalk(g)', first.guid);
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(1);
  await expect(page.locator('#dlg')).toContainText('There is no recording yet');
  state.released = [second.guid, third.guid, first.guid, shop.guid, 'of-another-congress'];
  await app.X('()=>{videosAsked=0;return askVideos()}');
  await expect(page.locator('#dlg video')).toBeVisible();
  await expect(page.locator('#dlg')).not.toContainText('no recording yet');
  expect(await app.X('()=>Object.keys(videos).sort()')).toEqual([first, second, third, shop].map(t => t.guid).sort());
});

test('a list that does not arrive changes nothing', async ({app, page}) => {
  after(app);
  const state = await media(page, [first.guid]);
  await app.open();
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(1);
  state.down = true;
  await app.X('()=>{videosAsked=0;return askVideos()}');
  expect(await app.X('()=>Object.keys(videos).length')).toBe(1);
});

test('before the congress nobody is asked for videos', async ({app, page}) => {
  app.now = berlin(Date.parse(all[0].date) - 864e5);
  const state = await media(page, [first.guid]);
  await app.open();
  await app.X('()=>askVideos()');
  expect(state.asked).toBe(0);
});

test('the player offers the original first and only files of the CCC, and stops with the window', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open();
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(1);
  await app.X('g=>showTalk(g)', first.guid);
  await expect(page.locator('#dlg video')).toHaveAttribute('src', /\/eng\.mp4$/);
  expect(await page.locator('#dlg video').evaluate(v => [v.paused, v.autoplay, v.preload]), 'the user starts it').toEqual([true, false, 'none']);
  await expect(page.locator('#dlg option')).toHaveText(['English (original), 210 MB', 'German, 200 MB', 'Small, saves data, 90 MB']);
  await page.locator('#dlg select').selectOption('2');
  await expect(page.locator('#dlg video')).toHaveAttribute('src', /\/small\.mp4$/);
  expect(await page.locator('#dlg video').evaluate(v => v.paused)).toBe(true);
  await page.evaluate(() => {self.old = document.querySelector('#dlg video')});
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => [self.old.paused, self.old.hasAttribute('src')])).toEqual([true, false]);
  await app.X('g=>playVideo(g)', first.guid);
  await expect(page.locator('#dlg video'), 'the choice is kept').toHaveAttribute('src', /\/small\.mp4$/);
});

test('without a file there is a way out', async ({app, page}) => {
  after(app);
  await media(page, [first.guid], {files: false});
  await app.open();
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(1);
  await app.X('g=>playVideo(g)', first.guid);
  await expect(page.locator('#dlg')).toContainText('could not be loaded');
  await expect(page.locator('#dlg').getByRole('link', {name: 'Open on media.ccc.de'})).toHaveAttribute('href', `https://media.ccc.de/v/40c3-${first.guid.slice(0, 4)}-talk`);
});

test('talks to watch later can be ticked off, and that is synced', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await expect(page.locator('#later')).toContainText('Ready to watch (1)');
  await expect(page.locator('#later')).toContainText('Not online yet (1)');
  await page.locator(`#later [data-seen="${first.guid}"]`).click();
  await expect(page.locator('#later')).toContainText('Watched (1)');
  await expect.poll(() => app.server.picks().accepted).toEqual({[`seen:${first.guid}`]: 1});
  expect(app.server.picks().picks[first.guid], 'the pick stays').toBe('later');
  await page.locator('#undo').click();
  await expect(page.locator('#later')).toContainText('Ready to watch (1)');
});

test('watching to the end ticks a talk off', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await expect(page.locator('#later')).toContainText('Ready to watch (1)');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  await page.locator('#dlg video').evaluate(v => {
    Object.defineProperties(v, {duration: {value: 1000}, currentTime: {value: 980, writable: true}});
    v.dispatchEvent(new Event('ended'));
  });
  await expect.poll(() => app.X('g=>watched(g)', first.guid)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#later')).toContainText('Watched (1)');
});

test('a video that was begun says so, and asks where to go on', async ({app, page}) => {
  after(app);
  await media(page, [first.guid, second.guid]);
  await page.addInitScript(g => localStorage.setItem('fp-heard', JSON.stringify({[g]: [754, 2400]})), second.guid);
  await app.open('later');
  const later = page.locator('#later');
  await expect(later).toContainText('Begun (1)');
  await expect(later).toContainText('Ready to watch (1)');
  await expect(later.locator('.begun')).toContainText('Begun, 12:34 of 40:00');
  await expect(later.locator('.begun .pie')).toHaveCount(1);
  for (const [name, start] of [['Continue at 12:34', 754], ['From the start', 0]]) {
    await later.locator(`[data-watch="${second.guid}"]`).click();
    const video = page.locator('#dlg video');
    await video.evaluate(v => {v.play = () => {v.asked = true; return Promise.resolve()}});
    await page.locator('#dlg .again').getByRole('button', {name}).click();
    await expect(page.locator('#dlg .again')).toHaveCount(0);
    expect(await video.evaluate(v => {
      Object.defineProperties(v, {duration: {value: 2400}, currentTime: {value: 0, writable: true}});
      v.dispatchEvent(new Event('loadedmetadata'));
      return [v.asked, v.currentTime];
    })).toEqual([true, start]);
    await page.keyboard.press('Escape');
  }
  await later.locator(`[data-watch="${first.guid}"]`).click();
  await expect(page.locator('#dlg video')).toBeVisible();
  await expect(page.locator('#dlg .again')).toHaveCount(0);
});

test('the list behind follows when a video was begun', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  await page.locator('#dlg video').evaluate(v => {
    Object.defineProperties(v, {duration: {value: 1000}, currentTime: {value: 500, writable: true}});
    v.dispatchEvent(new Event('pause'));
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('#later')).toContainText('Begun (1)');
});

test('the mouse brings the buttons of a running video back in the Mac app', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  const seen = await page.locator('#dlg video').evaluate(async v => {
    const log = [], {x, y, width, height} = v.getBoundingClientRect(), move = () => self.hoverAt(x + width / 2, y + height / 2);
    new MutationObserver(() => log.push(v.controls)).observe(v, {attributes: true, attributeFilter: ['controls']});
    move();
    await new Promise(ok => {setTimeout(ok, 200)});
    log.push('paused');
    Object.defineProperty(v, 'paused', {value: false});
    await new Promise(ok => {setTimeout(ok, 4300)});
    for (let i = 0; i < 5; i++) move();
    await new Promise(ok => {setTimeout(ok, 200)});
    return log;
  });
  expect(seen).toEqual(['paused', false, true]);
});

test('a running video goes on in the corner, and back in its window', async ({app, page}) => {
  after(app);
  await media(page, [first.guid, second.guid]);
  await app.open('later');
  const mini = page.locator('#mini'), open = async () => {
    await page.locator(`#later [data-watch="${first.guid}"]`).click();
    await page.locator('#dlg video').evaluate(v => {
      let paused = false;
      Object.defineProperty(v, 'paused', {get: () => paused});
      v.pause = () => {paused = true; v.dispatchEvent(new Event('pause'))};
      v.play = () => {paused = false; v.dispatchEvent(new Event('play')); return Promise.resolve()};
      v.same = 'the same player';
    });
  };
  await open();
  await page.keyboard.press('Escape');
  await expect(mini).toBeVisible();
  await expect(mini).toContainText(first.title);
  await page.locator('#tabs [data-view="calendar"]').click();
  await expect(mini, 'it stays in every view').toBeVisible();
  await mini.getByRole('button', {name: 'Pause'}).click();
  await mini.getByRole('button', {name: 'Play'}).click();
  await mini.getByRole('button', {name: first.title}).click();
  await expect(mini).toBeHidden();
  expect(await page.locator('#dlg video').evaluate(v => [v.same, v.paused, v.controls])).toEqual(['the same player', false, true]);
  await page.locator('#dlg [data-shrink]').click();
  await expect(mini).toBeVisible();
  await mini.getByRole('button', {name: 'Stop'}).click();
  await expect(mini).toBeHidden();
  await app.X("()=>go('later')");
  await open();
  await page.locator('#dlg .x').click();
  await expect(page.locator('#dlg')).toBeHidden();
  await expect(mini, 'the cross ends the video').toBeHidden();
  await open();
  await page.mouse.click(4, 4);
  await expect(page.locator('#dlg')).toBeHidden();
  await expect(mini, 'a click beside the window does not').toBeVisible();
});

test('the small player can be dragged into every corner and stays there', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  await page.locator('#dlg video').evaluate(v => {Object.defineProperty(v, 'paused', {value: false}); v.pause = () => {}});
  await page.keyboard.press('Escape');
  const mini = page.locator('#mini'), size = page.viewportSize(), place = () => mini.evaluate(m => {m.getAnimations().forEach(a => a.finish()); const r = m.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]});
  await expect(mini).toBeVisible();
  for (const [corner, x, y] of [['tl', .2, .2], ['bl', .2, .8], ['tr', .8, .2], ['br', .8, .8]]) {
    const [l, t, right] = await place();
    await page.mouse.move((l + right) / 2, t + 40);
    await page.mouse.down();
    await page.mouse.move(size.width / 2, size.height / 2, {steps: 4});
    await page.mouse.move(size.width * x, size.height * y, {steps: 4});
    await page.waitForTimeout(100);
    await page.mouse.up();
    await expect(mini).toHaveAttribute('data-corner', corner);
    const [a, b, c, d] = await place();
    expect(corner[1] === 'l' ? a : size.width - c, 'close to the side').toBeLessThan(40);
    expect(corner[0] === 'b' ? d : size.height - b, 'inside the window').toBeLessThanOrEqual(size.height);
    expect(corner[0] === 't' ? b : a, 'not beyond the edge').toBeGreaterThanOrEqual(0);
    await expect(page.locator('#dlg'), 'letting go is no click').toBeHidden();
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fp-corner')))).toBe('br');
  await page.waitForTimeout(350);
  await mini.getByRole('button', {name: first.title}).click();
  await expect(page.locator('#dlg video')).toBeVisible();
});

test('a video can float above other apps, and nothing but Stop ends it then', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  await page.locator('#dlg video').evaluate(v => {
    let mode = 'inline', paused = false;
    Object.defineProperties(v, {paused: {get: () => paused}, webkitPresentationMode: {get: () => mode}});
    v.pause = () => {paused = true; v.dispatchEvent(new Event('pause'))};
    v.webkitSupportsPresentationMode = () => true;
    v.webkitSetPresentationMode = m => {mode = m; v.dispatchEvent(new Event('webkitpresentationmodechanged'))};
    v.webkitSetPresentationMode('picture-in-picture');
    self.shown = v;
  });
  const mini = page.locator('#mini'), state = () => page.evaluate(() => [self.shown.webkitPresentationMode, self.shown.paused, self.shown.isConnected]);
  await page.locator('#dlg .x').click();
  await expect(mini).toBeVisible();
  await expect(mini).toHaveClass('up');
  await page.locator('#tabs [data-view="calendar"]').click();
  expect(await state()).toEqual(['picture-in-picture', false, true]);
  await mini.getByRole('button', {name: 'Open the talk'}).click();
  await expect(page.locator('#dlg video'), 'the details open, and the video still floats').toBeAttached();
  expect(await state()).toEqual(['picture-in-picture', false, true]);
  await page.locator('#dlg .x').click();
  await expect(mini).toBeVisible();
  await page.evaluate(() => self.shown.webkitSetPresentationMode('inline'));
  await expect(page.locator('#dlg video'), 'back from the system, it goes on in the window of the talk').toBeVisible();
  expect(await state()).toEqual(['inline', false, true]);
  await page.evaluate(() => self.shown.webkitSetPresentationMode('picture-in-picture'));
  await page.locator('#dlg .x').click();
  await expect(mini).toHaveClass('up');
  await mini.getByRole('button', {name: 'Stop'}).click();
  await expect(mini).toBeHidden();
  expect(await state()).toEqual(['inline', true, false]);
});

test('the page behind an open window does not scroll', async ({app, page}) => {
  await app.open('calendar');
  await app.X('g=>showTalk(g)', first.guid);
  const places = () => page.evaluate(() => [scrollY, ...[...document.querySelectorAll('main>section')].map(s => s.scrollTop)].join());
  const before = await places();
  await page.mouse.move(5, 400);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  expect(await places()).toBe(before);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).not.toBe('hidden');
});

test('"Watch later" is only for talks that are recorded', async ({app, page}) => {
  await app.open();
  await app.X('g=>showTalk(g)', first.guid);
  const mark = page.locator('#dlg').getByRole('button', {name: 'Watch later'});
  await expect(mark).toBeVisible();
  await app.X('g=>showTalk(g)', secret.guid);
  await expect(mark).toHaveCount(0);
});

test.describe('after the last talk', () => {
  test.use({plan: plan({picks: {[first.guid]: 'go', [second.guid]: 'go', [shop.guid]: 'go', [third.guid]: 'later'}, done: {[first.guid]: 'yes:up', [second.guid]: 'yes', [shop.guid]: 'yes', [third.guid]: 'full'}})});

  test('but not a minute earlier', async ({app, page}) => {
    app.now = berlin(end - 60e3);
    await app.open('now');
    await expect(page.locator('.wrap')).toHaveCount(0);
  });

  test('Today shows the congress in numbers', async ({app, page}) => {
    await media(page, [third.guid]);
    after(app);
    await app.open();
    expect(await app.view()).toBe('now');
    const wrap = page.locator('.wrap');
    await expect(wrap.locator('.nums')).toContainText(/2\s*talks/);
    await expect(wrap.locator('.nums')).toContainText(/1\s*workshop/);
    await expect(wrap.locator('.nums')).toContainText(/1\s*too full/);
    await expect(wrap).toContainText(first.title);
    await expect(page.locator('#now')).not.toContainText('Nothing planned');
    await expect(page.locator('#now [data-watch]')).toHaveCount(1);
  });

  test('the numbers can be shared as a picture, with or without the talks', async ({app, page}) => {
    after(app);
    await app.open();
    await page.locator('#wrapshare').click();
    const picture = page.locator('#dlg .pic'), look = () => picture.evaluate(i => i.decode().then(() => [i.naturalWidth, i.src]));
    await expect(picture).toBeVisible();
    const [width, full] = await look();
    expect(width).toBe(1080);
    await page.locator('#pictalks').click();
    await expect(page.locator('#pictalks')).toHaveAttribute('aria-pressed', 'false');
    expect((await look())[1]).not.toBe(full);
    const saved = page.waitForEvent('download');
    await page.locator('#picsave').click();
    expect((await saved).suggestedFilename()).toMatch(/^my-.+\.png$/);
  });
});

test('a talk says why there is no recording', async ({app, page}) => {
  await media(page, [second.guid]);
  after(app);
  await app.open();
  await expect.poll(() => app.X('()=>Object.keys(videos).length')).toBe(1);
  for (const [t, text] of [[first, 'There is no recording yet'], [secret, 'This talk is not recorded']]) {
    await app.X('g=>showTalk(g)', t.guid);
    await expect(page.locator('#dlg')).toContainText(text);
  }
  await app.setNow(berlin(Date.parse(first.date) - 3600e3));
  await app.X('g=>showTalk(g)', first.guid);
  await expect(page.locator('#dlg')).toContainText('some hours after the talk');
});

test('a talk can be taken off the list, also one that was too full, and brought back', async ({app, page}) => {
  await media(page, [first.guid, second.guid]);
  after(app);
  await app.open('later');
  await app.X("g=>mark(g,'full',true)", second.guid);
  await expect(page.locator('#later')).toContainText('Ready to watch (2)');
  for (const [t, left] of [[second, 'Ready to watch (1)'], [first, 'Nothing to watch later']]) {
    await page.locator(`#later [data-bin="${t.guid}"]`).click();
    await expect(page.locator('#later')).toContainText(left);
  }
  await expect.poll(() => app.server.picks().picks).toEqual({});
  expect(app.server.picks().done[second.guid], 'that it was full is still known').toBe('full');
  await page.locator('#undo').click();
  await expect(page.locator('#later')).toContainText('Ready to watch (1)');
});

test('in the Mac app two fingers move the views like a carousel', async ({app, page}) => {
  await app.open('now');
  await page.setViewportSize({width: 1180, height: 820});
  const view = () => app.X('()=>view'), swipe = async (x, times = 1, y = 0) => {for (let i = 0; i < times; i++) await page.mouse.wheel(x, y)};
  await page.mouse.move(600, 500);
  await swipe(60, 10);
  await page.waitForTimeout(500);
  expect(await view(), 'in a browser the gesture belongs to the browser').toBe('now');
  await app.X('()=>wheelTurns()');
  await swipe(50, 2);
  await expect.poll(() => page.locator('#calendar').isVisible(), {message: 'the next view comes in next to this one'}).toBe(true);
  await expect.poll(() => page.locator('#calendar').isVisible(), {message: 'a short swipe goes back'}).toBe(false);
  expect(await view()).toBe('now');
  await page.waitForTimeout(200);
  await swipe(60, 12);
  await expect.poll(view).toBe('calendar');
  await page.waitForTimeout(300);
  expect(await view(), 'one swipe is one view').toBe('calendar');
  expect(await page.evaluate(() => [...document.querySelectorAll('main>section')].filter(s => !s.hidden).map(s => [s.id, s.getAttribute('style') || '']))).toEqual([['calendar', '']]);
  await swipe(-60, 12);
  await expect.poll(view).toBe('now');
  await page.waitForTimeout(300);
  // A trackpad goes on sending movements after the fingers have left, so there is no break between two swipes.
  // It starts slowly and runs out unevenly, and all of that is one swipe.
  for (const x of [1, 3, 9, 40, 80, 75, 82, 70, 78, 60, 66, 48, 55, 40, 46, 31, 36, 24, 29, 18, 23, 13, 17, 10, 12, 7, 9, 5, 6, 3, 4]) {await swipe(x); await page.waitForTimeout(25)}
  await expect.poll(view).toBe('calendar');
  await page.waitForTimeout(300);
  expect(await view(), 'one swipe is one view, also with all its momentum').toBe('calendar');
  for (let i = 0; i < 4; i++) {await swipe(0, 1, 30); await page.waitForTimeout(30)}
  for (let i = 0; i < 9; i++) {await swipe(-60); await page.waitForTimeout(30)}
  await expect.poll(view, {message: 'sideways right after scrolling'}).toBe('now');
  await page.waitForTimeout(300);
  await swipe(5, 10, 60);
  await page.waitForTimeout(400);
  expect(await view(), 'scrolling down is no swipe').toBe('now');
  const still = () => page.evaluate(() => [...document.querySelectorAll('main>section')].filter(s => !s.hidden).map(s => [s.id, s.getAttribute('style') || '']));
  for (const [tab, x] of [['now', -60], ['ratings', 60]]) {
    await app.X('v=>go(v)', tab);
    await page.waitForTimeout(200);
    for (let i = 0; i < 6; i++) {
      await swipe(x);
      await page.waitForTimeout(20);
      expect(await still(), 'nothing moves beyond the first and the last tab').toEqual([[tab, '']]);
    }
  }
});

test('from the rating to the talk with one tap', async ({app, page}) => {
  after(app);
  await app.open();
  await app.X('g=>rateSheet(g)', first.guid);
  const info = page.locator('#dlg').getByRole('button', {name: 'About this talk'});
  const [i, x] = [await info.boundingBox(), await page.locator('#dlg .x').boundingBox()];
  expect(Math.abs(i.y - x.y), 'it is next to the cross').toBeLessThan(6);
  await info.click();
  await expect(page.locator('#dlg').getByRole('button', {name: 'Share'})).toBeVisible();
});

test('the window of a talk with a video keeps its size, and the line below the video is in sight', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await page.setViewportSize({width: 1400, height: 800});
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  const video = page.locator('#dlg video'), box = () => page.locator('#dlg').boundingBox();
  await expect(video).toBeVisible();
  const before = await box(), row = await page.locator('#dlg .film .row').boundingBox();
  expect(before.width).toBeGreaterThan(700);
  expect(row.y + row.height).toBeLessThan(before.y + before.height);
  expect(row.height, 'everything is in one line').toBeLessThan(50);
  await video.evaluate(v => v.dispatchEvent(new Event('play')));
  expect(await box()).toEqual(before);
});

test('a floating video goes on after the cross, with a bar over the whole width', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  const mini = page.locator('#mini'), cross = page.locator('#dlg .x');
  // Firefox tells nothing about its own button. The page only loses the focus while the mouse is on the video.
  await page.locator('#dlg video').evaluate(v => {
    let paused = false;
    Object.defineProperty(v, 'paused', {get: () => paused});
    Object.defineProperty(v, 'mozPaintedFrames', {value: 1});
    v.play = async () => { paused = false; };
    v.pause = () => { paused = true; };
  });
  await page.locator('#dlg video').hover();
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await cross.click();
  await expect(mini).toHaveClass(/up/);
  // The place kept for a scrollbar is not part of the page. Linux has one, macOS does not.
  expect((await mini.boundingBox()).width).toBe(await page.evaluate(() => document.documentElement.getBoundingClientRect().width));
  await mini.locator('.name').click();
  await expect(page.locator('#dlg video')).toBeAttached();
  await cross.click();
  await expect(mini, 'and it is still the bar the next time').toHaveClass(/up/);
  // A click into the page gives it the focus too, and the video still floats.
  await page.waitForTimeout(450);
  await page.evaluate(() => { dispatchEvent(new Event('blur')); dispatchEvent(new Event('focus')); dispatchEvent(new PointerEvent('pointerdown')); });
  await page.waitForTimeout(400);
  await expect(mini).toHaveClass(/up/);
  // Without the mouse on the page it was the button in the floating window.
  await page.evaluate(() => { dispatchEvent(new Event('blur')); dispatchEvent(new Event('focus')); });
  await expect(page.locator('#dlg video'), 'the talk opens again').toBeVisible();
  expect(await page.locator('#dlg video').evaluate(v => v.paused)).toBe(false);
  await cross.click();
  await expect(mini, 'it does not float any more, so the cross ends it').toBeHidden();
});

test('the icons of a video are at the top, and the title keeps clear of them', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await page.setViewportSize({width: 360, height: 740});
  await app.open('later');
  await page.locator(`#later [data-watch="${first.guid}"]`).click();
  await expect(page.locator('#dlg video')).toBeVisible();
  const top = page.locator('#dlg .top');
  for (const name of ['Watch later', 'Small player', 'Share', 'Close']) await expect(top.getByRole('button', {name})).toBeVisible();
  const clear = await page.evaluate(() => {
    const h = document.querySelector('#dlg h3'), icons = [...document.querySelectorAll('#dlg .top button')].map(b => b.getBoundingClientRect());
    const fits = title => {
      h.textContent = title;
      const range = document.createRange();
      range.selectNodeContents(h);
      return [...range.getClientRects()].every(t => icons.every(i => t.right <= i.left || t.left >= i.right || t.top >= i.bottom - 8 || t.bottom <= i.top));
    };
    return ['Short', 'From Ancient Holy Instruments to Doomscrolling and Slop', 'Donaudampfschifffahrtsgesellschaft and more words'].map(fits);
  });
  expect(clear).toEqual([true, true, true]);
  await expect(page.locator('#dlg .where a')).toHaveAttribute('href', /c3nav/);
});

test('suggestions and shuffle lead back to the calendar', async ({app, page}) => {
  await app.open('calendar');
  for (const open of ['[data-sug]', '[data-view="shuffle"]']) {
    await page.locator(`#calendar ${open}`).first().click();
    await page.locator('main>section:not([hidden]) .back').click();
    expect(await app.view()).toBe('calendar');
  }
});

test('the highlights come from the own answers, not from the guess before the congress', async ({app}) => {
  after(app);
  await app.open('now');
  const order = await app.X(`()=>{const l=talks.slice(0,4);l.forEach((t,i)=>{t.score=9-i;picks[t.guid]='go'});
    done[l[0].guid]='yes:up';done[l[1].guid]='yes:up.right';done[l[2].guid]='yes:more';done[l[3].guid]='yes:down.right';
    return best(l).map(t=>l.indexOf(t))}`);
  expect(order).toEqual([2, 1, 0]);
});

test('the icons of a window stay in sight on a computer, and at the top of the text on a phone', async ({newApp}) => {
  for (const [options, stays] of [[{viewport: {width: 1100, height: 320}}, true], [{viewport: {width: 390, height: 360}, hasTouch: true, isMobile: true}, false]]) {
    const app = await newApp(options), {page} = app;
    await app.open('calendar');
    await app.X('g=>showTalk(g)', first.guid);
    const cross = page.locator('#dlg .x'), dialog = page.locator('#dlg');
    await dialog.evaluate(d => { d.scrollTop = 400; });
    expect(await dialog.evaluate(d => d.scrollTop)).toBeGreaterThan(150);
    const [c, d] = [await cross.boundingBox(), await dialog.boundingBox()];
    expect(c.y + c.height > d.y, options.isMobile ? 'phone' : 'computer').toBe(stays);
  }
});

test('Pick talks has no button for the video, the window of the talk has the player', async ({app, page}) => {
  after(app);
  await media(page, [first.guid]);
  await page.addInitScript(g => { localStorage['fp-heard'] = JSON.stringify({[g]: [754, 2400]}); }, first.guid);
  await app.open('pick');
  await app.X("g=>{const t=get(g);pos={day:t.day,round:days.find(d=>d.date===t.day).rounds.findIndex(r=>r.includes(t)),cur:g};render()}", first.guid);
  await expect.poll(() => app.X('g=>hasVideo(get(g))', first.guid)).toBeTruthy();
  await expect(page.locator('#detail h3')).toHaveText(first.title);
  await expect(page.locator('#detail [data-watch]')).toHaveCount(0);
  await app.X('g=>showTalk(g)', first.guid);
  await expect(page.locator('#dlg').getByRole('button', {name: 'Continue at 12:34'})).toBeVisible();
});
