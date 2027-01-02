import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

import {
  installPluginRuntime,
  wrapPluginCode,
  friendlyError,
  PLUGIN_API_VERSION,
  MAX_PLUGIN_COMMANDS,
} from '../../src/editor/plugins/runtime.js';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST_GLOBAL_KEYS = ['__ofmpPlugins', '__ofmpTest'];

function trackGlobals(t) {
  const saved = new Map(TEST_GLOBAL_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
}

function installFakeDocument(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const styles = [];
  const head = {
    appendChild(element) {
      element.parentNode = head;
      styles.push(element);
      return element;
    },
  };
  globalThis.document = {
    head,
    createElement(tag) {
      if (tag !== 'style') throw new Error('Unexpected element: ' + tag);
      const element = {
        tagName: 'STYLE',
        dataset: {},
        textContent: '',
        parentNode: null,
        remove() {
          if (element.parentNode === head) {
            const index = styles.indexOf(element);
            if (index >= 0) styles.splice(index, 1);
            element.parentNode = null;
          }
        },
      };
      return element;
    },
  };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  return { styles };
}

function silenceErrors(t) {
  const original = console.error;
  const errors = [];
  console.error = (...args) => {
    errors.push(args.map((value) => (value instanceof Error ? value.message : String(value))).join(' '));
  };
  t.after(() => {
    console.error = original;
  });
  return errors;
}

function makeRecord(id, overrides = {}) {
  return {
    id,
    dirName: id,
    name: 'Plugin ' + id,
    version: '1.0.0',
    description: '',
    author: 'OFMP',
    homepage: '',
    apiVersion: 1,
    valid: true,
    enabled: true,
    status: 'enabled',
    error: null,
    ...overrides,
  };
}

function makeBridge(records, codes = {}, options = {}) {
  const state = {
    records: records.map((record) => ({ ...record })),
    bundles: new Map(Object.entries(codes)),
    storage: new Map(),
    aiConfig: null,
    agreement: { version: 1, acceptedVersion: 0, acceptedAt: null },
    calls: [],
    storeResult: null,
    installResult: null,
  };
  const list = () => ({
    root: 'C:/ofmp-test',
    localPluginDir: 'C:/ofmp-test/Local-plugin',
    directoryError: null,
    plugins: state.records.map((record) => ({ ...record })),
  });
  state.list = list;
  const bridge = {
    state,
    async pluginList() {
      state.calls.push(['list']);
      return list();
    },
    async pluginGetBundle(id) {
      state.calls.push(['getBundle', id]);
      const record = state.records.find((item) => item.id === id);
      if (!record || !record.valid || !record.enabled) throw new Error('Plugin "' + id + '" is not available');
      const code = state.bundles.get(id);
      if (typeof code !== 'string') throw new Error('No code for ' + id);
      return {
        id,
        manifest: { id, name: record.name, version: record.version, apiVersion: record.apiVersion },
        code,
        styles: options.styles && options.styles[id] ? options.styles[id] : [],
      };
    },
    async pluginExecute(code) {
      state.calls.push(['execute']);
      return vm.runInThisContext(code, { filename: 'ofmp-plugin-test.js' });
    },
    async pluginSetEnabled(id, enabled) {
      state.calls.push(['setEnabled', id, enabled]);
      const record = state.records.find((item) => item.id === id);
      if (!record || !record.valid) throw new Error('Plugin "' + id + '" is not available');
      record.enabled = enabled === true;
      record.status = record.enabled ? 'enabled' : 'disabled';
      return list();
    },
    async pluginInstall(id) {
      state.calls.push(['install', id]);
      if (state.installResult) return state.installResult(id, state);
      throw new Error('Unexpected install: ' + id);
    },
    pluginStore() {
      state.calls.push(['store']);
      return state.storeResult || {
        source: '', builtin: true, catalog: { name: 'Test store', plugins: [], warnings: [] }, error: null,
      };
    },
    pluginSetStoreSource(url) {
      state.calls.push(['setStoreSource', url]);
      state.storeResult = { source: url, builtin: url === '', catalog: null, error: null };
      return state.storeResult;
    },
    pluginOpenFolder() {
      state.calls.push(['openFolder']);
      return { path: 'C:/ofmp-test/Local-plugin' };
    },
    async pluginStorageGet(id, key) {
      state.calls.push(['storageGet', id, key]);
      const map = state.storage.get(id);
      return map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    async pluginStorageSet(id, key, value) {
      state.calls.push(['storageSet', id, key, value]);
      if (!state.storage.has(id)) state.storage.set(id, {});
      state.storage.get(id)[key] = value;
      return true;
    },
    async pluginStorageRemove(id, key) {
      state.calls.push(['storageRemove', id, key]);
      const map = state.storage.get(id);
      if (map && Object.prototype.hasOwnProperty.call(map, key)) {
        delete map[key];
        return true;
      }
      return false;
    },
    async pluginAiConfigGet() {
      state.calls.push(['aiConfigGet']);
      return state.aiConfig === null ? null : JSON.parse(JSON.stringify(state.aiConfig));
    },
    async pluginAiConfigSet(value) {
      state.calls.push(['aiConfigSet', value]);
      state.aiConfig = JSON.parse(JSON.stringify(value));
      return true;
    },
    async pluginAgreementGet() {
      state.calls.push(['agreementGet']);
      return { ...state.agreement };
    },
    async pluginAgreementAccept() {
      state.calls.push(['agreementAccept']);
      state.agreement = {
        version: state.agreement.version,
        acceptedVersion: state.agreement.version,
        acceptedAt: '2026-01-01T00:00:00.000Z',
      };
      return { ...state.agreement };
    },
  };
  return bridge;
}

function makeApi(overrides = {}) {
  const state = {
    project: {
      name: 'Demo',
      features: [
        { id: 'f1', category: 'road' },
        { id: 'f2', category: 'road' },
        { id: 'f3', category: 'water' },
        { id: 'f4', category: '' },
      ],
      nodes: [],
    },
    selected: ['f1', 'f2', 'f4'],
    events: [],
    clipboard: '',
    locale: 'zh',
  };
  const api = {
    state,
    getProject: () => state.project,
    getSelection: () => state.selected,
    setSelection: (ids) => {
      state.selected = ids.slice();
      state.events.push(['setSelection', ids.slice()]);
      return state.selected.slice();
    },
    edit: (fn, label, options) => {
      state.events.push(['edit', label, options]);
      return fn();
    },
    runCommand: (action) => {
      state.events.push(['runCommand', action]);
      return true;
    },
    commandEnabled: (action) => action === 'save',
    render: () => {
      state.events.push(['render']);
    },
    refresh: () => {
      state.events.push(['refresh']);
    },
    notify: (message) => {
      state.events.push(['notify', message]);
    },
    locale: () => state.locale,
    clipboardWrite: async (text) => {
      state.clipboard = text;
      state.events.push(['clipboardWrite', text]);
    },
    clipboardRead: async () => state.clipboard,
  };
  return Object.assign(api, overrides);
}

function setup(t, options = {}) {
  trackGlobals(t);
  const document = installFakeDocument(t);
  const errors = silenceErrors(t);
  const api = makeApi(options.apiOverrides);
  const bridge = makeBridge(options.records || [], options.codes || {}, options);
  if (options.bridgeOverrides) Object.assign(bridge, options.bridgeOverrides);
  const runtime = installPluginRuntime({
    api,
    bridge: options.bridge !== undefined ? options.bridge : bridge,
  });
  return { runtime, api, bridge, document, errors };
}

const P1_CODE = [
  'ofmp.registerCommand({ id: "a", title: "Alpha", description: "First", run: function () { ofmp.notify("ran a"); } });',
  'ofmp.registerCommand({ id: "b", title: "Beta", run: function () { ofmp.selection.set(["f3"]); throw new Error("nope"); } });',
].join('\n');

test('wrapPluginCode scopes plugin code and reports activation and failure', (t) => {
  trackGlobals(t);
  let context = null;
  let activated = 0;
  let failure = null;
  globalThis.__ofmpPlugins = {
    context(id) {
      assert.equal(id, 'ofmp.wrap');
      context = {};
      return context;
    },
    plugin(id) {
      assert.equal(id, 'ofmp.wrap');
      return { id, name: 'Wrap Plugin' };
    },
    activated(id) {
      assert.equal(id, 'ofmp.wrap');
      activated += 1;
    },
    failed(id, error) {
      assert.equal(id, 'ofmp.wrap');
      failure = error;
    },
  };
  const source = [
    'var leakedWrapperValue = 42;',
    'function leakedWrapperFunction() { return 1; }',
    'ofmp.answer = plugin.name;',
  ].join('\n');
  vm.runInThisContext(wrapPluginCode('ofmp.wrap', source));
  assert.equal(context.answer, 'Wrap Plugin');
  assert.equal(globalThis.leakedWrapperValue, undefined);
  assert.equal(globalThis.leakedWrapperFunction, undefined);
  assert.equal(activated, 1);
  assert.equal(failure, null);

  vm.runInThisContext(wrapPluginCode('ofmp.wrap', 'throw new Error("boom");'));
  assert.equal(activated, 1);
  assert.ok(failure instanceof Error);
  assert.equal(failure.message, 'boom');

  delete globalThis.__ofmpPlugins;
  assert.doesNotThrow(() => vm.runInThisContext(wrapPluginCode('ofmp.wrap', 'throw new Error("must not run");')));
  assert.throws(() => wrapPluginCode(1, 'x'), /expects a plugin id and source string/);
  assert.throws(() => wrapPluginCode('ofmp.wrap', 2), /expects a plugin id and source string/);
});

test('activates enabled plugins, builds menus, runs commands and manages activation state', async (t) => {
  const { runtime, api, bridge, document, errors } = setup(t, {
    records: [
      makeRecord('ofmp.a', { name: 'Alpha Plugin' }),
      makeRecord('ofmp.off', { enabled: false, status: 'disabled', name: 'Disabled Plugin' }),
      makeRecord('ofmp.bad', { valid: false, enabled: false, status: 'invalid', error: 'Broken manifest' }),
      makeRecord('ofmp.plain', { name: 'Plain Plugin' }),
    ],
    codes: {
      'ofmp.a': P1_CODE,
      'ofmp.off': 'throw new Error("disabled plugin must not load");',
      'ofmp.bad': 'throw new Error("invalid plugin must not load");',
      'ofmp.plain': 'ofmp.notify("plain loaded");',
    },
    styles: { 'ofmp.a': ['body { color: red; }', 'body { background: blue; }'] },
  });
  const callCount = (name) => bridge.state.calls.filter((call) => call[0] === name).length;
  const snap = await runtime.init();
  assert.equal(snap.initError, null);
  assert.equal(snap.bridgeAvailable, true);
  assert.equal(snap.root, 'C:/ofmp-test');
  assert.equal(snap.localPluginDir, 'C:/ofmp-test/Local-plugin');
  assert.equal(snap.directoryError, null);
  const byId = (id) => runtime.snapshot().plugins.find((plugin) => plugin.id === id);
  assert.equal(byId('ofmp.a').active, true);
  assert.equal(byId('ofmp.a').loading, false);
  assert.equal(byId('ofmp.a').loadError, null);
  assert.deepEqual(byId('ofmp.a').commands.map((command) => command.id), ['a', 'b']);
  assert.deepEqual(byId('ofmp.a').commands.map((command) => command.title), ['Alpha', 'Beta']);
  assert.equal(byId('ofmp.off').active, false);
  assert.equal(byId('ofmp.bad').active, false);
  assert.equal(byId('ofmp.bad').loadError, null);
  assert.equal(byId('ofmp.plain').active, true);
  assert.deepEqual(byId('ofmp.plain').commands, []);
  assert.deepEqual(
    bridge.state.calls.filter((call) => call[0] === 'getBundle').map((call) => call[1]).sort(),
    ['ofmp.a', 'ofmp.plain'],
  );
  assert.equal(document.styles.length, 1);
  assert.equal(document.styles[0].dataset.ofmpPlugin, 'ofmp.a');
  assert.equal(document.styles[0].textContent, 'body { color: red; }\nbody { background: blue; }');

  const menus = runtime.menuItems();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].label, 'Alpha Plugin');
  assert.equal(menus[0].noTranslate, true);
  assert.deepEqual(menus[0].children.map((item) => item.label), ['Alpha', 'Beta']);
  assert.equal(menus[0].children.every((item) => item.noTranslate === true && typeof item.action === 'function'), true);

  const eventsBefore = api.state.events.length;
  assert.equal(await runtime.runPluginCommand('ofmp.a', 'a'), true);
  assert.deepEqual(api.state.events.slice(eventsBefore), [['notify', 'ran a']]);
  menus[0].children[0].action();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(api.state.events.at(-1), ['notify', 'ran a']);

  const beforeB = api.state.events.length;
  assert.equal(await runtime.runPluginCommand('ofmp.a', 'b'), false);
  assert.deepEqual(api.state.events.slice(beforeB), [
    ['setSelection', ['f3']],
    ['notify', 'Plugin "Alpha Plugin" command failed: nope'],
  ]);
  assert.deepEqual(api.state.selected, ['f3']);
  assert.equal(await runtime.runPluginCommand('ofmp.a', 'missing'), false);
  assert.equal(await runtime.runPluginCommand('ofmp.plain', 'a'), false);
  assert.equal(await runtime.runPluginCommand('ofmp.none', 'a'), false);
  assert.equal(errors.some((message) => message.includes('command "b" failed')), true);

  const changes = [];
  const unsubscribe = runtime.subscribe(() => {
    changes.push(runtime.snapshot().plugins.find((plugin) => plugin.id === 'ofmp.a'));
  });
  const disabled = await runtime.setEnabled('ofmp.a', false);
  const disabledA = disabled.plugins.find((plugin) => plugin.id === 'ofmp.a');
  assert.equal(disabledA.enabled, false);
  assert.equal(disabledA.active, false);
  assert.deepEqual(disabledA.commands, []);
  assert.equal(document.styles.length, 0);
  assert.equal(runtime.menuItems().length, 0);
  assert.equal(changes.at(-1).active, false);
  assert.deepEqual(bridge.state.calls.filter((call) => call[0] === 'setEnabled').at(-1), ['setEnabled', 'ofmp.a', false]);
  unsubscribe();
  const changeCount = changes.length;
  const enabled = await runtime.setEnabled('ofmp.a', true);
  assert.equal(enabled.plugins.find((plugin) => plugin.id === 'ofmp.a').active, true);
  assert.equal(byId('ofmp.a').commands.length, 2);
  assert.equal(document.styles.length, 1);
  assert.equal(runtime.menuItems().length, 1);
  assert.equal(changes.length, changeCount);
  assert.equal(callCount('getBundle'), 3);
  assert.equal(callCount('execute'), 3);

  const bundlesBeforeScan = callCount('getBundle');
  await runtime.scan();
  assert.equal(callCount('getBundle'), bundlesBeforeScan);
  assert.equal(byId('ofmp.a').active, true);

  bridge.state.records.find((record) => record.id === 'ofmp.a').version = '1.1.0';
  const beforeUpgrade = callCount('getBundle');
  await runtime.scan();
  assert.equal(callCount('getBundle'), beforeUpgrade + 1);
  assert.equal(byId('ofmp.a').version, '1.1.0');
  assert.equal(byId('ofmp.a').active, true);
  assert.equal(byId('ofmp.a').commands.length, 2);
  assert.equal(document.styles.length, 1);

  bridge.state.installResult = (id, state) => ({
    plugin: state.records.find((record) => record.id === id),
    updated: false,
    list: state.list(),
  });
  const beforeInstall = callCount('getBundle');
  const installResult = await runtime.install('ofmp.a');
  assert.equal(installResult.updated, false);
  assert.equal(installResult.plugin.id, 'ofmp.a');
  assert.equal(callCount('getBundle'), beforeInstall + 1);
  assert.equal(byId('ofmp.a').active, true);
  assert.equal(byId('ofmp.a').commands.length, 2);
  assert.equal(document.styles.length, 1);
  assert.equal(runtime.menuItems().length, 1);
});

test('exposes the documented context API and validates arguments', async (t) => {
  const { runtime, api, bridge } = setup(t, {
    records: [makeRecord('ofmp.ctx', { name: 'Context Plugin', description: 'Context description' })],
    codes: { 'ofmp.ctx': 'globalThis.__ofmpTest = { context: ofmp, plugin: plugin };' },
  });
  const snap = await runtime.init();
  assert.equal(snap.plugins[0].active, true);
  const captured = globalThis.__ofmpTest;
  const context = captured.context;
  assert.equal(context.apiVersion, PLUGIN_API_VERSION);
  assert.equal(context.apiVersion, 1);
  assert.deepEqual(
    { ...context.plugin },
    {
      id: 'ofmp.ctx', name: 'Context Plugin', version: '1.0.0', apiVersion: 1,
      description: 'Context description', author: 'OFMP',
    },
  );
  assert.equal(Object.isFrozen(context), true);
  assert.equal(Object.isFrozen(context.plugin), true);
  assert.equal(Object.isFrozen(context.storage), true);
  assert.equal(Object.isFrozen(context.aiConfig), true);
  assert.equal(Object.isFrozen(context.clipboard), true);
  assert.equal(Object.isFrozen(captured.plugin), true);

  const firstProject = api.state.project;
  assert.equal(context.project.get(), firstProject);
  api.state.project = { name: 'Replaced', features: [] };
  assert.equal(context.project.get(), api.state.project);

  const copy = context.selection.get();
  copy.push('mutated');
  assert.equal(api.state.selected.includes('mutated'), false);
  const ids = ['f2', 'f9'];
  context.selection.set(ids);
  ids.push('f10');
  assert.deepEqual(api.state.selected, ['f2', 'f9']);
  assert.equal(api.state.events.at(-1)[0], 'setSelection');
  assert.throws(() => context.selection.set('f1'), /expects an array of feature ids/);
  assert.throws(() => context.selection.set([1]), /expects an array of feature ids/);

  let editRuns = 0;
  const editReturn = context.edit(() => {
    editRuns += 1;
    return 'value';
  }, 'Rename', { history: false });
  assert.equal(editReturn, 'value');
  assert.equal(editRuns, 1);
  assert.deepEqual(api.state.events.at(-1), ['edit', 'Context Plugin: Rename', { history: false }]);
  assert.equal(context.edit(() => 0), 0);
  assert.equal(api.state.events.at(-1)[0], 'edit');
  assert.equal(api.state.events.at(-1)[1], 'Context Plugin');
  assert.throws(() => context.edit(async () => 1), /must be synchronous/);
  assert.throws(() => context.edit(5), /expects a function/);
  assert.throws(() => context.edit(() => 1, 42), /label must be a string/);

  assert.equal(context.runCommand('save'), true);
  assert.deepEqual(api.state.events.at(-1), ['runCommand', 'save']);
  assert.throws(() => context.runCommand(''), /expects an action string/);
  assert.equal(context.commandEnabled('save'), true);
  assert.equal(context.commandEnabled('other'), false);
  assert.throws(() => context.commandEnabled(''), /expects an action string/);
  context.render();
  context.refresh();
  assert.equal(api.state.events.at(-2)[0], 'render');
  assert.equal(api.state.events.at(-1)[0], 'refresh');
  context.notify(123);
  assert.deepEqual(api.state.events.at(-1), ['notify', '123']);
  assert.equal(context.locale(), 'zh');
  api.state.locale = 'en';
  assert.equal(context.locale(), 'en');

  await context.clipboard.writeText('copied');
  assert.equal(api.state.clipboard, 'copied');
  assert.equal(await context.clipboard.readText(), 'copied');
  await assert.rejects(() => context.clipboard.writeText(42), /expects a string/);

  await assert.rejects(() => context.storage.get('bad key'), /Storage key must use/);
  await assert.rejects(() => context.storage.set('x'.repeat(65), 1), /Storage key must use/);
  await assert.rejects(() => context.storage.remove(''), /Storage key must use/);
  await context.storage.set('settings', { theme: 'dark' });
  assert.deepEqual(await context.storage.get('settings'), { theme: 'dark' });
  assert.equal(await context.storage.get('missing'), null);
  assert.equal(await context.storage.remove('settings'), true);
  assert.equal(await context.storage.remove('settings'), false);
  assert.deepEqual(bridge.state.storage.get('ofmp.ctx'), {});
  assert.equal(
    bridge.state.calls.some((call) => call[0] === 'storageSet' && call[1] === 'ofmp.ctx' && call[2] === 'settings' && call[3].theme === 'dark'),
    true,
  );

  assert.equal(await context.aiConfig.get(), null);
  const sharedConfig = { baseUrl: 'https://api.example.test/v1', model: 'test-model', apiKey: 'sk-shared', drawMode: 'preview' };
  await context.aiConfig.set(sharedConfig);
  assert.deepEqual(await context.aiConfig.get(), sharedConfig);
  assert.deepEqual(bridge.state.aiConfig, sharedConfig);
  assert.equal(await context.aiConfig.get() === bridge.state.aiConfig, false);
});

test('registerCommand validates definitions, unregisters and caps commands', async (t) => {
  const { runtime } = setup(t, {
    records: [makeRecord('ofmp.cmd', { name: 'Command Plugin' })],
    codes: { 'ofmp.cmd': 'globalThis.__ofmpTest = { context: ofmp };' },
  });
  await runtime.init();
  const context = globalThis.__ofmpTest.context;
  assert.throws(() => context.registerCommand(), /must be an object/);
  assert.throws(() => context.registerCommand([]), /must be an object/);
  assert.throws(() => context.registerCommand({ id: 'Bad', title: 'Bad', run() {} }), /Command id must use/);
  assert.throws(() => context.registerCommand({ id: 'ok', title: '', run() {} }), /Command title must be 1-80/);
  assert.throws(() => context.registerCommand({ id: 'ok', title: 'x'.repeat(81), run() {} }), /Command title must be 1-80/);
  assert.throws(() => context.registerCommand({ id: 'ok', title: 'OK', description: 'x'.repeat(201), run() {} }), /at most 200/);
  assert.throws(() => context.registerCommand({ id: 'ok', title: 'OK', run: 'nope' }), /run must be a function/);

  let runs = 0;
  const unregister = context.registerCommand({
    id: 'ok', title: '  OK  ', description: '  Does things  ', run() { runs += 1; },
  });
  assert.deepEqual(runtime.snapshot().plugins[0].commands, [{ id: 'ok', title: 'OK', description: 'Does things' }]);
  let menus = runtime.menuItems();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].label, 'Command Plugin');
  assert.equal(menus[0].children.length, 1);
  assert.equal(menus[0].children[0].label, 'OK');
  assert.equal(await runtime.runPluginCommand('ofmp.cmd', 'ok'), true);
  assert.equal(runs, 1);
  assert.throws(() => context.registerCommand({ id: 'ok', title: 'Again', run() {} }), /already registered/);
  unregister();
  unregister();
  assert.deepEqual(runtime.snapshot().plugins[0].commands, []);
  assert.deepEqual(runtime.menuItems(), []);
  assert.equal(await runtime.runPluginCommand('ofmp.cmd', 'ok'), false);

  for (let i = 0; i < MAX_PLUGIN_COMMANDS; i += 1) {
    context.registerCommand({ id: 'cmd' + i, title: 'Command ' + i, run() {} });
  }
  assert.equal(runtime.snapshot().plugins[0].commands.length, MAX_PLUGIN_COMMANDS);
  menus = runtime.menuItems();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].children.length, MAX_PLUGIN_COMMANDS);
  assert.throws(() => context.registerCommand({ id: 'overflow', title: 'Overflow', run() {} }), /at most 32 commands/);
  assert.equal(runtime.snapshot().plugins[0].commands.length, MAX_PLUGIN_COMMANDS);
});

test('captures activation failures, removes partial state and retries after fixes', async (t) => {
  const { runtime, bridge, document, errors } = setup(t, {
    records: [
      makeRecord('ofmp.boom'),
      makeRecord('ofmp.syntax'),
      makeRecord('ofmp.late'),
      makeRecord('ofmp.retry'),
    ],
    codes: {
      'ofmp.boom': 'throw new Error("boom");',
      'ofmp.syntax': 'ofmp.registerCommand({',
      'ofmp.late': 'ofmp.registerCommand({ id: "ok", title: "OK", run: function () {} }); throw new Error("late failure");',
      'ofmp.retry': 'throw new Error("retry me");',
    },
    styles: {
      'ofmp.boom': ['body { color: red; }'],
      'ofmp.late': ['body { color: blue; }'],
    },
  });
  const snap = await runtime.init();
  const byId = (id) => snap.plugins.find((plugin) => plugin.id === id);
  assert.equal(byId('ofmp.boom').active, false);
  assert.equal(byId('ofmp.boom').loading, false);
  assert.equal(byId('ofmp.boom').loadError, 'boom');
  assert.deepEqual(byId('ofmp.boom').commands, []);
  assert.equal(byId('ofmp.syntax').active, false);
  assert.match(byId('ofmp.syntax').loadError, /Unexpected/);
  assert.equal(byId('ofmp.late').active, false);
  assert.equal(byId('ofmp.late').loadError, 'late failure');
  assert.deepEqual(byId('ofmp.late').commands, []);
  assert.equal(byId('ofmp.retry').active, false);
  assert.equal(byId('ofmp.retry').loadError, 'retry me');
  assert.equal(document.styles.length, 0);
  assert.deepEqual(runtime.menuItems(), []);
  assert.equal(errors.filter((message) => message.includes('failed to load')).length, 4);

  bridge.state.bundles.set('ofmp.retry', 'ofmp.registerCommand({ id: "fixed", title: "Fixed", run: function () {} });');
  const retried = await runtime.scan();
  const fixed = retried.plugins.find((plugin) => plugin.id === 'ofmp.retry');
  assert.equal(fixed.active, true);
  assert.equal(fixed.loadError, null);
  assert.deepEqual(fixed.commands.map((command) => command.id), ['fixed']);
  const menus = runtime.menuItems();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].label, 'Plugin ofmp.retry');
  assert.equal(byId('ofmp.boom').loadError, 'boom');
});

test('rejects invalid bundles, invalid styles and incomplete activation', async (t) => {
  const { runtime, bridge, document } = setup(t, {
    records: [makeRecord('ofmp.manifest'), makeRecord('ofmp.styles'), makeRecord('ofmp.silent')],
    codes: {
      'ofmp.manifest': 'ofmp.registerCommand({ id: "ok", title: "OK", run: function () {} });',
      'ofmp.styles': 'ofmp.registerCommand({ id: "ok", title: "OK", run: function () {} });',
      'ofmp.silent': 'ofmp.registerCommand({ id: "ok", title: "OK", run: function () {} });',
    },
    styles: { 'ofmp.styles': ['body {}', 5] },
  });
  const originalGetBundle = bridge.pluginGetBundle;
  bridge.pluginGetBundle = async (id) => {
    const bundle = await originalGetBundle(id);
    if (id === 'ofmp.manifest') bundle.manifest.id = 'ofmp.other';
    return bundle;
  };
  bridge.pluginExecute = async (code) => {
    if (code.includes('"ofmp.silent"')) return undefined;
    return vm.runInThisContext(code, { filename: 'ofmp-plugin-test.js' });
  };
  const snap = await runtime.init();
  const byId = (id) => snap.plugins.find((plugin) => plugin.id === id);
  assert.equal(byId('ofmp.manifest').active, false);
  assert.match(byId('ofmp.manifest').loadError, /does not match/);
  assert.equal(byId('ofmp.styles').active, false);
  assert.match(byId('ofmp.styles').loadError, /styles are invalid/);
  assert.equal(byId('ofmp.silent').active, false);
  assert.equal(byId('ofmp.silent').loadError, 'Plugin did not finish activation');
  assert.equal(document.styles.length, 0);
  assert.deepEqual(runtime.snapshot().plugins.map((plugin) => plugin.commands.length), [0, 0, 0]);
  assert.deepEqual(runtime.menuItems(), []);
});

test('reports a missing bridge and recovers from failed scans', async (t) => {
  trackGlobals(t);
  installFakeDocument(t);
  silenceErrors(t);
  const api = makeApi();
  const noBridge = installPluginRuntime({ api, bridge: null });
  const missing = await noBridge.init();
  assert.equal(missing.bridgeAvailable, false);
  assert.match(missing.initError, /plugin bridge is unavailable/);
  assert.equal(noBridge.info().bridgeAvailable, false);
  assert.match(noBridge.info().initError, /plugin bridge is unavailable/);
  assert.deepEqual(noBridge.snapshot().plugins, []);
  await assert.rejects(() => noBridge.scan(), /plugin bridge is unavailable/);
  await assert.rejects(() => noBridge.setEnabled('ofmp.a', true), /plugin bridge is unavailable/);
  await assert.rejects(() => noBridge.install('ofmp.a'), /plugin bridge is unavailable/);
  assert.throws(() => noBridge.store(), /plugin bridge is unavailable/);
  assert.throws(() => noBridge.setStoreSource(''), /plugin bridge is unavailable/);
  assert.throws(() => noBridge.openFolder(), /plugin bridge is unavailable/);
  assert.throws(() => noBridge.subscribe(null), /expects a function/);
  assert.deepEqual(noBridge.menuItems(), []);

  const bridge = makeBridge([makeRecord('ofmp.one')], {
    'ofmp.one': 'ofmp.registerCommand({ id: "hello", title: "Hello", run: function () {} });',
  });
  const realList = bridge.pluginList;
  let fail = true;
  bridge.pluginList = async () => {
    if (fail) throw new Error('host exploded');
    return realList();
  };
  const runtime = installPluginRuntime({ api, bridge });
  const failed = await runtime.init();
  assert.equal(failed.initError, 'host exploded');
  assert.equal(failed.plugins.length, 0);
  await assert.rejects(() => runtime.scan(), /host exploded/);
  assert.equal(runtime.info().initError, 'host exploded');
  fail = false;
  const recovered = await runtime.scan();
  assert.equal(recovered.initError, null);
  assert.equal(recovered.plugins.length, 1);
  assert.equal(recovered.plugins[0].active, true);
  assert.equal(runtime.menuItems().length, 1);
});

test('delegates store operations and reloads plugins after installation', async (t) => {
  const { runtime, api, bridge, document } = setup(t, {
    records: [],
    codes: {
      'ofmp.new': 'ofmp.registerCommand({ id: "go", title: "Go", run: function () { ofmp.notify("new plugin ran"); } });',
    },
    styles: { 'ofmp.new': ['body { opacity: 1; }'] },
  });
  await runtime.init();
  assert.equal(runtime.snapshot().plugins.length, 0);
  bridge.state.storeResult = {
    source: 'https://plugins.example/catalog.json',
    builtin: false,
    catalog: {
      name: 'Remote',
      plugins: [{ id: 'ofmp.new', name: 'New Plugin', version: '2.0.0', installable: true }],
      warnings: [],
    },
    error: null,
  };
  const listed = await runtime.store();
  assert.equal(listed.catalog.name, 'Remote');
  assert.deepEqual(bridge.state.calls.at(-1), ['store']);
  const changed = runtime.setStoreSource('https://plugins.example/other.json');
  assert.equal(changed.source, 'https://plugins.example/other.json');
  assert.deepEqual(bridge.state.calls.at(-1), ['setStoreSource', 'https://plugins.example/other.json']);
  const folder = await runtime.openFolder();
  assert.equal(folder.path, 'C:/ofmp-test/Local-plugin');
  assert.deepEqual(bridge.state.calls.at(-1), ['openFolder']);

  bridge.state.installResult = (id, state) => {
    const record = makeRecord('ofmp.new', { name: 'New Plugin', version: '2.0.0' });
    state.records.push(record);
    return { plugin: record, updated: false, list: state.list() };
  };
  const installed = await runtime.install('ofmp.new');
  assert.equal(installed.updated, false);
  assert.equal(installed.plugin.id, 'ofmp.new');
  const snap = runtime.snapshot();
  assert.equal(snap.plugins.length, 1);
  assert.equal(snap.plugins[0].active, true);
  assert.deepEqual(snap.plugins[0].commands.map((command) => command.id), ['go']);
  assert.equal(document.styles.length, 1);
  assert.equal(document.styles[0].dataset.ofmpPlugin, 'ofmp.new');
  const before = api.state.events.length;
  assert.equal(await runtime.runPluginCommand('ofmp.new', 'go'), true);
  assert.deepEqual(api.state.events.slice(before), [['notify', 'new plugin ran']]);
  assert.equal(runtime.menuItems()[0].label, 'New Plugin');

  bridge.state.installResult = () => ({});
  await assert.rejects(() => runtime.install('ofmp.new'), /returned no plugin list/);
  assert.equal(runtime.snapshot().plugins[0].active, true);
});

test('friendlyError strips IPC prefixes', () => {
  assert.equal(friendlyError(new Error("Error invoking remote method 'plugins:list': Error: exploded")), 'exploded');
  assert.equal(friendlyError(new TypeError('TypeError: bad')), 'bad');
  assert.equal(friendlyError(''), 'Unknown error');
  assert.equal(friendlyError(null), 'null');
});

test('forwards plugin market agreement state through the bridge', async (t) => {
  trackGlobals(t);
  const bridge = makeBridge([]);
  const runtime = installPluginRuntime({ api: makeApi(), bridge });
  assert.deepEqual(await runtime.agreementGet(), { version: 1, acceptedVersion: 0, acceptedAt: null });
  const accepted = await runtime.agreementAccept();
  assert.deepEqual(accepted, { version: 1, acceptedVersion: 1, acceptedAt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(await runtime.agreementGet(), accepted);
  assert.deepEqual(
    bridge.state.calls.filter(call => call[0] === 'agreementGet' || call[0] === 'agreementAccept'),
    [['agreementGet'], ['agreementAccept'], ['agreementGet']],
  );
});

test('integrates the real host: installs a store plugin and runs its command', async (t) => {
  trackGlobals(t);
  const document = installFakeDocument(t);
  silenceErrors(t);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ofmp-plugin-runtime-'));
  t.after(() => fs.rm(tempDir, { recursive: true, force: true }));
  const pluginId = 'ofmp.fixture.stats';
  const code = [
    '(function () {',
    '  ofmp.registerCommand({',
    "    id: 'summary',",
    "    title: 'Fixture summary',",
    '    run: function () {',
    '      var project = ofmp.project.get() || {};',
    '      var features = Array.isArray(project.features) ? project.features : [];',
    '      var selection = ofmp.selection.get();',
    '      var selected = Array.isArray(selection) ? selection.length : 0;',
    "      ofmp.notify('Fixture summary: ' + features.length + ' objects, ' + selected + ' selected.');",
    '    },',
    '  });',
    '})();',
  ].join('\n');
  const archive = Buffer.from(zipSync({
    'plugin.json': strToU8(JSON.stringify({
      id: pluginId,
      name: 'Fixture Stats',
      version: '1.0.0',
      apiVersion: 1,
      main: 'index.js',
      styles: ['style.css'],
      description: 'Fixture plugin for the host integration test.',
      author: 'OFMP',
    })),
    'index.js': strToU8(code),
    'style.css': strToU8('#fixture-toast { color: #4cc38a; }'),
  }, { level: 6, mtime: new Date(Date.UTC(2026, 0, 1)) }));
  const storeDir = path.join(tempDir, 'store');
  const archiveName = pluginId + '-1.0.0.zip';
  const catalogPath = path.join(storeDir, 'catalog.json');
  await fs.mkdir(path.join(storeDir, 'plugins'), { recursive: true });
  await fs.writeFile(path.join(storeDir, 'plugins', archiveName), archive);
  await fs.writeFile(catalogPath, JSON.stringify({
    schemaVersion: 1,
    name: 'Fixture Store',
    plugins: [{
      id: pluginId,
      name: 'Fixture Stats',
      version: '1.0.0',
      description: 'Fixture plugin for the host integration test.',
      author: 'OFMP',
      download: 'plugins/' + archiveName,
      sha256: createHash('sha256').update(archive).digest('hex'),
    }],
  }));
  const root = path.join(tempDir, 'root');
  await fs.mkdir(path.join(root, 'Local-plugin'), { recursive: true });
  const { createPluginHost } = require('../../electron/plugin-host.cjs');
  const host = createPluginHost({
    root,
    dataDir: path.join(tempDir, 'data'),
    builtinCatalogPath: catalogPath,
    openFolderImpl: async () => '',
  });
  const bridge = {
    pluginList: () => host.list(),
    pluginGetBundle: (id) => host.getBundle(id),
    pluginSetEnabled: (id, enabled) => host.setEnabled(id, enabled),
    pluginInstall: (id) => host.install(id),
    pluginStore: () => host.store(),
    pluginSetStoreSource: (url) => host.setStoreSource(url),
    pluginOpenFolder: () => host.openFolder(),
    pluginStorageGet: (id, key) => host.storageGet(id, key),
    pluginStorageSet: (id, key, value) => host.storageSet(id, key, value),
    pluginStorageRemove: (id, key) => host.storageRemove(id, key),
    pluginAiConfigGet: () => host.aiConfigGet(),
    pluginAiConfigSet: (value) => host.aiConfigSet(value),
    pluginAgreementGet: () => host.agreementGet(),
    pluginAgreementAccept: () => host.agreementAccept(),
    pluginExecute: (value) => vm.runInThisContext(value, { filename: 'ofmp-plugin-integration.js' }),
  };
  const api = makeApi();
  const runtime = installPluginRuntime({ api, bridge });

  let snap = await runtime.init();
  assert.equal(snap.initError, null);
  assert.equal(snap.directoryError, null);
  assert.equal(snap.bridgeAvailable, true);
  assert.equal(snap.plugins.length, 0);

  const store = await runtime.store();
  assert.equal(store.builtin, true);
  assert.equal(store.error, null);
  assert.equal(store.catalog.plugins.length, 1);
  const entry = store.catalog.plugins.find((plugin) => plugin.id === pluginId);
  assert.ok(entry);
  assert.equal(entry.installable, true);

  const installed = await runtime.install(pluginId);
  assert.equal(installed.updated, false);
  assert.equal(installed.plugin.id, pluginId);
  assert.equal(installed.plugin.version, '1.0.0');
  snap = runtime.snapshot();
  assert.equal(snap.plugins.length, 1);
  const fixture = snap.plugins.find((plugin) => plugin.id === pluginId);
  assert.equal(fixture.active, true);
  assert.equal(fixture.loadError, null);
  assert.deepEqual(fixture.commands.map((command) => command.id), ['summary']);
  const menus = runtime.menuItems();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].label, 'Fixture Stats');
  assert.equal(menus[0].children[0].label, 'Fixture summary');
  const fixtureStyle = document.styles.find((element) => element.dataset.ofmpPlugin === pluginId);
  assert.ok(fixtureStyle);
  assert.equal(fixtureStyle.textContent.includes('#fixture-toast'), true);

  assert.equal(await runtime.runPluginCommand(pluginId, 'summary'), true);
  assert.deepEqual(api.state.events.at(-1), ['notify', 'Fixture summary: 4 objects, 3 selected.']);

  const disabled = await runtime.setEnabled(pluginId, false);
  assert.equal(disabled.plugins.find((plugin) => plugin.id === pluginId).active, false);
  assert.equal(document.styles.some((element) => element.dataset.ofmpPlugin === pluginId), false);
  assert.equal((await host.list()).plugins.find((plugin) => plugin.id === pluginId).enabled, false);
});
