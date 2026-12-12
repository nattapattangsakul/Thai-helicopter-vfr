// The publish guard (scripts/lib/sanity.mjs): an abnormal parse result must be refused, a normal day's
// change must pass, and FORCE_PUBLISH must let a real change through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson, NotamParser } from "./helpers.mjs";
import { checkNotamSeries, checkAirspace, reportProblems } from "../scripts/lib/sanity.mjs";

const coords = NotamParser.parseNotamCoords;
const J = readJson("data/notam-j.json"), AS = readJson("data/airspace-th.json");
const clone = o => JSON.parse(JSON.stringify(o));
const quiet = fn => { const log = console.log; const out = []; console.log = (...a) => out.push(a.join(" ")); try { return [fn(), out]; } finally { console.log = log; } };

test("NOTAM: a normal next list passes", () => {
  const next = clone(J); next.list = next.list.slice(3);   // a few expired
  assert.deepEqual(checkNotamSeries("J", next, J, { coords }), []);
});

test("NOTAM: more than half the list disappearing is refused", () => {
  const next = clone(J); next.list = next.list.slice(0, Math.floor(J.list.length * 0.4));
  assert.match(checkNotamSeries("J", next, J, { coords }).join("\n"), /dropped by more than half/);
});

test("NOTAM: unreadable list date, older list, bad validity, wrong series, far-away coordinates", () => {
  const p = (mut, k = "J") => { const n = clone(J); mut(n); return checkNotamSeries(k, n, J, { coords }).join("\n"); };
  assert.match(p(n => { n.listDate = null; }), /list date not read/);
  assert.match(p(n => { n.listDate = "1 JAN 2020"; }), /older than the published/);
  assert.match(p(n => { n.list[0].valid = "26091000 - 2612081100"; }), /unreadable validity/);
  assert.match(p(n => { n.list[0].id = "A0001/26"; }), /belongs to another series/);
  assert.match(p(n => { n.list[0].body = "PJE WILL TAKE PLACE RADIUS 3NM CENTRE 510000N0001000W"; }), /outside Thailand/);
  assert.match(p(n => { n.list.push(clone(n.list[0])); }), /listed twice/);
  assert.match(p(n => { n.list = n.list.slice(0, 3); }), /Series J: only 3 NOTAMs parsed/);
});

test("NOTAM: an empty list is accepted only when it says NIL", () => {
  assert.deepEqual(checkNotamSeries("G", { list: [], listDate: "1 DEC 2026", nil: true }, null), []);
  assert.match(checkNotamSeries("G", { list: [], listDate: "1 DEC 2026", nil: false }, null).join(), /does not say NIL/);
});

test("airspace: a normal AIRAC change passes, a broken parse is refused", () => {
  const ok = clone(AS); ok.areas = ok.areas.slice(2);
  assert.deepEqual(checkAirspace(ok, AS), []);
  const lost = clone(AS); lost.areas = lost.areas.slice(0, Math.floor(AS.areas.length * 0.7));
  assert.match(checkAirspace(lost, AS).join("\n"), /dropped by more than 15 %/);
  const noP = clone(AS); noP.areas = noP.areas.filter(a => a.type !== "P");
  assert.match(checkAirspace(noP, AS).join("\n"), /no P areas/);
  const noTime = clone(AS); noTime.areas.forEach(a => { a.activity = ""; });
  assert.match(checkAirspace(noTime, AS).join("\n"), /without "Time of activity"/);
  const far = clone(AS); far.areas[0].ring = far.areas[0].ring.map(([la, lo]) => [la + 20, lo]);
  assert.match(checkAirspace(far, AS).join("\n"), /outside Thailand/);
  const noTadiz = clone(AS); noTadiz.tadiz = null;
  assert.match(checkAirspace(noTadiz, AS).join("\n"), /TADIZ/);
});

test("reportProblems: stops publishing and prints error annotations; FORCE_PUBLISH overrides", () => {
  let [stop, out] = quiet(() => reportProblems("Series J", ["x"], {}));
  assert.equal(stop, true); assert.ok(out.some(l => l.startsWith("::error::Series J: x")));
  [stop, out] = quiet(() => reportProblems("Series J", ["x"], { FORCE_PUBLISH: "1" }));
  assert.equal(stop, false); assert.ok(out.some(l => l.startsWith("::warning::")));
  [stop] = quiet(() => reportProblems("Series J", [], {}));
  assert.equal(stop, false);
});
