// THAI HELI-VFR EFB — weather relay (Cloudflare Worker)
// aviationweather.gov (NOAA/AWC) sends no CORS headers, so the browser app cannot read it directly.
// This Worker fetches the official METAR / TAF text server-side and returns it with CORS headers,
// cached for 2 minutes at Cloudflare's edge.
//
//   GET /metar?ids=VTBD,VTBS      -> raw METAR lines   (text/plain)
//   GET /taf?ids=VTBD             -> raw TAF text      (text/plain)
//   POST /osm  (form: data=<Overpass QL>)  -> OpenStreetMap Overpass JSON, cached 24 h
//   GET /                         -> health check
//
// Only the endpoints above are relayed (it is not an open proxy): ICAO codes for weather, and
// size-limited "[out:json][timeout:..]" Overpass queries tried against several public mirrors.

const ALLOWED_ORIGINS = [
  "https://nattapattangsakul.github.io",
  "http://localhost:8080",
];
const UPSTREAM = { metar: "https://aviationweather.gov/api/data/metar", taf: "https://aviationweather.gov/api/data/taf" };
const CACHE_SECONDS = 120;
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const OSM_CACHE_SECONDS = 86400;   // obstacles / helipads / power lines change rarely

async function osm(request, ctx, origin) {
  let q = "";
  if (request.method === "POST") q = new URLSearchParams(await request.text()).get("data") || "";
  else q = new URL(request.url).searchParams.get("data") || "";
  if (!/^\[out:json\]\[timeout:\d{1,3}\];/.test(q) || q.length > 6000)
    return new Response("data must be an [out:json][timeout:N]; Overpass query (max 6000 chars)", { status: 400, headers: cors(origin) });
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(q)))].map(b => b.toString(16).padStart(2, "0")).join("");
  const cache = caches.default, key = new Request(`https://thv-cache.invalid/osm/${hash}`);
  let res = await cache.match(key), via = "cache";
  if (!res) {
    let last = "no mirror";
    for (const u of OVERPASS) {
      try {
        const r = await fetch(u, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "thai-heli-vfr-efb-osm-relay/1.0" } });
        if (!r.ok) { last = `${u} ${r.status}`; continue; }
        const body = await r.text();
        if (!body.startsWith("{")) { last = `${u} not json`; continue; }
        res = new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${OSM_CACHE_SECONDS}` } });
        if (!/"remark"\s*:\s*"runtime error/.test(body)) ctx.waitUntil(cache.put(key, res.clone()));   // don't cache partial results
        via = new URL(u).hostname; break;
      } catch (e) { last = `${u} ${e.message}`; }
    }
    if (!res) return new Response(`overpass unavailable: ${last}`, { status: 502, headers: cors(origin) });
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
  out.headers.set("X-Source", `OpenStreetMap Overpass (${via})`);
  return out;
}

function cors(origin) {
  const h = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
  if (ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    const kind = url.pathname.replace(/^\/+|\/+$/g, "");
    if (kind === "osm" && (request.method === "POST" || request.method === "GET")) return osm(request, ctx, origin);
    if (request.method !== "GET") return new Response("method not allowed", { status: 405, headers: cors(origin) });

    if (kind === "") return new Response("THAI HELI-VFR weather relay: /metar?ids=VTBD , /taf?ids=VTBD , POST /osm\n", { headers: { "Content-Type": "text/plain; charset=utf-8", ...cors(origin) } });
    if (!UPSTREAM[kind]) return new Response("not found", { status: 404, headers: cors(origin) });

    const ids = (url.searchParams.get("ids") || "").toUpperCase().split(",").map(s => s.trim()).filter(Boolean);
    if (!ids.length || ids.length > 80 || !ids.every(id => /^[A-Z][A-Z0-9]{3}$/.test(id)))
      return new Response("ids must be a comma-separated list of ICAO codes (max 80)", { status: 400, headers: cors(origin) });

    const upstream = `${UPSTREAM[kind]}?ids=${ids.sort().join(",")}&format=raw`;
    const cache = caches.default, key = new Request(upstream);
    let res = await cache.match(key);
    if (!res) {
      const r = await fetch(upstream, { headers: { "User-Agent": "thai-heli-vfr-efb-wx-relay/1.0" } });
      if (!r.ok && r.status !== 204) return new Response(`upstream ${r.status}`, { status: 502, headers: cors(origin) });
      res = new Response(r.status === 204 ? "" : await r.text(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": `public, max-age=${CACHE_SECONDS}` } });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
    out.headers.set("X-Source", "aviationweather.gov (NOAA AWC)");
    return out;
  },
};
