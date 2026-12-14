import { category, addFeature } from '../../editor/model/model.js';
import {
  roadProfile,
  roadWidthMeters,
  smartRoadAllowed,
  drawingSmartRoadEnabled,
  drawingRoadProfile,
  setDrawingProfilePreview,
  applyRoadProfile,
  withMainRoadWidth,
  rememberProfile,
  toggleSmartRoad,
} from '../model/profile.js';
import { setRoadPreview, materializeRoad } from '../model/derived-project.js';
import { roadTypes } from '../../editor/model/catalog.js';
import { isRoad } from '../../editor/model/catalog.js';
import { objectPropertyAllowed } from '../../editor/model/style-resolver.js';
import { propertyFields, rememberDefaults } from '../../editor/model/properties.js';
import { rememberDrivingSide } from '../../editor/model/driving-side.js';
import { markDetachedPartOverride } from '../model/detach-part.js';
import { planetRoadEditorScale, transformRoadMetrics } from '../../planet/road-metrics.js';

const fields = [
  ['mainWidth', '主路宽度 / m', 'number'],
  ['medianWidth', '中央隔离带宽度 / m', 'number'],
  ['sideLeft', '左侧辅路', 'checkbox'],
  ['sideRight', '右侧辅路', 'checkbox'],
  ['sideWidth', '辅路宽度 / m', 'number'],
  ['sideGap', '辅路距主路 / m', 'number'],
  ['sideType', '辅路图层', roadTypes.filter(([id]) => !id.endsWith('_link')).map(([id, name]) => [id, name])],
  [
    'sideStructure',
    '辅路结构',
    [
      ['ground', '地面辅路'],
      ['follow', '跟随主路结构'],
    ],
  ],
  ['sidewalkLeft', '左侧人行道', 'checkbox'],
  ['sidewalkRight', '右侧人行道', 'checkbox'],
  ['sidewalkWidth', '人行道宽度 / m', 'number'],
  ['cycleLeft', '左侧自行车道', 'checkbox'],
  ['cycleRight', '右侧自行车道', 'checkbox'],
  ['cycleWidth', '自行车道宽度 / m', 'number'],
];

// The inspector exposes one physical carriageway width. Directional values
// remain internal so divided roads continue to render symmetrically.
const mainWidth = (profile) => Number(profile.forwardWidth) || 0;
const toMetres = (value, scale) => scale === 1 ? value : Number((value / scale).toPrecision(14));

export function roadControls({
  project,
  feature,
  features = feature ? [feature] : [],
  active,
  edit,
  redraw,
  select,
  selectSideRange,
  smartContext,
  crossingContext,
}) {
  const id = feature?.category || active;
  if (!isRoad(id)) return null;
  const roadTargets = (features.length ? features : feature ? [feature] : []).filter(
    (item) => item?.geometry === 'line' && isRoad(item.category),
  );
  const root = document.createElement('div');
  const stylePolicy = project.extensions?.stylePolicies?.[id] || {};
  const allowObjectWidth = (roadTargets.length ? roadTargets : [{ category: id }]).every((item) =>
    objectPropertyAllowed(project, item, 'widthM'),
  );
  root.className = 'road-property-controls';
  const road = document.createElement('details');
  road.className = 'property-section road-controls';
  road.open = true;
  road.innerHTML = '<summary>道路</summary>';
  const canUseSmart =
    smartRoadAllowed(project, id) &&
    (!feature || roadTargets.every((item) => smartRoadAllowed(project,item.category) && !item.extensions?.smartPart));
  const smartActive =
    canUseSmart && (feature ? !!feature.extensions?.smartRoad?.enabled : drawingSmartRoadEnabled(project, id));
  if (canUseSmart) {
    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'smart-road-toggle';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.dataset.smartRoadEnabled = 'true';
    toggle.checked = smartActive;
    toggle.onchange = () =>
      edit(() => {
        setDrawingProfilePreview(project, id, null);
        for (const target of roadTargets) setDrawingProfilePreview(project, target.id, null);
        if (!feature) toggleSmartRoad(project, id, toggle.checked);
        else for (const item of roadTargets)
          toggleSmartRoad(project, item, toggle.checked, smartContext?.(item), crossingContext?.(item));
      }, '切换智能道路');
    toggleLabel.append('复合道路', toggle);
    road.append(toggleLabel);
  }
  const common = (read) => {
    const values = roadTargets.map(read);
    return values.length && values.every((value) => value === values[0]) ? values[0] : '';
  };
  const widthLabel = document.createElement('label');
  widthLabel.append(document.createTextNode('道路宽度 / m'));
  const widthInput = document.createElement('input');
  widthInput.type = 'number';
  widthInput.dataset.roadWidth = 'true';
  widthInput.min = '0.01';
  widthInput.step = 'any';
  widthInput.value = feature
    ? common((item) => toMetres(roadWidthMeters(item, project.styles[item.category]?.widthM ?? category(item.category).widthM),
      planetRoadEditorScale(project, item)))
    : (project.defaults?.[id]?.style?.widthM ?? project.styles[id]?.widthM ?? category(id).widthM);
  widthInput.onchange = () => {
    const width = Number(widthInput.value);
    if (!Number.isFinite(width) || width <= 0) return;
    const styleFeatureIds = feature && roadTargets.every((item) =>
      !item.extensions?.smartRoad?.enabled && !item.extensions?.smartPart?.materialized)
      ? roadTargets.map((item) => item.id) : null;
    edit(() => {
      if (!feature) {
        project.defaults[id] ??= {};
        project.defaults[id].style = { ...project.defaults[id].style, widthM: width };
      } else
        for (const item of roadTargets) {
          const workingWidth = width * planetRoadEditorScale(project, item);
          if (item.extensions?.smartRoad?.enabled) {
            // Scale the saved directional widths once, then apply one profile
            // update. The old path mutated the profile and immediately read it
            // again, causing two cross-section/reflow passes for every width
            // change and making the inspector feel frozen on long roads.
            const profile = roadProfile(item);
            const total = profile.forwardWidth + (profile.mode === 'oneway' ? 0 : profile.backwardWidth);
            if (total > 0) {
              profile.forwardWidth *= workingWidth / total;
              if (profile.mode !== 'oneway') profile.backwardWidth *= workingWidth / total;
            }
            const context = smartContext?.(item);
            applyRoadProfile(project, item, profile, context ? { ...context, skipDedupe: true } : { skipDedupe: true });
          } else item.style = { ...item.style, widthM: workingWidth };
          if (item.extensions?.smartPart?.materialized) markDetachedPartOverride(item, 'width');
          rememberDefaults(project, item);
        }
    }, '修改道路宽度', { styleFeatureIds });
  };
  widthLabel.append(widthInput);
  widthLabel.hidden = smartActive || !allowObjectWidth;
  if (!smartActive && allowObjectWidth) road.append(widthLabel);
  root.append(road);
  // Selected roads keep their OSM fields on the object page, next to the free
  // tag list. Only drawing defaults (no feature) still own the semantic inputs,
  // because there is no object yet to carry them.
  if (!feature) {
    const roadFields = new Map();
    for (const field of propertyFields(id))
      if (!['ref', 'description', 'highway'].includes(field.key) && !(field.key === 'oneway' && smartActive))
        roadFields.set(field.key, field);
    const attributes = document.createElement('div');
    attributes.className = 'road-attribute-controls';
    for (const field of roadFields.values()) {
      const label = document.createElement('label');
      label.append(document.createTextNode(field.label));
      const input = document.createElement(field.type === 'select' ? 'select' : 'input');
      if (field.type === 'select') for (const [value, title] of field.options) input.add(new Option(title, value));
      else {
        input.type = ['number', 'integer'].includes(field.type) ? 'number' : 'text';
        if (input.type === 'number') input.step = 'any';
      }
      input.dataset.property = field.key;
      input.value = project.defaults?.[id]?.properties?.[field.key] ?? field.defaultValue ?? '';
      input.onchange = () => {
        edit(() => {
          project.defaults[id] ??= {};
          project.defaults[id].properties ??= {};
          project.defaults[id].properties[field.key] = input.value;
          if (field.key === 'driving_side') rememberDrivingSide(project, input.value);
        }, '修改道路属性');
        if (field.type === 'integer' && input.value !== '') input.value = String(Math.round(Number(input.value)));
      };
      label.append(input);
      attributes.append(label);
    }
    root.append(attributes);
  }

  const showSmart = smartActive;
  // The frontage section is only meaningful for a composite road; do not leave
  // an empty placeholder group on ordinary roads.
  if (!showSmart) return root;
  const targets = roadTargets.filter(
    (item) => item?.category === id && item.geometry === 'line' && !item.extensions?.smartPart,
  );
  const width = feature
    ? roadWidthMeters(feature, project.styles[id]?.widthM ?? category(id).widthM)
    : (project.defaults?.[id]?.style?.widthM ?? project.styles[id]?.widthM ?? category(id).widthM);
  const source = feature || { category: id, extensions: { smartRoad: drawingRoadProfile(project, id, width) } };
  let profile = { ...roadProfile(source, width), version: 2, mode: 'undivided' };
  const inputScale = planetRoadEditorScale(project, feature);
  const profileFor = target => {
    const scale = planetRoadEditorScale(project, target) / inputScale;
    if (scale === 1) return profile;
    const copy = { ...profile };
    transformRoadMetrics({ extensions: { smartRoad: copy } }, scale);
    return copy;
  };
  const section = document.createElement('div');
  section.className = 'smart-road-controls';
  const controls = new Map();
  let sideCard = null;
  let previewTimer = null;
  const schedulePreviewRedraw = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = null;
      redraw();
    }, 80);
  };
  const updateVisibility = () => {
    const hasSide = profile.sideLeft || profile.sideRight;
    const hasWalk = profile.sidewalkLeft || profile.sidewalkRight;
    const hasCycle = profile.cycleLeft || profile.cycleRight;
    if (sideCard) sideCard.hidden = !hasSide;
    for (const [key, input] of controls) {
      input.closest('label').hidden =
        (!allowObjectWidth &&
          ['mainWidth', 'medianWidth', 'sideWidth', 'sideGap', 'sidewalkWidth', 'cycleWidth'].includes(
            key,
          )) ||
        (['sideWidth', 'sideGap', 'sideType', 'sideStructure'].includes(key) && !hasSide) ||
        (key === 'sidewalkWidth' && !hasWalk) ||
        (key === 'cycleWidth' && !hasCycle);
    }
    const main = controls.get('mainWidth');
    if (main) main.value = String(toMetres(mainWidth(profile), inputScale));
  };
  const clearPreview = () => {
    clearTimeout(previewTimer);
    previewTimer = null;
    for (const target of targets) {
      setRoadPreview(project, target.id, null);
      setDrawingProfilePreview(project, target.id, null);
    }
    if (!feature) setDrawingProfilePreview(project, id, null);
  };
  for (const [key, text, type] of fields) {
    const label = document.createElement('label');
    const title = document.createElement('span');
    title.textContent = text;
    const input = document.createElement(Array.isArray(type) ? 'select' : 'input');
    input.dataset.smartRoad = key;
    if (Array.isArray(type)) for (const [value, name] of type) input.add(new Option(name, value));
    else input.type = type;
    if (type === 'checkbox') input.checked = profile[key];
    else input.value = type === 'number' && key !== 'mainWidth' ? toMetres(profile[key], inputScale) : profile[key];
    if (type === 'number') {
      input.min = key === 'sideGap' ? '-100' : '0';
      input.max = '200';
      input.step = 'any';
    }
    const read = () => {
      if (!input.checkValidity() || (type === 'number' && input.value === '')) return false;
      const value = type === 'checkbox' ? input.checked : type === 'number' ? +input.value * inputScale : input.value;
      const update = key === 'mainWidth' ? withMainRoadWidth(profile, value) : { [key]: value };
      profile = roadProfile(
        {
          ...source,
          extensions: {
            smartRoad: {
              ...profile,
              ...update,
            },
          },
        },
        width,
      );
      profile.version = 2;
      profile.mode = 'undivided';
      updateVisibility();
      return true;
    };
    input.oninput = () => {
      if (!read()) return;
      if (targets.length && project.extensions?.display?.smartRoadPreview !== false) {
        for (const target of targets) {
          const preview = profileFor(target);
          setRoadPreview(project, target.id, preview);
          setDrawingProfilePreview(project, target.id, preview);
        }
        schedulePreviewRedraw();
      } else if (!feature) {
        setDrawingProfilePreview(project, id, profile);
        schedulePreviewRedraw();
      }
    };
    input.onchange = () => {
      if (!read()) return;
      clearPreview();
      edit(() => {
        if (targets.length) {
          for (const target of targets) applyRoadProfile(project, target, profileFor(target), smartContext?.(target));
        } else {
          rememberProfile(project, { category: id, extensions: { smartRoad: profile } });
        }
      }, '调整智能道路');
    };
    input.onkeydown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      clearPreview();
      redraw();
      profile = roadProfile(source, width);
      if (type === 'checkbox') input.checked = profile[key];
      else input.value = type === 'number' ? toMetres(key === 'mainWidth' ? mainWidth(profile) : profile[key], inputScale) : profile[key];
      updateVisibility();
    };
    label.append(title, input);
    section.append(label);
    controls.set(key, input);
  }
  if (feature?.extensions?.smartRoad?.enabled && targets.length === 1) {
    const rangeSide = document.createElement('select');
    rangeSide.setAttribute('aria-label', '辅路区段侧别');
    for (const [id, text] of [
      ['both', '双侧辅路'],
      ['left', '左侧辅路'],
      ['right', '右侧辅路'],
    ])
      rangeSide.add(new Option(text, id));
    sideCard = document.createElement('details');
    sideCard.open = true;
    sideCard.className = 'property-section side-range-controls';
    sideCard.innerHTML = '<summary>辅路区段</summary>';
    root.append(sideCard);
    sideCard.append(rangeSide);
    const actions=document.createElement('div');actions.className='button-row';sideCard.append(actions);
    for (const [enabled, text] of [
      [true, '设置辅路区段'],
      [false, '清除辅路区段'],
    ]) {
      const button = document.createElement('button');
      button.textContent = text;
      button.dataset.sideRange = String(enabled);
      button.onclick = () => selectSideRange(feature, enabled, rangeSide.value);
      actions.append(button);
    }
  }
  updateVisibility();
  road.insertBefore(section,widthLabel.parentNode===road?widthLabel:[...road.children].find(el=>el.tagName==='LABEL'&&!el.classList.contains('smart-road-toggle'))||null);
  return root;
}
