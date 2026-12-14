// Overpass API client for the data Actions (scripts/fetch-osm.mjs).
// Public Overpass fails in spells that last minutes: on 14 Dec 2026 the weekly "Update OSM" run got
// HTTP 502 from overpass-api.de and an XML error page (sent as HTTP 200) from both mirrors for the
// whole 2½ minutes the old retry loop lasted. So: try every mirror, then wait longer and longer
// between rounds (about 17 min of waiting in all), stop before the job's 45-min timeout, and
// keep the server's own error text so a failed run says why.

export const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const UA = "thai-heli-vfr-efb/1.0 (github action)";

// Overpass error pages are XHTML: "<p><strong …>Error</strong>: runtime error: … too busy …</p>".
// Returns the readable part (from "Error" on), at most 300 characters.
export function errorText(body) {
  const s = String(body ?? "").replace(/<[^>]*>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
  const i = s.search(/\bError\b/);
  return (i >= 0 ? s.slice(i) : s).slice(0, 300) || "(empty response)";
}

// One query, retried over all mirrors. Resolves to the parsed JSON; rejects with the last error.
//   roundWaitS: pause after each full round (the last value repeats); pauseS: between mirrors.
export async function overpassQuery(query, {
  mirrors = MIRRORS, rounds = 5, pauseS = 15, roundWaitS = [60, 120, 240, 480],
  deadlineMs = 35 * 60e3, requestTimeoutMs = 660e3, log = m => console.warn("!", m),
} = {}) {
  const end = Date.now() + deadlineMs, t0 = Date.now();
  const sleep = s => new Promise(res => setTimeout(res, Math.max(0, Math.min(s * 1e3, end - Date.now()))));
  let last, tries = 0;
  outer: for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < mirrors.length; i++) {
      const u = mirrors[i], left = end - Date.now();
      if (left <= 0) break outer;
      tries++;
      try {
        const r = await fetch(u, {
          method: "POST", body: "data=" + encodeURIComponent(query),
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
          signal: AbortSignal.timeout(Math.min(requestTimeoutMs, left)),
        });
        const text = await r.text();
        if (!r.ok) throw new Error(`${u} HTTP ${r.status}: ${errorText(text)}`);
        let d;
        try { d = JSON.parse(text); } catch { throw new Error(`${u} HTTP ${r.status}, not JSON: ${errorText(text)}`); }
        if (d.remark && /error/i.test(d.remark)) throw new Error(`${u} ${d.remark}`);
        console.log("source:", u);
        return d;
      } catch (e) {
        // fetch() hides connection errors behind "fetch failed": add the cause (ECONNREFUSED, timeout …)
        const why = e.cause?.code || e.cause?.message;
        last = why && !e.message.startsWith(u) ? new Error(`${u} ${e.message} (${why})`) : e;
        log(last.message);
        if (i < mirrors.length - 1) await sleep(pauseS);
      }
    }
    if (round < rounds - 1) {
      const w = roundWaitS[Math.min(round, roundWaitS.length - 1)];
      if (end - Date.now() <= 0) break;
      log(`round ${round + 1} failed on all ${mirrors.length} servers — waiting ${w}s`);
      await sleep(w);
    }
  }
  const min = ((Date.now() - t0) / 60e3).toFixed(1);
  throw new Error(`Overpass unavailable: ${tries} tries over ${min} min, last: ${last?.message ?? "deadline reached before any try"}`);
}
