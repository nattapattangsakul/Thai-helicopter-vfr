// The Overpass client used by the "Update OSM" Action (scripts/lib/overpass.mjs), against a local
// stand-in server: it must ride out the failures seen on 14 Dec 2026 (HTTP 502, then an XML error
// page sent as HTTP 200) and say why when every try fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { overpassQuery, errorText } from "../scripts/lib/overpass.mjs";

// Laid out like Overpass's own error page (the real body of the failed run was not kept in its log).
const BUSY = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en"><head><title>OSM3S Response</title></head><body>
<p>The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.</p>
<p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request. </p>
</body></html>`;
const OK = JSON.stringify({ osm3s: { timestamp_osm_base: "2026-12-14T00:00:00Z" }, elements: [{ type: "node", id: 1, lat: 13.7, lon: 100.5, tags: { aeroway: "helipad" } }] });

// answers[i] = [status, body] for the i-th request (any path); the last one repeats
async function server(answers) {
  const seen = [];
  const s = http.createServer((req, res) => {
    let body = ""; req.on("data", c => body += c);
    req.on("end", () => {
      seen.push({ path: req.url, body });
      const [st, b] = answers[Math.min(seen.length - 1, answers.length - 1)];
      res.writeHead(st, { "Content-Type": b.startsWith("{") ? "application/json" : "text/html" }); res.end(b);
    });
  });
  await new Promise(r => s.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${s.address().port}`;
  return { mirrors: [`${base}/a`, `${base}/b`, `${base}/c`], seen, close: () => new Promise(r => s.close(r)) };
}
const fast = { pauseS: 0, roundWaitS: [0] };

test("errorText pulls the message out of an Overpass error page", () => {
  assert.match(errorText(BUSY), /^Error : runtime error: .*too busy to handle your request\.$/);
  assert.equal(errorText(""), "(empty response)");
  assert.equal(errorText("plain words"), "plain words");
});

test("rides out HTTP 502 and XML error pages sent as HTTP 200, as on 14 Dec 2026", async () => {
  const srv = await server([[502, "<html>Bad Gateway</html>"], [200, BUSY], [200, BUSY], [502, ""], [200, OK]]);
  const logs = [];
  try {
    const d = await overpassQuery("[out:json];node(1);out;", { ...srv, ...fast, log: m => logs.push(m) });
    assert.equal(d.elements.length, 1);
    assert.equal(srv.seen.length, 5);                                 // 3 failures in round 1, then round 2
    assert.deepEqual(srv.seen.map(x => x.path), ["/a", "/b", "/c", "/a", "/b"]);
    assert.match(decodeURIComponent(srv.seen[0].body), /^data=\[out:json\]/);
    assert.match(logs.join("\n"), /\/b HTTP 200, not JSON: Error : runtime error: .*too busy/);
    assert.match(logs.join("\n"), /round 1 failed on all 3 servers/);
  } finally { await srv.close(); }
});

test("an Overpass runtime error in the JSON remark counts as a failure", async () => {
  const srv = await server([[200, JSON.stringify({ remark: "runtime error: Query timed out in \"query\" at line 1 after 601 seconds.", elements: [] })], [200, OK]]);
  const logs = [];
  try {
    const d = await overpassQuery("q", { ...srv, ...fast, log: m => logs.push(m) });
    assert.equal(d.elements.length, 1);
    assert.match(logs[0], /Query timed out/);
  } finally { await srv.close(); }
});

test("when every try fails, the error says how often and the server's own reason", async () => {
  const srv = await server([[200, BUSY]]);
  try {
    await assert.rejects(overpassQuery("q", { ...srv, ...fast, rounds: 2, log: () => {} }),
      /Overpass unavailable: 6 tries over .* min, last: .*\/c HTTP 200, not JSON: Error : runtime error/);
    assert.equal(srv.seen.length, 6);
  } finally { await srv.close(); }
});

test("stops at the deadline instead of running into the job timeout", async () => {
  const srv = await server([[502, ""]]);
  const t = Date.now();
  try {
    await assert.rejects(overpassQuery("q", { ...srv, pauseS: 0, roundWaitS: [60], deadlineMs: 300, log: () => {} }), /Overpass unavailable: 3 tries/);
    assert.ok(Date.now() - t < 5000, "waited past the deadline");
  } finally { await srv.close(); }
});

test("a server that can't be reached is named with the reason", async () => {
  const gone = await server([[200, OK]]); const down = gone.mirrors[0]; await gone.close();   // nothing listens there now
  const srv = await server([[200, OK]]);
  const logs = [];
  try {
    const d = await overpassQuery("q", { mirrors: [down, srv.mirrors[0]], ...fast, log: m => logs.push(m) });
    assert.equal(d.elements.length, 1);
    assert.equal(logs[0], `${down} fetch failed (ECONNREFUSED)`);
  } finally { await srv.close(); }
});
