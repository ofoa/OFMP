import test from 'node:test';
import assert from 'node:assert/strict';
import { geoBounds, projectToOsmXml } from '../../src/editor/export/osm.js';

const bbox = [141.8, 24.13, 141.96, 24.26];
function fixture(features) {
  return {
    name: '测试地图',
    extent: { width: 1600, height: 1300 },
    nodes: {
      a: { x: 0, y: 0 },
      b: { x: 160, y: 0 },
      c: { x: 160, y: 130 },
      d: { x: 0, y: 130 },
      p: { x: 800, y: 650 },
      e: { x: 320, y: 0 },
      f: { x: 480, y: 0 },
      g: { x: 480, y: 130 },
      h: { x: 320, y: 130 },
    },
    features,
    extensions: { source: { bbox } },
  };
}
const platform = {
  id: 'f1',
  category: 'platform_area',
  geometry: 'polygon',
  nodes: ['a', 'b', 'c', 'd'],
  tags: { railway: 'platform' },
  properties: {},
  name: '站台 & <站场>',
};
const label = {
  id: 'f2',
  category: 'label_town',
  geometry: 'point',
  nodes: ['p'],
  tags: {},
  properties: { place: 'town', population: 2000 },
  name: '莘川镇',
};
const annotation = {
  id: 'f3',
  category: 'custom_text',
  geometry: 'point',
  nodes: ['p'],
  tags: {},
  properties: {},
  name: '© 标注',
};
const landuse = {
  id: 'f4',
  category: 'residential',
  geometry: 'polygon',
  nodes: ['e', 'f', 'g', 'h'],
  tags: {},
  properties: {},
};

test('exports a georeferenced project as OSM XML 0.6', () => {
  const { xml, stats } = projectToOsmXml(fixture([platform, label, annotation, landuse]));
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<osm version="0.6"/);
  assert.match(
    xml,
    /<bounds minlat="24.13" minlon="141.8" maxlat="24.26" maxlon="141.96"\/>/,
  );
  assert.equal(stats.features, 3);
  assert.equal(stats.nodes, 9);
  assert.equal(stats.ways, 2);
  assert.deepEqual(stats.skipped, ['custom_text × 1']);
  assert.match(xml, /<tag k="railway" v="platform"\/>/);
  assert.match(xml, /<tag k="public_transport" v="platform"\/>/);
  assert.match(xml, /<tag k="area" v="yes"\/>/);
  assert.match(xml, /<tag k="name" v="站台 &amp; &lt;站场&gt;"\/>/);
  assert.match(xml, /<tag k="place" v="town"\/>/);
  assert.match(xml, /<tag k="population" v="2000"\/>/);
  assert.match(xml, /<tag k="landuse" v="residential"\/>/);
  assert.doesNotMatch(xml, /© 标注|标注/);
});

test('closes polygon ways and deduplicates shared vertices', () => {
  const { xml } = projectToOsmXml(fixture([platform, landuse]));
  const ways = xml.match(/<way id="-?\d+"[\s\S]*?<\/way>/g);
  assert.equal(ways.length, 2);
  for (const way of ways) {
    const refs = [...way.matchAll(/<nd ref="(-?\d+)"\/>/g)].map((m) => m[1]);
    assert.ok(refs.length >= 4);
    assert.equal(refs[0], refs.at(-1), 'polygon way must repeat its first node');
  }
  const ids = new Set([...xml.matchAll(/<nd ref="(-?\d+)"\/>/g)].map((m) => m[1]));
  assert.equal(ids.size, 8);
  for (const id of ids) assert.match(xml, new RegExp(`<node id="${id}" version="0" lat=`));
});

test('shared cross-feature vertices reuse one node id', () => {
  const sharedA = { ...platform, nodes: ['a', 'b', 'c', 'd'] };
  const sharedB = { ...landuse, nodes: ['d', 'c', 'h', 'g'] };
  const { xml, stats } = projectToOsmXml(fixture([sharedA, sharedB]));
  assert.equal(stats.nodes, 6);
  assert.equal((xml.match(/<node /g) || []).length, 6);
});

test('projects without geographic bounds are rejected', () => {
  const project = fixture([platform]);
  delete project.extensions.source;
  assert.equal(geoBounds(project), null);
  assert.throws(() => projectToOsmXml(project), /地理范围/);
  assert.equal(geoBounds({ extent: { width: 10, height: 10 }, extensions: { source: { bbox: [1, 2, 1, 3] } } }), null);
});

test('label place falls back to the layer name and admin labels carry population only when set', () => {
  const { xml } = projectToOsmXml(fixture([
    { ...label, properties: { place: 'village', population: null }, geometry: 'point' },
  ]));
  assert.match(xml, /<tag k="place" v="village"\/>/);
  assert.doesNotMatch(xml, /population/);
  const fallback = projectToOsmXml(fixture([{ ...label, category: 'label_neighbourhood', properties: {} }]));
  assert.match(fallback.xml, /<tag k="place" v="neighbourhood"\/>/);
});

test('bridge and tunnel structures add the matching OSM tags', () => {
  const line = {
    id: 'l1',
    category: 'primary',
    geometry: 'line',
    nodes: ['a', 'b'],
    structure: 'bridge',
    level: 1,
    tags: { highway: 'primary' },
    properties: { oneway: 'yes', lanes: 4, maxspeed: null },
  };
  const { xml } = projectToOsmXml(fixture([line]));
  assert.match(xml, /<tag k="bridge" v="yes"\/>/);
  assert.match(xml, /<tag k="layer" v="1"\/>/);
  assert.match(xml, /<tag k="oneway" v="yes"\/>/);
  assert.match(xml, /<tag k="lanes" v="4"\/>/);
  assert.doesNotMatch(xml, /maxspeed/);
});
