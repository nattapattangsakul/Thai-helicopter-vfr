// Downloads OpenStreetMap helipads/heliports and tall obstacles (masts, towers, chimneys, flares,
// wind turbines) for Thailand from Overpass and writes a compact data/osm-th.json.
// Runs weekly in the "Update OSM" GitHub Action — public Overpass is too slow/unreliable to query
// from phones, and a static file also works offline in flight.
//   node scripts/fetch-osm.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data/osm-th.json");
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const Q = `[out:json][timeout:600];area["ISO3166-1"="TH"][admin_level=2]->.th;
(nwr["aeroway"~"^(helipad|heliport)$"](area.th);
 node["man_made"~"^(mast|tower|communications_tower|chimney|flare)$"](area.th);
 way["man_made"~"^(chimney|communications_tower)$"](area.th);
 node["generator:source"="wind"](area.th););
out center tags qt;`;

async function query() {
  let last;
  for (let round = 0; round < 3; round++) for (const u of MIRRORS) {
    try {
      const r = await fetch(u, { method: "POST", body: "data=" + encodeURIComponent(Q), headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "thai-heli-vfr-efb/1.0 (github action)" }, signal: AbortSignal.timeout(660e3) });
      if (!r.ok) throw new Error(`${u} ${r.status}`);
      const d = await r.json();
      if (d.remark && /error/i.test(d.remark)) throw new Error(`${u} ${d.remark}`);
      console.log("source:", u); return d;
    } catch (e) { last = e; console.warn("!", e.message); await new Promise(res => setTimeout(res, 15e3)); }
  }
  throw last;
}

const d = await query();
const r5 = v => Math.round(v * 1e5) / 1e5;
const hFt = t => { const h = parseFloat(String(t.height || t["height:tip"] || "").replace(",", ".")); return isFinite(h) && h > 0 ? Math.round(h * 3.28084) : null; };
const TYPES = ["mast", "tower", "communications_tower", "chimney", "flare", "wind"];
const heli = [], obst = [];
for (const el of d.elements || []) {
  const t = el.tags || {}, lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  if (lat == null || lon == null) continue;
  if (/^(helipad|heliport)$/.test(t.aeroway || "")) {
    // [lat, lon, name, heliport?1:0, operator, ele(ft)|null, surface]
    const ele = parseFloat(t.ele); heli.push([r5(lat), r5(lon), String(t.ref || t.name || t["name:en"] || "").slice(0, 40), t.aeroway === "heliport" ? 1 : 0, String(t.operator || "").slice(0, 40), isFinite(ele) ? Math.round(ele * 3.28084) : null, t.surface || ""]);
  } else {
    // [lat, lon, height(ft)|null, type index, name]
    const ty = t["generator:source"] === "wind" ? 5 : Math.max(0, TYPES.indexOf(t.man_made));
    obst.push([r5(lat), r5(lon), hFt(t), ty, String(t.name || "").slice(0, 40)]);
  }
}
if (heli.length < 50 || obst.length < 500) throw new Error(`too few features (heli ${heli.length}, obst ${obst.length}) — refusing to publish`);
heli.sort((a, b) => a[0] - b[0] || a[1] - b[1]); obst.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const body = { source: "© OpenStreetMap contributors (ODbL) via Overpass API", osmBase: d.osm3s?.timestamp_osm_base || null, types: TYPES, heliFields: ["lat", "lon", "name", "heliport", "operator", "eleFt", "surface"], obstFields: ["lat", "lon", "heightFt", "type", "name"], heli, obst };
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
if (prev && JSON.stringify(prev.heli) === JSON.stringify(heli) && JSON.stringify(prev.obst) === JSON.stringify(obst)) { console.log(`unchanged: heli ${heli.length}, obst ${obst.length}`); process.exit(0); }
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ ...body, fetched: new Date().toISOString() }) + "\n");
console.log(`updated: heli ${heli.length}, obst ${obst.length}, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, OSM base ${body.osmBase}`);
