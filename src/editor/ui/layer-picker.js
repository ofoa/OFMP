import { categories, projectCategories, category } from '../model/model.js';
import { isCircleCategory } from '../model/project-catalog.js';
import { settings } from '../state/settings.js';
import { keyName, matchesKey, matchesKeyRelease } from '../input/bindings.js';
import { matchesLayerSearch } from './layer-search.js';
import { isTextCategory } from '../model/catalog.js';
import { COMMAND_SHORTCUTS } from '../input/command-shortcuts.js';

import { drawingGroups, groupName, GROUP_ORDER } from './layer-groups.js';
export { drawingGroups };
export const layerIcon = (c) =>
  isTextCategory(c.id) ? 'T' : c.geometry === 'point' ? '●' : c.geometry === 'polygon' ? '⬡' : '⌁';
export function orderedLayers(project, group) {
  const order = project.extensions?.layerOrder?.[group] || [];
  const rank = new Map(order.map((id, i) => [id, i]));
  const defaults = projectCategories(project).filter((c) => c.group === group && !c.legacy && !c.internal);
  const defaultRank = new Map(defaults.map((c, index) => [c.id, index]));
  return defaults.sort((a, b) => {
    const ar = rank.get(a.id),
      br = rank.get(b.id);
    if (ar !== undefined || br !== undefined)
      return (ar ?? 100000 + defaultRank.get(a.id)) - (br ?? 100000 + defaultRank.get(b.id));
    return defaultRank.get(a.id) - defaultRank.get(b.id);
  });
}
export function swapLayerIndex(project, id, number) {
  const group = category(id, project).group;
  const order = orderedLayers(project, group).map((c) => c.id);
  const from = order.indexOf(id),
    to = Math.max(0, Math.min(order.length - 1, Math.round(number) - 1));
  if (from < 0 || !Number.isFinite(to)) return;
  [order[from], order[to]] = [order[to], order[from]];
  project.extensions.layerOrder ??= {};
  project.extensions.layerOrder[group] = order;
}
export function layerNumberFromTiming(previous, digit, now, count) {
  const gap = now - (previous?.time ?? -Infinity);
  const continuing = previous && gap < 900 && (previous.gap === null || gap <= previous.gap * 1.25);
  const digits = continuing ? `${previous.digits ?? previous.digit ?? ''}${digit}` : digit;
  const candidates = [digits, digits.slice(-2), digit]
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0 && value <= count);
  const number = candidates[0] ?? Number(digit);
  return { number, digit, digits, time: now, gap: Number.isFinite(gap) ? gap : null };
}
export function installLayerPicker({
  map,
  getProject,
  getActive,
  choose,
  draw,
  paste = () => {},
  hasSelection = () => false,
  restyle = () => {},
  isInteracting = () => false,
  ownsModifier = () => false,
  isBlocked = () => false,
  ownsDrawing = () => false,
  isSelectionOnly = () => false,
  canContinue = () => false,
  preview = () => {},
  onModeChange = () => {},
  getSearchQuery = () => '',
  onConfirm = () => {},
  onClose = () => {},
  canChoose = () => true,
}) {
  let panel = null,
    group = '',
    index = 0,
    panelNumber = null,
    styling = false,
    fixedStyle = false;
  let pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  let directNumber = null;
  let restyleModifierChord = false;
  const last = {};
  function list() {
    const items = orderedLayers(getProject(), group);
    const query = String(getSearchQuery() || '').trim();
    return query ? items.filter((item) => matchesLayerSearch(item, query, settings(getProject()))) : items;
  }
  function close() {
    if (!panel) return;
    panel?.remove();
    panel = null;
    document.body.classList.remove('picking-layer', 'restyling-layer');
    styling = false;
    fixedStyle = false;
    panelNumber = null;
    preview(null, pointer);
    onModeChange(null);
    onClose();
  }
  function confirm(item = list()[index]) {
    if (!item || !canChoose(item,styling)) return false;
    last[item.group] = item.id;
    const changeStyle = styling;
    const selectionOnly = isSelectionOnly();
    close();
    if (changeStyle) restyle(item.id);
    else {
      choose(item.id);
      if (!selectionOnly) draw(item);
    }
    onConfirm(item, changeStyle);
    return true;
  }
  function render() {
    onModeChange(styling ? 'style' : 'draw');
    const items = list();
    if (index >= items.length) index = Math.max(0, items.length - 1);
    const rows = Math.max(5, Math.min(21, settings(getProject()).pickerRows || 7));
    const start = Math.max(0, Math.min(index - Math.floor(rows / 2), items.length - rows));
    const end = Math.min(items.length, start + rows);
    panel.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = '没有匹配的图层';
      panel.append(empty);
      position();
      preview(null, pointer);
      return;
    }
    let target = panel;
    if(styling && fixedStyle) {
      const categories=document.createElement('div');categories.className='layer-picker-categories';
      for(const name of [...new Set(projectCategories(getProject()).filter(c=>!c.legacy&&!c.internal).map(c=>c.group))].sort((a,b)=>GROUP_ORDER.indexOf(a)-GROUP_ORDER.indexOf(b))) {
        const button=document.createElement('button');button.textContent=groupName(name);button.classList.toggle('current',name===group);
        button.onpointerdown=e=>{e.preventDefault();e.stopPropagation();group=name;index=0;render();};categories.append(button);
      }
      target=document.createElement('div');target.className='layer-picker-layers';panel.append(categories,target);
    }
    for (let i = Math.max(0, start - 1); i < Math.min(items.length, end + 1); i++) {
      const button = document.createElement('button');
      button.className = 'picker-row' + (i === index ? ' current' : '') + (i % 2 ? ' alternate' : '');
      button.dataset.pickerCategory = items[i].id;
      button.disabled=!canChoose(items[i],styling);
      const icon = document.createElement('span');
      icon.textContent = layerIcon(items[i]);
      const name = document.createElement('span');
      name.textContent = items[i].name;
      const number = document.createElement('small');
      number.textContent = i + 1;
      button.append(icon, name, number);
      if (i < start || i >= end) {
        // Clip a full-height neighbouring row; never compress its text.
        const peek = document.createElement('div');
        peek.className = 'picker-peek ' + (i < start ? 'before' : 'after');
        peek.append(button);
        target.append(peek);
      } else {
        target.append(button);
      }
    }
    position();
    preview(styling ? null : items[index], pointer);
  }
  function position() {
    const box = panel.getBoundingClientRect();
    if(styling&&fixedStyle){const canvas=map.getBoundingClientRect();panel.style.left=Math.max(8,canvas.left+16)+'px';panel.style.top=Math.max(8,Math.min(canvas.top+24,innerHeight-box.height-8))+'px';return;}
    panel.style.left = Math.max(8, Math.min(pointer.x, innerWidth - box.width - 8)) + 'px';
    panel.style.top =
      Math.max(8, pointer.y + box.height + 20 > innerHeight ? pointer.y - box.height - 12 : pointer.y + 16) + 'px';
  }
  function open(nextGroup) {
    const activeCategory =
      category(getActive()) || categories.find((item) => item.geometry === 'line') || categories[0];
    if (!activeCategory) return;
    nextGroup ||= activeCategory.group;
    group = nextGroup;
    if (!list().length) return;
    panelNumber = null;
    const active = category(getActive());
    index = Math.max(
      0,
      list().findIndex((c) => c.id === (active.group === group ? active.id : last[group])),
    );
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'layer-picker';
      panel.classList.toggle('fixed-restyle',styling&&fixedStyle);
      panel.setAttribute('aria-label', styling ? '更改图层' : '选择绘制图层');
      document.body.append(panel);
      document.body.classList.add(styling ? 'restyling-layer' : 'picking-layer');
      panel.addEventListener(
        'wheel',
        (event) => {
          event.preventDefault();
          index = Math.max(0, Math.min(list().length - 1, index + Math.sign(event.deltaY)));
          panelNumber = null;
          render();
        },
        { passive: false },
      );
    }
    render();
  }
  function refresh() {
    if (!panel) return;
    render();
  }
  function handleSearchKey(event) {
    if (!panel) return false;
    const config = settings(getProject());
    const shortcuts = config.shortcuts;
    if (matchesKey(event, shortcuts.confirmLayer)) {
      confirm();
      return true;
    }
    if (matchesKey(event, shortcuts.cancel)) {
      close();
      return true;
    }
    if (matchesKey(event, shortcuts.previousChoice) || matchesKey(event, shortcuts.nextChoice)) {
      const items = list();
      if (!items.length) return true;
      index = Math.max(0, Math.min(items.length - 1, index + (matchesKey(event, shortcuts.nextChoice) ? 1 : -1)));
      panelNumber = null;
      render();
      return true;
    }
    return false;
  }
  window.addEventListener('pointermove', (e) => {
    // Keep the anchor at the map pointer. Updating it while the pointer is
    // over the chooser makes a panel near the viewport edge flip above/below
    // itself and leaves clipped rows separated by gaps.
    // The chooser is a pointer-transparent HUD, so its rows are never the
    // pointer event target. Test its screen bounds rather than event.target.
    const box = panel?.getBoundingClientRect();
    const overPanel = box && e.clientX >= box.left && e.clientX <= box.right &&
      e.clientY >= box.top && e.clientY <= box.bottom;
    if (!overPanel) pointer = { x: e.clientX, y: e.clientY };
    if (panel) {
      position();
      preview(styling ? null : list()[index], pointer);
    }
  });
  window.addEventListener('keyup', () => {
    if (panel) preview(styling ? null : list()[index], pointer);
  });
  window.addEventListener('keyup', (event) => {
    const config = settings(getProject()), binding = config.shortcuts.restyle;
    const parts = String(binding || '').toLowerCase().split('+');
    const releaseKey = parts.at(-1), key = keyName(event.key);
    const modifierParts = parts.filter((part) => ['ctrl', 'shift', 'alt'].includes(part));
    const usedAsChord = restyleModifierChord;
    if (key === releaseKey || (usedAsChord && modifierParts.includes(key))) restyleModifierChord = false;
    // A tool may temporarily reuse the same modifier (for example Alt as the
    // turnout snap toggle).  Do not consume its keyup as a layer-restyle
    // shortcut; the active tool must receive the release and rebuild its
    // preview.
    if (ownsModifier(event)) return;
    if (!matchesKeyRelease(event, binding)) return;
    if (usedAsChord || isBlocked() || isInteracting() || document.querySelector('dialog[open]') ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName) || event.target?.isContentEditable) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggleStyle();
  }, true);
  window.addEventListener('blur', () => { restyleModifierChord = false; });
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (!panel) return;
      const row = event.target?.closest?.('[data-picker-category]');
      if (row && panel.contains(row)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        confirm(category(row.dataset.pickerCategory));
        return;
      }
      if(styling && panel.contains(event.target)) return;
      if (!styling) return;
      if (event.target?.closest?.('.layer-search-overlay')) return;
      // The layer sidebar has its own explicit destination. Do not first
      // commit the HUD's current row and discard the original selection.
      if (event.target?.closest?.('#layerList')) return;
      // The chooser is a visual HUD. Confirm the current row, then allow the
      // same pointer event to continue to the canvas underneath.
      close();
    },
    true,
  );
  map.addEventListener(
    'pointerdown',
    (event) => {
      if (panel && !styling && event.button === 0 && isSelectionOnly()) {
        event.stopImmediatePropagation();
        return;
      }
      if (
        panel &&
        !styling &&
        event.button === 0 &&
        ['line', 'polygon'].includes(list()[index]?.geometry) &&
        !isCircleCategory(list()[index]?.id, getProject())
      ) {
        // Capture on the stable canvas before confirmation repaints the draft.
        // The same press can now begin a freehand stroke in the chosen layer.
        map.setPointerCapture(event.pointerId);
        confirm();
        return;
      }
      // Confirm on click, after the native down/up pair has completed. Replacing
      // the SVG hit target on pointerdown can cause Chromium to omit the click.
      if (panel && !styling && event.button === 0) event.stopImmediatePropagation();
    },
    true,
  );
  map.addEventListener(
    'pointerup',
    (event) => {
      if (panel && !styling && event.button === 0) event.stopImmediatePropagation();
    },
    true,
  );
  map.addEventListener(
    'click',
    (event) => {
      if (panel && !styling && event.button === 0) confirm();
    },
    true,
  );
  map.addEventListener('editor-tool-change', close);
  function toggleStyle(fixed=false) {
    if (styling && panel) confirm();
    else if (!isInteracting()) {
      close();
      styling = true;
      fixedStyle = fixed;
      open();
    }
  }
  window.addEventListener(
    'wheel',
    (event) => {
      if (!panel) return;
      if(styling && fixedStyle && !panel.contains(event.target)) return;
      if(styling && fixedStyle && event.target.closest('.layer-picker-categories')){event.preventDefault();event.stopImmediatePropagation();event.target.closest('.layer-picker-categories').scrollTop+=event.deltaY;return;}
      if (event.target?.closest?.('.layer-search-overlay')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      index = Math.max(0, Math.min(list().length - 1, index + Math.sign(event.deltaY)));
      panelNumber = null;
      render();
    },
    { capture: true, passive: false },
  );
  window.addEventListener(
    'keydown',
    (event) => {
      const config = settings(getProject()),
        restyleParts = String(config.shortcuts.restyle || '').split('+'),
        restyleModifiers = restyleParts.filter((part) => ['ctrl', 'shift', 'alt'].includes(part));
      const pressed = keyName(event.key, event.code);
      if (restyleModifiers.length && !restyleParts.includes(pressed) &&
          restyleModifiers.some((modifier) => modifier === 'ctrl'
            ? event.ctrlKey || event.metaKey : event[modifier + 'Key'])) restyleModifierChord = true;
      if (isBlocked() || ownsModifier(event)) return;
      if (document.querySelector('dialog[open]') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName))
        return;
      // The top search controller owns this binding.  Do not let the picker
      // consume Space (or a user remapped equivalent) first.
      if (matchesKey(event, config.shortcuts.searchLayer)) return;
      // Search chords are handled on release by their own controllers. Keep
      // the picker from acting on their keydown, especially for Alt+Space.
      if (matchesKey(event, config.shortcuts.searchObject)) return;
      if (
        isInteracting() &&
        ['objectDragModifier', 'drawSnapModifier', 'directionModifier'].some((name) => matchesKey(event, config[name]))
      )
        return;
      const shortcuts = config.shortcuts;
      if(!panel && ownsDrawing() && matchesKey(event,shortcuts.draw))return;
      if (Object.keys(COMMAND_SHORTCUTS).some((name) => matchesKey(event, shortcuts[name]))) {
        if (panel) close();
        return;
      }
      if (panel && [shortcuts.paste, shortcuts.pasteInPlace].some((key) => matchesKey(event, key))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const item = list()[index];
        const inPlace = matchesKey(event, shortcuts.pasteInPlace);
        close();
        if (item) {
          choose(item.id);
          paste(inPlace);
        }
        return;
      }
      if (!panel && canContinue() && matchesKey(event, shortcuts.continue)) return;
      if (panel && matchesKey(event, shortcuts.confirmLayer)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        confirm();
        return;
      }
      const key = Object.keys(drawingGroups).find((name) => matchesKey(event, shortcuts[name]));
      if (key || matchesKey(event, shortcuts.chooseLayer)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        open(key ? drawingGroups[key] : undefined);
        return;
      }
      if (matchesKey(event, shortcuts.draw)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (panel) confirm();
        else draw(category(getActive()));
        return;
      }
      if (!panel && !event.ctrlKey && !event.metaKey && !event.altKey && /^\d$/.test(event.key)) {
        const active = category(getActive());
        const items = active ? orderedLayers(getProject(), active.group) : [];
        if (!items.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const previous = directNumber?.group === active.group ? directNumber : null;
        directNumber = {
          ...layerNumberFromTiming(previous, event.key, performance.now(), items.length),
          group: active.group,
        };
        const item = items[directNumber.number - 1];
        if (item) {
          choose(item.id);
          draw(item);
        }
        return;
      }
      if (!panel) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      preview(styling ? null : list()[index], pointer);
      if (matchesKey(event, shortcuts.cancel)) close();
      else if (matchesKey(event, shortcuts.confirmLayer)) confirm();
      else if ([shortcuts.previousChoice, shortcuts.nextChoice].some(key => matchesKey(event, key))) {
        index = Math.max(0, Math.min(list().length - 1, index + (matchesKey(event, shortcuts.nextChoice) ? 1 : -1)));
        panelNumber = null;
        render();
      } else if (/^\d$/.test(event.key)) {
        panelNumber = layerNumberFromTiming(panelNumber, event.key, performance.now(), list().length);
        const number = panelNumber.number;
        if (number > 0 && number <= list().length) {
          index = number - 1;
          render();
        }
      }
    },
    true,
  );
  return {
    open,
    close,
    confirm,
    refresh,
    handleSearchKey,
    restyleSelection: toggleStyle,
    isOpen: () => !!panel,
    restyleCategory: (id) => {
      const item = category(id);
      return panel && styling && item ? confirm(item) : false;
    },
  };
}
