import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOsmXml,
  normalizeBbox,
  extentForBbox,
  buildOsmFeatures,
  createProjectFromOsm,
  mergeOsmIntoProject,
  ogfMapUrl,
  fetchOgfXml,
  describeStats,
} from '../../src/editor/import/osm.js';
import { projectToOsmXml } from '../../src/editor/export/osm.js';
import { createProject } from '../../src/editor/model/model.js';

const box = [141.8, 24.1, 141.9, 24.2];
const mapXml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="OpenGeoFiction">
  <bounds minlat="24.1" minlon="141.8" maxlat="24.2" maxlon="141.9"/>
  <node id="1" lat="24.1000" lon="141.8000"/>
  <node id="2" lat="24.1000" lon="141.8200"/>
  <node id="3" lat="24.1200" lon="141.8200"/>
  <node id="4" lat="24.1200" lon="141.8000"/>
  <node id="5" lat="24.1100" lon="141.8100">
    <tag k="place" v="town"/>
    <tag k="name" v="莘川 &amp; 港"/>
  </node>
  <node id="6" lat="24.1050" lon="141.8050">
    <tag k="highway" v="traffic_signals"/>
  </node>
  <way id="10">
    <nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>
    <tag k="building" v="house"/>
    <tag k="name" v="旧宅"/>
  </way>
  <way id="11">
    <nd ref="1"/><nd ref="2"/>
    <tag k="highway" v="residential"/>
    <tag k="name" v="主街"/>
    <tag k="lanes" v="2"/>
  </way>
  <way id="12">
    <nd ref="3"/><nd ref="4"/>
    <tag k="railway" v="rail"/>
    <tag k="bridge" v="yes"/>
  </way>
</osm>`;

const relationXml = `<osm version="0.6">
  <node id="21" lat="24.10" lon="141.80"/>
  <node id="22" lat="24.10" lon="141.84"/>
  <node id="23" lat="24.14" lon="141.84"/>
  <node id="24" lat="24.14" lon="141.80"/>
  <node id="25" lat="24.11" lon="141.81"/>
  <node id="26" lat="24.11" lon="141.82"/>
  <node id="27" lat="24.12" lon="141.82"/>
  <node id="28" lat="24.12" lon="141.81"/>
  <way id="31"><nd ref="21"/><nd ref="22"/><nd ref="23"/></way>
  <way id="32"><nd ref="23"/><nd ref="24"/><nd ref="21"/></way>
  <way id="33"><nd ref="25"/><nd ref="26"/><nd ref="27"/><nd ref="28"/><nd ref="25"/></way>
  <relation id="40">
    <member type="way" ref="31" role="outer"/>
    <member type="way" ref="32" role="outer"/>
    <member type="way" ref="33" role="inner"/>
    <tag k="type" v="multipolygon"/>
    <tag k="natural" v="water"/>
    <tag k="name" v="湖"/>
  </relation>
  <relation id="41">
    <member type="way" ref="33" role=""/>
    <tag k="type" v="route"/>
    <tag k="route" v="bus"/>
  </relation>
</osm>`;

test('parses the OSM element stream and decodes entities', () => {
  const data = parseOsmXml(mapXml);
  assert.deepEqual(data.bounds, [141.8, 24.1, 141.9, 24.2]);
  assert.equal(data.nodes.size, 6);
  assert.equal(data.ways.size, 3);
  assert.equal(data.nodes.get('5').tags.name, '莘川 & 港');
  assert.equal(data.ways.get('10').refs.length, 5);
  assert.throws(() => parseOsmXml('<html></html>'), /OSM XML/);
});

test('maps tags onto catalog layers and builds a valid project', () => {
  const { project, stats } = createProjectFromOsm(mapXml, { bbox: box });
  const byCategory = new Map(project.features.map((f) => [f.category, f]));
  assert.ok(byCategory.has('house'), 'building=house must land on the house layer');
  assert.equal(byCategory.get('house').geometry, 'polygon');
  assert.equal(byCategory.get('house').name, '旧宅');
  assert.ok(byCategory.has('street'));
  assert.equal(byCategory.get('street').geometry, 'line');
  assert.equal(byCategory.get('street').properties.lanes, '2');
  assert.ok(byCategory.has('rail'), 'railway=rail keeps the rail layer');
  assert.equal(byCategory.get('rail').structure, 'bridge');
  assert.ok(byCategory.has('traffic_signals'));
  assert.equal(byCategory.get('label_town').name, '莘川 & 港');
  assert.equal(stats.features, project.features.length);
  assert.equal(stats.points, 2);
  assert.equal(stats.lines, 2);
  assert.equal(stats.areas, 1);
  assert.deepEqual(project.extensions.source.bbox, box);
  // Shared vertices collapse onto one node: 4 corners + label + signal.
  assert.equal(Object.keys(project.nodes).length, 6);
});

test('the local extent keeps true metres at the box centre', () => {
  const extent = extentForBbox({ minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 });
  assert.ok(Math.abs(extent.width - 111319.49) < 5, 'one degree of longitude at the equator');
  assert.ok(Math.abs(extent.height - 111319.49) < 5);
  const north = extentForBbox({ minLon: 0, minLat: 60, maxLon: 1, maxLat: 61 });
  assert.ok(north.width < extent.width * 0.51, 'longitude shrinks towards the poles');
});

test('multipolygon members are stitched into a face with its hole', () => {
  const { project } = createProjectFromOsm(relationXml, { bbox: [141.7, 24.0, 141.95, 24.25] });
  const face = project.features.find((f) => f.category === 'water');
  assert.equal(face.geometry, 'polygon');
  assert.equal(face.name, '湖');
  assert.equal(face.nodes.length, 4);
  assert.equal(face.holes.length, 1);
  assert.equal(face.holes[0].length, 4);
  assert.equal(project.features.filter((f) => f.geometry === 'polygon').length, 1,
    'member ways must not also become separate faces');
});

test('unknown relation types are counted instead of guessed', () => {
  const { stats } = createProjectFromOsm(relationXml, { bbox: [141.7, 24.0, 141.95, 24.25] });
  assert.deepEqual(stats.skipped, [{ kind: '关系', count: 1 }]);
  assert.match(describeStats(stats), /1 个地物/);
});

test('merging projects the box through the target frame', () => {
  const target = createProject();
  target.extent = { width: 1200, height: 800 };
  target.extensions.source = { bbox: [141.8, 24.1, 142.0, 24.3] };
  const xml = `<osm version="0.6">
    <node id="1" lat="24.2" lon="141.9"/>
    <node id="2" lat="24.2" lon="141.95"/>
    <way id="3"><nd ref="1"/><nd ref="2"/><tag k="highway" v="primary"/></way>
  </osm>`;
  const before = target.features.length;
  const stats = mergeOsmIntoProject(target, xml, [141.85, 24.15, 141.95, 24.25]);
  assert.equal(stats.features, 1);
  assert.equal(target.features.length, before + 1);
  const feature = target.features.at(-1);
  assert.equal(feature.category, 'primary');
  const [start, end] = feature.nodes.map((id) => target.nodes[id]);
  assert.ok(Math.abs(start.x - 600) < 0.001, 'lon 141.9 is the middle of the target box');
  assert.ok(Math.abs(start.y - 400) < 0.001, 'lat 24.2 is the middle of the target box');
  assert.ok(end.x > start.x);
  assert.equal(target.extent.width, 1200, 'merging never resizes the target');
});

test('a project downloaded from OGF exports back with its tags', () => {
  const { project } = createProjectFromOsm(mapXml, { bbox: box });
  const { xml, stats } = projectToOsmXml(project);
  assert.ok(stats.features >= 4);
  assert.match(xml, /<tag k="building" v="house"\/>/);
  assert.match(xml, /<tag k="name" v="主街"\/>/);
  assert.match(xml, /<tag k="lanes" v="2"\/>/);
  const latLon = [...xml.matchAll(/<node id="-?\d+" version="0" lat="([-\d.]+)" lon="([-\d.]+)"/g)]
    .map((match) => [Number(match[1]), Number(match[2])]);
  assert.ok(latLon.some(([lat, lon]) =>
    Math.abs(lat - 24.11) < 1e-6 && Math.abs(lon - 141.81) < 1e-6), 'coordinates survive the round trip');
});

test('bounding boxes are validated before a request is made', () => {
  assert.throws(() => normalizeBbox([1, 2, 1, 3]), /东经度/);
  assert.throws(() => normalizeBbox([1, 2, 3]), /无效/);
  assert.throws(() => normalizeBbox([-180, -89, 180, 89]), /超出可用范围/);
  assert.throws(() => normalizeBbox([0, 0, 1, 1]), /范围过大/);
  assert.deepEqual(normalizeBbox(['141.8', '24.1', '141.9', '24.2']), {
    minLon: 141.8, minLat: 24.1, maxLon: 141.9, maxLat: 24.2,
  });
});

test('the map URL only targets the OGF map endpoint', () => {
  assert.equal(
    ogfMapUrl([141.8, 24.1, 141.9, 24.2]),
    'https://api.opengeofiction.net/api/0.6/map?bbox=141.8000000,24.1000000,141.9000000,24.2000000',
  );
});

test('the renderer fallback reports server errors and accepts XML', async () => {
  const ok = await fetchOgfXml(box, {
    fetcher: async () => ({ ok: true, status: 200, text: async () => mapXml }),
  });
  assert.match(ok, /<osm version="0.6"/);
  await assert.rejects(
    () => fetchOgfXml(box, {
      fetcher: async () => ({ ok: false, status: 400, text: async () => 'The maximum bbox size is 0.25' }),
    }),
    /返回 400：The maximum bbox size is 0\.25/,
  );
  await assert.rejects(
    () => fetchOgfXml(box, { fetcher: async () => ({ ok: true, status: 200, text: async () => '<html/>' }) }),
    /不是 OSM 数据/,
  );
});

test('an empty response yields no features instead of a broken map', () => {
  const frame = { ...normalizeBbox(box), width: 1000, height: 1000 };
  const built = buildOsmFeatures(`<osm version="0.6"><bounds minlat="24.1" minlon="141.8" maxlat="24.2" maxlon="141.9"/></osm>`, frame);
  assert.equal(built.stats.features, 0);
  assert.deepEqual(Object.keys(built.nodes), []);
});

test('normalized boxes are accepted wherever an array is', () => {
  const normalized = normalizeBbox(box);
  assert.deepEqual(normalizeBbox(normalized), normalized);
  assert.equal(ogfMapUrl(normalized), ogfMapUrl(box));
  const { project } = createProjectFromOsm(mapXml, { bbox: normalized });
  assert.deepEqual(project.extensions.source.bbox, box);
});

test('a blocked network reads as an unreachable server, not "Failed to fetch"', async () => {
  await assert.rejects(
    () => fetchOgfXml(box, { fetcher: async () => { throw Error('Failed to fetch'); } }),
    /无法连接 OpenGeoFiction：Failed to fetch/,
  );
});
