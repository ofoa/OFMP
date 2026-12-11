import { sourceBuildings, isPrimaryBuilding } from '../../src/building/src/source-buildings.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSingleBuilding,
  generateBuildingsAlongLine,
  createSeededRandom,
} from '../../src/building/src/index.mjs';
import { polygon, clip, area, offset, close, lineBuffer } from '../../src/editor/fill/geometry.js';
import { polygonArea, selfIntersects } from '../../src/building/src/geometry.mjs';
const box = (x, y, w, h) =>
  close([
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
const source = [
    box(0, 0, 8, 10),
    box(0, 0, 14, 8),
    box(0, 0, 6, 6),
    box(0, 0, 20, 12),
    close([
      { x: 0, y: 0 },
      { x: 12, y: 0 },
      { x: 12, y: 6 },
      { x: 6, y: 6 },
      { x: 6, y: 12 },
      { x: 0, y: 12 },
    ]),
  ],
  pack = {
    templates: source.map((r) => ({
      ring_dm: box(-5, -5, 35, 30).map((p) => [p.x * 10, p.y * 10]),
      buildings: [{ tags: { building: 'house' }, ring_dm: r.map((p) => [p.x * 10, p.y * 10]) }],
    })),
  };
test('line placement translates a complete footprint before shrinking it, and fits smaller source geometry when necessary', () => {
  const ring = source.at(-1), single = { templates: [pack.templates.at(-1)] };
  const line = [{ x: 20, y: 35 }, { x: 75, y: 35 }];
  const cases = [
    { available: box(20, 41, 55, 17), expectedScale: 1 },
    { available: box(20, 33, 55, 7), expectedScale: null },
  ];
  for (const { available, expectedScale } of cases) {
    const result = generateBuildingsAlongLine(single, line, {
      averageArea: polygonArea(ring), available: [polygon([available])],
      random: createSeededRandom('real-footprint'), houseGap: 2, sizeRandomness: 0,
    });
    assert.ok(result.buildings.length > 0);
    if (expectedScale !== null) assert.equal(result.placements[0].scale, expectedScale);
    for (const [i, house] of result.buildings.entries()) {
      const factor = result.placements[i].scale;
      if (expectedScale === null) assert.ok(factor < 1);
      assert.equal(house.length, sourceBuildings(single)[0].ring.length);
      assert.equal(result.source[i].template, 0);
      assert.equal(result.source[i].building, 0);
      assert.ok(Math.abs(polygonArea(house) - polygonArea(ring) * factor ** 2) < 1e-6);
      assert.ok(area(clip.difference([polygon([house])], [polygon([available])])) < 0.003);
    }
  }
});
test('single building matches a narrow rotated gap before the direction of a nearby road', () => {
  const angle = 0.43,
    c = Math.cos(angle),
    s = Math.sin(angle),
    map = (p) => ({ x: 100 + p.x * c - p.y * s, y: 100 + p.x * s + p.y * c }),
    available = [polygon([box(-25, -5, 50, 10).map(map)])],
    point = { x: 100, y: 100 },
    result = generateSingleBuilding(pack, { point, available, random: createSeededRandom('narrow'), averageArea: 100 });
  assert.ok(result);
  assert.ok(area(clip.difference([polygon([result.ring])], available)) < 0.01);
  assert.equal(selfIntersects(result.ring), false);
});

test('single building without gap fitting follows the same road for every seed', () => {
  for (let i = 0; i < 8; i++) {
    const result = generateSingleBuilding({templates: [pack.templates[1]]}, {
      point: { x: 100, y: 100 },
      available: [polygon([box(0, 0, 200, 200)])],
      roads: [{ points: [{ x: 0, y: 90 }, { x: 200, y: 90 }], widthM: 4, role: 'road' }],
      random: createSeededRandom('road-heading-' + i),
      fitGap: false,
    });
    assert.ok(result);
    assert.ok(Math.abs(Math.sin(result.angle + result.shape.axis)) < 1e-8);
  }
});
test('single buildings clear roads, railways, water and existing buildings', () => {
  const obstacles = [polygon([box(112, 90, 30, 30)]), polygon([box(60, 55, 30, 30)])],
    roads = [
      {
        points: [
          { x: 0, y: 80 },
          { x: 200, y: 80 },
        ],
        widthM: 8,
        role: 'road',
      },
      {
        points: [
          { x: 80, y: 0 },
          { x: 80, y: 200 },
        ],
        widthM: 4,
        role: 'rail',
      },
    ],
    available = [polygon([box(0, 0, 200, 200)])];
  for (let i = 0; i < 12; i++) {
    const result = generateSingleBuilding(pack, {
      point: { x: 100, y: 100 },
      available,
      obstacles,
      roads,
      random: createSeededRandom('obstacles-' + i),
    });
    assert.ok(result);
    assert.ok(area(clip.intersection([polygon([result.ring])], obstacles)) < 0.01);
    for (const r of roads)
      assert.ok(area(clip.intersection([polygon([result.ring])], lineBuffer(r.points, r.widthM / 2))) < 0.01);
  }
});
test('a genuinely tiny crack is rejected without placing a house elsewhere', () => {
  assert.equal(
    generateSingleBuilding(pack, {
      point: { x: 100, y: 100 },
      available: [polygon([box(99.5, 80, 1, 40)])],
      random: createSeededRandom('too-tight'),
    }),
    null,
  );
});
for (const line of [
  [
    { x: 30, y: 60 },
    { x: 260, y: 60 },
  ],
  [
    { x: 30, y: 60 },
    { x: 120, y: 60 },
    { x: 180, y: 100 },
    { x: 260, y: 100 },
  ],
])
  test('along-line placement keeps real edge gaps and faces perpendicular to each local tangent ' + line.length, () => {
    const available = [polygon([box(0, 0, 300, 180)])],
      roads = [
        {
          points: [
            { x: 0, y: 15 },
            { x: 300, y: 15 },
          ],
          role: 'road',
          widthM: 8,
        },
      ],
      gap = 4,
      result = generateBuildingsAlongLine(pack, line, {
        available,
        roads,
        houseGap: gap,
        averageArea: 85,
        sizeRandomness: 0.2,
        random: createSeededRandom('along-gap'),
      });
    assert.ok(result.buildings.length >= 6);
    for (let i = 0; i < result.buildings.length; i++) {
      assert.equal(selfIntersects(result.buildings[i]), false);
      for (let j = 0; j < i; j++)
        assert.ok(
          area(
            clip.intersection([polygon([result.buildings[i]])], offset([polygon([result.buildings[j]])], gap - 0.01)),
          ) < 0.01,
          'houses are too close',
        );
      const placement = result.placements[i],
        segment = line.length === 2 || placement.s < 90 ? 0 : placement.s < Math.hypot(60, 40) + 90 ? 1 : 2,
        angle = Math.atan2(line[segment + 1].y - line[segment].y, line[segment + 1].x - line[segment].x);
      assert.ok(
        Math.abs(Math.cos(placement.angle + placement.frontAngle - angle)) < 1e-6,
        'frontage not perpendicular',
      );
    }
  });
test('changing average house area changes source sizes rather than point spacing alone', () => {
  const line = [
      { x: 20, y: 90 },
      { x: 480, y: 90 },
    ],
    available = [polygon([box(0, 0, 500, 180)])],
    mean = (r) => r.buildings.reduce((sum, b) => sum + polygonArea(b), 0) / r.buildings.length;
  const small = generateBuildingsAlongLine(pack, line, {
      available,
      averageArea: 38,
      random: createSeededRandom('size'),
      sizeRandomness: 0,
    }),
    large = generateBuildingsAlongLine(pack, line, {
      available,
      averageArea: 230,
      random: createSeededRandom('size'),
      sizeRandomness: 0,
    });
  assert.ok(mean(large) > mean(small) * 1.6);
});

test('source frontage follows a nearer internal street, not the far outer block edge', () => {
  const custom = {
      templates: [
        {
          ring_dm: box(0, 0, 100, 100).map((p) => [p.x * 10, p.y * 10]),
          internal_roads: [
            {
              points_dm: [
                [200, 500],
                [700, 500],
              ],
            },
          ],
          buildings: [{ tags: { building: 'house' }, ring_dm: box(30, 35, 10, 10).map((p) => [p.x * 10, p.y * 10]) }],
        },
      ],
    },
    house = sourceBuildings(custom)[0];
  assert.ok(Math.abs(house.frontAngle - Math.PI / 2) < 1e-8);
});
test('the residential-source rule rejects tiny circles without rejecting real round buildings', () => {
  const circle = (r) =>
      close(
        Array.from({ length: 24 }, (_, i) => ({
          x: r * Math.cos((i * Math.PI) / 12),
          y: r * Math.sin((i * Math.PI) / 12),
        })),
      ),
    building = (r) => ({ tags: { building: 'yes' }, ring_dm: circle(r).map((p) => [p.x * 10, p.y * 10]) });
  assert.equal(isPrimaryBuilding(building(1.3)), false);
  assert.equal(isPrimaryBuilding(building(10)), true);
});
test('high house similarity reduces variation of normalized source shapes', () => {
  const shapes = [box(0, 0, 10, 10), box(0, 0, 25, 4), box(0, 0, 5, 20)],
    mixed = {
      templates: shapes.map((r) => ({
        ring_dm: box(-5, -5, 40, 35).map((p) => [p.x * 10, p.y * 10]),
        buildings: [{ tags: { building: 'house' }, ring_dm: r.map((p) => [p.x * 10, p.y * 10]) }],
      })),
    },
    line = [
      { x: 30, y: 120 },
      { x: 900, y: 120 },
    ],
    available = [polygon([box(0, 0, 950, 260)])],
    variance = (result) => {
      const ids = result.source.map((s) => s.template);
      return ids.slice(1).filter((id, i) => id !== ids[i]).length / ids.length;
    },
    lo = generateBuildingsAlongLine(mixed, line, {
      available,
      averageArea: 100,
      sizeRandomness: 0,
      similarity: 0,
      random: createSeededRandom('similarity'),
    }),
    hi = generateBuildingsAlongLine(mixed, line, {
      available,
      averageArea: 100,
      sizeRandomness: 0,
      similarity: 1,
      random: createSeededRandom('similarity'),
    });
  assert.ok(variance(hi) < variance(lo));
});

test('a small but usable room still gets one building when the click is away from its centre', () => {
  const only = {
      templates: [
        {
          ring_dm: box(0, 0, 40, 40).map((p) => [p.x * 10, p.y * 10]),
          buildings: [{ tags: { building: 'house' }, ring_dm: box(0, 0, 12, 12).map((p) => [p.x * 10, p.y * 10]) }],
        },
      ],
    },
    available = [polygon([box(0, 0, 4, 4)])],
    made = generateSingleBuilding(only, {
      available,
      point: { x: 0.1, y: 0.9 },
      random: createSeededRandom('off-centre-small'),
    });
  assert.ok(made, 'a usable small plot failed because sampled shifts missed its centre');
  assert.ok(area(clip.difference([polygon([made.ring])], available)) < 0.01);
});

test('single fallback adapts its minimum scale to large source buildings instead of imposing a fixed scale floor', () => {
  const only = {
      templates: [
        {
          ring_dm: box(0, 0, 50, 50).map((p) => [p.x * 10, p.y * 10]),
          buildings: [
            { tags: { building: 'industrial' }, ring_dm: box(5, 5, 20, 20).map((p) => [p.x * 10, p.y * 10]) },
          ],
        },
      ],
    },
    available = [polygon([box(0, 0, 4, 4)])],
    made = generateSingleBuilding(only, {
      available,
      point: { x: 2, y: 2 },
      random: createSeededRandom('large-source-small-room'),
    });
  assert.ok(made);
  assert.ok(area(clip.difference([polygon([made.ring])], available)) < 0.01);
  assert.ok(polygonArea(made.ring) >= 9 - 0.01);
});
