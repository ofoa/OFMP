import { androidButton } from './android-chrome.js';
import { matchesKey } from '../input/bindings.js';
import { PLATFORM_DEFAULTS, platformPick, platformLocked } from '../geometry/alignment/platform.js';
import { platformRails, platformHostRails, applyPlatformPlan, previewPlatformPlan, platformEdit, commitPlatformEdit, platformDragGuide, platformBodyHandles, withPlatformNodeJournal } from '../model/platforms.js';
import { isRail } from '../model/catalog.js';
import { createRadiusPrompt, sizeRadiusInput } from './circle-construction-ui.js';
import { pathHit, pathPose } from '../geometry/alignment/turnout.js';
import { autoSimplifyControls } from './simplify-controls.js';
import { autoSimplifyTolerance } from '../state/settings.js';
import { PlatformDragClient } from '../geometry/alignment/platform-drag-client.js';
import { removeFeatures } from '../model/model.js';

const canSelectPlatformObject = (feature) =>
  feature && (isRail(feature.category) || feature.extensions?.railwayPlatform);

const d = (ps) => ps.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
const previewPaths = change => change.local?.ranges?.length && change.local.ranges.every(range => range.points?.length)
  ? change.local.ranges.map(range => range.points) : [change.local?.points || change.points];
const svg = (path) => `<svg viewBox="0 0 32 28" width="30" height="26" fill="none" stroke="currentColor" stroke-width="1.6">${path}</svg>`;

export function planningContext(project, rails, platforms) {
  const { platformLayout } = project.extensions;
  const bases = Object.fromEntries(Object.entries(platformLayout?.bases || {}).map(([id, base]) => [id, { nodes: base.nodes }]));
  return {
    project: {
      features: platforms.map(({ id, extensions }) => ({ id, extensions: {
        railwayPlatform: extensions.railwayPlatform, platformLocked: extensions.platformLocked,
      } })),
      extensions: { platformLayout: { bases, platforms: platformLayout?.platforms } },
    },
    rails: rails.map(({ id, fixed, feature, points, path }) => ({ id, fixed, points, path, feature: {
      id, category: feature.category, geometry: feature.geometry, nodes: feature.nodes,
      level: feature.level, structure: feature.structure, spans: feature.spans,
      extensions: { platformLocked: feature.extensions?.platformLocked, railwayTurnout: feature.extensions?.railwayTurnout,
        // Existing lead intervals decide whether this station needs a joint
        // solve. Keep that constraint in the Worker, without copying samples.
        stationRailSegments: feature.extensions?.stationRailSegments && { ranges: feature.extensions.stationRailSegments.ranges } },
    } })),
  };
}

export function dragPlanningContext(project, rails, platforms) {
  const context = planningContext(project, rails, platforms);
  // Editing inspects the virtual continuous hosts, not their physical split
  // parts. Include node coordinates for legacy upgrade and local splicing.
  context.project.features.unshift(...context.rails.map(rail => rail.feature));
  context.project.nodes = Object.fromEntries(rails.flatMap(rail => rail.points.map(point => [point.id, { x: point.x, y: point.y }])));
  return context;
}

export function installRailwayPlatform(api) {
  const mobile = document.documentElement.classList.contains('android-editor');
  const root = document.createElement('div');
  root.className = 'smart-editor railway-platform'; root.dataset.panel = 'railway';
  const { root: desktopPrompt, input } = createRadiusPrompt(api.map, '站台长度');
  const prompt = mobile ? document.createElement('div') : desktopPrompt;
  if (mobile) {
    prompt.className = 'android-floating-tools android-railway-preview';
    prompt.hidden = true;
    prompt.append(input, androidButton('androidPlatformConfirm', '确认', 'finish', commit),
      androidButton('androidPlatformCancel', '取消', 'close', () => draw(false)));
    desktopPrompt.remove();
    api.map.parentElement.append(prompt);
  }
  prompt.style.pointerEvents = 'auto'; input.style.pointerEvents = 'auto';
  input.id = 'platformLengthPrompt';
  if (mobile) input.enterKeyHint = 'done';
  let active = false, armed = false, mode = 'island', options = { ...PLATFORM_DEFAULTS.island }, owner = null;
  let pointer = null, frozenPointer = null, result = null, frame = 0, key = '', railsKey = '', rails = [], dragging = null;
  let startAnchor = null, manualLength = null, lengthDirection = 1, autoLock = true, autoLockRailway = false, autoSimplify = true;
  let inputEditing=false,promptAnchor=null;
  let selectionClick = false, drawingPress = null;
  let controlSelection=null;
  let platformFeatures = [], handleCache = new Map();
  let worker, workerReady = false, workerUnavailable = false, workerContext = null, activeSolve = null, queuedSolve = null, solveId = 0;
  let ready = '', commitKey = '', previewScope = '', pendingLength = 0, visibleResult = null, drawingId = 0;
  const dragClient = new PlatformDragClient();
  function load() {
    const p = api.getProject();
    if (owner === p) return false;
    owner = p;
    const saved = p.extensions.platformTool || {};
    autoLock = saved.autoLock !== false;
    autoLockRailway = saved.autoLockRailway === true;
    autoSimplify = saved.autoSimplify !== false;
    mode = saved.mode === 'side' ? 'side' : 'island';
    options = { ...PLATFORM_DEFAULTS[mode], ...saved[mode] };
    return true;
  }
  function remember() {
    const p = api.getProject(); p.extensions.platformTool ??= {};
    p.extensions.platformTool.autoLock = autoLock; p.extensions.platformTool.mode = mode; p.extensions.platformTool[mode] = { ...options };
    p.extensions.platformTool.autoSimplify = autoSimplify;
    p.extensions.platformTool.autoLockRailway = autoLockRailway;
    api.dirty();
  }
  function getRails() {
    const next = `${api.getRevision()}`;
    if (railsKey !== next || rails.owner !== api.getProject()) {
      rails = api.getProject().extensions.platformLayout?.chains
        ? platformHostRails(api.getProject()) : platformRails(api.getProject());
      rails.owner = api.getProject(); railsKey = next;
      platformFeatures = api.getProject().features.filter(f => f.extensions?.railwayPlatform?.center?.length);
      handleCache = new Map();
    }
    return rails;
  }
  function status(message = '') {
    const p = root.querySelector('[data-platform-status]');
    if (p) p.textContent = message;
  }
  function updatePrompt() {
    const editing = document.activeElement === input;
    prompt.hidden = !active || !armed || (!startAnchor && !editing);
    if (prompt.hidden) return;
    if (mobile) prompt.querySelector('#androidPlatformConfirm').disabled = !startAnchor || pendingLength < 2;
    const p = frozenPointer || pointer;
    if (!mobile && p && !inputEditing) {
      const view = api.getView(), scale = api.getScale();
      prompt.style.left = `${Math.max(12, Math.min(api.map.clientWidth - 130, (p.x - view.x) * scale + 24))}px`;
      prompt.style.top = `${Math.max(12, Math.min(api.map.clientHeight - 50, (p.y - view.y) * scale + 20))}px`;
    }
    if (!inputEditing) {
      const selected=editing&&input.selectionStart===0&&input.selectionEnd===input.value.length;
      const length = ready === key && result ? result.length : manualLength ?? pendingLength;
      const value = String(Number(length.toFixed(1)));
      if (input.value !== value) input.value = value;
      if(selected)input.select();
    }
    sizeRadiusInput(input);
    if (!mobile && startAnchor && (promptAnchor !== startAnchor || document.activeElement === api.map || document.activeElement === document.body)) {
      const firstFocus = promptAnchor !== startAnchor;
      promptAnchor = startAnchor;
      input.focus({ preventScroll: true });
      if (firstFocus) input.select();
    }
  }
  function completePreview(task, value) {
    if (!task || !active || !armed || task.project !== api.getProject() || task.revision !== api.getRevision() ||
        task.scope !== previewScope) return;
    if (value) visibleResult = value;
    if (task.key === key) {
      ready = task.key;
      result = visibleResult = value;
      const fixedIsland = task.pick.second && [task.pick.first, task.pick.second].every(rail => rail.fixed || platformLocked(rail.feature));
      status(value?.blocked || (value?.relaxed ? '已按可用空间放宽部分站台参数' : value ? '' :
        fixedIsland ? '两条锁定轨道之间没有满足净距的岛式站台空间' : '此处无法同时保留站台宽度和轨道间距'));
      updatePrompt();
      if (commitKey === task.key) { commitKey = ''; finish(); return; }
    }
    api.redraw();
  }
  function pumpPreview() {
    if (activeSolve || !queuedSolve) return;
    const task = queuedSolve;
    queuedSolve = null;
    if (task.scope !== previewScope || !armed) return;
    // A single-host (side) platform solves without the second rail, but the
    // solver is the same expensive search.  It used to run synchronously on the
    // pointer path and froze the editor for several hundred milliseconds per
    // move; only fall back to the main thread when the worker is unavailable.
    if (workerUnavailable) {
      completePreview(task, previewPlatformPlan(task.project, task.pick, task.options, null, task.rails));
      return;
    }
    try {
      if (!worker) {
        worker = new Worker(new URL('../geometry/alignment/platform-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => {
          if (data.ready) {
            workerReady = true;
            if (activeSolve) postSolve(activeSolve);
            return;
          }
          if (activeSolve?.id !== data.id) return;
          const solved = activeSolve;
          activeSolve = null;
          if (data.error) { workerFailed(solved); return; }
          if (data.plan) {
            const lookup = id => solved.rails.find(rail => rail.id === id);
            for (const key of ['first', 'second']) data.plan.pick[key] = lookup(data.plan.pick[key]);
          }
          completePreview(solved, data.plan);
          pumpPreview();
        };
        worker.onerror = () => workerFailed(activeSolve);
      }
      activeSolve = task;
      if (workerReady) postSolve(task);
    } catch {
      workerFailed(task);
    }
  }
  function postSolve(task) {
    if (!worker || !workerReady || activeSolve !== task) return;
    const newContext = workerContext !== task.rails;
    const context = newContext ? planningContext(task.project, task.rails, platformFeatures) : null;
    const { first, second, ...pick } = task.pick;
    worker.postMessage({ id: task.id, context, pick: { ...pick, first: first.id, second: second?.id ?? null }, options: task.options });
    workerContext = task.rails;
  }
  function workerFailed(task) {
    worker?.terminate(); worker = null; workerReady = false; workerContext = null; activeSolve = null; workerUnavailable = true;
    if (!queuedSolve && task?.key === key) queuedSolve = task;
    pumpPreview();
  }
  function synchronize() {
    if (!active) return;
    const q = frozenPointer || pointer;
    const tolerance = autoSimplify ? autoSimplifyTolerance(api.getProject()) : 0;
    if (armed) api.map.style.cursor = 'crosshair';
    if (armed && q && startAnchor) {
      const first = getRails().find(r=>r.id===startAnchor.first), second = getRails().find(r=>r.id===startAnchor.second);
      if (!first || startAnchor.second && !second) { startAnchor = null; updatePrompt(); return; }
      const end = manualLength !== null ? Math.max(0,Math.min(first.path.length,startAnchor.station + lengthDirection * manualLength))
        : pathHit(first.path, q).station;
      if (manualLength === null) lengthDirection = end < startAnchor.station ? -1 : 1;
      const length = Math.abs(end-startAnchor.station);
      const revision = api.getRevision();
      const scope = `${drawingId}:${revision}:${first.id}:${second?.id}:${startAnchor.station}:${startAnchor.side}:${mode}:${JSON.stringify(options)}:${tolerance}`;
      const next = `${scope}:${end}`;
      if (next === key) { updatePrompt(); return; }
      const clearPreview = visibleResult && (scope !== previewScope || length < 2);
      if (clearPreview) visibleResult = null;
      key = next; previewScope = scope; result = null; pendingLength = length;
      const at = pathPose(first.path,(end+startAnchor.station)/2), hit = { ...at,index:pathHit(first.path,at).index };
      const pick = { first, second, hit, side:startAnchor.side, mode };
      if (length >= 2) {
        queuedSolve = { id: ++solveId, key: next, scope, project: api.getProject(), revision, rails: getRails(),
          pick, options: { ...options, length, simplifyTolerance: tolerance } };
        pumpPreview();
      } else { queuedSolve = null; ready = key; status(''); }
      if (clearPreview) api.redraw();
    } else { key = ready = previewScope = ''; result = visibleResult = queuedSolve = null; pendingLength = 0; status(''); }
    updatePrompt();
  }
  function redraw() { key = ''; synchronize(); api.redraw(); }
  function draw(value){
    drawingId++; commitKey = '';
    armed=value;root.toggleAttribute('data-platform-drawing',armed);frozenPointer=null;startAnchor=null;manualLength=null;inputEditing=false;promptAnchor=null;result=null;
    root.querySelector('#platformDraw')?.setAttribute('aria-pressed',String(armed));
    api.map.style.cursor=armed?'crosshair':'';prompt.hidden=true;api.map.focus?.({preventScroll:true});redraw();
  }
  function cancelDrawing(){if(!active||!armed)return false;draw(false);return true;}
  function renderControls() {
    root.toggleAttribute('data-platform-drawing',armed);
    root.innerHTML = `<h3 class="railway-tool-heading">站台</h3><div class="platform-mode-controls" role="group" aria-label="站台类型">${[
      ['side', '侧式站台', '<path d="M7 2v24M11 2v24"/><path d="M16 5h10v18H16Z" fill="currentColor" fill-opacity=".3"/>'],
      ['island', '岛式站台', '<path d="M4 2v24M28 2v24"/><path d="M10 5h12v18H10Z" fill="currentColor" fill-opacity=".3"/>'],
    ].map(([id, name, path]) => `<button data-platform-mode="${id}" title="${name}" aria-label="${name}" aria-pressed="${mode === id}">${svg(path)}</button>`).join('')}</div>
    <div class="platform-shape-controls" role="group" aria-label="站台外形">${[
      ['straight', '直线式站台', '<path d="M9 3h14v22H9Z" fill="currentColor" fill-opacity=".2"/>'],
      ['belly', '鱼腹式站台', '<path d="M12 3h8c0 7 4 7 4 11s-4 4-4 11h-8c0-7-4-7-4-11s4-4 4-11Z" fill="currentColor" fill-opacity=".2"/>'],
    ].map(([id, name, path]) => `<button data-platform-shape="${id}" title="${name}" aria-label="${name}" aria-pressed="${options.shape === id}">${svg(path)}</button>`).join('')}</div>
    ${[
      ['clearance', '距轨道中心 / m', 0.5, 20, 0.1],
      ...(options.shape === 'belly' ? [['minWidth', '最小宽度 / m', 0.5, 100, 0.5], ['maxWidth', '最大宽度 / m', 0.5, 100, 0.5],
        ['bodyLength', '等宽段长度 / m', 0, 5000, 5], ['bodyShift', '等宽段偏移 / m', -5000, 5000, 5]] : [['width', '站台宽度 / m', 0.5, 100, 0.5]]),
      ...(mode === 'island' ? [['radius', '引线最小半径 / m', 30, 100000, 50], ['rate', '曲率变化率 / 10⁻⁶ m⁻²', 0.01, 1000, 0.1]] : []),
    ].map(([id, name, min, max, step]) => {
      const value = id === 'bodyLength' || id === 'bodyShift' ? Number(Number(options[id]).toFixed(2)) : options[id];
      return `<label><span>${name}</span><input data-platform-param="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
    }).join('')}
    <label class="standard-checkbox-row"><span>绘制站台时自动锁定</span><input id="platformAutoLock" type="checkbox" ${autoLock ? 'checked' : ''}></label>
    <label class="standard-checkbox-row"><span>绘制铁路时自动锁定</span><input id="platformAutoLockRailway" type="checkbox" ${autoLockRailway ? 'checked' : ''}></label>
    <button id="platformDraw" aria-pressed="${armed}">绘制站台</button>
    <div class="platform-lock-actions"><button id="platformLock">锁定线形</button><button id="platformUnlock">取消锁定</button>${mobile ? '<button id="platformDelete" hidden>删除</button>' : ''}</div>
    <p data-platform-status role="status"></p>`;
    for (const b of root.querySelectorAll('[data-platform-mode]')) b.onclick = () => {
      remember(); mode = b.dataset.platformMode;
      options = { ...PLATFORM_DEFAULTS[mode], ...api.getProject().extensions.platformTool?.[mode] };
      frozenPointer = null; startAnchor = null; manualLength = null; remember(); renderControls(); redraw();
    };
    for (const b of root.querySelectorAll('[data-platform-shape]')) b.onclick = () => {
      options.shape = b.dataset.platformShape; remember(); renderControls(); redraw();
    };
    for (const control of root.querySelectorAll('[data-platform-param]')) control.onchange = () => {
      const v = Number(control.value);
      if (!(v >= Number(control.min) && v <= Number(control.max))) return;
      options[control.dataset.platformParam] = v;
      if (options.maxWidth < options.minWidth) {
        options.maxWidth = options.minWidth;
        const maximum = root.querySelector('[data-platform-param="maxWidth"]');
        if (maximum) maximum.value = options.maxWidth;
      }
      remember(); redraw();
    };
    root.querySelector('#platformAutoLock').onchange = (event) => { autoLock = event.target.checked; remember(); };
    root.querySelector('#platformAutoLockRailway').onchange = (event) => { autoLockRailway = event.target.checked; remember(); };
    const { rows } = autoSimplifyControls({
      id: 'platformAutoSimplify', label: '生成站台时自动简化节点', enabled: autoSimplify,
      project: api.getProject, toggle(value) { autoSimplify = value; remember(); redraw(); },
      changed() { api.dirty(); redraw(); },
    });
    root.querySelector('#platformDraw').before(...rows);
    root.querySelector('#platformDraw').onclick = () => draw(!armed);
    const lock = (value) => {
      const features = api.getSelected().map(api.getFeature).filter(canSelectPlatformObject);
      if (!features.length) return;
      api.edit(() => { for (const f of features) { f.extensions ??= {}; f.extensions.platformLocked = value; } }, value ? '锁定线形' : '取消线形锁定');
      railsKey = ''; redraw();
    };
    root.querySelector('#platformLock').onclick = () => lock(true);
    root.querySelector('#platformUnlock').onclick = () => lock(false);
    if (mobile) root.querySelector('#platformDelete').onclick = () => {
      const selection = api.getSelected();
      const ids = new Set(selection.filter(id => {
        const feature = api.getFeature(id);
        return canSelectPlatformObject(feature) && api.editable(feature);
      }));
      if (!ids.size) return;
      api.edit(() => {
        removeFeatures(api.getProject(), ids);
        api.select?.(selection.filter(id => !ids.has(id)));
      }, '删除所选对象');
      railsKey = '';
      redraw();
    };
  }
  function commit() {
    if (commitKey) return;
    synchronize();
    if (ready !== key) { commitKey = key; return; }
    finish();
  }
  function finish() {
    if (!result || result.blocked) { api.redraw(); return; }
    const preview = result;
    let generated;
    try {
      if (api.edit(() => { generated = applyPlatformPlan(api.getProject(), preview);
        if (autoLock) generated.extensions.platformLocked = true; }, '生成站台')) {
        api.select?.([generated.id]);
        armed = false; frozenPointer = null; result = visibleResult = queuedSolve = null; startAnchor = null; manualLength = null; inputEditing=false;promptAnchor=null;railsKey = ''; key = ready = previewScope = '';
        api.map.style.cursor = ''; renderControls(); prompt.hidden = true;api.map.focus?.({preventScroll:true}); api.redraw(); api.panels();
      }
    } catch (e) { api.notify(e.message); }
  }
  prompt.addEventListener('pointerdown', (e) => {
    if (e.target !== input && mobile) return;
    if (mobile) { e.stopPropagation(); return; }
    e.preventDefault();e.stopPropagation();input.focus({preventScroll:true});input.select();
  });
  prompt.addEventListener('click', (e) => e.stopPropagation());
  input.oninput = () => {
    inputEditing=true;frozenPointer=pointer&&{...pointer};
    sizeRadiusInput(input);
    const value = Number(input.value);
    if (value >= 2 && value <= 5000) {
      manualLength = value; options.length = value; remember(); redraw();
    }
  };
  input.onkeydown = (event) => {
    if (!armed) return;
    event.stopPropagation();
    handleDrawingKey(event);
  };
  function handleDrawingKey(event) {
    const keys = api.shortcuts();
    if (armed && (matchesKey(event, keys.undo) || matchesKey(event, keys.cancel))) {
      event.preventDefault(); cancelDrawing(); return true;
    }
    if (armed && matchesKey(event, keys.finish)) {
      event.preventDefault();
      if (!event.repeat) {
        if (armed && startAnchor) commit();
      }
      return true;
    }
    return false;
  }
  function solveDrag(drag, q) {
    if (drag.project !== api.getProject() || drag.revision !== api.getRevision()) { endDrag(); api.redraw(); return null; }
    if (drag.solvedAt?.x === q.x && drag.solvedAt.y === q.y) return drag.edit;
    drag.solvedAt = { ...q };
    const feature = api.getFeature(drag.id);
    const location = drag.guide(q);
    if (!feature || !location || Math.hypot(q.x - drag.startQ.x, q.y - drag.startQ.y) * api.getScale() < 1) {
      dragClient.cancel(); drag.edit = null; drag.completedAt = drag.solvedAt;
      return null;
    }
    const project = drag.project, revision = drag.revision;
    const complete = edit => {
      if (dragging !== drag) return;
      if (project !== api.getProject() || revision !== api.getRevision()) { endDrag(); api.redraw(); return; }
      drag.edit = edit; drag.completedAt = { ...q };
      if (drag.released && drag.solvedAt.x === q.x && drag.solvedAt.y === q.y) finishDrag(drag);
      else (api.redrawPlatformPreview || api.redraw)();
    };
    dragClient.solve({ context: drag.context, featureId: drag.id,
      edit: { kind: drag.kind, index: drag.index, q, originStation: drag.originStation, location } }, complete,
      () => platformEdit(project, feature, { ...drag, q }, drag.rails));
    return drag.edit;
  }
  function endDrag() {
    const drag = dragging;
    dragging = null;
    dragClient.cancel();
    if (drag && api.map.hasPointerCapture(drag.pointerId)) api.map.releasePointerCapture(drag.pointerId);
    return drag;
  }
  function finishDrag(drag) {
    if (dragging !== drag) return;
    endDrag();
    if (drag.project !== api.getProject() || drag.revision !== api.getRevision()) { api.redraw(); return; }
    const feature = api.getFeature(drag.id);
    selectionClick = true; key = '';
    let committed = false;
    const nodeIds = new Set();
    try {
      if (feature && drag.edit) committed = api.edit(() => withPlatformNodeJournal(api.getProject(), nodeIds,
        () => commitPlatformEdit(api.getProject(), feature, drag.edit)),
        drag.kind === 'body' ? '调整站台等宽段' : drag.kind === 'move' ? '沿铁路移动站台' : '调整站台端点',
        { nodeIds, geometryFeatureIds: api.getProject().features
          .filter(f => isRail(f.category) || f.extensions?.railwayPlatform).map(f => f.id) });
      if (committed && drag.kind === 'body') {
        const data = feature.extensions.railwayPlatform;
        mode = data.mode; options = { ...PLATFORM_DEFAULTS[mode], ...data.options };
        remember(); renderControls();
      }
    } catch (error) { api.notify(error.message); }
    // api.edit already refreshes the scene and inspector with the new
    // revision. A second full render repeated railway reconstruction.
    if (!committed) api.redraw();
  }
  window.addEventListener('pointermove', (e) => {
    if (dragging?.pointerId !== e.pointerId || dragging.released) return;
    if (!(e.buttons & 1)) { endDrag(); api.redraw(); return; }
    e.stopImmediatePropagation();
    pointer = api.coord(e);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (dragging && !dragging.released) { solveDrag(dragging, pointer); (api.redrawPlatformPreview || api.redraw)(); }
    });
  }, true);
  api.map.addEventListener('pointermove', (e) => {
    if (!active || !api.enabled() || commitKey || (mobile && armed && drawingPress !== e.pointerId)) return;
    pointer = api.coord(e);
    if (armed && !frame) frame = requestAnimationFrame(() => { frame = 0; if (!dragging) synchronize(); });
  }, true);
  api.map.addEventListener('pointerdown', (e) => {
    if (!active || !api.enabled() || api.getTool() !== 'select' || e.button !== 0) return;
    const additive = api.additiveSelection(e);
    const handle = e.target.closest?.('[data-platform-end],[data-platform-body],[data-platform-move]');
    if (handle && !armed && !additive && !e.altKey && api.editable(api.getFeature(handle.dataset.platformId))) {
      const id=handle.dataset.platformId||handle.dataset.platformMove,feature=api.getFeature(id),q=api.coord(e);
      const kind=handle.hasAttribute('data-platform-end')?'end':handle.hasAttribute('data-platform-body')?'body':'move';
      const index=Number(kind==='end'?handle.dataset.platformEnd:handle.dataset.platformBody??0);
      const rails = getRails(), guide = feature && platformDragGuide(api.getProject(), feature, rails), origin = guide?.(q);
      if (!origin) return;
      e.preventDefault(); e.stopImmediatePropagation();
      controlSelection = kind === 'move' ? null : { id, kind, index };
      if (dragging) endDrag();
      dragging = { id, kind, index, pointerId: e.pointerId, startQ: q, originStation: origin.baseStation, guide, rails,
        project: api.getProject(), revision: api.getRevision(),
        context: dragPlanningContext(api.getProject(), rails, platformFeatures) };
      dragClient.warm();
      pointer = q;
      api.map.setPointerCapture(e.pointerId);
      api.select?.(kind === 'move' ? [id] : []);
      api.panels();
      api.redraw();
      return;
    }
    controlSelection = null;
    if (!armed) return;
    if (additive || e.altKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (commitKey) return;
    pointer = api.coord(e);
    if (mobile) { drawingPress = e.pointerId; api.map.setPointerCapture(e.pointerId); }
    if (!startAnchor) {
      const pick = platformPick(getRails().filter(r=>api.editable(r.feature)),pointer,mode,Math.max(35,Math.min(90,80/api.getScale())));
      if (pick) { startAnchor = { first:pick.first.id,second:pick.second?.id,station:pick.hit.station,side:pick.side }; manualLength=null; }
      redraw(); return;
    }
    if (mobile) redraw();
    else commit();
  }, true);
  window.addEventListener('pointerup', (e) => {
    if (mobile && drawingPress === e.pointerId) {
      drawingPress = null;
      pointer = api.coord(e);
      redraw();
      e.stopImmediatePropagation();
      return;
    }
    if (dragging?.pointerId !== e.pointerId || e.button !== 0) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const drag = dragging, q = api.coord(e);
    drag.released = true;
    if (api.map.hasPointerCapture(drag.pointerId)) api.map.releasePointerCapture(drag.pointerId);
    solveDrag(drag, q);
    if (drag.completedAt?.x === q.x && drag.completedAt.y === q.y) finishDrag(drag);
  }, true);
  window.addEventListener('pointercancel', (e) => {
    if (drawingPress === e.pointerId) { drawingPress = null; draw(false); return; }
    if (dragging?.pointerId !== e.pointerId) return;
    endDrag(); api.redraw();
  }, true);

  api.map.addEventListener('click', (e) => {
    if (active && api.enabled() && api.getTool() === 'select' && (selectionClick || (armed && !api.additiveSelection(e) && !e.altKey))) {
      selectionClick=false;
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }, true);
  return {
    activate() { active = true; armed = false; startAnchor=null; manualLength=null; load(); pointer = api.getCursor?.(); railsKey = ''; key = ''; selectionClick = false; dragClient.warm(); renderControls(); },
    close() { active = armed = false; result = visibleResult = queuedSolve = null; commitKey = ''; endDrag(); controlSelection=null;startAnchor=null; manualLength=null; prompt.hidden = true; api.map.style.cursor = ''; },
    cancelDrawing,
    beginDrawing() { if (active && !armed) draw(true); },
    render(container) {
      if(load()){startAnchor=null;manualLength=null;result=visibleResult=queuedSolve=null;commitKey='';railsKey='';key='';renderControls();}
      const selected = api.getSelected().map(api.getFeature).filter(canSelectPlatformObject);
      root.querySelector('#platformLock').disabled = root.querySelector('#platformUnlock').disabled = !selected.length;
      if (mobile) root.querySelector('#platformDelete').disabled = !selected.some(api.editable);
      if(root.parentElement!==container)container.append(root); synchronize();
    },
    overlay() {
      if (!active || !api.enabled()) return '';
      const markup = [];
      const rails = getRails(), selectedIds = api.getSelected();
      for (const f of platformFeatures) {
        const data = f.extensions?.railwayPlatform;
        if (!data?.center?.length||!api.editable(f)) continue;
        let points = data.center;
        if (dragging?.id === f.id) {
          const preview=dragging.edit?.surface;
          if(preview){
            points=preview.center;markup.push(`<path d="${d(preview.points)}Z" fill="#6fc49d" fill-opacity=".25" stroke="#2d9c74" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
            for(const c of dragging.edit.changes)for(const ps of previewPaths(c))markup.push(`<path d="${d(ps)}" fill="none" stroke="#258fcd" stroke-width="1.8" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
          }
        }
        const color = platformLocked(f) ? '#d45757' : '#269b70';
        const selected=selectedIds.includes(f.id),fill=(kind,index)=>selected||controlSelection?.id===f.id&&controlSelection.kind===kind&&controlSelection.index===index?color:'none';
        markup.push(`<path data-platform-id="${f.id}" data-platform-move="${f.id}" d="${d(points)}" fill="none" stroke="transparent" stroke-width="10" vector-effect="non-scaling-stroke" pointer-events="stroke" style="cursor:grab"/>`);
        markup.push(`<path data-platform-center="${f.id}" d="${d(points)}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        if (!handleCache.has(f.id)) handleCache.set(f.id, platformBodyHandles(api.getProject(), f, rails));
        const handles=dragging?.id===f.id&&dragging.edit?.handles||handleCache.get(f.id);
        const ends=[points[0],points.at(-1)],same=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)*api.getScale()<1;
        for (const [i, p] of ends.entries())if(!handles.some(q=>same(p,q)))markup.push(`<circle data-platform-id="${f.id}" data-platform-end="${i}" cx="${p.x}" cy="${p.y}" r="${5 / api.getScale()}" fill="${fill('end',i)}" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke" pointer-events="all" style="cursor:move"/>`);
        for(const[i,p]of handles.entries()){
          const end=ends.findIndex(q=>same(p,q)),size=8/api.getScale();markup.push(`<rect data-platform-id="${f.id}" data-platform-body="${i}" ${end>=0?`data-platform-end="${end}"`:''} x="${p.x-size/2}" y="${p.y-size/2}" width="${size}" height="${size}" fill="${fill(end>=0?'end':'body',end>=0?end:i)}" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke" pointer-events="all" style="cursor:move"/>`);
        }
      }
      if (armed && visibleResult?.points) {
        markup.push(`<path data-platform-preview d="${d(visibleResult.points)}Z" fill="#77bd9a" fill-opacity=".5" stroke="#198d67" stroke-width="1.5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        for (const c of visibleResult.changes)for(const ps of previewPaths(c))markup.push(`<path data-platform-track-preview d="${d(ps)}" fill="none" stroke="#258fcd" stroke-width="1.8" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
      }
      return `<g data-platform-overlay>${markup.join('')}</g>`;
    },
    handleKey(event) {
      const keys = api.shortcuts();
      for (const [key, id] of [['railwayLock', 'platformLock'], ['railwayUnlock', 'platformUnlock']]) {
        if (matchesKey(event, keys[key])) { event.preventDefault(); root.querySelector('#' + id)?.click(); return true; }
      }
      return handleDrawingKey(event);
    },
  };
}
