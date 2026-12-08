import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterDetailWindow } from '../../src/editor/render/raster-detail.js';
import { projectCoordinate } from '../../src/planet/coordinates.js';
import { rasterProjectionSource, projectedRasterWindow, paintProjectedRasterWindow } from '../../src/planet/raster-detail-projection.js';
import { mollweideFrame, mollweideForward, mollweideInverse } from '../../src/planet/mollweide.js';

const size = { width: 32768, height: 16384, previewWidth: 4096, previewHeight: 2048 };

test('raster detail uses the overview when zoomed out and bounds retina windows at native scale', () => {
  assert.equal(rasterDetailWindow(size, { left: 0, top: 0, right: 1, bottom: 1 }, 1200, 900), null);
  assert.equal(rasterDetailWindow(size, { left: 1.1, top: 0, right: 1.3, bottom: 1 }, 1200, 900), null);
  const a = { left: 0.5001, top: 0.2501, right: 0.5201, bottom: 0.2701 };
  const b = { left: 0.5003, top: 0.2502, right: 0.5203, bottom: 0.2702 };
  const first = rasterDetailWindow(size, a, 1200, 900);
  assert.equal(first.width, first.w);
  assert.equal(first.height, first.h);
  assert.equal(first.x % 256, 0);
  assert.deepEqual(rasterDetailWindow(size, b, 1200, 900), first);
  const wide = rasterDetailWindow(size, { left: -.01, top: -.02, right: .1, bottom: .22 }, 3200, 3200);
  assert.equal(wide.x, 0);
  assert.equal(wide.y, 0);
  assert.ok(wide.width <= 2048 && wide.height <= 2048);
});

test('a cropped geographic image retains its detail source and cutout masks', () => {
  const planet = { radius: 6378137, flattening: 0, crs: 'EPSG:3857', editorProjection: 'mercator' };
  const a = projectCoordinate(0, 1, planet), b = projectCoordinate(1, 0, planet);
  const box = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  const record = {
    data: 'preview', rasterData: 'encoded-original', rasterSource: { ...size, format: 'tiff' },
    geo: { size: [size.width, size.height], origin: [0, 1], resolution: [1 / size.width, -1 / size.height],
      keys: { GeographicTypeGeoKey: 4326 }, sourceData: 'preview' },
    geographicCutouts: [{ west: 0, east: 0.5, north: 1, south: 0 }],
  };
  const result = rasterProjectionSource(record, planet, box, size, { width: 2048, height: 2048 });
  assert.equal(result.rasterData, 'encoded-original');
  assert.equal(result.rasterSource.format, 'tiff');
  const closeBox = { ...box, w: box.w / 100, h: box.h / 100 };
  const close = rasterProjectionSource(record, planet, closeBox, size, { width: 2048, height: 2048 });
  assert.ok(close.rasterSource.width < 2048 && close.rasterSource.previewWidth < close.rasterSource.width / 4);
  assert.ok(rasterDetailWindow(close.rasterSource, { left: 0, top: 0, right: 1, bottom: 1 }, 1200, 900));
  const window = { u: .45, v: .25, du: .1, dv: .05, width: 16, height: 16 };
  const { projection } = result.rasterSource;
  const plan = projectedRasterWindow(projection, window);
  assert.ok(plan.sourceWindow.w < size.width / 4);
  const input = new Uint8ClampedArray(plan.sourceWindow.width * plan.sourceWindow.height * 4).fill(255);
  const output = new Uint8ClampedArray(window.width * window.height * 4);
  paintProjectedRasterWindow(projection, window, plan, input, output);
  for (let y = 0; y < window.height; y++) for (let x = 0; x < window.width; x++) {
    assert.equal(output[(y * window.width + x) * 4 + 3], x < 8 ? 0 : 255);
  }
});

test('Mollweide coverage matches the world raster and round-trips a local window', () => {
  const frame = mollweideFrame({ GTCitationGeoKey: 'World_Mollweide', GeogSemiMajorAxisGeoKey: 6378137 });
  const edge = mollweideForward(180, 0, frame);
  assert.ok(Math.abs(edge.x - 18040095.7) < 1);
  for (const [lon, lat] of [[-123.1, 49.2], [139.8, 35.7], [18.4, -34], [-5, 89.5]]) {
    const point = mollweideForward(lon, lat, frame);
    const actual = mollweideInverse(point.x, point.y, frame);
    assert.ok(Math.abs(actual[0] - lon) < 1e-7 && Math.abs(actual[1] - lat) < 1e-7);
  }
});
