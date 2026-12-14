import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { createProject } from "../fixtures/ordinary-project.mjs";
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.crypto ??= webcrypto;
const {  addFeature, connectRoads, categories, validateProject } =
  await import("../../src/editor/model/model.js");
const { arrowLayout, drawing, lineWidth } = await import("../../src/editor/render/render.js");
const { detachNode, addBridgeSpan, spanNodes } = await import("../../src/editor/geometry/bridges.js");
const { splitLineAt, mergeLines } = await import("../../src/editor/geometry/geometry.js");
const { reverseDirection } = await import("../../src/editor/model/properties.js");
const { fitCanvasToContent } = await import("../../src/editor/ui/project-settings.js");
const { importFactor, svgSize } = await import("../../src/editor/import/import.js");
const pts = (...values) => values.map(([x, y]) => ({ x, y }));
function road() {
  const p = createProject();
  p.extent = { width: 1000, height: 600 };
  const f = addFeature(p, 'primary', pts([0, 300], [1000, 300]), {
    style: { widthM: 30 },
    properties: { oneway: 'no' },
  });
  return { p, f };
}
test('new roads default to two-way and explicit unset survives loading', () => {
  const p = createProject();
  const a = addFeature(p, 'motorway', pts([0, 0], [100, 0]));
  assert.equal(propertyView(a).oneway, 'no');
  setProperty(a, 'oneway', '');
  assert.deepEqual(arrowLayout(p, a, 1), []);
  assert.equal(propertyView(validateProject(JSON.parse(JSON.stringify(p))).features[0]).oneway, '');
});
test('catalog includes major roads, every link tier, special roads and OSM residential alias', () => {
  for (const id of [
    'motorway',
    'trunk',
    'primary',
    'secondary',
    'tertiary',
    'unclassified',
    'street',
    'motorway_link',
    'trunk_link',
    'primary_link',
    'secondary_link',
    'tertiary_link',
    'service',
    'living_street',
    'pedestrian',
    'track',
    'bus_guideway',
    'raceway',
    'road',
    'footway',
    'bridleway',
    'steps',
    'path',
    'cycleway',
    'construction',
  ])
    assert.ok(categories.find((c) => c.id === id));
  assert.equal(categories.find((c) => c.id === 'street').osm.highway, 'residential');
});
test('dragging a coincident node keeps the other road at its original coordinates', () => {
  const { p, f } = road();
  const b = addFeature(p, 'street', pts([500, 0], [500, 600]));
  connectRoads(p, b);
  const shared = f.nodes[1],
    before = structuredClone(p.nodes[shared]);
  const id = detachNode(p, f, shared);
  p.nodes[id].y += 80;
  assert.equal(id, shared);
  assert.deepEqual(p.nodes[b.nodes[1]], before);
  assert.equal(f.nodes[1], id);
  validateProject(p);
});
test('arrows repeat at equal arc-length intervals and size does not depend on road width', () => {
  const { p, f } = road();
  // 方向是 tag 字段：通过公共入口写入会同步 tags，箭头布局只读 tags。
  setProperty(f, 'oneway', 'yes');
  p.styles.primary.arrowSpacingPx = 100;
  const a = arrowLayout(p, f, 2);
  assert.equal(a.length, 20);
  for (let i = 1; i < a.length; i++) assert.equal(a[i].distance - a[i - 1].distance, 50);
  const path = () => drawing(p, { scale: 2, labels: false }).match(/data-direction="[^\"]+" d="([^\"]+)"/)[1];
  const before = path();
  f.style.widthM = 80;
  assert.equal(path(), before);
});
test('two-way arrows are staggered, opposite, and respect authored layer spacing', () => {
  const { p, f } = road();
  p.styles.primary.arrowSpacingPx = 200;
  const a = arrowLayout(p, f, 2);
  assert.equal(a.length, 20);
  assert.equal(a[1].distance - a[0].distance, 50);
  assert.equal(Math.abs(a[0].angle - a[1].angle), 180);
  assert.equal(a[2].distance - a[0].distance, 100);
});
test('arrow candidates within another road footprint are skipped without shifting the grid', () => {
  const { p, f } = road();
  p.styles.primary.arrowSpacingPx = 100;
  addFeature(p, 'motorway', pts([250, 0], [250, 600]), { style: { widthM: 80 } });
  const marks = arrowLayout(p, f, 2);
  assert.ok(marks.length > 0);
  assert.ok(marks.every((q) => Math.abs(q.x - 250) > 49));
  assert.ok(marks.every((q) => Math.abs((q.distance - 12.5) % 25) < 1e-8));
});
test('parallel lower roads do not hide arrows painted on the higher-ranked road', () => {
  const { p, f } = road();
  addFeature(p, 'street', pts([0, 303], [1000, 303]), { style: { widthM: 30 } });
  assert.ok(arrowLayout(p, f, 2).length > 0);
});
test('rail widths remain screen constant while road surface width stays in meters', () => {
  const { p, f } = road();
  const rail = addFeature(p, 'rail_highspeed', pts([0, 0], [1000, 0]), { style: { widthPx: 5 } });
  for (const scale of [0.1, 1, 5]) {
    assert.ok(Math.abs(lineWidth(p, rail, scale) * scale - resolvedStyle(p,rail,Math.log2(scale*156543.033928)).widthPx)<1e-9);
    assert.equal(lineWidth(p, f, scale), Math.max(30, 1.8 / scale));
  }
});
test('planar junctions do not add quadratic round-corner patches', () => {
  const { p } = road();
  addFeature(p, 'street', pts([500, 0], [500, 600]));
  assert.doesNotMatch(drawing(p), /data-junction="round"/);
});
test('endpoint caps and metro patterns persist and produce different renderings', () => {
  const { p, f } = road();
  f.style.startCap = 'butt';
  f.style.endCap = 'square';
  const a = drawing(p);
  f.style.endCap = 'round';
  assert.notEqual(drawing(p), a);
  const rail = addFeature(p, 'metro', pts([0, 0], [100, 0]), {
    style: { pattern: 'hollow' },
    extensions: { lineSectionStyle: ['pattern'] },
  });
  assert.match(drawing(p), /stroke="#ffffff"/);
  const loaded = validateProject(structuredClone(p));
  assert.equal(resolvedStyle(loaded, loaded.features.find((g) => g.id === rail.id)).pattern, 'hollow');
});
test('two arbitrary line positions create only a partial bridge and round-trip its boundaries', () => {
  const { p, f } = road();
  const span = addBridgeSpan(p, f, { x: 200, y: 300 }, { x: 650, y: 300 });
  assert.deepEqual(
    spanNodes(f, span).map((id) => p.nodes[id].x),
    [200, 650],
  );
  assert.equal(f.nodes.length, 4);
  assert.match(drawing(p), /data-bridge=/);
  validateProject(structuredClone(p));
});
test('bridge boundaries survive dragging shared endpoints and reversing line order', () => {
  const { p, f } = road();
  const span = addBridgeSpan(p, f, { x: 200, y: 300 }, { x: 650, y: 300 });
  const other = addFeature(p, 'street', [
    { ...p.nodes[span.from], id: span.from },
    { x: 200, y: 0 },
  ]);
  const next = detachNode(p, f, span.from);
  assert.equal(span.from, next);
  assert.notEqual(other.nodes[0], next);
  reverseDirection(f);
  assert.deepEqual(
    spanNodes(f, span).map((id) => p.nodes[id].x),
    [650, 200],
  );
  validateProject(p);
});
test('splitting through a bridge retains the span on both child features and merging keeps both', () => {
  const { p, f } = road();
  addBridgeSpan(p, f, { x: 200, y: 300 }, { x: 800, y: 300 });
  const id = crypto.randomUUID();
  p.nodes[id] = { x: 500, y: 300 };
  f.nodes.splice(2, 0, id);
  const second = splitLineAt(p, f, id);
  assert.deepEqual(
    f.spans.map((s) => spanNodes(f, s).map((id) => p.nodes[id].x)),
    [[200, 500]],
  );
  assert.deepEqual(
    second.spans.map((s) => spanNodes(second, s).map((id) => p.nodes[id].x)),
    [[500, 800]],
  );
  mergeLines(p, f, second);
  assert.equal(f.spans.length, 2);
  validateProject(p);
});
test('overlapping bridge selections combine and dangling boundaries are rejected', () => {
  const { p, f } = road();
  addBridgeSpan(p, f, { x: 200, y: 300 }, { x: 600, y: 300 });
  addBridgeSpan(p, f, { x: 400, y: 300 }, { x: 800, y: 300 });
  assert.equal(f.spans.length, 1);
  assert.deepEqual(
    spanNodes(f, f.spans[0]).map((id) => p.nodes[id].x),
    [200, 400, 600, 800],
  );
  f.spans[0].from = 'missing';
  assert.throws(() => validateProject(p), /桥梁/);
});
test('fit canvas includes references, translates all geometry together, and retains scale', () => {
  const { p, f } = road();
  const before = p.nodes[f.nodes[1]].x - p.nodes[f.nodes[0]].x;
  p.references.push({ x: -100, y: -100, width: 200, height: 200 });
  fitCanvasToContent(p, 20);
  assert.deepEqual(p.extent, { width: 1140, height: 440 });
  assert.equal(p.references[0].x, 20);
  assert.equal(p.nodes[f.nodes[1]].x - p.nodes[f.nodes[0]].x, before);
});
test('SVG px, mm, viewBox, full width and height calibration are distinct and correct', () => {
  const doc = {
    documentElement: { getAttribute: (key) => ({ viewBox: '0 0 100 50', width: '200mm', height: '100mm' })[key] },
  };
  const size = svgSize(doc);
  assert.equal(importFactor(size, doc, 'width', 1000), 10);
  assert.equal(importFactor(size, doc, 'height', 1000), 20);
  assert.ok(Math.abs(importFactor(size, doc, 'mm', 10) - 20) < 1e-8);
  assert.ok(Math.abs(importFactor(size, doc, 'pixel', 1) - (200 * 96) / 25.4 / 100) < 1e-8);
  assert.equal(importFactor(size, doc, 'unit', 3), 3);
  assert.equal(importFactor({ width: 400, height: 200 }, null, 'width', 800), 2);
});
test('education and rail/metro stations retain their semantic fields and station symbols', () => {
  const p = createProject();
  const land = addFeature(p, 'education', pts([0, 0], [100, 0], [100, 100]));
  assert.equal(propertyView(land).education, 'school');
  // Place these independently so the symbol assertions test the layer styles.
  for (const [type, x] of [['rail_station', 200], ['metro_station', 400]]) {
    const f = addFeature(p, type, pts([x, 50]));
    assert.equal(propertyView(f).station, type==='metro_station'?'subway':'station');
    assert.match(drawing(p), new RegExp('data-map-symbol="' + type + '"'));
  }
  validateProject(p);
});
test('v2 migration keeps numeric custom rail widths and is idempotent', () => {
  const p = createProject();
  const f = addFeature(p, 'rail', pts([0, 0], [100, 0]), { style: { widthM: 6 } });
  p.schemaVersion = 2;
  delete f.style.widthPx; // A genuine v2 document has only its metric width.
  const migrated = validateProject(p);
  assert.equal(f.style.widthPx, 6);
  assert.equal(migrated.schemaVersion, 6);
  assert.deepEqual(validateProject(structuredClone(migrated)), migrated);
});
