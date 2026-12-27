/* Merging of the saved-route and saved-waypoint lists, item by item — shared by the app (bundled in front of
   js/app.js by the build) and the sync Worker (sync.js), so an older copy of a list can never wipe out items
   added on another device. Deletions are remembered as { id: time }; the newest edit of an item wins. */
(function (root) {
  const LISTS = {
    thai_heli_vfr_saved_routes_v1: { del: "thv9_routes_del", id: r => String(r.id), at: r => +r.updatedAt || 0, stamp: (r, t) => ({ ...r, updatedAt: t }) },
    thai_heli_vfr_saved_waypoints_v1: { del: "thv9_wps_del", id: w => String(w.id).toLowerCase(), at: w => +w.t || 0, stamp: (w, t) => ({ ...w, t }) }
  };
  const arr = x => Array.isArray(x) ? x : [], ok = r => r && r.id != null;
  // incoming order first, then what only the stored list has; same time = incoming wins
  function merge(key, stored, incoming, dead) {
    const L = LISTS[key], m = new Map(), D = dead || {};
    for (const r of [...arr(incoming), ...arr(stored)]) {
      if (!ok(r)) continue; const id = L.id(r), old = m.get(id);
      if (Object.hasOwn(D, id) && D[id] >= L.at(r)) continue;
      if (!old || L.at(r) > L.at(old)) m.set(id, r);
    }
    return [...m.values()];
  }
  function mergeDead(a, b) {
    const o = {}; for (const d of [a, b]) if (d && typeof d === "object" && !Array.isArray(d)) for (const [k, t] of Object.entries(d)) if (+t > (Object.hasOwn(o, k) ? o[k] : 0)) o[k] = +t;
    return Object.fromEntries(Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 500));
  }
  const same = (key, a, b) => { const f = l => JSON.stringify(arr(l).filter(ok).map(r => [LISTS[key].id(r), LISTS[key].at(r)]).sort()); return f(a) === f(b); };
  const isDead = k => Object.values(LISTS).some(l => l.del === k);
  root.ListMerge = { LISTS, merge, mergeDead, same, isDead };
})(globalThis);
