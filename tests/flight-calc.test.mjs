// Flight calculations (js/flight-calc.js). Expected values come from a second, independent source — WGS84
// geodesics (Vincenty), vector addition, NOAA's solar equations, or arithmetic written out by hand — never from the app's code.
import test from "node:test";
import assert from "node:assert/strict";
import { FlightCalc as F, readJson } from "./helpers.mjs";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} got ${a}, expected ${b} ± ${tol}`);
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180), D = Math.PI / 180;
const P = { VTBD: [13.9126, 100.6068], VTCC: [18.7668, 98.9626], VTSP: [8.1132, 98.3169], VTUU: [15.2513, 104.8703], VTSS: [6.9332, 100.3928], VTCT: [19.9523, 99.8829] };
const pt = k => ({ id: k, lat: P[k][0], lon: P[k][1] });
const pairs = Object.keys(P).flatMap(a => Object.keys(P).filter(b => a !== b).map(b => [a, b]));

function vincenty([p1, l1], [p2, l2]) {   // WGS84 inverse: NM + initial true bearing
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), U1 = Math.atan((1 - f) * Math.tan(p1 * D)), U2 = Math.atan((1 - f) * Math.tan(p2 * D)), Ld = (l2 - l1) * D;
  let lam = Ld, prev, sS, cS, sg, sA, c2A, c2m;
  do {
    sS = Math.hypot(Math.cos(U2) * Math.sin(lam), Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * Math.cos(lam));
    cS = Math.sin(U1) * Math.sin(U2) + Math.cos(U1) * Math.cos(U2) * Math.cos(lam); sg = Math.atan2(sS, cS);
    sA = Math.cos(U1) * Math.cos(U2) * Math.sin(lam) / sS; c2A = 1 - sA * sA; c2m = cS - 2 * Math.sin(U1) * Math.sin(U2) / c2A;
    const C = f / 16 * c2A * (4 + f * (4 - 3 * c2A)); prev = lam;
    lam = Ld + (1 - C) * f * sA * (sg + C * sS * (c2m + C * cS * (2 * c2m * c2m - 1)));
  } while (Math.abs(lam - prev) > 1e-12);
  const u2 = c2A * (a * a - b * b) / (b * b), A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))), B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const ds = B * sS * (c2m + B / 4 * (cS * (2 * c2m * c2m - 1) - B / 6 * c2m * (4 * sS * sS - 3) * (4 * c2m * c2m - 3)));
  return { nm: b * A * (sg - ds) / 1852, brg: (Math.atan2(Math.cos(U2) * Math.sin(lam), Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * Math.cos(lam)) / D + 360) % 360 };
}

// ---- distance / bearing ----
test("distance is within 0.6 % of the WGS84 geodesic", () => { for (const [a, b] of pairs) { const v = vincenty(P[a], P[b]).nm; near(F.distNM(...P[a], ...P[b]), v, v * .006, `${a}-${b}`); } });
test("true bearing is within 0.3° of the WGS84 geodesic", () => { for (const [a, b] of pairs) assert.ok(angDiff(F.brgT(...P[a], ...P[b]), vincenty(P[a], P[b]).brg) <= .3, `${a}-${b}`); });
test("distance from a point to itself is 0", () => assert.equal(F.distNM(13, 100, 13, 100), 0));
test("due north / east / south / west", () => { near(F.brgT(13, 100, 14, 100), 0, 1e-9); near(F.brgT(0, 100, 0, 101), 90, 1e-9); near(F.brgT(14, 100, 13, 100), 180, 1e-9); near(F.brgT(0, 101, 0, 100), 270, 1e-9); });
test("west variation is added, east subtracted, and the result stays within 0–360", () => { near(F.toMag(100, .5), 100.5, 1e-9); near(F.toMag(100, -2), 98, 1e-9); near(F.toMag(359.8, .5), .3, 1e-9); near(F.toMag(1, -2), 359, 1e-9); });

// ---- off course / along track (course due north along 100°E) ----
const A = { lat: 13, lon: 100 }, B = { lat: 14, lon: 100 };
test("right of course is positive, left negative", () => { const e = .1 * 60 * Math.cos(13.5 * D); near(F.xteNM({ lat: 13.5, lon: 100.1 }, A, B), e, .02); near(F.xteNM({ lat: 13.5, lon: 99.9 }, A, B), -e, .02); });
test("along-track distance: abeam half-way, past the end, behind the start", () => { near(F.alongTrackNM({ lat: 13.5, lon: 100.05 }, A, B), 30, .1); near(F.alongTrackNM({ lat: 14.1, lon: 100.02 }, A, B), 66, .2); near(F.alongTrackNM({ lat: 12.9, lon: 100.02 }, A, B), -6, .1); });
test("distance to a segment uses the nearest end outside it", () => { near(F.segDistNM([13.5, 100], [13, 100], [14, 100]), 0, 1e-9); near(F.segDistNM([14.1, 100], [13, 100], [14, 100]), 6, .01); near(F.segDistNM([13, 100.1], [13, 100], [13, 100]), 6 * Math.cos(13 * D), .01); });

// ---- wind triangle: air vector + wind vector must equal the ground vector ----
const vec = (dir, s) => [s * Math.sin(dir * D), s * Math.cos(dir * D)];
test("wind triangle closes for every course and wind direction", () => {
  for (let tc = 0; tc < 360; tc += 15) for (let wdir = 0; wdir < 360; wdir += 15) for (const [tas, wspd] of [[90, 10], [110, 25], [140, 40]]) {
    const { wca, gs } = F.windTriangle(tas, tc, wdir, wspd), air = vec(tc + wca, tas), wind = vec(wdir + 180, wspd), g = vec(tc, gs);
    near(air[0] + wind[0], g[0], 1e-6, `E ${tc}/${wdir}/${wspd}`); near(air[1] + wind[1], g[1], 1e-6, `N ${tc}/${wdir}/${wspd}`); assert.ok(gs > 0);
  }
});
test("headwind slows, tailwind speeds up, crosswind from the right means heading right", () => {
  near(F.windTriangle(100, 90, 90, 20).gs, 80, 1e-9); near(F.windTriangle(100, 90, 270, 20).gs, 120, 1e-9);
  const x = F.windTriangle(100, 0, 90, 20); near(x.wca, 11.54, .01); near(x.gs, 97.98, .01);
});
test("no wind: ground speed = TAS", () => assert.deepEqual(F.windTriangle(110, 45, 200, 0), { wca: 0, gs: 110 }));
test("wind the aircraft cannot beat gives ground speed 0, never negative", () => { assert.equal(F.windTriangle(60, 0, 0, 80).gs, 0); assert.equal(F.windTriangle(60, 0, 90, 80).gs, 0); assert.equal(F.windTriangle(60, 0, 0, 60).gs, 0); });
test("headwind / crosswind components", () => { let c = F.windComp(30, 20, 0); near(c.head, 17.32, .01); near(c.cross, 10, .01); c = F.windComp(210, 20, 0); near(c.head, -17.32, .01); near(c.cross, -10, .01); });

// ---- navlog ----
const T0 = Date.parse("2026-12-28T02:00:00Z"), opt = { tas: 120, burn: 600, varW: .5, t0: T0, wind: () => ({ dir: 0, spd: 0 }) };
const north = [{ id: "A", lat: 13, lon: 100 }, { id: "B", lat: 14, lon: 100 }, { id: "C", lat: 14.5, lon: 100 }];   // 60.04 + 30.02 NM
test("navlog: time, fuel and ETA of each leg and in total", () => {
  const { legs, totals } = F.navlog(north, opt);
  near(legs[0].dist, 60.04, .01); near(legs[0].h * 60, 30.02, .01); near(legs[0].fuel, 300.2, .1); near(legs[0].mc, .5, 1e-9); near(legs[0].mh, .5, 1e-9);
  near(totals.dist, 90.06, .01); near(totals.h * 60, 45.03, .01); near(totals.trip, 450.3, .1); near(+totals.eta, T0 + 45.03 * 60e3, 1000); near(+legs[1].eta, +totals.eta, 1); assert.equal(totals.bad, null);
});
test("navlog: each leg uses its own wind", () => { const { legs } = F.navlog(north, { ...opt, wind: i => i ? { dir: 180, spd: 20 } : { dir: 0, spd: 20 } }); near(legs[0].gs, 100, 1e-9); near(legs[1].gs, 140, 1e-9); });
test("navlog: a leg that cannot be flown against the wind is reported", () => { const { totals } = F.navlog(north, { ...opt, wind: i => i ? { dir: 0, spd: 130 } : { dir: 0, spd: 0 } }); assert.deepEqual(totals.bad, { why: "wind", leg: 2 }); assert.equal(totals.eta, null); });
test("navlog: missing TAS is reported", () => assert.deepEqual(F.navlog(north, { ...opt, tas: 0 }).totals.bad, { why: "tas" }));
test("navlog: no legs is not an error", () => { const { legs, totals } = F.navlog([north[0]], opt); assert.equal(legs.length, 0); assert.equal(totals.bad, null); assert.equal(totals.dist, 0); });

// ---- fuel / weight ----
const FU = { burn: 600, tas: 120, trip: 450, taxi: 30, contPct: 10, resMin: 20, extra: 50, altnDist: 24, fob: 1000 };
test("fuel plan adds up", () => {   // cont 45, alternate 24 NM at 120 kt = 12 min = 120 lb, reserve 200
  const f = F.fuelPlan(FU); assert.deepEqual([f.cont, f.altn, f.reserve, f.req, f.margin, f.landFuel].map(x => +x.toFixed(6)), [45, 120, 200, 895, 105, 520]); near(f.endur, 1000 / 600, 1e-9);
});
test("one pound short is a shortage", () => { assert.ok(F.fuelPlan({ ...FU, fob: 894 }).margin < 0); assert.ok(F.fuelPlan({ ...FU, fob: 895 }).margin >= 0); });
test("weights: taxi fuel is gone at takeoff, trip fuel at landing", () => {
  const w = F.weights({ bew: 6000, crew: 380, pax: 400, cargo: 120, fob: 1000, taxi: 30, trip: 450, mtow: 8400 });
  assert.deepEqual([w.zfw, w.tow, w.lw, w.margin], [6900, 7870, 7420, 530]); near(6900 + w.maxFuel - 30, 8400, 1e-9);
});

// ---- time ----
test("hours to hh:mm", () => { assert.equal(F.hhmm(1.5), "01:30"); assert.equal(F.hhmm(.9999), "01:00"); assert.equal(F.hhmm(0), "--:--"); assert.equal(F.hhmm(Infinity), "--:--"); });

// ---- coordinates ----
test("coordinates in DD / DDM / DMS", () => { const v = 13 + 45 / 60 + 22.7 / 3600; assert.equal(F.fmtCoord(v, "N", "S", "DD"), "13.7563°N"); assert.equal(F.fmtCoord(v, "N", "S", "DDM"), "13°45.38'N"); assert.equal(F.fmtCoord(v, "N", "S", "DMS"), `13°45'22.7"N`); assert.equal(F.fmtCoord(-1.5, "N", "S", "DDM"), "1°30.00'S"); });
test("minutes and seconds never show as 60", () => { assert.equal(F.fmtCoord(13.99999, "N", "S", "DDM"), "14°00.00'N"); assert.equal(F.fmtCoord(13.999999, "N", "S", "DMS"), `14°00'00.0"N`); assert.equal(F.fmtCoord(13.5166666, "N", "S", "DMS"), `13°31'00.0"N`); });
test("what the app shows can be typed back in", () => { for (const fmt of ["DD", "DDM", "DMS"]) for (const [la, lo] of Object.values(P)) { const c = F.parseCoords(`${F.fmtCoord(la, "N", "S", fmt)} ${F.fmtCoord(lo, "E", "W", fmt)}`); near(c.lat, la, 1e-4, fmt); near(c.lon, lo, 1e-4, fmt); } });
test("packed AIP form and plain decimals", () => { let c = F.parseCoords("135445N1003622E"); near(c.lat, 13.9125, 1e-6); near(c.lon, 100.606111, 1e-6); c = F.parseCoords("13.9126, 100.6068"); assert.deepEqual(c, { lat: 13.9126, lon: 100.6068 }); c = F.parseCoords("1.5 S 100.2 W"); assert.deepEqual(c, { lat: -1.5, lon: -100.2 }); });
test("impossible coordinates are refused", () => { for (const t of ["95, 100", "13, 190", `95°00'00"N 100°00'00"E`, "95°30.0'N 100°30.0'E", "13°30.0'N 190°30.0'E", "137545N1003622E", `13°75'00"N 100°00'00"E`, `13°30'75"N 100°00'00"E`, "13°75.0'N 100°30.0'E", "hello", ""]) assert.equal(F.parseCoords(t), null, t); });
test("longitude written first is read by its letter", () => { for (const t of ["100°36.4'E 13°54.8'N", `100°36'24"E 13°54'48"N`]) { const c = F.parseCoords(t); near(c.lat, 13.913333, 1e-5, t); near(c.lon, 100.606667, 1e-5, t); } assert.equal(F.parseCoords("13°54.8'N 14°36.4'N"), null); });

// ---- airspace ----
const sq = [[13, 100], [13, 101], [14, 101], [14, 100], [13, 100]];
test("point inside / outside an area", () => { assert.equal(F.inRing(13.5, 100.5, sq), true); assert.equal(F.inRing(14.5, 100.5, sq), false); assert.equal(F.inRing(13.5, 101.01, sq), false); assert.equal(F.inRing(13.5, 100.5, sq.slice(0, 4)), true, "ring not closed"); });
test("a leg crosses an area: through it, inside it, ending in it, missing it", () => {
  assert.equal(F.legInRing([13.5, 99], [13.5, 102], sq), true); assert.equal(F.legInRing([13.4, 100.4], [13.6, 100.6], sq), true); assert.equal(F.legInRing([13.5, 99], [13.5, 100.5], sq), true); assert.equal(F.legInRing([14.1, 99], [14.1, 102], sq), false);
});
test("a leg that just touches a corner counts as crossing", () => assert.equal(F.legInRing([14.5, 100.5], [13.5, 101.5], sq), true));
test("a leg that only clips a corner (0.3 NM) is still found", () => { const c = .0025; for (let s = 0; s < 1; s += .1) assert.equal(F.legInRing([14 + .1 - c - s * .01, 101 - .1 - s * .01 - 0], [14 - .1 - c + s * .01, 101 + .1 + s * .01], sq), true, `shift ${s}`); });
test("every published area is found by a short leg across one of its sides", () => { for (const a of readJson("data/airspace-th.json").areas.filter(a => a.ring)) {
  let e = null, L = 0; for (let i = 1; i < a.ring.length; i++) { const [p, q] = [a.ring[i - 1], a.ring[i]], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > L) { L = l; e = [p, q]; } }
  const m = [(e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2], n = [(e[1][1] - e[0][1]) / L * .002, -(e[1][0] - e[0][0]) / L * .002];
  assert.equal(F.legInRing([m[0] - n[0], m[1] - n[1]], [m[0] + n[0], m[1] + n[1]], a.ring), true, a.id); } });
test("distance to an area: 0 inside, and the closing side counts too", () => { assert.equal(F.polyDistNM([13.5, 100.5], sq), 0); near(F.polyDistNM([14.05, 100.5], sq), 3, .01); near(F.polyDistNM([13.5, 99.95], sq.slice(0, 4)), 3 * Math.cos(13.5 * D), .02, "side from the last point back to the first"); });

// ---- sun (NOAA solar equations, Julian-century form) ----
function noaaSun(ymd, lat, lon, zen, rise) {   // ms UTC of the event on the Thai day ymd
  let t = Date.parse(ymd + "T00:00:00+07:00") + (rise ? 6 : 18) * 36e5;
  for (let k = 0; k < 4; k++) {
    const T = (t / 864e5 + 2440587.5 - 2451545) / 36525, L0 = 280.46646 + T * (36000.76983 + T * .0003032), M = 357.52911 + T * (35999.05029 - .0001537 * T), e = .016708634 - T * (.000042037 + .0000001267 * T);
    const C = Math.sin(M * D) * (1.914602 - T * (.004817 + .000014 * T)) + Math.sin(2 * M * D) * (.019993 - .000101 * T) + Math.sin(3 * M * D) * .000289, om = 125.04 - 1934.136 * T;
    const lam = L0 + C - .00569 - .00478 * Math.sin(om * D), eps = 23 + (26 + (21.448 - T * (46.815 + T * (.00059 - T * .001813))) / 60) / 60 + .00256 * Math.cos(om * D), dec = Math.asin(Math.sin(eps * D) * Math.sin(lam * D)), y = Math.tan(eps / 2 * D) ** 2;
    const eot = 4 / D * (y * Math.sin(2 * L0 * D) - 2 * e * Math.sin(M * D) + 4 * e * y * Math.sin(M * D) * Math.cos(2 * L0 * D) - .5 * y * y * Math.sin(4 * L0 * D) - 1.25 * e * e * Math.sin(2 * M * D));
    const ha = Math.acos(Math.cos(zen * D) / (Math.cos(lat * D) * Math.cos(dec)) - Math.tan(lat * D) * Math.tan(dec)) / D;
    t = Date.parse(ymd + "T00:00:00Z") + (720 - 4 * (lon + (rise ? ha : -ha)) - eot) * 6e4;
  }
  return t;
}
test("sunrise, sunset and civil twilight within 2 minutes of NOAA, all year, all over Thailand", () => {
  for (const day of ["2026-01-01", "2026-02-15", "2026-03-20", "2026-05-05", "2026-06-21", "2026-08-10", "2026-09-23", "2026-11-01", "2026-12-21", "2026-12-31", "2028-02-29"]) for (const k of ["VTSS", "VTBD", "VTUU", "VTCT"]) for (const zen of [90.833, 96]) {
    const s = F.sunTimes(new Date(day + "T12:00:00+07:00"), ...P[k], zen);
    near((+s.rise - noaaSun(day, ...P[k], zen, true)) / 6e4, 0, 2, `${day} ${k} rise`); near((+s.set - noaaSun(day, ...P[k], zen, false)) / 6e4, 0, 2, `${day} ${k} set`);
  }
});
test("sun times belong to the Thai day, also just after midnight and just before", () => { for (const h of ["00:05", "23:55"]) { const s = F.sunTimes(new Date(`2026-12-28T${h}:00+07:00`), ...P.VTBD, 90.833); assert.equal(new Date(+s.rise + 7 * 36e5).toISOString().slice(0, 10), "2026-12-28"); assert.ok(s.set > s.rise); } });

// ---- density altitude ----
test("density altitude: ISA day = elevation, hot day by hand", () => {
  let d = F.densityAlt(0, 1013.25, 15); near(d.da, 0, 1e-9); d = F.densityAlt(1000, 1013.25, 35);   // ISA 13 °C, +22 °C × 120
  near(d.isaDev, 22, 1e-9); near(d.da, 3640, 1e-9); near(F.densityAlt(0, 1003.25, 15).pa, 300, 1e-9);
});
