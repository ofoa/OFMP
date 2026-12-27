import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { toLayeredProject } = await import('../../src/editor/model/layered-schema.js');
const { runtimeFromLayered, listRefs } = await import('../../src/editor/runtime/layered-runtime.js');
const { materializeFeatures, invalidateFeatures, adoptFeature } = await import(
  '../../src/editor/runtime/feature-adapter.js'
);
const { runtimeProject } = await import('../../src/editor/runtime/runtime-project.js');
const { osmTagObject, write } = await import('../../src/editor/entities/tag-keys.js');
const { copyObjects, pasteObjects } = await import('../../src/editor/geometry/object-edit.js');
const { splitLineAt } = await import('../../src/editor/geometry/geometry.js');
const { HistoryCodec } = await import('../../src/editor/state/history-codec.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function fixture() {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));
  const poi = addFeature(project, 'cafe', points([10, 10]), { tags: { amenity: 'cafe' } });
  const text = addFeature(project, 'label_city', points([20, 20]), { name: '名称' });
  const smart = addFeature(project, 'primary', points([0, 50], [100, 50]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  return { runtime: runtimeProject(toLayeredProject(project)), road, poi, text, smart };
}

test('legacy feature fields are live views over the three layers', () => {
  const { runtime, road } = fixture();
  const features = materializeFeatures(runtime);
  assert.equal(features.length, 4);
  assert.equal(features, materializeFeatures(runtime), 'materialization is cached');

  const feature = features.find((item) => item.id === road.id);
  assert.equal(feature.geometry, 'line');
  assert.deepEqual(feature.nodes, road.nodes);

  feature.category = 'secondary';
  assert.equal(runtime.domain.osmMeta[`osm:way:${road.id}`].category, 'secondary');

  feature.level = 2;
  feature.structure = 'bridge';
  const tags = osmTagObject(runtime.entities.osm.ways[road.id].tags);
  assert.equal(tags.layer, '2');
  assert.equal(tags.bridge, 'yes');
  assert.equal(feature.level, 2);
  assert.equal(feature.structure, 'bridge');

  feature.style.color = '#123456';
  assert.equal(runtime.render.entities[`osm:way:${road.id}`].style.color, '#123456');

  write(feature, { kind: 'free', key: 'custom:x', defaultValue: '' }, '1');
  assert.equal(osmTagObject(runtime.entities.osm.ways[road.id].tags)['custom:x'], '1');

  feature.extensions.custom = true;
  assert.equal(runtime.domain.osmMeta[`osm:way:${road.id}`].extensions.custom, true);
});

test('point, text and assembly handles bind to their own records', () => {
  const { runtime, poi, text, smart } = fixture();
  const features = materializeFeatures(runtime);
  const point = features.find((item) => item.id === poi.id);
  assert.equal(point.geometry, 'point');
  assert.deepEqual(point.nodes, [poi.nodes[0]]);
  assert.equal(osmTagObject(point.tags).amenity, 'cafe');
  assert.equal(runtime.domain.osmMeta[`osm:node:${poi.nodes[0]}`].featureId, poi.id);

  const label = features.find((item) => item.id === text.id);
  assert.deepEqual(label.nodes, [text.nodes[0]]);
  label.name = '新名称';
  assert.equal(runtime.entities.ofmp.texts[text.id].text, '新名称');

  const assembly = features.find((item) => item.id === smart.id);
  assert.equal(assembly.extensions.smartRoad, runtime.entities.ofmp.assemblies[smart.id].parameters);
  assembly.extensions.smartFill = { kind: 'test' };
  assert.deepEqual(runtime.entities.ofmp.assemblies[smart.id].generator, { kind: 'test' });
});

test('adoptFeature writes a flat way into all three layers', () => {
  const runtime = runtimeFromLayered(toLayeredProject(createProject()));
  const feature = adoptFeature(runtime, {
    id: 'way-new',
    category: 'street',
    geometry: 'line',
    nodes: ['n1', 'n2'],
    holes: [],
    tags: { highway: 'residential' },
    properties: { oneway: 'yes', 'custom:x': '1' },
    level: 1,
    structure: 'tunnel',
    style: { color: '#abcdef' },
    styleRanges: [],
    label: {},
    display: {},
    extensions: {},
  });

  const ref = 'osm:way:way-new';
  assert.deepEqual(listRefs(runtime), [ref]);
  assert.equal(runtime.domain.osmMeta[ref].category, 'street');
  assert.equal(runtime.render.entities[ref].style.color, '#abcdef');
  const tags = osmTagObject(runtime.entities.osm.ways['way-new'].tags);
  assert.equal(tags.oneway, 'yes');
  assert.equal(tags.layer, '1');
  assert.equal(tags.tunnel, 'yes');
  assert.equal(tags['custom:x'], undefined);
  assert.equal(runtime.domain.osmMeta[ref].domainProperties['custom:x'], '1');

  assert.equal(feature.id, 'way-new');
  assert.deepEqual(feature.nodes, ['n1', 'n2']);
  assert.equal(feature.style.color, '#abcdef');
  assert.equal(materializeFeatures(runtime).length, 1, 'adoption invalidates the cache');
});

test('adoptFeature supports point and text records', () => {
  const runtime = runtimeFromLayered(toLayeredProject(createProject()));
  runtime.entities.osm.nodes.n1 = { id: 'n1', x: 5, y: 5, oid: null, osm: null };

  adoptFeature(runtime, {
    id: 'poi-1',
    category: 'cafe',
    geometry: 'point',
    nodes: ['n1'],
    tags: { amenity: 'cafe' },
    properties: {},
    style: {},
    styleRanges: [],
    label: {},
    display: {},
    extensions: {},
  });
  adoptFeature(runtime, {
    id: 'text-1',
    category: 'label_city',
    geometry: 'point',
    nodes: ['n1'],
    name: '地名',
    tags: { name: '地名' },
    properties: {},
    style: {},
    styleRanges: [],
    label: {},
    display: {},
    extensions: {},
  });

  assert.deepEqual(listRefs(runtime), ['osm:node:n1', 'ofmp:text:text-1']);
  assert.equal(runtime.domain.osmMeta['osm:node:n1'].featureId, 'poi-1');
  assert.equal(osmTagObject(runtime.domain.osmMeta['osm:node:n1'].tags).amenity, 'cafe');
  assert.equal(runtime.entities.ofmp.texts['text-1'].text, '地名');
  assert.equal(runtime.entities.ofmp.texts['text-1'].anchor, 'osm:node:n1');

  invalidateFeatures(runtime);
  const features = materializeFeatures(runtime);
  assert.equal(features.length, 2);
  assert.deepEqual(features.map((item) => item.id), ['poi-1', 'text-1']);
});

test('pasted features stay live handles instead of detached copies', () => {
  const flat = createProject();
  const road = addFeature(flat, 'street', points([0, 0], [100, 0]));
  const runtime = runtimeProject(toLayeredProject(flat));

  const clip = copyObjects(runtime, [road.id]);
  const pasted = pasteObjects(runtime, clip, { x: 0, y: 20 });
  const copy = pasted.find((item) => item.id !== road.id);
  assert.ok(copy);
  assert.ok(runtime.entities.osm.ways[copy.id], 'pasted way lives in the entity layer');
  assert.deepEqual(runtime.entities.osm.ways[copy.id].nodes, copy.nodes);

  copy.name = '复制路';
  assert.equal(runtime.domain.osmMeta[`osm:way:${copy.id}`].displayName, '复制路');
  assert.ok(runtime.domain.featureOrder.includes(copy.id));
});

test('splitting a way registers the new half as a live handle', () => {
  const flat = createProject();
  const road = addFeature(flat, 'street', points([0, 0], [50, 0], [100, 0]));
  const runtime = runtimeProject(toLayeredProject(flat));
  const feature = runtime.features.find((item) => item.id === road.id);

  const other = splitLineAt(runtime, feature, feature.nodes[1]);
  assert.ok(runtime.entities.osm.ways[other.id], 'second half lives in the entity layer');
  assert.deepEqual(runtime.entities.osm.ways[other.id].nodes, other.nodes);

  other.name = '后半段';
  assert.equal(runtime.domain.osmMeta[`osm:way:${other.id}`].displayName, '后半段');
  assert.ok(runtime.domain.featureOrder.includes(other.id));
});

test('history restore keeps the layered runtime instead of downgrading it', () => {
  const flat = createProject();
  addFeature(flat, 'street', points([0, 0], [100, 0]));
  const runtime = runtimeProject(toLayeredProject(flat));

  const codec = new HistoryCodec();
  const state = codec.capture(runtime);
  const restored = codec.restore(state);

  assert.ok(restored.entities?.osm?.ways, 'restored project is layered again');
  assert.equal(restored.features.length, 1);
  assert.equal(restored.features[0].nodes.length, 2);
  assert.equal(restored.domain.featureOrder.length, 1);
});
