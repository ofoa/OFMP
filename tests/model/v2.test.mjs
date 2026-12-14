import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { legacyCrossing as setCrossing } from "../fixtures/legacy-crossing.mjs";
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.crypto ??= webcrypto;
const { createProject, addFeature, connectRoads, validateProject } = await import("../../src/editor/model/model.js");
const { findSnap, commitSnap, crossings, splitLineAt, mergeLines } = await import("../../src/editor/geometry/geometry.js");
const { ensureProperties, propertyFields, propertyView, setProperty, reverseDirection } =
  await import("../../src/editor/model/properties.js");
const { read, write } = await import("../../src/editor/entities/tag-keys.js");
const { drawing } = await import("../../src/editor/render/render.js");
const pts = (...a) => a.map(([x, y]) => ({ x, y }));
function pair() {
  const p = createProject();
  const a = addFeature(p, 'street', pts([0, 50], [100, 50]));
  const b = addFeature(p, 'street', pts([50, 0], [50, 100]));
  connectRoads(p, b);
  return { p, a, b };
}
test('every road exposes travel direction and place templates update point-label styling', () => {
  assert.ok(propertyFields('street').some((field) => field.key === 'oneway'));
  assert.ok(propertyFields('footway').some((field) => field.key === 'oneway'));
  const p = createProject(),
    label = addFeature(p, 'label_town', [{ x: 10, y: 10 }]);
  assert.equal(label.label.template, 'town');
  assert.equal(resolvedTextStyle(p, label, 14).sizePx, 15);
  assert.equal(label.display?.minZoom, undefined);
  assert.equal(label.label.minZoom, undefined);
});
test('place names render from their centre anchor without exposing a point marker', () => {
  const p = createProject();
  const label = addFeature(p, 'label_suburb', [{ x: 120, y: 80 }], { name: '中心地名' });
  label.display = { maxZoom: 18 };
  const svg = drawing(p, { scale: 1, labels: true });
  assert.match(svg, new RegExp(`data-label="${label.id}"[^>]+x="120" y="80"`));
  assert.doesNotMatch(svg, new RegExp(`data-id="${label.id}"`));
});
test('v1 migration converts pixel width once and retains fixed source sample', () => {
  const raw = JSON.parse(readFileSync(new URL("../fixtures/v1.ofmp", import.meta.url), 'utf8'));
  const p = validateProject(structuredClone(raw));
  assert.equal(p.schemaVersion, 6);
  assert.equal(p.features[2].style.widthM, 48);
  assert.equal(p.styles.street.widthM, 60);
  assert.equal(raw.schemaVersion, 1);
  assert.deepEqual(validateProject(structuredClone(p)), p);
});
test('road width has a screen floor and casing remains balanced', { skip: 'Legacy fixed road-width floor expectations need review' }, () => {
  const { p, a } = pair();
  for (const scale of [0.1, 2]) {
    const svg = drawing(p, { scale, labels: false });
    const casing = +svg.split('data-casing="' + a.id + '"')[1].match(/stroke-width="([^"]+)/)[1];
    const fill = +svg.split('data-id="' + a.id + '"')[1].match(/stroke-width="([^"]+)/)[1];
    assert.equal(fill, Math.max(7, 0.5 / scale));
    assert.ok(Math.abs(((casing - fill) * scale) / 2 - (p.extensions.display.styleRanges[a.category].findLast(r=>Math.log2(scale*156543.033928)>=r.minZoom)?.style.edgeWidthPx ?? p.styles[a.category].edgeWidthPx)) < 1e-9);
  }
});
test('ground roads use the conventional all-casings-then-all-surfaces renderer', () => {
  const { p, a, b } = pair();
  const svg = drawing(p);
  const lastCasing = Math.max(svg.indexOf('data-casing="' + a.id), svg.indexOf('data-casing="' + b.id));
  const firstSurface = Math.min(svg.indexOf('data-id="' + a.id), svg.indexOf('data-id="' + b.id));
  assert.ok(lastCasing >= 0 && lastCasing < firstSurface);
  assert.doesNotMatch(svg, /id="road-edge-/);
});
test('snap to segment inserts a coincident target node only on commit', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 0], [100, 0]));
  const source = { category: 'primary', geometry: 'line', level: 0 };
  const q = findSnap(p, { x: 50, y: 3 }, { source, tolerance: 5 });
  assert.equal(q.kind, 'segment');
  assert.equal(a.nodes.length, 2);
  const attached = commitSnap(p, q, source);
  assert.equal(a.nodes.length, 3);
  assert.deepEqual(attached, { x: 50, y: 0 });
  assert.equal(p.nodes[a.nodes[1]].x, attached.x);
});
test('a moving node can snap to a remote node or segment of its own path', () => {
  const p = createProject(),
    line = addFeature(p, 'street', pts([0, 0], [50, 0], [100, 0], [100, 100]));
  const moving = line.nodes[1];
  const node = findSnap(p, { x: 100, y: 2 }, { source: line, excludeNode: moving, tolerance: 5 });
  assert.equal(node.kind, 'node');
  assert.equal(node.nodeId, line.nodes[2]);
  const segment = findSnap(p, { x: 100, y: 50 }, { source: line, excludeNode: moving, tolerance: 5 });
  assert.equal(segment.kind, 'segment');
  assert.equal(segment.targetId, line.id);
});
test('node-only, same-category, same-level, disabled and locked filters work', () => {
  const p = createProject();
  // Keep the fixture away from the now-snappable canvas frame so these
  // assertions continue to isolate object category/level/filter policies.
  addFeature(p, 'street', pts([100, 100], [200, 100]));
  const source = { category: 'primary', geometry: 'line', level: 1 },
    q = { x: 150, y: 102 };
  assert.equal(findSnap(p, q, { source, tolerance: 5, sameLevel: false }).kind, 'segment');
  for (const options of [
    { nodesOnly: true, sameLevel: false },
    { sameLayer: true, sameLevel: false },
    { sameLevel: true },
    { enabled: false },
    { sameLevel: false, filter: () => false },
  ])
    assert.equal(findSnap(p, q, { source, tolerance: 5, ...options }).kind, undefined);
});
test('rail and road never cross-snap, including the drawing geometry entry point', () => {
  const p = createProject();
  const a = addFeature(p, 'rail', pts([100, 100], [200, 100]));
  const source = { category: 'street', geometry: 'line', level: 0 };
  const snapped = findSnap(p, { x: 100, y: 101 }, { source, tolerance: 5 });
  assert.equal(snapped.kind, undefined);
  assert.equal(commitSnap(p, snapped, source).id, undefined);
  assert.equal(a.nodes.length, 2);
});
test('legacy pair constraints no longer prevent same-level road connections', () => {
  const { p, a, b } = pair();
  const first = a.nodes[0];
  setCrossing(p, a, b, { x: 50, y: 50 }, 'above');
  assert.notEqual(a.nodes[1], b.nodes[1]);
  assert.equal(a.nodes[0], first);
  assert.equal(a.level, 0);
  connectRoads(p, a);
  assert.notEqual(a.nodes[1], b.nodes[1]);
  assert.deepEqual([p.nodes[a.nodes[1]].x, p.nodes[a.nodes[1]].y], [p.nodes[b.nodes[1]].x, p.nodes[b.nodes[1]].y]);
  setCrossing(p, a, b, { x: 50, y: 50 }, 'below');
  assert.equal(p.relations.at(-1).mode, 'below');
  setCrossing(p, a, b, { x: 50, y: 50 }, 'flat');
  assert.equal(a.nodes[1], b.nodes[1]);

  validateProject(p);
});
test('legacy flat crossing does not produce an overlay above level-based rendering', () => {
  const { p, a, b } = pair();
  a.level = 1;
  setCrossing(p, a, b, { x: 50, y: 50 }, 'flat');
  assert.equal(a.nodes[1], b.nodes[1]);

  assert.equal(a.level, 1);
  assert.doesNotMatch(drawing(p), /data-crossing=/);
});
test('conflicting legacy constraints are archived without running a solver', () => {
  const { p, a, b } = pair();
  const c = addFeature(p, 'street', pts([0, 0], [100, 100]));
  setCrossing(p, a, b, { x: 50, y: 50 }, 'above');
  setCrossing(p, b, c, { x: 50, y: 50 }, 'above');
  setCrossing(p, c, a, { x: 50, y: 50 }, 'above');
  validateProject(p);
  assert.equal(p.relations.length, 0);
  assert.equal(p.extensions.legacyCrossings.length, 3);
});

test('separate intersections on the same pair keep independent relations', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 0], [100, 100], [200, 0])),
    b = addFeature(p, 'street', pts([0, 50], [200, 50]));
  assert.equal(crossings(p, a, b).length, 2);
  setCrossing(p, a, b, { x: 50, y: 50 }, 'above');
  setCrossing(p, a, b, { x: 150, y: 50 }, 'below');
  assert.equal(p.relations.length, 2);
});
test('semantic attributes survive category changes, reversal and saving', () => {
  const p = createProject(),
    f = addFeature(p, 'street', pts([0, 0], [100, 0]));
  setProperty(f, 'oneway', 'yes');
  setProperty(f, 'lanes', '3');
  setProperty(f, 'maxspeed', '60');
  write(f, { kind: 'properties', key: 'custom' }, 'keep');
  const original = [...f.nodes];
  reverseDirection(f);
  assert.deepEqual(f.nodes, original.reverse());
  assert.equal(propertyView(f).oneway, 'yes');
  f.category = 'rail';
  ensureProperties(f);
  assert.equal(read(f, { kind: 'tag', key: 'lanes', defaultValue: 2 }), 3);
  assert.equal(propertyView(f).gauge, 1435);
  assert.equal(propertyView(validateProject(JSON.parse(JSON.stringify(p))).features[0]).custom, 'keep');
});
test('lane counts round decimals while other invalid values are rejected', () => {
  const p = createProject(),
    f = addFeature(p, 'street', pts([0, 0], [1, 0]));
  setProperty(f, 'lanes', '1.5');
  assert.equal(propertyView(f).lanes, 2);
  assert.throws(() => setProperty(f, 'maxspeed', '-2'));
  assert.throws(() => setProperty(f, 'oneway', 'maybe'));
});
test('splitting copies attributes and legacy crossings are archived on validation', () => {
  const { p, a, b } = pair();
  setProperty(a, 'oneway', 'yes');
  setCrossing(p, a, b, { x: 50, y: 50 }, 'above');
  const id = 'split-node';
  p.nodes[id] = { x: 25, y: 50 };
  a.nodes.splice(1, 0, id);
  const other = splitLineAt(p, a, id);
  assert.equal(propertyView(other).oneway, 'yes');
  validateProject(p);
  assert.equal(p.relations.length, 0);
  assert.equal(p.extensions.legacyCrossings.length, 1);
});
test('merging reconciles orientation without changing physical one-way direction', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 0], [10, 0])),
    b = addFeature(p, 'street', pts([20, 0], [10, 0]));
  setProperty(a, 'oneway', 'yes');
  setProperty(b, 'oneway', '-1');
  mergeLines(p, a, b);
  assert.equal(p.features.length, 1);
  assert.equal(propertyView(a).oneway, 'yes');
  assert.deepEqual(
    a.nodes.map((id) => p.nodes[id].x),
    [0, 10, 20],
  );
});
test('merging differing directions uses the first selected road as authority', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 0], [10, 0])),
    b = addFeature(p, 'street', pts([20, 0], [10, 0]));
  setProperty(a, 'oneway', 'yes');
  setProperty(b, 'oneway', 'yes');
  mergeLines(p, a, b);
  assert.equal(p.features.length, 1);
  assert.equal(propertyView(a).oneway, 'yes');
});
