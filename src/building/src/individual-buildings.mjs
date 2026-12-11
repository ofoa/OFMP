import { planAreaBuildings } from './area-buildings.mjs';
import { planStreetRow } from './row-buildings.mjs';
import { matchGapBuilding } from './gap-matcher.mjs';
import { prepareRing, pointInPreparedRing, nearbySegments } from './prepared-ring.mjs';
import { sourceBuildings, sourceProfile, rowSourceBuildings } from './source-buildings.mjs';
import { polygonArea, polygonCentroid } from './geometry.mjs';
import { clip, polygon, points, area, contains, lineBuffer, offset, pointDistance } from './parcel-geometry.mjs';
import {sameBuildingFootprint}from './footprint-identity.mjs';
const boxOf = (ring) => ({
  minX: Math.min(...ring.map((p) => p.x)),
  minY: Math.min(...ring.map((p) => p.y)),
  maxX: Math.max(...ring.map((p) => p.x)),
  maxY: Math.max(...ring.map((p) => p.y)),
});
const intersects = (a, b) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
const unit = (random) => Math.max(0, Math.min(0.999999999, Number(random()) || 0));
function nearbyRoadAxis(point, roads) {
  let nearest = Infinity, axis = 0;
  for (const road of roads) {
    if (road.role && !['road', 'path'].includes(road.role)) continue;
    const radius = Math.max(0, Number(road.widthM) || 0) / 2;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      if (a.x === b.x && a.y === b.y) continue;
      const distance = Math.max(0, pointDistance(point, a, b) - radius);
      if (distance >= nearest) continue;
      nearest = distance;
      axis = (Math.atan2(b.y - a.y, b.x - a.x) + Math.PI) % Math.PI;
    }
  }
  return axis;
}
const withoutUsedSources = (pool, indexes = []) => {
  if (!indexes.length) return pool;
  const excluded = new Set(indexes);
  return pool.filter((source) => !excluded.has(source.template));
};
const square = (q, r) =>
  polygon([
    [
      { x: q.x - r, y: q.y - r },
      { x: q.x + r, y: q.y - r },
      { x: q.x + r, y: q.y + r },
      { x: q.x - r, y: q.y + r },
    ],
  ]);
export function buildingEnvironment({
  available,
  point,
  roads = [],
  obstacles = [],
  roadClearance = 2,
  pathClearance = 0.5,
  buildingGap = 3,
  windowBounds = null,
} = {}) {
  let hard = available || [square(point, 150)],
    soft;
  if (obstacles.length) hard = clip.difference(hard, obstacles);
  const physical = [],
    clearance = [];
  for (const road of roads) {
    const radius = Math.max(road.role === 'admin' ? 0.15 : 0, Number(road.widthM || 0) / 2),
      extra = road.role === 'path' ? pathClearance : road.role === 'admin' ? 0 : roadClearance;
    physical.push(...lineBuffer(road.points, radius,road));
    clearance.push(...lineBuffer(road.points, radius + extra,road));
  }
  if (physical.length) hard = clip.difference(hard, physical);
  soft = clearance.length ? clip.difference(hard, clearance) : hard;
  if (obstacles.length && buildingGap > 0) soft = clip.difference(soft, offset(obstacles, buildingGap));
  const prepared = (g) =>
      points(g).map((r) => ({
        rings: r,
        box: boxOf(r[0]),
        outer: prepareRing(r[0]),
        holes: r.slice(1).map(prepareRing),
      })),
    hardParts = prepared(hard),
    softParts = prepared(soft),
    placed = [];
  const insideHole = (q, h) =>
    pointInPreparedRing(q, h) &&
    !nearbySegments(h, { minX: q.x - 1e-6, maxX: q.x + 1e-6, minY: q.y - 1e-6, maxY: q.y + 1e-6 }).some(
      ({ a, b }) => pointDistance(q, a, b) < 1e-6,
    );
  function fits(ring, strict = true) {
    const box = boxOf(ring),
      parts = strict ? softParts : hardParts;
    if (
      !parts.some(
        (p) =>
          box.minX >= p.box.minX - 0.002 &&
          box.maxX <= p.box.maxX + 0.002 &&
          box.minY >= p.box.minY - 0.002 &&
          box.maxY <= p.box.maxY + 0.002 &&
          ring.every((q) => pointInPreparedRing(q, p.outer) && !p.holes.some((h) => insideHole(q, h))),
      )
    )
      return false;
    const shape = polygon([ring]);
    if (placed.some((p) => intersects(box, p.box) && area(clip.intersection([shape], p.shape)) > 0.001)) return false;
    return area(clip.difference([shape], strict ? soft : hard)) < 0.003;
  }
  return {
    hard,
    windowBounds,
    parts: hardParts,
    soft,
    roads,
    placed,
    contains: (q) => hardParts.some((p) => contains(p.rings, q)),
    fits,
    add(ring) {
      const shape = offset([polygon([ring])], buildingGap);
      placed.push({ shape, box: boxOf(points(shape).flat(2)) });
    },
  };
}
export function generateSingleBuilding(
  pack,
  {
    point,
    available,
    roads = [],
    obstacles = [],
    environment = null,
    random = Math.random,
    averageArea = null,
    areaBounds = null,
    sizeRandomness = 0.35,
    preferredShape = null,
    similarity = 0.7,
    facingAngle = null,
    maxShift = 10,
    strict = false,
    allowShrink = true,
    centeringFallback = true,
    sourceChoice = null,
    fitGap = true,
    ...settings
  } = {},
) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error('生成建筑需要有效的位置');
  const baseEnv = environment || buildingEnvironment({ point, available, roads, obstacles, ...settings });
  if (!baseEnv.contains(point)) return null;
  const env = settings.excludeFootprints?.length ? {
    ...baseEnv,
    fits: (ring, strict) => baseEnv.fits(ring, strict) &&
      !settings.excludeFootprints.some((previous) => sameBuildingFootprint(ring, previous)),
  } : baseEnv;
  const sourceKey = (source) => `${source.template}:${source.building}`;
  const excluded = new Set((settings.excludeSources || []).map(sourceKey));
  const preferred = new Set((settings.preferUnseenSources || []).map(sourceKey));
  const pool = withoutUsedSources(sourceBuildings(pack), settings.excludeTemplateIndexes)
    .filter((source) => !excluded.has(sourceKey(source)));
  if (!pool.length) return null;
  const fresh = preferred.size ? pool.filter((source) => !preferred.has(sourceKey(source))) : pool;
  const pools = fresh.length && fresh.length < pool.length
    ? [fresh, pool.filter((source) => preferred.has(sourceKey(source)))] : [pool];
  const typical = pool[Math.floor(pool.length * 0.45)].area;
  if (fitGap && !sourceChoice && facingAngle === null) {
    const matchOptions = {
      targetArea: areaBounds ? averageArea : null,
      minimumArea: areaBounds?.min ?? 0,
      maximumArea: areaBounds?.max ?? Infinity,
      typicalArea: typical,
      maxShift,
      strict,
    };
    const matched = matchGapBuilding(pools, env, point, random, matchOptions);
    if (matched) return matched;
  }

  const heading = facingAngle === null ? nearbyRoadAxis(point, env.roads || roads) : null;
  const desired = Math.max(12, (averageArea || typical) * Math.exp((unit(random) - 0.5) * sizeRandomness * 2));
  const anchors = [point];
  if (maxShift > 0) {
    for (const distance of [1, 2, 4, 7, 10].filter((value) => value <= maxShift))
      for (let step = 0; step < 8; step++) {
        const angle = step * Math.PI / 4;
        anchors.push({ x: point.x + distance * Math.cos(angle), y: point.y + distance * Math.sin(angle) });
      }
    if (centeringFallback) {
      const component = points(env.hard).find((rings) => contains(rings, point));
      const local = component && clip.intersection([polygon(component)], [square(point, maxShift)]);
      if (local?.length)
        for (const radius of [2.5, 1.5, 0])
          for (const rings of points(radius ? offset(local, -radius) : local)) {
            const anchor = polygonCentroid(rings[0]);
            if (Math.hypot(anchor.x - point.x, anchor.y - point.y) <= maxShift && env.contains(anchor))
              anchors.push(anchor);
          }
    }
  }
  for (const candidates of pools) {
    const ranked = candidates.map((source) => ({
      source,
      score: Math.abs(Math.log(source.area / desired)) * 0.7 +
        (preferredShape ? similarity * (Math.abs(Math.log(source.aspect / preferredShape.aspect)) +
          Math.abs(source.fill - preferredShape.fill)) * 0.8 : 0) -
        Math.log(Math.max(0.0001, unit(random))) * 0.09,
    })).sort((a, b) => a.score - b.score);
    const choices = sourceChoice ? [sourceChoice] :
      [...new Set([...ranked.slice(0, 180).map(({ source }) => source), ...candidates.slice(0, 32)])];
    for (const relaxed of strict ? [false] : [false, true])
      for (const factor of allowShrink ? [1, 0.92, 0.8, 0.65, 0.5, 0.4, 0.3, null] : [1])
        for (const source of choices) {
          const scale = areaBounds && averageArea
            ? Math.sqrt(averageArea / source.area) * (factor ?? 0.3)
            : factor ?? Math.max(Math.sqrt(9 / source.area), 2 / Math.min(source.width, source.height));
          const footprintArea = source.area * scale * scale;
          if (footprintArea < Math.max(9, areaBounds?.min ?? 0) || footprintArea > (areaBounds?.max ?? Infinity))
            continue;
          const angle = facingAngle === null ? heading - source.axis : facingAngle - source.frontAngle;
          const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
          const local = source.ring.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
          for (const anchor of anchors) {
            const ring = local.map((p) => ({ x: anchor.x + p.x, y: anchor.y + p.y }));
            if (env.fits(ring, !relaxed))
              return {
                ring, source: { template: source.template, building: source.building, tags: { ...source.tags } },
                shape: source, scale, angle, clearanceRelaxed: relaxed,
              };
          }
        }
  }
  return null;
}
export function generateBuildingsAlongLine(pack, line, { houseGap = 4, ...settings } = {}) {
  if (line.length < 2) return { buildings: [], source: [], placements: [] };
  const pool = withoutUsedSources(rowSourceBuildings(pack), settings.excludeTemplateIndexes);
  if (!pool.length) return { buildings: [], source: [], placements: [] };
  const env = buildingEnvironment({ point: line[0], buildingGap: houseGap, ...settings });
  return planStreetRow(pool, line, env, { houseGap, adaptToSpace: true, ...settings });
}
export function generateBuildingsInArea(pack, { available, point, houseGap = 3, ...settings } = {}) {
  const pool = withoutUsedSources(sourceBuildings(pack), settings.excludeTemplateIndexes);
  if (!pool.length) return { buildings: [], source: [] };
  const env = buildingEnvironment({
    available,
    point,
    buildingGap: String(pack.styleFamily || '').includes('commercial') ? Math.min(0.6, houseGap) : houseGap,
    ...settings,
  });
  return planAreaBuildings(pool, sourceProfile(pack), pack, available, point, env, { houseGap, ...settings });
}
