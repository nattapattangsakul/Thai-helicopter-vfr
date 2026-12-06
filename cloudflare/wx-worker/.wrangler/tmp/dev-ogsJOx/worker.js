var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// sync.js
var ITER = 1e5;
var LOCK_FAILS = 5;
var LOCK_MS = 15 * 6e4;
var SESSION_MS = 365 * 864e5;
var MAX_ITEM = 1e6;
var MAX_USER_BYTES = 2e7;
var MAX_USERS = 500;
var SIGNUPS_PER_IP_DAY = 5;
var SNAPSHOT_EVERY = 20 * 36e5;
var SNAPSHOTS_KEPT = 14;
var UNION_KEYS = { thv8_flights: "thv8_flights_del" };
var KEY_RE = /^(thv\d?_[a-z0-9_]+|thai_heli_vfr_[a-z0-9_]+|trk:\d+)$/;
var enc = new TextEncoder();
var b64u = /* @__PURE__ */ __name((buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), "b64u");
var hex = /* @__PURE__ */ __name((buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""), "hex");
var rnd = /* @__PURE__ */ __name((n) => crypto.getRandomValues(new Uint8Array(n)), "rnd");
var sha256 = /* @__PURE__ */ __name(async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s))), "sha256");
async function pbkdf2(secret, saltHex, iter = ITER) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
__name(pbkdf2, "pbkdf2");
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
__name(same, "same");
var recoveryCode = /* @__PURE__ */ __name(() => {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = rnd(16);
  return [...r].map((x) => A[x % A.length]).join("").match(/.{4}/g).join("-");
}, "recoveryCode");
function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
}
__name(json, "json");
var err = /* @__PURE__ */ __name((msg, status, headers) => json({ error: msg }, status || 400, headers), "err");
async function newSession(db, uid, device) {
  const token = b64u(rnd(32)), now = Date.now();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, device, created, last_seen, expires) VALUES (?,?,?,?,?,?)").bind(await sha256(token), uid, String(device || "").slice(0, 60), now, now, now + SESSION_MS).run();
  return token;
}
__name(newSession, "newSession");
async function auth(db, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+([\w-]{20,})$/);
  if (!m) return null;
  const th = await sha256(m[1]), now = Date.now();
  const s = await db.prepare("SELECT s.user_id, s.last_seen, s.expires, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?").bind(th).first();
  if (!s || s.expires < now) return null;
  if (now - s.last_seen > 36e5) await db.prepare("UPDATE sessions SET last_seen = ?, expires = ? WHERE token_hash = ?").bind(now, now + SESSION_MS, th).run();
  return { uid: s.user_id, username: s.username, th };
}
__name(auth, "auth");
var cleanUser = /* @__PURE__ */ __name((u) => String(u || "").trim().toLowerCase(), "cleanUser");
var userOk = /* @__PURE__ */ __name((u) => /^[a-z0-9._-]{3,32}$/.test(u), "userOk");
var passOk = /* @__PURE__ */ __name((p) => typeof p === "string" && p.length >= 8 && p.length <= 200, "passOk");
function unionMerge(oldTxt, newTxt, deadIds) {
  let a = [], b = [];
  try {
    a = JSON.parse(oldTxt) || [];
  } catch (_) {
  }
  try {
    b = JSON.parse(newTxt) || [];
  } catch (_) {
  }
  if (!Array.isArray(a) || !Array.isArray(b)) return newTxt;
  const dead = new Set(deadIds || []), map = /* @__PURE__ */ new Map();
  for (const r of [...a, ...b]) if (r && r.id != null && !dead.has(r.id)) map.set(r.id, r);
  return JSON.stringify([...map.values()].sort((x, y) => (y.takeoff || y.id) - (x.takeoff || x.id)));
}
__name(unionMerge, "unionMerge");
async function snapshotIfDue(db, uid) {
  const last = await db.prepare("SELECT MAX(created) AS t FROM snapshots WHERE user_id = ?").bind(uid).first();
  if (last && last.t && Date.now() - last.t < SNAPSHOT_EVERY) return;
  const rows = (await db.prepare("SELECT k, v, updated FROM items WHERE user_id = ?").bind(uid).all()).results || [];
  if (!rows.length) return;
  const data = JSON.stringify(rows);
  await db.batch([
    db.prepare("INSERT INTO snapshots (user_id, created, bytes, data) VALUES (?,?,?,?)").bind(uid, Date.now(), data.length, data),
    db.prepare("DELETE FROM snapshots WHERE user_id = ? AND id NOT IN (SELECT id FROM snapshots WHERE user_id = ? ORDER BY created DESC LIMIT ?)").bind(uid, uid, SNAPSHOTS_KEPT)
  ]);
}
__name(snapshotIfDue, "snapshotIfDue");
async function handleSync(request, env, kind, cors2) {
  const db = env.DB;
  if (!db) return err("sync storage not configured", 503, cors2);
  const url = new URL(request.url), now = Date.now(), H = cors2;
  let body = {};
  if (request.method === "POST") {
    try {
      body = await request.json();
    } catch (_) {
      return err("invalid JSON", 400, H);
    }
  }
  if (kind === "auth/register") {
    const u = cleanUser(body.username), p = body.password;
    if (!userOk(u)) return err("\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E15\u0E49\u0E2D\u0E07\u0E40\u0E1B\u0E47\u0E19 a-z 0-9 . _ - \u0E22\u0E32\u0E27 3\u201332 \u0E15\u0E31\u0E27", 400, H);
    if (!passOk(p)) return err("\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 8 \u0E15\u0E31\u0E27", 400, H);
    if (env.SYNC_INVITE && body.invite !== env.SYNC_INVITE) return err("\u0E23\u0E2B\u0E31\u0E2A\u0E40\u0E0A\u0E34\u0E0D\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07", 403, H);
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const n = await db.prepare("SELECT COUNT(*) AS n FROM signups WHERE ip = ? AND at > ?").bind(ip, now - 864e5).first();
    if (n && n.n >= SIGNUPS_PER_IP_DAY) return err("\u0E2A\u0E21\u0E31\u0E04\u0E23\u0E1A\u0E48\u0E2D\u0E22\u0E40\u0E01\u0E34\u0E19\u0E44\u0E1B \u0E25\u0E2D\u0E07\u0E43\u0E2B\u0E21\u0E48\u0E1E\u0E23\u0E38\u0E48\u0E07\u0E19\u0E35\u0E49", 429, H);
    const cnt = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
    if (cnt && cnt.n >= MAX_USERS) return err("\u0E23\u0E30\u0E1A\u0E1A\u0E23\u0E31\u0E1A\u0E2A\u0E21\u0E32\u0E0A\u0E34\u0E01\u0E40\u0E15\u0E47\u0E21\u0E41\u0E25\u0E49\u0E27", 403, H);
    if (await db.prepare("SELECT 1 FROM users WHERE username = ?").bind(u).first()) return err("\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E19\u0E35\u0E49\u0E16\u0E39\u0E01\u0E43\u0E0A\u0E49\u0E41\u0E25\u0E49\u0E27", 409, H);
    const salt = hex(rnd(16)), rec = recoveryCode();
    await db.batch([
      db.prepare("INSERT INTO users (username, pw_hash, salt, iter, recovery_hash, created) VALUES (?,?,?,?,?,?)").bind(u, await pbkdf2(p, salt), salt, ITER, await pbkdf2(rec, salt), now),
      db.prepare("INSERT INTO signups (ip, at) VALUES (?,?)").bind(ip, now),
      db.prepare("DELETE FROM signups WHERE at < ?").bind(now - 864e5)
    ]);
    const user = await db.prepare("SELECT id FROM users WHERE username = ?").bind(u).first();
    return json({ token: await newSession(db, user.id, body.device), username: u, recovery: rec }, 200, H);
  }
  if (kind === "auth/login" || kind === "auth/recover") {
    const u = cleanUser(body.username), user = userOk(u) && await db.prepare("SELECT * FROM users WHERE username = ?").bind(u).first();
    if (!user) {
      await pbkdf2("x", "00".repeat(16));
      return err("\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E2B\u0E23\u0E37\u0E2D\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07", 401, H);
    }
    if (kind === "auth/login" && user.locked_until > now) return err(`\u0E43\u0E2A\u0E48\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E34\u0E14\u0E2B\u0E25\u0E32\u0E22\u0E04\u0E23\u0E31\u0E49\u0E07 \u2014 \u0E25\u0E2D\u0E07\u0E43\u0E2B\u0E21\u0E48\u0E43\u0E19 ${Math.ceil((user.locked_until - now) / 6e4)} \u0E19\u0E32\u0E17\u0E35`, 429, H);
    const secret = kind === "auth/login" ? body.password : String(body.recovery || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/g, "$1-");
    const ok = typeof secret === "string" && same(await pbkdf2(secret, user.salt, user.iter), kind === "auth/login" ? user.pw_hash : user.recovery_hash);
    if (!ok) {
      const f = user.failed + 1;
      await db.prepare("UPDATE users SET failed = ?, locked_until = ? WHERE id = ?").bind(f >= LOCK_FAILS ? 0 : f, f >= LOCK_FAILS ? now + LOCK_MS : 0, user.id).run();
      return err(kind === "auth/login" ? "\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E2B\u0E23\u0E37\u0E2D\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07" : "\u0E23\u0E2B\u0E31\u0E2A\u0E01\u0E39\u0E49\u0E04\u0E37\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07", 401, H);
    }
    if (kind === "auth/recover") {
      if (!passOk(body.password)) return err("\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 8 \u0E15\u0E31\u0E27", 400, H);
      const salt = hex(rnd(16)), rec = recoveryCode();
      await db.batch([db.prepare("UPDATE users SET pw_hash = ?, salt = ?, iter = ?, recovery_hash = ?, failed = 0, locked_until = 0 WHERE id = ?").bind(await pbkdf2(body.password, salt), salt, ITER, await pbkdf2(rec, salt), user.id), db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id)]);
      return json({ token: await newSession(db, user.id, body.device), username: u, recovery: rec }, 200, H);
    }
    await db.prepare("UPDATE users SET failed = 0, locked_until = 0 WHERE id = ?").bind(user.id).run();
    return json({ token: await newSession(db, user.id, body.device), username: u }, 200, H);
  }
  const me = await auth(db, request);
  if (!me) return err("\u0E01\u0E23\u0E38\u0E13\u0E32\u0E40\u0E02\u0E49\u0E32\u0E2A\u0E39\u0E48\u0E23\u0E30\u0E1A\u0E1A", 401, H);
  if (kind === "auth/logout") {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(me.th).run();
    return json({ ok: true }, 200, H);
  }
  if (kind === "auth/me") {
    const u = await db.prepare("SELECT username, created FROM users WHERE id = ?").bind(me.uid).first();
    const b = await db.prepare("SELECT COALESCE(SUM(LENGTH(v)),0) AS b, COUNT(*) AS n FROM items WHERE user_id = ?").bind(me.uid).first();
    const devs = (await db.prepare("SELECT device, last_seen, token_hash = ? AS cur FROM sessions WHERE user_id = ? AND expires > ? ORDER BY last_seen DESC").bind(me.th, me.uid, now).all()).results || [];
    return json({ username: u.username, created: u.created, bytes: b.b, items: b.n, devices: devs.map((d) => ({ device: d.device, last_seen: d.last_seen, current: !!d.cur })) }, 200, H);
  }
  if (kind === "auth/password" || kind === "auth/delete") {
    const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(me.uid).first();
    const old = kind === "auth/password" ? body.old : body.password;
    if (typeof old !== "string" || !same(await pbkdf2(old, user.salt, user.iter), user.pw_hash)) return err("\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07", 401, H);
    if (kind === "auth/delete") {
      await db.batch(["items", "snapshots", "sessions"].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(me.uid)).concat(db.prepare("DELETE FROM users WHERE id = ?").bind(me.uid)));
      return json({ ok: true }, 200, H);
    }
    if (!passOk(body.password)) return err("\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E43\u0E2B\u0E21\u0E48\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 8 \u0E15\u0E31\u0E27", 400, H);
    await db.batch([db.prepare("UPDATE users SET pw_hash = ? WHERE id = ?").bind(await pbkdf2(body.password, user.salt, user.iter), me.uid), db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(me.uid, me.th)]);
    return json({ ok: true }, 200, H);
  }
  if (kind === "sync" && request.method === "GET") {
    const since = Math.max(0, +url.searchParams.get("since") || 0);
    const rows = (await db.prepare("SELECT k, v, updated, rev FROM items WHERE user_id = ? AND rev > ? ORDER BY rev").bind(me.uid, since).all()).results || [];
    return json({ rev: rows.length ? Math.max(since, ...rows.map((r) => r.rev)) : since, items: rows }, 200, H);
  }
  if (kind === "sync" && request.method === "POST") {
    const items = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
    for (const it of items) {
      if (!it || !KEY_RE.test(String(it.k)) || typeof it.v !== "string" || !(+it.updated > 0)) return err(`invalid item ${String(it && it.k).slice(0, 40)}`, 400, H);
      if (it.v.length > MAX_ITEM) return err(`item too large: ${it.k}`, 413, H);
    }
    const used = await db.prepare("SELECT COALESCE(SUM(LENGTH(v)),0) AS b FROM items WHERE user_id = ?").bind(me.uid).first();
    if (used.b + items.reduce((s, i) => s + i.v.length, 0) > MAX_USER_BYTES) return err("\u0E1E\u0E37\u0E49\u0E19\u0E17\u0E35\u0E48\u0E1A\u0E31\u0E0D\u0E0A\u0E35\u0E40\u0E15\u0E47\u0E21 (20 MB)", 413, H);
    await snapshotIfDue(db, me.uid);
    const keys = items.map((i) => i.k), cur = /* @__PURE__ */ new Map();
    if (keys.length) for (const r of (await db.prepare(`SELECT k, v, updated FROM items WHERE user_id = ? AND k IN (${keys.map(() => "?").join(",")})`).bind(me.uid, ...keys).all()).results || []) cur.set(r.k, r);
    const tomb = {};
    for (const [k, dk] of Object.entries(UNION_KEYS)) {
      const sent = items.find((i) => i.k === dk);
      let t = [];
      try {
        t = JSON.parse(sent ? sent.v : (cur.get(dk) || {}).v || (await db.prepare("SELECT v FROM items WHERE user_id = ? AND k = ?").bind(me.uid, dk).first() || {}).v || "[]");
      } catch (_) {
      }
      tomb[k] = t;
    }
    const rev = now, stmts = [], back = [];
    for (const it of items) {
      const old = cur.get(it.k);
      let v = it.v, updated = +it.updated;
      if (UNION_KEYS[it.k]) {
        v = unionMerge(old ? old.v : "[]", it.v, tomb[it.k]);
        updated = Math.max(updated, old ? old.updated : 0);
      } else if (old && old.updated > updated) {
        back.push({ k: it.k, v: old.v, updated: old.updated, rev: old.rev });
        continue;
      }
      if (old && old.v === v && old.updated === updated) continue;
      stmts.push(db.prepare("INSERT INTO items (user_id, k, v, updated, rev) VALUES (?,?,?,?,?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v, updated = excluded.updated, rev = excluded.rev").bind(me.uid, it.k, v, updated, rev));
      if (v !== it.v) back.push({ k: it.k, v, updated, rev });
    }
    if (stmts.length) await db.batch(stmts);
    return json({ rev: stmts.length ? rev : 0, items: back }, 200, H);
  }
  if (kind === "backups" && request.method === "GET") {
    const rows = (await db.prepare("SELECT id, created, bytes FROM snapshots WHERE user_id = ? ORDER BY created DESC").bind(me.uid).all()).results || [];
    return json({ backups: rows }, 200, H);
  }
  if (kind === "backups/restore") {
    const s = await db.prepare("SELECT data FROM snapshots WHERE id = ? AND user_id = ?").bind(+body.id || 0, me.uid).first();
    if (!s) return err("\u0E44\u0E21\u0E48\u0E1E\u0E1A\u0E02\u0E49\u0E2D\u0E21\u0E39\u0E25\u0E2A\u0E33\u0E23\u0E2D\u0E07", 404, H);
    await snapshotIfDue(db, me.uid);
    const rows = JSON.parse(s.data), rev = now;
    await db.batch(rows.map((r) => db.prepare("INSERT INTO items (user_id, k, v, updated, rev) VALUES (?,?,?,?,?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v, updated = excluded.updated, rev = excluded.rev").bind(me.uid, r.k, r.v, now, rev)));
    return json({ ok: true, rev, count: rows.length }, 200, H);
  }
  return err("not found", 404, H);
}
__name(handleSync, "handleSync");

// worker.js
var ALLOWED_ORIGINS = [
  "https://nattapattangsakul.github.io",
  "http://localhost:8080"
];
var UPSTREAM = { metar: "https://aviationweather.gov/api/data/metar", taf: "https://aviationweather.gov/api/data/taf" };
var CACHE_SECONDS = 120;
function cors(origin) {
  const h = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
  if (ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
__name(cors, "cors");
var worker_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    if (/^(auth\/(register|login|recover|password|logout|me|delete)|sync|backups(\/restore)?)$/.test(path)) {
      try {
        return await handleSync(request, env, path, cors(origin));
      } catch (e) {
        return new Response(JSON.stringify({ error: "server error" }), { status: 500, headers: { "Content-Type": "application/json", ...cors(origin) } });
      }
    }
    if (request.method !== "GET") return new Response("method not allowed", { status: 405, headers: cors(origin) });
    const kind = url.pathname.replace(/^\/+|\/+$/g, "");
    if (kind === "") return new Response("THAI HELI-VFR weather relay: /metar?ids=VTBD , /taf?ids=VTBD\n", { headers: { "Content-Type": "text/plain; charset=utf-8", ...cors(origin) } });
    if (!UPSTREAM[kind]) return new Response("not found", { status: 404, headers: cors(origin) });
    const ids = (url.searchParams.get("ids") || "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean);
    if (!ids.length || ids.length > 80 || !ids.every((id) => /^[A-Z][A-Z0-9]{3}$/.test(id)))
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
  }
};

// ../../../../../tmp/claude-0/sc/wr/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../../../tmp/claude-0/sc/wr/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-RaMy5j/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../../../../tmp/claude-0/sc/wr/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-RaMy5j/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
