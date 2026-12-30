/* NOTAM list parser — shared by the app (bundled into assets/app.<hash>.js by the build) and by
   scripts/fetch-notam.mjs, which the "Update NOTAM" GitHub Action runs to turn AEROTHAI's
   "NOTAM LIST SERIES J" PDF into data/notam-j.json. Handles ICAO-format NOTAMs (Q/A/B/C/D/E/F/G)
   and AEROTHAI list entries ("J6612/26  2609100000/2612081100  DAILY 0000-1100 ..."). */
(function (root) {
  const fmt = n => Math.round(n).toLocaleString("en-US");
  function parseNotamCoords(text) {
    const re = /(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])\s*(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])/g; const pts = []; let m;
    while ((m = re.exec(text || ""))) { let la = +m[1] + m[2] / 60 + m[3] / 3600, lo = +m[5] + m[6] / 60 + m[7] / 3600; if (m[4] === "S") la = -la; if (m[8] === "W") lo = -lo; pts.push([la, lo]); }
    return pts;
  }
  const NOTAM_EVENT_TH = [[/PARAGLID/, "ร่มร่อน (Paragliding)"], [/FIREWORK/, "จุดดอกไม้ไฟ"], [/SKY LANTERN|KHOM LOY/, "ปล่อยโคมลอย"], [/AERIAL PHOTO|AERIAL SURVEY/, "ถ่ายภาพ/สำรวจทางอากาศ"], [/PAPI FLTCK|FLT ?CK|FLIGHT CHECK/, "บินตรวจสอบเครื่องช่วยเดินอากาศ"], [/MIL AIR EXER|AIR EXER/, "ฝึกทางอากาศทางทหาร"], [/BALLOON/, "บอลลูน"], [/AIR ?SHOW|AEROBATIC/, "แสดงการบิน"], [/LASER/, "แสงเลเซอร์"]];
  const NOTAM_CAT_TH = { "UAV/DRONE": "UAV", PJE: "กระโดดร่ม (PJE)", RESTRICTED: "พื้นที่หวงห้ามชั่วคราว", "MIL/FIRING": "ฝึก/ยิงอาวุธ", "OPS/EVENT": "" };
  const NOTAM_ID_RE = /\b([A-Z]\d{4}\/\d{2})\b/g;
  // text after the validity on an entry's first line is a schedule only if it looks like one
  // ("DAILY 0000-1100", "MON-FRI ...", "NOV 27-DEC 01 1300-2300") — single-line NOTAMs put their text there
  const SCHED_RE = /^(DAILY|H24|SR\b|SS\b|HJ|HN|EVERY|(MON|TUE|WED|THU|FRI|SAT|SUN)\b|(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*\d|\d{4}\s*-\s*\d{4})/;
  // schedule tokens, then the NOTAM text on the same line ("DAILY 2200-0300 ILS RWY 01 ON TEST, DO NOT USE")
  const SCHED_SPLIT = /^((?:(?:DAILY|H24|SR-SS|SR|SS|HJ|HN|EVERY|MON|TUE|WED|THU|FRI|SAT|SUN|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|AND|EXC|EXCEPT|\d{4}-\d{4}|\d{2}(?:-\d{2})?)(?:[\s,]+|-|$))+)(.*)$/;
  const altFt = s => { if (!s) return null; const t = s.toUpperCase(); let m = t.match(/FL\s*(\d{2,3})/); if (m) return +m[1] * 100; m = t.match(/(\d[\d,]*)\s*(?:FT|FEET)/); if (m) return +m[1].replace(/,/g, ""); if (/\b(GND|SFC)\b/.test(t)) return 0; if (/UNL/.test(t)) return 99999; return null; };
  const fmtAlt = s => { if (!s) return ""; const t = s.toUpperCase().replace(/\s+/g, " ").trim(); const m = t.match(/^(\d[\d,.]*)\s*(?:FT|FEET)\s*(AMSL|AGL|MSL)?/); return m ? `${fmt(+m[1].replace(/,/g, ""))} FT${m[2] ? " " + (m[2] === "MSL" ? "AMSL" : m[2]) : ""}` : t.replace(/^SFC$/, "GND"); };
  function notamCategory(q, text) {
    const s = (q || "").slice(1, 3), t = text.toUpperCase();
    if (/UAV|UNMANNED|DRONE|RPAS/.test(t) || s === "WU") return "UAV/DRONE";
    if (/\bPJE\b|PARACHUT/.test(t) || s === "WP") return "PJE";
    if (/FIRING|FRNG|\bGUN|MISSILE|ROCKET|EXPLOSI|BOMB|MIL(ITARY)?( AIR)? EXER|LIVE FIRE/.test(t) || s === "WM") return "MIL/FIRING";
    if (/RESTRICTED|PROHIBITED|DANGER AREA|\bVT ?[RPD] ?\d+\b/.test(t) || /^R[TRPD]$/.test(s)) return "RESTRICTED";
    return "OPS/EVENT";
  }
  function parseNotamText(raw) {
    const text = String(raw || "").replace(/\r/g, "").split("\n")
      .map(l => l.replace(/Page \d+ of \d+/i, "").replace(/THAILAND INTERNATIONAL NOTAM OFFICE/i, ""))
      .filter(l => !/NOTAM LIST|(still|were still) valid on|REFERENCE NO\.|TELEPHONE\s*:|^\s*AFS\s*:|FACSIMILE|E\s*-?\s*MAIL\s*:|WWW\.AEROTHAI|AEROTHAI\s*:|SUPERSEDED BY AIP|AERONAUTICAL (INFORMATION|RADIO)|NGAMDU|BANGKOK 10120|INTERNATIONAL NOTAM OFFICE|^\s*(THAILAND|SERIES [A-Z]|\d{2}\/\d{2}|\d{1,2} [A-Z]{3} \d{4})\s*$/i.test(l))
      .join("\n").replace(/[ \t ]+/g, " ");
    // AEROTHAI lists group NOTAMs under location headers such as "VTBD (BANGKOK/DON MUEANG INTL AIRPORT)"
    const heads = [...text.matchAll(/(?:^|\n)\s*(VT[A-Z]{2}) \((?:[^()\n]|\([^()\n]*\))*\)\s*(?=\n|$)/g)].map(h => ({ at: h.index, end: h.index + h[0].length, icao: h[1] }));
    const starts = []; let m; NOTAM_ID_RE.lastIndex = 0;
    while ((m = NOTAM_ID_RE.exec(text))) { if (/NOTAM[RC]\s*$/.test(text.slice(Math.max(0, m.index - 10), m.index))) continue; starts.push(m.index); }
    const out = [], cancelled = new Set(), seen = new Set();
    starts.forEach((st, i) => {
      const nextHead = heads.find(h => h.at > st), stop = Math.min(starts[i + 1] ?? text.length, nextHead ? nextHead.at : text.length);
      const seg = text.slice(st, stop).trim(), id = seg.match(/^[A-Z]\d{4}\/\d{2}/)[0], flat = seg.replace(/\s*\n\s*/g, " ");
      const secIcao = (heads.filter(h => h.end <= st).pop() || {}).icao;
      if (seen.has(id)) return; seen.add(id);
      const c = flat.match(/NOTAMC\s+([A-Z]\d{4}\/\d{2})/); if (c) { cancelled.add(c[1]); return; }
      const q = flat.match(/Q\)\s*([A-Z]{4})\/(Q[A-Z]{4})\/[^/]*\/[^/]*\/[^/]*\/(\d{3})\/(\d{3})\/(\d{2})(\d{2})([NS])(\d{3})(\d{2})([EW])(\d{3})/);
      const a = flat.match(/\bA\)\s*([A-Z]{4})/), b = flat.match(/\bB\)\s*(\d{10})/), cc = flat.match(/\bC\)\s*(\d{10}|PERM)/);
      let from = b && b[1], to = cc && cc[1];
      if (!from) { const v = flat.match(/(\d{10})\s*(?:\/|-|–|TO)\s*(\d{10}|PERM)/); if (v) { from = v[1]; to = v[2]; } }
      const field = k => { const r = flat.match(new RegExp(`\\b${k}\\)\\s*(.*?)(?=\\s[A-G]\\)\\s|$)`)); return r ? r[1].trim() : ""; };
      let e = field("E"); const d = field("D"), f = field("F"), g = field("G");
      const ll = flat.match(/LOWER LIMIT\s*:\s*(.+?)\s+UPPER LIMIT\s*:\s*(.+?)\s*$/);
      let sched = "";
      if (!e) e = flat.replace(/LOWER LIMIT\s*:.*$/, "").replace(/^[A-Z]\d{4}\/\d{2}\s*(NOTAM[NR]\s*([A-Z]\d{4}\/\d{2})?)?/, "").replace(/(\d{10})\s*(?:\/|-|–|TO)\s*(\d{10}|PERM)(\s*EST)?/, "").replace(/^\s*VT[A-Z]{2}\s+(?=\d{10})/, "").trim();
      if (!b) { const first = seg.split("\n")[0], fv = first.match(/\d{10}\s*(?:\/|-|–|TO)\s*(?:\d{10}|PERM)(?:\s*EST)?\s*(.*)$/); if (fv && fv[1].trim() && !/LOWER LIMIT/.test(fv[1]) && SCHED_RE.test(fv[1].trim())) { const sp = fv[1].trim().match(SCHED_SPLIT); sched = sp && sp[2].trim() ? sp[1].replace(/[\s,-]+$/, "").trim() : fv[1].trim(); const k = e.indexOf(sched); if (k >= 0) e = (e.slice(0, k) + e.slice(k + sched.length)).trim(); } }
      if (!b && !sched) { const sm = e.match(/^((?:DAILY|MON|TUE|WED|THU|FRI|SAT|SUN|H24|SR-SS)[A-Z0-9 ,-]*?(?:\d{4}-\d{4}|SS))(?:\s+)(?=[A-Z]{2,}[A-Z ]*[A-Z](?:\s|$))/); if (sm && !d) { sched = sm[1].trim(); e = e.slice(sm[0].length).trim(); } }
      if (!e && !q) return;
      const icao = (a && a[1]) || secIcao || (flat.match(/\b(VT[A-Z]{2})\b/) || [])[1] || (q && q[1]) || "VTBB";
      const category = notamCategory(q && q[2], e);
      const rm = e.match(/RADIUS\s+(\d+(?:\.\d+)?)\s*NM/i), radius = rm ? +rm[1] : q ? +q[11] : null;
      const tok = v => (String(v).toUpperCase().match(/GND|SFC|UNL|FL\s?\d{2,3}|\d[\d,.]*\s?FT(?:\s?(?:AMSL|AGL|MSL))?/) || [String(v).trim()])[0];
      const lim2 = ll ? [null, tok(ll[1]), tok(ll[2])] : !f && !g ? e.match(/\b(GND|SFC|\d[\d,]*\s*FT(?:\s*(?:AMSL|AGL|MSL))?)\s*(?:-|–|TO)\s*(\d[\d,]*\s*FT(?:\s*(?:AMSL|AGL|MSL))?|FL\s*\d{2,3}|UNL)/) : null;
      const lower = f || (lim2 && lim2[1]) || (q ? (+q[3] ? `FL${q[3]}` : "GND") : ""), upper = g || (lim2 && lim2[2]) || (q && +q[4] && +q[4] < 999 ? `FL${q[4]}` : "");
      const up = altFt(upper);
      const severity = /PARAGLID|FIREWORK|SKY LANTERN|KHOM LOY/.test(e) && category === "OPS/EVENT" ? "caution" : category === "RESTRICTED" || category === "MIL/FIRING" || category === "PJE" ? "critical" : category === "UAV/DRONE" ? (up == null || up > 1000 ? "critical" : up > 200 ? "caution" : "info") : "caution";
      const place = (e.match(/\(([A-Z][A-Z .'-]{3,60}(?:PROVINCE|DISTRICT|AREA))\)/) || [])[1];
      const area = e.match(/\bVT ?([RPD]) ?(\d+)\b/);
      const generic = !area && !NOTAM_CAT_TH[category] && !NOTAM_EVENT_TH.some(([re]) => re.test(e)) && !/^(.{3,40}?)\s+WILL\b/.test(e);
      const what = area ? `พื้นที่ ${{ R: "หวงห้าม", P: "ห้ามบิน", D: "อันตราย" }[area[1]]} VT ${area[1]}${area[2]} เปิดใช้งาน` : NOTAM_CAT_TH[category] || (NOTAM_EVENT_TH.find(([re]) => re.test(e)) || [])[1] || (e.match(/^(.{3,40}?)\s+WILL\b/) || [])[1] || e.split(/\s+/).slice(0, 4).join(" ");
      const lim = lower || upper ? ` (${fmtAlt(lower) || "GND"} - ${fmtAlt(upper) || "?"})` : "";
      const isPoly = parseNotamCoords(e).length >= 3;
      const short = e.length > 60 ? e.slice(0, 60).replace(/\s+\S*$/, "") + "…" : e;
      const title = generic ? `${icao} — ${short}` : area ? `${what}${lim}` : `${what} ${place ? place.toLowerCase().replace(/\b\w/g, x => x.toUpperCase()) : icao}${isPoly ? " — พื้นที่กำหนด" : radius ? ` — รัศมี ${radius} NM` : ""}${lim}`;
      const body = `${e.toUpperCase()}${d || sched ? ` ${d || sched}.` : ""}${lower || upper ? ` LOWER: ${lower || "-"} / UPPER: ${upper || "-"}.` : ""}`;
      const n = { id, series: `Series ${id[0]}`, icao, category, severity, title, body, valid: from ? `${from} - ${to || "PERM"}` : "PERM", imported: true };
      if (q) { let la = +q[5] + q[6] / 60, lo = +q[8] + q[9] / 60; if (q[7] === "S") la = -la; if (q[10] === "W") lo = -lo; n.geo = { lat: la, lon: lo, r: +q[11] || 1 }; }
      out.push(n);
    });
    return { list: out, cancelled: [...cancelled] };
  }

  // "The following NOTAM series J were still valid on 1 NOV 2026"
  // "still valid on 1 DEC 2026" — PDF text extraction sometimes splits words/letters ("sti ll valid on 1   DEC   2026")
  function listDate(raw) {
    const m = String(raw || "").match(/s\s*t\s*i\s*l\s*l\s+v\s*a\s*l\s*i\s*d\s+o\s*n\s+(\d\s*\d?)\s+([A-Z]\s*[A-Z]\s*[A-Z])\s+(\d\s*\d\s*\d\s*\d)/i);
    return m ? `${m[1].replace(/\s/g, "")} ${m[2].replace(/\s/g, "").toUpperCase()} ${m[3].replace(/\s/g, "")}` : null;
  }
  root.NotamParser = { parse: parseNotamText, listDate, parseNotamCoords };
  root.parseNotamText = parseNotamText;
})(typeof globalThis !== "undefined" ? globalThis : this);

/* Merging of the saved-route and saved-waypoint lists, item by item — shared by the app (bundled in front of
   js/app.js by the build) and the sync Worker (sync.js), so an older copy of a list can never wipe out items
   added on another device. Deletions are remembered as { id: time }; the newest edit of an item wins. */
(function (root) {
  const LISTS = {
    thai_heli_vfr_saved_routes_v1: { del: "thv9_routes_del", id: r => String(r.id), at: r => +r.updatedAt || 0, stamp: (r, t) => ({ ...r, updatedAt: t }) },
    thai_heli_vfr_saved_waypoints_v1: { del: "thv9_wps_del", id: w => String(w.id).toLowerCase(), at: w => +w.t || 0, stamp: (w, t) => ({ ...w, t }) }
  };
  const arr = x => Array.isArray(x) ? x : [], ok = r => r && r.id != null;
  // incoming order first, then what only the stored list has; same time = incoming wins
  function merge(key, stored, incoming, dead) {
    const L = LISTS[key], m = new Map(), D = dead || {};
    for (const r of [...arr(incoming), ...arr(stored)]) {
      if (!ok(r)) continue; const id = L.id(r), old = m.get(id);
      if (Object.hasOwn(D, id) && D[id] >= L.at(r)) continue;
      if (!old || L.at(r) > L.at(old)) m.set(id, r);
    }
    return [...m.values()];
  }
  function mergeDead(a, b) {
    const o = {}; for (const d of [a, b]) if (d && typeof d === "object" && !Array.isArray(d)) for (const [k, t] of Object.entries(d)) if (+t > (Object.hasOwn(o, k) ? o[k] : 0)) o[k] = +t;
    return Object.fromEntries(Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 500));
  }
  const same = (key, a, b) => { const f = l => JSON.stringify(arr(l).filter(ok).map(r => [LISTS[key].id(r), LISTS[key].at(r)]).sort()); return f(a) === f(b); };
  const isDead = k => Object.values(LISTS).some(l => l.del === k);
  root.ListMerge = { LISTS, merge, mergeDead, same, isDead };
})(globalThis);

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

// =========================================================================
// 1. THAILAND AVIATION DATASET (CAAT eAIP / AEROTHAI) — carried over from v1/v2
// =========================================================================
const AIRPORTS = [
  { icao: "VTBD", iata: "DMK", name: "Don Mueang Intl", nameTh: "ท่าอากาศยานดอนเมือง", lat: 13.9124, lon: 100.6040, elev: 9, type: "Intl Civil/Mil", runways: ["03L/21R (12,139 ft)", "03R/21L (11,483 ft)"], atc: { ATIS: "126.4", CDC: "127.7", SMC: "121.9", TWR: "118.1", DAR: "133.0", APP: "119.4 (Heli outside ATZ: 125.8)" }, heliNote: "Bangkok Control Zone: ปฏิบัติตาม VFR Helicopter Entry/Exit Corridor", navaids: [{ id: "BKK", type: "DVOR/DME", freq: "117.70", ch: "CH124X" }] },
  { icao: "VTBS", iata: "BKK", name: "Suvarnabhumi Intl", nameTh: "ท่าอากาศยานสุวรรณภูมิ", lat: 13.6924, lon: 100.7505, elev: 5, type: "Intl Civil", runways: ["01L/19R (13,123 ft)", "01R/19L (11,483 ft)", "02L/20R"], atc: { ATIS: "133.6", CDC: "128.7", SMC: "121.65", TWR: "118.2 (01/19) / 119.0 (02/20)", DEP: "119.25", ARR: "121.1", APP: "122.35 (Heli/BKK CTR: 125.8)" }, heliNote: "VFR Helipad ชั่วคราว (ฉุกเฉิน/การแพทย์) กึ่งกลาง RWY 01R/19L เฉพาะกลางวัน (HJ)", navaids: [{ id: "SVB", type: "DVOR/DME", freq: "111.40", ch: "CH51X" }] },
  { icao: "VTBU", iata: "UTP", name: "U-Tapao Rayong-Pattaya Intl", nameTh: "ท่าอากาศยานอู่ตะเภา", lat: 12.6797, lon: 101.0050, elev: 59, type: "Intl Civil/Navy", runways: ["18/36 (11,499 ft)"], atc: { ATIS: "127.2", GND: "121.9", TWR: "118.3", APP: "119.7" }, heliNote: "หลีกเลี่ยงการบินเหนือโรงแยกก๊าซมาบตาพุด; VFR เฉพาะกลางวัน", navaids: [{ id: "UTP", type: "DVOR/DME", freq: "110.80", ch: "CH45X" }] },
  { icao: "VTCC", iata: "CNX", name: "Chiang Mai Intl", nameTh: "ท่าอากาศยานเชียงใหม่", lat: 18.7690, lon: 98.9679, elev: 1036, type: "Intl Civil/Mil", runways: ["18/36 (11,155 ft)"], atc: { ATIS: "127.2", GND: "121.9", TWR: "118.1", APP: "129.6" }, heliNote: "ภูมิประเทศภูเขาสูงโดยรอบ ใช้จุดรอ KARAE สำหรับบริการเรดาร์ TMA", navaids: [{ id: "CMA", type: "DVOR/DME", freq: "116.90", ch: "CH116X" }] },
  { icao: "VTCT", iata: "CEI", name: "Mae Fah Luang Chiang Rai Intl", nameTh: "ท่าอากาศยานแม่ฟ้าหลวง เชียงราย", lat: 19.9543, lon: 99.8791, elev: 1280, type: "Intl Civil", runways: ["03/21 (9,843 ft)"], atc: { ATIS: "127.85", TWR: "118.4", APP: "120.05" }, heliNote: "ระวังเสาสื่อสารสูง 230 ft บริเวณใกล้สนามบิน", navaids: [{ id: "CTR", type: "DVOR/DME", freq: "116.50", ch: "CH112X" }] },
  { icao: "VTSP", iata: "HKT", name: "Phuket Intl", nameTh: "ท่าอากาศยานภูเก็ต", lat: 8.1053, lon: 98.3056, elev: 82, type: "Intl Civil", runways: ["09/27 (9,843 ft)"], atc: { ATIS: "128.0", CDC: "118.55", GND: "121.9", TWR: "118.1", ARR: "120.7", APP: "124.7" }, heliNote: "การจราจรหนาแน่น ประสานงานเส้นทาง VFR เลียบชายฝั่ง", navaids: [{ id: "PUT", type: "DVOR/DME", freq: "116.90", ch: "CH116X" }] },
  { icao: "VTSG", iata: "KBV", name: "Krabi Intl", nameTh: "ท่าอากาศยานกระบี่", lat: 8.0988, lon: 98.9828, elev: 82, type: "Intl Civil", runways: ["14/32"], atc: { ATIS: "132.4", GND: "121.9", TWR: "122.5", APP: "120.05" }, heliNote: "ระวังภูมิประเทศเขาหินปูนสูงชันรอบอ่าวพังงาและกระบี่", navaids: [] },
  { icao: "VTSM", iata: "USM", name: "Samui Intl", nameTh: "ท่าอากาศยานสมุย", lat: 9.5478, lon: 100.0622, elev: 65, type: "Intl Private", runways: ["17/35"], atc: { ATIS: "128.6", GND: "121.9", TWR: "118.9", APP: "129.6" }, heliNote: "เส้นทาง VFR เชื่อมต่อแผ่นดินใหญ่ผ่านจุด SMU VOR/DME", navaids: [{ id: "SMU", type: "DVOR/DME", freq: "117.60", ch: "CH123X" }, { id: "SM", type: "NDB", freq: "316 kHz", ch: "NDB" }] },
  { icao: "VTSB", iata: "URT", name: "Surat Thani Intl", nameTh: "ท่าอากาศยานสุราษฎร์ธานี", lat: 9.1344, lon: 99.1425, elev: 20, type: "Intl Civil/Mil", runways: ["04/22"], atc: { ATIS: "125.95", GND: "121.9", TWR: "122.7", APP: "123.35" }, heliNote: "ฐานบินร่วม กองบิน 7 และพาณิชย์", navaids: [{ id: "STN", type: "DVOR/DME", freq: "110.60", ch: "CH43X" }] },
  { icao: "VTSS", iata: "HDY", name: "Hat Yai Intl", nameTh: "ท่าอากาศยานหาดใหญ่", lat: 6.9365, lon: 100.3937, elev: 90, type: "Intl Civil/Mil", runways: ["08/26"], atc: { ATIS: "128.8", GND: "121.9", TWR: "118.1", APP: "126.7" }, heliNote: "ตรวจสอบสถานะ TACAN HTY ก่อนใช้งาน", navaids: [{ id: "HTY", type: "VOR/DME", freq: "115.30", ch: "CH100X" }] },
  { icao: "VTUD", iata: "UTH", name: "Udon Thani Intl", nameTh: "ท่าอากาศยานอุดรธานี", lat: 17.3869, lon: 102.7757, elev: 579, type: "Intl Civil/Mil", runways: ["12/30"], atc: { ATIS: "127.6", GND: "121.9", TWR: "122.5", APP: "126.2" }, heliNote: "ฐานบินร่วมทหารอากาศ (กองบิน 23) และพาณิชย์", navaids: [] },
  { icao: "VTPH", iata: "HHQ", name: "Hua Hin Airport", nameTh: "ท่าอากาศยานหัวหิน", lat: 12.6282, lon: 99.9528, elev: 62, type: "Domestic / VFR", runways: ["16/34 (6,890 ft)"], atc: { ATIS: "126.8", GND: "121.9", TWR: "122.7", APP: "126.2" }, heliNote: "ติดต่อ Hua Hin APP ที่ระยะ ~35 NM; VFR Exit RWY 34 ผ่านเขาวัง", navaids: [{ id: "HHN", type: "DVOR/DME", freq: "113.30", ch: "CH80X" }] },
  { icao: "VTBO", iata: "TDX", name: "Trat Airport", nameTh: "ท่าอากาศยานตราด", lat: 12.2811, lon: 102.3244, elev: 100, type: "Domestic", runways: ["05/23"], atc: { TWR: "122.9", APP: "120.25" }, heliNote: "เส้นทางบิน VFR เกาะช้าง/เกาะกูด", navaids: [] },
  { icao: "VTUK", iata: "KKC", name: "Khon Kaen Airport", nameTh: "ท่าอากาศยานขอนแก่น", lat: 16.4644, lon: 102.7866, elev: 670, type: "Domestic", runways: ["03/21"], atc: { ATIS: "126.85", GND: "121.9", TWR: "122.25", APP: "123.4" }, heliNote: "ศูนย์กลางการบินภาคอีสาน", navaids: [{ id: "KKN", type: "VOR/DME", freq: "114.90", ch: "CH96X" }] },
  { icao: "VTUU", iata: "UBP", name: "Ubon Ratchathani Airport", nameTh: "ท่าอากาศยานอุบลราชธานี", lat: 15.2471, lon: 104.8704, elev: 406, type: "Domestic Civil/Mil", runways: ["05/23"], atc: { GND: "121.9", TWR: "119.9", APP: "123.5" }, heliNote: "ฐานบินร่วม กองบิน 21", navaids: [{ id: "UBL", type: "DVOR/DME", freq: "112.70", ch: "CH74X" }, { id: "UB", type: "NDB", freq: "373 kHz", ch: "NDB" }] },
  { icao: "VTUO", iata: "BFV", name: "Buriram Airport", nameTh: "ท่าอากาศยานบุรีรัมย์", lat: 15.2279, lon: 103.2486, elev: 590, type: "Domestic", runways: ["04/22"], atc: { ATIS: "127.05", TWR: "118.05", APP: "125.55" }, heliNote: "สนามบินภูมิภาคอีสานใต้", navaids: [] },
  { icao: "VTUQ", iata: "NAK", name: "Nakhon Ratchasima Airport", nameTh: "ท่าอากาศยานนครราชสีมา", lat: 14.9537, lon: 102.3115, elev: 764, type: "Domestic", runways: ["06/24"], atc: { ATIS: "126.6", TWR: "119.8", APP: "123.6" }, heliNote: "ประสานงานเขตห้วงอากาศทหาร กองบิน 1", navaids: [] },
  { icao: "VTUV", iata: "ROI", name: "Roi Et Airport", nameTh: "ท่าอากาศยานร้อยเอ็ด", lat: 16.1094, lon: 103.7825, elev: 460, type: "Domestic", runways: ["18/36"], atc: { ATIS: "128.275", TWR: "119.75", APP: "125.4" }, heliNote: "สนามบินภูมิภาค", navaids: [] },
  { icao: "VTUI", iata: "SNO", name: "Sakon Nakhon Airport", nameTh: "ท่าอากาศยานสกลนคร", lat: 17.1967, lon: 104.1165, elev: 529, type: "Domestic", runways: ["05/23"], atc: { TWR: "119.65", APP: "123.35" }, heliNote: "สนามบินภูมิภาค", navaids: [] },
  { icao: "VTUW", iata: "KOP", name: "Nakhon Phanom Airport", nameTh: "ท่าอากาศยานนครพนม", lat: 17.3866, lon: 104.6605, elev: 587, type: "Domestic", runways: ["15/33"], atc: { GND: "121.9", TWR: "122.5", APP: "123.35" }, heliNote: "แนวชายแดนแม่น้ำโขง", navaids: [] },
  { icao: "VTUL", iata: "LOE", name: "Loei Airport", nameTh: "ท่าอากาศยานเลย", lat: 17.4457, lon: 101.7265, elev: 860, type: "Domestic", runways: ["01/19"], atc: { ATIS: "126.25", TWR: "118.35", APP: "122.55" }, heliNote: "ภูมิประเทศภูเขาล้อมรอบ", navaids: [] },
  { icao: "VTPB", iata: "PHY", name: "Phetchabun Airport", nameTh: "ท่าอากาศยานเพชรบูรณ์", lat: 16.6759, lon: 101.1906, elev: 450, type: "Domestic", runways: ["18/36"], atc: { TWR: "122.3", APP: "126.7" }, heliNote: "หุบเขาเพชรบูรณ์ ระวังเมฆต่ำและภูเขาซ้าย-ขวา", navaids: [] },
  { icao: "VTPP", iata: "PHS", name: "Phitsanulok Airport", nameTh: "ท่าอากาศยานพิษณุโลก", lat: 16.7717, lon: 100.2816, elev: 154, type: "Domestic Civil/Mil", runways: ["14/32"], atc: { ATIS: "127.4", GND: "121.9", TWR: "118.9", APP: "120.7" }, heliNote: "ฐานบินร่วม กองบิน 46", navaids: [{ id: "PSL", type: "DVOR/DME", freq: "114.10", ch: "CH88X" }, { id: "PL", type: "NDB", freq: "263 kHz", ch: "NDB" }] },
  { icao: "VTPO", iata: "THS", name: "Sukhothai Airport", nameTh: "ท่าอากาศยานสุโขทัย", lat: 17.2325, lon: 99.8205, elev: 180, type: "Domestic Private", runways: ["18/36"], atc: { TWR: "122.9", APP: "120.7" }, heliNote: "สนามบินบางกอกแอร์เวย์ส", navaids: [] },
  { icao: "VTPT", iata: "TKT", name: "Tak Airport", nameTh: "ท่าอากาศยานตาก", lat: 16.8982, lon: 99.2538, elev: 486, type: "Domestic", runways: ["09/27"], atc: { TWR: "118.8", APP: "120.7" }, heliNote: "จุดพัก/เติมน้ำมันภาคเหนือตอนล่าง", navaids: [] },
  { icao: "VTPM", iata: "MAQ", name: "Mae Sot Airport", nameTh: "ท่าอากาศยานแม่สอด", lat: 16.7025, lon: 98.5456, elev: 690, type: "Domestic", runways: ["09/27"], atc: { TWR: "118.35", APP: "120.65" }, heliNote: "เส้นทางข้ามแนวเทือกเขาถนนธงชัย", navaids: [] },
  { icao: "VTCL", iata: "LPT", name: "Lampang Airport", nameTh: "ท่าอากาศยานลำปาง", lat: 18.2776, lon: 99.5056, elev: 809, type: "Domestic", runways: ["18/36"], atc: { TWR: "122.3", APP: "119.3" }, heliNote: "แอ่งกะทะลำปาง ระวังหมอกควันช่วงแล้ง", navaids: [] },
  { icao: "VTCP", iata: "PRH", name: "Phrae Airport", nameTh: "ท่าอากาศยานแพร่", lat: 18.1317, lon: 100.1624, elev: 538, type: "Domestic", runways: ["01/19"], atc: { TWR: "118.6", APP: "120.1" }, heliNote: "สนามบินภูมิภาคภาคเหนือ", navaids: [] },
  { icao: "VTCN", iata: "NNT", name: "Nan Nakhon Airport", nameTh: "ท่าอากาศยานน่านนคร", lat: 18.8027, lon: 100.7848, elev: 686, type: "Domestic", runways: ["02/20"], atc: { TWR: "118.55", APP: "120.25" }, heliNote: "หุบเขาน่าน", navaids: [] },
  { icao: "VTCH", iata: "HGN", name: "Mae Hong Son Airport", nameTh: "ท่าอากาศยานแม่ฮ่องสอน", lat: 19.3005, lon: 97.9752, elev: 929, type: "Domestic", runways: ["11/29"], atc: { TWR: "122.3", APP: "126.2" }, heliNote: "ภูเขาสูงชันล้อมรอบ ตรวจสอบทัศนวิสัยก่อนเข้าหุบเขา", navaids: [] },
  { icao: "VTCI", iata: "PYY", name: "Pai Airport", nameTh: "ท่าอากาศยานปาย", lat: 19.3704, lon: 98.4359, elev: 1700, type: "Domestic", runways: ["12/30"], atc: { INFO: "NIL (Uncontrolled)" }, heliNote: "สนามบินบนพื้นที่สูง 1,700 ft MSL", navaids: [] },
  { icao: "VTCS", iata: "-", name: "Mae Sariang Airport", nameTh: "สนามบินแม่สะเรียง", lat: 18.1779, lon: 97.9305, elev: 750, type: "Domestic / STOL", runways: ["01/19"], atc: { INFO: "Uncontrolled (Non-AIP)" }, heliNote: "สนามบินขึ้น-ลงระยะสั้น", navaids: [] },
  { icao: "VTSE", iata: "CJM", name: "Chumphon Airport", nameTh: "ท่าอากาศยานชุมพร", lat: 10.7145, lon: 99.3589, elev: 19, type: "Domestic", runways: ["06/24"], atc: { ATIS: "128.45", TWR: "122.15", APP: "122.6" }, heliNote: "ประตูสู่ภาคใต้ฝั่งอ่าวไทย", navaids: [] },
  { icao: "VTSR", iata: "UNN", name: "Ranong Airport", nameTh: "ท่าอากาศยานระนอง", lat: 9.7738, lon: 98.5873, elev: 55, type: "Domestic", runways: ["02/20"], atc: { ATIS: "126.475", TWR: "122.25", APP: "125.1" }, heliNote: "ระวังฝนตกชุกและลมมรสุมฝั่งอันดามัน", navaids: [] },
  { icao: "VTSF", iata: "NST", name: "Nakhon Si Thammarat Airport", nameTh: "ท่าอากาศยานนครศรีธรรมราช", lat: 8.5399, lon: 99.9403, elev: 15, type: "Domestic", runways: ["01/19"], atc: { ATIS: "123.4", GND: "121.9", TWR: "122.55", APP: "119.75" }, heliNote: "ฐานสนับสนุนการบินอ่าวไทยตอนล่าง", navaids: [] },
  { icao: "VTST", iata: "TST", name: "Trang Airport", nameTh: "ท่าอากาศยานตรัง", lat: 7.5113, lon: 99.6153, elev: 50, type: "Domestic", runways: ["08/26"], atc: { ATIS: "134.5", TWR: "118.4", APP: "125.3" }, heliNote: "สนามบินภูมิภาคฝั่งอันดามัน", navaids: [] },
  { icao: "VTSC", iata: "NAW", name: "Narathiwat Airport", nameTh: "ท่าอากาศยานนราธิวาส", lat: 6.5231, lon: 101.7487, elev: 18, type: "Domestic", runways: ["02/20"], atc: { GND: "121.9", TWR: "122.7", APP: "125.55" }, heliNote: "ชายฝั่งอ่าวไทยตอนล่าง", navaids: [] },
  { icao: "VTSK", iata: "PAN", name: "Pattani Airport", nameTh: "สนามบินปัตตานี", lat: 6.7850, lon: 101.1476, elev: 10, type: "Domestic / Mil", runways: ["06/24"], atc: { INFO: "Pattani Info (Non-AIP)" }, heliNote: "ปฏิบัติการบินด้านความมั่นคงและภูมิภาค", navaids: [] },
  { icao: "VTSY", iata: "BTZ", name: "Betong Airport", nameTh: "ท่าอากาศยานเบตง", lat: 5.7865, lon: 101.1473, elev: 750, type: "Domestic", runways: ["11/29"], atc: { ATIS: "128.5", GND: "122.15", TWR: "124.15", APP: "125.55" }, heliNote: "หุบเขาเบตง ระวังหมอกเช้า", navaids: [] },
  { icao: "VTBK", iata: "KDT", name: "Kamphaeng Saen Airport", nameTh: "สนามบินกำแพงแสน", lat: 14.0973, lon: 99.9214, elev: 33, type: "RTAF Training", runways: ["03/21"], atc: { GND: "121.75", TWR: "237.5", APP: "127.75" }, heliNote: "เขตฝึกบินโรงเรียนการบิน ทอ.; ระวังภูมิประเทศภูเขา RDL 270-319", navaids: [{ id: "KPS", type: "DVOR/DME", freq: "114.50", ch: "CH92X" }] },
  { icao: "VTBL", iata: "KKM", name: "Khok Kathiam AFB", nameTh: "สนามบินโคกกระเทียม (ลพบุรี)", lat: 14.8747, lon: 100.6631, elev: 98, type: "RTAF / Army Helipad", runways: ["05/23"], atc: { GND: "121.75", TWR: "122.6" }, heliNote: "ศูนย์การบินทหารบก / ฐานบินหลักเฮลิคอปเตอร์", navaids: [] },
  { icao: "VTPI", iata: "TKH", name: "Takhli AFB", nameTh: "ฐานบินตาคลี", lat: 15.2773, lon: 100.2959, elev: 108, type: "RTAF", runways: ["18/36"], atc: { ATIS: "253.0", GND: "121.75", TWR: "133.25", DEP: "134.1", ARR: "124.0" }, heliNote: "ฐานบินทหารอากาศ กองบิน 4 (PPR)", navaids: [] },
  { icao: "VTUN", iata: "-", name: "Korat RTAFB", nameTh: "ฐานบินโคราช (กองบิน 1)", lat: 14.9310, lon: 102.0762, elev: 728, type: "RTAF", runways: ["06/24"], atc: { ATIS: "134.8", GND: "121.75", TWR: "122.2", DEP: "134.1", ARR: "129.75" }, heliNote: "ฐานบินทหารอากาศ กองบิน 1", navaids: [] },
  { icao: "VTBP", iata: "-", name: "Prachuap Khiri Khan AFB", nameTh: "สนามบินประจวบคีรีขันธ์ (กองบิน 5)", lat: 11.7884, lon: 99.8046, elev: 20, type: "RTAF", runways: ["08/26", "18/36"], atc: { TWR: "135.9" }, heliNote: "เขตฝึกบินทหารอากาศ กองบิน 5", navaids: [] },
  { icao: "VTBT", iata: "-", name: "Bang Phra Airport", nameTh: "สนามบินบางพระ (ศรีราชา)", lat: 13.2333, lon: 100.9579, elev: 90, type: "GA / Flying Club", runways: ["05/23"], atc: { TWR: "Bang Phra Traffic" }, heliNote: "Thai Flying Club — สนามบินฝึกบิน GA", navaids: [] },
  { icao: "VTPR", iata: "-", name: "Photharam Airport", nameTh: "สนามบินโพธาราม (ราชบุรี)", lat: 13.6702, lon: 99.7339, elev: 88, type: "GA / Airpark", runways: ["03/21"], atc: { TWR: "Photharam Traffic" }, heliNote: "สนามบินการบินทั่วไปและฝึกบิน", navaids: [] },
  { icao: "VTPN", iata: "-", name: "Nakhon Sawan Airport", nameTh: "สนามบินนครสวรรค์", lat: 15.6720, lon: 100.1355, elev: 110, type: "GA / Gov", runways: ["03/21"], atc: { TWR: "Nakhon Sawan Info" }, heliNote: "ศูนย์ปฏิบัติการฝนหลวงและการบินเกษตร", navaids: [] },
  { icao: "VTPY", iata: "-", name: "Bhumibol Dam Airport", nameTh: "สนามบินเขื่อนภูมิพล", lat: 17.2336, lon: 99.0569, elev: 500, type: "EGAT / Utility", runways: ["15/33"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินการไฟฟ้าฝ่ายผลิตฯ", navaids: [] },
  { icao: "VTCM", iata: "-", name: "Ban Thi (Lanna) Airfield", nameTh: "สนามบินบ้านธิ (ล้านนา)", lat: 18.6765, lon: 99.1027, elev: 1050, type: "GA / Flying Club", runways: ["16/34"], atc: { TWR: "Lanna Traffic" }, heliNote: "สนามบิน GA ใกล้เชียงใหม่", navaids: [] },
  { icao: "VTCY", iata: "-", name: "Nok Airfield", nameTh: "สนามบินนก (บ้านธิ)", lat: 18.6767, lon: 99.1115, elev: 1050, type: "GA / Flying Club", runways: ["16/34"], atc: { TWR: "Nok Traffic" }, heliNote: "ชมรมการบินนก", navaids: [] },
  { icao: "VTCO", iata: "-", name: "Lamphun Airport", nameTh: "สนามบินลำพูน (เครือสหพัฒน์)", lat: 18.5473, lon: 99.0122, elev: 980, type: "Private / GA", runways: ["18/36"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินส่วนบุคคล", navaids: [] },
  { icao: "VTCR", iata: "-", name: "Old Chiang Rai Airport", nameTh: "สนามบินเชียงรายเก่า", lat: 19.8834, lon: 99.8266, elev: 1300, type: "RTAF / GA", runways: ["01/19"], atc: { TWR: "Uncontrolled" }, heliNote: "ฐานบินเก่าในตัวเมืองเชียงราย", navaids: [] },
  { icao: "VTCB", iata: "-", name: "Chiang Kham Airport", nameTh: "สนามบินเชียงคำ (พะเยา)", lat: 19.4998, lon: 100.2842, elev: 1250, type: "RTA", runways: ["04/22"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินกองทัพบก", navaids: [] },
  { icao: "VTPU", iata: "UTR", name: "Uttaradit Airport", nameTh: "สนามบินอุตรดิตถ์", lat: 17.6736, lon: 100.2347, elev: 260, type: "Closed / Helipad", runways: ["05/23"], atc: { TWR: "Closed" }, heliNote: "ปิดใช้งานทางวิ่งหลัก (ใช้สังเกตการณ์ VFR)", navaids: [] },
  { icao: "VTBE", iata: "-", name: "Pak Phreaw Airport", nameTh: "สนามบินปากเพรียว (สระบุรี)", lat: 14.5134, lon: 100.9180, elev: 65, type: "RTA", runways: ["06/24"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินทหารบก สระบุรี", navaids: [] },
  { icao: "VTBI", iata: "-", name: "Prachin Buri Airport", nameTh: "สนามบินปราจีนบุรี", lat: 14.0778, lon: 101.3799, elev: 45, type: "RTA", runways: ["05/23"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินทหารบก ปราจีนบุรี", navaids: [] },
  { icao: "VTZ3", iata: "-", name: "Kabinburi Airport", nameTh: "สนามบินกบินทร์บุรี", lat: 14.0199, lon: 101.7023, elev: 75, type: "Private / GA", runways: ["05/23"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินเครือสหพัฒน์ กบินทร์บุรี", navaids: [] },
  { icao: "VTBW", iata: "-", name: "Watthana Nakhon Airport", nameTh: "สนามบินวัฒนานคร (สระแก้ว)", lat: 13.7688, lon: 102.3155, elev: 200, type: "RTAF", runways: ["05/23"], atc: { TWR: "Uncontrolled" }, heliNote: "ฐานบินทหารอากาศ วัฒนานคร", navaids: [] },
  { icao: "VTBC", iata: "-", name: "Chanthaburi Airstrip", nameTh: "สนามบินท่าใหม่ (จันทบุรี)", lat: 12.6303, lon: 102.0260, elev: 35, type: "RTN", runways: ["04/22"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินกองทัพเรือ ท่าใหม่", navaids: [] },
  { icao: "VTBV", iata: "-", name: "Koh Takian Airport", nameTh: "สนามบินเกาะตะเคียน (ตราด)", lat: 12.2542, lon: 102.5185, elev: 30, type: "RTAF", runways: ["05/23"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินทหารอากาศ ตราด", navaids: [] },
  { icao: "VTUJ", iata: "PXR", name: "Surin Airport", nameTh: "สนามบินสุรินทร์ภักดี", lat: 14.8683, lon: 103.4983, elev: 480, type: "RTA / DOA", runways: ["02/20"], atc: { TWR: "Surin Info" }, heliNote: "สนามบินสุรินทร์ภักดี", navaids: [] },
  { icao: "VTUR", iata: "-", name: "Rob Muang Airport", nameTh: "สนามบินรอบเมือง (ร้อยเอ็ด)", lat: 16.0704, lon: 103.6459, elev: 450, type: "RTA", runways: ["17/35"], atc: { TWR: "Uncontrolled" }, heliNote: "สนามบินทหารบก ร้อยเอ็ด", navaids: [] },
  { icao: "VTSN", iata: "-", name: "Cha-ian Airport", nameTh: "สนามบินชะเอียน (นครศรีฯ)", lat: 8.4694, lon: 99.9558, elev: 20, type: "RTA", runways: ["01/19"], atc: { TWR: "Cha-ian TWR" }, heliNote: "กองทัพภาคที่ 4 สนามบินชะเอียน", navaids: [] },
  { icao: "VTSH", iata: "SGZ", name: "Songkhla Airport", nameTh: "สนามบินสงขลา", lat: 7.1865, lon: 100.6081, elev: 12, type: "RTN", runways: ["13/31"], atc: { TWR: "Songkhla TWR" }, heliNote: "ฐานทัพเรือสงขลา (ปฏิบัติการเฮลิคอปเตอร์นอกชายฝั่ง)", navaids: [] },
  { icao: "VTSW", iata: "-", name: "Phuket Airpark", nameTh: "ภูเก็ตแอร์พาร์ค", lat: 8.0197, lon: 98.4015, elev: 40, type: "GA / Airpark", runways: ["13/31"], atc: { TWR: "Airpark Traffic" }, heliNote: "สนามบิน GA ภูเก็ต (ป่าคลอก)", navaids: [] }
];

// [id, name, freq, ch, hours, lat, lon, elev, icao]
// ILS / localizer data — compiled from CAAT eAIP AD 2.19 extracts and approach charts (various AIRAC cycles)
// plus community references where noted. Frequencies MUST be verified against the current AIRAC before use.
// freq null = ILS published but frequency not confirmed — check the AIP chart.
const ILS = {
  VTBS: [{ rwy: "01R", id: "ISES", freq: "110.10" }, { rwy: "19L", id: "ISEN", freq: "110.50", ch: "CH42X" }, { rwy: "01L", id: "ISWS", freq: "109.10" }],
  VTBD: [{ rwy: "21R", id: "IBKK", freq: "109.30", cat: "CAT II" }, { rwy: "03L", id: "IBKD", freq: "109.70" }, { rwy: "21L", id: "IDMG", freq: "110.30" }],
  VTBU: [{ rwy: "18", id: "IBUT", freq: "111.90", note: "AIP 2025 (ฉบับเก่า 111.10)" }],
  VTCC: [{ rwy: "36", id: "ICMA", freq: "109.90" }],
  VTCT: [{ rwy: "03", id: null, freq: null }],
  VTSP: [{ rwy: "27", id: "IPKT", freq: "109.90", ch: "CH36X" }],
  VTSB: [{ rwy: "22", id: "ISTN", freq: "109.50", ch: "CH32X" }],
  VTSS: [{ rwy: "26", id: "IHTY", freq: "109.90" }],
  VTSC: [{ rwy: "02", id: "INTW", freq: "110.10", ch: "CH38X", note: "GP/DME 334.4" }],
  VTSG: [{ rwy: "32", id: "IKBI", freq: null }],
  VTUD: [{ rwy: "30", id: "IUDN", freq: "110.10" }],
  VTUU: [{ rwy: "23", id: "IUBL", freq: null }],
  VTPP: [{ rwy: "32", id: "IPSL", freq: null }]
};
AIRPORTS.forEach(a => { a.ils = ILS[a.icao] || []; });
const ilsStr = l => `ILS ${l.rwy}${l.id ? " " + l.id : ""} ${l.freq || "(ดูความถี่ใน AIP)"}${l.cat ? " " + l.cat : ""}`;
function navaidRows(ap, cls = "text-[12px]") {
  const rows = ap.navaids.map(n => `<div class="flex justify-between gap-2 ${cls} mono"><span class="text-sky-300">${esc(n.id)} ${esc(n.type)}</span><span>${esc(n.freq)} ${esc(n.ch)}</span></div>`);
  ap.ils.forEach(l => rows.push(`<div class="flex justify-between gap-2 ${cls} mono"><span class="text-fuchsia-300">ILS RWY ${esc(l.rwy)}${l.id ? " • " + esc(l.id) : ""}${l.cat ? " • " + l.cat : ""}</span><span class="${l.freq ? "" : "text-slate-500"}">${l.freq ? esc(l.freq) + " MHz" : "ดูใน AIP"}${l.ch ? " " + l.ch : ""}${l.note ? ` <span class="text-slate-500">${esc(l.note)}</span>` : ""}</span></div>`));
  return rows.length ? `<div class="space-y-0.5">${rows.join("")}</div>${ap.ils.length ? `<div class="text-[10px] text-slate-500">ข้อมูล ILS ตรวจกับ AIP/AIRAC ปัจจุบันก่อนใช้</div>` : ""}` : "";
}

// Full names for ATS frequency abbreviations (shown instead of bare codes such as SMC / CDC)
const ATC_NAMES = {
  ATIS: ["ATIS", "ข่าวสารสนามบินอัตโนมัติ"], CDC: ["Clearance Delivery", "ขออนุญาตเส้นทางบิน"], DEL: ["Clearance Delivery", "ขออนุญาตเส้นทางบิน"],
  SMC: ["Ground (Surface Movement Control)", "ควบคุมการเคลื่อนที่ภาคพื้น"], GND: ["Ground", "ควบคุมภาคพื้น"], TWR: ["Tower", "หอบังคับการบิน"],
  APP: ["Approach", "ควบคุมการบินเขตประชิดสนามบิน"], ARR: ["Arrival", "ควบคุมขาเข้า"], DEP: ["Departure", "ควบคุมขาออก"],
  DAR: ["Arrival Radar", "ควบคุมขาเข้า (เรดาร์)"], INFO: ["Information", "ให้ข่าวสารการบิน"], AFIS: ["Flight Information (AFIS)", "บริการข่าวสารการบินสนามบิน"]
};
// ---- Aerodrome frequencies: AIP AD 2.18 (data/ad-freq.json, scripts/fetch-adfreq.mjs, refreshed daily from the
// CAAT eAIP) replace the hand-entered `atc` of an airport when the AIP lists any; airports the AIP lists as NIL or
// does not include keep theirs, marked as not confirmed by the AIP (atcSrcLine).
const ADF = { d: null };
const AIP_SVC = { TWR: "TWR", APP: "APP", GND: "GND", SMC: "SMC", ATIS: "ATIS", DEL: "DEL", CLD: "DEL", CDC: "CDC", ARR: "ARR", DEP: "DEP", AFIS: "AFIS", "G/A/G": "INFO", FIS: "INFO", INFO: "INFO" };
function aipAtc(rows, calls = {}) {   // → { key: "freqs • hours" }; fills calls[key] = AIP call sign
  const out = {}, notes = {};   // footnotes ("2) Clearance delivery for helicopters …") apply to the whole table
  const starEm = rows.some(r => /\*\s*Emergency/i.test(r.rmk || ""));   // "*" marks the emergency frequencies
  rows.forEach(r => String(r.rmk || "").replace(/(\d\))\s*([^*]*?)(?=\s*(?:\d\)|\*)|$)/g, (_, k, t) => { if (t.trim()) notes[k] ??= t.trim(); }));
  rows.forEach(r => {
    if (/^AFS$/i.test(r.svc)) return;   // HF point-to-point (aeronautical fixed service), not air-ground
    const emerg = f => f.f === "121.5" || f.f === "243.0" || (f.note === "*" ? starEm : /emergency/i.test(notes[f.note] || ""));
    let fs = r.freqs.filter(f => f.band === "VHF" && !emerg(f)); if (!fs.length) fs = r.freqs.filter(f => f.band === "UHF" && !emerg(f));
    if (!fs.length) return;
    const seen = new Set(), val = fs.filter(f => !seen.has(f.f) && seen.add(f.f)).map(f => f.f + (f.note && notes[f.note] && !/^(primary|secondary)/i.test(notes[f.note]) ? ` (${notes[f.note]})` : "")).join(" / ");
    const hrs = String(r.hrs || "").replace(/\s*\d\)/g, "").trim(), h = !hrs || /^H24$/i.test(hrs) ? "" : /^HJ$/i.test(hrs) ? " • HJ (กลางวัน)" : ` • ${hrs}${/\d/.test(hrs) ? " UTC" : ""}`;
    let k = AIP_SVC[String(r.svc).toUpperCase()] || r.call || r.svc; if (out[k]) k = r.call || `${k} 2`;
    out[k] = val + h; if (r.call) calls[k] = r.call;
  });
  return out;
}
function applyAdFreq(d) {
  if (!d || !d.ad) return; ADF.d = d;
  AIRPORTS.forEach(a => { a.atc0 ??= a.atc; const r = d.ad[a.icao], calls = {}, m = r && r.length ? aipAtc(r, calls) : null;
    if (m && Object.keys(m).length) { a.atc = m; a.atcCall = calls; a.atcSrc = "aip"; } else { a.atc = a.atc0; a.atcCall = null; a.atcSrc = r ? "nil" : "none"; } });
}
const atcSrcLine = (ap, fs) => { const d = ADF.d; if (!d) return "";
  const t = ap.atcSrc === "aip" ? `ที่มา: AIP AD 2.18 • AIRAC ${esc(d.airac)}` : ap.atcSrc === "nil" ? "AIP AD 2.18 ไม่ระบุความถี่ (NIL) — ค่านี้ยังไม่ยืนยันจาก AIP" : "ไม่อยู่ใน AIP AD 2 — ค่านี้ยังไม่ยืนยัน ตรวจกับผู้ดูแลสนามก่อนบิน";
  return `<div class="${fs} ${ap.atcSrc === "aip" ? "text-slate-500" : "text-amber-300/80"} px-0.5">${t}</div>`; };
fetch("./data/ad-freq.json").then(r => r.ok ? r.json() : null).then(d => { applyAdFreq(d); try { renderAirportsList(); renderBrief(); } catch (_) {} }).catch(() => {});
const atcName = k => (ATC_NAMES[k] || [k, ""])[0];
const atcTh = k => (ATC_NAMES[k] || ["", ""])[1];
const atcVal = v => esc(v).replace(/\bATZ\b/g, "ATZ (เขตจราจรสนามบิน)").replace(/\bCTR\b/g, "CTR (เขตควบคุม)");

const VOR_STATIONS = [
  ["BKK","BANGKOK","117.7","CH124X","H24",13.893611,100.596111,100,"VTBD"],
  ["SVB","SUVARNABHUMI","111.4","CH51X","H24",13.659028,100.731444,5,"VTBS"],
  ["BET","BETONG","113.1","CH78X","H24",5.785556,101.144167,800,"VTSY"],
  ["BRM","BURI RAM","117.2","CH119X","H24",15.239564,103.258775,600,"VTUO"],
  ["CMA","CHIANG MAI","116.9","CH116X","H24",18.766111,98.961111,1100,"VTCC"],
  ["CTR","CHIANG RAI","116.5","CH112X","H24",19.948889,99.883056,1300,"VTCT"],
  ["CMP","CHUM PHAE","112.9","CH76X","H24",16.635278,101.988889,900,"En-route"],
  ["CPN","CHUMPHON","110.0","CH37X","H24",10.711111,99.365556,18,"VTSE"],
  ["HTY","HAT YAI","115.3","CH100X","H24",6.934167,100.388056,100,"VTSS"],
  ["HHN","HUA HIN","113.3","CH80X","H24",12.634444,99.951111,100,"VTPH"],
  ["KPS","KAMPHAENG SAEN","114.5","CH92X","2300-1100",14.165556,99.954167,33,"VTBK"],
  ["KKN","KHON KAEN","114.9","CH96X","H24",16.470758,102.787797,700,"VTUK"],
  ["KRT","KHORAT","113.7","CH84X","H24",14.917222,102.139722,700,"VTUN"],
  ["KBI","KRABI","111.0","CH47X","H24",8.1075,98.9775,100,"VTSG"],
  ["LPN","LAMPANG","114.7","CH94X","H24",18.276667,99.502222,800,"VTCL"],
  ["LOY","LOEI","115.9","CH106X","H24",17.446944,101.723056,900,"VTUL"],
  ["MHS","MAE HONG SON","115.5","CH102X","H24",19.319722,97.912222,1800,"VTCH"],
  ["MST","MAE SOT","116.7","CH114X","H24",16.697778,98.541667,700,"VTPM"],
  ["NKP","NAKHON PHANOM","111.6","CH53X","H24",17.388333,104.638333,600,"VTUW"],
  ["NKR","NAKHON RATCHASIMA","110.2","CH39X","H24",14.946572,102.311208,765,"VTUQ"],
  ["NKS","NAKHON SI THAMMARAT","117.4","CH121X","H24",8.541667,99.946944,13,"VTSF"],
  ["NAN","NAN","115.7","CH104X","H24",18.809167,100.7825,700,"VTCN"],
  ["NTW","NARATHIWAT","116.3","CH110X","H24",6.527222,101.745278,100,"VTSC"],
  ["PCB","PHETCHABUN","115.4","CH101X","H24",16.676111,101.196667,500,"VTPB"],
  ["PSL","PHITSANULOK","114.1","CH88X","H24",16.770278,100.291389,200,"VTPP"],
  ["PAE","PHRAE","111.8","CH55X","H24",18.134167,100.166389,600,"VTCP"],
  ["PUT","PHUKET","116.9","CH116X","H24",8.113889,98.306944,100,"VTSP"],
  ["RAN","RANONG","113.4","CH81X","H24",9.778056,98.583611,100,"VTSR"],
  ["RYN","RAYONG","112.5","CH72X","H24",12.778611,101.676389,30,"En-route"],
  ["ROT","ROI-ET","111.2","CH49X","H24",16.116944,103.772222,500,"VTUV"],
  ["SKN","SAKON NAKHON","114.2","CH89X","H24",17.214167,104.136667,600,"VTUI"],
  ["SKL","SONGKHLA","113.5","CH82X","H24",7.188792,100.604197,12,"VTSH"],
  ["SMU","SAMUI","117.6","CH123X","H24",9.546944,100.061667,65,"VTSM"],
  ["STN","SURAT THANI","110.6","CH43X","H24",9.129444,99.134722,20,"VTSB"],
  ["TRN","TRANG","116.6","CH113X","H24",7.508889,99.626111,100,"VTST"],
  ["UBL","UBON","112.7","CH74X","H24",15.245278,104.865833,400,"VTUU"],
  ["UDN","UDON","114.3","CH90X","H24",17.384722,102.775,600,"VTUD"],
  ["BUT","U-TAPAO","110.8","CH45X","H24",12.666667,101.000556,59,"VTBU"]
].map(v => ({ id:v[0], name:v[1], type:"DVOR/DME", freq:v[2]+" MHz", ch:v[3], hours:v[4], lat:v[5], lon:v[6], elev:v[7], icao:v[8] }));

// [id, airport, heli, alt, name, lat, lon, note]
const VFR_REPORTING_POINTS = [
  ["HIN-KONG","VTBD (HELI)",1,1500,"HIN KONG",14.4083,100.8778,"R-030 / 35.2D BKK — Hin Kong Interchange, Phahonyothin Rd."],
  ["AYUTTHAYA","VTBD (HELI)",1,1500,"AYUTTHAYA",14.3522,100.5814,"R-359 / 27.5D BKK — Preedee-Thamrong Bridge, Pasak River"],
  ["SANAP-TUEP","VTBD (HELI)",1,1500,"SANAP TUEP",14.2883,100.8097,"R-028 / 27.0D BKK — PTT Innovation Institute, Wang Noi"],
  ["LAT-BUA-LUANG","VTBD (HELI)",1,1500,"LAT BUA LUANG",14.1689,100.2800,"R-312 / 24.5D BKK — Singha Beverage, Ladbualuang"],
  ["PRATUNAM-PHRA-IN","VTBD (HELI)",1,1000,"PRATUNAM PHRA IN",14.2014,100.6425,"R-005 / 16.8D BKK — Bang Pa-in Interchange"],
  ["BUENG-BA","VTBD (HELI)",1,1000,"BUENG BA",14.1308,100.8181,"R-042 / 19.3D BKK — Stadium near Wat Bueng Ba"],
  ["BANG-LUK-SUA","VTBD (HELI)",1,1500,"BANG LUK SUA",14.0528,101.0678,"R-070 / 29.0D BKK — East Helicopter VFR RP"],
  ["BANG-LEN","VTBD (HELI)",1,1500,"BANG LEN",14.0283,100.2733,"R-293 / 20.3D BKK — Scan Inter Solar Power Plant"],
  ["PATHUMTHANI","VTBD (HELI)",1,1000,"PATHUMTHANI",14.0322,100.5486,"R-341 / 8.7D BKK — Pathumthani Bridge"],
  ["LAM-LUK-KA","VTBD (HELI)",1,1000,"LAM LUK KA",13.9339,100.7086,"R-075 / 7.5D BKK — E Outer Ring x Lamlukka Rd."],
  ["BANG-NAM-PRIAO","VTBD (HELI)",1,1500,"BANG NAM PRIAO",13.8514,101.0494,"R-095 / 26.6D BKK — Bang Nam Priao Intersection"],
  ["DON-FAEK","VTBD (HELI)",1,1500,"DON FAEK",13.8511,100.2244,"R-263 / 21.7D BKK — Motorway Bridge, Tha Chin River"],
  ["10-NM-WEST","VTBD (HELI)",1,0,"10 NM WEST",13.9786,100.4383,"R-298 / 10.5D BKK — Pra-u-dom Canal"],
  ["BANG-KHU-WAT","VTBD (HELI)",1,0,"BANG KHU WAT",13.9742,100.5067,"Hwy 345 / Bang Khu Wat Interchange"],
  ["5-NM-WEST","VTBD (HELI)",1,0,"5 NM WEST",13.9708,100.5483,"R-331 / 5.5D BKK — Bangkradee"],
  ["3-NM-WEST","VTBD (HELI)",1,0,"3 NM WEST",13.9322,100.5492,"R-317 / 3.1D BKK — Supreme HQ"],
  ["3-NM-EAST","VTBD (HELI)",1,0,"3 NM EAST",13.8858,100.6494,"R-095 / 3.1D BKK — Chalong Rat Toll Plaza"],
  ["KOH-KRET","VTBD (HELI)",1,0,"KOH KRET",13.9247,100.4981,"R-289 / 6.0D BKK — Koh Kret"],
  ["MUEANG-THONG","VTBD (HELI)",1,0,"MUEANG THONG",13.9125,100.5483,"Muang Thong Thani"],
  ["TPAD","VTBD (HELI)",1,0,"TPAD",13.8597,100.6375,"R-131 / 3.1D BKK — Police Aviation Division"],
  ["11TH-INFANTRY","VTBD (HELI)",1,0,"11th INFANTRY",13.8567,100.5972,"R-179 / 2.2D BKK — 11th Infantry Regt, Bangkhen"],
  ["MINBURI","VTBD (HELI)",1,0,"MINBURI",13.8197,100.6764,"R-133 / 6.4D BKK — E Outer Ring x Ram Inthra"],
  ["BANG-YAI","VTBD (HELI)",1,0,"BANG YAI",13.8822,100.4156,"R-266 / 10.6D BKK — Kanchanapisek x Rattanathibet"],
  ["RAMA-V-BRIDGE","VTBD (HELI)",1,0,"RAMA V BRIDGE",13.8325,100.4950,"Rama V Bridge, Chao Phraya River"],
  ["CAVPAD","VTBD (HELI)",1,0,"CAVPAD",13.7714,100.5561,"R-201 / 7.6D BKK — Cavalry Helipad Sanampao"],
  ["HUAI-KHWANG","VTBD (HELI)",1,0,"HUAI KHWANG",13.7636,100.5881,"Huai Khwang Corridor"],
  ["KHLONG-CHAN","VTBD (HELI)",1,0,"KHLONG CHAN",13.7547,100.6206,"R-170 / 8.4D BKK — Rajamangala Stadium"],
  ["BANGKHAE","VTBD (HELI)",1,0,"BANGKHAE",13.7525,100.3431,"R-240 / 16.9D BKK — The Mall Bangkae"],
  ["BHUMIBOL-BRIDGE","VTBD (HELI)",1,1500,"BHUMIBOL BRIDGE",13.6639,100.5378,"Bhumibol Bridge, Chao Phraya River"],
  ["EKACHAI","VTBD (HELI)",1,1500,"EKACHAI",13.6269,100.3439,"R-223 / 21.7D BKK — Ekachai Golf Club"],
  ["PAKNAM","VTBD (HELI)",1,1000,"PAKNAM",13.5983,100.5989,"R-179 / 17.6D BKK — Samuthprakarn Learning Park"],
  ["SAMUT-SAKHON","VTBD (HELI)",1,1500,"SAMUT SAKHON",13.5500,100.2833,"R-221 / 27.5D BKK — Tha Chin River Delta"],
  ["BANGPU","VTBD (HELI)",1,1000,"BANGPU",13.5122,100.6622,"R-170 / 23.1D BKK — Sukta Bridge"],
  ["BANG-PAKONG","VTBD (HELI)",1,1500,"BANG PAKONG",13.4870,101.0022,"R-136 / 33.9D BKK — Devahastin Bridge"],
  ["KOH-SICHANG","VTBD (HELI)",1,1500,"KOH SICHANG",13.1508,100.8180,"23.6 NM SE BANGPU / 23.0 NM SSW BANG PAKONG"],
  ["TANGO-MIKE","VTSP (Phuket)",0,0,"TANGO MIKE (TM)",8.3917,98.2667,"R-352 / 17 NM PUT — Thai Muang (North Entry)"],
  ["KILO-KILO","VTSP (Phuket)",0,0,"KILO KILO (KK)",8.2667,98.3167,"R-360 / 9 NM PUT — Ban Khok Kloi (North Entry)"],
  ["PAPA-NOVEMBER","VTSP (Phuket)",0,0,"PAPA NOVEMBER (PN)",8.4417,98.5250,"R-033 / 24 NM PUT — Phang Nga (NE Entry)"],
  ["YANKEE-NOVEMBER","VTSP (Phuket)",0,0,"YANKEE NOVEMBER (YN)",8.1167,98.6167,"R-089 / 18 NM PUT — Ko Yao Noi (East Entry)"],
  ["ROMEO-CHARLIE","VTSP (Phuket)",0,0,"ROMEO CHARLIE (RC)",7.6000,98.3667,"R-174 / 31 NM PUT — Ko Racha Yai (South Entry)"],
  ["PAPA-KILO","VTSP (Phuket)",0,0,"PAPA KILO (PK)",7.8833,98.3917,"R-160 / 15 NM PUT — Phuket City (South Entry)"],
  ["VTCC-MAE-RIM","VTCC (Chiang Mai)",1,0,"MAE RIM",18.9158,98.942,"R-354 / 9.0D CMA — Helicopter Route (VMC)"],
  ["VTCC-MAE-JO","VTCC (Chiang Mai)",1,0,"MAE JO",18.8929,99.0106,"R-021 / 8.1D CMA — Helicopter Route (VMC)"],
  ["VTCC-PA-LAN","VTCC (Chiang Mai)",1,0,"PA LAN",18.8747,99.0516,"R-039 / 8.3D CMA — Helicopter Route (VMC)"],
  ["VTCC-SAN-NA-MENG","VTCC (Chiang Mai)",1,0,"SAN NA MENG",18.8293,99.0516,"R-055 / 6.4D CMA — Helicopter Route (VMC)"],
  ["VTCC-SAN-KLANG","VTCC (Chiang Mai)",1,0,"SAN KLANG",18.7698,99.0516,"R-068 / 5.2D CMA — Helicopter Route (VMC)"],
  ["VTCC-BO-SANG","VTCC (Chiang Mai)",1,0,"BO SANG",18.764,99.0814,"R-092 / 6.8D CMA — Helicopter Route (VMC)"],
  ["VTCC-TOT","VTCC (Chiang Mai)",1,0,"TOT",18.6943,99.0516,"R-131 / 6.7D CMA — Helicopter Route (VMC)"],
  ["VTCC-DOI-TI","VTCC (Chiang Mai)",1,0,"DOI TI",18.55,99.0516,"R-159 / 13.9D CMA — Helicopter Route (VMC)"],
  ["VTCC-TON-TONG","VTCC (Chiang Mai)",1,0,"TON TONG",18.5391,98.9777,"R-185 / 13.5D CMA — Helicopter Route (VMC)"],
  ["VTCC-THA-WANG-PRAO","VTCC (Chiang Mai)",1,0,"THA WANG PRAO",18.5307,98.8631,"R-203 / 15.1D CMA — Helicopter Route (VMC)"],
  ["VTCC-NAM-PRAE","VTCC (Chiang Mai)",1,0,"NAM PRAE",18.6892,98.8736,"R-228 / 6.8D CMA — Helicopter Route (VMC)"],
  ["VTCC-ROYAL-FLORA","VTCC (Chiang Mai)",1,0,"ROYAL FLORA",18.7471,98.9254,"R-242 / 2.3D CMA — Helicopter Route (VMC)"],
  ["VTPH-KHAO-WANG","VTPH (Hua Hin)",1,0,"Khao Wang",13.1053,99.9295,"R-358 / 28.3D HHN — On request"],
  ["VTPH-N-POINT","VTPH (Hua Hin)",1,0,"N POINT",12.8771,99.9181,"R-353 / 14.7D HHN — Compulsory (Helicopter)"],
  ["VTPH-K-POINT","VTPH (Hua Hin)",1,0,"K POINT",12.7099,99.8978,"R-326 / 5.5D HHN — Compulsory (Helicopter)"],
  ["VTPH-X-POINT","VTPH (Hua Hin)",1,0,"X POINT",12.5763,99.8678,"R-235 / 6.0D HHN — Compulsory (Helicopter)"],
  ["VTPH-P-POINT","VTPH (Hua Hin)",1,0,"P POINT",12.3936,99.883,"R-196 / 15.0D HHN — Compulsory (Helicopter)"],
  ["VTPH-SAM-ROI-YOT","VTPH (Hua Hin)",1,0,"Sam Roi Yot",12.2155,99.8798,"R-190 / 25.5D HHN — Compulsory (Helicopter)"],
  ["VTUN-PHOL-SONG-KRAM","VTUN (Khorat)",1,0,"PHOL SONG KRAM",15.3392,102.3007,"R-021 / 27D KRT — Railway Station"],
  ["VTUN-NONG-PRUE","VTUN (Khorat)",1,0,"NONG PRUE",15.0777,102.6296,"R-072 / 30D KRT — Pond"],
  ["VTUN-DON-WAI","VTUN (Khorat)",1,0,"DON WAI",15.1162,102.2962,"R-038 / 15D KRT — Pond"],
  ["VTUN-JOR-HOR","VTUN (Khorat)",1,0,"JOR HOR",15.0338,102.138,"R-360 / 7D KRT — Bridge"],
  ["VTUN-SURANAREE","VTUN (Khorat)",1,0,"SURANAREE RTA CAMP",14.9591,102.0652,"R-301 / 5D KRT — Intersection"],
  ["VTUN-LAM-SAM-LAI","VTUN (Khorat)",1,0,"LAM SAM LAI",14.6634,101.8664,"R-227 / 22D KRT — Pond"],
  ["VTUN-KUT-CHIK","VTUN (Khorat)",1,0,"KUT CHIK",14.9049,101.8815,"R-268 / 15D KRT — Railway Station"],
  ["VTUN-LAM-TAK-KONG","VTUN (Khorat)",1,0,"LAM TAK KONG",14.8195,101.4927,"R-262 / 38D KRT — Railway Station"],
  ["VTUN-SI-KHIU","VTUN (Khorat)",1,0,"SI KHIU",14.8655,101.6948,"R-264 / 26D KRT — Bridge"],
  ["VTUN-MIKE-6","VTUN (Khorat)",1,0,"MIKE 6",14.9923,101.9667,"R-295 / 11D KRT — Bridge"],
  ["VTPP-NI-POINT","VTPP (Phitsanulok)",0,0,"NI POINT",17.2672,100.2367,"R-355 / 30.0D PSL — Compulsory"],
  ["VTPP-BT-POINT","VTPP (Phitsanulok)",0,0,"BT POINT",17.1898,99.995,"R-327 / 30.4D PSL — Compulsory"],
  ["VTPP-BS-POINT","VTPP (Phitsanulok)",0,0,"BS POINT",17.0596,99.8893,"R-308 / 28.9D PSL — Compulsory"],
  ["VTPP-WB-POINT","VTPP (Phitsanulok)",0,0,"WB POINT",16.9962,100.3079,"R-005 / 13.6D PSL — Compulsory"],
  ["VTPP-KK-POINT","VTPP (Phitsanulok)",0,0,"KK POINT",16.9277,99.9534,"R-297 / 21.6D PSL — Compulsory"],
  ["VTPP-PM-POINT","VTPP (Phitsanulok)",0,0,"PM POINT",16.7879,100.1605,"R-279 / 7.6D PSL — Compulsory"],
  ["VTPP-WT-POINT","VTPP (Phitsanulok)",0,0,"WT POINT",16.8285,100.4281,"R-067 / 8.6D PSL — Compulsory"],
  ["VTPP-BP-POINT","VTPP (Phitsanulok)",0,0,"BP POINT",16.7112,100.5806,"R-103 / 17.0D PSL — Compulsory"],
  ["VTPP-NP-POINT","VTPP (Phitsanulok)",0,0,"NP POINT",16.5768,100.6405,"R-121 / 23.2D PSL — Compulsory"],
  ["VTPP-SN-POINT","VTPP (Phitsanulok)",0,0,"SN POINT",16.5075,100.2076,"R-198 / 16.5D PSL — Compulsory"],
  ["VTPP-WK-POINT","VTPP (Phitsanulok)",0,0,"WK POINT",16.274,100.3004,"R-180 / 29.8D PSL — Compulsory"],
  ["VTUK-Q-POINT","VTUK (Khon Kaen)",0,0,"Q POINT",16.7722,102.6205,"R-333 / 20.5D KKN — On request"],
  ["VTUK-T-POINT","VTUK (Khon Kaen)",0,0,"T POINT",16.7236,102.8017,"R-004 / 15.2D KKN — Compulsory"],
  ["VTUK-A-POINT","VTUK (Khon Kaen)",0,0,"A POINT",16.7047,103.2485,"R-063 / 30.0D KKN — On request"],
  ["VTUK-R-POINT","VTUK (Khon Kaen)",0,0,"R POINT",16.6343,103.0724,"R-060 / 19.1D KKN — On request"],
  ["VTUK-S-POINT","VTUK (Khon Kaen)",0,0,"S POINT",16.565,102.9517,"R-060 / 11.0D KKN — Compulsory"],
  ["VTUK-B-POINT","VTUK (Khon Kaen)",0,0,"B POINT",16.5319,103.0654,"R-078 / 16.4D KKN — On request"],
  ["VTUK-U-POINT","VTUK (Khon Kaen)",0,0,"U POINT",16.4679,102.9545,"R-092 / 9.6D KKN — Compulsory"],
  ["VTUK-E-POINT","VTUK (Khon Kaen)",0,0,"E POINT",16.591,102.5614,"R-300 / 14.9D KKN — Compulsory"],
  ["VTUK-F-POINT","VTUK (Khon Kaen)",0,0,"F POINT",16.6709,102.3177,"R-295 / 29.6D KKN — On request"],
  ["VTUK-H-POINT","VTUK (Khon Kaen)",0,0,"H POINT",16.4883,102.4339,"R-274 / 20.4D KKN — On request"],
  ["VTUK-G-POINT","VTUK (Khon Kaen)",0,0,"G POINT",16.462,102.2912,"R-270 / 28.6D KKN — On request"],
  ["VTUD-TANGO","VTUD (Udon Thani)",0,0,"TANGO",17.66,102.7933,"R-360 / 17 NM UD — Bantin (N/NE Entry)"],
  ["VTUD-NOVEMBER","VTUD (Udon Thani)",0,0,"NOVEMBER",17.3583,103.1017,"R-095 / 17 NM UD — Nonghan (E/SE Entry)"],
  ["VTUD-ROMEO","VTUD (Udon Thani)",0,0,"ROMEO",17.1583,102.9667,"R-145 / 16 NM UD — Ban Dongrueng (S/SW Entry)"],
  ["VTUD-HOTEL","VTUD (Udon Thani)",0,0,"HOTEL",17.4167,102.6083,"R-280 / 12 NM UD — Huai Luang Reservoir (W Entry)"]
].map(p => ({ id:p[0], airport:p[1], heli:!!p[2], alt:p[3]||null, name:p[4], lat:p[5], lon:p[6], note:p[7] }));

// Source: AEROTHAI NOTAM LIST SERIES J (1 NOV 2026)
// [id, icao, category, severity, title, body, valid]
const AEROTHAI_NOTAMS = [
  ["J6612/26","VTBB","PJE","critical","กระโดดร่ม (PJE) ศรีราชา ชลบุรี — รัศมี 3 NM (GND - 9,000 FT AMSL)","PJE WILL TAKE PLACE RADIUS 3NM CENTRE 130825N1010248E (SI RACHA DISTRICT CHON BURI PROVINCE). DAILY 0000-1100 UTC. LOWER: GND / UPPER: 9000FT AMSL.","2609100000 - 2612081100"],
  ["J6613/26","VTBB","PJE","critical","กระโดดร่ม (PJE) ศรีราชา ชลบุรี — รัศมี 3 NM (GND - FL130)","PJE WILL TAKE PLACE RADIUS 3NM CENTRE 130825N1010248E (SI RACHA DISTRICT CHON BURI PROVINCE). DAILY 0200-0300 0400-0500 0600-0700 0800-0900 UTC. LOWER: GND / UPPER: FL130.","2609100200 - 2612080900"],
  ["J6939/26","VTBB","PJE","critical","กระโดดร่ม (PJE) เมือง/แกลง ระยอง — รัศมี 3 NM (GND - FL130)","PJE WILL TAKE PLACE RADIUS 3NM CENTRE 124028.20N1013250.30E (MUEANG AND KLAENG DISTRICT RAYONG PROVINCE). DAILY 0000-1130 UTC. LOWER: GND / UPPER: FL130.","2610010000 - 2612311130"],
  ["J6983/26","VTBB","RESTRICTED","critical","พื้นที่หวงห้าม VT R3 เปิดใช้งาน (GND - 6,000 FT AMSL)","VT R3 ACT CENTRE 134600N1003100E RADIUS 2NM (BANGKOK INNER AREA). LOWER: GND / UPPER: 6000FT AMSL.","2609300315 - 2612311659"],
  ["J6984/26","VTBB","UAV/DRONE","caution","อากาศยานไร้คนขับ (UAV) จันทบุรี — รัศมี 5 NM (GND - 3,000 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 5NM CENTRE 123800N1020300E (MAKHAM, THA MAI AND MUEANG DISTRICT CHANTHABURI PROVINCE). DAILY 0000-1400 UTC.","2610150000 - 2611051400"],
  ["J6986/26","VTBB","UAV/DRONE","info","UAV เส้นทางอีสานใต้ (3 NM ข้างแนวเส้น) — FL200-FL250","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 3NM EITHER SIDE OF A LINE: 143000.00N1022800.00E-143107.26N1051100.12E (SI SAKET, UBON, BURIRAM, SURIN, NAKHON RATCHASIMA). DAILY 0100-1100 UTC.","2610160100 - 2612311100"],
  ["J6987/26","VTBB","UAV/DRONE","info","UAV เส้นทางภาคกลาง-อีสาน (3 NM ข้างแนวเส้น) — FL150-FL200","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 3NM EITHER SIDE OF A LINE: 151638.34N1001745.12E-145407.02N1004920.52E-143000.00N1022800.00E (CHAINAT-NAKHON RATCHASIMA). DAILY 0100-1100 UTC.","2610160100 - 2612311100"],
  ["J6996/26","VTBB","UAV/DRONE","caution","UAV เมืองสุรินทร์ — รัศมี 5 NM (GND - 3,500 FT AMSL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 5NM CENTRE 145240.44N1032953.88E (MUEANG DISTRICT SURIN PROVINCE). LOWER: GND / UPPER: 3500FT AMSL.","2610012200 - 2612311659"],
  ["J6997/26","VTBB","UAV/DRONE","caution","UAV พื้นที่อีสานใต้ (8,000 FT AMSL - FL170)","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 144705.00N1033019.00E-143541.00N1051246.00E-142141.00N1051246.00E-142153.00N1050903.00E-141439.00N1050717.00E-141441.00N1050246.00E-142457.00N1050016.00E-142722.00N1044434.00E-142253.00N1042843.00E-142504.00N1041624.00E-142144.00N1035707.00E-142742.00N1034146.00E-141921.00N1030558.00E-142521.00N1030558.00E-144705.00N1033019.00E.","2610012200 - 2612311659"],
  ["J7036/26","VTBB","UAV/DRONE","critical","UAV บางละมุง ชลบุรี (24-28 พ.ย.) — GND - 1,000 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 125552.54N1005243.18E-125519.72N1005355.41E-125426.50N1005354.33E-125405.26N1005149.14E-125451.50N1005104.59E-125549.59N1005143.84E-125552.54N1005243.18E (BANG LAMUNG CHON BURI). DAILY 0000-1000 UTC.","2611240000 - 2611281000"],
  ["J7038/26","VTBB","UAV/DRONE","caution","UAV บางละมุง ชลบุรี — GND - 1,000 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 130014.25N1005535.95E-130000.25N1005555.65E-125705.72N1005431.20E-125706.39N1005255.49E-125823.15N1005255.87E-125849.50N1005442.27E-130014.25N1005535.95E (BANG LAMUNG CHON BURI).","2610290000 - 2611031000"],
  ["J7137/26","VTBB","UAV/DRONE","critical","UAV เมืองระยอง (23-27 พ.ย.) — รัศมี 3.10 NM (SFC - 800 FT AMSL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 3.10NM CENTRE 123603.35N1012703.51E (MUEANG DISTRICT RAYONG PROVINCE). DAILY 0000-1100 UTC.","2611230000 - 2611271100"],
  ["J7139/26","VTBB","UAV/DRONE","caution","UAV แกลง ระยอง — รัศมี 3 NM (SFC - 800 FT AMSL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 3NM CENTRE 123910.2N1014049.0E (KLAENG DISTRICT RAYONG PROVINCE). DAILY 0000-1100 UTC.","2611090000 - 2611131100"],
  ["J7148/26","VTBB","UAV/DRONE","caution","UAV บางละมุง ชลบุรี — GND - 1,000 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 125712.89N1005256.72E-125712.42N1005403.43E-125712.20N1005433.11E-125521.80N1005400.67E-125522.40N1005236.32E-125546.46N1005236.52E-125712.89N1005256.72E.","2611100000 - 2611131000"],
  ["J7158/26","VTBB","UAV/DRONE","caution","UAV ธนบุรี/พระนคร กทม. — รัศมี 0.2 NM (GND - 1,000 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 0.2NM CENTRE 134427.82N1002936.03E (THON BURI, PHRA NAKHON AND BANGKOK YAI). DAILY 1100-1659 UTC.","2611121100 - 2611131659"],
  ["J7167/26","VTBB","OPS/EVENT","caution","พาราไกลดิ้ง เพชรบูรณ์-เลย — GND - 6,000 FT AGL","PARAGLIDING WILL TAKE PLACE WI AREA 170849.69N1010447.63E-170305.45N1012740.32E-164015.97N1012353.46E-164846.20N1010448.59E-170849.69N1010447.63E (PHETCHABUN AND LOEI). DAILY 0300-0900 UTC.","2610220300 - 2612150900"],
  ["J7191/26","VTBB","UAV/DRONE","info","UAV อ.เถิน ลำปาง — GND - 700 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 174113.09N0990917.60E-174052.70N0990939.94E-174040.70N0990917.38E-174053.55N0990903.89E-174113.09N0990917.60E (THOEN LAMPANG).","2611010100 - 2611011100"],
  ["J7192/26","VTBB","UAV/DRONE","info","UAV บางละมุง ชลบุรี — GND - 700 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 125648.99N1005414.12E-125648.59N1005453.44E-125601.29N1005453.20E-125601.30N1005413.45E-125648.99N1005414.12E.","2611020200 - 2611041100"],
  ["J7210/26","VTBB","UAV/DRONE","info","UAV สัตหีบ/บางละมุง ชลบุรี — GND - 700 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 125106.09N1005447.69E-125105.72N1005538.99E-125000.95N1005538.61E-125001.32N1005447.19E-125106.09N1005447.69E.","2611050200 - 2611071100"],
  ["J7216/26","VTBB","UAV/DRONE","info","UAV บางซื่อ กทม. (16 พ.ย.) — GND - 400 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 134937.70N1003131.44E-134934.80N1003133.81E-134933.69N1003132.69E-134936.79N1003130.40E-134937.70N1003131.44E (BANG SUE BANGKOK).","2611160200 - 2611161000"],
  ["J7217/26","VTBB","UAV/DRONE","caution","UAV บางซื่อ กทม. (27 พ.ย.) — GND - 400 FT AGL","UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 134937.70N1003131.44E-134934.80N1003133.81E-134933.69N1003132.69E-134936.79N1003130.40E-134937.70N1003131.44E (BANG SUE BANGKOK).","2611270200 - 2611271000"],
  ["J7219/26","VTBB","OPS/EVENT","critical","จุดพลุ เนินมะปราง พิษณุโลก (24 พ.ย.) — รัศมี 3 NM","FIREWORKS DISPLAY WILL TAKE PLACE RADIUS 3NM CENTRE 163403.88N1003811.39E (NOEN MAPRANG DISTRICT PHITSANULOK PROVINCE). LOWER: GND / UPPER: 2000FT AGL.","2611241130 - 2611241230"],
  ["J7223/26","VTBB","RESTRICTED","critical","พื้นที่หวงห้ามชั่วคราว แม่สะเรียง — รัศมี 10 NM (GND - UNL)","TEMPO RESTRICTED AREA ACT RADIUS 10NM CENTRE 182802N0972620E (MAE SARIANG DISTRICT MAE HONG SON PROVINCE, EXCLUDING YANGON FIR). LOWER: GND / UPPER: UNL.","2610260722 - 2611281100"],
  ["J7237/26","VTBB","MIL/FIRING","critical","ยิงปืนใหญ่/ฝึกยิงอาวุธ อ่าวไทย (SFC - FL400)","GUN FRNG WILL TAKE PLACE WI AREA 122603N1013710E-115500N1014000E-115500N1011830E-121832N1011054E-122543N1012021E-122603N1013710E (GULF OF THAILAND). DAILY 0100-1000 UTC.","2611020100 - 2611201000"],
  ["J7240/26","VTBB","MIL/FIRING","caution","ฝึกบินทางทหาร ลพบุรี-สระบุรี — รัศมี 5 NM (GND - 1,500 FT AMSL)","MIL AIR EXER WILL TAKE PLACE RADIUS 5NM CENTRE 144931N1004737E (LOP BURI AND SARABURI PROVINCE).","2611030100 - 2611030900"],
  ["J7241/26","VTBB","OPS/EVENT","info","บินถ่ายภาพทางอากาศ ภาคเหนือ — 6,000-7,500 FT","AERIAL PHOTO WILL TAKE PLACE WI AREA 175000N0991000E-175000N0995000E-171000N0995000E-171000N0991000E-175000N0991000E. DAILY 0000-1000 UTC.","2611020000 - 2611151000"],
  ["J7242/26","VTBB","OPS/EVENT","info","บินถ่ายภาพทางอากาศ กำแพงเพชร/พิษณุโลก/สุโขทัย — 6,000-7,500 FT","AERIAL PHOTO WILL TAKE PLACE WI AREA 172000N0994000E-172000N1002000E-164000N1002000E-164000N0994000E-172000N0994000E. DAILY 0000-1000 UTC.","2611020000 - 2611151000"],
  ["J7252/26","VTBB","OPS/EVENT","info","บินถ่ายภาพทางอากาศ สระบุรี-นครนายก — 5,000-7,000 FT AMSL","AERIAL PHOTO WILL TAKE PLACE WI AREA 142217.10N1005731.72E-142215.06N1011655.94E-140902.84N1011709.05E-140916.97N1005733.01E-142217.10N1005731.72E.","2611020000 - 2611060500"],
  ["J7262/26","VTBB","OPS/EVENT","caution","ปล่อยโคมลอย กู่แก้ว อุดรธานี — GND - 6,000 FT AGL","SKY LANTERNS (KHOM LOY) WILL BE RELEASED AT 171356.50N1031017.10E (KU KAEO DISTRICT UDON THANI PROVINCE). RADIUS 3NM.","2611031100 - 2611031500"],
  ["J7263/26","VTBB","RESTRICTED","caution","พื้นที่หวงห้ามชั่วคราว สิรินธร อุบลฯ — รัศมี 1 NM","TEMPO RESTRICTED AREA ACT RADIUS 1NM CENTRE 151223N1052541E (SIRINDHORN DISTRICT UBON RATCHATHANI PROVINCE).","2611011250 - 2611020100"],
  ["J7264/26","VTBB","RESTRICTED","caution","พื้นที่หวงห้ามชั่วคราว วารินชำราบ อุบลฯ — รัศมี 1 NM","TEMPO RESTRICTED AREA ACT RADIUS 1NM CENTRE 150653N1045406E (WARIN CHAMRAP DISTRICT UBON RATCHATHANI PROVINCE).","2611020200 - 2611020500"],
  ["J7266/26","VTBB","UAV/DRONE","info","UAV เขาสมิง ตราด — รัศมี 0.082 NM (GND - 33 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 0.082NM CENTRE 121949.69N1022306.67E (KHAO SAMING TRAT). DAILY 2300-0110 0255-0545 0730-0915 UTC.","2610312300 - 2611300915"],
  ["J7276/26","VTBB","OPS/EVENT","info","จุดพลุ เมืองระนอง — รัศมี 0.011 NM (GND - 246 FT AGL)","FIREWORKS DISPLAY WILL TAKE PLACE RADIUS 0.011NM CENTRE 095129.90N0983819.00E (MUEANG DISTRICT RANONG PROVINCE).","2611011200 - 2611011230"],
  ["J7278/26","VTBB","OPS/EVENT","caution","ปล่อยโคมลอย ศรีสมเด็จ ร้อยเอ็ด — GND - 16,000 FT AGL","SKY LANTERNS (KHOM LOY) WILL BE RELEASED AT 155926.0N1033152.3E (SI SOMDET DISTRICT ROI ET PROVINCE). RADIUS 3NM.","2611011600 - 2611011629"],
  ["J6980/26","VTBD","RESTRICTED","critical","พื้นที่หวงห้ามชั่วคราว ดอนเมือง — รัศมี 0.5 NM (GND - 3,000 FT AGL)","TEMPO RESTRICTED AREA ACT RADIUS 0.5NM CENTRE 135526.22N1003713.11E. APPROVAL SHALL BE MADE BEFORE ENTERING, EXCEPT DEP/ARR VTBD.","2609300210 - 2612311659"],
  ["J7186/26","VTBL","MIL/FIRING","caution","ยิงอาวุธ โคกกระเทียม ลพบุรี — GND - 3,000 FT AGL","GUN FRNG WILL TAKE PLACE WI AREA 145847.60N1004453.50E-145537.20N1004525.90E-145506.20N1004204.90E-145847.60N1004453.50E.","2611020200 - 2611020900"],
  ["J7207/26","VTBL","PJE","critical","กระโดดร่ม (PJE) โคกกระเทียม ลพบุรี — GND - FL130","PJE WILL TAKE PLACE WI AREA 145158N1004050E-145155N1004714E-144544N1004711E-144550N1004047E-145158N1004050E. DAILY 0100-1000 UTC.","2610300100 - 2611061000"],
  ["J7144/26","VTBO","UAV/DRONE","info","UAV ตราด (VTBO) — รัศมี 0.112 NM (GND - 50 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 0.112NM CENTRE 122000.05N1022303.34E.","2610192300 - 2611190915"],
  ["J7227/26","VTBO","UAV/DRONE","caution","UAV ตราด (26 ต.ค. - 26 พ.ย.) — รัศมี 0.128 NM (GND - 296 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 0.128NM CENTRE 121740.23N1022101.96E.","2610262300 - 2611260915"],
  ["J7250/26","VTBO","OPS/EVENT","caution","บินตรวจสอบ PAPI ตราด — รัศมี 6 NM (GND - 2,000 FT AMSL)","PAPI FLTCK WILL TAKE PLACE RADIUS 6NM CENTRE 121633N1021914E. RMK: DEP/ARR ACFT WILL BE DLA DURING THIS PERIOD.","2611040730 - 2611051000"],
  ["J7261/26","VTBW","UAV/DRONE","critical","UAV วัฒนานคร สระแก้ว (ถึง 30 พ.ย.) — รัศมี 15 NM (GND - 10,000 FT AMSL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 15NM CENTRE 134607.52N1021855.97E (EXCLUDING PHNOM PENH FIR).","2610300638 - 2611301100"],
  ["J6200/26","VTCC","RESTRICTED","critical","พื้นที่หวงห้ามชั่วคราว เชียงใหม่ — รัศมี 0.5 NM (GND - 3,000 FT AGL)","TEMPO RESTRICTED AREA ACT RADIUS 0.5NM CENTRE 184626N0985806E (EXCLUDING LDG AND TKOF RWY 18/36).","2608170406 - 2611171659"],
  ["J7190/26","VTCC","UAV/DRONE","caution","UAV เชียงใหม่ (ถึง 24 ธ.ค.) — รัศมี 0.3 NM (GND - 150 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 0.3NM CENTRE 184723.63N0985817.34E. DAILY 0300-0800 UTC.","2610240300 - 2612240800"],
  ["J7196/26","VTCC","UAV/DRONE","info","UAV เชียงใหม่ — รัศมี 1 NM (GND - 148 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 1NM CENTRE 185101.88N0985735.72E. DAILY 2300-1100 UTC.","2610312300 - 2611041100"],
  ["J7260/26","VTSY","UAV/DRONE","caution","UAV เบตง ยะลา — รัศมี 1.10 NM (GND - 660 FT AGL)","UNMANNED AIRCRAFT WILL TAKE PLACE RADIUS 1.10NM CENTRE 054632.8N1011039.8E.","2610300410 - 2611060930"],
  ["J7234/26","VTUL","OPS/EVENT","caution","บินตรวจสอบ PAPI เลย — รัศมี 10 NM (GND - 4,000 FT AMSL)","PAPI FLTCK WILL TAKE PLACE RADIUS 10NM CENTRE 172620.88N1014319.43E. RMK: DEP/ARR ACFT WILL BE DLA DURING THIS PERIOD.","2611020600 - 2611030830"],
  // added from AEROTHAI NOTAM LIST SERIES J (still valid on 1 NOV 2026) via the in-app importer
  ["J7209/26", "VTBB", "UAV/DRONE", "caution", "UAV Thoen District Lampang Province — พื้นที่กำหนด (GND - 700 FT AGL)", "UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 174101.58N0990918.69E-174051.78N0990929.54E-174036.54N0990916.28E-174051.87N0990902.74E- 174101.58N0990918.69E (THOEN DISTRICT LAMPANG PROVINCE) LOWER: GND / UPPER: 700FT AGL.", "2611020100 - 2611021100"],
  ["J7215/26", "VTBB", "RESTRICTED", "critical", "พื้นที่ อันตราย VT D22 เปิดใช้งาน (GND - 6,000 FT AMSL)", "VT D22 ACT LOWER: GND / UPPER: 6000FT AMSL.", "2611030100 - 2611030900"],
  ["J7220/26", "VTBB", "OPS/EVENT", "caution", "ร่มร่อน (Paragliding) Phetchabun And Loei Province — พื้นที่กำหนด (GND - 6,000 FT AGL)", "PARAGLIDING WILL TAKE PLACE WI ARER 170849.69N1010447.63E- 170305.45N1012740.32E-164015.97N1012355.62E- 164846.20N1010448.06E- 170849.69N1010447.63E (PHETCHABUN AND LOEI PROVINCE) DAILY 0300-0900. LOWER: GND / UPPER: 6000FT AGL.", "2612160300 - 2703150900"],
  ["J7236/26", "VTBB", "UAV/DRONE", "caution", "UAV Thoen District Lampang Province — พื้นที่กำหนด (GND - 700 FT AGL)", "UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 174131.97N0990917.16E-174104.89N0990937.03E- 174038.53N0990947.74E-174021.86N0990921.28E- 174045.83N0990858.51E-174109.21N0990900.53E- 174131.97N0990917.16E (THOEN DISTRICT LAMPANG PROVINCE) DAILY 0100-1100. LOWER: GND / UPPER: 700FT AGL.", "2611030100 - 2611061100"],
  ["J7247/26", "VTBB", "UAV/DRONE", "caution", "UAV Thoen District Lampang Province — พื้นที่กำหนด (GND - 700 FT AGL)", "UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 174112.04N0990920.58E- 174111.11N0990933.23E-174051.85N0990958.26E-174034.66N0990935.29E- 174023.77N0990915.63E-174049.11N0990900.00E-174052.56N0990900.94E- 174112.04N0990920.58E (THOEN DISTRICT LAMPANG PROVINCE) DAILY 0800-1100. LOWER: GND / UPPER: 700FT AGL.", "2611070800 - 2611101100"],
  ["J7248/26", "VTBB", "UAV/DRONE", "caution", "UAV Thoen District Lampang Province — พื้นที่กำหนด (GND - 700 FT AGL)", "UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 174112.60N0990911.22E-174052.52N0990925.29E-174039.36N0990907.10E-174058.64N0990854.18E- 174112.60N0990911.22E (THOEN DISTRICT LAMPANG PROVINCE) LOWER: GND / UPPER: 700FT AGL.", "2611110100 - 2611111100"],
  ["J7253/26", "VTBB", "UAV/DRONE", "caution", "UAV Lom Kao District Phetchabun Province — พื้นที่กำหนด (GND - 700 FT AGL)", "UNMANNED AIRCRAFT WILL TAKE PLACE WI AREA 170230.98N1012044.38E-170229.57N1012047.10E-170213.48N1012055.32E-170208.34N1012039.67E- 170209.35N1012035.12E-170226.01N1012027.14E-170230.98N1012044.38E (LOM KAO DISTRICT PHETCHABUN PROVINCE) DAILY 0100-1100. LOWER: GND / UPPER: 700FT AGL.", "2611160100 - 2611171100"],
  ["J7258/26", "VTBB", "RESTRICTED", "critical", "พื้นที่ หวงห้าม VT R79 เปิดใช้งาน (GND - 6,000 FT AGL)", "VT R79 ACT LOWER: GND / UPPER: 6000FT AGL.", "2610302300 - 2611031100"]
].map(n => ({ id:n[0], series:"Series J", icao:n[1], category:n[2], severity:n[3], title:n[4], body:n[5], valid:n[6] }));

// Helicopter presets — APPROXIMATE starting values only; operators must use their RFM / W&B report.
const HELI_PRESETS = {
  custom:  { name:"กำหนดเอง (Custom)" },
  bell412: { name:"Bell 412EP", tas:125, burn:740, fob:2200, cap:2200, bew:7200, mtow:11900 },
  bell429: { name:"Bell 429",   tas:145, burn:480, fob:1470, cap:1470, bew:4500, mtow:7000 },
  aw139:   { name:"Leonardo AW139", tas:150, burn:1100, fob:3000, cap:3500, bew:9300, mtow:14110 },
  h135:    { name:"Airbus H135", tas:125, burn:440, fob:1200, cap:1240, bew:3300, mtow:6570 },
  h125:    { name:"Airbus H125 / AS350B3", tas:125, burn:375, fob:930, cap:950, bew:2800, mtow:4960 },
  bell206: { name:"Bell 206B3", tas:110, burn:180, fob:600, cap:610, bew:1750, mtow:3200 },
  r44:     { name:"Robinson R44 II (AVGAS)", tas:110, burn:90, fob:275, cap:280, bew:1500, mtow:2500 }
};

const CHECKLIST_ITEMS = [
  "ตรวจ NOTAM ล่าสุด (AEROTHAI/AIS) และ VFR Heli Corridor",
  "รับบรีฟอากาศ METAR/TAF/SIGMET (TMD / AEROTHAI)",
  "ยื่น Flight Plan / แจ้ง ATS ตามที่กำหนด",
  "ขอ PPR / อนุญาตลงจอด Helipad ปลายทาง",
  "คำนวณ Weight & Balance และ CG อยู่ในขีดจำกัด",
  "ตรวจ Performance HIGE/HOGE ที่ DA ปลายทาง",
  "เอกสารเครื่อง: C of A, C of R, Radio Licence, Tech Log",
  "เติมน้ำมัน + ตรวจ Fuel Sample (น้ำ/สิ่งปนเปื้อน)",
  "Walk-around / Pre-flight inspection ครบตาม RFM",
  "อุปกรณ์ฉุกเฉิน: ELT, ชูชีพ (บินเหนือน้ำ), First aid",
  "บรีฟผู้โดยสาร: เข็มขัด, ประตู, เขตใบพัดท้าย, ทางออก",
  "ตั้งค่า Altimeter QNH และความถี่วิทยุ",
  "ตรวจสิ่งกีดขวาง/สายไฟแรงสูงตามเส้นทางและบริเวณลงจอด"
];

// =========================================================================
// 2. HELPERS & STATE
// =========================================================================
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const fmt = n => Math.round(n).toLocaleString("en-US");
const pad3 = n => String(Math.round(((n % 360) + 360) % 360) || 360).padStart(3, "0");
// flight calculations: js/flight-calc.js (bundled in front of this file, tested by tests/flight-calc.test.mjs)
const { toRad, toDeg, distNM, brgT, xteNM, alongTrackNM, segDistNM, inRing, polyDistNM, legInRing, windTriangle, windComp, hhmm, sunTimes, parseCoords: parseUserCoords } = FlightCalc;
const isLg = () => window.innerWidth >= 1024;
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (_) { return d; } },
  set(k, v) {
    const t = JSON.stringify(v), put = () => { try { localStorage.setItem(k, t); return true; } catch (_) { return false; } };
    // storage full: a silent failure would bring the old value back at the next start — drop re-downloadable data and retry
    if (!put()) {
      let ok = false; for (const c of ["thv_iso", "thv11_notam_live"]) { if (c === k) continue; try { localStorage.removeItem(c); } catch (_) {} if ((ok = put())) break; }
      saveFailed(k, ok);
    }
    idbSet(k, v); if (typeof syncMark === "function") syncMark(k);
  }
};
// a save that did not fit: remembered (IndexedDB "thv_diag", shown in the account panel) and, when data was really not saved, told to the user
let failTold = false;
function saveFailed(k, recovered) {
  if (!recovered && !failTold) { failTold = true; setTimeout(() => toast("พื้นที่เก็บข้อมูลของแอปเต็ม — บันทึกลงเครื่องไม่ได้ กรุณาสำรองข้อมูล (.json) แล้วลบแผนที่ออฟไลน์ที่ไม่ใช้"), 0); }
  idbSet("thv_diag", { at: Date.now(), k, recovered });
}
function idbOpen() { return new Promise((res, rej) => { if (!window.indexedDB) return rej(); const r = indexedDB.open("ThaiHeliVfrDB", 1); r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("kv")) r.result.createObjectStore("kv"); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbSet(k, v) { try { const db = await idbOpen(); db.transaction("kv", "readwrite").objectStore("kv").put(v, k); } catch (_) {} }
async function idbGet(k) { try { const db = await idbOpen(); return await new Promise(res => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch (_) { return null; } }

const K = { set:"thv2_settings", route:"thv2_route", routes:"thai_heli_vfr_saved_routes_v1", wps:"thai_heli_vfr_saved_waypoints_v1", notams:"thv2_custom_notams", check:"thv2_checklist", pad:"thv2_pad", fly:"thv2_fly", layers:"thv3_layers", jset:"thv4_notam_set", jcheck:"thv5_notam_check", sar:"thv6_sar", posrep:"thv7_posrep", flights:"thv8_flights", curflt:"thv8_curflight", nser:"thv9_notam_series", nlive:"thv11_notam_live" };

const DEFAULT_S = { preset:"custom", tas:0, burn:0, alt:0, varW:0.5, wdir:0, wspd:0, etd:"", fob:0, cap:0, taxi:30, cont:10, res:20, extra:0, altn:"", bew:0, mtow:0, crew:380, pax:0, cargo:0, vismin:5, ceilmin:1000, coord:"DD", basemap:"sat" };
const S = Object.assign({}, DEFAULT_S, LS.get(K.set, {}));
(() => { const o = LS.get("thai_heli_vfr_settings_v1", null); if (o && !localStorage.getItem(K.set)) { S.tas = o.tas || 0; S.burn = o.burn || 0; S.alt = o.cruiseAlt || 0; S.fob = o.fuelOnBoard || 0; } })();

const state = {
  notamLive: LS.get("thv11_notam_live", null),
  route: LS.get(K.route, null) || LS.get("thai_heli_vfr_active_route_v1", []) || [],
  savedRoutes: LS.get(K.routes, []),
  cwps: LS.get(K.wps, []),
  customNotams: LS.get(K.notams, []),
  notamSet: LS.get(K.jset, null), notamSeries: LS.get(K.nser, null),
  notams: [],
  weather: {}, metar: {}, taf: {},
  profile: null,
  legs: [], totals: {},
  addWpMode: false,
  lastCursor: { lat: 13.7563, lon: 100.5018 },
  radar: { host:"", frames:[], index:0, playing:false, timer:null, opacity:0.6 },
  gps: null,
  fly: Object.assign({ on:false, min:false, target:1, takeoff:null, landed:null }, LS.get(K.fly, {}))
};
if (!Array.isArray(state.route)) state.route = [];
state.notams = []; state.notamsAll = [];
function notamExpired(n, now = new Date()) { const v = notamValidity(n); return !!(v && v.to < now); }
function notamUpcoming(n, now = new Date()) { const v = notamValidity(n); return !!(v && v.from > now); }
// NOTAM series: J (navigation warnings / areas) plus AEROTHAI series A, C, G, H — each can be shown or hidden
const NOTAM_SERIES = ["A", "C", "G", "H", "J"];
const notamSer = n => n && /^[A-Z]\d{4}\/\d{2}$/.test(n.id || "") ? n.id[0] : null;
const serOn = k => !S.ntmSer || S.ntmSer[k] !== false;
// aerodrome-type NOTAMs (series other than J) that carry no position of their own are grouped per airport
const notamAero = n => { const k = notamSer(n); return !!k && k !== "J" && n.series !== "LOCAL"; };
// live NOTAMs (members only, /notam/live): used while signed in and not older than LIVE_MAX_H
const LIVE_MAX_H = 72, LIVE_STALE_H = 3;
function liveSignedIn() { try { return !!SY.m.token; } catch (_) { return false; } }   // SY is declared further down
function liveNotams() { const l = state.notamLive; return l && Array.isArray(l.list) && liveSignedIn() && Date.now() - Date.parse(l.fetched) < LIVE_MAX_H * 36e5 ? l : null; }
function rebuildNotams() {
  const base = state.notamSet && Array.isArray(state.notamSet.list) ? state.notamSet.list : AEROTHAI_NOTAMS, now = new Date(), seen = new Set(), extra = [];
  const ss = state.notamSeries && state.notamSeries.series || {};
  NOTAM_SERIES.filter(k => k !== "J").forEach(k => { const v = ss[k]; if (v && Array.isArray(v.list)) { const cx = new Set(v.cancelled || []); v.list.forEach(n => { if (!cx.has(n.id)) extra.push(n); }); } });
  // signed-in members: the live list (AEROTHAI NOTAM Thai) replaces the monthly lists; it holds only NOTAMs already in
  // effect, so NOTAMs of the monthly lists that start after the live snapshot are kept
  const live = liveNotams(), cut = live ? (Date.parse(`${live.validAt} UTC`) || Date.parse(live.fetched)) : 0;
  const pub = live ? [...live.list, ...[...base, ...extra].filter(n => { const v = notamValidity(n); return v && v.from > cut; })] : [...base, ...extra];
  const all = [...state.customNotams, ...pub].filter(n => { if (seen.has(n.id)) return false; seen.add(n.id); return true; });
  const shown = all.filter(n => { const k = notamSer(n); return !k || n.series === "LOCAL" || serOn(k); });
  // map / list show only NOTAMs in effect now (S.ntmFuture also shows those not yet started); the route briefing and the
  // airspace status use notamsAll (not expired), so a NOTAM that starts by ETD/ETA is still caught
  state.notamsAll = shown.filter(n => !notamExpired(n, now)); state.notamsExpired = shown.length - state.notamsAll.length;
  state.notamsUpcoming = state.notamsAll.filter(n => notamUpcoming(n, now)).length;
  state.notams = S.ntmFuture ? state.notamsAll : state.notamsAll.filter(n => !notamUpcoming(n, now));
  state.notamCounts = {}; NOTAM_SERIES.forEach(k => state.notamCounts[k] = all.filter(n => notamSer(n) === k && !notamExpired(n, now) && (S.ntmFuture || !notamUpcoming(n, now))).length);
  if (typeof renderSeriesChips === "function") renderSeriesChips();
  if (typeof ASP !== "undefined" && ASP.d) drawAirspace();   // NOTAM "VT Rx ACT" changes area status
}

function saveS() { LS.set(K.set, S); }
function toast(msg) { const el = $("toast"); el.textContent = msg; el.classList.remove("hidden"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.add("hidden"), 2800); }

const toMag = t => FlightCalc.toMag(t, num(S.varW));
const ict = d => d ? d.toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hour12: false }) : "--:--";
const utc = d => d ? d.toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false }) + "Z" : "--Z";

const fmtC = (v, pos, neg) => FlightCalc.fmtCoord(v, pos, neg, S.coord);
const fmtLL = (la, lo) => `${fmtC(la, "N", "S")} ${fmtC(lo, "E", "W")}`;

function parseNotamCoords(text) {
  const re = /(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])\s*(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])/g; const pts = []; let m;
  while ((m = re.exec(text || ""))) { let la = +m[1] + m[2] / 60 + m[3] / 3600, lo = +m[5] + m[6] / 60 + m[7] / 3600; if (m[4] === "S") la = -la; if (m[8] === "W") lo = -lo; pts.push([la, lo]); }
  return pts;
}
function findNearestVor(lat, lon) {
  let best = null, md = Infinity;
  for (const v of VOR_STATIONS) { const d = distNM(lat, lon, v.lat, v.lon); if (d < md) { md = d; best = { ...v, dist: d, radial: toMag(brgT(v.lat, v.lon, lat, lon)) }; } }
  return best;
}
const vorFixStr = (lat, lon) => { const v = findNearestVor(lat, lon); return v ? `${v.id} R-${pad3(v.radial)} / ${v.dist.toFixed(1)} NM` : "—"; };
function getEtd() { if (S.etd) { const d = new Date(S.etd + ":00+07:00"); if (!isNaN(d)) return d; } return new Date(); }

function resolveKey(key) {
  const [t, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (t === "AP") { const a = AIRPORTS.find(x => x.icao === id); return a && { id: a.icao, name: a.nameTh, lat: a.lat, lon: a.lon, elev: a.elev, kind: "AP" }; }
  if (t === "VOR") { const v = VOR_STATIONS.find(x => x.id === id); return v && { id: v.id, name: `${v.name} ${v.freq}`, lat: v.lat, lon: v.lon, elev: v.elev, kind: "VOR" }; }
  if (t === "VFR") { const p = VFR_REPORTING_POINTS.find(x => x.id === id); return p && { id: p.id, name: p.name, lat: p.lat, lon: p.lon, elev: 0, kind: "VFR", alt: p.alt }; }
  if (t === "CW") { const c = state.cwps[+id]; return c && { id: c.id, name: c.id, lat: c.lat, lon: c.lon, elev: c.elev || 0, kind: "CW" }; }
  return null;
}
window.addKey = key => { const p = resolveKey(key); if (p) { state.route.push(p); afterRouteChange(); map.closePopup(); toast(`เพิ่ม ${p.id} เข้าเส้นทาง`); } };
window.addLL = (lat, lon, name) => { const id = (name || `WPT${state.route.length + 1}`).toString().slice(0, 24); state.route.push({ id, name: id, lat, lon, elev: 0, kind: "USR" }); afterRouteChange(); map.closePopup(); toast(`เพิ่ม ${id} เข้าเส้นทาง`); };

// =========================================================================
// 3. MAP
// =========================================================================
// markerZoomAnimation off: ~300 DOM markers are hidden during the zoom animation and placed once at the end
// instead of being re-positioned every frame (the main cause of zoom stutter on phones)
const map = L.map("map", { center: [13.55, 100.35], zoom: 8, zoomControl: false, worldCopyJump: true, markerZoomAnimation: false });
// Basemap tile layer that never leaves a blank square: a tile that fails (offline and not downloaded, or past the
// zoom that was downloaded) shows the matching part of the nearest lower-zoom tile, scaled up. So zooming in past
// the offline download stays usable, and an area downloaded only at overview zoom still shows something.
const FbTile = L.TileLayer.extend({
  createTile(c, done) {
    const tile = document.createElement("div"), img = document.createElement("img"), z0 = this._getZoomForUrl(); let d = 0;
    tile.complete = false; tile.style.overflow = "hidden"; img.alt = ""; img.setAttribute("role", "presentation"); img.draggable = false;
    img.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;max-width:none;max-height:none";
    const go = () => {
      const k = 2 ** d, x = c.x >> d, y = c.y >> d;   // c is already wrapped by GridLayer
      if (d) { img.style.width = img.style.height = k * 100 + "%"; img.style.left = -(c.x - x * k) * 100 + "%"; img.style.top = -(c.y - y * k) * 100 + "%"; }
      img.src = L.Util.template(this._url, L.Util.extend({ r: "", s: this._getSubdomain({ x, y }), x, y, z: z0 - d }, this.options));
    };
    img.onload = () => { tile.complete = true; done(null, tile); };
    img.onerror = () => { if (++d <= 8 && z0 - d >= 0) go(); else { tile.complete = true; img.style.display = "none"; done(null, tile); } };
    tile.appendChild(img); go(); return tile;
  }
});
const T = (url, o) => new FbTile(url, o);
const ESRI_IMG = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_HS = "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}";
// Imagery with the hillshade multiplied into it once, as one ordinary picture per tile. (Two stacked layers with CSS
// mix-blend-mode + filter had to be blended again on every frame of a zoom: flicker and stutter on phones.)
const HS_MAX = 13;
// Draws one tile. Self-contained: its source text also runs in a Web Worker, so zooming never waits for it.
function hsCompose() {
  const shades = new Map(), off = typeof OffscreenCanvas !== "undefined";
  const mk = () => { if (off) return new OffscreenCanvas(256, 256); const c = document.createElement("canvas"); c.width = c.height = 256; return c; };
  const put = (g, src, x, y, d) => { const k = 2 ** d; g.drawImage(src, -(x - (x >> d) * k) * 256, -(y - (y >> d) * k) * 256, 256 * k, 256 * k); };
  return async ({ x, y, base, hs, up }) => {   // base / hs = { blob, d }: d = zoom levels above the tile wanted
    const cv = mk(), g = cv.getContext("2d"), b = await createImageBitmap(base.blob); put(g, b, x, y, base.d); b.close();
    if (hs) {
      let s = shades.get(hs.key);
      if (!s) {
        const h = await createImageBitmap(hs.blob); s = mk(); const q = s.getContext("2d"); put(q, h, x >> up, y >> up, hs.d); h.close();
        // more contrast: colour-burn then colour-dodge with flat greys = contrast(1.6) brightness(1.08) (older Safari has no canvas filter)
        for (const [op, v] of [["color-burn", 207], ["color-dodge", 73]]) { q.globalCompositeOperation = op; q.fillStyle = `rgb(${v},${v},${v})`; q.fillRect(0, 0, 256, 256); }
        shades.set(hs.key, s); if (shades.size > 40) shades.delete(shades.keys().next().value);
      }
      g.globalCompositeOperation = "multiply"; g.globalAlpha = .8; put(g, s, x, y, up);
    }
    return off ? cv.convertToBlob({ type: "image/jpeg", quality: .9 }) : new Promise(ok => cv.toBlob(ok, "image/jpeg", .9));
  };
}
const hsDraw = (() => {
  let run = null, w = null, n = 0; const wait = new Map(), local = m => (run ??= hsCompose())(m);
  try {
    if (typeof OffscreenCanvas !== "undefined" && new OffscreenCanvas(1, 1).getContext("2d")) {
      w = new Worker(URL.createObjectURL(new Blob([`const run=(${hsCompose})();onmessage=async e=>{let o=null;try{o=await run(e.data)}catch(_){}postMessage({id:e.data.id,o})}`], { type: "text/javascript" })));
      w.onmessage = e => { const r = wait.get(e.data.id); wait.delete(e.data.id); if (r) e.data.o ? r.ok(e.data.o) : local(r.m).then(r.ok, r.no); };
      w.onerror = () => { w = null; for (const r of wait.values()) local(r.m).then(r.ok, r.no); wait.clear(); };
    }
  } catch (_) { w = null; }
  return m => w ? new Promise((ok, no) => { m = { ...m, id: ++n }; wait.set(n, { m, ok, no }); w.postMessage(m); }) : local(m);
})();
const HsTile = L.TileLayer.extend({
  initialize(url, hsUrl, o) { L.TileLayer.prototype.initialize.call(this, url, o); this._hsUrl = hsUrl; this._hs = new Map(); this.on("tileunload tileabort", e => e.tile.ac?.abort()); },
  // tile x,y,z or its nearest available parent → { blob, d } (d = levels up), null when there is none
  async _get(url, x, y, z, signal) {
    for (let d = 0; d <= 8 && z - d >= 0; d++) {
      try { const r = await fetch(L.Util.template(url, { x: x >> d, y: y >> d, z: z - d }), { signal, credentials: "omit" }); if (r.ok) return { blob: await r.blob(), d }; } catch (_) { if (signal?.aborted) return null; }
    }
    return null;
  },
  _shade(x, y, z) {   // shared by all the imagery tiles over it
    const key = `${z}/${x}/${y}`; let p = this._hs.get(key);
    if (!p) {
      p = this._get(this._hsUrl, x, y, z).then(r => { if (!r || r.d) this._hs.delete(key); return r && { ...r, key: key + "/" + r.d }; });   // a stand-in is asked for again next time
      this._hs.set(key, p); if (this._hs.size > 60) this._hs.delete(this._hs.keys().next().value);
    }
    return p;
  },
  createTile(c, done) {
    const tile = document.createElement("div"), z = this._getZoomForUrl(), up = Math.max(0, z - HS_MAX), ac = tile.ac = new AbortController(); let ready = false, last = 0;
    tile.complete = false;
    const finish = () => { if (!ready) { ready = true; tile.complete = true; done(null, tile); } };
    const draw = async (b, h) => {
      const n = ++last;
      try {
        const o = await hsDraw({ x: c.x, y: c.y, base: b, hs: h, up }); if (ac.signal.aborted || n !== last) return;
        const img = new Image(), u = URL.createObjectURL(o); img.alt = ""; img.draggable = false; img.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;max-width:none;max-height:none";
        img.onload = img.onerror = () => { URL.revokeObjectURL(u); tile.replaceChildren(img); finish(); }; img.src = u;
      } catch (_) { finish(); }
    };
    // both together, so a tile does not change shade after it appears — unless the hillshade is slow
    const hs = this._shade(c.x >> up, c.y >> up, z - up);
    this._get(this._url, c.x, c.y, z, ac.signal).then(b => { if (ac.signal.aborted) return; if (!b) return finish(); const t = setTimeout(() => draw(b, null), 1500); hs.then(h => { clearTimeout(t); draw(b, h); }); });
    return tile;
  }
});
const BASEMAPS = {
  sat:    { n:"ดาวเทียม+ถนน", sw:"linear-gradient(135deg,#2f4a2b,#1e3a5f 60%,#e5c07b)", l:T("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", { attribution: "Imagery © Google", maxZoom: 20 }) },
  gearth: { n:"ดาวเทียมล้วน", sw:"linear-gradient(135deg,#1f3b24,#3d5a3a 50%,#264d73)", l:T("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", { attribution: "Imagery © Google", maxZoom: 20 }) },
  esri:   { n:"Esri Imagery", sw:"linear-gradient(135deg,#384d2d,#1d3557 70%)", l:T(ESRI_IMG, { attribution: "Esri, Maxar, Earthstar", maxZoom: 19 }) },
  // imagery with Esri hillshade multiplied over it: ridges and valleys stand out; the hillshade is smooth, so it is only
  // fetched up to zoom 13 and scaled above that (adds ~nothing to an offline download). dl = the two tile sets to download
  esrihs: { n:"ดาวเทียม+เงาภูเขา", sw:"linear-gradient(135deg,#2b3a24,#55604a 45%,#1d3557)",
            // first layer: overview that stays put at every zoom, so zooming out never uncovers the dark background
            // (which is why the second one can skip the zoom levels passed through during a pinch)
            l:L.layerGroup([new HsTile(ESRI_IMG, ESRI_HS, { maxZoom: 19, maxNativeZoom: 8, keepBuffer: 1 }),
              new HsTile(ESRI_IMG, ESRI_HS, { attribution: "Esri, Maxar, Earthstar, Hillshade: Esri", maxZoom: 19, updateWhenZooming: false })]),
            dl:[T(ESRI_IMG, { maxZoom: 19 }), T(ESRI_HS, { maxZoom: 19, maxNativeZoom: HS_MAX, hillshade: true })] },
  dark:   { n:"กลางคืน", sw:"linear-gradient(135deg,#0b0f19,#1f2937 60%,#374151)", l:L.layerGroup([
            T("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { attribution: "Esri, HERE, Garmin, © OpenStreetMap", maxZoom: 16 }),
            T("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16 })]) },
  topo:   { n:"Esri Topo", sw:"linear-gradient(135deg,#e8e2c8,#b9d3a0 50%,#9cc3e0)", l:T("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", { attribution: "Esri", maxZoom: 18 }) },
  otm:    { n:"OpenTopo", sw:"linear-gradient(135deg,#f1e7c9,#c9b98a 40%,#8fb07a)", l:T("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap, SRTM | © OpenTopoMap", subdomains:"abc", maxZoom: 17 }) },
  osm:    { n:"OSM ถนน", sw:"linear-gradient(135deg,#f2efe9,#e6d9b8 50%,#aad3df)", l:T("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 19 }) },
  relief: { n:"เฉดความสูง", sw:"linear-gradient(135deg,#d6d0c4,#9e968a 50%,#5f5a52)", l:T("https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}", { attribution: "Esri", maxZoom: 13 }) }
};
const baseLayers = k => { const b = BASEMAPS[k]; return b.dl || (b.l.getLayers ? b.l.getLayers() : [b.l]); };   // tile sets of a basemap, for the offline download
const refLabels = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 18, opacity: .75 });
if (!BASEMAPS[S.basemap]) S.basemap = "sat";
// basemaps whose tiles can be downloaded for offline use (Google tiles are opaque / not CORS — only cached when seen)
const OFFLINE_OK = { esri: true, esrihs: true, topo: true, dark: true, otm: true, relief: true };
// offline with a basemap that cannot be stored (Google / OSM): show Esri Imagery instead without changing the user's
// choice (S.basemap); the chosen map comes back when the connection returns. A basemap picked while offline is honoured.
const BASE = { shown: null, auto: false };
let activeBase = null;
// Thailand land borders (white) and maritime limits (light blue: outer limit of the territorial sea + sea borders)
// from OpenStreetMap (data/th-border.json, ~12 m detail — not an official boundary), drawn as a
// vector over "ดาวเทียม+เงาภูเขา": sharp at every zoom and needs no tiles offline
const BORDER = { layer: null, p: null };
// level of detail by zoom + only the pieces near the view (all ~27,000 points at every zoom froze phones)
function drawBorder() {
  if (BASE.shown !== "esrihs" || !BORDER.lod) return;
  const z = map.getZoom(), lv = z <= 8 ? 0 : z <= 11 ? 1 : 2, v = map.getBounds().pad(.6);
  const pick = cs => { const out = []; let last = -2; cs.forEach((c, i) => { if (!v.intersects(c.b)) return; if (c.next && last === i - 1) { for (let k = 1; k < c.pts.length; k++) out.at(-1).push(c.pts[k]); } else out.push(c.pts.slice()); last = i; }); return { out, key: out.map(p => p[0].lat + "," + p.length).join() }; };
  const land = pick(BORDER.lod[lv]), sea = pick(BORDER.sea), key = lv + "|" + land.key + "|" + sea.key; if (key === BORDER.key) return; BORDER.key = key;
  const [bg, a, b] = BORDER.parts; bg.setLatLngs([...land.out, ...sea.out]); a.setLatLngs(land.out); b.setLatLngs(sea.out);
}
function showBorder(on) {
  if (!on) { if (BORDER.layer) map.removeLayer(BORDER.layer); return; }
  if (BORDER.layer) { drawBorder(); BORDER.layer.addTo(map); return; }
  BORDER.p ??= fetch("./data/th-border.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    if (!map.getPane("borderPane")) { map.createPane("borderPane").style.zIndex = 360; map.getPane("borderPane").style.pointerEvents = "none"; }
    // SVG: one more full-screen canvas slowed every frame of a zoom (measured)
    const rd = L.svg({ pane: "borderPane", padding: .3 }), o = { pane: "borderPane", renderer: rd, interactive: false, smoothFactor: 1.5, attribution: "เขตแดน © OpenStreetMap contributors" }, sea = d.sea || [];
    const line = x => L.polyline([], { ...o, ...x });
    BORDER.parts = [line({ color: "#0b0f19", weight: 5, opacity: .55 }), line({ color: "#f8fafc", weight: 2.2, opacity: .95, dashArray: "12 5 2 5" }), line({ color: "#7dd3fc", weight: 2, opacity: .95, dashArray: "8 7" })];
    // cut into pieces of ≤100 points with their bounds, so only those near the view are drawn
    const cut = ls => ls.flatMap(l => { const r = []; for (let i = 0; i < l.length - 1; i += 100) { const pts = l.slice(i, i + 101).map(p => L.latLng(p)); r.push({ pts, b: L.latLngBounds(pts), next: i > 0 }); } return r; });
    BORDER.lod = [d.low || d.lines, d.mid || d.lines, d.lines].map(cut); BORDER.sea = cut(sea);
    BORDER.layer = L.layerGroup(BORDER.parts); drawBorder(); map.on("zoomend moveend", drawBorder);
    if (BASE.shown === "esrihs") BORDER.layer.addTo(map);
  }).catch(() => { BORDER.p = null; });
}
function showBase(k) {
  if (BASE.shown === k) return; if (activeBase) map.removeLayer(activeBase); if (map.hasLayer(refLabels)) map.removeLayer(refLabels);
  BASE.shown = k; showBorder(k === "esrihs"); activeBase = BASEMAPS[k].l.addTo(map); (activeBase.getLayers ? activeBase.getLayers().slice().reverse() : [activeBase]).forEach(l => l.bringToBack()); if (k === "relief") refLabels.addTo(map);
}
function baseForNet(announce) {
  const off = !navigator.onLine, k = off && !OFFLINE_OK[S.basemap] ? "esrihs" : S.basemap, was = BASE.auto;
  BASE.auto = k !== S.basemap; showBase(k); if (typeof renderBmGallery === "function" && $("bm-gallery")) renderBmGallery();
  if (announce && BASE.auto && !was) toast(`ออฟไลน์ — เปลี่ยนเป็นดาวเทียม Esri (แผนที่ที่ดาวน์โหลดไว้) ชั่วคราว`);
  if (announce && !BASE.auto && was) toast(`กลับมาออนไลน์ — ใช้แผนที่ ${BASEMAPS[S.basemap].n} ตามเดิม`);
}
baseForNet(false); if (BASE.auto) setTimeout(() => toast("ออฟไลน์ — ใช้ดาวเทียม Esri (แผนที่ที่ดาวน์โหลดไว้) แทนชั่วคราว"), 2500);
function setBasemap(k) {
  if (!BASEMAPS[k]) return; S.basemap = k; BASE.auto = false; showBase(k); saveS(); renderBmGallery();
}
function renderBmGallery() { $("bm-gallery").innerHTML = Object.entries(BASEMAPS).map(([k, b]) => `<button data-bm="${k}" class="bm-btn ${S.basemap === k ? "active" : ""}${BASE.auto && BASE.shown === k ? " auto" : ""}"${BASE.auto && BASE.shown === k ? ' title="ใช้แทนชั่วคราวขณะออฟไลน์"' : ""}><i style="background:${b.sw}"></i>${b.n}${BASE.auto && BASE.shown === k ? '<small class="bm-auto">ออฟไลน์</small>' : ""}</button>`).join(""); }
map.createPane("terrainPane").style.zIndex = 350;
map.createPane("osmPane").style.zIndex = 420;
map.createPane("routePane").style.zIndex = 650;
map.createPane("routeMkPane").style.zIndex = 655;   // route markers / leg labels: own pane above the route lines (a marker's own z-index goes negative near the top of the view, which put it under the lines)
const osmCanvas = L.canvas({ pane: "osmPane", padding: .3 });
map.createPane("isoPane").style.zIndex = 380; map.getPane("isoPane").style.pointerEvents = "none";   // isobars (15b2)
const L_iso = L.layerGroup(), isoCanvas = L.canvas({ pane: "isoPane", padding: .3 });
const L_ap = L.layerGroup().addTo(map), L_nav = L.layerGroup().addTo(map), L_vfr = L.layerGroup().addTo(map), L_ring = L.layerGroup(),
  L_notam = L.layerGroup().addTo(map), L_terr = L.layerGroup().addTo(map), L_cwp = L.layerGroup().addTo(map), L_route = L.layerGroup().addTo(map), L_gps = L.layerGroup().addTo(map);
const L_metar = L.layerGroup(), L_wind = L.layerGroup(), L_osmHeli = L.layerGroup(), L_osmPower = L.layerGroup(), L_osmObst = L.layerGroup(), L_scan = L.layerGroup().addTo(map);
let radarLayer = null;
// ---- Canvas point layer: airports, VORs, VFR points, saved waypoints and METAR dots are drawn on one
// canvas instead of ~300 DOM markers (smooth zoom), and labels are placed with collision avoidance
// (right → left → above → below; a label that fits nowhere is skipped, the symbol stays). Taps are
// hit-tested on the canvas and open the same popups as before.
const vorPopup = v => `<div class="text-xs space-y-1"><b class="text-sky-400">${v.id} ${v.name} — ${v.type}</b><div class="mono">${v.freq} (${v.ch}) • ${v.hours}</div><div class="mono text-[11px] text-cyan-300">${fmtLL(v.lat, v.lon)}</div>${elevDiv(v.lat, v.lon)}<div class="flex gap-1.5"><button onclick="addKey('VOR:${v.id}')" class="btn btn-sm flex-1">+ เส้นทาง</button><button onclick="dtoKey('VOR:${v.id}')" class="btn btn-sm dto-btn">D→</button></div></div>`;
const vfrPopup = p => `<div class="text-xs space-y-1"><b class="text-amber-400">▲ ${esc(p.name)}</b><div class="mono text-[10px] text-sky-300">${esc(p.airport)}${p.alt ? " • ALT " + p.alt + " ft" : ""}</div><div class="mono text-[11px] text-cyan-300">${fmtLL(p.lat, p.lon)}</div>${elevDiv(p.lat, p.lon)}<div class="text-[11px] text-slate-300">${esc(p.note)}</div><div class="flex gap-1.5"><button onclick="addKey('VFR:${p.id}')" class="btn btn-sm btn-amber flex-1">+ เส้นทาง</button><button onclick="dtoKey('VFR:${p.id}')" class="btn btn-sm dto-btn">D→</button></div></div>`;
const cwpPopup = (c, i) => `<div class="text-xs space-y-1.5"><b class="text-cyan-300">◆ ${esc(c.id)}</b><div class="mono text-[11px]">${fmtLL(c.lat, c.lon)}</div>${c.est ? `<div class="text-[11.5px] text-amber-300 max-w-[210px]">⚠ ตำแหน่งโดยประมาณ: ${esc(c.src || "")}<br>ยังไม่ใช่ที่ตั้งจริง — กด แก้ไข เพื่อลากหรือใส่พิกัดจริง</div>` : c.src ? `<div class="text-[11px] text-slate-400 max-w-[210px]">ที่มา: ${esc(c.src)}</div>` : ""}${elevDiv(c.lat, c.lon)}<div class="flex gap-1"><button onclick="addKey('CW:${i}')" class="btn btn-sm btn-go flex-1">+ เส้นทาง</button><button onclick="dtoKey('CW:${i}')" class="btn btn-sm dto-btn">D→</button><button onclick="editCwp(${i})" class="btn btn-sm text-amber-300">แก้ไข</button><button onclick="delCwp(${i})" class="btn btn-sm btn-red">ลบ</button></div></div>`;
const MONO = "'IBM Plex Mono', ui-monospace, monospace";
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const PointLayer = L.Layer.extend({
  options: { pane: "pointsPane", fly: false },
  onAdd(m) {
    if (!m.getPane(this.options.pane)) m.createPane(this.options.pane).style.zIndex = 590;
    this._c = L.DomUtil.create("canvas", "pt-canvas", m.getPane(this.options.pane)); this._c.style.pointerEvents = "none"; this._hits = [];
    m.on("moveend zoomend resize viewreset", this.redraw, this); m.on("zoomstart", this._hide, this);
    if (!this.options.fly) { m.on("mousemove", this._hover, this); }
    this.redraw();
  },
  onRemove(m) { L.DomUtil.remove(this._c); m.off("moveend zoomend resize viewreset", this.redraw, this); m.off("zoomstart", this._hide, this); m.off("mousemove", this._hover, this); this._hits = []; },
  _hide() { if (this._c) this._c.style.visibility = "hidden"; },
  _hover(e) { const h = this.hit(e.containerPoint); const c = this._map.getContainer(); if (h) { c.style.cursor = "pointer"; this._hov = true; } else if (this._hov) { c.style.cursor = state.addWpMode || state.sarPick ? "crosshair" : ""; this._hov = false; } },
  hit(cp) { let best = null, bd = 1e9; for (const h of this._hits) { if (cp.x >= h.x0 - 6 && cp.x <= h.x1 + 6 && cp.y >= h.y0 - 6 && cp.y <= h.y1 + 6) { const d = Math.hypot(cp.x - h.cx, cp.y - h.cy) - h.pri * 4; if (d < bd) { bd = d; best = h; } } } return best; },
  redraw() {
    if (!this._map || !this._c) return; const m = this._map, z = m.getZoom(), size = m.getSize(), pad = Math.round(Math.max(size.x, size.y) * .25);
    const tl = m.containerPointToLayerPoint([-pad, -pad]), W = size.x + 2 * pad, H = size.y + 2 * pad, dpr = Math.min(2, window.devicePixelRatio || 1), c = this._c;
    c.width = W * dpr; c.height = H * dpr; c.style.width = W + "px"; c.style.height = H + "px"; L.DomUtil.setPosition(c, tl); c.style.visibility = "";
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = "middle";
    const occ = [], hits = [], b = m.getBounds().pad(.3), on = id => this.options.fly ? id === "tg-airports" : $(id).checked;
    const P = (lat, lon) => { const p = m.latLngToContainerPoint([lat, lon]); return { x: p.x + pad, y: p.y + pad, cx: p.x, cy: p.y }; };
    const overlap = r => occ.some(o => r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0);
    const reg = (r, item) => { occ.push(r); if (item) hits.push({ x0: r.x0 - pad, x1: r.x1 - pad, y0: r.y0 - pad, y1: r.y1 - pad, cx: (r.x0 + r.x1) / 2 - pad, cy: (r.y0 + r.y1) / 2 - pad, ...item }); };
    const labels = [];
    // --- symbols (high priority first; always drawn) ---
    if (on("tg-airports")) AIRPORTS.forEach(a => { if (!b.contains([a.lat, a.lon])) return; const p = P(a.lat, a.lon), fc = flightCat(a.icao), metar = fc.src === "METAR", bg = metar ? (fc.imc ? "#ef4444" : "#22c55e") : "#64748b";
      if (z < 8) { g.beginPath(); g.arc(p.x, p.y, 6, 0, 7); g.fillStyle = bg; g.fill(); g.lineWidth = 2; g.strokeStyle = "#f8fafc"; g.stroke(); reg({ x0: p.x - 7, x1: p.x + 7, y0: p.y - 7, y1: p.y + 7 }, { pri: 3, lat: a.lat, lon: a.lon, popup: () => apPopup(a) }); }
      else { rr(g, p.x - 19, p.y - 10, 38, 20, 6); g.fillStyle = bg; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#f8fafc"; g.stroke(); g.fillStyle = metar && !fc.imc ? "#060a13" : "#fff"; g.font = `700 10px ${MONO}`; g.textAlign = "center"; g.fillText(a.icao, p.x, p.y + .5);
        if (state.notams.some(n => n.icao === a.icao && n.severity === "critical")) { g.beginPath(); g.arc(p.x + 18, p.y - 9, 4.5, 0, 7); g.fillStyle = "#f5a524"; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke(); }
        reg({ x0: p.x - 20, x1: p.x + 20, y0: p.y - 11, y1: p.y + 11 }, { pri: 3, lat: a.lat, lon: a.lon, popup: () => apPopup(a) }); }
      const mt = state.metar[a.icao];
      if (!this.options.fly && on("tg-metar") && mt && z >= 8) { const col = metar ? (fc.imc ? "#ef4444" : "#22c55e") : "#64748b", mx = p.x + 27, my = p.y - 8; g.beginPath(); g.arc(mx, my, 5, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke();
        if (mt.wdir != null && mt.wspd > 0) { g.save(); g.translate(mx + 13, my); g.rotate(toRad(mt.wdir + 180)); g.beginPath(); g.moveTo(0, -7); g.lineTo(4, 1); g.lineTo(1, 0); g.lineTo(1, 7); g.lineTo(-1, 7); g.lineTo(-1, 0); g.lineTo(-4, 1); g.closePath(); g.fillStyle = "#e2e8f0"; g.fill(); g.restore(); }
        reg({ x0: mx - 6, x1: mx + 21, y0: my - 8, y1: my + 8 }, { pri: 2, lat: a.lat, lon: a.lon, popup: () => apPopup(a) });
        if (z >= 9) labels.push({ x: mx + 22, y: my, pri: 1, text: `${mt.wspd > 0 ? `${mt.wdir == null ? "VRB" : pad3(mt.wdir)}/${mt.wspd}${mt.gust ? "G" + mt.gust : ""}` : "CALM"} ${mt.vis >= 10 ? "10+" : mt.vis.toFixed(1)}km${mt.ceil != null ? " " + fmt(mt.ceil) + "ft" : ""}`, fg: "#e2e8f0", bd: col + "aa", side: "right" }); }
    });
    if (on("tg-navaids")) VOR_STATIONS.forEach(v => { if (!b.contains([v.lat, v.lon])) return; const p = P(v.lat, v.lon);
      if (z < 8) { g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.lineTo(p.x + 5 * Math.cos(a), p.y + 5 * Math.sin(a)); } g.closePath(); g.fillStyle = "#0c4a6e"; g.fill(); g.lineWidth = 1.6; g.strokeStyle = "#38bdf8"; g.stroke(); reg({ x0: p.x - 6, x1: p.x + 6, y0: p.y - 6, y1: p.y + 6 }, { pri: 2, lat: v.lat, lon: v.lon, popup: () => vorPopup(v) }); }
      else { const r = { x0: p.x - 14, x1: p.x + 14, y0: p.y - 9, y1: p.y + 9 }; rr(g, r.x0, r.y0, 28, 18, 5); g.fillStyle = "rgba(6,10,19,.92)"; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#38bdf8"; g.stroke(); g.fillStyle = "#7dd3fc"; g.font = `700 9px ${MONO}`; g.textAlign = "center"; g.fillText(v.id, p.x, p.y + .5); reg(r, { pri: 2, lat: v.lat, lon: v.lon, popup: () => vorPopup(v) }); }
    });
    if (!this.options.fly && on("tg-cwp")) state.cwps.forEach((w, i) => { if (!b.contains([w.lat, w.lon])) return; const p = P(w.lat, w.lon);
      g.save(); g.translate(p.x, p.y); g.rotate(Math.PI / 4); g.fillStyle = w.est ? "#0b1220" : "#22d3ee"; g.fillRect(-5, -5, 10, 10); g.lineWidth = 2; g.strokeStyle = w.est ? "#f59e0b" : "#083344"; g.strokeRect(-5, -5, 10, 10); g.restore();
      reg({ x0: p.x - 8, x1: p.x + 8, y0: p.y - 8, y1: p.y + 8 }, { pri: 2, lat: w.lat, lon: w.lon, popup: () => cwpPopup(w, i) });
      if (z >= 9) labels.push({ x: p.x + 10, y: p.y, cx: p.x, pri: 3, text: w.id, fg: w.est ? "#fcd34d" : "#cffafe", bg: "#083344", bd: w.est ? "#f59e0b" : "#22d3ee" }); });
    if (!this.options.fly && on("tg-vfr")) VFR_REPORTING_POINTS.forEach(v => { if (!b.contains([v.lat, v.lon])) return; const p = P(v.lat, v.lon), s = z < 8 ? 4 : 6;
      g.beginPath(); g.moveTo(p.x, p.y - s); g.lineTo(p.x + s, p.y + s * .85); g.lineTo(p.x - s, p.y + s * .85); g.closePath(); g.fillStyle = v.heli ? "#f97316" : "#eab308"; g.fill(); g.lineWidth = 1.2; g.strokeStyle = "#fff"; g.stroke();
      reg({ x0: p.x - s - 1, x1: p.x + s + 1, y0: p.y - s - 1, y1: p.y + s + 1 }, { pri: 1, lat: v.lat, lon: v.lon, popup: () => vfrPopup(v) });
      if (z >= 9) labels.push({ x: p.x + 9, y: p.y, cx: p.x, pri: 2, text: v.name, fg: "#fde68a", bd: "#b45309" }); });
    // --- labels: highest priority first, try right / left / above / below, skip if nothing fits ---
    g.font = `700 9px ${MONO}`;
    labels.sort((a, b) => b.pri - a.pri).forEach(l => {
      const w = Math.ceil(g.measureText(l.text).width) + 10, h = 15, cx = l.cx ?? l.x;
      const cand = l.side === "right" ? [[l.x, l.y - h / 2]] : [[l.x, l.y - h / 2], [cx - 9 - w, l.y - h / 2], [cx - w / 2, l.y - 9 - h], [cx - w / 2, l.y + 9]];
      for (const [x, y] of cand) { const r = { x0: x, x1: x + w, y0: y, y1: y + h }; if (x < 0 || y < 0 || x + w > W || y + h > H || overlap(r)) continue;
        rr(g, x, y, w, h, 4); g.fillStyle = l.bg || "rgba(6,10,19,.9)"; g.fill(); g.lineWidth = 1; g.strokeStyle = l.bd; g.stroke(); g.fillStyle = l.fg; g.textAlign = "left"; g.fillText(l.text, x + 5, y + h / 2 + .5); occ.push(r); break; }
    });
    this._hits = hits;
  }
});
const PL = new PointLayer().addTo(map);
const pointsRedraw = () => { PL.redraw(); if (FM.points) FM.points.redraw(); };
if (document.fonts && document.fonts.load) Promise.all([document.fonts.load(`700 10px 'IBM Plex Mono'`), document.fonts.load(`700 9px 'IBM Plex Mono'`)]).then(pointsRedraw).catch(() => {});

function apPopup(ap) {
  const fr = flightCat(ap.icao), wx = state.weather[ap.icao], mt = state.metar[ap.icao];
  return `<div class="text-xs space-y-1.5 min-w-[240px] max-w-[290px]">
    <div class="flex items-center justify-between pb-1 gap-2" style="border-bottom:1px solid rgba(148,163,184,.2)"><b class="text-emerald-400 text-sm">${ap.icao} / ${ap.iata}</b><span class="pill ${fr.cls}">${fr.label}</span></div>
    <div class="font-semibold text-white">${esc(ap.nameTh)}</div>
    <div class="mono text-[11px] text-cyan-300">${fmtLL(ap.lat, ap.lon)} • ELEV ${ap.elev} ft</div>
    ${mt ? `<div class="mono text-[11px] text-slate-200 bg-black/30 rounded-lg px-1.5 py-1">${esc(mt.raw)}</div>` : wx ? `<div class="mono text-[11px] text-slate-300">${pad3(wx.wdir)}/${wx.wspd}${wx.gust > wx.wspd + 5 ? "G" + wx.gust : ""}kt • VIS ${wx.vis.toFixed(1)}km • ${wx.temp}°C • Q${wx.qnh} <span class="text-slate-500">(โมเดล)</span></div>` : ""}
    <div class="text-[11px] text-slate-300">RWY: ${ap.runways.join(", ")}</div>
    <div class="mono text-[10px] text-emerald-300 bg-black/30 rounded-lg px-1.5 py-1">${Object.entries(ap.atc).map(([k, v]) => `<div class="flex justify-between gap-2"><span class="text-slate-400">${atcName(k)}</span><span class="text-right">${atcVal(v)}</span></div>`).join("")}</div>${atcSrcLine(ap, "text-[9px]")}
    ${navaidRows(ap, "text-[11px]")}
    <div class="flex gap-1.5 pt-1"><button onclick="addKey('AP:${ap.icao}')" class="btn btn-sm btn-go flex-1">+ เส้นทาง</button><button onclick="dtoKey('AP:${ap.icao}')" class="btn btn-sm dto-btn">D→</button><button onclick="inspectAirport('${ap.icao}')" class="btn btn-sm">รายละเอียด</button></div></div>`;
}
function renderMapMarkers() {   // airports / VORs / VFR points are drawn by the canvas PointLayer (PL)
  L_ring.clearLayers();
  VOR_STATIONS.forEach(v => L.circle([v.lat, v.lon], { radius: 25 * 1852, color: "#38bdf8", weight: 1, dashArray: "4 4", fillOpacity: .02, interactive: false }).addTo(L_ring));
  renderNotamLayer(); if (typeof PL !== "undefined") pointsRedraw();
}

// ---- NOTAM geometry ----
// A Q-line radius of 100 NM or more (999 = the whole FIR) is not a place: such NOTAMs (AIP SUP triggers, FIR-wide
// procedures) get no circle — a circle that size covered every other NOTAM and took their taps. They are listed in
// the "#ntm-fir" chip instead (notamWide).
const NOTAM_WIDE_NM = 100;
const notamWide = n => !notamGeom(n) && !notamAero(n) && !!n.geo && !parseNotamCoords(n.body + " " + n.title).length && n.geo.r >= NOTAM_WIDE_NM;
function notamGeom(n) {
  const pts = parseNotamCoords(n.body + " " + n.title);
  const rm = (n.body || "").match(/RADIUS\s+(\d+(?:\.\d+)?)\s*NM/i) || (n.body || "").match(/(\d+(?:\.\d+)?)\s*NM/i);
  if (pts.length >= 2 && /EITHER\s+SIDE/i.test(n.body)) return { type: "line", pts, r: rm ? +rm[1] : 3, center: pts[Math.floor(pts.length / 2)] };
  if (pts.length >= 3) { const u = pts.slice(0, -1); const c = [u.reduce((s, p) => s + p[0], 0) / u.length, u.reduce((s, p) => s + p[1], 0) / u.length]; return { type: "poly", pts, center: c }; }
  let c = pts[0];
  if (notamAero(n)) { if (c) return { type: "circle", center: c, r: rm ? +rm[1] : .5 }; if (n.geo && rm) return { type: "circle", center: [n.geo.lat, n.geo.lon], r: +rm[1] }; return null; }   // shown as the airport's NOTAM badge
  if (!c && n.geo) { const r = rm ? +rm[1] : n.geo.r; return r >= NOTAM_WIDE_NM ? null : { type: "circle", center: [n.geo.lat, n.geo.lon], r }; }
  if (!c) { const ap = AIRPORTS.find(a => a.icao === n.icao); if (ap) c = [ap.lat, ap.lon]; }
  if (!c) return null;
  return { type: "circle", center: c, r: rm ? +rm[1] : 3 };
}
function notamValidity(n) {
  const m = (n.valid || "").match(/(\d{10})\s*-\s*(\d{10}|PERM)/); if (!m) return null;
  const p = s => new Date(Date.UTC(2000 + +s.slice(0, 2), +s.slice(2, 4) - 1, +s.slice(4, 6), +s.slice(6, 8), +s.slice(8, 10)));
  return { from: p(m[1]), to: m[2] === "PERM" ? new Date(8.64e15) : p(m[2]), perm: m[2] === "PERM" };
}
const SEV = { critical: { s: "#ef4444", bg: "#7f1d1d", t: "#fecaca", op: .16 }, caution: { s: "#f5a524", bg: "#78350f", t: "#fde68a", op: .12 }, info: { s: "#38bdf8", bg: "#0c4a6e", t: "#bae6fd", op: .08 } };
// ---- NOTAM in Thai: a word-for-word decoding of the ICAO abbreviations / stock phrases (ICAO Doc 8400), not a
// free translation. Always shown under the original text, which stays the authority.
const NTH_DICT = [
  ["TRIGGER NOTAM", "NOTAM แจ้งเตือนล่วงหน้า (Trigger)"], ["AIRAC AIP SUP", "AIP SUP (รอบ AIRAC)"], ["AIP SUP", "AIP SUP (ภาคผนวกเอกสารแถลงข่าวการบิน)"], ["AIP AMDT", "AIP AMDT (การแก้ไขเอกสารแถลงข่าวการบิน)"],
  ["SPECIAL USE AIRSPACE", "ห้วงอากาศใช้งานพิเศษ"], ["TEMPORARY RESTRICTED AREA", "เขตจำกัดชั่วคราว"], ["TEMPORARY RESERVED AREA", "เขตสงวนชั่วคราว"], ["RESTRICTED AREA", "เขตจำกัด"], ["PROHIBITED AREA", "เขตห้ามบิน"], ["DANGER AREA", "เขตอันตราย"],
  ["REVISION OF", "การปรับปรุง"], ["WILL TAKE PLACE", "จะมีการดำเนินการ"], ["TAKE PLACE", "มีการดำเนินการ"], ["TAKES PLACE", "มีการดำเนินการ"], ["STILL VALID", "ยังมีผล"], ["IN PROGRESS", "กำลังดำเนินการ"],
  ["UNMANNED AIRCRAFT SYSTEMS?", "อากาศยานไร้คนขับ"], ["UNMANNED AIRCRAFT", "อากาศยานไร้คนขับ"], ["UAS", "อากาศยานไร้คนขับ (UAS)"], ["UAV", "อากาศยานไร้คนขับ (UAV)"], ["DRONES?", "โดรน"],
  ["PARACHUTE JUMPING EXERCISE", "การฝึกกระโดดร่ม"], ["PARACHUTE JUMPING", "การกระโดดร่ม"], ["PJE", "การฝึกกระโดดร่ม (PJE)"], ["GUN FIRING", "การยิงปืน"], ["LIVE FIRING", "การยิงกระสุนจริง"], ["FIRING", "การยิงอาวุธ"],
  ["MILITARY EXERCISE", "การฝึกทางทหาร"], ["MIL EXER", "การฝึกทางทหาร"], ["EXERCISES?", "การฝึก"], ["EXER", "การฝึก"], ["MIL", "ทางทหาร"], ["MILITARY", "ทางทหาร"],
  ["SKY LANTERNS?", "โคมลอย"], ["FIREWORKS?", "ดอกไม้ไฟ"], ["BALLOONS?", "บอลลูน"], ["LASER", "แสงเลเซอร์"], ["ROCKETS?", "จรวด"], ["AEROBATICS?", "การบินผาดแผลง"], ["AIR SHOW", "การแสดงการบิน"], ["FLYING DISPLAY", "การแสดงการบิน"],
  ["AERIAL SURVEY", "การบินสำรวจ"], ["AERIAL PHOTOGRAPHY", "การบินถ่ายภาพทางอากาศ"], ["SURVEY", "การสำรวจ"], ["ROYAL FLIGHT", "เที่ยวบินพระราชวงศ์"], ["VVIP", "VVIP"],
  ["WORK IN PROGRESS", "มีงานก่อสร้าง/ซ่อม"], ["WIP", "มีงานก่อสร้าง/ซ่อม"], ["MAINTENANCE", "การซ่อมบำรุง"], ["MAINT", "การซ่อมบำรุง"], ["CONST", "การก่อสร้าง"], ["CONSTRUCTION", "การก่อสร้าง"],
  ["OBSTACLES?", "สิ่งกีดขวาง"], ["OBST", "สิ่งกีดขวาง"], ["CRANES?", "ปั้นจั่น"], ["MOBILE CRANE", "ปั้นจั่นเคลื่อนที่"], ["ERECTED", "ตั้งอยู่"], ["TOWERS?", "เสา/หอ"], ["ANTENNAS?", "เสาอากาศ"], ["MAST", "เสา"], ["CHIMNEY", "ปล่องควัน"], ["BLDG", "อาคาร"], ["BUILDINGS?", "อาคาร"], ["TREES?", "ต้นไม้"], ["WIND TURBINES?", "กังหันลม"], ["POWER LINES?", "สายไฟฟ้าแรงสูง"],
  ["NOT LGTD", "ไม่มีไฟ"], ["UNLIGHTED", "ไม่มีไฟ"], ["LGTD", "มีไฟ"], ["LIGHTED", "มีไฟ"], ["LGT", "ไฟ"], ["MARKED", "ทำเครื่องหมาย"], ["HGT", "สูง"], ["HEIGHT", "สูง"], ["ELEV", "ระดับสูง"],
  ["RWY", "ทางวิ่ง"], ["TWY", "ทางขับ"], ["APRON", "ลานจอด"], ["STANDS?", "หลุมจอด"], ["THR", "หัวทางวิ่ง"], ["DTHR", "หัวทางวิ่งเลื่อน"], ["TORA", "TORA (ระยะวิ่งขึ้นที่ใช้ได้)"], ["LDA", "LDA (ระยะลงจอดที่ใช้ได้)"], ["HELIPAD", "ลานจอดเฮลิคอปเตอร์"], ["HELIPORT", "สนามเฮลิคอปเตอร์"], ["AD", "สนามบิน"], ["AERODROME", "สนามบิน"], ["AIRPORT", "สนามบิน"],
  ["NOT AVBL", "ใช้งานไม่ได้"], ["NOT AVAILABLE", "ใช้งานไม่ได้"], ["AVBL", "ใช้งานได้"], ["U/S", "ใช้การไม่ได้"], ["UNSERVICEABLE", "ใช้การไม่ได้"], ["CLSD", "ปิด"], ["CLOSED", "ปิด"], ["OPN", "เปิด"], ["OPR", "ใช้งาน"], ["OPS", "การปฏิบัติการ"], ["OPERATIONS?", "การปฏิบัติการ"],
  ["ACTIVATED", "เปิดใช้งาน"], ["DEACTIVATED", "ยกเลิกการใช้งาน"], ["ACT", "เปิดใช้งาน"], ["ACTIVE", "เปิดใช้งาน"], ["ESTABLISHED", "กำหนดขึ้น"], ["CANCELLED", "ยกเลิก"], ["CNL", "ยกเลิก"], ["CHANGED", "เปลี่ยนเป็น"], ["CHG", "เปลี่ยนแปลง"], ["REF", "อ้างอิง"], ["INFO", "ข้อมูล"], ["NEW", "ใหม่"],
  ["NOT PERMITTED", "ไม่อนุญาต"], ["PERMITTED", "อนุญาต"], ["PROHIBITED", "ห้าม"], ["PPR", "ต้องขออนุญาตล่วงหน้า (PPR)"], ["REQUIRED", "ต้องมี"], ["REQ", "ต้องขอ"], ["CTN", "ระมัดระวัง"], ["CAUTION", "ระมัดระวัง"], ["ADZ", "แนะนำ"], ["ADVISED", "ได้รับคำแนะนำ"], ["PILOTS", "นักบิน"], ["PILOT", "นักบิน"],
  ["ACFT", "อากาศยาน"], ["AIRCRAFT", "อากาศยาน"], ["HEL", "เฮลิคอปเตอร์"], ["HELICOPTERS?", "เฮลิคอปเตอร์"], ["FLIGHTS?", "การบิน"], ["FLT", "การบิน"], ["TFC", "การจราจรทางอากาศ"], ["TRAFFIC", "การจราจรทางอากาศ"],
  ["APCH", "การบินเข้าหา"], ["APPROACH", "การบินเข้าหา"], ["DEP", "การบินขาออก"], ["ARR", "การบินขาเข้า"], ["TKOF", "การวิ่งขึ้น"], ["LDG", "การลงจอด"], ["HOLDING", "การบินรอ"], ["CIRCUIT", "วงจรการบิน"],
  ["FREQ", "ความถี่"], ["TWR", "หอบังคับการบิน"], ["ATC", "หน่วยควบคุมจราจรทางอากาศ"], ["ACC", "ศูนย์ควบคุมการบิน (ACC)"], ["CTR", "เขตควบคุมรอบสนามบิน (CTR)"], ["TMA", "เขตควบคุมการบินเข้าหา (TMA)"], ["FIR", "เขตแถลงข่าวการบิน (FIR)"], ["CONTACT", "ติดต่อ"], ["COORD", "ประสานงาน"], ["COORDINATION", "การประสานงาน"],
  ["RADIUS", "รัศมี"], ["CENTRE", "จุดศูนย์กลาง"], ["CENTER", "จุดศูนย์กลาง"], ["CENTRED", "มีจุดศูนย์กลาง"], ["CENTERED", "มีจุดศูนย์กลาง"], ["BOUNDED BY", "ล้อมรอบด้วยพิกัด"], ["AREA", "พื้นที่"], ["WI", "ภายใน"], ["WITHIN", "ภายใน"], ["EITHER SIDE OF", "ทั้งสองข้างของ"], ["ALONG", "ตามแนว"], ["BRG", "แบริ่ง"], ["DIST", "ระยะ"],
  ["LOWER LIMIT", "ขอบล่าง"], ["UPPER LIMIT", "ขอบบน"], ["LOWER", "ขอบล่าง"], ["UPPER", "ขอบบน"], ["GND", "พื้นดิน"], ["SFC", "พื้นผิว"], ["UNL", "ไม่จำกัด"], ["AGL", "เหนือพื้นดิน (AGL)"], ["AMSL", "เหนือระดับน้ำทะเล (AMSL)"], ["ABV", "สูงกว่า"], ["BLW", "ต่ำกว่า"], ["ABOVE", "สูงกว่า"], ["BELOW", "ต่ำกว่า"],
  ["WEF", "มีผลตั้งแต่"], ["TIL", "จนถึง"], ["UNTIL", "จนถึง"], ["UFN", "จนกว่าจะประกาศเปลี่ยนแปลง"], ["PERM", "ถาวร"], ["DAILY", "ทุกวัน"], ["H24", "ตลอด 24 ชม."], ["SR", "พระอาทิตย์ขึ้น"], ["SS", "พระอาทิตย์ตก"], ["BTN", "ระหว่าง"], ["EXC", "ยกเว้น"], ["DUE TO", "เนื่องจาก"], ["DUE", "เนื่องจาก"], ["FLW", "ดังนี้"], ["FOLLOWING", "ดังต่อไปนี้"], ["FM", "จาก"], ["FROM", "จาก"],
  ["MON", "จ."], ["TUE", "อ."], ["WED", "พ."], ["THU", "พฤ."], ["FRI", "ศ."], ["SAT", "ส."], ["SUN", "อา."],
  ["JAN", "ม.ค."], ["FEB", "ก.พ."], ["MAR", "มี.ค."], ["APR", "เม.ย."], ["MAY", "พ.ค."], ["JUN", "มิ.ย."], ["JUL", "ก.ค."], ["AUG", "ส.ค."], ["SEP", "ก.ย."], ["OCT", "ต.ค."], ["NOV", "พ.ย."], ["DEC", "ธ.ค."],
  ["THAILAND'S", "ของประเทศไทย"], ["THAILAND", "ประเทศไทย"], ["AT", "ที่"], ["IN", "ใน"], ["TO", "ถึง"], ["BY", "โดย"], ["AND", "และ"], ["OR", "หรือ"], ["WITH", "พร้อม"], ["FOR", "สำหรับ"], ["THE", ""], ["OF", ""], ["IS", ""], ["ARE", ""], ["WILL BE", "จะ"], ["BE", ""]];
const NTH_RE = new RegExp(`(?<![A-Z0-9/])(${NTH_DICT.map(([k]) => k.replace(/[/.]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})(?![A-Z0-9/])`, "g");
const NTH_MAP = NTH_DICT.map(([k, v]) => [new RegExp(`^(?:${k.replace(/[/.]/g, "\\$&")})$`), v]);
function notamTh(text) {
  let t = String(text || "").toUpperCase().replace(/\s+/g, " ");
  t = t.replace(/(\d+(?:\.\d+)?)\s?(FT|FEET)\b/g, "$1 ฟุต").replace(/(\d+(?:\.\d+)?)\s?NM\b/g, "$1 ไมล์ทะเล").replace(/(\d+(?:\.\d+)?)\s?KM\b/g, "$1 กม.").replace(/(\d+(?:\.\d+)?)\s?M\b/g, "$1 เมตร")
    .replace(/\bFL\s?(\d{2,3})\b/g, "FL$1");
  t = t.replace(NTH_RE, w => { const e = NTH_MAP.find(([r]) => r.test(w)); return e ? e[1] : w; });
  return t.replace(/ {2,}/g, " ").replace(/ ([.,:])/g, "$1").trim();
}
const TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const thTime = d => { const l = new Date(d.getTime() + 7 * 3600e3); return `${l.getUTCDate()} ${TH_MON[l.getUTCMonth()]} ${l.getUTCFullYear()} ${String(l.getUTCHours()).padStart(2, "0")}:${String(l.getUTCMinutes()).padStart(2, "0")} น.`; };
function notamValidTh(n) { const v = notamValidity(n); if (!v) return ""; return `${thTime(v.from)} – ${v.perm ? "ถาวร" : thTime(v.to)} (เวลาไทย)`; }
function notamBodyHtml(n, big) {   // Thai decoding first, then the original NOTAM text (the authority)
  const th = notamTh(n.body), fs = big ? "text-[12px]" : "text-[11px]", utc = /\b\d{4}\s?-\s?\d{4}\b/.test(n.body) ? " • เวลาในข้อความเป็น UTC (ไทย = UTC+7)" : "";
  return `<div class="${fs} text-emerald-100 leading-snug rounded-lg px-1.5 py-1" style="background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.25)"><div class="text-[9px] text-emerald-400 font-semibold mb-0.5">ถอดความภาษาไทย (อัตโนมัติ — ยึดต้นฉบับ)${utc}</div>${esc(th)}</div>
    <div class="${fs} text-slate-300 leading-snug mono">${esc(n.body)}</div>`;
}
function notamPopup(n, inList) { const v = notamValidity(n), now = new Date(), st = !v ? "" : v.to < now ? "หมดอายุแล้ว" : v.from > now ? "ยังไม่เริ่ม" : "มีผลอยู่";
  return `<div class="text-xs space-y-1 ${inList ? "" : "max-w-[290px]"}">${inList ? "" : `<div class="flex justify-between gap-2 pb-1" style="border-bottom:1px solid rgba(148,163,184,.2)"><b class="mono">${esc(n.icao)} • ${esc(n.id)}</b><span class="text-amber-300 text-[10px]">${esc(n.category)}</span></div><div class="font-semibold">${esc(n.title)}</div>`}
    <div class="space-y-1${inList ? "" : " overflow-y-auto"}"${inList ? "" : ` style="max-height:var(--ntm-h)"`}>${notamBodyHtml(n)}<div class="text-[10px] text-sky-200">มีผล ${notamValidTh(n) || esc(n.valid)}${st ? ` <b class="${st === "มีผลอยู่" ? "text-emerald-300" : "text-slate-400"}">(${st})</b>` : ""}</div><div class="mono text-[10px] text-slate-500">VALID ${esc(n.valid)} UTC</div></div></div>`; }
// Popups on the main map auto-pan clear of the floating header / radar bar / FIR chip / side rail / HUD, which sit
// above the map and used to hide the top of a popup.
{ const adj = L.Popup.prototype._adjustPan;
  L.Popup.prototype._adjustPan = function () {
    if (this._map === map) { const r = map.getContainer().getBoundingClientRect(), box = el => el && !el.classList.contains("hidden") && el.offsetParent ? el.getBoundingClientRect() : null;
      let top = 10, left = 10, bottom = 10;
      document.querySelectorAll("body > header, #radar-bar, #ntm-fir").forEach(el => { const b = box(el); if (b) top = Math.max(top, b.bottom - r.top + 8); });
      const rail = box($("btn-zoom-in") && $("btn-zoom-in").parentElement); if (rail && rail.left - r.left < 40) left = Math.max(left, rail.right - r.left + 8);
      const hud = box($("hud")); if (hud && hud.height) bottom = Math.max(bottom, r.bottom - hud.top + 8);
      if (top + bottom < r.height - 120) { this.options.autoPanPaddingTopLeft = L.point(left, top); this.options.autoPanPaddingBottomRight = L.point(10, bottom); } }
    return adj.apply(this, arguments); }; }
// Tap on the map: every NOTAM shape under the finger, smallest first (big areas no longer hide the small ones).
let NSHAPES = [];
function notamsAt(ll) {
  const p = [ll.lat, ll.lng];
  return NSHAPES.filter(({ g }) => g.type === "circle" ? distNM(p[0], p[1], g.center[0], g.center[1]) <= g.r : g.type === "poly" ? inRing(p[0], p[1], g.pts) : g.pts.some((q, i) => i < g.pts.length - 1 && segDistNM(p, q, g.pts[i + 1]) <= g.r))
    .sort((a, b) => a.area - b.area).map(x => x.n);
}
function notamListPopup(ns) {
  if (ns.length === 1) return notamPopup(ns[0]);
  return `<div class="text-xs max-w-[300px]"><div class="pb-1 mb-1 font-semibold" style="border-bottom:1px solid rgba(148,163,184,.2)">NOTAM ที่จุดนี้ ${ns.length} รายการ <span class="text-slate-400 font-normal">(พื้นที่เล็กสุดก่อน)</span></div>
    <div class="space-y-1 overflow-y-auto" style="max-height:var(--ntm-h)">${ns.map((n, i) => { const st = SEV[n.severity] || SEV.info;
      return `<details class="ntm-li rounded-lg" style="border:1px solid ${st.s}55"${i === 0 ? " open" : ""}><summary class="px-1.5 py-1 cursor-pointer"><b class="mono" style="color:${st.t}">${esc(n.id)}</b> <span class="text-slate-200">${esc(n.title)}</span></summary><div class="px-1.5 pb-1.5">${notamPopup(n, true)}</div></details>`; }).join("")}</div></div>`;
}
const ntmPopW = () => Math.max(220, Math.min(320, map.getSize().x - 120));
// NOTAM shapes are not interactive: the map's click handler asks notamsAt() after airports / VORs / VFR points
// (PL.hit), so a NOTAM area no longer hides the airport and VOR symbols inside it.
const notamsHere = ll => map.hasLayer(L_notam) ? notamsAt(ll) : [];
function openNotamsAt(ll, ns = notamsHere(ll)) { if (!ns.length) return false; const { lat, lng } = ll;
  const foot = `<div class="flex items-center justify-between gap-2 pt-1.5 mt-1" style="border-top:1px solid rgba(148,163,184,.2)"><span class="mono text-[10px] text-cyan-300">${fmtLL(lat, lng)}</span><button onclick="addLL(${lat.toFixed(5)},${lng.toFixed(5)});map.closePopup()" class="btn btn-sm">+ เพิ่มจุดนี้</button></div>`;
  L.popup({ maxWidth: ntmPopW() }).setLatLng(ll).setContent(notamListPopup(ns).replace(/<\/div>\s*$/, foot + "</div>")).openOn(map); return true; }
window.ntmAt = (lat, lng) => openNotamsAt(L.latLng(lat, lng));
const notamHint = (lat, lon) => { const n = notamsHere(L.latLng(lat, lon)).length;   // line in airport / VOR popups
  return n ? `<button onclick="ntmAt(${lat},${lon})" class="w-full text-left text-[11px] text-amber-200 rounded-lg px-1.5 py-1 mt-1" style="background:rgba(245,165,36,.12);border:1px solid rgba(245,165,36,.4)">⚠ มี NOTAM ครอบจุดนี้ ${n} รายการ — แตะเพื่อดู</button>` : ""; };

function filteredNotams() {
  const icF = $("notam-icao-filter").value, caF = $("notam-cat-filter").value;
  const onRoute = new Set(routeNotamHits().map(h => h.n.id));
  return state.notams.filter(n => (icF === "ALL" || (icF === "ROUTE" ? onRoute.has(n.id) : n.icao === icF)) && (caF === "ALL" || n.category === caF));
}
function aeroNotamGroups(list) {   // { ICAO: [notams without own geometry] } for airports in the dataset
  const g = {}; list.forEach(n => { if (notamAero(n) && !notamGeom(n) && AIRPORTS.some(a => a.icao === n.icao)) (g[n.icao] ??= []).push(n); }); return g;
}
function aeroNotamPopup(icao, ns) {
  const ap = AIRPORTS.find(a => a.icao === icao), now = new Date();
  return `<div class="text-xs max-w-[300px]"><div class="pb-1 mb-1" style="border-bottom:1px solid rgba(148,163,184,.2)"><b class="mono">${esc(icao)}</b> ${esc(ap ? ap.nameTh : "")} — NOTAM สนามบิน ${ns.length} รายการ</div>
    <div class="space-y-1.5 overflow-y-auto" style="max-height:var(--ntm-h)">${ns.map(n => { const v = notamValidity(n), act = v && v.from <= now; return `<div><div class="mono text-[11px]"><b class="text-white">${esc(n.id)}</b> <span class="text-slate-400">${esc(n.valid)}</span>${act ? ' <span class="text-emerald-300">มีผลอยู่</span>' : ' <span class="text-slate-500">ยังไม่เริ่ม</span>'}</div>${notamBodyHtml(n)}</div>`; }).join("")}</div></div>`;
}
// NOTAM shapes are drawn on a canvas, not as hundreds of SVG paths (the live list has ~300 NOTAMs, most of them
// aerodrome obstacles with coordinates — SVG + a label per NOTAM made zooming stutter). They share the OSM canvas: a
// canvas only hit-tests its own shapes and swallows the tap otherwise, so a second canvas under it would be untappable. Labels ("▲ J1234/26") are
// only for area NOTAMs (aerodrome ones are counted on the airport's "N n" badge), only from NOTAM_TAG_Z (CSS hid
// them below it anyway) and only near the view — every marker is repositioned on each zoom, on screen or not.
const notamCanvas = osmCanvas, L_ntag = L.layerGroup(), NOTAM_TAG_Z = 9; let NTAGS = [];
function syncNotamTags() {
  const on = map.hasLayer(L_notam) && map.getZoom() >= NOTAM_TAG_Z;
  if (on !== map.hasLayer(L_ntag)) on ? L_ntag.addTo(map) : L_ntag.remove(); if (!on) return;
  const b = map.getBounds().pad(.5);
  NTAGS.forEach(t => { const want = b.contains(t.c), has = t.m && L_ntag.hasLayer(t.m);
    if (want && !has) (t.m = t.m || L.marker(t.c, { icon: t.icon, zIndexOffset: 250, interactive: false })).addTo(L_ntag);   // taps fall through to the map: airport / VOR first, then the NOTAM list
    else if (!want && has) L_ntag.removeLayer(t.m); });
}
map.on("zoomend moveend", syncNotamTags);
L_notam.on("add remove", () => setTimeout(syncNotamTags));
function renderNotamLayer() {
  L_notam.clearLayers(); L_ntag.clearLayers(); NTAGS = [];
  const list = filteredNotams(), R = { renderer: notamCanvas, interactive: false };
  Object.entries(aeroNotamGroups(list)).forEach(([icao, ns]) => { const ap = AIRPORTS.find(a => a.icao === icao), crit = ns.some(n => /\b(RWY|AD)\b[^.]*\b(CLSD|CLOSED)\b/.test(n.body));
    L.marker([ap.lat, ap.lon], { zIndexOffset: 300, icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="ntm-ad${crit ? " crit" : ""}">N ${ns.length}</div>` }) }).bindPopup(() => aeroNotamPopup(icao, ns), { maxWidth: 320 }).addTo(L_notam); });
  const areaOf = g => g.type === "circle" ? Math.PI * g.r * g.r : g.type === "line" ? g.pts.reduce((s, q, i) => i ? s + distNM(g.pts[i - 1][0], g.pts[i - 1][1], q[0], q[1]) : s, 0) * 2 * g.r
    : Math.abs(g.pts.reduce((s, q, i) => { const o = g.pts[(i + 1) % g.pts.length]; return s + q[1] * o[0] - o[1] * q[0]; }, 0)) / 2 * 3600 * Math.cos(g.center[0] * Math.PI / 180);
  NSHAPES = list.map(n => { const g = notamGeom(n); return g && { n, g, area: areaOf(g) }; }).filter(Boolean).sort((a, b) => b.area - a.area);   // big first = drawn underneath
  NSHAPES.forEach(({ n, g }) => {
    const st = SEV[n.severity] || SEV.info;
    if (g.type === "poly") L.polygon(g.pts, { ...R, color: st.s, weight: 1.6, dashArray: "5,4", fillColor: st.s, fillOpacity: st.op }).addTo(L_notam);
    else if (g.type === "line") { L.polyline(g.pts, { ...R, color: st.s, weight: 3, dashArray: "6,4" }).addTo(L_notam); g.pts.forEach(p => L.circle(p, { ...R, radius: g.r * 1852, color: st.s, weight: 1, dashArray: "3,4", fillOpacity: st.op * .5 }).addTo(L_notam)); }
    else L.circle(g.center, { ...R, radius: Math.max(.05, g.r) * 1852, color: st.s, weight: 1.5, dashArray: "5,4", fillColor: st.s, fillOpacity: st.op }).addTo(L_notam);
    if (!notamAero(n)) NTAGS.push({ c: L.latLng(g.center), pop: () => notamPopup(n), icon: L.divIcon({ className: "", html: `<div class="ntm-tag" style="display:inline-flex;padding:1px 5px;border-radius:5px;background:${st.bg};border:1.5px solid ${st.s};color:${st.t};font:700 9px 'IBM Plex Mono',monospace;white-space:nowrap">▲ ${esc(n.id)}</div>`, iconSize: [70, 16], iconAnchor: [35, 8] }) });
  });
  NWIDE = list.filter(notamWide); renderFirChip();
  syncNotamTags();
}
// FIR-wide NOTAMs (no place on the map): one chip under the radar bar, tap → list.
let NWIDE = [];
function renderFirChip() { const b = $("ntm-fir"); if (!b) return; const on = map.hasLayer(L_notam) && NWIDE.length;
  b.classList.toggle("hidden", !on); if (on) b.querySelector("span").textContent = `NOTAM ทั้ง FIR ${NWIDE.length}`; }
$("ntm-fir").addEventListener("click", () => { if (!NWIDE.length) return;
  L.popup({ maxWidth: ntmPopW() }).setLatLng(map.getCenter()).setContent(notamListPopup(NWIDE).replace("NOTAM ที่จุดนี้", "NOTAM ทั้ง FIR (ไม่มีพื้นที่เฉพาะ)").replace("(พื้นที่เล็กสุดก่อน)", "(แตะเพื่อดู)")).openOn(map); });
L_notam.on("add remove", () => setTimeout(renderFirChip));

// =========================================================================
// 4. ROUTE, NAVLOG (WIND TRIANGLE), PROFILE
// =========================================================================
function computeLegs() {
  const wind = i => legWindFor(i) || { dir: num(S.wdir), spd: num(S.wspd) };
  const { legs, totals } = FlightCalc.navlog(state.route, { tas: num(S.tas), burn: num(S.burn), varW: num(S.varW), t0: getEtd().getTime(), wind });
  legs.forEach((l, i) => { const w = wind(i), top = state.profile && state.profile.legMax[i];
    l.msa = top != null ? Math.ceil((top + 1000) / 100) * 100 : null; l.wdir = w.dir; l.wspd = w.spd; l.wForecast = !!legWindFor(i); });
  state.legs = legs; state.totals = totals; return legs;
}
function fuelPlan() {   // bad: why time and fuel cannot be worked out (text), else null — never call the fuel "enough" then
  const dest = state.route[state.route.length - 1], ap = AIRPORTS.find(a => a.icao === S.altn), b = state.totals.bad;
  const o = { burn: num(S.burn), tas: num(S.tas), trip: state.totals.trip || 0, taxi: num(S.taxi), contPct: num(S.cont), resMin: num(S.res), extra: num(S.extra), fob: num(S.fob), altnDist: ap && dest && num(S.tas) > 0 ? distNM(dest.lat, dest.lon, ap.lat, ap.lon) : 0 };
  return { ...o, ...FlightCalc.fuelPlan(o), bad: !b ? null : b.why === "tas" ? "ยังไม่ได้ใส่ TAS" : `ลมแรงเกินกว่าจะบินขา ${b.leg} ได้ด้วย TAS นี้ — ตรวจค่าลมและ TAS` };
}
function weightCalc() {
  const fp = fuelPlan(); return FlightCalc.weights({ bew: num(S.bew), crew: num(S.crew), pax: num(S.pax), cargo: num(S.cargo), fob: fp.fob, taxi: fp.taxi, trip: fp.trip, mtow: num(S.mtow) });
}

// ---- route undo / redo: every route change (add, insert, drag, delete, reorder, reverse, clear, import)
// goes through afterRouteChange, which records a snapshot ----
const RH = { past: [], future: [], cur: null, busy: false };
function routeHistRecord() {
  const snap = JSON.stringify(state.route);
  if (RH.cur == null) { RH.cur = snap; return; }
  if (snap === RH.cur || RH.busy) { RH.cur = snap; return; }
  RH.past.push(RH.cur); if (RH.past.length > 80) RH.past.shift(); RH.cur = snap; RH.future = [];
}
function updateUndoBtns() { $("btn-undo").disabled = !RH.past.length; $("btn-redo").disabled = !RH.future.length; }
function routeUndo(redo) {
  const from = redo ? RH.future : RH.past, to = redo ? RH.past : RH.future; if (!from.length) return;
  to.push(RH.cur); RH.cur = from.pop(); RH.busy = true; state.route = JSON.parse(RH.cur);
  if (state.fly.target > state.route.length - 1) state.fly.target = Math.max(1, state.route.length - 1);
  afterRouteChange(); RH.busy = false; if (state.fly.on) { fillFlyWp(); drawFlyStatic(); }
  toast(`${redo ? "ทำซ้ำ" : "ย้อนกลับ"}แล้ว — เส้นทาง ${state.route.length} จุด`);
}
function afterRouteChange() { routeHistRecord(); updateUndoBtns(); LS.set(K.route, state.route); state.profile = null; L_scan.clearLayers(); renderRoute(); scheduleProfile(); scheduleTerrainOverlay(); }

// Route editing lock: while locked, panning the map can never drag a waypoint or insert a point.
function routeEditable() { return S.routeLock === false; }
function renderRouteLock() {
  const open = S.routeLock === false, b = $("btn-route-lock");
  b.classList.toggle("on", open); b.setAttribute("aria-pressed", String(open));
  b.title = open ? "แก้ไขเส้นทางบนแผนที่: เปิด (ลากจุดได้) — แตะเพื่อล็อก" : "เส้นทางล็อกอยู่ — แตะเพื่อเปิดการลากแก้ไขบนแผนที่";
  $("route-lock-ic").innerHTML = `<i data-lucide="${open ? "lock-open" : "lock"}" class="w-[18px] h-[18px]"></i>`; lucide.createIcons();
  $("route-lock-label").textContent = `แก้ไขเส้นทาง: ${open ? "เปิด" : "ล็อก"}`;
}
function setRouteLock(lock) { S.routeLock = lock; saveS(); renderRouteLock(); renderRoute(); toast(lock ? "ล็อกเส้นทางแล้ว — เลื่อนแผนที่ได้โดยเส้นทางไม่ขยับ" : "เปิดแก้ไขเส้นทาง — ลากจุดเพื่อย้าย, ลากจุดกลางขาเพื่อแทรกจุด"); }

// ---- Magnetic snap: dragged route points / measure ends lock onto nearby map points ----
// Uses screen distance so it feels the same at every zoom; only snaps to layers that are visible.
const SNAP_PX = 30;
let snapRing = null;
function snapCandidates() {
  const on = id => { const el = $(id); return !el || el.checked; }, out = [];
  if (on("tg-airports")) AIRPORTS.forEach(a => out.push({ lat: a.lat, lon: a.lon, label: a.icao, key: "AP:" + a.icao }));
  if (on("tg-navaids")) VOR_STATIONS.forEach(v => out.push({ lat: v.lat, lon: v.lon, label: v.id, key: "VOR:" + v.id }));
  if (on("tg-vfr")) VFR_REPORTING_POINTS.forEach(p => out.push({ lat: p.lat, lon: p.lon, label: p.id, key: "VFR:" + p.id }));
  if (on("tg-cwp")) state.cwps.forEach((c, i) => out.push({ lat: c.lat, lon: c.lon, label: c.id, key: "CW:" + i }));
  if (typeof OSMD !== "undefined" && OSMD.heli && map.hasLayer(L_osmHeli)) OSMD.heli.forEach(h => out.push({ lat: h.lat, lon: h.lon, label: h.name && h.name !== "HELIPAD" ? "H " + h.name : "Helipad", heli: h }));
  return out;
}
function snapFind(ll, m = map) {
  const p = m.latLngToContainerPoint(ll), b = m.getBounds().pad(.1); let best = null, bd = SNAP_PX;
  for (const c of snapCandidates()) { if (!b.contains([c.lat, c.lon])) continue; const d = p.distanceTo(m.latLngToContainerPoint([c.lat, c.lon])) + (c.heli ? 10 : 0); if (d < bd) { bd = d; best = c; } }
  return best;
}
function snapWp(c) {   // snap target → route waypoint object
  if (c.key) return resolveKey(c.key);
  const nm = c.heli.name && c.heli.name !== "HELIPAD" ? c.heli.name : `H ${c.lat.toFixed(3)} ${c.lon.toFixed(3)}`, id = nm.slice(0, 24); return { id, name: id, lat: c.lat, lon: c.lon, elev: c.heli.tags.eleFt || 0, kind: "USR" };
}
// call from a marker's "drag" handler: moves the marker onto the target and returns it (or null)
function snapDrag(marker, m = map) {
  const raw = marker.getLatLng(), c = snapFind(raw, m), prev = marker._snap;
  marker._snap = c;
  if (c) { marker.setLatLng([c.lat, c.lon]);
    if (!snapRing || snapRing._map !== m) { if (snapRing) snapRing.remove(); snapRing = L.circleMarker([c.lat, c.lon], { radius: 16, color: "#22d3ee", weight: 3, fill: false, interactive: false, pane: m.getPane("measurePane") ? "measurePane" : "routePane" }).addTo(m).bindTooltip("", { permanent: true, direction: "top", offset: [0, -14], className: "snap-tip" }); }
    snapRing.setLatLng([c.lat, c.lon]).setTooltipContent("🧲 " + esc(c.label));
    if (!prev || prev.label !== c.label) { if (navigator.vibrate) navigator.vibrate(12); }
  } else snapEnd();
  return c;
}
function snapEnd() { if (snapRing) { snapRing.remove(); snapRing = null; } }

const RDRAG = { on: false, pending: false };   // a redraw during a drag would remove the dragged marker
function routeDragStart() { RDRAG.on = true; }
function routeDragEnd() { RDRAG.on = false; snapEnd(); }
// press on a leg + drag → insert a waypoint where the finger is released (with the magnetic snap);
// a tap without movement does nothing special (the map popup still opens)
function legDragStart(ev, i, line, a, b) {
  if (ev.button > 0 || RDRAG.on) return;
  const id = ev.pointerId, x0 = ev.clientX, y0 = ev.clientY; let ghost = null, pts = 1;
  map.dragging.disable();   // runs before Leaflet's own listener on the map container, so the map does not pan
  const cpt = e => { const r = map.getContainer().getBoundingClientRect(); return map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]); };
  const move = e => {
    if (e.pointerId !== id) { pts++; return end(e, true); }   // a second finger: pinch-zoom wins
    if (!ghost) { if (Math.hypot(e.clientX - x0, e.clientY - y0) < 8) return; routeDragStart();
      ghost = L.marker(cpt(e), { pane: "routeMkPane", zIndexOffset: 900, interactive: false, icon: L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="wp-num" style="background:#f5a524;color:#1a1205">+</div>` }) }).addTo(map); }
    ghost.setLatLng(cpt(e)); snapDrag(ghost); const p = ghost.getLatLng(); line.setLatLngs([[a.lat, a.lon], [p.lat, p.lng], [b.lat, b.lon]]);
  };
  const end = (e, cancel) => {
    document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
    map.dragging.enable();
    if (!ghost) {   // a plain tap on the line: behave like a tap on the map (waypoint / info popup)
      if (!cancel) { const ll = cpt(e), r = map.getContainer().getBoundingClientRect(), cp0 = L.point(e.clientX - r.left, e.clientY - r.top);
        setTimeout(() => { if (!map._popup || !map.hasLayer(map._popup)) map.fire("click", { latlng: ll, containerPoint: cp0, layerPoint: map.containerPointToLayerPoint(cp0), originalEvent: e }); }, 60); }
      return; }
    const sn = !cancel && ghost._snap && snapWp(ghost._snap), p = ghost.getLatLng(); ghost.remove(); routeDragEnd();
    if (cancel) { renderRoute(); return; }
    state.route.splice(i + 1, 0, sn || { id: `WPT${state.route.length + 1}`, name: "", lat: p.lat, lon: p.lng, elev: 0, kind: "USR" }); afterRouteChange();
    toast(sn ? `🧲 แทรก ${sn.id} เข้าเส้นทาง` : `แทรกจุดบินใหม่ที่ขา ${i + 1} แล้ว`);
  };
  const up = e => { if (e.pointerId === id) end(e, e.type === "pointercancel"); };
  document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
}
function renderRoute() {
  if (RDRAG.on) { RDRAG.pending = true; computeLegs(); return; }
  RDRAG.pending = false;
  computeLegs();
  L_route.clearLayers();
  const r = state.route, lines = [], edit = routeEditable();
  for (let i = 0; i < r.length - 1; i++) {
    const a = r[i], b = r[i + 1];
    const active = navActive() && !state.fly.dto && i + 1 === state.fly.target;
    L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: "#000", weight: active ? 9 : 7.5, opacity: .35, pane: "routePane", interactive: false }).addTo(L_route);
    lines.push(L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: active ? "#f472b6" : "#f5a524", weight: active ? 6 : 4.5, opacity: .95, pane: "routePane" }).addTo(L_route));
    const leg = state.legs[i];
    const mid = [(a.lat + b.lat) / 2, (a.lon + b.lon) / 2];
    if (!edit) {   // locked: no drag handle, but keep the leg's heading / distance label
      if (leg) L.marker(mid, { pane: "routeMkPane", interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({ className: "", html: `<div style="transform:translate(-50%,-50%);display:inline-block;white-space:nowrap"><span class="lbl-tag" style="color:#fde68a;font-size:10px">${pad3(leg.mh)}° ${leg.dist.toFixed(1)}NM</span></div>`, iconSize: [0, 0], iconAnchor: [0, 0] }) }).addTo(L_route);
      continue;
    }
    // wide invisible band over the leg: press anywhere on the line and drag to insert a point there
    const hit = L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { pane: "routePane", weight: 26, opacity: 0, interactive: true, className: "route-hit" }).addTo(L_route);
    if (hit._path) hit._path.addEventListener("pointerdown", ev => legDragStart(ev, i, lines[i], a, b));
    const h = L.marker(mid, { draggable: true, pane: "routeMkPane", zIndexOffset: 500, icon: L.divIcon({ className: "", html: `<div style="display:flex;align-items:center;gap:3px;white-space:nowrap;transform:translate(-9px,-9px)"><div style="width:18px;height:18px;border-radius:999px;background:#060a13;border:2px solid #f5a524;color:#f5a524;display:flex;align-items:center;justify-content:center;font:700 12px sans-serif;cursor:grab">+</div><span class="lbl-tag" style="color:#fde68a;font-size:10px">${pad3(leg.mh)}° ${leg.dist.toFixed(1)}NM</span></div>`, iconSize: [18, 18], iconAnchor: [0, 0] }) }).addTo(L_route);
    h.on("dragstart", () => { h._snap = null; routeDragStart(); });
    h.on("drag", e => { snapDrag(e.target); const p = e.target.getLatLng(); lines[i].setLatLngs([[a.lat, a.lon], [p.lat, p.lng], [b.lat, b.lon]]); });
    h.on("dragend", e => { routeDragEnd(); const sn = e.target._snap && snapWp(e.target._snap), p = e.target.getLatLng();
      r.splice(i + 1, 0, sn || { id: `WPT${r.length + 1}`, name: "", lat: p.lat, lon: p.lng, elev: 0, kind: "USR" }); afterRouteChange(); toast(sn ? `🧲 แทรก ${sn.id} เข้าเส้นทาง` : "แทรกจุดบินใหม่แล้ว"); });
  }
  r.forEach((w, idx) => {
    const icon = L.divIcon({ className: "", html: `<div style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;cursor:${edit ? "grab" : "pointer"};transform:translate(-11px,-11px)"><div class="wp-num">${idx + 1}</div><span class="lbl-tag" style="color:#fff;border:1px solid #f5a524;font-size:10px;line-height:16px">${esc(w.id)}</span></div>`, iconSize: [22, 22], iconAnchor: [0, 0] });
    const m = L.marker([w.lat, w.lon], { icon, draggable: edit, pane: "routeMkPane", zIndexOffset: 600 }).addTo(L_route);
    m.bindPopup(() => `<div class="text-xs space-y-1.5"><b>WP ${idx + 1}: ${esc(w.id)}</b><div class="mono text-[11px] text-cyan-300">${fmtLL(w.lat, w.lon)}</div>${(ap => ap ? `<div class="mono text-[11px] font-bold text-amber-300">ELEV ${fmt(ap.elev)} ft (AIP)</div>` : elevDiv(w.lat, w.lon))(AIRPORTS.find(a => a.icao === w.id))}<div class="mono text-[11px] text-sky-300">${vorFixStr(w.lat, w.lon)}</div><div class="flex gap-1"><button onclick="editRouteWp(${idx})" class="btn btn-sm flex-1 text-amber-300">แก้ไข</button><button onclick="saveRouteWp(${idx})" class="btn btn-sm flex-1">บันทึก WP</button><button onclick="removeWp(${idx})" class="btn btn-sm btn-red">ลบ</button></div></div>`);
    m.on("dragstart", () => { m._snap = null; routeDragStart(); });
    m.on("drag", e => { snapDrag(e.target); const p = e.target.getLatLng(); if (lines[idx - 1]) lines[idx - 1].setLatLngs([[r[idx - 1].lat, r[idx - 1].lon], [p.lat, p.lng]]); if (lines[idx]) lines[idx].setLatLngs([[p.lat, p.lng], [r[idx + 1].lat, r[idx + 1].lon]]); });
    m.on("dragend", e => { routeDragEnd(); const sn = e.target._snap && snapWp(e.target._snap);
      if (sn) { r[idx] = sn; afterRouteChange(); toast(`🧲 ย้าย WP ${idx + 1} ไปที่ ${sn.id}`); return; }
      const p = e.target.getLatLng(); w.lat = p.lat; w.lon = p.lng; if (w.kind !== "USR" && w.kind !== "CW") { w.kind = "USR"; w.id = w.id + "*"; } afterRouteChange(); });
  });

  $("route-list").innerHTML = r.length ? r.map((w, i) => { const l = state.legs[i - 1], tas = num(S.tas) > 0;
      const info = l ? `↳ MH <b>${pad3(l.mh)}°</b> • ${l.dist.toFixed(1)} NM${tas && l.gs > 0 ? ` • ${hhmm(l.h)}` : ""}${num(S.burn) > 0 && l.gs > 0 ? ` • ${fmt(l.fuel)} lb` : ""}${l.msa ? ` • MSA ${fmt(l.msa)}` : ""}${l.wForecast ? ` • ลม ${pad3(l.wdir)}/${l.wspd}` : ""}` : `จุดเริ่มต้น • ${fmtLL(w.lat, w.lon)}`;
      return `<div class="flex items-center gap-2 bg-[#070b14] border border-[#1c2638] rounded-xl px-2 py-1.5">
      <span class="wp-num !w-6 !h-6 shrink-0">${i + 1}</span>
      <button type="button" class="min-w-0 flex-1 text-left" data-goto="${i}" title="แสดงบนแผนที่"><div class="text-[13px] font-semibold text-white truncate mono">${esc(w.id)} <span class="text-slate-400 font-normal text-[11px]">${esc(w.name && w.name !== w.id ? w.name : "")}</span></div><div class="leg-info leading-snug">${info}</div></button>
      <button data-mv="${i}" data-d="-1" class="btn btn-sm !px-1.5" ${i === 0 ? "disabled" : ""} aria-label="เลื่อนขึ้น">↑</button><button data-mv="${i}" data-d="1" class="btn btn-sm !px-1.5" ${i === r.length - 1 ? "disabled" : ""} aria-label="เลื่อนลง">↓</button><button data-rm="${i}" class="btn btn-sm btn-red !px-2" aria-label="ลบ">✕</button></div>`; }).join("")
    : `<div class="rounded-xl p-3 space-y-2" style="border:1px dashed var(--line)"><div class="text-[13px] text-slate-200 font-semibold">เริ่มวางแผนบินใน 3 ขั้นตอน</div>
        <button type="button" class="qs-row" data-qs="perf"><span class="wp-num !w-6 !h-6">1</span>เลือกแบบเฮลิคอปเตอร์ (TAS / อัตราสิ้นเปลือง)</button>
        <button type="button" class="qs-row" data-qs="search"><span class="wp-num !w-6 !h-6">2</span>ค้นหาจุดบิน — ICAO, ชื่อสนามบิน, VOR, VFR point</button>
        <button type="button" class="qs-row" data-qs="tap"><span class="wp-num !w-6 !h-6">3</span>หรือแตะแผนที่เพื่อเพิ่มจุด แล้วดูบรีฟก่อนบิน</button></div>`;

  updateNeeds();
  const L2 = state.legs;
  $("navlog-tbody").innerHTML = L2.length ? L2.map(l => `<tr>
      <td class="py-1.5 px-1 text-slate-200 whitespace-nowrap">${esc(l.a.id)}<span class="text-slate-500">→</span>${esc(l.b.id)}</td>
      <td class="px-1 text-right text-slate-300">${pad3(l.tc)}</td>
      <td class="px-1 text-right text-amber-300 font-semibold" title="WCA ${l.wca >= 0 ? "+" : ""}${l.wca.toFixed(0)}°">${pad3(l.mh)}</td>
      <td class="px-1 text-right text-white">${l.dist.toFixed(1)}</td>
      <td class="px-1 text-right">${l.gs > 0 ? Math.round(l.gs) : "--"}</td>
      <td class="px-1 text-right text-emerald-300">${hhmm(l.h)}</td>
      <td class="px-1 text-right text-slate-300">${l.h > 0 ? ict(l.eta) : "--"}</td>
      <td class="px-1 text-right text-sky-300">${l.fuel ? fmt(l.fuel) : "--"}</td>
      <td class="px-1 text-right ${l.msa && num(S.alt) && l.msa > num(S.alt) ? "text-rose-400 font-bold" : "text-slate-300"}">${l.msa ? fmt(l.msa) : "…"}</td></tr>`).join("")
    : `<tr><td colspan="9" class="py-3 text-center text-slate-500 font-sans">เพิ่มอย่างน้อย 2 จุดเพื่อคำนวณ</td></tr>`;

  const T = state.totals, fp = fuelPlan();
  $("tot-dist").textContent = `${T.dist.toFixed(1)} NM`;
  $("tot-ete").textContent = hhmm(T.h);
  $("tot-fuel").textContent = T.trip ? `${fmt(T.trip)} lb` : "--";
  $("tot-eta").textContent = T.h > 0 ? ict(T.eta) : "--:--";
  $("sum-dist").textContent = `${T.dist.toFixed(1)} NM`;
  $("sum-ete").textContent = hhmm(T.h);
  $("sum-fuel").textContent = T.trip ? `${fmt(T.trip)}` : "--";
  $("sum-eta").textContent = T.h > 0 ? ict(T.eta) : "--:--";
  $("hdr-route").textContent = r.length ? r.map(w => w.id).join(" › ") : "ยังไม่มีเส้นทาง";
  $("hdr-dist").textContent = `${T.dist.toFixed(1)} NM`;
  $("hdr-ete").textContent = hhmm(T.h);
  $("hdr-fuel").textContent = T.trip ? `${fmt(T.trip)} lb` : "--";
  const bn = $("fuel-status-banner");
  if (L2.length && num(S.burn) > 0 && num(S.fob) > 0) {
    bn.classList.remove("hidden");
    const ok = !fp.bad && fp.margin >= 0;
    bn.className = `text-[12px] rounded-xl px-2.5 py-2 border ${ok ? "bg-emerald-950/30 border-emerald-500/40 text-emerald-300" : "bg-rose-950/40 border-rose-500/50 text-rose-300"}`;
    bn.textContent = fp.bad ? `คำนวณน้ำมันไม่ได้: ${fp.bad}` : ok ? `เชื้อเพลิงพอ: ต้องการ ${fmt(fp.req)} lb (รวมสำรอง) • FOB ${fmt(fp.fob)} lb • เหลือเกิน ${fmt(fp.margin)} lb` : `เชื้อเพลิงไม่พอ: ต้องการ ${fmt(fp.req)} lb แต่มี ${fmt(fp.fob)} lb — ขาด ${fmt(-fp.margin)} lb`;
  } else bn.classList.add("hidden");

  renderFuelTab(); renderBrief(); drawProfile();
  if ($("notam-icao-filter").value === "ROUTE") renderNotams();
  if (navActive()) updateFly();
}

window.removeWp = i => { state.route.splice(i, 1); map.closePopup(); afterRouteChange(); };
window.saveRouteWp = i => { const w = state.route[i]; if (!w) return; upsertCwp(w.id, w.lat, w.lon); map.closePopup(); toast(`บันทึก ${w.id} แล้ว`); };

$("route-list").addEventListener("click", e => {
  const q = e.target.closest("[data-qs]"); if (q) { const k = q.dataset.qs; if (k === "perf") { $("s-preset").scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => $("s-preset").focus(), 350); } else if (k === "search") $("wp-search").focus(); else setAddMode(true); return; }
  const gt = e.target.closest("[data-goto]"); if (gt) { const w = state.route[+gt.dataset.goto]; if (w) { map.flyTo([w.lat, w.lon], Math.max(map.getZoom(), 11)); if (!isLg()) setSheet("peek"); } return; }
  const mv = e.target.closest("[data-mv]"), rm = e.target.closest("[data-rm]");
  if (mv) { const i = +mv.dataset.mv, j = i + +mv.dataset.d; if (j < 0 || j >= state.route.length) return; [state.route[i], state.route[j]] = [state.route[j], state.route[i]]; afterRouteChange(); }
  if (rm) { state.route.splice(+rm.dataset.rm, 1); afterRouteChange(); }
});

// ---- terrain profile (Open-Meteo elevation, 100 samples) ----
let profTimer = null, profReq = 0;
function scheduleProfile() { clearTimeout(profTimer); if (state.route.length < 2) { state.profile = null; drawProfile(); return; } $("profile-status").textContent = "กำลังโหลด..."; profTimer = setTimeout(loadProfile, 500); }
async function loadProfile() {
  const r = state.route; if (r.length < 2) return; const id = ++profReq;
  const legD = []; let tot = 0; for (let i = 0; i < r.length - 1; i++) { const d = distNM(r[i].lat, r[i].lon, r[i + 1].lat, r[i + 1].lon); legD.push(d); tot += d; }
  // sample every ~0.05 NM (≈90 m) along the route on 38 m DEM pixels; Open-Meteo (90 m) as fallback
  const N = Math.max(100, Math.min(2500, Math.ceil(tot / .05))), samples = [];
  for (let k = 0; k < N; k++) {
    let d = tot * k / (N - 1), i = 0, acc = 0; while (i < legD.length - 1 && acc + legD[i] < d) { acc += legD[i]; i++; }
    const f = legD[i] ? Math.min(1, (d - acc) / legD[i]) : 0;
    samples.push({ d, leg: i, lat: r[i].lat + (r[i + 1].lat - r[i].lat) * f, lon: r[i].lon + (r[i + 1].lon - r[i].lon) * f });
  }
  try {
    let src = "SRTM 30 m";
    try { const el = await Promise.all(samples.map(s => demElevFt(s.lat, s.lon, 12))); if (id !== profReq) return; samples.forEach((s, k) => s.elev = Math.max(0, Math.round(el[k]))); }
    catch (_) {
      src = "Open-Meteo 90 m"; const step = Math.ceil(N / 100), sub = samples.filter((_, k) => k % step === 0);
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${sub.map(s => s.lat.toFixed(4)).join(",")}&longitude=${sub.map(s => s.lon.toFixed(4)).join(",")}`;
      const res = await fetch(url); if (!res.ok) throw new Error(res.status); const data = await res.json(); if (id !== profReq) return;
      samples.forEach((s, k) => s.elev = Math.max(0, Math.round((data.elevation[Math.min(data.elevation.length - 1, Math.floor(k / step))] || 0) * 3.28084)));
    }
    state.profileSrc = src;
    const legMax = legD.map((_, i) => Math.max(0, ...samples.filter(s => s.leg === i).map(s => s.elev)));
    r.forEach(w => { if (w.kind === "USR" || w.kind === "CW" || w.kind === "VFR") { const s = samples.reduce((b, x) => Math.abs(x.lat - w.lat) + Math.abs(x.lon - w.lon) < Math.abs(b.lat - w.lat) + Math.abs(b.lon - w.lon) ? x : b); w.elev = s.elev; } });
    state.profile = { samples, legMax, tot };
    $("profile-status").textContent = `${state.profileSrc} • ${N} จุด`;
    renderRoute();
  } catch (e) { if (id === profReq) $("profile-status").textContent = "โหลดข้อมูลความสูงไม่ได้ (ออฟไลน์?)"; }
}
function drawProfile() {
  const c = $("profile-canvas"); const W = c.clientWidth, H = c.clientHeight; if (!W) return;
  const dpr = window.devicePixelRatio || 1; c.width = W * dpr; c.height = H * dpr; const g = c.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
  const P = state.profile, alt = num(S.alt);
  const setStat = (a, b, cc) => { $("pf-max").textContent = a; $("pf-clear").textContent = b; $("pf-msa").textContent = cc; };
  if (!P) { g.fillStyle = "#64748b"; g.font = "12px 'IBM Plex Sans Thai'"; g.textAlign = "center"; g.fillText(state.route.length < 2 ? "เพิ่มเส้นทางเพื่อดูโปรไฟล์" : "กำลังคำนวณ...", W / 2, H / 2); setStat("--", "--", "--"); return; }
  const maxE = Math.max(...P.samples.map(s => s.elev)); const top = Math.max(maxE, alt, 500) * 1.18;
  const pl = 38, pr = 8, pt = 10, pb = 18, x = d => pl + (W - pl - pr) * d / (P.tot || 1), y = e => pt + (H - pt - pb) * (1 - e / top);
  g.strokeStyle = "rgba(148,163,184,.12)"; g.fillStyle = "#64748b"; g.font = "10px 'IBM Plex Mono'"; g.textAlign = "right";
  const step = top > 8000 ? 2000 : top > 3000 ? 1000 : 500;
  for (let e = 0; e <= top; e += step) { g.beginPath(); g.moveTo(pl, y(e)); g.lineTo(W - pr, y(e)); g.stroke(); g.fillText(e >= 1000 ? (e / 1000) + "k" : e, pl - 4, y(e) + 3); }
  g.beginPath(); g.moveTo(x(0), y(0)); P.samples.forEach(s => g.lineTo(x(s.d), y(s.elev))); g.lineTo(x(P.tot), y(0)); g.closePath();
  const grad = g.createLinearGradient(0, pt, 0, H - pb); grad.addColorStop(0, "#b45309"); grad.addColorStop(1, "#1a2e05"); g.fillStyle = grad; g.fill();
  g.strokeStyle = "#fbbf24"; g.lineWidth = 1.2; g.beginPath(); P.samples.forEach((s, i) => i ? g.lineTo(x(s.d), y(s.elev)) : g.moveTo(x(s.d), y(s.elev))); g.stroke(); g.lineWidth = 1;
  if (alt > 0) { const bw = Math.max(1, (W - pl - pr) / P.samples.length + .5);
    P.samples.forEach(s => { if (s.elev > alt - 1000) { g.fillStyle = s.elev > alt - 500 ? "rgba(239,68,68,.85)" : "rgba(250,204,21,.7)"; g.fillRect(x(s.d) - bw / 2, y(s.elev), bw, y(0) - y(s.elev)); } });
    g.strokeStyle = "#38bdf8"; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(pl, y(alt)); g.lineTo(W - pr, y(alt)); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
    g.fillStyle = "#7dd3fc"; g.textAlign = "left"; g.fillText(`${fmt(alt)} ft`, pl + 4, y(alt) - 4); }
  let acc = 0; g.textAlign = "center"; g.fillStyle = "#fde68a";
  state.route.forEach((w, i) => { if (i > 0) acc += distNM(state.route[i - 1].lat, state.route[i - 1].lon, w.lat, w.lon); const xx = x(acc); g.strokeStyle = "rgba(245,165,36,.4)"; g.beginPath(); g.moveTo(xx, pt); g.lineTo(xx, H - pb); g.stroke(); if (W > 360 || i === 0 || i === state.route.length - 1) g.fillText(w.id.slice(0, 7), Math.min(W - 20, Math.max(pl + 14, xx)), H - 5); });
  const clear = alt > 0 ? alt - maxE : null, msa = Math.ceil((maxE + 1000) / 100) * 100;
  setStat(`${fmt(maxE)} ft`, clear == null ? "--" : `${fmt(clear)} ft`, `${fmt(msa)} ft`);
  $("pf-clear").className = clear != null && clear < 500 ? "!text-rose-400" : clear != null && clear < 1000 ? "!text-amber-300" : "!text-emerald-300";
}
new ResizeObserver(() => drawProfile()).observe($("profile-canvas"));

// ---- terrain hazard overlay ----
// ---- Terrain clearance (AWS Terrain Tiles, "terrarium" PNG = SRTM ~30 m over Thailand) ----
// Elevation is decoded on the device per pixel: elev_m = R*256 + G + B/256 - 32768. Areas where
// (planned cruise altitude - terrain) < 500 ft are shaded red, 500–1,000 ft yellow.
const DEM_URL = (z, x, y) => `https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${x}/${y}.png`;
const DEM_CACHE = new Map();
function demTile(z, x, y) {
  const n = 2 ** z; x = ((x % n) + n) % n; const key = `${z}/${x}/${y}`;
  if (DEM_CACHE.has(key)) return DEM_CACHE.get(key);
  const p = new Promise((res, rej) => {
    const img = new Image(); img.crossOrigin = "anonymous";
    img.onload = () => { try { const c = document.createElement("canvas"); c.width = c.height = 256; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, 256, 256).data, e = new Float32Array(65536); for (let i = 0, j = 0; i < d.length; i += 4, j++) e[j] = Math.max(0, d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768); res(e); } catch (err) { rej(err); } };
    img.onerror = () => rej(new Error("dem"));
    img.src = DEM_URL(z, x, y);
  });
  p.catch(() => DEM_CACHE.delete(key));
  DEM_CACHE.set(key, p); if (DEM_CACHE.size > 400) DEM_CACHE.delete(DEM_CACHE.keys().next().value);
  return p;
}
async function demElevFt(lat, lon, z = 12) {   // nearest-pixel elevation in feet (≈38 m pixels at z12)
  const n = 2 ** z, xf = (lon + 180) / 360 * n, r = toRad(lat), yf = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  const e = await demTile(z, Math.floor(xf), Math.floor(yf));
  const px = Math.min(255, Math.floor((xf % 1) * 256)), py = Math.min(255, Math.floor((yf % 1) * 256));
  return e[py * 256 + px] * 3.28084;
}
const TerrainLayer = L.GridLayer.extend({
  createTile(c, done) {
    if (TW.ok) { const n = 2 ** c.z, alt = num(S.alt); if (alt <= 0) { const t = document.createElement("canvas"); t.width = t.height = 256; setTimeout(() => done(null, t)); return t; }
      return workerTile({ kind: "terr", url: DEM_URL(c.z, ((c.x % n) + n) % n, c.y), alt, rad: c.z < 9 ? 2 : c.z < 11 ? 1 : 0 }, done); }
    const tile = document.createElement("canvas"); tile.width = tile.height = 256;
    demTile(c.z, c.x, c.y).then(src => {
      const alt = num(S.alt); if (alt <= 0) return done(null, tile);
      // at low zoom each pixel averages a large area and smooths peaks away: take the local maximum
      // (3x3 below zoom 11, 5x5 below zoom 9) so a ridge is never shown greener than it is
      const rad = c.z < 9 ? 2 : c.z < 11 ? 1 : 0; let e = src;
      if (rad) { e = new Float32Array(65536); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { let m = 0; for (let dy = -rad; dy <= rad; dy++) { const yy = Math.min(255, Math.max(0, y + dy)); for (let dx = -rad; dx <= rad; dx++) { const v = src[yy * 256 + Math.min(255, Math.max(0, x + dx))]; if (v > m) m = v; } } e[y * 256 + x] = m; } }
      const g = tile.getContext("2d"), img = g.createImageData(256, 256), p = img.data, red = alt - 500, yel = alt - 1000;
      for (let i = 0; i < 65536; i++) { const ft = e[i] * 3.28084, o = i * 4; if (ft > red) { p[o] = 239; p[o + 1] = 68; p[o + 2] = 68; p[o + 3] = 135; } else if (ft > yel) { p[o] = 250; p[o + 1] = 204; p[o + 2] = 21; p[o + 3] = 105; } }
      g.putImageData(img, 0, 0); done(null, tile);
    }).catch(() => done(null, tile));
    return tile;
  }
});
const terrOpts = () => ({ ...SMOOTH_GRID, pane: "terrainPane", maxNativeZoom: 13, minZoom: 5, maxZoom: 19, opacity: 1, attribution: "Terrain: AWS Terrain Tiles (SRTM)" });
let terrLayer = null, terrRedrawT = null;
function scheduleTerrainOverlay() {
  clearTimeout(terrRedrawT);
  terrRedrawT = setTimeout(() => {
    const on = $("tg-terrain").checked && num(S.alt) > 0;
    if (!on) { if (terrLayer) { map.removeLayer(terrLayer); terrLayer = null; } if (FM.terr) { FM.map && FM.map.removeLayer(FM.terr); FM.terr = null; } return; }
    const altChanged = scheduleTerrainOverlay.alt !== num(S.alt); scheduleTerrainOverlay.alt = num(S.alt);
    if (!terrLayer) terrLayer = new TerrainLayer(terrOpts()).addTo(map); else if (altChanged) terrLayer.redraw();
    if (FM.map) { if (!FM.terr) { if (!FM.map.getPane("terrainPane")) FM.map.createPane("terrainPane").style.zIndex = 350; FM.terr = new TerrainLayer(terrOpts()).addTo(FM.map); } else if (altChanged) FM.terr.redraw(); }
  }, 400);
}

// =========================================================================
// 5. FUEL / WEIGHT TAB
// =========================================================================
function bar(val, max, color) { const p = max > 0 ? Math.min(100, val / max * 100) : 0; return `<div class="h-2.5 rounded-full overflow-hidden" style="background:rgba(148,163,184,.15)"><div class="h-full rounded-full" style="width:${p}%;background:${color}"></div></div>`; }
function renderFuelTab() {
  const fp = fuelPlan(), ap = AIRPORTS.find(a => a.icao === S.altn), burn = num(S.burn);
  const row = (k, v, sub, cls = "") => `<div class="flex items-baseline justify-between py-1.5 border-b border-[#1c2638] ${cls}"><span>${k}${sub ? ` <span class="text-[11px] text-slate-500">${sub}</span>` : ""}</span><span class="mono">${fmt(v)} lb <span class="text-slate-500 text-[11px]">${burn > 0 ? hhmm(v / burn) : ""}</span></span></div>`;
  if (fp.bad && burn > 0) $("fuel-plan").innerHTML = `<p class="text-[12.5px] text-rose-300">คำนวณน้ำมันไม่ได้: ${fp.bad}</p>`;
  else $("fuel-plan").innerHTML = (num(S.burn) > 0 ? `
    ${row("Start / Taxi / Hover", fp.taxi)}
    ${row("Trip fuel", fp.trip, state.legs.length ? `${state.totals.dist.toFixed(1)} NM` : "ยังไม่มีเส้นทาง")}
    ${row("Contingency", fp.cont, `${num(S.cont)}% ของ trip`)}
    ${row("Alternate", fp.altn, ap ? `${ap.icao} ${fp.altnDist.toFixed(0)} NM` : "ไม่ได้เลือก")}
    ${row("Final reserve", fp.reserve, `${num(S.res)} นาที`)}
    ${row("Extra", fp.extra)}
    <div class="flex items-baseline justify-between py-2 font-semibold text-white"><span>ต้องการขั้นต่ำ</span><span class="mono text-[16px]">${fmt(fp.req)} lb</span></div>
    <div class="flex items-baseline justify-between pb-1"><span>FOB</span><span class="mono text-[16px] text-sky-300">${fmt(fp.fob)} lb <span class="text-[11px] text-slate-400">(${(fp.fob * 0.4536).toFixed(0)} kg)</span></span></div>
    ${bar(fp.req, Math.max(fp.fob, fp.req, num(S.cap)), fp.margin >= 0 ? "#22c55e" : "#ef4444")}
    <div class="grid grid-cols-3 gap-1.5 mt-2">
      <div class="stat"><span>ส่วนเกิน</span><b class="${fp.margin >= 0 ? "!text-emerald-300" : "!text-rose-400"}">${fp.margin >= 0 ? "+" : ""}${fmt(fp.margin)}</b></div>
      <div class="stat"><span>Endurance</span><b>${hhmm(fp.endur)}</b></div>
      <div class="stat"><span>เหลือเมื่อถึง</span><b>${fmt(fp.landFuel)}</b></div>
    </div>` : `<p class="text-[12px] text-slate-400">ใส่อัตราสิ้นเปลืองในแท็บแผนบินก่อน</p>`);
  const w = weightCalc();
  $("wb-out").innerHTML = w.mtow > 0 && num(S.bew) > 0 ? `
    <div class="grid grid-cols-3 gap-1.5">
      <div class="stat"><span>Zero fuel wt</span><b>${fmt(w.zfw)}</b></div>
      <div class="stat"><span>Takeoff wt</span><b class="${w.margin >= 0 ? "" : "!text-rose-400"}">${fmt(w.tow)}</b></div>
      <div class="stat"><span>Landing wt</span><b>${fp.bad ? "--" : fmt(w.lw)}</b></div>
    </div>
    <div class="mt-2 flex justify-between text-[12px]"><span class="text-slate-400">TOW / MTOW ${fmt(w.mtow)} lb</span><span class="mono ${w.margin >= 0 ? "text-emerald-300" : "text-rose-400"}">${w.margin >= 0 ? "เหลือ " + fmt(w.margin) : "เกิน " + fmt(-w.margin)} lb</span></div>
    ${bar(w.tow, w.mtow, w.margin >= 0 ? (w.margin < w.mtow * .03 ? "#f5a524" : "#22c55e") : "#ef4444")}
    <p class="text-[12px] text-slate-300 mt-2">เติมน้ำมันได้สูงสุดตาม MTOW: <b class="mono text-amber-300">${fmt(Math.max(0, Math.min(w.maxFuel, num(S.cap) || Infinity)))} lb</b></p>`
    : `<p class="text-[12px] text-slate-400">ใส่ BEW และ MTOW เพื่อคำนวณ</p>`;
}

// =========================================================================
// 6. BRIEFING: GO/NO-GO, SUN, NOTAM ON ROUTE, WX
// =========================================================================
function routeNotamHits() {
  const r = state.route; if (r.length < 1) return [];
  const pts = [];
  if (r.length === 1) pts.push({ p: [r[0].lat, r[0].lon], leg: 0 });
  for (let i = 0; i < r.length - 1; i++) { const d = distNM(r[i].lat, r[i].lon, r[i + 1].lat, r[i + 1].lon), n = Math.max(1, Math.ceil(d / .5)); for (let k = 0; k <= n; k++) pts.push({ p: [r[i].lat + (r[i + 1].lat - r[i].lat) * k / n, r[i].lon + (r[i + 1].lon - r[i].lon) * k / n], leg: i }); }
  const hits = [], etd = getEtd(), eta = state.totals.eta || new Date(etd.getTime() + 3600e3);
  for (const n of state.notamsAll) {
    const g = notamGeom(n); if (!g) continue; let best = Infinity, leg = 0, inside = false;
    for (const s of pts) {
      let d;
      if (g.type === "circle") d = distNM(s.p[0], s.p[1], g.center[0], g.center[1]) - g.r;
      else if (g.type === "poly") d = polyDistNM(s.p, g.pts);
      else { d = Infinity; for (let i = 0; i < g.pts.length - 1; i++) d = Math.min(d, segDistNM(s.p, g.pts[i], g.pts[i + 1])); d -= g.r; }
      if (d < best) { best = d; leg = s.leg; } if (d <= 0) inside = true;
    }
    if (best <= 3) { const v = notamValidity(n); const active = v ? (v.from <= eta && v.to >= etd) : true; hits.push({ n, dist: best, inside, leg, active }); }
  }
  return hits.sort((a, b) => (b.active - a.active) || (b.inside - a.inside) || ((a.n.severity === "critical" ? 0 : 1) - (b.n.severity === "critical" ? 0 : 1)) || a.dist - b.dist);
}
// flight category: real METAR first, model fallback
const METAR_MAX_AGE = 150;   // minutes — older reports are treated as "no current METAR"
// VMC per ICAO Annex 2 / Thai AIP ENR 1.2 inside a control zone: visibility ≥ 5 km and ceiling ≥ 1,500 ft, no fog / VV.
function flightCat(icao) {
  const mt = state.metar[icao], vmin = num(S.vismin), cmin = num(S.ceilmin);
  if (mt && (Date.now() - mt.obs) / 6e4 <= METAR_MAX_AGE) {
    const wx = mt.wx || "";
    const imc = mt.vis < 5 || (mt.ceil != null && mt.ceil < 1500) || mt.vv || /(^|\s)[-+]?(FG|FZFG)\b/.test(wx);
    if (imc) return { label: "IMC", cls: "pill-stop", ok: false, imc: true, src: "METAR" };
    const below = mt.vis < vmin || (mt.ceil != null && mt.ceil < cmin);
    const hazard = /(^|\s)[-+]?TS|SQ|FC|\+RA|\+SHRA/.test(wx) || mt.gust >= 25 || mt.cb;
    if (below || hazard) return { label: below ? "VMC • ต่ำกว่าขั้นต่ำที่ตั้ง" : "VMC • " + (mt.gust >= 25 ? `ลมกระโชก ${mt.gust}kt` : mt.cb && !/TS/.test(wx) ? "มี CB" : "TS/ฝนหนัก"), cls: "pill-warn", ok: true, marg: true, imc: false, src: "METAR" };
    return { label: "VMC", cls: "pill-go", ok: true, imc: false, src: "METAR" };
  }
  if (mt) return { label: "METAR เก่า", cls: "pill-info", ok: null, src: "STALE" };
  const wx = state.weather[icao]; if (!wx) return { label: "ไม่มี METAR", cls: "pill-info", ok: null };
  const ceil = wx.cloud >= 60 ? wx.base : null, bad = wx.vis < 5 || (ceil != null && ceil < 1500);
  return bad ? { label: "IMC? (โมเดล)", cls: "pill-warn", ok: true, marg: true, src: "MODEL" } : { label: "VMC? (โมเดล)", cls: "pill-info", ok: true, marg: true, src: "MODEL" };
}
function wxLine(ap, tag) {
  const wx = state.weather[ap.icao], mt = state.metar[ap.icao], taf = state.taf[ap.icao], fc = flightCat(ap.icao);
  let body;
  if (mt) {
    const age = Math.max(0, Math.round((Date.now() - mt.obs) / 6e4));
    body = `<div class="mono text-[12px] text-slate-100 mt-1 leading-snug break-words">${esc(mt.raw)}</div>
      <div class="text-[11px] mt-0.5 ${age > 90 ? "text-amber-300" : "text-slate-500"}">METAR • ${age} นาทีที่แล้ว${mt.fltCat ? " • " + esc(mt.fltCat) : ""}${mt.ceil != null ? ` • ceiling ${fmt(mt.ceil)} ft` : ""}</div>
      ${taf ? `<details class="mt-1"><summary class="text-[11px] text-sky-300 cursor-pointer select-none">TAF</summary><div class="mono text-[11px] text-slate-300 whitespace-pre-wrap leading-snug mt-0.5">${esc(taf)}</div></details>` : ""}`;
  } else if (wx) body = `<div class="mono text-[12px] text-slate-300 mt-1">${pad3(wx.wdir)}/${wx.wspd}${wx.gust > wx.wspd + 5 ? "G" + wx.gust : ""}KT • VIS ${wx.vis.toFixed(1)}km • เมฆ ${wx.cloud}% ฐาน~${fmt(wx.base)}ft • ${wx.temp}/${wx.dew}°C • Q${wx.qnh}${wx.rain ? ` • ฝน ${wx.rain}mm` : ""}</div><div class="text-[11px] text-slate-500 mt-0.5">ค่าโมเดล Open-Meteo (ไม่มี METAR)</div>`;
  else body = `<div class="text-[12px] text-slate-500 mt-1">ไม่มีข้อมูล</div>`;
  return `<div class="bg-[#070b14] border border-[#1c2638] rounded-xl p-2.5"><div class="flex justify-between items-center gap-2"><span class="text-[13px] min-w-0 truncate"><span class="text-slate-500 text-[10.5px]">${tag}</span> <b class="mono text-emerald-300">${ap.icao}</b> ${esc(ap.nameTh)}</span><span class="pill ${fc.cls} shrink-0">${fc.label}</span></div>${body}</div>`;
}
function renderBrief() {
  const r = state.route, fp = fuelPlan(), w = weightCalc(), items = [];
  const add = (st, t, d) => items.push({ st, t, d });
  if (r.length < 2) add("info", "ยังไม่มีเส้นทาง", "เพิ่มอย่างน้อย 2 จุดในแท็บแผนบิน");
  if (!(num(S.tas) > 0 && num(S.burn) > 0)) add("warn", "ข้อมูลสมรรถนะไม่ครบ", "ใส่ TAS และอัตราสิ้นเปลือง");
  else if (r.length >= 2) {
    if (num(S.fob) <= 0) add("warn", "ยังไม่ได้ใส่ FOB", "แท็บน้ำมัน/น้ำหนัก");
    else if (fp.bad) add("stop", "เชื้อเพลิง", `คำนวณไม่ได้: ${fp.bad}`);
    else add(fp.margin >= 0 ? "go" : "stop", "เชื้อเพลิง", fp.margin >= 0 ? `เหลือเกินขั้นต่ำ ${fmt(fp.margin)} lb` : `ขาด ${fmt(-fp.margin)} lb จากขั้นต่ำ ${fmt(fp.req)} lb`);
  }
  if (w.mtow > 0 && num(S.bew) > 0) add(w.margin >= 0 ? "go" : "stop", "น้ำหนักขึ้นบิน", w.margin >= 0 ? `${fmt(w.tow)} / ${fmt(w.mtow)} lb` : `เกิน MTOW ${fmt(-w.margin)} lb`);
  else add("warn", "ยังไม่คำนวณน้ำหนัก", "ใส่ BEW / MTOW");
  if (state.profile && num(S.alt) > 0) { const mx = Math.max(...state.profile.samples.map(s => s.elev)), c = num(S.alt) - mx; add(c >= 1000 ? "go" : c >= 500 ? "warn" : "stop", "ระยะห่างภูมิประเทศ", `${fmt(c)} ft เหนือจุดสูงสุด ${fmt(mx)} ft`); }
  else if (r.length >= 2 && num(S.alt) <= 0) add("warn", "ยังไม่กำหนดความสูงบิน", "ใส่ความสูงบินเพื่อตรวจภูมิประเทศ");
  const dep = AIRPORTS.find(a => r[0] && a.icao === r[0].id), dst = AIRPORTS.find(a => r.length > 1 && a.icao === r[r.length - 1].id), alt = AIRPORTS.find(a => a.icao === S.altn);
  [[dep, "ต้นทาง"], [dst, "ปลายทาง"]].forEach(([ap, t]) => { if (ap) { const f = flightCat(ap.icao); if (f.ok != null) add(f.ok ? (f.marg ? "warn" : "go") : "stop", `อากาศ${t} ${ap.icao}`, f.label + (f.src === "METAR" ? " (METAR)" : " (ค่าโมเดล)")); } });
  const hits = routeNotamHits(), act = hits.filter(h => h.active && h.inside);
  add(act.some(h => h.n.severity === "critical") ? "stop" : act.length ? "warn" : "go", "NOTAM ตามเส้นทาง", act.length ? `${act.length} รายการตัดผ่านเส้นทางในช่วงเวลาบิน` : hits.length ? `${hits.length} รายการใกล้เส้นทาง (ไม่ตัดผ่าน/ไม่อยู่ในช่วงเวลา)` : "ไม่พบในชุดข้อมูล");
  { const aps = [...new Set(r.filter(w => w.kind === "AP").map(w => w.id))], adn = aps.map(ic => ({ ic, ns: state.notamsAll.filter(n => n.icao === ic && notamAero(n)) })).filter(x => x.ns.length);
    if (aps.length) { const clsd = adn.flatMap(x => x.ns.filter(n => /\b(RWY|AD)\b[^.]*\b(CLSD|CLOSED)\b/.test(n.body)).map(n => `${x.ic} ${n.id}`));
      add(clsd.length ? "warn" : adn.length ? "info" : "go", "NOTAM สนามบิน (Series A/C/H)", adn.length ? `${adn.map(x => `${x.ic} ${x.ns.length} รายการ`).join(" • ")}${clsd.length ? ` — มีปิดทางวิ่ง/สนามบิน: ${clsd.slice(0, 4).join(", ")}` : ""} — อ่านรายละเอียดในแท็บ NOTAM หรือแตะป้าย N บนแผนที่` : `ไม่มี NOTAM สนามบินสำหรับ ${aps.join(", ")}${NOTAM_SERIES.some(k => !serOn(k)) ? " (บางชุดถูกซ่อนอยู่)" : ""}`); } }
  { const ac = aspRouteCheck(); if (ac) { const inV0 = ac.filter(h => h.vert !== false), inV = inV0.filter(h => h.act === "on" || h.act === "unk"), idle = inV0.filter(h => h.act === "off" || h.act === "notam"), P = inV.filter(h => h.a.type === "P"), others = inV.filter(h => h.a.type !== "P"), below = ac.filter(h => h.vert === false);
    const lst = hs => hs.slice(0, 6).map(h => `${aspName(h.a)} (${aspLim(h.a)}, ขา ${[...h.legs].join(",")}${h.act === "unk" ? ", เวลาใช้งานไม่ชัด" : ", ใช้งานช่วงบิน"}${h.a.activity ? ` — ${h.a.activity}` : ""})`).join(" • ");
    add(P.length ? "stop" : others.length ? "warn" : "go", "ห้วงอากาศ P/R/D (AIP)", !ac.length ? "เส้นทางไม่ผ่านเขต P/R/D/TRA" : `${P.length ? `ห้ามบิน: ${lst(P)}. ` : ""}${others.length ? `ผ่าน: ${lst(others)}${others.length > 6 ? ` และอีก ${others.length - 6}` : ""}. ` : ""}${idle.length ? `ไม่ใช้งานช่วง ETD–ETA: ${idle.map(h => `${aspName(h.a)}${h.act === "notam" ? " (เปิดตาม NOTAM — ไม่พบ)" : ""}`).join(", ")}. ` : ""}${below.length ? `อยู่นอกช่วงความสูง ${fmt(num(S.alt))} ft: ${below.map(h => aspName(h.a)).join(", ")}. ` : ""}${num(S.alt) > 0 ? "" : "ยังไม่กำหนดความสูงบิน — ถือว่าทับซ้อนทุกเขต. "}ตรวจเวลาใช้งาน/NOTAM และขออนุญาตตามที่กำหนด`); }
    const ax = adizRouteCross(); if (ax.length) add("warn", "TADIZ (ENR 5.2)", `เส้นทาง${ax.map(x => `${x.dir} TADIZ ที่ขา ${x.leg}`).join(", ")} — ต้องมีแผนการบิน, บินนอกเส้นทางบินรายงาน ETA ที่ขอบเขตล่วงหน้า ≥ 10 นาที, ติดต่อไม่ได้ใช้ GCI 127.0/331.3 MHz`); }
  if (state.scan && state.scan.key === routeKey()) { const sc = state.scan; add(sc.powerErr || sc.power.length || sc.tall.length ? "warn" : "go", "สิ่งกีดขวาง (OSM)", `สายไฟแรงสูงตัดผ่าน ${sc.powerErr ? "ตรวจไม่ได้" : sc.power.length} • เสา/หอสูง ${sc.obst.length}${sc.tall.length ? ` (≥300 ft: ${sc.tall.length})` : ""}`); }
  const end = r[r.length - 1] || r[0];
  let sunHtml = `<p class="text-[12px] text-slate-400">เพิ่มเส้นทางเพื่อคำนวณ</p>`;
  if (end) {
    const etd = getEtd(), st = sunTimes(etd, end.lat, end.lon, 90.833), ct = sunTimes(etd, end.lat, end.lon, 96), s0 = r[0] ? sunTimes(etd, r[0].lat, r[0].lon, 90.833) : st;
    const eta = state.totals.eta || etd, mins = st.set ? (st.set - eta) / 6e4 : null;
    const preDawnDep = s0.rise && etd < s0.rise, preDawnArr = st.rise && eta < st.rise;
    const sunMsg = preDawnArr ? `ถึงก่อนพระอาทิตย์ขึ้น ${Math.round((st.rise - eta) / 6e4)} นาที — เป็นการบินกลางคืน ต้องมีคุณสมบัติ/อนุญาตบินกลางคืน`
      : mins == null ? "" : mins >= 0 ? `ถึงก่อนพระอาทิตย์ตก ${Math.floor(mins / 60)} ชม. ${Math.round(mins % 60)} นาที` : `ถึงหลังพระอาทิตย์ตก ${Math.round(-mins)} นาที — ต้องมีคุณสมบัติ/อนุญาตบินกลางคืน`;
    const sunBad = preDawnArr || preDawnDep || (mins != null && mins < 30);
    sunHtml = `<div class="grid grid-cols-2 gap-1.5"><div class="stat"><span>พระอาทิตย์ขึ้น (ต้นทาง)</span><b>${ict(s0.rise)}</b></div><div class="stat"><span>พระอาทิตย์ตก (ปลายทาง)</span><b class="!text-amber-300">${ict(st.set)}</b></div><div class="stat"><span>สิ้นสุด civil twilight</span><b>${ict(ct.set)}</b></div><div class="stat"><span>ETD → ETA</span><b>${ict(etd)} → ${ict(eta)}</b></div></div>
      <p class="mt-2 text-[12px] ${sunBad ? "text-rose-300" : "text-slate-300"}">${preDawnDep ? `ออกก่อนพระอาทิตย์ขึ้น (${ict(s0.rise)}) • ` : ""}${sunMsg}</p>`;
    if (r.length > 1) {
      if (preDawnDep || preDawnArr) add("stop", "แสงกลางวัน", preDawnDep ? `ETD ${ict(etd)} ก่อนพระอาทิตย์ขึ้น ${ict(s0.rise)}` : `ETA ${ict(eta)} ก่อนพระอาทิตย์ขึ้น ${ict(st.rise)}`);
      else if (mins != null) add(mins >= 30 ? "go" : mins >= 0 ? "warn" : "stop", "แสงกลางวัน", mins >= 0 ? `ถึงก่อนตะวันตก ${hhmm(mins / 60)} ชม.` : "ถึงหลังพระอาทิตย์ตก");
    }
  }
  $("sun-out").innerHTML = sunHtml; state.briefItems = items;
  const ic = { go: ["check-circle-2", "text-emerald-400"], warn: ["alert-triangle", "text-amber-300"], stop: ["x-octagon", "text-rose-400"], info: ["info", "text-sky-300"] };
  $("go-list").innerHTML = items.map(i => `<div class="row-st"><i data-lucide="${ic[i.st][0]}" class="w-4 h-4 mt-0.5 shrink-0 ${ic[i.st][1]}"></i><div><div class="font-medium text-slate-100">${esc(i.t)}</div><div class="text-[12px] text-slate-400">${esc(i.d)}</div></div></div>`).join("");
  const anyStop = items.some(i => i.st === "stop"), anyWarn = items.some(i => i.st === "warn" || i.st === "info");
  const badge = anyStop ? ["NO-GO", "pill-stop"] : anyWarn ? ["CHECK", "pill-warn"] : ["GO", "pill-go"];
  ["go-badge", "brief-badge", "sum-go"].forEach(id => { const el = $(id); el.className = el.className.replace(/pill-(go|stop|warn|info)/g, "").trim() + " " + badge[1]; el.textContent = badge[0]; });
  $("route-notams").innerHTML = hits.length ? hits.map(h => `<div class="border rounded-xl p-2 ${h.inside && h.active ? (h.n.severity === "critical" ? "border-rose-500/50 bg-rose-950/20" : "border-amber-500/50 bg-amber-950/20") : "border-[#1c2638] bg-[#070b14] opacity-80"}">
      <div class="flex justify-between gap-2"><b class="mono">${esc(h.n.id)} <span class="text-slate-400 font-normal">${esc(h.n.icao)}</span></b><span class="flex gap-1">${h.inside ? `<span class="pill pill-stop">ตัดผ่าน</span>` : `<span class="pill pill-info">ห่าง ${h.dist.toFixed(1)} NM</span>`}${h.active ? `<span class="pill pill-warn">มีผลช่วงบิน</span>` : `<span class="pill pill-info">นอกช่วงเวลา</span>`}</span></div>
      <div class="text-slate-200 mt-0.5">${esc(h.n.title)}</div><div class="mono text-[11px] text-slate-400">ขา ${h.leg + 1} • VALID ${esc(h.n.valid)}</div></div>`).join("")
    : `<p class="text-slate-400">${r.length ? "ไม่พบ NOTAM ในรัศมี 3 NM ของเส้นทาง (จากชุดข้อมูลในแอป)" : "เพิ่มเส้นทางก่อน"}</p>`;
  $("brief-wx").innerHTML = [[dep, "DEP"], [dst, "DEST"], [alt, "ALTN"]].filter(x => x[0]).map(x => wxLine(x[0], x[1])).join("") || `<p class="text-[12px] text-slate-400">เส้นทางที่เริ่ม/จบที่สนามบินในฐานข้อมูลจะแสดงอากาศที่นี่</p>`;
  lucide.createIcons();
}
function renderChecklist() {
  const st = LS.get(K.check, {});
  $("checklist").innerHTML = CHECKLIST_ITEMS.map((t, i) => `<label class="flex items-start gap-2.5 py-2 px-1 border-b border-[#1c2638] last:border-0 cursor-pointer"><input type="checkbox" data-ck="${i}" ${st[i] ? "checked" : ""} class="accent-emerald-500 w-5 h-5 mt-0.5 shrink-0"/><span class="text-[13px] ${st[i] ? "text-slate-500 line-through" : "text-slate-200"}">${esc(t)}</span></label>`).join("");
}
$("checklist").addEventListener("change", e => { const i = e.target.dataset.ck; if (i == null) return; const st = LS.get(K.check, {}); st[i] = e.target.checked; LS.set(K.check, st); renderChecklist(); });
$("btn-reset-check").onclick = () => { LS.set(K.check, {}); renderChecklist(); };

// =========================================================================
// 7. AIRPORTS / NOTAM LISTS
// =========================================================================
function populateSelectors() {
  const dl = [];
  AIRPORTS.forEach(a => dl.push([`${a.icao} — ${a.nameTh}`, `AP:${a.icao}`]));
  VOR_STATIONS.forEach(v => dl.push([`${v.id} — VOR ${v.name} ${v.freq}`, `VOR:${v.id}`]));
  VFR_REPORTING_POINTS.forEach(p => dl.push([`${p.name} — VFR ${p.airport}`, `VFR:${p.id}`]));
  state.cwps.forEach((c, i) => dl.push([`${c.id} — Waypoint ที่บันทึก`, `CW:${i}`]));
  state.dlMap = new Map(dl);
  const apOpts = AIRPORTS.map(a => `<option value="${a.icao}">${a.icao} — ${esc(a.nameTh)}</option>`).join("");
  $("s-altn").innerHTML = `<option value="">— ไม่มี —</option>` + apOpts; $("s-altn").value = S.altn || "";
  if (!populateSelectors._ap) { populateSelectors._ap = true; AIRPORTS.forEach(a => $("notam-icao-filter").insertAdjacentHTML("beforeend", `<option value="${a.icao}">${a.icao}</option>`)); }
  $("s-preset").innerHTML = Object.entries(HELI_PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.name)}${p.tas ? ` — ${p.tas} kt / ${p.burn} lb/h` : ""}</option>`).join("");
  $("s-preset").value = S.preset in HELI_PRESETS ? S.preset : "custom";
}
// ---- Smart waypoint search (suggestion list, Garmin-style): prefix / name matches across airports, VORs,
// VFR points, saved waypoints and coordinates, ranked by match quality then distance from the last
// route point. Enter or tap adds the top / selected result and keeps the field ready for the next one.
const SUG = { list: [], sel: 0 };
function searchPoints(raw) {
  const q = raw.trim(); if (!q) return [];
  const U = q.toUpperCase(), Lq = q.toLowerCase(), out = [], r = state.route, g = state.gps, c = map.getCenter();
  const ref = r.length ? r[r.length - 1] : g ? { lat: g.lat, lon: g.lon } : { lat: c.lat, lon: c.lng };
  const add = (key, t, id, name, lat, lon, s) => out.push({ key, t, id, name, lat, lon, s, d: distNM(ref.lat, ref.lon, lat, lon), b: toMag(brgT(ref.lat, ref.lon, lat, lon)) });
  const ll = parseUserCoords(q); if (ll) add(`LL:${ll.lat},${ll.lon}`, "พิกัด", fmtLL(ll.lat, ll.lon), "", ll.lat, ll.lon, -1);
  const has = (v, x) => String(v || "").toLowerCase().includes(x);
  const word = (v, x) => String(v || "").toLowerCase().split(/[\s/()-]+/).some(w => w.startsWith(x)) || String(v || "").toLowerCase().startsWith(x);
  // ranking: exact id 0 • id prefix 1 • airport name 1.5 • VOR id prefix 1.2 • VFR name 2 • VOR name 2.5 • other "contains" 3
  AIRPORTS.forEach(a => { const s = a.icao === U ? 0 : a.icao.startsWith(U) || a.iata === U ? 1 : word(a.name, Lq) || has(a.nameTh, Lq) ? 1.5 : has(a.name, Lq) ? 3 : null; if (s != null) add(`AP:${a.icao}`, "AD", a.icao, a.nameTh, a.lat, a.lon, s); });
  VOR_STATIONS.forEach(v => { const s = v.id === U ? 0 : v.id.startsWith(U) ? 1.2 : word(v.name, Lq) ? 2.5 : has(v.name, Lq) ? 3 : null; if (s != null) add(`VOR:${v.id}`, "VOR", v.id, `${v.name} ${v.freq}`, v.lat, v.lon, s); });
  VFR_REPORTING_POINTS.forEach(p => { const s = p.id === U || p.name.toUpperCase() === U ? 0 : p.name.toUpperCase().startsWith(U) || p.id.startsWith(U) ? 2 : has(p.name, Lq) ? 3 : null; if (s != null) add(`VFR:${p.id}`, "VFR", p.name, p.airport, p.lat, p.lon, s); });
  state.cwps.forEach((w, i) => { const s = w.id.toUpperCase() === U ? 0 : w.id.toUpperCase().startsWith(U) ? 1 : has(w.id, Lq) ? 3 : null; if (s != null) add(`CW:${i}`, "WPT", w.id, "ที่บันทึก", w.lat, w.lon, s); });
  return out.sort((a, b) => a.s - b.s || a.d - b.d).slice(0, 8);
}
const SUG_COL = { AD: "background:#14532d;color:#86efac", VOR: "background:#0c4a6e;color:#7dd3fc", VFR: "background:#78350f;color:#fde68a", WPT: "background:#083344;color:#67e8f9", "พิกัด": "background:#334155;color:#e2e8f0" };
function renderSuggest() {
  const box = $("wp-suggest"), q = $("wp-search").value;
  SUG.list = searchPoints(q); SUG.sel = 0;
  if (!q.trim()) { box.classList.add("hidden"); $("wp-search").setAttribute("aria-expanded", "false"); return; }
  box.innerHTML = SUG.list.length ? SUG.list.map((x, i) => `<button type="button" class="wp-sug ${i === 0 ? "on" : ""}" data-sug="${i}" role="option"><span class="t" style="${SUG_COL[x.t]}">${x.t}</span><span class="min-w-0 flex-1 truncate"><b>${esc(x.id)}</b> <span class="text-slate-400 text-[12px]">${esc(x.name || "")}</span></span><span class="mono text-[11.5px] text-slate-400 shrink-0">${pad3(x.b)}° ${x.d < 10 ? x.d.toFixed(1) : Math.round(x.d)} NM</span></button>`).join("")
    : `<div class="px-3 py-3 text-[12.5px] text-slate-400">ไม่พบ — ลอง ICAO (VTBD), ชื่อ (ดอนเมือง / Hua Hin), VOR (BKK) หรือพิกัด (13.75, 100.5)</div>`;
  box.classList.remove("hidden"); $("wp-search").setAttribute("aria-expanded", "true");
}
function pickSuggest(i) {
  const x = SUG.list[i]; if (!x) return false;
  if (x.key.startsWith("LL:")) window.addLL(x.lat, x.lon); else window.addKey(x.key);
  $("wp-search").value = ""; renderSuggest(); $("wp-search").focus(); return true;
}
$("wp-search").addEventListener("input", renderSuggest);
$("wp-search").addEventListener("focus", () => { if (!isLg() && sheetState !== "full") setSheet("full"); if ($("wp-search").value) renderSuggest(); });
$("wp-search").addEventListener("blur", () => setTimeout(() => $("wp-suggest").classList.add("hidden"), 150));
$("wp-search").addEventListener("keydown", e => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!SUG.list.length) return; SUG.sel = (SUG.sel + (e.key === "ArrowDown" ? 1 : -1) + SUG.list.length) % SUG.list.length; document.querySelectorAll(".wp-sug").forEach((b, i) => b.classList.toggle("on", i === SUG.sel)); }
  if (e.key === "Escape") { $("wp-suggest").classList.add("hidden"); }
});
$("wp-suggest").addEventListener("pointerdown", e => e.preventDefault());   // keep focus (and the keyboard) while tapping a row
$("wp-suggest").addEventListener("click", e => { const b = e.target.closest("[data-sug]"); if (b) pickSuggest(+b.dataset.sug); });

// ---- required performance inputs: highlight empty ones and explain why the navlog shows "--" ----
function updateNeeds() {
  const need = { "s-tas": !(num(S.tas) > 0), "s-burn": !(num(S.burn) > 0), "s-alt": !(num(S.alt) > 0), "s-fob": !(num(S.fob) > 0) };
  Object.entries(need).forEach(([id, n]) => $(id).classList.toggle("need", n && state.route.length >= 2));
  const box = $("navlog-need"); if (!box) return;
  const miss = [need["s-tas"] && "TAS", need["s-burn"] && "อัตราสิ้นเปลือง", need["s-alt"] && "ความสูงบิน"].filter(Boolean);
  box.innerHTML = state.route.length >= 2 && miss.length ? `<div class="flex items-center gap-2 rounded-xl px-2.5 py-2 text-[12px] text-amber-200" style="background:rgba(245,165,36,.1);border:1px solid rgba(245,165,36,.4)"><span class="flex-1">ยังไม่ได้ใส่ ${miss.join(" / ")} — GS, ETE, น้ำมัน และ MSA จะคำนวณเมื่อใส่ครบ</span><button type="button" class="btn btn-sm btn-amber shrink-0" id="btn-goto-perf">ใส่ค่า</button></div>` : "";
  const b = $("btn-goto-perf"); if (b) b.onclick = () => { const t = need["s-tas"] || need["s-burn"] ? $("s-preset") : $("s-alt"); t.scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => t.focus(), 350); };
}
function addFromSearch() {
  const v = $("wp-search").value.trim(); if (!v) return;
  SUG.list = searchPoints(v); if (pickSuggest(SUG.sel < SUG.list.length ? SUG.sel : 0)) return;
  let key = state.dlMap.get(v);
  if (!key) { const up = v.toUpperCase(); if (AIRPORTS.some(a => a.icao === up)) key = `AP:${up}`; else if (VOR_STATIONS.some(x => x.id === up)) key = `VOR:${up}`; else { const p = VFR_REPORTING_POINTS.find(x => x.id === up || x.name.toUpperCase() === up); if (p) key = `VFR:${p.id}`; } }
  if (key) { window.addKey(key); $("wp-search").value = ""; return; }
  const c = parseUserCoords(v); if (c) { window.addLL(c.lat, c.lon); $("wp-search").value = ""; return; }
  toast("ไม่พบจุดนี้ — ลอง ICAO / ชื่อ VOR / พิกัด");
}
$("btn-add-wp").onclick = addFromSearch;
$("wp-search").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addFromSearch(); } });

window.inspectAirport = icao => { switchTab("airports"); showAirportDetail(icao); if (!isLg() && sheetState === "peek") setSheet("half"); };
function showAirportDetail(icao) {
  const ap = AIRPORTS.find(a => a.icao === icao), c = $("airport-detail-card"); if (!ap) return; c.classList.remove("hidden");
  const st = sunTimes(new Date(), ap.lat, ap.lon, 90.833);
  c.innerHTML = `<div class="flex justify-between gap-2"><div><div class="text-[15px] font-bold text-emerald-300">${ap.icao} / ${ap.iata} — ${esc(ap.nameTh)}</div><div class="mono text-[11px] text-slate-400">${fmtLL(ap.lat, ap.lon)} • ELEV ${ap.elev} ft • ${esc(ap.type)}</div></div><button id="ap-close" class="btn btn-sm">✕</button></div>
    ${wxLine(ap, "WX")}
    <div class="text-[12px] text-slate-300"><b>RWY:</b> ${ap.runways.join(", ")} • <span class="mono">☀ ${ict(st.rise)}–${ict(st.set)}</span></div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-1">${Object.entries(ap.atc).map(([k, v]) => `<div class="flex justify-between bg-[#070b14] border border-[#1c2638] rounded-lg px-2 py-1 mono text-[12px]"><span class="text-slate-400 leading-tight">${atcName(k)}${atcTh(k) ? `<small class="block text-[10px] text-slate-500 font-sans">${atcTh(k)}</small>` : ""}</span><span class="text-emerald-300 text-right">${atcVal(v)}</span></div>`).join("")}</div>${atcSrcLine(ap, "text-[11px]")}
    ${navaidRows(ap)}
    <div class="text-[12px] bg-amber-500/10 border border-amber-500/30 text-amber-200 rounded-xl p-2"><b>Heli note:</b> ${esc(ap.heliNote)}</div>
    <div class="flex gap-2"><button onclick="addKey('AP:${ap.icao}')" class="btn btn-go flex-1">+ เพิ่มในแผนบิน</button><button id="ap-fly" class="btn">โฟกัสแผนที่</button></div>`;
  $("ap-close").onclick = () => c.classList.add("hidden"); $("ap-fly").onclick = () => map.flyTo([ap.lat, ap.lon], 11);
}
function renderAirportsList() {
  const q = $("airport-search").value.trim().toLowerCase();
  const list = AIRPORTS.filter(a => !q || [a.icao, a.iata, a.name, a.nameTh, ...a.navaids.map(n => n.id), ...a.ils.map(l => l.id || "")].some(s => s.toLowerCase().includes(q)));
  $("airports-list").innerHTML = list.map(a => { const fc = flightCat(a.icao); return `<div data-ap="${a.icao}" class="lazy-card bg-[#0c1322] border border-[#1c2638] hover:border-amber-500/40 rounded-xl p-2.5 flex items-center justify-between gap-2 cursor-pointer transition">
      <div class="min-w-0"><div class="flex items-center gap-1.5"><b class="mono text-[13px] text-emerald-300">${a.icao}</b><span class="pill ${fc.cls}">${fc.label}</span>${fc.src === "METAR" ? `<span class="text-[9.5px] text-slate-500">METAR</span>` : ""}<span class="text-[13px] truncate">${esc(a.nameTh)}</span></div><div class="mono text-[11px] text-slate-400 truncate">${fmtLL(a.lat, a.lon)} • ${a.elev} ft${a.navaids.length ? " • " + a.navaids.filter(n => /VOR/.test(n.type)).map(n => n.id).join("/") : ""}${a.ils.length ? ` • <span class="text-fuchsia-300">ILS ${a.ils.map(l => l.rwy).join("/")}</span>` : ""}</div></div>
      <button data-add="${a.icao}" class="btn btn-sm btn-go shrink-0">+</button></div>`; }).join("");
}
$("airports-list").addEventListener("click", e => { const add = e.target.closest("[data-add]"); if (add) { e.stopPropagation(); window.addKey("AP:" + add.dataset.add); return; } const row = e.target.closest("[data-ap]"); if (row) { const a = AIRPORTS.find(x => x.icao === row.dataset.ap); map.flyTo([a.lat, a.lon], 10); showAirportDetail(a.icao); } });
$("airport-search").addEventListener("input", renderAirportsList);

function renderNotams() {
  const list = filteredNotams(); $("notam-count-badge").textContent = state.notams.length;
  const up = state.notamsUpcoming || 0; $("notam-future").checked = !!S.ntmFuture; $("notam-future-n").textContent = up;
  $("notam-expired-note").textContent = [S.ntmFuture ? "" : up ? `ซ่อน ${up} รายการที่ยังไม่เริ่มมีผล` : "", state.notamsExpired ? `ซ่อน ${state.notamsExpired} รายการที่หมดอายุแล้ว` : ""].filter(Boolean).join(" • ");
  const now = new Date();
  $("notams-list").innerHTML = list.length ? list.map(n => { const v = notamValidity(n), exp = v && v.to < now, sty = { critical: "border-rose-500/40 bg-rose-950/15", caution: "border-amber-500/40 bg-amber-950/15", info: "border-[#1c2638] bg-[#0c1322]" }[n.severity] || "";
    return `<div class="lazy-card border rounded-xl p-2.5 space-y-1 ${sty} ${exp ? "opacity-50" : ""}"><div class="flex justify-between gap-2"><span class="mono text-[12px]"><b class="text-white">${esc(n.icao)}</b> ${esc(n.id)}${n.series === "LOCAL" ? ` <span class="pill pill-info">เพิ่มเอง</span>` : ""}</span><span class="flex gap-1">${exp ? `<span class="pill pill-info">หมดอายุ</span>` : ""}<span class="pill ${n.severity === "critical" ? "pill-stop" : n.severity === "caution" ? "pill-warn" : "pill-info"}">${esc(n.category)}</span></span></div>
      <div class="text-[13px] font-semibold">${esc(n.title)}</div><div class="space-y-1">${notamBodyHtml(n, true)}</div>
      <div class="flex justify-between items-center"><span class="text-[11px] text-slate-400"><span class="text-sky-200">${notamValidTh(n)}</span><br><span class="mono">VALID ${esc(n.valid)} UTC</span></span><span class="flex gap-1"><button data-nfly="${esc(n.id)}" class="btn btn-sm">แผนที่</button>${n.series === "LOCAL" ? `<button data-ndel="${esc(n.id)}" class="btn btn-sm btn-red">ลบ</button>` : ""}</span></div></div>`; }).join("")
    : `<div class="text-center text-[13px] text-slate-500 py-6">ไม่พบ NOTAM ตามตัวกรอง</div>`;
  renderNotamLayer();
}
$("notam-future").addEventListener("change", e => { S.ntmFuture = e.target.checked; saveS(); rebuildNotams(); renderNotams(); renderMapMarkers(); });
$("notams-list").addEventListener("click", e => {
  const f = e.target.closest("[data-nfly]"), d = e.target.closest("[data-ndel]");
  if (f) { const n = state.notams.find(x => x.id === f.dataset.nfly), g = n && notamGeom(n), ap = n && !g && AIRPORTS.find(a => a.icao === n.icao); if (g) map.flyTo(g.center, 10); else if (ap) map.flyTo([ap.lat, ap.lon], 11); else toast("NOTAM นี้ไม่มีตำแหน่งบนแผนที่ (ทั้ง FIR / เส้นทางบิน)"); }
  if (d) { state.customNotams = state.customNotams.filter(x => x.id !== d.dataset.ndel); LS.set(K.notams, state.customNotams); rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); }
});
["notam-icao-filter", "notam-cat-filter"].forEach(id => $(id).addEventListener("change", renderNotams));
function renderSeriesChips() {
  const ss = state.notamSeries && state.notamSeries.series || {}, html = NOTAM_SERIES.map(k => { const on = serOn(k), nil = k !== "J" && ss[k] && ss[k].nil, cnt = state.notamCounts ? state.notamCounts[k] : 0, none = k !== "J" && !ss[k];
    return `<button type="button" data-ser="${k}" class="ser-chip${on ? " on" : ""}" aria-pressed="${on}" title="${on ? "แตะเพื่อซ่อน" : "แตะเพื่อแสดง"} NOTAM Series ${k}"><b>${k}</b><span>${nil ? "NIL" : none ? "–" : cnt}</span></button>`; }).join("");
  ["notam-series", "notam-series-lp"].forEach(id => { const el = $(id); if (el) el.innerHTML = html; });
}
["notam-series", "notam-series-lp"].forEach(id => $(id).addEventListener("click", e => { const b = e.target.closest("[data-ser]"); if (!b) return; const k = b.dataset.ser;
  S.ntmSer = { ...(S.ntmSer || {}), [k]: !serOn(k) }; saveS(); rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief();
  toast(`NOTAM Series ${k}: ${serOn(k) ? "แสดง" : "ซ่อน"}`); }));

// =========================================================================
// 8. WEATHER (MODEL), WINDS ALOFT & RADAR
// =========================================================================
function renderWxCards() {
  const box = $("weather-cards"), routeIcaos = new Set(state.route.map(w => w.id));
  const order = [...AIRPORTS].sort((a, b) => (routeIcaos.has(b.icao) - routeIcaos.has(a.icao)) || (!!state.metar[b.icao] - !!state.metar[a.icao]));
  box.innerHTML = order.filter(a => state.metar[a.icao] || state.weather[a.icao]).map(a => wxLine(a, routeIcaos.has(a.icao) ? "ROUTE" : "")).join("") || `<div class="text-[12px] text-slate-400">กำลังโหลดสภาพอากาศ...</div>`;
}
async function loadWeather() {
  try {
    for (let i = 0; i < AIRPORTS.length; i += 25) {
      const ch = AIRPORTS.slice(i, i + 25);
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${ch.map(a => a.lat).join(",")}&longitude=${ch.map(a => a.lon).join(",")}&current=temperature_2m,dew_point_2m,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,visibility,pressure_msl&wind_speed_unit=kn`;
      const res = await fetch(url); if (!res.ok) continue; const d = await res.json();
      (Array.isArray(d) ? d : [d]).forEach((it, k) => { const c = it.current || {}, t = c.temperature_2m ?? 0, dw = c.dew_point_2m ?? t;
        state.weather[ch[k].icao] = { wdir: Math.round(c.wind_direction_10m || 0), wspd: Math.round(c.wind_speed_10m || 0), gust: Math.round(c.wind_gusts_10m || 0), temp: Math.round(t), dew: Math.round(dw), cloud: Math.round(c.cloud_cover || 0), rain: c.precipitation || 0, vis: c.visibility != null ? c.visibility / 1000 : 10, qnh: Math.round(c.pressure_msl || 1013), base: Math.max(0, Math.round((t - dw) * 400 / 100) * 100) }; });
    }
    setSrc("Open-Meteo", "โมเดลอากาศ", true);
    renderWxCards(); renderAirportsList(); renderBrief();
  } catch (_) { setSrc("Open-Meteo", "ออฟไลน์", false); renderWxCards(); }
}
// fetch with retry on rate-limit / server errors (Open-Meteo answers 429 when its free quota is busy)
async function fetchRetry(url, tries = 4) {
  for (let i = 0; ; i++) {
    let r = null; try { r = await fetch(url); } catch (e) { if (i >= tries - 1) throw e; }
    if (r && (r.ok || ![429, 500, 502, 503, 504].includes(r.status))) return r;
    if (i >= tries - 1) return r || Promise.reject(new Error("network"));
    await new Promise(res => setTimeout(res, 1200 * 2 ** i + Math.random() * 400));
  }
}
function windLevelFor(alt) { return alt < 1200 ? "10m" : alt < 3800 ? "925hPa" : alt < 7500 ? "850hPa" : "700hPa"; }
async function fetchWindsAloft() {
  const r = state.route; if (r.length < 1) { toast("เพิ่มเส้นทางก่อน"); return; }
  const mid = r[Math.floor((r.length - 1) / 2)], nxt = r[Math.ceil((r.length - 1) / 2)], la = (mid.lat + nxt.lat) / 2, lo = (mid.lon + nxt.lon) / 2;
  const alt = num(S.alt) || 1000, lv = windLevelFor(alt);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${la.toFixed(3)}&longitude=${lo.toFixed(3)}&hourly=wind_speed_${lv},wind_direction_${lv}&wind_speed_unit=kn&forecast_days=3&timezone=GMT`;
    const rr = await fetchRetry(url); if (!rr.ok) throw new Error(rr.status); const d = await rr.json(); const etd = getEtd(); const key = etd.toISOString().slice(0, 13) + ":00";
    let i = d.hourly.time.indexOf(key); if (i < 0) i = 0;
    S.wdir = Math.round(d.hourly[`wind_direction_${lv}`][i]); S.wspd = Math.round(d.hourly[`wind_speed_${lv}`][i]); saveS();
    $("s-wdir").value = S.wdir; $("s-wspd").value = S.wspd;
    $("wind-src").textContent = `ลมพยากรณ์ ${lv === "10m" ? "ผิวพื้น 10 m" : lv} (~${{ "10m": "30", "925hPa": "2,500", "850hPa": "4,800", "700hPa": "10,000" }[lv]} ft) ณ ${d.hourly.time[i].slice(11)}Z กึ่งกลางเส้นทาง: ${pad3(S.wdir)}°/${S.wspd} kt (Open-Meteo)`;
    renderRoute(); toast("อัปเดตลมระดับบินแล้ว");
  } catch (_) { toast("ดึงลมพยากรณ์ไม่ได้"); }
}
$("btn-fetch-wind").onclick = async () => { await fetchWindsAloft(); await fetchLegWinds(true); renderLegWindNote(); };
// ---- Forecast wind per leg (Open-Meteo, pressure level nearest the planned altitude, at each leg's
// mid-point and mid-time). When enabled, every navlog leg uses its own wind for WCA / MH / GS / fuel.
const legWindKey = () => `${routeKey()}|${windLevelFor(num(S.alt) || 1000)}|${S.etd || ""}`;
function legWindFor(i) { const w = state.legWinds; return S.legWind && w && w.key === legWindKey() ? w.list[i] : null; }
async function fetchLegWinds(silent) {
  const r = state.route; if (r.length < 2) { if (!silent) toast("เพิ่มเส้นทางก่อน"); return false; }
  const lv = windLevelFor(num(S.alt) || 1000), mids = [];
  for (let i = 0; i < r.length - 1; i++) mids.push({ lat: (r[i].lat + r[i + 1].lat) / 2, lon: (r[i].lon + r[i + 1].lon) / 2 });
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${mids.map(m => m.lat.toFixed(3)).join(",")}&longitude=${mids.map(m => m.lon.toFixed(3)).join(",")}&hourly=wind_speed_${lv},wind_direction_${lv}&wind_speed_unit=kn&forecast_days=3&timezone=GMT`;
    const res = await fetchRetry(url); if (!res.ok) throw new Error(res.status); let d = await res.json(); if (!Array.isArray(d)) d = [d];
    const legs = state.legs, t0 = getEtd().getTime();
    const list = d.map((loc, i) => {   // hour nearest the time the aircraft is half-way along the leg
      const l = legs[i], tm = l && l.eta ? l.eta.getTime() - l.h * 1800e3 : t0, key = new Date(Math.round(tm / 3600e3) * 3600e3).toISOString().slice(0, 13) + ":00";
      let k = loc.hourly.time.indexOf(key); if (k < 0) k = 0;
      return { dir: Math.round(loc.hourly[`wind_direction_${lv}`][k]), spd: Math.round(loc.hourly[`wind_speed_${lv}`][k]), hour: loc.hourly.time[k].slice(11, 16) + "Z" };
    });
    state.legWinds = { key: legWindKey(), list, lv, at: Date.now() }; S.legWind = true; saveS(); $("s-legwind").checked = true;
    renderRoute(); if (!silent) toast(`ลมพยากรณ์แยก ${list.length} ขา (${lv === "10m" ? "ผิวพื้น" : lv}) แล้ว`);
    return true;
  } catch (_) { if (!silent) toast("ดึงลมพยากรณ์แยกขาไม่ได้"); return false; }
}
function renderLegWindNote() {
  const w = state.legWinds, ok = w && w.key === legWindKey();
  $("legwind-note").textContent = ok ? `ลมพยากรณ์แยกขา ${w.list.length} ขา • ${w.lv === "10m" ? "ผิวพื้น 10 m" : w.lv} • ดึงเมื่อ ${ict(new Date(w.at))} น.` : S.legWind ? "ยังไม่มีลมแยกขาสำหรับเส้นทาง/ความสูงนี้ — กด \"ดึงลมพยากรณ์\"" : "ปิดอยู่ — ทุกขาใช้ลมด้านบน";
}
$("s-legwind").checked = !!S.legWind;
$("s-legwind").onchange = e => { S.legWind = e.target.checked; saveS(); renderRoute(); renderLegWindNote(); if (S.legWind && !(state.legWinds && state.legWinds.key === legWindKey())) fetchLegWinds(); };

// ---- Weather animation: Himawari-9 infrared (NASA GIBS, every 10 min) or RainViewer radar ----
// RainViewer's composite over Thailand often contains clutter and horizontal bands from the source
// radars, so the default is Himawari-9 Band 13 "clean infrared" with warm (cloud-free) areas made
// transparent: colours = cold cloud tops (thunderstorms), light grey = high cloud.
const HIMA_URL = t => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Himawari_AHI_Band13_Clean_Infrared/default/${t}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`;
const wxSrc = () => $("wx-src").value;
// ---- Tile pixel worker: decodes and colours terrain / satellite tiles off the main thread so the map
// stays smooth while zooming (falls back to main-thread processing where OffscreenCanvas is missing).
const TILE_WORKER_SRC = `
const dem = new Map();
async function rgba(url) { const r = await fetch(url, { mode: "cors" }); if (!r.ok) throw new Error(r.status); const bm = await createImageBitmap(await r.blob()); const c = new OffscreenCanvas(256, 256), g = c.getContext("2d"); g.drawImage(bm, 0, 0); return g.getImageData(0, 0, 256, 256).data; }
async function elev(url) {
  if (dem.has(url)) return dem.get(url);
  const d = await rgba(url), e = new Float32Array(65536);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) e[j] = Math.max(0, d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768) * 3.28084;
  dem.set(url, e); if (dem.size > 160) dem.delete(dem.keys().next().value); return e;
}
function dilate(src, rad) {   // separable local maximum (rows then columns)
  if (!rad) return src; const t = new Float32Array(65536), o = new Float32Array(65536);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { let m = 0; for (let k = -rad; k <= rad; k++) { const v = src[y * 256 + Math.min(255, Math.max(0, x + k))]; if (v > m) m = v; } t[y * 256 + x] = m; }
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { let m = 0; for (let k = -rad; k <= rad; k++) { const v = t[Math.min(255, Math.max(0, y + k)) * 256 + x]; if (v > m) m = v; } o[y * 256 + x] = m; }
  return o;
}
onmessage = async ({ data: q }) => {
  try {
    const out = new Uint8ClampedArray(262144);
    if (q.kind === "terr") {
      const e = dilate(await elev(q.url), q.rad), red = q.alt - 500, yel = q.alt - 1000;
      for (let i = 0; i < 65536; i++) { const ft = e[i], o = i * 4; if (ft > red) { out[o] = 239; out[o + 1] = 68; out[o + 2] = 68; out[o + 3] = 135; } else if (ft > yel) { out[o] = 250; out[o + 1] = 204; out[o + 2] = 21; out[o + 3] = 105; } }
    } else {
      let p; try { p = await rgba(q.url); } catch (err) { if (!q.fb) throw err; p = await rgba(q.fb); }
      for (let i = 0; i < p.length; i += 4) { const r = p[i], g = p[i + 1], b = p[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = mx - mn > 28 ? 225 : Math.max(0, Math.min(150, ((r + g + b) / 3 - 150) * 2.4)); }
    }
    postMessage({ id: q.id, buf: out.buffer }, [out.buffer]);
  } catch (err) { postMessage({ id: q.id, err: String(err) }); }
};`;
const TW = { ok: typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap === "function" && typeof Worker !== "undefined", pool: [], next: 0, seq: 0, cb: new Map() };
function tileJob(job) {
  if (!TW.pool.length) { const url = URL.createObjectURL(new Blob([TILE_WORKER_SRC], { type: "text/javascript" })); const n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    for (let i = 0; i < n; i++) { const w = new Worker(url); w.onmessage = ({ data }) => { const f = TW.cb.get(data.id); if (f) { TW.cb.delete(data.id); f(data); } }; TW.pool.push(w); } }
  return new Promise(res => { const id = ++TW.seq; TW.cb.set(id, res); TW.pool[TW.next++ % TW.pool.length].postMessage({ ...job, id }); });
}
function workerTile(job, done) {   // returns a canvas filled by the worker
  const tile = document.createElement("canvas"); tile.width = tile.height = 256;
  tileJob(job).then(r => { if (r.buf) tile.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.buf), 256, 256), 0, 0); done(null, tile); });
  return tile;
}
const SMOOTH_GRID = { updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 1 };   // no tiles at intermediate zoom levels
const HimaLayer = L.GridLayer.extend({
  createTile(c, done) {
    if (TW.ok) return workerTile({ kind: "hima", url: L.Util.template(this.options.url, { z: c.z, x: c.x, y: c.y }), fb: this.options.fallback ? L.Util.template(this.options.fallback, { z: c.z, x: c.x, y: c.y }) : null }, done);
    const tile = document.createElement("canvas"); tile.width = tile.height = 256;
    const img = new Image(); img.crossOrigin = "anonymous";
    img.onload = () => {
      const ctx = tile.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
      try {
        const d = ctx.getImageData(0, 0, 256, 256), p = d.data;
        for (let i = 0; i < p.length; i += 4) {
          const r = p[i], g = p[i + 1], b = p[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          p[i + 3] = mx - mn > 28 ? 225 : Math.max(0, Math.min(150, ((r + g + b) / 3 - 150) * 2.4));
        }
        ctx.putImageData(d, 0, 0);
      } catch (_) {}
      done(null, tile);
    };
    img.onerror = () => { if (this.options.fallback && !img._fb) { img._fb = true; img.src = L.Util.template(this.options.fallback, { z: c.z, x: c.x, y: c.y }); } else done(null, tile); };
    img.src = L.Util.template(this.options.url, { z: c.z, x: c.x, y: c.y });
    return tile;
  }
});
// Exact list of available frames from GIBS DescribeDomains (frames are sometimes missing, so a fixed
// 10-minute grid would show blank steps); falls back to probing tiles.
async function himawariDomains() {
  const iso = d => new Date(d).toISOString().slice(0, 19) + "Z", now = Date.now();
  const r = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?SERVICE=WMTS&REQUEST=DescribeDomains&LAYER=Himawari_AHI_Band13_Clean_Infrared&TILEMATRIXSET=GoogleMapsCompatible_Level6&TIME=${iso(now - 4 * 3600e3)}/${iso(now)}`, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status);
  const dom = ((await r.text()).match(/<Domain>([^<]*)<\/Domain>/) || [])[1] || "", times = [];
  dom.split(",").forEach(part => { const [a, b, per] = part.split("/"); const s = Date.parse(a), e = Date.parse(b || a), st = ((per || "PT10M").match(/PT(\d+)M/) || [0, 10])[1] * 60e3; if (isFinite(s) && isFinite(e)) for (let t = s; t <= e; t += st) times.push(t); });
  if (!times.length) throw new Error("no frames");
  const use = times.length > 13 ? times.slice(-13, -1) : times.slice(0, -1).length ? times.slice(0, -1) : times;   // newest frame is often only partly published
  const iz = ms => new Date(ms).toISOString().slice(0, 19) + "Z";
  return use.map(ms => { const prev = times[times.indexOf(ms) - 1]; return { time: ms / 1000, t: iz(ms), fb: iz(prev ?? ms - 600e3) }; });
}
async function himawariFrames() {
  try { return await himawariDomains(); } catch (_) {}
  const step = 600e3, now = Math.floor(Date.now() / step) * step;
  for (let k = 2; k <= 15; k++) {   // newest frame is usually 30–50 min old: probe backwards until one exists
    const t = new Date(now - k * step).toISOString().slice(0, 19) + "Z";
    try { const r = await fetch(L.Util.template(HIMA_URL(t), { z: 0, x: 0, y: 0 }), { cache: "no-store" }); if (r.ok) { k++; return Array.from({ length: 12 }, (_, i) => { const ms = now - (k + 11 - i) * step; return { time: ms / 1000, t: new Date(ms).toISOString().slice(0, 19) + "Z", fb: new Date(ms - step).toISOString().slice(0, 19) + "Z" }; }); }   /* newest frame is often only partly published: use the one before it */ } catch (_) { throw new Error("offline"); }
  }
  throw new Error("no frame");
}
async function loadRadar() {
  const src = wxSrc();
  try {
    if (src === "hima") { state.radar.frames = await himawariFrames(); state.radar.host = ""; }
    else { const d = await (await fetch("https://api.rainviewer.com/public/weather-maps.json")).json(); state.radar.host = d.host; state.radar.frames = d.radar.past || []; }
    state.radar.index = state.radar.frames.length - 1;
    $("radar-slider").max = state.radar.frames.length - 1; applyRadar(state.radar.index);
    $("radar-dot").className = "w-2 h-2 rounded-full bg-emerald-400";
    $("radar-detail-status").textContent = src === "hima" ? (() => { const last = state.radar.frames[state.radar.frames.length - 1], age = last ? Math.round((Date.now() - last.time * 1000) / 60e3) : null; return `Himawari-9 อินฟราเรด • ${state.radar.frames.length} เฟรม • ภาพล่าสุด ${last ? ict(new Date(last.time * 1000)) : "--"} ICT (ช้ากว่าเวลาจริง ${age == null ? "--" : age >= 60 ? `${Math.floor(age / 60)} ชม. ${age % 60} นาที` : `${age} นาที`})`; })() : `RainViewer • ${state.radar.frames.length} เฟรม (ทุก 10 นาที)`;
    setSrc("WX", src === "hima" ? "Himawari-9" : "RainViewer", true);
  } catch (e) { $("radar-dot").className = "w-2 h-2 rounded-full bg-rose-500"; $("radar-time").textContent = "ออฟไลน์"; $("radar-detail-status").textContent = "โหลดภาพอากาศไม่ได้"; setSrc("WX", "ออฟไลน์", false); }
}
function applyRadar(i) {
  const f = state.radar.frames[i]; $("radar-bar").classList.toggle("hidden", !$("tg-radar").checked); if (!f) { if (radarLayer) { map.removeLayer(radarLayer); radarLayer = null; } return; } state.radar.index = i; $("radar-slider").value = i;
  $("radar-time").textContent = ict(new Date(f.time * 1000)) + " ICT";
  const old = radarLayer; radarLayer = null;
  if ($("tg-radar").checked) {
    radarLayer = f.t ? new HimaLayer({ ...SMOOTH_GRID, url: HIMA_URL(f.t), fallback: HIMA_URL(f.fb), opacity: state.radar.opacity, maxNativeZoom: 6, maxZoom: 18, zIndex: 10, attribution: "Himawari-9 / NASA GIBS" })
      : L.tileLayer(`${state.radar.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: state.radar.opacity, maxNativeZoom: 7, maxZoom: 18, zIndex: 10, attribution: "RainViewer" });
    radarLayer.addTo(map);
  }
  if (old) setTimeout(() => map.removeLayer(old), 250);   // brief overlap avoids flicker while animating
}
$("btn-radar-play").onclick = () => {
  const r = state.radar;
  if (r.playing) { clearInterval(r.timer); r.playing = false; $("radar-play-icon").setAttribute("data-lucide", "play"); }
  else if (r.frames.length) { r.playing = true; $("radar-play-icon").setAttribute("data-lucide", "pause"); r.timer = setInterval(() => applyRadar((r.index + 1) % r.frames.length), 800); }
  lucide.createIcons();
};
$("radar-slider").oninput = e => applyRadar(+e.target.value);
$("radar-opacity").oninput = e => { state.radar.opacity = e.target.value / 100; if (radarLayer) radarLayer.setOpacity(state.radar.opacity); };
$("btn-refresh-weather").onclick = () => { loadRadar(); loadWeather(); loadMetar(); };

// =========================================================================
// 9. SAVED WAYPOINTS & ROUTES
// =========================================================================
// Saved routes / waypoints are merged item by item (ListMerge): with what another tab stored, and by the sync with other
// devices. Always save with saveList and delete with forget, never by writing the whole list.
const MLIST = {
  [K.routes]: { get: () => state.savedRoutes, put: v => { state.savedRoutes = v; renderSavedRoutes(); } },
  [K.wps]: { get: () => state.cwps, put: v => { state.cwps = v; renderCwps(); } }
};
function saveList(k) { const v = ListMerge.merge(k, LS.get(k, []), MLIST[k].get(), LS.get(ListMerge.LISTS[k].del, {})); LS.set(k, v); MLIST[k].put(v); }
function forget(k, item) { const L = ListMerge.LISTS[k]; LS.set(L.del, ListMerge.mergeDead(LS.get(L.del, {}), { [L.id(item)]: Math.max(Date.now(), L.at(item)) })); }
window.addEventListener("storage", e => { if (MLIST[e.key]) MLIST[e.key].put(ListMerge.merge(e.key, MLIST[e.key].get(), LS.get(e.key, []), LS.get(ListMerge.LISTS[e.key].del, {}))); });
function upsertCwp(name, lat, lon) { const ex = state.cwps.find(c => c.id.toLowerCase() === name.toLowerCase()); if (ex) Object.assign(ex, { lat, lon, t: Date.now() }); else state.cwps.push({ id: name, name, lat, lon, elev: 0, t: Date.now() + 1 }); saveList(K.wps); }
function renderCwps() {
  L_cwp.clearLayers();
  if (typeof PL !== "undefined") pointsRedraw();
  $("saved-wp-count").textContent = state.cwps.length;
  $("saved-wp-list").innerHTML = state.cwps.length ? state.cwps.map((c, i) => `<div class="flex items-center gap-2 bg-[#070b14] border border-[#1c2638] rounded-xl px-2 py-1.5"><div class="min-w-0 flex-1"><div class="text-[13px] ${c.est ? "text-amber-300" : "text-cyan-300"} font-semibold truncate">◆ ${esc(c.id)}</div><div class="mono text-[11px] text-slate-400 truncate">${fmtLL(c.lat, c.lon)}</div></div><button data-cwa="${i}" class="btn btn-sm btn-go">+</button><button data-cwf="${i}" class="btn btn-sm">ดู</button><button data-cwd="${i}" class="btn btn-sm btn-red">ลบ</button></div>`).join("")
    : `<div class="text-[12px] text-slate-400 text-center py-2">ยังไม่มี — แตะแผนที่แล้วกด "บันทึก WP" หรือ "+ สร้าง"</div>`;
  populateSelectors();
}
window.delCwp = i => { const [c] = state.cwps.splice(i, 1); if (c) forget(K.wps, c); saveList(K.wps); map.closePopup(); };
$("saved-wp-list").addEventListener("click", e => { const a = e.target.closest("[data-cwa]"), f = e.target.closest("[data-cwf]"), d = e.target.closest("[data-cwd]"); if (a) window.addKey("CW:" + a.dataset.cwa); if (f) { const i = +f.dataset.cwf, c = state.cwps[i]; map.flyTo([c.lat, c.lon], 12); if (!isLg()) setSheet("peek"); map.once("moveend", () => L.popup({ offset: [0, -6], maxWidth: 320 }).setLatLng([c.lat, c.lon]).setContent(cwpPopup(c, i)).openOn(map)); } if (d) window.delCwp(+d.dataset.cwd); });
// coordinate entry in DD / DDM / DMS (mkCE): one numeric box per part (numeric keypad on phones / tablets), N/S and
// E/W toggles, a paste box that accepts any format parseUserCoords reads, a live preview / range check, optional
// map-centre / GPS fill. Used by the "+ สร้าง" form (CWP_CE) and the waypoint dialog (WPD_CE). A point set by code and
// left untouched comes back exactly (the boxes show it rounded). The chosen format is shared (S.cwpFmt).
const CE_PARTS = { DD: 1, DDM: 2, DMS: 3 };
function mkCE(root) {
  const q = sel => root.querySelector(sel), qa = sel => [...root.querySelectorAll(sel)], out = q(".ce-out"), paste = q(".ce-paste");
  const ce = { fmt: S.cwpFmt || S.coord || "DD", exact: null, snap: {} };
  const snapAx = r => r.querySelector(".ce-hem").dataset.hem + "|" + [...r.querySelectorAll("input")].map(i => i.value).join() + "|" + ce.fmt;
  ce.render = () => { const f = ce.fmt;
    qa("[data-cef]").forEach(b => { b.classList.toggle("on", b.dataset.cef === f); b.setAttribute("aria-checked", b.dataset.cef === f); });
    qa(".ce-row").forEach(r => { const lat = r.dataset.ax === "lat";
      r.querySelector(".ce-f").innerHTML = Array.from({ length: CE_PARTS[f] }, (_, i) => `<label><input class="inp" inputmode="decimal" autocomplete="off" enterkeyhint="next" data-i="${i}" placeholder="${i === 0 ? (f === "DD" ? (lat ? "13.7563" : "100.5018") : (lat ? "13" : "100")) : i === 1 ? (f === "DDM" ? "45.38" : "45") : "22.7"}" aria-label="${lat ? "ละติจูด" : "ลองจิจูด"} ${["องศา", "ลิปดา", "ฟิลิปดา"][i]}" /><span class="u">${["°", "'", '"'][i]}</span></label>`).join(""); }); };
  ce.get = () => {   // → { lat, lon } | { err } (err "" = nothing entered)
    const o = {};
    for (const r of qa(".ce-row")) { const lat = r.dataset.ax === "lat";
      if (ce.exact && ce.snap[r.dataset.ax] === snapAx(r)) { o[r.dataset.ax] = ce.exact[r.dataset.ax]; continue; }   // untouched axis: exact value
      const max = lat ? 90 : 180, ax = lat ? "LAT" : "LON", v = [...r.querySelectorAll("input")].map(i => i.value.trim().replace(",", "."));
      if (v.every(x => x === "")) return { err: "" };
      if (v.some(x => x !== "" && !/^\d+(\.\d*)?$/.test(x))) return { err: `${ax}: ใส่ตัวเลขเท่านั้น (ใช้ปุ่ม ${lat ? "N/S" : "E/W"} แทนเครื่องหมายลบ)` };
      const [D, M = 0, Sx = 0] = v.map(x => +(x || 0));
      if (ce.fmt !== "DD" && !Number.isInteger(D)) return { err: `${ax}: องศาต้องเป็นจำนวนเต็มในรูปแบบ ${ce.fmt}` };
      if (ce.fmt === "DMS" && !Number.isInteger(M)) return { err: `${ax}: ลิปดาต้องเป็นจำนวนเต็มในรูปแบบ DMS` };
      if (M >= 60 || Sx >= 60) return { err: `${ax}: ลิปดา/ฟิลิปดาต้องน้อยกว่า 60` };
      const val = D + M / 60 + Sx / 3600; if (val > max) return { err: `${ax}: เกิน ${max}°` };
      o[lat ? "lat" : "lon"] = val * (/[SW]/.test(r.querySelector(".ce-hem").dataset.hem) ? -1 : 1); }
    return o; };
  ce.set = (lat, lon) => {
    const parts = (a, f) => { a = Math.abs(a); if (f === "DD") return [+a.toFixed(6)];
      if (f === "DDM") { let d = Math.floor(a), m = +((a - d) * 60).toFixed(3); if (m >= 60) { d++; m = 0; } return [d, m]; }
      let d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), sc = +((mf - m) * 60).toFixed(1); if (sc >= 60) { sc = 0; m++; } if (m >= 60) { m = 0; d++; } return [d, m, sc]; };
    [["lat", lat, "N", "S"], ["lon", lon, "E", "W"]].forEach(([ax, v, p, n]) => { const r = q(`.ce-row[data-ax="${ax}"]`), h = r.querySelector(".ce-hem");
      h.dataset.hem = h.textContent = v < 0 ? n : p; const ins = r.querySelectorAll("input"); parts(v, ce.fmt).forEach((x, i) => ins[i].value = x); });
    ce.exact = { lat, lon }; ce.snap = {}; qa(".ce-row").forEach(r => ce.snap[r.dataset.ax] = snapAx(r)); ce.show(); };
  ce.show = () => { const g = ce.get();
    if (g.err === "") { out.className = "ce-out"; out.textContent = ""; return; }
    if (g.err) { out.className = "ce-out bad"; out.textContent = g.err; return; }
    out.className = "ce-out ok"; out.innerHTML = `<b>${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}</b> • ${esc(vorFixStr(g.lat, g.lon))}`; };
  ce.init = (lat, lon) => { ce.fmt = S.cwpFmt || S.coord || "DD"; ce.exact = null; ce.render(); if (paste) paste.value = ""; if (lat != null) ce.set(lat, lon); else ce.show(); };
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-cef]");
    if (b && b.dataset.cef !== ce.fmt) { const g = ce.get(); ce.fmt = S.cwpFmt = b.dataset.cef; saveS(); ce.render(); if (g.lat != null) ce.set(g.lat, g.lon); else ce.show(); return; }
    const h = e.target.closest(".ce-hem"); if (h) { h.dataset.hem = h.textContent = { N: "S", S: "N", E: "W", W: "E" }[h.dataset.hem]; ce.show(); return; }
    if (e.target.closest("[data-ce-map]")) { const c = map.getCenter(); ce.set(c.lat, c.lng); return; }
    if (e.target.closest("[data-ce-gps]")) { const g = state.gps; if (g && g.lat != null) ce.set(g.lat, g.lon); else toast("ยังไม่มีตำแหน่ง GPS — เปิด GPS ก่อน"); }
  });
  root.addEventListener("keydown", e => { if (e.key !== "Enter" || !e.target.matches(".ce-f input")) return;   // Enter / "next" moves on, never submits
    e.preventDefault(); const all = qa(".ce-f input"), nx = all[all.indexOf(e.target) + 1]; if (nx) nx.focus(); else e.target.blur(); });
  root.addEventListener("input", e => { const t = e.target;
    if (t === paste) { const c = parseUserCoords(t.value); if (c) ce.set(c.lat, c.lon); else if (t.value.trim()) { out.className = "ce-out bad"; out.textContent = "อ่านพิกัดที่วางไม่ได้"; } return; }
    if (!t.matches(".ce-f input")) return;
    if (/^-/.test(t.value)) { t.value = t.value.replace(/^-+/, ""); const h = t.closest(".ce-row").querySelector(".ce-hem"); h.dataset.hem = h.textContent = { N: "S", E: "W" }[h.dataset.hem] || h.dataset.hem; }
    // DDM / DMS: jump to the next box once the whole degrees / minutes are typed
    const lat = t.closest(".ce-row").dataset.ax === "lat", i = +t.dataset.i, full = ce.fmt !== "DD" && ((i === 0 && t.value.length >= (lat ? 2 : 3)) || (i === 1 && ce.fmt === "DMS" && t.value.length >= 2)) && /^\d+$/.test(t.value);
    if (full) { const all = qa(".ce-f input"), nx = all[all.indexOf(t) + 1]; if (nx) nx.focus(); }
    ce.show(); });
  return ce;
}
const CWP_CE = mkCE($("cwp-ce"));
$("btn-toggle-cwp-form").onclick = () => { const f = $("cwp-form"); f.classList.toggle("hidden"); if (!f.classList.contains("hidden")) { CWP_CE.init(); lucide.createIcons(); } };
$("btn-cwp-cancel").onclick = () => $("cwp-form").classList.add("hidden");
function cwpFromForm(addRoute) { const n = $("cwp-name").value.trim(), c = CWP_CE.get(); if (!n) return toast("ใส่ชื่อ Waypoint"); if (c.err != null) return toast(c.err || "ใส่พิกัด"); upsertCwp(n, c.lat, c.lon); if (addRoute) window.addLL(c.lat, c.lon, n); map.flyTo([c.lat, c.lon], Math.max(map.getZoom(), 10)); $("cwp-form").reset(); $("cwp-form").classList.add("hidden"); }
$("btn-cwp-pin").onclick = () => cwpFromForm(false);
$("cwp-form").addEventListener("submit", e => { e.preventDefault(); cwpFromForm(true); });
// ---- save-waypoint dialog: the name is typed in a dialog pinned to the top of the screen, so the
// on-screen keyboard cannot cover it, and the map popup closes to leave the map free ----
let wpDlg = null;
function wpDlgMode(edit) {
  $("wp-dlg-title-t").textContent = edit ? (wpDlg.mode === "route" ? `แก้ไขจุดบิน WP ${wpDlg.idx + 1}` : "แก้ไข Waypoint") : "บันทึก Waypoint";
  $("wp-dlg-route").classList.toggle("hidden", !!edit); $("wp-dlg-move").classList.toggle("hidden", !edit);
  $("wp-dlg-save").textContent = edit ? "บันทึกการแก้ไข" : "บันทึก WP";
  WPD_CE.init(wpDlg.lat, wpDlg.lon);
}
// coordinates in the dialog (DD / DDM / DMS boxes); untouched boxes keep the exact original position
const WPD_CE = mkCE($("wp-dlg-ce"));
const wpDlgCoords = () => { const c = WPD_CE.get(); return c.err != null ? null : c; };
function wpDlgInfo(lat, lon) {   // VOR fix + terrain elevation of the point in the waypoint dialog
  const el = $("wp-dlg-info"), fix = vorFixStr(lat, lon); el.textContent = `${fix} • ELEV …`;
  elevFtAt(lat, lon).then(r => { if (wpDlg && wpDlg.lat === lat && wpDlg.lon === lon) el.textContent = `${fix} • ELEV ${fmt(Math.max(0, Math.round(r.ft)))} ft`; }, () => { el.textContent = `${fix} • ELEV —`; });
}
window.openWpDlg = (lat, lon) => {
  wpDlg = { lat, lon, mode: "new" }; map.closePopup(); wpDlgMode(false);
  $("wp-dlg-ll").textContent = fmtLL(lat, lon); wpDlgInfo(lat, lon);
  const n = $("wp-dlg-name"); n.value = `WP${state.cwps.length + 1}`;
  $("wp-dlg").classList.remove("hidden"); lucide.createIcons();
  setTimeout(() => { n.focus(); n.select(); }, 60);
};
function closeWpDlg() { $("wp-dlg").classList.add("hidden"); wpDlg = null; document.activeElement && document.activeElement.blur && document.activeElement.blur(); }
// edit a saved waypoint (◆) or a route point: name + coordinates, or drag it on the map
function openWpEdit(mode, idx) {
  const w = mode === "cwp" ? state.cwps[idx] : state.route[idx]; if (!w) return;
  wpDlg = { lat: w.lat, lon: w.lon, mode, idx }; map.closePopup(); wpDlgMode(true);
  $("wp-dlg-ll").textContent = fmtLL(w.lat, w.lon); wpDlgInfo(w.lat, w.lon);
  const n = $("wp-dlg-name"); n.value = w.id; $("wp-dlg").classList.remove("hidden"); lucide.createIcons(); setTimeout(() => { n.focus(); n.select(); }, 60);
}
window.editCwp = i => openWpEdit("cwp", i);
window.editRouteWp = i => openWpEdit("route", i);
function applyWpEdit(name, lat, lon) {
  const d = wpDlg;
  if (d.mode === "cwp") {
    const c = state.cwps[d.idx], old = c.id, real = c.est && (Math.abs(c.lat - lat) > 1e-7 || Math.abs(c.lon - lon) > 1e-7);
    if (real) name = name.replace(/^\?\s*/, "") || name;   // an estimated point put at its real place: no longer marked "?"
    if (state.cwps.some((x, j) => j !== d.idx && x.id.toLowerCase() === name.toLowerCase())) { toast(`มี Waypoint ชื่อ ${name} อยู่แล้ว`); return false; }
    if (old.toLowerCase() !== name.toLowerCase()) forget(K.wps, { ...c });
    if (real) Object.assign(c, { est: 0, src: "ผู้ใช้กำหนดตำแหน่งเอง" });
    Object.assign(c, { id: name, name, lat, lon, t: Date.now() + 1 }); saveList(K.wps);
    let n = 0; state.route.forEach(w => { if (w.kind === "CW" && w.id === old) { Object.assign(w, { id: name, name, lat, lon }); n++; } });   // keep route points that use it in step
    if (n) afterRouteChange(); toast(`แก้ไข ${name} แล้ว${n ? ` (อัปเดตในเส้นทาง ${n} จุด)` : ""}`);
  } else {
    const w = state.route[d.idx], moved = Math.abs(w.lat - lat) > 1e-7 || Math.abs(w.lon - lon) > 1e-7, renamed = name !== w.id;
    if (!moved && !renamed) return true;
    Object.assign(w, { id: name, name, lat, lon }); if ((moved || renamed) && w.kind !== "USR" && w.kind !== "CW") w.kind = "USR";
    afterRouteChange(); toast(`แก้ไขจุดบิน WP ${d.idx + 1} แล้ว`);
  }
  return true;
}
// drag the waypoint being edited to a new position (works with the route lock on)
function wpDlgMove() {
  const d = wpDlg, name = $("wp-dlg-name").value.trim().toUpperCase().slice(0, 24) || "WP"; closeWpDlg(); wpDlg = d;
  const mk = L.marker([d.lat, d.lon], { draggable: true, pane: "routePane", zIndexOffset: 1000, icon: L.divIcon({ className: "", iconSize: [44, 44], iconAnchor: [22, 22], html: `<div class="ms-end"><i style="background:#f5a524;color:#1a1205">✥</i></div>` }) }).addTo(map);
  map.panTo([d.lat, d.lon]); toast(`ลาก ${name} ไปตำแหน่งใหม่ แล้วปล่อย`);
  mk.on("dragstart", () => routeDragStart()); mk.on("dragend", () => { routeDragEnd(); const p = mk.getLatLng(); mk.remove(); wpDlg = d; applyWpEdit(name, p.lat, p.lng); wpDlg = null; });
}
function wpDlgCommit(addRoute) {
  if (!wpDlg) return;
  if (wpDlg.mode !== "new") {
    const n = $("wp-dlg-name").value.trim().toUpperCase().slice(0, 24), c = wpDlgCoords();
    if (!n) return toast("ใส่ชื่อ Waypoint"); if (!c) return toast("รูปแบบพิกัดไม่ถูกต้อง");
    if (applyWpEdit(n, c.lat, c.lon)) closeWpDlg(); return;
  }
  { const c = wpDlgCoords(); if (!c) return toast("รูปแบบพิกัดไม่ถูกต้อง"); wpDlg.lat = c.lat; wpDlg.lon = c.lon; }
  const n = $("wp-dlg-name").value.trim().toUpperCase().slice(0, 24) || `WP${state.cwps.length + 1}`, { lat, lon } = wpDlg;
  upsertCwp(n, lat, lon); if (addRoute) window.addLL(lat, lon, n); closeWpDlg(); toast(addRoute ? `บันทึก ${n} และเพิ่มเข้าเส้นทางแล้ว` : `บันทึก ${n} แล้ว`);
}
$("wp-dlg-form").addEventListener("submit", e => { e.preventDefault(); wpDlgCommit(false); });
$("wp-dlg").addEventListener("click", e => { if (e.target.closest("[data-close]")) closeWpDlg(); else if (e.target.closest('[data-act="route"]')) wpDlgCommit(true); else if (e.target.closest('[data-act="move"]')) wpDlgMove(); });
window.saveMapWp = (lat, lon, inputId) => { const n = ($(inputId)?.value || "").trim() || `WP-${lat.toFixed(2)}-${lon.toFixed(2)}`; upsertCwp(n, lat, lon); map.closePopup(); toast(`บันทึก ${n} แล้ว`); };

function renderSavedRoutes() {
  $("saved-routes-count").textContent = state.savedRoutes.length;
  $("saved-routes-list").innerHTML = state.savedRoutes.length ? state.savedRoutes.map(s => `<div class="flex items-center gap-2 bg-[#070b14] border border-[#1c2638] rounded-xl px-2 py-1.5"><div class="min-w-0 flex-1"><div class="text-[13px] text-emerald-300 font-semibold truncate">${esc(s.name)}</div><div class="mono text-[11px] text-slate-400 truncate">${esc((s.route || []).map(w => w.id).join(" › "))}</div></div><button data-srl="${s.id}" class="btn btn-sm btn-go">ใช้</button><button data-sre="${s.id}" class="btn btn-sm">แก้</button><button data-srd="${s.id}" class="btn btn-sm btn-red">ลบ</button></div>`).join("")
    : `<div class="text-[12px] text-slate-400 text-center py-2">ยังไม่มีเส้นทางที่บันทึก</div>`;
}
$("saved-routes-list").addEventListener("click", e => {
  const l = e.target.closest("[data-srl]"), ed = e.target.closest("[data-sre]"), d = e.target.closest("[data-srd]");
  const find = id => state.savedRoutes.find(s => s.id === id);
  if (l) { if (RE.id) routeEditDone(false, true); const s = find(l.dataset.srl); state.route = s.route.map(w => ({ ...w })); afterRouteChange(); if (!isLg() && sheetState === "full") { setSheet("half"); setTimeout(fitRoute, 350); } else fitRoute(); toast(`โหลด "${s.name}"`); }
  if (ed) routeEditStart(find(ed.dataset.sre));
  if (d) { const s = find(d.dataset.srd); if (s) forget(K.routes, s); state.savedRoutes = state.savedRoutes.filter(x => x !== s); saveList(K.routes); }
});
// ---- edit a saved route on the map: it is shown with dragging unlocked and a bar with "บันทึก" (save back) / "ยกเลิก" ----
const RE = { id: null, prev: null, lock: null };
function routeEditStart(s) {
  if (!s) return; if (RE.id) routeEditDone(false, true);
  Object.assign(RE, { id: s.id, prev: state.route.map(w => ({ ...w })), lock: S.routeLock });
  state.route = (s.route || []).map(w => ({ ...w })); afterRouteChange();
  if (S.routeLock !== false) { S.routeLock = false; saveS(); renderRouteLock(); renderRoute(); }
  $("save-route-form").classList.add("hidden"); $("re-name").value = s.name; $("route-edit-bar").classList.remove("hidden"); lucide.createIcons();
  if (!isLg()) setSheet("peek"); setTimeout(fitRoute, 350);
  toast("ลากจุดเพื่อย้าย • ลากบนเส้นเพื่อแทรกจุด • แตะจุดเพื่อแก้ไข แล้วกด บันทึก");
}
// save: write the edited route back to the saved route (it stays the active route); cancel: restore the route that was active before
function routeEditDone(save, quiet) {
  const s = state.savedRoutes.find(x => x.id === RE.id);
  if (save) {
    if (state.route.length < 2) return toast("ต้องมีอย่างน้อย 2 จุด");
    const name = $("re-name").value.trim() || (s && s.name) || state.route.map(w => w.id).join(" - ");
    if (s) Object.assign(s, { name, route: state.route.map(w => ({ ...w })), updatedAt: Date.now() });
    else state.savedRoutes.unshift({ id: RE.id || `SR-${Date.now()}`, name, route: state.route.map(w => ({ ...w })), updatedAt: Date.now() });
    saveList(K.routes); toast(`บันทึก "${name}" แล้ว`);
  } else if (!quiet) { state.route = RE.prev || []; afterRouteChange(); toast("ยกเลิกการแก้ไข — กลับไปเส้นทางเดิม"); }
  if (RE.lock !== false && S.routeLock === false) { S.routeLock = RE.lock ?? true; saveS(); renderRouteLock(); renderRoute(); }
  Object.assign(RE, { id: null, prev: null, lock: null }); $("route-edit-bar").classList.add("hidden");
}
$("re-save").onclick = () => routeEditDone(true);
$("re-cancel").onclick = () => routeEditDone(false);
$("re-name").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); routeEditDone(true); } });
$("btn-open-save-route").onclick = () => { if (state.route.length < 2) return toast("ต้องมีอย่างน้อย 2 จุด"); $("edit-route-id").value = ""; $("save-route-name").value = state.route.map(w => w.id).join(" - "); $("save-route-form").classList.remove("hidden"); };
$("btn-cancel-save-route").onclick = () => $("save-route-form").classList.add("hidden");
$("save-route-form").addEventListener("submit", e => {
  e.preventDefault(); const name = $("save-route-name").value.trim(), id = $("edit-route-id").value; if (!name) return;
  if (id) { const s = state.savedRoutes.find(x => x.id === id); if (s) { s.name = name; if (state.route.length >= 2) s.route = state.route.map(w => ({ ...w })); s.updatedAt = Date.now(); } }
  else state.savedRoutes.unshift({ id: `SR-${Date.now()}`, name, route: state.route.map(w => ({ ...w })), updatedAt: Date.now() });
  saveList(K.routes); $("save-route-form").classList.add("hidden"); toast(`บันทึก "${name}" แล้ว`);
});
$("btn-undo").onclick = () => routeUndo(false); $("btn-redo").onclick = () => routeUndo(true);
$("btn-clear-route").onclick = () => { const trk = !$("trk-chip").classList.contains("hidden"); if (trk) clearTracks(); if (!state.route.length) { if (trk) toast("ล้างเส้นที่บินออกจากแผนที่แล้ว"); return; } state._undo = state.route.slice(); state.route = []; afterRouteChange(); toast("ล้างเส้นทางแล้ว — กด ↶ เพื่อย้อนกลับ"); };
$("btn-invert-route").onclick = () => { if (state.route.length < 2) return; state.route.reverse(); afterRouteChange(); toast("กลับทิศเส้นทางแล้ว"); };
function mapPad() {
  const top = 76, sheet = isLg() ? 0 : parseInt(getComputedStyle(document.documentElement).getPropertyValue("--sheet-h")) || 0;
  const right = isLg() && !document.body.classList.contains("panel-collapsed") ? 470 : 24;
  // the padding must leave room for the route: with the sheet pulled up it can exceed the map height,
  // and Leaflet then picks the maximum zoom (map "zooms right in")
  const sz = map.getSize(), bottom = Math.min(sheet + 24, Math.max(24, sz.y - top - Math.max(140, sz.y * .3))), r = Math.min(right, Math.max(24, sz.x - 64 - 160));
  return { paddingTopLeft: [64, top], paddingBottomRight: [r, bottom], maxZoom: 13 };
}
function fitRoute() { if (state.route.length >= 2) map.fitBounds(L.latLngBounds(state.route.map(w => [w.lat, w.lon])), mapPad()); else if (state.route[0]) map.flyTo([state.route[0].lat, state.route[0].lon], 10); }
$("btn-fit-route").onclick = () => {
  if (state.route.length) { fitRoute(); toast(state.route.length >= 2 ? `ซูมพอดีเส้นทาง ${state.route[0].id} → ${state.route[state.route.length - 1].id}` : `ไปที่ ${state.route[0].id}`); }
  else { map.fitBounds([[5.6, 97.3], [20.5, 105.7]], mapPad()); toast("ยังไม่มีเส้นทาง — แสดงภาพรวมประเทศไทย"); }
};

// =========================================================================
// 10. SETTINGS BINDING
// =========================================================================
const BIND = { "s-tas": "tas", "s-burn": "burn", "s-alt": "alt", "s-var": "varW", "s-wdir": "wdir", "s-wspd": "wspd", "s-fob": "fob", "s-cap": "cap", "s-taxi": "taxi", "s-cont": "cont", "s-res": "res", "s-extra": "extra", "s-bew": "bew", "s-mtow": "mtow", "s-crew": "crew", "s-pax": "pax", "s-cargo": "cargo", "s-vismin": "vismin", "s-ceilmin": "ceilmin" };
function fillInputs() { for (const [id, k] of Object.entries(BIND)) $(id).value = S[k] ? S[k] : (["varW", "taxi", "cont", "res", "crew", "vismin", "ceilmin"].includes(k) ? S[k] : ""); $("s-etd").value = S.etd || ""; $("coord-format-select").value = S.coord; renderBmGallery(); }
for (const [id, k] of Object.entries(BIND)) $(id).addEventListener("input", e => {
  S[k] = num(e.target.value); if (["tas", "burn", "bew", "mtow", "cap"].includes(k)) { S.preset = "custom"; $("s-preset").value = "custom"; }
  saveS(); renderRoute(); if (k === "alt") scheduleTerrainOverlay(); if (k === "vismin" || k === "ceilmin") { renderAirportsList(); renderWxCards(); renderMetarLayer(); }
});
$("s-etd").addEventListener("change", e => { S.etd = e.target.value; saveS(); renderRoute(); if (map.hasLayer(L_wind)) scheduleWind(); if (map.hasLayer(L_iso)) scheduleIso(); });
$("s-altn").addEventListener("change", e => { S.altn = e.target.value; saveS(); renderRoute(); });
$("s-preset").addEventListener("change", e => { const p = HELI_PRESETS[e.target.value]; S.preset = e.target.value; if (p && p.tas) { Object.assign(S, { tas: p.tas, burn: p.burn, fob: p.fob, cap: p.cap, bew: p.bew, mtow: p.mtow }); fillInputs(); } saveS(); renderRoute(); toast(p.tas ? `ตั้งค่า ${p.name} (ค่าประมาณ — ตรวจกับ RFM)` : "กำหนดเอง"); });
$("btn-pax-calc").onclick = () => { S.pax = num($("pax-n").value) * 190; $("s-pax").value = S.pax; saveS(); renderRoute(); };

// =========================================================================
// 11. MAP INTERACTION, GPS
// =========================================================================
$("bm-gallery").addEventListener("click", e => { const b = e.target.closest("[data-bm]"); if (b) setBasemap(b.dataset.bm); });
$("coord-format-select").onchange = e => { S.coord = e.target.value; saveS(); renderRoute(); renderCwps(); renderAirportsList(); renderMapMarkers(); map.closePopup(); };
const LAYER_TOGGLES = ["tg-airports", "tg-navaids", "tg-vfr", "tg-cwp", "tg-notams", "tg-rings", "tg-terrain", "tg-radar", "tg-metar", "tg-wind", "tg-isobar", "tg-sat", "tg-osm-heli", "tg-osm-power", "tg-osm-obst", "tg-asp-p", "tg-asp-r", "tg-asp-d", "tg-asp-tra", "tg-asp-adiz"];
function saveLayers() { const o = {}; LAYER_TOGGLES.forEach(id => o[id] = $(id).checked); o.windLevel = $("wind-level").value; o.wxSrc = $("wx-src").value; o.satLayer = $("sat-layer").value; o.satDay = $("sat-day").value; LS.set(K.layers, o); }
const tg = (id, layer, extra) => $(id).addEventListener("change", e => { e.target.checked ? layer.addTo(map) : map.removeLayer(layer); extra && extra(e.target.checked); saveLayers(); if (typeof PL !== "undefined") pointsRedraw(); });
tg("tg-airports", L_ap); tg("tg-navaids", L_nav); tg("tg-vfr", L_vfr); tg("tg-cwp", L_cwp); tg("tg-notams", L_notam); tg("tg-rings", L_ring);
tg("tg-terrain", L_terr, scheduleTerrainOverlay);
tg("tg-metar", L_metar, on => on && !Object.keys(state.metar).length && loadMetar());
tg("tg-wind", L_wind, on => on ? scheduleWind(0) : setSrc("ลม", null));
tg("tg-isobar", L_iso, on => on ? scheduleIso(0) : setSrc("ความกดอากาศ", null));
tg("tg-osm-heli", L_osmHeli, () => scheduleOsm(0)); tg("tg-osm-power", L_osmPower, () => scheduleOsm(0)); tg("tg-osm-obst", L_osmObst, () => scheduleOsm(0));
$("tg-radar").addEventListener("change", () => { applyRadar(state.radar.index); saveLayers(); });
$("wx-src").addEventListener("change", () => { const r = state.radar; if (r.playing) $("btn-radar-play").click(); saveLayers(); loadRadar(); });
$("tg-sat").addEventListener("change", () => { applySat(); saveLayers(); });
["sat-layer", "sat-day"].forEach(id => $(id).addEventListener("change", () => { if (!$("tg-sat").checked) $("tg-sat").checked = true; applySat(); saveLayers(); }));
$("wind-level").addEventListener("change", () => { if (!$("tg-wind").checked) { $("tg-wind").checked = true; L_wind.addTo(map); } scheduleWind(0); saveLayers(); });

function setAddMode(on) {
  state.addWpMode = on; $("add-wp-label").textContent = `แตะแผนที่เพิ่มจุด: ${on ? "เปิด" : "ปิด"}`;
  $("btn-add-wp-mode").classList.toggle("on", on); $("addmode-banner").classList.toggle("hidden", !on);
  map.getContainer().style.cursor = on ? "crosshair" : "";
  if (on && !isLg() && sheetState !== "peek") setSheet("peek");
}
$("btn-add-wp-mode").onclick = () => setAddMode(!state.addWpMode);
$("btn-route-lock").onclick = () => setRouteLock(S.routeLock !== false ? false : true);
$("addmode-off").onclick = () => setAddMode(false);
$("btn-zoom-in").onclick = () => map.zoomIn(); $("btn-zoom-out").onclick = () => map.zoomOut();
$("btn-layers").onclick = () => { const p = $("layer-panel"); p.classList.toggle("hidden"); $("btn-layers").classList.toggle("on", !p.classList.contains("hidden")); };
$("btn-layers-close").onclick = () => { $("layer-panel").classList.add("hidden"); $("btn-layers").classList.remove("on"); };
// Flightradar24: the web link opens the FR24 app when it is installed (universal / app link), centred on the map
const fr24Url = (la, lo, z) => `https://www.flightradar24.com/${la.toFixed(2)},${lo.toFixed(2)}/${Math.max(6, Math.min(14, Math.round(z)))}`;
map.on("moveend", () => { const c = map.getCenter(); $("btn-fr24").href = fr24Url(c.lat, c.lng, map.getZoom()); scheduleOsm(); if (map.hasLayer(L_wind)) scheduleWind(); });

async function elevAt(lat, lon) { const d = await (await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`)).json(); return d.elevation[0]; }
// ---- terrain elevation line in waypoint pop-ups: <div data-elev="lat,lon"> is filled when the pop-up opens.
// Open-Meteo (Copernicus DEM 90 m) first, SRTM terrarium tiles as fallback (also works offline once cached).
const ELEV_MEMO = new Map();
const elevDiv = (lat, lon) => `<div class="mono text-[11px] font-bold text-amber-300" data-elev="${(+lat).toFixed(5)},${(+lon).toFixed(5)}">ELEV …</div>`;
function elevFtAt(lat, lon) {
  const k = `${lat.toFixed(4)},${lon.toFixed(4)}`; if (ELEV_MEMO.has(k)) return ELEV_MEMO.get(k);
  const p = elevAt(lat, lon).then(m => ({ ft: m * 3.28084, src: "DEM 90 m" })).catch(() => demElevFt(lat, lon).then(ft => ({ ft, src: "SRTM" })));
  p.catch(() => ELEV_MEMO.delete(k)); ELEV_MEMO.set(k, p); if (ELEV_MEMO.size > 300) ELEV_MEMO.delete(ELEV_MEMO.keys().next().value); return p;
}
function fillElev(root) {
  if (!root) return;
  root.querySelectorAll("[data-elev]:not([data-done])").forEach(el => {
    el.dataset.done = "1"; const [la, lo] = el.dataset.elev.split(",").map(Number);
    elevFtAt(la, lo).then(r => { const ft = Math.max(0, Math.round(r.ft)); el.textContent = `ELEV ${fmt(ft)} ft (${Math.round(ft / 3.28084)} m) • ภูมิประเทศ ${r.src}`; }, () => { el.textContent = "ELEV — (ต้องมีอินเทอร์เน็ต)"; el.classList.replace("text-amber-300", "text-slate-500"); });
  });
}
map.on("popupopen", e => fillElev(e.popup.getElement()));
// =========================================================================
// MEASURE TOOL — hold two fingers still on the map (~0.6 s) to measure between them.
// Shows distance, magnetic heading/GS/time/fuel out and back (planning TAS, burn and wind).
// Both ends can be dragged; a single tap on the map closes it. Desktop: press M.
// =========================================================================
const MS = { on: false, m: map, a: null, b: null, line: null, lbl: null, ma: null, mb: null, grp: L.layerGroup() };   // m = map being measured on (main or fly map)
function msLeg(tc, dist) {
  const tas = num(S.tas), burn = num(S.burn), wd = num(S.wdir), ws = num(S.wspd); const { wca, gs } = windTriangle(tas, tc, wd, ws);
  const h = gs > 0 ? dist / gs : 0; return { mh: toMag((tc + wca + 360) % 360), mc: toMag(tc), gs, h, fuel: h * burn };
}
function msHtml() {
  const a = MS.a, b = MS.b, d = distNM(a.lat, a.lng, b.lat, b.lng), tc = brgT(a.lat, a.lng, b.lat, b.lng), out = msLeg(tc, d), back = msLeg((tc + 180) % 360, d);
  const tas = num(S.tas) > 0, burn = num(S.burn) > 0, ws = num(S.wspd);
  const row = (n, l) => `<div class="ms-row"><span class="ms-k">${n}</span><b>${pad3(Math.round(tas ? l.mh : l.mc) % 360)}°M</b>${tas ? `<span>GS ${Math.round(l.gs)} kt</span><span>${l.gs > 0 ? hhmm(l.h) : "--:--"}</span>` : ""}${tas && burn && l.gs > 0 ? `<span>${fmt(Math.round(l.fuel))} lb</span>` : ""}</div>`;
  const rt = tas && out.gs > 0 && back.gs > 0 ? `<div class="ms-row ms-tot"><span class="ms-k">ไป-กลับ</span><b>${hhmm(out.h + back.h)}</b>${burn ? `<b>${fmt(Math.round(out.fuel + back.fuel))} lb</b>` : ""}</div>` : "";
  return `<div class="ms-card"><div class="ms-head"><b>${d < 10 ? d.toFixed(2) : d.toFixed(1)} NM</b><span>${(d * 1.852).toFixed(1)} km</span><button type="button" class="ms-x" aria-label="ปิดการวัดระยะ">✕</button></div>
    ${row("ไป", out)}${row("กลับ", back)}${rt}
    <div class="ms-note">${tas ? `TAS ${fmt(num(S.tas))} kt${burn ? ` • ${fmt(num(S.burn))} lb/h` : " • ยังไม่ตั้งอัตราสิ้นเปลือง"} • ลม ${ws > 0 ? `${pad3(num(S.wdir))}/${Math.round(ws)}` : "สงบ"}` : "ตั้ง TAS / อัตราสิ้นเปลืองในแท็บน้ำมัน เพื่อคำนวณเวลาและน้ำมัน"}</div></div>`;
}
function msHtmlCompact() {   // two-line strip for the small fly-mode map
  const a = MS.a, b = MS.b, d = distNM(a.lat, a.lng, b.lat, b.lng), tc = brgT(a.lat, a.lng, b.lat, b.lng), out = msLeg(tc, d), back = msLeg((tc + 180) % 360, d);
  const tas = num(S.tas) > 0, burn = num(S.burn) > 0, ok = tas && out.gs > 0 && back.gs > 0;
  const leg = (n, l) => `<span><span class="ms-k2">${n}</span> <b>${pad3(Math.round(tas ? l.mh : l.mc) % 360)}°M</b>${ok ? ` ${hhmm(l.h)}` : ""}${ok && burn ? ` ${fmt(Math.round(l.fuel))} lb` : ""}</span>`;
  return `<div class="ms-card ms-strip"><div class="ms-head"><b>${d < 10 ? d.toFixed(2) : d.toFixed(1)} NM</b>${ok ? `<span class="ms-k2">ไป-กลับ</span><b class="ms-g">${hhmm(out.h + back.h)}${burn ? ` • ${fmt(Math.round(out.fuel + back.fuel))} lb` : ""}</b>` : `<span>${(d * 1.852).toFixed(1)} km</span>`}<button type="button" class="ms-x" aria-label="ปิดการวัดระยะ">✕</button></div>
    <div class="ms-row">${leg("ไป", out)}${leg("กลับ", back)}</div></div>`;
}
function msDraw() {
  const a = MS.a, b = MS.b; MS.line.setLatLngs([a, b]);
  const m = MS.m, pa = m.latLngToContainerPoint(a), pb = m.latLngToContainerPoint(b), mid = m.containerPointToLatLng(pa.add(pb).divideBy(2));
  MS.lbl.setLatLng(mid);
  if (m !== map) {   // fly map is short and covered by instruments: dock the card at the top or bottom, away from the line
    const d = msDock(m); d.innerHTML = msHtmlCompact(); d.style.display = ""; d.classList.toggle("ms-dock-bottom", (pa.y + pb.y) / 2 < m.getSize().y / 2); return; }
  const w = MS.lbl.getElement() && MS.lbl.getElement().querySelector(".ms-wrap"); if (w) { w.innerHTML = msHtml(); w.classList.toggle("ms-below", (pa.y + pb.y) / 2 < 200); }
}
function startMeasure(a, b, m = map) {
  clearMeasure(); MS.m = m; if (!m.getPane("measurePane")) m.createPane("measurePane").style.zIndex = 660; MS.grp.addTo(m); MS.on = true; MS.a = L.latLng(a); MS.b = L.latLng(b);
  MS.line = L.polyline([MS.a, MS.b], { pane: "measurePane", color: "#38bdf8", weight: 3.5, dashArray: "8 7", interactive: false }).addTo(MS.grp);
  const end = c => L.divIcon({ className: "", iconSize: [44, 44], iconAnchor: [22, 22], html: `<div class="ms-end"><i>${c}</i></div>` });
  MS.ma = L.marker(MS.a, { icon: end("A"), draggable: true, pane: "measurePane", zIndexOffset: 1000 }).addTo(MS.grp);
  MS.mb = L.marker(MS.b, { icon: end("B"), draggable: true, pane: "measurePane", zIndexOffset: 1000 }).addTo(MS.grp);
  MS.ma.on("drag", e => { snapDrag(e.target, MS.m); MS.a = e.target.getLatLng(); msDraw(); }); MS.mb.on("drag", e => { snapDrag(e.target, MS.m); MS.b = e.target.getLatLng(); msDraw(); });
  MS.ma.on("dragend", snapEnd); MS.mb.on("dragend", snapEnd);
  MS.lbl = L.marker(MS.a, { pane: "measurePane", interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="ms-wrap"></div>` }) }).addTo(MS.grp);
  MS.lbl.getElement().addEventListener("click", e => { if (e.target.closest(".ms-x")) { e.stopPropagation(); clearMeasure(); } });
  L.DomEvent.disableClickPropagation(MS.lbl.getElement());
  msDraw(); if (navigator.vibrate) navigator.vibrate(40);
}
function msDock(m) {
  if (!MS.dock) { MS.dock = document.createElement("div"); MS.dock.className = "ms-dock"; m.getContainer().parentElement.appendChild(MS.dock);
    L.DomEvent.disableClickPropagation(MS.dock); MS.dock.addEventListener("click", e => { if (e.target.closest(".ms-x")) clearMeasure(); }); }
  return MS.dock;
}
function clearMeasure() { if (!MS.on) return; MS.on = false; MS.grp.clearLayers(); MS.grp.remove(); if (MS.dock) MS.dock.style.display = "none"; }
function msAttach(m) {   // one tap closes, label follows zoom
  m.on("zoomend", () => { if (MS.on && MS.m === m) msDraw(); });
  if (m !== map) m.on("click", () => { if (MS.on) clearMeasure(); });
  // two-finger long-press detection (capture phase, before Leaflet's pinch-zoom)
  const el = m.getContainer(); let tm = null, p0 = null;
  const pts = t => [...t].slice(0, 2).map(x => { const r = el.getBoundingClientRect(); return L.point(x.clientX - r.left, x.clientY - r.top); });
  const cancel = () => { clearTimeout(tm); tm = null; p0 = null; };
  el.addEventListener("touchstart", e => {
    if (e.touches.length !== 2) return cancel();
    if (e.target.closest(".leaflet-marker-icon,.leaflet-popup,.ms-wrap")) return;
    p0 = pts(e.touches); clearTimeout(tm);
    tm = setTimeout(() => { if (!p0) return; const [a, b] = p0; cancel(); startMeasure(m.containerPointToLatLng(a), m.containerPointToLatLng(b), m); }, 600);
  }, { capture: true, passive: true });
  el.addEventListener("touchmove", e => { if (!p0) return; if (e.touches.length !== 2) return cancel(); const p = pts(e.touches); if (p[0].distanceTo(p0[0]) > 14 || p[1].distanceTo(p0[1]) > 14) cancel(); }, { capture: true, passive: true });
  el.addEventListener("touchend", cancel, { capture: true, passive: true }); el.addEventListener("touchcancel", cancel, { capture: true, passive: true });
}
msAttach(map);
function measureFromCenter() { const m = map, s = m.getSize(), c = m.containerPointToLatLng(L.point(s.x * .35, s.y * .45)), d = m.containerPointToLatLng(L.point(s.x * .65, s.y * .4)); startMeasure(c, d, m); }
map.on("click", async e => {
  if (MS.on) { clearMeasure(); return; }   // one tap closes the measure tool
  const { lat, lng } = e.latlng;
  if (state.sarPick) { state.sarPick = false; map.getContainer().style.cursor = ""; setDatum({ lat, lon: lng }, "จุดที่แตะ"); switchTab("sar"); if (!isLg()) setSheet("half"); return; }
  if (state.addWpMode) { window.addLL(lat, lng); return; }
  if (!$("layer-panel").classList.contains("hidden") && !isLg()) { $("btn-layers-close").click(); return; }
  { const h = PL.hit(e.containerPoint); if (h) { L.popup({ offset: [0, -6], maxWidth: 320 }).setLatLng([h.lat, h.lon]).setContent(h.popup().replace(/<\/div>\s*$/, aspPopupHtml(h.lat, h.lon) + notamHint(h.lat, h.lon) + "</div>")).openOn(map); return; } }
  if (openNotamsAt(e.latlng)) return;
  const ts = Date.now(), pid = `ep${ts}`, nid = `en${ts}`, def = `WP-${lat.toFixed(2)}-${lng.toFixed(2)}`;
  L.popup().setLatLng(e.latlng).setContent(`<div class="text-xs space-y-1.5 min-w-[230px]"><div class="mono text-[12px] text-cyan-300">${fmtLL(lat, lng)}</div><div id="${pid}" class="mono font-bold text-amber-300">ELEV …</div><div class="mono text-[11px] text-sky-300">${vorFixStr(lat, lng)}</div>
    <div class="grid grid-cols-3 gap-1"><button onclick="openWpDlg(${lat},${lng})" class="btn btn-sm text-cyan-300">บันทึก WP</button><button onclick="addLL(${lat},${lng})" class="btn btn-sm btn-go">+ เส้นทาง</button><button onclick="dtoKey('LL:${lat},${lng}')" class="btn btn-sm dto-btn">D→</button></div>${aspPopupHtml(lat, lng)}</div>`, { maxWidth: 320 }).openOn(map);
  try { const m = await elevAt(lat, lng); const ft = Math.max(0, Math.round(m * 3.28084)); const el = $(pid); if (el) el.textContent = `ELEV ${fmt(ft)} ft (${Math.round(m)} m)`; $("hud-elev").textContent = `${fmt(ft)} ft`; } catch (_) { const el = $(pid); if (el) el.textContent = "ELEV —"; }
});
let elevDeb = null;
map.on("mousemove", e => {
  const { lat, lng } = e.latlng; state.lastCursor = { lat, lon: lng };
  $("hud-coords").textContent = fmtLL(lat, lng); $("hud-vor").textContent = vorFixStr(lat, lng);
  clearTimeout(elevDeb); elevDeb = setTimeout(async () => { try { const m = await elevAt(lat, lng); $("hud-elev").textContent = `${fmt(Math.max(0, m * 3.28084))} ft`; } catch (_) {} }, 600);
});

let lastFix = null, wakeLock = null;
function onGps(pos) {
  const c = pos.coords, now = Date.now(); let gs = c.speed != null && c.speed >= 0 ? c.speed * 1.94384 : null, trk = c.heading != null && !isNaN(c.heading) ? c.heading : null;
  if (lastFix && (gs == null || trk == null)) { const d = distNM(lastFix.lat, lastFix.lon, c.latitude, c.longitude), dt = (now - lastFix.t) / 3600e3; if (dt > 0 && d > .003) { if (gs == null) gs = d / dt; if (trk == null) trk = brgT(lastFix.lat, lastFix.lon, c.latitude, c.longitude); } }
  state.gps = { lat: c.latitude, lon: c.longitude, alt: c.altitude != null ? c.altitude * 3.28084 : null, gs: gs ?? 0, trk: trk ?? (state.gps?.trk ?? 0), acc: c.accuracy, t: now };
  lastFix = { lat: c.latitude, lon: c.longitude, t: now };
  onFlyFix(); flightDetect(state.gps); drawGps(); if (navActive()) updateFly();
}
// Planning map as a moving map: helicopter symbol, track vector, trail and optional follow.
// Following pauses while the user touches the map and stops when the map is dragged, so the
// route can still be edited normally.
let mainFollow = false, lastMapTouch = 0;
function setMainFollow(on) { mainFollow = on; $("btn-my-gps").classList.toggle("on", on); $("gps-btn-label").textContent = on ? "ติดตามตำแหน่ง: เปิด" : "ตำแหน่งฉัน"; }
function trackVector(g, minutes) {
  const dNm = g.gs * minutes / 60, R = 3440.065, b = toRad(g.trk), la1 = toRad(g.lat), lo1 = toRad(g.lon), dr = dNm / R;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(b)), lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
  return [[g.lat, g.lon], [toDeg(la2), toDeg(lo2)]];
}
function drawGps() {
  const g = state.gps; if (!g) return; L_gps.clearLayers();
  if (g.acc && g.acc < 5000) L.circle([g.lat, g.lon], { radius: g.acc, color: "#38bdf8", weight: 1, fillOpacity: .08, interactive: false }).addTo(L_gps);
  if (FM.trail.length > 1) L.polyline(FM.trail, { color: "#22d3ee", weight: 3, opacity: .75, interactive: false }).addTo(L_gps);
  const tgt = state.fly.dto || (state.fly.takeoff && !state.fly.landed ? state.route[state.fly.target] : null);
  if (tgt) L.polyline([[g.lat, g.lon], [tgt.lat, tgt.lon]], { color: "#22c55e", weight: 2.5, dashArray: "8,6", interactive: false }).addTo(L_gps);
  if (g.gs > 3) L.polyline(trackVector(g, 5), { color: "#fff", weight: 2.5, opacity: .9, interactive: false }).addTo(L_gps);
  drawOwn(g); trkChip();
  $("hud-gps").classList.remove("hidden");
  $("hud-gs").textContent = `${Math.round(g.gs)} kt`; $("hud-trk").textContent = g.gs > 3 ? `${pad3(toMag(g.trk))}°M` : "---"; $("hud-alt").textContent = g.alt != null ? `${fmt(g.alt)} ft` : "--";
  if (mainFollow && !state.addWpMode && !map._popup && Date.now() - lastMapTouch > 8000) map.panTo([g.lat, g.lon], { animate: true, duration: .5 });
}
map.on("dragstart", () => { if (mainFollow) { setMainFollow(false); toast("หยุดติดตามตำแหน่ง — แก้ไขแผนที่ได้ตามปกติ"); } });
map.getContainer().addEventListener("pointerdown", () => { lastMapTouch = Date.now(); }, { passive: true });
map.getContainer().addEventListener("wheel", () => { lastMapTouch = Date.now(); }, { passive: true });
let gpsWatch = null;
function startGps(fly) {
  if (!navigator.geolocation) { $("gps-btn-label").textContent = "ไม่มี GPS"; return; }
  if (gpsWatch == null) gpsWatch = navigator.geolocation.watchPosition(p => { const first = !state.gps; onGps(p); if (first && fly) map.flyTo([p.coords.latitude, p.coords.longitude], 11); }, () => { $("gps-btn-label").textContent = "GPS ปิด"; if (fly) toast("เข้าถึงตำแหน่ง GPS ไม่ได้"); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 });
}
$("btn-my-gps").onclick = () => {
  if (!state.gps) { startGps(true); setMainFollow(true); toast("กำลังหาตำแหน่ง GPS..."); return; }
  if (mainFollow) { setMainFollow(false); return; }
  setMainFollow(true); lastMapTouch = 0; map.flyTo([state.gps.lat, state.gps.lon], Math.max(map.getZoom(), 11));
};

// =========================================================================
// 12. FLY MODE
// =========================================================================
function saveFly() { LS.set(K.fly, { target: state.fly.target, takeoff: state.fly.takeoff, landed: state.fly.landed, dto: state.fly.dto || null }); }
function fillFlyWp() { const d = state.fly.dto; $("fly-wp").innerHTML = (d ? `<option value="dto">D→ ${esc(d.id)}</option>` : "") + state.route.map((w, i) => i ? `<option value="${i}">${i + 1}. ${esc(w.id)}</option>` : "").join(""); state.fly.target = Math.min(Math.max(1, state.fly.target), Math.max(1, state.route.length - 1)); $("fly-wp").value = d ? "dto" : state.fly.target; $("fly-dto").classList.toggle("on", !!d); }
async function setWake(on) { try { if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); else if (wakeLock) { await wakeLock.release(); wakeLock = null; } } catch (_) {} }

// ---- ownship symbol: top-view helicopter turned to the track, rotor turning while flying (dot when stopped on the ground) ----
// The mast is the centre of the box = the GPS position. Body and rotor are separate elements: only the rotor is animated
// (transform, on the GPU). One marker is kept for the whole flight — a new one per GPS fix would restart the rotor every second.
const OWN_SZ = 76, OWN = { mk: null, kind: "", rot: 0 };
const OWN_HELI = `<div class="own-heli"><svg class="own-body" viewBox="0 0 96 96" width="${OWN_SZ}" height="${OWN_SZ}">
  <circle cx="48" cy="48" r="39" fill="#020617" fill-opacity=".34" stroke="#38bdf8" stroke-opacity=".75" stroke-width="1.2"/>
  <defs><linearGradient id="oh-b" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#94a3b8"/><stop offset=".32" stop-color="#f8fafc"/><stop offset=".62" stop-color="#ffffff"/><stop offset="1" stop-color="#7c8ba1"/></linearGradient>
  <linearGradient id="oh-g" x1="0" x2=".6" y1="0" y2="1"><stop offset="0" stop-color="#7dd3fc"/><stop offset=".45" stop-color="#0c4a6e"/><stop offset="1" stop-color="#020617"/></linearGradient></defs>
  <g stroke="#0b1220" stroke-linecap="round" stroke-linejoin="round">
    <path d="M36.5 34v25M59.5 34v25" stroke-width="4.4"/><path d="M36.5 34v25M59.5 34v25" stroke="#cbd5e1" stroke-width="2"/>
    <path d="M37 40h22M37 54h22" stroke-width="2.4"/>
    <path d="M45.4 60h5.2l-1.3 30h-2.6z" fill="url(#oh-b)" stroke-width="1.3"/>
    <path d="M39 79.5l9-2.2 9 2.2v3.6l-9-1.2-9 1.2z" fill="#f59e0b" stroke-width="1.2"/>
    <path d="M46.6 84h2.8l.5 9h-3.8z" fill="#f59e0b" stroke-width="1.1"/><path d="M52 85.5v8" stroke-width="3"/><path d="M52 85.5v8" stroke="#e2e8f0" stroke-width="1.4"/>
    <path d="M48 17c6.6 0 10.2 8.2 10.6 18 .3 9.5-1.4 18-4.6 23.5-1.5 2.7-3 4.5-6 4.5s-4.5-1.8-6-4.5c-3.2-5.5-4.9-14-4.6-23.5C37.8 25.2 41.4 17 48 17z" fill="url(#oh-b)" stroke-width="1.6"/></g>
  <path d="M48 19.6c4.7 0 7.5 5.2 8.2 12.4-2.5 1.7-5.2 2.5-8.2 2.5s-5.7-.8-8.2-2.5c.7-7.2 3.5-12.4 8.2-12.4z" fill="url(#oh-g)"/><path d="M48 19.6v14.9" stroke="#e2e8f0" stroke-width="1"/>
  <path d="M42 24.5c.9-1.7 2-2.6 3.3-3" stroke="#e0f2fe" stroke-width="1.2" fill="none" stroke-linecap="round"/>
  <path d="M39.3 44c.4 5 1.5 9.5 3.2 12.8M56.7 44c-.4 5-1.5 9.5-3.2 12.8" stroke="#f59e0b" stroke-width="2" fill="none" stroke-linecap="round"/>
  <rect x="43.5" y="41" width="9" height="15" rx="4" fill="#334155"/><circle class="own-hit" cx="48" cy="48" r="25" fill="transparent"/></svg>
  <div class="own-rotor"><svg viewBox="0 0 96 96" width="${OWN_SZ}" height="${OWN_SZ}">
    ${[0, 90, 180, 270].map(a => `<g transform="rotate(${a} 48 48)"><path d="M48 48L48 9A39 39 0 0 0 24 17.3z" fill="#e2e8f0" opacity=".22"/><path d="M46.6 45L46 10.5q0-2 2-2t2 2L49.4 45z" fill="#f8fafc" stroke="#0b1220" stroke-width=".9"/><path d="M46.1 15h3.8v-4.5q0-1.6-1.9-1.6t-1.9 1.6z" fill="#f59e0b"/></g>`).join("")}
    <circle cx="48" cy="48" r="4" fill="#0b1220"/><circle cx="48" cy="48" r="2" fill="#f59e0b"/></svg></div></div>`;
function ownPopup() {
  const g = state.gps; return `<div class="text-xs space-y-1"><b>ตำแหน่ง GPS</b><div class="mono text-cyan-300">${fmtLL(g.lat, g.lon)}</div><div class="mono">GS ${Math.round(g.gs)} kt • TRK ${pad3(toMag(g.trk))}°M${g.alt != null ? ` • ${fmt(g.alt)} ft` : ""}</div><button onclick="addLL(${g.lat},${g.lon},'MY-POS')" class="btn btn-sm w-full">+ ใช้เป็นจุดในเส้นทาง</button></div>`;
}
function drawOwn(g) {
  const kind = g.gs > 3 || airborne() ? "heli" : "dot", sz = kind === "heli" ? OWN_SZ : 16;   // hovering in flight stays a helicopter
  if (!OWN.mk) OWN.mk = L.marker([g.lat, g.lon], { zIndexOffset: 900 }).bindPopup(ownPopup).addTo(map); else OWN.mk.setLatLng([g.lat, g.lon]);
  if (OWN.kind !== kind) { OWN.kind = kind; OWN.mk.setIcon(L.divIcon({ className: kind === "heli" ? "own-mk" : "", html: kind === "heli" ? OWN_HELI : `<div class="own-dot"></div>`, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] })); }
  if (kind !== "heli") return;
  if (g.gs > 3) OWN.rot += ((((g.trk || 0) - OWN.rot) % 360) + 540) % 360 - 180;   // shortest turn; keeps the last heading in the hover
  const el = OWN.mk.getElement(), h = el && el.querySelector(".own-heli"); if (h) h.style.transform = `rotate(${Math.round(OWN.rot)}deg)`;
}

// ---- flight state on the planning map (the full-screen moving map was removed) ----
// FM.trail = flown trail drawn on the planning map; FM.layers kept for SAR (no second map any more).
const FM = { map: null, layers: {}, trail: [] };
function airborne() { return !!(state.fly.takeoff && !state.fly.landed); }
function navActive() { return state.fly.on || airborne() || !!state.fly.dto; }
function drawFlyStatic() { renderRoute(); drawGps(); }
function drawFlyDynamic() { drawGps(); }
function onFlyFix() {
  const g = state.gps; if (!g || (g.gs < 3 && !airborne())) return;
  const last = FM.trail[FM.trail.length - 1];
  if (!last || distNM(last[0], last[1], g.lat, g.lon) > .03) { FM.trail.push([g.lat, g.lon]); if (FM.trail.length > 4000) FM.trail.shift(); }
}
// compact nav strip on the map while flying (or on a D→) with the pop-up closed
function syncFlyStrip() {
  const show = !state.fly.on && (airborne() || !!state.fly.dto) && (state.route.length > 1 || !!state.fly.dto);
  $("fly-strip").classList.toggle("hidden", !show);
  $("btn-flydata").classList.toggle("btn-amber", state.fly.on); $("flydata-dot").classList.toggle("hidden", !airborne());
}
function renderTkof() {
  const up = airborne(), b = $("fly-takeoff");
  b.className = `btn shrink-0 !px-2.5 ${up ? "btn-amber" : "btn-go"}`;
  $("fly-takeoff-t").textContent = up ? "Landing" : "Takeoff";
  $("fly-takeoff-ic").innerHTML = `<i data-lucide="${up ? "plane-landing" : "plane-takeoff"}" class="w-4 h-4"></i>`; lucide.createIcons();
  syncFlyStrip();
}
function openFly() {
  state.fly.on = true; fillFlyWp(); $("fly-overlay").classList.remove("hidden"); syncFlyStrip();
  startGps(false); renderRoute(); setInstMode(INST.mode); lucide.createIcons();
  if (S.legWind && navigator.onLine && state.route.length > 1 && (!state.legWinds || state.legWinds.key !== legWindKey() || Date.now() - state.legWinds.at > 45 * 60e3)) fetchLegWinds(true).then(ok => ok && updateFly());
}
function closeFly() { state.fly.on = false; $("fly-overlay").classList.add("hidden"); document.body.classList.remove("night-dim"); $("fly-night").classList.remove("on"); syncFlyStrip(); renderRoute(); }
$("btn-flydata").onclick = () => state.fly.on ? closeFly() : openFly();
$("fly-exit").onclick = closeFly;
$("fs-expand").onclick = openFly;
$("fly-night").onclick = () => { document.body.classList.toggle("night-dim"); $("fly-night").classList.toggle("on", document.body.classList.contains("night-dim")); };
const flyTarget = i => { state.fly.target = i; saveFly(); fillFlyWp(); drawFlyStatic(); updateFly(); };
$("fly-wp").onchange = e => { if (e.target.value === "dto") return; if (state.fly.dto) { state.fly.dto = null; } flyTarget(+e.target.value); };
$("fly-prev").onclick = () => { if (state.fly.dto) return cancelDto(); if (state.fly.target > 1) flyTarget(state.fly.target - 1); };
$("fly-next").onclick = () => { if (state.fly.dto) return cancelDto(); if (state.fly.target < state.route.length - 1) flyTarget(state.fly.target + 1); };
function updateFly() {
  const r = state.route, f = state.fly, g = state.gps, nav = navLeg(), tgt = nav.to, prev = nav.from;
  const leg = nav.dto ? (prev && tgt ? planLeg(prev, tgt) : null) : state.legs[f.target - 1], dest = nav.dto && nav.idx == null ? tgt : r[r.length - 1];
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  const tko = f.takeoff, end = f.landed || Date.now(), elapsedH = tko ? (end - tko) / 3600e3 : 0, flt = tko ? new Date(end - tko).toISOString().slice(11, 19) : "00:00:00";
  set("fly-timer", flt); set("t-flt", flt); set("t-clock", `${ict(new Date())} ICT • ${utc(new Date())}`);
  // fuel
  const burn = num(S.burn), fob = num(S.fob), fuelRem = tko ? fob - num(S.taxi) - burn * elapsedH : fob, resLb = burn * num(S.res) / 60;
  set("t-fuel", fob ? fmt(fuelRem) : "--"); set("t-fuel-s", burn > 0 ? `lbs • endurance ${hhmm(Math.max(0, fuelRem) / burn)} • reserve ${fmt(resLb)}` : "lbs");
  $("t-fuel").style.color = burn > 0 && fuelRem < resLb + burn / 6 ? "#ef4444" : ""; $("t-fuel-bar").style.width = num(S.cap) > 0 ? Math.max(0, Math.min(100, fuelRem / num(S.cap) * 100)) + "%" : "0";
  $("t-fuel-bar").style.background = burn > 0 && fuelRem < resLb + burn / 6 ? "#ef4444" : "#38bdf8";
  updateBingo(g, fuelRem);
  set("t-wpname", tgt ? (nav.dto ? "D→ " : "") + tgt.id : ""); set("t-destname", dest ? dest.id : "");
  set("t-mh", leg ? pad3(leg.mh) + "°" : "--"); set("t-mh-s", leg ? `TC ${pad3(leg.tc)}° • WCA ${leg.wca >= 0 ? "+" : ""}${leg.wca.toFixed(0)}°` : "--");
  set("t-msa", leg && leg.msa ? fmt(leg.msa) : nav.dto ? "—" : "--");
  // wind on this leg: per-leg forecast when available, else the planned wind; components vs desired track
  { const wd = leg && leg.wdir != null ? leg.wdir : num(S.wdir), ws = leg && leg.wspd != null ? leg.wspd : num(S.wspd), tcT = leg ? leg.tc : null;
    set("t-wind-src", leg && leg.wForecast ? `(พยากรณ์ ${state.legWinds.lv === "10m" ? "ผิวพื้น" : state.legWinds.lv})` : "(ตามที่ใส่ในแผน)");
    if (ws > 0 && tcT != null) { const c = windComp(wd, ws, tcT), hw = Math.round(c.head), xw = Math.round(Math.abs(c.cross));
      set("t-wind", `${pad3(wd)}°/${Math.round(ws)} kt`);
      set("t-wind-s", `${hw >= 0 ? "ลมต้าน" : "ลมส่ง"} ${Math.abs(hw)} kt • ลมข้าง${c.cross >= 0 ? "ขวา" : "ซ้าย"} ${xw} kt • GS คาด ${leg.gs ? Math.round(leg.gs) : "--"}${g && g.gs > 10 ? ` / จริง ${Math.round(g.gs)}` : ""} kt`);
      $("t-wind").style.color = Math.abs(c.cross) >= 15 || hw >= 20 ? "#f5a524" : ""; }
    else { set("t-wind", ws > 0 ? `${pad3(wd)}°/${Math.round(ws)} kt` : "ไม่มีข้อมูล"); set("t-wind-s", ws > 0 ? "--" : "กด \"ดึงลมพยากรณ์\" ในแท็บแผนบิน"); $("t-wind").style.color = ""; } } set("t-dtk", leg ? pad3(leg.mc) + "°" : "---");
  const nl = nav.dto ? (nav.idx != null ? state.legs[nav.idx] : null) : state.legs[f.target]; set("t-nxt", nl ? `${pad3(nl.mh)}°` : "—"); set("t-nxt-s", nl ? `${esc(nl.b.id)} • ${nl.dist.toFixed(1)} NM • ${hhmm(nl.h)}` : "จุดสุดท้าย");
  const dap = dest && AIRPORTS.find(a => a.icao === dest.id);
  $("t-freq").innerHTML = dap ? Object.entries(dap.atc).map(([k, v]) => `<span class="mr-3 inline-block"><span class="text-slate-400">${atcName(k)}</span> ${atcVal(v)}</span>`).join("") + dap.ils.map(l => `<span class="mr-3 text-fuchsia-300"><span class="text-slate-400">ILS ${esc(l.rwy)}</span> ${esc(l.freq || "AIP")}</span>`).join("") : "—";
  // daylight
  if (dest) { const st = sunTimes(new Date(), dest.lat, dest.lon, 90.833), m = st.set ? (st.set - Date.now()) / 6e4 : null; set("t-sun", m == null ? "--" : m > 0 ? hhmm(m / 60) : "หลังตะวันตก"); set("t-sun-s", st.set ? `ตก ${ict(st.set)} ICT ที่ ${dest.id}` : "--"); $("t-sun").style.color = m != null && m < 30 ? "#ef4444" : ""; }
  $("fly-nogps").style.display = g ? "none" : "";
  if (!g) { $("fly-gps").className = "pill pill-warn !text-[10.5px] !py-1"; $("fly-gps").textContent = "รอ GPS"; ["t-dist", "t-brg", "t-ete", "t-gs", "t-xte", "t-alt", "t-ddist", "t-trk", "t-fdest"].forEach(id => set(id, "--")); set("t-eta", "ETA --"); updateInstruments({ hdg: null, dtk: leg ? leg.mc : null, wp: tgt && tgt.id }); return; }
  const age = (Date.now() - g.t) / 1000; $("fly-gps").className = `pill ${age < 10 && g.acc < 100 ? "pill-go" : "pill-warn"} !text-[10.5px] !py-1`; $("fly-gps").textContent = `GPS ±${Math.round(g.acc)}m${age > 10 ? " เก่า" : ""}`;
  set("t-gs", Math.round(g.gs)); set("t-alt", g.alt != null ? fmt(g.alt) : "--"); set("t-trk", g.gs > 3 ? pad3(toMag(g.trk)) + "°" : "---");
  if (!tgt) return;
  const d = distNM(g.lat, g.lon, tgt.lat, tgt.lon), b = toMag(brgT(g.lat, g.lon, tgt.lat, tgt.lon));
  set("t-dist", d < 10 ? d.toFixed(1) : Math.round(d)); set("t-brg", pad3(b) + "°");
  const gs = g.gs > 10 ? g.gs : (leg?.gs || num(S.tas));
  set("t-ete", gs > 0 ? hhmm(d / gs) : "--"); set("t-eta", gs > 0 ? `ETA ${ict(new Date(Date.now() + d / gs * 3600e3))}` : "ETA --");
  { const hdgM = g.gs > 3 ? toMag(g.trk) : (f._lastHdg ?? (leg ? leg.mc : 0)); if (g.gs > 3) f._lastHdg = hdgM;
    const x = prev ? xteNM(g, prev, tgt) : null, at = prev ? alongTrackNM(g, prev, tgt) : null;
    updateInstruments({ hdg: hdgM, dtk: prev ? toMag(brgT(prev.lat, prev.lon, tgt.lat, tgt.lon)) : b, xte: x, toFrom: prev ? (at <= distNM(prev.lat, prev.lon, tgt.lat, tgt.lon) ? "TO" : "FROM") : "TO", brg: b, dis: d, wp: tgt.id }); }
  if (prev) {
    const x = xteNM(g, prev, tgt), ax = Math.abs(x), dots = Math.max(-1, Math.min(1, x / 2));
    $("cdi-needle").style.left = `${50 - dots * 48}%`;   // needle shows where the course is: right of track → course line to the left
    set("t-xte", ax < .05 ? "ON COURSE" : `${ax.toFixed(ax < 10 ? 2 : 0)} NM ${x > 0 ? "R" : "L"}`);
    set("t-xte-s", ax < .05 ? "ตรงแนวเส้นทาง" : `ออกนอกแนว — เลี้ยว${x > 0 ? "ซ้าย" : "ขวา"}`);
    $("t-xte-s").style.color = ax > 1 ? "#f5a524" : "";
  }
  let rem = d; const from0 = nav.dto ? (nav.idx != null ? nav.idx : r.length) : f.target; for (let i = from0; i < r.length - 1; i++) rem += distNM(r[i].lat, r[i].lon, r[i + 1].lat, r[i + 1].lon);
  set("t-ddist", rem.toFixed(rem < 10 ? 1 : 0)); set("t-deta", gs > 0 ? `NM • ETE ${hhmm(rem / gs)} • ETA ${ict(new Date(Date.now() + rem / gs * 3600e3))}` : "NM");
  if (burn > 0 && fob > 0 && gs > 0) { const fd = fuelRem - burn * rem / gs; set("t-fdest", fmt(fd)); set("t-fdest-s", fd < resLb ? `lbs • ต่ำกว่า reserve ${fmt(resLb)}` : `lbs • เหนือ reserve ${fmt(fd - resLb)}`); $("t-fdest").style.color = fd < resLb ? "#ef4444" : fd < resLb + burn / 6 ? "#f5a524" : "#22c55e"; }
  set("fs-wp", `${nav.dto ? "D→" : "→"} ${tgt.id}`); set("fs-dist", d.toFixed(1)); set("fs-brg", pad3(b) + "°"); set("fs-ete", gs > 0 ? hhmm(d / gs) : "--"); set("fs-gs", Math.round(g.gs));
  // auto-sequence: within 0.5 NM, or passed abeam the target (along-track beyond the leg) within 2 NM
  const passed = prev && d < 2 && alongTrackNM(g, prev, tgt) > distNM(prev.lat, prev.lon, tgt.lat, tgt.lon);
  if (nav.dto) {   // direct-to: rejoin the route after a route waypoint, or announce arrival at an off-route point
    if (d < .5 || passed) {
      if (nav.idx != null && !f._seq) { f._seq = true; const id = tgt.id; f.dto = null; if (nav.idx < r.length - 1) f.target = nav.idx + 1; saveFly(); fillFlyWp(); drawFlyStatic(); toast(nav.idx < r.length - 1 ? `ผ่าน ${id} → กลับเข้าเส้นทาง มุ่งหน้า ${r[f.target].id}` : `ถึง ${id}`); if (navigator.vibrate) navigator.vibrate(200); setTimeout(() => f._seq = false, 4000); }
      else if (nav.idx == null && !f._dtoArr) { f._dtoArr = true; toast(`ถึง D→ ${tgt.id} — กด D→ เพื่อไปจุดต่อไป หรือยกเลิกเพื่อกลับเส้นทาง`); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
    }
    return;
  }
  if ((d < .5 || passed) && f.target < r.length - 1 && !f._seq) { f._seq = true; const from = tgt.id; flyTarget(f.target + 1); toast(`ผ่าน ${from} → มุ่งหน้า ${r[f.target].id}`); if (navigator.vibrate) navigator.vibrate(200); setTimeout(() => f._seq = false, 4000); }
}
setInterval(() => { if (navActive()) updateFly(); }, 1000);
// ---- HSI / RMI (GPS-derived). Heading reference = GPS track (°M) while moving: a GPS cannot sense
// the nose heading, so the card is "track-up". Course, bearing and deviation come from the active leg.
const INST = { mode: LS.get("thv6_inst", "hsi"), vor: LS.get("thv6_rmivor", "AUTO"), built: "" };
function compassCard() {
  let t = "";
  for (let d = 0; d < 360; d += 5) { const big = d % 10 === 0, r1 = 86, r2 = big ? 76 : 81; const a = toRad(d); t += `<line x1="${100 + r1 * Math.sin(a)}" y1="${100 - r1 * Math.cos(a)}" x2="${100 + r2 * Math.sin(a)}" y2="${100 - r2 * Math.cos(a)}" stroke="#e2e8f0" stroke-width="${big ? 1.6 : 1}"/>`; }
  for (let d = 0; d < 360; d += 30) { const lbl = { 0: "N", 90: "E", 180: "S", 270: "W" }[d] || String(d / 10); t += `<text x="100" y="${100 - 64}" transform="rotate(${d} 100 100)" text-anchor="middle" dominant-baseline="middle" fill="${d % 90 ? "#e2e8f0" : "#fbbf24"}" font-size="${d % 90 ? 11 : 13}" font-weight="700" font-family="IBM Plex Mono,monospace">${lbl}</text>`; }
  return t;
}
const INST_FRAME = `<circle cx="100" cy="100" r="98" fill="#0b1222" stroke="#334155" stroke-width="2"/><circle cx="100" cy="100" r="88" fill="#050a16"/>`;
const INST_TOP = `<path d="M100 8 l-6 -6 h12 z" fill="#fbbf24"/><rect x="82" y="0" width="36" height="0" fill="none"/>
  <g stroke="#94a3b8" stroke-width="1.4">${[45, 90, 135, 225, 270, 315].map(a => `<line x1="${100 + 92 * Math.sin(toRad(a))}" y1="${100 - 92 * Math.cos(toRad(a))}" x2="${100 + 97 * Math.sin(toRad(a))}" y2="${100 - 97 * Math.cos(toRad(a))}"/>`).join("")}</g>
  <path d="M100 88 l3 7 h9 v3 h-9 v6 l4 3 v2 h-14 v-2 l4 -3 v-6 h-9 v-3 h9 z" fill="#fbbf24" stroke="#1a1205" stroke-width=".6"/>`;
function buildHsi() {
  const dots = [-2, -1, 1, 2].map(i => `<circle cx="${100 + i * 22}" cy="100" r="3.2" fill="none" stroke="#e2e8f0" stroke-width="1.4"/>`).join("");
  return `<svg viewBox="0 0 200 200" aria-label="HSI">${INST_FRAME}
    <g id="hsi-card" class="rot">${compassCard()}</g>
    <g id="hsi-brg" class="rot"><path d="M100 14 l5 9 h-10 z" fill="#22d3ee"/></g>
    <g id="hsi-crs" class="rot">${dots}
      <path d="M100 18 l7 12 h-4 v18 h-6 v-18 h-4 z" fill="#e879f9"/><rect x="97" y="152" width="6" height="30" fill="#e879f9"/>
      <rect id="hsi-cdi" x="97" y="52" width="6" height="96" rx="2" fill="#e879f9" style="transition:transform .6s"/>
      <path id="hsi-tofr" d="M100 66 l8 12 h-16 z" fill="#f8fafc"/></g>
    ${INST_TOP}
    <rect x="76" y="-1" width="48" height="0" />
  </svg>`;
}
function buildRmi() {
  return `<svg viewBox="0 0 200 200" aria-label="RMI">${INST_FRAME}
    <g id="rmi-card" class="rot">${compassCard()}</g>
    <g id="rmi-n2" class="rot"><line x1="96" y1="22" x2="96" y2="178" stroke="#22d3ee" stroke-width="2.4"/><line x1="104" y1="22" x2="104" y2="178" stroke="#22d3ee" stroke-width="2.4"/><path d="M100 14 l9 14 h-18 z" fill="#22d3ee"/><path d="M92 178 h16 l-8 10 z" fill="none" stroke="#22d3ee" stroke-width="2"/></g>
    <g id="rmi-n1" class="rot"><line x1="100" y1="28" x2="100" y2="180" stroke="#e879f9" stroke-width="4"/><path d="M100 14 l10 16 h-20 z" fill="#e879f9"/><path d="M93 180 h14 l-7 8 z" fill="#e879f9"/></g>
    ${INST_TOP}
  </svg>`;
}
function setInstMode(m) {
  INST.mode = m; LS.set("thv6_inst", m);
  ["hsi", "rmi", "off"].forEach(k => $("inst-" + k).classList.toggle("on", k === m));
  $("rmi-vor").style.display = m === "rmi" ? "" : "none";
  const box = $("inst-box"); box.style.display = m === "off" ? "none" : ""; $("inst-legend").style.display = m === "off" ? "none" : "";
  if (m !== "off" && INST.built !== m) { box.innerHTML = m === "hsi" ? buildHsi() : buildRmi(); INST.built = m; }
  updateFly();
}
["hsi", "rmi", "off"].forEach(k => $("inst-" + k).onclick = () => setInstMode(k));
$("rmi-vor").innerHTML = `<option value="AUTO">VOR ใกล้สุด (อัตโนมัติ)</option>` + VOR_STATIONS.map(v => `<option value="${v.id}">${v.id} ${esc(v.name)} ${v.freq}</option>`).join("");
$("rmi-vor").value = INST.vor; $("rmi-vor").onchange = e => { INST.vor = e.target.value; LS.set("thv6_rmivor", INST.vor); updateFly(); };
const rot = (id, deg) => { const el = document.getElementById(id); if (!el) return; const prev = el._deg ?? deg; let d = deg; while (d - prev > 180) d -= 360; while (d - prev < -180) d += 360; el._deg = d; el.style.transform = `rotate(${d}deg)`; };
// n: { hdg, dtk, xte, toFrom, brg, dis, wp }  (all °M / NM; nulls allowed)
function updateInstruments(n) {
  if (INST.mode === "off" || !state.fly.on || INST.built !== INST.mode) return;
  const hdg = n.hdg ?? 0, lg = $("inst-legend");
  if (INST.mode === "hsi") {
    rot("hsi-card", -hdg); rot("hsi-crs", (n.dtk ?? hdg) - hdg); rot("hsi-brg", n.brg != null ? n.brg - hdg : 0);
    document.getElementById("hsi-brg").style.opacity = n.brg != null ? 1 : 0;
    const dev = n.xte != null ? Math.max(-2.2, Math.min(2.2, n.xte)) : 0;   // full scale 2 NM = 2 dots
    document.getElementById("hsi-cdi").style.transform = `translateX(${-dev * 22}px)`;
    const tf = document.getElementById("hsi-tofr"); tf.style.opacity = n.toFrom ? 1 : 0; tf.setAttribute("d", n.toFrom === "FROM" ? "M100 134 l8 -12 h-16 z" : "M100 66 l8 12 h-16 z");
    lg.innerHTML = `<span>TRK <b>${n.hdg != null ? pad3(n.hdg) + "°" : "---"}</b></span><span style="color:#e879f9">DTK <b style="color:#f5d0fe">${n.dtk != null ? pad3(n.dtk) + "°" : "---"}</b></span><span style="color:#22d3ee">BRG <b style="color:#cffafe">${n.brg != null ? pad3(n.brg) + "°" : "---"}</b></span><span>XTE <b>${n.xte != null ? Math.abs(n.xte).toFixed(2) + (Math.abs(n.xte) < .05 ? "" : n.xte > 0 ? " R" : " L") : "--"}</b></span><span>${n.toFrom || ""} <b>${esc(n.wp || "")}</b> ${n.dis != null ? n.dis.toFixed(1) + " NM" : ""}</span>`;
  } else {
    const g = state.gps; let v = null;
    if (g) v = INST.vor === "AUTO" ? findNearestVor(g.lat, g.lon) : (() => { const s = VOR_STATIONS.find(x => x.id === INST.vor); return s && { ...s, dist: distNM(g.lat, g.lon, s.lat, s.lon), radial: toMag(brgT(s.lat, s.lon, g.lat, g.lon)) }; })();
    rot("rmi-card", -hdg); rot("rmi-n1", n.brg != null ? n.brg - hdg : 0); document.getElementById("rmi-n1").style.opacity = n.brg != null ? 1 : .15;
    const vb = v ? (v.radial + 180) % 360 : null; rot("rmi-n2", vb != null ? vb - hdg : 0); document.getElementById("rmi-n2").style.opacity = v ? 1 : .15;
    lg.innerHTML = `<span>TRK <b>${n.hdg != null ? pad3(n.hdg) + "°" : "---"}</b></span><span style="color:#e879f9">① ${esc(n.wp || "WPT")} <b style="color:#f5d0fe">${n.brg != null ? pad3(n.brg) + "°" : "---"}</b> ${n.dis != null ? n.dis.toFixed(1) + " NM" : ""}</span><span style="color:#22d3ee">② ${v ? `${v.id} ${v.freq}` : "VOR"} <b style="color:#cffafe">${vb != null ? pad3(vb) + "°" : "---"}</b> ${v ? `R-${pad3(v.radial)} • DME ${v.dist.toFixed(1)}` : ""}</span>`;
  }
}

// ---- DIRECT-TO (D→) ----
// state.fly.dto = { id, name, lat, lon, from:{lat,lon}, idx (route index or null), at }
function planLeg(a, b) {   // wind-corrected leg data for an arbitrary leg (same maths as computeLegs)
  const tas = num(S.tas), wd = num(S.wdir), ws = num(S.wspd), dist = distNM(a.lat, a.lon, b.lat, b.lon), tc = brgT(a.lat, a.lon, b.lat, b.lon);
  const { wca, gs } = windTriangle(tas, tc, wd, ws);
  return { dist, tc, mc: toMag(tc), wca, mh: toMag((tc + wca + 360) % 360), gs };
}
function navLeg() {
  const f = state.fly, r = state.route;
  if (f.dto) return { from: f.dto.from, to: f.dto, idx: f.dto.idx, dto: true };
  return { from: r[f.target - 1], to: r[f.target], idx: f.target, dto: false };
}
function dtoResolve(key) {
  const [t, v] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (t === "R") { const w = state.route[+v]; return w && { id: w.id, name: w.name, lat: w.lat, lon: w.lon, idx: +v }; }
  if (t === "LL") { const [la, lo, nm] = v.split(","); return { id: nm || `${(+la).toFixed(3)},${(+lo).toFixed(3)}`, name: "", lat: +la, lon: +lo, idx: null }; }
  const p = resolveKey(key); if (!p) return null;
  const i = state.route.findIndex(w => w.id === p.id && Math.abs(w.lat - p.lat) < 1e-4);
  return { id: p.id, name: p.name, lat: p.lat, lon: p.lon, idx: i >= 0 ? i : null };
}
function activateDto(p) {
  const g = state.gps, f = state.fly;
  const from = g ? { lat: g.lat, lon: g.lon } : (FM.map && f.on ? { lat: FM.map.getCenter().lat, lon: FM.map.getCenter().lng } : { lat: map.getCenter().lat, lon: map.getCenter().lng });
  f.dto = { id: p.id, name: p.name || "", lat: p.lat, lon: p.lon, from, idx: p.idx, at: Date.now() }; f._dtoArr = false;
  if (p.idx != null && p.idx > 0) f.target = p.idx;
  saveFly(); closeDtoSheet(); map.closePopup();
  if (!f.on) openFly(); else { fillFlyWp(); drawFlyStatic(); updateFly(); }
  drawGps(); toast(`D→ ${p.id}${g ? "" : " (ยังไม่มี GPS — เริ่มจากกลางแผนที่)"}`);
}
function cancelDto(silent) {
  const f = state.fly; if (!f.dto) return; f.dto = null; saveFly(); fillFlyWp(); drawFlyStatic(); updateFly(); syncFlyStrip(); closeDtoSheet();
  if (!silent) toast(`ยกเลิก D→ — กลับเข้าเส้นทาง → ${state.route[f.target] ? state.route[f.target].id : ""}`);
}
window.dtoKey = key => { const p = dtoResolve(key); if (p) activateDto(p); };
function dtoRow(key, id, name, lat, lon, tag) {
  const g = state.gps, o = g || (state.route[0] ? { lat: state.route[0].lat, lon: state.route[0].lon } : null);
  const d = o ? distNM(o.lat, o.lon, lat, lon) : null, b = o ? toMag(brgT(o.lat, o.lon, lat, lon)) : null, gs = g && g.gs > 10 ? g.gs : num(S.tas);
  return `<button class="dto-row" data-dto="${esc(key)}"><span class="min-w-0"><b>${esc(id)}</b> <span class="text-slate-400 text-[12px]">${esc(name || "")}</span>${tag ? ` <span class="pill pill-info">${tag}</span>` : ""}</span><span class="mono text-right shrink-0">${b != null ? `${pad3(b)}° • ${d < 10 ? d.toFixed(1) : Math.round(d)} NM${gs > 0 ? `<small class="block text-slate-500">${hhmm(d / gs)}</small>` : ""}` : ""}</span></button>`;
}
let dtoMode = "dto";
function renderNearest() {   // Garmin-style NEAREST: closest airports with weather, bearing/distance/ETE, runway and tower freq
  const g = state.gps, c = map.getCenter(), o = g ? { lat: g.lat, lon: g.lon } : { lat: c.lat, lon: c.lng }, gs = g && g.gs > 10 ? g.gs : num(S.tas);
  const near = AIRPORTS.map(a => ({ a, d: distNM(o.lat, o.lon, a.lat, a.lon), b: toMag(brgT(o.lat, o.lon, a.lat, a.lon)) })).sort((x, y) => x.d - y.d).slice(0, 12);
  $("dto-list").innerHTML = `<div class="sec-t">ใกล้${g ? "ตำแหน่งปัจจุบัน" : "กลางแผนที่ (ยังไม่มี GPS)"} — แตะเพื่อ D→</div>` + near.map(({ a, d, b }) => { const fc = flightCat(a.icao), fq = a.atc.TWR || a.atc.INFO || a.atc.APP || "";
    return `<button class="dto-row" data-dto="AP:${a.icao}"><span class="min-w-0"><b>${a.icao}</b> <span class="text-slate-300 text-[12.5px]">${esc(a.nameTh)}</span>${fc.src === "METAR" ? ` <span class="pill ${fc.cls}">${fc.label.split(" ")[0]}</span>` : ""}<small class="block text-slate-400 mono text-[11px] truncate">RWY ${esc(a.runways[0] || "-")}${fq ? ` • ${esc(String(fq))}` : ""} • ${fmt(a.elev)} ft</small></span><span class="mono text-right shrink-0 text-[15px] text-white">${pad3(b)}°<small class="block text-[12px] text-amber-300">${d < 10 ? d.toFixed(1) : Math.round(d)} NM${gs > 0 ? ` • ${hhmm(d / gs)}` : ""}</small></span></button>`; }).join("");
}
function renderDtoList() {
  if (dtoMode === "nrst") return renderNearest();
  const q = $("dto-q").value.trim().toLowerCase(), g = state.gps, out = [], f = state.fly;
  $("dto-cancel").classList.toggle("hidden", !f.dto); if (f.dto) $("dto-cancel").textContent = `ยกเลิก D→ ${f.dto.id} (กลับเข้าเส้นทาง)`;
  if (!q) {
    if (state.route.length) out.push(`<div class="sec-t">เส้นทาง</div>` + state.route.map((w, i) => dtoRow(`R:${i}`, `${i + 1}. ${w.id}`, w.name !== w.id ? w.name : "", w.lat, w.lon, i === f.target && !f.dto ? "ปัจจุบัน" : "")).join(""));
    const o = g || map.getCenter() && { lat: map.getCenter().lat, lon: map.getCenter().lng };
    const near = AIRPORTS.map(a => ({ a, d: distNM(o.lat, o.lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d).slice(0, 8);
    out.push(`<div class="sec-t">สนามบินใกล้${g ? "ตำแหน่งปัจจุบัน" : "กลางแผนที่"}</div>` + near.map(({ a }) => dtoRow(`AP:${a.icao}`, a.icao, a.nameTh, a.lat, a.lon, flightCat(a.icao).src === "METAR" ? flightCat(a.icao).label : "")).join(""));
    if (state.cwps.length) out.push(`<div class="sec-t">Waypoint ที่บันทึก</div>` + state.cwps.map((c, i) => dtoRow(`CW:${i}`, c.id, "", c.lat, c.lon)).join(""));
  } else {
    const ll = parseUserCoords($("dto-q").value);
    if (ll) out.push(dtoRow(`LL:${ll.lat},${ll.lon}`, "พิกัด", fmtLL(ll.lat, ll.lon), ll.lat, ll.lon));
    const m = (...xs) => xs.some(x => String(x || "").toLowerCase().includes(q));
    AIRPORTS.filter(a => m(a.icao, a.iata, a.name, a.nameTh)).slice(0, 12).forEach(a => out.push(dtoRow(`AP:${a.icao}`, a.icao, a.nameTh, a.lat, a.lon, "AD")));
    VOR_STATIONS.filter(v => m(v.id, v.name)).slice(0, 8).forEach(v => out.push(dtoRow(`VOR:${v.id}`, v.id, `${v.name} ${v.freq}`, v.lat, v.lon, "VOR")));
    VFR_REPORTING_POINTS.filter(p => m(p.id, p.name)).slice(0, 10).forEach(p => out.push(dtoRow(`VFR:${p.id}`, p.name, p.airport, p.lat, p.lon, "VFR")));
    state.cwps.forEach((c, i) => { if (m(c.id)) out.push(dtoRow(`CW:${i}`, c.id, "", c.lat, c.lon, "WPT")); });
    if (!out.length) out.push(`<p class="text-center text-slate-500 text-[13px] py-6">ไม่พบ — ลองพิมพ์ ICAO, ชื่อ VOR/VFR point หรือพิกัด</p>`);
  }
  $("dto-list").innerHTML = out.join("");
}
function openDtoSheet(mode) {
  dtoMode = mode === "nrst" ? "nrst" : "dto";
  $("dto-title").textContent = dtoMode === "nrst" ? "Nearest — สนามบินใกล้ที่สุด" : "Direct-To";
  $("dto-q").parentElement.style.display = dtoMode === "nrst" ? "none" : "";
  $("dto-sheet").classList.remove("hidden"); $("dto-q").value = ""; renderDtoList(); setTimeout(() => { if (isLg() && dtoMode === "dto") $("dto-q").focus(); }, 50);
}
function closeDtoSheet() { $("dto-sheet").classList.add("hidden"); }
$("dto-list").addEventListener("click", e => { const r = e.target.closest("[data-dto]"); if (r) window.dtoKey(r.dataset.dto); });
$("dto-q").addEventListener("input", renderDtoList);
$("dto-q").addEventListener("keydown", e => { if (e.key === "Enter") { const r = $("dto-list").querySelector("[data-dto]"); if (r) window.dtoKey(r.dataset.dto); } });
$("dto-sheet").addEventListener("click", e => { if (e.target.closest("[data-close]")) closeDtoSheet(); });
$("dto-cancel").onclick = () => cancelDto();
$("fly-dto").onclick = () => openDtoSheet(); $("btn-dto").onclick = () => openDtoSheet(); $("fm-nrst").onclick = () => openDtoSheet("nrst");

// =========================================================================
// 13. TOOLS
// =========================================================================
function calcDA() { const e = num($("da-elev").value), q = num($("da-qnh").value) || 1013.25, t = num($("da-oat").value); const { pa, isaDev, da } = FlightCalc.densityAlt(e, q, t); $("da-pa").textContent = `${fmt(pa)} ft`; $("da-isa").textContent = `${isaDev >= 0 ? "+" : ""}${isaDev.toFixed(0)}°C`; $("da-out").textContent = `${fmt(da)} ft`; }
["da-elev", "da-qnh", "da-oat"].forEach(id => $(id).addEventListener("input", calcDA));
function calcWC() { const r = num($("wc-rwy").value), d = num($("wc-dir").value), s = num($("wc-spd").value), a = toRad(d - r); const hw = s * Math.cos(a), xw = s * Math.sin(a); $("wc-out").innerHTML = `<span class="${hw >= 0 ? "text-emerald-300" : "text-rose-400"}">${hw >= 0 ? "Headwind" : "Tailwind"} ${Math.abs(hw).toFixed(0)} kt</span> • <span class="text-amber-300">Crosswind ${Math.abs(xw).toFixed(0)} kt จาก${xw >= 0 ? "ขวา" : "ซ้าย"}</span>`; }
["wc-rwy", "wc-dir", "wc-spd"].forEach(id => $(id).addEventListener("input", calcWC));
function calcTSD() { const d = $("tsd-d").value, s = $("tsd-s").value, t = $("tsd-t").value; let o = "--"; if (d && s && !t) o = `เวลา ${hhmm(num(d) / num(s))} (${(num(d) / num(s) * 60).toFixed(1)} นาที)`; else if (d && t && !s) o = `GS ${(num(d) / (num(t) / 60)).toFixed(0)} kt`; else if (s && t && !d) o = `ระยะ ${(num(s) * num(t) / 60).toFixed(1)} NM`; else if (d || s || t) o = "เว้นว่าง 1 ช่องที่ต้องการหา"; $("tsd-out").textContent = o; }
["tsd-d", "tsd-s", "tsd-t"].forEach(id => $(id).addEventListener("input", calcTSD));
const CV = { "cv-lbs": 1, "cv-kg": 1 / 0.45359, "cv-l": 0.8 / 0.45359, "cv-gal": 3.78541 * 0.8 / 0.45359 };
Object.keys(CV).forEach(id => $(id).addEventListener("input", e => { const lbs = num(e.target.value) * CV[id]; Object.keys(CV).forEach(o => { if (o !== id) $(o).value = e.target.value === "" ? "" : (lbs / CV[o]).toFixed(o === "cv-gal" ? 1 : 0); }); }));
const PAD = ["pad-atis", "pad-wind", "pad-qnh", "pad-sq", "pad-notes"];
(() => { const p = LS.get(K.pad, {}); PAD.forEach(id => { $(id).value = p[id] || ""; $(id).addEventListener("input", () => { const o = {}; PAD.forEach(x => o[x] = $(x).value); LS.set(K.pad, o); }); }); })();
$("btn-clear-pad").onclick = () => { PAD.forEach(id => $(id).value = ""); LS.set(K.pad, {}); };

// =========================================================================
// 14. PRINT FLIGHT LOG
// =========================================================================
function printLog(withBrief) {
  if (state.route.length < 2) return toast("ต้องมีเส้นทางอย่างน้อย 2 จุด");
  const fp = fuelPlan(), w = weightCalc(), T = state.totals, etd = getEtd(), hits = routeNotamHits().filter(h => h.active).slice(0, 10);
  const end = state.route[state.route.length - 1], sun = sunTimes(etd, end.lat, end.lon, 90.833);
  const th = "padding:4px 6px;border-bottom:2px solid #0f172a;text-align:left;font-size:10px", td = "padding:4px 6px;border-bottom:1px solid #cbd5e1;font-family:monospace", h3 = "font-size:12px;font-weight:700;border-bottom:2px solid #0f172a;margin:12px 0 4px;padding-bottom:2px";
  let rem = fp.fob - fp.taxi;
  const legRows = state.legs.map(l => { rem -= l.fuel; return `<tr><td style="${td}">${l.i + 1}</td><td style="${td};font-family:sans-serif;font-weight:700">${esc(l.a.id)} → ${esc(l.b.id)}</td><td style="${td}">${pad3(l.tc)}</td><td style="${td};font-weight:700">${pad3(l.mh)}</td><td style="${td}">${l.dist.toFixed(1)}</td><td style="${td}">${Math.round(l.gs)}</td><td style="${td}">${hhmm(l.h)}</td><td style="${td}">${fp.bad ? "—" : ict(l.eta)}</td><td style="${td}">${fp.bad ? "—" : fmt(l.fuel)}</td><td style="${td};color:${rem < fp.reserve ? "#dc2626" : "#047857"}">${fp.bad ? "—" : fmt(rem)}</td><td style="${td}">${l.msa ? fmt(l.msa) : ""}</td><td style="${td};border-left:1px dashed #94a3b8"></td><td style="${td};border-left:1px dashed #94a3b8"></td></tr>`; }).join("");
  const wpRows = state.route.map((x, i) => { const ap = AIRPORTS.find(a => a.icao === x.id); return `<tr><td style="${td}">${i + 1}</td><td style="${td};font-weight:700">${esc(x.id)}</td><td style="${td}">${fmtLL(x.lat, x.lon)}</td><td style="${td}">${x.elev ? fmt(x.elev) : ""}</td><td style="${td}">${vorFixStr(x.lat, x.lon)}</td><td style="${td};font-size:9px">${ap ? Object.entries(ap.atc).map(([k, v]) => `${atcName(k)} ${esc(v)}`).join(" • ") : ""}</td></tr>`; }).join("");
  const box = (k, v) => `<div style="border:1px solid #cbd5e1;border-radius:4px;padding:4px 6px"><div style="font-size:8px;color:#64748b">${k}</div><div style="font-size:11px;font-weight:700;font-family:monospace">${v}</div></div>`;
  const wxIcaos = [state.route[0].id, end.id, S.altn].filter((v, i, a) => v && a.indexOf(v) === i && AIRPORTS.some(x => x.icao === v));
  const wxRows = wxIcaos.map(ic => { const mt = state.metar[ic], tf = state.taf[ic]; return `<div style="border:1px solid #cbd5e1;border-radius:4px;padding:3px 6px;margin-bottom:3px;font-family:monospace;font-size:9.5px">${mt ? esc(mt.raw) : `${ic} — no METAR (model only)`}${tf ? `<br/><span style="color:#475569">${esc(tf)}</span>` : ""}</div>`; }).join("");
  const sc = state.scan && state.scan.key === routeKey() ? state.scan : null;
  $("print-flight-log").innerHTML = `<div style="font-family:'IBM Plex Sans Thai',sans-serif;color:#0f172a;font-size:11px">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #0f172a;padding-bottom:6px"><div><div style="font-size:18px;font-weight:800">THAI HELI-VFR FLIGHT LOG</div><div style="color:#475569">${esc(HELI_PRESETS[S.preset]?.name || "Custom")} • ${esc(state.route.map(x => x.id).join(" → "))}</div></div><div style="text-align:right;font-family:monospace">ETD ${ict(etd)} ICT / ${utc(etd)}<br/>ETA ${ict(T.eta)} ICT / ${utc(T.eta)}<br/>Printed ${new Date().toISOString().slice(0, 16).replace("T", " ")}Z</div></div>
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin-top:8px">${box("TAS / ALT", `${num(S.tas)} kt / ${fmt(num(S.alt))} ft`)}${box("WIND (°T)", `${pad3(num(S.wdir))}/${num(S.wspd)} kt`)}${box("VAR", `${num(S.varW)}°${num(S.varW) >= 0 ? "W" : "E"}`)}${box("DIST / ETE", `${T.dist.toFixed(1)} NM / ${hhmm(T.h)}`)}${box("SUNSET DEST", ict(sun.set))}${box("TOW / MTOW", w.mtow ? `${fmt(w.tow)} / ${fmt(w.mtow)}` : "—")}</div>
    <div style="${h3}">NAVIGATION LOG</div><table style="width:100%;border-collapse:collapse"><thead><tr>${["#", "FROM → TO", "TC", "MH", "NM", "GS", "ETE", "ETA", "FUEL", "REM", "MSA", "ATA", "NOTES"].map(x => `<th style="${th}">${x}</th>`).join("")}</tr></thead><tbody>${legRows}</tbody></table>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px"><div><div style="${h3}">FUEL PLAN (lbs)</div><table style="width:100%;border-collapse:collapse">${[["Start/Taxi", fp.taxi], ["Trip", fp.trip], [`Contingency ${num(S.cont)}%`, fp.cont], [`Alternate ${esc(S.altn || "—")}`, fp.altn], [`Final reserve ${num(S.res)} min`, fp.reserve], ["Extra", fp.extra], ["REQUIRED", fp.req], ["FOB", fp.fob], ["MARGIN", fp.margin]].map(([k, v]) => [k, fp.bad && /^(Trip|Cont|Alt|REQ|MAR)/.test(k) ? NaN : v]).map(([k, v]) => `<tr><td style="${td};font-family:sans-serif">${k}</td><td style="${td};text-align:right;font-weight:${k === "REQUIRED" || k === "MARGIN" ? 800 : 400};color:${k === "MARGIN" && v < 0 ? "#dc2626" : "inherit"}">${isNaN(v) ? "—" : fmt(v)}</td></tr>`).join("")}</table></div>
    <div><div style="${h3}">ATIS / CLEARANCE</div><div style="border:1px solid #cbd5e1;min-height:110px;padding:6px;font-family:monospace;white-space:pre-wrap">ATIS ${esc($("pad-atis").value)}  WIND ${esc($("pad-wind").value)}  QNH ${esc($("pad-qnh").value)}  SQ ${esc($("pad-sq").value)}\n${esc($("pad-notes").value)}</div></div></div>
    ${wxRows ? `<div style="${h3}">WEATHER (METAR/TAF — ${esc(state.metarSrc || "NOAA")})</div>${wxRows}` : ""}
    <div style="${h3}">WAYPOINTS & FREQUENCIES</div><table style="width:100%;border-collapse:collapse"><thead><tr>${["#", "IDENT", "COORDINATES", "ELEV", "VOR FIX", "ATS FREQ"].map(x => `<th style="${th}">${x}</th>`).join("")}</tr></thead><tbody>${wpRows}</tbody></table>
    ${sc ? `<div style="${h3}">OBSTACLES ON ROUTE (OpenStreetMap)</div><div style="font-size:10px">Power lines crossing: ${sc.power.length} • Masts/towers within 1 km: ${sc.obst.length}${sc.tall.length ? ` • ≥300 ft AGL: ${sc.tall.map(o => `${esc(o.name)} ${fmt(o.hft)} ft (leg ${o.leg + 1})`).join(", ")}` : ""}</div>` : ""}
    ${hits.length ? `<div style="${h3}">NOTAM ON/NEAR ROUTE (active during flight)</div>${hits.map(h => `<div style="border:1px solid #cbd5e1;border-radius:4px;padding:3px 6px;margin-bottom:3px;font-size:10px"><b>${esc(h.n.id)} ${esc(h.n.icao)}</b> ${h.inside ? "[CROSSES ROUTE]" : `[${h.dist.toFixed(1)} NM]`} ${esc(h.n.title)} — ${esc(h.n.valid)}</div>`).join("")}` : ""}
    ${withBrief && state.briefItems ? `<div style="${h3}">GO / NO-GO BRIEFING</div>${state.briefItems.map(i => `<div style="display:flex;gap:6px;border-bottom:1px solid #e2e8f0;padding:3px 0;font-size:10.5px"><b style="width:58px;flex:none;color:${{ go: "#047857", warn: "#b45309", stop: "#dc2626", info: "#0369a1" }[i.st]}">${{ go: "GO", warn: "CHECK", stop: "NO-GO", info: "INFO" }[i.st]}</b><span><b>${esc(i.t)}</b> — ${esc(i.d)}</span></div>`).join("")}<div style="${h3}">PRE-FLIGHT CHECKLIST</div><div style="display:grid;grid-template-columns:1fr 1fr;column-gap:12px;font-size:10px">${CHECKLIST_ITEMS.map((t, k) => `<div style="break-inside:avoid;padding:4px 0;line-height:1.45">${(LS.get(K.check, {})[k] ? "☑" : "☐")} ${esc(t)}</div>`).join("")}</div>` : ""}
    <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;font-size:9px;line-height:1.6;color:#64748b;border-top:1px solid #cbd5e1;padding:6px 0 10px"><span>THAI HELI-VFR EFB — planning aid only; verify with official AIP/NOTAM/MET and RFM</span><span>PIC ____________________ Sign ____________________</span></div></div>`;
  return exportLogPdf(withBrief);
}
const loadScript = src => new Promise((res, rej) => { if (document.querySelector(`script[data-lib="${src}"]`)) return res(); const el = document.createElement("script"); el.src = src; el.dataset.lib = src; el.onload = res; el.onerror = () => { el.remove(); rej(new Error(navigator.onLine ? "โหลดตัวสร้าง PDF ไม่สำเร็จ" : "ครั้งแรกต้องต่ออินเทอร์เน็ตเพื่อโหลดตัวสร้าง PDF")); }; document.head.appendChild(el); });
let pdfBusy = false;
// Renders the flight log off-screen and paginates it to A4 at row boundaries. Works in installed
// mobile apps, where window.print() is silently ignored.
async function exportLogPdf(withBrief) {
  if (pdfBusy) return; pdfBusy = true; toast("กำลังสร้าง PDF...");
  const host = document.createElement("div");
  try {
    await loadScript("./vendor/pdfgen/html2canvas.min.js"); await loadScript("./vendor/pdfgen/jspdf.umd.min.js");
    const W = 794, PAD = 30, PAGE = Math.floor(W * 841.89 / 595.28);   // A4 at 96 dpi
    host.style.cssText = `position:fixed;left:-12000px;top:0;width:${W - 2 * PAD}px;background:#fff`;
    host.innerHTML = $("print-flight-log").innerHTML; document.body.appendChild(host);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    // Render each section on its own (html2canvas text metrics drift slightly from the DOM, so one
    // tall capture can't be cut reliably), then stack sections onto A4 pages keeping DOM spacing.
    const root = host.firstElementChild, blocks = [...root.children], rootTop = root.getBoundingClientRect().top;
    const parts = [];
    for (const el of blocks) { const r = el.getBoundingClientRect(); parts.push({ top: r.top - rootTop, h: r.height, head: /border-bottom:2px solid/.test(el.getAttribute("style") || "") && !el.children.length, cv: await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", logging: false }) }); }
    const pdf = new jspdf.jsPDF({ unit: "pt", format: "a4", compress: true }), pw = 595.28, k = pw / W, avail = PAGE - 2 * PAD - 24;
    let page = 0, pageTop = 0;
    const put = (cv, sy, sh, y) => { const c = document.createElement("canvas"); c.width = cv.width; c.height = Math.max(1, Math.round(sh * 2)); c.getContext("2d").drawImage(cv, 0, Math.round(sy * 2), cv.width, c.height, 0, 0, cv.width, c.height); pdf.addImage(c.toDataURL("image/jpeg", .92), "JPEG", PAD * k, (PAD + y) * k, (W - 2 * PAD) * k, sh * k); };
    const newPage = top => { pdf.addPage(); page++; pageTop = top; };
    parts.forEach((pt, i) => {
      let y = pt.top - pageTop; const next = parts[i + 1];
      const need = pt.head && next ? next.top + Math.min(next.h, 60) - pt.top : pt.h;   // keep a heading with the start of its section
      if (y + need > avail && y > 0) { newPage(pt.top); y = 0; }
      if (pt.h <= avail - y) { put(pt.cv, 0, pt.h, y); return; }
      let sy = 0; while (sy < pt.h) { const room = avail - y, sh = Math.min(room, pt.h - sy); put(pt.cv, sy, sh, y); sy += sh; if (sy < pt.h) { newPage(pt.top + sy); y = 0; } }
    });
    const pages = pdf.getNumberOfPages();
    for (let i = 1; i <= pages; i++) { pdf.setPage(i); pdf.setFontSize(8); pdf.setTextColor(100); pdf.text(`THAI HELI-VFR EFB  •  ${state.route[0].id}-${state.route[state.route.length - 1].id}  •  Page ${i}/${pages}`, pw / 2, 828, { align: "center" }); }
    const name = `FlightLog-${state.route[0].id}-${state.route[state.route.length - 1].id}-${stamp()}.pdf`.replace(/[^\w.-]+/g, "_");
    await shareOrDownload(name, pdf.output("blob"), "application/pdf");
    toast("สร้าง Flight Log PDF แล้ว ✓");
  } catch (err) { toast("สร้าง PDF ไม่สำเร็จ: " + (err.message || err)); }
  finally { host.remove(); pdfBusy = false; }
}
$("btn-print").onclick = () => printLog(false); $("btn-print2").onclick = () => printLog(true);

// =========================================================================
// 15. EXTERNAL LIVE DATA SOURCES
// =========================================================================
const SRC = {};
function setSrc(key, text, ok) { if (text == null) delete SRC[key]; else SRC[key] = { text, ok }; renderSrc(); }
function renderSrc() { const el = $("src-status"); if (!el) return; const e = Object.entries(SRC); el.innerHTML = e.length ? e.map(([k, v]) => `<span class="chip ${v.ok === true ? "chip-go" : v.ok === false ? "chip-stop" : "chip-info"}">${esc(k)} · ${esc(v.text)}</span>`).join("") : `<span class="text-[11px] text-slate-500">—</span>`; }

// ---- 15a. METAR / TAF — AviationWeather.gov (NOAA) ----
// Official source via our Cloudflare Worker relay (cloudflare/wx-worker), which adds the CORS headers
// aviationweather.gov lacks. Falls back to the VATSIM METAR mirror if the relay is unreachable.
const WX_RELAY = "https://thv-wx.nattapatpumlamjiak.workers.dev";
let metarBusy = false;
function parseAwc(m) {
  const v = String(m.visib ?? "10"), vsm = parseFloat(v);
  const cl = Array.isArray(m.clouds) ? m.clouds : [];
  let ceil = cl.filter(c => /BKN|OVC|OVX|VV/.test(c.cover || "")).map(c => c.base).filter(x => x != null).sort((a, b) => a - b)[0] ?? null;
  const vvm = String(m.rawOb || "").match(/\bVV(\d{3}|\/\/\/)/); if (vvm) ceil = vvm[1] === "///" ? 0 : Math.min(ceil ?? 1e9, +vvm[1] * 100);
  const vism = String(m.rawOb || "").match(/\s(\d{4})(?:NDV)?\s/);   // ICAO metres group is more precise than AWC's statute-mile conversion
  const t = typeof m.obsTime === "number" ? m.obsTime * 1000 : Date.parse(m.reportTime || m.obsTime || "");
  return { raw: m.rawOb || "", obs: new Date(isFinite(t) ? t : Date.now()), wdir: typeof m.wdir === "number" ? m.wdir : null, wspd: m.wspd || 0, gust: m.wgst || 0, temp: m.temp, dew: m.dewp, qnh: Math.round(m.altim || 1013),
    vis: vism ? (+vism[1] >= 9999 ? 10 : +vism[1] / 1000) : v.includes("+") || !isFinite(vsm) ? 10 : Math.min(10, vsm * 1.609), ceil, vv: !!vvm, fltCat: m.fltCat || "", wx: m.wxString || "" };
}
// Raw ICAO METAR → same shape as parseAwc(). Used for metar.vatsim.net, a CORS-enabled mirror of
// real-world METARs (aviationweather.gov sends no CORS header, so browsers cannot read it directly).
function parseRawMetar(raw) {
  const t = raw.replace(/^(METAR|SPECI)\s+/, "").replace(/\s+/g, " ").trim(), main = t.split(/\s(?:NOSIG|BECMG|TEMPO|RMK)\b/)[0];
  const icao = t.slice(0, 4), tm = t.match(/\b(\d{2})(\d{2})(\d{2})Z\b/), now = new Date();
  let obs = now;
  if (tm) { obs = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), +tm[1], +tm[2], +tm[3])); if (obs - now > 36e5 * 24) obs = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, +tm[1], +tm[2], +tm[3])); }
  const w = main.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)\b/), k = w && w[4] === "MPS" ? 1.944 : 1;
  let vis = 10; const vm = main.match(/Z\s.*?\b(\d{4})(?:NDV|[NSEW]{1,2})?\b(?!\/)/);
  if (/\bCAVOK\b/.test(main)) vis = 10; else if (vm) vis = +vm[1] >= 9999 ? 10 : +vm[1] / 1000;
  const clouds = [...main.matchAll(/\b(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?\b/g)].map(c => ({ cover: c[1], base: +c[2] * 100, cb: c[3] || "" }));
  const vv = main.match(/\bVV(\d{3}|\/\/\/)\b/);
  let ceil = clouds.filter(c => c.cover === "BKN" || c.cover === "OVC").map(c => c.base).sort((a, b) => a - b)[0] ?? null;
  if (vv) ceil = vv[1] === "///" ? 0 : Math.min(ceil ?? 1e9, +vv[1] * 100);
  const wx = [...main.matchAll(/(?:^|\s)((?:[-+]|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)+|(?:VC)?TS)(?=\s|$)/g)].map(m => m[1]).join(" ");
  const tdm = main.match(/\b(M?\d{2})\/(M?\d{2})?\b/), q = main.match(/\bQ(\d{4})\b/), a2 = main.match(/\bA(\d{4})\b/);
  const tnum = s => s == null ? null : s.startsWith("M") ? -+s.slice(1) : +s;
  return { icao, raw: "METAR " + t, obs, wdir: w && w[1] !== "VRB" ? +w[1] : null, wspd: w ? Math.round(+w[2] * k) : 0, gust: w && w[3] ? Math.round(+w[3] * k) : 0,
    temp: tdm ? tnum(tdm[1]) : null, dew: tdm ? tnum(tdm[2]) : null, qnh: q ? +q[1] : a2 ? Math.round(+a2[1] / 100 * 33.8639) : 1013, vis, ceil, vv: !!vv, fltCat: "", wx, clouds, cb: clouds.some(c => c.cb) };
}
async function loadMetar() {
  if (metarBusy) return; metarBusy = true;
  const ids = AIRPORTS.map(a => a.icao).join(",");
  let best = null, src = "";
  const takeRaw = (txt, b) => txt.split("\n").map(l => l.trim().replace(/^(METAR|SPECI)\s+/, "")).filter(l => /^[A-Z][A-Z0-9]{3}\s\d{6}Z/.test(l)).forEach(l => { const p = parseRawMetar(l); if (!b[p.icao] || p.obs > b[p.icao].obs) b[p.icao] = p; });
  try {   // 1) official NOAA/AWC via Cloudflare Worker relay
    const r = await fetch(`${WX_RELAY}/metar?ids=${ids}&_=${Math.floor(Date.now() / 60e3)}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const off = r.headers.get("X-THV-Offline"), b = {}; takeRaw(await r.text(), b);
    if (Object.keys(b).length) { best = b; src = off ? "NOAA AWC (ออฟไลน์-แคช)" : "NOAA AWC (ทางการ)"; state.metarSrc = "NOAA aviationweather.gov"; }
  } catch (_) {}
  if (!best) try {   // 2) VATSIM mirror — CORS enabled
    const r = await fetch(`https://metar.vatsim.net/metar.php?id=${ids}&_=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const off = r.headers.get("X-THV-Offline"), txt = await r.text(), b = {};
    takeRaw(txt, b);
    if (Object.keys(b).length) { best = b; src = off ? "VATSIM (ออฟไลน์-แคช)" : "VATSIM/NOAA"; state.metarSrc = "NOAA via metar.vatsim.net"; }
  } catch (_) {}
  if (!best) try {   // 2) AviationWeather.gov — works only if it ever sends CORS headers
    const r = await fetch(`https://aviationweather.gov/api/data/metar?ids=${ids}&format=json&hours=3&_=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json(), b = {};
    (Array.isArray(d) ? d : []).forEach(m => { const p = parseAwc(m); if (!b[m.icaoId] || p.obs > b[m.icaoId].obs) b[m.icaoId] = p; });
    if (Object.keys(b).length) { best = b; src = "AviationWeather"; state.metarSrc = "NOAA aviationweather.gov"; }
  } catch (_) {}
  try {   // TAF (official, relay only) — raw text, one "TAF ICAO ..." block per station with indented change groups
    const r = await fetch(`${WX_RELAY}/taf?ids=${ids}&_=${Math.floor(Date.now() / 60e3)}`, { cache: "no-store" });
    if (r.ok) { const t = {}; (await r.text()).split(/\n(?=TAF\s)/).map(x => x.trim()).filter(x => /^TAF\s/.test(x)).forEach(x => { const m = x.match(/^TAF\s+(?:AMD\s+|COR\s+)?([A-Z][A-Z0-9]{3})\b/); if (m) t[m[1]] = x.replace(/[ \t]+\n/g, "\n"); }); if (Object.keys(t).length) state.taf = t; }
  } catch (_) {}
  if (best) {
    state.metar = best; state.metarAt = Date.now();
    const n = Object.keys(best).length, cur = Object.values(best).filter(m => (Date.now() - m.obs) / 6e4 <= METAR_MAX_AGE).length;
    $("metar-status").textContent = `${cur}/${n} สถานีเป็นปัจจุบัน • ${src} • ${ict(new Date())} ICT`; setSrc("METAR", `${cur} สถานี`, true);
  } else { $("metar-status").textContent = "เชื่อมต่อไม่ได้ — ใช้ค่าโมเดลแทน"; setSrc("METAR", "เชื่อมต่อไม่ได้", false); }
  metarBusy = false;
  renderMetarLayer(); renderMapMarkers(); renderWxCards(); renderAirportsList(); renderBrief();
}
function renderMetarLayer() { if (typeof PL !== "undefined") pointsRedraw(); }   // METAR dots are drawn by the canvas PointLayer

// ---- 15b. Wind barbs — Open-Meteo grid at ETD ----
let windTimer = null, windReq = 0;
function scheduleWind(ms = 800) { clearTimeout(windTimer); windTimer = setTimeout(loadWindGrid, ms); }
function barbSvg(dir, spd, c) {
  const s = Math.round(spd / 5) * 5;
  if (s < 5) return `<svg width="44" height="44" viewBox="0 0 44 44"><circle cx="22" cy="22" r="5" fill="none" stroke="${c}" stroke-width="1.8"/></svg>`;
  let n50 = Math.floor(s / 50), rest = s - n50 * 50, n10 = Math.floor(rest / 10), n5 = rest - n10 * 10 >= 5 ? 1 : 0, y = 4, p = "";
  for (let i = 0; i < n50; i++) { p += `<path d="M22 ${y} L32 ${y + 2.5} L22 ${y + 5} Z" fill="${c}"/>`; y += 6.5; }
  for (let i = 0; i < n10; i++) { p += `<line x1="22" y1="${y}" x2="32" y2="${y - 3.5}"/>`; y += 3.5; }
  if (n5) { if (y === 4) y += 3.5; p += `<line x1="22" y1="${y}" x2="27" y2="${y - 1.75}"/>`; }
  return `<svg width="44" height="44" viewBox="0 0 44 44" style="transform:rotate(${dir}deg)" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"><line x1="22" y1="22" x2="22" y2="4"/>${p}<circle cx="22" cy="22" r="2" fill="${c}"/></svg>`;
}
function barbHtml(dir, spd) { const c = spd >= 25 ? "#f87171" : spd >= 15 ? "#fbbf24" : "#e2e8f0"; return `<div style="display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 1px 2px rgba(0,0,0,.95))">${barbSvg(dir, spd, c)}<span style="font:700 9px 'IBM Plex Mono',monospace;color:${c};margin-top:-6px">${pad3(dir)}/${Math.round(spd)}</span></div>`; }
async function loadWindGrid() {
  if (!map.hasLayer(L_wind)) return; const id = ++windReq, lv = $("wind-level").value, b = map.getBounds(), N = isLg() ? 7 : 5, la = [], lo = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { la.push(b.getSouth() + (i + .5) * (b.getNorth() - b.getSouth()) / N); lo.push(b.getWest() + (j + .5) * (b.getEast() - b.getWest()) / N); }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${la.map(x => x.toFixed(3)).join(",")}&longitude=${lo.map(x => x.toFixed(3)).join(",")}&hourly=wind_speed_${lv},wind_direction_${lv}&wind_speed_unit=kn&forecast_days=3&timezone=GMT`;
    const d = await (await fetch(url)).json(); if (id !== windReq) return;
    const arr = Array.isArray(d) ? d : [d], key = getEtd().toISOString().slice(0, 13) + ":00";
    L_wind.clearLayers();
    arr.forEach((it, k) => { if (!it.hourly) return; let i = it.hourly.time.indexOf(key); if (i < 0) i = 0; const s = it.hourly[`wind_speed_${lv}`][i], dir = it.hourly[`wind_direction_${lv}`][i]; if (s == null || dir == null) return;
      L.marker([la[k], lo[k]], { interactive: false, icon: L.divIcon({ className: "", html: barbHtml(dir, s), iconSize: [44, 54], iconAnchor: [22, 22] }) }).addTo(L_wind); });
    setSrc("ลม", `${lv} ณ ${key.slice(11, 16)}Z`, true);
  } catch (_) { setSrc("ลม", "โหลดไม่ได้", false); }
}

// ---- 15b2. Isobars (MSL pressure) — Open-Meteo model grid at ETD, contoured on the device ----
// A synoptic-scale 2.5° grid (lat 10 S–50 N, lon 80–130 E = 525 points in 4 requests; Open-Meteo counts every point as a
// call, so the 3-day hourly result is kept on the device for 6 h — thv_iso). Points above 2,000 m are left out (MSL
// reduction over the Tibetan plateau / high ground gives false highs — synoptic charts blank them too). The grid is
// lightly smoothed, resampled 4× (bicubic) and contoured every 2 hPa on even values like a TMD / WMO surface chart,
// with H / L only at well-defined centres. Model forecast, not an analysis — a planning aid.
const ISO = { lat0: -10, lat1: 50, lon0: 80, lon1: 130, step: 2.5, hiElev: 2000, ttl: 6 * 3600e3, cache: null, at: 0, req: 0 };
function isoContours(P, lats, lons, lv) {   // → [[ [lat,lon], … ], …] for level lv
  const nI = lats.length, nJ = lons.length, pt = {}, segs = [], key = (t, i, j) => `${t}${i},${j}`;
  const edge = (t, i, j) => { const k = key(t, i, j); if (pt[k]) return k; const [a, b, la, lb, oa, ob] = t === "h" ? [P[i][j], P[i][j + 1], lats[i], lats[i], lons[j], lons[j + 1]] : [P[i][j], P[i + 1][j], lats[i], lats[i + 1], lons[j], lons[j]];
    const f = (lv - a) / (b - a); pt[k] = [la + (lb - la) * f, oa + (ob - oa) * f]; return k; };
  for (let i = 0; i < nI - 1; i++) for (let j = 0; j < nJ - 1; j++) {
    const v = [P[i][j], P[i][j + 1], P[i + 1][j + 1], P[i + 1][j]]; if (v.some(x => x == null)) continue;
    const up = v.map(x => x >= lv), E = [["h", i, j, 0, 1], ["v", i, j + 1, 1, 2], ["h", i + 1, j, 2, 3], ["v", i, j, 3, 0]].filter(([, , , a, b]) => up[a] !== up[b]).map(([t, a, b]) => edge(t, a, b));
    if (E.length === 2) segs.push(E);
    else if (E.length === 4) { const c = (v[0] + v[1] + v[2] + v[3]) / 4 >= lv; if (c === up[0]) segs.push([E[0], E[1]], [E[2], E[3]]); else segs.push([E[3], E[0]], [E[1], E[2]]); }
  }
  const by = {}; segs.forEach((s, n) => s.forEach(k => (by[k] ??= []).push(n))); const used = new Set(), lines = [];
  segs.forEach((s, n) => { if (used.has(n)) return; used.add(n); const ch = [...s];
    for (const dir of [1, 0]) for (;;) { const end = dir ? ch[ch.length - 1] : ch[0], nx = (by[end] || []).find(m => !used.has(m)); if (nx == null) break; used.add(nx); const o = segs[nx][0] === end ? segs[nx][1] : segs[nx][0]; dir ? ch.push(o) : ch.unshift(o); }
    lines.push(ch.map(k => pt[k])); });
  return lines;
}
const chaikin = (l, n = 2) => { for (let k = 0; k < n; k++) { if (l.length < 3) break; const closed = l[0] === l[l.length - 1], o = closed ? [] : [l[0]];
  for (let i = 0; i < l.length - 1; i++) { const [a, b] = [l[i], l[i + 1]]; o.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); }
  if (closed) o.push(o[0]); else o.push(l[l.length - 1]); l = o; } return l; };
function isoSmooth(P) {   // one 1-2-1 pass, null-aware
  const nI = P.length, nJ = P[0].length, w = [1, 2, 1];
  return P.map((r, i) => r.map((v, j) => { if (v == null) return null; let s = 0, n = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const x = (P[i + a] || [])[j + b]; if (x == null) continue; const k = w[a + 1] * w[b + 1]; s += x * k; n += k; }
    return s / n; }));
}
function isoResample(P, lats, lons, f) {   // Catmull-Rom bicubic ×f; a cell touching a null stays null
  const nI = lats.length, nJ = lons.length, cr = (p0, p1, p2, p3, t) => p1 + .5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const g = (i, j) => P[Math.max(0, Math.min(nI - 1, i))][Math.max(0, Math.min(nJ - 1, j))];
  const la = [], lo = [], Q = [];
  for (let I = 0; I <= (nI - 1) * f; I++) la.push(lats[0] + (lats[nI - 1] - lats[0]) * I / ((nI - 1) * f));
  for (let J = 0; J <= (nJ - 1) * f; J++) lo.push(lons[0] + (lons[nJ - 1] - lons[0]) * J / ((nJ - 1) * f));
  for (let I = 0; I < la.length; I++) { const i = Math.min(nI - 2, Math.floor(I / f)), ti = I / f - i, row = [];
    for (let J = 0; J < lo.length; J++) { const j = Math.min(nJ - 2, Math.floor(J / f)), tj = J / f - j;
      if (P[i][j] == null || P[i + 1][j] == null || P[i][j + 1] == null || P[i + 1][j + 1] == null) { row.push(null); continue; }
      const c = []; for (let a = -1; a <= 2; a++) { const r = [-1, 0, 1, 2].map(b => g(i + a, j + b)), fb = r.map((x, k) => x ?? r[k === 0 ? 1 : k === 3 ? 2 : k]);
        const ra = fb.some(x => x == null) ? null : cr(fb[0], fb[1], fb[2], fb[3], tj); c.push(ra); }
      const cc = c.map((x, k) => x ?? c[k === 0 ? 1 : k === 3 ? 2 : k]); row.push(cc.some(x => x == null) ? null : cr(cc[0], cc[1], cc[2], cc[3], ti)); }
    Q.push(row); }
  return { Q, la, lo };
}
let isoTimer = null; const scheduleIso = (ms = 400) => { clearTimeout(isoTimer); isoTimer = setTimeout(loadIsobars, ms); };
async function loadIsobars() {
  if (!map.hasLayer(L_iso)) return; const id = ++ISO.req, lats = [], lons = [];
  for (let a = ISO.lat0; a <= ISO.lat1 + 1e-9; a += ISO.step) lats.push(+a.toFixed(3)); for (let o = ISO.lon0; o <= ISO.lon1 + 1e-9; o += ISO.step) lons.push(+o.toFixed(3));
  const N = lats.length * lons.length;
  try {
    if (!ISO.cache) { const c = LS.get("thv_iso", null); if (c && c.n === N && Array.isArray(c.e)) { ISO.cache = c; ISO.at = c.at; } }
    if (!ISO.cache || Date.now() - ISO.at > ISO.ttl) {
      const pts = [], parts = []; lats.forEach(a => lons.forEach(o => pts.push([a, o])));
      for (let c = 0; c < pts.length; c += 150) parts.push(pts.slice(c, c + 150));   // large multi-point replies get cut off — ≤150 points a request
      const rs = await Promise.all(parts.map(async ch => { const r = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${ch.map(p => p[0]).join(",")}&longitude=${ch.map(p => p[1]).join(",")}&hourly=pressure_msl&forecast_days=3&timezone=GMT`)).json();
        if (!Array.isArray(r) || r.length !== ch.length) throw new Error(r && r.reason || "bad response"); return r; }));
      const d = rs.flat(); if (id !== ISO.req) return; if (d.length !== N || !d[0].hourly) throw new Error("bad response");
      ISO.at = Date.now(); ISO.cache = { at: ISO.at, n: d.length, t: d[0].hourly.time, e: d.map(it => Math.round(it.elevation ?? 0)), v: d.map(it => it.hourly.pressure_msl) }; LS.set("thv_iso", ISO.cache);
    }
    const key = getEtd().toISOString().slice(0, 13) + ":00", i0 = ISO.cache.t.indexOf(key), P0 = lats.map(() => []);
    if (i0 < 0) throw new Error("ETD outside the 3-day model range");
    ISO.cache.v.forEach((vs, k) => { P0[Math.floor(k / lons.length)][k % lons.length] = ISO.cache.e[k] > ISO.hiElev ? null : vs[i0] ?? null; });
    const P = isoSmooth(P0), all = P.flat().filter(v => v != null); if (!all.length) throw new Error("no data");
    const mn = Math.min(...all), mx = Math.max(...all), stp = 2, { Q, la, lo } = isoResample(P, lats, lons, 4);
    L_iso.clearLayers();
    for (let lv = Math.ceil(mn / stp) * stp; lv <= mx; lv += stp) isoContours(Q, la, lo, lv).forEach(l => { if (l.length < 4) return; const sm = chaikin(l, 1);
      L.polyline(sm, { renderer: isoCanvas, interactive: false, color: "#f1f5f9", weight: lv % 4 === 0 ? 1.7 : 1.1, opacity: .85 }).addTo(L_iso);
      if (sm.length < 10) return; const every = 46, n = Math.max(1, Math.floor(sm.length / every));
      for (let k = 0; k < n; k++) { const m = sm[Math.floor((k + .5) * sm.length / n)];
        L.marker(m, { interactive: false, pane: "isoPane", icon: L.divIcon({ className: "", iconSize: [34, 14], iconAnchor: [17, 7], html: `<div class="iso-lbl">${lv}</div>` }) }).addTo(L_iso); } });
    // H / L: strict extreme of the smoothed grid over its 8 neighbours (±2.5°), ≥ 0.6 hPa from their mean
    for (let i = 1; i < lats.length - 1; i++) for (let j = 1; j < lons.length - 1; j++) { const v = P[i][j]; if (v == null) continue; const nb = [];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) nb.push(P[i + a][j + b]); const ok = nb.filter(x => x != null); if (ok.length < 7) continue;
      const hi = ok.every(x => v > x), lw = ok.every(x => v < x), avg = ok.reduce((s, x) => s + x, 0) / ok.length; if (!(hi || lw) || Math.abs(v - avg) < .6) continue;
      L.marker([lats[i], lons[j]], { interactive: false, pane: "isoPane", icon: L.divIcon({ className: "", iconSize: [40, 30], iconAnchor: [20, 15], html: `<div class="iso-hl ${hi ? "h" : "l"}">${hi ? "H" : "L"}<small>${Math.round(P0[i][j] ?? v)}</small></div>` }) }).addTo(L_iso); }
    setSrc("ความกดอากาศ", `MSL ${mn.toFixed(0)}–${mx.toFixed(0)} hPa ทุก 2 hPa • พยากรณ์ ณ ${key.slice(11, 16)}Z`, true);
  } catch (e) { console.warn("isobars:", e); L_iso.clearLayers(); setSrc("ความกดอากาศ", /range/.test(e.message) ? "ETD เกินช่วงพยากรณ์ 3 วัน" : "โหลดไม่ได้", false); }
}
setInterval(() => { if (map.hasLayer(L_iso)) scheduleIso(0); }, 60 * 60e3);   // redraws hourly; refetches once the 6-h cache is old

// TMD surface chart (official analysis image, 00/06/12/18 UTC):
// https://www.tmd.go.th/media/forecast/airmap/topchart_<dd>_<month>_<yyyy>_<hh>.jpg — published ~3.5 h after the hour.
const TMD = { t: 0, auto: true, tries: 0 }, TMD_MON = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const tmdUrl = t => { const d = new Date(t), p = n => String(n).padStart(2, "0"); return `https://www.tmd.go.th/media/forecast/airmap/topchart_${p(d.getUTCDate())}_${TMD_MON[d.getUTCMonth()]}_${d.getUTCFullYear()}_${p(d.getUTCHours())}.jpg`; };
const tmdLatest = () => { const t = Date.now() - 3.5 * 3600e3; return Math.floor(t / 216e5) * 216e5; };
function loadTmd() {
  const img = $("tmd-img"), d = new Date(TMD.t), url = tmdUrl(TMD.t);
  $("tmd-sub").textContent = `${d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} น. (${String(d.getUTCHours()).padStart(2, "0")}00 UTC) • กรมอุตุนิยมวิทยา`;
  $("tmd-msg").textContent = "กำลังโหลดภาพ (~3 MB)…"; $("tmd-msg").classList.remove("hidden"); img.classList.add("hidden");
  $("tmd-open").href = url; $("tmd-next").disabled = TMD.t >= tmdLatest() + 216e5;
  img.onload = () => { if (img.dataset.u !== url) return; $("tmd-msg").classList.add("hidden"); img.classList.remove("hidden"); };
  img.onerror = () => { if (img.dataset.u !== url) return;
    if (TMD.auto && TMD.tries++ < 4) { TMD.t -= 216e5; return loadTmd(); }
    $("tmd-msg").textContent = navigator.onLine ? "ยังไม่มีภาพของเวลานี้บนเว็บกรมอุตุฯ — กด ‹ เพื่อดูเวลาก่อนหน้า" : "ออฟไลน์ — โหลดภาพไม่ได้"; };
  img.dataset.u = url; img.src = url;
}
function openTmd() { TMD.t = tmdLatest(); TMD.auto = true; TMD.tries = 0; $("tmd-img").classList.remove("zoom"); $("tmd-sheet").classList.remove("hidden"); lucide.createIcons(); loadTmd(); }
function closeTmd() { $("tmd-sheet").classList.add("hidden"); }
$("btn-tmd").onclick = openTmd;
$("tmd-prev").onclick = () => { TMD.auto = false; TMD.t -= 216e5; loadTmd(); };
$("tmd-next").onclick = () => { TMD.auto = false; TMD.t += 216e5; loadTmd(); };
$("tmd-img").onclick = e => { const img = e.currentTarget, box = $("tmd-box"), r = img.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  img.classList.toggle("zoom"); if (img.classList.contains("zoom")) requestAnimationFrame(() => { box.scrollLeft = fx * img.offsetWidth - box.clientWidth / 2; box.scrollTop = fy * img.offsetHeight - box.clientHeight / 2; }); };
$("tmd-sheet").addEventListener("click", e => { if (e.target.closest("[data-close]")) closeTmd(); });

// ---- 15c. NASA GIBS daily satellite imagery ----
let satLayer = null;
function applySat() {
  if (satLayer) { map.removeLayer(satLayer); satLayer = null; }
  if (!$("tg-sat").checked) { setSrc("NASA GIBS", null); return; }
  const day = new Date(Date.now() - +$("sat-day").value * 864e5).toISOString().slice(0, 10), lyr = $("sat-layer").value;
  satLayer = L.tileLayer(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${lyr}/default/${day}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`, { maxNativeZoom: 9, maxZoom: 18, opacity: .8, zIndex: 5, attribution: "NASA GIBS" }).addTo(map);
  setSrc("NASA GIBS", `${lyr.split("_")[0]} ${day}`, true);
}


// ---- 15e. OpenStreetMap (Overpass) — helipads, power lines, tall obstacles ----
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
async function overpass(q, signal) {
  // Ask every public mirror at once and keep the first good answer: a single mirror often hangs for
  // minutes or is rate-limited. (Routing through the Cloudflare Worker was tried — Overpass mirrors
  // refuse or stall requests from Cloudflare, so the browser talks to them directly.)
  const ctl = OVERPASS.map(() => new AbortController()), stopAll = () => ctl.forEach(c => c.abort());
  if (signal) { if (signal.aborted) throw new DOMException("aborted", "AbortError"); signal.addEventListener("abort", stopAll); }
  const tries = OVERPASS.map((u, i) => (async () => {
    const t = setTimeout(() => ctl[i].abort(), 120e3);
    try { const r = await fetch(u, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl[i].signal }); if (!r.ok) throw new Error(r.status); const d = await r.json(); return { d, i }; }
    finally { clearTimeout(t); }
  })());
  try { const w = await Promise.any(tries); ctl.forEach((c, i) => { if (i !== w.i) c.abort(); }); return w.d; }
  catch (e) { if (signal && signal.aborted) throw new DOMException("aborted", "AbortError"); throw (e.errors && e.errors[0]) || new Error("overpass"); }
  finally { if (signal) signal.removeEventListener("abort", stopAll); }
}
function elCenter(el) {
  if (el.lat != null) return [el.lat, el.lon];
  if (el.center) return [el.center.lat, el.center.lon];
  const g = (el.geometry || []).filter(Boolean); if (g.length) return [g.reduce((s, p) => s + p.lat, 0) / g.length, g.reduce((s, p) => s + p.lon, 0) / g.length];
  if (el.bounds) return [(el.bounds.minlat + el.bounds.maxlat) / 2, (el.bounds.minlon + el.bounds.maxlon) / 2];
  return null;
}
const hFt = t => { const h = parseFloat(String(t.height || t["height:tip"] || "").replace(",", ".")); return isFinite(h) && h > 0 ? Math.round(h * 3.28084) : null; };
const OBST_TH = { mast: "เสา", tower: "หอสูง", communications_tower: "เสาสื่อสาร", chimney: "ปล่องควัน", flare: "ปล่องเผาก๊าซ" };
const obstType = t => t["generator:source"] === "wind" ? "กังหันลม" : t.aerialway === "pylon" ? "เสากระเช้า" : (OBST_TH[t.man_made] || t.man_made || "สิ่งกีดขวาง");
window._osmPts = [];
window.addOsm = i => { const p = window._osmPts[i]; if (p) window.addLL(p.lat, p.lon, p.name); };
function heliIcon(sz = 22) { return L.divIcon({ className: "", html: `<div style="width:${sz}px;height:${sz}px;border-radius:99px;background:#4a044e;border:2px solid #e879f9;color:#f5d0fe;display:flex;align-items:center;justify-content:center;font:800 ${sz * .5}px 'IBM Plex Mono',monospace;box-shadow:0 0 8px rgba(232,121,249,.6)">H</div>`, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }); }
function heliPopup(name, t, lat, lon, idx) { return `<div class="text-xs space-y-1 min-w-[200px]"><b class="text-fuchsia-300">H ${esc(name)}</b><div class="text-[11px] text-slate-300">${esc(t.aeroway === "heliport" ? "Heliport" : "Helipad")}${t.operator ? " • " + esc(t.operator) : ""}${t.surface ? " • " + esc(t.surface) : ""}${t.eleFt != null ? " • ELEV " + fmt(t.eleFt) + " ft" : t.ele ? " • ELEV " + esc(t.ele) + " m" : ""}</div><div class="mono text-[11px] text-cyan-300">${fmtLL(lat, lon)}</div>${t.eleFt != null || t.ele ? "" : elevDiv(lat, lon)}<div class="text-[10px] text-slate-500">OpenStreetMap — ตรวจสถานะ/อนุญาตใช้งานกับเจ้าของ (PPR)</div><button onclick="addOsm(${idx})" class="btn btn-sm btn-go w-full">+ เส้นทาง</button></div>`; }
// =========================================================================
// AIRSPACE — Prohibited / Restricted / Danger areas + TRA (AIP Thailand ENR 5.1)
// data/airspace-th.json is built from the CAAT eAIP by scripts/fetch-airspace.mjs ("Update airspace"
// GitHub Action, checks for a new AIRAC daily). Dashed outline = approximate (border/coastline segment
// traced from a generic outline, or other interpretation noted per area).
// =========================================================================
const ASP_STYLE = { P: { c: "#ef4444", fo: .2, th: "Prohibited — เขตห้ามบิน" }, R: { c: "#f97316", fo: .14, th: "Restricted — เขตจำกัดการบิน" }, D: { c: "#facc15", fo: .1, th: "Danger — เขตอันตราย" }, TRA: { c: "#a78bfa", fo: .1, th: "TRA — เขตสงวนชั่วคราว" } };
const ASP_TG = { P: "tg-asp-p", R: "tg-asp-r", D: "tg-asp-d", TRA: "tg-asp-tra" };
const ASP = { d: null, p: null, groups: { P: L.layerGroup(), R: L.layerGroup(), D: L.layerGroup(), TRA: L.layerGroup(), ADIZ: L.layerGroup() }, labels: L.layerGroup().addTo(map) };
const ADIZ_STYLE = { color: "#38bdf8", weight: 2.2, opacity: .9, dashArray: "10 6", fill: false, interactive: false };
map.createPane("aspPane").style.zIndex = 395; map.getPane("aspPane").style.pointerEvents = "none";
const aspCanvas = L.canvas({ pane: "aspPane", padding: .3 });
function loadAirspace() {
  return ASP.p ??= fetch("./data/airspace-th.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    d.areas.forEach((a, i) => { a.i = i; if (!a.ring) return; let s = 0, la = 0, lo = 0; a.bb = L.latLngBounds(a.ring);   // label point: vertex average (good enough for these shapes)
      a.ring.slice(0, -1).forEach(p => { la += p[0]; lo += p[1]; s++; }); a.lp = [la / s, lo / s]; if (!L.polygon(a.ring).getBounds().contains(a.lp)) a.lp = a.bb.getCenter(); });
    ASP.d = d; drawAirspace(); $("asp-src").textContent = `AIP ENR 5.1/5.2 • AIRAC ${d.airac} • ${d.areas.length} พื้นที่ • เส้นประ = ขอบเขตโดยประมาณ`; renderAdizInfo(); renderBrief(); return d;
  }).catch(e => { ASP.p = null; $("asp-src").textContent = "โหลดข้อมูลห้วงอากาศไม่ได้ — ลองใหม่เมื่อมีอินเทอร์เน็ต"; throw e; });
}
const aspLim = a => `${a.upper.txt || "?"} / ${a.lower.txt || "?"}`;
const aspName = a => `${a.id}${a.part ? ` (${a.part})` : ""}`;
function aspPolyOpts(a) { const st = ASP_STYLE[a.type], live = !(ASP.d && ["off", "notam"].includes(aspStatusAt(a, new Date()))); return { ...aspPolyOpts0(a, st), ...(live ? {} : { opacity: .4, fillOpacity: st.fo * .25 }) }; }
function aspPolyOpts0(a, st) { return { renderer: aspCanvas, color: st.c, weight: a.type === "P" ? 2.2 : 1.6, opacity: .95, fillColor: st.c, fillOpacity: st.fo, dashArray: a.approx ? "6 5" : null, interactive: false }; }
function drawAirspace() {
  if (!ASP.d) return; Object.values(ASP.groups).forEach(g => g.clearLayers());
  ASP.d.areas.forEach(a => { if (a.ring) L.polygon(a.ring, aspPolyOpts(a)).addTo(ASP.groups[a.type]); });
  const t = ASP.d.tadiz;
  if (t) { L.polygon(t.ring, { ...ADIZ_STYLE, renderer: aspCanvas }).addTo(ASP.groups.ADIZ);
    // labels on the sea boundary (Gulf of Thailand and Andaman Sea)
    [[8.5, 102.6], [7.6, 95.8], [11.0, 101.9]].forEach(ll => { let best = null, bd = Infinity; t.ring.forEach(q => { const d = distNM(ll[0], ll[1], q[0], q[1]); if (d < bd) { bd = d; best = q; } });
      L.marker(best, { pane: "aspPane", interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="asp-lbl" style="--c:#38bdf8"><b>TADIZ</b></div>` }) }).addTo(ASP.groups.ADIZ); }); }
  aspLabels(); aspPopupRefresh();
}
// an airspace pop-up left open keeps showing the current status: refresh its airspace part in place
// (the pop-up stays open; expanded <details> stay expanded)
function aspPopupRefresh() {
  const pop = map._popup, el = pop && map.hasLayer(pop) && pop.getElement(); if (!el) return;
  el.querySelectorAll("[data-asp]").forEach(box => {
    const [la, lo] = box.dataset.asp.split(",").map(Number), open = [...box.querySelectorAll("details")].map(d => d.open);
    const t = document.createElement("div"); t.innerHTML = aspPopupHtml(la, lo); const nb = t.firstElementChild;
    if (!nb) { box.remove(); return; }
    nb.querySelectorAll("details").forEach((d, i) => { if (open[i]) d.open = true; }); box.replaceWith(nb);
  });
}
function renderAdizInfo() {
  const t = ASP.d && ASP.d.tadiz, e = ASP.d && ASP.d.enr5 || {}, el = $("adiz-info"); if (!el) return;
  el.innerHTML = `${t ? `<details class="asp-det" style="--c:#38bdf8"><summary><b>TADIZ</b> — กฎการบินเข้า/ผ่าน (ENR 5.2)</summary><div class="text-[11px] leading-snug mt-1 text-slate-300 space-y-1">
      <div>• ทุกเที่ยวบิน (IFR/VFR) ใน Bangkok FIR ต้องยื่นแผนการบิน</div><div>• บินนอกเส้นทางบินเข้า TADIZ: รายงาน ETA ที่ขอบเขต TADIZ ล่วงหน้าอย่างน้อย 10 นาที</div>
      <div>• ติดต่อ ATC ไม่ได้: ติดต่อ GCI 127.0 / 331.3 MHz เพื่อพิสูจน์ฝ่ายก่อนเข้า TADIZ</div><div>• ไม่ปฏิบัติตาม/ออกนอกแผน อาจถูก RTAF สกัดกั้น (ENR 1.12)</div>
      <div class="text-amber-300">⚠ จุดในทะเลตาม AIP; แนวพรมแดนบกลากตามเส้นขอบประเทศ (โดยประมาณ)</div>
      <div class="text-slate-500">ข้อความเต็ม: ${esc(t.rules.slice(0, 600))}…</div></div></details>` : ""}
    <div class="text-[10.5px] text-slate-500 leading-snug mt-1">เขตฝึกทางทหาร (ENR 5.2): ${e.militaryExerciseByNotam ? "ประกาศผ่าน NOTAM / AIP SUP — ดูชั้น NOTAM" : "ดู AIP"} • ENR 5.3 กิจกรรมอันตรายอื่น: ${e.enr53Nil ? "NIL" : "มีข้อมูล — ตรวจใน AIP"} • ENR 5.5 กีฬาทางอากาศ: ${e.enr55Nil ? "NIL" : "มีข้อมูล — ตรวจใน AIP"} (AIRAC ${esc(ASP.d.airac)})</div>`;
}
function aspLabels() {
  ASP.labels.clearLayers(); if (!ASP.d || map.getZoom() < 8) return; const z = map.getZoom(), vb = map.getBounds().pad(.2), placed = [], rank = { P: 0, R: 1, D: 2, TRA: 3 };
  const cand = ASP.d.areas.filter(a => a.ring && $(ASP_TG[a.type]).checked && vb.contains(a.lp)).map(a => { const p1 = map.latLngToContainerPoint(a.bb.getSouthWest()), p2 = map.latLngToContainerPoint(a.bb.getNorthEast()); return { a, px: Math.hypot(p2.x - p1.x, p2.y - p1.y), c: map.latLngToContainerPoint(a.lp) }; })
    .filter(o => o.px >= (o.a.type === "P" ? 12 : 34)).sort((x, y) => rank[x.a.type] - rank[y.a.type] || y.px - x.px);
  for (const { a, c } of cand) {   // skip labels that would overlap one already placed
    const id = a.id.replace("VT ", "") + (a.part && /Area\s*\d/.test(a.part) ? " A" + a.part.match(/Area\s*(\d+)/)[1] : ""), lim = z >= 10 ? aspLim(a) : "";
    const w = Math.max(id.length * 7.2, lim.length * 6) + 6, h = lim ? 26 : 14, box = [c.x - w / 2, c.y - h / 2, c.x + w / 2, c.y + h / 2];
    if (placed.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue; placed.push(box);
    const st = ASP_STYLE[a.type];
    L.marker(a.lp, { pane: "aspPane", interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="asp-lbl" style="--c:${st.c}"><b>${esc(id)}</b>${lim ? `<span>${esc(lim)}</span>` : ""}</div>` }) }).addTo(ASP.labels);
  }
}
map.on("zoomend moveend", () => { if (ASP.d) aspLabels(); });
setInterval(() => { if (ASP.d) drawAirspace(); }, 5 * 60e3);   // active / inactive styling follows the clock
tg("tg-asp-adiz", ASP.groups.ADIZ, on => { if (on) loadAirspace().catch(() => {}); });
Object.entries(ASP_TG).forEach(([t, id]) => tg(id, ASP.groups[t], on => { if (on) loadAirspace().catch(() => {}); aspLabels(); }));
function aspAt(lat, lon) { return ASP.d ? ASP.d.areas.filter(a => a.ring && a.bb.contains([lat, lon]) && inRing(lat, lon, a.ring)) : []; }
// ---- activity time (AIP "Time of activity", UTC) ----
// Status at a moment: "on" active, "off" inactive, "notam" activated only by NOTAM (none found), "unk" cannot tell.
// Day names refer to the day on which a UTC window ENDS (= the local Thai day: "MON-FRI 2300-1000" is Mon 06:00–17:00 ICT).
// When unsure we say "may be active" — never "inactive".
const ASP_DAYS = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
function aspSchedule(a) {
  if (a._sch !== undefined) return a._sch;
  const t = String(a.activity || "").toUpperCase(); let s = null;
  if (/\bH24\b/.test(t)) s = { h24: true };
  else if (/SUNRISE\s+TO\s+SUNSET/.test(t)) s = { sun: "day" };
  else if (/SUNSET\s+TO\s+SUNRISE/.test(t)) s = { sun: "night" };
  else if (/NOTIFIED BY NOTAM/.test(t) && !/\d{4}/.test(t)) s = { notam: true };
  else {
    let days = null; const r = t.match(/\b(MON|TUE|WED|THU|FRI|SAT|SUN)\s*-\s*(MON|TUE|WED|THU|FRI|SAT|SUN)\b/);
    if (r) { days = new Set(); for (let d = ASP_DAYS[r[1]]; ; d = (d + 1) % 7) { days.add(d); if (d === ASP_DAYS[r[2]]) break; } }
    else { const l = [...t.matchAll(/\b(MON|TUE|WED|THU|FRI|SAT|SUN)\b/g)].map(m => ASP_DAYS[m[1]]); if (l.length) days = new Set(l); }
    if (/EVERYDAY|DAILY|BETWEEN/.test(t) && !days) days = null;
    const tm = t.match(/(\d{2})(\d{2})\s*-\s*(\d{2})(\d{2})/);
    if (tm) s = { days, from: +tm[1] * 60 + +tm[2], to: +tm[3] * 60 + +tm[4] };
    else if (days) s = { days, allDay: true };   // e.g. "MON - FRI" with no hours: the whole local day
  }
  if (s && !s.h24 && (a.amc || /PLANNED ACTIVATION|\bAUP\b|\bUUP\b/.test((a.remarks || "").toUpperCase()))) s.byNotam = true;   // AMC: real activation via AUP/UUP/NOTAM
  return (a._sch = s);
}
function aspNotamOn(a, t) {   // a NOTAM in the app's list activates this area at time t
  const code = a.id.replace(/\s+/g, ""), re = new RegExp(`\\bVT\\s?${code.slice(2, 3)}\\s?${code.slice(3)}\\b(?![A-Z0-9])`);
  return (state.notamsAll || []).some(n => re.test(n.body || "") && /\bACT|ACTIVATED|WILL BE ACTIVE/.test(n.body || "") && (() => { const v = notamValidity(n); return !v || (v.from <= t && v.to >= t); })());
}
function aspStatusAt(a, t) {
  if (aspNotamOn(a, t)) return "on";
  const s = aspSchedule(a); if (!s) return "unk";
  if (s.h24) return "on";
  if (s.notam) return "notam";
  if (s.sun) { const c = a.lp || a.ring[0], st = sunTimes(t, c[0], c[1], 90.833); if (!st || !st.rise || !st.set) return "unk"; const day = t >= st.rise && t < st.set; return (s.sun === "day") === day ? "on" : "off"; }
  const d = new Date(t), m = d.getUTCHours() * 60 + d.getUTCMinutes(), dow = d.getUTCDay(), next = (dow + 1) % 7;
  if (s.allDay) return s.days.has(new Date(+t + 7 * 3600e3).getUTCDay()) ? "on" : "off";
  const okDay = x => !s.days || s.days.has(x);
  if (s.from <= s.to) return m >= s.from && m < s.to && okDay(dow) ? "on" : "off";
  return (m >= s.from && okDay(next)) || (m < s.to && okDay(dow)) ? "on" : "off";   // crosses 0000 UTC
}
// over a time window: "on" if active at any moment, else the most cautious other status
function aspStatusDuring(a, t0, t1) {
  let seen = new Set(); for (let t = +t0; t <= +t1; t += 10 * 60e3) { const s = aspStatusAt(a, new Date(t)); if (s === "on") return "on"; seen.add(s); }
  seen.add(aspStatusAt(a, new Date(t1)));
  return seen.has("on") ? "on" : seen.has("unk") ? "unk" : seen.has("notam") ? "notam" : "off";
}
function aspNextChange(a, t) {   // next time the status changes (within 8 days)
  const s0 = aspStatusAt(a, t), step = 10 * 60e3, start = Math.ceil((+t + 1) / step) * step;   // on the 10-min grid: schedules start/end on round times
  for (let x = start; x < +t + 8 * 864e5; x += step) if (aspStatusAt(a, new Date(x)) !== s0) { for (let y = x - step + 60e3; y < x; y += 60e3) if (aspStatusAt(a, new Date(y)) !== s0) return new Date(y); return new Date(x); }
  return null;
}
const ASP_ST_TXT = { on: ["ใช้งานอยู่", "#f87171"], off: ["ไม่ใช้งานตอนนี้", "#94a3b8"], notam: ["ใช้งานเมื่อมี NOTAM — ไม่พบ NOTAM เปิดใช้", "#94a3b8"], unk: ["อ่านเวลาใช้งานไม่ได้ — ถือว่าอาจใช้งาน", "#fbbf24"] };
function aspStatusHtml(a) {
  const now = new Date(), s = aspStatusAt(a, now), nx = s === "on" || s === "off" ? aspNextChange(a, now) : null, [txt, col] = ASP_ST_TXT[s];
  const when = nx ? ` — ${s === "on" ? "ถึง" : "เริ่ม"} ${nx.toISOString().slice(11, 16)}Z (${ict(nx)} ICT${nx.toDateString() !== now.toDateString() ? " " + nx.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "Asia/Bangkok" }) : ""})` : "";
  const amc = aspSchedule(a) && aspSchedule(a).byNotam && s === "on" ? " • ตามตาราง — การเปิดจริงดู AUP/UUP/NOTAM" : "";
  return `<div class="font-semibold" style="color:${col}">● ${txt}${when}${amc}</div>`;
}
function aspDetail(a) {
  const st = ASP_STYLE[a.type], row = (k, v) => v ? `<div><span class="text-slate-500">${k}:</span> ${esc(v)}</div>` : "";
  return `<details class="asp-det" style="--c:${st.c}"><summary><b>${esc(aspName(a))}</b> ${esc(a.name)} <span class="mono">${esc(aspLim(a))}</span></summary><div class="text-[11px] leading-snug space-y-0.5 mt-1 text-slate-300">
    <div style="color:${st.c}" class="font-semibold">${st.th}${a.amc ? " • AMC Manageable (ดู AUP/UUP/NOTAM)" : ""}</div>
    ${aspStatusHtml(a)}
    ${row("เวลาใช้งาน", a.activity)}${row("ประเภท", a.restriction)}${row("ลักษณะอันตราย", a.hazard)}${row("การเข้า", a.entry)}${row("ติดต่อขณะบิน", a.inflight)}${row("หน่วยงาน", a.contact)}
    ${a.approx ? `<div class="text-amber-300">⚠ ขอบเขตโดยประมาณ: ${esc(a.notes.join("; "))}</div>` : a.notes && a.notes.length ? `<div class="text-slate-400">${esc(a.notes.join("; "))}</div>` : ""}
    <div class="text-slate-500">ที่มา: AIP Thailand ENR 5.1, AIRAC ${esc(ASP.d.airac)} — ตรวจ NOTAM/AUP ก่อนบิน</div></div></details>`;
}
function aspPopupHtml(lat, lon) { const hit = aspAt(lat, lon); if (!hit.length) return ""; return `<div class="border-t border-[#1c2638] pt-1.5 space-y-1" data-asp="${lat},${lon}"><div class="text-[11px] text-slate-400">ห้วงอากาศที่จุดนี้</div>${hit.map(aspDetail).join("")}</div>`; }
// ---- route check: every area a leg touches, compared with the planned cruise altitude ----
function aspRouteCheck() {
  if (!ASP.d || state.route.length < 2) return null; const alt = num(S.alt), hits = new Map();
  for (let i = 0; i < state.route.length - 1; i++) { const a = state.route[i], b = state.route[i + 1], A = [a.lat, a.lon], B = [b.lat, b.lon], bb = L.latLngBounds(A, B);
    ASP.d.areas.forEach(ar => { if (ar.ring && ar.bb.intersects(bb) && legInRing(A, B, ar.ring)) { const h = hits.get(ar.i) || { a: ar, legs: new Set() }; h.legs.add(i + 1); hits.set(ar.i, h); } }); }
  const t0 = getEtd(), t1 = state.totals && state.totals.eta && state.totals.eta > t0 ? state.totals.eta : new Date(+t0 + 3600e3);
  const out = [...hits.values()].map(h => { const lo = h.a.lower.ft ?? 0, up = h.a.upper.ft ?? 99999; return { ...h, vert: alt > 0 ? (alt >= lo && alt <= up) : null, act: aspStatusDuring(h.a, t0, t1) }; });
  const rank = { P: 0, R: 1, D: 2, TRA: 3 }; out.sort((x, y) => rank[x.a.type] - rank[y.a.type]); return out;
}
function adizRouteCross() {   // legs that cross the TADIZ boundary
  const t = ASP.d && ASP.d.tadiz; if (!t || state.route.length < 2) return []; const legs = [];
  for (let i = 0; i < state.route.length - 1; i++) { const a = state.route[i], b = state.route[i + 1], n = Math.max(1, Math.ceil(distNM(a.lat, a.lon, b.lat, b.lon) / .5)); let prev = null;
    for (let k = 0; k <= n; k++) { const f = k / n, inside = inRing(a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f, t.ring); if (prev != null && inside !== prev) { legs.push({ leg: i + 1, dir: inside ? "เข้า" : "ออก" }); break; } prev = inside; } }
  return legs;
}

// Helipads + tall obstacles for all of Thailand come from data/osm-th.json (built weekly by the
// "Update OSM" GitHub Action) — fast, reliable and available offline. Only power lines (large
// geometry, shown when zoomed in) are still queried live from Overpass.
const OSMD = { heli: null, obst: null, base: null, p: null };
function loadOsmData() {
  if (OSMD.heli) return Promise.resolve(OSMD);
  return OSMD.p ??= fetch("./data/osm-th.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    const T = d.types || ["mast", "tower", "communications_tower", "chimney", "flare", "wind"];
    OSMD.heli = d.heli.map(h => ({ lat: h[0], lon: h[1], name: (h[2] || "HELIPAD").slice(0, 24), tags: { aeroway: h[3] ? "heliport" : "helipad", operator: h[4], eleFt: h[5], surface: h[6] } }));
    OSMD.obst = d.obst.map(o => { const ty = T[o[3]] || "tower", t = ty === "wind" ? { "generator:source": "wind" } : { man_made: ty }; return { lat: o[0], lon: o[1], hft: o[2], type: obstType(t), name: o[4] || "" }; });
    OSMD.base = d.osmBase || d.fetched; return OSMD;
  }).catch(e => { OSMD.p = null; throw e; });
}
let osmTimer = null, osmCtl = null, osmLast = { key: "", bounds: null };
function scheduleOsm(ms = 900) { clearTimeout(osmTimer); osmTimer = setTimeout(loadOsm, ms); }
async function loadOsm() {
  const want = { heli: map.hasLayer(L_osmHeli), power: map.hasLayer(L_osmPower), obst: map.hasLayer(L_osmObst) }, z = map.getZoom();
  if (!want.heli && !want.power && !want.obst) { setSrc("OSM", null); return; }
  const ok = { heli: want.heli && z >= 7, power: want.power && z >= 11, obst: want.obst && z >= 9 };
  if (!ok.heli) L_osmHeli.clearLayers(); if (!ok.power) L_osmPower.clearLayers(); if (!ok.obst) L_osmObst.clearLayers();
  if (!ok.heli && !ok.power && !ok.obst) { osmLast = { key: "", bounds: null }; setSrc("OSM", `ซูมเข้า (≥${want.heli ? 7 : want.obst ? 9 : 11})`, null); return; }
  const key = `${+ok.heli}${+ok.power}${+ok.obst}${z >= 12 ? 2 : z >= 10 ? 1 : 0}`, view = map.getBounds();
  if (osmLast.key === key && osmLast.bounds && osmLast.bounds.contains(view)) return;
  const b = view.pad(.25), inB = p => b.contains([p.lat, p.lon]), msg = [];
  // 1) helipads + obstacles: static nationwide file
  if (ok.heli || ok.obst) {
    try {
      await loadOsmData();
      if (ok.heli) { L_osmHeli.clearLayers(); let nh = 0;
        OSMD.heli.filter(inB).forEach(h => { const idx = window._osmPts.push({ lat: h.lat, lon: h.lon, name: h.name }) - 1;
          L.marker([h.lat, h.lon], { icon: heliIcon(z >= 12 ? 22 : z >= 10 ? 18 : 15), zIndexOffset: 200 }).bindPopup(heliPopup(h.name, h.tags, h.lat, h.lon, idx)).bindTooltip(esc(h.name), { direction: "top", offset: [0, -10] }).addTo(L_osmHeli); nh++; });
        msg.push(`H ${nh}`); }
      if (ok.obst) { L_osmObst.clearLayers(); let no = 0;
        OSMD.obst.filter(inB).forEach(o => { const h = o.hft, col = h == null ? "#facc15" : h >= 300 ? "#ef4444" : h >= 150 ? "#fb923c" : "#facc15";
          L.circleMarker([o.lat, o.lon], { renderer: osmCanvas, radius: h && h >= 300 ? 6 : 4.5, color: "#0b0f19", weight: 1.2, fillColor: col, fillOpacity: .95 }).bindTooltip(`${o.type}${h ? ` • ${fmt(h)} ft AGL` : " • ไม่ระบุความสูง"}${o.name ? " — " + esc(o.name) : ""}`, { sticky: true }).addTo(L_osmObst); no++; });
        msg.push(`เสา ${no}`); }
    } catch (e) { msg.push("ไฟล์ OSM โหลดไม่ได้"); }
  }
  osmLast = { key, bounds: b };
  setSrc("OSM", msg.join(" • ") + (ok.power ? " • สายไฟ…" : ""), msg.length && !msg.some(m => m.includes("ไม่ได้")));
  if (!ok.power) return;
  // 2) power lines: live Overpass for the visible area only
  if (osmCtl) osmCtl.abort(); osmCtl = new AbortController();
  const bb = `${b.getSouth().toFixed(4)},${b.getWest().toFixed(4)},${b.getNorth().toFixed(4)},${b.getEast().toFixed(4)}`;
  try {
    const d = await overpass(`[out:json][timeout:25];way["power"="line"](${bb});out body geom qt 4000;`, osmCtl.signal);
    L_osmPower.clearLayers(); let np = 0;
    (d.elements || []).forEach(el => { const t = el.tags || {}; if (!el.geometry) return; const v = t.voltage ? Math.round(parseInt(t.voltage) / 1000) + " kV" : "";
      L.polyline(el.geometry.filter(Boolean).map(p => [p.lat, p.lon]), { renderer: osmCanvas, color: "#f43f5e", weight: 2.2, opacity: .9, dashArray: "7 4" }).bindTooltip(`สายไฟแรงสูง ${v}${t.name ? " — " + esc(t.name) : ""}`, { sticky: true }).addTo(L_osmPower); np++; });
    setSrc("OSM", [...msg, `สายไฟ ${np}`].join(" • "), true);
  } catch (e) { if (e.name !== "AbortError") { osmLast.key = ""; setSrc("OSM", [...msg, "สายไฟ: Overpass ไม่ตอบ"].join(" • "), false); } }
}

// route obstacle scan (Briefing)
const routeKey = () => state.route.map(w => w.lat.toFixed(4) + "," + w.lon.toFixed(4)).join(";");
function nearestLeg(p) {
  const r = state.route; let best = { leg: 0, off: Infinity, along: 0 }, acc = 0;
  for (let i = 0; i < r.length - 1; i++) { const a = [r[i].lat, r[i].lon], b = [r[i + 1].lat, r[i + 1].lon], off = segDistNM(p, a, b), L1 = distNM(a[0], a[1], b[0], b[1]);
    if (off < best.off) { const dA = distNM(a[0], a[1], p[0], p[1]); best = { leg: i, off, along: acc + Math.min(L1, Math.sqrt(Math.max(0, dA * dA - off * off))) }; } acc += L1; }
  return best;
}
async function scanRouteObstacles() {
  const r = state.route; if (r.length < 2) return toast("ต้องมีเส้นทางอย่างน้อย 2 จุด");
  if (state.totals.dist > 400) return toast("เส้นทางยาวเกิน 400 NM — สแกนทีละช่วง");
  const ls = r.map(w => `${w.lat.toFixed(5)},${w.lon.toFixed(5)}`).join(","), btn = $("btn-scan-obst"), out = $("scan-out");
  btn.disabled = true; out.innerHTML = `<span class="text-orange-300">กำลังสแกน OpenStreetMap ตามเส้นทาง ${state.totals.dist.toFixed(0)} NM…</span>`;
  const power = [], obst = [], heli = []; let powerErr = false;
  try {
    await loadOsmData();
    OSMD.obst.forEach(o => { const nl = nearestLeg([o.lat, o.lon]); if (nl.off <= .54) obst.push({ ...o, name: o.name || o.type, ...nl }); });   // ≤1 km
    OSMD.heli.forEach(h => { const nl = nearestLeg([h.lat, h.lon]); if (nl.off <= 1.08) heli.push({ ...h, ...nl }); });                    // ≤2 km
  } catch (e) { out.innerHTML = `<span class="text-rose-300">โหลดไฟล์ข้อมูล OSM ไม่ได้ — ตรวจการเชื่อมต่อแล้วลองใหม่</span>`; btn.disabled = false; return; }
  try {
    const d = await overpass(`[out:json][timeout:90];way["power"="line"](around:150,${ls});out body geom qt;`);
    L_scan.clearLayers();
    (d.elements || []).forEach(el => {
      const t = el.tags || {};
      if (t.power === "line" && el.geometry) {
        const g = el.geometry.filter(Boolean); let bp = null, bo = Infinity;
        g.forEach(pt => { const nl = nearestLeg([pt.lat, pt.lon]); if (nl.off < bo) { bo = nl.off; bp = { lat: pt.lat, lon: pt.lon, ...nl }; } });
        if (!bp) return; const kv = t.voltage ? Math.round(parseInt(t.voltage) / 1000) : null;
        if (power.some(p => distNM(p.lat, p.lon, bp.lat, bp.lon) < .3 && p.kv === kv)) return;
        power.push({ ...bp, kv, name: t.name || t.ref || "" });
      }
    });
  } catch (e) { powerErr = true; L_scan.clearLayers(); }
  {
    power.sort((a, b) => a.along - b.along); obst.sort((a, b) => (b.hft || 0) - (a.hft || 0)); heli.sort((a, b) => a.off - b.off);
    const tall = obst.filter(o => o.hft && o.hft >= 300);
    state.scan = { key: routeKey(), power, obst, tall, heli, powerErr };
    // draw
    power.forEach(p => L.marker([p.lat, p.lon], { zIndexOffset: 400, icon: L.divIcon({ className: "", html: `<div style="display:inline-flex;align-items:center;gap:2px;transform:translate(-9px,-9px)"><span style="width:18px;height:18px;border-radius:5px;background:#881337;border:1.5px solid #fb7185;color:#fff;font:800 11px sans-serif;display:flex;align-items:center;justify-content:center">⚡</span>${p.kv ? `<span class="lbl-tag" style="color:#fecdd3">${p.kv}kV</span>` : ""}</div>`, iconSize: [18, 18], iconAnchor: [0, 0] }) }).bindTooltip(`สายไฟแรงสูงตัดผ่าน ขา ${p.leg + 1} @ ${p.along.toFixed(1)} NM${p.kv ? ` • ${p.kv} kV` : ""}`).addTo(L_scan));
    obst.forEach(o => L.marker([o.lat, o.lon], { zIndexOffset: 380, icon: L.divIcon({ className: "", html: `<div style="display:inline-flex;align-items:center;gap:2px;transform:translate(-7px,-12px)"><div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:13px solid ${o.hft >= 300 ? "#ef4444" : o.hft >= 150 ? "#fb923c" : "#facc15"};filter:drop-shadow(0 0 1.5px #000)"></div>${o.hft ? `<span class="lbl-tag" style="color:#fed7aa">${fmt(o.hft)}</span>` : ""}</div>`, iconSize: [14, 14], iconAnchor: [0, 0] }) }).bindTooltip(`${esc(o.type)}${o.hft ? ` ${fmt(o.hft)} ft AGL` : ""} • ห่างเส้นทาง ${(o.off * 1852).toFixed(0)} m`).addTo(L_scan));
    heli.forEach(h => { const idx = window._osmPts.push({ lat: h.lat, lon: h.lon, name: h.name }) - 1; L.marker([h.lat, h.lon], { icon: heliIcon(20), zIndexOffset: 390 }).bindPopup(heliPopup(h.name, h.tags, h.lat, h.lon, idx)).addTo(L_scan); });
    const row = (l, r2, cls = "") => `<div class="flex justify-between gap-2 py-1 border-b border-[#1c2638] last:border-0 ${cls}"><span class="truncate">${l}</span><span class="mono shrink-0">${r2}</span></div>`;
    out.innerHTML = `<div class="grid grid-cols-3 gap-1.5"><div class="stat"><span>สายไฟตัดผ่าน</span><b class="${powerErr ? "!text-amber-300" : power.length ? "!text-rose-300" : "!text-emerald-300"}">${powerErr ? "?" : power.length}</b></div><div class="stat"><span>เสา/หอสูง ≤1 km</span><b class="${tall.length ? "!text-orange-300" : ""}">${obst.length}</b></div><div class="stat"><span>Helipad ≤2 km</span><b class="!text-fuchsia-300">${heli.length}</b></div></div>
      ${power.length ? `<div class="mt-2 text-[12px]"><div class="text-rose-300 font-medium mb-0.5">⚡ สายไฟแรงสูงตัดผ่านเส้นทาง</div>${power.slice(0, 20).map(p => row(`ขา ${p.leg + 1} ${esc(p.name)}`, `${p.along.toFixed(1)} NM${p.kv ? ` • ${p.kv} kV` : ""}`)).join("")}${power.length > 20 ? `<div class="text-slate-500">+${power.length - 20} รายการ</div>` : ""}</div>` : ""}
      ${obst.length ? `<div class="mt-2 text-[12px]"><div class="text-orange-300 font-medium mb-0.5">▲ สิ่งกีดขวางสูง (เรียงตามความสูง)</div>${obst.slice(0, 15).map(o => row(`${esc(o.type)}${o.name && o.name !== o.type ? " " + esc(o.name) : ""} <span class="text-slate-500">ขา ${o.leg + 1}</span>`, `${o.hft ? fmt(o.hft) + " ft" : "n/a"} • ${(o.off * 1852).toFixed(0)} m`, o.hft >= 300 ? "text-rose-300" : "")).join("")}</div>` : ""}
      ${heli.length ? `<div class="mt-2 text-[12px]"><div class="text-fuchsia-300 font-medium mb-0.5">H จุดลงจอดใกล้เส้นทาง (สำหรับฉุกเฉิน/วางแผน)</div>${heli.slice(0, 10).map(h => row(esc(h.name), `ขา ${h.leg + 1} • ${h.off.toFixed(1)} NM`)).join("")}</div>` : ""}
      <p class="text-[11px] text-slate-500 mt-2">OpenStreetMap ไม่ครบทุกรายการ และความสูงส่วนใหญ่ไม่ได้ระบุ — ใช้ร่วมกับ AIP ENR 5.4 (Air navigation obstacles) และการสำรวจด้วยสายตาเสมอ</p>`;
    renderBrief();
    if (powerErr) out.insertAdjacentHTML("afterbegin", `<div class="text-[12px] text-amber-300 mb-1.5">⚠ ตรวจสายไฟแรงสูงไม่ได้ (Overpass ไม่ตอบสนอง) — เสา/Helipad มาจากไฟล์ OSM ในแอพ • กดสแกนใหม่ภายหลังเพื่อตรวจสายไฟ</div>`);
    toast(`สแกนเสร็จ: สายไฟ ${powerErr ? "ตรวจไม่ได้" : power.length} • เสา ${obst.length} • Helipad ${heli.length}`);
  }
  btn.disabled = false;
}
$("btn-scan-obst").onclick = scanRouteObstacles;


// =========================================================================
// 16. UI SHELL: TABS, BOTTOM SHEET, CLOCKS & BOOT
// =========================================================================
let sheetState = "half";
const sheetPx = s => s === "peek" ? 178 : s === "half" ? Math.round(window.innerHeight * .5) : window.innerHeight - 70;
function setSheet(s) {
  sheetState = s; document.documentElement.style.setProperty("--sheet-h", isLg() ? "0px" : sheetPx(s) + "px");
  $("side-drawer").dataset.state = s; setTimeout(() => { map.invalidateSize(); drawProfile(); }, 320);
}
(() => {
  // Drag from the handle or the flight-summary strip; tap the handle to step peek → half → full → peek.
  // Release picks the nearest stop, or the next stop in the swipe direction for a quick flick.
  const h = $("sheet-handle"), sum = $("sheet-sum"), dr = $("side-drawer"), ORDER = ["peek", "half", "full"];
  let y0 = null, h0 = 0, moved = false, src = null, trail = [], t0 = 0, lastY = 0;
  const start = (e, el) => { if (isLg() || (el === sum && e.target.closest("button,a,input,select"))) return; y0 = e.clientY; h0 = dr.getBoundingClientRect().height; moved = false; src = el; trail = [[e.clientY, e.timeStamp]]; t0 = performance.now(); lastY = e.clientY; try { el.setPointerCapture(e.pointerId); } catch (_) {} };
  const move = e => {
    if (y0 == null) return; const dy = e.clientY - y0;
    if (!moved && Math.abs(dy) < 6) return;
    if (!moved) { moved = true; dr.classList.add("dragging"); }
    trail.push([e.clientY, e.timeStamp]); if (trail.length > 6) trail.shift(); lastY = e.clientY;
    document.documentElement.style.setProperty("--sheet-h", Math.max(110, Math.min(window.innerHeight - 56, h0 - dy)) + "px");
  };
  const end = () => {
    if (y0 == null) return; const el = src, total = lastY - y0, dur = performance.now() - t0; y0 = null; src = null; dr.classList.remove("dragging");
    if (!moved) { if (el === h) setSheet(sheetState === "peek" ? "half" : sheetState === "half" ? "full" : "peek"); else if (sheetState === "peek") setSheet("half"); return; }
    const [a, b] = [trail[0], trail[trail.length - 1]], v = b && a && b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : 0;   // px/ms, + = downward
    const cur = dr.getBoundingClientRect().height;
    let best = ORDER.reduce((x, y) => Math.abs(sheetPx(y) - cur) < Math.abs(sheetPx(x) - cur) ? y : x);
    const flick = Math.abs(v) > .45 ? v : (Math.abs(total) > 40 && dur < 300 ? total : 0);
    if (flick) { const v = flick; const above = ORDER.filter(k => sheetPx(k) > cur + 4), below = ORDER.filter(k => sheetPx(k) < cur - 4); best = v < 0 ? (above[0] || "full") : (below[below.length - 1] || "peek"); }
    setSheet(best);
  };
  [h, sum].forEach(el => { el.addEventListener("pointerdown", e => start(e, el)); el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); });
  h.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSheet(sheetState === "peek" ? "half" : sheetState === "half" ? "full" : "peek"); } });
})();
function switchTab(t) {
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("hidden", p.id !== `tab-${t}`));
  $("panel-scroll").scrollTop = 0;
  if (t === "plan") drawProfile(); try { localStorage.setItem("thv2_tab", t); } catch (_) {}
}
document.querySelectorAll(".tab-btn").forEach(b => b.onclick = () => { switchTab(b.dataset.tab); if (!isLg() && sheetState === "peek") setSheet("half"); });
$("sum-go").onclick = () => { switchTab("brief"); if (!isLg() && sheetState === "peek") setSheet("half"); };
$("btn-toggle-drawer").onclick = () => {
  if (isLg()) { document.body.classList.toggle("panel-collapsed"); setTimeout(() => map.invalidateSize(), 320); }
  else setSheet(sheetState === "peek" ? "half" : "peek");
};
window.addEventListener("resize", () => setSheet(sheetState));
const TAB_ORDER = ["plan", "fuel", "brief", "sar", "airports", "notams", "weather", "tools"];
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && MS.on) return clearMeasure();
  if (e.key === "Escape") { if (!$("tmd-sheet").classList.contains("hidden")) return closeTmd(); if (!$("adm-sheet").classList.contains("hidden")) return closeAdmin(); if (!$("pos-sheet").classList.contains("hidden")) return closePosSheet(); if (!$("wp-dlg").classList.contains("hidden")) return closeWpDlg(); if (!$("dto-sheet").classList.contains("hidden")) return closeDtoSheet(); if (!$("app-modal").classList.contains("hidden")) return closeAppModal(); $("btn-layers-close").click(); setAddMode(false); if (state.sarPick) { state.sarPick = false; map.getContainer().style.cursor = ""; } return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.target.matches("input,textarea,select")) { e.preventDefault(); routeUndo(e.shiftKey); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y" && !e.target.matches("input,textarea,select")) { e.preventDefault(); routeUndo(true); return; }
  if (e.target.matches("input,textarea,select") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!$("app-modal").classList.contains("hidden")) return;
  const k = e.key.toLowerCase();
  if (e.key === "/") { e.preventDefault(); switchTab("plan"); if (!isLg()) setSheet("half"); $("wp-search").focus(); }
  else if (k === "l") $("btn-layers").click();
  else if (k === "f") state.fly.on ? closeFly() : openFly();
  else if (k === "a") setAddMode(!state.addWpMode);
  else if (k === "m") MS.on ? clearMeasure() : measureFromCenter();
  else if (k === "d") openDtoSheet();
  else if (k === "n") openDtoSheet("nrst");
  else if (k === "p") openPosSheet();
  else if (/^[1-8]$/.test(e.key) ) { switchTab(TAB_ORDER[+e.key - 1]); if (!isLg() && sheetState === "peek") setSheet("half"); }
});
function clocks() { const n = new Date(); $("clock-ict").textContent = n.toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour12: false }) + " ICT"; $("clock-utc").textContent = utc(n); }

// =========================================================================
// 17. PWA SHELL — install, updates, offline status, offline maps, backup/GPX
// =========================================================================
const APP_VERSION = "4.85";   // set by the build from data/changelog.json
const UA = navigator.userAgent;
const isIOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(UA);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || window.matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true;
let installEvt = null;

function renderInstall() {
  const st = $("install-state"), help = $("install-help"), can = !!installEvt;
  $("btn-install-pwa").classList.toggle("hidden", !can || isStandalone());
  $("btn-install-2").classList.toggle("hidden", !can || isStandalone());
  $("app-dot").classList.toggle("hidden", !can || isStandalone());
  if (isStandalone()) { st.className = "pill pill-go"; st.textContent = "ติดตั้งแล้ว"; help.innerHTML = `<p>แอปทำงานแบบเต็มจอและใช้งานออฟไลน์ได้ ข้อมูลอากาศ/จราจรจะอัปเดตเมื่อมีอินเทอร์เน็ต</p>`; return; }
  st.className = "pill pill-warn"; st.textContent = "ยังไม่ติดตั้ง";
  const step = (n, t) => `<div class="flex gap-2.5 items-start"><span class="w-5 h-5 rounded-full bg-amber-400 text-[#1a1205] text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">${n}</span><span>${t}</span></div>`;
  if (isIOS) help.innerHTML = `<p class="text-slate-400">iPhone / iPad (เปิดด้วย <b class="text-white">Safari</b>):</p>${step(1, `แตะปุ่ม <b class="text-white">แชร์</b> <i data-lucide="share" class="inline w-4 h-4 -mt-1 text-sky-300"></i> ที่แถบเครื่องมือ Safari`)}${step(2, `เลือก <b class="text-white">"เพิ่มไปยังหน้าจอโฮม"</b> (Add to Home Screen)`)}${step(3, `แตะ <b class="text-white">เพิ่ม</b> — ไอคอน HELI-VFR จะอยู่บนหน้าจอโฮม เปิดแบบเต็มจอ`)}`;
  else if (can) help.innerHTML = `<p>กดปุ่มด้านบนเพื่อติดตั้ง — แอปจะมีไอคอนบนหน้าจอ เปิดแบบเต็มจอ และใช้งานออฟไลน์ได้</p>`;
  else if (isAndroid) help.innerHTML = `<p class="text-slate-400">Android (Chrome / Edge / Samsung Internet):</p>${step(1, `แตะเมนู <b class="text-white">⋮</b> มุมขวาบน`)}${step(2, `เลือก <b class="text-white">"ติดตั้งแอป"</b> หรือ <b class="text-white">"เพิ่มลงในหน้าจอหลัก"</b>`)}`;
  else help.innerHTML = `<p class="text-slate-400">คอมพิวเตอร์ (Chrome / Edge): คลิกไอคอน <b class="text-white">ติดตั้ง</b> <i data-lucide="monitor-down" class="inline w-4 h-4 -mt-1 text-sky-300"></i> ที่ช่อง URL หรือเมนู ⋮ → "ติดตั้ง THAI HELI-VFR EFB" • บน iPad/iPhone ใช้ Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม</p>`;
  lucide.createIcons();
}
async function doInstall() {
  if (!installEvt) { openAppModal(); return; }
  installEvt.prompt(); const r = await installEvt.userChoice; installEvt = null; renderInstall();
  if (r && r.outcome === "accepted") toast("กำลังติดตั้ง THAI HELI-VFR EFB");
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; renderInstall(); });
window.addEventListener("appinstalled", () => { installEvt = null; renderInstall(); toast("ติดตั้งแอปเรียบร้อย ✓"); });
$("btn-install-pwa").onclick = doInstall; $("btn-install-2").onclick = doInstall;

// ---- modal ----
function openAppModal() { renderInstall(); renderOffline(); $("app-modal").classList.remove("hidden"); lucide.createIcons(); }
function closeAppModal() { $("app-modal").classList.add("hidden"); offlineAbort && offlineAbort.abort(); }
$("btn-app").onclick = openAppModal;
$("app-modal").addEventListener("click", e => { if (e.target.closest("[data-close]")) closeAppModal(); });
$("btn-shortcuts").onclick = () => $("shortcuts-list").classList.toggle("hidden");
$("app-version").textContent = APP_VERSION;
$("app-build").textContent = document.documentElement.dataset.build || "dev";
// version history: the newest entries first, the rest on request
$("btn-changelog").onclick = async () => {
  const box = $("changelog-list"); if (!box.classList.toggle("hidden") && !box.childElementCount) {
    box.innerHTML = '<p class="text-slate-400">กำลังโหลด…</p>';
    try {
      const r = await fetch("./data/changelog.json"); if (!r.ok) throw new Error(r.status);
      const L = await r.json(), row = e => `<div><b class="mono text-amber-300">v${esc(e.v)}</b> <span class="mono text-slate-400">${esc(e.date.split("-").reverse().join("/"))}</span>${e.v === APP_VERSION ? ' <span class="text-emerald-300">• ใช้อยู่</span>' : ""}${e.items.map(t => `<div class="pl-3">– ${esc(t)}</div>`).join("")}</div>`;
      box.innerHTML = L.slice(0, 5).map(row).join("") + (L.length > 5 ? `<button type="button" class="btn btn-sm w-full">ดูเวอร์ชันก่อนหน้าอีก ${L.length - 5} รายการ</button>` : "");
      const b = box.querySelector("button"); if (b) b.onclick = () => { box.innerHTML = L.map(row).join(""); };
    } catch (_) { box.innerHTML = ""; box.classList.add("hidden"); toast("โหลดประวัติเวอร์ชันไม่ได้ — ลองใหม่เมื่อมีอินเทอร์เน็ต"); }
  }
};

// ---- online / offline ----
function renderNet() { $("net-pill").style.display = navigator.onLine ? "none" : ""; }
window.addEventListener("online", () => { renderNet(); toast("กลับมาออนไลน์ — กำลังอัปเดตข้อมูล"); baseForNet(true); loadMetar(); loadWeather(); loadRadar(); });
window.addEventListener("offline", () => { renderNet(); toast("ออฟไลน์ — ใช้แผนที่และข้อมูลที่บันทึกไว้"); baseForNet(true); });

// ---- service worker + update flow ----
let swReg = null, reloading = false;
function showUpdate(w) { $("update-banner").classList.remove("hidden"); $("btn-update-now").onclick = () => { $("update-banner").classList.add("hidden"); w.postMessage({ type: "SKIP_WAITING" }); }; }
$("btn-update-later").onclick = () => $("update-banner").classList.add("hidden");
if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !/claude|anthropic|usercontent/.test(location.hostname)) {
  navigator.serviceWorker.register("./sw.js").then(reg => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => { const w = reg.installing; w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(w); }); });
    setInterval(() => reg.update().catch(() => {}), 60 * 60e3);
  }).catch(() => {});
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading || !hadController) return; reloading = true;
    if (airborne()) { $("update-banner").classList.remove("hidden"); $("btn-update-now").onclick = () => location.reload(); }
    else location.reload();
  });
}
$("btn-check-update").onclick = async () => {
  if (!swReg) return toast("เปิดผ่าน https เพื่อใช้การอัปเดตอัตโนมัติ");
  toast("กำลังตรวจหาอัปเดต..."); try { await swReg.update(); } catch (_) {}
  setTimeout(() => { if (!swReg.waiting && !swReg.installing) toast("ใช้เวอร์ชันล่าสุดอยู่แล้ว ✓"); }, 1500);
};
if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => { if (!p && isStandalone()) navigator.storage.persist().catch(() => {}); }).catch(() => {});

// ---- offline map download along route ----
let offlineAbort = null;
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = toRad(lat); return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
function tileUrl(layer, x, y, z) {
  const o = layer.options, sd = o.subdomains || "abc", s = typeof sd === "string" ? sd[Math.abs(x + y) % sd.length] : sd[Math.abs(x + y) % sd.length];
  return L.Util.template(layer._url, { s, x, y, z, r: L.Browser.retina ? "@2x" : "" });
}
// corridor along the route up to maxZ, plus (pad = "radiusNM:zoom") close-up tiles up to that zoom around every route
// point (landing sites / helipads), so the map can be zoomed right in where it matters without storing the whole corridor
function offlinePts() { return state.route.length ? state.route : [{ lat: map.getCenter().lat, lon: map.getCenter().lng }]; }
function offlineTiles(key, bufNM, maxZ, pad) {
  const layers = baseLayers(key), set = new Set(), out = [], pts = offlinePts();
  const [padR, padZ] = String(pad || "0").split(":").map(Number);
  const box = (layer, z, la, lo, r) => {
    const dLa = r / 60, dLo = r / (60 * Math.cos(toRad(la)));
    const x0 = lon2x(lo - dLo, z), x1 = lon2x(lo + dLo, z), y0 = lat2y(la + dLa, z), y1 = lat2y(la - dLa, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const u = tileUrl(layer, x, y, z); if (!set.has(u)) { set.add(u); out.push(u); } }
  };
  for (const layer of layers) {
    const top = Math.min(layer.options.maxNativeZoom || 99, layer.options.maxZoom || 18), mz = Math.min(maxZ, top);
    for (let z = 6; z <= mz; z++) {
      for (let i = 0; i < Math.max(1, pts.length - 1); i++) {
        const a = pts[i], b = pts[i + 1] || pts[i], d = distNM(a.lat, a.lon, b.lat, b.lon), steps = Math.max(1, Math.ceil(d / Math.max(1, bufNM)));
        for (let k = 0; k <= steps; k++) box(layer, z, a.lat + (b.lat - a.lat) * k / steps, a.lon + (b.lon - a.lon) * k / steps, bufNM);
      }
    }
    if (padR > 0) for (let z = mz + 1; z <= Math.min(padZ, top); z++) for (const p of pts) box(layer, z, p.lat, p.lon, padR);
  }
  return out;
}
const MAX_DL = 6000;
function estimateOffline() {
  const key = $("off-base").value; if (!key) return [];
  const list = offlineTiles(key, +$("off-buf").value, +$("off-zoom").value, $("off-pad").value);
  $("off-est").innerHTML = `${state.route.length >= 2 ? `เส้นทาง ${esc(state.route[0].id)} → ${esc(state.route[state.route.length - 1].id)}` : "บริเวณกลางแผนที่ (ยังไม่มีเส้นทาง)"}${$("off-pad").value !== "0" ? ` + ละเอียด ${offlinePts().length} จุด` : ""} • <b class="${list.length > MAX_DL ? "text-rose-300" : "text-white"}">${fmt(list.length)}</b> ไทล์ ≈ ${Math.max(1, Math.round(list.length * 14 / 1024))} MB${list.length > MAX_DL ? ` — เกิน ${fmt(MAX_DL)} ลดซูม/ความกว้าง` : ""}`;
  $("btn-off-dl").disabled = !list.length || list.length > MAX_DL;
  if ("caches" in window && list.length && list.length <= MAX_DL) { const tok = estimateOffline.tok = {}; dlStatus(list, "route").then(n => { if (tok !== estimateOffline.tok || offlineAbort) return;
    $("off-est").insertAdjacentHTML("beforeend", n === list.length ? ` • <b class="text-emerald-300">✓ โหลดครบแล้ว</b>` : n ? ` • <b class="text-amber-300">โหลดแล้ว ${Math.floor(n / list.length * 100)}%</b>` : ` • ยังไม่ได้โหลด`); }); }
  return list;
}
async function renderOffline() {
  const sel = $("off-base");
  if (!sel.options.length) sel.innerHTML = Object.entries(BASEMAPS).filter(([k]) => OFFLINE_OK[k]).map(([k, b]) => `<option value="${k}">${b.n}</option>`).join("");
  if (!renderOffline.picked) { sel.value = OFFLINE_OK[S.basemap] ? S.basemap : "esrihs"; renderOffline.picked = true; }
  estimateOffline(); estimateTh(); estimateArea();
  try {
    if ("caches" in window) { let n = (await (await caches.open("thv-tiles-v1")).keys()).length; for (const s of Object.values(await dlKeys())) n += s.size; const o = await (await caches.open("thv-tiles-opaque-v1")).keys(); $("tiles-count").textContent = `${fmt(n + o.length)} ไทล์ในเครื่อง`; }
    if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); $("storage-use").textContent = `${(e.usage / 1048576).toFixed(1)} MB / ${(e.quota / 1073741824).toFixed(1)} GB`; }
  } catch (_) {}
}
["off-base", "off-buf", "off-zoom", "off-pad"].forEach(id => $(id).addEventListener("change", estimateOffline));
// download a tile list into the never-trimmed offline cache (skips tiles already there, so pressing again resumes)
// one cache per download kind, so each can be deleted on its own. "thv-tiles-dl-v1" holds downloads made before the
// split (route, country and area mixed): deleting the country / route download also removes its tiles from there.
const DLC = { route: "thv-tiles-route-v1", th: "thv-tiles-th-v1", area: "thv-tiles-area-v1", old: "thv-tiles-dl-v1" };
async function dlTiles(list, doneMsg, kind = "route") {
  if (!("caches" in window)) return toast("เบราว์เซอร์นี้ไม่รองรับการเก็บแผนที่ออฟไลน์");
  if (!navigator.onLine) return toast("ต้องเชื่อมต่ออินเทอร์เน็ตเพื่อดาวน์โหลด");
  if (offlineAbort) return toast("กำลังดาวน์โหลดอยู่");
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const cache = await caches.open(DLC[kind]), bar = $("off-prog").firstElementChild;   // each kind keeps its own full copy, so deleting one never leaves holes in another
  offlineAbort = new AbortController(); const sig = offlineAbort.signal;
  let lock = null; try { lock = await navigator.wakeLock?.request("screen"); } catch (_) {}   // keep the screen on: a sleeping phone stops the download
  $("off-prog").classList.remove("hidden"); $("btn-off-stop").classList.remove("hidden"); $("btn-off-dl").disabled = $("btn-off-th").disabled = $("btn-off-area").disabled = true;
  let done = 0, fail = 0, got = 0, bytes = 0, i = 0;
  const show = () => { bar.style.width = (done / list.length * 100).toFixed(1) + "%"; $("off-est").textContent = `ดาวน์โหลด ${fmt(done)} / ${fmt(list.length)}${got ? ` • ใหม่ ${(bytes / 1048576).toFixed(0)} MB` : ""}${fail ? ` • ล้มเหลว ${fmt(fail)}` : ""}`; };
  const worker = async () => {
    while (i < list.length && !sig.aborted) {
      const u = list[i++];
      try { if (!(await cache.match(u))) { const r = await fetch(u, { mode: "cors", signal: sig }); if (r.ok) { const b = await r.blob(); bytes += b.size; got++; await cache.put(u, new Response(b, { headers: { "Content-Type": r.headers.get("Content-Type") || "image/jpeg" } })); } else fail++; } } catch (_) { if (!sig.aborted) fail++; }
      done++; if (done % 20 === 0 || done === list.length) show();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  try { lock && lock.release(); } catch (_) {}
  dlHaveP = null;
  $("btn-off-stop").classList.add("hidden"); $("btn-off-dl").disabled = $("btn-off-th").disabled = $("btn-off-area").disabled = false;
  toast(sig.aborted ? "หยุดดาวน์โหลดแล้ว — กดดาวน์โหลดอีกครั้งเพื่อทำต่อจากเดิม" : fail ? `ดาวน์โหลดเสร็จ (ล้มเหลว ${fmt(fail)} ไทล์ — กดอีกครั้งเพื่อลองใหม่)` : doneMsg);
  offlineAbort = null; setTimeout(() => $("off-prog").classList.add("hidden"), 1500); renderOffline();
}
$("btn-off-dl").onclick = () => { const list = estimateOffline(); if (list.length && list.length <= MAX_DL) dlTiles(list, "ดาวน์โหลดแผนที่ออฟไลน์เสร็จ ✓"); };

// ---- all of Thailand: every tile within 10 NM of the mainland outline or of a helipad / aerodrome (islands), up to
// zoom 12 or 13, optionally close-ups (zoom 17, 0.3 NM) around every aerodrome and helipad. Esri basemaps only:
// OpenTopoMap / OSM tile policies forbid bulk downloads. The hillshade of "ดาวเทียม+เงาภูเขา" is taken to zoom 11 only
// (it is smooth; FbTile scales it up offline).
const TH_OK = { esri: 1, esrihs: 1, topo: 1, relief: 1, dark: 1 };
const TH = { ring: null, cache: {} };
const x2lon = (x, z) => x / 2 ** z * 360 - 180, y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
async function thSites() {
  let heli = []; try { heli = (await loadOsmData()).heli; } catch (_) {}
  return [...AIRPORTS.map(a => ({ lat: a.lat, lon: a.lon })), ...heli.map(h => ({ lat: h.lat, lon: h.lon }))].filter(p => isFinite(p.lat) && isFinite(p.lon));
}
// the country area test: is tile x/y/z part of "ทั้งประเทศไทย"? (also used to delete that download)
async function thGeo() {
  if (!TH.ring) TH.ring = (await (await fetch("./data/th-area.json")).json()).ring;
  const ring = TH.ring, sites = await thSites(), BUF = 10;
  const inPoly = (la, lo) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [yi, xi] = ring[i], [yj, xj] = ring[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };
  const near = (la, lo, r) => { const k = Math.cos(toRad(la)), px = lo * k;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const ax = ring[j][1] * k, ay = ring[j][0], dx = ring[i][1] * k - ax, dy = ring[i][0] - ay;
      let t = ((px - ax) * dx + (la - ay) * dy) / (dx * dx + dy * dy || 1); t = t < 0 ? 0 : t > 1 ? 1 : t; if (Math.hypot(px - ax - t * dx, la - ay - t * dy) * 60 < r) return true; }
    for (const p of sites) if (Math.hypot(p.lat - la, (p.lon - lo) * k) * 60 < r) return true; return false; };
  const want = (x, y, z) => { const la = y2lat(y + .5, z), lo = x2lon(x + .5, z), half = Math.hypot(x2lon(x + 1, z) - x2lon(x, z), y2lat(y, z) - y2lat(y + 1, z)) * 30; return inPoly(la, lo) || near(la, lo, BUF + half); };
  const nearSite = (x, y, z) => { const la = y2lat(y + .5, z), lo = x2lon(x + .5, z), half = Math.hypot(x2lon(x + 1, z) - x2lon(x, z), y2lat(y, z) - y2lat(y + 1, z)) * 30, k = Math.cos(toRad(la));
    for (const p of sites) if (Math.hypot(p.lat - la, (p.lon - lo) * k) * 60 < 0.3 + half) return true; return false; };
  return { want, nearSite, sites };
}
// long loops give the screen a turn every ~8 ms, so taps keep working meanwhile
const slicer = () => { let t = performance.now(); return { due: () => performance.now() - t > 8, rest: () => new Promise(r => setTimeout(r)).then(() => { t = performance.now(); }) }; };
async function thTiles(key, maxZ, pads) {
  const ck = `${key}|${maxZ}|${pads}`; if (TH.cache[ck]) return TH.cache[ck];
  const { want, sites } = await thGeo();  const layers = baseLayers(key), out = [], seen = new Set(), sl = slicer();
  const add = (layer, x, y, z) => { const u = tileUrl(layer, x, y, z); if (!seen.has(u)) { seen.add(u); out.push(u); } };
  let cur = []; for (let x = lon2x(96.5, 6); x <= lon2x(106.5, 6); x++) for (let y = lat2y(21.5, 6); y <= lat2y(4.5, 6); y++) cur.push([x, y]);
  const levels = [];
  for (let z = 6; z <= maxZ; z++) {
    const keep = [], up = z > 6 ? 2 : 1;
    for (const [px, py] of cur) { for (let i = 0; i < up; i++) for (let j = 0; j < up; j++) { const x = px * up + i, y = py * up + j; if (want(x, y, z)) keep.push([x, y]); } if (sl.due()) await sl.rest(); }
    cur = keep; levels.push([z, cur]);
  }
  for (const layer of layers) {
    const top = Math.min(layer.options.maxNativeZoom || 99, layer.options.maxZoom || 18), lim = layer.options.hillshade ? Math.min(top, maxZ >= 14 ? 13 : maxZ >= 13 ? 12 : 11) : top;
    for (const [z, ts] of levels) if (z <= lim) for (const [x, y] of ts) { add(layer, x, y, z); if (sl.due()) await sl.rest(); }
    if (pads && top >= 14) for (const p of sites) for (let z = maxZ + 1; z <= Math.min(17, top); z++) {
      const r = 0.3, dLa = r / 60, dLo = r / (60 * Math.cos(toRad(p.lat)));
      for (let x = lon2x(p.lon - dLo, z); x <= lon2x(p.lon + dLo, z); x++) for (let y = lat2y(p.lat + dLa, z); y <= lat2y(p.lat - dLa, z); y++) add(layer, x, y, z);
      if (sl.due()) await sl.rest();
    }
  }
  return (TH.cache[ck] = out);
}
// which tile URLs are already in the offline download cache (cached until the next download / clear)
// (a kind counts its own cache plus the pre-split mixed cache)
let dlHaveP = null;
const dlKeys = () => dlHaveP ??= Promise.all(Object.entries(DLC).map(([k, n]) => caches.open(n).then(c => c.keys()).then(r => [k, new Set(r.map(q => q.url))]))).then(Object.fromEntries).catch(() => ({}));
async function dlStatus(list, kind) { const k = await dlKeys(), a = k[kind] || new Set(), o = k.old || new Set(), sl = slicer(); let n = 0; for (const u of list) { if (a.has(u) || o.has(u)) n++; if (sl.due()) await sl.rest(); } return n; }
async function estimateTh() {
  const key = $("off-base").value, el = $("off-th-est"), btn = $("btn-off-th");
  if (!TH_OK[key]) { el.textContent = "ดาวน์โหลดทั้งประเทศได้เฉพาะแผนที่ Esri (ดาวเทียม / เงาภูเขา / Topo / เฉดความสูง / กลางคืน)"; btn.disabled = true; return null; }
  const z = +$("off-th-zoom").value, pads = $("off-th-pads").checked, tok = estimateTh.tok = {};
  el.textContent = "กำลังคำนวณ…"; btn.disabled = true;
  try {
    const list = await thTiles(key, z, pads); if (tok !== estimateTh.tok) return null;
    const n = "caches" in window ? await dlStatus(list, "th") : 0; if (tok !== estimateTh.tok) return null;
    const left = list.length - n, full = left === 0, lbl = $("off-th-lbl");
    el.innerHTML = `ทั้งประเทศ <b class="text-white">${fmt(list.length)}</b> ไทล์ ≈ ${fmt(Math.round(list.length * 13 / 1024))} MB<br>`
      + (full ? `<b class="text-emerald-300">✓ โหลดครบแล้ว — ใช้ออฟไลน์ได้ทั้งประเทศ</b>`
        : n ? `<b class="text-amber-300">โหลดแล้ว ${fmt(n)} / ${fmt(list.length)} (${Math.floor(n / list.length * 100)}%) — ยังไม่ครบ</b>`
        : `ยังไม่ได้โหลด • ใช้ Wi-Fi • หยุดแล้วกดใหม่ได้ ทำต่อจากเดิม`);
    lbl.textContent = full ? "โหลดครบแล้ว ✓" : n ? `ดาวน์โหลดต่อ (เหลือ ${fmt(left)} ไทล์)` : "ดาวน์โหลดทั้งประเทศไทย";
    btn.disabled = !!offlineAbort || full; return list;
  } catch (_) { el.textContent = "คำนวณไม่ได้ (ต้องต่ออินเทอร์เน็ตครั้งแรก)"; return null; }
}
["off-base", "off-th-zoom", "off-th-pads"].forEach(id => $(id).addEventListener("change", estimateTh));

// ---- the area on screen, up to zoom 15–17 (very detailed imagery for one region: a province, an operating area)
const AREA_MAX = 40000;
function areaTiles(key, maxZ) {
  const b = map.getBounds(), layers = baseLayers(key), out = [];
  const s = Math.max(-85, b.getSouth()), n = Math.min(85, b.getNorth()), w = b.getWest(), e = b.getEast();
  for (const layer of layers) {
    const top = Math.min(layer.options.maxNativeZoom || 99, layer.options.maxZoom || 18), lim = Math.min(top, maxZ);
    for (let z = 6; z <= lim; z++) for (let x = lon2x(w, z); x <= lon2x(e, z); x++) for (let y = lat2y(n, z); y <= lat2y(s, z); y++) out.push(tileUrl(layer, x, y, z));
  }
  return out;
}
async function estimateArea() {
  const key = $("off-base").value, el = $("off-area-est"), btn = $("btn-off-area"), lbl = $("off-area-lbl");
  if (!TH_OK[key]) { el.textContent = "ใช้ได้เฉพาะแผนที่ Esri"; btn.disabled = true; return null; }
  const list = areaTiles(key, +$("off-area-zoom").value), b = map.getBounds(), c = b.getCenter();
  const wNM = distNM(c.lat, b.getWest(), c.lat, b.getEast()), hNM = distNM(b.getSouth(), c.lng, b.getNorth(), c.lng), big = list.length > AREA_MAX;
  el.innerHTML = `บริเวณ ${wNM.toFixed(0)} × ${hNM.toFixed(0)} NM • <b class="${big ? "text-rose-300" : "text-white"}">${fmt(list.length)}</b> ไทล์ ≈ ${fmt(Math.max(1, Math.round(list.length * 13 / 1024)))} MB`
    + (big ? ` — เกิน ${fmt(AREA_MAX)} ซูมแผนที่เข้าให้บริเวณเล็กลง หรือลดความละเอียด` : "");
  btn.disabled = big || !!offlineAbort; lbl.textContent = "ดาวน์โหลดบริเวณนี้";
  if (!big && "caches" in window) { const tok = estimateArea.tok = {}, n = await dlStatus(list, "area"); if (tok !== estimateArea.tok) return list;
    if (n === list.length) { el.insertAdjacentHTML("beforeend", ` • <b class="text-emerald-300">✓ โหลดครบแล้ว</b>`); btn.disabled = true; lbl.textContent = "โหลดครบแล้ว ✓"; }
    else if (n) { el.insertAdjacentHTML("beforeend", ` • <b class="text-amber-300">โหลดแล้ว ${Math.floor(n / list.length * 100)}%</b>`); lbl.textContent = `ดาวน์โหลดต่อ (เหลือ ${fmt(list.length - n)} ไทล์)`; } }
  return big ? null : list;
}
["off-base", "off-area-zoom"].forEach(id => $(id).addEventListener("change", estimateArea));
$("btn-off-area").onclick = async () => { const list = await estimateArea(); if (list && list.length) dlTiles(list, "ดาวน์โหลดบริเวณนี้เสร็จ ✓", "area"); };
$("btn-off-th").onclick = async () => {
  const list = await estimateTh(); if (!list || !list.length) return;
  const mb = Math.round(list.length * 13 / 1024);
  try { const e = await navigator.storage?.estimate?.(); if (e && e.quota && e.quota - e.usage < mb * 1048576 * 1.2) return toast(`พื้นที่เก็บข้อมูลในเครื่องไม่พอ (ต้องการ ≈ ${fmt(mb)} MB)`); } catch (_) {}
  if (!confirm(`ดาวน์โหลดแผนที่ทั้งประเทศไทย ${fmt(list.length)} ไทล์ (≈ ${fmt(mb)} MB)?\nแนะนำใช้ Wi-Fi และเปิดหน้าจอไว้จนเสร็จ — ถ้าหยุดกลางทาง กดใหม่จะทำต่อจากเดิม`)) return;
  dlTiles(list, "ดาวน์โหลดแผนที่ทั้งประเทศไทยเสร็จ ✓", "th");
};
$("btn-off-stop").onclick = () => offlineAbort && offlineAbort.abort();
$("btn-off-clear").onclick = async () => {
  if (offlineAbort) return toast("หยุดดาวน์โหลดก่อน");
  if (!confirm("ลบแผนที่ทั้งหมดในเครื่อง? (ทุกส่วนที่ดาวน์โหลด + แผนที่ที่เคยเปิดดู)")) return;
  for (const c of ["thv-tiles-v1", "thv-tiles-opaque-v1", ...Object.values(DLC)]) await caches.delete(c);
  dlHaveP = null; toast("ลบแผนที่ทั้งหมดแล้ว"); renderOffline();
};
// delete one kind of download. Old mixed downloads: the country removes old tiles inside the country area (zoom ≤ 14
// and the close-ups around aerodromes / helipads); the route removes the old tiles that are not part of the country.
async function dlDelete(kind) {
  if (!("caches" in window)) return;
  if (offlineAbort) return toast("หยุดดาวน์โหลดก่อน");
  const name = { route: "แผนที่ตามเส้นทางบิน", th: "แผนที่ทั้งประเทศไทย", area: "แผนที่บริเวณที่ดาวน์โหลด" }[kind];
  const own = await caches.open(DLC[kind]), ownKeys = await own.keys(), old = await caches.open(DLC.old), oldKeys = await old.keys();
  let pick = [];
  if (kind !== "area" && oldKeys.length) {
    let g = null; try { g = await thGeo(); } catch (_) {}
    const inTh = u => { const m = /arcgisonline\.com\/.*\/tile\/(\d+)\/(\d+)\/(\d+)/.exec(u); if (!m || !g) return false; const z = +m[1], y = +m[2], x = +m[3];
      return z <= 14 ? g.want(x, y, z) : z <= 17 && g.nearSite(x, y, z); };
    pick = oldKeys.filter(r => inTh(r.url) === (kind === "th"));
  }
  const n = ownKeys.length + pick.length;
  if (!n) return toast(`ไม่มี${name}ในเครื่อง`);
  if (!confirm(`ลบ${name} ${fmt(n)} ไทล์ (≈ ${fmt(Math.max(1, Math.round(n * 13 / 1024)))} MB)?\nส่วนอื่นที่ดาวน์โหลดไว้ไม่ถูกลบ`)) return;
  $("off-est").textContent = "กำลังลบ…";
  await caches.delete(DLC[kind]);
  for (let i = 0; i < pick.length; i++) { await old.delete(pick[i]); if (i % 500 === 499) $("off-est").textContent = `กำลังลบ… ${fmt(i + 1)} / ${fmt(pick.length)}`; }
  dlHaveP = null; toast(`ลบ${name}แล้ว`); renderOffline();
}
$("btn-off-del-route").onclick = () => dlDelete("route");
$("btn-off-del-th").onclick = () => dlDelete("th");
$("btn-off-del-area").onclick = () => dlDelete("area");

// ---- backup / restore ----
function download(name, text, type) {
  const blob = new Blob([text], { type }), a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function shareOrDownload(name, text, type) {
  try { const f = new File([text], name, { type }); if (navigator.canShare && navigator.canShare({ files: [f] }) && (isIOS || isAndroid)) { await navigator.share({ files: [f], title: name }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  download(name, text, type);
}
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(0, 16).replace(/[-: ]/g, "");
$("btn-backup").onclick = () => {
  const data = { app: "thai-heli-vfr-efb", version: APP_VERSION, exported: new Date().toISOString(), data: {} };
  Object.values(K).forEach(k => { try { const v = localStorage.getItem(k); if (v != null) data.data[k] = JSON.parse(v); } catch (_) {} });
  shareOrDownload(`heli-vfr-backup-${stamp()}.json`, JSON.stringify(data, null, 1), "application/json");
};
$("btn-restore").onclick = () => $("file-restore").click();
$("file-restore").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); if (j.app !== "thai-heli-vfr-efb" || !j.data) throw new Error("ไม่ใช่ไฟล์สำรองของแอปนี้");
    if (!confirm(`กู้คืนข้อมูลจากไฟล์ (${(j.exported || "").slice(0, 10)})? ข้อมูลปัจจุบันจะถูกแทนที่`)) return;
    for (const [k, v] of Object.entries(j.data)) { if (!Object.values(K).includes(k)) continue; if (MLIST[k]) { MLIST[k].put(ListMerge.merge(k, MLIST[k].get(), (Array.isArray(v) ? v : []).map(x => ListMerge.LISTS[k].stamp(x, Date.now())), LS.get(ListMerge.LISTS[k].del, {}))); saveList(k); } else LS.set(k, v); }
    toast("กู้คืนข้อมูลแล้ว — กำลังโหลดใหม่"); setTimeout(() => location.reload(), 800);
  } catch (err) { toast("กู้คืนไม่สำเร็จ: " + err.message); }
};

// ---- GPX ----
function routeGpx() {
  const x = s => esc(s), name = state.route.map(w => w.id).join("-");
  const pts = state.route.map(w => `    <rtept lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${x(w.id)}</name>${w.name && w.name !== w.id ? `<desc>${x(w.name)}</desc>` : ""}</rtept>`).join("\n");
  const wpts = state.route.map(w => `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${x(w.id)}</name>${w.name && w.name !== w.id ? `<desc>${x(w.name)}</desc>` : ""}</wpt>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="THAI HELI-VFR EFB" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${x(name)}</name><time>${new Date().toISOString()}</time></metadata>\n${wpts}\n  <rte><name>${x(name)}</name>\n${pts}\n  </rte>\n</gpx>\n`;
}
function exportGpx() {
  if (state.route.length < 1) return toast("ยังไม่มีเส้นทางให้ส่งออก");
  shareOrDownload(`${state.route[0].id}-${state.route[state.route.length - 1].id}.gpx`.replace(/[^\w.-]+/g, "_"), routeGpx(), "application/gpx+xml");
}
$("btn-export-gpx").onclick = exportGpx; $("btn-gpx-out").onclick = exportGpx;
$("btn-gpx-in").onclick = () => $("file-gpx").click();
$("file-gpx").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const doc = new DOMParser().parseFromString(await f.text(), "application/xml");
    let nodes = [...doc.getElementsByTagName("rtept")]; if (!nodes.length) nodes = [...doc.getElementsByTagName("wpt")]; if (!nodes.length) nodes = [...doc.getElementsByTagName("trkpt")].filter((_, i, a) => i % Math.max(1, Math.ceil(a.length / 50)) === 0 || i === a.length - 1);
    const pts = nodes.map((n, i) => { const lat = +n.getAttribute("lat"), lon = +n.getAttribute("lon"), nm = (n.getElementsByTagName("name")[0]?.textContent || `WPT${i + 1}`).trim().slice(0, 24); return isFinite(lat) && isFinite(lon) ? { lat, lon, nm } : null; }).filter(Boolean);
    if (pts.length < 1) throw new Error("ไม่พบจุดในไฟล์");
    if (state.route.length && !confirm(`แทนที่เส้นทางปัจจุบันด้วย ${pts.length} จุดจากไฟล์?`)) return;
    state.route = pts.map(p => { const ap = AIRPORTS.find(a => a.icao === p.nm.toUpperCase()); return ap ? resolveKey("AP:" + ap.icao) : { id: p.nm, name: p.nm, lat: p.lat, lon: p.lon, elev: 0, kind: "USR" }; });
    afterRouteChange(); fitRoute(); closeAppModal(); toast(`นำเข้า ${pts.length} จุดแล้ว`);
  } catch (err) { toast("นำเข้า GPX ไม่สำเร็จ: " + err.message); }
};

// ---- map label declutter by zoom ----
// Hide text labels as the map zooms out so names don't pile up: waypoint / VFR / METAR names below
// zoom 10, NOTAM ids below 9, and airport / VOR badges shrink to dots below 8.
function declutter() { const z = map.getZoom(), c = map.getContainer().classList; c.toggle("z-lo", z < 10); c.toggle("z-vlo", z < 9); c.toggle("z-min", z < 8); }
map.on("zoomend", declutter);

// ---- deep links from manifest shortcuts: ?tab=brief, ?action=fly ----
function handleLaunchParams() {
  const q = new URLSearchParams(location.search), t = q.get("tab"), act = q.get("action");
  if (t && $("tab-" + t)) { switchTab(t); if (!isLg()) setSheet("half"); }
  if (act === "fly") setTimeout(openFly, 300);
  if (t || act || q.get("source")) history.replaceState(null, "", location.pathname);
}
document.addEventListener("visibilitychange", () => { if (airborne() && document.visibilityState === "visible") setWake(true); });

// =========================================================================
// 18. NOTAM IMPORT — AEROTHAI Series J list (PDF or pasted text)
// =========================================================================
let notamImportBuf = null;   // parser: js/notam-parser.js (NotamParser / parseNotamText)
async function pdfToText(file) {
  const pdfjs = await import(new URL("vendor/pdfjs/pdf.min.mjs", document.baseURI).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", document.baseURI).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; let txt = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent(); let lastY = null;
    for (const it of c.items) { const y = it.transform ? it.transform[5] : null; if (lastY != null && y != null && Math.abs(y - lastY) > 2) txt += "\n"; else if (txt && !/\s$/.test(txt)) txt += " "; txt += it.str; if (it.hasEOL) txt += "\n"; lastY = y; }
    txt += "\n";
  }
  return txt;
}
// "1 DEC 2026" → Date (UTC midnight). Parsed by hand: Safari's Date.parse rejects this format.
function parseListDate(s) {
  const m = /^\s*(\d{1,2})\s+([A-Z]{3})\s+(\d{4})\s*$/i.exec(s || ""); if (!m) return null;
  const mo = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].indexOf(m[2].toUpperCase());
  return mo < 0 ? null : new Date(Date.UTC(+m[3], mo, +m[1]));
}
const NOTAM_CHECK_STALE_H = 36;    // Action runs twice a day — 36 h means at least two runs missed
const NOTAM_LIST_STALE_D = 40;     // AEROTHAI issues the list roughly monthly
function notamStaleWarnings(js, ck, now = Date.now()) {
  const w = [];
  if (ck && ck.checked) { const h = (now - Date.parse(ck.checked)) / 36e5; if (h > NOTAM_CHECK_STALE_H) w.push(`⚠ ระบบดึง NOTAM อัตโนมัติไม่ได้ทำงานมา ${Math.floor(h / 24) ? `${Math.floor(h / 24)} วัน` : `${Math.floor(h)} ชม.`} — ตรวจ NOTAM จาก AEROTHAI โดยตรง`); }
  if (js && js.server) { const ld = parseListDate(js.listDate); if (ld) { const d = Math.floor((now - ld) / 864e5); if (d > NOTAM_LIST_STALE_D) w.push(`⚠ รายการ Series J ออกมาแล้ว ${d} วัน — อาจมีรายการใหม่ที่ระบบยังดึงไม่ได้`); } }
  return w;
}
function notamSetLabel() {
  const js = state.notamSet, ck = LS.get(K.jcheck, null), d8 = t => new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" }).toUpperCase();
  const ss = state.notamSeries && state.notamSeries.series;
  $("notam-series-date").textContent = ss ? `Series อื่น: ${Object.entries(ss).sort().map(([k, v]) => `${k} ${v.nil ? "NIL" : v.count}`).join(" • ")} (ณ ${(Object.values(ss)[0] || {}).listDate || "?"})` : "Series A/C/G/H: กด อัปเดต NOTAM เพื่อโหลด";
  $("notam-set-date").textContent = js ? (js.server ? `Series J ณ ${js.listDate || "?"} • ${js.list.length} รายการ` : `นำเข้าเอง ${d8(js.date)} • ${js.list.length} รายการ`) : "Series J ณ 1 NOV 2026 (มากับแอป)";
  $("notam-update-status").textContent = ck ? `แอปตรวจล่าสุด ${d8(ck.at)} ICT${ck.checked ? ` • ระบบตรวจ AEROTHAI ล่าสุด ${d8(ck.checked)} ICT` : ""}${ck.fetched ? ` • รายการเปลี่ยนล่าสุด ${d8(ck.fetched)} ICT` : ""}` : "ยังไม่เคยตรวจอัปเดต";
  const live = liveNotams(), note = $("notam-live-note");
  if (live) {
    const h = (Date.now() - Date.parse(live.fetched)) / 36e5;
    note.className = `text-[11.5px] leading-snug ${h > LIVE_STALE_H ? "text-amber-300 font-semibold" : "text-emerald-300"}`;
    note.textContent = `${h > LIVE_STALE_H ? "⚠" : "●"} NOTAM ล่าสุด (สมาชิก) จาก AEROTHAI NOTAM Thai — ${live.count} รายการ ณ ${d8(live.fetched)} ICT${h > LIVE_STALE_H ? ` (${Math.floor(h)} ชม.ที่แล้ว — ระบบดึงข้อมูลอาจหยุดทำงาน)` : ""} • ใช้ภายในองค์กร`;
  } else {
    note.className = "text-[11.5px] leading-snug text-amber-300 font-semibold";
    note.innerHTML = `⚠ รายการนี้เป็น NOTAM LIST รายเดือนของ AEROTHAI — NOTAM ที่ออกหลังวันที่ของรายการจะไม่อยู่ในแอป${liveSignedIn() ? "" : " • เข้าสู่ระบบบัญชีสมาชิกเพื่อดู NOTAM ล่าสุด"} • ตรวจ NOTAM ล่าสุดที่ <a href="https://notamthai.aerothai.aero" target="_blank" rel="noopener" class="underline">notamthai.aerothai.aero</a> ก่อนบินทุกครั้ง`;
  }
  const warn = live ? [] : notamStaleWarnings(js, ck);
  $("notam-stale-warn").textContent = warn.join(" ");
  $("notam-stale-warn").classList.toggle("hidden", !warn.length);
  $("btn-notam-reset").classList.toggle("hidden", !js);
}
function previewNotamImport(res, src) {
  notamImportBuf = { ...res, src };
  const now = new Date(), act = res.list.filter(n => !notamExpired(n, now)), noGeo = res.list.filter(n => !parseNotamCoords(n.body).length && !n.geo);
  $("notam-import-status").innerHTML = res.list.length
    ? `<span class="text-emerald-300">พบ ${res.list.length} รายการ</span> • มีผลอยู่ ${act.length} • หมดอายุ ${res.list.length - act.length} (จะถูกซ่อน)${noGeo.length ? ` • <span class="text-amber-300">ไม่พบพิกัด ${noGeo.length} (ใช้ตำแหน่งสนามบิน)</span>` : ""}${res.cancelled.length ? ` • ยกเลิก ${res.cancelled.length}` : ""}`
    : `<span class="text-rose-300">ไม่พบ NOTAM ในข้อมูลนี้ — ตรวจว่าเป็นไฟล์/ข้อความรายการ NOTAM (เช่น J7261/26 ...)</span>`;
  const st = { critical: "pill-stop", caution: "pill-warn", info: "pill-info" };
  $("notam-import-preview").innerHTML = res.list.map(n => `<div class="rounded-lg px-2 py-1.5 text-[11.5px] ${notamExpired(n, now) ? "opacity-40" : ""}" style="background:rgba(2,6,15,.5);border:1px solid var(--line)"><div class="flex items-center gap-1.5"><b class="mono">${esc(n.id)}</b><span class="mono text-slate-400">${esc(n.icao)}</span><span class="pill ${st[n.severity]}">${esc(n.category)}</span>${parseNotamCoords(n.body).length || n.geo ? "" : `<span class="pill pill-warn">ไม่มีพิกัด</span>`}${notamExpired(n, now) ? `<span class="pill pill-info">หมดอายุ</span>` : ""}</div><div class="text-slate-200 truncate">${esc(n.title)}</div><div class="mono text-[10.5px] text-slate-500">${esc(n.valid)}</div></div>`).join("");
  $("notam-import-actions").classList.toggle("hidden", !res.list.length);
}
$("btn-open-notam-import").onclick = () => { $("notam-import").classList.toggle("hidden"); notamSetLabel(); lucide.createIcons(); };
$("btn-close-notam-import").onclick = () => $("notam-import").classList.add("hidden");
$("btn-notam-pick").onclick = () => $("file-notam").click();
$("btn-notam-parse").onclick = () => { const t = $("notam-paste").value; if (!t.trim()) return toast("วางข้อความ NOTAM ก่อน"); previewNotamImport(parseNotamText(t), "ข้อความที่วาง"); };
$("file-notam").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  $("notam-import-status").textContent = `กำลังอ่าน ${f.name}...`; $("notam-import-preview").innerHTML = ""; $("notam-import-actions").classList.add("hidden");
  try {
    const isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
    const txt = isPdf ? await pdfToText(f) : await f.text();
    $("notam-paste").value = txt.slice(0, 200000);
    previewNotamImport(parseNotamText(txt), f.name);
  } catch (err) { $("notam-import-status").innerHTML = `<span class="text-rose-300">อ่านไฟล์ไม่สำเร็จ: ${esc(err.message || err)}${!navigator.onLine ? " — การอ่าน PDF ครั้งแรกต้องใช้อินเทอร์เน็ต (หรือคัดลอกข้อความมาวางแทน)" : ""}</span>`; }
};
$("btn-notam-commit").onclick = () => {
  const buf = notamImportBuf; if (!buf || !buf.list.length) return;
  const mode = document.querySelector('input[name="nimode"]:checked').value;
  let list = buf.list;
  if (mode === "merge") { const ids = new Set(list.map(n => n.id)); list = [...list, ...(state.notamSet ? state.notamSet.list : AEROTHAI_NOTAMS).filter(n => !ids.has(n.id))]; }
  const cx = new Set(buf.cancelled); list = list.filter(n => !cx.has(n.id));
  state.notamSet = { date: new Date().toISOString(), source: buf.src, list };
  LS.set(K.jset, state.notamSet); rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); notamSetLabel();
  $("notam-import-preview").innerHTML = ""; $("notam-import-actions").classList.add("hidden"); $("notam-paste").value = ""; notamImportBuf = null;
  $("notam-import-status").innerHTML = `<span class="text-emerald-300">นำเข้าแล้ว ${list.length} รายการ — แสดงที่มีผลอยู่ ${state.notams.length - state.customNotams.filter(n => !notamExpired(n)).length} รายการ</span>`;
  toast(`อัปเดต NOTAM แล้ว (${list.length} รายการ)`);
};
$("btn-notam-reset").onclick = () => {
  if (!confirm("ลบชุด NOTAM ที่นำเข้า และกลับไปใช้ชุดที่มากับแอป (1 NOV 2026)?")) return;
  state.notamSet = null; try { localStorage.removeItem(K.jset); } catch (_) {} idbSet(K.jset, null);
  rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); notamSetLabel(); toast("กลับไปใช้ชุด NOTAM ที่มากับแอปแล้ว");
};

// sign-in / app lock removed for now (to be added once the app is complete); clear any PIN set earlier
try { localStorage.removeItem("thv5_lock"); } catch (_) {} idbSet("thv5_lock", null);

// =========================================================================
// 20. SAR — datum, IAMSAR search patterns (SS / VS / PS), on-scene endurance, BINGO, MARK
// =========================================================================
const SAR = Object.assign({ datum: null, lkp: "", type: "SS", s: .5, r: 2, n: 12, l: 6, w: 4, dir: 0, turn: "R", v: 60, h: 500, base: "", marks: [] }, LS.get(K.sar, {}));
const L_sar = L.layerGroup().addTo(map);
const saveSar = () => LS.set(K.sar, SAR);
const SAR_HELP = {
  SS: "Expanding Square — เริ่มที่ Datum บินขาสั้นแล้วขยายเป็นสี่เหลี่ยมออกไป (S, S, 2S, 2S, 3S…) เหมาะเมื่อทราบตำแหน่งค่อนข้างแน่นอนและพื้นที่เล็ก",
  VS: "Sector Search — บินผ่าน Datum ทุกขา 3 สามเหลี่ยม (9 ขา ยาวขาละ R เลี้ยว 120°) ครอบคลุมใกล้ Datum หนาแน่นที่สุด เหมาะกับคนตกน้ำ/เป้าหมายเล็ก",
  PS: "Parallel Track — กวาดพื้นที่สี่เหลี่ยมเป็นแนวขนาน (กว้าง × ยาว, ระยะห่าง S) โดยมี Datum เป็นศูนย์กลาง เหมาะกับพื้นที่ใหญ่ที่ตำแหน่งไม่แน่นอน"
};
const SAR_PARAMS = { SS: "SNDTVH", VS: "RDTVH", PS: "SLWDTVH" };
function offsetLL(p, eNm, nNm) { return { lat: p.lat + nNm / 60, lon: p.lon + eNm / (60 * Math.cos(toRad(p.lat))) }; }
function moveLL(p, brgDeg, dNm) { const a = toRad(brgDeg); return offsetLL(p, dNm * Math.sin(a), dNm * Math.cos(a)); }
function sarPattern() {
  const d = SAR.datum; if (!d) return [];
  const sgn = SAR.turn === "L" ? -1 : 1, dir = num(SAR.dir), pts = [{ ...d }];
  if (SAR.type === "SS") {
    const S = Math.max(.05, num(SAR.s)), n = Math.max(2, Math.min(60, Math.round(num(SAR.n)))); let p = d, h = dir;
    for (let i = 0; i < n; i++) { p = moveLL(p, h, S * (Math.floor(i / 2) + 1)); pts.push(p); h += 90 * sgn; }
  } else if (SAR.type === "VS") {
    const R = Math.max(.1, num(SAR.r)), hs = [0, 120, 240, 240, 0, 120, 120, 240, 0].map(x => dir + x * sgn); let p = d;
    hs.forEach(h => { p = moveLL(p, h, R); pts.push(p); });
  } else {
    const S = Math.max(.05, num(SAR.s)), L2 = Math.max(.5, num(SAR.l)) / 2, W = Math.max(S, num(SAR.w)), n = Math.max(1, Math.ceil(W / S));
    pts.length = 0;
    for (let i = 0; i < n; i++) {
      const x = (-W / 2 + S / 2 + i * S) * sgn, a = toRad(dir), ax = { e: Math.cos(a), n: -Math.sin(a) }, al = { e: Math.sin(a), n: Math.cos(a) };
      const ends = i % 2 ? [L2, -L2] : [-L2, L2];
      ends.forEach(y => pts.push(offsetLL(d, x * ax.e + y * al.e, x * ax.n + y * al.n)));
    }
  }
  return pts;
}
function sarBaseAp() { return AIRPORTS.find(a => a.icao === SAR.base) || (SAR.datum ? AIRPORTS.map(a => ({ a, d: distNM(SAR.datum.lat, SAR.datum.lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d)[0].a : null); }
function sarStats(pts) {
  let len = 0; for (let i = 1; i < pts.length; i++) len += distNM(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
  const v = Math.max(1, num(SAR.v)), burn = num(S.burn), h = len / v;
  const area = SAR.type === "PS" ? num(SAR.l) * num(SAR.w) : SAR.type === "SS" ? Math.pow(num(SAR.s) * (Math.floor(num(SAR.n) / 2) + 1), 2) : Math.PI * num(SAR.r) ** 2;
  return { len, h, fuel: burn * h, area };
}
function renderSarMap() {
  L_sar.clearLayers(); if (FM.layers.sar) FM.layers.sar.clearLayers();
  const d = SAR.datum; if (!d) return;
  const pts = sarPattern(), ll = pts.map(p => [p.lat, p.lon]);
  const add = l => { l.addTo(L_sar); };
  const datumIcon = L.divIcon({ className: "", html: `<div style="width:30px;height:30px;transform:translate(-15px,-15px)"><svg viewBox="0 0 30 30" width="30" height="30"><circle cx="15" cy="15" r="10" fill="none" stroke="#ef4444" stroke-width="2.5"/><path d="M15 0v9M15 21v9M0 15h9M21 15h9" stroke="#ef4444" stroke-width="2.5"/><circle cx="15" cy="15" r="2.5" fill="#ef4444"/></svg></div><span class="lbl-tag" style="position:absolute;left:14px;top:-22px;color:#fecaca;border:1px solid #ef4444">DATUM</span>`, iconSize: [0, 0] });
  add(L.marker([d.lat, d.lon], { icon: datumIcon, zIndexOffset: 800 }).bindPopup(`<div class="text-xs"><b class="text-rose-300">SAR DATUM</b><div class="mono text-cyan-300">${fmtLL(d.lat, d.lon)}</div>${SAR.lkp ? `<div class="mono">LKP ${esc(SAR.lkp.replace("T", " "))} ICT</div>` : ""}<button onclick="dtoKey('LL:${d.lat},${d.lon},DATUM')" class="btn btn-sm dto-btn w-full mt-1">D→ DATUM</button></div>`));
  if (SAR.type === "PS") { const a = num(SAR.dir), L2 = num(SAR.l) / 2, W2 = num(SAR.w) / 2, c = [[-W2, -L2], [W2, -L2], [W2, L2], [-W2, L2]].map(([x, y]) => { const r = toRad(a); const p = offsetLL(d, x * Math.cos(r) + y * Math.sin(r), -x * Math.sin(r) + y * Math.cos(r)); return [p.lat, p.lon]; }); add(L.polygon(c, { color: "#fb923c", weight: 1.5, dashArray: "6,5", fillOpacity: .06, interactive: false })); }
  if (SAR.type === "VS") add(L.circle([d.lat, d.lon], { radius: num(SAR.r) * 1852, color: "#fb923c", weight: 1, dashArray: "4,5", fillOpacity: .04, interactive: false }));
  if (ll.length > 1) add(L.polyline(ll, { color: "#fb923c", weight: 3, opacity: .95, interactive: false }));
  if (pts[0]) add(L.marker(ll[0], { icon: L.divIcon({ className: "", html: `<span class="lbl-tag" style="color:#fed7aa;border:1px solid #fb923c;transform:translate(8px,-8px);display:inline-block">CSP</span>`, iconSize: [0, 0] }) }));
  SAR.marks.forEach((m, i) => add(L.marker([m.lat, m.lon], { zIndexOffset: 850, icon: L.divIcon({ className: "", html: `<div style="transform:translate(-11px,-26px);display:flex;align-items:flex-end;gap:2px"><svg width="22" height="26" viewBox="0 0 22 26"><path d="M11 25C11 25 2 15 2 9a9 9 0 0118 0c0 6-9 16-9 16z" fill="#dc2626" stroke="#fff" stroke-width="2"/><text x="11" y="12" text-anchor="middle" fill="#fff" font-size="9" font-weight="700" font-family="IBM Plex Mono">${i + 1}</text></svg><span class="lbl-tag" style="color:#fecaca;border:1px solid #dc2626">${esc(m.id)}</span></div>`, iconSize: [0, 0] }) }).bindPopup(`<div class="text-xs"><b class="text-rose-300">${esc(m.id)}</b><div class="mono text-cyan-300">${fmtLL(m.lat, m.lon)}</div><div class="mono">${esc(m.utc)}</div><button onclick="dtoKey('LL:${m.lat},${m.lon},${esc(m.id)}')" class="btn btn-sm dto-btn w-full mt-1">D→ ${esc(m.id)}</button></div>`)));
  if (FM.map && FM.layers.sar) L_sar.eachLayer(l => { try { const c = l instanceof L.Marker ? L.marker(l.getLatLng(), { icon: l.options.icon, interactive: false }) : l instanceof L.Circle ? L.circle(l.getLatLng(), { ...l.options }) : l instanceof L.Polygon ? L.polygon(l.getLatLngs(), { ...l.options }) : L.polyline(l.getLatLngs(), { ...l.options }); c.addTo(FM.layers.sar); } catch (_) {} });
}
function renderSar() {
  const d = SAR.datum;
  document.querySelectorAll("[data-sar]").forEach(b => b.classList.toggle("on", b.dataset.sar === SAR.type));
  $("sar-help").textContent = SAR_HELP[SAR.type];
  document.querySelectorAll("#sar-params [data-p]").forEach(el => el.style.display = SAR_PARAMS[SAR.type].includes(el.dataset.p) ? "" : "none");
  if (d && !$("sar-datum").matches(":focus")) $("sar-datum").value = `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}`;
  const base = sarBaseAp(); if (base && !SAR.base) $("sar-base").value = base.icao;
  if (!d) { $("sar-datum-info").textContent = "ยังไม่ได้ตั้ง Datum"; $("sar-sum").innerHTML = ""; $("sar-endur").innerHTML = `<p class="text-[12px] text-slate-400">ตั้ง Datum ก่อน</p>`; $("sar-route").disabled = $("sar-fly").disabled = true; renderSarMap(); renderMarks(); return; }
  $("sar-route").disabled = $("sar-fly").disabled = false;
  const ageH = SAR.lkp ? (Date.now() - new Date(SAR.lkp + ":00+07:00")) / 3600e3 : null;
  $("sar-datum-info").innerHTML = `${fmtLL(d.lat, d.lon)} • ${vorFixStr(d.lat, d.lon)}${base ? ` • จาก ${base.icao} ${pad3(toMag(brgT(base.lat, base.lon, d.lat, d.lon)))}°M ${distNM(base.lat, base.lon, d.lat, d.lon).toFixed(1)} NM` : ""}${ageH != null && isFinite(ageH) ? ` • LKP ผ่านมา ${hhmm(Math.max(0, ageH))}` : ""}`;
  const pts = sarPattern(), st = sarStats(pts);
  $("sar-sum").innerHTML = `<div class="stat"><span>ระยะค้นหา</span><b>${st.len.toFixed(1)}</b></div><div class="stat"><span>เวลา @${num(SAR.v)}kt</span><b class="!text-emerald-300">${hhmm(st.h)}</b></div><div class="stat"><span>น้ำมัน</span><b class="!text-sky-300">${num(S.burn) ? fmt(st.fuel) : "--"}</b></div><div class="stat"><span>พื้นที่ NM²</span><b>${st.area.toFixed(1)}</b></div>`;
  // on-scene endurance
  const burn = num(S.burn), fob = num(S.fob), tas = num(S.tas), res = burn * num(S.res) / 60;
  if (base && burn > 0 && fob > 0 && tas > 0) {
    const dist = distNM(base.lat, base.lon, d.lat, d.lon), transit = dist / tas, need = num(S.taxi) + 2 * transit * burn + res, onScene = (fob - need) / burn;
    $("sar-endur").innerHTML = `<div class="grid grid-cols-3 gap-1.5"><div class="stat"><span>${esc(base.icao)} ↔ Datum</span><b>${dist.toFixed(0)} NM</b></div><div class="stat"><span>บินไป-กลับ</span><b>${hhmm(2 * transit)}</b></div><div class="stat"><span>ค้นหาได้ ณ พื้นที่</span><b class="${onScene < st.h ? "!text-rose-300" : "!text-emerald-300"}">${onScene > 0 ? hhmm(onScene) : "0:00"}</b></div></div>
      <p class="mt-2 text-[12px] ${onScene < st.h ? "text-rose-300" : "text-slate-300"}">${onScene <= 0 ? "เชื้อเพลิงไม่พอไป-กลับพร้อม reserve" : onScene < st.h ? `ไม่พอทำรูปแบบนี้ครบ (ต้องใช้ ${hhmm(st.h)}) — ลดขนาดพื้นที่หรือวางแผนเติมน้ำมัน` : `ทำรูปแบบนี้ได้ครบ และเหลือเวลาค้นหาเพิ่ม ${hhmm(onScene - st.h)}`} • คำนวณจาก FOB ${fmt(fob)} lb, ${fmt(burn)} lb/hr, TAS ${tas} kt, reserve ${num(S.res)} นาที (ไม่รวมผลของลม)</p>`;
  } else $("sar-endur").innerHTML = `<p class="text-[12px] text-amber-300">ใส่ TAS / อัตราสิ้นเปลือง (แท็บแผนบิน) และ FOB (แท็บน้ำมัน) เพื่อคำนวณ</p>`;
  renderSarMap(); renderMarks();
}
function renderMarks() {
  $("sar-marks").innerHTML = SAR.marks.length ? SAR.marks.map((m, i) => `<div class="rounded-xl p-2 flex items-center gap-2" style="background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.35)"><span class="w-6 h-6 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">${i + 1}</span><div class="min-w-0 flex-1"><div class="mono text-[12.5px] text-white">${esc(m.id)} <span class="text-slate-400">${esc(m.utc)}</span></div><div class="mono text-[11px] text-cyan-300">${fmtLL(m.lat, m.lon)}</div><div class="mono text-[10.5px] text-slate-400">${vorFixStr(m.lat, m.lon)}</div></div><div class="flex flex-col gap-1"><button class="btn btn-sm dto-btn !min-h-[28px]" data-mdto="${i}">D→</button><button class="btn btn-sm !min-h-[28px]" data-mcopy="${i}" title="คัดลอกข้อความรายงาน"><i data-lucide="copy" class="w-3.5 h-3.5"></i></button></div><button class="btn btn-sm btn-red !px-2" data-mdel="${i}" aria-label="ลบ"><i data-lucide="x" class="w-3.5 h-3.5"></i></button></div>`).join("") : `<p class="text-[12px] text-slate-500">กด MARK (หรือปุ่ม MK บนแผนที่โหมดบิน) เมื่อพบเป้าหมาย เพื่อบันทึกตำแหน่งและเวลา</p>`;
  lucide.createIcons();
}
function sarMark() {
  const g = state.gps; if (!g) return toast("ยังไม่มีสัญญาณ GPS — MARK ไม่ได้");
  const now = new Date(), id = `MK${SAR.marks.length + 1}`;
  SAR.marks.push({ id, lat: g.lat, lon: g.lon, alt: g.alt, t: now.getTime(), utc: utc(now) + " / " + ict(now) + " ICT" }); saveSar(); renderSar();
  if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
  toast(`MARK ${id} • ${fmtLL(g.lat, g.lon)} • ${utc(now)}`);
}
function sarReport(m) { return `${m.id} ${fmtLL(m.lat, m.lon)} (${vorFixStr(m.lat, m.lon)}) TIME ${m.utc}`; }
function setDatum(p, how) { SAR.datum = { lat: p.lat, lon: p.lon }; if (!SAR.lkp) SAR.lkp = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16); $("sar-lkp").value = SAR.lkp; if (!SAR.base) SAR.base = ""; saveSar(); renderSar(); map.flyTo([p.lat, p.lon], Math.max(map.getZoom(), 11)); toast(`ตั้ง Datum จาก${how}`); }
function sarToRoute() {
  const pts = sarPattern(), base = sarBaseAp(); if (!pts.length) return false;
  const tag = { SS: "SS", VS: "VS", PS: "PS" }[SAR.type];
  const r = pts.map((p, i) => ({ id: i === 0 ? "SAR-CSP" : `${tag}${String(i).padStart(2, "0")}`, name: i === 0 ? "Commence Search Point" : `SAR ${tag} leg ${i}`, lat: p.lat, lon: p.lon, elev: 0, kind: "SAR" }));
  if (base) { const b = resolveKey("AP:" + base.icao); r.unshift(b); r.push({ ...b }); }
  if (state.route.length && !confirm(`แทนที่เส้นทางปัจจุบันด้วยเส้นทางค้นหา ${r.length} จุด?`)) return false;
  state.route = r; S.tas = S.tas || 0; afterRouteChange(); fitRoute(); return true;
}
// ---- bindings ----
$("sar-base").innerHTML = `<option value="">ใกล้ Datum ที่สุด (อัตโนมัติ)</option>` + AIRPORTS.map(a => `<option value="${a.icao}">${a.icao} ${esc(a.nameTh)}</option>`).join("");
$("sar-base").value = SAR.base; $("sar-lkp").value = SAR.lkp || "";
document.querySelectorAll("[data-sar]").forEach(b => b.onclick = () => { SAR.type = b.dataset.sar; saveSar(); renderSar(); });
[["sar-s", "s"], ["sar-r", "r"], ["sar-n", "n"], ["sar-l", "l"], ["sar-w", "w"], ["sar-dir", "dir"], ["sar-v", "v"], ["sar-h", "h"]].forEach(([id, k]) => { $(id).value = SAR[k]; $(id).addEventListener("input", e => { SAR[k] = num(e.target.value); saveSar(); renderSar(); }); });
$("sar-turn").value = SAR.turn; $("sar-turn").onchange = e => { SAR.turn = e.target.value; saveSar(); renderSar(); };
$("sar-base").onchange = e => { SAR.base = e.target.value; saveSar(); renderSar(); };
$("sar-lkp").onchange = e => { SAR.lkp = e.target.value; saveSar(); renderSar(); };
$("sar-datum-set").onclick = () => { const c = parseUserCoords($("sar-datum").value); if (!c) return toast("รูปแบบพิกัดไม่ถูกต้อง"); setDatum(c, "พิกัดที่ใส่"); };
$("sar-datum").addEventListener("keydown", e => { if (e.key === "Enter") $("sar-datum-set").click(); });
$("sar-from-gps").onclick = () => { if (!state.gps) { startGps(false); return toast("กำลังหาตำแหน่ง GPS — ลองอีกครั้งในไม่กี่วินาที"); } setDatum(state.gps, "ตำแหน่ง GPS"); };
$("sar-from-center").onclick = () => { const c = map.getCenter(); setDatum({ lat: c.lat, lon: c.lng }, "กลางแผนที่"); };
$("sar-from-map").onclick = () => { state.sarPick = true; if (!isLg()) setSheet("peek"); toast("แตะแผนที่ตรงตำแหน่ง Datum"); map.getContainer().style.cursor = "crosshair"; };
$("sar-clear").onclick = () => { if (!confirm("ล้าง Datum, รูปแบบค้นหา และจุด MARK ทั้งหมด?")) return; SAR.datum = null; SAR.lkp = ""; SAR.marks = []; $("sar-datum").value = ""; $("sar-lkp").value = ""; saveSar(); renderSar(); };
$("sar-route").onclick = () => { if (sarToRoute()) { switchTab("plan"); toast("โหลดเส้นทางค้นหาแล้ว — ตรวจน้ำมันในแท็บน้ำมัน/บรีฟ"); } };
$("sar-fly").onclick = () => { if (sarToRoute()) { state.fly.target = state.route[0] && state.route[0].kind === "AP" ? 1 : 1; saveFly(); openFly(); toast("เริ่มค้นหา: มุ่งหน้า SAR-CSP"); } };
$("sar-mark").onclick = sarMark; $("fm-mark").onclick = sarMark;
$("sar-marks").addEventListener("click", async e => {
  const t = e.target.closest("[data-mdto],[data-mcopy],[data-mdel]"); if (!t) return;
  if (t.dataset.mdto != null) { const m = SAR.marks[+t.dataset.mdto]; window.dtoKey(`LL:${m.lat},${m.lon},${m.id}`); }
  if (t.dataset.mcopy != null) { const txt = sarReport(SAR.marks[+t.dataset.mcopy]); try { await navigator.clipboard.writeText(txt); toast("คัดลอกแล้ว: " + txt); } catch (_) { prompt("คัดลอกข้อความรายงาน", txt); } }
  if (t.dataset.mdel != null && confirm("ลบจุด MARK นี้?")) { SAR.marks.splice(+t.dataset.mdel, 1); saveSar(); renderSar(); }
});
// live BINGO in FLY mode: time left before you must turn for base (fuel to base + final reserve)
function updateBingo(g, fuelRem) {
  const tile = $("t-bingo-tile"), base = SAR.datum ? sarBaseAp() : null, burn = num(S.burn);
  if (!base || !SAR.datum || burn <= 0 || !num(S.fob)) { tile.style.display = "none"; return; }
  tile.style.display = ""; $("t-bingo-base").textContent = base.icao;
  if (!g) { $("t-bingo").textContent = "--"; $("t-bingo-s").textContent = "รอ GPS"; return; }
  const dist = distNM(g.lat, g.lon, base.lat, base.lon), gs = num(S.tas) || g.gs || 60, need = burn * dist / gs + burn * num(S.res) / 60, left = (fuelRem - need) / burn;
  $("t-bingo").textContent = left > 0 ? hhmm(left) : "BINGO";
  $("t-bingo").style.color = left < 1 / 6 ? "#ef4444" : left < .5 ? "#f5a524" : "#22c55e";
  $("t-bingo-s").textContent = `${base.icao} ${pad3(toMag(brgT(g.lat, g.lon, base.lat, base.lon)))}°M ${dist.toFixed(0)} NM • ใช้ ${fmt(need)} lb รวม reserve`;
  if (left <= 0 && !updateBingo._warned) { updateBingo._warned = true; toast(`BINGO FUEL — กลับ ${base.icao} ทันที`); if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]); }
  if (left > 0) updateBingo._warned = false;
}

// =========================================================================
// 21. POSITION REPORT — ICAO-style radio report built from GPS (Doc 4444 order: identification,
//     position, time, level, next position + ETA, ensuing point). Text for the pilot to read; verify.
// =========================================================================
const apSpoken = a => a.name.replace(/\b(Intl|International|Airport|Airfield|AFB|RTAFB|Airpark)\b/gi, "").replace(/\s+/g, " ").trim();
const wpSpoken = w => { if (!w) return ""; const ap = AIRPORTS.find(a => a.icao === w.id); return ap ? apSpoken(ap) : w.kind === "VFR" ? w.name : w.id; };
const POS = { hist: LS.get(K.posrep, []), timer: null, ref: ["ap", "vor"].includes(LS.get("thv7_posref", "ap")) ? LS.get("thv7_posref", "ap") : "ap", station: LS.get("thv7_posstation", "") };
function posStations(o) {
  const near = AIRPORTS.map(a => ({ a, d: distNM(o.lat, o.lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d).slice(0, 6), out = [];
  near.forEach(({ a, d }) => Object.entries(a.atc).forEach(([k, v]) => {
    const aipCall = a.atcCall && a.atcCall[k];
    if (/^(ATIS|CDC|DEL|SMC|GND)$/.test(k) || /\b(Ground|Delivery|ATIS)\b/i.test(aipCall || k)) return;
    const freq = (String(v).match(/\d{3}\.\d{1,3}/) || [""])[0];
    const call = freq ? aipCall || (ATC_NAMES[k] ? `${apSpoken(a)} ${atcName(k)}` : k) : String(v).replace(/\(.*?\)/g, "").trim();
    if (!call || /^(NIL|Uncontrolled)/i.test(call)) return;
    out.push({ key: `${a.icao}|${k}`, call, label: `${a.icao} ${atcName(k)} ${esc(String(v))} • ${d.toFixed(0)} NM` });
  }));
  return out;
}
function posPosition(g, ref) {   // reference: nearest airport radial (°M) + distance, or nearest VOR radial / DME
  if (ref === "vor") { const v = findNearestVor(g.lat, g.lon); return { en: `${v.id} radial ${pad3(v.radial)}, ${Math.round(v.dist)} DME`, th: `บน radial ${pad3(v.radial)} ของ VOR ${v.id} (${v.name}) ระยะ ${Math.round(v.dist)} DME` }; }
  const { a, d } = AIRPORTS.map(a => ({ a, d: distNM(a.lat, a.lon, g.lat, g.lon) })).sort((x, y) => x.d - y.d)[0], name = apSpoken(a);
  if (d < 1) return { en: `overhead ${name}`, th: `เหนือสนามบิน ${name} (${a.icao})` };
  const radial = pad3(toMag(brgT(a.lat, a.lon, g.lat, g.lon))), n = d < 10 ? Math.max(1, Math.round(d * 2) / 2) : Math.round(d);
  return { en: `${name} radial ${radial}, ${n} miles`, th: `บน radial ${radial} ของสนามบิน ${name} (${a.icao}) ระยะ ${n} ไมล์ทะเล` };
}

function buildPosReport() {
  const g = state.gps;
  if (!g) { $("pos-text").textContent = "ยังไม่มีสัญญาณ GPS — อนุญาตการเข้าถึงตำแหน่ง แล้วรอสักครู่"; $("pos-th").textContent = ""; startGps(false); return null; }
  const st = posStations(g), sel = $("pos-station"), prev = sel.value || POS.station;
  sel.innerHTML = `<option value="">— ไม่ระบุสถานี —</option>` + st.map(s => `<option value="${s.key}">${s.label}</option>`).join("");
  sel.value = st.some(s => s.key === prev) ? prev : ((st.find(s => /\|APP$/.test(s.key)) || st[0] || { key: "" }).key);
  const station = (st.find(s => s.key === sel.value) || {}).call || "";
  const cs = ($("pos-cs").value || S.callsign || "").trim().toUpperCase() || "[CALLSIGN]";
  const pos = posPosition(g, $("pos-ref").value), now = new Date(), z = utc(now).replace(/[:Z]/g, "");
  const alt = num($("pos-alt").value), lvl = alt >= 11000 ? `flight level ${Math.round(alt / 100)}` : `${fmt(Math.round(alt / 100) * 100)} feet`;
  const parts = [`${station ? station + ", " : ""}${cs}`, /^overhead/.test(pos.en) ? pos.en : `position ${pos.en}`, `at ${z}`];
  const th = [`เรียก ${station || "(สถานี)"}`, cs, `ตำแหน่ง ${pos.th}`, `เวลา ${z} UTC (${ict(now)} น.)`];
  if (alt > 0) { parts.push(lvl); th.push(`ความสูง ${alt >= 11000 ? "FL" + Math.round(alt / 100) : fmt(Math.round(alt / 100) * 100) + " ft"}`); }
  if ($("pos-trk").checked && g.gs > 3) { parts.push(`tracking ${pad3(toMag(g.trk))}, ${Math.round(g.gs)} knots`); th.push(`track ${pad3(toMag(g.trk))}°M ${Math.round(g.gs)} kt`); }
  const nav = (state.route.length > 1 || state.fly.dto) ? navLeg() : null;
  if ($("pos-next").checked && nav && nav.to) {
    const d = distNM(g.lat, g.lon, nav.to.lat, nav.to.lon), gs = g.gs > 10 ? g.gs : num(S.tas);
    const eta = gs > 0 ? utc(new Date(Date.now() + d / gs * 3600e3)).replace(/[:Z]/g, "") : null;
    const nxt = nav.dto ? nav.to.id : wpSpoken(nav.to), after = nav.idx != null ? state.route[(nav.dto ? nav.idx : nav.idx) + 1] : null;
    parts.push(`estimating ${nxt}${eta ? " at " + eta : ""}`); th.push(`คาดว่าถึง ${nxt}${eta ? " เวลา " + eta + " UTC" : ""}`);
    if (after) { parts.push(`next ${wpSpoken(after)}`); th.push(`จุดถัดไป ${wpSpoken(after)}`); }
  }
  const text = parts.join(", ") + ".";
  $("pos-text").innerHTML = esc(text).replace(esc(cs), `<b>${esc(cs)}</b>`);
  $("pos-th").textContent = th.join(" • ");
  POS.last = { text, t: now.getTime(), lat: g.lat, lon: g.lon };
  return POS.last;
}
function renderPosHist() {
  $("pos-hist").innerHTML = POS.hist.length ? POS.hist.slice(0, 12).map((h, i) => `<button class="dto-row !py-2" data-ph="${i}"><span class="min-w-0 text-[12.5px] leading-snug"><span class="mono text-cyan-300">${utc(new Date(h.t))}</span> ${esc(h.text)}</span><i data-lucide="copy" class="w-3.5 h-3.5 shrink-0 text-slate-400"></i></button>`).join("")
    : `<p class="text-[12px] text-slate-500">กด "รายงานแล้ว" หลังอ่านรายงานทางวิทยุ เพื่อเก็บเวลาและตำแหน่งไว้</p>`;
  lucide.createIcons();
}
function openPosSheet() {
  $("pos-cs").value = S.callsign || ""; $("pos-ref").value = POS.ref;
  if (!$("pos-alt").value) $("pos-alt").value = num(S.alt) > 0 ? num(S.alt) : (state.gps && state.gps.alt != null ? Math.round(state.gps.alt / 100) * 100 : "");
  $("pos-sheet").classList.remove("hidden"); buildPosReport(); renderPosHist(); lucide.createIcons();
  clearInterval(POS.timer); POS.timer = setInterval(() => { if (!$("pos-sheet").classList.contains("hidden")) buildPosReport(); }, 5000);
}
function closePosSheet() { $("pos-sheet").classList.add("hidden"); clearInterval(POS.timer); }
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast("คัดลอกแล้ว"); } catch (_) { prompt("คัดลอกข้อความ", t); } }
$("pos-sheet").addEventListener("click", e => { if (e.target.closest("[data-close]")) closePosSheet(); const h = e.target.closest("[data-ph]"); if (h) copyText(POS.hist[+h.dataset.ph].text); });
$("pos-refresh").onclick = () => { buildPosReport(); toast("อัปเดตตำแหน่งแล้ว"); };
$("pos-copy").onclick = () => { const r = buildPosReport(); if (r) copyText(r.text); };
$("pos-log").onclick = () => { const r = buildPosReport(); if (!r) return; POS.hist.unshift(r); POS.hist = POS.hist.slice(0, 50); LS.set(K.posrep, POS.hist); renderPosHist(); toast(`บันทึกการรายงาน ${utc(new Date(r.t))}`); };
$("pos-station").onchange = e => { POS.station = e.target.value; LS.set("thv7_posstation", POS.station); buildPosReport(); };
$("pos-ref").onchange = e => { POS.ref = e.target.value; LS.set("thv7_posref", POS.ref); buildPosReport(); };
$("pos-cs").addEventListener("input", e => { S.callsign = e.target.value.trim().toUpperCase(); $("s-callsign").value = S.callsign; saveS(); buildPosReport(); });
$("s-callsign").value = S.callsign || ""; $("s-callsign").addEventListener("input", e => { S.callsign = e.target.value.trim().toUpperCase(); saveS(); });
["pos-alt", "pos-trk", "pos-next"].forEach(id => $(id).addEventListener(id === "pos-alt" ? "input" : "change", buildPosReport));
$("pos-alt-plan").onclick = () => { $("pos-alt").value = num(S.alt) || ""; buildPosReport(); };
$("pos-alt-gps").onclick = () => { const g = state.gps; if (!g || g.alt == null) return toast("GPS ยังไม่มีค่าความสูง"); $("pos-alt").value = Math.round(g.alt / 100) * 100; buildPosReport(); toast("ความสูง GPS คลาดเคลื่อนได้มาก — ตรวจกับ altimeter"); };
$("fm-pos").onclick = openPosSheet; $("btn-pos").onclick = openPosSheet;

// =========================================================================
// AUTOMATIC TAKEOFF / LANDING + FLIGHT LOG
// Takeoff: GS ≥ 25 kt continuously for 8 s (start time = first fix ≥ 15 kt).
// Landing: GS < 5 kt continuously for 90 s (time = first slow fix); "ยังบินอยู่" undoes it.
// Each flight is stored automatically: summary in localStorage, GPS track in IndexedDB.
// =========================================================================
const FL = { list: LS.get(K.flights, []), cur: LS.get(K.curflt, null), fastSince: null, slowSince: null, lastSave: 0, lastUndo: null };
function placeName(lat, lon) {
  const ap = AIRPORTS.map(a => ({ a, d: distNM(lat, lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d)[0];
  if (ap && ap.d <= 3) return ap.a.icao;
  const w = [...state.route, ...state.cwps].map(p => ({ p, d: distNM(lat, lon, p.lat, p.lon) })).sort((x, y) => x.d - y.d)[0];
  if (w && w.d <= 1) return w.p.id;
  const dm = (v, p, n) => FlightCalc.fmtCoord(v, p, n, "DDM", 1);
  return `${dm(lat, "N", "S")} ${dm(lon, "E", "W")}`;
}
function saveCur(force) { if (!FL.cur) { try { localStorage.removeItem(K.curflt); } catch (_) {} idbSet(K.curflt, null); return; } if (force || Date.now() - FL.lastSave > 30e3) { FL.lastSave = Date.now(); LS.set(K.curflt, FL.cur); } }
function startFlight(t, how) {
  const f = state.fly, g = state.gps;
  f.takeoff = t; f.landed = null; FM.trail = []; if (f.target < 1) f.target = 1; fillFlyWp(); saveFly();
  const p = g ? { lat: g.lat, lon: g.lon } : state.route[0] || { lat: map.getCenter().lat, lon: map.getCenter().lng };
  FL.cur = { id: t, takeoff: t, how, from: placeName(p.lat, p.lon), fromLL: [p.lat, p.lon], route: state.route.map(w => w.id), callsign: S.callsign || "", aircraft: (HELI_PRESETS[S.preset] || {}).name || "Custom", burn: num(S.burn), track: g ? [[+g.lat.toFixed(5), +g.lon.toFixed(5), g.alt != null ? Math.round(g.alt) : null, t]] : [], dist: 0, maxAlt: g && g.alt != null ? Math.round(g.alt) : null };
  saveCur(true); toast(`${how === "auto" ? "ตรวจพบ " : ""}Takeoff ${utc(new Date(t))} จาก ${FL.cur.from}`); if (navigator.vibrate) navigator.vibrate(150);
  renderTkof(); setWake(true); startGps(false); openFly(); if (state.gps) { setMainFollow(true); lastMapTouch = 0; }   // flight detected: flight data pops up over the map
  updateFly(); renderLog();
}
function endFlight(t, how) {
  const f = state.fly, c = FL.cur; f.landed = t; saveFly();
  if (c) {
    const last = c.track[c.track.length - 1] || [c.fromLL[0], c.fromLL[1]], h = (t - c.takeoff) / 3600e3;
    const rec = { id: c.id, takeoff: c.takeoff, landing: t, how: `${c.how}/${how}`, from: c.from, to: placeName(last[0], last[1]), route: c.route, callsign: c.callsign, aircraft: c.aircraft, hours: h, dist: c.dist, maxAlt: c.maxAlt, fuel: c.burn ? Math.round(c.burn * h) : null, pts: c.track.length, marks: SAR.marks.filter(m => m.t >= c.takeoff && m.t <= t).length };
    { const del = LS.get("thv8_flights_del", []); if (del.includes(rec.id)) LS.set("thv8_flights_del", del.filter(x => x !== rec.id)); }   // resumed after "still flying": not deleted any more
    FL.list.unshift(rec); FL.list = FL.list.slice(0, 300); LS.set(K.flights, FL.list); idbSet(`thv_trk_${c.id}`, c.track); syncMark(`trk:${c.id}`);
    FL.lastUndo = { rec, cur: c, how }; FL.cur = null; saveCur(true);
    toast(`${how === "auto" ? "ตรวจพบ " : ""}Landing ${utc(new Date(t))} ที่ ${rec.to} • เวลาบิน ${hhmm(h)} • บันทึกแล้ว`); if (navigator.vibrate) navigator.vibrate([150, 80, 150]);
    if (how === "auto") { $("fly-auto-msg").textContent = `ลงจอดที่ ${rec.to} ${utc(new Date(t))}`; $("fly-auto").style.display = ""; clearTimeout(FL.autoT); FL.autoT = setTimeout(() => $("fly-auto").style.display = "none", 120e3); }
  } else toast(`Landing ${utc(new Date(t))}`);
  renderTkof(); setWake(false); updateFly(); renderLog();
}
$("fly-auto-undo").onclick = () => {   // auto-landing was a long hover: resume the same flight
  const u = FL.lastUndo; if (!u) return; $("fly-auto").style.display = "none";
  FL.list = FL.list.filter(r => r.id !== u.rec.id); LS.set(K.flights, FL.list); syncFlightDeleted(u.rec.id); FL.cur = u.cur; FL.lastUndo = null; FL.slowSince = null;
  state.fly.landed = null; saveFly(); saveCur(true); toast("ยกเลิก Landing — บันทึกเที่ยวบินต่อ"); renderTkof(); setWake(true); updateFly(); renderLog();
};
function flightDetect(g) {   // called on every GPS fix
  const f = state.fly, airborne = f.takeoff && !f.landed;
  if (airborne && FL.cur && g.acc < 100) {   // record track: every 0.05 NM or 30 s
    const tr = FL.cur.track, last = tr[tr.length - 1], d = last ? distNM(last[0], last[1], g.lat, g.lon) : 0;
    if (!last || d >= .05 || g.t - last[3] >= 30e3) { if (last) FL.cur.dist += d; tr.push([+g.lat.toFixed(5), +g.lon.toFixed(5), g.alt != null ? Math.round(g.alt) : null, g.t]); if (tr.length > 6000) tr.splice(1, 1); if (g.alt != null) FL.cur.maxAlt = Math.max(FL.cur.maxAlt ?? -1e9, Math.round(g.alt)); saveCur(); }
  }
  if (!$("s-autoflight").checked || g.acc > 60) return;
  if (!airborne) { if (g.gs >= 15) { FL.fastSince ??= g.t; if (g.gs >= 25 && g.t - FL.fastSince >= 8e3) { const t0 = FL.fastSince; FL.fastSince = null; startFlight(t0, "auto"); } } else FL.fastSince = null; }
  else { if (g.gs < 5) { FL.slowSince ??= g.t; if (g.t - FL.slowSince >= 90e3) { const t0 = FL.slowSince; FL.slowSince = null; endFlight(t0, "auto"); } } else FL.slowSince = null; }
}
// Takeoff / Landing button on the planning map (header); a manual landing asks first so a stray tap cannot end the flight
$("fly-takeoff").onclick = () => { if (!airborne()) startFlight(Date.now(), "manual"); else if (confirm(`ยืนยัน Landing — จบเที่ยวบินและบันทึก?`)) endFlight(Date.now(), "manual"); };
// automatic detection needs the GPS running while the planning map is open
function autoFlightGps() { if (!$("s-autoflight").checked || !navigator.geolocation) return; const go = () => startGps(false); if (navigator.permissions && navigator.permissions.query) navigator.permissions.query({ name: "geolocation" }).then(p => { if (p.state !== "denied") go(); }, go); else go(); }
$("s-autoflight").checked = S.autoFlight !== false; $("s-autoflight").onchange = e => { S.autoFlight = e.target.checked; saveS(); autoFlightGps(); };
renderTkof(); if (airborne()) { setWake(true); startGps(false); } autoFlightGps();
// ---- logbook UI ----
const L_track = L.layerGroup().addTo(map);
// Two cyan lines can be on the map: a logged flight (L_track) and the live GPS trail (FM.trail, drawn by drawGps). The chip offers
// "ซ่อน" for whichever is shown; hiding clears both — except the trail of a flight under way. The logbook keeps the flight.
function trkChip() {
  const log = L_track.getLayers().length > 0, live = !airborne() && FM.trail.length > 1, r = L_track._rec;
  $("trk-chip").classList.toggle("hidden", !log && !live);
  $("trk-chip-name").textContent = log ? `${r.from} → ${r.to}` : "ล่าสุด"; $("trk-chip-date").textContent = log ? dday(r.takeoff) : "";
}
function clearTracks() { L_track.clearLayers(); if (!airborne()) FM.trail = []; drawGps(); trkChip(); renderLog(); }
function hideTrack() { map.closePopup(); clearTracks(); }
$("trk-chip-off").onclick = hideTrack;
const dz = t => new Date(t).toISOString().slice(11, 16) + "Z", dday = t => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" });
function renderLog() {
  const now = new Date(), m0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime(), y0 = new Date(now.getFullYear(), 0, 1).getTime();
  const sum = from => FL.list.filter(r => r.takeoff >= from).reduce((s, r) => s + r.hours, 0);
  $("log-sum").innerHTML = `<div class="stat"><span>เดือนนี้</span><b>${hhmm(sum(m0)) === "--:--" ? "0:00" : hhmm(sum(m0))}</b></div><div class="stat"><span>ปีนี้</span><b>${hhmm(sum(y0)) === "--:--" ? "0:00" : hhmm(sum(y0))}</b></div><div class="stat"><span>เที่ยวบินทั้งหมด</span><b>${FL.list.length}</b></div>`;
  const cur = FL.cur && state.fly.takeoff && !state.fly.landed ? `<div class="rounded-xl p-2.5 text-[12.5px]" style="background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.45)"><b class="text-emerald-300">● กำลังบิน</b> <span class="mono">${esc(FL.cur.from)} • ขึ้น ${dz(FL.cur.takeoff)} • ${hhmm((Date.now() - FL.cur.takeoff) / 3600e3)} • ${FL.cur.dist.toFixed(1)} NM</span></div>` : "";
  $("log-list").innerHTML = cur + (FL.list.length ? FL.list.slice(0, 50).map((r, i) => `<div class="rounded-xl p-2.5 space-y-1" style="background:rgba(2,6,15,.5);border:1px solid var(--line)">
      <div class="flex items-center justify-between gap-2"><span class="mono text-[13px] text-white font-semibold truncate">${esc(r.from)} → ${esc(r.to)}</span><span class="mono text-[13px] text-emerald-300 shrink-0">${hhmm(r.hours)}</span></div>
      <div class="mono text-[11px] text-slate-400">${dday(r.takeoff)} • ${dz(r.takeoff)}–${dz(r.landing)} • ${r.dist.toFixed(1)} NM${r.fuel ? ` • ~${fmt(r.fuel)} lb` : ""}${r.callsign ? ` • ${esc(r.callsign)}` : ""}${r.how.includes("auto") ? ` • <span class="text-sky-300">อัตโนมัติ</span>` : ""}</div>
      <div class="flex gap-1.5">${L_track.getLayers().length && L_track._id === r.id ? `<button class="btn btn-sm flex-1 text-red-300" data-lgv="${i}"><i data-lucide="eye-off" class="w-3.5 h-3.5"></i>ซ่อนเส้นทาง</button>` : `<button class="btn btn-sm flex-1" data-lgv="${i}"><i data-lucide="map" class="w-3.5 h-3.5"></i>เส้นทางที่บิน</button>`}<button class="btn btn-sm flex-1" data-lgx="${i}"><i data-lucide="share-2" class="w-3.5 h-3.5"></i>GPX</button><button class="btn btn-sm btn-red !px-2" data-lgd="${i}" aria-label="ลบ"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div></div>`).join("")
    : `<p class="text-[12px] text-slate-500">ยังไม่มีเที่ยวบิน — เมื่อเริ่มบิน ระบบจะตรวจจับ Takeoff / Landing จาก GPS และบันทึกให้อัตโนมัติ (หรือกดปุ่ม Takeoff / Landing ที่แถบด้านบน)</p>`);
  lucide.createIcons();
}
async function flightTrack(r) { const t = await idbGet(`thv_trk_${r.id}`); return Array.isArray(t) ? t : []; }
$("log-list").addEventListener("click", async e => {
  const v = e.target.closest("[data-lgv]"), x = e.target.closest("[data-lgx]"), d = e.target.closest("[data-lgd]");
  if (v) { const r = FL.list[+v.dataset.lgv]; if (L_track.getLayers().length && L_track._id === r.id) return hideTrack();   // same button hides it again
    const tr = await flightTrack(r); L_track.clearLayers(); if (tr.length < 2) { trkChip(); renderLog(); return toast("เที่ยวบินนี้ไม่มีข้อมูลเส้นทาง GPS"); }
    const ll = tr.map(p => [p[0], p[1]]); L.polyline(ll, { color: "#22d3ee", weight: 4, opacity: .9 }).bindPopup(`<div class="text-xs"><b>${esc(r.from)} → ${esc(r.to)}</b><div class="mono">${dday(r.takeoff)} ${dz(r.takeoff)}–${dz(r.landing)} • ${hhmm(r.hours)} • ${r.dist.toFixed(1)} NM</div><button onclick="hideTrack()" class="btn btn-sm w-full mt-1">ซ่อนเส้นทาง</button></div>`).addTo(L_track);
    L.circleMarker(ll[0], { radius: 6, color: "#fff", fillColor: "#22c55e", fillOpacity: 1 }).addTo(L_track); L.circleMarker(ll[ll.length - 1], { radius: 6, color: "#fff", fillColor: "#ef4444", fillOpacity: 1 }).addTo(L_track);
    L_track._id = r.id; L_track._rec = r; trkChip(); renderLog();
    if (!isLg()) setSheet("peek"); setTimeout(() => map.fitBounds(L.latLngBounds(ll), mapPad()), 320); }
  if (x) { const r = FL.list[+x.dataset.lgx], tr = await flightTrack(r); if (!tr.length) return toast("เที่ยวบินนี้ไม่มีข้อมูลเส้นทาง GPS");
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="THAI HELI-VFR EFB" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${esc(r.from)}-${esc(r.to)} ${new Date(r.takeoff).toISOString().slice(0, 10)}</name></metadata>\n  <trk><name>${esc(r.callsign || "flight")} ${esc(r.from)}-${esc(r.to)}</name><trkseg>\n${tr.map(p => `    <trkpt lat="${p[0]}" lon="${p[1]}">${p[2] != null ? `<ele>${(p[2] / 3.28084).toFixed(0)}</ele>` : ""}<time>${new Date(p[3]).toISOString()}</time></trkpt>`).join("\n")}\n  </trkseg></trk>\n</gpx>\n`;
    shareOrDownload(`flight-${new Date(r.takeoff).toISOString().slice(0, 10)}-${r.from}-${r.to}.gpx`.replace(/[^\w.-]+/g, "_"), gpx, "application/gpx+xml"); }
  if (d && confirm("ลบเที่ยวบินนี้ออกจากสมุดบันทึก?")) { const r = FL.list.splice(+d.dataset.lgd, 1)[0]; LS.set(K.flights, FL.list); idbSet(`thv_trk_${r.id}`, null); syncFlightDeleted(r.id); if (L_track._id === r.id) L_track.clearLayers(); trkChip(); renderLog(); }
});
$("log-csv").onclick = () => {
  if (!FL.list.length) return toast("ยังไม่มีเที่ยวบิน");
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Date (ICT)", "Callsign", "Aircraft", "From", "To", "Takeoff (UTC)", "Landing (UTC)", "Flight time (h:mm)", "Hours", "Distance (NM)", "Max GPS alt (ft)", "Est. fuel (lb)", "Route", "Detection"]]
    .concat(FL.list.map(r => [new Date(r.takeoff).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }), r.callsign, r.aircraft, r.from, r.to, new Date(r.takeoff).toISOString().slice(0, 16).replace("T", " "), new Date(r.landing).toISOString().slice(0, 16).replace("T", " "), hhmm(r.hours), r.hours.toFixed(2), r.dist.toFixed(1), r.maxAlt ?? "", r.fuel ?? "", (r.route || []).join(" "), r.how]));
  shareOrDownload(`flight-log-${stamp()}.csv`, "﻿" + rows.map(r => r.map(q).join(",")).join("\r\n"), "text/csv");
};
setInterval(() => { if (FL.cur && !$("tab-tools").classList.contains("hidden")) renderLog(); }, 30e3);

// ---- automatic Series J update: data/notam-j.json is produced by the "Update NOTAM" GitHub Action ----
async function updateNotamsFromServer(manual) {
  const btn = $("btn-notam-update"); if (manual) { btn.disabled = true; toast("กำลังตรวจ NOTAM ล่าสุด..."); }
  try {
    const r = await fetch(`./data/notam-j.json?_=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 404 ? "ยังไม่มีข้อมูลบนเซิร์ฟเวอร์" : "HTTP " + r.status);
    const offline = !!r.headers.get("X-THV-Offline"), d = await r.json();
    if (!Array.isArray(d.list) || !d.list.length) throw new Error("ข้อมูลไม่ถูกต้อง");
    // data/notam-check.json is stamped by the Pages deploy with the time of the last successful
    // "Update NOTAM" run — the Action only commits notam-j.json when the list changes, so d.fetched
    // alone cannot tell "list unchanged" from "Action stopped running".
    let checked = null;
    try { const rc = await fetch(`./data/notam-check.json?_=${Date.now()}`, { cache: "no-store" }); if (rc.ok) { const c = await rc.json(); if (c && c.checked && !isNaN(Date.parse(c.checked))) checked = c.checked; } } catch (_) {}
    LS.set(K.jcheck, { at: Date.now(), fetched: d.fetched, listDate: d.listDate, checked });
    const cur = state.notamSet, same = cur && cur.server && cur.listDate === d.listDate && cur.fetched === d.fetched;
    if (!manual && cur && !cur.server && new Date(cur.date) > new Date(d.fetched)) { notamSetLabel(); return; }   // keep a newer manual import
    if (!same) {
      const cx = new Set(d.cancelled || []);
      state.notamSet = { date: new Date().toISOString(), source: "AEROTHAI Series J (อัตโนมัติ)", server: true, listDate: d.listDate, fetched: d.fetched, pdf: d.pdf, list: d.list.filter(n => !cx.has(n.id)) };
      LS.set(K.jset, state.notamSet); rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief();
    }
    let extraMsg = "";
    try { const r2 = await fetch(`./data/notam-series.json?_=${Date.now()}`, { cache: "no-store" });
      if (r2.ok) { const d2 = await r2.json(); if (d2 && d2.series) { const changed = !state.notamSeries || state.notamSeries.fetched !== d2.fetched; state.notamSeries = d2; LS.set(K.nser, d2); if (changed) { rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); }
        extraMsg = " • " + Object.entries(d2.series).sort().map(([k, v]) => `${k} ${v.nil ? "NIL" : v.count}`).join(" • "); } } } catch (_) {}
    notamSetLabel();
    const staleW = notamStaleWarnings(state.notamSet, LS.get(K.jcheck, null));
    if (manual && same && staleW.length) toast(staleW[0]);
    else if (manual || !same) toast(same ? `NOTAM เป็นปัจจุบันแล้ว (รายการ ณ ${d.listDate || "ไม่ระบุวันที่"}) • J ${d.list.length}${extraMsg}` : `อัปเดต NOTAM แล้ว — รายการ ณ ${d.listDate || "ไม่ระบุวันที่"} • ${d.list.length} รายการ${offline ? " (จากแคช)" : ""}`);
  } catch (err) { notamSetLabel(); if (manual) toast("อัปเดต NOTAM ไม่สำเร็จ: " + (err.message || err)); }
  finally { btn.disabled = false; }
}
// live NOTAMs for signed-in members (server: GET /notam/live in cloudflare/wx-worker/sync.js, filled hourly by the
// "Update live NOTAM" Action from AEROTHAI's NOTAM Thai website — internal use, never published on the public site)
async function loadLiveNotams(manual) {
  if (!liveSignedIn() || !navigator.onLine) return false;
  try {
    const cur = state.notamLive, d = await api(`/notam/live?have=${cur && cur.fetchedMs || 0}`);
    if (d.none) return false;
    if (d.same) { cur.checkedAt = Date.now(); LS.set(K.nlive, cur); }
    else if (Array.isArray(d.list)) { d.checkedAt = Date.now(); state.notamLive = d; LS.set(K.nlive, d); rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); }
    notamSetLabel(); return true;
  } catch (e) { if (manual) toast("โหลด NOTAM ล่าสุดไม่สำเร็จ: " + e.message); return false; }
}
function liveForget() {   // signed out: the members' list must not stay on the device
  if (!state.notamLive) return;
  state.notamLive = null; try { localStorage.removeItem(K.nlive); } catch (_) {}
  rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); notamSetLabel();
}
$("btn-notam-update").onclick = async () => { await updateNotamsFromServer(true); if (await loadLiveNotams(true)) { const l = liveNotams(); if (l) toast(`NOTAM ล่าสุด (สมาชิก) ${l.count} รายการ • ณ ${new Date(l.fetched).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" })} ICT`); } };
setInterval(() => { if (document.visibilityState === "visible") loadLiveNotams(false); }, 15 * 60e3);
rebuildNotams(); notamSetLabel();
setInterval(() => { const ids = state.notams.map(n => n.id).join(); rebuildNotams(); if (ids !== state.notams.map(n => n.id).join()) { renderNotams(); renderMapMarkers(); renderBrief(); } }, 5 * 60e3);   // NOTAMs start / end
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && navigator.onLine && (!state.metarAt || Date.now() - state.metarAt > 5 * 60e3)) { loadMetar(); loadRadar(); } });
(async function boot() {
  setSheet(window.innerHeight < 700 ? "peek" : "half");
  // second copy in IndexedDB: brings back anything localStorage lost (cleared, or full when it was saved)
  for (const k of [K.wps, K.routes]) { const v = await idbGet(k), L = ListMerge.LISTS[k], dead = ListMerge.mergeDead(LS.get(L.del, {}), await idbGet(L.del)), cur = MLIST[k].get(), m = ListMerge.merge(k, v, cur, dead);
    if (!ListMerge.same(k, m, cur)) { if (k === K.wps) state.cwps = m; else state.savedRoutes = m; LS.set(k, m); } }
  if (!state.route.length) { const v = await idbGet(K.route); if (Array.isArray(v)) state.route = v; }
  routeHistRecord(); populateSelectors(); fillInputs(); renderChecklist(); calcDA(); calcWC(); renderSrc();
  renderMapMarkers(); renderCwps(); renderSavedRoutes(); renderAirportsList(); renderNotams(); renderRoute(); renderWxCards();
  if (state.route.length >= 2) { fitRoute(); scheduleProfile(); scheduleTerrainOverlay(); }
  try { const t = localStorage.getItem("thv2_tab"); if (t && $("tab-" + t)) switchTab(t); } catch (_) {}
  // restore layer preferences, then sync every toggle with the map
  const lp = LS.get(K.layers, null) || {};
  if (lp.wxSrc) $("wx-src").value = lp.wxSrc;
  if (lp.windLevel) $("wind-level").value = lp.windLevel; if (lp.satLayer) $("sat-layer").value = lp.satLayer; if (lp.satDay != null) $("sat-day").value = lp.satDay;
  LAYER_TOGGLES.forEach(id => { if (id in lp) $(id).checked = !!lp[id]; });
  LAYER_TOGGLES.filter(id => id !== "tg-radar").forEach(id => $(id).dispatchEvent(new Event("change")));
  lucide.createIcons(); clocks(); setInterval(clocks, 1000);
  renderNet(); renderInstall(); declutter(); renderSar(); renderLegWindNote(); renderLog(); renderRouteLock(); handleLaunchParams();
  if (navigator.onLine) setTimeout(() => updateNotamsFromServer(false), 2500);
  startGps(false); loadRadar(); loadWeather(); loadMetar();
  setInterval(loadRadar, 5 * 60e3); setInterval(loadWeather, 30 * 60e3); setInterval(loadMetar, 10 * 60e3);
})();

try { localStorage.removeItem("thv3_oaip_key"); } catch (_) {}   // openAIP airspace layer removed

// =========================================================================
// ACCOUNT + CROSS-DEVICE SYNC + AUTOMATIC CLOUD BACKUP
// Server: cloudflare/wx-worker/sync.js (Cloudflare D1). Data stays on the device as before; when
// signed in, every LS.set of a synced key is queued and pushed (debounced), and changes from other
// devices are pulled on start, on return to the app, when back online and every minute.
// Flight log entries are merged across devices; other keys: the newest edit wins.
// =========================================================================
const SYNC_API = localStorage.getItem("thv_dev_api") || WX_RELAY;
const SYNC_KEYS = [K.set, K.route, K.routes, K.wps, K.notams, K.check, K.pad, K.sar, K.posrep, K.flights, "thv8_flights_del", ...Object.values(ListMerge.LISTS).map(l => l.del)];
const SY = { m: Object.assign({ user: null, token: null, rev: 0, dirty: {}, last: 0, err: "" }, LS.get("thv10_sync", {})), applying: false, timer: null, busy: false, pullT: null };
const syncSave = () => { try { localStorage.setItem("thv10_sync", JSON.stringify(SY.m)); } catch (_) {} };
const deviceName = () => { const u = navigator.userAgent; const d = /iPad|Macintosh.*Mobile/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? "iPad" : /iPhone/.test(u) ? "iPhone" : /Android/.test(u) ? (/Mobile/.test(u) ? "Android โทรศัพท์" : "Android แท็บเล็ต") : /Windows/.test(u) ? "Windows" : /Mac/.test(u) ? "Mac" : "อุปกรณ์"; return `${d}${isStandalone() ? " (แอป)" : ""}`; };
function syncMark(k, when) {   // called by LS.set
  if (SY.applying || !SY.m.token) return;
  if (!(SYNC_KEYS.includes(k) || k.startsWith("trk:"))) return;
  SY.m.dirty[k] = when || Date.now(); syncSave(); clearTimeout(SY.timer); SY.timer = setTimeout(syncPush, 3000); renderSync();
}
async function api(path, body, method) {
  const r = await fetch(SYNC_API + path, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", ...(SY.m.token ? { Authorization: "Bearer " + SY.m.token } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  let j = {}; try { j = await r.json(); } catch (_) {}
  if (r.status === 401 && SY.m.token && !/^\/auth\/(login|register|recover)/.test(path)) { SY.m.token = null; SY.m.err = "หมดเวลาเข้าสู่ระบบ — กรุณาเข้าสู่ระบบใหม่"; syncSave(); renderSync(); }
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function localValue(k) {
  if (k.startsWith("trk:")) { const t = await idbGet(`thv_trk_${k.slice(4)}`); return JSON.stringify(t ?? null); }
  if (MLIST[k]) return JSON.stringify(MLIST[k].get());
  const v = localStorage.getItem(k); return v == null ? "null" : v;
}
// newest server revision per key applied or sent by this page: with two requests under way at once, the older reply can
// arrive last and must not replace newer data (the sync position would already be past it, so it would never be corrected)
let seenRev = {};
const staleReply = it => it.rev < (seenRev[it.k] || 0) && !MLIST[it.k] && !ListMerge.isDead(it.k);   // the lists are merged, so any copy is safe
function applyItem(it) {   // write a value received from the server and refresh what is on screen
  let v; try { v = JSON.parse(it.v); } catch (_) { return; }
  SY.applying = true;
  try {
    if (it.rev) { if (staleReply(it)) return; seenRev[it.k] = Math.max(seenRev[it.k] || 0, it.rev); }
    if (it.k.startsWith("trk:")) { idbSet(`thv_trk_${it.k.slice(4)}`, v); return; }
    if (v == null) return;
    if (MLIST[it.k] || ListMerge.isDead(it.k)) {   // merge, never replace; what the server lacks is sent back
      const LL = ListMerge.LISTS; let more;
      if (MLIST[it.k]) { const m = ListMerge.merge(it.k, MLIST[it.k].get(), v, LS.get(LL[it.k].del, {})); more = !ListMerge.same(it.k, m, v); LS.set(it.k, m); MLIST[it.k].put(m); }
      else { const d = ListMerge.mergeDead(LS.get(it.k, {}), v), k = Object.keys(LL).find(x => LL[x].del === it.k); more = Object.keys(d).some(x => d[x] !== v[x]); LS.set(it.k, d); const m = ListMerge.merge(k, [], MLIST[k].get(), d); if (m.length !== MLIST[k].get().length) { LS.set(k, m); MLIST[k].put(m); } }
      if (more) { SY.m.dirty[it.k] = Date.now(); clearTimeout(SY.timer); SY.timer = setTimeout(syncPush, 3000); } else if (!SY.busy) delete SY.m.dirty[it.k];
      return;
    }
    LS.set(it.k, v);
    if (it.k === K.set) { Object.assign(S, v); fillInputs(); if ($("s-callsign")) $("s-callsign").value = S.callsign || ""; if ($("s-preset")) $("s-preset").value = S.preset || "custom"; $("s-autoflight").checked = S.autoFlight !== false; renderRouteLock(); renderRoute(); }
    else if (it.k === K.route) { if (!airborne() && !RE.id) { state.route = Array.isArray(v) ? v : []; renderRoute(); scheduleProfile(); scheduleTerrainOverlay(); } }
    else if (it.k === K.notams) { state.customNotams = v; rebuildNotams(); renderNotams(); renderMapMarkers(); }
    else if (it.k === K.check) renderChecklist();
    else if (it.k === K.pad) PAD.forEach(id => { $(id).value = v[id] || ""; });
    else if (it.k === K.sar) { Object.assign(SAR, v); renderSar(); }
    else if (it.k === K.posrep) { POS.hist = v; renderPosHist(); }
    else if (it.k === K.flights) { FL.list = v; renderLog(); }
  } finally { SY.applying = false; }
}
async function syncPush() {
  if (!SY.m.token || SY.busy || !navigator.onLine) { renderSync(); return; }
  const keys = Object.keys(SY.m.dirty); if (!keys.length) return;
  SY.busy = true; renderSync();
  try {
    for (let i = 0; i < keys.length; i += 40) {
      const part = keys.slice(i, i + 40), sent = {};
      const items = await Promise.all(part.map(async k => { sent[k] = SY.m.dirty[k]; return { k, v: await localValue(k), updated: SY.m.dirty[k] }; }));
      const r = await api("/sync", { items });
      part.forEach(k => { if (SY.m.dirty[k] === sent[k]) delete SY.m.dirty[k]; });
      if (r.rev) part.forEach(k => { seenRev[k] = Math.max(seenRev[k] || 0, r.rev); });
      (r.items || []).forEach(applyItem);   // server copy is newer, or merged (flight log)
    }
    SY.m.last = Date.now(); SY.m.err = "";
  } catch (e) { SY.m.err = navigator.onLine ? `ซิงก์ไม่สำเร็จ: ${e.message}` : "ออฟไลน์ — จะซิงก์เมื่อมีอินเทอร์เน็ต"; clearTimeout(SY.timer); SY.timer = setTimeout(syncPush, 30e3); }
  finally { SY.busy = false; syncSave(); renderSync(); }
}
// Compare the whole route / waypoint lists with the account (at start, then every 10 min, and on "ซิงก์"): SY.m.rev only
// brings changes, so a list lost on this device — or never sent — would otherwise stay different for good. The server
// merges and returns what this device lacks. Stamp 1 = not an edit: on a tie the account's copy wins.
let listsAt = 0;
function syncLists() {
  if (Date.now() - listsAt < 10 * 60e3) return; listsAt = Date.now();
  for (const [k, L] of Object.entries(ListMerge.LISTS)) { SY.m.dirty[k] ??= 1; if (localStorage.getItem(L.del) != null) SY.m.dirty[L.del] ??= 1; }
}
async function syncPull(full) {
  if (!SY.m.token || !navigator.onLine) return;
  try {
    const r = await api(`/sync?since=${full ? 0 : SY.m.rev || 0}`);
    (r.items || []).forEach(it => { if (MLIST[it.k] || ListMerge.isDead(it.k)) return applyItem(it); if (staleReply(it)) return; const mine = SY.m.dirty[it.k]; if (mine && mine > it.updated) return; applyItem(it); if (mine) delete SY.m.dirty[it.k]; });
    SY.m.rev = Math.max(SY.m.rev || 0, r.rev || 0); SY.m.last = Date.now(); SY.m.err = ""; syncLists(); syncSave();
    if (Object.keys(SY.m.dirty).length) await syncPush();
  } catch (e) { if (SY.m.token) { SY.m.err = `ดึงข้อมูลไม่สำเร็จ: ${e.message}`; syncSave(); } }
  renderSync();
}
// queue everything on this device (first sign-in / new account); stamp 1 = "older than the account"
function syncQueueAll(stamp) {
  SYNC_KEYS.forEach(k => { if (localStorage.getItem(k) != null) SY.m.dirty[k] = stamp; });
  (FL.list || []).forEach(f => { SY.m.dirty[`trk:${f.id}`] = stamp; }); syncSave();
}
async function signedIn(j, isNew) {
  seenRev = {};
  SY.m = { user: j.username, token: j.token, rev: 0, dirty: {}, last: 0, err: "" }; syncQueueAll(isNew ? Date.now() : 1);
  await syncPull(true); await syncPush(); renderSync(); syncRole(); loadLiveNotams(false);
  toast(isNew ? `สร้างบัญชี ${j.username} แล้ว — ข้อมูลในเครื่องถูกสำรองขึ้นคลาวด์` : `เข้าสู่ระบบ ${j.username} — ซิงก์ข้อมูลแล้ว`);
}
// ---- UI ----
const ac = id => $(id);
function renderSync() {
  const box = ac("acct-box"); if (!box) return; const m = SY.m, li = !!m.token;
  ac("acct-out").classList.toggle("hidden", li); ac("acct-in").classList.toggle("hidden", !li);
  const pend = Object.keys(m.dirty).length, t = m.last ? new Date(m.last).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }) : "--:--";
  ac("acct-user").textContent = m.user || "";
  ac("acct-admin").classList.toggle("hidden", !(li && (m.role === "owner" || m.role === "admin")));
  if (!li && state.notamLive) liveForget();
  ac("acct-status").innerHTML = !li ? "" : SY.busy ? `<span class="text-sky-300">กำลังซิงก์…</span>` : m.err ? `<span class="text-amber-300">${esc(m.err)}</span>` : pend ? `<span class="text-amber-300">รอซิงก์ ${pend} รายการ</span>` : `<span class="text-emerald-300">ซิงก์แล้ว ${t} ICT</span>`;
  ac("acct-msg").textContent = !li && m.err ? m.err : "";
  const dot = $("app-dot"); if (dot && li) dot.classList.toggle("hidden", !(m.err || pend));
}
let acctMode = "login";
function acctSetMode(mode) {
  acctMode = mode; ac("acct-invite-row").classList.toggle("hidden", mode !== "register"); ac("acct-rec-row").classList.toggle("hidden", mode !== "recover");
  ac("acct-pass").placeholder = mode === "recover" ? "รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)" : "รหัสผ่าน (อย่างน้อย 8 ตัว)";
  ac("acct-pass").autocomplete = mode === "login" ? "current-password" : "new-password";
  ac("acct-go").textContent = { login: "เข้าสู่ระบบ", register: "สร้างบัญชี", recover: "ตั้งรหัสผ่านใหม่" }[mode];
  ac("acct-tabs").querySelectorAll("[data-am]").forEach(b => b.classList.toggle("on", b.dataset.am === mode));
}
ac("acct-tabs").addEventListener("click", e => { const b = e.target.closest("[data-am]"); if (b) acctSetMode(b.dataset.am); });
ac("acct-form").addEventListener("submit", async e => {
  e.preventDefault(); const btn = ac("acct-go"), u = ac("acct-name").value.trim().toLowerCase(), p = ac("acct-pass").value;
  if (!navigator.onLine) return toast("ต้องมีอินเทอร์เน็ตเพื่อเข้าสู่ระบบ");
  btn.disabled = true; ac("acct-msg").textContent = "";
  try {
    const body = { username: u, password: p, device: deviceName() };
    if (acctMode === "register") body.invite = ac("acct-invite").value.trim() || undefined;
    if (acctMode === "recover") body.recovery = ac("acct-rec").value;
    const j = await api(`/auth/${acctMode === "register" ? "register" : acctMode === "recover" ? "recover" : "login"}`, body);
    ac("acct-pass").value = ""; ac("acct-rec").value = "";
    if (j.recovery) showRecovery(j.recovery);
    await signedIn(j, acctMode === "register");
  } catch (err) { ac("acct-msg").textContent = err.message; }
  finally { btn.disabled = false; }
});
function showRecovery(code) {
  ac("acct-rcode").textContent = code; ac("acct-recbox").classList.remove("hidden");
  ac("acct-rcopy").onclick = async () => { try { await navigator.clipboard.writeText(code); toast("คัดลอกรหัสกู้คืนแล้ว"); } catch (_) { toast("คัดลอกไม่ได้ — จดรหัสไว้"); } };
  ac("acct-rdone").onclick = () => ac("acct-recbox").classList.add("hidden");
}
ac("acct-sync").onclick = async () => { listsAt = 0; await syncPull(); await syncPush(); toast(SY.m.err || "ซิงก์แล้ว"); };
ac("acct-logout").onclick = async () => {
  if (Object.keys(SY.m.dirty).length && !confirm("ยังมีข้อมูลที่ยังไม่ได้ซิงก์ — ออกจากระบบเลยหรือไม่? (ข้อมูลยังอยู่ในเครื่องนี้)")) return;
  try { await api("/auth/logout", {}); } catch (_) {}
  SY.m = { user: null, token: null, rev: 0, dirty: {}, last: 0, err: "" }; syncSave(); renderSync(); toast("ออกจากระบบแล้ว — ข้อมูลยังอยู่ในเครื่องนี้");
};
ac("acct-more").onclick = async () => {
  const p = ac("acct-panel"); p.classList.toggle("hidden"); if (p.classList.contains("hidden")) return;
  ac("acct-devs").innerHTML = ac("acct-bks").innerHTML = `<span class="text-slate-500 text-[11px]">กำลังโหลด…</span>`;
  try {
    const [me, bk] = await Promise.all([api("/auth/me"), api("/backups")]); const d8 = t => new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
    if (me.role) { SY.m.role = me.role; if (me.username) SY.m.user = me.username; syncSave(); renderSync(); }
    ac("acct-usage").textContent = `ใช้พื้นที่ ${(me.bytes / 1024).toFixed(0)} KB / 20 MB • ${me.items} รายการ • สมัครเมื่อ ${d8(me.created)}`;
    const dg = await idbGet("thv_diag"), kb = Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0) / 1024;
    ac("acct-usage").textContent += ` • ข้อมูลในเครื่อง ${kb.toFixed(0)} KB${dg ? ` • ⚠ พื้นที่เคยเต็มตอนบันทึก ล่าสุด ${d8(dg.at)}` : " • บันทึกลงเครื่องปกติ"}`;
    ac("acct-devs").innerHTML = me.devices.map(d => `<div class="flex justify-between text-[12px]"><span>${esc(d.device || "อุปกรณ์")}${d.current ? ' <span class="text-emerald-300">(เครื่องนี้)</span>' : ""}</span><span class="mono text-slate-400">${d8(d.last_seen)}</span></div>`).join("");
    ac("acct-bks").innerHTML = bk.backups.length ? bk.backups.map(b => `<div class="flex items-center justify-between gap-2 text-[12px]"><span class="mono">${d8(b.created)} ICT • ${(b.bytes / 1024).toFixed(0)} KB</span><button class="btn btn-sm" data-bk="${b.id}">กู้คืน</button></div>`).join("") : `<span class="text-[11.5px] text-slate-500">ยังไม่มี — ระบบสำรองให้อัตโนมัติวันละครั้งเมื่อมีการซิงก์</span>`;
  } catch (e) { ac("acct-devs").textContent = e.message; ac("acct-bks").textContent = ""; }
};
ac("acct-bks").addEventListener("click", async e => {
  const b = e.target.closest("[data-bk]"); if (!b) return;
  if (!confirm("กู้คืนข้อมูลจากชุดสำรองนี้? ข้อมูลปัจจุบันในทุกเครื่องจะถูกแทนที่ (ระบบสำรองสถานะปัจจุบันไว้ก่อน)")) return;
  try { await api("/backups/restore", { id: +b.dataset.bk }); SY.m.dirty = {}; SY.m.rev = 0; syncSave(); await syncPull(true); toast("กู้คืนข้อมูลแล้ว"); ac("acct-panel").classList.add("hidden"); } catch (err) { toast("กู้คืนไม่สำเร็จ: " + err.message); }
});
// saved routes / waypoints that are in a cloud backup (14 days) but no longer in the account
let lostItems = [];
function renderLost() {
  const box = ac("acct-lostbox"), n = lostItems.filter(x => !x.deleted).length; box.classList.remove("hidden");
  box.innerHTML = !lostItems.length ? `<p class="text-[12px] text-slate-400">ไม่พบเส้นทางหรือ Waypoint ที่หายไปในข้อมูลสำรอง</p>` :
    `<div class="flex items-center justify-between gap-2"><b class="text-[12.5px]">พบ ${lostItems.length} รายการที่ไม่มีในเครื่อง</b>${n > 1 ? `<button class="btn btn-sm btn-go shrink-0" data-lost="all">กู้คืนทั้งหมด</button>` : ""}</div>` +
    lostItems.map((x, i) => `<div class="flex items-center justify-between gap-2 text-[12px]"><span class="min-w-0 truncate">${x.k === K.routes ? `<span class="text-emerald-300">เส้นทาง</span> ${esc(x.item.name || "")}` : `<span class="text-cyan-300">◆</span> ${esc(x.item.id)}`} <span class="mono text-slate-500">${admDate(x.at)}${x.deleted ? " • เคยลบเอง" : ""}</span></span><button class="btn btn-sm shrink-0" data-lost="${i}">กู้คืน</button></div>`).join("");
}
ac("acct-lost").onclick = async () => {
  const b = ac("acct-lost"); b.disabled = true;
  try { listsAt = 0; await syncPull(); await syncPush(); const r = await api("/backups/lost"); lostItems = (r.items || []).filter(x => { const L = ListMerge.LISTS[x.k]; return L && !MLIST[x.k].get().some(y => L.id(y) === L.id(x.item)); }); renderLost(); }
  catch (e) { toast(navigator.onLine ? `ค้นหาไม่สำเร็จ: ${e.message}` : "ต้องมีอินเทอร์เน็ต"); } finally { b.disabled = false; }
};
ac("acct-lostbox").addEventListener("click", e => {
  const b = e.target.closest("[data-lost]"); if (!b) return;
  const pick = b.dataset.lost === "all" ? lostItems.filter(x => !x.deleted) : [lostItems[+b.dataset.lost]];
  for (const x of pick) MLIST[x.k].get().push(ListMerge.LISTS[x.k].stamp(x.item, Date.now() + 1));
  for (const k of new Set(pick.map(x => x.k))) saveList(k);
  lostItems = lostItems.filter(x => !pick.includes(x)); if (lostItems.length) renderLost(); else ac("acct-lostbox").classList.add("hidden"); toast(`กู้คืนแล้ว ${pick.length} รายการ`);
});
ac("acct-pw").onclick = async () => {
  const old = prompt("รหัสผ่านปัจจุบัน"); if (!old) return; const nw = prompt("รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)"); if (!nw) return;
  try { await api("/auth/password", { old, password: nw }); toast("เปลี่ยนรหัสผ่านแล้ว — เครื่องอื่นต้องเข้าสู่ระบบใหม่"); } catch (e) { toast(e.message); }
};
ac("acct-del").onclick = async () => {
  const pw = prompt(`ลบบัญชี ${SY.m.user} และข้อมูลบนคลาวด์ทั้งหมด (รวมข้อมูลสำรอง) — ไม่สามารถกู้คืนได้\nข้อมูลในเครื่องนี้ยังอยู่\n\nใส่รหัสผ่านเพื่อยืนยัน`); if (!pw) return;
  try { await api("/auth/delete", { password: pw }); SY.m = { user: null, token: null, rev: 0, dirty: {}, last: 0, err: "" }; syncSave(); renderSync(); toast("ลบบัญชีแล้ว"); } catch (e) { toast(e.message); }
};
// ---- admin: user management (server: /admin/* in sync.js; owner = SYNC_ADMIN secret or the oldest account)
const ADM = { d: null, open: null, filter: "all", log: false };
const ROLE_TH = { owner: "เจ้าของระบบ", admin: "ผู้ดูแล", user: "ผู้ใช้" };
// role + current username from the server (an admin may have renamed this account)
async function syncRole() {
  if (!SY.m.token || !navigator.onLine) return;
  try { const me = await api("/auth/me"); SY.m.role = me.role || "user"; if (me.username) SY.m.user = me.username; syncSave(); renderSync();
    if (isAdmin()) { ADM.d = await api("/admin/users"); ac("acct-admin-n").textContent = `(${ADM.d.stats.total} บัญชี)`; }
  } catch (_) {}
}
const isAdmin = () => !!SY.m.token && (SY.m.role === "owner" || SY.m.role === "admin");
const admDate = t => t ? new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" }) : "—";
function admAgo(t) {
  if (!t) return "ยังไม่เคย"; const m = (Date.now() - t) / 60e3;
  return m < 60 ? "เมื่อสักครู่" : m < 1440 ? `${Math.floor(m / 60)} ชม.ที่แล้ว` : m < 43200 ? `${Math.floor(m / 1440)} วันที่แล้ว` : admDate(t);
}
const admKB = b => b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
async function openAdmin() {
  ac("adm-sheet").classList.remove("hidden"); ac("adm-pw").classList.add("hidden"); lucide.createIcons();
  await admLoad();
}
function closeAdmin() { ac("adm-sheet").classList.add("hidden"); ADM.open = null; }
async function admLoad() {
  if (!ADM.d) ac("adm-list").innerHTML = `<span class="text-[12px] text-slate-500">กำลังโหลด…</span>`;
  try {
    ADM.d = await api("/admin/users");
    SY.m.role = ADM.d.me.role; syncSave(); renderSync();
    if (ADM.log || ac("adm-logbox").open) admLog();
  } catch (e) { ac("adm-list").innerHTML = `<p class="text-[12.5px] text-rose-300">${esc(e.message)}</p>`; ac("adm-stats").innerHTML = ""; if (/ผู้ดูแล/.test(e.message)) { SY.m.role = "user"; syncSave(); renderSync(); } return; }
  admRender();
}
function admRender() {
  const d = ADM.d; if (!d) return; const st = d.stats, mine = d.me.role;
  ac("acct-admin-n").textContent = `(${st.total} บัญชี)`;
  ac("adm-sub").textContent = `คุณ: ${d.me.username} • ${ROLE_TH[mine]}${st.invite ? " • สมัครต้องใช้รหัสเชิญ" : ""}`;
  const box = (n, t, c) => `<div class="adm-stat"><b${c ? ` class="${c}"` : ""}>${n}</b><span>${t}</span></div>`;
  ac("adm-stats").innerHTML = box(`${st.total}<small class="text-[11px] text-slate-500">/${st.max}</small>`, "บัญชีทั้งหมด") + box(st.active1, "ใช้งาน 24 ชม.") + box(st.active7, "ใช้งาน 7 วัน") + box(st.active30, "ใช้งาน 30 วัน") +
    box(st.new30, "สมัครใหม่ 30 วัน") + box(st.admins, "เจ้าของ/ผู้ดูแล", "!text-amber-300") + box(st.disabled, "ถูกระงับ", st.disabled ? "!text-rose-300" : "") + box(admKB(st.bytes), "พื้นที่ที่ใช้รวม", "!text-[16px]");
  const q = ac("adm-q").value.trim().toLowerCase();
  const list = d.users.filter(u => (ADM.filter === "all" || (ADM.filter === "admin" ? u.role !== "user" : u.disabled)) && (!q || u.username.includes(q) || (u.note || "").toLowerCase().includes(q)));
  ac("adm-list").innerHTML = list.length ? list.map(u => {
    const pills = (u.role !== "user" ? `<span class="pill pill-warn">${ROLE_TH[u.role]}</span>` : "") + (u.me ? `<span class="pill pill-info">คุณ</span>` : "") + (u.disabled ? `<span class="pill pill-stop">ระงับ</span>` : "") + (u.locked ? `<span class="pill pill-stop">ล็อก (ใส่รหัสผิด)</span>` : "");
    const can = !u.me && (u.role === "user" || mine === "owner") && u.role !== "owner";   // may suspend / delete / change role
    const canEdit = u.me || u.role === "user" || mine === "owner";
    const b = (a, t, ic, cls) => `<button class="btn btn-sm ${cls || ""}" data-aa="${a}" data-id="${u.id}"><i data-lucide="${ic}" class="w-3.5 h-3.5"></i>${t}</button>`;
    const acts = ADM.open !== u.id ? "" : !canEdit ? `<p class="text-[11.5px] text-slate-500 mt-2">เฉพาะเจ้าของระบบจัดการบัญชีผู้ดูแลได้</p>` : `<div class="adm-acts">` +
      b("rename", "แก้ชื่อผู้ใช้", "pencil") + b("note", "หมายเหตุ", "sticky-note") + b("password", "รีเซ็ตรหัสผ่าน", "key-round") + b("signout", u.me ? "ออกจากเครื่องอื่น" : "ออกจากทุกเครื่อง", "log-out") +
      (u.locked ? b("unlock", "ปลดล็อก", "lock-open") : "") +
      (can && mine === "owner" ? (u.role === "admin" ? b("role-user", "ถอดสิทธิ์ผู้ดูแล", "shield-off") : b("role-admin", "ตั้งเป็นผู้ดูแล", "shield-check")) : "") +
      (can ? (u.disabled ? b("enable", "เปิดใช้บัญชี", "circle-check", "btn-go") : b("disable", "ระงับบัญชี", "ban")) + b("delete", "ลบบัญชี", "trash-2", "btn-red") : "") + `</div>`;
    return `<div class="adm-u${u.disabled ? " off" : ""}${ADM.open === u.id ? " open" : ""}">
      <button class="w-full text-left" data-au="${u.id}" aria-expanded="${ADM.open === u.id}">
        <div class="flex items-center gap-1.5 flex-wrap"><b class="mono text-[14px] text-white">${esc(u.username)}</b>${pills}<i data-lucide="chevron-down" class="w-4 h-4 ml-auto text-slate-500"></i></div>
        <div class="text-[11.5px] text-slate-400 leading-snug">ใช้งานล่าสุด ${admAgo(u.last_active)} • สมัคร ${admDate(u.created)}</div>
        <div class="text-[11.5px] text-slate-500 leading-snug">${u.devices} อุปกรณ์ • ${admKB(u.bytes)} • ${u.items} รายการ • เที่ยวบิน ${u.flights} • สำรอง ${u.backups}</div>
        ${u.note ? `<div class="text-[11.5px] text-amber-200/90 leading-snug">📝 ${esc(u.note)}</div>` : ""}
      </button>${acts}</div>`;
  }).join("") : `<p class="text-[12.5px] text-slate-500">ไม่พบผู้ใช้</p>`;
  lucide.createIcons();
}
async function admLog() {
  ADM.log = true;
  try { const r = await api("/admin/log"); const d8 = t => new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
    ac("adm-log").innerHTML = r.log.length ? r.log.map(l => `<div class="text-[11.5px] leading-snug"><span class="mono text-slate-500">${d8(l.at)}</span> <b class="text-slate-300">${esc(l.admin)}</b> ${esc(l.action)} <span class="mono text-sky-300">${esc(l.target)}</span></div>`).join("") : `<span class="text-[11.5px] text-slate-500">ยังไม่มี</span>`;
  } catch (e) { ac("adm-log").textContent = e.message; }
}
async function admAction(id, a) {
  const u = ADM.d.users.find(x => x.id === id); if (!u) return; let body = { id, action: a }, msg = "";
  if (a === "rename") { const n = prompt(`ชื่อผู้ใช้ใหม่สำหรับ ${u.username}\n(a-z 0-9 . _ - ยาว 3–32 ตัว — ผู้ใช้ต้องใช้ชื่อใหม่ตอนเข้าสู่ระบบครั้งต่อไป)`, u.username); if (!n || n.trim().toLowerCase() === u.username) return; body.username = n.trim().toLowerCase(); msg = "เปลี่ยนชื่อแล้ว"; }
  else if (a === "note") { const n = prompt(`หมายเหตุสำหรับ ${u.username} (เห็นเฉพาะผู้ดูแล)`, u.note || ""); if (n == null) return; body.note = n.trim(); msg = "บันทึกหมายเหตุแล้ว"; }
  else if (a === "password") { if (!confirm(`รีเซ็ตรหัสผ่านของ ${u.username}?\nระบบจะสร้างรหัสชั่วคราวให้ส่งต่อให้ผู้ใช้ และออกจากระบบทุกเครื่องของผู้ใช้นี้`)) return; }
  else if (a === "signout") { if (!confirm(u.me ? "ออกจากระบบเครื่องอื่นทั้งหมดของคุณ (เครื่องนี้ยังอยู่)?" : `ออกจากระบบทุกเครื่องของ ${u.username}?`)) return; msg = "ออกจากระบบแล้ว"; }
  else if (a === "unlock") msg = "ปลดล็อกแล้ว";
  else if (a === "role-admin" || a === "role-user") { if (!confirm(a === "role-admin" ? `ตั้ง ${u.username} เป็นผู้ดูแล? ผู้ดูแลจัดการบัญชีผู้ใช้ทั่วไปได้ทั้งหมด` : `ถอดสิทธิ์ผู้ดูแลของ ${u.username}?`)) return; body = { id, action: "role", role: a === "role-admin" ? "admin" : "user" }; msg = "เปลี่ยนสิทธิ์แล้ว"; }
  else if (a === "disable") { if (!confirm(`ระงับบัญชี ${u.username}?\nผู้ใช้จะถูกออกจากระบบทุกเครื่องและเข้าสู่ระบบไม่ได้จนกว่าจะเปิดใช้ (ข้อมูลยังเก็บไว้)`)) return; msg = "ระงับบัญชีแล้ว"; }
  else if (a === "enable") msg = "เปิดใช้บัญชีแล้ว";
  else if (a === "delete") { const c = prompt(`ลบบัญชี ${u.username} และข้อมูลบนคลาวด์ทั้งหมด (รวมข้อมูลสำรอง ${u.backups} ชุด) — ไม่สามารถกู้คืนได้\nข้อมูลในเครื่องของผู้ใช้ยังอยู่\n\nพิมพ์ชื่อผู้ใช้ "${u.username}" เพื่อยืนยัน`); if (c == null) return; body.confirm = c.trim().toLowerCase(); msg = "ลบบัญชีแล้ว"; }
  try {
    const r = await api("/admin/user", body);
    if (r.password) { ac("adm-pw-t").innerHTML = `รหัสผ่านชั่วคราวของ <b class="mono">${esc(u.username)}</b> — ส่งให้ผู้ใช้ แล้วให้เปลี่ยนรหัสผ่านเองในหน้า “บัญชี → จัดการ” (แสดงครั้งเดียว)`; ac("adm-pw-code").textContent = r.password; ac("adm-pw").classList.remove("hidden"); ac("adm-pw").scrollIntoView({ block: "nearest" }); }
    if (msg) toast(msg); if (a === "delete") ADM.open = null;
    if (u.me && a === "rename") { SY.m.user = body.username; syncSave(); renderSync(); }
    await admLoad();
  } catch (e) { toast(e.message); }
}
ac("acct-admin").onclick = openAdmin;
ac("adm-reload").onclick = () => { admLoad(); toast("โหลดรายชื่อใหม่แล้ว"); };
ac("adm-q").addEventListener("input", admRender);
ac("adm-filter").addEventListener("click", e => { const b = e.target.closest("[data-af]"); if (!b) return; ADM.filter = b.dataset.af; ac("adm-filter").querySelectorAll("[data-af]").forEach(x => x.classList.toggle("on", x === b)); admRender(); });
ac("adm-logbox").addEventListener("toggle", () => { if (ac("adm-logbox").open) admLog(); });
ac("adm-pw-copy").onclick = async () => { try { await navigator.clipboard.writeText(ac("adm-pw-code").textContent); toast("คัดลอกรหัสชั่วคราวแล้ว"); } catch (_) { toast("คัดลอกไม่ได้ — จดรหัสไว้"); } };
ac("adm-pw-done").onclick = () => { ac("adm-pw").classList.add("hidden"); ac("adm-pw-code").textContent = ""; };
ac("adm-sheet").addEventListener("click", e => {
  if (e.target.closest("[data-close]")) return closeAdmin();
  const act = e.target.closest("[data-aa]"); if (act) return admAction(+act.dataset.id, act.dataset.aa);
  const row = e.target.closest("[data-au]"); if (row) { const id = +row.dataset.au; ADM.open = ADM.open === id ? null : id; admRender(); }
});
// flight log: deletions are synced as tombstones, tracks as their own items
function syncFlightDeleted(id) { const del = LS.get("thv8_flights_del", []); if (!del.includes(id)) { del.push(id); LS.set("thv8_flights_del", del.slice(-500)); } syncMark(`trk:${id}`); }
window.addEventListener("online", () => { syncPull(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncPull(); });
setInterval(() => { if (document.visibilityState === "visible") syncPull(); }, 60e3);
// is the account server deployed? (old Worker → 404): disable the form with a clear message instead of failing later
async function syncProbe() {
  if (SY.m.token || !navigator.onLine) return;
  try { const r = await fetch(SYNC_API + "/auth/me", { cache: "no-store" }); const ready = r.status === 401;
    ac("acct-go").disabled = !ready; ac("acct-msg").textContent = ready ? "" : "ระบบบัญชียังไม่เปิดใช้งานบนเซิร์ฟเวอร์ — ใช้งานแอปได้ตามปกติ ข้อมูลอยู่ในเครื่อง"; } catch (_) {}
}
acctSetMode("login"); renderSync(); if (SY.m.token) { setTimeout(syncPull, 1500); setTimeout(syncRole, 2500); setTimeout(() => loadLiveNotams(false), 3000); }
if (SY.m.token && state.notamLive) { rebuildNotams(); renderNotams(); renderMapMarkers(); renderBrief(); notamSetLabel(); }   // the boot render ran before SY existed else setTimeout(syncProbe, 2500);
