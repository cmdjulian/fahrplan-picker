# 40C3 talk picker

Pick your talks for the 40th Chaos Communication Congress, solve overlaps and always know which hall is next. For Android, the Mac and the browser. An unofficial fan project, not affiliated with the CCC.

- **Pick talks** round by round, with short summaries and a guess at how good each talk will be
- **Calendar** of all halls next to your own day, with lunch and other breaks
- **Conflicts**: talks that overlap are shown side by side, with a suggestion
- **Workshops** to browse, including which ones fit your free time
- **Schedule updates**: changes to your talks are listed when you open the app
- **c3nav**: one tap opens the way to the hall
- **On Android**: reminders, the next talk on the lock screen, and a widget
- **Sync** between your devices through a private GitHub repository of your own

## Install

Get the newest version from the [releases](https://github.com/cmdjulian/fahrplan-picker/releases/latest). The apps tell you when there is a newer one and install it for you.

**Android (10 or later):** open the `.apk` and allow your browser to install apps. Play Protect may suggest a scan, because it does not know the app.

**Mac (Apple silicon):** open the `.dmg` and drag the app to Applications. The app is not notarized by Apple, so macOS blocks the first start. Allow it under System Settings, Privacy & Security, **Open Anyway**. This is needed only once.

## Sync

Without an account everything stays on your device. To sync, open Settings and choose **Sign in with GitHub**. Nothing is preset, the app leads you through two steps:

1. Create an empty private repository.
2. Allow the app to use this repository, and only this one.

Your plan is stored there as `picks.json`. Every change is a commit, so you can go back to any earlier version. Changes from two devices are combined talk by talk. If both changed the same talk, the later one wins.

The app only gets access to repositories you select. You can use your own GitHub App instead (Settings, GitHub App): it needs device flow and "Contents: read and write".

## Ratings

The ratings and short summaries are predictions written by Claude from title, abstract and speaker before the talks took place. They say nothing about how a talk really was.

## Development

| Path | What it is |
|---|---|
| `index.html` | The whole interface, shared by all versions |
| `shared/` | Kotlin code shared by both apps: GitHub sync and updates |
| `android/` | Android app: the page in a WebView, reminders, lock screen, widget |
| `desktop/` | Mac app: a Compose window with the system's web view and a small local server |
| `serve.py` | Runs the picker in a browser: `python3 serve.py`, then http://localhost:8040. Syncs with the login of the `gh` command |
| `update.sh` | Rebuilds `schedule.json`, `workshops.json` and `notes.json`, optionally from another event's pretalx export |
| `notes.psv` | Ratings, one talk per line: `id\|buzz\|quality\|tags\|short\|long\|assessment` |

```bash
./gradlew -p android assembleDebug
./gradlew -p desktop run
```

**Release:** push a tag such as `v1.2.3`. The pipeline builds and signs the APK, builds the DMG and publishes both with a `latest.json`, which the installed apps check.

APKs are signed with `scripts/sign-apk.sh`. `signing/lineage.bin` proves that the release key replaces the first debug key, so early installs can be updated. It holds no secret.

## Credits

Schedule data: [40C3 Fahrplan](https://events.ccc.de/congress/2026/hub/). Fonts: Jersey 10 and Atkinson Hyperlegible, both under the SIL Open Font License (texts in `fonts/`). Navigation: [c3nav](https://c3nav.de).
