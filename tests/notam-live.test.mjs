// AEROTHAI NOTAM Thai result page → ICAO NOTAM blocks (scripts/lib/notam-live.mjs). Synthetic sample in the
// site's layout (the real pages are not stored in the repo — the site's terms allow in-organisation use only).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { liveBlocks, liveTotal, liveValidAt } from "../scripts/lib/notam-live.mjs";

if (!globalThis.NotamParser) vm.runInThisContext(fs.readFileSync(new URL("../js/notam-parser.js", import.meta.url), "utf8"));

const PAGE = `NOTAM Thai Website
Result of Searching NOTAM by FIR (RQR):-
Requested NOTAM In FIR: VTBB
-- Total Requested NOTAM : 3 Number(s) --

REQ NOTAM - FIR: VTBB - J7999/26
151200 VTBDYNYX
(J7999/26 NOTAMN
Q) VTBB/QWULW/IV/BO/W/000/320/1130N10115E030
A) VTBB B) 2612150200 C) 2612180900
D) 15 17 18 0200-0900
E) UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 124134N1010754E-095324N1013833E-
095034N1012229E-123838N1005138E-124134N1010754E (TEST AREA)
F) SFC G) FL320)


REQ NOTAM - FIR: VTBB - A9001/26
011000 VTBDYNYX
(A9001/26 NOTAMR A8000/26
Q) VTBB/QMRLC/IV/NBO/A/000/999/1355N10036E005
A) VTBD B) 2612010000 C) 2612312359
E) RWY 03L/21R CLSD DUE TO MAINT (WIP))


REQ NOTAM - FIR: VTBB - C9002/26
011000 VTBDYNYX
(C9002/26 NOTAMN
Q) VTBB/QOBCE/IV/M /A /000/999/1847N09858E005
A) VTCC B) 2612010000 C) PERM
E) OBST CRANE HGT 230FT AGL)


Note: The following NOTAM is valid at 16 Dec 2026 11:59:39
NOTAM which come into effect after this time have been excluded.
[1] [2] Next`;

test("live page: header lines removed, one block per NOTAM, brackets inside E) kept", () => {
  const b = liveBlocks(PAGE);
  assert.deepEqual(b.map(x => x.id), ["J7999/26", "A9001/26", "C9002/26"]);
  assert.ok(b[0].text.startsWith("J7999/26 NOTAMN") && b[0].text.endsWith("G) FL320"));
  assert.ok(b[1].text.endsWith("(WIP)"));
  assert.equal(liveTotal(PAGE), 3);
  assert.equal(liveValidAt(PAGE), "16 Dec 2026 11:59:39");
});

test("live page: blocks parse into app NOTAMs (replaced ids are not listed)", () => {
  const r = NotamParser.parse(liveBlocks(PAGE).map(x => x.text).join("\n\n"));
  assert.deepEqual(r.list.map(n => n.id), ["J7999/26", "A9001/26", "C9002/26"]);
  const j = r.list[0];
  assert.equal(j.category, "UAV/DRONE");
  assert.equal(j.valid, "2612150200 - 2612180900");
  assert.equal(r.list[1].icao, "VTBD");
  assert.equal(r.list[2].valid, "2612010000 - PERM");
});
