import '../../vendor/clipper.js';
import { simplifyPolylinePoints } from '../geometry/simplify-kernel.js';
import { validArea } from '../geometry/topology.js';
import { contourRings } from './bitmap.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function simplifyRing(points, tolerance) {
  return simplifyPolylinePoints([...points, points[0]], tolerance).slice(0, -1);
}

function signedDoubleArea(ring) {
  return ring.reduce((area, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return area + p.x * q.y - q.x * p.y;
  }, 0);
}

function preservesContour(ring, originalArea) {
  const ratio = signedDoubleArea(ring) / originalArea;
  return ring.length >= 3 && ratio >= 0.75 && ratio <= 1.25;
}

function splineRing(ring, spacing, sampleTolerance) {
  const lengths = ring.map((point, i) => distance(point, ring[(i + 1) % ring.length]));
  const perimeter = lengths.reduce((sum, length) => sum + length, 0);
  const count = Math.max(12, Math.ceil(perimeter / spacing));
  let knots = [], edge = 0, start = 0;
  for (let i = 0; i < count; i++) {
    const at = perimeter * i / count;
    while (edge < lengths.length - 1 && at > start + lengths[edge]) start += lengths[edge++];
    knots.push(lerp(ring[edge], ring[(edge + 1) % ring.length], (at - start) / lengths[edge]));
  }

  // Filter raster steps along the contour, including across the ring seam.
  knots = knots.map((point, i) => lerp(point, lerp(knots[(i + count - 1) % count], knots[(i + 1) % count], 0.5), 0.5));

  // Convert each span of the periodic cubic B-spline into Bézier controls.
  const result = [];
  const splineKnot = (a, b, c) => lerp(b, lerp(a, c, 0.5), 1 / 3);
  for (let i = 0; i < count; i++) {
    const a = knots[(i + count - 1) % count], b = knots[i];
    const c = knots[(i + 1) % count], d = knots[(i + 2) % count];
    const p = splineKnot(a, b, c), q = lerp(b, c, 1 / 3);
    const r = lerp(b, c, 2 / 3), s = splineKnot(b, c, d);
    const secondDifference = Math.max(
      2 * distance(q, lerp(p, r, 0.5)),
      2 * distance(r, lerp(q, s, 0.5)),
    );
    const steps = Math.max(1, Math.ceil(Math.sqrt(0.75 * secondDifference / sampleTolerance)));
    for (let j = 0; j < steps; j++) {
      const t = j / steps, left = lerp(p, q, t), middle = lerp(q, r, t), right = lerp(r, s, t);
      result.push(lerp(lerp(left, middle, t), lerp(middle, right, t), t));
    }
  }
  return result;
}

function fitPolygon(original, precision, sampleTolerance) {
  const areas = original.map(signedDoubleArea);
  for (let spacing = Math.max(2, precision / 3); spacing >= 1; spacing *= 0.5) {
    const fitted = original.map((ring, i) => {
      const candidate = splineRing(ring, spacing, sampleTolerance);
      return preservesContour(candidate, areas[i]) ? candidate : ring;
    });
    if (validArea(fitted)) return fitted;
  }
  return original;
}

export function fitSketchRegion(bitmap, region, { precision, simplify = 0 }) {
  const rings = contourRings(region);
  if (!rings.length) return [];
  const origin = { ...rings[0][0] };
  for (const ring of rings) for (const point of ring) {
    point.x -= origin.x;
    point.y -= origin.y;
  }
  // Reversing the traversal order of strokes must not turn a hole into
  // the exterior. Clockwise outlines have positive area in canvas coordinates.
  rings.sort((a, b) => signedDoubleArea(b) - signedDoubleArea(a));
  // Normalize pinches where diagonal pixels meet at a single grid corner.
  // All other contours already have the same outer and hole topology.
  let polygons = [rings];
  if (!validArea(rings)) {
    const { Clipper, PolyTree, PolyType, ClipType, PolyFillType, JS } = globalThis.ClipperLib;
    const clip = new Clipper(Clipper.ioStrictlySimple), result = new PolyTree();
    clip.AddPaths(rings.map(ring => ring.map(({ x, y }) => ({ X: x, Y: y }))), PolyType.ptSubject, true);
    clip.Execute(ClipType.ctUnion, result, PolyFillType.pftEvenOdd, PolyFillType.pftEvenOdd);
    polygons = JS.PolyTreeToExPolygons(result).map(({ outer, holes }) => [outer, ...holes]
      .map(ring => ring.map(({ X, Y }) => ({ x: X, y: Y }))));
  }
  precision /= bitmap.pixelSize;
  simplify /= bitmap.pixelSize;
  // Increasing the fit tolerance should not make the curve itself coarser.
  const sampleTolerance = Math.min(0.2 / bitmap.pixelSize, 0.25, precision / 16);
  return polygons.map(original => {
    const usable = precision >= 1e-7 ? fitPolygon(original, precision, sampleTolerance) : original;
    if (!simplify) return usable;
    const reduced = usable.map(ring => {
      const candidate = simplifyRing(ring, simplify);
      return preservesContour(candidate, signedDoubleArea(ring)) ? candidate : ring;
    });
    return validArea(reduced) ? reduced : usable;
  }).map(polygon => polygon.map(ring => ring.map(point => bitmap.world({
    x: point.x + origin.x, y: point.y + origin.y,
  }))));
}
