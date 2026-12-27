import { projectCategories, category } from '../model/model.js';
import { isRoad } from '../model/catalog.js';
import { drivingSide } from '../model/driving-side.js';
import { settings as projectSettings } from '../state/settings.js';
import { matchesKey } from '../input/bindings.js';
import { shortcutLabel } from './operation-hints.js';
import { propertyTabs } from '../../smart-roads/ui/property-tabs.js';
import { autoSimplifyControls } from './simplify-controls.js';
import { connectionSelection, materializeConnectionSelection } from '../geometry/connection-selection.js';
import { read } from '../entities/tag-keys.js';
import {
  addConnectors,
  addRoundabout,
  applyJoin,
  connectionDefaults,
  connectorPreview,
  joinPreview,
  roundaboutPoints,
  validateConnectionSelection,
} from '../geometry/road-connections.js';

const MODES = new Set(['road-join', 'road-connector', 'road-roundabout']);
// Keep the radius continuous when a preview handle is grabbed.  The old
// handler recomputed the radius from the cursor's absolute distance to the
// crossing, while the visible handle is at the middle of the curve rather
// than on that radius.  The first pointer sample therefore jumped the radius
// before the user had moved the handle.  Applying only the change in distance
// since pointerdown preserves the current value and makes a small drag a
// small edit for both 接入 and 渠化.
export function radiusAfterHandleDrag(startRadius, startCursor, cursor, crossing) {
  const start = Math.hypot(startCursor.x - crossing.x, startCursor.y - crossing.y);
  const current = Math.hypot(cursor.x - crossing.x, cursor.y - crossing.y);
  return Math.max(1, Number(startRadius) + current - start);
}
const roadChoices = (project) =>
  projectCategories(project).filter(
    (item) => isRoad(item.id) && !['pedestrian', 'footway', 'path', 'steps', 'bridleway'].includes(item.id),
  );

export function installRoadJunctionTools({
  renderTabs = propertyTabs,
  map,
  point,
  getProject,
  getActive = () => null,
  getSelected,
  getScene = () => project(),
  hitRoad,
  getView,
  getScale,
  setTool,
  edit,
  connectRoad = () => {},
  select,
  redraw,
  panels,
  notify,
  preferencesChanged = () => {},
}) {
  let mode = null,
    forceTab = false,
    cursor = null,
    preview = [],
    center = null,
    radius = 0,
    radiusLocked = false,
    draggingRadius = false,
    draggingReference = null,
    suppressClick = false,
    settings = { ...connectionDefaults(), simplifyGenerated: true };
  const radiusMemory = { 'road-join': settings.radius, 'road-connector': settings.radius };

  const touchLayout = document.documentElement.classList.contains('android-editor');
  let radiusField = null;
  function refreshRadiusField(value) {
    if (!radiusField?.input.isConnected) return;
    radiusField.input.value = value > 0 ? Math.log(value) : radiusField.input.min;
    radiusField.output.value = value > 0 ? String(Math.round(value * 10) / 10) : '—';
  }

  const buttons = Object.fromEntries(
    [...MODES].map((name) => [name, document.querySelector(`[data-road-tool="${name}"]`)]),
  );
  const project = () => getProject();
  const selection = () => connectionSelection(project(), getSelected(), getScene());
  const features = () => selection().features;
  const consume = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const curveHandle = () => {
    const item = preview[0];
    return item?.points?.length ? item.points[Math.floor(item.points.length / 2)] : null;
  };
  const updateButtons = () =>
    Object.entries(buttons).forEach(([name, button]) => {
      button?.classList.toggle('active', name === mode);
      button?.setAttribute('aria-pressed', String(name === mode));
    });

  function close(redrawNow = true) {
    mode = null;
    cursor = null;
    preview = [];
    center = null;
    radius = 0;
    radiusLocked = false;
    draggingRadius = false;
    draggingReference = null;
    suppressClick = false;
    map.style.cursor = 'default';
    updateButtons();
    if (redrawNow) {
      redraw();
      panels();
    }
  }

  function calculate() {
    if (!mode) return;
    if (mode === 'road-roundabout') {
      settings.category = getActive();
      if (!['line', 'polygon'].includes(category(settings.category, project())?.geometry)) {
        preview = [];
        return;
      }
    }
    settings.width =
      project().defaults?.[settings.category]?.style?.widthM ??
      project().styles?.[settings.category]?.widthM ??
      category(settings.category)?.widthM ??
      4;
    try {
      if (mode === 'road-roundabout') {
        preview = center && radius > 0 ? [{ points: roundaboutPoints(center, radius, settings.precisionDegrees) }] : [];
      } else {
        const { scene, features: selected } = selection();
        if (selected.length < 2) {
          preview = [];
          return;
        }
        preview =
          mode === 'road-join'
            ? joinPreview(scene, selected, cursor, getView(), settings)
            : connectorPreview(scene, selected, cursor, getView(), settings);
      }
    } catch (error) {
      preview = [];
    }
  }

  function begin(next) {
    if (mode === next) {
      forceTab = true;
      panels();
      return;
    }
    if (next !== 'road-roundabout') {
      const selected = selection().features;
      const defaults = connectionDefaults(selected);
      const proposed = {
        ...defaults,
        ...settings,
        category: defaults.category,
        radius: radiusMemory[next],
      };
      settings = proposed;
    } else {
      settings = {
        ...connectionDefaults(),
        ...settings,
        category: getActive(),
        // Screen coordinates grow downwards. Increasing polar angle is
        // clockwise, so right-hand traffic needs the reverse path direction.
        direction: drivingSide(project()) === 'left' ? 'yes' : '-1',
      };
    }
    mode = next;
    preview = [];
    center = null;
    radius = 0;
    radiusLocked = false;
    setTool(next);
    updateButtons();
    calculate();
    redraw();
    panels();
  }

  function startRadius(position) {
    center = position;
    radius = 0;
    radiusLocked = false;
    calculate();
    redraw();
    panels();
  }

  function commit() {
    if (!mode) return;
    if (mode === 'road-roundabout') {
      calculate();
      if (!['line', 'polygon'].includes(category(settings.category, project())?.geometry))
        return notify('请选择线或面图层');
      if (!center || radius <= 0) return notify('请先指定环岛圆心和半径');
      let made = null;
      if (
        edit(() => {
          made = addRoundabout(project(), center, radius, settings);
          if (made.extensions.ordinaryRoundabout) connectRoad(made);
          select([made.id]);
        }, '绘制环岛')
      ) {
        close(false);
        setTool('select');
      }
      return;
    }
    try {
      const { features: selected } = selection();
      validateConnectionSelection(selected, mode === 'road-join' ? 'join' : 'connector');
    } catch (error) {
      notify(error.message);
      return;
    }
    calculate();
    if (!preview.length) return notify(mode === 'road-join' ? '没有可确认的接入预览' : '没有可确认的渠化预览');
    let ids = [];
    const label = mode === 'road-join' ? '生成接入道' : '生成渠化道';
    if (
      edit(() => {
        const paths = materializeConnectionSelection(project(), selection());
        preview =
          mode === 'road-join'
            ? joinPreview(project(), paths, cursor, getView(), settings)
            : connectorPreview(project(), paths, cursor, getView(), settings);
        const result =
          mode === 'road-join' ? applyJoin(project(), preview, settings) : addConnectors(project(), preview, settings);
        for (const feature of result) connectRoad(feature);
        ids = result.map((feature) => feature.id);
        select(ids);
      }, label)
    ) {
      close(false);
      setTool('select');
    }
  }

  for (const [name, button] of Object.entries(buttons))
    if (button) {
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => begin(name);
    }

  map.addEventListener('editor-tool-change', (event) => {
    if (mode && event.detail?.tool !== mode) close(false);
  });

  map.addEventListener('pointermove', (event) => {
    if (!mode) return;
    cursor = point(event);
    if (mode === 'road-roundabout' && center && (!radiusLocked || draggingRadius))
      radius = Math.hypot(cursor.x - center.x, cursor.y - center.y);
    else if (draggingRadius && draggingReference?.crossing) {
      const item = draggingReference;
      settings.radius = radiusAfterHandleDrag(item.startRadius, item.startCursor, cursor, item.crossing);
    }
    refreshRadiusField(mode === 'road-roundabout' ? radius : settings.radius);
    calculate();
    const handle =
      mode === 'road-roundabout' && center && radius > 0 ? { x: center.x + radius, y: center.y } : curveHandle();
    map.style.cursor = draggingRadius
      ? 'grabbing'
      : handle && Math.hypot(cursor.x - handle.x, cursor.y - handle.y) <= 12 / getScale()
        ? 'grab'
        : 'crosshair';
    redraw();
  });

  map.addEventListener(
    'pointerdown',
    (event) => {
      if (!mode || event.button !== 0) return;
      const handle =
        mode === 'road-roundabout' && center && radius > 0 ? { x: center.x + radius, y: center.y } : curveHandle();
      if (
        handle &&
        (mode !== 'road-roundabout' || radiusLocked) &&
        Math.hypot(point(event).x - handle.x, point(event).y - handle.y) <= 12 / getScale()
      ) {
        consume(event);
        draggingRadius = true;
        if (mode === 'road-roundabout') {
          draggingReference = {
            crossing: center,
            startCursor: point(event),
            startRadius: radius,
          };
        } else {
          const item = preview[0];
          draggingReference = item?.crossing
            ? { ...item, startCursor: point(event), startRadius: settings.radius }
            : null;
        }
        map.style.cursor = 'grabbing';
        suppressClick = true;
        map.setPointerCapture(event.pointerId);
      }
    },
    true,
  );

  map.addEventListener(
    'pointerup',
    (event) => {
      if (!draggingRadius) return;
      consume(event);
      draggingRadius = false;
      draggingReference = null;
      radiusLocked = true;
      if (mode !== 'road-roundabout') radiusMemory[mode] = settings.radius;
      map.style.cursor = 'grab';
      if (map.hasPointerCapture(event.pointerId)) map.releasePointerCapture(event.pointerId);
      panels();
    },
    true,
  );

  map.addEventListener('click', (event) => {
    if (!mode || event.button !== 0) return;
    consume(event);
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    cursor = point(event);
    if (mode !== 'road-roundabout') {
      const target = hitRoad(cursor);
      if (target && !getSelected().includes(target.id)) {
        if (!target.extensions?.smartRoad?.enabled && !['yes', '-1'].includes(read(target, { kind: 'tag', key: 'oneway', defaultValue: 'no' })))
          return notify('接入和渠化只接受单向道路');
        const ids = [...getSelected(), target.id];
        select(ids);
        if (ids.length === 2) {
          settings.category = connectionDefaults(features()).category;
        }
        calculate();
        redraw();
        panels();
        return;
      }
      if (features().length < 2) return notify('请依次选择至少两条单向路径');
      return commit();
    }
    if (!center) {
      startRadius(cursor);
      return;
    } else if (!radiusLocked) {
      radius = Math.hypot(cursor.x - center.x, cursor.y - center.y);
      radiusLocked = true;
      return commit();
    } else commit();
    calculate();
    redraw();
    panels();
  });

  window.addEventListener(
    'keydown',
    (event) => {
      if (!mode || document.querySelector('.layer-picker') || event.target.closest?.('input,select,textarea,dialog')) return;
      const action = { 'road-join': 'joinRoad', 'road-connector': 'connector', 'road-roundabout': 'roundabout' }[mode];
      if (matchesKey(event, projectSettings(project()).shortcuts.finish) || matchesKey(event, projectSettings(project()).shortcuts[action])) {
        consume(event);
        if (!event.repeat) commit();
      } else if (matchesKey(event, projectSettings(project()).shortcuts.cancel)) {
        consume(event);
        close(false);
        setTool('select');
      }
    },
    true,
  );

  function renderPanel(container) {
    if (!mode) return false;
    container.replaceChildren();
    const section = document.createElement('div');
    section.className = 'smart-editor road-junction-editor';
    section.dataset.panel = 'junction';
    const title = document.createElement('h3');
    title.textContent = mode === 'road-join' ? '接入' : mode === 'road-connector' ? '渠化' : '环岛';
    section.append(title);

    const number = (label, key, min, max, step) => {
      const row = document.createElement('label');
      row.textContent = label;
      const input = document.createElement('input');
      if (touchLayout && ['radius', 'roundaboutRadius'].includes(key)) {
        input.type = 'range';
        input.min = Math.log(min);
        input.max = Math.log(max);
        input.step = 'any';
        input.setAttribute('aria-label', label);
        row.className = 'deviation-slider android-junction-radius';
        const output = document.createElement('output');
        output.className = 'android-slider-value';
        row.append(input, output);
        section.append(row);
        radiusField = { input, output };
        input.oninput = () => {
          const value = Math.round(Math.exp(input.valueAsNumber));
          output.value = String(value);
          if (key === 'roundaboutRadius') {
            radius = value;
            radiusLocked = true;
          } else {
            settings.radius = value;
            radiusMemory[mode] = value;
          }
          calculate();
          redraw();
        };
        input.onchange = panels;
        return;
      }
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value =
        key === 'roundaboutRadius' ? (radius ? String(Math.round(radius * 100) / 100) : '') : String(settings[key]);
      input.onchange = () => {
        const value = Number(input.value);
        if (!Number.isFinite(value) || value < min || value > max || (key === 'radius' && value === 0)) return;
        if (key === 'roundaboutRadius') {
          radius = value;
          radiusLocked = true;
        } else {
          settings[key] = value;
          if (key === 'radius' && mode !== 'road-roundabout') radiusMemory[mode] = value;
        }
        calculate();
        redraw();
        panels();
      };
      row.append(input);
      section.append(row);
    };

    if (mode === 'road-connector') {
      const row = document.createElement('label');
      row.textContent = '生成道路图层';
      const choice = document.createElement('select');
      const layers = roadChoices(project());
      for (const item of layers) choice.add(new Option(item.name, item.id));
      choice.value = settings.category;
      choice.onchange = () => {
        settings.category = choice.value;
        panels();
        calculate();
        redraw();
      };
      row.append(choice);
      section.append(row);
    }
    if (mode === 'road-roundabout') {
      number('半径 / m', 'roundaboutRadius', 1, 5000, 1);
      number('采样精度 / °', 'precisionDegrees', 0.5, 30, 0.5);
    } else {
      number('接入半径 / m', 'radius', 1, 2000, 1);
      number('节点间距 / m', 'precision', 0.25, 50, 0.25);
      const { rows } = autoSimplifyControls({
        id: 'junctionAutoSimplify', label: '生成路径时自动简化节点', enabled: settings.simplifyGenerated,
        project: getProject, toggle(value) { settings.simplifyGenerated = value; },
        changed: preferencesChanged,
      });
      section.append(...rows);
    }
    const actions = document.createElement('div');
    actions.className = 'button-row';
    const confirm = document.createElement('button');
    confirm.className = 'primary';
    confirm.textContent = '确认';
    confirm.disabled = mode === 'road-roundabout' && (!preview.length || !radiusLocked);
    confirm.onclick = commit;
    const cancel = document.createElement('button');
    cancel.textContent = '取消';
    cancel.onclick = () => {
      close(false);
      setTool('select');
    };
    actions.append(confirm, cancel);
    section.append(actions);
    container.append(section);
    refreshRadiusField(mode === 'road-roundabout' ? radius : settings.radius);
    renderTabs(container, 'junction', `junction:${mode}`, { force: forceTab });
    forceTab = false;
    return true;
  }

  function overlay() {
    if (!mode) return '';
    const scale = getScale();
    const paths = preview
      .map(
        (item) =>
          `<path d="${item.points.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join('')}" fill="none" stroke="#14785f" stroke-width="${2 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}" opacity=".72"/>`,
      )
      .join('');
    const roundHandle =
      mode === 'road-roundabout' && center && radius > 0
        ? `<path d="M${center.x},${center.y}L${center.x + radius},${center.y}" stroke="#14785f" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/><circle cx="${center.x}" cy="${center.y}" r="${2 / scale}" fill="white" stroke="#14785f" stroke-width="${2 / scale}"/><circle cx="${center.x + radius}" cy="${center.y}" r="${3 / scale}" fill="white" stroke="#14785f" stroke-width="${2 / scale}"/>`
        : '';
    const connectionHandle =
      mode !== 'road-roundabout' && curveHandle()
        ? `<circle cx="${curveHandle().x}" cy="${curveHandle().y}" r="${3 / scale}" fill="white" stroke="#14785f" stroke-width="${2 / scale}"/><text x="${curveHandle().x + 10 / scale}" y="${curveHandle().y - 10 / scale}" font-size="${12 / scale}" fill="#172c26" stroke="white" stroke-width="${3 / scale}" paint-order="stroke">半径 ${Math.round(settings.radius)} m</text>`
        : '';
    return `<g data-road-junction-preview="${mode}" pointer-events="none">${paths}${roundHandle}${connectionHandle}</g>`;
  }

  return {
    begin,
    close,
    renderPanel,
    overlay,
    isActive: () => !!mode,
    hint: () => {
      const keys = projectSettings(getProject()).shortcuts;
      const confirm = mode === 'road-join' ? '确认接入' : mode === 'road-connector' ? '确认渠化' : '确认环岛';
      return [
        ...(mode !== 'road-roundabout' || radiusLocked ? [`${confirm}(${shortcutLabel(keys.finish)})`] : []),
        `取消(${shortcutLabel(keys.cancel)})`,
      ].join(' ');
    },
    mode: () => mode,
    canStartRadius: () => mode === 'road-roundabout' && !center,
    startRadius,
  };
}
