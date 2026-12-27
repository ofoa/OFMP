import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { toLayeredProject } = await import('../../src/editor/model/layered-schema.js');
const {
  runtimeFromLayered,
  createLayerStore,
  entityRecord,
  domainRecord,
  renderRecord,
  setRenderRecord,
  listRefs,
  addEntity,
  removeEntity,
  featureIdOf,
  refOfFeatureId,
} = await import('../../src/editor/runtime/layered-runtime.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function layeredFixture() {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));
  const poi = addFeature(project, 'cafe', points([10, 10]));
  const text = addFeature(project, 'label_city', points([20, 20]), { name: '名称' });
  const smart = addFeature(project, 'primary', points([0, 50], [100, 50]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  return { runtime: runtimeFromLayered(toLayeredProject(project)), road, poi, text, smart };
}

test('runtime store exposes three layers and no features array', () => {
  const { runtime, road } = layeredFixture();
  assert.equal('features' in runtime, false);
  assert.equal('nodes' in runtime, false);
  assert.ok(runtime.entities.osm.ways[road.id]);
  assert.ok(runtime.domain.osmMeta[`osm:way:${road.id}`]);
  assert.ok(runtime.render.entities[`osm:way:${road.id}`]);
});

test('listRefs follows featureOrder and covers ways, points, texts and assemblies', () => {
  const { runtime, road, poi, text, smart } = layeredFixture();
  assert.deepEqual(listRefs(runtime), [
    `osm:way:${road.id}`,
    `osm:node:${poi.nodes[0]}`,
    `ofmp:text:${text.id}`,
    `ofmp:assembly:${smart.id}`,
  ]);
});

test('layered records are addressed by EntityRef', () => {
  const { runtime, road, poi } = layeredFixture();
  const wayRef = `osm:way:${road.id}`;
  const pointRef = `osm:node:${poi.nodes[0]}`;

  assert.deepEqual(entityRecord(runtime, wayRef).nodes, road.nodes);
  assert.equal(domainRecord(runtime, wayRef).category, 'street');
  assert.ok(renderRecord(runtime, wayRef).style);

  assert.equal(featureIdOf(runtime, pointRef), poi.id);
  assert.equal(refOfFeatureId(runtime, poi.id), pointRef);
  assert.equal(refOfFeatureId(runtime, road.id), wayRef);
});

test('addEntity and removeEntity keep all three layers and featureOrder in sync', () => {
  const runtime = createLayerStore();
  const ref = 'osm:way:new-way';
  addEntity(runtime, ref, {
    entity: { nodes: ['n1', 'n2'], holes: [], tags: { highway: 'residential' }, oid: null, osm: null },
    domain: { category: 'street', geometry: 'line', displayName: '新路' },
    render: {
      style: { color: '#123456' }, styleRanges: [], label: {}, display: {},
    },
  });

  assert.deepEqual(listRefs(runtime), [ref]);
  assert.equal(domainRecord(runtime, ref).displayName, '新路');
  assert.equal(renderRecord(runtime, ref).style.color, '#123456');

  setRenderRecord(runtime, ref, { style: { color: '#654321' } });
  assert.equal(renderRecord(runtime, ref).style.color, '#654321');
  assert.deepEqual(renderRecord(runtime, ref).styleRanges, []);

  assert.equal(removeEntity(runtime, ref), true);
  assert.deepEqual(listRefs(runtime), []);
  assert.equal(entityRecord(runtime, ref), null);
  assert.equal(domainRecord(runtime, ref), null);
  assert.equal(renderRecord(runtime, ref), null);
  assert.deepEqual(runtime.domain.featureOrder, []);
});

test('point features are nodes with a feature id in the domain layer', () => {
  const runtime = createLayerStore();
  const ref = 'osm:node:n1';
  addEntity(runtime, ref, {
    entity: { x: 10, y: 20, tags: { amenity: 'cafe' }, oid: null, osm: null },
    domain: { category: 'cafe', geometry: 'point', point: true, featureId: 'poi-1' },
    render: { style: {}, styleRanges: [], label: {}, display: {} },
  });

  assert.deepEqual(listRefs(runtime), [ref]);
  assert.deepEqual(runtime.domain.featureOrder, ['poi-1']);
  assert.equal(featureIdOf(runtime, ref), 'poi-1');
  assert.equal(refOfFeatureId(runtime, 'poi-1'), ref);

  removeEntity(runtime, ref);
  assert.deepEqual(listRefs(runtime), []);
  assert.deepEqual(runtime.domain.featureOrder, []);
});

test('pure OSM nodes without a point feature are not editor objects', () => {
  const runtime = createLayerStore();
  runtime.entities.osm.nodes.n1 = { id: 'n1', x: 0, y: 0, tags: {}, oid: null, osm: null };
  assert.deepEqual(listRefs(runtime), []);
});
