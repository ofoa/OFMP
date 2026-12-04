import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ||= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { validateRelation, validateRelations } = await import('../../src/editor/relation/validate.js');
const { createMultipolygon } = await import('../../src/editor/relation/multipolygon.js');
const { relationConnectivity } = await import('../../src/editor/relation/tools.js');
const { runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

const codes = (project, relationId) =>
  validateRelation(project, project.relations.find((relation) => relation.id === relationId))
    .map((issue) => issue.code);

function fixture() {
  const project = createProject();
  // 关系拓扑按节点 id 判断连接，因此测试数据必须共享节点（OSM 导入正是如此）。
  for (const [id, x, y] of [
    ['a', 0, 0], ['b', 10, 0], ['c', 10, 10], ['d', 0, 10],
    ['e', 0, 20], ['f', 10, 20], ['g', 20, 20],
  ]) project.nodes[id] = { x, y };
  const node = (id) => ({ id, ...project.nodes[id] });
  const boundary = addFeature(project, 'boundary_local', [node('a'), node('b'), node('c')]);
  const boundary2 = addFeature(project, 'boundary_local', [node('c'), node('d'), node('a')]);
  const street = addFeature(project, 'street', [node('e'), node('f'), node('g')]);
  const stop = addFeature(project, 'custom_point', points([5, 20]), { name: '站' });
  const stopAway = addFeature(project, 'custom_point', points([5, 30]), { name: '站外' });
  return { project, boundary, boundary2, street, stop, stopAway };
}

test('administrative boundary relations report open rings and missing admin_level', () => {
  const { project, boundary } = fixture();
  project.relations.push({
    id: 'boundary',
    type: 'boundary',
    tags: runtimeOsmTags({ type: 'boundary', boundary: 'administrative' }),
    members: [
      { type: 'node', ref: boundary.nodes[0], role: 'label' },
      { type: 'way', ref: boundary.id, role: 'outer' },
    ],
  });
  const found = codes(project, 'boundary');
  assert.ok(found.includes('boundary-open-ring'));
  assert.ok(found.includes('boundary-missing-admin-level'));
});

test('closed boundary rings with a node label pass the structural checks', () => {
  const { project, boundary, boundary2 } = fixture();
  project.relations.push({
    id: 'ring',
    type: 'boundary',
    tags: runtimeOsmTags({ type: 'boundary', boundary: 'administrative', admin_level: '8' }),
    members: [
      { type: 'node', ref: boundary.nodes[0], role: 'label' },
      { type: 'way', ref: boundary.id, role: 'outer' },
      { type: 'way', ref: boundary2.id, role: 'outer' },
    ],
  });
  const found = codes(project, 'ring');
  assert.equal(found.includes('boundary-open-ring'), false);
  assert.equal(found.includes('boundary-missing-admin-level'), false);
  assert.equal(found.includes('boundary-label-type'), false);
});

test('a closed ring whose member ways point in mixed directions is still closed', () => {
  const { project } = fixture();
  // a-b, c-b, c-d, e-d, a-e 首尾方向交错，但节点 id 共享，构成一个闭合环。
  for (const [id, x, y] of [['a', 0, 0], ['b', 10, 0], ['c', 10, 10], ['d', 0, 10], ['e', -5, 5]])
    project.nodes[id] = { x, y };
  const node = (id) => ({ id, ...project.nodes[id] });
  const w1 = addFeature(project, 'boundary_local', [node('a'), node('b')]);
  const w2 = addFeature(project, 'boundary_local', [node('c'), node('b')]);
  const w3 = addFeature(project, 'boundary_local', [node('c'), node('d')]);
  const w4 = addFeature(project, 'boundary_local', [node('e'), node('d')]);
  const w5 = addFeature(project, 'boundary_local', [node('a'), node('e')]);
  project.relations.push({
    id: 'mixed-ring',
    type: 'boundary',
    tags: runtimeOsmTags({ type: 'boundary', boundary: 'administrative', admin_level: '6' }),
    members: [
      { type: 'node', ref: w1.nodes[0], role: 'label' },
      ...[w1, w2, w3, w4, w5].map((way) => ({ type: 'way', ref: way.id, role: 'outer' })),
    ],
  });
  const found = codes(project, 'mixed-ring');
  assert.equal(found.includes('boundary-open-ring'), false);
  assert.equal(found.includes('boundary-multiple-rings'), false);
});

test('turn restrictions report duplicate slots, loops and a disconnected via node', () => {
  const { project, street } = fixture();
  const other = addFeature(project, 'street', points([20, 20], [30, 30]));
  project.relations.push({
    id: 'bad-turn',
    tags: runtimeOsmTags({ type: 'restriction', restriction: 'no_left_turn' }),
    members: [
      { type: 'way', ref: street.id, role: 'from' },
      { type: 'way', ref: street.id, role: 'from' },
      { type: 'node', ref: street.nodes[1], role: 'via' },
      { type: 'way', ref: other.id, role: 'to' },
    ],
  });
  const found = codes(project, 'bad-turn');
  assert.ok(found.includes('restriction-duplicate-slot'));
  assert.ok(found.includes('restriction-via-not-connected'));

  project.relations.push({
    id: 'loop-turn',
    tags: runtimeOsmTags({ type: 'restriction' }),
    members: [
      { type: 'way', ref: street.id, role: 'from' },
      { type: 'node', ref: street.nodes[0], role: 'via' },
      { type: 'way', ref: street.id, role: 'to' },
    ],
  });
  assert.ok(codes(project, 'loop-turn').includes('restriction-from-equals-to'));
});

test('route stop order and stop position are checked against the way members', () => {
  const { project, street, stop, stopAway } = fixture();
  project.relations.push({
    id: 'route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [
      { type: 'way', ref: street.id, role: '' },
      { type: 'node', ref: street.nodes.at(-1), role: 'stop' },
      { type: 'node', ref: street.nodes[0], role: 'stop' },
    ],
  });
  const found = codes(project, 'route');
  assert.ok(found.includes('route-stop-order'));

  project.relations.push({
    id: 'off-route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [
      { type: 'way', ref: street.id, role: '' },
      { type: 'node', ref: stop.nodes[0], role: 'stop' },
      { type: 'node', ref: stopAway.nodes[0], role: 'stop' },
    ],
  });
  assert.ok(codes(project, 'off-route').includes('route-stop-off-way'));
  assert.ok(stop && stopAway);
});

test('identical relations are reported as duplicates', () => {
  const { project, street } = fixture();
  const make = (id) => ({
    id,
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [{ type: 'way', ref: street.id, role: '' }],
  });
  project.relations.push(make('route-a'), make('route-b'));
  const duplicates = validateRelations(project)
    .filter((issue) => issue.code === 'duplicate-relation')
    .map((issue) => issue.relationId);
  assert.deepEqual(duplicates, ['route-b']);
});

test('a drawn area with an implicit closing edge is a closed multipolygon ring', () => {
  const project = createProject();
  // 手绘面：nodes 不重复首节点，靠隐式闭合边成环。
  const outer = addFeature(project, 'water', points([0, 0], [20, 0], [20, 20], [0, 20]));
  const inner = addFeature(project, 'water', points([5, 5], [10, 5], [10, 10], [5, 10]));
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  const report = relationConnectivity(project, relation);
  assert.equal(report.wayCount, 2);
  assert.equal(report.openChains, 0);
  assert.equal(codes(project, relation.id).includes('multipolygon-open-ring'), false);
});
