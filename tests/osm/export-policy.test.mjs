import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { exportOsmEntities, exportPolicyOf } = await import('../../src/osm/flatten.js');
const { toLayeredProject } = await import('../../src/editor/model/layered-schema.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function fixture() {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  const part = addFeature(project, 'street', points([0, 5], [100, 5]), {
    extensions: { smartPart: { parent: road.id, role: 'forward' } },
  });
  const text = addFeature(project, 'label_city', points([10, 10]), { name: '青屿市' });
  const skipped = addFeature(project, 'label_city', points([20, 20]), { name: '不导出' });
  skipped.extensions = { ...(skipped.extensions || {}), exportPolicy: 'skip' };
  project.extensions.engineeringGuides = { road: [{ type: 'line' }] };
  project.relations.push({
    id: 'legacy-admin',
    type: 'administrative-boundary',
    a: text.id,
    b: part.id,
  });
  return { project, road, part, text, skipped };
}

test('export reads only OSM entities and flattens native records', () => {
  const { project, road, part, text, skipped } = fixture();
  const before = JSON.stringify(project);
  const result = exportOsmEntities(project);

  assert.ok(result.entities.ways[part.id], 'assembly member way is exported');
  assert.equal(result.entities.ways[road.id], undefined, 'assembly axis is not exported');
  assert.equal(result.entities.nodes[text.nodes[0]].tags.name, '青屿市');
  assert.equal(result.entities.nodes[skipped.nodes[0]], undefined, 'skipped text anchor is dropped');
  assert.ok(result.entities.relations['legacy-admin']);

  assert.deepEqual(result.policy.texts, [
    { id: text.id, exportPolicy: 'convertWithTags' },
    { id: skipped.id, exportPolicy: 'skip' },
  ]);
  assert.deepEqual(result.policy.assemblies, [{ id: road.id, exportPolicy: 'flatten' }]);
  assert.equal(result.policy.guides.length, 1);
  assert.equal(result.policy.guides[0].exportPolicy, 'skip');
  assert.equal(result.entities.nodes[road.nodes[0]], undefined, 'unreferenced smart-road axis nodes are dropped');
  assert.deepEqual(result.warnings, [{ code: 'unused-node', count: 2 }]);
  assert.equal(JSON.stringify(project), before, 'export does not mutate the project');
});

test('unused local nodes are dropped while imported, tagged and relation nodes survive', () => {
  const project = createProject();
  project.nodes['local-unused'] = { x: 1, y: 1 };
  const point = addFeature(project, 'custom_point', [{ x: 2, y: 2 }], { tags: { name: '保留' } });
  project.nodes['imported-unused'] = { x: 3, y: 3, oid: 42 };

  const result = exportOsmEntities(project);
  assert.equal(result.entities.nodes['local-unused'], undefined);
  assert.ok(result.entities.nodes[point.nodes[0]], 'tagged node survives');
  assert.ok(result.entities.nodes['imported-unused'], 'imported node with oid survives');
  assert.deepEqual(result.warnings, [{ code: 'unused-node', count: 1 }]);
});

test('relation node members are protected from unused-node cleanup', () => {
  const project = createProject();
  project.nodes['member-node'] = { x: 4, y: 4 };
  project.relations.push({
    id: 'relation-1',
    type: 'multipolygon',
    members: [{ type: 'node', ref: 'member-node', role: 'label' }],
    tags: { type: 'multipolygon' },
  });

  const result = exportOsmEntities(project);
  assert.ok(result.entities.nodes['member-node']);
  assert.ok(result.entities.relations['relation-1']);
  assert.equal(result.warnings.some((item) => item.code === 'unused-node'), false);
});

test('a skipped text keeps an anchor that a way still references', () => {
  const project = createProject();
  const way = addFeature(project, 'street', points([0, 0], [10, 0]));
  const text = addFeature(project, 'label_city', points([0, 0]), { name: '地名' });
  text.nodes = [way.nodes[0]];
  text.extensions = { ...(text.extensions || {}), exportPolicy: 'skip' };

  const result = exportOsmEntities(project);
  assert.ok(result.entities.nodes[way.nodes[0]], 'referenced anchor survives skip');
  assert.equal(result.entities.nodes[way.nodes[0]].tags, undefined);
});

test('a skipped text keeps an anchor shared with an exported text', () => {
  const project = createProject();
  const kept = addFeature(project, 'label_city', points([3, 3]), { name: '保留' });
  const skipped = addFeature(project, 'label_city', points([3, 3]), { name: '跳过' });
  skipped.nodes = [kept.nodes[0]];
  skipped.extensions = { ...(skipped.extensions || {}), exportPolicy: 'skip' };

  const result = exportOsmEntities(project);
  assert.equal(result.entities.nodes[kept.nodes[0]].tags.name, '保留');
});

test('flatten accepts a persisted layered document too', () => {
  const { project, part } = fixture();
  const layered = toLayeredProject(project);
  const result = exportOsmEntities(layered);
  assert.ok(result.entities.ways[part.id]);
});

test('export policy defaults match the document contract', () => {
  assert.equal(exportPolicyOf({}, 'assembly'), 'flatten');
  assert.equal(exportPolicyOf({}, 'text'), 'convertWithTags');
  assert.equal(exportPolicyOf({}, 'guide'), 'skip');
  assert.equal(exportPolicyOf({ exportPolicy: 'skip' }, 'assembly'), 'skip');
});
