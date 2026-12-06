import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, separateLineNodes } from '../../src/editor/model/model.js';
import { connectionSelection, materializeConnectionSelection } from '../../src/editor/geometry/connection-selection.js';
import { joinPreview, applyJoin, connectorPreview, addConnectors, addRoundabout } from '../../src/editor/geometry/road-connections.js';
import { attachEngineeringGeneratedEndpoints } from '../../src/editor/ui/engineering-tool.js';
import { moveObjects, transformObjects } from '../../src/editor/geometry/object-edit.js';
import { manualIntervals } from '../../src/smart-roads/model/manual-sections.js';
import { reflowSmartRoadMembers } from '../../src/smart-roads/model/member-reflow.js';
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';
globalThis.crypto ??= webcrypto;
test('smart source selection expands once to all actual member paths without mutation', () => {
  const p = createProject(), source = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 500, y: 0 }]);
  const before = JSON.stringify(p), all = connectionSelection(p, [source.id]);
  assert.equal(all.features.length, 2);
  assert.ok(all.features.every(f => f.extensions.smartPart.parent === source.id));
  const duplicate = connectionSelection(p, [source.id, all.features[0].id]);
  assert.equal(duplicate.features.length, 2);
  assert.equal(JSON.stringify(p), before);
});
test('joining a smart branch joins both carriageways and leaves the centreline intact', () => {
  const p = createProject(), path = [{ x: 500, y: 100 }, { x: 500, y: 700 }],
    base = addFeature(p, 'primary', path, { extensions: { smartRoad: { enabled: false } }, properties: { oneway: 'yes' } }),
    source = addFeature(p, 'primary', [{ x: 100, y: 400 }, { x: 500, y: 400, targetPath: path }]);
  const original = source.nodes.map(id => ({ id, ...p.nodes[id] }));
  const selection = connectionSelection(p, [base.id, source.id]);
  const options = { radius: 12, precision: 2 };
  assert.equal(joinPreview(selection.scene, selection.features, null, null, options).length, 2);
  const saved = materializeConnectionSelection(p, selection);
  const result = applyJoin(p, joinPreview(p, saved, null, null, options), options);
  assert.equal(result.length, 2);
  assert.ok(result.every(f => f.extensions.smartPart.parent === source.id));
  assert.deepEqual(source.nodes.map(id => ({ id, ...p.nodes[id] })), original);
  const manual = result.flatMap(f => manualIntervals(p, f));
  assert.ok(manual.length === 2 && manual.every(range => range.to - range.from < 0.15),
    'only the replaced tail of each smart branch should become a manual interval: ' + JSON.stringify(manual));
  const farEnds = result.map(f => f.nodes.find(id => p.nodes[id].x < 110));
  const old = new Map(farEnds.map(id => [id, p.nodes[id].y]));
  for (const id of source.nodes) p.nodes[id].y += 20;
  reflowSmartRoadMembers(p, source);
  assert.ok(farEnds.every(id => Math.abs(p.nodes[id].y - old.get(id) - 20) < 1e-6));
});
test('channelizing two smart sources uses all four carriageways and ordinary connection code', () => {
  const p = createProject(), a = addFeature(p, 'primary', [{ x: 0, y: 250 }, { x: 500, y: 250 }]),
    b = addFeature(p, 'primary', [{ x: 250, y: 0 }, { x: 250, y: 500 }]);
  const selection = connectionSelection(p, [a.id, b.id]);
  assert.equal(selection.features.length, 4);
  const options = { radius: 12, precision: 2, category: 'primary_link', width: 5 };
  const preview = connectorPreview(selection.scene, selection.features, null, null, options);
  assert.equal(preview.length, 4);
  const saved = materializeConnectionSelection(p, selection);
  const result = addConnectors(p, connectorPreview(p, saved, null, null, options), options);
  assert.equal(result.length, 4);
  result.forEach(feature => connectSmartRoadCrossings(p, feature));
  assert.deepEqual(saved.map(member => manualIntervals(p, member)), [[], [], [], []],
    'attaching the generated connectors must not freeze inherited member geometry');
  const endpoints = result.flatMap(connector => [connector.nodes[0], connector.nodes.at(-1)]);
  const prior = new Map(endpoints.map(id => [id, { ...p.nodes[id] }]));
  for (const id of a.nodes) p.nodes[id].y += 30;
  const moved = reflowSmartRoadMembers(p, a);
  assert.equal(saved.filter(member => member.extensions.smartPart.parent === a.id &&
    moved.includes(member.id)).length, 2);
  assert.equal(endpoints.filter(id => Math.abs(p.nodes[id].y - prior.get(id).y - 30) < 1e-6).length, 4);
  assert.equal(endpoints.filter(id => Math.abs(p.nodes[id].y - prior.get(id).y) < 1e-6).length, 4);
  const coordinates = () => endpoints.map(id => [p.nodes[id].x, p.nodes[id].y]);
  const owners = new Set(saved.filter(f => f.extensions.smartPart.parent === a.id).map(f => f.id));
  const attached = new Set(saved.filter(f => owners.has(f.id)).flatMap(f =>
    f.nodes.flatMap(id => (p.nodes[id].crossingPeers || []).filter(peer => peer.endpoint).map(peer => peer.node))));
  const afterNodeDrag = coordinates();
  moveObjects(p, [a.id], { x: 50, y: 20 });
  assert.deepEqual(coordinates(), afterNodeDrag.map(([x, y], i) =>
    attached.has(endpoints[i]) ? [x + 50, y + 20] : [x, y]));
  const afterMove = coordinates();
  transformObjects(p, [a.id], { center: { x: 0, y: 0 }, scaleX: 2 });
  assert.deepEqual(coordinates(), afterMove.map(([x, y], i) =>
    attached.has(endpoints[i]) ? [x * 2, y] : [x, y]));
});

test('a smart target includes its parallel members without blocking the valid T join', () => {
  const p=createProject(),base=addFeature(p,'primary',[{x:500,y:100},{x:500,y:700}]);
  const target=connectionSelection(p,[base.id]),member=target.features[0],
    x=target.scene.nodes[member.nodes[0]].x;
  const branch=addFeature(p,'primary',[{x:100,y:400},{x,y:400}],{
    extensions:{smartRoad:{enabled:false}},properties:{oneway:'yes'}});
  const selected=connectionSelection(p,[base.id,branch.id]);
  assert.equal(selected.features.length,3);
  const options={radius:12,precision:2};
  assert.equal(joinPreview(selected.scene,selected.features,null,null,options).length,1);
  const saved=materializeConnectionSelection(p,selected);
  const [joined] = applyJoin(p,joinPreview(p,saved,null,null,options),options);
  const end = joined.nodes.at(-1), xBefore = p.nodes[end].x;
  for (const id of base.nodes) p.nodes[id].x += 25;
  reflowSmartRoadMembers(p, base);
  assert.ok(Math.abs(p.nodes[end].x - xBefore - 25) < 1e-6);
});

test('a joined smart branch follows a different smart road at its attached endpoint', () => {
  const p = createProject();
  const base = addFeature(p, 'primary', [{ x: 500, y: 100 }, { x: 500, y: 700 }]);
  const branch = addFeature(p, 'primary', [{ x: 100, y: 400 }, { x: 505, y: 400 }]);
  const paths = materializeConnectionSelection(p, connectionSelection(p, [base.id, branch.id]));
  const options = { radius: 12, precision: 2 };
  const joined = applyJoin(p, joinPreview(p, paths, null, null, options), options);
  assert.equal(joined.length, 2);
  const ends = joined.map(member => member.nodes.at(-1));
  const before = ends.map(id => p.nodes[id].x);
  for (const id of base.nodes) p.nodes[id].x += 25;
  reflowSmartRoadMembers(p, base);
  assert.deepEqual(ends.map(id => p.nodes[id].x), before.map(x => x + 25));
});

test('old channelized roads recover coincident endpoints when their project is reopened', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [{ x: 0, y: 100 }, { x: 400, y: 100 }]);
  const [member] = materializeConnectionSelection(p, connectionSelection(p, [source.id]));
  const y = p.nodes[member.nodes[0]].y;
  p.nodes['old-anchor'] = { x: 200, y };
  member.nodes.splice(1, 0, 'old-anchor');
  const branch = addFeature(p, 'primary_link', [{ id: 'old-anchor', x: 200, y }, { x: 210, y: 20 }], {
    properties: { oneway: 'yes' }, extensions: { generatedConnection: { radius: 20, precision: 2 } },
  });
  const reopened = JSON.parse(JSON.stringify(p));
  separateLineNodes(reopened);
  const savedSource = reopened.features.find(f => f.id === source.id);
  const endpoint = reopened.features.find(f => f.id === branch.id).nodes[0];
  for (const id of savedSource.nodes) reopened.nodes[id].y += 10;
  reflowSmartRoadMembers(reopened, savedSource);
  assert.equal(reopened.nodes[endpoint].y, y + 10);
});

test('an engineering road attaches to a smart member without freezing it', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [{ x: 0, y: 100 }, { x: 400, y: 100 }]);
  const [member] = materializeConnectionSelection(p, connectionSelection(p, [source.id]));
  const y = p.nodes[member.nodes[0]].y;
  const branch = addFeature(p, 'primary_link', [{ x: 200, y }, { x: 210, y: 20 }], {
    extensions: { smartRoad: { enabled: false } },
  });
  attachEngineeringGeneratedEndpoints(p, branch, [], [], 'road', 5, () => null, () => [member]);
  assert.deepEqual(manualIntervals(p, member), []);
  const endpoint = branch.nodes[0];
  for (const id of source.nodes) p.nodes[id].y += 10;
  reflowSmartRoadMembers(p, source);
  assert.equal(p.nodes[endpoint].y, y + 10);
});

test('roundabout crossings leave an inherited carriageway free to move', () => {
  const p = createProject();
  const source = addFeature(p, 'primary', [{ x: 0, y: 100 }, { x: 400, y: 100 }]);
  const members = materializeConnectionSelection(p, connectionSelection(p, [source.id]));
  const ring = addRoundabout(p, { x: 200, y: 110 }, 35);
  connectSmartRoadCrossings(p, ring);
  assert.ok(members.every(member => member.nodes.length > 2 && !manualIntervals(p, member).length));
  const ringNodes = ring.nodes.map(id => ({ ...p.nodes[id] }));
  for (const id of source.nodes) p.nodes[id].y += 10;
  reflowSmartRoadMembers(p, source);
  assert.deepEqual(ring.nodes.map(id => ({ ...p.nodes[id] })).filter(point => !point.generatedBy),
    ringNodes.filter(point => !point.generatedBy));
  assert.ok(members.every(member => member.nodes.every(id => Math.abs(p.nodes[id].y - 110) < 10)));
});

test('one join transaction can apply multiple disjoint T groups', () => {
  const p=createProject();
  const roads=[];
  for(const x of [0,500]) {
    const extra={extensions:{smartRoad:{enabled:false}},properties:{oneway:'yes'}};
    roads.push(addFeature(p,'primary',[{x:x-100,y:0},{x:x+100,y:0}],extra));
    roads.push(addFeature(p,'primary',[{x,y:-100},{x,y:0}],extra));
  }
  const preview=joinPreview(p,roads,null,null,{radius:12,precision:2});
  assert.equal(preview.length,2);
  assert.equal(new Set(preview.map(v=>v.branch.id)).size,2);
  assert.equal(applyJoin(p,preview).length,2);
});
