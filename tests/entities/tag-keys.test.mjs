import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const {
  OSM_NAMESPACE,
  OFMP_NAMESPACE,
  osmKey,
  ofmpKey,
  rawOsmKey,
  rawOfmpKey,
  canonicalOsmTags,
  rawOsmTags,
  runtimeOsmTags,
  canonicalDomainProperties,
  rawDomainProperties,
  isCanonicalOsmTags,
  isCanonicalDomainProperties,
  assertOsmTags,
  assertDomainProperties,
  OsmTagStore,
  DomainPropertyStore,
  clearOsmTags,
  replaceOsmTags,
  osmTagEntries,
  osmTagObject,
  osmTagMap,
  replaceDomainValues,
  domainValueEntries,
  domainValueObject,
  domainPropertyMap,
  read,
  write,
  remove,
  has,
  readView,
} = await import('../../src/editor/entities/tag-keys.js');

test('osm keys add and strip exactly one namespace', () => {
  assert.equal(OSM_NAMESPACE, 'osm:');
  assert.equal(osmKey('highway'), 'osm:highway');
  assert.equal(rawOsmKey('osm:highway'), 'highway');
  // A real OSM tag that already starts with osm: keeps its own prefix.
  assert.equal(osmKey('osm:foo'), 'osm:osm:foo');
  assert.equal(rawOsmKey('osm:osm:foo'), 'osm:foo');
  assert.throws(() => rawOsmKey('highway'), /缺少 osm: 前缀/);
});

test('domain keys add and strip exactly one namespace', () => {
  assert.equal(OFMP_NAMESPACE, 'ofmp:');
  assert.equal(ofmpKey('flow'), 'ofmp:flow');
  assert.equal(rawOfmpKey('ofmp:flow'), 'flow');
  // A raw domain key that already starts with ofmp: keeps its own prefix.
  assert.equal(ofmpKey('ofmp:flow'), 'ofmp:ofmp:flow');
  assert.equal(rawOfmpKey('ofmp:ofmp:flow'), 'ofmp:flow');
  assert.throws(() => rawOfmpKey('flow'), /缺少 ofmp: 前缀/);
});

test('OSM tag conversion keeps raw keys at the runtime/file boundary', () => {
  const raw = {
    highway: 'residential',
    'name:zh': '梧桐路',
    'building:levels': '3',
    'osm:foo': 'literal',
    'ofmp:flow': 'literal-domain-looking',
  };
  assert.deepEqual(canonicalOsmTags(raw), raw);
  assert.deepEqual(rawOsmTags(raw), raw);
});

test('domain property conversion keeps raw keys at the runtime/file boundary', () => {
  const raw = { flow: 'forward', disputed: 'no', 'ofmp:flow': 'literal' };
  assert.deepEqual(canonicalDomainProperties(raw), raw);
  assert.deepEqual(rawDomainProperties(raw), raw);
});

test('canonical predicates and assertions accept the raw runtime shape', () => {
  assert.equal(isCanonicalOsmTags({ 'osm:highway': 'residential' }), true);
  assert.equal(isCanonicalOsmTags({ highway: 'residential' }), true);
  assert.equal(isCanonicalDomainProperties({ 'ofmp:flow': 'forward' }), true);
  assert.equal(isCanonicalDomainProperties({ flow: 'forward' }), true);

  assert.doesNotThrow(() => assertOsmTags({ name: 'x' }));
  assert.doesNotThrow(() => assertDomainProperties({ flow: 'x' }));
});

test('OsmTagStore exposes and stores raw keys', () => {
  const store = OsmTagStore.fromRaw({ highway: 'residential', name: 'A', 'name:zh': '甲' });
  assert.equal(store.get('highway'), 'residential');
  assert.equal(store.get('name:zh'), '甲');
  assert.equal(store.get('missing', 'fallback'), 'fallback');
  assert.equal(store.has('name'), true);
  assert.equal(store.has('missing'), false);

  store.set('surface', 'asphalt');
  store.delete('name');
  assert.equal(store.has('name'), false);
  assert.equal(store.data.surface, 'asphalt');
  assert.deepEqual(store.entries(), [
    ['highway', 'residential'],
    ['name:zh', '甲'],
    ['surface', 'asphalt'],
  ]);
  assert.deepEqual(store.rawObject(), {
    highway: 'residential',
    'name:zh': '甲',
    surface: 'asphalt',
  });
  assert.deepEqual(store.canonicalObject(), {
    highway: 'residential',
    'name:zh': '甲',
    surface: 'asphalt',
  });

  assert.doesNotThrow(() => OsmTagStore.fromCanonical({ highway: 'residential' }));
});

test('DomainPropertyStore exposes and stores raw keys', () => {
  const store = DomainPropertyStore.fromRaw({ flow: 'forward', disputed: 'no' });
  assert.equal(store.get('flow'), 'forward');
  store.set('network', 'Metro');
  assert.equal(store.data.network, 'Metro');
  assert.deepEqual(store.rawObject(), {
    flow: 'forward',
    disputed: 'no',
    network: 'Metro',
  });
  assert.doesNotThrow(() => DomainPropertyStore.fromCanonical({ flow: 'forward' }));
});

test('empty string values are preserved by conversion', () => {
  const raw = { oneway: '', 'name:zh': '' };
  assert.deepEqual(rawOsmTags(canonicalOsmTags(raw)), raw);
  const store = OsmTagStore.fromRaw(raw);
  assert.equal(store.get('oneway'), '');
  assert.equal(store.has('oneway'), true);
});

test('osmTagMap is the whole-map boundary for tags', () => {
  const tags = runtimeOsmTags({ highway: 'residential', 'name:zh': '甲' });
  const map = osmTagMap(tags);
  assert.equal(map.get('highway'), 'residential');
  assert.equal(map.get('name:zh'), '甲');
  assert.equal(map.get('missing', 'x'), 'x');
  assert.equal(map.has('highway'), true);
  assert.equal(map.has('missing'), false);

  map.set('surface', 'asphalt');
  map.set('name:zh', '乙');
  map.delete('highway');
  assert.deepEqual(osmTagObject(tags), { 'name:zh': '乙', surface: 'asphalt' });
  assert.deepEqual(map.entries(), [['name:zh', '乙'], ['surface', 'asphalt']]);

  replaceOsmTags(tags, { building: 'yes', 'building:levels': '2' });
  assert.deepEqual(osmTagObject(tags), { building: 'yes', 'building:levels': '2' });
  clearOsmTags(tags);
  assert.deepEqual(osmTagObject(tags), {});
});

test('domainPropertyMap is the whole-map boundary for domain properties', () => {
  const properties = { flow: 'forward' };
  const map = domainPropertyMap(properties);
  assert.equal(map.get('flow'), 'forward');
  map.set('disputed', 'no');
  map.set('flow', 'backward');
  map.delete('missing');
  assert.deepEqual(domainValueObject(properties), { flow: 'backward', disputed: 'no' });
  assert.deepEqual(map.entries(), [['flow', 'backward'], ['disputed', 'no']]);

  replaceDomainValues(properties, { network: 'Metro' });
  assert.deepEqual(domainValueObject(properties), { network: 'Metro' });
});

test('read/write/remove/has/readView are the field-level entry', () => {
  const feature = { tags: {}, properties: {} };
  const oneway = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
  const flow = { kind: 'properties', key: 'flow', defaultValue: 'forward' };

  assert.equal(read(feature, oneway), 'no');
  assert.equal(has(feature, oneway), false);
  write(feature, oneway, 'yes');
  assert.equal(osmTagObject(feature.tags).oneway, 'yes');
  assert.equal(has(feature, oneway), true);
  assert.equal(readView(feature, oneway), 'yes');

  // 默认值等价于不写标签，也不会在领域袋里留下镜像。
  write(feature, oneway, 'no');
  assert.equal('oneway' in osmTagObject(feature.tags), false);
  assert.equal('oneway' in feature.properties, false);
  assert.equal(readView(feature, oneway), 'no');
  assert.equal(read(feature, oneway), 'no');

  write(feature, flow, 'backward');
  assert.equal(feature.properties.flow, 'backward');
  assert.equal('flow' in osmTagObject(feature.tags), false);
  remove(feature, flow);
  assert.equal(has(feature, flow), false);
  assert.equal(read(feature, flow), 'forward');

  remove(feature, oneway);
  assert.equal('oneway' in feature.properties, false);
  assert.equal(has(feature, oneway), false);
});

test('readView keeps an explicit empty author value', () => {
  const feature = { tags: {}, properties: { oneway: '' } };
  const oneway = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
  assert.equal(read(feature, oneway), 'no');
  assert.equal(readView(feature, oneway), '');
});

const SRC_ROOT = fileURLToPath(new URL('../../src/', import.meta.url));
const SINGLE_FIELD_HELPERS =
  /\b(getOsmTag|setOsmTag|deleteOsmTag|hasOsmTag|getDomainValue|setDomainValue|deleteDomainValue|hasDomainValue)\b/;
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory()
      ? sourceFiles(path)
      : entry.name.endsWith('.js')
        ? [path]
        : [];
  });
}
const DIRECT_TAG_ACCESS = /\.tags(?:\?\.|\.)\s*[\w\[]/;
const RAW_TAG_ACCESS_BOUNDARIES = [
  join(SRC_ROOT, 'osm'),
  join(SRC_ROOT, 'building'),
  join(SRC_ROOT, 'editor', 'model', 'layered-schema.js'),
  // Fill results carry file-shaped source records from the worker.
  join(SRC_ROOT, 'editor', 'fill', 'result.js'),
];
test('business code reads tags through the field accessors', () => {
  const offenders = sourceFiles(SRC_ROOT)
    .filter((file) => !file.includes(`${sep}vendor${sep}`))
    .filter(
      (file) =>
        !RAW_TAG_ACCESS_BOUNDARIES.some(
          (boundary) => file === boundary || file.startsWith(boundary + sep),
        ),
    )
    .map((file) => [file, readFileSync(file, 'utf8').match(DIRECT_TAG_ACCESS)])
    .filter(([, match]) => match)
    .map(([file, match]) => `${file}: ${match[0]}`);
  assert.deepEqual(offenders, []);
});

test('single-field map helpers stay internal to tag-keys.js', () => {
  const offenders = sourceFiles(SRC_ROOT)
    .filter((file) => !file.endsWith('tag-keys.js'))
    .map((file) => [file, readFileSync(file, 'utf8').match(SINGLE_FIELD_HELPERS)])
    .filter(([, match]) => match)
    .map(([file, match]) => `${file}: ${match[0]}`);
  assert.deepEqual(offenders, []);
});

const LEGACY_NAMESPACE_API =
  /\b(?:OSM_NAMESPACE|OFMP_NAMESPACE|osmKey|ofmpKey|rawOsmKey|rawOfmpKey)\b/;
test('legacy namespace helpers stay internal to tag-keys.js', () => {
  const offenders = sourceFiles(SRC_ROOT)
    .filter((file) => !file.endsWith('tag-keys.js'))
    .map((file) => [file, readFileSync(file, 'utf8').match(LEGACY_NAMESPACE_API)])
    .filter(([, match]) => match)
    .map(([file, match]) => `${file}: ${match[0]}`);
  assert.deepEqual(offenders, []);
});

const LEGACY_PREFIX_MIGRATION = /\bstripLegacyOsmPrefix\b/;
const LEGACY_PREFIX_BOUNDARIES = [
  join(SRC_ROOT, 'editor', 'state', 'history-codec.js'),
  join(SRC_ROOT, 'editor', 'model', 'layered-schema.js'),
];
test('legacy prefix migration is limited to restore boundaries', () => {
  const offenders = sourceFiles(SRC_ROOT)
    .filter((file) => !file.endsWith('tag-keys.js'))
    .filter((file) => !LEGACY_PREFIX_BOUNDARIES.includes(file))
    .map((file) => [file, readFileSync(file, 'utf8').match(LEGACY_PREFIX_MIGRATION)])
    .filter(([, match]) => match)
    .map(([file]) => file);
  assert.deepEqual(offenders, []);
});

const HANDLE_PROPERTIES_ACCESS = /\.properties(?:\?\.|\.)\s*[\w\[]/;
const PROPERTIES_ACCESS_BOUNDARIES = [
  // Building generation and remembered defaults still consume file/plain records.
  join(SRC_ROOT, 'building'),
  join(SRC_ROOT, 'editor', 'model', 'properties.js'),
  join(SRC_ROOT, 'smart-roads', 'ui', 'road-controls.js'),
];
test('business code does not read author properties from handles', () => {
  const offenders = sourceFiles(SRC_ROOT)
    .filter((file) => !file.includes(`${sep}vendor${sep}`))
    .filter(
      (file) =>
        !PROPERTIES_ACCESS_BOUNDARIES.some(
          (boundary) => file === boundary || file.startsWith(boundary + sep),
        ),
    )
    .map((file) => [file, readFileSync(file, 'utf8').match(HANDLE_PROPERTIES_ACCESS)])
    .filter(([, match]) => match)
    .map(([file, match]) => `${file}: ${match[0]}`);
  assert.deepEqual(offenders, []);
});
