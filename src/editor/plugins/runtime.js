// Renderer-side plugin runtime for OFMP.
//
// Plugins are classic scripts (no import/export) executed in the renderer's
// main world with the same trust as the editor. The runtime provides the
// documented "ofmp" API, tracks per-plugin commands and styles, and keeps the
// local plugin list in sync with the host process through window.desktop.

export const PLUGIN_API_VERSION = 1;
export const MAX_PLUGIN_COMMANDS = 32;
export const MAX_PLUGIN_CONTEXT_MENUS = 16;
export const MAX_PLUGIN_CLEANUPS = 64;
export const PLUGIN_COMMAND_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const PLUGIN_STORAGE_KEY_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

const BRIDGE_ERROR = 'The plugin bridge is unavailable. Plugins can run only in the OFMP desktop app.';

export function friendlyError(error) {
  let message;
  if (error && typeof error.message === 'string') message = error.message;
  else message = String(error);
  return message
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^(?:Error|TypeError|RangeError|SyntaxError):\s*/, '')
    .trim() || 'Unknown error';
}

function signatureOf(record) {
  return record.dirName + '|' + record.version;
}

function copyContextMenuContext(context) {
  const source = context && typeof context === 'object' ? context : {};
  const finite = (value) => (Number.isFinite(value) ? value : null);
  const stringOrNull = (value) => (typeof value === 'string' ? value : null);
  const world = source.world && typeof source.world === 'object' &&
    Number.isFinite(source.world.x) && Number.isFinite(source.world.y)
    ? Object.freeze({ x: source.world.x, y: source.world.y })
    : null;
  const selection = Object.freeze(Array.isArray(source.selection)
    ? source.selection.filter(id => typeof id === 'string').slice(0, 1000)
    : []);
  return Object.freeze({
    clientX: finite(source.clientX),
    clientY: finite(source.clientY),
    world,
    selection,
    target: stringOrNull(source.target),
    reference: stringOrNull(source.reference),
    nodeSelection: stringOrNull(source.nodeSelection),
  });
}

function invokeBridge(desktop, method, ...args) {
  const fn = desktop && desktop[method];
  if (typeof fn !== 'function') throw new Error(BRIDGE_ERROR);
  return fn.apply(desktop, args);
}

/**
 * Wrap plugin source so it receives the context created by the runtime.
 * The wrapper records activation success/failure through the global runtime
 * hooks and never leaks plugin top-level declarations into the page.
 */
export function wrapPluginCode(pluginId, code) {
  if (typeof pluginId !== 'string' || typeof code !== 'string') {
    throw new TypeError('wrapPluginCode expects a plugin id and source string');
  }
  return [
    '(function () {',
    '  var runtime = globalThis.__ofmpPlugins;',
    '  if (!runtime) return;',
    '  var id = ' + JSON.stringify(pluginId) + ';',
    '  try {',
    '    var context = runtime.context(id);',
    '    var plugin = runtime.plugin(id);',
    '    (function (ofmp, plugin) {',
    code,
    '    }).call(globalThis, context, plugin);',
    '    runtime.activated(id);',
    '  } catch (error) {',
    '    runtime.failed(id, error);',
    '  }',
    '})();',
  ].join('\n');
}

export function installPluginRuntime(options = {}) {
  const api = options.api || {};
  const desktop = options.bridge !== undefined ? options.bridge : globalThis.desktop;

  const entries = new Map();
  const listeners = new Set();
  let lastList = null;
  let initError = null;
  let currentActivation = null;
  let syncChain = Promise.resolve();

  const hooks = {
    context(id) {
      const activation = currentActivation;
      if (!activation || activation.id !== id || activation.contextIssued) {
        throw new Error('Plugin context is only available while the plugin is activating');
      }
      activation.contextIssued = true;
      return activation.context;
    },
    plugin(id) {
      const activation = currentActivation;
      if (!activation || activation.id !== id) {
        throw new Error('Plugin metadata is only available while the plugin is activating');
      }
      return activation.meta;
    },
    activated(id) {
      const activation = currentActivation;
      if (activation && activation.id === id) activation.activated = true;
    },
    failed(id, error) {
      const activation = currentActivation;
      if (activation && activation.id === id) {
        activation.failed = true;
        activation.error = error;
      }
    },
  };
  globalThis.__ofmpPlugins = hooks;

  function emitChange() {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('OFMP plugin listener failed', error);
      }
    }
  }

  function snapshot() {
    const plugins = (lastList?.plugins || []).map(record => {
      const entry = entries.get(record.id);
      const active = Boolean(entry?.active && entry.record === record);
      return {
        ...record,
        active,
        loading: Boolean(entry?.loading),
        loadError: entry?.loadError || null,
        commands: active
          ? [...entry.commands.values()].map(command => ({
              id: command.id,
              title: command.title,
              description: command.description,
            }))
          : [],
      };
    });
    return {
      root: lastList?.root ?? null,
      localPluginDir: lastList?.localPluginDir ?? null,
      directoryError: lastList?.directoryError ?? null,
      initError,
      bridgeAvailable: Boolean(desktop && typeof desktop.pluginList === 'function'),
      plugins,
    };
  }

  function info() {
    const state = snapshot();
    return {
      root: state.root,
      localPluginDir: state.localPluginDir,
      directoryError: state.directoryError,
      initError: state.initError,
      bridgeAvailable: state.bridgeAvailable,
    };
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('subscribe expects a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function enqueue(task) {
    const run = syncChain.then(task, task);
    syncChain = run.catch(() => {});
    return run;
  }

  function removeStyle(element) {
    try {
      element?.remove();
    } catch {
      // The document may already be tearing down.
    }
  }

  function cleanupActivation(activation) {
    if (!activation || activation.cleanedUp) return;
    activation.cleanedUp = true;
    const callbacks = [...activation.cleanups].reverse();
    activation.cleanups.clear();
    for (const callback of callbacks) {
      try {
        callback();
      } catch (error) {
        console.error('OFMP plugin "' + activation.id + '" cleanup failed:', error);
      }
    }
    const requests = [...activation.httpRequests];
    activation.httpRequests.clear();
    for (const requestId of requests) {
      try {
        const result = invokeBridge(desktop, 'pluginHttpAbort', activation.id, requestId);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {
        // Aborting is best-effort; host requests also have their own timeout.
      }
    }
    activation.contextMenus.clear();
  }

  function deactivate(entry) {
    const activation = entry.activeActivation;
    entry.token += 1;
    entry.active = false;
    entry.loading = false;
    entry.activeActivation = null;
    entry.signature = null;
    entry.commands = new Map();
    removeStyle(entry.styleEl);
    entry.styleEl = null;
    entry.loadError = null;
    cleanupActivation(activation);
  }

  function createActivation(entry, record, token) {
    const meta = Object.freeze({
      id: record.id,
      name: record.name,
      version: record.version,
      apiVersion: record.apiVersion,
      description: record.description || '',
      author: record.author || '',
    });
    const activation = {
      id: record.id,
      token,
      entry,
      meta,
      activated: false,
      failed: false,
      error: null,
      contextIssued: false,
      current: false,
      commands: new Map(),
      contextMenus: new Map(),
      cleanups: new Set(),
      httpRequests: new Set(),
      cleanedUp: false,
      styleEl: null,
      context: null,
    };

    const host = (name) => {
      if (typeof api[name] !== 'function') throw new Error('The host does not provide ' + name);
      return api[name];
    };

    const requireRegistration = () => {
      if (!(activation.current || (entry.active && entry.activeActivation === activation))) {
        throw new Error('Plugin is not active');
      }
    };

    function registerCommand(definition) {
      requireRegistration();
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        throw new TypeError('Command definition must be an object');
      }
      const { id, title, description, run } = definition;
      if (typeof id !== 'string' || !PLUGIN_COMMAND_ID_PATTERN.test(id)) {
        throw new TypeError('Command id must use 1-64 lowercase letters, digits, dots, underscores or hyphens');
      }
      if (typeof title !== 'string' || !title.trim() || title.length > 80) {
        throw new TypeError('Command title must be 1-80 characters');
      }
      if (description !== undefined && (typeof description !== 'string' || description.length > 200)) {
        throw new TypeError('Command description must be at most 200 characters');
      }
      if (typeof run !== 'function') throw new TypeError('Command run must be a function');
      if (activation.commands.has(id)) throw new Error('Command "' + id + '" is already registered');
      if (activation.commands.size >= MAX_PLUGIN_COMMANDS) {
        throw new Error('A plugin can register at most ' + MAX_PLUGIN_COMMANDS + ' commands');
      }
      const command = Object.freeze({
        id,
        title: title.trim(),
        description: typeof description === 'string' ? description.trim() : '',
        run,
        pluginId: activation.id,
      });
      activation.commands.set(id, command);
      if (entry.active && entry.activeActivation === activation) emitChange();
      return () => {
        if (activation.commands.get(id) !== command) return;
        activation.commands.delete(id);
        if (entry.active && entry.activeActivation === activation) emitChange();
      };
    }

    function registerContextMenu(definition) {
      requireRegistration();
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        throw new TypeError('Context menu definition must be an object');
      }
      const { id, title, description, when, run } = definition;
      if (typeof id !== 'string' || !PLUGIN_COMMAND_ID_PATTERN.test(id)) {
        throw new TypeError('Context menu id must use 1-64 lowercase letters, digits, dots, underscores or hyphens');
      }
      if (typeof title !== 'string' && typeof title !== 'function') {
        throw new TypeError('Context menu title must be a string or a function');
      }
      if (typeof title === 'string' && (!title.trim() || title.length > 80)) {
        throw new TypeError('Context menu title must be 1-80 characters');
      }
      if (description !== undefined && (typeof description !== 'string' || description.length > 200)) {
        throw new TypeError('Context menu description must be at most 200 characters');
      }
      if (when !== undefined && typeof when !== 'function') {
        throw new TypeError('Context menu when must be a function');
      }
      if (typeof run !== 'function') throw new TypeError('Context menu run must be a function');
      if (activation.contextMenus.has(id)) throw new Error('Context menu "' + id + '" is already registered');
      if (activation.contextMenus.size >= MAX_PLUGIN_CONTEXT_MENUS) {
        throw new Error('A plugin can register at most ' + MAX_PLUGIN_CONTEXT_MENUS + ' context menu items');
      }
      const item = Object.freeze({
        id,
        title,
        description: typeof description === 'string' ? description.trim() : '',
        when,
        run,
        pluginId: activation.id,
      });
      activation.contextMenus.set(id, item);
      return () => {
        if (activation.contextMenus.get(id) === item) activation.contextMenus.delete(id);
      };
    }

    function onCleanup(callback) {
      requireRegistration();
      if (typeof callback !== 'function') throw new TypeError('ofmp.onCleanup expects a function');
      if (activation.cleanups.size >= MAX_PLUGIN_CLEANUPS) {
        throw new Error('A plugin can register at most ' + MAX_PLUGIN_CLEANUPS + ' cleanup callbacks');
      }
      activation.cleanups.add(callback);
      return () => activation.cleanups.delete(callback);
    }

    let httpCounter = 0;

    function httpRequest(options) {
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        return Promise.reject(new TypeError('ofmp.http.request expects an options object'));
      }
      let requestId;
      let pending;
      try {
        requireRegistration();
        requestId = 'r' + Date.now().toString(36) + '-' + (++httpCounter).toString(36) + '-' +
          Math.random().toString(36).slice(2, 10);
        const fn = desktop && desktop.pluginHttpRequest;
        if (typeof fn !== 'function') throw new Error(BRIDGE_ERROR);
        pending = Promise.resolve(fn.call(desktop, activation.id, options, requestId));
      } catch (error) {
        return Promise.reject(error);
      }
      activation.httpRequests.add(requestId);
      const request = pending.then(
        value => {
          activation.httpRequests.delete(requestId);
          return value;
        },
        error => {
          activation.httpRequests.delete(requestId);
          throw error;
        },
      );
      request.abort = () => {
        if (!activation.httpRequests.has(requestId)) return;
        activation.httpRequests.delete(requestId);
        try {
          const fn = desktop && desktop.pluginHttpAbort;
          if (typeof fn !== 'function') return;
          const result = fn.call(desktop, activation.id, requestId);
          if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch {
          // The request may already have completed or the bridge may be gone.
        }
      };
      return request;
    }

    function edit(fn, label, editOptions) {
      if (typeof fn !== 'function') throw new TypeError('ofmp.edit expects a function');
      if (label !== undefined && typeof label !== 'string') throw new TypeError('ofmp.edit label must be a string');
      const undoLabel = meta.name + (label ? ': ' + label : '');
      const changed = host('edit')(() => {
        const value = fn();
        if (value && typeof value.then === 'function') {
          throw new Error('ofmp.edit callbacks must be synchronous');
        }
        return value;
      }, undoLabel, editOptions);
      return changed;
    }

    const storage = Object.freeze({
      async get(key) {
        if (typeof key !== 'string' || !PLUGIN_STORAGE_KEY_PATTERN.test(key)) {
          throw new TypeError('Storage key must use 1-64 letters, digits, dots, underscores or hyphens');
        }
        return invokeBridge(desktop, 'pluginStorageGet', activation.id, key);
      },
      async set(key, value) {
        if (typeof key !== 'string' || !PLUGIN_STORAGE_KEY_PATTERN.test(key)) {
          throw new TypeError('Storage key must use 1-64 letters, digits, dots, underscores or hyphens');
        }
        return invokeBridge(desktop, 'pluginStorageSet', activation.id, key, value);
      },
      async remove(key) {
        if (typeof key !== 'string' || !PLUGIN_STORAGE_KEY_PATTERN.test(key)) {
          throw new TypeError('Storage key must use 1-64 letters, digits, dots, underscores or hyphens');
        }
        return invokeBridge(desktop, 'pluginStorageRemove', activation.id, key);
      },
    });

    const aiConfig = Object.freeze({
      async get() {
        return invokeBridge(desktop, 'pluginAiConfigGet');
      },
      async set(value) {
        return invokeBridge(desktop, 'pluginAiConfigSet', value);
      },
    });

    activation.context = Object.freeze({
      apiVersion: PLUGIN_API_VERSION,
      plugin: meta,
      registerCommand,
      registerContextMenu,
      onCleanup,
      http: Object.freeze({ request: httpRequest }),
      aiConfig,
      drawing: Object.freeze({
        context() {
          return host('getDrawingContext')();
        },
        add(features) {
          if (!Array.isArray(features)) throw new TypeError('ofmp.drawing.add expects an array of drawing objects');
          return host('addFeatures')(features.slice());
        },
        addMany(features) {
          if (!Array.isArray(features)) throw new TypeError('ofmp.drawing.addMany expects an array of drawing objects');
          return host('addManyFeatures')(features.slice());
        },
      }),
      project: Object.freeze({
        get() {
          return host('getProject')();
        },
      }),
      selection: Object.freeze({
        get() {
          const value = host('getSelection')();
          return Array.isArray(value) ? value.slice() : value;
        },
        set(ids) {
          if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
            throw new TypeError('ofmp.selection.set expects an array of feature ids');
          }
          return host('setSelection')(ids.slice());
        },
      }),
      edit,
      runCommand(action) {
        if (typeof action !== 'string' || !action) throw new TypeError('ofmp.runCommand expects an action string');
        return host('runCommand')(action);
      },
      commandEnabled(action) {
        if (typeof action !== 'string' || !action) throw new TypeError('ofmp.commandEnabled expects an action string');
        return host('commandEnabled')(action);
      },
      render() {
        return host('render')();
      },
      refresh() {
        return host('refresh')();
      },
      notify(message) {
        return host('notify')(String(message));
      },
      locale() {
        return typeof api.locale === 'function' ? api.locale() : 'zh';
      },
      clipboard: Object.freeze({
        async writeText(text) {
          if (typeof text !== 'string') throw new TypeError('ofmp.clipboard.writeText expects a string');
          return host('clipboardWrite')(text);
        },
        async readText() {
          return host('clipboardRead')();
        },
      }),
      storage,
      collab: Object.freeze({
        createSession(options) {
          if (!options || typeof options !== 'object' || Array.isArray(options)) {
            throw new TypeError('ofmp.collab.createSession expects an options object');
          }
          if (options.role !== 'host' && options.role !== 'guest') {
            throw new TypeError('ofmp.collab.createSession role must be "host" or "guest"');
          }
          const session = host('collabCreateSession')({ role: options.role });
          if (!session || typeof session.exportState !== 'function' || typeof session.importState !== 'function' ||
              typeof session.importUpdate !== 'function' || typeof session.onUpdate !== 'function' ||
              typeof session.onClose !== 'function' || typeof session.close !== 'function') {
            throw new Error('The host returned an invalid collaboration session');
          }
          return session;
        },
      }),
    });
    return activation;
  }

  function addStyle(pluginId, styles) {
    if (styles === undefined) return null;
    if (!Array.isArray(styles) || styles.some(css => typeof css !== 'string')) {
      throw new Error('Plugin styles are invalid');
    }
    const css = styles.filter(Boolean).join('\n');
    if (!css) return null;
    const doc = globalThis.document;
    if (!doc || !doc.head) throw new Error('The document is unavailable for plugin styles');
    const element = doc.createElement('style');
    element.dataset.ofmpPlugin = pluginId;
    element.textContent = css;
    doc.head.appendChild(element);
    return element;
  }

  async function activate(entry, record) {
    const token = ++entry.token;
    const activation = createActivation(entry, record, token);
    if (entry.activeActivation) {
      cleanupActivation(entry.activeActivation);
      removeStyle(entry.activeActivation.styleEl);
    }
    entry.loading = true;
    entry.active = false;
    entry.activeActivation = null;
    entry.signature = signatureOf(record);
    entry.commands = new Map();
    entry.loadError = null;
    removeStyle(entry.styleEl);
    entry.styleEl = null;
    emitChange();
    try {
      const bundle = await invokeBridge(desktop, 'pluginGetBundle', record.id);
      if (entry.token !== token) return;
      if (!bundle || typeof bundle.code !== 'string') throw new Error('Plugin bundle is invalid');
      if (bundle.manifest && bundle.manifest.id !== record.id) {
        throw new Error('Plugin bundle id does not match "' + record.id + '"');
      }
      const styleElement = addStyle(record.id, bundle.styles);
      activation.styleEl = styleElement;
      if (entry.token !== token) {
        removeStyle(styleElement);
        cleanupActivation(activation);
        return;
      }
      entry.styleEl = styleElement;
      currentActivation = activation;
      activation.current = true;
      try {
        await invokeBridge(desktop, 'pluginExecute', wrapPluginCode(record.id, bundle.code));
      } finally {
        activation.current = false;
        if (currentActivation === activation) currentActivation = null;
      }
      if (entry.token !== token) {
        removeStyle(activation.styleEl);
        cleanupActivation(activation);
        return;
      }
      if (activation.failed) throw activation.error || new Error('Plugin activation failed');
      if (!activation.activated) throw new Error('Plugin did not finish activation');
      entry.commands = activation.commands;
      entry.activeActivation = activation;
      entry.active = true;
      entry.loading = false;
      entry.loadError = null;
    } catch (error) {
      cleanupActivation(activation);
      if (entry.token === token) {
        removeStyle(entry.styleEl);
        entry.styleEl = null;
        entry.commands = new Map();
        entry.activeActivation = null;
        entry.active = false;
        entry.loading = false;
        entry.loadError = friendlyError(error);
      } else {
        removeStyle(activation.styleEl);
      }
      console.error('OFMP plugin "' + record.id + '" failed to load:', error);
    } finally {
      if (entry.token === token) entry.loading = false;
      emitChange();
    }
  }

  async function syncFromList(list, reloadIds = new Set()) {
    if (!list || !Array.isArray(list.plugins)) throw new Error('The host returned an invalid plugin list');
    lastList = list;
    initError = null;
    const present = new Set();
    for (const record of list.plugins) {
      if (!record || typeof record.id !== 'string') continue;
      present.add(record.id);
      let entry = entries.get(record.id);
      if (!record.valid) {
        if (entry) {
          deactivate(entry);
          entries.delete(record.id);
        }
        continue;
      }
      if (!entry) {
        entry = {
          id: record.id,
          record,
          active: false,
          loading: false,
          loadError: null,
          token: 0,
          signature: null,
          activeActivation: null,
          commands: new Map(),
          styleEl: null,
        };
        entries.set(record.id, entry);
      }
      entry.record = record;
      if (!record.enabled) {
        deactivate(entry);
        continue;
      }
      if (entry.loading) continue;
      if (entry.active && entry.signature === signatureOf(record) && !reloadIds.has(record.id)) continue;
      if (entry.active) deactivate(entry);
      await activate(entry, record);
    }
    for (const [id, entry] of [...entries]) {
      if (!present.has(id)) {
        deactivate(entry);
        entries.delete(id);
      }
    }
    emitChange();
  }

  function scan() {
    return enqueue(async () => {
      try {
        const list = await invokeBridge(desktop, 'pluginList');
        await syncFromList(list);
        return snapshot();
      } catch (error) {
        initError = friendlyError(error);
        emitChange();
        throw error;
      }
    });
  }

  async function init() {
    if (!desktop || typeof desktop.pluginList !== 'function') {
      initError = BRIDGE_ERROR;
      emitChange();
      return snapshot();
    }
    try {
      return await scan();
    } catch {
      return snapshot();
    }
  }

  function setEnabled(id, enabled) {
    return enqueue(async () => {
      const list = await invokeBridge(desktop, 'pluginSetEnabled', id, enabled === true);
      await syncFromList(list);
      return snapshot();
    });
  }

  function install(id) {
    return enqueue(async () => {
      const result = await invokeBridge(desktop, 'pluginInstall', id);
      if (!result || !result.list) throw new Error('Plugin installation returned no plugin list');
      const installedId = result.plugin && typeof result.plugin.id === 'string' ? result.plugin.id : id;
      await syncFromList(result.list, new Set([installedId]));
      return { updated: Boolean(result.updated), plugin: result.plugin };
    });
  }

  function store() {
    return invokeBridge(desktop, 'pluginStore');
  }

  function setStoreSource(url) {
    return invokeBridge(desktop, 'pluginSetStoreSource', url);
  }

  function agreementGet() {
    return invokeBridge(desktop, 'pluginAgreementGet');
  }

  function agreementAccept() {
    return invokeBridge(desktop, 'pluginAgreementAccept');
  }

  function openFolder() {
    return invokeBridge(desktop, 'pluginOpenFolder');
  }

  function menuItems() {
    const items = [];
    for (const record of lastList?.plugins || []) {
      if (!record.valid) continue;
      const entry = entries.get(record.id);
      if (!entry || !entry.active || entry.commands.size === 0) continue;
      items.push({
        label: record.name,
        noTranslate: true,
        children: [...entry.commands.values()].map(command => ({
          label: command.title,
          noTranslate: true,
          action: () => {
            void runPluginCommand(record.id, command.id);
          },
        })),
      });
    }
    return items;
  }

  function contextMenuItems(context) {
    const items = [];
    for (const record of lastList?.plugins || []) {
      if (!record.valid) continue;
      const entry = entries.get(record.id);
      const activation = entry && entry.active ? entry.activeActivation : null;
      if (!activation) continue;
      for (const menuItem of activation.contextMenus.values()) {
        let visible = true;
        try {
          if (typeof menuItem.when === 'function') visible = menuItem.when(copyContextMenuContext(context)) !== false;
        } catch (error) {
          console.error('OFMP plugin "' + record.id + '" context menu visibility failed:', error);
          continue;
        }
        if (!visible) continue;
        let title;
        try {
          title = typeof menuItem.title === 'function'
            ? menuItem.title(copyContextMenuContext(context))
            : menuItem.title;
        } catch (error) {
          console.error('OFMP plugin "' + record.id + '" context menu title failed:', error);
          continue;
        }
        if (typeof title !== 'string' || !title.trim()) continue;
        const label = title.trim().slice(0, 80);
        const menuContext = copyContextMenuContext(context);
        items.push({
          label,
          noTranslate: true,
          action: () => runContextMenuItem(activation, menuItem, menuContext),
        });
      }
    }
    return items;
  }

  async function runContextMenuItem(activation, menuItem, context) {
    const entry = activation.entry;
    if (!entry || !entry.active || entry.activeActivation !== activation) return false;
    try {
      await menuItem.run(context);
      return true;
    } catch (error) {
      console.error('OFMP plugin context menu "' + menuItem.id + '" failed:', error);
      try {
        if (typeof api.notify === 'function') {
          api.notify('Plugin "' + (entry.record?.name || activation.id) + '" context menu failed: ' + friendlyError(error));
        }
      } catch (notifyError) {
        console.error(notifyError);
      }
      return false;
    }
  }

  async function runPluginCommand(pluginId, commandId) {
    const entry = entries.get(pluginId);
    const command = entry && entry.active ? entry.commands.get(commandId) : null;
    if (!command) return false;
    try {
      const run = command.run;
      await run();
      return true;
    } catch (error) {
      console.error('OFMP plugin command "' + commandId + '" failed:', error);
      try {
        if (typeof api.notify === 'function') {
          api.notify('Plugin "' + (entry.record?.name || pluginId) + '" command failed: ' + friendlyError(error));
        }
      } catch (notifyError) {
        console.error(notifyError);
      }
      return false;
    }
  }

  return {
    init,
    scan,
    setEnabled,
    install,
    store,
    setStoreSource,
    agreementGet,
    agreementAccept,
    openFolder,
    snapshot,
    info,
    subscribe,
    menuItems,
    contextMenuItems,
    runPluginCommand,
  };
}
