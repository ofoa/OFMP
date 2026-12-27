import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { osmViewOf } = await import('../../src/editor/model/properties.js');
const { toLayeredProject } = await import('../../src/editor/model/layered-schema.js');
const { cloneFeature } = await import('../../src/editor/runtime/feature-adapter.js');
const { runtimeProject } = await import('../../src/editor/runtime/runtime-project.js');
const { osmTagObject, runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));
const hasOsmPrefix = (tags) => Object.keys(tags || {}).some((key) => key.startsWith('osm:'));

test('osmViewOf projects runtime tags to file shape without mutating them', () => {
  const source = { highway: 'residential', name: '边界', oneway: 'yes' };
  const record = {
    category: 'street',
    tags: runtimeOsmTags(source),
    properties: { oneway: '' },
  };
  const before = structuredClone(record.tags);

  const { tags, domainProperties } = osmViewOf(record, { legacyViewWins: true });

  assert.deepEqual(tags, { highway: 'residential', name: '边界' });
  assert.equal(domainProperties.oneway, '');
  assert.deepEqual(record.tags, before, 'projection must not mutate its input');
  assert.equal(hasOsmPrefix(tags), false);

  // A live runtime record keeps its authoritative tag; the stale clear is
  // dropped instead of being persisted next to it.
  const live = osmViewOf(record);
  assert.deepEqual(live.tags, { highway: 'residential', name: '边界', oneway: 'yes' });
  assert.equal('oneway' in live.domainProperties, false);
});

test('adoptFeature keeps raw tags and saves them back raw', () => {
  const project = createProject();
  project.entities.osm.nodes.n1 = { x: 0, y: 0 };
  project.entities.osm.nodes.n2 = { x: 100, y: 0 };
  const source = { highway: 'residential', name: '采用' };
  const record = {
    id: 'w-boundary',
    category: 'street',
    geometry: 'line',
    nodes: ['n1', 'n2'],
    tags: { ...source },
    properties: {},
  };

  const [handle] = project.features.add(record);

  assert.ok(handle);
  assert.deepEqual(project.entities.osm.ways['w-boundary'].tags, runtimeOsmTags(source));
  assert.deepEqual(record.tags, source, 'adoption must not mutate the source record');

  const layered = toLayeredProject(project);
  assert.deepEqual(layered.entities.osm.ways['w-boundary'].tags, source);
});

test('cloneFeature detaches a plain record', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential', name: '复制' },
  });

  const clone = cloneFeature(project, road, { id: 'clone-boundary' });

  assert.equal(clone.id, 'clone-boundary');
  assert.deepEqual(clone.tags, osmTagObject(road.tags));
  assert.notEqual(clone.tags, road.tags);
  assert.equal(hasOsmPrefix(clone.tags), false);
});

test('layered serialization keeps raw tag keys', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential', name: '序列化' },
  });

  const layered = toLayeredProject(project);
  const tags = layered.entities.osm.ways[road.id].tags;

  assert.deepEqual(tags, { highway: 'residential', name: '序列化' });
  assert.equal(hasOsmPrefix(tags), false);
});

test('planet atlas tags stay raw across the save boundary', () => {
  const project = createProject();
  const source = { highway: 'residential', name: '星球道路' };
  project.extensions.planetAtlas = {
    features: {
      w1: {
        id: 'w1',
        category: 'street',
        geometry: 'line',
        nodes: ['n1', 'n2'],
        tags: runtimeOsmTags(source),
      },
    },
  };

  const layered = toLayeredProject(project);
  const saved = layered.extensions.planetAtlas.features.w1;
  assert.deepEqual(saved.tags, source);
  assert.equal(hasOsmPrefix(saved.tags), false);
  assert.deepEqual(
    project.extensions.planetAtlas.features.w1.tags,
    runtimeOsmTags(source),
    'saving must not mutate the live atlas',
  );

  const runtime = runtimeProject(layered);
  assert.deepEqual(runtime.extensions.planetAtlas.features.w1.tags, runtimeOsmTags(source));
});
