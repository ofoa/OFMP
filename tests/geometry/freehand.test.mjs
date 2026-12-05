import test from 'node:test';
import assert from 'node:assert/strict';
import { smoothFreehand, sampleFreehand, freehandActivated } from "../../src/editor/geometry/freehand.js";

const length = points => points.reduce((sum, p, i) => sum + (i
  ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
const roughness = points => points.reduce((sum, p, i) => {
  if (!i || i === points.length - 1) return sum;
  const a = points[i - 1], b = points[i + 1];
  const first = Math.atan2(p.y - a.y, p.x - a.x), second = Math.atan2(b.y - p.y, b.x - p.x);
  return sum + Math.abs(Math.atan2(Math.sin(second - first), Math.cos(second - first)));
}, 0);

test('freehand removes high-frequency hand tremor while preserving exact endpoints', () => {
  const raw = Array.from({ length: 501 }, (_, i) => ({ x: i, y: 30 * Math.sin(i / 120) + (i % 2 ? 1.5 : -1.5) }));
  const result = smoothFreehand(raw);
  assert.deepEqual(result[0], raw[0]);
  assert.deepEqual(result.at(-1), raw.at(-1));
  assert.ok(roughness(result) < roughness(raw) / 10);
  assert.ok(result.length < raw.length / 2);
  assert.ok(result.every(p => Math.abs(p.y - 30 * Math.sin(p.x / 120)) < 3));
  assert.deepEqual(result, smoothFreehand(raw), 'the same gesture produces the same geometry');
});

test('resampling handles unequal pointer rates without changing the traced shape', () => {
  const sparse = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 80 }, { x: 100, y: 80 }];
  const dense = sparse.flatMap((a, i) => {
    const b = sparse[i + 1];
    if (!b) return [a];
    return Array.from({ length: 50 }, (_, j) => ({ x: a.x + (b.x - a.x) * j / 50, y: a.y + (b.y - a.y) * j / 50 }));
  });
  const a = smoothFreehand(sparse), b = smoothFreehand(dense);
  assert.equal(a.length, b.length);
  assert.ok(a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) < 1e-8));
});

test('freehand detail preserves more of the gesture without moving its endpoints', () => {
  const raw = Array.from({ length: 351 }, (_, i) => ({
    x: i, y: 16 * Math.sin(i / 36) + 3.5 * Math.sin(i / 3.5),
  }));
  const paths = ['smooth', 'balanced', 'detail'].map(detail => smoothFreehand(raw, 1, detail));
  assert.deepEqual(paths[1], smoothFreehand(raw));
  for (const path of paths) {
    assert.deepEqual(path[0], raw[0]);
    assert.deepEqual(path.at(-1), raw.at(-1));
  }
  assert.ok(paths[0].length < paths[1].length && paths[1].length < paths[2].length);
  assert.ok(length(paths[0]) < length(paths[1]) && length(paths[1]) < length(paths[2]));
});

test('smoothing is screen-space consistent across map scales', () => {
  const raw = Array.from({ length: 151 }, (_, i) => ({ x: i, y: 20 * Math.sin(i / 25) + Math.sin(i * 2) }));
  const a = smoothFreehand(raw, 1), b = smoothFreehand(raw.map(p => ({ x: p.x * 1000, y: p.y * 1000 })), .001);
  assert.equal(a.length, b.length);
  assert.ok(a.every((p, i) => Math.hypot(p.x - b[i].x / 1000, p.y - b[i].y / 1000) < 1e-8));
});

test('intentional loops and tight direction changes survive the local filter', () => {
  const loop = Array.from({ length: 241 }, (_, i) => ({ x: 40 * Math.cos(i * Math.PI / 120), y: 40 * Math.sin(i * Math.PI / 120) }));
  const result = smoothFreehand(loop);
  assert.ok(length(result) > 240 && length(result) < 260);
  assert.ok(result.every(p => Math.hypot(p.x, p.y) > 38));
  const turn = smoothFreehand([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 5 }]);
  assert.ok(Math.max(...turn.map(p => p.x)) > 97);
  assert.ok(turn.every(p => p.x >= 0 && p.x <= 100.1 && p.y >= -.1 && p.y <= 5.1));
});

test('stationary, duplicate and invalid samples remain finite without zero segments', () => {
  assert.deepEqual(smoothFreehand([{ x: 2, y: 4 }, { x: 2, y: 4 }, { x: NaN, y: 2 }]), [{ x: 2, y: 4 }]);
  assert.deepEqual(smoothFreehand([]), []);
  const result = smoothFreehand([{ x: 0, y: 0 }, { x: .001, y: 0 }, { x: 1, y: 1 }]);
  assert.equal(result.length, 2);
});

test('sampling stays bounded and activation separates clicks from held drags', () => {
  const stroke = { start: { x: 0, y: 0 }, points: [{ x: 0, y: 0 }], scale: 1, time: 0 };
  assert.equal(freehandActivated(stroke, { x: 3, y: 0 }, 500), false);
  assert.equal(freehandActivated(stroke, { x: 8, y: 0 }, 40), false);
  assert.equal(freehandActivated(stroke, { x: 8, y: 0 }, 150), true);
  assert.equal(freehandActivated(stroke, { x: 20, y: 0 }, 40), true);
  for (let i = 1; i <= 40000; i++) sampleFreehand(stroke, { x: i, y: 10 * Math.sin(i / 40) });
  assert.ok(stroke.points.length <= 16384);
  const result = smoothFreehand(stroke.points);
  assert.deepEqual(result.at(-1), stroke.points.at(-1));
  assert.ok(result.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
});
