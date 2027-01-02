import '../../vendor/polygon-clipping.js';
import { bounds, overlaps, pointInPolygon } from './line-math.js';
import { ringPoints } from './rings.js';
import { BASE_CATEGORIES } from '../model/catalog.js';
import { closedAdministrativeRegions, isAdministrativePlace } from '../model/administrative-boundaries.js';
import { smartMemberParts } from '../../smart-roads/model/smart-member.js';

const clip = globalThis.polygonClipping;
const stations = new Set(['rail_station', 'metro_station', 'bus_stop']);
const finite = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const xy = points => points.map(p => [p.x, p.y]);

// Translate before taking cross products to preserve small lots on large maps.
function area(polygons) {
  let total = 0;
  for (const polygon of polygons) polygon.forEach((ring, index) => {
    const [x, y] = ring[0];
    let sum = 0;
    for (let i = 1; i < ring.length - 1; i++) {
      const [a, b] = ring[i], [c, d] = ring[i + 1];
      sum += (a - x) * (d - y) - (b - y) * (c - x);
    }
    total += (index ? -1 : 1) * Math.abs(sum) / 2;
  });
  return total;
}

function region(rings) {
  // Even-odd fill preserves islands inside holes, independent of ring order.
  const polygons = rings.length === 1 ? [[xy(rings[0])]] : clip.xor(...rings.map(r => [xy(r)]));
  const edges = rings.flatMap(r => r.map((a, i) => {
    const b = r[(i + 1) % r.length];
    return { a, b, box: bounds([a, b]) };
  })).filter(({ a, b }) => a.x !== b.x || a.y !== b.y);
  const box = bounds(rings.flat());
  function contains(q) {
    if (q.x < box.x || q.x > box.x2 || q.y < box.y || q.y > box.y2) return false;
    for (const { a, b, box: e } of edges) {
      if (q.x < e.x || q.x > e.x2 || q.y < e.y || q.y > e.y2) continue;
      if (Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) < 1e-8) return true;
    }
    return rings.reduce((inside, r) => inside !== pointInPolygon(q, r), false);
  }
  // Split at every boundary crossing, including collinear edges. Testing just
  // the two endpoints misses through roads and paths crossing enclaves.
  function length(a, b) {
    const segment = bounds([a, b]);
    if (!overlaps(segment, box)) return 0;
    const dx = b.x - a.x, dy = b.y - a.y, size = Math.hypot(dx, dy);
    if (!size) return 0;
    const cuts = [0, 1];
    for (const { a: c, b: d, box: e } of edges) {
      if (!overlaps(segment, e)) continue;
      const x = c.x - a.x, y = c.y - a.y, u = d.x - c.x, v = d.y - c.y;
      const det = dx * v - dy * u;
      if (det === 0) {
        if (x * dy !== y * dx) continue;
        for (const p of [c, d]) {
          const t = Math.abs(dx) > Math.abs(dy) ? (p.x - a.x) / dx : (p.y - a.y) / dy;
          if (t > 0 && t < 1) cuts.push(t);
        }
      } else {
        const t = (x * v - y * u) / det, s = (x * dy - y * dx) / det;
        if (t > 0 && t < 1 && s >= 0 && s <= 1) cuts.push(t);
      }
    }
    cuts.sort((a, b) => a - b);
    let sum = 0;
    for (let i = 1; i < cuts.length; i++) {
      const t = (cuts[i] + cuts[i - 1]) / 2;
      if (contains({ x: a.x + t * dx, y: a.y + t * dy })) sum += cuts[i] - cuts[i - 1];
    }
    return sum * size;
  }
  function clippedArea(paths) {
    const extent = bounds(paths[0]);
    if (!overlaps(extent, box)) return 0;
    const polygon = paths.map(xy);
    if (!edges.some(e => overlaps(extent, e.box))) return contains(paths[0][0]) ? area([polygon]) : 0;
    return area(clip.intersection(polygons, polygon));
  }
  return { area: area(polygons), contains, length, clippedArea };
}

export function cityScopes(project) {
  const { width, height } = project.extent;
  const byId = new Map(project.features.map(f => [f.id, f]));
  const places = project.features.filter(f => isAdministrativePlace(f, project));
  const regions = closedAdministrativeRegions(project, places, id => byId.get(id));
  const scopes = [{ id: null, name: project.name, population: null, rings: [[
    { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
  ]] }];
  for (const place of places) {
    const faces = regions.get(place.id);
    if (!faces) continue;
    const value = place.properties?.population;
    const population = String(value ?? '').trim() && Number.isSafeInteger(+value) && +value >= 0 ? +value : null;
    scopes.push({ id: place.id, name: place.name || place.id, population, rings: faces.map(f => f.points) });
  }
  return scopes;
}

export function cityStatistics(project, scope) {
  const mask = region(scope.rings);
  if (!(mask.area > 0)) throw Error('Invalid area');
  const layers = new Map([...BASE_CATEGORIES, ...(project.extensions?.customLayers || [])].map(c => [c.id, c]));
  const parents = new Set(project.features.filter(f => f.extensions?.smartRoad?.enabled).map(f => f.id));
  const result = {
    area: mask.area, population: scope.population, road: 0, rail: 0, buildings: 0, footprint: 0,
    rail_station: 0, metro_station: 0, bus_stop: 0, land: new Map(), skipped: 0,
  };
  for (const f of project.features) {
    if (f.extensions?.svgSource) continue;
    const layer = layers.get(f.category);
    if (!layer) continue;
    if (f.geometry === 'point' && stations.has(f.category)) {
      const point = project.nodes[f.nodes[0]];
      if (!finite(point)) result.skipped++;
      else if (mask.contains(point)) result[f.category]++;
    } else if (f.geometry === 'line') {
      const road = layer.group === '路网' && !layer.osm?.aeroway;
      const rail = layer.group === '交通路线' && layer.osm?.railway;
      if (!road && !rail) continue;
      if (road && smartMemberParts(f).some(part => parents.has(part.parent))) continue;
      const points = f.nodes.map(id => project.nodes[id]);
      if (points.length < 2 || !points.every(finite)) { result.skipped++; continue; }
      for (let i = 1; i < points.length; i++)
        result[road ? 'road' : 'rail'] += mask.length(points[i - 1], points[i]);
    } else if (f.geometry === 'polygon' && !f.openPath) {
      const building = layer.group === '建筑' || layer.osm?.building;
      if (!building && layer.group !== '用地') continue;
      const paths = ringPoints(project, f);
      if (paths.some(r => r.length < 3 || !r.every(finite))) { result.skipped++; continue; }
      let size;
      try { size = mask.clippedArea(paths); }
      catch { result.skipped++; continue; }
      if (!(size > 0)) continue;
      if (building) {
        result.buildings++;
        result.footprint += size;
      } else result.land.set(f.category, (result.land.get(f.category) || 0) + size);
    }
  }
  return result;
}
