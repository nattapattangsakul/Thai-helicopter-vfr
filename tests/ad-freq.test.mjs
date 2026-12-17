// AIP Thailand AD 2.18 table → frequencies (scripts/lib/ad-freq.mjs). Samples follow the CAAT eAIP markup,
// including the editor tags ("TFREQUENCY;VAL_FREQ_TRANS;597") and both placements of the "*" marker.
import test from "node:test";
import assert from "node:assert/strict";
import { parseAd218, parseFreqs } from "../scripts/lib/ad-freq.mjs";

const page = rows => `<div><h4 class="Title"><span class="Numbering">VTXX\u00a0AD\u00a02.18</span>\u00a0\u00a0ATS\u00a0COMMUNICATION\u00a0FACILITIES</h4><table>
<tr><th>Service designation</th><th>Call sign</th><th>Frequency</th><th>Hours of operation</th><th>Remarks</th></tr><tr><td>1</td><td>2</td><td>3</td><td>4</td><td>5</td></tr>
${rows}</table></div><h4><span class="Numbering">VTXX AD 2.19</span> RADIO NAVIGATION AND LANDING AIDS</h4>`;

test("star before the number marks the next frequency (VTBW layout)", () => {
  const f = parseFreqs("UHF 236.6 MHZ VHF 120.75 MHZ * 121.5 MHZ * 243.0 MHZ");
  assert.deepEqual(f.map(x => [x.f, x.band, x.note || ""]), [["236.6", "UHF", ""], ["120.75", "VHF", ""], ["121.5", "VHF", "*"], ["243.0", "UHF", "*"]]);
});
test("star between number and unit marks that number (VTSH layout)", () => {
  assert.deepEqual(parseFreqs("121.5 TFREQUENCY;VAL_FREQ_TRANS;597 * MHZ 126.2 MHZ".replace(/T[A-Z_]+;[A-Z_]+;\d+/, "")).map(x => x.note || ""), ["*", ""]);
});
test("footnotes and HF", () => {
  assert.deepEqual(parseFreqs("125.8 MHz 2) 121.5 MHz 1) / 243.0 MHz 1)").map(x => x.note), ["2)", "1)", "1)"]);
  assert.deepEqual(parseFreqs("USB 7745 KHZ").map(x => x.band), ["HF"]);
});
test("AD 2.18 table, continuation rows inherit the service", () => {
  const r = parseAd218(page(`<tr><td>TWR</td><td>Songkhla Tower</td><td>121.5 <span>TFREQUENCY;VAL_FREQ_TRANS;597</span> * MHZ 126.2 MHZ</td><td>HJ</td><td>*Emergency Freq.</td></tr>
<tr><td>APP</td><td>Bangkok Approach</td><td>119.1 MHz / 274.5 MHz</td><td>H24</td><td></td></tr>
<tr><td>Don Mueang Approach</td><td>119.4 MHz</td><td>H24</td></tr>`));
  assert.equal(r.length, 3);
  assert.deepEqual([r[0].svc, r[0].call, r[0].hrs, r[0].freqs[1].f], ["TWR", "Songkhla Tower", "HJ", "126.2"]);
  assert.deepEqual([r[2].svc, r[2].call, r[2].freqs[0].f], ["APP", "Don Mueang Approach", "119.4"]);
});
test("NIL table → empty list; no table → null", () => {
  assert.deepEqual(parseAd218(page(`<tr><td>NIL</td><td>NIL</td><td>NIL</td><td>NIL</td><td>NIL</td></tr>`)), []);
  assert.equal(parseAd218("<html>no table</html>"), null);
});
