import { osmRef } from '../entities/ref.js';
import { read } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { pointInPolygon } from '../geometry/line-math.js';
import { closedRingNodes, stitchChains } from '../geometry/stitch.js';
import { layerOpacity } from '../model/layer-opacity.js';
import {
  RELATION_DEFAULT_STYLES,
  relationAreaCategory,
  relationCategoryOf,
  relationTypeOf,
} from '../model/relation-catalog.js';
import { memberId, relationMembers } from '../model/relation-model.js';
import { applyTextureVisibility } from '../model/style-resolver.js';
import { esc, fillPatternDefinition } from './render.js';

const RELATION_GROUP = '关系';
// Multipolygon members paint through the relation, not as their own features.
// Without this the outer ring fills (hiding the hole) and shared rings draw twice.
export function multipolygonMemberWayIds(project) {
  const ids = new Set();
  for (const relation of project?.relations || []) {
    if (relationTypeOf(relation) !== 'multipolygon') continue;
    for (const member of relation.members || [])
      if (member.type === 'way') ids.add(memberId(member));
  }
  return ids;
}
// Administrative boundaries are aggregated by a relation, but every member is
// already a rendered node/way feature. Giving the relation its own paint made
// each shared boundary draw once per adjacent area on top of the member's own
// style, so these types deliberately contribute no markup.
const NON_RENDERING_RELATION_TYPES = new Set(['boundary', 'administrative-boundary']);
export const relationRenders = (relation) =>
  !NON_RENDERING_RELATION_TYPES.has(relationTypeOf(relation));
const clampOpacity = (value) => Math.max(0, Math.min(1, value));

const geometryCache = new WeakMap();
const cacheFor = (project) => {
  let cache = geometryCache.get(project);
  if (!cache) geometryCache.set(project, (cache = new Map()));
  return cache;
};

const featureOf = (project, id) => (project?.features || []).find((feature) => feature.id === id) || null;
const nodeOf = (project, id) => project?.nodes?.[id] || null;

const wayNodeIds = (project, member) => {
  if (member?.type !== 'way') return null;
  const feature = featureOf(project, memberId(member));
  return feature && Array.isArray(feature.nodes) ? feature.nodes : null;
};

const toPoints = (project, ids) =>
  (ids || []).map((id) => nodeOf(project, id)).filter(Boolean);

export { stitchChains } from '../geometry/stitch.js';

const ringArea = (points) => {
  let area = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++)
    area += points[j].x * points[i].y - points[i].x * points[j].y;
  return area / 2;
};

const roleChains = (project, members, role) => {
  const chains = [];
  for (const member of members) {
    const wanted = role === 'outer' ? member.role === 'outer' || !member.role : member.role === role;
    if (!wanted || member.type !== 'way') continue;
    const feature = featureOf(project, memberId(member));
    const ids = feature ? closedRingNodes(feature) : null;
    if (ids && ids.length > 1) chains.push(ids);
  }
  return chains;
};

function multipolygonGeometry(project, members) {
  const outer = stitchChains(roleChains(project, members, 'outer'));
  const inner = stitchChains(roleChains(project, members, 'inner'));
  const rings = outer.rings.map((nodes) => ({ nodes, holes: [] }));
  const unassignedInners = [];

  for (const hole of inner.rings) {
    const probe = toPoints(project, hole)[0];
    if (!probe) continue;
    let target = null;
    let targetArea = Infinity;
    for (const ring of rings) {
      const points = toPoints(project, ring.nodes);
      if (points.length < 3 || !pointInPolygon(probe, points)) continue;
      const area = Math.abs(ringArea(points));
      if (area < targetArea) {
        targetArea = area;
        target = ring;
      }
    }
    if (target) target.holes.push(hole);
    else unassignedInners.push(hole);
  }

  return {
    kind: 'multipolygon',
    rings,
    open: [...outer.open, ...inner.open],
    branched: [...new Set([...outer.branched, ...inner.branched])],
    unassignedInners,
    error: outer.rings.length ? null : 'no-outer',
  };
}

function pathGeometry(project, members) {
  const paths = [];
  const points = [];
  for (const member of members) {
    if (member.type === 'way') {
      const ids = wayNodeIds(project, member);
      if (ids && ids.length > 1) paths.push({ role: member.role || '', nodes: ids });
    } else if (member.type === 'node') {
      const point = nodeOf(project, memberId(member));
      if (point) points.push({ role: member.role || '', node: memberId(member), point });
    }
  }
  return { kind: 'path', paths, points };
}

const endpointNear = (project, ids, reference) => {
  if (!ids || !reference) return null;
  const candidates = [nodeOf(project, ids[0]), nodeOf(project, ids[ids.length - 1])].filter(Boolean);
  return candidates.reduce(
    (best, point) => (!best || Math.hypot(point.x - reference.x, point.y - reference.y) <
      Math.hypot(best.x - reference.x, best.y - reference.y) ? point : best),
    null,
  );
};

function restrictionGeometry(project, members) {
  const via = members.find((member) => member.role === 'via' && member.type === 'node');
  const viaPoint = via ? nodeOf(project, memberId(via)) : null;
  const fromWay = members.find((member) => member.role === 'from' && member.type === 'way');
  const toWay = members.find((member) => member.role === 'to' && member.type === 'way');
  return {
    kind: 'restriction',
    viaPoint,
    from: endpointNear(project, fromWay && wayNodeIds(project, fromWay), viaPoint),
    to: endpointNear(project, toWay && wayNodeIds(project, toWay), viaPoint),
  };
}

/**
 * Resolve relation geometry from member ways/nodes. `revision` enables a small
 * cache keyed by revision + member order; callers that omit it always rebuild.
 */
export function relationGeometry(project, relation, { revision = null } = {}) {
  if (!relation?.id) return null;
  const members = relationMembers(project, relation);
  const key = revision === null ? null : `${revision}|${relation.id}|${JSON.stringify(members)}`;
  if (key) {
    const hit = cacheFor(project).get(key);
    if (hit) return hit;
  }
  const type = relationTypeOf(relation);
  let geometry;
  if (type === 'multipolygon') geometry = multipolygonGeometry(project, members);
  else if (type === 'restriction') geometry = restrictionGeometry(project, members);
  else geometry = pathGeometry(project, members);
  geometry.type = type;
  if (key) {
    const cache = cacheFor(project);
    if (cache.size > 2000) cache.clear();
    cache.set(key, geometry);
  }
  return geometry;
}

/**
 * Render-layer view of one relation. Layered runtime handles already expose the
 * same fields on the relation record, so both shapes stay readable.
 */
function relationRenderFields(project, relation) {
  const stored = project?.render?.entities?.[osmRef('relation', relation.id)] || {};
  // The live relation is authoritative; the stored entry is the load-time
  // fallback. Keeping the old order made a cleared live style invisible because
  // the stale stored copy still won.
  return {
    style: { ...(stored.style || {}), ...(relation?.style || {}) },
    styleRanges: relation?.styleRanges ?? stored.styleRanges ?? [],
    display: { ...(stored.display || {}), ...(relation?.display || {}) },
  };
}

const styleRangesAt = (ranges, zoom) => {
  const layers = {};
  for (const range of Array.isArray(ranges) ? ranges : []) {
    if (!range || !range.style) continue;
    if (zoom != null) {
      const min = Number(range.minZoom ?? 0);
      const max = Number(range.maxZoom ?? 24);
      if (zoom < min || zoom > max) continue;
    }
    Object.assign(layers, range.style);
  }
  return layers;
};

/**
 * Visibility, lock, opacity and zoom limits for a relation pseudo layer. The
 * same keys as ordinary layers are honoured, so hiding or locking `关系` also
 * affects every relation type unless a more specific key is used.
 */
export function relationLayerState(project, relation) {
  const category = relationCategoryOf(relationTypeOf(relation));
  const areaCategory = relationAreaCategory(relation);
  const layers = project?.extensions?.layers || {};
  const hidden = new Set(layers.hidden || []);
  const locked = new Set(layers.locked || []);
  const display = relationRenderFields(project, relation).display;
  const config = project?.extensions?.display || {};
  const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  const minZoom = number(display.minZoom) ?? number(config.minZoom?.[category]) ?? 0;
  const maxZoom = number(display.maxZoom) ?? number(config.maxZoom?.[category]) ?? 24;
  const ownOpacity = number(display.opacity);
  const opacity = clampOpacity(
    layerOpacity(project, category) * layerOpacity(project, `group:${RELATION_GROUP}`) *
      (areaCategory ? layerOpacity(project, areaCategory) : 1) *
      (ownOpacity == null ? 1 : ownOpacity),
  );
  return {
    category,
    areaCategory,
    hidden:
      hidden.has(category) || hidden.has(`group:${RELATION_GROUP}`) ||
      (areaCategory ? hidden.has(areaCategory) : false) ||
      display.hidden === true || display.visible === false,
    locked:
      locked.has(category) || locked.has(`group:${RELATION_GROUP}`) || display.locked === true,
    opacity,
    minZoom,
    maxZoom,
  };
}

export function relationVisibleAtZoom(project, relation, zoom = null) {
  const state = relationLayerState(project, relation);
  if (state.hidden || state.opacity <= 0) return false;
  if (zoom == null) return true;
  const value = Number(zoom);
  return !Number.isFinite(value) || (value >= state.minZoom && value <= state.maxZoom);
}

export const relationLocked = (project, relation) => relationLayerState(project, relation).locked;
export const relationOpacity = (project, relation) => relationLayerState(project, relation).opacity;

function relationStyle(project, type, relation, zoom = null) {
  const category = relationCategoryOf(type);
  const render = relationRenderFields(project, relation);
  const base = {
    ...(RELATION_DEFAULT_STYLES[category] || {}),
    ...(project?.styles?.[category] || {}),
  };
  const ranges = [
    ...(project?.extensions?.display?.styleRanges?.[category] || []),
    ...(render.styleRanges || []),
  ];
  const style = { ...base, ...styleRangesAt(ranges, zoom), ...render.style };
  return {
    color: style.color || '#6b7280',
    widthPx: Number(style.widthPx) > 0 ? Number(style.widthPx) : 2,
    dashLength: Number(style.dashLength) > 0 ? Number(style.dashLength) : 7,
    dashGap: Number(style.dashGap) > 0 ? Number(style.dashGap) : 4,
    dashed: type === 'boundary' || type === 'administrative-boundary',
  };
}

const ringPath = (project, ids) => {
  const points = toPoints(project, ids);
  if (points.length < 3) return '';
  return `M${points.map((point) => `${point.x} ${point.y}`).join('L')}Z`;
};

function pathMarkup(project, geometry, common, color, scale, selected) {
  const lines = geometry.paths.map((path) => {
    const points = toPoints(project, path.nodes);
    if (points.length < 2) return '';
    return `<polyline points="${points.map((point) => `${point.x},${point.y}`).join(' ')}" ${common}/>`;
  });
  const dots = geometry.points.map((item) =>
    `<circle cx="${item.point.x}" cy="${item.point.y}" r="${(selected ? 5 : 3.5) / scale}" fill="${esc(color)}" stroke="#ffffff" stroke-width="${1 / scale}"/>`,
  );
  return lines.join('') + dots.join('');
}

function labelMarkup(project, relation, geometry, scale) {
  const labels = geometry.points.filter((item) => item.role === 'label' || item.role === 'admin_centre');
  return labels.map((item) => {
    const feature = (project?.features || []).find(
      (candidate) => candidate.geometry === 'point' && candidate.nodes?.[0] === item.node,
    );
    const text = read(relation, freeTag('name')) || relation.name || feature?.name || read(feature, freeTag('name'));
    if (!text) return '';
    return `<text x="${item.point.x}" y="${item.point.y - 8 / scale}" font-size="${13 / scale}" fill="#333333" stroke="#ffffff" stroke-width="${3 / scale}" paint-order="stroke" text-anchor="middle">${esc(text)}</text>`;
  }).join('');
}

function restrictionMarkup(geometry, common, color, scale, selected) {
  if (!geometry.viaPoint) return '';
  const { x, y } = geometry.viaPoint;
  const radius = (selected ? 8 : 6) / scale;
  const links = [geometry.from, geometry.to]
    .filter(Boolean)
    .map((point) => `<line x1="${x}" y1="${y}" x2="${point.x}" y2="${point.y}" ${common} stroke-dasharray="${4 / scale} ${3 / scale}" opacity=".7"/>`)
    .join('');
  return `${links}<circle cx="${x}" cy="${y}" r="${radius}" fill="#ffffff" stroke="${esc(color)}" stroke-width="${2 / scale}"/>` +
    `<path d="M${x - radius * 0.45} ${y - radius * 0.45}L${x + radius * 0.45} ${y + radius * 0.45}M${x + radius * 0.45} ${y - radius * 0.45}L${x - radius * 0.45} ${y + radius * 0.45}" stroke="${esc(color)}" stroke-width="${1.8 / scale}" stroke-linecap="round"/>`;
}

const opacityValue = (value, fallback = 1) => {
  const number = Number(value);
  return Number.isFinite(number) ? clampOpacity(number) : fallback;
};

/** Full layer appearance of the polygon layer a composite face belongs to. */
function areaStyleFor(project, areaCategory, relation, zoom) {
  const ranges = project?.extensions?.display?.styleRanges?.[areaCategory] || [];
  return applyTextureVisibility({
    ...(project?.styles?.[areaCategory] || {}),
    ...styleRangesAt(ranges, zoom),
    ...relationRenderFields(project, relation).style,
  }, zoom);
}

/**
 * Composite faces paint with the same area appearance as ordinary polygons:
 * the layer fill (including its texture), the layer opacity and the optional
 * area outline. Selection is an extra outline instead of a changed base fill.
 */
function areaFillMarkup(relation, style, path, scale, selected, fallbackColor) {
  const color = style.color || fallbackColor;
  const patternId = `relation-fill-${String(relation.id).replace(/[^\w-]/g, '')}`;
  let definition = '';
  let fill = esc(color);
  if (style.fillPattern) {
    const pattern = fillPatternDefinition(style, patternId, color, scale);
    if (pattern) {
      definition = `<defs>${pattern}</defs>`;
      fill = `url(#${patternId})`;
    }
  }
  let body = `${definition}<path d="${path}" fill="${fill}" opacity="${opacityValue(style.opacity)}" fill-rule="evenodd"/>`;
  const strokeWidth = Number(style.areaStrokeWidthPx);
  if (strokeWidth > 0)
    body += `<path d="${path}" fill="none" stroke="${esc(style.edgeColor || '#baa99b')}" stroke-width="${strokeWidth / scale}" opacity="${opacityValue(style.areaStrokeOpacity)}" fill-rule="evenodd"/>`;
  if (selected)
    body += `<path d="${path}" fill="none" stroke="#e8590c" stroke-width="${Math.max(2, 3 / scale)}" fill-rule="evenodd"/>`;
  return body;
}

/** SVG overlay markup for one relation. Coordinates use project metres. */
export function relationMarkup(
  project,
  relation,
  { scale = 1, selected = false, revision = null, zoom = null } = {},
) {
  if (!relationRenders(relation)) return '';
  if (!relationVisibleAtZoom(project, relation, zoom)) return '';
  const geometry = relationGeometry(project, relation, { revision });
  if (!geometry) return '';
  const style = relationStyle(project, geometry.type, relation, zoom);
  const color = selected ? '#e8590c' : style.color;
  const width = ((style.widthPx || 2) / scale) * (selected ? 1.7 : 1);
  const dash = style.dashed && !selected
    ? ` stroke-dasharray="${style.dashLength / scale} ${style.dashGap / scale}"`
    : '';
  const opacity = selected ? 1 : relationOpacity(project, relation);
  const common = `fill="none" stroke="${esc(color)}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"${dash}`;
  let body = '';

  if (geometry.kind === 'multipolygon') {
    const path = [
      ...geometry.rings.map((ring) => ringPath(project, ring.nodes)),
      ...geometry.rings.flatMap((ring) => ring.holes.map((hole) => ringPath(project, hole))),
    ].join('');
    // OSM 常把 natural/landuse 等面积标签放在 multipolygon 关系上。命中内置
    // 面图层时按该图层的完整外观绘制，否则保持关系默认淡色覆盖。
    const areaCategory = relationAreaCategory(relation);
    if (path) {
      if (areaCategory) {
        const areaStyle = areaStyleFor(project, areaCategory, relation, zoom);
        body = areaFillMarkup(relation, areaStyle, path, scale, selected, color);
      } else {
        body = `<path d="${path}" fill="${esc(color)}" fill-opacity="${selected ? 0.28 : 0.16}" fill-rule="evenodd" stroke="${esc(color)}" stroke-width="${width}" stroke-linejoin="round"/>`;
      }
    }
    for (const chain of geometry.open) body += pathMarkup(project, { paths: [{ nodes: chain }], points: [] }, common, color, scale, selected);
  } else if (geometry.kind === 'restriction') {
    body = restrictionMarkup(geometry, common, color, scale, selected);
  } else {
    body = pathMarkup(project, geometry, common, color, scale, selected);
    body += labelMarkup(project, relation, geometry, scale);
  }

  return `<g data-relation-id="${esc(relation.id)}" opacity="${opacity}" pointer-events="none">${body}</g>`;
}

/** Overlay markup for every relation, with the selected ones emphasized. */
export function relationLayerMarkup(
  project,
  { scale = 1, selectedIds = [], skipIds = [], revision = null, zoom = null } = {},
) {
  const skipped = new Set(skipIds);
  const relations = (project?.relations || []).filter(
    (relation) => relationRenders(relation) && !skipped.has(relation.id),
  );
  if (!relations.length) return '';
  const selected = new Set(selectedIds);
  return relations
    .map((relation) => relationMarkup(project, relation, {
      scale,
      selected: selected.has(relation.id),
      revision,
      zoom,
    }))
    .join('');
}

const segmentDistance = (q, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  if (!length2) return Math.hypot(q.x - a.x, q.y - a.y);
  const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / length2));
  return Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
};

const chainDistance = (project, ids, q) => {
  const points = toPoints(project, ids);
  if (points.length === 1) return Math.hypot(points[0].x - q.x, points[0].y - q.y);
  let best = Infinity;
  for (let i = 1; i < points.length; i++)
    best = Math.min(best, segmentDistance(q, points[i - 1], points[i]));
  return best;
};

function geometryDistance(project, geometry, q) {
  if (geometry.kind === 'multipolygon') {
    const inside = geometry.rings.some((ring) => {
      const outer = toPoints(project, ring.nodes);
      if (outer.length < 3 || !pointInPolygon(q, outer)) return false;
      return !ring.holes.some((hole) => pointInPolygon(q, toPoints(project, hole)));
    });
    if (inside) return 0;
    let best = Infinity;
    for (const ring of geometry.rings) {
      best = Math.min(best, chainDistance(project, ring.nodes, q));
      for (const hole of ring.holes) best = Math.min(best, chainDistance(project, hole, q));
    }
    for (const chain of geometry.open) best = Math.min(best, chainDistance(project, chain, q));
    return best;
  }
  if (geometry.kind === 'restriction')
    return geometry.viaPoint
      ? Math.hypot(geometry.viaPoint.x - q.x, geometry.viaPoint.y - q.y)
      : Infinity;
  let best = Infinity;
  for (const path of geometry.paths) best = Math.min(best, chainDistance(project, path.nodes, q));
  for (const item of geometry.points) best = Math.min(best, Math.hypot(item.point.x - q.x, item.point.y - q.y));
  return best;
}

/**
 * Relations that a context menu can offer at a project-space point: first the
 * multipolygons whose interior contains it (smallest area first), then every
 * other relation type near it (nearest first). Boundary relations are included
 * here even though they paint nothing, so the menu is the way to select them.
 */
export function relationCandidatesAt(
  project,
  q,
  { tolerance = 0, revision = null, zoom = null } = {},
) {
  const areas = [];
  const nearby = [];
  for (const relation of project?.relations || []) {
    if (!relationVisibleAtZoom(project, relation, zoom) || relationLocked(project, relation)) continue;
    const geometry = relationGeometry(project, relation, { revision });
    if (!geometry) continue;
    if (geometry.kind === 'multipolygon') {
      const ring = geometry.rings.find((candidate) => {
        const outer = toPoints(project, candidate.nodes);
        if (outer.length < 3 || !pointInPolygon(q, outer)) return false;
        return !candidate.holes.some((hole) => pointInPolygon(q, toPoints(project, hole)));
      });
      if (!ring) continue;
      const outer = toPoints(project, ring.nodes);
      const area = Math.abs(ringArea(outer)) - ring.holes.reduce(
        (sum, hole) => sum + Math.abs(ringArea(toPoints(project, hole))),
        0,
      );
      areas.push({ relation, kind: 'area', area: Math.max(0, area) });
      continue;
    }
    const distance = geometryDistance(project, geometry, q);
    if (!Number.isFinite(distance) || distance > tolerance) continue;
    nearby.push({ relation, kind: 'near', distance });
  }
  const byId = (a, b) => String(a.relation.id).localeCompare(String(b.relation.id));
  areas.sort((a, b) => a.area - b.area || byId(a, b));
  nearby.sort((a, b) => a.distance - b.distance || byId(a, b));
  return [...areas, ...nearby];
}

/**
 * Nearest relation under a project-space point. Ordinary objects are expected
 * to be resolved by the caller first; this is the fallback hit layer.
 */
export function hitRelation(
  project,
  q,
  { tolerance = 0, revision = null, zoom = null, types = null } = {},
) {
  let best = null;
  for (const relation of project?.relations || []) {
    if (types && !types.includes(relationTypeOf(relation))) continue;
    if (!relationVisibleAtZoom(project, relation, zoom) || relationLocked(project, relation)) continue;
    const geometry = relationGeometry(project, relation, { revision });
    const distance = geometryDistance(project, geometry, q);
    if (!Number.isFinite(distance) || distance > tolerance) continue;
    if (!best || distance < best.distance) best = { relationId: relation.id, distance };
  }
  return best;
}

/**
 * Multipolygon paint belongs to the relation, but its outline and nodes remain
 * editable through the real member way. This boundary hit is resolved before
 * the relation's interior hit in the app.
 */
export function hitMultipolygonMemberWay(
  project,
  q,
  { tolerance = 0, zoom = null } = {},
) {
  let best = null;
  const features = new Map((project?.features || []).map((feature) => [feature.id, feature]));
  for (const relation of project?.relations || []) {
    if (relationTypeOf(relation) !== 'multipolygon' ||
        !relationVisibleAtZoom(project, relation, zoom) || relationLocked(project, relation)) continue;
    for (const member of relationMembers(project, relation)) {
      if (member.type !== 'way') continue;
      const feature = features.get(memberId(member));
      if (!feature) continue;
      const distance = chainDistance(project, closedRingNodes(feature), q);
      if (distance > tolerance) continue;
      if (!best || distance < best.distance)
        best = { relationId: relation.id, featureId: feature.id, distance };
    }
  }
  return best;
}

export function relationBounds(project, relation, { revision = null } = {}) {
  const geometry = relationGeometry(project, relation, { revision });
  const points = [];
  const collect = (ids) => {
    for (const point of toPoints(project, ids)) points.push(point);
  };
  if (geometry.kind === 'multipolygon') {
    for (const ring of geometry.rings) {
      collect(ring.nodes);
      for (const hole of ring.holes) collect(hole);
    }
    for (const chain of geometry.open) collect(chain);
  } else if (geometry.kind === 'path') {
    for (const path of geometry.paths) collect(path.nodes);
    for (const item of geometry.points) points.push(item.point);
  } else if (geometry.kind === 'restriction') {
    for (const point of [geometry.viaPoint, geometry.from, geometry.to]) if (point) points.push(point);
  }
  if (!points.length) return null;
  return points.reduce(
    (box, point) => ({
      x: Math.min(box.x, point.x),
      y: Math.min(box.y, point.y),
      x2: Math.max(box.x2, point.x),
      y2: Math.max(box.y2, point.y),
    }),
    { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity },
  );
}
