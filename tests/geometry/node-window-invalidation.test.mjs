import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetNodeWindows, nodeWindow, updateNodeWindows } from '../../src/editor/geometry/node-window.js';

test('incremental deletion drops obsolete smart-road render windows and updates surviving paths', () => {
  const project = { nodes: {
    left: { x: 0, y: 0 }, removed: { x: 30, y: 10 }, right: { x: 60, y: 0 },
    otherStart: { x: 0, y: 100 }, otherEnd: { x: 60, y: 100 },
  } };
  const member = { id: 'member', geometry: 'line', nodes: ['left', 'removed', 'right'] };
  const rendered = { ...member, nodes: [...member.nodes] };
  const other = { geometry: 'line', nodes: ['otherStart', 'otherEnd'] };
  const untouched = nodeWindow(project, other);
  nodeWindow(project, rendered);
  const surviving = nodeWindow(project, member);

  member.nodes = ['left', 'right'];
  delete project.nodes.removed;
  project.nodes.right.y = 20;
  updateNodeWindows(project, ['removed', 'right']);

  assert.notEqual(nodeWindow(project, member), surviving);
  assert.deepEqual(nodeWindow(project, member).visible(null).map(({ id }) => id), ['left', 'right']);
  assert.equal(nodeWindow(project, member).roots[0].y2, 20);
  assert.equal(nodeWindow(project, other), untouched);
  assert.doesNotThrow(() => updateNodeWindows(project, ['right']));
});

test('undo drops a displaced node window whose edited road also appeared in a render view', () => {
  const project = { nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } } };
  const road = { id: 'member', geometry: 'line', nodes: ['a', 'b'] };
  nodeWindow(project, road);

  project.nodes.inserted = { x: 50, y: 20 };
  road.nodes.splice(1, 0, 'inserted');
  const view = { nodes: Object.create(project.nodes) };
  nodeWindow(view, road);

  // History replaces the feature rather than mutating the one from the old scene.
  const restored = { ...road, nodes: ['a', 'b'] };
  project.features = [restored];
  forgetNodeWindows(project, [road], ['inserted']);
  delete project.nodes.inserted;
  project.nodes.b = { x: 100, y: 10 };
  updateNodeWindows(project, ['inserted', 'b']);
  assert.deepEqual(nodeWindow(project, restored).visible(null).map(({ q }) => q),
    [{ x: 0, y: 0 }, { x: 100, y: 10 }]);
});

test('undo unregisters the original nodes after an in-place polygon hole edit', () => {
  const project = { nodes: {
    a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 0, y: 100 },
    d: { x: 10, y: 10 }, e: { x: 30, y: 10 }, f: { x: 10, y: 30 },
  } };
  const polygon = { id: 'area', geometry: 'polygon', nodes: ['a', 'b', 'c'], holes: [['d', 'e', 'f']] };
  nodeWindow(project, polygon);

  project.nodes.first = { x: 25, y: 10 };
  project.nodes.second = { x: 20, y: 20 };
  polygon.holes[0].splice(1, 1, 'first', 'second');
  nodeWindow(project, polygon);

  const restored = { ...polygon, holes: [['d', 'e', 'f']] };
  project.features = [restored];
  forgetNodeWindows(project, [polygon], ['first', 'second']);
  delete project.nodes.first;
  delete project.nodes.second;
  project.nodes.e = { x: 30, y: 12 };
  updateNodeWindows(project, ['first', 'second', 'e']);
  assert.deepEqual(nodeWindow(project, restored).visible(null).filter(({ ring }) => ring).map(({ id }) => id),
    ['d', 'e', 'f']);
});

test('moving the closing node updates both ends of a long closed line', () => {
  const project = { nodes: {} };
  const feature = { geometry: 'line', nodes: [] };
  for (let i = 0; i < 160; i++) {
    const id = `ring-${i}`;
    project.nodes[id] = { x: i, y: 0 };
    feature.nodes.push(id);
  }
  feature.nodes.push(feature.nodes[0]);
  const index = nodeWindow(project, feature);
  assert.equal(index.nearest({ x: 0, y: 0 }, 1).id, feature.nodes[0]);
  project.nodes[feature.nodes[0]].y = 100;
  updateNodeWindows(project, [feature.nodes[0]]);
  assert.equal(nodeWindow(project, feature), index);
  const edges = index.segments({ x: 140, x2: 161, y: 2, y2: 100 }, false);
  assert.ok(edges.some(edge => edge.b.y === 100 && edge.a.x === 159), 'the closing edge must be found near its far end');
});
