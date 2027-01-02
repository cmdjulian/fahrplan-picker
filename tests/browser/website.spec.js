// The website without a server (web/web.js), with a stand-in for Google's sign-in and Google Drive.
import {execFileSync} from 'node:child_process';
import {cpSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect} from '@playwright/test';
import {events, programme} from './data.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const repo = path => readFileSync(new URL(`../../${path}`, import.meta.url));
const TYPES = {html: 'text/html', js: 'text/javascript', json: 'application/json', css: 'text/css', woff2: 'font/woff2', webmanifest: 'application/manifest+json'};
const guids = events(programme().schedule).map(e => e.guid);

let site, address;
test.beforeAll(async () => {
  const files = {'index.html': repo('index.html'), 'web.js': repo('web/web.js'), 'player.js': repo('player.js'), 'sw.js': repo('web/sw.js'), 'icon.png': repo('web/icon.png'), 'icon-home.png': repo('web/icon-home.png'), 'app.webmanifest': repo('web/app.webmanifest')};
  for (const [name, json] of Object.entries(programme())) files[`${name}.json`] = JSON.stringify(json);
  // Under load WebKit lets a request past context.route now and then, and the real schedule would open a window over the page.
  files['event.json'] = JSON.stringify({...programme().event, schedule: 'http://127.0.0.1:9/schedule.json', workshops: 'http://127.0.0.1:9/workshops.json'});
  site = createServer((request, response) => {
    const path = request.url.split('?')[0].replace(/^\/picker\//, '') || 'index.html';
    const body = files[path] ?? (/^fonts\/[\w.-]+$/.test(path) ? repo(path) : null);
    response.writeHead(body ? 200 : 404, {'Content-Type': TYPES[path.split('.').pop()] ?? 'text/plain'}).end(body);
  }).listen(0, '127.0.0.1');
  await new Promise(done => {site.once('listening', done)});
  address = `http://127.0.0.1:${site.address().port}/picker/`;
});
test.afterAll(() => site.close());

/** Google as the page sees it. mode says how the sign-in window ends. */
class Google {
  revisions = []; token = 't1'; mode = 'ok'; down = false; race = null; listFails = 0;
  add(state) {this.revisions.push({id: `r${this.revisions.length + 1}`, text: typeof state === 'string' ? state : JSON.stringify(state)}); return this.revisions.at(-1).id}
  get head() {return JSON.parse(this.revisions.at(-1).text)}
  change(edit) {const state = this.head; edit(state); return {...state, at: Date.now() + 1}}

  async browser(browser) {
    const context = await browser.newContext({viewport: {width: 412, height: 892}, serviceWorkers: 'block'});
    await context.route('https://**', route => route.abort());
    await context.exposeFunction('signInResult', () => ({mode: this.mode, token: this.token}));
    await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({contentType: 'text/javascript', body: `
      self.prompts = [];
      self.google = {accounts: {oauth2: {initTokenClient: c => ({async requestAccessToken() {
        prompts.push(c.prompt);
        const {mode, token} = await signInResult();
        if (mode === 'silent') return;
        if (mode === 'closed') c.error_callback({type: 'popup_closed'});
        else c.callback({access_token: token, expires_in: 3599, scope: mode === 'refused' ? 'openid' : '${SCOPE}'});
      }})}}};`}));
    await context.route('https://www.googleapis.com/**', route => this.answer(route));
    return context;
  }

  answer(route) {
    const request = route.request(), {pathname} = new URL(request.url()), method = request.method();
    const send = (status, body) => route.fulfill({status, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: {'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': '*'}});
    if (method === 'OPTIONS') return send(200, {});
    if (this.down) return route.abort();
    if (request.headers().authorization !== `Bearer ${this.token}`) return send(401, {});
    if (method === 'GET' && pathname === '/drive/v3/files') return send(200, {files: this.revisions.length ? [{id: 'f1', name: 'picks.json', headRevisionId: this.revisions.at(-1).id}] : []});
    if (method === 'POST') {this.add(request.postData().split('\r\n\r\n')[2].split('\r\n--')[0]); return send(200, {id: 'f1'})}
    if (method === 'PATCH') {if (this.race) this.add(this.race); this.race = null; return send(200, {headRevisionId: this.add(request.postData())})}
    if (pathname.endsWith('/revisions')) return this.listFails-- > 0 ? send(503, {}) : send(200, {revisions: this.revisions.map(({id}) => ({id}))});
    const found = this.revisions.find(r => r.id === pathname.split('/').pop());
    return found ? send(200, found.text) : send(404, {});
  }
}

const loaded = page => page.waitForFunction(() => document.getElementById('status')?.hidden);
/** The tour of the first start has tests of its own. */
const noTour = page => page.addInitScript(() => {localStorage['fp-tour'] = '1'});

async function open(context, errors = []) {
  const page = await context.newPage();
  await noTour(page);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(address);
  await loaded(page);
  return page;
}
const stored = (page, key = 'picks') => page.evaluate(k => JSON.parse(localStorage[`fp-${k}`] ?? 'null'), key);
/** Changes the picks as the page saves them, and starts it again. */
async function choose(page, guid, value = 'go') {
  await page.evaluate(([g, v]) => {
    const picks = JSON.parse(localStorage['fp-picks'] ?? '{}');
    if (v) picks[g] = v; else delete picks[g];
    localStorage['fp-picks'] = JSON.stringify(picks);
    localStorage['fp-at'] = Math.max(Date.now(), JSON.parse(localStorage['fp-at'] ?? '0') + 1);
  }, [guid, value]);
  await page.reload();
  await loaded(page);
}
const settings = page => page.evaluate(() => {document.getElementById('dlg').close(); location.hash = 'settings'});
async function signIn(page) {await settings(page); await page.click('#signin')}
const going = async source => Object.keys(source instanceof Google ? source.head.picks : await stored(source)).sort();
const chosen = (...numbers) => numbers.map(i => guids[i]).sort();

test('without an account the picks stay in the browser', async ({browser}) => {
  const google = new Google(), errors = [], page = await open(await google.browser(browser), errors);
  await choose(page, guids[0]);
  await settings(page);
  await expect(page.locator('#signin')).toBeVisible();
  await expect(page.locator('#resume')).toBeHidden();
  await expect(page.locator('#sync')).toHaveText('Your picks are saved in this browser.');
  expect(google.revisions).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('the page leaves the functions of the browser alone', async ({browser}) => {
  // A function named open once replaced window.open, and Google could not open its window.
  const page = await (await browser.newContext()).newPage();
  await page.goto(address);
  await loaded(page);
  const replaced = await page.evaluate(() => {
    const frame = document.body.appendChild(document.createElement('iframe')), clean = frame.contentWindow;
    return Object.getOwnPropertyNames(clean).filter(k => {
      try {return typeof clean[k] === 'function' && typeof window[k] === 'function' && !/native code/.test(Function.prototype.toString.call(window[k])) && /native code/.test(Function.prototype.toString.call(clean[k]))} catch {return false}
    });
  });
  expect(replaced).toEqual([]);
});

test('a sign-in that does not work can be repeated', async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  for (const [mode, message] of [['closed', /cancelled/], ['refused', /tick the box/], ['silent', /click again/]]) {
    google.mode = mode;
    await signIn(page);
    await expect(page.locator('#cloud')).toHaveText(message, {timeout: 13e3});
    await expect(page.locator('#signin')).toBeEnabled();
  }
  expect(google.revisions).toHaveLength(0);
});

test('two browsers and another device end up with the same picks', async ({browser}) => {
  const google = new Google(), first = await open(await google.browser(browser));
  await choose(first, guids[0]);
  await signIn(first);
  await expect.poll(() => google.revisions.length && going(google)).toEqual(chosen(0));
  google.add(google.change(s => {s.picks[guids[5]] = 'go'}));
  await choose(first, guids[9]);
  await expect.poll(() => going(google)).toEqual(chosen(0, 5, 9));
  const second = await open(await google.browser(browser));
  await choose(second, guids[20]);
  await signIn(second);
  await expect.poll(() => going(google)).toEqual(chosen(0, 5, 9, 20));
  await expect.poll(() => going(second)).toEqual(chosen(0, 5, 9, 20));
});

test('an empty browser takes the picks over and uploads nothing', async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  google.add({picks: {[guids[1]]: 'go', [guids[2]]: 'later'}, at: 5});
  await signIn(page);
  await expect(page.locator('#cloud')).toHaveText(/^Synced/);
  expect(await going(page)).toEqual(chosen(1, 2));
  expect(google.revisions).toHaveLength(1);
});

test('a pick removed after only downloading stays removed', async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  google.add({picks: {[guids[1]]: 'go', [guids[2]]: 'go', [guids[3]]: 'go'}, at: 5});
  await signIn(page);
  await expect(page.locator('#cloud')).toHaveText(/^Synced/);
  await choose(page, guids[1], null);
  await expect.poll(() => going(google)).toEqual(chosen(2, 3));
  google.add(google.change(s => {delete s.picks[guids[2]]}));
  await page.reload();
  await expect.poll(() => going(page)).toEqual(chosen(3));
});

for (const listFails of [0, 1]) test(`a change in the same moment is not lost${listFails ? ', also if Drive cannot say so at first' : ''}`, async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  await choose(page, guids[0]);
  await signIn(page);
  await expect(page.locator('#cloud')).toHaveText(/^Synced/);
  google.race = google.change(s => {s.picks[guids[12]] = 'go'});
  google.listFails = listFails;
  await choose(page, guids[15]);
  if (listFails) {await settings(page); await expect(page.locator('#cloud')).toHaveText(/^Not synced/); await page.evaluate(() => dispatchEvent(new Event('online')))}
  await expect.poll(() => going(google)).toEqual(chosen(0, 12, 15));
  await expect.poll(() => going(page)).toEqual(chosen(0, 12, 15));
});

test('after an hour one click goes on', async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  await choose(page, guids[0]);
  await signIn(page);
  await expect.poll(() => google.revisions.length).toBe(1);
  google.token = 't2';
  await choose(page, guids[4]);
  await expect(page.locator('#resume')).toBeVisible();
  expect(await going(page)).toEqual(chosen(0, 4));
  expect(await going(google)).toEqual(chosen(0));
  await page.click('#resumenow');
  await expect.poll(() => going(google)).toEqual(chosen(0, 4));
  await expect(page.locator('#resume')).toBeHidden();
  expect(await page.evaluate(() => self.prompts.at(-1))).toBe('');
});

test('Drive down, and a damaged copy in Drive', async ({browser}) => {
  const google = new Google(), page = await open(await google.browser(browser));
  await choose(page, guids[0]);
  await signIn(page);
  await expect.poll(() => google.revisions.length).toBe(1);
  google.down = true;
  await choose(page, guids[4]);
  await settings(page);
  await expect(page.locator('#cloud')).toHaveText(/^Not synced/);
  google.down = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => going(google)).toEqual(chosen(0, 4));
  await expect(page.locator('#cloud')).toHaveText(/^Synced/);
  google.add('{"picks":[]}');
  const count = google.revisions.length;
  await choose(page, guids[6]);
  await settings(page);
  await expect(page.locator('#cloud')).toHaveText(/damaged/);
  expect(google.revisions).toHaveLength(count);
  expect(await going(page)).toEqual(chosen(0, 4, 6));
});

test('signing out counts for every tab and keeps the picks', async ({browser}) => {
  const google = new Google(), context = await google.browser(browser), page = await open(context);
  await choose(page, guids[0]);
  await signIn(page);
  await expect(page.locator('#cloud')).toHaveText(/^Synced/);
  const other = await open(context);
  await settings(other);
  await expect(other.locator('#signout')).toBeVisible();
  await page.click('#signout');
  for (const tab of [page, other]) await expect(tab.locator('#signin')).toBeVisible();
  expect(await going(page)).toEqual(chosen(0));
  expect(await stored(page, 'google')).toBeNull();
});

test('the page starts without a connection once it was open', async ({browser, browserName}) => {
  test.skip(browserName === 'webkit', 'Playwright cannot take WebKit offline with a service worker.');
  const context = await browser.newContext(), page = await context.newPage();
  await context.route('https://**', route => route.abort());
  await page.goto(address);
  await loaded(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('talk-picker')).keys()).length)).toBeGreaterThan(6);
  await context.setOffline(true);
  await page.reload();
  await loaded(page);
  await expect(page.locator('#pick')).not.toBeEmpty();
  await context.close();
});

for (const [device, userAgent, link] of [
  ['Android', 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36', /^intent:\/\/.*\/t\/ID\/#Intent;scheme=https;package=dev\.cmdjulian\.fahrplan;S\.browser_fallback_url=https%3A.*;end$/],
  ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.0 Safari/605.1.15', /^talkpicker:\/\/talk\/ID$/],
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1', null],
]) test(`a shared talk offers the app: ${device}`, async ({browser}) => {
  const context = await browser.newContext({userAgent, serviceWorkers: 'block'}), page = await context.newPage();
  await context.route('https://**', route => route.abort());
  // Playwright's WebKit is the one of an iPhone and a Mac at once.
  await page.addInitScript(() => {delete Navigator.prototype.standalone});
  const e = events(programme().schedule)[3], id = `40c3-${e.guid.slice(0, 8)}`;
  await page.goto(`${address}#talk=${id}`);
  await loaded(page);
  await expect(page.locator('#dlg h3').first()).toHaveText(e.title);
  const button = page.getByRole('link', {name: 'Open in the app'});
  if (link) {
    expect((await button.getAttribute('href')).replace(id, 'ID')).toMatch(link);
    expect((await button.boundingBox()).y, 'above the text').toBeLessThan((await page.locator('#dlg .where').boundingBox()).y);
  }
  else await expect(button).toHaveCount(0);
  await context.close();
});

test('the tab and the home screen have an icon', async ({page}) => {
  await page.route('https://**', route => route.abort());
  await page.goto(address);
  const sizes = await page.evaluate(() => Promise.all([...document.querySelectorAll('link[rel~=icon],link[rel=apple-touch-icon]')].map(async l => {const i = new Image(); i.src = l.href; await i.decode(); return i.naturalWidth > 0})));
  expect(sizes).toEqual([true, true, true]);
});

test('the page of a link passes it on to the app, and to the website without one', async ({browser, browserName}, info) => {
  test.skip(browserName === 'webkit', 'The pages are made with Chromium.');
  const out = info.outputPath('site'), write = (name, data) => writeFileSync(join(out, name), data);
  cpSync(new URL('../../fonts', import.meta.url), join(out, 'fonts'), {recursive: true});
  write('index.html', repo('index.html'));
  for (const [name, json] of Object.entries(programme())) write(`${name}.json`, JSON.stringify(json));
  execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/build-share.js', import.meta.url)), out]);
  const e = events(programme().schedule)[3], id = `40c3-${e.guid.slice(0, 8)}`, html = readFileSync(join(out, 't', id, 'index.html'), 'utf8');
  expect(html).toContain('card.png"');
  const visit = async userAgent => {
    const page = await browser.newPage({userAgent}), base = 'http://site.test/picker/', jumps = [];
    const session = await page.context().newCDPSession(page);
    await session.send('Page.enable');
    session.on('Page.frameRequestedNavigation', n => jumps.push(n.url));
    await page.route(`${base}**`, route => route.fulfill({contentType: 'text/html', body: route.request().url().includes('/t/') ? html : '<title>website</title>'}));
    await page.goto(`${base}t/${id}/`);
    await page.waitForURL(`${base}#talk=${id}`);
    await page.close();
    return jumps.filter(u => u.startsWith('intent:'));
  };
  const chrome = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
  const [jump, ...more] = await visit(chrome);
  expect(more).toEqual([]);
  expect(jump).toContain(`intent://site.test/picker/t/${id}/#Intent;scheme=https;package=dev.cmdjulian.fahrplan;`);
  expect(decodeURIComponent(jump)).toContain(`http://site.test/picker/?app=no#talk=${id};end`);
  expect(await visit(chrome.replace('Pixel 9', 'Pixel 9; wv')), 'inside another app').toEqual([]);
  expect(await visit('Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1')).toEqual([]);
});

test('Android without the app gets a link to it', async ({browser}) => {
  const context = await browser.newContext({userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/143.0 Mobile', serviceWorkers: 'block'}), page = await context.newPage();
  await context.route('https://**', route => route.abort());
  await page.goto(`${address}?app=no#talk=40c3-${guids[3].slice(0, 8)}`);
  await loaded(page);
  await expect(page.getByRole('link', {name: 'Get the app'})).toHaveAttribute('href', 'https://github.com/cmdjulian/fahrplan-picker/releases/latest');
  await context.close();
});

test('the website offers the app only where it is installed', async ({browser}) => {
  for (const apps of [[{platform: 'play', id: 'dev.cmdjulian.fahrplan'}], []]) {
    const context = await browser.newContext({serviceWorkers: 'block'}), page = await context.newPage();
    await context.route('https://**', route => route.abort());
    await noTour(page);
    await page.addInitScript(l => {navigator.getInstalledRelatedApps = async () => l}, apps);
    await page.goto(address);
    await loaded(page);
    const open = page.getByRole('link', {name: 'Open it'});
    if (apps.length) {
      await expect(open).toHaveAttribute('href', /^intent:\/\/.*package=dev\.cmdjulian\.fahrplan;end$/);
      await page.getByRole('button', {name: 'Stay here'}).click();
      await page.reload();
      await loaded(page);
    }
    await expect(open).toHaveCount(0);
    await context.close();
  }
});
