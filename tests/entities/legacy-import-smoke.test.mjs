import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject } = await import('../../src/editor/model/model.js');
const { osmTagObject } = await import('../../src/editor/entities/tag-keys.js');
const { parseProjectText } = await import('../../src/editor/import/project.js');
const { importMap } = await import('../../src/planet/transfer.js');
const { serializeProject } = await import('../../src/editor/model/layered-schema.js');

// 导入旧档的冒烟测试：只覆盖「解析 → 迁移 → 合并」这条纯数据链路，
// 不触碰 showForm / runProgress 等 UI 分支。
function legacyFlat(features, extra = {}) {
  return JSON.stringify({
    format: 'ofmp',
    schemaVersion: 5,
    id: 'legacy-import',
    name: '旧档导入',
    coordinateSystem: { type: 'local', unit: 'm' },
    extent: { width: 1000, height: 1000 },
    nodes: {
      n1: { x: 0, y: 0 },
      n2: { x: 100, y: 0 },
      n3: { x: 20, y: 0 },
      n4: { x: 20, y: 20 },
      n5: { x: 0, y: 20 },
    },
    features,
    references: [],
    relations: [],
    styles: {},
    defaults: {},
    extensions: {},
    ...extra,
  });
}

const street = {
  id: 'f-street',
  category: 'street',
  geometry: 'line',
  nodes: ['n1', 'n2'],
  tags: { highway: 'residential', oneway: 'yes' },
  properties: {},
  style: {},
};
const house = {
  id: 'f-house',
  category: 'building',
  geometry: 'polygon',
  nodes: ['n3', 'n4', 'n5'],
  tags: { building: 'house' },
  properties: {},
  style: {},
};

test('import migrates a legacy flat file without a separate pre-migration step', () => {
  const source = parseProjectText(legacyFlat([street, house]));
  assert.equal(source.schemaVersion, 6);
  assert.equal(source.dataModelVersion, 2);
  const byId = new Map(source.features.map((feature) => [feature.id, feature]));
  assert.equal(byId.get('f-street').category, 'street');
  assert.equal(byId.get('f-house').category, 'house');
  assert.equal(osmTagObject(byId.get('f-street').tags).oneway, 'yes');
});

test('import accepts legacy features that omit level and name', () => {
  // 真实打开路径是 tolerant 的；导入也必须接受同类旧档，而不是报「地图对象无效」。
  const source = parseProjectText(legacyFlat([{ ...street }, { ...house }]));
  assert.equal(source.features.length, 2);
  assert.ok(source.features.every((feature) => feature.level === 0));
  assert.ok(source.features.every((feature) => typeof feature.name === 'string'));
});

test('import refuses a file whose features cannot be understood', () => {
  const broken = { ...street, id: 'f-ghost', category: 'ghost_layer' };
  assert.throws(() => parseProjectText(legacyFlat([broken])), /无法识别的地图对象/);
});

test('imported legacy objects merge into an empty project and still serialize', () => {
  const source = parseProjectText(legacyFlat([street, house]));
  const target = createProject();
  importMap(
    target,
    source,
    { x: 0, y: 0, w: source.extent.width, h: source.extent.height, scale: 1 },
    false,
  );
  const categories = target.features.map((feature) => feature.category).sort();
  assert.deepEqual(categories, ['house', 'street']);
  const merged = target.features.find((feature) => feature.category === 'street');
  assert.equal(osmTagObject(merged.tags).oneway, 'yes');

  const data = JSON.parse(serializeProject(target));
  assert.ok(Object.keys(data.entities.osm.ways).length >= 2);
  assert.ok(Object.values(data.entities.osm.ways).some((way) => way.tags.oneway === 'yes'));
});
