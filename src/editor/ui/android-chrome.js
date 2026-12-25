import { editorToolIcon } from './tool-toolbar.js';
import { locale } from './i18n.js';

const sharedIcons = {
  add: 'touchAddSelection', draw: 'draw', engineering: 'engineering', box: 'box',
  more: 'more', undo: 'undo', redo: 'redo', finish: 'finish', close: 'cancel',
  copy: 'copy', cut: 'cut', paste: 'paste', trash: 'deleteFeature', layers: 'changeLayer',
  up: 'raiseLevel', down: 'lowerLevel', measure: 'measure',
  lockDirection: 'lockDirection', snapOff: 'snapOff', insert: 'insert',
  reverse: 'reverse', connect: 'connect', disconnect: 'disconnect', deleteNodeTool: 'deleteNodeTool',
  guideTransition: 'guideTransition', guidePath: 'guidePath',
};

const paths = {
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m3 17 5-4 4 3 4-5 5 5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  settings: '<path d="M10 3h4l.5 2.5 1.8 1 2.4-.8 2 3.4-2 1.7v2.4l2 1.7-2 3.4-2.4-.8-1.8 1L14 21h-4l-.5-2.5-1.8-1-2.4.8-2-3.4 2-1.7v-2.4l-2-1.7 2-3.4 2.4.8 1.8-1z"/><circle cx="12" cy="12" r="2.8"/>',
  preview: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.7"/>',
  ink: '<path d="M3 19c3 0 2-8 5-8 2 0 1 6 3 6 1.7 0 2.5-2 3-4m-1 1 1-4 6-6 2 2-6 6-3 2Z"/>',
  back: '<path d="m11 5-7 7 7 7M4 12h16"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  edit: '<path d="m4 4 13 9-6 1-3 6-4-16Z"/><path d="M18 3v7m-3.5-3.5h7"/>',
  road: '<path d="M5 21V9h14m0-6H3m9 18V9m5 12v-7h4M7 6h3m3 0h3"/>',
  sideRangeAdd: '<path d="M5 3v18m4-18v18m4-16v2m0 3v4m0 3v2m6-10v6m-3-3h6"/>',
  sideRangeClear: '<path d="M5 3v18m4-18v18m4-16v2m0 3v4m0 3v2m3-7h6"/>',
  rail: '<rect x="5" y="2" width="14" height="15" rx="3"/><path d="M5 10h14M8 21l2-4m6 4-2-4m-6-3h1m6 0h1"/>',
  new: '<path d="M5 3h10l4 4v14H5z M15 3v5h4m-7 3v6m-3-3h6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.3" ry="9"/><path d="M3 12h18"/>',
  open: '<path d="M3 19V5h7l2 3h7v3M3 19l4-8h14l-4 8Z"/>',
  save: '<path d="M4 3h13l3 3v15H4Z M8 3v6h8V3M8 21v-7h8v7"/>',
  import: '<path d="M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5"/>',
  export: '<path d="M4 15v5h16v-5M12 15V3m-5 5 5-5 5 5"/>',
  terrain: '<path d="m2 19 8-13 5 7 3-4 4 10H2zm6-10 2 3 2-2"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
  labels: '<path d="M4 18 9 5l5 13M6 14h6m4 4v-6h4v6h-4"/>',
  rename: '<path d="m2.5 19 5.6-14 5.6 14m-9.6-4h8m9.9-2v6"/><ellipse cx="18.8" cy="16" rx="3.2" ry="3"/>',
  properties: '<path d="M5 5h14M5 12h14M5 19h14M9 3v4m6 3v4m-5 3v4"/>',
  adminRelations: '<path d="m3 8 8-5 9 4 1 11-10 3-8-5zM3 8l8 4 9-5m-9 5v9"/><circle cx="11" cy="12" r="2" fill="currentColor"/>',
  adminDraw: '<path d="M3 4h11m6 8v8H3V4m9 11 1-4 6-6 3 3-6 6z"/>',
  landFill: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M10 3v18m0-10h11M5.5 7h2m-2 9h2m6-9h4m-4 9h4"/>',
  buildingFill: '<path d="M2 21h20M3 21V11h5v10m0 0V3h8v18m0 0V8h5v13M11 7h2m-2 4h2m-2 4h2m5-3h1m-1 4h1"/>',
  ratio: '<path d="m10 14 4-4m-6 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/>',
  rotate: '<path d="M21 4v6h-6m6 0A8 8 0 1 0 20 17"/>',
  flipX: '<path d="M3 12h18m-4-4 4 4-4 4M7 8l-4 4 4 4"/>',
  flipY: '<path d="M12 3v18m-4-4 4 4 4-4M8 7l4-4 4 4"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2m-3.5 9v3"/>',
  crop: '<path d="M6 2v16h16M2 6h16v16"/>',
  scatter: '<circle cx="6" cy="6" r="2"/><circle cx="17" cy="8" r="2"/><circle cx="9" cy="17" r="2"/><circle cx="19" cy="18" r="2"/>',
  refresh: '<path d="M20 10a8 8 0 1 0 .1 5M20 4v6h-6"/>',
  check: '<path d="m3 12 5 5L21 4M16 17h5m-2.5-2.5v5"/>',
};

export function androidIcon(name) {
  if (sharedIcons[name]) return editorToolIcon(sharedIcons[name]);
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}

export function androidButton(id, label, icon, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.setAttribute('aria-label', label);
  button.innerHTML = androidIcon(icon);
  if (icon === 'finish' || icon === 'close') button.dataset.androidAction = icon;
  if (action) button.onclick = action;
  return button;
}

const compactOptions = {
  mode: {
    block: ['街区', 'Block'], land: ['用地', 'Land'], draw: ['绘面', 'Area'],
    line: ['绘线', 'Line'], single: ['单体', 'Single'],
  },
  style: {
    japan: ['日式', 'Japan'], europe: ['欧式', 'Europe'], 'north-america': ['北美', 'N. Am.'],
    china: ['中式', 'China'], 'global-mixed-residential': ['综合', 'Mixed'],
    'global-commercial': ['商业', 'Comm.'], 'global-office': ['办公', 'Office'],
    'global-industrial': ['工业', 'Ind.'],
  },
};

function updateCompactSelect(input) {
  const parent = input.closest('label');
  const choices = input.hasAttribute('data-fill-mode') ? compactOptions.mode
    : input.hasAttribute('data-fill-style') ? compactOptions.style : null;
  const text = choices?.[input.value]?.[locale().startsWith('en') ? 1 : 0] ??
    input.selectedOptions[0]?.textContent ?? '';
  parent.dataset.androidSummary = text;
}

function configureCompactTool(panel) {
  const tool = panel.dataset.panel;
  let selectors = '.button-row';
  let labelFields;
  let buttonRowFields;
  if (tool === 'junction') {
    labelFields = 'input[type=range]';
  } else if (tool === 'railway') {
    selectors = '.railway-side-options, .platform-mode-controls, .platform-shape-controls, #railwayLayoutApply, #platformDraw';
    labelFields = '#railwaySpacing, #railwayCount, #turnoutNumber, #turnoutRadius, [data-platform-param=width], [data-platform-param=maxWidth]';
  } else if (tool === 'fill') {
    selectors = '.fill-subtabs, [data-fill-draw]';
    labelFields = '[data-fill-layer], [data-fill-mode], [data-fill-style], [data-scatter-category], [data-scatter-range]';
    buttonRowFields = '[data-fill-draw], [data-fill-regenerate]';
  } else if (panel.matches('.geometry-tool-form')) {
    selectors = '.geometry-tool-fields, .button-row';
  }
  const controls = [...panel.querySelectorAll(`${selectors}, label, .button-row`)].filter(control =>
    control.matches(selectors) ||
    (labelFields && control.matches('label') && control.querySelector(labelFields)) ||
    (buttonRowFields && control.matches('.button-row') && control.querySelector(buttonRowFields)));
  for (const control of controls) {
    control.dataset.androidCompact = '';
    if (control.matches('label')) {
      const input = control.querySelector('input,select');
      if (!input.hasAttribute('aria-label'))
        input.setAttribute('aria-label', control.querySelector('span')?.textContent || control.firstChild?.textContent.trim());
      if (input.type === 'number' && !input.placeholder) input.placeholder = '—';
      if (input.matches('#turnoutNumber, [data-fill-mode], [data-fill-style]')) {
        if (!control.hasAttribute('data-android-summary'))
          input.addEventListener('change', () => updateCompactSelect(input));
        updateCompactSelect(input);
      }
    }
  }
  if (tool === 'railway') {
    const number = panel.querySelector('#turnoutNumber')?.closest('label');
    const radius = panel.querySelector('#turnoutRadius')?.closest('label');
    if (number && radius?.nextElementSibling === number) radius.before(number);
  }
  const icons = [
    ['[data-fill-type=land]', 'landFill'], ['[data-fill-type=building]', 'buildingFill'], ['[data-fill-type=scatter]', 'scatter'],
    ['[data-fill-draw], #platformDraw', 'draw'], ['[data-fill-regenerate]', 'refresh'],
    ['#platformLock', 'lock'], ['#platformUnlock', 'unlock'],
    ['#turnoutReverse', 'reverse'], ['button.primary, button[type=submit], #railwayLayoutApply', 'finish'],
    ['.button-row button[type=button]:first-child', 'close'],
  ];
  if (tool === 'junction') icons.push(['.button-row button:last-child', 'close']);
  for (const [selector, icon] of icons)
    for (const button of panel.querySelectorAll(selector)) {
      if (button.dataset.compactIcon || button.querySelector('svg')) continue;
      const label = document.createElement('span');
      label.className = 'android-compact-caption';
      label.textContent = button.textContent.trim();
      button.setAttribute('aria-label', label.textContent);
      button.dataset.compactIcon = icon;
      button.replaceChildren(label);
      button.insertAdjacentHTML('beforeend', sharedIcons[icon] || paths[icon] ? androidIcon(icon) : editorToolIcon(icon));
    }
}

export function androidToolSettingsDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'android-tool-settings';
  dialog.setAttribute('aria-label', '高级设置');
  const content = document.createElement('div');
  content.className = 'android-tool-settings-body';
  dialog.append(content);
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientY < rect.top || event.clientY > rect.bottom);
  };
  let backdropPress = false;
  dialog.addEventListener('pointerdown', event => { backdropPress = outside(event); });
  dialog.addEventListener('click', event => {
    if (!backdropPress || !outside(event)) return;
    dialog.close();
  });
  return { dialog, content };
}

export function installAndroidToolOptions(viewport, engineeringBar, closeTool, runEngineeringAction) {
  const dock = document.createElement('section');
  dock.className = 'android-tool-options android-floating-tools';
  dock.setAttribute('role', 'toolbar');
  dock.hidden = true;
  const { dialog, content } = androidToolSettingsDialog();
  const settings = androidButton('androidToolSettings', '高级设置', 'settings', () => {
    if (!panel) return;
    content.replaceChildren(panel);
    dock.hidden = true;
    dialog.showModal();
    settings.setAttribute('aria-expanded', 'true');
  });
  settings.setAttribute('aria-haspopup', 'dialog');
  settings.setAttribute('aria-expanded', 'false');
  const collapse = androidButton('androidToolCollapse', '收起工具栏', 'chevron', closeTool);
  const engineeringSelection = document.createElement('div');
  engineeringSelection.id = 'androidEngineeringSelection';
  engineeringSelection.className = 'android-floating-tools android-engineering-selection';
  engineeringSelection.setAttribute('role', 'toolbar');
  engineeringSelection.setAttribute('aria-label', '编辑参考元素');
  engineeringSelection.hidden = true;
  const selectionAction = (id, label, icon, action) => {
    const button = androidButton('androidEngineering' + id, label, icon, () => runEngineeringAction(action));
    if (action === 'transition' || action === 'path') {
      const caption = document.createElement('span');
      caption.textContent = label;
      button.append(caption);
      button.classList.add('android-floating-action-label');
    }
    engineeringSelection.append(button);
    return button;
  };
  const engineeringCopy = selectionAction('Copy', '复制', 'copy', 'copy');
  const engineeringCut = selectionAction('Cut', '剪切', 'cut', 'cut');
  const engineeringDelete = selectionAction('Delete', '删除', 'trash', 'deleteFeature');
  const engineeringTransition = selectionAction('Transition', '缓和曲线', 'guideTransition', 'transition');
  const engineeringPath = selectionAction('Path', '生成路径', 'guidePath', 'path');
  engineeringPath.querySelector('svg').insertAdjacentHTML('beforeend', '<path d="m15 17 3 3 5-5"/>');
  viewport.append(engineeringSelection);
  const lockDock = document.createElement('div');
  lockDock.className = 'android-floating-tools android-railway-preview android-platform-lock-dock';
  lockDock.hidden = true;
  viewport.append(dock, dialog, lockDock);
  let panel, identity = '', oldScroll = 0;
  const observer = new MutationObserver(() => {
    if (panel && panel.dataset.panel !== 'engineering') {
      configureCompactTool(panel);
      mountPlatformLocks();
    }
  });
  function mountPlatformLocks() {
    const lock = panel?.querySelector('#platformLock');
    const unlock = panel?.querySelector('#platformUnlock');
    lockDock.hidden = !lock || !unlock || lock.disabled || dialog.open || panel.hasAttribute('data-platform-drawing');
    if (!lockDock.hidden && !lockDock.childElementCount) {
      const remove = androidButton('androidPlatformDelete', '删除', 'trash', () => panel?.querySelector('#platformDelete')?.click());
      lockDock.append(androidButton('androidPlatformLock', '锁定线形', 'lock', () => panel?.querySelector('#platformLock')?.click()),
        androidButton('androidPlatformUnlock', '取消锁定', 'unlock', () => panel?.querySelector('#platformUnlock')?.click()), remove);
    }
    const remove = lockDock.querySelector('#androidPlatformDelete');
    if (remove) remove.disabled = panel?.querySelector('#platformDelete')?.disabled ?? true;
  }
  function place() {
    const engineering = panel?.dataset.panel === 'engineering';
    if (engineering) engineeringBar.querySelector('.engineering-actions').insertBefore(settings, engineeringBar.querySelector('#engineeringCancel'));
    else if (panel && !dialog.open) {
      const dense = panel.dataset.panel === 'fill' || !!panel.querySelector('#turnoutNumber');
      dock.classList.toggle('android-dense-options', dense);
      const canCollapse = dense || panel.matches('.railway-platform');
      dock.replaceChildren(panel, settings, ...(canCollapse ? [collapse] : []));
    }
    dock.hidden = !panel || engineering || dialog.open;
    viewport.classList.toggle('android-options-visible', engineering ? !engineeringBar.hidden : !dock.hidden);
    mountPlatformLocks();
    settings.hidden = !panel || panel.id === 'simplifyDialog' || !!panel.querySelector('#railwayLayoutApply');
  }
  dialog.addEventListener('close', () => {
    settings.setAttribute('aria-expanded', 'false');
    place();
  });
  return {
    updateEngineeringSelection({ visible, copy, cut, remove, transition, path }) {
      engineeringSelection.hidden = !visible;
      engineeringCopy.disabled = !copy;
      engineeringCut.disabled = !cut;
      engineeringDelete.disabled = !remove;
      engineeringTransition.disabled = !transition;
      engineeringPath.disabled = !path;
    },
    begin() {
      oldScroll = content.scrollTop;
      observer.disconnect();
      panel = null;
      dock.hidden = true;
      viewport.classList.remove('android-options-visible');
      dock.replaceChildren();
      lockDock.hidden = true;
      lockDock.replaceChildren();
      content.replaceChildren();
      settings.hidden = true;
      queueMicrotask(() => { if (!panel && dialog.open) dialog.close(); });
    },
    mount(container) {
      const active = Array.from(container.children).find((child) =>
        child.matches('[data-panel=engineering], [data-panel=railway], [data-panel=fill], [data-panel=junction], [data-panel=side-range], .geometry-tool-form'));
      if (!active) return;
      const key = active.dataset.panel || active.id;
      const title = active.querySelector('h3')?.textContent || ({ fill: '填充', 'side-range': '辅路区段' })[key] || '工具';
      const nextIdentity = key + ':' + title;
      if (identity !== nextIdentity) {
        identity = nextIdentity;
        if (dialog.open) dialog.close();
        oldScroll = 0;
      }
      dock.setAttribute('aria-label', title);
      dock.dataset.toolOptions = key;
      panel = active;
      panel.classList.add('android-option-content');
      if (key !== 'engineering') {
        configureCompactTool(panel);
        observer.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-platform-drawing'] });
      }
      place();
      if (dialog.open) {
        content.replaceChildren(panel);
        content.scrollTop = oldScroll;
      } else if (key === 'engineering') {
        content.replaceChildren(panel);
      }
    },
  };
}

export function installAndroidToolbar(bar, { run, closeDrawers, closeActiveTool, draw, add, back }) {
  const get = selector => document.querySelector(selector);
  const viewport = get('#viewport');
  const parked = document.createElement('div');
  parked.className = 'android-parked-tools';
  parked.hidden = true;
  parked.append(...bar.children);
  bar.append(parked);
  const primary = document.createElement('div');
  primary.className = 'android-primary-tools';
  primary.setAttribute('role', 'toolbar');
  primary.setAttribute('aria-label', '地图工具');
  const top = document.createElement('div');
  top.className = 'android-map-actions android-floating-tools';
  const home = androidButton('androidHomeBack', '返回首页', 'back', back);
  home.className = 'android-home-back android-floating-tools';

  let activePopup = null;
  const close = () => {
    if (!activePopup) return false;
    activePopup.panel.hidden = true;
    activePopup.panel.removeAttribute('data-mobile-open');
    activePopup.trigger.setAttribute('aria-expanded', 'false');
    viewport.classList.remove('android-tool-sheet-open');
    activePopup = null;
    return true;
  };
  function togglePanel(trigger, panel) {
    if (activePopup?.panel === panel) return close();
    close();
    if (panel.classList.contains('android-tool-sheet')) closeDrawers();
    panel.hidden = false;
    panel.dataset.mobileOpen = '';
    if (panel.classList.contains('android-tool-sheet')) {
      viewport.classList.add('android-tool-sheet-open');
      const viewportBounds = viewport.getBoundingClientRect();
      const bounds = trigger.getBoundingClientRect();
      const half = panel.offsetWidth / 2;
      const x = bounds.left + bounds.width / 2 - viewportBounds.left;
      panel.style.left = Math.max(half + 6, Math.min(viewportBounds.width - half - 6, x)) + 'px';
    }
    trigger.setAttribute('aria-expanded', 'true');
    activePopup = { trigger, panel };
  }
  const drawButton = get('[data-tool=draw]');
  drawButton.onclick = draw;
  primary.append(drawButton);
  for (const [key, title, selectors] of [
    ['road', '道路工具', ['[data-road-tool=road-join]', '[data-road-tool=road-connector]', '[data-road-tool=road-roundabout]', '[data-road-tool=road-interchange]']],
    ['rail', '铁路工具', ['#parallelRailwayTool', '#turnoutRailwayTool', '#platformRailwayTool']],
  ]) {
    const trigger = androidButton('androidGroup-' + key, title, key);
    const panel = document.createElement('div');
    panel.className = 'android-tool-sheet android-floating-tools';
    panel.id = 'androidToolSheet-' + key;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', panel.id);
    trigger.onclick = () => {
      if (activePopup?.panel !== panel) closeActiveTool();
      togglePanel(trigger, panel);
    };
    for (const selector of selectors) {
      const control = get(selector);
      const text = document.createElement('span');
      text.textContent = control.getAttribute('aria-label');
      control.append(text);
      panel.append(control);
      control.addEventListener('click', () => {
        close();
      });
    }
    installGroupGesture(trigger, panel, () => {
      if (activePopup?.panel !== panel) { closeActiveTool(); togglePanel(trigger, panel); }
    }, close);
    primary.append(trigger);
    viewport.append(panel);
  }
  for (const selector of ['#engineeringTool', '#sketchTool', '#fillTool']) {
    const control = get(selector);
    primary.append(control);
    control.addEventListener('click', closeDrawers);
  }
  const end = document.createElement('div');
  end.className = 'android-tool-end';
  const addButton = androidButton('androidAddSelection', '追加选择', 'add', add);
  end.append(addButton, get('#orthogonalTool'), get('#snapToolbar'));
  primary.append(end);
  bar.append(primary);
  viewport.after(bar);
  let wasPlanetWorkspace = false;
  const setPlanetTools = (panel, expanded) => {
    if (!panel) return;
    panel.toggleAttribute('data-mobile-open', expanded);
    panel.hidden = !expanded;
    planet.setAttribute('aria-expanded', String(expanded));
  };
  const planet = androidButton('androidPlanetTools', '星球工具', 'globe', () => {
    const panel = get('.planet-toolbar');
    setPlanetTools(panel, !panel?.hasAttribute('data-mobile-open'));
  });
  planet.hidden = true;
  planet.setAttribute('aria-expanded', 'false');
  const divider = document.createElement('span');
  divider.className = 'android-tool-divider';
  top.append(planet,
    androidButton('androidImportAsset', '导入素材', 'import', () => run('import')),
    androidButton('androidExportProject', '导出存档', 'export', () => run('saveAs')),
    androidButton('androidExportImage', '导出图片', 'image', () => run('export')),
    androidButton('androidProjectSettings', '项目设置', 'settings', () => run('projectSettings')),
    divider, get('#undo'), get('#redo'));
  viewport.append(home, top);
  document.addEventListener('pointerdown', event => {
    if (activePopup && !activePopup.panel.contains(event.target) && !activePopup.trigger.contains(event.target) &&
        !(activePopup.trigger === planet && event.target.closest('.planet-prompt-actions')))
      close();
  }, true);
  return {
    close,
    update({ drawing, additive, planet: planetWorkspace }) {
      drawButton.setAttribute('aria-pressed', String(drawing));
      addButton.setAttribute('aria-pressed', String(additive));
      planet.hidden = !planetWorkspace;
      if (planetWorkspace !== wasPlanetWorkspace) {
        wasPlanetWorkspace = planetWorkspace;
        setPlanetTools(get('.planet-toolbar'), planetWorkspace);
      }
    },
  };
}

function installGroupGesture(trigger, panel, open, close) {
  let press, timer, suppressUntil = 0;
  const candidateAt = event => {
    const candidate = document.elementFromPoint(event.clientX, event.clientY)?.closest('button');
    return panel.contains(candidate) && !candidate.disabled ? candidate : null;
  };
  trigger.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.isPrimary) return;
    press = { id: event.pointerId, y: event.clientY, opened: false };
    trigger.setPointerCapture(event.pointerId);
    timer = setTimeout(() => {
      if (!press) return;
      press.opened = true;
      open();
    }, 260);
  });
  trigger.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId) return;
    if (press.y - event.clientY > 9 && !press.opened) {
      clearTimeout(timer);
      press.opened = true;
      open();
    }
    if (!press.opened) return;
    panel.querySelector('.android-slide-target')?.classList.remove('android-slide-target');
    candidateAt(event)?.classList.add('android-slide-target');
  });
  const finish = event => {
    if (press?.id !== event.pointerId) return;
    clearTimeout(timer);
    panel.querySelector('.android-slide-target')?.classList.remove('android-slide-target');
    if (press.opened) {
      suppressUntil = performance.now() + 250;
      if (event.type === 'pointercancel') close();
      else candidateAt(event)?.click();
    }
    press = null;
  };
  trigger.addEventListener('pointerup', finish);
  trigger.addEventListener('pointercancel', finish);
  trigger.addEventListener('click', event => {
    if (performance.now() < suppressUntil && event.detail) event.stopImmediatePropagation();
  }, true);
}
export function installAndroidSelectPicker() {
  const enabledSelect = target => target.closest?.('select:not([disabled]):not([multiple])');
  // Keep the native form control for validation, keyboard navigation and the
  // existing input/change handlers. Touch opens the same in-app picker even
  // on WebViews without CSS customizable-select support.
  function pick(select, event) {
    if (document.getElementById('androidOptionPicker')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const dialog = document.createElement('dialog');
    dialog.id = 'androidOptionPicker';
    dialog.className = 'android-option-picker';
    const heading = document.createElement('header');
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.querySelector('span')?.textContent;
    heading.textContent = label?.trim() || '选择选项';
    const close = androidButton('androidOptionCancel', '取消', 'close', () => dialog.close());
    heading.append(close);
    const items = document.createElement('div');
    items.className = 'android-option-list';
    items.setAttribute('role', 'listbox');
    for (const [index, option] of Array.from(select.options).entries()) {
      if (option.hidden) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.disabled = option.disabled || !!option.closest('optgroup:disabled');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === select.selectedIndex));
      const caption = document.createElement('span');
      caption.textContent = option.label;
      row.append(caption);
      if (index === select.selectedIndex) row.insertAdjacentHTML('beforeend', androidIcon('finish'));
      row.onclick = () => {
        dialog.close();
        if (select.selectedIndex === index) return;
        select.selectedIndex = index;
        for (const type of ['input','change']) select.dispatchEvent(new Event(type, { bubbles: true }));
      };
      items.append(row);
    }
    dialog.append(heading, items);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    document.body.append(dialog);
    dialog.showModal();
    items.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }
  document.addEventListener('mousedown', event => {
    if (enabledSelect(event.target)) event.preventDefault();
  }, true);
  document.addEventListener('click', event => {
    const select = enabledSelect(event.target);
    if (select) pick(select, event);
  }, true);
  document.addEventListener('keydown', event => {
    const select = enabledSelect(event.target);
    if (select && ['Enter', ' '].includes(event.key)) pick(select, event);
  }, true);
}
