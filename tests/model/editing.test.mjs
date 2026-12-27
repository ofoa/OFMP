import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.crypto ??= webcrypto;
const { createProject, addFeature, validateProject, categories } = await import("../../src/editor/model/model.js");
const { copyNodes, pasteNodes, deleteNodes, moveNodes, nodesInBox } =
  await import("../../src/editor/geometry/node-edit.js");
const { arrowLayout, VectorTileCache } = await import("../../src/editor/render/tiles.js");
const { drawing } = await import("../../src/editor/render/render.js");
const { scaleDistance } = await import("../../src/editor/render/scale.js");
const { osmTagObject } = await import("../../src/editor/entities/tag-keys.js");
const { minimumZoom } = await import("../../src/editor/state/settings.js");
const { addBridgeSpan } = await import("../../src/editor/geometry/bridges.js");
const { reverseDirection, propertyView } = await import("../../src/editor/model/properties.js");
const points = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
test('arrows start at configured z17 and sit a quarter of an ordinary road width from center', () => {
  const p = createProject();p.defaults.primary={smartRoadEnabled:false};
  const f = addFeature(p, 'primary', points([0, 0], [1000, 0]), { style: { widthM: 80 } });
  const low=2**16/156543.033928, high=2**17/156543.033928;
  assert.equal(scaleDistance(1.7), 100);
  assert.equal(scaleDistance(2), 50);
  assert.deepEqual(arrowLayout(p, f, low), []);
  const marks = arrowLayout(p, f, high);
  assert.ok(marks.length > 0);
  assert.ok(marks.every((m) => Math.abs(m.y) === 20));
  assert.notEqual(marks[0].distance, marks[1].distance);
  const cache = new VectorTileCache();
  assert.doesNotMatch(drawing(p, { scale: low, layoutScale: low, cache }), /data-direction/);
  assert.equal(cache.stats.arrowBuilds, 0);
  assert.match(drawing(p, { scale: high, layoutScale: low, cache }), /data-direction/);
  assert.ok(cache.stats.arrowBuilds > 0);
  // Crossing an authored style boundary must rebuild the geometry layout too.
  assert.equal(cache.stats.builds, 2);
});
test('reversing nodes rebuilds the cached direction-arrow layout immediately', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', points([0, 0], [1000, 0]), { properties: { oneway: 'yes' } }),
    cache = new VectorTileCache();
  p.extensions.display = { lodEnabled: false };
  const before = arrowLayout(p, f, 2);
  drawing(p, { scale: 2, layoutScale: 2, cache, revision: 1 });
  const builds = cache.stats.arrowBuilds;
  reverseDirection(f);
  const after = arrowLayout(p, f, 2);
  drawing(p, { scale: 2, layoutScale: 2, cache, revision: 2 });
  assert.ok(cache.stats.arrowBuilds > builds);
  assert.equal(propertyView(f).oneway, 'yes');
  assert.ok(before.length && after.length);
  assert.ok(Math.abs(((after[0].angle - before[0].angle + 360) % 360) - 180) < 1e-7);
});
test('every road category has an explicit OSM-family display threshold', () => {
  const p=createProject();
  for (const c of categories.filter((c) => c.group === '路网'))
    assert.equal(minimumZoom(c,p),p.extensions.display.minZoom[c.id],c.id);
});
test('ordinary roads use category visibility rather than unsupported object overrides', () => {
  const p = createProject(),
    f = addFeature(p, 'motorway', points([0, 0], [100, 0]), { display: { minZoom: 20 } }),
    cache = new VectorTileCache();
  assert.ok(cache.layout(p, 0, 1).features.includes(f));
  f.display.minZoom = 10;
  assert.ok(cache.layout(p, 1, 1).features.includes(f));
  validateProject(p);
});
test('node copy orders selection along source and preserves properties without sharing IDs', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', points([0, 0], [20, 10], [40, 0], [60, 10]), {
      name: '来源',
      style: { widthM: 35 },
      properties: { oneway: '-1' },
    }),
    clip = copyNodes(p, f, [f.nodes[2], f.nodes[1]]),
    copy = pasteNodes(p, clip, { x: 100, y: 100 });
  assert.deepEqual(
    copy.nodes.map((id) => p.nodes[id]),
    points([120, 110], [140, 100]),
  );
  assert.deepEqual(propertyView(copy), propertyView(f));
  assert.equal(copy.name, '来源');
  assert.equal(copy.style.widthM, 35);
  assert.ok(copy.nodes.every((id) => !f.nodes.includes(id)));
  validateProject(p);
});
test('polygon node clipboard pastes as an open path with the original land type', () => {
  const p = createProject(),
    f = addFeature(p, 'island', points([0, 0], [100, 0], [100, 100], [0, 100]));
  const copy = pasteNodes(p, copyNodes(p, f, f.nodes.slice(0, 2)));
  assert.equal(copy.geometry, 'line');
  assert.equal(copy.category, 'island');
  assert.equal(copy.openPath, true);
  assert.equal(validateProject(structuredClone(p)).features[1].category, 'island');
});
test('copied bridge boundaries refer only to the pasted path nodes', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', points([0, 0], [100, 0]));
  addBridgeSpan(p, f, { x: 20, y: 0 }, { x: 80, y: 0 });
  const copy = pasteNodes(p, copyNodes(p, f, f.nodes));
  assert.equal(copy.spans.length, 1);
  assert.ok(copy.nodes.includes(copy.spans[0].from));
  assert.ok(!f.nodes.includes(copy.spans[0].from));
  validateProject(p);
});
test('multi-node moves detach shared nodes and preserve other features', () => {
  const p = createProject(),
    f = addFeature(p, 'street', points([0, 0], [20, 0], [40, 0])),
    g = addFeature(p, 'street', [
      { id: f.nodes[1], x: 20, y: 0 },
      { x: 20, y: 40 },
    ]);
  const before = structuredClone(p.nodes[g.nodes[0]]);
  moveNodes(p, f, f.nodes.slice(0, 2), { x: 5, y: 10 });
  assert.deepEqual(p.nodes[g.nodes[0]], before);
  assert.equal(p.nodes[f.nodes[0]].y, 10);
  validateProject(p);
});
test('batch delete preserves shared nodes and all-node delete removes the feature', () => {
  const p = createProject(),
    f = addFeature(p, 'street', points([0, 0], [20, 0], [40, 0], [60, 0])),
    g = addFeature(p, 'street', [
      { id: f.nodes[1], x: 20, y: 0 },
      { x: 20, y: 40 },
    ]);
  deleteNodes(p, f, f.nodes.slice(1, 3));
  assert.equal(f.nodes.length, 2);
  assert.ok(p.nodes[g.nodes[0]]);
  deleteNodes(p, f, [...f.nodes]);
  assert.equal(p.features.length, 1);
  validateProject(p);
});
test('island nesting paints sea, island and lake independent of creation order', () => {
  const p = createProject();
  const lake = addFeature(p, 'water', points([40, 40], [60, 40], [60, 60], [40, 60])),
    island = addFeature(p, 'island', points([10, 10], [90, 10], [90, 90], [10, 90])),
    sea = addFeature(p, 'sea', points([0, 0], [100, 0], [100, 100], [0, 100]));
  const svg = drawing(p);
  assert.ok(svg.indexOf(sea.id) < svg.indexOf(island.id));
  assert.ok(svg.indexOf(island.id) < svg.indexOf(lake.id));
  assert.equal(osmTagObject(island.tags).place, 'island');
  assert.equal(validateProject(structuredClone(p)).features[1].category, 'island');
});
