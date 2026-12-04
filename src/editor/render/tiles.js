import { FeatureSpatialIndex } from '../geometry/spatial-index.js';
import {isAdministrativeBoundary,isAdministrativeRelation,administrativeBoundaryIds,administrativeLabelIndex,boundaryLabelGroups} from '../model/administrative-boundaries.js';
import { administrativeTextStyle } from '../model/administrative-style.js';
import { roadWidth } from './road-width.js';
import { drivingSide } from '../model/driving-side.js';
import {featureOpacity}from'../model/layer-opacity.js';
import { nodeWindow } from '../geometry/node-window.js';
import { compareGrade } from '../geometry/paint-order.js';
import { allNodes, containsPoint } from '../geometry/rings.js';
import { gradeLookup } from '../geometry/structure-grade.js';
import { roadPaintOrder } from '../state/settings.js';
import { directionVisible } from './scale.js';
import { category } from '../model/model.js';
import { read } from '../entities/tag-keys.js';
import { resolveField, freeTag } from '../model/properties.js';

const fieldOf = (feature, key) =>
  resolveField(feature.category, key) || freeTag(key);
const onewayOf = (feature) => read(feature, fieldOf(feature, 'oneway'));
import { multipolygonMemberWayIds } from './relation.js';
import { labelMetrics } from '../model/catalog.js';
import { isRoad } from '../model/catalog.js';
import { settings, minimumZoom, osmZoom, defaultPriority } from '../state/settings.js';
import {
  resolvedTextStyle,
  resolvedStyle,
  isStyledRoad,
  ownsObjectStyle,
  objectVisibilityAllowed,
  objectLabelPriorityAllowed,
  withStyleResolutionCache,
} from '../model/style-resolver.js';
import {
  measure,
  atDistance,
  sliceLine,
  bounds,
  overlaps,
  pointInPolygon,
  polygonArea,
} from '../geometry/line-math.js';

// Keep the public name for existing consumers; storage is now a packed tree.
export { BoundsIndex as SpatialTiles } from './bounds-index.js';
import { BoundsIndex as SpatialTiles } from './bounds-index.js';
import { DynamicBoundsIndex } from './bounds-index.js';
import { textFootprints, textCollides, footprintBounds, lineGlyphAnglesFit } from './text-collision.js';
import { smartMemberParts } from '../../smart-roads/model/smart-member.js';
import {waterSurfaceLayout,isWaterSurface} from '../geometry/water-surfaces.js';
import {waterLabelAnchor} from './area-label.js';
import {areaIconAnchor,areaIconVisible} from './area-icon.js';
import { renderFields } from './entry.js';

const displayLevelOverride = (p, feature) => {
  const display = renderFields(p, feature).display || {};
  return ownsObjectStyle(feature)
    ? (display.minZoom ?? 0)
    : objectVisibilityAllowed(p, feature) && display.minZoom !== undefined
      ? display.minZoom
      : (p.extensions?.display?.minZoom?.[feature.category] ?? display.minZoom);
};
const displayLevelMax = (p, feature) => {
  const display = renderFields(p, feature).display || {};
  return ownsObjectStyle(feature)
    ? display.maxZoom
    : objectVisibilityAllowed(p, feature) && display.maxZoom !== undefined
      ? display.maxZoom
      : (p.extensions?.display?.maxZoom?.[feature.category] ?? display.maxZoom);
};
import { isTextFeature as isLabelFeature } from '../model/catalog.js';
const labelText = (feature, zoom = Infinity) => {
  const name = String(feature?.name || '').trim(),
    ref = String((feature ? read(feature, fieldOf(feature, 'ref')) : '') || '').trim();
  if (feature?.category !== 'motorway_junction') return name;
  if (zoom < 14) return ref || name;
  if (zoom >= 14 && name && ref) return `${name}\n${ref}`;
  return name || ref;
};
const objectVisibleAtZoom = (p, f, z) => {
  const display = renderFields(p, f).display || {};
  return !settings(p).lodEnabled ||
    !objectVisibilityAllowed(p, f) ||
    (z >= (display.minZoom ?? -Infinity) && z <= (display.maxZoom ?? Infinity));
};
// Sparse optional reference styles use the same starting values as the
// editor; enabling one cannot silently inherit the road-name heuristics.
const roadReferenceOptions = (ref, zoom) => {
  if (!ref) return null;
  const options = { minZoom: 13, maxZoom: 24, sizePx: 10, color: '#333333', ...ref };
  // The stock 10 px shield follows the Carto close-zoom scale without
  // duplicating a global road-reference object in every zoom range. A user
  // supplied non-default size is an explicit fixed override.
  if (Number(options.sizePx) === 10) options.sizePx = zoom >= 18 ? 12 : zoom >= 16 ? 11 : 10;
  return options;
};
export const geometryVisibleAtZoom = (p, feature, zoom) =>
  !settings(p).lodEnabled ||
  feature.extensions?.svgSource ||
  (zoom >= minimumZoom(category(feature.category), p, displayLevelOverride(p, feature)) &&
    (displayLevelMax(p, feature) == null || zoom <= Number(displayLevelMax(p, feature))));
function minimumLabelZoom(project, feature, options, priority) {
  if (options.minZoom != null) return options.minZoom;
  const fallbackPriority = objectLabelPriorityAllowed(project, feature)
    ? defaultPriority(feature, project)
    : priority;
  return Math.max(2, 19 - fallbackPriority / 7);
}

export const labelVisibleAtZoom = (p, feature, zoom, scale = 2 ** zoom / 156543.033928, renderOptions = {}) => {
  if(featureOpacity(p,feature)<=0)return false;
  if (!objectVisibleAtZoom(p, feature, zoom)) return false;
  if (feature.geometry === 'line' && read(feature, fieldOf(feature, 'ref'))) {
    const ref = roadReferenceOptions(resolvedStyle(p, feature, zoom).roadRef, zoom);
    if (ref?.enabled && zoom >= (ref.minZoom ?? 0) && zoom <= (ref.maxZoom ?? 24)) return true;
  }
  const boundaryName=renderOptions.administrativeBoundaryNames && isAdministrativeBoundary(feature,p) &&
    p.relations.some(r=>isAdministrativeRelation(r) && administrativeBoundaryIds(r).includes(feature.id));
  if (!labelText(feature, zoom) && !boundaryName) return false;
  const resolved = resolvedTextStyle(p, feature, zoom),
    options = boundaryName ? administrativeTextStyle(p, feature.category, resolved) : resolved,
    priority = options.priority ?? defaultPriority(feature, p),
    min = minimumLabelZoom(p, feature, options, priority),
    max = options.maxZoom == null ? Infinity : Number(options.maxZoom);
  if(options.opacity===0)return false;
  if (settings(p).lodEnabled && (zoom < min || zoom > max)) return false;
  // OSM Carto only labels sufficiently large building footprints
  // (addressing.mss: #building-text [way_pixels > 3000]).  Applying the
  // authored threshold to every building category prevents a small named
  // commercial building from appearing at the same zoom as a city block.
  if (feature.geometry === 'polygon' && options.areaMinPx > 0) {
    const points = feature.nodes.map((id) => p.nodes[id]).filter(Boolean),
      holes=(feature.holes||[]).reduce((sum,ids)=>sum+polygonArea(ids.map(id=>p.nodes[id]).filter(Boolean)),0);
    if ((polygonArea(points)-holes) * scale * scale < Number(options.areaMinPx)) return false;
  }
  return true;
};
export const geometryPaintedAtZoom=(p,f,z)=>{
  if(!geometryVisibleAtZoom(p,f,z)||featureOpacity(p,f)<=0)return false;
  const style=resolvedStyle(p,f,z);if(style.opacity===0)return false;
  return f.geometry !== 'point' || (style.iconVisible ?? !isLabelFeature(f)) === true;
};
const paintWidth = (p, f) => resolvedStyle(p, f).widthM ?? 0;
const featurePoints = (p, f) => f.nodes.map((id) => p.nodes[id]);
export function roadSpatialIndex(p, features, scale) {
  const roads = features.filter((f) => isStyledRoad(p, f, osmZoom(scale)));
  const index = new FeatureSpatialIndex(p, roads);
  const metadata = new Map();
  let padding = 16 / scale;
  for (const f of roads) {
    const width = roadWidth(p, f, scale);
    metadata.set(f, { width, grade: gradeLookup(f) });
    padding = Math.max(padding, width / 2 + 16 / scale);
  }
  const cells=new Map(),cellSize=128/scale;
  return {
    query(box) {
      const padded={
        x: box.x - padding,
        y: box.y - padding,
        x2: box.x2 + padding,
        y2: box.y2 + padding,
      },cell={x:Math.floor(padded.x/cellSize)*cellSize,y:Math.floor(padded.y/cellSize)*cellSize,x2:Math.ceil(padded.x2/cellSize)*cellSize,y2:Math.ceil(padded.y2/cellSize)*cellSize},key=[cell.x,cell.y,cell.x2,cell.y2].join(':');
      let nearby=cells.get(key);
      if(!nearby){nearby=index.query(index.segments,cell);cells.set(key,nearby);if(cells.size>256)cells.delete(cells.keys().next().value);}
      nearby=nearby.filter(({a,b})=>Math.min(a.x,b.x)<=padded.x2&&Math.max(a.x,b.x)>=padded.x&&Math.min(a.y,b.y)<=padded.y2&&Math.max(a.y,b.y)>=padded.y);
      return nearby.map((segment) => ({
        feature: segment.f,
        a: segment.a,
        b: segment.b,
        index: segment.index,
        ...metadata.get(segment.f),
      }));
    },
  };
}
function visibleRange(path, viewport, pad) {
  if (!viewport) return [0, path.length];
  const box = {
    x: viewport.x - pad,
    y: viewport.y - pad,
    x2: viewport.x + viewport.w + pad,
    y2: viewport.y + viewport.h + pad,
  };
  let start = Infinity,
    end = -Infinity;
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1],
      b = path.points[i],
      dx = b.x - a.x,
      dy = b.y - a.y,
      len = path.stations[i] - path.stations[i - 1];
    let lo = 0,
      hi = 1;
    for (const [d, c] of [
      [-dx, a.x - box.x],
      [dx, box.x2 - a.x],
      [-dy, a.y - box.y],
      [dy, box.y2 - a.y],
    ]) {
      if (Math.abs(d) < 1e-12) {
        if (c < 0) {
          lo = 1;
          break;
        }
      } else {
        const t = c / d;
        if (d > 0) hi = Math.min(hi, t);
        else lo = Math.max(lo, t);
        if (lo > hi) break;
      }
    }
    if (lo > hi) continue;
    start = Math.min(start, path.stations[i - 1] + lo * len);
    end = Math.max(end, path.stations[i - 1] + hi * len);
  }
  return Number.isFinite(start) ? [Math.max(0, start - pad), Math.min(path.length, end + pad)] : null;
}
export function arrowLayout(
  p,
  f,
  scale,
  features = p.features,
  cacheHidden = false,
  viewport = null,
  sharedIndex = null,
) {
  const config = settings(p);
  if (f.extensions?.displayUnion) return [];
  if (!isStyledRoad(p, f, osmZoom(scale)) || !['yes', '-1', 'no'].includes(onewayOf(f))) return [];
  // An undivided smart road is a single shared carriageway.  It has no
  // directional lanes to annotate, even though its materialized path uses
  // `oneway: no` for ordinary road semantics.
  const parentId = f.extensions?.smartPart?.parent;
  const smartParent = parentId && (p.smartParents?.get?.(parentId) || p.features?.find((item) => item.id === parentId));
  if (onewayOf(f) === 'no' && smartParent?.extensions?.smartRoad?.mode === 'undivided') return [];
  if (!cacheHidden && !directionVisible(scale, config.arrowMinZoom)) return [];
  const grade = gradeLookup(f);
  const width = roadWidth(p, f, scale),
    arrowColor = resolvedStyle(p, f, osmZoom(scale)).arrowColor || '#596660',
    two = onewayOf(f) === 'no';
  const points = featurePoints(p, f),
    path = measure(points),
    spacing = (resolvedStyle(p, f, osmZoom(scale)).arrowSpacingPx || config.arrowSpacingPx) / scale;
  // Build only the visible arc of a line. A global counter used to stop after the
  // first 1000 markers, which made arrows disappear from the far end of a long road.
  // A visible tile may use at most 4000 markers; the interval expands only for an
  // unusually wide view, keeping the spacing uniform inside that view.
  const range = visibleRange(path, viewport, Math.max(width / 2, 24 / scale));
  if (!range) return [];
  const baseStep = two ? spacing / 2 : spacing,
    maxMarkers = viewport ? 4000 : 1000,
    requested = (range[1] - range[0]) / baseStep,
    step = baseStep * Math.max(1, requested / maxMarkers);
  const others = (sharedIndex ? [] : features)
    .filter((g) => g !== f && isStyledRoad(p, g, osmZoom(scale)))
    .flatMap((g) => {
      const points = featurePoints(p, g),
        width = roadWidth(p, g, scale),
        grade = gradeLookup(g),
        items = [];
      for (let i = 1; i < points.length; i++)
        items.push({ feature: g, points, a: points[i - 1], b: points[i], width, index: i - 1, grade });
      return items;
    });
  // Avoid scanning every road for every arrow. The previous all-pairs check could
  // allocate billions of temporary values on a dense map and exhaust commit memory.
  const nearby = sharedIndex || new SpatialTiles(Math.max(64 / scale, 256));
  if (!sharedIndex) for (const g of others) nearby.insert(g, bounds([g.a, g.b], g.width / 2 + 16 / scale));
  const sharp = path.stations.filter((s, i) => {
    if (i === 0 || i === points.length - 1) return true;
    const a = points[i - 1],
      b = points[i],
      c = points[i + 1],
      ab = Math.hypot(b.x - a.x, b.y - a.y),
      bc = Math.hypot(c.x - b.x, c.y - b.y);
    return !ab || !bc || ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (ab * bc) < 0.94;
  });
  const out = [];
  const pairs = new Map();
  let index = Math.max(0, Math.floor(range[0] / step / (two ? 2 : 1)) * (two ? 2 : 1));
  for (
    let d = index * step + step / 2;
    d < Math.min(path.length - 12 / scale, range[1] + (two ? step : 0));
    d += step, index++
  ) {
    let low = 0,
      high = sharp.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sharp[middle] < d) low = middle + 1;
      else high = middle;
    }
    if (Math.abs((sharp[low] ?? Infinity) - d) < 16 / scale || Math.abs((sharp[low - 1] ?? -Infinity) - d) < 16 / scale)
      continue;
    const q = atDistance(path, d),
      sign = two ? (index % 2 === 0 ? 1 : -1) : onewayOf(f) === '-1' ? -1 : 1,
      offset = two ? (width / 4) * sign * (drivingSide(p, f) === 'left' ? -1 : 1) : 0;
    const mark = {
      x: q.x - q.uy * offset,
      y: q.y + q.ux * offset,
      angle: (Math.atan2(q.uy, q.ux) * 180) / Math.PI + (sign < 0 ? 180 : 0),
      distance: d,
      sign,
      id: f.id,
      color: arrowColor,
    };
    const radius = Math.max(width / 2, 24 / scale),
      candidates = nearby.query({ x: mark.x - radius, y: mark.y - radius, x2: mark.x + radius, y2: mark.y + radius });
    if (
      candidates.some(
        (g) =>
          g.feature !== f &&
          (() => {
            const a = g.a,
              b = g.b,
              dx = b.x - a.x,
              dy = b.y - a.y,
              squared = dx * dx + dy * dy;
            if (squared < 1e-18) return false;
            const t = Math.max(0, Math.min(1, ((mark.x - a.x) * dx + (mark.y - a.y) * dy) / squared)),
              px = a.x + dx * t,
              py = a.y + dy * t;
            if (Math.hypot(mark.x - px, mark.y - py) >= g.width / 2 + 12 / scale) return false;
            const len = Math.sqrt(squared),
              parallel = len && Math.abs(((b.x - a.x) * q.ux + (b.y - a.y) * q.uy) / len) > 0.94;
            const ga = grade(q.index + q.t),
              gb = g.grade(g.index + t);
            const above =
              compareGrade(ga, gb) > 0 ||
              (compareGrade(ga, gb) === 0 &&
                (roadPaintOrder(f, g.feature) > 0 ||
                  (roadPaintOrder(f, g.feature) === 0 &&
                    (width > g.width ||
                      (width === g.width && p.features.indexOf(f) > p.features.indexOf(g.feature))))));
            return !(parallel && above);
          })(),
      )
    )
      continue;
    if (two) {
      const pair = Math.floor(index / 2);
      if (!pairs.has(pair)) pairs.set(pair, []);
      pairs.get(pair).push(mark);
    } else out.push(mark);
  }
  if (two) for (const marks of pairs.values()) if (marks.length === 2) out.push(...marks);
  return out;
}
export function labelLayout(p, features, scale, viewport = null, revision = null, renderOptions = {}) {
  let waterLabels;
  const administrativeSource=p.viewportSource||p;
  const administrativeIndex=renderOptions.administrativeBoundaryNames && administrativeSource.relations.some(r=>isAdministrativeRelation(r))
    ? administrativeLabelIndex(administrativeSource) : null;
  const makeCollisionIndex = () => {
    const index = new DynamicBoundsIndex(128 / scale);
    let next = 0;
    return { insert: (mark, box) => index.insert(++next, mark, box), query: (box) => index.query(box) };
  };
  const config = settings(p),
    zoom = osmZoom(scale),
    collision = makeCollisionIndex(),
    labelCollision = makeCollisionIndex(),
    groupedCollisions = new Map(),
    result = [];
  const collisionGrid = (group) => {
    if (!group) return labelCollision;
    if (!groupedCollisions.has(group)) groupedCollisions.set(group, makeCollisionIndex());
    return groupedCollisions.get(group);
  };
  // Separate drawing layers still share Mapnik's default collision detector.
  // Only an explicitly authored collisionGroup creates an independent grid.
  // Resolve text styles once per feature before sorting. The previous
  // comparator called the style resolver for every comparison (O(n log n))
  // and made dense label scenes noticeably stall while editing or zooming.
  const sorted = features
    .flatMap((feature) => {
      if (!objectVisibleAtZoom(p, feature, zoom)) return [];
      const textName = labelText(feature, zoom);
      const boundary = administrativeIndex && isAdministrativeBoundary(feature, p);
      const hasRef = feature.geometry === 'line' && String(read(feature, fieldOf(feature, 'ref')) || '').trim();
      if (!textName && !boundary && !hasRef) return [];
      const resolved = resolvedTextStyle(p, feature, zoom);
      const options = boundary ? administrativeTextStyle(p, feature.category, resolved) : resolved;
      const priority = options.priority ?? defaultPriority(feature, p),
        out = [];
      if(boundary) {
        const groups=boundaryLabelGroups(administrativeSource,feature,administrativeIndex);
        for(const group of groups)if(!(options.areaMinPx>0 && group.area*scale*scale<options.areaMinPx))out.push({feature,
          options:{...options,offsetPx:group.side*Math.abs(options.offsetPx??10),position:'line'},
          textName:group.name,priority,administrativeSide:group.side});
        if(!groups.length && textName)out.push({feature,options,textName,priority});
      } else if (textName) out.push({ feature, options, textName, priority });
      const ref = hasRef && roadReferenceOptions(resolvedStyle(p, feature, zoom).roadRef, zoom);
      if (ref?.enabled) {
        const refs = hasRef
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean);
        const maxChars = ref.maxChars ?? 11,
          maxRows = ref.maxRows ?? 4;
        // Preserve all refs, distributing long lists across adjacent shields.
        for (let i = 0; i < refs.length; i += maxRows) {
          const lines = refs.slice(i, i + maxRows);
          if (lines.some((s) => s.length > maxChars)) continue;
          out.push({
            feature,
            options: {
              ...ref,
              weight: 400,
              position: ref.placement === 'line' ? 'line' : 'center',
              haloPx: ref.placement === 'line' ? 1 : 0,
              haloColor: ref.placement === 'line' ? '#ffffff' : 'none',
            },
            textName: lines.join('\n'),
            priority: priority + 1,
            ref,
            refIndex: i / maxRows,
          });
        }
      }
      return out;
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        Number(isLabelFeature(b.feature)) - Number(isLabelFeature(a.feature)) ||
        a.feature.id.localeCompare(b.feature.id),
    );
  const seenPointLabels = new Map();
  const seenReferences = new Map();
  const seenLineNames = new Map();
  for (const item of sorted) {
    const f = item.feature,
      options = item.options,
      priority = item.priority,
      minZoom = minimumLabelZoom(p, f, options, priority),
      maxZoom = options.maxZoom == null ? Infinity : Number(options.maxZoom);
    if (options.opacity != null && Number(options.opacity) === 0) continue;
    if (config.lodEnabled && (zoom < minZoom || zoom > maxZoom)) continue;
    if (f.geometry === 'polygon' && options.areaMinPx > 0) {
      const polygon = f.nodes.map((id) => p.nodes[id]).filter(Boolean);
      if (polygonArea(polygon) * scale * scale < Number(options.areaMinPx)) continue;
    }
    const metrics = labelMetrics({ ...f, name: item.textName }, scale, options),
      size = metrics.sizePx,
      width = metrics.width,
      height = metrics.height,
      pad = (metrics.marginPx ?? 5) / scale,
      offset = (options.offsetPx ?? 0) / scale;
    const labelNodes =
      f.nodes.length > 4096
        ? Array.from({ length: 4096 }, (_, i) => f.nodes[Math.floor((i * (f.nodes.length - 1)) / 4095)])
        : f.nodes;
    const points = labelNodes.map((id) => p.nodes[id]),
      lineGroup = options.collisionGroup || null,
      accept = (mark, box) => {
        if (viewport && !overlaps(box, viewport)) return false;
        if(item.administrativeSide)mark.compoundOwner='administrative:'+f.id;
        const margin = item.ref ? (item.ref.marginPx ?? 0) / scale : pad;
        mark.footprints = textFootprints(
          mark,
          mark.kind === 'shield' ? mark.widthPx / scale : width,
          mark.kind === 'shield' ? mark.heightPx / scale : height,
          margin,
        );
        const collisionBox = footprintBounds(mark.footprints);
        const path = mark.kind === 'line' ? measure(mark.points) : null;
        const anchor = path ? atDistance(path, path.length / 2) : mark;
        const refKey = item.ref && item.textName;
        if (
          refKey &&
          (seenReferences.get(refKey) || []).some(
            (q) => Math.hypot(q.x - anchor.x, q.y - anchor.y) < (item.ref.repeatDistancePx ?? 400) / scale,
          )
        )
          return false;
        const nameKey = mark.kind === 'line' && !item.ref && item.textName;
        if (
          nameKey &&
          (seenLineNames.get(nameKey) || []).some(
            (q) => Math.hypot(q.x - anchor.x, q.y - anchor.y) < (options.repeatDistancePx ?? 50) / scale,
          )
        )
          return false;
        // A point place name can arrive through both a place layer and an
        // imported/derived point carrying the same name. Keep the highest
        // priority instance and suppress only a near duplicate; linear road
        // labels remain free to repeat along their own geometry.
        const pointName = isLabelFeature(f) ? metrics.lines.join('\n').trim() : '';
        const nameAnchor = pointName ? { x: mark.anchorX ?? mark.x, y: mark.anchorY ?? mark.y } : null;
        const priorName = pointName && seenPointLabels.get(pointName);
        if (priorName && Math.hypot(nameAnchor.x - priorName.x, nameAnchor.y - priorName.y) < 28 / scale) return false;
        if (
          !lineGroup &&
          !isLabelFeature(f) &&
          config.labelCollision &&
          options.allowOverlap !== true &&
          collision.query(collisionBox).some((other) => textCollides(mark, other))
        )
          return false;
        const labelGrid = collisionGrid(lineGroup);
        if (
          config.labelCollision &&
          options.allowOverlap !== true &&
          labelGrid.query(collisionBox).some((other) => textCollides(mark, other))
        )
          return false;
        if (config.labelCollision && options.allowOverlap !== true) labelGrid.insert(mark, collisionBox);
        if (!lineGroup && !isLabelFeature(f) && options.allowOverlap !== true) collision.insert(mark, collisionBox);
        if (pointName) seenPointLabels.set(pointName, nameAnchor);
        if (refKey) {
          if (!seenReferences.has(refKey)) seenReferences.set(refKey, []);
          seenReferences.get(refKey).push(anchor);
        }
        if (nameKey) {
          if (!seenLineNames.has(nameKey)) seenLineNames.set(nameKey, []);
          seenLineNames.get(nameKey).push(anchor);
        }
        result.push({
          ...mark,
          box,
          id: f.id,
          category: f.category,
          name: metrics.lines.join('\n'),
          size,
          priority,
          color: options.color,
          weight: options.weight,
          fontStyle: options.fontStyle,
          fontFamily: options.fontFamily,
          haloColor: options.haloColor,
          opacity: options.opacity,
          halo: options.haloPx ?? (isLabelFeature(f) ? 1.5 : 1),
          collisionGroup: lineGroup || undefined,
          lineHeightPx: metrics.lineHeightPx,
          ...(item.ref ? { roadRef: item.ref } : {}),
          ...(item.administrativeSide ? {administrativeSide:item.administrativeSide} : {}),
        });
        return true;
      };
    if (item.ref && item.ref.placement !== 'line') {
      const path = measure(points),
        ref = item.ref;
      const longest = Math.max(...metrics.lines.map((line) => line.length), 1);
      const w =
        Math.max(width * scale, Math.ceil(longest * (ref.fontWidthPx ?? size * 0.62))) +
        2 * (ref.paddingXPx ?? 4) +
        (ref.strokeWidthPx ?? 1);
      const h =
        Math.max(height * scale, Math.ceil(metrics.lines.length * (ref.fontHeightPx ?? size * 1.21))) +
        2 * (ref.paddingYPx ?? 2) +
        (ref.strokeWidthPx ?? 1);
      const spacing = Math.max(ref.spacingPx ?? 760, w + (ref.marginPx ?? 40)) / scale;
      const visible = visibleRange(path, viewport, Math.max(w, h) / scale);
      if (!visible || path.length < w / scale) continue;
      const first = path.length < spacing ? path.length / 2 : spacing / 2;
      const start = first + Math.max(0, Math.ceil((visible[0] - first) / spacing)) * spacing;
      for (let d = start; d < Math.min(path.length, visible[1]); d += spacing) {
        const q = atDistance(path, d + ((item.refIndex || 0) * (w + 8)) / scale);
        const box = {
          x: q.x - w / scale / 2,
          y: q.y - h / scale / 2,
          x2: q.x + w / scale / 2,
          y2: q.y + h / scale / 2,
        };
        const mark = { kind: 'shield', x: q.x, y: q.y, angle: 0, widthPx: w, heightPx: h };
        accept(mark, box);
      }
    } else if (f.geometry === 'line' && options.position !== 'horizontal') {
      // Candidate windows follow actual text advance, not the editing hit box.
      const path = measure(points),
        spacing = Math.max(width * scale * 1.6 + 35, options.spacingPx ?? config.labelSpacingPx) / scale,
        span = width + 4 / scale;
      if (path.length < span) continue;
      const advances = [...metrics.lines.join('')].map((c) => ((/[^\u0000-\u00ff]/.test(c) ? 1 : 0.58) * size) / scale);
      const range = visibleRange(path, viewport, span);
      if (!range) continue;
      const first = path.length < spacing ? path.length / 2 : spacing / 2;
      const start = first + Math.max(0, Math.ceil((range[0] - first) / spacing)) * spacing;
      for (let d = start; d < Math.min(path.length - span / 2, range[1]); d += spacing) {
        if (result.length > 15000) break;
        for (const delta of [0, -spacing / 4, spacing / 4, -spacing / 2, spacing / 2]) {
          const station = d + delta,
            start = station - span / 2,
            end = station + span / 2;
          if (start < 0 || end > path.length) continue;
          let section = sliceLine(path, start, end);
          const direction = atDistance(path, station);
          if (!lineGlyphAnglesFit(section, advances)) continue;
          if (direction.ux < 0) section = section.reverse();
          const shift =
            (options.position === 'left' ? -1 : options.position === 'right' ? 1 : 0) * (height * 0.8 + 2 / scale) +
            offset;
          const basePoints = section.map((q) => ({ ...q }));
          section = section.map((q) => ({ x: q.x - direction.uy * shift, y: q.y + direction.ux * shift }));
          // The collision box already follows the complete text path.  Expanding
          // it by 1.3 text heights on both sides made two parallel roads only
          // 55 world units apart collide at z16 even when their glyphs did not
          // touch, which removed nearly every road name in dense networks.
          const box = bounds(section, height * 0.6 + pad);
          if (
            accept(
              {
                kind: 'line',
                points: section,
                basePoints,
                nx: -direction.uy,
                ny: direction.ux,
                offsetPx: shift * scale,
              },
              box,
            )
          )
            break;
        }
      }
    } else {
      let center = points[0],
        angle = options.angle ?? 0;
      if (f.geometry === 'line') center = atDistance(measure(points), measure(points).length / 2);
      if (f.geometry === 'polygon') {
        const box = bounds(points);
        center = {
          x: points.reduce((s, q) => s + q.x, 0) / points.length,
          y: points.reduce((s, q) => s + q.y, 0) / points.length,
        };
        if (!containsPoint(p, f, center)) {
          let found = null;
          for (let x = 1; x < 5 && !found; x++)
            for (let y = 1; y < 5; y++) {
              const q = { x: box.x + ((box.x2 - box.x) * x) / 5, y: box.y + ((box.y2 - box.y) * y) / 5 };
              if (containsPoint(p, f, q)) {
                found = q;
                break;
              }
            }
          center = found || center;
        }
        if (
          options.angle === undefined &&
          ['water', 'sea', 'reservoir'].includes(f.category) &&
          box.y2 - box.y > (box.x2 - box.x) * 1.5
        )
          angle = -90;
        if(isWaterSurface(f)) {
          waterLabels ??= waterSurfaceLayout(p,p.features,osmZoom(scale));
          const anchor=waterLabelAnchor(waterLabels,f,width+2*pad,height+2*pad,angle);
          if(!anchor)continue;
          center=anchor;
        }
        const marker=resolvedStyle(p,f,osmZoom(scale)).areaIcon;
        if(areaIconVisible(p,f,marker,osmZoom(scale))) {
          const anchor=areaIconAnchor(p,f,(marker.sizePx||14)/scale,revision);
          if(anchor) {
            center={x:anchor.x,y:anchor.y+(marker.sizePx||14)/2/scale+height/2+2/scale};
            if(![[-width/2,-height/2],[width/2,-height/2],[width/2,height/2],[-width/2,height/2]].every(([x,y])=>containsPoint(p,f,{x:center.x+x,y:center.y+y})))continue;
          }
        }
      }
      const centeredText = isLabelFeature(f) && !options.position && !geometryPaintedAtZoom(p, f, zoom);
      const placements = f.geometry === 'point' && !centeredText
          ? [
              [0, -height - 7 / scale],
              [width / 2 + 10 / scale, 0],
              [-width / 2 - 10 / scale, 0],
              [0, height + 9 / scale],
              [width / 2 + 8 / scale, -height],
              [-width / 2 - 8 / scale, -height],
            ]
          : [[0, 0]];
      const manual =
        options.position === 'left' ? 2 : options.position === 'right' ? 1 : options.position === 'below' ? 3 : 0;
      const preferredBelow = f.geometry === 'point' && options.position === 'below-first';
      const gap = (Number(options.dy) || 0) / scale;
      const choices =
        preferredBelow
          ? [[0, height / 2 + gap], [0, -height / 2 - gap], [width / 2 + gap, 0], [-width / 2 - gap, 0]]
          : f.geometry === 'point' && options.position === 'center'
          ? [[0, 0]]
          : f.geometry === 'point' && options.position === 'below' && Number.isFinite(Number(options.dy))
            ? [[0, Number(options.dy) / scale + height / 2]]
            : options.position && options.position !== 'auto'
              ? [placements[manual] || placements[0]]
              : placements;
      for (const [dx, dy] of choices) {
        const x = center.x + dx,
          y = center.y + dy + offset,
          rad = (angle * Math.PI) / 180,
          w = Math.abs(Math.cos(rad)) * width + Math.abs(Math.sin(rad)) * height,
          h = Math.abs(Math.sin(rad)) * width + Math.abs(Math.cos(rad)) * height;
        const box = { x: x - w / 2 - pad, y: y - h / 2 - pad, x2: x + w / 2 + pad, y2: y + h / 2 + pad };
        if (
          accept(
            {
              kind: 'point',
              x,
              y,
              angle,
              anchorX: center.x,
              anchorY: center.y,
              offsetXPx: (x - center.x) * scale,
              offsetYPx: (y - center.y) * scale,
            },
            box,
          )
        )
          break;
      }
    }
  }
  return result;
}
// Geometry and decoration indexes share world-space tiles. The cache is revision scoped,
// so changing neighbouring roads invalidates collision results as well as the edited line.
export class VectorTileCache {
  constructor() {
    this.revision = null;
    this.project = null;
    this.levels = new Map();
    this.stats = { builds: 0, arrowBuilds: 0 };
    this.retainedPaint = null;
    this.retainedLabels = null;
    this.roadGeometry = null;
    this.pointAppend = null;
    this.sourceProject = null;
    this.sourceRevision = null;
    this.sourceIndex = null;
    this.sourcePaintOrder = null;
    this.sourceFeatures = null;
    this.sourceLength = 0;
    this.sourceById = null;
    this.sourceParentOf = null;
    this.sourceChildrenOf = null;
    this.sourceNodeOwners = null;
    this.sourceSVGNodes = null;
    this.sourceDirty = new Map();
    this.sourceDirtyIndex = new DynamicBoundsIndex();
    this.sourceViews = new Map();
  }
  invalidate() {
    this.retainedPaint = null;
    this.retainedLabels = null;
    this.roadGeometry = null;
    this.pointAppend = null;
    this.revision = null;
    this.project = null;
    this.levels.clear();
    this.sourceProject = null;
    this.sourceRevision = null;
    this.sourceIndex = null;
    this.sourcePaintOrder = null;
    this.sourceFeatures = null;
    this.sourceById = null;
    this.sourceParentOf = null;
    this.sourceChildrenOf = null;
    this.sourceNodeOwners = null;
    this.sourceSVGNodes = null;
    this.sourceDirty.clear();
    this.sourceDirtyIndex = new DynamicBoundsIndex();
    this.sourceViews.clear();
  }
  sourceBounds(project, feature) {
    // Source candidates must include the painted stroke, not just its centreline.
    // This also keeps a wide SVG path clickable away from its geometric axis.
    const svgPathSource =
      feature.extensions?.svgSource && !feature.extensions?.svgTextBox && (feature.nodes || []).length > 1;
    const padding = feature.geometry === 'line' || svgPathSource ? Math.max(0, paintWidth(project, feature) / 2) : 0;
    if ((feature.nodes || []).length > 4096) {
      const roots = nodeWindow(project, feature).roots.filter(Boolean);
      return roots.length
        ? {
            x: Math.min(...roots.map((root) => root.x)) - padding,
            y: Math.min(...roots.map((root) => root.y)) - padding,
            x2: Math.max(...roots.map((root) => root.x2)) + padding,
            y2: Math.max(...roots.map((root) => root.y2)) + padding,
          }
        : null;
    }
    let x = Infinity, y = Infinity, x2 = -Infinity, y2 = -Infinity;
    const textBox = feature.extensions?.svgTextBox;
    for (const id of feature.nodes || []) {
      const point = project.nodes[id];
      if (!point) continue;
      if (textBox)
        return { x: point.x + textBox.x, y: point.y + textBox.y, x2: point.x + textBox.x2, y2: point.y + textBox.y2 };
      x = Math.min(x, point.x);
      y = Math.min(y, point.y);
      x2 = Math.max(x2, point.x);
      y2 = Math.max(y2, point.y);
    }
    return x === Infinity ? null : { x: x - padding, y: y - padding, x2: x2 + padding, y2: y2 + padding };
  }
  markSourceDirty(project, revision, featureIds, nodeIds = [], nodeOwnershipUnchanged = false) {
    if (
      this.sourceProject !== project ||
      this.sourceFeatures !== project.features ||
      this.sourceLength !== project.features.length ||
      !this.sourceIndex
    )
      return false;
    const ids = new Set(featureIds);
    for (const node of nodeIds) for (const owner of this.sourceNodeOwners.get(node) || []) ids.add(owner);
    const queue = [...ids];
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index];
      for (const related of [...(this.sourceParentsOf?.get(id) || []), ...(this.sourceChildrenOf.get(id) || [])]) {
        if (!related || ids.has(related)) continue;
        ids.add(related);
        queue.push(related);
      }
    }
    for (const id of ids) {
      const feature = this.sourceById.get(id);
      if (feature && project.features[this.sourcePaintOrder.get(id)] !== feature) return false;
      if (feature) {
        // Station edits replace node chains. Register the new nodes too so
        // a subsequent shared-node drag invalidates every current owner.
        if (nodeIds.length && !nodeOwnershipUnchanged) this.indexSourceNodeOwners(feature);
        const box = this.sourceBounds(project, feature);
        this.sourceDirty.set(id, { feature, box });
        this.sourceDirtyIndex.insert(id, feature, box);
      }
    }
    for (const node of nodeIds) if (!Object.hasOwn(project.nodes, node)) this.sourceNodeOwners.delete(node);
    this.sourceRevision = revision;
    this.sourceViews.clear();
    return true;
  }
  patchSourceHistory(project, revision, changes, nodeIds) {
    if (this.sourceProject !== project || this.sourceRevision !== revision - 1 || !this.sourceIndex ||
        changes.size > 1024 || [...changes.values()].some(({ before, after }) =>
          before?.extensions?.svgSource || after?.extensions?.svgSource)) return false;
    for (const [id, { before }] of changes)
      if (this.sourceById.get(id) !== before) return false;
    for (const [id, { before, after }] of changes) {
      if (before) {
        for (const node of allNodes(before)) {
          const owners = this.sourceNodeOwners.get(node);
          if (owners?.size === 1 && owners.has(id)) this.sourceNodeOwners.delete(node);
          else owners?.delete(id);
        }
        for (const parent of this.sourceParentsOf.get(id) || []) {
          const siblings = this.sourceChildrenOf.get(parent).filter(child => child !== id);
          if (siblings.length) this.sourceChildrenOf.set(parent, siblings);
          else this.sourceChildrenOf.delete(parent);
        }
        this.sourceParentsOf.delete(id);
        this.sourceParentOf.delete(id);
      }
      if (after) {
        this.sourceById.set(id, after);
        this.indexSourceRelations(after);
        this.indexSourceNodeOwners(after);
      } else {
        this.sourceById.delete(id);
        this.sourceDirty.set(id, null);
        this.sourceDirtyIndex.remove(id);
      }
    }
    if (this.sourceFeatures !== project.features) {
      this.sourceFeatures = project.features;
      this.sourceLength = project.features.length;
      this.sourcePaintOrder = new Map(project.features.map((feature, index) => [feature.id, index]));
    }
    return this.markSourceDirty(project, revision, changes.keys(), nodeIds, true);
  }
  appendSourcePoints(project, revision) {
    const fromRevision = this.sourceRevision, start = this.sourceLength;
    const appended = this.appendSourceFeatures(project, revision, true);
    this.pointAppend = appended && project.features.slice(start).every((f) => !f.name && !read(f, fieldOf(f, 'ref')))
      ? { project, fromRevision, revision } : null;
    return appended;
  }
  removeSourcePointTail(project, revision, feature, removedNode) {
    if (this.sourceProject !== project || this.sourceFeatures !== project.features || !this.sourceIndex ||
        this.sourceLength !== project.features.length + 1 || this.sourcePaintOrder.get(feature.id) !== project.features.length)
      return false;
    this.sourceById.delete(feature.id);
    this.sourcePaintOrder.delete(feature.id);
    this.sourceParentsOf.delete(feature.id);
    this.sourceDirty.set(feature.id, null); // Mask an entry in the packed index, if present.
    this.sourceDirtyIndex.remove(feature.id);
    for (const id of feature.nodes) {
      const owners = this.sourceNodeOwners.get(id);
      owners?.delete(feature.id);
      if (id === removedNode || !owners?.size) this.sourceNodeOwners.delete(id);
    }
    // As for an icon-only append, there is no text collision candidate to
    // remove, so the exact previous label layout is still usable.
    this.pointAppend = !feature.name && !read(feature, fieldOf(feature, 'ref'))
      ? { project, fromRevision: this.sourceRevision, revision } : null;
    this.sourceLength = project.features.length;
    this.sourceRevision = revision;
    this.sourceViews.clear();
    return true;
  }
  // Only callers that append objects without changing existing geometry may
  // use this path. Bounds and node ownership of the new objects are inserted
  // into the dynamic tree; the original packed tree remains valid.
  appendSourceFeatures(project, revision, pointsOnly = false) {
    if (
      this.sourceProject !== project ||
      this.sourceFeatures !== project.features ||
      !this.sourceIndex ||
      project.features.length < this.sourceLength
    )
      return false;
    const added = project.features.slice(this.sourceLength);
    if (
      added.some(
        (feature) =>
          (pointsOnly && feature.geometry !== 'point') ||
          feature.extensions?.svgSource ||
          feature.extensions?.smartMember ||
          feature.extensions?.smartPart,
      )
    )
      return false;
    for (const [offset, feature] of added.entries()) {
      this.sourcePaintOrder.set(feature.id, this.sourceLength + offset);
      this.sourceById.set(feature.id, feature);
      const box = this.sourceBounds(project, feature);
      this.sourceDirty.set(feature.id, { feature, box });
      this.sourceDirtyIndex.insert(feature.id, feature, box);
      this.sourceParentsOf?.set(feature.id, []);
      this.indexSourceNodeOwners(feature);
    }
    this.sourceLength = project.features.length;
    this.sourceRevision = revision;
    this.sourceViews.clear();
    return true;
  }
  indexSourceNodeOwners(feature) {
    // Most nodes have just one owner. Share its read-only set across that
    // feature, and allocate a separate set only where ownership overlaps.
    const single = new Set([feature.id]);
    const add = (id) => {
      const previous = this.sourceNodeOwners.get(id);
      if (!previous) this.sourceNodeOwners.set(id, single);
      else if (!previous.has(feature.id)) {
        if (previous.size === 1) this.sourceNodeOwners.set(id, new Set([...previous, feature.id]));
        else previous.add(feature.id);
      }
    };
    for (const id of feature.nodes || []) add(id);
    for (const ring of feature.holes || []) for (const id of ring) add(id);
  }
  indexSourceRelations(feature) {
    const parent = feature.extensions?.smartMember?.parent || feature.extensions?.smartPart?.parent;
    const parents = [...new Set([parent, ...smartMemberParts(feature).map(part => part.parent)].filter(Boolean))];
    this.sourceParentsOf.set(feature.id, parents);
    if (parent) this.sourceParentOf.set(feature.id, parent);
    for (const id of parents) {
      if (!this.sourceChildrenOf.has(id)) this.sourceChildrenOf.set(id, []);
      this.sourceChildrenOf.get(id).push(feature.id);
    }
  }
  sourceCandidates(box) {
    const result = this.sourceIndex.query(box).filter((feature) => !this.sourceDirty.has(feature.id));
    result.push(...this.sourceDirtyIndex.query(box));
    return result;
  }
  // Select persisted source objects before smart-road derivation.  Previous
  // builds generated every carriageway, junction, label and arrow on the map
  // and only then queried the viewport.  This source tile is the real LOD
  // boundary: objects outside the padded visible tiles, and detail hidden at
  // the current absolute zoom interval, never enter the expensive runtime
  // scene at all.
  sourceView(p, revision, scale, viewport, visible = () => true, labelDraft = null, renderOptions = {}) {
    return withStyleResolutionCache(()=>this.sourceViewPrepared(p,revision,scale,viewport,visible,labelDraft,renderOptions));
  }
  ensureSourceIndex(p, revision) {
    if (this.sourceProject !== p || this.sourceRevision !== revision) {
      if (typeof window !== 'undefined') window.__ofmpSourceViewRebuilds = (window.__ofmpSourceViewRebuilds || 0) + 1;
      this.sourceProject = p;
      this.sourceRevision = revision;
      this.pointAppend = null;
      this.sourceViews.clear();
      this.sourceFeatures = p.features;
      this.sourceLength = p.features.length;
      this.sourcePaintOrder = new Map(p.features.map((feature, index) => [feature.id, index]));
      this.sourceById = new Map(p.features.map((feature) => [feature.id, feature]));
      this.sourceParentOf = new Map();
      this.sourceParentsOf = new Map();
      this.sourceChildrenOf = new Map();
      this.sourceNodeOwners = new Map();
      this.sourceSVGNodes = new Set();
      this.sourceDirty.clear();
      this.sourceDirtyIndex = new DynamicBoundsIndex();
      const index = new SpatialTiles();
      for (const feature of p.features) {
        const box = this.sourceBounds(p, feature);
        if (box) index.insert(feature, box);
        this.indexSourceRelations(feature);
        if (feature.extensions?.svgSource) {
          for (const id of feature.nodes || []) this.sourceSVGNodes.add(id);
          for (const ring of feature.holes || []) for (const id of ring) this.sourceSVGNodes.add(id);
          continue;
        }
        this.indexSourceNodeOwners(feature);
      }
      this.sourceIndex = index;
    }
  }
  sourceViewPrepared(p, revision, scale, viewport, visible = () => true, labelDraft = null, renderOptions = {}) {
    if (!viewport) return { project: p, key: 'all' };
    this.ensureSourceIndex(p, revision);
    const detailed = osmZoom(scale) >= 20;
    const tile = detailed ? Math.max(64, 1024 / Math.max(scale, 1e-9)) : Math.max(512, 1024 / Math.max(scale, 1e-9));
    const x = Math.floor(viewport.x / tile) * tile;
    const y = Math.floor(viewport.y / tile) * tile;
    const x2 = Math.ceil((viewport.x + viewport.w) / tile) * tile;
    const y2 = Math.ceil((viewport.y + viewport.h) / tile) * tile;
    const level = osmZoom(scale).toPrecision(15);
    const key = [level, x, y, x2, y2, labelDraft?.id || '', renderOptions.administrativeBoundaryNames ? 1 : 0].join(':');
    if (this.sourceViews.has(key)) return this.sourceViews.get(key);

    const pad = detailed ? Math.max(50, 300 / Math.max(scale, 1e-9)) : Math.max(500, 300 / Math.max(scale, 1e-9));
    const candidates = this.sourceCandidates({ x: x - pad, y: y - pad, x2: x2 + pad, y2: y2 + pad });
    const zoom = osmZoom(scale);
    const selected = new Set(
      candidates
        .filter(
          (feature) =>
            visible(feature) &&
            feature.category !== 'relation_part' &&
            (feature.extensions?.svgSource ||
              geometryVisibleAtZoom(p, feature, zoom) ||
              // A place name may have a wider range than its point/icon
              // geometry. Keep the source feature in the tile for label
              // layout, while the renderer still suppresses its geometry.
              labelVisibleAtZoom(
                p,
                labelDraft?.id === feature.id && !feature.name?.trim()
                  ? { ...feature, name: labelDraft.name }
                  : feature,
                zoom,
                scale,
                renderOptions,
              )),
        )
        .map((feature) => feature.id),
    );
    // A materialised member and its source road are one editing family. Keep
    // both whenever either one reaches a tile so junction and override logic
    // sees the same topology as a whole-map render.
    const queue = [...selected];
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index];
      for (const relative of [...(this.sourceParentsOf?.get(id) || []), ...(this.sourceChildrenOf.get(id) || [])]) {
        if (!relative || selected.has(relative)) continue;
        selected.add(relative);
        queue.push(relative);
      }
    }
    const features = [...selected]
      .map((id) => this.sourceById.get(id))
      .filter(Boolean)
      .sort((a, b) => this.sourcePaintOrder.get(a.id) - this.sourcePaintOrder.get(b.id));
    const project = {
      ...p,
      features,
      // Runtime previews and source identity belong to the actual open
      // project, while this object only describes the visible source tile.
      viewportSource: p,
      extensions: {
        ...p.extensions,
        // Crossing-specific overlap records are retained only as old-file
        // data. The height-only renderer must not copy or scan them per tile.
        lineOverlaps: [],
      },
    };
    if (typeof window !== 'undefined') window.__ofmpSourceViewBuilds = (window.__ofmpSourceViewBuilds || 0) + 1;
    const result = {
      project,
      key,
      bounds: { x: x - pad, y: y - pad, w: x2 - x + 2 * pad, h: y2 - y + 2 * pad, x2: x2 + pad, y2: y2 + pad },
    };
    this.sourceViews.set(key, result);
    // A source view keeps a feature array plus its tile bounds alive. Keeping
    // twelve historical windows made low-zoom panning retain many complete
    // smart-road source slices in Chromium's native renderer. Four windows
    // cover the current view and the usual drag hysteresis while bounding the
    // retained memory; the source spatial index remains shared and unchanged.
    if (this.sourceViews.size > 4) this.sourceViews.delete(this.sourceViews.keys().next().value);
    return result;
  }
  querySource(p, revision, scale, box, visible = () => true) {
    return withStyleResolutionCache(() => {
      this.ensureSourceIndex(p, revision);
      const zoom = osmZoom(scale);
      return this.sourceCandidates(box).filter(feature => visible(feature) &&
        (geometryPaintedAtZoom(p, feature, zoom) || labelVisibleAtZoom(p, feature, zoom, scale)));
    });
  }
  layout(p, revision, scale, visible = () => true, labelViewport = null, includeLabels = true, retainedLabels = null, renderOptions = {}) {
    return withStyleResolutionCache(()=>this.layoutPrepared(p,revision,scale,visible,labelViewport,includeLabels,retainedLabels,renderOptions));
  }
  layoutPrepared(p, revision, scale, visible = () => true, labelViewport = null, includeLabels = true, retainedLabels = null, renderOptions = {}) {
    if (this.project !== p || this.revision !== revision) {
      this.levels.clear();
      this.project = p;
      this.revision = revision;
    }
    // Label layout is one of the most expensive parts of a scene build. Keep
    // the label-free raster/planet/export passes on a separate cache entry so
    // they do not spend time measuring and colliding text that will never be
    // painted. The default remains the historical label-enabled behaviour for
    // callers that do not pass the sixth argument.
    const key = `${scale.toPrecision(12)}:${includeLabels ? 1 : 0}:${renderOptions.administrativeBoundaryNames ? 1 : 0}`;
    if (this.levels.has(key)) return this.levels.get(key);
    const zoom = osmZoom(scale),
      geometryFeatures = [],
      features = [],
      sourceFeatures = [],
      geometry = new SpatialTiles(512 / scale),
      sourceGeometry = new SpatialTiles(512 / scale),
      decorations = retainedLabels || new SpatialTiles(512 / scale),
      multipolygonMembers = multipolygonMemberWayIds(p);
    for (const feature of p.features) {
      if (!visible(feature)) continue;
      // The member layer is geometry-only and never paints on its own.
      if (feature.category === 'relation_part') continue;
      // Multipolygon outers/inners are geometry for the relation. Painting them
      // as ordinary features would cover the hole and double-fill the area.
      if (multipolygonMembers.has(feature.id)) continue;
      if (feature.extensions?.svgSource) sourceFeatures.push(feature);
      else if (geometryVisibleAtZoom(p, feature, zoom)) {
        geometryFeatures.push(feature);
        features.push(feature);
      } else if (labelVisibleAtZoom(p, feature, zoom, scale, renderOptions)) features.push(feature);
    }
    for (const f of geometryFeatures) {
      if (f.nodes.length > 4096) {
        const roots = nodeWindow(p, f).roots.filter(Boolean),
          pad = Math.max(100 / scale, paintWidth(p, f));
        geometry.insert(f, {
          x: Math.min(...roots.map((r) => r.x)) - pad,
          y: Math.min(...roots.map((r) => r.y)) - pad,
          x2: Math.max(...roots.map((r) => r.x2)) + pad,
          y2: Math.max(...roots.map((r) => r.y2)) + pad,
        });
        continue;
      }
      geometry.insert(f, bounds(featurePoints(p, f), Math.max(100 / scale, paintWidth(p, f))));
    }
    // SVG paths remain selectable, but are kept in a lightweight bounds index. They
    // are rendered by the reference image and must not enter road, label or arrow
    // calculations for every imported node.
    for (const f of sourceFeatures) {
      if (f.extensions?.svgTextBox) {
        const q = p.nodes[f.nodes[0]],
          b = f.extensions.svgTextBox;
        sourceGeometry.insert(f, { x: q.x + b.x, y: q.y + b.y, x2: q.x + b.x2, y2: q.y + b.y2 });
        continue;
      }
      const root=nodeWindow(p,f).roots[0],pad=Math.max(2/scale,paintWidth(p,f));
      if(root)sourceGeometry.insert(f,{x:root.x-pad,y:root.y-pad,x2:root.x2+pad,y2:root.y2+pad});
    }
    if (includeLabels && !retainedLabels)
      for (const mark of labelLayout(p, features, scale, labelViewport, this.revision, renderOptions)) decorations.insert(mark, mark.box);
    const entry = {
      project: p,
      features,
      geometryVisible: new Set(geometryFeatures.map((f) => f.id)),
      sourceFeatures,
      paintOrder: new Map(features.map((f, i) => [f.id, i])),
      geometry,
      sourceGeometry,
      decorations,
      scale,
      roadIndex: null,
      arrowViews: new Map(),
      allArrows: null,
      // At close zoom a 2048 m arrow cache tile queried roads far outside
      // the viewport on every edit. Keep a modest world-space floor so a
      // nearby edit rebuilds only the arrows the screen can actually use.
      arrowTileSize: Math.max(4096 / scale, 64),
    };
    this.levels.set(key, entry);
    this.stats.builds++;
    // A level contains the complete feature/label/road index, not merely a
    // viewport tile. Keeping historical fractional zoom levels retained a
    // second and third full smart-road scene after every wheel gesture. The
    // renderer must have a hard one-scene memory bound.
    if (this.levels.size > 1) this.levels.delete(this.levels.keys().next().value);
    return entry;
  }
  query(entry, viewport, displayScale = entry.scale) {
    const showArrows = directionVisible(displayScale, settings(entry.project).arrowMinZoom);
    if (showArrows && !entry.roadIndex) entry.roadIndex = roadSpatialIndex(entry.project, entry.features, entry.scale);
    if (!viewport) {
      if (showArrows && !entry.allArrows) {
        entry.allArrows = [];
        for (const f of entry.features.filter((f) => isStyledRoad(entry.project, f, osmZoom(entry.scale)))) {
          this.stats.arrowBuilds++;
          for (const q of arrowLayout(entry.project, f, entry.scale, [], true, null, entry.roadIndex))
            entry.allArrows.push({ kind: 'arrow', ...q });
        }
      }
      return {
        features: entry.features,
        marks: [...entry.decorations.all(), ...(showArrows ? entry.allArrows : [])],
      };
    }
    const pad = 100 / entry.scale,
      box = {
        x: viewport.x - pad,
        y: viewport.y - pad,
        x2: viewport.x + viewport.w + pad,
        y2: viewport.y + viewport.h + pad,
      };
    // Arrows are already hidden at this display scale. Building their segment
    // and avoidance layout here only to filter every mark out in drawing()
    // costs a full road pass on each edit at overview zoom.
    if (!showArrows) return { features: entry.geometry.query(box), marks: entry.decorations.query(box) };
    const tile = entry.arrowTileSize,
      rx = Math.floor(viewport.x / tile) * tile,
      ry = Math.floor(viewport.y / tile) * tile,
      rx2 = Math.ceil((viewport.x + viewport.w) / tile) * tile,
      ry2 = Math.ceil((viewport.y + viewport.h) / tile) * tile,
      region = { x: rx, y: ry, w: Math.max(tile, rx2 - rx), h: Math.max(tile, ry2 - ry) },
      key = [rx, ry, region.w, region.h].join(','),
      arrowMarks = entry.arrowViews.get(key) || [];
    if (!entry.arrowViews.has(key)) {
      const candidates = entry.geometry.query({
          x: region.x - pad,
          y: region.y - pad,
          x2: region.x + region.w + pad,
          y2: region.y + region.h + pad,
        }),
        roads = candidates.filter((f) => isStyledRoad(entry.project, f, osmZoom(entry.scale)));
      for (const f of roads) {
        this.stats.arrowBuilds++;
        for (const q of arrowLayout(entry.project, f, entry.scale, [], true, region, entry.roadIndex))
          arrowMarks.push({ kind: 'arrow', ...q });
      }
      entry.arrowViews.set(key, arrowMarks);
      if (entry.arrowViews.size > 8) {
        const first = entry.arrowViews.keys().next().value;
        entry.arrowViews.delete(first);
      }
    }
    const marks = [...entry.decorations.query(box), ...arrowMarks].filter(
      (m) => m.kind !== 'arrow' || (m.x >= box.x && m.x <= box.x2 && m.y >= box.y && m.y <= box.y2),
    );
    return { features: entry.geometry.query(box), marks };
  }
}
