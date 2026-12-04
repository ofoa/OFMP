import test from 'node:test';
import assert from 'node:assert/strict';
import { railTypes } from '../../src/editor/model/catalog.js';
import { ensureProperties, propertyFields, propertyView, rememberDefaults } from '../../src/editor/model/properties.js';
import { domainBag, domainValueObject, write } from '../../src/editor/entities/tag-keys.js';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const removed = ['oneway', 'driving_side', 'tracks'];
for (const [category] of railTypes)
  test(`${category}: railway paths have no direction, driving side or track count properties`, () => {
    assert.ok(propertyFields(category).every((f) => !removed.includes(f.key)));
    const feature = {
      category,
      geometry: 'line',
      properties: { oneway: 'yes', driving_side: 'left', tracks: 8, ref: 'R1' },
    };
    ensureProperties(feature);
    assert.ok(removed.every((key) => !(key in feature.properties)));
    assert.equal(feature.properties.ref, 'R1');
    const project = {};
    rememberDefaults(project, feature);
    assert.ok(removed.every((key) => !(key in project.defaults[category].properties)));
  });
test('roads and ferries retain their direction and driving side controls', () => {
  for (const category of ['street', 'ferry']) {
    const feature = { category, geometry: 'line' };
    ensureProperties(feature);
    assert.ok(propertyFields(category).some((f) => f.key === 'oneway'));
    assert.ok(propertyFields(category).some((f) => f.key === 'driving_side'));
    assert.equal(propertyView(feature).oneway, 'no');
  }
});
test('creation and loading discard legacy railway controls, and filling ignores old aggregate track counts', () => {
  const project = createProject();
  project.defaults.rail = { properties: { oneway: 'yes', driving_side: 'left', tracks: 8 } };
  const railway = addFeature(project, 'rail', [
    { x: 10, y: 10 },
    { x: 200, y: 10 },
  ]);
  assert.ok(removed.every((key) => !(key in domainValueObject(domainBag(railway)))));
  write(railway, { kind: 'properties', key: 'tracks' }, 8);
  assert.equal(fillSnapshot(project).features.find((f) => f.id === railway.id).widthM, 3.5);
  validateProject(project);
  assert.ok(removed.every((key) => !(key in domainValueObject(domainBag(railway)))));
});
