# CLAUDE.md — THAI HELI-VFR EFB

Installable PWA (Electronic Flight Bag) for VFR helicopter flight in Thailand. UI text is Thai;
reply to the owner in Thai. Live site: https://nattapattangsakul.github.io/Thai-helicopter-vfr/

## Workflow rules (from the repository owner)
- **After every change to the app: create a PR and merge it into `main` without asking**, then
  check that the live site shows the new build (`data-build` in `index.html`) and report the PR link.
- Ask first only if tests fail, or if a change would delete users' on-device data or cannot be undone.
- Test before merging (see below). Never merge a build that was not rebuilt with `npm run build`.

## Layout
- `index.html` — all markup. References `assets/app.<hash>.js|css` (rewritten by the build — never
  hand-edit those names).
- `js/app.js` — all app logic (single classic script, sections numbered in comments).
- `js/notam-parser.js` — NOTAM list parser shared by the app (bundled in front of app.js) and
  `scripts/fetch-notam.mjs`.
- `css/app.src.css` — Tailwind source. Custom component classes live in `@layer components` so
  utilities (`hidden`, `sm:flex`, …) win; unlayered rules override utilities (beware `display`).
- `scripts/sw.template.js` → `sw.js` (precache list + version stamped by the build).
- `scripts/build.mjs` — vendors Leaflet/Lucide/pdf.js/jsPDF/html2canvas, self-hosts fonts, compiles
  Tailwind, renders icons, writes hashed assets, stamps `sw.js` and `data-build`.
- `data/notam-j.json` — written by the "Update NOTAM" GitHub Action (`.github/workflows/notam.yml`).
- `data/airspace-th.json` — P/R/D areas + TRA from AIP ENR 5.1 (CAAT eAIP, effective AIRAC), built by
  `scripts/fetch-airspace.mjs` in the daily "Update airspace" Action. Border/coastline segments are traced
  from `scripts/data/th-outline.json` (Natural Earth) and flagged `approx`.
- `data/osm-th.json` — OSM helipads/obstacles for Thailand, weekly "Update OSM" Action (`scripts/fetch-osm.mjs`).
- `.github/workflows/pages.yml` — deploys to GitHub Pages on push to `main` and after Update NOTAM.

## Commands
```bash
npm install
npm run build     # REQUIRED after any change to index.html, js/, css/ or scripts/sw.template.js
npm run serve     # http://localhost:8080 (service worker needs http://localhost or https)
```
Built outputs (`assets/`, `css/app.css`, `vendor/`, `fonts/`, `icons/*.png`, `sw.js`) are committed.

## Testing
No test framework in the repo; verify with Playwright against `npm run serve` (Chromium is
pre-installed in cloud sessions — `require('playwright')`): load at phone (iPhone 13 / Pixel 7),
tablet and 1440 px sizes, collect `pageerror`s, and exercise the changed feature. Simulate GPS with
`context.setGeolocation()` for FLY mode / D→ / SAR. Also check the update path: a page controlled by
the previous service worker must pick up the new hashed assets without errors.

## Gotchas
- Browser CORS: aviationweather.gov and aerothai.co.th send no CORS headers — METAR/TAF come from the
  Cloudflare Worker relay `cloudflare/wx-worker` (deployed by `.github/workflows/worker.yml` with the
  CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID repo secrets), falling back to `metar.vatsim.net`;
  NOTAM PDFs are fetched by the GitHub Action, not the browser.
- `window.print()` does nothing in installed mobile apps — Flight Log is generated as a PDF on device.
- Aviation data (ILS, frequencies, NOTAM, presets) is a planning aid; never invent values — mark
  unconfirmed data as such and cite the source.
- Commit messages and PR text must not contain model identifiers.
