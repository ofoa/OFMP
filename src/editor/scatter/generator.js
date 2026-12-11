import { pointInPolygon, nearestOnPoints } from '../geometry/line-math.js';
import data from './osm-profiles-data.js';
import { scatterHosted, BUSINESS_TYPES, CONTEXT_SCATTER_DATA } from './hosted.js';
import { preparedContext } from './context-geometry.js';
import { scatterSignals } from './signals.js';
import { scatterMask } from './mask.js';
import { scatterBusStops } from './bus.js';
import { BoundsIndex } from '../render/bounds-index.js';
import { scatterOutdoors, OUTDOOR_TYPES } from './outdoors.js';
export { BUSINESS_TYPES, CONTEXT_SCATTER_DATA };
export const SCATTER_DATA = data;
// These categories are authored as text-only in the built-in styles. They
// remain valid existing host/context objects and can still be drawn by hand.
const textOnlyFacilities = new Set(['social_facility', 'telephone', 'vending_machine', 'food_court', 'department_store', 'waste_disposal']);
export const SCATTER_TYPES = [
  ...new Set([
    ...Object.keys(SCATTER_DATA.profiles),
    ...BUSINESS_TYPES,
    'traffic_signals',
    'crossing',
    'bus_stop',
    ...OUTDOOR_TYPES,
  ]),
].filter(id => !['tree', 'fountain'].includes(id) && !textOnlyFacilities.has(id));
export function scatterDescription(category) {
  if (category === 'bus_stop')
    return '沿地面干道的行驶侧布置候车站点，避开高速、匝道、桥隧和路口占地。普通双向道路及几何上相邻的反向单行道以两侧成组为主，单行道以单站为主；同名站组、站距和路口附近分布取自实际 OSM 样本。';
  if (category === 'traffic_signals')
    return '识别干道平交路口中存在交叉车流的位置；单向丁字路口的单纯汇流或分流不设灯。排除服务路出入口、普通弯道、匝道、环岛和桥隧。不随机选点，不受种子或密度影响；已有信号灯不重复添加。';
  if (category === 'crossing')
    return '在人行路线横穿同一高度地面道路的位置，按道路等级生成人行横道，并跳过已有横道。';
  if (BUSINESS_TYPES.includes(category))
    return '按实际 OSM 数据分别统计每类店铺在商场、公寓、住宅、办公及商业建筑中的出现概率与出现后的数量，再结合面积、用地和临街条件安排位置。步行街和普通道路分别匹配，高速、快速路和匝道不提供临街加权。已有同类设施会减少新增量。';
  return '按 OSM 样区的步道分布统计散布；已有同类设施会减少总量，并抑制附近的位置。需要范围内有步道、人行道、步行街或台阶。';
}
const walks = new Set(['footway', 'path', 'pedestrian', 'steps']);
const parkTypes = new Set(['park', 'garden', 'recreation_ground', 'village_green']);
const preparationCache = new WeakMap();
function boundsOf(rings, pad = 0) {
  let x = Infinity,
    y = Infinity,
    x2 = -Infinity,
    y2 = -Infinity;
  for (const r of rings)
    for (const p of r) {
      x = Math.min(x, p.x);
      y = Math.min(y, p.y);
      x2 = Math.max(x2, p.x);
      y2 = Math.max(y2, p.y);
    }
  return { x: x - pad, y: y - pad, x2: x2 + pad, y2: y2 + pad };
}
const inBox = (b, p) => p.x >= b.x && p.x <= b.x2 && p.y >= b.y && p.y <= b.y2;
const overlaps = (a, b) => a.x <= b.x2 && a.x2 >= b.x && a.y <= b.y2 && a.y2 >= b.y;
export const inside = (rings, p) =>
  !!rings?.[0]?.length && pointInPolygon(p, rings[0]) && !rings.slice(1).some((r) => pointInPolygon(p, r));
export function seededRandom(seed) {
  let a = 2166136261;
  for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}
function slices(a, b, polygons) {
  const d = { x: b.x - a.x, y: b.y - a.y },
    ts = [0, 1];
  for (const rings of polygons)
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const c = r[i],
          e = r[(i + 1) % r.length],
          s = { x: e.x - c.x, y: e.y - c.y },
          den = cross(d, s);
        if (Math.abs(den) < 1e-10) continue;
        const v = { x: c.x - a.x, y: c.y - a.y },
          t = cross(v, s) / den,
          u = cross(v, d) / den;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
  return [...new Set(ts)]
    .sort((a, b) => a - b)
    .slice(1)
    .map((t, i, ends) => {
      const from = i ? ends[i - 1] : 0;
      return {
        a: { x: a.x + d.x * from, y: a.y + d.y * from },
        b: { x: a.x + d.x * t, y: a.y + d.y * t },
      };
    });
}
export function scatterFacilities({
  snapshot,
  rings,
  parts: maskParts = null,
  category = 'bench',
  existing = [],
  seed = '',
  density = 1,
  layoutSeed = seed,
  occupied = [],
}) {
  if (!SCATTER_TYPES.includes(category)) throw Error('该设施尚无通过验证的散布模型');
  if (!Number.isFinite(density) || density < 0 || density > 10) throw Error('密度倍率应为 0–10');
  if (category === 'bus_stop')
    return scatterBusStops({
      snapshot,
      rings,
      parts: maskParts,
      existing,
      density,
      seed,
      random: seededRandom(seed),
    });
  if (['traffic_signals', 'crossing'].includes(category))
    return scatterSignals({
      snapshot,
      rings,
      parts: maskParts,
      category,
      existing,
      seed,
      density,
      random: seededRandom(seed),
    });
  const mask = scatterMask(rings, maskParts);
  if (BUSINESS_TYPES.includes(category) || OUTDOOR_TYPES.includes(category)) {
    const outdoor = OUTDOOR_TYPES.includes(category),
      prepared = outdoor ? preparedContext(snapshot) : null,
      inBuilding = (p) =>
        prepared.buildingIndex.query({ x: p.x, y: p.y, x2: p.x, y2: p.y }).some((h) => inside(h.feature.rings, p)),
      hosted = BUSINESS_TYPES.includes(category)
        ? scatterHosted({
            snapshot,
            rings,
            parts: mask.parts,
            category,
            existing: outdoor ? existing.filter(inBuilding) : existing,
            seed,
            density,
            random: seededRandom(seed),
            randomFor: (id) => seededRandom(seed + ':host:' + id),
            layoutRandomFor: (id) => {
              const key = layoutSeed + ':layout:' + id,
                r = seededRandom(key);
              r.layoutKey = key;
              return r;
            },
            occupied,
          })
        : null;
    if (!outdoor) return hosted;
    const outside = scatterOutdoors({
      snapshot,
      rings,
      parts: mask.parts,
      category,
      existing: existing.filter((p) => !inBuilding(p)),
      seed,
      density,
      random: seededRandom(seed + ':outdoor'),
    });
    if (!hosted) return outside;
    const placements = [...(hosted.diagnostics.placements || hosted.points), ...outside.points];
    return {
      ...hosted,
      points: [...hosted.points, ...outside.points],
      diagnostics: {
        ...hosted.diagnostics,
        outdoor: outside.diagnostics,
        placements,
        generated: hosted.points.length + outside.points.length,
      },
    };
  }
  let memo = preparationCache.get(snapshot);
  if (!memo) preparationCache.set(snapshot, (memo = new Map()));
  const key = JSON.stringify(mask.parts);
  let prepared = memo.get(key);
  if (!prepared) {
    const region = mask.box,
      parks = snapshot.features
        .filter((f) => parkTypes.has(f.category))
        .map((f) => ({ ...f, box: boundsOf(f.rings) }))
        .filter((f) => overlaps(f.box, region)),
      segments = [];
    const context = (p) => (parks.some((f) => inBox(f.box, p) && inside(f.rings, p)) ? 'park' : 'urban');
    const sourcePaths = snapshot.features.filter((f) => walks.has(f.category) && f.geometry === 'line');
    const obstacles = snapshot.features
      .filter(
        (f) =>
          ['building', 'water', 'waterLine', 'rail'].includes(f.role) || (f.role === 'road' && !walks.has(f.category)),
      )
      .flatMap((f) =>
        f.geometry === 'line' ? f.rings[0].slice(1).map((b, i) => ({ ...f, rings: [[f.rings[0][i], b]] })) : [f],
      )
      .map((f) => {
        return {
          ...f,
          box: boundsOf(f.rings, f.geometry === 'line' ? (f.widthM || 0) / 2 : 0),
        };
      })
      .filter((f) => overlaps(f.box, region));
    for (const f of sourcePaths)
      for (let i = 1; i < f.rings[0].length; i++) {
        if ((f.kinds?.[i - 1] || 'ground') !== 'ground') continue;
        const a = f.rings[0][i - 1],
          b = f.rings[0][i],
          partBox = boundsOf([[a, b]]);
        if (!overlaps(partBox, region)) continue;
        for (const s of slices(a, b, [
          ...mask.parts,
          ...parks.filter((p) => overlaps(p.box, partBox)).map((p) => p.rings),
        ])) {
          const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          if (!mask.contains(mid)) continue;
          const length = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
          if (length > 1e-6) segments.push({ ...s, length, context: context(mid) });
        }
      }
    // Overlapping collinear ways must not count as independent pedestrian exposure.
    const unique = new Map();
    for (const s of segments) {
      const k = [s.a, s.b]
        .map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)
        .sort()
        .join('|');
      unique.set(k, s);
    }
    const obstacleIndex = new BoundsIndex(),
      pathIndex = new BoundsIndex(),
      reach = Math.max(
        ...Object.values(SCATTER_DATA.profiles).flatMap((contexts) =>
          Object.values(contexts).map((p) => p.pathDistance90),
        ),
      );
    for (const obstacle of obstacles) obstacleIndex.insert(obstacle, obstacle.box);
    for (const path of unique.values()) pathIndex.insert(path, boundsOf([[path.a, path.b]], reach));
    prepared = {
      paths: [...unique.values()],
      obstacles,
      parks,
      obstacleIndex,
      pathIndex,
    };
    if (memo.size > 32) memo.clear();
    memo.set(key, prepared);
  }
  const { paths, obstacles, parks, obstacleIndex, pathIndex } = prepared,
    context = (p) => (parks.some((f) => inBox(f.box, p) && inside(f.rings, p)) ? 'park' : 'urban');
  const random = seededRandom(seed),
    present = existing.filter(mask.contains),
    points = [],
    diagnostics = {
      profileVersion: SCATTER_DATA.version,
      category,
      contexts: {},
      existing: present.length,
    };
  for (const kind of ['park', 'urban']) {
    const profile = SCATTER_DATA.profiles[category][kind],
      parts = paths.filter((s) => s.context === kind),
      length = parts.reduce((sum, s) => sum + s.length, 0);
    const expected = ((length * profile.densityPerKm) / 1000) * density,
      occupied = present.filter((p) => context(p) === kind).length;
    const mean = Math.max(0, expected - occupied),
      requested = Math.floor(mean) + (random() < mean % 1 ? 1 : 0),
      start = points.length;
    // A computational batch limit, not an inferred placement rule.
    const target = Math.min(requested, 5000 - points.length);
    for (let attempt = 0; points.length - start < target && attempt < Math.max(100, target * 100); attempt++) {
      if (!length) break;
      let station = random() * length,
        s = parts.at(-1);
      for (const part of parts) {
        if (station <= part.length) {
          s = part;
          break;
        }
        station -= part.length;
      }
      const pattern = profile.patterns[Math.floor(random() * profile.patterns.length)];
      for (const { along, offset } of pattern.members) {
        if (points.length - start >= target) break;
        const t = (station + along) / s.length;
        if (t < 0 || t > 1) continue;
        const p = {
          x: s.a.x + (s.b.x - s.a.x) * t - ((s.b.y - s.a.y) / s.length) * offset,
          y: s.a.y + (s.b.y - s.a.y) * t + ((s.b.x - s.a.x) / s.length) * offset,
        };
        if (!mask.contains(p) || context(p) !== kind) continue;
        if (
          obstacleIndex
            .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
            .some(
              (f) =>
                p.x >= f.box.x &&
                p.x <= f.box.x2 &&
                p.y >= f.box.y &&
                p.y <= f.box.y2 &&
                (f.geometry === 'polygon'
                  ? f.role === 'water'
                    ? preparedContext(snapshot).waterBlocked(f, p)
                    : inside(f.rings, p)
                  : nearestOnPoints(f.rings[0], p)?.d < (f.widthM || 0) / 2),
            )
        )
          continue;
        if (
          !pathIndex
            .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
            .some(
              (s) =>
                Math.abs(p.x - (s.a.x + s.b.x) / 2) < Math.abs(s.b.x - s.a.x) / 2 + profile.pathDistance90 &&
                Math.abs(p.y - (s.a.y + s.b.y) / 2) < Math.abs(s.b.y - s.a.y) / 2 + profile.pathDistance90 &&
                nearestOnPoints([s.a, s.b], p).d <= profile.pathDistance90,
            )
        )
          continue;
        if ([...present, ...points].some((q) => Math.hypot(q.x - p.x, q.y - p.y) < profile.minimumSpacing)) continue;
        // Existing furniture suppresses the learned local intensity. Bandwidth
        // is the observed median same-type neighbour distance, not a fixed radius.
        const load = present.reduce(
          (n, q) => n + Math.exp(-((p.x - q.x) ** 2 + (p.y - q.y) ** 2) / (2 * profile.bandwidth ** 2)),
          0,
        );
        const baseline = (profile.densityPerKm / 1000) * density * Math.sqrt(2 * Math.PI) * profile.bandwidth;
        if (random() >= Math.max(0, 1 - load / (baseline || 1e-12))) continue;
        points.push(p);
      }
    }
    diagnostics.contexts[kind] = {
      pathLength: length,
      expected,
      existing: occupied,
      requested,
      generated: points.length - start,
    };
  }
  return {
    points,
    diagnostics,
    seed,
    category,
    source: 'OSM empirical pedestrian-network model',
  };
}
