// Real source files saved by the "Capture parser fixtures" Action (see tests/README.md):
//   tests/fixtures/notam/<date>/series-<X>.pdf + .txt   AEROTHAI "NOTAM LIST SERIES X"
//   tests/fixtures/aip/<AIRAC>/enr-5.1.html, enr-5.2.html  CAAT eAIP pages
//   expected.json in each folder                           what the parser read when it was saved
// Each saved set must still parse to what it parsed to then, pass the publish checks, and (NOTAM)
// every NOTAM number that starts a line in the PDF must be in the result. With no fixtures saved yet
// the tests are skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixtureDirs, readJson, NotamParser } from "./helpers.mjs";
import { parseSeriesText } from "../scripts/fetch-notam.mjs";
import { parseEnr51, parseTadiz } from "../scripts/fetch-airspace.mjs";
import { checkNotamSeries, checkAirspace } from "../scripts/lib/sanity.mjs";
import { notamSummary, airspaceSummary } from "./make-expected.mjs";

const coords = NotamParser.parseNotamCoords;
let pdfjsOk = true; try { await import("pdfjs-dist/legacy/build/pdf.mjs"); } catch (_) { pdfjsOk = false; }
const readExpected = d => { const f = path.join(d, "expected.json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; };

const notamDirs = fixtureDirs("notam"), aipDirs = fixtureDirs("aip");
if (!notamDirs.length) test("NOTAM fixtures", { skip: "no saved NOTAM PDFs yet — run the Capture parser fixtures Action" }, () => {});
if (!aipDirs.length) test("AIP fixtures", { skip: "no saved eAIP pages yet — run the Capture parser fixtures Action" }, () => {});

for (const dir of notamDirs) {
  const name = path.basename(dir), exp = readExpected(dir);
  for (const f of fs.readdirSync(dir).filter(f => /^series-[A-Z]\.txt$/.test(f)).sort()) {
    const k = f[7], text = fs.readFileSync(path.join(dir, f), "utf8"), s = parseSeriesText(text);
    test(`NOTAM ${name} Series ${k}: passes the publish checks`, () => {
      assert.deepEqual(checkNotamSeries(k, s, null, { coords }), []);
    });
    test(`NOTAM ${name} Series ${k}: every NOTAM number that starts a line is read`, () => {
      const lineIds = [...text.matchAll(/^\s*([A-Z]\d{4}\/\d{2})\b(.*)$/gm)].filter(m => !/^\s*NOTAMC\b/.test(m[2])).map(m => m[1]);
      const got = new Set(s.list.map(n => n.id)), missing = [...new Set(lineIds)].filter(id => !got.has(id) && !s.cancelled.includes(id));
      assert.deepEqual(missing, []);
    });
    if (exp && exp.series && exp.series[k]) test(`NOTAM ${name} Series ${k}: same result as when saved`, () => {
      assert.deepEqual(notamSummary(s), exp.series[k]);
    });
    const pdf = path.join(dir, `series-${k}.pdf`);
    if (fs.existsSync(pdf)) test(`NOTAM ${name} Series ${k}: pdf.js still extracts the same text`, { skip: !pdfjsOk && "pdfjs-dist not installed (npm ci)" }, async () => {
      const { pdfText } = await import("../scripts/fetch-notam.mjs");
      assert.equal(await pdfText(new Uint8Array(fs.readFileSync(pdf))), text);
    });
  }
}

for (const dir of aipDirs) {
  const name = path.basename(dir), exp = readExpected(dir), f51 = path.join(dir, "enr-5.1.html"), f52 = path.join(dir, "enr-5.2.html");
  if (!fs.existsSync(f51)) continue;
  const { areas, problems } = parseEnr51(fs.readFileSync(f51, "utf8"));
  const tadiz = fs.existsSync(f52) ? parseTadiz(fs.readFileSync(f52, "utf8")) : null;
  test(`AIP ${name}: ENR 5.1/5.2 pass the publish checks`, () => {
    assert.deepEqual(checkAirspace({ areas, tadiz }, null), []);
    if (fs.existsSync(f52)) assert.ok(tadiz, "TADIZ parsed from ENR 5.2");
  });
  if (exp) test(`AIP ${name}: same areas, shapes, limits and times as when saved`, () => {
    assert.deepEqual(airspaceSummary(areas, problems, tadiz), exp);
  });
  const pub = readJson("data/airspace-th.json");
  if (pub.airac === name) test(`AIP ${name}: matches the published data/airspace-th.json`, () => {
    assert.deepEqual(areas.map(a => [a.id, a.part, a.ring]), pub.areas.map(a => [a.id, a.part, a.ring]));
  });
}
