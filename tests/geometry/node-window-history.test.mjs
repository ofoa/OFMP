import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeWindow, updateNodeWindows } from '../../src/editor/geometry/node-window.js';

// Plain project shape: these tests target the node-window index, not the
// layered runtime, so no model/adoption side effects are involved.
const project = () => ({
  id: 'p', nodes: {}, features: [], relations: [], references: [],
  extensions: {}, styles: {}, defaults: {},
});
const line = (id, nodes) => ({
  id, nodes, name: '', category: 'primary', geometry: 'line', properties: {}, extensions: {},
});

test('undo drops a window still registered against a removed node', () => {
  const p = project();
  p.nodes.n0 = { x: 0, y: 0 };
  p.nodes.n1 = { x: 10, y: 0 };
  p.nodes.n2 = { x: 20, y: 0 };
  const current = line('road', ['n0', 'n1', 'n2']);
  p.features = [current];

  // The inserted node exists while the window is built and registered.
  p.nodes.gone = { x: 15, y: 0 };
  current.nodes.push('gone');
  nodeWindow(p, current);

  // Undo replaces the live handle and deletes the node; the old window is stale.
  const restored = line('road', ['n0', 'n1', 'n2']);
  p.features = [restored];
  delete p.nodes.gone;

  assert.doesNotThrow(() => updateNodeWindows(p, ['gone']));
  // The live feature still gets a usable index afterwards.
  assert.equal(nodeWindow(p, restored).nearest({ x: 10, y: 1 }, 100)?.id, 'n1');
});

test('building a window never reads coordinates of a missing node', () => {
  const p = project();
  p.nodes.a = { x: 0, y: 0 };
  p.nodes.b = { x: 10, y: 0 };
  const stale = line('stale', ['a', 'b', 'missing']);
  p.features = [stale];

  assert.doesNotThrow(() => nodeWindow(p, stale));
  assert.ok(nodeWindow(p, stale).roots.length > 0);
});

test('moving an existing node updates the same window instead of dropping it', () => {
  const p = project();
  p.nodes.a = { x: 0, y: 0 };
  p.nodes.b = { x: 10, y: 0 };
  p.nodes.c = { x: 20, y: 0 };
  const feature = line('road', ['a', 'b', 'c']);
  p.features = [feature];

  const window = nodeWindow(p, feature);
  p.nodes.b = { x: 10, y: 50 };
  updateNodeWindows(p, ['b']);

  assert.equal(nodeWindow(p, feature), window);
  assert.equal(window.roots[0].y2, 50);
});
