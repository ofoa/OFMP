import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { addFeature, createProject, validateProject } from '../../src/editor/model/model.js';
import { serializeProject } from '../../src/editor/model/layered-schema.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import {
  appendInnerWay,
  convertFeatureToMultipolygon,
} from '../../src/editor/relation/multipolygon.js';
import { archivePlanetEdits, planetWindow, replacePlanetArea } from '../../src/planet/atlas.js';
import { projectCoordinate } from '../../src/planet/coordinates.js';
import { createPlanet } from '../../src/planet/project.js';
import { cropMap, importMap, placementBox } from '../../src/planet/transfer.js';
import { relationTypeOf } from '../../src/editor/model/relation-catalog.js';
import { planetVectorSVG } from '../../src/planet/vector-preview.js';

globalThis.crypto ??= webcrypto;

const square = (x, y, size) => [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size },
];

function canonicalSource() {
  const project = createProject();
  project.extent = { width: 100, height: 100 };
  const outer = addFeature(project, 'water', square(0, 0, 100), {
    properties: { 'custom:owner': 'city' },
    style: { color: '#123456' },
  });
  const relation = convertFeatureToMultipolygon(project, outer.id);
  const inner = appendInnerWay(project, relation.id, square(25, 25, 25));
  return { project, relation, outer, inner };
}

test('planet import, window materialization and full-geometry writeback keep a complete multipolygon', () => {
  const source = canonicalSource();
  const planet = createPlanet();
  const box = placementBox(source.project, planet.extensions.planet, { longitude: 20, latitude: 30 });
  const mapping = importMap(planet, source.project, box, false, { adopt: false });
  const relationId = mapping.relationIds.get(source.relation.id);
  const outerId = mapping.featureIds.get(source.outer.id);
  const innerId = mapping.featureIds.get(source.inner.id);
  archivePlanetEdits(planet);

  assert.equal(planet.relations.filter((relation) => relation.id === relationId).length, 1);
  assert.ok(planet.extensions.planetAtlas.features[outerId]);
  assert.ok(planet.extensions.planetAtlas.features[innerId]);
  assert.equal(planet.extensions.planetAtlas.features[outerId].holes, undefined);
  assert.equal(planet.extensions.planetAtlas.features[innerId].holes, undefined);

  const loaded = validateProject(JSON.parse(serializeProject(planet)));
  const local = planetWindow(loaded, box, { local: true, detached: true });
  const relation = local.relations.find((item) => item.id === relationId);
  assert.ok(relation);
  assert.deepEqual(new Set(relation.members.map((member) => member.ref)), new Set([outerId, innerId]));
  assert.deepEqual(new Set(local.features.map((feature) => feature.id)), new Set([outerId, innerId]));
  assert.ok(local.features.every((feature) => feature.category === 'relation_part'));

  relation.properties['custom:edited'] = true;
  local.extensions.planetOrigin = {
    planet: structuredClone(loaded.extensions.planet),
    box,
    editMode: 'full-geometry',
  };
  replacePlanetArea(loaded, local, box);

  assert.equal(loaded.relations.filter((item) => item.id === relationId).length, 1);
  const again = planetWindow(loaded, box, { local: true, detached: true });
  const written = again.relations.find((item) => item.id === relationId);
  assert.ok(written);
  assert.equal(written.properties['custom:edited'], true);
  assert.deepEqual(new Set(written.members.map((member) => member.ref)), new Set([outerId, innerId]));
  assert.equal(again.features.some((feature) => feature.holes?.length), false);
});

test('cropMap keeps a multipolygon relation and writes file-shaped tags', () => {
  const source = canonicalSource();
  const planet = createPlanet();
  const box = placementBox(source.project, planet.extensions.planet, { longitude: 20, latitude: 30 });
  importMap(planet, source.project, box, false, { adopt: false });
  archivePlanetEdits(planet);

  const window = planetWindow(planet, box);
  const crop = cropMap(window, box);
  const relation = crop.relations.find((item) => relationTypeOf(item) === 'multipolygon');
  assert.ok(relation);
  assert.deepEqual(
    new Set(relation.members.map((member) => member.role)),
    new Set(['outer', 'inner']),
  );
  for (const member of relation.members)
    assert.ok(crop.features.some((feature) => feature.id === member.ref), member.ref);

  const saved = JSON.parse(serializeProject(crop));
  const savedTags = [
    ...Object.values(saved.entities.osm.ways || {}).flatMap((way) => Object.keys(way.tags || {})),
    ...Object.values(saved.entities.osm.relations || {}).flatMap((rel) => Object.keys(rel.tags || {})),
  ];
  assert.deepEqual(savedTags.filter((key) => key.startsWith('osm:')), []);
  assert.equal(JSON.stringify(saved).includes('"osm:osm:'), false);
});

test('planet overview SVG renders multipolygon relations', () => {
  const source = canonicalSource();
  const planet = createPlanet();
  const box = placementBox(source.project, planet.extensions.planet, { longitude: 20, latitude: 30 });
  importMap(planet, source.project, box, false, { adopt: false });
  archivePlanetEdits(planet);

  const window = planetWindow(planet, box);
  const relation = window.relations.find((item) => relationTypeOf(item) === 'multipolygon');
  assert.ok(relation);
  const svg = planetVectorSVG(window, { scale: 0.01, layoutScale: 1, labels: false });
  assert.ok(svg.includes(`data-relation-id="${relation.id}"`));
});

test('old planet-atlas holes migrate through history restore once and retain stable ids', () => {
  const legacy = createPlanet();
  const center = projectCoordinate(0, 0, legacy.extensions.planet);
  const outer = addFeature(legacy, 'water', square(center.x - 500, center.y - 500, 1000));
  outer.holes = [square(center.x - 100, center.y - 100, 200).map((point) => {
    const id = crypto.randomUUID();
    legacy.nodes[id] = point;
    return id;
  })];
  archivePlanetEdits(legacy);
  const oldSnapshot = JSON.stringify(legacy);

  const codec = new HistoryCodec();
  codec.capture(createPlanet());
  const restored = codec.restore(oldSnapshot);
  const relation = restored.relations.find((item) => item.type === 'multipolygon');
  assert.ok(relation);
  assert.equal(relation.id, `${outer.id}:multipolygon`);
  assert.equal(relation.category, 'water');
  assert.deepEqual(relation.members.map((member) => member.role).sort(), ['inner', 'outer']);
  assert.equal(Object.values(restored.extensions.planetAtlas.features)
    .some((feature) => feature.holes?.length), false);
  assert.equal(Object.keys(restored.extensions.planetAtlas.features).length, 2);

  const featureIds = Object.keys(restored.extensions.planetAtlas.features).sort();
  const saved = JSON.parse(serializeProject(restored));
  const roundTrip = validateProject(saved);
  assert.deepEqual(Object.keys(roundTrip.extensions.planetAtlas.features).sort(), featureIds);
  assert.equal(roundTrip.relations.filter((item) => item.id === relation.id).length, 1);

  const box = { x: center.x - 50, y: center.y - 50, w: 100, h: 100 };
  const window = planetWindow(roundTrip, box, { local: true, detached: true });
  assert.equal(window.relations.filter((item) => item.id === relation.id).length, 1);
  assert.equal(window.features.length, 2, 'hitting one ring materializes the complete member set');
});
