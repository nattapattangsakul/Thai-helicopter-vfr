// Sanity checks for freshly parsed NOTAM / airspace data (TAE-30).
// The "Update NOTAM" and "Update airspace" Actions call these before writing data/*.json:
// if a result looks abnormal (count dropped sharply, dates or coordinates unreadable …) the old file
// is kept, the Action fails with an error annotation (GitHub e-mails the failure) and nothing new
// reaches the app. Set FORCE_PUBLISH=1 (workflow_dispatch input "force") to publish anyway after
// checking the source by hand — e.g. an AIRAC that really removed many areas.
// Each check returns a list of problems (empty = looks normal). Pure functions, no I/O.

// Thailand + the Bangkok FIR with a margin (lat, lon)
export const REGION = { latMin: 4, latMax: 22, lonMin: 95, lonMax: 109 };
const inRegion = ([la, lo]) => la >= REGION.latMin && la <= REGION.latMax && lo >= REGION.lonMin && lo <= REGION.lonMax;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function parseListDate(s) {   // "1 DEC 2026" → Date (UTC) or null
  const m = String(s || "").match(/^(\d{1,2}) ([A-Z]{3}) (\d{4})$/), mi = m ? MONTHS.indexOf(m[2]) : -1;
  if (!m || mi < 0 || +m[1] < 1 || +m[1] > 31) return null;
  return new Date(Date.UTC(+m[3], mi, +m[1]));
}
export function parseStamp(s) {   // NOTAM date-time group YYMMDDhhmm → Date (UTC) or null
  const m = String(s || "").match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/); if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59) return null;
  return new Date(Date.UTC(2000 + y, mo - 1, d, h, mi));
}
export function parseValid(v) {   // "2609100000 - 2612081100" | "… - PERM" | "PERM"
  if (v === "PERM") return { perm: true };
  const m = String(v || "").match(/^(\d{10}) - (\d{10}|PERM)$/); if (!m) return null;
  const from = parseStamp(m[1]), to = m[2] === "PERM" ? null : parseStamp(m[2]);
  if (!from || (m[2] !== "PERM" && !to)) return null;
  return { from, to };
}

// one NOTAM series as written by scripts/fetch-notam.mjs: { list, cancelled, listDate, nil }
// prev: the same series from the currently published file (or null)
export function checkNotamSeries(k, cur, prev, { coords } = {}) {
  const p = [], list = cur.list || [];
  const date = parseListDate(cur.listDate);
  if (!date) p.push(`Series ${k}: list date not read ("${cur.listDate}")`);
  if (!list.length && !cur.nil) p.push(`Series ${k}: no NOTAMs parsed and the list does not say NIL`);
  if (k === "J" && list.length < 5) p.push(`Series J: only ${list.length} NOTAMs parsed`);
  const ids = new Set();
  let badValid = 0, badCoord = 0;
  for (const n of list) {
    if (!/^[A-Z]\d{4}\/\d{2}$/.test(n.id || "")) p.push(`Series ${k}: bad NOTAM id "${n.id}"`);
    else if (n.id[0] !== k) p.push(`Series ${k}: ${n.id} belongs to another series`);
    if (ids.has(n.id)) p.push(`Series ${k}: ${n.id} listed twice`); ids.add(n.id);
    const v = parseValid(n.valid); if (!v || (v.to && v.from && v.to < v.from)) badValid++;
    if (!n.title || !n.body) p.push(`Series ${k}: ${n.id} has no text`);
    if (n.geo && !inRegion([n.geo.lat, n.geo.lon])) badCoord++;
    else if (coords) for (const pt of coords(n.body || "")) if (!inRegion(pt)) { badCoord++; break; }
  }
  if (badValid) p.push(`Series ${k}: ${badValid} NOTAM(s) with unreadable validity`);
  if (badCoord) p.push(`Series ${k}: ${badCoord} NOTAM(s) with coordinates outside Thailand`);
  if (prev && !prev.nil) {
    const pn = (prev.list || []).length, pd = parseListDate(prev.listDate);
    // a list normally changes by a few percent a day; half of it disappearing means the parser broke
    if (pn >= 10 && list.length < pn * 0.5) p.push(`Series ${k}: ${list.length} NOTAMs, was ${pn} — dropped by more than half`);
    if (pd && date && date < pd) p.push(`Series ${k}: list date ${cur.listDate} is older than the published ${prev.listDate}`);
  }
  return p;
}

// data/airspace-th.json body: { areas, tadiz, airac } ; prev: the published file (or null)
export function checkAirspace(cur, prev) {
  const p = [], areas = cur.areas || [], count = t => areas.filter(a => a.type === t).length;
  if (areas.length < 40) p.push(`only ${areas.length} areas parsed`);
  const withRing = areas.filter(a => Array.isArray(a.ring) && a.ring.length >= 4);
  if (withRing.length < areas.length * 0.9) p.push(`only ${withRing.length}/${areas.length} areas have a shape`);
  for (const a of withRing) {
    if (!a.ring.every(inRegion)) p.push(`${a.id}${a.part ? " " + a.part : ""}: shape outside Thailand`);
    const f = a.ring[0], l = a.ring[a.ring.length - 1]; if (Math.abs(f[0] - l[0]) > 1e-4 || Math.abs(f[1] - l[1]) > 1e-4) p.push(`${a.id}: outline not closed`);
  }
  for (const t of ["P", "R", "D"]) if (!count(t)) p.push(`no ${t} areas parsed`);
  const noAct = areas.filter(a => !a.activity).length;
  if (noAct > areas.length * 0.1) p.push(`${noAct}/${areas.length} areas without "Time of activity"`);
  const noLim = areas.filter(a => !a.upper || a.upper.ft == null || !a.lower || a.lower.ft == null).length;
  if (noLim > areas.length * 0.1) p.push(`${noLim}/${areas.length} areas without readable upper/lower limits`);
  if (prev && Array.isArray(prev.areas)) {
    const pn = prev.areas.length;
    // an AIRAC adds or removes a handful of areas; losing more than 15 % means the parser broke
    if (pn >= 20 && areas.length < pn * 0.85) p.push(`${areas.length} areas, was ${pn} — dropped by more than 15 %`);
    for (const t of ["P", "R", "D", "TRA"]) { const was = prev.areas.filter(a => a.type === t).length, now = count(t); if (was >= 4 && now < was * 0.6) p.push(`${t} areas ${now}, was ${was}`); }
    if (prev.tadiz && !cur.tadiz) p.push("TADIZ (ENR 5.2) not parsed, the published file has it");
  }
  if (cur.tadiz && (!cur.tadiz.ring || cur.tadiz.ring.length < 20 || !cur.tadiz.ring.every(inRegion))) p.push("TADIZ shape looks wrong");
  return p;
}

// print problems as GitHub error annotations; returns true when publishing should stop
export function reportProblems(what, problems, env = process.env) {
  if (!problems.length) return false;
  const force = env.FORCE_PUBLISH === "1" || env.FORCE_PUBLISH === "true";
  for (const x of problems) console.log(`::${force ? "warning" : "error"}::${what}: ${x}`);
  if (force) { console.log(`${what}: FORCE_PUBLISH set — publishing despite ${problems.length} problem(s)`); return false; }
  console.log(`${what}: result looks abnormal — keeping the published data. Check the source, fix the parser, or re-run with "force" if the change is real.`);
  return true;
}
