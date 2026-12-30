# Parser tests (TAE-30)

`npm test` (Node's built-in test runner, no extra packages) — runs on every PR in
`.github/workflows/pages.yml`, before the smoke test.

| File | What it checks |
|---|---|
| `notam-parser.test.mjs` | `js/notam-parser.js` on text laid out like AEROTHAI's list PDFs (`samples/`): real Series J entries, split words ("sti ll valid on"), single-line NOTAMs, schedule + text on one line, aerodrome headers, NOTAMC, NIL series, ICAO format |
| `flight-calc.test.mjs` | `js/flight-calc.js`: distance, bearing, off-course, wind triangle, navlog, fuel, weights, coordinates, route-through-airspace, sunrise / sunset, density altitude — against WGS84 geodesics, vector addition, NOAA solar equations and hand arithmetic. `scripts/smoke-test.mjs` checks the same numbers on screen |
| `airspace-parser.test.mjs` | `parseEnr51` re-reads the real AIP text kept in `data/airspace-th.json` and must give the same areas, shapes, limits and times of activity |
| `published-data.test.mjs` | the data the app serves now (`data/*.json`) passes the publish checks |
| `sanity.test.mjs` | the publish guard `scripts/lib/sanity.mjs` refuses abnormal results and lets normal ones through |
| `overpass.test.mjs` | the Overpass client `scripts/lib/overpass.mjs` ("Update OSM") rides out 502s and error pages, stops before the job timeout and reports the server's reason |
| `fixtures.test.mjs` | the real PDFs / eAIP pages saved under `fixtures/` (skipped until some are saved) |

The airspace "time of activity" reader in the app (`aspSchedule` / `aspStatusAt` in `js/app.js`) is
checked by `scripts/smoke-test.mjs`: every published area must get a schedule.

## Publish guard
`scripts/fetch-notam.mjs` and `scripts/fetch-airspace.mjs` check each result before writing
`data/*.json` (`scripts/lib/sanity.mjs`). If it looks abnormal — a NOTAM series lost more than half
its entries, the list date or validity can't be read, coordinates fall outside Thailand, more than
15 % of the airspace areas are gone, shapes/limits/times are missing, TADIZ is lost — the published
data is kept, the Action fails with an error annotation and GitHub e-mails the failure. The app keeps
showing the previous data (and warns when the NOTAM list gets old). If the change is real, re-run
the Action from the Actions tab with **force** ticked.

## Saving real source files as fixtures
Run **Actions → Capture parser fixtures → Run workflow**. It downloads today's AEROTHAI NOTAM PDFs
and the eAIP ENR 5 pages, writes `expected.json` (what the parser reads from them), runs the tests and
pushes a branch `fixtures/<date>` — open a PR from it. Check the counts in `expected.json` against the
PDF / eAIP before merging. Keep the sets that once broke the parser; delete old ones that add nothing.

After a deliberate parser change that alters what a saved file reads to, regenerate with
`node tests/make-expected.mjs --all` and review the diff.
