import { androidIcon } from './android-chrome.js';
import { category } from '../model/model.js';
import { serializeProject } from '../model/layered-schema.js';
import { t } from './i18n.js';
import {historyProjectId} from '../state/history-codec.js';
import {sameProjectState} from '../state/project-equality.js';
import { booleanPreview, xorParts, applyAreaResult, applyAreaParts, holePreview } from '../geometry/area-operations.js';
import { simplifyPreview, applySimplification } from '../geometry/simplify.js';
import { smoothPreview, applySmoothing } from '../geometry/smooth-line.js';
import { allNodes, ringPoints, clearUnusedNodes } from '../geometry/rings.js';
import {
  administrativeBoundaryIds,
  administrativePlaceId,
  isAdministrativeRelation,
} from '../model/administrative-semantics.js';
import { relationTypeOf } from '../model/relation-catalog.js';
import { memberId } from '../model/relation-model.js';
import { materializeSVG } from '../import/svg-source.js';
import { showForm } from './editor-ui.js';
import { esc } from '../render/render.js';
import { describeChange } from '../state/history-labels.js';
import { reflowSmartRoadMembers } from '../../smart-roads/model/member-reflow.js';
import { MAX_SIMPLIFY_TOLERANCE, SIMPLIFY_TOLERANCE_LABEL, autoSimplifyTolerance, rememberSimplifyTolerance, settings, simplifyTolerance } from '../state/settings.js';
import { autoSimplifyControls } from './simplify-controls.js';
import {historyWriteMessage}from '../state/storage-errors.js';
import { shortcutLabel } from './operation-hints.js';
import { matchesKey } from '../input/bindings.js';
import { emptySmartRoadIds, inspectMap, repairMapIssue } from '../validation/map-check.js';
import { createNameLibraryPanel } from './name-library-panel.js';
const $ = (id) => document.getElementById(id),
  name = (f) => f.name || category(f.category).name;
const operations = { union: '合并面', difference: '相减 / 裁切', intersection: '取相交区域', xor: '排除重叠区域' };

/** Area results with holes become multipolygon relations; select those, not the member ways. */
function owningMultipolygonIds(project, featureIds) {
  const ids = new Set(featureIds);
  return [...new Set((project?.relations || [])
    .filter((relation) => relationTypeOf(relation) === 'multipolygon' &&
      (relation.members || []).some((member) => member.type === 'way' && ids.has(memberId(member))))
    .map((relation) => relation.id))];
}

function attachDeviationSlider(dialog, inputId, update, delay = 0) {
  const number = dialog.querySelector(`#${inputId}`);
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'opacity-slider';
  slider.min = '0';
  slider.max = '1000';
  slider.step = '1';
  slider.setAttribute('aria-label', '拖动调整最大允许偏差');
  const label = document.createElement('label');
  label.className = 'deviation-slider';
  label.append(slider);
  number.closest('label').after(label);
  const readout = document.documentElement.classList.contains('android-editor') ? document.createElement('output') : null;
  if (readout) {
    readout.className = 'android-slider-value';
    label.append(readout);
    number.closest('label').classList.add('android-slider-input');
  }
  const toPosition = (value) => Math.max(0, Math.min(1000,
    Math.log10(Math.max(0.1, Math.min(1e6, Number(value) || 0.1)) / 0.1) * 1000 / 7));
  const toValue = (position) => Math.round(10 ** (-1 + Number(position) * 7 / 1000) * 10) / 10;
  slider.value = String(toPosition(number.value));
  const paint = () => {
    slider.style.setProperty('--opacity-value', Number(slider.value) / 10 + '%');
    if (readout) readout.value = number.value;
  };
  paint();
  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; update(); }, delay);
  };
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    update();
  };
  slider.addEventListener('input', () => {
    number.value = String(toValue(slider.value));
    paint();
    schedule();
  });
  slider.addEventListener('change', flush);
  number.addEventListener('input', () => { slider.value = String(toPosition(number.value)); paint(); schedule(); });
  number.addEventListener('change', flush);
  dialog.addEventListener('close', () => clearTimeout(timer));
}

function toolStatus(panel, id) {
  const status = document.createElement('p');
  status.id = id;
  status.className = 'geometry-tool-status';
  status.setAttribute('role', 'status');
  panel.querySelector('.geometry-tool-feedback').prepend(status);
  return status;
}

export function installAdvanced(api) {
  let toolForm = null, toolForce = false, toolProject = null;
  function showTool(config) {
    toolForm?.close();
    const root = showForm({ ...config, inspector: true });
    toolForm = root;
    toolProject = api.getProject();
    toolForce = true;
    root.tabIndex = -1;
    root.addEventListener('close', () => {
      if (toolForm !== root) return;
      toolForm = null;
      queueMicrotask(() => api.refreshInspector());
    });
    api.refreshInspector();
    root.focus({ preventScroll: true });
    return root;
  }
  let panelMode = null,
    issues = [],
    checkRevision = -1,
    worker = null,
    checking = false,
    showCount = 200;
  let checkedProject = null, issueState = new Map(), focusedIssue = null;
  function issueContext(project, issue) {
    const ids = new Set(issue.features);
    const relatedIds = (relation) => [
      administrativePlaceId(relation),
      ...administrativeBoundaryIds(relation),
    ].filter(Boolean);
    const relations = issue.code.startsWith('admin-')
      ? project.relations.filter((r) => isAdministrativeRelation(r) &&
          relatedIds(r).some((id) => ids.has(id))) : [];
    for (const r of relations) for (const id of relatedIds(r)) ids.add(id);
    const features = [...ids].map((id) => api.getFeature?.(id) ??
      project.features.find((feature) => feature.id === id)).filter(Boolean);
    const nodes = Object.fromEntries(features.flatMap(allNodes).map((id) => [id, project.nodes[id]]));
    return { features, nodes, relations, extensions: project.extensions };
  }
  const signature = ({ features, nodes, relations }) => JSON.stringify([features.map((f) =>
    [f.id, f.category, f.geometry, f.openPath, f.nodes, f.holes, f.level, f.structure, f.spans]), nodes, relations]);
  function validateShownIssues() {
    if (checkRevision === api.getRevision() || checkRevision < 0) return;
    const project = api.getProject();
    if (project.id !== checkedProject) {
      issues = []; issueState.clear(); checkRevision = -1; focusedIssue = null;
      return;
    }
    let emptyRoads;
    issues = issues.filter((issue) => {
      if (issue.code === 'empty-smart-road') {
        emptyRoads ??= emptySmartRoadIds(project);
        if (emptyRoads.has(issue.features[0])) return true;
        issueState.delete(issue.id);
        if (focusedIssue === issue.id) { focusedIssue = null; api.clearIssueFocus?.(); }
        return false;
      }
      if (!issue.features.length) {
        if (issue.code !== 'orphan-node') return true;
        const used = new Set(project.features.flatMap(allNodes));
        const orphan = Object.keys(project.nodes).filter((id) => !used.has(id));
        if (!orphan.length) {
          if (focusedIssue === issue.id) { focusedIssue = null; api.clearIssueFocus?.(); }
          return false;
        }
        issue.message = `有 ${orphan.length} 个未被对象使用的节点`;
        issue.point = project.nodes[orphan[0]];
        return true;
      }
      const context = issueContext(project, issue);
      const next = signature(context);
      if (issueState.get(issue.id) === next) return true;
      const current = inspectMap(context).find((item) => item.code === issue.code &&
        item.features.length === issue.features.length &&
        item.features.every((id) => issue.features.includes(id)));
      if (!current) {
        issueState.delete(issue.id);
        if (focusedIssue === issue.id) { focusedIssue = null; api.clearIssueFocus?.(); }
        return false;
      }
      Object.assign(issue, { ...current, id: issue.id });
      issueState.set(issue.id, next);
      return true;
    });
    checkRevision = api.getRevision();
  }
  let requested = false,
    writing = false,
    persistTimer = null;
  let hydrating = false,
    hydrateWork = Promise.resolve(),
    token = 0,
    notes = new Map(),
    snapshotRows = [],
    persistenceError = '',
    lastWrite = Promise.resolve();
  let retryTimer=null,retryDelay=30000,lastErrorNotice=0;
  const mobile = document.documentElement.classList.contains('android-editor');
  let inspectMapIssue = false;
  const panel = document.createElement('aside');
  panel.id = 'advancedPanel';
  panel.className = 'advanced-panel';
  panel.hidden = true;
  document.body.append(panel);
  let checkDrag = null;
  panel.addEventListener('pointerdown', event => {
    if (!panel.hasAttribute('data-mobile-check') || event.button !== 0 ||
        !event.target.closest('.advanced-heading') || event.target.closest('button')) return;
    const bounds = panel.getBoundingClientRect();
    checkDrag = { id: event.pointerId, dx: event.clientX - bounds.left, dy: event.clientY - bounds.top };
    panel.setPointerCapture(event.pointerId);
  });
  panel.addEventListener('pointermove', event => {
    if (checkDrag?.id !== event.pointerId) return;
    panel.style.setProperty('--check-x', Math.max(4, Math.min(innerWidth - panel.offsetWidth - 4, event.clientX - checkDrag.dx)) + 'px');
    panel.style.setProperty('--check-y', Math.max(4, Math.min(innerHeight - panel.offsetHeight - 4, event.clientY - checkDrag.dy)) + 'px');
  });
  for (const type of ['pointerup', 'pointercancel']) panel.addEventListener(type, () => { checkDrag = null; });
  window.addEventListener('resize', () => {
    panel.style.removeProperty('--check-x');
    panel.style.removeProperty('--check-y');
  });

  const selected = () =>
    api
      .getSelected()
      .map((id) => api.getProject().features.find((f) => f.id === id))
      .filter(Boolean);
  const state = () => {
    const history=api.getHistory();
    // A pending disk write owns the exact order sent to the main process.
    // Undo/redo may mutate the live stacks before the IPC response arrives.
    return {...history,past:[...history.past],future:[...history.future],id:api.getProject().id};
  };
  const historyKey = (data) => data?.__ofmp_history || data;
  function note(before, after, label) {
    const key = historyKey(before),
      afterKey = historyKey(after);
    let n = notes.get(key);
    if (n?.after === null && !label) {
      n.after = afterKey;
      return n;
    }
    if (!n || n.after !== afterKey || label) {
      n = { after: afterKey, label: label || before?.label || describeChange(before, after), time: new Date().toISOString() };
      notes.set(key, n);
    }
    return n;
  }
  function payload() {
    const s = state();
    return {
      ...s,
      notes: s.past.map((before, i) => {
        const n = note(before, s.past[i + 1] || s.current);
        return { label: n.label, time: n.time };
      }),
    };
  }
  function persist(force = false) {
    if (hydrating || !window.desktop?.saveHistory) return Promise.resolve();
    requested = true;
    if (!force) {
      if(retryTimer)return lastWrite;
      if (!persistTimer)
        persistTimer = setTimeout(() => {
          persistTimer = null;
          persist(true);
        }, 250);
      return lastWrite;
    }
    if (writing) return lastWrite;
    writing = true;
    lastWrite = (async () => {
      while (requested) {
        requested = false;
        const latest = payload(),
          assets = api.historyAssets(),
          own = token;
        window.__ofmpHistoryWriteDebug = {
          project: api.getProject().id,
          payload: latest.id,
          states: [...latest.past, latest.current, ...latest.future].map(historyProjectId),
          assetCount: Object.keys(assets).length,
        };
        // Opening another project may have completed while this write was
        // waiting in the debounce queue. Never pass an old project's state
        // (or its potentially huge imported-SVG assets) to the new owner.
        if (own !== token || latest.id !== api.getProject().id) continue;
        try {
          const saved = await window.desktop.saveHistory({ ...latest, assets, lazy: true });
          if (own !== token || latest.id !== api.getProject().id) continue;
          api.acknowledgeAssets(Object.keys(assets));
          if (saved?.past && saved?.current?.__ofmp_history) {
            const replacements = new Map([[latest.current, saved.current]]);
            latest.past.forEach((value, i) => replacements.set(value, saved.past[i]));
            latest.future.forEach((value, i) => replacements.set(value, saved.future[i]));
            const keys = new Map([...replacements].map(([before, after]) => [historyKey(before), historyKey(after)]));
            const compactNotes = new Map();
            for (const [key, n] of notes)
              compactNotes.set(keys.get(key) || key, { ...n, after: keys.get(n.after) || n.after });
            notes = compactNotes;
            api.compactHistory(replacements);
            const stateNow = api.getHistory();
            const live = new Set([...stateNow.past, ...stateNow.future, stateNow.current].map(historyKey));
            for (const key of notes.keys()) if (!live.has(key)) notes.delete(key);
          }
          persistenceError = '';
          if(retryTimer)clearTimeout(retryTimer);
          retryTimer=null;retryDelay=30000;
        } catch (error) {
          // A project switch can invalidate an IPC call after it has left the
          // renderer. It is not a save error for the current project and must
          // not leave its large assets in an endless retry loop.
          if (own !== token || latest.id !== api.getProject().id) continue;
          const message=historyWriteMessage(error);
          if(message!==persistenceError||Date.now()-lastErrorNotice>60000){api.notify(message);lastErrorNotice=Date.now();}
          persistenceError=message;
          if(retryTimer)clearTimeout(retryTimer);
          retryTimer=setTimeout(()=>{retryTimer=null;if(own===token&&latest.id===api.getProject().id)persist(true);},retryDelay);
          retryDelay=Math.min(300000,retryDelay*2);
          break;
        }
      }
    })().finally(() => (writing = false));
    return lastWrite;
  }
  async function hydrateNow() {
    if(retryTimer)clearTimeout(retryTimer);
    retryTimer=null;retryDelay=30000;
    const own = ++token,
      id = api.getProject().id,
      start = api.getRevision();
    hydrating = true;
    console.info('[B3] hydrate 开始', { id, revision: start });
    notes = new Map();
    snapshotRows = [];
    worker?.terminate();
    worker = null;
    checking = false;
    issues = [];
    checkRevision = -1;
    try {
      const stored = await window.desktop?.loadHistory?.(id, true);
      console.info('[B3] hydrate 读取完成', {
        id,
        found: !!stored,
        assets: Object.keys(stored?.assets || {}).length,
        past: stored?.past?.length ?? 0,
        future: stored?.future?.length ?? 0,
        currentLength: typeof stored?.current === 'string' ? stored.current.length : 0,
      });
      if (own !== token || id !== api.getProject().id) return;
      if (stored) api.importAssets(stored.assets);
      if (stored && api.getRevision() === start) {
        console.info('[B3] hydrate 恢复 current 开始', {
          id,
          assets: Object.keys(stored.assets || {}).length,
        });
        const restoredCurrent = api.restoreHistoryData(stored.current);
        console.info('[B3] hydrate 恢复 current 完成', { id });
        if (sameProjectState(restoredCurrent, api.getProject())) {
          api.setHistory(stored.past, stored.future);
          stored.past.forEach((before, i) => {
            const meta = stored.notes?.[i];
            if (meta) notes.set(historyKey(before), { ...meta, after: historyKey(stored.past[i + 1] || stored.current) });
          });
        }
      }
      snapshotRows = (await window.desktop?.listSnapshots?.(id)) || [];
    } catch (error) {
      console.error('[B3] hydrate 失败', {
        id,
        own,
        token,
        project: api.getProject()?.id,
        error: error.message,
        stack: error.stack,
      });
      api.notify('读取历史记录失败：' + error.message);
    } finally {
      if (own === token) {
        hydrating = false;
        refresh();
        if (api.getRevision() !== start) persist();
      }
    }
  }
  // Opening a file while the start project's history is still being read used
  // to let the two asynchronous jobs overlap. A stale state was then sent to
  // the new project's history folder, rejected by the main process, and its
  // large SVG assets were retried on every edit. Serialize hydration by
  // project so a file-open always has a settled history owner.
  function hydrate() {
    const work = hydrateNow();
    hydrateWork = work.catch(() => {});
    return work;
  }
  const scrollByPanel = new Map();
  let renderedPanel = null;
  function refresh() {
    if (!panelMode) return;
    const previous = $('advancedContent');
    if (renderedPanel && previous) scrollByPanel.set(renderedPanel, previous.scrollTop);
    const titles = { history: '历史记录', snapshots: '版本快照', check: '地图检查', nameLibrary: '地名库' };
    const mobileCheck = mobile && panelMode === 'check';
    panel.toggleAttribute('data-mobile-check', mobileCheck);
    panel.toggleAttribute('data-map-focused', mobileCheck && inspectMapIssue);
    const tabs = Object.entries(titles).filter(([id]) => !mobile || id !== "check");
    panel.innerHTML = `<div class="advanced-heading">${mobileCheck && inspectMapIssue ? `<button id="mapCheckResults" aria-label="检查结果">${androidIcon('back')}</button>` : ''}<strong>${titles[panelMode]}</strong><button id="closeAdvanced" aria-label="关闭面板">×</button></div>${mobileCheck ? "" : `<div class="advanced-tabs">${tabs
      .map(
        ([id, title]) =>
          `<button data-advanced-tab="${id}" class="${id === panelMode ? 'active' : ''}">${title}</button>`,
      )
      .join('')}</div>`}<div id="advancedContent"></div>`;
    if ($('mapCheckResults')) $('mapCheckResults').onclick = () => { inspectMapIssue = false; refresh(); };
    $('closeAdvanced').onclick = () => {
      inspectMapIssue = false;
      panelMode = null;
      panel.hidden = true;
      api.clearIssueFocus?.();
    };
    panel.querySelectorAll('[data-advanced-tab]').forEach((b) => (b.onclick = () => open(b.dataset.advancedTab)));
    if (panelMode === 'history') renderHistory();
    else if (panelMode === 'snapshots') renderSnapshots();
    else if (panelMode === 'nameLibrary') renderNameLibrary($('advancedContent'));
    else renderChecks();
    $('advancedContent').scrollTop = scrollByPanel.get(panelMode) || 0;
    renderedPanel = panelMode;
  }
  function open(mode) {
    if (panelMode === 'check' && mode !== 'check') api.clearIssueFocus?.();
    panelMode = mode;
    inspectMapIssue = false;
    panel.hidden = false;
    refresh();
    if (mode === 'snapshots') reloadSnapshots();
  }
  const renderNameLibrary = createNameLibraryPanel({
    notify: api.notify, saveFile: api.saveFile,
    getCount: () => settings(api.getProject()).nameGeneratorCount,
  });
  function renderHistory() {
    const s = state(),
      chain = [...s.past, s.current, ...[...s.future].reverse()],
      current = s.past.length;
    const rows = chain
      .map((data, i) => ({ i, label: i ? note(chain[i - 1], data).label : '初始状态' }))
      .slice(-showCount)
      .reverse();
    $('advancedContent').innerHTML =
      `<p class="advanced-help">点击任一步骤恢复到该状态。</p>${persistenceError ? `<p class="form-error">${esc(persistenceError)}</p>` : ''}<div class="advanced-actions"><button id="historyUndo" ${!s.past.length ? 'disabled' : ''}>撤销</button><button id="historyRedo" ${!s.future.length ? 'disabled' : ''}>重做</button></div><ol class="history-list">${rows.map((r) => `<li><button data-history-index="${r.i}" class="${r.i === current ? 'current' : r.i > current ? 'future' : ''}"><span>${r.i === current ? '●' : r.i > current ? '○' : '✓'}</span><span>${esc(r.label)}</span><small>${r.i === current ? '当前' : r.i}</small></button></li>`).join('')}</ol>${chain.length > showCount ? '<button id="moreHistory">显示更早记录</button>' : ''}`;
    $('historyUndo').onclick = () => api.command('undo');
    $('historyRedo').onclick = () => api.command('redo');
    panel
      .querySelectorAll('[data-history-index]')
      .forEach((b) => (b.onclick = () => api.jumpHistory(+b.dataset.historyIndex)));
    if ($('moreHistory'))
      $('moreHistory').onclick = () => {
        showCount += 200;
        renderHistory();
      };
  }
  async function reloadSnapshots() {
    const id = api.getProject().id;
    try {
      const result = (await window.desktop?.listSnapshots?.(id)) || [];
      if (id !== api.getProject().id) return;
      snapshotRows = result;
      if (panelMode === 'snapshots') refresh();
    } catch (error) {
      api.notify(error.message);
    }
  }
  function createSnapshot() {
    if (!window.desktop?.createSnapshot) return api.notify('版本快照需要在桌面版使用');
    showForm({
      id: 'snapshotNameDialog',
      title: '创建版本快照',
      fields: [{ id: 'snapshotName', label: '名称', value: '版本 ' + new Date().toLocaleString(), required: true }],
      submit: '保存快照',
      apply: (v) => {
        const id = api.getProject().id,
          data = serializeProject(api.getProject());
        window.desktop.createSnapshot(id, v.snapshotName, data).then(
          () => {
            api.notify('快照已保存');
            reloadSnapshots();
          },
          (e) => api.notify('保存失败：' + e.message),
        );
      },
    });
  }
  async function restoreSnapshot(record) {
    const id = api.getProject().id;
    try {
      const saved = await window.desktop.readSnapshot(id, record.id);
      if (id !== api.getProject().id) return;
      await window.desktop.createSnapshot(
        id,
        '恢复前自动备份 · ' + new Date().toLocaleString(),
        serializeProject(api.getProject()),
      );
      if (id !== api.getProject().id) return;
      api.restoreSnapshot(saved.data, '恢复快照：' + record.name);
      await reloadSnapshots();
      api.notify('已恢复快照，可撤销此次恢复');
    } catch (error) {
      api.notify('恢复失败：' + error.message);
    }
  }
  function renderSnapshots() {
    $('advancedContent').innerHTML =
      '<p class="advanced-help">命名快照独立保存在本机。恢复前自动备份当前版本，恢复操作也可撤销。</p><button id="createSnapshot" class="primary">＋ 创建快照</button><div class="snapshot-list">' +
      snapshotRows
        .map(
          (r) =>
            `<article><strong>${esc(r.name)}</strong><time>${esc(new Date(r.createdAt).toLocaleString())}</time><div><button data-restore-snapshot="${esc(r.id)}">恢复</button><button data-delete-snapshot="${esc(r.id)}">删除</button></div></article>`,
        )
        .join('') +
      '</div>' +
      (snapshotRows.length ? '' : '<p class="advanced-empty">还没有快照</p>');
    $('createSnapshot').onclick = createSnapshot;
    panel
      .querySelectorAll('[data-restore-snapshot]')
      .forEach(
        (b) => (b.onclick = () => restoreSnapshot(snapshotRows.find((r) => r.id === b.dataset.restoreSnapshot))),
      );
    panel.querySelectorAll('[data-delete-snapshot]').forEach(
      (b) =>
        (b.onclick = async () => {
          const r = snapshotRows.find((r) => r.id === b.dataset.deleteSnapshot);
          if (!confirm(`${t('删除快照“')}${r.name}”?`)) return;
          try {
            await window.desktop.deleteSnapshot(api.getProject().id, r.id);
            reloadSnapshots();
          } catch (e) {
            api.notify(e.message);
          }
        }),
    );
  }
  function renderChecks() {
    validateShownIssues();
    const stale = false,
      counts = issues.reduce((a, i) => (a[i.severity]++, a), { error: 0, warning: 0, info: 0 });
    $('advancedContent').innerHTML =
      `<div class="advanced-actions"><button id="runMapCheck" class="primary" ${checking ? 'disabled' : ''}>${checking ? '正在检查…' : '检查地图'}</button><button id="cleanOrphans">清理无主节点</button></div><p class="advanced-help">检查全部图层。错误需要修正，提醒与提示可按地图意图判断。</p>${checkRevision >= 0 ? `<p class="check-summary">${counts.error} 个错误 · ${counts.warning} 个提醒 · ${counts.info} 个提示</p>` : ''}${stale && checkRevision >= 0 ? '<p class="check-stale">地图已变化，请重新检查。</p>' : ''}<div class="check-list">${issues
        .slice(0, 200)
        .map(
          (i) =>
            `<div class="check-row severity-${i.severity} ${i.id === focusedIssue ? 'current' : ''}"><button data-check-issue="${i.id}" ${stale ? 'disabled' : ''}><b>${{ error: '错误', warning: '提醒', info: '提示' }[i.severity]}</b><span>${esc(i.message)}</span><small>点击定位</small></button>${i.fixable ? `<button data-check-fix="${i.id}" ${stale ? 'disabled' : ''}>修复</button>` : ''}</div>`,
        )
        .join(
          '',
        )}</div>${issues.length > 200 ? '<p>当前显示前 200 项，修正后重新检查。</p>' : ''}${!issues.length && checkRevision >= 0 && !stale ? '<p class="advanced-empty">检查完成，未发现上述类型的问题。</p>' : ''}`;
    $('runMapCheck').onclick = runCheck;
    $('cleanOrphans').onclick = () => {
      api.edit(() => clearUnusedNodes(api.getProject()), '清理无主节点');
      issues = issues.filter((item) => item.code !== 'orphan-node');
      refresh();
    };
    panel.querySelectorAll('[data-check-issue]').forEach(
      (b) =>
        (b.onclick = () => {
          const item = issues.find((i) => i.id === +b.dataset.checkIssue);
          focusedIssue = item.id;
          if (mobile) { inspectMapIssue = true; refresh(); }
          (api.focusIssue || api.focus)(item.features, item.point, item);
        }),
    );
    panel.querySelectorAll('[data-check-fix]').forEach(button => button.onclick = () => {
      const item = issues.find(i => i.id === +button.dataset.checkFix);
      api.edit(() => {
        if (!repairMapIssue(api.getProject(), item)) throw Error('该问题已变化，请重新检查');
      }, '修复地图检查问题');
      refresh();
    });
  }
  function runCheck() {
    api.clearIssueFocus?.();
    worker?.terminate();
    checking = true;
    const rev = api.getRevision(),
      p = api.getProject();
    refresh();
    let task;
    const failed=()=>{
      task?.terminate();
      if(task && worker!==task)return;
      worker=null;checking=false;
      api.notify('检查工具启动失败，请重试');refresh();
    };
    try {task = new Worker(new URL('../validation/map-check-worker.js', import.meta.url), { type: 'module' });}
    catch {failed();return;}
    worker = task;
    task.onmessage = (e) => {
      if(e.data.ready) {
        if(worker===task)try {task.postMessage({
          nodes: p.nodes, features: p.features, relations: p.relations,
          styles: p.styles, defaults: p.defaults, extent: p.extent,
          extensions: { customLayers: p.extensions?.customLayers, display: p.extensions?.display },
        });}
        catch {failed();}
        return;
      }
      task.terminate();
      if (worker !== task) return;
      worker = null;
      checking = false;
      if (e.data.error) api.notify('检查失败：' + e.data.error);
      else {
        if (p !== api.getProject() || rev !== api.getRevision()) { runCheck(); return; }
        issues = e.data.issues;
        checkRevision = rev;
        checkedProject = p.id;
        issueState = new Map(issues.filter((item) => item.features.length)
          .map((item) => [item.id, signature(issueContext(p, item))]));
      }
      refresh();
    };
    task.onerror = failed;
    task.onmessageerror = failed;
  }
  function areaDialog(initial) {
    const objects = selected();
    if (objects.length < 2 || objects.some((f) => f.geometry !== 'polygon'))
      return api.notify('请先用 Ctrl/Shift 或框选工具选择至少两个面');
    const project = api.getProject();
    const remembered = project.extensions.areaOperation;
    const operation = Object.hasOwn(operations, initial) ? initial
      : Object.hasOwn(operations, remembered) ? remembered : 'union';
    const rememberOperation = (value) => {
      if (project.extensions.areaOperation === value) return;
      project.extensions.areaOperation = value;
      api.preferencesChanged?.();
    };
    if (initial) rememberOperation(operation);
    let preview = null;
    const dialog = showTool({
      id: 'areaDialog',
      title: '面布尔运算',
      fields: [
        { id: 'areaOperation', label: '运算', value: operation, options: Object.entries(operations) },
        {
          id: 'areaSubject',
          label: '主体',
          value: objects[0].id,
          options: objects.map((f) => [f.id, name(f) + ' · ' + f.id.slice(0, 4)]),
        },
        { id: 'keepAreaOriginals', label: '保留原对象', type: 'checkbox', value: false },
      ],
      apply: (v) => {
        const ids = [v.areaSubject, ...objects.filter((f) => f.id !== v.areaSubject).map((f) => f.id)],
          p = api.getProject();
        if (v.areaOperation === 'xor' && ids.length !== 2)
          throw Error('排除重叠区域需要恰好选择两个面');
        const result = booleanPreview(p, ids, v.areaOperation);
        const ok = api.edit(() => {
          materializeSVG(p, ids);
          const copies = v.areaOperation === 'xor'
            ? applyAreaParts(p, xorParts(p, ids), { keepOriginals: v.keepAreaOriginals, sourceIds: ids })
            : applyAreaResult(p, ids, result, {
              keepOriginals: v.keepAreaOriginals,
              // Cutting uses the first selected face as the subject.  The
              // subtracting faces are inputs, not consumed geometry, so they
              // remain on their original layers after the cut.
              preserveIds: v.areaOperation === 'difference' ? ids.slice(1) : [],
            });
          const relationIds = owningMultipolygonIds(p, copies.map((f) => f.id));
          if (relationIds.length) api.selectRelations(relationIds);
          else api.select(copies.map((f) => f.id));
        }, operations[v.areaOperation]);
        return ok;
      },
    });
    const info = toolStatus(dialog, 'areaPreviewSummary');
    const update = () => {
      try {
        const ids = [
          $('areaSubject').value,
          ...objects.filter((f) => f.id !== $('areaSubject').value).map((f) => f.id),
        ];
        if ($('areaOperation').value === 'xor' && ids.length !== 2)
          throw Error('排除重叠区域需要恰好选择两个面');
        preview = booleanPreview(api.getProject(), ids, $('areaOperation').value);
        api.preview(preview);
        info.textContent =
          '预览：' +
          preview.length +
          ' 个面，' +
          preview.reduce((n, poly) => n + poly.length - 1, 0) +
          ' 个孔洞' +
          (!preview.length ? '。应用后结果为空。' : '。');
        $('areaDialogApply').disabled = false;
      } catch (e) {
        api.preview(null);
        info.textContent = e.message;
        $('areaDialogApply').disabled = true;
      }
    };
    dialog.querySelectorAll('select,input').forEach((e) => e.addEventListener('change', update));
    $('areaOperation').addEventListener('change', (event) => rememberOperation(event.target.value));
    dialog.addEventListener('close', () => api.preview(null));
    // F confirms the currently previewed boolean operation. Keep this local
    // to the dialog so it does not become a global drawing hint or open a
    // second dialog while the form is active.
    dialog.addEventListener('keydown', (event) => {
      if (!matchesKey(event, settings(api.getProject()).shortcuts.boolean)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!$('areaDialogApply')?.disabled) $('areaDialogApply').click();
    });
    update();
  }
  function simplifyDialog() {
    const ids = selected()
      .filter((f) => ['line', 'polygon'].includes(f.geometry))
      .map((f) => f.id);
    const nodeSelection = api.getNodeSelection?.(),
      nodeSelections = nodeSelection?.featureId && nodeSelection.ids?.length
        ? { [nodeSelection.featureId]: nodeSelection.ids }
        : null;
    if (!ids.length) return api.notify('请选择需要简化的线或面');
    const dialog = showTool({
      id: 'simplifyDialog',
      title: '简化节点',
      fields: [
        {
          id: 'simplifyTolerance',
          label: `${SIMPLIFY_TOLERANCE_LABEL} / m`,
          type: 'number',
          value: simplifyTolerance(api.getProject()),
          min: 0,
          max: MAX_SIMPLIFY_TOLERANCE,
          step: 'any',
          required: true,
        },
      ],
      apply: (v) => {
        const p = api.getProject(),
          result = simplifyPreview(p, ids, v.simplifyTolerance, nodeSelections);
        if (!(v.simplifyTolerance > 0)) throw Error('最大允许偏差必须大于 0');
        if (rememberSimplifyTolerance(p, v.simplifyTolerance)) api.preferencesChanged?.();
        if (result.before === result.after) return true;
        return api.edit(
          () => {
            materializeSVG(p, ids);
            const applied = applySimplification(p, result);
            // Keep the user's node focus on the surviving nodes.  The
            // simplifier may remove intermediate points, but it must never
            // turn a partial node operation into an object-only selection.
            if (nodeSelection?.featureId)
              api.setNodeSelection?.(nodeSelection.featureId, applied.selected?.[nodeSelection.featureId] || []);
          },
          '简化节点：' + result.before + ' → ' + result.after,
        );
      },
    });
    const summary = toolStatus(dialog, 'simplifySummary');
    const update = () => {
      try {
        const p = api.getProject(),
          result = simplifyPreview(p, ids, +$('simplifyTolerance').value, nodeSelections);
        summary.textContent =
          result.before + ' → ' + result.after + ' 个节点，减少 ' + (result.before - result.after) + ' 个';
        api.preview(
          result.features.map((f) => ({
            rings: ringPoints(p, f),
            closed: p.features.find((g) => g.id === f.id).geometry === 'polygon',
          })),
        );
        $('simplifyDialogApply').disabled = false;
      } catch (e) {
        summary.textContent = e.message;
        api.preview(null);
        $('simplifyDialogApply').disabled = true;
      }
    };
    attachDeviationSlider(dialog, 'simplifyTolerance', update, 25);
    const rememberTolerance = () => {
      if (rememberSimplifyTolerance(api.getProject(), $('simplifyTolerance').valueAsNumber)) api.preferencesChanged?.();
    };
    $('simplifyTolerance').addEventListener('change', rememberTolerance);
    dialog.querySelector('.deviation-slider input').addEventListener('change', rememberTolerance);
    dialog.addEventListener('close', () => api.preview(null));
    dialog.addEventListener('keydown', (event) => {
      if (!matchesKey(event, settings(api.getProject()).shortcuts.simplify)) return;
      event.preventDefault();
      event.stopPropagation();
      $('simplifyDialogApply').click();
    });
    update();
  }
  function smoothDialog() {
    if (toolForm?.id === 'smoothDialog') return;
    const ids = selected().filter((feature) => ['line', 'polygon'].includes(feature.geometry)).map((feature) => feature.id);
    const nodeSelection = api.getNodeSelection?.(),
      nodeSelections = nodeSelection?.featureId && nodeSelection.ids?.length
        ? { [nodeSelection.featureId]: nodeSelection.ids }
        : null;
    const display = api.getProject().extensions.display ??= {};
    const dialog = showTool({
      id: 'smoothDialog',
      title: '平滑线形',
      fields: [{ id: 'smoothRealRailway', label: '真实铁路线形', type: 'checkbox', value: display.smoothRealRailway },
        { id: 'smoothTolerance', label: '最大允许偏差 / m', type: 'number',
        value: api.getProject().extensions?.display?.smoothTolerance ?? 10,
        min: 0.1, max: 1000000, step: 0.1, required: true }],
      submit: '应用',
      apply: (values) => {
        if (values.smoothRealRailway) return false;
        const project = api.getProject();
        const result = smoothPreview(project, ids, values.smoothTolerance, nodeSelections);
        if (!result.bends) return false;
        return api.edit(() => {
          materializeSVG(project, ids);
          const autoSimplify = $('smoothAutoSimplify').checked;
          const applied = applySmoothing(project, result, { connectCrossings: !autoSimplify });
          (project.extensions.display ??= {}).smoothTolerance = values.smoothTolerance;
          // The simplifier must consume the newly sampled curve and its new
          // selected node IDs, exactly as H H G G would. Original node IDs no
          // longer describe the local span after fitting a bend.
          let selection = applied.selected;
          if (autoSimplify) {
            const tolerance = autoSimplifyTolerance(project);
            const simplified = simplifyPreview(project, ids, tolerance,
              nodeSelections ? applied.selected : null);
            selection = applySimplification(project, simplified, { recheckRoads: applied.smartRoads }).selected;
          }
          if (nodeSelection?.featureId)
            api.setNodeSelection?.(nodeSelection.featureId, selection?.[nodeSelection.featureId] || []);
        }, `平滑线形：${result.bends} 处弯道`);
      },
    });
    const summary = toolStatus(dialog, 'smoothSummary');
    const update = () => {
      if ($('smoothRealRailway').checked) return;
      if (!ids.length) {
        summary.textContent = '请选择需要平滑的线或面';
        $('smoothDialogApply').disabled = true;
        return;
      }
      try {
        const result = smoothPreview(api.getProject(), ids, +$('smoothTolerance').value, nodeSelections);
        summary.textContent = result.bends
          ? `${result.bends} 处弯道 · ${result.before} → ${result.after} 个节点`
          : '当前偏差下没有可平滑的折角';
        api.preview(result.features.map((item) => {
          const rings = item.rings || [item.points], first = rings[0]?.[0], last = rings[0]?.at(-1);
          return { rings, closed: !!first && !!last &&
            Math.hypot(first.x - last.x, first.y - last.y) < 1e-7 };
        }));
        $('smoothDialogApply').disabled = !result.bends;
      } catch (error) {
        summary.textContent = error.message;
        api.preview(null);
        $('smoothDialogApply').disabled = true;
      }
    };
    attachDeviationSlider(dialog, 'smoothTolerance', update, 90);
    const toggle = $('smoothRealRailway'), tolerance = $('smoothTolerance');
    const { rows, checkbox: autoSimplify } = autoSimplifyControls({
      id: 'smoothAutoSimplify', label: '平滑线形时自动简化节点',
      enabled: display.smoothAutoSimplify !== false, project: api.getProject,
      toggle(value) {
        (api.getProject().extensions.display ??= {}).smoothAutoSimplify = value;
        api.preferencesChanged?.();
      },
      changed: () => api.preferencesChanged?.(),
    });
    for (const row of rows) row.classList.add('smooth-simplification-settings');
    dialog.querySelector('.button-row').before(...rows);
    dialog.querySelector('form').addEventListener('submit', (event) => {
      if (!toggle.checked) return;
      // Railway controls validate their parameters before enabling the actions.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (api.applyRailwaySmoothing(autoSimplify.checked)) dialog.close();
    }, true);
    const switchMode = () => {
      const enabled = toggle.checked;
      const preferences = api.getProject().extensions.display ??= {};
      if (!!preferences.smoothRealRailway !== enabled) {
        preferences.smoothRealRailway = enabled;
        api.preferencesChanged?.();
      }
      tolerance.closest('label').hidden = tolerance.disabled = enabled;
      dialog.querySelector('.deviation-slider').hidden = enabled;
      summary.hidden = enabled;
      $('smoothDialogApply').disabled = enabled;
      api.preview(null);
      api.mountRailwaySmoothing?.(dialog, enabled);
      if (!enabled) update();
    };
    toggle.onchange = switchMode;
    dialog.addEventListener('close', () => api.preview(null));
    switchMode();
  }
  function toolKey(event, keys) {
    if (!toolForm?.open || document.querySelector('dialog[open]')) return false;
    if (matchesKey(event, keys.cancel)) { event.preventDefault(); toolForm.close(); return true; }
    const action = { smoothDialog: 'smooth', simplifyDialog: 'simplify', areaDialog: 'boolean' }[toolForm.id];
    if (matchesKey(event, keys.finish) || matchesKey(event, keys[action])) {
      event.preventDefault();
      if (!event.repeat) toolForm.querySelector('button[type=submit]')?.click();
      return true;
    }
    return false;
  }
  function command(action) {
    const current = { boolean: 'areaDialog', simplify: 'simplifyDialog', smooth: 'smoothDialog' }[action];
    if (current && toolForm?.id === current && toolForm.open) {
      toolForce = true;
      api.refreshInspector();
      return true;
    }
    if (['history', 'snapshots', 'check', 'nameLibrary'].includes(action)) {
      open(action);
      if (action === 'check' && checkRevision < 0) runCheck();
      return true;
    }
    if (action === 'boolean') {
      areaDialog();
      return true;
    }
    if (action.startsWith('boolean:')) {
      areaDialog(action.split(':')[1]);
      return true;
    }
    if (action === 'simplify') {
      if (!selected().some((feature) => ['line', 'polygon'].includes(feature.geometry))) {
        api.notify('请选择需要简化的线或面');
        return true;
      }
      simplifyDialog();
      return true;
    }
    if (action === 'smooth') {
      if (!selected().some((feature) => ['line', 'polygon'].includes(feature.geometry))) {
        api.notify('请选择需要平滑的线或面');
        return true;
      }
      smoothDialog();
      return true;
    }
    if (action === 'createSnapshot') {
      createSnapshot();
      return true;
    }
    return false;
  }
  function controls() {
    const fs = selected();
    if (!fs.length) return;
    const section = document.createElement('details');
    section.className = 'property-section object-operations';
    section.open = true;
    section.innerHTML = '<summary>操作</summary>';
    const container = document.createElement('div');
    container.className = 'advanced-object-tools button-row';
    for (const [action, label, enabled] of [
      ['boolean', '面布尔运算', fs.length >= 2 && fs.every((f) => f.geometry === 'polygon')],
      ['hole', '绘制孔洞/不相连区', fs.length === 1 && fs[0].geometry === 'polygon'],
      ['simplify', '简化节点', fs.some((f) => ['line', 'polygon'].includes(f.geometry))],
      ['smooth', '平滑线形', fs.some((f) => ['line', 'polygon'].includes(f.geometry))],
    ]) {
      if (!enabled) continue;
      const b = document.createElement('button');
      b.dataset.geometryAction = action;
      b.textContent = label;
      b.onclick = () => api.command(action);
      container.append(b);
    }
    if (!container.childElementCount) return;
    section.append(container);
    $('properties').append(section);
  }
  return {
    toolKey,
    takeToolNavigation() { const force = toolForce; toolForce = false; return force; },
    mountTool(container) {
      if (toolProject !== api.getProject()) toolForm?.close();
      if (!toolForm?.open) return false;
      container.append(toolForm);
      return true;
    },
    command,
    controls,
    hydrate,
    flush: () => {
      return hydrateWork.then(() => {
        const pending = Boolean(persistTimer || requested || writing);
        if (persistTimer) {
          clearTimeout(persistTimer);
          persistTimer = null;
        }
        return pending ? persist(true) : lastWrite;
      });
    },
    // The editor uses this when its unified history-memory budget is crossed.
    // It publishes the current stacks immediately; the normal debounced path
    // remains unchanged for ordinary edits.
    persistNow: () => persist(true),
    updated(label, replaying = false) {
      if (label && api.lastUndoState) {
        const before = api.lastUndoState();
        if (before) notes.set(historyKey(before), { after: null, label, time: new Date().toISOString() });
      } else if (!replaying) {
        const s = state();
        if (s.past.length) note(s.past.at(-1), s.current, label);
      }
      persist();
      if (panelMode !== 'nameLibrary') refresh();
    },
    contextItems: () => [
      { separator: true },
      {
        label: '面布尔运算',
        disabled: selected().length < 2 || selected().some((f) => f.geometry !== 'polygon'),
        action: () => areaDialog(),
      },
      {
        label: '绘制孔洞/不相连区',
        disabled: selected().length !== 1 || selected()[0]?.geometry !== 'polygon',
        action: () => api.command('hole'),
      },
      { label: '简化节点', shortcut: shortcutLabel(settings(api.getProject()).shortcuts.simplify), disabled: !selected().some((f) => ['line', 'polygon'].includes(f.geometry)), action: () => command('simplify') },
      { label: '平滑线形', shortcut: shortcutLabel(settings(api.getProject()).shortcuts.smooth), disabled: !selected().some((f) => ['line', 'polygon'].includes(f.geometry)), action: () => command('smooth') },
      { label: '检查地图', action: () => command('check') },
    ],
  };
}
