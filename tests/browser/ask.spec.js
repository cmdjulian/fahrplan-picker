// The question in the window of a talk.
import {events, expect, makePlan, programme, test} from './harness.js';

const {schedule} = programme(), talk = events(schedule).filter(t => !t.do_not_record)[3], start = Date.parse(talk.date), plan = {...makePlan(), picks: {}, done: {}, accepted: {}, breaks: {}};
test.use({inner: true, plan});

for (const [name, now, title, answers] of [
  ['before', start - 36e5, 'Do you want to see it?', ["I'll go", 'Watch later']],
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
    await expect(button(answers[0]), 'the window stays open and shows the answer').toHaveAttribute('aria-pressed', 'true');
    expect(await app.X('g=>picks[g]', talk.guid)).toBe('go');
    if (name !== 'after') return;
    await expect(button('Rate this talk')).toBeVisible();
    await button('Missed it').click();
    await expect(button('Missed it')).toHaveAttribute('aria-pressed', 'true');
    await expect(ask).toContainText('On your Watch later list.');
    await button('Take it off').click();
    await expect(button('Add to Watch later')).toBeVisible();
    await button('Yes').click();
    await button('Rate this talk').click();
    await expect(page.locator('#dlg #depth')).toBeVisible();
  });
});
