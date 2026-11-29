import { FeatureSpatialIndex } from '../geometry/spatial-index.js';
import { projectSegment } from '../geometry/geometry.js';
import { compareGrade, structureRank } from '../geometry/paint-order.js';
import { isRoad } from '../model/catalog.js';
const terminalCache = new WeakMap();

function openGroundLine(f) {
  // A closed ring has no exposed terminal even where an approach meets it.
  return f.geometry === 'line' && !structureRank(f.structure) &&
    !(f.nodes.length > 2 && f.nodes[0] === f.nodes.at(-1)) &&
    !f.extensions?.ordinaryRoundabout && !f.extensions?.circle &&
    f.extensions?.smartPart?.role !== 'junction-ring';
}

export class RoadTerminalIndex {
  constructor(project, features) {
    this.project = project;
    this.roads = new Set(features.filter(openGroundLine));
    this.byId = new Map([...this.roads].map(road => [road.id, road]));
    this.ends = new WeakMap();
    this.distances = new WeakMap();
    this.radius = 0;
  }

  covers(features) {
    return features.every(f => !openGroundLine(f) || this.source(f));
  }

  source(f) {
    if (this.roads.has(f)) return f;
    const road = this.byId.get(f.id);
    // Style-only copies still use the same path. A clipped copy does not.
    return road && road.nodes === f.nodes && road.structure === f.structure && road.level === f.level ? road : null;
  }

  endpoints(f) {
    let ends = this.ends.get(f);
    if (ends) return ends;
    ends = [];
    const last = f.nodes.length - 1;
    for (const [at, key, step] of [[0, 'startCap', 1], [last, 'endCap', -1]]) {
      const q = this.project.nodes[f.nodes[at]];
      if (!q) continue;
      const bucket = q.x.toFixed(5) + ':' + q.y.toFixed(5);
      const end = { f, key, q, bucket, direction: false };
      let adjacent;
      for (let j = at + step; j >= 0 && j <= last; j += step) {
        adjacent = this.project.nodes[f.nodes[j]];
        if (adjacent && Math.hypot(adjacent.x - q.x, adjacent.y - q.y) > 1e-8) break;
      }
      const length = adjacent && Math.hypot(adjacent.x - q.x, adjacent.y - q.y);
      if (length) {
        end.direction = true;
        end.dx = (adjacent.x - q.x) / length;
        end.dy = (adjacent.y - q.y) / length;
      }
      ends.push(end);
    }
    this.ends.set(f, ends);
    return ends;
  }

  candidates(end, radius) {
    if (radius > this.radius) {
      this.radius = radius;
      this.distances = new WeakMap();
    }
    let candidates = this.distances.get(end);
    if (candidates) return candidates;
    const { f, q } = end, r = this.radius;
    this.index ??= new FeatureSpatialIndex(this.project, [...this.roads]);
    candidates = this.index.query(this.index.segments,
      { x: q.x - r, y: q.y - r, x2: q.x + r, y2: q.y + r },
      (other) => other.id !== f.id,
    ).flatMap((segment) => {
      const hit = projectSegment(q, segment.a, segment.b);
      const station = segment.index + hit.t;
      return station > 1e-6 && station < segment.f.nodes.length - 1 - 1e-6
        ? [{ road: segment.f, distance: hit.d }]
        : [];
    });
    this.distances.set(end, candidates);
    return candidates;
  }
}

// Suppress a branch's independent end cap where it enters the interior of a
// through road. Stored end styles remain intact when the junction is moved apart.
export function joinedRoadEnds(
  project,
  features,
  width,
  eligible = (f) => isRoad(f.category),
  revision = null,
  cacheOwner = project,
  topology = null,
) {
  const roads = features.filter((f) => openGroundLine(f) && eligible(f));
  if (roads.length < 2) return features;
  const widths = new Map(roads.map((f) => [f.id, width(f)]));
  const radius = roads.reduce((r, f) => Math.max(r, widths.get(f.id) / 2), 0) + 1e-6;
  // Camera changes affect physical paint widths, but not the distances from
  // terminals to neighbouring segments. Keep those distances for this exact
  // geometry revision and visible road set. A larger search radius rebuilds
  // the candidates; a smaller one can safely reuse their superset.
  if (!topology || roads.some((road) => !topology.source(road))) {
    // A viewport can supply clipped copies of very long paths. Their
    // endpoints and segments belong to that render only.
    const saved = revision == null ? null : terminalCache.get(cacheOwner);
    if (saved?.revision === revision && saved.index.project.nodes === project.nodes &&
        saved.index.roads.size === roads.length && roads.every((road) => saved.index.source(road))) {
      topology = saved.index;
    } else {
      topology = new RoadTerminalIndex(project, roads);
      if (revision != null) terminalCache.set(cacheOwner, { revision, index: topology });
    }
  }
  const replacements = new Map();
  const endpoints = new Map(), active = new Map(roads.map(f => [topology.source(f), f]));
  for (const source of active.keys()) for (const end of topology.endpoints(source)) {
    if (!end.direction) continue;
    if (!endpoints.has(end.bucket)) endpoints.set(end.bucket, []);
    endpoints.get(end.bucket).push(end);
  }
  for (const [source, f] of active) {
    const caps = {}, continuations = {};
    for (const end of topology.endpoints(source)) {
      const { q, key: cap } = end, bucket = endpoints.get(end.bucket);
      if (end.direction && bucket.some((other) =>
        other.f !== source && compareGrade(f, active.get(other.f)) === 0 &&
        Math.hypot(other.q.x - q.x, other.q.y - q.y) < 1e-5 &&
        Math.abs(widths.get(other.f.id) - widths.get(f.id)) < 1e-6 &&
        end.dx * other.dx + end.dy * other.dy < -.98)) {
        caps[cap] = 'butt';
        continuations[cap] = true;
      }
      if (caps[cap] !== 'butt' && topology.candidates(end, radius).some(({ road, distance }) =>
        active.has(road) && distance <= widths.get(road.id) / 2 + 1e-6)) caps[cap] = 'butt';
    }
    if (Object.keys(caps).length)
      replacements.set(f, { ...f, style: { ...f.style, ...caps }, _continuationCaps: continuations });
  }
  return features.map((f) => replacements.get(f) || f);
}
