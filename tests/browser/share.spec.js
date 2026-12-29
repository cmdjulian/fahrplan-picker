// Sharing a talk, and what a shared link does.
import {readFileSync} from 'node:fs';
import {events, expect, makePlan, programme, test} from './harness.js';

const {schedule, workshops, event} = programme(), talk = events(schedule)[20], shop = events(workshops)[5];
const id = t => `${event.id}-${t.guid.slice(0, 8)}`, url = t => `${event.site}t/${id(t)}/`;
test.use({inner: true, plan: makePlan()});

/** Takes the place of the clipboard. */
const catchShare = page => page.addInitScript(() => {self.shared = []; Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async url => {self.shared.push({url})}}})});

test('a talk and a workshop can be shared', async ({app, page}) => {
  await catchShare(page);
  await app.open();
  for (const t of [talk, shop]) {
    await app.X('g=>showTalk(g)', t.guid);
    await page.locator('#dlg').getByRole('button', {name: 'Share'}).click();
    const shared = await page.evaluate(() => self.shared.pop());
    expect(shared.url).toBe(url(t));
    await page.evaluate(() => document.getElementById('dlg').close());
  }
});

test('the details next to the list can be shared too', async ({app, page}) => {
  await catchShare(page);
  await app.open(`talk=${id(talk)}`);
  await page.evaluate(() => document.getElementById('dlg').close());
  await page.locator('#detail').getByRole('button', {name: 'Share'}).click();
  expect(await page.evaluate(() => self.shared.pop().url)).toBe(url(talk));
});

test('the card on Today has the icon in its corner', async ({app, page}) => {
  await catchShare(page);
  await app.open(`talk=${id(talk)}`);
  await page.evaluate(() => document.getElementById('dlg').close());
  await app.X('t=>{$("now").innerHTML="<div class=next>"+shareBtn(t)+"<p>Now, until 18:45</p><div class=big>modify</div></div>";$("pick").hidden=true;$("now").hidden=false}', talk);
  const button = page.locator('.next').getByRole('button', {name: 'Share'}), [a, b] = [await button.boundingBox(), await page.locator('.next').boundingBox()];
  expect(b.x + b.width - a.x - a.width).toBeLessThan(20);
  expect(a.y - b.y).toBeLessThan(20);
  expect((await button.innerText()).trim(), 'only the icon').toBe('');
});

test('the icon says that the link is copied, also where the browser has a share window', async ({app, page}) => {
  await page.addInitScript(() => {Object.defineProperty(navigator, 'share', {configurable: true, value: () => {throw Error('not wanted')}}); Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async x => {self.copied = x}}})});
  await app.open();
  await app.X('g=>showTalk(g)', talk.guid);
  await page.locator('#dlg').getByRole('button', {name: 'Share'}).click();
  // The icon turns into a tick and back. A message would be below the window.
  const icon = page.locator('#dlg .share');
  await expect(icon).toHaveClass(/copied/);
  await expect(icon).toHaveAccessibleName('Link copied');
  await expect(page.locator('#toast')).not.toContainText('copied');
  await expect(icon).not.toHaveClass(/copied/);
  await expect(icon).toHaveAccessibleName('Share');
  expect(await page.evaluate(() => self.copied)).toBe(url(talk));
});

test('a shared link opens the talk, at the start and later', async ({app, page}) => {
  await app.open(`talk=${id(talk)}`);
  await expect(page.locator('#dlg h3').first()).toHaveText(talk.title);
  await page.evaluate(() => document.getElementById('dlg').close());
  expect(await app.view()).toBe('pick');
  await expect(page.locator('#pick')).toContainText(talk.title);
  await page.evaluate(x => {location.hash = `talk=${x}`}, id(shop));
  await expect(page.locator('#dlg h3').first()).toHaveText(shop.title);
  expect(new URL(page.url()).hash).toBe('#workshops');
  expect(app.server.picks().picks, 'looking at it is no pick').toEqual(makePlan().picks);
});

test('a talk that only the newest schedule has is shown once that has arrived', async ({app, page}) => {
  const newer = structuredClone(schedule), day = newer.schedule.conference.days[1], room = Object.keys(day.rooms)[0];
  const added = {...day.rooms[room][0], guid: 'fedcba98-0000-4000-8000-000000000000', id: 999999, title: 'Added this morning'};
  day.rooms[room].push(added);
  let release;
  const wait = new Promise(done => {release = done});
  await page.route('**/latest.json', async route => {await wait; await route.fulfill({json: newer})});
  await app.open(`talk=${id(added)}`);
  await expect(page.locator('#toast')).toContainText('not in the schedule here yet');
  release();
  await expect(page.locator('#dlg')).toContainText('Added this morning');
});

test('nonsense in the address does no harm', async ({app, page}) => {
  for (const x of ['talk=', 'talk=x', 'talk=39c3-1234abcd', 'talk=<img src=x>', 'talk=40c3-']) {
    await app.open(x);
    await expect(page.locator('#dlg[open] h3')).toHaveCount(0);
  }
});

test.describe('a crowded network', () => {
  test('a file that gets lost or arrives in half is loaded again', async ({app, page}) => {
    let lost = 0, half = 0;
    await page.route('**/schedule.json', route => lost++ ? route.continue() : route.abort());
    await page.route('**/notes.json', route => half++ ? route.continue() : route.fulfill({contentType: 'application/json', body: '[{"id": 1, "bu'}));
    await app.open();
    expect([lost, half]).toEqual([2, 2]);
    await expect(page.locator('#status')).toBeHidden();
  });

  test('without any connection it says so and offers another try', async ({app, page, server}) => {
    let down = true;
    await page.route('**/schedule.json', route => down ? route.abort() : route.continue());
    await page.goto(`${server.url}/`);
    await expect(page.locator('#status')).toContainText('Please check your connection', {timeout: 12_000});
    await expect(page.locator('#status')).toContainText('schedule.json');
    down = false;
    await page.getByRole('button', {name: 'Try again'}).click();
    await app.settled();
  });
});

test('Safari before 15.4 can start the page', async ({app, page}) => {
  await page.addInitScript(() => {delete Array.prototype.at; delete Array.prototype.findLast; delete Object.hasOwn; delete AbortSignal.timeout});
  await app.open('calendar');
  await expect(page.locator('#calendar .daynav')).toBeVisible();
});

test('a browser without windows of its own gets a simple one', async ({app, page}) => {
  await page.addInitScript(() => {delete HTMLDialogElement.prototype.showModal; delete HTMLDialogElement.prototype.close; delete HTMLDialogElement.prototype.open});
  await app.open(`talk=${id(talk)}`);
  await expect(page.locator('#dlg')).toBeVisible();
  await expect(page.locator('#dlg h3').first()).toHaveText(talk.title);
  await page.evaluate(() => document.getElementById('dlg').close());
  await expect(page.locator('#dlg')).toBeHidden();
});

test('a browser that cannot look back in a search still finds whole words', async ({app, page}) => {
  await page.addInitScript(() => {const R = RegExp; self.RegExp = new Proxy(R, {apply: (_, t, a) => {if (String(a[0]).includes('(?<!')) throw SyntaxError('invalid group specifier name'); return R(...a)}})});
  await app.open();
  const found = await app.X(`()=>{const r=RegExp(BEFORE+'(?:art)(?![\\\\p{L}])','iu');return [BEFORE.includes('<'),r.test('Art'),r.test('the art'),r.test('smart')]}`);
  expect(found).toEqual([false, true, true, false]);
});

test('the code of the page is wrapped in a function', () => {
  // Safari before 16 loses the variables of a plain block in the functions inside, and the page does not start.
  const page = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  expect(page).toMatch(/\n\(\(\)=>\{\nconst \$=/);
});

test('new-event.sh keeps the address that shared links need', () => {
  expect(readFileSync(new URL('../../new-event.sh', import.meta.url), 'utf8')).toContain('$site');
});

test('a tap anywhere on the card on Today opens the talk, its buttons stay their own', async ({app, page}) => {
  await catchShare(page);
  const t = events(schedule).find(e => makePlan().picks[e.guid] === 'go'), start = Date.parse(t.date);
  await page.clock.setFixedTime(start - 40 * 60e3);
  await app.open('now');
  const card = page.locator('.next', {has: page.locator('[data-open]')}).first(), title = (await card.locator('h3').innerText()).trim();
  await expect(card.getByText('Details')).toHaveCount(0);
  const room = await card.locator('.big').boundingBox();
  await page.mouse.click(room.x + 5, room.y + 5);
  await expect(page.locator('#dlg h3').first()).toHaveText(title);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dlg')).toBeHidden();
  const box = await card.boundingBox();
  await page.mouse.click(box.x + 6, box.y + box.height - 6);
  await expect(page.locator('#dlg h3').first()).toHaveText(title);
  await page.keyboard.press('Escape');
  await card.getByRole('button', {name: 'Share'}).click();
  expect(await page.evaluate(() => self.shared.length)).toBe(1);
  await expect(page.locator('#dlg')).toBeHidden();
  // The links and buttons of the card lie above the area that opens the talk.
  const covered = await page.locator('.next .row > *').evaluateAll(l => l.filter(e => {e.scrollIntoView({block: 'center'}); const b = e.getBoundingClientRect(); return !e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))}).map(e => e.textContent));
  expect(covered).toEqual([]);
});

for (const plain of [false, true]) test(`a click next to a window closes it and does nothing else${plain ? ', also in old browsers' : ''}`, async ({app, page}) => {
  if (plain) await page.addInitScript(() => {delete HTMLDialogElement.prototype.showModal; delete HTMLDialogElement.prototype.close; delete HTMLDialogElement.prototype.open});
  await app.open('calendar');
  const dialog = page.locator('#dlg'), tab = await page.locator('#tabs [data-view=workshops]').boundingBox();
  await app.X('g=>showTalk(g)', talk.guid);
  const box = await dialog.boundingBox();
  await page.mouse.click(box.x + 4, box.y + 4);
  await expect(dialog, 'its own edge').toBeVisible();
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x - 40, box.y + 60);
  await page.mouse.up();
  await expect(dialog, 'marking text').toBeVisible();
  await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2);
  await expect(dialog).toBeHidden();
  expect(await app.view()).toBe('calendar');
});
