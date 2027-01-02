import test from 'node:test';
import assert from 'node:assert/strict';
import { addFeature, createProject, demoProject } from '../../src/editor/model/model.js';
import { ADMIN_RELATION } from '../../src/editor/model/administrative-boundaries.js';
import { cityScopes, cityStatistics } from '../../src/editor/geometry/city-statistics.js';
import { statisticsCSV } from '../../src/editor/ui/city-statistics.js';

const square = (x, y, size) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
function district(p, name, population, rings) {
  const place = addFeature(p, 'label_city', [{ x: 1, y: 1 }], { name });
  place.properties.population = population;
  for (const ring of rings) ring.forEach((a, i) => {
    const line = addFeature(p, 'boundary', [a, ring[(i + 1) % ring.length]]);
    p.relations.push({ type: ADMIN_RELATION, a: place.id, b: line.id });
  });
  return place;
}

test('closed districts include islands and exclude holes, without summing nested population', () => {
  const p = createProject();
  district(p, 'City', '1200', [square(0, 0, 10), square(3, 3, 2), square(20, 0, 4)]);
  district(p, 'Town', 400, [square(1, 1, 1)]);
  district(p, 'Open', 10, [square(30, 30, 10)]);
  p.relations.pop();
  addFeature(p, 'street', [{ x: -1, y: 4 }, { x: 30, y: 4 }]);
  addFeature(p, 'metro', [{ x: 1, y: -1 }, { x: 1, y: 14 }]);
  for (const x of [1, 4, 15, 21]) addFeature(p, 'bus_stop', [{ x, y: 4 }]);
  addFeature(p, 'residential', square(-1, -1, 20));
  addFeature(p, 'house', square(9, 9, 3));
  const scopes = cityScopes(p);
  assert.deepEqual(scopes.map(s => s.population), [null, 1200, 400]);
  const result = cityStatistics(p, scopes[1]);
  assert.equal(result.area, 112);
  assert.equal(result.road, 12);
  assert.equal(result.rail, 10);
  assert.equal(result.bus_stop, 2);
  assert.equal(result.footprint, 1);
  assert.equal(result.land.get('residential'), 96);
});

test('canvas clips polygons, subtracts courtyards and excludes objects outside the extent', () => {
  const p = createProject();
  p.extent = { width: 100, height: 100 };
  const building = addFeature(p, 'building', square(-10, -10, 30));
  const hole = square(1, 1, 5);
  building.holes = [hole.map((point, i) => { p.nodes['hole' + i] = point; return 'hole' + i; })];
  addFeature(p, 'house', square(110, 110, 10));
  addFeature(p, 'park', square(50, 50, 10));
  addFeature(p, 'rail_station', [{ x: 0, y: 0 }]);
  addFeature(p, 'metro_station', [{ x: 101, y: 100 }]);
  const before = structuredClone(p);
  const result = cityStatistics(p, cityScopes(p)[0]);
  assert.equal(result.area, 10000);
  assert.equal(result.footprint, 375);
  assert.equal(result.buildings, 1);
  assert.equal(result.land.get('park'), 100);
  assert.equal(result.rail_station, 1);
  assert.equal(result.metro_station, 0);
  assert.deepEqual(p, before);
});

test('count smart road source once, exclude runways, ferries and bad geometry', () => {
  const p = createProject();
  const nodes = [{ x: 1, y: 1 }, { x: 4, y: 5 }];
  const source = addFeature(p, 'primary', nodes);
  source.extensions.smartRoad = { enabled: true };
  const member = addFeature(p, 'footway', nodes);
  member.extensions.smartPart = { runtime: 3, materialized: true, parent: source.id };
  for (const id of ['runway', 'ferry', 'rail']) addFeature(p, id, nodes);
  addFeature(p, 'street', nodes).nodes.push('missing');
  const result = cityStatistics(p, cityScopes(p)[0]);
  assert.equal(result.road, 5);
  assert.equal(result.rail, 5);
  assert.equal(result.skipped, 1);
});

test('blank population stays unknown and explicit zero stays zero', () => {
  const p = createProject();
  district(p, 'A', '', [square(0, 0, 10)]);
  district(p, 'B', 0, [square(15, 0, 10)]);
  assert.deepEqual(cityScopes(p).map(s => s.population), [null, null, 0]);
});

test('demo project has roads and land use, and empty maps are valid', () => {
  const p = demoProject(), empty = createProject();
  const result = cityStatistics(p, cityScopes(p)[0]);
  assert.ok(result.road > 0 && result.land.size >= 2);
  assert.equal(cityStatistics(empty, cityScopes(empty)[0]).road, 0);
});

test('CSV exports numeric values, escapes names and neutralizes formulas', () => {
  const csv = statisticsCSV('=City,"B"', [['+test', 12.3456, 'm²'], ['Population', null, '']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(csv.split('\r\n')[1], `"'=City,""B""","'+test",12.3456,"m²"`);
  assert.ok(csv.endsWith('"Population","",""'));
});
