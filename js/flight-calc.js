/* Flight calculations — pure functions, no page or settings access. Bundled in front of app.js by the build and
   tested by tests/flight-calc.test.mjs. Units: degrees, NM, knots, hours, lb, feet. Bearings are true unless named mag. */
(function (root) {
  const R = 3440.065;   // mean earth radius, NM
  const toRad = d => d * Math.PI / 180, toDeg = r => r * 180 / Math.PI;

  // ---- geodesy (sphere) ----
  function distNM(a1, o1, a2, o2) { const dLa = toRad(a2 - a1), dLo = toRad(o2 - o1), h = Math.sin(dLa / 2) ** 2 + Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))); }
  function brgT(a1, o1, a2, o2) { const y = Math.sin(toRad(o2 - o1)) * Math.cos(toRad(a2)), x = Math.cos(toRad(a1)) * Math.sin(toRad(a2)) - Math.sin(toRad(a1)) * Math.cos(toRad(a2)) * Math.cos(toRad(o2 - o1)); return (toDeg(Math.atan2(y, x)) + 360) % 360; }
  const toMag = (t, varW) => (t + varW + 360) % 360;   // varW: variation, west positive
  // off course: right of a→b positive
  function xteNM(p, a, b) { const d13 = distNM(a.lat, a.lon, p.lat, p.lon) / R, t13 = toRad(brgT(a.lat, a.lon, p.lat, p.lon)), t12 = toRad(brgT(a.lat, a.lon, b.lat, b.lon)); return Math.asin(Math.sin(d13) * Math.sin(t13 - t12)) * R; }
  // progress along a→b, negative behind a
  function alongTrackNM(p, a, b) { const d13 = distNM(a.lat, a.lon, p.lat, p.lon) / R, x = xteNM(p, a, b) / R; return Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(x)))) * R * (Math.cos(toRad(brgT(a.lat, a.lon, p.lat, p.lon) - brgT(a.lat, a.lon, b.lat, b.lon))) < 0 ? -1 : 1); }

  // ---- areas: points and rings are [lat, lon]; a ring may be left open (last point ≠ first) ----
  function localXY(p, o) { return [(p[1] - o[1]) * 60 * Math.cos(toRad(o[0])), (p[0] - o[0]) * 60]; }
  function segDistNM(p, a, b) { const A = localXY(a, p), B = localXY(b, p), dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy, t = Math.max(0, Math.min(1, L ? -(A[0] * dx + A[1] * dy) / L : 0)); return Math.hypot(A[0] + t * dx, A[1] + t * dy); }
  function inRing(lat, lon, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [yi, xi] = ring[i], [yj, xj] = ring[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c; } return c; }
  function polyDistNM(p, ring) { if (inRing(p[0], p[1], ring)) return 0; let d = Infinity; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segDistNM(p, ring[j], ring[i])); return d; }
  const side = (a, b, p) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  function segsMeet(a, b, c, d) {   // touching counts
    for (const k of [0, 1]) if (Math.max(a[k], b[k]) < Math.min(c[k], d[k]) || Math.max(c[k], d[k]) < Math.min(a[k], b[k])) return false;
    return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
  }
  // does the leg a→b touch the area anywhere (exact: a clipped corner counts, however short)
  function legInRing(a, b, ring) { if (inRing(a[0], a[1], ring)) return true; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (segsMeet(a, b, ring[j], ring[i])) return true; return false; }

  // ---- wind ----
  // gs 0 = the course cannot be held / no progress against this wind
  function windTriangle(tas, tc, wdir, wspd) {
    if (!(tas > 0 && wspd > 0)) return { wca: 0, gs: tas };
    const ang = toRad(wdir - tc), x = wspd / tas * Math.sin(ang); if (Math.abs(x) >= 1) return { wca: 0, gs: 0 };
    return { wca: toDeg(Math.asin(x)), gs: Math.max(0, tas * Math.sqrt(1 - x * x) - wspd * Math.cos(ang)) };
  }
  function windComp(wdir, wspd, tc) { const a = toRad(wdir - tc); return { head: wspd * Math.cos(a), cross: wspd * Math.sin(a) }; }   // head > 0 = headwind, cross > 0 = from the right

  // ---- navlog: o = { tas, burn, varW, t0 (ms), wind(i) → { dir, spd } } ----
  // totals.bad: { why: "tas" } | { why: "wind", leg } when time and fuel cannot be worked out (then h / trip are 0, eta null)
  function navlog(route, o) {
    const legs = []; let t = o.t0, cumD = 0, cumH = 0, trip = 0, bad = null;
    for (let i = 0; i < route.length - 1; i++) {
      const a = route[i], b = route[i + 1], w = o.wind(i), dist = distNM(a.lat, a.lon, b.lat, b.lon), tc = brgT(a.lat, a.lon, b.lat, b.lon);
      const { wca, gs } = windTriangle(o.tas, tc, w.dir, w.spd), th = (tc + wca + 360) % 360, h = gs > 0 ? dist / gs : 0, fuel = h * o.burn;
      if (!bad && !(gs > 0)) bad = o.tas > 0 ? { why: "wind", leg: i + 1 } : { why: "tas" };
      cumD += dist; cumH += h; trip += fuel; t += h * 3600e3;
      legs.push({ i, a, b, dist, tc, mc: toMag(tc, o.varW), wca, th, mh: toMag(th, o.varW), gs, h, fuel, eta: new Date(t), cumD, cumH });
    }
    return { legs, totals: { dist: cumD, h: bad ? 0 : cumH, trip: bad ? 0 : trip, eta: bad || !legs.length ? null : legs[legs.length - 1].eta, bad } };
  }

  // ---- fuel / weight (lb) ----
  function fuelPlan({ burn, tas, trip, taxi, contPct, resMin, extra, altnDist, fob }) {
    const cont = trip * contPct / 100, reserve = burn * resMin / 60, altnH = tas > 0 ? altnDist / tas : 0, altn = altnH * burn, req = taxi + trip + cont + altn + reserve + extra;
    return { cont, altn, altnH, reserve, req, margin: fob - req, endur: burn > 0 ? fob / burn : 0, landFuel: fob - taxi - trip };
  }
  function weights({ bew, crew, pax, cargo, fob, taxi, trip, mtow }) {
    const zfw = bew + crew + pax + cargo, tow = zfw + Math.max(0, fob - taxi);
    return { zfw, tow, lw: tow - trip, mtow, margin: mtow - tow, maxFuel: mtow > 0 ? mtow - zfw + taxi : 0 };
  }

  // ---- time ----
  function hhmm(h) { if (!isFinite(h) || h <= 0) return "--:--"; const m = Math.round(h * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; }
  // sunrise / sunset on the Thai day of `date` (US Naval Observatory almanac method); zenith 90.833 = sun, 96 = civil twilight
  function sunTimes(date, lat, lon, zenith) {
    const ymd = date.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }).split("-").map(Number);
    const N = Math.round((Date.UTC(ymd[0], ymd[1] - 1, ymd[2]) - Date.UTC(ymd[0], 0, 0)) / 864e5), lh = lon / 15;
    const calc = rise => {
      const t = N + ((rise ? 6 : 18) - lh) / 24, M = .9856 * t - 3.289;
      const Lg = (M + 1.916 * Math.sin(toRad(M)) + .02 * Math.sin(toRad(2 * M)) + 282.634 + 360) % 360;
      let RA = (toDeg(Math.atan(.91764 * Math.tan(toRad(Lg)))) + 360) % 360; RA += Math.floor(Lg / 90) * 90 - Math.floor(RA / 90) * 90; RA /= 15;
      const sd = .39782 * Math.sin(toRad(Lg)), cd = Math.cos(Math.asin(sd)), cH = (Math.cos(toRad(zenith)) - sd * Math.sin(toRad(lat))) / (cd * Math.cos(toRad(lat)));
      if (cH > 1 || cH < -1) return null;
      const H = (rise ? 360 - toDeg(Math.acos(cH)) : toDeg(Math.acos(cH))) / 15, T = H + RA - .06571 * t - 6.622;
      const local = ((T - lh + 7) % 24 + 24) % 24;
      return new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2]) - 7 * 3600e3 + local * 3600e3);
    };
    return { rise: calc(true), set: calc(false) };
  }

  // ---- coordinates ----
  // rounded first, then split: minutes / seconds never show as 60. dec = decimals of the last part
  function fmtCoord(v, pos, neg, fmt, dec) {
    const h = v >= 0 ? pos : neg, a = Math.abs(v);
    if (fmt === "DDM") { const n = dec ?? 2, k = 10 ** n, u = Math.round(a * 60 * k), d = Math.floor(u / (60 * k)); return `${d}°${((u - d * 60 * k) / k).toFixed(n).padStart(3 + n, "0")}'${h}`; }
    if (fmt === "DMS") { const n = dec ?? 1, k = 10 ** n, u = Math.round(a * 3600 * k), d = Math.floor(u / (3600 * k)), r = u - d * 3600 * k, m = Math.floor(r / (60 * k)); return `${d}°${String(m).padStart(2, "0")}'${((r - m * 60 * k) / k).toFixed(n).padStart(3 + n, "0")}"${h}`; }
    return `${a.toFixed(dec ?? 4)}°${h}`;
  }
  // text typed or pasted by the user → { lat, lon } | null (unreadable or impossible)
  function parseCoords(raw) {
    if (!raw) return null; const t = raw.trim().toUpperCase();
    const pair = l => {   // [[deg, min, sec, letter] × 2], in either order
      const v = {}; for (const [d, m, s, L] of l) { if (+m >= 60 || +s >= 60) return null; v[/[NS]/.test(L) ? "lat" : "lon"] = (+d + m / 60 + s / 3600) * (/[SW]/.test(L) ? -1 : 1); }
      return Math.abs(v.lat) <= 90 && Math.abs(v.lon) <= 180 ? { lat: v.lat, lon: v.lon } : null;
    };
    let m = t.match(/^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])\s*(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])$/);
    if (m) return pair([m.slice(1, 5), m.slice(5, 9)]);
    const dms = [...t.matchAll(/(\d+(?:\.\d+)?)\s*[°D]\s*(\d+(?:\.\d+)?)\s*['′M]\s*(\d+(?:\.\d+)?)\s*(?:"|″|S(?=\s*[NSEW]))?\s*([NSEW])/g)];
    if (dms.length === 2) return pair(dms.map(x => x.slice(1, 5)));
    const ddm = [...t.matchAll(/(\d+(?:\.\d+)?)\s*[°D]\s*(\d+(?:\.\d+)?)\s*['′M]?\s*([NSEW])/g)];
    if (ddm.length === 2) return pair(ddm.map(x => [x[1], x[2], 0, x[3]]));
    m = t.match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?[,\s]+(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/);
    if (m) { let la = +m[1], lo = +m[3]; if (m[2] === "S") la = -Math.abs(la); if (m[4] === "W") lo = -Math.abs(lo); if (Math.abs(la) <= 90 && Math.abs(lo) <= 180) return { lat: la, lon: lo }; }
    return null;
  }

  // ---- density altitude: rule of thumb, 30 ft/hPa and 120 ft per °C off ISA ----
  function densityAlt(elev, qnh, oat) { const pa = elev + (1013.25 - qnh) * 30, isa = 15 - 2 * pa / 1000; return { pa, isaDev: oat - isa, da: pa + 120 * (oat - isa) }; }

  root.FlightCalc = { toRad, toDeg, distNM, brgT, toMag, xteNM, alongTrackNM, segDistNM, inRing, polyDistNM, legInRing, windTriangle, windComp, navlog, fuelPlan, weights, hhmm, sunTimes, fmtCoord, parseCoords, densityAlt };
})(typeof globalThis !== "undefined" ? globalThis : self);
