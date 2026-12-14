import { categories, category } from './model.js';
import { STYLE_PRESETS, stylePreset } from './style-resource.js';
import { migratePlaceTextColors, migrateObjectStylePolicies, migratePlaceCatalog } from './text-style.js';
import { initializeObjectPaint } from './style-resolver.js';
import { migrateCircleStyleBundle, projectLayerDefinitions } from './project-catalog.js';
import { migrateFacilityStyleBundle } from './area-facilities.js';
import { ICON_COLLISION_MODES, ICON_SHAPES, migrateIconAppearance } from './icon-appearance.js';
import { editableStyleRanges, migrateLegacyLayerPlane, normalizeStyleZoomRanges, removePolygonLineWidths, removeRetiredAppearance, removeInvisibleZoomRules } from './style-range-authoring.js';
import { normalizeProjectLineStyles } from './line-style-schema.js';
import { migrateGeometryPaintClass, validPaintClass } from '../geometry/paint-order.js';

export const STYLE_FORMAT = 'ofmp-style';
// Version 2 adds an optional theme section. Version 1 files remain importable.
export const STYLE_VERSION = 2;
export const SUPPORTED_STYLE_VERSIONS = Object.freeze([1, STYLE_VERSION]);

const clone = (value) => structuredClone(value ?? {});
const numeric = (value) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value));
const textColorNames = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgrey darkgreen darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray grey green greenyellow honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgrey lightgreen lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor none'.split(
    ' ',
  ),
);
function validTextColor(value) {
  if (typeof value !== 'string') return false;
  if (typeof CSS !== 'undefined' && CSS.supports) return value === 'none' || CSS.supports('color', value);
  return (
    /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) ||
    textColorNames.has(value.toLowerCase()) ||
    /^(?:rgba?|hsla?)\([\d.%,+\-\s/deg]+\)$/i.test(value)
  );
}
function validateStyleObject(style, id = '') {
  if (!style || typeof style !== 'object' || Array.isArray(style)) throw Error('样式对象无效：' + id);
  if(style.widthUnits!==undefined&&!['m','px'].includes(style.widthUnits))throw Error('宽度单位无效：'+id);
  if (style.areaIcon !== undefined) {
    const a = style.areaIcon;
    if (!a || typeof a !== 'object' || Array.isArray(a) || (a.enabled !== undefined && typeof a.enabled !== 'boolean'))
      throw Error('面内图标选项无效：' + id);
    for (const k of [
      'sizePx',
      'minZoom',
      'maxZoom',
      'minAreaPx',
      'opacity',
    ])
      if (a[k] !== undefined && (!numeric(a[k]) || Number(a[k]) < 0)) throw Error('面内图标数值无效：' + id);
    if (a.maxZoom !== undefined && Number(a.maxZoom) < Number(a.minZoom ?? 0))
      throw Error('面内图标停止层级不能小于起始层级：' + id);
    if (a.opacity !== undefined && Number(a.opacity) > 1) throw Error('面内图标透明度应为 0–1：' + id);
    if (a.color !== undefined && !validTextColor(a.color)) throw Error('面内图标颜色无效：' + id);
    if (a.svg !== undefined) validateStyleObject({ iconSvg: a.svg }, id);
  }
  if (
    style.paintClass !== undefined &&
    !validPaintClass(style.paintClass)
  )
    throw Error('遮挡优先级无效：' + id);
  if (style.roadRef !== undefined) {
    const ref = style.roadRef;
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) throw Error('编号样式无效：' + id);
    if (ref.enabled !== undefined && typeof ref.enabled !== 'boolean') throw Error('编号开关无效：' + id);
    for (const key of ['color', 'fillColor', 'strokeColor'])
      if (ref[key] !== undefined && !validTextColor(ref[key])) throw Error('编号颜色无效：' + id);
    for (const key of [
      'sizePx',
      'strokeWidthPx',
      'paddingXPx',
      'paddingYPx',
      'radiusPx',
      'spacingPx',
      'repeatDistancePx',
      'marginPx',
      'minZoom',
      'maxZoom',
      'fontWidthPx',
      'fontHeightPx',
      'maxChars',
      'maxRows',
    ])
      if (ref[key] !== undefined && (!numeric(ref[key]) || Number(ref[key]) < 0)) throw Error('编号数值无效：' + id);
    if (ref.minZoom != null && ref.maxZoom != null && +ref.minZoom > +ref.maxZoom)
      throw Error('编号显示区间无效：' + id);
    if (ref.placement !== undefined && !['shield', 'line'].includes(ref.placement))
      throw Error('编号排列方式无效：' + id);
    for (const key of ['maxChars', 'maxRows'])
      if (ref[key] !== undefined && (!Number.isInteger(ref[key]) || ref[key] < 1))
        throw Error('编号字符或行数限制无效：' + id);
  }
  for (const key of ['color', 'edgeColor', 'innerColor', 'secondaryColor', 'backgroundColor', 'iconStrokeColor'])
    if (style[key] !== undefined && !/^#[0-9a-f]{6}$/i.test(style[key])) throw Error('样式颜色无效：' + id);
  for (const key of [
    'widthM',
    'widthPx',
    'casingWidthPx',
    'edgeWidthPx',
    'backgroundWidthPx',
    'screenFloorPx',
    'widthFactor',
    'iconSizePx',
    'dashLength',
    'dashGap',
    'casingDashLength',
    'casingDashGap',
    'innerWidthRatio',
    'secondaryWidthRatio',
    'secondaryDashLength',
    'secondaryDashGap',
    'opacity',
  ])
    if (style[key] !== undefined && (!numeric(style[key]) || Number(style[key]) < 0))
      throw Error('样式数值无效：' + id);
  if (style.iconVisible !== undefined && typeof style.iconVisible !== 'boolean') throw Error('图标显示选项无效：' + id);
  if (style.opacity !== undefined && Number(style.opacity) > 1) throw Error('样式透明度无效：' + id);
  if (style.dashPhase !== undefined && !numeric(style.dashPhase)) throw Error('虚线偏移无效：' + id);
  if (style.casingOpacity !== undefined &&
      (!numeric(style.casingOpacity) || Number(style.casingOpacity) < 0 || Number(style.casingOpacity) > 1))
    throw Error('描边不透明度无效：' + id);
  if (
    style.iconStrokeWidthPx !== undefined &&
    (!Number.isFinite(Number(style.iconStrokeWidthPx)) ||
      Number(style.iconStrokeWidthPx) < 0 ||
      Number(style.iconStrokeWidthPx) > 32)
  )
    throw Error('图标描边宽度无效：' + id);
  if (style.occlusionStructure !== undefined && !['ground', 'bridge', 'tunnel'].includes(style.occlusionStructure))
    throw Error('遮挡关系类型无效：' + id);
  if (style.iconSvg !== undefined) {
    const svg = typeof style.iconSvg === 'string' ? style.iconSvg.trim() : null;
    if (
      svg === null ||
      (svg && (!/^(?:<\?xml[^>]*\?>\s*)?<svg(?:\s|\/|>)/i.test(svg) || !/(?:<\/svg>|\/>)\s*$/i.test(svg)))
    )
      throw Error('样式图标无效：' + id);
    if (
      svg &&
      typeof DOMParser === 'function' &&
      new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')
    )
      throw Error('样式图标 XML 无效：' + id);
  }
  if (style.iconShape !== undefined && !ICON_SHAPES.includes(style.iconShape)) throw Error('图标形状无效：' + id);
  if (style.iconCollision !== undefined && !ICON_COLLISION_MODES.includes(style.iconCollision))
    throw Error('图标避让方式无效：' + id);
  if (style.iconCollisionPriority !== undefined &&
    (!numeric(style.iconCollisionPriority) || Number(style.iconCollisionPriority) < 0 || Number(style.iconCollisionPriority) > 100))
    throw Error('图标避让优先级应为 0–100：' + id);
  if (
    style.areaStrokeWidthPx !== undefined &&
    (!Number.isFinite(Number(style.areaStrokeWidthPx)) || Number(style.areaStrokeWidthPx) < 0)
  )
    throw Error('面边线宽度无效：' + id);
  if (
    style.areaStrokeMinAreaPx !== undefined &&
    (!numeric(style.areaStrokeMinAreaPx) || Number(style.areaStrokeMinAreaPx) < 0)
  )
    throw Error('面边线显示面积无效：' + id);
  if (
    style.areaStrokeOpacity !== undefined &&
    (!numeric(style.areaStrokeOpacity) || Number(style.areaStrokeOpacity) < 0 || Number(style.areaStrokeOpacity) > 1)
  )
    throw Error('面边线不透明度无效：' + id);
  for (const pattern of [style.fillPattern, style.linePattern]) {
    if (pattern?.lowZoomSvg !== undefined &&
        (typeof pattern.lowZoomSvg !== 'string' ||
         !Number.isFinite(pattern.lowZoomUntil) || pattern.lowZoomUntil < 0 || pattern.lowZoomUntil > 24))
      throw Error('低缩放纹理或切换级别无效：' + id);
  }
  if (style.linePattern !== undefined) {
    const value = style.linePattern;
    if (!value || typeof value !== 'object' || typeof value.svg !== 'string')
      throw Error('沿线图案无效：' + id);
    for (const key of ['widthPx', 'heightPx'])
      if (value[key] !== undefined && (!Number.isFinite(Number(value[key])) || !(Number(value[key]) > 0)))
        throw Error('沿线图案尺寸无效：' + id);
  }
  if (style.fillPattern !== undefined) {
    const pattern = style.fillPattern;
    if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) {
      throw Error('面纹理无效：' + id);
    } else {
      if (pattern.type !== undefined && !['solid', 'svg', 'dots', 'diagonal', 'crosshatch', 'hatch'].includes(pattern.type))
        throw Error('面纹理类型无效：' + id);
      if (pattern.svg !== undefined && typeof pattern.svg !== 'string')
        throw Error('面纹理 SVG 无效：' + id);
      for (const key of ['width', 'height', 'size', 'strokeWidth', 'opacity', 'backgroundOpacity'])
        if (pattern[key] !== undefined && (!Number.isFinite(Number(pattern[key])) || Number(pattern[key]) < 0))
          throw Error('面纹理参数无效：' + id);
      if (Number(pattern.opacity) > 1 || Number(pattern.backgroundOpacity) > 1) throw Error('面纹理透明度无效：' + id);
      for (const key of ['minZoom', 'maxZoom'])
        if (pattern[key] !== undefined && (!Number.isFinite(pattern[key]) || pattern[key] < 0 || pattern[key] > 24))
          throw Error('面纹理显示级别无效：' + id);
      if (pattern.minZoom > pattern.maxZoom) throw Error('面纹理显示级别无效：' + id);
      for (const key of ['color', 'background'])
        if (pattern[key] !== undefined && !/^#[0-9a-f]{6}$/i.test(pattern[key])) throw Error('面纹理颜色无效：' + id);
    }
  }
  if (style.pattern !== undefined && !['solid', 'dashed', 'dotted', 'sleepers', 'hollow'].includes(style.pattern))
    throw Error('样式线型无效：' + id);
  if (style.secondaryPattern !== undefined && !['solid', 'dashed', 'dotted', 'none'].includes(style.secondaryPattern))
    throw Error('样式辅助线型无效：' + id);
  if (style.casingPattern !== undefined && !['solid', 'dashed', 'dotted', 'none'].includes(style.casingPattern))
    throw Error('样式边框线型无效：' + id);
  if (style.dashUnits !== undefined && !['world', 'px'].includes(style.dashUnits))
    throw Error('样式虚线单位无效：' + id);
  for (const key of ['dashArray', 'secondaryDashArray', 'casingDashArray'])
    if (
      style[key] !== undefined &&
      (!Array.isArray(style[key]) ||
        style[key].length < 2 ||
        style[key].length % 2 !== 0 ||
        !style[key].some((value) => Number(value) > 0) ||
        style[key].some((value) => !Number.isFinite(Number(value)) || Number(value) < 0))
    )
      throw Error('样式虚线序列无效：' + id);
  if (style.renderMode !== undefined && !['band', 'line'].includes(style.renderMode))
    throw Error('样式渲染方式无效：' + id);
  if (style.lineFamily !== undefined && !['plain', 'road', 'rail', 'water'].includes(style.lineFamily))
    throw Error('线条渲染规则无效：' + id);
  if (style.bridgeSymbol !== undefined && !['ticks'].includes(style.bridgeSymbol))
    throw Error('桥梁符号样式无效：' + id);
  if (style.structureStyles !== undefined) {
    if (!style.structureStyles || typeof style.structureStyles !== 'object' || Array.isArray(style.structureStyles))
      throw Error('线路结构样式无效：' + id);
    for (const [structure, structureStyle] of Object.entries(style.structureStyles)) {
      if (!['ground', 'bridge', 'tunnel'].includes(structure)) throw Error('线路结构类型无效：' + id);
      validateStyleObject(structureStyle, id + '@' + structure);
    }
  }
  if (style.label !== undefined && (!style.label || typeof style.label !== 'object' || Array.isArray(style.label)))
    throw Error('文字样式无效：' + id);
  if (style.label && typeof style.label === 'object') {
    if (style.label.boundaryNames !== undefined && typeof style.label.boundaryNames !== 'boolean')
      throw Error('行政边界文字选项无效：' + id);
    for (const key of ['color', 'haloColor', 'backgroundColor'])
      if (style.label[key] !== undefined && style.label[key] !== null && !validTextColor(style.label[key]))
        throw Error('文字颜色无效：' + id);
    for (const key of [
      'sizePx',
      'haloPx',
      'wrapWidthPx',
      'marginPx',
      'spacingPx',
      'opacity',
      'areaMinPx',
      'repeatDistancePx',
    ])
      if (style.label[key] !== undefined && (!numeric(style.label[key]) || Number(style.label[key]) < 0))
        throw Error('文字样式数值无效：' + id);
    for (const key of ['lineSpacing', 'offsetPx', 'angle', 'dy'])
      if (style.label[key] !== undefined && !Number.isFinite(Number(style.label[key])))
        throw Error('文字位置数值无效：' + id);
    if (style.label.opacity !== undefined && Number(style.label.opacity) > 1) throw Error('文字透明度无效：' + id);
    for (const key of ['minZoom', 'maxZoom'])
      if (
        style.label[key] !== undefined &&
        (!Number.isFinite(Number(style.label[key])) || Number(style.label[key]) < 0 || Number(style.label[key]) > 24)
      )
        throw Error('文字显示级别无效：' + id);
    if (
      style.label.minZoom !== undefined &&
      style.label.maxZoom !== undefined &&
      Number(style.label.minZoom) > Number(style.label.maxZoom)
    )
      throw Error('文字显示级别范围无效：' + id);
    if (
      style.label.collisionGroup !== undefined &&
      (typeof style.label.collisionGroup !== 'string' || style.label.collisionGroup.length > 80)
    )
      throw Error('文字碰撞分组无效：' + id);
  }
}

export function styleBundle(project, name = project.name + ' 样式') {
  const display = project.extensions?.display || {};
  const builtin = new Set(categories.map((c) => c.id));
  const portable = (value) =>
    Object.fromEntries(
      Object.entries(value || {})
        .filter(([id]) => builtin.has(id))
        .map(([id, data]) => [id, clone(data)]),
    );
  const theme = clone(project.extensions?.styleTheme);
  if (theme.layerOrder) theme.layerOrder = theme.layerOrder.filter((id) => builtin.has(id));
  return {
    format: STYLE_FORMAT,
    version: STYLE_VERSION,
    name,
    styles: portable(project.styles),
    display: {
      pointTextStyleVersion: 1,
      minZoom: portable(display.minZoom),
      maxZoom: portable(display.maxZoom),
      styleRanges: portable(display.styleRanges),
    },
    policies: portable(project.extensions?.stylePolicies),
    theme,
  };
}

export function validateStyleBundle(bundle) {
  if (bundle && typeof bundle === 'object') bundle = migrateCircleStyleBundle(migrateFacilityStyleBundle(bundle));
  if (
    !bundle ||
    bundle.format !== STYLE_FORMAT ||
    !SUPPORTED_STYLE_VERSIONS.includes(bundle.version) ||
    !bundle.styles ||
    typeof bundle.styles !== 'object' ||
    Array.isArray(bundle.styles)
  )
    throw Error('样式文件格式无效');
  for (const [id, style] of Object.entries(bundle.styles)) {
    const layer = category(id);
    if (!layer) throw Error('样式文件包含无效图层：' + id);
    const before = bundle.display?.styleRanges?.[id], ranges = migrateIconAppearance(style, before);
    if (ranges !== before) ((bundle.display ??= {}).styleRanges ??= {})[id] = ranges;
    removeRetiredAppearance(style, layer.geometry);
    if (layer.geometry === 'polygon') removePolygonLineWidths(style, bundle.display?.styleRanges?.[id]);
    if (layer.geometry !== 'point') migrateGeometryPaintClass(style);
    validateStyleObject(style, id);
  }
  const ranges = bundle.display?.styleRanges;
  normalizeStyleZoomRanges(ranges);
  if (ranges !== undefined) {
    if (!ranges || typeof ranges !== 'object' || Array.isArray(ranges)) throw Error('样式级别区间无效');
    for (const [id, list] of Object.entries(ranges)) {
      const layer = category(id);
      if (!layer || !Array.isArray(list)) throw Error('样式级别区间图层无效：' + id);
      if (!Object.hasOwn(bundle.styles, id)) {
        const migrated = migrateIconAppearance(null, list);
        if (migrated !== list) list.splice(0, list.length, ...migrated);
      }
      if (layer.geometry === 'polygon' && !Object.hasOwn(bundle.styles, id)) removePolygonLineWidths(null, list);
      for (const range of list) {
        if (!range || typeof range !== 'object' || !range.style || typeof range.style !== 'object')
          throw Error('样式级别区间内容无效：' + id);
        removeRetiredAppearance(range.style, layer.geometry);
        if (layer.geometry !== 'point') migrateGeometryPaintClass(range.style);
        validateStyleObject(range.style, id + '@range');
        const min = range.minZoom == null ? -Infinity : Number(range.minZoom);
        const max = range.maxZoom == null ? Infinity : Number(range.maxZoom);
        if (min > max || (!Number.isFinite(min) && min !== -Infinity) || (!Number.isFinite(max) && max !== Infinity))
          throw Error('样式级别区间范围无效：' + id);
      }
      normalizeStyleZoomRanges(list);
    }
  }
  removeInvisibleZoomRules(bundle.styles, bundle.display);
  if (bundle.theme !== undefined) {
    if (!bundle.theme || typeof bundle.theme !== 'object' || Array.isArray(bundle.theme)) throw Error('样式主题无效');
    if (bundle.theme.background !== undefined && !/^#[0-9a-f]{6}$/i.test(bundle.theme.background))
      throw Error('样式背景颜色无效');
    if (bundle.theme.water !== undefined && !/^#[0-9a-f]{6}$/i.test(bundle.theme.water))
      throw Error('样式水域颜色无效');
    if (
      bundle.theme.layerOrder !== undefined &&
      (!Array.isArray(bundle.theme.layerOrder) || bundle.theme.layerOrder.some((id) => !category(id)))
    )
      throw Error('样式图层顺序无效');
  }
  return bundle;
}

export function applyStyleBundle(project, input, { replace = false, preset = false } = {}) {
  const bundle = validateStyleBundle(input);
  const stockPreset = preset || Object.values(STYLE_PRESETS).some((candidate) => candidate.name === bundle.name);
  // Legacy bundles stored place-label visibility on the geometry layer.
  // Migrate the incoming bundle, leaving the current object's text styling intact.
  if (bundle.display?.pointTextStyleVersion !== 1) {
    bundle.display ??= {};
    migratePlaceTextColors({ styles: bundle.styles, extensions: { display: bundle.display } });
  }
  if (!preset) migratePlaceTextColors(project);
  normalizeProjectLineStyles({styles:bundle.styles,extensions:{display:bundle.display}});
  for (const [id, style] of Object.entries(bundle.styles)) {
    let ranges = bundle.display?.styleRanges?.[id];
    if (stockPreset && Object.keys(style.structureStyles || {}).length) {
      bundle.display ??= {};
      bundle.display.styleRanges ??= {};
      ranges ??= bundle.display.styleRanges[id] = [];
      // Structure paint is zoom-dependent appearance. Expand the legacy
      // global branches into explicit stops so a reload cannot leave hidden
      // bridge/tunnel inheritance outside the range editor's model.
      editableStyleRanges(style, ranges);
    } else if (
      Object.values(style.structureStyles || {}).some((part) => part?.occlusionStructure) ||
      ranges?.some((range) =>
        Object.values(range.style?.structureStyles || {}).some((part) => part?.occlusionStructure))
    ) {
      migrateLegacyLayerPlane(style, ranges);
    }
  }
  const owned = projectLayerDefinitions(project).map((c) => ({
    id: c.id,
    style: clone(project.styles[c.id]),
    policy: clone(project.extensions?.stylePolicies?.[c.id]),
    display: Object.fromEntries(
      ['minZoom', 'maxZoom', 'styleRanges'].map((key) => [key, project.extensions?.display?.[key]?.[c.id]]),
    ),
  }));
  if (!preset) initializeObjectPaint(project);
  project.styles = replace ? clone(bundle.styles) : { ...project.styles, ...clone(bundle.styles) };
  project.extensions ??= {};
  project.extensions.display ??= {};
  if (replace) {
    project.extensions.display.styleRevisionByLayer = {};
    delete project.extensions.display.styleLabelOverridesByLayer;
  }
  for (const key of ['minZoom', 'maxZoom', 'styleRanges']) {
    if (bundle.display?.[key] !== undefined)
      project.extensions.display[key] = replace
        ? clone(bundle.display[key])
        : { ...(project.extensions.display[key] || {}), ...clone(bundle.display[key]) };
  }
  if (bundle.display?.styleRanges !== undefined) {
    Object.defineProperty(project.extensions.display, '__ofmpBaselineRanges', {
      value: project.extensions.display.styleRanges,
      enumerable: false,
      configurable: true,
    });
  }
  Object.defineProperty(project.extensions.display, '__ofmpBaselineStyles', {
    value: clone(bundle.styles),
    enumerable: false,
    configurable: true,
  });
  if (bundle.policies !== undefined)
    project.extensions.stylePolicies = replace
      ? clone(bundle.policies)
      : { ...(project.extensions.stylePolicies || {}), ...clone(bundle.policies) };
  if (bundle.theme !== undefined) {
    project.extensions.styleTheme = replace
      ? clone(bundle.theme)
      : { ...(project.extensions.styleTheme || {}), ...clone(bundle.theme) };
  }
  if (preset) migrateObjectStylePolicies({ styles: project.styles, extensions: project.extensions });
  else {
    migratePlaceCatalog(project);
    migrateObjectStylePolicies(project);
  }
  for (const item of owned) {
    project.styles[item.id] = item.style;
    (project.extensions.stylePolicies ??= {})[item.id] = item.policy;
    for (const [key, value] of Object.entries(item.display))
      if (value !== undefined) (project.extensions.display[key] ??= {})[item.id] = clone(value);
  }
  return project;
}

export function builtInStylePreset(project, id = 'osm') {
  // The resource is loaded once before the model starts. Both this synchronous
  // compatibility API and file import pass through the same bundle validator.
  const preset = stylePreset(id);
  if (preset) return validateStyleBundle(preset);
  throw Error('未知预设样式：' + id);
}
