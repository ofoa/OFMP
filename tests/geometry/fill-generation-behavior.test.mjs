import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { executeFill } from '../../src/editor/fill/worker.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { postMatchBuildings } from '../../src/editor/fill/post-match.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { buildingTarget } from '../../src/editor/fill/targets.js';
import { polygon, close, contains, area } from '../../src/editor/fill/geometry.js';
import { preparePack } from '../../src/building/src/ofmp-generator.mjs';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
import { osmTagObject } from '../../src/editor/entities/tag-keys.js';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { propertyView } from '../../src/editor/model/properties.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
globalThis.crypto ??= webcrypto;
const box = (x, y, w, h) =>
  close([
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
const template = (size, kind = 'house') => ({
  ring_dm: box(0, 0, size, size).map((p) => [p.x * 10, p.y * 10]),
  buildings: [
    {
      tags: { building: kind, 'building:levels': '2' },
      ring_dm: box(size * 0.2, size * 0.2, size * 0.2, size * 0.2).map((p) => [p.x * 10, p.y * 10]),
    },
    {
      tags: { building: 'office' },
      ring_dm: box(size * 0.6, size * 0.6, size * 0.2, size * 0.2).map((p) => [p.x * 10, p.y * 10]),
    },
  ],
});
const pack = preparePack({
  version: 1,
  unitsPerMeter: 10,
  styleFamily: 'japan',
  templates: [template(100), template(40)],
});
const road = (id, pts, widthM = 8, category = 'street') => ({
  id,
  category,
  role: 'road',
  geometry: 'line',
  rings: [pts],
  widthM,
  kinds: pts.slice(1).map(() => 'ground'),
});

test('single building can refresh after its feasible source history is exhausted', async () => {
  const request = {
    snapshot: { extent: { width: 400, height: 400 }, features: [] },
    revision: 'single-refresh',
    mode: 'building',
    options: { buildingMode: 'single', fitGap: false },
    point: { x: 200, y: 200 },
    seed: 'single-refresh',
  };
  const hooks = { loadPack: async () => pack };
  const first = await executeFill(request, hooks);
  const changed = await executeFill({
    ...request,
    previousBuildingSource: first.source[0],
    previousBuildingFootprint: first.buildings[0],
    avoidGenerationKeys: ['single:0:0', 'single:0:1', 'single:1:0', 'single:1:1'],
  }, hooks);
  assert.equal(changed.buildings.length, 1);
  assert.notDeepEqual(changed.buildings[0], first.buildings[0]);
});

test('new fill defaults use one metre land setback and one/half metre building clearance', () => {
  const o = fillOptions();
  assert.equal(o.setback, 1);
  assert.equal(o.roadClearance, 3);
  assert.equal(o.pathClearance, 1.5);
  assert.equal(o.maxBlockArea, 500000);
});
test('road setback is a soft preference and cannot delete an otherwise valid generation', () => {
  const ring = box(10, 10, 20, 20),
    result = postMatchBuildings(
      [ring],
      [polygon([box(0, 0, 40, 40)])],
      [
        {
          points: [
            { x: 0, y: 0 },
            { x: 40, y: 0 },
          ],
          widthM: 2,
          role: 'road',
        },
      ],
      [],
      { roadClearance: 100 },
    );
  assert.equal(result.buildings.length, 1, 'all buildings were deleted merely for failing extra road clearance');
});
test('a small block connected to the street network at two places remains a separate block', () => {
  const s = {
      extent: { width: 500, height: 500 },
      features: [
        road('outer', box(50, 50, 400, 400), 6, 'tertiary'),
        road(
          'small',
          [
            { x: 50, y: 140 },
            { x: 130, y: 140 },
            { x: 130, y: 155 },
            { x: 50, y: 155 },
          ],
          4,
        ),
      ],
    },
    index = parcelIndex(
      s,
      { ignoreLowRoads: false, minWidth: 0, setback: 0, randomness: 0, excludeBuildings: false },
      'building',
    ),
    a = parcelAt(index, { x: 95, y: 147 }),
    b = parcelAt(index, { x: 220, y: 147 });
  assert.ok(a && b);
  assert.ok(a.face.centerlineAreaM2 < 2000, 'normal small block was merged into its neighbour');
  assert.equal(contains(a.rings, { x: 220, y: 147 }), false);
  assert.notEqual(a.face, b.face);
});
test('building result retains source type and visual building tags', async () => {
  const result = await executeFill(
    {
      snapshot: { extent: { width: 600, height: 450 }, features: [] },
      revision: 'source-types',
      mode: 'building',
      options: { buildingMode: 'draw' },
      rings: [box(100, 100, 100, 100)],
      point: { x: 120, y: 120 },
      seed: 'types',
    },
    { loadPack: async () => pack },
  );
  assert.ok(result.buildings.length);
  assert.ok(
    result.source.every((item) => item.tags?.building),
    'source tags were discarded',
  );
  assert.ok(result.source.some((item) => item.tags.building === 'house'));
});
test('committing generated buildings maps known types and retains unmapped source types', () => {
  const p = createProject(),
    generation = { style: 'europe', seed: 'typed' },
    ring = box(10, 10, 12, 12),
    house = addGeneratedBuilding(
      p,
      ring,
      { tags: { building: 'house', 'building:levels': '3', 'roof:shape': 'gabled' } },
      generation,
    ),
    unknown = addGeneratedBuilding(p, box(40, 10, 12, 12), { tags: { building: 'dormitory' } }, generation);
  assert.equal(house.category, 'house');
  assert.equal(osmTagObject(house.tags).building, 'house');
  assert.equal(propertyView(house)['building:levels'], '3');
  assert.equal(osmTagObject(house.tags)['roof:shape'], 'gabled');
  assert.equal(unknown.category, 'building');
  assert.equal(osmTagObject(unknown.tags).building, 'dormitory');
  // Building type belongs to the layer (or source tags for unmapped types),
  // never to the retired editable building property.
  assert.ok(!Object.hasOwn(propertyView(house), 'building'));
  assert.ok(!Object.hasOwn(propertyView(unknown), 'building'));
  const specific = addGeneratedBuilding(p, box(70, 10, 12, 12), { tags: { building: 'yes' } }, generation);
  assert.equal(specific.category, 'building');
  const known = addGeneratedBuilding(p, box(100, 10, 12, 12), { tags: { building: 'house' } }, generation);
  assert.equal(known.category, 'house');
});
test('regeneration snapshots exclude exactly the preceding batch and retain existing context', () => {
  const p = createProject(),
    old = addFeature(p, 'house', box(20, 20, 10, 10).slice(0, -1)),
    batch = addFeature(p, 'building', box(60, 20, 10, 10).slice(0, -1)),
    before = structuredClone(p),
    snapshot = fillSnapshot(p, 0, 1, [batch.id]);
  assert.ok(snapshot.features.some((f) => f.id === old.id));
  assert.ok(!snapshot.features.some((f) => f.id === batch.id));
  assert.deepEqual(p, before);
});
test('hand-drawn target respects the configured area limit without a template-dependent hidden crop', async () => {
  const result = await executeFill(
    {
      snapshot: {
        extent: { width: 2000, height: 1500 },
        features: [
          road('frontage', [
            { x: 100, y: 600 },
            { x: 1600, y: 600 },
          ]),
        ],
      },
      revision: 'large-draw',
      mode: 'building',
      options: { buildingMode: 'draw', maxBlockArea: 1e9 },
      rings: [box(200, 610, 1000, 500)],
      point: { x: 700, y: 650 },
      seed: 'large-drawn-preflight',
    },
    { loadPack: async () => pack },
  );
  assert.equal(result.area,500000);
  assert.ok(result.buildings.length);
});
test('complex unmatched target keeps the previewed outline and uses individual shape matching', async () => {
  const ring = close([
      { x: 180, y: 100 },
      { x: 220, y: 100 },
      { x: 220, y: 180 },
      { x: 300, y: 180 },
      { x: 300, y: 220 },
      { x: 220, y: 220 },
      { x: 220, y: 300 },
      { x: 180, y: 300 },
      { x: 180, y: 220 },
      { x: 100, y: 220 },
      { x: 100, y: 180 },
      { x: 180, y: 180 },
    ]),
    request = {
      snapshot: { extent: { width: 500, height: 500 }, features: [] },
      revision: 'complex-draw',
      mode: 'building',
      options: { buildingMode: 'draw', maxBlockArea: 1e9 },
      rings: [ring],
      point: { x: 200, y: 200 },
      previewOnly: true,
    };
  const result = await executeFill(request, { loadPack: async () => pack });
  assert.ok(result);
  assert.ok(contains(result.rings, request.point));
  let plan;
  const made = await executeFill(
    { ...request, previewOnly: false, seed: 'complex-local' },
    {
      loadPack: async () => pack,
      onPlan: (value) => {
        plan = value;
      },
    },
  );
  assert.ok(made.buildings.length);
  assert.deepEqual(plan.rings,result.rings,'template matching silently cropped the previewed outline');
  assert.ok(contains(plan.rings, request.point));
  assert.deepEqual(made.rings, plan.rings, 'the announced generation range differs from the committed range');
});
test('final land output applies ordinary node simplification after boundary clipping', async () => {
  const ring = [
      ...Array.from({ length: 81 }, (_, i) => ({ x: 100 + i * 2, y: 100 + (i % 2 ? 0.35 : 0) })),
      { x: 260, y: 230 },
      { x: 100, y: 230 },
    ],
    s = {
      extent: { width: 400, height: 400 },
      features: [{ id: 'outside', role: 'land', geometry: 'polygon', rings: [box(0, 0, 400, 400), close(ring)] }],
    };
  const result = await executeFill({
    snapshot: s,
    revision: 'land-nodes',
    mode: 'land',
    options: { minWidth: 0, simplify: 1, setback: 0, randomness: 0 },
    point: { x: 170, y: 160 },
    previewOnly: true,
  });
  assert.ok(result);
  assert.ok(result.rings[0].length <= 10, 'clipping reintroduced almost every original node');
});

const neck = close([
  { x: 100, y: 100 },
  { x: 180, y: 100 },
  { x: 180, y: 136 },
  { x: 240, y: 136 },
  { x: 240, y: 100 },
  { x: 320, y: 100 },
  { x: 320, y: 180 },
  { x: 240, y: 180 },
  { x: 240, y: 144 },
  { x: 180, y: 144 },
  { x: 180, y: 180 },
  { x: 100, y: 180 },
]);
for (const elsewhere of [false, true])
  test(
    'empty building block keeps its whole outline; unrelated buildings do not enable neck cutting ' + elsewhere,
    () => {
      const snapshot = {
          extent: { width: 500, height: 400 },
          features: [
            road('block', neck, 4, 'tertiary'),
            ...(elsewhere
              ? [{ id: 'elsewhere', role: 'building', geometry: 'polygon', rings: [box(400, 300, 10, 10)] }]
              : []),
          ],
        },
        index = parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 8, minArea: 1 }, 'building'),
        target = parcelAt(index, { x: 140, y: 160 });
      assert.ok(target);
      assert.ok(contains(target.rings, { x: 280, y: 140 }), 'an empty real street block was cut at a narrow passage');
      const drawn = buildingTarget(index, [neck], { x: 140, y: 160 });
      assert.ok(drawn);
      assert.ok(contains(drawn.rings, { x: 280, y: 140 }), 'empty drawn range was cut before matching');
    },
  );
test('building neck cutting is enabled for leftover land in an already occupied block', () => {
  const snapshot = {
      extent: { width: 500, height: 400 },
      features: [
        road('block', neck, 4, 'tertiary'),
        { id: 'existing', role: 'building', geometry: 'polygon', rings: [box(120, 120, 10, 10)] },
      ],
    },
    index = parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 8, minArea: 1 }, 'building'),
    target = parcelAt(index, { x: 140, y: 160 });
  assert.ok(target);
  assert.equal(contains(target.rings, { x: 280, y: 140 }), false);
  assert.equal(contains(target.rings, { x: 125, y: 125 }), false);
});
