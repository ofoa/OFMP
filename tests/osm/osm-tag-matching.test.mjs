import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ||= webcrypto;

const { osmCategoryFor } = await import('../../src/editor/model/osm-tags.js');
const { relationAreaCategory } = await import('../../src/editor/model/relation-catalog.js');
const { importOsmXml } = await import('../../src/osm/import.js');

const polygon = (tags) => osmCategoryFor(tags, 'polygon');
const line = (tags) => osmCategoryFor(tags, 'line');

// 以下组合取自 JOSM defaultpresets.xml 的必需键（`<key key=... value=...>`），
// 用于确认 OFMP 的细分图层优先、缺失可选限定键时回落到通用图层。
test('JOSM area presets map to their OFMP layers', () => {
  assert.equal(polygon({ natural: 'wood' }), 'wood');
  assert.equal(polygon({ landuse: 'forest' }), 'forest');
  assert.equal(polygon({ natural: 'water' }), 'water');
  assert.equal(polygon({ natural: 'water', water: 'sea' }), 'sea');
  assert.equal(polygon({ natural: 'water', water: 'reservoir' }), 'reservoir');
  assert.equal(polygon({ highway: 'pedestrian', area: 'yes' }), 'plaza');
  // JOSM 的 Terminal 预设只要求 aeroway=terminal，不要求 building。
  assert.equal(polygon({ aeroway: 'terminal' }), 'airport_terminal');
  assert.equal(polygon({ aeroway: 'terminal', building: 'hall' }), 'airport_terminal');
});

test('building presets prefer the specific type and fall back to the generic layer', () => {
  assert.equal(polygon({ building: 'house' }), 'house');
  assert.equal(polygon({ building: 'train_station' }), 'building_train_station');
  // JOSM 的通用 Building 预设允许任意 building 值；未知值不应变成 custom_polygon。
  assert.equal(polygon({ building: 'kindergarten' }), 'building');
  assert.equal(polygon({ building: 'yes' }), 'building');
  assert.equal(polygon({ building: 'no' }), 'custom_polygon');
});

test('rail presets keep the generic rail layer unless a specific qualifier matches', () => {
  assert.equal(line({ railway: 'rail' }), 'rail');
  assert.equal(line({ railway: 'rail', usage: 'branch' }), 'rail_branch');
  assert.equal(line({ railway: 'rail', usage: 'industrial' }), 'rail_industrial');
  assert.equal(line({ railway: 'rail', highspeed: 'yes' }), 'rail_highspeed');
  // usage=freight 是 JOSM 允许的可选值，但没有对应的 OFMP 细分图层。
  assert.equal(line({ railway: 'rail', usage: 'freight' }), 'rail');
  assert.equal(line({ railway: 'rail', usage: 'main' }), 'rail');
  assert.equal(line({ highway: 'footway' }), 'footway');
  assert.equal(line({ highway: 'footway', bridge: 'yes' }), 'footbridge');
});

test('administrative boundaries use the level-specific layer when admin_level is present', () => {
  assert.equal(line({ boundary: 'administrative', admin_level: '8' }), 'boundary_local');
  // JOSM 的 Administrative 预设允许缺少 admin_level，但 OFMP 的边界图层按级别划分，
  // 没有级别时不臆造级别，保留为通用线并完整保留标签。
  assert.equal(line({ boundary: 'administrative' }), 'custom_line');
  assert.equal(line({ boundary: 'administrative', admin_level: '11' }), 'custom_line');
});

test('closed railway platforms import as polygons, open ones stay lines', () => {
  const xml = `<osm version="0.6">
    <node id="1" lat="30" lon="110"/>
    <node id="2" lat="30" lon="110.001"/>
    <node id="3" lat="30.001" lon="110.001"/>
    <node id="4" lat="30.001" lon="110"/>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>
      <tag k="railway" v="platform"/></way>
    <way id="11"><nd ref="1"/><nd ref="2"/>
      <tag k="railway" v="platform"/></way>
  </osm>`;
  const { project } = importOsmXml(xml);
  const closed = project.features.find((feature) => feature.oid === 10);
  const open = project.features.find((feature) => feature.oid === 11);
  assert.equal(closed.geometry, 'polygon');
  assert.equal(closed.category, 'platform_area');
  assert.equal(open.geometry, 'line');
  assert.equal(open.category, 'custom_line');
});

test('common land use tags map to their native categories', () => {
  assert.equal(polygon({ landuse: 'residential' }), 'residential');
  assert.equal(polygon({ landuse: 'industrial' }), 'industrial');
  assert.equal(polygon({ leisure: 'park' }), 'park');
});

test('multipolygon relations derive their area layer from the relation tags', () => {
  const relation = (tags) => ({ type: 'multipolygon', tags: { type: 'multipolygon', ...tags } });
  assert.equal(relationAreaCategory(relation({ natural: 'wood' })), 'wood');
  assert.equal(relationAreaCategory(relation({ landuse: 'forest' })), 'forest');
  assert.equal(relationAreaCategory(relation({ building: 'house' })), 'house');
  assert.equal(relationAreaCategory(relation({})), null);
});
