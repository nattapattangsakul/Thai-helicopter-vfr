// Builds data/airspace-th.json — Prohibited / Restricted / Danger areas and Temporary Reserved
// Areas from AIP Thailand ENR 5.1 (CAAT eAIP, the AIRAC cycle currently in effect).
//   node scripts/fetch-airspace.mjs            (fetch the effective AIRAC from aip.caat.or.th)
//   node scripts/fetch-airspace.mjs file.html  (parse a saved ENR 5.1 page, for testing)
// Run daily by the "Update airspace" GitHub Action; writes only when the data changed.
// Before writing, the result goes through scripts/lib/sanity.mjs: an abnormal result (many areas lost,
// shapes or limits unreadable …) keeps the published file and exits 1, so the Action fails and GitHub
// sends a failure e-mail. FORCE_PUBLISH=1 publishes anyway.
// Env: SAVE_RAW=<dir> also saves the ENR 5.1 / 5.2 / 5.3 / 5.5 pages (parser test fixtures, see
//      tests/README.md); DRY_RUN=1 writes nothing under data/.
//
// Geometry is rebuilt from the textual description: point lists, circles, semi-circles and arcs
// (centre/radius/direction as published). Segments that follow a national border, coastline or the
// FIR boundary are drawn as a straight line and the area is flagged "approx" — the app says so.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkAirspace, reportProblems } from "./lib/sanity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data/airspace-th.json");
const BASE = "https://aip.caat.or.th/";
const UA = { "User-Agent": "thai-heli-vfr-efb/1.0 (airspace)" };

async function get(url) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return await r.text(); }
    catch (e) { if (i === 3) throw e; await new Promise(res => setTimeout(res, 3000 * 2 ** i)); }
  }
}

// ---------- geo helpers ----------
const R_NM = 3440.065, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
function brg(a, b) { const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0])), x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1])); return (deg(Math.atan2(y, x)) + 360) % 360; }
function dist(a, b) { const d1 = rad(b[0] - a[0]), d2 = rad(b[1] - a[1]), h = Math.sin(d1 / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(d2 / 2) ** 2; return 2 * R_NM * Math.asin(Math.sqrt(h)); }
function dest(c, b, d) { const dr = d / R_NM, la = rad(c[0]), lo = rad(c[1]), br = rad(b); const la2 = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(br)); const lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(la), Math.cos(dr) - Math.sin(la) * Math.sin(la2)); return [deg(la2), deg(lo2)]; }
function arcPts(c, r, b1, b2, dir, r2 = r) {   // dir: 1 clockwise, -1 counter-clockwise; radius r → r2 along the sweep
  let sweep = ((b2 - b1) * dir + 720) % 360; if (sweep < .01) sweep = 360;
  const n = Math.max(2, Math.ceil(sweep / 4)), out = [];
  for (let i = 0; i <= n; i++) out.push(dest(c, (b1 + dir * sweep * i / n + 360) % 360, r + (r2 - r) * i / n));
  return out;
}
// does a closed ring cross itself? (segment intersection test, lon/lat as plane — fine at these sizes)
function selfIntersects(ring) {
  const seg = (p, q, r, s) => { const o = (a, b, c) => Math.sign((b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1])); return o(p, q, r) !== o(p, q, s) && o(r, s, p) !== o(r, s, q); };
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; if (seg(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true; }
  return false;
}
function hull(pts) {   // convex hull (monotone chain) of [lat,lon] points, closed
  const P = [...pts].sort((a, b) => a[1] - b[1] || a[0] - b[0]), cr = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
  const lo = [], up = []; for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1)); h.push(h[0]); return h;
}
const r5 = v => Math.round(v * 1e5) / 1e5;
// Thailand mainland outline (Natural Earth 1:10m, public domain) — used where the AIP says
// "follow the border / boundary / coastline": the outline is traced between the two points.
const OUTLINE = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/data/th-outline.json"), "utf8")).ring;
function nearestIdx(p) { let bi = -1, bd = Infinity; OUTLINE.forEach((q, i) => { const d = dist(p, q); if (d < bd) { bd = d; bi = i; } }); return { i: bi, d: bd }; }
function followOutline(a, b) {   // points strictly between a and b along the outline (shorter way round), or null
  const A = nearestIdx(a), B = nearestIdx(b), n = OUTLINE.length - 1;   // ring is closed (last = first)
  if (A.d > 8 || B.d > 8 || A.i === B.i) return null;
  const walk = step => { const out = []; let len = 0; for (let i = A.i; ; i = (i + step + n) % n) { out.push(OUTLINE[i]); if (out.length > 1) len += dist(out[out.length - 2], out[out.length - 1]); if (i === B.i) break; } return { out, len }; };
  const f = walk(1), r = walk(-1);
  return (f.len <= r.len ? f : r).out.filter(p => dist(p, a) > .5 && dist(p, b) > .5);   // avoid overshoot loops at the ends
}

// ---------- text helpers ----------
const COORD = /(\d{4,6}(?:\.\d+)?)\s*([NS])\s*(\d{5,7}(?:\.\d+)?)\s*([EW])/g;
function dm(s, degDigits) {   // DDMM[SS][.s] → decimal degrees
  const [ip, fp = ""] = s.split("."), d = +ip.slice(0, degDigits), m = +ip.slice(degDigits, degDigits + 2), sec = ip.length > degDigits + 2 ? +(ip.slice(degDigits + 2) + (fp ? "." + fp : "")) : 0;
  const min = ip.length > degDigits + 2 ? m : +(ip.slice(degDigits) + (fp ? "." + fp : ""));
  return d + min / 60 + sec / 3600;
}
function coord(m) { const la = dm(m[1], 2) * (m[2] === "S" ? -1 : 1), lo = dm(m[3], 3) * (m[4] === "W" ? -1 : 1); return [la, lo]; }
const strip = h => h.replace(/<span class="SD"[^>]*>([^<]*)<\/span><span class="sdParams"[^>]*>[^<]*<\/span>/g, "$1")
  .replace(/<span class="sdParams"[^>]*>[^<]*<\/span>/g, "").replace(/<br\s*\/?>/g, "\n").replace(/<\/(p|div)>/g, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/T[A-Z_]+;[A-Z_]+;\d+/g, "").replace(/;;/g, " ").replace(/[ \t\r]+/g, " ").replace(/\n\s*/g, "\n").trim();
const oneLine = s => s.replace(/\s+/g, " ").trim();

// ---------- vertical limits ----------
function level(txt) {
  const t = oneLine(txt).toUpperCase();
  if (!t) return { txt: "", ft: null };
  if (/UNL/.test(t)) return { txt: "UNL", ft: 99999 };
  if (/\b(GND|SFC|MSL)\b/.test(t) && !/\d/.test(t)) return { txt: t.match(/\b(GND|SFC|MSL)\b/)[1], ft: 0 };
  const fl = t.match(/FL\s*(\d{2,3})/); if (fl) return { txt: `FL${fl[1]}`, ft: +fl[1] * 100 };
  const n = t.match(/(\d[\d\s,]*\d|\d)\s*(FT|M)?\b/); if (n) { const v = +n[1].replace(/[\s,]/g, ""), ft = n[2] === "M" ? Math.round(v * 3.28084) : v; return { txt: `${v.toLocaleString("en-US")} ft ${/AGL/.test(t) ? "AGL" : "AMSL"}`, ft, agl: /AGL/.test(t) }; }
  return { txt: t, ft: null };
}

// ---------- geometry ----------
function buildGeom(desc, navaids) {
  const notes = [], text = oneLine(desc);
  let approx = false;
  const ex = text.match(/\bExclud\w*\b.*$/i); if (ex) notes.push(ex[0].replace(/\s*\.\s*$/, ""));
  const body = ex ? text.slice(0, ex.index) : text;
  // coordinates and their roles
  const all = [...body.matchAll(COORD)].map(m => ({ i: m.index, end: m.index + m[0].length, p: coord(m), paren: body[m.index - 1] === "(" || /\(\s*$/.test(body.slice(Math.max(0, m.index - 2), m.index)) }));
  const ctrOf = (s, e) => { const c = all.find(x => x.paren && x.i >= s && x.i < e); if (c) return c.p; const nm = body.slice(s, e).match(/\b([A-Z]{3})\s+(?:D?VOR(?:\/DME)?|TACAN|NDB)\b/); return nm && navaids[nm[1]] || null; };
  const radOf = s => { const m = s.match(/(\d+(?:\.\d+)?)\s*NM/); return m ? +m[1] : null; };
  const dirOf = s => /counter\s*-?\s*clockwise|anti\s*-?\s*clockwise/i.test(s) ? -1 : /clockwise/i.test(s) ? 1 : 0;
  const verts = all.filter(x => !x.paren);
  // circle / semi-circle
  if (/\bcircle\b/i.test(body) && !/arc/i.test(body.replace(/semi-circle/i, ""))) {
    const r = radOf(body), c = all[0] && all[0].p; if (!r || !c) return null;
    const semi = body.match(/semi-circle.*?from\s*(\d+)\s*°?\s*to\s*(\d+)/i);
    if (semi) { const pts = arcPts(c, r, +semi[1], +semi[2], 1); return { ring: [...pts, pts[0]], approx, notes, kind: "semicircle" }; }
    const pts = arcPts(c, r, 0, 360, 1); return { ring: pts, approx, notes, kind: "circle", center: c, radius: r };
  }
  if (verts.length < 2) return null;
  // default arc declared before the first vertex ("Area bounded by 20 NM arc from KRT TACAN (...) beginning at point")
  const pre = body.slice(0, verts[0].i), defArc = /arc/i.test(pre) ? { c: ctrOf(0, verts[0].i), r: radOf(pre), dir: dirOf(pre) } : null;
  const ring = [];
  const connect = (a, b, gap, s, e) => {   // append points after a, up to (not including) b
    if (/\barc\b/i.test(gap)) {
      const c = ctrOf(s, e) || (defArc && defArc.c), r = radOf(gap) || (defArc && defArc.r); let dir = dirOf(gap) || (defArc && defArc.dir) || 0;
      if (!c || !r) { approx = true; notes.push("arc drawn as straight line (centre/radius not found)"); return; }
      const b1 = brg(c, a), b2 = brg(c, b), ra = dist(c, a), rb = dist(c, b);
      if (!dir) { const cw = (b2 - b1 + 360) % 360; dir = cw <= 180 ? 1 : -1; }
      // the arc passes through the published end points (their distance from the centre can differ
      // slightly from the stated radius); radius blends from one end to the other
      // an end point far from the circle (e.g. "…then along the arc to the starting point" from a vertex
      // 58 NM away): join it radially to the published circle, and flag the area as approximate
      const farA = Math.abs(ra - r) > 2, farB = Math.abs(rb - r) > 2;
      if (farA || farB) { approx = true; notes.push(`joined to the published ${r} NM arc by a straight line (end point not on the arc)`); }
      const pts = arcPts(c, farA ? r : ra, b1, b2, dir, farB ? r : rb);
      (farA ? pts : pts.slice(1)).slice(0, farB ? undefined : -1).forEach(p => ring.push(p));
      return;
    }
    if (/\b(follow|along)\b/i.test(gap) && /border|boundary|coast/i.test(gap)) {
      approx = true; const w = /coast/i.test(gap) ? "coastline" : /FIR/i.test(gap) ? "FIR boundary" : "national border", path = followOutline(a, b);
      if (path) { path.forEach(p => ring.push(p)); const t = `segment along ${w} traced from the Natural Earth outline of Thailand (approximate)`; if (!notes.includes(t)) notes.push(t); }
      else { const t = `segment along ${w} drawn as straight line`; if (!notes.includes(t)) notes.push(t); }
    }
  };
  for (let k = 0; k < verts.length; k++) {
    const v = verts[k]; ring.push(v.p);
    const nxt = verts[k + 1];
    if (nxt) connect(v.p, nxt.p, body.slice(v.end, nxt.i), v.end, nxt.i);
    else { const tail = body.slice(v.end); if (/starting point|arc|border|boundary|coast/i.test(tail)) connect(v.p, verts[0].p, tail, v.end, body.length); }
  }
  const f = ring[0], l = ring[ring.length - 1]; if (dist(f, l) > .01) ring.push(f);
  // a few areas list straight-edged corners in crossed order (bow-tie) — draw the enclosing polygon
  if (selfIntersects(ring) && !/\barc\b/i.test(body) && ring.length === verts.length + 1 && verts.length <= 6) { notes.push("vertex order in the AIP crosses itself — drawn as the enclosing polygon"); approx = true; return { ring: hull(ring.slice(0, -1)), approx, notes, kind: "polygon" }; }
  if (selfIntersects(ring) && !notes.some(n => /traced/.test(n))) { approx = true; notes.push("outline crosses itself — check against the AIP chart"); }
  return { ring, approx, notes, kind: "polygon" };
}

// ---------- page parsing ----------
export function parseEnr51(html) {
  const allRows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => m[1]);
  // navaid positions quoted anywhere in the section: "BKK VOR/DME (135336.8N 1003546.3E)"
  const navaids = {}, flat = oneLine(strip(html));
  for (const m of flat.matchAll(/\b([A-Z]{3})\s+(?:D?VOR(?:\/DME)?|TACAN|NDB)\s*\((\d{4,6}(?:\.\d+)?\s*[NS]\s*\d{5,7}(?:\.\d+)?\s*[EW])\)/g)) { const c = [...m[2].matchAll(COORD)][0]; if (c) navaids[m[1]] = coord(c); }
  const areas = [], problems = [];
  let prev = null;
  const rem2 = rem => { const t = oneLine(rem), get = k => { const m = t.match(new RegExp(k + "\\s*:\\s*(.*?)(?=\\s*(?:Type of restriction|Nature of hazard(?:/activity|, activity)?|Time of a(?:c|ci)tivity|Permission to entry|Inflight information|Contact agency|Planned activation)\\b|$)", "i")); return m ? m[1].trim() : ""; };
    return { amc: /AMC\s*-?\s*Manageable/i.test(t), activity: get("Time of a(?:c|ci)tivity"), restriction: get("Type of restriction"), hazard: get("Nature of hazard(?:/activity|, activity)?"), entry: get("Permission to entry"), inflight: get("Inflight information"), contact: get("Contact agency"), remarks: t.slice(0, 900) }; };
  const NAME_END = /\s*(?:Area bounded|Area\s*\d+\b|Circle of|A circle|A semi-circle|Beginning at)/i;
  for (const row of allRows) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => strip(m[1]));
    if (cells.length < 2) continue;
    const c1 = cells[0], t1 = oneLine(c1);
    if (!/\d{4,6}(?:\.\d+)?\s*[NS]\s*\d{5,7}/.test(t1)) continue;   // no geometry in this row
    const tag = (row.match(/<span class="SD"[^>]*>([^<]*)<\/span><span class="sdParams"[^>]*>TAIRSPACE;CODE_ID/) || [])[1] || "";
    const tagCode = tag.replace(/\s+/g, "").match(/^VT(TRA|P|R|D)(\w+)$/), txtCode = t1.match(/^VT\s?(TRA|P|R|D)\s?(\d+[A-Z]?)\b/);
    let code = txtCode && (!tagCode || (txtCode[1] === tagCode[1] && txtCode[2].startsWith(tagCode[2]))) ? txtCode : tagCode;   // text wins when it is longer ("VTD30W" vs tag "VTD30")
    let base;
    if (code) { const nm = t1.replace(/^VT\s?(?:TRA|P|R|D)\s?\d+\w*\s*/, "").split(NAME_END)[0].trim();
      base = { id: `VT ${code[1]}${code[2]}`, type: code[1], name: nm, sub: (nm.match(/\(([^)]*Area[^)]*)\)/i) || [])[1] || null }; }
    else if (/AREA WITHIN (VT\s?[PRD]\s?\d+\w*)/i.test(t1)) { const w = t1.match(/AREA WITHIN (VT\s?([PRD])\s?(\d+\w*))/i);
      base = { id: `VT ${w[2]}${w[3]}`, type: w[2].toUpperCase(), name: t1.split(NAME_END)[0].trim(), sub: "civil training area" }; }
    else if (prev && /^(Area\s*\d+|Beginning)/i.test(t1)) base = { ...prev.base, sub: null };
    else { problems.push(`row not recognised: ${t1.slice(0, 60)}`); continue; }
    const lim = cells[1] ? oneLine(cells[1]) : "", r = cells.length >= 3 && cells[2].trim() ? rem2(cells[2]) : prev && prev.base.id === base.id ? prev.rem : rem2("");
    // a cell can hold several polygons ("Area 1 ... Area 2 ...")
    const parts = c1.split(/(?=\bArea\s*\d+\b)/i).filter(x => /\d{4,6}(?:\.\d+)?\s*[NS]\s*\d{5,7}/.test(x));
    for (const part of parts) {
      const pnum = (part.match(/^\s*Area\s*(\d+)/i) || [])[1] || (parts.length === 1 ? (t1.match(/\bArea\s*(\d+)\b/i) || [])[1] : null) || null;
      const [upTxt, loTxt] = lim.split(/\s+\/\s+|\s*\/\s*(?=GND|SFC|MSL|\d|FL|ALT)/i);
      const geom = buildGeom(part, navaids);
      const a = { id: base.id, type: base.type, name: base.name, part: [base.sub, pnum && `Area ${pnum}`].filter(Boolean).join(" ") || null,
        upper: level(upTxt || ""), lower: level(loTxt || ""), ...r, desc: oneLine(part).slice(0, 1500) };
      if (!geom) { problems.push(`${a.id} ${a.part || ""}: geometry not parsed`); a.ring = null; a.approx = true; a.notes = ["geometry could not be parsed — see AIP"]; }
      else { a.ring = geom.ring.map(p => [r5(p[0]), r5(p[1])]); a.approx = geom.approx; a.notes = geom.notes; a.kind = geom.kind; if (geom.center) { a.center = geom.center.map(r5); a.radius = geom.radius; } }
      if (a.ring && a.ring.some(p => p[0] < 4 || p[0] > 22 || p[1] < 95 || p[1] > 109)) { problems.push(`${a.id}: point outside Thailand region`); a.approx = true; a.notes.push("check geometry against AIP"); }
      areas.push(a);
    }
    prev = { base, rem: r };
  }
  return { areas, problems, navaids };
}

// ---------- ENR 5.2: Thailand Air Defence Identification Zone (TADIZ) ----------
// Text: start on the Thai border at 10°N, along the land borders (Myanmar, Laos, Cambodia) to the coast
// 11°39'N 102°55'E, then Gulf of Thailand EEZ points, westward along the Thai–Malaysia border, Andaman EEZ
// points, then back along the border to the start. Sea points are used as published; land-border
// segments are traced from the Natural Earth outline (approximate).
const DMS = /(\d{1,3})\s*°\s*(\d{1,2})\s*'\s*(?:\.(\d+))?\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:''|"|″))?\s*([NSEW])/g;
function dmsPairs(t) {
  const v = [...t.matchAll(DMS)].map(m => ({ i: m.index, h: m[5], d: +m[1] + (+m[2] + (m[3] ? +("0." + m[3]) : 0)) / 60 + (m[4] ? +m[4] / 3600 : 0) }));
  const out = []; for (let k = 0; k < v.length - 1; k++) if (/[NS]/.test(v[k].h) && /[EW]/.test(v[k + 1].h)) { out.push({ i: v[k].i, p: [v[k].d * (v[k].h === "S" ? -1 : 1), v[k + 1].d * (v[k + 1].h === "W" ? -1 : 1)] }); k++; }
  return out;
}
function walkOutline(ia, ib, step) { const n = OUTLINE.length - 1, out = []; for (let i = ia; ; i = (i + step + n) % n) { out.push(OUTLINE[i]); if (i === ib) break; } return out; }
export function parseTadiz(html) {
  const t = oneLine(strip(html)), s0 = t.indexOf("The sequence of geographic coordinates"), s1 = t.indexOf("2.2", s0);
  if (s0 < 0 || s1 < 0) return null;
  const seq = t.slice(s0, s1), split = seq.search(/westward along the national border between the Kingdom of Thailand and Malaysia/i);
  const startLat = (seq.match(/starting on the Thai border at\s*(\d{1,2})\s*°\s*(\d{1,2})\s*'\s*(\d{1,2})?/) || []);
  const pts = dmsPairs(seq); if (pts.length < 20 || split < 0 || !startLat.length) return null;
  const gulf = pts.filter(p => p.i < split).map(p => p.p), anda = pts.filter(p => p.i > split).map(p => p.p);
  const lat0 = +startLat[1] + +startLat[2] / 60 + (+startLat[3] || 0) / 3600;
  // start: the outline vertex at ~lat0 on the western (Myanmar/Andaman) side
  let i0 = -1, bl = Infinity; OUTLINE.forEach((q, i) => { if (Math.abs(q[0] - lat0) < .06 && q[1] < bl) { bl = q[1]; i0 = i; } });   // westernmost = Myanmar border (Kra river)
  const iG = nearestIdx(gulf[0]).i, viaNorth = path => path.some(q => q[0] > 20);   // the land-border way passes the far north
  const f = walkOutline(i0, iG, 1), b = walkOutline(i0, iG, -1), land = viaNorth(f) ? f : b;
  const m1 = nearestIdx(gulf[gulf.length - 1]).i, m2 = nearestIdx(anda[0]).i, mf = walkOutline(m1, m2, 1), mb = walkOutline(m1, m2, -1), my = (mf.length < mb.length ? mf : mb);
  const ring = [...land, ...gulf, ...my, ...anda, OUTLINE[i0]].map(p => [r5(p[0]), r5(p[1])]);
  const rules = oneLine(t.slice(s1, t.indexOf("2.6", s1) > 0 ? t.indexOf("2.6", s1) : s1 + 1200));
  return { id: "TADIZ", name: "Thailand Air Defence Identification Zone", ring, approx: true, gulfPts: gulf.length, andamanPts: anda.length,
    notes: ["sea boundary points as published in ENR 5.2; land-border and Thai–Malaysia border segments traced from the Natural Earth outline of Thailand (approximate)"], rules };
}

// ---------- main ----------
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let html, airac, url, html52 = "", html53 = "", html55 = "";
  if (process.argv[2]) { html = fs.readFileSync(process.argv[2], "utf8"); airac = "local"; url = process.argv[2]; if (process.argv[3]) html52 = fs.readFileSync(process.argv[3], "utf8"); if (process.argv[4]) html53 = fs.readFileSync(process.argv[4], "utf8"); if (process.argv[5]) html55 = fs.readFileSync(process.argv[5], "utf8"); }
  else {
    const idx = await get(BASE), today = new Date().toISOString().slice(0, 10);
    const cycles = [...new Set([...idx.matchAll(/href="(\d{4}-\d{2}-\d{2})-AIRAC\/html\/index-en-GB\.html"/g)].map(m => m[1]))].sort();
    airac = cycles.filter(d => d <= today).pop(); if (!airac) throw new Error("no effective AIRAC found");
    url = `${BASE}${airac}-AIRAC/html/eAIP/VT-ENR-5.1-en-GB.html`; html = await get(url);
    try { html52 = await get(`${BASE}${airac}-AIRAC/html/eAIP/VT-ENR-5.2-en-GB.html`); } catch (e) { console.warn("! ENR 5.2 not available:", e.message); }
    try { html53 = await get(`${BASE}${airac}-AIRAC/html/eAIP/VT-ENR-5.3-en-GB.html`); html55 = await get(`${BASE}${airac}-AIRAC/html/eAIP/VT-ENR-5.5-en-GB.html`); } catch (e) { console.warn("! ENR 5.3/5.5 not available:", e.message); }
  }
  if (process.env.SAVE_RAW) {
    const dir = process.env.SAVE_RAW; fs.mkdirSync(dir, { recursive: true });
    for (const [f, h] of [["enr-5.1.html", html], ["enr-5.2.html", html52], ["enr-5.3.html", html53], ["enr-5.5.html", html55]]) if (h) fs.writeFileSync(path.join(dir, f), h);
    fs.writeFileSync(path.join(dir, "source.json"), JSON.stringify({ airac, url, saved: new Date().toISOString() }, null, 1) + "\n");
  }
  const { areas, problems } = parseEnr51(html);
  const geomOk = areas.filter(a => a.ring).length;
  console.log(`AIRAC ${airac}: ${areas.length} areas (${geomOk} with geometry, ${areas.filter(a => a.approx).length} approximate)`);
  problems.forEach(p => console.warn("!", p));
  const tadiz = html52 ? parseTadiz(html52) : null;
  console.log(tadiz ? `TADIZ: ${tadiz.ring.length} points (gulf ${tadiz.gulfPts}, andaman ${tadiz.andamanPts})` : "! TADIZ not parsed");
  const nil = h => h ? /\bNIL\b/.test(oneLine(strip(h)).slice(0, 400)) : null;   // ENR 5.3 / 5.5 currently "NIL (not applicable)"
  const enr5 = { militaryExerciseByNotam: html52 ? /Military Exercise Areas will be notified by NOTAM or AIP-Supplement/i.test(oneLine(strip(html52))) : null, enr53Nil: nil(html53), enr55Nil: nil(html55) };
  const body = { source: "AIP Thailand ENR 5.1 / 5.2 — CAAT eAIP", airac, url, areas, tadiz, enr5 };
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
  if (reportProblems(`Airspace AIRAC ${airac}`, checkAirspace(body, prev))) process.exit(1);
  if (process.env.DRY_RUN === "1") { console.log("dry run — nothing written"); process.exit(0); }
  if (prev && prev.airac === airac && JSON.stringify(prev.areas) === JSON.stringify(areas) && JSON.stringify(prev.tadiz) === JSON.stringify(tadiz) && JSON.stringify(prev.enr5) === JSON.stringify(enr5)) { console.log("unchanged"); process.exit(0); }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ ...body, fetched: new Date().toISOString() }) + "\n");
  console.log(`written ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}
