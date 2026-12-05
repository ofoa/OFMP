import { simplifyPolylinePoints } from './simplify.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const point = ({ x, y }) => ({ x, y });
const detailSpacing = { detail: 0.55, balanced: 1, smooth: 1.8 };

// Uniform arc-length samples keep the result independent of pointer event
// frequency. Small screen-space windows remove hand tremor, not whole bends.
function resample(points, step, protectTurns = false) {
  const result = [point(points[0])];
  let remaining = step;
  for (let i = 1; i < points.length; i++) {
    let a = points[i - 1];
    const b = points[i];
    let length = distance(a, b);
    while (length >= remaining && length > 1e-12) {
      const t = remaining / length;
      a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      result.push(a);
      length = distance(a, b);
      remaining = step;
    }
    remaining -= length;
    if (protectTurns && points[i + 1]) {
      const previous = points[i - 1], next = points[i + 1];
      const before = distance(previous, b), after = distance(b, next);
      const dot = ((b.x - previous.x) * (next.x - b.x) +
        (b.y - previous.y) * (next.y - b.y)) / (before * after || 1);
      if (dot < -.2 && distance(result.at(-1), b) > step * 1e-6) result.push(point(b));
    }
  }
  if (distance(result.at(-1), points.at(-1)) > step * 1e-6)
    result.push(point(points.at(-1)));
  else result[result.length - 1] = point(points.at(-1));
  return result;
}

function filter(points, limit) {
  const weights = [1, 8, 28, 56, 70, 56, 28, 8, 1];
  return points.map((p, i) => {
    if (!i || i === points.length - 1) return point(p);
    let x = 0, y = 0;
    for (let j = -4; j <= 4; j++) {
      const q = points[Math.max(0, Math.min(points.length - 1, i + j))];
      x += q.x * weights[j + 4] / 256;
      y += q.y * weights[j + 4] / 256;
    }
    const delta = Math.hypot(x - p.x, y - p.y);
    const before = points[Math.max(0, i - 3)], after = points[Math.min(points.length - 1, i + 3)];
    const dot = ((p.x - before.x) * (after.x - p.x) + (p.y - before.y) * (after.y - p.y)) /
      (distance(before, p) * distance(p, after) || 1);
    const weight = Math.min(1, (dot < -.5 ? limit * .1 : limit) / (delta || 1));
    return { x: p.x + (x - p.x) * weight, y: p.y + (y - p.y) * weight };
  });
}

function tangent(previous, p, next) {
  if (!previous) return { x: next.x - p.x, y: next.y - p.y };
  if (!next) return { x: p.x - previous.x, y: p.y - previous.y };
  const before = distance(previous, p), after = distance(p, next);
  if (!before || !after) return { x: 0, y: 0 };
  const x = (p.x - previous.x) / before + (next.x - p.x) / after;
  const y = (p.y - previous.y) / before + (next.y - p.y) / after;
  // Limit control lengths at reversals so intentional tight turns and loops
  // cannot acquire a spline overshoot far outside the sampled gesture.
  const length = Math.min(before, after);
  return { x: x * length / 2, y: y * length / 2 };
}

const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
function chordDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1,
    ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
function flatten(a, b, c, d, tolerance, result, depth = 0) {
  if (depth >= 10 || Math.max(chordDistance(b, a, d), chordDistance(c, a, d)) <= tolerance) {
    if (distance(result.at(-1), d) > tolerance * 1e-6) result.push(point(d));
    return;
  }
  const ab = midpoint(a, b), bc = midpoint(b, c), cd = midpoint(c, d);
  const abc = midpoint(ab, bc), bcd = midpoint(bc, cd), middle = midpoint(abc, bcd);
  flatten(a, ab, abc, middle, tolerance, result, depth + 1);
  flatten(middle, bcd, cd, d, tolerance, result, depth + 1);
}

export function smoothFreehand(points, scale = 1, detail = 'balanced') {
  const unit = 1 / Math.max(1e-9, Number.isFinite(scale) ? scale : 1);
  const spacing = unit * (detailSpacing[detail] ?? 1);
  const clean = [];
  for (const p of points) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    if (!clean.length || distance(clean.at(-1), p) > .05 * unit) clean.push(point(p));
  }
  if (clean.length < 3) return clean;
  const length = clean.reduce((sum, p, i) => sum + (i ? distance(clean[i - 1], p) : 0), 0);
  // Bounded sampling protects long strokes without dropping their endpoints.
  const step = Math.max(2 * spacing, length / 8192);
  let samples = resample(clean, step);
  samples = filter(filter(samples, 1.5 * spacing), 1.5 * spacing);
  const anchors = resample(samples, Math.max(6 * spacing, step * 3), true);
  const closed = distance(clean[0], clean.at(-1)) < .05 * unit && length > 24 * unit;
  const result = [point(anchors[0])];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1], d = anchors[i];
    const start = tangent(anchors[i - 2] || (closed ? anchors.at(-2) : null), a, d);
    const end = tangent(a, d, anchors[i + 1] || (closed ? anchors[1] : null));
    flatten(a, { x: a.x + start.x / 3, y: a.y + start.y / 3 },
      { x: d.x - end.x / 3, y: d.y - end.y / 3 }, d, .35 * spacing, result);
  }
  result[0] = point(clean[0]);
  result[result.length - 1] = point(clean.at(-1));
  if (result.length <= 512) return simplifyPolylinePoints(result, .25 * spacing);
  const compact = [];
  for (let from = 0; from < result.length - 1; from += 255) {
    const part = simplifyPolylinePoints(result.slice(from, from + 256), .25 * spacing);
    compact.push(...(from ? part.slice(1) : part));
  }
  return compact;
}

export function sampleFreehand(stroke, q) {
  if (distance(stroke.points.at(-1), q) < 1 / stroke.scale) return;
  stroke.points.push(point(q));
  // Keep the gesture buffer bounded. Geometry fitting is done once on release.
  if (stroke.points.length > 16384)
    stroke.points = stroke.points.filter((_, i) => i % 2 === 0 || i === stroke.points.length - 1);
}

export function freehandActivated(stroke, q, now) {
  const moved = distance(stroke.start, q) * stroke.scale;
  return moved >= 16 || (moved >= 6 && now - stroke.time >= 100);
}
