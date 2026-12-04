import { nativeAssemblyKind } from '../entities/native.js';
import { featureOpacity } from '../model/layer-opacity.js';
import { category } from '../model/model.js';
import { esc } from './render.js';
import { renderFields } from './entry.js';

const DEFAULT_AXIS_COLOR = '#5f6b7a';
const PLATFORM_COLOR = '#0b7285';
const TURNOUT_COLOR = '#c92a2a';

const pointsOf = (project, ids) =>
  (ids || []).map((id) => project?.nodes?.[id]).filter(Boolean);

function visibleAtZoom(fields, zoom) {
  if (fields.display?.hidden === true || fields.display?.visible === false) return false;
  if (zoom == null) return true;
  const value = Number(zoom);
  if (!Number.isFinite(value)) return true;
  return value >= Number(fields.display?.minZoom ?? 0) &&
    value <= Number(fields.display?.maxZoom ?? 24);
}

function axisStyle(project, feature) {
  const fields = renderFields(project, feature);
  const layer = project?.styles?.[feature.category] || {};
  const style = { ...layer, ...(fields.style || {}) };
  return { fields, color: style.color || DEFAULT_AXIS_COLOR };
}

const polyline = (points, color, scale, dash = true) => {
  if (points.length < 2) return '';
  return `<polyline points="${points.map((point) => `${point.x},${point.y}`).join(' ')}" fill="none" stroke="${esc(color)}" stroke-width="${2 / scale}" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${6 / scale} ${4 / scale}"` : ''}/>`;
};

const centroid = (points) => ({
  x: points.reduce((sum, point) => sum + point.x, 0) / Math.max(1, points.length),
  y: points.reduce((sum, point) => sum + point.y, 0) / Math.max(1, points.length),
});

/**
 * Editor-only overlay for one Assembly. OSM-backed members are already drawn by
 * the ordinary renderer; this layer adds the controlling axis, platform centre
 * or turnout contacts that the native entity owns.
 */
export function assemblyMarkup(project, feature, { scale = 1, zoom = null } = {}) {
  const kind = nativeAssemblyKind(feature);
  if (!kind || kind === 'buildingGroup') return '';
  // A road assembly's controlling axis is the source feature itself, so the
  // generic selection outline already marks the same centerline. Drawing the
  // axis overlay too produced two staggered dashed lines on one path.
  if (kind === 'roadAssembly') return '';
  const hidden = new Set(project?.extensions?.layers?.hidden || []);
  const group = category(feature.category)?.group;
  if (hidden.has(feature.category) || (group && hidden.has(`group:${group}`))) return '';
  const { fields, color } = axisStyle(project, feature);
  if (!visibleAtZoom(fields, zoom)) return '';
  const opacity = featureOpacity(project, feature) * Number(fields.display?.opacity ?? 1);
  if (!(opacity > 0)) return '';

  let body = '';
  if (kind === 'platform') {
    const center = (feature.extensions?.railwayPlatform?.center || []).map((point) => ({ x: point.x, y: point.y }));
    if (center.length > 1) body = polyline(center, PLATFORM_COLOR, scale);
    else {
      const point = center[0] || centroid(pointsOf(project, feature.nodes));
      body = `<circle cx="${point.x}" cy="${point.y}" r="${4 / scale}" fill="#ffffff" stroke="${PLATFORM_COLOR}" stroke-width="${1.5 / scale}"/>`;
    }
  } else if (kind === 'turnout') {
    const contacts = (feature.extensions?.railwayTurnout?.contacts || [])
      .map((contact) => project?.nodes?.[contact.railNode] || project?.nodes?.[contact.node])
      .filter(Boolean);
    const points = contacts.length ? contacts : pointsOf(project, feature.nodes);
    const point = centroid(points);
    body = points.map((item) =>
      `<circle cx="${item.x}" cy="${item.y}" r="${3 / scale}" fill="${TURNOUT_COLOR}" opacity=".8"/>`).join('');
    if (points.length)
      body += `<path d="M${point.x - 5 / scale} ${point.y - 5 / scale}L${point.x + 5 / scale} ${point.y + 5 / scale}M${point.x + 5 / scale} ${point.y - 5 / scale}L${point.x - 5 / scale} ${point.y + 5 / scale}" stroke="${TURNOUT_COLOR}" stroke-width="${1.5 / scale}" stroke-linecap="round"/>`;
  } else {
    body = polyline(pointsOf(project, feature.nodes), color, scale);
  }
  return `<g data-assembly-id="${esc(feature.id)}" data-assembly-kind="${esc(kind)}" opacity="${opacity}" pointer-events="none">${body}</g>`;
}

/** Overlay for the selected Assembly axes only, so the map stays uncluttered. */
export function assemblyLayerMarkup(project, { scale = 1, selectedIds = [], zoom = null } = {}) {
  const selected = new Set(selectedIds);
  if (!selected.size) return '';
  return (project?.features || [])
    .filter((feature) => selected.has(feature.id) && nativeAssemblyKind(feature))
    .map((feature) => assemblyMarkup(project, feature, { scale, zoom }))
    .join('');
}
