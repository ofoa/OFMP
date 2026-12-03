import { nativeTemplateBoundaryScore } from '../../geometry-native/index.mjs';
import { isPrimaryBuilding } from './source-buildings.mjs';
import polygonClipping from './vendor/polygon-clipping.mjs';
const randomUUID = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
import {
  describeStreetStructure,
  registerStreetStructure,
  scoreRoadRelations,
  STREET_STRUCTURE_LIMITS,
} from './road-structure.mjs';
import { measureStreetAlignment } from './street-diagnostics.mjs';
import { lanePartitionPlans } from './lane-partition.mjs';
import { searchSubdivisions } from './subdivision-search.mjs';
import { prepareRing, prepareSegments, nearbySegments, pointInPreparedRing } from './prepared-ring.mjs';
export { measureStreetAlignment } from './street-diagnostics.mjs';
export { STREET_STRUCTURE_LIMITS } from './road-structure.mjs';
import { distance, pointInRing, polygonArea, polygonCentroid, segmentsIntersect, selfIntersects } from './geometry.mjs';

// This is the OFMP-native runtime entry. It reads the saved OFMP v5 model,
// derives the buildable face from the model's road widths, and writes generated
// building features back in the same OFMP feature schema. The generator does
// not depend on an intermediate GeoJSON or a second project format.

const ROAD_CATEGORIES = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'street',
  'residential',
  'living_street',
  'service',
  'pedestrian',
  'track',
  'footway',
  'cycleway',
  'path',
]);

const DEFAULT_ROAD_WIDTHS = Object.freeze({
  motorway: 24,
  trunk: 18,
  primary: 12,
  secondary: 9,
  tertiary: 7,
  unclassified: 5,
  street: 5,
  residential: 5,
  living_street: 4,
  service: 3.5,
  pedestrian: 3,
  track: 3,
  footway: 2,
  cycleway: 2,
  path: 2,
});

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clone(value) {
  return structuredClone(value);
}

function ringFromFeature(project, feature) {
  return (feature.nodes ?? [])
    .map((id) => project.nodes?.[id])
    .filter((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: Number(point.x), y: Number(point.y) }));
}

function closeRing(ring) {
  if (!ring.length) return [];
  const first = ring[0];
  const last = ring.at(-1);
  return last.x === first.x && last.y === first.y ? ring : [...ring, { ...first }];
}

function signedArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) sum += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y;
  return sum / 2;
}

function bbox(ring) {
  return ring.reduce(
    (box, point) => ({
      minX: Math.min(box.minX, point.x),
      minY: Math.min(box.minY, point.y),
      maxX: Math.max(box.maxX, point.x),
      maxY: Math.max(box.maxY, point.y),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
}

// A block's bounding box is a weak shape cue: a rectangle and a parcel with a
// deep notch can have the same box.  Keep a small, perimeter-uniform signature
// for each source face so candidate ranking can compare the actual outline.
// The signature is deliberately compact because packs contain thousands of
// templates and this runs on every generation.
function sampleRingByPerimeter(ring, sampleCount = 16) {
  const closed = closeRing(ring);
  const segments = [];
  let perimeter = 0;
  for (let index = 0; index < closed.length - 1; index += 1) {
    const length = distance(closed[index], closed[index + 1]);
    if (length <= 1e-8) continue;
    segments.push({ start: closed[index], end: closed[index + 1], length, startDistance: perimeter });
    perimeter += length;
  }
  if (perimeter <= 1e-8) return [];
  const samples = [];
  for (let index = 0; index < sampleCount; index += 1) {
    const wanted = (perimeter * index) / sampleCount;
    const segment = segments.find((item) => wanted <= item.startDistance + item.length + 1e-8) ?? segments.at(-1);
    const t = Math.max(0, Math.min(1, (wanted - segment.startDistance) / segment.length));
    samples.push({
      x: segment.start.x + (segment.end.x - segment.start.x) * t,
      y: segment.start.y + (segment.end.y - segment.start.y) * t,
    });
  }
  return samples;
}

function boundaryShapePenalty(
  sourceSamples,
  sourceCenter,
  targetSamples,
  targetCenter,
  scale,
  angle,
  translation = { x: 0, y: 0 },
  sourceRing = null,
  targetRing = null,
  includeCoverage = true,
) {
  if (!sourceSamples.length || !targetSamples.length) return 1;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const transformed = sourceSamples.map((point) => {
    const dx = point.x - sourceCenter.x;
    const dy = point.y - sourceCenter.y;
    return {
      x: targetCenter.x + scale * (dx * cosine - dy * sine) + translation.x,
      y: targetCenter.y + scale * (dx * sine + dy * cosine) + translation.y,
    };
  });
  const transformedRing = sourceRing?.length
    ? sourceRing.map((point) => {
        const dx = point.x - sourceCenter.x;
        const dy = point.y - sourceCenter.y;
        return {
          x: targetCenter.x + scale * (dx * cosine - dy * sine) + translation.x,
          y: targetCenter.y + scale * (dx * sine + dy * cosine) + translation.y,
        };
      })
    : null;
  const targetBounds = bbox(targetSamples);
  const targetSpan = Math.max(
    1,
    Math.hypot(targetBounds.maxX - targetBounds.minX, targetBounds.maxY - targetBounds.minY),
  );
  // Use mutual nearest-boundary distances instead of only comparing
  // corresponding perimeter fractions. A correspondence can hide a deep
  // notch by pairing it with a different edge of a rectangular source. The
  // nearest-distance distribution exposes that missing edge while remaining
  // insensitive to the arbitrary starting vertex of either ring; the two
  // directions are weighted differently below because outward overhang is
  // recoverable by clipping while an inward gap is not.
  const targetBoundary = targetRing?.length ? closeRing(targetRing) : closeRing(targetSamples);
  const transformedBoundary = transformedRing?.length ? closeRing(transformedRing) : closeRing(transformed);
  const boundaryDistance = (point, ring) => {
    let best = Infinity;
    for (let index = 0; index < ring.length - 1; index += 1) {
      best = Math.min(best, distanceToSegment(point, ring[index], ring[index + 1]));
    }
    return best;
  };
  // The two directions have different consequences for source buildings.
  // A source face that is a little larger than the target can be clipped at
  // the target boundary while retaining its real buildings. A source face
  // that is smaller or indented leaves an empty strip that no later step can
  // recover without inventing buildings. Score the latter direction much
  // more strongly instead of treating the two errors as symmetric.
  const directionalTailPenalty = (points, oppositeRing) => {
    const distances = points.map((point) => boundaryDistance(point, oppositeRing)).sort((a, b) => a - b);
    if (!distances.length) return 1;
    const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length;
    const p75 = distances[Math.min(distances.length - 1, Math.floor(distances.length * 0.75))];
    const p90 = distances[Math.min(distances.length - 1, Math.floor(distances.length * 0.9))];
    const max = distances.at(-1) ?? 0;
    return (mean * 0.12 + p75 * 0.2 + p90 * 0.28 + max * 0.4) / targetSpan;
  };
  // target -> source is the unrecoverable inward gap; source -> target is a
  // tolerable outward overhang because buildings are checked against target.
  const nativeScore = nativeTemplateBoundaryScore(transformed, targetSamples, transformedBoundary, targetBoundary, targetSpan);
  const inwardGapPenalty = nativeScore === null ? directionalTailPenalty(targetSamples, transformedBoundary) : 0;
  const outwardOverhangPenalty = nativeScore === null ? directionalTailPenalty(transformed, targetBoundary) : 0;
  let orderedBoundaryPenalty = Infinity;
  if (nativeScore === null && sourceSamples.length === targetSamples.length && sourceSamples.length >= 4) {
    for (let shift = 0; shift < targetSamples.length; shift += 1) {
      for (const direction of [1, -1]) {
        let total = 0;
        for (let index = 0; index < transformed.length; index += 1) {
          const targetIndex = (shift + direction * index + targetSamples.length * 2) % targetSamples.length;
          total += distance(transformed[index], targetSamples[targetIndex]);
        }
        orderedBoundaryPenalty = Math.min(orderedBoundaryPenalty, total / transformed.length);
      }
    }
  }
  const pointCoveragePenalty =
    includeCoverage && transformedRing && targetRing
      ? (1 - transformed.filter((point) => pointInRing(point, targetRing)).length / Math.max(1, transformed.length)) *
          0.035 +
        (1 -
          targetSamples.filter((point) => pointInRing(point, transformedRing)).length /
            Math.max(1, targetSamples.length)) *
          0.16
      : 0;
  // Keep the upper tail strong on the inward-gap direction. Outward source
  // overhangs remain visible in the diagnostic overlay, but are not allowed
  // to beat a source that fills the target without a gap.
  const nearestPenalty = inwardGapPenalty * 0.8 + outwardOverhangPenalty * 0.2;
  const orderedPenalty = Number.isFinite(orderedBoundaryPenalty) ? orderedBoundaryPenalty / targetSpan : nearestPenalty;
  return Math.min(2, (nativeScore ?? (nearestPenalty * 0.82 + orderedPenalty * 0.18)) + pointCoveragePenalty);
}

// A block face is usually aligned with one of its longer road edges.  Using
// that edge as the local x axis lets a rigid source block keep its original
// arrangement while registering the block to the target road network.  The
// angle is an axis angle (modulo 180 degrees), so reversing a ring edge does
// not change the result.  Short chamfers and cul-de-sac stubs therefore do
// not pull the whole source block away from the dominant street direction.
export function dominantRingAngle(ring) {
  let bestLength = 0;
  let bestAngle = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const a = ring[index];
    const b = ring[index + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length > bestLength) {
      bestLength = length;
      bestAngle = Math.atan2(dy, dx);
    }
  }
  if (bestLength <= 1e-9 && ring.length > 1) {
    bestAngle = Math.atan2(ring[1].y - ring[0].y, ring[1].x - ring[0].x);
  }
  // Keep the returned axis in [-pi/2, pi/2), which gives stable diagnostics
  // and makes equivalent reversed edge directions compare equal.
  while (bestAngle >= Math.PI / 2) bestAngle -= Math.PI;
  while (bestAngle < -Math.PI / 2) bestAngle += Math.PI;
  return bestAngle;
}

function axisDifference(a, b) {
  let difference = Math.abs(a - b) % Math.PI;
  if (difference > Math.PI / 2) difference = Math.PI - difference;
  return difference;
}
function ringEdgeAngles(ring, limit = 5) {
  const edges = [];
  for (let index = 0; index < ring.length - 1; index += 1) {
    const a = ring[index];
    const b = ring[index + 1];
    const length = distance(a, b);
    if (length <= 2) continue;
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    while (angle >= Math.PI / 2) angle -= Math.PI;
    while (angle < -Math.PI / 2) angle += Math.PI;
    if (!edges.some((item) => axisDifference(item.angle, angle) < (4 * Math.PI) / 180)) edges.push({ angle, length });
  }
  return edges
    .sort((a, b) => b.length - a.length)
    .slice(0, limit)
    .map((item) => item.angle);
}

function addUniqueAxis(axes, angle, limit = 8) {
  let normalized = angle % Math.PI;
  if (normalized < 0) normalized += Math.PI;
  if (axes.some((item) => axisDifference(item, normalized) < (4 * Math.PI) / 180)) return;
  if (axes.length < limit) axes.push(normalized);
}

function orientedRingBounds(ring) {
  let best = null;
  for (const angle of ringEdgeAngles(ring, 6)) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of ring) {
      const x = p.x * c + p.y * s;
      const y = -p.x * s + p.y * c;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const width = maxX - minX;
    const height = maxY - minY;
    if (!best || width * height < best.area)
      best = {
        width,
        height,
        area: width * height,
        angle,
        aspect: Math.max(width, height) / Math.max(0.01, Math.min(width, height)),
      };
  }
  if (best) return best;
  const b = bbox(ring);
  const width = b.maxX - b.minX;
  const height = b.maxY - b.minY;
  return {
    width,
    height,
    area: width * height,
    angle: 0,
    aspect: Math.max(width, height) / Math.max(0.01, Math.min(width, height)),
  };
}

function lineIntersection(a, b, c, d) {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-10) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator;
  return { x: a.x + t * rx, y: a.y + t * ry };
}

/**
 * Offset a convex block ring inward. Each edge can have its own road width.
 * This is exact for the rectangle smoke test and for convex road-enclosed
 * blocks. Invalid concave/variable-width offsets use a road-surface Boolean
 * subtraction; they never silently fall back to the original un-inset face.
 */
// Convert road centre-line edges into the buildable parcel.  The road width is
// already the full carriageway width, so the geometric land-side offset is
// exactly half of that width.  An additional setback is intentionally opt-in:
// adding one here by default would apply the road setback twice when the OFMP
// target is derived from a road graph.
function roadSurfaceInset(ring, edgeWidths, extraInset) {
  const buffers = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const radius = Math.max(0, Number(edgeWidths[i] ?? 0) / 2 + extraInset);
    const length = distance(a, b);
    if (!radius || length < 1e-9) continue;
    const nx = (-(b.y - a.y) / length) * radius;
    const ny = ((b.x - a.x) / length) * radius;
    buffers.push([
      [
        [a.x + nx, a.y + ny],
        [b.x + nx, b.y + ny],
        [b.x - nx, b.y - ny],
        [a.x - nx, a.y - ny],
        [a.x + nx, a.y + ny],
      ],
    ]);
    const vertexRadius = Math.max(
      radius,
      Number(edgeWidths[(i + ring.length - 1) % ring.length] ?? 0) / 2 + extraInset,
    );
    const circle = Array.from({ length: 25 }, (_, j) => [
      a.x + vertexRadius * Math.cos((j * Math.PI) / 12),
      a.y + vertexRadius * Math.sin((j * Math.PI) / 12),
    ]);
    buffers.push([circle]);
  }
  // Work in local millimetres to keep intersecting near-collinear road
  // surfaces stable even when the OFMP coordinates are many kilometres away.
  const origin = ring[0];
  const local = (polygon) =>
    polygon.map((r) =>
      r.map(([x, y]) => [Math.round((x - origin.x) * 1000) / 1000, Math.round((y - origin.y) * 1000) / 1000]),
    );
  const subject = local([closeRing(ring).map((p) => [p.x, p.y])]);
  const clips = buffers.map(local);
  let result;
  try {
    result = clips.length ? polygonClipping.difference(subject, ...clips) : [subject];
  } catch {
    try {
      result = [subject];
      for (const clip of clips) {
        result = polygonClipping.difference(result, clip);
        if (!result.length) break;
      }
    } catch {
      return { ring: [], rings: [], mode: 'invalid-road-surface' };
    }
  }
  const rings = result
    .filter((polygon) => polygon.length === 1)
    .map((polygon) => polygon[0].map(([x, y]) => ({ x: x + origin.x, y: y + origin.y })))
    .filter((candidate) => candidate.length >= 4 && polygonArea(candidate) > 1)
    .sort((a, b) => polygonArea(b) - polygonArea(a));
  return { ring: rings[0] ?? [], rings, mode: 'road-surface-difference' };
}

export function insetRing(ringInput, edgeWidths = [], extraInset = 0) {
  const ring = closeRing(ringInput).slice(0, -1);
  if (ring.length < 3) throw new Error('Target ring needs at least three points');
  const orientation = signedArea([...ring, ring[0]]) >= 0 ? 1 : -1;
  const lines = ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-8) throw new Error('Target ring contains a zero-length edge');
    const inward = orientation > 0 ? { x: -dy / length, y: dx / length } : { x: dy / length, y: -dx / length };
    const edgeInset = Math.max(0, (number(edgeWidths[index]) ?? 0) / 2 + extraInset);
    const start = { x: a.x + inward.x * edgeInset, y: a.y + inward.y * edgeInset };
    const end = { x: b.x + inward.x * edgeInset, y: b.y + inward.y * edgeInset };
    return { start, end };
  });
  const output = lines.map((line, index) => {
    const previous = lines[(index + lines.length - 1) % lines.length];
    const hit = lineIntersection(previous.start, previous.end, line.start, line.end);
    if (hit) return hit;
    const dot =
      (previous.end.x - previous.start.x) * (line.end.x - line.start.x) +
      (previous.end.y - previous.start.y) * (line.end.y - line.start.y);
    // Intermediate OSM vertices on a straight road are normal. Their offset
    // lines are parallel and share a join; they must not cancel the entire
    // half-road-width offset through the centroid fallback.
    return dot > 0 ? { x: (previous.end.x + line.start.x) / 2, y: (previous.end.y + line.start.y) / 2 } : null;
  });
  if (
    output.some(
      (point, i) =>
        !point ||
        distance(point, ring[i]) >
          Math.max(
            1,
            Number(edgeWidths[i] ?? 0) / 2,
            Number(edgeWidths[(i + ring.length - 1) % ring.length] ?? 0) / 2,
          ) *
            5 +
            extraInset,
    ) ||
    selfIntersects(closeRing(output))
  )
    return roadSurfaceInset(ring, edgeWidths, extraInset);
  return { ring: [...output, { ...output[0] }], mode: 'edge-offset' };
}

function effectiveRoadWidth(project, feature) {
  const smart = feature.extensions?.smartRoad;
  if (smart?.enabled) {
    const forward = number(smart.forwardWidth) ?? number(feature.style?.widthM) ?? 1;
    const backward = smart.mode === 'oneway' ? 0 : (number(smart.backwardWidth) ?? forward);
    return Math.max(0.1, forward + backward);
  }
  return Math.max(
    0.1,
    number(feature.style?.widthM) ??
      number(project.styles?.[feature.category]?.widthM) ??
      number(project.defaults?.[feature.category]?.style?.widthM) ??
      DEFAULT_ROAD_WIDTHS[feature.category] ??
      1,
  );
}

function inferDeadEndRoads(roads, tolerance = 1.25) {
  // OSM imports often do not carry a dead-end tag.  For building collision
  // checks that tag is optional: an internal lane whose endpoint is not
  // connected to another road is still a real obstruction.  Infer it from
  // endpoint connectivity while retaining an explicit tag when present.
  const prepared = prepareSegments(
    roads.flatMap((road, roadIndex) => road.points.slice(1).map((b, i) => ({ a: road.points[i], b, roadIndex }))),
  );
  return roads.map((road, roadIndex) => {
    const endpoints = [road.points[0], road.points.at(-1)];
    // A closed ring has no exposed endpoint, even when it is stored as one
    // feature. It must retain the ordinary road-edge building clearance.
    if (distance(endpoints[0], endpoints[1]) <= tolerance) return { ...road, deadEnd: Boolean(road.deadEnd) };
    const openEndpoint = endpoints.some((endpoint) => {
      return !nearbySegments(prepared, {
        minX: endpoint.x - tolerance,
        minY: endpoint.y - tolerance,
        maxX: endpoint.x + tolerance,
        maxY: endpoint.y + tolerance,
      }).some(
        (segment) => segment.roadIndex !== roadIndex && distanceToSegment(endpoint, segment.a, segment.b) <= tolerance,
      );
    });
    return { ...road, deadEnd: Boolean(road.deadEnd || openEndpoint) };
  });
}

export function readRoadFeatures(project) {
  const roads = (project.features ?? [])
    .filter((feature) => feature.geometry === 'line' && ROAD_CATEGORIES.has(feature.category))
    .map((feature) => ({
      id: feature.id,
      category: feature.category,
      widthM: effectiveRoadWidth(project, feature),
      points: ringFromFeature(project, feature),
      oneway: feature.properties?.oneway ?? '',
      deadEnd: Boolean(
        feature.properties?.deadEnd ??
        feature.properties?.dead_end ??
        feature.tags?.deadEnd ??
        feature.tags?.dead_end ??
        feature.extensions?.deadEnd,
      ),
    }))
    .filter((road) => road.points.length >= 2);
  return inferDeadEndRoads(roads);
}

// Railways and shorelines participate in face topology independently of the
// selected road hierarchy. They are never offered as street frontage for a
// fringe settlement. Water interiors are excluded below as well.
function readLandBoundaries(project) {
  const lines = [],
    waters = [],
    islands = [];
  for (const feature of project.features ?? []) {
    const category = feature.category,
      points = ringFromFeature(project, feature);
    if (points.length < 2) continue;
    if (feature.geometry === 'line' && ['rail', 'railway', 'river', 'canal', 'stream'].includes(category)) {
      const widthM =
        category === 'rail' || category === 'railway'
          ? Math.max(
              1,
              number(feature.style?.widthM) ??
                number(feature.properties?.width) ??
                3.5,
            )
          : effectiveRoadWidth(project, feature);
      lines.push({ id: feature.id, category, widthM, points, barrier: true });
    }
    if (feature.geometry === 'polygon' && ['water', 'sea', 'riverbank', 'island'].includes(category)) {
      const ring = closeRing(points);
      if (ring.length < 4) continue;
      if (category === 'island') {
        islands.push(ring);
        lines.push({ id: feature.id, category, widthM: 0, points: ring, barrier: true });
        continue;
      }
      waters.push(ring);
      lines.push({ id: feature.id, category, widthM: 0, points: ring, barrier: true });
    }
  }
  return { lines, waters, islands };
}

function segmentIntersection(a, b, c, d) {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-9) return null;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) return null;
  return {
    t: Math.max(0, Math.min(1, t)),
    u: Math.max(0, Math.min(1, u)),
    point: { x: a.x + t * rx, y: a.y + t * ry },
  };
}

function snapKey(point, tolerance) {
  return `${Math.round(point.x / tolerance)},${Math.round(point.y / tolerance)}`;
}
function boxesIntersect(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

// Clip real road segments to their exact interior intervals in this face.
// Passing the complete saved polyline to collision checks is incorrect for a
// road that runs across the project: its distant segments can be mistaken for
// an internal lane and can also create huge dead-end/cul-de-sac penalties.
// Segment objects remain independent so concatenating non-contiguous pieces
// never invents a connector that does not exist in the OFMP source.
const INNER_TARGET_INDEX = new WeakMap(),
  INNER_ROAD_BOUNDS = new WeakMap();
export function roadSegmentsInsideRing(road, ring) {
  let prepared = INNER_TARGET_INDEX.get(ring);
  if (!prepared) {
    prepared = prepareRing(closeRing(ring));
    INNER_TARGET_INDEX.set(ring, prepared);
  }
  let roadBox = INNER_ROAD_BOUNDS.get(road);
  if (!roadBox) {
    roadBox = bbox(road.points);
    INNER_ROAD_BOUNDS.set(road, roadBox);
  }
  if (!boxesIntersect(roadBox, prepared.box)) return [];
  const segments = [];
  for (let index = 0; index < road.points.length - 1; index += 1) {
    const a = road.points[index];
    const b = road.points[index + 1];
    const segmentLength = distance(a, b);
    if (segmentLength < 0.01) continue;
    const cuts = [0, 1];
    const edges = nearbySegments(prepared, {
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    });
    for (const edge of edges) {
      const hit = segmentIntersection(a, b, edge.a, edge.b);
      if (hit) cuts.push(hit.t);
    }
    cuts.sort((x, y) => x - y);
    const point = (t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (let part = 1; part < cuts.length; part++) {
      const low = cuts[part - 1],
        high = cuts[part],
        midpoint = point((low + high) / 2);
      if ((high - low) * segmentLength < 0.5 || !pointInPreparedRing(midpoint, prepared)) continue;
      // Centerline portions coincident with the inset edge do not enter land.
      if (
        nearbySegments(prepared, {
          minX: midpoint.x - 0.01,
          minY: midpoint.y - 0.01,
          maxX: midpoint.x + 0.01,
          maxY: midpoint.y + 0.01,
        }).some((edge) => distanceToSegment(midpoint, edge.a, edge.b) < 0.01)
      )
        continue;
      segments.push({ ...road, id: `${road.id ?? 'road'}#${index}.${part}`, points: [point(low), point(high)] });
    }
  }
  return segments;
}

/**
 * Polygonize a bounded portion of the saved road graph. The road centerline
 * graph is used only to find faces; each face edge keeps the width of its
 * source road so the caller can offset it into a real buildable polygon.
 */
export function extractRoadFaces(
  project,
  {
    crop = null,
    snapTolerance = 0.5,
    minArea = 400,
    maxArea = 50_000,
    minWidth = 8,
    maxWidth = 500,
    boundaryRoadPolicy = 'all',
    preserveInteriorRoads = true,
    deferSetback = false,
    includeTopology = false,
    connectPhysicalEnds = false,
    onStage = () => {},
  } = {},
) {
  const landBoundaries = readLandBoundaries(project);
  const contextRoads = readRoadFeatures(project).filter((road) => {
    if (!crop) return true;
    const box = road.points.reduce(
      (out, point) => ({
        minX: Math.min(out.minX, point.x),
        minY: Math.min(out.minY, point.y),
        maxX: Math.max(out.maxX, point.x),
        maxY: Math.max(out.maxY, point.y),
      }),
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
    );
    return box.maxX >= crop.minX && box.minX <= crop.maxX && box.maxY >= crop.minY && box.minY <= crop.maxY;
  });
  const majorRoads = new Set([
    'motorway',
    'motorway_link',
    'trunk',
    'trunk_link',
    'primary',
    'primary_link',
    'secondary',
    'secondary_link',
    'tertiary',
    'tertiary_link',
  ]);
  const roads = [
    ...(boundaryRoadPolicy === 'tertiary-and-above-only'
      ? contextRoads.filter((road) => majorRoads.has(road.category))
      : contextRoads),
    ...landBoundaries.lines,
  ];
  onStage('road-input');
  const segments = [];
  for (const road of roads)
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      if (distance(a, b) < 0.25) continue;
      const box = {
        minX: Math.min(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x),
        maxY: Math.max(a.y, b.y),
      };
      if (crop && (box.maxX < crop.minX || box.minX > crop.maxX || box.maxY < crop.minY || box.minY > crop.maxY))
        continue;
      segments.push({ a, b, widthM: road.widthM, roadId: road.id });
    }
  if(connectPhysicalEnds&&segments.length) {
    const prepared = prepareSegments(segments);
    // A full-map topology can contain more segments than the worker's call argument limit.
    let radius = -Infinity;
    for (const segment of segments) radius = Math.max(radius, segment.widthM / 2);
    const project=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return {x:a.x+dx*t,y:a.y+dy*t};};
    for(const road of roads) {
      if(!(road.widthM>.1)||distance(road.points[0],road.points.at(-1))<snapTolerance)continue;
      for(const endpoint of [road.points[0],road.points.at(-1)]) {
        let best=null;
        for(const other of nearbySegments(prepared,{minX:endpoint.x-radius,minY:endpoint.y-radius,maxX:endpoint.x+radius,maxY:endpoint.y+radius})) {
          if(other.roadId===road.id||!(other.widthM>.1))continue;
          const q=project(endpoint,other.a,other.b),d=distance(endpoint,q);
          if(d<=other.widthM/2+1e-7&&(!best||d<best.d))best={q,d};
        }
        if(best&&best.d>1e-6)segments.push({a:endpoint,b:best.q,widthM:road.widthM,roadId:road.id,connector:true});
      }
    }
  }
  const split = segments.map(() => [0, 1]);
  const segmentIndex = prepareSegments(segments);
  for (let i = 0; i < segments.length; i += 1)
    for (const candidate of nearbySegments(segmentIndex, {
      minX: Math.min(segments[i].a.x, segments[i].b.x) - 0.02,
      minY: Math.min(segments[i].a.y, segments[i].b.y) - 0.02,
      maxX: Math.max(segments[i].a.x, segments[i].b.x) + 0.02,
      maxY: Math.max(segments[i].a.y, segments[i].b.y) + 0.02,
    }).sort((a, b) => a.index - b.index)) {
      const j = candidate.index;
      if (j <= i) continue;
      const left = segments[i];
      const right = segments[j];
      if (left.roadId === right.roadId && Math.abs(i - j) <= 1) continue;
      const leftBox = {
        minX: Math.min(left.a.x, left.b.x) - 0.01,
        minY: Math.min(left.a.y, left.b.y) - 0.01,
        maxX: Math.max(left.a.x, left.b.x) + 0.01,
        maxY: Math.max(left.a.y, left.b.y) + 0.01,
      };
      const rightBox = {
        minX: Math.min(right.a.x, right.b.x) - 0.01,
        minY: Math.min(right.a.y, right.b.y) - 0.01,
        maxX: Math.max(right.a.x, right.b.x) + 0.01,
        maxY: Math.max(right.a.y, right.b.y) + 0.01,
      };
      if (
        leftBox.maxX < rightBox.minX ||
        rightBox.maxX < leftBox.minX ||
        leftBox.maxY < rightBox.minY ||
        rightBox.maxY < leftBox.minY
      )
        continue;
      const hit = segmentIntersection(left.a, left.b, right.a, right.b);
      if (!hit) continue;
      if (hit.t > 1e-6 && hit.t < 1 - 1e-6) split[i].push(hit.t);
      if (hit.u > 1e-6 && hit.u < 1 - 1e-6) split[j].push(hit.u);
    }
  const vertices = new Map();
  onStage('intersections');
  const vertex = (point) => {
    const key = snapKey(point, snapTolerance);
    if (!vertices.has(key)) vertices.set(key, { ...point, key });
    return vertices.get(key);
  };
  const edges = new Map();
  const addEdge = (a, b, widthM, roadId) => {
    if (a.key === b.key) return;
    const key = a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`;
    if (!edges.has(key) || widthM < edges.get(key).widthM) edges.set(key, { a, b, widthM, ...(includeTopology?{roadId}:{}) });
  };
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const values = [...new Set(split[index].sort((a, b) => a - b))];
    for (let part = 0; part < values.length - 1; part += 1) {
      const t0 = values[part];
      const t1 = values[part + 1];
      const a = vertex({
        x: segment.a.x + (segment.b.x - segment.a.x) * t0,
        y: segment.a.y + (segment.b.y - segment.a.y) * t0,
      });
      const b = vertex({
        x: segment.a.x + (segment.b.x - segment.a.x) * t1,
        y: segment.a.y + (segment.b.y - segment.a.y) * t1,
      });
      addEdge(a, b, segment.widthM, segment.roadId);
    }
  }
  const completeEdges=includeTopology?new Map(edges):null;
  // A dangling street is an interior lane, not a second outer boundary.
  // Remove leaf chains from the polygonization graph, while retaining the
  // original roads below as lane-layout constraints. Otherwise face tracing
  // walks down the cul-de-sac and back, and offsetting that retraced path
  // turns an ordinary block into a false deep notch.
  const adjacency = new Map();
  for (const [key, edge] of edges)
    for (const v of [edge.a, edge.b]) {
      if (!adjacency.has(v.key)) adjacency.set(v.key, new Set());
      adjacency.get(v.key).add(key);
    }
  const leaves = [...adjacency].filter(([, keys]) => keys.size <= 1).map(([key]) => key);
  for (let cursor = 0; cursor < leaves.length; cursor += 1) {
    const key = leaves[cursor];
    for (const edgeKey of adjacency.get(key) ?? []) {
      const edge = edges.get(edgeKey);
      if (!edge) continue;
      edges.delete(edgeKey);
      for (const v of [edge.a, edge.b]) {
        const incident = adjacency.get(v.key);
        incident.delete(edgeKey);
        if (incident.size === 1) leaves.push(v.key);
      }
    }
  }
  // A turning bulb can contain a small loop. Leaf pruning alone leaves its
  // access stem because both ends now belong to cycles. Remove graph bridges
  // as well; they are still interior roads, never outer parcel edges.
  const discovery = new Map();
  const low = new Map();
  const bridges = new Set();
  let tick = 0;
  for (const [vertexKey, incident] of adjacency) {
    if (discovery.has(vertexKey) || ![...incident].some((key) => edges.has(key))) continue;
    discovery.set(vertexKey, ++tick);
    low.set(vertexKey, tick);
    const stack = [{ key: vertexKey, parent: null, parentEdge: null, keys: [...incident], cursor: 0 }];
    while (stack.length) {
      const frame = stack.at(-1);
      if (frame.cursor < frame.keys.length) {
        const key = frame.keys[frame.cursor++];
        const edge = edges.get(key);
        if (!edge || key === frame.parentEdge) continue;
        const neighbor = edge.a.key === frame.key ? edge.b.key : edge.a.key;
        if (!discovery.has(neighbor)) {
          discovery.set(neighbor, ++tick);
          low.set(neighbor, tick);
          stack.push({
            key: neighbor,
            parent: frame.key,
            parentEdge: key,
            keys: [...adjacency.get(neighbor)],
            cursor: 0,
          });
        } else low.set(frame.key, Math.min(low.get(frame.key), discovery.get(neighbor)));
      } else {
        stack.pop();
        if (frame.parent != null) {
          if (low.get(frame.key) > discovery.get(frame.parent)) bridges.add(frame.parentEdge);
          low.set(frame.parent, Math.min(low.get(frame.parent), low.get(frame.key)));
        }
      }
    }
  }
  for (const key of bridges) edges.delete(key);
  const directed = [];
  onStage('pruned-graph');
  const outgoing = new Map();
  for (const edge of edges.values()) {
    const forward = { from: edge.a, to: edge.b, widthM: edge.widthM };
    const backward = { from: edge.b, to: edge.a, widthM: edge.widthM };
    directed.push(forward, backward);
    if (!outgoing.has(edge.a.key)) outgoing.set(edge.a.key, []);
    if (!outgoing.has(edge.b.key)) outgoing.set(edge.b.key, []);
    outgoing.get(edge.a.key).push(forward);
    outgoing.get(edge.b.key).push(backward);
  }
  for (const list of outgoing.values())
    list.sort(
      (a, b) => Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x) - Math.atan2(b.to.y - b.from.y, b.to.x - b.from.x),
    );
  const visited = new Set();
  const faces = [];
  const rawFaces = [];
  for (const start of directed) {
    const startKey = `${start.from.key}>${start.to.key}`;
    if (visited.has(startKey)) continue;
    const ring = [];
    const widths = [];
    const edgeKeys = [];
    let current = start;
    let guard = 0;
    while (guard++ < directed.length + 5) {
      const key = `${current.from.key}>${current.to.key}`;
      if (visited.has(key)) break;
      visited.add(key);
      ring.push({ x: current.from.x, y: current.from.y });
      widths.push(current.widthM);
      edgeKeys.push(
        current.from.key < current.to.key
          ? `${current.from.key}|${current.to.key}`
          : `${current.to.key}|${current.from.key}`,
      );
      const list = outgoing.get(current.to.key) ?? [];
      const reverseIndex = list.findIndex((item) => item.to.key === current.from.key);
      if (reverseIndex < 0) break;
      // Taking the clockwise neighbor of the reverse edge traces one side of
      // the planar graph. The opposite orientation is discovered separately.
      current = list[(reverseIndex - 1 + list.length) % list.length];
      if (current.from.key === start.from.key && current.to.key === start.to.key) break;
    }
    if (ring.length < 3 || !current || current.from.key !== start.from.key || current.to.key !== start.to.key) continue;
    ring.push({ ...ring[0] });
    const area = signedArea(ring);
    if (area <= 1) continue;
    rawFaces.push({ ring, widths, edgeKeys, area });
  }
  // Every real bounded road cycle is a block, irrespective of its area or
  // how much boundary it shares with a neighbour. Dead-end chains and graph
  // bridges have already been removed above; area-based face merging erased
  // genuine small blocks connected at two distinct junctions.
  for (const rawFace of rawFaces) {
    if (rawFace.area <= minArea || rawFace.area > maxArea) continue;
    const { ring, widths, area } = rawFace;
    // The face is made from road centre-lines.  Offset only by each road's
    // half-width; an extra inner setback would be a second, artificial
    // retreat and would lower the observed building density.
    const inset = deferSetback ? { ring, mode: 'deferred-road-setback' } : insetRing(ring, widths, 0);
    for (const candidateRing of inset.rings ?? [inset.ring]) {
      let dry = [candidateRing];
      for (const water of deferSetback ? [] : landBoundaries.waters) {
        if (!boxesIntersect(bbox(candidateRing), bbox(water))) continue;
        const origin = candidateRing[0],
          local = (r) => [
            r.map((p) => [Math.round((p.x - origin.x) * 1000) / 1000, Math.round((p.y - origin.y) * 1000) / 1000]),
          ];
        let wet = [local(water)];
        const islands = landBoundaries.islands.filter((island) => boxesIntersect(bbox(candidateRing), bbox(island)));
        if (islands.length) wet = polygonClipping.difference(wet, ...islands.map(local));
        if (!polygonClipping.intersection(dry.map(local), wet).length) continue;
        const clipped = polygonClipping.difference(dry.map(local), wet);
        // Ring-only callers cannot represent an enclosed water hole. Do not
        // silently fill it. Connected shoreline cuts return ordinary faces.
        dry = clipped
          .filter((p) => p.length === 1)
          .map((p) => p[0].map(([x, y]) => ({ x: x + origin.x, y: y + origin.y })));
      }
      for (const buildableRing of dry) {
        if (selfIntersects(buildableRing)) continue;
        const insetArea = polygonArea(buildableRing);
        if (insetArea < minArea * 0.35) continue;
        const box = bbox(buildableRing);
        const width = box.maxX - box.minX;
        const height = box.maxY - box.minY;
        if (Math.min(width, height) < minWidth || Math.max(width, height) > maxWidth) continue;
        faces.push({
          ring,
          widths,
          buildableRing,
          insetMode: inset.mode,
          centerlineAreaM2: area,
          areaM2: insetArea,
          aspect: Math.max(width, height) / Math.max(0.01, Math.min(width, height)),
        });
      }
    }
  }
  const unique = [];
  onStage('validated-faces');
  for (const face of faces.sort((a, b) => a.areaM2 - b.areaM2)) {
    const duplicate = unique.some(
      (other) =>
        Math.abs(other.areaM2 - face.areaM2) < 0.01 &&
        distance(polygonCentroid(other.buildableRing), polygonCentroid(face.buildableRing)) < 0.5,
    );
    if (!duplicate) unique.push(face);
  }
  // Preserve internal lanes for the selected face.  The outer centerlines are
  // outside the inset buildable ring, while a cul-de-sac or through-lane that
  // enters the ring is retained as a collision and matching constraint. This
  // is deliberately attached to each face so callers cannot accidentally
  // pass an empty road list for a real saved-road target.
  const facesWithInnerRoads = unique.map((face) => ({
    ...face,
    innerRoads: [
      ...(preserveInteriorRoads
        ? contextRoads.flatMap((road) => roadSegmentsInsideRing(road, face.buildableRing))
        : []),
      ...(preserveInteriorRoads?landBoundaries.lines
        .filter((line) => !['water', 'sea', 'riverbank'].includes(line.category))
        .flatMap((line) => roadSegmentsInsideRing(line, face.buildableRing)):[]),
    ],
  }));
  return { roads: contextRoads, faces: facesWithInnerRoads,...(includeTopology?{interiorSegments:[...completeEdges].filter(([key])=>!edges.has(key)).map(([,edge])=>edge)}:{}) };
}

/**
 * Build a small, irregular city-edge settlement patch beside an existing road.
 * The frontage follows the mapped road; the landward edge varies gently in
 * depth and angle to represent the incomplete, uneven urban fringe. Unlike
 * extractRoadFaces this deliberately does not require a closed road cycle.
 */
export function extractEdgeTarget(
  project,
  {
    point,
    depth = 90,
    length = 120,
    side = 'auto',
    maxRoadDistance = 160,
    allowMotorway = false,
    allowDistantPoint = false,
    innerSetback = 0,
    random = Math.random,
  } = {},
) {
  if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) {
    throw new Error('An edge target requires a finite --edge-point=x,y');
  }
  if (!Number.isFinite(depth) || depth < 20 || depth > 500)
    throw new Error('--edge-depth must be between 20 and 500 metres');
  if (!Number.isFinite(length) || length < 20 || length > 600)
    throw new Error('--edge-length must be between 20 and 600 metres');
  if (!Number.isFinite(innerSetback) || innerSetback < 0 || innerSetback > 20)
    throw new Error('--edge-inset must be between 0 and 20 metres');
  if (!['auto', 'left', 'right'].includes(side)) throw new Error('--edge-side must be auto, left or right');

  const click = { x: Number(point.x), y: Number(point.y) };
  const allRoads = readRoadFeatures(project);
  // Footpaths and cycleways can be near a hillside block but are poor cues
  // for the frontage that should anchor a city-edge residential patch.
  const frontageRoads = allRoads.filter(
    (road) => !['footway', 'cycleway', 'path'].includes(road.category) &&
      (allowMotorway || !['motorway', 'motorway_link'].includes(road.category)),
  );
  let nearest = null;
  for (const road of frontageRoads)
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segmentLength = Math.hypot(dx, dy);
      if (segmentLength < 8) continue;
      const t = Math.max(
        0,
        Math.min(1, ((click.x - a.x) * dx + (click.y - a.y) * dy) / (segmentLength * segmentLength)),
      );
      const projection = { x: a.x + dx * t, y: a.y + dy * t };
      const gap = distance(click, projection);
      if (!nearest || gap < nearest.gap) nearest = { road, index, a, b, dx, dy, segmentLength, t, projection, gap };
    }
  if (!nearest || nearest.gap > maxRoadDistance) {
    throw new Error(`No road found within ${Math.round(maxRoadDistance)} metres of the selected edge point`);
  }

  const tangent = { x: nearest.dx / nearest.segmentLength, y: nearest.dy / nearest.segmentLength };
  let sign = side === 'left' ? 1 : side === 'right' ? -1 : 0;
  if (!sign) {
    const cross = tangent.x * (click.y - nearest.projection.y) - tangent.y * (click.x - nearest.projection.x);
    if (Math.abs(cross) > Math.max(1, nearest.road.widthM * 0.25)) sign = Math.sign(cross);
    else {
      const allPoints = frontageRoads.flatMap((road) => road.points);
      const center = allPoints.length
        ? {
            x: allPoints.reduce((sum, p) => sum + p.x, 0) / allPoints.length,
            y: allPoints.reduce((sum, p) => sum + p.y, 0) / allPoints.length,
          }
        : click;
      sign =
        Math.sign(tangent.x * (center.y - nearest.projection.y) - tangent.y * (center.x - nearest.projection.x)) || 1;
    }
  }
  // Walk along the complete mapped way, not just its nearest line segment, so
  // an ordinary OSM vertex does not truncate the patch or leave a straight
  // artificial frontage across a bend.
  const cumulative = [0];
  for (let index = 0; index < nearest.road.points.length - 1; index += 1) {
    cumulative.push(cumulative.at(-1) + distance(nearest.road.points[index], nearest.road.points[index + 1]));
  }
  const totalRoadLength = cumulative.at(-1);
  const projectedAlong = cumulative[nearest.index] + nearest.t * nearest.segmentLength;
  const randomUnit = () => {
    const value = Number(random());
    return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : Math.random();
  };
  const maximumHalfLength = Math.min(length / 2, totalRoadLength / 2);
  let halfLength = maximumHalfLength * (0.72 + randomUnit() * 0.28);
  if (halfLength < 12)
    throw new Error(
      'The mapped road has too little length around this point; choose a point beside a longer road segment',
    );

  const sampleAlongRoad = (wanted) => {
    let index = 0;
    while (index < cumulative.length - 2 && cumulative[index + 1] < wanted) index += 1;
    const a = nearest.road.points[index];
    const b = nearest.road.points[index + 1];
    const segmentLength = Math.max(1e-8, cumulative[index + 1] - cumulative[index]);
    const t = Math.max(0, Math.min(1, (wanted - cumulative[index]) / segmentLength));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthAt = Math.hypot(dx, dy);
    return {
      point: { x: a.x + dx * t, y: a.y + dy * t },
      tangent: { x: dx / lengthAt, y: dy / lengthAt },
    };
  };
  const stationAtDistance = (wanted) => {
    const exactIndex = cumulative.findIndex((value) => Math.abs(value - wanted) < 1e-6);
    if (exactIndex > 0 && exactIndex < nearest.road.points.length - 1) {
      const previous = nearest.road.points[exactIndex - 1];
      const current = nearest.road.points[exactIndex];
      const next = nearest.road.points[exactIndex + 1];
      const incomingLength = Math.max(1e-8, distance(previous, current));
      const outgoingLength = Math.max(1e-8, distance(current, next));
      const incoming = { x: (current.x - previous.x) / incomingLength, y: (current.y - previous.y) / incomingLength };
      const outgoing = { x: (next.x - current.x) / outgoingLength, y: (next.y - current.y) / outgoingLength };
      const x = incoming.x + outgoing.x;
      const y = incoming.y + outgoing.y;
      const magnitude = Math.hypot(x, y);
      return {
        point: current,
        tangent: magnitude > 1e-6 ? { x: x / magnitude, y: y / magnitude } : outgoing,
      };
    }
    const station = sampleAlongRoad(wanted);
    return station;
  };
  const frontageStations = (candidateHalfLength) => {
    const center = Math.max(candidateHalfLength, Math.min(totalRoadLength - candidateHalfLength, projectedAlong));
    const low = center - candidateHalfLength;
    const high = center + candidateHalfLength;
    const stations = [{ distance: low, ...stationAtDistance(low) }];
    for (let index = 1; index < nearest.road.points.length - 1; index += 1) {
      if (cumulative[index] <= low + 1e-6 || cumulative[index] >= high - 1e-6) continue;
      stations.push({ distance: cumulative[index], ...stationAtDistance(cumulative[index]) });
    }
    for (let i = 1; i < 8; i += 1) {
      const along = low + ((high - low) * i) / 8;
      if (!stations.some((station) => Math.abs(station.distance - along) < 0.2))
        stations.push({ distance: along, ...stationAtDistance(along) });
    }
    stations.push({ distance: high, ...stationAtDistance(high) });
    return stations.sort((a, b) => a.distance - b.distance);
  };
  const frontageDeviation = (stations) => {
    const start = stations[0].point;
    const end = stations.at(-1).point;
    return Math.max(0, ...stations.slice(1, -1).map(({ point: sample }) => distanceToSegment(sample, start, end)));
  };
  let frontage = frontageStations(halfLength);
  let maximumChordDeviation = frontageDeviation(frontage);

  // A fringe edge is rarely a perfect rectangle: subdivisions can stop at a
  // slope, field, stream, or an incomplete extension of the road. Use a small
  // set of broad, smoothed depth changes (rather than noisy vertex jitter) and
  // a restrained lateral drift. The random shape remains subordinate to the
  // real road frontage and is reproducible with the supplied seed.
  const shapeKinds = ['road-ribbon', 'staggered-depth', 'clustered-back'];
  const shapeKind = shapeKinds[Math.floor(randomUnit() * shapeKinds.length)];
  const averageDepth = depth * (0.82 + randomUnit() * 0.18);
  const clickOffset = Math.abs(
    tangent.x * (click.y - nearest.projection.y) - tangent.y * (click.x - nearest.projection.x),
  );
  if (!allowDistantPoint && clickOffset > depth * 1.18)
    throw new Error(
      'The selected point is farther inland than the requested edge patch depth; increase --edge-depth or choose a point nearer the road',
    );
  // The back edge is a low-frequency envelope for a real source fragment.
  // Tapered ends and one or two deeper groups replace the old trapezoid.
  // Buildings themselves remain rigid source footprints, not envelope noise.
  const knots =
    shapeKind === 'road-ribbon'
      ? [
          0.4 + randomUnit() * 0.18,
          0.72 + randomUnit() * 0.14,
          0.75 + randomUnit() * 0.16,
          0.65 + randomUnit() * 0.2,
          0.36 + randomUnit() * 0.2,
        ]
      : shapeKind === 'staggered-depth'
        ? [
            0.3 + randomUnit() * 0.2,
            0.86 + randomUnit() * 0.14,
            0.53 + randomUnit() * 0.18,
            0.78 + randomUnit() * 0.2,
            0.34 + randomUnit() * 0.2,
          ]
        : [
            0.26 + randomUnit() * 0.18,
            0.66 + randomUnit() * 0.22,
            0.88 + randomUnit() * 0.12,
            0.58 + randomUnit() * 0.24,
            0.25 + randomUnit() * 0.22,
          ];
  const depthAt = (fraction) => {
    const t = Math.max(0, Math.min(1, fraction)) * (knots.length - 1);
    const i = Math.min(knots.length - 2, Math.floor(t));
    const blend = (1 - Math.cos((t - i) * Math.PI)) / 2;
    return knots[i] * (1 - blend) + knots[i + 1] * blend;
  };
  const initialLow = frontage[0].distance;
  const initialHigh = frontage.at(-1).distance;
  const clickFraction = (projectedAlong - initialLow) / Math.max(1, initialHigh - initialLow);
  let depthScale = allowDistantPoint
    ? 1
    : Math.max(1, (clickOffset + 6) / (averageDepth * depthAt(clickFraction)));
  if (depthScale > 1.35)
    throw new Error('The selected point is too far inland for this edge patch depth; increase --edge-depth');
  const curbOffset = Math.max(0, nearest.road.widthM / 2) + innerSetback;
  const offsetPoint = (station, normal, offset, along) => ({
    x: station.point.x + normal.x * offset + station.tangent.x * along,
    y: station.point.y + normal.y * offset + station.tangent.y * along,
  });
  const makeRing = (stations) => {
    const front = stations.map((station) =>
      offsetPoint(station, { x: -station.tangent.y * sign, y: station.tangent.x * sign }, curbOffset, 0),
    );
    const low = stations[0].distance;
    const span = stations.at(-1).distance - low;
    const back = stations.map((station) =>
      offsetPoint(
        station,
        { x: -station.tangent.y * sign, y: station.tangent.x * sign },
        curbOffset + averageDepth * depthScale * depthAt((station.distance - low) / span),
        0,
      ),
    );
    const ring = [...front, ...back.reverse()];
    ring.push({ ...ring[0] });
    return ring;
  };
  const followRoad = true;
  let ring = makeRing(frontage);
  // For a tight bend, a road-following frontage usually preserves more of the
  // usable patch than forcing a straight chord. If the far edge still folds,
  // shorten it gradually while keeping the actual road line as the frontage.
  for (let attempt = 0; selfIntersects(ring) && attempt < 10 && halfLength > 12; attempt += 1) {
    halfLength = Math.max(12, halfLength * 0.8);
    frontage = frontageStations(halfLength);
    maximumChordDeviation = frontageDeviation(frontage);
    depthScale *= 0.96;
    ring = makeRing(frontage);
  }
  if (selfIntersects(ring))
    throw new Error(
      'The nearby road shape cannot form a safe city-edge patch at this depth; choose another point or reduce --edge-depth',
    );
  const areaM2 = polygonArea(ring);
  if (areaM2 < 400)
    throw new Error(
      'The nearby road segment is too short to form a useful edge target; choose a longer frontage segment',
    );
  const innerRoads = allRoads.flatMap((road) => roadSegmentsInsideRing(road, ring));
  return {
    ring,
    roads: innerRoads,
    areaM2,
    frontageLengthM: halfLength * 2,
    depthM: (averageDepth * depthScale * knots.reduce((sum, value) => sum + value, 0)) / knots.length,
    maxDepthM: depth,
    roadBendDeviationM: maximumChordDeviation,
    frontageMode: followRoad ? 'road-following' : 'straight',
    shapeKind,
    frontage: frontage.map((station) => ({
      point: { ...station.point },
      tangent: { ...station.tangent },
      distance: station.distance,
    })),
    normalSign: sign,
    depthProfile: knots.map((factor, index) => ({
      fraction: index / (knots.length - 1),
      depth: averageDepth * depthScale * factor,
    })),
    side: sign > 0 ? 'left' : 'right',
    click,
    road: {
      id: nearest.road.id,
      category: nearest.road.category,
      widthM: nearest.road.widthM,
      distanceM: nearest.gap,
      segmentIndex: nearest.index,
    },
    insetMode: 'edge-frontage',
  };
}

function transformPoint(point, sourceCenter, targetCenter, scale, angle) {
  const dx = point.x - sourceCenter.x;
  const dy = point.y - sourceCenter.y;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return {
    x: targetCenter.x + scale * (dx * cosine - dy * sine),
    y: targetCenter.y + scale * (dx * sine + dy * cosine),
  };
}

function ringTransform(ring, sourceCenter, targetCenter, scale, angle) {
  const cosine = Math.cos(angle),
    sine = Math.sin(angle);
  return ring.map((point) => {
    const dx = point.x - sourceCenter.x,
      dy = point.y - sourceCenter.y;
    return {
      x: targetCenter.x + scale * (dx * cosine - dy * sine),
      y: targetCenter.y + scale * (dx * sine + dy * cosine),
    };
  });
}

function scaleRingAroundCentroid(ring, factor) {
  const center = polygonCentroid(ring);
  return ring.map((point) => ({
    x: center.x + (point.x - center.x) * factor,
    y: center.y + (point.y - center.y) * factor,
  }));
}

function shiftRingTowards(ring, targetRing, amount) {
  const center = polygonCentroid(ring);
  const targetCenter = polygonCentroid(targetRing);
  const dx = targetCenter.x - center.x;
  const dy = targetCenter.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-8) return ring;
  return shiftRing(ring, (dx / length) * amount, (dy / length) * amount);
}

function pointOnRing(point, ring, tolerance = 1e-7) {
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (distanceToSegment(point, ring[i], ring[i + 1]) <= tolerance) return true;
  }
  return false;
}

let OUTER_RING_GEOMETRY = new WeakMap(),
  CONTAINMENT_RESULTS = new WeakMap(),
  GEOMETRY_CACHE_SCOPE = 0;
function withGeometryCache(run) {
  const previous = OUTER_RING_GEOMETRY;
  const previousResults = CONTAINMENT_RESULTS;
  if (!GEOMETRY_CACHE_SCOPE) OUTER_RING_GEOMETRY = new WeakMap();
  if (!GEOMETRY_CACHE_SCOPE) CONTAINMENT_RESULTS = new WeakMap();
  GEOMETRY_CACHE_SCOPE++;
  try {
    return run();
  } finally {
    GEOMETRY_CACHE_SCOPE--;
    if (!GEOMETRY_CACHE_SCOPE) OUTER_RING_GEOMETRY = previous;
    if (!GEOMETRY_CACHE_SCOPE) CONTAINMENT_RESULTS = previousResults;
  }
}
const ACTIVE_TARGET_RINGS = new WeakSet();
export function ringInside(outer, inner) {
  // Matching only creates new rings; it never edits a checked ring in place.
  // Share exact results between raw fitting, adaptation and final validation
  // for this synchronous operation only. No result survives a later edit.
  if (!GEOMETRY_CACHE_SCOPE) return ringInsideUncached(outer, inner);
  let results = CONTAINMENT_RESULTS.get(outer);
  if (!results) CONTAINMENT_RESULTS.set(outer, results = new WeakMap());
  if (results.has(inner)) return results.get(inner);
  const result = ringInsideUncached(outer, inner);
  results.set(inner, result);
  return result;
}
function ringInsideUncached(outer, inner) {
  let geometry = OUTER_RING_GEOMETRY.get(outer);
  if (!geometry) {
    const boundary = closeRing(outer);
    let sign = 0,
      convex = true;
    for (let i = 0; i < boundary.length - 1; i += 1) {
      const a = boundary[i],
        b = boundary[(i + 1) % (boundary.length - 1)],
        c = boundary[(i + 2) % (boundary.length - 1)];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-8) continue;
      if (sign && Math.sign(cross) !== sign) {
        convex = false;
        break;
      }
      sign = Math.sign(cross);
    }
    const strictConvex=convex&&sign&&boundary.slice(0,-1).every((a,i)=>{const b=boundary[(i+1)%(boundary.length-1)],c=boundary[(i+2)%(boundary.length-1)];return sign*((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x))>=0;});
    geometry = { boundary, convex, strictConvex,sign,box: bbox(boundary), prepared: prepareRing(boundary) };
    if (GEOMETRY_CACHE_SCOPE || ACTIVE_TARGET_RINGS.has(outer)) OUTER_RING_GEOMETRY.set(outer, geometry);
  }
  const { boundary, convex, box, prepared } = geometry;
  const footprint = closeRing(inner);
  if (
    footprint.some(
      (p) => p.x < box.minX - 1e-7 || p.x > box.maxX + 1e-7 || p.y < box.minY - 1e-7 || p.y > box.maxY + 1e-7,
    )
  )
    return false;
  const vertexInside=geometry.strictConvex?point=>{
    for(let i=1;i<boundary.length;i++){
      const a=boundary[i-1],b=boundary[i],side=geometry.sign*((b.x-a.x)*(point.y-a.y)-(b.y-a.y)*(point.x-a.x));
      if(side<0)return pointInPreparedRing(point,prepared);
    }
    return true;
  }:point=>pointInPreparedRing(point,prepared);
  if (!footprint.every(vertexInside)) return false;
  // For a convex polygon, containment of vertices proves containment of
  // every connecting edge. This exact shortcut avoids redundant segment
  // intersection/interval sorting on the common rectangular block case.
  if (convex) return true;
  // Vertices alone miss a building edge bridging a concave notch. Split at
  // every boundary intersection and inspect each open interval instead.
  for (let i = 0; i < footprint.length - 1; i += 1) {
    const a = footprint[i];
    const b = footprint[i + 1];
    const cuts = [0, 1];
    const nearby = nearbySegments(prepared, {
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    });
    for (const edge of nearby) {
      const hit = segmentIntersection(a, b, edge.a, edge.b);
      if (hit) cuts.push(hit.t);
    }
    cuts.sort((left, right) => left - right);
    for (let j = 0; j < cuts.length - 1; j += 1) {
      if (cuts[j + 1] - cuts[j] < 1e-9) continue;
      const t = (cuts[j] + cuts[j + 1]) / 2;
      if (!pointInPreparedRing({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, prepared)) return false;
    }
  }
  return true;
}

function shiftRing(ring, dx, dy) {
  return ring.map((point) => ({ x: point.x + dx, y: point.y + dy }));
}

function clipRingByLine(ring, normal, cut, keepGreater) {
  const source = closeRing(ring).slice(0, -1);
  if (source.length < 3) return [];
  const value = (point) => point.x * normal.x + point.y * normal.y;
  const inside = (point) => (keepGreater ? value(point) >= cut - 1e-7 : value(point) <= cut + 1e-7);
  const intersection = (a, b) => {
    const av = value(a);
    const bv = value(b);
    const delta = bv - av;
    const t = Math.abs(delta) < 1e-9 ? 0 : (cut - av) / delta;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  const clipped = [];
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[(index + 1) % source.length];
    const currentInside = inside(current);
    const nextInside = inside(next);
    if (currentInside && nextInside) clipped.push({ ...next });
    else if (currentInside && !nextInside) clipped.push(intersection(current, next));
    else if (!currentInside && nextInside) clipped.push(intersection(current, next), { ...next });
  }
  return clipped.length < 3 ? [] : closeRing(clipped);
}

function commonShapeKey(stats) {
  const aspectBin = Math.round(Math.log(Math.max(1, stats.aspect)) / 0.16);
  const envelopeBin = Math.round(Math.max(0, Math.min(1, stats.shapeEnvelope)) / 0.08);
  const corners = Math.min(8, Math.max(3, stats.vertexCount));
  return `${aspectBin}:${envelopeBin}:${corners}`;
}

const COMMON_SHAPE_CACHE = new WeakMap();
function commonShapePrototypes(pack) {
  let cached = COMMON_SHAPE_CACHE.get(pack);
  if (cached) return cached;
  const buckets = new Map();
  for (const candidate of candidateStatsForPack(pack)) {
    const key = commonShapeKey(candidate.stats);
    const bucket = buckets.get(key) ?? { key, count: 0, candidates: [] };
    bucket.count += 1;
    bucket.candidates.push(candidate);
    buckets.set(key, bucket);
  }
  cached = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map((bucket) => ({
      ...bucket.candidates.sort((a, b) => a.stats.area - b.stats.area)[Math.floor(bucket.candidates.length / 2)],
      commonCount: bucket.count,
      shapeKey: bucket.key,
      candidateIndexes: [0, 0.25, 0.5, 0.75, 0.99].map(
        (q) => bucket.candidates[Math.floor((bucket.candidates.length - 1) * q)].index,
      ),
      areaSamples: [0.1, 0.25, 0.5, 0.75, 0.9].map(
        (q) => bucket.candidates[Math.floor((bucket.candidates.length - 1) * q)].stats.area,
      ),
    }));
  COMMON_SHAPE_CACHE.set(pack, cached);
  return cached;
}

// A bounded beam replaces recursive enumeration of prototype pairs. Cuts
// come from real lane/reflex geometry and common catalogue aspect ratios.
export function splitTargetRingIntoParts(targetRing, pack = null, roads = [], { random = () => 0.5 } = {}) {
  if (!pack) return [];
  const prototypes = commonShapePrototypes(pack);
  if (!prototypes.length) return [];
  const lanePlans = (cost) =>
    roads.length
      ? lanePartitionPlans(targetRing, roads, {
          cost,
          minPartArea: (Math.min(...candidateStatsForPack(pack).map((c) => c.stats.area)) * 0.75 * 0.75) / 1.25,
          maxPlans: STREET_STRUCTURE_LIMITS.splitBeam,
        })
      : [];
  return searchSubdivisions(targetRing, {
    prototypes,
    roads,
    frameOf: orientedRingBounds,
    cueOf: simplifySplitCueRing,
    clipByLine: clipRingByLine,
    reflexCount: reflexVertexCount,
    lanePlans,
    random,
    limits: STREET_STRUCTURE_LIMITS,
  });
}

function reflexVertexCount(ring) {
  const areaSign = signedArea(closeRing(ring)) >= 0 ? 1 : -1;
  let count = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const previous = ring[(index - 1 + ring.length - 1) % (ring.length - 1)];
    const current = ring[index];
    const next = ring[(index + 1) % (ring.length - 1)];
    const previousLength = distance(previous, current);
    const nextLength = distance(current, next);
    const cross = (current.x - previous.x) * (next.y - current.y) - (current.y - previous.y) * (next.x - current.x);
    // Road-face extraction can leave short zig-zag vertices where two offset
    // segments meet. They are not a useful decomposition cue. Count only a
    // materially sized reflex corner so a noisy convex face stays on the fast
    // direct path while a real notch still enters split matching.
    if (
      Math.min(previousLength, nextLength) >= 4 &&
      Math.abs(cross) / Math.max(1, previousLength * nextLength) > 0.08 &&
      cross * areaSign < 0
    )
      count += 1;
  }
  return count;
}

function simplifySplitCueRing(ring) {
  let points = closeRing(ring)
    .slice(0, -1)
    .map((point) => ({ ...point }));
  if (points.length < 4) return closeRing(points);
  for (let pass = 0; pass < 3 && points.length > 4; pass += 1) {
    const kept = [];
    for (let index = 0; index < points.length; index += 1) {
      const previous = points[(index - 1 + points.length) % points.length];
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const previousLength = distance(previous, current);
      const nextLength = distance(current, next);
      const cross = (current.x - previous.x) * (next.y - current.y) - (current.y - previous.y) * (next.x - current.x);
      const nearlyCollinear = Math.abs(cross) / Math.max(1, previousLength * nextLength) < 0.05;
      if (Math.min(previousLength, nextLength) < 3 || nearlyCollinear) continue;
      kept.push(current);
    }
    if (kept.length >= 4 && kept.length < points.length) points = kept;
  }
  return closeRing(points);
}

export function ringsOverlap(a, b) {
  const ab = bbox(a);
  const bb = bbox(b);
  // Disjoint bounding boxes also exclude a shared boundary. This broad
  // phase changes no geometric decision, but avoids testing every edge of
  // every distant source building during a small boundary correction.
  if (ab.maxX <= bb.minX || bb.maxX <= ab.minX || ab.maxY <= bb.minY || bb.maxY <= ab.minY) return false;
  const strictlyInside = (point, ring) => pointInRing(point, ring) && !pointOnRing(point, ring);
  if (a.some((point) => strictlyInside(point, b)) || b.some((point) => strictlyInside(point, a))) return true;
  for (let i = 0; i < a.length - 1; i += 1) {
    for (let j = 0; j < b.length - 1; j += 1) {
      if (segmentsIntersect(a[i], a[i + 1], b[j], b[j + 1])) return true;
    }
    if (strictlyInside({ x: (a[i].x + a[i + 1].x) / 2, y: (a[i].y + a[i + 1].y) / 2 }, b)) return true;
  }
  for (let i = 0; i < b.length - 1; i += 1) {
    if (strictlyInside({ x: (b[i].x + b[i + 1].x) / 2, y: (b[i].y + b[i + 1].y) / 2 }, a)) return true;
  }
  // Coincident polygons have no strictly interior vertices or edge midpoints.
  const centerA = polygonCentroid(a);
  const centerB = polygonCentroid(b);
  return (
    (strictlyInside(centerA, a) && strictlyInside(centerA, b)) ||
    (strictlyInside(centerB, b) && strictlyInside(centerB, a))
  );
}

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  const t =
    denominator < 1e-10 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / denominator));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

// Boundary-road widths are already represented in the buildable ring. Only
// interior roads are passed here; their surfaces still need a final safety
// check. Matching or lane-led decomposition finds a legal source arrangement
// before this check; no footprint is silently deleted to clear a road.
export function ringCrossesRoad(rings, roads, extraClearance = 0) {
  const footprints = Array.isArray(rings) && rings.length && Array.isArray(rings[0]) ? rings : [rings];
  for (const ring of footprints) {
    if (!ring || ring.length < 2) continue;
    for (const road of roads ?? [])
      for (let i = 0; i < road.points.length - 1; i += 1) {
        const a = road.points[i];
        const b = road.points[i + 1];
        const clearance = Math.max(0, Number(road.widthM ?? 0) / 2 + extraClearance);
        if (pointInRing(a, ring) || pointInRing(b, ring)) return true;
        const count=ring[0].x===ring.at(-1).x&&ring[0].y===ring.at(-1).y?ring.length-1:ring.length;
        for (let j = 0; j < count; j += 1) {
          const next=ring[(j+1)%count];
          if (segmentsIntersect(a, b, ring[j], next)) return true;
          if (
            clearance > 0 &&
            Math.min(
              distanceToSegment(ring[j], a, b),
              distanceToSegment(next, a, b),
              distanceToSegment(a, ring[j], next),
              distanceToSegment(b, ring[j], next),
            ) <
              clearance - 1e-7
          )
            return true;
        }
      }
  }
  return false;
}

function metersRing(ringDm) {
  return ringDm.map(([x, y]) => ({ x: x / 10, y: y / 10 }));
}

function metersPolyline(pointsDm) {
  return (pointsDm ?? []).map(([x, y]) => ({ x: x / 10, y: y / 10 }));
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function templateStats(template) {
  const ring = metersRing(template.ring_dm);
  const box = bbox(ring);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const frame = orientedRingBounds(ring);
  const buildings = (template.buildings ?? []).map((building) => metersRing(building.ring_dm));
  const buildingPoints = buildings.flat();
  const buildingBox = buildingPoints.length ? bbox(buildingPoints) : box;
  const ringArea = polygonArea(ring);
  const perimeter = ring.slice(0, -1).reduce((sum, point, index) => sum + distance(point, ring[index + 1]), 0);
  const buildingArea = buildings.reduce((sum, building) => sum + polygonArea(building), 0);
  let buildingOverlap = false;
  const orderedBuildings = buildings.map((ring) => ({ ring, box: bbox(ring) })).sort((a, b) => a.box.minX - b.box.minX);
  for (let first = 0; first < orderedBuildings.length && !buildingOverlap; first += 1) {
    const a = orderedBuildings[first];
    for (
      let second = first + 1;
      second < orderedBuildings.length && orderedBuildings[second].box.minX < a.box.maxX;
      second++
    ) {
      const b = orderedBuildings[second];
      if (a.box.maxY <= b.box.minY || b.box.maxY <= a.box.minY) continue;
      if (ringsOverlap(a.ring, b.ring)) {
        buildingOverlap = true;
        break;
      }
    }
  }
  let weightedX = 0;
  let weightedY = 0;
  let weight = 0;
  for (const building of buildings) {
    const area = polygonArea(building);
    const center = polygonCentroid(building);
    weightedX += center.x * area;
    weightedY += center.y * area;
    weight += area;
  }
  const buildingCenter = weight > 1e-6 ? { x: weightedX / weight, y: weightedY / weight } : polygonCentroid(ring);
  const ringCenter = polygonCentroid(ring);
  const boundarySamples = sampleRingByPerimeter(ring, 16);
  const envelopeArea = Math.max(0, (buildingBox.maxX - buildingBox.minX) * (buildingBox.maxY - buildingBox.minY));
  const internalRoads = (template.internal_roads ?? template.internalRoads ?? [])
    .map((road) => ({
      deadEnd: Boolean(road.dead_end ?? road.deadEnd),
      points: metersPolyline(road.points_dm ?? road.pointsDm ?? road.points),
    }))
    .filter((road) => road.points.length >= 2);
  return {
    ring,
    buildingRings: buildings,
    streetDescriptor: describeStreetStructure(ring, internalRoads),
    buildingOverlapFree: !buildingOverlap,
    ringCenter,
    boundarySamples,
    dominantAngle: dominantRingAngle(ring),
    edgeAngles: ringEdgeAngles(ring, 5),
    area: ringArea,
    perimeter,
    width,
    height,
    frameWidth: frame.width,
    frameHeight: frame.height,
    aspect: frame.aspect,
    shapeEnvelope: ringArea / Math.max(0.01, frame.area),
    compactness: perimeter > 1e-6 ? (4 * Math.PI * Math.abs(ringArea)) / (perimeter * perimeter) : 0,
    vertexCount: Math.max(0, simplifySplitCueRing(ring).length - 1),
    coverage: buildingArea / Math.max(0.01, ringArea),
    envelope: Math.min(1, envelopeArea / Math.max(0.01, ringArea)),
    centerOffset: Math.hypot(
      (buildingCenter.x - ringCenter.x) / Math.max(0.01, width),
      (buildingCenter.y - ringCenter.y) / Math.max(0.01, height),
    ),
    internalRoads,
    deadEnds: internalRoads.filter((road) => road.deadEnd),
  };
}

// A pack is immutable after decoding.  Ranking used to rebuild every ring,
// centroid, and footprint area on every generation, which made a normal block
// take several seconds even though the actual placement is small.  Keep the
// derived stats beside the decoded pack so repeated generations only perform
// the cheap target-specific ranking and collision checks.
const PACK_CANDIDATE_CACHE = new WeakMap();

const DIRECT_PLACEMENT_CACHE = new WeakMap();
const RANKED_TEMPLATE_CACHE = new WeakMap();
const PACK_COVERAGE_CACHE = new WeakMap();
const RANKING_CONTEXT_CACHE = new WeakMap();

function candidateStatsForPack(pack) {
  let candidates = PACK_CANDIDATE_CACHE.get(pack);
  if (candidates) return candidates;
  candidates = pack.templates
    .map((template, index) => ({ index, template, stats: templateStats(template) }))
    .filter(
      ({ template, stats }) =>
        stats.width >= 1 &&
        stats.height >= 1 &&
        stats.coverage > 0 &&
        stats.buildingRings.every((ring) => ring.length >= 4 && polygonArea(ring) > 0.001 && !selfIntersects(ring)) &&
        template.buildings?.some((building, i) => isPrimaryBuilding(building, stats.buildingRings[i])),
    );
  PACK_CANDIDATE_CACHE.set(pack, candidates);
  return candidates;
}

// Prepare immutable source geometry when a style is loaded, once per pack.
// This is deliberately separate from target-specific generation work.
export function preparePack(pack, { eager = false } = {}) {
  const candidates = candidateStatsForPack(pack);
  if (eager) for (const candidate of candidates) candidate.stats.streetDescriptor;
  commonShapePrototypes(pack);
  return pack;
}
export function compiledTemplateMetrics(pack) {
  return candidateStatsForPack(pack).map(({index,stats})=>{
    const {ring,buildingRings,streetDescriptor,...metrics}=stats;
    return {index,metrics};
  });
}
export function restoreTemplateMetrics(pack,rows) {
  if(!Array.isArray(rows)||rows.some(row=>!pack.templates[row.index]||!Number.isFinite(row.metrics?.area)))return false;
  PACK_CANDIDATE_CACHE.set(pack,rows.map(({index,metrics})=>{
    const template=pack.templates[index];
    const stats={...metrics};
    for(const [key,read] of Object.entries({ring:()=>metersRing(template.ring_dm),buildingRings:()=>template.buildings.map(b=>metersRing(b.ring_dm)),streetDescriptor:()=>describeStreetStructure(stats.ring,metrics.internalRoads)}))
      Object.defineProperty(stats,key,{enumerable:true,configurable:true,get(){const value=read();Object.defineProperty(stats,key,{value,enumerable:true});return value;}});
    return {index,template,stats};
  }));
  return true;
}

// Read-only source diagnostics use the same containment and overlap rules as
// placement, so an audit can separate unusable source geometry from search loss.
export function sourceTemplateStatus(pack, index) {
  return withGeometryCache(() => {
    const source = candidateStatsForPack(pack).find((item) => item.index === index);
    if (!source) return { eligible: false };
    return {
      eligible: true,
      withinOwnParcel: source.stats.buildingRings.every((ring) => ringInside(source.stats.ring, ring)),
      overlapFree: source.stats.buildingOverlapFree,
    };
  });
}

function placementCacheKey(targetRing, roads = []) {
  const ringKey = closeRing(targetRing)
    .map((point) => `${point.x},${point.y}`)
    .join(';');
  const roadKey = roads
    .map(
      (road) =>
        `${road.widthM ?? 0}:${Boolean(road.deadEnd)}:${(road.points ?? []).map((point) => `${point.x},${point.y}`).join(';')}`,
    )
    .join('|');
  return `${ringKey}|${roadKey}`;
}

export function rankTemplates(
  pack,
  targetRing,
  { roads = [], excludeTemplateIndexes = [], templateIndexes = null, qualityFirst = true } = {},
) {
  const excluded = new Set(excludeTemplateIndexes);
  const key =
    placementCacheKey(targetRing, roads) +
    '|' +
    (templateIndexes ? [...templateIndexes].sort((a, b) => a - b).join(',') : 'all') +
    '|exclude:' +
    [...excluded].sort((a, b) => a - b).join(',');
  const cache = RANKED_TEMPLATE_CACHE.get(pack) ?? new Map();
  const cached = cache.get(key);
  if (cached) return cached;
  const allowed = templateIndexes ? new Set(templateIndexes) : null;
  const shapeKey = placementCacheKey(targetRing, roads),
    contexts = RANKING_CONTEXT_CACHE.get(pack) ?? new Map();
  let context = contexts.get(shapeKey);
  if (!context) context = { target: describeStreetStructure(targetRing, roads), coarse: new Map(), refined: new Map() };
  contexts.delete(shapeKey);
  contexts.set(shapeKey, context);
  while (contexts.size > 48) contexts.delete(contexts.keys().next().value);
  RANKING_CONTEXT_CACHE.set(pack, contexts);
  const target = context.target;
  let typicalCoverage = PACK_COVERAGE_CACHE.get(pack);
  if (typicalCoverage === undefined) {
    const values = candidateStatsForPack(pack)
      .map((item) => item.stats.coverage)
      .sort((a, b) => a - b);
    typicalCoverage = values[Math.floor(values.length / 2)] ?? 0.3;
    PACK_COVERAGE_CACHE.set(pack, typicalCoverage);
  }
  const ranked = [],
    limit = STREET_STRUCTURE_LIMITS.shortlistSources;
  // The registration score is non-negative. This exact lower bound lets us
  // stop once every remaining source must score below the retained shortlist.
  // No legal competitive candidate or pose is removed heuristically.
  const possible = context.possible ??= candidateStatsForPack(pack)
    .filter(
      (candidate) =>
        candidate.stats.area * 1.25 * 1.25 >= target.area * 0.82 &&
        candidate.stats.area * 0.75 * 0.75 <= target.area * 1.25,
    )
    .map((candidate) => {
      const areaPenalty = Math.abs(Math.log(candidate.stats.area / Math.max(1, target.area))),
        morphologyPenalty =
          Math.abs(Math.log((candidate.stats.coverage + 0.03) / (typicalCoverage + 0.03))) * 0.16 +
          candidate.stats.centerOffset * 0.08,
        scale = Math.max(0.75, Math.min(1.25, Math.sqrt(target.area / candidate.stats.area) * 1.025));
      return {
        candidate,
        areaPenalty,
        morphologyPenalty,
        lower: morphologyPenalty + areaPenalty * 0.3 + Math.abs(Math.log(scale)) * 0.15,
      };
    })
    .sort((a, b) => a.lower - b.lower || a.candidate.index - b.candidate.index);
  for (const { candidate, areaPenalty, morphologyPenalty, lower } of possible) {
    if(excluded.has(candidate.index)||(allowed&&!allowed.has(candidate.index)))continue;
    if (ranked.length === limit && lower > ranked.at(-1).score + 1e-12) break;
    context.coarseEntries ??= new Map();
    let cachedEntry=context.coarseEntries.get(candidate.index);
    if(!cachedEntry){
    let original = context.coarse.get(candidate.index);
    if (!original) {
      original = registerStreetStructure(candidate.stats.streetDescriptor, target, { coarseOnly: true });
      context.coarse.set(candidate.index, original);
    }
    const poses = original.map((pose) => ({ ...pose }));
    if (!poses.length) continue;
    // The selected style supplies a soft morphology prior. Direction alone
    // would favour the low-coverage tail simply because a few isolated
    // buildings have fewer conflicting frontage directions to explain.
    for (const pose of poses)
      pose.rankScore =
        pose.structureScore + morphologyPenalty + areaPenalty * 0.3 + Math.abs(Math.log(pose.scale)) * 0.15;
    poses.sort((a, b) => a.rankScore - b.rankScore);
    const pose = poses[0];
    const entry = {
      ...candidate,
      score: pose.rankScore,
      structureScore: pose.structureScore,
      morphologyPenalty,
      poses,
      preferredAngle: pose.angle,
      preferredScale: pose.scale,
      preferredTranslation: pose.translation,
      boundaryPenalty: 0.28,
      roadDirectionErrorDegrees: pose.roadDirectionErrorDegrees,
      lanePenalty: pose.lanePenalty,
    };
    context.coarseEntries.set(candidate.index,entry);cachedEntry=entry;
    }
    const entry={...cachedEntry};
    let lo = 0,
      hi = ranked.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1,
        item = ranked[mid];
      if (item.score < entry.score || (item.score === entry.score && item.index < entry.index)) lo = mid + 1;
      else hi = mid;
    }
    ranked.splice(lo, 0, entry);
    if (ranked.length > limit) ranked.pop();
  }
  ranked.sort((a, b) => a.score - b.score || a.index - b.index);
  const shortlisted = ranked.slice(0, STREET_STRUCTURE_LIMITS.shortlistSources);
  for (const item of shortlisted) {
    const areaPenalty = Math.abs(Math.log(item.stats.area / Math.max(1, target.area)));
    let details = context.refined.get(item.index);
    if (!details) {
      details = new Map();
      context.refined.set(item.index, details);
    }
    item.poses = item.poses.map((pose) => {
      let scores = details.get(pose.shift);
      if (!scores) {
        scores = scoreRoadRelations(item.stats.streetDescriptor, target, pose);
        details.set(pose.shift, scores);
      }
      return { ...pose, ...scores };
    });
    for (const pose of item.poses)
      pose.rankScore =
        pose.structureScore + item.morphologyPenalty + areaPenalty * 0.3 + Math.abs(Math.log(pose.scale)) * 0.15;
    item.poses.sort((a, b) => a.rankScore - b.rankScore);
    const pose = item.poses[0];
    Object.assign(item, {
      score: pose.rankScore,
      structureScore: pose.structureScore,
      preferredAngle: pose.angle,
      preferredScale: pose.scale,
      preferredTranslation: pose.translation,
      roadDirectionErrorDegrees: pose.roadDirectionErrorDegrees,
      lanePenalty: pose.lanePenalty,
    });
  }
  shortlisted.sort((a, b) => a.score - b.score || a.index - b.index);
  let cachedCandidates=[...contexts.values()].reduce((sum,entry)=>sum+(entry.coarseEntries?.size||0),0);
  for(const [oldKey,entry]of contexts){if(cachedCandidates<=8192)break;if(oldKey===shapeKey)continue;cachedCandidates-=entry.coarseEntries?.size||0;contexts.delete(oldKey);}
  cache.set(key, shortlisted);
  while (cache.size > 24) cache.delete(cache.keys().next().value);
  RANKED_TEMPLATE_CACHE.set(pack, cache);
  return shortlisted;
}

function targetDeadEndCount(roads) {
  return (roads ?? []).filter((road) => road.deadEnd || road.dead_end).length;
}

function validateBuildingSet(buildings, targetRing, roads, roadClearance) {
  if (!buildings.every((building) => ringInside(targetRing, building))) return false;
  const sorted = buildings.map((ring) => ({ ring, box: bbox(ring) })).sort((a, b) => a.box.minX - b.box.minX);
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length && sorted[j].box.minX < sorted[i].box.maxX; j++) {
      const a = sorted[i],
        b = sorted[j];
      if (a.box.maxY <= b.box.minY || b.box.maxY <= a.box.minY) continue;
      if (ringsOverlap(a.ring, b.ring)) return false;
    }
  return !ringCrossesRoad(buildings, roads, roadClearance);
}

// A source block remains the source of every footprint.  This small post-fit
// step only handles a footprint that barely crosses a concave target corner
// or overlaps another selected footprint. It never
// runs for a target containing a marked dead-end lane: a cul-de-sac is a
// decomposition/layout signal, not a reason to shrink a building. Every
// accepted factor is bounded and is checked against the target, other source
// buildings and internal roads before it is kept.
function adaptSourceBuildings(
  buildings,
  targetRing,
  roads,
  roadClearance,
  { shrink = false, repairOverlap = false } = {},
) {
  if (targetDeadEndCount(roads)) return { buildings, adjustments: [] };
  const factors = shrink || repairOverlap ? [1, 0.99, 0.97, 0.95, 0.92, 0.9] : [1];
  let current = [...buildings];
  const adjustments = [];
  for (let index = 0; index < current.length; index += 1) {
    const original = current[index];
    const overlapsExisting =
      repairOverlap &&
      current.some((building, candidateIndex) => candidateIndex !== index && ringsOverlap(original, building));
    if (!overlapsExisting && (!shrink || ringInside(targetRing, original))) continue;
    let accepted = null;
    for (const factor of factors) {
      const candidate = scaleRingAroundCentroid(original, factor);
      // When a source footprint barely crosses the target edge, prefer a
      // small inward translation before accepting a placement that sits
      // exactly on the edge.  This is a correction for an already selected
      // source building, not a road-clearance mask: it never removes a
      // building merely because it is near an alley.  The zero-shift option
      // remains last so a tight concave corner can still use the only legal
      // placement.
      const candidates = shrink
        ? [
            ...[0.6, 1.2, 1.8].map((shiftM) => ({ ring: shiftRingTowards(candidate, targetRing, shiftM), shiftM })),
            { ring: candidate, shiftM: 0 },
          ]
        : [{ ring: candidate, shiftM: 0 }];
      for (const option of candidates) {
        const candidateFits = ringInside(targetRing, option.ring);
        if (!candidateFits) continue;
        const candidateOverlaps = current.some(
          (building, candidateIndex) => candidateIndex !== index && ringsOverlap(option.ring, building),
        );
        if (candidateOverlaps) continue;
        const candidateRoadHit = ringCrossesRoad([option.ring], roads, roadClearance);
        if (candidateFits && !candidateOverlaps && !candidateRoadHit) {
          accepted = { factor, candidate: option.ring, shiftM: option.shiftM };
          break;
        }
      }
      if (accepted) break;
    }
    if (!accepted) return { buildings, adjustments: [] };
    current[index] = accepted.candidate;
    if (Math.abs(accepted.factor - 1) > 1e-6 || accepted.shiftM > 0)
      adjustments.push({ buildingIndex: index, factor: accepted.factor, shiftM: accepted.shiftM });
  }
  return { buildings: current, adjustments };
}

function chooseWeighted(pool, random) {
  if (!pool.length) return null;
  pool = [...pool].sort((a, b) => a.placementScore - b.placementScore);
  const minimum = pool[0].placementScore,
    weights = pool.map((item) => Math.exp(-(item.placementScore - minimum) * 14));
  let cursor = Math.max(0, Math.min(0.999999999, Number(random()))) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    cursor -= weights[i];
    if (cursor <= 0) return pool[i];
  }
  return pool.at(-1);
}

// Matching faces are aids for fitting complete real source blocks. Only the
// outer land boundary and actual roads constrain emitted buildings. A house
// may cross a virtual puzzle seam if it clears the neighbouring source set.
function collectSourcePlacements(
  pack,
  matchingRing,
  {
    matchingRoads = [],
    constraintRing = matchingRing,
    constraintRoads = matchingRoads,
    sourceLimit = 40,
    excludeTemplateIndexes = [],
    templateIndexes = null,
    cacheCandidates = true,
    exhaustive = false,
  } = {},
) {
  const targetArea = polygonArea(matchingRing),
    targetCenter = polygonCentroid(matchingRing);
  const key =
    placementCacheKey(matchingRing, matchingRoads) +
    '|land:' +
    placementCacheKey(constraintRing, constraintRoads) +
    '|' +
    sourceLimit +
    '|exclude:' +
    [...excludeTemplateIndexes].sort((a, b) => a - b).join(',') +
    '|allowed:' +
    (templateIndexes ? [...templateIndexes].sort((a, b) => a - b).join(',') : 'all') +
    '|extended:' +
    exhaustive;
  const cache = DIRECT_PLACEMENT_CACHE.get(pack) ?? new Map();
  if (cacheCandidates && cache.has(key)) return cache.get(key);
  const ranked = rankTemplates(pack, matchingRing, { roads: matchingRoads, excludeTemplateIndexes, templateIndexes });
  const context=RANKING_CONTEXT_CACHE.get(pack)?.get(placementCacheKey(matchingRing,matchingRoads))?.target||describeStreetStructure(matchingRing,matchingRoads),targetSamples=sampleRingByPerimeter(matchingRing,16);
  const legal = [];
  const ordinaryLimit =
    sourceLimit === STREET_STRUCTURE_LIMITS.pieceSources
      ? STREET_STRUCTURE_LIMITS.pieceInspections
      : STREET_STRUCTURE_LIMITS.directInspections;
  // Previously-used layouts can leave the small ordinary inspection window
  // without a fit. Search the remaining ranked window before reusing one.
  const inspectionLimit = exhaustive || excludeTemplateIndexes.length ? ranked.length : ordinaryLimit;
  for (const [rank, item] of ranked.slice(0, inspectionLimit).entries()) {
    if (!exhaustive && rank >= ordinaryLimit && legal.length) break;
    let best = null;
    const areaScale = Math.max(0.75, Math.min(1.25, Math.sqrt(targetArea / item.stats.area)));
    // Registration's small outward bias is useful for loose parcels, but it
    // cannot be the sole scale: tight, valid source blocks were unavailable
    // even for their own parcel. Keep existing fits, then try exact area-fit
    // poses only when the normal search found no legal placement.
    const poses = [
      ...item.poses,
      ...item.poses
        .filter((p) => Math.abs(p.scale - areaScale) > 1e-9)
        .map((p) => ({ ...p, scale: areaScale, areaFit: true })),
    ];
    for (const [poseIndex, pose] of poses.entries()) {
      if (poseIndex === item.poses.length && best) break;
      const ratio = (item.stats.area * pose.scale * pose.scale) / targetArea;
      if (ratio < 0.82 || ratio > 1.25) continue;
      for (const translation of [pose.translation, { x: 0, y: 0 }]) {
        const buildings = item.stats.buildingRings.map((ring) =>
          shiftRing(
            ringTransform(ring, item.stats.ringCenter, targetCenter, pose.scale, pose.angle),
            translation.x,
            translation.y,
          ),
        );
        const rawFits = buildings.every((ring) => ringInside(constraintRing, ring));
        const adapted = rawFits
          ? { buildings, adjustments: [] }
          : adaptSourceBuildings(buildings, constraintRing, constraintRoads, 0, {
              shrink: true,
              repairOverlap: !item.stats.buildingOverlapFree,
            });
        const retention =
          adapted.buildings.reduce((sum, ring) => sum + polygonArea(ring), 0) /
          Math.max(1, item.stats.area * item.stats.coverage * pose.scale * pose.scale);
        if (retention < 0.85 || !validateBuildingSet(adapted.buildings, constraintRing, constraintRoads, 0)) continue;
        const relation =
          !pose.areaFit && translation === pose.translation
            ? pose
            : scoreRoadRelations(item.stats.streetDescriptor, context, { ...pose, translation });
        const boundaryPenalty = boundaryShapePenalty(
          item.stats.boundarySamples,
          item.stats.ringCenter,
          targetSamples,
          targetCenter,
          pose.scale,
          pose.angle,
          translation,
          item.stats.ring,
          matchingRing,
        );
        const score =
          relation.structureScore +
          boundaryPenalty * 0.8 +
          item.morphologyPenalty +
          Math.abs(Math.log(item.stats.area / targetArea)) * 0.3 +
          Math.abs(Math.log(pose.scale)) * 0.15 +
          Math.abs(Math.log(ratio)) * 0.12 +
          Math.max(0, 1 - retention) * 0.5;
        if (best && score >= best.placementScore) continue;
        const ring = shiftRing(
          ringTransform(item.stats.ring, item.stats.ringCenter, targetCenter, pose.scale, pose.angle),
          translation.x,
          translation.y,
        );
        best = {
          ...item,
          ...relation,
          angle: pose.angle,
          scale: pose.scale,
          translation,
          ring,
          buildings: adapted.buildings,
          sourceBuildingAdjustments: adapted.adjustments,
          placementScore: score,
          selectionScore: item.score,
          boundaryPenalty,
          sourceParcelAreaRatio: ratio,
          buildingAreaRetention: retention,
        };
      }
    }
    if (best) legal.push(best);
    if (legal.length >= sourceLimit) break;
  }
  legal.sort((a, b) => a.placementScore - b.placementScore);
  if (cacheCandidates) {
    cache.set(key, legal);
    while (cache.size > 48) cache.delete(cache.keys().next().value);
    DIRECT_PLACEMENT_CACHE.set(pack, cache);
  }
  return legal;
}

function buildingSetsOverlap(left, right, cache = new WeakMap()) {
  const prepare = (buildings) => {
    if (!cache.has(buildings))
      cache.set(
        buildings,
        buildings.map((ring) => ({ ring, box: bbox(ring) })).sort((a, b) => a.box.minX - b.box.minX),
      );
    return cache.get(buildings);
  };
  const a = prepare(left),
    b = prepare(right);
  for (const first of a)
    for (const second of b) {
      if (second.box.minX >= first.box.maxX) break;
      if (
        first.box.maxX <= second.box.minX ||
        second.box.maxX <= first.box.minX ||
        first.box.maxY <= second.box.minY ||
        second.box.maxY <= first.box.minY
      )
        continue;
      if (ringsOverlap(first.ring, second.ring)) return true;
    }
  return false;
}

function sourceOverlapChecker() {
  const boxes = new WeakMap(),
    pairs = new WeakMap();
  return (a, b) => {
    if (pairs.get(a)?.has(b)) return pairs.get(a).get(b);
    const value = buildingSetsOverlap(a, b, boxes),
      left = pairs.get(a) ?? new WeakMap(),
      right = pairs.get(b) ?? new WeakMap();
    left.set(b, value);
    right.set(a, value);
    pairs.set(a, left);
    pairs.set(b, right);
    return value;
  };
}
function composeRecipe(recipe, targetRing, random, excludeTemplateIndexes, overlaps, { splitChance, closeCount }) {
  const { plan, partRings, pools } = recipe,
    targetArea = polygonArea(targetRing),
    output = [];
  let beam = [{ pieces: [], buildings: [], used: new Set(excludeTemplateIndexes), placementScore: 0 }];
  for (const [partIndex, partRing] of partRings.entries()) {
    const pool = pools[partIndex];
    const expanded = [];
    for (const state of beam) {
      const available = pool.filter(
        (piece) =>
          !state.used.has(piece.index) &&
          !overlaps(state.buildings, piece.buildings) &&
          pools
            .slice(partIndex + 1)
            .every((future) =>
              future.some(
                (other) =>
                  other.index !== piece.index &&
                  !state.used.has(other.index) &&
                  !overlaps(state.buildings, other.buildings) &&
                  !overlaps(piece.buildings, other.buildings),
              ),
            ),
      );
      const options = [];
      if (available.length) options.push(available[0]);
      const remaining = available.slice(1);
      while (options.length < 3 && remaining.length) {
        const selected = chooseWeighted(remaining, random);
        options.push(selected);
        remaining.splice(remaining.indexOf(selected), 1);
      }
      for (const piece of options) {
        const used = new Set(state.used);
        used.add(piece.index);
        expanded.push({
          pieces: [...state.pieces, { piece, targetRing: partRing }],
          buildings: [...state.buildings, ...piece.buildings],
          used,
          placementScore: state.placementScore + (piece.placementScore * polygonArea(partRing)) / targetArea,
        });
      }
    }
    expanded.sort((a, b) => a.placementScore - b.placementScore);
    // Keep the strongest partial solution plus quality-weighted
    // alternatives. Keeping only the three lowest partial scores
    // repeatedly collapsed different seeds to the same source ids.
    beam = expanded.length ? [expanded[0]] : [];
    const alternatives = expanded.slice(1);
    while (beam.length < STREET_STRUCTURE_LIMITS.splitBeam && alternatives.length) {
      const selected = chooseWeighted(alternatives, random);
      beam.push(selected);
      alternatives.splice(alternatives.indexOf(selected), 1);
    }
    if (!beam.length) break;
  }
  for (const state of beam) {
    const pieces = state.pieces;
    if (pieces.length !== plan.rings.length) continue;
    const sourceArea = pieces.reduce((sum, { piece }) => sum + piece.stats.area * piece.scale * piece.scale, 0);
    const footprint = pieces.reduce(
        (sum, { piece }) => sum + piece.stats.area * piece.stats.coverage * piece.scale * piece.scale,
        0,
      ),
      base = pieces[0].piece;
    let offset = 0;
    const adjustments = pieces.flatMap(({ piece }) => {
      const items = (piece.sourceBuildingAdjustments ?? []).map((a) => ({
        ...a,
        buildingIndex: a.buildingIndex + offset,
      }));
      offset += piece.buildings.length;
      return items;
    });
    const structure = pieces.reduce(
      (sum, { piece, targetRing: ring }) => sum + (piece.structureScore * polygonArea(ring)) / targetArea,
      0,
    );
    const placementScore = state.placementScore + Math.log2(pieces.length) * 0.025;
    output.push({
      ...base,
      index: null,
      template: { buildings: pieces.flatMap(({ piece }) => piece.template.buildings) },
      stats: { ...base.stats, area: sourceArea, coverage: footprint / sourceArea },
      buildings: state.buildings,
      ring: targetRing,
      scale: 1,
      angle: 0,
      translation: { x: 0, y: 0 },
      structureScore: structure,
      placementScore,
      selectionScore: placementScore,
      sourceAreaM2: sourceArea,
      sourceParcelAreaRatio: sourceArea / targetArea,
      sourceBuildingAdjustments: adjustments,
      templateBuildingCount: state.buildings.length,
      sourceTemplateIndexes: pieces.flatMap(({ piece }) => piece.buildings.map(() => piece.index)),
      sourceBuildingIndices: pieces.flatMap(({ piece }) => piece.buildings.map((_, i) => i)),
      compositeParts: pieces.map(({ piece, targetRing: ring }) => ({
        templateIndex: piece.index,
        targetRing: ring,
        sourceRing: piece.ring,
        scale: piece.scale,
        angle: piece.angle,
        translation: piece.translation,
        boundaryPenalty: piece.boundaryPenalty,
      })),
      boundaryPenalty: pieces.reduce(
        (sum, { piece, targetRing: ring }) => sum + (piece.boundaryPenalty * polygonArea(ring)) / targetArea,
        0,
      ),
      roadDirectionErrorDegrees: pieces.reduce(
        (sum, { piece, targetRing: ring }) => sum + (piece.roadDirectionErrorDegrees * polygonArea(ring)) / targetArea,
        0,
      ),
      splitPartCount: pieces.length,
      splitLevels: plan.splitLevels,
      splitChance,
      splitSimilarDirectCount: closeCount,
      splitKind: plan.kind ?? 'common-shape',
      seams: plan.seams ?? [],
      reservedRings: plan.reservedRings ?? [],
    });
  }

  return output;
}

function placeTemplateInternal(
  pack,
  targetRing,
  {
    roads = [],
    roadClearance = 0,
    random = Math.random,
    excludeTemplateIndexes = [],
    templateIndexes = null,
    allowSplit = true,
    qualityFirst = true,
    cacheCandidates = true,
    candidatesOnly = false,
    candidates = null,
    exhaustive = false,
    subdivisionPlans = null,
    compositionPlans = STREET_STRUCTURE_LIMITS.splitBeam,
  } = {},
) {
  ACTIVE_TARGET_RINGS.add(targetRing);
  try {
    if (candidates) return chooseTemplatePlacement(pack, targetRing, roads, roadClearance, random, candidates);
    const targetArea = polygonArea(targetRing);
    const legal = collectSourcePlacements(pack, targetRing, {
      matchingRoads: roads,
      constraintRoads: roads,
      sourceLimit: STREET_STRUCTURE_LIMITS.directSources,
      excludeTemplateIndexes,
      templateIndexes,
      cacheCandidates,
      exhaustive,
    });
    const first = legal[0],
      closeCount = legal.filter((item) => item.placementScore <= (first?.placementScore ?? 0) + 0.04).length;
    const scarcity = Math.exp(-closeCount / 5),
      need = clamp01(((first?.structureScore ?? 1) - 0.06) / 0.22);
    const laneFit = first ? Math.exp(-(first.lanePenalty ?? 1) * 8) * Math.exp(-first.structureScore * 2) : 0;
    const lanePrior = roads.length ? 0.92 - 0.65 * laneFit * laneFit : 0;
    const splitChance = first
      ? Math.min(0.98, Math.max(lanePrior, need * (0.35 + scarcity * 0.8) + scarcity * 0.12))
      : 1;
    const composites = [],
      recipes = [],
      overlaps = sourceOverlapChecker();
    if (allowSplit && (roads.length || Number(random()) < splitChance)) {
      let inspectedPieces = 0,
        successfulPlans = 0;
      subdivisionPlans ??= splitTargetRingIntoParts(targetRing, pack, roads, { random });
      for (const plan of subdivisionPlans) {
        const partRings = [...plan.rings].sort((a, b) => polygonArea(b) - polygonArea(a));
        if (inspectedPieces + partRings.length > STREET_STRUCTURE_LIMITS.splitMatchingPieces) continue;
        inspectedPieces += partRings.length;
        const pools = partRings.map((partRing) =>
          collectSourcePlacements(pack, partRing, {
            constraintRing: targetRing,
            constraintRoads: roads,
            sourceLimit: STREET_STRUCTURE_LIMITS.pieceSources,
            excludeTemplateIndexes,
            cacheCandidates,
            exhaustive,
          }),
        );
        const recipe = { plan, partRings, pools };
        recipes.push(recipe);
        if (pools.some((pool) => !pool.length)) continue;
        const made = composeRecipe(recipe, targetRing, random, excludeTemplateIndexes, overlaps, {
          splitChance,
          closeCount,
        });
        composites.push(...made);
        if (made.length && ++successfulPlans >= compositionPlans) break;
      }
    }
    if (!exhaustive && excludeTemplateIndexes.length && !legal.length && !composites.length)
      return placeTemplateInternal(pack, targetRing, {
        roads,
        roadClearance,
        random,
        excludeTemplateIndexes,
        templateIndexes,
        allowSplit,
        qualityFirst,
        cacheCandidates,
        candidatesOnly,
        exhaustive: true,
        subdivisionPlans,
        compositionPlans,
      });
    const choices = { legal, composites, splitChance, closeCount, recipes };
    return candidatesOnly ? choices : chooseTemplatePlacement(pack, targetRing, roads, roadClearance, random, choices);
  } finally {
    ACTIVE_TARGET_RINGS.delete(targetRing);
    OUTER_RING_GEOMETRY.delete(targetRing);
  }
}
export function placeTemplate(...args) {
  return withGeometryCache(() => placeTemplateInternal(...args));
}

// Keep the fitted source pools, not just the three winning combinations.
// New source exclusions usually need a cheap reassignment of these pools.
export function refreshTemplateCandidates(
  pack,
  targetRing,
  choices,
  { roads = [], excludeTemplateIndexes = [], random = Math.random, exhaustive = false } = {},
) {
  return withGeometryCache(() => {
    const excluded = new Set(excludeTemplateIndexes),
      legal = choices.legal.filter((p) => !excluded.has(p.index)),
      composites = [],
      overlaps = sourceOverlapChecker();
    let replacements = 0;
    for (const recipe of choices.recipes || []) {
      let pools = recipe.pools.map((pool) => pool.filter((p) => !excluded.has(p.index)));
      let made = pools.every((p) => p.length)
        ? composeRecipe({ ...recipe, pools }, targetRing, random, excludeTemplateIndexes, overlaps, choices)
        : [];
      if (!made.length) {
        const scarce = pools
          .map((pool, i) => ({ i, size: pool.length }))
          .sort((a, b) => a.size - b.size)
          .slice(0, 2);
        for (const { i } of scarce) {
          if (replacements++ >= 4) break;
          const more = collectSourcePlacements(pack, recipe.partRings[i], {
            constraintRing: targetRing,
            constraintRoads: roads,
            sourceLimit: STREET_STRUCTURE_LIMITS.pieceSources,
            excludeTemplateIndexes: [...excludeTemplateIndexes, ...recipe.pools[i].map((p) => p.index)],
            exhaustive,
          });
          pools[i] = [...pools[i], ...more];
          if (pools.every((p) => p.length))
            made = composeRecipe({ ...recipe, pools }, targetRing, random, excludeTemplateIndexes, overlaps, choices);
          if (made.length) break;
        }
      }
      composites.push(...made);
    }
    if (!legal.length && !composites.length)
      legal.push(
        ...collectSourcePlacements(pack, targetRing, {
          matchingRoads: roads,
          constraintRoads: roads,
          sourceLimit: STREET_STRUCTURE_LIMITS.directSources,
          excludeTemplateIndexes,
          exhaustive,
        }),
      );
    return { ...choices, legal, composites };
  });
}

function chooseTemplatePlacement(
  pack,
  targetRing,
  roads,
  roadClearance,
  random,
  { legal, composites, splitChance, closeCount },
) {
  // Normalize whole and composite families separately: forty whole-source
  // candidates must not outvote three lane-led plans merely by pool size.
  // Quality changes the prior continuously, without a lane-fit threshold.
  let splitSelectionProbability = 0;
  if (composites.length) {
    const directScore = legal[0]?.placementScore ?? Infinity,
      compositeScore = Math.min(...composites.map((item) => item.placementScore));
    const logOdds = Math.log(splitChance / Math.max(1e-9, 1 - splitChance)) + (directScore - compositeScore) * 14;
    splitSelectionProbability = legal.length ? 1 / (1 + Math.exp(-logOdds)) : 1;
  }
  const selectedPool = composites.length && Number(random()) < splitSelectionProbability ? composites : legal;
  const best = chooseWeighted(selectedPool.length ? selectedPool : composites, random);
  if (!best) throw new Error('No legal complete-source composition in the bounded road-structure search');
  if (!validateBuildingSet(best.buildings, targetRing, roads, roadClearance))
    throw new Error('Generated source buildings failed final geometry validation');
  const diagnostic = measureStreetAlignment(best.buildings, targetRing, roads);
  return {
    ...best,
    buildings: best.buildings.map((ring) => ring.map((point) => ({ ...point }))),
    targetRing,
    styleFamily: pack.styleFamily,
    matchingMetric: 'road-structure-v1',
    splitChance,
    splitSelectionProbability,
    streetAlignmentDegrees: diagnostic.meanDegrees,
  };
}

const EDGE_FRONTAGE_CACHE = new WeakMap();

const isEdgePrimaryBuilding = (building) => isPrimaryBuilding(building);

// The fringe has one fixed street frontage and a free back edge. Register a
// contiguous fragment of ONE real source block to that street, keeping each
// selected footprint and all relative positions rigid. A closed-block puzzle
// match would invent an equally important street behind the new settlement.
function placeEdgeTemplateInternal(
  pack,
  edgeTarget,
  {
    random = Math.random,
    candidatesOnly = false,
    candidates = null,
    acceptBuilding = null,
    excludeTemplateIndexes = [],
  } = {},
) {
  if (candidates) return chooseEdgePlacement(pack, edgeTarget, random, candidates);
  const targetRing = edgeTarget.ring;
  const stations = edgeTarget.frontage;
  if (!stations?.length) throw new Error('A city-edge placement requires extractEdgeTarget() frontage geometry');
  let descriptors = EDGE_FRONTAGE_CACHE.get(pack);
  if (!descriptors) {
    descriptors = candidateStatsForPack(pack).flatMap((candidate) => {
      // A city-edge neighbourhood needs a main building. Do not accidentally
      // select an allotment garden or a source's garage-only back row just
      // because those tiny footprints are easy to fit to any road bend.
      if (!candidate.template.buildings.some(isEdgePrimaryBuilding)) return [];
      let outline = simplifySplitCueRing(candidate.stats.ring).slice(0, -1);
      if (signedArea(closeRing(outline)) < 0) outline = outline.reverse();
      const entries = [];
      for (let start = 0; start < outline.length; start += 1) {
        const chain = [outline[start], outline[(start + 1) % outline.length]];
        const initial = Math.atan2(chain[1].y - chain[0].y, chain[1].x - chain[0].x);
        const add = () => {
          const a = chain[0],
            b = chain.at(-1),
            length = distance(a, b);
          if (length < 22) return;
          const sag =
            chain.reduce(
              (sum, p) => sum + ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / (length * length),
              0,
            ) / chain.length;
          entries.push({ ...candidate, a, b, length, chain: [...chain], sag });
        };
        add();
        // Gradual turns belong to one street frontage. A right-angle corner
        // ends the chain; no source building is bent to follow the road.
        for (let step = 2; step < Math.min(outline.length, 7); step += 1) {
          const p = outline[(start + step) % outline.length],
            previous = chain.at(-1);
          const direction = Math.atan2(p.y - previous.y, p.x - previous.x);
          const turn = Math.atan2(Math.sin(direction - initial), Math.cos(direction - initial));
          if (Math.abs(turn) > Math.PI * 0.3) break;
          chain.push(p);
          add();
        }
      }
      // Keep curved chains as well as long individual edges. Ranking only
      // the longest straight edges systematically missed curved source roads.
      const curved = entries
        .filter((d) => d.chain.length > 2)
        .sort((a, b) => b.length - a.length)
        .slice(0, 4);
      const straight = entries
        .filter((d) => d.chain.length === 2)
        .sort((a, b) => b.length - a.length)
        .slice(0, 4);
      return [...curved, ...straight];
    });
    EDGE_FRONTAGE_CACHE.set(pack, descriptors);
  }
  const unit = () => Math.max(0, Math.min(0.99999999, Number(random()) || 0));
  const desiredLength = edgeTarget.frontageLengthM;
  const desiredDepth = Math.max(...edgeTarget.depthProfile.map((p) => p.depth));
  const targetCenter = polygonCentroid(targetRing);
  const targetArea = polygonArea(targetRing);
  const sign = edgeTarget.normalSign;
  const frontageStart = sign > 0 ? stations[0].point : stations.at(-1).point;
  const frontageEnd = sign > 0 ? stations.at(-1).point : stations[0].point;
  const chordLength = distance(frontageStart, frontageEnd);
  const targetSag =
    stations.reduce(
      (sum, s) =>
        sum +
        ((frontageEnd.x - frontageStart.x) * (s.point.y - frontageStart.y) -
          (frontageEnd.y - frontageStart.y) * (s.point.x - frontageStart.x)) /
          Math.max(1, chordLength * chordLength),
      0,
    ) / stations.length;
  const excluded = new Set(excludeTemplateIndexes);
  const ranked = descriptors
    .filter((d) => !excluded.has(d.index))
    .map((d) => ({
      descriptor: d,
      score:
        Math.abs(Math.log(d.length / desiredLength)) * 0.75 +
        Math.abs(Math.log((d.stats.area + 1) / (targetArea + 1))) * 0.12 +
        Math.abs(d.sag - targetSag) * 3,
    }))
    .sort((a, b) => a.score - b.score);
  const shelf = ranked.slice(0, 72);
  const reservoir = ranked.slice(72, 288);
  for (let i = 0; i < 24 && reservoir.length; i += 1)
    shelf.push(reservoir.splice(Math.floor(unit() * reservoir.length), 1)[0]);
  const boundaryRoad = { points: stations.map((s) => s.point), widthM: edgeTarget.road.widthM };
  const roads = [...(edgeTarget.roads ?? []), boundaryRoad];
  const legal = [];
  for (const { descriptor: d, score } of shelf) {
    const sourceTangent = { x: (d.b.x - d.a.x) / d.length, y: (d.b.y - d.a.y) / d.length };
    const projectLocal = (p) => ({
      s: (p.x - d.a.x) * sourceTangent.x + (p.y - d.a.y) * sourceTangent.y,
      d: -(p.x - d.a.x) * sourceTangent.y + (p.y - d.a.y) * sourceTangent.x,
    });
    const frontCenters = d.stats.buildingRings
      .map(polygonCentroid)
      .map(projectLocal)
      .filter(
        (p) => p.d > 0 && p.d < desiredDepth && p.s > -desiredLength * 0.1 && p.s < d.length + desiredLength * 0.1,
      )
      .sort((a, b) => a.s - b.s);
    if (!frontCenters.length) continue;
    const anchorFractions = [0.5, 0.2 + unit() * 0.6];
    for (const fraction of anchorFractions) {
      const along = frontCenters[Math.floor(fraction * (frontCenters.length - 1))].s;
      let sourceAnchor = { x: d.a.x + along * sourceTangent.x, y: d.a.y + along * sourceTangent.y };
      let anchorTangent = sourceTangent;
      for (let i = 0; i < d.chain.length - 1; i += 1) {
        const a = d.chain[i],
          b = d.chain[i + 1],
          sa = projectLocal(a).s,
          sb = projectLocal(b).s;
        if (along < Math.min(sa, sb) || along > Math.max(sa, sb)) continue;
        const t = (along - sa) / (sb - sa || 1),
          length = distance(a, b);
        sourceAnchor = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        anchorTangent = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
        break;
      }
      const station = stations[Math.floor((0.4 + unit() * 0.2) * (stations.length - 1))];
      const targetTangent = { x: station.tangent.x * sign, y: station.tangent.y * sign };
      const angle = Math.atan2(targetTangent.y, targetTangent.x) - Math.atan2(anchorTangent.y, anchorTangent.x);
      const scale = Math.max(0.92, Math.min(1.08, desiredLength / Math.max(desiredLength * 0.8, d.length)));
      const sourceCenter = d.stats.ringCenter;
      const projectedAnchor = transformPoint(sourceAnchor, sourceCenter, targetCenter, scale, angle);
      const translation = { x: station.point.x - projectedAnchor.x, y: station.point.y - projectedAnchor.y };
      const transform = (ring) =>
        shiftRing(ringTransform(ring, sourceCenter, targetCenter, scale, angle), translation.x, translation.y);
      const selected = [];
      for (let i = 0; i < d.stats.buildingRings.length; i += 1) {
        const original = d.stats.buildingRings[i];
        const local = original.map(projectLocal);
        const building = transform(original);
        if (ringInside(targetRing, building) && (!acceptBuilding || acceptBuilding(building)))
          selected.push({ index: i, ring: building, local });
      }
      if (!selected.length) continue;
      if (!selected.some((b) => isEdgePrimaryBuilding(d.template.buildings[b.index]))) continue;
      const buildings = selected.map((b) => b.ring);
      if (!validateBuildingSet(buildings, targetRing, roads, 0)) continue;
      const footprintArea = buildings.reduce((sum, ring) => sum + polygonArea(ring), 0);
      const primaryFootprintShare =
        selected.reduce(
          (sum, b) => sum + (isEdgePrimaryBuilding(d.template.buildings[b.index]) ? polygonArea(b.ring) : 0),
          0,
        ) / footprintArea;
      const occupied = selected.flatMap((b) => b.local.map((p) => p.s));
      const occupiedLength = (Math.max(...occupied) - Math.min(...occupied)) * scale;
      const spanRatio = occupiedLength / desiredLength;
      if (footprintArea < 35 || spanRatio < 0.38) continue;
      const sourceBoundary = transform(d.stats.ring);
      const matchedFrontage = transform(d.chain);
      let frontageDistance = 0;
      let frontageAngle = 0;
      for (const targetStation of stations) {
        let nearest = null;
        for (let i = 0; i < matchedFrontage.length - 1; i += 1) {
          const a = matchedFrontage[i];
          const b = matchedFrontage[i + 1];
          const gap = distanceToSegment(targetStation.point, a, b);
          if (!nearest || gap < nearest.gap) nearest = { a, b, gap };
        }
        frontageDistance += nearest.gap / stations.length;
        frontageAngle +=
          axisDifference(
            Math.atan2(nearest.b.y - nearest.a.y, nearest.b.x - nearest.a.x),
            Math.atan2(targetStation.tangent.y, targetStation.tangent.x),
          ) / stations.length;
      }
      const backDepths = new Array(5).fill(0);
      for (const building of selected)
        for (const p of building.local) {
          const alongTarget = station.distance - stations[0].distance + (p.s - along) * scale * sign;
          const bin = Math.max(0, Math.min(4, Math.floor((alongTarget / desiredLength) * 5)));
          backDepths[bin] = Math.max(backDepths[bin], p.d * scale);
        }
      const occupiedDepths = backDepths.filter((value) => value > 0);
      const depthRatio = Math.max(...occupiedDepths) / desiredDepth;
      const depthVariation = (Math.max(...occupiedDepths) - Math.min(...occupiedDepths)) / desiredDepth;
      const fringeMorphologyPenalty =
        edgeTarget.shapeKind === 'road-ribbon'
          ? Math.abs(depthRatio - 0.5) * 0.2
          : Math.max(0, 0.68 - depthRatio) * 1.2 + Math.max(0, 0.18 - depthVariation) * 0.8;
      const scoreValue =
        score * 0.18 +
        Math.max(0, 0.78 - spanRatio) * 2.2 +
        Math.max(0, d.stats.coverage * 0.5 - footprintArea / targetArea) * 2 +
        (frontageDistance / desiredLength) * 3 +
        frontageAngle * 0.7 +
        fringeMorphologyPenalty;
      legal.push({
        ...d,
        score: scoreValue,
        placementScore: scoreValue,
        selectionScore: scoreValue,
        scale,
        angle,
        translation,
        ring: sourceBoundary,
        buildings,
        template: { ...d.template, buildings: selected.map((b) => d.template.buildings[b.index]) },
        templateBuildingCount: selected.length,
        sourceBuildingIndices: selected.map((b) => b.index),
        sourceBuildingAdjustments: [],
        boundaryPenalty: boundaryShapePenalty(
          d.stats.boundarySamples,
          sourceCenter,
          sampleRingByPerimeter(targetRing, 16),
          targetCenter,
          scale,
          angle,
          translation,
          d.stats.ring,
          targetRing,
        ),
        edgeSource: {
          templateIndex: d.index,
          buildingIndices: selected.map((b) => b.index),
          sourceCoverage: d.stats.coverage,
          sourceAreaM2: d.stats.area,
          occupiedFrontageRatio: spanRatio,
          frontageDistanceM: frontageDistance,
          frontageAngleDegrees: (frontageAngle * 180) / Math.PI,
          depthRatio,
          depthVariation,
          primaryFootprintShare,
          sourceBoundary: d.chain,
        },
      });
    }
  }
  if (candidatesOnly && !legal.length) return [];
  if (!legal.length)
    throw new Error(
      'No intact source-block fragment fits this city-edge frontage; choose a longer road or a deeper patch',
    );
  legal.sort((a, b) => a.score - b.score);
  const bySource = new Map();
  for (const candidate of legal) if (!bySource.has(candidate.index)) bySource.set(candidate.index, candidate);
  const pool = [...bySource.values()].slice(0, 48);
  return candidatesOnly ? pool : chooseEdgePlacement(pack, edgeTarget, random, pool);
}
function chooseEdgePlacement(pack, edgeTarget, random, pool) {
  const unit = () => Math.max(0, Math.min(0.99999999, Number(random()) || 0)),
    targetRing = edgeTarget.ring;
  const weights = pool.map((p) => Math.exp(-(p.score - pool[0].score) * 7));
  let cursor = unit() * weights.reduce((a, b) => a + b, 0);
  let selected = pool.at(-1);
  for (let i = 0; i < pool.length; i += 1) {
    cursor -= weights[i];
    if (cursor <= 0) {
      selected = pool[i];
      break;
    }
  }
  return {
    ...selected,
    targetRing,
    styleFamily: pack.styleFamily,
    mode: 'city-edge-source-fragment',
    edgeCandidateCount: pool.length,
  };
}

// Direct OFMP write path. It preserves the user's existing OFMP features and
// adds generated buildings in place. Optional boundary/interior line output is
// used only by the geometry regression fixtures; normal runtime calls leave
// the project's own roads untouched.
export function addGeneratedBuildingsToOfmpProject(
  project,
  placed,
  {
    name = project.name,
    includeTarget = false,
    targetCategory = 'residential',
    targetTags = null,
    targetRing = placed.targetRing,
    includeBoundaryRoads = false,
    outerRing = null,
    boundaryRing = null,
    boundaryWidths = null,
    boundaryRoadWidth = null,
    boundaryCategory = 'street',
    interiorRoads = [],
  } = {},
) {
  const output = clone(project);
  output.name = name;
  // Current OFMP saves layer paint in the project, rather than relying on a
  // global catalog paint table. Older road-only saves often have no building
  // layer yet; initialize its neutral OSM appearance without replacing any
  // paint the caller has already authored.
  output.styles = {
    ...(output.styles ?? {}),
    building: {
      color: '#d9d0c9',
      edgeColor: '#aa9f96',
      opacity: 1,
      ...(output.styles?.building ?? {}),
    },
  };
  output.nodes = { ...(project.nodes ?? {}) };
  output.features = [...(project.features ?? [])];
  output.references = clone(project.references ?? []);
  output.relations = clone(project.relations ?? []);
  const usedIds = new Set(Object.keys(output.nodes));
  const usedFeatureIds = new Set(output.features.map((feature) => feature.id).filter(Boolean));
  let nodeIndex = 0;
  const uniqueNodeId = (prefix) => {
    let id;
    do {
      id = `${prefix}-${nodeIndex++}`;
    } while (usedIds.has(id));
    usedIds.add(id);
    return id;
  };
  const addRing = (ring) =>
    ring.map((point) => {
      const id = uniqueNodeId('building-generator-node');
      output.nodes[id] = { x: Number(point.x), y: Number(point.y) };
      return id;
    });
  const uniqueFeatureId = (preferred) => {
    let id = preferred;
    let suffix = 1;
    while (usedFeatureIds.has(id)) id = `${preferred}-${suffix++}`;
    usedFeatureIds.add(id);
    return id;
  };
  if (includeTarget && targetRing?.length >= 4) {
    output.features.push({
      id: uniqueFeatureId('building-generator-target'),
      category: targetCategory,
      geometry: 'polygon',
      nodes: addRing(targetRing),
      name: '生成目标地块',
      level: 0,
      structure: 'ground',
      style: {},
      properties: {},
      tags: { landuse: targetCategory, ...(targetTags ?? {}) },
      extensions: { buildingGenerator: { role: 'target-buildable-ring' } },
    });
  }
  if (includeBoundaryRoads) {
    const roadRing = boundaryRing ?? outerRing;
    const addRoad = (points, widthM, category, role, nameForRoad, cap = 'butt') => {
      if (!Array.isArray(points) || points.length < 2 || !Number.isFinite(Number(widthM)) || Number(widthM) <= 0)
        return;
      const startId = uniqueNodeId(`${role}-start`);
      const endId = uniqueNodeId(`${role}-end`);
      output.nodes[startId] = { x: Number(points[0].x), y: Number(points[0].y) };
      output.nodes[endId] = { x: Number(points[1].x), y: Number(points[1].y) };
      output.features.push({
        id: uniqueFeatureId(`building-generator-${role}`),
        category,
        geometry: 'line',
        nodes: [startId, endId],
        name: nameForRoad,
        level: 0,
        structure: 'ground',
        style: { widthM: Number(widthM), startCap: cap, endCap: cap },
        properties: { oneway: 'no' },
        tags: { highway: category },
        extensions: { buildingGenerator: { role, widthM: Number(widthM) } },
      });
    };
    const closedRoadRing = roadRing ? closeRing(roadRing) : [];
    for (let index = 0; index < closedRoadRing.length - 1; index += 1) {
      const widthM = Number(boundaryWidths?.[index]) || Number(boundaryRoadWidth);
      addRoad(
        [closedRoadRing[index], closedRoadRing[index + 1]],
        widthM,
        boundaryCategory,
        `boundary-road-${index}`,
        '测试边界道路',
      );
    }
    for (let roadIndex = 0; roadIndex < interiorRoads.length; roadIndex += 1) {
      const road = interiorRoads[roadIndex];
      const points = road.points ?? [];
      for (let pointIndex = 0; pointIndex < points.length - 1; pointIndex += 1) {
        addRoad(
          [points[pointIndex], points[pointIndex + 1]],
          Number(road.widthM),
          road.category ?? 'street',
          `interior-road-${roadIndex}-${pointIndex}`,
          '测试内部巷道',
          'round',
        );
      }
    }
  }
  for (let index = 0; index < placed.buildings.length; index += 1) {
    const sourceBuilding = placed.template?.buildings?.[index];
    const sourceTemplateIndex = placed.sourceTemplateIndexes?.[index] ?? placed.index ?? null;
    const sourceBuildingIndex = placed.sourceBuildingIndices?.[index] ?? index;
    output.features.push({
      id: uniqueFeatureId(`building-generator-${placed.styleFamily ?? 'fill'}-${index}`),
      category: 'building',
      geometry: 'polygon',
      nodes: addRing(placed.buildings[index]),
      name: '',
      level: 0,
      structure: 'ground',
      style: {},
      properties: {},
      tags: { ...(sourceBuilding?.tags ?? { building: 'yes' }) },
      extensions: {
        buildingGenerator: {
          role: 'generated-building',
          sourceTemplateIndex,
          sourceBuildingIndex,
          sourceStyle: placed.styleFamily ?? null,
          sourceOsmId: sourceBuilding?.osm_id ?? null,
          sourceBuildingAdjustment:
            (placed.sourceBuildingAdjustments ?? []).find((item) => item.buildingIndex === index) ?? null,
        },
      },
    });
  }
  return output;
}

export function createSeededRandom(seed) {
  let state = 2166136261;
  for (const character of String(seed)) state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate directly into an OFMP project object.  `seed` is optional: an
 * omitted seed gets a new UUID so repeated interactive calls vary; passing a
 * seed makes a placement exactly reproducible for a regression test.
 */
export function generateOfmpProject({
  project,
  pack,
  targetRing,
  edgeTarget = null,
  roads = [],
  roadClearance = 0,
  seed = null,
  allowSplit = true,
  includeTarget = false,
  name = project.name,
  targetCategory = 'residential',
  targetTags = null,
  excludeTemplateIndexes = [],
  qualityFirst = true,
} = {}) {
  targetRing ??= edgeTarget?.ring;
  if (!project || !pack || !Array.isArray(targetRing) || targetRing.length < 4)
    throw new Error('project, pack and targetRing are required');
  const runSeed = seed ?? `run-${randomUUID()}`;
  const placed = edgeTarget
    ? placeEdgeTemplate(pack, edgeTarget, { random: createSeededRandom(runSeed) })
    : placeTemplate(pack, targetRing, {
        roads,
        roadClearance,
        random: createSeededRandom(runSeed),
        excludeTemplateIndexes,
        qualityFirst,
        allowSplit,
        cacheCandidates: seed == null,
      });
  const output = addGeneratedBuildingsToOfmpProject(project, placed, {
    name,
    includeTarget,
    targetCategory,
    targetTags,
    targetRing,
  });
  output.extensions = {
    ...(output.extensions ?? {}),
    buildingGenerator: {
      ...(output.extensions?.buildingGenerator ?? {}),
      mode: 'ofmp-direct',
      placementMode: placed.mode ?? 'closed-block',
      seed: runSeed,
      style: pack.styleFamily,
      sourceTemplateIndex: placed.index,
      generatedBuildings: placed.buildings.length,
      edgeSource: placed.edgeSource ?? null,
    },
  };
  return { project: output, placed, seed: runSeed };
}

export function rectangleRing(width, height, origin = { x: 0, y: 0 }) {
  return [
    { x: origin.x, y: origin.y },
    { x: origin.x + width, y: origin.y },
    { x: origin.x + width, y: origin.y + height },
    { x: origin.x, y: origin.y + height },
    { x: origin.x, y: origin.y },
  ];
}

export async function readOfmp(filePath) {
  const fs = await import('node:fs/promises');
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

export async function readPack(filePath, { prepare = true } = {}) {
  const [fs, { decodeBlockPack }] = await Promise.all([import('node:fs/promises'), import('./binary-pack.mjs')]);
  const pack = decodeBlockPack(await fs.readFile(filePath));
  return prepare ? preparePack(pack) : pack;
}

export function summarizePlacement(placed, targetRing, roads, setback) {
  const targetArea = polygonArea(targetRing);
  const footprintArea = placed.buildings.reduce((sum, ring) => sum + polygonArea(ring), 0);
  const transformedSourceArea =
    placed.sourceAreaM2 ?? (placed.stats?.area ?? 0) * (placed.scale ?? 1) * (placed.scale ?? 1);
  const transformedBuildingPoints = placed.buildings.flat();
  const transformedBuildingBox = transformedBuildingPoints.length ? bbox(transformedBuildingPoints) : null;
  const transformedEnvelopeArea = transformedBuildingBox
    ? Math.max(
        0,
        (transformedBuildingBox.maxX - transformedBuildingBox.minX) *
          (transformedBuildingBox.maxY - transformedBuildingBox.minY),
      )
    : 0;
  const sourceParcelAreaRatio = transformedSourceArea / Math.max(0.01, targetArea);
  const sourceCoverage = Number(placed.stats?.coverage ?? 0);
  const coverageToSourceRatio = footprintArea / Math.max(0.01, targetArea * sourceCoverage);
  const deadEndTarget = targetDeadEndCount(roads) > 0;
  const requiresSeparation =
    sourceParcelAreaRatio < 0.6 ||
    (deadEndTarget && ((placed.culDeSacPenalty ?? 0) > 0.82 || sourceParcelAreaRatio < 0.7));
  return {
    matchingMetric: placed.matchingMetric ?? 'boundary-geometry',
    streetStructureScore: Number.isFinite(placed.structureScore) ? Number(placed.structureScore.toFixed(5)) : null,
    streetAlignmentDegrees:
      placed.streetAlignmentDegrees == null ? null : Number(placed.streetAlignmentDegrees.toFixed(3)),
    streetFrontageSupportPenalty: Number.isFinite(placed.frontageSupportPenalty)
      ? Number(placed.frontageSupportPenalty.toFixed(5))
      : null,
    styleFamily: placed.styleFamily,
    placementMode: placed.mode ?? 'closed-block',
    edgeSource: placed.edgeSource ?? null,
    edgeCandidateCount: placed.edgeCandidateCount ?? null,
    templateIndex: placed.index,
    templateBuildingCount: placed.templateBuildingCount ?? placed.template.buildings.length,
    placedBuildingCount: placed.buildings.length,
    targetAreaM2: Number(targetArea.toFixed(2)),
    sourceParcelAreaM2: Number(transformedSourceArea.toFixed(2)),
    sourceParcelAreaRatio: Number(sourceParcelAreaRatio.toFixed(5)),
    footprintAreaM2: Number(footprintArea.toFixed(2)),
    coverage: Number((footprintArea / Math.max(0.01, targetArea)).toFixed(5)),
    sourceCoverage: Number(sourceCoverage.toFixed(5)),
    coverageToSourceRatio: Number(coverageToSourceRatio.toFixed(5)),
    buildingEnvelopeCoverage: Number((transformedEnvelopeArea / Math.max(0.01, targetArea)).toFixed(5)),
    sourceBuildingAdjustments: placed.sourceBuildingAdjustments ?? [],
    requiresSeparation,
    scale: Number(placed.scale.toFixed(5)),
    rotationDegrees: Number(((placed.angle * 180) / Math.PI).toFixed(3)),
    targetDominantAngleDegrees: Number(((dominantRingAngle(targetRing) * 180) / Math.PI).toFixed(3)),
    sourceDominantAngleDegrees: Number((((placed.stats?.dominantAngle ?? 0) * 180) / Math.PI).toFixed(3)),
    sourceSelectionScore: Number((placed.selectionScore ?? placed.score).toFixed(5)),
    placementScore: Number((placed.placementScore ?? placed.score).toFixed(5)),
    boundaryPenalty: Number((placed.boundaryPenalty ?? 0).toFixed(5)),
    splitAxis: placed.splitAxis ?? null,
    splitFraction: placed.splitFraction ?? null,
    splitFractions: placed.splitFractions ?? null,
    splitPartCount: placed.splitPartCount ?? (placed.compositeParts?.length || null),
    splitLevels: placed.splitLevels ?? [],
    splitSimilarDirectCount: placed.splitSimilarDirectCount ?? null,
    splitChance: placed.splitChance == null ? null : Number(placed.splitChance.toFixed(5)),
    splitCommonness: placed.splitCommonness == null ? null : Number(placed.splitCommonness.toFixed(5)),
    splitSimplicity: placed.splitSimplicity == null ? null : Number(placed.splitSimplicity.toFixed(5)),
    sourceTemplateIndexes: placed.sourceTemplateIndexes ?? (Number.isInteger(placed.index) ? [placed.index] : []),
    compositeParts: (placed.compositeParts ?? []).map((part) => ({
      templateIndex: part.templateIndex,
      targetRing: part.targetRing,
      sourceRing: part.sourceRing,
      scale: Number((part.scale ?? 1).toFixed(5)),
      rotationDegrees: Number((((part.angle ?? 0) * 180) / Math.PI).toFixed(3)),
      translation: part.translation ?? { x: 0, y: 0 },
      boundaryPenalty: Number((part.boundaryPenalty ?? 0).toFixed(5)),
    })),
    sourceDeadEndCount: placed.stats?.deadEnds?.length ?? placed.templateStats?.deadEnds?.length ?? 0,
    targetDeadEndCount: targetDeadEndCount(roads),
    culDeSacFitPenalty: Number((placed.culDeSacPenalty ?? 0).toFixed(5)),
    translationM: placed.translation
      ? {
          x: Number(placed.translation.x.toFixed(3)),
          y: Number(placed.translation.y.toFixed(3)),
        }
      : { x: 0, y: 0 },
    roadCount: roads.length,
    innerSetbackM: setback,
  };
}

export async function writeOfmp(filePath, project) {
  const [fs, path] = await Promise.all([import('node:fs/promises'), import('node:path')]);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(project)}\n`, 'utf8');
}

export function placeEdgeTemplate(...args) {
  return withGeometryCache(() => placeEdgeTemplateInternal(...args));
}
