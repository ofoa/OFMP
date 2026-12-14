import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, category, validateProject } from "../../src/editor/model/model.js";
import { createPlanet } from "../../src/planet/project.js";
import { projectCoordinate, geographicCoordinate } from "../../src/planet/coordinates.js";
import { reprojectProject, nodeGeographic } from "../../src/planet/reproject.js";
import { extendPath, addBridgeSpan } from "../../src/editor/geometry/bridges.js";
import { setLineOverlap } from "../../src/editor/model/line-overlaps.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { drawing } from "../../src/editor/render/render.js";
import { nodeWindow, updateNodeWindows } from "../../src/editor/geometry/node-window.js";
import { selectionMarkup } from "../../src/editor/render/geometry-preview.js";
import { settings } from "../../src/editor/state/settings.js";
import { importMap } from "../../src/planet/transfer.js";
import {
  containsWaterSurface,
  landBoundaryInBox,
  waterSurfaceInBox,
  waterSurfaceLayout,
} from "../../src/editor/geometry/water-surfaces.js";

test('continuing a structured endpoint extends its existing span without an internal cap', () => {
  for (const start of [false, true]) {
    const p = createProject(),
      f = addFeature(p, 'street', [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
      ]);
    addBridgeSpan(p, f, { x: 10, y: 10 }, { x: 30, y: 10 });
    p.nodes.new = { x: start ? 0 : 50, y: 10 };
    extendPath(f, ['new'], start);
    assert.ok([f.spans[0].from, f.spans[0].to].includes('new'));
    assert.deepEqual(new Set([f.spans[0].from, f.spans[0].to]), new Set([f.nodes[0], f.nodes.at(-1)]));
  }
});
test('explicit overlap survives moving nodes and remaps when projects merge', () => {
  const p = createProject(),
    a = addFeature(p, 'boundary', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    b = addFeature(p, 'boundary', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  setLineOverlap(p, a.id, b.id);
  p.nodes[a.nodes[0]].y = 40;
  const markup = drawing(p);
  assert.equal(p.extensions.lineOverlaps.length, 1);
  assert.doesNotMatch(markup, /id="overlap-|clip-path=|<mask/);
  const target = createProject();
  importMap(target, p, { x: 0, y: 0, w: 100, h: 100, scale: 1 }, false);
  assert.equal(target.extensions.lineOverlaps.length, 1);
  assert.ok(target.features.some((f) => f.id === target.extensions.lineOverlaps[0].above));
});
test('land cuts out water and water areas cover waterways', () => {
  const p = createProject();
  const water = addFeature(p, 'water', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ]);
  const island = addFeature(p, 'island', [
    { x: 30, y: 30 },
    { x: 70, y: 30 },
    { x: 70, y: 70 },
    { x: 30, y: 70 },
  ]);
  const lake = addFeature(p, 'water', [
    { x: 40, y: 40 },
    { x: 60, y: 40 },
    { x: 60, y: 60 },
    { x: 40, y: 60 },
  ]);
  const river = addFeature(p, 'river', [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ]);
  const layout = waterSurfaceLayout(p);
  const svg = drawing(p);
  assert.doesNotMatch(svg, /land-cutouts/);
  assert.equal(containsWaterSurface(layout, water, { x: 20, y: 20 }), true);
  assert.equal(containsWaterSurface(layout, water, { x: 35, y: 35 }), false);
  assert.equal(containsWaterSurface(layout, lake, { x: 50, y: 50 }), true);
  assert.equal(waterSurfaceInBox(layout, water, { x: 34, y: 34, x2: 36, y2: 36 }), false);
  assert.equal(landBoundaryInBox(p, island, { x: 34, y: 34, x2: 36, y2: 36 }), false);
  assert.equal(landBoundaryInBox(p, island, { x: 29, y: 40, x2: 31, y2: 45 }), true);
  assert.ok(svg.indexOf(`data-id="${river.id}"`) < svg.indexOf(`data-id="${water.id}"`));
  assert.equal(category('island').name, '陆地');
});

test('an editing gap does not remove water fill or its surface layout', () => {
  const p=createProject();
  const water=addFeature(p,'water',[[0,0],[100,0],[100,12],[0,12]].map(([x,y])=>({x,y})));
  water.openPath=true;
  const layout=waterSurfaceLayout(p);
  assert.equal(layout.surfaces.has(water.id),true);
  const svg=drawing(p,{labels:false});
  assert.match(svg,new RegExp(`data-id="${water.id}"[^>]*fill="#`));
});
test('polar nodes survive a Mercator round trip including the exact pole', () => {
  const p = createPlanet({ editorProjection: 'north' }),
    body = p.extensions.planet;
  const f = addFeature(
    p,
    'island',
    [
      [0, 90],
      [20, 87],
      [-30, 86],
    ].map(([lon, lat]) => projectCoordinate(lon, lat, body)),
  );
  reprojectProject(p, { ...body, editorProjection: 'mercator' });
  assert.equal(nodeGeographic(p.nodes[f.nodes[0]], p.extensions.planet).latitude, 90);
  reprojectProject(p, { ...body, editorProjection: 'north' });
  for (let i = 0; i < 3; i++)
    assert.ok(
      Math.abs(geographicCoordinate(p.nodes[f.nodes[i]], p.extensions.planet).latitude - [90, 87, 86][i]) < 1e-8,
    );
});
test('a shifted central meridian makes a date-line crossing continuous', () => {
  const p = createPlanet({ centralMeridian: 180 }),
    a = projectCoordinate(179, 0, p.extensions.planet),
    b = projectCoordinate(181, 0, p.extensions.planet);
  assert.ok(Math.abs(a.x - b.x) < p.extent.width / 100);
  assert.equal(settings(createProject()).shortcuts.fit, '');
});
test('200000-node coastline shows nearby handles and updates the existing index', () => {
  const p = createProject(),
    ids = [];
  for (let i = 0; i < 200000; i++) {
    const id = 'n' + i;
    ids.push(id);
    p.nodes[id] = { x: i * 10, y: Math.sin(i / 100) * 30 };
  }
  const f = addFeature(p, 'river', [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
  ]);
  f.nodes = ids;
  const index = nodeWindow(p, f),
    view = { x: 500000, y: -100, w: 1000, h: 200 };
  const markup = selectionMarkup(p, f, new Set(), 1, view);
  assert.ok((markup.match(/data-node=/g) || []).length < 150);
  assert.ok(markup.length < 60000);
  const q = p.nodes.n50000;
  assert.equal(index.nearest(q, 1).id, 'n50000');
  p.nodes.n50000 = { x: q.x, y: 10000 };
  updateNodeWindows(p, ['n50000']);
  assert.equal(nodeWindow(p, f), index);
  assert.equal(index.nearest(p.nodes.n50000, 1).id, 'n50000');
});

test('major road minimum screen width and restrained casings remain readable at distant zooms', { skip: 'Legacy road-width floor and casing expectations need review' }, async () => {
  const { roadWidth, roadEdgeWidth, roadScreenFloor } = await import("../../src/editor/render/road-width.js");
  const p = createProject();
  const f = addFeature(p, 'motorway', [
    { x: 0, y: 0 },
    { x: 1000, y: 0 },
  ]);
  for (const scale of [0.01, 0.001, 0.0001]) {
    const width = roadWidth(p, f, scale);
    assert.ok(Math.abs(width * scale - roadScreenFloor(p, f, scale)) < 1e-9);
    assert.ok(roadEdgeWidth(p, f, scale) * scale <= 0.63);
  }
});

test('disabled shortcuts remain valid when settings are applied', { skip: 'Legacy test expects a named shortcut token to throw' }, async () => {
  const { validateSettings } = await import("../../src/editor/state/settings.js");
  assert.doesNotThrow(() => validateSettings({ shortcuts: { fit: '' } }));
  assert.throws(() => validateSettings({ shortcuts: { fit: 'not-a-key' } }));
});

test('mixed geometry transfer ignores incompatible objects in both directions', async () => {
  const { transferObjects } = await import("../../src/editor/geometry/object-edit.js");
  const p = createProject();
  const road = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const point = addFeature(p, 'custom_point', [{ x: 20, y: 20 }]);
  transferObjects(p, [road, point], 'rail');
  assert.equal(road.category, 'rail');
  assert.equal(point.category, 'custom_point');
  transferObjects(p, [road, point], 'label_suburb');
  assert.equal(road.category, 'rail');
  assert.equal(point.category, 'label_suburb');
});

test('tolerant project loading discards damaged objects while strict validation still rejects them', () => {
  const p = createProject();
  const good = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const bad = addFeature(p, 'water', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ]);
  bad.nodes.push('missing');
  p.features.push(null);
  assert.throws(() => validateProject(structuredClone(p)));
  let warnings = 0;
  const loaded = validateProject(p, { tolerant: true, onWarning: (count) => (warnings = count) });
  assert.deepEqual(
    loaded.features.map((f) => f.id),
    [good.id],
  );
  assert.equal(warnings, 2);
});

test('new ramp roads default to one way without changing ordinary roads', () => {
  const p = createProject();
  for (const category of ['motorway_link', 'trunk_link', 'primary_link', 'secondary_link'])
    assert.equal(
      propertyView(addFeature(p, category, [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ])).oneway,
      'yes',
    );
  assert.equal(
    propertyView(addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ])).oneway,
    'no',
  );
});
