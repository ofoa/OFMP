import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, validateProject, pointFeatureAtNode } = await import(
  '../../src/editor/model/model.js'
);
const { serializeProject, toLayeredProject, fromLayeredProject, isLayeredProject } = await import(
  '../../src/editor/model/layered-schema.js'
);
const { nativeEntities } = await import('../../src/editor/entities/native.js');
const { createRoadAssembly, detachRoadAssembly } = await import(
  '../../src/editor/domain/assemblies.js'
);
const { propertyView, setProperty } = await import('../../src/editor/model/properties.js');
const { transferObjects } = await import('../../src/editor/geometry/object-edit.js');
const { osmTagObject, rawOsmTags, runtimeOsmTags, write } = await import(
  '../../src/editor/entities/tag-keys.js'
);

const points = (...values) => values.map(([x, y]) => ({ x, y }));

function fixtureProject() {
  const project = createProject();
  project.name = '分层测试';
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    name: '梧桐路',
    tags: { highway: 'residential', name: '梧桐路' },
  });
  const building = addFeature(
    project,
    'building',
    points([10, 10], [40, 10], [40, 40], [10, 40]),
    { tags: { building: 'yes' } },
  );
  const poi = addFeature(project, 'cafe', points([50, 50]), { name: '咖啡馆' });
  const label = addFeature(project, 'label_city', points([60, 60]), { name: '青屿市' });
  const smart = addFeature(project, 'primary', points([0, 80], [100, 80]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  const part = addFeature(project, 'street', points([0, 85], [100, 85]), {
    extensions: { smartPart: { parent: smart.id, role: 'forward' } },
  });
  project.relations.push({
    id: 'legacy-admin',
    type: 'administrative-boundary',
    a: label.id,
    b: building.id,
  });
  project.references.push({
    id: 'ref-1',
    name: '参考图',
    data: 'data:image/png;base64,AA==',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
  });
  return { project, road, building, poi, label, smart, part };
}

test('layered save writes OSM entities, native entities, domain and render separately', () => {
  const { project, road, building, poi, label, smart, part } = fixtureProject();
  const layered = toLayeredProject(project);

  assert.equal(layered.schemaVersion, 6);
  assert.equal(layered.dataModelVersion, 2);
  assert.equal(layered.features, undefined);
  assert.ok(layered.entities.osm.ways[road.id]);
  assert.ok(layered.entities.osm.ways[building.id]);
  assert.ok(layered.entities.osm.ways[part.id]);
  assert.equal(layered.entities.osm.ways[smart.id], undefined);
  assert.ok(layered.entities.ofmp.assemblies[smart.id]);
  assert.ok(layered.entities.ofmp.texts[label.id]);
  assert.equal(layered.entities.osm.ways[road.id].style, undefined);
  assert.ok(layered.render.entities[`osm:way:${road.id}`].style);
  assert.equal(layered.domain.osmMeta[`osm:way:${road.id}`].category, 'street');
  assert.ok(layered.entities.osm.nodes[poi.nodes[0]]);
  assert.equal(layered.entities.osm.nodes[poi.nodes[0]].tags.amenity, 'cafe');
  assert.equal(layered.domain.osmMeta[`osm:node:${poi.nodes[0]}`].point, true);
  assert.equal(layered.domain.osmMeta[`osm:node:${poi.nodes[0]}`].featureId, poi.id);
  assert.ok(layered.render.entities[`osm:node:${poi.nodes[0]}`]);
  assert.equal(layered.entities.ofmp.points, undefined);
  assert.equal(layered.entities.osm.relations['legacy-admin'].oid, null);
  // 旧断言（阶段 A 迁移前）：legacy 关系不写成员镜像。
  // assert.deepEqual(layered.entities.osm.relations['legacy-admin'].members, []);
  // 等价新测试：tests/entities/relation-model.test.mjs
  //   “legacy administrative relation persists a derived member mirror”
  assert.deepEqual(layered.entities.osm.relations['legacy-admin'].members, [
    { type: 'node', ref: label.nodes[0], role: 'label' },
    { type: 'way', ref: building.id, role: 'outer' },
  ]);
  assert.equal(layered.domain.osmMeta['osm:relation:legacy-admin'].legacy.a, label.id);
  assert.equal(layered.render.assets.references.length, 1);
});

test('layered file rehydrates into a flat runtime project and keeps editable data', () => {
  const { project, road, building, poi, label, smart, part } = fixtureProject();
  const serialized = serializeProject(project);
  const restored = validateProject(JSON.parse(serialized));

  assert.equal(restored.schemaVersion, 6);
  assert.equal(restored.dataModelVersion, 2);
  assert.ok(restored.features.some((feature) => feature.id === road.id));
  assert.ok(restored.features.some((feature) => feature.id === building.id));
  assert.ok(restored.features.some((feature) => feature.id === poi.id));
  assert.ok(restored.features.some((feature) => feature.id === label.id));
  assert.ok(restored.features.some((feature) => feature.id === smart.id));
  assert.ok(restored.features.some((feature) => feature.id === part.id));

  const restoredRoad = restored.features.find((feature) => feature.id === road.id);
  assert.equal(restoredRoad.name, '梧桐路');
  assert.deepEqual(rawOsmTags(restoredRoad.tags), { highway: 'residential', name: '梧桐路' });
  assert.ok(restoredRoad.style);
  assert.ok(restoredRoad.styleRanges);

  const restoredLabel = restored.features.find((feature) => feature.id === label.id);
  assert.equal(restoredLabel.name, '青屿市');
  assert.equal(restoredLabel.geometry, 'point');

  const restoredSmart = restored.features.find((feature) => feature.id === smart.id);
  assert.equal(restoredSmart.extensions.smartRoad.enabled, true);

  const relation = restored.relations.find((item) => item.id === 'legacy-admin');
  assert.equal(relation.type, 'boundary');
  assert.equal(rawOsmTags(relation.tags).boundary, 'administrative');
  assert.equal(relation.extensions.administrative.placeId, label.id);
  assert.equal(relation.a, undefined);
  assert.equal(relation.b, undefined);
  assert.deepEqual(
    relation.members.map((member) => [member.type, member.ref, member.role]),
    [
      ['node', label.nodes[0], 'label'],
      ['way', building.id, 'outer'],
    ],
  );
  assert.equal(restored.references.length, 1);
});

test('legacy flat projects still load and save as layered files', () => {
  const legacy = JSON.parse(
    readFileSync(new URL('../fixtures/v1.ofmp', import.meta.url), 'utf8'),
  );
  const runtime = validateProject(legacy);
  assert.equal(runtime.schemaVersion, 6);
  assert.equal(runtime.dataModelVersion, 2);

  const layered = JSON.parse(serializeProject(runtime));
  assert.equal(layered.schemaVersion, 6);
  assert.equal(layered.dataModelVersion, 2);
  assert.ok(layered.entities?.osm?.ways);
  assert.equal(layered.features, undefined);

  const restored = validateProject(layered);
  assert.equal(restored.features.length, runtime.features.length);
  assert.equal(restored.schemaVersion, 6);
});

test('serialized layered file contains no per-feature render fields in core ways', () => {
  const { project, road } = fixtureProject();
  const data = JSON.parse(serializeProject(project));
  const way = data.entities.osm.ways[road.id];

  assert.equal(way.style, undefined);
  assert.equal(way.label, undefined);
  assert.equal(way.display, undefined);
  assert.ok(data.render.entities[`osm:way:${road.id}`]);
});

test('a point feature is persisted as one tagged OSM node', () => {
  const project = createProject();
  const poi = addFeature(project, 'cafe', points([10, 10]), {
    name: '咖啡馆', tags: { name: '咖啡馆', note: 'first' },
  });

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.nodes[poi.nodes[0]].tags.name, '咖啡馆');
  assert.equal(data.entities.osm.nodes[poi.nodes[0]].tags.note, 'first');
  assert.equal(data.domain.osmMeta[`osm:node:${poi.nodes[0]}`].point, true);
  assert.ok(data.render.entities[`osm:node:${poi.nodes[0]}`]);

  const restored = validateProject(data);
  const restoredPoi = restored.features.find((feature) => feature.id === poi.id);
  assert.equal(restoredPoi.name, '咖啡馆');
  assert.equal(rawOsmTags(restoredPoi.tags).note, 'first');
  assert.equal(restoredPoi.category, 'cafe');
});

test('two point features on one node are rejected instead of silently merged', () => {
  const project = createProject();
  const first = addFeature(project, 'cafe', points([10, 10]), { tags: { name: 'A' } });
  const second = addFeature(project, 'cafe', points([20, 20]), { tags: { name: 'B' } });
  second.nodes = [...first.nodes];

  assert.throws(() => serializeProject(project), /同一节点上存在多个点要素/);
});

test('multiple ways may share a node', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {});
  const branch = addFeature(project, 'street', points([100, 0], [100, 100]), {});
  branch.nodes[0] = road.nodes[1];
  assert.equal(branch.nodes[0], road.nodes[1]);

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[road.id].nodes[1], road.nodes[1]);
  assert.equal(data.entities.osm.ways[branch.id].nodes[0], road.nodes[1]);

  const restored = validateProject(data);
  assert.equal(restored.features.length, 2);
});

test('draft v6 files with a point table still load', () => {
  const { project, poi } = fixtureProject();
  const legacy = structuredClone(toLayeredProject(project));
  const nodeRef = `osm:node:${poi.nodes[0]}`;
  const featureId = legacy.domain.osmMeta[nodeRef].featureId;
  legacy.entities.ofmp.points = {
    [featureId]: { id: featureId, kind: 'point', anchor: nodeRef, exportPolicy: 'convertWithTags' },
  };
  legacy.domain.ofmpMeta[`ofmp:point:${featureId}`] = {
    category: 'cafe',
    tags: { amenity: 'cafe' },
  };
  delete legacy.domain.osmMeta[nodeRef];

  const restored = fromLayeredProject(legacy);
  assert.ok(restored.features.some((feature) => feature.id === featureId));
});

test('legacy polygon holes save as a canonical multipolygon with relation domain/render state', () => {
  const project = createProject();
  const building = addFeature(project, 'building', points([0, 0], [20, 0], [20, 20], [0, 20]), {
    properties: { 'custom:flag': 'courtyard' },
    style: { color: '#123456' },
  });
  const hole = points([5, 5], [10, 5], [10, 10], [5, 10]).map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  });
  building.holes = [hole];

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[building.id].holes, undefined);
  const relation = Object.values(data.entities.osm.relations)
    .find((item) => item.tags?.type === 'multipolygon');
  assert.ok(relation);
  assert.deepEqual(relation.members.map((member) => member.role).sort(), ['inner', 'outer']);
  const inner = relation.members.find((member) => member.role === 'inner').ref;
  assert.deepEqual(data.entities.osm.ways[inner].nodes, hole);
  assert.equal(data.domain.osmMeta[`osm:way:${building.id}`].category, 'relation_part');
  assert.equal(data.domain.osmMeta[`osm:relation:${relation.id}`].category, 'building');
  assert.equal(data.domain.osmMeta[`osm:relation:${relation.id}`].properties['custom:flag'], 'courtyard');
  assert.equal(data.render.entities[`osm:relation:${relation.id}`].style.color, '#123456');
  assert.deepEqual(building.holes, [hole], 'serialization normalizes a clone, not the live input');

  const restored = validateProject(data);
  assert.equal(restored.features.some((feature) => feature.holes?.length), false);
  assert.equal(
    restored.relations.filter((item) => osmTagObject(item.tags).type === 'multipolygon').length,
    1,
  );
});

test('text exportPolicy is written from the feature instead of being forced', () => {
  const project = createProject();
  const text = addFeature(project, 'label_city', points([5, 5]), { name: '青屿市' });
  text.extensions = { ...(text.extensions || {}), exportPolicy: 'skip' };

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.ofmp.texts[text.id].exportPolicy, 'skip');

  const restored = fromLayeredProject(data);
  assert.equal(restored.features.find((feature) => feature.id === text.id).extensions.exportPolicy, 'skip');
});

test('assembly parameters and generator live in the entity layer exactly once', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  road.extensions.smartFill = { kind: 'test' };

  const data = JSON.parse(serializeProject(project));
  const assembly = data.entities.ofmp.assemblies[road.id];
  const meta = data.domain.ofmpMeta[`ofmp:assembly:${road.id}`];
  assert.deepEqual(assembly.parameters, road.extensions.smartRoad);
  assert.deepEqual(assembly.generator, { kind: 'test' });
  assert.equal(meta.smartRoad, undefined);
  assert.equal(meta.extensions?.smartFill, undefined);

  const restored = fromLayeredProject(data);
  const restoredRoad = restored.features.find((feature) => feature.id === road.id);
  assert.deepEqual(restoredRoad.extensions.smartRoad, road.extensions.smartRoad);
  assert.deepEqual(restoredRoad.extensions.smartFill, { kind: 'test' });
});

test('a newer schema or data model version is rejected instead of downgraded', () => {
  const { project } = fixtureProject();
  const nextSchema = JSON.parse(serializeProject(project));
  nextSchema.schemaVersion = 7;
  assert.equal(isLayeredProject(nextSchema), false);
  assert.throws(() => validateProject(nextSchema), /不支持此项目版本/);

  const nextModel = JSON.parse(serializeProject(project));
  nextModel.dataModelVersion = 3;
  assert.throws(() => validateProject(nextModel), /不支持此项目数据模型版本/);
});

test('relations without legacy a/b do not gain undefined keys', () => {
  const project = createProject();
  project.relations.push({
    id: 'route-1',
    type: 'route',
    tags: runtimeOsmTags({ type: 'route' }),
  });

  const restored = fromLayeredProject(JSON.parse(serializeProject(project)));
  const relation = restored.relations.find((item) => item.id === 'route-1');
  assert.equal('a' in relation, false);
  assert.equal('b' in relation, false);
});

test('guides without ids get a stable id that survives reordering', () => {
  const project = createProject();
  project.extensions.engineeringGuides = {
    road: [{ type: 'line', a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }, { type: 'arc' }],
  };
  validateProject(project);
  const lineId = project.extensions.engineeringGuides.road[0].id;
  assert.ok(lineId);

  project.extensions.engineeringGuides.road.reverse();
  validateProject(project);
  assert.equal(project.extensions.engineeringGuides.road[1].id, lineId);
});

test('remembered authoring defaults live in the domain layer', () => {
  const { project } = fixtureProject();
  project.defaults = { cafe: { properties: { ref: 'remembered' }, level: 0 } };

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.defaults, undefined);
  assert.deepEqual(data.domain.defaults, project.defaults);
  assert.deepEqual(fromLayeredProject(data).defaults, project.defaults);

  const legacy = structuredClone(data);
  legacy.defaults = legacy.domain.defaults;
  delete legacy.domain.defaults;
  assert.deepEqual(fromLayeredProject(legacy).defaults, project.defaults);
});

test('OSM properties go to tags while editor-only properties stay in the domain', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential' },
  });
  setProperty(road, 'oneway', 'yes');
  write(road, { kind: 'properties', key: 'custom:flag' }, '1');

  const data = JSON.parse(serializeProject(project));
  const way = data.entities.osm.ways[road.id];
  const meta = data.domain.osmMeta[`osm:way:${road.id}`];
  assert.equal(way.tags.oneway, 'yes');
  assert.equal(way.tags['custom:flag'], undefined);
  assert.equal(way.tags.surface, undefined, 'field defaults must not pollute OSM tags');
  assert.equal(way.tags.lit, undefined);
  assert.equal(meta.domainProperties['custom:flag'], '1');
  assert.equal(meta.properties, undefined);

  const restored = validateProject(data).features.find((feature) => feature.id === road.id);
  assert.equal(propertyView(restored).oneway, 'yes');
  assert.equal(propertyView(restored)['custom:flag'], '1');
});

test('a property left by another layer never returns as an OSM tag', () => {
  const project = createProject();
  const terminal = addFeature(project, 'airport_terminal', points([0, 0], [10, 0], [10, 10], [0, 10]));
  transferObjects(project, [terminal], 'building');

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[terminal.id].tags.aeroway, undefined);
  // The previous layer's identity key is cleaned up instead of lingering as
  // domain residue, so it can never be projected back into OSM tags.
  assert.equal(
    data.domain.osmMeta[`osm:way:${terminal.id}`].domainProperties?.aeroway,
    undefined,
  );

  const reopened = validateProject(data);
  assert.equal(reopened.features.find((feature) => feature.id === terminal.id).category, 'building');
});

test('legacy flat files with stale layer properties keep the saved layer', () => {
  const legacy = {
    format: 'ofmp',
    schemaVersion: 5,
    id: 'legacy',
    name: '旧档',
    coordinateSystem: { type: 'local', unit: 'm' },
    extent: { width: 1000, height: 1000 },
    nodes: {
      n1: { x: 0, y: 0 },
      n2: { x: 10, y: 0 },
      n3: { x: 10, y: 10 },
      n4: { x: 0, y: 10 },
    },
    features: [
      {
        id: 'f1',
        category: 'building',
        geometry: 'polygon',
        nodes: ['n1', 'n2', 'n3', 'n4'],
        name: '',
        level: 0,
        structure: 'ground',
        tags: { building: 'yes' },
        properties: { aeroway: 'terminal', building: 'yes' },
        style: {},
      },
    ],
    references: [],
    relations: [],
    styles: {},
    defaults: {},
    extensions: {},
  };

  const opened = validateProject(legacy);
  const feature = opened.features.find((item) => item.id === 'f1');
  assert.equal(feature.category, 'building');
  assert.equal(rawOsmTags(feature.tags).aeroway, undefined);

  const saved = JSON.parse(serializeProject(opened));
  assert.equal(saved.entities.osm.ways.f1.tags.aeroway, undefined);
  assert.equal(saved.domain.osmMeta['osm:way:f1'].domainProperties.aeroway, 'terminal');
  assert.equal(
    validateProject(saved).features.find((item) => item.id === 'f1').category,
    'building',
  );
});

test('a layered file keeps its saved layer even when old tags disagree', () => {
  const project = createProject();
  const building = addFeature(project, 'building', points([0, 0], [10, 0], [10, 10], [0, 10]));
  const data = JSON.parse(serializeProject(project));
  // Simulate a save written before the fix: the way carries a stale aeroway tag.
  data.entities.osm.ways[building.id].tags.aeroway = 'terminal';

  const reopened = validateProject(data);
  assert.equal(reopened.features.find((feature) => feature.id === building.id).category, 'building');
});

test('setting a field back to its default removes the stale OSM tag', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential', oneway: 'yes' },
  });
  setProperty(road, 'oneway', 'no');

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[road.id].tags.oneway, undefined);
});

test('opening does not rewrite an imported tag that equals the field default', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential', surface: 'asphalt' },
  });

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[road.id].tags.surface, 'asphalt');
});

test('level and structure persist as OSM layer and bridge/tunnel tags', () => {  const project = createProject();
  const bridge = addFeature(project, 'street', points([0, 0], [100, 0]));
  bridge.level = 1;
  bridge.structure = 'bridge';
  const tunnel = addFeature(project, 'street', points([0, 20], [100, 20]));
  tunnel.level = -1;
  tunnel.structure = 'tunnel';
  const ground = addFeature(project, 'street', points([0, 40], [100, 40]));

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.osm.ways[bridge.id].tags.layer, '1');
  assert.equal(data.entities.osm.ways[bridge.id].tags.bridge, 'yes');
  assert.equal(data.entities.osm.ways[tunnel.id].tags.layer, '-1');
  assert.equal(data.entities.osm.ways[tunnel.id].tags.tunnel, 'yes');
  assert.equal(data.entities.osm.ways[ground.id].tags.layer, undefined);
  assert.equal(data.entities.osm.ways[ground.id].tags.bridge, undefined);
  assert.equal(data.domain.osmMeta[`osm:way:${bridge.id}`].level, undefined);
  assert.equal(data.domain.osmMeta[`osm:way:${bridge.id}`].structure, undefined);

  const restored = fromLayeredProject(data);
  const restoredBridge = restored.features.find((feature) => feature.id === bridge.id);
  assert.equal(restoredBridge.level, 1);
  assert.equal(restoredBridge.structure, 'bridge');
  const restoredTunnel = restored.features.find((feature) => feature.id === tunnel.id);
  assert.equal(restoredTunnel.level, -1);
  assert.equal(restoredTunnel.structure, 'tunnel');
  assert.equal(restored.features.find((feature) => feature.id === ground.id).structure, 'ground');
});

test('v1 layered files still expose properties and level/structure from the domain', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [100, 0]));
  const legacy = structuredClone(toLayeredProject(project));
  legacy.dataModelVersion = 1;
  const meta = legacy.domain.osmMeta[`osm:way:${road.id}`];
  meta.properties = { oneway: 'yes', 'custom:flag': '1' };
  meta.level = 2;
  meta.structure = 'bridge';
  delete meta.domainProperties;

  const restored = fromLayeredProject(legacy).features.find((feature) => feature.id === road.id);
  assert.equal(propertyView(restored).oneway, 'yes');
  assert.equal(propertyView(restored)['custom:flag'], '1');
  assert.equal(restored.level, 2);
  assert.equal(restored.structure, 'bridge');
});

test('pointFeatureAtNode finds the single point feature occupying a node', () => {
  const project = createProject();
  const poi = addFeature(project, 'cafe', points([10, 10]));
  assert.equal(pointFeatureAtNode(project, poi.nodes[0])?.id, poi.id);
  assert.equal(pointFeatureAtNode(project, 'missing'), null);

  const label = addFeature(project, 'label_city', points([20, 20]), { name: '名称' });
  assert.equal(pointFeatureAtNode(project, label.nodes[0]), null, 'text anchors are not point features');
});

test('bridge and tunnel spans persist on a line Assembly and round-trip', () => {
  const project = createProject();
  const line = addFeature(project, 'street', points([0, 0], [50, 0], [100, 0]));
  line.spans = [{ id: 'span-1', kind: 'bridge', level: 2, from: line.nodes[0], to: line.nodes.at(-1) }];

  const data = JSON.parse(serializeProject(project));
  assert.ok(data.entities.osm.ways[line.id], 'the core way stays an OSM entity');
  const assembly = data.entities.ofmp.assemblies[line.id];
  assert.equal(assembly.kind, 'line');
  assert.deepEqual(assembly.parameters.spans, line.spans);
  assert.deepEqual(data.domain.osmMeta[`osm:way:${line.id}`].spans, []);

  const restoredProject = validateProject(data);
  const restored = restoredProject.features.find((feature) => feature.id === line.id);
  assert.deepEqual(restored.spans, line.spans);
  restored.spans.push({ id: 'span-2', kind: 'tunnel', level: -1, from: line.nodes[0], to: line.nodes[1] });
  const resaved = JSON.parse(serializeProject(restoredProject));
  assert.deepEqual(resaved.entities.ofmp.assemblies[line.id].parameters.spans, restored.spans);
  assert.deepEqual(validateProject(resaved).features.find((feature) => feature.id === line.id).spans, restored.spans);
});

test('platform, turnout, building-group and scatter features expose assemblies', () => {
  const project = createProject();
  const platform = addFeature(project, 'street', points([0, 0], [20, 0]), {
    extensions: { railwayPlatform: { version: 2, tracks: [], center: [] } },
  });
  const turnout = addFeature(project, 'street', points([0, 10], [20, 10]), {
    extensions: { railwayTurnout: { radius: 200, contacts: [] } },
  });
  const building = addFeature(project, 'building', points([0, 20], [10, 20], [10, 30], [0, 30]), {
    extensions: { buildingGenerator: { sourceStyle: 'china', seed: 7 } },
  });
  const scatter = addFeature(project, 'street', points([30, 0], [40, 0]), {
    extensions: { scatter: { seed: 11, profileVersion: 3 } },
  });

  const assemblies = nativeEntities(project).assemblies;
  assert.equal(assemblies[platform.id].kind, 'platform');
  assert.equal(assemblies[turnout.id].kind, 'turnout');
  assert.equal(assemblies[building.id].kind, 'buildingGroup');
  assert.equal(assemblies[scatter.id].kind, 'scatter');

  const data = JSON.parse(serializeProject(project));
  assert.equal(data.entities.ofmp.assemblies[platform.id].kind, 'platform');
  assert.equal(data.entities.osm.ways[platform.id].id, platform.id);
  const restored = fromLayeredProject(data);
  assert.equal(restored.features.filter((feature) => feature.id === platform.id).length, 1);
});

test('a selected way can become a road Assembly and detach back to an ordinary way', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]));
  createRoadAssembly(project, road.id);
  assert.equal(road.extensions.smartRoad.enabled, true);
  assert.equal(nativeEntities(project).assemblies[road.id].kind, 'roadAssembly');

  assert.equal(detachRoadAssembly(project, road.id), true);
  assert.equal(road.extensions.smartRoad, undefined);
  assert.equal(nativeEntities(project).assemblies[road.id], undefined);

  const unsupported = addFeature(project, 'boundary_local', points([0, 20], [10, 20]));
  assert.throws(() => createRoadAssembly(project, unsupported.id), /不支持智能道路/);
});
