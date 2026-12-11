import data from './context-profiles-data.js';
import { preparedContext, inside, roadClass, roadRank, roadDirection } from './context-geometry.js';
import { bounds } from '../geometry/line-math.js';
import { scatterMask } from './mask.js';
import { BoundsIndex } from '../render/bounds-index.js';
const cache = new WeakMap(),
  walkCache = new WeakMap(),
  controlledCache = new WeakMap(),
  associationCache = new WeakMap(),
  cross = (a, b) => a.x * b.y - a.y * b.x;
export function pedestrianCrossings(snapshot) {
  if (walkCache.has(snapshot)) return walkCache.get(snapshot);
  const prepared = preparedContext(snapshot),
    contacts = new Map(),
    walks = new Set(['footway', 'path', 'pedestrian', 'steps']);
  const epsilon = 1e-9;
  const approaches = (position, forward) =>
    (position > epsilon ? (forward ? 1 : 2) : 0) |
    (position < 1 - epsilon ? (forward ? 2 : 1) : 0);
  for (const f of snapshot.features) {
    if (f.geometry !== 'line' || !walks.has(f.category)) continue;
    for (let i = 1; i < f.rings[0].length; i++) {
      if ((f.kinds?.[i - 1] || 'ground') !== 'ground') continue;
      const a = f.rings[0][i - 1],
        b = f.rings[0][i],
        d = { x: b.x - a.x, y: b.y - a.y },
        level = f.levels?.[i - 1] ?? f.level ?? 0;
      for (const s of prepared.roadIndex.query(bounds([a, b], 1e-7))) {
        if (s.feature.roundabout || s.level !== level) continue;
        const v = { x: s.b.x - s.a.x, y: s.b.y - s.a.y },
          den = cross(d, v);
        if (Math.abs(den) < 1e-10) continue;
        const w = { x: s.a.x - a.x, y: s.a.y - a.y },
          t = cross(w, v) / den,
          u = cross(w, d) / den;
        if (t < -epsilon || t > 1 + epsilon || u < -epsilon || u > 1 + epsilon) continue;
        const p = { x: a.x + d.x * t, y: a.y + d.y * t },
          key = `${p.x.toFixed(5)},${p.y.toFixed(5)}:${level}`,
          length = Math.hypot(v.x, v.y), ux = v.x / length, uy = v.y / length,
          road = roadClass(s.feature.category);
        if (!contacts.has(key)) contacts.set(key, { p, axes: [] });
        const { axes } = contacts.get(key);
        // Merge approaches across vertices and split ways, but keep crossing
        // carriageway directions at the same junction independent.
        let axis = axes.find(axis => Math.abs(ux * axis.ux + uy * axis.uy) >= Math.SQRT1_2);
        if (!axis) axes.push(axis = { ux, uy, road, motor: 0, walk: 0 });
        const forward = ux * axis.ux + uy * axis.uy > 0;
        axis.motor |= approaches(u, forward);
        axis.walk |= approaches(t, (den < 0) === forward);
        if (roadRank.get(road) < roadRank.get(axis.road)) axis.road = road;
      }
    }
  }
  const result = [];
  for (const [key, { p, axes }] of contacts) {
    // A T junction or a path that turns back on the same side has no crossing movement.
    const candidates = axes.filter(axis => axis.motor === 3 && axis.walk === 3);
    if (!candidates.length) continue;
    const { road } = candidates.sort((a, b) => roadRank.get(a.road) - roadRank.get(b.road))[0];
    result.push({ ...p, id: 'walk:' + key, road, degree: 2, members: [p] });
  }
  walkCache.set(snapshot, result);
  return result;
}
export function signalJunctions(snapshot) {
  if (cache.has(snapshot)) return cache.get(snapshot);
  const prepared = preparedContext(snapshot),
    segments = prepared.roads.map((s, i) => ({ ...s, index: i, cuts: [0, 1] }));
  // Editor paths can end at the receiving road's physical edge. Extend only
  // the endpoint's graph ray to that road's centreline, without changing map
  // geometry. Requiring actual deck contact, a forward ray and a crosswise
  // angle prevents nearby parallel carriageways from becoming junctions.
  const maxRadius = prepared.roads.reduce((maximum, s) => Math.max(maximum, (s.feature.widthM || 0) / 2), 0);
  for (const s of segments) {
    const source = s.feature.rings[0];
    if (source.length < 2 || (source[0].x === source.at(-1).x && source[0].y === source.at(-1).y)) continue;
    for (const end of ['a', 'b']) {
      const tip = s[end],
        opposite = s[end === 'a' ? 'b' : 'a'];
      if ((end === 'a' && tip !== source[0]) || (end === 'b' && tip !== source.at(-1))) continue;
      const dx = tip.x - opposite.x,
        dy = tip.y - opposite.y,
        length = Math.hypot(dx, dy);
      if (!length) continue;
      let best = null;
      for (const target of prepared.roadIndex.query(bounds([tip], maxRadius + 0.001))) {
        if (target.feature.id === s.feature.id || target.level !== s.level) continue;
        const vx = target.b.x - target.a.x,
          vy = target.b.y - target.a.y,
          targetLength = Math.hypot(vx, vy),
          radius = (target.feature.widthM || 0) / 2;
        if (!targetLength || !radius || Math.abs(dx * vx + dy * vy) > length * targetLength * Math.SQRT1_2) continue;
        const den = dx * vy - dy * vx,
          wx = target.a.x - tip.x,
          wy = target.a.y - tip.y,
          t = (wx * vy - wy * vx) / den,
          u = (wx * dy - wy * dx) / den,
          extension = t * length;
        if (t < 0 || u < 0 || u > 1 || (extension * Math.abs(den)) / (length * targetLength) > radius + 0.001) continue;
        if (!best || extension < best.extension) best = { extension, point: { x: tip.x + dx * t, y: tip.y + dy * t } };
      }
      if (best) s[end] = best.point;
    }
  }
  const graphIndex = new BoundsIndex();
  for (const s of segments) graphIndex.insert(s, bounds([s.a, s.b]));
  for (const s of segments) {
    const d = { x: s.b.x - s.a.x, y: s.b.y - s.a.y };
    for (const other of graphIndex.query(bounds([s.a, s.b], 1e-7))) {
      if (other.index <= s.index || other.level !== s.level) continue;
      const v = { x: other.b.x - other.a.x, y: other.b.y - other.a.y },
        den = cross(d, v);
      if (Math.abs(den) < 1e-10) continue;
      const w = { x: other.a.x - s.a.x, y: other.a.y - s.a.y },
        t = cross(w, v) / den,
        u = cross(w, d) / den;
      if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
        s.cuts.push(Math.max(0, Math.min(1, t)));
        other.cuts.push(Math.max(0, Math.min(1, u)));
      }
    }
  }
  const nodes = new Map(),
    key = (p, l) => `${p.x.toFixed(5)},${p.y.toFixed(5)}:${l}`;
  const add = (p, q, s) => {
    const k = key(p, s.level),
      dx = q.x - p.x,
      dy = q.y - p.y,
      length = Math.hypot(dx, dy);
    if (length < 1e-7) return;
    if (!nodes.has(k)) nodes.set(k, { ...p, id: k, level: s.level, arms: [] });
    const direction = roadDirection(s.feature),
      forward = dx * (s.b.x - s.a.x) + dy * (s.b.y - s.a.y) > 0;
    const arms = nodes.get(k).arms,
      arm = {
        ux: dx / length,
        uy: dy / length,
        to: key(q, s.level),
        feature: s.feature,
        incoming: !direction || forward === direction < 0,
        outgoing: !direction || forward === direction > 0,
      };
    const duplicate = arms.find((a) => a.ux * arm.ux + a.uy * arm.uy > 1 - 1e-9);
    if (!duplicate) arms.push(arm);
    else {
      const incoming = duplicate.incoming || arm.incoming,
        outgoing = duplicate.outgoing || arm.outgoing;
      if (
        (roadRank.get(roadClass(s.feature.category)) ?? 99) <
        (roadRank.get(roadClass(duplicate.feature.category)) ?? 99)
      )
        Object.assign(duplicate, arm);
      Object.assign(duplicate, { incoming, outgoing });
    }
  };
  for (const s of segments) {
    const ts = [...new Set(s.cuts)].sort((a, b) => a - b),
      at = (t) => ({
        x: s.a.x + (s.b.x - s.a.x) * t,
        y: s.a.y + (s.b.y - s.a.y) * t,
      });
    for (let i = 1; i < ts.length; i++) {
      const a = at(ts[i - 1]),
        b = at(ts[i]);
      add(a, b, s);
      add(b, a, s);
    }
  }
  // Node identity is coordinate and height. A road pair can meet at multiple
  // graph nodes, even within one carriageway width.
  const result = [...nodes.values()]
    .filter((node) => node.arms.length >= 3 && !node.arms.some((a) => a.feature.roundabout))
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .map((node) => ({
      ...node,
      members: [node],
      road: node.arms
        .map((a) => roadClass(a.feature.category))
        .sort((a, b) => (roadRank.get(a) ?? 99) - (roadRank.get(b) ?? 99))[0],
      degree: Math.min(4, node.arms.length),
    }));
  cache.set(snapshot, result);
  return result;
}
function crossingMovements(junction, arms) {
  // Lane contacts on a junction circle distinguish actual crossing traffic
  // from a simple one-way merge/diverge. Radius is a geometric construction,
  // not a claimed road-design distance or a learned signal probability.
  const radius = Math.max(...arms.map((a) => a.feature.widthM || 1)) * 2,
    movements = [];
  const contact = (a, incoming) => {
    const side = a.feature.drivingSide === 'left' ? -1 : 1,
      width = (a.feature.widthM || 1) / 4,
      sign = (incoming ? -1 : 1) * side;
    return {
      x: a.ux * radius - a.uy * width * sign,
      y: a.uy * radius + a.ux * width * sign,
    };
  };
  for (const a of arms.filter((a) => a.incoming))
    for (const b of arms.filter((b) => b.outgoing)) {
      if (a === b || a.ux * b.ux + a.uy * b.uy > Math.SQRT1_2) continue;
      movements.push({
        from: a,
        to: b,
        a: contact(a, true),
        b: contact(b, false),
      });
    }
  const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return movements.some((m, i) =>
    movements
      .slice(0, i)
      .some(
        (n) =>
          m.from !== n.from &&
          m.to !== n.to &&
          orient(m.a, m.b, n.a) * orient(m.a, m.b, n.b) < -1e-8 &&
          orient(n.a, n.b, m.a) * orient(n.a, n.b, m.b) < -1e-8,
      ),
  );
}
export function controlledJunctions(snapshot) {
  if (controlledCache.has(snapshot)) return controlledCache.get(snapshot);
  const major = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
  const result = signalJunctions(snapshot)
    .map((j) => {
      const internal = new Set(j.members.map((n) => n.id));
      const arms = j.members
        .flatMap((n) => n.arms)
        .filter(
          (a) =>
            !internal.has(a.to) &&
            major.has(a.feature.category) &&
            !a.feature.roundabout &&
            a.feature.motorroad !== 'yes' &&
            !['private', 'no'].includes(a.feature.access) &&
            !['yes', 'corridor', 'room'].includes(a.feature.indoor),
        );
      const directions = [];
      for (const arm of arms.slice().sort((a, b) => Math.atan2(a.uy, a.ux) - Math.atan2(b.uy, b.ux)))
        if (!directions.some((a) => a.ux * arm.ux + a.uy * arm.uy > Math.SQRT1_2)) directions.push(arm);
      // A main road plus a driveway is not a controlled intersection. Require
      // three actual major-road approaches and at least two distinct routes.
      // Link ramps alone never establish a second route. There is no random
      // acceptance or density multiplier in the signal-placement policy.
      return directions.length >= 3 && new Set(arms.map((a) => a.feature.id)).size >= 2 && crossingMovements(j, arms)
        ? j
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.x - b.x || a.y - b.y);
  controlledCache.set(snapshot, result);
  return result;
}

function associationIndex(junctions) {
  let index = associationCache.get(junctions);
  if (index) return index;
  index = new BoundsIndex();
  for (const [order, junction] of junctions.entries())
    for (const point of junction.members)
      index.insert({ junction, point, order }, { x: point.x, y: point.y, x2: point.x, y2: point.y });
  associationCache.set(junctions, index);
  return index;
}

export function scatterSignals({
  snapshot,
  rings,
  parts = null,
  existing = [],
  density = 1,
  seed = '',
  random,
  category = 'traffic_signals',
}) {
  const all = category === 'crossing' ? pedestrianCrossings(snapshot) : controlledJunctions(snapshot),
    candidates = all.filter(scatterMask(rings, parts).contains),
    occupied = new Set(),
    index = associationIndex(all),
    limit = data.signals.associationDistance90;
  const markers = category === 'crossing'
    ? [...existing, ...(snapshot.facilities || []).filter(f => f.category === 'crossing').map(f => f.point)]
    : existing;
  for (const p of markers) {
    let best = null,
      dist = Infinity;
    for (const entry of index.query({ x: p.x - limit, y: p.y - limit, x2: p.x + limit, y2: p.y + limit })) {
      const d = Math.hypot(entry.point.x - p.x, entry.point.y - p.y);
      if (d < dist || (d === dist && entry.order < best?.order)) {
        dist = d;
        best = entry;
      }
    }
    if (best && dist <= limit) occupied.add(best.junction.id);
  }
  const points = [],
    diagnostics = {
      model: category === 'crossing' ? 'road-walk-crossings' : 'deterministic-major-junctions',
      profileVersion: data.version,
      category,
      eligible: candidates.length,
      existing: occupied.size,
      expected: 0,
      generated: 0,
    };
  for (const j of candidates) {
    if (category === 'traffic_signals') {
      diagnostics.expected++;
      if (!occupied.has(j.id)) points.push({ x: j.x, y: j.y });
      continue;
    }
    const profile = data.signals.crossings.groups[j.road];
    const p = Math.min(1, (profile?.markProbability ?? 0) * density);
    diagnostics.expected += p;
    const selected = random() < p;
    if (!occupied.has(j.id) && selected) points.push({ x: j.x, y: j.y });
  }
  diagnostics.generated = points.length;
  return {
    points,
    diagnostics,
    seed: category === 'traffic_signals' ? 'road-topology' : seed,
    category,
    source: category === 'traffic_signals' ? 'deterministic road-junction policy' : 'OSM empirical road-topology model',
  };
}
