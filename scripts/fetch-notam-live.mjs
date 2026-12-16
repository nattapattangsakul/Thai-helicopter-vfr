// Live NOTAMs for signed-in members of the app (internal use within the organisation).
// Signs in to AEROTHAI's "NOTAM Thai" website (https://notamthai.aerothai.aero) with the AEROTHAI_USER /
// AEROTHAI_PASS secrets, requests every valid NOTAM of Bangkok FIR (VTBB), parses them with js/notam-parser.js
// and writes an SQL file that the "Update live NOTAM" Action loads into the Worker's D1 database. The Worker
// serves the list only to signed-in accounts (/notam/live) — it is never committed to the public repo, and this
// script prints counts only (the Action log of a public repo is public).
//
//   AEROTHAI_USER=… AEROTHAI_PASS=… node scripts/fetch-notam-live.mjs out.sql
// Needs playwright + Chromium (installed by the workflow).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { liveBlocks, liveTotal, liveValidAt } from "./lib/notam-live.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!globalThis.NotamParser) vm.runInThisContext(fs.readFileSync(path.join(ROOT, "js/notam-parser.js"), "utf8"));
const require = createRequire(import.meta.url);
const OUT = process.argv[2] || "notam-live.sql";
const USER = process.env.AEROTHAI_USER, PASS = process.env.AEROTHAI_PASS;
const LOGIN = "https://www.aerothai.aero/CASServices/Login.aspx?application=AIM&returnurl=https://notamthai.aerothai.aero/Login.aspx&originalReturnUrl=/";
const SITE = "https://notamthai.aerothai.aero/";
const FIR = "VTBB", MIN_TOTAL = 50, CHUNK_BYTES = 60000;
const scrub = s => (USER ? String(s).split(USER).join("<user>") : String(s)).slice(0, 400);

if (!USER || !PASS) { console.log("AEROTHAI_USER / AEROTHAI_PASS not set — nothing to do"); process.exit(0); }

const { chromium } = require("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(LOGIN, { waitUntil: "networkidle" });
  await page.fill("#UserName", USER); await page.fill("#Password", PASS);
  await Promise.all([
    page.waitForURL(u => /notamthai\.aerothai\.aero/.test(String(u)) && !/Login\.aspx/i.test(String(u)), { timeout: 45000 }),
    page.locator("#btnLogin button, #btnLogin").first().click()
  ]).catch(() => { throw new Error("sign-in failed (check the AEROTHAI_USER / AEROTHAI_PASS secrets)"); });
  await page.waitForLoadState("networkidle").catch(() => {});
  const go = async u => { for (let i = 0; ; i++) { try { return await page.goto(u, { waitUntil: "networkidle" }); } catch (e) { if (i >= 2) throw e; await page.waitForTimeout(2000); } } };

  await go(SITE + "NotamByFIR.aspx");
  await page.fill("#tb_fir", FIR);   // "All years" stays ticked
  const [res] = await Promise.all([page.context().waitForEvent("page"), page.locator("#bt_submit").click()]);   // the result opens in a new tab
  await res.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});
  const text1 = await res.evaluate(() => document.body.innerText);
  const total = liveTotal(text1), validAt = liveValidAt(text1);
  if (!total) throw new Error("result page not recognised (no NOTAM total)");
  const pages = Math.max(1, ...((await res.evaluate(() => [...document.querySelectorAll("a[href*='LoadPage']")].map(a => +((a.getAttribute("href").match(/LoadPage\((\d+)\)/) || [])[1] || 0))))));
  const texts = [text1];
  for (let n = 2; n <= pages; n++) {
    await Promise.all([res.waitForNavigation({ waitUntil: "networkidle", timeout: 90000 }), res.evaluate(k => window.LoadPage(k), n)]);
    texts.push(await res.evaluate(() => document.body.innerText));
  }
  const blocks = new Map(); texts.forEach(t => liveBlocks(t).forEach(b => blocks.set(b.id, b.text)));
  const parsed = NotamParser.parse([...blocks.values()].join("\n\n"));
  const cx = new Set(parsed.cancelled), list = parsed.list.filter(n => !cx.has(n.id));
  const bySeries = {}; list.forEach(n => { bySeries[n.id[0]] = (bySeries[n.id[0]] || 0) + 1; });
  console.log(`${FIR}: ${total} NOTAMs announced, ${pages} pages, ${blocks.size} read, ${list.length} parsed • ${Object.entries(bySeries).sort().map(([k, v]) => `${k} ${v}`).join(" • ")} • valid at ${validAt} UTC`);

  // publish guard: an abnormal result keeps the previous list (the Worker keeps serving it)
  if (total < MIN_TOTAL) throw new Error(`only ${total} NOTAMs announced — looks wrong, not published`);
  if (blocks.size < total * 0.95 || list.length < blocks.size * 0.9) throw new Error(`read ${blocks.size} / parsed ${list.length} of ${total} — not published`);

  const fetched = Date.now();
  const data = JSON.stringify({ source: "AEROTHAI NOTAM Thai — Request NOTAM by FIR", fir: FIR, validAt, fetched: new Date(fetched).toISOString(), total, count: list.length, list });
  // D1 limits one SQL statement to 100 KB: store the JSON in parts of a new batch, then switch the pointer
  const parts = []; let cur = "";
  for (const ch of data) { if (Buffer.byteLength(cur) + Buffer.byteLength(ch) > CHUNK_BYTES) { parts.push(cur); cur = ""; } cur += ch; }
  if (cur) parts.push(cur);
  const q = s => "'" + s.replace(/'/g, "''") + "'";
  const sql = [
    "CREATE TABLE IF NOT EXISTS notam_live_part (batch INTEGER NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (batch, part));",
    "CREATE TABLE IF NOT EXISTS notam_live_meta (id INTEGER PRIMARY KEY, batch INTEGER NOT NULL, fetched INTEGER NOT NULL, count INTEGER NOT NULL);",
    ...parts.map((p, i) => `INSERT INTO notam_live_part (batch, part, data) VALUES (${fetched}, ${i}, ${q(p)});`),
    `INSERT INTO notam_live_meta (id, batch, fetched, count) VALUES (1, ${fetched}, ${fetched}, ${list.length}) ON CONFLICT(id) DO UPDATE SET batch = excluded.batch, fetched = excluded.fetched, count = excluded.count;`,
    `DELETE FROM notam_live_part WHERE batch != ${fetched};`
  ].join("\n");
  fs.writeFileSync(OUT, sql + "\n");
  console.log(`wrote ${OUT}: ${parts.length} part(s), ${Math.round(Buffer.byteLength(data) / 1024)} KB`);
} catch (e) {
  console.log("::error::live NOTAM update failed: " + scrub(e.message));
  process.exitCode = 1;
} finally { await browser.close(); }
