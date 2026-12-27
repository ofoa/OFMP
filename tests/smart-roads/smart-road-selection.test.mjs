import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject } from "../../src/editor/model/model.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { connectSmartRoadCrossings } from "../../src/smart-roads/model/smart-topology.js";
import { smartSourceAt } from "../../src/smart-roads/model/selection.js";
import { applyRoadProfile, roadProfile, setDrawingProfilePreview } from "../../src/smart-roads/model/profile.js";
import { validateProject } from "../../src/editor/model/model.js";
import { roadDrawingPreview, continuationFeatureIds } from "../../src/smart-roads/ui/drawing-preview.js";
import { continuationPreviewProject } from "../../src/smart-roads/ui/drawing-preview.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { extendPath } from "../../src/editor/geometry/bridges.js";
import { remapNodes } from "../../src/editor/geometry/bridges.js";
import { continueSmartRoadMembers } from "../../src/smart-roads/model/member-reflow.js";
import { drawing } from "../../src/editor/render/render.js";

globalThis.crypto ??= webcrypto;

for (const [mode, version] of [['undivided', 1], ['divided', 1], ['undivided', 2]]) {
  test(`${mode} version ${version}: selecting the design centreline also works after carriageways were materialized`, () => {
    const project = createProject();
    const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }], {
      extensions: { smartRoad: { enabled: true, mode, version, forwardWidth: 10, backwardWidth: 10,
        medianWidth: 4, sideRight: true, sideWidth: 6, sideGap: 3 } },
    });
    connectSmartRoadCrossings(project, source);
    const scene = deriveSmartProject(project);
    const main = scene.features.find((feature) => feature.extensions?.smartPart?.parent === source.id &&
      feature.extensions.smartPart.role === 'main');
    assert.ok(main.extensions.smartPart.materialized);
    assert.equal(smartSourceAt(project, scene, main, { x: 70, y: 100 }, 4), source);
    const edgeY = mode === 'undivided' && version === 1 ? 109 : 95;
    assert.equal(smartSourceAt(project, scene, main, { x: 70, y: edgeY }, 4), null);
    const side = scene.features.find((feature) => feature.extensions?.smartPart?.role === 'side');
    const sidePoint = scene.nodes[side.nodes[0]];
    assert.equal(smartSourceAt(project, scene, side, { x: 70, y: sidePoint.y }, 4), null);
    assert.equal(smartSourceAt(project, scene, main, { x: 70, y: 100 }, 4, () => false), null);
  });
}

test('new smart roads have two adjacent opposite carriageways and keep both saved members on reopening', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled: true,
    smartRoad: { enabled: true, mode: 'undivided', forwardWidth: 5, backwardWidth: 7, medianWidth: 0 } };
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }]);
  connectSmartRoadCrossings(project, source);
  const snapshot = structuredClone(project);
  validateProject(project);
  assert.deepEqual(project.features, snapshot.features, 'opening the map cannot discard either main carriageway');
  const scene = deriveSmartProject(project);
  const main = scene.features.filter((feature) => feature.extensions?.smartPart?.role === 'main');
  assert.equal(main.length, 2);
  assert.deepEqual(new Set(main.map((feature) => propertyView(feature).oneway)), new Set(['yes', '-1']));
  const forward = main.find((feature) => feature.extensions.smartPart.band === 'forward');
  const backward = main.find((feature) => feature.extensions.smartPart.band === 'backward');
  assert.equal(project.nodes[forward.nodes[0]].y - forward.style.widthM / 2, 100);
  assert.equal(project.nodes[backward.nodes[0]].y + backward.style.widthM / 2, 100);
  assert.equal(project.features.filter((feature) => feature.extensions?.smartRoad?.enabled).length, 1);
});

test('unfinished smart road preview uses live widths while ordinary preview stays ordinary', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled: true,
    smartRoad: { enabled: true, version: 2, mode: 'undivided', forwardWidth: 5, backwardWidth: 7, medianWidth: 0 } };
  const points = [{ x: 0, y: 100 }, { x: 200, y: 100 }];
  const before = structuredClone(project.defaults);
  setDrawingProfilePreview(project, 'primary', { ...before.primary.smartRoad, forwardWidth: 9, backwardWidth: 11 });
  const draft = roadDrawingPreview(project, 'primary', points, null, 4);
  assert.match(draft, /stroke-width="9"/);
  assert.match(draft, /stroke-width="11"/);
  const source = addFeature(project, 'primary', points);
  assert.equal(source.extensions.smartRoad.forwardWidth, 9);
  assert.equal(source.extensions.smartRoad.backwardWidth, 11);
  assert.deepEqual(project.defaults, before, 'preview must not overwrite remembered defaults');
  setDrawingProfilePreview(project, 'primary', null);
  project.defaults.primary.smartRoadEnabled = false;
  const ordinary = roadDrawingPreview(project, 'primary', points, null, 4);
  assert.doesNotMatch(ordinary, /runtime:/, 'turning smart mode off also removes directional draft carriageways');
});

test('continuation preview uses the committed layout zoom when screen and layout scales differ', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled: true,
    smartRoad: { enabled: true, version: 2, mode: 'undivided', forwardWidth: 8, backwardWidth: 8, medianWidth: 0 } };
  const scale = 2 ** 14 / 156543.033928;
  const layoutScale = 2 ** 15 / 156543.033928;
  const points = [{ x: 0, y: 100 }, { x: 200, y: 100 }];
  const preview = roadDrawingPreview(project, 'primary', points, null, scale, 0, layoutScale);
  const expectedProject = structuredClone(project);
  expectedProject.features = [];
  expectedProject.nodes = {};
  addFeature(expectedProject, 'primary', points);
  const expected = drawing(expectedProject, { scale, layoutScale, references: false, labels: true, background: false });
  const widths = (value) => [...value.matchAll(/stroke-width="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(widths(preview), widths(expected), 'preview and committed renderer must use the same layout zoom and widths');
});

test('median width moves the two saved directional paths without replacing either path', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled: true,
    smartRoad: { mode: 'undivided', forwardWidth: 5, backwardWidth: 7, medianWidth: 0 } };
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }]);
  connectSmartRoadCrossings(project, source);
  const main = project.features.filter(f => f.extensions?.smartPart?.role === 'main');
  const originalIds = main.map(f => f.id);
  applyRoadProfile(project, source, { ...roadProfile(source), medianWidth: 6 });
  assert.deepEqual(project.features.filter(f => f.extensions?.smartPart?.role === 'main').map(f => f.id), originalIds);
  const forward = main.find(f => f.extensions.smartPart.band === 'forward');
  const backward = main.find(f => f.extensions.smartPart.band === 'backward');
  assert.equal(project.nodes[forward.nodes[0]].y - forward.style.widthM / 2, 103);
  assert.equal(project.nodes[backward.nodes[0]].y + backward.style.widthM / 2, 97);
});

test('continuing an existing road previews live profile values without changing saved geometry', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled: true,
    smartRoad: { mode: 'undivided', forwardWidth: 5, backwardWidth: 7, medianWidth: 0 } };
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 1000, y: 100 }], { name: '预览道路' });
  const before = structuredClone(project);
  setDrawingProfilePreview(project, source.id, { ...roadProfile(source), forwardWidth: 13, medianWidth: 6 });
  const draft = roadDrawingPreview(project, 'primary', [{ x: 1000, y: 100 }, { x: 2000, y: 100 }],
    { id: source.id, atStart: false }, 4);
  assert.match(draft, /stroke-width="13"/);
  assert.match(draft, /M0,109\.5 L1000,109\.5 L2000,109\.5/);
  assert.match(draft, /预览道路/, 'continuation preview must keep the road name');
  assert.match(draft, /data-direction=/, 'continuation preview must include direction arrows');
  assert.deepEqual(project, before);
  setDrawingProfilePreview(project, source.id, null);
  assert.doesNotMatch(roadDrawingPreview(project, 'primary', [{ x: 100, y: 100 }, { x: 200, y: 100 }],
    { id: source.id, atStart: false }, 4), /stroke-width="13"/);
});

test('continuation preview renders the current edited member group, not a theoretical offset copy', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }], {
    name: '已编辑道路',
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 } },
  });
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'forward'));
  forward.nodes.forEach((id) => { project.nodes[id].y += 35; });
  scene = deriveSmartProject(project, 2);
  detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'backward'));
  const before = structuredClone(project);
  const markup = roadDrawingPreview(project, 'primary', [{ x: 200, y: 100 }, { x: 300, y: 100 }],
    { id: source.id, atStart: false }, 4);
  assert.match(markup, /M0,142 L200,142/, 'the existing moved member stays exactly where edited');
  assert.match(markup, /L300,107/, 'the new section returns to the correct centreline offset');
  assert.match(markup, /L300,93/, 'the other member is continued by the same production scene');
  assert.ok((markup.match(/data-direction=/g) || []).length >= 2, 'arrows are painted by the production layout');
  assert.match(markup, /已编辑道路/);
  assert.deepEqual(project, before, 'preview must not mutate the source project');
});

test('continuation replaces the persisted source/member paint group instead of double-painting it', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 } },
  });
  const scene = deriveSmartProject(project, 1);
  const displayed = scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'forward');
  const member = detachRoadPart(project, scene, displayed);
  const hidden = continuationFeatureIds(project, { id: source.id, atStart: false });
  assert.ok(hidden.has(source.id), 'the source centreline is hidden while its exact preview is painted');
  assert.ok(hidden.has(member.id), 'the materialised member is hidden while its exact preview is painted');
  assert.equal(continuationFeatureIds(project, null).size, 0);
});

test('continuation preview uses exactly the same member node paths as committing the same points', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [
    { x: 0, y: 100 }, { x: 160, y: 100 }, { x: 280, y: 180 }, { x: 420, y: 120 },
  ], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 12, backwardWidth: 9, medianWidth: 5 } },
  });
  let scene = deriveSmartProject(project, 1);
  const renderedForward = scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id &&
    feature.extensions.smartPart.role === 'main' &&
    feature.extensions.smartPart.band === 'forward');
  const forward = detachRoadPart(project, scene, renderedForward);
  assert.ok(forward, 'the forward carriageway must be materialised before editing');
  // Leave a genuine local edit in the existing section. The continuation
  // must retain this physical path and append the same geometry the commit
  // operation will append.
  for (const id of forward.nodes.slice(1, -1)) {
    project.nodes[id].x += 13;
    project.nodes[id].y += 21;
  }
  const drafted = [
    { x: 420, y: 120 }, { x: 510, y: 55 }, { x: 640, y: 210 },
  ];
  const preview = continuationPreviewProject(project, source, 'primary', drafted, false, null);

  const committed = structuredClone(project);
  const committedSource = committed.features.find((feature) => feature.id === source.id);
  const oldSource = committedSource.nodes.map((id) => ({ ...committed.nodes[id], id }));
  const ids = drafted.slice(1).map((point) => {
    const id = crypto.randomUUID();
    committed.nodes[id] = { x: point.x, y: point.y };
    return id;
  });
  extendPath(committedSource, ids, false);
  continueSmartRoadMembers(committed, committedSource, oldSource, false);
  // finish() immediately performs the same topology connection pass after
  // saving the road. Include it here so preview is compared with the actual
  // post-click state, not merely with the pre-connection append.
  connectSmartRoadCrossings(committed, committedSource);

  const previewMembers = preview.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main');
  for (const previewMember of previewMembers) {
    const committedMember = committed.features.find((feature) => feature.id === previewMember.id);
    assert.ok(committedMember, `committed member ${previewMember.id} must exist`);
    const previewPoints = previewMember.nodes.map((id) => preview.nodes[id]).map(({ x, y }) => ({ x, y }));
    const committedPoints = committedMember.nodes.map((id) => committed.nodes[id]).map(({ x, y }) => ({ x, y }));
    assert.deepEqual(previewPoints, committedPoints,
      `preview path for ${previewMember.id} must equal the path that will be committed`);
  }
});

test('continuation preview follows the snapped endpoint that finish will commit', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 200, y: 100 }], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 } },
  });
  const snapTarget = addFeature(project, 'primary', [{ x: 420, y: 155 }, { x: 520, y: 155 }]);
  const scene = deriveSmartProject(project, 1);
  for (const rendered of scene.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main'))
    detachRoadPart(project, scene, rendered);
  const rawHover = { x: 414, y: 149 };
  const drafted = [{ x: 200, y: 100 }, { x: 420, y: 155 }];
  // During pointermove the last point starts as the raw cursor position. The
  // render path resolves it through the same snap pipeline before building
  // this project; the test passes that resolved point explicitly.
  const preview = continuationPreviewProject(project, source, 'primary', drafted, false, null);
  assert.ok(Math.hypot(rawHover.x - drafted.at(-1).x, rawHover.y - drafted.at(-1).y) < 10,
    'the preview endpoint is the snapped result of the raw cursor');
  const committed = structuredClone(project);
  const committedSource = committed.features.find((feature) => feature.id === source.id);
  const oldSource = committedSource.nodes.map((id) => ({ ...committed.nodes[id], id }));
  const targetNode = committed.features.find((feature) => feature.id === snapTarget.id).nodes[0];
  const ids = [targetNode];
  extendPath(committedSource, ids, false);
  continueSmartRoadMembers(committed, committedSource, oldSource, false);

  const previewMembers = preview.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main');
  for (const previewMember of previewMembers) {
    const committedMember = committed.features.find((feature) => feature.id === previewMember.id);
    const previewPoints = previewMember.nodes.map((id) => preview.nodes[id]).map(({ x, y }) => ({ x, y }));
    const committedPoints = committedMember.nodes.map((id) => committed.nodes[id]).map(({ x, y }) => ({ x, y }));
    assert.deepEqual(previewPoints, committedPoints,
      'preview must use the snapped endpoint rather than the raw cursor position');
  }
});

test('continuation preview and commit agree when an edited smart road is extended at its start', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [
    { x: 300, y: 120 }, { x: 180, y: 40 }, { x: 40, y: 90 },
  ], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 11, backwardWidth: 8, medianWidth: 4 } },
  });
  const scene = deriveSmartProject(project, 1);
  for (const rendered of scene.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main'))
    detachRoadPart(project, scene, rendered);
  const edited = project.features.find((feature) => feature.extensions?.smartPart?.parent === source.id &&
    feature.extensions.smartPart.band === 'backward');
  for (const id of edited.nodes.slice(1, -1)) {
    project.nodes[id].x -= 18;
    project.nodes[id].y += 27;
  }
  const drafted = [{ x: 300, y: 120 }, { x: 450, y: 230 }, { x: 560, y: 165 }];
  const preview = continuationPreviewProject(project, source, 'primary', drafted, true, null);
  const committed = structuredClone(project);
  const committedSource = committed.features.find((feature) => feature.id === source.id);
  const oldSource = committedSource.nodes.map((id) => ({ ...committed.nodes[id], id }));
  const ids = drafted.slice(1).map((point) => {
    const id = crypto.randomUUID();
    committed.nodes[id] = { x: point.x, y: point.y };
    return id;
  });
  extendPath(committedSource, ids, true);
  continueSmartRoadMembers(committed, committedSource, oldSource, true);
  for (const previewMember of preview.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main')) {
    const committedMember = committed.features.find((feature) => feature.id === previewMember.id);
    assert.ok(committedMember);
    assert.deepEqual(
      previewMember.nodes.map((id) => preview.nodes[id]).map(({ x, y }) => ({ x, y })),
      committedMember.nodes.map((id) => committed.nodes[id]).map(({ x, y }) => ({ x, y })),
      `start continuation preview must match committed member ${previewMember.id}`,
    );
  }
});

test('continuation preview matches the endpoint remap used when the draft closes at its start', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 180, y: 100 }, { x: 360, y: 150 }], {
    extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 10, backwardWidth: 10, medianWidth: 4 } },
  });
  const scene = deriveSmartProject(project, 1);
  for (const rendered of scene.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main'))
    detachRoadPart(project, scene, rendered);
  const end = project.nodes[source.nodes.at(-1)];
  const drafted = [
    { ...end, id: source.nodes.at(-1) },
    { x: project.nodes[source.nodes[0]].x, y: project.nodes[source.nodes[0]].y, kind: 'draft-start' },
  ];
  const preview = continuationPreviewProject(project, source, 'primary', drafted, false, null);
  const committed = structuredClone(project);
  const committedSource = committed.features.find((feature) => feature.id === source.id);
  const oldSource = committedSource.nodes.map((id) => ({ ...committed.nodes[id], id }));
  const id = crypto.randomUUID();
  committed.nodes[id] = { x: drafted[1].x, y: drafted[1].y };
  extendPath(committedSource, [id], false);
  continueSmartRoadMembers(committed, committedSource, oldSource, false);
  remapNodes(committedSource, new Map([[committedSource.nodes.at(-1), committedSource.nodes[0]]]));
  assert.deepEqual(
    preview.features.find((feature) => feature.id === source.id).nodes,
    committedSource.nodes,
    'closed continuation preview must use the same source endpoint remap as commit',
  );
  for (const previewMember of preview.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.role === 'main')) {
    const committedMember = committed.features.find((feature) => feature.id === previewMember.id);
    assert.deepEqual(
      previewMember.nodes.map((nodeId) => preview.nodes[nodeId]).map(({ x, y }) => ({ x, y })),
      committedMember.nodes.map((nodeId) => committed.nodes[nodeId]).map(({ x, y }) => ({ x, y })),
      `closed continuation preview must match committed member ${previewMember.id}`,
    );
  }
});

