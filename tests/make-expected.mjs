// Writes expected.json in each fixture folder that has none (or all with --all): a summary of what the
// current parsers read from the saved files. fixtures.test.mjs compares against it, so a later parser
// change that reads a saved file differently fails. Review the summary when you add a new fixture.
//   node tests/make-expected.mjs [--all]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureDirs } from "./helpers.mjs";
import { parseSeriesText } from "../scripts/fetch-notam.mjs";
import { parseEnr51, parseTadiz } from "../scripts/fetch-airspace.mjs";

const say = m => console.log(process.env.GITHUB_ACTIONS ? `::notice::${m}` : m);
export function notamSummary(s) {
  return { listDate: s.listDate, nil: s.nil, count: s.list.length, cancelled: [...s.cancelled].sort(),
    notams: s.list.map(n => ({ id: n.id, icao: n.icao, category: n.category, valid: n.valid, body: n.body })) };
}
const rnd = p => p.map(v => Math.round(v * 1e4) / 1e4);
export function airspaceSummary(areas, problems, tadiz) {
  const types = {}; for (const a of areas) types[a.type] = (types[a.type] || 0) + 1;
  return { count: areas.length, types, problems,
    areas: areas.map(a => ({ id: a.id, part: a.part, upper: a.upper.txt, lower: a.lower.txt, activity: a.activity, amc: a.amc, approx: a.approx, kind: a.kind || null,
      points: a.ring ? a.ring.length : 0, first: a.ring ? rnd(a.ring[0]) : null })),
    tadiz: tadiz ? { points: tadiz.ring.length, gulf: tadiz.gulfPts, andaman: tadiz.andamanPts } : null };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const all = process.argv.includes("--all");
  for (const dir of fixtureDirs("notam")) {
    const out = path.join(dir, "expected.json"); if (fs.existsSync(out) && !all) continue;
    const series = {};
    for (const f of fs.readdirSync(dir).filter(f => /^series-[A-Z]\.txt$/.test(f)).sort()) series[f[7]] = notamSummary(parseSeriesText(fs.readFileSync(path.join(dir, f), "utf8")));
    fs.writeFileSync(out, JSON.stringify({ series }, null, 1) + "\n");
    say(`${out}: ${Object.entries(series).map(([k, v]) => `${k} ${v.nil ? "NIL" : v.count}`).join(", ")}`);
  }
  for (const dir of fixtureDirs("aip")) {
    const out = path.join(dir, "expected.json"), f51 = path.join(dir, "enr-5.1.html"), f52 = path.join(dir, "enr-5.2.html");
    if ((fs.existsSync(out) && !all) || !fs.existsSync(f51)) continue;
    const { areas, problems } = parseEnr51(fs.readFileSync(f51, "utf8")), tadiz = fs.existsSync(f52) ? parseTadiz(fs.readFileSync(f52, "utf8")) : null;
    const s = airspaceSummary(areas, problems, tadiz);
    fs.writeFileSync(out, JSON.stringify(s, null, 1) + "\n");
    say(`${out}: ${s.count} areas ${JSON.stringify(s.types)}, ${problems.length} problem(s), TADIZ ${tadiz ? "ok" : "none"}`);
  }
}
