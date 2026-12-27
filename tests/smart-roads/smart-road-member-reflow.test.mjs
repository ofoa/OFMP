import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, connectRoads, createProject } from "../../src/editor/model/model.js";
import { insertAt } from "../../src/editor/geometry/geometry.js";
import { deleteNodes } from "../../src/editor/geometry/node-edit.js";
import { moveObjects } from "../../src/editor/geometry/object-edit.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import {
  continueSmartRoadMembers,
  expectedMemberPath,
  reflowSmartRoadMembers,
  reverseSmartMember,
} from "../../src/smart-roads/model/member-reflow.js";
import {
  connectSmartRoadCrossings,
  disconnectSmartRoadAt,
  mergeSmartRoadsAtNodes,
  splitSmartRoadAt,
} from "../../src/smart-roads/model/smart-topology.js";
import { setRoadStructureSpan, setWholeRoadStructure } from "../../src/smart-roads/model/structure-edit.js";
import { setSmartRoadName, changeRoadMode, applyRoadProfile, roadProfile } from "../../src/smart-roads/model/profile.js";
import { reverseDirection } from "../../src/editor/model/properties.js";
import { releaseSmartRoadForDeletedMember } from "../../src/smart-roads/model/smart-member.js";
import { manualIntervals } from "../../src/smart-roads/model/manual-sections.js";
import { atDistance, measure } from "../../src/editor/geometry/line-math.js";
import { removeFeature, validateProject } from "../../src/editor/model/model.js";
import { connectPaths } from "../../src/editor/geometry/connect-paths.js";
import { smoothPreview, applySmoothing } from "../../src/editor/geometry/smooth-line.js";
import { serializeProject } from "../../src/editor/model/layered-schema.js";
import { simplifyPreview, applySimplification } from "../../src/editor/geometry/simplify.js";

globalThis.crypto ??= webcrypto;

function smartRoad(project, points) {
  const road = addFeature(project, 'primary', points);
  road.extensions.smartRoad = {
    enabled: true,
    mode: 'divided',
    forwardWidth: 8,
    backwardWidth: 8,
    medianWidth: 3,
    sideLeft: false,
    sideRight: false,
  };
  return road;
}

function forwardMember(project, road) {
  const scene = deriveSmartProject(project, 1);
  const displayed = scene.features.find(
    (feature) => feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward',
  );
  assert.ok(displayed, 'the divided road has a forward carriageway');
  const member = detachRoadPart(project, scene, displayed);
  assert.ok(member, 'the displayed carriageway materialises as a persistent member');
  return member;
}

test('inserted bridge and tunnel boundaries stay local when the source is dragged repeatedly',()=>{
  for(const kind of ['bridge','tunnel']){
    const project=createProject(),road=smartRoad(project,[{x:0,y:0},{x:300,y:0}]),child=forwardMember(project,road);
    const path=measure(child.nodes.map(id=>project.nodes[id]));
    setRoadStructureSpan(project,child,atDistance(path,path.length*.3),atDistance(path,path.length*.6),kind);
    assert.equal(child.spans.length,1);
    const spanId=child.spans[0].id;
    for(const dy of [20,-30,0,50]){
      project.nodes[road.nodes.at(-1)].y=dy;reflowSmartRoadMembers(project,road);
      const span=child.spans.find(s=>s.id===spanId),line=measure(child.nodes.map(id=>project.nodes[id]));
      assert.ok(span,kind+' disappeared');
      const a=line.stations[child.nodes.indexOf(span.from)]/line.length,b=line.stations[child.nodes.indexOf(span.to)]/line.length;
      assert.ok(Math.abs(a-.3)<1e-6&&Math.abs(b-.6)<1e-6,kind+' expanded to '+a+'..'+b);
      assert.equal(child.structure,'ground');
    }
    validateProject(project);
  }
});

test('deleting a physical path removes its smart source and keeps sibling geometry as ordinary paths', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 120, y: 0 }]);
  const first = forwardMember(project, road);
  const otherDisplay = deriveSmartProject(project, 1).features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward');
  const sibling = detachRoadPart(project, deriveSmartProject(project, 1), otherDisplay);
  const before = sibling.nodes.map((id) => ({ ...project.nodes[id] }));
  releaseSmartRoadForDeletedMember(project, first);
  removeFeature(project, first.id);
  assert.equal(project.features.some((feature) => feature.id === road.id), false);
  assert.equal(sibling.extensions.smartPart, undefined);
  assert.deepEqual(sibling.nodes.map((id) => project.nodes[id]), before);
  validateProject(project);
});

test('deleting one frontage keeps the smart source and opposite frontage', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 120, y: 0 }]);
  road.extensions.smartRoad.sideLeft = true;
  road.extensions.smartRoad.sideRight = true;
  const displayed = deriveSmartProject(project, 1).features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'side-Left');
  assert.ok(displayed);
  const left = detachRoadPart(project, deriveSmartProject(project, 1), displayed);
  const sourceNodes = [...road.nodes];
  deleteNodes(project, left, [left.nodes[0]]);
  assert.deepEqual(road.nodes, sourceNodes, 'editing a frontage endpoint must not trim the source');
  releaseSmartRoadForDeletedMember(project, left);
  removeFeature(project, left.id);
  assert.ok(project.features.includes(road));
  assert.deepEqual(road.nodes, sourceNodes);
  assert.ok(road.extensions.smartRoadSections.some((section) =>
    section.side === 'left' && section.enabled === false));
  const remaining = deriveSmartProject(project, 2).features.filter((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'side');
  assert.ok(remaining.some((feature) => feature.extensions.smartPart.band === 'side-Right'));
  assert.ok(!remaining.some((feature) => feature.extensions.smartPart.band === 'side-Left'));
  validateProject(project);
});

test('adding a frontage interval keeps it local and accepts profile width and gap edits', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  road.extensions.smartRoadSections = [{ id: 'section', side: 'left', enabled: true,
    from: 0.25, to: 0.75 }];
  const fronts = () => deriveSmartProject(project).features.filter((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'side');
  let sides = fronts();
  assert.equal(sides.length, 1);
  assert.equal(sides[0].extensions.smartPart.band, 'side-Left');
  assert.ok(sides[0].extensions.smartPart.sourceFrom >= 0.24);
  assert.ok(sides[0].extensions.smartPart.sourceTo <= 0.76);
  applyRoadProfile(project, road, { ...roadProfile(road), sideWidth: 6, sideGap: 4 });
  sides = fronts();
  assert.equal(sides.length, 1);
  assert.equal(sides[0].style.widthM, 6);
  road.extensions.smartRoadSections.push({ id: 'remove', side: 'left', enabled: false,
    from: 0.4, to: 0.6 });
  sides = fronts();
  assert.equal(sides.length, 2);
  assert.ok(sides.every((feature) => feature.extensions.smartPart.band === 'side-Left'));
  validateProject(project);
});

test('changing one-way and undivided form preserves the physical road width', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const divided = { ...road.extensions.smartRoad, mode: 'divided', forwardWidth: 9, backwardWidth: 7 };
  const one = changeRoadMode(project, road, divided, 'oneway', 16);
  assert.equal(one.forwardWidth, 16);
  const both = changeRoadMode(project, road, one, 'undivided', 16);
  assert.equal(both.forwardWidth + both.backwardWidth, 16);
});

test('opening a legacy undivided smart road preserves the profile and removes duplicate main paths', () => {
  const project = createProject();
  const source = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const member = forwardMember(project, source);
  source.extensions.smartRoad.mode = 'undivided';
  validateProject(project);
  assert.equal(source.extensions.smartRoad.mode, 'undivided');
  assert.equal(source.extensions.smartRoad.enabled, true);
  assert.equal(project.features.includes(member), false);
  const remainingParts = deriveSmartProject(project, 2).features.filter((feature) =>
    feature.extensions?.smartPart?.parent === source.id);
  assert.equal(remainingParts.length, 1, 'the smart source has one displayed path and no duplicate carriageway');
});

test('deleting inherited end nodes on both carriageways keeps source geometry local', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 80, y: 0 },
    { x: 120, y: 0 }, { x: 160, y: 0 },
  ]);
  const scene = deriveSmartProject(project, 1);
  const members = ['forward', 'backward'].map((band) => {
    const displayed = scene.features.find((feature) =>
      feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === band);
    assert.ok(displayed);
    return detachRoadPart(project, scene, displayed);
  });
  assert.ok(members.every((member) => member.extensions.smartPart.baseline.some((entry) => entry.sourceNodeId === road.nodes[0])));
  for (const member of members) {
    const end = [member.nodes[0], member.nodes.at(-1)].find((id) => project.nodes[id].x === 0);
    assert.ok(end);
    deleteNodes(project, member, [end]);
  }
  assert.equal(road.nodes.length, 5, 'member endpoint deletion must not trim the source');
  assert.equal(project.nodes[road.nodes[0]].x, 0);
  assert.equal(members[0].nodes.length, 4);
  assert.equal(members[1].nodes.length, 4);
  validateProject(project);
});

test('local crossing candidates connect real carriageways without scanning unrelated roads', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const crossing = addFeature(project, 'street', [{ x: 50, y: -50 }, { x: 50, y: 50 }]);
  for (let i = 0; i < 100; i++) addFeature(project, 'street', [
    { x: 10000 + i * 100, y: 0 }, { x: 10000 + i * 100, y: 100 },
  ]);
  const candidates = [road, crossing];
  const lookup = (id) => candidates.find((feature) => feature.id === id);
  const members = connectSmartRoadCrossings(project, road, {
    candidates, children: [], lookup,
    ownersOf: (id) => project.features.filter((feature) => feature.nodes.includes(id)),
  });
  assert.equal(members.length, 2);
  assert.ok(project.features.filter((feature) => members.includes(feature.id)).every((member) =>
    member.nodes.some((id) => Math.abs(project.nodes[id].x - 50) < 1e-6)));
  assert.ok(project.features.filter((feature) => members.includes(feature.id)).every((member) =>
    manualIntervals(project, member).length === 0), 'automatic crossing nodes are not manual geometry edits');
});
test('a short side street can cross an offset member outside the centreline query', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 20, y: 100 }, { x: 200, y: 100 }]);
  const scene = deriveSmartProject(project, 1);
  const preview = scene.features.find(f => f.extensions?.smartPart?.parent === road.id &&
    f.extensions.smartPart.band === 'forward');
  const y = scene.nodes[preview.nodes[0]].y;
  const crossing = addFeature(project, 'street', [{ x: 90, y: y - 1 }, { x: 90, y: y + 1 }]);
  const result = connectSmartRoadCrossings(project, road, {
    candidates: [road],
    children: [],
    candidatesFor: member => member.nodes.some(id => Math.abs(project.nodes[id].y - y) < 1e-6) ? [crossing] : [],
  });
  assert.equal(crossing.nodes.length, 3);
  assert.ok(project.features.some(f => result.includes(f.id) &&
    f.nodes.some(id => project.nodes[id].crossingPeers?.some(peer => peer.road === crossing.id))));
});
test('repeated median edits do not accumulate automatic member crossing nodes', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const crossing = addFeature(project, 'street', [{ x: 50, y: -50 }, { x: 50, y: 50 }]);
  connectSmartRoadCrossings(project, road);
  const physical = () => project.features.filter((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.role === 'main');
  const before = physical().map((feature) => feature.nodes.length);
  for (const medianWidth of [5, 3, 5, 3]) {
    applyRoadProfile(project, road, { ...roadProfile(road), medianWidth });
    connectSmartRoadCrossings(project, road);
  }
  assert.deepEqual(physical().map((feature) => feature.nodes.length), before);
  assert.equal(crossing.nodes.length, 4, 'only the two current carriageway crossings remain on the other road');
  assert.ok(physical().every((feature) => manualIntervals(project, feature).length === 0));
  validateProject(project);
});
test('crossing at an existing inherited vertex cleans up its obsolete peer without replacing the vertex', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 20, y: 100 }, { x: 120, y: 100 }, { x: 220, y: 100 }]);
  const member = forwardMember(project, road);
  const vertex = member.nodes.find(id => project.nodes[id].x === 120);
  assert.ok(vertex);
  const crossing = addFeature(project, 'street', [{ x: 120, y: 50 }, { x: 120, y: 170 }]);
  connectSmartRoadCrossings(project, road);
  const obsolete = crossing.nodes.find(id => project.nodes[id].y === project.nodes[vertex].y);
  assert.ok(obsolete);
  assert.equal(project.nodes[vertex].generatedBy, undefined);
  connectSmartRoadCrossings(project, road);
  assert.ok(project.nodes[vertex].crossingPeers?.some(peer => peer.node === obsolete));
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  assert.ok(reopened.nodes[vertex].crossingPeers?.some(peer => peer.node === obsolete));

  for (const id of road.nodes) project.nodes[id].y += 25;
  reflowSmartRoadMembers(project, road);
  connectSmartRoadCrossings(project, road);
  assert.ok(member.nodes.includes(vertex));
  assert.ok(!crossing.nodes.includes(obsolete));
  assert.equal(crossing.nodes.length, 4, 'only the two crossings at the new position remain');
});

test('obsolete member crossing keeps the independent coincident nodes of other roads', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const scene = deriveSmartProject(project, 1);
  const preview = scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward');
  const crossingY = scene.nodes[preview.nodes[0]].y;
  const vertical = addFeature(project, 'street', [{ x: 50, y: -50 }, { x: 50, y: 50 }]);
  const horizontal = addFeature(project, 'street', [{ x: 0, y: crossingY }, { x: 100, y: crossingY }]);
  connectRoads(project, horizontal);
  connectSmartRoadCrossings(project, road);
  const first = vertical.nodes.find((id) => Math.abs(project.nodes[id].y - crossingY) < 1e-6);
  const second = horizontal.nodes.find((id) => Math.abs(project.nodes[id].x - 50) < 1e-6);
  assert.ok(first && second && first !== second);
  applyRoadProfile(project, road, { ...roadProfile(road), medianWidth: 7 });
  connectSmartRoadCrossings(project, road);
  assert.ok(vertical.nodes.includes(first) && horizontal.nodes.includes(second));
  validateProject(project);
});

test('joining an ordinary path to a physical member keeps that member as the saved road', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 120, y: 0 }]);
  const member = forwardMember(project, road);
  const ordinary = addFeature(project, 'street', [
    { x: -50, y: project.nodes[member.nodes[0]].y },
    { ...project.nodes[member.nodes[0]] },
  ]);
  connectPaths(project, ordinary, member, ordinary.nodes.at(-1), member.nodes[0]);
  assert.equal(project.features.some((feature) => feature.id === member.id), false);
  assert.equal(ordinary.extensions.smartPart.parent, road.id);
  assert.equal(road.extensions.smartRoadRemovedMembers?.length || 0, 0);
  const replacement = deriveSmartProject(project, 2).features.filter((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward');
  assert.equal(replacement.length, 1);
  validateProject(project);
});

test('source-node insertion and deletion update only untouched member geometry', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 120, y: 100 },
    { x: 240, y: 100 },
  ]);
  const member = forwardMember(project, road);
  const initial = member.nodes.length;

  const inserted = insertAt(project, road, { x: 60, y: 100 });
  assert.equal(road.nodes.length, 4);
  assert.equal(member.nodes.length, initial + 1, 'an untouched physical member receives a normal matching node');
  assert.equal(member.extensions.smartPart.parent, road.id);

  deleteNodes(project, road, [inserted]);
  assert.equal(road.nodes.length, 3);
  assert.equal(member.nodes.length, initial, 'deleting a source node removes only its inherited child node');
  assert.equal(member.extensions.smartPart.parent, road.id, 'node editing never drops smart-road membership');
});

test('editing one materialised member keeps sibling geometry and source geometry local', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 },
  ]);
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  scene = deriveSmartProject(project, 2);
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward'));

  const sourceBefore = road.nodes.map((id) => ({ id, ...project.nodes[id] }));
  const siblingBefore = backward.nodes.map((id) => ({ id, ...project.nodes[id] }));
  const inserted = insertAt(project, forward, { x: 50, y: 5.5 });
  assert.equal(road.nodes.length, 3, 'a derived insertion must not add a source node');
  assert.equal(forward.nodes.length, 4);
  assert.deepEqual(road.nodes.map((id) => ({ id, ...project.nodes[id] })), sourceBefore);
  assert.deepEqual(backward.nodes.map((id) => ({ id, ...project.nodes[id] })), siblingBefore);

  deleteNodes(project, forward, [inserted]);
  assert.equal(road.nodes.length, 3, 'deleting a member station must not remove the source station');
  assert.equal(forward.nodes.length, 3);
  assert.deepEqual(road.nodes.map((id) => ({ id, ...project.nodes[id] })), sourceBefore);
  assert.deepEqual(backward.nodes.map((id) => ({ id, ...project.nodes[id] })), siblingBefore);
  validateProject(project);
});

test('continuing after a heavily edited member uses endpoint identity and keeps sibling offsets coherent', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  scene = deriveSmartProject(project, 2);
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward'));
  const before = road.nodes.map((id) => ({ ...project.nodes[id], id }));

  // Keep the endpoint identities but move every physical point of one member.
  forward.nodes.forEach((id, index) => {
    project.nodes[id].x += index * 7 - 5;
    project.nodes[id].y += index % 2 ? 31 : -19;
  });
  const oldPhysical = new Map([forward, backward].map((member) => [member.id,
    member.nodes.map((id) => ({ id, ...project.nodes[id] }))]));
  const turn = crypto.randomUUID(), end = crypto.randomUUID();
  project.nodes[turn] = { x: 160, y: 30 };
  project.nodes[end] = { x: 230, y: 90 };
  road.nodes.push(turn, end);
  continueSmartRoadMembers(project, road, before, false);

  const parentIds = new Set(road.nodes);
  for (const member of [forward, backward]) {
    const part = member.extensions.smartPart;
    const identities = (part.baseline || []).map((entry) => entry.sourceNodeId);
    assert.ok(identities.every((id) => parentIds.has(id)), 'member identities belong to the continued source');
    const links = part.baseline.map((entry) => entry.sourceLinkId);
    assert.equal(new Set(links).size, links.length, 'corners may share a source coordinate but retain distinct occurrence links');
    const endpointId = part.sourceReversed ? member.nodes[0] : member.nodes.at(-1);
    const endpoint = (part.baseline || []).find((entry) => entry.nodeId === endpointId);
    assert.equal(endpoint?.sourceNodeId, end, 'the new endpoint is matched by identity, not coordinates');
    const old = oldPhysical.get(member.id);
    assert.deepEqual(member.nodes.slice(0, old.length).map((id) => ({ id, ...project.nodes[id] })), old,
      'continuation does not move, remove, or reorder existing member nodes');
  }
  assert.equal(forward.extensions.smartPart.baseline.length, backward.extensions.smartPart.baseline.length);
  assert.equal(forward.nodes.length, backward.nodes.length);
  const expected = expectedMemberPath(project, road, backward.extensions.smartPart);
  const expectedMeasured = measure(expected);
  const addedSourceIds = new Set([turn, end]);
  const backwardPart = backward.extensions.smartPart;
  const backwardLocalEnd = backwardPart.sourceReversed ? 0 : 1;
  const backwardEndpointId = backwardLocalEnd === 0 ? backward.nodes[0] : backward.nodes.at(-1);
  const backwardExpectedEnd = atDistance(expectedMeasured, backwardLocalEnd * expectedMeasured.length);
  const backwardActualEnd = project.nodes[backwardEndpointId];
  const backwardDelta = {
    x: backwardActualEnd.x - backwardExpectedEnd.x,
    y: backwardActualEnd.y - backwardExpectedEnd.y,
  };
  for (const entry of backward.extensions.smartPart.baseline.filter((item) => addedSourceIds.has(item.sourceNodeId))) {
    const actual = project.nodes[entry.nodeId];
    const local = entry.fraction;
    const expectedPoint = atDistance(expectedMeasured, local * expectedMeasured.length);
    assert.ok(expectedPoint && Math.hypot(actual.x - expectedPoint.x - backwardDelta.x, actual.y - expectedPoint.y - backwardDelta.y) < 1e-6,
      'new sibling vertices continue through the retained physical endpoint');
  }
  validateProject(project);
});

test('continuation maps logical source ends to the correct physical end for reversed members', () => {
  for (const atStart of [true, false]) {
    const project = createProject();
    const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 120, y: 0 }]);
    const member = forwardMember(project, road);
    reverseDirection(member);
    assert.equal(reverseSmartMember(member), true);
    const before = road.nodes.map((id) => ({ ...project.nodes[id], id }));
    const oldMember = member.nodes.map((id) => ({ id, ...project.nodes[id] }));
    const first = crypto.randomUUID(), second = crypto.randomUUID();
    project.nodes[first] = { x: -70, y: 25 };
    project.nodes[second] = { x: -140, y: 40 };
    if (atStart) road.nodes.unshift(second, first);
    else {
      project.nodes[first] = { x: 190, y: 25 };
      project.nodes[second] = { x: 260, y: 40 };
      road.nodes.push(first, second);
    }
    continueSmartRoadMembers(project, road, before, atStart);
    const retained = atStart ? member.nodes.slice(0, oldMember.length) : member.nodes.slice(-oldMember.length);
    assert.deepEqual(retained.map((id) => ({ id, ...project.nodes[id] })), oldMember,
      'reversed-member continuation keeps every old node and coordinate');
    const part = member.extensions.smartPart;
    const expectedEndpoint = atStart ? second : second;
    const endpointId = part.sourceReversed
      ? (atStart ? member.nodes.at(-1) : member.nodes[0])
      : (atStart ? member.nodes[0] : member.nodes.at(-1));
    assert.equal(part.baseline.find((entry) => entry.nodeId === endpointId)?.sourceNodeId, expectedEndpoint,
      'the physical endpoint is bound to the logical source endpoint');
    assert.deepEqual(road.nodes.map((id) => ({ ...project.nodes[id], id })).filter((item) =>
      before.some((old) => old.id === item.id)), before,
      'continuation does not alter source node identity or coordinates');
    validateProject(project);
  }
});

test('deleting a middle source vertex before continuation keeps surviving topology append-only', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 0 }, { x: 80, y: 18 }, { x: 160, y: -6 }, { x: 240, y: 0 },
  ]);
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  scene = deriveSmartProject(project, 2);
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward'));
  const removed = road.nodes[1];
  deleteNodes(project, road, [removed]);
  const beforeContinuation = new Map([road, forward, backward].map((feature) => [feature.id,
    feature.nodes.map((id) => ({ id, ...project.nodes[id] }))]));
  const next = crypto.randomUUID();
  project.nodes[next] = { x: 330, y: 30 };
  const oldSource = road.nodes.map((id) => ({ id, ...project.nodes[id] }));
  road.nodes.push(next);
  continueSmartRoadMembers(project, road, oldSource, false);
  for (const feature of [road, forward, backward]) {
    const old = beforeContinuation.get(feature.id);
    assert.deepEqual(feature.nodes.slice(0, old.length).map((id) => ({ id, ...project.nodes[id] })), old,
      'continuation retains every surviving node after a prior deletion');
  }
  assert.equal(road.nodes.at(-1), next);
  assert.ok([forward, backward].every((member) => {
    const part = member.extensions.smartPart;
    return part.baseline.some((entry) => entry.sourceNodeId === next);
  }));
  validateProject(project);
});

test('disconnecting a shared smart-road endpoint preserves logical identity on every member', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 240, y: 20 }]);
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  scene = deriveSmartProject(project, 2);
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward'));
  const shared = addFeature(project, 'street', [{ x: -60, y: 0 }, { x: 0, y: 0 }]);
  // Model a real shared endpoint; equal coordinates alone are not shared
  // topology in the editor's node store.
  const detachedCopy = shared.nodes.at(-1);
  shared.nodes[1] = road.nodes[0];
  delete project.nodes[detachedCopy];
  assert.equal(shared.nodes.at(-1), road.nodes[0]);
  const oldSourceStart = road.nodes[0];
  const [remaining] = disconnectSmartRoadAt(project, road, oldSourceStart);
  assert.equal(remaining, road);
  assert.notEqual(road.nodes[0], oldSourceStart, 'a shared endpoint is detached to a new source node');
  for (const member of [forward, backward]) {
    const part = member.extensions.smartPart;
    const start = part.sourceReversed ? member.nodes.at(-1) : member.nodes[0];
    assert.equal(part.baseline.find((entry) => entry.nodeId === start)?.sourceNodeId, road.nodes[0],
      'all members follow the new source endpoint identity');
  }
  validateProject(project);
});

test('continuation skips a member whose corresponding source endpoint became an interior point', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 120, y: 0 }]);
  let scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  scene = deriveSmartProject(project, 2);
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'backward'));
  const oldSource = road.nodes.map((id) => ({ id, ...project.nodes[id] }));
  const extension = crypto.randomUUID();
  project.nodes[extension] = { x: 180, y: 30 };
  forward.nodes.push(extension);
  const beforeSkipped = forward.nodes.map((id) => ({ id, ...project.nodes[id] }));
  const next = crypto.randomUUID();
  project.nodes[next] = { x: 240, y: 50 };
  road.nodes.push(next);
  continueSmartRoadMembers(project, road, oldSource, false);
  assert.deepEqual(forward.nodes.map((id) => ({ id, ...project.nodes[id] })), beforeSkipped,
    'a member with the old source endpoint in its interior receives no continuation nodes');
  assert.ok(backward.extensions.smartPart.baseline.some((entry) => entry.sourceNodeId === next),
    'eligible sibling members still continue normally');
  validateProject(project);
});

test('continuation regenerates only the new edited-member section at the current centreline offset', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const scene = deriveSmartProject(project, 1);
  const member = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === road.id && feature.extensions.smartPart.band === 'forward'));
  const before = road.nodes.map((id) => ({ id, ...project.nodes[id] }));
  // Deliberately move the existing physical member; those nodes are a local
  // edit and must remain byte-for-byte unchanged by continuation.
  for (const [index, id] of member.nodes.entries()) {
    project.nodes[id].x += index * 9;
    project.nodes[id].y += index % 2 ? 22 : -11;
  }
  const oldMember = member.nodes.map((id) => ({ id, ...project.nodes[id] }));
  const next = crypto.randomUUID();
  project.nodes[next] = { x: 180, y: 36 };
  road.nodes.push(next);
  continueSmartRoadMembers(project, road, before, false);
  assert.deepEqual(member.nodes.slice(0, oldMember.length).map((id) => ({ id, ...project.nodes[id] })), oldMember);
  const part = member.extensions.smartPart;
  const expected = measure(expectedMemberPath(project, road, part));
  const localEnd = part.sourceReversed ? 0 : 1;
  const endpointId = localEnd === 0 ? member.nodes[0] : member.nodes.at(-1);
  const expectedEnd = atDistance(expected, localEnd * expected.length);
  const actualEnd = project.nodes[endpointId];
  const delta = { x: actualEnd.x - expectedEnd.x, y: actualEnd.y - expectedEnd.y };
  const appended = member.nodes.slice(oldMember.length);
  assert.ok(appended.length > 0);
  for (const id of appended) {
    const entry = part.baseline.find((item) => item.nodeId === id);
    const point = atDistance(expected, entry.fraction * expected.length);
    assert.ok(Math.hypot(project.nodes[id].x - point.x - delta.x, project.nodes[id].y - point.y - delta.y) < 1e-6);
  }
  validateProject(project);
});

test('whole and partial smart-road structure edits stay synchronized on persistent main paths', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 240, y: 100 },
  ]);
  const member = forwardMember(project, road);
  setWholeRoadStructure(project, road, 'bridge');
  assert.equal(road.structure, 'ground');
  assert.deepEqual(road.spans, []);
  assert.equal(member.structure, 'bridge');
  assert.equal(member.spans.length, 1);

  setRoadStructureSpan(project, road, { x: 80, y: 100 }, { x: 160, y: 100 }, 'ground');
  assert.equal(road.structure, 'ground');
  assert.deepEqual(road.spans, []);
  assert.equal(member.structure, 'ground');
  assert.equal(member.spans.length, 3, 'both physical directions receive the same source interval operation');
  assert.ok(member.nodes.length >= 4, 'structure boundaries are normal nodes on the member path');

  setSmartRoadName(project, road, '测试大道');
  assert.equal(member.name, '测试大道');
});

test('merging smart roads keeps inherited bridge spans on the merged carriageway', () => {
  const project = createProject();
  const first = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const second = smartRoad(project, [{ x: 100, y: 0 }, { x: 200, y: 0 }]);
  forwardMember(project, second);
  const sourceLine = measure(second.nodes.map((id) => project.nodes[id]));
  setRoadStructureSpan(project, second, atDistance(sourceLine, sourceLine.length * 0.2),
    atDistance(sourceLine, sourceLine.length * 0.8), 'bridge');
  mergeSmartRoadsAtNodes(project, first, second, first.nodes.at(-1), second.nodes[0]);
  const mergedChild = project.features.find(
    (feature) => feature.extensions?.smartPart?.parent === first.id && feature.extensions.smartPart.band === 'forward',
  );
  assert.ok(mergedChild);
  assert.ok(mergedChild.spans.some((span) => span.kind === 'bridge'), 'merged carriageway lost inherited bridge span');
  validateProject(project);
});

test('centreline structure boundaries follow corresponding carriageway sections after bends', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 0 }, { x: 35, y: 0 }, { x: 35, y: 110 }]);
  setRoadStructureSpan(project, road, { x: 35, y: 28 }, { x: 35, y: 58 }, 'tunnel');
  const members = project.features.filter(f => f.extensions?.smartPart?.parent === road.id);
  assert.equal(members.length, 2);
  for (const member of members) {
    const span = member.spans.find(item => item.kind === 'tunnel');
    const ends = [span.from, span.to].map(id => project.nodes[id].y).sort((a, b) => a - b);
    assert.ok(Math.abs(ends[0] - 28) < 1e-7 && Math.abs(ends[1] - 58) < 1e-7, ends.join(', '));
  }
  assert.deepEqual(road.spans, []);
});

test('centreline structure spans survive layered save, reload and a second save on physical members', () => {
  const project = createProject();
  const road = smartRoad(project, [{ x: 0, y: 100 }, { x: 240, y: 100 }]);
  setRoadStructureSpan(project, road, { x: 60, y: 100 }, { x: 180, y: 100 }, 'bridge');
  assert.deepEqual(road.spans, []);
  const before = project.features.filter((feature) => feature.extensions?.smartPart?.parent === road.id);
  assert.equal(before.length, 2);
  assert.ok(before.every((feature) => feature.spans.some((span) => span.kind === 'bridge')));

  const restored = validateProject(JSON.parse(serializeProject(project)));
  const restoredMembers = restored.features.filter((feature) => feature.extensions?.smartPart?.parent === road.id);
  assert.equal(restoredMembers.length, 2);
  assert.ok(restoredMembers.every((feature) => feature.spans.some((span) => span.kind === 'bridge')));
  const restoredScene = deriveSmartProject(restored).features.filter(
    (feature) => feature.extensions?.smartPart?.parent === road.id,
  );
  assert.ok(restoredScene.every((feature) => feature.spans.some((span) => span.kind === 'bridge')));

  const twiceRestored = validateProject(JSON.parse(serializeProject(restored)));
  const twiceRestoredMembers = twiceRestored.features.filter(
    (feature) => feature.extensions?.smartPart?.parent === road.id,
  );
  assert.equal(twiceRestoredMembers.length, 2);
  assert.ok(twiceRestoredMembers.every((feature) => feature.spans.some((span) => span.kind === 'bridge')));
});

test('editing a centreline only changes its interval of a joined physical road', () => {
  const project = createProject();
  const first = smartRoad(project, [{ x: 0, y: 100 }, { x: 100, y: 100 }]);
  const second = smartRoad(project, [{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  const memberA = forwardMember(project, first), memberB = forwardMember(project, second);
  const joined = connectPaths(project, memberA, memberB, memberA.nodes.at(-1), memberB.nodes[0]);
  setRoadStructureSpan(project, first, { x: 15, y: 100 }, { x: 45, y: 100 }, 'bridge');
  setRoadStructureSpan(project, second, { x: 130, y: 100 }, { x: 160, y: 100 }, 'tunnel');
  assert.deepEqual(joined.spans.map(span => [span.kind, project.nodes[span.from].x, project.nodes[span.to].x]), [
    ['bridge', 15, 45], ['tunnel', 130, 160],
  ]);
  assert.deepEqual(first.spans, []);
  assert.deepEqual(second.spans, []);
  validateProject(project);
});

test('adding and deleting sharp source corners reconciles an untouched member exactly like a fresh band', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 120, y: 100 },
    { x: 120, y: 220 },
    { x: 0, y: 220 },
  ]);
  const member = forwardMember(project, road);
  const inserted = insertAt(project, road, { x: 60, y: 100 });
  project.nodes[inserted].y = 55;
  reflowSmartRoadMembers(project, road);
  assert.deepEqual(
    member.nodes.map((id) => project.nodes[id]),
    expectedMemberPath(project, road, member.extensions.smartPart).map(({ x, y }) => ({ x, y })),
  );

  deleteNodes(project, road, [road.nodes[2]]);
  assert.deepEqual(
    member.nodes.map((id) => project.nodes[id]),
    expectedMemberPath(project, road, member.extensions.smartPart).map(({ x, y }) => ({ x, y })),
    'a removed corner cannot leave a stale fraction that folds one carriageway across the other',
  );
  assert.equal(new Set(member.nodes).size, member.nodes.length);
});

test('moving a source node leaves a manually shaped member interval alone', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 80, y: 100 },
    { x: 160, y: 100 },
    { x: 240, y: 100 },
  ]);
  const member = forwardMember(project, road);
  const locallyEdited = member.nodes[1];
  project.nodes[locallyEdited].y += 44;
  const manualPoint = { ...project.nodes[locallyEdited] };
  const inheritedEnd = member.nodes.at(-1);
  const oldEnd = { ...project.nodes[inheritedEnd] };

  project.nodes[road.nodes.at(-1)].y += 36;
  reflowSmartRoadMembers(project, road);

  assert.deepEqual(project.nodes[locallyEdited], manualPoint, 'the locally edited segment is never regenerated');
  assert.notDeepEqual(project.nodes[inheritedEnd], oldEnd, 'the untouched end continues to inherit source geometry');
  assert.equal(member.extensions.smartPart.parent, road.id);
});

test('continuing a source road extends an untouched physical member as one path', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 180, y: 100 },
  ]);
  const member = forwardMember(project, road);
  const before = road.nodes.map((id) => ({ ...project.nodes[id] }));
  const turn = crypto.randomUUID();
  const next = crypto.randomUUID();
  project.nodes[turn] = { x: 260, y: 100 };
  project.nodes[next] = { x: 320, y: 150 };
  road.nodes.push(turn, next);
  continueSmartRoadMembers(project, road, before, false);

  assert.equal(member.nodes.length, 4, 'continuation adds its turn and endpoint to the existing member path');
  assert.equal(member.extensions.smartPart.parent, road.id);
  assert.equal(member.extensions.smartPart.baseline.at(-1).nodeId, member.nodes.at(-1));
});

test('edited member then continuation then source smoothing protects only the edited interval', () => {
  const project = createProject();
  const source = smartRoad(project, [
    { x: 0, y: 0 }, { x: 50, y: 30 }, { x: 100, y: -20 },
    { x: 150, y: 30 }, { x: 200, y: 0 },
  ]);
  const scene = deriveSmartProject(project, 1);
  const forward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'forward'));
  const backward = detachRoadPart(project, scene, scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'backward'));
  assert.ok(forward && backward);

  // Locally reshape only the middle of one physical member.
  const editedIds = forward.nodes.slice(1, 4);
  for (const id of editedIds) project.nodes[id].y += 25;
  const editedBefore = new Map(editedIds.map((id) => [id, { ...project.nodes[id] }]));

  // Continue the source. The old source and both members are append-only:
  // every node that existed before continuation must retain its id and point.
  const oldSource = source.nodes.map((id) => ({ ...project.nodes[id], id }));
  const sourceBefore = new Map(source.nodes.map((id) => [id, { ...project.nodes[id] }]));
  const added = crypto.randomUUID();
  project.nodes[added] = { x: 260, y: 40 };
  source.nodes.push(added);
  const memberBefore = new Map(
    [forward, backward].flatMap((feature) => feature.nodes.map((id) => [id, { ...project.nodes[id] }])),
  );
  continueSmartRoadMembers(project, source, oldSource, false);
  for (const [id, point] of sourceBefore)
    assert.deepEqual(project.nodes[id], point, `continuation moved source node ${id}`);
  for (const [id, point] of memberBefore)
    assert.deepEqual(project.nodes[id], point, `continuation moved existing member node ${id}`);

  // Smooth the centreline after the continuation. Only the manually edited
  // interval may stay detached; the untouched backward member must follow the
  // same continuous offset algorithm over the changed source.
  const preview = smoothPreview(project, [source.id], 20);
  assert.ok(preview.bends > 0, 'fixture must exercise the real smoothing path');
  applySmoothing(project, preview);
  for (const [id, point] of editedBefore)
    assert.deepEqual(project.nodes[id], point, `source smoothing overwrote edited member node ${id}`);
  const expected = expectedMemberPath(project, source, backward.extensions.smartPart);
  const actual = backward.nodes.map((id) => project.nodes[id]);
  assert.equal(actual.length, expected.length, 'untouched member keeps the source sampling topology');
  assert.ok(actual.every((point, index) => Math.hypot(point.x - expected[index].x, point.y - expected[index].y) < 1e-6),
    'untouched member remains the continuous offset of the smoothed source');
});

test('shared node ids at different source occurrences get separate member links', () => {
  const project = createProject();
  const source = smartRoad(project, [
    { x: 0, y: 0 }, { x: 80, y: 0 }, { x: 0, y: 0 }, { x: 80, y: 40 },
  ]);
  // Deliberately reuse one global coordinate id at two non-adjacent source
  // occurrences.  A raw id comparison must not collapse these into one pair.
  source.nodes[2] = source.nodes[0];
  const scene = deriveSmartProject(project, 1);
  const displayed = scene.features.find((feature) =>
    feature.extensions?.smartPart?.parent === source.id && feature.extensions.smartPart.band === 'forward');
  const member = detachRoadPart(project, scene, displayed);
  const repeated = member.extensions.smartPart.baseline.filter((entry) => entry.sourceNodeId === source.nodes[0]);
  assert.ok(repeated.length >= 2, 'fixture must contain two occurrences of the shared source id');
  assert.equal(new Set(repeated.map((entry) => entry.sourceLinkId)).size, repeated.length,
    'each source occurrence has an explicit relation link');
  const before = source.nodes.map((id) => id);
  deleteNodes(project, member, [member.nodes[1]]);
  assert.deepEqual(source.nodes, before, 'member edit does not operate on every matching raw id');
});

test('moving every materialised member node away and back leaves no manual interval', () => {
  const project = createProject();
  const source = smartRoad(project, [
    { x: 0, y: 0 }, { x: 80, y: 20 }, { x: 160, y: -20 }, { x: 240, y: 0 },
  ]);
  const scene = deriveSmartProject(project, 1);
  const members = ['forward', 'backward'].map((band) => detachRoadPart(project, scene,
    scene.features.find((feature) => feature.extensions?.smartPart?.parent === source.id &&
      feature.extensions.smartPart.band === band)));
  for (const member of members) {
    const id = member.nodes[1], original = { ...project.nodes[id] };
    project.nodes[id].x += 17.25;
    project.nodes[id].y -= 9.5;
    project.nodes[id].x = original.x;
    project.nodes[id].y = original.y;
    assert.deepEqual(manualIntervals(project, member), [], 'a round-trip drag is not a local override');

    // Also cover the real snap path, which can return the same coordinate
    // under a detached id after a shared-node drag.
    const replacement = crypto.randomUUID();
    project.nodes[replacement] = { ...original };
    member.nodes[1] = replacement;
    assert.deepEqual(manualIntervals(project, member), [], 'an exact snap-back does not leave an id-only override');
  }
});

test('reversing a physical member survives later smart-road reflow', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 120, y: 100 },
    { x: 240, y: 140 },
  ]);
  const member = forwardMember(project, road),
    original = [...member.nodes];
  reverseDirection(member);
  assert.equal(reverseSmartMember(member), true);
  assert.deepEqual(member.nodes, original.reverse());

  project.nodes[road.nodes[1]].y += 20;
  reflowSmartRoadMembers(project, road);
  assert.deepEqual(
    member.nodes.map((id) => project.nodes[id]),
    expectedMemberPath(project, road, member.extensions.smartPart).map(({ x, y }) => ({ x, y })),
  );
  assert.equal(member.extensions.smartPart.sourceReversed, true);
});

test('inserting source nodes preserves a joined carriageway whose old seam nodes were removed', () => {
  const project = createProject();
  const first = smartRoad(project, [0, 100, 200].map(x => ({ x, y: 100 })));
  const second = smartRoad(project, [260, 360, 460].map(x => ({ x, y: 100 })));
  const firstMember = forwardMember(project, first);
  const secondMember = forwardMember(project, second);
  const oldEnd = firstMember.nodes.at(-1), oldStart = secondMember.nodes[0];
  const joined = connectPaths(project, firstMember, secondMember, oldEnd, oldStart);
  assert.equal(joined.extensions.additionalSmartParts.length, 1);
  const seam = [175, 285].map(x => {
    const id = crypto.randomUUID();
    project.nodes[id] = { x, y: 97 };
    return id;
  });
  const index = joined.nodes.indexOf(oldEnd);
  joined.nodes.splice(index, 2, ...seam);
  delete project.nodes[oldEnd];
  delete project.nodes[oldStart];
  const original = [...joined.nodes];
  const seamPoints = seam.map(id => ({ ...project.nodes[id] }));

  for (const [source, x] of [[first, 150], [second, 310]]) {
    const id = insertAt(project, source, { x, y: 100 }, { forceNew: true });
    project.nodes[id].y += 12;
    reflowSmartRoadMembers(project, source);
    assert.deepEqual(joined.nodes, original, 'reflow must not regrow removed ends across the surviving connector');
    assert.deepEqual(seam.map(id => project.nodes[id]), seamPoints);
  }
});

for (const operation of ['smooth', 'simplify']) for (const joined of [false, true])
test(`${operation} restores ordinary crossings on ${joined ? 'joined' : 'unjoined'} smart-road members`, () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 110, y: 40 }, { x: 135, y: 40 }, { x: 210, y: 85 }, { x: 285, y: 40 }, { x: 310, y: 40 },
  ]);
  const lead = joined && smartRoad(project, [{ x: 20, y: 40 }, { x: 110, y: 40 }]);
  let member = forwardMember(project, road);
  if (joined) {
    const preceding = forwardMember(project, lead);
    member = connectPaths(project, preceding, member, preceding.nodes.at(-1), member.nodes[0]);
    assert.equal(member.extensions.smartPart.parent, lead.id);
    assert.ok(member.extensions.additionalSmartParts?.some(part => part.parent === road.id));
  }
  const other = addFeature(project, 'street', operation === 'simplify'
    ? [{ x: 195, y: 10 }, { x: 195, y: 70 }]
    : [{ x: 195, y: 10 }, { x: 195, y: 140 }]);
  if (operation === 'simplify') {
    const preview = simplifyPreview(project, [road.id], 50);
    assert.ok(preview.after < preview.before);
    applySimplification(project, preview);
  } else {
    const preview = smoothPreview(project, [road.id], 12);
    assert.ok(preview.bends);
    const applied = applySmoothing(project, preview, { connectCrossings: !joined });
    if (joined)
      applySimplification(project, simplifyPreview(project, [road.id], 0.2), { recheckRoads: applied.smartRoads });
  }
  const crossings = (feature) => feature.nodes.map(id => project.nodes[id])
    .filter(node => node.generatedBy === 'road-crossing');
  const first = crossings(member).find(node => node.crossingPeers?.some(peer => peer.road === other.id));
  assert.ok(first, 'the member receives a normal crossing tied to the other road');
  assert.equal(crossings(road).length, 0);
  assert.ok(other.nodes.includes(first.crossingPeers.find(peer => peer.road === other.id).node));
  const oldY = first.y;
  for (const id of road.nodes) project.nodes[id].y += 12;
  reflowSmartRoadMembers(project, road);
  connectSmartRoadCrossings(project, road);
  assert.ok(crossings(member).some(node => Math.abs(node.y - oldY - 12) < 1e-5));
  assert.ok(other.nodes.length > 2);
});

test('smart-road crossings affect physical members but never editing centrelines', () => {
  const project = createProject();
  const horizontal = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 200, y: 100 },
  ]);
  const vertical = smartRoad(project, [
    { x: 100, y: 0 },
    { x: 100, y: 200 },
  ]);
  const hMember = forwardMember(project, horizontal);
  const vMember = forwardMember(project, vertical);
  connectSmartRoadCrossings(project, vertical);
  assert.equal(horizontal.nodes.length, 2);
  assert.equal(vertical.nodes.length, 2);
  assert.ok(hMember.nodes.length >= 3);
  assert.ok(vMember.nodes.length >= 3);
  const hCount = hMember.nodes.length;
  const vCount = vMember.nodes.length;
  const memberCount = project.features.filter((feature) => feature.extensions?.smartPart?.materialized).length;
  connectSmartRoadCrossings(project, vertical);
  assert.equal(horizontal.nodes.length, 2, 'reconnecting cannot alter a source centreline');
  assert.equal(vertical.nodes.length, 2);
  assert.equal(hMember.nodes.length, hCount, 'reconnecting cannot duplicate physical member nodes');
  assert.equal(vMember.nodes.length, vCount, JSON.stringify({
    h: hMember.nodes.map((id) => project.nodes[id]),
    v: vMember.nodes.map((id) => project.nodes[id]),
    all: project.features.filter((item) => item.extensions?.smartPart?.parent === vertical.id)
      .map((item) => ({ band: item.extensions.smartPart.band, points: item.nodes.map((id) => project.nodes[id]) })),
  }));
  assert.equal(
    project.features.filter((feature) => feature.extensions?.smartPart?.materialized).length,
    memberCount,
    'reconnecting cannot materialize a coincident road twice',
  );
});

test('splitting and disconnecting a smart source divide its persistent paths without orphaning them', () => {
  const project = createProject();
  const road = smartRoad(project, [
    { x: 0, y: 100 },
    { x: 120, y: 100 },
    { x: 240, y: 140 },
  ]);
  const member = forwardMember(project, road),
    splitNode = road.nodes[1],
    other = splitSmartRoadAt(project, road, splitNode),
    parts = project.features.filter((feature) => feature.extensions?.smartPart?.band === 'forward');
  assert.equal(parts.length, 2);
  assert.deepEqual(new Set(parts.map((feature) => feature.extensions.smartPart.parent)), new Set([road.id, other.id]));
  assert.ok(parts.every((feature) => feature.nodes.length >= 2));
  assert.ok(
    parts.some((feature) => feature.id === member.id),
    'the original physical path keeps its identity',
  );

  const end = other.nodes[0];
  assert.deepEqual(disconnectSmartRoadAt(project, other, end), [other]);
  assert.equal(other.style.startCap, 'butt');
});

test('merging compatible smart sources joins corresponding persistent paths onto one parent', () => {
  const project = createProject(),
    first = smartRoad(project, [
      { x: 0, y: 100 },
      { x: 120, y: 100 },
    ]),
    second = smartRoad(project, [
      { x: 120, y: 100 },
      { x: 300, y: 140 },
    ]),
    memberA = forwardMember(project, first),
    memberB = forwardMember(project, second);
  mergeSmartRoadsAtNodes(project, first, second, first.nodes.at(-1), second.nodes[0]);
  assert.equal(project.features.includes(second), false);
  assert.equal(memberA.extensions.smartPart.parent, first.id);
  assert.equal(project.features.includes(memberB), false);
  assert.equal(memberA.extensions.smartPart.sourceFrom, 0);
  assert.equal(memberA.extensions.smartPart.sourceTo, 1);
  assert.ok(memberA.nodes.length >= 3);
});

test('a same-type ordinary road can continue a smart road without losing the smart profile', () => {
  const project = createProject(),
    smart = smartRoad(project, [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]),
    ordinary = addFeature(project, 'primary', [
      { x: 100, y: 0 },
      { x: 220, y: 30 },
    ]);
  mergeSmartRoadsAtNodes(project, smart, ordinary, smart.nodes.at(-1), ordinary.nodes[0]);
  assert.equal(project.features.includes(ordinary), false);
  assert.equal(smart.extensions.smartRoad.enabled, true);
  assert.equal(smart.nodes.length, 3);
  const scene = deriveSmartProject(project, 2);
  const displayed = scene.features.filter(
    (feature) => feature.extensions?.smartPart?.parent === smart.id && feature.extensions.smartPart.role === 'main',
  );
  assert.ok(displayed.some((feature) => feature.nodes.some((id) => scene.nodes[id]?.x > 215)));
});

test('merging an ordinary path into a physical smart-road member retains its membership in either selection order', () => {
  for (const memberFirst of [true, false]) {
    const project = createProject();
    const source = smartRoad(project, [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const member = forwardMember(project, source);
    const endId = member.nodes.at(-1);
    const end = project.nodes[endId];
    const ordinary = addFeature(project, member.category, [
      { x: end.x, y: end.y }, { x: end.x + 70, y: end.y + 15 },
    ]);
    // addFeature follows drawing memory and may enable intelligent drawing.
    // This case specifically exercises an ordinary path, not a centreline.
    delete ordinary.extensions.smartRoad;
    ordinary.extensions.ordinaryRoad = true;
    const first = memberFirst ? member : ordinary;
    const second = memberFirst ? ordinary : member;
    const firstNode = memberFirst ? endId : ordinary.nodes[0];
    const secondNode = memberFirst ? ordinary.nodes[0] : endId;
    const result = mergeSmartRoadsAtNodes(project, first, second, firstNode, secondNode);
    assert.equal(result, first);
    assert.equal(project.features.includes(second), false);
    assert.equal(first.extensions.smartPart.parent, source.id);
    assert.equal(first.extensions.smartPart.materialized, true);
    assert.equal(source.extensions.smartRoadRemovedMembers?.length || 0, 0);
    assert.ok(first.nodes.some((id) => project.nodes[id].x > end.x + 60));
    reflowSmartRoadMembers(project, source);
    assert.ok(first.nodes.some((id) => project.nodes[id].x > end.x + 60), 'a source edit cannot erase the joined path');
    validateProject(project);
  }
});
