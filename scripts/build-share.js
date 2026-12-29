// Makes a small page and a preview image for every talk and workshop, so a shared link shows its card in messengers.
// Usage: node scripts/build-share.js <folder of the website>, after scripts/build-web.sh. Needs Playwright's Chromium.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from '@playwright/test';

const out = process.argv[2];
if (!out) throw Error('Usage: node scripts/build-share.js <folder>');
const read = name => JSON.parse(readFileSync(join(out, `${name}.json`), 'utf8'));
const event = read('event'), notes = new Map(read('notes').map(n => [n.id, n]));
const colors = Object.fromEntries([...readFileSync(join(out, 'index.html'), 'utf8').match(/const COLORS=\{([^}]*)\}/)[1].matchAll(/'([^']+)':'(#[0-9a-f]{6})'/g)].map(m => [m[1], m[2]]));

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plain = s => String(s ?? '').replace(/\[([^\]]*)\]\([^)]*\)+/g, '$1').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`;

/** The end in the time of the congress, which the date itself carries. */
const until = e => {const [h, m] = e.duration.split(':').map(Number), at = Number(e.date.slice(11, 13)) * 60 + Number(e.date.slice(14, 16)) + h * 60 + m; return [at / 60 % 24, at % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':')};

function* events(json, shop) {
  const palette = Object.values(colors), rooms = [];
  const {tracks = [], days} = json.schedule.conference, own = Object.fromEntries(tracks.map(t => [t.name, t.color]));
  for (const day of days) for (const [room, list] of Object.entries(day.rooms)) for (const e of list) {
    const guid = String(e.guid || e.id), note = shop ? null : notes.get(e.id) ?? notes.get(e.guid);
    if (shop && !rooms.includes(room)) rooms.push(room);
    const color = shop ? palette[rooms.indexOf(room) % palette.length] : colors[e.track] ?? (/^#[0-9a-f]{6}$/i.test(own[e.track]) ? own[e.track] : '#9fa4e8');
    yield {
      id: `${event.id}-${guid.slice(0, 8)}`, title: e.title, room, color, shop, tag: shop ? 'Workshop' : '',
      when: `${new Date(`${day.date}T12:00`).toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'})}, ${e.date.slice(11, 16)} to ${until(e)}`,
      who: (e.persons ?? []).map(p => p.public_name || p.name).filter(Boolean).join(', '),
      text: note?.short || cut(plain(e.abstract || e.description), 200),
    };
  }
}

// The fonts go into the page itself, so nothing has to be loaded.
const fonts = readFileSync(join(out, 'fonts/fonts.css'), 'utf8').replace(/url\(([\w-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(join(out, 'fonts', f)).toString('base64')})`);
// Looks like the card of the next talk on Today.
const PICTURE = `<!doctype html><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;background:#001300;padding:26px 26px 0;overflow:hidden;font:32px/1.35 "Atkinson Hyperlegible",sans-serif;color:#0b140b}
.card{height:516px;border-radius:36px;background:var(--c);padding:36px 46px 34px;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center;gap:24px;font-size:35px}.tag{background:#0b140b;color:#fff;border-radius:12px;padding:5px 18px;font-weight:700;font-size:27px;white-space:nowrap}.tag:empty{display:none}
h1,h2{font-family:"Jersey 10",monospace;font-weight:400;overflow-wrap:anywhere}h2{font-size:112px;line-height:1;margin:4px 0 14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:none}
.main{flex:1;min-height:0}h1{font-size:var(--s);line-height:.98;text-wrap:balance}p{margin-top:16px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.foot{display:flex;justify-content:space-between;align-items:center;gap:40px;height:88px;padding:0 20px;color:#ebedf0;font:400 50px/1 "Jersey 10",monospace}#who{font:400 29px/1.2 "Atkinson Hyperlegible",sans-serif;color:#b4c6b5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.foot b{font-weight:400;flex:none}</style>
<div class="card"><div class="top"><span id="when"></span><span class="tag" id="tag"></span></div><h2 id="room"></h2><div class="main"><h1 id="title"></h1><p id="text"></p></div></div>
<div class="foot"><b>${esc(event.name)} talk picker</b><span id="who"></span></div>`;

// Android opens a link straight in the app only if the top of the domain vouches for it, which is not ours to change. So the page
// passes it on. Without the app Android comes back with ?app=no. Browsers inside other apps cannot do this, and one that ignores it
// goes on to the website.
const jump = id => `const site = new URL('../../', location.href), talk = '#talk=${id}', stay = () => location.replace(site + talk);
if (/Android/.test(navigator.userAgent) && !/; wv\\)/.test(navigator.userAgent)) {
  location.replace('intent://' + location.host + location.pathname + '#Intent;scheme=https;package=dev.cmdjulian.fahrplan;S.browser_fallback_url=' + encodeURIComponent(site + '?app=no' + talk) + ';end');
  setTimeout(stay, 1500);
} else stay();`;

const landing = t => {
  const url = `${event.site}t/${t.id}/`, about = [`${t.when}, ${t.room}`, t.text].filter(Boolean).join(' · ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.title)}</title>
<meta name="description" content="${esc(about)}"><link rel="icon" href="../../icon.png"><link rel="canonical" href="${esc(url)}"><meta name="theme-color" content="${t.color}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(event.name)} talk picker"><meta property="og:title" content="${esc(t.title)}"><meta property="og:description" content="${esc(about)}"><meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(url)}card.png"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(`${t.title}, ${t.when}, ${t.room}`)}">
<meta name="twitter:card" content="summary_large_image"><script>${jump(t.id)}</script></head>
<body style="background:#001300;color:#ebedf0;font:18px system-ui;padding:10vh 8vw"><h1>${esc(t.title)}</h1><p>${esc(about)}</p><p><a style="color:#ffbc40" href="../../#talk=${t.id}">Open in the talk picker</a></p></body></html>
`;
};

const all = [...events(read('schedule'), false), ...events(read('workshops'), true)];
if (new Set(all.map(t => t.id)).size !== all.length) throw Error('Two talks have the same short id.');
const browser = await chromium.launch();
const todo = [...all];
await Promise.all(Array.from({length: 4}, async () => {
  const page = await browser.newPage({viewport: {width: 1200, height: 630}});
  await page.setContent(PICTURE);
  await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load())));
  for (let t; (t = todo.shift());) {
    const fits = await page.evaluate(async t => {
      for (const k of ['when', 'room', 'title', 'text', 'who', 'tag']) document.getElementById(k).textContent = t[k];
      document.body.style.setProperty('--c', t.color);
      const main = document.querySelector('.main'), title = document.getElementById('title'), text = document.getElementById('text');
      const full = () => title.offsetHeight + (text.offsetHeight ? text.offsetHeight + 16 : 0) > main.clientHeight || title.scrollWidth > main.clientWidth;
      const from = (size, smallest) => {do document.body.style.setProperty('--s', `${size}px`); while (full() && (size -= 4) >= smallest)};
      // A big title is worth more than the summary.
      text.style.display = t.text ? '' : 'none';
      from(84, 64);
      if (full()) {text.style.display = 'none'; from(84, 36)}
      return !full();
    }, t);
    if (!fits) throw Error(`The title does not fit into the picture: ${t.title}`);
    const folder = join(out, 't', t.id);
    mkdirSync(folder, {recursive: true});
    writeFileSync(join(folder, 'card.png'), await page.screenshot());
    writeFileSync(join(folder, 'index.html'), landing(t));
  }
}));
await browser.close();

// Links to talks that are newer than this website, or from another congress.
writeFileSync(join(out, '404.html'), `<!doctype html><meta charset="utf-8"><title>${esc(event.name)} talk picker</title><script>
const id = /\\/t\\/([a-z0-9-]+)\\/?$/.exec(location.pathname)?.[1];
location.replace(${JSON.stringify(event.site)} + (id ? '#talk=' + id : ''));
</script><a href="${esc(event.site)}">Talk picker</a>
`);
console.log(`${all.length} talks and workshops`);
