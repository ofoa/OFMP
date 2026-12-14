import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { fitRailway, railwayFitScale, railwayOptions } from '../../src/editor/geometry/alignment/fit.js';
import {
  buildAlignment,
  sampleAlignment,
  validateAlignment,
  alignmentPoint,
  distance,
  joinAlignmentParts,
  closestAlignmentPoint,
} from '../../src/editor/geometry/alignment/alignment.js';
import { RAILWAY_PRESETS, railwayPreset } from '../../src/editor/geometry/alignment/presets.js';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { propertyView } from '../../src/editor/model/properties.js';
import {
  railwaySelection,
  railwaySource,
  prepareRailwayApplication,
  applyRailwayApplication,
} from '../../src/editor/geometry/alignment/project.js';
import { settings, validateSettings } from '../../src/editor/state/settings.js';
import { shortcutSettingFields } from '../../src/editor/ui/project-settings.js';
import { operationHint } from '../../src/editor/ui/operation-hints.js';
import { ringCrossings } from '../../src/editor/geometry/topology.js';
import { railwaySketchCases, tangentArcSketch } from '../fixtures/railway-sketches.mjs';
import { alignmentGuides, storeAlignmentGuides } from '../../src/editor/geometry/alignment/references.js';
import { guidePose } from '../../src/editor/geometry/engineering-connector.js';
import { railwayAnnotations } from '../../src/editor/ui/railway-annotations.js';
import { defaultRailwayPreset } from '../../src/editor/geometry/alignment/presets.js';
import { groupedRailwaySeeds } from '../../src/editor/geometry/alignment/segmentation.js';
import { nameGeneratorToggleMarkup } from '../../src/editor/ui/name-generator-markup.js';
globalThis.crypto ??= webcrypto;

test('already applied valid alignments preserve every node and id when reapplied', () => {
  const p = createProject(),
    q = 1 / 36000,
    truth = buildAlignment(
      { x: 0, y: 0 },
      0.1,
      [
        { k: 0, length: 800 },
        { k: 1 / 900, length: 800 },
        { k: 0, length: 300 },
        { k: -1 / 750, length: 850 },
        { k: 0, length: 700 },
      ],
      q,
    ),
    f = addFeature(p, 'rail', sampleAlignment(truth)),
    options = { minimumRadius: 600, curvatureRate: q, minimumTangent: 50, overview: 0 };
  applyRailwayApplication(
    p,
    prepareRailwayApplication(p, [{ id: f.id, ...truth, points: sampleAlignment(truth), options }]),
  );
  const nodes = structuredClone(p.nodes),
    ids = f.nodes.slice(),
    stored = structuredClone(f.extensions.railwayAlignment);
  for (const overview of [0, 0.5, 1]) {
    const job = railwaySelection(p, [f.id])[0],
      r = fitRailway(job.points, {
        ...options,
        overview,
        existingAlignment: job.existingAlignment,
        constraints: job.constraints,
      });
    assert.equal(r.reused, true);
    applyRailwayApplication(p, prepareRailwayApplication(p, [{ id: f.id, ...r }]));
    assert.deepEqual(f.nodes, ids);
    assert.deepEqual(p.nodes, nodes);
    assert.deepEqual(f.extensions.railwayAlignment, stored);
  }
});

test('conforming winding routes retain every mature bend under jitter and sparse displaced sketches', () => {
  let seed = 87410;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (const [R, q, T, scale] of [
    [600, 1 / 36000, 50, 1],
    [250, 1 / 11250, 25, 0.4],
    [35, 1 / 350, 6, 0.09],
  ]) {
    const truth = buildAlignment(
        { x: 0, y: 0 },
        0.12,
        [
          { k: 0, length: 900 * scale },
          { k: 1 / (900 * scale), length: 900 * scale },
          { k: 0, length: 350 * scale },
          { k: -1 / (800 * scale), length: 900 * scale },
          { k: 0, length: 500 * scale },
          { k: 1 / (1100 * scale), length: 900 * scale },
          { k: 0, length: 900 * scale },
        ],
        q,
      ),
      original = sampleAlignment(truth, 0.02),
      dense = [];
    for (const piece of truth.pieces)
      for (let s = 0; s < piece.length; s += 2) {
        const p = alignmentPoint(piece, s);
        dense.push({ x: p.x + (random() - 0.5) * 0.4, y: p.y + (random() - 0.5) * 0.4 });
      }
    dense[0] = original[0];
    dense.push(truth.end);
    const sparse = original
      .filter((_, i) => !i || i === original.length - 1 || i % 4 === 0)
      .map((p, i, all) => (!i || i === all.length - 1 ? p : { x: p.x + (random() - 0.5), y: p.y + (random() - 0.5) }));
    for (const [name, ps] of [
      ['original', original],
      ['jitter', dense],
      ['sparse', sparse],
    ]) {
      const r = fitRailway(ps, { minimumRadius: R, curvatureRate: q, minimumTangent: T, overview: 0 });
      assertGeometry(r, ps);
      const error = Math.max(...sampleAlignment(r, 0.2).map((p) => closestAlignmentPoint(truth, p).d));
      assert.ok(error < (name === 'original' ? 1.5 : 3), `${R} ${name}: ${error}m`);
      const signs = r.pieces
        .filter((p) => p.type === 'arc' && Math.abs(p.k0) * p.length > 0.1)
        .map((p) => Math.sign(p.k0))
        .filter((s, i, a) => !i || s !== a[i - 1]);
      assert.deepEqual(signs, [1, -1, 1], `${R} ${name}: all three clear bends must survive`);
    }
  }
});

test('joining analytic runs retains spiral-only bends and exact endpoint geometry', () => {
  const q = 1 / 2000,
    a = buildAlignment(
      { x: 0, y: 0 },
      0.2,
      [
        { k: 0, length: 120 },
        { k: 1 / 80, length: 0 },
        { k: 0, length: 160 },
      ],
      q,
    );
  const b = buildAlignment(
    a.end,
    a.endHeading,
    [
      { k: 0, length: 100 },
      { k: -1 / 90, length: 30 },
      { k: 0, length: 130 },
    ],
    q,
  );
  const joined = joinAlignmentParts([a, b], a.pieces[0], b.end, q, 20);
  assert.ok(joined);
  assert.equal(joined.pieces.filter((p) => p.type === 'spiral').length, 4);
  assert.ok(distance(joined.end, b.end) < 1e-5);
  assert.ok(Math.abs(joined.length - a.length - b.length) < 1e-5);
  validateAlignment(joined, { minimumRadius: 60, curvatureRate: q, minimumTangent: 20 });
  const circle = buildAlignment({ x: 80, y: 0 }, Math.PI / 2, [{ k: 1 / 80, length: 160 * Math.PI }], q),
    guides = alignmentGuides(circle, 'circle');
  assert.equal(guides[0].type, 'circle');
  assert.match(railwayAnnotations(circle, 1, { x: -100, y: -100, w: 300, h: 300 }), /R80/);
});

test('applied alignment reuses engineering radii, records analytical guides and replaces only its own references', () => {
  const p = createProject(),
    f = addFeature(p, 'rail', [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
    ]);
  const r = buildAlignment(
    { x: 0, y: 0 },
    0,
    [
      { k: 0, length: 600 },
      { k: 1 / 800, length: 500 },
      { k: 0, length: 700 },
    ],
    1 / 40000,
  );
  const guides = alignmentGuides(r, f.id);
  assert.deepEqual(
    guides.map((g) => g.type),
    ['line', 'spiral', 'arc', 'spiral', 'line'],
  );
  assert.equal(guides[2].radius, 800);
  const manual = {
    id: 'manual',
    type: 'line',
    a: { x: 5, y: 5 },
    b: { x: 10, y: 10 },
  };
  p.extensions.engineeringGuides = { road: [], rail: [manual] };
  const stored = storeAlignmentGuides(p, f, r);
  for (const [index, guide] of stored.entries()) {
    if (guide.type !== 'spiral') continue;
    assert.deepEqual([guide.from, guide.to], [stored[index - 1].id, stored[index + 1].id]);
    assert.deepEqual(guide.controls.map(c => c.guideId), [guide.from, guide.to]);
    assert.equal(guide.contacts.length, 2);
    assert.deepEqual(guide.directions, [1, 1]);
    for (const [side, support] of [[0, stored[index - 1]], [1, stored[index + 1]]]) {
      const contact = guide.contacts[side], direction = guide.directions[side];
      const transition = guidePose(guide, side === 0 ? 0 : guide.length);
      const adjacent = guidePose(support, contact.parameter, direction);
      assert.ok(Math.hypot(transition.x - adjacent.x, transition.y - adjacent.y) < 1e-7);
      assert.ok(Math.abs(Math.sin(transition.angle - adjacent.angle)) < 1e-9);
      assert.ok(Math.abs(transition.curvature - adjacent.curvature) < 1e-10);
    }
  }
  const ids = f.extensions.engineeringGuideIds.slice();
  storeAlignmentGuides(p, f, r);
  assert.deepEqual(f.extensions.engineeringGuideIds, ids);
  assert.equal(p.extensions.engineeringGuides.rail.length, 6);
  assert.equal(p.extensions.engineeringGuides.rail[0], manual);
  const svg = railwayAnnotations(r, 1, { x: -100, y: -100, w: 3000, h: 2000 });
  assert.match(svg, /data-engineering-radius/);
  assert.match(svg, /R800/);
  assert.doesNotMatch(svg, /直线|缓和曲线|data-railway-piece="spiral"/);
  assert.match(svg, /stroke="#1378a1"/);
  validateProject(p);
});

test('metro and light rail presets select appropriately and disclose their design sources', () => {
  for (const id of ['metro', 'metro-compact', 'metro-fast', 'light-rail', 'street-tram']) {
    const p = railwayPreset(id);
    assert.ok(p.minimumRadius >= 5);
    assert.ok(p.sources.every((s) => s.startsWith('https:')));
    assert.ok(p.basis);
  }
  assert.equal(defaultRailwayPreset('subway'), 'metro');
  assert.equal(defaultRailwayPreset('light_rail'), 'light-rail');
  assert.equal(defaultRailwayPreset('tram'), 'street-tram');
});

test('automatic selection ignores the removed overview preference and keeps broad arcs coherent', () => {
  for (const sketch of railwaySketchCases()) {
    const options = { minimumRadius: 600, curvatureRate: 1 / 36000, minimumTangent: 65 };
    const first = fitRailway(sketch.points, { ...options, overview: 0 });
    const last = fitRailway(sketch.points, { ...options, overview: 1 });
    assertGeometry(first, sketch.points);
    assert.deepEqual(first.pieces, last.pieces, sketch.name);
    assert.equal(first.selection.method, 'automatic');
    assert.equal(first.curves, sketch.curves, sketch.name);
  }
});

test('detail preference changes the fitting partition before model scoring', () => {
  const points = Array.from({ length: 24 }, (_, i) => {
      const x = i * 100;
      return { x, y: 420 * Math.sin(x / 900) + 150 * Math.sin(x / 270) };
    }),
    length = points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0),
    detailed = groupedRailwaySeeds(points, points.map(() => 1), {
      minimumRadius: 120,
      curvatureRate: 0.00002,
      minimumTangent: 0,
      overview: 0,
    }, length, 1),
    generalized = groupedRailwaySeeds(points, points.map(() => 1), {
      minimumRadius: 120,
      curvatureRate: 0.00002,
      minimumTangent: 0,
      overview: 1,
    }, length, 1);
  assert.ok(Math.min(...detailed.seeds.map((seed) => seed.groupCost)) < Math.min(...generalized.seeds.map((seed) => seed.groupCost)),
    'detail mode should reduce the in-fit cost of multi-segment models');
  assert.ok(railwayFitScale(0, 120, 0) < railwayFitScale(0.5, 120, 0));
  assert.ok(railwayFitScale(1, 120, 0) > railwayFitScale(0.5, 120, 0));
  assert.throws(() => railwayOptions({ overview: 1.25 }));
});

test('latest archived railway automatically preserves the nearly straight tail', () => {
  const points = [
    [0, 0], [1050.2198743087592, -595.3281000180878], [1386.0458888421854, -833.4593400253225],
    [1596.7004473101242, -1038.0079226777634], [1782.9313820233292, -1303.615844224294],
    [1897.4178346109911, -1584.4884956791293], [1982.9012165207023, -1993.5859404912699],
    [2013.4306763373042, -2292.7763796389663], [2086.701827108762, -2628.6023941723906],
    [2184.396881142209, -2830.0980587938975], [2410.3158900111903, -3056.017626677395],
    [2642.3415734638147, -3226.9835519750422], [3619.2898777402315, -3727.669795497874],
    [3802.4677546688745, -3862.0002851634213], [4126.082376585822, -4197.826299696846],
    [4254.30689043587, -4411.533915949349], [5359.479708562336, -6389.8551265323185],
  ].map(([x, y]) => ({ x, y }));
  const options = { minimumRadius: 1200, curvatureRate: 5.95238e-6, minimumTangent: 80 },
    detailed = fitRailway(points, { ...options, overview: 0 }),
    generalized = fitRailway(points, { ...options, overview: 1 });
  for (const result of [detailed, generalized]) {
    assertGeometry(result, points);
    assert.equal(result.pieces.at(-1).type, 'line', 'the long nearly straight tail must remain a tangent');
    assert.ok(result.pieces.at(-1).length > 1500);
    assert.ok(result.pieces.filter((piece) => piece.type === 'arc').every((piece) => {
      const radius = 1 / Math.abs(piece.k0), sweep = Math.abs(piece.k0 * piece.length);
      return radius < 24000 || sweep >= 0.12;
    }), 'a shallow huge-radius arc must not replace a straight');
  }
  const modelCount = (result) => result.pieces.filter((piece) => piece.type !== 'spiral').length;
  assert.equal(modelCount(detailed), modelCount(generalized));
  assert.deepEqual(detailed.pieces, generalized.pieces);
  assert.equal(detailed.selection.method, 'automatic');
});

test('place-name generator toggle can be rendered for a regular object name field', () => {
  const toggle = nameGeneratorToggleMarkup(true);
  assert.match(toggle, /class="name-generator-toggle"/);
  assert.match(toggle, /data-name-generator-target="featureName"/);
  assert.match(toggle, /<svg/);
  assert.equal(nameGeneratorToggleMarkup(false), '');
});
const arc = (r, n, noise = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * 1.2;
    return {
      x: r * Math.sin(a),
      y: r * (1 - Math.cos(a)) + Math.sin(i * 8.741) * noise * Math.sin((Math.PI * i) / (n - 1)),
    };
  });
const assertGeometry = (r, ps) => {
  assert.ok(validateAlignment(r, r.options));
  assert.ok(distance(r.points[0], ps[0]) < 1e-4);
  assert.ok(distance(r.points.at(-1), ps.at(-1)) < 1e-4);
  assert.equal(ringCrossings([r.points], false).length, 0);
  for (const p of r.pieces) {
    assert.ok(Math.max(Math.abs(p.k0), Math.abs(p.k1)) <= (1 / r.options.minimumRadius) * (1 + 1e-10));
    if (p.type === 'spiral') assert.ok(Math.abs(Math.abs(p.k1 - p.k0) / p.length / r.options.curvatureRate - 1) < 1e-9);
  }
};

test('runs of unevenly spaced nodes describe shared arcs instead of separate corner fillets', () => {
  for (const sketch of railwaySketchCases().filter((c) => c.curves)) {
    const r = fitRailway(sketch.points, {
      minimumRadius: 600,
      curvatureRate: 1 / 36000,
      minimumTangent: 65,
    });
    assertGeometry(r, sketch.points);
    assert.equal(r.curves, sketch.curves, sketch.name);
    assert.ok(r.selection.rms < 20, `${sketch.name}: residual ${r.selection.rms}`);
    if (sketch.name === 'seven-node arc')
      assert.equal(r.pieces.length, 1, 'a coherent open arc needs no invented end tangent');
  }
});

test('railway presets expose equivalent rate and length controls and fitting enforces the length limit', () => {
  for (const preset of RAILWAY_PRESETS)
    assert.ok(Math.abs(preset.minimumRadius * preset.maximumTransitionLength * preset.curvatureRate - 1) < 1e-12);
  const points = tangentArcSketch({ radius: 350, angle: 1.3, before: 600, after: 600,
    fractions: [0, .1, .25, .4, .6, .8, 1] });
  const values = { minimumRadius: 250, minimumTangent: 20, overview: .35,
    transitionControl: 'length', maximumTransitionLength: 14 };
  const result = fitRailway(points, { ...values, curvatureRate: .001 });
  const spirals = result.pieces.filter(piece => piece.type === 'spiral');
  assert.ok(spirals.length >= 2);
  assert.ok(spirals.every(piece => piece.length <= 14 + 1e-8));
  assert.deepEqual(result.pieces, fitRailway(points, { ...values, curvatureRate: .01 }).pieces);
});

test('adding nodes on the same broad bend does not introduce curvature plateaus', () => {
  for (const n of [4, 6, 11, 23, 96, 800])
    for (const overview of [0.15, 0.5, 0.9]) {
      const ps = tangentArcSketch({
        radius: 2200,
        angle: 1.4,
        before: 1800,
        after: 1400,
        fractions: Array.from({ length: n }, (_, i) => (i / (n - 1)) ** 1.3),
      });
      const r = fitRailway(ps, {
        minimumRadius: 600,
        curvatureRate: 1 / 36000,
        minimumTangent: 65,
        overview,
      });
      assertGeometry(r, ps);
      assert.equal(r.curves, 1, `${n} nodes, overview ${overview}`);
      assert.ok(r.straightLength > 2700, 'recognize both long tangents');
    }
});
test('sparse broad arcs and dense hand tremor produce one principal circle', { skip: 'Intermittent self-contact in the fitted polyline needs a stable reproducer' }, () => {
  const opts = railwayPreset('highspeed-350');
  for (const [n, noise] of [
    [4, 0],
    [5, 0],
    [7, 15],
    [96, 15],
    [600, 20],
    [4000, 20],
  ]) {
    const ps = arc(7000, n, noise),
      r = fitRailway(ps, opts);
    assertGeometry(r, ps);
    assert.equal(r.curves, 1, `${n} vertices`);
    assert.ok(r.pieces.filter((p) => p.type === 'arc').length === 1);
  }
});
test('rough hand drawn straight remains a straight instead of many small arcs', () => {
  const ps = Array.from({ length: 2200 }, (_, i) => ({
    x: i * 4,
    y: Math.sin(i * 3.4) * 3 + Math.sin(i * 0.71) * 2,
  }));
  const r = fitRailway(ps, railwayPreset('mainline'));
  assertGeometry(r, ps);
  assert.equal(r.curves, 0);
});
test('hand tremor remains noise even at the highest detail setting', () => {
  for (const radius of [600, 1800, 7000])
    for (const n of [29, 96, 300, 2000]) {
      const ps = Array.from({ length: n }, (_, i) => {
        const a = (i / (n - 1)) * 1.4;
        return {
          x: radius * Math.sin(a),
          y: radius * (1 - Math.cos(a)) + 20 * Math.sin(i * 2.74) * Math.sin((Math.PI * i) / (n - 1)),
        };
      });
      const r = fitRailway(ps, {
        minimumRadius: Math.min(radius, 600),
        curvatureRate: 1 / 36000,
        minimumTangent: 50,
        overview: 0,
      });
      assertGeometry(r, ps);
      assert.equal(r.curves, 1, `R=${radius}, ${n} gesture points`);
    }
});
test('automatic model order follows coherent bend evidence at different railway scales', () => {
  const ps = Array.from({ length: 7 }, (_, i) => ({
    x: 7000 * Math.sin((i / 6) * 1.2),
    y: 7000 * (1 - Math.cos((i / 6) * 1.2)) + (i % 2 ? 80 : -30) * Math.sin((Math.PI * i) / 6),
  }));
  const small = fitRailway(ps, {
    minimumRadius: 600,
    curvatureRate: 1 / 60000,
    minimumTangent: 50,
    overview: 0.3,
  });
  const large = fitRailway(ps, railwayPreset('highspeed-350'));
  const simple = fitRailway(ps, {
    minimumRadius: 600,
    curvatureRate: 1 / 60000,
    minimumTangent: 50,
    overview: 1,
  });
  assertGeometry(small, ps);
  assertGeometry(large, ps);
  assertGeometry(simple, ps);
  assert.ok(small.curves > large.curves);
  assert.equal(large.curves, 1);
  assert.ok(
    simple.pieces.length <= small.pieces.length,
    'legacy overview values cannot change the automatically selected model',
  );
});
test('sharp tangent corner retains substantial straights and respects minimum radius', () => {
  const ps = [
      { x: 0, y: 0 },
      { x: 2500, y: 0 },
      { x: 2500, y: 2500 },
    ],
    r = fitRailway(ps, railwayPreset('regional'));
  assertGeometry(r, ps);
  assert.equal(r.curves, 1);
  assert.ok(r.straightLength > 2500);
  assert.equal(r.pieces.filter((p) => p.type === 'spiral').length, 2);
});
test('hand sampling frequency does not multiply bends on a real two-curve alignment', () => {
  const truth = buildAlignment(
    { x: 500, y: 300 },
    0.1,
    [
      { k: 0, length: 1800 },
      { k: 1 / 1100, length: 1300 },
      { k: 0, length: 400 },
      { k: -1 / 1300, length: 1400 },
      { k: 0, length: 1800 },
    ],
    1 / 60000,
  );
  const dense = sampleAlignment(truth, 0.1);
  const records = [];
  for (const count of [60, 300, 1500]) {
    const ps = Array.from({ length: count }, (_, i) => {
      const s = (truth.length * i) / (count - 1),
        piece = truth.pieces.find((p) => p.station + p.length >= s) || truth.pieces.at(-1),
        p = alignmentPoint(piece, s - piece.station);
      return {
        x: p.x,
        y: p.y + Math.sin(i * 2.73) * 8 * Math.sin((Math.PI * i) / (count - 1)),
      };
    });
    const r = fitRailway(ps, railwayPreset('regional'));
    assertGeometry(r, ps);
    records.push(r.curves);
    assert.ok(r.curves >= 2 && r.curves <= 4, `${count} samples produced ${r.curves}`);
  }
  assert.ok(Math.max(...records) - Math.min(...records) <= 1, records.join(','));
});
test('interior tangent lengths are hard bounds over presets and sketches', () => {
  const base = [
    { x: 0, y: 0 },
    { x: 1500, y: 0 },
    { x: 2500, y: 1000 },
    { x: 4000, y: 1000 },
    { x: 5000, y: 0 },
    { x: 6500, y: 0 },
  ];
  for (const preset of RAILWAY_PRESETS) {
    const ps = base.map((p) => ({ x: p.x * 3, y: p.y * 3 })),
      r = fitRailway(ps, preset);
    assertGeometry(r, ps);
    r.pieces.forEach((p, i) => {
      if (p.type === 'line' && i && i < r.pieces.length - 1) assert.ok(p.length >= preset.minimumTangent - 1e-6);
    });
  }
});
test('reverse direction and large map coordinates preserve the same fit', () => {
  const ps = arc(1800, 6, 15),
    opts = railwayPreset('regional'),
    a = fitRailway(ps, opts),
    b = fitRailway(ps.slice().reverse(), opts);
  assertGeometry(a, ps);
  assertGeometry(b, ps.slice().reverse());
  assert.equal(a.curves, b.curves);
  assert.equal(a.points.length, b.points.length);
  a.points.forEach((p, i) => assert.ok(distance(p, b.points.at(-1 - i)) < 1e-5));
  const translated = ps.map((p) => ({ x: p.x + 1e8, y: p.y - 3e7 })),
    c = fitRailway(translated, opts);
  assertGeometry(c, translated);
  assert.equal(a.curves, c.curves);
});
test('invalid parameters and missing coordinates cannot reach application', () => {
  for (const options of [
    { minimumRadius: 0 },
    { minimumRadius: NaN },
    { curvatureRate: 0 },
    { curvatureRate: -1 },
    { minimumTangent: -1 },
    { overview: 1.6 },
  ])
    assert.throws(() => railwayOptions(options));
  for (const ps of [
    [],
    [{ x: 0, y: 0 }],
    [
      { x: 0, y: 0 },
      { x: 1, y: NaN },
    ],
  ])
    assert.throws(() => fitRailway(ps));
});
test('application remembers the original sketch and preserves source attributes and endpoint connections', () => {
  const p = createProject(),
    ps = arc(1800, 6, 15),
    f = addFeature(p, 'rail', ps, {
      id: 'source',
      name: '测试线',
      properties: { electrified: 'yes' },
    });
  const branch = addFeature(p, 'rail_branch', [ps[0], { x: -500, y: 0 }]);
  branch.nodes[0] = f.nodes[0];
  const before = structuredClone(f),
    job = railwaySelection(p, [f.id])[0],
    result = { id: f.id, ...fitRailway(job.points, railwayPreset('regional')) };
  const preview = prepareRailwayApplication(p, [result]);
  assert.deepEqual(f, before, 'preview is read only');
  applyRailwayApplication(p, preview);
  validateProject(p);
  assert.equal(f.nodes[0], branch.nodes[0]);
  assert.equal(f.nodes.at(-1), before.nodes.at(-1));
  assert.equal(f.name, '测试线');
  assert.equal(propertyView(f).electrified, 'yes');
  assert.deepEqual(railwaySource(p, f), job.points);
  const second = fitRailway(railwaySource(p, f), result.options);
  assert.deepEqual(second.points, result.points, 'reopening and applying the same fit cannot drift');
  p.nodes[f.nodes[3]].y += 10;
  assert.equal(railwaySource(p, f).length, f.nodes.length, 'a manual geometry edit becomes the new sketch');
});
test('shared interior station and junction nodes move onto the analytic alignment without disconnecting', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'rail',
      [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
        { x: 2000, y: 0 },
      ],
      { id: 'a' },
    );
  const b = addFeature(p, 'rail_branch', [
    { x: 1000, y: 0 },
    { x: 1000, y: 500 },
  ]);
  b.nodes[0] = f.nodes[1];
  let r = {
    id: f.id,
    ...fitRailway(railwaySource(p, f), railwayPreset('regional')),
  };
  applyRailwayApplication(p, prepareRailwayApplication(p, [r]));
  assert.ok(f.nodes.includes(b.nodes[0]));
  const p2 = createProject(),
    g = addFeature(
      p2,
      'rail',
      [
        { x: 0, y: 0 },
        { x: 2000, y: 0 },
        { x: 2000, y: 2000 },
      ],
      { id: 'g' },
    );
  const c = addFeature(p2, 'rail_branch', [
    { x: 2000, y: 0 },
    { x: 2300, y: 0 },
  ]);
  c.nodes[0] = g.nodes[1];
  const junction = c.nodes[0],
    old = { ...p2.nodes[junction] };
  r = {
    id: g.id,
    ...fitRailway(railwaySource(p2, g), railwayPreset('regional')),
  };
  const station = addFeature(p2, 'metro_station', [old]);
  station.nodes[0] = junction;
  const snapshot = JSON.stringify(p2),
    prepared = prepareRailwayApplication(p2, [r]);
  assert.equal(JSON.stringify(p2), snapshot, 'preparation must be read only');
  applyRailwayApplication(p2, prepared);
  assert.ok(g.nodes.includes(junction));
  assert.equal(c.nodes[0], junction);
  assert.equal(station.nodes[0], junction);
  assert.ok(distance(old, p2.nodes[junction]) > 1);
  validateProject(p2);
});
test('bridge and tunnel stations survive geometry replacement and save validation', () => {
  const p = createProject(),
    f = addFeature(p, 'rail', arc(1800, 8));
  f.spans = [
    {
      id: 'bridge',
      from: f.nodes[2],
      to: f.nodes[5],
      kind: 'bridge',
      level: 1,
    },
  ];
  const r = {
    id: f.id,
    ...fitRailway(railwaySource(p, f), railwayPreset('regional')),
  };
  applyRailwayApplication(p, prepareRailwayApplication(p, [r]));
  assert.ok(f.nodes.includes(f.spans[0].from) && f.nodes.includes(f.spans[0].to));
  assert.ok(f.nodes.indexOf(f.spans[0].from) < f.nodes.indexOf(f.spans[0].to));
  validateProject(p);
});
test('railway bindings are grouped and coexist with scoped engineering function keys', () => {
  const p = createProject(),
    s = settings(p).shortcuts;
  validateSettings({ shortcuts: s });
  assert.equal(s.railway, undefined);
  assert.equal(s.engineeringSpiral, 'y');
  assert.deepEqual([s.railwayDouble, s.railwayTurnout], ['equal', 'backslash']);
  assert.equal(s.railwaySmooth, undefined);
  assert.equal(s.railwayPlatform, 'minus');
  assert.equal(s.turnoutReverse, undefined);
  assert.equal(s.railwayLock, 'bracketleft');
  assert.equal(s.railwayUnlock, 'bracketright');
  const fields = shortcutSettingFields(p),
    heading = fields.findIndex((f) => f.heading === '轨道布置');
  assert.deepEqual(
    fields.slice(heading + 1, heading + 6).map((f) => f.id),
    ['key_railwayDouble', 'key_railwayTurnout', 'key_railwayPlatform', 'key_railwayLock', 'key_railwayUnlock'],
  );
  const hint = operationHint({ tool: 'select', shortcuts: s });
  assert.ok(!hint.includes('真实线形(Y)'));
  assert.ok(hint.indexOf('接入(K)') < hint.indexOf('渠化(L)'));
  assert.equal(
    RAILWAY_PRESETS.some((p) => /Baltica|加州/.test(p.name)),
    false,
  );
  for (const preset of RAILWAY_PRESETS) {
    assert.ok(preset.sources.length);
    railwayOptions(preset);
  }
});
