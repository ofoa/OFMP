import test from 'node:test';
import assert from 'node:assert/strict';
import { category } from '../../src/editor/model/model.js';
import { layerDomainOfCategory } from '../../src/editor/model/layer-domain.js';

const domain = (id) => layerDomainOfCategory(category(id));

test('layer domains split element kinds without losing semantic groups', () => {
  assert.equal(domain('street'), 'line');
  assert.equal(domain('wall'), 'line');          // closed wall is still a way, not an area
  assert.equal(domain('water'), 'area');
  assert.equal(domain('island'), 'area');
  assert.equal(domain('rail_station'), 'node');
  assert.equal(domain('label_city'), 'node');    // OSM place labels are nodes
  assert.equal(domain('custom_text'), 'other');  // decorative text is not an OSM node
  assert.equal(domain('svg_path'), 'other');
  assert.equal(domain('svg_text'), 'other');
});

test('unknown categories fall back to the other domain', () => {
  assert.equal(layerDomainOfCategory(null), 'other');
  assert.equal(layerDomainOfCategory({ id: 'does-not-exist' }), 'other');
});
