import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { createProject } from "../fixtures/ordinary-project.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import {  addFeature, validateProject } from "../../src/editor/model/model.js";
import { propertyView } from "../../src/editor/model/properties.js";
import {
  copyObjects,
  pasteObjects,
  moveObjects,
  transferObjects,
  openPolygon,
} from "../../src/editor/geometry/object-edit.js";
import { legacyCrossing as setCrossing } from "../fixtures/legacy-crossing.mjs";
import { detachNode, addBridgeSpan } from "../../src/editor/geometry/bridges.js";
import { gradeAt } from "../../src/editor/geometry/structure-grade.js";
import { compareGrade } from "../../src/editor/geometry/paint-order.js";
import { WheelAccumulator } from "../../src/editor/input/wheel.js";
import { metresPerPixel, convertScale } from "../../src/editor/import/import-units.js";
import { minimumZoom, TRANSPORT_MIN_ZOOM } from "../../src/editor/state/settings.js";
import { category } from "../../src/editor/model/model.js";
import { drawing } from "../../src/editor/render/render.js";
import { arrowLayout } from "../../src/editor/render/tiles.js";
const pts = (...xy) => xy.map(([x, y]) => ({ x, y }));
test('object clipboard preserves shared topology and isolates copies', () => {
  const p = createProject(),
    a = addFeature(p, 'primary', pts([0, 50], [100, 50])),
    b = addFeature(p, 'street', pts([50, 0], [50, 100]));
  setCrossing(p, a, b, { x: 50, y: 50 }, 'flat');
  const clip = copyObjects(p, [a.id, b.id]),
    copies = pasteObjects(p, clip, { x: 200, y: 100 });
  assert.equal(copies[0].nodes[1], copies[1].nodes[1]);
  assert.notEqual(copies[0].nodes[1], a.nodes[1]);
  assert.equal(p.relations.length, 2);
  validateProject(p);
});
test('ground intervals remain valid after object copy and layer transfer', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', pts([0, 0], [50, 0], [100, 0]));
  road.spans = [{ id: 'ground-1', kind: 'ground', from: road.nodes[0], to: road.nodes[1], level: 0 }];
  const [copy] = pasteObjects(project, copyObjects(project, [road.id]), { x: 0, y: 40 });
  transferObjects(project, [copy], 'secondary', { preserveAttributes: true });
  assert.equal(copy.spans[0].kind, 'ground');
  validateProject(project);
});
test('whole-object movement does not add nodes or move adjacent road', () => {
  const p = createProject(),
    a = addFeature(p, 'primary', pts([0, 50], [100, 50])),
    b = addFeature(p, 'street', pts([50, 0], [50, 100]));
  setCrossing(p, a, b, { x: 50, y: 50 }, 'flat');
  const before = structuredClone(b.nodes.map((id) => p.nodes[id]));
  moveObjects(p, [a.id], { x: 10, y: 20 });
  assert.equal(a.nodes.length, 3);
  assert.deepEqual(
    b.nodes.map((id) => p.nodes[id]),
    before,
  );
  assert.equal(p.relations[0].mode, 'flat');
});
test('paste to another category takes its current style and keeps semantic attributes', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', pts([0, 0], [100, 0]), {
      name: '名字',
      properties: { oneway: 'yes' },
      style: { widthM: 70, color: '#123456' },
    });
  p.defaults.secondary = { style: { widthM: 13, color: '#abcdef' } };
  p.styles.secondary = { color: '#fedcba' };
  const copies = pasteObjects(p, copyObjects(p, [f.id]), { x: 0, y: 0 });
  transferObjects(p, copies, 'secondary', { preserveAttributes: true });
  assert.equal(copies[0].name, '名字');
  assert.equal(propertyView(copies[0]).oneway, 'yes');
  assert.equal(copies[0].style.widthM, 70);
  assert.equal(resolvedStyle(p, copies[0], 18).color, '#fedcba');
  assert.deepEqual(
    copies[0].nodes.map((id) => p.nodes[id]),
    f.nodes.map((id) => p.nodes[id]),
  );
});
test('Alt layer transfer preserves road attributes instead of applying target defaults', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', pts([0, 0], [100, 0]), {
      properties: { oneway: '-1', lanes: 3 },
      style: { widthM: 17, color: '#123456' },
      structure: 'elevated',
      level: 4,
    });
  p.defaults.secondary = { style: { widthM: 8, color: '#abcdef' }, properties: { oneway: 'no' } };
  p.styles.secondary = { color: '#fedcba' };
  transferObjects(p, [f], 'secondary', { preserveAttributes: true });
  assert.equal(f.category, 'secondary');
  assert.equal(f.style.widthM, 17);
  assert.equal(resolvedStyle(p, f, 18).color, '#fedcba');
  assert.equal(propertyView(f).oneway, '-1');
  assert.equal(propertyView(f).lanes, 3);
  assert.equal(f.structure, 'elevated');
  assert.equal(f.level, 4);
});
test('copied road keeps source appearance and valid structure spans after paste and layer transfer', () => {
  const p = createProject();
  p.styles.primary = { widthM: 19, color: '#123456' };
  p.defaults.secondary = { style: { widthM: 7, color: '#abcdef' } };
  p.styles.secondary = { color: '#fedcba' };
  const road = addFeature(p, 'primary', pts([0, 0], [50, 0], [100, 0]), {
    style: {},
    properties: { oneway: '-1' },
  });
  road.spans = [{ id: 'valid', kind: 'bridge', from: road.nodes[0], to: road.nodes[1] },
    { id: 'stale', kind: 'bridge', from: 'missing-node', to: road.nodes[2] }];
  const copy = pasteObjects(p, copyObjects(p, [road.id]), { x: 0, y: 20 })[0];
  transferObjects(p, [copy], 'secondary', { preserveAttributes: true });
  assert.equal(copy.style.widthM, 19);
  assert.equal(resolvedStyle(p, copy, 18).color, '#fedcba');
  assert.equal(propertyView(copy).oneway, '-1');
  assert.equal(copy.spans.length, 1);
  assert.ok(copy.nodes.includes(copy.spans[0].from));
  assert.ok(copy.nodes.includes(copy.spans[0].to));
  validateProject(p, { tolerant: true });
});
test('open polygon makes independent endpoints without moving the shape', () => {
  const p = createProject(),
    f = addFeature(p, 'water', pts([0, 0], [100, 0], [100, 100], [0, 100])),
    id = f.nodes[2];
  openPolygon(p, f, id);
  assert.equal(f.openPath, true);
  assert.equal(f.nodes.length, 5);
  assert.notEqual(f.nodes[0], f.nodes.at(-1));
  assert.deepEqual(p.nodes[f.nodes[0]], p.nodes[f.nodes.at(-1)]);
  validateProject(p);
});
test('structure changes compare by tier without generating pair relations', () => {
  const p = createProject();
  const f = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  addBridgeSpan(p, f, { x: 20, y: 0 }, { x: 80, y: 0 });
  assert.equal(gradeAt(p, f, { x: 50, y: 0 }).structure, 'bridge');
  assert.equal(gradeAt(p, f, { x: 50, y: 0 }).level, 1);
  assert.equal(p.relations.length, 0);
});

test('a trunk T junction joins by matching level without conflicting pair constraints', async () => {
  const { connectRoads } = await import("../../src/editor/model/model.js");
  const p = createProject(),
    a = addFeature(p, 'trunk', pts([0, 50], [100, 50])),
    b = addFeature(p, 'trunk', pts([50, 0], [50, 50])),
    c = addFeature(p, 'trunk', pts([50, 50], [50, 100]));
  connectRoads(p, a);
  connectRoads(p, c);
  assert.equal(new Set([a.nodes[1], b.nodes.at(-1), c.nodes[0]]).size, 3);
  for (const id of [a.nodes[1], b.nodes.at(-1), c.nodes[0]]) assert.deepEqual([p.nodes[id].x, p.nodes[id].y], [50, 50]);
  assert.equal(p.relations.length, 0);
  validateProject(p);
});

test('moving an independent crossing node retains the existing relation', () => {
  const p = createProject(),
    a = addFeature(p, 'primary', pts([0, 50], [100, 50])),
    b = addFeature(p, 'street', pts([50, 0], [50, 100]));
  const r = setCrossing(p, a, b, { x: 50, y: 50 }, 'flat'),
    node = detachNode(p, a, a.nodes[1]);
  p.nodes[node].x += 15;
  assert.equal(p.relations[0].id, r.id);
  assert.equal(p.relations[0].mode, 'flat');
  assert.equal(a.level, 0);
  assert.equal(b.level, 0);
});
test('ramp and through roads share the same paint grade at the same level', () => {
  const p = createProject(),
    a = addFeature(p, 'trunk', pts([0, 0], [100, 0])),
    b = addFeature(p, 'trunk_link', pts([50, 0], [90, 20]));
  assert.equal(compareGrade(gradeAt(p, a, { x: 50, y: 0 }), gradeAt(p, b, { x: 50, y: 0 })), 0);
});

test('touchpad small deltas accumulate and reversing resets remainder', () => {
  const w = new WheelAccumulator();
  for (let i = 0; i < 11; i++) assert.equal(w.consume({ deltaY: 10, deltaMode: 0 }, i * 10), 0);
  assert.equal(w.consume({ deltaY: 10, deltaMode: 0 }, 120), 1);
  assert.equal(w.consume({ deltaY: 60, deltaMode: 0 }, 130), 0);
  assert.equal(w.consume({ deltaY: -60, deltaMode: 0 }, 140), 0);
  assert.equal(w.consume({ deltaY: -60, deltaMode: 0 }, 150), -1);
});
test('source and world unit changes preserve physical calibration', () => {
  const n = convertScale(1, 'px', 'm', 'mm', 'km');
  assert.ok(Math.abs(metresPerPixel(n, 'mm', 'km') - 1) < 1e-12);
  assert.ok(Math.abs(convertScale(n, 'mm', 'km', 'px', 'm') - 1) < 1e-12);
});
test('all transport presets have distinct explicit default visibility thresholds', () => {
  for (const id of Object.keys(TRANSPORT_MIN_ZOOM))
    assert.equal(minimumZoom(category(id), createProject()), createProject().extensions.display.minZoom[id]);
  assert.ok(TRANSPORT_MIN_ZOOM.rail < TRANSPORT_MIN_ZOOM.rail_industrial);
});
test('bridge casing uses the same balanced screen edge width as a normal road', () => {
  const p = createProject(),
    f = addFeature(p, 'primary', pts([0, 0], [100, 0]), { structure: 'bridge', style: { widthM: 20 } });
  for (const scale of [1, 3]) {
    const html = drawing(p, { scale });
    assert.ok(html.includes('stroke-width="' + (20 + 2 / scale) + '"'));
  }
});
test('arrow visibility obeys the configured minimum zoom', () => {
  const p = createProject(),
    f = addFeature(p, 'motorway', pts([0, 0], [1000, 0]));
  p.extensions.display = { arrowMinZoom: 24 };
  addFeature(p, 'secondary', pts([0, 0], [1000, 0]), { style: { widthM: 40 }, level: 0 });
  assert.equal(arrowLayout(p, f, 2).length, 0);
  assert.ok(arrowLayout(p, f, 2 ** 24 / 156543.033928).length);
  assert.equal(arrowLayout(p, f, 1).length, 0);
});
test('rank dominates road width in planar paint order', () => {
  const p = createProject(),
    a = addFeature(p, 'trunk', pts([0, 50], [100, 50]), { level: 0, style: { widthM: 10 } }),
    b = addFeature(p, 'primary', pts([50, 0], [50, 100]), { style: { widthM: 40 } });
  const html = drawing(p);
  assert.ok(html.indexOf('data-id="' + a.id + '"') > html.indexOf('data-id="' + b.id + '"'));
});
test('different widths at a collinear join create a smooth taper', () => {
  const p = createProject();
  addFeature(p, 'primary', pts([0, 0], [100, 0]), { style: { widthM: 30 } });
  addFeature(p, 'primary', pts([100, 0], [200, 0]), { style: { widthM: 10 } });
  assert.match(drawing(p), /data-width-transition/);
});
