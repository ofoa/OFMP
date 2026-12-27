import { rememberDrivingSide } from '../model/driving-side.js';
import { changeRoadDrivingSide } from '../../smart-roads/model/driving-side.js';
import { markDetachedPartOverride } from '../../smart-roads/model/detach-part.js';
import { isTextFeature } from '../model/catalog.js';
import { baseMinimumZoom, defaultPriority } from '../state/settings.js';
import { category, projectCategories } from '../model/model.js';
import { lineFamily, objectPropertyAllowed, resolvedTextStyle, objectVisibilityAllowed, objectLabelPriorityAllowed } from '../model/style-resolver.js';
import { featureStyle } from '../render/render.js';
import { applyCategoryStyleEdit, applyLayerStyleEdit, categoryStyleLayers } from '../model/layer-style-edit.js';
import { isRail, isRoad } from '../model/catalog.js';
import { setWholeStructure } from '../geometry/structures.js';
import { layerStyleDialog } from './editor-ui.js';
import {
  propertyFields,
  propertyView,
  setProperty,
  rememberDefaults,
  categorySemantics,
  resolveField,
  freeTag,
} from '../model/properties.js';
import { adminLevel, isAdministrativePlace } from '../model/administrative-semantics.js';
import { applyRoadProfile, roadProfile } from '../../smart-roads/model/profile.js';
import { isCustomObjectCategory } from '../model/project-catalog.js';
import { read, readView, write, remove } from '../entities/tag-keys.js';

// Keys shown in the raw tag list that live in the editor domain rather than in
// OSM tags. Everything else unknown is a free OSM tag.
const DOMAIN_LIST_KEYS = new Set(['place', 'admin_level']);
function fieldFor(object, key) {
  return resolveField(object.category, key) || (DOMAIN_LIST_KEYS.has(key)
    ? { kind: 'properties', key }
    : freeTag(key));
}
const $ = (id) => document.getElementById(id);
const intelligentRoadTypes = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

/**
 * Panel sections declare their page; structure lives on the layer page.
 */

export function renderLineStyle(
  f,
  chosen,
  { project, edit, startBridge, connectedNewRoad, removeStructureSpan, clearStructure, select: selectObjects, mobile = false },
) {
  const selected = chosen();
  const common = (read) => {
    const values = selected.map(read);
    return values.length && values.every((value) => value === values[0]) ? values[0] : '';
  };
  const displaySettings = document.createElement('div');
  displaySettings.className = 'render-settings display-settings';
  if (selected.every((g) => objectVisibilityAllowed(project, g)))
    for (const [key, title, fallback] of [
      ['minZoom', '对象开始显示级别', baseMinimumZoom(category(f.category), project)],
      ['maxZoom', '对象停止显示级别', ''],
    ]) {
      const level = document.createElement('label');
      level.textContent = title;
      const input = document.createElement('input');
      input.id = key === 'minZoom' ? 'featureMinZoom' : 'featureMaxZoom';
      input.type = 'number';
      input.min = '0';
      input.max = '24';
      input.step = 'any';
      input.value = common(
        (g) =>
          g.display?.[key] ??
          (isTextFeature(g)
            ? resolvedTextStyle(project, g)[key]
            : key === 'minZoom'
              ? baseMinimumZoom(category(g.category), project)
              : project.extensions?.display?.maxZoom?.[g.category]) ??
          fallback,
      );
      if (input.value === 'Infinity') input.value = '';
      input.onchange = () => {
        if (
          input.value !== '' &&
          (!Number.isFinite(Number(input.value)) || Number(input.value) < 0 || Number(input.value) > 24)
        )
          return;
        edit(() =>
          chosen().forEach((g) => {
            g.display ??= {};
            if (input.value === '') {
              delete g.display[key];
            } else {
              g.display[key] = +input.value;
            }
            if (g.label) delete g.label[key];
            rememberDefaults(project, g);
          }),
        );
      };
      level.append(input);
      displaySettings.append(level);
    }
  if (selected.every((g) => objectLabelPriorityAllowed(project, g))) {
    const row = document.createElement('label');
    row.textContent = '文字避让优先级';
    const input = document.createElement('input');
    input.id = 'featureLabelPriority';
    input.type = 'number';
    input.min = '0';
    input.max = '100';
    input.step = 'any';
    input.value = common((g) => resolvedTextStyle(project, g).priority ?? defaultPriority(g, project));
    input.onchange = () => {
      if (!input.checkValidity()) return;
      edit(() =>
        chosen().forEach((g) => {
          if (input.value !== '') (g.label ??= {}).priority = Number(input.value);
          else if (g.label) delete g.label.priority;
        }),
      );
    };
    row.append(input);
    displaySettings.append(row);
  }
  if (displaySettings.children.length) $('properties').append(displaySettings);
  if (f.geometry !== 'line') return;
  const styleBox = document.createElement('details');
  styleBox.className = 'property-section object-line-controls';
  styleBox.open = true;
  styleBox.innerHTML = '<summary>线路样式</summary>';
  const select = (key, label, options) => {
    if (
      ['startCap', 'endCap'].includes(key) &&
      selected.some((g) => g.geometry !== 'line' || (g.nodes.length > 2 && g.nodes[0] === g.nodes.at(-1)))
    )
      return;
    if (!selected.every((g) => objectPropertyAllowed(project, g, key))) return;
    const wrap = document.createElement('label');
    wrap.textContent = label;
    const input = document.createElement('select');
    input.dataset.style = key;
    for (const [value, text] of options) input.add(new Option(text, value));
    const value = common((g) => featureStyle(project, g)[key] || options[0][0]);
    if (value === '' && selected.length > 1) input.add(new Option('', '__mixed__'), 0);
    input.value = value === '' && selected.length > 1 ? '__mixed__' : value;
    input.onchange = () =>
      input.value === '__mixed__'
        ? undefined
        : edit(() =>
            chosen().forEach((g) => {
              g.style = { ...g.style, [key]: input.value };
              if (key === 'pattern') {
                const overrides = new Set(g.extensions?.lineSectionStyle || []);
                overrides.add(key);
                (g.extensions ??= {}).lineSectionStyle = [...overrides];
              }
              rememberDefaults(project, g, key);
            }),
          );
    wrap.append(input);
    styleBox.append(wrap);
  };
  select('startCap', '起点形状', [
    ['round', '圆头'],
    ['butt', '平头'],
    ['square', '方头'],
  ]);
  select('endCap', '终点形状', [
    ['round', '圆头'],
    ['butt', '平头'],
    ['square', '方头'],
  ]);
  if (isRail(f.category))
    select('pattern', '轨道样式', [
      ['solid', '实线'],
      ['dashed', '虚线'],
      ['hollow', '双色线'],
      ['sleepers', '横枕线'],
    ]);
  if (styleBox.querySelector('label')) $('properties').append(styleBox);
  // Bridge/tunnel sections belong to the rendering page. For roads and rails
  // they also stay on the attribute page, because their structure changes the
  // visible casing and junction treatment; both copies edit the same spans.
  const buildStructureBox = (withIds = true) => {
    const box = document.createElement('details');
    box.className = 'property-section object-structure-controls';
    box.open = true;
    box.innerHTML = '<summary>桥隧区段</summary>';
    const structureActions = document.createElement('div');
    structureActions.className = 'button-row structure-actions';
    for (const [kind, label, title] of [
      ['bridge', '桥梁段', '设置桥梁段'],
      ['tunnel', '隧道段', '设置隧道段'],
      ['ground', '地面段', '设置地面段'],
    ]) {
      const button = document.createElement('button');
      if (withIds) button.id = kind === 'bridge' ? 'setBridge' : kind === 'tunnel' ? 'setTunnel' : 'setGround';
      button.textContent = label;
      button.title = title;
      button.setAttribute('aria-label', button.title);
      button.onclick = () => startBridge(kind, selected.map((feature) => feature.id));
      structureActions.append(button);
    }
    if (!mobile) box.append(structureActions);
    const list = document.createElement('div');
    list.className = 'span-list';
    for (const [index, span] of (f.spans || []).entries()) {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent =
        (span.kind === 'tunnel' ? '隧道' : span.kind === 'ground' ? '地面' : '桥梁') + ' ' + (index + 1);
      const level = document.createElement('input');
      level.type = 'number';
      level.min = '-20';
      level.max = '20';
      level.step = '1';
      level.title = '该区段的高度层级';
      level.setAttribute('aria-label', `${label.textContent}高度层级`);
      level.value = String(span.level ?? (span.kind === 'bridge' ? 1 : span.kind === 'tunnel' ? -1 : 0));
      level.onchange = () => {
        if (!level.checkValidity()) return;
        edit(() => {
          span.level = Number(level.value);
        }, '修改道路区段高度层级');
      };
      const remove = document.createElement('button');
      remove.textContent = '删除区段';
      remove.dataset.mobileHide = '';
      remove.dataset.removeSpan = span.id;
      remove.onclick = () => edit(() => removeStructureSpan(f, span.id));
      row.append(label, level, remove);
      list.append(row);
    }
    box.append(list);
    const clear = document.createElement('button');
    if (withIds) clear.id = 'clearBridges';
    clear.textContent = '清除全部区段';
    clear.dataset.mobileHide = '';
    clear.disabled = !f.spans?.length;
    clear.onclick = () => edit(() => chosen().forEach((g) => clearStructure(g)));
    box.append(clear);
    return box;
  };
  // Bridge/tunnel spans only change road or rail rendering. Other line kinds
  // do not get the section at all. Roads keep it on their dedicated road page;
  // rails keep it on the layer/rendering page.
  const family = lineFamily(f, featureStyle(project, f));
  if (family === 'road' || family === 'rail') {
    const structureBox = buildStructureBox(true);
    // Roads own the dedicated road page; rail sections belong to the object
    // page so they sit next to the rail tags and structure fields.
    if (family === 'road') structureBox.dataset.inspectorPage = 'road';
    else structureBox.dataset.inspectorPage = 'object';
    $('properties').append(structureBox);
  }
}
export function renderDefaults({
  project,
  active,
  edit,
  refresh = () => {},
  invalidateCache = () => {},
  host = $('properties'),
}) {
  // Custom primitives own their remembered appearance. Project layers saved
  // from them remain ordinary layers and retain the layer style editor.
  if (isCustomObjectCategory(active) || ['svg_path', 'svg_text'].includes(active)) return false;
  for (const batch of [false, true]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = batch ? 'category-style-button' : 'layer-style-button';
    button.textContent = batch ? '类别样式' : '图层样式';
    button.onclick = () => {
      const options = batch
        ? { categoryLayers: categoryStyleLayers(projectCategories(project), category(active, project)).map(layer => layer.id) }
        : {};
      layerStyleDialog(project, active, (values) => {
        // Discard cached tiles before the synchronous repaint after a style edit.
        invalidateCache();
        const ok = edit(() => {
          if (batch) applyCategoryStyleEdit(project, values);
          else applyLayerStyleEdit(project, active, values);
        }, batch ? '编辑类别样式' : '编辑图层样式');
        // Refresh after the dialog closes so cached label placement updates too.
        if (ok) refresh();
        return ok;
      }, options);
    };
    host.append(button);
  }
  return true;
}

const TAG_VIEW_KEY = 'ofmp.inspector-tag-view.v1';

function tagViewFor(categoryId) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(TAG_VIEW_KEY) || '{}');
    return saved?.[categoryId] === 'list' ? 'list' : 'semantic';
  } catch {
    return 'semantic';
  }
}

function rememberTagView(categoryId, view) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(TAG_VIEW_KEY) || '{}');
    saved[categoryId] = view;
    globalThis.localStorage?.setItem(TAG_VIEW_KEY, JSON.stringify(saved));
  } catch {}
}

/**
 * Both tag views write the same `feature.properties` through this helper, so
 * switching between the semantic dropdowns and the raw `key = value` list never
 * loses a value or bypasses the road derivation rules.
 */
const STRUCTURE_TAG_KEYS = ['layer', 'bridge', 'tunnel'];

function readFeatureValue(object, key) {
  if (key === 'structure') return object.structure === 'elevated' ? 'bridge' : object.structure || 'ground';
  if (key === 'layer') return Number.isFinite(object.level) && object.level !== 0 ? String(object.level) : '';
  if (key === 'bridge') return ['bridge', 'elevated'].includes(object.structure) ? 'yes' : '';
  if (key === 'tunnel') return object.structure === 'tunnel' ? 'yes' : '';
  return readView(object, fieldFor(object, key)) ?? '';
}

function writeStructure(object, value) {
  setWholeStructure(object, value === 'elevated' ? 'bridge' : value || 'ground');
  if (object.extensions?.smartPart) markDetachedPartOverride(object, 'structure', 'level');
}

function removeFeatureTag(object, key) {
  if (key === 'layer') {
    object.level = 0;
    if (object.extensions?.smartPart) markDetachedPartOverride(object, 'level');
    return;
  }
  if (key === 'bridge') {
    if (['bridge', 'elevated'].includes(object.structure)) writeStructure(object, 'ground');
    return;
  }
  if (key === 'tunnel') {
    if (object.structure === 'tunnel') writeStructure(object, 'ground');
    return;
  }
  remove(object, fieldFor(object, key));
}

function writeProperty(project, object, key, value) {
  if (!key) return;
  if (key === 'structure') {
    writeStructure(object, value);
    return;
  }
  if (key === 'layer') {
    const level = value === '' ? 0 : Number(value);
    object.level = Number.isFinite(level) ? Math.max(-20, Math.min(20, Math.round(level))) : 0;
    if (object.extensions?.smartPart) markDetachedPartOverride(object, 'level');
    return;
  }
  if (key === 'bridge' || key === 'tunnel') {
    const enabled = value !== '' && value !== 'no';
    if (enabled) writeStructure(object, key);
    else if (
      (key === 'bridge' && ['bridge', 'elevated'].includes(object.structure)) ||
      (key === 'tunnel' && object.structure === 'tunnel')
    )
      writeStructure(object, 'ground');
    return;
  }
  if (value === '') {
    // An empty authored value is an explicit clear when the field declares an
    // empty option; otherwise it removes the field (back to its default).
    const field = resolveField(object.category, key);
    if (field && (field.type !== 'select' || field.options.some(([option]) => option === '')))
      setProperty(object, key, '', project);
    else remove(object, fieldFor(object, key));
  } else if (key === 'driving_side') changeRoadDrivingSide(project, object, value);
  else if (resolveField(object.category, key)) setProperty(object, key, value, project);
  else write(object, freeTag(key), value);
  if (key === 'oneway') {
    markDetachedPartOverride(object, 'direction');
    if (object.extensions?.smartRoad?.enabled) {
      const profile = roadProfile(object, featureStyle(project, object).widthM);
      if (['yes', '-1'].includes(value)) {
        profile.mode = 'oneway';
        profile.onewayDirection = value;
      } else if (profile.mode === 'oneway') profile.mode = 'undivided';
      applyRoadProfile(project, object, profile);
    }
  }
  if (key === 'driving_side' && value) rememberDrivingSide(project, value);
  rememberDefaults(project, object, key);
}

function lockedCategoryTags(objects, project) {
  const ids = new Set(objects.map((object) => object.category));
  if (ids.size !== 1) return new Map();
  const locked = new Map(Object.entries(categorySemantics(objects[0].category)));
  // Derived tags: a composite road owns `oneway`, the administrative tool owns
  // `admin_level`. Both stay visible but cannot be edited from the tag list.
  if (objects.every((object) => object.extensions?.smartRoad?.enabled))
    locked.set(
      'oneway',
      read(objects[0], resolveField(objects[0].category, 'oneway') || freeTag('oneway')) ?? 'no',
    );
  if (isAdministrativePlace(objects[0], project))
    locked.set('admin_level', adminLevel(objects[0], project));
  return locked;
}

export function renderAttributes(f, chosen, { project, edit }) {
  const objects = chosen();
  const container = document.createElement('div');
  container.className = 'semantic-properties';
  const categoryId = objects[0]?.category || f.category;
  const smartRoad = objects.some((object) => object.extensions?.smartRoad?.enabled);

  const fieldsBox = document.createElement('div');
  fieldsBox.className = 'semantic-fields';
  const fields = new Map();
  for (const object of objects)
    for (const field of propertyFields(object.category)) {
      // Smart-road direction is authored by the cross-section profile; the
      // object page only shows the raw tag in list view.
      if (field.key === 'oneway' && smartRoad) continue;
      if (!fields.has(field.key)) fields.set(field.key, field);
    }
  // Roads and rails expose the same structure/level values as the layer page;
  // both views read and write f.structure / f.level, so they stay in sync.
  const structureExtras = f.geometry === 'line' &&
    (isRoad(f.category) || isRail(f.category)) && !f.extensions?.smartRoad?.enabled;
  const extraFields = structureExtras
    ? [
        {
          key: 'structure',
          label: '结构',
          type: 'select',
          options: [['ground', '地面 / 普通'], ['bridge', '桥梁'], ['tunnel', '隧道']],
        },
        { key: 'level', label: '高度层级', type: 'integer', min: -20, max: 20 },
      ]
    : [];
  for (const field of [...fields.values(), ...extraFields]) {
    const label = document.createElement('label');
    label.append(document.createTextNode(field.label));
    let input;
    if (field.type === 'select') {
      input = document.createElement('select');
      for (const [value, title] of field.options) input.add(new Option(title, value));
      const raw = readFeatureValue(f, field.key);
      if (!field.options.some(([value]) => value === String(raw)) && raw !== '')
        input.add(new Option('原始值：' + raw, raw));
    } else {
      input = document.createElement('input');
      input.type = ['number', 'integer'].includes(field.type) ? 'number' : 'text';
      if (input.type === 'number') {
        input.min = field.min ?? '0';
        if (field.max !== undefined) input.max = String(field.max);
        input.step = 'any';
      }
    }
    input.dataset.property = field.key;
    const applicable = extraFields.includes(field)
      ? objects
      : objects.filter((object) =>
          propertyFields(object.category).some((item) => item.key === field.key),
        );
    const values = applicable.map((object) => readFeatureValue(object, field.key));
    const shared = values.length && values.every((value) => value === values[0]);
    if (!shared && values.length > 1) {
      if (field.type === 'select') input.add(new Option('', '__mixed__'), 0);
      input.value = field.type === 'select' ? '__mixed__' : '';
    } else input.value = values[0] ?? '';
    input.onchange = () => {
      if (input.value === '__mixed__') return;
      edit(() =>
        (extraFields.includes(field)
          ? chosen()
          : chosen().filter((g) => propertyFields(g.category).some((k) => k.key === field.key))
        ).forEach((g) => writeProperty(project, g, field.key, input.value)),
      );
      if (field.type === 'integer' && input.value !== '') input.value = String(Math.round(Number(input.value)));
    };
    label.append(input);
    fieldsBox.append(label);
  }
  if (smartRoad) {
    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = '通行方向由断面控制';
    fieldsBox.append(note);
  }

  const locked = lockedCategoryTags(objects, project);
  const semanticKeys = new Set(fields.keys());
  if (structureExtras) for (const key of STRUCTURE_TAG_KEYS) semanticKeys.add(key);
  const listBox = document.createElement('div');
  listBox.className = 'tag-list';
  // A row only exists in the model once both its key and value are authored.
  // Clean up abandoned custom rows, but never drop the row that is still being
  // filled in, and never touch semantic / entity-determined columns.
  const pruneIncomplete = (except = null) => {
    for (const row of listBox.querySelectorAll('.tag-row[data-tag-custom]')) {
      if (row === except) continue;
      const key = row.querySelector('[data-tag-key]')?.value.trim();
      const value = row.querySelector('[data-tag-value]')?.value.trim();
      if (!key || !value) row.remove();
    }
  };
  const makeRow = (key, value, { readOnly = false, custom = false } = {}) => {
    const row = document.createElement('div');
    row.className = readOnly ? 'tag-row tag-locked' : 'tag-row';
    if (custom) row.dataset.tagCustom = '';
    const keyInput = document.createElement('input');
    keyInput.dataset.tagKey = '';
    keyInput.value = key;
    keyInput.placeholder = '键';
    const valueInput = document.createElement('input');
    valueInput.dataset.tagValue = '';
    valueInput.value = value;
    valueInput.placeholder = '值';
    const separator = document.createElement('span');
    separator.textContent = '=';
    if (readOnly) {
      keyInput.disabled = valueInput.disabled = true;
      row.title = '由所属图层 / 关系类型决定';
      row.append(keyInput, separator, valueInput);
      return row;
    }
    let currentKey = key;
    const commit = () => {
      const nextKey = keyInput.value.trim();
      if (!nextKey || locked.has(nextKey)) return;
      const nextValue = valueInput.value;
      edit(() => {
        for (const object of objects) {
          if (currentKey !== nextKey) removeFeatureTag(object, currentKey);
          writeProperty(project, object, nextKey, nextValue);
        }
      }, '修改标签');
      currentKey = nextKey;
      pruneIncomplete(row);
    };
    // Switching from the key box to the value box must not discard a custom
    // tag that is only half filled in. Wait until both sides have content.
    keyInput.onchange = () => {
      if (!keyInput.value.trim() || !valueInput.value.trim()) {
        pruneIncomplete(row);
        return;
      }
      commit();
    };
    valueInput.onchange = () => {
      if (!keyInput.value.trim()) {
        pruneIncomplete(row);
        return;
      }
      commit();
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    if (custom) {
      remove.dataset.tagRemove = '';
      remove.textContent = '×';
      remove.title = '删除标签';
      remove.onclick = () => {
        edit(() => {
          for (const object of objects) removeFeatureTag(object, currentKey);
        }, '删除标签');
        row.remove();
      };
    } else {
      remove.dataset.tagClear = '';
      remove.textContent = '🗑';
      remove.title = '删除值';
      remove.onclick = () => {
        const targetKey = keyInput.value.trim();
        if (!targetKey) return;
        edit(() => {
          for (const object of objects) removeFeatureTag(object, targetKey);
        }, '删除标签');
        valueInput.value = '';
      };
    }
    row.append(keyInput, separator, valueInput, remove);
    return row;
  };

  for (const [key, value] of locked) listBox.append(makeRow(key, String(value), { readOnly: true }));
  // Semantic fields exist even before a value is authored. Show their keys in
  // the tag list with an empty value so the raw view is a complete mirror.
  for (const key of semanticKeys) {
    if (locked.has(key)) continue;
    const values = objects.map((object) => readFeatureValue(object, key));
    const shared = values.length && values.every((value) => value === values[0]) ? values[0] : '';
    listBox.append(makeRow(key, shared));
  }
  const customKeys = new Set();
  for (const object of objects)
    for (const key of Object.keys(propertyView(object)))
      if (key !== 'name' && !locked.has(key) && !semanticKeys.has(key)) customKeys.add(key);
  for (const key of customKeys) {
    const values = objects.map((object) => readFeatureValue(object, key));
    const shared = values.length && values.every((value) => value === values[0]) ? values[0] : '';
    listBox.append(makeRow(key, shared, { custom: true }));
  }

  const listPanel = document.createElement('div');
  listPanel.className = 'tag-list-panel';
  const actions = document.createElement('div');
  actions.className = 'tag-list-actions';
  const add = document.createElement('button');
  add.type = 'button';
  add.dataset.tagAdd = '';
  add.textContent = '添加标签 +';
  add.title = '添加标签';
  add.setAttribute('aria-label', '添加标签');
  add.onclick = () => {
    pruneIncomplete();
    const row = makeRow('', '', { custom: true });
    listBox.append(row);
    row.querySelector('[data-tag-key]')?.focus();
  };
  actions.append(add);
  listPanel.append(listBox, actions);

  const switchBox = document.createElement('div');
  switchBox.className = 'tag-view-switch';
  switchBox.setAttribute('role', 'tablist');
  const semanticButton = document.createElement('button');
  semanticButton.type = 'button';
  semanticButton.dataset.tagView = 'semantic';
  semanticButton.textContent = '语义';
  const listButton = document.createElement('button');
  listButton.type = 'button';
  listButton.dataset.tagView = 'list';
  listButton.textContent = '标签';
  const applyView = (view) => {
    container.dataset.tagView = view;
    fieldsBox.hidden = view === 'list';
    listPanel.hidden = view !== 'list';
    for (const button of [semanticButton, listButton])
      button.classList.toggle('active', button.dataset.tagView === view);
  };
  semanticButton.onclick = () => {
    applyView('semantic');
    rememberTagView(categoryId, 'semantic');
  };
  listButton.onclick = () => {
    applyView('list');
    rememberTagView(categoryId, 'list');
  };
  switchBox.append(semanticButton, listButton);
  applyView(tagViewFor(categoryId));

  container.append(switchBox, fieldsBox, listPanel);
  $('properties').insertBefore(container, $('properties').querySelector('.button-row'));
}
