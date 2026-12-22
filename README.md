# ERG Controller

A lightweight, no-install ERG workout app for smart trainers over Bluetooth.
No virtual world, just clean intervals, Z2 rides and the numbers that matter.

- **Trainer control** via Bluetooth FTMS (Wahoo KICKR Core 2 and most trainers made since ~2019)
- **Heart rate strap** (any standard BLE HR sensor); trainer-relayed HR is used as a fallback
- **Modes:** ERG (workout target or fixed watts), Slope (gradient sim), Free
- **Workouts** as % FTP or absolute watts, with ramps, repeats, labels and cadence targets
- **Multiple riders**, each with their own FTP and max HR; targets scale automatically
- **Ride history** with NP / IF / TSS / kJ and per-interval laps; **.FIT export** for Strava, Garmin, intervals.icu
- Import **.zwo / .erg / .mrc** workouts (e.g. exported from TrainerDay)
- **Progress** (intervals.icu style): fitness (CTL, 42 d), fatigue (ATL, 7 d), form (TSB), ramp rate,
  weekly TSS with optional target; per-rider starting CTL/ATL and LTHR in Settings
- **Coach** (off by default, turn it on in Progress): suggests the next workout, easy ride, rest day or test
  from your ride history, fatigue and how you feel
- **Regular rides** (Progress): add a commute once and it counts toward load and the coach, with days off
- **Per-ride analysis:** aerobic decoupling (Pw:HR) of the main steady block, time in power and HR zones
- **Manual activities** (commutes, outdoor rides) with TSS or an hrTSS estimate from average HR
- **Full JSON backup** of riders, workouts, settings and all ride history
- Auto start/pause, countdown beeps, screen wake lock, crash recovery of unsaved rides
- Plain JavaScript modules, no build step, no framework: runs fine on a slow laptop

## Running it

**Live app:** https://maxwellc4.github.io/erg-controller/ (open in Chrome/Edge; on Android in Chrome).

Web Bluetooth needs **Chrome or Edge** and the page must come from `http://localhost` or `https://`.
Opening `index.html` directly from disk will not work.

**Laptop (Windows):** double-click `start.bat`. It serves the folder on http://localhost:8080 with Python
and opens the browser. In Chrome/Edge you can then click the install icon in the address bar to get an
app window.

**Phone:** host the folder on any HTTPS static host (GitHub Pages, Netlify, Cloudflare Pages) and open it
in Chrome on Android. On iPhone, use the free *Bluefy* browser (Safari has no Web Bluetooth).

**Before connecting:** close Zwift / the Wahoo app or make sure they aren't connected to the trainer.
A trainer accepts only one controlling app at a time.

No hardware nearby? *Ride → Devices → Use simulator*.

## Workout text format

```
10m 45-70% "Warm-up"          ramp from 45 % to 70 % FTP
3x [
  12m 90% "Sweet spot"
  4m 55% "Recover"
]
30s 150% @100rpm              cadence target (shown on screen)
2m 220w                       absolute watts
5m free                       no ERG for this segment
# comments are ignored
```

Durations: `1h`, `10m`, `30s`, `1m30s`, `4:00`. Repeats can be nested.

## During a ride

| Key | Action |
|-----|--------|
| Space | start / pause |
| ↑ / ↓ | harder / easier (intensity % in a workout, watts in free ride ERG, gradient in Slope) |
| → / ← | next / previous interval |

The trainer is set to free (0 % grade) while paused, so restarting is never a wall of resistance.

## Tests

Open `tests/index.html` through the local server (`start.bat`, then http://localhost:8080/tests/).
They cover CTL/ATL/TSB, weekly aggregation, decoupling, zones, manual activities, migration and backup.

## Architecture

```
js/
  core/      emitter, persistent store (riders/workouts/settings), IndexedDB (rides), formatting
  devices/   ble-device (connect + auto-reconnect), ftms (trainer), heartrate, simulator,
             manager (merges sensors into one live metrics view and routes trainer control)
  workout/   parser (text format), model (expand repeats, targets, zones, TSS), library, importers
  ride/      session (ERG engine: clock, targets, auto pause, laps, drafts), recorder, stats
  export/    fit (FIT activity encoder)
  analysis/  dates (Europe/Berlin days), load (CTL/ATL/TSB, weekly), decoupling, zones, manual,
             coach (rules for the next workout; the workout ladders are at the top of the file)
  ui/        dom helpers, charts, device panel, sound, views/ (ride, workouts, history, settings)
```

Extension points:

- **New trainer protocol** (e.g. older Wahoo KICKR, ANT+ via a bridge): implement the trainer interface
  documented at the top of `devices/ftms.js` (`connect`, `disconnect`, `setErg`, `setSlope`, `setFree`,
  emits `data` and `status`) and add a connect button in `ui/devices.js`.
- **New sensor** (cadence sensor, power meter): subclass `BleDevice` and feed `DeviceManager._ingest`.
- **New import/export format**: add to `workout/importers.js` or `export/`.
- **New stored fields:** bump `SCHEMA` in `core/store.js` and add a step to `migrate()`.
- **Sync** (Strava / intervals.icu upload): rides are plain objects in IndexedDB and `encodeFit()` gives the file.
