// The line of the day in Pick talks.
import {expect, test} from './harness.js';

test.use({inner: true});
const round = app => app.X('()=>pos.round');
// In one step, because the page may draw the line again at any time.
const centre = (page, i) => page.evaluate(n => {
  const b = document.querySelector(`#rounds [data-round="${n}"]`).getBoundingClientRect();
  return [b.x + b.width / 2, b.y + b.height / 2];
}, i);

test('the mouse goes along the line, and the talks follow', async ({app, page}) => {
  await app.open('pick');
  const [x, y] = await centre(page, 1), [far] = await centre(page, 4), bubble = page.locator('#rounds output');
  await page.mouse.move(x, y);
  await expect(bubble, 'the time shows before the click').toBeVisible();
  await page.mouse.down();
  expect(await round(app)).toBe(1);
  await page.mouse.move(far + 3, y + 60, {steps: 8});
  expect(await round(app), 'also next to the line').toBe(4);
  const [time, last, count] = await app.X('()=>{const r=day().rounds[4];return [r[0].at,r.at(-1).at,r.length]}');
  await expect(bubble).toContainText(time === last ? time : `${time} to ${last}`);
  await expect(bubble).toContainText(count === 1 ? 'one talk' : `${count} talks`);
  await expect(page.locator('#rtitle')).toContainText(time);
  await page.mouse.up();
  await page.mouse.move(5, 5);
  await expect(bubble).toBeHidden();
  expect(await round(app)).toBe(4);
});

test('the arrow keys go from round to round', async ({app, page}) => {
  await app.open('pick');
  await page.locator('#rounds').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  expect(await round(app)).toBe(1);
  await expect(page.locator('#rounds')).toBeFocused();
  await expect(page.locator('#rounds')).toHaveAttribute('aria-valuetext', /^\d\d:\d\d( to \d\d:\d\d)?, /);
});

test.describe('on a phone', () => {
  test.use({viewport: {width: 360, height: 740}, hasTouch: true, isMobile: true});

  test('the thumb goes from dot to dot without letting go', async ({app, page}) => {
    await app.open('pick');
    const count = await app.X('()=>day().rounds.length'), places = [];
    for (let i = 0; i < count; i++) places.push((await centre(page, i))[0]);
    for (let i = 1; i < count; i++) expect(places[i] - places[i - 1], 'room for a finger').toBeGreaterThan(14);
    const y = (await centre(page, 0))[1], touch = (type, x, dy = 0) => page.evaluate(([t, a, b]) => {
      document.getElementById('rounds').dispatchEvent(new PointerEvent(t, {pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: a, clientY: b, bubbles: true}));
    }, [type, x, y + dy]);
    await touch('pointerdown', places[0]);
    await page.waitForTimeout(150);
    for (let i = 0; i < count; i++) {
      await touch('pointermove', places[i] + 4, 25);
      expect(await round(app)).toBe(i);
    }
    await expect(page.locator('#rounds output')).toBeVisible();
    await touch('pointerup', places.at(-1));
    expect(await round(app)).toBe(count - 1);
    // Scrolling the page over the line changes nothing.
    await touch('pointerdown', places[0]);
    await touch('pointercancel', places[0]);
    expect(await round(app)).toBe(count - 1);
    // A short tap is enough.
    await touch('pointerdown', places[2]);
    await touch('pointerup', places[2]);
    expect(await round(app)).toBe(2);
    expect(await app.view(), 'and the tab stays').toBe('pick');
  });
});

test('a card says what it overlaps in another group', async ({app, page}) => {
  await app.open('pick');
  const pair = await app.X(`()=>{for(const d of days)for(let i=1;i<d.rounds.length;i++)for(const a of d.rounds[i-1])for(const b of d.rounds[i])
    if(a.start>Date.now()&&overlap(a,b)&&!openEnd(a)&&!openEnd(b)){picks={[a.guid]:'go'};done={};breaks={};accepted={};pos={day:d.date,round:i,cur:b.guid};render();return {at:a.at,guid:b.guid,rest:d.rounds[i].filter(x=>!overlap(a,x)).map(x=>x.guid)}}}`);
  await expect(page.locator(`[data-slot="${pair.guid}"] .over-note`)).toHaveText(`Overlaps your ${pair.at} talk`);
  for (const guid of pair.rest) await expect(page.locator(`[data-slot="${guid}"] .over-note`)).toHaveCount(0);
  await app.X('()=>goRound(pos.round-1)');
  await expect(page.locator('.over-note'), 'within a group it is clear anyway').toHaveCount(0);
});

for (const width of [320, 360, 412, 1200]) test(`the bubble holds its text and stays in sight at every dot: ${width} px`, async ({newApp}) => {
  const app = await newApp({viewport: {width, height: 800}, hasTouch: width < 800, isMobile: width < 800});
  await app.open('pick');
  const wrong = await app.X(`()=>{const bad=[];for(const d of days){pos={day:d.date,round:0,cur:null};pickView();for(let i=0;i<d.rounds.length;i++){peek=i;dayLine(d);
    const o=document.querySelector('#rounds output'),b=o.getBoundingClientRect(),t=o.querySelector('b').getBoundingClientRect(),top=innerWidth<821?document.getElementById('pick').getBoundingClientRect().top:0;
    if(t.left<b.left+4||t.right>b.right-4||b.left<0||b.right>innerWidth||b.top<top)bad.push([d.date,i,o.textContent,Math.round(b.left),Math.round(b.right),Math.round(b.top-top),Math.round(t.width)].join(' '))}}
    peek=null;pickView();return bad}`);
  expect(wrong).toEqual([]);
});
