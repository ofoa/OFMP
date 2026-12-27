import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const require = createRequire(import.meta.url);
const { createStorage, projectMetadata } = require('../../electron/storage.cjs');
const { createProject, addFeature } = await import('../../src/editor/model/model.js');
const { serializeProject } = await import('../../src/editor/model/layered-schema.js');

test('Electron storage accepts and writes the layered v6 project format', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'ofmp-storage-'));
  try {
    const project = createProject();
    project.name = '分层存储测试';
    addFeature(project, 'street', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const data = serializeProject(project);
    const metadata = projectMetadata(data);
    assert.equal(metadata.id, project.id);
    assert.equal(metadata.name, project.name);

    const file = path.join(directory, 'layered.ofmp');
    const savedName = await createStorage(directory).saveProject(data, file);
    assert.equal(savedName, project.name);

    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.schemaVersion, 6);
    assert.equal(saved.dataModelVersion, 2);
    assert.ok(saved.entities?.osm?.ways);
    assert.equal(saved.features, undefined);
    assert.ok(saved.entities.osm.ways[project.features[0].id]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
