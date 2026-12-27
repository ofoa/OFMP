import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { resolveField, freeTag, propertyFields } = await import(
  '../../src/editor/model/properties.js'
);
const { osmTagObject, domainBag, domainValueObject, read, readView, write, remove } = await import('../../src/editor/entities/tag-keys.js');

const points = (...values) => values.map(([x, y]) => ({ x, y }));

test('field descriptors carry their storage kind', () => {
  const roadFields = propertyFields('street');
  assert.ok(roadFields.length > 0);
  assert.ok(roadFields.every((field) => field.kind === 'tag' || field.kind === 'properties'));
  assert.equal(resolveField('street', 'oneway').kind, 'tag');
  assert.equal(resolveField('river', 'flow').kind, 'properties');
  assert.equal(resolveField('street', 'highway'), null, 'identity keys are not generic fields');
  assert.equal(resolveField('street', 'missing'), null);
  assert.deepEqual(freeTag('wikipedia'), { kind: 'free', key: 'wikipedia', defaultValue: '' });
});

test('write routes tag fields to tags', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  const oneway = resolveField('street', 'oneway');

  write(road, oneway, 'yes');
  assert.equal(osmTagObject(road.tags).oneway, 'yes');
  assert.equal(read(road, oneway), 'yes');

  // Default means "tag omitted", not a stored default value.
  write(road, oneway, 'no');
  assert.equal('oneway' in osmTagObject(road.tags), false);
  assert.equal(read(road, oneway), 'no');
});

test('read never consults the other map', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  const oneway = resolveField('street', 'oneway');
  write(road, { kind: 'properties', key: 'oneway' }, 'yes');

  // A tag field is read from tags only, so a stray view value cannot shadow it.
  assert.equal(read(road, oneway), 'no');
});

test('write routes domain fields to properties only', () => {
  const project = createProject();
  const river = addFeature(project, 'river', points([0, 0], [10, 0]));
  const flow = resolveField('river', 'flow');

  write(river, flow, 'backward');
  assert.equal(domainValueObject(domainBag(river)).flow, 'backward');
  assert.equal('flow' in osmTagObject(river.tags), false);
  assert.equal(read(river, flow), 'backward');

  remove(river, flow);
  // The computed view always exposes declared fields; removal restores the default.
  assert.equal(readView(river, flow), 'forward');
  assert.equal(read(river, flow), 'forward');
});

test('legacy roundabout junction in the properties view is promoted into tags', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]), {
    properties: { junction: 'roundabout' },
  });
  // 旧档/旧环岛把自由标签留在 properties 视图里；绑定时提升一次，保证 tag 读取可用。
  assert.equal(osmTagObject(road.tags).junction, 'roundabout');
});

test('every property field declares a valid storage kind', async () => {
  const { BASE_CATEGORIES } = await import('../../src/editor/model/catalog.js');
  for (const layer of BASE_CATEGORIES)
    for (const field of propertyFields(layer.id)) {
      assert.ok(
        field.kind === 'tag' || field.kind === 'properties',
        `${layer.id}.${field.key} 缺少合法 kind：${field.kind}`,
      );
      // free 只来自 freeTag() 的临时描述符；已声明字段不应退化成 free。
      assert.notEqual(field.kind, 'free', `${layer.id}.${field.key} 不应是 free`);
    }
});

test('free tags are explicit and always stored in tags', () => {
  const project = createProject();
  const road = addFeature(project, 'street', points([0, 0], [10, 0]));
  const wikipedia = freeTag('wikipedia');

  write(road, wikipedia, 'zh:X');
  assert.equal(osmTagObject(road.tags).wikipedia, 'zh:X');
  assert.equal(read(road, wikipedia), 'zh:X');

  write(road, wikipedia, '');
  assert.equal('wikipedia' in osmTagObject(road.tags), false);
});
