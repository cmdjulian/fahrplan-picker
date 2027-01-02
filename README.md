# 40C3 talk picker

Pick your talks for the 40th Chaos Communication Congress, solve overlaps and always know which hall is next. For Android, the Mac, Linux and the browser. An unofficial fan project, not affiliated with the CCC.

- **Pick talks** round by round, with short summaries, the full description on request, and a guess at how good each talk will be
- **Free time**: Today and the calendar offer talks and workshops that suit you for the gaps in your plan, or a break
- **Calendar** of all halls next to your own day, with lunch and other breaks
- **Conflicts**: Today tells you when talks overlap and shows them side by side, with a suggestion
- **Rate talks** afterwards with one tap, and the recommendations follow your taste
- **Search** (`/` or Cmd+K) that forgives typos, also by whole words or regular expressions, with filters for day, kind, track, recording, room, language and your plan
- **When to leave** to get a seat, estimated from the expected buzz and from where you found no room before
- **Workshops** to browse and to put into your plan, including which ones fit your free time
- **Schedule updates**: changes to your talks are listed when you open the app
- **A short tour** on the first start, which you can repeat in the settings
- **Export** of your talks for any calendar (`.ics`), and of your plan and ratings as JSON
- **Watch the recordings** inside the picker: a video shows up at its talk by itself once media.ccc.de has released it, and goes on where you stopped. A button makes the player small and keeps it running while you look around: in a floating window above your other apps, or in the corner of the page where the system has none, as in the Android app
- **On the TV**: send a recording to an Apple TV or another AirPlay device from the Mac app and Safari, or to a Chromecast from the Android app and Chrome. The picker stays the remote control and remembers where you stopped. Firefox can cast too with the add-on [fx_cast](https://hensm.github.io/fx_cast/), once you allow the website in it. The Linux app cannot do this
- **Your congress in numbers** after the last talk, also as a picture to share
- **Share** a talk: the link shows its card in messengers and opens it in the app, or in the browser
- **c3nav**: one tap opens the way to the hall
- **On Android**: reminders, the next talk on the lock screen, a widget, and an app that can stay open when you lock the phone
- **Sync** between your devices through a hidden folder in your own Google Drive

## Install

**In the browser, nothing to install:** [cmdjulian.github.io/fahrplan-picker](https://cmdjulian.github.io/fahrplan-picker/)

Get the newest version of the apps from the [releases](https://github.com/cmdjulian/fahrplan-picker/releases/latest). The apps tell you when there is a newer one and install it for you.

**Android (10 or later):** open the `.apk` and allow your browser to install apps. Play Protect may suggest a scan, because it does not know the app.

**Mac (Apple silicon):** open the `.dmg` and drag the app to Applications. The app is not notarized by Apple, so macOS blocks the first start. Allow it under System Settings, Privacy & Security, **Open Anyway**. This is needed only once.

**Linux (amd64 and arm64):** on Debian 13, Ubuntu 24.04 or newer install the `.deb`, for example with `sudo apt install ./40c3-talk-picker-*.deb`. On other systems use the `.AppImage`: make it executable and start it. It updates itself, while a new `.deb` is downloaded and opened for you to install. Both use the WebKitGTK 4.1 of your system. If it is missing, the AppImage says which package you need.

## Sync

Without an account everything stays on your device. To sync, open Settings, choose **Sign in with Google** and pick your account, on every device. That is all.

The plan is kept in a hidden folder that Google Drive offers every app. The app cannot see any other file in your Drive, and nobody else can see your plan. Changes made on several devices are combined. See the [privacy policy](docs/privacy.md).

On the website Google allows access for one hour at a time. After that the page asks you to continue, and your picks stay in the browser meanwhile.

Versions up to 1.0.1 synced with GitHub. After the update your plan is still on the device. Sign in with Google once and it is uploaded.

## Ratings

The ratings and short summaries are predictions written by Claude from title, abstract and speaker before the talks took place. They say nothing about how a talk really was.

## Development

| Path | What it is |
|---|---|
| `index.html` | The whole interface, shared by all versions |
| `player.js` | The controls of the video player, [Media Chrome](https://github.com/muxinc/media-chrome). Made by `npm run player` from the version in `package.json` |
| `shared/` | Kotlin code shared by all apps: Google Drive sync and updates |
| `android/` | Android app: the page in a WebView, reminders, lock screen, widget |
| `desktop/` | Mac and Linux app: a Compose window with the system's web view and a small local server |
| `event.json` | The congress the app is for: name, schedule addresses, c3nav places |
| `web/web.js` | What the website needs on top of the page: Google sign-in and Drive sync without a server. `scripts/build-web.sh <folder>` puts the website together, `scripts/build-share.js <folder>` adds the pages and pictures for shared talks |
| `serve.py` | Runs the picker in a browser: `python3 serve.py`, then http://localhost:8040. To sync, put the secret of a Google desktop client into `~/.config/fahrplan-picker/config.json` as `clientSecret` (and `clientId`, if it is your own). The apps need none of this |
| `drive.py` | Google Drive sync for `serve.py` |
| `update.sh` | Rebuilds `schedule.json`, `workshops.json` and `notes.json`, optionally from another event's pretalx export |
| `notes.psv` | Ratings, one talk per line: `id\|buzz\|quality\|tags\|short\|long\|assessment` |

```bash
./gradlew -p android assembleDebug
./gradlew -p desktop run
```

**Checks:** the same ones as in CI, see [tests/README.md](tests/README.md) for how the browser tests work.

```bash
npm ci && npx playwright install --only-shell chromium webkit
npm run lint && npm test                          # the page and the website, in both browsers
python3 -B -m unittest discover -s tests/python   # serve.py and drive.py
./gradlew -p desktop check                        # shared, Mac and Linux code, and ktlint for all Kotlin
./gradlew -p android :app:detektRelease :app:testDebugUnitTest
```

`scripts/smoke-android.sh` and `scripts/smoke-desktop.sh` start the finished apps. The first needs a running emulator, the second opens windows; on Linux `scripts/linux-screen.sh` gives it a screen nobody sees. `scripts/package-linux.sh` makes the `.deb` and the AppImage. Nothing is released unless all checks pass, and the apps that get published are started too.

**The next congress:** everything about the event is in `event.json`. Once the new schedule is online, run

```bash
./new-event.sh 41C3
```

It fills in the usual CCC addresses, loads the talks and workshops, and puts the old ratings aside, because they belong to other talks. Then add the rooms c3nav knows to `places` in `event.json`, and new ratings to `notes.psv` if you like. Everything works without both. Picks and ratings of the last congress stay in everyone's saved data. For another event, pass the addresses too: `./new-event.sh NAME SCHEDULE_URL WORKSHOPS_URL`.

The Mac app's file keeps the name `40C3 Talk Picker.app` until nobody uses version 1.5.0 or older any more, because their updater looks for it.

**Release:** push a tag such as `v1.2.3`. The pipeline runs all checks, then publishes the signed APK and the Linux files with a `latest.json`, which the installed apps check, and the website on GitHub Pages. The DMG is added to the same release as soon as GitHub has a free Mac, which can take hours; until then Mac apps do not see the new version.

APKs are signed with `scripts/sign-apk.sh`. `signing/lineage.bin` proves that the release key replaces the first debug key, so early installs can be updated. It holds no secret.

## Credits

Schedule data: [40C3 Fahrplan](https://events.ccc.de/congress/2026/hub/). Fonts: Jersey 10 and Atkinson Hyperlegible, both under the SIL Open Font License (texts in `fonts/`). Navigation: [c3nav](https://c3nav.de). Video controls: [Media Chrome](https://github.com/muxinc/media-chrome), MIT License.
