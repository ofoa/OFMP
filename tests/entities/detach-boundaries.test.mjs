import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { resolveField, propertyView } = await import('../../src/editor/model/properties.js');
const { write, domainBag, osmTagObject } = await import(
  '../../src/editor/entities/tag-keys.js'
);
const { detachFeature, materializeDetachedValues } = await import(
  '../../src/editor/model/detach.js'
);

function fixture() {
  const project = createProject();
  project.extent = { width: 100, height: 100 };
  const street = addFeature(project, 'street', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    tags: { highway: 'residential', 'osm:legal': '1' },
  });
  write(street, resolveField('street', 'lanes'), 4);
  write(street, resolveField('street', 'oneway'), '');
  const river = addFeature(project, 'river', [{ x: 0, y: 50 }, { x: 100, y: 50 }], {
    tags: { waterway: 'river' },
  });
  write(river, resolveField('river', 'flow'), 'backward');
  return { project, street, river };
}

test('runtime detach materializes the computed view and keeps raw tags', () => {
  const { street } = fixture();
  const detached = detachFeature(street, { shape: 'runtime' });

  assert.equal(detached.__ref, undefined);
  assert.equal(detached.tags['osm:legal'], '1');
  assert.equal(detached.properties.lanes, 4);
  assert.equal(detached.properties.oneway, '');
  // Defaults are part of the runtime view so a re-adopted record round-trips.
  assert.equal(detached.properties.surface, 'asphalt');
  assert.deepEqual(detached.properties, propertyView(street));
  // The live handle and its domain bag are untouched.
  assert.equal(domainBag(street).oneway, '');
  assert.equal(String(osmTagObject(street.tags).lanes), '4');
});

test('authored detach keeps only stored domain values', () => {
  const { street, river } = fixture();
  const detachedStreet = detachFeature(street, { shape: 'authored' });
  assert.deepEqual(detachedStreet.properties, { oneway: '' });
  assert.equal(String(detachedStreet.tags.lanes), '4');
  assert.equal(detachedStreet.tags['osm:legal'], '1');

  const detachedRiver = detachFeature(river, { shape: 'authored' });
  assert.deepEqual(detachedRiver.properties, { flow: 'backward' });
});

test('authored detach omits an empty properties bag', () => {
  const project = createProject();
  project.extent = { width: 100, height: 100 };
  const road = addFeature(project, 'street', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    tags: { highway: 'residential' },
  });
  const detached = detachFeature(road, { shape: 'authored' });
  assert.equal('properties' in detached, false);
});

test('materializeDetachedValues fills a caller-owned record without touching the source', () => {
  const { river } = fixture();
  const record = { ...structuredClone(river), id: 'copy', nodes: [] };
  materializeDetachedValues(river, record, { shape: 'authored' });
  assert.equal(record.id, 'copy');
  assert.deepEqual(record.nodes, []);
  assert.deepEqual(record.properties, { flow: 'backward' });
  assert.equal(domainBag(river).flow, 'backward');
  assert.throws(
    () => materializeDetachedValues(river, record, { shape: 'file' }),
    /未知的 detach 形状/,
  );
});

test('detachFeature requires an explicit shape', () => {
  const { river } = fixture();
  assert.throws(
    () => detachFeature(river),
    /detachFeature requires a shape parameter/,
  );
});

test('plain spread and structuredClone drop the non-enumerable domain bag', () => {
  const { river } = fixture();
  const spread = { ...river };
  const cloned = structuredClone(river);

  assert.equal(spread.properties, undefined);
  assert.equal(cloned.properties, undefined);
  // This is exactly why every detach boundary must pick a shape explicitly.
  assert.equal(detachFeature(river, { shape: 'authored' }).properties.flow, 'backward');
  assert.equal(detachFeature(river, { shape: 'runtime' }).properties.flow, 'backward');
});

const SRC_ROOT = fileURLToPath(new URL('../../src/', import.meta.url));
// A raw `structuredClone(feature)` is safe only when the same site materializes
// the computed view/domain bag on one of the next lines, or when the file is a
// dedicated detach/legacy boundary. Keep this whitelist shrinking.
const SAFE_RAW_CLONE_FILES = new Set([
  join(SRC_ROOT, 'editor', 'model', 'detach.js'),
  join(SRC_ROOT, 'editor', 'model', 'layered-schema.js'),
]);
const RAW_CLONE = /structuredClone\(\s*(?:feature|f)\s*\)/;
const MATERIALIZED_NEARBY =
  /(?:propertyView|domainBag|fileShape|materializeDetachedValues|detachFeature)\s*\(/;

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === 'vendor' ? [] : sourceFiles(path);
    return entry.name.endsWith('.js') ? [path] : [];
  });
}

test('new detach boundaries cannot clone a handle without materializing its values', () => {
  const offenders = sourceFiles(SRC_ROOT).flatMap((file) => {
    if (SAFE_RAW_CLONE_FILES.has(file)) return [];
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    return lines.flatMap((line, index) => {
      if (!RAW_CLONE.test(line)) return [];
      const nearby = lines.slice(index, index + 4).join('\n');
      return MATERIALIZED_NEARBY.test(nearby)
        ? []
        : [`${file}:${index + 1}: ${line.trim()}`];
    });
  });
  assert.deepEqual(offenders, []);
});
