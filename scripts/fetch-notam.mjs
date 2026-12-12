// Downloads AEROTHAI's current "NOTAM LIST SERIES J" PDF (and the other series: A, C, G, H), parses it with the same parser the app
// uses (js/notam-parser.js) and writes data/notam-j.json, which the app's "อัปเดต NOTAM" button reads.
// AEROTHAI does not allow browsers on other sites to fetch the PDF (CORS), so this runs in the
// "Update NOTAM" GitHub Action and the result is published with the site.
//   node scripts/fetch-notam.mjs            (writes only when the list changed)
// Before writing, every series goes through scripts/lib/sanity.mjs: an abnormal result (count halved,
// dates or coordinates unreadable …) keeps the published series and the script exits 1 at the end,
// so the Action fails and GitHub sends a failure e-mail. FORCE_PUBLISH=1 publishes anyway.
// Env: SAVE_RAW=<dir> also saves each PDF and its extracted text (parser test fixtures, see
//      tests/README.md); DRY_RUN=1 writes nothing under data/.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { checkNotamSeries, reportProblems } from "./lib/sanity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = "https://www.aerothai.co.th/en/pilot/notam";
const OUT = path.join(ROOT, "data/notam-j.json");
const UA = { "User-Agent": "Mozilla/5.0 (compatible; thai-heli-vfr-notam/1.0)" };

if (!globalThis.NotamParser) vm.runInThisContext(fs.readFileSync(path.join(ROOT, "js/notam-parser.js"), "utf8"));
const { NotamParser } = globalThis;

async function get(url, type) {
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(`${r.status} ${url}`); return type === "buf" ? new Uint8Array(await r.arrayBuffer()) : await r.text(); }
    catch (e) { if (i === 3) throw e; await new Promise(res => setTimeout(res, 2000 * 2 ** i)); }
  }
}

export async function pdfText(data) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js takes over (detaches) the buffer it is given — pass a copy so the caller can still save it
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true, isEvalSupported: false }).promise; let txt = "";
  for (let i = 1; i <= doc.numPages; i++) {   // same line reconstruction as the in-app importer
    const c = await (await doc.getPage(i)).getTextContent(); let lastY = null;
    for (const it of c.items) { const y = it.transform ? it.transform[5] : null; if (lastY != null && y != null && Math.abs(y - lastY) > 2) txt += "\n"; else if (txt && !/\s$/.test(txt)) txt += " "; txt += it.str; if (it.hasEOL) txt += "\n"; lastY = y; }
    txt += "\n";
  }
  return txt;
}

// text of one "NOTAM LIST SERIES x" PDF → { list, cancelled, listDate, nil }
export function parseSeriesText(text) {
  const { list, cancelled } = NotamParser.parse(text), listDate = NotamParser.listDate(text);
  // a series can be legitimately empty: the list then says "NIL" under the FIR header
  const nil = !list.length && /\(ACC\/FIC\/COM CENTRE\)\)?\s*NIL\b/.test(text.replace(/\s+/g, " "));
  return { list, cancelled, listDate, nil };
}

async function main() {
  const SAVE = process.env.SAVE_RAW, DRY = process.env.DRY_RUN === "1";
  if (SAVE) fs.mkdirSync(SAVE, { recursive: true });
  const html = await get(PAGE);
  // every "NOTAM LIST SERIES x" PDF on the page (A, C, G, H, J …)
  const links = {};
  for (const m of html.matchAll(/href="([^"]*SERIES%20([A-Z])[^"]*\.pdf)"/gi)) { const k = m[2].toUpperCase(); if (!links[k]) links[k] = new URL(m[1], PAGE).href; }
  if (!links.J) throw new Error("SERIES J link not found on " + PAGE);

  async function series(k) {
    const buf = await get(links[k], "buf"), text = await pdfText(buf);
    if (SAVE) { fs.writeFileSync(path.join(SAVE, `series-${k}.pdf`), buf); fs.writeFileSync(path.join(SAVE, `series-${k}.txt`), text); }
    return { ...parseSeriesText(text), pdf: links[k] };
  }
  let abnormal = false;

  // ---- Series J → data/notam-j.json (format unchanged; older app versions read it) ----
  const J = await series("J");
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
  if (reportProblems("Series J", checkNotamSeries("J", J, prev, { coords: NotamParser.parseNotamCoords }))) abnormal = true;
  else {
    const same = prev && prev.listDate === J.listDate && JSON.stringify(prev.list) === JSON.stringify(J.list);
    if (same) console.log(`J unchanged: ${J.listDate} • ${J.list.length} NOTAMs`);
    else if (!DRY) {
      fs.mkdirSync(path.dirname(OUT), { recursive: true });
      fs.writeFileSync(OUT, JSON.stringify({ source: "AEROTHAI NOTAM LIST SERIES J", page: PAGE, pdf: J.pdf, listDate: J.listDate, fetched: new Date().toISOString(), count: J.list.length, cancelled: J.cancelled, list: J.list }, null, 1) + "\n");
      console.log(`J updated: ${J.listDate} • ${J.list.length} NOTAMs from ${J.pdf}`);
    } else console.log(`J (dry run): ${J.listDate} • ${J.list.length} NOTAMs`);
  }

  // ---- other series → data/notam-series.json ----
  const OUT2 = path.join(ROOT, "data/notam-series.json"), out2 = {};
  const prev2 = fs.existsSync(OUT2) ? JSON.parse(fs.readFileSync(OUT2, "utf8")) : null;
  for (const k of Object.keys(links).filter(k => k !== "J").sort()) {
    try {
      const s = await series(k);
      if (!s.list.length && !s.nil) { console.warn(`! Series ${k}: nothing parsed and no NIL — skipped`); continue; }
      if (reportProblems(`Series ${k}`, checkNotamSeries(k, s, prev2 && prev2.series && prev2.series[k], { coords: NotamParser.parseNotamCoords }))) { abnormal = true; continue; }   // previous copy is kept below
      out2[k] = { source: `AEROTHAI NOTAM LIST SERIES ${k}`, pdf: s.pdf, listDate: s.listDate, nil: s.nil, count: s.list.length, cancelled: s.cancelled, list: s.list };
      console.log(`Series ${k}: ${s.nil ? "NIL" : s.list.length + " NOTAMs"} • ${s.listDate}`);
    } catch (e) { console.warn(`! Series ${k}: ${e.message}`); }
  }
  const strip = o => JSON.stringify(Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, { listDate: v.listDate, nil: v.nil, list: v.list }])));
  // keep a series from the previous file if it failed or looked abnormal this time
  for (const [k, v] of Object.entries((prev2 && prev2.series) || {})) if (!out2[k]) out2[k] = v;
  if (prev2 && strip(prev2.series) === strip(out2)) console.log("other series unchanged");
  else if (Object.keys(out2).length && !DRY) {
    fs.writeFileSync(OUT2, JSON.stringify({ page: PAGE, fetched: new Date().toISOString(), series: out2 }, null, 1) + "\n");
    console.log("written data/notam-series.json:", Object.entries(out2).map(([k, v]) => `${k} ${v.nil ? "NIL" : v.count}`).join(", "));
  }
  if (abnormal) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
