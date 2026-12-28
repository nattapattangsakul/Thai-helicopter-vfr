// Shared helpers for the parser tests (node:test, no extra dependencies).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const r = (...p) => path.join(ROOT, ...p);
export const readJson = (...p) => JSON.parse(fs.readFileSync(r(...p), "utf8"));
export const readText = (...p) => fs.readFileSync(r(...p), "utf8");

// js/notam-parser.js is a classic script (bundled into the app) — load it the way fetch-notam.mjs does
if (!globalThis.NotamParser) vm.runInThisContext(readText("js/notam-parser.js"));
export const NotamParser = globalThis.NotamParser;
if (!globalThis.FlightCalc) vm.runInThisContext(readText("js/flight-calc.js"));
export const FlightCalc = globalThis.FlightCalc;

// fixture folders: tests/fixtures/<kind>/<name>/ (see tests/README.md)
export function fixtureDirs(kind) {
  const base = r("tests/fixtures", kind);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).map(d => path.join(base, d)).filter(d => fs.statSync(d).isDirectory()).sort();
}

// ENR 5.1-style table rebuilt from the AIP text that data/airspace-th.json keeps for every area
// (desc, limits, remarks). Consecutive parts of one area with identical limits/remarks shared a cell.
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function enr51FromPublished(areas) {
  const key = a => JSON.stringify([a.id, a.name, a.upper, a.lower, a.remarks]), cells = [];
  areas.forEach((a, i) => {
    const prev = areas[i - 1], isPart = /^Area\s*\d/i.test(a.desc), cont = isPart && prev && prev.id === a.id && prev.name === a.name;
    if (cont && key(prev) === key(a)) { cells[cells.length - 1].desc += " " + a.desc; return; }
    const head = isPart && !cont ? (/civil training/i.test(a.part || "") ? a.name + " " : `${a.id.replace(" ", "")} ${a.name} `) : "";
    cells.push({ a, desc: head + a.desc });
  });
  return `<table>${cells.map(({ a, desc }) => `<tr><td>${esc(desc)}</td><td>${esc(a.upper.txt)} / ${esc(a.lower.txt)}</td><td>${esc(a.remarks)}</td></tr>`).join("\n")}</table>`;
}
