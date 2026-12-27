import { category } from './model.js';
import { isRoad, isRail } from './catalog.js';
import { isTextFeature } from './catalog.js';
import { withSettingsCache, baseMinimumZoom, defaultPriority } from '../state/settings.js';
import { displayZoomOverride } from '../state/display-zoom.js';
import { renderFields } from '../render/entry.js';
import { withProjectCatalog, isCustomObjectCategory } from './project-catalog.js';
import { defaultIconCollision, defaultIconCollisionPriority } from './style-resource.js';

let renderCache = null,
  renderLayers = null;
export function withStyleResolutionCache(callback) {
  if (renderCache) return callback();
  renderCache = new WeakMap();
  renderLayers = new WeakMap();
  try {
    return withSettingsCache(callback);
  } finally {
    renderCache = null;
    renderLayers = null;
  }
}
function cachedLayer(project, id, zoom, key, compute) {
  if (!renderLayers || !project) return compute();
  let layers = renderLayers.get(project);
  if (!layers) renderLayers.set(project, (layers = new Map()));
  let category = layers.get(id);
  if (!category) layers.set(id, (category = new Map()));
  let values = category.get(zoom);
  if (!values) category.set(zoom, (values = new Map()));
  if (!values.has(key)) values.set(key, compute());
  return values.get(key);
}
function layerContext(project, id, zoom) {
  return cachedLayer(project, id, zoom, 'context', () => {
    const layer = project?.styles?.[id] || {},
      range = zoom == null ? null : styleRange(project, id, zoom);
    return {
      base: category(id, project) || {},
      layer,
      range,
      policy: project?.extensions?.stylePolicies?.[id] || {},
    };
  });
}
function cachedResolution(project, feature, zoom, type, compute) {
  if (!renderCache || !project || !feature) return withProjectCatalog(project, compute);
  let features = renderCache.get(project);
  if (!features) renderCache.set(project, (features = new WeakMap()));
  let values = features.get(feature);
  if (!values) features.set(feature, (values = new Map()));
  const key = type + ':' + zoom;
  if (values.has(key)) return values.get(key);
  const value = withProjectCatalog(project, compute);
  values.set(key, value);
  return value;
}

export const lineFamily = (feature, style = {}) =>
  style.lineFamily ||
  (isRoad(feature.category)
    ? 'road'
    : isRail(feature.category)
      ? 'rail'
      : category(feature.category)?.group === '水系'
        ? 'water'
        : 'plain');
export const isStyledRoad = (project, feature, zoom = null) =>
  feature.geometry === 'line' && lineFamily(feature, resolvedStyle(project, feature, zoom)) === 'road';

export const ownsObjectStyle = (feature) => isCustomObjectCategory(feature?.category);
export const objectVisibilityAllowed = (project, feature) =>
  ownsObjectStyle(feature) || project.extensions?.stylePolicies?.[feature.category]?.allowVisibility === true;
export const objectLabelPriorityAllowed = (project, feature) =>
  project?.extensions?.stylePolicies?.[feature?.category]?.allowLabelPriority === true;

// These keys are paint properties, rather than object semantics.  Keeping
// them in one place prevents a stale per-object value (especially edgeColor
// and nested structure styles) from leaking through a layer style preset.
const COLOR_KEYS = Object.freeze([
  'color',
  'edgeColor',
  'innerColor',
  'sleeperColor',
  'secondaryColor',
  'haloColor',
  'backgroundColor',
]);
const WIDTH_KEYS = Object.freeze(['widthM', 'widthPx']);
const PAINT_KEYS = Object.freeze([
  ...COLOR_KEYS,
  ...WIDTH_KEYS,
  'casingWidthPx',
  'edgeWidthPx',
  'screenFloorPx',
  'pattern',
  'dashLength',
  'dashGap',
  'dashPhase',
  'dashArray',
  'dashUnits',
  'secondaryPattern',
  'secondaryDashLength',
  'secondaryDashGap',
  'secondaryDashArray',
  'casingPattern',
  'casingOpacity',
  'casingDashLength',
  'casingDashGap',
  'casingDashArray',
  'renderMode',
  'lineFamily',
  'opacity',
  'iconSvg',
  'areaIcon',
  'iconSizePx',
  'iconVisible',
  'iconShape',
  'iconStrokeWidthPx',
  'iconStrokeColor',
  'iconCollision',
  'iconCollisionPriority',
  'occlusionStructure',
  'paintClass',
  'fillPattern',
  'linePattern',
  'startCap',
  'endCap',
  'bridgeSymbol',
  'innerWidthRatio',
  'secondaryWidthRatio',
  'arrowSpacingPx',
  'arrowColor',
  'backgroundWidthPx',
  'backgroundColor',
  'roadWidthPreset',
  'widthFactor',
  'widthUnits',
  'areaStrokeWidthPx',
  'areaStrokeMinAreaPx',
  'areaStrokeOpacity',
  'roadRef',
]);
const LABEL_STYLE_KEYS = Object.freeze([
  'sizePx',
  'color',
  'weight',
  'fontStyle',
  'haloColor',
  'haloPx',
  'fontFamily',
  'opacity',
  'minZoom',
  'maxZoom',
  'priority',
  'collisionGroup',
  'position',
  'wrapWidthPx',
  'dy',
  'spacingPx',
  'offsetPx',
  'angle',
  'allowOverlap',
  'lineSpacing',
  'marginPx',
  'boundaryNames',
  'areaMinPx',
  'repeatDistancePx',
]);
const colorKeys = new Set(COLOR_KEYS);
const widthKeys = new Set(WIDTH_KEYS);
const paintKeys = new Set(PAINT_KEYS);
const labelStyleKeys = new Set(LABEL_STYLE_KEYS);
const pointIconKeys = new Set(['iconVisible', 'iconSvg', 'iconShape', 'iconSizePx', 'iconStrokeWidthPx', 'iconStrokeColor',
  'iconCollision', 'iconCollisionPriority']);
const isStyleRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);
function clearOtherOutlineWidth(target, source) {
  // A saved full casing and an authored visible outline are alternative representations.
  if (source.edgeWidthPx !== undefined && source.casingWidthPx === undefined) delete target.casingWidthPx;
  if (source.casingWidthPx !== undefined && source.edgeWidthPx === undefined) delete target.edgeWidthPx;
}
function mergeStyleRecords(...records) {
  const result = {};
  for (const source of records) {
    if (!isStyleRecord(source)) continue;
    clearOtherOutlineWidth(result, source);
    for (const [key, value] of Object.entries(source))
      result[key] = isStyleRecord(value)
        ? mergeStyleRecords(isStyleRecord(result[key]) ? result[key] : {}, value)
        : value;
  }
  return result;
}

// Locked paint remains real object data. Policies decide its effective use,
// never whether a previous user value is erased. Seed only missing fields.
export function initializeObjectPaint(project, features = project.features || []) {
  const paintByLayer = new Map();
  for (const feature of features) {
    if (['svg_path', 'svg_text', 'svg_line', 'svg_polygon'].includes(feature.category)) continue;
    feature.style ??= {};
    let paint = paintByLayer.get(feature.category);
    if (!paint) {
      const defaults = project.styles?.[feature.category] || {};
      paint = PAINT_KEYS.filter((key) => !['occlusionStructure', 'iconCollision', 'iconCollisionPriority'].includes(key) &&
        defaults[key] !== undefined &&
        !(isTextFeature(feature) && pointIconKeys.has(key)))
        .map((key) => [key, defaults[key]]);
      paintByLayer.set(feature.category, paint);
    }
    for (const [key, value] of paint)
      if (feature.style[key] === undefined && !(key === 'widthM' && feature.extensions?.smartRoad?.enabled))
        feature.style[key] = value && typeof value === 'object' ? structuredClone(value) : value;
  }
}

// The remaining per-object controls are independent of custom appearance.
export function objectPropertyAllowed(project, feature, key, { label = false, zoom = null, structure = null } = {}) {
  if (ownsObjectStyle(feature)) return true;
  if (structure) return false;
  const id = feature?.category;
  const policy = project?.extensions?.stylePolicies?.[id] || {};
  if (label) return key === 'priority' && policy.allowLabelPriority === true;
  if (feature?.geometry === 'line' && key === 'pattern') return true;
  return objectPaintAllowed(project, id, policy, key, zoom, structure);
}

function objectPaintAllowed(project, id, policy, key, zoom, structure) {
  if (key === 'startCap' || key === 'endCap' || id === 'svg_path') return true;
  // Transport objects expose a main colour. The line casing belongs to the
  // layer, even in old saves that copied the active preset into each object.
  if (key === 'edgeColor' && category(id, project)?.group === '交通路线') return false;
  if (!colorKeys.has(key) && !widthKeys.has(key)) return false;
  const permission = colorKeys.has(key) ? policy.allowColor : policy.allowWidth;
  if (typeof permission === 'boolean') return permission;
  const { layer, range } = layerContext(project, id, zoom);
  return ![layer, range, layer.structureStyles?.[structure], range?.structureStyles?.[structure]]
    .some((style) => style && Object.hasOwn(style, key));
}

function filteredObjectStyle(project, feature, zoom, policy) {
  const input = feature?.style;
  if (!input || typeof input !== 'object') return {};
  const structure = ['bridge', 'tunnel'].includes(feature.structure) ? feature.structure : 'ground';
  const allowed = cachedLayer(project, feature.category, zoom, 'allowedPaint:' + structure, () =>
    new Set(PAINT_KEYS.filter((key) => objectPaintAllowed(project, feature.category, policy, key, zoom, structure))),
  );
  const out = {};
  // Structure appearance is authored on the layer. The ordinary object
  // inspector's colour and width controls apply to the entire object.
  for (const key of Object.keys(input))
    if (key !== 'structureStyles' && (!paintKeys.has(key) || allowed.has(key))) out[key] = input[key];
  // The Object tab's line controls are explicit edits. A copied layer default
  // on older features must never mask a layer or zoom-range line pattern.
  const lineOverrides = feature.extensions?.lineSectionStyle;
  if (Array.isArray(lineOverrides))
    for (const key of lineOverrides)
      if (key === 'pattern' && Object.hasOwn(input, key)) out[key] = input[key];
  if (out.label) out.label = filteredObjectLabel(project, feature, out.label);
  return out;
}

function filteredObjectLabel(project, feature, input = feature?.label) {
  if (!input || typeof input !== 'object') return {};
  if (feature.category === 'svg_text') return { ...input };
  const allowPriority = objectLabelPriorityAllowed(project, feature);
  return Object.fromEntries(Object.entries(input).filter(([key]) =>
    !labelStyleKeys.has(key) || (allowPriority && key === 'priority'),
  ));
}

function layerPaintOverrides(project, id, layer, range, keys, structure = null) {
  if (project?.styles?.[id]?.rangeInheritance === 'defaults') return {};
  const display = project?.extensions?.display;
  const layerPaintWins = display?.__ofmpBaselineRanges && display.styleRanges === display.__ofmpBaselineRanges;
  if (!layerPaintWins) return {};
  const baselineStyle = display?.__ofmpBaselineStyles?.[id];
  // A newly authored layer has no imported baseline yet. Its base values
  // are defaults, not edits that may override all of its zoom ranges.
  if (!baselineStyle) return {};
  const baseline = structure ? baselineStyle.structureStyles?.[structure] || {} : baselineStyle;
  const changedLayerValue = (key) =>
    Object.prototype.hasOwnProperty.call(layer, key) &&
    (!Object.prototype.hasOwnProperty.call(baseline, key) ||
      JSON.stringify(layer[key]) !== JSON.stringify(baseline[key]));
  return Object.fromEntries(
    keys
      .filter((key) => Object.prototype.hasOwnProperty.call(layer, key) && changedLayerValue(key))
      .map((key) => [key, layer[key]]),
  );
}

// Label fields live one level below the layer style.  The generic paint
// override helper intentionally reads top-level baseline values, so using it
// for `layer.label` would mark every preset label as a user edit and then
// suppress all zoom-specific typography. Compare against the nested baseline
// instead; only an actual layer edit (or an explicit style revision) wins over
// the active range.
function layerLabelOverrides(project, id, layer) {
  if (project?.styles?.[id]?.rangeInheritance === 'defaults') return {};
  const display = project?.extensions?.display;
  const baseline = display?.__ofmpBaselineStyles?.[id]?.label || {};
  if (!layer || typeof layer !== 'object') return {};
  const explicit = Object.fromEntries(
    (display?.styleLabelOverridesByLayer?.[id] || [])
      .filter((key) => Object.hasOwn(layer, key))
      .map((key) => [key, layer[key]]),
  );
  // A layer edit can change paint, geometry or text.  The old resolver used
  // the layer-wide revision flag here and therefore copied every base label
  // field over the active zoom range after a colour edit.  That made roads,
  // rail, water, facilities and place names all fall back to their base
  // typography.  Only label fields that differ from the saved baseline are
  // direct overrides; the active range remains the single source for all
  // other fields.  Projects loaded before baseline bookkeeping simply have
  // no direct layer label overrides until the next explicit text edit.
  if (!display?.__ofmpBaselineStyles?.[id]?.label) return explicit;
  return {
    ...Object.fromEntries(
      Object.entries(layer).filter(
        ([key, value]) =>
          !Object.prototype.hasOwnProperty.call(baseline, key) ||
          JSON.stringify(value) !== JSON.stringify(baseline[key]),
      ),
    ),
    ...explicit,
  };
}

// Style ranges are consulted by geometry, arrows and label layout. Parsing and
// sorting the same preset array for every feature made a zoom or node drag
// repeatedly pay O(ranges log ranges). Cache the normalized view by the array
// identity; editing/importing a style replaces the array and therefore gets a
// fresh entry without changing the persisted JSON format.
const parsedRangeCache = new WeakMap();
function parsedRanges(ranges) {
  if (!Array.isArray(ranges)) return null;
  let parsed = parsedRangeCache.get(ranges);
  if (parsed) return parsed;
  const valid = ranges
    .filter((range) => range && typeof range === 'object' && range.style && typeof range.style === 'object')
    .map((range, order) => ({
      range,
      order,
      min: range.minZoom == null ? -Infinity : Number(range.minZoom),
      // New ranges use inclusive integer zooms. Older bundles used values
      // such as 7.999999 to encode the same final integer zoom; flooring
      // keeps those bundles visually identical while accepting integer ends.
      max: range.maxZoom == null ? Infinity : Math.floor(Number(range.maxZoom)),
    }))
    .filter(({ min, max }) => !Number.isNaN(min) && !Number.isNaN(max) && min <= max)
    .sort((a, b) => a.min - b.min || a.order - b.order);
  parsed = {
    exact: valid,
    authored: valid.filter(({ min }) => Number.isFinite(min)),
  };
  parsedRangeCache.set(ranges, parsed);
  return parsed;
}

// Resolve the style range active at an OSM zoom. Ranges may be authored in any
// order; the most specific matching lower bound wins.
function authoredObjectRange(feature, zoom, project, id) {
  return rangePaint(feature?.styleRanges, feature?.style, zoom);
}

export function styleRange(project, id, zoom, feature = null) {
  // Accept both the historical (project, categoryId, zoom) form and the
  // feature form used by custom objects. Object ranges intentionally take
  // precedence over their category ranges without changing the saved style
  // bundle format.
  if (id && typeof id === 'object') {
    feature = id;
    id = feature.category;
  }
  const ranges = project?.extensions?.display?.styleRanges?.[id];
  if (!Number.isFinite(zoom)) return null;
  if (ownsObjectStyle(feature) || feature?.styleRanges) return authoredObjectRange(feature, zoom, project, id);
  return cachedLayer(project, id, zoom, 'range', () => rangePaint(ranges, project.styles?.[id], zoom));
}

function rangePaint(ranges, baseStyle, zoom) {
  if (!Array.isArray(ranges)) return null;
  if (!Number.isFinite(zoom)) return null;
  const parsed = parsedRanges(ranges);
  const candidates = parsed.exact.filter(({ min, max }) => zoom >= min && zoom < max + 1);
  if (candidates.length) {
    // Ranges are overlay rules. Apply in authoring order so later ranges win
    // for duplicate fields while retaining unrelated fields from earlier
    // overlapping ranges. Nested paint groups (labels, patterns, structures)
    // merge recursively; arrays and scalar values replace as a whole.
    return mergeStyleRecords(...candidates.sort((a, b) => a.order - b.order).map(item => item.range.style));
  }
  // A zoom with no matching rules inherits the base layer appearance. Range
  // boundaries are explicit bounds; they no longer act as implicit carry
  // forward stops.
  return null;
}

export function resolvedStyle(project, feature, zoom = null) {
  if (zoom != null) zoom = displayZoomOverride() ?? zoom;
  return cachedResolution(project, feature, zoom, 'paint', () =>
    computeResolvedStyle(project, renderFields(project, feature), zoom));
}
export function applyTextureVisibility(style, zoom) {
  if (!Number.isFinite(zoom)) return style;
  const texture = style.fillPattern;
  if (texture && (zoom < (texture.minZoom ?? 0) || zoom > (texture.maxZoom ?? Infinity)))
    delete style.fillPattern;
  for (const key of ['fillPattern', 'linePattern']) {
    const pattern = style[key];
    if (pattern?.svg && pattern.lowZoomSvg && zoom < pattern.lowZoomUntil) {
      const { lowZoomSvg, lowZoomUntil, ...tile } = pattern;
      style[key] = { ...tile, svg: lowZoomSvg };
    }
  }
  return style;
}
function computeResolvedStyle(project, feature, zoom = null) {
  if (ownsObjectStyle(feature)) {
    const style = feature.style || {},
      range = zoom == null ? null : authoredObjectRange(feature, zoom);
    const structure = ['bridge', 'tunnel'].includes(feature.structure) ? feature.structure : 'ground';
    const base = category(feature.category) || {};
    const direct = mergeStyleRecords(style, range);
    const structured = mergeStyleRecords(style.structureStyles?.[structure], range?.structureStyles?.[structure]);
    const paint = {
      ...(base.geometry === 'line' ? { widthM: base.widthM } : {}),
      ...base,
      ...direct,
      ...structured,
      ...(style.areaIcon || range?.areaIcon ? { areaIcon: { ...style.areaIcon, ...range?.areaIcon } } : {}),
    };
    clearOtherOutlineWidth(paint, structured.edgeWidthPx !== undefined || structured.casingWidthPx !== undefined ? structured : direct);
    return applyTextureVisibility(paint, zoom);
  }
  const { base, layer, range, policy } = layerContext(project, feature?.category, zoom);
  const objectRange = zoom == null ? null : authoredObjectRange(feature, zoom, project, feature?.category);
  const objectStyle = filteredObjectStyle(project, feature, zoom, policy);
  const objectRangeStyle = objectRange
    ? filteredObjectStyle(project, { ...feature, style: objectRange }, zoom, policy)
    : {};
  // A fixed-width layer still needs its catalog/layer width.  The policy only
  // forbids an individual object from overriding that value; deleting the
  // resolved width after merging would incorrectly fall back to the renderer's
  // generic stroke width (most visible on rails and other narrow lines).
  if (policy.allowWidth === false) {
    delete objectStyle.widthM;
    delete objectStyle.widthPx;
    delete objectStyle.screenFloorPx;
  }
  const structure = feature?.structure === 'bridge' || feature?.structure === 'tunnel' ? feature.structure : 'ground';
  const authoredPaint = cachedLayer(project, feature.category, zoom, 'paint:' + structure, () => {
    const structureStyle = mergeStyleRecords(
      base.structureStyles?.[structure],
      layer.structureStyles?.[structure],
      range?.structureStyles?.[structure],
    );
    const direct = layerPaintOverrides(project, feature?.category, layer, range, [
      'color',
      'edgeColor',
      'innerColor',
      'sleeperColor',
      'secondaryColor',
      'screenFloorPx',
      'widthM',
      'widthPx',
      'areaStrokeWidthPx',
      'edgeWidthPx',
      'backgroundColor',
      'iconSvg',
      'iconSizePx',
      'iconVisible',
      'iconShape',
      'iconStrokeWidthPx',
      'iconStrokeColor',
    ]);
    const structureDirect = layerPaintOverrides(
      project,
      feature?.category,
      layer.structureStyles?.[structure] || {},
      range,
      [
        'color',
        'edgeColor',
        'innerColor',
        'sleeperColor',
        'secondaryColor',
        'screenFloorPx',
        'widthM',
        'widthPx',
        'areaStrokeWidthPx',
        'edgeWidthPx',
        'backgroundColor',
      ],
      structure,
    );
    // Catalog geometry defaults live on the category's prototype. Spreading a
    // category loses that inherited metric width and made painting use 1m while
    // the inspector still showed the category's correct default.
    const layerPaint = mergeStyleRecords(layer, range);
    const paint = {
      ...(base.geometry === 'line' ? { widthM: base.widthM } : {}),
      ...base,
      ...layerPaint,
      ...structureStyle,
      ...direct,
      ...structureDirect,
    };
    const widthSource = structureStyle.edgeWidthPx !== undefined || structureStyle.casingWidthPx !== undefined
      ? structureStyle : layerPaint;
    clearOtherOutlineWidth(paint, widthSource);
    return paint;
  });
  const result = {
    ...authoredPaint,
    ...objectStyle,
    ...objectRangeStyle,
  };
  if (feature.geometry === 'point' || feature.geometry === 'polygon') {
    const collision = result.iconCollision ?? defaultIconCollision(feature.category);
    if (collision !== undefined) result.iconCollision = collision;
    if (collision === 'cross') result.iconCollisionPriority ??= defaultIconCollisionPriority(feature.category);
  }
  clearOtherOutlineWidth(result, mergeStyleRecords(objectStyle, objectRangeStyle));
  if (layer.roadRef || range?.roadRef || objectStyle.roadRef || objectRangeStyle.roadRef)
    result.roadRef = { ...layer.roadRef, ...range?.roadRef, ...objectStyle.roadRef, ...objectRangeStyle.roadRef };
  if (layer.areaIcon || range?.areaIcon || objectStyle.areaIcon || objectRangeStyle.areaIcon)
    result.areaIcon = { ...layer.areaIcon, ...range?.areaIcon, ...objectStyle.areaIcon, ...objectRangeStyle.areaIcon };
  if (result.color !== authoredPaint.color && result.fillPattern?.background === authoredPaint.color)
    result.fillPattern = { ...result.fillPattern, background: result.color };
  // Remapping is a layer rule, independent of the "separate appearance"
  // toggle and object paint permissions. A layer edit applies immediately
  // even if the imported preset repeated its default in each zoom range.
  if (layer.structureStyles?.[structure]?.occlusionStructure !== undefined)
    result.occlusionStructure = layer.structureStyles[structure].occlusionStructure;
  if (feature.geometry === 'line' || base.geometry === 'line') result.lineFamily ??= lineFamily(feature, result);
  return applyTextureVisibility(result, zoom);
}

// Ordinary text uses the layer and zoom rules, with an optional object
// priority. Custom objects continue to own their complete appearance.
export function resolvedTextStyle(project, feature, zoom = null) {
  if (zoom != null) zoom = displayZoomOverride() ?? zoom;
  return cachedResolution(project, feature, zoom, 'text', () =>
    computeResolvedTextStyle(project, renderFields(project, feature), zoom));
}
function computeResolvedTextStyle(project, feature, zoom = null) {
  if (ownsObjectStyle(feature)) {
    const range = zoom == null ? null : authoredObjectRange(feature, zoom);
    return {
      ...feature.style?.label,
      ...feature.label,
      ...range?.label,
      ...(isTextFeature(feature) && !(range?.label?.color ?? feature.label?.color ?? feature.style?.label?.color)
        ? { color: resolvedStyle(project, feature, zoom).color } : {}),
      ...Object.fromEntries(
        ['minZoom', 'maxZoom'].filter(key => feature.display?.[key] !== undefined)
          .map(key => [key, feature.display[key]]),
      ),
    };
  }
  const { base, layer, range } = layerContext(project, feature?.category, zoom);
  const objectRange = zoom == null ? null : authoredObjectRange(feature, zoom, project, feature?.category);
  const label = filteredObjectLabel(project, feature);
  const objectLabel = filteredObjectLabel(project, feature, feature.style?.label ?? null);
  const objectRangeLabel = filteredObjectLabel(project, feature, objectRange?.label ?? null);
  const directLabel = cachedLayer(project, feature.category, zoom, 'directLabel', () =>
    layerLabelOverrides(project, feature?.category, layer.label || {}),
  );
  const style = {
    ...(base.label && typeof base.label === 'object' ? base.label : {}),
    ...(layer.label && typeof layer.label === 'object' ? layer.label : {}),
    ...(range?.label && typeof range.label === 'object' ? range.label : {}),
    ...directLabel,
    ...objectLabel,
    ...label,
    ...objectRangeLabel,
    ...(objectVisibilityAllowed(project, feature) && feature.display?.minZoom !== undefined
      ? { minZoom: feature.display.minZoom }
      : {}),
    ...(objectVisibilityAllowed(project, feature) && feature.display?.maxZoom !== undefined
      ? { maxZoom: feature.display.maxZoom }
      : {}),
  };
  if (objectLabelPriorityAllowed(project, feature))
    style.priority = label.priority ?? objectLabel.priority ?? defaultPriority(feature, project);
  if (isTextFeature(feature)) {
    style.color ??= resolvedStyle(project, feature, zoom).color;
    style.minZoom ??= baseMinimumZoom(category(feature.category), project);
    style.maxZoom ??= project.extensions?.display?.maxZoom?.[feature.category] ?? Infinity;
  }
  return style;
}
