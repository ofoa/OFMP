import { createProject } from "../fixtures/ordinary-project.mjs";
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
globalThis.crypto ??= webcrypto;
const {  addFeature, validateProject, removeFeature, categories } =
  await import("../../src/editor/model/model.js");
const { VectorTileCache, SpatialTiles, labelLayout } = await import("../../src/editor/render/tiles.js");
const { textCollides } = await import('../../src/editor/render/text-collision.js');
const { settings, osmZoom, ZoomLevels } = await import("../../src/editor/state/settings.js");
const { createSideRoads, offsetPolyline } = await import("../../src/editor/geometry/side-roads.js");
const { addBridgeSpan, setStructureSpan, spanNodes } = await import("../../src/editor/geometry/bridges.js");
const { disconnectLineAt, insertAt, splitLineAt, mergeLines } = await import("../../src/editor/geometry/geometry.js");
const { rememberDefaults, reverseDirection, propertyView, setProperty } = await import("../../src/editor/model/properties.js");
const { drawing } = await import("../../src/editor/render/render.js");
const { layerNumberFromTiming } = await import("../../src/editor/ui/layer-picker.js");

test('numeric layer selection uses timing to choose a sliding two-digit number', () => {
  let state = layerNumberFromTiming(null, '1', 1000, 50);
  state = layerNumberFromTiming(state, '4', 1200, 50);
  assert.equal(state.number, 14);
  state = layerNumberFromTiming(state, '2', 1600, 50);
  assert.equal(state.number, 2, 'a slower second gap starts a new number');
  state = layerNumberFromTiming(state, '3', 1700, 50);
  assert.equal(state.number, 23);
  state = layerNumberFromTiming(state, '9', 1800, 30);
  assert.equal(state.number, 9, 'an out-of-range pair starts a new number');
});
const { intersectsBox, overlaps } = await import("../../src/editor/geometry/line-math.js");
const { scaleMarkup } = await import("../../src/editor/ui/editor-ui.js");
const { AutosaveController } = await import("../../src/editor/state/autosave.js");
const { createStorage } = await import("../../electron/storage.cjs");
const pts = (...a) => a.map(([x, y]) => ({ x, y }));
const road = () => {
  const p = createProject(),
    f = addFeature(p, 'primary', pts([0, 0], [1000, 0]), { style: { widthM: 30 } });
  return { p, f };
};
test('wheel cache keeps only the current layout so a dense map cannot retain old zoom scenes', () => {
  const { p } = road(),
    zoom = new ZoomLevels(1),
    cache = new VectorTileCache();
  const first = cache.layout(p, 0, zoom.layoutScale);
  for (let n = 0; n < 2; n++) {
    zoom.step(1);
    assert.equal(cache.layout(p, 0, zoom.layoutScale), first);
    cache.query(first, { x: 100 * n, y: -100, w: 200, h: 200 });
  }
  assert.equal(cache.stats.builds, 1);
  zoom.step(1);
  assert.equal(zoom.scale, 2);
  const detailed = cache.layout(p, 0, zoom.layoutScale);
  assert.notEqual(detailed, first);
  assert.equal(cache.stats.builds, 2);
  for (let n = 0; n < 3; n++) zoom.step(-1);
  assert.notEqual(cache.layout(p, 0, zoom.layoutScale), first);
  assert.equal(cache.stats.builds, 3);
  assert.equal(cache.levels.size, 1);
  addFeature(p, 'street', pts([250, -50], [250, 50]));
  assert.notEqual(cache.layout(p, 1, zoom.layoutScale), first);
  assert.equal(cache.stats.builds, 4);
});
test('disconnecting a road makes both newly exposed ends flat', () => {
  const p = createProject();
  const f = addFeature(p, 'street', pts([0, 0], [50, 0], [100, 0]));
  const [, other] = disconnectLineAt(p, f, f.nodes[1]);
  assert.equal(f.style.endCap, 'butt');
  assert.equal(other.style.startCap, 'butt');
  assert.notEqual(f.nodes.at(-1), other.nodes[0]);
});
test('tile queries cross boundaries and large sparse worlds without scanning empty cells', () => {
  const tiles = new SpatialTiles(512);
  tiles.insert('local', { x: 500, y: 0, x2: 600, y2: 10 });
  tiles.insert('continental', { x: 0, y: 0, x2: 1e9, y2: 1e9 });
  assert.deepEqual(new Set(tiles.query({ x: 512, y: 0, x2: 515, y2: 5 })), new Set(['local', 'continental']));
  assert.equal(tiles.query({ x: 0, y: 0, x2: 1e9, y2: 1e9 }).length, 2);
});
test('LOD hides minor roads and arrows, with per-category override', () => {
  const { p, f } = road(),
    minor = addFeature(p, 'service', pts([0, 100], [1000, 100])),
    cache = new VectorTileCache(),
    s = 2 ** 10 / 156543.033928;
  let entry = cache.layout(p, 0, s);
  assert.ok(entry.features.includes(f));
  assert.ok(!entry.features.includes(minor));
  assert.ok(!cache.query(entry).marks.some((m) => m.kind === 'arrow'));
  p.extensions.display = { minZoom: { service: 8 } };
  assert.ok(cache.layout(p, 1, s).features.includes(minor));
  p.extensions.display.lodEnabled = false;
  assert.equal(cache.layout(p, 2, s).features.length, 2);
});
test('labels follow line orientation and lower-priority place names yield on collision', () => {
  const { p, f } = road();
  // Isolate collision priority from the city's separately tested z14 stop.
  p.extensions.display.maxZoom.label_city=24;p.styles.label_city.label.maxZoom=24;
  f.name = '中央大道';
  p.styles.primary.label.spacingPx = 200;
  const marks = labelLayout(p, p.features, 1);
  assert.equal(marks.length, 5);
  assert.ok(marks.every((m) => m.kind === 'line' && m.points.every((q) => q.y === 0)));
  const a = addFeature(p, 'label_city', pts([200, 200]), {
      name: '都市',
      properties: { place: 'city' },
      label: { priority: 100, position: 'below' },
    }),
    b = addFeature(p, 'label_village', pts([200, 200]), { name: '小村', label: { priority: 10, position: 'below' } });
  const placed = labelLayout(p, [b, a], 1);
  assert.deepEqual(
    placed.map((m) => m.id),
    [a.id],
  );
  assert.ok(!labelLayout(p, [a, b], 2 ** 7 / 156543.033928).some((m) => m.id === b.id));
  const automatic = labelLayout(p, [a, { ...b, label: { priority: 50 } }], 1);
  assert.deepEqual(automatic.map((m) => m.id), [a.id]);
});
test('place labels use cartographic priority and road names keep compact metrics', () => {
  const { p, f } = road();
  f.name = '中央大道';
  const city = addFeature(p, 'label_city', pts([420, 0]), {
    name: '中心城市',
    properties: { place: 'city' },
    label: { priority: 100 },
  });
  p.extensions.display = { lodEnabled: false };
  const roadMark = labelLayout(p, [f], 1)[0];
  assert.equal(roadMark.size, p.styles.street.label.sizePx, 'road names use the active style-file label size');
  const labels = labelLayout(p, [f, city], 1);
  assert.ok(labels.some((m) => m.id === city.id), 'higher-priority place label is rendered');
  const cityMark = labels.find((m) => m.id === city.id);
  assert.ok(labels.filter((m) => m.id === f.id).every((m) => !textCollides(m, cityMark)),
    'road glyphs must yield to higher-priority place glyphs; empty bounding-box corners are not obstacles');
});
test('partial tunnels replace only the selected bridge interval and survive split/merge', () => {
  const { p, f } = road();
  addBridgeSpan(p, f, { x: 100, y: 0 }, { x: 900, y: 0 });
  addBridgeSpan(p, f, { x: 300, y: 0 }, { x: 700, y: 0 }, 'tunnel');
  assert.deepEqual(
    f.spans.map((s) => [s.kind, ...[spanNodes(f, s)[0], spanNodes(f, s).at(-1)].map((id) => p.nodes[id].x)]),
    [
      ['bridge', 100, 300],
      ['tunnel', 300, 700],
      ['bridge', 700, 900],
    ],
  );
  const middle = insertAt(p, f, { x: 500, y: 0 }),
    other = splitLineAt(p, f, middle);
  mergeLines(p, f, other);
  assert.equal(f.spans.filter((s) => s.kind === 'tunnel').length, 2);
  const target = f.spans.find((s) => s.kind === 'tunnel');
  f.spans = f.spans.filter((s) => s !== target);
  assert.equal(f.spans.filter((s) => s.kind === 'tunnel').length, 1);
  validateProject(structuredClone(p));
  assert.match(drawing(p), /data-tunnel=/);
});
test('setting a ground interval cuts only that interval out of a whole bridge', () => {
  const { p, f } = road();
  f.structure = 'bridge';
  f.level = 2;
  f.spans = [];
  setStructureSpan(p, f, { x: 300, y: 0 }, { x: 700, y: 0 }, 'ground');
  assert.equal(f.structure, 'ground');
  assert.deepEqual(
    f.spans.map((span) => [span.kind, span.level, p.nodes[span.from].x, p.nodes[span.to].x]),
    [
      ['bridge', 2, 0, 300],
      ['ground', 0, 300, 700],
      ['bridge', 2, 700, 1000],
    ],
  );
});
test('side roads honor signed edge gaps, width, level, handedness and physical direction', () => {
  for (const gap of [-1, 0, 1]) {
    const { p, f } = road();
    const roads = createSideRoads(p, f, { width: 8, gap, level: 2, side: 'both' });
    assert.deepEqual(
      roads.map((g) => p.nodes[g.nodes[0]].y),
      [19 + gap, -19 - gap],
    );
    assert.deepEqual(
      roads.map((g) => propertyView(g).oneway),
      ['yes', '-1'],
    );
    assert.ok(roads.every((g) => g.level === 2 && g.style.widthM === 8 && !g.nodes.some((n) => f.nodes.includes(n))));
    validateProject(p);
  }
  const { p, f } = road();
  const g = createSideRoads(p, f, { side: 'left', drivingSide: 'left' })[0];
  assert.equal(propertyView(g).oneway, 'yes');
  assert.deepEqual(offsetPolyline(pts([0, 0], [100, 0], [100, 100]), 10), pts([0, 10], [90, 10], [90, 100]));
  assert.ok(
    offsetPolyline(pts([0, 0], [100, 0], [0, 1]), 10).every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)),
  );
});
test('former stations remain independent while tracks are edited, split and merged', () => {
  const p=createProject(), line=addFeature(p,'metro',pts([0,0],[100,0])), station=addFeature(p,'metro_station',pts([25,3]));
  p.nodes[line.nodes[1]].y=100;
  reverseDirection(line);
  const id=insertAt(p,line,{x:50,y:50}), other=splitLineAt(p,line,id);
  mergeLines(p,line,other);
  removeFeature(p,line.id);
  assert.deepEqual(p.nodes[station.nodes[0]],{x:25,y:3});
  assert.equal(station.attachment,undefined);
  validateProject(p);
});
test('per-type defaults preserve explicit direction unset and do not copy names', () => {
  const { p, f } = road();
  setProperty(f, 'oneway', '');
  setProperty(f, 'lanes', 3);
  f.name = '不应复制';
  f.style.endCap = 'butt';
  rememberDefaults(p, f, 'oneway');
  const next = addFeature(p, 'primary', pts([0, 10], [1000, 10]));
  assert.equal(propertyView(next).oneway, '');
  assert.equal(propertyView(next).lanes, 3);
  assert.equal(next.name, '');
  assert.equal(next.style.endCap, p.styles.primary.endCap || 'round');
  assert.equal(propertyView(addFeature(p, 'street', pts([0, 20], [100, 20]))).oneway, 'no');
  validateProject(structuredClone(p));
});
test('catalog provides unique presets, buildings, footbridges, trees and arbitrary OSM tags', () => {
  assert.equal(new Set(categories.map((c) => c.id)).size, categories.length);
  for (const id of ['footbridge', 'tree', 'sea', 'custom_point', 'custom_line', 'custom_polygon'])
    assert.ok(categories.some((c) => c.id === id));
  assert.ok(categories.filter((c) => c.group === '建筑').length >= 10);
  const p = createProject(),
    f = addFeature(p, 'custom_polygon', pts([0, 0], [10, 0], [0, 10]), { tags: { 'future:tag': 'retained' } });
  assert.deepEqual(validateProject(structuredClone(p)).features[0].tags, f.tags);
});
test('box selection catches line crossing and enclosing polygon even with no vertices inside', () => {
  const box = { x: 40, y: 40, x2: 60, y2: 60 };
  assert.ok(intersectsBox(pts([0, 50], [100, 50]), box));
  assert.ok(intersectsBox(pts([0, 0], [100, 0], [100, 100], [0, 100]), box, true));
  assert.ok(!intersectsBox(pts([0, 0], [100, 0]), box));
});
test('shared scale has metric above and imperial below one subdivided baseline', () => {
  assert.match(scaleMarkup(2), /ft/);
  assert.match(scaleMarkup(0.02), /mi/);
  assert.match(scaleMarkup(0.02), /km/);
  assert.equal((scaleMarkup(2).match(/stroke-width="5"/g) || []).length, 1);
  assert.match(scaleMarkup(2), /y="10"/);
  assert.match(scaleMarkup(2), /y="48"/);
});
test('autosave defaults to 5 minutes, reconfigures timer, skips unchanged and retries failures', async () => {
  let p = createProject(),
    revision = 0,
    interval,
    cleared = 0,
    saves = 0,
    fail = true;
  const statuses = [];
  const autosave = new AutosaveController({
    getProject: () => p,
    getRevision: () => revision,
    timers: {
      setInterval: (fn, ms) => {
        interval = ms;
        return 1;
      },
      clearInterval: () => cleared++,
    },
    save: async () => {
      saves++;
      if (fail) throw Error('disk');
      return { savedToProject: true };
    },
    onStatus: (s) => statuses.push(s),
  });
  autosave.configure();
  assert.equal(interval, 300000);
  await autosave.tick();
  assert.equal(statuses[0].ok, false);
  fail = false;
  await autosave.tick();
  await autosave.tick();
  assert.equal(saves, 2);
  revision++;
  await autosave.tick();
  assert.equal(saves, 3);
  p.extensions.display = { autosaveMinutes: 2 };
  autosave.configure();
  assert.equal(interval, 120000);
  assert.equal(cleared, 1);
  p.extensions.display.autosaveEnabled = false;
  autosave.configure();
  revision++;
  await autosave.tick();
  assert.equal(saves, 3);
  autosave.dispose();
});
test('desktop autosave atomically updates known projects and keeps recoverable unnamed projects', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ofmp-storage-'));
  try {
    const storage = createStorage(path.join(dir, 'recovery')),
      p = createProject(),
      file = path.join(dir, 'saved.ofmp');
    await storage.remember(JSON.stringify(p), file);
    p.name = '自动保存';
    await storage.autosave(JSON.stringify(p));
    assert.equal(JSON.parse(await readFile(file, 'utf8')).name, p.name);
    assert.equal(JSON.parse((await storage.recover()).data).name, p.name);
    assert.ok(!(await readdir(dir)).some((n) => n.endsWith('.tmp')));
    const other = createProject();
    await storage.autosave(JSON.stringify(other));
    assert.equal((await readdir(path.join(dir, 'recovery'))).filter((n) => n.endsWith('.ofmp')).length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('autosave remembers paths after restart and cannot overwrite a different project', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ofmp-restart-'));
  try {
    const directory = path.join(dir, 'recovery'),
      file = path.join(dir, 'project.ofmp'),
      p = createProject();
    await createStorage(directory).saveProject(JSON.stringify(p), file);
    const restarted = createStorage(directory);
    p.name = '重启后保存';
    assert.equal((await restarted.autosave(JSON.stringify(p))).savedToProject, true);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).name, p.name);
    const replacement = createProject();
    await writeFile(file, JSON.stringify(replacement));
    p.name = '不能覆盖其他项目';
    assert.equal((await restarted.autosave(JSON.stringify(p))).savedToProject, false);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).id, replacement.id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('manual save arriving after autosave wins even when recovery I/O is still pending', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ofmp-order-'));
  try {
    const storage = createStorage(path.join(dir, 'recovery')),
      file = path.join(dir, 'project.ofmp'),
      p = createProject();
    await storage.saveProject(JSON.stringify(p), file);
    const auto = storage.autosave(JSON.stringify({ ...p, name: '旧自动保存' }));
    const manual = storage.saveProject(JSON.stringify({ ...p, name: '最新手动保存' }), file);
    await Promise.all([auto, manual]);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).name, '最新手动保存');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('保存写回已知项目路径，目标被其他项目替换时拒绝覆盖', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ofmp-save-existing-'));
  try {
    const storage = createStorage(path.join(dir, 'recovery'));
    const file = path.join(dir, 'project.ofmp');
    const project = createProject();
    assert.equal(await storage.saveExisting(JSON.stringify(project)), null);
    await storage.saveProject(JSON.stringify(project), file);
    project.name = '保存到原路径';
    assert.equal(await storage.saveExisting(JSON.stringify(project)), file);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).name, project.name);
    const replacement = createProject();
    await writeFile(file, JSON.stringify(replacement));
    await assert.rejects(storage.saveExisting(JSON.stringify(project)),
      /目标文件已被其他项目替换/);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).id, replacement.id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
