import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ||= webcrypto;

const { importOsmXml, isOsmXml } = await import('../../src/osm/import.js');
const { exportOsmXml } = await import('../../src/osm/format/xml-writer.js');
const { parseOsmXml } = await import('../../src/osm/format/xml-reader.js');
const { removeFeature, createProject, addFeature } = await import('../../src/editor/model/model.js');
const { copyObjects, pasteObjects } = await import('../../src/editor/geometry/object-edit.js');
const { adminBoundaries } = await import('../../src/editor/model/administrative-boundaries.js');
const { osmTagObject, runtimeOsmTags } = await import('../../src/editor/entities/tag-keys.js');

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="test">
  <bounds minlat="30" minlon="110" maxlat="30.01" maxlon="110.02"/>
  <node id="1" lat="30" lon="110" version="3" changeset="9" timestamp="2024-01-01T00:00:00Z" uid="7" user="mapper"/>
  <node id="2" lat="30" lon="110.01"/>
  <node id="3" lat="30.005" lon="110.01"/>
  <node id="4" lat="30.005" lon="110"/>
  <node id="5" lat="30.001" lon="110.001">
    <tag k="place" v="town"/>
    <tag k="name" v="甲区"/>
    <tag k="craft" v="brewery"/>
  </node>
  <way id="10" version="2">
    <nd ref="1"/><nd ref="2"/>
    <tag k="highway" v="residential"/>
    <tag k="name" v="梧桐路"/>
  </way>
  <way id="11">
    <nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="2"/>
    <tag k="building" v="yes"/>
  </way>
  <relation id="20">
    <member type="way" ref="11" role="outer"/>
    <tag k="type" v="multipolygon"/>
    <tag k="building" v="yes"/>
  </relation>
  <relation id="30">
    <member type="node" ref="5" role="label"/>
    <member type="way" ref="11" role="outer"/>
    <tag k="type" v="boundary"/>
    <tag k="boundary" v="administrative"/>
    <tag k="admin_level" v="8"/>
    <tag k="name" v="甲区"/>
  </relation>
</osm>`;

const BOUNDS = {
  topLeft: { lon: 110, lat: 30.01 },
  bottomRight: { lon: 110.02, lat: 30 },
};

const byOid = (project, oid) => project.features.find((feature) => feature.oid === oid);

test('OSM XML imports nodes, ways, relations and keeps the OSM id as oid', () => {
  assert.equal(isOsmXml(SAMPLE), true);
  assert.equal(isOsmXml('{"format":"ofmp"}'), false);
  const { project, warnings } = importOsmXml(SAMPLE, { name: '样例' });
  assert.equal(warnings.length, 0);
  assert.equal(project.name, '样例');
  assert.equal(project.coordinateSystem.type, 'local');

  const road = byOid(project, 10);
  assert.ok(road);
  assert.equal(road.name, '梧桐路');
  assert.equal(osmTagObject(road.tags).highway, 'residential');
  assert.equal(road.geometry, 'line');
  assert.equal(road.nodes.length, 2);

  const building = byOid(project, 11);
  assert.equal(building.geometry, 'line');
  assert.equal(building.extensions.ring, true);

  const place = byOid(project, 5);
  assert.equal(place.geometry, 'point');
  assert.equal(osmTagObject(place.tags).place, 'town');
  assert.equal(osmTagObject(place.tags).craft, 'brewery');

  const multipolygon = project.relations.find((relation) => relation.oid === 20);
  assert.equal(multipolygon.members.length, 1);
  assert.equal(multipolygon.members[0].ref, building.id);
  assert.equal(multipolygon.members[0].role, 'outer');

  const boundary = project.relations.find((relation) => relation.oid === 30);
  assert.equal(boundary.members.length, 2);
  assert.equal(boundary.extensions.administrative.placeId, place.id);
  assert.equal(place.oid, 5);
});

test('export reuses imported oids, keeps edits and writes the requested canvas bounds', () => {
  const { project } = importOsmXml(SAMPLE);
  const road = byOid(project, 10);
  road.tags = runtimeOsmTags({ ...osmTagObject(road.tags), name: '新梧桐路' });
  const node = project.nodes[road.nodes[0]];
  node.x += 12.5;

  const result = exportOsmXml(project, BOUNDS);
  assert.equal(result.warnings.length, 0);
  assert.match(result.xml, /<node id="1" /);
  assert.match(result.xml, /<way id="10" /);
  assert.match(result.xml, /<relation id="20" /);
  assert.match(result.xml, /<relation id="30" /);
  assert.match(result.xml, /<tag k="name" v="新梧桐路"\/>/);
  assert.match(result.xml, /<bounds minlat="30" minlon="110" maxlat="30.01" maxlon="110.02"\/>/);

  const again = importOsmXml(result.xml).project;
  const roadAgain = byOid(again, 10);
  assert.equal(osmTagObject(roadAgain.tags).name, '新梧桐路');
  assert.equal(roadAgain.oid, 10);
  assert.equal(osmTagObject(byOid(again, 5).tags).craft, 'brewery');
  assert.equal(again.relations.find((relation) => relation.oid === 20).members.length, 1);
  // 坐标经过“画布→经纬度→画布”往返后保持一致。
  const nodeAgain = again.nodes[roadAgain.nodes[0]];
  assert.ok(Math.abs(nodeAgain.x - node.x) < 0.01);
});

test('deleting an imported place removes its administrative relation from the export', () => {
  const { project } = importOsmXml(SAMPLE);
  const place = byOid(project, 5);
  removeFeature(project, place.id);
  const result = exportOsmXml(project, BOUNDS);
  assert.doesNotMatch(result.xml, /<node id="5" /);
  assert.doesNotMatch(result.xml, /<relation id="30" /);
  assert.match(result.xml, /<relation id="20" /);
});

test('pasted copies never reuse the imported oid', () => {
  const { project } = importOsmXml(SAMPLE);
  const road = byOid(project, 10);
  const copied = pasteObjects(project, copyObjects(project, [road.id]), { x: 50, y: 50 });
  const pasted = copied[0];
  assert.equal(pasted.oid, null);
  const result = exportOsmXml(project, BOUNDS);
  const ids = [...result.xml.matchAll(/<way id="(-?\d+)"/g)].map((match) => Number(match[1]));
  assert.equal(ids.filter((id) => id === 10).length, 1);
  assert.equal(ids.some((id) => id < 0), true);
});

test('nodes without tags still keep their oid and negative ids round-trip', () => {
  const xml = `<osm version="0.6">
    <node id="-1" lat="10" lon="20"/>
    <node id="-2" lat="10.001" lon="20.001"/>
    <way id="-3"><nd ref="-1"/><nd ref="-2"/><tag k="highway" v="path"/></way>
  </osm>`;
  const { dataset } = parseOsmXml(xml);
  assert.equal(dataset.nodes.size, 2);
  const { project } = importOsmXml(xml);
  const road = project.features.find((feature) => feature.oid === -3);
  assert.ok(road);
  const result = exportOsmXml(project, {
    topLeft: { lon: 20, lat: 10.001 },
    bottomRight: { lon: 20.001, lat: 10 },
  });
  assert.match(result.xml, /<node id="-1" /);
  assert.match(result.xml, /<node id="-2" /);
  assert.match(result.xml, /<way id="-3" /);
});

test('coincident untagged nodes merge and redirect way and relation references', () => {
  const xml = `<osm version="0.6">
    <bounds minlat="30" minlon="110" maxlat="30.01" maxlon="110.02"/>
    <node id="1" lat="30" lon="110"/>
    <node id="2" lat="30" lon="110"/>
    <node id="3" lat="30" lon="110.01"/>
    <node id="4" lat="30.01" lon="110"><tag k="name" v="tagged a"/></node>
    <node id="5" lat="30.01" lon="110"><tag k="name" v="tagged b"/></node>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><tag k="highway" v="residential"/></way>
    <relation id="20">
      <member type="node" ref="2" role="label"/>
      <tag k="type" v="boundary"/>
      <tag k="boundary" v="administrative"/>
    </relation>
  </osm>`;
  const { project } = importOsmXml(xml);
  const result = exportOsmXml(project, BOUNDS);

  assert.match(result.xml, /<node id="1" /);
  assert.doesNotMatch(result.xml, /<node id="2" /);
  assert.match(result.xml, /<node id="4" /);
  assert.match(result.xml, /<node id="5" /, 'tagged nodes are never merged');
  assert.deepEqual(result.warnings, [{ code: 'duplicate-node-coordinates', count: 1 }]);

  const { dataset } = parseOsmXml(result.xml);
  assert.deepEqual([...dataset.ways.get(10).nodes].map(String), ['1', '3']);
  const member = [...dataset.relations.values()][0].members[0];
  assert.equal(member.ref, 1, 'relation node member is redirected to the survivor');
});

test('an imported untagged unreferenced node keeps its oid on export', () => {
  const xml = `<osm version="0.6">
    <node id="7" lat="30" lon="110"/>
    <node id="8" lat="30.001" lon="110.001"/>
    <node id="9" lat="30.001" lon="110.002"/>
    <way id="10"><nd ref="8"/><nd ref="9"/><tag k="highway" v="path"/></way>
  </osm>`;
  const { project } = importOsmXml(xml);
  const result = exportOsmXml(project, BOUNDS);
  assert.match(result.xml, /<node id="7" lat="30" lon="110"/);
  assert.equal(result.warnings.some((item) => item.code === 'unused-node'), false);
});

test('an administrative boundary that only has admin_centre still associates its place', () => {
  const xml = `<osm version="0.6">
    <node id="1" lat="30" lon="110"><tag k="place" v="city"/><tag k="name" v="上秦区"/></node>
    <node id="2" lat="30" lon="110"/>
    <node id="3" lat="30.1" lon="110"/>
    <node id="4" lat="30.1" lon="110.1"/>
    <node id="5" lat="30" lon="110.1"/>
    <way id="10">
      <nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="5"/><nd ref="2"/>
      <tag k="boundary" v="administrative"/>
    </way>
    <relation id="20">
      <member type="node" ref="1" role="admin_centre"/>
      <member type="way" ref="10" role="outer"/>
      <tag k="type" v="boundary"/>
      <tag k="boundary" v="administrative"/>
      <tag k="admin_level" v="6"/>
    </relation>
  </osm>`;
  const { project } = importOsmXml(xml);
  const place = byOid(project, 1);
  const relation = project.relations.find((item) => item.oid === 20);
  assert.equal(relation.extensions.administrative.placeId, place.id);
  assert.equal(adminBoundaries(project, place).length, 1);
});

test('an authored tag that starts with osm: survives XML export and import unchanged', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  addFeature(project, 'street', [{ x: 0, y: 400 }, { x: 1000, y: 400 }], {
    tags: { highway: 'residential', 'osm:legal': '1' },
  });
  const result = exportOsmXml(project, {
    topLeft: { lon: 10, lat: 10 },
    bottomRight: { lon: 10.01, lat: 9.99 },
  });
  assert.match(result.xml, /<tag k="osm:legal" v="1"\/>/);
  assert.doesNotMatch(result.xml, /osm:osm:legal/);

  const again = importOsmXml(result.xml).project;
  const road = again.features.find((feature) => feature.geometry === 'line');
  assert.equal(osmTagObject(road.tags)['osm:legal'], '1');
  assert.equal(osmTagObject(road.tags).highway, 'residential');
});

test('export falls back to the persisted import bbox and rejects projects without one', () => {
  const { project } = importOsmXml(SAMPLE);
  assert.deepEqual(project.extensions.osmSource.bbox, {
    minlon: 110, minlat: 30, maxlon: 110.02, maxlat: 30.01,
  });
  const result = exportOsmXml(project);
  assert.match(result.xml, /<bounds minlat="30" minlon="110" maxlat="30.01" maxlon="110.02"\/>/);
  const again = importOsmXml(result.xml).project;
  const road = byOid(again, 10);
  const sourceRoad = byOid(project, 10);
  assert.ok(Math.abs(again.nodes[road.nodes[0]].x - project.nodes[sourceRoad.nodes[0]].x) < 0.01);

  assert.throws(() => exportOsmXml(createProject()), /左上角/);
  assert.throws(
    () => exportOsmXml(project, { topLeft: { lon: 110, lat: 30 }, bottomRight: { lon: 111, lat: 31 } }),
    /右下角纬度/,
  );
});

test('drawn areas export with an explicit closing node', () => {
  const project = createProject();
  const lake = addFeature(project, 'water', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
  ]);
  assert.notEqual(lake.nodes[0], lake.nodes.at(-1), 'fixture uses implicit closure');

  const result = exportOsmXml(project, {
    topLeft: { lon: 10, lat: 10 },
    bottomRight: { lon: 10.01, lat: 9.99 },
  });
  const refs = [...result.xml.matchAll(/<nd ref="(-?\d+)"\/>/g)].map((match) => match[1]);
  assert.equal(refs.length, lake.nodes.length + 1);
  assert.equal(refs[0], refs.at(-1));

  const again = importOsmXml(result.xml).project;
  const area = again.features.find((feature) => osmTagObject(feature.tags).natural === 'water');
  assert.equal(area.geometry, 'polygon');
});

test('legacy holes normalize to canonical closed ways without export-only derived entities', () => {
  const project = createProject();
  const lake = addFeature(project, 'water', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
  ]);
  const hole = [
    { x: 20, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 40 }, { x: 20, y: 40 },
  ].map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  });
  lake.holes = [hole];

  const result = exportOsmXml(project, {
    topLeft: { lon: 10, lat: 10 },
    bottomRight: { lon: 10.01, lat: 9.99 },
  });
  assert.deepEqual(result.stats, { nodes: 8, ways: 2, relations: 1 });
  const { dataset } = parseOsmXml(result.xml);
  const relation = [...dataset.relations.values()].find((item) => item.tags.type === 'multipolygon');
  const innerId = relation.members.find((member) => member.role === 'inner').ref;
  const refs = dataset.ways.get(innerId).nodes.map(String);
  assert.equal(refs.length, hole.length + 1);
  assert.equal(refs[0], refs.at(-1));
});

test('a polygon with holes exports as a multipolygon relation and reimports its inner ring', () => {
  const project = createProject();
  const building = addFeature(project, 'building', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 },
  ]);
  const hole = [
    { x: 20, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 40 }, { x: 20, y: 40 }, { x: 20, y: 20 },
  ].map((point) => {
    const id = crypto.randomUUID();
    project.nodes[id] = point;
    return id;
  });
  building.holes = [hole];

  const result = exportOsmXml(project, {
    topLeft: { lon: 10, lat: 10 },
    bottomRight: { lon: 10.01, lat: 9.99 },
  });
  // 显式首尾点的外环与内环各合并一对重合节点。
  assert.deepEqual(result.stats, { nodes: 8, ways: 2, relations: 1 });
  assert.match(result.xml, /<tag k="type" v="multipolygon"\/>/);
  assert.match(result.xml, /role="inner"/);

  const again = importOsmXml(result.xml).project;
  const relation = again.relations.find((item) => osmTagObject(item.tags).type === 'multipolygon');
  assert.ok(relation);
  assert.deepEqual(relation.members.map((member) => member.role).sort(), ['inner', 'outer']);
  const second = exportOsmXml(again, {
    topLeft: { lon: 10, lat: 10 },
    bottomRight: { lon: 10.01, lat: 9.99 },
  });
  assert.deepEqual(second.stats, result.stats);
  assert.equal(second.xml, result.xml, 'export/import/export keeps the canonical relation structure stable');
});
