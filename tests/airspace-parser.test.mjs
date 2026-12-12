// AIP ENR 5.1 parser (scripts/fetch-airspace.mjs → parseEnr51).
// data/airspace-th.json keeps, for every area, the AIP text it was built from (desc, limits, remarks).
// These tests put that real AIP text back into an ENR 5.1-style table, parse it again and require the
// same areas, shapes, limits and times of activity — so a parser change that alters any published
// area fails here before it reaches the app. (The full eAIP pages are tested in fixtures.test.mjs.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson, enr51FromPublished } from "./helpers.mjs";
import { parseEnr51 } from "../scripts/fetch-airspace.mjs";
import { checkAirspace } from "../scripts/lib/sanity.mjs";

const pub = readJson("data/airspace-th.json");
const { areas, problems } = parseEnr51(enr51FromPublished(pub.areas));

test("every published area is parsed again, with no problems", () => {
  assert.deepEqual(problems, []);
  assert.equal(areas.length, pub.areas.length);
  assert.deepEqual(areas.map(a => `${a.id} ${a.part || ""}`), pub.areas.map(a => `${a.id} ${a.part || ""}`));
});

test("shapes are identical to the published ones", () => {
  const diff = areas.filter((a, i) => JSON.stringify(a.ring) !== JSON.stringify(pub.areas[i].ring) || a.approx !== pub.areas[i].approx).map(a => `${a.id} ${a.part || ""}`);
  assert.deepEqual(diff, []);
});

test("upper/lower limits and time of activity are identical", () => {
  const diff = [];
  areas.forEach((a, i) => { const b = pub.areas[i];
    if (JSON.stringify([a.upper, a.lower]) !== JSON.stringify([b.upper, b.lower])) diff.push(`${a.id} ${a.part || ""}: limits ${a.upper.txt}/${a.lower.txt} vs ${b.upper.txt}/${b.lower.txt}`);
    if (a.activity !== b.activity || a.amc !== b.amc) diff.push(`${a.id} ${a.part || ""}: activity "${a.activity}" vs "${b.activity}"`); });
  assert.deepEqual(diff, []);
});

test("area types: P, R, D and TRA all present, ids look like AIP designators", () => {
  for (const t of ["P", "R", "D", "TRA"]) assert.ok(areas.some(a => a.type === t), `no ${t} areas`);
  for (const a of areas) assert.match(a.id, /^VT (P|R|D|TRA)\d+[A-Z]?$/);
});

test("circle and semi-circle geometry follow the published centre and radius", () => {
  const nm = (p, q) => { const rad = d => d * Math.PI / 180, h = Math.sin(rad(q[0] - p[0]) / 2) ** 2 + Math.cos(rad(p[0])) * Math.cos(rad(q[0])) * Math.sin(rad(q[1] - p[1]) / 2) ** 2; return 2 * 3440.065 * Math.asin(Math.sqrt(h)); };
  const { areas: [c] } = parseEnr51(`<table><tr><td>VTR99 TEST A circle 5 NM radius centred at 133000N 1003000E</td><td>5,000 ft AMSL / GND</td><td>Time of activity : H24</td></tr></table>`);
  assert.equal(c.kind, "circle"); assert.equal(c.radius, 5); assert.deepEqual(c.center, [13.5, 100.5]);
  for (const p of c.ring) assert.ok(Math.abs(nm([13.5, 100.5], p) - 5) < 0.01);
  assert.equal(c.upper.ft, 5000); assert.equal(c.lower.ft, 0); assert.equal(c.activity, "H24");
  const semi = pub.areas.find(a => a.kind === "semicircle");
  assert.ok(semi, "a published semi-circle area");
});

test("the published file passes the publish checks", () => {
  assert.deepEqual(checkAirspace(pub, pub), []);
});
