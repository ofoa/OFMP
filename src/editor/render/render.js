import { canvasColor } from '../model/style-theme.js';
import { areaIconAnchor, areaIconVisible } from './area-icon.js';
import { iconBounds, iconSvgBox, rejectedIcons } from './icon-placement.js';
import { embeddedSvg } from './svg-embed.js';
import {styleLayoutScale} from './style-zoom.js';
import {withDisplayZoom}from '../state/display-zoom.js';
import {sharedOutlinePlan}from'./shared-outline.js';
import { vectorExclusion } from './vector-exclusion.js';
import { lineBuffer } from '../../building/src/parcel-geometry.mjs';
import { areaFillOpacity, areaOutlinePaths } from './area-outline.js';
import { displayCarriageways } from '../../smart-roads/model/display-carriageways.js';
import { joinedRoadEnds, RoadTerminalIndex } from './junction-terminals.js';
import { featureOpacity } from '../model/layer-opacity.js';
import { deriveSmartProject } from '../../smart-roads/model/derived-project.js';
import { roadWidth, roadEdgeWidth, casingEdgeWidthPx, casingInteriorWidthPx } from './road-width.js';
import { referenceMarkup } from './reference.js';
import { referenceVisible, referenceOpacity } from '../model/reference-layer.js';
import { nodeWindow, viewportBounds } from '../geometry/node-window.js';
import { mapSymbol } from './map-symbols.js';
import { linePatternMarkup, visibleLineRange } from './line-pattern.js';
import { structureRank, paintStructure, paintClass, preparedPaintOrder, netArea, sourceArea, trafficArea } from '../geometry/paint-order.js';
import { rings } from '../geometry/rings.js';
import { junctions } from './junctions.js';
import { category } from '../model/model.js';
import { withProjectCatalog } from '../model/project-catalog.js';
import { isRoad, isRail } from '../model/catalog.js';
import { settings, osmZoom } from '../state/settings.js';
import { VectorTileCache, arrowLayout } from './tiles.js';
import { directionVisible } from './scale.js';
import { oceanSurface, surfacePath, waterSurfaceLayout, isWaterCutout, isWaterSurface } from '../geometry/water-surfaces.js';
import { resolvedStyle, lineFamily, withStyleResolutionCache } from '../model/style-resolver.js';
export { arrowLayout };
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export function featureStyle(p, f, scale = null) {
  if (f && framePaths?.project === p && framePaths.scale === scale) {
    const styles = framePaths.styles;
    if (!styles.has(f)) styles.set(f, resolvedStyle(p, f, framePaths.zoom));
    return styles.get(f);
  }
  return resolvedStyle(p, f, scale == null ? null : osmZoom(scale));
}
export const usesScreenWidth = (id) =>
  // Railway strokes are authored in screen pixels. Water and boundary lines
  // use world widths, just like every other ordinary line; treating a river's
  // metre width as a pixel width made narrow water features stay unnaturally
  // thick while zooming out.
  isRail(id);
import { isTextFeature as isLabelFeature } from '../model/catalog.js';
const smartRenderCache = new WeakMap();
export function lineWidth(p, f, scale = 1) {
  if (f && framePaths?.project === p && framePaths.scale === scale) {
    const widths = framePaths.widths;
    if (!widths.has(f)) widths.set(f, withProjectCatalog(p, () => projectLineWidth(p, f, scale)));
    return widths.get(f);
  }
  return withProjectCatalog(p, () => projectLineWidth(p, f, scale));
}
function projectLineWidth(p, f, scale = 1) {
  const s = featureStyle(p, f, scale);
  const family = lineFamily(f, s);
  if(s.widthUnits==='px')return Math.max(0,Number(s.widthPx)||1)/scale;
  if(s.widthUnits==='m')return roadWidth(p,f,scale,s);
  if (family === 'road' || (s.renderMode === 'band' && family !== 'rail' && family !== 'water'))
    return roadWidth(p, f, scale, s);
  // Any explicit pixel width on a non-water line is a screen-space stroke,
  // even when an imported style omitted renderMode. The old branch only
  // recognized renderMode=line (plus rails), so custom lines silently fell
  // back to their metre width and became hairlines at low zoom.
  if (Number(s.widthPx) > 0 && category(f.category).group !== '水系') return Number(s.widthPx) / scale;
  if (s.renderMode === 'line') return (Number(s.widthPx) || 1) / scale;
  if (family === 'rail') return (s.widthPx || s.widthM || 3) / scale;
  if (family === 'water') return Math.max(Number(s.widthM) || 1, 0.8 / scale);
  return Number(s.widthM) > 0 ? Number(s.widthM) : category(f.category)?.widthM || 1;
}
// A closed road (ordinary roundabout or a user-drawn loop) is already a
// continuous carriageway.  Feeding its two closing segments into the generic
// junction fan makes every nearby approach carve a triangular fill out of the
// ring.  Keep the ring in the normal paint pass and let the approach road own
// the junction transition instead.
function pathPoint(q, i) {
  const precision = framePaths?.precision;
  if (!precision) return `${i ? 'L' : 'M'}${q.x},${q.y}`;
  const x = Math.round(q.x * precision) / precision;
  const y = Math.round(q.y * precision) / precision;
  return `${i === 0 ? 'M' : i === 1 ? 'L' : ''}${x},${y}`;
}
// Subpixel thinning for dense scenes (framePaths.precision): vertices that land
// on the same pixel as the previously kept vertex cannot be told apart on
// screen, and the rasteriser pays for every one of them.
function thinPoints(points, tolerance) {
  if (!(tolerance > 0) || points.length < 8) return points;
  const limit = tolerance * tolerance, kept = [points[0]];
  let previous = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    if (!point) continue;
    const dx = point.x - previous.x, dy = point.y - previous.y;
    if (dx * dx + dy * dy < limit) continue;
    kept.push(point);
    previous = point;
  }
  kept.push(points[points.length - 1]);
  // A ring that collapses onto one pixel rasterises pathologically slowly, so
  // keep the original when too little survives.
  return kept.length < 4 ? points : kept;
}
const thinTolerance = () => framePaths?.precision ? 0.5 / (framePaths.scale || 1) : 0;
const fromPoints = points => thinPoints(points, thinTolerance()).map(pathPoint).join(' ');
const renderObjectId = (feature) =>
  feature.extensions?.renderSourceObject ||
  (feature.extensions?.smartPart?.materialized
    ? feature.id
    : feature.extensions?.smartPart?.sourceObject || feature.extensions?.smartPart?.parent || feature.id);
let framePaths = null;
// Vertices that land in the same subpixel cell as the previously kept vertex
// cannot be told apart on screen. Dropping them keeps the first and last
// vertex of every ring, so ends and polygon closure stay exact. Only dense
// scenes ask for it (framePaths.precision), where a path can carry tens of
// thousands of points and the rasteriser pays for each one.
function thinRing(ids, nodes, tolerance) {
  if (!(tolerance > 0) || ids.length < 8) return ids;
  const limit = tolerance * tolerance, kept = [ids[0]];
  let previous = nodes[ids[0]];
  for (let i = 1; i < ids.length - 1; i++) {
    const point = nodes[ids[i]];
    if (!point) continue;
    if (previous) {
      const dx = point.x - previous.x, dy = point.y - previous.y;
      if (dx * dx + dy * dy < limit) continue;
    }
    kept.push(ids[i]);
    previous = point;
  }
  kept.push(ids[ids.length - 1]);
  return kept.length < 4 ? ids : kept;
}
function pathData(p, f) {
  const persistent = framePaths?.project === p && f.geometry === 'line' && !f.holes?.length
    ? framePaths.roadPaths : null;
  const paths = persistent || framePaths?.paths, key = persistent ? f.nodes : f;
  const cached = paths?.get(key);
  if (cached !== undefined) return cached;
  const tolerance = framePaths?.precision ? 1 / (framePaths.scale || 1) : 0;
  const path = rings(f)
    .map(
      (ring) =>
        thinRing(ring, p.nodes, tolerance).map((id, i) => pathPoint(p.nodes[id], i)).join(' ') +
        (f.geometry === 'polygon' ? ' Z' : ''),
    )
    .join(' ');
  paths?.set(key, path);
  return path;
}
function patternBody(value, color) {
  const text = String(value || '').trim();
  if (!text) return '';
  // Accept either a complete <pattern> or an inline SVG fragment. Strip
  // executable/remote content before embedding it in the generated SVG.
  const body = text
    .replace(/^<pattern\b[^>]*>/i, '')
    .replace(/<\/pattern>\s*$/i, '')
    .replace(/^<svg\b[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\s(?:on[a-z]+|href|xlink:href)\s*=\s*(["']).*?\1/gi, '')
    .replace(/currentColor/gi, color);
  return body;
}
function fillPatternDefinition(style, id, color, scale=1) {
  const value = style?.fillPattern;
  if (!value) return null;
  const p = typeof value === 'string' ? { type: 'svg', svg: value } : value;
  if (!p || typeof p !== 'object') return null;
  const size = Math.max(0.01, Number(p.size) || 12),
    width = Math.max(0.01, Number(p.width) || size),
    height = Math.max(0.01, Number(p.height) || size),
    stroke = esc(p.color || color),
    strokeWidth = Math.max(0, Number(p.strokeWidth ?? 1)),
    opacity = Math.max(0, Math.min(1, Number(p.opacity ?? 1))),
    background = p.background || color;
  let body = '';
  switch (p.type || 'svg') {
    case 'dots':
      body = `<circle cx="${width / 2}" cy="${height / 2}" r="${strokeWidth}" fill="${stroke}" opacity="${opacity}"/>`;
      break;
    case 'diagonal':
      body = `<path d="M-${height / 2} ${height / 2}L${width / 2} -${height / 2}M0 ${height}L${width} 0M${width / 2} ${height + height / 2}L${width + height / 2} ${height / 2}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"/>`;
      break;
    case 'crosshatch':
      body = `<path d="M0 0L${width} ${height}M${width} 0L0 ${height}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"/>`;
      break;
    case 'hatch':
      body = `<path d="M0 ${height / 2}H${width}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"/>`;
      break;
    case 'svg':
      {
        const svg=embeddedSvg(p.svg||p.markup,id,{inlinePng:true});
        body=svg?`<svg width="${width}" height="${height}" viewBox="${svg.box.join(' ')}" color="${stroke}" ${svg.paint.map(([key,value])=>`${key}="${esc(value)}"`).join(' ')}>${svg.body}</svg>`:patternBody(p.svg||p.markup,stroke);
        if (opacity !== 1) body = `<g opacity="${opacity}">${body}</g>`;
      }
      break;
    default:
      return null;
  }
  const ratio = 1 / scale;
  const backgroundOpacity = Number(p.backgroundOpacity ?? 1);
  const backgroundAlpha = backgroundOpacity >= 0 && backgroundOpacity < 1 ? ` fill-opacity="${backgroundOpacity}"` : '';
  const tileWidth = width * ratio, tileHeight = height * ratio;
  return `<pattern id="${esc(id)}" patternUnits="userSpaceOnUse" width="${tileWidth}" height="${tileHeight}"><rect width="${tileWidth}" height="${tileHeight}" fill="${esc(background)}"${backgroundAlpha}/><g transform="scale(${ratio})">${body}</g></pattern>`;
}
function pieces(p, f) {
  if (f.geometry !== 'line' || !f.spans?.length) return [f];
  const stations = [0], endpoints = new Map();
  for (const span of f.spans) {
    endpoints.set(span.from, -1);
    endpoints.set(span.to, -1);
  }
  if (endpoints.has(f.nodes[0])) endpoints.set(f.nodes[0], 0);
  for (let i = 1; i < f.nodes.length; i++) {
    if (endpoints.get(f.nodes[i]) === -1) endpoints.set(f.nodes[i], i);
    const a = p.nodes[f.nodes[i - 1]],
      b = p.nodes[f.nodes[i]];
    stations[i] = stations[i - 1] + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0);
  }
  const cuts = new Set([0, f.nodes.length - 1]);
  const spans = f.spans.map((span) => {
    const from = endpoints.get(span.from), to = endpoints.get(span.to);
    cuts.add(from);
    cuts.add(to);
    return { span, start: Math.min(from, to), end: Math.max(from, to) };
  });
  const sorted = [...cuts].filter((n) => n >= 0).sort((a, b) => a - b),
    out = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1],
      b = sorted[i],
      span = spans.find(({ start, end }) => start <= a && end >= b)?.span,
      kind = span?.kind;
    out.push({
      ...f,
      // Rendering fragments are paint units, while selection and persisted
      // topology still belong to the source object. Reusing the source ID for
      // every bridge/ground/tunnel piece collapsed unrelated pieces in Maps
      // and Sets used by the overlap planner.
      id: `${f.id}:structure:${i}`,
      _sourceFeatureId: f.id,
      nodes: f.nodes.slice(a, b + 1),
      structure: kind || f.structure,
      spanId: span?.id,
      // Keep dash phase continuous when one persisted path is split into
      // ground/bridge/tunnel paint fragments. The offset is in the same
      // world-space units as the SVG dasharray values below.
      _dashOffset: stations[a] || 0,
      level: span?.level ?? f.level,
      internalStart: a > 0,
      internalEnd: b < f.nodes.length - 1,
      style: {
        ...f.style,
        ...(a > 0 ? { startCap: 'butt' } : {}),
        ...(b < f.nodes.length - 1 ? { endCap: 'butt' } : {}),
      },
      extensions: { ...f.extensions, renderSourceObject: renderObjectId(f) },
    });
  }
  return out;
}
function dashPhase(p, f, extension, dash, scale) {
  // Surface strokes overlap an internal boundary by `extension` world units.
  // The dash origin belongs to the unextended source station; compensate for
  // that backward shift or every structure fragment restarts with a visible
  // phase jump at the join.
  const configuredPhase = Number(featureStyle(p, f, scale).dashPhase) || 0;
  const origin = (Number(f._dashOffset) || 0) + configuredPhase - (f.internalStart ? Number(extension) || 0 : 0);
  // SVG keeps the dash offset in user units.  Reducing it to one complete
  // dash period avoids precision loss on world-scale projects while retaining
  // exactly the same phase as the cumulative source station.
  const period = Array.isArray(dash)
    ? dash.reduce((sum, value) => sum + value, 0)
    : Number(dash) > 0
      ? Number(dash) * 2
      : 0;
  const phase = period ? ((origin % period) + period) % period : origin;
  return Number.isFinite(phase) ? phase : 0;
}
function dashedPaths(points, { array, phase, viewport }, width, scale, paint) {
  const attributes = (offset) => `stroke-dasharray="${array.join(' ')}"` +
    (offset ? ` stroke-dashoffset="${-offset}"` : '');
  const period = array.reduce((sum, value) => sum + value, 0) * (array.length % 2 ? 2 : 1);
  if (!viewport || osmZoom(scale) < 20 || !(period > 0) || points.length < 2)
    return paint(fromPoints(points), attributes(phase));
  // Chromium expands the entire dashed path before applying the SVG viewport
  // clip. Trim to a padded render window while preserving the source station.
  const pad = width + 16 / scale;
  const bounds = { x: viewport.x - pad, y: viewport.y - pad,
    x2: viewport.x + (viewport.w ?? viewport.width) + pad,
    y2: viewport.y + (viewport.h ?? viewport.height) + pad };
  let station = 0, start = 0, fragment = [], result = '';
  const flush = () => {
    if (fragment.length > 1) {
      const offset = ((phase + start) % period + period) % period;
      result += paint(fromPoints(fragment), attributes(offset));
    }
    fragment = [];
  };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const range = visibleLineRange(a, dx, dy, bounds);
    if (!range || range[0] === range[1]) flush();
    else {
      const [lo, hi] = range;
      if (!fragment.length) {
        start = station + lo * length;
        fragment.push(lo ? { x: a.x + dx * lo, y: a.y + dy * lo } : a);
      }
      fragment.push(hi === 1 ? b : { x: a.x + dx * hi, y: a.y + dy * hi });
      if (hi < 1) flush();
    }
    station += length;
  }
  flush();
  return result;
}
function dashLength(p, f, width, scale, gap = false) {
  // Rail sleepers and tunnel dashes are part of the visible rail width. A
  // fixed three-unit dash becomes a hairline on a wide rail and makes each
  // structure fragment appear to restart its pattern. Keep the minimum
  // readable dash, then grow it with the painted width.
  const s = featureStyle(p, f, scale);
  const configured = Number(gap ? s.dashGap : s.dashLength);
  if (Number.isFinite(configured) && configured > 0)
    return lineFamily(f, s) === 'rail' || s.dashUnits === 'px' ? configured / scale : configured;
  return lineFamily(f, s) === 'rail' ? Math.max(3 / scale, width * 0.7) : 3 / scale;
}
function secondaryStroke(p, f, width, scale, viewport) {
  const s = featureStyle(p, f, scale);
  if (s.secondaryPattern === 'none' || (!s.secondaryColor && !s.secondaryPattern)) return '';
  const color = s.secondaryColor || '#ffffff';
  const ratio = Number(s.secondaryWidthRatio ?? 0.42);
  if (!(ratio > 0)) return '';
  const secondaryWidth = width * ratio;
  const pattern = s.secondaryPattern || 'solid';
  if (pattern === 'solid') return strokePath(p, f, secondaryWidth, color, null, 0, scale);
  const dash =
    Number(s.secondaryDashLength) > 0 ? Number(s.secondaryDashLength) : Math.max(3 / scale, secondaryWidth * 1.5);
  const gap = Number(s.secondaryDashGap) > 0 ? Number(s.secondaryDashGap) : dash;
  const array = Array.isArray(s.secondaryDashArray)
    ? s.secondaryDashArray.map((value) => Number(value) / (s.dashUnits === 'px' ? scale : 1))
    : [dash, gap];
  // The legacy two-value dash/gap pair has a phase period of dash*2.  Only
  // authored multi-part arrays use their complete array period; preserving
  // this distinction keeps existing rail/road phase continuity intact.
  const phasePattern = Array.isArray(s.secondaryDashArray) ? array : dash;
  return strokePath(
    p,
    f,
    secondaryWidth,
    color,
    { array, phase: dashPhase(p, f, 0, phasePattern, scale), viewport },
    0,
    scale,
  );
}
function strokePoints(p, f, width, extend, scale) {
  const points = f.nodes.map((id) => p.nodes[id]);
  let displaced = false;
  // Subpixel overlap at internal structure boundaries prevents a white seam
  // after dragging the shared bridge/ground or tunnel/ground node.
  if(points.length>1)for(const[i,j,key,internal]of [[0,1,'startCap',f.internalStart],[points.length-1,points.length-2,'endCap',f.internalEnd]]){
    if(internal||!f._continuationCaps?.[key])continue;
    const a=points[i],b=points[j],length=Math.hypot(a.x-b.x,a.y-b.y),epsilon=Math.min(1/scale,width/4,length/4);
    if(length){
      points[i] = { x: a.x + (a.x - b.x) / length * epsilon, y: a.y + (a.y - b.y) / length * epsilon };
      displaced = true;
    }
  }
  if (extend && points.length > 1)
    for (const [i, j, enabled] of [
      [0, 1, f.internalStart],
      [points.length - 1, points.length - 2, f.internalEnd],
    ])
      if (enabled) {
        const a = points[i],
          b = points[j],
          l = Math.hypot(a.x - b.x, a.y - b.y);
        if (l) {
          points[i] = { x: a.x + ((a.x - b.x) / l) * extend, y: a.y + ((a.y - b.y) / l) * extend };
          displaced = true;
        }
      }
  return { points, displaced };
}
function strokeEnds(f, s, points) {
  if (points.length < 2 || ['bridge', 'tunnel'].includes(f.structure)) return [];
  return [
    [points[0], points[1], 'startCap'],
    [points.at(-1), points.at(-2), 'endCap'],
  ].map(([q, r, key]) => ({ q, r, cap: f._terminalCaps?.[key] || s[key] || 'round' }));
}
function strokePath(p, f, width, color, dash = null, extend = 0, scale = 1) {
  const { points, displaced } = strokePoints(p, f, width, extend, scale);
  const paint = (d, extra = '') => `<path d="${d}" fill="none" stroke="${esc(color)}" stroke-width="${width}" stroke-linecap="butt" stroke-linejoin="round" ${extra}/>`;
  let result = dash ? dashedPaths(points, dash, width, scale, paint) :
    paint(displaced || f.geometry !== 'line' || f.holes?.length ? fromPoints(points) : pathData(p, f));
  for (const { cap, q, r } of strokeEnds(f, featureStyle(p, f, scale), points)) {
    if (cap === 'round') result += `<circle cx="${q.x}" cy="${q.y}" r="${width / 2}" fill="${esc(color)}"/>`;
    if (cap === 'square') {
      const angle = (Math.atan2(q.y - r.y, q.x - r.x) * 180) / Math.PI;
      result += `<path d="M0 ${-width / 2} H${width / 2} V${width / 2} H0 Z" transform="translate(${q.x} ${q.y}) rotate(${angle})" fill="${esc(color)}"/>`;
    }
  }
  return result;
}

function strokeRegion(p, f, width, scale) {
  const { points } = strokePoints(p, f, width, 0, scale);
  const radius = width / 2;
  if (!(radius > 0)) return [];
  // Match the stroke and its separately painted SVG caps. The subdivision
  // error is bounded in output pixels even for close PDF zooms.
  const tolerance = Math.max(0.001, Math.min(0.05, 0.015 / scale));
  const region = lineBuffer(points, radius, { startCap: 'butt', endCap: 'butt', arcTolerance: tolerance });
  for (const { cap, q, r } of strokeEnds(f, featureStyle(p, f, scale), points)) {
    if (cap === 'round') {
      const count = Math.max(12, Math.ceil(Math.PI / Math.acos(1 - Math.min(1, tolerance / radius))));
      region.push([Array.from({ length: count }, (_, i) => {
        const angle = 2 * Math.PI * i / count;
        return [q.x + radius * Math.cos(angle), q.y + radius * Math.sin(angle)];
      })]);
    }
    if (cap === 'square') {
      const angle = Math.atan2(q.y - r.y, q.x - r.x);
      const dx = Math.cos(angle) * radius, dy = Math.sin(angle) * radius;
      region.push([[
        [q.x + dy, q.y - dx], [q.x + dx + dy, q.y + dy - dx],
        [q.x + dx - dy, q.y + dy + dx], [q.x - dy, q.y + dx],
      ]]);
    }
  }
  return region;
}
function hasStrokeBackground(s) {
  return s.casingPattern !== 'none' && Number(s.backgroundWidthPx) > 0 && !!s.backgroundColor;
}
function strokeBackground(p, f, scale) {
  const s = featureStyle(p, f, scale);
  if (f.extensions?.displaySurfaceOnly || !hasStrokeBackground(s)) return '';
  const opacity = s.opacity === undefined ? '' : ` opacity="${s.opacity}"`;
  return `<g data-stroke-background="${esc(renderObjectId(f))}"${opacity}>${strokePath(
    p, f, Number(s.backgroundWidthPx) / scale, s.backgroundColor, null, 0, scale
  )}</g>`;
}
function casing(p, f, scale, viewport) {
  if (f.extensions?.displaySurfaceOnly) return '';
  const s = featureStyle(p, f, scale);
  if (s.casingPattern === 'none' || (!s.casingPattern && s.renderMode === 'line' && !(Number(s.casingWidthPx) > 0) && !(Number(s.edgeWidthPx) > 0))) return '';
  const w = lineWidth(p, f, scale),
    bridge = f.structure === 'bridge',
    tunnel = f.structure === 'tunnel';
  // The casing is a border around the same physical rail.  Its dash period
  // must be derived from the rail width, rather than from the wider casing;
  // otherwise the casing and inner stroke arrive at every structure boundary
  // with different phases and the dashed rail appears to jump.
  const dashed = s.casingPattern ? s.casingPattern !== 'solid' : tunnel,
    dash = dashed ? dashLength(p, f, w, scale) : 0,
    gap = dashed ? dashLength(p, f, w, scale, true) : 0,
    edgeColor = s.edgeColor || (bridge ? '#292d30' : '#c5bcb0');
  const authoredDash = Number(s.casingDashLength);
  const authoredGap = Number(s.casingDashGap);
  const array = Array.isArray(s.casingDashArray)
    ? s.casingDashArray.map((value) => Number(value) / (s.dashUnits === 'px' ? scale : 1))
    : Number.isFinite(authoredDash) && Number.isFinite(authoredGap)
      ? [authoredDash / (s.dashUnits === 'px' ? scale : 1), authoredGap / (s.dashUnits === 'px' ? scale : 1)]
      : [dash, gap];
  const phasePattern = Array.isArray(s.casingDashArray) ? array : dash;
  // Keep casing and surface dashes on the same source station. Surface
  // fragments overlap internal boundaries by this amount, so the casing
  // phase must use the same reference even though its geometry ends exactly
  // at the boundary.
  const phaseExtension = 2 / scale;
  const interior = casingInteriorWidthPx(s, w * scale);
  const edge = casingEdgeWidthPx(p, f, scale, s, w * scale);
  const casingWidth = Number(s.casingWidthPx) > 0
    ? Math.max(w, Number(s.casingWidthPx) / scale)
    : (interior + 2 * edge) / scale;
  let base = (edge > 0 || Number(s.casingWidthPx) > 0) ? strokePath(
    p,
    f,
    casingWidth,
    edgeColor,
    dashed ? { array, phase: dashPhase(p, f, phaseExtension, phasePattern, scale), viewport } : null,
    0,
    scale,
  ) : '';
  if (s.casingOpacity !== undefined && s.casingOpacity !== 1)
    base = `<g opacity="${s.casingOpacity}">${base}</g>`;
  return `<g data-casing="${esc(renderObjectId(f))}" ${f.spanId ? `data-${tunnel ? 'tunnel' : 'bridge'}="${esc(f.spanId)}"` : ''}${s.opacity !== undefined ? ` opacity="${s.opacity}"` : ''}>${base}</g>`;
}
function surface(p, f, scale, lodScale = scale, viewport = null, separate = false) {
  const s = featureStyle(p, f, scale),
    rail = lineFamily(f, s) === 'rail',
    configuredWidth = lineWidth(p, f, scale),
    w = configuredWidth,
    tunnel = f.structure === 'tunnel',
    color = s.color;
  const pattern = s.pattern || 'solid',
    dashed =
      s.pattern !== undefined
        ? pattern === 'dashed' || pattern === 'dotted'
        : [
            'boundary',
            'path',
            'footway',
            'bridleway',
            'track',
            'cycleway',
            'steps',
            'ferry',
            'construction',
            'rail_construction',
            'rail_disused',
          ].includes(f.category);
  const dash = dashed ? (pattern === 'dotted' ? Math.max(1 / scale, w * 0.2) : dashLength(p, f, w, scale)) : 0,
    gap = dashed ? (pattern === 'dotted' ? Math.max(1.5 / scale, w * 0.8) : dashLength(p, f, w, scale, true)) : 0;
  const extension = 2 / scale;
  const array = Array.isArray(s.dashArray)
    ? s.dashArray.map((value) => Number(value) / (s.dashUnits === 'px' ? scale : 1))
    : [dash, gap];
  const phasePattern = Array.isArray(s.dashArray) ? array : dash;
  let result = s.linePattern?.svg
    ? linePatternMarkup(
        f.nodes.map((id) => p.nodes[id]),
        s.linePattern,
        scale,
        f.id,
        viewport,
      )
    : strokePath(
        p,
        f,
        w,
        color,
        dashed ? { array, phase: dashPhase(p, f, extension, phasePattern, scale), viewport } : null,
        extension,
        scale,
      );
  // Some OSM Carto layers use two attachments (a broad border plus a narrow
  // centre dash). Keep that as a style capability instead of hard-coding it
  // to administrative boundaries, so imported presets can express the same
  // construction without a second feature.
  if (!separate) result += secondaryStroke(p, f, w, scale, viewport);
  if ((rail && s.pattern === undefined && s.renderMode !== 'line') || pattern === 'sleepers' || pattern === 'hollow') {
    // Sleeper marks are part of the rail's visual width. A fixed three-pixel
    // dash becomes a nearly continuous stripe on wide tracks, so grow the
    // dash and gap with the configured stroke while keeping a readable floor.
    const sleeperDash = dashLength(p, f, w, scale);
    const sleepers = [sleeperDash, dashLength(p, f, w, scale, true)];
    if (rail && s.pattern === undefined && !tunnel && f.category !== 'metro' && !['light_rail', 'tram', 'monorail'].includes(f.category))
      result += dashedPaths(f.nodes.map((id) => p.nodes[id]),
        { array: sleepers, phase: dashPhase(p, f, 0, sleeperDash, scale), viewport }, w * 0.55, scale,
        (path, attributes) => `<path d="${path}" fill="none" stroke="${esc(s.sleeperColor || '#f5f2e9')}" stroke-width="${w * 0.55}" ${attributes}/>`);
    if (pattern === 'hollow')
      result += `<path d="${pathData(p, f)}" fill="none" stroke="${esc(s.innerColor || '#f2f0e7')}" stroke-width="${w * (Number(s.innerWidthRatio ?? 0.45))}"/>`;
    if (pattern === 'sleepers')
      result += strokePath(p, f, w * Number(s.innerWidthRatio ?? 0.45), s.sleeperColor || '#ffffff', {
        array: Array.isArray(s.dashArray) ? array : sleepers,
        phase: dashPhase(p, f, 0, Array.isArray(s.dashArray) ? array : sleeperDash, scale), viewport,
      }, 0, scale);
  }
  const blend = !separate && s.lineBlend === 'darken' ? 'style="mix-blend-mode:darken"' : '';
  return `<g data-id="${esc(renderObjectId(f))}" ${f.extensions?.displayUnion ? 'pointer-events="none"' : ''}${blend ? ' ' + blend : ''}${!separate && s.opacity !== undefined ? ` opacity="${s.opacity}"` : ''}>${result}</g>`;
}

function roadStroke(p, f, scale, layoutScale, viewport, renderCasing) {
  const paint = framePaths.roadPaint;
  const render = () => renderCasing ? casing(p, f, scale, viewport) : surface(p, f, scale, layoutScale, viewport);
  if (!paint || f.holes?.length) return render();
  // These are the only feature changes made by the terminal and transition
  // passes. All authored stroke settings belong to the tile's revision.
  const caps = (f.style?.startCap === 'butt' ? 1 : 0) | (f.style?.endCap === 'butt' ? 2 : 0) |
    (f._continuationCaps?.startCap ? 4 : 0) | (f._continuationCaps?.endCap ? 8 : 0) |
    (f._terminalCaps?.startCap === 'butt' ? 16 : 0) | (f._terminalCaps?.endCap === 'butt' ? 32 : 0);
  const entries = renderCasing ? paint.casings : paint.surfaces;
  const saved = entries.get(f.id);
  if (saved?.nodes === f.nodes && saved.caps === caps) return saved.markup;
  const markup = render();
  // Custom patterns are clipped to the exact viewport. Ordinary dashes only
  // need that clipping at z20+, where this cache is disabled altogether.
  const size = paint.size + markup.length - (saved?.markup.length || 0);
  if (size <= 4 * 1024 * 1024 && (renderCasing || !featureStyle(p, f, scale).linePattern?.svg)) {
    entries.set(f.id, { nodes: f.nodes, caps, markup });
    paint.size = size;
  }
  return markup;
}
function pointIconSvg(style, categoryId) {
  return style.iconSvg || mapSymbol(categoryId, esc(style.color));
}

function icon(p, f, scale, anchor = null, style = null, symbolCategory = f.category) {
  const q = anchor || p.nodes[f.nodes[0]],
    s = style || featureStyle(p, f, scale);
  if ((s.iconVisible ?? !isLabelFeature(f)) !== true) return '';
  const shape = s.iconShape || 'custom';
  const simpleMark = () => {
    const size = Math.max(0, Number(s.iconSizePx ?? 4) / 2),
      color = esc(s.color || '#666666');
    const mark = shape === 'square'
        ? `<rect x="${-size}" y="${-size}" width="${size * 2}" height="${size * 2}" fill="${color}" data-icon-shape="square"/>`
        : shape === 'triangle'
          ? `<path data-icon-shape="triangle" d="M0 ${-size}L${size} ${size}L${-size} ${size}Z" fill="${color}"/>`
          : `<circle r="${size}" fill="${color}" data-icon-shape="circle"/>`;
    return `<g data-map-symbol="${esc(f.category)}">${mark}</g>`;
  };
  let mark = shape !== 'custom' ? simpleMark() :
    inlineIconSvg(pointIconSvg(s, symbolCategory), symbolCategory, s.iconSizePx, s.color, f.id);
  if (!mark) {
    if (f.category === 'tree')
      mark =
        '<circle r="5" fill="#8eb97a" stroke="#6c9660" stroke-width="1"/><path d="M0 1V7" stroke="#728063" stroke-width="1.5"/>';
    else if (f.category === 'rail_crossing')
      mark = '<circle r="5" fill="white"/><path d="M-4 -4L4 4M4 -4L-4 4" stroke="#555" stroke-width="2"/>';
    else mark = simpleMark();
  }
  const outline = Number(s.iconStrokeWidthPx) || 0;
  if (outline > 0) {
    const id = 'icon-outline-' + String(f.id).replace(/[^a-z0-9_-]/gi, '_');
    // Dilate the finished alpha silhouette rather than changing SVG strokes:
    // this works for compound icons, keeps interior detail and uses screen px.
    mark = `<defs><filter id="${id}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB" data-icon-outline="true" stroke="${esc(s.iconStrokeColor || '#ffffff')}" stroke-width="${outline}"><feMorphology in="SourceAlpha" operator="dilate" radius="${outline}" result="outlineAlpha"/><feFlood flood-color="${esc(s.iconStrokeColor || '#ffffff')}"/><feComposite operator="in" in2="outlineAlpha"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g filter="url(#${id})">${mark}</g>`;
  }
  return `<g data-id="${esc(renderObjectId(f))}" color="${esc(s.color || '#666666')}"${s.opacity !== undefined ? ` opacity="${s.opacity}"` : ''} transform="translate(${q.x} ${q.y}) scale(${1 / scale})">${mark}</g>`;
}
function inlineIconSvg(svg, categoryId = '', sizePx = null, color = null, namespace=categoryId) {
  let text = String(svg || '').trim();
  if (!/^<svg[\s>]/i.test(text)) return '';
  const fillColors = [
    ...new Set([...text.matchAll(/\bfill\s*=\s*(["'])(#[\da-f]{3,8})\1/gi)].map((match) => match[2].toLowerCase())),
  ];
  // A monochrome imported symbol uses the editable fill. Keep multicolour
  // artwork intact; the independent silhouette outline never passes here.
  if (color && !/\bcurrentColor\b/i.test(text) && fillColors.length === 1)
    text = text.replace(/\bfill\s*=\s*(["'])(#[\da-f]{3,8})\1/gi, `fill="${esc(color)}"`);
  const root = text.match(/^<svg\b([^>]*)>/i)?.[1] || '';
  const box = iconSvgBox(svg);
  // Point symbols are authored in SVG viewBox coordinates (whose origin is
  // normally the top-left). The feature coordinate is the anchor, so move the
  // symbol's visual centre to (0, 0) before the outer point translation.
  const ratio = box && Number(sizePx) > 0 ? Number(sizePx) / box[2] : 1;
  const centre = box
    ? ` transform="scale(${ratio}) translate(${-(box[0] + box[2] / 2)} ${-(box[1] + box[3] / 2)})"`
    : '';
  const paint = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity']
    .map((key) => {
      const value = root.match(new RegExp(`\\b${key}\\s*=\\s*(["'])([^"']+)\\1`, 'i'))?.[2];
      return value ? ` ${key}="${esc(value)}"` : '';
    })
    .join('');
  const body = embeddedSvg(text,'icon-'+namespace)?.body||'';
  return `<g data-style-icon="svg"${categoryId ? ` data-map-symbol="${esc(categoryId)}"` : ''}${paint}${centre}>${body}</g>`;
}
function decoration(mark, scale, index) {
  if (mark.kind === 'arrow')
    // OSM Carto uses symbols/oneway.svg (12 × 5 px), a filled marker placed
    // along the line. The former open chevron was taller, stroke-based and
    // therefore looked heavier than the standard map at close zooms.
    return `<path data-direction="${esc(mark.id)}" d="M-6 -0.5H1V-2.5L6 0L1 2.5V0.5H-6Z" fill="${esc(mark.color || '#596660')}" transform="translate(${mark.x} ${mark.y}) rotate(${mark.angle}) scale(${1 / scale})"/>`;
  // Chromium limits very large SVG font sizes. Draw overview point labels
  // in screen-sized units, then transform them around their map anchor.
  const screenSizedPoint = mark.kind === 'point' && mark.size / scale > 4096;
  const textScale = screenSizedPoint ? 1 : scale;
  const haloEnabled = mark.haloColor !== null && mark.haloColor !== 'none',
    halo = haloEnabled
      ? ` stroke="${esc(mark.haloColor || '#fff')}" stroke-width="${(2 * (mark.halo ?? 1)) / textScale}" paint-order="stroke" stroke-linejoin="round"`
      : '';
  const common = `text-anchor="middle" font-family="${esc(mark.fontFamily || 'Noto Sans CJK SC,Segoe UI,Microsoft YaHei,sans-serif')}" font-size="${mark.size / textScale}" font-weight="${mark.weight || 500}"${mark.fontStyle ? ` font-style="${esc(mark.fontStyle)}"` : ''} fill="${esc(mark.color || '#40534c')}"${mark.opacity === undefined ? '' : ` fill-opacity="${mark.opacity}"`}${halo}`;
  if (mark.kind === 'shield') {
    const ref = mark.roadRef,
      stroke = (ref.strokeWidthPx ?? 1) / scale,
      w = Math.max(0, mark.widthPx / scale - stroke),
      h = Math.max(0, mark.heightPx / scale - stroke),
      lines = String(mark.name).split('\n');
    const lineHeight = (ref.fontHeightPx ?? mark.size * 1.21) / scale;
    return `<g data-road-ref="${esc(mark.id)}" data-label="${esc(mark.id)}" transform="translate(${mark.x} ${mark.y})"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${(ref.radiusPx ?? 2) / scale}" fill="${esc(ref.fillColor || '#f1f1f1')}" stroke="${esc(ref.strokeColor || '#c6c6c6')}" stroke-width="${(ref.strokeWidthPx ?? 1) / scale}"/><text ${common} dominant-baseline="central">${lines.map((line, i) => `<tspan x="0" y="${(i - (lines.length - 1) / 2) * lineHeight}">${esc(line)}</tspan>`).join('')}</text></g>`;
  }
  if (mark.kind === 'line') {
    if (mark.basePoints)
      mark = {
        ...mark,
        points: mark.basePoints.map((q) => ({
          x: q.x + (mark.nx * mark.offsetPx) / scale,
          y: q.y + (mark.ny * mark.offsetPx) / scale,
        })),
      };
    const id = 'label-' + index;
    return `<defs><path id="${id}" d="${fromPoints(mark.points)}"/></defs><text data-label="${esc(mark.id)}"${mark.administrativeSide?` data-admin-boundary-label="${mark.administrativeSide}"`:''} ${common} dy="${3 / scale}"><textPath href="#${id}" startOffset="50%">${esc(mark.name)}</textPath></text>`;
  }
  if (mark.anchorX !== undefined)
    mark = { ...mark, x: mark.anchorX + mark.offsetXPx / scale, y: mark.anchorY + mark.offsetYPx / scale };
  const transform = screenSizedPoint
    ? `translate(${mark.x} ${mark.y}) rotate(${mark.angle}) scale(${1 / scale}) translate(${-mark.x} ${-mark.y})`
    : `rotate(${mark.angle} ${mark.x} ${mark.y})`;
  const lines = String(mark.name || '').split(/\r?\n/),
    lineHeight = (mark.lineHeightPx ?? mark.size * 1.25) / textScale;
  if (lines.length > 1 || isLabelFeature(mark)) {
    const start = -((lines.length - 1) * lineHeight) / 2;
    return `<text data-label="${esc(mark.id)}" ${isLabelFeature(mark) ? 'style="cursor:text"' : ''} ${common} x="${mark.x}" y="${mark.y}" dominant-baseline="central" transform="${transform}">${lines.map((line, i) => `<tspan x="${mark.x}" dy="${i === 0 ? start : lineHeight}">${esc(line)}</tspan>`).join('')}</text>`;
  }
  return `<text data-label="${esc(mark.id)}" ${isLabelFeature(mark) ? 'style="cursor:text"' : ''} ${common} x="${mark.x}" y="${mark.y}" dominant-baseline="central" transform="${transform}">${esc(mark.name)}</text>`;
}
export function drawing(project, options = {}) {
  const previousPaths = framePaths;
  framePaths = { paths: new WeakMap(), precision: options.pathPrecision || 0 };
  try {
    return withProjectCatalog(project, () => withStyleResolutionCache(() => drawProject(project, options)));
  } finally {
    framePaths = previousPaths;
  }
}
function drawProject(
  p,
  {
    scale = 1,
    layoutScale = scale,
    visible = () => true,
    references = true,
    labels = true,
    labelVisible = () => true,
    cache = null,
    revision = 0,
    smartRevision = revision,
    viewport = null,
    referenceURL = (data) => data,
    background = true,
    featureOpacityOverride = null,
    referenceVisibleOverride = null,
    referenceOpacityOverride = null,
    fastDrag = false,
    arrows = true,
    labelDraft = null,
    geometryRevision = null,
    terminalRevision = geometryRevision,
    sceneParts = null,
    externalBackground = false,
    onGroundCasingPaths = null,
    layerWrap = (_feature,markup)=>markup,
    railwayEditing = false,
    railwayLockMode = railwayEditing ? 'platform' : null,
    waterClipOnly = null,
    onStage = null,
    streamSceneParts = false,
    returnMarkup = true,
    partitionRoadBands = false,
    paintViewport = null,
    appendingPoints = false,
    flushSmartDraftEnds = false,
    vectorClips = false,
    lightweightPreview = false,
  } = {},
) {
  const originalVisible = visible;
  layoutScale=styleLayoutScale(p,scale,layoutScale,revision);
  const roadKinds = new WeakMap();
  const road = (f) => {
    if (f.geometry !== 'line') return false;
    if (!roadKinds.has(f)) roadKinds.set(f, lineFamily(f, featureStyle(p, f, scale)) === 'road');
    return roadKinds.get(f);
  };
  const closedRoad = (f) => road(f) && f.nodes?.length > 2 && f.nodes[0] === f.nodes.at(-1);
  const engine = cache || new VectorTileCache();
  const sourceTile = engine.sourceView(p, revision, layoutScale, viewport, originalVisible, labelDraft);
  if (onStage) onStage('source', performance.now());
  // Text entry changes only one visible feature, not the identity of the
  // source project. Keep its spatial/SVG indexes and clone the visible slice.
  // The draft stays outside the saved model and undo snapshots.
  const draftFeature =
    labelDraft && sourceTile.project.features.find((feature) => feature.id === labelDraft.id && !feature.name?.trim());
  const sourceProject = draftFeature
    ? {
        ...sourceTile.project,
        features: sourceTile.project.features.map((feature) =>
          feature === draftFeature ? { ...feature, name: labelDraft.name } : feature,
        ),
      }
    : sourceTile.project;
  // Smart-road LOD, labels, arrows and crossing layout share the discrete
  // zoom level. The live scale here rebuilt the scene on every wheel notch
  // and defeated VectorTileCache even though the visible level was unchanged.
  const smartKey = cache
    ? `${smartRevision}:${sourceTile.key}:${draftFeature ? labelDraft.id + ':' + labelDraft.name : ''}`
    : undefined;
  let smartProject;
  const owner = sourceTile.project.viewportSource || sourceTile.project;
  const previous = cache && smartKey !== undefined ? smartRenderCache.get(owner) : null;
  // `undefined === undefined` is true.  Without the explicit cache guard a
  // normal non-cached render treated the absent entry as a hit and attempted
  // to read `scene` from null, breaking all model/visual rendering tests.
  if (lightweightPreview) {
    // The lightweight pass paints the source centre lines directly. Deriving
    // lane surfaces and their smart scene only to discard it would spend
    // ~10 ms of worker time on every camera preview.
    smartProject = sourceProject;
  } else if (previous && previous.key === smartKey) smartProject = previous.scene;
  else {
    smartProject = deriveSmartProject(sourceProject, smartKey);
    if (cache && smartKey !== undefined) smartRenderCache.set(owner, { key: smartKey, scene: smartProject });
  }
  // Camera gestures can use a plain centreline camera scene. The full display
  // derives lane surfaces, junction fills, fused casings and masks below;
  // keeping that detail out of zoomed views avoids repeatedly rasterizing it
  // until a normal render restores the complete cartography.
  p = lightweightPreview ? sourceProject : displayCarriageways(smartProject, layoutScale);
  framePaths.project = p;
  framePaths.scale = scale;
  framePaths.zoom = osmZoom(scale);
  framePaths.styles = new WeakMap();
  framePaths.widths = new WeakMap();
  if (onStage) onStage('smart', performance.now());
  visible = (f) => originalVisible(p.smartParents?.get(f.extensions?.smartPart?.parent) || f);
  const labelKey = `${sourceTile.key}:${layoutScale}:${labels}`;
  const labelCache = engine.retainedLabels;
  const append = engine.pointAppend;
  // Icon-only appends don't enter text collision layout. Reuse the exact
  // previous viewport's labels, including its rejected collision candidates.
  const retainedLabels = appendingPoints && !labelDraft && append?.project === owner &&
    append.revision === revision && append.fromRevision === labelCache?.revision &&
    labelCache.owner === owner && labelCache.key === labelKey ? labelCache.decorations : null;
  const entry = engine.layout(p, `${revision}:${sourceTile.key}`, layoutScale, visible, sourceTile.bounds, labels, retainedLabels),
    queried = engine.query(entry, viewport, arrows ? scale : 0);
  // Ordinary source tiles share immutable world coordinates in a worker
  // snapshot. Their paths and terminals can outlive a tile or zoom level.
  // Derived smart-road scenes can supply different nodes for the same tile.
  let roadGeometry = null;
  if (cache && streamSceneParts && geometryRevision != null && !fastDrag && !lightweightPreview) {
    const source = !p.smartSource && p.nodes === owner.nodes ? owner : p;
    roadGeometry = engine.roadGeometry;
    if (roadGeometry?.source !== source || roadGeometry.revision !== revision || roadGeometry.geometryRevision !== geometryRevision) {
      roadGeometry = engine.roadGeometry = { source, revision, geometryRevision, pieces: new WeakMap(), paths: new WeakMap() };
    }
    if (!framePaths.precision) framePaths.roadPaths = roadGeometry.paths;
    if (osmZoom(scale) < 20) {
      if (roadGeometry.paint?.scale !== scale || roadGeometry.paint.project !== p || roadGeometry.paint.precision !== framePaths.precision)
        roadGeometry.paint = { project: p, scale, precision: framePaths.precision, casings: new Map(), surfaces: new Map(), size: 0 };
      framePaths.roadPaint = roadGeometry.paint;
    }
  }
  const linePieces = (feature) => {
    if (!roadGeometry || !feature.spans?.length) return pieces(p, feature);
    if (!roadGeometry.pieces.has(feature)) roadGeometry.pieces.set(feature, pieces(p, feature));
    return roadGeometry.pieces.get(feature);
  };
  if (cache) engine.retainedLabels = { owner, key: labelKey, revision, decorations: entry.decorations };
  if (onStage) onStage('layout', performance.now());
  const originals = queried.features
    .filter((f) => !f.extensions?.svgSource)
    .map((f) => {
      if (!viewport || f.nodes.length <= 4096 || f.spans?.length) return f;
      const window = nodeWindow(p, f);
      const [nodes, ...holes] = window.outline(viewportBounds(viewport, 100 / scale), 0.5 / scale);
      const copy = { ...f, nodes, ...(holes.length ? { holes } : {}) };
      if (f.geometry === 'polygon') copy[sourceArea] = window.netArea ??= netArea(p, f);
      return copy;
    });
  const byId = new Map(originals.map((f) => [f.id, f]));
  const zoom = framePaths.zoom;
  const paintContext = { railwayEditing };
  const planes = new WeakMap();
  const planeOf = (feature) => {
    if (!planes.has(feature)) planes.set(feature, paintClass(feature, p, zoom, paintContext));
    return planes.get(feature);
  };
  const inlineText=f=>!!f&&isLabelFeature(f)&&planeOf(f)!=='marker';
  const inlineTextMarks=new Map();
  if(labels)for(const mark of queried.marks){
    const feature=byId.get(mark.id);
    if(mark.kind==='arrow'||!inlineText(feature)||!labelVisible(feature))continue;
    if(!inlineTextMarks.has(feature.id))inlineTextMarks.set(feature.id,[]);
    inlineTextMarks.get(feature.id).push(mark);
  }
  const paintOpacity = (feature) => {
    const opacity = feature.category ? featureOpacity(p, feature) : 1;
    return featureOpacityOverride ? featureOpacityOverride(feature, p, opacity) : opacity;
  };
  const paint = (f, markup) => {
    const feature = byId.get(f.id) || f;
    const opacity = paintOpacity(feature);
    return layerWrap(feature,opacity < 1 ? `<g opacity="${opacity}">${markup}</g>` : markup);
  };
  const areaIcons = [], pointIcons = [], collisionCandidates = [];
  const addIconCandidate = (feature, style, anchor, size, svg, outline = 0, fallbackHeight = size) => {
    const mode = style.iconCollision;
    if ((mode !== 'layer' && mode !== 'cross') || paintOpacity(feature) <= 0) return;
    const box = iconBounds(anchor, scale, size, svg, outline, fallbackHeight);
    if (box) collisionCandidates.push({
      box, id: feature.id, category: feature.category, mode,
      priority: mode === 'cross' ? Number(style.iconCollisionPriority) || 0 : 0,
    });
  };
  for (const feature of originals) {
    if (feature.geometry === 'line' || !entry.geometryVisible.has(feature.id)) continue;
    const style = featureStyle(p, feature, scale);
    if (feature.geometry === 'point') {
      const anchor = p.nodes[feature.nodes[0]];
      if (!anchor || (style.iconVisible ?? !isLabelFeature(feature)) !== true || Number(style.opacity ?? 1) <= 0) continue;
      pointIcons.push(feature);
      if (style.iconCollision !== 'layer' && style.iconCollision !== 'cross') continue;
      const custom = !style.iconShape || style.iconShape === 'custom';
      const svg = custom ? pointIconSvg(style, feature.category) : '';
      const tree = custom && !svg && feature.category === 'tree';
      const railCrossing = custom && !svg && feature.category === 'rail_crossing';
      const size = tree || railCrossing ? 10 : svg ? Number(style.iconSizePx) : Number(style.iconSizePx ?? 4);
      addIconCandidate(feature, style, anchor, size, svg, Math.max(0, Number(style.iconStrokeWidthPx) || 0),
        tree ? 14 : size);
    } else if (feature.geometry === 'polygon' && !waterClipOnly?.has(feature.id)) {
      const marker = style.areaIcon;
      if (!areaIconVisible(p, feature, marker, zoom)) continue;
      const size = marker.sizePx || 14;
      const anchor = areaIconAnchor(p, feature, size / scale, geometryRevision ?? revision);
      if (!anchor) continue;
      areaIcons.push({ feature, anchor, marker, size, color: marker.color || style.color || '#666666' });
      addIconCandidate(feature, style, anchor, size, marker.svg);
    }
  }
  const hiddenLabels = new Set();
  const activeLabels = labels && settings(p).labelCollision && collisionCandidates.some(c => c.mode === 'cross')
    ? queried.marks.filter(m => m.kind !== 'arrow' && !waterClipOnly?.has(m.id) &&
        labelVisible(byId.get(m.id) || m) && paintOpacity(byId.get(m.id) || m) > 0 && (m.opacity ?? 1) > 0) : [];
  const iconCollisions = rejectedIcons(collisionCandidates, scale, activeLabels, hiddenLabels);
  for (const mark of hiddenLabels) {
    const marks = inlineTextMarks.get(mark.id);
    if (marks) inlineTextMarks.set(mark.id, marks.filter(m => m !== mark));
  }
  const inlineIconIds = new Set(pointIcons
    .filter(f => planeOf(f) !== 'marker' && !iconCollisions.has(f.id)).map(f => f.id));
  const smartClips = { ids: new Map(), markup: '' };
  const paintGeometry = (f, markup, drawLocks = false) => {
    if (drawLocks && railwayLockMode === 'platform' && isRail(f.category) && f.geometry === 'line')
      markup += `<path data-railway-lock="${esc(renderObjectId(f))}" d="${pathData(p,f)}" fill="none" stroke="${f.extensions?.platformLocked ? '#d45757' : '#269b70'}" stroke-width="${1.2 / scale}" pointer-events="none"/>`;
    if (f.extensions?.smartPart) {
      markup = `<g data-smart-child="${esc(f.id)}" pointer-events="visiblePainted">${markup}</g>`;
      if (f.extensions.smartPart.preview) markup = `<g opacity=".5" data-smart-preview="true">${markup}</g>`;
    }
    const part = f.extensions?.smartPart;
    const mask =
      !part?.junction &&
      ((part?.role === 'area' && smartClips.ids.get('green:' + part.parent)) ||
        smartClips.ids.get(f.id) ||
        smartClips.ids.get(part?.parent));
    return mask ? `<g mask="url(#${mask})">${markup}</g>` : markup;
  };
  const paintKey =
    geometryRevision == null ||
    fastDrag ||
    featureOpacityOverride ||
    referenceVisibleOverride ||
    referenceOpacityOverride
      ? null
      : JSON.stringify([geometryRevision, sourceTile.bounds, scale, layoutScale, viewport, references, background, railwayEditing, railwayLockMode, [...inlineIconIds], [...inlineTextMarks], lightweightPreview]);
  const savedPaint = paintKey && engine.retainedPaint;
  let retainedGeometryPlan=savedPaint?.plan||null;
  let roadBands = savedPaint?.roadBands;
  let bottom = savedPaint?.bottom || '', top = savedPaint?.top || '';
  const comparePaintAtZoom=preparedPaintOrder(p,zoom,paintContext);
  const buildGeometry = () => {
    roadBands = streamSceneParts && partitionRoadBands ? new Map() : null;
    if (lightweightPreview) {
      const polygons = [], lines = [];
      for (const f of originals) {
        const style = featureStyle(p, f, scale);
        const d = pathData(p, f);
        if (!d) continue;
        if (f.geometry === 'polygon') {
          if (!style.color || style.opacity === 0) continue;
          polygons.push(`<path data-id="${esc(renderObjectId(f))}" d="${d}" fill-rule="evenodd" fill="${esc(style.color)}"${style.opacity !== undefined ? ` opacity="${style.opacity}"` : ''}/>`);
        } else if (f.geometry === 'line') {
          const width = lineWidth(p, f, scale);
          if (!(width > 0) || !style.color || style.opacity === 0) continue;
          lines.push(`<path data-id="${esc(renderObjectId(f))}" d="${d}" fill="none" stroke="${esc(style.color)}" stroke-width="${width}"${style.opacity !== undefined ? ` opacity="${style.opacity}"` : ''}/>`);
        }
      }
      const markup = `<g data-lightweight-preview="true">${polygons.join('')}${lines.join('')}</g>`;
      retainedGeometryPlan = { prefix: '', items: markup ? [{ key: 'lightweight-preview', markup }] : [] };
      bottom = savedPaint?.bottom || '';
      top = savedPaint?.top || '';
      return markup;
    }
    const theme = p.extensions?.styleTheme || {};
    const waterLayout = waterSurfaceLayout(p, originals, zoom);
    let features = originals
      .flatMap(linePieces)
      .sort(
        (a, b) =>
          comparePaintAtZoom(a, b) ||
          category(a.category).order - category(b.category).order ||
          (entry.paintOrder.get(renderObjectId(a)) ?? 0) - (entry.paintOrder.get(renderObjectId(b)) ?? 0),
      );
    if (roadGeometry && (!roadGeometry.terminals ||
      (roadGeometry.terminals.project !== p && !roadGeometry.terminals.covers(features)))) {
      roadGeometry.terminals = new RoadTerminalIndex(p, entry.features
        .filter((f) => f.geometry === 'line' && !f.extensions?.svgSource)
        .flatMap(linePieces));
    }
    features = fastDrag
      ? features
      : joinedRoadEnds(
          p,
          features,
          (f) => lineWidth(p, f, scale),
          (f) => {
            const style = featureStyle(p, f, scale);
            return (
              f.geometry === 'line' &&
              lineFamily(f,style) === 'road' && style.casingPattern !== 'none' &&
              (Number(style.widthM) > 0 || Number(style.widthPx) > 0)
            );
          },
          cache ? (terminalRevision ?? geometryRevision ?? revision) : null,
          owner,
          roadGeometry?.terminals,
        );
    // Physical structure bands are complete painter planes. Tunnel planes are
    // emitted first, every ground road shares one casing plane, and bridge
    // planes are emitted last. Within bridge/tunnel bands the numeric level is
    // the only ordering rule. Ground levels order fills inside their shared
    // edge plane, so overlapping ground roads never regain a middle border.
    // Group physical decks by plane and grade. Only road paths participate
    // in junction generation; bridges can carry tracks and water as well.
    const family = f => lineFamily(f, featureStyle(p, f, scale));
    const groupable = f => road(f) || (trafficArea(f) && planeOf(f) === 'entity') ||
      (f.geometry === 'line' && (['rail', 'water'].includes(family(f)) ||
        hasStrokeBackground(featureStyle(p, f, scale))));
    const roadGroupKey = (feature) => {
        const rank = structureRank(paintStructure(p, feature, osmZoom(scale)));
        if (!rank && feature.geometry === 'line' && !road(feature))
          return planeOf(feature) + ':' + family(feature) + ':' + (feature.level || 0);
        return planeOf(feature) + ':' + (rank ? `${rank}:${Number(feature.level) || 0}` : '0:ground');
      },
      roadGroups = new Map(),
      roadGroupOf = new Map();
    const boundaries = new Map();
    let boundaryGroup;
    let previousGroup = null,
      previousBand = null;
    for (const feature of features) {
      // Point icons and label-only entries paint in the decoration pass; they
      // cannot divide a geometry plane or invalidate its retained markup.
      if ((feature.geometry === 'point' && planeOf(feature)==='marker') || (!entry.geometryVisible.has(feature._sourceFeatureId || feature.id)&&!inlineTextMarks.has(feature.id))) continue;
      if (feature.geometry === 'line' && planeOf(feature) === 'administrative' &&
          category(feature.category).osm?.admin_level && feature.structure === 'ground' &&
          !feature.level && family(feature) === 'plain' && featureStyle(p,feature,scale).casingPattern === 'none') {
        boundaryGroup ??= [];
        boundaryGroup.push(feature);
        boundaries.set(feature, boundaryGroup);
        previousGroup = null;
        continue;
      }
      boundaryGroup = null;
      if (!groupable(feature)) {
        previousGroup = null;
        continue;
      }
      const band = roadGroupKey(feature);
      if (!previousGroup || previousBand !== band) {
        previousGroup = `${band}:${roadGroups.size}`;
        previousBand = band;
        roadGroups.set(previousGroup, []);
      }
      roadGroups.get(previousGroup).push(feature);
      roadGroupOf.set(feature, previousGroup);
    }
    // SVG rect lengths are clamped by Chromium for planet-sized coordinates.
    // Path coordinates preserve the complete geographic extent.
    const canvasPath = `M0 0H${p.extent.width}V${p.extent.height}H0Z`;
    const parts = background ? [`<path d="${canvasPath}" fill="${esc(canvasColor(p))}"/>`] : [];
    const groundRoads=features.filter(f=>road(f)&&planeOf(f)==='entity'&&!structureRank(paintStructure(p,f,zoom))&&featureStyle(p,f,scale).casingPattern!=='none'),
      groundIds=new Set(groundRoads.map(f=>f.id)),
      fuseGround=groundRoads.length>1&&[...roadGroups.values()].filter(group=>group.some(f=>groundIds.has(f.id))).length>1;
    // The fusion footprint is the very same stroke as the visible deck,
    // including its independently resolved terminal caps. A round mask for
    // a butt-ended branch erases the through road beyond the actual junction.
    const maskPaths = (fuseGround && !vectorClips) || onGroundCasingPaths
      ? groundRoads.map(f => `<g data-ground-mask="${esc(f.id)}">${strokePath(p, f, lineWidth(p, f, scale), 'black', '', 0, scale)}</g>`)
      : [];
    onGroundCasingPaths?.(maskPaths);
    // Ground roads have a shared edge plane even when a building or another
    // height plane occurs between their fills. Mask every ground casing by
    // the ground surfaces; fill ordering continues to use physical height.
    if(fuseGround){
      const region=paintViewport||viewport||{x:0,y:0,w:p.extent.width,h:p.extent.height};
      const { x, y } = region, w = region.w ?? region.x2 - x, h = region.h ?? region.y2 - y;
      const definition = vectorClips
        ? vectorExclusion('ground-casing-fusion', { x, y, w, h }, groundRoads.flatMap(f => strokeRegion(p, f, lineWidth(p, f, scale), scale)))
        : `<mask id="ground-casing-fusion" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><path d="M${x} ${y}h${w}v${h}h${-w}Z" fill="white"/>${maskPaths.join('')}</mask>`;
      parts.push(`<defs>${definition}</defs>`);
    }
    const patternDefs = [],
      patternIds = new Map();
    const outlines=sharedOutlinePlan(p,features,scale,{
      width:f=>lineWidth(p,f,scale),path:f=>pathData(p,f),
      lineFootprint:f=>strokePath(p,f,lineWidth(p,f,scale),'black','',0,scale),
      lineRegion: vectorClips ? f => strokeRegion(p, f, lineWidth(p, f, scale), scale) : null,
      ownerId:renderObjectId,viewport:paintViewport||viewport,paintContext,
    });
    if(outlines.defs)parts.push(outlines.defs);
    const patternKeys = new WeakMap();
    const polygonFill = (style) => {
      if (!style.fillPattern) return esc(style.color);
      const pattern = style.fillPattern;
      if (typeof pattern !== 'string' && typeof pattern !== 'object') return esc(style.color);
      let serialized = typeof pattern === 'string' ? pattern : patternKeys.get(pattern);
      if (serialized === undefined) {
        serialized = JSON.stringify(pattern);
        patternKeys.set(pattern, serialized);
      }
      const key = `${style.color}:${serialized}`;
      let id = patternIds.get(key);
      if (!id) {
        id = `fill-pattern-${patternIds.size}`;
        const definition = fillPatternDefinition(style, id, style.color || '#d9d9d9',scale);
        if (!definition) return esc(style.color);
        patternIds.set(key, id);
        patternDefs.push(definition);
      }
      return `url(#${id})`;
    };
    // Retired smart-junction masks are deliberately ignored. New roundabouts,
    // joins and connectors are ordinary paths and participate in the normal
    // road intersection renderer without hidden regeneration or clipping.

    if (references)
      for (const r of p.references)
        if (referenceVisibleOverride ? referenceVisibleOverride(p, r) : referenceVisible(p, r))
          parts.push(
            layerWrap({...r,exportGroup:'图片'},referenceMarkup(
              { ...r, opacity: referenceOpacityOverride ? referenceOpacityOverride(p, r) : referenceOpacity(p, r) },
              referenceURL(r.data, r.previewData),
            )),
          );
    if (background && p.extensions?.planet?.oceanWorld)
      parts.push(
        `<path d="${surfacePath(oceanSurface(p, waterLayout))}" fill="${esc(theme.water || '#aad3df')}" fill-rule="evenodd"/>`,
      );
    // Clip the actual path (including holes), so sharp corners and exported
    // vectors use the same inside/outside stroke as the editor.
    const areaBorders = (f, style, d, opacity) => {
      const id = esc(renderObjectId(f));
      return areaOutlinePaths(p, f, style, scale, d, outlines.isMasked(f)).map(pass => {
        let clip = '';
        if (pass.side) {
          const clipId = 'area-edge-' + patternDefs.length;
          let outside = '';
          if (pass.side === 'outside') {
            // Edits and cropped exports can extend beyond the canvas origin.
            const box = nodeWindow(p, f).roots[0];
            const pad = pass.width;
            outside = box ? `M${box.x-pad} ${box.y-pad}H${box.x2+pad}V${box.y2+pad}H${box.x-pad}Z` : canvasPath;
          }
          patternDefs.push(`<clipPath id="${clipId}"><path clip-rule="evenodd" d="${outside}${d}"/></clipPath>`);
          clip = ` clip-path="url(#${clipId})"`;
        }
        const stroke = `<path fill-rule="evenodd" opacity="${opacity*pass.opacity}" data-id="${id}" data-area-outline-pass="${pass.index}" d="${d}" fill="none" stroke="${esc(pass.color)}" stroke-width="${pass.width}"${clip}/>`;
        return pass.side ? stroke : outlines.wrap(f, stroke);
      }).join('');
    };
    // Hide subordinate boundaries under the full footprint of the next
    // jurisdiction, including gaps in its centre dash. Group equal opacity
    // strokes so a boundary shared by neighbouring districts does not darken.
    const emitBoundaries = group => {
      const bands = [];
      for (const f of group) {
        const s = featureStyle(p, f, scale);
        const opacity = paintOpacity(f) * (s.opacity ?? 1);
        if (!(opacity > 0)) continue;
        const level = category(f.category).osm.admin_level;
        const blend = s.lineBlend === 'darken' ? 'darken' : 'normal';
        const last = bands.at(-1);
        if (!last || last.level !== level || last.opacity !== opacity || last.blend !== blend)
          bands.push({level, opacity, blend, lines:[]});
        bands.at(-1).lines.push(f);
      }
      let markup = '';
      for (const {level, opacity, blend, lines} of bands) {
        if (markup) {
          const mask = 'boundary-cut-' + patternDefs.length;
          const box = paintViewport || viewport || {x:0, y:0, w:p.extent.width, h:p.extent.height};
          const {x,y} = box, w = box.w ?? box.x2-x, h = box.h ?? box.y2-y;
          const def = vectorClips
            ? vectorExclusion(mask, {x,y,w,h}, lines.flatMap(f => strokeRegion(p,f,lineWidth(p,f,scale),scale)))
            : `<mask id="${mask}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><path d="M${x} ${y}h${w}v${h}h-${w}Z" fill="white"/>${lines.map(f => strokePath(p,f,lineWidth(p,f,scale),'black',null,0,scale)).join('')}</mask>`;
          patternDefs.push(def);
          markup = `<g ${vectorClips ? 'clip-path' : 'mask'}="url(#${mask})">${markup}</g>`;
        }
        const bodies = [], centres = [];
        for (const f of lines) {
          bodies.push(layerWrap(f, surface(p,f,scale,layoutScale,viewport,true)));
          const secondary = secondaryStroke(p,f,lineWidth(p,f,scale),scale,viewport);
          if (secondary) centres.push(layerWrap(f,`<g data-id="${esc(renderObjectId(f))}">${secondary}</g>`));
        }
        markup += `<g data-boundary-level="${level}" opacity="${opacity}" style="mix-blend-mode:${blend}">${bodies.join('')}${centres.join('')}</g>`;
      }
      return markup;
    };
    const emittedRoadGroups = new Set();
    const roadMarkup = (feature, markup, drawLocks = false) => {
      if (!markup) return '';
      const baseOpacity = featureOpacity(p, feature),
        opacity = featureOpacityOverride ? featureOpacityOverride(feature, p, baseOpacity) : baseOpacity;
      return layerWrap(feature,`<g data-road-level="${feature.level}" opacity="${opacity}">${paintGeometry(feature, markup, drawLocks)}</g>`);
    };
    const emitRoadGroup = (key) => {
      if (emittedRoadGroups.has(key)) return;
      emittedRoadGroups.add(key);
      const members = roadGroups.get(key);
      const areas = members.filter(trafficArea);
      const group = areas.length ? members.filter(f => !trafficArea(f)) : members;
      const first = members[0];
      const rank = structureRank(paintStructure(p, first, zoom)),
        ordinary = !rank,
        junctionRoads = ordinary
          ? group.filter((feature) => road(feature) && !feature.extensions?.smartPart?.junction && !closedRoad(feature))
          : [],
        round = fastDrag || !junctionRoads.length
          ? { borders: '', fills: '', byFeature: new Map() }
          : junctions(p, junctionRoads, scale, {
              width: (feature) => lineWidth(p, feature, scale),
              color: (feature) => esc(featureStyle(p, feature, scale).color),
              edge: (feature) => roadEdgeWidth(p, feature, scale) * scale,
            });
      const structure = rank < 0 ? 'tunnel' : rank > 0 ? 'bridge' : 'ground';
      const header = `<g data-structure-layer="${structure}">`;
      parts.push(header);
      const continuousGroup = group.map(feature => {
        const caps = round.terminalCaps?.get(feature.id);
        if (flushSmartDraftEnds && feature.extensions?.smartPart && !feature.extensions.smartPart.junction) {
          return { ...feature, _terminalCaps: { ...caps, startCap: 'butt', endCap: 'butt' } };
        }
        return caps ? { ...feature, _terminalCaps: caps } : feature;
      });
      const areaFills = [];
      for (const area of areas) {
        const style = featureStyle(p, area, scale);
        const d = pathData(p, area);
        const id = esc(area.id);
        const outline = areaBorders(area, style, d, 1);
        const opacity = style.opacity ?? 1;
        parts.push(paint(area, paintGeometry(area, `<g data-traffic-outline="${id}" opacity="${opacity}">${outline}</g>`)));
        areaFills.push(paint(area, paintGeometry(area,
          `<path data-traffic-fill="${id}" data-id="${id}" d="${d}" opacity="${opacity * areaFillOpacity(p, area, style, scale)}" fill-rule="evenodd" fill="${polygonFill(style)}"/>`)));
      }
      const fused = ordinary && fuseGround && group.some(f => groundIds.has(f.id));
      const casingHeader = fused ? `<g data-ground-casings="true" ${vectorClips ? 'clip-path' : 'mask'}="url(#ground-casing-fusion)">` : '';
      if (fused) parts.push(casingHeader);
      const casingStart = parts.length;
      for (const feature of continuousGroup)
        parts.push(roadMarkup(feature, outlines.wrap(feature, roadStroke(p, feature, scale, layoutScale, viewport, true))));
      if (fused) parts.push('</g>');
      // Complete every outer stroke before any deck can cover it. Keep
      // deck backgrounds separate even for paths with a dashed centre.
      for (const fill of areaFills) parts.push(fill);
      let deckLength = 0;
      for (const feature of continuousGroup) {
        if (!featureStyle(p, feature, scale).backgroundWidthPx) continue;
        const deck = strokeBackground(p, feature, scale);
        if (!deck) continue;
        const markup = roadMarkup(feature, deck);
        parts.push(markup);
        deckLength += markup.length;
      }
      const transitions = ordinary && group.length ? layerWrap(group[0], round.borders + round.fills) : '';
      if (ordinary) parts.push(transitions);
      const surfaceStart = parts.length;
      for (const feature of continuousGroup)
        parts.push(
          roadMarkup(feature, roadStroke(p, feature, scale, layoutScale, viewport, false) + (round.byFeature.get(feature) || ''), true),
        );
      parts.push('</g>');
      // The incremental renderer keeps deck fills with the middle pass.
      // Traffic polygons have an extra outline before the first casing.
      if (roadBands && !areas.length) return {
        structure, fused, keys: group.map(f => f.id), casingOffset: header.length + casingHeader.length,
        casingLengths: Uint32Array.from(group, (_, index) => parts[casingStart + index].length),
        surfaceLengths: Uint32Array.from(group, (_, index) => parts[surfaceStart + index].length),
        transitionLength: deckLength + transitions.length,
      };
    };
    const prefix=parts.join(''),retainedItems=[], bottomParts=[], topParts=[];
    const retainItem=(key,start,plane,band)=>{
      if (plane === 'bottom' || plane === 'top') {
        const target = plane === 'bottom' ? bottomParts : topParts;
        target.push(parts.splice(start).join(''));
        return;
      }
      if (sceneParts || paintKey) {
        const markup=parts.length===start+1?parts[start]:parts.slice(start).join('');
        if (markup) {
          if (band && markup.length >= 64 * 1024) roadBands.set(retainedItems.length, band);
          retainedItems.push({key,markup});
        }
      }
    };
    const textures = new Map(), overlayPatterns = new WeakMap();
    const emitTextures = () => {
      for (const [key, {strength, paths}] of textures) {
        const start = parts.length;
        parts.push(`<g data-texture-overlay="" opacity="${strength}" pointer-events="none">${paths.join('')}</g>`);
        retainItem('texture:' + key, start);
      }
      textures.clear();
    };
    parts.push('<g stroke-linecap="round" stroke-linejoin="round">');
    for (const f of features) {
      if (waterClipOnly?.has(f.id)) continue;
      // A label may have its own display range that differs from the geometry
      // range. Label-only entries stay in the layout so the text can render, but
      // must not paint or become a visible geometry duplicate here.
      // Structure fragments receive a paint-only id (`source:structure:n`) in
      // `pieces()`, while the LOD decision belongs to their persisted source
      // feature.  Consult that source id so a bridge/tunnel fragment is not
      // mistaken for a label-only feature and silently dropped.
      if (entry.geometryVisible && !entry.geometryVisible.has(f._sourceFeatureId || f.id)&&!inlineTextMarks.has(f.id)) continue;
      if (textures.size && !['land','water'].includes(planeOf(f))) emitTextures();
      const retainedStart=parts.length;
      let band;
      const s = featureStyle(p, f, scale);
      const plane = f.geometry === 'point' ? null : planeOf(f);
      if (isWaterCutout(p, f, zoom)) {
        parts.push(
          `<path data-id="${esc(renderObjectId(f))}" d="${pathData(p, f)}" fill="none" stroke="transparent" stroke-width="${24 / scale}" pointer-events="stroke"/>`,
        );
        retainItem(f.id,retainedStart,plane);
        continue;
      }
      if (boundaries.has(f)) {
        const group = boundaries.get(f);
        if (group[0] === f) parts.push(emitBoundaries(group));
      } else if (roadGroupOf.has(f)) band = emitRoadGroup(roadGroupOf.get(f));
      else if (f.geometry === 'polygon') {
        const opacity = paintOpacity(f) * (s.opacity === undefined ? 1 : s.opacity);
        // An editing gap never changes the physical area. Only handles and
        // editable boundary edges consult openPath/boundaryGaps.
        const areaStroke = s.areaStrokeWidthPx ?? (category(f.category).group === '建筑' ? 0.7 : 0);
        // Keep the padded region for road/label layout. Polygons with no
        // offset outlines and no paint reaching the tile need no SVG paths.
        if (paintViewport && !isWaterSurface(f)) {
          const box = nodeWindow(p, f).roots[0];
          const stroke = Math.max(areaStroke, 0);
          const pad = Math.max(s.areaInnerWidthPx || 0, stroke / (outlines.isMasked(f) || s.areaStrokePosition === 'outside' ? 1 : 2)) / scale;
          if (box && (box.x2 + pad < paintViewport.x || box.x - pad > paintViewport.x + paintViewport.w ||
                      box.y2 + pad < paintViewport.y || box.y - pad > paintViewport.y + paintViewport.h)) continue;
        }
        const d = isWaterSurface(f) ? surfacePath(waterLayout.surfaces.get(f.id)) : pathData(p, f);
        const overlay = s.textureOverlay && s.fillPattern && typeof s.fillPattern === 'object' && (plane === 'land' || plane === 'water');
        const fillOpacity = opacity * areaFillOpacity(p, f, s, scale);
        const base = overlay ? esc(s.fillPattern.background || s.color) : polygonFill(s);
        const alpha = fillOpacity * (overlay ? s.fillPattern.backgroundOpacity ?? 1 : 1);
        const fill = `<path fill-rule="evenodd" opacity="${alpha}" data-id="${esc(renderObjectId(f))}" d="${d}" fill="${base}"/>`;
        const borders = areaBorders(f, { ...s, areaStrokeWidthPx:areaStroke }, d, opacity);
        parts.push(layerWrap(f, paintGeometry(f, fill + borders)));
        if (overlay && fillOpacity > 0) {
          // Apply opacity once to the symbol layer, not once per overlapping
          // feature. The underlay stays in the land pass, below water.
          let texture = overlayPatterns.get(s.fillPattern);
          if (!texture) {
            texture = { ...s.fillPattern, backgroundOpacity:0, opacity:1 };
            overlayPatterns.set(s.fillPattern, texture);
          }
          const pattern = polygonFill({ ...s, fillPattern:texture });
          const strength = fillOpacity * (s.fillPattern.opacity ?? 1);
          const key = pattern + ':' + strength;
          if (!textures.has(key)) textures.set(key, {strength, paths:[]});
          textures.get(key).paths.push(layerWrap(f,
            `<path data-texture-owner="${esc(renderObjectId(f))}" fill-rule="evenodd" d="${d}" fill="${pattern}"/>`));
        }
      } else if (f.geometry === 'point') {
        if(inlineText(f))for(const[index,mark]of(inlineTextMarks.get(f.id)||[]).entries())parts.push(paint(f,decoration(mark,scale,index)));
        if(inlineIconIds.has(f.id))parts.push(paint(f,icon(p,f,scale)));
      }

      else {
        // Structure casings apply to every line family, including rail and
        // other non-road paths. Tunnel fragments used to skip this branch and
        // therefore lost their casing and dash phase entirely.
        if (f.structure === 'bridge' || f.structure === 'tunnel' ||
            (s.casingPattern && s.casingPattern !== 'none') || Number(s.edgeWidthPx)>0 || Number(s.casingWidthPx)>0)
          parts.push(paint(f, paintGeometry(f, casing(p, f, scale, viewport))));
        const backgroundStroke = strokeBackground(p, f, scale);
        if (backgroundStroke) parts.push(paint(f, paintGeometry(f, backgroundStroke)));
        parts.push(paint(f, paintGeometry(f, surface(p, f, scale, layoutScale, viewport), true)));
      }
      retainItem(f.id,retainedStart,plane,band);
    }
    if (textures.size) emitTextures();
    if (patternDefs.length) parts.unshift(`<defs>${patternDefs.join('')}</defs>`);
    retainedGeometryPlan={prefix:(patternDefs.length?`<defs>${patternDefs.join('')}</defs>`:'')+prefix,items:retainedItems};
    bottom = bottomParts.some(Boolean) ? `<g stroke-linecap="round" stroke-linejoin="round">${bottomParts.join('')}</g>` : '';
    top = topParts.some(Boolean) ? `<g data-top-paint="">${topParts.join('')}</g>` : '';
    return parts.join('');
  };
  const reusePaint = savedPaint?.project === owner && savedPaint.key === paintKey;
  const geometryMarkup = reusePaint ? savedPaint.markup : buildGeometry();
  if (onStage) onStage('geometry', performance.now());
  if (paintKey && !reusePaint) {
    engine.retainedPaint = { project: owner, key: paintKey, markup: geometryMarkup, plan:retainedGeometryPlan, roadBands, bottom, top };
    engine.stats.paintBuilds = (engine.stats.paintBuilds || 0) + 1;
  }
  // Area symbols are cartographic markers, independent of their fill plane.
  // Emit them with the point overlay so buildings, roads and later land fills
  // cannot cover them. Text still uses the normal label collision pass.
  const areaMarks=areaIcons.flatMap(({feature:f, anchor, marker, size, color})=>{
    if (iconCollisions.has(f.id)) return [];
    const svg = inlineIconSvg(marker.svg, f.category, size, color, f.id);
    return svg ? [paint(f, `<g data-area-icon="${esc(f.id)}" opacity="${Number(marker.opacity ?? 1)}" color="${esc(color)}" transform="translate(${anchor.x} ${anchor.y}) scale(${1 / scale})"><g data-id="${esc(renderObjectId(f))}">${svg}</g></g>`)] : [];
  });
  const points = pointIcons
    .filter((f) => planeOf(f)==='marker' && !iconCollisions.has(f.id))
    .sort(
      (a, b) =>
        comparePaintAtZoom(a, b) ||
        category(a.category).order - category(b.category).order ||
        (entry.paintOrder.get(renderObjectId(a)) ?? 0) - (entry.paintOrder.get(renderObjectId(b)) ?? 0),
    )
    .map((f) => paint(f, icon(p, f, scale)));
  const paintMarks = queried.marks
    .filter((m) => !hiddenLabels.has(m) && !waterClipOnly?.has(m.id) && (
      m.kind === 'arrow'
        ? directionVisible(scale, settings(p).arrowMinZoom)
        : labels && !inlineText(byId.get(m.id)) && labelVisible(byId.get(m.id) || m)
    ))
    // Paint low-priority decorations first and high-priority labels last.
    // Label layout already resolves collisions in descending priority; this
    // complementary order makes that priority visible on the canvas too:
    // region names stay above road names when their boxes meet. A stable
    // source index keeps equal-priority labels deterministic.
    .sort(
      (a, b) =>
        (a.priority ?? -Infinity) - (b.priority ?? -Infinity) ||
        Number(isLabelFeature(byId.get(a.id) || a)) - Number(isLabelFeature(byId.get(b.id) || b)) ||
        (a.id || '').localeCompare(b.id || ''),
    );

  const belowTop = [], aboveTop = [];
  for (const [i, mark] of paintMarks.entries()) {
    const plane = top && mark.kind === 'arrow' ? belowTop : aboveTop;
    plane.push(paint(mark, paintGeometry(byId.get(mark.id) || mark, decoration(mark, scale, i))));
  }
  const decorationItems = [...areaMarks, ...points, ...belowTop, top, ...aboveTop];
  const decorations = decorationItems.join('');
  sceneParts?.({
    geometry: streamSceneParts && retainedGeometryPlan ? null : geometryMarkup + '</g>',
    decorations: streamSceneParts ? null : decorations,
    geometryPlan: retainedGeometryPlan, bottom, iconCollisions,
    ...(streamSceneParts ? { decorationItems, roadBands } : {}),
  });
  if (onStage) onStage('decorations', performance.now());
  return returnMarkup ? (externalBackground ? '' : bottom) + geometryMarkup + decorations + '</g>' : '';
}
export function exportSVG(p, width, visible = () => true, references = true, options={}) {
  const height = Math.round((width * p.extent.height) / p.extent.width);
  const scale=width/p.extent.width;
  if(!(scale>0)||!Number.isFinite(scale))throw Error('导出显示级别无效');
  return withDisplayZoom(options.zoom,()=>`<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${width}" height="${height}" viewBox="0 0 ${p.extent.width} ${p.extent.height}">${drawing(p, { ...options,scale, visible, references })}</svg>`);
}
