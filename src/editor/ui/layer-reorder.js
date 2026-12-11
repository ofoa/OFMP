import { category } from '../model/model.js';
import { orderedLayers } from './layer-picker.js';

export function installReferenceReorder(list, move) {
  const selector = '.layer[data-reference-layer]';
  let drag = null, suppressClick = false;
  const clearTarget = () => {
    drag?.target?.classList.remove('reorder-before', 'reorder-after');
    if (drag) drag.target = null;
  };
  const clear = () => {
    if (!drag) return;
    clearTarget();
    drag.row.classList.remove('reorder-source');
    drag = null;
  };
  const targetAt = event => {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(selector);
    return target && list.contains(target) && target !== drag.row &&
      target.parentElement === drag.row.parentElement ? target : null;
  };
  list.addEventListener('pointerdown', event => {
    suppressClick = false;
    const row = event.target.closest(selector);
    if (event.button !== 0 || !row || event.target.closest('button,input')) return;
    // Keep the name and the rest of the list scrollable on touch screens.
    if (event.pointerType === 'touch' && !event.target.closest('.swatch')) return;
    clear();
    drag = { row, pointerId: event.pointerId, x: event.clientX, y: event.clientY, target: null };
  });
  window.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointerId) return;
    if (!(event.buttons & 1)) return clear();
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
      drag.moved = true;
      drag.row.classList.add('reorder-source');
    }
    clearTarget();
    const target = targetAt(event);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    drag.target = target;
    target.classList.add(event.clientY > rect.top + rect.height / 2 ? 'reorder-after' : 'reorder-before');
    event.preventDefault();
  }, true);
  window.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.pointerId) return;
    const { row, moved } = drag;
    const target = moved && targetAt(event), rect = target && target.getBoundingClientRect();
    clear();
    suppressClick = moved;
    if (target) move(row.dataset.referenceLayer, target.dataset.referenceLayer, event.clientY > rect.top + rect.height / 2);
  }, true);
  window.addEventListener('pointercancel', event => {
    if (event.pointerId === drag?.pointerId) clear();
  }, true);
  window.addEventListener('blur', clear);
  list.addEventListener('click', event => {
    if (!suppressClick) return;
    suppressClick = false;
    event.stopImmediatePropagation();
  }, true);
}

export function installLayerReorder(list, getProject, edit) {
  let source = null,
    target = null,
    after = false,
    nativeDrag = false,
    pointerDrag = null;
  const clear = () => {
    list
      .querySelectorAll('.reorder-source,.reorder-before,.reorder-after')
      .forEach((row) => row.classList.remove('reorder-source', 'reorder-before', 'reorder-after'));
    source = target = null;
    nativeDrag = false;
  };
  list.addEventListener('pointerdown', (event) => {
    const row = event.target.closest('[draggable]');
    if (row) row.draggable = !event.target.closest('input,button');
  });
  list.addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-category]');
    if (!row || event.target.closest('input,button')) return event.preventDefault();
    source = row.dataset.category;
    nativeDrag = true;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', source);
    requestAnimationFrame(() => {
      if (nativeDrag && source === row.dataset.category) row.classList.add('reorder-source');
    });
  });
  list.addEventListener('dragover', (event) => {
    const row = event.target.closest('[data-category]');
    if (!source || !row || category(source).group !== category(row.dataset.category).group) return;
    event.preventDefault();
    list
      .querySelectorAll('.reorder-before,.reorder-after')
      .forEach((item) => item.classList.remove('reorder-before', 'reorder-after'));
    target = row.dataset.category;
    const rect = row.getBoundingClientRect();
    after = event.clientY > rect.top + rect.height / 2;
    row.classList.add(after ? 'reorder-after' : 'reorder-before');
  });
  list.addEventListener('drop', (event) => {
    if (!source || !target || source === target) return clear();
    event.preventDefault();
    const id = source,
      destination = target,
      insertAfter = after;
    clear();
    edit(() => {
      const p = getProject(),
        group = category(id).group;
      const order = orderedLayers(p, group)
        .map((c) => c.id)
        .filter((key) => key !== id);
      order.splice(order.indexOf(destination) + Number(insertAfter), 0, id);
      p.extensions.layerOrder ??= {};
      p.extensions.layerOrder[group] = order;
    });
  });
  list.addEventListener('dragend', clear);
  // Chromium/Electron can decline native HTML5 dragging when the row contains
  // editable controls. Keep a pointer fallback so the same reorder gesture
  // works on every row, including expanded child layers.
  const pointerTarget = (event) => {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const row = element?.closest?.('[data-category]');
    if (!row || !list.contains(row)) return null;
    return row;
  };
  const pointerClear = () => {
    if (pointerDrag?.row?.hasPointerCapture?.(pointerDrag.pointerId))
      pointerDrag.row.releasePointerCapture(pointerDrag.pointerId);
    pointerDrag = null;
    clear();
  };
  list.addEventListener('pointerdown', (event) => {
    const row = event.target.closest('[data-category]');
    if (!row || event.button !== 0 || event.target.closest('input,button')) return;
    pointerDrag = { row, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    row.setPointerCapture?.(event.pointerId);
  });
  list.addEventListener('pointermove', (event) => {
    if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
    if (!pointerDrag.moved && Math.hypot(event.clientX - pointerDrag.x, event.clientY - pointerDrag.y) < 4) return;
    pointerDrag.moved = true;
    source = pointerDrag.row.dataset.category;
    const row = pointerTarget(event);
    if (!row || category(source).group !== category(row.dataset.category).group) return;
    target = row.dataset.category;
    const rect = row.getBoundingClientRect();
    after = event.clientY > rect.top + rect.height / 2;
    list.querySelectorAll('.reorder-before,.reorder-after').forEach((item) => item.classList.remove('reorder-before', 'reorder-after'));
    row.classList.add(after ? 'reorder-after' : 'reorder-before');
    event.preventDefault();
  });
  list.addEventListener('pointerup', (event) => {
    if (!pointerDrag || event.pointerId !== pointerDrag.pointerId) return;
    const shouldMove = pointerDrag.moved && source && target && source !== target;
    if (shouldMove) {
      const id = source, destination = target, insertAfter = after;
      pointerClear();
      edit(() => {
        const p = getProject(), group = category(id).group;
        const order = orderedLayers(p, group).map((c) => c.id).filter((key) => key !== id);
        order.splice(order.indexOf(destination) + Number(insertAfter), 0, id);
        p.extensions.layerOrder ??= {};
        p.extensions.layerOrder[group] = order;
      });
    } else pointerClear();
  });
  list.addEventListener('pointercancel', (event) => {
    if (event.pointerId !== pointerDrag?.pointerId) return;
    // Chromium cancels the pointer stream when HTML dragging takes over.
    // Keep the native drag source until drop or dragend.
    if (nativeDrag) pointerDrag = null;
    else pointerClear();
  });
}
