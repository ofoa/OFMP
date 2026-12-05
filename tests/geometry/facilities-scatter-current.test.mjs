import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ||= webcrypto;
import { createProject, addFeature, validateProject, categories } from '../../src/editor/model/model.js';
import { propertyFields, propertyView, ensureProperties, categorySemantics } from '../../src/editor/model/properties.js';
import { stylePreset } from '../../src/editor/model/style-resource.js';
import { exportSVG } from '../../src/editor/render/render.js';
import { areaIconAnchor } from '../../src/editor/render/area-icon.js';
import { SCATTER_DATA, scatterFacilities, inside } from '../../src/editor/scatter/generator.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { AREA_FACILITIES } from '../../src/editor/model/area-facilities.js';
import { inPolygon } from '../../src/editor/scatter/mask.js';
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const rings = [box(0, 0, 1000, 1000)];
const paths = Array.from({ length: 9 }, (_, i) => ({
  id: 'path' + i,
  category: 'footway',
  role: 'path',
  geometry: 'line',
  widthM: 2,
  kinds: ['ground'],
  rings: [
    [
      { x: 0, y: 100 + i * 100 },
      { x: 1000, y: 100 + i * 100 },
    ],
  ],
}));
const snapshot = {
  extent: { width: 1000, height: 1000 },
  features: [...paths, { id: 'park', category: 'park', role: 'land', geometry: 'polygon', rings }],
};
test('scatter masks retain junctions that lie exactly on a selected range edge', () => {
  const edge = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  assert.equal(inPolygon([edge], { x: 0, y: 50 }), true);
  assert.equal(inPolygon([edge], { x: 100, y: 50 }), true);
});
test('layer-owned semantic fields cannot contradict their layer, including rail, roads and buildings', () => {
  for (const c of categories) {
    const fixed = categorySemantics(c.id);
    assert.ok(
      propertyFields(c.id).every((f) => !(f.key in fixed)),
      c.id,
    );
  }
  for (const [category, properties] of [
    ['rail', { usage: 'branch', highspeed: 'yes' }],
    ['rail_branch', { usage: 'main' }],
    ['building_school', { building: 'hospital' }],
    ['street', { highway: 'motorway' }],
  ]) {
    const f = ensureProperties({ category, properties, tags: { ...properties } });
    const view = propertyView(f);
    for (const [k, v] of Object.entries(categorySemantics(category))) assert.equal(view[k], v);
  }
  assert.equal(propertyFields('narrow_gauge').find((f) => f.key === 'gauge').defaultValue, 1000);
});
test('retired facilities preserve historical positions and icon data without inventing surfaces', () => {
  const p = createProject(),
    f = addFeature(p, 'custom_point', [{ x: 20, y: 30 }], { name: '旧医院' });
  f.category = 'hospital';
  const restored = validateProject(p);
  assert.equal(restored.features[0].category, 'custom_point');
  assert.equal(restored.features[0].name, '旧医院');
  assert.equal(restored.features[0].extensions.retiredFacility, 'hospital');
  assert.ok(restored.features[0].style.iconSvg);
  assert.deepEqual(restored.nodes[f.nodes[0]], { x: 20, y: 30 });
  for (const id of ['school', 'hospital', 'parking_point', 'aerialway_station_point', 'caravan_site_point'])
    assert.ok(!categories.some((c) => c.id === id));
});
test('all three styles enable area symbols consistently and export their actual surface ids', () => {
  for (const style of ['osm', 'gray', 'dark'])
    for (const id of Object.keys(AREA_FACILITIES)) {
      const p = createProject();
      p.styles = stylePreset(style).styles;
      const f = addFeature(p, id, box(0, 0, 120, 120).slice(0, -1));
      assert.match(p.styles[id].areaIcon.svg, /^<svg\b/);
      assert.equal(p.styles[id].areaIcon.category, undefined);
      const svg = exportSVG(p, 10000, () => true, false, { zoom: 18 });
      assert.equal(svg.includes(`data-area-icon="${f.id}"`),!['education','university','college','kindergarten'].includes(id),style+id);
      p.styles[id].areaIcon.enabled=true;
      assert.ok(exportSVG(p,10000,()=>true,false,{zoom:18}).includes(`data-area-icon="${f.id}"`));
      p.styles[id].areaIcon.enabled = false;
      assert.ok(!exportSVG(p, 10000, () => true, false, { zoom: 18 }).includes('data-area-icon='));
    }
});
test('old area symbols migrate to SVG and clearing the SVG removes the symbol', () => {
  const p = createProject();
  p.styles.parking.areaIcon = { enabled: true, category: 'parking_point', minZoom: 14 };
  const f = addFeature(p, 'parking', box(0, 0, 120, 120).slice(0, -1));
  validateProject(p);
  assert.match(p.styles.parking.areaIcon.svg, /^<svg\b/);
  assert.equal(p.styles.parking.areaIcon.category, undefined);
  const render = () => exportSVG(p, 10000, () => true, false, { zoom: 18 });
  assert.ok(render().includes(`data-area-icon="${f.id}"`));
  delete p.styles.parking.areaIcon.svg;
  assert.ok(!render().includes('data-area-icon='));
});

test('area symbols remain outside courtyard holes and decline footprints that do not fit', () => {
  const p = createProject(),
    f = addFeature(p, 'parking', box(0, 0, 100, 100).slice(0, -1));
  f.holes = [
    box(25, 25, 50, 50)
      .slice(0, -1)
      .map((q, i) => {
        p.nodes['hole' + i] = q;
        return 'hole' + i;
      }),
  ];
  const a = areaIconAnchor(p, f, 10);
  assert.ok(a);
  assert.ok(inside([f.nodes.map((id) => p.nodes[id]), f.holes[0].map((id) => p.nodes[id])], a));
  assert.equal(areaIconAnchor(p, f, 60), null);
});
test('scatter parameters are traceable to six actual OSM samples', () => {
  assert.equal(SCATTER_DATA.sources.length, 6);
  assert.equal(SCATTER_DATA.license, 'ODbL-1.0');
  for (const source of SCATTER_DATA.sources) {
    assert.match(source.sha256, /^[a-f0-9]{64}$/);
    assert.ok(source.url || source.query);
  }
  for (const context of Object.values(SCATTER_DATA.profiles))
    for (const model of Object.values(context)) {
      assert.equal(model.offsets.length, model.usable);
      assert.ok(model.offsets.every((n) => Math.abs(n) <= model.pathDistance90 + 1e-7));
      assert.ok(
        Math.abs(model.densityPerKm - (1000 * model.usable) / model.sites.reduce((n, s) => n + s.pathLength, 0)) < 1e-9,
      );
    }
});
for (const category of ['bench', 'waste_basket'])
  test(category + ' scatter respects obstacles, holes, seeds, and existing facility saturation', () => {
    const options = { snapshot, rings, category, seed: 'A' };
    const a = scatterFacilities(options),
      b = scatterFacilities({ ...options, seed: 'B' });
    assert.ok(a.points.length > 0);
    assert.deepEqual(a, scatterFacilities(options));
    assert.notDeepEqual(a.points, b.points);
    const occupied = scatterFacilities({
      ...options,
      existing: Array.from({ length: 1000 }, (_, i) => ({ x: (i % 100) * 10 + 1, y: Math.floor(i / 100) * 90 + 1 })),
    });
    assert.equal(occupied.points.length, 0);
    const hole = box(100, 100, 800, 800),
      obstacle = { id: 'building', role: 'building', geometry: 'polygon', rings: [box(0, 0, 500, 1000)] };
    const c = scatterFacilities({
      ...options,
      rings: [rings[0], hole],
      snapshot: { ...snapshot, features: [...snapshot.features, obstacle] },
    });
    assert.ok(c.points.every((p) => inside([rings[0], hole], p) && !inside(obstacle.rings, p)));
    const small = scatterFacilities({ ...options, density: 0.5 });
    assert.ok(small.points.length <= a.points.length);
  });
test('worker accepts explicit scatter masks without matching building templates or reconstructing global topology', async () => {
  const r = await executeFill({
    mode: 'scatter',
    snapshot,
    revision: 'scatter-case',
    rings,
    point: { x: 500, y: 500 },
    facilityCategory: 'bench',
    seed: 'explicit',
  });
  assert.equal(r.kind, 'scatter');
  assert.ok(r.scatter.length > 0);
  assert.ok(!r.buildings);
  assert.deepEqual(r.rings, rings);
});

test('scatter excludes water surfaces and the actual occupied width of roads and railways', () => {
  const water = { id: 'water', role: 'water', geometry: 'polygon', rings: [box(600, 0, 220, 1000)] };
  const lines = [
    { id: 'road', category: 'primary', role: 'road', widthM: 35, x: 250 },
    { id: 'rail', category: 'rail', role: 'rail', widthM: 20, x: 450 },
  ].map((f) => ({
    ...f,
    geometry: 'line',
    kinds: ['ground'],
    rings: [
      [
        { x: f.x, y: 0 },
        { x: f.x, y: 1000 },
      ],
    ],
  }));
  const blocked = (p) => inside(water.rings, p) || lines.some((f) => Math.abs(p.x - f.x) < f.widthM / 2);
  for (const category of ['bench', 'waste_basket']) {
    const input = { snapshot, rings, category, seed: 'physical-obstacles', density: 3 };
    assert.ok(scatterFacilities(input).points.some(blocked), 'fixture must exercise the obstacles');
    const result = scatterFacilities({
      ...input,
      snapshot: { ...snapshot, features: [...snapshot.features, water, ...lines] },
    });
    assert.ok(result.points.length > 0);
    assert.ok(result.points.every((p) => !blocked(p)));
  }
});
