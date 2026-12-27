import { rememberEndTarget,incomingEndTargetRoads } from '../../smart-roads/geometry/end-target.js';
import {reflowSmartRoadMembers}from '../../smart-roads/model/member-reflow.js';
import {
  administrativePlaceId,
  boundaryCategory,
  isAdministrativeBoundary,
  isAdministrativeRelation,
  isLegacyAdministrativeRelation,
  migrateAdministrativeRelations,
} from './administrative-semantics.js';
import { lockNewRailway } from './railway-lock.js';
import { planetParameters, planetExtent } from '../../planet/coordinates.js';
import { materializeWorkspaceRoadMetrics, normalizePlanetRoadMetrics } from '../../planet/road-metrics.js';
import { nextDrivingSide } from './driving-side.js';
import { restoreSmartTrafficSides } from '../../smart-roads/model/driving-side.js';
import {smartMemberParts,joinSmartMemberBindings,repairOrphanSmartBindings} from '../../smart-roads/model/smart-member.js';
import {normalizeSmartMemberGaps} from '../../smart-roads/model/member-join.js';
import { allNodes } from '../geometry/rings.js';
import { ensureProperties, promoteLegacyView } from './properties.js';
import { migrateAreaFacilities } from './area-facilities.js';
import { migrateIconAppearance } from './icon-appearance.js';
import { roadTypes, railTypes, defaultLevel, osmHighway, BASE_CATEGORIES, LABEL_TYPES, isTextFeature } from './catalog.js';
import { remapNodes } from '../geometry/bridges.js';
import { repairSavedSettings, validateSettings } from '../state/settings.js';
import { FeatureSpatialIndex } from '../geometry/spatial-index.js';
import { markSVGSourceChanged } from '../import/svg-source.js';
import { svgSolidColor } from '../import/svg-color.js';
import { roadProfile, drawingRoadProfile, hasDirectionalMain, drawingSmartRoadEnabled } from '../../smart-roads/model/profile.js';
import { migrateReferenceLayers } from './reference-layer.js';
import { legacySVGGeometry, migrateSVGLayers } from './svg-layers.js';
import { OSM_CARTO_STYLE, STYLE_PRESETS } from './style-resource.js';
import { CATEGORY_DEFAULT_WIDTHS } from './category-defaults.js';
import { migrateLegacyLayerPlane, normalizeStyleZoomRanges, removePolygonLineWidths, removeRetiredAppearance, repairStockPlazaOutline, removeInvisibleZoomRules, projectZoomRuleStarts } from './style-range-authoring.js';
import { migratePlaceTextColors, migrateObjectStylePolicies,migratePlaceCatalog } from './text-style.js';
import { initializeObjectPaint } from './style-resolver.js';
import { normalizeProjectLineStyles,normalizeLineStyle } from './line-style-schema.js';
import { migrateGeometryPaintClass } from '../geometry/paint-order.js';
import {projectCategory,projectLayerDefinitions,withProjectCatalog,isCustomObjectCategory,validateProjectCatalog,migrateCircleLayer} from './project-catalog.js';
import { DATA_MODEL_VERSION, FILE_SCHEMA_VERSION, flattenLayeredProject, isLayeredProject, toLayeredProject } from './layered-schema.js';
import { isCanonicalOsmTags, read, readView, runtimeOsmTags, write, remove } from '../entities/tag-keys.js';
import { freeTag } from './field-schema.js';
import { memberId } from './relation-model.js';
import { migrateLegacyMultipolygonHoles, migrateMultipolygonMemberGeometry, migratePlanetAtlasMultipolygonHoles } from '../relation/multipolygon.js';
import { collapseSingleOuterMultipolygon } from '../relation/commands.js';
import { runtimeProject, isRuntimeProject } from '../runtime/runtime-project.js';
import { addFeatures } from '../runtime/feature-adapter.js';
export const VERSION = FILE_SCHEMA_VERSION;
export { DATA_MODEL_VERSION };
const withCategoryDefaults = (record) => {
  const defaults = CATEGORY_DEFAULT_WIDTHS[record.id] || {};
  return Object.assign(Object.create(defaults), record);
};
const categoryRecords = BASE_CATEGORIES.map(withCategoryDefaults);
// Internal records describe persisted geometry roles, not user-facing layers.
// Keep them resolvable through category(id), while excluding them from style
// packages, layer pickers and public catalog coverage checks.
export const categories = categoryRecords.filter(record => !record.internal);
const categoriesById = new Map(categoryRecords.map(record => [record.id, record]));
export const category = (id,project) => legacySVGGeometry(id)
  ? withCategoryDefaults({ ...categories[0], geometry: legacySVGGeometry(id) })
  : categoriesById.get(id==='boundary'?boundaryCategory(8):id==='label_poi'?'custom_point':id)||projectCategory(id,project);
export const projectCategories = project => [...categories,...projectLayerDefinitions(project)];
export const uid = () => crypto.randomUUID();
/**
 * Keep the persisted layer style as the resolver baseline. This metadata is
 * deliberately non-enumerable and never reaches the .ofmp or .style formats.
 */
function attachStyleBaselines(project) {
  const display = project.extensions.display;
  if (!Object.hasOwn(display, '__ofmpBaselineRanges'))
    Object.defineProperty(display, '__ofmpBaselineRanges', {
      value: display.styleRanges || {},
      enumerable: false,
      configurable: true,
    });
  if (!Object.hasOwn(display, '__ofmpBaselineStyles'))
    Object.defineProperty(display, '__ofmpBaselineStyles', {
      value: structuredClone(project.styles),
      enumerable: false,
      configurable: true,
    });
  return project;
}
export function createProject() {
  const display = structuredClone(OSM_CARTO_STYLE.display);
  const project = runtimeProject(
    toLayeredProject({
      format: 'ofmp',
      schemaVersion: VERSION,
      dataModelVersion: DATA_MODEL_VERSION,
      id: uid(),
      name: '新地图',
      coordinateSystem: { type: 'local', unit: 'm' },
      extent: { width: 12000, height: 8000 },
      nodes: {},
      features: [],
      references: [],
      relations: [],
      styles: structuredClone(OSM_CARTO_STYLE.styles),
      defaults: {},
      extensions: {
        smartRoadModel: 3,
        facilityCatalogVersion: 1,
        contourCatalogVersion: 1,
        contourColorVersion: 1,
        placeCatalogVersion: 1,
        display,
        stylePolicies: structuredClone(OSM_CARTO_STYLE.policies),
        styleTheme: structuredClone(OSM_CARTO_STYLE.theme || {}),
      },
    }),
  );
  // Keep the persisted layer style as the baseline for resolver bookkeeping.
  return attachStyleBaselines(project);
}
// Flat legacy projects already use raw tag keys, the same shape as the live
// runtime. The marker still tells `adoptFeature` that this record is attached
// runtime data rather than a file/tool input whose `properties` may win.
function withRuntimeFeatureTags(feature) {
  if (feature?.tags && !isCanonicalOsmTags(feature.tags))
    feature.tags = runtimeOsmTags(feature.tags);
  Object.defineProperty(feature, '__runtimeTags', {
    value: true,
    enumerable: false,
    configurable: true,
  });
  return feature;
}

function withRuntimeTags(project) {
  if (!project || typeof project !== 'object') return project;
  const runtimeTags = (tags) =>
    tags && !isCanonicalOsmTags(tags) ? runtimeOsmTags(tags) : tags;
  for (const feature of project.features || [])
    if (feature?.tags) feature.tags = runtimeTags(feature.tags);
  for (const node of Object.values(project.nodes || {}))
    if (node?.tags) node.tags = runtimeTags(node.tags);
  for (const relation of project.relations || [])
    if (relation?.tags) relation.tags = runtimeTags(relation.tags);
  Object.defineProperty(project, '__runtimeTags', {
    value: true,
    enumerable: false,
    configurable: true,
  });
  return project;
}

// Flat pre-v6 files authored values in `properties`; apply that view once
// before validation so stale tags cannot win over the saved author state.
function promoteLegacyViews(project) {
  for (const feature of project?.features || [])
    if (feature?.tags) promoteLegacyView(feature);
  return project;
}

export function validateProject(p,options={}) {
  if (p?.format === 'ofmp' && Number.isInteger(p.dataModelVersion) && p.dataModelVersion > DATA_MODEL_VERSION)
    throw Error('不支持此项目数据模型版本，请使用较新版本的 OFMP。');
  const normalized = isLayeredProject(p)
    ? runtimeProject(p, { normalizeRender: true })
    : isRuntimeProject(p)
      ? p
      : promoteLegacyViews(withRuntimeTags(p));
  const validated = withProjectCatalog(normalized,()=>validateProjectData(normalized,options));
  // Validated projects always run on the layered model; callers editing a flat
  // import get the migrated runtime back instead of a silently flat object.
  if (isRuntimeProject(validated)) return validated;
  return attachStyleBaselines(runtimeProject(toLayeredProject(validated)));
}
function validateProjectData(p, { tolerant = false, onWarning = () => {}, onRepair = () => {} } = {}) {
  let skipped = 0;
  const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);
  const omitInvalid = (owner, key, path) => { delete owner[key]; onRepair(`${path}.${key}`); };
  if (p?.format !== 'ofmp' || !Number.isInteger(p.schemaVersion) || p.schemaVersion > VERSION || p.schemaVersion < 1)
    throw Error('不支持此项目版本，请使用较新版本的 OFMP。');
  if (!p.extent || ![p.extent.width, p.extent.height].every((n) => Number.isFinite(n) && n > 0 && n <= 1e9))
    throw Error('地图尺寸无效');
  if (p.coordinateSystem?.type === 'planet') {
    const planet = planetParameters(p.extensions?.planet);
    if (!p.extensions?.planet) throw Error('星球参数缺失');
    Object.assign(p.extensions.planet, planet);
    p.extent = planetExtent(planet);
    const atlas = p.extensions?.planetAtlas;
    if (atlas && (atlas.version !== 1 || atlas.coordinateFormat !== 'lonlat-e8' ||
      atlas.level !== 6 || !atlas.nodes || !atlas.features || !atlas.references ||
      !atlas.tiles || !Array.isArray(atlas.wide)))
      throw Error('星球地理分块数据无效');
    if (atlas) for (const point of Object.values(atlas.nodes))
      if (!Array.isArray(point) || point.length !== 2 ||
        !Number.isInteger(point[0]) || !Number.isInteger(point[1]) ||
        Math.abs(point[0]) > 180e8 || Math.abs(point[1]) > 90e8)
        throw Error('星球节点经纬度无效');
    if (atlas) normalizePlanetRoadMetrics(p);
  }
  if (!p.nodes || !Array.isArray(p.features) || !Array.isArray(p.references) || !Array.isArray(p.relations))
    throw Error('项目结构不完整');
  // 旧文件的 `{a,b}` 行政关系在读取时统一成标准 boundary 关系，之后行政
  // 工具、渲染与导出都只读成员，不再写 a/b。
  migrateAdministrativeRelations(p);
  // Normalize member geometry before validating category/geometry pairs. Older
  // files store multipolygon members as polygons while relation_part now means
  // line; doing this later would reject the file before migration can run.
  migrateMultipolygonMemberGeometry(p);
  materializeWorkspaceRoadMetrics(p);
  if (
    !['local', 'planet'].includes(p.coordinateSystem?.type) ||
    p.coordinateSystem?.unit !== 'm' ||
    typeof p.name !== 'string'
  )
    throw Error('项目坐标系或名称无效');
  if (tolerant) {
    p.features = p.features.filter((f) => {
      if (f && typeof f === 'object') return true;
      skipped++;
      return false;
    });
    p.relations = p.relations.filter((r) => r && typeof r === 'object');
  }
  if (tolerant) {
    for (const key of ['styles', 'extensions', 'defaults']) if (p[key] != null && !isRecord(p[key])) {
      p[key] = {};
      onRepair(key);
    }
  }
  p.styles ??= {};
  p.extensions ??= {};
  if (tolerant) {
    const display = repairSavedSettings(p.extensions.display, onRepair);
    if (display) p.extensions.display = display;
    if (display?.styleRanges !== undefined && !isRecord(display.styleRanges)) omitInvalid(display, 'styleRanges', 'display');
    const layers = p.extensions.layers;
    if (layers !== undefined && !isRecord(layers)) omitInvalid(p.extensions, 'layers', 'extensions');
    else if (layers) {
      for (const key of ['hidden', 'locked']) {
        if (layers[key] === undefined) continue;
        if (!Array.isArray(layers[key])) omitInvalid(layers, key, 'layers');
        else if (layers[key].some((value) => typeof value !== 'string')) {
          layers[key] = layers[key].filter((value) => typeof value === 'string');
          onRepair(`layers.${key}`);
        }
      }
      if (layers.viewOnly != null && typeof layers.viewOnly !== 'string') omitInvalid(layers, 'viewOnly', 'layers');
    }
  }
  migrateCircleLayer(p);
  normalizeStyleZoomRanges(p.extensions.display?.styleRanges);
  for (const style of Object.values(p.styles)) removeRetiredAppearance(style);
  for (const [id,style] of Object.entries(p.styles))
    if (style && Object.values(style.structureStyles || {}).some(part=>part?.occlusionStructure))
      migrateLegacyLayerPlane(style,p.extensions.display?.styleRanges?.[id] || []);
  migrateAreaFacilities(p);
  validateProjectCatalog(p,categories);
  const styleRangeTable = p.extensions.display?.styleRanges;
  const dark = STYLE_PRESETS.dark;
  if (p.extensions.styleTheme?.background === dark.theme.background) {
    for (const { id, group } of BASE_CATEGORIES) {
      const stock = dark.styles[id], style = p.styles[id];
      if (group === '交通路线' && stock?.edgeColor === dark.theme.background &&
          style?.edgeColor === '#ffffff' && style.widthPx === stock.widthPx &&
          style.edgeWidthPx === stock.edgeWidthPx && style.casingPattern === stock.casingPattern &&
          !p.extensions.display?.styleRevisionByLayer?.[id]) style.edgeColor = stock.edgeColor;
    }
  }
  if (styleRangeTable) {
    const stock = Object.values(STYLE_PRESETS).find(preset => preset.theme?.background === p.extensions.styleTheme?.background);
    const repaired = repairStockPlazaOutline(p.styles.plaza, styleRangeTable.plaza, stock);
    if (repaired !== styleRangeTable.plaza) styleRangeTable.plaza = repaired;
  }
  for (const id of new Set([...Object.keys(p.styles), ...Object.keys(styleRangeTable || {})])) {
    const previous = styleRangeTable?.[id], migrated = migrateIconAppearance(p.styles[id], previous);
    if (migrated !== previous) ((p.extensions.display ??= {}).styleRanges ??= {})[id] = migrated;
  }
  for (const [id, style] of Object.entries(p.styles))
    if (['line', 'polygon'].includes(category(id, p)?.geometry)) {
      const geometry = category(id, p).geometry, ranges = p.extensions.display?.styleRanges?.[id];
      removeRetiredAppearance(style, geometry);
      if (Array.isArray(ranges)) {
        for (const range of ranges) removeRetiredAppearance(range?.style, geometry);
        normalizeStyleZoomRanges(ranges);
      }
      migrateGeometryPaintClass(style, ranges);
    }
  for (const features of [p.features, Object.values(p.extensions.planetAtlas?.features || {})])
    for (const feature of features) {
      const migrated = migrateIconAppearance(feature?.style, feature?.styleRanges);
      if (migrated !== feature?.styleRanges) feature.styleRanges = migrated;
      removeRetiredAppearance(feature?.style, feature?.geometry);
      if (Array.isArray(feature?.styleRanges)) {
        for (const range of feature.styleRanges) removeRetiredAppearance(range?.style, feature.geometry);
        normalizeStyleZoomRanges(feature.styleRanges);
      }
      if (feature?.geometry === 'line' || feature?.geometry === 'polygon')
        migrateGeometryPaintClass(feature.style, feature.styleRanges);
    }
  // `building=*` is a layer identity, never an editable object property.
  // Only legacy flat maps need tag-based inference: a layered v6 file stores an
  // authoritative domain category, so old tags must never override it.
  if (p.schemaVersion < FILE_SCHEMA_VERSION) {
    const buildingLayers = new Map();
    for (const c of BASE_CATEGORIES) {
      // `building=yes` is also present on aeroway terminals. It must remain the
      // generic building layer unless the feature has the aeroway tag too.
      if (c.group !== '建筑' || c.geometry !== 'polygon' || !c.osm?.building || c.osm.aeroway) continue;
      if (!buildingLayers.has(c.osm.building)) buildingLayers.set(c.osm.building, c.id);
    }
    for (const f of p.features) {
      if (!(f.geometry === 'polygon' && (f.category === 'building' || f.category?.startsWith('building_') || ['house', 'apartments', 'warehouse'].includes(f.category)))) continue;
      const value = read(f, freeTag('building')) || readView(f, { kind: 'properties', key: 'building' });
      const target = read(f, freeTag('aeroway')) === 'terminal' ? 'airport_terminal' : buildingLayers.get(value);
      if (target && target !== 'building') f.category = target;
      f.tags ??= {};
      if (value) write(f, freeTag('building'), value);
      remove(f, { kind: 'properties', key: 'building' });
    }
  }
  migratePlaceCatalog(p);
  migratePlaceTextColors(p);
  // Retired alignment records must never recreate roads during a later edit.
  // Legacy construction vertices remain as an ordinary, editable path.
  const legacyCrossings = p.relations.filter((r) => r.type === 'crossing');
  if (legacyCrossings.length) {
    p.extensions.legacyCrossings = [...(p.extensions.legacyCrossings || []), ...legacyCrossings];
    p.relations = p.relations.filter((r) => r.type !== 'crossing');
  }
  if (p.schemaVersion === 1) {
    const metersPerPixel = p.extent.width / 1000;
    for (const c of projectCategories(p).filter((c) => c.geometry === 'line')) {
      const legacyWidth=p.styles[c.id]?.width??c.width;
      if(!Number.isFinite(legacyWidth))continue;
      const style = (p.styles[c.id] ??= {});
      style.widthM = legacyWidth * metersPerPixel;
      delete style.width;
    }
    for (const f of p.features) {
      f.style ??= {};
      if (f.style.width !== undefined) {
        f.style.widthM = f.style.width * metersPerPixel;
        delete f.style.width;
      }
    }
    p.extensions.migration = { ...(p.extensions.migration || {}), from: 1, widthReferencePixels: 1000 };
    p.schemaVersion = 2;
  }
  if (p.schemaVersion === 2) {
    // Track strokes now use display pixels. Preserve the old numeric custom width.
    for (const [id] of railTypes) {
      const style = p.styles[id];
      if (style?.widthM !== undefined && style.widthPx === undefined) style.widthPx = style.widthM;
    }
    for (const f of p.features)
      if (railTypes.some((t) => t[0] === f.category) && f.style?.widthM !== undefined && f.style.widthPx === undefined)
        f.style.widthPx = f.style.widthM;
    p.schemaVersion = 3;
  }
  if (p.schemaVersion === 3) p.schemaVersion = 4;
  if (p.schemaVersion === 4) p.schemaVersion = 5;
  if (p.schemaVersion === 5) p.schemaVersion = 6;
  if (!Number.isInteger(p.dataModelVersion) || p.dataModelVersion < DATA_MODEL_VERSION)
    p.dataModelVersion = DATA_MODEL_VERSION;
  // Old guides were stored without ids; index-based fallbacks would change when
  // the list is reordered, breaking engineeringGuideIds references.
  const guideScopes = p.extensions?.engineeringGuides;
  if (guideScopes && typeof guideScopes === 'object')
    for (const list of Object.values(guideScopes))
      if (Array.isArray(list))
        for (const guide of list)
          if (guide && typeof guide === 'object' && !guide.id) guide.id = uid();
  p.defaults ??= {};
  // Retire generic menu entries without deleting existing user geometry.
  for(const f of p.features) {
    if(f.category==='boundary') {
      f.style={...structuredClone(p.styles.boundary||{}),...f.style};
      f.category=boundaryCategory(readView(f,{kind:'properties',key:'admin_level'})||read(f,freeTag('admin_level'))||8);
      f.tags ??= {};
      write(f, freeTag('boundary'), 'administrative');
      write(f, freeTag('admin_level'), String(category(f.category).osm.admin_level));
    }
    if(f.category==='label_poi') {
      f.style={...structuredClone(p.styles.label_poi||{}),...f.style};
      f.category='custom_point';
    }
  }
  if (!p.extensions.facilityCatalogVersion) {
    const display=p.extensions.display;
    if (Array.isArray(display?.favorites)) display.favorites=[...new Set([...display.favorites,'rail_station','metro_station','rail_crossing'])];
    if (display?.shortcuts) {
      delete display.shortcuts.station;
      if (display.shortcuts.district==='d') display.shortcuts.district='s';
    }
    p.extensions.facilityCatalogVersion=1;
  }
  migrateSVGLayers(p);
  if(!p.extensions.contourCatalogVersion){
    const preset=Object.values(STYLE_PRESETS).find(b=>b.theme?.background===p.extensions.styleTheme?.background)||OSM_CARTO_STYLE;
    const display=p.extensions.display??={};
    for(const id of ['contour','contour_major']){
      if(!p.styles[id]){
        p.styles[id]=structuredClone(preset.styles[id]);
        (p.extensions.stylePolicies??={})[id]=structuredClone(preset.policies[id]);
        (display.minZoom??={})[id]=preset.display.minZoom[id];
        (display.styleRanges??={})[id]=structuredClone(preset.display.styleRanges[id]);
      }
      if(Array.isArray(display.favorites)&&!display.favorites.includes(id))display.favorites.push(id);
    }
    const order=p.extensions.layerOrder?.['特殊线条'];
    if(Array.isArray(order)){
      const missing=['contour','contour_major'].filter(id=>!order.includes(id));
      const at=order.findLastIndex(id=>id.startsWith('boundary'))+1;order.splice(at,0,...missing);
    }
    p.extensions.contourCatalogVersion=1;
  }
  if (!p.extensions.contourColorVersion) {
    for (const id of ['contour', 'contour_major']) {
      const style = p.styles[id];
      if (style?.color === '#c45700') style.color = '#888888';
      if (style?.label?.color === '#bc7e55') style.label.color = '#777777';
    }
    for(const f of p.features||[])if(['contour','contour_major'].includes(f.category)){
      if(f.style?.color==='#c45700')f.style.color='#888888';
      if(f.style?.label?.color==='#bc7e55')f.style.label.color='#777777';
    }
    p.extensions.contourColorVersion = 1;
  }
  // Area objects are filled surfaces, never stroked paths. Keep their
  // category styles free of width controls so an inspector edit cannot turn
  // a land-use or water polygon into a wide outline.
  for (const c of projectCategories(p))
    if (c.geometry === 'polygon') removePolygonLineWidths(p.styles[c.id], p.extensions.display?.styleRanges?.[c.id]);
  validateSettings(p.extensions.display || {});
  const styleChecks = {
    color: (value) => /^#[0-9a-f]{6}$/i.test(value),
    widthPx: (value) => Number.isFinite(value) && value > 0 && value <= 10000,
    widthM: (value) => Number.isFinite(value) && value > 0 && value <= 1e9,
    fillPattern: (value) => typeof value === 'string' || isRecord(value),
  };
  const validateStyle = (owner, key, path, message) => {
    const s = owner[key];
    if (!isRecord(s)) {
      if (!tolerant) throw Error(message);
      omitInvalid(owner, key, path);
      return;
    }
    for (const [field, valid] of Object.entries(styleChecks)) if (Object.hasOwn(s, field) && !valid(s[field])) {
      if (!tolerant) throw Error(message);
      omitInvalid(s, field, `${path}.${key}`);
    }
    if (s.label?.collisionGroup !== undefined && typeof s.label.collisionGroup !== 'string') {
      if (!tolerant) throw Error(message);
      omitInvalid(s.label, 'collisionGroup', `${path}.${key}.label`);
    }
  };
  for (const key of Object.keys(p.styles)) validateStyle(p.styles, key, 'styles', '图层样式无效');
  const ids = new Set();
  for (const id in p.nodes) {
    if (!Object.hasOwn(p.nodes, id)) continue;
    const n = p.nodes[id];
    if (!n || !Number.isFinite(n.x) || !Number.isFinite(n.y)) {
      if (!tolerant) throw Error('节点坐标无效');
      delete p.nodes[id];
      skipped++;
    }
  }
  p.features = p.features.filter((f) => {
    try {
      if (typeof f.id !== 'string' || ids.has(f.id)) throw Error('对象 ID 无效或重复');
      if (tolerant && !Number.isFinite(f.level)) { f.level = 0; onRepair(`${f.id}.level`); }
      if (tolerant && typeof f.name !== 'string') { f.name = ''; onRepair(`${f.id}.name`); }
      const layer = category(f.category);
      if (
        !layer ||
        (layer.geometry !== f.geometry &&
          !(f.category === 'svg_path' && f.geometry === 'polygon') &&
          !(f.openPath === true && layer.geometry === 'polygon' && f.geometry === 'line') &&
          !(f.geometry === 'line' && f.extensions?.ring === true && layer.geometry === 'polygon')) ||
        !Array.isArray(f.nodes) ||
        f.nodes.length < (f.extensions?.ring && f.geometry === 'line' ? 3 : f.openPath && f.geometry === 'polygon' ? 2 : { point: 1, line: 2, polygon: 3 }[f.geometry]) ||
        f.nodes.some((id) => !Object.hasOwn(p.nodes, id)) ||
        !Number.isFinite(f.level) ||
        typeof f.name !== 'string'
      )
        throw Error('地图对象无效');
      f.style ??= {};
      if (f.extensions?.svgSource && f.style.color && !/^#[0-9a-f]{6}$/i.test(f.style.color))
        f.style.color = svgSolidColor(f.style.color);
      validateStyle(f, 'style', f.id, '对象样式无效');
      f.style ??= {};
      if (f.geometry === 'polygon') {
        delete f.style.width;
        delete f.style.widthM;
        delete f.style.widthPx;
      }
      if (
        f.properties !== undefined &&
        (!f.properties || typeof f.properties !== 'object' || Array.isArray(f.properties))
      ) {
        if (!tolerant) throw Error('对象属性无效');
        omitInvalid(f, 'properties', f.id);
      }
      ensureProperties(f);
      if (layer.group === '设施' && f.attachment?.lineId) delete f.attachment;
      if (f.spans !== undefined) {
        const valid = (span) => span && ['bridge', 'tunnel', 'ground'].includes(span.kind) &&
          span.from !== span.to && f.nodes.includes(span.from) && f.nodes.includes(span.to) &&
          (span.level === undefined || Number.isFinite(span.level));
        if (!Array.isArray(f.spans)) {
          if (!tolerant) throw Error('桥梁区段无效');
          omitInvalid(f, 'spans', f.id);
        } else if (!f.spans.every(valid)) {
          if (!tolerant) throw Error('桥梁区段无效');
          f.spans = f.spans.filter(valid);
          onRepair(`${f.id}.spans`);
        }
      }
      ids.add(f.id);
      return true;
    } catch (error) {
      if (!tolerant) throw error;
      skipped++;
      return false;
    }
  });
  p.features = p.features.filter((f) => {
    try {
      if (tolerant) for (const key of ['display', 'label'])
        if (f[key] != null && !isRecord(f[key])) omitInvalid(f, key, f.id);
      if (
        f.holes !== undefined &&
        (!Array.isArray(f.holes) ||
          (f.holes.length && f.geometry !== 'polygon') ||
          f.holes.some((r) => !Array.isArray(r) || r.length < 3 || r.some((id) => !Object.hasOwn(p.nodes, id))))
      )
        throw Error('面的孔洞数据无效');
      for (const key of ['minZoom', 'maxZoom']) if (f.display?.[key] !== undefined &&
        (!Number.isFinite(f.display[key]) || f.display[key] < 0 || f.display[key] > 24)) {
        if (!tolerant) throw Error('对象显示级别无效');
        omitInvalid(f.display, key, `${f.id}.display`);
      }
      if (f.label) {
        const ranges = {
          priority: [0, 100],
          minZoom: [0, 24],
          maxZoom: [0, 24],
          spacingPx: [60, 2000],
          offsetPx: [-500, 500],
          sizePx: f.category === 'svg_text' || f.extensions?.svgSource ? [0.01, 10000] : [6, 48],
          angle: [-180, 180],
        };
        for (const [key, value] of Object.entries(f.label))
          if (Object.hasOwn(ranges, key) && (!Number.isFinite(value) || value < ranges[key][0] || value > ranges[key][1])) {
            if (!tolerant) throw Error('文字设置无效');
            omitInvalid(f.label, key, `${f.id}.label`);
          }
      }
      return true;
    } catch (error) {
      if (!tolerant) throw error;
      skipped++;
      return false;
    }
  });
  // `feature.holes` was an editor-only geometry shortcut. Promote it once to
  // OSM multipolygon relations after validation, before history/render indexes
  // see the project. The migration is idempotent and leaves ordinary no-hole
  // polygons unchanged.
  migrateLegacyMultipolygonHoles(p);
  migratePlanetAtlasMultipolygonHoles(p);
  p.references = p.references.filter((r) => {
    try {
      if (tolerant && r && !Number.isFinite(r.opacity)) { r.opacity = 1; onRepair(`${r.id}.opacity`); }
      if (
        !/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(r.data) ||
        ![r.x, r.y, r.width, r.height, r.opacity].every(Number.isFinite) ||
        r.width <= 0 ||
        r.height <= 0
      )
        throw Error('参考图片无效');
      for (const key of ['rotation', 'shearX', 'shearY']) {
        r[key] ??= 0;
        if (!Number.isFinite(r[key]) || (key !== 'rotation' && Math.abs(r[key]) > 80)) {
          if (!tolerant) throw Error('图片变换参数无效');
          r[key] = 0;
          onRepair(`${r.id}.${key}`);
        }
      }
      return true;
    } catch (error) {
      if (!tolerant) throw error;
      skipped++;
      return false;
    }
  });
  // Older smart roads can contain saved divided carriageways even after the
  // source switched to an undivided or one-way profile. Those main members
  // would otherwise paint on top of the current source road.
  const unsplitSmartSources = new Set(p.features.filter((feature) =>
    feature.extensions?.smartRoad?.enabled &&
    !hasDirectionalMain(feature.extensions.smartRoad),
  ).map((feature) => feature.id));
  if (unsplitSmartSources.size) removeFeatures(p, p.features.filter((feature) =>
    feature.extensions?.smartPart?.role === 'main' &&
    feature.extensions.smartPart.band !== 'main' &&
    unsplitSmartSources.has(feature.extensions.smartPart.parent),
  ).map((feature) => feature.id));
  migrateReferenceLayers(p);
  migratePlaceTextColors(p);
  migrateObjectStylePolicies(p);
  normalizeStyleZoomRanges(p.extensions.display?.styleRanges);
  removeInvisibleZoomRules(p.styles, p.extensions.display, projectZoomRuleStarts(p));
  if (tolerant) {
    const available = new Set([...p.features.map((f) => f.id),...Object.keys(p.extensions?.planetAtlas?.features||{})]);
    for (const f of p.features) if (f.attachment && !available.has(f.attachment.lineId)) delete f.attachment;
    p.relations = p.relations.filter((r) => (!r.a || available.has(r.a)) && (!r.b || available.has(r.b)));
    if (skipped) onWarning(skipped);
  }
  // Keep the persisted layer style as the baseline for resolver bookkeeping.
  // This metadata is deliberately non-enumerable and never changes the .ofmp
  // or .style formats.  Without it, a loaded project could not distinguish a
  // real text edit from a paint-only edit, so every base label would override
  // the active zoom-range label after the first save/reload cycle.
  const display = p.extensions.display || (p.extensions.display = {});
  // Older documents can contain a sparse, text-only replacement rather than
  // a complete imported layer style. Its authored fields are explicit edits;
  // retain them without treating every field of a complete preset as edited.
  for (const [id, style] of Object.entries(p.styles))
    if (style?.label && Object.keys(style).every(key => key === 'label')) {
      display.styleLabelOverridesByLayer ??= {};
      display.styleLabelOverridesByLayer[id] = [...new Set([
        ...(display.styleLabelOverridesByLayer[id] || []), ...Object.keys(style.label),
      ])];
    }
  if (!Object.prototype.hasOwnProperty.call(display, '__ofmpBaselineRanges'))
    Object.defineProperty(display, '__ofmpBaselineRanges', {
      value: display.styleRanges || {}, enumerable: false, configurable: true,
    });
  if (!Object.prototype.hasOwnProperty.call(display, '__ofmpBaselineStyles'))
    Object.defineProperty(display, '__ofmpBaselineStyles', {
      // The project's imported style is its baseline. Comparing a gray/dark
      // or user-authored preset with OSM turns all of its base icon/text
      // values into accidental overrides of the zoom ranges after reload.
      // Explicit text edits already have their own persisted per-layer keys.
      value: structuredClone(p.styles), enumerable: false, configurable: true,
    });
  restoreSmartTrafficSides(p);
  repairOrphanSmartBindings(p);
  normalizeSmartMemberGaps(p);
  normalizeProjectLineStyles(p);
  initializeObjectPaint(p);
  return p;
}
export function addFeature(p,categoryId,points,extra={}) {return withProjectCatalog(p,()=>addProjectFeature(p,categoryId,points,extra));}
// A point feature is the only feature allowed on its node. Snapping must reuse
// the existing one instead of creating a second, unrepresentable POI.
export function pointFeatureAtNode(p, nodeId) {
  if (!nodeId) return null;
  return (p?.features || []).find(
    (feature) => feature.geometry === 'point' && !isTextFeature(feature) && feature.nodes?.[0] === nodeId,
  ) || null;
}
function addProjectFeature(p, categoryId, points, extra = {}) {
  if(categoryId==='boundary')categoryId=boundaryCategory(readView(extra,{kind:'properties',key:'admin_level'})||read(extra,freeTag('admin_level'))||8);
  if(categoryId==='label_poi')categoryId='custom_point';
  if (legacySVGGeometry(categoryId)) {
    extra = { geometry: legacySVGGeometry(categoryId), ...extra };
    categoryId = 'svg_path';
  }
  const c = category(categoryId);
  const ids = points.map((q) => {
    if (q.id && p.nodes[q.id]) return q.id;
    const id = uid();
    p.nodes[id] = { x: q.x, y: q.y };
    return id;
  });
  const remembered = p.defaults?.[categoryId] || {};
  const previousCustom = isCustomObjectCategory(categoryId)
    ? remembered.appearance || p.features.findLast(f => f.category === categoryId) : null;
  const inheritedAppearance = previousCustom && !extra.style
    ? Object.fromEntries(['styleRanges','label','display'].filter(key => previousCustom[key] !== undefined)
      .map(key => [key, structuredClone(previousCustom[key])]))
    : !isCustomObjectCategory(categoryId) && !extra.style
      ? structuredClone(remembered.appearance || {}) : {};
  const rememberedStyle = structuredClone(previousCustom?.style || remembered.style || {});
  const policy = p.extensions?.stylePolicies?.[categoryId] || {};
  if (policy.allowColor === false)
    for (const key of ['color', 'edgeColor', 'innerColor', 'sleeperColor', 'secondaryColor']) delete rememberedStyle[key];
  if (!isCustomObjectCategory(categoryId) && categoryId !== 'svg_path') {
    delete rememberedStyle.startCap;
    delete rememberedStyle.endCap;
  }
  if (policy.allowWidth === false)
    for (const key of ['widthM', 'widthPx', 'screenFloorPx']) delete rememberedStyle[key];
  const smartDrawing = !extra.extensions?.smartPart && !extra.extensions?.smartRoad && drawingSmartRoadEnabled(p,categoryId);
  // The inspector's explicit toggle is authoritative. Old/default profiles
  // may omit their redundant enabled flag, or retain a disabled profile for
  // remembering widths. Normalize the profile here so previews, Tab, double
  // click and the layer chooser all create the same kind of road.
  const smartProfile = smartDrawing
    ? roadProfile({ category: categoryId, extensions: { smartRoad: drawingRoadProfile(p, categoryId,
        rememberedStyle.widthM ?? p.styles?.[categoryId]?.widthM ?? c.widthM) } },
      rememberedStyle.widthM ?? p.styles?.[categoryId]?.widthM ?? c.widthM)
    : null;
  if (smartProfile) {
    // Version 2 draws two directional carriageways around the design
    // centreline, with the requested median. Legacy members remain intact.
    smartProfile.version = 2;
    smartProfile.mode = 'undivided';
  }
  const f = ensureProperties(withRuntimeFeatureTags({
    id: uid(),
    category: categoryId,
    geometry: c.geometry,
    nodes: ids,
    name: '',
    level: remembered.level ?? defaultLevel(categoryId),
    structure: remembered.structure ?? 'ground',
    style: { ...(isCustomObjectCategory(categoryId) && !previousCustom ? structuredClone(p.styles?.[categoryId] || {}) : {}), ...rememberedStyle,
      ...(smartProfile ? { widthM: smartProfile.forwardWidth +
        (smartProfile.mode === 'oneway' ? 0 : smartProfile.backwardWidth) } : {}) },
    tags: { ...c.osm },
    routeMembers: [],
    extensions: smartProfile ? { smartRoad: smartProfile } : {},
    ...inheritedAppearance,
    ...extra,
    properties: {
      ...structuredClone(remembered.properties || {}),
      ...(['道路', '路网', '交通路线'].includes(c.group) ? { driving_side: nextDrivingSide(p) } : {}),
      ...(smartProfile ? { oneway: smartProfile.mode === 'oneway'
        ? (smartProfile.onewayDirection === '-1' ? '-1' : 'yes') : 'no' } : {}),
      ...extra.properties,
    },
  }));
  if (f.geometry === 'polygon') {
    delete f.style.width;
    delete f.style.widthM;
    delete f.style.widthPx;
  }
  // A line that is not explicitly an internal generated fragment should not
  // inherit a stale flat cap from a previous ramp or bridge fragment.
  if (f.geometry === 'line') {
    f.style ??= {};
    if (!remembered.explicitCaps && !previousCustom) {
      f.style.startCap = extra.style?.startCap ?? 'round';
      f.style.endCap = extra.style?.endCap ?? 'round';
    } else {
      f.style.startCap ??= 'round';
      f.style.endCap ??= 'round';
    }
  }
  if (categoryId === 'footbridge') {
    f.structure = 'elevated';
    f.level = extra.level ?? 1;
    f.spans = [{ id: uid(), kind: 'bridge', from: ids[0], to: ids.at(-1) }];
  }
  lockNewRailway(p, f);
  const [feature] = addFeatures(p, [f]);
  if(feature.geometry==='line'&&isCustomObjectCategory(categoryId)&&!feature.style.widthUnits&&(feature.style.renderMode||feature.style.widthPx!==undefined))normalizeLineStyle(feature.style,feature.styleRanges||[],categoryId);
  initializeObjectPaint(p, [feature]);
  rememberEndTarget(feature,points[0],true);
  rememberEndTarget(feature,points.at(-1));
  return feature;
}
export function intersection(a, b, c, d) {
  const cross = (x, y) => x.x * y.y - x.y * y.x;
  const r = { x: b.x - a.x, y: b.y - a.y },
    s = { x: d.x - c.x, y: d.y - c.y };
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const v = { x: c.x - a.x, y: c.y - a.y };
  const t = cross(v, s) / den,
    u = cross(v, r) / den;
  return t >= -1e-7 && t <= 1 + 1e-7 && u >= -1e-7 && u <= 1 + 1e-7
    ? { x: a.x + t * r.x, y: a.y + t * r.y, t, u }
    : null;
}
export const isActualRoadPath = (g) =>
  !!g &&
  category(g.category)?.group === '路网' &&
  g.geometry === 'line' &&
  !g.extensions?.smartRoad?.enabled &&
  !g.extensions?.svgSource;

const eligibleGroundRoadPath = (g) =>
  isActualRoadPath(g) &&
  category(g.category).group === '路网' &&
  !['tunnel', 'bridge', 'elevated'].includes(g.structure);

export function roadConnectionIndex(p) {
  return new FeatureSpatialIndex(p, p.features.filter(eligibleGroundRoadPath));
}

export function connectRoads(p, f, sharedIndex = null, { preserveSmartPeers = false } = {}) {
  if (!eligibleGroundRoadPath(f)) return;
  const additions = new Map(), links = [], index = sharedIndex || roadConnectionIndex(p);
  const structuredAt = (line, segment, t) => (line.spans || []).some((span) => {
    const a = line.nodes.indexOf(span.from), b = line.nodes.indexOf(span.to);
    return span.kind !== 'ground' && a >= 0 && b >= 0 &&
      segment + t > Math.min(a, b) + 1e-7 && segment + t < Math.max(a, b) - 1e-7;
  });
  const push = (feature, segment, t, point, owner) => {
    if (t <= 1e-7) return feature.nodes[segment];
    if (t >= 1 - 1e-7) return feature.nodes[segment + 1];
    if (!additions.has(feature)) additions.set(feature, new Map());
    const edges = additions.get(feature);
    if (!edges.has(segment)) edges.set(segment, []);
    const hits = edges.get(segment);
    const previous = hits.find(hit => Math.abs(hit.t - t) < 1e-7);
    if (previous) return previous.id;
    const id = uid();
    p.nodes[id] = { x: point.x, y: point.y, generatedBy: 'road-crossing', generatedFor: owner };
    hits.push({ t, id });
    return id;
  };
  for (let i = 1; i < f.nodes.length; i++) {
    const a = p.nodes[f.nodes[i - 1]], b = p.nodes[f.nodes[i]];
    const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) };
    for (const { f: g, index: j, a: c, b: d } of index.query(index.segments, box)) {
      if (!eligibleGroundRoadPath(g) || (g === f && (j < i + 1 || smartMemberParts(f).length))) continue;
      if (f !== g && f.extensions?.smartPart?.parent && f.extensions.smartPart.parent === g.extensions?.smartPart?.parent) continue;
      const q = intersection(a, b, c, d);
      if (!q || structuredAt(f, i - 1, q.t) || structuredAt(g, j, q.u)) continue;
      const otherIsMember = smartMemberParts(g).length > 0;
      const member = smartMemberParts(f).length ? f : otherIsMember ? g : null;
      const own = push(f, i - 1, q.t, q, member?.id || f.id);
      // Rebuilding one family must not edit another family's saved paths.
      const other = preserveSmartPeers && otherIsMember ? null : push(g, j, q.u, q, member?.id || f.id);
      if (member && own && other) {
        const [node, peer, road] = member === f ? [own, other, g.id] : [other, own, f.id];
        const alignedEndpoint = (node === member.nodes[0] || node === member.nodes.at(-1)) &&
          smartMemberParts(member).some(part => {
            const source = p.features.find(feature => feature.id === part.parent);
            return Object.values(source?.extensions?.smartEndTargets || {}).some(target => target.targetId === road);
          });
        if (!alignedEndpoint && p.nodes[peer]?.generatedBy === 'road-crossing' && p.nodes[peer].generatedFor === member.id)
          links.push([node, peer, road]);
      }
    }
  }
  for (const [feature, edges] of additions) {
    for (const [segment, hits] of [...edges].sort(([a], [b]) => b - a)) {
      const ids = hits.sort((a, b) => a.t - b.t).map(({ id }) => id);
      feature.nodes.splice(segment + 1, 0, ...ids);
    }
  }
  for (const [node, other, road] of links) {
    const peers = p.nodes[node].crossingPeers ??= [];
    if (!peers.some(peer => peer.node === other)) peers.push({ node: other, road });
  }
}

// Saved maps can have a single node ID on several paths. Give each path its
// own copy at the same coordinate and retain references to its local nodes.
export function separateLineNodes(project) {
  const owners = new Map(), changes = new Map();
  for (const feature of project.features) {
    if (feature.geometry !== 'line' || isAdministrativeBoundary(feature, project)) continue;
    const original = feature.nodes;
    let remap, nodes;
    for (let index = 0; index < original.length; index++) {
      const id = original[index];
      if (index === original.length - 1 && id === original[0]) {
        if (nodes) nodes[index] = nodes[0];
        continue;
      }
      const owner = owners.get(id);
      if (owner !== undefined) {
        nodes ??= original.slice();
        remap ??= new Map();
        const next = uid(); project.nodes[next] = { ...project.nodes[id] };
        if (owner !== feature) remap.set(id, next);
        nodes[index] = next;
      }
      owners.set(id, feature);
    }
    if (!nodes) {
      // The legacy one-node case was still counted as an owner even though
      // its only entry also qualified as a closing vertex.
      if (original.length === 1) owners.set(original[0], feature);
      continue;
    }
    remapNodes(feature, remap);
    feature.nodes = nodes;
    changes.set(feature.id, remap);
  }
  const layout = project.extensions.platformLayout;
  if (layout) for (const [id, remap] of changes) {
    for (const base of [layout.bases?.[id]]) if (base) {
      for (const point of [...base.nodes, ...(base.result || [])]) point.id = remap.get(point.id) || point.id;
    }
    for (const parts of Object.values(layout.chains || {})) for (const part of parts) if (part.id === id && part.clip)
      part.clip = part.clip.map(node => remap.get(node) || node);
  }
  for (const feature of project.features) {
    const turnout = feature.extensions?.railwayTurnout;
    if (!turnout) continue;
    if (turnout.contacts) {
      for (const contact of turnout.contacts) {
        contact.node = changes.get(feature.id)?.get(contact.node) || contact.node;
        contact.railNode = changes.get(contact.rail)?.get(contact.railNode) || contact.railNode;
      }
    } else turnout.contacts = (turnout.sources || []).flatMap((rail, i) => {
      const node = i ? feature.nodes.at(-1) : feature.nodes[0], host = project.features.find(f => f.id === rail);
      const railNode = host?.nodes.find(id => Math.hypot(project.nodes[id].x - project.nodes[node].x, project.nodes[id].y - project.nodes[node].y) < 1e-7);
      return railNode ? [{ rail, railNode, node }] : [];
    });
  }
}
export function removeFeatures(p, ids) {
  const removed = new Set(ids);
  if (!removed.size) return;
  const incoming=incomingEndTargetRoads(p,removed);
  const detachedNodes = new Set();
  for (const feature of p.features)
    if (removed.has(feature.id)) {
      if (feature.extensions?.svgSource) markSVGSourceChanged(p);
      for (const id of allNodes(feature)) detachedNodes.add(id);
    }
  p.features = p.features.filter((feature) => !removed.has(feature.id));
  for (const feature of p.features) {
    if(smartMemberParts(feature).some(part=>removed.has(part.parent))) {
      joinSmartMemberBindings(feature,smartMemberParts(feature).filter(part=>!removed.has(part.parent)));
      if(removed.has(feature.extensions?.detachedFrom?.road))delete feature.extensions.detachedFrom;
    }
    if (removed.has(feature.attachment?.lineId)) delete feature.attachment;
    if (!detachedNodes.size) continue;
    for (const id of allNodes(feature)) detachedNodes.delete(id);
  }
  const removedMembers = new Set([...removed, ...detachedNodes]);
  const collapseRelations = new Set();
  for (const relation of p.relations)
    if ((relation.members || []).some((member) =>
      member?.type === 'way' && member.role === 'inner' && removedMembers.has(memberId(member))))
      collapseRelations.add(relation.id);
  p.relations = p.relations.flatMap((relation) => {
    if (relation.type === 'crossing')
      return !removed.has(relation.a) && !removed.has(relation.b) ? [relation] : [];
    if (isAdministrativeRelation(relation)) {
      if (isLegacyAdministrativeRelation(relation))
        return !removed.has(relation.a) && !removed.has(relation.b) ? [relation] : [];
      // 地名被删除时整条行政关系一起删除；只删边界线时只移除对应成员。
      const placeId = administrativePlaceId(relation);
      if (placeId && removed.has(placeId)) return [];
      const members = (relation.members || []).filter((member) =>
        !removedMembers.has(member.ref) && !removedMembers.has(memberId(member)));
      if (!members.some((member) => member.type === 'way')) return [];
      return members.length === relation.members?.length ? [relation] : [{ ...relation, members }];
    }
    if (!Array.isArray(relation.members) || !relation.members.length) return [relation];
    const members = relation.members.filter((member) =>
      !removedMembers.has(member.ref) && !removedMembers.has(memberId(member)));
    return members.length === relation.members.length ? [relation] : [{ ...relation, members }];
  });
  for (const id of detachedNodes) delete p.nodes[id];
  for (const id of collapseRelations) collapseSingleOuterMultipolygon(p, id);
  for(const parent of incoming)if(!removed.has(parent.id)){
    for(const [key,target]of Object.entries(parent.extensions?.smartEndTargets||{}))
      if(removed.has(target.targetId))delete parent.extensions.smartEndTargets[key];
    reflowSmartRoadMembers(p,parent);
  }
}

export function removeFeature(p, id) {
  removeFeatures(p, [id]);
}
export function demoProject() {
  const p = createProject();
  p.name = 'OFMP';
  addFeature(p, 'water', [
    { x: 0, y: 0 },
    { x: 3500, y: 0 },
    { x: 3000, y: 1600 },
    { x: 3700, y: 3400 },
    { x: 2800, y: 5200 },
    { x: 3100, y: 8000 },
    { x: 0, y: 8000 },
  ]);
  addFeature(
    p,
    'park',
    [
      { x: 7100, y: 1400 },
      { x: 9700, y: 1400 },
      { x: 10100, y: 3200 },
      { x: 7300, y: 3000 },
    ],
    { name: 'OFMP' },
  );
  addFeature(p, 'residential', [
    { x: 4100, y: 1700 },
    { x: 6500, y: 1700 },
    { x: 6500, y: 5700 },
    { x: 4200, y: 5700 },
  ]);
  for (let x = 4200; x <= 10000; x += 950) {
    const f = addFeature(p, 'street', [
      { x, y: 1000 },
      { x, y: 6900 },
    ]);
    connectRoads(p, f);
  }
  for (let y = 1800; y <= 6600; y += 950) {
    const f = addFeature(p, 'street', [
      { x: 3600, y },
      { x: 10800, y },
    ]);
    connectRoads(p, f);
  }
  const main = addFeature(
    p,
    'primary',
    [
      { x: 1700, y: 4250 },
      { x: 10800, y: 4250 },
    ],
    { name: 'OFMP' },
  );
  connectRoads(p, main);
  addFeature(
    p,
    'motorway',
    [
      { x: 4200, y: 0 },
      { x: 4900, y: 1500 },
      { x: 7100, y: 5000 },
      { x: 9800, y: 8000 },
    ],
    { name: 'OFMP' },
  );
  addFeature(
    p,
    'metro',
    [
      { x: 4800, y: 6800 },
      { x: 5700, y: 5000 },
      { x: 5700, y: 2800 },
      { x: 8400, y: 2200 },
    ],
    { name: '地铁 1 号线', level: 2 },
  );
  addFeature(
    p,
    'ferry',
    [
      { x: 1300, y: 1500 },
      { x: 2100, y: 3000 },
      { x: 3000, y: 4200 },
    ],
    { name: 'OFMP' },
  );
  addFeature(p, 'label_suburb', [{ x: 5700, y: 900 }], { name: 'OFMP' });
  for (const n of Object.values(p.nodes)) {
    n.x /= 10;
    n.y /= 10;
  }
  p.extent = { width: 1200, height: 800 };
  return p;
}
