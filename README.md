# HMB Beer Menu (Fire TV)

Hold My Beer's **Beeradise** tap menu for a Fire TV Stick. It runs full screen all day,
starts by itself when the TV powers on, and reopens itself if it gets closed.

**This app is Hold My Beer only.** It has no connection to the SWC Menu Board app.

## Where the beers come from

The tap admin (`hmb-taps.airbnbeerllc.workers.dev/admin`). The board checks it every 30 seconds.
Change a beer, tick **Almost Gone**, or tap a new keg in the admin, and the TV updates within about 30 seconds.
Nothing to change in this app.

- **Just Tapped** (gold starburst): a beer tapped in the last 7 days.
- **Last Call** (white starburst): a beer marked **Almost Gone** in the admin.
- If the internet drops, the TV keeps showing the last list and says "Offline" in the corner until it's back.

## Settings

All in one file: `app/src/main/res/values/settings.xml`

| Setting | Now | What it does |
|---|---|---|
| `beers_per_page` | 6 | Beers on each page |
| `page_seconds` | 7 | Seconds on each page |
| `update_seconds` | 30 | How often it checks the tap admin |

Edit the file on GitHub, click **Commit changes**, and a new app builds in about 5 minutes (Actions tab).
Then install it again the same way. It updates in place.

The trailer photo, QR code and wording live in `app/src/main/assets/board/`.

## Install on the Fire TV

The Fire TV must be a model that runs **Fire OS** (Fire TV Stick 4K Plus / 4K Max), not Vega OS.

**Download link (never changes):**
`https://github.com/airbnbeerllc-oss/hmb-beer-menu/releases/latest/download/hmb-beer-menu.apk`

Same steps as the SWC Menu Board: Downloader app on the TV, or ADB from the laptop:

```
adb connect <TV IP address>
adb install -r hmb-beer-menu.apk
adb shell appops set com.holdmybeerkenosha.beermenu SYSTEM_ALERT_WINDOW allow
```

The last line lets the board start by itself after a power cut (Fire OS 8 needs it once).

## Remote

- **Back twice**: closes the board (it stays closed until you open it or the TV restarts).
- Everything else is ignored, so a bumped remote won't mess it up.
