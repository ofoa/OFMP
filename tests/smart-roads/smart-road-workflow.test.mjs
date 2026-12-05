import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { crossSection } from "../../src/smart-roads/geometry/cross-section.js";
import { roadProfile, changeRoadMode, applyRoadProfile, withMainRoadWidth } from "../../src/smart-roads/model/profile.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { nearestCrossing } from "../../src/editor/model/crossing-location.js";
import { setLineOverlap, lineRelation } from "../../src/editor/model/line-overlaps.js";
import { drawing } from "../../src/editor/render/render.js";

const line = (p, coordinates, category = 'primary', extra = {}) =>
  addFeature(
    p,
    category,
    coordinates.map(([x, y]) => ({ x, y })),
    { level: 0, structure: 'ground', ...extra },
  );
function crossing() {
  const p = createProject();
  const a = line(p, [
      [0, 300],
      [600, 300],
    ]),
    b = line(p, [
      [300, 0],
      [300, 600],
    ]);
  return { p, a, b };
}

test('removed greenery options cannot create bands and main width keeps the smart road undivided', () => {
  const { p, a } = crossing();
  let profile = roadProfile(a, 14);
  assert.equal(profile.medianGreen, undefined);
  assert.equal(profile.sideGreen, undefined);
  profile = { ...profile, sideRight: true, sideGap: 6 };
  applyRoadProfile(p, a, profile);
  assert.ok(!crossSection(p, a, 14).some((b) => b.id === 'side-gap-Right'));
  const single = withMainRoadWidth(profile,12);
  applyRoadProfile(p, a, single);
  assert.equal(a.extensions.smartRoad.mode, 'undivided');
  assert.equal(a.extensions.smartRoad.enabled, true);
  assert.equal(a.style.widthM, 24);
  assert.equal(propertyView(a).oneway, 'no');
});

test('a frontage section is stored on its source road without detaching a rendered band', () => {
  const { p, a } = crossing();
  applyRoadProfile(p, a, { ...roadProfile(a), mode: 'divided', sideRight: true });
  const before = JSON.stringify(p);
  a.extensions.smartRoadSections = [{ id: 'section', side: 'right', enabled: false, from: 0.35, to: 0.65 }];
  const scene = deriveSmartProject(p);
  const frontages = scene.features.filter(
    (f) => f.extensions?.smartPart?.parent === a.id && f.extensions.smartPart.band === 'side-Right',
  );
  assert.equal(p.features.length, 2, 'a display component is never copied into the saved project');
  assert.equal(
    p.features.some((feature) => feature.extensions?.ordinaryRoad),
    false,
  );
  assert.equal(frontages.length, 2, 'the disabled middle range leaves two linked frontage sections');
  assert.ok(
    frontages.every((feature) => feature.nodes.length > 2),
    'each exposed end merges tangentially into its main road',
  );
  const sourceAfterProfile = JSON.parse(before);
  sourceAfterProfile.features.find((feature) => feature.id === a.id).extensions.smartRoadSections = [
    { id: 'section', side: 'right', enabled: false, from: 0.35, to: 0.65 },
  ];
  assert.equal(JSON.stringify(p), JSON.stringify(sourceAfterProfile));
});

test('saved local crossing records are ignored by the height-only runtime', () => {
  const p = createProject();
  const a = line(p, [
    [0, 100],
    [1000, 100],
  ]);
  const b = line(p, [
    [200, 0],
    [200, 200],
    [800, 200],
    [800, 0],
  ]);
  const first = nearestCrossing(p, a, b, { x: 200, y: 100 }),
    last = nearestCrossing(p, a, b, { x: 800, y: 100 });
  setLineOverlap(p, a.id, b.id, false, first);
  setLineOverlap(p, b.id, a.id, false, last);
  const saved = JSON.stringify(p);
  const scene = deriveSmartProject(p);
  assert.equal(scene.extensions.lineOverlaps.length, 0);
  assert.equal(
    scene.features.some((feature) => feature.id.includes(':crossing:')),
    false,
  );
  assert.equal(JSON.stringify(p), saved);
  assert.equal(lineRelation(p, a.id, b.id, first).above, a.id);
  assert.equal(lineRelation(p, a.id, b.id, last).above, b.id);
  assert.doesNotThrow(() => drawing(p, { scale: 1 }));
});
