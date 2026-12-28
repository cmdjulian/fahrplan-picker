// Two devices, each with its own serve.py and browser, that share one made-up Google Drive.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {events, expect, makePlan, programme, test as base} from './harness.js';
import {startServer} from './server.js';

const python = process.env.PYTHON || 'python3', repo = fileURLToPath(new URL('../../', import.meta.url));
const talks = events(programme().schedule), mine = makePlan(), free = talks.filter(t => !mine.picks[t.guid]).map(t => t.guid);
const kept = ({picks, skipped, breaks, done, accepted}) => ({picks, skipped, breaks, done, accepted});

/** tests/python/fake_drive.py. ctl() steers it and tells what is stored. */
async function startGoogle() {
  const child = spawn(python, ['-B', join(repo, 'tests/python/fake_drive.py')], {stdio: ['pipe', 'pipe', 'inherit']});
  const [line] = await once(createInterface(child.stdout), 'line'), {url, config, login} = JSON.parse(line);
  const ctl = async (order = {}) => (await fetch(`${url}/ctl`, {method: 'POST', body: JSON.stringify(order)})).json();
  return {
    config, login, ctl,
    head: async () => JSON.parse((await ctl()).texts[0] ?? 'null'),
    stop: async () => {const gone = once(child, 'exit'); child.kill(); await gone},
  };
}

/** serve.py for a computer that has signed in. It reads its settings only at the start, so the harness's own one is replaced. */
async function startSignedIn(google, options) {
  const server = await startServer(options), {port} = new URL(server.url);
  await server.stop();
  writeFileSync(join(server.home, 'config.json'), JSON.stringify(google.config));
  writeFileSync(join(server.home, 'google.json'), JSON.stringify(google.login));
  let child;
  const start = async () => {
    // The proxy leads nowhere, so nothing but the made-up Drive can be reached.
    child = spawn(python, ['-B', join(repo, 'serve.py'), server.root, port, 'file:///nonexistent', 'file:///nonexistent'], {stdio: 'ignore', env: {...process.env, FAHRPLAN_HOME: server.home, BROWSER: 'true', http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', no_proxy: '127.0.0.1,localhost'}});
    await expect.poll(() => fetch(`${server.url}/app`).then(r => r.ok, () => false)).toBe(true);
    expect(child.exitCode).toBeNull();
  };
  const stop = async () => {if (child.exitCode === null && child.signalCode === null) {const gone = once(child, 'exit'); child.kill('SIGKILL'); await gone}};
  await start();
  return {...server, start, stop, remove: async () => {await stop(); await server.remove()}};
}

const test = base.extend({
  /** What the second device has saved before it signs in. */
  otherPlan: [null, {option: true}],

  google: async ({}, use) => { // eslint-disable-line no-empty-pattern -- Playwright wants to see the braces
    const google = await startGoogle();
    try {await use(google)} finally {await google.stop()}
  },

  server: async ({plan, inner, google}, use) => {
    const server = await startSignedIn(google, {plan, inner});
    try {await use(server)} finally {await server.remove()}
  },

  /** The second device. app is the first one. */
  other: async ({browser, app, google, otherPlan, clock, inner}, use) => {
    const server = await startSignedIn(google, {plan: otherPlan, inner}), context = await browser.newContext();
    const other = new app.constructor(await context.newPage(), server, {now: '2026-12-27 14:55', clock, inner});
    try {await use(other)} finally {await context.close(); await server.remove()}
    expect(other.errors).toEqual([]);
    expect(other.outside).toEqual([]);
  },
});

test.use({inner: true, plan: mine});

const line = app => app.page.locator('#cloud');
const synced = app => expect(line(app)).toHaveText(/^Synced with Google Drive/);
const choose = (app, guid, kind = 'go') => app.X('([g,k])=>choose(g,k)', [guid, kind]);
/** Syncs now, the way the page does when the connection is back. Otherwise it happens once a minute. */
const sync = app => app.page.evaluate(() => {dispatchEvent(new Event('online'))});
/** The plan in the page, on the disk and in the browser's storage, which must never differ for long. */
const everywhere = async app => [
  kept(await app.X('()=>state()')), kept(app.server.picks()),
  await app.page.evaluate(() => Object.fromEntries(['picks', 'skipped', 'breaks', 'done', 'accepted'].map(k => [k, JSON.parse(localStorage.getItem(`fp-${k}`))]))),
];
/** Lets both devices sync until they and Google Drive have exactly this plan. */
async function agree(google, devices, plan) {
  await expect(async () => {
    for (const d of devices) await sync(d);
    const all = [kept(await google.head()), ...(await Promise.all(devices.map(everywhere))).flat()];
    for (const p of all) expect(p).toEqual(kept(plan));
  }).toPass({timeout: 20_000, intervals: [300]});
}
const withPicks = (plan, picks) => ({...plan, picks: {...plan.picks, ...picks}});

test('a pick made on one device arrives on the other', async ({app, other, google}) => {
  await app.open();
  await synced(app);
  expect(kept(await google.head()), 'the first upload has the whole plan').toEqual(kept(mine));
  await other.open();
  await synced(other);
  expect(kept(await other.saved())).toEqual(kept(mine));

  // By hand, and without help: the page uploads it a moment later.
  await app.go('pick');
  const guid = free[0], round = await app.X('g=>day().rounds.findIndex(r=>r.some(t=>t.guid===g))', guid);
  await app.page.locator(`#rounds [data-round="${round}"]`).click();
  await app.page.locator(`#deck [data-act=go][data-g="${guid}"]`).click();
  await expect.poll(async () => (await google.head()).picks[guid]).toBe('go');
  await sync(other);
  await expect.poll(() => other.server.picks().picks[guid]).toBe('go');
  await agree(google, [app, other], withPicks(mine, {[guid]: 'go'}));
});

test.describe('with a plan on both', () => {
  const [a, b, c, d] = free, rated = Object.keys(mine.done)[0], going = Object.keys(mine.picks).filter(g => mine.picks[g] === 'go' && !mine.done[g]);

  test('removed picks, ratings and breaks travel too', async ({app, other, google}) => {
    await app.open(); await synced(app); await other.open(); await synced(other);
    await choose(other, a);
    await agree(google, [other, app], withPicks(mine, {[a]: 'go'}));
    await app.X("([g,r])=>{choose(g,'go');done[r]='yes:up.deep';picks[r]='go';save()}", [going[0], rated]);
    await other.X('d=>{breaks={...breaks};delete breaks[d];save()}', '2026-12-29');
    const plan = structuredClone(withPicks(mine, {[a]: 'go'}));
    delete plan.picks[going[0]];
    delete plan.breaks['2026-12-29'];
    plan.done[rated] = 'yes:up.deep';
    plan.picks[rated] = 'go';
    await agree(google, [app, other], plan);
  });

  test('the same talk changed on both: the later change counts', async ({app, other, google}) => {
    await app.open(); await synced(app); await other.open(); await synced(other);
    await google.ctl({down: true});
    await app.setNow('2026-12-27 15:30');
    await other.setNow('2026-12-27 15:10');
    await choose(app, a, 'later');
    await choose(other, a, 'go');
    await google.ctl({down: false});
    await agree(google, [other, app], withPicks(mine, {[a]: 'later'}));
  });

  test('uploads at the same moment', async ({app, other, google}) => {
    await app.open(); await synced(app); await other.open(); await synced(other);
    await google.ctl({together: true});
    await Promise.all([choose(app, a), choose(app, b, 'later'), choose(other, c), choose(other, d, 'later')]);
    await Promise.all([sync(app), sync(other)]);
    await expect.poll(async () => (await google.ctl()).together, 'both uploads have met').toBe(false);
    await agree(google, [app, other], withPicks(mine, {[a]: 'go', [b]: 'later', [c]: 'go', [d]: 'later'}));
  });

  test('Google Drive is down and comes back', async ({app, other, google}) => {
    await app.open(); await synced(app); await other.open(); await synced(other);
    await google.ctl({down: true});
    await choose(app, a);
    await choose(other, b, 'later');
    for (const x of [app, other]) await expect(line(x)).toHaveText('Not synced yet, it will be tried again. Google Drive answered with error 503.');
    // Nothing is lost by closing the page in the meantime.
    await app.saved();
    await app.reload();
    await expect(line(app)).toHaveText(/^Not synced yet/);
    expect(kept(await app.saved())).toEqual(kept(withPicks(mine, {[a]: 'go'})));
    await choose(app, c);
    expect(kept(await google.head())).toEqual(kept(mine));
    await google.ctl({down: false});
    await agree(google, [app, other], withPicks(mine, {[a]: 'go', [b]: 'later', [c]: 'go'}));
  });

  test('a permission that was taken back', async ({app, google}) => {
    await app.open(); await synced(app);
    await google.ctl({revoked: true});
    await choose(app, a);
    await expect(line(app)).toHaveText('Your Google sign-in has ended. Please sign in again.');
    expect(existsSync(join(app.server.home, 'google.json'))).toBe(false);
    expect(kept(await app.saved())).toEqual(kept(withPicks(mine, {[a]: 'go'})));
    expect(kept(await google.head())).toEqual(kept(mine));
  });

  test('a damaged copy in Google Drive', async ({app, google}) => {
    await app.open(); await synced(app);
    for (const text of ['{"picks": {"a"', '[1]']) {
      await google.ctl({store: text});
      await sync(app);
      await expect(line(app)).toHaveText(/^Not synced yet/);
      expect((await google.ctl()).texts, 'it is not overwritten').toEqual([text]);
      for (const p of await everywhere(app)) expect(p).toEqual(kept(mine));
      await google.ctl({store: {...mine, at: 1}});
      await sync(app);
      await synced(app);
    }
  });

  test('serve.py is gone for a while', async ({app, other, google}) => {
    await app.open(); await synced(app); await other.open(); await synced(other);
    await app.server.stop();
    await app.setNow('2026-12-27 15:00');
    await choose(app, a);
    await expect(app.page.locator('#sync')).toHaveText(/^Saved in this browser/);
    await choose(other, b);
    await app.server.start();
    await app.reload();
    await agree(google, [app, other], withPicks(mine, {[a]: 'go', [b]: 'go'}));
  });
});

test.describe('two plans that have never met', () => {
  // Every fourth of the talks that the first device does not have, and one that it has with another choice.
  const later = Object.keys(mine.picks).find(g => mine.picks[g] === 'later' && !mine.done[g]);
  const theirs = {picks: {[later]: 'go', ...Object.fromEntries(free.filter((_, i) => i % 4 === 0).map((g, i) => [g, i % 2 ? 'go' : 'later']))}, skipped: {}, breaks: {'2026-12-27': [{start: Date.parse('2026-12-27T19:00:00+01:00'), end: Date.parse('2026-12-27T20:00:00+01:00'), label: 'Dinner'}]}, done: {}, accepted: {}, at: mine.at + 6e4};
  const union = {...withPicks(mine, theirs.picks), breaks: {...mine.breaks, ...theirs.breaks}};
  test.use({otherPlan: theirs});

  test('are combined, also with the first uploads at the same moment', async ({app, other, google}) => {
    await google.ctl({together: true});
    await Promise.all([app.open(), other.open()]);
    await expect.poll(async () => (await google.ctl()).together, 'both uploads have met').toBe(false);
    await agree(google, [app, other], union);
    expect((await google.ctl()).files).toBe(1);
  });
});

test.describe('devices that only download, and windows next to each other', () => {
  const [a, b] = free, going = Object.keys(mine.picks).find(g => mine.picks[g] === 'go' && !mine.done[g]);
  /** Lets the devices sync a few times, whatever comes out. */
  const settle = async (...devices) => {for (let i = 0; i < 3; i++) for (const d of devices) {await sync(d); await d.page.waitForTimeout(300)}};
  const signedIn = async (app, other) => {await app.open(); await synced(app); await other.open(); await synced(other)};

  test('a pick removed on a device that has only downloaded so far', async ({app, other}) => {
    await signedIn(app, other);
    await choose(other, going);
    expect((await other.saved()).picks).not.toHaveProperty(going);
    await settle(other);
    expect(other.server.picks().picks).not.toHaveProperty(going);
  });

  test('a pick removed while another device has only downloaded so far', async ({app, other, google}) => {
    await signedIn(app, other);
    await choose(app, going);
    await expect.poll(async () => going in (await google.head()).picks).toBe(false);
    await settle(other, app);
    expect(app.server.picks().picks).not.toHaveProperty(going);
  });

  test('a rating changed while another device has only downloaded so far', async ({app, other, google}) => {
    const rated = Object.keys(mine.done)[0];
    await signedIn(app, other);
    await app.X("g=>{done[g]='yes:down.basic';save()}", rated);
    await expect.poll(async () => (await google.head()).done[rated]).toBe('yes:down.basic');
    await settle(other, app);
    expect(app.server.picks().done[rated]).toBe('yes:down.basic');
  });

  test('two windows next to each other on the same computer', async ({app, newApp, google}) => {
    const window2 = await newApp();
    await app.open(); await synced(app); await window2.open(); await synced(window2);
    // Right after the start a second sync follows by itself, which would hide the problem.
    await app.page.waitForTimeout(1600);
    await expect.poll(() => app.X('()=>!sharing&&!again&&!shareTimer')).toBe(true);
    await choose(window2, a);
    await expect.poll(async () => (await google.head()).picks[a]).toBe('go');
    await app.setNow('2026-12-27 14:51');
    await choose(app, b);
    await expect.poll(async () => (await google.head()).picks[b]).toBe('go');
    await settle(app, window2);
    expect((await google.head()).picks).toMatchObject({[a]: 'go', [b]: 'go'});
  });

  test('a pick while serve.py is gone and the clock is behind the other device', async ({app, other}) => {
    await signedIn(app, other);
    await choose(other, a);
    await settle(other, app);
    expect(app.server.picks().picks[a]).toBe('go');
    await app.server.stop();
    await choose(app, b);
    await expect(app.page.locator('#sync')).toHaveText(/^Saved in this browser/);
    await app.server.start();
    await app.reload();
    await app.saved();
    expect(app.server.picks().picks[b]).toBe('go');
  });
});

test('the login is not served', async ({app}) => {
  await app.open();
  const secret = JSON.parse(readFileSync(join(app.server.home, 'google.json'), 'utf8')).access_token;
  for (const path of ['google.json', 'config.json', 'app', '../home/google.json']) expect(await (await fetch(`${app.server.url}/${path}`)).text()).not.toContain(secret);
});
