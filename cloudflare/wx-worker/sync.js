// THAI HELI-VFR EFB — accounts + cross-device sync + automatic backups (Cloudflare D1, binding DB).
//
//   POST /auth/register {username, password, device, invite?} -> {token, username, recovery}
//   POST /auth/login    {username, password, device}          -> {token, username}
//   POST /auth/recover  {username, recovery, password, device} -> {token, username, recovery}
//   POST /auth/password {old, password}            (auth)      -> {ok}
//   POST /auth/logout                              (auth)      -> {ok}
//   GET  /auth/me                                  (auth)      -> {username, created, bytes, devices}
//   POST /auth/delete   {password}                 (auth)      -> {ok}   deletes the account and all data
//   GET  /sync?since=REV                           (auth)      -> {rev, items:[{k,v,updated,rev}]}
//   POST /sync {items:[{k,v,updated}]}             (auth)      -> {rev, items:[...stored values that differ from what was sent]}
//   GET  /backups                                  (auth)      -> {backups:[{id,created,bytes}]}
//   POST /backups/restore {id}                     (auth)      -> {ok, rev}
//   GET  /backups/lost                             (auth)      -> {items:[{k,item,at,deleted}]}  saved routes / waypoints found in backups but not in the account
//   GET  /notam/live?have=FETCHED                  (auth)      -> {fetched, count, same} | the live NOTAM list (members only)
//   GET  /admin/users                              (admin)     -> {stats, users:[...], me}
//   POST /admin/user {id, action, ...}             (admin)     -> {ok, password?}  rename|note|role|disable|enable|password|signout|unlock|delete
//   GET  /admin/log                                (admin)     -> {log:[{at, admin, action, target}]}
//
// Admins: the owner (SYNC_ADMIN secret = comma-separated usernames; when unset, the oldest account) can do
// everything; accounts the owner made "admin" can manage ordinary users but not admins or the owner.
//
// Security: passwords and recovery codes are stored as PBKDF2-SHA256 hashes with a per-user salt;
// session tokens are random 256-bit values stored only as SHA-256 hashes; 5 wrong passwords lock the
// account for 15 min; sign-ups are limited per IP; if the SYNC_INVITE secret is set, sign-up needs it.

import "./list-merge.js";
const ITER = 100000, LOCK_FAILS = 5, LOCK_MS = 15 * 60e3, SESSION_MS = 365 * 864e5;
const MAX_ITEM = 1_000_000, MAX_USER_BYTES = 20_000_000, MAX_USERS = 500, SIGNUPS_PER_IP_DAY = 5;
const SNAPSHOT_EVERY = 20 * 3600e3, SNAPSHOTS_KEPT = 14;
// keys whose value is an array of records with an "id": merged across devices instead of overwritten
const { LISTS, merge: mergeList, mergeDead, isDead } = globalThis.ListMerge;   // saved routes / waypoints: merged item by item
const parse = (t, d) => { try { return JSON.parse(t) ?? d; } catch (_) { return d; } };
const UNION_KEYS = { thv8_flights: "thv8_flights_del" };
const KEY_RE = /^(thv\d?_[a-z0-9_]+|thai_heli_vfr_[a-z0-9_]+|trk:\d+)$/;

const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const sha256 = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function pbkdf2(secret, saltHex, iter = ITER) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const recoveryCode = () => { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = rnd(16); return [...r].map(x => A[x % A.length]).join("").match(/.{4}/g).join("-"); };

function json(body, status, headers) { return new Response(JSON.stringify(body), { status: status || 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } }); }
const err = (msg, status, headers) => json({ error: msg }, status || 400, headers);

async function newSession(db, uid, device) {
  const token = b64u(rnd(32)), now = Date.now();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, device, created, last_seen, expires) VALUES (?,?,?,?,?,?)").bind(await sha256(token), uid, String(device || "").slice(0, 60), now, now, now + SESSION_MS).run();
  return token;
}
async function auth(db, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+([\w-]{20,})$/); if (!m) return null;
  const th = await sha256(m[1]), now = Date.now();
  const s = await db.prepare("SELECT s.user_id, s.last_seen, s.expires, u.username, COALESCE(m.disabled, 0) AS disabled FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN user_meta m ON m.user_id = s.user_id WHERE s.token_hash = ?").bind(th).first();
  if (!s || s.expires < now || s.disabled) return null;
  if (now - s.last_seen > 3600e3) await db.batch([db.prepare("UPDATE sessions SET last_seen = ?, expires = ? WHERE token_hash = ?").bind(now, now + SESSION_MS, th), touch(db, s.user_id, now)]);
  return { uid: s.user_id, username: s.username, th };
}
const touch = (db, uid, now) => db.prepare("INSERT INTO user_meta (user_id, last_active) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET last_active = excluded.last_active").bind(uid, now);
const cleanUser = u => String(u || "").trim().toLowerCase();
const userOk = u => /^[a-z0-9._-]{3,32}$/.test(u);
const passOk = p => typeof p === "string" && p.length >= 8 && p.length <= 200;

// merge arrays of {id,...} records: incoming wins for the same id, tombstoned ids are dropped
function unionMerge(oldTxt, newTxt, deadIds) {
  let a = [], b = []; try { a = JSON.parse(oldTxt) || []; } catch (_) {} try { b = JSON.parse(newTxt) || []; } catch (_) {}
  if (!Array.isArray(a) || !Array.isArray(b)) return newTxt;
  const dead = new Set(deadIds || []), map = new Map();
  for (const r of [...a, ...b]) if (r && r.id != null && !dead.has(r.id)) map.set(r.id, r);
  return JSON.stringify([...map.values()].sort((x, y) => (y.takeoff || y.id) - (x.takeoff || x.id)));
}

async function snapshotIfDue(db, uid) {
  const last = await db.prepare("SELECT MAX(created) AS t FROM snapshots WHERE user_id = ?").bind(uid).first();
  if (last && last.t && Date.now() - last.t < SNAPSHOT_EVERY) return;
  const rows = (await db.prepare("SELECT k, v, updated FROM items WHERE user_id = ?").bind(uid).all()).results || [];
  if (!rows.length) return;
  let data = JSON.stringify(rows);
  if (data.length > 600_000) data = JSON.stringify(rows.filter(r => !r.k.startsWith("trk:")));   // D1 rows are limited to 2 MB (UTF-8): leave the GPS tracks out
  await db.batch([
    db.prepare("INSERT INTO snapshots (user_id, created, bytes, data) VALUES (?,?,?,?)").bind(uid, Date.now(), data.length, data),
    db.prepare("DELETE FROM snapshots WHERE user_id = ? AND id NOT IN (SELECT id FROM snapshots WHERE user_id = ? ORDER BY created DESC LIMIT ?)").bind(uid, uid, SNAPSHOTS_KEPT)
  ]);
}

export async function handleSync(request, env, kind, cors) {
  const db = env.DB; if (!db) return err("sync storage not configured", 503, cors);
  const url = new URL(request.url), now = Date.now(), H = cors;
  let body = {}; if (request.method === "POST") { try { body = await request.json(); } catch (_) { return err("invalid JSON", 400, H); } }

  if (kind === "auth/register") {
    const u = cleanUser(body.username), p = body.password;
    if (!userOk(u)) return err("ชื่อผู้ใช้ต้องเป็น a-z 0-9 . _ - ยาว 3–32 ตัว", 400, H);
    if (!passOk(p)) return err("รหัสผ่านต้องยาวอย่างน้อย 8 ตัว", 400, H);
    if (env.SYNC_INVITE && body.invite !== env.SYNC_INVITE) return err("รหัสเชิญไม่ถูกต้อง", 403, H);
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const n = await db.prepare("SELECT COUNT(*) AS n FROM signups WHERE ip = ? AND at > ?").bind(ip, now - 864e5).first();
    if (n && n.n >= SIGNUPS_PER_IP_DAY) return err("สมัครบ่อยเกินไป ลองใหม่พรุ่งนี้", 429, H);
    const cnt = await db.prepare("SELECT COUNT(*) AS n FROM users").first(); if (cnt && cnt.n >= MAX_USERS) return err("ระบบรับสมาชิกเต็มแล้ว", 403, H);
    if (await db.prepare("SELECT 1 FROM users WHERE username = ?").bind(u).first()) return err("ชื่อผู้ใช้นี้ถูกใช้แล้ว", 409, H);
    const salt = hex(rnd(16)), rec = recoveryCode();
    await db.batch([
      db.prepare("INSERT INTO users (username, pw_hash, salt, iter, recovery_hash, created) VALUES (?,?,?,?,?,?)").bind(u, await pbkdf2(p, salt), salt, ITER, await pbkdf2(rec, salt), now),
      db.prepare("INSERT INTO signups (ip, at) VALUES (?,?)").bind(ip, now),
      db.prepare("DELETE FROM signups WHERE at < ?").bind(now - 864e5)
    ]);
    const user = await db.prepare("SELECT id FROM users WHERE username = ?").bind(u).first();
    await touch(db, user.id, now).run();
    return json({ token: await newSession(db, user.id, body.device), username: u, recovery: rec }, 200, H);
  }

  if (kind === "auth/login" || kind === "auth/recover") {
    const u = cleanUser(body.username), user = userOk(u) && await db.prepare("SELECT * FROM users WHERE username = ?").bind(u).first();
    if (!user) { await pbkdf2("x", "00".repeat(16)); return err("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง", 401, H); }   // same cost as a real check
    // the password lock does not block the recovery code (16 random chars — not guessable), so a locked-out pilot can still get in
    if (kind === "auth/login" && user.locked_until > now) return err(`ใส่รหัสผิดหลายครั้ง — ลองใหม่ใน ${Math.ceil((user.locked_until - now) / 60e3)} นาที`, 429, H);
    const secret = kind === "auth/login" ? body.password : String(body.recovery || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/g, "$1-");
    const ok = typeof secret === "string" && same(await pbkdf2(secret, user.salt, user.iter), kind === "auth/login" ? user.pw_hash : user.recovery_hash);
    if (!ok) { const f = user.failed + 1; await db.prepare("UPDATE users SET failed = ?, locked_until = ? WHERE id = ?").bind(f >= LOCK_FAILS ? 0 : f, f >= LOCK_FAILS ? now + LOCK_MS : 0, user.id).run(); return err(kind === "auth/login" ? "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" : "รหัสกู้คืนไม่ถูกต้อง", 401, H); }
    // checked after the password, so a wrong guess does not reveal that the account exists
    if ((await db.prepare("SELECT disabled FROM user_meta WHERE user_id = ?").bind(user.id).first() || {}).disabled) return err("บัญชีนี้ถูกระงับโดยผู้ดูแลระบบ", 403, H);
    if (kind === "auth/recover") {   // set a new password, issue a new recovery code, sign out other devices
      if (!passOk(body.password)) return err("รหัสผ่านต้องยาวอย่างน้อย 8 ตัว", 400, H);
      const salt = hex(rnd(16)), rec = recoveryCode();
      await db.batch([db.prepare("UPDATE users SET pw_hash = ?, salt = ?, iter = ?, recovery_hash = ?, failed = 0, locked_until = 0 WHERE id = ?").bind(await pbkdf2(body.password, salt), salt, ITER, await pbkdf2(rec, salt), user.id), db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id), touch(db, user.id, now)]);
      return json({ token: await newSession(db, user.id, body.device), username: u, recovery: rec }, 200, H);
    }
    await db.batch([db.prepare("UPDATE users SET failed = 0, locked_until = 0 WHERE id = ?").bind(user.id), touch(db, user.id, now)]);
    return json({ token: await newSession(db, user.id, body.device), username: u }, 200, H);
  }

  const me = await auth(db, request); if (!me) return err("กรุณาเข้าสู่ระบบ", 401, H);

  if (kind === "auth/logout") { await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(me.th).run(); return json({ ok: true }, 200, H); }
  if (kind === "auth/me") {
    const u = await db.prepare("SELECT username, created FROM users WHERE id = ?").bind(me.uid).first();
    const b = await db.prepare("SELECT COALESCE(SUM(LENGTH(v)),0) AS b, COUNT(*) AS n FROM items WHERE user_id = ?").bind(me.uid).first();
    const devs = (await db.prepare("SELECT device, last_seen, token_hash = ? AS cur FROM sessions WHERE user_id = ? AND expires > ? ORDER BY last_seen DESC").bind(me.th, me.uid, now).all()).results || [];
    return json({ username: u.username, created: u.created, bytes: b.b, items: b.n, role: await roleOf(env, db, me.uid, u.username), devices: devs.map(d => ({ device: d.device, last_seen: d.last_seen, current: !!d.cur })) }, 200, H);
  }
  if (kind === "auth/password" || kind === "auth/delete") {
    const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(me.uid).first();
    const old = kind === "auth/password" ? body.old : body.password;
    if (typeof old !== "string" || !same(await pbkdf2(old, user.salt, user.iter), user.pw_hash)) return err("รหัสผ่านไม่ถูกต้อง", 401, H);
    if (kind === "auth/delete") { await db.batch(["items", "snapshots", "sessions", "user_meta"].map(t => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(me.uid)).concat(db.prepare("DELETE FROM users WHERE id = ?").bind(me.uid))); return json({ ok: true }, 200, H); }
    if (!passOk(body.password)) return err("รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัว", 400, H);
    // keep the user's salt: the recovery code hash uses it too. Other devices are signed out.
    await db.batch([db.prepare("UPDATE users SET pw_hash = ? WHERE id = ?").bind(await pbkdf2(body.password, user.salt, user.iter), me.uid), db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(me.uid, me.th)]);
    return json({ ok: true }, 200, H);
  }

  if (kind.startsWith("admin/")) return handleAdmin(request, env, db, kind, body, me, H);
  if (kind === "notam/live") {   // AEROTHAI NOTAM Thai list — internal use: served to signed-in accounts only
    const m = await db.prepare("SELECT batch, fetched, count FROM notam_live_meta WHERE id = 1").first().catch(() => null);
    if (!m) return json({ fetched: 0, count: 0, none: true }, 200, H);
    if (+url.searchParams.get("have") === m.fetched) return json({ fetched: m.fetched, count: m.count, same: true }, 200, H);
    const parts = (await db.prepare("SELECT data FROM notam_live_part WHERE batch = ? ORDER BY part").bind(m.batch).all()).results || [];
    const data = parts.map(p => p.data).join(""); if (!data.startsWith("{")) return err("NOTAM data unreadable", 500, H);
    return new Response(`{"fetchedMs":${m.fetched},` + data.slice(1), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...H } });
  }

  if (kind === "sync" && request.method === "GET") {
    const since = Math.max(0, +url.searchParams.get("since") || 0);
    const rows = (await db.prepare("SELECT k, v, updated, rev FROM items WHERE user_id = ? AND rev > ? ORDER BY rev").bind(me.uid, since).all()).results || [];
    return json({ rev: rows.length ? Math.max(since, ...rows.map(r => r.rev)) : since, items: rows }, 200, H);
  }
  if (kind === "sync" && request.method === "POST") {
    const items = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
    for (const it of items) { if (!it || !KEY_RE.test(String(it.k)) || typeof it.v !== "string" || !(+it.updated > 0)) return err(`invalid item ${String(it && it.k).slice(0, 40)}`, 400, H); if (it.v.length > MAX_ITEM) return err(`item too large: ${it.k}`, 413, H); }
    const used = await db.prepare("SELECT COALESCE(SUM(LENGTH(v)),0) AS b FROM items WHERE user_id = ?").bind(me.uid).first();
    if (used.b + items.reduce((s, i) => s + i.v.length, 0) > MAX_USER_BYTES) return err("พื้นที่บัญชีเต็ม (20 MB)", 413, H);
    const keys = items.map(i => i.k), cur = new Map();
    if (keys.length) for (const r of (await db.prepare(`SELECT k, v, updated FROM items WHERE user_id = ? AND k IN (${keys.map(() => "?").join(",")})`).bind(me.uid, ...keys).all()).results || []) cur.set(r.k, r);
    // tombstones for union keys (sent in the same request or stored)
    const tomb = {}; for (const [k, dk] of Object.entries(UNION_KEYS)) { const sent = items.find(i => i.k === dk); let t = []; try { t = JSON.parse(sent ? sent.v : (cur.get(dk) || {}).v || (await db.prepare("SELECT v FROM items WHERE user_id = ? AND k = ?").bind(me.uid, dk).first() || {}).v || "[]"); } catch (_) {} tomb[k] = t; }
    const dead = {};
    for (const [k, L] of Object.entries(LISTS)) { if (!keys.includes(k) && !keys.includes(L.del)) continue;
      const st = cur.get(L.del) || await db.prepare("SELECT v FROM items WHERE user_id = ? AND k = ?").bind(me.uid, L.del).first(), sent = items.find(i => i.k === L.del);
      dead[L.del] = mergeDead(parse(st && st.v, {}), parse(sent && sent.v, {})); }
    const rev = now, stmts = [], back = [];
    for (const it of items) {
      const old = cur.get(it.k); let v = it.v, updated = +it.updated;
      if (UNION_KEYS[it.k]) { v = unionMerge(old ? old.v : "[]", it.v, tomb[it.k]); updated = Math.max(updated, old ? old.updated : 0); }
      else if (LISTS[it.k] || isDead(it.k)) { v = JSON.stringify(LISTS[it.k] ? (updated === 1 ? mergeList(it.k, parse(it.v, []), parse(old && old.v, []), dead[LISTS[it.k].del]) : mergeList(it.k, parse(old && old.v, []), parse(it.v, []), dead[LISTS[it.k].del])) : dead[it.k]); updated = Math.max(updated, old ? old.updated : 0); }
      else if (old && old.updated > updated) { back.push({ k: it.k, v: old.v, updated: old.updated, rev: old.rev }); continue; }   // server copy is newer
      if (v !== it.v) back.push({ k: it.k, v, updated, rev });   // also when nothing changes here: the device lacks something
      if (old && old.v === v && old.updated === updated) continue;
      stmts.push(db.prepare("INSERT INTO items (user_id, k, v, updated, rev) VALUES (?,?,?,?,?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v, updated = excluded.updated, rev = excluded.rev").bind(me.uid, it.k, v, updated, rev));
    }
    if (stmts.length) {
      await snapshotIfDue(db, me.uid).catch(e => console.error("snapshot failed", e && e.message));   // daily backup of the state before today's changes; must never block the sync
      await db.batch(stmts);
    }
    return json({ rev: stmts.length ? rev : 0, items: back }, 200, H);
  }
  if (kind === "backups" && request.method === "GET") {
    const rows = (await db.prepare("SELECT id, created, bytes FROM snapshots WHERE user_id = ? ORDER BY created DESC").bind(me.uid).all()).results || [];
    return json({ backups: rows }, 200, H);
  }
  if (kind === "backups/lost") {
    const now_ = new Map(((await db.prepare("SELECT k, v FROM items WHERE user_id = ?").bind(me.uid).all()).results || []).map(r => [r.k, r.v])), found = new Map();
    const ids = (await db.prepare("SELECT id, created FROM snapshots WHERE user_id = ? ORDER BY created DESC").bind(me.uid).all()).results || [];
    for (const { id, created } of ids) {   // one at a time: each can be large
      const s = await db.prepare("SELECT data FROM snapshots WHERE id = ? AND user_id = ?").bind(id, me.uid).first();
      for (const r of parse(s && s.data, [])) { const L = LISTS[r.k]; if (!L) continue;
        const have = new Set(parse(now_.get(r.k), []).map(L.id)), gone = parse(now_.get(L.del), {});
        for (const x of parse(r.v, [])) { if (!x || x.id == null) continue; const i = L.id(x), fk = r.k + "|" + i; if (!have.has(i) && !found.has(fk)) found.set(fk, { k: r.k, item: x, at: created, deleted: Object.hasOwn(gone, i) }); } }
    }
    return json({ items: [...found.values()] }, 200, H);
  }
  if (kind === "backups/restore") {
    const s = await db.prepare("SELECT data FROM snapshots WHERE id = ? AND user_id = ?").bind(+body.id || 0, me.uid).first(); if (!s) return err("ไม่พบข้อมูลสำรอง", 404, H);
    await snapshotIfDue(db, me.uid);
    const rows = JSON.parse(s.data), rev = now;
    for (const r of rows) if (LISTS[r.k]) r.v = JSON.stringify(parse(r.v, []).map(x => LISTS[r.k].stamp(x, now)));   // newer than any later deletion
    // restored values become the newest version on every device
    await db.batch(rows.map(r => db.prepare("INSERT INTO items (user_id, k, v, updated, rev) VALUES (?,?,?,?,?) ON CONFLICT(user_id, k) DO UPDATE SET v = excluded.v, updated = excluded.updated, rev = excluded.rev").bind(me.uid, r.k, r.v, now, rev)));
    return json({ ok: true, rev, count: rows.length }, 200, H);
  }
  return err("not found", 404, H);
}

// ---------------------------------------------------------------------------------------------
// ADMIN — account management
async function owners(env, db) {
  const list = String(env.SYNC_ADMIN || "").split(/[\s,;]+/).map(cleanUser).filter(userOk);
  if (list.length) return list;
  const r = await db.prepare("SELECT username FROM users ORDER BY id LIMIT 1").first();
  return r ? [r.username] : [];
}
async function roleOf(env, db, uid, username) {
  if ((await owners(env, db)).includes(username)) return "owner";
  const m = await db.prepare("SELECT role, disabled FROM user_meta WHERE user_id = ?").bind(uid).first();
  return m && m.role === "admin" && !m.disabled ? "admin" : "user";
}
const tempPassword = () => { const A = "abcdefghjkmnpqrstuvwxyz23456789", r = rnd(10); return [...r].map(x => A[x % A.length]).join(""); };

async function handleAdmin(request, env, db, kind, body, me, H) {
  const myRole = await roleOf(env, db, me.uid, me.username);
  if (myRole === "user") return err("เฉพาะผู้ดูแลระบบ", 403, H);
  const now = Date.now(), own = await owners(env, db);
  const log = (action, target) => db.prepare("INSERT INTO admin_log (at, admin, action, target) VALUES (?,?,?,?)").bind(now, me.username, action, target);

  if (kind === "admin/users" && request.method === "GET") {
    const rows = (await db.prepare(`SELECT u.id, u.username, u.created, u.locked_until,
        COALESCE(m.role, 'user') AS role, COALESCE(m.disabled, 0) AS disabled, COALESCE(m.note, '') AS note,
        MAX(COALESCE(m.last_active, 0), COALESCE((SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id), 0)) AS last_active,
        (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires > ?) AS devices,
        (SELECT COALESCE(SUM(LENGTH(v)), 0) FROM items i WHERE i.user_id = u.id) AS bytes,
        (SELECT COUNT(*) FROM items i WHERE i.user_id = u.id) AS items,
        (SELECT CASE WHEN json_valid(v) THEN json_array_length(v) ELSE 0 END FROM items i WHERE i.user_id = u.id AND i.k = 'thv8_flights') AS flights,
        (SELECT COUNT(*) FROM snapshots b WHERE b.user_id = u.id) AS backups
      FROM users u LEFT JOIN user_meta m ON m.user_id = u.id ORDER BY u.created`).bind(now).all()).results || [];
    const users = rows.map(r => ({ ...r, role: own.includes(r.username) ? "owner" : r.role === "admin" ? "admin" : "user", disabled: !!r.disabled, locked: r.locked_until > now, flights: r.flights || 0, me: r.id === me.uid }));
    const act = d => users.filter(u => u.last_active > now - d * 864e5).length;
    const stats = { total: users.length, max: MAX_USERS, admins: users.filter(u => u.role !== "user").length, disabled: users.filter(u => u.disabled).length,
      active1: act(1), active7: act(7), active30: act(30), new30: users.filter(u => u.created > now - 30 * 864e5).length,
      bytes: users.reduce((s, u) => s + u.bytes, 0), invite: !!env.SYNC_INVITE, ownerFromSecret: !!String(env.SYNC_ADMIN || "").trim() };
    return json({ stats, users, me: { username: me.username, role: myRole } }, 200, H);
  }
  if (kind === "admin/log" && request.method === "GET") {
    const rows = (await db.prepare("SELECT at, admin, action, target FROM admin_log ORDER BY id DESC LIMIT 200").all()).results || [];
    return json({ log: rows }, 200, H);
  }
  if (kind !== "admin/user" || request.method !== "POST") return err("not found", 404, H);

  const t = await db.prepare("SELECT * FROM users WHERE id = ?").bind(+body.id || 0).first(); if (!t) return err("ไม่พบผู้ใช้", 404, H);
  const tRole = await roleOf(env, db, t.id, t.username), self = t.id === me.uid, a = String(body.action || "");
  // admins manage ordinary users; only the owner manages admins; nobody suspends, deletes or demotes the owner from here
  if (!self && tRole !== "user" && myRole !== "owner") return err("เฉพาะเจ้าของระบบจัดการผู้ดูแลคนอื่นได้", 403, H);
  if (["disable", "delete", "role"].includes(a) && (self || tRole === "owner")) return err(self ? "ทำกับบัญชีตัวเองไม่ได้" : "ทำกับบัญชีเจ้าของระบบไม่ได้", 403, H);
  const meta = (col, val) => db.prepare(`INSERT INTO user_meta (user_id, ${col}) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ${col} = excluded.${col}`).bind(t.id, val);

  if (a === "rename") {
    const u = cleanUser(body.username);
    if (!userOk(u)) return err("ชื่อผู้ใช้ต้องเป็น a-z 0-9 . _ - ยาว 3–32 ตัว", 400, H);
    if (tRole === "owner" && own.length && String(env.SYNC_ADMIN || "").trim()) return err("ชื่อเจ้าของระบบกำหนดใน SYNC_ADMIN — เปลี่ยนที่ secret ก่อน", 403, H);
    if (u === t.username) return json({ ok: true }, 200, H);
    if (await db.prepare("SELECT 1 FROM users WHERE username = ?").bind(u).first()) return err("ชื่อผู้ใช้นี้ถูกใช้แล้ว", 409, H);
    await db.batch([db.prepare("UPDATE users SET username = ? WHERE id = ?").bind(u, t.id), log("เปลี่ยนชื่อ → " + u, t.username)]);
    return json({ ok: true }, 200, H);
  }
  if (a === "note") { const n = String(body.note || "").slice(0, 200); await db.batch([meta("note", n), log("บันทึกหมายเหตุ", t.username)]); return json({ ok: true }, 200, H); }
  if (a === "role") {
    if (myRole !== "owner") return err("เฉพาะเจ้าของระบบแต่งตั้งผู้ดูแลได้", 403, H);
    const r = body.role === "admin" ? "admin" : "user";
    await db.batch([meta("role", r), log(r === "admin" ? "ตั้งเป็นผู้ดูแล" : "ถอดสิทธิ์ผู้ดูแล", t.username)]);
    return json({ ok: true }, 200, H);
  }
  if (a === "disable" || a === "enable") {
    const st = [meta("disabled", a === "disable" ? 1 : 0), log(a === "disable" ? "ระงับบัญชี" : "เปิดใช้บัญชี", t.username)];
    if (a === "disable") st.push(db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id));
    await db.batch(st); return json({ ok: true }, 200, H);
  }
  if (a === "password") {   // temporary password; the user's salt is kept (the recovery code hash uses it); all devices signed out
    const pw = tempPassword();
    await db.batch([db.prepare("UPDATE users SET pw_hash = ?, failed = 0, locked_until = 0 WHERE id = ?").bind(await pbkdf2(pw, t.salt, t.iter), t.id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id), log("รีเซ็ตรหัสผ่าน", t.username)]);
    return json({ ok: true, password: pw }, 200, H);
  }
  if (a === "signout") { await db.batch([db.prepare("DELETE FROM sessions WHERE user_id = ?" + (self ? " AND token_hash != ?" : "")).bind(...(self ? [t.id, me.th] : [t.id])), log("ออกจากระบบทุกเครื่อง", t.username)]); return json({ ok: true }, 200, H); }
  if (a === "unlock") { await db.batch([db.prepare("UPDATE users SET failed = 0, locked_until = 0 WHERE id = ?").bind(t.id), log("ปลดล็อก", t.username)]); return json({ ok: true }, 200, H); }
  if (a === "delete") {
    if (cleanUser(body.confirm) !== t.username) return err("พิมพ์ชื่อผู้ใช้ให้ตรงเพื่อยืนยันการลบ", 400, H);
    await db.batch(["items", "snapshots", "sessions", "user_meta"].map(x => db.prepare(`DELETE FROM ${x} WHERE user_id = ?`).bind(t.id))
      .concat(db.prepare("DELETE FROM users WHERE id = ?").bind(t.id), log("ลบบัญชี", t.username)));
    return json({ ok: true }, 200, H);
  }
  return err("unknown action", 400, H);
}
