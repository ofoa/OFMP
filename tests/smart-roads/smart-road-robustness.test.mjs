import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { roadProfile, applyRoadProfile } from "../../src/smart-roads/model/profile.js";
import { detachRoadPart, markDetachedPartOverride } from "../../src/smart-roads/model/detach-part.js";
import { resolveManualSections } from "../../src/smart-roads/model/manual-sections.js";
import { displayCarriageways, displayCarriagewayCacheEntries } from "../../src/smart-roads/model/display-carriageways.js";
import { sliceStructuredPath } from "../../src/smart-roads/geometry/slice-structured-path.js";
import { transitionTurn } from "../../src/smart-roads/geometry/rounded-route.js";
import { sourceRange, localFraction } from "../../src/smart-roads/model/source-range.js";
import { joinedRoadEnds } from "../../src/editor/render/junction-terminals.js";
import {
  overlapBatches,
  setLineOverlap,
  lineRelation,
  localizeLegacyOverlaps,
} from "../../src/editor/model/line-overlaps.js";
import { planPaint } from "../../src/editor/render/paint-plan.js";
import { drawingRoadProfile } from "../../src/smart-roads/model/profile.js";
import { crossingLocations } from "../../src/editor/model/crossing-location.js";
import { rememberDefaults, setProperty } from "../../src/editor/model/properties.js";
import { atDistance, measure } from "../../src/editor/geometry/line-math.js";
import { findSnap } from "../../src/editor/geometry/geometry.js";

test('a legacy whole-line overlap becomes one independent relation per crossing', () => {
  const p = createProject();
  const a = addFeature(p, 'boundary', [
    { x: 0, y: 100 },
    { x: 500, y: 100 },
  ]);
  const b = addFeature(p, 'boundary', [
    { x: 100, y: 0 },
    { x: 100, y: 200 },
    { x: 400, y: 200 },
    { x: 400, y: 0 },
  ]);
  setLineOverlap(p, a.id, b.id);

  const localized = localizeLegacyOverlaps(p);
  assert.equal(localized.length, 2);
  assert.ok(localized.every((relation) => relation.crossing?.key));
  assert.notEqual(localized[0].crossing.key, localized[1].crossing.key);
  assert.ok(localized.every((relation) => relation.above === a.id && relation.below === b.id));
});

test('changing one local overlap never deletes a different crossing after their order swaps', () => {
  const p = createProject();
  const a = addFeature(p, 'boundary', [
    { x: 0, y: 100 },
    { x: 500, y: 100 },
  ]);
  const b = addFeature(p, 'boundary', [
    { x: 100, y: 0 },
    { x: 100, y: 200 },
    { x: 400, y: 200 },
    { x: 400, y: 0 },
  ]);
  const [west, east] = crossingLocations(p, a, b);
  setLineOverlap(p, a.id, b.id, false, west);
  setLineOverlap(p, b.id, a.id, false, east);
  assert.equal(p.extensions.lineOverlaps.length, 2);

  // The U path is mirrored. The two crossings exchange display order, but
  // retain their segment node identities.
  for (const id of b.nodes) p.nodes[id].x = 500 - p.nodes[id].x;
  const [first, second] = crossingLocations(p, a, b);
  assert.ok(lineRelation(p, a.id, b.id, first));
  assert.ok(lineRelation(p, a.id, b.id, second));
  setLineOverlap(p, a.id, b.id, true, first);
  assert.equal(p.extensions.lineOverlaps.length, 2);
  assert.ok(lineRelation(p, a.id, b.id, second), 'the other physical crossing remains configured');
});

test('new smart drawings always use the undivided form and retain auxiliary settings', () => {
  const p = createProject();
  for (const id of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'trunk_link']) {
    const profile = drawingRoadProfile(p, id, 14);
    assert.equal(profile.mode, 'undivided');
    assert.equal(profile.version, 2);
    assert.equal(profile.sideLeft || profile.sideRight, false);
  }
  const f = addFeature(p, 'primary', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  assert.equal(roadProfile(f).mode, 'undivided');
  p.defaults.primary = { smartRoad: { mode: 'oneway', forwardWidth: 9, sideRight: true } };
  assert.equal(drawingRoadProfile(p, 'primary', 14).sideRight, true);
  f.category = 'trunk_link';
  setProperty(f, 'oneway', '-1');
  rememberDefaults(p, f);
  assert.equal(
    p.defaults.trunk_link.properties.oneway,
    'yes',
    'unrelated property changes cannot inherit a reverse component direction',
  );
  rememberDefaults(p, f, 'oneway');
  assert.equal(p.defaults.trunk_link.properties.oneway, '-1');
});

test('non-road local crossing decisions retire global scope and preserve every other intersection', () => {
  const p = createProject();
  const a = addFeature(p, 'boundary', [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ]);
  const b = addFeature(p, 'boundary', [
    { x: 50, y: 0 },
    { x: 50, y: 200 },
    { x: 250, y: 200 },
    { x: 250, y: 0 },
  ]);
  const crossings = crossingLocations(p, a, b);
  assert.equal(crossings.length, 2);
  setLineOverlap(p, a.id, b.id);
  setLineOverlap(p, b.id, a.id, false, crossings[0]);
  assert.equal(p.extensions.lineOverlaps.length, 2);
  assert.ok(p.extensions.lineOverlaps.every((r) => r.crossing));
  assert.equal(p.extensions.lineOverlaps.find((r) => r.crossing.order === 1).above, a.id);
  const before = JSON.stringify(p.extensions.lineOverlaps.find((r) => r.crossing.order === 1));
  setLineOverlap(p, a.id, b.id, true, crossings[0]);
  assert.equal(JSON.stringify(p.extensions.lineOverlaps.find((r) => r.crossing.order === 1)), before);
});

test('whole-road overview keeps physical frontage and greenery without mutating source', () => {
  const p = createProject();
  const f = road(
    p,
    [
      [0, 0],
      [200, 0],
    ],
    { mode: 'divided', sideLeft: true, sideRight: true, sideGreen: true, sidewalkLeft: true },
  );
  const before = JSON.stringify(p);
  const scene = deriveSmartProject(p);
  const overview = displayCarriageways(scene, 0.05);
  assert.equal(overview, scene);
  assert.ok(overview.features.filter((g) => g.extensions?.smartPart?.parent === f.id).length > 1);
  assert.equal(JSON.stringify(p), before);
  assert.equal(
    displayCarriageways(scene, 2).features.some((g) => g.extensions?.displayCarriageways),
    false,
    'a detailed editing view keeps the physical carriageways separate',
  );
});

const road = (p, points, profile = {}, type = 'primary') => {
  const f = addFeature(
    p,
    type,
    points.map(([x, y]) => ({ x, y })),
    { structure: 'ground', level: 0 },
  );
  applyRoadProfile(p, f, { ...roadProfile(f), ...profile });
  return f;
};

test('drawing snap queries the rendered carriageway rather than a smart-road design centreline', () => {
  const p = createProject();
  const source = road(
    p,
    [
      [0, 0],
      [300, 0],
    ],
    { mode: 'divided', forwardWidth: 12, backwardWidth: 12, medianWidth: 10 },
  );
  const scene = deriveSmartProject(p);
  const carriageway = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main',
  );
  const actual = scene.nodes[carriageway.nodes[0]];
  const snapped = findSnap(scene, { x: actual.x + 1, y: actual.y + 1 }, { source, tolerance: 8 });
  assert.equal(snapped.kind, 'node');
  assert.ok(Math.abs(snapped.y) > 1, 'a divided carriageway must not snap back to the invisible centreline');
  assert.ok(Math.abs(snapped.y - actual.y) < 1e-8);
});

test('retired crossing decisions never expand into physical smart-road paths', () => {
  const p = createProject();
  const a = road(
    p,
    [
      [0, 100],
      [300, 100],
    ],
    { mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 8 },
  );
  const b = road(
    p,
    [
      [70, 0],
      [70, 200],
      [230, 200],
      [230, 0],
    ],
    { mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 8 },
    'secondary',
  );
  const crossing = crossingLocations(p, a, b)[0];
  setLineOverlap(p, b.id, a.id, false, crossing);
  const scene = deriveSmartProject(p);
  assert.equal(p.extensions.lineOverlaps.length, 1);
  assert.equal(scene.extensions.lineOverlaps.length, 0);
  assert.equal(
    scene.features.some((feature) => feature.id.includes(':crossing:')),
    false,
  );
});

test('editing a carriageway saves the whole physical path without temporary occlusion fragments', () => {
  const p = createProject();
  const a = road(
    p,
    [
      [0, 100],
      [150, 100],
      [300, 100],
    ],
    { mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 8 },
  );
  const b = road(
    p,
    [
      [150, 0],
      [150, 200],
    ],
    { mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 8 },
    'secondary',
  );
  setLineOverlap(p, b.id, a.id, false, crossingLocations(p, a, b)[0]);
  const scene = deriveSmartProject(p);
  const fragment = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === a.id && feature.extensions.smartPart.band === 'forward',
  );
  assert.ok(fragment);
  const originalId = fragment.id.split(':crossing:')[0];
  const fullBand = scene.beforeLocalCrossings.features.find((feature) => feature.id === originalId);
  assert.ok(fullBand);
  const copy = detachRoadPart(p, scene, fragment);
  assert.ok(copy);
  assert.equal(copy.nodes.length, fullBand.nodes.length, 'the saved part must be the full physical carriageway');
  assert.equal(
    copy.extensions.smartPart.baseline.length,
    fullBand.nodes.length,
    'later manual node edits must measure against the same full carriageway, not a crossing paint slice',
  );
  assert.equal(copy.extensions.smartPart.sourceFrom, fullBand.extensions.smartPart.sourceFrom);
  assert.equal(copy.extensions.smartPart.sourceTo, fullBand.extensions.smartPart.sourceTo);
  assert.ok(
    Math.hypot(
      p.nodes[copy.nodes[0]].x - p.nodes[copy.nodes.at(-1)].x,
      p.nodes[copy.nodes[0]].y - p.nodes[copy.nodes.at(-1)].y,
    ) > 250,
    'the saved path may not shrink to the crossing paint window',
  );
  const after = deriveSmartProject(p);
  assert.ok(
    after.features.some((feature) => feature.id === copy.id) ||
      after.beforeLocalCrossings.features.some((feature) => feature.id === copy.id),
  );
  assert.equal(
    after.features.some(
      (feature) =>
        feature.extensions?.smartPart?.parent === a.id &&
        feature.extensions.smartPart.band === 'forward' &&
        !feature.extensions.smartPart.materialized,
    ),
    false,
    'the generated duplicate must be suppressed for exactly the saved full band',
  );
});

test('a non-road local overlap follows its path segments when crossing order changes', () => {
  const p = createProject();
  const a = addFeature(p, 'boundary', [
    { x: 0, y: 100 },
    { x: 300, y: 100 },
  ]);
  const b = addFeature(p, 'boundary', [
    { x: 50, y: 0 },
    { x: 50, y: 200 },
    { x: 250, y: 200 },
    { x: 250, y: 0 },
  ]);
  const before = crossingLocations(p, a, b);
  setLineOverlap(
    p,
    b.id,
    a.id,
    false,
    before.find((q) => q.x === 50),
  );
  // The two vertical legs exchange their order along A, while each leg keeps
  // the same segment index. The choice must follow the moved leg, not order 0.
  p.nodes[b.nodes[0]].x = 250;
  p.nodes[b.nodes[1]].x = 250;
  p.nodes[b.nodes[2]].x = 50;
  p.nodes[b.nodes[3]].x = 50;
  const after = crossingLocations(p, a, b);
  const followed = after.find((q) => q.x === 250);
  const other = after.find((q) => q.x === 50);
  assert.ok(lineRelation(p, a.id, b.id, followed));
  assert.equal(lineRelation(p, a.id, b.id, other), undefined);
});

function fixture() {
  const p = createProject();
  const a = road(
    p,
    [
      [0, 300],
      [200, 300],
      [400, 300],
      [600, 300],
      [800, 300],
      [1000, 300],
    ],
    { mode: 'divided', sideLeft: true, sideRight: true, sideGap: 8 },
  );
  const b = road(p, [
    [500, 0],
    [500, 300],
  ]);
  return { p, a, b };
}
const finite = (p) =>
  p.features.every((f) =>
    f.nodes.every((id) => p.nodes[id] && Number.isFinite(p.nodes[id].x) && Number.isFinite(p.nodes[id].y)),
  );

test('frontage intervals remain source records and derive without detached bands', () => {
  const { p, a } = fixture();
  a.extensions.smartRoadSections = [{ id: 'local-frontage', side: 'right', enabled: false, from: 0.3, to: 0.6 }];
  const after = deriveSmartProject(p);
  assert.equal(p.features.length, 2, 'a view refresh may not create a child object');
  assert.ok(!a.extensions.detachedBands?.length);
  assert.ok(!a.extensions.bandOverrides?.length);
  assert.ok(
    after.features.filter(
      (f) => f.extensions?.smartPart?.parent === a.id && f.extensions.smartPart.band === 'side-Right',
    ).length >= 2,
  );
  assert.ok(finite(after));
  const loaded = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(
    loaded.features.find((f) => f.id === a.id).extensions.smartRoadSections,
    a.extensions.smartRoadSections,
  );
});

test.skip('roundabout refresh uses source frontage records without turning a visual side path into a source object', () => {
  const { p, a } = fixture();
  a.extensions.smartRoadSections = [{ id: 'local-frontage', side: 'right', enabled: false, from: 0.15, to: 0.42 }];
  let scene = deriveSmartProject(p);
  const [j] = scene.smartJunctions;
  p.extensions.smartJunctions = { [j.id]: { template: 'roundabout' } };
  scene = deriveSmartProject(p);
  assert.ok(
    scene.features.some(
      (f) => f.extensions?.smartPart?.band === 'side-Right' && f.extensions.smartPart.junction === 'approach',
    ),
  );
  assert.equal(p.features.length, 2);
  assert.ok(p.features.every((feature) => !feature.extensions?.detachedFrom));
  assert.ok(finite(scene));
});

test('legacy greenery options do not restore removed bands or destroy edited frontages', () => {
 const {p,a}=fixture();applyRoadProfile(p,a,{...roadProfile(a),medianGreen:true,sideGreen:true,vergeWidth:5});
 const scene=deriveSmartProject(p),side=detachRoadPart(p,scene,scene.features.find(f=>f.extensions?.smartPart?.parent===a.id&&f.extensions.smartPart.band==='side-Right'));
 p.nodes[side.nodes[1]].y+=7;
 applyRoadProfile(p,a,{...roadProfile(a),sideRight:false});applyRoadProfile(p,a,{...roadProfile(a),sideRight:true,medianGreen:true});
 assert.ok(p.features.includes(side));assert.ok(!deriveSmartProject(p).features.some(f=>['median','side-gap-Right','verge-Right'].includes(f.extensions?.smartPart?.band)));
 assert.equal(a.extensions.smartRoad.medianGreen,undefined);
});

test('all zoom levels retain physical carriageways and never change project data', () => {
  const { p } = fixture();
  const before = JSON.stringify(p),
    scene = deriveSmartProject(p);
  assert.equal(
    displayCarriageways(scene, 2).features.some((g) => g.extensions?.displayCarriageways),
    false,
    'a normal detailed view must not silently substitute the paired carriageways',
  );
  assert.equal(displayCarriageways(scene, 0.02), scene);
  assert.equal(displayCarriageways(scene, 0.021), scene);
  assert.ok(!scene.features.some((f) => f.extensions?.displayCarriageways));
  assert.equal(JSON.stringify(p), before);
});

test('ordinary and overview zoom both keep the same physical paths', () => {
  const p = createProject();
  const f = road(
    p,
    [
      [0, 0],
      [1000, 0],
    ],
    { mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 3 },
  );
  const scene = deriveSmartProject(p);
  const merged = (scale) =>
    displayCarriageways(scene, scale).features.some((feature) => feature.extensions?.displayCarriageways);
  assert.equal(merged(0.93), false);
  assert.equal(merged(0.58), false);
  assert.equal(merged(0.1), false);
  assert.equal(displayCarriageways(scene, 0.1), scene);
  assert.equal(
    displayCarriageways(scene, 0.58).features.some((feature) => feature.extensions?.displaySurfaceOnly),
    false,
  );
});

test('structured slicing preserves exact boundaries with uneven node spacing', () => {
  const p = createProject(),
    f = road(p, [
      [0, 0],
      [9, 0],
      [10, 0],
      [90, 0],
      [100, 0],
    ]);
  f.spans = [{ kind: 'bridge', from: f.nodes[1], to: f.nodes[3] }];
  const nodes = {},
    piece = sliceStructuredPath(p, f, 5, 95, 'slice', nodes);
  assert.equal(nodes[piece.spans[0].from].x, 9);
  assert.equal(nodes[piece.spans[0].to].x, 90);
});

test('directly editing a displayed carriageway creates one saved path and removes its generated duplicate', () => {
  const p = createProject();
  const a = road(
    p,
    Array.from({ length: 12 }, (_, i) => [i * 100, 300]),
    { mode: 'divided', sideRight: true },
  );
  const scene = deriveSmartProject(p);
  const child = scene.features.find((f) => f.extensions?.smartPart?.band === 'side-Right');
  const copy = detachRoadPart(p, scene, child);
  assert.ok(copy, 'the physical carriageway can be promoted to a real path');
  assert.equal(copy.extensions.smartPart.runtime, 3);
  assert.equal(copy.extensions.smartPart.materialized, true);
  p.nodes[copy.nodes[2]].y += 10;
  p.nodes[copy.nodes[9]].y += 20;
  const after = deriveSmartProject(p);
  assert.ok(
    after.features.some((feature) => feature.id === copy.id),
    'the saved path is painted directly',
  );
  assert.equal(
    after.features.filter(
      (feature) =>
        feature.extensions?.smartPart?.parent === a.id &&
        feature.extensions.smartPart.band === 'side-Right' &&
        !feature.extensions.smartPart.materialized,
    ).length,
    0,
    'the parent generator leaves the promoted range empty instead of painting a duplicate under it',
  );
  const firstId = 'inserted-prefix';
  p.nodes[firstId] = { x: -50, y: 280 };
  copy.nodes.unshift(firstId);
  assert.ok(deriveSmartProject(p).features.some((f) => f.id === copy.id && f.nodes.includes(firstId)));
  assert.ok(finite(deriveSmartProject(p)));
});

test('a direct carriageway geometry edit still inherits whole-road presentation until that field is edited locally', () => {
  const p = createProject();
  const source = road(
    p,
    [
      [0, 200],
      [300, 200],
      [600, 200],
    ],
    { mode: 'divided', forwardWidth: 8, backwardWidth: 8, medianWidth: 4 },
  );
  let scene = deriveSmartProject(p);
  const painted = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'forward',
  );
  const part = detachRoadPart(p, scene, painted);
  p.nodes[part.nodes[1]].y += 35;
  source.structure = 'bridge';
  source.level = 2;
  applyRoadProfile(p, source, { ...roadProfile(source), forwardWidth: 15 });
  assert.equal(part.style.widthM, 15, 'unmodified width follows the smart-road profile');
  assert.equal(part.structure, 'bridge');
  assert.equal(part.level, 2);
  assert.notEqual(p.nodes[part.nodes[1]].y, p.nodes[source.nodes[1]].y, 'the direct node geometry stays local');
  markDetachedPartOverride(part, 'width');
  part.style.widthM = 11;
  applyRoadProfile(p, source, { ...roadProfile(source), forwardWidth: 18 });
  assert.equal(part.style.widthM, 11, 'a deliberate local width survives later whole-road edits');
  scene = deriveSmartProject(p);
  assert.ok(scene.features.some((feature) => feature.id === part.id));
  assert.equal(
    scene.features.some(
      (feature) =>
        feature.extensions?.smartPart?.parent === source.id &&
        feature.extensions.smartPart.band === 'forward' &&
        !feature.extensions.smartPart.materialized,
    ),
    false,
  );
});

test('spiral turns preserve heading, tangent intersection and continuous boundary curvature', () => {
  for (const angle of [-2.5, -1.5, -0.1, 0.1, 1.5, 2.5]) {
    const curve = transitionTurn(angle, 0.4, 0.1),
      end = curve.points.at(-1);
    assert.ok(Math.abs(end.angle - angle) < 1e-10);
    assert.equal(curve.points[0].curvature, 0);
    assert.equal(end.curvature, 0);
    assert.ok(Math.abs(curve.tangentIn - curve.tangentOut) < 1e-7);
    assert.ok(Math.abs(end.x - curve.tangentIn - Math.cos(angle) * curve.tangentOut) < 1e-8);
    const curvature = curve.points.map((q) => Math.abs(q.curvature));
    assert.ok(curvature.every((k) => k <= 1));
    assert.ok(curvature.some((k) => k > 0 && k < 1));
  }
});

test('ground-road precedence keeps one casing plane and ignores retired pair order records', () => {
  const p = createProject();
  const a = road(p, [
      [0, 100],
      [200, 100],
    ]),
    b = road(
      p,
      [
        [100, 0],
        [100, 200],
      ],
      {},
      'secondary',
    );
  setLineOverlap(p, b.id, a.id);
  const key = overlapBatches(p, p.features);
  assert.equal(key(a), key(b));
  assert.deepEqual(
    planPaint(
      p,
      [a, b],
      (f) => f.id,
      () => false,
    ).features,
    [a, b],
  );
  setLineOverlap(p, a.id, b.id);
  assert.deepEqual(
    planPaint(
      p,
      [a, b],
      (f) => f.id,
      () => false,
    ).features,
    [a, b],
  );
  b.structure = 'bridge';
  const bridgeKey = overlapBatches(p, p.features);
  assert.notEqual(bridgeKey(a), bridgeKey(b));
});

test('T junction suppresses only the attached round cap and restores it when disconnected', () => {
  const p = createProject();
  const through = road(p, [
    [0, 100],
    [200, 100],
  ]);
  const branch = road(p, [
    [100, 0],
    [100, 100],
  ]);
  const width = (f) => (f === branch ? 40 : 20);
  let painted = joinedRoadEnds(p, p.features, width);
  assert.equal(painted.find((f) => f.id === branch.id).style.endCap, 'butt');
  assert.notEqual(branch.style.endCap, 'butt');
  assert.notEqual(painted.find((f) => f.id === branch.id).style.startCap, 'butt');
  p.nodes[branch.nodes.at(-1)] = { x: 100, y: 60 };
  painted = joinedRoadEnds(p, p.features, width);
  assert.equal(
    painted.find((f) => f.id === branch.id),
    branch,
  );
  branch.structure = 'bridge';
  p.nodes[branch.nodes.at(-1)] = { x: 100, y: 100 };
  assert.equal(
    joinedRoadEnds(p, p.features, width).find((f) => f.id === branch.id),
    branch,
  );
});

test('overview rendering does not retain synthetic zoom scenes', () => {
  const p = createProject();
  addFeature(
    p,
    'primary',
    Array.from({ length: 25 }, (_, index) => ({ x: index * 80, y: 220 + Math.sin(index / 3) * 30 })),
    {
      extensions: {
        smartRoad: { enabled: true, mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 },
      },
    },
  );
  const scene = deriveSmartProject(p, 1);
  // Touchpads generate a different fractional scale for every small wheel
  // delta. Retaining them all would retain a full generated road scene for
  // every zoom event.
  for (let index = 0; index < 80; index++) displayCarriageways(scene, 0.02 + index / 100000);
  assert.equal(displayCarriagewayCacheEntries(scene), 0);
});
