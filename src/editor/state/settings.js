import { INTERFACE_DEFAULTS, INTERFACE_COMPONENTS, RENDER_QUALITY_SCALE } from './interface-components.js';
import {displayZoomOverride}from './display-zoom.js';
import { normalizeSavedBinding, shortcutKeyPattern } from '../input/bindings.js';
import { COMMAND_DEFAULTS } from '../input/command-shortcuts.js';
import { OSM_CARTO_STYLE } from '../model/style-resource.js';

// Kept readable in old files, but appearance is now owned by each .style layer.
// Fallback values remain internal defaults; saved legacy global overrides must
// not defeat a layer's zoom ranges, structure style or label configuration.
export const RETIRED_DISPLAY_SETTINGS = Object.freeze(['roadZoomOffset', 'bridgeMinZoom',
  'railSimplifyZoom', 'labelSpacingPx', 'arrowSpacingPx', 'roadEdgePx']);
export const SHORTCUT_VERSION = 5;

export const DEFAULT_SETTINGS = Object.freeze({
  ...INTERFACE_DEFAULTS,
  exportQuality: 92,
  arrowSpacingPx: 140,
  arrowMinZoom: 17,
  roadEdgePx: 1,
  lodEnabled: true,
  roadZoomOffset: 0,
  labelCollision: true,
  railSimplifyZoom: 12,
  bridgeMinZoom: 15,
  showStructureLevelPrompt: true,
  labelSpacingPx: 280,
  doubleClickDraw: true,
  clickInsertNode: true,
  lineDragAction: 'insert',
  tapInsertNodeKey: '',
  tapMoveNodeKey: '',
  directionModifier: 'shift',
  boxFullyInside: true,
  boxFreeform: false,
  autoMultiSelectTurnout: true,
  autoMultiSelectEngineering: false,
  boxSameLayer: false,
  boxSameSublayer: false,
  allowCopyToSVG: false,
  pasteToLastLayer: true,
  autosaveEnabled: true,
  autosaveMinutes: 5,
  drivingSide: 'right',
  snapEdge: 'off',
  smartSnap: true,
  snapSameLayer: false,
  snapNodesOnly: false,
  snapSameLevel: false,
  snapRadius: 12,
  favorites: null,
  minZoom: {},
  smartRoadPreview: true,
  engineeringReverseRadiusInput: false,
  engineeringBisectorSnapping: true,
  engineeringRadiusLabels: true,
  quickPreviewContinuations: true,
  quickPreviewArcToLine: true,
  quickPreviewSameArc: false,
  quickPreviewReverseArc: true,
  quickPreviewLineToArc: true,
  smartRoadAllTypes: false,
  simplifyTolerance: 0.2,
  smoothTolerance: 10,
  objectDragModifier: 'shift',
  drawSnapModifier: 'ctrl',
  shortcuts: Object.freeze({
    ...COMMAND_DEFAULTS,
    boolean: 'ctrl+shift+b',
    simplify: 'g',
    smooth: 'h',
    draw: 'tab',
    chooseLayer: '',
    searchLayer: 'space',
    marker: 'n',
    measure: 'm',
    zoning: 'z',
    water: 'w',
    district: 's',
    construction: 'c',
    transport: 't',
    road: 'r',
    amenity: 'a',
    custom: 'x',
    insertNode: 'i',
    connect: 'j',
    disconnect: 'p',
    reverse: 'v',
    connector: 'l',
    joinRoad: 'k',
    roundabout: 'o',
    orthogonal: 'd',
    engineering: 'e',
    fill: 'f',
    engineeringLine: 'f1',
    engineeringCircle: 'f2',
    engineeringArc: 'f3',
    engineeringTrim: 'f4',
    engineeringBox: 'f5',
    engineeringQuick: 'q',
    engineeringSpiral: 'y',
    bridge: 'b',
    tunnel: 'u',
    confirmLayer: 'enter',
    restyle: 'alt',
    finish: 'enter',
    cancel: 'escape',
    continue: 'tab',
    save: 'ctrl+s',
    new: 'ctrl+n',
    open: 'ctrl+o',
    undo: 'ctrl+z',
    redo: 'ctrl+shift+z',
    copy: 'ctrl+c',
    cut: 'ctrl+x',
    paste: 'ctrl+v',
    pasteInPlace: 'ctrl+alt+v',
    delete: 'delete',
    fit: COMMAND_DEFAULTS.fit,
  }),
});

export const SIMPLIFY_TOLERANCE_LABEL = '最大允许偏差';
export const MAX_SIMPLIFY_TOLERANCE = 1_000_000;
export const validSimplifyTolerance = (value) => Number.isFinite(value) && value > 0 && value <= MAX_SIMPLIFY_TOLERANCE;
export function simplifyTolerance(project) {
  const value = Number(project.extensions?.display?.simplifyTolerance);
  return validSimplifyTolerance(value) ? value : DEFAULT_SETTINGS.simplifyTolerance;
}
export function rememberSimplifyTolerance(project, value) {
  if (!validSimplifyTolerance(value) || simplifyTolerance(project) === value) return false;
  (project.extensions.display ??= {}).simplifyTolerance = value;
  return true;
}
const retiredDisplayFallbacks = Object.freeze(Object.fromEntries(
  RETIRED_DISPLAY_SETTINGS.map(key => [key, DEFAULT_SETTINGS[key]])));
let renderSettings = null;
// Only pure synchronous rendering shares this view. In-place settings edits,
// imports and undo are always re-read in the next frame, without revision flags.
export function withSettingsCache(callback) {
  if (renderSettings) return callback();
  renderSettings = new WeakMap();
  try { return callback(); } finally { renderSettings = null; }
}
export const settings = (p) => {
  const owner = p.extensions?.display || p;
  if (renderSettings?.has(owner)) return renderSettings.get(owner);
  const shortcutOverrides = p.extensions?.display?.shortcuts || {};
  const shortcuts = { ...DEFAULT_SETTINGS.shortcuts, ...shortcutOverrides };
  const shortcutVersion = Number(p.extensions?.display?.shortcutVersion || 0);
  if (shortcutVersion < 5) {
    if (shortcutOverrides.searchLayer === 'shift+space') shortcuts.searchLayer = DEFAULT_SETTINGS.shortcuts.searchLayer;
    if (shortcutOverrides.searchObject === 'alt+space') shortcuts.searchObject = DEFAULT_SETTINGS.shortcuts.searchObject;
  }
  if (shortcutVersion < 4) {
    if (shortcutOverrides.stylePresetDark === 'ctrl+alt+3') shortcuts.stylePresetDark = COMMAND_DEFAULTS.stylePresetDark;
    if (shortcutOverrides.stylePresetBright === 'ctrl+alt+4') shortcuts.stylePresetBright = COMMAND_DEFAULTS.stylePresetBright;
  }
  // Migrate prior flip defaults that collided with snapshots and paste-in-place.
  // Custom bindings are preserved.
  if (['ctrl+alt+h', 'ctrl+alt+shift+h'].includes(shortcutOverrides.flipHorizontal))
    shortcuts.flipHorizontal = DEFAULT_SETTINGS.shortcuts.flipHorizontal;
  if (['ctrl+alt+v', 'ctrl+alt+shift+v'].includes(shortcutOverrides.flipVertical))
    shortcuts.flipVertical = DEFAULT_SETTINGS.shortcuts.flipVertical;
  if (shortcuts.railwayPlatform === '-') shortcuts.railwayPlatform = COMMAND_DEFAULTS.railwayPlatform;
  const legacy = shortcutVersion < 2;
  if (legacy && shortcuts.fit === 'f') shortcuts.fit = DEFAULT_SETTINGS.shortcuts.fit;
  // One action binding owns starting, continuing and administrative drawing.
  shortcuts.continue = shortcuts.draw;
  if (legacy && shortcuts.boolean === 'f') shortcuts.boolean = DEFAULT_SETTINGS.shortcuts.boolean;
  if (legacy && shortcutOverrides.fill === 'y') shortcuts.fill = 'f';
  delete shortcuts.select;
  delete shortcuts.tabStyle;
  delete shortcuts.pan;
  delete shortcuts.deleteSpan;
  delete shortcuts.station;
  delete shortcuts.split;
  delete shortcuts.railway;
  if (legacy && shortcuts.engineeringSpiral === 'q' && shortcuts.engineeringQuick === 'q') shortcuts.engineeringSpiral = DEFAULT_SETTINGS.shortcuts.engineeringSpiral;
  delete shortcuts.railwaySmooth;
  delete shortcuts.turnoutReverse;
  const retiredBindings = {
    railwayDouble: ['f2', 'ctrl+shift+d', 'ctrl+1'], railwayTurnout: ['f3', 'ctrl+shift+t', 'ctrl+2'],
    railwayPlatform: ['f4', 'ctrl+shift+p', 'ctrl+3'], hideLayer: ['ctrl+shift+1'], lockLayer: ['ctrl+shift+2'],
    layerOpacity: ['ctrl+shift+3'], viewOnly: ['ctrl+shift+4'], resetLayers: ['ctrl+shift+5'],
  };
  if (legacy) for (const [name, keys] of Object.entries(retiredBindings))
    if (keys.includes(shortcuts[name])) shortcuts[name] = COMMAND_DEFAULTS[name];
  if (legacy && shortcuts.district === 'd') shortcuts.district = 's';
  if (shortcuts.marker === 'm' &&
    p.extensions?.display?.shortcuts?.measure === undefined)
    shortcuts.marker = 'n';
  // Projects created before the search shortcut existed used Space for the
  // layer picker.  Migrate only that legacy implicit binding; preserve an
  // explicit pair of user bindings when the project stores searchLayer.
  if (shortcuts.chooseLayer === 'space' && shortcutOverrides.searchLayer === undefined)
    shortcuts.chooseLayer = '';
  const savedDisplay = p.extensions?.display || {};
  const result = { ...DEFAULT_SETTINGS, ...savedDisplay,
    autoMultiSelectEngineering: savedDisplay.autoMultiSelectEngineering ??
      !!globalThis.document?.documentElement?.classList.contains('android-editor'),
    ...retiredDisplayFallbacks, shortcuts };
  renderSettings?.set(owner, result);
  return result;
};
export const osmZoom = (scale) => displayZoomOverride()??Math.log2(Math.max(1e-9, scale) * 156543.033928);
// OSM Carto roads.mss: z6 major roads, z8 primary, z9 secondary, z10 tertiary,
// z10 road links, z12 local roads, z13 tracks/cycleways, z14 paths/service roads.
// Specialized values without their own Carto rule inherit the corresponding family.
export const ROAD_MIN_ZOOM = Object.freeze({
  motorway: 6,
  trunk: 6,
  primary: 8,
  secondary: 9,
  tertiary: 10,
  unclassified: 12,
  street: 12,
  motorway_link: 10,
  trunk_link: 10,
  primary_link: 10,
  secondary_link: 10,
  tertiary_link: 10,
  living_street: 13,
  service: 14,
  pedestrian: 14,
  track: 13,
  road: 14,
  bus_guideway: 13,
  raceway: 12,
  construction: 13,
  footway: 14,
  bridleway: 13,
  steps: 14,
  path: 14,
  cycleway: 13,
});
const ROAD_RANK = {
  motorway: 100,
  motorway_link: 99,
  trunk: 90,
  trunk_link: 89,
  primary: 80,
  primary_link: 79,
  secondary: 70,
  secondary_link: 69,
  tertiary: 60,
  tertiary_link: 59,
  unclassified: 50,
  street: 45,
  living_street: 40,
  service: 30,
};
export const roadPaintOrder = (a, b) => (ROAD_RANK[a.category] ?? 10) - (ROAD_RANK[b.category] ?? 10);
export const TRANSPORT_MIN_ZOOM = {
  rail_highspeed: 6,
  rail: 7,
  rail_branch: 10,
  rail_industrial: 13,
  narrow_gauge: 12,
  light_rail: 11,
  metro: 11,
  tram: 13,
  monorail: 12,
  funicular: 13,
  rail_preserved: 12,
  rail_construction: 12,
  rail_disused: 14,
  ferry: 8,
  rail_station: 12,
  rail_crossing: 16,
  metro_station: 14,
};
export const FACILITY_MIN_ZOOM = {
  airport: 10,
  hospital: 13,
  university: 12,
  stadium: 12,
  school: 15,
  hotel: 15,
  museum: 14,
  attraction: 13,
  viewpoint: 14,
  police: 15,
  fire_station: 15,
  townhall: 14,
  library: 16,
  bus_stop: 16,
  fuel: 16,
  restaurant: 16,
  cafe: 17,
  atm: 17,
  bench: 18,
  waste_basket: 19,
  bollard: 19,
};
export const roadMinZoom = (id) => ROAD_MIN_ZOOM[id] ?? 14;
export function defaultPriority(f, project = null) {
  if (Object.hasOwn(ROAD_MIN_ZOOM, f.category)) return Math.max(20, 100 - (roadMinZoom(f.category) - 6) * 8);
  if (typeof f.category === 'string' && f.category.startsWith('label_'))
    return Number(
      (project?.extensions?.stylePolicies?.[f.category]?.allowLabelPriority === true
        ? OSM_CARTO_STYLE.styles[f.category]?.label?.priority
        : project?.styles?.[f.category]?.label?.priority) ?? 60,
    );
  if (f.category === 'sea') return 90;
  if (f.category === 'island') return 70;
  if (f.category === 'water') return 65;
  if (f.category === 'river') return 60;
  if (TRANSPORT_MIN_ZOOM[f.category] !== undefined) return Math.max(25, 90 - (TRANSPORT_MIN_ZOOM[f.category] - 6) * 5);
  if (FACILITY_MIN_ZOOM[f.category] !== undefined) return Math.max(10, 90 - (FACILITY_MIN_ZOOM[f.category] - 6) * 6);
  return (
    { motorway: 80, trunk: 75, primary: 65, secondary: 55, tertiary: 45, rail: 60, metro: 55, street: 35 }[
      f.category
    ] ?? 25
  );
}
export function baseMinimumZoom(c, p) {
  const config = settings(p);
  if (typeof c?.id === 'string' && c.id.startsWith('label_')) {
    if (config.minZoom[c.id] !== undefined) return +config.minZoom[c.id];
    if (p?.extensions?.display?.minZoom?.[c.id] !== undefined) return +p.extensions.display.minZoom[c.id];
    return Number(p?.styles?.[c.id]?.label?.minZoom ?? 0);
  }
  if (config.minZoom[c.id] !== undefined) return +config.minZoom[c.id];
  if (c.group === '路网') return roadMinZoom(c.id);
  if (FACILITY_MIN_ZOOM[c.id] !== undefined) return FACILITY_MIN_ZOOM[c.id];
  return (
    c.minZoom ??
    TRANSPORT_MIN_ZOOM[c.id] ??
    { 设施: 16, 建筑: 16, 用地: 10, 休闲: 12, 自然: 10, 标记: 10, 水系: 6, 特殊线条: 8 }[c.group] ??
    0
  );
}
export function minimumZoom(c, p, override) {
  const config = settings(p);
  if (!config.lodEnabled) return -Infinity;
  const base = override ?? baseMinimumZoom(c, p);
  return Math.max(0, Math.min(24, base));
}
const heldSettings = ['objectDragModifier', 'drawSnapModifier', 'directionModifier'];
const nodeKeySettings = ['tapInsertNodeKey', 'tapMoveNodeKey'];
const settingsError = (_, message) => { throw Error(message); };
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const numericRanges = {
  sketchPixelSize: [0.01, 1000],
  sketchOpacity: [0, 100],
  arrowMinZoom: [0, 24],
  autosaveMinutes: [1, 120],
  smoothTolerance: [0.1, 1000000],
  nameGeneratorCount: [1, 50],
  hintFontSize: [9, 18],
  exportQuality: [50, 100],
};

export function validateSettings(v, invalid = settingsError) {
  if (v.renderQuality !== undefined && !Object.hasOwn(RENDER_QUALITY_SCALE, v.renderQuality))
    invalid('renderQuality', '渲染质量设置无效');
  if (v.freehandDetail !== undefined && !['smooth', 'balanced', 'detail'].includes(v.freehandDetail))
    invalid('freehandDetail', '手绘路径精细度设置无效');
  for (const [key, [min, max]] of Object.entries(numericRanges))
    if (v[key] !== undefined && (!Number.isFinite(v[key]) || v[key] < min || v[key] > max))
      invalid(key, '项目设置数值无效：' + key);
  if (v.simplifyTolerance !== undefined && !validSimplifyTolerance(v.simplifyTolerance))
    invalid('simplifyTolerance', '项目设置数值无效：simplifyTolerance');
  for (const key of [
    ...INTERFACE_COMPONENTS.filter(c => c.id).map(c => c.id),
    ...INTERFACE_COMPONENTS.flatMap(c => (c.fields || []).filter(f => f.type === 'checkbox').map(f => f.id)),
    'lodEnabled',
    'labelCollision',
    'doubleClickDraw',
    'clickInsertNode',
    'boxFullyInside',
    'boxFreeform',
    'autoMultiSelectTurnout',
    'autoMultiSelectEngineering',
    'boxSameLayer',
    'boxSameSublayer',
    'allowCopyToSVG',
    'pasteToLastLayer',
    'autosaveEnabled',
    'smartRoadPreview',
    'engineeringReverseRadiusInput',
    'engineeringBisectorSnapping',
    'engineeringRadiusLabels',
    'quickPreviewContinuations',
    'quickPreviewArcToLine',
    'quickPreviewSameArc',
    'quickPreviewReverseArc',
    'quickPreviewLineToArc',
    'smartRoadAllTypes',
    'showStructureLevelPrompt',
    'smartSnap',
    'snapSameLayer', 'snapNodesOnly', 'snapSameLevel',
  ])
    if (v[key] !== undefined && typeof v[key] !== 'boolean') invalid(key, '项目设置开关无效');
  if (
    v.favorites !== undefined &&
    v.favorites !== null &&
    (!Array.isArray(v.favorites) || v.favorites.some((id) => typeof id !== 'string'))
  )
    invalid('favorites', '常用分类设置无效');
  if (v.minZoom !== undefined) {
    if (!record(v.minZoom)) invalid('minZoom', '图层显示级别无效');
    else for (const [id, n] of Object.entries(v.minZoom))
      if (!Number.isFinite(n) || n < 0 || n > 24) invalid(['minZoom', id], '图层显示级别无效');
  }
  if (v.snapEdge !== undefined && !['off', 'center', 'edge'].includes(v.snapEdge)) invalid('snapEdge', '边缘吸附模式无效');
  if (v.snapRadius !== undefined && (!Number.isInteger(v.snapRadius) || v.snapRadius < 2 || v.snapRadius > 40))
    invalid('snapRadius', '吸附距离必须为 2～40 像素');
  if (v.drivingSide !== undefined && !['left', 'right'].includes(v.drivingSide)) invalid('drivingSide', '通行侧设置无效');
  if (v.lineDragAction !== undefined && !['move', 'insert'].includes(v.lineDragAction)) invalid('lineDragAction', '拖动方式无效');
  for (const name of nodeKeySettings)
    if (v[name] !== undefined && !['', 'ctrl', 'shift'].includes(v[name]))
      invalid(name, '节点快捷操作只支持 Ctrl、Shift 或停用');
  if (v.tapInsertNodeKey && v.tapInsertNodeKey === v.tapMoveNodeKey)
    invalid('tapMoveNodeKey', '添加节点与移动节点不能使用同一个按键');
  for (const name of heldSettings) {
    if (v[name] !== undefined) validateSettings({ shortcuts: { [name]: v[name] } }, (_, message) => invalid(name, message));
  }
  if (v.shortcuts !== undefined) {
    if (!record(v.shortcuts)) return invalid('shortcuts', '快捷键设置无效');
    for (const [key, value] of Object.entries(v.shortcuts)) {
      if (value === '') continue;
      const parts = String(value).toLowerCase().split('+'), button = parts.pop();
      if (typeof value !== 'string' || !shortcutKeyPattern.test(button) || parts.some((part) => !['ctrl', 'shift', 'alt'].includes(part)))
        invalid(['shortcuts', key], '快捷键格式无效：' + key);
    }
  }
}

export function repairSavedSettings(value, onRepair) {
  if (value === undefined) return undefined;
  if (!record(value)) {
    onRepair('display');
    return {};
  }
  const decodeNumber = (owner, key) => {
    const current = owner[key];
    if (typeof current === 'string' && current.trim() && Number.isFinite(Number(current))) owner[key] = Number(current);
  };
  for (const key of [...Object.keys(numericRanges), 'simplifyTolerance']) decodeNumber(value, key);
  if (record(value.minZoom)) for (const key of Object.keys(value.minZoom)) decodeNumber(value.minZoom, key);
  if (record(value.shortcuts)) for (const key of Object.keys(value.shortcuts))
    value.shortcuts[key] = normalizeSavedBinding(value.shortcuts[key]);
  for (const key of [...heldSettings, ...nodeKeySettings]) {
    if (value[key] === undefined) continue;
    const normalized = normalizeSavedBinding(value[key]);
    value[key] = normalized === 'none' ? '' : normalized;
  }
  if (Array.isArray(value.favorites) && value.favorites.some((id) => typeof id !== 'string')) {
    value.favorites = value.favorites.filter((id) => typeof id === 'string');
    onRepair('favorites');
  }
  validateSettings(value, (key) => {
    if (Array.isArray(key)) delete value[key[0]][key[1]];
    else delete value[key];
    onRepair(Array.isArray(key) ? key.join('.') : key);
  });
  return value;
}
// Visual layout is keyed to absolute OSM-z intervals.  Wheel event count is
// irrelevant: fitting the canvas, restoring a saved view, a touchpad gesture
// and three mouse-wheel notches at the same scale must choose the same cached
// arrows, names and edge layout.
export class ZoomLevels {
  constructor(scale = 1) {
    this.reset(scale);
  }
  reset(scale) {
    this.currentScale = Math.max(1e-9, Number(scale) || 1);
  }
  step(direction) {
    this.currentScale *= 2 ** (Number(direction || 0) / 3);
    return this.scale;
  }
  get scale() {
    return this.currentScale;
  }
  get layoutScale() {
    return 2 ** Math.floor(osmZoom(this.currentScale)) / 156543.033928;
  }
}
