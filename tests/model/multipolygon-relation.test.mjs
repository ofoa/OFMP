import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { serializeProject } from '../../src/editor/model/layered-schema.js';
import { deleteRelation, removeMembers } from '../../src/editor/relation/commands.js';
import { copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
import { relationTypeOf } from '../../src/editor/model/relation-catalog.js';
import { areaContains, areaRings } from '../../src/editor/geometry/area-rings.js';
import { domainBag, domainValueObject, ensureDomainBag, osmTagObject, replaceDomainValues, runtimeOsmTags } from '../../src/editor/entities/tag-keys.js';
import { propertyView } from '../../src/editor/model/properties.js';
import {
  appendInnerWay,
  appendRingWay,
  convertFeatureToMultipolygon,
  createMultipolygon,
  migrateLegacyMultipolygonHoles,
  relationAreaFeature,
  updateMultipolygon,
  wayRingNodes,
} from '../../src/editor/relation/multipolygon.js';

/** Drawn area: the closing edge back to the first node stays implicit. */
function drawnArea(project, category, points) {
  return addFeature(project, category, points);
}

function closed(project, category, points, extra = {}) {
  const feature = addFeature(project, category, points, extra);
  feature.nodes = [...feature.nodes, feature.nodes[0]];
  return feature;
}

const roles = (relation) => Object.fromEntries(
  relation.members.map((member) => [member.ref, member.role]),
);

function square(x, y, size) {
  return [
    { x, y }, { x: x + size, y },
    { x: x + size, y: y + size }, { x, y: y + size },
  ];
}

test('drawn areas close implicitly, without a duplicated last node', () => {
  const project = createProject();
  const outer = drawnArea(project, 'water', square(0, 0, 20));
  assert.notEqual(outer.nodes[0], outer.nodes.at(-1), 'fixture really is implicit');
  const inner = drawnArea(project, 'water', square(5, 5, 10));
  assert.deepEqual(wayRingNodes(outer).at(-1), wayRingNodes(outer)[0]);
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
});

test('an open face is still rejected', () => {
  const project = createProject();
  const open = drawnArea(project, 'water', square(0, 0, 20));
  open.openPath = true;
  assert.throws(() => createMultipolygon(project, [open.id]), /未闭合/);
});

test('an open line is still rejected', () => {
  const project = createProject();
  const open = addFeature(project, 'street', [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 5 },
  ]);
  assert.equal(open.geometry, 'line');
  assert.throws(() => createMultipolygon(project, [open.id]), /未闭合/);
});

test('createMultipolygon assigns outer and inner roles and keeps ways', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.equal(relationTypeOf(relation), 'multipolygon');
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
  assert.equal(project.features.length, 2, 'ways stay as first-class features');
});

test('disjoint rings are all outer; an inner belongs to the containing ring', () => {
  const project = createProject();
  const outerA = closed(project, 'water', square(0, 0, 10));
  const outerB = closed(project, 'water', square(20, 0, 10));
  const innerA = closed(project, 'water', square(2, 2, 4));
  const relation = createMultipolygon(project, [outerA.id, outerB.id, innerA.id]);
  assert.deepEqual(roles(relation), {
    [outerA.id]: 'outer',
    [outerB.id]: 'outer',
    [innerA.id]: 'inner',
  });
});

test('nested rings alternate outer, inner, outer (island inside a hole)', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(3, 3, 14));
  const island = closed(project, 'water', square(6, 6, 8));
  const relation = createMultipolygon(project, [outer.id, inner.id, island.id]);
  assert.deepEqual(roles(relation), {
    [outer.id]: 'outer',
    [inner.id]: 'inner',
    [island.id]: 'outer',
  });
});

test('a degenerate ring with fewer than three nodes is rejected', () => {
  const project = createProject();
  const line = addFeature(project, 'water', [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.throws(() => createMultipolygon(project, [line.id]), /闭合/);
});

test('area tags move to the relation while linear tags stay on the ways', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  outer.tags = runtimeOsmTags({ natural: 'water', source: 'survey', name: '西湖' });
  inner.tags = runtimeOsmTags({ natural: 'water' });
  const relation = createMultipolygon(project, [outer.id, inner.id]);
  assert.equal(osmTagObject(relation.tags).natural, 'water');
  assert.equal(osmTagObject(relation.tags).name, '西湖');
  assert.equal(osmTagObject(relation.tags).type, 'multipolygon');
  assert.deepEqual(osmTagObject(outer.tags), { source: 'survey' });
  assert.deepEqual(osmTagObject(inner.tags), {});
});

test('updateMultipolygon adds a new inner way and recomputes roles', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const relation = createMultipolygon(project, [outer.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer' });
  const inner = closed(project, 'water', square(5, 5, 10));
  updateMultipolygon(project, relation.id, [inner.id]);
  assert.deepEqual(roles(relation), { [outer.id]: 'outer', [inner.id]: 'inner' });
});

test('a way already claimed by another multipolygon is rejected', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  createMultipolygon(project, [outer.id]);
  const other = closed(project, 'water', square(30, 0, 10));
  assert.throws(() => createMultipolygon(project, [outer.id, other.id]), /已属于多面关系/);
});

test('areaRings and areaContains agree for a hole feature and its relation', () => {
  const project = createProject();
  const outer = closed(project, 'water', square(0, 0, 20));
  const inner = closed(project, 'water', square(5, 5, 10));
  const relation = createMultipolygon(project, [outer.id, inner.id]);

  const feature = {
    id: 'flat',
    geometry: 'polygon',
    nodes: outer.nodes,
    holes: [inner.nodes],
  };
  const flatRings = areaRings(project, feature);
  const relationRings = areaRings(project, relation);
  assert.deepEqual(flatRings.map((ring) => ring.role), ['outer', 'inner']);
  assert.deepEqual(relationRings.map((ring) => ring.role).sort(), ['inner', 'outer']);

  assert.equal(areaContains(project, feature, { x: 2, y: 2 }), true);
  assert.equal(areaContains(project, relation, { x: 2, y: 2 }), true);
  assert.equal(areaContains(project, feature, { x: 10, y: 10 }), false);
  assert.equal(areaContains(project, relation, { x: 10, y: 10 }), false);
});

test('convertFeatureToMultipolygon reuses the drawn area as the outer way', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  assert.equal(relationTypeOf(relation), 'multipolygon');
  assert.deepEqual(roles(relation), { [lake.id]: 'outer' });
  assert.equal(project.features.includes(lake), true, 'the area keeps its identity');
  assert.equal(convertFeatureToMultipolygon(project, lake.id), relation, 'conversion is idempotent');
});

test('convertFeatureToMultipolygon migrates legacy holes into inner ways', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const hole = drawnArea(project, 'water', square(5, 5, 10));
  lake.holes = [hole.nodes];
  const relation = convertFeatureToMultipolygon(project, lake.id);
  assert.equal(roles(relation)[lake.id], 'outer');
  const innerWays = relation.members.filter((member) => member.role === 'inner').map((m) => m.ref);
  assert.equal(innerWays.length, 1);
  assert.deepEqual(lake.holes, [], 'legacy hole data is cleared after migration');
  const area = relationAreaFeature(project, relation);
  assert.equal(area.holes.length, 1);
  assert.equal(area.nodes.length, 4, 'relation area uses implicit closure');
});

test('appendRingWay adds a disjoint ring as a new outer', () => {
  const project = createProject();
  const area = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, area.id);
  const outer = appendRingWay(project, relation.id, square(30, 0, 20));
  assert.equal(roles(relation)[outer.id], 'outer');
  assert.equal(roles(relation)[area.id], 'outer');
});

test('legacy-hole migration is idempotent and leaves no-hole polygons alone', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const plain = drawnArea(project, 'park', square(30, 0, 10));
  const hole = square(5, 5, 5).map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  });
  lake.holes = [hole];

  assert.equal(migrateLegacyMultipolygonHoles(project), 1);
  const relation = project.relations.find(
    (item) => osmTagObject(item.tags).type === 'multipolygon',
  );
  assert.ok(relation);
  assert.equal(relation.category, 'water');
  assert.equal(lake.category, 'relation_part');
  assert.equal(lake.holes.length, 0);
  assert.equal(relation.members.filter((member) => member.role === 'inner').length, 1);
  const after = JSON.stringify({ features: project.features, relations: project.relations });

  assert.equal(migrateLegacyMultipolygonHoles(project), 0);
  assert.equal(JSON.stringify({ features: project.features, relations: project.relations }), after);
  assert.equal(project.relations.length, 1);
  assert.equal(plain.category, 'park');
});

test('migration appends leftover legacy holes to an existing relation only once', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = createMultipolygon(project, [lake.id]);
  const hole = square(5, 5, 5).map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  });
  lake.holes = [hole];
  assert.equal(migrateLegacyMultipolygonHoles(project), 1);
  assert.equal(relation.members.filter((member) => member.role === 'inner').length, 1);
  assert.equal(migrateLegacyMultipolygonHoles(project), 0);
  assert.equal(relation.members.filter((member) => member.role === 'inner').length, 1);
});

test('multipolygon relation owns category, properties and authored appearance', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  replaceDomainValues(ensureDomainBag(lake), { 'custom:owner': 'city' });
  lake.style = { color: '#123456' };
  lake.display = { minZoom: 8 };
  const relation = createMultipolygon(project, [lake.id]);
  assert.equal(relation.category, 'water');
  assert.deepEqual(relation.properties, { 'custom:owner': 'city' });
  assert.deepEqual(relation.style, { color: '#123456' });
  assert.deepEqual(relation.display, { minZoom: 8 });
  assert.equal(lake.category, 'relation_part');
  assert.deepEqual(domainValueObject(domainBag(lake)), {});
  assert.deepEqual(lake.style, {});
});

test('appendInnerWay adds a real closed way as an inner ring', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const way = appendInnerWay(project, relation.id, square(5, 5, 10));
  assert.equal(way.category, 'relation_part');
  assert.equal(way.geometry, 'line');
  assert.equal(way.extensions.ring, true);
  assert.deepEqual(roles(relation), { [lake.id]: 'outer', [way.id]: 'inner' });
  appendInnerWay(project, relation.id, square(2, 2, 4));
  assert.equal(relation.members.filter((member) => member.role === 'inner').length, 2);
});

test('relationAreaFeature validates against the outer that contains the probe', () => {
  const project = createProject();
  const outerA = drawnArea(project, 'water', square(0, 0, 10));
  const outerB = drawnArea(project, 'water', square(20, 0, 10));
  const relation = createMultipolygon(project, [outerA.id, outerB.id]);
  const areaA = relationAreaFeature(project, relation, { x: 2, y: 2 });
  const areaB = relationAreaFeature(project, relation, { x: 22, y: 2 });
  assert.deepEqual(areaA.nodes, outerA.nodes);
  assert.deepEqual(areaB.nodes, outerB.nodes);
  assert.equal(areaB.holes.length, 0);
});

test('multipolygon members survive save and load as ring lines', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const inner = appendInnerWay(project, relation.id, square(5, 5, 10));
  const loaded = validateProject(JSON.parse(serializeProject(project)));
  const restored = loaded.relations.find((item) => item.id === relation.id);
  assert.ok(restored, 'the multipolygon relation survives round-trip');
  assert.deepEqual(
    restored.members.map((member) => member.role),
    ['outer', 'inner'],
  );
  const outer = loaded.features.find((feature) => feature.id === lake.id);
  assert.equal(outer.geometry, 'line');
  assert.equal(outer.extensions.ring, true);
  assert.equal(loaded.features.find((feature) => feature.id === inner.id).extensions.ring, true);
});

test('deleting a multipolygon removes untyped members but keeps semantic lines', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  appendInnerWay(project, relation.id, square(5, 5, 10));
  assert.equal(project.features.find((feature) => feature.id === lake.id).category, 'relation_part');
  deleteRelation(project, relation.id);
  assert.equal(project.relations.length, 0);
  assert.equal(project.features.length, 0, 'untyped member geometry is removed with the relation');

  const road = closed(project, 'custom_line', square(30, 0, 10), { name: '环路' });
  const semantic = createMultipolygon(project, [road.id]);
  deleteRelation(project, semantic.id);
  assert.ok(project.features.some((feature) => feature.id === road.id), 'semantic lines stay in their own layer');
});

test('removing the last inner collapses a bare outer into a simple area', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  lake.name = '湖';
  replaceDomainValues(ensureDomainBag(lake), { notes: '保留' });
  lake.style = { fill: '#123456' };
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const inner = appendInnerWay(project, relation.id, square(5, 5, 5));
  removeMembers(project, relation.id, [`way:${inner.id}`]);
  assert.equal(project.relations.length, 0);
  assert.equal(project.features.length, 1, 'the removed inner way is cleaned up');
  const outer = project.features[0];
  assert.equal(outer.id, lake.id);
  assert.equal(outer.category, 'water');
  assert.equal(outer.geometry, 'polygon');
  assert.equal(outer.extensions?.ring, undefined);
  assert.equal(outer.name, '湖');
  assert.equal(propertyView(outer).notes, '保留');
  assert.equal(outer.style.fill, '#123456');
});

test('removing the last inner keeps a multi-outer relation intact', () => {
  const project = createProject();
  const first = drawnArea(project, 'water', square(0, 0, 20));
  const second = drawnArea(project, 'water', square(30, 0, 20));
  const relation = createMultipolygon(project, [first.id, second.id]);
  const inner = appendInnerWay(project, relation.id, square(5, 5, 5));
  removeMembers(project, relation.id, [`way:${inner.id}`]);
  assert.ok(project.relations.some((item) => item.id === relation.id));
  for (const feature of [first, second]) {
    const live = project.features.find((item) => item.id === feature.id);
    assert.equal(live.category, 'relation_part');
    assert.equal(live.geometry, 'line');
  }
});

test('a referenced single-outer relation is not collapsed', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const inner = appendInnerWay(project, relation.id, square(5, 5, 5));
  project.relations.push({
    id: 'parent',
    type: 'multipolygon',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [{ type: 'relation', ref: relation.id, role: 'outer' }],
  });
  removeMembers(project, relation.id, [`way:${inner.id}`]);
  assert.ok(project.relations.some((item) => item.id === relation.id));
  const outer = project.features.find((feature) => feature.id === lake.id);
  assert.equal(outer.category, 'relation_part');
  assert.equal(outer.geometry, 'line');
  assert.equal(outer.extensions.ring, true);
});

test('a semantic outer keeps the single-outer relation', () => {
  const project = createProject();
  const line = closed(project, 'custom_line', square(0, 0, 20), { name: '环路' });
  const relation = createMultipolygon(project, [line.id]);
  const inner = appendInnerWay(project, relation.id, square(5, 5, 5));
  removeMembers(project, relation.id, [`way:${inner.id}`]);
  assert.ok(project.relations.some((item) => item.id === relation.id));
  const outer = project.features.find((feature) => feature.id === line.id);
  assert.equal(outer.category, 'custom_line');
  assert.equal(outer.geometry, 'line');
});

test('copying a composite area copies every member and only its own relation', () => {
  const project = createProject();
  const lake = drawnArea(project, 'water', square(0, 0, 20));
  lake.name = '湖';
  const relation = convertFeatureToMultipolygon(project, lake.id);
  appendInnerWay(project, relation.id, square(5, 5, 5));
  project.relations.push({
    id: 'parent',
    type: 'multipolygon',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [{ type: 'way', ref: lake.id, role: 'outer' }],
  });
  const clip = copyObjects(project, [lake.id]);
  assert.equal(clip.features.length, 2);
  assert.deepEqual(clip.relations.map((item) => item.id), [relation.id]);
  assert.equal(clip.preserveLayers, true);
  const inserted = pasteObjects(project, clip, { x: 100, y: 0 }, { target: 'water' });
  const pasted = project.relations.find((item) => !['parent', relation.id].includes(item.id));
  assert.ok(pasted, 'the copied relation is created');
  assert.equal(pasted.category, 'water');
  const pastedOuterId = pasted.members.find((member) => member.role === 'outer').ref;
  const pastedOuter = inserted.find((feature) => feature.id === pastedOuterId);
  assert.equal(pastedOuter.category, 'relation_part', 'member keeps its member layer');
  const parent = project.relations.find((item) => item.id === 'parent');
  assert.deepEqual(parent.members.map((member) => member.ref), [lake.id]);
  assert.ok(!parent.members.some((member) => member.ref === pastedOuterId));
  for (const member of pasted.members)
    assert.deepEqual(
      project.relations
        .filter((item) => (item.members || []).some((entry) => entry.ref === member.ref))
        .map((item) => item.id),
      [pasted.id],
      'the copied member only belongs to the copied relation',
    );
});

test('copied semantic members keep their layer and attributes', () => {
  const project = createProject();
  const line = closed(project, 'custom_line', square(0, 0, 20), {
    name: '环路',
    properties: { foo: 'bar' },
    tags: { barrier: 'fence' },
  });
  const relation = createMultipolygon(project, [line.id]);
  appendInnerWay(project, relation.id, square(5, 5, 5));
  const clip = copyObjects(project, [], { relationIds: [relation.id] });
  const inserted = pasteObjects(project, clip, { x: 100, y: 0 }, { target: 'water' });
  const copy = inserted.find((feature) => feature.category === 'custom_line');
  assert.ok(copy, 'the semantic member is copied');
  assert.equal(copy.name, '环路');
  assert.equal(propertyView(copy).foo, 'bar');
  assert.equal(osmTagObject(copy.tags).barrier, 'fence');
  const pasted = project.relations.find((item) => item.id !== relation.id);
  assert.ok(pasted.members.some((member) => member.ref === copy.id));
});
