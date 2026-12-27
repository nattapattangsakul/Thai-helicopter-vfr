// THAI HELI-VFR EFB — weather relay (Cloudflare Worker)
// aviationweather.gov (NOAA/AWC) sends no CORS headers, so the browser app cannot read it directly.
// This Worker fetches the official METAR / TAF text server-side and returns it with CORS headers,
// cached for 2 minutes at Cloudflare's edge.
//
//   GET /metar?ids=VTBD,VTBS      -> raw METAR lines   (text/plain)
//   GET /taf?ids=VTBD             -> raw TAF text      (text/plain)
//   /auth/*, /sync, /backups, /admin/* -> accounts, sync, admin (sync.js, Cloudflare D1)
//   GET /                         -> health check
//
// Only the endpoints above are relayed (it is not an open proxy) and only for ICAO codes.

import { handleSync } from "./sync.js";

const ALLOWED_ORIGINS = [
  "https://nattapattangsakul.github.io",
  "http://localhost:8080",
];
const UPSTREAM = { metar: "https://aviationweather.gov/api/data/metar", taf: "https://aviationweather.gov/api/data/taf" };
const CACHE_SECONDS = 120;

function cors(origin) {
  const h = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
  if (ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    if (/^(auth\/(register|login|recover|password|logout|me|delete)|admin\/(users|user|log)|notam\/live|sync|backups(\/(restore|lost))?)$/.test(path)) {
      try { return await handleSync(request, env, path, cors(origin)); }
      catch (e) { return new Response(JSON.stringify({ error: "server error" }), { status: 500, headers: { "Content-Type": "application/json", ...cors(origin) } }); }
    }
    if (request.method !== "GET") return new Response("method not allowed", { status: 405, headers: cors(origin) });

    const kind = url.pathname.replace(/^\/+|\/+$/g, "");
    if (kind === "") return new Response("THAI HELI-VFR weather relay: /metar?ids=VTBD , /taf?ids=VTBD\n", { headers: { "Content-Type": "text/plain; charset=utf-8", ...cors(origin) } });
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
