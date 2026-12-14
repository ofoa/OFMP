import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { addFeature, createProject, validateProject } from '../../src/editor/model/model.js';
import { serializeProject } from '../../src/editor/model/layered-schema.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { osmTagObject } from '../../src/editor/entities/tag-keys.js';

globalThis.crypto ??= webcrypto;

const square = (x, y, size) => [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size },
];

function legacyAreaProject() {
  const project = createProject();
  const area = addFeature(project, 'water', square(0, 0, 100), {
    properties: { 'custom:owner': 'city' },
    style: { color: '#123456' },
  });
  area.holes = [square(20, 20, 20).map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  })];
  return { project, areaId: area.id };
}

const canonicalShape = (project) => ({
  ways: project.features.map((feature) => ({
    id: feature.id,
    category: feature.category,
    nodes: [...feature.nodes],
  })).sort((a, b) => a.id.localeCompare(b.id)),
  relations: project.relations.map((relation) => ({
    id: relation.id,
    category: relation.category,
    properties: relation.properties,
    members: relation.members,
  })).sort((a, b) => a.id.localeCompare(b.id)),
});

test('restoring an old hole-only history snapshot yields one stable canonical multipolygon', () => {
  const { project: legacy, areaId } = legacyAreaProject();
  const raw = JSON.parse(JSON.stringify(legacy));
  for (const feature of raw.features || []) if (feature.tags) feature.tags = osmTagObject(feature.tags);
  for (const relation of raw.relations || []) if (relation.tags) relation.tags = osmTagObject(relation.tags);
  const oldSnapshot = JSON.stringify(raw);
  const current = validateProject(JSON.parse(oldSnapshot));
  const codec = new HistoryCodec();
  codec.capture(current); // history restores into the same layered runtime shape as the editor

  const restored = codec.restore(oldSnapshot);
  const relation = restored.relations.find(
    (item) => osmTagObject(item.tags).type === 'multipolygon',
  );
  assert.ok(relation);
  assert.equal(relation.id, `${areaId}:multipolygon`);
  assert.equal(relation.category, 'water');
  assert.equal(relation.properties['custom:owner'], 'city');
  assert.deepEqual(relation.members.map((member) => member.role).sort(), ['inner', 'outer']);
  assert.equal(restored.features.some((feature) => feature.holes?.length), false);

  const first = canonicalShape(restored);
  const roundTrip = codec.restore(codec.capture(restored));
  assert.deepEqual(canonicalShape(roundTrip), first);

  const saved = JSON.parse(serializeProject(roundTrip));
  const savedAgain = JSON.parse(serializeProject(validateProject(saved)));
  assert.deepEqual(Object.keys(savedAgain.entities.osm.ways).sort(), Object.keys(saved.entities.osm.ways).sort());
  assert.deepEqual(Object.keys(savedAgain.entities.osm.relations).sort(), Object.keys(saved.entities.osm.relations).sort());
  assert.equal(Object.values(savedAgain.entities.osm.ways).some((way) => way.holes !== undefined), false);
});
