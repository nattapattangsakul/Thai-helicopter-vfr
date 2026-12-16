// AEROTHAI "NOTAM Thai" result pages (Request NOTAM by FIR) → plain ICAO NOTAM text for js/notam-parser.js.
// Each NOTAM on the page looks like:
//   REQ NOTAM - FIR: VTBB - C0493/98
//   131929 VTBDYNYX
//   (C0493/98 NOTAMR C2665/94
//   Q) ... A) ... B) ... C) ...
//   E) ...)
// The header lines repeat the NOTAM number, so they are removed before parsing; the brackets are dropped.
export function liveBlocks(pageText) {
  const t = String(pageText || "").replace(/\r/g, "");
  const out = [];
  for (const m of t.matchAll(/REQ NOTAM - FIR:\s*[A-Z]{4}\s*-\s*([A-Z]\d{4}\/\d{2})\s*\n(?:\d{6}\s+[A-Z]{8}\s*\n)?\s*\(([\s\S]*?)\)\s*(?=\n\s*\n|\nREQ NOTAM|\nNote:|$)/g)) {
    const body = m[2].trim();
    if (!body.startsWith(m[1])) continue;   // not the NOTAM announced by the header
    out.push({ id: m[1], text: body });
  }
  return out;
}
// "-- Total Requested NOTAM : 310 Number(s) --"
export const liveTotal = pageText => { const m = String(pageText || "").match(/Total Requested NOTAM\s*:\s*(\d+)/i); return m ? +m[1] : null; };
// "Note: The following NOTAM is valid at 16 Dec 2026 11:59:39"
export const liveValidAt = pageText => { const m = String(pageText || "").match(/valid at\s+(\d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}(?::\d{2})?)/); return m ? m[1] : null; };
