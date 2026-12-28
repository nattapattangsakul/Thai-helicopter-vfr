// Saves every version in data/changelog.json that has no tag yet as a tag + GitHub Release (run by release.yml).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const run = (c, ...a) => execFileSync(c, a, { encoding: "utf8" }).trim();
const F = "data/changelog.json", log = JSON.parse(fs.readFileSync(F, "utf8")), tags = new Set(run("git", "tag").split("\n"));
let bad = 0;
for (const e of [...log].reverse()) {
  if (tags.has(`v${e.v}`)) continue;
  const sha = e.sha || run("git", "log", "--reverse", "--format=%H", "--pickaxe-regex", `-S"v": ?"${e.v.replace(".", "\\.")}"`, "--", F).split("\n")[0];
  const build = run("git", "show", `${sha}:index.html`).match(/data-build="([^"]*)"/)?.[1];
  try {
    run("gh", "release", "create", `v${e.v}`, "--target", sha, "--title", `v${e.v} (${e.date})`, "--notes", `${e.items.map(t => "- " + t).join("\n")}\n\nbuild \`${build}\``, `--latest=${e === log[0]}`);
    console.log(`v${e.v} → ${sha.slice(0, 7)}`);
  } catch (x) { bad++; console.log(`::error::v${e.v}: ${String(x.stderr || x.message).slice(0, 300)}`); }
}
if (bad) process.exit(1);
