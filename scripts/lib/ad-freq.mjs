// Parser for AIP Thailand AD 2.18 "ATS communication facilities" tables (CAAT eAIP, one HTML page per
// aerodrome: VT-AD-2.<ICAO>-en-GB.html). Used by scripts/fetch-adfreq.mjs → data/ad-freq.json. Pure, no I/O.

const ent = s => s.replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const text = h => ent(h.replace(/<[^>]+>/g, " ")).replace(/\bT[A-Z_]+;[A-Z_]+;\d+\b/g, "").replace(/[\s\u00a0]+/g, " ").trim();   // eAIP editor tags like "TFREQUENCY;VAL_FREQ_TRANS;597"
// "*" right after a number ("121.5 * MHZ") marks that number; after the unit it marks the next one
// ("120.75 MHZ * 121.5 MHZ"); "1)" footnotes follow their frequency.
const FREQ = /(\*\s*)?(?:USB\s*)?(\d{1,5}(?:\.\d{1,3})?)\s*(\*)?\s*(MHZ|KHZ)?\s*(\d\))?/gi;
const isFreqCell = c => /\d+(?:\.\d+)?\s*(?:MHZ|KHZ)/i.test(c);

// "119.4 MHz / 274.5 MHz 121.5 MHz 1)" → [{ f: "119.4", band: "VHF" }, { f: "274.5", band: "UHF" }, { f: "121.5", band: "VHF", note: "1)" }]
export function parseFreqs(cell) {
  const out = []; let m; FREQ.lastIndex = 0;
  while ((m = FREQ.exec(cell))) {
    const [, pre, num, mid, unit, foot] = m;
    if (!unit && !/\./.test(num)) continue;   // bare integers that are not a frequency ("1)" footnotes etc.)
    const v = +num, khz = /KHZ/i.test(unit || "") || (!unit && v > 1000), note = mid || pre ? "*" : foot;
    out.push({ f: num, band: khz ? "HF" : v >= 225 ? "UHF" : "VHF", ...(note ? { note } : {}) });
  }
  return out;
}

export function parseAd218(html) {
  const h = html.replace(/\u00a0/g, " "), a = h.search(/AD 2\.18<\/span>\s*ATS COMMUNICATION FACILITIES/i);
  if (a < 0) return null;
  const b = h.slice(a).search(/AD 2\.19<\/span>|RADIO NAVIGATION AND LANDING AIDS/i), seg = h.slice(a, b > 0 ? a + b : a + 60000);
  const rows = []; let last = "";
  for (const r of seg.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = (r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(text);
    if (!cells.length || /^(service designation|1)$/i.test(cells[0])) continue;
    const fi = cells.findIndex(isFreqCell); if (fi < 0) continue;
    const svc = fi >= 2 ? cells[0] : last, call = fi >= 2 ? cells[1] : fi === 1 ? cells[0] : "";
    last = svc;
    const rest = cells.slice(fi + 1).filter(Boolean), hrs = rest.find(c => /\bH24\b|\bHJ\b|\bHN\b|\bHX\b|\bHO\b|\d{2}:?\d{2}\s*-\s*\d{2}:?\d{2}|\bMON|\bDaily/i.test(c)) || "";
    const rmk = rest.filter(c => c !== hrs).join(" ");
    rows.push({ svc, call, freqs: parseFreqs(cells[fi]), ...(hrs ? { hrs } : {}), ...(rmk ? { rmk } : {}) });
  }
  return rows;
}
