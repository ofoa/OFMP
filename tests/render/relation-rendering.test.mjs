import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { relationAreaCategory } = await import('../../src/editor/model/relation-catalog.js');
const {
  hitRelation,
  hitMultipolygonMemberWay,
  relationBounds,
  relationCandidatesAt,
  relationGeometry,
  relationLayerMarkup,
  relationMarkup,
  relationLayerState,
  relationVisibleAtZoom,
  stitchChains,
} = await import('../../src/editor/render/relation.js');
const { runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');
const { memberWaySelectionMarkup } = await import('../../src/editor/render/geometry-preview.js');

function putNodes(project, entries) {
  for (const [id, x, y] of entries) project.nodes[id] = { x, y };
}

function line(project, ids, category = 'street') {
  return addFeature(project, category, ids.map((id) => ({ id, x: 0, y: 0 })));
}

function multipolygonFixture() {
  const project = createProject();
  putNodes(project, [
    ['n1', 0, 0], ['n2', 10, 0], ['n3', 10, 10], ['n4', 0, 10],
    ['i1', 2, 2], ['i2', 8, 2], ['i3', 8, 8], ['i4', 2, 8],
  ]);
  const outerA = line(project, ['n1', 'n2']);
  const outerB = line(project, ['n2', 'n3', 'n4', 'n1']);
  const inner = line(project, ['i1', 'i2', 'i3', 'i4', 'i1']);
  project.relations.push({
    id: 'mp',
    tags: runtimeOsmTags({ type: 'multipolygon', natural: 'water' }),
    members: [
      { type: 'way', ref: outerA.id, role: 'outer' },
      { type: 'way', ref: outerB.id, role: 'outer' },
      { type: 'way', ref: inner.id, role: 'inner' },
    ],
  });
  return { project, relation: project.relations[0], outerA, outerB, inner };
}

test('stitchChains joins outer ways and reports open chains', () => {
  assert.deepEqual(
    stitchChains([['a', 'b'], ['b', 'c', 'd', 'a']]).rings,
    [['a', 'b', 'c', 'd', 'a']],
  );
  const open = stitchChains([['a', 'b'], ['c', 'd']]);
  assert.deepEqual(open.rings, []);
  assert.equal(open.open.length, 2);
});

test('drawn areas that close implicitly still stitch into a multipolygon', () => {
  const project = createProject();
  putNodes(project, [
    ['n1', 0, 0], ['n2', 10, 0], ['n3', 10, 10], ['n4', 0, 10],
    ['i1', 2, 2], ['i2', 8, 2], ['i3', 8, 8], ['i4', 2, 8],
  ]);
  // The drawing tool keeps the closing edge implicit: no repeated first node.
  const outer = addFeature(project, 'water', ['n1', 'n2', 'n3', 'n4'].map((id) => ({ id, x: 0, y: 0 })));
  const inner = addFeature(project, 'water', ['i1', 'i2', 'i3', 'i4'].map((id) => ({ id, x: 0, y: 0 })));
  assert.equal(outer.geometry, 'polygon');
  assert.notEqual(outer.nodes[0], outer.nodes.at(-1));
  project.relations.push({
    id: 'mp',
    tags: runtimeOsmTags({ type: 'multipolygon', natural: 'water' }),
    members: [
      { type: 'way', ref: outer.id, role: 'outer' },
      { type: 'way', ref: inner.id, role: 'inner' },
    ],
  });
  const relation = project.relations[0];
  const geometry = relationGeometry(project, relation);
  assert.equal(geometry.error, null);
  assert.equal(geometry.rings.length, 1);
  assert.deepEqual(geometry.rings[0].nodes, ['n1', 'n2', 'n3', 'n4', 'n1']);
  assert.equal(geometry.rings[0].holes.length, 1);
  assert.match(relationMarkup(project, relation, { scale: 1 }), /fill-rule="evenodd"/);
});

test('multipolygon geometry stitches outer ways and assigns the inner hole', () => {
  const { project, relation } = multipolygonFixture();
  const geometry = relationGeometry(project, relation);

  assert.equal(geometry.kind, 'multipolygon');
  assert.equal(geometry.rings.length, 1);
  assert.deepEqual(geometry.rings[0].nodes, ['n1', 'n2', 'n3', 'n4', 'n1']);
  assert.equal(geometry.rings[0].holes.length, 1);
  assert.equal(geometry.error, null);

  const markup = relationMarkup(project, relation, { scale: 1, selected: true });
  assert.match(markup, /data-relation-id="mp"/);
  assert.match(markup, /fill-rule="evenodd"/);
  const fillPath = markup.match(/<path d="([^"]+)" fill="#/)[1];
  assert.equal((fillPath.match(/M/g) || []).length, 2, 'outer ring plus one hole subpath');
});

test('selected multipolygon member chains stitch into one closed outline', () => {
  const project = createProject();
  putNodes(project, [['n1', 0, 0], ['n2', 10, 0], ['n3', 10, 10], ['n4', 0, 10]]);
  const markup = memberWaySelectionMarkup(
    project,
    [{ nodes: ['n1', 'n2', 'n3'] }, { nodes: ['n3', 'n4', 'n1'] }],
    new Set(),
    1,
  );
  assert.equal((markup.match(/<path /g) || []).length, 1);
  assert.match(markup, /Z"/);
  assert.equal((markup.match(/data-node=/g) || []).length, 4);
});

test('implicitly closed member ways keep their closing edge in the selection outline', () => {
  const project = createProject();
  putNodes(project, [['n1', 0, 0], ['n2', 10, 0], ['n3', 10, 10], ['n4', 0, 10]]);
  const markup = memberWaySelectionMarkup(
    project,
    [{ geometry: 'line', nodes: ['n1', 'n2', 'n3', 'n4'], extensions: { ring: true } }],
    new Set(),
    1,
  );
  assert.match(markup, /L0,0Z"/);
});

test('multipolygon relations take their area style from relation tags', () => {
  const { project, relation } = multipolygonFixture();
  assert.equal(relationAreaCategory(relation), 'water');
  const markup = relationMarkup(project, relation, { scale: 1 });
  assert.match(markup, new RegExp(`fill="${project.styles.water.color}"`));
  // Composite faces use the same layer opacity as simple polygons.
  assert.match(markup, /opacity="1"/);
  assert.doesNotMatch(markup, /fill-opacity="0\.55"/);

  relation.tags = runtimeOsmTags({ type: 'multipolygon', natural: 'wood' });
  assert.equal(relationAreaCategory(relation), 'wood');
  const wood = relationMarkup(project, relation, { scale: 1 });
  assert.match(wood, new RegExp(`fill="${project.styles.wood.color}"`));
});

test('multipolygon fills reuse the area layer texture and opacity', () => {
  const { project, relation } = multipolygonFixture();
  project.styles.water = {
    ...project.styles.water,
    opacity: 0.4,
    fillPattern: { type: 'dots', size: 6, color: '#123456', minZoom: 13 },
  };
  // `zoom` is an OSM zoom level, the same unit as style ranges and textures.
  const markup = relationMarkup(project, relation, { scale: 2, zoom: 18 });
  assert.match(markup, /<defs><pattern id="relation-fill-mp"/);
  assert.match(markup, /fill="url\(#relation-fill-mp\)"/);
  assert.match(markup, /opacity="0.4"/);
  assert.doesNotMatch(relationMarkup(project, relation, { scale: 2, zoom: 12 }), /<pattern/);
});

test('multipolygon relations without area tags keep the relation colour', () => {
  const { project, relation } = multipolygonFixture();
  relation.tags = runtimeOsmTags({ type: 'multipolygon' });
  assert.equal(relationAreaCategory(relation), null);
  const markup = relationMarkup(project, relation, { scale: 1 });
  assert.match(markup, /fill-opacity="0.16"/);
});

test('an unclosed multipolygon is reported instead of silently filled', () => {
  const project = createProject();
  putNodes(project, [['a', 0, 0], ['b', 5, 0]]);
  const way = line(project, ['a', 'b']);
  project.relations.push({
    id: 'open',
    tags: runtimeOsmTags({ type: 'multipolygon' }),
    members: [{ type: 'way', ref: way.id, role: 'outer' }],
  });

  const geometry = relationGeometry(project, project.relations[0]);
  assert.equal(geometry.rings.length, 0);
  assert.equal(geometry.open.length, 1);
  assert.equal(geometry.error, 'no-outer');
  assert.match(relationMarkup(project, project.relations[0], { scale: 1 }), /polyline/);
});

test('boundary relations expose member geometry but contribute no paint', () => {
  const project = createProject();
  putNodes(project, [['a', 0, 0], ['b', 10, 0], ['c', 10, 10]]);
  const way = line(project, ['a', 'b', 'c'], 'boundary_local');
  putNodes(project, [['label', 2, 2]]);
  project.relations.push({
    id: 'admin',
    tags: runtimeOsmTags({ type: 'boundary', boundary: 'administrative', admin_level: '8', name: '青屿市' }),
    members: [
      { type: 'way', ref: way.id, role: 'outer' },
      { type: 'node', ref: 'label', role: 'label' },
    ],
  });

  const geometry = relationGeometry(project, project.relations[0]);
  assert.equal(geometry.kind, 'path');
  assert.deepEqual(geometry.paths[0].nodes, ['a', 'b', 'c']);
  assert.equal(geometry.points[0].role, 'label');

  // The node/way features own the visible paint; the relation must stay empty.
  assert.equal(relationMarkup(project, project.relations[0], { scale: 1 }), '');
});

test('legacy administrative relations keep derived members but draw nothing', () => {
  const project = createProject();
  const place = addFeature(project, 'custom_text', [{ x: 1, y: 1 }], { name: '地名' });
  const boundary = addFeature(project, 'boundary_local', [
    { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }, { x: 0, y: 0 },
  ]);
  project.relations.push({
    id: 'legacy',
    type: 'administrative-boundary',
    a: place.id,
    b: boundary.id,
  });

  const geometry = relationGeometry(project, project.relations[0]);
  assert.equal(geometry.kind, 'path');
  assert.equal(geometry.paths.length, 1);
  assert.equal(geometry.points.length, 1);
  assert.equal(relationMarkup(project, project.relations[0], { scale: 1 }), '');
});

test('route order and restriction via markers follow member roles', () => {
  const project = createProject();
  putNodes(project, [['a', 0, 0], ['b', 10, 0], ['c', 20, 0]]);
  const first = line(project, ['a', 'b']);
  const second = line(project, ['b', 'c']);
  project.relations.push({
    id: 'route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [
      { type: 'way', ref: first.id, role: '' },
      { type: 'node', ref: 'b', role: 'stop' },
      { type: 'way', ref: second.id, role: '' },
    ],
  });
  const route = relationGeometry(project, project.relations[0]);
  assert.deepEqual(route.paths.map((path) => path.nodes), [['a', 'b'], ['b', 'c']]);

  project.relations.push({
    id: 'turn',
    tags: runtimeOsmTags({ type: 'restriction', restriction: 'no_left_turn' }),
    members: [
      { type: 'way', ref: first.id, role: 'from' },
      { type: 'node', ref: 'b', role: 'via' },
      { type: 'way', ref: second.id, role: 'to' },
    ],
  });
  const turn = relationGeometry(project, project.relations[1]);
  assert.equal(turn.kind, 'restriction');
  assert.deepEqual(turn.viaPoint, { x: 10, y: 0 });
  assert.deepEqual(turn.from, { x: 10, y: 0 });
  const markup = relationMarkup(project, project.relations[1], { scale: 1 });
  assert.match(markup, /stroke-dasharray/);
  assert.match(markup, /<circle/);
});

test('relation bounds and hit testing respect holes and tolerance', () => {
  const { project, relation } = multipolygonFixture();
  assert.deepEqual(relationBounds(project, relation), { x: 0, y: 0, x2: 10, y2: 10 });

  assert.equal(hitRelation(project, { x: 1, y: 1 }, { tolerance: 0 })?.relationId, 'mp');
  assert.equal(hitRelation(project, { x: 5, y: 5 }, { tolerance: 0.1 }), null);
  assert.equal(hitRelation(project, { x: 20, y: 20 }, { tolerance: 0.5 }), null);
  assert.equal(hitRelation(project, { x: 10.2, y: 5 }, { tolerance: 0.5 })?.relationId, 'mp');
});

test('multipolygon interior hits the relation while its outline hits the member way', () => {
  const { project, relation } = multipolygonFixture();
  assert.equal(hitRelation(project, { x: 1, y: 1 }, { tolerance: 0 })?.relationId, relation.id);
  const outer = hitMultipolygonMemberWay(project, { x: 0, y: 5 }, { tolerance: 0.1 });
  assert.equal(outer?.relationId, relation.id);
  assert.ok(relation.members.some((member) => member.ref === outer.featureId && member.role === 'outer'));
  const inner = hitMultipolygonMemberWay(project, { x: 2, y: 5 }, { tolerance: 0.1 });
  assert.ok(relation.members.some((member) => member.ref === inner.featureId && member.role === 'inner'));
  assert.equal(hitMultipolygonMemberWay(project, { x: 1, y: 1 }, { tolerance: 0.1 }), null);
});

test('layer markup draws every relation in project order', () => {
  const { project } = multipolygonFixture();
  const markup = relationLayerMarkup(project, { scale: 1, selectedIds: ['mp'] });
  assert.match(markup, /data-relation-id="mp"/);
  // Selection is an overlay; the base fill keeps the layer appearance.
  assert.match(markup, /stroke="#e8590c"/);
  assert.doesNotMatch(markup, /fill-opacity="0\.28"/);
  assert.equal(relationLayerMarkup(createProject()), '');
});

function routeFixture() {
  const project = createProject();
  putNodes(project, [['a', 0, 0], ['b', 10, 0]]);
  const way = line(project, ['a', 'b']);
  project.relations.push({
    id: 'route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [{ type: 'way', ref: way.id, role: '' }],
  });
  return { project, relation: project.relations[0] };
}

test('relation layers honour visibility, lock, opacity and zoom limits', () => {
  const { project, relation } = routeFixture();
  project.extensions.layers = { hidden: ['relation_route'] };
  assert.equal(relationLayerState(project, relation).hidden, true);
  assert.equal(relationVisibleAtZoom(project, relation), false);
  assert.equal(relationMarkup(project, relation, { scale: 1 }), '');
  assert.equal(hitRelation(project, { x: 5, y: 0 }, { tolerance: 1 }), null);

  delete project.extensions.layers;
  relation.display = { opacity: 0.5, minZoom: 10, maxZoom: 18 };
  project.extensions.layers = { opacity: { relation_route: 0.5 } };
  assert.equal(relationLayerState(project, relation).opacity, 0.25);
  assert.equal(relationVisibleAtZoom(project, relation, 8), false);
  assert.equal(relationVisibleAtZoom(project, relation, 12), true);
  assert.equal(relationVisibleAtZoom(project, relation, 20), false);
  assert.match(relationMarkup(project, relation, { scale: 1, zoom: 12 }), /opacity="0.25"/);

  project.extensions.layers = { locked: ['relation_route'] };
  assert.equal(relationLayerState(project, relation).locked, true);
  assert.equal(hitRelation(project, { x: 5, y: 0 }, { tolerance: 1 }), null);
  assert.match(relationMarkup(project, relation, { scale: 1 }), /data-relation-id="route"/);
});

test('relation style ranges and pseudo-category styles resolve at zoom', () => {
  const { project, relation } = routeFixture();
  project.styles.relation_route = { color: '#123456', widthPx: 4 };
  project.extensions.display.styleRanges = {
    relation_route: [{ minZoom: 0, maxZoom: 10, style: { widthPx: 7 } }],
  };

  const close = relationMarkup(project, relation, { scale: 1, zoom: 5 });
  assert.match(close, /stroke="#123456"/);
  assert.match(close, /stroke-width="7"/);

  const far = relationMarkup(project, relation, { scale: 1, zoom: 14 });
  assert.match(far, /stroke-width="4"/);

  relation.style = { color: '#654321', widthPx: 9 };
  assert.match(relationMarkup(project, relation, { scale: 1, zoom: 14 }), /stroke="#654321"/);
  assert.match(relationMarkup(project, relation, { scale: 1, zoom: 14 }), /stroke-width="9"/);
});

test('relation candidates order containing multipolygons by area, then nearby types by distance', () => {
  const project = createProject();
  putNodes(project, [
    ['s1', 0, 0], ['s2', 10, 0], ['s3', 10, 10], ['s4', 0, 10],
    ['l1', -10, -10], ['l2', 20, -10], ['l3', 20, 20], ['l4', -10, 20],
  ]);
  const small = line(project, ['s1', 's2', 's3', 's4', 's1']);
  const large = line(project, ['l1', 'l2', 'l3', 'l4', 'l1']);
  project.relations.push(
    { id: 'large', tags: runtimeOsmTags({ type: 'multipolygon' }), members: [{ type: 'way', ref: large.id, role: 'outer' }] },
    { id: 'small', tags: runtimeOsmTags({ type: 'multipolygon' }), members: [{ type: 'way', ref: small.id, role: 'outer' }] },
    { id: 'route', tags: runtimeOsmTags({ type: 'route', route: 'bus' }), members: [{ type: 'way', ref: small.id, role: '' }] },
    { id: 'far', tags: runtimeOsmTags({ type: 'route', route: 'bus' }), members: [{ type: 'way', ref: large.id, role: '' }] },
  );
  const ids = relationCandidatesAt(project, { x: 5, y: 5 }, { tolerance: 6 })
    .map((candidate) => candidate.relation.id);
  // Both multipolygons contain the point; the smaller area wins. The route on
  // the outer square is 5 m away and the outer rectangle is 15 m away.
  assert.deepEqual(ids, ['small', 'large', 'route']);
});

test('hitRelation can restrict left-click selection to multipolygons', () => {
  const project = createProject();
  putNodes(project, [['a', 0, 0], ['b', 10, 0]]);
  const way = line(project, ['a', 'b']);
  project.relations.push({
    id: 'route',
    tags: runtimeOsmTags({ type: 'route', route: 'bus' }),
    members: [{ type: 'way', ref: way.id, role: '' }],
  });
  assert.equal(hitRelation(project, { x: 5, y: 0 }, { tolerance: 1 })?.relationId, 'route');
  assert.equal(hitRelation(project, { x: 5, y: 0 }, { tolerance: 1, types: ['multipolygon'] }), null);
});
