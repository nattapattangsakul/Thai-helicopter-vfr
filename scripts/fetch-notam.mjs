// Downloads AEROTHAI's current "NOTAM LIST SERIES J" PDF (and the other series: A, C, G, H), parses it with the same parser the app
// uses (js/notam-parser.js) and writes data/notam-j.json, which the app's "อัปเดต NOTAM" button reads.
// AEROTHAI does not allow browsers on other sites to fetch the PDF (CORS), so this runs in the
// "Update NOTAM" GitHub Action and the result is published with the site.
//   node scripts/fetch-notam.mjs            (exit 0; writes only when the list changed)
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = "https://www.aerothai.co.th/en/pilot/notam";
const OUT = path.join(ROOT, "data/notam-j.json");
const UA = { "User-Agent": "Mozilla/5.0 (compatible; thai-heli-vfr-notam/1.0)" };

vm.runInThisContext(fs.readFileSync(path.join(ROOT, "js/notam-parser.js"), "utf8"));
const { NotamParser } = globalThis;

async function get(url, type) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return type === "buf" ? new Uint8Array(await r.arrayBuffer()) : await r.text(); }
    catch (e) { if (i === 3) throw e; await new Promise(res => setTimeout(res, 2000 * 2 ** i)); }
  }
}

async function pdfText(data) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false }).promise; let txt = "";
  for (let i = 1; i <= doc.numPages; i++) {   // same line reconstruction as the in-app importer
    const c = await (await doc.getPage(i)).getTextContent(); let lastY = null;
    for (const it of c.items) { const y = it.transform ? it.transform[5] : null; if (lastY != null && y != null && Math.abs(y - lastY) > 2) txt += "\n"; else if (txt && !/\s$/.test(txt)) txt += " "; txt += it.str; if (it.hasEOL) txt += "\n"; lastY = y; }
    txt += "\n";
  }
  return txt;
}

const html = await get(PAGE);
// every "NOTAM LIST SERIES x" PDF on the page (A, C, G, H, J …)
const links = {};
for (const m of html.matchAll(/href="([^"]*SERIES%20([A-Z])[^"]*\.pdf)"/gi)) { const k = m[2].toUpperCase(); if (!links[k]) links[k] = new URL(m[1], PAGE).href; }
if (!links.J) throw new Error("SERIES J link not found on " + PAGE);

async function series(k) {
  const text = await pdfText(await get(links[k], "buf"));
  const { list, cancelled } = NotamParser.parse(text), listDate = NotamParser.listDate(text);
  // a series can be legitimately empty: the list then says "NIL" under the FIR header
  const nil = !list.length && /\(ACC\/FIC\/COM CENTRE\)\)?\s*NIL\b/.test(text.replace(/\s+/g, " "));
  return { list, cancelled, listDate, nil, pdf: links[k] };
}

// ---- Series J → data/notam-j.json (format unchanged; older app versions read it) ----
const J = await series("J");
if (J.list.length < 5) throw new Error(`only ${J.list.length} Series J NOTAMs parsed — refusing to publish`);
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
const same = prev && prev.listDate === J.listDate && JSON.stringify(prev.list) === JSON.stringify(J.list);
if (same) console.log(`J unchanged: ${J.listDate} • ${J.list.length} NOTAMs`);
else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ source: "AEROTHAI NOTAM LIST SERIES J", page: PAGE, pdf: J.pdf, listDate: J.listDate, fetched: new Date().toISOString(), count: J.list.length, cancelled: J.cancelled, list: J.list }, null, 1) + "\n");
  console.log(`J updated: ${J.listDate} • ${J.list.length} NOTAMs from ${J.pdf}`);
}

// ---- other series → data/notam-series.json ----
const OUT2 = path.join(ROOT, "data/notam-series.json"), out2 = {};
for (const k of Object.keys(links).filter(k => k !== "J").sort()) {
  try {
    const s = await series(k);
    if (!s.list.length && !s.nil) { console.warn(`! Series ${k}: nothing parsed and no NIL — skipped`); continue; }
    out2[k] = { source: `AEROTHAI NOTAM LIST SERIES ${k}`, pdf: s.pdf, listDate: s.listDate, nil: s.nil, count: s.list.length, cancelled: s.cancelled, list: s.list };
    console.log(`Series ${k}: ${s.nil ? "NIL" : s.list.length + " NOTAMs"} • ${s.listDate}`);
  } catch (e) { console.warn(`! Series ${k}: ${e.message}`); }
}
const prev2 = fs.existsSync(OUT2) ? JSON.parse(fs.readFileSync(OUT2, "utf8")) : null;
const strip = o => JSON.stringify(Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, { listDate: v.listDate, nil: v.nil, list: v.list }])));
if (prev2 && strip(prev2.series) === strip(out2)) console.log("other series unchanged");
else if (Object.keys(out2).length) {
  // keep a series from the previous file if it failed this time
  for (const [k, v] of Object.entries((prev2 && prev2.series) || {})) if (!out2[k]) out2[k] = v;
  fs.writeFileSync(OUT2, JSON.stringify({ page: PAGE, fetched: new Date().toISOString(), series: out2 }, null, 1) + "\n");
  console.log("written data/notam-series.json:", Object.entries(out2).map(([k, v]) => `${k} ${v.nil ? "NIL" : v.count}`).join(", "));
}
