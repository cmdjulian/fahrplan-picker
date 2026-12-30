import {readFileSync} from 'node:fs';
import {expect, test} from './harness.js';

test.use({inner: true});

test('the planned talks can be saved for a calendar', async ({app, page}) => {
  await app.open('settings');
  const planned = await app.X(`()=>{talks[0].title='Commas, semicolons; and a \\\\ in a very long title that needs more than one line, äöü 🎉🎉🎉🎉🎉🎉🎉🎉';return going().map(t=>[t.guid,t.start,t.end])}`);
  expect(planned.length).toBeGreaterThan(0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#ics').click()]);
  expect(file.suggestedFilename()).toBe('40c3-talks.ics');
  const text = readFileSync(await file.path(), 'utf8');
  expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
  expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
  for (const line of text.split('\r\n')) expect(Buffer.byteLength(line), line).toBeLessThanOrEqual(75);
  const whole = text.replaceAll('\r\n ', '');
  expect(whole.match(/^UID:.*(?=\r)/gm)).toHaveLength(planned.length);
  for (const [guid, start, end] of planned) {
    const event = whole.split('BEGIN:VEVENT').find(e => e.includes(`UID:${guid}@`));
    for (const [name, at] of [['DTSTART', start], ['DTEND', end]]) expect(event).toContain(`${name}:${new Date(at).toISOString().replace(/[-:]|\.\d+/g, '')}\r\n`);
  }
  const odd = await app.X('()=>calendarFile([talks[0]])');
  expect(odd.replaceAll('\r\n ', '')).toContain('SUMMARY:Commas\\, semicolons\\; and a');
  expect(odd).not.toContain('\uFFFD');
});

test('without a planned talk there is nothing to save', async ({app, page}) => {
  await app.open('settings');
  await app.X('()=>{for(const g in picks)delete picks[g]}');
  await page.locator('#ics').click();
  await expect(page.locator('#toast')).toContainText('Choose');
});

test('one talk goes to the calendar from its date', async ({app, page}) => {
  await app.open('calendar');
  const guid = await app.X('()=>{showTalk(talks[1].guid);return talks[1].guid}');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#dlg').getByRole('button', {name: 'Add to your calendar'}).click()]);
  const text = readFileSync(await file.path(), 'utf8');
  expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(text).toContain(`UID:${guid}@`);
});
