import {
  clip,
  polygon,
  points,
  area,
  contains,
  offset,
  simplifyRing,
  close,
  pointDistance,
} from './parcel-geometry.mjs';
import { polygonArea, selfIntersects } from './geometry.mjs';
import { openGapEnvelope } from './open-gap-envelope.mjs';
// A bounded infill plot is a search target for source footprints. Rows and source-block
// placement keep their source footprints; an arbitrary working window is
// never a plot boundary.
function visibleOutline(rings, point) {
  const segments = rings.flatMap((r) => r.slice(1).map((b, i) => [r[i], b]));
  const angles = rings
    .flat()
    .flatMap((p) => {
      const a = Math.atan2(p.y - point.y, p.x - point.x);
      return [a - 1e-7, a, a + 1e-7];
    })
    .sort((a, b) => a - b);
  return close(
    angles
      .map((angle) => {
        const dx = Math.cos(angle),
          dy = Math.sin(angle);
        let distance = Infinity;
        for (const [a, b] of segments) {
          const ex = b.x - a.x,
            ey = b.y - a.y,
            den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-12) continue;
          const t = ((a.x - point.x) * ey - (a.y - point.y) * ex) / den,
            u = ((a.x - point.x) * dy - (a.y - point.y) * dx) / den;
          if (t >= 0 && u >= -1e-8 && u <= 1 + 1e-8) distance = Math.min(distance, t);
        }
        return Number.isFinite(distance) ? { x: point.x + dx * distance, y: point.y + dy * distance } : null;
      })
      .filter(Boolean),
  );
}
export function gapEnvelope(environment, point, searchReach) {
  const component = points(environment.soft).find((p) => contains(p, point));
  if (!component) return null;
  // A narrow leftover passage is not part of the building envelope. Use the
  // thickness at the click, so a normal long/tapered room remains intact.
  let thickness = Infinity;
  const boundary = component.flatMap((r) => r.slice(1).map((b, i) => [r[i], b]));
  const distance = (angle) => {
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    let best = Infinity;
    for (const [a, b] of boundary) {
      const ex = b.x - a.x,
        ey = b.y - a.y,
        den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-10) continue;
      const t = ((a.x - point.x) * ey - (a.y - point.y) * ex) / den,
        u = ((a.x - point.x) * dy - (a.y - point.y) * dx) / den;
      if (t >= 0 && u >= 0 && u <= 1) best = Math.min(best, t);
    }
    return best;
  };
  for (let i = 0; i < 24; i++)
    thickness = Math.min(thickness, distance((i * Math.PI) / 24) + distance((i * Math.PI) / 24 + Math.PI));
  const radius = Math.min(5, Math.max(2, thickness * 0.3));
  const cores = points(offset([polygon(component)], -radius));
  const distanceTo = (p) =>
    contains(p, point) ? 0 : Math.min(...p.flatMap((r) => r.slice(1).map((b, i) => pointDistance(point, r[i], b))));
  const core = cores.filter((p) => distanceTo(p) <= radius + 0.05).sort((a, b) => distanceTo(a) - distanceTo(b))[0];
  const opened = core
    ? points(clip.intersection(offset([polygon(core)], radius), [polygon(component)])).find((p) => contains(p, point))
    : null;
  const plot = opened || component;
  let outline = plot.length === 1 ? plot[0] : visibleOutline(plot, point);
  const size = polygonArea(outline);
  if (outline.some((p) => Math.hypot(p.x - point.x, p.y - point.y) > searchReach))
    return openGapEnvelope(environment, point, searchReach);
  // Do not grow a building to the edge of the context's artificial crop.
  if (
    environment.windowBounds &&
    outline.some(
      (p) =>
        Math.min(
          p.x - environment.windowBounds.minX,
          environment.windowBounds.maxX - p.x,
          p.y - environment.windowBounds.minY,
          environment.windowBounds.maxY - p.y,
        ) < 0.05,
    )
  )
    return openGapEnvelope(environment, point, searchReach);
  let shape = offset([polygon([outline])], -0.65);
  let selected = points(shape)
    .filter((p) => p.length === 1 && contains(p, point))
    .sort((a, b) => polygonArea(b[0]) - polygonArea(a[0]))[0];
  if (!selected) return null;
  // Remove tiny crenellations, keeping the exact free-space constraint. A
  // simpler envelope gives stable shape descriptors along sampled roads.
  for (const tolerance of [1.1, 0.7, 0.35, 0.12]) {
    const candidate = simplifyRing(selected[0], tolerance);
    if (candidate.length > 18 || selfIntersects(candidate)) continue;
    if (area(clip.difference([polygon([candidate])], environment.soft)) > 0.003) continue;
    if (!environment.fits(candidate, true)) continue;
    // At least one useful 2 m core, rather than a long unbuildable crack.
    if (!offset([polygon([candidate])], -1).length) continue;
    if (polygonArea(candidate) < Math.max(18, size * 0.55)) continue;
    return candidate;
  }
  return null;
}
