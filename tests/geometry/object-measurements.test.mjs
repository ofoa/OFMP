import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject } from '../../src/editor/model/model.js';
import { objectMeasurements, formatObjectMeasurement } from '../../src/editor/geometry/object-measurements.js';
import { ADMIN_RELATION } from '../../src/editor/model/administrative-boundaries.js';
import { groundFrame } from '../../src/planet/ground-transform.js';

globalThis.crypto ||= webcrypto;
const points = pairs => pairs.map(([x, y]) => ({ x, y }));
const square = (x, y, size) => points([[x, y], [x + size, y], [x + size, y + size], [x, y + size]]);

test('one selection measures each line and net polygon area alongside consecutive node runs', () => {
  const p = createProject();
  const line = addFeature(p, 'footway', points([[0, 0], [3, 0], [3, 4], [6, 4], [6, 8], [9, 8]]));
  const corner = 73800000;
  const area = addFeature(p, 'park', square(corner, corner, 10), { holes: [['a', 'b', 'c', 'd']] });
  Object.assign(p.nodes, Object.fromEntries(area.holes[0].map((id, i) => [id, square(corner + 2, corner + 2, 2)[i]])));
  const selected = new Set([line.nodes[0], line.nodes[1], line.nodes[3], line.nodes[4], area.nodes[3], area.nodes[0]]);
  const results = objectMeasurements(p, [line, area], selected);
  assert.deepEqual(results.map(({ kind, value }) => [kind, value]),
    [['nodes', 3], ['nodes', 4], ['area', 96], ['nodes', 10]]);
  assert.deepEqual(results.slice(0, 2).map(({ point }) => [point.x, point.y]), [[1.5, 0], [6, 6]]);
  const offset = (500 - 12) / 96;
  assert.deepEqual(results[2].point, { x: corner + offset, y: corner + offset });
  assert.equal(objectMeasurements(p, [area], new Set(area.nodes))[1].value, 40);
  assert.deepEqual(objectMeasurements(p, [line], new Set(line.nodes)).map(({ kind, value }) => [kind, value]),
    [['length', 17]]);
  assert.deepEqual(objectMeasurements(p, [line], new Set([line.nodes[0]])), []);
});

test('an administrative region measures islands and subtracts holes, and an open relation is ineligible', () => {
  const p = createProject();
  const place = addFeature(p, 'label_town', [{ x: 1, y: 1 }]);
  const unassociated = addFeature(p, 'label_town', [{ x: 112, y: 112 }]);
  const park = addFeature(p, 'park', square(7, 8, 2));
  for (const ring of [square(0, 0, 10), square(3, 3, 2), square(30, 30, 3)]) {
    for (const [i, point] of ring.entries()) {
      const boundary = addFeature(p, 'boundary', [point, ring[(i + 1) % ring.length]]);
      p.relations.push({ type: ADMIN_RELATION, a: place.id, b: boundary.id });
    }
  }
  const measurements = () => objectMeasurements(p, [place, unassociated, park], new Set());
  assert.deepEqual(measurements().map(({ kind, value, point: { x, y } }) => [kind, value, x, y]),
    [['administrative', 105, 1, 1], ['area', 4, 8, 9]]);
  const relation = p.relations.pop();
  assert.deepEqual(measurements().map(({ kind }) => kind), ['area']);
  p.relations.push({ ...relation, b: 'missing' });
  assert.deepEqual(measurements().map(({ kind }) => kind), ['area']);
});

test('object measurements use ground metres in geographic workspaces and adapt label units', () => {
  const p = createProject();
  const planet = { radius: 6378137, flattening: 1 / 298.257223563 };
  const frame = groundFrame({ longitude: 0, latitude: 60 }, planet);
  const line = addFeature(p, 'footway', points([[0, 0], [2400, 0]]));
  const area = addFeature(p, 'park', square(0, 0, 2000));
  const options = { coordinates: { planet, toGeo: q => frame.inverse({ x: q.x / 2, y: q.y / 2 }) } };
  const results = objectMeasurements(p, [line, area], new Set(), options);
  assert.ok(Math.abs(results[0].value - 1200) < 0.01);
  assert.ok(Math.abs(results[1].value - 1e6) < 1);
  assert.equal(formatObjectMeasurement(0.015), '15 mm');
  assert.equal(formatObjectMeasurement(18.5), '18.5 m');
  assert.equal(formatObjectMeasurement(1200), '1.2 km');
  assert.equal(formatObjectMeasurement(0.001, true), '1000 mm²');
  assert.equal(formatObjectMeasurement(18.5, true), '18.5 m²');
  assert.equal(formatObjectMeasurement(1900000, true), '1.9 km²');
});
