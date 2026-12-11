import { matchesKey as shortcutKey } from '../input/bindings.js';
import { shortcutLabel } from '../ui/operation-hints.js';
import { category } from '../model/model.js';
import { settings, simplifyTolerance } from '../state/settings.js';
import { autoSimplifyControls } from '../ui/simplify-controls.js';
import { editorToolIcon } from '../ui/tool-toolbar.js';
import { androidButton, androidToolSettingsDialog } from '../ui/android-chrome.js';
import { SketchBitmap, brushRegion, combineRegions, contourRings, flipRegion, intersectRegions,
  polygonSelection, rasterizeRegion, regionBounds, shiftRegion } from './bitmap.js';
import { fitSketchRegion } from './fit.js';
import { brushSizeButton, openBrushSize } from './brush-size.js';
import { t } from '../ui/i18n.js';

const subtools = { pencil: 'sketchPencil', eraser: 'sketchEraser', fill: 'sketchFill',
  selection: 'sketchSelection', generate: 'sketchGenerate', exit: 'sketchExit' };
const center = ({ x, y }) => ({ x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 });
const inkColor = '#383838';
const rectangle = (a, b) => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
const selectionActions = [
  ['copy', '复制'], ['cut', '剪切'], ['paste', '粘贴'], ['pasteInPlace', '粘贴到原位置'],
  ['flipHorizontal', '水平翻转'], ['flipVertical', '垂直翻转'], ['fillSelection', '填充选区'],
  ['selectAll', '全选'], ['clearSelection', '取消选区'], ['deleteFeature', '擦除选区内草图'],
];
const selectionCommands = selectionActions.map(([action]) => action);
const bindingKey = action => action === 'deleteFeature' ? 'delete' : action;
const precisionScale = {
  max: 460,
  toValue: p => p <= 200 ? p / 10 : p <= 380 ? p - 180 : 200 + (p - 380) * 10,
  toPosition: value => value <= 20 ? value * 10 : value <= 200 ? value + 180 : 380 + (value - 200) / 10,
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function installSketchTool(api) {
  const { map, bar, button, canvas } = api;
  const context = canvas.getContext('2d');
  const confirmation = api.mobile ? element('div', '', 'android-floating-tools sketch-generate-confirm') : null;
  const advancedSettings = api.mobile ? androidToolSettingsDialog() : null;
  if (advancedSettings) {
    advancedSettings.dialog.id = 'sketchAdvancedSettings';
    canvas.parentElement.append(advancedSettings.dialog);
  }
  const options = { pencilSize: 9, eraserSize: 15,
    eraseRegion: false, selectionShape: 'rectangle', selectionOperation: 'replace',
    fillRange: 'connected', precision: 10, autoSimplify: true };
  let active = false, layer, geometry, mode, task, bitmap, record, owner;
  let mask, referencePoint, preview, pending = 0, clipboard, areaPress;
  let usedAltSelection = false;
  let dismissBrushSize;
  const selection = y => mask.rows.get(y) || [];
  let navigate = false;

  function clearPreview() {
    preview = areaPress = null;
    if (confirmation) confirmation.hidden = true;
  }

  function cancelAreaPreview() {
    if (!confirmation || confirmation.hidden) return false;
    clearPreview();
    schedule();
    return true;
  }

  function syncBitmap() {
    const project = api.project();
    const nextLayer = api.layer();
    const type = category(nextLayer, project)?.geometry;
    const nextGeometry = type === 'line' || type === 'polygon' ? type : null;
    const entry = nextGeometry && Object.hasOwn(project.extensions.sketchBitmaps || {}, nextLayer)
      ? project.extensions.sketchBitmaps[nextLayer] : undefined;
    const pixelSize = settings(project).sketchPixelSize;
    if (owner === project && layer === nextLayer && geometry === nextGeometry && record === entry &&
        (entry || bitmap.pixelSize === pixelSize)) return;
    const previous = bitmap;
    const sameLayer = owner === project && layer === nextLayer && geometry === nextGeometry;
    owner = project;
    layer = nextLayer;
    geometry = nextGeometry;
    map.classList.toggle('sketch-layer-disabled', !geometry);
    bitmap = new SketchBitmap(entry, pixelSize, api.gridOrigin(pixelSize));
    record = entry;
    task = null;
    clearPreview();
    if (!sameLayer || previous.pixelSize !== bitmap.pixelSize ||
        previous.origin.x !== bitmap.origin.x || previous.origin.y !== bitmap.origin.y)
      mask = null;
  }

  function updateBar() {
    bar.hidden = !active;
    canvas.parentElement.classList.toggle('sketch-active', active);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    api.updateToolbar();
    if (active) for (const control of bar.querySelectorAll('[data-sketch]')) {
      const command = control.dataset.sketch;
      control.classList.toggle('active', mode === command);
      if (command !== 'exit') control.setAttribute('aria-pressed', String(mode === command));
      control.title = shortcutLabel(settings(api.project()).shortcuts[subtools[command]]);
    }
  }

  function refresh() {
    updateBar();
    schedule();
    api.panels();
    api.updateHint();
  }

  function begin() {
    navigate = true;
    if (active) {
      api.showPanel();
      refresh();
      return;
    }
    if (!api.enabled()) return;
    api.prepare();
    active = true;
    mode = 'pencil';
    map.classList.add('sketch-background');
    canvas.hidden = false;
    api.showPanel();
    refresh();
  }

  function close(refreshPanel = true) {
    if (!active) return;
    dismissBrushSize?.();
    if (advancedSettings?.dialog.open) advancedSettings.dialog.close();
    active = false;
    clearPreview();
    task = bitmap = owner = mask = referencePoint = null;
    if (pending) cancelAnimationFrame(pending);
    pending = 0;
    map.classList.remove('sketch-background', 'sketch-move', 'sketch-layer-disabled');
    canvas.hidden = true;
    updateBar();
    if (refreshPanel) {
      api.panels();
      api.updateHint();
    }
  }

  function choose(next) {
    if (!active) return;
    if (next === 'exit') return close();
    if (advancedSettings?.dialog.open) advancedSettings.dialog.close();
    if (task) finishStroke();
    mode = next;
    map.classList.remove('sketch-move');
    navigate = true;
    clearPreview();
    refresh();
  }

  function persist() {
    const next = bitmap.record();
    const project = owner, id = layer;
    api.save(() => {
      const records = { ...project.extensions.sketchBitmaps };
      if (next.rows.length) records[id] = next;
      else delete records[id];
      project.extensions.sketchBitmaps = records;
    });
    syncBitmap();
  }

  function hover(point) {
    if (!geometry || mode !== 'generate') return;
    const q = bitmap.grid(point);
    if (preview?.region.get(Math.floor(q.y))?.some(([a, b]) => q.x >= a && q.x < b)) return;
    const x = Math.floor(q.x), y = Math.floor(q.y);
    if (preview?.x === x && preview.y === y) return;
    const region = bitmap.component(q) || bitmap.component(q, { blank: true });
    preview = { x, y, region: region || new Map() };
  }

  function fitPreview() {
    if (mode !== 'generate' || !preview?.region.size) return null;
    const precision = options.precision;
    const simplify = options.autoSimplify ? simplifyTolerance(owner) : 0;
    if (preview.fit?.precision !== precision || preview.fit?.simplify !== simplify) {
      const fit = { precision, simplify, polygons: [] };
      try {
        fit.polygons = fitSketchRegion(bitmap, preview.region, { precision, simplify });
      } catch (error) {
        console.error(error);
      }
      preview.fit = fit;
    }
    return preview.fit;
  }

  function applyFit(fit) {
    try {
      if (fit.polygons.length) api.generate(layer, geometry, fit.polygons);
      else api.notify('无法生成有效轮廓');
    } catch (error) {
      console.error(error);
      api.notify('无法生成有效轮廓');
    }
  }

  function generate(point) {
    if (api.locked(layer)) return api.notify('生成图层已锁定');
    hover(point);
    const fit = fitPreview();
    if (confirmation) {
      confirmation.hidden = !fit?.polygons.length;
      schedule();
    } else if (fit) applyFit(fit);
  }

  function confirmArea() {
    syncBitmap();
    if (confirmation.hidden) return;
    const fit = fitPreview();
    clearPreview();
    schedule();
    if (api.locked(layer)) return api.notify('生成图层已锁定');
    if (fit) applyFit(fit);
  }

  function paint(a, b) {
    const erase = mode === 'eraser';
    const brush = brushRegion(center(a), center(b), erase ? options.eraserSize : options.pencilSize);
    if (erase && options.eraseRegion) {
      for (const [y, [[a, b]]] of brush) {
        const runs = bitmap.rows.get(y) || [];
        for (const [lo, hi] of runs) {
          for (const [s, e] of mask ? selection(y) : [[a, b]]) {
            const x = Math.max(a, lo, s);
            if (x < Math.min(b, hi, e)) {
              const region = bitmap.component({ x, y }, { selection: mask ? selection : undefined });
              if (region) task.changed = bitmap.applyRegion(region, false) || task.changed;
            }
          }
        }
      }
    } else task.changed = bitmap.applyRegion(brush, !erase, mask ? selection : undefined) || task.changed;
  }

  function setMask(rows) {
    mask = rows?.size ? { rows, bounds: regionBounds(rows), rings: contourRings(rows) } : null;
  }

  function applyMask(rows, operation) {
    setMask(combineRegions(mask?.rows, rows, operation));
    api.panels();
    schedule();
  }

  function selectionGesture(stroke) {
    return options.selectionShape === 'lasso'
      ? [...stroke.points, stroke.last] : rectangle(stroke.initial, stroke.last);
  }

  function canMove(cell, operation) {
    return operation === 'replace' && mask && selection(Math.floor(cell.y)).some(([a, b]) => a <= cell.x && cell.x < b);
  }

  function finishStroke() {
    const stroke = task;
    task = null;
    if (!stroke) return;
    if (stroke.move) {
      const { dx, dy, ink } = stroke.move;
      if (dx || dy) {
        if (ink.size) {
          bitmap.applyRegion(ink, false);
          bitmap.applyRegion(shiftRegion(ink, dx, dy), true);
          persist();
        }
        setMask(shiftRegion(stroke.move.rows, dx, dy));
        api.panels();
      }
    } else if (mode === 'selection') {
      const points = selectionGesture(stroke);
      applyMask(stroke.initial.x === stroke.last.x && stroke.initial.y === stroke.last.y && stroke.points.length === 1
        ? new Map() : rasterizeSelection(points), stroke.operation);
    } else if (stroke.changed) {
      persist();
    }
    schedule();
  }

  function pointerDown(event) {
    if (!active || task || event.button !== 0 || !event.isPrimary) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    api.focusCanvas();
    syncBitmap();
    if (!geometry) return api.notify('请选择线图层或面图层');
    const point = api.point(event), cell = bitmap.grid(point);
    referencePoint = point;
    if (mode === 'generate') {
      if (!confirmation) return generate(point);
      areaPress = { id: event.pointerId, x: event.clientX, y: event.clientY };
      return;
    }
    if (mode !== 'selection' && api.locked(layer)) return api.notify('生成图层已锁定');
    if (mode === 'fill') {
      let region;
      if (options.fillRange === 'selection') {
        if (!mask) return api.notify('请先划定选区');
        region = mask.rows;
      } else region = bitmap.component(cell, { blank: true, selection: mask ? selection : undefined, limit: mask?.bounds });
      if (region && bitmap.applyRegion(region, true)) persist();
      else if (!region && !bitmap.component(cell)) api.notify('请选择封闭区域或先划定选区');
      schedule();
      return;
    }
    task = { id: event.pointerId, initial: cell, last: cell, points: [cell], changed: false };
    if (mode === 'selection') {
      if (event.altKey) usedAltSelection = true;
      const modifier = api.selectionModifier(event);
      task.operation = modifier || options.selectionOperation;
      if (canMove(cell, task.operation)) {
        if (api.locked(layer)) { task = null; return api.notify('生成图层已锁定'); }
        const ink = intersectRegions(bitmap.rows, mask.rows);
        task.move = { rows: mask.rows, ink, base: combineRegions(bitmap.rows, ink, 'subtract'), dx: 0, dy: 0 };
      } else if (options.selectionShape === 'connected') {
        const operation = task.operation;
        task = null;
        return applyMask(bitmap.component(cell) || new Map(), operation);
      }
    }
    map.setPointerCapture(event.pointerId);
    if (mode !== 'selection') paint(cell, cell);
    schedule();
  }

  function pointerMove(event) {
    if (!active || event.buttons & 4 || !event.isPrimary) return;
    event.stopImmediatePropagation();
    if (areaPress?.id === event.pointerId && Math.hypot(event.clientX - areaPress.x, event.clientY - areaPress.y) > 8)
      areaPress = null;
    referencePoint = api.point(event);
    const q = bitmap?.grid(referencePoint);
    if (!geometry || !q) return schedule();
    if (!task || event.pointerId !== task.id) {
      const move = mode === 'selection' && !api.locked(layer) &&
        canMove(q, api.selectionModifier(event) || options.selectionOperation);
      map.classList.toggle('sketch-move', !!move);
      return schedule();
    }
    if (mode !== 'selection') paint(task.last, q);
    else if (task.move) {
      task.move.dx = Math.round(q.x - task.initial.x);
      task.move.dy = Math.round(q.y - task.initial.y);
    } else if (options.selectionShape === 'lasso' && Math.hypot(q.x - task.points.at(-1).x, q.y - task.points.at(-1).y) > 0.5) {
      task.points.push(q);
    }
    task.last = q;
    schedule();
  }

  function selectionCommand(action, at = referencePoint) {
    syncBitmap();
    if (task) return;
    if (!geometry) return api.notify('请选择线图层或面图层');
    if (action === 'clearSelection') {
      setMask(null);
    } else if (action === 'selectAll') {
      const box = bitmap.bounds();
      setMask(box && rasterizeSelection(rectangle({ x: box.left, y: box.top }, { x: box.right, y: box.bottom })));
      return choose('selection');
    } else if (!commandEnabled(action)) {
      if (api.locked(layer) && action !== 'copy') api.notify('生成图层已锁定');
      return;
    } else if (action === 'fillSelection') {
      if (bitmap.applyRegion(mask.rows, true)) persist();
    } else if (action === 'paste' || action === 'pasteInPlace') {
      const view = api.view();
      const { source, origin, pixelSize, ink } = clipboard;
      const scale = pixelSize / bitmap.pixelSize;
      const cursor = at || { x: view.x + view.w / 2, y: view.y + view.h / 2 };
      const target = bitmap.grid(action === 'pasteInPlace' ? origin : cursor);
      if (action === 'paste') {
        target.x = Math.round(target.x - (clipboard.bounds.right - source.x) * scale / 2);
        target.y = Math.round(target.y - (clipboard.bounds.bottom - source.y) * scale / 2);
      }
      const rows = rasterizeRegion(ink, scale, source, target);
      if (bitmap.applyRegion(rows, true)) persist();
      setMask(rows);
      return choose('selection');
    } else {
      const ink = intersectRegions(bitmap.rows, mask.rows);
      if (!ink.size) return;
      if (action === 'flipHorizontal' || action === 'flipVertical') {
        const horizontal = action === 'flipHorizontal';
        const { rows, bounds } = mask;
        const flipped = flipRegion(ink, bounds, horizontal);
        const unchanged = intersectRegions(ink, flipped);
        const cellCount = region => [...region.values()].reduce((count, spans) =>
          spans.reduce((n, [a, b]) => n + b - a, count), 0);
        if (cellCount(unchanged) !== cellCount(ink)) {
          bitmap.applyRegion(ink, false);
          bitmap.applyRegion(flipped, true);
          persist();
        }
        setMask(flipRegion(rows, bounds, horizontal));
      } else if (action === 'copy' || action === 'cut') {
        const bounds = regionBounds(ink), source = { x: bounds.left, y: bounds.top };
        clipboard = { ink, source, origin: bitmap.world(source), bounds, pixelSize: bitmap.pixelSize };
      }
      if (action === 'cut' || action === 'deleteFeature') {
        if (bitmap.applyRegion(ink, false)) persist();
      }
    }
    api.panels();
    schedule();
  }

  function commandEnabled(action) {
    if (!geometry) return false;
    if (action === 'paste' || action === 'pasteInPlace') return !!clipboard && !api.locked(layer);
    if (action === 'selectAll') return !!bitmap?.rows.size;
    if (action === 'clearSelection') return !!mask;
    return !!mask && (action === 'copy' || !api.locked(layer));
  }

  function handleKey(event, bindings, input) {
    if (!active || input && !shortcutKey(event, bindings.sketchExit)) return false;
    const action = Object.keys(subtools).find(command => shortcutKey(event, bindings[subtools[command]]));
    const editAction = !input && selectionCommands.find(command => shortcutKey(event, bindings[bindingKey(command)]));
    if (!action && !editAction) return false;
    event.preventDefault();
    if (!event.repeat) {
      if (action === 'exit' && task) cancelGesture();
      else if (action === 'exit' && cancelAreaPreview()) return true;
      else if (action) choose(action);
      else selectionCommand(editAction);
    }
    return true;
  }

  function cancelGesture() {
    const { id, changed } = task;
    task = null;
    if (changed) bitmap = new SketchBitmap(record, bitmap.pixelSize, bitmap.origin);
    if (map.hasPointerCapture(id)) map.releasePointerCapture(id);
    schedule();
  }

  function schedule() {
    if (active && !pending) pending = requestAnimationFrame(draw);
  }

  function drawFit(polygons, view, width, height, ratio) {
    const scaleX = width / view.w, scaleY = height / view.h;
    context.save();
    context.beginPath();
    for (const polygon of polygons) for (const ring of polygon) {
      const start = ring[0];
      context.moveTo((start.x - view.x) * scaleX, (start.y - view.y) * scaleY);
      for (let i = 1; i < ring.length; i++) {
        const { x, y } = ring[i];
        context.lineTo((x - view.x) * scaleX, (y - view.y) * scaleY);
      }
      context.closePath();
    }
    context.setLineDash([]);
    context.lineJoin = 'round';
    context.lineWidth = 5 * ratio;
    context.strokeStyle = '#fff4f5';
    context.stroke();
    context.lineWidth = 3 * ratio;
    context.strokeStyle = '#e31432';
    context.stroke();
    context.restore();
  }

  function draw() {
    pending = 0;
    if (!active) return;
    syncBitmap();
    const view = api.view();
    if (referencePoint && !confirmation) hover(referencePoint);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.clearRect(0, 0, width, height);
    const { x: gx, y: gy } = bitmap.grid(view), sx = width / view.w * bitmap.pixelSize, sy = height / view.h * bitmap.pixelSize;
    const row = (y, spans) => {
      const top = Math.round((y - gy) * sy), bottom = Math.round((y + 1 - gy) * sy);
      for (const [a, b] of spans) {
        if (b <= gx || a >= gx + width / sx) continue;
        const left = Math.round((a - gx) * sx), right = Math.round((b - gx) * sx);
        context.fillRect(left, top, Math.max(1, right - left), Math.max(1, bottom - top));
      }
    };
    const renderRegion = (region, color, dx = 0, dy = 0) => {
      context.fillStyle = color;
      const top = Math.floor(gy) - dy, bottom = Math.ceil(gy + height / sy) - dy;
      const renderRow = (y, spans) => row(y + dy, dx ? spans.map(([a, b]) => [a + dx, b + dx]) : spans);
      if (bottom - top < region.size) {
        for (let y = top; y < bottom; y++) if (region.has(y)) renderRow(y, region.get(y));
      } else for (const [y, spans] of region) if (top <= y && y < bottom) renderRow(y, spans);
    };
    const move = task?.move;
    renderRegion(move?.base || bitmap.rows, inkColor);
    if (move) renderRegion(move.ink, inkColor, move.dx, move.dy);
    const opacity = settings(owner).sketchOpacity / 100;
    if (opacity < 1) {
      // Apply opacity to the combined ink, including any overlapping drag preview.
      context.save();
      context.globalCompositeOperation = 'destination-in';
      context.globalAlpha = opacity;
      context.fillStyle = '#000';
      context.fillRect(0, 0, width, height);
      context.restore();
    }
    if (mask) drawSelection(mask.rings, move?.dx || 0, move?.dy || 0, '#424242');
    if (mode === 'selection' && task && !move)
      drawSelection([selectionGesture(task)], 0, 0, task.operation === 'subtract' ? '#777777' : '#424242');
    const fit = fitPreview();
    if (fit?.polygons.length) drawFit(fit.polygons, view, width, height, ratio);

    function drawSelection(rings, dx, dy, color) {
      context.save();
      context.beginPath();
      for (const ring of rings) {
        ring.forEach((q, i) => {
          const x = (q.x + dx - gx) * sx, y = (q.y + dy - gy) * sy;
          if (i) context.lineTo(x, y);
          else context.moveTo(x, y);
        });
        context.closePath();
      }
      context.fillStyle = '#38383826';
      context.fill('evenodd');
      context.setLineDash([5 * ratio, 3 * ratio]);
      context.lineWidth = 1.5 * ratio;
      context.strokeStyle = color;
      context.stroke();
      context.restore();
    }
  }

  function renderPanel(container, compact = false) {
    if (!active) return false;
    dismissBrushSize?.();
    syncBitmap();
    const section = element('div', '', compact ? 'android-option-content' : 'smart-editor sketch-editor');
    section.dataset.panel = 'sketch';
    if (!compact) {
      const name = category(layer, owner)?.name || layer;
      const output = element('div', '', 'engineering-output-layer sketch-output-layer');
      output.append(element('span', t('生成图层') + '：' + t(name)));
      section.append(output);
    }
    const row = (title, field, className = '') => {
      const wrapper = element('label', '', field.type === 'checkbox' ? 'standard-checkbox-row' : className);
      if (compact) wrapper.dataset.androidCompact = '';
      wrapper.append(element('span', t(title)), field);
      section.append(wrapper);
    };
    const slider = (name, title, min, max, scale) => {
      const label = element('label', '', compact ? 'sketch-slider deviation-slider' : 'sketch-slider');
      if (compact) label.dataset.androidCompact = '';
      const caption = element('span', t(title));
      const input = element('input');
      input.type = 'range';
      input.className = 'opacity-slider';
      input.id = 'sketch-' + name;
      input.setAttribute('aria-label', caption.textContent);
      Object.assign(input, { min, max, step: 1, value: scale ? scale.toPosition(options[name]) : options[name] });
      const readout = element('output', '', 'android-slider-value');
      const update = () => {
        const position = input.valueAsNumber;
        const value = scale ? scale.toValue(position) : position;
        options[name] = value;
        readout.value = String(value);
        input.setAttribute('aria-valuetext', String(value));
        input.style.setProperty('--opacity-value', `${100 * (position - min) / (max - min)}%`);
      };
      input.oninput = () => {
        update();
        if (name === 'precision') schedule();
      };
      update();
      label.append(caption, readout, input);
      section.append(label);
    };
    const select = (name, title, variants) => {
      const field = element('select');
      field.id = 'sketch-' + name;
      field.setAttribute('aria-label', t(title));
      for (const [value, title, short] of variants) field.add(new Option(t(compact && short ? short : title), value));
      field.value = String(options[name]);
      field.onchange = () => { options[name] = field.value; };
      row(title, field);
    };
    const help = text => {
      const hint = element('p', t(text), 'inspector-empty-hint sketch-panel-hint');
      if (compact) hint.dataset.androidCompact = '';
      section.append(hint);
    };
    if (!geometry) help('请选择线图层或面图层');
    else if (mode === 'pencil' || mode === 'eraser') {
      const erase = mode === 'eraser';
      if (!compact) row('草图像素大小 / m',
        element('output', Number(bitmap.pixelSize.toPrecision(8)).toString()), 'sketch-pixel-size');
      const name = erase ? 'eraserSize' : 'pencilSize';
      const { button, display } = brushSizeButton(options[name]);
      button.onclick = () => {
        if (dismissBrushSize) dismissBrushSize();
        else dismissBrushSize = openBrushSize(button, options[name], size => {
          options[name] = size;
          display(size);
        }, () => { dismissBrushSize = null; });
      };
      section.append(button);
      if (erase) {
        const toggle = element('button', '', 'sketch-erase-scope');
        toggle.type = 'button';
        toggle.id = 'sketchEraseScope';
        toggle.dataset.androidCompact = '';
        toggle.setAttribute('aria-label', t('擦除整个相连区域'));
        const update = () => {
          toggle.setAttribute('aria-pressed', String(options.eraseRegion));
          toggle.title = t(options.eraseRegion ? '擦除整个相连区域' : '局部擦除');
          toggle.innerHTML = editorToolIcon(options.eraseRegion ? 'sketchEraseRegion' : 'sketchEraseStroke');
        };
        toggle.onclick = () => { options.eraseRegion = !options.eraseRegion; update(); };
        update();
        section.append(toggle);
      }
    } else if (mode === 'fill') {
      select('fillRange', '填充范围', [['connected', '相连空白区域', '相连'], ['selection', '整个选区', '选区']]);
      if (!compact) help('点击封闭区域填充。也可先划定选区。');
    } else if (mode === 'selection') {
      select('selectionShape', '选区形状', [['rectangle', '矩形选区', '矩形'], ['lasso', '自由选区', '自由'], ['connected', '相连像素', '相连']]);
      select('selectionOperation', '选区操作', [['replace', '替换选区', '替换'], ['add', '增加选区', '增加'], ['subtract', '减少选区', '减少']]);
    } else if (mode === 'generate') {
      if (!compact) help('选择一个面');
      slider('precision', '拟合精度 / m', 0, precisionScale.max, precisionScale);
      const simplification = () => autoSimplifyControls({ id: 'sketchAutoSimplify', label: t('生成路径时自动简化节点'),
        enabled: options.autoSimplify, project: api.project,
        toggle: value => { options.autoSimplify = value; schedule(); },
        changed: () => { api.rememberSettings(); schedule(); } }).rows;
      if (compact) {
        const { dialog, content } = advancedSettings;
        const gear = androidButton('sketchGenerateSettings', '高级设置', 'settings', () => {
          const fields = element('div', '', 'android-option-content');
          fields.append(...simplification().slice(1));
          content.replaceChildren(fields);
          gear.setAttribute('aria-expanded', 'true');
          dialog.addEventListener('close', () => {
            gear.setAttribute('aria-expanded', 'false');
            content.replaceChildren();
          }, { once: true });
          dialog.showModal();
        });
        gear.dataset.androidCompact = '';
        gear.setAttribute('aria-haspopup', 'dialog');
        gear.setAttribute('aria-controls', dialog.id);
        gear.setAttribute('aria-expanded', 'false');
        section.append(gear);
      } else section.append(...simplification());
    }
    container.append(section);
    return true;
  }

  if (confirmation) {
    confirmation.hidden = true;
    confirmation.setAttribute('role', 'toolbar');
    confirmation.setAttribute('aria-label', t('生成面'));
    for (const [id, label, icon, action] of [
      ['sketchAreaConfirm', '确认生成', 'finish', confirmArea],
      ['sketchAreaCancel', '取消生成', 'cancel', cancelAreaPreview],
    ]) {
      const control = element('button');
      control.id = id;
      control.type = 'button';
      control.setAttribute('aria-label', t(label));
      control.innerHTML = editorToolIcon(icon);
      control.onclick = action;
      confirmation.append(control);
    }
    bar.append(confirmation);
  }
  button.onclick = begin;
  window.addEventListener('keydown', event => {
    if (event.key === 'Alt' && !event.repeat) usedAltSelection = false;
  }, true);
  bar.onclick = event => {
    const control = event.target.closest('[data-sketch]');
    if (control) choose(control.dataset.sketch);
  };
  map.addEventListener('pointerdown', pointerDown, true);
  map.addEventListener('pointermove', pointerMove, true);
  map.addEventListener('pointerup', event => {
    if (!active || event.button !== 0 || !event.isPrimary) return;
    event.stopImmediatePropagation();
    if (areaPress?.id === event.pointerId) {
      areaPress = null;
      syncBitmap();
      if (geometry && mode === 'generate') generate(api.point(event));
    }
    if (task?.id === event.pointerId) {
      pointerMove(event);
      finishStroke();
    }
  }, true);
  for (const event of ['pointercancel', 'lostpointercapture']) map.addEventListener(event, e => {
    if (areaPress?.id === e.pointerId) areaPress = null;
    if (task?.id === e.pointerId) cancelGesture();
  }, true);
  map.addEventListener('pointerleave', () => {
    if (!active) return;
    map.classList.remove('sketch-move');
    referencePoint = null;
    if (preview && !confirmation) { preview = null; schedule(); }
  });
  map.addEventListener('contextmenu', event => {
    if (!active) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    if (task) return;
    api.focusCanvas();
    syncBitmap();
    const point = referencePoint = api.point(event);
    const bindings = settings(owner).shortcuts;
    api.showMenu(selectionActions.map(([action, label]) => ({
      label: t(label), shortcut: shortcutLabel(bindings[bindingKey(action)]),
      disabled: !commandEnabled(action), action: () => selectionCommand(action, point),
    })), event.clientX, event.clientY);
  }, true);
  for (const event of ['click', 'dblclick']) map.addEventListener(event, e => {
    if (active) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  return {
    begin, close, active: () => active, selecting: () => active && mode === 'selection', renderPanel, schedule, handleKey,
    cancelAreaPreview,
    closeBrushSize() {
      if (!dismissBrushSize) return false;
      dismissBrushSize();
      return true;
    },
    ownsModifierRelease(event) {
      if (event.key !== 'Alt' || !usedAltSelection) return false;
      usedAltSelection = false;
      return true;
    },
    handlesCommand: action => active && selectionCommands.includes(action),
    commandEnabled, selectionCommand,
    takeNavigation() {
      const value = navigate;
      navigate = false;
      return value;
    },
    hint() {
      const shortcuts = settings(api.project()).shortcuts;
      return [...bar.querySelectorAll('[data-sketch]')].map(control => {
        const binding = shortcuts[subtools[control.dataset.sketch]];
        const label = control.getAttribute('aria-label') || control.textContent.trim();
        return binding ? `${label}(${shortcutLabel(binding)})` : '';
      }).filter(Boolean).join('  ');
    },
  };
}

function rasterizeSelection(points) {
  let top = Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    top = Math.min(top, Math.floor(y));
    bottom = Math.max(bottom, Math.ceil(y));
  }
  const rows = new Map(), scan = polygonSelection(points);
  for (let y = top; y < bottom; y++) {
    const spans = scan(y);
    if (spans.length) rows.set(y, spans);
  }
  return rows;
}
