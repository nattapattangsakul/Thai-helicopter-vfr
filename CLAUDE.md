# CLAUDE.md — THAI HELI-VFR EFB

Installable PWA (Electronic Flight Bag) for VFR helicopter flight in Thailand. UI text is Thai;
reply to the owner in Thai. Live site: https://nattapattangsakul.github.io/Thai-helicopter-vfr/

## Workflow rules (from the repository owner)
- **After every change to the app: create a PR and merge it into `main` without asking**, then
  check that the live site shows the new build (`data-build` in `index.html`) and report the PR link.
- **Every change to the app gets a new version number**: add an entry at the top of `data/changelog.json` (`v` + 1, e.g. 4.81 → 4.82,
  Bangkok date, short Thai `items`) before `npm run build`; tell the owner the version. CI refuses a changed app without one
  (`scripts/check-version.mjs`). `release.yml` then saves each version as tag / GitHub Release `v<version>` — never delete or move these.
- **Going back to an older version** (owner says "ย้อนกลับไป v4.79"): `node scripts/rollback.mjs 4.79`, `npm run build`, test, PR as usual.
  It is a new version with the old app code; NOTAM/OSM data and the Worker stay current. Users' data stays on the device, but an old
  version may not understand newer data (saved-list merge came in 4.76–4.78) — check that and ask the owner first if data could be lost.
- Ask first only if tests fail, or if a change would delete users' on-device data or cannot be undone.
- Test before merging (see below). Never merge a build that was not rebuilt with `npm run build`.
- **How to approach each kind of work** (skills from the superpowers plugin; if it is not installed, follow the same steps without it):
  - Bug fix: find the root cause before changing code (`superpowers:systematic-debugging`).
  - Large new feature: propose the design and options, and let the owner choose before building (`superpowers:brainstorming`).
  - Flight calculations (distance, bearing, time, fuel, coordinates, airspace check) and sync: write the test first
    (`superpowers:test-driven-development`).
  - Small change (remove a button, change a text): just do it, no questions.

## Layout
- `index.html` — all markup. References `assets/app.<hash>.js|css` (rewritten by the build — never
  hand-edit those names).
- `js/app.js` — all app logic (single classic script, sections numbered in comments).
- `js/notam-parser.js` — NOTAM list parser shared by the app (bundled in front of app.js) and
  `scripts/fetch-notam.mjs`.
- `js/flight-calc.js` — every flight calculation (geodesy, wind triangle, `navlog`, fuel, weights, coordinates, `legInRing`, sun times,
  density altitude) as pure functions, bundled in front of app.js; app.js only feeds them settings (`computeLegs`, `fuelPlan`, `weightCalc`).
  Tests: `tests/flight-calc.test.mjs` (independent references) — extend them first, do not put new formulas in app.js.
  `totals.bad` / `fuelPlan().bad` = time and fuel cannot be worked out (no TAS, wind too strong): never show the fuel as enough then.
- `css/app.src.css` — Tailwind source. Custom component classes live in `@layer components` so
  utilities (`hidden`, `sm:flex`, …) win; unlayered rules override utilities (beware `display`).
- `scripts/sw.template.js` → `sw.js` (precache list + version stamped by the build).
- `scripts/build.mjs` — vendors Leaflet/Lucide/pdf.js/jsPDF/html2canvas, self-hosts fonts, compiles
  Tailwind, renders icons, writes hashed assets, stamps `sw.js` and `data-build`.
- `data/notam-j.json` (Series J, format kept for old app versions) and `data/notam-series.json`
  (Series A/C/G/H; an empty series is stored as `nil: true`) — written twice a day by the
  "Update NOTAM" Action (`.github/workflows/notam.yml` → `scripts/fetch-notam.mjs`).
  `data/notam-check.json` is stamped at deploy time (NOTAM freshness warning in the app).
- Live NOTAMs for members (internal use): `.github/workflows/notam-live.yml` (hourly) signs in to AEROTHAI's
  NOTAM Thai website (notamthai.aerothai.aero, secrets `AEROTHAI_USER` / `AEROTHAI_PASS`), reads every valid
  VTBB NOTAM (`scripts/fetch-notam-live.mjs`, page parser `scripts/lib/notam-live.mjs`) and writes them to D1
  (`notam_live_part` / `notam_live_meta`). The Worker serves them only to signed-in accounts (`GET /notam/live`);
  the app uses them in place of the monthly lists (`state.notamLive`, `liveNotams`, `loadLiveNotams`, cleared on
  sign-out). The site's terms allow personal / in-organisation use only: never commit this list to the repo or
  publish it on the public site, and never print NOTAM text in the Action log (the repo is public).
- `data/airspace-th.json` — P/R/D areas + TRA from AIP ENR 5.1 (CAAT eAIP, effective AIRAC), built by
  `scripts/fetch-airspace.mjs` in the daily "Update airspace" Action. Border/coastline segments are traced
  from `scripts/data/th-outline.json` (Natural Earth) and flagged `approx`.
- `data/ad-freq.json` — aerodrome ATS frequencies from AIP AD 2.18 (CAAT eAIP, effective AIRAC), built by
  `scripts/fetch-adfreq.mjs` (parser `scripts/lib/ad-freq.mjs`) in the same daily "Update airspace" Action. The app
  (`applyAdFreq`, `aipAtc`) replaces an airport's hand-entered `atc` with it; airports the AIP lists as NIL or does not
  include keep theirs, marked as unconfirmed (`atcSrcLine`).
- `data/osm-th.json` — OSM helipads/obstacles for Thailand, weekly "Update OSM" Action (`scripts/fetch-osm.mjs`).
  Overpass calls go through `scripts/lib/overpass.mjs`: all mirrors, rounds with growing waits (~17 min),
  stops before the 45-min job timeout and puts the server's error text in the failure annotation.
- `cloudflare/wx-worker/` — Cloudflare Worker `thv-wx` (`https://thv-wx.nattapatpumlamjiak.workers.dev`):
  `worker.js` = METAR/TAF relay (`/metar`, `/taf`); `sync.js` = accounts + sync + backups on Cloudflare D1
  database `thv-sync` (`schema.sql`, applied idempotently on every deploy). Deployed by
  `.github/workflows/worker.yml` (creates the D1 DB on first run and fills `__D1_ID__` in `wrangler.toml`).
- `.github/workflows/pages.yml` — runs `scripts/smoke-test.mjs` (Playwright) on every PR and before
  deploy, then deploys to GitHub Pages on push to `main` and after the Update NOTAM / OSM / airspace Actions.
- `.github/workflows/{osm,airspace}.yml` — weekly OSM data, daily airspace (new AIRAC).
- `scripts/lib/sanity.mjs` — publish guard used by the NOTAM and airspace Actions: an abnormal parse
  keeps the published data and fails the Action (re-run with the "force" input if the change is real).
- `tests/` — parser tests (`npm test`); `.github/workflows/fixtures.yml` saves real NOTAM PDFs / eAIP
  pages as test fixtures on demand.

## Main features (where to look in `js/app.js`)
- No separate FLY mode: Takeoff/Landing button in the header (`fly-takeoff`, `renderTkof`), auto takeoff/landing
  from GPS (`flightDetect`, GPS starts at boot when auto-detect is on) → the flight data pop-up (`#fly-overlay`,
  `openFly`/`closeFly`, `updateFly`, HSI/RMI, D→ `navLeg`) opens over the planning map; header gauge button toggles it,
  `#fly-strip` shows while airborne with it closed. `airborne()` / `navActive()`; `state.fly.on` = pop-up open.
  SAR, Position Report (`POS`), flight logbook (`FL`, tracks in IndexedDB `thv_trk_<id>`), measure tool (`MS`).
- Own position (`drawOwn`, `OWN`): one marker kept for the whole session (`OWN_HELI`; only `.own-rotor` is animated, by CSS transform); a dot
  when stopped on the ground, helicopter above 3 kt or while `airborne()`. Do not recreate it per GPS fix — the rotor would restart.
- Flown lines: logged flight (`L_track`) and live GPS trail (`FM.trail`) are separate layers in the same colour; `trkChip` / `clearTracks` handle both
  (chip "ซ่อน", clear-route button, deleting the flight). The trail of a flight under way is never cleared.
- Rail: Flightradar24 link (`btn-fr24`, centred on the map). Saved route "แก้" → `routeEditStart`: loads it, unlocks
  dragging, edit bar with save/cancel (`routeEditDone`, state in `RE`).
- Coordinate entry in DD / DDM / DMS (`mkCE` → `CWP_CE` in the "+ สร้าง" form `#cwp-form`, `WPD_CE` in the waypoint dialog
  `#wp-dlg`): format kept in `S.cwpFmt`, N/S E/W toggles, map-centre / GPS fill, paste box parsed by `parseUserCoords`;
  an axis left untouched keeps its exact value (boxes show it rounded).
- Basemap (`setBasemap`, `showBase`, `baseForNet`): offline with a basemap that cannot be downloaded (not in `OFFLINE_OK`:
  Google / OSM) shows "ดาวเทียม+เงาภูเขา" (`esrihs` = Esri Imagery + Esri hillshade, native z13) instead
  (`BASE.auto`, gallery badge) without changing `S.basemap`; restored when online. Basemap tiles use `FbTile`: a failed tile
  shows the nearest lower-zoom tile scaled up (offline past the downloaded zoom is never blank).
  `esrihs` = `HsTile`: imagery and hillshade are multiplied into one picture per tile in a Web Worker (`hsCompose` / `hsDraw`;
  never stack them with CSS blend/filter or add a full-screen canvas — zoom stutters), over a fixed z8 overview layer so zooming
  out never shows the dark background. `dl` = its two tile sets for downloads (`baseLayers`).
  `esrihs` also draws Thailand's land borders (white) and maritime limits (`sea`, light blue) as a vector (`showBorder`, `data/th-border.json` from OpenStreetMap (ODbL,
  credited in the map attribution), rebuilt by hand with `node scripts/fetch-border.mjs`; not an official boundary; precached,
  so it works offline at any zoom; `drawBorder` draws only the pieces near the view, from `low` / `mid` / `lines` by zoom).
  Keep the main thread free: long loops yield with `slicer()`, long lists use `.lazy-card`, no backdrop blur on touch devices.
- Offline download (`offlineTiles`): corridor up to `off-zoom` plus close-up tiles to z17/18 around every route point
  (`off-pad`). Each download kind has its own cache (`DLC`: `thv-tiles-route-v1`, `-th-v1`, `-area-v1`; each keeps a full copy)
  that the service worker never trims (browsing cache `thv-tiles-v1` is) and that its own "ลบ" button deletes (`dlDelete`);
  `thv-tiles-dl-v1` = mixed downloads from before the split (country delete removes its tiles inside the country area via
  `thGeo`, route delete the rest). "ลบทั้งหมด" clears every tile cache.
  "ดาวน์โหลดทั้งประเทศไทย" (`thTiles`, `dlTiles`): tiles within 10 NM of the mainland outline `data/th-area.json` (written by
  the build from `scripts/data/th-outline.json`) or of any aerodrome / helipad, to z12, z13 or z14 (+ optional z17 close-ups
  0.3 NM around every aerodrome and helipad). Esri basemaps only (`TH_OK`: OSM/OpenTopoMap forbid bulk downloads);
  hillshade only to z11. Pressing again resumes (cached tiles skipped); screen wake lock while downloading. Status
  ("โหลดครบแล้ว" / "โหลดแล้ว n%") compares the tile list with the cache keys (`dlStatus`, `dlHave`).
  Country zoom 14 (~2.5 GB) takes hillshade to z13 (z13 choice: z12). "บริเวณที่เห็นบนแผนที่" (`areaTiles`, `estimateArea`):
  the current map bounds up to z15/16/17, capped at `AREA_MAX` (40,000) tiles.
- Route editing: lock button (`S.routeLock`, `routeEditable`), magnetic snap (`snapDrag`/`snapWp`), drag
  anywhere on a leg (`legDragStart`, invisible `route-hit` band), waypoint edit dialog (`openWpEdit`).
  Route redraws are deferred while dragging (`RDRAG`) — a redraw mid-drag drops the drag.
- Airspace (`ASP`): P/R/D/TRA + TADIZ layers with toggles, tap-to-inspect, route check in the briefing.
- NOTAMs on the map / list = in effect now only (`state.notams`); `S.ntmFuture` (checkbox `notam-future`) adds those not yet
  started. Route briefing (`routeNotamHits`) and airspace activation (`aspNotamOn`) use `state.notamsAll` (not expired).
- NOTAM series chips (`S.ntmSer`, `notamSer`): aerodrome NOTAMs without coordinates are grouped as an
  "N n" badge per airport (`aeroNotamGroups`), not drawn as circles. NOTAM shapes are on the shared OSM canvas; a tap
  lists every NOTAM under it, smallest first (`notamsAt`, `openNotamsAt` from the map click handler, after airport/VOR hits; shapes are not interactive). Q-line radius ≥ 100 NM (999 = whole FIR) gets
  no shape — listed in the `#ntm-fir` chip (`notamWide`). `notamTh` = Thai word-for-word decoding of ICAO
  abbreviations, always shown with the original text.
- Isobars layer (`tg-isobar`, `L_iso`, `loadIsobars`, `isoContours`): Open-Meteo MSL pressure forecast on a 2.5° grid
  (10 S–50 N, 80–130 E, 525 points in ≤150-point requests — bigger replies get cut off) at ETD; points above 2,000 m dropped,
  smoothed + bicubic ×4 (`isoSmooth`, `isoResample`), contoured every 2 hPa on even values like the TMD chart; cached 6 h in
  `thv_iso` (each grid point counts as an Open-Meteo call). Button `btn-tmd` → `#tmd-sheet` shows TMD's official surface
  analysis image (`tmdUrl`: www.tmd.go.th/media/forecast/airmap/topchart_<dd>_<month>_<yyyy>_<hh>.jpg, 00/06/12/18 UTC,
  online ~3.5 h later; falls back 6 h at a time).
- Police aviation units: ordinary saved waypoints in users' accounts, added by a button that existed in v4.79–v4.81 (list in tag
  `v4.81`, `POLICE_AIR`). Points with `est: 1` have an estimated position ("?" and amber) until moved (`applyWpEdit` clears it); `src` = source.
- Account & sync (`SY`, `syncMark` hooked into `LS.set`, `SYNC_KEYS`): card in the app settings panel.
  Synced: settings, routes, waypoints, own NOTAMs, checklist, pad, SAR, position reports, flight log
  (merged across devices; deletions as tombstones in `thv8_flights_del`) and tracks (`trk:<id>`).
  Saved routes and waypoints are merged item by item (`cloudflare/wx-worker/list-merge.js`, shared by app and Worker; deletions
  as `{id: time}` in `thv9_routes_del` / `thv9_wps_del`): change them only through `saveList` / `forget`, never write the whole
  list. "ค้นหาเส้นทาง / Waypoint ที่หายไป" (`acct-lost`, `GET /backups/lost`) lists items found only in the cloud backups.
  Every device also compares its whole lists with the account at start / every 10 min (`syncLists`, stamp 1 = not an edit).
  Two requests can be under way at once: `seenRev` / `staleReply` drop an older reply that arrives last. A save that does not fit in
  localStorage is recorded in IndexedDB `thv_diag` and shown in the account panel (`saveFailed`).
  Synced key names must match `KEY_RE` in `sync.js` (one digit after `thv`), else the whole push is refused.
  Last-write-wins per key otherwise; server keeps a daily snapshot (14 kept). `localStorage.thv_dev_api`
  points the app at a local `wrangler dev` for testing.
- Admin user management (`ADM`, `#adm-sheet`, "จัดการผู้ใช้" button in the account card; server `/admin/*` in
  `sync.js`): account count/activity stats, rename, note, reset password (temporary password), sign out devices,
  unlock, suspend (`user_meta.disabled`), delete, admin log. Owner = usernames in the optional `SYNC_ADMIN` Worker
  secret (GitHub secret → `worker.yml`), else the oldest account; the owner can make other accounts admins
  (admins manage ordinary users only).

## Commands
```bash
npm install
npm run build     # REQUIRED after any change to index.html, js/, css/ or scripts/sw.template.js
npm run serve     # http://localhost:8080 (service worker needs http://localhost or https)
# Worker (local, for sync tests; wrangler is not a repo dependency):
#   npx wrangler@4 d1 execute thv-sync --local --file=schema.sql   (in cloudflare/wx-worker)
#   npx wrangler@4 dev --local --port 8787
```
Built outputs (`assets/`, `css/app.css`, `vendor/`, `fonts/`, `icons/*.png`, `sw.js`) are committed.

## Testing
No test framework in the repo; verify with Playwright against `npm run serve` (Chromium is
pre-installed in cloud sessions — `require('playwright')`): load at phone (iPhone 13 / Pixel 7),
tablet and 1440 px sizes, collect `pageerror`s, and exercise the changed feature. Simulate GPS with
`context.setGeolocation()` for FLY mode / D→ / SAR. Also check the update path: a page controlled by
the previous service worker must pick up the new hashed assets without errors.
Run `npm test` (NOTAM / AIP parser tests, `tests/README.md`) and `node scripts/smoke-test.mjs` before
merging (CI runs both). For drags on touch devices use CDP
`Input.dispatchTouchEvent` (Playwright `touchscreen` only taps). Sign-up is limited to 5 accounts/day per
IP on the live Worker — test sync against `wrangler dev`, and delete any test account you create.

## Gotchas
- Browser CORS: aviationweather.gov and aerothai.co.th send no CORS headers — METAR/TAF come from the
  Cloudflare Worker relay `cloudflare/wx-worker` (deployed by `.github/workflows/worker.yml` with the
  CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID repo secrets), falling back to `metar.vatsim.net`;
  NOTAM PDFs are fetched by the GitHub Action, not the browser.
- `window.print()` does nothing in installed mobile apps — Flight Log is generated as a PDF on device.
- Aviation data (ILS, frequencies, NOTAM, presets) is a planning aid; never invent values — mark
  unconfirmed data as such and cite the source.
- GitHub Pages deploys sometimes fail with "No artifacts named github-pages" (GitHub side) — re-run
  `pages.yml` via workflow_dispatch until the live `data-build` matches.
- Public Overpass is unreliable from phones and refuses requests from Cloudflare Workers — helipads and
  obstacles come from the weekly static file; only power lines are queried live (mirrors raced in parallel).
- The Cloudflare API token (GitHub secret) needs Workers + **D1: Edit**. Optional secret `SYNC_INVITE`
  makes sign-up require an invite code.
- AEROTHAI NOTAM PDFs sometimes split words ("sti ll valid on"); the parser tolerates this — check
  `listDate` is not null after parser changes.
- Commit messages and PR text must not contain model identifiers.
