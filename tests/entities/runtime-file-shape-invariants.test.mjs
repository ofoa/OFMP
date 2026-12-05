import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature, validateProject } = await import(
  '../../src/editor/model/model.js'
);
const { resolveField, freeTag, propertyView } = await import(
  '../../src/editor/model/properties.js'
);
const { serializeProject, toLayeredProject, stripLegacySnapshotTags } = await import(
  '../../src/editor/model/layered-schema.js'
);
const { read, readView, write, domainBag, domainValueObject, osmTagObject } = await import(
  '../../src/editor/entities/tag-keys.js'
);
const { HistoryCodec } = await import('../../src/editor/state/history-codec.js');
const { createPlanet } = await import('../../src/planet/project.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

// A small but deliberately broad project: tag fields, domain fields, an
// explicit clear, a free tag that happens to start with `osm:`, extras,
// style/range/label/display, point tags and a native text entity.
function representative() {
  const p = createProject();
  const road = addFeature(p, 'street', points([0, 0], [100, 0]), {
    tags: { highway: 'residential', name: '主路', 'custom:tag': 'keep' },
    style: { color: '#123456', widthM: 8 },
    styleRanges: [{ minZoom: 12, style: { widthM: 5 } }],
    label: { sizePx: 12 },
    display: { minZoom: 6 },
    openPath: 'assets/road.svg',
  });
  write(road, resolveField('street', 'lanes'), 4);
  write(road, resolveField('street', 'oneway'), '');
  write(road, freeTag('osm:legal'), 'literal');

  const river = addFeature(p, 'river', points([0, 40], [100, 40]), {
    tags: { waterway: 'river' },
  });
  write(river, resolveField('river', 'flow'), 'backward');

  const cafe = addFeature(p, 'cafe', points([50, 50]), {
    tags: { amenity: 'cafe', operator: '某人' },
  });
  // `oid`/`osm` are import metadata on the OSM node, not user-authored extras.
  const cafeEntity = p.entities.osm.nodes[cafe.nodes[0]];
  cafeEntity.oid = 321;
  cafeEntity.osm = { type: 'node', id: 321, version: 2 };
  const city = addFeature(p, 'label_city', points([20, 20]), { name: '青屿市' });
  return { p, road, river, cafe, city };
}

const featureById = (project, id) => project.features.find((feature) => feature.id === id);

test('save/load stabilizes after one normalization and keeps author data', () => {
  const { p, road } = representative();
  const views = new Map(p.features.map((feature) => [feature.id, propertyView(feature)]));

  const saved = JSON.parse(serializeProject(p));
  // Loading may normalize the in-memory representation (point tags move to
  // domain meta; empty render defaults are filled). Persisted author data must
  // survive, and a second save must be stable.
  const once = JSON.parse(serializeProject(validateProject(structuredClone(saved))));
  const twice = JSON.parse(
    serializeProject(validateProject(structuredClone(once))),
  );

  assert.deepEqual(twice, once, 'repeated save/load must be stable');
  assert.equal(once.entities.osm.ways[road.id].tags['custom:tag'], 'keep');
  assert.equal(once.entities.osm.ways[road.id].tags['osm:legal'], 'literal');

  const loaded = validateProject(structuredClone(once));
  for (const feature of loaded.features)
    assert.deepEqual(propertyView(feature), views.get(feature.id), feature.id);

  const reloadedRoad = featureById(loaded, road.id);
  assert.equal(reloadedRoad.openPath, 'assets/road.svg');
  assert.deepEqual(reloadedRoad.style, featureById(p, road.id).style);
  assert.deepEqual(reloadedRoad.styleRanges, featureById(p, road.id).styleRanges);
  assert.deepEqual(reloadedRoad.label, featureById(p, road.id).label);
  assert.deepEqual(reloadedRoad.display, featureById(p, road.id).display);
});

test('author values survive save and reload without hidden rewrites', () => {
  const { p, road, river, cafe, city } = representative();
  const saved = JSON.parse(serializeProject(p));
  const loaded = validateProject(structuredClone(saved));

  const reloadedRoad = featureById(loaded, road.id);
  assert.equal(osmTagObject(reloadedRoad.tags)['osm:legal'], 'literal');
  assert.equal(osmTagObject(reloadedRoad.tags)['custom:tag'], 'keep');
  assert.equal(String(read(reloadedRoad, resolveField('street', 'lanes'))), '4');
  assert.equal(readView(reloadedRoad, resolveField('street', 'oneway')), '');
  assert.equal(domainValueObject(domainBag(reloadedRoad)).oneway, '');

  const reloadedRiver = featureById(loaded, river.id);
  assert.equal(read(reloadedRiver, resolveField('river', 'flow')), 'backward');
  assert.equal('flow' in osmTagObject(reloadedRiver.tags), false);

  const reloadedCafe = featureById(loaded, cafe.id);
  assert.equal(osmTagObject(reloadedCafe.tags).operator, '某人');
  assert.equal(reloadedCafe.oid, 321);
  assert.equal(reloadedCafe.osm?.id, 321);

  assert.equal(featureById(loaded, city.id).name, '青屿市');

  const rawKeys = [
    ...Object.values(saved.entities.osm.ways || {}).flatMap((way) => Object.keys(way.tags || {})),
    ...Object.values(saved.domain.osmMeta || {}).flatMap((meta) =>
      Object.keys(meta.domainProperties || {}),
    ),
  ];
  assert.deepEqual(rawKeys.filter((key) => key.startsWith('ofmp:')), []);
  assert.equal(saved.entities.osm.ways[road.id].tags.highway, 'residential');
  assert.equal(saved.entities.osm.ways[road.id].tags['osm:legal'], 'literal');
});

test('new history states keep authored osm: keys untouched across repeated restore', () => {
  const { p, road } = representative();
  const codec = new HistoryCodec();
  const restored = codec.restore(codec.capture(p));
  const tagOf = (project) =>
    osmTagObject(featureById(project, road.id).tags)['osm:legal'];

  assert.equal(tagOf(restored), 'literal');
  assert.equal(tagOf(codec.restore(codec.capture(restored))), 'literal');
});

test('file-shaped named snapshots leave authored osm: keys untouched', () => {
  const { p, road } = representative();
  const snapshot = JSON.parse(serializeProject(p));
  const frozen = structuredClone(snapshot);
  stripLegacySnapshotTags(snapshot);

  assert.deepEqual(snapshot, frozen);
  const restored = validateProject(snapshot);
  assert.equal(
    osmTagObject(featureById(restored, road.id).tags)['osm:legal'],
    'literal',
  );
});

test('planet atlas keeps authored osm: tags through history capture and restore', () => {
  const planet = createPlanet();
  planet.extensions.planetAtlas = {
    nodes: {},
    references: {},
    features: {
      w1: {
        id: 'w1',
        category: 'street',
        geometry: 'line',
        nodes: [],
        tags: { highway: 'residential', 'osm:legal': '1' },
        properties: {},
      },
    },
  };

  const codec = new HistoryCodec();
  const restored = codec.restore(codec.capture(planet));
  const tags = restored.extensions.planetAtlas.features.w1.tags;
  assert.equal(tags['osm:legal'], '1');
  assert.equal(tags.highway, 'residential');
});

test('projection and save do not mutate live handles or their author views', () => {
  const { p, road } = representative();
  const before = JSON.stringify(p);
  const views = p.features.map((feature) => propertyView(feature));

  toLayeredProject(p);
  serializeProject(p);

  assert.equal(JSON.stringify(p), before, 'serialization mutated the live project');
  assert.deepEqual(
    p.features.map((feature) => propertyView(feature)),
    views,
    'serialization mutated a computed author view',
  );
  assert.equal(osmTagObject(featureById(p, road.id).tags)['osm:legal'], 'literal');
});
