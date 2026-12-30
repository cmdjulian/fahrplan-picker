// The question in the window of a talk.
import {events, expect, makePlan, programme, test} from './harness.js';

const {schedule} = programme(), talk = events(schedule).filter(t => !t.do_not_record)[3], start = Date.parse(talk.date), plan = {...makePlan(), picks: {}, done: {}, accepted: {}, breaks: {}};
test.use({inner: true, plan});

for (const [name, now, title, answers] of [
  ['before', start - 36e5, 'Are you going?', ["I'll go"]],
  ['during', start + 6e5, 'Are you there?', ["I'm here", 'Too full']],
  ['after', start + 864e5, 'Were you there?', ['Yes', 'Missed it', 'Too full']],
]) test.describe(name, () => {
  // The clock of the tests wants the local time of the congress.
  test.use({now: new Date(now + 36e5).toISOString().slice(0, 16).replace('T', ' ')});

  test(`the window asks what fits the time: ${name}`, async ({app, page}) => {
    await app.open('calendar');
    await app.X('g=>showTalk(g)', talk.guid);
    const ask = page.locator('#dlg .ask'), button = n => ask.getByRole('button', {name: n, exact: true});
    await expect(ask.locator('#asked')).toHaveText(title);
    await expect(ask.locator('.seg button')).toHaveText(answers);
    await button(answers[0]).click();
    expect(await app.X('g=>picks[g]', talk.guid)).toBe('go');
    if (name !== 'after') return expect(button(answers[0]), 'the window stays open and shows the answer').toHaveAttribute('aria-pressed', 'true');
    await expect(ask.locator('#asked')).toHaveText('You were there. How was it?');
    await button('Liked it').click();
    await expect(ask, 'an answered question is only a line').toHaveText('You were there and liked itChange');
    await button('Change').click();
    await expect(button('Liked it')).toHaveAttribute('aria-pressed', 'true');
    await ask.locator('#depth').fill('2');
    await button('Done').click();
    await expect(ask).toHaveText('You were there and liked itToo deepChange');
    await button('Change').click();
    await button('I was not there').click();
    await button('Missed it').click();
    await expect(ask).toHaveText('You missed itChange');
    const mark = page.locator('#dlg .top').getByRole('button', {name: 'Watch later'});
    await expect(mark, 'a missed talk is on the list').toHaveAttribute('aria-pressed', 'true');
    await button('Change').click();
    await button('Yes').click();
    await expect(mark, 'and leaves it if it was not missed after all').toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('the list to watch', () => {
  test.use({now: new Date(start + 36e5 + 90 * 6e4).toISOString().slice(0, 16).replace('T', ' ')});

  test('has nothing to do with being there', async ({app, page}) => {
    await app.open('calendar');
    const state = () => app.X('g=>[picks[g]||"",listed(g),was(g),toWatch().some(t=>t.guid===g)]', talk.guid);
    await app.X('g=>showTalk(g)', talk.guid);
    const mark = page.locator('#dlg .top').getByRole('button', {name: 'Watch later'}), ask = page.locator('#dlg .ask');
    await mark.click();
    expect(await state(), 'only on the list').toEqual(['later', true, false, true]);
    await ask.getByRole('button', {name: 'Yes'}).click();
    await ask.getByRole('button', {name: 'Liked it'}).click();
    expect(await state(), 'who was there does not need the recording').toEqual(['go', false, true, false]);
    await expect(mark).toHaveAttribute('aria-pressed', 'false');
    await mark.click();
    await ask.getByRole('button', {name: 'Change'}).click();
    await ask.getByRole('button', {name: 'It was okay'}).click();
    expect(await state(), 'unless it is put there again').toEqual(['go', true, true, true]);
    await page.locator('#dlg .x').click();
    await expect(page.locator(`#calendar .ev.go[data-open="${talk.guid}"] .flag`).first(), 'the calendar shows both').toBeVisible();
    await app.X('g=>dropLater(g)', talk.guid);
    expect(await state(), 'off the list, but still in the plan').toEqual(['go', false, true, false]);
    await app.X('g=>toList(g)', talk.guid);
    const saved = await app.saved();
    expect([saved.picks[talk.guid], saved.accepted[`list:${talk.guid}`]]).toEqual(['go', 1]);
    await app.X("g=>choose(g,'go')", talk.guid);
    expect((await state()).slice(0, 2), 'out of the plan, still on the list').toEqual(['later', true]);
  });

  test('both can be chosen on the card in Pick talks', async ({app, page}) => {
    await app.open('pick');
    await app.X("g=>{const t=get(g);pos={day:t.day,round:days.find(d=>d.date===t.day).rounds.findIndex(r=>r.includes(t)),cur:g};render()}", talk.guid);
    const button = act => page.locator(`#deck [data-act="${act}"][data-g="${talk.guid}"]`);
    for (const [first, second] of [['go', 'later'], ['later', 'go']]) {
      await button(first).click();
      await button(second).click();
      for (const act of ['go', 'later']) await expect(button(act)).toHaveAttribute('aria-pressed', 'true');
      await button('go').click();
      await expect(button('later')).toHaveAttribute('aria-pressed', 'true');
      await button('later').click();
      expect(await app.X('g=>[picks[g],accepted["list:"+g]].filter(Boolean)', talk.guid)).toEqual([]);
    }
  });
});
