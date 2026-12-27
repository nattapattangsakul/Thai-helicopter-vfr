import test from "node:test";
import assert from "node:assert/strict";
import "../cloudflare/wx-worker/list-merge.js";
const { merge, mergeDead, same } = globalThis.ListMerge, R = "thai_heli_vfr_saved_routes_v1", W = "thai_heli_vfr_saved_waypoints_v1";
const ids = l => l.map(x => x.id).sort().join();
test("items added on two devices are both kept", () => assert.equal(ids(merge(R, [{ id: "a" }, { id: "b" }], [{ id: "a" }, { id: "c" }], {})), "a,b,c"));
test("the newest edit of an item wins, either way round", () => {
  const o = { id: "a", name: "old", updatedAt: 1 }, n = { id: "a", name: "new", updatedAt: 2 };
  assert.equal(merge(R, [o], [n], {})[0].name, "new"); assert.equal(merge(R, [n], [o], {})[0].name, "new");
});
test("a deleted item stays deleted, unless saved again later", () => {
  assert.equal(merge(W, [{ id: "WP1", t: 5 }], [], { wp1: 9 }).length, 0); assert.equal(merge(W, [{ id: "WP1", t: 10 }], [], { wp1: 9 }).length, 1);
});
test("empty or broken lists never wipe the other side", () => { for (const bad of [[], null, undefined, "x", {}]) assert.equal(ids(merge(W, [{ id: "a" }], bad, null)), "a"); });
test("odd names are safe", () => assert.equal(merge(W, [], [{ id: "constructor" }, { id: "__proto__" }], {}).length, 2));
test("deletions merge to the latest time", () => assert.deepEqual(mergeDead({ a: 1, b: 5 }, { a: 3 }), { b: 5, a: 3 }));
test("same ignores order", () => assert.ok(same(W, [{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "a" }])));
