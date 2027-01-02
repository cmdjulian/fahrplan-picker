/** Stands in for media.ccc.de. The list can be changed while the page is open. */
export async function media(page, released, {files = true} = {}) {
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

/** Presses the button for the small player in a browser without floating windows. The player is in the corner of the page then. */
export async function corner(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'pictureInPictureEnabled', {configurable: true, value: false});
    document.querySelector('#dlg video').webkitSupportsPresentationMode = undefined;
  });
  await page.locator('#dlg .stage').hover();
  await page.locator('#dlg .stage').getByRole('button', {name: 'Small player'}).click();
}
