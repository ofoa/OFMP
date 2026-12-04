import { osmTagObject, domainBag, domainValueObject } from "../entities/tag-keys.js";
import {
  pointInPolygon,
  polygonArea,
  bounds,
  nearestOnPoints,
} from "../geometry/line-math.js";
import { BoundsIndex } from "../render/bounds-index.js";
import { projection, segmentDistanceSquared } from "./segment.js";
import {
  frontageIndex,
  buildingFrontages,
  clearFrontageSegment,
} from "./frontage-geometry.js";
const ringIndexes = new WeakMap();
function insideRing(ring, p) {
  if (ring.length <= 64) return pointInPolygon(p, ring);
  let prepared = ringIndexes.get(ring);
  if (!prepared) {
    const index = new BoundsIndex();
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (a.y === b.y) continue;
      // Index by y first so a horizontal ray examines only the edges it crosses.
      index.insert({ a, b }, { x: Math.min(a.y, b.y), x2: Math.max(a.y, b.y),
        y: Math.min(a.x, b.x), y2: Math.max(a.x, b.x) });
    }
    prepared = { index, box: bounds(ring) };
    ringIndexes.set(ring, prepared);
  }
  const { index, box } = prepared;
  if (p.x < box.x || p.x >= box.x2 || p.y < box.y || p.y >= box.y2) return false;
  let hit = false;
  for (const { a, b } of index.query({ x: p.y, x2: p.y, y: p.x, y2: box.x2 }))
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      hit = !hit;
  return hit;
}
export function inside(rings, p) {
  if (!rings?.[0]?.length || !insideRing(rings[0], p)) return false;
  for (let i = 1; i < rings.length; i++) if (insideRing(rings[i], p)) return false;
  return true;
}
export const area = (rings) =>
  Math.max(
    0,
    polygonArea(rings[0]) -
      rings.slice(1).reduce((n, r) => n + polygonArea(r), 0),
  );
export function hostPoint(rings) {
  const box = bounds(rings[0]),
    center = { x: (box.x + box.x2) / 2, y: (box.y + box.y2) / 2 };
  if (inside(rings, center)) return center;
  const ys = [...new Set(rings.flat().map((p) => p.y))].sort((a, b) => a - b);
  const gaps = ys
    .slice(1)
    .map((y, i) => ({
      y: (y + ys[i]) / 2,
      d: Math.abs((y + ys[i]) / 2 - center.y),
    }))
    .sort((a, b) => a.d - b.d);
  for (const { y } of gaps) {
    const xs = [];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if (a.y > y !== b.y > y)
          xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
      }
    xs.sort((a, b) => a - b);
    let chosen = null;
    for (let i = 1; i < xs.length; i += 2)
      if (!chosen || xs[i] - xs[i - 1] > chosen.width)
        chosen = { x: (xs[i] + xs[i - 1]) / 2, y, width: xs[i] - xs[i - 1] };
    if (chosen?.width > 0) return { x: chosen.x, y };
  }
  return center;
}
export const roadClass = (id) =>
  id === "street" ? "residential" : id.replace(/_link$/, "");
export const motorClasses = new Set([
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
]);
export const roadRank = new Map([...motorClasses].map((id, i) => [id, i]));
export const roadDirection = (f) =>
  ["yes", "1", "true", 1, true].includes(f.oneway)
    ? 1
    : ["-1", -1].includes(f.oneway)
      ? -1
      : 0;
export function buildingUse(f) {
  if (f.hostUse) return f.hostUse;
  const t = { ...osmTagObject(f.tags), ...domainValueObject(domainBag(f)) },
    b =
      t.building ||
      { house: "house", apartments: "apartments", warehouse: "warehouse" }[
        f.category
      ] ||
      f.category?.replace(/^building_/, "") ||
      "yes";
  if (
    t.shop === "mall" ||
    b === "mall" ||
    (f.category === "building_retail" && !t.shop)
  )
    return "mall";
  if (t.shop === "department_store") return "department_store";
  if (t.shop === "supermarket" || b === "supermarket") return "supermarket";
  if (["hotel", "hostel"].includes(t.tourism) || b === "hotel") return "hotel";
  if (t.amenity === "bank") return "bank";
  if (t.shop || ["retail", "supermarket", "kiosk"].includes(b)) return "retail";
  if (b === "commercial") return "commercial";
  if (t.office || b === "office") return "office";
  if (
    [
      "apartments",
      "house",
      "residential",
      "detached",
      "terrace",
      "dormitory",
      "semidetached_house",
    ].includes(b)
  )
    return "housing";
  if (
    [
      "industrial",
      "warehouse",
      "service",
      "garage",
      "garages",
      "shed",
    ].includes(b)
  )
    return "industrial";
  if (
    [
      "school",
      "university",
      "hospital",
      "religious",
      "church",
      "civic",
      "government",
      "train_station",
      "transportation",
    ].includes(b)
  )
    return "public";
  return "generic";
}
const cache = new WeakMap();
export function preparedContext(snapshot) {
  if (cache.has(snapshot)) return cache.get(snapshot);
  const roadIndex = new BoundsIndex(),
    roadDeckIndex = new BoundsIndex(),
    markerIndex = new BoundsIndex(),
    landIndex = new BoundsIndex(),
    buildingIndex = new BoundsIndex(),
    obstacleIndex = new BoundsIndex(),
    roads = [],
    buildings = [];
  for (const facility of snapshot.facilities || [])
    markerIndex.insert(facility, {
      x: facility.point.x,
      y: facility.point.y,
      x2: facility.point.x,
      y2: facility.point.y,
    });
  for (const f of snapshot.features) {
    if (
      f.role === "land" &&
      ["commercial", "retail", "residential", "industrial"].includes(f.category)
    )
      landIndex.insert(f, bounds(f.rings[0]));
    if (f.role === "road" && f.geometry === "line")
      for (let i = 1; i < f.rings[0].length; i++)
        if ((f.kinds?.[i - 1] || "ground") === "ground") {
          const a = f.rings[0][i - 1],
            b = f.rings[0][i],
            radius = (f.widthM || 0) / 2;
          roadDeckIndex.insert({ a, b, radius }, bounds([a, b], radius));
        }
    if (f.role === "building" && f.geometry === "polygon") {
      const b = { feature: f, box: bounds(f.rings[0]), area: area(f.rings) };
      buildings.push(b);
      buildingIndex.insert(b, b.box);
    }
    if (["water", "waterLine", "rail"].includes(f.role)) {
      if (f.geometry === "polygon") obstacleIndex.insert(f, bounds(f.rings[0]));
      else
        for (let i = 1; i < f.rings[0].length; i++) {
          const rings = [[f.rings[0][i - 1], f.rings[0][i]]];
          obstacleIndex.insert(
            { ...f, rings },
            bounds(rings[0], (f.widthM || 0) / 2),
          );
        }
    }
    if (
      f.role !== "road" ||
      f.geometry !== "line" ||
      !motorClasses.has(roadClass(f.category))
    )
      continue;
    for (let i = 1; i < f.rings[0].length; i++) {
      if ((f.kinds?.[i - 1] || "ground") !== "ground") continue;
      const a = f.rings[0][i - 1],
        b = f.rings[0][i];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-8) continue;
      const s = { a, b, feature: f, level: f.levels?.[i - 1] ?? f.level ?? 0 };
      roads.push(s);
      roadIndex.insert(s, bounds([a, b]));
    }
  }
  const nearestRoad = (p) => {
    if (!roads.length) return null;
    const best = roadIndex.nearest(p, (s) => segmentDistanceSquared(s, p));
    if (!best) return null;
    const segment = best.item,
      q = projection(segment, p),
      dx = segment.b.x - segment.a.x,
      dy = segment.b.y - segment.a.y,
      length = Math.hypot(dx, dy);
    return {
      ...q,
      d: Math.sqrt(q.d2),
      ux: dx / length,
      uy: dy / length,
      segment,
    };
  };
  const islands = new BoundsIndex();
  for (const f of snapshot.features)
    if (f.role === 'island' && f.geometry === 'polygon')
      islands.insert({ rings: f.rings, area: area(f.rings) }, bounds(f.rings[0]));
  const waterAreas = new WeakMap();
  const waterBlocked = (f, p) => {
    if (!inside(f.rings, p)) return false;
    const nearby = islands.query({ x: p.x, y: p.y, x2: p.x, y2: p.y });
    if (!nearby.length) return true;
    if (!waterAreas.has(f)) waterAreas.set(f, area(f.rings));
    return !nearby.some((i) => i.area < waterAreas.get(f) && inside(i.rings, p));
  };
  const obstacleAt = (p) =>
    obstacleIndex
      .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
      .some((f) =>
        f.geometry === "polygon"
          ? f.role === "water"
            ? waterBlocked(f, p)
            : inside(f.rings, p)
          : segmentDistanceSquared({ a: f.rings[0][0], b: f.rings[0][1] }, p) <
            ((f.widthM || 0) / 2) ** 2,
      );
  const result = {
    markerIndex,
    landIndex,
    roadDeckAt: (p) =>
      roadDeckIndex
        .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
        .some((s) => segmentDistanceSquared(s, p) < s.radius * s.radius),
    roads,
    roadIndex,
    buildings,
    buildingIndex,
    obstacleIndex,
    nearestRoad,
    waterBlocked,
    obstacleAt,
  };
  const frontage = frontageIndex(snapshot, buildingIndex, inside);
  result.nearestFrontage = frontage.nearest;
  result.frontages = (host) =>
    host.frontages ||
    (host.frontages = buildingFrontages(
      host.feature.rings,
      frontage.nearest,
      inside,
      (a, b) => clearFrontageSegment(a, b, buildingIndex, inside),
    ));
  cache.set(snapshot, result);
  return result;
}
export function hostBasis(rings, nearest) {
  let ux = nearest?.ux,
    uy = nearest?.uy;
  if (!Number.isFinite(ux) || !Number.isFinite(uy)) {
    let length = 0;
    for (let i = 0; i < rings[0].length; i++) {
      const a = rings[0][i],
        b = rings[0][(i + 1) % rings[0].length],
        d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > length) {
        length = d;
        ux = (b.x - a.x) / d;
        uy = (b.y - a.y) / d;
      }
    }
  }
  if (!Number.isFinite(ux)) return null;
  if (ux < 0 || (Math.abs(ux) < 1e-12 && uy < 0)) {
    ux = -ux;
    uy = -uy;
  }
  let vx = -uy,
    vy = ux;
  const b = bounds(rings[0]),
    p = hostPoint(rings);
  if (nearest && (p.x - nearest.x) * vx + (p.y - nearest.y) * vy < 0) {
    vx = -vx;
    vy = -vy;
  }
  const us = rings[0].map((p) => p.x * ux + p.y * uy),
    vs = rings[0].map((p) => p.x * vx + p.y * vy),
    u = Math.min(...us),
    v = Math.min(...vs),
    du = Math.max(...us) - u,
    dv = Math.max(...vs) - v;
  return {
    width: du,
    height: dv,
    project: (q) => ({
      x: q.x * ux + q.y * uy - u,
      y: q.x * vx + q.y * vy - v,
    }),
    point: (a, b) => ({
      x: (u + a * du) * ux + (v + b * dv) * vx,
      y: (u + a * du) * uy + (v + b * dv) * vy,
    }),
    p,
  };
}
