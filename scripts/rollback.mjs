// Bring back the app code of an older version as a NEW version. Then: npm run build, test, PR.
// usage: node scripts/rollback.mjs 4.79
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const v = (process.argv[2] || "").replace(/^v/, ""), F = "data/changelog.json", log = JSON.parse(fs.readFileSync(F, "utf8")), e = log.slice(1).find(x => x.v === v);
if (!e) { console.error(`no older version "${v}" — known: ${log.slice(1).map(x => x.v).join(", ")}`); process.exit(1); }
// the commit that brought the version in (older entries carry it as sha)
const sha = e.sha || git("log", "--reverse", "--format=%H", "--pickaxe-regex", `-S"v": ?"${v.replace(".", "\\.")}"`, "--", F).split("\n")[0];
if (!sha) { console.error(`commit of ${v} not found (shallow clone?)`); process.exit(1); }
// app code only: data, Worker, Actions and build scripts stay as they are now
git("checkout", sha, "--", "index.html", "manifest.webmanifest", "js", "css/app.src.css", "tailwind.config.cjs", "scripts/sw.template.js");
const [a, b] = log[0].v.split(".").map(Number), date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" }).format(new Date());
log.unshift({ v: `${a}.${b + 1}`, date, items: [`ย้อนกลับไปใช้แอปแบบเวอร์ชัน ${v}`] });
fs.writeFileSync(F, "[\n" + log.map(x => "  " + JSON.stringify(x)).join(",\n") + "\n]\n");
console.log(`app code of ${v} (${sha.slice(0, 7)}) → version ${log[0].v}. Next: npm run build, npm test, node scripts/smoke-test.mjs`);
