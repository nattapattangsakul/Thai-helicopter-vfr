// Builds data/ad-freq.json — ATS communication frequencies of every aerodrome in AIP Thailand AD 2
// (section AD 2.18) for the AIRAC cycle in effect on the CAAT eAIP. Run daily by the "Update airspace"
// Action. An abnormal result keeps the published file and fails (FORCE_PUBLISH=1 to publish anyway).
//   node scripts/fetch-adfreq.mjs            → fetch from aip.caat.or.th
//   node scripts/fetch-adfreq.mjs <dir>      → parse saved VT-AD-2.<ICAO>-en-GB.html pages (offline test)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAd218 } from "./lib/ad-freq.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data/ad-freq.json");
const BASE = "https://aip.caat.or.th/";
const UA = { "User-Agent": "thai-heli-vfr-efb/1.0 (ad-freq)" };
async function get(url) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return await r.text(); }
    catch (e) { if (i === 3) throw e; await new Promise(res => setTimeout(res, 3000 * 2 ** i)); }
  }
}

let airac, pages = {};
if (process.argv[2]) {
  airac = "local";
  for (const f of fs.readdirSync(process.argv[2])) { const m = f.match(/^VT-AD-2\.([A-Z0-9]{4})-en-GB\.html$/); if (m) pages[m[1]] = fs.readFileSync(path.join(process.argv[2], f), "utf8"); }
} else {
  const idx = await get(BASE), today = new Date().toISOString().slice(0, 10);
  airac = [...new Set([...idx.matchAll(/href="(\d{4}-\d{2}-\d{2})-AIRAC\/html\/index-en-GB\.html"/g)].map(m => m[1]))].sort().filter(d => d <= today).pop();
  if (!airac) throw new Error("no effective AIRAC found");
  const dir = `${BASE}${airac}-AIRAC/html/eAIP/`, menu = await get(dir + "VT-menu-en-GB.html");
  const icaos = [...new Set([...menu.matchAll(/VT-AD-2\.([A-Z0-9]{4})-en-GB\.html/g)].map(m => m[1]))].sort();
  for (const ic of icaos) { try { pages[ic] = await get(`${dir}VT-AD-2.${ic}-en-GB.html`); } catch (e) { console.warn(`! ${ic}: ${e.message}`); } }
}

const ad = {}, missing = [];
for (const [ic, html] of Object.entries(pages)) { const rows = parseAd218(html); if (rows === null) missing.push(ic); else ad[ic] = rows; }
const withFreq = Object.values(ad).filter(r => r.length).length;
console.log(`AIRAC ${airac}: ${Object.keys(pages).length} AD 2 pages, ${withFreq} with frequencies${missing.length ? `, no AD 2.18 table: ${missing.join(" ")}` : ""}`);

// publish guard: the eAIP lists ~48 aerodromes, almost all with an AD 2.18 table
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null, prevN = prev ? Object.values(prev.ad).filter(r => r.length).length : 0;
const problems = [];
if (withFreq < 30) problems.push(`only ${withFreq} aerodromes with frequencies (expected ≥ 30)`);
if (prevN && withFreq < prevN * .8) problems.push(`aerodromes with frequencies dropped ${prevN} → ${withFreq}`);
if (!process.argv[2] && problems.length && !process.env.FORCE_PUBLISH) { problems.forEach(p => console.log(`::error::ad-freq: ${p}`)); console.log("Kept the published data/ad-freq.json"); process.exit(1); }

const out = { airac, source: "AIP Thailand AD 2.18 ATS communication facilities (CAAT eAIP)", url: airac === "local" ? "" : `${BASE}${airac}-AIRAC/html/index-en-GB.html`, ad: Object.fromEntries(Object.entries(ad).sort()) };
if (prev && JSON.stringify(prev.ad) === JSON.stringify(out.ad) && prev.airac === out.airac) { console.log("No change"); process.exit(0); }
if (!process.argv[2]) fs.writeFileSync(OUT, JSON.stringify(out) + "\n");
else console.log(JSON.stringify(out).slice(0, 300));
