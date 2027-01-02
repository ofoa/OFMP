// Host-side drawing catalog and validation for the AI plugin.
// The renderer hands the plugin only the categories that are present in the
// current project catalog; every requested object is validated again here
// before it reaches the editor's normal addFeature() path.
import { isTextCategory } from '../model/catalog.js';
import { projectCategories } from '../model/model.js';

export const MAX_AI_DRAW_OBJECTS = 64;
export const MAX_AI_DRAW_POINTS = 2000;
export const MAX_AI_DRAW_NAME = 120;
// The controlled batch entry point (ofmp.drawing.addMany) serves traced
// artwork: many filled polygons with optional hole rings, still written in
// one undoable transaction. The original add() limits stay unchanged.
export const MAX_AI_DRAW_BATCH_OBJECTS = 512;
export const MAX_AI_DRAW_BATCH_POINTS = 60000;
export const MAX_AI_DRAW_FEATURE_POINTS = 20000;
export const MAX_AI_DRAW_HOLES = 256;
const MAX_COORDINATE = 1e9;
const EXCLUDED = new Set(['svg_path', 'svg_text']);
const GEOMETRIES = new Set(['point', 'line', 'polygon']);

const finiteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const groupKey = (group) => 'group:' + group;

function cleanViewport(value) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, w, h } = value;
  if (![x, y, w, h].every(finiteNumber) || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

function cleanExtent(value) {
  if (!value || typeof value !== 'object') return null;
  const { width, height } = value;
  if (![width, height].every((number) => finiteNumber(number) && number > 0)) return null;
  return { width, height };
}

function isText(category) {
  return category?.type === 'text' || category?.id === 'custom_text' ||
    category?.id?.startsWith('label_') || isTextCategory(category?.id);
}

export function buildDrawingContext(project, state = {}) {
  const layers = project?.extensions?.layers || {};
  const hidden = new Set(Array.isArray(state.hidden) ? state.hidden : layers.hidden || []);
  const locked = new Set(Array.isArray(state.locked) ? state.locked : layers.locked || []);
  const viewOnly = state.viewOnly !== undefined ? state.viewOnly : layers.viewOnly || null;
  const coordinateSystem = project?.coordinateSystem?.type === 'planet' ? 'planet' : 'local';
  const supported = coordinateSystem === 'local';
  const categories = (projectCategories(project) || [])
    .filter((record) => record && !EXCLUDED.has(record.id) && GEOMETRIES.has(record.geometry))
    .map((record) => {
      const group = record.group || '';
      let reason = '';
      if (!supported) reason = 'planet';
      else if (locked.has(record.id) || locked.has(groupKey(group))) reason = 'locked';
      else if (hidden.has(record.id) || hidden.has(groupKey(group))) reason = 'hidden';
      else if (viewOnly && viewOnly !== record.id && viewOnly !== groupKey(group)) reason = 'filtered';
      return Object.freeze({
        id: record.id,
        name: typeof record.name === 'string' && record.name ? record.name : record.id,
        group,
        geometry: record.geometry,
        text: isText(record),
        available: !reason,
        reason,
      });
    });
  return Object.freeze({
    supported,
    coordinateSystem,
    viewport: cleanViewport(state.viewport),
    extent: cleanExtent(project?.extent),
    activeCategory: typeof state.activeCategory === 'string' ? state.activeCategory : null,
    categories: Object.freeze(categories),
  });
}

function pointFrom(value) {
  let x, y;
  if (Array.isArray(value)) {
    if (value.length < 2) return null;
    [x, y] = value;
  } else if (value && typeof value === 'object') {
    x = value.x;
    y = value.y;
  } else return null;
  if (!finiteNumber(x) || !finiteNumber(y)) return null;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { x, y };
}

export function cleanDrawPoints(points, geometry) {
  if (!Array.isArray(points)) return null;
  const result = [];
  for (const raw of points) {
    const point = pointFrom(raw);
    if (!point) return null;
    const previous = result[result.length - 1];
    if (previous && Math.abs(previous.x - point.x) < 1e-9 && Math.abs(previous.y - point.y) < 1e-9) continue;
    result.push(point);
  }
  if (geometry === 'polygon' && result.length > 1) {
    const first = result[0], last = result[result.length - 1];
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) result.pop();
  }
  return result;
}

function polygonArea(points) {
  let area = 0;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++)
    area += (points[previous].x * points[index].y) - (points[index].x * points[previous].y);
  return Math.abs(area / 2);
}

function cleanName(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  return value.replace(/\s+/g, ' ').trim();
}

const REASON_TEXT = {
  planet: '星球地图暂不支持 AI 绘制',
  locked: '图层已锁定',
  hidden: '图层已隐藏',
  filtered: '当前图层视图未显示该图层',
};

// Validate and normalize one requested object. Returns { ok, feature } or
// { ok: false, error }. Geometry is taken from the catalog, never from input.
export function validateDrawFeature(input, context) {
  return validateDrawFeatureInternal(input, context, false);
}

function validateDrawFeatureInternal(input, context, allowHoles) {
  if (!context || !Array.isArray(context.categories)) return { ok: false, error: '无法读取地图图层目录' };
  if (!context.supported) return { ok: false, error: REASON_TEXT.planet };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: '对象格式无效' };
  if (typeof input.category !== 'string' || !input.category.trim()) return { ok: false, error: '缺少图层 category' };
  const categoryId = input.category.trim();
  const record = context.categories.find((candidate) => candidate.id === categoryId);
  if (!record) return { ok: false, error: '未知图层：' + categoryId };
  if (!record.available) return { ok: false, error: '图层当前不可用：' + categoryId + '（' + (REASON_TEXT[record.reason] || record.reason || '不可用') + '）' };
  const name = cleanName(input.name);
  if (name === null) return { ok: false, error: 'name 必须是字符串' };
  if (name.length > MAX_AI_DRAW_NAME) return { ok: false, error: 'name 不能超过 ' + MAX_AI_DRAW_NAME + ' 个字符' };
  if (record.text && !name) return { ok: false, error: '文字标注需要提供 name' };
  if (!Array.isArray(input.points)) return { ok: false, error: '缺少 points 坐标数组' };
  if (input.points.length > MAX_AI_DRAW_POINTS + 1) return { ok: false, error: '点的数量超过上限 ' + MAX_AI_DRAW_POINTS };
  const points = cleanDrawPoints(input.points, record.geometry);
  if (!points) return { ok: false, error: 'points 必须是有限数字的 [x, y] 坐标' };
  const minimum = record.geometry === 'point' ? 1 : record.geometry === 'line' ? 2 : 3;
  if (record.geometry === 'point' && points.length !== 1) return { ok: false, error: '点对象必须恰好包含 1 个点' };
  if (points.length < minimum) return { ok: false, error: record.geometry === 'line' ? '线对象至少需要 2 个不同的点' : '面对象至少需要 3 个不同的点' };
  if (points.length > MAX_AI_DRAW_POINTS) return { ok: false, error: '点的数量超过上限 ' + MAX_AI_DRAW_POINTS };
  if (record.geometry === 'polygon' && polygonArea(points) <= 1e-6) return { ok: false, error: '多边形面积不能为零' };
  let holes;
  if (allowHoles && input.holes !== undefined && input.holes !== null) {
    if (!Array.isArray(input.holes)) return { ok: false, error: 'holes 必须是环形坐标数组' };
    if (input.holes.length && record.geometry !== 'polygon') return { ok: false, error: '只有面对象支持 holes' };
    if (input.holes.length > MAX_AI_DRAW_HOLES) return { ok: false, error: '空洞数量超过上限 ' + MAX_AI_DRAW_HOLES };
    holes = [];
    let total = points.length;
    for (let ringIndex = 0; ringIndex < input.holes.length; ringIndex++) {
      const rawRing = input.holes[ringIndex];
      const prefix = 'holes 第 ' + (ringIndex + 1) + ' 个环';
      if (!Array.isArray(rawRing)) return { ok: false, error: prefix + '必须是坐标数组' };
      if (rawRing.length > MAX_AI_DRAW_POINTS + 1) return { ok: false, error: prefix + '点数超过上限 ' + MAX_AI_DRAW_POINTS };
      const ring = cleanDrawPoints(rawRing, 'polygon');
      if (!ring) return { ok: false, error: prefix + '必须是有限数字的 [x, y] 坐标' };
      if (ring.length < 3) return { ok: false, error: prefix + '至少需要 3 个不同的点' };
      if (polygonArea(ring) <= 1e-6) return { ok: false, error: prefix + '面积不能为零' };
      total += ring.length;
      if (total > MAX_AI_DRAW_FEATURE_POINTS) {
        return { ok: false, error: '单个对象的外环与空洞总点数超过上限 ' + MAX_AI_DRAW_FEATURE_POINTS };
      }
      holes.push(Object.freeze(ring.map((point) => Object.freeze(point))));
    }
  }
  const normalized = {
    category: categoryId,
    geometry: record.geometry,
    text: record.text,
    group: record.group,
    name,
    points: Object.freeze(points.map((point) => Object.freeze(point))),
  };
  if (holes && holes.length) normalized.holes = Object.freeze(holes);
  return { ok: true, feature: Object.freeze(normalized) };
}

export function validateDrawFeatures(input, context) {
  if (!Array.isArray(input) || !input.length) return { ok: false, errors: ['没有可绘制的对象'] };
  if (input.length > MAX_AI_DRAW_OBJECTS) return { ok: false, errors: ['一次最多绘制 ' + MAX_AI_DRAW_OBJECTS + ' 个对象'] };
  const features = [];
  const errors = [];
  input.forEach((item, index) => {
    const result = validateDrawFeature(item, context);
    if (result.ok) features.push(result.feature);
    else errors.push('对象 ' + (index + 1) + '：' + result.error);
  });
  return errors.length ? { ok: false, errors } : { ok: true, features };
}

// Validate and normalize the controlled batch used by image tracing. Every
// object may carry hole rings (polygon only), and the whole batch is checked
// before the editor writes anything.
export function validateDrawBatchFeatures(input, context) {
  if (!Array.isArray(input) || !input.length) return { ok: false, errors: ['没有可绘制的对象'] };
  if (input.length > MAX_AI_DRAW_BATCH_OBJECTS) {
    return { ok: false, errors: ['一次最多绘制 ' + MAX_AI_DRAW_BATCH_OBJECTS + ' 个对象'] };
  }
  const features = [];
  const errors = [];
  let totalPoints = 0;
  input.forEach((item, index) => {
    const result = validateDrawFeatureInternal(item, context, true);
    if (!result.ok) {
      errors.push('对象 ' + (index + 1) + '：' + result.error);
      return;
    }
    const { feature } = result;
    const count = feature.points.length +
      (feature.holes || []).reduce((sum, ring) => sum + ring.length, 0);
    if (totalPoints + count > MAX_AI_DRAW_BATCH_POINTS) {
      errors.push('对象 ' + (index + 1) + '：一次绘制的总点数超过上限 ' + MAX_AI_DRAW_BATCH_POINTS);
      totalPoints = MAX_AI_DRAW_BATCH_POINTS + 1;
      return;
    }
    totalPoints += count;
    features.push(feature);
  });
  return errors.length ? { ok: false, errors } : { ok: true, features, points: totalPoints };
}

// Extra arguments for addFeature(): text labels receive the category's place
// property, just like the editor's point tool; other objects only get a name.
export function drawingFeatureExtra(feature) {
  if (feature.text) {
    const properties = feature.group === '标记' && feature.category.startsWith('label_')
      ? { place: feature.category.slice('label_'.length) }
      : {};
    return { name: feature.name, properties };
  }
  return feature.name ? { name: feature.name } : {};
}
