import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { drawing } from '../../src/editor/render/render.js';
import { VectorTileCache } from '../../src/editor/render/tiles.js';

test('lightweight camera preview paints source centrelines without changing full cartography', () => {
  const project = createProject();
  addFeature(project, 'primary', [{ x: 0, y: 100 }, { x: 1000, y: 100 }], { name: '主路' });
  addFeature(project, 'street', [{ x: 500, y: 0 }, { x: 500, y: 300 }]);
  addFeature(project, 'water', [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 60 }, { x: 0, y: 60 }]);
  const cache = new VectorTileCache();
  function render(lightweightPreview) {
    let parts;
    const html = drawing(project, {
      scale: 4, layoutScale: 4, revision: 1, geometryRevision: 1,
      viewport: { x: 0, y: 0, w: 1200, h: 500 }, cache,
      streamSceneParts: true, returnMarkup: true, labels: true, arrows: true,
      references: false, externalBackground: true, lightweightPreview,
      sceneParts: value => { parts = value; },
    });
    return { html, parts };
  }

  const full = render(false);
  assert.notEqual(full.html.length, 0);
  assert.equal(full.html.includes('data-lightweight-preview'), false);
  assert.notEqual(full.parts.geometryPlan.items.at(-1).key, 'lightweight-preview');

  const preview = render(true);
  assert.equal(preview.parts.geometryPlan.items.length, 1);
  assert.equal(preview.parts.geometryPlan.items[0].key, 'lightweight-preview');
  assert.match(preview.html, /<g data-lightweight-preview="true">/);
  assert.match(preview.html, /<path data-id="[^"]+" d="M0,100 L1000,100" fill="none" stroke="#[0-9a-f]+" stroke-width="18"\/>/);
  assert.ok(preview.html.length < full.html.length, 'preview must omit derived casing and junction marks');

  // Switching profiles in the worker must not let either retained paint plan
  // masquerade as the other. Returning to full detail restores the original.
  assert.equal(render(false).html, full.html);
  assert.equal(render(true).html, preview.html);
});
