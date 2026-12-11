import test from 'node:test';
import assert from 'node:assert/strict';
import { SketchBitmap, brushRegion, combineRegions, contourRings, flipRegion, intersectRegions,
  polygonSelection, rasterizeRegion, regionBounds, shiftRegion } from '../../src/editor/sketch/bitmap.js';
import { fitSketchRegion } from '../../src/editor/sketch/fit.js';
import { polygonArea } from '../../src/editor/geometry/line-math.js';
import { validArea } from '../../src/editor/geometry/topology.js';
import { planetSketchWindow, writePlanetSketchWindow } from '../../src/editor/sketch/storage.js';

const cells = region => [...region.values()].flat().reduce((n, [a, b]) => n + b - a, 0);

test('bitmap selection supports disjoint areas, holes and overlapping moves without erasing unselected ink', () => {
  const mask = combineRegions(new Map([[0, [[0, 4]]]]), new Map([[0, [[6, 10]]]]), 'add');
  const reduced = combineRegions(mask, new Map([[0, [[1, 3], [6, 7]]]]), 'subtract');
  assert.deepEqual(reduced, new Map([[0, [[0, 1], [3, 4], [7, 10]]]]));
  const bitmap = new SketchBitmap({ rows: [[0, -1, 9], [1, 2, 5]] });
  const ink = intersectRegions(bitmap.rows, reduced);
  bitmap.applyRegion(ink, false);
  bitmap.applyRegion(shiftRegion(ink, 1, 0), true);
  assert.deepEqual(bitmap.record().rows, [[0,-1,0,1,3,4,7,8,10], [1,2,5]]);
  assert.deepEqual(flipRegion(ink, regionBounds(reduced), true).get(0), [[1, 3], [6, 7], [9, 10]]);
});

test('cross-layer paste converts coverage between different pixel sizes and grid origins', () => {
  const ink = new Map([[2, [[3, 4], [5, 6]]], [3, [[3, 4]]]]);
  const from = { x: 3, y: 2 };
  const fine = rasterizeRegion(ink, 2, from, { x: 10, y: -4 });
  assert.equal(cells(fine), 12);
  assert.deepEqual(fine.get(-4), [[10, 12], [14, 16]]);
  assert.deepEqual(fine.get(-2), [[10, 12]]);
  const coarse = rasterizeRegion(ink, 0.25, from, { x: -2.75, y: 4.5 });
  assert.deepEqual(coarse, new Map([[4, [[-3, -2]]]]));
});

test('a sparse sketch fills enclosed regions and erases only within its freeform selection', () => {
  const bitmap = new SketchBitmap();
  bitmap.apply(0, 0, 11, true);
  bitmap.apply(10, 0, 11, true);
  for (let y = 1; y < 10; y++) {
    bitmap.apply(y, 0, 1, true);
    bitmap.apply(y, 10, 11, true);
  }
  bitmap.apply(20, 20, 21, true);
  assert.equal(bitmap.component({ x: 15, y: 15 }, { blank: true }), null);
  const inner = bitmap.component({ x: 1, y: 1 }, { blank: true });
  assert.equal(cells(inner), 81);
  assert.equal(bitmap.applyRegion(inner, true), true);
  const shape = polygonSelection([{ x: 1, y: 1 }, { x: 6, y: 1 }, { x: 1, y: 6 }]);
  bitmap.applyRegion(bitmap.rows, false, shape);
  assert.equal(cells(bitmap.component({ x: 0, y: 0 })), 111);
  assert.equal(cells(bitmap.component({ x: 20, y: 20 })), 1);
  assert.deepEqual(new SketchBitmap(JSON.parse(JSON.stringify(bitmap.record()))).record(), bitmap.record());
});

test('a sparse brush covers low-frequency pointer samples continuously', () => {
  const bitmap = new SketchBitmap(undefined, 0.5);
  bitmap.applyRegion(brushRegion({ x: -12.5, y: -3.5 }, { x: 300.5, y: 400.5 }, 5), true);
  const region = bitmap.component({ x: 300.5, y: 400.5 });
  assert.ok(region.size > 390);
  assert.equal(cells(region), cells(bitmap.rows));
  assert.equal(cells(brushRegion({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 5)), 21);
});

test('contour fitting retains a hole and produces valid geometry at large world coordinates', () => {
  const bitmap = new SketchBitmap(undefined, 0.5, { x: 20_000_000, y: 20_000_000 });
  for (let y = 19; y >= 0; y--) {
    bitmap.apply(y, 0, 20, true);
    if (y > 4 && y < 15) bitmap.apply(y, 5, 15, false);
  }
  const region = bitmap.component({ x: 0, y: 0 });
  assert.equal(contourRings(region).length, 2);
  const [exact] = fitSketchRegion(bitmap, region, { precision: 0 });
  assert.equal(exact.length, 2);
  assert.equal(polygonArea(exact[0]) - polygonArea(exact[1]), 75);
  const [fitted] = fitSketchRegion(bitmap, region, { precision: 1, simplify: 0.2 });
  assert.equal(fitted.length, 2);
  assert.ok(validArea(fitted));
  assert.notDeepEqual(fitted, exact);
});

test('a small hole does not make a 100 m fit revert the outer contour to pixel steps', () => {
  const bitmap = new SketchBitmap();
  for (let y = 0; y < 280; y++) {
    const halfWidth = Math.sqrt(1 - ((y + 0.5 - 140) / 140) ** 2) * 190;
    bitmap.apply(y, Math.floor(200 - halfWidth), Math.ceil(200 + halfWidth), true);
    if (y >= 110 && y < 114) bitmap.apply(y, 175, 180, false);
  }
  const region = bitmap.component({ x: 200, y: 140 });
  const [original] = fitSketchRegion(bitmap, region, { precision: 0 });
  const [fitted] = fitSketchRegion(bitmap, region, { precision: 100, simplify: 0.2 });
  assert.equal(fitted.length, 2);
  assert.ok(validArea(fitted));
  assert.ok(fitted[0].length < original[0].length / 5, `Outer ring still has ${fitted[0].length} nodes`);
  assert.ok(polygonArea(fitted[0]) > polygonArea(original[0]) * 0.75);
  assert.ok(polygonArea(fitted[1]) > polygonArea(original[1]) * 0.75);
});

test('simplifying a closed sketch ring preserves its last corner', () => {
  const bitmap = new SketchBitmap();
  for (let y = 0; y < 20; y++) bitmap.apply(y, 0, 30, true);
  const region = bitmap.component({ x: 10, y: 10 });
  const [polygon] = fitSketchRegion(bitmap, region, { precision: 0, simplify: 0.2 });
  assert.equal(polygon[0].length, 4);
  assert.equal(polygonArea(polygon[0]), 600);
});

test('a shallow river bend keeps curvature across the middle at 100 m', () => {
  const bitmap = new SketchBitmap();
  for (let y = 0; y < 600; y++) {
    const bank = Math.round(25 * ((y - 300) / 300) ** 2);
    bitmap.apply(y, bank, bank + 80, true);
  }
  const [polygon] = fitSketchRegion(bitmap, bitmap.component({ x: 40, y: 300 }),
    { precision: 100, simplify: 0.2 });
  assert.ok(validArea(polygon));
  for (const [i, a] of polygon[0].entries()) {
    const b = polygon[0][(i + 1) % polygon[0].length];
    if (Math.max(a.x, b.x) < 45 && Math.min(a.y, b.y) < 425 && Math.max(a.y, b.y) > 175)
      assert.ok(Math.abs(b.y - a.y) < 120, 'The shallow bank must not become a long chord');
  }
});

test('empty selection bounds can be filled and a planet edit preserves the bitmap outside its window', () => {
  const bitmap = new SketchBitmap();
  const limit = { left: 0, top: 0, right: 4, bottom: 4 };
  const selected = polygonSelection([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }]);
  bitmap.applyRegion(bitmap.component({ x: 2, y: 2 }, { blank: true, selection: selected, limit }), true);
  assert.equal(cells(bitmap.rows), 16);
  const project = { extensions: {} }, projection = { editorProjection: 'mercator', radius: 6_378_137 };
  const box = { x: 100, y: 200, w: 8, h: 8 };
  let edited = { extensions: { sketchBitmaps: { park: bitmap.record() } } };
  writePlanetSketchWindow(project, edited, projection, box, 2, new Map());
  assert.deepEqual(planetSketchWindow(project, projection, box, 2).park, bitmap.record());
  const overlap = { ...box, x: 104 };
  const partial = planetSketchWindow(project, projection, overlap, 2);
  assert.equal(cells(new SketchBitmap(partial.park).rows), 8);
  edited = { extensions: { sketchBitmaps: {} } };
  writePlanetSketchWindow(project, edited, projection, overlap, 2, new Map());
  assert.equal(cells(new SketchBitmap(planetSketchWindow(project, projection, box, 2).park).rows), 8);
});
