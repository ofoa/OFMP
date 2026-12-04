import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
import { serializeProject, stripLegacySnapshotTags } from "../../src/editor/model/layered-schema.js";
import { osmTagObject } from "../../src/editor/entities/tag-keys.js";
globalThis.crypto ??= webcrypto;

test("history restore avoids a JSON reviver callback for every coordinate and preserves interned asset semantics", () => {
  const p = createProject(),
    codec = new HistoryCodec();
  addFeature(
    p,
    "building",
    [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 20 },
      { x: 0, y: 20 },
    ],
    { name: "测试" },
  );
  p.references = [
    {
      id: "photo",
      kind: "image",
      data: "data:image/png;base64," + "a".repeat(5000),
    },
  ];
  p.name = '文字 {"__ofmp_config":"ordinary-text"} 和反斜线\\';
  const data = codec.capture(p),
    original = JSON.parse;
  let callbacks = 0,
    restored;
  JSON.parse = (text, reviver) => {
    if (reviver) callbacks++;
    return original(text, reviver);
  };
  try {
    restored = codec.restore(data);
  } finally {
    JSON.parse = original;
  }
  assert.deepEqual(restored, p);
  assert.equal(
    callbacks,
    0,
    "undo visits all numeric coordinates through a scalar JSON reviver",
  );
  restored.styles.building.color = "#123456";
  assert.notEqual(codec.restore(data).styles.building.color, "#123456");
});

test("history reports missing immutable assets instead of returning damaged projects", () => {
  const c = new HistoryCodec();
  assert.throws(
    () => c.restore('{"references":[{"data":{"__ofmp_asset":"missing"}}]}'),
    /历史记录缺少素材/,
  );
  assert.throws(
    () => c.restore('{"styles":{"__ofmp_config":"missing"}}'),
    /历史记录缺少样式配置/,
  );
});

test("history asset ids are scoped to one project so snapshots never cross-reference", () => {
  const c = new HistoryCodec();
  const first = createProject();
  first.name = "甲";
  const firstData = c.capture(first);
  const firstIds = new Set(c.assetIds());
  assert.ok(firstIds.size > 0);

  const second = createProject();
  second.name = "乙";
  const secondData = c.capture(second);
  const newIds = c.assetIds().filter((id) => !firstIds.has(id));
  assert.ok(newIds.length > 0, "second project interns its own assets");
  const referenced = [...secondData.matchAll(/"__ofmp_(?:asset|config)":"([^"]+)"/g)]
    .map((match) => match[1]);
  assert.ok(referenced.length > 0);
  assert.ok(referenced.every((id) => newIds.includes(id)), "no reused ids from the other project");
  assert.notEqual(secondData, firstData);
});

test("history capture uses native serialization without a callback on every scalar, including escaped long strings", () => {
  const p = createProject(),
    c = new HistoryCodec(),
    text = '引号"反斜线\\与换行\n'.repeat(500);
  p.extensions.test = {
    text,
    short: "abc",
    key: JSON.stringify({ __ofmp_asset: "literal" }),
  };
  const original = JSON.stringify;
  let callbacks = 0,
    data;
  JSON.stringify = (value, replacer, space) => {
    if (typeof replacer === "function") callbacks++;
    return original(value, replacer, space);
  };
  try {
    data = c.capture(p);
  } finally {
    JSON.stringify = original;
  }
  assert.deepEqual(c.restore(data), p);
  assert.equal(
    callbacks,
    0,
    "capture still invokes JS for every numeric coordinate",
  );
});

test("ordinary node geometry is stored in immutable reusable blocks with independently editable restores", () => {
  const p = createProject(),
    c = new HistoryCodec();
  for (let i = 0; i < 12000; i++)
    p.nodes["node-" + i] = { x: i * 0.7, y: i * 1.2 };
  p.nodes["node-1"].extra = { value: 4 };
  const before = c.capture(p),
    assets = c.stats().assets;
  assert.ok(
    before.length < JSON.stringify(p.nodes).length / 3,
    "every undo state still contains the whole coordinate table",
  );
  assert.deepEqual(c.restore(before), p);
  p.nodes["node-6000"].x += 17;
  const after = c.capture(p);
  assert.ok(
    c.stats().assets - assets <= 2,
    "one coordinate change reserializes all node blocks",
  );
  const restored = c.restore(before);
  restored.nodes["node-1"].extra.value = 99;
  assert.equal(c.restore(before).nodes["node-1"].extra.value, 4);
  assert.equal(c.restore(before).nodes["node-6000"].x, 4200);
  assert.equal(c.restore(after).nodes["node-6000"].x, 4217);
  delete p.nodes["node-2"];
  p.nodes.new = { x: 1, y: 3 };
  assert.deepEqual(c.restore(c.capture(p)), p);
});

test("capturing a restored SVG source reuses its immutable asset without serializing its full coordinates again", () => {
  const p = createProject(),
    c = new HistoryCodec();
  const f = addFeature(
    p,
    "svg_path",
    Array.from({ length: 9000 }, (_, i) => ({ x: i, y: i % 17 })),
    { extensions: { svgSource: { refId: "r", key: "p" } } },
  );
  p.references = [
    { id: "r", x: 0, y: 0, width: 9000, height: 40, rotation: 0 },
  ];
  const original = c.capture(p),
    restored = c.restore(original),
    stringify = JSON.stringify;
  let denseSerializations = 0;
  JSON.stringify = (value, ...args) => {
    if (value?.feature?.nodes?.length > 5000) denseSerializations++;
    return stringify(value, ...args);
  };
  try {
    restored.name = "改名";
    c.capture(restored);
  } finally {
    JSON.stringify = stringify;
  }
  assert.equal(
    denseSerializations,
    0,
    "undo immediately reserializes immutable imported geometry",
  );
  restored.references[0].x = 20;
  const changed = c.capture(restored);
  assert.equal(c.restore(changed).references[0].x, 20);
  assert.equal(c.restore(original).references[0].x, 0);
  assert.equal(c.restore(original).features[0].id, f.id);
});

test("ordinary long node chains are immutable history assets and remain independent after insert/delete/reorder", () => {
  const p = createProject(),
    c = new HistoryCodec(),
    f = addFeature(
      p,
      "custom_line",
      Array.from({ length: 12000 }, (_, i) => ({ x: i, y: i % 23 })),
    );
  const ids = f.nodes.slice(),
    before = c.capture(p);
  assert.ok(
    before.length < JSON.stringify(ids).length / 3,
    "every history state still copies the long node-id chain",
  );
  f.nodes.splice(400, 3, ...f.nodes.slice(900, 905));
  f.nodes.reverse();
  const after = c.capture(p);
  assert.deepEqual(c.restore(before).features[0].nodes, ids);
  assert.deepEqual(c.restore(after).features[0].nodes, f.nodes);
  const restored = c.restore(before);
  restored.features[0].nodes.splice(1, 4);
  assert.deepEqual(c.restore(before).features[0].nodes, ids);
  assert.deepEqual(c.restore(c.capture(restored)), restored);
});

test("legacy history states strip the runtime tag prefix from relations and the atlas once", () => {
  const p = createProject();
  const road = addFeature(p, "street", [{ x: 0, y: 0 }, { x: 10, y: 0 }], {
    tags: { highway: "residential" },
  });
  const state = JSON.parse(JSON.stringify(p));
  // History already stored feature tags raw; a legal `osm:` key survives.
  state.features[0].tags = { highway: "residential", "osm:custom": "1" };
  state.relations = [
    { id: "r1", type: "multipolygon", tags: { "osm:type": "multipolygon" }, members: [] },
  ];
  state.extensions = {
    ...state.extensions,
    planetAtlas: {
      nodes: {},
      references: {},
      features: {
        w1: {
          id: "w1",
          category: "street",
          geometry: "line",
          nodes: state.features[0].nodes,
          tags: { "osm:highway": "service" },
          properties: {},
        },
      },
    },
  };
  const c = new HistoryCodec();
  c.capture(p); // restore uses the codec's layered mode
  const restored = c.restore(JSON.stringify(state));

  assert.equal(osmTagObject(restored.relations[0].tags).type, "multipolygon");
  assert.equal(osmTagObject(restored.extensions.planetAtlas.features.w1.tags).highway, "service");
  assert.equal(osmTagObject(restored.features[0].tags)["osm:custom"], "1");

  const saved = JSON.parse(serializeProject(restored));
  assert.equal(saved.entities.osm.relations.r1.tags.type, "multipolygon");
  assert.equal(saved.extensions.planetAtlas.features.w1.tags.highway, "service");
  assert.equal(saved.entities.osm.ways[road.id].tags["osm:custom"], "1");
});

test("legacy named snapshots strip runtime tag prefixes from every tag map", () => {
  const legacy = {
    format: "ofmp",
    schemaVersion: 6,
    features: [{ id: "f", tags: { "osm:highway": "residential", "osm:osm:custom": "1" } }],
    nodes: { n1: { tags: { "osm:amenity": "cafe" } } },
    relations: [{ id: "r", tags: { "osm:type": "multipolygon" } }],
    extensions: { planetAtlas: { features: { w: { tags: { "osm:highway": "service" } } } } },
  };
  assert.equal(stripLegacySnapshotTags(legacy), legacy);
  assert.deepEqual(legacy.features[0].tags, { highway: "residential", "osm:custom": "1" });
  assert.deepEqual(legacy.nodes.n1.tags, { amenity: "cafe" });
  assert.deepEqual(legacy.relations[0].tags, { type: "multipolygon" });
  assert.deepEqual(legacy.extensions.planetAtlas.features.w.tags, { highway: "service" });

  const layered = {
    format: "ofmp",
    entities: { osm: { ways: {} } },
    features: [{ tags: { "osm:legal": "1" } }],
  };
  assert.equal(stripLegacySnapshotTags(layered), layered);
  assert.deepEqual(layered.features[0].tags, { "osm:legal": "1" });
});
