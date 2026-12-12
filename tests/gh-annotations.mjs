// node:test reporter that turns failed tests into GitHub error annotations, so a failure shows on the
// PR / run page without opening the log. Used in CI next to the normal "spec" reporter.
const esc = s => String(s).replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A");
export default async function* ghAnnotations(source) {
  for await (const ev of source) {
    if (ev.type !== "test:fail" || ev.data.details?.type === "suite") continue;
    const e = ev.data.details?.error, cause = e?.cause ?? e, msg = String(cause?.message ?? cause ?? "failed").slice(0, 1500);
    yield `::error title=${esc(ev.data.name).slice(0, 200)}::${esc(msg)}\n`;
  }
}
