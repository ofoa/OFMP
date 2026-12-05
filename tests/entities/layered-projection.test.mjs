import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, validateProject } = await import('../../src/editor/model/model.js');
const { serializeProject } = await import('../../src/editor/model/layered-schema.js');
const { layeredProject, createEntityIndex, findByOid, nativeEntity, osmEntity, osmRef, ofmpRef } = await import(
  '../../src/editor/entities/index.js'
);
const { renderFields } = await import('../../src/editor/render/entry.js');
const { projectView, projectRefOf, projectEntity, projectDomain, projectRender } = await import(
  '../../src/editor/api/project-api.js'
);
const { resolvedStyle } = await import('../../src/editor/model/style-resolver.js');
const { appendInnerWay, convertFeatureToMultipolygon } = await import(
  '../../src/editor/relation/multipolygon.js'
);

const points = (...values) => values.map(([x, y]) => ({ x, y }));

test('a plain road is an OSM way plus domain/render entries', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));

  const layers = layeredProject(project);
  const way = layers.entities.osm.ways[road.id];

  assert.ok(way);
  assert.equal(way.oid, null);
  assert.deepEqual(way.nodes, road.nodes);
  assert.equal(layers.entities.ofmp.assemblies[road.id], undefined);
  assert.equal(layers.domain.osmMeta[osmRef('way', road.id)].category, 'street');
  assert.ok(layers.render.entities[osmRef('way', road.id)]);
});

test('a text object is a native entity, not an OSM way', () => {
  const project = createProject();
  const text = addFeature(project, 'label_city', points([10, 20]), { name: '青屿市' });

  const layers = layeredProject(project);
  assert.equal(layers.entities.osm.ways[text.id], undefined);
  assert.ok(layers.entities.ofmp.texts[text.id]);
  assert.equal(layers.entities.ofmp.texts[text.id].text, '青屿市');
  assert.equal(layers.entities.ofmp.texts[text.id].anchor, osmRef('node', text.nodes[0]));
  assert.ok(layers.domain.ofmpMeta[ofmpRef('text', text.id)]);
  assert.ok(layers.render.entities[ofmpRef('text', text.id)]);
});

test('a smart-road source becomes an Assembly while its parts stay OSM ways', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  const part = addFeature(project, 'street', points([0, 5], [100, 5]), {
    extensions: { smartPart: { parent: road.id, role: 'forward' } },
  });

  const layers = layeredProject(project);
  const assembly = layers.entities.ofmp.assemblies[road.id];

  assert.ok(assembly);
  assert.equal(assembly.kind, 'roadAssembly');
  assert.deepEqual(assembly.axis.nodes, road.nodes);
  assert.equal(assembly.members.length, 1);
  assert.equal(assembly.members[0].ref, osmRef('way', part.id));
  assert.equal(assembly.members[0].role, 'forward');
  assert.equal(layers.entities.osm.ways[road.id].id, road.id);
  assert.equal(layers.entities.osm.ways[part.id].id, part.id);
  assert.ok(layers.render.entities[ofmpRef('assembly', road.id)]);
});

test('legacy relations are exposed as reserved OSM relations without members', () => {
  const project = createProject();
  project.relations.push({
    id: 'legacy-admin',
    type: 'administrative-boundary',
    a: 'place',
    b: 'boundary',
  });

  const relation = layeredProject(project).entities.osm.relations['legacy-admin'];
  assert.equal(relation.legacy, true);
  assert.deepEqual(relation.members, []);
  assert.deepEqual(relation.tags, { type: 'administrative-boundary' });
  assert.equal(relation.oid, null);
});

test('oid is metadata and references stay on internal ids', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  road.oid = 123456789;
  road.osm = { version: 4, changeset: 99, timestamp: '2026-01-01T00:00:00Z', visible: true };

  const layers = layeredProject(project);
  assert.equal(layers.entities.osm.ways[road.id].oid, 123456789);
  assert.deepEqual(findByOid(project, 'way', 123456789), {
    kind: 'way',
    id: road.id,
    ref: osmRef('way', road.id),
  });
  assert.equal(findByOid(project, 'way', 999), null);
});

test('projection does not mutate the stored flat project', () => {
  const project = createProject();
  addFeature(project, 'street', points([0, 0], [10, 0]));
  addFeature(project, 'label_city', points([5, 5]), { name: '青屿市' });
  const before = JSON.stringify(project);
  layeredProject(project);
  assert.equal(JSON.stringify(project), before);
});

test('a canonical multipolygon keeps area domain and render state on its relation', () => {
  const project = createProject();
  const lake = addFeature(project, 'water', points([0, 0], [20, 0], [20, 20], [0, 20]), {
    properties: { 'custom:owner': 'city' },
    style: { color: '#123456' },
    display: { minZoom: 8 },
  });
  const relation = convertFeatureToMultipolygon(project, lake.id);
  const inner = appendInnerWay(project, relation.id, points([5, 5], [10, 5], [10, 10], [5, 10]));

  const layers = layeredProject(project);
  const relationRef = osmRef('relation', relation.id);
  assert.equal(layers.entities.osm.ways[lake.id].holes, undefined);
  assert.equal(layers.entities.osm.ways[inner.id].holes, undefined);
  assert.equal(layers.domain.osmMeta[osmRef('way', lake.id)].category, 'relation_part');
  assert.equal(layers.domain.osmMeta[osmRef('way', inner.id)].category, 'relation_part');
  assert.equal(layers.domain.osmMeta[relationRef].category, 'water');
  assert.equal(layers.domain.osmMeta[relationRef].properties['custom:owner'], 'city');
  assert.equal(layers.render.entities[relationRef].style.color, '#123456');
  assert.equal(layers.render.entities[relationRef].display.minZoom, 8);
});

test('a point feature is one tagged OSM node with domain and render entries', () => {
  const project = createProject();
  const poi = addFeature(project, 'cafe', points([10, 10]), { tags: { amenity: 'cafe' } });

  const layers = layeredProject(project);
  assert.deepEqual(layers.entities.osm.nodes[poi.nodes[0]].tags, { amenity: 'cafe' });
  assert.equal(layers.entities.ofmp.texts[poi.id], undefined);
  assert.ok(layers.domain.osmMeta[osmRef('node', poi.nodes[0])]);
  assert.ok(layers.render.entities[osmRef('node', poi.nodes[0])]);
  assert.equal(layers.entities.ofmp.points, undefined);
});

test('multiple ways may share a node while point features stay 1:1', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));
  const branch = addFeature(project, 'street', points([100, 0], [100, 100]));
  branch.nodes[0] = road.nodes[1];
  const poi = addFeature(project, 'cafe', points([10, 10]));

  const layers = layeredProject(project);
  assert.equal(layers.entities.osm.ways[road.id].nodes[1], road.nodes[1]);
  assert.equal(layers.entities.osm.ways[branch.id].nodes[0], road.nodes[1]);
  assert.ok(layers.entities.osm.nodes[poi.nodes[0]]);
  assert.ok(layers.domain.osmMeta[osmRef('node', poi.nodes[0])]);
});

test('entity index answers id and oid lookups in one pass', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  road.oid = 42;

  const index = createEntityIndex(project);
  assert.equal(index.ref('way', road.id), osmRef('way', road.id));
  assert.equal(index.ref('way', 'missing'), null);
  assert.deepEqual(index.findByOid('way', 42), {
    kind: 'way', id: road.id, ref: osmRef('way', road.id),
  });
  assert.equal(index.findByOid('way', 7), null);
  assert.equal(index.has('way', road.id), true);
});

test('single-entity lookup matches the full projection', () => {
  const project = createProject();
  const building = addFeature(project, 'building', points([0, 0], [10, 0], [10, 10], [0, 10]), {});
  building.holes = [building.nodes.slice(0, 3)];
  building.oid = 7;

  const layers = layeredProject(project);
  assert.deepEqual(osmEntity(project, osmRef('way', building.id)), layers.entities.osm.ways[building.id]);
  assert.deepEqual(
    osmEntity(project, osmRef('node', building.nodes[0])),
    layers.entities.osm.nodes[building.nodes[0]],
  );
  assert.equal(osmEntity(project, osmRef('way', 'missing')), null);
});

test('single native lookup matches the full projection', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  const text = addFeature(project, 'label_city', points([10, 10]), { name: '青屿市' });
  project.extensions.engineeringGuides = { road: [{ type: 'line' }] };

  const layers = layeredProject(project);
  assert.deepEqual(
    nativeEntity(project, ofmpRef('assembly', road.id)),
    layers.entities.ofmp.assemblies[road.id],
  );
  assert.deepEqual(
    nativeEntity(project, ofmpRef('text', text.id)),
    layers.entities.ofmp.texts[text.id],
  );
  const guide = Object.values(layers.entities.ofmp.guides)[0];
  assert.deepEqual(nativeEntity(project, ofmpRef('guide', guide.id)), guide);
  assert.equal(nativeEntity(project, ofmpRef('text', 'missing')), null);
  assert.equal(nativeEntity(project, osmRef('way', road.id)), null);
});

test('project api addresses features by EntityRef', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));
  const poi = addFeature(project, 'cafe', points([10, 10]));
  const text = addFeature(project, 'label_city', points([20, 20]), { name: '名称' });
  const smart = addFeature(project, 'primary', points([0, 50], [100, 50]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });

  assert.equal(projectRefOf(road), osmRef('way', road.id));
  assert.equal(projectRefOf(poi), osmRef('node', poi.nodes[0]));
  assert.equal(projectRefOf(text), ofmpRef('text', text.id));
  assert.equal(projectRefOf(smart), ofmpRef('assembly', smart.id));

  assert.deepEqual(projectEntity(project, osmRef('way', road.id)).nodes, road.nodes);
  assert.equal(projectDomain(project, osmRef('way', road.id)).category, 'street');
  assert.ok(projectRender(project, osmRef('way', road.id)).style);

  assert.deepEqual(projectRender(project, osmRef('way', 'missing')), {
    style: {}, styleRanges: [], label: {}, display: {},
  });
  assert.ok(projectView(project).entities.osm.ways[road.id]);
});

test('render lookup prefers the render layer and falls back to the flat feature', () => {
  const project = createProject();
  const poi = addFeature(project, 'cafe', points([10, 10]));
  const ref = projectRefOf(poi);

  assert.equal(renderFields(project, poi), poi);
  project.render = {
    entities: {
      [ref]: { style: { color: '#123456' }, styleRanges: [], label: {}, display: { minZoom: 5 } },
    },
  };
  const fields = renderFields(project, poi);
  assert.equal(fields.style.color, '#123456');
  assert.equal(fields.display.minZoom, 5);
  assert.equal(fields.category, poi.category);
  assert.equal(fields.nodes, poi.nodes);
});

test('paint resolution reads the render layer through the lookup seam', () => {
  const project = createProject();
  const line = addFeature(project, 'custom_line', points([0, 0], [10, 0]));
  project.render = {
    entities: {
      [projectRefOf(line)]: {
        style: { color: '#123456' }, styleRanges: [], label: {}, display: {},
      },
    },
  };
  assert.equal(resolvedStyle(project, line).color, '#123456');
});

test('a missing render layer falls back to layer styles instead of blocking the project', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  const data = JSON.parse(serializeProject(project));
  delete data.render.entities;

  const restored = validateProject(data);
  const feature = restored.features.find((item) => item.id === road.id);
  assert.ok(feature);
  const style = resolvedStyle(restored, feature);
  assert.ok(style.color);
  assert.ok(Number.isFinite(Number(style.widthM ?? style.widthPx)));
});
