import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { propertyView } from '../../src/editor/model/properties.js';
import { drawing } from '../../src/editor/render/render.js';
import { roadDrawingPreview } from '../../src/smart-roads/ui/drawing-preview.js';
import { drawingRoadProfile, roadProfile, applyRoadProfile } from '../../src/smart-roads/model/profile.js';
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { roadWidth } from '../../src/editor/render/road-width.js';

for (const category of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])
  for (const zoom of [10, 14, 16, 18]) {
    test(`${category} z${zoom}: new-road preview and final road have identical rendered widths`, () => {
      const project = createProject(),
        points = [
          { x: 100, y: 100 },
          { x: 1000, y: 100 },
        ];
      project.extensions.display.lodEnabled = false;
      const scale = 2 ** zoom / 156543.033928;
      const preview = roadDrawingPreview(project, category, points, null, scale, 0, scale);
      const committed = structuredClone(project);
      const f = addFeature(committed, category, points);
      connectSmartRoadCrossings(committed, f);
      const final = drawing(committed, {
        scale,
        layoutScale: scale,
        references: false,
        labels: true,
        background: false,
      });
      const widths = (s) => [...s.matchAll(/stroke-width="([^"]+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
      assert.deepEqual(widths(preview), widths(final));
    });
  }

test('drawing a smart road normalizes remembered road form before preview or commit', () => {
  const p = createProject();
  p.defaults.motorway = {
    smartRoad: { enabled: true, version: 1, mode: 'oneway', forwardWidth: 12, backwardWidth: 12, medianWidth: 5 },
  };
  const profile = drawingRoadProfile(p, 'motorway', 24);
  assert.equal(profile.mode, 'undivided');
  assert.equal(profile.version, 2);
});

for (const oneway of ['yes', '-1'])
  test(`ordinary ${oneway} direction memory does not change a smart road cross section`, () => {
    const p = createProject();
    p.defaults.primary = { properties: { oneway }, style: { widthM: 24 } };
    const source = addFeature(p, 'primary', [
      { x: 100, y: 200 },
      { x: 800, y: 200 },
    ]);
    const profile = source.extensions.smartRoad;
    assert.equal(propertyView(source).oneway, 'no');
    assert.equal(profile.mode, 'undivided');
    assert.equal(profile.forwardWidth, 12);
    assert.equal(profile.backwardWidth, 12);
  });

test('repeated main-width and median edits retain the physical median gap on saved paths', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', [
    { x: 0, y: 100 },
    { x: 500, y: 100 },
  ]);
  connectSmartRoadCrossings(p, f);
  for (const [width, gap] of [
    [12, 5],
    [8, 5],
    [16, 3],
    [7, 8],
    [12, 8],
  ]) {
    applyRoadProfile(p, f, {
      ...roadProfile(f),
      version: 2,
      mode: 'undivided',
      forwardWidth: width,
      backwardWidth: width,
      medianWidth: gap,
    });
    const children = p.features.filter(
      (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.role === 'main',
    );
    assert.equal(children.length, 2);
    const ys = children.map((g) => ({ y: p.nodes[g.nodes[0]].y, width: g.style.widthM })).sort((a, b) => a.y - b.y);
    assert.ok(Math.abs(ys[1].y - ys[0].y - (ys[0].width + ys[1].width) / 2 - gap) < 1e-7);
    const scene=deriveSmartProject(p);
    const rendered=children.map(child=>roadWidth(scene,scene.features.find(f=>f.id===child.id),1));
    assert.deepEqual(rendered,[width,width],'the renderer must use the updated cross-section offsets');
    assert.ok(Math.abs(ys[1].y-ys[0].y-(rendered[0]+rendered[1])/2-gap)<1e-7,'rendered median matches its physical gap at editing zoom');
  }
});

for (const mode of ['undivided', 'oneway'])
  test(`editing a legacy ${mode} main width leaves no obsolete path covering its median`, () => {
    const p = createProject();
    const f = addFeature(
      p,
      'primary',
      [
        { x: 100, y: 200 },
        { x: 500, y: 200 },
        { x: 800, y: 200 },
      ],
      {
        extensions: {
          smartRoad: { enabled: true, version: 1, mode, forwardWidth: 6, backwardWidth: 6, medianWidth: 5 },
        },
      },
    );
    connectSmartRoadCrossings(p, f);
    const old = p.features.find(
      (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.role === 'main',
    );
    const oldId = old.id;
    applyRoadProfile(p, f, { ...roadProfile(f), forwardWidth: 12, backwardWidth: 12 });
    const scene = deriveSmartProject(p),
      main = scene.features.filter(
        (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.role === 'main',
      );
    assert.equal(main.length, 2, 'the old center path must not remain as a third main path');
    assert.ok(
      main.some((g) => g.id === oldId),
      'reuse the saved member identity',
    );
    assert.equal(p.features.find((g) => g.id === oldId).extensions.smartPart.offset, 8.5);
    const ys = main.map((g) => scene.nodes[g.nodes[0]].y).sort((a, b) => a - b);
    assert.ok(Math.abs(ys[1] - ys[0] - 12 - 5) < 1e-7);
  });

test('upgrading a legacy main path retains independently moved member nodes', () => {
  const p = createProject();
  const f = addFeature(
    p,
    'primary',
    [
      { x: 100, y: 200 },
      { x: 500, y: 200 },
      { x: 800, y: 200 },
    ],
    {
      extensions: {
        smartRoad: { enabled: true, version: 1, mode: 'undivided', forwardWidth: 6, backwardWidth: 6, medianWidth: 5 },
      },
    },
  );
  connectSmartRoadCrossings(p, f);
  const child = p.features.find(
    (g) => g.extensions?.smartPart?.parent === f.id && g.extensions.smartPart.role === 'main',
  );
  const nodeId = child.nodes[1];
  p.nodes[nodeId].y += 40;
  const point = structuredClone(p.nodes[nodeId]);
  applyRoadProfile(p, f, { ...roadProfile(f), forwardWidth: 12, backwardWidth: 12 });
  assert.deepEqual(p.nodes[nodeId], point);
  assert.ok(child.nodes.includes(nodeId));
  assert.equal(child.extensions.smartPart.band, 'forward');
});
