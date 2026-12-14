import test from 'node:test';
import assert from 'node:assert/strict';
import { savedFixture, trackPoints, curvedBank, explicitPick, surfaceMetrics } from '../helpers/platform-complex.mjs';
import { savedEndpointEdit } from '../helpers/platform-conflict-chain.mjs';
import { platformHostRails, previewPlatformPlan, applyPlatformPlan, commitPlatformEdit } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { PLATFORM_DEFAULTS } from '../../src/editor/geometry/alignment/platform.js';
import { platformEdit, platformDragGuide } from '../../src/editor/model/platforms.js';
import { validateProject, addFeature } from '../../src/editor/model/model.js';
import { splitLineAt } from '../../src/editor/geometry/geometry.js';

test('the latest saved endpoint edit preserves the distant part of both host railways and the distant station', () => {
  const project = savedFixture('platform-current-nov18-remote'), before = structuredClone(project);
  const { feature, edit } = savedEndpointEdit(project);
  assert.ok(edit?.surface);
  const center = measuredPath(edit.surface.center);
  assert.equal(commitPlatformEdit(project, feature, edit), true);
  for (const id of feature.extensions.railwayPlatform.tracks) {
    const old = trackPoints(before, id), current = measuredPath(trackPoints(project, id));
    const remote = old.filter(q => pathHit(center, q).d > 1500);
    assert.ok(remote.length > 100, 'the fixture must retain the actual long host');
    const error = Math.max(...remote.map(q => pathHit(current, q).d));
    assert.ok(error < 1e-7, `unrelated host geometry moved ${error}m`);
    const oldRail = before.features.find(f => f.id === id), newRail = project.features.find(f => f.id === id);
    for (const node of oldRail.nodes.filter(node => pathHit(center, before.nodes[node]).d > 1500)) {
      assert.ok(newRail.nodes.includes(node), 'even redundant distant nodes must not be cleaned up by a local station edit');
      assert.deepEqual(project.nodes[node], before.nodes[node]);
    }
  }
  for (const old of before.features.filter(f => f.extensions?.railwayPlatform && f.id !== feature.id)) {
    assert.deepEqual(project.features.find(f => f.id === old.id), old, `unrelated station ${old.id}`);
    assert.deepEqual(trackPoints(project, old.id), trackPoints(before, old.id));
  }
  const metrics = surfaceMetrics(project, feature);
  for (const side of metrics.clearance) assert.ok(side.min >= 1.65 && side.max < 2, JSON.stringify(metrics));
});

for (const reversed of [false, true]) for (const simplifyTolerance of [0, .2]) test(`bridge/tunnel nearest projection, reversed=${reversed}, simplify=${simplifyTolerance}`, () => {
  const { project, ids } = curvedBank({ count: 2, radius: 450, reversed });
  const snapshots = [];
  for (const id of ids) {
    const f = project.features.find(f => f.id === id);
    f.spans = [
      { id: id + '-bridge', kind: 'bridge', level: 1, from: f.nodes[62], to: f.nodes[104] },
      { id: id + '-tunnel', kind: 'tunnel', level: -1, from: f.nodes[138], to: f.nodes[178] },
      { id: id + '-short', kind: 'bridge', level: 2, from: f.nodes[118], to: f.nodes[119], custom: 'keep-me' },
      { id: id + '-end', kind: 'tunnel', level: -2, from: f.nodes[0], to: f.nodes[15] },
    ];
    snapshots.push({ id, spans: structuredClone(f.spans), anchors: Object.fromEntries(f.spans.flatMap(s => [s.from, s.to]).map(n => [n, { ...project.nodes[n] }])) });
  }
  const rails = platformHostRails(project), pick = explicitPick(rails, ids, 330);
  const plan = previewPlatformPlan(project, pick, { ...PLATFORM_DEFAULTS.island, shape: 'belly', length: 240, simplifyTolerance });
  assert.ok(plan?.points && !plan.sideFallback, 'a continuous host must remain one rail across its structures');
  const solved = new Map(plan.changes.map(c => [c.id, measuredPath(c.points)]));
  assert.ok(solved.size, 'the test must actually displace a track');
  const platform = applyPlatformPlan(project, plan);
  for (const { id, spans, anchors } of snapshots) {
    const f = project.features.find(f => f.id === id);
    assert.deepEqual(f.spans, spans, 'span identities, types, levels and order survive');
    for (const [node, old] of Object.entries(anchors)) {
      assert.ok(f.nodes.includes(node), 'the boundary must remain on its own railway');
      const path = solved.get(id) || measuredPath(trackPoints(project, id));
      const expected = pathHit(path, old), actual = project.nodes[node];
      assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-7,
        `boundary must be nearest projection, not a lateral warp: ${Math.hypot(actual.x - expected.x, actual.y - expected.y)}m`);
    }
  }
  for (let repeat = 0; repeat < 2; repeat++) {
    const previous = structuredClone(project);
    const rails = platformHostRails(project), guide = platformDragGuide(project, platform, rails);
    const q = platform.extensions.railwayPlatform.center[0], location = guide(q);
    const edit = platformEdit(project, platform, { kind: 'end', index: 0, q, originStation: location.baseStation + 8, guide }, rails);
    assert.ok(edit?.surface);
    assert.equal(commitPlatformEdit(project, platform, edit), true);
    for (const id of ids) {
      const f = project.features.find(f => f.id === id), old = previous.features.find(f => f.id === id);
      assert.deepEqual(f.spans, old.spans);
      const target = measuredPath(edit.changes.find(change => change.id === id)?.points || trackPoints(previous, id));
      for (const node of new Set(old.spans.flatMap(span => [span.from, span.to]))) {
        const expected = pathHit(target, previous.nodes[node]), actual = project.nodes[node];
        assert.ok(Math.hypot(expected.x - actual.x, expected.y - actual.y) < 1e-7);
      }
    }
    const restored = JSON.parse(JSON.stringify(project));
    validateProject(restored);
    for (const id of ids) assert.deepEqual(restored.features.find(f => f.id === id).spans, project.features.find(f => f.id === id).spans);
  }
});

test('host geometry is solved continuously when bridge boundaries differ between the two railways', () => {
  const { project, ids } = curvedBank({ count: 2, radius: 450 });
  const rails = platformHostRails(project), options = { ...PLATFORM_DEFAULTS.island, length: 240 };
  const ordinary = previewPlatformPlan(project, explicitPick(rails, ids, 330), options);
  project.features.find(f => f.id === ids[0]).spans = [{ id: 'host-bridge', kind: 'bridge', level: 1,
    from: project.features[0].nodes[100], to: project.features[0].nodes[190] }];
  const withSpans = platformHostRails(project);
  const plan = previewPlatformPlan(project, explicitPick(withSpans, ids, 330), options);
  assert.ok(plan?.points && !plan.sideFallback);
  assert.deepEqual(plan.changes.map(({ id, points }) => ({ id, points })), ordinary.changes.map(({ id, points }) => ({ id, points })),
    'structure boundaries must not split or remove a chosen host from the layout');
});

for (const reversed of [false, true]) test(`structure limits remain on split physical parts after another station edit, reversed=${reversed}`, () => {
  const { project, ids } = curvedBank({ count: 2, radius: 450, reversed });
  for (const id of ids) {
    const rail = project.features.find(f => f.id === id);
    rail.spans = [{ id: id + '-bridge', from: rail.nodes[90], to: rail.nodes[155], kind: 'bridge', level: 1 },
      { id: id + '-tunnel', from: rail.nodes[180], to: rail.nodes[220], kind: 'tunnel', level: -1 }];
  }
  const rails = platformHostRails(project), plan = previewPlatformPlan(project, explicitPick(rails, ids, 330),
    { ...PLATFORM_DEFAULTS.island, length: 240, simplifyTolerance: .2 });
  assert.ok(plan?.points && !plan.sideFallback);
  const platform = applyPlatformPlan(project, plan), parts = [];
  for (const id of ids) {
    const rail = project.features.find(f => f.id === id), cut = rail.spans[0].to;
    const second = splitLineAt(project, rail, cut);
    parts.push({ owner: id, rail }, { owner: id, rail: second });
  }
  const before = structuredClone(project), joined = platformHostRails(project);
  assert.equal(joined.length, 2, 'split parts still form two continuous solver hosts');
  const guide = platformDragGuide(project, platform, joined), q = platform.extensions.railwayPlatform.center[0];
  const location = guide(q);
  const edit = platformEdit(project, platform, { kind: 'end', index: 0, q, guide, originStation: location.baseStation + 8 }, joined);
  assert.ok(edit?.surface);
  assert.equal(commitPlatformEdit(project, platform, edit), true);
  for (const { owner, rail } of parts) {
    const original = before.features.find(f => f.id === rail.id);
    assert.deepEqual(rail.spans, original.spans);
    const path = measuredPath(edit.changes.find(c => c.id === owner).points);
    for (const span of rail.spans) for (const node of [span.from, span.to]) {
      assert.ok(rail.nodes.includes(node), 'a split part must retain its own structure boundaries');
      const expected = pathHit(path, before.nodes[node]), actual = project.nodes[node];
      assert.ok(Math.hypot(expected.x - actual.x, expected.y - actual.y) < 1e-7);
    }
  }
  for (let i = 0; i < parts.length; i += 2)
    assert.deepEqual(project.nodes[parts[i].rail.nodes.at(-1)], project.nodes[parts[i + 1].rail.nodes[0]], 'the split connection remains exact');
  validateProject(JSON.parse(JSON.stringify(project)));
});

test('continuous hosts do not make an unrelated overpassing railway part of the influence chain', () => {
  const { project, ids } = curvedBank({ count: 2, radius: 450 });
  const host = project.features.find(f => f.id === ids[0]);
  host.spans = [{ id: 'host-bridge', kind: 'bridge', level: 1, from: host.nodes[100], to: host.nodes[180] }];
  const crossing = addFeature(project, 'rail', trackPoints(project, ids[0]).map(({ x, y }) => ({ x, y: y + 1 })), { level: 4, structure: 'bridge' });
  const before = trackPoints(project, crossing.id), rails = platformHostRails(project);
  const plan = previewPlatformPlan(project, explicitPick(rails, ids, 330), { ...PLATFORM_DEFAULTS.island, length: 240 });
  assert.ok(plan?.points && !plan.sideFallback);
  assert.ok(!plan.changes.some(c => c.id === crossing.id));
  applyPlatformPlan(project, plan);
  assert.deepEqual(trackPoints(project, crossing.id), before);
});

test('repeated saved endpoint edits and reloads keep all distant geometry and other stations unchanged', () => {
  let project = savedFixture('platform-current-nov18-remote');
  const original = JSON.parse(JSON.stringify(validateProject(project))), first = savedEndpointEdit(project);
  assert.equal(commitPlatformEdit(project, first.feature, first.edit), true);
  for (const shift of [6, -4, 12]) {
    project = validateProject(JSON.parse(JSON.stringify(project)));
    const feature = project.features.find(f => f.id === first.feature.id), rails = platformHostRails(project);
    const guide = platformDragGuide(project, feature, rails), q = feature.extensions.railwayPlatform.center[0], location = guide(q);
    const edit = platformEdit(project, feature, { kind: 'end', index: 0, q, guide, originStation: location.baseStation + shift }, rails);
    assert.ok(edit?.surface);
    assert.equal(commitPlatformEdit(project, feature, edit), true);
    const center = measuredPath(edit.surface.center);
    for (const id of feature.extensions.railwayPlatform.tracks) {
      const path = measuredPath(trackPoints(project, id));
      const remote = trackPoints(original, id).filter(point => pathHit(center, point).d > 1500);
      assert.ok(Math.max(...remote.map(point => pathHit(path, point).d)) < 1e-7);
    }
    for (const old of original.features.filter(f => f.extensions?.railwayPlatform && f.id !== feature.id)) {
      const current = project.features.find(f => f.id === old.id);
      assert.deepEqual(JSON.parse(JSON.stringify(current)), JSON.parse(JSON.stringify(old)));
      assert.deepEqual(trackPoints(project, old.id), trackPoints(original, old.id));
    }
  }
});
