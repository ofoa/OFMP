import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSingleBuilding,
  generateBuildingsAlongLine,
  generateBuildingsInArea,
  createSeededRandom,
} from '../../src/building/src/index.mjs';
import { polygon, area, clip, close, lineBuffer, contains, offset } from '../../src/building/src/parcel-geometry.mjs';
import { selfIntersects, polygonCentroid, polygonArea } from '../../src/building/src/geometry.mjs';
const ring = (v) => close(v.map(([x, y]) => ({ x, y })));
const box = (x, y, w, h) =>
  ring([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
const pack = {
  templates: [
    box(0, 0, 8, 10),
    box(0, 0, 12, 14),
    box(0, 0, 5, 6),
    ring([
      [0, 0],
      [16, 2],
      [20, 20],
      [14, 50],
      [7, 60],
      [0, 58],
    ]),
    ring([
      [0, 0],
      [16, 2],
      [18, 20],
      [12, 50],
      [6, 58],
      [0, 56],
    ]),
    ring([
      [0, 0],
      [17, 2],
      [19, 22],
      [13, 51],
      [6, 59],
      [0, 57],
    ]),
  ].map((r) => ({
    ring_dm: box(-20, -20, 80, 80).map((p) => [p.x * 10, p.y * 10]),
    buildings: [{ tags: { building: 'house' }, ring_dm: r.map((p) => [p.x * 10, p.y * 10]) }],
  })),
};
const tapered = ring([
  [0, 0],
  [17, 3],
  [22, 22],
  [15, 53],
  [8, 65],
  [0, 63],
]);
test('single building follows and substantially occupies a bounded tapered gap', () => {
  const result = generateSingleBuilding(pack, {
    point: { x: 10, y: 43 },
    available: [polygon([tapered])],
    random: createSeededRandom('gap'),
    fitGap: true,
  });
  assert.ok(result);
  assert.equal(result.matchedToGap, true);
  const occupied = area([polygon([result.ring])]);
  assert.ok(
    occupied / area([polygon([tapered])]) > 0.65,
    `only ${occupied.toFixed(1)} m² of a ${area([polygon([tapered])]).toFixed(1)} m² gap`,
  );
  assert.equal(selfIntersects(result.ring), false);
  assert.ok(result.ring.length <= 14);
  assert.ok(area(clip.difference([polygon([result.ring])], [polygon([tapered])])) < 0.01);
  assert.ok(contains([result.ring], { x: 10, y: 43 }));
  assert.ok(
    result.ring.some(
      (p, i) => i && Math.abs(p.x - result.ring[i - 1].x) > 1 && Math.abs(p.y - result.ring[i - 1].y) > 1,
    ),
    'taper should not become a small rectangle',
  );
});
test('a gap-building stays in the clicked pocket and respects existing buildings and roads', () => {
  const available = [polygon([box(-60, -60, 120, 150)])],
    roads = [
      {
        points: [
          { x: -3, y: -60 },
          { x: -3, y: 90 },
        ],
        role: 'road',
        widthM: 6,
      },
      {
        points: [
          { x: 24, y: -60 },
          { x: 24, y: 90 },
        ],
        role: 'road',
        widthM: 6,
      },
      {
        points: [
          { x: -60, y: -3 },
          { x: 60, y: -3 },
        ],
        role: 'road',
        widthM: 6,
      },
      {
        points: [
          { x: -60, y: 73 },
          { x: 60, y: 73 },
        ],
        role: 'road',
        widthM: 6,
      },
    ],
    obstacles = [polygon([box(0, 0, 21, 17)])];
  const r = generateSingleBuilding(pack, {
    point: { x: 10, y: 46 },
    available,
    roads,
    obstacles,
    fitGap: true,
    random: createSeededRandom('pocket'),
  });
  assert.ok(r);
  assert.ok(area([polygon([r.ring])]) > 450, 'must use the long pocket, not just insert a house');
  for (const road of roads)
    assert.ok(area(clip.intersection([polygon([r.ring])], lineBuffer(road.points, road.widthM / 2))) < 0.01);
  assert.ok(area(clip.intersection([polygon([r.ring])], obstacles)) < 0.01);
});
test('open countryside does not turn the arbitrary context window into one enormous building', () => {
  const r = generateSingleBuilding(pack, {
    point: { x: 100, y: 100 },
    available: [polygon([box(0, 0, 200, 200)])],
    fitGap: true,
    random: createSeededRandom('open'),
  });
  assert.ok(r);
  assert.equal(r.matchedToGap, undefined, 'an artificial search window is not a real plot');
  assert.ok(area([polygon([r.ring])]) < 400);
});
test('large constrained plots are still matched when the catalogue contains buildings of that scale', () => {
  const dm = (shape) => shape.map(({ x, y }) => [x * 10, y * 10]);
  const catalogue = { templates: [{
    ring_dm: dm(box(-10, -10, 60, 60)),
    buildings: [{ tags: { building: 'commercial' }, ring_dm: dm(box(0, 0, 40, 38)) }],
  }] };
  const result = generateSingleBuilding(catalogue, {
    point: { x: 34, y: 32 }, available: [polygon([box(0, 0, 68, 64)])],
    fitGap: true, random: createSeededRandom('large-constrained-gap'),
  });
  assert.equal(result?.matchedToGap, true);
  assert.ok(polygonArea(result.ring) > 3000);
});
test('a large field beside a curved road uses ordinary templates aligned to the nearby segment', async () => {
  const axis = Math.atan2(3, 4), point = { x: 200, y: 200 };
  const settings = {
    point,
    available: [polygon([box(120, 120, 160, 160)])],
    windowBounds: { minX: 120, minY: 120, maxX: 280, maxY: 280 },
    roads: [{ role: 'road', widthM: 8, points: [
      { x: 0, y: 6 }, { x: 174, y: 148 }, { x: 254, y: 208 }, { x: 340, y: 208 },
    ] }],
  };
  for (const seed of ['road-a', 'road-b', 'road-c']) {
    const ordinary = generateSingleBuilding(pack, { ...settings, fitGap: false, random: createSeededRandom(seed) });
    const withMatch = generateSingleBuilding(pack, { ...settings, fitGap: true, random: createSeededRandom(seed) });
    assert.ok(ordinary);
    assert.ok(Math.abs(Math.sin(ordinary.angle + ordinary.shape.axis - axis)) < 1e-8);
    assert.deepEqual(withMatch, ordinary);
  }
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const snapshot = {
    extent: { width: 500, height: 500 },
    features: [{ id: 'frontage', role: 'road', geometry: 'line', category: 'street', widthM: 8,
      rings: [settings.roads[0].points] }],
  };
  const run = (fitGap) => executeFill({
    snapshot, revision: 'large-open-field-orientation', mode: 'building', point, seed: 'road-a',
    options: { buildingMode: 'single', fitGap },
  }, { loadPack: async () => pack });
  const withMatch = await run(true), ordinary = await run(false);
  assert.deepEqual(withMatch.buildings, ordinary.buildings);
  assert.equal(ordinary.buildings.length, 1);
  const border = ordinary.buildings[0];
  // Rectangular catalogue footprints keep a street-parallel or perpendicular edge.
  const edge = Math.atan2(border[1].y - border[0].y, border[1].x - border[0].x);
  assert.ok(Math.abs(Math.sin(2 * (edge - axis))) < 1e-6);
});
test('a sub-two-metre crack never becomes a gap-shaped building', () => {
  assert.equal(
    generateSingleBuilding(pack, {
      point: { x: 0.5, y: 25 },
      available: [polygon([box(0, 0, 1, 50)])],
      fitGap: true,
      random: createSeededRandom('crack'),
    }),
    null,
  );
});
test('a guide near the road places a complete row behind the road edge', () => {
  const road = {
      points: [
        { x: 0, y: 0 },
        { x: 220, y: 0 },
      ],
      role: 'road',
      widthM: 10,
    },
    line = [
      { x: 8, y: 6 },
      { x: 210, y: 6 },
    ];
  const r = generateBuildingsAlongLine(pack, line, {
    available: [polygon([box(-10, -10, 240, 70)])],
    roads: [road],
    averageArea: 100,
    houseGap: 4,
    random: createSeededRandom('near-road'),
  });
  assert.ok(r.buildings.length >= 9, `only ${r.buildings.length} buildings`);
  for (const b of r.buildings) {
    assert.ok(Math.min(...b.map((p) => p.y)) >= 7 - 0.01);
    assert.equal(selfIntersects(b), false);
  }
});
test('a guide on a road edge is interpreted as frontage rather than an impossible building centre', () => {
  const r = generateBuildingsAlongLine(
    pack,
    [
      { x: 5, y: 3 },
      { x: 205, y: 3 },
    ],
    {
      available: [polygon([box(0, 0, 220, 60)])],
      roads: [
        {
          points: [
            { x: 0, y: 0 },
            { x: 220, y: 0 },
          ],
          role: 'road',
          widthM: 10,
        },
      ],
      averageArea: 100,
      houseGap: 4,
      random: createSeededRandom('edge-guide'),
    },
  );
  assert.ok(r.buildings.length >= 8, `only ${r.buildings.length} buildings`);
});
test('a long narrow interval tries smaller suitable templates instead of dragging an impossible choice to the end', () => {
  const r = generateBuildingsAlongLine(
    pack,
    [
      { x: 10, y: 4 },
      { x: 290, y: 4 },
    ],
    {
      available: [polygon([box(0, 0, 300, 8)])],
      averageArea: 150,
      houseGap: 3,
      sizeRandomness: 0,
      random: createSeededRandom('wide-first'),
    },
  );
  assert.ok(r.buildings.length >= 15, `only ${r.buildings.length} buildings`);
  for (const b of r.buildings) assert.ok(area(clip.difference([polygon([b])], [polygon([box(0, 0, 300, 8)])])) < 0.01);
});
test('front edges of a straight street row align rather than the unrelated source centroids', () => {
  const line = [
      { x: 10, y: 12 },
      { x: 350, y: 12 },
    ],
    roads = [
      {
        points: [
          { x: 0, y: 0 },
          { x: 360, y: 0 },
        ],
        widthM: 8,
        role: 'road',
      },
    ];
  const r = generateBuildingsAlongLine(pack, line, {
    available: [polygon([box(0, 0, 360, 70)])],
    roads,
    houseGap: 4,
    averageArea: 100,
    random: createSeededRandom('aligned'),
  });
  assert.ok(r.buildings.length > 10);
  const fronts = r.buildings.map((b) => Math.min(...b.map((p) => p.y)));
  assert.ok(
    Math.max(...fronts) - Math.min(...fronts) < 0.02,
    `fronts range ${Math.min(...fronts)}..${Math.max(...fronts)}`,
  );
});

test('fallback density follows the source style instead of using the same 38 percent for every style', () => {
  const variant = (size) => ({
    templates: [
      {
        ring_dm: box(-size / 2, -size / 2, size, size).map((p) => [p.x * 10, p.y * 10]),
        buildings: [{ tags: { building: 'house' }, ring_dm: box(-4, -5, 8, 10).map((p) => [p.x * 10, p.y * 10]) }],
      },
    ],
  });
  const options = { available: [polygon([box(0, 0, 120, 120)])], point: { x: 60, y: 60 }, houseGap: 3 };
  const loose = generateBuildingsInArea(variant(60), { ...options, random: createSeededRandom('density') });
  const dense = generateBuildingsInArea(variant(16), { ...options, random: createSeededRandom('density') });
  assert.ok(
    loose.buildings.length < dense.buildings.length * 0.7,
    `${loose.buildings.length} vs ${dense.buildings.length}`,
  );
});
test('single placement is independent of hidden along-line size and spacing parameters', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const snapshot = { extent: { width: 500, height: 500 }, features: [] };
  const run = (houseArea, houseGap) =>
    executeFill(
      {
        snapshot,
        revision: 'independent',
        mode: 'building',
        options: { buildingMode: 'single', houseArea, houseGap },
        point: { x: 250, y: 250 },
        seed: 'same-single',
      },
      { loadPack: async () => pack },
    );
  const small = await run(30, 1),
    large = await run(800, 30);
  assert.deepEqual(small.buildings, large.buildings);
});

test("switching generation modes restores each mode's own parameters", async () => {
  const { fillOptions, switchBuildingMode } = await import('../../src/editor/fill/options.js');
  let settings = fillOptions({ buildingMode: 'block', roadClearance: 2, style: 'north-america' });
  settings = switchBuildingMode(settings, 'line');
  assert.equal(settings.houseArea, 150);
  assert.equal(settings.roadClearance, 8);
  settings.houseArea = 180;
  settings.houseGap = 7;
  settings.roadClearance = 9;
  settings = switchBuildingMode(settings, 'single');
  assert.equal(settings.roadClearance, 1);
  settings.singleBuildingGap = 5;
  settings = switchBuildingMode(settings, 'line');
  assert.equal(settings.houseArea, 180);
  assert.equal(settings.houseGap, 7);
  assert.equal(settings.roadClearance, 9);
  settings = switchBuildingMode(settings, 'single');
  assert.equal(settings.singleBuildingGap, 5);
  assert.equal(settings.roadClearance, 1);
});

test('road-edge correction uses only the missing setback, not twice the guide distance', () => {
  const r = generateBuildingsAlongLine(
    pack,
    [
      { x: 12, y: 6 },
      { x: 190, y: 6 },
    ],
    {
      available: [polygon([box(0, -10, 220, 80)])],
      roads: [
        {
          points: [
            { x: 0, y: 0 },
            { x: 220, y: 0 },
          ],
          role: 'road',
          widthM: 10,
        },
      ],
      averageArea: 100,
      houseGap: 4,
      roadClearance: 2,
      random: createSeededRandom('setback'),
    },
  );
  assert.ok(r.buildings.length > 5);
  for (const b of r.buildings)
    assert.ok(Math.abs(Math.min(...b.map((p) => p.y)) - 7) < 0.02, 'front edge must be 2 m beyond the 5 m road radius');
});
test('gap adaptation removes a narrow dead-end tail instead of producing a long spiky building', () => {
  const r = generateSingleBuilding(pack, {
    point: { x: 10, y: 40 },
    available: [
      polygon([
        ring([
          [0, 0],
          [3, 0],
          [3, 28],
          [20, 28],
          [20, 68],
          [0, 68],
        ]),
      ]),
    ],
    random: createSeededRandom('tail'),
  });
  assert.ok(r);
  assert.ok(Math.min(...r.ring.map((p) => p.y)) > 20, 'a 3 m tail should not stretch a full-width building');
});

test('single gap placement is a rigid similarity transform of a real template, never the gap polygon', () => {
  const r = generateSingleBuilding(pack, {
    point: { x: 10, y: 43 },
    available: [polygon([tapered])],
    random: createSeededRandom('source-only'),
  });
  assert.ok(r);
  const source = pack.templates[r.source.template].buildings[r.source.building].ring_dm.map(([x, y]) => ({
    x: x / 10,
    y: y / 10,
  }));
  assert.equal(r.ring.length, source.length, 'must preserve all source corners and no synthetic corners');
  const c = polygonCentroid(source),
    out = polygonCentroid(r.ring),
    cos = Math.cos(r.angle) * r.scale,
    sin = Math.sin(r.angle) * r.scale;
  for (let i = 0; i < source.length; i++) {
    const x = source[i].x - c.x,
      y = source[i].y - c.y;
    assert.ok(
      Math.hypot(r.ring[i].x - out.x - x * cos + y * sin, r.ring[i].y - out.y - x * sin - y * cos) < 1e-5,
      'source footprint was clipped or deformed',
    );
  }
});
test('different seeds choose among several suitably shaped templates instead of always selecting the closest', () => {
  const choices = new Set();
  for (let i = 0; i < 16; i++) {
    const r = generateSingleBuilding(pack, {
      point: { x: 10, y: 43 },
      available: [polygon([tapered])],
      random: createSeededRandom('variety-' + i),
    });
    assert.ok(r);
    choices.add(r.source.template);
  }
  assert.ok(choices.size >= 2, `only ${choices.size} template selected`);
});

test('a slightly slanted street keeps its row despite integer clipping precision at the setback boundary', () => {
  const angle = 0.0031,
    c = Math.cos(angle),
    s = Math.sin(angle),
    map = (p) => ({ x: 20 + p.x * c - p.y * s, y: 20 + p.x * s + p.y * c });
  const roads = [{ points: [map({ x: 0, y: 0 }), map({ x: 220, y: 0 })], widthM: 10, role: 'road' }],
    line = [map({ x: 10, y: 6 }), map({ x: 210, y: 6 })];
  const r = generateBuildingsAlongLine(pack, line, {
    available: [polygon([box(0, 0, 280, 100)])],
    roads,
    averageArea: 100,
    houseGap: 4,
    random: createSeededRandom('slanted'),
  });
  assert.ok(r.buildings.length >= 8, `only ${r.buildings.length} buildings`);
});

test('physical cul-de-sac edges participate before narrow-tail removal, without treating the street as a whole-block divider', async () => {
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const road = (id, r) => ({
    id,
    category: 'street',
    role: 'road',
    geometry: 'line',
    rings: [r],
    widthM: 10,
    kinds: r.slice(1).map(() => 'ground'),
  });
  const snapshot = {
    extent: { width: 360, height: 260 },
    features: [
      road('frame', box(20, 20, 300, 200)),
      road('blind', [
        { x: 20, y: 95 },
        { x: 255, y: 95 },
      ]),
      { id: 'existing', role: 'building', category: 'building', geometry: 'polygon', rings: [box(35, 35, 220, 50)] },
    ],
  };
  const result = parcelAt(
    parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 8, buildingGap: 0, buildingClearance: 2 }, 'building'),
    { x: 285, y: 150 },
  );
  assert.ok(result);
  assert.ok(
    !result.parts.some((p) => contains(p, { x: 130, y: 88.5 })),
    '3 m passage above the blind street survived as a tail',
  );
  assert.ok(
    result.parts.some((p) => contains(p, { x: 150, y: 150 })),
    'the wide area below the blind street was wrongly fragmented',
  );
});

test('commercial area fallback does not use tiny outbuildings to pad a sparse scatter', () => {
  const pack = {
    styleFamily: 'global-commercial',
    templates: Array.from({ length: 12 }, (_, i) => ({
      ring_dm: box(-2, -2, 28, 14).map((p) => [p.x * 10, p.y * 10]),
      buildings: [
        { tags: { building: 'retail' }, ring_dm: box(0, 0, 10 + (i % 3), 12).map((p) => [p.x * 10, p.y * 10]) },
        { tags: { building: 'yes' }, ring_dm: box(20, 0, 3, 4).map((p) => [p.x * 10, p.y * 10]) },
      ],
    })),
  };
  const result = generateBuildingsInArea(pack, {
    available: [polygon([box(0, 0, 100, 100)])],
    point: { x: 50, y: 50 },
    random: createSeededRandom('commercial'),
  });
  assert.ok(result.buildings.length > 15);
  assert.ok(
    result.buildings.every((r) => area([polygon([r])]) >= 40),
    'tiny detached ancillary buildings were used as gap fillers',
  );
  const coverage = result.buildings.reduce((s, r) => s + polygonArea(r), 0) / 10000;
  assert.ok(coverage >= 0.3, `coverage ${coverage}`);
});

test('a valid identified block never becomes a hard-coded 100 by 50 metre fallback rectangle', async () => {
  const { previewGenerationTarget } = await import('../../src/editor/fill/generation-target.js');
  const rings = [box(0, 0, 200, 100)],
    geometry = [polygon(rings)],
    target = { rings, parts: [rings], geometry, area: 20000, roads: [] };
  const index = {
    options: { maxBlockArea: 10000, edgeLength: 100, edgeDepth: 50, minWidth: 8, minArea: 40, simplify: 0.7 },
    network: { features: [], nodes: {} },
    groups: [],
    wet: [],
  };
  index.roadSegments = (await import('../../src/building/src/prepared-ring.mjs')).prepareSegments([]);
  index.maxRoadRadius = 0;
  const result = previewGenerationTarget(index, target, { x: 100, y: 50 }, 'no-frontage');
  assert.ok(result);
  assert.equal(result.target.area, 20000);
});
test('a normal block with legal full-source placements never invokes the layout fallback', async () => {
  const { generationTarget } = await import('../../src/editor/fill/generation-target.js');
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const ring = box(0, 0, 60, 60),
    template = {
      ring_dm: ring.map((p) => [p.x * 10, p.y * 10]),
      buildings: [box(4, 4, 20, 20), box(29, 4, 20, 20), box(4, 29, 20, 20), box(29, 29, 20, 20)].map((r) => ({
        ring_dm: r.map((p) => [p.x * 10, p.y * 10]),
        tags: { building: 'retail' },
      })),
    };
  const pack = { styleFamily: 'global-commercial', templates: [template] };
  const snapshot = {
    extent: { width: 100, height: 100 },
    features: [
      {
        id: 'ring',
        category: 'tertiary',
        role: 'road',
        geometry: 'line',
        rings: [box(20, 20, 60, 60)],
        widthM: 4,
        kinds: ['ground', 'ground', 'ground', 'ground'],
      },
    ],
  };
  const index = parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 0 }, 'building'),
    point = { x: 50, y: 50 },
    target = parcelAt(index, point),
    plan = generationTarget(index, target, point, pack, 'main-first');
  assert.ok(
    plan.choices && plan.choices.some((p) => p.choices.legal.length || p.choices.composites.length),
    'an available primary match was bypassed by the fallback',
  );
  assert.equal(plan.layout, undefined);
});

test('land filling emits a compact straight polygon instead of rounded offset corner samples', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const outline = ring([
      [20, 20],
      [240, 20],
      [160, 170],
    ]),
    snapshot = {
      extent: { width: 300, height: 220 },
      features: [
        {
          id: 'triangle',
          category: 'tertiary',
          role: 'road',
          geometry: 'line',
          rings: [outline],
          widthM: 8,
          kinds: ['ground', 'ground', 'ground'],
        },
      ],
    };
  const result = await executeFill({
    snapshot,
    revision: 'land-polygon',
    mode: 'land',
    options: { ignoreLowRoads: false, randomness: 0, setback: 1, simplify: 0.7, minWidth: 8 },
    point: { x: 150, y: 70 },
    seed: 'straight-land',
  });
  assert.ok(result);
  assert.ok(result.rings[0].length <= 6, `${result.rings[0].length} nodes for a triangular parcel`);
});

test('a long thin appendage is separated relative to its room, at several scales, without fragmenting normal L-shaped space', async () => {
  const { localRegions } = await import('../../src/editor/fill/local-regions.js');
  for (const scale of [0.5, 1, 2]) {
    const shape = ring([
      [0, 0],
      [100, 0],
      [100, 36],
      [160, 36],
      [160, 44],
      [100, 44],
      [100, 80],
      [0, 80],
    ]).map((p) => ({ x: p.x * scale, y: p.y * scale }));
    const regions = localRegions([polygon([shape])], { minWidth: 0, minArea: 10 * scale * scale }),
      main = regions.find((r) => contains(r, { x: 50 * scale, y: 40 * scale }));
    assert.ok(main);
    assert.ok(!contains(main, { x: 130 * scale, y: 40 * scale }), 'long tail remained attached');
    assert.ok(area([polygon(main)]) >= 7900 * scale * scale);
  }
  const normal = ring([
    [0, 0],
    [60, 0],
    [60, 20],
    [20, 20],
    [20, 60],
    [0, 60],
  ]);
  assert.equal(localRegions([polygon([normal])], { minArea: 10 }).length, 1);
});

test('regional indexing expands to the real complete block, includes distant internal dividers, and agrees across tile seams', async () => {
  const { regionalIndex } = await import('../../src/editor/fill/regional-index.js');
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const road = (id, r) => ({
    id,
    category: 'tertiary',
    geometry: 'line',
    role: 'road',
    rings: [r],
    widthM: 8,
    kinds: r.slice(1).map(() => 'ground'),
  });
  const snapshot = {
    extent: { width: 6000, height: 5000 },
    features: [
      road('outer', box(450, 400, 1400, 1300)),
      road('far-divider', [
        { x: 1500, y: 400 },
        { x: 1500, y: 1700 },
      ]),
      ...Array.from({ length: 120 }, (_, i) =>
        road('unrelated-' + i, [
          { x: 4000 + i, y: 3500 },
          { x: 4000 + i, y: 3600 },
        ]),
      ),
    ],
  };
  const settings = { ignoreLowRoads: false, minWidth: 0 },
    global = parcelIndex(snapshot, settings, 'building'),
    expected = parcelAt(global, { x: 500, y: 600 }),
    cache = new Map();
  for (const x of [500, 511, 513]) {
    const local = regionalIndex(snapshot, settings, 'building', { x, y: 600 }, { cache }),
      actual = parcelAt(local, { x, y: 600 });
    assert.ok(actual);
    assert.ok(
      area(clip.xor(expected.geometry, actual.geometry)) < 0.01,
      'local index cropped or missed part of the true block',
    );
    assert.ok(local.snapshot.features.length < 10, 'unrelated distant geometry entered the local index');
  }
});

test('small-ring fast containment agrees with the full boundary/ray reference at edges and translated coordinates', async () => {
  const { prepareRing, pointInPreparedRing } = await import('../../src/building/src/prepared-ring.mjs');
  const reference = (q, r, t = 1e-7) => {
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1],
        b = r[i],
        dx = b.x - a.x,
        dy = b.y - a.y,
        len = dx * dx + dy * dy,
        u = len ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len)) : 0;
      if (Math.hypot(q.x - a.x - u * dx, q.y - a.y - u * dy) <= t) return true;
    }
    let inside = false;
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1],
        b = r[i];
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  const random = createSeededRandom('exact-containment');
  for (const r of [
    box(10000, 12000, 24, 36),
    ring([
      [0, 0],
      [30, 0],
      [30, 10],
      [12, 10],
      [12, 40],
      [0, 40],
    ]),
  ]) {
    const prepared = prepareRing(r),
      queries = [
        ...r,
        ...r.flatMap((p) => [-2e-7, 0, 2e-7].map((d) => ({ x: p.x + d, y: p.y - d }))),
        ...Array.from({ length: 1500 }, () => ({ x: r[0].x - 10 + random() * 60, y: r[0].y - 10 + random() * 60 })),
      ];
    for (const q of queries) assert.equal(pointInPreparedRing(q, prepared), reference(q, r));
  }
});
test('matching geometry caches never survive a later edit to the same boundary object', async () => {
  const { ringInside, placeTemplate } = await import('../../src/building/src/ofmp-generator.mjs');
  const boundary = box(0, 0, 100, 100),
    inside = box(80, 20, 10, 10);
  assert.equal(ringInside(boundary, inside), true);
  placeTemplate(pack, boundary, { allowSplit: false, candidatesOnly: true });
  boundary[1].x = 50;
  boundary[2].x = 50;
  assert.equal(ringInside(boundary, inside), false);
});

test('changing clearance invalidates cached fallback layouts as well as individual placement', async () => {
  const { generationTarget } = await import('../../src/editor/fill/generation-target.js');
  const { parcelIndex } = await import('../../src/editor/fill/parcels.js');
  const pack = {
    styleFamily: 'global-commercial',
    templates: [
      {
        ring_dm: box(0, 0, 100, 100).map((p) => [p.x * 10, p.y * 10]),
        buildings: [
          [4, 4],
          [70, 4],
          [4, 70],
          [70, 70],
          [37, 37],
        ].map(([x, y]) => ({
          tags: { building: 'retail' },
          ring_dm: box(x, y, 26, 26).map((p) => [p.x * 10, p.y * 10]),
        })),
      },
    ],
  };
  const snapshot = {
    extent: { width: 140, height: 140 },
    features: [
      {
        id: 'frame',
        category: 'tertiary',
        role: 'road',
        geometry: 'line',
        widthM: 4,
        rings: [box(20, 20, 100, 100)],
        kinds: ['ground', 'ground', 'ground', 'ground'],
      },
    ],
  };
  const index = parcelIndex(snapshot, { ignoreLowRoads: false, roadClearance: 0 }, 'building'),
    r = ring([
      [24, 24],
      [116, 24],
      [116, 90],
      [90, 90],
      [90, 116],
      [24, 116],
    ]),
    geometry = [polygon([r])],
    target = { rings: [r], parts: [[r]], geometry, cacheIdentity: geometry, area: area(geometry), roads: index.roads },
    point = { x: 65, y: 65 };
  const first = generationTarget(index, target, point, pack, 'clearance');
  assert.ok(first.layoutChoices?.length, 'fixture needs a genuine retained-source fallback');
  index.options = { ...index.options, roadClearance: 100 };
  const next = generationTarget(index, target, point, pack, 'clearance');
  assert.ok(!next.layoutChoices?.length, 'old-clearance layout remained cached');
});

test('physical road subtraction drops detached unbuildable ribbons while preserving genuine buildable parts', async () => {
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const road = (id, r) => ({
    id,
    role: 'road',
    category: 'tertiary',
    geometry: 'line',
    rings: [r],
    widthM: 10,
    kinds: r.slice(1).map(() => 'ground'),
  });
  const snapshot = {
      extent: { width: 260, height: 260 },
      features: [
        road('outer', box(20, 20, 200, 200)),
        road('almost-through', [
          { x: 31.5, y: 20 },
          { x: 31.5, y: 218 },
        ]),
      ],
    },
    index = parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 0 }, 'building'),
    result = parcelAt(index, { x: 140, y: 140 });
  assert.ok(result);
  assert.ok(
    result.parts.every((p) => offset([polygon(p)], -1).length),
    'a detached sub-2m ribbon was included as part of the buildable block',
  );
  assert.equal(parcelAt(index, { x: 26, y: 140 }), null, 'clicking an unusable ribbon jumped to the main block');
});

test('physical closure by an eligible blind road separates real rooms, while explicitly ignored minor roads keep their logical grouping', async () => {
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const road = (id, r, category = 'tertiary') => ({
    id,
    role: 'road',
    category,
    geometry: 'line',
    rings: [r],
    widthM: 10,
    kinds: r.slice(1).map(() => 'ground'),
  });
  for (const [category, ignoreLowRoads, grouped] of [
    ['tertiary', false, false],
    ['tertiary', true, false],
    ['street', false, false],
    ['street', true, true],
  ]) {
    const snapshot = {
      extent: { width: 260, height: 260 },
      features: [
        road('outer', box(20, 20, 200, 200)),
        road(
          'almost-through',
          [
            { x: 110, y: 20 },
            { x: 110, y: 218 },
          ],
          category,
        ),
      ],
    };
    const result = parcelAt(parcelIndex(snapshot, { ignoreLowRoads, minWidth: 0 }, 'building'), { x: 70, y: 140 });
    assert.ok(result);
    assert.equal(
      result.parts.some((p) => contains(p, { x: 180, y: 140 })),
      grouped,
      category + ' / ignore=' + ignoreLowRoads,
    );
    assert.ok(!result.parts.some((p) => contains(p, { x: 110, y: 140 })), 'actual road surface was included');
  }
});

test('land selection recognises a blind centreline whose physical road surface closes against another boundary', async () => {
  const { parcelIndex, parcelAt } = await import('../../src/editor/fill/parcels.js');
  const road = (id, r) => ({
    id,
    role: 'road',
    category: 'tertiary',
    geometry: 'line',
    rings: [r],
    widthM: 10,
    kinds: r.slice(1).map(() => 'ground'),
  });
  const snapshot = {
    extent: { width: 260, height: 260 },
    features: [
      road('outer', box(20, 20, 200, 200)),
      road('physically-closed', [
        { x: 110, y: 20 },
        { x: 110, y: 218 },
      ]),
    ],
  };
  const result = parcelAt(parcelIndex(snapshot, { ignoreLowRoads: false, minWidth: 0, randomness: 0 }, 'land'), {
    x: 70,
    y: 140,
  });
  assert.ok(result);
  assert.equal(
    contains(result.rings, { x: 180, y: 140 }),
    false,
    'land selection crossed a physically closed road because its centreline was pruned',
  );
});

test('land corners are sharp intersections, preserve oblique angles, and do not depend on boundary sampling density', async () => {
  const { executeFill } = await import('../../src/editor/fill/worker.js');
  const base = ring([
      [30, 30],
      [250, 30],
      [160, 170],
    ]),
    results = [];
  for (const divisions of [1, 10, 100]) {
    const outline = [];
    for (let i = 1; i < base.length; i++)
      for (let j = 0; j < divisions; j++)
        outline.push({
          x: base[i - 1].x + ((base[i].x - base[i - 1].x) * j) / divisions,
          y: base[i - 1].y + ((base[i].y - base[i - 1].y) * j) / divisions,
        });
    outline.push({ ...outline[0] });
    const snapshot = {
      extent: { width: 300, height: 220 },
      features: [
        {
          id: 'triangle',
          category: 'tertiary',
          role: 'road',
          geometry: 'line',
          rings: [outline],
          widthM: 8,
          kinds: outline.slice(1).map(() => 'ground'),
        },
      ],
    };
    const result = await executeFill({
      snapshot,
      revision: 'sharp-land-' + divisions,
      mode: 'land',
      options: { ignoreLowRoads: false, randomness: 0, setback: 1, simplify: 0.7, minWidth: 8 },
      point: { x: 150, y: 70 },
    });
    assert.ok(result);
    assert.equal(result.rings[0].length, 4, 'a triangular land parcel acquired a bevel');
    results.push(result.rings);
  }
  for (const r of results.slice(1))
    assert.ok(
      area(clip.xor([polygon(results[0])], [polygon(r)])) < 0.1,
      'node sampling density changed the geometric result',
    );
  const edges = results[0][0].slice(1).map((p, i) => Math.atan2(p.y - results[0][0][i].y, p.x - results[0][0][i].x));
  assert.ok(
    edges.some((a) => Math.abs(Math.sin(a * 2)) > 0.1),
    'oblique corners were forced to right angles',
  );
});

test('land support intersections preserve concave exclusions and holes without changing building geometry', async () => {
  const { simplifyLandRings } = await import('../../src/editor/fill/land-simplification.js');
  const rings = [
    ring([
      [0, 0],
      [100, 0],
      [100, 40],
      [60, 40],
      [60, 100],
      [0, 100],
    ]),
    ring([
      [15, 20],
      [15, 65],
      [35, 65],
      [35, 20],
    ]),
  ];
  const available = [polygon(rings)],
    saved = JSON.stringify(rings);
  for (const shift of [0, 1, 3]) {
    const dense = rings.map((r) => {
      const raw = r.slice(0, -1),
        out = [];
      for (let i = 0; i < raw.length; i++) {
        const a = raw[(i + shift) % raw.length],
          b = raw[(i + shift + 1) % raw.length];
        for (let j = 0; j < 31; j++) out.push({ x: a.x + ((b.x - a.x) * j) / 31, y: a.y + ((b.y - a.y) * j) / 31 });
      }
      out.push({ ...out[0] });
      return out;
    });
    const result = simplifyLandRings(dense, 0.7, available);
    assert.equal(result[0].length, 7, 'extra corner on a straight support line');
    assert.equal(result[1].length, 5, 'rectangular hole gained a bevel');
    assert.ok(
      area(clip.difference([polygon(result)], available)) < 0.005,
      'land crossed an obstacle or block boundary',
    );
    assert.ok(area(clip.xor([polygon(result)], available)) < 1, 'concave land room was fragmented');
  }
  assert.equal(JSON.stringify(rings), saved, 'input/building boundary was mutated');
});

test('land beside buildings forms a simple envelope rather than tracing each recess in their silhouettes', async () => {
  const { simplifyLandRings } = await import('../../src/editor/fill/land-simplification.js');
  const outline = ring([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 70],
      [15, 70],
      [15, 50],
      [0, 50],
      [0, 30],
      [10, 30],
      [10, 10],
      [0, 10],
    ]),
    available = [polygon([outline])],
    buildings = [polygon([box(-20, 10, 30, 20)]), polygon([box(-20, 50, 35, 20)])];
  const result = simplifyLandRings([outline], 0.7, available, { buildings, minWidth: 8 });
  assert.ok(result[0].length <= 5, 'land still traces building steps instead of using a simple straight envelope');
  assert.ok(area([polygon(result)]) > 8000, 'the open room was reduced to a fragment');
  assert.ok(area(clip.difference([polygon(result)], available)) < 0.005);
});

test('the reported Nanfeng land selection cannot overlap an eligible ground-road surface', async () => {
  const fs = await import('node:fs/promises'),
    { executeFill } = await import('../../src/editor/fill/worker.js'),
    { majorRoads } = await import('../../src/editor/fill/options.js');
  const fixture = JSON.parse(
      await fs.readFile(new URL('../fixtures/fill/nanfeng-land-constraints.json', import.meta.url)),
    ),
    { snapshot, point } = fixture;
  const result = await executeFill({
    snapshot,
    revision: 'reported-nanfeng',
    mode: 'land',
    point,
    options: { ignoreLowRoads: true, excludeLand: false, randomness: 0 },
  });
  assert.ok(result);
  const shape = [polygon(result.rings)];
  let overlap = 0;
  for (const f of snapshot.features.filter((f) => f.role === 'road' && majorRoads.has(f.category)))
    for (let i = 1; i < f.rings[0].length; i++)
      if (f.kinds[i - 1] !== 'tunnel')
        overlap += area(clip.intersection(shape, lineBuffer([f.rings[0][i - 1], f.rings[0][i]], f.widthM / 2)));
  assert.ok(overlap < 0.01, 'land overlaps eligible road surfaces by ' + overlap + ' m²');
});

test('simplifying land beside buildings preserves both broad arms of a genuine L-shaped room', async () => {
  const { simplifyLandRings } = await import('../../src/editor/fill/land-simplification.js');
  const shape = [
      ring([
        [0, 0],
        [100, 0],
        [100, 40],
        [40, 40],
        [40, 100],
        [0, 100],
      ]),
    ],
    available = [polygon(shape)],
    result = simplifyLandRings(shape, 0.7, available, {
      buildings: [polygon([box(40, 40, 60, 60)])],
      minWidth: 8,
      point: { x: 20, y: 80 },
    });
  assert.ok(contains(result, { x: 20, y: 80 }) && contains(result, { x: 80, y: 20 }), 'one broad arm was chopped off');
  assert.ok(area([polygon(result)]) > 6200, 'geometric fitting reduced a normal room to a fragment');
  assert.ok(result[0].length <= 7);
});

test('sharp land fitting removes tiny backwards corner hooks using the intersection of the long edges', async () => {
  const { simplifyLandRings } = await import('../../src/editor/fill/land-simplification.js');
  const outline = ring([
      [6.708, 52.844],
      [5.699, 54.124],
      [9.549, 45.233],
      [54.436, 45.6],
      [50.129, 63.54],
    ]),
    available = [polygon([outline])],
    result = simplifyLandRings([outline], 0.7, available, { point: { x: 30, y: 52 } });
  assert.equal(result[0].length, 5, 'tiny backwards corner hook remained in a simple land polygon');
  assert.ok(area([polygon(result)]) > polygonArea(outline) * 0.98);
  assert.ok(area(clip.difference([polygon(result)], available)) < 0.005);
});
