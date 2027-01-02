// Main-process plugin host tests: scanning, validation, store installation and storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';

const require = createRequire(import.meta.url);
const { createPluginHost, _test } = require('../../electron/plugin-host.cjs');
const testsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsDir, '..', '..');
const sampleCatalog = path.join(repoRoot, 'assets', 'plugin-store', 'catalog.json');
const FIXED_MTIME = new Date(Date.UTC(2026, 0, 1));

function manifest(id, overrides = {}) {
  return { id, name: id, version: '1.0.0', apiVersion: 1, main: 'index.js', ...overrides };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function zipOf(entries) {
  const data = {};
  for (const [name, content] of Object.entries(entries)) {
    data[name] = typeof content === 'string' ? strToU8(content) : new Uint8Array(content);
  }
  return Buffer.from(zipSync(data, { level: 6, mtime: FIXED_MTIME }));
}

function pluginArchive(id, overrides = {}, extraFiles = {}) {
  const files = {
    'plugin.json': JSON.stringify(manifest(id, overrides)),
    'index.js': 'ofmp.registerCommand({ id: "demo", title: "Demo", run: function () {} });',
    ...extraFiles,
  };
  return zipOf(files);
}

async function freshRoot(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofmp-plugin-host-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const root = path.join(dir, 'root');
  await fs.mkdir(root, { recursive: true });
  return { dir, root };
}

function makeHost(root, options = {}) {
  return createPluginHost({
    root,
    dataDir: options.dataDir || path.join(root, 'plugin-data'),
    builtinCatalogPath: options.builtinCatalogPath !== undefined ? options.builtinCatalogPath : sampleCatalog,
    fetchImpl: options.fetchImpl,
    openFolderImpl: options.openFolderImpl,
  });
}

async function writePlugin(root, dirName, manifestContent, files = {}) {
  const dir = path.join(root, 'Local-plugin', dirName);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'plugin.json'),
    typeof manifestContent === 'string' ? manifestContent : JSON.stringify(manifestContent, null, 2),
  );
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, ...relative.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return dir;
}

function bytesResponse(data, status = 200) {
  const buffer = Buffer.from(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return name.toLowerCase() === 'content-length' ? String(buffer.length) : null;
      },
    },
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
  };
}

function jsonResponse(value, status = 200) {
  return bytesResponse(Buffer.from(JSON.stringify(value)), status);
}

function makeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const handler = routes[String(url)];
    if (typeof handler !== 'function') throw new Error('Unexpected fetch: ' + url);
    return handler(String(url), init);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

async function storeDirWithArchives(t, archives, pluginEntries) {
  const storeDir = path.join((await freshRoot(t)).dir, 'store');
  await fs.mkdir(path.join(storeDir, 'plugins'), { recursive: true });
  for (const [name, data] of Object.entries(archives)) {
    await fs.writeFile(path.join(storeDir, 'plugins', name), data);
  }
  await fs.writeFile(
    path.join(storeDir, 'catalog.json'),
    JSON.stringify({ schemaVersion: 1, name: 'Test Store', plugins: pluginEntries }),
  );
  return storeDir;
}

test('discovers valid plugins, ignores unmarked folders and persists the enabled flag', async (t) => {
  const { root } = await freshRoot(t);
  const workspace = path.join(root, 'Local-plugin');
  await fs.mkdir(workspace, { recursive: true });
  await writePlugin(root, 'alpha', manifest('ofmp.alpha', { name: 'Alpha' }), { 'index.js': '/* alpha */' });
  await writePlugin(root, 'beta', manifest('ofmp.beta', { name: 'Beta' }), { 'index.js': '/* beta */' });
  await writePlugin(root, '.hidden', manifest('ofmp.hidden'), { 'index.js': '/* hidden */' });
  await writePlugin(root, 'broken', '{ not json', {});
  await fs.mkdir(path.join(workspace, 'no-manifest'));
  await fs.writeFile(path.join(workspace, 'no-manifest', 'readme.txt'), 'notes');
  await fs.writeFile(path.join(workspace, 'loose-file.txt'), 'ignored');

  const host = makeHost(root);
  const list = await host.list();
  assert.equal(path.resolve(list.localPluginDir), path.resolve(path.join(root, 'Local-plugin')));
  assert.equal(list.directoryError, null);
  const byId = new Map(list.plugins.map((plugin) => [plugin.id, plugin]));
  assert.deepEqual([...byId.keys()].sort(), ['broken', 'ofmp.alpha', 'ofmp.beta']);
  assert.equal(byId.get('ofmp.alpha').valid, true);
  assert.equal(byId.get('ofmp.alpha').enabled, true);
  assert.equal(byId.get('ofmp.alpha').status, 'enabled');
  assert.equal(byId.get('ofmp.beta').enabled, true);
  const broken = list.plugins.find((plugin) => plugin.dirName === 'broken');
  assert.equal(broken.valid, false);
  assert.equal(broken.enabled, false);
  assert.equal(broken.status, 'invalid');
  assert.match(broken.error, /not valid JSON/);

  const afterDisable = await host.setEnabled('ofmp.alpha', false);
  assert.equal(afterDisable.plugins.find((plugin) => plugin.id === 'ofmp.alpha').enabled, false);
  assert.equal(afterDisable.plugins.find((plugin) => plugin.id === 'ofmp.alpha').status, 'disabled');
  assert.equal(afterDisable.plugins.find((plugin) => plugin.id === 'ofmp.beta').enabled, true);

  const reopened = makeHost(root);
  const persisted = await reopened.list();
  assert.equal(persisted.plugins.find((plugin) => plugin.id === 'ofmp.alpha').enabled, false);
  const afterEnable = await reopened.setEnabled('ofmp.alpha', true);
  assert.equal(afterEnable.plugins.find((plugin) => plugin.id === 'ofmp.alpha').enabled, true);
  await assert.rejects(() => reopened.setEnabled('ofmp.missing', true), /is not available/);
  await assert.rejects(() => reopened.setEnabled(broken.id, true), /is not available/);
});

test('marks every folder sharing a plugin id as invalid', async (t) => {
  const { root } = await freshRoot(t);
  await writePlugin(root, 'good', manifest('ofmp.dual'), { 'index.js': '/* one */' });
  await writePlugin(root, 'copy', manifest('ofmp.dual'), { 'index.js': '/* two */' });
  await writePlugin(root, 'broken-copy', manifest('ofmp.dual', { main: 'missing.js' }), {});
  const host = makeHost(root);
  const list = await host.list();
  assert.equal(list.plugins.length, 3);
  for (const plugin of list.plugins) {
    assert.equal(plugin.valid, false);
    assert.equal(plugin.enabled, false);
    assert.equal(plugin.status, 'invalid');
    assert.ok(plugin.error);
  }
  assert.ok(list.plugins.some((plugin) => /Duplicate plugin id/.test(plugin.error)));
  assert.ok(list.plugins.some((plugin) => /main file is missing/.test(plugin.error)));
  await assert.rejects(() => host.setEnabled('ofmp.dual', true), /is not available/);
  await assert.rejects(() => host.getBundle('ofmp.dual'), /main file is missing|Duplicate plugin id/);
});

test('rejects malformed manifests, paths and oversized entry files', async (t) => {
  const { root } = await freshRoot(t);
  const cases = [
    ['bad-id', manifest('Bad_ID'), /id/i],
    ['short-id', manifest('a'), /id/i],
    ['bad-version', manifest('ofmp.badversion', { version: '1.0' }), /version/i],
    ['bad-api', manifest('ofmp.badapi', { apiVersion: 2 }), /apiVersion/i],
    ['traversal', manifest('ofmp.traversal', { main: '../outside.js' }), /main/i],
    ['absolute', manifest('ofmp.absolute', { main: '/index.js' }), /main/i],
    ['backslash', manifest('ofmp.backslash', { main: 'lib' + String.fromCharCode(92) + 'index.js' }), /main/i],
    ['missing-main', manifest('ofmp.missingmain'), /main file is missing/],
    ['bad-style', manifest('ofmp.badstyle', { styles: ['style.scss'] }), /styles/i],
    ['long-name', manifest('ofmp.longname', { name: 'x'.repeat(81) }), /name/i],
    ['bad-homepage', manifest('ofmp.badhomepage', { homepage: 'ftp://example.com/plugin' }), /homepage/i],
  ];
  for (const [dirName, meta] of cases) {
    await writePlugin(root, dirName, meta, dirName === 'missing-main' ? {} : { 'index.js': '/* ok */' });
  }
  const host = makeHost(root);
  const list = await host.list();
  assert.equal(list.plugins.length, cases.length);
  for (const [dirName, , pattern] of cases) {
    const record = list.plugins.find((plugin) => plugin.dirName === dirName);
    assert.ok(record, 'missing record for ' + dirName);
    assert.equal(record.valid, false, dirName + ' should be invalid');
    assert.equal(record.enabled, false);
    assert.match(record.error, pattern, dirName + ' error: ' + record.error);
  }
  await assert.rejects(() => host.getBundle('ofmp.badversion'), /version/i);

  assert.equal(_test.normalizeManifest(manifest('ab')).id, 'ab');
  assert.throws(() => _test.normalizeManifest(manifest('a')), /id/);
  assert.throws(() => _test.normalizeManifest(manifest('a'.repeat(65))), /id/);
  assert.throws(() => _test.normalizeManifest(manifest('ab', { main: './index.js' })), /main/);
  assert.throws(() => _test.normalizeManifest(manifest('ab', { styles: ['a.css', 'a.css'] })), /Duplicate styles/);

  const bigDir = await writePlugin(root, 'big-main', manifest('ofmp.bigmain'), { 'index.js': 'x'.repeat(1024 * 1024 + 1) });
  const bigList = await host.list();
  const big = bigList.plugins.find((plugin) => plugin.dirName === 'big-main');
  assert.equal(big.valid, false);
  assert.match(big.error, /main file is too large/);
  assert.ok(bigDir.endsWith('big-main'));
});

test('getBundle returns code and styles only for valid enabled plugins', async (t) => {
  const { root } = await freshRoot(t);
  const code = 'ofmp.registerCommand({ id: "one", title: "One", run: function () { return 1; } });';
  await writePlugin(root, 'bundle', manifest('ofmp.bundle', { styles: ['a.css', 'b.css'], description: 'Bundle demo' }), {
    'index.js': code,
    'a.css': 'body { color: red; }',
    'b.css': 'body { color: blue; }',
  });
  const host = makeHost(root);
  const bundle = await host.getBundle('ofmp.bundle');
  assert.equal(bundle.id, 'ofmp.bundle');
  assert.equal(bundle.manifest.id, 'ofmp.bundle');
  assert.equal(bundle.manifest.description, 'Bundle demo');
  assert.equal(bundle.code, code);
  assert.deepEqual(bundle.styles, ['body { color: red; }', 'body { color: blue; }']);

  await host.setEnabled('ofmp.bundle', false);
  await assert.rejects(() => host.getBundle('ofmp.bundle'), /is disabled/);
  await host.setEnabled('ofmp.bundle', true);
  await assert.rejects(() => host.getBundle('ofmp.nope'), /was not found/);
  await assert.rejects(() => host.getBundle('Bad_ID'), /Invalid plugin id/);
});

test('storage is namespaced, persistent and enforces value and key limits', async (t) => {
  const { root } = await freshRoot(t);
  const host = makeHost(root);
  assert.equal(await host.storageGet('ofmp.storage', 'prefs'), null);
  assert.equal(await host.storageSet('ofmp.storage', 'prefs', { theme: 'dark', nested: [1, 2] }), true);
  assert.deepEqual(await host.storageGet('ofmp.storage', 'prefs'), { theme: 'dark', nested: [1, 2] });
  assert.equal(await host.storageSet('ofmp.storage', 'flag', true), true);
  assert.equal(await host.storageRemove('ofmp.storage', 'flag'), true);
  assert.equal(await host.storageRemove('ofmp.storage', 'flag'), false);
  assert.equal(await host.storageGet('ofmp.storage', 'flag'), null);

  const reopened = makeHost(root);
  assert.deepEqual(await reopened.storageGet('ofmp.storage', 'prefs'), { theme: 'dark', nested: [1, 2] });
  assert.equal(await reopened.storageGet('ofmp.other', 'prefs'), null);

  await assert.rejects(() => reopened.storageSet('ofmp.storage', 'bad key!', 1), /Invalid storage key/);
  await assert.rejects(() => reopened.storageGet('Bad_ID', 'prefs'), /Invalid plugin id/);
  await assert.rejects(() => reopened.storageRemove('ofmp.storage', ''), /Invalid storage key/);
  await assert.rejects(() => reopened.storageSet('ofmp.storage', 'undef', undefined), /JSON-serializable/);
  await assert.rejects(() => reopened.storageSet('ofmp.storage', 'big', 'x'.repeat(17000)), /max 16 KB/);

  for (let index = 0; index < 64; index += 1) {
    assert.equal(await reopened.storageSet('ofmp.limit.keys', 'k' + index, index), true);
  }
  await assert.rejects(() => reopened.storageSet('ofmp.limit.keys', 'k64', 64), /at most 64 keys/);
  assert.equal(await reopened.storageSet('ofmp.limit.keys', 'k0', 'updated'), true);

  const chunk = 'a'.repeat(15000);
  for (let index = 0; index < 4; index += 1) {
    assert.equal(await reopened.storageSet('ofmp.limit.total', 'part' + index, chunk), true);
  }
  await assert.rejects(() => reopened.storageSet('ofmp.limit.total', 'part4', chunk), /max 64 KB per plugin/);
});

test('shared AI configuration is persistent, isolated and validated', async (t) => {
  const { root } = await freshRoot(t);
  const host = makeHost(root);
  assert.equal(await host.aiConfigGet(), null);
  const config = { baseUrl: 'https://api.example.test/v1', model: 'test-model', apiKey: 'sk-shared', drawMode: 'preview' };
  assert.equal(await host.aiConfigSet(config), true);
  const read = await host.aiConfigGet();
  assert.deepEqual(read, config);
  read.model = 'mutated';
  read.extra = true;
  assert.deepEqual(await host.aiConfigGet(), config);
  assert.equal(await host.storageGet('ofmp.ai.chat', 'settings'), null);

  await assert.rejects(() => host.aiConfigSet(null), /AI config must be a JSON object/);
  await assert.rejects(() => host.aiConfigSet([]), /AI config must be a JSON object/);
  await assert.rejects(() => host.aiConfigSet('config'), /AI config must be a JSON object/);
  await assert.rejects(() => host.aiConfigSet({ baseUrl: 'x'.repeat(17000) }), /max 16 KB/);
  await assert.rejects(() => host.aiConfigSet({ bad: 1n }), /JSON-serializable/);
  assert.deepEqual(await host.aiConfigGet(), config);

  const reopened = makeHost(root);
  assert.deepEqual(await reopened.aiConfigGet(), config);
});

test('plugin market agreement acceptance is versioned, persistent and validated', async (t) => {
  const { root } = await freshRoot(t);
  const host = makeHost(root);
  assert.deepEqual(await host.agreementGet(), { version: 1, acceptedVersion: 0, acceptedAt: null });

  const accepted = await host.agreementAccept();
  assert.equal(accepted.version, 1);
  assert.equal(accepted.acceptedVersion, 1);
  assert.equal(typeof accepted.acceptedAt, 'string');
  assert.ok(Number.isFinite(Date.parse(accepted.acceptedAt)));

  const reopened = makeHost(root);
  assert.deepEqual(await reopened.agreementGet(), accepted);

  const stateFile = path.join(root, 'plugin-data', 'plugins-state.json');
  const raw = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  raw.agreement = { version: 0, acceptedAt: '2026-01-01T00:00:00.000Z' };
  await fs.writeFile(stateFile, JSON.stringify(raw));
  assert.deepEqual(await makeHost(root).agreementGet(), { version: 1, acceptedVersion: 0, acceptedAt: null });

  raw.agreement = { version: 1, acceptedAt: 'not-a-date' };
  await fs.writeFile(stateFile, JSON.stringify(raw));
  assert.deepEqual(await makeHost(root).agreementGet(), { version: 1, acceptedVersion: 0, acceptedAt: null });
});

test('built-in store lists all shipped examples with matching archive hashes', async (t) => {
  const { root } = await freshRoot(t);
  const host = makeHost(root);
  const store = await host.store();
  assert.equal(store.builtin, true);
  assert.equal(store.source, '');
  assert.equal(store.error, null);
  assert.equal(store.catalog.name, 'OFMP 示例插件源');
  assert.deepEqual(store.catalog.warnings, []);
  assert.deepEqual(store.catalog.plugins.map((plugin) => plugin.id).sort(), ['ofmp.ai.chat', 'ofmp.collab', 'ofmp.image.trace']);
  for (const entry of store.catalog.plugins) {
    assert.equal(entry.installable, true);
    assert.equal(entry.error, null);
    assert.match(entry.download, /^plugins\/[a-z0-9.-]+\.zip$/);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    const archive = await fs.readFile(path.join(repoRoot, 'assets', 'plugin-store', ...entry.download.split('/')));
    assert.equal(sha256(archive), entry.sha256, 'hash mismatch for ' + entry.id);
    const entries = _test.readZipEntries(archive);
    assert.ok(entries.some((file) => file.name === 'plugin.json'));
  }
});

test('validates store sources, opens the Local-plugin folder and resolves online catalogs', async (t) => {
  const { root } = await freshRoot(t);
  const opened = [];
  let openResult = '';
  const host = makeHost(root, {
    openFolderImpl: async (directory) => {
      opened.push(directory);
      return openResult;
    },
  });
  const builtin = await host.store();
  assert.equal(builtin.builtin, true);
  assert.equal(builtin.error, null);
  await assert.rejects(() => host.setStoreSource('ftp://example.com/catalog.json'), /http or https/);
  await assert.rejects(() => host.setStoreSource('not a url'), /valid http\(s\) URL/);
  await assert.rejects(() => host.setStoreSource('https://example.test/' + 'a'.repeat(2100)), /too long/);
  const folder = await host.openFolder();
  assert.equal(path.resolve(folder.path), path.resolve(host.localPluginDir));
  assert.equal(opened.length, 1);
  assert.equal(path.resolve(opened[0]), path.resolve(host.localPluginDir));
  await fs.access(path.join(root, 'Local-plugin'));
  openResult = 'no file manager';
  await assert.rejects(() => host.openFolder(), /Could not open Local-plugin: no file manager/);
});

test('installs online store plugins from relative URLs and reports invalid catalog entries', async (t) => {
  const { root } = await freshRoot(t);
  const zip = pluginArchive('ofmp.remote.demo', { name: 'Remote Demo', description: 'Remote' });
  const catalogUrl = 'https://plugins.example.test/store/catalog.json';
  const zipUrl = 'https://plugins.example.test/store/archives/demo.zip';
  const catalog = {
    schemaVersion: 1,
    name: 'Test Store',
    plugins: [
      { id: 'ofmp.remote.demo', name: 'Remote Demo', version: '1.0.0', description: 'Remote', author: 'Tester', download: 'archives/demo.zip', sha256: sha256(zip) },
      { id: 'ofmp.remote.bad', name: 'Bad Version', version: '1.0', download: 'archives/bad.zip' },
      { id: 'ofmp.remote.dup', name: 'Dup A', version: '1.0.0', download: 'a.zip' },
      { id: 'ofmp.remote.dup', name: 'Dup B', version: '1.0.0', download: 'b.zip' },
      { id: 'ofmp.remote.script', name: 'Script URL', version: '1.0.0', download: 'javascript:alert(1)' },
    ],
  };
  const fetchImpl = makeFetch({
    [catalogUrl]: () => jsonResponse(catalog),
    [zipUrl]: () => bytesResponse(zip),
  });
  const host = makeHost(root, { fetchImpl });
  const store = await host.setStoreSource(catalogUrl);
  assert.equal(store.source, catalogUrl);
  assert.equal(store.builtin, false);
  assert.equal(store.error, null);
  assert.equal(store.catalog.name, 'Test Store');
  assert.equal(store.catalog.warnings.length, 1);
  assert.match(store.catalog.warnings[0], /Catalog entry 2 was skipped/);
  const demo = store.catalog.plugins.find((plugin) => plugin.id === 'ofmp.remote.demo');
  assert.equal(demo.installable, true);
  assert.equal(demo.download, 'archives/demo.zip');
  const duplicates = store.catalog.plugins.filter((plugin) => plugin.id === 'ofmp.remote.dup');
  assert.equal(duplicates.length, 2);
  for (const entry of duplicates) {
    assert.equal(entry.installable, false);
    assert.match(entry.error, /Duplicate plugin id/);
  }
  const scriptEntry = store.catalog.plugins.find((plugin) => plugin.id === 'ofmp.remote.script');
  assert.equal(scriptEntry.installable, false);
  assert.match(scriptEntry.error, /http or https/);

  const installed = await host.install('ofmp.remote.demo');
  assert.equal(installed.updated, false);
  assert.equal(installed.plugin.id, 'ofmp.remote.demo');
  assert.equal(installed.plugin.dirName, 'ofmp.remote.demo');
  assert.equal(installed.plugin.enabled, true);
  const bundle = await host.getBundle('ofmp.remote.demo');
  assert.match(bundle.code, /registerCommand/);
  const urls = fetchImpl.calls.map((call) => call.url);
  assert.equal(urls.filter((url) => url === catalogUrl).length, 2, 'catalog is read for listing and again for install');
  assert.equal(urls.filter((url) => url === zipUrl).length, 1);
  for (const call of fetchImpl.calls) {
    assert.equal(call.init.redirect, 'follow');
    assert.equal(call.init.signal instanceof AbortSignal, true);
  }
  await assert.rejects(() => host.install('ofmp.remote.dup'), /Duplicate plugin id/);
  await assert.rejects(() => host.install('ofmp.remote.script'), /Download URL must use http or https/);
  await assert.rejects(() => host.install('ofmp.remote.unknown'), /was not found in the plugin store/);

  const failingUrl = 'https://plugins.example.test/broken.json';
  fetchImpl.calls.length = 0;
  const failingFetch = makeFetch({ [failingUrl]: () => jsonResponse({ message: 'down' }, 503) });
  const secondHost = makeHost(root, { fetchImpl: failingFetch });
  const failed = await secondHost.setStoreSource(failingUrl);
  assert.equal(failed.error, 'The remote server returned HTTP 503');
  assert.equal(failed.catalog, null);
  assert.equal((await secondHost.setStoreSource('')).builtin, true);
});

test('installs shipped store plugins, avoids unrelated folders, and updates in place', async (t) => {
  const { root } = await freshRoot(t);
  const workspace = path.join(root, 'Local-plugin');
  await fs.mkdir(path.join(workspace, 'ofmp.ai.chat'), { recursive: true });
  await fs.writeFile(path.join(workspace, 'ofmp.ai.chat', 'note.txt'), 'user file');
  const host = makeHost(root);
  assert.deepEqual((await host.list()).plugins, []);

  const collab = await host.install('ofmp.collab');
  assert.equal(collab.updated, false);
  assert.equal(collab.plugin.dirName, 'ofmp.collab');
  assert.equal(collab.plugin.status, 'enabled');
  assert.equal(collab.plugin.enabled, true);
  assert.equal((await host.list()).plugins.length, 1);
  assert.match((await host.getBundle('ofmp.collab')).code, /registerCommand/);

  const chat = await host.install('ofmp.ai.chat');
  assert.equal(chat.updated, false);
  assert.equal(chat.plugin.dirName, 'ofmp.ai.chat-2');
  assert.equal(await fs.readFile(path.join(workspace, 'ofmp.ai.chat', 'note.txt'), 'utf8'), 'user file');

  await fs.writeFile(path.join(workspace, 'ofmp.collab', 'marker.txt'), 'temporary');
  await host.setEnabled('ofmp.collab', false);
  const updated = await host.install('ofmp.collab');
  assert.equal(updated.updated, true);
  assert.equal(updated.plugin.dirName, 'ofmp.collab');
  assert.equal(updated.plugin.version, '1.0.0');
  assert.equal(updated.plugin.enabled, false);
  assert.equal(updated.plugin.status, 'disabled');
  await assert.rejects(() => fs.stat(path.join(workspace, 'ofmp.collab', 'marker.txt')), /ENOENT/);
  const names = await fs.readdir(workspace);
  assert.ok(!names.some((name) => name.startsWith('.ofmp-staging-')), 'staging folders are removed');
  assert.equal((await host.list()).plugins.filter((plugin) => plugin.id === 'ofmp.collab').length, 1);
  await host.setEnabled('ofmp.collab', true);
  assert.equal((await host.list()).plugins.find((plugin) => plugin.id === 'ofmp.collab').enabled, true);
});

test('refuses to install over duplicate or broken folders with the same id', async (t) => {
  const { root } = await freshRoot(t);
  const host = makeHost(root);
  const installed = await host.install('ofmp.collab');
  assert.equal(installed.plugin.id, 'ofmp.collab');
  const workspace = path.join(root, 'Local-plugin');
  await fs.cp(path.join(workspace, 'ofmp.collab'), path.join(workspace, 'ofmp.collab-copy'), { recursive: true });
  let list = await host.list();
  assert.equal(list.plugins.filter((plugin) => plugin.id === 'ofmp.collab').length, 2);
  for (const plugin of list.plugins) assert.equal(plugin.valid, false);
  await assert.rejects(() => host.install('ofmp.collab'), /remove or repair it before installing|remove the duplicates first/);
  await fs.rm(path.join(workspace, 'ofmp.collab-copy'), { recursive: true, force: true });

  const manifestPath = path.join(workspace, 'ofmp.collab', 'plugin.json');
  await fs.writeFile(manifestPath, '{}');
  list = await host.list();
  const broken = list.plugins.find((plugin) => plugin.dirName === 'ofmp.collab');
  assert.equal(broken.valid, false);
  await assert.rejects(() => host.install('ofmp.collab'), /remove or repair it before installing/);
  assert.equal(await fs.readFile(manifestPath, 'utf8'), '{}', 'the broken folder is not replaced');
});

test('rejects unsafe, mismatched and tampered archives before touching Local-plugin', async (t) => {
  const { dir, root } = await freshRoot(t);
  const validManifest = JSON.stringify(manifest('ofmp.archive.reach'));
  const goodCode = 'ofmp.registerCommand({ id: "ok", title: "OK", run: function () {} });';
  const archives = {
    'traversal.zip': zipOf({ '../escape.txt': 'evil', 'plugin.json': validManifest, 'index.js': goodCode }),
    'hidden.zip': zipOf({ 'plugin.json': validManifest, 'index.js': goodCode, '.secret': 'hidden' }),
    'absolute.zip': zipOf({ '/abs.txt': 'evil', 'plugin.json': validManifest, 'index.js': goodCode }),
    'wrong-id.zip': pluginArchive('ofmp.archive.other'),
    'v1.zip': pluginArchive('ofmp.archive.version', { version: '1.0.0' }),
    'good-sha.zip': pluginArchive('ofmp.archive.sha'),
    'nested.zip': zipOf({ 'wrapper/plugin.json': validManifest, 'wrapper/index.js': goodCode }),
    'traversal-nested.zip': zipOf({ 'folder/../../evil.txt': 'evil', 'plugin.json': validManifest, 'index.js': goodCode }),
  };
  const entries = [
    { id: 'ofmp.archive.traversal', name: 'Traversal', version: '1.0.0', download: 'plugins/traversal.zip' },
    { id: 'ofmp.archive.hidden', name: 'Hidden', version: '1.0.0', download: 'plugins/hidden.zip' },
    { id: 'ofmp.archive.absolute', name: 'Absolute', version: '1.0.0', download: 'plugins/absolute.zip' },
    { id: 'ofmp.archive.id', name: 'Wrong ID', version: '1.0.0', download: 'plugins/wrong-id.zip' },
    { id: 'ofmp.archive.version', name: 'Wrong Version', version: '2.0.0', download: 'plugins/v1.zip' },
    { id: 'ofmp.archive.sha', name: 'Wrong Hash', version: '1.0.0', download: 'plugins/good-sha.zip', sha256: '0'.repeat(64) },
    { id: 'ofmp.archive.nested', name: 'Nested Root', version: '1.0.0', download: 'plugins/nested.zip' },
    { id: 'ofmp.archive.nested-traversal', name: 'Nested Traversal', version: '1.0.0', download: 'plugins/traversal-nested.zip' },
    { id: 'ofmp.archive.escape', name: 'Escaping Archive', version: '1.0.0', download: '../outside.zip' },
  ];
  const storeDir = await storeDirWithArchives(t, archives, entries);
  const host = makeHost(root, { builtinCatalogPath: path.join(storeDir, 'catalog.json') });
  const store = await host.store();
  assert.equal(store.error, null);
  assert.equal(store.catalog.plugins.find((plugin) => plugin.id === 'ofmp.archive.escape').installable, false);
  await assert.rejects(() => host.install('ofmp.archive.traversal'), /Unsafe ZIP entry name/);
  await assert.rejects(() => host.install('ofmp.archive.hidden'), /Hidden files are not allowed/);
  await assert.rejects(() => host.install('ofmp.archive.absolute'), /Unsafe ZIP entry name/);
  await assert.rejects(() => host.install('ofmp.archive.id'), /does not match store id/);
  await assert.rejects(() => host.install('ofmp.archive.version'), /does not match store version/);
  await assert.rejects(() => host.install('ofmp.archive.sha'), /SHA-256 mismatch/);
  await assert.rejects(() => host.install('ofmp.archive.nested'), /plugin\.json is missing/);
  await assert.rejects(() => host.install('ofmp.archive.nested-traversal'), /Unsafe ZIP entry name/);
  await assert.rejects(() => host.install('ofmp.archive.escape'), /Built-in plugin download path escapes|Invalid built-in plugin|escape/i);
  assert.deepEqual((await host.list()).plugins, []);
  const workspace = path.join(root, 'Local-plugin');
  const names = await fs.readdir(workspace);
  assert.ok(!names.some((name) => name.startsWith('.ofmp-staging-')), 'failed installs clean up their staging folders');
  assert.ok(!names.includes('ofmp.archive.traversal'));
  assert.equal(await fs.stat(path.join(dir, 'escape.txt')).then(() => true, () => false), false);
  assert.equal(await fs.stat(path.join(root, 'escape.txt')).then(() => true, () => false), false);
});

test('normalizes plugin HTTP requests and rejects unsafe options', () => {
  const normalized = _test.normalizeHttpRequest({
    url: 'https://api.example.test/v1/chat/completions?x=1',
    method: 'post',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    body: '{"ok":true}',
    timeoutMs: 5000,
  });
  assert.equal(normalized.url, 'https://api.example.test/v1/chat/completions?x=1');
  assert.equal(normalized.method, 'POST');
  assert.deepEqual(normalized.headers, { 'content-type': 'application/json', authorization: 'Bearer secret' });
  assert.equal(normalized.body, '{"ok":true}');
  assert.equal(normalized.timeoutMs, 5000);
  assert.equal(_test.normalizeHttpRequest({ url: 'http://localhost:11434' }).method, 'POST');
  assert.equal(_test.normalizeHttpRequest({ url: 'http://localhost:11434', method: 'GET' }).body, undefined);

  const invalid = [
    [null, /must be an object/],
    [{ url: 'ftp://example.test' }, /only http and https/],
    [{ url: 'https://user:pass@example.test' }, /must not include credentials/],
    [{ url: 'https://example.test', headers: { Host: 'x' } }, /header "host" is not allowed/],
    [{ url: 'https://example.test', headers: { Cookie: 'a=b' } }, /header "cookie" is not allowed/],
    [{ url: 'https://example.test', headers: { 'X-Test': 'a\r\nb' } }, /must not contain line breaks/],
    [{ url: 'https://example.test', headers: { 'Content-Type': 'a', 'content-type': 'b' } }, /Duplicate plugin HTTP header/],
    [{ url: 'https://example.test', method: 'GET', body: 'x' }, /cannot include a body/],
    [{ url: 'https://example.test', method: 'PATCH' }, /must be GET or POST/],
    [{ url: 'https://example.test', timeoutMs: 999 }, /between 1000 and 180000/],
    [{ url: 'https://example.test', timeoutMs: 180001 }, /between 1000 and 180000/],
    [{ url: 'https://example.test', headers: [] }, /object of strings/],
    [{ url: 'https://example.test', headers: { X: 1 } }, /values must be strings/],
    [{ url: 'https://example.test', body: 'x'.repeat(2 * 1024 * 1024 + 1) }, /body is too large/],
  ];
  for (const [request, pattern] of invalid) {
    assert.throws(() => _test.normalizeHttpRequest(request), pattern);
  }
});

test('performs plugin HTTP requests, reports failures and supports cancellation', async (t) => {
  const { root } = await freshRoot(t);
  const calls = [];
  const response = {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : name.toLowerCase() === 'content-length' ? '17' : null) },
    async arrayBuffer() {
      const bytes = Buffer.from('{"choices": []}');
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
  let rejectPending = null;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/pending')) {
      return await new Promise((resolve, reject) => {
        rejectPending = reject;
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }
    if (url.includes('/fail')) throw new Error('network down');
    if (url.includes('/invalid')) return { ok: 'yes', status: 200 };
    if (url.includes('/huge')) return { ok: true, status: 200, headers: { get: () => String(8 * 1024 * 1024 + 1) }, async arrayBuffer() { return new ArrayBuffer(0); } };
    if (url.includes('/http-error')) return { ok: false, status: 401, statusText: 'Unauthorized', headers: { get: () => 'application/json' }, async arrayBuffer() { const bytes = Buffer.from('{"error":{"message":"bad key"}}'); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
    return response;
  };
  const host = makeHost(root, { fetchImpl });

  const result = await host.httpRequest('ofmp.ai.chat', {
    url: 'https://api.example.test/v1/chat/completions',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
    body: '{"model":"m"}',
    timeoutMs: 5000,
  }, 'req-success-1');
  assert.deepEqual(result, {
    ok: true,
    status: 200,
    statusText: 'OK',
    contentType: 'application/json',
    body: '{"choices": []}',
  });
  assert.equal(calls.at(-1).init.method, 'POST');
  assert.equal(calls.at(-1).init.redirect, 'error');
  assert.equal(calls.at(-1).init.headers.authorization, 'Bearer secret');
  assert.equal(calls.at(-1).init.body, '{"model":"m"}');
  assert.equal(calls.at(-1).init.signal instanceof AbortSignal, true);

  const failedResponse = await host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/http-error' });
  assert.equal(failedResponse.ok, false);
  assert.equal(failedResponse.status, 401);
  assert.equal(failedResponse.body, '{"error":{"message":"bad key"}}');

  await assert.rejects(() => host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/fail' }), /request failed: network down/);
  await assert.rejects(() => host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/invalid' }), /invalid response/);
  await assert.rejects(() => host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/huge' }), /response is too large/);
  assert.throws(() => host.httpRequest('bad id', { url: 'https://api.example.test/' }), /Invalid plugin id/);
  assert.throws(() => host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/' }, 'short'), /Invalid plugin HTTP request id/);

  const pending = host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/pending', timeoutMs: 5000 }, 'req-pending-1');
  while (typeof rejectPending !== 'function') await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(host.httpAbort('ofmp.ai.chat', 'req-pending-1'), true);
  assert.equal(host.httpAbort('ofmp.ai.chat', 'req-pending-1'), false);
  await assert.rejects(() => pending, /request was cancelled/);

  const duplicate = host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/pending', timeoutMs: 5000 }, 'req-duplicate-1');
  while (typeof rejectPending !== 'function') await new Promise((resolve) => setTimeout(resolve, 1));
  await assert.rejects(() => host.httpRequest('ofmp.ai.chat', { url: 'https://api.example.test/' }, 'req-duplicate-1'), /request id is already in use/);
  assert.equal(host.httpAbort('ofmp.ai.chat', 'req-duplicate-1'), true);
  await assert.rejects(() => duplicate, /request was cancelled/);
});

