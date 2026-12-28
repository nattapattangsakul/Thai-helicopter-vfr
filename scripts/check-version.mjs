// CI: a changed app must have a new version at the top of data/changelog.json.
// usage: node scripts/check-version.mjs <git ref of the published app, e.g. origin/main>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const ref = process.argv[2] || "origin/main";
const old = f => { try { return execFileSync("git", ["show", `${ref}:${f}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 }); } catch (_) { return null; } };
const build = s => s.match(/data-build="([^"]*)"/)?.[1], num = v => v.split(".").map(Number);
const log = JSON.parse(fs.readFileSync("data/changelog.json", "utf8")), top = log[0];
const die = m => { console.error("✗ " + m); process.exit(1); };
log.forEach((e, i) => {
  if (!/^\d+\.\d+$/.test(e.v) || !/^\d{4}-\d\d-\d\d$/.test(e.date) || !e.items?.length) die(`changelog entry ${e.v || i} is incomplete`);
  if (i) { const [a, b] = num(log[i - 1].v), [c, d] = num(e.v); if (a < c || (a === c && b <= d)) die(`changelog order: ${log[i - 1].v} above ${e.v}`); }
});
const app = fs.readFileSync(fs.readFileSync("index.html", "utf8").match(/assets\/app\.[0-9a-f]+\.js/)[0], "utf8");
if (!app.includes(`const APP_VERSION = "${top.v}"`)) die(`built app is not version ${top.v} — run npm run build`);
const oldIndex = old("index.html"), oldLog = old("data/changelog.json");
if (oldIndex && oldLog && build(oldIndex) !== build(fs.readFileSync("index.html", "utf8")) && JSON.parse(oldLog)[0].v === top.v) die(`the app changed but the version is still ${top.v} — add an entry to data/changelog.json`);
console.log(`✓ version ${top.v}`);
