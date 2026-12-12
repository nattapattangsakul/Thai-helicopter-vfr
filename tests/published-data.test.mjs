// The data the app is serving right now (data/*.json) must pass the same checks the Update Actions
// run before publishing — catches a hand edit or an old bad commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson, NotamParser } from "./helpers.mjs";
import { checkNotamSeries, checkAirspace, parseValid } from "../scripts/lib/sanity.mjs";

const coords = NotamParser.parseNotamCoords;

test("data/notam-j.json (Series J)", () => {
  const j = readJson("data/notam-j.json");
  assert.deepEqual(checkNotamSeries("J", j, null, { coords }), []);
  assert.equal(j.count, j.list.length);
});

test("data/notam-series.json (Series A, C, G, H …)", () => {
  const s = readJson("data/notam-series.json").series;
  assert.ok(Object.keys(s).length >= 1);
  for (const [k, v] of Object.entries(s)) {
    assert.deepEqual(checkNotamSeries(k, v, null, { coords }), [], `Series ${k}`);
    assert.equal(v.count, v.list.length, `Series ${k} count`);
    if (v.nil) assert.equal(v.list.length, 0, `Series ${k} is NIL but has NOTAMs`);
  }
});

test("NOTAM validity strings parse to real dates", () => {
  const v = parseValid("2609100000 - 2612081100");
  assert.equal(v.from.toISOString(), "2026-09-10T00:00:00.000Z");
  assert.equal(v.to.toISOString(), "2026-12-08T11:00:00.000Z");
  assert.equal(parseValid("2611100255 - PERM").to, null);
  assert.equal(parseValid("2613100000 - 2612081100"), null);   // month 13
  assert.equal(parseValid("garbage"), null);
});

test("data/airspace-th.json", () => {
  const a = readJson("data/airspace-th.json");
  assert.deepEqual(checkAirspace(a, null), []);
  assert.match(a.airac, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(a.tadiz && a.tadiz.ring.length > 20, "TADIZ present");
});
