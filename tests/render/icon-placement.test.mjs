import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject } from '../../src/editor/model/model.js';
import { propertyView } from '../../src/editor/model/properties.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { applyStyleBundle, builtInStylePreset, styleBundle } from '../../src/editor/model/style-io.js';
import { drawing, exportSVG } from '../../src/editor/render/render.js';
import { VectorTileCache } from '../../src/editor/render/tiles.js';
import { planetVectorSVG } from '../../src/planet/vector-preview.js';

globalThis.crypto ??= webcrypto;
const scaleAt = zoom => 2 ** zoom / 156543.033928;
const point = (project, category, id, x, y) => addFeature(project, category, [{ x, y }], { id });
const has = (markup, feature) => markup.includes(`data-id="${feature.id}"`);
const viewport = { x: 0, y: 0, w: 400, h: 300 };

test('tall signal icons separate on zoom and retain the same winner in view and SVG export', () => {
  const p = createProject();
  p.extent = { width: 400, height: 300 };
  const far = point(p, 'traffic_signals', 'c-signal', 200, 104);
  const coincident = point(p, 'traffic_signals', 'b-signal', 200, 100);
  const signal = point(p, 'traffic_signals', 'a-signal', 200, 100);
  const bus = point(p, 'bus_stop', 'bus', 200, 100);
  const cache = new VectorTileCache();
  const low = drawing(p, { scale: scaleAt(17), viewport, cache });
  const exportLow = exportSVG(p, p.extent.width * scaleAt(17), () => true, false, { zoom: 17 });
  for (const markup of [low, exportLow]) {
    assert.ok(has(markup, signal) && has(markup, bus));
    assert.ok(!has(markup, coincident) && !has(markup, far));
  }
  const high = drawing(p, { scale: scaleAt(20), viewport, cache });
  assert.ok(has(high, signal) && has(high, far));
  assert.ok(!has(high, coincident));
  assert.equal(p.features.length, 4);
  assert.deepEqual(p.nodes[far.nodes[0]], { x: 200, y: 104 });
});

test('facility priorities suppress the area symbol alone; overlap mode does not block other icons', () => {
  const p = createProject();
  const park = addFeature(p, 'parking', [
    { x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 },
  ], { id: 'parking' });
  const station = point(p, 'rail_station', 'station', 200, 200);
  const tree = point(p, 'tree', 'tree', 200, 200);
  const args = { scale: scaleAt(19), labels: false };
  const render = drawing(p, args);
  assert.ok(has(render, park) && has(render, station) && has(render, tree));
  assert.ok(!render.includes('data-area-icon="parking"'));
  const hiddenStation = drawing(p, { ...args, visible: feature => feature !== station });
  assert.ok(hiddenStation.includes('data-area-icon="parking"'));
  assert.ok(!has(hiddenStation, station));

  Object.assign(p.styles.rail_station, { iconCollisionPriority: 25 });
  const changed = drawing(p, args);
  assert.ok(changed.includes('data-area-icon="parking"'));
  assert.ok(!has(changed, station));
});

test('coincident railway and metro station symbols share the cross-layer layout', () => {
  const p = createProject();
  const rail = point(p, 'rail_station', 'a-rail', 100, 100);
  const metro = point(p, 'metro_station', 'b-metro', 100, 100);
  const markup = drawing(p, { scale: scaleAt(19) });
  assert.ok(has(markup, rail) && !has(markup, metro));
  assert.equal(p.features.length, 2);
  assert.equal(propertyView(metro).station, 'subway');
});

test('outline is included and adjacent planet tiles give a boundary pair the same winner', () => {
  const p = createProject();
  Object.assign(p.styles.traffic_signals, { iconShape: 'square', iconSizePx: 4, iconStrokeWidthPx: 2 });
  const scale = scaleAt(21);
  const first = point(p, 'traffic_signals', 'a', 200 - 3 / scale, 150);
  const second = point(p, 'traffic_signals', 'b', 200 + 3 / scale, 150);
  for (const x of [0, 200]) {
    const viewBox = { x, y: 100, w: 200, h: 100 };
    const tile = planetVectorSVG(p, { viewBox, viewport: viewBox, scale, compactTile: true, labels: false });
    assert.ok(has(tile, first) && !has(tile, second));
  }
  p.styles.traffic_signals.iconStrokeWidthPx = 0;
  assert.ok(has(drawing(p, { scale }), second));
});

test('built-in settings, zoom overrides and old styles resolve and survive style export', () => {
  const p = createProject();
  const first = point(p, 'traffic_signals', 'a', 100, 100);
  const second = point(p, 'traffic_signals', 'b', 100, 100);
  for (const name of ['osm', 'gray', 'dark', 'bright']) {
    const style = builtInStylePreset(p, name).styles;
    for (const id of ['traffic_signals', 'bus_stop', 'crossing', 'rail_crossing']) assert.equal(style[id].iconCollision, 'layer');
    assert.equal(style.rail_station.iconCollision, 'cross');
    assert.ok(style.rail_station.iconCollisionPriority > style.supermarket.iconCollisionPriority);
    assert.equal(style.tree.iconCollision ?? 'allow', 'allow');
  }
  delete p.styles.traffic_signals.iconCollision;
  assert.equal(resolvedStyle(p, first, 18).iconCollision, 'layer');
  p.extensions.display.styleRanges.traffic_signals = [
    { minZoom: 20, maxZoom: 24, style: { iconCollision: 'allow' } },
  ];
  const newProject = createProject();
  applyStyleBundle(newProject, styleBundle(p));
  const other = point(newProject, 'traffic_signals', 'b', 100, 100);
  point(newProject, 'traffic_signals', 'a', 100, 100);
  for (const [project, item] of [[p, second], [newProject, other]]) {
    assert.ok(!has(drawing(project, { scale: scaleAt(19) }), item));
    assert.ok(has(drawing(project, { scale: scaleAt(20) }), item));
  }
});
