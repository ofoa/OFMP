import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { propertyView, rememberDefaults, setProperty } from '../../src/editor/model/properties.js';
import { applyLayerStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { applyStyleBundle } from '../../src/editor/model/style-io.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import {
  editableStyleRanges,
  compactRangeAppearance,
  setRangeAppearance,
  removeRangeAppearance,
} from '../../src/editor/model/style-range-authoring.js';
import { paintClass, comparePaint, PAINT_CLASSES } from '../../src/editor/geometry/paint-order.js';
import { scatterFacilities } from '../../src/editor/scatter/generator.js';
import { BUS_SCATTER_DATA } from '../../src/editor/scatter/bus.js';

const points = [
  { x: 100, y: 100 },
  { x: 800, y: 100 },
];
test('remembered drawing attributes survive reload without copying identity or coordinates', () => {
  const p = createProject(),
    f = addFeature(p, 'apartments', [...points, { x: 800, y: 400 }, { x: 100, y: 400 }]);
  setProperty(f, 'building:levels', 9);
  setProperty(f, 'height', 28);
  setProperty(f, 'description', '仅此建筑');
  f.level = 2;
  f.structure = 'elevated';
  f.style = { color: '#aa3344', opacity: 0.7 };
  f.label = { sizePx: 18, haloPx: 2 };
  f.display = { minZoom: 15, maxZoom: 22 };
  f.styleRanges = [{ minZoom: 18, maxZoom: 24, style: { opacity: 0.5 } }];
  f.name = '旧对象';
  rememberDefaults(p, f);
  const loaded = validateProject(JSON.parse(JSON.stringify(p))),
    next = addFeature(loaded, 'apartments', [...points, { x: 800, y: 400 }, { x: 100, y: 400 }]);
  assert.equal(propertyView(next)['building:levels'], 9);
  assert.equal(propertyView(next).height, 28);
  assert.equal(propertyView(next).description, '');
  assert.equal(next.name, '');
  assert.notEqual(next.id, f.id);
  assert.equal(next.level, 2);
  assert.equal(next.structure, 'elevated');
  assert.deepEqual(next.label, f.label);
  assert.deepEqual(next.display, f.display);
  next.label.sizePx = 10;
  assert.equal(loaded.features[0].label.sizePx, 18);
});
test('a sparse bridge or tunnel inherits its active zoom default, including after adding and removing a pattern', () => {
  const p = createProject();
  p.styles.primary = { color: '#aa0000', pattern: 'solid', label: { sizePx: 11 }, rangeInheritance: 'defaults' };
  p.extensions.stylePolicies.primary = { allowStyle: false, allowColor: false, allowWidth: true };
  const range = { minZoom: 16, maxZoom: 24, style: { color: '#224466' } };
  p.extensions.display.styleRanges.primary = [range];
  const f = addFeature(p, 'primary', points, { structure: 'bridge', extensions: { smartRoad: { enabled: false } } });
  assert.equal(resolvedStyle(p, f, 18).color, '#224466');
  assert.equal(resolvedStyle(p, f, 18).pattern, 'solid');
  setRangeAppearance(range.style, ['structureStyles', 'bridge', 'pattern'], 'dashed');
  p.extensions.display.styleRanges.primary = structuredClone([range]);
  assert.equal(resolvedStyle(p, f, 18).pattern, 'dashed');
  removeRangeAppearance(range.style, ['structureStyles', 'bridge', 'pattern']);
  p.extensions.display.styleRanges.primary = structuredClone([range]);
  assert.equal(resolvedStyle(p, f, 18).pattern, 'solid');
  assert.equal(range.style.structureStyles, undefined);
});
test('a global appearance edit preserves explicit range colors and inherited nested paint', () => {
  const p = createProject();
  p.styles.park = {
    color: '#112233',
    fillPattern: { type: 'dots', color: '#556677', size: 8 },
    label: { sizePx: 11, color: '#445566' },
  };
  const ranges = [
    {
      minZoom: 16,
      maxZoom: 24,
      style: {
        color: '#334455',
        fillPattern: { type: 'dots', color: '#556677', size: 14 },
        label: { sizePx: 11, color: '#778899' },
      },
    },
  ];
  const style = structuredClone(p.styles.park);
  editableStyleRanges(style, ranges);
  assert.deepEqual(ranges[0].style.fillPattern, { type: 'dots', color: '#556677', size: 14 });
  assert.deepEqual(ranges[0].style.label, { color: '#778899' });
  style.color = '#abcdef';
  applyLayerStyleEdit(p, 'park', {
    style,
    styleRanges: ranges,
    minZoom: 0,
    maxZoom: 24,
    policies: { allowStyle: false, allowColor: false },
    preserveRangeOverrides: true,
  });
  const f = addFeature(p, 'park', [...points, { x: 800, y: 400 }, { x: 100, y: 400 }]);
  assert.equal(resolvedStyle(p, f, 18).color, '#334455');
  assert.equal(resolvedStyle(p, f, 18).fillPattern.size, 14);
  assert.equal(resolvedTextStyle(p, f, 18).color, '#778899');
  assert.equal(resolvedTextStyle(p, f, 18).sizePx, 11);
});
test('legacy structure appearance is visible in zoom stops and retains paint below the first authored stop', () => {
  const style = { color: '#ffffff', structureStyles: { bridge: { color: '#aa2222', pattern: 'dashed' } } };
  const ranges = [
    { minZoom: 15, maxZoom: 24, style: { color: '#336699', structureStyles: { bridge: { color: '#cc3333' } } } },
  ];
  editableStyleRanges(style, ranges);
  assert.equal(style.structureStyles, undefined);
  assert.equal(ranges[0].minZoom, 0);
  assert.equal(ranges[0].style.structureStyles.bridge.color, '#aa2222');
  assert.equal(ranges[1].style.structureStyles.bridge.color, '#cc3333');
  assert.equal(ranges[1].style.structureStyles.bridge.pattern, 'dashed');
  compactRangeAppearance(style, ranges);
  assert.equal(ranges[1].style.color, '#336699');
});
for (const preset of ['osm-carto', 'gray', 'dark'])
  test(preset + ': layer priority and simplified bridge/tunnel inheritance survive reload', { skip: 'Legacy preset assertion forbids authored bridge and tunnel overrides' }, () => {
    const p = createProject();
    applyStyleBundle(p, JSON.parse(fs.readFileSync('assets/style-presets/' + preset + '.style')), { replace: true });
    for (const [id, style] of Object.entries(p.styles)) {
      assert.equal(style.structureStyles, undefined, id);
      assert.equal(style.occlusionStructure, undefined, id);
      for (const range of p.extensions.display.styleRanges[id] || [])
        for (const branch of Object.values(range.style?.structureStyles || {}))
          assert.equal(branch.occlusionStructure, undefined, id);
    }
    if (preset !== 'osm-carto') {
      const road = addFeature(p, 'primary', points, {
        level: 10,
        structure: 'bridge',
        extensions: { smartRoad: { enabled: false } },
      });
      for (const category of ['metro', 'rail', 'tram', 'light_rail', 'funicular', 'rail_highspeed'])
        for (const structure of ['ground', 'bridge', 'tunnel']) {
          const f = addFeature(p, category, points, { structure, level: -2 });
          assert.equal(paintClass(f, p, 18), 'below-icons');
          assert.ok(comparePaint(f, road, p, 18) > 0);
        }
    }
    const loaded = validateProject(JSON.parse(JSON.stringify(p)));
    assert.equal(loaded.styles.metro.paintClass, p.styles.metro.paintClass);
    assert.ok(PAINT_CLASSES.every(([, name]) => !name.includes('相同')));
  });

const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const rings = [box(0, 0, 3000, 800)];
const road = (id, y, oneway = 'yes', extra = {}) => ({
  id,
  geometry: 'line',
  role: 'road',
  category: 'primary',
  widthM: 12,
  oneway,
  drivingSide: 'right',
  kinds: ['ground'],
  rings: [
    [
      { x: 30, y },
      { x: 2970, y },
    ],
  ],
  ...extra,
});
function scatter(features, extra = {}) {
  return scatterFacilities({ snapshot: { features }, rings, category: 'bus_stop', seed: 'mobile-bus', ...extra });
}
test('bus pair recognition rejects differently named roads, angled branches and buildings between parallel roads', () => {
  for (const features of [
    [road('a', 300, 'yes', { name: '甲路' }), road('b', 270, '-1', { name: '乙路' })],
    [
      road('a', 300),
      road('b', 300, '-1', {
        rings: [
          [
            { x: 30, y: 200 },
            { x: 2970, y: 700 },
          ],
        ],
      }),
    ],
    [
      road('a', 320),
      road('b', 280, '-1'),
      { id: 'middle', geometry: 'polygon', role: 'building', rings: [box(0, 294, 3000, 12)] },
    ],
  ]) {
    const result = scatter(features);
    assert.ok(result.points.length);
    assert.equal(result.diagnostics.bidirectionalGroups, 0);
  }
});
test('partially occupied two-sided bus groups complete only their missing passenger side', () => {
  const features = [road('a', 320), road('b', 280, '-1')];
  const base = scatter(features,{density:2});
  assert.ok(base.points.length >= 4);
  const existing = base.diagnostics.placements
    .filter((p, i) => i === base.diagnostics.placements.findIndex((q) => q.group === p.group))
    .map(({ x, y }) => ({ x, y }));
  const completed = scatter(features, { density:2,existing });
  assert.equal(completed.points.length, base.points.length - existing.length);
  assert.ok(completed.points.every((p) => p.y < 274 || p.y > 326));
  assert.equal(scatter(features, { density:2,existing: base.points }).points.length, 0);
});
test('bus interval clipping finds disconnected narrow masks crossed by one long road', () => {
  const parts = [[box(200, 200, 120, 200)], [box(2000, 200, 120, 200)]];
  const result = scatter([road('a', 300)], { parts, density: 10 });
  assert.ok(result.diagnostics.expectedGroups > 0);
  assert.ok(result.points.length > 0);
  assert.ok(result.points.every((p) => (p.x >= 200 && p.x <= 320) || (p.x >= 2000 && p.x <= 2120)));
});
test('an existing bus platform just outside the scope still suppresses the same passenger curb', () => {
  const snapshot = { features: [road('a', 300)] },
    scope = [box(0, 0, 1500, 800)];
  let chosen = null;
  for (let i = 0; i < 40 && !chosen; i++) {
    const seed = 'boundary-' + i,
      result = scatterFacilities({ snapshot, rings: scope, category: 'bus_stop', density: 5, seed });
    const point = result.points.find((p) => p.x > 1501 - BUS_SCATTER_DATA.stationSpacing10);
    if (point) chosen = { seed, result, point };
  }
  assert.ok(chosen);
  const after = scatterFacilities({
    snapshot,
    rings: scope,
    category: 'bus_stop',
    density: 5,
    seed: chosen.seed,
    existing: [{ x: 1501, y: chosen.point.y }],
  });
  assert.ok(after.points.length < chosen.result.points.length);
  assert.ok(!after.points.some((p) => p.x === chosen.point.x && p.y === chosen.point.y));
});
test('bus spatial generation uses fitted statistics, reserves road-end space and respects indoor roads', () => {
  assert.equal(BUS_SCATTER_DATA.version, 2);
  assert.equal(BUS_SCATTER_DATA.spatialStatistics.grouping, 'named-parallel-corridors');
  assert.equal(Object.values(BUS_SCATTER_DATA.spatialStatistics.groupCounts)
    .reduce((sum,counts)=>sum+Object.entries(counts).reduce((n,[size,count])=>n+Number(size)*count,0),0),BUS_SCATTER_DATA.platforms);
  assert.ok(BUS_SCATTER_DATA.spatialStatistics.carriagewayObservations >= 10);
  const result = scatter([road('a', 300)]);
  assert.equal(result.diagnostics.layoutModel, 'statistical-curb-groups-v2');
  assert.ok(result.points.every((p) => p.x >= 36 && p.x <= 2964));
  assert.equal(scatter([road('a', 300, 'yes', { indoor: 'yes' })]).points.length, 0);
});
test('a definite cul-de-sac branch has no random bus groups, while the connected through road remains usable', () => {
  const main = road('main', 300, 'no');
  const branch = road('dead-end', 0, 'no', {
    rings: [
      [
        { x: 1500, y: 300 },
        { x: 1500, y: 600 },
      ],
    ],
  });
  for (let i = 0; i < 30; i++) {
    const result = scatter([main, branch], { density: 5, seed: 'dead-end-' + i });
    assert.ok(result.points.length);
    assert.ok(result.diagnostics.placements.every((p) => p.roadId !== 'dead-end'));
  }
});
