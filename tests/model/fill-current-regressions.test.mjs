import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { findSnap, commitSnap } from '../../src/editor/geometry/geometry.js';
import { roadDrawingPreview, continuationPreviewProject } from '../../src/smart-roads/ui/drawing-preview.js';
import { saveObjectAsLayer } from '../../src/editor/model/project-layers.js';
import {
  maintainAdministrativeBoundaries,
  setAdminRelation,
  administrativeProblems,
  boundaryCategory,
  adminBoundaries,
  mergeAdministrativeDegreeTwo,
  remapAdministrativeSelection,
} from '../../src/editor/model/administrative-boundaries.js';
import { drawing } from '../../src/editor/render/render.js';
import * as water from '../../src/editor/geometry/water-surfaces.js';
import { moveNodes } from '../../src/editor/geometry/node-edit.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { polygon, clip, area } from '../../src/editor/fill/geometry.js';

test('saved Haiyi Road site excludes every existing building when using its saved cluster gap', {
  skip: !process.env.OFMP_FILL_REGRESSION_PROJECT,
}, async () => {
  const project = JSON.parse(await readFile(process.env.OFMP_FILL_REGRESSION_PROJECT, 'utf8'));
  const snapshot = fillSnapshot(project, 1, 1);
  const land = 'a2c5d103-53cb-4cce-91af-4e74eaa5ed10';
  const overlapBuilding = '70ed2828-510d-4daa-98f0-80eefff21168';
  assert.ok(snapshot.features.some((f) => f.id === overlapBuilding && f.role === 'building'));
  snapshot.features = snapshot.features.filter((f) => f.id !== land);
  const result = await executeFill({ snapshot, revision: 1, mode: 'land', point: { x: 15515, y: 7930 }, options: project.extensions.smartFill.land });
  assert.ok(result.area > 10000);
  const buildings = snapshot.features.filter((f) => f.role === 'building' && f.rings[0].some((p) => p.x > 15400 && p.x < 15650 && p.y > 7820 && p.y < 8080));
  const output = [polygon(result.rings)];
  for (const building of buildings) assert.ok(area(clip.intersection(output, [polygon(building.rings)])) < 0.01, building.id);
});

for (const origin of [false, true])
  test('canvas frame snaps without an object, including local planet editing ' + origin, () => {
    const p = createProject();
    p.extent = { width: 400, height: 300 };
    if (origin)
      p.extensions.planetOrigin = { box: { x: 100, y: 100, w: 400, h: 300 }, planet: { editorProjection: 'mercator' } };
    const q = findSnap(
      p,
      { x: 2, y: 145 },
      { source: { category: 'street', geometry: 'line', level: 0 }, tolerance: 5 },
    );
    assert.equal(q.x, 0);
    assert.equal(q.y, 145);
    assert.equal(q.kind, 'canvas');
    assert.equal(findSnap(p, { x: 2, y: 145 }, { enabled: false }).x, 2);
  });
for (const id of ['rail', 'river', 'park', 'water', 'building'])
  test('live production appearance exists for ' + id, () => {
    const p = createProject();
    p.extensions.display.lodEnabled = false;
    const pts = [
      { x: 20, y: 20 },
      { x: 120, y: 20 },
      { x: 120, y: 120 },
    ];
    const svg = roadDrawingPreview(p, id, pts, null, 2, 1, 2);
    assert.match(svg, /data-id=/);
    assert.match(svg, /data-smart-preview=/);
  });
for (const [kind, paint] of [['custom_polygon', 'fill'], ['custom_line', 'stroke']])
test('a saved ' + kind + ' layer paints its style while drawing and continuing', () => {
  const p = createProject();
  const points = [{ x: 20, y: 20 }, { x: 120, y: 20 }, { x: 120, y: 120 }];
  const feature = addFeature(p, kind, points, { style: { color: '#ab1234', ...(kind === 'custom_line' ? { widthPx: 4 } : {}) } });
  const { layer } = saveObjectAsLayer(p, feature, { group: '自定义', name: '自定义测试图层' });
  const expected = new RegExp(paint + '="#ab1234"');
  assert.match(roadDrawingPreview(p, layer.id, points, null, 2), expected);
  const extension = [points.at(-1), { x: 20, y: 120 }];
  assert.match(roadDrawingPreview(p, layer.id, extension, { id: feature.id }, 2), expected);
});
test('smart design nodes cannot share identity with an unrelated road after repeated endpoint drawing', () => {
  const p = createProject(),
    road = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  const source = { category: 'primary', geometry: 'line', level: 0, extensions: { smartRoad: { enabled: true } } };
  const q = commitSnap(p, { x: 50, y: 0, targetId: road.id, kind: 'segment' }, source);
  assert.equal(q.id, undefined, 'smart design centre attached to the target topology');
  const smart = addFeature(p, 'primary', [q, { x: 50, y: 100 }], {
    extensions: { smartRoad: { enabled: true, forwardWidth: 5, backwardWidth: 5, median: 2 } },
  });
  const q2 = commitSnap(p, { x: 50, y: 0, targetId: smart.id, nodeId: smart.nodes[0], kind: 'node' }, source);
  assert.equal(q2.id, undefined);
  p.nodes[smart.nodes[0]].x += 20;
  assert.deepEqual(
    road.nodes.map((id) => p.nodes[id]),
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  );
});
test('degree-two administrative joins choose relations that preserve the most complete regions', () => {
  const p = createProject(),
    cat = boundaryCategory(8),
    a = addFeature(p, cat, [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
    ]),
    b = addFeature(p, cat, [
      { x: 40, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]),
    rest = addFeature(p, cat, [
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: 0, y: 0 },
    ]),
    place = addFeature(p, 'label_suburb', [{ x: 50, y: 50 }], { name: 'region' });
  for (const f of [a, b, rest]) setAdminRelation(p, place, f, true);
  maintainAdministrativeBoundaries(p);
  assert.equal(p.features.filter((f) => f.category === cat).length, 1);
  assert.equal(administrativeProblems(p, place).length, 0);
});
test('ground casing fusion survives interleaving buildings at another height', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  addFeature(
    p,
    'primary',
    [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ],
    { level: 0, extensions: { smartRoad: { enabled: false } } },
  );
  addFeature(
    p,
    'building',
    [
      { x: 200, y: 200 },
      { x: 230, y: 200 },
      { x: 230, y: 230 },
    ],
    { level: 1 },
  );
  addFeature(
    p,
    'secondary',
    [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ],
    { level: 2, extensions: { smartRoad: { enabled: false } } },
  );
  const svg = drawing(p, { scale: 2, labels: false });
  const casings = [...svg.matchAll(/<g data-casing="[^"]+"[^>]*>/g)].map((x) => x[0]);
  assert.equal(casings.length, 2);
  assert.equal(
    (svg.match(/data-ground-casings="true" mask="url\(#ground-casing-fusion\)"/g) || []).length,
    2,
    'ground casings were separated by a non-road paint plane',
  );
});
test('island drag repaint includes positive water and other subtraction islands', () => {
  const p = createProject(),
    island = addFeature(p, 'island', [
      { x: 20, y: 20 },
      { x: 40, y: 20 },
      { x: 40, y: 40 },
    ]),
    sea = addFeature(p, 'sea', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  assert.ok(water.waterDragDependencies(p, [island]).includes(sea));
});
test('legacy shared design node is isolated even with shared-node movement enabled', () => {
  const p = createProject(),
    road = addFeature(p, 'street', [
      { x: 0, y: 20 },
      { x: 100, y: 20 },
    ]),
    smart = addFeature(
      p,
      'primary',
      [
        { id: road.nodes[0], x: 0, y: 20 },
        { x: 0, y: 100 },
      ],
      { extensions: { smartRoad: { enabled: true, forwardWidth: 5, backwardWidth: 5 } } },
    );
  moveNodes(p, smart, [smart.nodes[0]], { x: 5, y: 5 }, { shared: true });
  assert.deepEqual(p.nodes[road.nodes[0]], { x: 0, y: 20 });
  assert.notEqual(smart.nodes[0], road.nodes[0]);
});

test('ground fusion allocates its mask only for the rendered viewport', () => {
  const p = createProject();
  p.extent = { width: 30000, height: 20000 };
  p.extensions.display.lodEnabled = false;
  addFeature(
    p,
    'primary',
    [
      { x: 100, y: 200 },
      { x: 500, y: 200 },
    ],
    { level: 0, extensions: { smartRoad: { enabled: false } } },
  );
  addFeature(
    p,
    'building',
    [
      { x: 150, y: 50 },
      { x: 180, y: 50 },
      { x: 180, y: 80 },
    ],
    { level: 1 },
  );
  addFeature(
    p,
    'secondary',
    [
      { x: 300, y: 50 },
      { x: 300, y: 350 },
    ],
    { level: 2, extensions: { smartRoad: { enabled: false } } },
  );
  const svg = drawing(p, { scale: 3, labels: false, viewport: { x: 0, y: 0, w: 600, h: 400 } }),
    mask = svg.match(/<mask id="ground-casing-fusion"[^>]*>/)?.[0];
  assert.ok(mask);
  assert.match(mask, /width="600"/);
  assert.match(mask, /height="400"/);
});

test('administrative degree-two merge preserves competing closed relations and remaps selection', () => {
  const p = createProject(),
    cat = boundaryCategory(8),
    a = addFeature(p, cat, [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
    ]),
    b = addFeature(p, cat, [
      { x: 30, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]),
    rest = addFeature(p, cat, [
      { x: 100, y: 100 },
      { x: 0, y: 100 },
      { x: 0, y: 0 },
    ]),
    one = addFeature(p, 'label_suburb', [{ x: 40, y: 40 }]),
    two = addFeature(p, 'label_suburb', [{ x: 60, y: 60 }]);
  for (const f of [a, b, rest]) setAdminRelation(p, one, f, true);
  for (const f of [b, rest]) setAdminRelation(p, two, f, true);
  const result = mergeAdministrativeDegreeTwo(p);
  assert.equal(administrativeProblems(p, one).length, 0);
  assert.deepEqual(administrativeProblems(p, two).map(issue => issue.code), ['admin-open-ring']);
  const ids = remapAdministrativeSelection([a.id, b.id, rest.id], result);
  assert.equal(ids.length, 2);
  assert.ok(ids.includes(a.id));
  assert.deepEqual(adminBoundaries(p, two).map(feature => feature.id), ids.filter(id => id !== a.id));
});

for (const category of ['rail', 'river', 'park', 'water', 'building'])
  for (const atStart of [false, true])
    test('continued non-road preview keeps complete source geometry and holes ' + category + ' ' + atStart, () => {
      const p = createProject(),
        f = addFeature(p, category, [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
          { x: 200, y: 200 },
        ]);
      if (f.geometry === 'polygon') {
        f.openPath = true;
        f.holes = [['h1', 'h2', 'h3']];
        Object.assign(p.nodes, { h1: { x: 150, y: 120 }, h2: { x: 170, y: 120 }, h3: { x: 170, y: 140 } });
      }
      const original = structuredClone(f.nodes.map((id) => p.nodes[id])),
        endpoint = p.nodes[f.nodes[atStart ? 0 : f.nodes.length - 1]],
        preview = continuationPreviewProject(p, f, category, [endpoint, { x: 80, y: 250 }], atStart),
        result = preview.features.find((g) => g.id === f.id),
        pts = result.nodes.map((id) => preview.nodes[id]);
      assert.deepEqual(atStart ? pts.slice(1) : pts.slice(0, -1), original);
      assert.deepEqual(result.holes, f.holes);
      for (const id of f.holes?.flat() || []) assert.deepEqual(preview.nodes[id], p.nodes[id]);
    });
