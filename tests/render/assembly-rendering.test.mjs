import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { assemblyLayerMarkup, assemblyMarkup } = await import('../../src/editor/render/assembly.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

test('selected road assemblies rely on the selection outline instead of drawing a second axis', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', points([0, 0], [100, 0]), {
    extensions: { smartRoad: { enabled: true, mode: 'divided' } },
  });
  const markup = assemblyMarkup(project, road, { scale: 1 });
  assert.equal(markup, '');
  assert.equal(assemblyLayerMarkup(project, { selectedIds: [road.id] }), '');
  assert.equal(assemblyLayerMarkup(project, { selectedIds: [] }), '');
});

test('platform centres, turnout contacts and scatter axes use their own overlay', () => {
  const project = createProject();
  const platform = addFeature(project, 'street', points([0, 0], [20, 0]), {
    extensions: { railwayPlatform: { center: [{ x: 2, y: 0 }, { x: 8, y: 0 }] } },
  });
  const platformMarkup = assemblyMarkup(project, platform, { scale: 1 });
  assert.match(platformMarkup, /data-assembly-kind="platform"/);
  assert.match(platformMarkup, /stroke="#0b7285"/);

  const turnout = addFeature(project, 'street', points([0, 10], [20, 10]), {
    extensions: { railwayTurnout: { contacts: [{ railNode: 'missing', node: 'missing' }] } },
  });
  const turnoutMarkup = assemblyMarkup(project, turnout, { scale: 1 });
  assert.match(turnoutMarkup, /data-assembly-kind="turnout"/);
  assert.match(turnoutMarkup, /stroke="#c92a2a"/);

  const scatter = addFeature(project, 'street', points([30, 0], [40, 0]), {
    extensions: { scatter: { seed: 3 } },
  });
  assert.match(assemblyMarkup(project, scatter, { scale: 1 }), /data-assembly-kind="scatter"/);

  const building = addFeature(project, 'building', points([0, 20], [10, 20], [10, 30]), {
    extensions: { buildingGenerator: { seed: 1 } },
  });
  assert.equal(assemblyMarkup(project, building, { scale: 1 }), '');
});

test('hidden layers and zoom limits suppress the assembly overlay', () => {
  const project = createProject();
  const platform = addFeature(project, 'street', points([0, 0], [20, 0]), {
    extensions: { railwayPlatform: { center: [{ x: 2, y: 0 }, { x: 8, y: 0 }] } },
  });
  project.extensions.layers = { hidden: ['street'] };
  assert.equal(assemblyMarkup(project, platform, { scale: 1 }), '');

  project.extensions.layers = {};
  platform.display = { minZoom: 10, maxZoom: 14 };
  assert.equal(assemblyMarkup(project, platform, { scale: 1, zoom: 8 }), '');
  assert.match(assemblyMarkup(project, platform, { scale: 1, zoom: 12 }), /data-assembly-kind/);
});
