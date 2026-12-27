// Thailand's land borders and maritime limits from OpenStreetMap (ODbL, © OpenStreetMap contributors) → data/th-border.json
// Run by hand when an update is wanted: node scripts/fetch-border.mjs   (then npm run build)
// A border way is a member of both Thailand's admin_level 2 relation and a neighbour's (→ lines).
// Thailand's maritime ways — outer limit of the territorial sea and the sea borders — go to `sea`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "th-border.json");
const API = "https://api.openstreetmap.org/api/0.6/relation/", TH = 2067731;
const NB = { Myanmar: 50371, Laos: 49903, Cambodia: 49898, Malaysia: 2108121 };
const MIN_KM = { Myanmar: 2000, Laos: 1500, Cambodia: 650, Malaysia: 500 };   // refuse a broken / vandalised relation
const MIN_SEA_KM = 1800;
const EPS_M = 12;   // simplification tolerance

const get = async u => { const r = await fetch(API + u, { headers: { "User-Agent": "thai-heli-vfr-build" } }); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return (await r.json()).elements; };
const M = 111195, dist = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180)) * M;
function simplify(p, eps) {   // Douglas-Peucker, iterative; distance to the segment
  const keep = new Uint8Array(p.length), st = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  while (st.length) {
    const [i, j] = st.pop(), k = Math.cos(p[i][0] * Math.PI / 180), dx = (p[j][1] - p[i][1]) * k, dy = p[j][0] - p[i][0], L = dx * dx + dy * dy; let m = 0, at = -1;
    for (let n = i + 1; n < j; n++) { const x = (p[n][1] - p[i][1]) * k, y = p[n][0] - p[i][0], t = L ? Math.max(0, Math.min(1, (x * dx + y * dy) / L)) : 0, d = Math.hypot(x - t * dx, y - t * dy) * M; if (d > m) { m = d; at = n; } }
    if (m > eps) { keep[at] = 1; st.push([i, at], [at, j]); }
  }
  return p.filter((_, i) => keep[i]);
}

const full = await get(`${TH}/full.json`), nodes = new Map(), ways = new Map();
for (const e of full) { if (e.type === "node") nodes.set(e.id, [e.lat, e.lon]); else if (e.type === "way") ways.set(e.id, e); }
const mine = full.find(e => e.type === "relation" && e.id === TH).members.filter(m => m.type === "way").map(m => m.ref);
const segs = [], sea = mine.map(r => ways.get(r)).filter(w => w.tags?.maritime === "yes").map(w => w.nodes);
const lenKm = n => { let s = 0; for (let i = 1; i < n.length; i++) s += dist(nodes.get(n[i - 1]), nodes.get(n[i])) / 1000; return s; };
const seaKm = sea.reduce((s, n) => s + lenKm(n), 0);
console.log("sea", Math.round(seaKm), "km"); if (seaKm < MIN_SEA_KM) throw new Error(`sea: only ${Math.round(seaKm)} km — not written`);
for (const [name, id] of Object.entries(NB)) {
  const theirs = new Set((await get(`${id}.json`))[0].members.filter(m => m.type === "way").map(m => m.ref)); let km = 0;
  for (const ref of mine) { const w = ways.get(ref); if (!theirs.has(ref) || w.tags?.maritime === "yes") continue; segs.push(w.nodes); km += lenKm(w.nodes); }
  console.log(name, Math.round(km), "km"); if (km < MIN_KM[name]) throw new Error(`${name}: only ${Math.round(km)} km of border — not written`);
}
// join ways end to end, so the dash pattern runs on continuously
function join(segs) {
const lines = [], left = new Set(segs);
while (left.size) {
  let [c] = left; left.delete(c); c = [...c];
  for (let grew = true; grew;) { grew = false;
    for (const s of left) { const a = s[0], b = s.at(-1), h = c[0], t = c.at(-1);
      if (a === t) c.push(...s.slice(1)); else if (b === t) c.push(...s.slice(0, -1).reverse()); else if (b === h) c.unshift(...s.slice(0, -1)); else if (a === h) c.unshift(...s.slice(1).reverse()); else continue;
      left.delete(s); grew = true; } }
  lines.push(simplify(c.map(n => nodes.get(n)), EPS_M).map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]));
}
return lines;
}
const lines = join(segs), seaLines = join(sea);
// coarser copies for overview zooms: drawing all the points at every zoom freezes phones
const coarse = m => lines.map(l => simplify(l, m)), mid = coarse(80), low = coarse(500);
fs.writeFileSync(OUT, JSON.stringify({ source: "© OpenStreetMap contributors (ODbL, openstreetmap.org/copyright) — Thailand land borders with Myanmar, Laos, Cambodia and Malaysia (lines) and maritime limits (sea), simplified to ~12 m, [lat, lon]. Not an official boundary.", fetched: new Date().toISOString().slice(0, 10), lines, mid, low, sea: seaLines }) + "\n");
console.log("mid", mid.flat().length, "low", low.flat().length);
console.log(lines.length, "lines", seaLines.length, "sea", [...lines, ...seaLines].map(l => l.length).join(" "), "points,", Math.round(fs.statSync(OUT).size / 1024), "KB");
