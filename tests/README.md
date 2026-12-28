# Tests

The browser tests run the real page against the real `serve.py`, in Chromium (Android app) and WebKit (Mac app). They need Node 22.13 or newer and Python 3.

```bash
npm ci
npx playwright install --only-shell chromium webkit   # once, on Linux with --with-deps
npm test                       # or test:chromium, test:webkit
npm test -- shop -g "offline"  # one file, one test
npm run lint                   # looks for mistakes in index.html and the tests
```

After a failure, `test-results/` has a screenshot, a trace and the log of `serve.py`.

## Writing a test

Put it into `tests/browser/<topic>.spec.js`. `harness.spec.js` uses every part once.

```js
import {expect, makePlan, test} from './harness.js';

test.use({inner: true, now: '2026-12-28 16:40', plan: makePlan({rated: '2026-12-28 15:00'})});

test('a talk can be added', async ({app, page}) => {
  await app.open('calendar');
  const talk = await app.X('()=>talks.find(t=>!picks[t.guid]).guid');
  await app.X("g=>choose(g,'go')", talk);
  expect((await app.saved()).picks[talk]).toBe('go');
});
```

Every test gets its own server, folder, port and browser context. Set these with `test.use`:

| Option | Default | |
|---|---|---|
| `now` | `'2026-12-27 14:50'` | Congress time, in Berlin |
| `clock` | `'fixed'` | `'running'` lets time go on, then `page.clock.runFor(ms)` works |
| `plan` | `makePlan()` | Saved plan, `null` for a first start |
| `feeds` | `{workshops: feed()}` | What the internet answers: `{schedule, workshops}`. A missing one fails like a lost connection |
| `inner` | `false` | Serve a copy of the page with `app.X` |

| `app` | |
|---|---|
| `open(view = '')`, `reload()` | Load the page and wait until the plan is there |
| `go(view)`, `view()` | Switch the view, or tell which one is shown |
| `X(source, arg)` | Call a function in the page's own script. Give the source as text |
| `saved()` | Wait until the plan is on the disk and return it |
| `setNow(time)` | Stop the clock at another time |
| `closeNews()` | Close the window with schedule changes |
| `swipe(x, x2, {y, dy, hold})` | Swipe with one finger. In WebKit nothing scrolls natively |
| `errors`, `outside` | Page errors and blocked requests. The test fails if any are left, `splice(0)` takes out expected ones |

`await newApp({viewport, hasTouch, isMobile})` opens a second device on the same server. `server` has `url`, `root`, `picks()`, `log()` and `stop()`, which is one way to go offline.

## Test data

`fixtures/` is a frozen part of the public programme, so a new schedule never breaks a test. `npm run fixtures` cuts it again from the files in the repository. Do that only on purpose.

- `programme()` returns `{schedule, notes, workshops}` and `events(json)` a sorted list of its events.
- `feed(change)` makes a feed of the whole congress. `change` gets every event and returns it, a changed copy, or `null` to cancel it.
- `makePlan({rated})` makes a plan of about 70 entries by position in the programme. Talks that ended before `rated` have an answer to "How was it?". It is nobody's real plan, and real ones must never be added here.

If "app.X" complains about its place in the page, the line it is inserted before has changed. Choose a new `ANCHOR` in `server.js`.
