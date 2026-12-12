// Smoke test — loads the built app in Chromium at phone, tablet and desktop sizes and fails on
// any uncaught page error. Runs in CI before every deploy (.github/workflows/pages.yml).
//   node scripts/smoke-test.mjs        (needs: playwright + its Chromium)
// External hosts are blocked so the result does not depend on map tiles, weather APIs etc.
// being reachable — the app must cope with them being offline anyway.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let pw; try { pw = require("playwright"); } catch (_) { pw = await import("playwright"); }
const { chromium, devices } = pw;

const PORT = 8000 + Math.floor(Math.random() * 900);
const BASE = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, [path.join(ROOT, "scripts/serve.mjs")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
await new Promise(r => setTimeout(r, 800));

const failures = [];
const fail = (where, msg) => { failures.push(`[${where}] ${msg}`); console.log(`  ✗ ${msg}`); };
const ok = msg => console.log(`  ✓ ${msg}`);

const SIZES = [
  ["iPhone 13", devices["iPhone 13"]],
  ["Pixel 7", devices["Pixel 7"]],
  ["Tablet 820x1180", { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ["Desktop 1440x900", { viewport: { width: 1440, height: 900 } }]
];

const browser = await chromium.launch();
try {
  for (const [name, dev] of SIZES) {
    console.log(`• ${name}`);
    // Chromium runs every profile (an iPhone profile only sets UA + viewport).
    const { defaultBrowserType, ...opts } = dev;
    const ctx = await browser.newContext({ ...opts, geolocation: { latitude: 13.9126, longitude: 100.6068 }, permissions: ["geolocation"], timezoneId: "Asia/Bangkok" });
    await ctx.route(url => url.hostname !== "localhost", route => route.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));

    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForSelector("#map .leaflet-container, #map.leaflet-container", { timeout: 15000 }).then(() => ok("map loaded"), () => fail(name, "map did not initialise"));
    const build = await page.getAttribute("[data-build]", "data-build").catch(() => null);
    build ? ok(`build ${build}`) : fail(name, "data-build missing");

    // every bottom-sheet tab renders
    const tabs = await page.$$eval("[data-tab]", els => els.map(e => e.dataset.tab));
    for (const t of tabs) {
      await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`).click(), t);
      await page.waitForTimeout(150);
      const shown = await page.evaluate(t => { const p = document.getElementById(`tab-${t}`); return !!p && !p.classList.contains("hidden"); }, t);
      if (!shown) fail(name, `tab "${t}" did not open`);
    }
    ok(`${tabs.length} tabs opened`);

    // flight data pop-up opens and closes over the planning map
    if (await page.$("#btn-flydata")) {
      await page.evaluate(() => document.getElementById("btn-flydata").click());
      await page.waitForTimeout(500);
      const open = await page.evaluate(() => !document.getElementById("fly-overlay").classList.contains("hidden"));
      await page.evaluate(() => document.getElementById("btn-flydata").click());
      open ? ok("flight data pop-up toggled") : fail(name, "flight data pop-up did not open");
    }

    // service worker installs (offline use depends on it)
    const sw = await page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 15000))]));
    sw ? ok("service worker ready") : fail(name, "service worker not ready after 15 s");

    await page.waitForTimeout(1500);
    errors.length ? errors.forEach(e => fail(name, `page error: ${e}`)) : ok("no page errors");
    await ctx.close();
  }

  // NOTAM staleness warnings (pure logic)
  console.log("• NOTAM staleness logic");
  const ctx = await browser.newContext();
  await ctx.route(url => url.hostname !== "localhost", route => route.abort());
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "load" });
  const r = await page.evaluate(() => {
    const now = Date.parse("2026-12-06T16:00:00Z"), srv = listDate => ({ server: true, listDate });
    return {
      fresh: notamStaleWarnings(srv("1 DEC 2026"), { checked: "2026-12-06T10:00:00Z" }, now).length,
      oldCheck: notamStaleWarnings(srv("1 DEC 2026"), { checked: "2026-12-04T10:00:00Z" }, now).length,
      oldList: notamStaleWarnings(srv("1 OCT 2026"), { checked: "2026-12-06T10:00:00Z" }, now).length,
      noCheck: notamStaleWarnings(srv("1 DEC 2026"), { checked: null }, now).length,
      parsed: parseListDate("1 DEC 2026")?.toISOString(),
      bad: parseListDate("garbage")
    };
  });
  const expect = (cond, msg) => cond ? ok(msg) : fail("notam", msg);
  expect(r.fresh === 0, "fresh check + current list → no warning");
  expect(r.oldCheck === 1, "check older than 36 h → warning");
  expect(r.oldList === 1, "list older than 40 days → warning");
  expect(r.noCheck === 0, "no check stamp (local / first deploy) → no warning");
  expect(r.parsed === "2026-12-01T00:00:00.000Z" && r.bad === null, "list date parser");

  // Airspace "Time of activity" reader (TAE-28/TAE-30): every published area must get a schedule,
  // and known schedules give the right status (day names = local Thai day)
  console.log("• Airspace time of activity");
  const a = await page.evaluate(async () => {
    const d = await (await fetch("data/airspace-th.json")).json();
    const unread = d.areas.filter(x => aspSchedule({ ...x }) === null).map(x => `${x.id} ${x.part || ""}: ${x.activity}`);
    const st = (activity, iso, extra = {}) => aspStatusAt({ id: "VT D999", ring: [[13.7, 100.5]], activity, ...extra }, new Date(iso));
    return {
      n: d.areas.length, unread,
      monMorning: st("MON - FRI, 2300-1000", "2026-12-06T23:30:00Z"),   // Sun 23:30Z = Mon 06:30 ICT
      sunMorning: st("MON - FRI, 2300-1000", "2026-12-12T23:30:00Z"),   // Sat 23:30Z = Sun 06:30 ICT
      monAfternoon: st("MON - FRI, 2300-1000", "2026-12-07T10:30:00Z"), // Mon 17:30 ICT, after 1000Z
      h24: st("H24", "2026-12-07T03:00:00Z"),
      notam: st("Notified by NOTAM", "2026-12-07T03:00:00Z"),
      unk: st("See remarks", "2026-12-07T03:00:00Z")
    };
  });
  expect(a.n > 0 && a.unread.length === 0, `time of activity read for ${a.n - a.unread.length}/${a.n} areas${a.unread.length ? " — not read: " + a.unread.slice(0, 5).join("; ") : ""}`);
  expect(a.monMorning === "on" && a.sunMorning === "off" && a.monAfternoon === "off", "MON-FRI 2300-1000 → Mon 06:30 ICT on, Sun 06:30 off, Mon 17:30 off");
  expect(a.h24 === "on" && a.notam === "notam" && a.unk === "unk", "H24 / by NOTAM / unreadable");
  await ctx.close();
} finally {
  await browser.close();
  server.kill();
}

if (failures.length) { console.error(`\n${failures.length} failure(s):\n${failures.join("\n")}`); process.exit(1); }
console.log("\nAll smoke checks passed");
