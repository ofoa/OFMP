// Import OpenStreetMap / OpenGeoFiction XML (API 0.6 `map` response or a saved
// .osm file) as OFMP objects.  This is the inverse of `editor/export/osm.js`:
// the same linear degrees -> metres frame is used, so a region can be
// downloaded, edited and exported again without shifting.
//
// Object model differences are accepted on purpose: tags that have no OFMP
// layer land on the generic `custom_*` layers, and every original tag is kept
// in `feature.tags` so a later export still carries it.
import { BASE_CATEGORIES, LABEL_TYPES } from '../model/catalog.js';
import { ensureProperties } from '../model/properties.js';
import { createProject, uid } from '../model/model.js';
import { LAYER_SEMANTICS } from '../export/osm.js';

export const OGF_ENDPOINT = 'https://api.opengeofiction.net';
export const MAX_LATITUDE = 85.0511287798066;
// OpenStreetMap-compatible servers refuse boxes larger than 0.25 square
// degrees; checking here keeps the user on the map instead of a raw 400.
export const MAX_BBOX_AREA = 0.25;
const EARTH_RADIUS = 6378137;

const catalogById = new Map(BASE_CATEGORIES.map((record) => [record.id, record]));

// Every layer that has an OSM meaning, including the ones whose meaning is
// implied by the layer name and therefore absent from the catalog record.
const CANDIDATES = BASE_CATEGORIES.flatMap((record) => {
  const tags = record.osm && Object.keys(record.osm).length ? record.osm : LAYER_SEMANTICS[record.id];
  return tags && Object.keys(tags).length
    ? [{ id: record.id, geometry: record.geometry, tags }]
    : [];
});

const BOUNDARY_LEVELS = new Map();
for (const record of BASE_CATEGORIES) {
  const level = Number(record.osm?.admin_level);
  if (record.id.startsWith('boundary_') && Number.isInteger(level) && !BOUNDARY_LEVELS.has(level))
    BOUNDARY_LEVELS.set(level, record.id);
}

const PLACE_LABELS = new Map();
for (const item of LABEL_TYPES) {
  const place = item.place || item.id;
  if (!PLACE_LABELS.has(place)) PLACE_LABELS.set(place, `label_${item.id}`);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (value) =>
  String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] !== '#') return ENTITIES[body] ?? match;
    const code = body[1] === 'x' || body[1] === 'X'
      ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
  });

const ELEMENT = /<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attributes(source) {
  const result = {};
  if (!source) return result;
  ATTRIBUTE.lastIndex = 0;
  let match;
  while ((match = ATTRIBUTE.exec(source))) result[match[1]] = decode(match[2] ?? match[3] ?? '');
  return result;
}

// OSM XML is a flat stream of five element names, so a dedicated scanner is
// both faster and dependency-free compared with a full DOM parser (the test
// suite and the Android WebView have no DOMParser guarantee).
export function parseOsmXml(xml) {
  if (typeof xml !== 'string' || !/<osm[\s>]/.test(xml)) throw Error('不是有效的 OSM XML 数据');
  const result = { bounds: null, nodes: new Map(), ways: new Map(), relations: new Map() };
  const source = xml.replace(/<!--[\s\S]*?-->/g, '');
  let current = null;
  const commit = () => {
    if (!current) return;
    const store = current.kind === 'node' ? result.nodes
      : current.kind === 'way' ? result.ways : result.relations;
    if (current.id) store.set(current.id, current);
    current = null;
  };
  ELEMENT.lastIndex = 0;
  let match;
  while ((match = ELEMENT.exec(source))) {
    const closing = match[1] === '/';
    const name = match[2];
    if (closing) {
      if (current?.kind === name) commit();
      continue;
    }
    const attrs = attributes(match[3]);
    const open = { kind: name, id: attrs.id, tags: {}, refs: [], members: [] };
    if (name === 'bounds') {
      const box = [attrs.minlon, attrs.minlat, attrs.maxlon, attrs.maxlat].map(Number);
      if (box.every(Number.isFinite)) result.bounds = box;
      continue;
    }
    if (name === 'node' || name === 'way' || name === 'relation') {
      commit();
      if (name === 'node') {
        open.lon = Number(attrs.lon);
        open.lat = Number(attrs.lat);
        if (!Number.isFinite(open.lon) || !Number.isFinite(open.lat)) continue;
      }
      current = open;
      if (match[4] === '/') commit();
      continue;
    }
    if (!current) continue;
    if (name === 'tag' && attrs.k) current.tags[attrs.k] = attrs.v ?? '';
    else if (name === 'nd' && attrs.ref) current.refs.push(attrs.ref);
    else if (name === 'member' && attrs.ref)
      current.members.push({ type: attrs.type || '', ref: attrs.ref, role: attrs.role || '' });
  }
  commit();
  return result;
}

// Accepts `[west, south, east, north]` or the normalized form, so callers do
// not have to remember which shape each entry point wants.
export function normalizeBbox(input) {
  const list = Array.isArray(input) ? input
    : input && typeof input === 'object'
      ? [input.minLon, input.minLat, input.maxLon, input.maxLat]
      : null;
  if (!list || list.length !== 4) throw Error('经纬度范围无效');
  const [minLon, minLat, maxLon, maxLat] = list.map(Number);
  if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) throw Error('经纬度范围无效');
  if (!(maxLon > minLon) || !(maxLat > minLat))
    throw Error('东经度需大于西经度，北纬度需大于南纬度');
  if (minLon < -180 || maxLon > 180 || minLat < -MAX_LATITUDE || maxLat > MAX_LATITUDE)
    throw Error(`经纬度超出可用范围（±180°，±${MAX_LATITUDE.toFixed(6)}°）`);
  if ((maxLon - minLon) * (maxLat - minLat) > MAX_BBOX_AREA)
    throw Error(`范围过大：单次载入上限为 ${MAX_BBOX_AREA} 平方度，请缩小框选区域`);
  return { minLon, minLat, maxLon, maxLat };
}

// A local map keeps true metre distances so line widths and the scale bar stay
// meaningful; the exporter maps degrees linearly, which matches this frame.
export function extentForBbox({ minLat, maxLat, minLon, maxLon }) {
  const middle = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const width = (maxLon - minLon) * Math.cos(middle) * EARTH_RADIUS * (Math.PI / 180);
  const height = (maxLat - minLat) * EARTH_RADIUS * (Math.PI / 180);
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

// Keys that only refine another tag. A layer identified by `bridge=yes` alone
// (footbridge) must not outrank the layer the object is actually about
// (`railway=rail`), so modifier matches weigh less than the main keys.
const MODIFIER_KEYS = new Set([
  'bridge', 'tunnel', 'area', 'usage', 'highspeed', 'station', 'public_transport',
  'railway:preserved', 'layer', 'electrified', 'access', 'service',
]);

function matchCategory(tags, geometry) {
  if (geometry === 'line' && tags.boundary === 'administrative') {
    const level = Number(tags.admin_level);
    if (Number.isInteger(level)) {
      if (BOUNDARY_LEVELS.has(level)) return BOUNDARY_LEVELS.get(level);
      const nearest = [...BOUNDARY_LEVELS.keys()].reduce((a, b) =>
        Math.abs(b - level) < Math.abs(a - level) ? b : a);
      return BOUNDARY_LEVELS.get(nearest);
    }
  }
  let best = null, bestFull = false, bestScore = 0;
  for (const candidate of CANDIDATES) {
    if (candidate.geometry !== geometry) continue;
    let score = 0, conflict = false;
    for (const [key, value] of Object.entries(candidate.tags)) {
      if (tags[key] === undefined) continue;
      if (tags[key] !== value) { conflict = true; break; }
      score += MODIFIER_KEYS.has(key) ? 1 : 2;
    }
    if (conflict || !score) continue;
    // A layer whose tags are all present beats a broader layer that only
    // shares one tag: `natural=water` alone must not become `natural=water +
    // water=sea`, which is the more specific sea layer.
    const full = Object.entries(candidate.tags).every(([key, value]) => tags[key] === value);
    if (best && (full ? 1 : 0) < (bestFull ? 1 : 0)) continue;
    if (best && full === bestFull && score <= bestScore) continue;
    best = candidate.id;
    bestFull = full;
    bestScore = score;
  }
  return best;
}

// Closed ways are areas only when their tags say so; a closed highway is a
// roundabout, not a surface.
function isArea(tags, closed) {
  if (!closed) return false;
  if (tags.area === 'no') return false;
  if (tags.area === 'yes') return true;
  if (tags.building || tags.landuse || tags.leisure || tags.natural || tags.amenity ||
      tags.military || tags.office || tags.tourism || tags.historic || tags.man_made === 'bridge')
    return true;
  if (tags.place === 'island') return true;
  if (tags.boundary === 'administrative') return true;
  if (tags.railway === 'platform') return true;
  if (tags.aeroway && ['terminal', 'apron', 'helipad'].includes(tags.aeroway)) return true;
  if (tags.waterway && ['riverbank', 'dock'].includes(tags.waterway)) return true;
  return false;
}

const IGNORED_ONLY = new Set(['created_by', 'source', 'source:name', 'note', 'attribution', 'import']);
function hasFeatureTags(tags) {
  return Object.keys(tags).some((key) => !IGNORED_ONLY.has(key));
}

function pointCategory(tags) {
  const direct = matchCategory(tags, 'point');
  if (direct) return direct;
  if (tags.place && PLACE_LABELS.has(tags.place)) return PLACE_LABELS.get(tags.place);
  return tags.name ? 'custom_point' : null;
}

function lineOrAreaCategory(tags, geometry) {
  return matchCategory(tags, geometry) ||
    (geometry === 'polygon' ? 'custom_polygon' : 'custom_line');
}

function structureOf(tags) {
  if (tags.bridge && tags.bridge !== 'no') return 'bridge';
  if (tags.tunnel && tags.tunnel !== 'no') return 'tunnel';
  return 'ground';
}

function levelOf(tags) {
  const value = Number(tags.layer);
  return Number.isFinite(value) ? Math.max(-32, Math.min(32, value)) : 0;
}

function makeFeature({ category, geometry, nodes, tags, holes }) {
  const feature = {
    id: uid(),
    category,
    geometry,
    nodes,
    name: typeof tags.name === 'string' ? tags.name : '',
    level: levelOf(tags),
    structure: structureOf(tags),
    style: {},
    tags: { ...tags },
    routeMembers: [],
    extensions: {},
    ...(holes?.length ? { holes } : {}),
  };
  if (!catalogById.has(category)) feature.category = geometry === 'point'
    ? 'custom_point' : geometry === 'polygon' ? 'custom_polygon' : 'custom_line';
  return ensureProperties(feature);
}

// Multipolygon members are frequently split into several open ways; stitch
// endpoint-matching segments back into rings before building the face.
function assembleRings(segments) {
  const rings = [];
  const pool = segments.filter((segment) => segment.length >= 2).map((segment) => [...segment]);
  while (pool.length) {
    let ring = pool.shift();
    let guard = pool.length + 1;
    while (ring.at(-1) !== ring[0] && guard--) {
      const end = ring.at(-1);
      const index = pool.findIndex((segment) => segment[0] === end || segment.at(-1) === end);
      if (index < 0) break;
      const [segment] = pool.splice(index, 1);
      ring = segment[0] === end
        ? ring.concat(segment.slice(1))
        : ring.concat(segment.slice(0, -1).reverse());
    }
    if (ring.length >= 4 && ring[0] === ring.at(-1)) rings.push(ring);
  }
  return rings;
}

function ringContains(ring, point) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.lat > point.lat) !== (b.lat > point.lat) &&
        point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lon)
      inside = !inside;
  }
  return inside;
}

export function buildOsmFeatures(xml, frame) {
  const data = parseOsmXml(xml);
  const { minLon, minLat, maxLon, maxLat, width, height } = frame;
  const toWorld = (lon, lat) => ({
    x: ((lon - minLon) / (maxLon - minLon)) * width,
    y: ((maxLat - lat) / (maxLat - minLat)) * height,
  });

  const nodes = {};
  const ids = new Map();
  const nodeId = (ref) => {
    if (ids.has(ref)) return ids.get(ref);
    const source = data.nodes.get(ref);
    if (!source) return null;
    const id = uid();
    ids.set(ref, id);
    nodes[id] = toWorld(source.lon, source.lat);
    return id;
  };
  const ringNodes = (refs) => {
    const list = refs.map(nodeId).filter(Boolean);
    if (list.length > 1 && list[0] === list.at(-1)) list.pop();
    return list.length >= 3 ? list : null;
  };

  const features = [];
  const stats = { features: 0, points: 0, lines: 0, areas: 0, nodes: 0, skipped: [] };
  const skip = (kind) => {
    const entry = stats.skipped.find((item) => item.kind === kind);
    if (entry) entry.count++;
    else stats.skipped.push({ kind, count: 1 });
  };

  const relationWays = new Set();
  for (const relation of data.relations.values())
    if (relation.tags.type === 'multipolygon')
      for (const member of relation.members)
        if (member.type === 'way' && data.ways.has(member.ref)) relationWays.add(member.ref);

  for (const way of data.ways.values()) {
    if (relationWays.has(way.id)) continue;
    const closed = way.refs.length >= 4 && way.refs[0] === way.refs.at(-1);
    if (way.refs.length < 2) { skip('无节点的路径'); continue; }
    const geometry = isArea(way.tags, closed) ? 'polygon' : 'line';
    const list = geometry === 'polygon' ? ringNodes(way.refs) : way.refs.map(nodeId).filter(Boolean);
    if (!list || list.length < (geometry === 'polygon' ? 3 : 2)) { skip('无节点的路径'); continue; }
    const category = lineOrAreaCategory(way.tags, geometry);
    features.push(makeFeature({ category, geometry, nodes: list, tags: way.tags }));
    geometry === 'polygon' ? stats.areas++ : stats.lines++;
  }

  for (const relation of data.relations.values()) {
    if (relation.tags.type !== 'multipolygon') { skip('关系'); continue; }
    const outerSegments = [], innerSegments = [];
    for (const member of relation.members) {
      const way = data.ways.get(member.ref);
      if (member.type !== 'way' || !way) continue;
      if (member.role === 'inner') innerSegments.push(way.refs);
      else outerSegments.push(way.refs);
    }
    const rings = assembleRings(outerSegments);
    if (!rings.length) { skip('关系'); continue; }
    const holes = assembleRings(innerSegments);
    const tags = { ...relation.tags };
    delete tags.type;
    const category = lineOrAreaCategory(tags, 'polygon') || 'custom_polygon';
    for (const ring of rings) {
      const list = ringNodes(ring);
      if (!list) continue;
      const ringPoints = ring.map((ref) => data.nodes.get(ref)).filter(Boolean)
        .map((node) => ({ lon: node.lon, lat: node.lat }));
      const used = new Set();
      const inner = holes
        .filter((hole) => {
          const point = data.nodes.get(hole[0]);
          if (!point || !ringContains(ringPoints, { lon: point.lon, lat: point.lat })) return false;
          const key = hole.join('/');
          if (used.has(key)) return false;
          used.add(key);
          return true;
        })
        .map((hole) => ringNodes(hole))
        .filter(Boolean);
      features.push(makeFeature({ category, geometry: 'polygon', nodes: list, tags, holes: inner }));
      stats.areas++;
    }
  }

  for (const node of data.nodes.values()) {
    if (!hasFeatureTags(node.tags)) continue;
    const category = pointCategory(node.tags);
    if (!category) { skip('无匹配图层的点'); continue; }
    const id = nodeId(node.id);
    if (!id) continue;
    features.push(makeFeature({ category, geometry: 'point', nodes: [id], tags: node.tags }));
    stats.points++;
  }

  stats.nodes = Object.keys(nodes).length;
  stats.features = features.length;
  return { nodes, features, stats };
}

export function createProjectFromOsm(xml, { bbox, name = '' } = {}) {
  const box = normalizeBbox(bbox);
  const extent = extentForBbox(box);
  const { nodes, features, stats } = buildOsmFeatures(xml, { ...box, ...extent });
  const project = createProject();
  project.name = String(name || '').trim() ||
    `OGF ${box.minLat.toFixed(3)}, ${box.minLon.toFixed(3)}`;
  project.extent = extent;
  project.nodes = nodes;
  project.features = features;
  project.extensions.source = {
    provider: 'opengeofiction',
    bbox: [box.minLon, box.minLat, box.maxLon, box.maxLat],
  };
  return { project, stats };
}

// Merge into an existing georeferenced map: the requested box is projected
// through the target's own frame, so objects land on the right spot without
// touching the rest of the map.
export function appendOsmFeatures(target, built) {
  for (const [id, node] of Object.entries(built.nodes)) target.nodes[id] = node;
  target.features.push(...built.features);
  return built.stats;
}

export function mergeOsmIntoProject(target, xml, bbox) {
  const box = normalizeBbox(bbox || target?.extensions?.source?.bbox);
  return appendOsmFeatures(target, buildOsmFeatures(xml, {
    ...box,
    width: target.extent.width,
    height: target.extent.height,
  }));
}

export function ogfMapUrl(bbox, endpoint = OGF_ENDPOINT) {
  const box = normalizeBbox(bbox);
  const fix = (value) => value.toFixed(7);
  return `${String(endpoint).replace(/\/+$/, '')}/api/0.6/map?bbox=` +
    [box.minLon, box.minLat, box.maxLon, box.maxLat].map(fix).join(',');
}

export function ogfErrorMessage(status, body = '') {
  const text = String(body).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return `OpenGeoFiction 返回 ${status}` + (text ? `：${text.slice(0, 160)}` : '');
}

export async function fetchOgfXml(bbox, { endpoint = OGF_ENDPOINT, fetcher = globalThis.fetch } = {}) {
  if (typeof fetcher !== 'function') throw Error('当前环境不支持网络请求，请在桌面版中载入');
  const url = ogfMapUrl(bbox, endpoint);
  let response;
  try {
    response = await fetcher(url, { headers: { Accept: 'application/xml' } });
  } catch (error) {
    // Browsers report a blocked or unreachable request as a bare
    // "Failed to fetch"; keep the original detail for troubleshooting.
    throw Error('无法连接 OpenGeoFiction：' + (error?.message || '网络错误'));
  }
  const text = await response.text();
  if (!response.ok) throw Error(ogfErrorMessage(response.status, text));
  if (!/<osm[\s>]/.test(text)) throw Error('OpenGeoFiction 返回的不是 OSM 数据');
  return text;
}

export function describeStats(stats) {
  if (!stats) return '';
  const parts = [`${stats.features} 个地物`];
  if (stats.points) parts.push(`${stats.points} 个点`);
  if (stats.lines) parts.push(`${stats.lines} 条线`);
  if (stats.areas) parts.push(`${stats.areas} 个面`);
  if (stats.skipped.length)
    parts.push(`跳过 ${stats.skipped.reduce((sum, item) => sum + item.count, 0)} 项`);
  return parts.join(' · ');
}
