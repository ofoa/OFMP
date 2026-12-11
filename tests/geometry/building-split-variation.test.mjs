import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import {
  splitTargetRingIntoParts,
  placeTemplate,
  createSeededRandom,
  roadSegmentsInsideRing,
} from '../../src/building/src/ofmp-generator.mjs';
import { generateSingleBuilding, buildingEnvironment } from '../../src/building/src/individual-buildings.mjs';
import { polygonArea, selfIntersects } from '../../src/building/src/geometry.mjs';
import { polygon, clip, area, pointDistance } from '../../src/building/src/parcel-geometry.mjs';
import { describeStreetStructure, registerStreetStructure } from '../../src/building/src/road-structure.mjs';
const pack = async (style) =>
  JSON.parse(
    gunzipSync(await readFile(new URL(`../../src/building/runtime-data/${style}/templates-v1.json.gz`, import.meta.url))),
  );
const key = (plans) =>
  JSON.stringify(plans.map((p) => p.rings.map((r) => r.map((q) => [Math.round(q.x * 10), Math.round(q.y * 10)]))));
test('registration allocation optimisation retains analytic results within one micrometre after stable centroid evaluation', async () => {
  const compare=(actual,expected)=>{
    if(typeof expected==='number')assert.ok(Math.abs(actual-expected)<=1e-6,`${actual} differs from ${expected}`);
    else if(expected&&typeof expected==='object'){assert.deepEqual(Object.keys(actual),Object.keys(expected));for(const key of Object.keys(expected))compare(actual[key],expected[key]);}
    else assert.equal(actual,expected);
  };
  const rows = JSON.parse(await readFile(new URL('../fixtures/building/registration-reference.json', import.meta.url)));
  for (const row of rows) {
    const source = describeStreetStructure(row.source),
      target = describeStreetStructure(row.target);
    compare(
      JSON.parse(JSON.stringify(registerStreetStructure(source, target, { coarseOnly: true }))),
      row.coarse,
    );
    compare(JSON.parse(JSON.stringify(registerStreetStructure(source, target))), row.full);
  }
});
test('the same large real block offers unequal cuts and mixed subdivisions across seeds, not a fixed three-plan menu', async () => {
  const f = JSON.parse(await readFile(new URL('../fixtures/building/diverse-large-block.json', import.meta.url))),
    p = await pack('china'),
    unique = new Set(),
    counts = new Set(),
    rootPositions = new Set(),
    saved = JSON.stringify(f.rings);
  for (let seed = 0; seed < 16; seed++) {
    const plans = splitTargetRingIntoParts(f.rings[0], p, [], { random: createSeededRandom('subdivision-' + seed) });
    unique.add(key(plans));
    for (const plan of plans) {
      counts.add(plan.rings.length);
      assert.ok(plan.rings.every((r) => !selfIntersects(r)));
      assert.ok(
        Math.abs(plan.rings.reduce((n, r) => n + polygonArea(r), 0) - polygonArea(f.rings[0])) < 0.02,
        'subdivision lost or duplicated parcel area',
      );
      const first = plan.splitLevels[0],
        nx = Math.cos(first.axisAngle),
        ny = Math.sin(first.axisAngle),
        values = f.rings[0].map((q) => q.x * nx + q.y * ny),
        lo = Math.min(...values),
        hi = Math.max(...values);
      rootPositions.add(Math.round(((first.cut - lo) / (hi - lo)) * 10));
    }
  }
  assert.ok(unique.size >= 8, 'all seeds offered the same central partitions: ' + unique.size);
  assert.ok(counts.size >= 4, 'only a narrow band of piece counts was explored: ' + [...counts]);
  assert.ok(rootPositions.size >= 5, 'cut positions stayed near the centre: ' + [...rootPositions]);
  assert.equal(JSON.stringify(f.rings), saved, 'source parcel geometry was mutated');
});
test('open infill chooses a substantial source building and avoids the old deterministic diagonal direction', async () => {
  const f = JSON.parse(await readFile(new URL('../fixtures/building/open-building-gap.json', import.meta.url))),
    p = await pack('japan'),
    sizes = [],
    axes = [],
    sources = new Set();
  for (let seed = 0; seed < 12; seed++) {
    const made = generateSingleBuilding(p, { ...f, random: createSeededRandom('open-gap-' + seed) });
    assert.ok(made);
    assert.ok(buildingEnvironment(f).fits(made.ring, !made.clearanceRelaxed));
    assert.equal(made.ring.length, made.shape.ring.length, 'the source outline was clipped into a new footprint');
    for (let i = 1; i < made.ring.length; i++) {
      const actual = Math.hypot(made.ring[i].x - made.ring[i - 1].x, made.ring[i].y - made.ring[i - 1].y),
        original = Math.hypot(
          made.shape.ring[i].x - made.shape.ring[i - 1].x,
          made.shape.ring[i].y - made.shape.ring[i - 1].y,
        );
      assert.ok(Math.abs(actual - original * made.scale) < 1e-7, 'source edges were distorted to fill the gap');
    }
    sizes.push(polygonArea(made.ring));
    axes.push(made.angle + made.shape.axis);
    sources.add(made.source.template + ':' + made.source.building);
  }
  sizes.sort((a, b) => a - b);
  assert.ok(sizes[6] > 180, 'open gap fell back to ordinary tiny-house size: median ' + sizes[6]);
  assert.ok(
    axes.every((a) => Math.abs(Math.sin(a - 1.5089)) < 0.12),
    'open gap retained the old oblique ray direction',
  );
  assert.ok(sources.size >= 5, 'the larger open infill only enlarged a single repeated source');
});

test('open ground uses the same source placement with gap matching enabled or disabled', async () => {
  const p = await pack('japan'),
    point = { x: 500, y: 500 },
    ring = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 1000 },
      { x: 0, y: 1000 },
      { x: 0, y: 0 },
    ],
    available = [polygon([ring])];
  for (let seed = 0; seed < 8; seed++) {
    const settings = {
      point,
      available,
      windowBounds: { minX: 0, maxX: 1000, minY: 0, maxY: 1000 },
    };
    const random = () => createSeededRandom('empty-field-' + seed);
    const matched = generateSingleBuilding(p, { ...settings, fitGap: true, random: random() });
    const ordinary = generateSingleBuilding(p, { ...settings, fitGap: false, random: random() });
    assert.ok(ordinary);
    assert.deepEqual(matched, ordinary);
    assert.ok(Math.abs(Math.sin(ordinary.angle + ordinary.shape.axis)) < 1e-8);
  }
});

test('actual fill rerolls change subdivision geometry on the same unchanged project', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js'),
    f = JSON.parse(await readFile(new URL('../fixtures/building/diverse-large-block.json', import.meta.url))),
    p = await pack('china'),
    partitions = new Set();
  const snapshot = { extent: { width: 20000, height: 20000 }, features: [] };
  let first;
  for (let seed = 0; seed < 16; seed++) {
    const r = await executeFill(
      {
        ...(seed === 0 ? { snapshot } : {}),
        revision: 'actual-reroll',
        mode: 'building',
        point: f.point,
        rings: f.rings,
        options: { style: 'china', buildingMode: 'draw' },
        seed: 'subdivision-' + seed,
        diagnostics: true,
      },
      { loadPack: async () => p },
    );
    assert.equal(r.strategy, 'full-source');
    if (seed === 0) first = r;
    partitions.add(JSON.stringify(r.subdivision.map((p) => p.ring.map((q) => [Math.round(q.x), Math.round(q.y)]))));
  }
  assert.ok(
    partitions.size >= 7,
    'the worker cache kept only ' + partitions.size + ' subdivision layouts for all rerolls',
  );
  const again = await executeFill(
    {
      revision: 'actual-reroll',
      mode: 'building',
      point: f.point,
      rings: f.rings,
      options: { style: 'china', buildingMode: 'draw' },
      seed: 'subdivision-0',
      diagnostics: true,
    },
    { loadPack: async () => p },
  );
  assert.deepEqual(again.buildings, first.buildings, 'other rerolls polluted a repeated seed');
  assert.deepEqual(again.subdivision, first.subdivision);
});
