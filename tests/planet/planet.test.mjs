import { createProject } from "../fixtures/ordinary-project.mjs";
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.crypto ??= webcrypto;
import {  addFeature, validateProject } from "../../src/editor/model/model.js";
import { serializeProject } from '../../src/editor/model/layered-schema.js';
import { createPlanet } from "../../src/planet/project.js";
import { EARTH, projectCoordinate, geographicCoordinate, earthLike, planetExtent } from "../../src/planet/coordinates.js";
import { placementBox, importMap, cropMap, selectionBox } from "../../src/planet/transfer.js";
import { referenceVisible, referenceOpacity } from "../../src/editor/model/reference-layer.js";
import { addBridgeSpan } from "../../src/editor/geometry/bridges.js";
import { drawing, exportSVG } from "../../src/editor/render/render.js";
import { archivePlanetEdits, planetVectorData, planetWindow, planetAtlasSummary, replacePlanetArea } from "../../src/planet/atlas.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";

import { nodeGeographic, projectedView, reprojectProject } from "../../src/planet/reproject.js";
import { polarForward, polarInverse } from "../../src/planet/polar.js";
import { referencePoint } from '../../src/editor/geometry/reference-transform.js';
import { connectPaths } from '../../src/editor/geometry/connect-paths.js';
import { recordScatterCoverage, scatterCoverage } from '../../src/editor/scatter/built-up.js';
import { contains } from '../../src/editor/fill/geometry.js';

test('planet save and reload keep atlas tags raw', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 1000, height: 800 };
  addFeature(source, 'street', [{ x: 0, y: 400 }, { x: 1000, y: 400 }]);
  importMap(planet, source, placementBox(source, planet.extensions.planet, { longitude: 0, latitude: 0 }));
  archivePlanetEdits(planet);

  const text = serializeProject(planet);
  assert.equal(text.includes('"osm:'), false);
  const saved = JSON.parse(text);
  const record = Object.values(saved.extensions.planetAtlas.features)[0];
  assert.equal(record.tags.highway, 'residential');

  const loaded = validateProject(saved);
  const restored = Object.values(loaded.extensions.planetAtlas.features)[0];
  assert.equal(restored.tags.highway, 'residential');
});

test('planet atlas authored osm: tags survive save, crop and writeback', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 1000, height: 800 };
  addFeature(source, 'street', [{ x: 0, y: 400 }, { x: 1000, y: 400 }], {
    tags: { highway: 'residential', 'osm:legal': '1' },
  });
  const box = placementBox(source, planet.extensions.planet, { longitude: 0, latitude: 0 });
  importMap(planet, source, box, false);
  archivePlanetEdits(planet);

  const atlasId = Object.keys(planet.extensions.planetAtlas.features).find(
    (id) => planet.extensions.planetAtlas.features[id].tags?.['osm:legal'],
  );
  assert.ok(atlasId, 'imported atlas feature keeps the authored osm: key');

  const loaded = validateProject(JSON.parse(serializeProject(planet)));
  const atlas = loaded.extensions.planetAtlas.features[atlasId];
  assert.equal(atlas.tags['osm:legal'], '1');
  assert.equal(atlas.tags.highway, 'residential');

  const window = planetWindow(loaded, box);
  assert.ok(window.features.some((feature) => feature.tags?.['osm:legal']));

  const crop = JSON.parse(serializeProject(cropMap(window, box)));
  const cropWay = Object.values(crop.entities.osm.ways).find(
    (way) => way.tags?.['osm:legal'],
  );
  assert.ok(cropWay, 'crop keeps the authored osm: key');
  assert.equal(cropWay.tags.highway, 'residential');

  const local = planetWindow(loaded, box, { local: true, detached: true });
  local.extensions.planetOrigin = {
    planet: structuredClone(loaded.extensions.planet),
    box,
    editMode: 'full-geometry',
  };
  replacePlanetArea(loaded, local, box);
  const written = validateProject(JSON.parse(serializeProject(loaded)));
  const writtenAtlas = written.extensions.planetAtlas.features[atlasId];
  assert.equal(writtenAtlas.tags['osm:legal'], '1');
  assert.equal(writtenAtlas.tags.highway, 'residential');
});

test('schemaVersion 5 planet files migrate to the layered format without touching the atlas', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 1000, height: 800 };
  addFeature(source, 'water', [
    { x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 },
  ]);
  importMap(planet, source, placementBox(source, planet.extensions.planet, { longitude: 0, latitude: 0 }));
  archivePlanetEdits(planet);

  const layered = JSON.parse(serializeProject(planet));
  const legacy = {
    ...layered,
    schemaVersion: 5,
    nodes: {},
    features: [],
    references: [],
    relations: [],
    styles: layered.render.layers.styles,
    defaults: layered.domain.defaults,
  };
  delete legacy.dataModelVersion;
  delete legacy.entities;
  delete legacy.domain;
  delete legacy.render;

  const migrated = validateProject(legacy);
  const before = layered.extensions.planetAtlas;
  const atlas = migrated.extensions.planetAtlas;
  assert.equal(migrated.coordinateSystem.type, 'planet');
  assert.deepEqual(
    [Object.keys(atlas.nodes).length, Object.keys(atlas.features).length, Object.keys(atlas.tiles).length],
    [Object.keys(before.nodes).length, Object.keys(before.features).length, Object.keys(before.tiles).length],
  );

  const saved = JSON.parse(serializeProject(migrated));
  assert.equal(saved.schemaVersion, 6);
  assert.equal(saved.dataModelVersion, 2);
  const savedTags = Object.values(saved.extensions.planetAtlas.features)
    .flatMap((feature) => Object.keys(feature.tags || {}));
  assert.deepEqual(savedTags.filter((key) => key.startsWith('osm:')), []);
  assert.equal(JSON.stringify(saved).includes('"osm:osm:'), false);
});

test('legacy atlas parking markers render without losing their position', () => {
  const planet = createPlanet();
  const point = projectCoordinate(0, 0, planet.extensions.planet);
  const marker = addFeature(planet, 'custom_point', [point]);
  archivePlanetEdits(planet);
  const record = planet.extensions.planetAtlas.features[marker.id];
  record.category = 'parking_point';
  const node = record.nodes[0];
  const position = [...planet.extensions.planetAtlas.nodes[node]];

  const restored = validateProject(JSON.parse(JSON.stringify(planet)), { tolerant: true });
  const box = { x: point.x - 100, y: point.y - 100, w: 200, h: 200 };
  const tile = planetVectorData(restored, box, { projection: restored.extensions.planet, layoutScale: 10 });
  const rendered = tile.extensions.planetAtlas.features[marker.id];
  assert.equal(rendered.category, 'custom_point');
  assert.equal(rendered.extensions.retiredFacility, 'parking_point');
  assert.deepEqual(tile.extensions.planetAtlas.nodes[node], position);
});

test('facility coverage survives dateline import, overlapping local edits, reset and extraction', () => {
  const globe = createPlanet(), source = createProject(), body = globe.extensions.planet;
  source.extent = { width: 1200, height: 800 };
  const rect = (x, y, w, h) => [{x,y}, {x:x+w,y}, {x:x+w,y:y+h}, {x,y:y+h}];
  for (const category of ['bus_stop', 'traffic_signals', 'crossing', 'supermarket'])
    recordScatterCoverage(source, category, [[rect(200, 100, 800, 500), rect(560, 230, 80, 110)]], category);
  const placement = placementBox(source, body, { longitude: 180, latitude: -63 });
  importMap(globe, source, placement);
  archivePlanetEdits(globe);
  const box = { x: placement.x + 400 * placement.scale, y: placement.y + 200 * placement.scale,
    w: 400 * placement.scale, h: 280 * placement.scale };
  const edit = planetWindow(globe, box, { local: true, detached: true });
  const has = (project, category, x, y) => scatterCoverage(project, category).some(record =>
    record.parts.some(poly => contains(poly, { x, y })));
  for (const category of ['bus_stop', 'traffic_signals', 'crossing', 'supermarket']) {
    assert.ok(has(edit, category, 40 * placement.scale, 60 * placement.scale), category);
    assert.ok(!has(edit, category, 200 * placement.scale, 80 * placement.scale), category);
  }
  edit.extensions.facilityScatter.areas = edit.extensions.facilityScatter.areas.filter(r => r.category !== 'bus_stop');
  edit.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry' };
  replacePlanetArea(globe, edit, box);
  const again = planetWindow(globe, placement, { local: true, detached: true });
  assert.ok(has(again, 'bus_stop', 260 * placement.scale, 260 * placement.scale));
  assert.ok(!has(again, 'bus_stop', 440 * placement.scale, 260 * placement.scale));
  assert.ok(has(again, 'crossing', 440 * placement.scale, 260 * placement.scale));
  const neighbor = { ...box, x: box.x + 60 * placement.scale };
  const partial = planetWindow(globe, neighbor, { local: true, detached: true });
  recordScatterCoverage(partial, 'bus_stop', [[rect(0, 0, 60 * placement.scale, 50 * placement.scale)]], 'new');
  partial.extensions.planetOrigin = { planet: body, box: neighbor, editMode: 'full-geometry' };
  replacePlanetArea(globe, partial, neighbor);
  const revisited = planetWindow(globe, placement, { local: true, detached: true });
  assert.ok(has(revisited, 'bus_stop', 480 * placement.scale, 225 * placement.scale));
  assert.ok(!has(revisited, 'bus_stop', 590 * placement.scale, 225 * placement.scale));
  assert.ok(has(revisited, 'bus_stop', 260 * placement.scale, 260 * placement.scale));
  const cropped = cropMap(planetWindow(globe, box, { includeScatter: true }), box);
  assert.ok(has(cropped, 'supermarket', 40 * placement.scale, 60 * placement.scale));
  assert.ok(!has(cropped, 'bus_stop', 40 * placement.scale, 60 * placement.scale));
  const south = { ...body, editorProjection: 'south' };
  const q = projectCoordinate(180, -63, south);
  const polarBox = { x: q.x - 3000, y: q.y - 3000, w: 6000, h: 6000,
    polarPolygon: rect(q.x - 2600, q.y - 2600, 5200, 5200) };
  const polar = planetWindow(globe, polarBox, { projection: south, local: true, detached: true });
  assert.ok(scatterCoverage(polar, 'crossing').length);
  assert.ok(polar.extensions.facilityScatter.areas.every(record =>
    record.parts.flat(2).every(p => p.x >= 399.99 && p.y >= 399.99 && p.x <= 5600.01 && p.y <= 5600.01)));
  const before = JSON.stringify(globe.extensions.planetScatterCoverage);
  polar.extensions.planetOrigin = { planet: south, box: polarBox, editMode: 'full-geometry' };
  replacePlanetArea(globe, polar, polarBox);
  assert.equal(JSON.stringify(globe.extensions.planetScatterCoverage), before,
    'an unchanged edit in another projection must not rewrite coverage');
  const added = createProject();
  added.extent = { width: 200, height: 200 };
  recordScatterCoverage(added, 'traffic_signals', [[rect(20, 20, 150, 150)]], 'second-import');
  const second = placementBox(added, body, { longitude: 40, latitude: 50 });
  importMap(globe, added, second);
  archivePlanetEdits(globe);
  const reopened = validateProject(JSON.parse(JSON.stringify(globe)), { tolerant: true });
  const selected = planetWindow(reopened, second, { local: true, detached: true });
  const scale = selected.extensions.planetWorkspaceScale ? 1 : second.scale;
  assert.ok(has(selected, 'traffic_signals', 50 * scale, 50 * scale));
  assert.equal(scatterCoverage(selected, 'bus_stop').length, 0);
});

test('north and south polar views use the same eastward screen direction', () => {
  for (const editorProjection of ['north', 'south']) {
    const planet = { ...createPlanet().extensions.planet, editorProjection };
    const center = Math.PI * planet.radius / 2;
    const zero = polarForward(0, editorProjection === 'north' ? 70 : -70, planet);
    const east = polarForward(10, editorProjection === 'north' ? 70 : -70, planet);
    // East must advance in the same (clockwise screen) direction in both
    // caps; the inverse transform must return the original geographic point.
    assert.ok(east.x < zero.x, `${editorProjection} eastward direction`);
    const round = polarInverse(east, planet);
    assert.ok(Math.abs(round.longitude - 10) < 1e-8);
    assert.ok(Math.abs(round.latitude - (editorProjection === 'north' ? 70 : -70)) < 1e-8);
    assert.ok(Math.abs(zero.x - center) < 1e-8 || Number.isFinite(zero.x));
  }
});

test('dateline-split planet features keep authored osm: tags through save and reload', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 1000, height: 800 };
  addFeature(source, 'street', [{ x: 0, y: 400 }, { x: 1000, y: 400 }], {
    tags: { highway: 'residential', 'osm:legal': '1' },
  });
  const box = placementBox(source, planet.extensions.planet, { longitude: 180, latitude: 0 });
  importMap(planet, source, box);
  assert.equal(planet.features.length, 2);
  assert.ok(planet.features.every((feature) => feature.tags?.['osm:legal'] === '1'));
  archivePlanetEdits(planet);

  const loaded = validateProject(JSON.parse(serializeProject(planet)));
  const records = Object.values(loaded.extensions.planetAtlas.features);
  assert.equal(records.length, 2);
  assert.ok(records.every((record) => record.tags?.['osm:legal'] === '1'));
  assert.ok(records.every((record) => record.tags?.highway === 'residential'));
});

test('planet bottom-map order controls both sidebar order and render stacking order', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 100, height: 100 };
  source.references.push(
    { id: 'first', kind: 'image', x: 0, y: 0, width: 100, height: 100, data: 'data:image/png;base64,', opacity: 1 },
    { id: 'second', kind: 'image', x: 0, y: 0, width: 100, height: 100, data: 'data:image/png;base64,', opacity: 1 },
  );
  importMap(planet, source, placementBox(source, planet.extensions.planet, { longitude: 0, latitude: 0 }));
  archivePlanetEdits(planet);
  const atlas = planet.extensions.planetAtlas, original = [...atlas.referenceOrder];
  atlas.referenceOrder = [...original].reverse();
  const window = planetWindow(planet, { x: 0, y: 0, w: planet.extent.width, h: planet.extent.height });
  assert.deepEqual(window.references.map((reference) => reference.id), [...atlas.referenceOrder].reverse());
});

test('date-line imports split roads and crop wrapped bitmap references', () => {
  const planet = createPlanet(),
    source = createProject();
  source.extent = { width: 1000, height: 800 };
  addFeature(source, 'street', [
    { x: 0, y: 400 },
    { x: 1000, y: 400 },
  ]);
  source.references.push({
    id: 'image',
    kind: 'image',
    x: 0,
    y: 0,
    width: 1000,
    height: 800,
    data: 'data:image/png;base64,',
    opacity: 1,
  });
  const box = placementBox(source, planet.extensions.planet, { longitude: 180, latitude: 0 });
  importMap(planet, source, box);
  assert.equal(planet.features.length, 2);
  assert.equal(planet.references.length, 2);
  assert.ok(Object.values(planet.nodes).every((q) => q.x >= 0 && q.x <= planet.extent.width));
  const crop = cropMap(planet, { x: planet.extent.width - 500, y: box.y, w: 1000, h: 800 });
  assert.equal(crop.features.length, 2);
  assert.equal(crop.references.length, 2);
  assert.equal(
    crop.references.reduce((sum, r) => sum + r.width, 0),
    1000,
  );
});

test('planet imports preserve smart-road parent and source-node bindings', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 100, height: 100 };
  const parent = addFeature(source, 'primary', [{ x: 10, y: 50 }, { x: 90, y: 50 }]);
  parent.extensions.smartRoad = { enabled: true, mode: 'undivided', nodeLinks: {} };
  const child = addFeature(source, 'primary', [{ x: 10, y: 55 }, { x: 90, y: 55 }], {
    extensions: {
      smartPart: {
        runtime: 3,
        materialized: true,
        parent: parent.id,
        role: 'main',
        band: 'main',
        sourceFrom: 0,
        sourceTo: 1,
        baseline: [],
      },
    },
  });
  // addFeature creates the child nodes after the options object is read;
  // complete the persisted baseline with the actual IDs before importing.
  child.extensions.smartPart.baseline = child.nodes.map((nodeId, index) => ({
    nodeId,
    sourceNodeId: parent.nodes[index],
    fraction: index,
  }));
  parent.extensions.smartRoad.nodeLinks[`${parent.nodes[0]}:0:0`] = 'link-start';
  const sourceIds = { parent: parent.id, child: child.id, node: parent.nodes[0] };
  importMap(planet, source, placementBox(source, planet.extensions.planet, { longitude: 0, latitude: 0 }));
  const importedParent = planet.features.find((f) => f.extensions?.smartRoad?.enabled);
  const importedChild = planet.features.find((f) => f.extensions?.smartPart);
  assert.ok(importedParent && importedChild);
  assert.equal(importedChild.extensions.smartPart.parent, importedParent.id);
  assert.equal(importedChild.extensions.smartPart.parent, sourceIds.parent);
  assert.ok(importedChild.extensions.smartPart.baseline.every((entry) => planet.nodes[entry.nodeId]));
  assert.ok(importedChild.extensions.smartPart.baseline.every((entry) => planet.nodes[entry.sourceNodeId]));
  const linkKey = Object.keys(importedParent.extensions.smartRoad.nodeLinks)[0];
  assert.ok(linkKey.startsWith(`${importedParent.nodes[0]}:`));
});

test('an edit window preserves distinct endpoints below the geographic index resolution', () => {
  const flat = createProject(), planet = createPlanet();
  flat.extent = { width: 100, height: 80 };
  const a = addFeature(flat, 'rail', [{ x: 0, y: 30 }, { x: 44.00005, y: 30 }]);
  const b = addFeature(flat, 'rail', [{ x: 44.0001, y: 30 }, { x: 90, y: 30 }]);
  const body = planet.extensions.planet;
  const box = placementBox(flat, body, { longitude: 120, latitude: -43.47 });
  importMap(planet, flat, box);
  archivePlanetEdits(planet);
  const reopened = validateProject(JSON.parse(JSON.stringify(planet)));
  const local = planetWindow(reopened, box, { projection: body, local: true, detached: true });
  assert.deepEqual(local.nodes[a.nodes[1]], flat.nodes[a.nodes[1]]);
  assert.deepEqual(local.nodes[b.nodes[0]], flat.nodes[b.nodes[0]]);
  assert.ok(Math.hypot(local.nodes[a.nodes[1]].x - local.nodes[b.nodes[0]].x) > 1e-6);
  local.nodes[b.nodes[0]].x += 0.00001;
  local.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry' };
  replacePlanetArea(reopened, local, box);
  const result = cropMap(planetWindow(reopened, box, { projection: body }), box);
  assert.deepEqual(result.nodes[a.nodes[1]], flat.nodes[a.nodes[1]]);
  assert.equal(result.nodes[b.nodes[0]].x, local.nodes[b.nodes[0]].x);
  const smaller = { x: box.x + 20, y: box.y + 10, w: 65, h: 65 };
  const partial = planetWindow(reopened, smaller, { projection: body, local: true, detached: true });
  const oldEnd = partial.nodes[b.nodes[0]].x;
  partial.nodes[b.nodes[0]].x += 0.00001;
  partial.extensions.planetOrigin = { planet: body, box: smaller, editMode: 'full-geometry' };
  replacePlanetArea(reopened, partial, smaller);
  const again = planetWindow(reopened, smaller, { projection: body, local: true, detached: true });
  assert.deepEqual(again.nodes[a.nodes[1]], partial.nodes[a.nodes[1]]);
  assert.ok(Math.abs(again.nodes[b.nodes[0]].x - oldEnd - 0.00001) < 1e-8);
  const [left, right] = [a, b].map(f => again.features.find(feature => feature.id === f.id));
  const joint = connectPaths(again, left, right, left.nodes.at(-1), right.nodes[0]);
  assert.ok(joint.nodes.includes(a.nodes[1]) && joint.nodes.includes(b.nodes[0]),
    'a sub-millimetre segment must not collapse into one shared endpoint');
});

test('a placed map keeps local units, shared node metadata and complete paths after writeback', () => {
  const planet = createPlanet(), flat = createProject();
  flat.extent = { width: 400, height: 300 };
  const parent = addFeature(flat, 'primary', [{ x: -10, y: 100 }, { x: 220, y: 100 }]);
  parent.extensions.smartRoad = { enabled: true, forwardWidth: 7 };
  parent.extensions.smartEndTargets = { end: { nodeId: parent.nodes[1], path: [{ x: 220, y: 80 }, { x: 220, y: 120 }] } };
  flat.nodes[parent.nodes[1]].generatedFor = parent.id;
  const child = addFeature(flat, 'primary', [{ x: 60, y: 104 }, { x: 220, y: 104 }]);
  child.extensions.smartPart = { parent: parent.id, materialized: true, band: 'main',
    baseline: [{ x: 60, y: 104, nodeId: child.nodes[0], sourceNodeId: parent.nodes[0] }] };
  const body = planet.extensions.planet;
  const box = placementBox(flat, body, { longitude: 120, latitude: -43.47 });
  importMap(planet, flat, box);
  archivePlanetEdits(planet);
  const local = planetWindow(planet, box, { projection: body, local: true, detached: true });
  assert.ok(Math.abs(local.extent.width - flat.extent.width) < 1e-9);
  const localParent = local.features.find(f => f.id === parent.id);
  assert.ok(Math.abs(localParent.extensions.smartRoad.forwardWidth - 7) < 1e-9);
  assert.ok(Math.abs(localParent.extensions.smartEndTargets.end.path[0].x - 220) < 1e-8);
  assert.equal(local.nodes[parent.nodes[1]].generatedFor, parent.id);
  local.nodes[parent.nodes[1]].y += 8;
  local.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry' };
  replacePlanetArea(planet, local, box);
  const result = cropMap(planetWindow(planet, box, { projection: body }), box);
  const resultParent = result.features.find(f => f.id === parent.id);
  assert.deepEqual(resultParent.nodes, parent.nodes);
  assert.ok(Math.abs(result.nodes[parent.nodes[0]].x + 10) < 0.002);
  assert.ok(Math.abs(result.nodes[parent.nodes[1]].y - 108) < 0.002);
  assert.equal(result.features.find(f => f.id === child.id).extensions.smartPart.parent, parent.id);
});

test('a small planet edit keeps the sources of out-of-window smart-road targets and joined members', () => {
  const planet = createPlanet(), body = planet.extensions.planet;
  const origin = projectCoordinate(5, 5, body);
  const add = (x, y, length = 100) => addFeature(planet, 'primary', [
    { x: origin.x + x, y: origin.y + y },
    { x: origin.x + x + length, y: origin.y + y },
  ]);
  const smart = feature => Object.assign(feature.extensions, {
    smartRoad: { enabled: true, mode: 'undivided', forwardWidth: 7 },
  });
  const part = (source, member) => ({
    runtime: 3, materialized: true, parent: source.id, role: 'main', band: 'main',
    baseline: member.nodes.map((nodeId, index) => ({
      ...planet.nodes[nodeId], nodeId, sourceNodeId: source.nodes[index],
    })),
  });
  const visible = add(0, 0), source = add(0, 20000), otherSource = add(100, 20000);
  const target = add(0, 20004, 200), sibling = add(0, 19996);
  const unrelated = add(0, 20100);
  for (const feature of [visible, source, otherSource]) smart(feature);
  visible.extensions.smartEndTargets = {
    end: { nodeId: visible.nodes.at(-1), targetId: target.id, path: target.nodes.map(id => ({ ...planet.nodes[id] })) },
  };
  target.extensions.smartPart = part(source, target);
  target.extensions.additionalSmartParts = [part(otherSource, target)];
  sibling.extensions.smartPart = part(source, sibling);
  archivePlanetEdits(planet);
  const atlas = planet.extensions.planetAtlas;
  const box = { x: origin.x - 10, y: origin.y - 10, w: 120, h: 20 };
  const local = planetWindow(planet, box, { projection: body, local: true, detached: true });
  local.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry' };
  const original = structuredClone(atlas.features);
  local.features.find(f => f.id === visible.id).name = 'edited inside the window';
  replacePlanetArea(planet, validateProject(local), box);
  const parents = feature => [feature.extensions.smartPart, ...(feature.extensions.additionalSmartParts || [])]
    .filter(Boolean).map(binding => binding.parent).sort();
  assert.deepEqual(parents(atlas.features[target.id]), parents(original[target.id]));
  assert.deepEqual(parents(atlas.features[sibling.id]), parents(original[sibling.id]));
  assert.equal(atlas.features[visible.id].extensions.smartEndTargets.end.targetId, target.id);
  assert.equal(atlas.features[visible.id].name, 'edited inside the window');
  assert.deepEqual(atlas.features[unrelated.id], original[unrelated.id]);
  assert.deepEqual(new Set(local.features.map(f => f.id)),
    new Set([visible, source, otherSource, target, sibling].map(f => f.id)));
});

test('planet writeback never removes roads from the overview-only support set', () => {
  const planet = createPlanet(), body = planet.extensions.planet;
  const q = projectCoordinate(5, 5, body);
  const add = (x, y) => addFeature(planet, 'primary', [
    { x: q.x + x, y: q.y + y }, { x: q.x + x + 100, y: q.y + y },
  ]);
  const nearby = add(0, 30), outside = add(0, 20000);
  nearby.extensions.smartEndTargets = { end: { targetId: outside.id, nodeId: nearby.nodes.at(-1) } };
  archivePlanetEdits(planet);
  const box = { x: q.x - 10, y: q.y - 10, w: 120, h: 20 };
  const old = planetWindow(planet, box);
  assert.ok(old.features.some(f => f.id === outside.id), 'overview includes tile support');
  const local = planetWindow(planet, box, { local: true, detached: true });
  assert.equal(local.features.length, 0);
  local.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry' };
  const atlas = planet.extensions.planetAtlas;
  const original = structuredClone(atlas.features[outside.id]);
  replacePlanetArea(planet, validateProject(local), box, old);
  assert.deepEqual(atlas.features[outside.id], original);
});

test('planet stores authored road metres and scales them only in the projection', () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 100, height: 100 };
  const road = addFeature(source, 'primary', [{ x: 10, y: 50 }, { x: 90, y: 50 }], {
    style: { widthM: 40 },
    extensions: {
      smartRoad: {
        enabled: true, version: 2, mode: 'undivided',
        forwardWidth: 20, backwardWidth: 20, medianWidth: 2,
        sideWidth: 6, sideGap: 1, sidewalkWidth: 2, cycleWidth: 2,
        deckHeight: 6,
      },
    },
  });
  const ordinary = addFeature(source, 'street', [{ x: 20, y: 70 }, { x: 80, y: 70 }], {
    style: { widthM: 4 }, extensions: { ordinaryRoad: true },
  });
  const box = placementBox(source, planet.extensions.planet, { longitude: 30, latitude: 60 });
  importMap(planet, source, box);
  archivePlanetEdits(planet);
  const atlas = planet.extensions.planetAtlas;
  const imported = atlas.features[road.id];
  assert.ok(imported);
  const overview = planetWindow(planet, box);
  const projected = overview.features.find(feature => feature.id === road.id);
  for (const key of ['forwardWidth', 'backwardWidth', 'medianWidth', 'sideWidth', 'sideGap', 'sidewalkWidth', 'cycleWidth', 'deckHeight'])
    assert.equal(imported.extensions.smartRoad[key], road.extensions.smartRoad[key], key);
  assert.equal(projected.extensions.smartRoad.forwardWidth, 20 * box.scale);
  assert.equal(atlas.features[ordinary.id].style.widthM, 4);
  assert.equal(overview.features.find(feature => feature.id === ordinary.id).style.widthM, 4 * box.scale);

  const subBox = { ...box, x: box.x + 3, w: box.w - 8 };
  const local = planetWindow(planet, subBox, { local: true, detached: true });
  local.extensions.planetOrigin = { planet: planet.extensions.planet, box: subBox, editMode: 'full-geometry' };
  assert.equal(local.extensions.planetWorkspaceScale, box.scale);
  const ordinaryLocal = local.features.find(feature => feature.id === ordinary.id);
  assert.equal(ordinaryLocal.style.widthM, 4);
  ordinaryLocal.style.widthM = 6;
  replacePlanetArea(planet, local, subBox);
  assert.equal(atlas.features[ordinary.id].style.widthM, 6);
  assert.equal(atlas.features[road.id].extensions.smartRoad.forwardWidth, 20);
  const reopened = validateProject(JSON.parse(JSON.stringify(planet)));
  assert.equal(planetWindow(reopened, subBox, { local: true, detached: true })
    .features.find(feature => feature.id === ordinary.id).style.widthM, 6);
});

test('planet imports scale materialised smart-road baselines before later reflow', async () => {
  const planet = createPlanet(), source = createProject();
  source.extent = { width: 100, height: 100 };
  const parent = addFeature(source, 'primary', [{ x: 10, y: 50 }, { x: 90, y: 50 }], {
    style: { widthM: 20 },
    extensions: { smartRoad: {
      enabled: true, version: 2, mode: 'oneway', forwardWidth: 20,
      backwardWidth: 0, medianWidth: 0, sideLeft: false, sideRight: false,
    } },
  });
  const scene = deriveSmartProject(source, 1);
  const displayed = scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === parent.id && feature.extensions.smartPart.band === 'main');
  const member = detachRoadPart(source, scene, displayed);
  assert.ok(member?.extensions?.smartPart?.baseline?.length);
  const box = placementBox(source, planet.extensions.planet, { longitude: 30, latitude: 60 });
  importMap(planet, source, box, false);
  const importedParent = planet.features.find((feature) => feature.extensions?.smartRoad?.enabled);
  const importedMember = planet.features.find((feature) => feature.extensions?.smartPart?.materialized);
  assert.ok(importedParent && importedMember);
  const baseline = importedMember.extensions.smartPart.baseline;
  assert.equal(baseline.length, importedMember.nodes.length);
  for (const entry of baseline) {
    const point = planet.nodes[entry.nodeId];
    assert.ok(point);
    assert.ok(Math.hypot(point.x - entry.x, point.y - entry.y) < 1e-8,
      'baseline coordinates must stay in the projected import scale');
  }
  // A no-op source reflow must not classify the imported member as a manual
  // interval merely because its baseline used the source-map scale.
  const { reflowSmartRoadMembers } = await import('../../src/smart-roads/model/member-reflow.js');
  reflowSmartRoadMembers(planet, importedParent);
  assert.equal(importedMember.extensions.smartPart.baseline.length, importedMember.nodes.length);
});

test('cropping a smart road remaps member parents and local baselines', () => {
  const source = createProject();
  source.extent = { width: 100, height: 100 };
  const parent = addFeature(source, 'primary', [{ x: 10, y: 50 }, { x: 90, y: 50 }], {
    extensions: { smartRoad: {
      enabled: true, version: 2, mode: 'oneway', forwardWidth: 20,
      backwardWidth: 0, medianWidth: 0,
    } },
  });
  const scene = deriveSmartProject(source, 1);
  detachRoadPart(source, scene, scene.features.find((feature) => feature.extensions?.smartPart?.parent === parent.id));
  const cropped = cropMap(source, { x: 0, y: 0, w: 100, h: 100 });
  const localParent = cropped.features.find((feature) => feature.extensions?.smartRoad?.enabled);
  const localMember = cropped.features.find((feature) => feature.extensions?.smartPart?.materialized);
  assert.ok(localParent && localMember);
  assert.equal(localMember.extensions.smartPart.parent, localParent.id);
  for (const entry of localMember.extensions.smartPart.baseline) {
    assert.ok(cropped.nodes[entry.nodeId]);
    assert.ok(Math.hypot(cropped.nodes[entry.nodeId].x - entry.x, cropped.nodes[entry.nodeId].y - entry.y) < 1e-8);
    assert.ok(cropped.nodes[entry.sourceNodeId]);
  }
});

test('cropping an offset member keeps a centreline that falls just outside the window', () => {
  const source = createProject();
  source.extent = { width: 200, height: 100 };
  const parent = addFeature(source, 'primary', [{ x: 20, y: 50 }, { x: 180, y: 50 }], {
    extensions: { smartRoad: {
      enabled: true, version: 2, mode: 'undivided', forwardWidth: 20,
      backwardWidth: 20, medianWidth: 0,
    } },
  });
  const scene = deriveSmartProject(source, 1);
  const displayed = scene.features.find((feature) => feature.extensions?.smartPart?.parent === parent.id);
  const member = detachRoadPart(source, scene, displayed);
  assert.ok(member);
  const cropped = cropMap(source, { x: 0, y: 54, w: 200, h: 12 });
  const localParent = cropped.features.find((feature) => feature.extensions?.smartRoad?.enabled);
  const localMember = cropped.features.find((feature) => feature.extensions?.smartPart?.materialized);
  assert.ok(localParent && localMember);
  assert.equal(localMember.extensions.smartPart.parent, localParent.id);
});

test('global roads live in geographic tiles; local crops retain centimetre-scale positions', () => {
  const world = createPlanet(), source = createProject();
  source.extent = { width: 200, height: 100 };
  const first = addFeature(source, 'street', [
    { x: 1.234, y: 50 }, { x: 198.765, y: 50 }]);
  const origin = placementBox(source, world.extensions.planet,
    { longitude: 179.9995, latitude: 0 });
  importMap(world, source, origin);
  const importedCount = world.features.length;
  assert.ok(importedCount >= 2, 'a date-line road is split into visible pieces');
  archivePlanetEdits(world);
  assert.equal(world.features.length, 0);
  assert.equal(Object.keys(world.nodes).length, 0);
  assert.equal(planetAtlasSummary(world).features, importedCount);
  assert.equal(planetAtlasSummary(world).format, 'lonlat-e8');
  const saved = validateProject(JSON.parse(JSON.stringify(world)));
  const near = planetWindow(saved, { x: origin.x - 10, y: origin.y - 10,
    w: origin.w + 20, h: origin.h + 20 });
  assert.ok(near.features.length > 0);
  const cropped = cropMap(near, { x: origin.x - 10, y: origin.y - 10,
    w: origin.w + 20, h: origin.h + 20 });
  assert.ok(cropped.features.length > 0);
  const far = planetWindow(saved, { x: saved.extent.width / 4,
    y: saved.extent.height / 2, w: 1000, h: 1000 });
  assert.equal(far.features.length, 0, 'distant tiles do not enter a local render window');
  assert.equal(first.category, 'street');
});

test('polar windows retain features on every meridian without materializing global SVG nodes', () => {
  const world = createPlanet(), mercator = world.extensions.planet;
  for (const longitude of [-170, -90, 0, 90, 170])
    addFeature(world, 'street', [projectCoordinate(longitude, 82, mercator),
      projectCoordinate(longitude, 83, mercator)]);
  archivePlanetEdits(world);
  const north = { ...mercator, editorProjection: 'north' };
  const center = Math.PI * north.radius / 2;
  const window = planetWindow(world,
    { x: center - 1.3e6, y: center - 1.3e6, w: 2.6e6, h: 2.6e6 },
    { local: true, projection: north });
  assert.equal(window.features.length, 5);
  assert.equal(world.features.length, 0);
  assert.ok(Object.values(window.nodes).every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('high-latitude features can be cropped and written back without SVG or Mercator limits', () => {
  const planet = createPlanet(), mercator = planet.extensions.planet,
    north = { ...mercator, editorProjection: 'north' };
  planet.extensions.planet = north;
  planet.extent = { width: Math.PI * north.radius, height: Math.PI * north.radius };
  addFeature(planet, 'street', [projectCoordinate(45, 89, north),
    projectCoordinate(46, 89, north)]);
  archivePlanetEdits(planet);
  const box = selectionBox({ longitude: 0, latitude: 88.5 },
    { longitude: 90, latitude: 88.5 }, north);
  const polarWindow = planetWindow(planet, box);
  assert.equal(polarWindow.features.length, 1);
  const crop = cropMap(polarWindow, box);
  assert.equal(crop.features.length, 1);
  replacePlanetArea(planet, crop, box);
  assert.ok(Object.values(planet.extensions.planetAtlas.nodes).some(pair =>
    pair[1] / 1e8 > 88.9));
  const fullMercator = planetWindow(planet,
    { x: 0, y: 0, w: 2 * Math.PI * mercator.radius,
      h: 2 * Math.PI * mercator.radius },
    { projection: mercator });
  const projected = projectedView(fullMercator, north);
  assert.ok(Object.values(projected.nodes).some(point =>
    geographicCoordinate(point, north).latitude > 88.9));
});

test('polar crop uses its curved geographic boundary for complete path windows', () => {
  const planet = createPlanet(), north = { ...planet.extensions.planet, editorProjection: 'north' };
  planet.extensions.planet = north;
  planet.extent = { width: Math.PI * north.radius, height: Math.PI * north.radius };
  const inside = addFeature(planet, 'street', [projectCoordinate(0, 84, north), projectCoordinate(10, 84, north)]);
  addFeature(planet, 'street', [projectCoordinate(90, 84, north), projectCoordinate(100, 84, north)]);
  archivePlanetEdits(planet);
  const box = selectionBox({ longitude: -20, latitude: 82 }, { longitude: 20, latitude: 88 }, north);
  const local = planetWindow(planet, box);
  assert.ok(local.features.some((feature) => feature.id === inside.id));
  assert.equal(local.features.length, 1, 'paths outside the selected longitude arcs stay out of the edit window');
  const cropped = cropMap(local, box);
  assert.ok(cropped.features.length >= 1);
  assert.ok(cropped.extensions.planetOrigin.box.polarPolygon.length > 20);
});

test('a flat source can be placed at 89 degrees through the polar projection', () => {
  const planet = createPlanet(), flat = createProject(),
    north = { ...planet.extensions.planet, editorProjection: 'north' };
  planet.extensions.planet = north;
  planet.extent = { width: Math.PI * north.radius, height: Math.PI * north.radius };
  flat.extent = { width: 100, height: 100 };
  addFeature(flat, 'street', [{ x: 20, y: 50 }, { x: 80, y: 50 }]);
  const box = placementBox(flat, north, { longitude: 45, latitude: 89 });
  assert.equal(box.scale, 1);
  importMap(planet, flat, box);
  archivePlanetEdits(planet);
  assert.ok(Object.values(planet.extensions.planetAtlas.nodes)
    .every(point => point[1] / 1e8 > 88.9));
});

test('three projection crops retain raster layer state and polar crops carry curved geographic bounds', () => {
  for (const editorProjection of ['mercator', 'north', 'south']) {
    const p = createProject(), body = { ...createPlanet().extensions.planet, editorProjection };
    p.extensions.planet = body;
    p.extent = editorProjection === 'mercator'
      ? { width: 1000, height: 800 }
      : { width: Math.PI * body.radius, height: Math.PI * body.radius };
    p.extensions.layers = {
      hidden: ['reference:hidden'],
      viewOnly: null,
      opacity: { 'group:图片': 0.55, 'reference:visible': 0.72 },
    };
    p.references.push(
      { id: 'visible', kind: 'image', x: 0, y: 0, width: p.extent.width, height: p.extent.height, data: 'data:image/png;base64,', opacity: 1, visible: true },
      { id: 'hidden', kind: 'image', x: 0, y: 0, width: p.extent.width, height: p.extent.height, data: 'data:image/png;base64,', opacity: 1, visible: true },
    );
    const box = editorProjection === 'mercator'
      ? { x: 100, y: 100, w: 300, h: 250 }
      : selectionBox(
        { longitude: -45, latitude: editorProjection === 'north' ? 82 : -82 },
        { longitude: 45, latitude: editorProjection === 'north' ? 88 : -88 },
        body,
      );
    const crop = cropMap(p, box);
    assert.equal(crop.extensions.layers.opacity['group:图片'], 0.55);
    assert.ok(crop.references.length >= 1);
    const visible = crop.references.find((ref) => ref.name !== undefined && ref.name !== 'hidden') || crop.references[0];
    assert.equal(referenceVisible(crop, visible), true);
    assert.equal(referenceOpacity(crop, visible), 0.72 * 0.55);
    const hidden = crop.references.find((ref) => ref.id !== visible.id);
    assert.equal(referenceVisible(crop, hidden), false);
    if (editorProjection !== 'mercator') {
      assert.ok(box.polarPolygon.length > 20);
      assert.ok(crop.references[0].clipPolygon.length > 20);
      assert.notDeepEqual(
        box.polarPolygon.slice(0, 4).map((q) => q.y),
        box.polarPolygon.slice(24, 28).map((q) => q.y),
        'polar crop boundary is sampled along latitude arcs, not a square',
      );
    }
  }
});

test('planet layer opacity also wraps roads emitted through grouped road rendering', () => {
  const p = createProject();
  p.extent = { width: 100, height: 100 };
  const road = addFeature(p, 'primary', [{ x: 10, y: 50 }, { x: 90, y: 50 }]);
  const svg = drawing(p, {
    scale: 1,
    labels: false,
    featureOpacityOverride: (feature, _project, base) => feature.id === road.id ? base * 0.35 : base,
  });
  assert.match(svg, /data-road-level="[^"]*" opacity="0\.35"/);
});

test('writing back an edited crop replaces its interior while preserving crossing road ends', () => {
  const planet = createPlanet(), body = planet.extensions.planet;
  const center = projectCoordinate(20, 20, body);
  addFeature(planet, 'street', [
    { x: center.x - 100, y: center.y },
    { x: center.x + 100, y: center.y },
  ]);
  archivePlanetEdits(planet);
  const box = { x: center.x - 25, y: center.y - 20, w: 50, h: 40 };
  const edited = cropMap(planetWindow(planet, box), box);
  for (const point of Object.values(edited.nodes)) point.y += 5;
  const result = replacePlanetArea(planet, edited, box);
  assert.equal(result.replaced, 1);
  assert.equal(planet.features.length, 0);
  assert.equal(Object.keys(planet.nodes).length, 0);
  const view = planetWindow(planet, { x: center.x - 110,
    y: center.y - 30, w: 220, h: 60 });
  assert.ok(view.features.length >= 3);
  assert.ok(Object.values(view.nodes).some(point => Math.abs(point.y - center.y - 5) < 0.01));
  assert.ok(Object.values(view.nodes).some(point => point.x < center.x - 90));
  assert.ok(Object.values(view.nodes).some(point => point.x > center.x + 90));
  const count = Object.keys(planet.extensions.planetAtlas.nodes).length;
  replacePlanetArea(planet, edited, box);
  assert.ok(Object.keys(planet.extensions.planetAtlas.nodes).length <= count + 2,
    'repeated writeback does not retain orphaned global nodes');
  validateProject(JSON.parse(JSON.stringify(planet)));
});

test('writing back a date-line crop keeps both sides of the crossing road', () => {
  const planet = createPlanet(), flat = createProject();
  flat.extent = { width: 2000, height: 100 };
  addFeature(flat, 'street', [{ x: 0, y: 50 }, { x: 2000, y: 50 }]);
  const placement = placementBox(flat, planet.extensions.planet,
    { longitude: 180, latitude: 0 });
  importMap(planet, flat, placement);
  archivePlanetEdits(planet);
  const box = selectionBox({ longitude: 179.999, latitude: 0.002 },
    { longitude: -179.999, latitude: -0.002 }, planet.extensions.planet);
  const edited = cropMap(planetWindow(planet, box), box);
  assert.ok(edited.features.length >= 1);
  replacePlanetArea(planet, edited, box);
  assert.ok(planetAtlasSummary(planet).features >= 2);
  validateProject(JSON.parse(JSON.stringify(planet)));
});

test('Earth and custom ellipsoid Mercator round trips preserve longitude and latitude', () => {
  for (const crs of ['EPSG:3857', 'EPSG:3395'])
    for (const radius of [EARTH.radius, 2000000]) {
      const p = createPlanet({ crs, radius }),
        body = p.extensions.planet;
      for (const [longitude, latitude] of [
        [50, 30],
        [-179, -80],
        [179, 84],
        [0, 0],
      ]) {
        const q = geographicCoordinate(projectCoordinate(longitude, latitude, body), body);
        assert.ok(Math.abs(q.longitude - longitude) < 1e-8);
        assert.ok(Math.abs(q.latitude - latitude) < 1e-8);
      }
      assert.equal(validateProject(JSON.parse(JSON.stringify(p))).coordinateSystem.type, 'planet');
    }
  assert.ok(earthLike(createPlanet().extensions.planet));
});
test('map placement respects centre and every corner; import remaps identities and spans', () => {
  const p = createPlanet(),
    source = createProject();
  source.extent = { width: 100, height: 80 };
  const road = addFeature(source, 'street', [
    { x: 0, y: 40 },
    { x: 50, y: 40 },
    { x: 100, y: 40 },
  ]);
  addBridgeSpan(source, road, { x: 25, y: 40 }, { x: 75, y: 40 });
  for (const anchor of ['center', 'nw', 'ne', 'sw', 'se']) {
    const box = placementBox(source, p.extensions.planet, { longitude: 50, latitude: 30, anchor });
    const fractions = { center: [0.5, 0.5], nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] }[anchor];
    const location = geographicCoordinate(
      { x: box.x + box.w * fractions[0], y: box.y + box.h * fractions[1] },
      p.extensions.planet,
    );
    assert.ok(Math.abs(location.longitude - 50) < 1e-8);
    assert.ok(Math.abs(location.latitude - 30) < 1e-8);
    importMap(p, source, box);
  }
  assert.equal(new Set(p.features.map((f) => f.id)).size, 5);
  for (const f of p.features) {
    assert.ok(f.spans.every((s) => f.nodes.includes(s.from) && f.nodes.includes(s.to)));
  }
  validateProject(p);
});
test('crop cuts crossing roads, preserves bridge sections and polygon holes', () => {
  const p = createPlanet();
  const road = addFeature(p, 'street', [
    { x: 0, y: 50 },
    { x: 50, y: 50 },
    { x: 100, y: 50 },
  ]);
  addBridgeSpan(p, road, { x: 30, y: 50 }, { x: 70, y: 50 });
  const area = addFeature(p, 'park', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ]);
  const hole = addFeature(p, 'park', [
    { x: 40, y: 40 },
    { x: 60, y: 40 },
    { x: 60, y: 60 },
    { x: 40, y: 60 },
  ]);
  area.holes = [hole.nodes];
  p.features.pop();
  const output = cropMap(p, { x: 20, y: 20, w: 60, h: 60 });
  for (const q of Object.values(output.nodes)) assert.ok(q.x >= 0 && q.x <= 60 && q.y >= 0 && q.y <= 60);
  const clipped = output.features.find((f) => f.category === 'street');
  assert.equal(clipped.spans.length, 1);
  assert.equal(output.features.find((f) => f.category === 'park').holes.length, 1);
  assert.equal(output.coordinateSystem.type, 'local');
  validateProject(output);
});
test('date line crop chooses a short rectangle and includes both map edges', () => {
  const p = createPlanet(),
    body = p.extensions.planet;
  for (const lon of [179, -179]) addFeature(p, 'label_suburb', [projectCoordinate(lon, 0, body)]);
  const box = selectionBox({ longitude: 178, latitude: 2 }, { longitude: -178, latitude: -2 }, body);
  assert.ok(box.w < p.extent.width / 10);
  assert.equal(cropMap(p, box).features.length, 2);
});
test('local planet edit keeps a crossing road as one complete feature', () => {
  const p = createPlanet(), body = p.extensions.planet, center = projectCoordinate(0, 0, body);
  addFeature(p, 'street', [
    { x: center.x - 500000, y: center.y },
    { x: center.x, y: center.y + 20000 },
    { x: center.x + 500000, y: center.y },
  ]);
  archivePlanetEdits(p);
  const box = { x: center.x - 100000, y: center.y - 100000, w: 200000, h: 200000 };
  const local = planetWindow(p, box, { local: true });
  local.extensions.planetOrigin = { planet: structuredClone(body), box, editMode: 'full-geometry' };
  assert.ok(local.features[0].nodes.some((id) => local.nodes[id].x < 0));
  assert.ok(local.features[0].nodes.some((id) => local.nodes[id].x > box.w));
  replacePlanetArea(p, local, box);
  const restored = planetWindow(p, box).features.filter((f) => f.category === 'street');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].nodes.length, 3);
});
test('full-geometry writeback preserves atlas basemaps omitted by a local window', () => {
  const p = createPlanet(), body = p.extensions.planet;
  p.references.push({
    id: 'global-base', kind: 'image', x: 0, y: 0,
    width: p.extent.width, height: p.extent.height,
    data: 'data:image/png;base64,', previewData: 'data:image/png;base64,',
    opacity: 0.6, visible: true,
  });
  archivePlanetEdits(p);
  const original = structuredClone(Object.values(p.extensions.planetAtlas.references)
    .find((reference) => reference.sourceReferenceId === 'global-base'));
  assert.ok(original);
  const box = { x: p.extent.width * 0.45, y: p.extent.height * 0.45,
    w: p.extent.width * 0.05, h: p.extent.height * 0.05 };
  const local = planetWindow(p, box, { local: true });
  // Simulate the controller's conservative window query omitting this
  // global reference altogether.
  local.references = [];
  local.extensions.planetOrigin = {
    planet: structuredClone(body), box, editMode: 'full-geometry',
    materializedReferenceIds: [],
  };
  replacePlanetArea(p, local, box);
  const restored = Object.values(p.extensions.planetAtlas.references)
    .find((reference) => reference.sourceReferenceId === 'global-base');
  assert.ok(restored);
  assert.deepEqual(restored.geoBounds, original.geoBounds);
  assert.deepEqual(restored.geographicMesh, original.geographicMesh);
  assert.equal(restored.opacity, 0.6);
});
test('re-archiving the same planet feature replaces its spatial records atomically', () => {
  const p = createPlanet(), body = p.extensions.planet;
  const feature = addFeature(p, 'street', [
    projectCoordinate(116.35, 39.85, body),
    projectCoordinate(116.55, 39.95, body),
  ]);
  archivePlanetEdits(p);
  const atlas = p.extensions.planetAtlas,
    box = selectionBox(
      { longitude: 116.2, latitude: 40.1 },
      { longitude: 116.7, latitude: 39.7 },
      body,
    );
  for (let pass = 0; pass < 4; pass++) {
    const materialized = planetWindow(p, box);
    p.features = materialized.features.map((item) => structuredClone(item));
    p.nodes = structuredClone(materialized.nodes);
    archivePlanetEdits(p);
  }
  assert.equal(atlas.nodeUse[feature.nodes[0]], 1);
  assert.equal(atlas.nodeUse[feature.nodes[1]], 1);
  for (const index of [atlas.tiles, atlas.fineTiles])
    for (const ids of Object.values(index))
      assert.equal(ids.filter((id) => id === feature.id).length, ids.includes(feature.id) ? 1 : 0);
  assert.equal(atlas.wide.filter((id) => id === feature.id).length, 0);
  assert.equal(atlas.wideFine.filter((id) => id === feature.id).length, 0);
});
test('unchanged materialized pixels keep the canonical raster source and geographic mesh', () => {
  const p = createPlanet(), body = p.extensions.planet;
  p.references.push({
    id: 'world-raster', kind: 'image', x: 0, y: 0,
    width: p.extent.width, height: p.extent.height,
    data: 'data:image/png;base64,CANONICAL', opacity: 0.8,
  });
  archivePlanetEdits(p);
  const original = structuredClone(p.extensions.planetAtlas.references['world-raster']),
    box = selectionBox(
      { longitude: 110, latitude: 42 },
      { longitude: 120, latitude: 34 },
      body,
    ),
    local = planetWindow(p, box, { local: true }),
    reference = local.references[0];
  Object.assign(reference, {
    data: 'data:image/png;base64,MATERIALIZED', x: 0, y: 0,
    width: box.w, height: box.h, rotation: 0, shearX: 0, shearY: 0,
  });
  delete reference.projectionMesh;
  local.extensions.planetOrigin = {
    planet: structuredClone(body), box, editMode: 'full-geometry',
    materializedReferenceIds: ['world-raster'],
    referenceMaterializations: {
      [reference.id]: {
        sourceReferenceId: 'world-raster',
        data: reference.data,
        geometry: { x: 0, y: 0, width: box.w, height: box.h,
          rotation: 0, shearX: 0, shearY: 0, flipX: false, flipY: false },
      },
    },
  };
  replacePlanetArea(p, local, box);
  const restored = p.extensions.planetAtlas.references['world-raster'];
  assert.ok(restored);
  assert.equal(restored.data, original.data);
  assert.deepEqual(restored.geographicMesh, original.geographicMesh);
  assert.deepEqual(restored.geoBounds, original.geoBounds);
});
test('edited pixels from a local materialization never inherit the full basemap footprint', () => {
  const p = createPlanet(), body = p.extensions.planet;
  p.references.push({
    id: 'world-raster', kind: 'image', x: 0, y: 0,
    width: p.extent.width, height: p.extent.height,
    data: 'data:image/png;base64,CANONICAL', opacity: 1,
  });
  archivePlanetEdits(p);
  const box = selectionBox(
      { longitude: 110, latitude: 42 },
      { longitude: 120, latitude: 34 },
      body,
    ),
    local = planetWindow(p, box, { local: true }),
    reference = local.references[0];
  Object.assign(reference, {
    data: 'data:image/png;base64,EDITED-LOCAL-PIXELS', x: 0, y: 0,
    width: box.w, height: box.h, rotation: 0, shearX: 0, shearY: 0,
  });
  delete reference.projectionMesh;
  local.extensions.planetOrigin = {
    planet: structuredClone(body), box, editMode: 'full-geometry',
    materializedReferenceIds: ['world-raster'],
    referenceMaterializations: {
      [reference.id]: {
        sourceReferenceId: 'world-raster',
        data: 'data:image/png;base64,MATERIALIZED-BASELINE',
        geometry: { x: 0, y: 0, width: box.w, height: box.h,
          rotation: 0, shearX: 0, shearY: 0, flipX: false, flipY: false },
      },
    },
  };
  replacePlanetArea(p, local, box);
  const edited = Object.values(p.extensions.planetAtlas.references)
    .find((item) => item.id !== 'world-raster');
  assert.ok(edited);
  assert.equal(edited.sourceReferenceId, edited.id);
  assert.equal(p.extensions.planetAtlas.references['world-raster'].geographicCutouts, undefined);
  assert.equal(edited.data, reference.data);
  assert.ok(edited.geoBounds.east - edited.geoBounds.west < 11);
  assert.ok(edited.geoBounds.north - edited.geoBounds.south < 9);
  assert.ok(edited.geoBounds.west >= 109.999999);
  assert.ok(edited.geoBounds.east <= 120.000001);
});
test('projection round trips keep geographic anchors despite sub-pixel projected noise', () => {
  const p = createPlanet(), mercator = p.extensions.planet,
    point = projectCoordinate(35, 90, mercator);
  addFeature(p, 'street', [point, projectCoordinate(36, 84, mercator)]);
  const anchor = p.nodes[p.features[0].nodes[0]];
  anchor.geographic = { longitude: 35, latitude: 90, x: anchor.x, y: anchor.y };
  const original = structuredClone(nodeGeographic(anchor, mercator));
  // Layout, serialization and projection meshes can introduce errors far
  // below one screen pixel. Such noise must not turn a true pole into the
  // Mercator clamp latitude on the next projection switch.
  p.nodes[p.features[0].nodes[0]].x += 1e-7;
  for (const editorProjection of ['north', 'mercator', 'south', 'mercator', 'north', 'mercator'])
    reprojectProject(p, { ...p.extensions.planet, editorProjection, view: editorProjection });
  const restored = nodeGeographic(p.nodes[p.features[0].nodes[0]], p.extensions.planet);
  assert.ok(Math.abs(restored.longitude - original.longitude) <= 1e-8);
  assert.ok(Math.abs(restored.latitude - original.latitude) <= 1e-8);
});
test('re-archiving repairs every stale duplicate spatial index entry', () => {
  const p = createPlanet(), body = p.extensions.planet,
    feature = addFeature(p, 'street', [
      projectCoordinate(-180, 0, body),
      projectCoordinate(180, 0, body),
    ]);
  archivePlanetEdits(p);
  const atlas = p.extensions.planetAtlas;
  atlas.wide.push(feature.id, feature.id);
  atlas.wideFine.push(feature.id, feature.id);
  p.features = planetWindow(p, { x: 0, y: 0, w: p.extent.width, h: p.extent.height })
    .features.map((item) => structuredClone(item));
  p.nodes = Object.fromEntries(Object.entries(atlas.nodes).map(([id, pair]) => [
    id, { ...projectCoordinate(pair[0] / 1e8, pair[1] / 1e8, body),
      geographic: { longitude: pair[0] / 1e8, latitude: pair[1] / 1e8 } },
  ]));
  archivePlanetEdits(p);
  assert.equal(atlas.wide.filter((id) => id === feature.id).length, 1);
  assert.equal(atlas.wideFine.filter((id) => id === feature.id).length, 1);
  assert.equal(atlas.nodeUse[feature.nodes[0]], 1);
  assert.equal(atlas.nodeUse[feature.nodes[1]], 1);
});
test('large atlases survive repeated projection windows and writebacks without drift or growth', () => {
  const p = createPlanet(), mercator = p.extensions.planet;
  for (let i = 0; i < 5000; i++) {
    const longitude = -169 + (i % 200) * 1.7,
      latitude = -70 + Math.floor(i / 200) * 5.5;
    addFeature(p, 'street', [
      projectCoordinate(longitude, latitude, mercator),
      projectCoordinate(longitude + 0.08, latitude + 0.03, mercator),
    ]);
  }
  archivePlanetEdits(p);
  const atlas = p.extensions.planetAtlas,
    initialNodes = structuredClone(atlas.nodes),
    originalPlanet = structuredClone(mercator);
  for (const editorProjection of ['north', 'mercator', 'south', 'mercator']) {
    const projection = { ...originalPlanet, editorProjection }, extent = planetExtent(projection),
      box = { x: 0, y: 0, w: extent.width, h: extent.height };
    const view = planetWindow(p, box, { projection });
    assert.equal(view.features.length, 5000);
    p.features = view.features.map((feature) => structuredClone(feature));
    p.nodes = structuredClone(view.nodes);
    p.extensions.planet = projection;
    archivePlanetEdits(p);
  }
  assert.equal(Object.keys(atlas.features).length, 5000);
  assert.equal(Object.keys(atlas.nodes).length, 10000);
  assert.deepEqual(atlas.nodes, initialNodes);
  assert.ok(Object.values(atlas.nodeUse).every((count) => count === 1));
});
test('multiple basemap writebacks preserve order visibility opacity and independent bounds', () => {
  const p = createPlanet(), body = p.extensions.planet;
  for (const [index, bounds] of [
    [-120, 30, -100, 45],
    [10, -15, 35, 10],
    [100, 25, 135, 50],
  ].entries()) {
    const a = projectCoordinate(bounds[0], bounds[3], body),
      b = projectCoordinate(bounds[2], bounds[1], body);
    p.references.push({
      id: `base-${index}`, kind: 'image', x: a.x, y: a.y,
      width: b.x - a.x, height: b.y - a.y,
      data: `data:image/png;base64,BASE-${index}`,
      opacity: 0.25 + index * 0.25, visible: index !== 1,
    });
  }
  archivePlanetEdits(p);
  const atlas = p.extensions.planetAtlas,
    originalBounds = Object.fromEntries(Object.entries(atlas.references)
      .map(([id, reference]) => [id, structuredClone(reference.geoBounds)]));
  atlas.referenceOrder = ['base-2', 'base-0', 'base-1'];
  for (let pass = 0; pass < 4; pass++) {
    const box = selectionBox({ longitude: -130, latitude: 55 }, { longitude: 145, latitude: -25 }, body),
      local = planetWindow(p, box, { local: true });
    local.extensions.planetOrigin = {
      planet: structuredClone(body), box, editMode: 'full-geometry',
      materializedReferenceIds: local.references.map((reference) => reference.sourceReferenceId || reference.id),
      referenceMaterializations: Object.fromEntries(local.references.map((reference) => [
        reference.id, {
          sourceReferenceId: reference.sourceReferenceId || reference.id,
          data: reference.data,
          geometry: Object.fromEntries(['x', 'y', 'width', 'height', 'rotation', 'shearX', 'shearY']
            .map((key) => [key, Number(reference[key]) || 0]).concat([
              ['flipX', !!reference.flipX], ['flipY', !!reference.flipY],
            ])),
        },
      ])),
    };
    replacePlanetArea(p, local, box);
  }
  assert.deepEqual(atlas.referenceOrder, ['base-2', 'base-0', 'base-1']);
  assert.equal(Object.keys(atlas.references).length, 3);
  for (let index = 0; index < 3; index++) {
    const reference = atlas.references[`base-${index}`];
    assert.deepEqual(reference.geoBounds, originalBounds[`base-${index}`]);
    assert.equal(reference.opacity, 0.25 + index * 0.25);
    assert.equal(reference.visible, index !== 1);
  }
});
test('rotated and sheared edited raster uses its local transformed geographic footprint', () => {
  const p = createPlanet(), body = p.extensions.planet;
  p.references.push({ id: 'editable', kind: 'image', x: 0, y: 0,
    width: p.extent.width, height: p.extent.height,
    data: 'data:image/png;base64,ORIGINAL' });
  archivePlanetEdits(p);
  const box = selectionBox({ longitude: 105, latitude: 42 }, { longitude: 125, latitude: 28 }, body),
    local = planetWindow(p, box, { local: true }), reference = local.references[0];
  Object.assign(reference, {
    data: 'data:image/png;base64,EDITED', x: box.w * 0.52, y: box.h * 0.48,
    width: box.w * 0.42, height: box.h * 0.28, rotation: 24, shearX: 0.18, shearY: -0.11,
  });
  delete reference.projectionMesh;
  local.extensions.planetOrigin = {
    planet: structuredClone(body), box, editMode: 'full-geometry',
    materializedReferenceIds: ['editable'],
    referenceMaterializations: {
      [reference.id]: {
        sourceReferenceId: 'editable', data: 'data:image/png;base64,BASELINE',
        geometry: { x: 0, y: 0, width: box.w, height: box.h,
          rotation: 0, shearX: 0, shearY: 0, flipX: false, flipY: false },
      },
    },
  };
  const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
    .map(([x, y]) => referencePoint(reference, x * reference.width, y * reference.height))
    .map((point) => geographicCoordinate({ x: point.x + box.x, y: point.y + box.y }, body));
  replacePlanetArea(p, local, box);
  const original=p.extensions.planetAtlas.references.editable;
  assert.equal(original.data,'data:image/png;base64,ORIGINAL','local transform must preserve the source outside its window');
  const patch=Object.values(p.extensions.planetAtlas.references).find(r=>r.id!=='editable');
  assert.ok(patch,'the transformed local raster is a separate patch');
  assert.equal(patch.sourceReferenceId, patch.id);
  assert.equal(original.geographicCutouts, undefined);
  const bounds = patch.geoBounds;
  assert.ok(Math.abs(bounds.west - Math.min(...corners.map((point) => point.longitude))) < 1e-7);
  assert.ok(Math.abs(bounds.east - Math.max(...corners.map((point) => point.longitude))) < 1e-7);
  assert.ok(Math.abs(bounds.south - Math.min(...corners.map((point) => point.latitude))) < 1e-7);
  assert.ok(Math.abs(bounds.north - Math.max(...corners.map((point) => point.latitude))) < 1e-7);
});
test('crop retains independent facility and exports clipped image source rectangle', () => {
  const p = createPlanet();
  const line = addFeature(p, 'rail', [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ]);
  const station = addFeature(p, 'rail_station', [{ x: 50, y: 50 }]);
  p.references.push({
    id: 'image',
    kind: 'image',
    data: 'data:image/png;base64,',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
  });
  const result = cropMap(p, { x: 25, y: 25, w: 50, h: 50 });
  const croppedStation=result.features.find((f) => f.category === 'rail_station');
  assert.ok(croppedStation);
  assert.equal(croppedStation.attachment,undefined);
  assert.deepEqual(result.references[0].crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.match(exportSVG(result, 500), /viewBox="0.25 0.25 0.5 0.5"/);
});
