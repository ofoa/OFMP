import { Doc } from '../../../assets/vendor/yjs/yjs.mjs';
import {
  COLLAB_LOCAL_ORIGIN,
  COLLAB_REMOTE_ORIGIN,
  applyDocumentUpdate,
  buildProjectFromCore,
  cloneJson,
  createDocumentFromProject,
  createEmptyDocument,
  encodeDocumentState,
  extractProjectCore,
  isSupportedProject,
  materializeCore,
  resetBaseline,
  syncProjectToDoc,
} from './project-sync.js';

const PUMP_DELAY_MS = 120;
const BUSY_RETRY_MS = 250;
const MAX_BUFFERED_UPDATES = 8192;

function asUpdate(value) {
  if (!(value instanceof Uint8Array)) throw new TypeError('协作同步数据必须是 Uint8Array。');
  return value.slice();
}

function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

// createCollabBridge keeps the editor integration callbacks in app.js separate
// from the pure Yjs synchronization code.  The plugin layer only sees
// sessions that exchange opaque Yjs state/update byte arrays.
export function createCollabBridge({
  getProject,
  applyIncrementalProject,
  replaceProject,
  canSync = () => true,
} = {}) {
  if (typeof getProject !== 'function') throw new TypeError('createCollabBridge requires getProject');
  if (typeof applyIncrementalProject !== 'function') throw new TypeError('createCollabBridge requires applyIncrementalProject');
  if (typeof replaceProject !== 'function') throw new TypeError('createCollabBridge requires replaceProject');
  if (typeof canSync !== 'function') throw new TypeError('createCollabBridge requires canSync');

  let active = null;

  function createSession({ role } = {}) {
    if (role !== 'host' && role !== 'guest') {
      throw new TypeError('协作会话角色必须是 "host" 或 "guest"。');
    }
    if (active) active.close('replaced');
    const initialProject = getProject();
    if (!initialProject) throw new Error('没有可同步的项目。');
    if (!isSupportedProject(initialProject)) {
      throw new Error('协作联机目前仅支持本地坐标项目，不能用于星球项目。');
    }

    let doc;
    let baseline;
    let ready = role === 'host';
    let initialized = role === 'host';
    if (role === 'host') {
      const created = createDocumentFromProject(initialProject);
      doc = created.doc;
      baseline = created.baseline;
    } else {
      const created = createEmptyDocument();
      doc = created.doc;
      baseline = {};
    }

    let closed = false;
    let pumping = false;
    let pumpPending = false;
    let pumpTimer = null;
    let remoteDirty = false;
    let importingState = false;
    const buffered = [];
    const updateHandlers = new Set();
    const closeHandlers = new Set();
    const pumpWaiters = [];
    const pumpWaitersResolve = () => {
      for (const resolve of pumpWaiters.splice(0)) resolve();
    };

    const onDocUpdate = (update, origin) => {
      if (closed || !ready || origin !== COLLAB_LOCAL_ORIGIN) return;
      const bytes = update instanceof Uint8Array ? update.slice() : new Uint8Array(update);
      for (const handler of [...updateHandlers]) {
        try {
          handler(bytes.slice());
        } catch (error) {
          // A subscriber error must not break synchronization for other
          // subscribers or the document itself.
          if (typeof console !== 'undefined') console.error('OFMP collab update subscriber failed', error);
        }
      }
    };
    doc.on('update', onDocUpdate);

    function notifyClose(reason, error) {
      for (const handler of [...closeHandlers]) {
        try {
          handler(reason, error || null);
        } catch (subscriberError) {
          if (typeof console !== 'undefined') console.error('OFMP collab close subscriber failed', subscriberError);
        }
      }
    }

    function schedulePump(delay = PUMP_DELAY_MS) {
      if (closed || !ready) return;
      if (pumping || pumpTimer !== null) return;
      pumpTimer = globalThis.setTimeout(() => {
        pumpTimer = null;
        void runPump();
      }, Math.max(0, delay));
      if (pumpTimer && typeof pumpTimer.unref === 'function') pumpTimer.unref();
    }

    function requestPump(delay = PUMP_DELAY_MS) {
      if (closed || !ready) return;
      if (pumping) {
        pumpPending = true;
        return;
      }
      schedulePump(delay);
    }

    async function runPump() {
      if (closed || !ready) return false;
      if (pumping) {
        pumpPending = true;
        return false;
      }
      if (!canSync()) {
        schedulePump(BUSY_RETRY_MS);
        return false;
      }
      pumping = true;
      let appliedRemote = false;
      try {
        const project = getProject();
        if (!project) throw new Error('当前没有可同步的项目。');
        // Local edits are written first.  Only changed leaf fields are sent,
        // so an unrelated remote update is not overwritten by this side.
        syncProjectToDoc(doc, baseline, project);
        if (remoteDirty && !closed) {
          remoteDirty = false;
          const core = materializeCore(doc);
          const nextProject = buildProjectFromCore(core, getProject(), { replace: false });
          const applied = await applyIncrementalProject(nextProject);
          if (closed) return appliedRemote;
          if (applied === false) throw new Error('无法应用协作者的地图更新，地图未修改。');
          resetBaseline(baseline, core);
          appliedRemote = true;
          // The editor can normalize a project while applying it.  Schedule
          // one more local pass so both peers converge on the normalized data.
          schedulePump(80);
        }
      } catch (error) {
        if (!closed) close('error', error);
      } finally {
        pumping = false;
        pumpWaitersResolve();
        if (pumpPending && !closed) {
          pumpPending = false;
          schedulePump(0);
        }
      }
      return appliedRemote;
    }

    async function flush() {
      if (closed || !ready) return false;
      for (let attempt = 0; attempt < 8 && !closed && ready; attempt++) {
        if (pumping) {
          await new Promise((resolve) => pumpWaiters.push(resolve));
          continue;
        }
        if (!canSync()) break;
        if (pumpTimer !== null) {
          globalThis.clearTimeout(pumpTimer);
          pumpTimer = null;
        }
        const appliedRemote = await runPump();
        if (!appliedRemote) break;
      }
      return true;
    }

    function applyRemoteUpdate(update) {
      applyDocumentUpdate(doc, update, COLLAB_REMOTE_ORIGIN);
      remoteDirty = true;
      requestPump(0);
    }

    async function importState(state) {
      if (closed) throw new Error('协作会话已结束。');
      if (role !== 'guest') throw new Error('只有加入者需要导入房主项目快照。');
      if (ready) return;
      if (importingState) throw new Error('正在导入房主项目，请稍候。');
      if (!(state instanceof Uint8Array)) throw new TypeError('房主项目快照必须是 Uint8Array。');
      importingState = true;
      try {
        applyDocumentUpdate(doc, state, COLLAB_REMOTE_ORIGIN);
        const core = materializeCore(doc);
        const nextProject = buildProjectFromCore(core, getProject(), { replace: true });
        const replaced = await replaceProject(nextProject);
        if (closed) return;
        if (replaced === false) throw new Error('无法用对方的项目替换当前项目。');
        resetBaseline(baseline, core);
        ready = true;
        initialized = true;
        const queued = buffered.splice(0);
        for (const update of queued) applyRemoteUpdate(update);
        // A load can normalize/recover project data.  Let the normal pump send
        // any resulting canonical fields back to the host.
        schedulePump(0);
      } finally {
        importingState = false;
      }
    }

    function importUpdate(update) {
      if (closed) throw new Error('协作会话已结束。');
      const bytes = asUpdate(update);
      if (!ready) {
        if (buffered.length >= MAX_BUFFERED_UPDATES) throw new Error('等待房主快照时收到的更新过多。');
        buffered.push(bytes);
        return;
      }
      applyRemoteUpdate(bytes);
    }

    function exportState() {
      if (closed) throw new Error('协作会话已结束。');
      if (!ready) throw new Error('尚未收到房主的项目数据。');
      return encodeDocumentState(doc);
    }

    function onUpdate(handler) {
      if (typeof handler !== 'function') throw new TypeError('onUpdate 需要一个函数。');
      updateHandlers.add(handler);
      return () => updateHandlers.delete(handler);
    }

    function onClose(handler) {
      if (typeof handler !== 'function') throw new TypeError('onClose 需要一个函数。');
      closeHandlers.add(handler);
      return () => closeHandlers.delete(handler);
    }

    function close(reason = 'closed', error = null) {
      if (closed) return;
      closed = true;
      if (pumpTimer !== null) {
        globalThis.clearTimeout(pumpTimer);
        pumpTimer = null;
      }
      buffered.length = 0;
      remoteDirty = false;
      try {
        doc.off('update', onDocUpdate);
        doc.destroy();
      } catch {
        // A destroyed document is already clean enough for shutdown.
      }
      if (active === session) active = null;
      pumpWaitersResolve();
      notifyClose(reason, error);
    }

    const session = {
      role,
      get ready() {
        return ready && !closed;
      },
      get initialized() {
        return initialized;
      },
      exportState,
      importState,
      importUpdate,
      flush,
      notifyProjectChanged: requestPump,
      onUpdate,
      onClose,
      close,
    };

    active = session;
    return session;
  }

  function closeSession(reason = 'closed', error = null) {
    if (active) active.close(reason, error);
  }

  return {
    createSession,
    notifyProjectChanged: () => requestPumpBridge(),
    closeSession,
    getActiveSession: () => active,
  };

  function requestPumpBridge() {
    if (active) active.notifyProjectChanged(PUMP_DELAY_MS);
  }
}
