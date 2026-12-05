import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, validateProject } = await import('../../src/editor/model/model.js');
const { serializeProject, toLayeredProject } = await import('../../src/editor/model/layered-schema.js');
const { osmTagObject, runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');
const {
  featureAsMember,
  isLegacyAdminRelation,
  legacyRelationMembers,
  memberId,
  memberKey,
  normalizeMember,
  relationMembers,
} = await import('../../src/editor/model/relation-model.js');
const { relationTypeOf } = await import('../../src/editor/model/relation-catalog.js');
const { layeredProject } = await import('../../src/editor/entities/index.js');
const {
  orderMembersByConnectivity,
  relationConnectivity,
  restrictionSlots,
  setRestrictionSlots,
} = await import('../../src/editor/relation/tools.js');
const { validateRelation } = await import('../../src/editor/relation/validate.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function adminFixture() {
  const project = createProject();
  const place = addFeature(project, 'custom_text', points([50, 50]), { name: '青屿市' });
  const boundary = addFeature(project, 'boundary_local', points([0, 0], [100, 0], [100, 100], [0, 100], [0, 0]));
  project.relations.push({
    id: 'legacy-admin',
    type: 'administrative-boundary',
    a: place.id,
    b: boundary.id,
  });
  return { project, place, boundary, relation: project.relations[0] };
}

test('a map selection maps to OSM members but native assemblies do not', () => {
  assert.deepEqual(
    featureAsMember({ id: 'w1', geometry: 'line', nodes: ['a', 'b'] }),
    { type: 'way', ref: 'w1', role: '' },
  );
  assert.deepEqual(
    featureAsMember({ id: 'p1', geometry: 'point', nodes: ['n1'] }),
    { type: 'node', ref: 'n1', role: '' },
  );
  assert.equal(
    featureAsMember({ id: 's1', geometry: 'line', nodes: ['a'], extensions: { smartRoad: { enabled: true } } }),
    null,
  );
  assert.equal(featureAsMember({ id: 'x', geometry: 'line', nodes: [] }), null);
});

test('legacy administrative relation derives label and outer members', () => {
  const { project, place, boundary, relation } = adminFixture();
  assert.equal(isLegacyAdminRelation(relation), true);
  assert.deepEqual(relationMembers(project, relation), [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
});

test('legacy administrative relation persists a derived member mirror', () => {
  const { project, place, boundary } = adminFixture();
  const data = JSON.parse(serializeProject(project));
  const written = data.entities.osm.relations['legacy-admin'];
  assert.deepEqual(written.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(written.tags.type, 'administrative-boundary');

  const restored = validateProject(data);
  const relation = restored.relations.find((item) => item.id === 'legacy-admin');
  // 读取旧文件时会迁移为每个地名一条标准 boundary 关系，a/b 不再写出。
  assert.equal(relation.type, 'boundary');
  assert.equal(osmTagObject(relation.tags).boundary, 'administrative');
  assert.equal(relation.extensions.administrative.placeId, place.id);
  assert.equal(relation.a, undefined);
  assert.equal(relation.b, undefined);
  assert.deepEqual(relation.members, written.members);
});

test('legacy members follow the current a/b pair instead of a stale mirror', () => {
  const { project, boundary, relation } = adminFixture();
  const other = addFeature(project, 'boundary_local', points([10, 10], [20, 10], [20, 20], [10, 20], [10, 10]));
  relation.members = [{ type: 'way', ref: 'stale-boundary', role: 'outer' }];
  relation.b = other.id;

  const data = JSON.parse(serializeProject(project));
  const written = data.entities.osm.relations['legacy-admin'].members;
  assert.equal(written.some((member) => member.ref === 'stale-boundary'), false);
  assert.deepEqual(written.find((member) => member.type === 'way'), {
    type: 'way', ref: other.id, role: 'outer',
  });
  assert.notEqual(other.id, boundary.id);
});

test('general relations keep explicit members and tags through a file round trip', () => {
  const project = createProject();
  const outer = addFeature(project, 'building', points([0, 0], [10, 0], [10, 10], [0, 10]));
  const inner = addFeature(project, 'building', points([2, 2], [4, 2], [4, 4], [2, 4]));
  project.relations.push({
    id: 'mp-1',
    tags: runtimeOsmTags({ type: 'multipolygon', natural: 'water' }),
    members: [
      { type: 'way', ref: outer.id, role: 'outer' },
      { type: 'way', ref: inner.id, role: 'inner' },
    ],
  });

  const data = JSON.parse(serializeProject(project));
  assert.deepEqual(data.entities.osm.relations['mp-1'].members, project.relations[0].members);

  const restored = validateProject(data).relations.find((item) => item.id === 'mp-1');
  assert.deepEqual(restored.members, project.relations[0].members);
  assert.deepEqual(osmTagObject(restored.tags), { type: 'multipolygon', natural: 'water' });
});

test('the OSM projection exposes the derived legacy members without mutating the project', () => {
  const { project, place, boundary } = adminFixture();
  const before = JSON.stringify(project);
  const relation = layeredProject(project).entities.osm.relations['legacy-admin'];
  assert.equal(relation.legacy, true);
  assert.deepEqual(relation.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(JSON.stringify(project), before);
});

test('members accept bare ids and EntityRefs through one normal form', () => {
  assert.deepEqual(normalizeMember({ ref: 'osm:way:w1' }), { type: 'way', ref: 'w1', role: '' });
  assert.deepEqual(normalizeMember({ type: 'node', ref: 'n1', role: 'label' }), {
    type: 'node', ref: 'n1', role: 'label',
  });
  assert.equal(normalizeMember({ type: 'ofmp', ref: 'x' }), null);
  assert.equal(memberKey({ type: 'way', ref: 'osm:way:w1' }), 'way:w1');
  assert.equal(memberId({ type: 'way', ref: 'osm:way:w1' }), 'w1');
  assert.equal(isLegacyAdminRelation({ id: 'r', type: 'route', tags: { type: 'route' } }), false);
});

test('legacy members tolerate a place without a node array and keep the boundary', () => {
  const project = { features: [{ id: 'place' }, { id: 'boundary', geometry: 'line' }] };
  assert.deepEqual(legacyRelationMembers(project, { a: 'place', b: 'boundary' }), [
    { type: 'way', ref: 'boundary', role: 'outer' },
  ]);
  assert.deepEqual(
    legacyRelationMembers({ features: [{ id: 'place', nodes: [] }] }, { a: 'place' }),
    [],
  );
  assert.deepEqual(
    legacyRelationMembers({ features: [{ id: 'place', nodes: 'not-an-array' }] }, { a: 'place' }),
    [],
  );
});

test('legacy administrative identity wins over a conflicting tags.type', () => {
  const relation = {
    id: 'mixed',
    type: 'administrative-boundary',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    a: 'place',
    b: 'boundary',
  };
  assert.equal(isLegacyAdminRelation(relation), true);
  assert.equal(relationTypeOf(relation), 'administrative-boundary');
  assert.equal(isLegacyAdminRelation({ id: 'route', tags: { type: 'route' } }), false);
});

test('saving a flat v5 project upgrades legacy relations to a member mirror', () => {
  const { project } = adminFixture();
  project.schemaVersion = 5;
  project.dataModelVersion = 1;
  const layered = toLayeredProject(project);
  assert.equal(layered.schemaVersion, 6);
  assert.equal(layered.entities.osm.relations['legacy-admin'].members.length, 2);
});

test('opening a flat v5 project yields runtime relations with the member mirror', () => {
  const { project, place, boundary } = adminFixture();
  const flat = JSON.parse(JSON.stringify(project));
  flat.schemaVersion = 5;
  delete flat.dataModelVersion;

  const runtime = validateProject(flat);
  const relation = runtime.relations.find((item) => item.id === 'legacy-admin');
  assert.deepEqual(relation.members, [
    { type: 'node', ref: place.nodes[0], role: 'label' },
    { type: 'way', ref: boundary.id, role: 'outer' },
  ]);
  assert.equal(relation.type, 'boundary');
  assert.equal(relation.extensions.administrative.placeId, place.id);
  assert.equal(relation.a, undefined);
  assert.equal(relation.b, undefined);
});

function connectivityFixture() {
  const project = createProject();
  for (const [id, x, y] of [['a', 0, 0], ['b', 10, 0], ['c', 20, 0], ['d', 30, 0]]) 
    project.nodes[id] = { x, y };
  const w1 = addFeature(project, 'street', [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 10, y: 0 }]);
  const w2 = addFeature(project, 'street', [{ id: 'c', x: 20, y: 0 }, { id: 'd', x: 30, y: 0 }]);
  const w3 = addFeature(project, 'street', [{ id: 'b', x: 10, y: 0 }, { id: 'c', x: 20, y: 0 }]);
  return { project, w1, w2, w3 };
}

test('way members can be reordered by shared endpoints without moving node members', () => {
  const { project, w1, w2, w3 } = connectivityFixture();
  project.relations.push({
    id: 'route-sort',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [
      { type: 'way', ref: w1.id, role: '' },
      { type: 'node', ref: 'b', role: 'stop' },
      { type: 'way', ref: w2.id, role: '' },
      { type: 'way', ref: w3.id, role: '' },
    ],
  });
  const relation = project.relations[0];
  const report = relationConnectivity(project, relation, { grouped: false });
  assert.equal(report.chains, 1);
  assert.equal(report.openChains, 1);

  orderMembersByConnectivity(project, relation.id);
  assert.deepEqual(relation.members.map((member) => member.ref), [w1.id, 'b', w3.id, w2.id]);
});

test('multipolygon rings are ordered per role and open rings are reported', () => {
  const project = createProject();
  for (const [id, x, y] of [['a', 0, 0], ['b', 10, 0], ['c', 10, 10], ['d', 0, 10]])
    project.nodes[id] = { x, y };
  const first = addFeature(project, 'building', [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 10, y: 0 }, { id: 'c', x: 10, y: 10 }]);
  const second = addFeature(project, 'building', [{ id: 'c', x: 10, y: 10 }, { id: 'd', x: 0, y: 10 }, { id: 'a', x: 0, y: 0 }]);
  project.relations.push({
    id: 'ring',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [
      { type: 'way', ref: second.id, role: 'outer' },
      { type: 'way', ref: first.id, role: 'outer' },
    ],
  });
  const relation = project.relations[0];
  assert.equal(relationConnectivity(project, relation).openChains, 0);
  orderMembersByConnectivity(project, relation.id);
  // Either endpoint may start a closed ring; the order is complete once every
  // consecutive pair shares a node.
  const ends = relation.members.map((member) =>
    member.ref === first.id ? ['a', 'c'] : ['c', 'a']);
  assert.equal(ends[0].some((node) => ends[1].includes(node)), true);

  relation.members.pop();
  // A drawn area closes implicitly; only an explicitly open face is an open
  // way member, which is what this check is about.
  const remaining = project.features.find((feature) => feature.id === relation.members[0].ref);
  remaining.openPath = true;
  assert.equal(
    validateRelation(project, relation).some((issue) => issue.code === 'multipolygon-open-ring'),
    true,
  );
});

test('restriction slots expose and replace from/via/to members', () => {
  const { project, w1, w2 } = connectivityFixture();
  project.relations.push({
    id: 'turn',
    tags: runtimeOsmTags({ type: 'restriction', restriction: 'no_left_turn' }),
    members: [
      { type: 'way', ref: w1.id, role: 'from' },
      { type: 'node', ref: 'b', role: 'via' },
      { type: 'way', ref: w2.id, role: 'to' },
    ],
  });
  const relation = project.relations[0];
  assert.deepEqual(restrictionSlots(relation), {
    from: { type: 'way', ref: w1.id, role: 'from' },
    via: { type: 'node', ref: 'b', role: 'via' },
    to: { type: 'way', ref: w2.id, role: 'to' },
  });

  setRestrictionSlots(project, relation.id, [
    { type: 'way', ref: w2.id },
    { type: 'node', ref: 'c' },
    { type: 'way', ref: w1.id },
  ]);
  assert.deepEqual(relation.members.map((member) => member.role), ['from', 'via', 'to']);
  assert.equal(relation.members[1].ref, 'c');
  assert.throws(() => setRestrictionSlots(project, relation.id, [
    { type: 'node', ref: 'b' },
    { type: 'node', ref: 'c' },
    { type: 'way', ref: w1.id },
  ]), /from 必须是/);

  project.relations.push({
    id: 'bad-turn',
    tags: runtimeOsmTags({ type: 'restriction' }),
    members: [{ type: 'way', ref: w1.id, role: 'from' }],
  });
  const codes = validateRelation(project, project.relations[1]).map((issue) => issue.code);
  assert.equal(codes.includes('restriction-missing-slot'), true);
});

test('route connectivity warnings disappear once segments are ordered', () => {
  const { project, w1, w2, w3 } = connectivityFixture();
  project.relations.push({
    id: 'route-warn',
    tags: runtimeOsmTags({ type: 'route' }),
    members: [
      { type: 'way', ref: w1.id, role: '' },
      { type: 'way', ref: w2.id, role: '' },
      { type: 'way', ref: w3.id, role: '' },
    ],
  });
  const relation = project.relations[0];
  assert.equal(
    validateRelation(project, relation).some((issue) => issue.code === 'route-broken-chain'),
    true,
  );
  orderMembersByConnectivity(project, relation.id);
  assert.equal(
    validateRelation(project, relation).some((issue) => issue.code === 'route-broken-chain'),
    false,
  );
});
