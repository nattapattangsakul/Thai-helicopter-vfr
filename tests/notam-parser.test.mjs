// NOTAM list parser (js/notam-parser.js) on text laid out like AEROTHAI's "NOTAM LIST SERIES" PDFs.
// The sample entries are real Series J NOTAMs from the 1 DEC 2026 list (their parsed form is in
// data/notam-j.json); the layout reproduces what pdf.js extracts, including cases that broke before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NotamParser, readText } from "./helpers.mjs";
import { parseSeriesText } from "../scripts/fetch-notam.mjs";
import { checkNotamSeries } from "../scripts/lib/sanity.mjs";

const J = parseSeriesText(readText("tests/samples/notam-list-j.txt"));
const byId = Object.fromEntries(J.list.map(n => [n.id, n]));

test("list date survives words split by PDF extraction (\"sti ll valid on 1   DEC   2026\")", () => {
  assert.equal(J.listDate, "1 DEC 2026");
  assert.equal(NotamParser.listDate("were s t i l l  v a l i d  o n 9 JAN 2027"), "9 JAN 2027");
  assert.equal(NotamParser.listDate("still valid on 1 DEC 2026"), "1 DEC 2026");
  assert.equal(NotamParser.listDate("no date here"), null);
});

test("every NOTAM in the list is read, cancellations are separated", () => {
  assert.deepEqual(J.list.map(n => n.id), ["J6612/26", "J6939/26", "J6983/26", "J7538/26", "J7700/26"]);
  assert.deepEqual(J.cancelled, ["J7590/26"]);
  assert.equal(J.nil, false);
  for (const n of J.list) assert.equal(n.series, "Series J");
});

test("validity, schedule and vertical limits", () => {
  const n = byId["J6612/26"];
  assert.equal(n.valid, "2609100000 - 2612081100");
  assert.match(n.body, /DAILY 0000-1100\./);
  assert.match(n.body, /LOWER: GND \/ UPPER: 9000FT AMSL\./);
  assert.equal(n.category, "PJE");
  assert.equal(n.severity, "critical");
  assert.match(byId["J6939/26"].body, /UPPER: FL130\./);
});

test("coordinates in the text are read (incl. decimal seconds)", () => {
  assert.deepEqual(NotamParser.parseNotamCoords(byId["J6612/26"].body).map(p => p.map(v => +v.toFixed(4))), [[13.1403, 101.0467]]);
  const [la, lo] = NotamParser.parseNotamCoords(byId["J6939/26"].body)[0];
  assert.ok(Math.abs(la - (12 + 40 / 60 + 28.2 / 3600)) < 1e-9 && Math.abs(lo - (101 + 32 / 60 + 50.3 / 3600)) < 1e-9);
  assert.match(byId["J7538/26"].title, /รัศมี 25 NM/);
});

test("single-line NOTAM: text after the validity is not mistaken for a schedule (VT R3 ACT)", () => {
  const n = byId["J6983/26"];
  assert.equal(n.category, "RESTRICTED");
  assert.match(n.title, /VT R3/);
  assert.match(n.body, /^VT R3 ACT/);
});

test("schedule and NOTAM text on the same line are split", () => {
  const n = byId["J7700/26"];
  assert.equal(n.body, "ILS RWY 01 ON TEST, DO NOT USE DAILY 2200-0300.");
});

test("aerodrome headers give the location; page footers are ignored", () => {
  assert.equal(byId["J6612/26"].icao, "VTBB");
  assert.equal(byId["J7538/26"].icao, "VTBS");
  for (const n of J.list) assert.doesNotMatch(n.body, /PAGE \d|NOTAM OFFICE|TELEPHONE/i);
});

test("an empty series that says NIL is recognised", () => {
  const G = parseSeriesText(readText("tests/samples/notam-list-g-nil.txt"));
  assert.equal(G.list.length, 0);
  assert.equal(G.nil, true);
  assert.equal(G.listDate, "1 DEC 2026");
});

test("ICAO-format NOTAM (Q/A/B/C/E/F/G) — as pasted into the in-app importer", () => {
  const { list } = NotamParser.parse(`A1234/26 NOTAMN
Q) VTBB/QWULW/IV/BO/W/000/004/1345N10030E005
A) VTBB B) 2612010000 C) 2612051100
E) UAV WILL BE OPERATED WI RADIUS 5NM CENTRE 134500N1003000E
F) GND G) 400FT AGL`);
  assert.equal(list.length, 1);
  const n = list[0];
  assert.equal(n.valid, "2612010000 - 2612051100");
  assert.equal(n.category, "UAV/DRONE");
  assert.equal(n.geo.lat, 13.75); assert.equal(n.geo.lon, 100.5); assert.equal(n.geo.r, 5);
  assert.match(n.body, /LOWER: GND \/ UPPER: 400FT AGL/);
});

test("the sample passes the publish checks", () => {
  assert.deepEqual(checkNotamSeries("J", J, null, { coords: NotamParser.parseNotamCoords }), []);
});
