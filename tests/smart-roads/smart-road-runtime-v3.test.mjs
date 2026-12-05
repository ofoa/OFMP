import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject } from "../../src/editor/model/model.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { displayCarriageways } from "../../src/smart-roads/model/display-carriageways.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { crossingLocations } from "../../src/editor/model/crossing-location.js";
import { overlapBatches, setLineOverlap } from "../../src/editor/model/line-overlaps.js";
import { setPartOverride } from "../../src/smart-roads/model/part-overrides.js";
import { detachJunctionPath, detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { removeRoadStructureSpan } from "../../src/smart-roads/model/structure-edit.js";
import { setWholeStructure } from "../../src/editor/geometry/structures.js";
import { applyRoadProfile, roadProfile } from "../../src/smart-roads/model/profile.js";
import { arrowLayout, drawing } from "../../src/editor/render/render.js";
import { moveObjects } from "../../src/editor/geometry/object-edit.js";

globalThis.crypto ??= webcrypto;

function smartRoad(project, category, points, profile = {}) {
  return addFeature(project, category, points, {
    extensions: {
      smartRoad: {
        enabled: true,
        mode: 'divided',
        forwardWidth: 9,
        backwardWidth: 9,
        medianWidth: 3,
        ...profile,
      },
    },
  });
}

test('v3 keeps divided carriageways physical while the user has disabled overview rendering', () => {
  const project = createProject();
  project.extensions.display = { lodEnabled: false };
  smartRoad(project, 'primary', [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]);
  const scene = deriveSmartProject(project, 1);
  assert.equal(displayCarriageways(scene, 0.001), scene, 'LOD disabled means no synthetic merged road is substituted');
});

test('v3 preserves ground frontage, local frontage transitions, and source data through overview rendering', () => {
  const project = createProject();
  const road = smartRoad(
    project,
    'trunk',
    [
      { x: 0, y: 0 },
      { x: 90, y: 30 },
      { x: 190, y: 0 },
    ],
    {
      sideLeft: true,
      sideRight: false,
      sideWidth: 6,
      sideStructure: 'ground',
    },
  );
  road.structure = 'bridge';
  road.level = 2;
  road.extensions.smartRoadSections = [{ side: 'left', from: 0.25, to: 0.75, enabled: false }];
  const before = structuredClone(project);

  const scene = deriveSmartProject(project, 1);
  const frontages = scene.features.filter(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'side',
  );
  assert.equal(frontages.length, 2, 'a disabled middle section leaves two physical frontage intervals');
  assert.ok(
    frontages.every((feature) => feature.structure === 'ground' && feature.level === 0),
    'ground-frontage setting must not inherit the elevated main-road grade',
  );
  assert.ok(
    frontages.every((feature) => feature.nodes.length > 2),
    'each frontage interval contains its own smooth merge into the main road',
  );

  const overview = displayCarriageways(scene, 0.01);
  assert.equal(overview, scene, 'overview keeps the same physical roads');
  assert.ok(!overview.features.some((feature) => feature.id === `${road.id}:overview`));
  assert.equal(overview.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === road.id &&
    feature.extensions.smartPart.role === 'side').length, frontages.length);
  assert.deepEqual(project, before, 'deriving and changing LOD cannot mutate the saved road or section records');
});

test('ground frontage clears inherited structure spans while a following frontage preserves them', () => {
  const project = createProject();
  const road = smartRoad(
    project,
    'trunk',
    [
      { x: 0, y: 100 },
      { x: 300, y: 100 },
    ],
    { sideRight: true, sideStructure: 'ground' },
  );
  road.structure = 'bridge';
  road.level = 2;
  road.spans = [{ id: 'whole-bridge', kind: 'bridge', from: road.nodes[0], to: road.nodes.at(-1), level: 2 }];

  const ground = deriveSmartProject(project, 1).features.filter(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'side',
  );
  assert.ok(ground.length);
  assert.ok(ground.every((feature) => feature.structure === 'ground' && feature.level === 0 && !feature.spans.length));

  road.extensions.smartRoad.sideStructure = 'follow';
  const following = deriveSmartProject(project, 2).features.filter(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'side',
  );
  assert.ok(following.every((feature) => feature.structure === 'bridge' && feature.level === 2));
  assert.ok(following.every((feature) => feature.spans?.some((span) => span.kind === 'bridge')));
});

test('a clicked derived component becomes a local source override without creating a second road', () => {
  const project = createProject();
  project.extensions.display = { lodEnabled: false };
  const road = smartRoad(project, 'primary', [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ]);
  const first = deriveSmartProject(project, 1);
  const forward = first.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward',
  );
  assert.ok(forward);
  const part = forward.extensions.smartPart;
  assert.ok(setPartOverride(road, part, { category: 'secondary', widthM: 6, structure: 'bridge', level: 2 }));
  const second = deriveSmartProject(project, 2);
  const replacement = second.features.find(
    (feature) =>
      feature.extensions?.smartPart?.parent === road.id &&
      feature.extensions.smartPart.band === 'forward' &&
      feature.category === 'secondary',
  );
  assert.equal(project.features.length, 1, 'component editing must not persist a generated child');
  assert.equal(replacement.style.widthM, 6);
  assert.equal(replacement.structure, 'bridge');
  assert.equal(replacement.level, 2);
  assert.deepEqual(road.extensions.smartRoadPartOverrides, [
    { band: 'forward', from: 0, to: 1, category: 'secondary', widthM: 6, structure: 'bridge', level: 2 },
  ]);
});

test('a directly edited carriageway remains a smart-road member while ordinary path edits own its geometry', () => {
  const project = createProject();
  const road = smartRoad(project, 'primary', [
    { x: 0, y: 100 },
    { x: 240, y: 100 },
  ]);
  const first = deriveSmartProject(project, 1);
  const forward = first.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward',
  );
  const member = detachRoadPart(project, first, forward);
  assert.ok(member?.extensions?.smartPart?.materialized);
  assert.equal(member.extensions.smartPart.parent, road.id);
  assert.equal(member.extensions.smartPart.band, 'forward');

  // This is an ordinary node edit. Nothing may replace this path or reset the
  // edited node merely because a smart-road scene is rendered again.
  project.nodes[member.nodes[1]].y += 37;
  const beforeProfile = member.nodes.map((id) => ({ ...project.nodes[id] }));
  applyRoadProfile(project, road, { ...roadProfile(road), forwardWidth: 15 });
  const second = deriveSmartProject(project, 2);
  const displayed = second.features.find((feature) => feature.id === member.id);
  assert.ok(displayed, 'the exact saved physical member is painted');
  assert.deepEqual(
    displayed.nodes.map((id) => second.nodes[id]),
    beforeProfile,
    "a road-wide presentation operation cannot rewrite a member's edited nodes",
  );
  assert.equal(displayed.style.widthM, 15, 'an inherited presentation field still follows the smart-road operation');
  assert.equal(
    second.features.some(
      (feature) =>
        feature.id !== member.id &&
        feature.extensions?.smartPart?.parent === road.id &&
        feature.extensions.smartPart.band === 'forward' &&
        feature.extensions.smartPart.sourceFrom === 0 &&
        feature.extensions.smartPart.sourceTo === 1,
    ),
    false,
    'the runtime leaves the member interval empty instead of drawing a duplicate carriageway',
  );
});

test('moving an intelligent road translates each materialized physical member without recomputing it', () => {
  const project = createProject();
  const road = smartRoad(project, 'primary', [
    { x: 0, y: 100 },
    { x: 240, y: 100 },
  ]);
  const scene = deriveSmartProject(project, 1);
  const forward = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward',
  );
  const member = detachRoadPart(project, scene, forward);
  project.nodes[member.nodes[1]].y += 24;
  const before = member.nodes.map((id) => ({ ...project.nodes[id] }));

  moveObjects(project, [road.id], { x: 75, y: -40 });
  assert.deepEqual(
    member.nodes.map((id) => project.nodes[id]),
    before.map((point) => ({ x: point.x + 75, y: point.y - 40 })),
    'the hand-edited local geometry follows the complete smart-road move exactly',
  );
  assert.equal(member.extensions.smartPart.parent, road.id, 'moving does not remove smart-road membership');
});

test('v3 ignores retired keyed road crossings and keeps complete physical carriageways', () => {
  const project = createProject();
  const horizontal = smartRoad(project, 'trunk', [
    { x: 0, y: 100 },
    { x: 240, y: 100 },
  ]);
  const vertical = smartRoad(project, 'primary', [
    { x: 120, y: 0 },
    { x: 120, y: 220 },
  ]);
  const [crossing] = crossingLocations(project, horizontal, vertical);
  setLineOverlap(project, vertical.id, horizontal.id, false, crossing);
  const before = structuredClone(project);

  const scene = deriveSmartProject(project, 1);
  const expanded = scene.beforeLocalCrossings.extensions.lineOverlaps;
  assert.deepEqual(expanded, []);
  assert.deepEqual(scene.extensions.lineOverlaps, []);
  assert.equal(
    scene.features.some((feature) => feature.id.includes(':crossing:')),
    false,
  );
  assert.deepEqual(project, before, 'ignoring retired occlusion data cannot mutate the project');
});

test.skip('v3 never revives retired automatic interchange templates from persisted settings', () => {
  const project = createProject();
  const horizontal = addFeature(project, 'trunk', [
    { x: 0, y: 120 },
    { x: 360, y: 120 },
  ]);
  const vertical = addFeature(project, 'primary', [
    { x: 180, y: 0 },
    { x: 180, y: 240 },
  ]);
  const first = deriveSmartProject(project);
  const junction = first.smartJunctions[0];
  project.extensions.smartJunctions = { [junction.id]: { template: 'diamond' } };
  const scene = deriveSmartProject(project);
  assert.equal(scene.smartJunctions[0].options.template, 'simple');
  assert.equal(
    scene.features.some((feature) => feature.extensions?.smartPart?.role === 'connector'),
    false,
  );
  assert.equal(project.extensions.smartJunctions[junction.id].template, 'diamond', 'the load remains non-destructive');
  assert.deepEqual(new Set([horizontal.id, vertical.id]), new Set(project.features.map((feature) => feature.id)));
});

test('selecting the same physical smart-road member twice never creates a coincident duplicate', () => {
  const project = createProject();
  const parent = smartRoad(project, 'primary', [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]);
  const scene = deriveSmartProject(project, 902);
  const displayed = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === parent.id && feature.extensions.smartPart.band === 'forward',
  );
  const first = detachRoadPart(project, scene, displayed);
  const count = project.features.length;
  const second = detachRoadPart(project, scene, displayed);
  assert.equal(second.id, first.id);
  assert.equal(project.features.length, count);
});

test('same-grade bridge paths retain direction and share one automatic edge plane', () => {
  const project = createProject();
  const parent = smartRoad(project, 'primary', [
    { x: 0, y: 0 },
    { x: 500, y: 0 },
  ]);
  parent.structure = 'bridge';
  parent.level = 2;
  const scene = deriveSmartProject(project, 903);
  const overview = displayCarriageways(scene, 0.58);
  const physical = overview.features.filter(
    (feature) => feature.extensions?.smartPart?.parent === parent.id && feature.extensions.smartPart.role === 'main',
  );
  assert.ok(physical.length >= 2);
  assert.deepEqual(new Set(physical.map((feature) => propertyView(feature).oneway)), new Set(['yes', '-1']));
  assert.ok(physical.every((feature) => feature.structure === 'bridge'));
  const key = overlapBatches(overview, physical);
  assert.equal(new Set(physical.map(key)).size, 1);
  assert.equal(
    overview.features.some((feature) => feature.extensions?.displaySurfaceOnly),
    false,
  );
});

test('legacy undivided roads remain readable and profile edits use two directional main paths', () => {
  const project = createProject();
  const undivided = smartRoad(
    project,
    'tertiary',
    [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
    ],
    { mode: 'undivided', forwardWidth: 6, backwardWidth: 6 },
  );
  let scene = deriveSmartProject(project, 906);
  let path = scene.features.find((feature) => feature.extensions?.smartPart?.parent === undivided.id);
  assert.deepEqual(arrowLayout(scene, path, 1, []), []);

  applyRoadProfile(project, undivided, {
    ...roadProfile(undivided),
    mode: 'oneway',
    onewayDirection: '-1',
  });
  scene = deriveSmartProject(project, 907);
  const paths = scene.features.filter((feature) => feature.extensions?.smartPart?.parent === undivided.id && feature.extensions.smartPart.role === 'main');
  assert.equal(undivided.extensions.smartRoad.mode, 'undivided');
  assert.equal(undivided.extensions.smartRoad.version, 2);
  assert.deepEqual(new Set(paths.map(feature => propertyView(feature).oneway)), new Set(['yes', '-1']));
});

test('clearing both directly edited divided carriageways clears the source structure without reviving either member', () => {
  const project = createProject();
  project.extensions.display = { lodEnabled: false };
  const road = smartRoad(project, 'trunk', [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ]);
  setWholeStructure(road, 'bridge');

  const scene = deriveSmartProject(project, 1);
  const forward = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward',
  );
  const backward = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward',
  );
  const forwardPath = detachRoadPart(project, scene, forward);
  const backwardPath = detachRoadPart(project, scene, backward);
  assert.ok(forwardPath && backwardPath, 'both visible physical carriageways can be edited as normal paths');

  removeRoadStructureSpan(project, forwardPath, forwardPath.spans[0].id);
  assert.equal(road.structure, 'bridge', 'clearing one direction leaves the opposite bridge direction intact');
  assert.equal(forwardPath.structure, 'ground');
  assert.equal(forwardPath.extensions.smartPart.inherits.structure, false);

  removeRoadStructureSpan(project, backwardPath, backwardPath.spans[0].id);
  assert.equal(road.structure, 'ground', 'clearing both directions clears the intelligent-road source state');
  assert.equal(road.spans.length, 0);
  const replay = deriveSmartProject(project, 2);
  const mainBands = replay.features.filter(
    (feature) =>
      feature.extensions?.smartPart?.parent === road.id &&
      feature.extensions.smartPart.role === 'main' &&
      feature.extensions.smartPart.materialized,
  );
  assert.ok(mainBands.length >= 2);
  assert.ok(mainBands.every((feature) => feature.structure === 'ground' && !feature.spans.length));
});
