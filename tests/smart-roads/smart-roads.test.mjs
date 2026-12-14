import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { setProperty } from "../../src/editor/model/properties.js";
import { crossSection } from "../../src/smart-roads/geometry/cross-section.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { roadProfile, smartRoadAllowed, rememberProfile, drawingRoadProfile, withMainRoadWidth } from "../../src/smart-roads/model/profile.js";
import { drawing } from "../../src/editor/render/render.js";

function road(p, points, profile = {}) {
  return addFeature(
    p,
    'primary',
    points.map(([x, y]) => ({ x, y })),
    {
      structure: 'ground',
      level: 0,
      extensions: {
        smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 10, medianWidth: 4, ...profile },
      },
    },
  );
}
test('smart profile defaults, eligibility and three physical modes', () => {
  const p = createProject(),
    f = road(p, [
      [0, 0],
      [100, 0],
    ]);
  assert.equal(smartRoadAllowed(p, 'primary'), true);
  assert.equal(smartRoadAllowed(p, 'primary_link'), false);
  p.extensions.display = { smartRoadAllTypes: true };
  assert.equal(smartRoadAllowed(p, 'primary_link'), false);
  for (const [mode, n] of [
    ['oneway', 1],
    ['undivided', 1],
    ['divided', 2],
  ]) {
    f.extensions.smartRoad.mode = mode;
    const bands = crossSection(p, f, 18).filter((b) => b.role === 'main');
    assert.equal(bands.length, n);
    if (mode === 'undivided') assert.equal(bands[0].direction, 'no');
  }
  f.extensions.smartRoad.forwardWidth = NaN;
  assert.ok(Number.isFinite(roadProfile(f).forwardWidth));
});

test('remembered smart-road widths use one main width per traffic mode', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 10 } },
  });
  rememberProfile(p, f);
  assert.deepEqual(p.defaults.primary.mainWidths, { twoway: 18 });
  assert.equal('roadModeWidths' in p.defaults.primary, false);
});

test('remembering an individual main width restores both paths with the same median', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 10 } },
  });
  rememberProfile(p, f);
  f.extensions.smartRoad = withMainRoadWidth({...roadProfile(f),medianWidth:6}, 12);
  rememberProfile(p, f);
  assert.deepEqual(p.defaults.primary.mainWidths, { twoway: 24 });
  const drawn = drawingRoadProfile(p, 'primary', 14);
  assert.equal(drawn.mode, 'undivided');
  assert.equal(drawn.forwardWidth, 12);
  assert.equal(drawn.backwardWidth, 12);
  assert.equal(drawn.medianWidth, 6);
});
test('drawing uses the remembered main width for the active traffic mode', () => {
  const p = createProject();
  p.defaults.primary = {
    smartRoadEnabled: true,
    smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 10 },
    mainWidths: { twoway: 30, oneway: 12 },
  };
  const divided = drawingRoadProfile(p, 'primary', 14);
  assert.equal(divided.forwardWidth + divided.backwardWidth, 30);
  const oneWayProject = structuredClone(p);
  oneWayProject.defaults.primary.smartRoad.mode = 'oneway';
  const oneWay = drawingRoadProfile(oneWayProject, 'primary', 14);
  assert.equal(oneWay.forwardWidth, 12);
});
test('carriageways and side roads respect object driving side and signed gap', () => {
  const p = createProject(),
    f = road(
      p,
      [
        [0, 0],
        [100, 0],
      ],
      { sideRight: true, sideGap: -1 },
    );
  // 通行侧是 tag 字段，必须走公共写入入口；直接改 properties 视图不会同步 tags，
  // 而渲染与断面读取已统一从 tags 取值。
  setProperty(f, 'driving_side', 'right');
  let bands = crossSection(p, f, 18);
  assert.equal(bands.find((b) => b.id === 'forward').offset, 6);
  assert.equal(bands.find((b) => b.id === 'side-Right').offset, 12);
  setProperty(f, 'driving_side', 'left');
  bands = crossSection(p, f, 18);
  assert.equal(bands.find((b) => b.id === 'forward').offset, -6);
  assert.equal(bands.find((b) => b.id === 'side-Right').direction, '-1');
});
test('derived geometry follows centreline without inflating the saved project', () => {
  const p = createProject(),
    f = road(
      p,
      [
        [0, 0],
        [100, 0],
      ],
      { sidewalkLeft: true, sideRight: true },
    );
  const saved = JSON.stringify(p),
    scene = deriveSmartProject(p, 0);
  assert.equal(JSON.stringify(p), saved);
  assert.ok(scene.features.length > 2);
  assert.equal(Object.keys(p.nodes).length, 2);
  assert.equal(deriveSmartProject(p, 0), scene);
  p.nodes[f.nodes[1]].y = 20;
  const updated = deriveSmartProject(p, 1);
  assert.notEqual(updated, scene);
  assert.notDeepEqual(updated.nodes[updated.features[0].nodes[1]], scene.nodes[scene.features[0].nodes[1]]);
  const restored = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.features[0].extensions.smartRoad.enabled, true);
  assert.doesNotThrow(() => drawing(restored, { scale: 2 }));
});
