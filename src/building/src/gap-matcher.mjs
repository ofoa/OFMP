import { gapEnvelope } from './gap-envelope.mjs';
import { localGapEnvelope } from './open-gap-envelope.mjs';
import { polygonArea } from './geometry.mjs';
import { polygon, clip, area } from './parcel-geometry.mjs';
const descriptors = new WeakMap();
function frame(ring, axis) {
  const c = Math.cos(axis),
    s = Math.sin(axis),
    local = ring.map((p) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c })),
    xs = local.map((p) => p.x),
    ys = local.map((p) => p.y),
    minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  return { axis, local, minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY, c, s };
}
function descriptor(ring, axis) {
  const f = frame(ring, axis),
    profile = [];
  for (let k = 0; k < 11; k++) {
    const x = f.minX + (f.width * (k + 0.5)) / 11,
      cross = [];
    for (let i = 1; i < f.local.length; i++) {
      const a = f.local[i - 1],
        b = f.local[i];
      if (a.x > x === b.x > x) continue;
      cross.push(a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
    }
    profile.push((Math.min(...cross) - f.minY) / f.height, (Math.max(...cross) - f.minY) / f.height);
  }
  return { ...f, profile, aspect: f.width / f.height, fill: polygonArea(ring) / (f.width * f.height) };
}
function targetDescriptor(ring, fixedAxis = null) {
  if (fixedAxis !== null) {
    const f = frame(ring, fixedAxis);
    return descriptor(ring, fixedAxis + (f.width < f.height ? Math.PI / 2 : 0));
  }
  let best = null;
  for (let i = 1; i < ring.length; i++) {
    let axis = Math.atan2(ring[i].y - ring[i - 1].y, ring[i].x - ring[i - 1].x),
      f = frame(ring, axis);
    if (f.width < f.height) {
      axis += Math.PI / 2;
      f = frame(ring, axis);
    }
    const cost = f.width * f.height;
    if (!best || cost < best.cost) best = { axis, cost };
  }
  return descriptor(ring, best.axis);
}
function sourceDescriptor(source) {
  if (descriptors.has(source)) return descriptors.get(source);
  const axis = source.axis + (source.height > source.width ? Math.PI / 2 : 0),
    d = descriptor(source.ring, axis);
  descriptors.set(source, d);
  return d;
}
const randomKey = (random) => -Math.log(Math.max(0.000001, Math.min(0.999999, random())));
// Fit an intact source in a room. All candidates use the room's axes, even
// when the search has to widen its shape or size criteria.
function fitRoom(pool, environment, room, random, { targetArea, minimumArea, maximumArea }, strict) {
  const target = targetDescriptor(room.rings[0], room.axis),
    shape = [polygon(room.rings)],
    roomArea = area(shape),
    desired = Math.min(maximumArea, targetArea || roomArea),
    minArea = Math.max(9, minimumArea);
  if (target.height < 2 || roomArea < minArea || desired < minArea) return null;
  const rough = [];
  for (const source of pool) {
    const aspect = Math.abs(Math.log(source.aspect / target.aspect));
    const maximumFit = Math.min(2.5, Math.sqrt(desired / source.area) || 0,
      target.width / Math.max(source.width, source.height), target.height / Math.min(source.width, source.height));
    const capacity = maximumFit * maximumFit * source.area;
    if (capacity + 0.01 < minArea) continue;
    rough.push({
      source,
      capacity,
      score: aspect + Math.abs(Math.log(source.area / desired)) * 0.12 + Math.abs(source.fill - target.fill) * 0.4 +
        (1 - capacity / desired) * 0.5,
    });
  }
  rough.sort((a, b) => a.score - b.score);
  const world = (x, y) => ({ x: x * target.c - y * target.s, y: x * target.s + y * target.c });
  const midX = (target.minX + target.maxX) / 2, midY = (target.minY + target.maxY) / 2;
  const offsets = [[0, 0], [-0.04, 0], [0.04, 0], [0, -0.07], [0, 0.07],
    [-0.08, -0.08], [-0.08, 0.08], [0.08, -0.08], [0.08, 0.08],
    [-0.18, 0], [0.18, 0], [0, -0.18], [0, 0.18]];
  const centres = offsets.map(([x, y]) => world(midX + x * target.width, midY + y * target.height));
  centres.push(room.anchor);
  // Score the complete library cheaply. Limit expensive clipping to the
  // closest matches and a shape-diverse second group, so thousands of nearly
  // identical rectangular sources cannot crowd out a viable shape.
  const closest = rough.slice(0, 96), diverse = new Map();
  for (const item of rough) {
    const { source } = item;
    const key = [
      Math.round(Math.log(source.aspect) * 12),
      Math.round(source.fill * 16),
      Math.round(Math.log(source.area / desired) * 2),
      Math.min(24, source.ring.length),
    ].join(':');
    if (!diverse.has(key) || item.capacity > diverse.get(key).capacity * 1.02) diverse.set(key, item);
  }
  const nearest = new Set(closest);
  const alternatives = [...diverse.values()].filter((item) => !nearest.has(item))
    .sort((a, b) => b.capacity - a.capacity || a.score - b.score).slice(0, 160);
  let best = null;
  for (const candidates of [closest, alternatives]) {
    if (!candidates.length) continue;
    const ranked = [];
    for (const item of candidates) {
      const d = sourceDescriptor(item.source);
      for (const reverse of [false, true]) {
        const profile = reverse
          ? Array.from({ length: 11 }, (_, i) => [1 - d.profile[(10 - i) * 2 + 1], 1 - d.profile[(10 - i) * 2]]).flat()
          : d.profile;
        const mismatch = profile.reduce((sum, value, i) => sum + Math.abs(value - target.profile[i]), 0) / profile.length;
        const score = item.score + (Number.isFinite(mismatch) ? mismatch * 1.8 : 0);
        ranked.push({ source: item.source, descriptor: d, reverse, score });
      }
    }
    ranked.sort((a, b) => a.score - b.score);
    // Randomize near-equivalent footprints while keeping less similar shapes
    // available when none of the first candidates fits the real boundary.
    const comparable = ranked.filter((item) => item.score <= ranked[0].score + 0.22).slice(0, 96);
    const preferred = new Set(comparable);
    for (const item of comparable) item.order = randomKey(random) * (1 + (item.score - ranked[0].score) * 2);
    comparable.sort((a, b) => a.order - b.order);
    for (const { source, descriptor: d, reverse } of [...comparable, ...ranked.filter((item) => !preferred.has(item))]) {
      const upper = Math.min(target.width / d.width, target.height / d.height, Math.sqrt(desired / source.area), 2.5),
        lower = Math.sqrt(minArea / source.area),
        sign = reverse ? -1 : 1,
        cx = (d.minX + d.maxX) / 2, cy = (d.minY + d.maxY) / 2;
      if (upper < lower || (best && source.area * upper * upper <= best.area)) continue;
      const local = d.local.map((p) => world(sign * (p.x - cx), sign * (p.y - cy)));
      const factors = [0.99, 0.95, 0.91, 0.87, 0.82, 0.76, 0.68, 0.58, 0.46, 0.34, 0.22];
      let limit = upper;
      const footprint = (centre, scale) => local.map((p) => ({ x: centre.x + p.x * scale, y: centre.y + p.y * scale }));
      const fits = (ring) => environment.fits(ring, strict) && area(clip.difference([polygon([ring])], shape)) <= 0.003;
      for (const step of new Set(factors.map((factor) => Math.max(lower, upper * factor)))) {
        if (best && source.area * limit * limit <= best.area) break;
        for (const centre of centres) {
          let scale = step;
          let ring = footprint(centre, scale);
          if (!fits(ring)) continue;
          let high = limit;
          for (let refine = 0; refine < 4; refine++) {
            const larger = (scale + high) / 2, candidate = footprint(centre, larger);
            if (fits(candidate)) {
              scale = larger;
              ring = candidate;
            } else high = larger;
          }
          const actualArea = source.area * scale * scale;
          if (best && actualArea <= best.area) continue;
          const made = {
            ring,
            source: { template: source.template, building: source.building, tags: { ...source.tags } },
            shape: source, scale, angle: target.axis - d.axis + (reverse ? Math.PI : 0),
            clearanceRelaxed: !strict, matchedToGap: true,
          };
          if (actualArea >= desired * 0.75) return made;
          best = { made, area: actualArea };
          break;
        }
        limit = step;
      }
    }
    if (best?.area >= desired * 0.45) break;
  }
  return best?.made ?? null;
}

export function matchGapBuilding(pools, environment, point, random, options) {
  const searchReach = options.maxShift + 3 * Math.sqrt(Math.max(options.typicalArea, options.targetArea || 0));
  for (const strict of options.strict ? [true] : [true, false]) {
    const geometry = strict ? environment.soft : environment.hard;
    const outline = gapEnvelope(strict ? environment : {
      ...environment, soft: geometry, fits: (ring) => environment.fits(ring, false),
    }, point, searchReach);
    let local;
    for (const pool of pools) {
      if (outline) {
        const match = fitRoom(pool, environment, { rings: [outline], anchor: point, axis: null }, random, options, strict);
        if (match) return match;
      }
      if (local === undefined)
        local = localGapEnvelope(geometry, point, { ...options, windowBounds: environment.windowBounds });
      if (local) {
        const match = fitRoom(pool, environment, local, random, options, strict);
        if (match) return match;
      }
    }
  }
  return null;
}
