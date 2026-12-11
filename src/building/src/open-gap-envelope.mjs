import { polygon, points, contains, clip, area, offset, simplifyRing, close, pointDistance } from './parcel-geometry.mjs';
import { polygonArea, selfIntersects } from './geometry.mjs';

// An open mouth does not make an otherwise narrow, road-bounded room an
// unbounded field. This envelope is a source-search aid, never an output shape.
export function openGapEnvelope(environment, point, searchReach) {
  const component = points(environment.soft).find((p) => contains(p, point));
  if (!component) return null;
  const edges = component.flatMap((r) => r.slice(1).map((b, i) => ({ a: r[i], b }))),
    axes = [];
  const axis = (angle, weight) => {
    const same = axes.find((a) => Math.abs(Math.sin(a.angle - angle)) < 0.08);
    if (same) same.weight += weight;
    else axes.push({ angle, weight });
  };
  for (const road of environment.roads)
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1],
        b = road.points[i],
        length = Math.hypot(b.x - a.x, b.y - a.y),
        d = Math.max(0, pointDistance(point, a, b) - (road.widthM || 0) / 2);
      if (length > 3 && d < 35) axis(Math.atan2(b.y - a.y, b.x - a.x), Math.min(40, length) / (d + 3));
    }
  for (const { a, b } of edges) {
    const length = Math.hypot(b.x - a.x, b.y - a.y),
      d = pointDistance(point, a, b);
    if (length > 8 && d < 25) axis(Math.atan2(b.y - a.y, b.x - a.x), Math.min(40, length) / (d + 3));
  }
  const onCrop = (p) =>
    environment.windowBounds &&
    Math.min(
      p.x - environment.windowBounds.minX,
      environment.windowBounds.maxX - p.x,
      p.y - environment.windowBounds.minY,
      environment.windowBounds.maxY - p.y,
    ) < 0.05;
  const ray = (angle) => {
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    let distance = Infinity;
    for (const { a, b } of edges) {
      const ex = b.x - a.x,
        ey = b.y - a.y,
        den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-10) continue;
      const t = ((a.x - point.x) * ey - (a.y - point.y) * ex) / den,
        u = ((a.x - point.x) * dy - (a.y - point.y) * dx) / den;
      if (t >= 0 && u >= 0 && u <= 1) distance = Math.min(distance, t);
    }
    return {
      distance,
      real: Number.isFinite(distance) && !onCrop({ x: point.x + dx * distance, y: point.y + dy * distance }),
    };
  };
  for (const { angle } of axes.sort((a, b) => b.weight - a.weight).slice(0, 3)) {
    const left = ray(angle + Math.PI / 2),
      right = ray(angle - Math.PI / 2),
      front = ray(angle),
      back = ray(angle + Math.PI),
      width = left.distance + right.distance;
    if (
      !left.real ||
      !right.real ||
      width < 7 ||
      width > 55 ||
      Math.max(left.distance, right.distance) > 35 ||
      (!front.real && !back.real)
    )
      continue;
    const reach = Math.min(searchReach, width * 1.65),
      forward = Math.min(front.distance, reach),
      backward = Math.min(back.distance, reach);
    if (forward + backward < width * 0.8) continue;
    const c = Math.cos(angle),
      s = Math.sin(angle),
      margin = 0.8,
      window = close(
        [
          [-backward + margin, -right.distance + margin],
          [forward - margin, -right.distance + margin],
          [forward - margin, left.distance - margin],
          [-backward + margin, left.distance - margin],
        ].map(([x, y]) => ({ x: point.x + x * c - y * s, y: point.y + x * s + y * c })),
      ),
      cut = points(clip.intersection([polygon(component)], [polygon([window])])).find((p) => contains(p, point));
    if (!cut || cut.length !== 1) continue;
    for (const tolerance of [0.65, 0.25, 0.08]) {
      const outline = simplifyRing(cut[0], tolerance),
        size = polygonArea(outline);
      if (outline.length > 20 || size < 80 || selfIntersects(outline) || !contains([outline], point))
        continue;
      if (area(clip.difference([polygon([outline])], environment.soft)) < 0.003 && environment.fits(outline, true))
        return outline;
    }
  }
  return null;
}

export function localGapEnvelope(geometry, point, { windowBounds, maxShift, typicalArea, targetArea }) {
  const components = points(geometry);
  let anchor = point, component = components.find((rings) => contains(rings, anchor));
  if (!component && maxShift > 0) {
    // A click inside physical space can still fall inside a setback.
    // Start the same fit in the nearest part of the permitted space.
    let bestDistance = maxShift;
    for (const rings of points(offset(geometry, -0.05)))
      for (const ring of rings)
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i - 1], b = ring[i], dx = b.x - a.x, dy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          const candidate = { x: a.x + t * dx, y: a.y + t * dy };
          const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
          if (distance >= bestDistance) continue;
          const region = components.find((part) => contains(part, candidate));
          if (!region) continue;
          anchor = candidate;
          component = region;
          bestDistance = distance;
        }
  }
  if (!component) return null;

  const cropEdge = (a, b) => windowBounds && (
    ['minX', 'maxX'].some((key) => Math.abs(a.x - windowBounds[key]) < 0.05 && Math.abs(b.x - windowBounds[key]) < 0.05) ||
    ['minY', 'maxY'].some((key) => Math.abs(a.y - windowBounds[key]) < 0.05 && Math.abs(b.y - windowBounds[key]) < 0.05)
  );
  const headings = [];
  for (const ring of component)
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1], b = ring[i], dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy), distance = pointDistance(anchor, a, b);
      if (length < 1 || distance > 45 || cropEdge(a, b)) continue;
      const angle = Math.atan2(dy, dx), weight = Math.min(length, 30) / (distance + 2);
      const aligned = headings.find((heading) => Math.abs(Math.sin(2 * (heading.angle - angle))) < 0.15);
      if (aligned) aligned.weight += weight;
      else headings.push({ angle, weight });
    }
  if (!headings.length) return null;
  const axis = headings.sort((a, b) => b.weight - a.weight)[0].angle;
  const budget = targetArea ? Math.max(40, targetArea * 1.6) : Math.max(240, typicalArea * 4);
  const half = Math.sqrt(budget) / 2, c = Math.cos(axis), s = Math.sin(axis);
  const window = close([[-half, -half], [half, -half], [half, half], [-half, half]]
    .map(([x, y]) => ({ x: anchor.x + x * c - y * s, y: anchor.y + x * s + y * c })));
  const room = points(clip.intersection([polygon(component)], [polygon([window])]))
    .find((rings) => contains(rings, anchor));
  if (!room) return null;
  // The probe window limits the search. Only use it if a real boundary
  // cuts the candidate room, including a single road or building edge.
  const windowEnds = window.slice(1);
  for (const boundary of room)
    for (let i = 1; i < boundary.length; i++) {
      const a = boundary[i - 1], b = boundary[i];
      if (cropEdge(a, b) || Math.hypot(b.x - a.x, b.y - a.y) < 1) continue;
      if (windowEnds.some((end, j) =>
        pointDistance(a, window[j], end) < 0.01 && pointDistance(b, window[j], end) < 0.01)) continue;
      return { rings: room, anchor, axis };
    }
  return null;
}
