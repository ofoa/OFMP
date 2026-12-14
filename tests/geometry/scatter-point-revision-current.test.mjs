import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import { FillClient } from "../../src/editor/fill/client.js";
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { executeFill } from "../../src/editor/fill/worker.js";
test("point-only scatter revisions reuse completed geometry, while zoom, undo and worker replacement send a fresh snapshot", async (t) => {
  const Original = globalThis.Worker,
    instances = [];
  class Fake {
    constructor() {
      instances.push(this);
      this.messages = [];
    }
    postMessage(m) {
      this.messages.push(m);
      this.onmessage({ data: { id: m.id, result: { ok: true } } });
    }
    terminate() {}
  }
  globalThis.Worker = Fake;
  t.after(() => {
    if (Original) globalThis.Worker = Original;
    else delete globalThis.Worker;
  });
  const c = new FillClient(),
    p = createProject();
  await c.request(p, 1, { mode: "scatter" }, 1);
  const old = instances[0].messages[0];
  assert.ok(old.snapshot);
  addFeature(p, "bench", [{ x: 100, y: 100 }]);
  c.reuseAfterPointEdit(p, 2);
  await c.request(p, 2, { mode: "scatter" }, 1);
  const next = instances[0].messages[1];
  assert.equal(next.reuseSnapshotFrom, old.revision);
  assert.ok(!next.snapshot);
  c.reuseAfterPointEdit(p, 3);
  await c.request(p, 3, { mode: "scatter" }, 2);
  assert.ok(
    instances[0].messages[2].snapshot,
    "changed scale reused physical widths",
  );
  await c.request(p, 4, { mode: "scatter" }, 2);
  assert.ok(
    instances[0].messages[3].snapshot,
    "an unmarked edit/undo must not reuse geometry",
  );
  c.reuseAfterPointEdit(p, 5);
  c.close({ keepSnapshot: true });
  await c.request(p, 5, { mode: "scatter" }, 2);
  assert.ok(instances[1].messages[0].snapshot);
  assert.ok(!instances[1].messages[0].reuseSnapshotFrom);
  c.close();
});
test("worker point-only revision transition preserves the city and rejects a stale transition", async () => {
  const p = createProject();
  p.extent = { width: 800, height: 600 };
  addFeature(p, "residential", [
    { x: 20, y: 20 },
    { x: 780, y: 20 },
    { x: 780, y: 580 },
    { x: 20, y: 580 },
  ]);
  addFeature(
    p,
    "footway",
    [
      { x: 40, y: 250 },
      { x: 760, y: 250 },
    ],
    { extensions: { smartRoad: { enabled: false } } },
  );
  const base = {
    mode: "scatter",
    scatterRange: "built",
    facilityCategory: "bench",
    point: { x: 300, y: 300 },
    options: {},
    previewOnly: true,
    seed: "reuse",
  };
  const a = await executeFill({
    ...base,
    snapshot: fillSnapshot(p),
    revision: "city-1",
  });
  const b = await executeFill({
    ...base,
    revision: "city-2",
    reuseSnapshotFrom: "city-1",
  });
  assert.deepEqual(b.parts, a.parts);
  assert.deepEqual(b.scatter, a.scatter);
  await assert.rejects(
    executeFill({
      ...base,
      revision: "city-3",
      reuseSnapshotFrom: "old-stale",
    }),
    /状态已变化/,
  );
  const valid = await executeFill({ ...base, revision: "city-2" });
  assert.deepEqual(valid.scatter, a.scatter);
  const block = await executeFill({
    ...base,
    scatterRange: "block",
    revision: "city-3",
    reuseSnapshotFrom: "city-2",
  });
  assert.ok(block && block.kind === "scatter");
});
test("scatter preview is stable within one range and commits the identical plan after moving the pointer or zooming", async () => {
  const p = createProject();
  p.extent = { width: 1000, height: 700 };
  addFeature(p, "residential", [
    { x: 20, y: 20 },
    { x: 980, y: 20 },
    { x: 980, y: 680 },
    { x: 20, y: 680 },
  ]);
  addFeature(
    p,
    "footway",
    [
      { x: 40, y: 350 },
      { x: 960, y: 350 },
    ],
    { extensions: { smartRoad: { enabled: false } } },
  );
  const base = {
    mode: "scatter",
    scatterRange: "built",
    facilityCategory: "bench",
    options: {},
  };
  const a = await executeFill({
    ...base,
    snapshot: fillSnapshot(p),
    revision: "city:1:1:",
    point: { x: 200, y: 200 },
    previewOnly: true,
  });
  assert.ok(
    a.seed.length < 120,
    "range coordinates leaked into every generated point and host random stream",
  );
  const b = await executeFill({
    ...base,
    revision: "city:1:1:",
    point: { x: 700, y: 500 },
    seed: a.seed,
  });
  assert.deepEqual(a.scatter, b.scatter);
  const c = await executeFill({
    ...base,
    snapshot: fillSnapshot(p, 0, 2),
    revision: "city:1:2:",
    point: { x: 700, y: 500 },
    previewOnly: true,
  });
  assert.deepEqual(a.scatter, c.scatter);
});
