import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_AI_DRAW_NAME,
  MAX_AI_DRAW_OBJECTS,
  MAX_AI_DRAW_POINTS,
  MAX_AI_DRAW_BATCH_OBJECTS,
  MAX_AI_DRAW_BATCH_POINTS,
  MAX_AI_DRAW_FEATURE_POINTS,
  MAX_AI_DRAW_HOLES,
  buildDrawingContext,
  cleanDrawPoints,
  drawingFeatureExtra,
  validateDrawBatchFeatures,
  validateDrawFeature,
  validateDrawFeatures,
} from '../../src/editor/plugins/drawing.js';

function makeProject(overrides = {}) {
  const project = {
    coordinateSystem: { type: 'local' },
    extent: { width: 10000, height: 8000 },
    extensions: {
      layers: { hidden: [], locked: [] },
      customLayers: [
        { id: 'test_point', name: '测试点', group: '自定义', geometry: 'point', order: 50 },
        { id: 'test_line', name: '测试线', group: '自定义', geometry: 'line', order: 51 },
        { id: 'test_poly', name: '测试面', group: '自定义', geometry: 'polygon', order: 52 },
        { id: 'test_label', name: '测试标注', group: '标记', type: 'text', geometry: 'point', order: 83 },
      ],
    },
  };
  return { ...project, ...overrides };
}

const project = makeProject();
const context = () => buildDrawingContext(project);

function errorOf(input, ctx = context()) {
  const result = validateDrawFeature(input, ctx);
  assert.equal(result.ok, false, 'expected validation to fail');
  return result.error;
}

test('buildDrawingContext exposes drawable catalog layers with availability and frozen snapshots', () => {
  const result = buildDrawingContext(project, {
    viewport: { x: 100, y: 200, w: 300, h: 400 },
    activeCategory: 'test_line',
  });
  assert.equal(result.supported, true);
  assert.equal(result.coordinateSystem, 'local');
  assert.deepEqual(result.viewport, { x: 100, y: 200, w: 300, h: 400 });
  assert.deepEqual(result.extent, { width: 10000, height: 8000 });
  assert.equal(result.activeCategory, 'test_line');
  const ids = result.categories.map((record) => record.id);
  for (const id of ['primary', 'custom_point', 'custom_text', 'label_city', 'test_point', 'test_line', 'test_poly', 'test_label']) {
    assert.ok(ids.includes(id), 'missing drawable category ' + id);
  }
  assert.ok(!ids.includes('svg_path'));
  assert.ok(!ids.includes('svg_text'));
  const point = result.categories.find((record) => record.id === 'test_point');
  assert.deepEqual(point, { id: 'test_point', name: '测试点', group: '自定义', geometry: 'point', text: false, available: true, reason: '' });
  assert.equal(result.categories.find((record) => record.id === 'test_label').text, true);
  assert.equal(result.categories.find((record) => record.id === 'custom_text').text, true);
  assert.equal(result.categories.find((record) => record.id === 'label_city').text, true);
  assert.equal(result.categories.find((record) => record.id === 'primary').text, false);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.categories));
  for (const record of result.categories) assert.ok(Object.isFrozen(record));
});

test('buildDrawingContext resolves hidden, locked, filtered and planet availability in order', () => {
  const projectWithLocks = makeProject();
  projectWithLocks.extensions.layers = { hidden: ['test_line'], locked: ['test_poly'], viewOnly: 'primary' };
  const inherited = buildDrawingContext(projectWithLocks);
  const find = (result, id) => result.categories.find((record) => record.id === id);
  assert.equal(find(inherited, 'test_line').reason, 'hidden');
  assert.equal(find(inherited, 'test_poly').reason, 'locked');
  assert.equal(find(inherited, 'primary').available, true);
  assert.equal(find(inherited, 'test_point').reason, 'filtered');

  const overridden = buildDrawingContext(projectWithLocks, { hidden: [], locked: [], viewOnly: null });
  assert.equal(find(overridden, 'test_line').available, true);
  assert.equal(find(overridden, 'test_poly').available, true);
  assert.equal(find(overridden, 'test_point').available, true);

  const lockedAndHidden = buildDrawingContext(project, { hidden: ['test_point'], locked: ['test_point'] });
  assert.equal(find(lockedAndHidden, 'test_point').reason, 'locked');
  const groupHidden = buildDrawingContext(project, { hidden: ['group:自定义'] });
  assert.equal(find(groupHidden, 'test_point').reason, 'hidden');
  const groupLockedOverFiltered = buildDrawingContext(project, { locked: ['group:自定义'], viewOnly: 'primary' });
  assert.equal(find(groupLockedOverFiltered, 'test_point').reason, 'locked');
  assert.equal(find(groupLockedOverFiltered, 'test_label').reason, 'filtered');
  const groupViewOnly = buildDrawingContext(project, { viewOnly: 'group:自定义' });
  assert.equal(find(groupViewOnly, 'test_point').available, true);
  assert.equal(find(groupViewOnly, 'test_label').reason, 'filtered');
  const singleViewOnly = buildDrawingContext(project, { viewOnly: 'test_line' });
  assert.equal(find(singleViewOnly, 'test_line').available, true);
  assert.equal(find(singleViewOnly, 'test_point').reason, 'filtered');

  const planet = buildDrawingContext(makeProject({ coordinateSystem: { type: 'planet' } }), {
    hidden: ['test_point'],
    locked: ['test_line'],
  });
  assert.equal(planet.supported, false);
  assert.equal(planet.coordinateSystem, 'planet');
  for (const record of planet.categories) {
    assert.equal(record.available, false);
    assert.equal(record.reason, 'planet');
  }
});

test('buildDrawingContext sanitizes optional viewport, extent and layer names', () => {
  const result = buildDrawingContext(project, { viewport: { x: 1, y: 2, w: 0, h: 4 } });
  assert.equal(result.viewport, null);
  assert.equal(buildDrawingContext(project, { viewport: { x: 1, y: 2, w: 3, h: Number.NaN } }).viewport, null);
  assert.equal(buildDrawingContext(project, { viewport: null }).viewport, null);
  assert.equal(buildDrawingContext(makeProject({ extent: { width: 0, height: 10 } })).extent, null);
  assert.equal(buildDrawingContext(makeProject({ extent: { width: 10, height: Number.POSITIVE_INFINITY } })).extent, null);
  assert.equal(buildDrawingContext(makeProject({ extent: null })).extent, null);
  assert.equal(buildDrawingContext(project, { activeCategory: 42 }).activeCategory, null);

  const unnamed = makeProject();
  unnamed.extensions.customLayers = [{ id: 'unnamed_point', name: '', group: '自定义', geometry: 'point', order: 50 }];
  assert.equal(buildDrawingContext(unnamed).categories.find((record) => record.id === 'unnamed_point').name, 'unnamed_point');
});

test('cleanDrawPoints accepts pairs and objects, removes adjacent duplicates and polygon closing points', () => {
  assert.deepEqual(cleanDrawPoints([[0, 0], [0, 0], [10, 10]], 'line'), [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  assert.deepEqual(cleanDrawPoints([{ x: 1, y: 2 }, { x: 1, y: 2 }], 'point'), [{ x: 1, y: 2 }]);
  assert.deepEqual(cleanDrawPoints([[0, 0], [10, 0], [0, 0]], 'line'), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }]);
  assert.deepEqual(cleanDrawPoints([[0, 0], [10, 0], [10, 10], [0, 0]], 'polygon'), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  assert.deepEqual(cleanDrawPoints([[0, 0], [0, 0], [10, 0], [10, 10], [0, 0], [0, 0]], 'polygon'), [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  assert.deepEqual(cleanDrawPoints([[0, 0], [0, 1e-12], [5, 5]], 'line'), [{ x: 0, y: 0 }, { x: 5, y: 5 }]);
  assert.deepEqual(cleanDrawPoints([], 'line'), []);
  assert.deepEqual(cleanDrawPoints([[1, 2, 3]], 'line'), [{ x: 1, y: 2 }]);
  assert.equal(cleanDrawPoints('nope', 'line'), null);
  assert.equal(cleanDrawPoints([[0, 0], null], 'line'), null);
  assert.equal(cleanDrawPoints([{ x: 1 }], 'line'), null);
  assert.equal(cleanDrawPoints([[Number.NaN, 0]], 'line'), null);
  assert.equal(cleanDrawPoints([[1e9 + 1, 0]], 'line'), null);
  assert.deepEqual(cleanDrawPoints([[1e9, -1e9]], 'point'), [{ x: 1e9, y: -1e9 }]);
});

test('validateDrawFeature normalizes valid point, line and polygon features from the catalog', () => {
  const point = validateDrawFeature({
    category: ' test_point ',
    name: '  测试   点  ',
    geometry: 'polygon',
    points: [[10, 20], [10, 20]],
  }, context());
  assert.equal(point.ok, true);
  assert.deepEqual(point.feature, {
    category: 'test_point', geometry: 'point', text: false, group: '自定义', name: '测试 点', points: [{ x: 10, y: 20 }],
  });
  assert.ok(Object.isFrozen(point.feature));
  assert.ok(Object.isFrozen(point.feature.points));
  assert.ok(Object.isFrozen(point.feature.points[0]));

  const line = validateDrawFeature({
    category: 'test_line',
    points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 6 }, { x: 0, y: 0 }],
  }, context());
  assert.equal(line.ok, true);
  assert.equal(line.feature.geometry, 'line');
  assert.equal(line.feature.name, '');
  assert.deepEqual(line.feature.points, [{ x: 0, y: 0 }, { x: 5, y: 6 }, { x: 0, y: 0 }]);

  const polygon = validateDrawFeature({
    category: 'test_poly',
    name: '地块',
    points: [[0, 0], [10, 0], [10, 10], [0, 0]],
  }, context());
  assert.equal(polygon.ok, true);
  assert.equal(polygon.feature.geometry, 'polygon');
  assert.deepEqual(polygon.feature.points, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  assert.deepEqual(drawingFeatureExtra(polygon.feature), { name: '地块' });
});

test('validateDrawFeature requires names for text labels and attaches label place metadata', () => {
  const customText = validateDrawFeature({
    category: 'custom_text', name: ' 说明 ', points: [[1, 2]],
  }, context());
  assert.equal(customText.ok, true);
  assert.equal(customText.feature.text, true);
  assert.deepEqual(drawingFeatureExtra(customText.feature), { name: '说明', properties: {} });

  const city = validateDrawFeature({
    category: 'label_city', name: ' 示例城 ', points: [[1, 2]],
  }, context());
  assert.equal(city.ok, true);
  assert.equal(city.feature.text, true);
  assert.equal(city.feature.group, '标记');
  assert.deepEqual(drawingFeatureExtra(city.feature), { name: '示例城', properties: { place: 'city' } });

  assert.equal(errorOf({ category: 'label_city', points: [[1, 2]] }), '文字标注需要提供 name');
  assert.equal(errorOf({ category: 'custom_text', name: '   ', points: [[1, 2]] }), '文字标注需要提供 name');
  assert.deepEqual(drawingFeatureExtra({ text: true, group: '其他', category: 'label_city', name: '城市' }), { name: '城市', properties: {} });
  assert.deepEqual(drawingFeatureExtra({ text: false, name: '' }), {});
});

test('validateDrawFeature rejects malformed input, unknown layers and unavailable layers', () => {
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, null), '无法读取地图图层目录');
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, { supported: true }), '无法读取地图图层目录');
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, { supported: false, categories: [] }), '星球地图暂不支持 AI 绘制');
  for (const input of [null, [], 'x', 42]) assert.equal(errorOf(input), '对象格式无效');
  for (const input of [{}, { category: '' }, { category: '   ' }, { category: 7 }]) assert.equal(errorOf(input), '缺少图层 category');
  assert.equal(errorOf({ category: 'missing', points: [[1, 2]] }), '未知图层：missing');
  assert.equal(errorOf({ category: 'svg_path', points: [[1, 2], [3, 4]] }), '未知图层：svg_path');

  const locked = buildDrawingContext(project, { locked: ['test_point'] });
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, locked), '图层当前不可用：test_point（图层已锁定）');
  const hidden = buildDrawingContext(project, { hidden: ['test_point'] });
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, hidden), '图层当前不可用：test_point（图层已隐藏）');
  const filtered = buildDrawingContext(project, { viewOnly: 'test_line' });
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, filtered), '图层当前不可用：test_point（当前图层视图未显示该图层）');
  const planet = buildDrawingContext(makeProject({ coordinateSystem: { type: 'planet' } }));
  assert.equal(errorOf({ category: 'test_point', points: [[1, 2]] }, planet), '星球地图暂不支持 AI 绘制');
  const unknownReason = {
    supported: true,
    categories: [{ id: 'x', name: 'X', group: '自定义', geometry: 'point', text: false, available: false, reason: 'custom' }],
  };
  assert.equal(errorOf({ category: 'x', points: [[1, 2]] }, unknownReason), '图层当前不可用：x（custom）');
});

test('validateDrawFeature validates names and coordinate limits', () => {
  assert.equal(errorOf({ category: 'test_point', name: 42, points: [[1, 2]] }), 'name 必须是字符串');
  assert.equal(errorOf({ category: 'test_point', name: false, points: [[1, 2]] }), 'name 必须是字符串');
  assert.equal(errorOf({ category: 'test_point', name: 'x'.repeat(MAX_AI_DRAW_NAME + 1), points: [[1, 2]] }), 'name 不能超过 120 个字符');
  const paddedName = validateDrawFeature({ category: 'test_point', name: '   ' + 'x'.repeat(MAX_AI_DRAW_NAME) + '   ', points: [[1, 2]] }, context());
  assert.equal(paddedName.ok, true);
  assert.equal(paddedName.feature.name.length, MAX_AI_DRAW_NAME);
  const maxName = validateDrawFeature({ category: 'test_point', name: 'x'.repeat(MAX_AI_DRAW_NAME), points: [[1, 2]] }, context());
  assert.equal(maxName.ok, true);
  assert.equal(errorOf({ category: 'test_point' }), '缺少 points 坐标数组');
  assert.equal(errorOf({ category: 'test_point', points: '1,2' }), '缺少 points 坐标数组');
  for (const points of [[[Number.NaN, 0]], [[Infinity, 0]], [[0, '1']], [[1e9 + 1, 0]], [[0, -1e9 - 1]], [null], [{ x: 1 }]]) {
    assert.equal(errorOf({ category: 'test_point', points }), 'points 必须是有限数字的 [x, y] 坐标');
  }
  const edge = validateDrawFeature({ category: 'test_point', points: [[-1e9, 1e9]] }, context());
  assert.equal(edge.ok, true);
});

test('validateDrawFeature enforces geometry point counts, distinctness and polygon area', () => {
  assert.equal(errorOf({ category: 'test_point', points: [] }), '点对象必须恰好包含 1 个点');
  assert.equal(errorOf({ category: 'test_point', points: [[0, 0], [1, 1]] }), '点对象必须恰好包含 1 个点');
  assert.equal(errorOf({ category: 'test_line', points: [[0, 0]] }), '线对象至少需要 2 个不同的点');
  assert.equal(errorOf({ category: 'test_line', points: [[0, 0], [0, 0]] }), '线对象至少需要 2 个不同的点');
  assert.equal(errorOf({ category: 'test_poly', points: [[0, 0], [10, 0]] }), '面对象至少需要 3 个不同的点');
  assert.equal(errorOf({ category: 'test_poly', points: [[0, 0], [10, 0], [0, 0]] }), '面对象至少需要 3 个不同的点');
  assert.equal(errorOf({ category: 'test_poly', points: [[0, 0], [5, 5], [10, 10]] }), '多边形面积不能为零');
  assert.equal(errorOf({ category: 'test_poly', points: [[0, 0], [0, 0], [5, 5], [10, 10]] }), '多边形面积不能为零');
});

test('validateDrawFeature enforces point limits', () => {
  const linePoints = (count) => Array.from({ length: count }, (_, index) => [index, index % 7]);
  assert.equal(validateDrawFeature({ category: 'test_line', points: linePoints(MAX_AI_DRAW_POINTS) }, context()).ok, true);
  const tooMany = validateDrawFeature({ category: 'test_line', points: linePoints(MAX_AI_DRAW_POINTS + 1) }, context());
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.error, '点的数量超过上限 2000');
  const rawTooMany = validateDrawFeature({ category: 'test_line', points: linePoints(MAX_AI_DRAW_POINTS + 2) }, context());
  assert.equal(rawTooMany.error, '点的数量超过上限 2000');
  const duplicates = [...linePoints(MAX_AI_DRAW_POINTS), [0, 0]];
  assert.equal(validateDrawFeature({ category: 'test_line', points: duplicates }, context()).error, '点的数量超过上限 2000');
});

test('validateDrawFeatures validates batches, reports indexed errors and caps object count', () => {
  assert.deepEqual(validateDrawFeatures(null, context()), { ok: false, errors: ['没有可绘制的对象'] });
  assert.deepEqual(validateDrawFeatures([], context()), { ok: false, errors: ['没有可绘制的对象'] });

  const result = validateDrawFeatures([
    { category: 'test_point', name: '点', points: [[1, 2]] },
    { category: 'missing', points: [[1, 2]] },
    { category: 'test_point', name: 42, points: [[1, 2]] },
  ], context());
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, ['对象 2：未知图层：missing', '对象 3：name 必须是字符串']);
  assert.equal(result.features, undefined);

  const validItems = (count) => Array.from({ length: count }, (_, index) => ({
    category: 'test_point', name: '点' + index, points: [[index, index]],
  }));
  const full = validateDrawFeatures(validItems(MAX_AI_DRAW_OBJECTS), context());
  assert.equal(full.ok, true);
  assert.equal(full.features.length, MAX_AI_DRAW_OBJECTS);
  const tooMany = validateDrawFeatures(validItems(MAX_AI_DRAW_OBJECTS + 1), context());
  assert.equal(tooMany.ok, false);
  assert.deepEqual(tooMany.errors, ['一次最多绘制 64 个对象']);
});


test('validateDrawBatchFeatures supports polygon holes and preserves the legacy add limits', () => {
  const outer = [[0, 0], [20, 0], [20, 20], [0, 20]];
  const hole = [[5, 5], [15, 5], [15, 15], [5, 15]];
  const batch = validateDrawBatchFeatures([{ category: 'test_poly', name: '带孔面', points: outer, holes: [hole, hole] }], context());
  assert.equal(batch.ok, true);
  assert.equal(batch.features.length, 1);
  assert.equal(batch.features[0].holes.length, 2);
  assert.equal(batch.features[0].points.length, 4);
  assert.equal(batch.points, 12);
  assert.ok(Object.isFrozen(batch.features[0].holes));
  assert.ok(Object.isFrozen(batch.features[0].holes[0]));
  assert.deepEqual(drawingFeatureExtra(batch.features[0]), { name: '带孔面' });

  const legacy = validateDrawFeature({ category: 'test_poly', points: outer, holes: [hole] }, context());
  assert.equal(legacy.ok, true);
  assert.equal(legacy.feature.holes, undefined);

  const nonPolygon = validateDrawBatchFeatures([{ category: 'test_line', points: [[0, 0], [10, 10]], holes: [hole] }], context());
  assert.equal(nonPolygon.ok, false);
  assert.deepEqual(nonPolygon.errors, ['对象 1：只有面对象支持 holes']);
  assert.deepEqual(validateDrawBatchFeatures([{ category: 'test_poly', points: outer, holes: 'x' }], context()).errors, ['对象 1：holes 必须是环形坐标数组']);
  assert.deepEqual(validateDrawBatchFeatures([{ category: 'test_poly', points: outer, holes: [[[0, 0], [1, 1]]] }], context()).errors, ['对象 1：holes 第 1 个环至少需要 3 个不同的点']);
  assert.deepEqual(validateDrawBatchFeatures([{ category: 'test_poly', points: outer, holes: [[[0, 0], [1, 1], [2, 2]]] }], context()).errors, ['对象 1：holes 第 1 个环面积不能为零']);
  const tooManyHoles = Array.from({ length: MAX_AI_DRAW_HOLES + 1 }, () => hole);
  assert.deepEqual(validateDrawBatchFeatures([{ category: 'test_poly', points: outer, holes: tooManyHoles }], context()).errors, ['对象 1：空洞数量超过上限 ' + MAX_AI_DRAW_HOLES]);
  assert.deepEqual(validateDrawBatchFeatures(null, context()), { ok: false, errors: ['没有可绘制的对象'] });
});

test('validateDrawBatchFeatures enforces object and point budgets and indexed errors', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const polygons = (count) => Array.from({ length: count }, () => ({ category: 'test_poly', points: square }));
  assert.equal(validateDrawBatchFeatures(polygons(MAX_AI_DRAW_BATCH_OBJECTS), context()).ok, true);
  const tooMany = validateDrawBatchFeatures(polygons(MAX_AI_DRAW_BATCH_OBJECTS + 1), context());
  assert.equal(tooMany.ok, false);
  assert.deepEqual(tooMany.errors, ['一次最多绘制 ' + MAX_AI_DRAW_BATCH_OBJECTS + ' 个对象']);

  const invalid = validateDrawBatchFeatures([
    { category: 'test_poly', points: square },
    { category: 'missing', points: square },
    { category: 'test_poly', points: square, holes: [[[0, 0], [1, 1]]] },
  ], context());
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.errors, ['对象 2：未知图层：missing', '对象 3：holes 第 1 个环至少需要 3 个不同的点']);

  const ring = (radius, count) => Array.from({ length: count }, (_, index) => {
    const angle = index / count * Math.PI * 2;
    return [radius + Math.cos(angle) * radius * 0.5, radius + Math.sin(angle) * radius * 0.5];
  });
  const bigRing = ring(1000, MAX_AI_DRAW_POINTS);
  assert.equal(MAX_AI_DRAW_POINTS * 30, MAX_AI_DRAW_BATCH_POINTS);
  const within = validateDrawBatchFeatures(Array.from({ length: 30 }, () => ({ category: 'test_poly', points: bigRing })), context());
  assert.equal(within.ok, true);
  assert.equal(within.points, MAX_AI_DRAW_BATCH_POINTS);
  const over = validateDrawBatchFeatures(Array.from({ length: 31 }, () => ({ category: 'test_poly', points: bigRing })), context());
  assert.equal(over.ok, false);
  assert.deepEqual(over.errors, ['对象 31：一次绘制的总点数超过上限 ' + MAX_AI_DRAW_BATCH_POINTS]);

  const holes = Array.from({ length: 10 }, () => bigRing);
  const featureOver = validateDrawBatchFeatures([{ category: 'test_poly', points: bigRing, holes }], context());
  assert.equal(featureOver.ok, false);
  assert.ok(featureOver.errors[0].includes('单个对象的外环与空洞总点数超过上限 ' + MAX_AI_DRAW_FEATURE_POINTS));
});
