import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, removeFeatures } = await import('../../src/editor/model/model.js');
const { buildRelationIndex, relationCycles, relationsInWindow } = await import('../../src/editor/relation/index.js');
const {
  addMembers,
  changeMemberRole,
  createRelation,
  deleteRelation,
  relationById,
  removeMembers,
  reorderMembers,
  reverseMembers,
  setRelationTags,
} = await import('../../src/editor/relation/commands.js');
const { validateRelation, validateRelations } = await import('../../src/editor/relation/validate.js');
const { memberKey } = await import('../../src/editor/model/relation-model.js');
const { copyObjects, pasteObjects } = await import('../../src/editor/geometry/object-edit.js');
const { osmTagObject, runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function fixture() {
  const project = createProject();
  const outerA = addFeature(project, 'building', points([0, 0], [10, 0], [10, 10], [0, 10]));
  const outerB = addFeature(project, 'building', points([10, 0], [20, 0], [20, 10], [10, 10]));
  const inner = addFeature(project, 'building', points([2, 2], [4, 2], [4, 4], [2, 4]));
  const street = addFeature(project, 'street', points([0, 20], [20, 20]));
  project.relations.push({
    id: 'mp',
    tags: runtimeOsmTags({ type: 'multipolygon', natural: 'water' }),
    members: [
      { type: 'way', ref: outerA.id, role: 'outer' },
      { type: 'way', ref: outerB.id, role: 'outer' },
      { type: 'way', ref: inner.id, role: 'inner' },
    ],
  });
  project.relations.push({
    id: 'route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [
      { type: 'way', ref: street.id, role: '' },
      { type: 'node', ref: street.nodes[0], role: 'stop' },
    ],
  });
  project.relations.push({
    id: 'master',
    tags: runtimeOsmTags({ type: 'route_master', route_master: 'bus' }),
    members: [{ type: 'relation', ref: 'route', role: '' }],
  });
  return { project, outerA, outerB, inner, street };
}

test('relation index answers member, type, parent and child lookups', () => {
  const { project, outerA, street } = fixture();
  const index = buildRelationIndex(project);

  assert.equal(osmTagObject(index.relationById.get('mp').tags).natural, 'water');
  assert.deepEqual([...index.relationsOfType('multipolygon')], ['mp']);
  assert.deepEqual([...index.relationsForMember('way', outerA.id)], ['mp']);
  assert.deepEqual([...index.relationsForMember('node', street.nodes[0])], ['route']);
  assert.deepEqual([...index.parentsOf('route')], ['master']);
  assert.deepEqual([...index.childrenOf('master')], ['route']);
  assert.deepEqual([...index.relationsForMember('way', 'missing')], []);
});

test('legacy administrative relations are indexed through derived members', () => {
  const project = createProject();
  const place = addFeature(project, 'custom_text', points([1, 1]), { name: '地名' });
  const boundary = addFeature(project, 'boundary_local', points([0, 0], [5, 0], [5, 5], [0, 5], [0, 0]));
  project.relations.push({ id: 'admin', type: 'administrative-boundary', a: place.id, b: boundary.id });

  const index = buildRelationIndex(project);
  assert.deepEqual([...index.relationsForMember('way', boundary.id)], ['admin']);
  assert.deepEqual([...index.relationsForMember('node', place.nodes[0])], ['admin']);
});

test('relation cycles are detected instead of recursing forever', () => {
  const project = createProject();
  project.relations.push(
    { id: 'a', tags: runtimeOsmTags({ type: 'route_master' }), members: [{ type: 'relation', ref: 'b', role: '' }] },
    { id: 'b', tags: runtimeOsmTags({ type: 'route' }), members: [{ type: 'relation', ref: 'a', role: '' }] },
  );
  const cycles = relationCycles(project);
  assert.equal(cycles.length, 1);
  assert.ok(cycles[0].includes('a') && cycles[0].includes('b'));
});

test('member commands add, dedupe, reorder, retag and remove', () => {
  const { project, outerA, inner } = fixture();
  const relation = createRelation(project, {
    id: 'created',
    tags: { type: 'multipolygon' },
    members: [
      { type: 'way', ref: outerA.id, role: 'outer' },
      { ref: `osm:way:${inner.id}`, role: 'inner' },
    ],
  });
  assert.equal(relationById(project, 'created'), relation);
  assert.deepEqual(relation.members, [
    { type: 'way', ref: outerA.id, role: 'outer' },
    { type: 'way', ref: inner.id, role: 'inner' },
  ]);

  assert.deepEqual(addMembers(project, 'created', [{ type: 'way', ref: outerA.id }]), []);
  const outerB = addFeature(project, 'building', points([30, 0], [40, 0], [40, 10], [30, 10]));
  addMembers(project, 'created', [{ type: 'way', ref: outerB.id, role: 'outer' }]);
  assert.equal(relation.members.length, 3);

  changeMemberRole(project, 'created', 0, 'inner');
  assert.equal(relation.members[0].role, 'inner');
  reorderMembers(project, 'created', 0, 2);
  assert.deepEqual(relation.members.map(memberKey), [
    `way:${inner.id}`, `way:${outerB.id}`, `way:${outerA.id}`,
  ]);
  reverseMembers(project, 'created');
  assert.deepEqual(relation.members.map(memberKey), [
    `way:${outerA.id}`, `way:${outerB.id}`, `way:${inner.id}`,
  ]);

  assert.equal(removeMembers(project, 'created', [`way:${inner.id}`]), 1);
  setRelationTags(project, 'created', { type: 'multipolygon', natural: 'wood' });
  assert.deepEqual(osmTagObject(relation.tags), { type: 'multipolygon', natural: 'wood' });
  assert.equal(deleteRelation(project, 'created'), true);
  assert.equal(relationById(project, 'created'), null);
});

test('deleting a member object prunes the relation instead of dropping it', () => {
  const { project, outerA, outerB, inner } = fixture();
  removeFeatures(project, [inner.id]);
  const relation = relationById(project, 'mp');
  assert.ok(relation, 'the multipolygon relation survives a member deletion');
  assert.equal(relation.members.length, 2);
  assert.equal(relation.members.some((member) => member.ref === inner.id), false);

  removeFeatures(project, [outerA.id, outerB.id]);
  assert.ok(relationById(project, 'mp'));
  assert.deepEqual(relationById(project, 'mp').members, []);
});

test('deleting a child relation removes it from parent members', () => {
  const { project } = fixture();
  assert.deepEqual(relationById(project, 'master').members.map(memberKey), ['relation:route']);
  assert.equal(deleteRelation(project, 'route'), true);
  assert.deepEqual(relationById(project, 'master').members, []);
});

test('legacy administrative relations reject member edits', () => {
  const project = createProject();
  const place = addFeature(project, 'custom_text', points([1, 1]), { name: '地名' });
  const boundary = addFeature(project, 'boundary_local', points([0, 0], [5, 0], [5, 5], [0, 5], [0, 0]));
  project.relations.push({ id: 'admin', type: 'administrative-boundary', a: place.id, b: boundary.id });

  assert.throws(
    () => addMembers(project, 'admin', [{ type: 'way', ref: boundary.id }]),
    /旧行政关系/,
  );
  assert.throws(() => changeMemberRole(project, 'admin', 0, 'outer'), /旧行政关系/);
});

test('validation reports missing, duplicate, role and structure problems', () => {
  const { project, outerA } = fixture();
  project.relations.push({
    id: 'broken',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [
      { type: 'way', ref: outerA.id, role: 'bogus' },
      { type: 'way', ref: outerA.id, role: 'bogus' },
      { type: 'way', ref: 'missing-way', role: 'outer' },
    ],
  });

  const codes = validateRelation(project, relationById(project, 'broken')).map((item) => item.code);
  assert.ok(codes.includes('duplicate-member'));
  assert.ok(codes.includes('missing-member'));
  assert.ok(codes.includes('unknown-role'));

  project.relations.push({
    id: 'no-outer',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [{ type: 'way', ref: outerA.id, role: 'inner' }],
  });
  assert.ok(
    validateRelation(project, relationById(project, 'no-outer')).some((item) => item.code === 'no-outer'),
  );

  project.relations.push({
    id: 'self',
    tags: runtimeOsmTags({ type: 'route_master' }),
    members: [{ type: 'relation', ref: 'self', role: '' }],
  });
  const selfCodes = validateRelation(project, relationById(project, 'self')).map((item) => item.code);
  assert.ok(selfCodes.includes('self-member'));
  assert.ok(selfCodes.includes('relation-cycle'));

  const all = validateRelations(project);
  assert.ok(all.every((item) => typeof item.relationId === 'string'));
  assert.ok(all.some((item) => item.relationId === 'broken' && item.code === 'missing-member'));
});

test('planet windows include relations whose members are available', () => {
  const { project, outerA, outerB, inner, street } = fixture();
  assert.deepEqual(
    relationsInWindow(project, new Set([outerA.id])).map((relation) => relation.id),
    ['mp'],
  );
  assert.deepEqual(
    relationsInWindow(project, new Set([outerA.id, outerB.id, inner.id])).map((relation) => relation.id),
    ['mp'],
  );
  assert.deepEqual(
    relationsInWindow(project, new Set([street.id, street.nodes[0]])).map((relation) => relation.id),
    ['route', 'master'],
  );

  const place = addFeature(project, 'custom_text', points([1, 1]), { name: '地名' });
  const boundary = addFeature(project, 'boundary_local', points([0, 0], [5, 0], [5, 5], [0, 5], [0, 0]));
  project.relations.push({ id: 'admin', type: 'administrative-boundary', a: place.id, b: boundary.id });
  assert.deepEqual(
    relationsInWindow(project, new Set([place.id, boundary.id])).map((relation) => relation.id),
    ['admin'],
  );
  assert.deepEqual(relationsInWindow(project, new Set([place.id])), []);
});

test('copying and pasting objects remaps relation members and drops OSM metadata', () => {
  const { project, outerA, outerB, inner, street } = fixture();
  const clip = copyObjects(project, [outerA.id, outerB.id, inner.id]);
  assert.equal(clip.relations.length, 1);
  const inserted = pasteObjects(project, clip, { x: 100, y: 100 });
  const pasted = project.relations.find(
    (relation) => relation.id !== 'mp' && osmTagObject(relation.tags).type === 'multipolygon',
  );
  assert.ok(pasted);
  assert.equal(pasted.oid, undefined);
  const insertedIds = new Set(inserted.map((feature) => feature.id));
  assert.equal(pasted.members.every((member) => insertedIds.has(member.ref)), true);

  const routeClip = copyObjects(project, [street.id]);
  assert.equal(routeClip.relations.length, 2);
  const routeInserted = pasteObjects(project, routeClip, { x: 0, y: 100 });
  const route = project.relations.find(
    (relation) => relation.id !== 'route' && osmTagObject(relation.tags).type === 'route',
  );
  const streetCopy = routeInserted.find((feature) => feature.category === street.category);
  const stop = route.members.find((member) => member.type === 'node');
  assert.equal(streetCopy.nodes.includes(stop.ref), true);
  const master = project.relations.find(
    (relation) => relation.id !== 'master' && osmTagObject(relation.tags).type === 'route_master',
  );
  assert.deepEqual(master.members, [{ type: 'relation', ref: route.id, role: '' }]);
});

test('a conflicting tags.type cannot unlock legacy editing while validating as multipolygon', () => {
  const project = createProject();
  const mixed = {
    id: 'mixed',
    type: 'administrative-boundary',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    a: 'missing-place',
    b: 'missing-boundary',
  };
  project.relations.push(mixed);

  const codes = validateRelation(project, mixed).map((item) => item.code);
  assert.ok(codes.includes('conflicting-type'));
  assert.equal(codes.includes('no-outer'), false);
  assert.throws(
    () => addMembers(project, 'mixed', [{ type: 'way', ref: 'missing-boundary' }]),
    /旧行政关系/,
  );
});
