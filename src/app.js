import './webview-compat.js';
import { read, write } from './editor/entities/tag-keys.js';
import { freeTag } from './editor/model/field-schema.js';

const ONEWAY = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
const REF = { kind: 'tag', key: 'ref', defaultValue: '' };
import { isCustomObjectCategory } from './editor/model/project-catalog.js';
import { mobileSheet, mobilePropertyGroups } from './editor/ui/android-property-sheet.js';
import { canvasColor } from './editor/model/style-theme.js';
import {installFillTool} from './editor/ui/fill-tool.js';
import {waterDragDependencies} from './editor/geometry/water-surfaces.js';
import {administrativeProperties,installAdministrativeTool} from './editor/ui/administrative-tool.js';
import { installRelationPanel } from './editor/ui/relation-panel.js';
import { featureKind, relationTypeLabel, relationTypeColor } from './editor/model/entity-kind.js';
import { nativeAssemblyKind } from './editor/entities/native.js';
import { hitMultipolygonMemberWay, hitRelation, relationBounds, relationCandidatesAt, relationLayerMarkup, relationLocked, relationMarkup } from './editor/render/relation.js';
import { selectionHighlightMarkup, registerSelectionHighlight } from './editor/render/selection-highlight.js';
import { relationAreaCategory, relationTypeOf } from './editor/model/relation-catalog.js';
import {
  administrativeBoundaryIds,
  administrativeBoundaryIdsForPlace,
  administrativePlaceMembers,
  administrativeRelationsForPlace,
  isAdministrativeRelation,
} from './editor/model/administrative-semantics.js';
import { assemblyLayerMarkup } from './editor/render/assembly.js';
import { addMembers, deleteRelation } from './editor/relation/commands.js';
import { featureAsMember, isLegacyAdminRelation, memberId, relationMembers } from './editor/model/relation-model.js';
import { buildRelationIndex } from './editor/relation/index.js';
import {
  createMultipolygon,
  updateMultipolygon,
  multipolygonRelationsForWays,
  convertFeatureToMultipolygon,
  appendRingWay,
} from './editor/relation/multipolygon.js';
import {isAdministrativePlace,isAdministrativeBoundary,adminLevel,boundaryCategory,
  setAdminRelation,maintainAdministrativeBoundaries,primeAdministrativeTopology,remapAdministrativeSelection} from './editor/model/administrative-boundaries.js';
import { issueMarker } from './editor/render/issue-marker.js';
import { snapTargetPath, rememberEndTarget } from './smart-roads/geometry/end-target.js';
import { bindSmartMemberEndpoint } from './smart-roads/model/member-attachments.js';
import { showLayerOpacity } from './editor/ui/layer-opacity.js';
import { orthogonalSnap } from './editor/input/bindings.js';
import { COMMAND_SHORTCUTS, TAB_COMMANDS } from './editor/input/command-shortcuts.js';
import { arrangeContextMenu } from './editor/ui/context-menu-order.js';
import { connectSelectedPaths } from './editor/geometry/connect-paths.js';
import { showFloatingDialog } from './editor/ui/floating-dialog.js';
import { pathPromptPosition } from './editor/ui/path-prompt-position.js';
import { surfaceBoundaryHit, outlineOnlySurface, preferContainingSurface, sharedSurfaceSide } from './editor/geometry/surface-pick.js';
import { smoothFreehand, sampleFreehand, freehandActivated } from './editor/geometry/freehand.js';
import { installAndroidInput } from './editor/ui/android-input.js';
import { androidButton, androidIcon, installAndroidSelectPicker, installAndroidToolbar, installAndroidToolOptions } from './editor/ui/android-chrome.js';
import { installAndroidHome } from './editor/ui/android-home.js';
import { unpack as unpackAtlasCoordinate, planetAtlas, insertPlanetReference } from './planet/atlas.js';
import {
  setSmartRoadName,
  syncDetachedRoadParts,
} from './smart-roads/model/profile.js';
import { deriveSmartProject } from './smart-roads/model/derived-project.js';
import { updateLayerBadge } from './editor/ui/layer-badge.js';
import { installPlanet } from './planet/controller.js';
import { upgradeSVGText } from './editor/import/svg-text.js';
import { nodeWindow, updateNodeWindows, clearNodeWindows, forgetNodeWindows } from './editor/geometry/node-window.js';
import { importProjectFile } from './editor/import/project.js';
import { roadControls } from './smart-roads/ui/road-controls.js';
import { rememberProfile, roadProfile } from './smart-roads/model/profile.js';
import { installSmartRoadEditor } from './smart-roads/ui/editor.js';
import { clearPartOverride, partOverride, setPartOverride } from './smart-roads/model/part-overrides.js';
import { detachRoadPart, markDetachedPartOverride } from './smart-roads/model/detach-part.js';
import { smartMemberPart, smartMemberParts, releaseSmartRoadForDeletedMember, isOwnSmartSnapPath, isPersistentSmartMember } from './smart-roads/model/smart-member.js';
import {
  reflowSmartRoadMembers,
  reverseSmartMember,
  reverseSmartSource,
} from './smart-roads/model/member-reflow.js';
import {
  connectSmartRoadCrossings,
  disconnectSmartRoadAt,
  mergeSmartRoadsAtNodes,
} from './smart-roads/model/smart-topology.js';
import { appendContinuation } from './smart-roads/model/continuation.js';
import {
  clearRoadStructure,
  removeRoadStructureSpan,
  setRoadStructureSpan,
  setWholeRoadStructure,
  migrateLegacySmartRoadStructures,
} from './smart-roads/model/structure-edit.js';
import { propertyTabs as groupedPropertyTabs, parkCanvasControls } from './smart-roads/ui/property-tabs.js';
import { roadDrawingPreview, continuationFeatureIds } from './smart-roads/ui/drawing-preview.js';
import { smartRoadNodeSnap } from './smart-roads/geometry/node-snap.js';
import { drawingRoadProfile, drawingSmartRoadEnabled } from './smart-roads/model/profile.js';
import { installLayerReorder, installReferenceReorder } from './editor/ui/layer-reorder.js';
import { welcome, newMapDialog, planetDialog } from './planet/setup.js';
import { createPlanet } from './planet/project.js';
import { earthLike, geographicCoordinate, isPlanet, planetExtent, projectCoordinate, MAX_LATITUDE } from './planet/coordinates.js';
import { mercatorExportRegion } from './planet/edit-window.js';
import { terrainImport, terrainExport } from './planet/terrain-import.js';
import { groundDrag, groundFrame, localPlanetCoordinates, localReferenceTransform, longitudeNear } from './planet/ground-transform.js';
import { runProgress } from './editor/ui/progress.js';
import { ALL_LAYER_GROUP, favoriteLayers, groupName, orderedGroups } from './editor/ui/layer-groups.js';
import { gridMarkup } from './editor/render/grid.js';
import { usesGraticule } from './planet/editor-grid.js';
import { comparePaint, paintBand, paintClass, POINT_ICON_PAINT_BAND, preparedPaintOrder } from './editor/geometry/paint-order.js';
import { gradeAt } from './editor/geometry/structure-grade.js';
import { nearestPath } from './editor/geometry/nearest-path.js';
import { openSettings } from './editor/ui/settings-session.js';
import { renderLineStyle, renderDefaults, renderAttributes } from './editor/ui/property-panels.js';
import { layerStyleDialog } from './editor/ui/layer-style-editor.js';
import { applyLayerStyleEdit, applyObjectStyleEdit, recolorLayer } from './editor/model/layer-style-edit.js';
import { objectPropertyAllowed, resolvedTextStyle, ownsObjectStyle, withStyleResolutionCache } from './editor/model/style-resolver.js';
import {rememberColor as rememberProjectColor} from './editor/model/color-memory.js';
import {enhancePaintColorInput} from './editor/ui/color-control.js';
import {setProjectCatalog,isCircleCategory} from './editor/model/project-catalog.js';
import {saveObjectAsLayer,deleteProjectLayer} from './editor/model/project-layers.js';
import { updateMarkup } from './editor/ui/retained-markup.js';
import { refreshAndroidLayerColumns } from './editor/ui/android-layer-columns.js';
import { installSlidePicker } from './editor/ui/android-slide-picker.js';
import { prepareNodeDrag, translateNodeDrag } from './editor/geometry/move-selection.js';
import { installCircleTool } from './editor/ui/circle-tool.js';
import { installRoadJunctionTools } from './editor/ui/road-junction-tools.js';
import { installEngineeringTool } from './editor/ui/engineering-tool.js';
import { installSketchTool } from './editor/sketch/tool.js';
import { installRailwayTool } from './editor/ui/railway-tool.js';
import { platformAxis, platformUsesTrack, reversePlatformTrack, syncPlatforms } from './editor/model/platforms.js';
import { engineeringBisectorSnap, projectOnGuide } from './editor/geometry/engineering-alignment.js';
import { installLayerPicker, swapLayerIndex, orderedLayers } from './editor/ui/layer-picker.js';
import { installLayerSearchOverlay } from './editor/ui/layer-search-overlay.js';
import { installObjectSearch } from './editor/ui/object-search.js';
import { installSidebars } from './editor/ui/sidebars.js';
import { HeldKeys, matchesKey, additiveModifierActive, constrainDirection, lineDragAction } from './editor/input/bindings.js';
import { spanAt, wholeStructureSpan, ownsPathHeight } from './editor/geometry/structures.js';
import { installAdvanced } from './editor/ui/advanced-tools.js';
import {
  rings,
  allNodes,
  containsPoint,
  nearestBoundary,
  boxRegion,
  featureInRegion,
  geometryInRegion,
  ringPoints,
  clearUnusedNodes,
} from './editor/geometry/rings.js';
import {
  containsWaterSurface,
  isLandSurface,
  isWaterCutout,
  isWaterSurface,
  landBoundaryInRegion,
  waterSurfaceInRegion,
  waterSurfaceLayout,
} from './editor/geometry/water-surfaces.js';
import { selectionMarkup, sourceSelectionMarkup, memberWaySelectionMarkup, geometryPreviewMarkup } from './editor/render/geometry-preview.js';
import { holePreview } from './editor/geometry/area-operations.js';
import { operationHint, shortcutLabel } from './editor/ui/operation-hints.js';
import { INTERFACE_COMPONENTS, applyInterfaceSettings } from './editor/state/interface-components.js';
import { exportFileBase, projectFileName, exportDimensions, pdfExportPage, printPDFInBrowser, createTIFF, dataURLBytes, bytesDataURL } from './editor/render/map-export.js';
import { encodeMapPNG, renderRasterTiles } from './editor/render/export-raster.js';
import {renderExportMap}from './editor/render/export-map.js';
import {mapExportDialog}from './editor/ui/map-export-dialog.js';
import { HistoryCodec } from './editor/state/history-codec.js';
import { roadMetricsForSave } from './planet/road-metrics.js';
import { AssetURLs } from './editor/import/asset-urls.js';
import { edgeSnap } from './editor/geometry/edge-snap.js';
import { compatibleSnap, dragSnap } from './editor/geometry/drag-snap.js';
import { materializeSVG, markSVGSourceChanged, consumeSVGSourceChange } from './editor/import/svg-source.js';
import { moveObjects, copyObjects, pasteObjects, transferObjects, openPolygon } from './editor/geometry/object-edit.js';
import { createAndroidSelectionToolbar, createAndroidTransformView } from './editor/ui/android-transform.js';
import { appendObjectTransformControls, transformBounds, transformSelection } from './editor/ui/object-transform-controls.js';
import { nodesInBox, deleteNodes, copyNodes, pasteNodes, moveNodes } from './editor/geometry/node-edit.js';
import { captureGeneratedMemberNodes } from './smart-roads/model/manual-sections.js';
import { settings, ZoomLevels, osmZoom, minimumZoom, roadPaintOrder, defaultPriority } from './editor/state/settings.js';
import { REFERENCE_GROUP, referenceLayerKey, isReferenceLayerKey, referenceVisible, referenceLocked, referenceOpacity, planetBasemapLocked, referenceFamilyId, moveReferenceLayers } from './editor/model/reference-layer.js';
import { VectorTileCache, geometryVisibleAtZoom, geometryPaintedAtZoom, labelVisibleAtZoom } from './editor/render/tiles.js';
import {styleLayoutScale}from'./editor/render/style-zoom.js';
import { compatibleOutlines, outlinePaint } from './editor/render/shared-outline.js';
import { cameraSceneFits, sceneCoverage, sceneNeedsRefresh, sceneWindow } from './editor/render/scene-window.js';
import { dragPaintSelector, dragPaintOwners, patchDragScene } from './editor/render/drag-scene.js';
import { nearestOnPoints, intersectsBox, pointInPolygon } from './editor/geometry/line-math.js';
import { objectMeasurements, formatObjectMeasurement } from './editor/geometry/object-measurements.js';
import { nearestOrthogonalGuide as findOrthogonalGuide, selectOrthogonalReference } from './editor/geometry/orthogonal-guide.js';
import { createSideRoads } from './editor/geometry/side-roads.js';
import {
  layerMarkup,
  layerTabsMarkup,
  layerFilterMarkup,
  layerTabGroups,
  sideRoadDialog,
  showForm,
  scaleMarkup,
} from './editor/ui/editor-ui.js';
import { LAYER_DOMAIN_ORDER } from './editor/model/layer-domain.js';
import { LABEL_DEFAULT_PLACE, LABEL_TYPES, labelMetrics } from './editor/model/catalog.js';
import { AutosaveController } from './editor/state/autosave.js';
import { isRoad, isRail, defaultLevel, osmHighway } from './editor/model/catalog.js';
import { importOsmXml, isOsmXml } from './osm/import.js';
import { exportOsmXml } from './osm/format/xml-writer.js';
import { detachNode, remapNodes, spanNodes } from './editor/geometry/bridges.js';
import { projectSettings, shortcutSettings, fitCanvasToContent } from './editor/ui/project-settings.js';
import {
  categories,
  projectCategories,
  category,
  uid,
  createProject,
  demoProject,
  validateProject,
  separateLineNodes,
  addFeature,
  removeFeature,
  removeFeatures,
  roadConnectionIndex,
  connectRoads,
  pointFeatureAtNode,
} from './editor/model/model.js';
import { serializeProject, stripLegacySnapshotTags } from './editor/model/layered-schema.js';
import { drawing, exportSVG, esc, featureStyle, lineWidth, usesScreenWidth } from './editor/render/render.js';
import { prepareCameraScene, updateRetainedScene, updateSVGContents, hasRenderedLabel, renderedLabels, hasSuppressedIcon } from './editor/render/retained-scene.js';
import { CameraRenderer } from './editor/render/camera-client.js';
import { sceneGestureOptions } from './editor/render/gesture-options.js';
import { referenceMarkup, updateReferenceImage } from './editor/render/reference.js';
import { installSelectionTools } from './editor/ui/selection-tools.js';
import { editorToolIcon, installToolToolbar } from './editor/ui/tool-toolbar.js';
import { installTouchToolbar } from './editor/ui/touch-toolbar.js';
import { SOURCE_UNITS, MAP_UNITS, metresPerPixel, convertScale } from './editor/import/import-units.js';
import {
  installImport,
  refreshSVGReferences,
  referenceControls,
  referenceHit,
  referenceOverlay,
  dragReference,
  syncReferenceVectors,
  referenceTransform,
  referenceCursor,
} from './editor/import/import-ui.js';
import { svgGroups, sanitizeSVG, extractSVG, importFactor } from './editor/import/import.js';
import {migrateLegacyEmbeddedImages} from './editor/import/legacy-images.js';
import { rasterPreviewBlob } from './editor/render/raster-preview.js';
import { RasterDetailCache, rasterUVBounds } from './editor/render/raster-detail.js';
import { referenceLocal } from './editor/geometry/reference-transform.js';
import {
  ensureProperties,
  propertyFields,
  setProperty,
  reverseDirection,
  rememberDefaults,
  rememberCustomAppearance,
} from './editor/model/properties.js';
import {
  findSnap,
  commitSnap,
  canShare,
  insertAt,
  projectSegment,
  disconnectLineAt,
  mergeLinesAtNodes,
} from './editor/geometry/geometry.js';
import { spatialIndex } from './editor/geometry/spatial-index.js';
import { setupShell, showMenu, closeMenu } from './editor/ui/menus.js';
import { showAbout, showOperationGuide } from './editor/ui/help.js';
import { installNameGenerator } from './editor/ui/name-generator.js';
import { nameGeneratorToggleMarkup } from './editor/ui/name-generator-markup.js';
import { styleBundle, applyStyleBundle } from './editor/model/style-io.js';
import { createStyleArchive, readStyleFile, loadStylePreset } from './editor/model/style-package.js';
import { isTextCategory as isLabelCategoryId, isTextFeature as isLabelFeature, objectType } from './editor/model/catalog.js';
import { initI18n, defaultMapName, locale, t } from './editor/ui/i18n.js';
initI18n();
const $ = (id) => document.getElementById(id),
  map = $('map'),
  NS = 'http://www.w3.org/2000/svg';
const mobile = document.documentElement.classList.contains('android-editor');
let projectLoadCount = 0;
let mobileDrawMode = 'preview', mobileDrawingBar = null, mobileCheckpointTimer;
let androidToolbar, androidSelectionBar, mobileLeaving = false;
let androidPropertySheet, mobileLayerTarget = false;
let androidToolOptions, mobileNodeInsert = false, mobileInsertionMarker;
let mobileTransformBar, mobileTransform = null;
const mobileSelectionKey = () => referenceSelection ? 'image:' + referenceSelection : selected.join(',');

const mobileDraftRedo = [];
const mobileDrawing = () => bridgeSelection ? 'structure' : tool === 'point' ? 'point' : engineeringUI?.ownsQuickDraw() ? 'quick' :
  engineeringUI?.ownsGuideDraw() ? 'guide' :
  roadJunctionUI?.mode() === 'road-roundabout' ? 'roundabout' :
  tool === 'continue-pick' && mobile ? 'continue-pick' :
  ['line', 'polygon'].includes(tool) && !bridgeSelection && !removeSpanMode ? 'path' : '';
if (mobile) installAndroidInput(map, {
  mode: () => mobileDrawMode,
  drawing: () => orthogonalDirectionPicking ? '' : mobileDrawing(),
  placement: () => mobileNodeInsert,
  previewPlacement: at => previewMobileInsertion(at),
  commitPlacement: at => finishMobileInsertion(at),
  measuring: () => tool === 'measure' && !planetUI?.isPlacing(),
  previewMeasure: at => updateMobileMeasurement(at, false),
  commitMeasure: at => updateMobileMeasurement(at, true),
  commitEngineering: at => engineeringUI?.placeTouchPoint(coord({ clientX: at.x, clientY: at.y })),
  canStartConstruction: kind => kind === 'structure' ? !bridgeSelection?.first : kind === 'roundabout' ? roadJunctionUI.canStartRadius() : engineeringUI?.canStartPrimitive(),
  startConstruction: (kind, at) => {
    const point = coord({ clientX: at.x, clientY: at.y });
    if (kind === 'structure') map.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: at.x, clientY: at.y }));
    else if (kind === 'roundabout') roadJunctionUI.startRadius(point);
    else engineeringUI.placeTouchPoint(point);
  },
  allowMenu: () => tool === 'select' && !bridgeSelection && !removeSpanMode &&
    !(railwayUI?.isActive() && railwayUI.mode() === 'turnout'),
  blankTap: at => {
    if (!railwayUI?.isActive() || railwayUI.mode() !== 'double' ||
        hit(coord({ clientX: at.x, clientY: at.y }), true)) return false;
    railwayUI.close();
    return true;
  },
  doubleTap: at => {
    if (tool !== 'select' || drag?.moved || administrativeUI?.isSetting() || railwayUI?.isActive() || planetUI?.isPlacing()) return false;
    const target = hit(coord({ clientX: at.x, clientY: at.y }), true);
    if (!isLabelFeature(target) || !editable(target)) return false;
    // Android consumes this release before it reaches the map's normal
    // pointerup handler. Finish the pending tap so rendering exits drag mode.
    if (drag) endDrag();
    cancelClick();
    clickContext = null;
    selected = [target.id];
    active = target.category;
    beginLabelEditor(target);
    panels();
    return true;
  },
  transform: (before, after) => {
    if (planetUI?.transformTouchGlobe(before, after)) return;
    const origin = coord({ clientX: before.x, clientY: before.y });
    const bounds = cameraScreenRect || map.getBoundingClientRect();
    const next = Math.min(500, Math.max(0.00001, scale() * after.distance / before.distance));
    view.x = origin.x - (after.x - bounds.left) / next;
    view.y = origin.y - (after.y - bounds.top) / next;
    view.w = bounds.width / next;
    view.h = bounds.height / next;
    zoomLevels.reset(next);
    if (lastSceneKey) previewCamera();
    else scheduleRender();
  },
});
// Keep the visual handle small while using one deliberately tighter hit area
// for both node selection and node dragging.  Previously these entry points
// each embedded a different radius (12, 5, or 4 px), so a press that missed a
// handle in one mode could still be reinterpreted as line insertion in another.
const NODE_HIT_RADIUS_PX = mobile ? 10 : 6;
let project = createProject(),
  selected = [],
  selectedRelations = [],
  active = mobile ? localStorage.getItem('ofmp.android.activeLayer') || 'primary' : 'street',
  activeLabelPlace = LABEL_DEFAULT_PLACE,
  tool = 'select',
  orthogonalDrawing = false,
  orthogonalDirectionPicking = false,
  orthogonalReference = null,
  orthogonalDistance = null,
  orthogonalGuide = null,
  draft = [],
  hover = null,
  drag = null,
  nodeSelection = null,
  history = [],
  future = [],
  hidden = new Set(),
  locked = new Set(),
  view = { x: 0, y: 0, w: 12000, h: 8000 },
  pendingImport = null,
  dirty = false,
  continuing = null,
  snapHit = null,
  showLabels = true,
  bridgeSelection = null;
project.name = defaultMapName();
let planetFileName = '';
const displayedProjectName = () => planetFileName || t(project.name);
document.addEventListener('ofmp:localechange', () => {
  $('projectName').value = displayedProjectName();
  document.title = displayedProjectName() + ' — OFMP 1.0';
});
let activeDragPerf = null,
  lastDragPerf = null;
let advanced = null,
  holeTarget = null,
  geometryPreview = null,
  hoverEndpoint = null,
  viewOnly = null,
  labelEditor = null;
let measurement = null;
let objectSearchPreview=[];
let completedMeasurements = [];
let measuringObjects = false;
let objectMeasurementCache = null;
let issueFocus = null, transformOpen = false;
let cursorOnMap = false;
let pendingModifierNodeAction = null;
const modifierTapLimitMs = 220;
function cancelModifierNodeAction() {
  pendingModifierNodeAction = null;
}
const historyCodec = new HistoryCodec(),
  assetURLs = new AssetURLs();
const nodeSet = new Set();
let nodeOwner = null,
  nodeClipboard = null,
  cursorWorld = null,
  drawingCategory = 'street',
  removeSpanMode = false,
  selectedSpan = null,
  lastEditableCategory = 'street',
  lastPointClick = null;
function markNodes(f, ids) {
  // Selecting a real source node explicitly leaves per-carriageway property
  // editing. The source geometry is now the target again.
  smartPartSelection = null;
  if (ids.length) selectedSpan = null;
  nodeSet.clear();
  for (const id of ids) nodeSet.add(id);
  nodeOwner = f?.id || null;
  nodeSelection = ids.at(-1) || null;
}
function markMultipleNodes(ids) {
  selectedSpan = null;
  nodeSet.clear();
  for (const id of ids) nodeSet.add(id);
  nodeOwner =
    selected.find((fid) => {
      const f = featureById(fid);
      return f && allNodes(f).some((id) => nodeSet.has(id));
    }) ||
    selected[0] ||
    'multi';
  nodeSelection = ids.at(-1) || null;
}
let referenceSelection = null;
let referenceSelectionLayers = null;
let selectionTools = null;
let circleTool = null;
let roadJunctionUI = null;
let engineeringUI = null;
let sketchUI = null;
let railwayUI = null;
let relationUI = null;
let smartRoadUI = null;
let administrativeUI = null, administrativeDrawingPlace = null;
let fillUI = null;
let smartPartSelection = null;
let planetUI = null,
  startScreen = null;
let nameGeneratorUI = null;
let scaleBarState = null;
let blockDoubleClickUntil = 0;
let lastStructureKey = { kind: null, time: 0 };
let shiftDown = false,
  altDown = false,
  ctrlDown = false;
const heldKeys = new HeldKeys();
const touchTools = { pan: false, add: false, move: false, direction: false };
let updateTouchToolbar = () => {};
let autoMultiSelectContext = '';
let autoMultiSelectValue = null;
let mobileClipboardHasEngineeringGuides = false;
const modifierDown = (name) => heldKeys.has(name) || (touchTools.direction && name === settings(project).directionModifier);
const shortcutKey = matchesKey;
const additiveSelectionActive = (event) => additiveModifierActive(event, settings(project).shortcuts.addSelection);
let contentRevision = 0,
  revision = 0,
  geometryRevision = 0,
  terminalGeometryRevision = 0,
  cameraRevision = 0,
  layerQuery = '',
  layerDomainFilter = new Set(),
  layerGroupFilter = ALL_LAYER_GROUP,
  lastSceneKey = '';
let layerSearchOverlay = null;
let layerFilterBar = null, layerTabsBar = null;
let layerTabActive = null;
function effectiveLayerDomains() {
  return layerDomainFilter.size === 0 || layerDomainFilter.size === LAYER_DOMAIN_ORDER.length
    ? null : new Set(layerDomainFilter);
}

let shortcutSpaceScopeKey;

function syncShortcutSpaceScope() {
  if (!window.desktop?.setShortcutSpaceScope) return;
  const target = document.activeElement;
  const scope = target?.matches('input[data-shortcut]') ? 'capture'
    : target?.matches('input, textarea, select') || target?.isContentEditable ||
      document.querySelector('dialog[open]') ? []
      : [settings(project).shortcuts.searchLayer, settings(project).shortcuts.searchObject]
        .filter(binding => binding?.endsWith('+space'));
  const key = JSON.stringify(scope);
  if (key === shortcutSpaceScopeKey) return;
  shortcutSpaceScopeKey = key;
  window.desktop.setShortcutSpaceScope(scope);
}
let retainedSceneWindow = null;
// null means invalidated; [] is a valid rendered empty reference layer.
let renderedReferences = null;
let refreshedReferenceProject = null;
const vectorPreviewJobs = new Map();
const vectorPreviewFailures = new Map();
let vectorPreviewTail = Promise.resolve();
const expandedGroups = new Set(),
  tileCache = new VectorTileCache(),
  zoomLevels = new ZoomLevels();
function indexedSourceTail() {
  return tileCache.sourceProject === project && tileCache.sourceFeatures === project.features &&
    tileCache.sourceLength <= project.features.length
    ? project.features.slice(tileCache.sourceLength)
    : null;
}
function featureById(id) {
  if (!id) return null;
  const index = tileCache.sourcePaintOrder?.get(id);
  const cached = index === undefined ? null : project.features[index];
  if (cached?.id === id) return cached;
  // The source index is a render cache.  It is deliberately retained across
  // cheap repaint/drag revisions, but feature editing can replace or reorder
  // the array without changing the project object.  Falling back only to the
  // appended tail in that case made every pre-existing feature look missing:
  // hit testing, selection and node editing then silently stopped working.
  // Resolve against the authoritative feature array whenever the cached slot
  // does not prove that it still owns this id.
  return project.features.find((feature) => feature.id === id) || null;
}
function nodeOwnerFeatures(id, include = null) {
  const tail = indexedSourceTail();
  if (!tail || !tileCache.sourceNodeOwners)
    return project.features.filter((feature) => allNodes(feature).includes(id));
  const owners = new Set(tileCache.sourceNodeOwners?.get(id) || []);
  for (const feature of tail) if (allNodes(feature).includes(id)) owners.add(feature.id);
  // An intersection may add this node to an existing road after the source
  // index was built. Resolve ownership from nearby current geometry as well
  // as the cached ID map; otherwise the second drag moves a shared node.
  const q = project.nodes[id];
  if (q)
    for (const feature of tileCache.sourceCandidates({ x: q.x, y: q.y, x2: q.x, y2: q.y }))
      if (feature !== include && (feature.nodes.includes(id) || feature.holes?.some(ring => ring.includes(id)))) owners.add(feature.id);
  if (include) owners.add(include.id);
  return [...owners].map(featureById).filter(Boolean);
}
function smartReflowContext(parent, options = {}) {
  const tail = indexedSourceTail();
  if (!tail || !tileCache.sourceChildrenOf) return null;
  const newChildren = tail.filter((feature) => feature.extensions?.smartPart?.parent === parent.id);
  const tailOwners = new Map();
  for (const feature of tail) for (const id of allNodes(feature)) {
    if (!tailOwners.has(id)) tailOwners.set(id, new Set());
    tailOwners.get(id).add(feature.id);
  }
  return {
    children: [...(tileCache.sourceChildrenOf.get(parent.id) || []).map(featureById).filter(Boolean), ...newChildren],
    // Pointer moves cannot create or remove a member. Skip the defensive
    // duplicate scan during live node dragging; the complete reconciliation
    // still runs on pointerup and on structural edits.
    skipDedupe: options.skipDedupe === true,
    nodeOwners: { get: (id) => {
      const saved = tileCache.sourceNodeOwners.get(id), added = tailOwners.get(id);
      return saved || added ? new Set([...(saved || []), ...(added || [])]) : undefined;
    } },
    svgNodes: tileCache.sourceSVGNodes,
    lookup: featureById,
  };
}
function syncLocalRoadParts(feature) {
  if (!feature?.extensions?.smartRoad?.enabled) return;
  const children = [
    ...(tileCache.sourceChildrenOf?.get(feature.id) || []).map(featureById).filter(Boolean),
    ...(indexedSourceTail() || []).filter((child) => child.extensions?.smartPart?.parent === feature.id),
  ];
  syncDetachedRoadParts(project, feature, children);
}
function smartMemberContext(member) {
  const parentId = member.extensions?.smartPart?.parent;
  if (!parentId) return null;
  const parent = featureById(parentId);
  if (!parent) return null;
  return { parent, children: smartReflowContext(parent)?.children || null };
}
function structureEditContext(feature) {
  return feature?.extensions?.smartRoad?.enabled ? smartReflowContext(feature) :
    smartMemberPart(feature) ? smartMemberContext(feature) : null;
}
function roadCrossingContext(feature) {
  if (tileCache.sourceProject !== project || tileCache.sourceFeatures !== project.features ||
      !tileCache.sourceIndex || !tileCache.sourceChildrenOf) return null;
  const added = project.features.slice(tileCache.sourceLength);
  const addedBounds = added.map(item => ({ item, bounds: tileCache.sourceBounds(project, item) }));
  const candidatesFor = (path) => {
    const roots = nodeWindow(project, path).roots.filter(Boolean);
    if (!roots.length) return [];
    const box = {
      x: Math.min(...roots.map(root => root.x)) - 1,
      y: Math.min(...roots.map(root => root.y)) - 1,
      x2: Math.max(...roots.map(root => root.x2)) + 1,
      y2: Math.max(...roots.map(root => root.y2)) + 1,
    };
    return [
      ...tileCache.sourceCandidates(box),
      ...addedBounds.filter(({ bounds }) =>
        bounds && bounds.x <= box.x2 && bounds.x2 >= box.x && bounds.y <= box.y2 && bounds.y2 >= box.y)
        .map(({ item }) => item),
    ];
  };
  const candidates = [...new Set([...candidatesFor(feature), feature])];
  const children = [...new Set([
    ...(tileCache.sourceChildrenOf.get(feature.id) || []).map((id) => tileCache.sourceById.get(id)).filter(Boolean),
    ...added.filter((item) => item.extensions?.smartPart?.parent === feature.id),
  ])];
  const lookup = new Map([...candidates, ...children].map((item) => [item.id, item]));
  return {
    candidates,
    candidatesFor,
    children,
    lookup: (id) => lookup.get(id) || tileCache.sourceById.get(id) || null,
    ownersOf: (id) => [...(tileCache.sourceNodeOwners.get(id) || [])]
      .map((ownerId) => tileCache.sourceById.get(ownerId))
      .concat(added.filter((item) => allNodes(item).includes(id)))
      .filter(Boolean),
  };
}
const selectedFeatures = () => selected.map(featureById).filter(Boolean);
// Relation selection is a parallel set: features keep owning drag/edit gestures
// while a relation is highlighted or inspected on its own.
function selectRelationIds(ids, { additive = false } = {}) {
  const list = [...new Set(ids || [])].filter((id) =>
    (project.relations || []).some((relation) => relation.id === id));
  if (additive) {
    const next = new Set(selectedRelations);
    for (const id of list) next.has(id) ? next.delete(id) : next.add(id);
    selectedRelations = [...next];
  } else {
    selectedRelations = list;
    if (selectedRelations.length) selected = [];
  }
  if (selectedRelations.length || additive) {
    referenceSelection = null;
    selectedSpan = null;
    markNodes(null, []);
  }
  setTool('select', true, { preserveSelection: true, deferRender: true });
  render();
  panels();
  relationUI?.refresh?.();
}
function selectFeatureIds(ids, { additive = false } = {}) {
  const list = [...new Set(ids || [])].filter(featureById);
  if (additive) {
    const next = new Set(selected);
    for (const id of list) next.has(id) ? next.delete(id) : next.add(id);
    selected = [...next];
  } else {
    selected = list;
    selectedRelations = [];
  }
  referenceSelection = null;
  selectedSpan = null;
  markNodes(null, []);
  setTool('select', true, { preserveSelection: true, deferRender: true });
  render();
  panels();
}
const selectionGeometryKinds = () => {
  const kinds = new Set(selectedFeatures().map((feature) => feature.geometry).filter(Boolean));
  if (selectedRelations.length) kinds.add('polygon');
  return kinds;
};
const mixedGeometrySelection = () => selectionGeometryKinds().size > 1;
function selectedMoveIds() {
  const ids = new Set(selected);
  for (const id of selectedRelations) {
    const relation = (project.relations || []).find((item) => item.id === id);
    if (!relation || relationTypeOf(relation) !== 'multipolygon' || relationLocked(project, relation)) continue;
    for (const member of relationMembers(project, relation))
      if (member.type === 'way') {
        const feature = featureById(memberId(member));
        if (feature && editable(feature)) ids.add(feature.id);
      }
  }
  return [...ids];
}
function zoomToRelations(ids) {
  const boxes = (ids || [])
    .map((id) => (project.relations || []).find((relation) => relation.id === id))
    .filter(Boolean)
    .map((relation) => relationBounds(project, relation, { revision: contentRevision }))
    .filter(Boolean);
  if (!boxes.length) return;
  const box = boxes.reduce((a, b) => ({
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2),
  }));
  const pad = Math.max(box.x2 - box.x, box.y2 - box.y, 1) * 0.15;
  const ratio = map.clientWidth / Math.max(1, map.clientHeight);
  let w = box.x2 - box.x + pad * 2;
  let h = box.y2 - box.y + pad * 2;
  if (w / h < ratio) w = h * ratio;
  else h = w / ratio;
  view = {
    x: (box.x + box.x2) / 2 - w / 2,
    y: (box.y + box.y2) / 2 - h / 2,
    w,
    h,
  };
  zoomLevels.reset(scale());
  invalidateScene();
  render();
}
let patchRoadPaintOnNextRender = false;
let appendPointOnNextRender = false;
function invalidateScene({pointOnly = false,appendOnly = false,unchangedRoads=false,affine=null,styleFeatureIds=null,geometryFeatureIds=null,nodeIds=null,
  removedPoint = null, platformsChanged = undefined, nodeOwnershipUnchanged = false, historyChanges = null} = {}) {
  platformsChanged ??= !pointOnly && syncPlatforms(project);
  patchRoadPaintOnNextRender = Boolean(styleFeatureIds && !platformsChanged);
  appendPointOnNextRender = pointOnly && (appendOnly || Boolean(removedPoint));
  if (window.__ofmpTraceInvalidations) {
    const trace = (window.__ofmpInvalidateTrace ||= []);
    if (trace.length < 200) trace.push(new Error().stack);
  }
  const draggedNodes = nodeIds ? [...nodeIds] : affine?.nodeIds || (drag?.type === 'node' ? [...(drag.ids || []), drag.id].filter(Boolean) : []);
  if (draggedNodes.length && !drag?.smartSourceIds?.length && !platformsChanged) updateNodeWindows(project, draggedNodes);
  else if (!historyChanges && !pointOnly && !appendOnly && (!styleFeatureIds || platformsChanged)) clearNodeWindows(project, { preserveSVG: true });
  revision++;
  if (!pointOnly) geometryRevision++;
  if (!pointOnly && !unchangedRoads && (!styleFeatureIds || platformsChanged)) terminalGeometryRevision++;
  if (historyChanges) {
    // 分层运行时会把历史补丁里的扁平记录重新包装成 live handle；若身份对齐
    // 失败，patchSourceHistory 会返回 false，此时退回脏标记或整表重建，避免
    // 画面停留在旧瓦片。
    if (!tileCache.patchSourceHistory(project, revision, historyChanges, draggedNodes)) {
      const ids = [...historyChanges.keys()];
      if (!tileCache.markSourceDirty(project, revision, ids, draggedNodes)) tileCache.invalidate();
    }
  } else if (removedPoint) tileCache.removeSourcePointTail(project, revision, removedPoint.feature, removedPoint.nodeId);
  else if (pointOnly) tileCache.appendSourcePoints(project, revision);
  else if (appendOnly) tileCache.appendSourceFeatures(project, revision);
  else if (styleFeatureIds && !platformsChanged) tileCache.markSourceDirty(project, revision, styleFeatureIds);
  else if (geometryFeatureIds && !platformsChanged)
    tileCache.markSourceDirty(project, revision, geometryFeatureIds, draggedNodes, nodeOwnershipUnchanged);
  if (affine && !platformsChanged) tileCache.markSourceDirty(project, revision, affine.objectIds, draggedNodes);
  if (drag?.moved && ['node', 'objects'].includes(drag.type) && (!geometryFeatureIds || platformsChanged))
    tileCache.markSourceDirty(
      project,
      revision,
      [...(drag.type === 'objects' ? drag.ids || [] : [drag.featureId, ...(drag.smartSourceIds || [])]),
        ...(drag.smartRoadChanges || []),
        ...(platformsChanged ? project.features.filter(f=>f.extensions?.railwayPlatform&&!f.extensions.platformLocked).map(f=>f.id) : [])],
      draggedNodes, nodeOwnershipUnchanged,
    );
  lastSceneKey = '';
}
try {
  const saved = !window.desktop && localStorage.getItem('ofmp.recovery');
  if (saved) {
    project = validateProject(JSON.parse(saved), { tolerant: true });
    $('saveState').textContent = '已恢复本地草稿';
  }
} catch {
  notify('草稿无法恢复，已打开空白地图');
}
function notify(message) {
  $('toast').textContent = t(message);
  $('toast').classList.add('show');
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => $('toast').classList.remove('show'), 4000);
}
let snapshotCache = null,
  persistedSnapshot = null;
let pointHistoryOnly=false,appendHistoryOnly=false,styleHistoryIds=null,nodeHistoryIds=null,geometryHistoryIds=null;
let planetReferenceHistoryOnly = false;
const recentHistory = new Map();
const pendingHistoryReads = new Map();
let recentHistoryBytes = 0;
function retainHistory(ref, data) {
  if (!ref?.__ofmp_history || typeof data !== 'string') return;
  const key = ref.__ofmp_history;
  if (recentHistory.has(key)) recentHistoryBytes -= recentHistory.get(key).length;
  recentHistory.delete(key);
  recentHistory.set(key, data);
  recentHistoryBytes += data.length;
  while (recentHistoryBytes > 32 * 1024 * 1024 && recentHistory.size > 1) {
    const oldest = recentHistory.keys().next().value;
    recentHistoryBytes -= recentHistory.get(oldest).length;
    recentHistory.delete(oldest);
  }
}
function cachedHistory(ref) {
  const key = ref?.__ofmp_history;
  const data = recentHistory.get(key);
  if (data) retainHistory(ref, data);
  return data;
}
function clearRecentHistory() {
  recentHistory.clear();
  pendingHistoryReads.clear();
  recentHistoryBytes = 0;
}
function snapshot() {
  if (snapshotCache?.project !== project || snapshotCache.revision !== contentRevision) {
    snapshotCache = { project, revision: contentRevision, data: historyCodec.capture(project,{
      pointOnly:pointHistoryOnly,appendOnly:appendHistoryOnly,styleFeatureIds:styleHistoryIds,nodeIds:nodeHistoryIds,
      geometryFeatureIds:geometryHistoryIds,planetReferenceOnly:planetReferenceHistoryOnly,
    }) };
    pointHistoryOnly=false;appendHistoryOnly=false;styleHistoryIds=null;nodeHistoryIds=null;geometryHistoryIds=null;
    planetReferenceHistoryOnly = false;
  }
  return snapshotCache.data;
}
// This is a soft renderer-memory budget.  Crossing it must never discard an
// undo state: the advanced history writer is asked to publish the stacks so
// that immutable disk references can replace the large in-memory strings.
// The budget includes state strings, recent lazy-state data and decoded asset
// storage, so it describes one consistent history cache rather than only one
// of its containers.
const historyMemoryBudget = 256 * 1024 * 1024;
let historyMemoryWarning = false, historyPersistenceRequested = false;
function historyMemoryUsage() {
  const stateBytes = [...history, ...future].reduce(
    (sum, value) => sum + (typeof value === 'string' ? value.length * 2 : 0),
    0,
  );
  const assets = historyCodec.stats();
  return {
    stateBytes,
    recentBytes: recentHistoryBytes * 2,
    assetBytes: assets.assetResidentBytes,
    totalBytes: stateBytes + recentHistoryBytes * 2 + assets.assetResidentBytes,
  };
}
function trimHistoryMemory() {
  const usage = historyMemoryUsage();
  if (usage.totalBytes <= historyMemoryBudget) {
    historyMemoryWarning = false;
    return usage;
  }
  // Persisting replaces live strings with immutable history references. It is
  // asynchronous, so avoid starting an unbounded number of concurrent writes.
  if (!historyPersistenceRequested && advanced?.persistNow) {
    historyPersistenceRequested = true;
    void advanced.persistNow().then(() => {
      historyPersistenceRequested = false;
      if (historyMemoryUsage().totalBytes <= historyMemoryBudget) historyMemoryWarning = false;
    }).catch(() => { historyPersistenceRequested = false; });
  }
  if (!historyMemoryWarning) {
    historyMemoryWarning = true;
  }
  return usage;
}
function historyState() {
  const data = snapshot();
  // A failed or interrupted history IPC may leave no usable compact reference.
  // Keep the in-memory state as the authoritative fallback; sending undefined
  // to the history service used to make every later edit retry all SVG assets.
  const ref = persistedSnapshot?.data === data ? persistedSnapshot.ref : null;
  return ref?.__ofmp_history ? ref : data;
}
async function readHistoryData(state) {
  const key = state?.__ofmp_history;
  if (!key) return state;
  const cached = cachedHistory(state);
  if (cached) return cached;
  const owner = project;
  const prior = pendingHistoryReads.get(key);
  if (prior?.owner === owner) return prior.work;
  console.info('[B3] readHistoryData start', {
    key,
    owner: owner.id,
    project: project.id,
    knownAssets: historyCodec.assetIds().length,
  });
  const work = window.desktop.readHistoryState(owner.id, state, historyCodec.assetIds()).then(loaded => {
    if (project !== owner) return null;
    if (loaded.assets) historyCodec.import(loaded.assets);
    console.info('[B3] readHistoryData loaded', {
      key,
      owner: owner.id,
      assets: Object.keys(loaded.assets || {}).length,
    });
    retainHistory(state, loaded.data);
    return loaded.data;
  });
  const read = { owner, work };
  pendingHistoryReads.set(key, read);
  try { return await work; }
  finally { if (pendingHistoryReads.get(key) === read) pendingHistoryReads.delete(key); }
}
let historyReadAhead = null;
function prepareNextHistoryRead() {
  if (!window.desktop?.readHistoryState || historyReadAhead !== null) return;
  const candidates = [history.at(-1), future.at(-1)];
  const candidate = candidates.find(state => state?.__ofmp_history &&
    !recentHistory.has(state.__ofmp_history) && !pendingHistoryReads.has(state.__ofmp_history));
  if (!candidate) return;
  const owner = project;
  historyReadAhead = setTimeout(() => {
    historyReadAhead = null;
    if (owner !== project || cameraFramePending || drag ||
        ![history.at(-1), future.at(-1)].includes(candidate)) return;
    void readHistoryData(candidate).catch(() => {}); // The explicit undo still reports unreadable history.
  }, 180);
}
async function restoreHistoryState(state) {
  const data = await readHistoryData(state);
  return data === null ? null : historyCodec.restore(data);
}
function remember() {
  history.push(snapshot());
  future = [];
}
const mobileHistoryCurrent = { sessionHistory: true };
const sessionHistoryEnabled = mobile && !window.desktop?.saveHistory;
function recordSessionHistory(entry) {
  history.push({ sessionHistory: true, ...entry });
  future = [];
}
function setSessionHistoryField(field, value, label, options) {
  recordSessionHistory({ field, label, before: project[field], after: value, options });
  project[field] = value;
  changed(label, options);
}
function changed(label, options) {
  const nameOnly = options?.projectName === true;
  const extentOnly = options?.extentOnly === true;
  const referenceOnly = (options?.planetReferenceId || options?.planetReferenceIds?.length) && isPlanet(project);
  const rasterOnly = options?.rasterReferenceOnly === true;
  const platformsChanged = !nameOnly && !referenceOnly && !rasterOnly && !options?.replaying &&
    !options?.pointOnly && !options?.railwaysUnchanged && syncPlatforms(project);
  if (platformsChanged) options = { ...options, pointOnly: false, appendOnly: false, styleFeatureIds: null, nodeIds: null, geometryFeatureIds: null };
  const profile = globalThis.__ofmpFillPerformanceProbe ? {label,started:performance.now(),stages:[]} : null;
  const stage = name => {if(profile)profile.stages.push({stage:name,ms:performance.now()-profile.started});};
  setProjectCatalog(project);
  const administrativeChanges=nameOnly || referenceOnly || rasterOnly || options?.replaying || options?.styleOnly || options?.administrativeRelationsOnly || options?.administrativeUnchanged || options?.pointOnly || options?.styleFeatureIds
    ? [] : maintainAdministrativeBoundaries(project);
  selected=remapAdministrativeSelection(selected,administrativeChanges);
  if(nodeOwner&&administrativeChanges.mergedIds?.has(nodeOwner)){
    const ownerId=remapAdministrativeSelection([nodeOwner],administrativeChanges)[0],
      owner=project.features.find(f=>f.id===ownerId),ids=owner?new Set(allNodes(owner)):new Set();
    markNodes(owner,[...nodeSet].filter(id=>ids.has(id)));
  }
  if(administrativeChanges.length)options={...options,pointOnly:false,appendOnly:false,styleFeatureIds:null,nodeIds:null,geometryFeatureIds:null};
  stage('administrative');
  trimHistoryMemory();
  contentRevision++;
  pointHistoryOnly=options?.pointOnly===true;
  appendHistoryOnly=options?.appendOnly===true;
  styleHistoryIds=nameOnly ? [] : options?.styleFeatureIds || null;
  nodeHistoryIds=options?.nodeIds || null;
  geometryHistoryIds=options?.geometryFeatureIds || null;
  planetReferenceHistoryOnly = !!referenceOnly;
  if(options?.restoredData&&!administrativeChanges.length){
    snapshotCache={project,revision:contentRevision,data:options.restoredData};
    persistedSnapshot=options.restoredRef?.__ofmp_history?{data:options.restoredData,ref:options.restoredRef}:null;
  }
  if (!nameOnly && !referenceOnly && !rasterOnly && !extentOnly && !options?.sketchOnly)
    invalidateScene({ ...options, platformsChanged });
  if (typeof autosave !== 'undefined') autosave.configure();
  dirty = true;
  if (mobile) {
    clearTimeout(mobileCheckpointTimer);
    const committedProject = project;
    const checkpoint = () => {
      if (project !== committedProject) return;
      if (cameraFramePending || drag?.moved) {
        mobileCheckpointTimer = setTimeout(checkpoint, 700);
        return;
      }
      void autosave.tick();
    };
    mobileCheckpointTimer = setTimeout(checkpoint, 700);
  }
  $('saveState').textContent = '未保存 · 自动草稿';
  clearTimeout(changed.timer);
  changed.timer = setTimeout(() => {
    if (window.desktop) return;
    try {
      localStorage.setItem('ofmp.recovery', JSON.stringify(roadMetricsForSave(project)));
      $('saveState').textContent = '草稿已自动备份';
    } catch {
      $('saveState').textContent = '草稿空间不足，请保存文件';
    }
  }, 500);
  advanced?.updated(label, options?.replaying);
  prepareNextHistoryRead();
  stage('history');
  if(options?.administrativeRelationsOnly&&administrativeUI?.isSetting()&&administrativeUI.refreshRelations()){
    // Relation picking changes highlight and inspector data. Keep the dimmed
    // base scene in place; the next normal render uses the new revision and
    // updates boundary-name labels, including when leaving this tool.
    $('undo').disabled=!history.length;$('redo').disabled=!future.length;
    panels();return;
  }
  if (nameOnly || referenceOnly || rasterOnly || options?.sketchOnly) {
    if (nameOnly) document.title = displayedProjectName() + ' — OFMP 1.0';
    else if (rasterOnly) paintRasterReferenceDrag();
    else if (referenceOnly) planetUI?.refreshReferences({ namesOnly: options.planetReferenceNamesOnly });
    else sketchUI?.schedule();
    $('undo').disabled = !history.length;
    $('redo').disabled = !future.length;
  } else {
    if (extentOnly) paintMapExtent();
    render();
  }
  stage('render');
  if (extentOnly && !options.refreshInspector && tool === 'select' && !selected.length && !referenceSelection) syncMapDimensions();
  else panels();
  stage('panels');
  if(profile){const records=globalThis.__ofmpEditTimings ||= [];records.push(profile);if(records.length>32)records.shift();}
}
// Keep a bounded run of reversible edits so several consecutive point or
// width changes can reuse the live spatial indexes. The durable history uses
// the same snapshots for every edit, including edits outside this journal.
const localHistoryLimit = 16;
let localHistory = null;
function currentHistoryJournal(depth = history.length) {
  return localHistory?.project === project && localHistory.revision === contentRevision &&
    localHistory.depth === depth ? localHistory : { project, undo: [], redo: [] };
}
function recordHistoryDelta(journal, delta) {
  journal.undo.push(delta);
  if (journal.undo.length > localHistoryLimit) journal.undo.shift();
  journal.redo.length = 0;
  journal.revision = contentRevision;
  journal.depth = history.length;
  localHistory = journal;
}
function edit(fn, label, options) {
  const sourceSelected = !options?.styleOnly && selectedFeatures().some((feature) => feature.extensions?.svgSource);
  const referencesBefore = project.references;
  const referenceCountBefore = referencesBefore.length;
  const featureCountBefore=project.features.length;
  const previousName = options?.projectName ? project.name : null;
  const referenceIds = options?.planetReferenceIds || (options?.planetReferenceId ? [options.planetReferenceId] : []);
  const referenceRecords = isPlanet(project) && referenceIds.length ? planetAtlas(project).references : null;
  const previousReferences = referenceRecords && referenceIds.map(id => referenceRecords[id]).filter(Boolean);
  const patchedStyles = !sourceSelected && options?.styleFeatureIds?.length <= 128
    ? options.styleFeatureIds.map(id => featureById(id)).filter(Boolean).map(feature =>
        ({ feature, before: structuredClone(feature.style) }))
    : null;
  const localPoint = options?.historyPoint;
  const sharedNode = localPoint?.id && Object.hasOwn(project.nodes, localPoint.id) ? localPoint.id : null;
  const journal = currentHistoryJournal();
  localHistory = null;
  remember();
  try {
    fn();
    if(options?.appendOnly&&!sourceSelected&&project.references===referencesBefore&&project.references.length===referenceCountBefore&&project.features.length>=featureCountBefore&&!project.features.slice(featureCountBefore).some(feature=>feature.geometry==='line'))options={...options,unchangedRoads:true};
    if (sourceSelected || project.references !== referencesBefore || project.references.length !== referenceCountBefore)
      markSVGSourceChanged(project);
    changed(label, sourceSelected ? {...options,pointOnly:false,appendOnly:false,styleFeatureIds:null} : options);
    let delta;
    if (previousReferences?.length) {
      const references = previousReferences.map(before => ({ before, after: referenceRecords[before.id] }))
        .filter(({ before, after }) => after && before !== after);
      if (references.length) delta = { references, namesOnly: options.planetReferenceNamesOnly };
    } else if (options?.projectName) {
      delta = { name: { before: previousName, after: project.name } };
    } else if (styleHistoryIds && patchedStyles?.length) {
      delta = { styles: patchedStyles.map(record =>
        ({ ...record, after: structuredClone(record.feature.style) })) };
    } else if (pointHistoryOnly && localPoint && project.features.length === featureCountBefore + 1) {
      const feature = project.features.at(-1);
      if (feature.geometry === 'point' && feature.nodes.length === 1) {
        const nodeId = feature.nodes[0] !== sharedNode ? feature.nodes[0] : null;
        delta = { feature, nodeId, point: nodeId ? { ...project.nodes[nodeId] } : null };
      }
    }
    if (delta) recordHistoryDelta(journal, delta);
    return true;
  } catch (e) {
    // Keep the stack in the developer console. The toast stays concise for
    // users, while desktop workflow tests can now identify the failed editor
    // boundary instead of reporting only the final translated message.
    console.error('OFMP edit failed' + (label ? ` (${label})` : '') + '\n' + (e?.stack || e));
    project = historyCodec.restore(history.pop());
    invalidateScene();
    notify(e.message);
    render();
    panels();
    return false;
  }
}
const groupKey = (group) => 'group:' + group,
  isGroupKey = (id) => typeof id === 'string' && id.startsWith('group:');
const belongsTo = (set, f) => !!f && (set.has(f.category) || set.has(groupKey(category(f.category).group)));
const viewMatches = (token, f) =>
  !token || token === f.category || (isGroupKey(token) && category(f.category).group === token.slice(6));
const visible = (f) =>
  !!f &&
  viewMatches(viewOnly, f) &&
  !belongsTo(hidden, f) &&
  (!f.extensions?.svgSource ||
    project.references.some((r) => r.id === f.extensions.svgSource.refId && referenceVisible(project, r)));
const editable = (f) => {
  if (!visible(f) || belongsTo(locked, f)) return false;
  const parentId = f.extensions?.smartPart?.parent;
  const parent = parentId && featureById(parentId);
  return !parent || visible(parent) && !belongsTo(locked, parent);
};
let renderScaleSnapshot = null,viewportPixelWidth = 0;
// ResizeObserver and pointer coordinate reads keep this in sync. Reading
// clientWidth after each inspector/status write forced a layout of the entire
// SVG scene even when the viewport had not changed size.
const scale = () => renderScaleSnapshot ?? (viewportPixelWidth ||= map.clientWidth) / view.w;
function syncLabelPreview(name) {
  if (!labelEditor) return;
  const feature = featureById(labelEditor.id),
    point = feature && project.nodes[feature.nodes[0]],
    frame = document.querySelector(`[data-label-selection="${CSS.escape(labelEditor.id)}"]`);
  if (!point) return;
  const layout = styleLayoutScale(project, scale(), zoomLevels.layoutScale, revision);
  const style = resolvedTextStyle(project, feature, osmZoom(layout));
  // A native textarea indexes the authored lines. Keep the SVG feedback on
  // those same lines while editing, including when the saved style wraps text.
  const metrics = labelMetrics({ ...feature, name }, scale(), { ...style, wrapWidthPx: 0 });
  if (frame) {
    const center = renderedLabelCenter(feature) || point;
    frame.setAttribute('x', center.x - metrics.boxWidth / 2);
    frame.setAttribute('y', center.y - metrics.boxHeight / 2);
    frame.setAttribute('width', metrics.boxWidth);
    frame.setAttribute('height', metrics.boxHeight);
  }
  const selector = `[data-label="${CSS.escape(labelEditor.id)}"]`;
  document.querySelectorAll(`text${selector}`).forEach((element) => {
    element.classList.add('map-label-editing-text');
    const textPath = element.querySelector('textPath');
    if (textPath) textPath.textContent = name;
    else {
      const spans = [...element.children];
      if (spans.length === metrics.lines.length && spans.every((span, index) => span.textContent === metrics.lines[index])) return;
      const height = metrics.lineHeightPx * (Number(element.getAttribute('font-size')) || metrics.sizePx) / metrics.sizePx;
      element.replaceChildren(...metrics.lines.map((line, index) => {
        const span = document.createElementNS(element.namespaceURI, 'tspan');
        span.setAttribute('x', element.getAttribute('x'));
        span.setAttribute('dy', index ? height : -(metrics.lines.length - 1) * height / 2);
        span.textContent = line || '\u200b';
        return span;
      }));
    }
  });
}
function positionLabelEditor() {
  const input = $('mapLabelEditor'),
    wrap = $('mapLabelEditorWrap'),
    toggle = $('mapLabelGeneratorToggle'),
    editingFeature = labelEditor && featureById(labelEditor.id),
    selectedFeature = selected.length === 1 ? featureById(selected[0]) : null,
    feature = editingFeature || (isLabelFeature(selectedFeature) ? selectedFeature : null),
    editing = !!editingFeature,
    frame = feature && document.querySelector(`[data-label-selection="${CSS.escape(feature.id)}"]`),
    rect = frame?.getBoundingClientRect(),
    viewport = rect?.width > 0 && rect.height > 0 ? $('viewport').getBoundingClientRect() : null;
  if (!viewport?.width || !viewport.height) {
    wrap.hidden = true;
    input.hidden = true;
    toggle.hidden = true;
    wrap.style.pointerEvents = 'none';
    return;
  }
  // Use the rendered selection frame as the anchor in both states. When a
  // place is selected, the sparkle stays beside its label without starting
  // text editing; while editing, it remains attached to the live text box.
  wrap.style.left = `${rect.left - viewport.left + rect.width / 2}px`;
  wrap.style.top = `${rect.top - viewport.top + rect.height / 2}px`;
  wrap.style.width = `${rect.width}px`;
  wrap.style.height = `${rect.height}px`;
  wrap.hidden = false;
  wrap.style.pointerEvents = editing ? 'auto' : 'none';
  input.hidden = !editing;
  // Administrative relation editing owns the label interaction surface.  Do
  // not expose the name generator beside it, since opening the generator would
  // steal focus from relation picking.
  const administrativeSetting = administrativeUI?.isSetting?.() === true;
  toggle.hidden = administrativeSetting;
  if (administrativeSetting) toggle.style.pointerEvents = 'none';
  else toggle.style.pointerEvents = 'auto';
  toggle.dataset.nameGeneratorTarget = editing ? 'mapLabelEditor' : 'featureName';
  if (!editing) return;
  const layout = styleLayoutScale(project, scale(), zoomLevels.layoutScale, revision);
  const metrics = labelMetrics({ ...feature, name: input.value }, scale(),
    { ...resolvedTextStyle(project, feature, osmZoom(layout)), wrapWidthPx: 0 });
  const label = renderedLabels($('scene'), feature.id).find(node => node.localName === 'text');
  const paint = label && getComputedStyle(label), matrix = label?.getScreenCTM();
  const svgScale = matrix ? Math.hypot(matrix.a, matrix.b) : 0;
  const fontSize = (paint && parseFloat(paint.fontSize) * svgScale) || metrics.sizePx;
  const lineHeight = metrics.lineHeightPx * fontSize / metrics.sizePx;
  const glyphWidth = label && svgScale
    ? Math.max(0, ...Array.from(label.querySelectorAll('tspan'), span => span.getComputedTextLength())) * svgScale
    : 0;
  input.style.fontSize = `${fontSize}px`;
  input.style.fontWeight = paint?.fontWeight || metrics.style.weight || 500;
  input.style.fontStyle = paint?.fontStyle || metrics.style.fontStyle || 'normal';
  input.style.fontFamily = paint?.fontFamily || metrics.style.fontFamily || 'Noto Sans CJK SC, Segoe UI, Microsoft YaHei, sans-serif';
  input.style.letterSpacing = paint?.letterSpacing || 'normal';
  const angle = matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : Number(metrics.style.angle) || 0;
  input.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
  input.style.lineHeight = `${lineHeight}px`;
  input.style.width = `${Math.max(rect.width, glyphWidth + 2)}px`;
  input.style.height = `${lineHeight * metrics.lines.length}px`;
}
function finishLabelEditor(cancel = false) {
  if (!labelEditor) return;
  const session = labelEditor,
    input = $('mapLabelEditor'),
    wrap = $('mapLabelEditorWrap'),
    value = input.value,
    hasText = value.trim().length > 0,
    currentName = featureById(session.id)?.name || '',
    editedInInspector = currentName !== session.original;
  labelEditor = null;
  wrap.hidden = true;
  input.hidden = true;
  $('mapLabelGeneratorToggle').hidden = true;
  document.body.removeAttribute('data-editing-label');
  document.querySelectorAll('.map-label-editing-text')
    .forEach(element => element.classList.remove('map-label-editing-text'));
  // If the map editor is ended from Enter, Escape, blur, or a tool switch,
  // close any generator still targeting its now-hidden input. The generator's
  // close callback is safe here because this session has already been cleared.
  nameGeneratorUI?.closeTarget?.('mapLabelEditor');
  const finalValue = editedInInspector ? currentName : value;
  if ((cancel && session.created) || (!cancel && !finalValue.trim())) {
    edit(() => removeFeature(project, session.id), '删除空地名', {pointOnly:true});
    selected = selected.filter((id) => id !== session.id);
    return;
  }
  if (cancel || !hasText || value === session.initialValue || editedInInspector) {
    render();
    return;
  }
  edit(() => {
    const feature = featureById(session.id);
    if (feature) feature.name = value;
  }, '编辑地名', {pointOnly:true});
}
function beginLabelEditor(feature, created = false, { deferRender = false } = {}) {
  if (!feature) return;
  if (labelEditor) finishLabelEditor();
  const input = $('mapLabelEditor');
  const wrap = $('mapLabelEditorWrap');
  input.value = feature.name || '';
  labelEditor = { id: feature.id, original: feature.name || '', initialValue: input.value, created };
  document.body.dataset.editingLabel = feature.id;
  wrap.hidden = false;
  input.hidden = false;
  $('mapLabelGeneratorToggle').hidden = false;
  // Ensure the normal SVG label exists before the first input event. An empty
  // new feature is otherwise filtered from label layout and has nothing for
  // syncLabelPreview() to update.
  if (!deferRender) {
    render();
    syncLabelPreview(input.value);
    positionLabelEditor();
  }
  queueMicrotask(() => {
    input.focus();
    input.select();
  });
}
$('mapLabelEditor').addEventListener('input', (event) => {
  syncLabelPreview(event.target.value);
  positionLabelEditor();
});
let labelInspectorPointerDown = false;
document.querySelector('.inspector').addEventListener('pointerdown', () => {
  labelInspectorPointerDown = true;
}, true);
document.addEventListener('pointerup', () => { labelInspectorPointerDown = false; }, true);
$('mapLabelEditor').addEventListener('blur', (event) => {
  if (labelInspectorPointerDown || labelEditor?.generatorUsed || nameGeneratorUI?.isOpen?.() || event.relatedTarget?.closest?.('.inspector') || event.relatedTarget?.closest?.('.map-label-editor-wrap, .name-generator-popover')) {
    if (labelEditor) labelEditor.inspectorUsed = true;
    return;
  }
  finishLabelEditor();
});
$('mapLabelGeneratorToggle').addEventListener('pointerdown', (event) => {
  event.preventDefault();
  if (labelEditor) labelEditor.generatorUsed = true;
});
$('mapLabelEditor').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    finishLabelEditor();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    const drawing = tool === 'point';
    finishLabelEditor(!drawing);
    if (drawing) setTool('select');
  }
  event.stopPropagation();
});
nameGeneratorUI = installNameGenerator({
  getProject: () => project,
  getInput: (target) => document.getElementById(target),
  onApplied: (target) => {
    if (target === 'mapLabelEditor') positionLabelEditor();
  },
  onClosed: (closedTarget) => {
    if (closedTarget === 'mapLabelEditor') {
      // The popover owns the canvas text-edit session while it is open. Every
      // close route (button, Escape, outside click, toggle, or apply) must end
      // that session so its transparent input and inspector suppression do not
      // leak into the next selection.
      finishLabelEditor();
      return;
    }
    if (labelEditor) labelEditor.generatorUsed = false;
    positionLabelEditor();
  },
});
function fit() {
  if (planetUI?.fit()) return;
  const ratio = map.clientWidth / Math.max(1, map.clientHeight);
  view.w = Math.max(project.extent.width, project.extent.height * ratio) * 1.12;
  view.h = view.w / ratio;
  view.x = (project.extent.width - view.w) / 2;
  view.y = (project.extent.height - view.h) / 2;
  zoomLevels.reset(scale());
  render();
}
let renderQueued = false;
let renderRequest = null;
let cameraFramePending = false;
let cameraPreviewFrame = null;
let cameraSceneTask = null;
let cameraZoomQueueStarted = null;
let cameraIdleTimer = null;
let paintedView = null;
let paintedLayoutScale = null;
let cameraScreenRect = null;
let cameraEpoch = 0, cameraRenderer = null, cameraRequested = null, cameraWorkerFailed = false;
const sameView = (a, b) => a && b && ['x', 'y', 'w', 'h'].every(key => a[key] === b[key]);
// A camera worker holds a second copy of the project and its spatial
// indexes. On large mobile projects, render against the existing indexes
// instead and coalesce gestures before repainting the exact scene.
let mobileMapSize;
function compactMobileScene() {
  if (!mobile || isPlanet(project)) return false;
  if (mobileMapSize?.project !== project)
    mobileMapSize = { project, dense: Object.keys(project.nodes).length >= 60000 };
  return mobileMapSize.dense || project.features.length >= 4000;
}
function clearCameraTransform() {
  if (map.style.transform) map.style.removeProperty('transform');
  $('cameraInput').setAttribute('visibility', 'hidden');
}
function placeCameraView(target) {
  map.setAttribute('viewBox', `${target.x} ${target.y} ${target.w} ${target.h}`);
  sketchUI?.schedule();
  paintedView = { ...target };
  clearCameraTransform();
}
function transformPaintedView() {
  if (!paintedView || sameView(paintedView, view)) {
    clearCameraTransform();
    return;
  }
  if (mobile || planetUI?.isEditing()) {
    // Keep the viewport fixed while the worker builds the next scene.
    // A CSS-transformed SVG can expose unpainted compositor tiles, particularly
    // when a projected reference extends far beyond the local editing window.
    placeCameraView(view);
    return;
  }
  const x = paintedView.w / view.w, y = paintedView.h / view.h, pixelScale = scale();
  const dx = (paintedView.x - view.x) * pixelScale, dy = (paintedView.y - view.y) * pixelScale;
  // The SVG overflows into the viewport's clip. Moving its composited layer
  // keeps painted overscan visible without applying a transform to every path.
  map.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${x}, ${y})`;
  const input = $('cameraInput');
  input.setAttribute('x', view.x);
  input.setAttribute('y', view.y);
  input.setAttribute('width', view.w);
  input.setAttribute('height', view.h);
  input.removeAttribute('visibility');
}
const sceneBuffer = () => isPlanet(project) ? 0 : compactMobileScene() ? 0.14 :
  osmZoom(zoomLevels.layoutScale) < 20 ? 0.35 : 0.18;
const deferCameraDetail = () => (!mobile || compactMobileScene()) && !planetUI?.isEditing();
const paintedCameraCoversView = () => sceneCoverage(retainedSceneWindow, view) >= view.w * view.h * .999999;
function editorPaintOptions() {
  const mode = railwayUI?.isActive() ? railwayUI.mode() : null;
  const railwayEditing = ['double', 'turnout', 'platform'].includes(mode);
  return {
    railwayEditing,
    railwayLockMode: railwayEditing ? mode : null,
    administrativeBoundaryNames: administrativeUI?.isSetting?.() === true,
  };
}
function sceneKeyFor(box, frame) {
  const labelDraftKey = labelEditor ? `${labelEditor.id}:${$('mapLabelEditor')?.value || ''}` : '';
  return [revision, box.x, box.y, box.w, box.h, frame.w, frame.h,
    showLabels, $('grid').checked, visibleContinuationReplacement()?.id || '', continuing?.atStart ? 1 : 0,
    labelDraftKey, editorPaintOptions().railwayLockMode, editorPaintOptions().administrativeBoundaryNames ? 1 : 0,
    drag?.moved && drag.type !== 'pan' ? drag.renderToken : 0].join(':');
}
function measureCameraStage(name, start, end = performance.now()) {
  const label = `ofmp:camera-${name}`;
  performance.measure(label, { start, end });
  performance.clearMeasures(label);
  return end - start;
}
async function publishCameraScene(job, parts, timings) {
  const { window: box, frame } = job;
  const trace = job.packet.trace && window.__ofmpCameraTrace;
  const received = trace && performance.now();
  const sample = trace && { worker: timings, workerAndTransferMs: received - job.sent };
  const visibleNow = () => {
    if (!job.valid() || !cameraFramePending || cameraSceneCurrent()) return false;
    const deferDetail = deferCameraDetail();
    const settled = deferDetail && cameraIdleTimer === null && drag?.type !== 'pan';
    // If an intermediate zoom is obsolete and the current preview still
    // covers the screen, leave it in place while the latest job catches up.
    if (deferDetail && !settled && frame.w !== view.w && paintedCameraCoversView() &&
        job.layout !== styleLayoutScale(project, scale(), zoomLevels.layoutScale, revision)) return false;
    return cameraSceneFits(box, frame, view, retainedSceneWindow, settled, sceneBuffer());
  };
  try {
    if (!visibleNow()) return;
    const publish = await prepareCameraScene($('scene'), parts, visibleNow,
      deferCameraDetail() && frame.w === paintedView?.w && frame.h === paintedView.h);
    if (sample) sample.svgPrepareMs = measureCameraStage('svg-prepare', received);
    if (!publish || !visibleNow()) return;
    const publishStart = sample && performance.now();
    publish($('sceneUnderlay'));
    paintedLayoutScale = job.layout;
    placeCameraView(frame);
    transformPaintedView();
    retainedSceneWindow = box;
    lastSceneKey = job.sceneKey;
    renderSceneGrid(job.packet.options.scale);
    if (sample) sample.svgPublishMs = measureCameraStage('svg-publish', publishStart);
    if (cameraIdleTimer === null && drag?.type !== 'pan') finishCameraPreview();
  } finally {
    if (sample) trace.samples.push(sample);
    if (cameraRequested === job) {
      cameraRequested = null;
      if (job.valid() && cameraFramePending && !cameraSceneCurrent()) requestCameraScene();
    }
  }
}
function requestCameraScene() {
  if (!cameraFramePending || isPlanet(project)) return;
  const renderScale = scale(), layout = styleLayoutScale(project, renderScale, zoomLevels.layoutScale, revision);
  const moving = cameraIdleTimer !== null || drag?.type === 'pan';
  if (deferCameraDetail() && moving && lastSceneKey &&
      !sceneNeedsRefresh(retainedSceneWindow, view, paintedLayoutScale, layout)) {
    // Keep the current SVG in place during a gesture when it already covers
    // the view at this detail level. The idle callback requests exact scale.
    return;
  }
  const frame = { ...view };
  const retained = sceneWindow(frame, retainedSceneWindow, sceneBuffer());
  const box = retained === retainedSceneWindow
    ? retained : sceneWindow(frame, cameraRequested?.window, sceneBuffer());
  const sceneKey = sceneKeyFor(box, frame);
  if (sceneKey === lastSceneKey || sceneKey === cameraRequested?.sceneKey) return;
  if (compactMobileScene() || !globalThis.Worker || cameraWorkerFailed) {
    const compact = compactMobileScene();
    if (compact && cameraRenderer) {
      cameraRenderer.close();
      cameraRenderer = cameraRequested = null;
    }
    // Keep compositing the painted scene while it covers the viewport.
    // Long pans must still repaint when they reach unpainted space.
    if (compact ? !moving || !paintedCameraCoversView() : drag?.type !== 'pan') {
      render();
      if (window.__ofmpCameraTrace) window.__ofmpCameraTrace.readyAt = performance.now();
    }
    return;
  }
  const owner = project, rev = revision, epoch = cameraEpoch;
  const sourceValid = () => owner === project && rev === revision;
  const valid = () => cameraEpoch === epoch && sourceValid();
  const draftValue = labelEditor && $('mapLabelEditor')?.value;
  const packet = {
    trace: !!window.__ofmpCameraTrace,
    viewOnly, hidden: [...hidden], excluded: [...continuationFeatureIds(project, visibleContinuationReplacement())],
    references: project.references.filter(ref => referenceVisible(project, ref)).map(ref => ref.id),
    options: {
      revision: rev, smartRevision: rev, geometryRevision, terminalRevision: terminalGeometryRevision,
      scale: renderScale, layoutScale: zoomLevels.layoutScale, viewport: box, labels: showLabels,
      partitionRoadBands: deferCameraDetail() && frame.w === paintedView?.w && frame.h === paintedView.h,
      labelDraft: labelEditor ? { id: labelEditor.id, name: draftValue?.trim() ? draftValue : '\u200b' } : null,
      ...editorPaintOptions(),
    },
  };
  cameraRequested = { frame, window: box, project: owner, revision: rev, sourceValid, valid, sceneKey, packet, layout };
  cameraWorker().request(cameraRequested);
}
function cameraWorker() {
  return cameraRenderer ||= new CameraRenderer(publishCameraScene, (error) => {
    console.warn('Camera render failed:', error.message);
    cameraRenderer = null;
    cameraRequested = null;
    cameraWorkerFailed = true;
    if (cameraFramePending && drag?.type !== 'pan') setTimeout(render, 0);
  });
}
function primeCameraSource(owner, rev) {
  const valid = () => project === owner && revision === rev;
  if (valid() && globalThis.Worker && !cameraWorkerFailed && !isPlanet(owner) && !compactMobileScene())
    cameraWorker().prime(owner, rev, valid);
}
function cameraSceneCurrent() {
  return sceneKeyFor(sceneWindow(view, retainedSceneWindow, sceneBuffer()), view) === lastSceneKey;
}
function finishCameraPreview() {
  if (!cameraFramePending || drag?.type === 'pan' || !cameraSceneCurrent()) return;
  const renderScale = scale();
  if (cameraOverlayScale !== renderScale && !deferCameraDetail()) {
    render();
    return;
  }
  placeCameraView(view);
  cameraFramePending = false;
  cameraScreenRect = null;
  if (cameraOverlayScale !== renderScale) {
    const previousScale = renderScaleSnapshot;
    cameraOverlayScale = renderScaleSnapshot = renderScale;
    try { withStyleResolutionCache(() => renderEditorOverlays(renderScale)); }
    finally { renderScaleSnapshot = previousScale; }
    updateEditorPosition();
    positionStructureLevelPrompt();
  }
  if (window.__ofmpCameraTrace) window.__ofmpCameraTrace.readyAt = performance.now();
}
let cameraOverlayScale = null;
function previewCamera() {
  sketchUI?.schedule();
  if (!cameraFramePending) cameraScreenRect = $('viewport').getBoundingClientRect();
  cameraFramePending = true;
  if (cameraIdleTimer !== null) clearTimeout(cameraIdleTimer);
  cameraIdleTimer = setTimeout(() => {
    cameraIdleTimer = null;
    if (!isPlanet(project) && rasterDetails.sources.size) renderReferenceLayer();
    finishCameraPreview();
    requestCameraScene();
  }, 110);
  if (renderRequest !== null && lastSceneKey && (!drag || drag.type === 'pan')) {
    cancelAnimationFrame(renderRequest);
    renderRequest = null;
    renderQueued = false;
  }
  if (cameraPreviewFrame !== null) return;
  cameraPreviewFrame = requestAnimationFrame(() => {
    cameraPreviewFrame = null;
    if (isPlanet(project)) {
      placeCameraView(view);
      planetUI?.refreshCamera();
      if (measurement || completedMeasurements.length) updateEditorOverlay(measurementMarkup());
      cameraFramePending = false;
      cameraScreenRect = null;
    } else {
      transformPaintedView();
      if (selected.length && !selectionTools?.isActive() && !labelEditor) {
        const selection = $('overlay').querySelector('[data-edit-selection]');
        if (selection) {
          const currentScale = scale();
          const zoom = osmZoom(styleLayoutScale(project, currentScale, zoomLevels.layoutScale, revision));
          const markup = editorSelectionMarkup(currentScale, zoom);
          if (selection.cachedMarkup !== markup) {
            selection.innerHTML = markup;
            selection.cachedMarkup = markup;
            $('overlay').cachedMarkup = null;
          }
        }
      }
      const zooming = deferCameraDetail() && retainedSceneWindow?.screenW !== view.w;
      let delay = 0;
      // Coalesce wheel bursts, with a deadline for zooming out past the
      // preview. Pans continue requesting a fresh window near the edge.
      if (zooming) {
        const now = performance.now();
        cameraZoomQueueStarted ??= now;
        delay = paintedCameraCoversView() ? 65 : Math.max(0, Math.min(65, 220 - (now - cameraZoomQueueStarted)));
      }
      if (cameraSceneTask !== null && (zooming || cameraZoomQueueStarted !== null)) {
        clearTimeout(cameraSceneTask);
        cameraSceneTask = null;
      }
      if (cameraSceneTask === null) cameraSceneTask = setTimeout(() => {
        cameraSceneTask = null;
        cameraZoomQueueStarted = null;
        if (planetUI?.isEditing()) planetUI.refreshCamera();
        requestCameraScene();
      }, delay);
    }
    updateCameraScale(scale(), zoomLevels.layoutScale);
    refreshPlatformPreview();
    positionLabelEditor();
    positionStructureLevelPrompt();
  });
}
function scheduleRender() {
  // Hover and tool overlays can ask for a frame while the pointer is still
  // moving the camera. The preview already moves those layers together.
  if (cameraFramePending && lastSceneKey && (!drag || drag.type === 'pan') && !isPlanet(project)) return;
  if (renderQueued) return;
  renderQueued = true;
  const flush = () => {
    renderRequest = null;
    renderQueued = false;
    render();
  };
  if (typeof requestAnimationFrame === 'function') renderRequest = requestAnimationFrame(flush);
  else setTimeout(flush, 16);
}
// Large saved maps can contain thousands of paths and a full SVG scene build
// costs more than one pointer interval. During a drag, retain the latest
// geometry in memory but publish a scene frame at a bounded cadence; pointerup
// still renders the final position immediately. Small projects keep the
// normal per-frame path.
function dragFrameDue() {
  if (!drag) return true;
  const complex = drag.complexScene ??= project.features.length > 500 || Object.keys(project.nodes).length > 10000;
  if (!complex) return true;
  const now = performance.now();
  // Publish geometry drags at an interactive cadence. Smart-road drags still
  // need a little more time for member reflow, but a 64/160 ms gate made the
  // pointer visibly jump and left the old casing on screen between frames.
  const interval = drag.smartSourceIds?.length ? 24 : 32;
  if (drag.nextFrameAt === undefined) {
    drag.nextFrameAt = now + interval;
    return false;
  }
  if (now < (drag.nextFrameAt || 0)) return false;
  drag.nextFrameAt = now + interval;
  return true;
}
function sameReferenceLayer(a, b) {
  return (
    a.ref.id === b.ref.id &&
    a.data === b.data &&
    a.previewData === b.previewData &&
    a.url === b.url &&
    a.ref.rasterDetail === b.ref.rasterDetail &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.rotation === b.rotation &&
    a.shearX === b.shearX &&
    a.shearY === b.shearY &&
    a.flipX === b.flipX &&
    a.flipY === b.flipY &&
    a.opacity === b.opacity &&
    a.visible === b.visible &&
    a.crop === b.crop &&
    a.projectionMesh === b.projectionMesh &&
    a.ref.clipPolygon === b.ref.clipPolygon &&
    a.ref.exportVectorMarkup === b.ref.exportVectorMarkup
  );
}
function vectorPreviewSize(ref) {
  // Do not DOM-parse a huge background SVG just to read three attributes: a
  // DOM tree for an OSM export can itself occupy hundreds of megabytes.
  const markup = ref.svgMarkup;
  if (!markup) return null;
  try {
    const root = markup.match(/<svg\b[^>]*>/i)?.[0] || '';
    const attribute = (name) => root.match(new RegExp(`\\b${name}\\s*=\\s*[\"']([^\"']+)[\"']`, 'i'))?.[1] || '';
    const number = (value) => Number.parseFloat(value);
    const viewBox = attribute('viewBox')
      .trim()
      .split(/[\s,]+/)
      .map(number);
    const logicalWidth = viewBox.length === 4 && viewBox[2] > 0 ? viewBox[2] : number(attribute('width'));
    const logicalHeight = viewBox.length === 4 && viewBox[3] > 0 ? viewBox[3] : number(attribute('height'));
    const width = number(attribute('width')) || logicalWidth;
    const height = number(attribute('height')) || (width * logicalHeight) / Math.max(1, logicalWidth);
    return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}
function isLargeVectorReference(ref) {
  return (
    (ref?.kind === 'vector' || ref?.svgMarkup) &&
    typeof ref?.data === 'string' &&
    ref.data.startsWith('data:image/svg+xml') &&
    (ref.svgMarkup?.length || ref.data.length) >= 400000
  );
}
function queueVectorReferencePreview(ref) {
  if (!isLargeVectorReference(ref) || assetURLs.hasRuntimePreview(ref) ||
      vectorPreviewFailures.get(ref.id) === ref.data) return null;
  const source = ref.data;
  const running = vectorPreviewJobs.get(ref.id);
  if (running?.source === source) return running.promise;
  const size = vectorPreviewSize(ref);
  if (!size) return null;
  // Decoding several vectors at once multiplies both source bytes and native
  // image allocations. A short queue caps opening peak memory at one decode.
  const promise = (vectorPreviewTail = vectorPreviewTail
    .catch(() => {})
    .then(async () => {
      try {
        // Two native-resolution pixels per source unit remains crisp at ordinary
        // editing zoom while replacing a much larger retained SVG scene.
        const blob = await rasterPreviewBlob(source, size, {
          force: true,
          scale: 2,
          maxDimension: 2048,
          maxPixels: 4e6,
        });
        if (blob && project.references.includes(ref) && ref.data === source) {
          assetURLs.setRuntimePreview(ref, blob);
          renderedReferences = null;
          lastSceneKey = '';
          scheduleRender();
        }
      } catch (error) {
        // A preview is an editor-only optimisation.  Keep the original vector
        // visible when a malformed SVG cannot be rasterised.
        console.warn('无法生成 SVG 编辑预览', error);
        vectorPreviewFailures.set(ref.id, source);
        renderedReferences = null;
        lastSceneKey = '';
        scheduleRender();
      } finally {
        const job = vectorPreviewJobs.get(ref.id);
        if (job?.source === source) vectorPreviewJobs.delete(ref.id);
      }
    }));
  vectorPreviewJobs.set(ref.id, { source, promise });
  return promise;
}
async function primeVectorReferencePreviews(p) {
  for (const ref of p.references) queueVectorReferencePreview(ref);
}
const rasterDetails = new RasterDetailCache(() => requestAnimationFrame(renderReferenceLayer));
function planarRasterDetail(ref, sources) {
  if (ref.projectionMesh || !ref.previewData && !ref.rasterSource) return null;
  const source = rasterDetails.source(ref);
  if (!source) return null;
  sources.add(source.key);
  if (cameraFramePending && cameraIdleTimer !== null)
    return renderedReferences?.find(entry => entry.ref.id === ref.id && entry.data === ref.data)?.ref.rasterDetail || null;
  const crop = ref.crop || { x: 0, y: 0, w: 1, h: 1 };
  const bounds = rasterUVBounds([
    { x: view.x, y: view.y }, { x: view.x + view.w, y: view.y },
    { x: view.x, y: view.y + view.h }, { x: view.x + view.w, y: view.y + view.h },
  ].map(point => {
    const local = referenceLocal(ref, point);
    return { x: crop.x + (local.x / ref.width + 0.5) * crop.w, y: crop.y + (local.y / ref.height + 0.5) * crop.h };
  }));
  const pixelScale = scale() * Math.min(devicePixelRatio || 1, 2);
  return rasterDetails.request(ref.id, source, bounds,
    view.w * pixelScale, view.h * pixelScale);
}
function renderReferenceLayer() {
  // Recreating an SVG <image> makes Chromium parse its source anew. Imported
  // OSM/Carto SVGs have tens of thousands of path nodes, and rebuilding that
  // image after every road edit retained large native image allocations. Keep
  // the background reference in its own persistent group; road rendering can
  // now replace #scene without touching a reference whose data is unchanged.
  // Planet rendering owns its reference/background markup because the
  // projection mask is derived with the rest of the scene. Keeping a second
  // persistent copy here would duplicate the same large SVG image.
  if (isPlanet(project)) {
    rasterDetails.clear();
    $('referenceScene').replaceChildren();
    $('mapBackground').replaceChildren();
    $('mapBackground').paintMarkup = '';
    renderedReferences = null;
    return;
  }
  const svgSourceChanged = consumeSVGSourceChange(project);
  if (refreshedReferenceProject !== project || svgSourceChanged) {
    const owner=project;
    refreshSVGReferences(project, visible,(reference,data)=>planetUI.materializeLocalSVG(reference,data).then(result=>{
      if(project===owner){renderedReferences=null;lastSceneKey='';scheduleRender()}
      return result;
    }));
    refreshedReferenceProject = project;
  }
  assetURLs.sync(project.references);
  const sources = new Set();
  const next = project.references
    .filter((ref) => {
      if (!referenceVisible(project, ref)) return false;
      // Keep the original vector visible while its optional raster preview is
      // being generated.  The previous filter removed large SVG references
      // until the asynchronous preview completed; when rasterisation failed
      // or was delayed this made all SVG paths disappear even though their
      // imported source features and reference data were valid.  Once a
      // preview exists, referenceURL() below selects it and the original
      // vector is no longer retained by the DOM/native image.
      return true;
    })
    .map((ref) => ({
      ref: { ...ref, opacity: referenceOpacity(project, ref), rasterDetail: planarRasterDetail(ref, sources) },
      data: ref.data,
      previewData: ref.previewData,
      url: assetURLs.referenceURL(ref),
      x: ref.x,
      y: ref.y,
      width: ref.width,
      height: ref.height,
      rotation: ref.rotation,
      shearX: ref.shearX,
      shearY: ref.shearY,
      flipX: ref.flipX,
      flipY: ref.flipY,
      opacity: referenceOpacity(project, ref),
      visible: referenceVisible(project, ref),
      crop: ref.crop,
      projectionMesh: ref.projectionMesh,
    }));
  rasterDetails.retain(sources);
  const unchanged =
    renderedReferences !== null &&
    next.length === renderedReferences.length &&
    next.every((entry, index) => sameReferenceLayer(entry, renderedReferences[index]));
  if (!unchanged) {
    const scene = $('referenceScene');
    const children = scene.children;
    // A position change should keep the already decoded image on screen.
    const retained = children.length === next.length && renderedReferences?.length === next.length &&
      next.every(({ ref, url }, index) =>
        sameReferenceLayer(next[index], renderedReferences[index]) ||
        updateReferenceImage(children[index], ref, url));
    if (!retained) {
      scene.innerHTML = next.map(({ ref, url }) => referenceMarkup(ref, url)).join('');
    }
    renderedReferences = next;
  }
  for (const ref of project.references) queueVectorReferencePreview(ref);
  // The ordinary map background used to be emitted immediately before every
  // reference image inside #scene. Keep that order while allowing #scene to
  // be replaced independently. Planet backgrounds retain the existing path,
  // because their ocean mask depends on the current derived land geometry.
  paintMapExtent();
}
function paintMapExtent() {
  const background = $('mapBackground');
  const markup = `<path d="M0 0H${project.extent.width}V${project.extent.height}H0Z" fill="${esc(canvasColor(project))}"/>`;
  if (background.paintMarkup !== markup) {
    background.innerHTML = markup;
    background.paintMarkup = markup;
  }
}
function paintRasterReferenceDrag() {
  renderReferenceLayer();
  const overlay = $('overlay');
  const frame = overlay.querySelector('[data-reference-selection]');
  const markup = referenceOverlay(project, referenceSelection, scale());
  if (frame) frame.outerHTML = markup;
  else if (markup) overlay.insertAdjacentHTML('afterbegin', markup);
}
function previewRasterReferenceDrag(gesture) {
  if (gesture.referenceFramePending) return;
  gesture.referenceFramePending = true;
  requestAnimationFrame(() => {
    gesture.referenceFramePending = false;
    if (drag !== gesture || isPlanet(project)) return;
    paintRasterReferenceDrag();
  });
}
let fastDragHiddenNodes = [];
let fastDragMaskPatches = [];
let fastDragOverlayActive = false;
let bulkDragOutline = null;
function drawBulkDragOutline(gesture) {
  if (!gesture.outlineOrigin) {
    const outline = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const path = [];
    const pointRadius = 3 / scale();
    for (const feature of gesture.work.objects) {
      for (const ring of rings(feature)) {
        for (const [index, id] of ring.entries()) {
          const { x, y } = project.nodes[id];
          path.push(`${index ? 'L' : 'M'}${x} ${y}`);
          if (feature.geometry === 'point') path.push(`m${-pointRadius} 0h${pointRadius * 2}m${-pointRadius} ${-pointRadius}v${pointRadius * 2}`);
        }
        if (feature.geometry === 'polygon' && !feature.openPath) path.push('Z');
      }
    }
    outline.setAttribute('d', path.join(''));
    outline.setAttribute('fill', 'none');
    outline.setAttribute('stroke', '#30b57f');
    outline.setAttribute('stroke-width', '1.5');
    outline.setAttribute('vector-effect', 'non-scaling-stroke');
    outline.setAttribute('pointer-events', 'none');
    $('overlay').after(outline);
    $('overlay').setAttribute('visibility', 'hidden');
    bulkDragOutline = outline;
    gesture.outlineOrigin = gesture.last;
  }
  const { x, y } = gesture.outlineOrigin;
  bulkDragOutline.setAttribute('transform', `translate(${gesture.last.x - x} ${gesture.last.y - y})`);
}

function clearFastDragOverlay() {
  if (!fastDragOverlayActive) return;
  const scene = $('scene');
  scene.querySelectorAll('[data-fast-drag-overlay]').forEach(node => node.remove());
  for (const node of fastDragHiddenNodes) {
    node.removeAttribute('data-fast-drag-hidden');
    node.removeAttribute('visibility');
  }
  for (const [original, replacement] of fastDragMaskPatches)
    if (replacement.isConnected) replacement.replaceWith(original);
  fastDragHiddenNodes = [];
  fastDragMaskPatches = [];
  fastDragOverlayActive = false;
}
function renderFastDragOverlay(gesture = drag) {
  const drag = gesture;
  // A viewport pan is a normal scene gesture. Never replace its scene with
  // the geometry-only overlay, even if stale gesture state happens to carry
  // an id list from the previous interaction.
  if (window.__ofmpPerformanceLegacySourceRevision || !drag || drag.type === 'pan' ||
      !['node', 'objects'].includes(drag.type)) return false;
  if ($('sceneUnderlay').hasChildNodes() || $('scene').querySelector('[data-top-paint]')) return false;
  const ids = new Set(drag.type === 'objects'
    ? drag.ids || []
    : drag.ids?.length > 1 ? selected : [drag.featureId]);
  // Shared nodes and smart members are part of the same changed geometry.
  // Derive just these families, retaining local member edits and source ids.
  for (const id of drag.smartSourceIds || []) ids.add(id);
  for (const id of drag.smartRoadChanges || []) ids.add(id);
  const changedNodes = drag.type === 'node' ? [...(drag.ids || []), drag.id] : [];
  for (const id of changedNodes)
    for (const owner of tileCache.sourceNodeOwners?.get(id) || []) ids.add(owner);
  const queue = [...ids];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    for (const related of [tileCache.sourceParentOf?.get(id), ...(tileCache.sourceChildrenOf?.get(id) || [])]) {
      if (!related || ids.has(related)) continue;
      ids.add(related);
      queue.push(related);
    }
  }
  let features = [...ids].map(featureById).filter(Boolean);
  const platformDependencies = project.features.filter(f=>f.extensions?.railwayPlatform &&
    !f.extensions.platformLocked && platformUsesTrack(project, f, ids));
  if (platformDependencies.length) features = [...new Set([...features,...platformDependencies])];
  const waterDependencies=waterDragDependencies(project,features);
  let clippingLands = [];
  if(waterDependencies.length){
    if(project.extensions?.planet?.oceanWorld)return false;
    if (features.some(isLandSurface)) {
      features = [...new Set([...features, ...waterDependencies])];
    } else {
      // Moving a positive water area cannot change other water areas.
      // Land only participates in clipping the changed fill.
      clippingLands = waterDependencies.filter(feature => isLandSurface(feature) && !ids.has(feature.id));
    }
  }
  if (!features.length) return false;
  const dragZoom = osmZoom(scale()), paintOptions = editorPaintOptions();
  if (features.some(feature => feature.geometry !== 'point' &&
    ['bottom', 'above-images', 'below-icons', 'top'].includes(paintClass(feature, project, dragZoom, paintOptions)))) return false;
  const scene = $('scene');
  const changing=new Set(features.map(f=>f.id));
  if([...scene.querySelectorAll('[data-outline-source]')].some(el=>changing.has(el.getAttribute('data-outline-source'))))return false;
  const renderScale = scale(), layoutZoom = osmZoom(zoomLevels.layoutScale);
  const painted = feature => visible(feature) && geometryVisibleAtZoom(project, feature, layoutZoom);
  const outline = feature => outlinePaint(project, feature, renderScale,
    feature.geometry === 'line' ? lineWidth(project, feature, renderScale) : null, paintOptions);
  for (const feature of features) {
    if (!painted(feature)) continue;
    const paint = outline(feature);
    // Only a painted area edge and a painted road band can share an outline.
    // Large water polygons without a border must not query all their neighbors.
    if (!paint) continue;
    const otherGeometry = paint.kind === 'area' ? 'line' : 'polygon';
    const padding = (paint.inner / 2 + 5) / renderScale;
    const bounds = tileCache.sourceBounds(project, feature);
    if (!bounds) continue;
    const box = { x: bounds.x - padding, y: bounds.y - padding, x2: bounds.x2 + padding, y2: bounds.y2 + padding };
    if (tileCache.sourceCandidates(box).some(other => other.geometry === otherGeometry &&
      painted(other) && compatibleOutlines(paint, outline(other)))) return false;
  }
  const groundMask=scene.querySelector('#ground-casing-fusion');
  let nextMaskPaths=[];
  clearFastDragOverlay();
  const sourceIds = new Set(features.flatMap((feature) => [feature.id, ...(feature.extensions?.smartPart ? [feature.extensions.smartPart.parent] : [])]));
  if (!drag.fastDragNodes) {
    const nodes = [];
    scene.querySelectorAll(dragPaintSelector).forEach((node) => {
      if (dragPaintOwners(node).some(id => sourceIds.has(id))) nodes.push(node);
    });
    drag.fastDragNodes = nodes;
  }
  const mini = { ...project, features: [...features, ...clippingLands], references: [], extensions: { ...project.extensions, lineOverlaps: [] } };
  const markup = drawing(mini, {
    ...paintOptions,
    scale: renderScale, layoutScale: zoomLevels.layoutScale, cache: null, visible,
    labels: showLabels, arrows: false,
    labelVisible: () => true,
    fastDrag: true, references: false, background: false, viewport: null,
    waterClipOnly: clippingLands.length ? new Set(clippingLands.map(feature => feature.id)) : null,
    onGroundCasingPaths:groundMask?paths=>{nextMaskPaths=paths;}:null,
  });
  const maskPatches=[];
  if(groundMask&&nextMaskPaths.length){
    const fragment=document.createElementNS('http://www.w3.org/2000/svg','svg');fragment.innerHTML=nextMaskPaths.join('');
    const originals=new Map([...groundMask.querySelectorAll('[data-ground-mask]')].map(n=>[n.getAttribute('data-ground-mask'),n]));
    for(const path of fragment.children){
      const anchor=originals.get(path.getAttribute('data-ground-mask'));if(!anchor)return false;
      maskPatches.push([anchor,path]);
    }
  }
  if (!patchDragScene(scene, drag.fastDragNodes, markup)) return false;
  for(const [anchor,path]of maskPatches)anchor.replaceWith(path);
  fastDragMaskPatches = maskPatches;
  fastDragOverlayActive = true;
  for (const node of drag.fastDragNodes) {
    node.setAttribute('data-fast-drag-hidden', 'true');
    node.setAttribute('visibility', 'hidden');
    fastDragHiddenNodes.push(node);
  }
  return true;
}
function render() {
  if (bulkDragOutline) {
    if (drag?.outlineOrigin) return;
    bulkDragOutline.remove();
    bulkDragOutline = null;
    $('overlay').removeAttribute('visibility');
  }
  const engineeringLayerChanged = engineeringUI?.onLayerChange(active, false);
  if (renderRequest !== null) {
    cancelAnimationFrame(renderRequest);
    renderRequest = null;
    renderQueued = false;
  }
  if (cameraPreviewFrame !== null) cancelAnimationFrame(cameraPreviewFrame);
  cameraPreviewFrame = null;
  if (cameraSceneTask !== null) clearTimeout(cameraSceneTask);
  if (cameraIdleTimer !== null) clearTimeout(cameraIdleTimer);
  cameraSceneTask = cameraIdleTimer = null;
  cameraZoomQueueStarted = null;
  cameraEpoch++;
  if (cameraRenderer?.source && cameraRenderer.source.project !== project) {
    cameraRenderer.close();
    cameraRenderer = null;
  }
  cameraRequested = null;
  cameraFramePending = false;
  cameraScreenRect = null;
  clearCameraTransform();
  const previousScale = renderScaleSnapshot;
  renderScaleSnapshot ??= scale();
  cameraOverlayScale = renderScaleSnapshot;
  try { withStyleResolutionCache(renderFrame); } finally { renderScaleSnapshot = previousScale; }
  if (engineeringLayerChanged) panels();
}
function updateEditorOverlay(markup) {
  const overlay = $('overlay');
  if (overlay.cachedMarkup === markup) return;
  overlay.innerHTML = markup;
  overlay.cachedMarkup = markup;
}
function editorSelectionMarkup(renderScale, zoom) {
  const features = selectedFeatures().filter(f => visible(f) &&
    !(railwayUI?.isActive() && railwayUI.mode() === 'platform' && f.extensions?.railwayPlatform));
  // Multipolygon members are open chains that share nodes. Highlighting each
  // chain separately leaves a notch and a dash-phase gap at every joint, so a
  // complete ring looked broken. Stitch selected members before outlining.
  const memberWays = features.filter(f => f.category === 'relation_part' && !f.extensions?.svgSource);
  return features.filter(f => !memberWays.includes(f)).map(f =>
    f.extensions?.svgSource ? sourceSelectionMarkup(project, f, renderScale) :
      selectionMarkup(project, labelEditor?.id === f.id ? { ...f, name: $('mapLabelEditor').value } : f,
        nodeSet, renderScale, view, zoom, isLabelFeature(f) ? renderedLabelCenter(f) : null)).join('') +
    (memberWays.length ? memberWaySelectionMarkup(project, memberWays, nodeSet, renderScale, view) : '');
}

function administrativeSelectionMarkup(ctx) {
  const boundaryIds = new Set(), placeMembers = new Map();
  const selectedIds = new Set(ctx.selectedFeatures.map((feature) => feature.id));
  const byId = new Map((project.features || []).map((feature) => [feature.id, feature]));
  for (const feature of ctx.selectedFeatures) {
    if (!isAdministrativePlace(feature, project)) continue;
    for (const id of administrativeBoundaryIdsForPlace(project, feature.id)) boundaryIds.add(id);
  }
  for (const id of ctx.selectedRelations) {
    const relation = (project.relations || []).find((item) => item.id === id);
    if (!isAdministrativeRelation(relation)) continue;
    for (const member of administrativePlaceMembers(project, relation))
      if (!member.feature || !selectedIds.has(member.feature.id)) placeMembers.set(member.nodeId, member);
    for (const boundaryId of administrativeBoundaryIds(relation)) boundaryIds.add(boundaryId);
  }
  const scale = ctx.renderScale;
  let markup = '';
  for (const id of boundaryIds) {
    if (selectedIds.has(id)) continue;
    const feature = byId.get(id);
    const points = (feature?.nodes || []).map((nodeId) => project.nodes[nodeId]).filter(Boolean);
    if (points.length < 2) continue;
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ') +
      (feature.geometry === 'polygon' ? 'Z' : '');
    markup += `<path d="${path}" fill="none" stroke="#8a5a8f" stroke-opacity=".22" stroke-width="${10 / scale}" stroke-linejoin="round" stroke-linecap="round"/>`;
    markup += `<path d="${path}" fill="none" stroke="#8a5a8f" stroke-width="${3 / scale}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  for (const { nodeId, feature: place } of placeMembers.values()) {
    const node = project.nodes[nodeId];
    if (!node) continue;
    if (isLabelFeature(place)) {
      const center = renderedLabelCenter(place) || node;
      const { boxWidth, boxHeight } = labelMetrics(place, scale, resolvedTextStyle(project, place, ctx.labelSelectionZoom));
      markup += `<rect data-administrative-place-node="${esc(nodeId)}" x="${center.x - boxWidth / 2 - 4 / scale}" y="${center.y - boxHeight / 2 - 4 / scale}" width="${boxWidth + 8 / scale}" height="${boxHeight + 8 / scale}" rx="${4 / scale}" fill="#8a5a8f" fill-opacity=".12" stroke="#8a5a8f" stroke-width="${2 / scale}"/>`;
    } else {
      markup += `<circle data-administrative-place-node="${esc(nodeId)}" cx="${node.x}" cy="${node.y}" r="${12 / scale}" fill="none" stroke="#8a5a8f" stroke-width="${2.5 / scale}"/>`;
    }
  }
  return markup ? `<g data-selection-highlight="administrative" pointer-events="none">${markup}</g>` : '';
}

registerSelectionHighlight({
  id: 'administrative-selection',
  order: 10,
  when: (ctx) => !ctx.adminToolActive &&
    (ctx.selectedFeatures.length > 0 || ctx.selectedRelations.length > 0),
  markup: administrativeSelectionMarkup,
});

registerSelectionHighlight({
  id: 'feature-selection',
  order: 20,
  when: (ctx) => ctx.selectedFeatures.length > 0 && !ctx.selectionToolsActive,
  markup: (ctx) => {
    const markup = editorSelectionMarkup(ctx.renderScale, ctx.labelSelectionZoom);
    return markup ? `<g data-selection-highlight="feature"><g data-edit-selection>${markup}</g></g>` : '';
  },
});

registerSelectionHighlight({
  id: 'relation-selection',
  order: 30,
  when: (ctx) => ctx.selectedRelations.length > 0,
  markup: (ctx) => {
    const selected = new Set(ctx.selectedRelations);
    const markup = (project.relations || [])
      .filter((relation) => selected.has(relation.id))
      .map((relation) => relationMarkup(project, relation, {
        scale: ctx.renderScale,
        selected: true,
        revision: contentRevision,
        zoom: osmZoom(zoomLevels.layoutScale),
      }))
      .join('');
    return markup ? `<g data-selection-highlight="relation" pointer-events="none">${markup}</g>` : '';
  },
});

function renderFrame() {
  setProjectCatalog(project);
  if(referenceSelection && !isPlanet(project) && referenceSelectionLayers!==project.extensions.layers){
    const reference=project.references.find(ref=>ref.id===referenceSelection);
    if(!reference || !referenceVisible(project,reference)) referenceSelection=null;
    referenceSelectionLayers=project.extensions.layers;
  }
  // Read the viewport before writing SVG/inspector DOM. Re-reading clientWidth
  // between those writes forced Chromium to lay out the large scene repeatedly.
  const renderScale = scale();
  // The lightweight drag scene is retained between frames, so its key must
  // advance with every pointer move. Without this token the first moved
  // stroke stayed in the DOM and appeared as a ghost outline at the old
  // position while later frames updated only the model.
  if (drag?.moved && drag.type !== 'pan') drag.renderToken = (drag.renderToken || 0) + 1;
  const affinePreview = selectionTools?.affinePreview();
  if ((!drag?.moved || drag.committing) && !affinePreview && fastDragOverlayActive) {
    // The retained paths still describe the geometry before the preview.
    // Paint the updated model when removing the temporary transform overlay.
    clearFastDragOverlay();
    lastSceneKey = '';
  }
  $('grid').checked = isPlanet(project)
    ? project.extensions.planet.graticule !== false
    : !!project.extensions.gridVisible;
  const selectionBadge = $('selectionBadge');
  if (selectedRelations.length)
    selectedRelations = selectedRelations.filter((id) =>
      (project.relations || []).some((relation) => relation.id === id));
  if (selectionBadge) selectionBadge.textContent =
    referenceSelection ? '图片'
      : selected.length && selectedRelations.length
        ? selected.length + ' 个对象 + ' + selectedRelations.length + ' 个关系'
      : selectedRelations.length
      ? selectedRelations.length + ' 个关系'
      : nodeSet.size && selected.includes(nodeOwner)
      ? nodeSet.size + ' 个节点'
      : selected.length
        ? selected.length + ' 个对象'
        : '未选择';
  if ($('snapToolbar')) $('snapToolbar').classList.toggle('active', $('snap').checked);
  document.title = displayedProjectName() + ' — OFMP 1.0';
  placeCameraView(view);
  retainedSceneWindow = sceneWindow(view, retainedSceneWindow, sceneBuffer());
  const sceneKey = sceneKeyFor(retainedSceneWindow, view);
  if (lastSceneKey !== sceneKey) {
    lastSceneKey = sceneKey;
    paintedLayoutScale = styleLayoutScale(project, renderScale, zoomLevels.layoutScale, revision);
    const sceneRenderStarted = activeDragPerf ? performance.now() : 0;
    const fastOverlay = ((drag?.moved && !drag.committing) || affinePreview) && renderFastDragOverlay(affinePreview || drag);
    if (activeDragPerf) {
      (activeDragPerf.sceneFrames ||= []).push({ type: drag?.type, moved: !!drag?.moved,
        smart: drag?.smartSourceIds?.length || 0, overlay: !!fastOverlay });
    }
    const draggedReference = drag?.type === 'reference' && drag.moved &&
      project.references.find(ref => ref.id === drag.refId);
    const rasterReferenceDrag = draggedReference &&
      (draggedReference.kind === 'image' || draggedReference.kind == null) && !draggedReference.svgMarkup;
    if (isPlanet(project)) {
      // The atlas renderer owns this view. In particular a legacy atlas can
      // still have temporary planar features until the planet controller
      // archives them below, so never build a second editor scene from them.
      renderReferenceLayer();
      const underlay = $('sceneUnderlay');
      underlay.replaceChildren();
      underlay.paintMarkup = '';
      underlay.dataset.hasPaint = 'false';
      updateRetainedScene($('scene'), { geometry: '', decorations: '' });
    } else if (rasterReferenceDrag) {
      // Moving a raster reference changes its own placement, not map geometry.
      // Keep the existing vector scene visible while updating the image layer.
      renderReferenceLayer();
    } else if (fastOverlay) {
      // The unchanged scene remains in the DOM; only the moved feature is
      // painted into a lightweight overlay. This avoids rebuilding labels,
      // arrows and every neighbouring path for a snap-free single-node drag.
    } else {
      if (affinePreview) affinePreview.fastDragNodes = null;
      clearFastDragOverlay();
    renderReferenceLayer();
    const hiddenContinuation = continuationFeatureIds(project, visibleContinuationReplacement());
    const sceneVisible = (feature) => {
      // Runtime smart-road carriageways receive transient `runtime:…` ids,
      // while the continuation set is built from persisted source/member ids.
      // Hide by the persisted parent as well, otherwise the old generated
      // scene remains underneath the exact continuation preview.
      const parent = feature.extensions?.smartPart?.parent;
      return !hiddenContinuation.has(feature.id) && !hiddenContinuation.has(parent) && visible(feature);
    };
    // Keep an empty newly placed label in the normal SVG render while it is
    // being edited. The transient zero-width glyph gives the existing label
    // and selection frame a target; the HTML input only supplies the caret.
    const draftValue = labelEditor && $('mapLabelEditor')?.value;
    drawing(project, {
      ...editorPaintOptions(),
      geometryRevision,
      terminalRevision:terminalGeometryRevision,
      appendingPoints: appendPointOnNextRender,
      returnMarkup: false,
      // Limit the SVG's decimal coordinate strings to subpixel precision.
      // This is paint-only, so edits, snapping and exports use model values.
      pathPrecision: compactMobileScene() ? 10 ** Math.ceil(Math.log10(renderScale * 1024)) : 0,
      sceneParts: parts => {
        const underlay = $('sceneUnderlay');
        const bottom = parts.bottom;
        if (underlay.dataset.hasPaint === 'true' || bottom) {
          if (underlay.paintMarkup !== bottom) updateSVGContents(underlay, bottom);
          underlay.paintMarkup = bottom;
          underlay.dataset.hasPaint = String(Boolean(bottom));
        }
        updateRetainedScene($('scene'), parts, {
          patchRoadBands: patchRoadPaintOnNextRender,
          patchDecorations: appendPointOnNextRender,
        });
        patchRoadPaintOnNextRender = false;
        appendPointOnNextRender = false;
      },
      externalBackground: true,
      labelDraft: labelEditor ? {id:labelEditor.id,name:draftValue?.trim() ? draftValue : '\u200b'} : null,
      scale: renderScale,
      layoutScale: zoomLevels.layoutScale,
      cache: tileCache,
      revision,
      smartRevision: drag && ['node', 'objects'].includes(drag.type) && !drag.smartSourceIds?.length
        ? contentRevision : revision,
      viewport: retainedSceneWindow,
      visible: sceneVisible,
      // Panning uses the ordinary renderer in full. Geometry drags may use
      // the lightweight path-only scene, but must not change pan semantics.
      ...sceneGestureOptions(drag, showLabels),
      // Reference SVGs live in #referenceScene. Recreating them as part of
      // every road repaint causes unbounded native image memory in Chromium.
      references: false,
      background: false,
      referenceURL: (data, preview) => assetURLs.get(preview || data),
    });
    if (activeDragPerf) activeDragPerf.renderMs += performance.now() - sceneRenderStarted;
    }
    if (fastOverlay && activeDragPerf) activeDragPerf.renderMs += performance.now() - sceneRenderStarted;
  }
  if (labelEditor) $('scene').dataset.editingLabel = labelEditor.id;
  else delete $('scene').dataset.editingLabel;
  renderSceneGrid(renderScale);
  renderEditorOverlays(renderScale);
  $('caption').textContent = project.name;
  if (!isPlanet(project)) updateEditorPosition();
  const scaleControl = document.querySelector('.scale');
  // A globe has no useful linear scale at the whole-world zoom. Once the
  // user zooms into the sphere, the same scale markup becomes meaningful and
  // is shown again; projected views always retain their scale bar.
  scaleControl.hidden = !settings(project).showScale || (isPlanet(project) && !!planetUI?.isGlobe?.() &&
    !(planetUI?.globeScaleVisible?.()));
  updateCameraScale(renderScale, zoomLevels.layoutScale);
  $('undo').disabled = !(engineeringUI?.canUndo() || history.length || draft.length);
  $('redo').disabled = !(engineeringUI?.canRedo() || future.length);
  if ($('finishDrawing')) $('finishDrawing').disabled = !draft.length;
  updateTouchToolbar();
  updateOperationHint();
  positionStructureLevelPrompt();
  planetUI?.refresh();
}
let renderedGrid;
function renderSceneGrid(scale) {
  const scene = $('scene');
  const extent = project.extent;
  const box = retainedSceneWindow;
  if (!$('grid').checked || usesGraticule(project)) {
    if (renderedGrid?.node?.parentNode === scene) renderedGrid.node.remove();
    renderedGrid = null;
    return;
  }
  if (renderedGrid?.node?.parentNode === scene && renderedGrid.width === extent.width &&
      renderedGrid.height === extent.height && renderedGrid.box === box && renderedGrid.scale === scale) return;
  if (renderedGrid?.node?.parentNode === scene) renderedGrid.node.remove();
  scene.insertAdjacentHTML('beforeend', gridMarkup(extent, box, scale));
  renderedGrid = { node: scene.lastElementChild?.hasAttribute('data-grid') ? scene.lastElementChild : null,
    width: extent.width, height: extent.height, box, scale };
}
function updateEditorPosition() {
  const point = cursorWorld || { x: view.x + view.w / 2, y: view.y + view.h / 2 };
  $('position').textContent = planetUI?.cursorLabel?.(point) ||
    `X ${Math.round(point.x)} m · Y ${Math.round(point.y)} m · Z ${osmZoom(zoomLevels.layoutScale).toFixed(1)}`;
}
function renderEditorOverlays(renderScale) {
  const lines = [isPlanet(project) ? '' :
    selectionTools?.isActive() ? selectionTools.overlay() : referenceOverlay(project, referenceSelection, renderScale)];
  if (mobile && tool === 'continue-pick') {
    for (const { point } of mobileContinuationEndpoints())
      lines.push(`<circle data-mobile-endpoint cx="${point.x}" cy="${point.y}" r="${7 / renderScale}"
        fill="#ddf5e6" stroke="#208653" stroke-width="${2 / renderScale}" pointer-events="none"/>`);
  }
  if (selectedSpan && !selected.includes(selectedSpan.featureId)) selectedSpan = null;
  if (selectedSpan) {
    const f = featureById(selectedSpan.featureId),
      span = f?.spans?.find((s) => s.id === selectedSpan.spanId);
    if (span) {
      const a = f.nodes.indexOf(span.from),
        b = f.nodes.indexOf(span.to);
      lines.push(
        '<polyline data-selected-span="' +
          span.id +
          '" points="' +
          f.nodes
            .slice(Math.min(a, b), Math.max(a, b) + 1)
            .map((id) => project.nodes[id].x + ',' + project.nodes[id].y)
            .join(' ') +
          '" fill="none" stroke="#2fc17a" stroke-width="' +
          (lineWidth(project, f, renderScale) + 6 / renderScale) +
          '" opacity=".5"/>',
      );
    }
  }
  // Relation faces and assembly axes are cartographic overlays: they must stay
  // above the ordinary geometry but below selection highlights and node
  // handles. Pushing them after the selection pass covered half of the
  // selection stroke and node dots with the face fill.
  if (!isPlanet(project) || planetUI?.isEditing?.())
    lines.push(relationLayerMarkup(project, {
      scale: renderScale,
      selectedIds: [],
      skipIds: selectedRelations,
      revision: contentRevision,
      zoom: osmZoom(zoomLevels.layoutScale),
    }));
  lines.push(assemblyLayerMarkup(project, {
    scale: renderScale,
    selectedIds: selected,
    zoom: zoomLevels.layoutScale,
  }));
  const labelSelectionZoom=osmZoom(styleLayoutScale(project,renderScale,zoomLevels.layoutScale,revision));
  const highlightFeatures=selectedFeatures();
  if (highlightFeatures.length || selectedRelations.length)
    lines.push(selectionHighlightMarkup({
      project,
      selectedFeatures: highlightFeatures,
      selectedRelations: [...selectedRelations],
      selectionToolsActive: !!selectionTools?.isActive(),
      adminToolActive: tool === 'administrative',
      renderScale,
      labelSelectionZoom,
    }));
  const lockMode = railwayUI?.isActive() && railwayUI.mode();
  if (lockMode === 'platform') {
    for (const f of selectedFeatures()) {
      if (!visible(f) || !isRail(f.category) || f.geometry !== 'line') continue;
      const points = f.nodes.map((id) => project.nodes[id]).filter(Boolean).map((p) => `${p.x},${p.y}`).join(' ');
      lines.push(`<polyline data-selected-railway-lock="${esc(f.id)}" points="${points}" fill="none" stroke="${f.extensions?.platformLocked ? '#d45757' : '#269b70'}" stroke-width="2.5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
    }
  }
  if (!mobile && hoverEndpoint && project.nodes[hoverEndpoint.nodeId] && settings(project).showContinueDrawingHint) {
    const q = project.nodes[hoverEndpoint.nodeId],
      r = 10 / renderScale;
    lines.push(
      `<g data-hover-endpoint="true" pointer-events="none"><defs><radialGradient id="endpoint-glow"><stop offset="0" stop-color="#21ba68" stop-opacity=".65"/><stop offset="1" stop-color="#21ba68" stop-opacity="0"/></radialGradient></defs><circle cx="${q.x}" cy="${q.y}" r="${r * 2}" fill="url(#endpoint-glow)"/><circle cx="${q.x}" cy="${q.y}" r="${r * 0.35}" fill="#31b96b"/><text x="${q.x + 18 / renderScale}" y="${q.y - 15 / renderScale}" font-size="${13 / renderScale}" fill="#111" stroke="white" stroke-width="${3 / renderScale}" paint-order="stroke">${esc(t(`继续绘制(${shortcutLabel(settings(project).shortcuts.continue)})`))}</text></g>`,
    );
  }
  const administrativePlace=selected.length===1 && featureById(selected[0]);
  if(!mobile && isAdministrativePlace(administrativePlace,project) && tool==='select' && editable(administrativePlace) && settings(project).showAdministrativeDrawingHint) {
    const q=project.nodes[administrativePlace.nodes[0]],textStyle=resolvedTextStyle(project,administrativePlace),
      metrics=labelMetrics(administrativePlace,renderScale,textStyle);
    lines.push(`<text data-admin-draw-prompt="${administrativePlace.id}" x="${q.x+metrics.width/2+8/renderScale}" y="${q.y-15/renderScale}" font-size="${13/renderScale}" fill="#111" stroke="white" stroke-width="${3/renderScale}" paint-order="stroke" pointer-events="none">${esc(t(`绘制行政区划(${shortcutLabel(settings(project).shortcuts.draw)})`))}</text>`);
  }
  if (geometryPreview)
    for (const item of geometryPreview)
      lines.push(geometryPreviewMarkup([item.rings || item], renderScale, item.closed !== false));
  if (orthogonalDirectionPicking && orthogonalGuide) {
    lines.push(
      `<line data-orthogonal-guide="true" x1="${orthogonalGuide.a.x}" y1="${orthogonalGuide.a.y}" x2="${orthogonalGuide.b.x}" y2="${orthogonalGuide.b.y}" stroke="#21ba68" stroke-width="${4 / renderScale}" opacity=".9" pointer-events="none"/>`,
    );
  }
  if (mobile && !draft.length && hover && ['line', 'polygon', 'point', 'continue-pick'].includes(tool)) {
    const first = endpointAt(cursorWorld) || { point: hover };
    lines.push('<circle pointer-events="none" cx="' + first.point.x + '" cy="' + first.point.y +
      '" r="' + 5 / renderScale + '" fill="#c4f0da" stroke="#269b70" stroke-width="' + 2 / renderScale + '"/>');
  }
  if (mobile && tool === 'point' && (hover || draft[0])) {
    const point = hover || draft[0];
    lines.push(`<circle data-touch-point-preview cx="${point.x}" cy="${point.y}" r="${5 / renderScale}" fill="#cdf4df" stroke="#359575" stroke-width="${2 / renderScale}" pointer-events="none"/>`);
  }
  if (draft.length) {
    // Resolve the live endpoint through the same snap pipeline as finish().
    // Otherwise the preview follows the raw cursor while the committed road
    // follows the snapped node/edge, producing different smart-road nodes,
    // arrows and labels at the moment of commit.
    let previewHover = orthogonalDirectionPicking ? null : mobile ? hover : hover && (draftSnap(hover) || hover);
    if (mobile && previewHover && Math.hypot(previewHover.x - draft.at(-1).x, previewHover.y - draft.at(-1).y) < 2 / renderScale)
      previewHover = null;
    const pts = [...draft, ...(previewHover ? [previewHover] : [])];
    if ((tool === 'line' || tool === 'polygon')&&!fillUI?.isDrawing())
      lines.push(roadDrawingPreview(project, active, pts, continuing, renderScale, revision, zoomLevels.layoutScale, mobile));
    if (tool === 'polygon') {
      // Continuing a face extends its existing boundary.  Showing only the
      // newly drawn segment as a closed polyline paints a misleading wedge;
      // build the same prospective ring order that finish() will commit.
      const continued = continuing && featureById(continuing.id);
      const base = continued
        ? continued.nodes.map((id) => project.nodes[id]).filter(Boolean)
        : [];
      // The closing snap repeats the existing endpoint as a temporary
      // `draft-start` point. It is remapped away by finish(), so omit it from
      // the preview ring as well instead of painting a zero-length seam.
      const extension = pts.slice(1).filter((point) => point.kind !== 'draft-start');
      const areaPoints = continued
        ? (continuing.atStart ? [...extension.slice().reverse(), ...base] : [...base, ...extension])
        : pts;
      lines.push(
        `<polygon data-continuation-area="${continued ? 'true' : 'false'}" points="${areaPoints.map((q) => `${q.x},${q.y}`).join(' ')}" fill="#448c6020" stroke="#2e8565" stroke-width="${2 / renderScale}" stroke-dasharray="${3 / renderScale} ${3 / renderScale}"/>`,
      );
    } else {
      lines.push(
        `<polyline points="${pts.map((q) => `${q.x},${q.y}`).join(' ')}" fill="none" stroke="#2e8565" stroke-width="${2 / renderScale}" stroke-dasharray="${3 / renderScale} ${3 / renderScale}"/>`,
      );
    }
    for (const q of draft)
      lines.push(
        `<circle cx="${q.x}" cy="${q.y}" r="${1.5 / renderScale}" fill="white" stroke="#2e8565" stroke-width="${1 / renderScale}"/>`,
      );
    if (previewHover && drag?.type !== 'freehand')
      lines.push(drawingMetricsMarkup(draft.at(-1), previewHover, renderScale));
  }
  if (drag?.type === 'freehand' && drag.moved) {
    lines.push(freehandMarkup());
  }
  if (drag?.type === 'box' && drag.moved) {
    if (drag.freeform && drag.points?.length >= 2) {
      const points = drag.points.map((q) => `${q.x},${q.y}`).join(' ');
      lines.push(`<polygon points="${points}" fill="#3c857222" stroke="#3c8572" stroke-width="${1 / renderScale}" stroke-dasharray="${3 / renderScale} ${3 / renderScale}"/>`);
    } else {
      const a = drag.start,
        b = drag.current;
      lines.push(
        `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}" fill="#3c857222" stroke="#3c8572" stroke-width="${1 / renderScale}"/>`,
      );
    }
  }
  if (map.dataset.tool !== 'engineering' && snapHit?.kind && !modifierDown(settings(project).drawSnapModifier)) {
    const indicator = snapHit.smartSnap?.point || snapHit;
    lines.push(
      '<circle class="snap-indicator" cx="' +
        indicator.x +
        '" cy="' +
        indicator.y +
        '" r="' +
        7 / renderScale +
        '" fill="none" stroke="#d88b28" stroke-width="' +
        2 / renderScale +
        '"/>',
    );
  }
  if (bridgeSelection) {
    const f = featureById(bridgeSelection.id),
      first = bridgeSelection.first;
    const end = mobile && first && cursorOnMap && cursorWorld ? nearestOnLine(f, cursorWorld) : null;
    if (end && end.d <= 20 / renderScale) {
      const [a, b] = first.index + first.t <= end.index + end.t ? [first, end] : [end, first];
      const between = f.nodes.slice(a.index + 1, b.index + 1).map(id => project.nodes[id]);
      const points = [a, ...between, b].map(p => `${p.x},${p.y}`).join(' ');
      lines.push(`<polyline data-structure-preview points="${points}" fill="none" stroke="#087455" stroke-opacity=".85" stroke-width="${5 / renderScale}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`);
      lines.push(`<circle cx="${end.x}" cy="${end.y}" r="${6 / renderScale}" fill="#e1ffef" stroke="#087455" stroke-width="${2 / renderScale}" pointer-events="none"/>`);
    }
    if (first)
      lines.push(
        '<circle cx="' +
          first.x +
          '" cy="' +
          first.y +
          '" r="' +
          8 / renderScale +
          '" fill="#e1ffef" stroke="#2fc17a" stroke-width="' +
          3 / renderScale +
          '"/>',
      );
  }
  lines.push(roadJunctionUI?.overlay() || '');
  lines.push(railwayUI?.overlay() || '');
  lines.push(circleTool?.overlay() || '');
  lines.push(smartRoadUI?.overlay() || '');
  lines.push(measurementMarkup());
  for(const f of objectSearchPreview){const ids=[f.nodes,...(f.holes||[])];const d=ids.map(r=>r.map((id,i)=>{const p=project.nodes[id];return p?`${i?'L':'M'}${p.x},${p.y}`:'';}).join(' ')+(f.geometry==='polygon'?'Z':'')).join(' ');if(f.geometry==='point'){const p=project.nodes[f.nodes[0]];if(p)lines.push(`<circle data-object-search="${esc(f.id)}" cx="${p.x}" cy="${p.y}" r="${12/renderScale}" fill="#16ad6433" stroke="#16ad64" stroke-width="${3/renderScale}" pointer-events="none"/>`);}else lines.push(`<path data-object-search="${esc(f.id)}" d="${d}" fill="${f.geometry==='polygon'?'#16ad6433':'none'}" fill-rule="evenodd" stroke="#16ad64" stroke-width="${4/renderScale}" pointer-events="none"/>`);}
  if (issueFocus && issueFocus.project === project) {
    lines.push(`<g data-map-check-marker pointer-events="none">${issueMarker(issueFocus.point, renderScale, issueFocus.severity)}</g>`);
  }
  lines.push(administrativeUI?.overlay()||'');
  lines.push(fillUI?.overlay()||'');
  if (measuringObjects) lines.push(objectMeasurementMarkup(renderScale));
  updateEditorOverlay(lines.join(''));
  refreshEngineeringOverlay();
  if (labelEditor)
    syncLabelPreview($('mapLabelEditor').value);
  positionLabelEditor();
}
function currentStructureSpan() {
  if (!selectedSpan) return null;
  const feature = featureById(selectedSpan.featureId);
  const span = feature?.spans?.find((item) => item.id === selectedSpan.spanId);
  return span && selected.includes(feature.id) ? { feature, span } : null;
}
const splitSpanSelections = new WeakMap();
const pickedSpanSelections = new WeakMap();
function inheritedSplitSpan(feature, point) {
  const id = splitSpanSelections.get(feature);
  const span = feature.spans?.find((item) => item.id === id);
  return span ? spanAt(project, { ...feature, spans: [span] }, point, Infinity) : null;
}
function structurePromptTarget() {
  const explicit = currentStructureSpan();
  if (ownsPathHeight(explicit?.feature) && explicit?.span && ['bridge', 'tunnel'].includes(explicit.span.kind) && selectedSpan?.anchor)
    return { ...explicit, anchor: selectedSpan.anchor };
  const whole = selectedFeatures().find((feature) => ownsPathHeight(feature) && ['bridge', 'tunnel'].includes(feature.structure));
  const member = selectedFeatures().find((feature) => smartMemberPart(feature) && Number.isFinite(Number(feature.level)) && Math.abs(Number(feature.level)) > 0);
  const physical = whole || member;
  if (physical?.nodes?.length > 1) {
    const points = physical.nodes.map((id) => project.nodes[id]).filter(Boolean);
    const index = Math.max(0, Math.min(points.length - 2, Math.floor((points.length - 1) / 2)));
    const a = points[index], b = points[index + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { feature: physical, span: null, anchor: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      ux: (b.x - a.x) / length, uy: (b.y - a.y) / length } };
  }
  // A path may contain bridge/tunnel intervals without the whole path being
  // elevated. The popup belongs to the explicitly selected interval, never
  // to the path merely because it owns one elsewhere.
  return null;
}
function positionStructureLevelPrompt() {
  const prompt = $('structureLevelPrompt');
  const target = structurePromptTarget();
  if (!settings(project).showStructureLevelPrompt || !target || tool !== 'select') {
    prompt.hidden = true;
    delete prompt.dataset.target;
    return;
  }
  const rect = $('viewport').getBoundingClientRect();
  const targetKey = `${project.id}:${selected.join(',')}:${target.feature.id}:${target.span?.id || ''}`;
  prompt.querySelector('output').textContent = target.span?.level ?? target.feature.level ?? 0;
  // Place once for this selection. Pointer movement, edits and map repainting
  // update its value but must not make the control follow the cursor.
  if (!prompt.hidden && prompt.dataset.target === targetKey) return;
  prompt.dataset.target = targetKey;
  const anchor = target.anchor;
  const x = (anchor.x - view.x) / view.w * rect.width;
  const y = (anchor.y - view.y) / view.h * rect.height;
  const cursor = cursorOnMap && cursorWorld ? {
    x: (cursorWorld.x - view.x) * scale(), y: (cursorWorld.y - view.y) * scale(),
  } : { x, y };
  const world = cursorOnMap && cursorWorld ? cursorWorld : anchor;
  const radius = 160 / scale();
  const box = { x: world.x - radius, y: world.y - radius, x2: world.x + radius, y2: world.y + radius };
  const nearby = tileCache.querySource(project, revision, zoomLevels.layoutScale, box, visible);
  const paths = nearby.filter((f) => f.geometry === 'line').flatMap((feature) => {
    const width = lineWidth(project, feature, scale());
    const expanded = { x: box.x - width / 2, y: box.y - width / 2,
      x2: box.x2 + width / 2, y2: box.y2 + width / 2 };
    return nodeWindow(project, feature).segments(expanded).map((segment) => ({
      points: [segment.a, segment.b].map((point) => ({
        x: (point.x - view.x) * scale(), y: (point.y - view.y) * scale(),
      })), width: width * scale(),
    }));
  });
  const best = pathPromptPosition({ cursor, normal: { x: -anchor.uy, y: anchor.ux },
    viewport: rect, paths });
  prompt.style.left = `${best.x}px`;
  prompt.style.top = `${best.y}px`;
  prompt.querySelector('output').textContent = target.span?.level ?? target.feature.level ?? 0;
  prompt.hidden = false;
}
function applyStructureLevel(value, spanOnly = false) {
  const target = structurePromptTarget();
  const level = Number(value);
  if (!target || !Number.isInteger(level) || Math.abs(level) > 20) return false;
  edit(() => {
    if (spanOnly && target.span && selectedSpan) target.span.level = level;
    else for (const feature of selectedFeatures().filter(ownsPathHeight)) {
      feature.level = level;
      for (const span of feature.spans || [])
        if (span.kind === 'bridge' || span.kind === 'tunnel') span.level = level;
      if (smartMemberPart(feature)) markDetachedPartOverride(feature, 'level');
      else syncLocalRoadParts(feature);
    }
    $('structureLevelPrompt').querySelector('output').textContent = String(level);
  }, '修改区段高度层级');
  return true;
}
function nice(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5].find((n) => n * p >= v) || 10) * p;
}
function selectedSmartPart(feature) {
  const part = smartPartSelection?.parent === feature?.id ? smartPartSelection : null;
  if (!part?.band) return null;
  const override = partOverride(feature, part) || {};
  const categoryId = override.category || part.category || feature.category;
  const widthM = Number(override.widthM ?? part.widthM ?? feature.style?.widthM ?? category(categoryId).widthM);
  return {
    source: feature,
    part,
    feature: {
      ...feature,
      category: categoryId,
      style: {
        ...feature.style,
        widthM: Number.isFinite(widthM) ? widthM : category(categoryId).widthM,
        ...(override.color !== undefined ? { color: override.color } : part.color ? { color: part.color } : {}),
      },
      structure: override.structure || part.structure || feature.structure,
      level: Number(override.level ?? part.level ?? feature.level ?? 0),
      extensions: { ...feature.extensions, smartRoad: undefined },
    },
  };
}
function androidTransformView() {
  return mobileTransform?.key === mobileSelectionKey()
    ? createAndroidTransformView(mobileTransform, () => { mobileTransform = null; panels(); })
    : undefined;
}
function mountMobileTransform(container) {
  const key = mobileSelectionKey();
  if (mobileTransform?.key !== key) mobileTransform = null;
  const view = container.querySelector(':scope > .android-transform-view');
  mobileTransformBar?.replaceChildren(...(view ? [view] : []));
  if (mobileTransformBar) mobileTransformBar.hidden = !view;
}
function referencePropertyTabs(container, reference, preferTransform = false) {
  const label = document.createElement('label');
  label.append('名称');
  const name = document.createElement('span');
  name.dataset.referenceObjectName = '';
  name.dataset.noTranslate = '';
  name.textContent = reference.name || reference.fileName || '图片';
  label.append(name);
  container.prepend(label);
  groupedPropertyTabs(container, preferTransform ? 'transform' : 'object', `reference:${reference.id}`, {
    hasSelection: true, showTransform: true, showLayer: false, force: preferTransform,
  });
}
function openMobileProperties() {
  if (!androidPropertySheet) {
    androidPropertySheet = mobileSheet('androidProperties', '对象属性');
    androidPropertySheet.dialog.addEventListener('close', () => {
      androidPropertySheet.content.replaceChildren();
      panels();
    });
  }
  androidPropertySheet.content.replaceChildren();
  mountMobileProperties($('properties'));
  androidPropertySheet.open();
}
function mountMobileProperties(container) {
  if (!androidPropertySheet) return;
  const { dialog, content } = androidPropertySheet;
  if (!dialog.open && content.childElementCount) return;
  const groups = mobilePropertyGroups(container).filter(group => group.length);
  if (!groups.length) return;
  const top = content.scrollTop;
  content.replaceChildren(...groups.map(fields => {
    const section = document.createElement('section');
    section.className = 'android-property-group';
    for (const field of fields) {
      if (field.tagName === 'LABEL') {
        const caption = [...field.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
        if (caption) {
          const label = document.createElement('span');
          label.className = 'android-property-caption';
          label.textContent = caption.textContent;
          caption.replaceWith(label);
        }
      }
      if (field.querySelector('[data-smart-road="sideLeft"]')) {
        const right = fields.find(candidate => candidate.querySelector('[data-smart-road="sideRight"]'));
        if (right) {
          const sides = document.createElement('div');
          sides.className = 'android-side-options';
          sides.append(field, right);
          section.append(sides);
          continue;
        }
      }
      if (!field.parentElement?.classList.contains('android-side-options')) section.append(field);
    }
    return section;
  }));
  content.scrollTop = top;
}
function openMobileLayerStyle(id, batch = false) {
  const buttons = document.createElement('div');
  renderDefaults({ project, active: id, edit, host: buttons,
    invalidateCache: () => tileCache.invalidate(), refresh: () => { invalidateScene(); render(); panels(); },
  });
  buttons.querySelector(batch ? '.category-style-button' : '.layer-style-button')?.click();
}
function mobileLayerAction(event) {
  if (!mobile) return false;
  const row = event.target.closest('[data-category]');
  const gear = event.target.closest('[data-layer-style],[data-category-style]');
  if (gear) {
    const id = gear.dataset.layerStyle || gear.dataset.categoryStyle;
    if (gear.dataset.categoryStyle && category(id)?.group === '水系') {
      const bounds = gear.getBoundingClientRect();
      const waters = projectCategories(project).filter(item => item.group === '水系');
      const surface = waters.find(item => item.geometry === 'polygon' && !['land', 'island'].includes(item.id));
      const channel = waters.find(item => item.geometry === 'line');
      const land = waters.find(item => item.id === 'island');
      showMenu([['水面', surface], ['水道', channel], ['陆地', land]]
        .filter(([, item]) => item)
        .map(([label, item]) => ({ label, action: () => openMobileLayerStyle(item.id, true) })), bounds.right, bounds.top);
    } else openMobileLayerStyle(id, !!gear.dataset.categoryStyle);
    return true;
  }
  if (!mobileLayerTarget || !row) return false;
  const target = row.dataset.category;
  mobileLayerTarget = false;
  sidebars.closeMobile();
  if (selected.length) edit(() => {
    selected = transferObjects(project, selectedFeatures(), target, {
      preserveAttributes: true, childrenOf: tileCache.sourceChildrenOf, lookup: featureById,
    }).map(feature => feature.id);
    markNodes(null, []);
    active = target;
  }, '更改图层');
  else chooseLayer(target);
  panels();
  return true;
}
// A selected object can belong to a smart road (materialized part) and/or one
// or more relations.  List every parent so it can be inspected by clicking it.
/**
 * Platform tracks and turnout rails point at their assembly through the
 * extension parameters, not through `smartPart`. Build one index per panel so a
 * selected member can always show its owning assembly.
 */
function assemblyMemberParentIndex() {
  const parents = new Map();
  const push = (memberId, parentId) => {
    if (!memberId || !parentId) return;
    if (!parents.has(memberId)) parents.set(memberId, new Set());
    parents.get(memberId).add(parentId);
  };
  for (const candidate of project.features) {
    const kind = nativeAssemblyKind(candidate);
    if (kind === 'platform') {
      const data = candidate.extensions?.railwayPlatform || {};
      for (const id of data.tracks || []) push(id, candidate.id);
      for (const id of data.affected || []) push(id, candidate.id);
    } else if (kind === 'turnout') {
      for (const contact of candidate.extensions?.railwayTurnout?.contacts || [])
        push(contact?.rail, candidate.id);
    }
  }
  return parents;
}

function assemblyParentsFor(feature, index) {
  const ids = new Set(smartMemberParts(feature).map((part) => part.parent).filter(Boolean));
  for (const id of index.get(feature.id) || []) ids.add(id);
  return [...ids].map(featureById).filter(Boolean);
}

function parentObjectEntries(features) {
  const relations = project.relations || [];
  const entries = [];
  const seen = new Set();
  const add = (kind, id, label, pill, color) => {
    const key = `${kind}:${id}`;
    if (!id || seen.has(key)) return;
    seen.add(key);
    entries.push({ kind, id, label, pill, color });
  };
  let index = null;
  let assemblyIndex = null;
  for (const feature of features) {
    assemblyIndex ??= assemblyMemberParentIndex();
    for (const parent of assemblyParentsFor(feature, assemblyIndex)) {
      const pill = featureKind(parent);
      add(
        'feature',
        parent.id,
        `${pill.subLabel || '装配体'} · ${parent.name || category(parent.category)?.name || '装配体'}`,
        pill.label,
        pill.color,
      );
    }
    if (relations.length) {
      const member = featureAsMember(feature);
      if (member) {
        index ??= buildRelationIndex(project);
        for (const relationId of index.relationsForMember(member.type, memberId(member))) {
          const relation = relations.find((item) => item.id === relationId);
          if (relation)
            add('relation', relation.id,
              relation.name || read(relation, freeTag('name')) || relationTypeLabel(relationTypeOf(relation)),
              relationTypeLabel(relationTypeOf(relation)), relationTypeColor(relationTypeOf(relation)));
        }
      }
    }
    // Administrative relations link a place through its own id even when the
    // stored label node was replaced or the relation only lists boundary ways.
    for (const relation of administrativeRelationsForPlace(project, feature.id)) {
      const type = relationTypeOf(relation);
      add('relation', relation.id,
        relation.name || read(relation, freeTag('name')) || relationTypeLabel(type),
        relationTypeLabel(type), relationTypeColor(type));
    }
  }
  return entries;
}
// Jumping from a parent row should land on the first inspector page rather
// than restoring the previously remembered page.
let jumpToFirstInspectorTab = false;
function takeFirstTabJump() {
  const value = jumpToFirstInspectorTab;
  jumpToFirstInspectorTab = false;
  return value;
}
function addToRelationButton(members) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '添加到关系…';
  button.onclick = () => {
    const bounds = button.getBoundingClientRect();
    const relations = (project.relations || []).filter((relation) => !isLegacyAdminRelation(relation));
    if (!relations.length)
      return showMenu(
        [{ label: '还没有关系，新建关系…', action: () => relationUI?.open() }],
        bounds.right,
        bounds.bottom,
      );
    showMenu(
      relations.map((relation) => ({
        label: relation.name || read(relation, freeTag('name')) || relationTypeLabel(relationTypeOf(relation)),
        action: () => edit(() => addMembers(project, relation.id, members), '添加关系成员'),
      })),
      bounds.right,
      bounds.bottom,
    );
  };
  return button;
}
function objectRowPill(label, color) {
  const pill = document.createElement('span');
  pill.className = 'relation-row-pill';
  pill.style.setProperty('--relation-color', color || '#6b7280');
  pill.textContent = label || '';
  return pill;
}
function appendObjectRelations(features) {
  const entries = parentObjectEntries(features);
  const members = features.map(featureAsMember).filter(Boolean);
  if (!entries.length && !members.length) return;
  const box = document.createElement('details');
  box.className = 'property-section object-parents';
  box.open = true;
  const title = document.createElement('summary');
  title.textContent = '父对象';
  box.append(title);
  if (entries.length) {
    const list = document.createElement('ul');
    list.className = 'object-parent-list';
    for (const entry of entries) {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.className = 'object-parent-name';
      label.textContent = entry.label;
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.dataset.parentObject = entry.id;
      jump.textContent = '>';
      jump.title = '转到';
      jump.setAttribute('aria-label', `转到 ${entry.label}`);
      jump.onclick = () => {
        jumpToFirstInspectorTab = true;
        if (entry.kind === 'relation') selectRelationIds([entry.id]);
        else selectFeatureIds([entry.id]);
      };
      row.append(objectRowPill(entry.pill, entry.color), label, jump);
      list.append(row);
    }
    box.append(list);
  }
  if (members.length) {
    const action = document.createElement('div');
    action.className = 'add-to-relation';
    action.append(addToRelationButton(members));
    box.append(action);
  }
  $('properties').append(box);
}
/**
 * Members that the user can select independently. Derived carriageways that
 * are not materialized are deliberately omitted: they have no selection id.
 */
function assemblyMemberFeatures(feature) {
  const kind = nativeAssemblyKind(feature);
  const ids = [];
  if (kind === 'roadAssembly') {
    for (const item of project.features)
      if (isPersistentSmartMember(item) && smartMemberParts(item).some((part) => part.parent === feature.id))
        ids.push(item.id);
  } else if (kind === 'platform') {
    const data = feature.extensions?.railwayPlatform || {};
    ids.push(...(data.tracks || []), ...(data.affected || []));
  } else if (kind === 'turnout') {
    for (const contact of feature.extensions?.railwayTurnout?.contacts || [])
      if (contact?.rail) ids.push(contact.rail);
  } else return [];
  return [...new Set(ids)].map(featureById).filter(Boolean);
}

function appendAssemblyMembers(features) {
  const members = [];
  const seen = new Set();
  for (const feature of features)
    for (const member of assemblyMemberFeatures(feature)) {
      if (seen.has(member.id)) continue;
      seen.add(member.id);
      members.push(member);
    }
  if (!members.length) return;
  const box = document.createElement('details');
  box.className = 'property-section object-members';
  box.open = true;
  const title = document.createElement('summary');
  title.textContent = `成员（${members.length}）`;
  box.append(title);
  const list = document.createElement('ul');
  list.className = 'object-member-list';
  for (const member of members) {
    const pill = featureKind(member);
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'object-member-name';
    label.textContent = member.name || category(member.category)?.name || '未命名';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.dataset.memberObject = member.id;
    jump.textContent = '>';
    jump.title = '转到';
    jump.setAttribute('aria-label', `转到 ${label.textContent}`);
    jump.onclick = () => {
      jumpToFirstInspectorTab = true;
      selectFeatureIds([member.id]);
    };
    row.append(objectRowPill(pill.label, pill.color), label, jump);
    list.append(row);
  }
  box.append(list);
  $('properties').append(box);
}
// Height and structure are rendering settings and live on the layer page only.
function appendRenderSettings() {
  const settings = document.createElement('details');
  settings.className = 'property-section render-settings';
  settings.open = true;
  settings.innerHTML = '<summary>高度与结构</summary>';
  for (const id of ['featureLevel', 'structure']) {
    const label = $(id)?.closest('label');
    if (label) settings.append(label);
  }
  if (settings.querySelector('label')) $('properties').append(settings);
}
function propertyTabs(container, preferred, identity, navigation = {}) {
  if (!container.querySelector(':scope > .layer-properties'))
    appendLayerProperties(selected.length ? [featureById(selected.at(-1))?.category || active] : [active], container);
  const showingTool = advanced?.mountTool(container);
  const filling = fillUI?.isOpen();
  if (filling) fillUI.renderPanel(container);
  railwayUI?.sync();
  const railway = railwayUI?.isActive() && ['double','turnout','platform'].includes(railwayUI.mode()) && !filling;
  if (railway) railwayUI.renderPanel(container);
  if (mobile) {
    androidToolOptions?.mount(container);
    mountMobileTransform(container);
  }
  const toolsNavigation = showingTool && advanced.takeToolNavigation();
  const railwayNavigation = railway && railwayUI.takeNavigation();
  const fillNavigation = filling && fillUI.takeNavigation();
  const forcedTab = navigation.force ? preferred : toolsNavigation ? 'tools' : railwayNavigation ? 'railway' :
    fillNavigation ? fillUI.tab() : transformOpen ? 'transform' : null;
  // The first page carries the layer's semantic group name, and a small pill
  // states the geometry (or that this is an OFMP smart-road relationship).
  const focusFeature = selected.length ? featureById(selected.at(-1)) : null;
  const focusGroup = focusFeature ? category(focusFeature.category)?.group : null;
  const objectBadge = focusFeature ? featureKind(focusFeature) : undefined;
  const jumpFirst = takeFirstTabJump();
  groupedPropertyTabs(
    container,
    jumpFirst ? preferred : forcedTab || (showingTool ? 'tools' : railway ? 'railway' : filling ? fillUI.tab() : preferred),
    showingTool ? `tools:${project.id}` : railway ? `railway:${project.id}` : filling ? `fill:${project.id}` : identity,
    {hasSelection:!!(selected.length||referenceSelection),showTransform:!mobile && transformOpen,
      railwayTitle: '铁路',
      attributeTitle: focusGroup ? groupName(focusGroup) : '属性',
      badge: navigation.badge || objectBadge,
      force: jumpFirst || !!forcedTab,onActivate:(key,manual)=>{
      if(filling && !mobile)fillUI.tabChanged(key);
      if (!mobile && manual && engineeringUI?.isActive()) {
        if (key === 'engineering') engineeringUI.resume();
        else setTool('select',true,{engineering:true,deferRender:true,preserveFill:!!filling,transform:key==='transform'});
        render();
      }
      if(manual&&['road','object','transform'].includes(key)){
        if (key !== 'transform' && transformOpen) {
          transformOpen = false;
          queueMicrotask(() => { panels(); render(); });
        }
        if(!engineeringUI?.isActive() && !roadJunctionUI?.isActive() && (tool!=='select'||smartRoadUI?.isActive())){
          setTool('select',true,{deferRender:true,preserveFill:!!filling});render();
        }
      }
      queueMicrotask(()=>selectionTools?.syncInspector(tool === 'select' && !nodeSet.size ? mobile && transformOpen ? 'transform' : key : null));
    }},
  );
  if (mobile && androidPropertySheet?.dialog.open) mountMobileProperties(container);
  if (mobile) androidSelectionBar?.update();
}
function syncMapDimensions() {
  $('mapWidth').value = project.extent.width;
  $('mapHeight').value = project.extent.height;
}
function panels() {
  if (mobile && projectLoadCount && category(active, project) &&
      localStorage.getItem('ofmp.android.activeLayer') !== active)
    localStorage.setItem('ofmp.android.activeLayer', active);
  syncShortcutSpaceScope();
  androidToolOptions?.begin();
  if (androidToolOptions) {
    const engineering = engineeringUI?.isActive();
    const guides = engineering && engineeringUI.hasReferenceSelection();
    const image = engineering && mobileImageReference();
    const objects = engineering && selected.length > 0;
    const canModify = guides || objects || (image && !mobileImageLocked(image));
    androidToolOptions.updateEngineeringSelection({
      visible: guides || objects || !!image,
      copy: guides || objects || !!image,
      cut: canModify,
      remove: canModify,
      transition: guides && engineeringUI.canCreateTransition(),
      path: guides,
    });
  }
  setProjectCatalog(project);
  engineeringUI?.onLayerChange(active, false);
  const categories=projectCategories(project);
  parkCanvasControls();
  document.body.classList.toggle('planet-workspace', isPlanet(project));
  updateLayerBadge($('viewport'), category(active), { mixed: mixedGeometrySelection() });
  $('projectName').value = displayedProjectName();
  syncMapDimensions();
  const visibleObjectCount = isPlanet(project)
    ? Object.keys(project.extensions?.planetAtlas?.features || {}).length
    : project.features.length;
  $('count').textContent = `${visibleObjectCount} 个对象`;
  // Planet overview owns the same sidebar element, but supplies its two
  // geographic groups and per-reference rows from the atlas.  Rebuilding it
  // with the flat editor markup during every panel refresh erased those rows
  // immediately after a visibility/opacity click (and made the click appear
  // to do nothing).  Cropped local edits still use the normal layer renderer.
  if (!(isPlanet(project) && !planetUI?.isEditing?.())) {
    const list = $('layerList');
    const domains = effectiveLayerDomains();
    if (layerFilterBar) updateMarkup(layerFilterBar, layerFilterMarkup(domains));
    if (!mobile && layerTabsBar) {
      const groups = layerTabGroups(project, { domains, query: layerQuery });
      const activeGroup = category(active)?.group;
      const activeChanged = active !== layerTabActive;
      layerTabActive = active;
      if (!groups.includes(layerGroupFilter)) layerGroupFilter = ALL_LAYER_GROUP;
      if (layerGroupFilter !== ALL_LAYER_GROUP && activeChanged && !layerQuery.trim() && groups.includes(activeGroup))
        layerGroupFilter = activeGroup;
      updateMarkup(layerTabsBar, layerTabsMarkup(groups, layerGroupFilter));
    }
    updateMarkup(list, layerMarkup(project, {
      active,
      hidden,
      locked,
      viewOnly,
      query: layerQuery,
      mobile,
      domains,
      expanded: expandedGroups,
      focusGroup: mobile ? null : layerGroupFilter,
    }));
    if (mobile) list.closest('.layers').classList.toggle('android-layer-target', mobileLayerTarget);
    if (mobile) refreshAndroidLayerColumns(list, project);
  }
  const selectedReference = referenceSelection && referenceForLayer(referenceSelection);
  document.querySelectorAll('#layerList [data-reference-layer]').forEach(row => {
    const current = selectedReference && (row.dataset.referenceFamily
      ? row.dataset.referenceFamily === referenceFamilyId(selectedReference)
      : row.dataset.referenceLayer === selectedReference.id);
    row.classList.toggle('current', !!current);
  });
  if (sketchUI?.active()) {
    const container = $('properties');
    container.replaceChildren();
    appendLayerProperties([active]);
    if (mobile) {
      const fields = $('androidSketchOptions');
      fields.replaceChildren();
      sketchUI.renderPanel(fields, true);
      androidSelectionBar?.update();
    } else {
      sketchUI.renderPanel(container);
      groupedPropertyTabs(container, 'sketch', `sketch:${project.id}`, {
        hasSelection: false, showTransform: false, force: sketchUI.takeNavigation(),
      });
    }
    sketchUI.schedule();
    if (mobile && androidPropertySheet?.dialog.open) mountMobileProperties(container);
    return;
  }
  // A selected object always owns the inspector.  The old drawing-mode guard
  // discarded the selected feature whenever the active tool was still line,
  // polygon, or point, which made a real object click appear to have no tabs
  // and removed its editable width/caps/direction controls.  Drawing defaults
  // are still shown when there is no selection; an explicit selection wins.
  const sourceFeature = featureById(selected[0]);
  const component = selectedSmartPart(sourceFeature);
  const f = component?.feature || sourceFeature;
  // A selected geographic basemap owns the planet inspector. Tool panels
  // such as road junction or smart-road controls must not intercept it.
  if (referenceSelection && isPlanet(project) && !planetUI?.isEditing?.()) {
    const container = $('properties');
    const reference = planetAtlas(project).references[referenceSelection];
    container.replaceChildren();
    if (transformOpen || mobileTransform) planetUI?.referenceControls?.(referenceSelection, container, androidTransformView());
    if (mobile) {
      mountMobileTransform(container);
      androidSelectionBar?.update();
    } else if (reference && transformOpen) referencePropertyTabs(container, reference, true);
    return;
  }
  if (mobile && referenceSelection && project.references.some(ref => ref.id === referenceSelection)) {
    const container = $('properties');
    container.replaceChildren();
    const transform = androidTransformView();
    if (transform) referenceControls(project, referenceSelection, edit, selectReference,
      (id) => chooseLayer(referenceLayerKey(id), 'lock'), container,
      () => { snapshotCache = null; dirty = true; }, transform);
    mountMobileTransform(container);
    return;
  }
  if (roadJunctionUI?.renderPanel($('properties'))) {
    if (mobile) {
      androidToolOptions?.mount($('properties'));
      groupedPropertyTabs($('properties'), 'attributes', project.id);
    }
    return;
  }
  if (smartRoadUI?.renderPanel($('properties'))) {
    const controls=document.createElement('div');controls.className='smart-editor';controls.dataset.panel=mobile?'side-range':'object';
    controls.append(...$('properties').children);$('properties').append(controls);
    propertyTabs($('properties'),'object',`side-range:${selected.join(',')}`);
    return;
  }
  if (!selected.length && selectedRelations.length) {
    const relation = (project.relations || []).find((item) => item.id === selectedRelations[0]);
    const relationTabs = !mobile && !!relation;
    if (relationUI?.renderInspector($('properties'), { tabs: relationTabs })) {
      if (relationTabs) {
        // Relations match ordinary objects: identity, semantic/tag views and
        // members all live on the object page; composite faces keep a layer page.
        const areaId = relationAreaCategory(relation);
        if (areaId) {
          const layerPanel = document.createElement('div');
          layerPanel.className = 'layer-properties';
          $('properties').append(layerPanel);
          appendLayerProperties([areaId], layerPanel);
        }
        groupedPropertyTabs($('properties'), 'object', `relation:${relation.id}`, {
          hasSelection: true,
          force: takeFirstTabJump(),
          showTransform: false,
          showLayer: !!areaId,
          remember: false,
          resetOnIdentity: true,
          badge: {
            label: relationTypeLabel(relationTypeOf(relation)),
            color: relationTypeColor(relationTypeOf(relation)),
          },
        });
      }
      return;
    }
  }
  const selectionBadge = $('selectionBadge');
  if (selectionBadge) selectionBadge.textContent =
    referenceSelection ? '图片'
      : selected.length && selectedRelations.length
        ? `${selected.length} 个对象 + ${selectedRelations.length} 个关系`
      : selectedRelations.length
      ? `${selectedRelations.length} 个关系`
      : nodeSet.size && selected.includes(nodeOwner)
      ? nodeSet.size + ' 个节点'
      : selected.length
        ? `${selected.length} 个对象`
        : draft.length
          ? '正在绘制'
          : '未选择';
  if (!f) {
    if (referenceSelection && project.references.some(ref => ref.id === referenceSelection)) {
      $('properties').replaceChildren();
      referenceControls(project, referenceSelection, edit, selectReference,
        (id) => chooseLayer(referenceLayerKey(id), 'lock'), $('properties'), () => { snapshotCache = null; dirty = true; });
      referencePropertyTabs($('properties'), project.references.find(ref => ref.id === referenceSelection), transformOpen);
      return;
    }
    const c = category(active) || category('primary') || { id: active || 'primary', name: '对象', geometry: 'line' },
      s = project.styles[active] || {};
    $('properties').innerHTML =
    `<button id="drawActive" class="primary">绘制${c.name}</button>`;
    $('drawActive').onclick = () => setTool(c.geometry);
    const layerPanel = document.createElement('div');
    layerPanel.className = 'layer-properties';
    layerPanel.append(...$('properties').children);
    $('properties').append(layerPanel);
    appendLayerProperties([active], layerPanel);
    appendSmartRoadControls();
    engineeringUI?.renderPanel($('properties'));
    referenceControls(project, referenceSelection, edit, selectReference,
      (id) => chooseLayer(referenceLayerKey(id), 'lock'), $('properties'), () => { snapshotCache = null; dirty = true; });
    propertyTabs($('properties'), referenceSelection ? 'transform' : engineeringUI?.isActive()
      ? 'engineering' : isRoad(active) ? 'road' : 'layer',
    referenceSelection ? `reference:${referenceSelection}` :
      `${engineeringUI?.isActive() ? 'engineering:' : ['line','polygon','point'].includes(tool) ? 'drawing:' : 'idle:'}${active}`);
    return;
  }
  const selectedFeatures = selected.map(featureById).filter(Boolean);
  if(rememberCustomAppearance(project, selectedFeatures.at(-1)))snapshotCache=null;
  const selectedRoadSpan = selectedFeatures.length === 1 && ownsPathHeight(selectedFeatures[0])
    ? currentStructureSpan()?.span : null;
  const commonValue = (read) => {
    const values = selectedFeatures.map(read);
    return values.length && values.every((value) => value === values[0]) ? values[0] : '';
  };
  const s = featureStyle(project, f);
  const sharedCategory = commonValue((feature) => feature.category);
  const labelOnly = selectedFeatures.length > 0 && selectedFeatures.every((feature) => isLabelFeature(feature));
  // Suppress the inspector's duplicate only for the exact label being edited
  // on the canvas. An active label editor must not hide another selection's name.
  const chosen = () => selectedFeatures;
  const updateFeatureName = (feature, value) => {
    if (isLabelCategoryId(feature.category) && !value.trim()) {
      removeFeature(project, feature.id);
      selected = selected.filter((id) => id !== feature.id);
      return;
    }
    setSmartRoadName(project, feature, value, smartReflowContext(feature)?.children);
  };
  const sharedStructure = selectedRoadSpan
    ? selectedRoadSpan.kind === 'bridge' ? 'elevated' : selectedRoadSpan.kind
    : commonValue((feature) =>
        ['bridge', 'elevated'].includes(feature.structure) ? 'elevated' : feature.structure,
      );
  const heightObjects = selectedFeatures.filter((feature) => !feature.extensions?.smartRoad?.enabled);
  const sharedLevel = selectedRoadSpan
    ? selectedRoadSpan.level ?? selectedFeatures[0].level ?? 0
    : component ? f.level : heightObjects.length &&
      heightObjects.every((feature) => feature.level === heightObjects[0].level)
        ? heightObjects[0].level : '';
  const sharedWidth = commonValue((feature) => {
    const style = featureStyle(project, feature);
    return (style.widthUnits ? style.widthUnits==='px' : usesScreenWidth(feature.category))
      ? style.widthPx ?? style.widthM ?? 0
      : style.widthM ?? category(feature.category)?.widthM ?? 0;
  });
  // Keep the inspector in lockstep with the resolver: a property authored by
  // the layer is not an object property unless the style explicitly opts into
  // per-object overrides.  This prevents a stale colour/width control from
  // appearing after a layer transfer and writing paint that the renderer will
  // immediately ignore.
  const screenWidth=featureStyle(project,f).widthUnits ? featureStyle(project,f).widthUnits==='px' : usesScreenWidth(f.category);
  const widthAllowed = selectedFeatures.every((g) => g.geometry === 'line' && (featureStyle(project,g).widthUnits ? featureStyle(project,g).widthUnits==='px' : usesScreenWidth(g.category))===screenWidth && objectPropertyAllowed(project, g, screenWidth ? 'widthPx' : 'widthM'));
  const colorAllowed = selectedFeatures.every((g) => objectPropertyAllowed(project, g, 'color'));
  const colorControl = (value) =>
    `<input id="featureColor" type="text" value="${esc(value)}">`;
  // Name generation is available on every object-name field, including a
  // multi-selection's shared name field. Free text content is not a name.
  const nameGeneratorButton = nameGeneratorToggleMarkup(f.category !== 'custom_text');
  const nameFieldMarkup = component ? '' :
    `<label class="name-generator-field">${f.category === 'custom_text' ? '文本内容' : isLabelFeature(f) ? '地名文字' : '名称'}<span class="name-generator-input-wrap"><input id="featureName" value="${esc(commonValue((feature) => feature.name))}" placeholder="${selectedFeatures.length > 1 ? '' : '未命名'}">${nameGeneratorButton}</span></label>`;
  const pointOnly = selectedFeatures.length > 0 && selectedFeatures.every((feature) => feature.geometry === 'point');
  const assemblyFeature = ['roadAssembly', 'platform', 'turnout'].includes(nativeAssemblyKind(f));
  const layerChoices = orderedGroups(categories).flatMap(group => orderedLayers(project, group));
  const memberLayer = f.category === 'relation_part' ? category('relation_part') : null;
  if (memberLayer && !layerChoices.some(c => c.id === memberLayer.id)) layerChoices.push(memberLayer);
  // Assemblies keep their semantic kind fixed; changing the layer would break
  // the assembly parameters, so they do not expose 所属图层.
  const layerFieldMarkup = assemblyFeature ? '' :
    `<label>所属图层<select id="featureCategory">${sharedCategory === '' && selectedFeatures.length > 1 ? '<option value="__mixed__" selected></option>' : ''}${layerChoices
      .filter((c) => objectType(c) === objectType(category(f.category)) || (c.id === 'svg_path' && f.geometry === 'polygon') || (f.openPath && c.id === f.category))
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id === sharedCategory ? 'selected' : ''}>${groupName(c.group)} / ${c.name}</option>`,
      )
      .join(
        '',
      )}</select></label>`;
  $('properties').innerHTML =
    `${nameFieldMarkup}${layerFieldMarkup}${isRoad(f.category) && !component
      ? (colorAllowed ? `<label>颜色${colorControl(commonValue((feature) => featureStyle(project, feature).color) || s.color)}</label>` : '')
        : f.geometry === 'polygon'
          ? (colorAllowed ? `<label>颜色${colorControl(commonValue((feature) => featureStyle(project, feature).color) || s.color)}</label>` : '')
        : widthAllowed
          ? `<div class="field-row">${colorAllowed ? `<label>颜色${colorControl(commonValue((feature) => featureStyle(project, feature).color) || s.color)}</label>` : ''}<label>可编辑宽度 / ${screenWidth ? '屏幕 px' : 'm'}<input id="featureWidth" type="number" min="0.01" step="any" value="${sharedWidth}"></label></div>`
        : (colorAllowed ? `<label>颜色${colorControl(commonValue((feature) => featureStyle(project, feature).color) || s.color)}</label>` : '')}${pointOnly ? '' : `<label>高度层级<input id="featureLevel" type="number" min="-20" max="20" value="${sharedLevel}"></label><label>结构<select id="structure">${sharedStructure === '' && selectedFeatures.length > 1 ? '<option value="__mixed__" selected></option>' : ''}<option value="ground" ${sharedStructure === 'ground' ? 'selected' : ''}>地面 / 普通</option><option value="elevated" ${sharedStructure === 'elevated' ? 'selected' : ''}>桥梁</option><option value="tunnel" ${sharedStructure === 'tunnel' ? 'selected' : ''}>隧道</option></select></label>`}<div class="button-row"><button id="resetStyle">${selectedFeatures.length === 1 && category(f.category)?.group === '自定义' ? '对象样式…' : '恢复图层样式'}</button></div>`;
  if (labelOnly) $('featureCategory')?.closest('label')?.remove();
  const ownAppearance=selectedFeatures.length===1&&ownsObjectStyle(f);
  $('resetStyle').textContent='对象样式…';
  $('resetStyle').hidden=!ownAppearance;
  if(ownAppearance){
    const save=document.createElement('button');save.type='button';save.id='saveObjectLayer';save.textContent='保存为图层…';
    save.onclick=()=>saveCustomLayerDialog(f);$('resetStyle').after(save);
  }
  const nameInput = $('featureName');
  if (nameInput) {
    nameInput.style.width = '';
    nameInput.style.flex = '';
  }
  const rememberColor = (value) => {
    rememberProjectColor(project,value);
  };
  if($('featureColor'))enhancePaintColorInput($('featureColor'),project);
  if (component) {
    const updatePart = (changes, label) =>
      edit(() => setPartOverride(component.source, component.part, changes), label);
    $('featureCategory').onchange = (event) => {
      const categoryId = event.target.value;
      if (category(categoryId).geometry === f.geometry) {
        active = categoryId;
        updatePart({ category: categoryId }, '修改道路路径图层');
      }
    };
    if ($('featureColor')) $('featureColor').onchange = (event) => { rememberColor(event.target.value); updatePart({ color: event.target.value }, '修改道路路径颜色'); };
    if ($('featureWidth')) $('featureWidth').onchange = (event) => {
      const widthM = Number(event.target.value);
      if (Number.isFinite(widthM) && widthM > 0 && widthM <= 10000) updatePart({ widthM }, '修改道路路径宽度');
    };
    $('featureLevel').onchange = (event) => {
      const level = Number(event.target.value);
      if (Number.isInteger(level) && Math.abs(level) <= 20) updatePart({ level }, '修改道路路径层级');
    };
    $('structure').onchange = (event) => {
      const structure = event.target.value === 'elevated' ? 'bridge' : event.target.value;
      updatePart(
        { structure, level: structure === 'bridge' ? 1 : structure === 'tunnel' ? -1 : 0 },
        '修改道路路径结构',
      );
    };
    $('resetStyle').onclick = () => edit(() => clearPartOverride(component.source, component.part), '恢复道路路径样式');
    appendObjectRelations([f]);
    appendRenderSettings(true);
    appendObjectTransformControls({ project, features: selectedFeatures, edit, host: $('properties'), view: androidTransformView(), onMemoryChange: () => { snapshotCache = null; dirty = true; $('saveState').textContent = '未保存 · 自动草稿'; } });
    engineeringUI?.renderPanel($('properties'));
    appendLayerProperties([f.category]);
    propertyTabs(
      $('properties'),
      engineeringUI?.isActive() ? 'engineering' : 'object',
      `${engineeringUI?.isActive() ? 'engineering:' : ''}part:${component.part.parent}:${component.part.band}`,
    );
    return;
  }
  if ((!heightObjects.length || labelOnly || pointOnly) && $('featureLevel'))
    $('featureLevel').closest('label').remove();
  if (labelOnly || pointOnly) $('structure')?.closest('label')?.remove();
  const bind = (id, fn, { label, options } = {}) => {
    const field = $(id);
    if (!field) return;
    field.onchange = (event) => {
      const value = event.target.value;
      if (value === '__mixed__') return;
      const features = chosen();
      return edit(() => {
        for (const feature of features) {
          fn(feature, value);
          rememberDefaults(project, feature);
        }
      }, label, options?.(features));
    };
  };
  bind('featureName', updateFeatureName);
  if ($('featureCategory')) bind('featureCategory', (f, v) => {
    if (category(v).geometry === f.geometry || (v === 'svg_path' && f.geometry === 'polygon')) {
      transferObjects(project, [f], v, {
        preserveAttributes: true,
        childrenOf: tileCache.sourceChildrenOf,
        lookup: featureById,
      });
      if (isRoad(v)) write(f, { kind: 'tag', key: 'highway' }, osmHighway(v));
      if (smartMemberPart(f)) markDetachedPartOverride(f, 'category');
      else syncLocalRoadParts(f);
      active = v;
    }
  });
  bind('featureColor', (f, v) => {
    rememberColor(v);
    f.style = { ...f.style };
    recolorLayer(f.style, f.styleRanges || [], 'color', v);
    if (smartMemberPart(f)) markDetachedPartOverride(f, 'color');
    else syncLocalRoadParts(f);
  });
  if ($('featureWidth'))
    bind('featureWidth', (f, v) => {
      if (!Number.isFinite(+v) || +v <= 0) throw Error('宽度需大于 0');
      const style=featureStyle(project,f),pixel=style.widthUnits?style.widthUnits==='px':usesScreenWidth(f.category);
      f.style = { ...f.style, [pixel ? 'widthPx' : 'widthM']: +v };
    }, { label: '修改道路宽度', options: (features) => ({ styleFeatureIds: features.map((f) => f.id) }) });
  if ($('featureLevel') && selectedRoadSpan) {
    $('featureLevel').onchange = (event) => applyStructureLevel(event.target.value);
  } else if ($('featureLevel')) bind('featureLevel', (f, v) => {
    if (f.extensions?.smartRoad?.enabled) return;
    if (!Number.isInteger(+v) || Math.abs(+v) > 20) throw Error('层级需为 -20～20 的整数');
    detach(f);
    f.level = +v;
    if (smartMemberPart(f)) markDetachedPartOverride(f, 'level');
    else syncLocalRoadParts(f);
  });
  if (selectedRoadSpan) {
    $('structure').onchange = (event) => edit(() => {
      if (wholeStructureSpan(f, selectedRoadSpan)) {
        setWholeRoadStructure(project, f, event.target.value, structureEditContext(f));
        selectedSpan = null;
      } else {
        selectedRoadSpan.kind = event.target.value === 'elevated' ? 'bridge' : event.target.value;
        if (Math.abs(Number(selectedRoadSpan.level)) <= 1)
          selectedRoadSpan.level = selectedRoadSpan.kind === 'bridge' ? 1 : selectedRoadSpan.kind === 'tunnel' ? -1 : 0;
      }
    }, '修改区段结构');
  } else bind('structure', (f, v) => {
    if (f.geometry === 'line') {
      detach(f);
      setWholeRoadStructure(project, f, v, structureEditContext(f));
      if (smartMemberPart(f)) markDetachedPartOverride(f, 'structure', 'level');
      else syncLocalRoadParts(f);
      return;
    }
    // Areas can carry the same structure metadata as paths.  They do not have
    // line spans, so write the ordinary object fields directly instead of
    // routing through the road-only span editor.
    f.structure = v === 'elevated' ? 'bridge' : v;
    f.level = f.structure === 'bridge' ? 1 : f.structure === 'tunnel' ? -1 : 0;
    f.spans = [];
  });
  appendRenderSettings();
  if (ownAppearance) $('resetStyle').onclick = () => {
    layerStyleDialog(project, f.category, (values) => edit(() => {
      applyObjectStyleEdit(f, values, project);
      rememberDefaults(project, f);
      invalidateScene();
    }), { feature: f });
  };
  renderAttributes(f, chosen, { project, edit });
  administrativeProperties($('properties'),chosen(),{project,edit,
    beginRelations:feature=>{finishLabelEditor();administrativeUI.begin(feature);panels();},
    beginDrawing:beginAdministrativeDrawing,isSetting:feature=>administrativeUI?.isSetting(feature)});
  renderLineStyle(f, chosen, {
    project,
    edit,
    mobile,
    startBridge,
    connectedNewRoad,
    removeStructureSpan: (feature, spanId) => removeRoadStructureSpan(project, feature, spanId, structureEditContext(feature)),
    clearStructure: (feature) => clearRoadStructure(project, feature),
    select: (ids) => {
      selected = ids;
    },
  });
  if (!mobile) advanced?.controls();
  appendAssemblyMembers(selectedFeatures);
  appendObjectRelations(selectedFeatures);
  appendSmartRoadControls(f);
  appendObjectTransformControls({ project, features: selectedFeatures, edit, host: $('properties'), view: androidTransformView(), onMemoryChange: () => { snapshotCache = null; dirty = true; $('saveState').textContent = '未保存 · 自动草稿'; } });
  engineeringUI?.renderPanel($('properties'));
  // Engineering mode renders its own panel after the ordinary property
  // controls.  Keep the source road's smart-road switch available there too;
  // otherwise selecting the centreline after inspecting a generated member
  // leaves the source selected but hides the only way to reach its profile.
  if (engineeringUI?.isActive() && f.extensions?.smartRoad?.enabled)
    appendSmartRoadControls(f);
  appendLayerProperties(selectedFeatures.map(item => item.category));
  propertyTabs($('properties'), engineeringUI?.isActive() ? 'engineering'
    : isRoad(f.category) ? 'road' : 'object',
  `${engineeringUI?.isActive() ? 'engineering:' : ''}${selected.join(',')}`);
}
function saveCustomLayerDialog(feature){
  const groups=orderedGroups(projectCategories(project)).filter(group=>group!=='矢量对象');
  return showForm({id:'saveCustomLayer',title:'保存为图层',submit:'保存图层',fields:[
    {id:'customLayerGroup',label:'类别',options:groups.map(group=>[group,groupName(group)]),value:isLabelFeature(feature)?'标记':'设施'},
    {id:'customLayerName',label:'名称',value:feature.name||'',required:true},
  ],apply:values=>edit(()=>{
    const result=saveObjectAsLayer(project,feature,{group:values.customLayerGroup,name:values.customLayerName});
    active=result.layer.id;selected=[feature.id];invalidateScene();
  },'保存项目自定义图层')});
}
function appendLayerProperties(categoryIds, host) {
  if (!host) {
    host = document.createElement('div');
    host.className = 'layer-properties';
    $('properties').append(host);
  }
  for (const id of new Set(categoryIds.slice(-1))) {
    const section = document.createElement('section');
    const c = category(id);
    const heading = document.createElement('div');
    heading.className = 'layer-property-heading';
    const symbol = document.createElement('span');
    symbol.className = `swatch ${c.geometry}`;
    symbol.style.setProperty('--swatch', project.styles[id]?.color || '#000000');
    symbol.setAttribute('aria-hidden', 'true');
    const title = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = c.name;
    name.title = c.name;
    const group = document.createElement('small');
    group.textContent = groupName(c.group);
    title.append(name, group);
    heading.append(symbol, title);
    const actions = document.createElement('div');
    actions.className = 'layer-property-actions';
    const draw = host.querySelector(':scope > #drawActive') || document.createElement('button');
    draw.textContent = `绘制${category(id)?.name || id}`;
    draw.onclick = () => { active = id; setTool(category(id).geometry); };
    section.append(heading, actions);
    host.append(section);
    draw.remove();
    const hasStyleButtons = renderDefaults({ project, active: id, edit, host: actions,
      invalidateCache: () => tileCache.invalidate(), refresh: () => requestAnimationFrame(() => {
        tileCache.invalidate(); invalidateScene(); render(); panels();
      }) });
    if (!hasStyleButtons) actions.append(draw);
  }
}
function appendSmartRoadControls(feature) {
  // A materialized carriageway/frontage is still a member of an intelligent
  // road, but it is edited through the ordinary path editor. Showing the
  // whole-road profile here made a direct click look as if it would alter the
  // sibling carriageways. The source centreline remains the only place where
  // the intelligent-road panel is shown.
  const controls = roadControls({
    project,
    feature,
    features: feature ? selectedFeatures() : [],
    active,
    edit:(fn,label,options)=>{if(feature)return edit(fn,label,options);fn();snapshotCache=null;dirty=true;invalidateScene();render();panels();return true;},
    smartContext: smartReflowContext,
    crossingContext: roadCrossingContext,
    selectSideRange: (feature, enabled, side) => smartRoadUI.beginSideRange(feature, enabled, side),
    redraw: () => {
      invalidateScene();
      render();
    },
    select: (ids) => {
      selected = ids;
    },
  });
  if (controls) {
    // Split road data from OSM fields so the tab renderer can put the switch,
    // width and cross-section on the road page and the semantic fields on the
    // object page.
    const anchor = [...$('properties').children].find((child) =>
      child.matches('.semantic-properties, .button-row')) || null;
    for (const child of [...controls.children]) $('properties').insertBefore(child, anchor);
  }
}
function detach(f) {
  for (const id of allNodes(f)) detachNode(project, f, id, nodeOwnerFeatures(id, f));
}
function deleteNode() {
  const f = featureById(selected[0]);
  if (!f || !nodeSet.size) return notify('先选择节点');
  edit(() => {
    const targets = selectedFeatures();
    let removedContour = false;
    for (const target of targets) {
      const ids = allNodes(target).filter((id) => nodeSet.has(id));
      const wholeHoles = (target.holes || []).filter(r => r.every(id => nodeSet.has(id)));
      if (wholeHoles.length && !target.nodes.some(id => nodeSet.has(id))) {
        removedContour = true;
        target.holes = target.holes.filter(r => !wholeHoles.includes(r));
        const removed = new Set(wholeHoles.flat());
        const remaining = ids.filter(id => !removed.has(id));
        if (remaining.length) deleteNodes(project, target, remaining, null, smartMemberContext(target));
        continue;
      }
      if (ids.length) deleteNodes(project, target, ids, targets.length === 1 ? nodeOwnerFeatures : null,
        smartMemberContext(target));
    }
    if (removedContour) clearUnusedNodes(project);
    for (const target of targets)
      if (project.features.includes(target) && isRoad(target.category))
        connectSmartRoadCrossings(project, target, roadCrossingContext(target));
    selected = selected.filter((id) => project.features.some((g) => g.id === id));
    markNodes(null, []);
  });
}
/**
 * When deleting selected inner ring lines collapses a single-outer multipolygon,
 * the relation disappears and its outer becomes an ordinary area. Capture that
 * outer before removal so the inspector can jump to the new simple face.
 */
function collapseTargetsForRemoved(removedIds) {
  const targets = [];
  for (const relation of project.relations || []) {
    if (relationTypeOf(relation) !== 'multipolygon') continue;
    const members = relationMembers(project, relation);
    const inner = members.filter((member) => member?.type === 'way' && member.role === 'inner');
    if (!inner.some((member) => removedIds.has(memberId(member)))) continue;
    const outers = members.filter((member) => member?.type === 'way' && member.role !== 'inner');
    if (outers.length === 1) targets.push({ relationId: relation.id, outerId: memberId(outers[0]) });
  }
  return targets;
}

function removeSelectedObjects() {
  const collapseTargets = collapseTargetsForRemoved(new Set(selected));
  let batch = [];
  const flush = () => {
    if (batch.length) removeFeatures(project, batch);
    batch = [];
  };
  for (const id of selected) {
    const feature = featureById(id);
    if (feature?.extensions?.svgSource) renderedReferences = null;
    if (feature?.extensions?.smartRoad?.enabled || smartMemberParts(feature).length) {
      // Smart members can release or materialize siblings. Keep their order
      // relative to other deletions while batching ordinary selections.
      flush();
      releaseSmartRoadForDeletedMember(project, feature);
      removeFeature(project, id);
    } else batch.push(id);
  }
  flush();
  selected = [];
  const collapsed = collapseTargets.find(
    ({ relationId, outerId }) =>
      !(project.relations || []).some((relation) => relation.id === relationId) &&
      featureById(outerId)?.geometry === 'polygon',
  );
  if (collapsed) {
    selected = [collapsed.outerId];
    active = featureById(collapsed.outerId).category;
  }
}

// Drawn areas close implicitly (no duplicated last node), so a polygon without
// `openPath` is a valid ring even when its first and last node differ. Closed
// lines and imported areas repeat the first node instead.
const isClosedWay = (feature) => {
  if (!feature || !['line', 'polygon'].includes(feature.geometry)) return false;
  const nodes = feature.nodes;
  if (!Array.isArray(nodes) || nodes.length < 3) return false;
  if (feature.geometry === 'polygon' && !feature.openPath) return true;
  if (feature.geometry === 'line' && feature.extensions?.ring === true) return true;
  return nodes[0] === nodes.at(-1);
};
function selectedWayFeatures() {
  return selectedFeatures().filter((feature) =>
    feature && ['line', 'polygon'].includes(feature.geometry) && editable(feature));
}
function selectedMultipolygonRelation() {
  const direct = selectedRelations
    .map((id) => (project.relations || []).find((relation) => relation.id === id))
    .find((relation) => relation && relationTypeOf(relation) === 'multipolygon');
  if (direct) return direct;
  const ways = selectedWayFeatures();
  if (!ways.length) return null;
  const candidates = multipolygonRelationsForWays(project, ways.map((feature) => feature.id));
  return candidates.length === 1 ? candidates[0] : null;
}
function createMultipolygonCommand() {
  const ways = selectedWayFeatures();
  if (!ways.length) return notify('请选择至少一条闭合线');
  if (ways.some((feature) => !isClosedWay(feature)))
    return notify('存在未闭合的线，无法创建多面关系');
  const created = { id: null };
  const ok = edit(() => {
    created.id = createMultipolygon(project, ways.map((feature) => feature.id)).id;
  }, '创建多面关系');
  if (ok && created.id) {
    selectRelationIds([created.id]);
    notify('已创建多面关系');
  }
}
function updateMultipolygonCommand() {
  const relation = selectedMultipolygonRelation();
  if (!relation) {
    const ways = selectedWayFeatures();
    const candidates = ways.length
      ? multipolygonRelationsForWays(project, ways.map((feature) => feature.id)) : [];
    return notify(candidates.length > 1
      ? '选中的线属于多个多面关系，请先选中其中一条关系'
      : '请选择多面关系或它的成员线');
  }
  const extra = selectedWayFeatures().map((feature) => feature.id);
  const ok = edit(() => {
    updateMultipolygon(project, relation.id, extra);
  }, '更新多面关系');
  if (ok) {
    selectRelationIds([relation.id]);
    notify('已更新多面关系');
  }
}
function multipolygonContextItems() {
  const ways = selectedWayFeatures();
  const relation = selectedMultipolygonRelation();
  const items = [];
  if (ways.length && ways.every(isClosedWay))
    items.push({ label: '创建多面关系…', action: createMultipolygonCommand });
  if (relation) items.push({ label: '更新多面关系…', action: updateMultipolygonCommand });
  return items.length ? [...items, { separator: true }] : [];
}

function deleteSelected() {
  if (!selected.length && !selectedRelations.length) return;
  if(rememberCustomAppearance(project, featureById(selected.at(-1))))snapshotCache=null;
  if (currentStructureSpan()) {
    const { featureId, spanId } = selectedSpan;
    return edit(() => {
      const feature = featureById(featureId);
      removeRoadStructureSpan(project, feature, spanId, structureEditContext(feature));
      selectedSpan = null;
    }, '删除桥隧区段');
  }
  const deletingRelations = selectedRelations.length;
  edit(() => {
    // Relations own their member lifecycle; delete them first, then remove only
    // the explicitly selected features that still exist.
    if (selectedRelations.length) {
      for (const id of selectedRelations) deleteRelation(project, id);
      selectedRelations = [];
      const live = new Set((project.features || []).map((feature) => feature.id));
      selected = selected.filter((id) => live.has(id));
    }
    removeSelectedObjects();
    nodeSelection = null;
  }, deletingRelations ? (selected.length ? '删除对象和关系' : '删除关系') : undefined);
}
function mergeSelected() {
  const picked = [...nodeSet];
  const lines = selected
    .map(featureById)
    .filter((f) => f && ['line', 'polygon'].includes(f.geometry));
  let a, b, nodeA, nodeB;
  if (!picked.length && lines.length === 1 && lines[0].geometry === 'polygon' && lines[0].openPath) {
    const face = lines[0];
    edit(() => {
      mergeSmartRoadsAtNodes(project, face, face, face.nodes[0], face.nodes.at(-1));
      markNodes(null, []);
    }, '闭合面');
    return;
  }
  if (!picked.length && lines.length >= 2 && lines.every(f => f.geometry === 'line')) {
    edit(() => {
      const merged = connectSelectedPaths(project,lines,mergeSmartRoadsAtNodes);
      for (const feature of merged) connectRoadWithSmartMembers(feature);
      selected = merged.map(f=>f.id);
      markNodes(null, []);
    }, '连接路径');
    return;
  }
  if (picked.length === 2) {
    const entries = [];
    for (const id of picked)
      entries.push({
        id,
        f: lines.find((f) => f !== entries[0]?.f && f.nodes.includes(id)) || lines.find((f) => f.nodes.includes(id)),
      });
    if (entries.some((entry) => !entry.f)) return notify('请选择两条不同线路的两个节点');
    a = entries[0].f;
    b = entries[1].f;
    nodeA = entries[0].id;
    nodeB = entries[1].id;
  } else if (picked.length === 1 && lines.length === 2 && lines.every((f) => f.nodes.includes(picked[0]))) {
    a = lines[0];
    b = lines[1];
    nodeA = nodeB = picked[0];
  } else if (lines.length === 2) {
    a = lines[0];
    b = lines[1];
    const pairs = [a.nodes[0], a.nodes.at(-1)].flatMap((left) =>
      [b.nodes[0], b.nodes.at(-1)].flatMap((right) => {
        const p = project.nodes[left],
          q = project.nodes[right];
        return p && q && Math.hypot(p.x - q.x, p.y - q.y) < 1e-6 ? [{ left, right }] : [];
      }),
    );
    if (pairs.length !== 1) return notify('两条线需要仅有一对重合端点；否则请选择要连接的两个节点');
    nodeA = pairs[0].left;
    nodeB = pairs[0].right;
  } else return notify('请选择两条线的两个节点后再合并');
  edit(() => {
    const merged = mergeSmartRoadsAtNodes(project, a, b, nodeA, nodeB);
    connectRoadWithSmartMembers(merged);
    selected = [a.id];
    markNodes(null, []);
  }, '合并节点');
}
function selectReference(id, { transform = false } = {}) {
  selected = [];
  selectedRelations = [];
  setTool('select', false, { transform, deferRender: true });
  referenceSelection = id;
  referenceSelectionLayers = project.extensions.layers;
  if (id && transform && !mobile && !isPlanet(project)) sidebars.openRight();
  render();
  panels();
}
function setTool(value, preserve = false, options = {}) {
  sketchUI?.close(false);
  stopMobileInsertion();
  transformOpen = !!options.transform;
  if (mobile) mobileTransform = null;
  administrativeDrawingPlace=null;
  setProjectCatalog(project);
  // The planet's projected map is a read-only overview. Geometry is edited in
  // a cropped local project and then imported into the geographic atlas.
  if (isPlanet(project) && !planetUI?.isEditing?.() && !['select', 'measure'].includes(value)) value = 'select';
  const preserveSelection = ['insert','delete-node'].includes(value) || !!options.preserveSelection;
  touchTools.pan = touchTools.move = touchTools.direction = false;
  if (value === 'measure') stopObjectMeasurement();
  if (value !== 'measure') { measurement = null; completedMeasurements=[]; }
  map.dispatchEvent(new CustomEvent('editor-tool-change',
    { detail: { tool: value, engineering: !!options.engineering, railway: !!options.railway, preserveFill:!!options.preserveFill } }));
  smartRoadUI?.close();
  circleTool?.close();
  if (bridgeSelection || removeSpanMode) blockDoubleClickUntil = performance.now() + 500;
  holeTarget = null;
  hoverEndpoint = null;
  if (!preserveSelection || options.clearReference) referenceSelection = null;
  cancelClick();
  // A selection drag can suppress its following click. Changing tools starts
  // a new gesture, so never carry that one-shot state into the first drawing
  // click. The same applies to the selection context used by click handling.
  suppressClick = false;
  clickContext = null;
  lastPointClick = null;
  drawingPointerCommitted = false;
  draftSteps = [];
  mobileDraftRedo.length = 0;
  // Selection and smart-road gestures can be intercepted before the map's
  // pointerup handler sees them. Never carry that stale gesture into a new
  // drawing tool: its next click must become a node, not the end of an old
  // drag.
  drag = null;
  snapHit = null;
  removeSpanMode = false;
  if (!preserveSelection) selectedSpan = null;
  if (!preserveSelection) markNodes(null, []);
  bridgeSelection = null;
  const hadContinuation = !!continuing;
  tool = value;
  if(['line','polygon','point'].includes(tool))selected=[];
  map.dataset.tool = tool;
  // A bridge/span gesture temporarily blocks double-click so its second
  // click cannot start a new object. That guard must not leak into a fresh
  // line or polygon draft, where double-click is the finish action.
  if (['line', 'polygon'].includes(tool)) blockDoubleClickUntil = 0;
  draft = [];
  orthogonalDirectionPicking = false;
  orthogonalReference = null;
  orthogonalDistance = null;
  orthogonalGuide = null;
  hover = null;
  if (!preserveSelection) nodeSelection = null;
  continuing = null;
  if (!category(active)) active = tool === 'line' ? 'street' : tool === 'polygon' ? 'park' : 'label_suburb';
  if (!preserve && ['line', 'polygon', 'point'].includes(tool) && category(active)?.geometry !== tool)
    active = tool === 'line' ? 'street' : tool === 'polygon' ? 'park' : 'label_suburb';
  document.querySelectorAll('[data-tool]').forEach((b) => {
    const activeTool = b.dataset.tool === 'draw'
      ? ['line', 'polygon', 'point'].includes(tool)
      : b.dataset.tool === tool;
    b.classList.toggle('active', activeTool);
    if (!b.hasAttribute('aria-haspopup')) b.setAttribute('aria-pressed', String(activeTool));
  });
  $('measureTool').classList.toggle('active', tool === 'measure');
  map.style.cursor = tool === 'select' ? 'default' : 'crosshair';
  // Continuation changes which persisted source/member family is painted in
  // the base scene. Invalidate the revision when leaving it so the tile cache
  // cannot return the pre-continuation source view after the preview closes.
  if (hadContinuation) invalidateScene();
  if (!options.deferRender) {
    render();
    panels();
  }
}
function coord(e) {
  const r = cameraScreenRect || map.getBoundingClientRect();
  if (!cameraScreenRect) viewportPixelWidth = map.clientWidth;
  return {
    x: view.x + ((e.clientX - r.left) / r.width) * view.w,
    y: view.y + ((e.clientY - r.top) / r.height) * view.h,
  };
}
const measurementDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const measurementText = (value, area = false) => area
  ? value >= 1e6 ? `${(value / 1e6).toFixed(2)} km²` : `${value.toFixed(1)} m²`
  : value >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${value.toFixed(1)} m`;
const objectMeasurementLabel = () => measuringObjects ? '取消测量对象' : '测量对象';
function currentObjectMeasurements() {
  if (!selected.length || isPlanet(project)) return [];
  const key = JSON.stringify([selected, [...nodeSet]]);
  if (objectMeasurementCache?.project !== project ||
      objectMeasurementCache.revision !== revision || objectMeasurementCache.key !== key) {
    objectMeasurementCache = {
      project, revision, key,
      results: objectMeasurements(project, selectedFeatures(), nodeSet, {
        lookup: featureById, coordinates: localPlanetCoordinates(project),
      }),
    };
  }
  return objectMeasurementCache.results;
}
function stopObjectMeasurement() {
  measuringObjects = false;
  objectMeasurementCache = null;
}
function toggleObjectMeasurement() {
  closeMenu();
  if (measuringObjects) {
    stopObjectMeasurement();
    return render();
  }
  if (!currentObjectMeasurements().length) {
    objectMeasurementCache = null;
    return notify('请选择可测量的对象或连续节点');
  }
  if (!['select', 'box'].includes(tool) || touchTools.pan)
    setTool('select', false, { preserveSelection: true, deferRender: true });
  measuringObjects = true;
  render();
}
function objectMeasurementMarkup(renderScale) {
  const results = currentObjectMeasurements();
  if (!results.length) {
    stopObjectMeasurement();
    return '';
  }
  const rows = new Map();
  const labels = results.map(({ feature, kind, value, point }) => {
    const center = kind === 'administrative' ? renderedLabelCenter(featureById(feature)) || point : point;
    const key = `${Math.round(center.x * renderScale)},${Math.round(center.y * renderScale)}`;
    const row = rows.get(key) || 0;
    rows.set(key, row + 1);
    const area = kind === 'area' || kind === 'administrative';
    return `<text data-measured-feature="${esc(feature)}" data-measurement-kind="${kind}" x="${center.x}" y="${center.y + (19 + row * 16) / renderScale}">${formatObjectMeasurement(value, area)}</text>`;
  }).join('');
  return `<g data-object-measurements pointer-events="none" text-anchor="middle" font-size="${13 / renderScale}" fill="#000" stroke="#fff" stroke-width="${3 / renderScale}" stroke-linejoin="round" paint-order="stroke">${labels}</g>`;
}
function objectMeasurementMenuItem() {
  return {
    label: objectMeasurementLabel(),
    shortcut: shortcutLabel(settings(project).shortcuts.measureObjects),
    action: toggleObjectMeasurement,
  };
}
function measurementMarkup(projectPoint = null) {
  return [...completedMeasurements, ...(measurement ? [measurement] : [])]
    .map((item) => measurementItemMarkup(item, projectPoint)).join('');
}
function measurementItemMarkup(measurement, projectPoint = null) {
  if (!measurement) return '';
  const planet = isPlanet(project) ? project.extensions.planet : null;
  if (planet && planetUI?.isGlobe() && !projectPoint) return '';
  const projected = geo => projectPoint ? projectPoint(geo) : projectCoordinate(geo.longitude, geo.latitude, planet);
  const geoPoints = measurement.points;
  const geoHover = !measurement.finished && !measurement.closed ? measurement.hover : null;
  const points = planet ? geoPoints.map(projected) : geoPoints;
  const hover = geoHover && (planet ? projected(geoHover) : geoHover);
  if (points.some(p => !p)) return '';
  if (planet && !projectPoint && !['north', 'south'].includes(planet.editorProjection)) {
    const world = planetExtent(planet).width, center = view.x + view.w / 2;
    for (const p of [...points, ...(hover ? [hover] : [])]) p.x += world * Math.round((center - p.x) / world);
  }
  const pathPoints = hover ? [...points, hover] : points;
  if (!pathPoints.length) return '<g data-measurement="true" pointer-events="none"/>';
  const zoom = projectPoint ? 1 : scale();
  const path = pathPoints.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('') +
    (measurement.closed ? 'Z' : '');
  const segments = [];
  let total = 0;
  const allGeo = geoHover && hover ? [...geoPoints, geoHover] : geoPoints;
  const appendSegment = (a, b, start, end) => {
    const distance = planet ? groundFrame(start, planet).forward(end) : { x: b.x - a.x, y: b.y - a.y };
    const length = Math.hypot(distance.x, distance.y);
    if (length < 1e-9) return;
    segments.push({ a, b, from: total, to: total + length, length });
    total += length;
  };
  for (let i = 1; i < pathPoints.length; i++) appendSegment(pathPoints[i - 1], pathPoints[i], allGeo[i - 1], allGeo[i]);
  if (measurement.closed && points.length > 2) appendSegment(points.at(-1), points[0], allGeo.at(-1), allGeo[0]);
  const areaPoints = planet && measurement.closed ? geoPoints.map(groundFrame(geoPoints[0], planet).forward) : points;
  const area = measurement.closed ? Math.abs(areaPoints.reduce((sum, p, i) => {
    const next = areaPoints[(i + 1) % areaPoints.length];
    return sum + p.x * next.y - next.x * p.y;
  }, 0)) / 2 : 0;
  const label = (p, value) => `<text x="${p.x + 9 / zoom}" y="${p.y - 9 / zoom}" font-size="${12 / zoom}" fill="#143956" stroke="white" stroke-width="${3 / zoom}" paint-order="stroke">${value}</text>`;
  const nodes = points.map((p) =>
    `<circle cx="${p.x}" cy="${p.y}" r="${3 / zoom}" fill="white" stroke="#2366a0" stroke-width="${1.5 / zoom}"/>`).join('');
  const ticks = [];
  // Mileage marks are tied to the whole measurement, rather than restarted
  // for every segment. The minimum spacing is 1 km; zoom only controls how
  // many of those marks remain readable on screen.
  const screenLength = segments.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.y - a.y) * zoom, 0);
  const step = Math.max(1000, nice(Math.max(1000, total * 160 / Math.max(1, screenLength), total / 60)));
  const placedLabels = [pathPoints.at(-1)];
  for (let distance = step; distance < total - 1e-9 && ticks.length < 100; distance += step) {
    const segment = segments.find((item) => distance <= item.to + 1e-9);
    if (!segment) break;
    const t = (distance - segment.from) / segment.length,
      x = segment.a.x + (segment.b.x - segment.a.x) * t,
      y = segment.a.y + (segment.b.y - segment.a.y) * t,
      projectedLength = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y) || 1,
      nx = -(segment.b.y - segment.a.y) / projectedLength,
      ny = (segment.b.x - segment.a.x) / projectedLength,
      tx = x + nx * 8 / zoom,
      ty = y + ny * 8 / zoom,
      screenDistance = (a, b) => Math.hypot((a.x - b.x) * zoom, (a.y - b.y) * zoom);
    ticks.push(`<path d="M${x - nx * 4 / zoom},${y - ny * 4 / zoom}L${x + nx * 4 / zoom},${y + ny * 4 / zoom}" stroke="#2366a0" stroke-width="${1.5 / zoom}"/>`);
    if (placedLabels.every((previous) => screenDistance(previous, { x: tx, y: ty }) > 76)) {
      ticks.push(label({ x: tx, y: ty }, measurementText(distance)));
      placedLabels.push({ x: tx, y: ty });
    }
  }
  const summary = measurement.closed
    ? label(points.at(-1), `${measurementText(total)} · ${measurementText(area, true)}`)
    : pathPoints.length > 1
      ? label(pathPoints.at(-1), measurementText(total)) : '';
  return `<g data-measurement="true" pointer-events="none"><path d="${path}" fill="${measurement.closed ? '#2c82c922' : 'none'}" stroke="white" stroke-width="${5 / zoom}"/><path d="${path}" fill="none" stroke="#2366a0" stroke-width="${2 / zoom}"/>${ticks.join('')}${nodes}${summary}</g>`;
}
function refreshMeasurement() {
  $('overlay').querySelectorAll('[data-measurement]').forEach(node=>node.remove());
  $('overlay').insertAdjacentHTML('beforeend', measurementMarkup());
  $('overlay').cachedMarkup = null;
  if (planetUI?.isGlobe()) planetUI.refreshMeasurement();
  if (mobile) mobileDrawingBar?.update();
}
function addMeasurementPoint(q, projectPoint = null) {
  if (!measurement) return;
  if (measurement.finished) {
    completedMeasurements.push(measurement);
    measurement = { points: [], hover: null, closed: false, finished: false };
  }
  const points = measurement.points, planet = isPlanet(project) && project.extensions.planet;
  const first = points[0];
  let nearFirst = Infinity;
  if (points.length >= 3) {
    if (planet && projectPoint) {
      const start = projectPoint(first), end = projectPoint(q);
      if (start && end) nearFirst = measurementDistance(start, end);
    } else if (planet) {
      const start = projectCoordinate(first.longitude, first.latitude, planet);
      const end = projectCoordinate(longitudeNear(q.longitude, first.longitude), q.latitude, planet);
      nearFirst = measurementDistance(start, end) * scale();
    } else nearFirst = measurementDistance(q, first) * scale();
  }
  if (nearFirst <= 12) {
    measurement.closed = measurement.finished = true;
    measurement.hover = null;
  } else {
    points.push(q);
    measurement.hover = null;
  }
  refreshMeasurement();
}
function updateMobileMeasurement(at, commit) {
  if (tool !== 'measure' || !measurement) return;
  const event = at && { clientX: at.x, clientY: at.y };
  if (planetUI?.touchGlobeMeasurement(event, commit)) return;
  const point = event && coord(event);
  const value = point && (isPlanet(project) ? geographicCoordinate(point, project.extensions.planet) : point);
  if (commit && value) addMeasurementPoint(value);
  else {
    measurement.hover = value;
    refreshMeasurement();
  }
}
function toggleMeasurement() {
  if (tool === 'measure') return setTool('select');
  setTool('measure');
  measurement = { points: [], hover: null, closed: false, finished: false };
  render();
}
for (const type of ['pointerdown', 'pointerup'])
  map.addEventListener(type, (event) => {
    if (tool !== 'measure') return;
    if (event.button === 1) return;
    event.preventDefault(); event.stopImmediatePropagation();
  }, true);
map.addEventListener('pointermove', (event) => {
  if (event.buttons & 4 || drag?.type === 'pan') return;
  if (tool !== 'measure' || !measurement || measurement.finished) return;
  const q = coord(event);
  measurement.hover = isPlanet(project) ? geographicCoordinate(q, project.extensions.planet) : q;
  refreshMeasurement();
  event.stopImmediatePropagation();
}, true);
map.addEventListener('click', (event) => {
  if (tool !== 'measure') return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (event.detail > 1) return;
  const q = coord(event);
  addMeasurementPoint(isPlanet(project) ? geographicCoordinate(q, project.extensions.planet) : q);
}, true);
map.addEventListener('dblclick', (event) => {
  if (tool !== 'measure') return;
  event.preventDefault(); event.stopImmediatePropagation();
  measurement.finished = true;
  measurement.hover = null;
  refreshMeasurement();
}, true);
$('measureTool').onclick = toggleMeasurement;
window.addEventListener('keydown',event=>{
  if (tool !== 'measure' || !measurement || event.target.closest('input,textarea,select,dialog') ||
      ![settings(project).shortcuts.finish, settings(project).shortcuts.draw].some(key => matchesKey(event, key))) return;
  event.preventDefault();event.stopImmediatePropagation();measurement.finished=true;measurement.hover=null;refreshMeasurement();
},true);
function toggleOrthogonal() {
  orthogonalDrawing = !orthogonalDrawing;
  $('orthogonalTool').classList.toggle('active',orthogonalDrawing);
  $('orthogonalTool').setAttribute('aria-pressed',String(orthogonalDrawing));
  if (hover && ['line','polygon'].includes(tool)) hover = draftSnap(cursorWorld || hover);
  render();
  updateOperationHint();
}
$('orthogonalTool').onclick = toggleOrthogonal;
function sourceFeature() {
  if (!category(active)) active = 'street';
  return (
    featureById(continuing?.id) || {
      category: active,
      geometry: category(active).geometry,
      level: defaultLevel(active),
      style: project.defaults?.[active]?.style || {},
      extensions: drawingSmartRoadEnabled(project,active) ? {smartRoad:{enabled:true}} : {},
    }
  );
}
function nearestOrthogonalGuide(q) {
  if (!q || !['line', 'polygon'].includes(tool)) return null;
  const tolerance = 18 / scale();
  const radius = tolerance + 32 / scale();
  const box = { x: q.x - radius, y: q.y - radius, x2: q.x + radius, y2: q.y + radius };
  const candidates = tileCache.querySource(project, revision, zoomLevels.layoutScale, box, visible)
    .filter((feature) => ['line', 'polygon'].includes(feature.geometry) && !feature.extensions?.svgSource);
  return findOrthogonalGuide(project, q, tolerance, candidates, draft);
}
let lastPointPlacement = null;
function pointPlacement(q) {
  if ($('snapSmart').checked && isLabelCategoryId(active)) return { x: q.x, y: q.y };
  const config = settings(project);
  if (!$('snap').checked || modifierDown(config.drawSnapModifier)) return { x: q.x, y: q.y };
  const key = [revision, active, scale(), config.snapEdge, $('snapRadius').value,
    $('snapSameLayer').checked, $('snapNodesOnly').checked, $('snapSameLevel').checked, $('snapSmart').checked].join(':');
  if (lastPointPlacement?.key === key && lastPointPlacement.x === q.x && lastPointPlacement.y === q.y)
    return lastPointPlacement.point;
  const point = snap(q);
  lastPointPlacement = { key, x: q.x, y: q.y, point };
  return point;
}
function draftSnap(q) {
  if (tool === 'point') return pointPlacement(q);
  if (!orthogonalDrawing && draft.length && modifierDown(settings(project).directionModifier)) q = constrainDirection(draft.at(-1), q);
  if (modifierDown(settings(project).drawSnapModifier)) return q;
  if (orthogonalDrawing && ['line','polygon'].includes(tool)) {
    const vertices=orthogonalVertices();
    const constrained = orthogonalSnap(vertices,q,12/scale(),orthogonalReference,orthogonalDistance);
    const target = snap(constrained);
    const adjusted = orthogonalSnap(vertices,target,12/scale(),orthogonalReference,orthogonalDistance);
    // Never retain a target node/attachment after projecting away from it.
    q = Math.hypot(adjusted.x-target.x,adjusted.y-target.y)<1e-7 ? target : adjusted;
  }
  if (['line', 'polygon'].includes(tool) && draft.length) {
    const f = featureById(continuing?.id),
      first = f ? project.nodes[f.nodes[continuing.atStart ? f.nodes.length - 1 : 0]] : draft[0];
    if (Math.hypot(q.x - first.x, q.y - first.y) < 12 / scale()) return { ...first, kind: 'draft-start' };
  }
  return orthogonalDrawing && ['line','polygon'].includes(tool) ? q : snap(q);
}
function orthogonalVertices(points=draft) {
  const f=featureById(continuing?.id);
  if(!f)return points;
  const previous=(continuing.atStart?[...f.nodes].reverse():f.nodes).map(id=>project.nodes[id]).filter(Boolean);
  return [...previous,...points.slice(1)];
}
function mobileImageReference() {
  if (!referenceSelection) return null;
  return isPlanet(project) && !planetUI?.isEditing()
    ? planetAtlas(project).references[referenceSelection]
    : project.references.find(item => item.id === referenceSelection);
}
function mobileImageLocked(ref) {
  return isPlanet(project) && !planetUI?.isEditing() ? planetBasemapLocked(project, ref) : referenceLocked(project, ref);
}
async function transferMobileImage(action) {
  const ref = mobileImageReference();
  if (!ref || (action === 'cut' && mobileImageLocked(ref))) return;
  const geographic = isPlanet(project) && !planetUI?.isEditing();
  nodeClipboard = { format: 'ofmp-image-clipboard', reference: structuredClone(ref), geographic };
  mobileClipboardHasEngineeringGuides = false;
  if (action === 'cut') {
    if (geographic) planetUI.removeReference(ref.id);
    else chooseLayer(referenceLayerKey(ref.id), 'remove');
  }
  notify(action === 'cut' ? '已剪切' : '已复制');
}
async function nodeClipboardAction(action, inPlace = false) {
  try {
    if (action === 'v') {
      let clip = nodeClipboard;
      if (window.desktop?.readClipboard && !(mobile && nodeClipboard?.format === 'ofmp-image-clipboard')) {
        const text = await window.desktop.readClipboard();
        try {
          clip = JSON.parse(text);
        } catch {
          if (text) clip = null;
        }
      }
      if (!clip) {
        if (await pasteImage()) return;
        throw Error('剪贴板中没有可粘贴的对象');
      }
      if (clip.format === 'ofmp-image-clipboard') {
        const geographic = isPlanet(project) && !planetUI?.isEditing();
        if (geographic !== clip.geographic) throw Error('请在相同地图模式下粘贴此图片');
        const ref = structuredClone(clip.reference);
        ref.id = uid();
        delete ref.sourceReferenceId;
        if (!inPlace && !geographic && !ref.projectionMesh) { ref.x += 20 / scale(); ref.y += 20 / scale(); }
        edit(() => {
          if (geographic) insertPlanetReference(project, ref);
          else project.references.push(ref);
        }, '粘贴图片');
        if (geographic) { planetUI.invalidateLayers(); planetUI.selectReference(ref.id); }
        else selectReference(ref.id);
        return;
      }
      const origin = clip.points?.[0] || Object.values(clip.nodes || {})[0];
      if (!origin) throw Error('剪贴板数据无效');
      const at = inPlace ? origin : cursorWorld || { x: origin.x + 20 / scale(), y: origin.y + 20 / scale() },
        offset = { x: at.x - origin.x, y: at.y - origin.y };
      edit(() => {
        const target =
          (!settings(project).allowCopyToSVG && active.startsWith('svg_')) ||
          (!settings(project).allowCopyToSVG && category(active)?.group === '底图')
            ? lastEditableCategory
            : active;
        if (target !== active) notify('SVG 或底图图层不可编辑，已粘贴到上一次编辑图层');
        const copies = clip.format === 'ofmp-object-clipboard'
          ? pasteObjects(project, clip, offset, { target })
          : transferObjects(project, [pasteNodes(project, clip, offset)], target, { preserveAttributes: true });
        validateProject(project);
        selected = copies.map((f) => f.id);
        selectedRelations = [];
        markNodes(null, []);
      });
      return;
    }
    const f = featureById(nodeOwner) || featureById(selected[0]),
      pathNodes = f && ['line', 'polygon'].includes(f.geometry),
      nodes = pathNodes && nodeOwner === f.id && nodeSet.size && [...nodeSet].every((id) => allNodes(f).includes(id));
    if (pathNodes && nodeSet.size && !nodes && action !== 'v') {
      notify('跨多个对象的节点目前只能批量删除，请一次选择一条线的节点后复制');
      return;
    }
    const copyRelationIds = selectedRelations.filter((id) => {
      const relation = (project.relations || []).find((item) => item.id === id);
      return relation?.type === 'multipolygon' || read(relation, freeTag('type')) === 'multipolygon';
    });
    if (!nodes && !selected.length && selectedRelations.length && !copyRelationIds.length) {
      notify('目前只支持复合面关系复制');
      return;
    }
    const clip = nodes
      ? copyNodes(project, f, [...nodeSet])
      : copyObjects(project, selected, { relationIds: copyRelationIds });
    if (action === 'x') {
      // Ctrl+X/Ctrl+V is the explicit escape hatch from an intelligent road.
      // The pasted result must be an ordinary path with no parent identity.
      if (clip.format === 'ofmp-object-clipboard')
        for (const copied of clip.features) {
          if (!smartMemberPart(copied)) continue;
          delete copied.extensions.smartPart;
          delete copied.extensions.detachedFrom;
        }
      const ok = edit(() => {
        if (nodes) {
          deleteNodes(project, f, [...nodeSet], nodeOwnerFeatures, smartMemberContext(f));
          const live = new Set(project.features.map((feature) => feature.id));
          selected = selected.filter((id) => live.has(id));
        } else removeSelectedObjects();
        markNodes(null, []);
      });
      if (!ok) return;
    }
    nodeClipboard = clip;
    mobileClipboardHasEngineeringGuides = false;
    await window.desktop?.writeClipboard?.(JSON.stringify(clip));
    notify(action === 'x' ? '已剪切' : '已复制');
  } catch (error) {
    notify(error.message);
  }
}
function pickSpan(q) {
  const f = hit(q);
  selectedSpan = f ? structureHitAt(f, q, Math.max(12 / scale(), lineWidth(project, f, scale()) / 2)) : null;
  if (!selectedSpan) {
    setTool('select');
    return;
  }
  selected = [f.id];
  markNodes(null, []);
  render();
  panels();
  focusStructureLevelPrompt();
}
function focusStructureLevelPrompt() {
  positionStructureLevelPrompt();
}
function snap(q, source = sourceFeature(), excludeNode = null, engineeringGuides = null, physicalProbe = false) {
  return withStyleResolutionCache(()=>snapPoint(q,source,excludeNode,engineeringGuides,physicalProbe));
}
function snapPoint(q, source, excludeNode, engineeringGuides, physicalProbe) {
  const smart = $('snapSmart').checked;
  if (smart && isLabelFeature(source)) return { x: q.x, y: q.y };
  const tolerance = Math.max(2, Math.min(40, +$('snapRadius').value || 12)) / scale(),
    config = {
      enabled: $('snap').checked && !modifierDown(settings(project).drawSnapModifier),
      tolerance,
      sameLayer: $('snapSameLayer').checked,
      nodesOnly: $('snapNodesOnly').checked,
      sameLevel: $('snapSameLevel').checked,
      smart,
      source,
      filter: (g) =>
        editable(g) &&
        ((!source.pickerPreview && !['line', 'polygon'].includes(tool)) ||
          source.geometry !== 'line' ||
          compatibleSnap(source, g, { smart })),
      excludeNode,
      indexRevision: contentRevision,
    };
  // Do not build a tile view or a derived smart-road scene when snapping is
  // disabled.  Node dragging used to pay that cost on every pointermove even
  // though the result was immediately ignored.
  if (!config.enabled) return { x: q.x, y: q.y };
  if (!physicalProbe) {
    const saved = !!source.id && source.extensions?.smartRoad?.enabled;
    const creating = !excludeNode && ['line', 'polygon'].includes(tool) && !continuing && drawingSmartRoadEnabled(project, source.category);
    if (saved || creating) {
      let points = excludeNode ? source.nodes.map(id=>project.nodes[id]) : [...draft, q];
      if (saved && continuing && !excludeNode) {
        const existing=source.nodes.map(id=>project.nodes[id]);
        points=continuing.atStart ? [...points.slice(1).reverse(),...existing] : [...existing,...points.slice(1)];
      }
      const index = excludeNode ? source.nodes.indexOf(excludeNode) : saved && continuing?.atStart ? 0 : points.length-1;
      const smartSource = saved ? source : { ...source, id:'drawing:smart-source', extensions:{...source.extensions,
        smartRoad:drawingRoadProfile(project, source.category,
          project.defaults?.[source.category]?.style?.widthM ?? project.styles?.[source.category]?.widthM ?? category(source.category)?.widthM) } };
      const snapped = smartRoadNodeSnap(project, excludeNode ? smartSource : {...smartSource,nodes:[]}, points, index, q,
        (point,member)=>snap(point,member,excludeNode,engineeringGuides,true),
        {tolerance, members:saved ? smartReflowContext(source)?.children || project.features : []});
      if (snapped) { snapHit=snapped; return snapped; }
    }
  }
  if (source.engineeringCenter) {
    // A circle centre is a geometric construction point. It can use visible
    // guide-line bisectors, but road and rail centre/edge snaps would pull it
    // away from the intended symmetry axis.
    return config.enabled && settings(project).engineeringBisectorSnapping ? engineeringBisectorSnap(engineeringGuides || [], q,
      tolerance, view) || q : q;
  }
  // Smart roads render several actual carriageway, frontage and connector
  // paths. Snapping their invisible design centreline makes a new road look
  // attached while actually landing in the median, so query the derived
  // scene used for painting instead. Synthetic child nodes deliberately do
  // not share topology on commit; their exact visual coordinate is retained.
  // The source geometry used for snapping is immutable during one drag
  // gesture. `revision` changes for every paint invalidation, so using it
  // here rebuilt the source tile on every pointermove. Keep a gesture-local
  // snapshot revision during a drag. Outside a drag, source queries and the
  // renderer must use the same scene revision: after many pointer moves the
  // content counter is different, and alternating them rebuilt the complete
  // source tree on every later click despite no geometry change.
  const snapRevision = window.__ofmpPerformanceLegacySourceRevision
    ? revision
    : drag?.snapRevision ?? revision;
  const snapSource = drag?.snapRevision != null && !window.__ofmpPerformanceLegacySourceRevision
    ? { project, key: `drag:${drag.snapRevision}` }
    : tileCache.sourceView(
      project, snapRevision, zoomLevels.layoutScale,
      { x: q.x - tolerance, y: q.y - tolerance, w: tolerance * 2, h: tolerance * 2 },
      visible,
    );
  const sourceFeature = snapSource.project === project ? source :
    snapSource.project.features.find((feature) => feature.id === source?.id) || source;
  const waterSnap = config.smart && category(sourceFeature.category)?.group === '水系';
  const hasSmartRoad = !!sourceFeature?.extensions?.smartRoad?.enabled ||
    (!waterSnap && snapSource.project.features.some((feature) => feature.extensions?.smartRoad?.enabled));
  // Ordinary roads do not need a derived smart-road scene. Building one on
  // every pointermove was the dominant cost of dragging a normal node/line.
  if (!hasSmartRoad) {
    const mode = settings(project).snapEdge;
    const fastConfig = { ...config, source: sourceFeature, indexRevision: contentRevision };
    if (drag?.type === 'node' && sourceFeature.geometry === 'polygon' &&
        snapSource.project === project && tileCache.sourceIndex && tileCache.sourceProject === project) {
      fastConfig.candidates = dragSnapCandidates(q, tolerance);
    }
    if (physicalProbe) fastConfig.endpointsOnly = true;
    return (!physicalProbe && edgeSnap(snapSource.project, q, sourceFeature, fastConfig, mode, scale())) ||
      findSnap(snapSource.project, q, fastConfig);
  }
  const scene = deriveSmartProject(snapSource.project, `${contentRevision}:${snapSource.key}`),
    actualPath = (f) => !f.extensions?.smartPart || ['main', 'side', 'connector'].includes(f.extensions.smartPart.role),
    ownPathHasMovingNode = !excludeNode || scene.features.find((f) => f.id === source.id)?.nodes.includes(excludeNode),
    sceneConfig = {
      ...config,
      endpointsOnly: physicalProbe,
      filter: (f) => actualPath(f) && (f.id !== source.id || ownPathHasMovingNode) &&
        !isOwnSmartSnapPath(f, source, excludeNode) && config.filter(f),
    },
    normal = findSnap(scene, q, sceneConfig),
    mode = settings(project).snapEdge;
  const attachment = (point) => {
    const target = scene.features.find((feature) => feature.id === point?.targetId);
    if(target?.geometry==='line') point={...point,targetPath:target.nodes.map(id=>scene.nodes[id]).filter(Boolean).map(q=>({x:q.x,y:q.y}))};
    const part = target?.extensions?.smartPart;
    if (!part?.parent || !part.band || !['main', 'side'].includes(part.role)) return point;
    const path = target.nodes.map((id) => scene.nodes[id]).filter(Boolean);
    const hit = path.length > 1 ? nearestOnPoints(path, point) : null;
    if (!hit) return point;
    const from = part.sourceFrom ?? 0;
    const to = part.sourceTo ?? 1;
    return {
      ...point,
      smartAttachment: {
        parent: part.parent,
        band: part.band,
        fraction: from + (to - from) * hit.fraction,
      },
    };
  };
  const picked = attachment((!physicalProbe && edgeSnap(scene, q, source, sceneConfig, mode, scale())) || normal);
  return picked;
}
const noDragSnapCandidates = [];
function dragSnapCandidates(q, tolerance) {
  const moving = drag?.type === 'objects' ? drag.work?.objectIds : null;
  if (moving?.size === project.features.length) return noDragSnapCandidates;
  const cell = Math.max(tolerance, 1 / scale()),
    column = Math.floor(q.x / cell), row = Math.floor(q.y / cell),
    key = `${column}:${row}`;
  if (drag?.candidateCache?.has(key)) return drag.candidateCache.get(key);
  const radius = tolerance + 100 / scale();
  const sourceRevision = window.__ofmpPerformanceLegacySourceRevision
    ? revision
    : drag?.snapRevision ?? revision;
  const box = { x: column * cell - radius, y: row * cell - radius,
    x2: (column + 1) * cell + radius, y2: (row + 1) * cell + radius };
  const eligible = moving ? (feature) => !moving.has(feature.id) && visible(feature) : visible;
  const result = drag?.snapRevision != null && !window.__ofmpPerformanceLegacySourceRevision && tileCache.sourceIndex
    ? tileCache.sourceCandidates(box).filter(eligible)
    : tileCache.querySource(project, sourceRevision, zoomLevels.layoutScale, box, eligible);
  // Candidate geometry stays unchanged during one gesture.  Reusing a small
  // quantized cache removes repeated spatial-index queries at high pointermove
  // rates while still refreshing as the cursor crosses a snap-radius cell.
  if (drag) {
    drag.candidateCache ||= new Map();
    const capacity = moving?.size >= 128 ? 1024 : 96;
    if (drag.candidateCache.size >= capacity) drag.candidateCache.delete(drag.candidateCache.keys().next().value);
    drag.candidateCache.set(key, result);
  }
  return result;
}
function segmentNear(q, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  const p = { x: a.x + dx * t, y: a.y + dy * t };
  return { ...p, d: Math.hypot(q.x - p.x, q.y - p.y) };
}
function renderedLabelCenter(feature) {
  const label = renderedLabels($('scene'), feature.id)[0];
  if (!label?.hasAttribute('x') || !label.hasAttribute('y')) return null;
  return { x: Number(label.getAttribute('x')), y: Number(label.getAttribute('y')) };
}
function labelBoundsHit(feature, q) {
  if (!isLabelFeature(feature) || !feature.nodes?.length) return false;
  if(!hasRenderedLabel($('scene'),feature.id))return false;
  const point = project.nodes[feature.nodes[0]];
  if (!point) return false;
  const effectiveScale=styleLayoutScale(project,scale(),zoomLevels.layoutScale,revision);
  if(!labelVisibleAtZoom(project,feature,osmZoom(effectiveScale),effectiveScale))return false;
  const metrics = labelMetrics(feature, scale(), resolvedTextStyle(project, feature, osmZoom(effectiveScale))),
    style = metrics.style,
    width = metrics.width,
    height = metrics.height,
    center = renderedLabelCenter(feature) || { x: point.x, y: point.y + (Number(style?.offsetPx) || 0) / scale() },
    angle = (Number(style?.angle) || 0) * Math.PI / 180;
  const dx = q.x - center.x, dy = q.y - center.y;
  const localX = dx * Math.cos(angle) + dy * Math.sin(angle);
  const localY = -dx * Math.sin(angle) + dy * Math.cos(angle);
  const pad = 5 / scale();
  return Math.abs(localX) <= width / 2 + pad && Math.abs(localY) <= height / 2 + pad;
}
function renderedTextHit(node, x, y, padding = 5) {
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height || x < rect.left - padding || x > rect.right + padding ||
      y < rect.top - padding || y > rect.bottom + padding) return false;
  const matrix = node.getScreenCTM();
  if (!matrix || Math.abs(matrix.b) + Math.abs(matrix.c) < 1e-6) return true;
  const box = node.getBBox(), local = new DOMPoint(x, y).matrixTransform(matrix.inverse());
  const px = padding / Math.hypot(matrix.a, matrix.b), py = padding / Math.hypot(matrix.c, matrix.d);
  return local.x >= box.x - px && local.x <= box.x + box.width + px &&
    local.y >= box.y - py && local.y <= box.y + box.height + py;
}
// A smart-road source is an invisible centreline, while bridge/tunnel paint
// is carried by its generated members.  Resolve a structural hit on the
// painted member back to the source feature and the same persisted span ID.
function structureHitAt(feature, q, tolerance) {
  const direct = spanAt(project, feature, q, tolerance);
  if (direct || !feature?.extensions?.smartRoad?.enabled) return direct;
  const scene = deriveSmartProject(project, `${contentRevision}:structure-hit`);
  for (const child of scene.features) {
    const part = child.extensions?.smartPart;
    if (part?.parent !== feature.id || child.geometry !== 'line' || !child.spans?.length) continue;
    const points = child.nodes.map((id) => scene.nodes[id]).filter(Boolean);
    const nearest = points.length > 1 ? nearestOnPoints(points, q) : null;
    if (!nearest || nearest.d > tolerance) continue;
    const hit = spanAt(scene, child, q, tolerance);
    if (hit) return { ...hit, featureId: feature.id };
  }
  return null;
}
function editingPlatformAxis(feature) {
  return railwayUI?.isActive() && railwayUI.mode() === 'platform' && ['select', 'box'].includes(tool) ? platformAxis(feature) : null;
}
function selectionGroup(feature, layer) {
  return category(editingPlatformAxis(feature) ? 'rail' : layer)?.group;
}
function hit(q, preferSelected = false, smartCenterMode = 'all') {
  // Keep the public helper's historical three-argument shape. The optional
  // fourth flag is read from arguments so right-click selection can still
  // prefer an already-selected object without changing callers or tests that
  // inspect this helper declaration.
  const selectedFirst = arguments[3] === true;
  return withStyleResolutionCache(()=>hitFeature(q,preferSelected,smartCenterMode,selectedFirst));
}
function hitFeature(q, preferSelected, smartCenterMode = 'all', selectedFirst = false) {
  const effectiveScale=styleLayoutScale(project,scale(),zoomLevels.layoutScale,revision);
  const paintZoom = osmZoom(scale()), paintContext = editorPaintOptions();
  const compare = preparedPaintOrder(project, paintZoom, paintContext);
  const screen = cameraScreenRect || map.getBoundingClientRect();
  const labelX = screen.left + (q.x - view.x) * scale();
  const labelY = screen.top + (q.y - view.y) * scale();
  const x = labelX, y = labelY;
  const radius = Math.max(14 / scale(), 7 / scale()),
    box = { x: q.x - radius, y: q.y - radius, x2: q.x + radius, y2: q.y + radius },
    labelRadius = Math.max(radius, 320 / scale()),
    labelBox = { x: q.x - labelRadius, y: q.y - labelRadius, x2: q.x + labelRadius, y2: q.y + labelRadius },
    nearbyLabels = tileCache.querySource(project, revision, effectiveScale, labelBox, visible),
    candidates = [...tileCache.querySource(project, revision, effectiveScale, box, visible),
      ...nearbyLabels.filter(isLabelFeature)],
    ranked = [...new Map(candidates.map((f) => [f.id, f])).values()]
      .filter((f) => editable(f))
      .map((f) => ({ f, grade: { ...f, ...gradeAt(project, f, q) } }))
      .sort(
        (a, b) =>
          // The renderer paints ascending bands; a positive reversed
          // comparison places the higher painted band first in this list.
          compare(b.grade, a.grade) ||
          category(b.f.category).order - category(a.f.category).order ||
          roadPaintOrder(b.f, a.f) ||
          lineWidth(project, b.f, scale()) - lineWidth(project, a.f, scale()) ||
          tileCache.sourcePaintOrder.get(b.f.id) - tileCache.sourcePaintOrder.get(a.f.id),
      ),
    list = ranked.map(({ f }) => f),
    waterLayout = waterSurfaceLayout(project, list, osmZoom(effectiveScale), { forHit: true });
  let surfaceCandidates;
  const surfaceChoice=feature=>{
    if (feature.geometry !== 'polygon') return feature;
    surfaceCandidates ??= list.filter(item => item.geometry === 'polygon' &&
      geometryPaintedAtZoom(project, item, osmZoom(effectiveScale)));
    const side = sharedSurfaceSide(project, feature, surfaceCandidates, q, 12 / scale(), waterLayout);
    if (side !== feature || !outlineOnlySurface(project, feature)) return side;
    return preferContainingSurface(project, surfaceCandidates.filter(item => outlineOnlySurface(project, item) &&
      surfaceBoundaryHit(project, item, q, 12 / scale(), waterLayout)), q, waterLayout) || feature;
  };
  const paintedElements = document.elementsFromPoint(x, y);
  // Platform controls are painted in the editor overlay above the map. Use
  // their actual SVG hit regions, including the axis stroke's touch padding.
  for (const element of paintedElements) {
    const id = element.closest('[data-platform-overlay] [data-platform-id]')?.dataset.platformId;
    const platform = id && featureById(id);
    if (platform && editable(platform) && editingPlatformAxis(platform)) return platform;
  }
  const scene = $('scene'), z = osmZoom(effectiveScale);
  const textOnlyPoints = nearbyLabels.filter((f) => f.geometry === 'point' && !isLabelFeature(f) &&
    (f.name || read(f, REF)) && editable(f) && labelVisibleAtZoom(project, f, z, effectiveScale) && !geometryPaintedAtZoom(project, f, z));
  if (textOnlyPoints.length) {
    let best = null;
    for (const feature of textOnlyPoints) for (const node of renderedLabels(scene, feature.id)) {
      if (!renderedTextHit(node, x, y)) continue;
      if (!best || (best.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) best = { feature, node };
    }
    if (best) {
      // A text box supplies padding around the glyph. An actual text element
      // painted above it still takes precedence where the two overlap.
      const top = paintedElements.map((element) => element.closest('[data-label]')).find((node) => node && scene.contains(node));
      const above = top && (best.node.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_FOLLOWING);
      const feature = above && featureById(top.dataset.label);
      if (!feature || !editable(feature)) return best.feature;
      return feature;
    }
  }
  const paintedAreaIcon = paintedElements.find(el => $('scene').contains(el) && el.closest('[data-id],[data-label]'))?.closest('[data-area-icon]')?.dataset.areaIcon;
  if (selectedFirst) {
    for (const id of [...selected].reverse()) {
      const feature = featureById(id);
      if (!feature || !editable(feature) || !geometryPaintedAtZoom(project, feature, osmZoom(effectiveScale))) continue;
      if (isLabelFeature(feature) && paintClass(feature, project, osmZoom(effectiveScale)) === 'marker' && labelBoundsHit(feature, q)) return feature;
      if (feature.geometry === 'point') {
        const point = project.nodes[feature.nodes[0]];
        if (point && Math.hypot(point.x - q.x, point.y - q.y) < 14 / scale()) return feature;
      } else if (feature.geometry === 'polygon') {
        if (paintedAreaIcon === feature.id) return feature;
        if (surfaceBoundaryHit(project, feature, q, 12 / scale(), waterLayout)) return surfaceChoice(feature);
      } else if (nearestOnLine(feature, q)?.d < Math.max(7 / scale(), lineWidth(project, feature, scale()) / 2)) return feature;
    }
  }
  // A selected object owns the pointer before decoration does. Place names
  // remain the highest-priority *unselected* hit, while a selected path can
  // still be dragged when text is painted over it.
  if (preferSelected) {
    const selectedHit = selected.map(featureById).find((f) => {
      if (!f || !editable(f)) return false;
      if (isLabelFeature(f)&&paintClass(f,project,osmZoom(effectiveScale))==='marker') return labelBoundsHit(f, q);
      // Paths and areas do not get an unconditional selected-object pass:
      // the painted SVG object at this pixel owns the click. Otherwise a
      // previously selected road can swallow a visually higher rail/bridge
      // at an overlap. Geometry remains the fallback below when no painted
      // object is present.
      return false;
    });
    if (selectedHit) return selectedHit;
  }
  // The SVG glyph is narrower than the editable text box. Resolve the whole
  // rendered label bounds before falling through to the canvas, so a double
  // click on either side of a name edits that name instead of starting a new
  // point behind it.
  const labelBoxHit = list
    .filter((f) => isLabelFeature(f) && paintClass(f,project,osmZoom(effectiveScale))==='marker' && labelBoundsHit(f, q))
    .sort((a, b) => {
      const zoom = osmZoom(effectiveScale);
      return (resolvedTextStyle(project, b, zoom).priority ?? defaultPriority(b, project)) -
        (resolvedTextStyle(project, a, zoom).priority ?? defaultPriority(a, project));
    })[0];
  if (labelBoxHit) return labelBoxHit;
  // Screen text elements are resolved before geometry so hit priority follows the visible renderer.
  for (const element of paintedElements) {
    const id = element.closest('[data-label]')?.dataset.label;
    const label = id && featureById(id);
    if (label && (!isLabelFeature(label)||paintClass(label,project,osmZoom(effectiveScale))==='marker') && editable(label)&&labelVisibleAtZoom(project,label,osmZoom(effectiveScale),effectiveScale)) return label;
  }
  // A plain click keeps the smart centreline's priority within its layer,
  // even when the centreline is in the gap between its visible carriageways.
  const sameLayerSmartCentre = smartCenterMode === 'same-layer'
    ? list.find((f) => f.extensions?.smartRoad?.enabled && f.geometry === 'line' &&
      geometryPaintedAtZoom(project, f, z) && (nearestOnLine(f, q)?.d ?? Infinity) < 12 / scale())
    : null;
  const geometryHit = (f) => {
    const inlineText = isLabelFeature(f) && paintClass(f, project, z) !== 'marker';
    if (isLabelFeature(f) && !inlineText || editingPlatformAxis(f)) return null;
    if (inlineText) return labelVisibleAtZoom(project, f, z, effectiveScale) && labelBoundsHit(f, q) ? f : null;
    if (!geometryPaintedAtZoom(project, f, z)) return null;
    if (f.extensions?.smartRoad?.enabled) return f === sameLayerSmartCentre ? f : null;
    if (f.geometry === 'point') {
      const point = project.nodes[f.nodes[0]];
      return point && Math.hypot(point.x - q.x, point.y - q.y) < 14 / scale() && !hasSuppressedIcon(scene, f.id) ? f : null;
    }
    if (f.geometry === 'polygon') {
      if (paintedAreaIcon === f.id) return f;
      return surfaceBoundaryHit(project, f, q, 12 / scale(), waterLayout) ? surfaceChoice(f) : null;
    }
    if (f.geometry === 'line' && nearestOnLine(f, q)?.d < Math.max(7 / scale(), lineWidth(project, f, scale()) / 2))
      return sameLayerSmartCentre?.category === f.category ? sameLayerSmartCentre : f;
    return null;
  };
  // Text is already resolved. Only geometry that actually paints above the
  // point-icon plane gets the next hit; icon padding keeps its usual priority.
  let geometryIndex = 0;
  for (; geometryIndex < ranked.length; geometryIndex++) {
    const { f, grade } = ranked[geometryIndex];
    if (paintBand(grade, project, paintZoom, paintContext) <= POINT_ICON_PAINT_BAND) break;
    const match = geometryHit(f);
    if (match) return match;
  }
  for (const f of list) {
    if (f.geometry !== 'point' || paintClass(f,project,osmZoom(effectiveScale))!=='marker' || !editable(f) || !geometryPaintedAtZoom(project,f,osmZoom(effectiveScale))) continue;
    const point = project.nodes[f.nodes[0]];
    if (point && Math.hypot(point.x - q.x, point.y - q.y) < 14 / scale() && !hasSuppressedIcon(scene, f.id)) return f;
  }
  // Area-owned icons share the marker overlay; their owning polygon may be
  // below a building even though the icon itself is visibly above it.
  for(const element of [...$('scene').querySelectorAll('[data-area-icon]')].reverse()) {
    const f=featureById(element.dataset.areaIcon),r=element.getBoundingClientRect();
    if(f&&editable(f)&&x>=r.left-3&&x<=r.right+3&&y>=r.top-3&&y<=r.bottom+3)return f;
  }
  // Drag and context gestures keep their established centreline ownership.
  if (smartCenterMode === 'all') for (const f of list) {
    if (!f.extensions?.smartRoad?.enabled || f.geometry !== 'line' || !editable(f) || !geometryPaintedAtZoom(project,f,osmZoom(effectiveScale))) continue;
    const centre = nearestOnLine(f, q);
    if (centre && centre.d < Math.max(12 / scale(), 2 / scale())) return f;
  }
  // For overlapping paths, resolve every geometrically hit candidate using
  // the same paint ordering as the renderer. DOM order alone is insufficient
  // for grouped SVG road/rail markup because a casing path can appear before
  // the higher-level transport surface in the hit stack.
  for (; geometryIndex < list.length; geometryIndex++) {
    const match = geometryHit(list[geometryIndex]);
    if (match) return match;
  }
  // The screen-level text pass above is authoritative; rejected labels must not steal clicks.
  for (const element of paintedElements) {
    if (!$('scene').contains(element)) continue;
    const painted = element.closest('[data-id],[data-casing]');
    const id = painted?.dataset.id || painted?.dataset.casing;
    let feature = featureById(id);
    // Smart-road carriageways are derived scene features and therefore do not
    // exist in the persisted project. Resolve their parent before falling
    // back to the narrow centreline hit test used by ordinary paths.
    if (!feature) {
      const smartId = element.closest('[data-smart-child]')?.dataset.smartChild;
      if (smartId) {
        const child = deriveSmartProject(project, `${contentRevision}:hit`).features.find((item) => item.id === smartId),
          parentId = child?.extensions?.smartPart?.parent;
        feature = parentId ? featureById(parentId) : null;
      }
    }
    if (!feature || !editable(feature) || editingPlatformAxis(feature) || !geometryPaintedAtZoom(project,feature,osmZoom(effectiveScale)) ||
      !surfaceBoundaryHit(project, feature, q, 12 / scale(), waterLayout)) continue;
    if (sameLayerSmartCentre && feature.category === sameLayerSmartCentre.category) return sameLayerSmartCentre;
    return surfaceChoice(feature);
  }
  // A previously selected wide path may lie inside the hit tolerance of a
  // neighbouring carriageway. Honour the object actually painted below the
  // pointer first; selection stickiness is only a fallback for unpainted
  // geometry, such as a selected path hidden under another surface.
  if (preferSelected) {
    for (const id of selected) {
      const f = featureById(id);
      if (!f || !editable(f) || editingPlatformAxis(f) || !['line', 'polygon'].includes(f.geometry) || !geometryPaintedAtZoom(project,f,osmZoom(effectiveScale))) continue;
      if (nearestOnLine(f, q)?.d < Math.max(7 / scale(), lineWidth(project, f, scale()) / 2)) return surfaceChoice(f);
    }
  }
  for (const f of list) {
    if (f.extensions?.smartRoad?.enabled || editingPlatformAxis(f)) continue;
    const pts = f.nodes.map((id) => project.nodes[id]);
    if (f.extensions?.svgSource && f.extensions?.svgTextBox) {
      const point = pts[0],
        b = f.extensions.svgTextBox;
      if (point && q.x >= point.x + b.x && q.x <= point.x + b.x2 && q.y >= point.y + b.y && q.y <= point.y + b.y2)
        return f;
    }
    if(!geometryPaintedAtZoom(project,f,osmZoom(effectiveScale)))continue;
    if (f.geometry === 'point' && Math.hypot(pts[0].x - q.x, pts[0].y - q.y) < 14 / scale()) return f;
    if (f.geometry === 'polygon') {
      if (surfaceBoundaryHit(project, f, q, 12 / scale(), waterLayout)) return surfaceChoice(f);
    } else if (nearestOnLine(f, q)?.d < Math.max(7 / scale(), lineWidth(project, f, scale()) / 2)) return f;
  }
  return null;
}

// A smart road member is painted as an offset carriageway, while its SVG
// data-id intentionally points at the persisted centreline.  Resolve that
// visual member before the ordinary hit test when a line-insertion gesture
// starts on its edge.  Without this step the centreline tolerance can miss
// the pointer and the later object-move branch wins instead.
function smartVisualHitAt(q, event, edgeOnly = false) {
  const childId = event?.target?.closest?.('[data-smart-child]')?.dataset.smartChild,
    selectedSmart = selected.some((id) => featureById(id)?.extensions?.smartRoad?.enabled);
  // Ordinary roads should never pay the cost of deriving a smart scene on
  // every pointerdown.  A missing wrapper only needs the geometric fallback
  // when the source itself is selected; rendered smart members already carry
  // their child id on the event target.
  // SVG hit targets are not guaranteed to retain the generated member
  // wrapper (especially after a low-zoom tile rebuild).  Fall back to the
  // same cached scene geometry even when the source is not selected; the
  // ordinary line gesture must be decided from the painted stroke before
  // object selection gets a chance to claim it.
  const scene = deriveSmartProject(project, `${contentRevision}:smart-gesture-hit`);
  let child = childId ? scene.features.find((item) => item.id === childId) : null;
  // A casing path can receive the pointer while its smart-member wrapper is
  // absent from the hit-test target. Resolve the painted member geometrically
  // as well; otherwise the persisted centreline wins every click and a main
  // carriageway can never be selected independently.
  if (!child) {
    const candidates = scene.features.filter((item) => {
      const part = item.extensions?.smartPart;
      return part?.parent && editable(item) && (!edgeOnly || ['main', 'side', 'connector'].includes(part.role));
    });
    let best = null;
    for (const item of candidates) {
      const points = item.nodes.map((id) => scene.nodes[id]).filter(Boolean);
      const visual = points.length > 1 ? nearestOnPoints(points, q) : null;
      const tolerance = Math.max(12 / scale(), (Number(item.style?.widthM) || 0) / 2);
      if (!visual || visual.d > tolerance) continue;
      const preferred = !best ||
        comparePaint(item, best.item, project, osmZoom(scale())) > 0 ||
        comparePaint(item, best.item, project, osmZoom(scale())) === 0 &&
          (category(item.category).order > category(best.item.category).order ||
            category(item.category).order === category(best.item.category).order && visual.d < best.visual.d);
      if (preferred) best = { item, visual };
    }
    child = best?.item || null;
  }
  if (!child) return null;
  const parentId = child.extensions?.smartPart?.parent,
    parent = parentId && featureById(parentId),
    points = child.nodes?.map((id) => scene.nodes[id]).filter(Boolean);
  if (!child || !parent || !editable(child) || !editable(parent) || !parent.extensions?.smartRoad?.enabled || points?.length < 2) return null;
  // Side/frontage members have their own selectable ranges. Keep the old
  // click path ownership for normal selection and line insertion.
  if (edgeOnly && !['main', 'side', 'connector'].includes(child.extensions?.smartPart?.role)) return null;
  const visual = nearestOnPoints(points, q);
  const tolerance = Math.max(12 / scale(), (Number(child.style?.widthM) || 0) / 2);
  if (!visual || visual.d > tolerance) return null;
  return { parent, child, visual };
}
// Line editing owns a press before object selection.  This is deliberately
// shared by ordinary paths and smart-road centrelines: the visible stroke may
// be wider or offset, but the edit decision is made against the selected
// source line first and only falls back to the painted target afterwards.
// One path gesture resolver for every editable path. The event layer only
// answers whether a press belongs to the shared path gesture; property-aware
// behavior (smart source reflow, member materialization, or ordinary insert)
// is applied after capture by the editing backend.
function pathGestureTolerance(feature) {
  const width = feature.geometry === 'polygon'
    ? Number(featureStyle(project, feature, scale()).areaStrokeWidthPx || 0) / scale()
    : Number(lineWidth(project, feature, scale())) || 0;
  return Math.max(12 / scale(), width / 2 + 8 / scale());
}
function pathGestureCandidateAt(q, event, { forceInsert = false } = {}) {
  const action = forceInsert ? 'insert' : lineDragAction(settings(project), heldKeys);
  if (tool !== 'select' || !['insert', 'move'].includes(action) ||
      event?.altKey) return null;
  // Resolve the ordinary visual owner before any selected-path or generated
  // member fallback. A point/text symbol above a path owns its drag too.
  const visualOwner = hit(q, true);
  if (visualOwner?.geometry === 'point' || isLabelFeature(visualOwner) || editingPlatformAxis(visualOwner)) return null;
  // All editable paths use one capture gate. Resolve explicitly selected
  // paths first so an ordinary road wins at an overlap with a generated smart
  // member. Smart-road metadata is interpreted only after capture.
  const candidates = selected.map(featureById).filter((feature) =>
    feature && ['line', 'polygon'].includes(feature.geometry) && editable(feature) && !feature.extensions?.svgSource && !editingPlatformAxis(feature),
  );
  let shoreline;
  const nearest = (feature) => {
    if (feature !== visualOwner && feature.geometry === 'polygon' && visualOwner?.geometry === 'polygon' &&
        outlineOnlySurface(project, feature) !== outlineOnlySurface(project, visualOwner)) {
      const water = [feature, visualOwner].find(isWaterSurface);
      if (water) shoreline ??= waterSurfaceLayout(project, [water, ...project.features.filter(isLandSurface)],
        osmZoom(styleLayoutScale(project, scale(), zoomLevels.layoutScale, revision)));
      if (sharedSurfaceSide(project, feature, [visualOwner], q, pathGestureTolerance(feature), shoreline) === visualOwner)
        return null;
    }
    if (!forceInsert && nodeWindow(project, feature).nearest(q, NODE_HIT_RADIUS_PX / scale())) return null;
    // A selected smart source is still selected by clicking its painted
    // centre. Only its visible edge starts a line-insertion gesture; a
    // detached/materialized member is an ordinary persisted path.
    if (!forceInsert && feature.extensions?.smartRoad?.enabled && event?.target?.closest?.('[data-smart-child]')) {
      const visual = smartVisualHitAt(q, event, false), edge = smartVisualHitAt(q, event, true);
      if (visual && !edge) return null;
    }
    const hit = nearestLineForGesture(feature, q, event),
      tolerance = pathGestureTolerance(feature);
    return hit && hit.d <= tolerance ? hit : null;
  };
  for (const feature of candidates) {
    const hit = nearest(feature);
    if (hit) return { feature, hit, action };
  }
  if (forceInsert) return null;
  // If nothing selected, use the painted smart stroke as the same fallback
  // path hit used by ordinary rendering. A materialized member resolves to
  // its own feature; generated members resolve to their smart source.
  const visualHit = smartVisualHitAt(q, event, true);
  if (visualHit) {
    const persisted = visualHit.child?.extensions?.smartPart?.materialized
      ? featureById(visualHit.child.id) : null;
    // Runtime smart members participate in the same common path gesture as
    // persisted paths. They become persistent only once a move starts.
    if (action === 'move' && !persisted) {
      const runtimePoints = visualHit.child.nodes.map((id) => project.nodes[id]).filter(Boolean);
      const nearNode = runtimePoints.some((point) =>
        Math.hypot(point.x - q.x, point.y - q.y) <= NODE_HIT_RADIUS_PX / scale());
      if (!nearNode) return { feature: visualHit.child, child: visualHit.child, parent: visualHit.parent,
        runtime: true, hit: visualHit.visual, action };
    }
    const member = persisted || visualHit.parent;
    if (member && editable(member) && !member.extensions?.svgSource) {
      const hit = action === 'insert' ? nearestLineForGesture(member, q, event) : visualHit.visual,
        tolerance = pathGestureTolerance(member);
      if (hit && hit.d <= tolerance) return { feature: member, child: visualHit.child, parent: visualHit.parent, hit, action };
    }
  }
  const target = hit(q, true);
  if (!target || !['line', 'polygon'].includes(target.geometry) ||
      !editable(target) || target.extensions?.svgSource ||
      (!forceInsert && nodeWindow(project, target).nearest(q, NODE_HIT_RADIUS_PX / scale()))) return null;
  const nearestHit = nearestOnLine(target, q),
    tolerance = pathGestureTolerance(target);
  return nearestHit && nearestHit.d <= tolerance ? { feature: target, hit: nearestHit, action } : null;
}
function beginPathGesture(lineDrag,q,e) {
  map.setPointerCapture(e.pointerId);
  clickContext = {
    objectPending: true,
    beforeSelection: [...selected],
    targetId: clickContext?.targetId || lineDrag.feature.id,
    wasSelected: clickContext?.wasSelected && selected.includes(lineDrag.feature.id),
    q,
    // A path gesture can also be a stationary selection click. Use the
    // configured additive-selection binding here; hard-coding Shift/Control
    // made an unconfigured modifier append the clicked path on pointerup.
    add: additiveSelectionActive(e) || touchTools.add,
  };
  drag=lineDrag.action==='move'
    ? {type:'pathMovePending',featureId:lineDrag.feature.id,child:lineDrag.child,parent:lineDrag.parent,runtime:!!lineDrag.runtime,nearest:lineDrag.hit,start:q,last:q,target:e.target,moved:false,snapRevision:contentRevision}
    : {type:'legacyInsert',featureId:lineDrag.feature.id,nearest:lineDrag.hit,forceNew:e.ctrlKey||e.metaKey,start:q,target:e.target,moved:false,snapRevision:contentRevision};
}
let pendingClick = null,
  clickContext = null,
  suppressClick = false,
  drawingPointerCommitted = false,
  freehandClickUntil = 0,
  draftSteps = [],
  freehandPreviewFrame = null;
const cancelClick = () => {
  if (pendingClick) clearTimeout(pendingClick);
  pendingClick = null;
};
// Selection belongs to the completed pointer gesture, not to Chromium's
// synthesized click. A pressed SVG path can be replaced by an asynchronous
// scene repaint, which delivers pointerup to the captured map but no click.
function commitPointerSelection(context) {
  if (!context || context.completed) return;
  context.completed = true;
  if (context.nodePending) {
    if (context.add && context.beforeNodes.includes(context.nodeId))
      markMultipleNodes(context.beforeNodes.filter((id) => id !== context.nodeId));
    render();
    panels();
    return;
  }
  if (!context.objectPending) return;
  if (context.add) {
    selected = context.beforeSelection.includes(context.targetId)
      ? context.beforeSelection.filter((id) => id !== context.targetId)
      : [...context.beforeSelection, context.targetId];
  } else if (!selected.includes(context.targetId)) {
    markNodes(null, []);
    selected = [context.targetId];
  }
  const clicked = featureById(context.targetId);
  if (clicked) {
    active = clicked.category;
    if (!active.startsWith('svg_') && category(active)?.group !== '底图') lastEditableCategory = active;
  }
  selectedSpan = null;
  if (clicked && selected.includes(clicked.id)) {
    const direct = structureHitAt(clicked, context.q, Math.max(12 / scale(), lineWidth(project, clicked, scale()) / 2));
    const kind = clicked.spans?.find((span) => span.id === direct?.spanId)?.kind;
    selectedSpan = kind === 'bridge' || kind === 'tunnel' ? direct : inheritedSplitSpan(clicked, context.q) || direct;
  }
  if (clicked && selectedSpan) pickedSpanSelections.set(clicked, selectedSpan.spanId);
  else if (clicked) pickedSpanSelections.delete(clicked);
  referenceSelection = null;
  // A single click only selects a place name. Editing is entered by the
  // dedicated double-click handler below, so the property name input and the
  // canvas editor can never be open as two competing text boxes.
  render();
  panels();
  if (selectedSpan && !context.add) focusStructureLevelPrompt();
}
function appendDraftPoint(q) {
  const point = draftSnap(q);
  if (!point) return;
  snapHit = point;
  if (tool === 'polygon' && point.kind === 'draft-start') {
    // A polygon continuation already owns the persisted ring.  The draft
    // contains only the old endpoint plus the newly added vertices, so using
    // `draft.length` alone incorrectly rejects a valid closure after one new
    // point.  Count the complete prospective ring instead.
    const continued = continuing && featureById(continuing.id);
    const totalVertices = continued
      ? continued.nodes.length + Math.max(0, draft.length - 1)
      : draft.length;
    if (totalVertices >= 3) finish(true);
    else notify('请先添加足够的节点再闭合');
    return;
  }
  if (!draft.length || Math.hypot(draft.at(-1).x - point.x, draft.at(-1).y - point.y) > 1 / scale()) {
    mobileDraftRedo.length = 0;
    draftSteps.push(draft.length);
    draft.push(point);
  }
  render();
}
function drawingMetricsMarkup(start, end, renderScale) {
  const { showDrawingDistance, showDrawingBearing } = settings(project);
  if ((!showDrawingDistance && !showDrawingBearing) || !cursorOnMap || !cursorWorld ||
      mobileDrawing() !== 'path' || isCircleCategory(active, project) || fillUI?.isDrawing() || railwayUI?.isActive() ||
      administrativeUI?.isSetting() || orthogonalDirectionPicking) return '';
  const dx = end.x - start.x, dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  if (!distance) return '';
  // Canvas north is negative Y. A direction angle increases clockwise from north.
  const bearing = ((Math.round(Math.atan2(dx, -dy) * 1800 / Math.PI) + 3600) % 3600) / 10;
  const text = [showDrawingDistance && `${distance.toFixed(1)} m`,
    showDrawingBearing && `${bearing.toFixed(1)} °`].filter(Boolean).join('  ');
  const margin = Math.min(view.w / 2, (text.length * 3.8 + 4) / renderScale);
  const x = Math.max(view.x + margin, Math.min(view.x + view.w - margin, cursorWorld.x));
  const y = Math.min(view.y + view.h - 4 / renderScale, cursorWorld.y + (mobile ? 34 : 20) / renderScale);
  return `<g data-drawing-metrics pointer-events="none" text-anchor="middle" font-size="${13 / renderScale}"><text x="${x}" y="${y}" fill="#fff" stroke="#fff" stroke-width="${3 / renderScale}" stroke-linejoin="round" aria-hidden="true">${text}</text><text x="${x}" y="${y}" fill="#111">${text}</text></g>`;
}
function freehandMarkup() {
  if (drag?.type !== 'freehand' || !drag.moved) return '';
  const points = orthogonalDrawing && !modifierDown(settings(project).drawSnapModifier)
    ? [...(draft.length ? [draft.at(-1)] : []),drag.first,
      orthogonalSnap(orthogonalVertices([...draft,drag.first]),drag.points.at(-1),12/scale(),orthogonalReference,orthogonalDistance)]
    : [...(draft.length ? [draft.at(-1)] : []), ...drag.points];
  const previewScale = scale();
  return `<g data-freehand-preview="true" pointer-events="none"><polyline points="${points.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#2366a0" stroke-width="${2 / previewScale}"/>${drawingMetricsMarkup(drag.first, points.at(-1), previewScale)}</g>`;
}
function scheduleFreehandPreview() {
  if (freehandPreviewFrame !== null) return;
  freehandPreviewFrame = requestAnimationFrame(() => {
    freehandPreviewFrame = null;
    if (drag?.type !== 'freehand' || !drag.moved) return;
    const overlay = $('overlay');
    overlay.querySelector('[data-freehand-preview]')?.remove();
    overlay.insertAdjacentHTML('beforeend', freehandMarkup());
  });
}
function finishFreehand(stroke, q) {
  if (orthogonalDrawing && !modifierDown(settings(project).drawSnapModifier)) {
    appendDraftPoint(stroke.first);
    appendDraftPoint(q);
    freehandClickUntil = performance.now() + 400;
    return;
  }
  sampleFreehand(stroke, q);
  const previous = draft.at(-1);
  const start = previous && Math.hypot(previous.x - stroke.first.x, previous.y - stroke.first.y) < 1 / stroke.scale
    ? { ...previous } : stroke.first;
  let end = draftSnap(q) || q;
  const continued = featureById(continuing?.id);
  const first = continued
    ? project.nodes[continued.nodes[continuing.atStart ? continued.nodes.length - 1 : 0]]
    : draft[0] || start;
  if (!modifierDown(settings(project).drawSnapModifier) &&
      Math.hypot(q.x - first.x, q.y - first.y) < 12 / stroke.scale &&
      stroke.points.length > 12)
    end = { ...first, kind: 'draft-start' };
  const raw = [...stroke.points];
  raw[0] = start;
  raw[raw.length - 1] = end;
  const fitted = smoothFreehand(raw, stroke.scale, settings(project).freehandDetail);
  if (fitted.length < 2) return;
  fitted[0] = { ...start };
  fitted[fitted.length - 1] = { ...end };
  // Polygon closure is an implicit final edge, just as in point drawing.
  // Do not persist a second coincident node at the start of the ring.
  const closeArea = tool === 'polygon' && end.kind === 'draft-start';
  if (closeArea) fitted.pop();
  const before = draft.length;
  for (const p of fitted) {
    if (!draft.length || Math.hypot(draft.at(-1).x - p.x, draft.at(-1).y - p.y) > .05 / stroke.scale)
      draft.push(p);
  }
  if (draft.length > before) {
    mobileDraftRedo.length = 0;
    draftSteps.push(before);
  }
  hover = null;
  snapHit = end;
  freehandClickUntil = performance.now() + 400;
  if (closeArea && draft.length >= 3) finish();
  else render();
}
const editableDrawingCategory = () => active.startsWith('svg_') || category(active)?.group === '底图'
  ? lastEditableCategory : active;
const canDraw = () => !belongsTo(locked, { category: editableDrawingCategory() });
const highRoad = (f) => ['motorway', 'trunk', 'motorway_link', 'trunk_link'].includes(f.category);
function connectedNewRoad(f) {
  if (!isRoad(f.category)) return;
  // Smart-road centrelines are editable topology. They always receive real
  // nodes at same-plane crossings; the matching physical members receive
  // corresponding ordinary nodes in the same operation.
  connectRoadWithSmartMembers(f);
}
function connectRoadWithSmartMembers(feature) {
  connectSmartRoadCrossings(project, feature, roadCrossingContext(feature));
}
function reflowDraggedSmartRoad(source, preview = false) {
  const ids = reflowSmartRoadMembers(project, source, smartReflowContext(source, { skipDedupe: preview }));
  drag.smartRoadChanges ??= new Set();
  for (const id of ids) drag.smartRoadChanges.add(id);
}
map.addEventListener('pointerdown', (e) => {
  activeDragPerf = window.__ofmpPerformanceProbe
    ? { started: performance.now(), moves: 0, snapCalls: 0, snapMs: 0, renderMs: 0, renderRequests: 0,
      sourceViewBuildsStart: window.__ofmpSourceViewBuilds || 0,
      sourceViewRebuildsStart: window.__ofmpSourceViewRebuilds || 0 }
    : null;
  cancelModifierNodeAction();
  shiftDown = e.shiftKey;
  altDown = e.altKey;
  ctrlDown = e.ctrlKey || e.metaKey;
  if (e.button === 2) return;
  closeMenu();
  suppressClick = false;
  clickContext = null;
  drawingPointerCommitted = false;
  freehandClickUntil = 0;
  const q = coord(e);
  if (e.button === 0 && orthogonalDirectionPicking) {
    e.preventDefault();
    drawingPointerCommitted = true;
    orthogonalGuide=nearestOrthogonalGuide(q);
    if (orthogonalGuide) {
      const next = selectOrthogonalReference(draft, orthogonalReference, orthogonalGuide);
      orthogonalReference = next.reference;
      orthogonalDistance = next.distance;
      orthogonalDirectionPicking = false;
      orthogonalGuide = null;
      // The direction-picking press is consumed by the guide tool. Prevent
      // the browser's synthetic click from being interpreted as a draw point.
      map.style.cursor = 'crosshair';
      render();
      updateOperationHint();
    }
    return;
  }
  const planetOverview = isPlanet(project) && !planetUI?.isEditing?.();
  // The planet controller captures image and geographic crop gestures first.
  // Any other left drag in the overview moves the camera, just like the globe.
  if (e.button === 1 && (e.buttons & 4) || e.button === 0 && (touchTools.pan || planetOverview)) {
    // Panning is a camera gesture. Keep a focused numeric field's edit and
    // caret; the browser's middle-button default would otherwise blur it.
    e.preventDefault();
    cancelClick();
    map.setPointerCapture(e.pointerId);
    drag = { type: 'pan', pointerId: e.pointerId, heldButton: e.button === 1 ? 4 : 1,
      clientX: e.clientX, clientY: e.clientY, view: { ...view }, start: q };
    cursorWorld = q;
    if (hoverEndpoint) {
      hoverEndpoint = null;
      scheduleRender();
    }
    return;
  }
  if (planetOverview) return;
  if (e.button === 0 && ['line', 'polygon'].includes(tool) && !isCircleCategory(active,project) &&
      !bridgeSelection && !removeSpanMode && canDraw()) {
    map.setPointerCapture(e.pointerId);
    const first = draftSnap(q);
    if (first) drag = { type: 'freehand', pointerId: e.pointerId, start: q, first,
      snapRevision: contentRevision,
      points: [{ x: q.x, y: q.y }], scale: scale(), time: e.timeStamp, moved: false };
    return;
  }
  if (bridgeSelection || removeSpanMode || !['select', 'box'].includes(tool)) return;
  if (referenceSelection && tool === 'select') {
    const ref = project.references.find((r) => r.id === referenceSelection),
      handle = ref && referenceVisible(project,ref) && !referenceLocked(project, ref) && referenceHit(ref, q, scale());
    if (handle && (handle !== 'move' || !hit(q))) {
      cancelClick();
      map.setPointerCapture(e.pointerId);
      drag = {
        type: 'reference',
        refId: ref.id,
        handle,
        initial: referenceTransform(ref),
        start: q,
        moved: false,
        snapRevision: contentRevision,
      };
      const coordinates = !ref.svgMarkup && ref.kind !== 'vector' && localPlanetCoordinates(project);
      if (coordinates) drag.geographic = { coordinates, ...localReferenceTransform(ref, coordinates) };
      return;
    }
  }
  const f = featureById(selected[0]);
  const add = additiveSelectionActive(e) || touchTools.add;
  let target = hit(q, true, 'same-layer');
  if (target && !add && !selected.includes(target.id)) selectedRelations = [];
  if (tool === 'select' && !target) {
    const ref = [...project.references].reverse().find(ref => referenceVisible(project, ref) &&
      !referenceLocked(project, ref) && referenceHit(ref, q, scale(), false));
    if (ref) {
      selectReference(ref.id);
      map.setPointerCapture(e.pointerId);
      drag = { type: 'reference', refId: ref.id, handle: 'move', initial: referenceTransform(ref),
        start: q, moved: false, snapRevision: contentRevision };
      const coordinates = !ref.svgMarkup && ref.kind !== 'vector' && localPlanetCoordinates(project);
      if (coordinates) drag.geographic = { coordinates, ...localReferenceTransform(ref, coordinates) };
      return;
    }
  }
  if (tool === 'select' && !target) {
    const memberTarget = hitMultipolygonMemberWay(project, q, {
      tolerance: 8 / scale(),
      zoom: osmZoom(zoomLevels.layoutScale),
    });
    if (memberTarget) {
      target = featureById(memberTarget.featureId);
      if (!add && !selected.includes(target?.id)) selectedRelations = [];
    }
  }
  if (tool === 'select' && !target) {
    const relationTarget = hitRelation(project, q, {
      tolerance: 8 / scale(),
      revision: contentRevision,
      zoom: osmZoom(zoomLevels.layoutScale),
      types: ['multipolygon'],
    });
    if (relationTarget) {
      clickContext = null;
      selectRelationIds([relationTarget.relationId], { additive: add });
      return;
    }
  }
  referenceSelection = null;
  clickContext = { wasSelected: !!target && selected.includes(target.id), targetId: target?.id, q, add };
  const insertingNode = e.ctrlKey || e.metaKey;
  const nodeModifier = insertingNode || e.shiftKey;
  const nodeAt = (feature) => nodeWindow(project, feature).nearest(q, NODE_HIT_RADIUS_PX / scale())?.id;
  const shiftGroupMove = e.shiftKey && !e.ctrlKey && !e.metaKey &&
    settings(project).objectDragModifier === 'shift' && selected.length > 1 && selected.includes(target?.id);
  const nodeFeature = tool === 'select' && (nodeModifier || !isLabelFeature(target))
    ? (selected.length > 1 ? selected.map(featureById) : [f]).find(
        (g) => g && ['line', 'polygon'].includes(g.geometry) && editable(g) &&
          !g.extensions?.svgSource && !editingPlatformAxis(g) && nodeAt(g),
      )
    : null;
  // Modifier presses on existing selected-object nodes belong to the nodes.
  // A Ctrl press on a segment can still insert a node.
  if (nodeFeature) {
    const id = nodeAt(nodeFeature);
    if (id) {
      const beforeNodes = [...nodeSet];
      const addNode = nodeModifier || add;
      const ids = nodeSet.has(id) ? beforeNodes : addNode ? [...beforeNodes, id] : [id];
      markNodes(nodeFeature, ids);
      clickContext = {
        ...clickContext,
        add: addNode,
        nodePending: true,
        beforeNodes,
        nodeId: id,
        targetId: nodeFeature.id,
        wasSelected: true,
      };
      if (ids.includes(id)) {
        map.setPointerCapture(e.pointerId);
        drag = {
          type: 'node',
          id,
          ids,
          featureId: nodeFeature.id,
          start: q,
          moved: false,
          snapRevision: contentRevision,
          smartSourceIds: selected
            .map(featureById)
            .filter((item) => item?.extensions?.smartRoad?.enabled)
            .map((item) => item.id),
        };
      }
      render();
      return;
    }
  }
  // Capture an eligible selected-path gesture before additive selection. The
  // press may visually hit a higher stroke, while the selected path still
  // owns the drag. Keep the click target pending until movement distinguishes
  // a drag from a stationary modifier-click.
  const selectedLineGesture = !insertingNode && !shiftGroupMove && e.shiftKey && settings(project).objectDragModifier === 'shift'
    ? pathGestureCandidateAt(q, e) : null;
  const selectedPathCapture = selectedLineGesture && selected.includes(selectedLineGesture.feature.id);
  // Shift-click is an additive object selection gesture. Resolve it before
  // any path/object drag capture so a zero-distance click cannot be consumed
  // by the selected line's move/insert state.
  if (!insertingNode && add && settings(project).objectDragModifier !== 'shift' && target && editable(target) && !isLabelFeature(target) && !selected.includes(target.id)) {
    clickContext = { ...clickContext, objectPending: true, beforeSelection: [...selected] };
    if (!selected.includes(target.id)) selected = [...selected, target.id];
    markNodes(null, []);
    render();
    panels();
    return;
  }
  // Shift/Ctrl/Meta are additive object-selection modifiers when the target is
  // not already selected.  An unselected line must not fall through to the
  // path-drag resolver: that resolver starts a pending move and its first
  // movement frame replaces the whole selection with the dragged feature.
  // Keep the configured Shift line-drag behaviour, and Ctrl node insertion,
  // available when the clicked line is already selected.
  if ((add || insertingNode) && target && editable(target) && !isLabelFeature(target) &&
      !selected.includes(target.id) && !selectedPathCapture) {
    clickContext = { ...clickContext, objectPending: true, beforeSelection: [...selected] };
    selected = [...selected, target.id];
    markNodes(null, []);
    active = target.category;
    render();
    panels();
    return;
  }
  // Resolve line gestures only after the selected object's node hit test. A
  // pointer near an existing node must never be reinterpreted as a request to
  // insert another node merely because the line stroke is wider.
  // A place-name box owns the press before any line gesture. The selected
  // object exception has already been resolved by hit(q, true), so an
  // unselected label cannot fall through to a road underneath it.
  // Shift is the additive selection modifier. Keep it in the normal object
  // selection branch so a Shift click never becomes a zero-distance line
  // gesture; the configurable Ctrl modifier remains available for line drag.
  // Shift is normally additive selection, but it may also be the configured
  // line-drag modifier. Let the shared resolver capture it in that mode;
  // otherwise a global Shift guard silently turns the gesture into a click.
  const lineModifier = settings(project).objectDragModifier;
  const areaInterior = target?.geometry === 'polygon' && !editingPlatformAxis(target) && nearestOnLine(target, q)?.d > 12 / scale();
  const multiObjectDrag = !insertingNode && !!target && selected.includes(target.id) &&
    (touchTools.move && (target.geometry !== 'polygon' || areaInterior) || selected.length > 1 && (areaInterior || shiftGroupMove || (e.shiftKey && target.geometry !== 'polygon')));
  const lineDrag = isLabelFeature(target) || multiObjectDrag || touchTools.add ||
    (insertingNode && target && !selected.includes(target.id)) ||
    (!insertingNode && e.shiftKey && lineModifier !== 'shift')
    ? null : selectedPathCapture ? selectedLineGesture : pathGestureCandidateAt(q, e, { forceInsert: e.ctrlKey || e.metaKey });
  if (lineDrag) {
    beginPathGesture(lineDrag,q,e);
    return;
  }
  // Other polygon fills remain selectable by click, while a drag inside them
  // starts a box rather than moving the whole area.
  if (tool === 'box' || !target || (areaInterior && !multiObjectDrag)) {
    cancelClick();
    map.setPointerCapture(e.pointerId);
    const nodeFeatures =
      tool === 'select' && selected.length && (!areaInterior || selected.includes(target?.id))
        ? selected.filter((id) => {
            const g = featureById(id);
            return g && ['line', 'polygon'].includes(g.geometry) && !g.extensions?.svgSource && !editingPlatformAxis(g);
          })
        : null;
    drag = {
      type: 'box',
      start: q,
      current: q,
      points: [q],
      freeform: settings(project).boxFreeform,
      moved: false,
      snapRevision: contentRevision,
      add,
      before: [...selected],
      targetId: target?.id || null,
      nodeBox: nodeFeatures?.length ? nodeFeatures : null,
      beforeNodes: [...nodeSet],
    };
    if (!nodeFeatures?.length && !add && !target) {
      selected = [];
      selectedRelations = [];
      markNodes(null, []);
    }
    render();
    panels();
    return;
  }
  const beforeSelection = [...selected];
  map.setPointerCapture(e.pointerId);
  if (!target.extensions?.svgSource) {
    drag = {
      type: 'objects',
      ids: selected.includes(target.id) ? selectedMoveIds() : [target.id],
      start: q,
      last: q,
      moved: false,
      snapRevision: contentRevision,
    };
  }
  clickContext = { ...clickContext, objectPending: true, beforeSelection };
  if (!add && !selected.includes(target.id)) {
    markNodes(null, []);
    selected = [target.id];
  }
  selectedSpan = structureHitAt(target, q, Math.max(12 / scale(), lineWidth(project, target, scale()) / 2));
  active = target.category;
  render();
  panels();
});
map.addEventListener('mousedown', (e) => {
  // Pointer events carry no mouse click count. The matching mouse event
  // identifies the second press before the captured release places a node.
  if (e.button === 0 && e.detail > 1 && drag?.type === 'freehand')
    drag.repeatedClick = true;
});
map.addEventListener('click', (e) => {
  if (e.button !== 0) return;
  if (isPlanet(project) && !planetUI?.isEditing?.()) return;
  // Both point placement and freehand drawing commit on the captured release.
  // Ignore only this gesture's synthesized click; DOM-triggered actions still
  // work when there was no corresponding pointer gesture.
  if (drawingPointerCommitted) { drawingPointerCommitted = false; return; }
  // Selection-drag suppression belongs to that old gesture. Drawing has its
  // own captured-release gate above; do not let a stale selection flag eat
  // the first point after changing tools.
  if (suppressClick && !['line', 'polygon', 'point', 'continue-pick'].includes(tool)) {
    suppressClick = false;
    return;
  }
  suppressClick = false;
  const q = coord(e);
  if (touchTools.pan) return;
  if (mobile && railwayUI?.isActive() && railwayUI.mode() === 'double' && !hit(q, true)) {
    railwayUI.close();
    return;
  }
  if (tool === 'continue-pick') {
    const endpoint = endpointAt(q);
    if (endpoint) {
      if (mobile) selected = [endpoint.featureId];
      nodeSelection = endpoint.nodeId;
      continueLine();
    } else if (mobile) {
      runCommand('draw');
      map.dispatchEvent(new PointerEvent('click', {
        bubbles: true, button: 0, clientX: e.clientX, clientY: e.clientY, detail: 1,
      }));
    }
    return;
  }
  if (tool === 'insert') {
    insertNodeAt(q);
    return;
  }
  if (tool === 'delete-node') {
    const target = nearestDeletableNode(q);
    if (target) {
      selected = [target.feature.id];
      markNodes(target.feature, [target.id]);
      deleteNode();
    }
    return;
  }
  if (removeSpanMode) {
    pickSpan(q);
    return;
  }
  if (bridgeSelection) {
    const target = structureSectionTarget(q);
    if (!target) {
      setTool('select');
      return;
    }
    const { feature: f, near } = target;
    bridgeSelection.id = f.id;
    if (!bridgeSelection.first) {
      bridgeSelection.first = near;
      notify('请选择区段终点');
      render();
    } else {
      const { first, kind } = bridgeSelection;
      if (edit(() => setRoadStructureSpan(project, f, first, near, kind, structureEditContext(f)))) {
        bridgeSelection = null;
        render();
      }
    }
    return;
  }
  if (tool === 'select') {
    // A double click is handled by the dedicated dblclick listener. Keeping
    // the second click out of selection avoids toggling an object twice, but
    // drawing tools intentionally do not use click.detail (see below).
    if (e.detail > 1) return;
    const context = clickContext;
    if (context?.nodePending || context?.objectPending) {
      commitPointerSelection(context);
      return;
    }
    if (context?.shiftObject) {
      if (context.nodeId) {
        const f = featureById(context.targetId);
        markNodes(
          f,
          nodeSet.has(context.nodeId)
            ? [...nodeSet].filter((id) => id !== context.nodeId)
            : [...nodeSet, context.nodeId],
        );
        render();
        panels();
        return;
      }
      markNodes(null, []);
      selected = selected.includes(context.targetId)
        ? selected.filter((id) => id !== context.targetId)
        : [...selected, context.targetId];
      render();
      panels();
      return;
    }
    if (!context?.wasSelected || context.add) return;
    cancelClick();
    pendingClick = setTimeout(() => {
      pendingClick = null;
      const f = featureById(context.targetId);
      if (!f || !editable(f) || !selected.includes(f.id) || !['line', 'polygon'].includes(f.geometry)) return;
      if (context.nodeId) {
        render();
        panels();
        return;
      }
    }, 320);
    return;
  }
  if (!['line', 'polygon', 'point'].includes(tool)) return;
  if (!canDraw()) return notify('当前图层不可编辑');
  if (tool === 'point') {
    // Point layers draw on one click. A double click must not create two
    // coincident point features, while a first click still needs to work when
    // Chromium carries over a previous click count.
    const repeated =
      e.detail > 1 &&
      lastPointClick &&
      performance.now() - lastPointClick.time < 500 &&
      Math.hypot(e.clientX - lastPointClick.x, e.clientY - lastPointClick.y) < 8;
    if (repeated) return;
    const point = pointPlacement(q);
    if (!point) return;
    // Keep the point tool active so repeated clicks create a sequence of
    // points.  The new feature is still the normal current selection, so the
    // inspector can edit it immediately without switching tools.
    if (mobile) {
      draft = [point];
      render();
    } else commitPointDrawing(point);
    lastPointClick = { x: e.clientX, y: e.clientY, time: performance.now() };
    return;
  }
  appendDraftPoint(q);
});
function reusePointFeatureAt(point) {
  const existing = pointFeatureAtNode(project, point?.id);
  if (!existing) return false;
  selected = [existing.id];
  notify(existing.category === active ? '该位置已有点要素，已选中' : '该节点已有点要素，已选中原对象');
  scheduleRender();
  return true;
}
function commitPointDrawing(point) {
  const text = isLabelCategoryId(active);
  if (!text && reusePointFeatureAt(point)) return;
  if (sessionHistoryEnabled && !text && category(active)?.geometry === 'point') {
    const shared = point.id && Object.hasOwn(project.nodes, point.id);
    const nodeId = shared ? point.id : uid();
    const coordinates = { x: point.x, y: point.y };
    const count = project.features.length;
    let feature;
    try {
      if (!shared) project.nodes[nodeId] = coordinates;
      feature = addFeature(project, active, [{ ...point, id: nodeId }]);
    } catch (error) {
      project.features.length = count;
      if (!shared) delete project.nodes[nodeId];
      return notify(error.message);
    }
    selected = [feature.id];
    const label = '新增 1 个对象';
    recordSessionHistory({ label, point: { feature, nodeId: shared ? null : nodeId, point: coordinates } });
    changed(label, { pointOnly: true, appendOnly: true });
    return;
  }
  edit(() => {
    const feature = addFeature(project, active, [point], text
      ? { name: '', properties: category(active)?.group === '标记' ? { place: activeLabelPlace } : {} }
      : {});
    selected = [feature.id];
    if (text) beginLabelEditor(feature, true, { deferRender: true });
  }, text ? '创建地名' : '新增 1 个对象', { pointOnly: true, appendOnly: true, historyPoint: text ? null : point });
  if (text) { syncLabelPreview($('mapLabelEditor').value); positionLabelEditor(); }
}
// Keep moving the camera through a capture transfer and across the sidebars.
window.addEventListener('pointermove', (e) => {
  if (drag?.type !== 'pan' || e.pointerId !== drag.pointerId) return;
  if (!(e.buttons & drag.heldButton)) { endDrag(); return; }
  if (isPlanet(project) && !drag.moved && Math.hypot(e.clientX - drag.clientX, e.clientY - drag.clientY) <= 3) return;
  view.x = drag.view.x - (e.clientX - drag.clientX) / scale();
  view.y = drag.view.y - (e.clientY - drag.clientY) / scale();
  drag.moved = true;
  if (lastSceneKey) previewCamera();
  else scheduleRender();
}, true);
map.addEventListener('pointermove', (e) => {
  if (activeDragPerf && drag) activeDragPerf.moves++;
  cursorOnMap = true;
  shiftDown = e.shiftKey;
  altDown = e.altKey;
  ctrlDown = e.ctrlKey || e.metaKey;
  if (drag?.type === 'pan') return;
  const q = coord(e);
  cursorWorld = q;
  if (mobile && bridgeSelection) {
    map.style.cursor = 'crosshair';
    scheduleRender();
    return;
  }
  if (ctrlDown && clickContext?.wasSelected && drag && !drag.moved &&
      ['objects', 'pathMovePending'].includes(drag.type)) {
    const previous = drag;
    const gesture = pathGestureCandidateAt(previous.start, e, { forceInsert: true });
    if (gesture) {
      beginPathGesture(gesture, previous.start, e);
      drag.before = previous.before;
      drag.snapRevision = previous.snapRevision;
    }
  }
  if (orthogonalDirectionPicking) {
    orthogonalGuide = nearestOrthogonalGuide(q);
    map.style.cursor = 'crosshair';
    scheduleRender();
    return;
  }
  if (drag?.type === 'freehand') {
    if (!(e.buttons & 1)) return;
    // Keep raw sampling and its lightweight overlay separate from draft road
    // derivation. Only the finished stroke is fitted and added to the draft.
    if (!drag.moved && freehandActivated(drag, q, e.timeStamp)) {
      drag.moved = true;
      hover = null;
      snapHit = null;
      render();
    }
    for (const sample of e.getCoalescedEvents?.() || []) sampleFreehand(drag, coord(sample));
    sampleFreehand(drag, q);
    if (drag.moved) scheduleFreehandPreview();
    return;
  }
  if (!cameraFramePending && drag?.type !== 'reference') updateEndpointHover(q);
  if (tool === 'select' && !isPlanet(project) && drag?.type !== 'reference') {
    const ref = referenceSelection && project.references.find(item => item.id === referenceSelection);
    const handle = ref && !referenceLocked(project, ref) && referenceHit(ref, q, scale());
    map.style.cursor = handle && (handle !== 'move' || !hit(q)) ? referenceCursor(ref, handle) : 'default';
  }
  const planetCursor = planetUI?.cursorLabel?.(q);
  $('position').textContent = planetCursor || `X ${Math.round(q.x)} m · Y ${Math.round(q.y)} m · Z ${osmZoom(zoomLevels.layoutScale).toFixed(1)}`;
  if (drag?.type === 'legacyInsert') {
    if (Math.hypot(q.x - drag.start.x, q.y - drag.start.y) < 3 / scale()) return;
    const feature = featureById(drag.featureId);
    if (!feature || !editable(feature)) { drag = null; return; }
    try {
      drag.before ??= snapshot();
      const id = insertAt(project, feature, drag.nearest, { forceNew: drag.forceNew });
      selected = [feature.id];
      active = feature.category;
      markNodes(feature, [id]);
      drag = { type: 'node', id, ids: [id], featureId: feature.id,
        before: drag.before, start: drag.start, moved: false,
        snapRevision: drag.snapRevision ?? contentRevision,
        insertedByLineDrag: true,
        smartSourceIds: feature.extensions?.smartRoad?.enabled ? [feature.id] : [] };
    } catch (error) {
      drag = null;
      notify(error.message);
      return;
    }
  }
  if (drag?.type === 'pathMovePending') {
    if (Math.hypot(q.x - drag.start.x, q.y - drag.start.y) < 3 / scale()) return;
    let feature = featureById(drag.featureId);
    if (drag.runtime) {
      const current = deriveSmartProject(project, `${contentRevision}:path-move`),
        child = current.features.find((item) => item.id === drag.child?.id) || drag.child;
      try {
        drag.before ??= snapshot();
        const copy = child && detachRoadPart(project, current, child, { lookup: featureById });
        if (!copy) { drag = null; return; }
        feature = copy;
        drag.featureId = copy.id;
        drag.runtime = false;
        selected = [copy.id];
        active = copy.category;
      } catch (error) {
        drag = null;
        notify(error.message);
        return;
      }
    }
    if (!feature || !editable(feature)) { drag = null; return; }
    drag = {
      type: 'objects', ids: [feature.id], before: drag.before, start: drag.start,
      last: drag.start, moved: false, target: drag.target,
      snapRevision: drag.snapRevision ?? contentRevision,
    };
  }
  if (drag?.type === 'reference') {
    if (Math.hypot(q.x - drag.start.x, q.y - drag.start.y) < 3 / scale() && !drag.moved) return;
    drag.before ??= snapshot();
    const ref = project.references.find((r) => r.id === drag.refId),
      before = referenceTransform(ref);
    if (drag.geographic) {
      const { coordinates, frame, box, apply } = drag.geographic;
      try {
        apply(groundDrag(frame, coordinates.planet, box, drag.handle,
          coordinates.toGeo(drag.start), coordinates.toGeo(q), e.shiftKey), q.x);
      } catch {
        return; // Keep the last valid image preview at the projection boundary.
      }
    } else {
      dragReference(ref, drag.initial, drag.handle, drag.start, q, { keepAspect: !e.shiftKey, snapRotation: e.shiftKey });
      syncReferenceVectors(project, before, ref);
    }
    drag.moved = true;
    if (!isPlanet(project) && (ref.kind === 'image' || ref.kind == null) && !ref.svgMarkup) {
      drag.rasterOnly = true;
      previewRasterReferenceDrag(drag);
    } else {
      invalidateScene();
      if (dragFrameDue()) scheduleRender();
    }
  } else if (drag?.type === 'objects') {
    if (!drag.moved && Math.hypot(q.x - drag.start.x, q.y - drag.start.y) < 3 / scale()) return;
    drag.before ??= snapshot();
    cancelClick();
    selected = drag.ids;
    markNodes(null, []);
    drag.indexes ||= {
      lookup: featureById,
      childrenOf: tileCache.sourceChildrenOf,
      nodeOwners: tileCache.sourceNodeOwners,
      sourceSVGNodes: tileCache.sourceSVGNodes,
    };
    moveObjects(project, drag.ids, { x: q.x - drag.last.x, y: q.y - drag.last.y }, drag);
    drag.last = q;
    const moved = drag.work.objects,
      snapConfig = {
        enabled: (!$('snapSmart').checked || !moved.every(isLabelFeature)) &&
          $('snap').checked && !modifierDown(settings(project).drawSnapModifier),
        tolerance: (+$('snapRadius').value || 12) / scale(),
        sameLayer: $('snapSameLayer').checked,
        nodesOnly: $('snapNodesOnly').checked,
        sameLevel: $('snapSameLevel').checked,
        smart: $('snapSmart').checked,
        filter: editable,
        edgeMode: settings(project).snapEdge,
        scale: scale(),
        movingIds: drag.work.objectIds,
        candidatesAt: (point) => dragSnapCandidates(point, (+$('snapRadius').value || 12) / scale()),
      };
    const snapStarted = activeDragPerf && snapConfig.enabled ? performance.now() : 0;
    const snapped = snapConfig.enabled ? dragSnap(project, moved, q, snapConfig) : null;
      if (activeDragPerf && snapConfig.enabled) {
        activeDragPerf.snapCalls++;
        activeDragPerf.snapMs += performance.now() - snapStarted;
      }
    if (snapped) {
      moveObjects(project, drag.ids, { x: snapped.dx, y: snapped.dy }, drag);
      drag.last = { x: q.x + snapped.dx, y: q.y + snapped.dy };
      snapHit = snapped;
    } else snapHit = null;
    drag.moved = true;
    drag.outlineOnly ??= drag.ids.length >= 128 && !drag.work.dependentRoads.length &&
      moved.every((feature) => !isRail(feature.category) && !feature.extensions?.railwayPlatform &&
        !feature.extensions?.smartRoad?.enabled && !smartMemberParts(feature).length);
    if (drag.outlineOnly) drawBulkDragOutline(drag);
    else if (drag.ids.length < 128 || dragFrameDue()) {
      invalidateScene();
      scheduleRender();
    }
  } else if (drag?.type === 'box') {
    drag.current = q;
    if (drag.freeform) {
      const last = drag.points.at(-1);
      if (!last || Math.hypot(q.x - last.x, q.y - last.y) >= Math.max(1.5 / scale(), 0.5)) {
        if (drag.points.length < 4096) drag.points.push({ x: q.x, y: q.y });
      }
    }
    drag.moved ||= Math.hypot(q.x - drag.start.x, q.y - drag.start.y) > 3 / scale();
    scheduleRender();
  } else if (drag?.type === 'node') {
    if (!drag.moved && Math.hypot(q.x - drag.start.x, q.y - drag.start.y) < 3 / scale()) return;
    drag.before ??= snapshot();
    cancelClick();
    const f = featureById(drag.featureId);
    if ((drag.ids || []).length > 1) {
      const delta = { x: q.x - (drag.last || drag.start).x, y: q.y - (drag.last || drag.start).y };
      if (!drag.nodeDrag) {
        drag.nodeDrag = prepareNodeDrag(project, selected, drag.ids, false, selectedFeatures());
        drag.ids = drag.nodeDrag.ids;
        markMultipleNodes(drag.ids);
      }
      translateNodeDrag(project, drag.nodeDrag, delta);
      drag.last = q;
      const objects = drag.nodeDrag.objects,
        snapConfig = {
        enabled: $('snap').checked && !modifierDown(settings(project).drawSnapModifier),
        tolerance: (+$('snapRadius').value || 12) / scale(),
        sameLayer: $('snapSameLayer').checked,
        nodesOnly: $('snapNodesOnly').checked,
        sameLevel: $('snapSameLevel').checked,
        smart: $('snapSmart').checked,
        filter: editable,
        scale: scale(),
        candidatesAt: (point) => dragSnapCandidates(point, (+$('snapRadius').value || 12) / scale()),
        };
      const snapStarted = activeDragPerf && snapConfig.enabled ? performance.now() : 0;
      const snapped = snapConfig.enabled ? dragSnap(project, objects, q, snapConfig) : null;
        if (activeDragPerf && snapConfig.enabled) {
          activeDragPerf.snapCalls++;
          activeDragPerf.snapMs += performance.now() - snapStarted;
        }
      if (snapped) {
        translateNodeDrag(project, drag.nodeDrag, { x: snapped.dx, y: snapped.dy });
        drag.last = { x: q.x + snapped.dx, y: q.y + snapped.dy };
      }
      const liveSmartPreview = settings(project).smartRoadPreview !== false || !drag.smartSourceIds?.length;
      const frameDue = dragFrameDue();
      if (liveSmartPreview && frameDue)
        for (const id of drag.smartSourceIds || []) {
          const source = featureById(id);
          if (source) reflowDraggedSmartRoad(source, true);
        }
      snapHit = snapped;
      drag.moved = true;
      if (liveSmartPreview && frameDue) {
        invalidateScene();
        scheduleRender();
      }
      return;
    }
    if (f.extensions?.svgSource) {
      drag.materializedSource = true;
      materializeSVG(project, [f.id]);
    }
    if (!drag.moved) {
      const nodeId = drag.id;
      const point = project.nodes[nodeId];
      drag.id = detachNode(project, f, drag.id, nodeOwnerFeatures(drag.id, f));
      if (isWaterSurface(f) && drag.id === nodeId && !drag.materializedSource && !drag.insertedByLineDrag)
        drag.waterNodeBefore = point;
      markNodes(f, [drag.id]);
    }
    const snapStarted = activeDragPerf && !isLabelFeature(f) ? performance.now() : 0;
    const point = isLabelFeature(f) ? q : snap(q, f, drag.id);
    if (activeDragPerf && !isLabelFeature(f)) {
      activeDragPerf.snapCalls++;
      activeDragPerf.snapMs += performance.now() - snapStarted;
    }
    project.nodes[drag.id] = { x: point.x, y: point.y };
    drag.snap = point;
    const liveSmartPreview = settings(project).smartRoadPreview !== false || !drag.smartSourceIds?.length;
    const frameDue = dragFrameDue();
    if (liveSmartPreview && frameDue)
      for (const id of drag.smartSourceIds || []) {
        const source = featureById(id);
        if (source) reflowDraggedSmartRoad(source, true);
      }
    drag.moved = true;
    snapHit = drag.snap;
    if (liveSmartPreview && frameDue) {
      invalidateScene(isWaterSurface(f) && !drag.smartSourceIds?.length
        ? { platformsChanged: false, unchangedRoads: true, nodeOwnershipUnchanged: !!drag.waterNodeBefore } : {});
      scheduleRender();
    }
  } else if (['line', 'polygon', 'point', 'continue-pick'].includes(tool) || bridgeSelection) {
    if (cameraFramePending) return;
    hover = bridgeSelection ? structureSectionTarget(q)?.near : draftSnap(q);
    snapHit = hover;
    scheduleRender();
  }
});
map.addEventListener('pointerleave', () => {
  cursorOnMap = false;
  $('overlay').querySelector('[data-drawing-metrics]')?.remove();
});
function endDrag() {
  const movedCamera = drag?.type === 'pan' && drag.moved;
  let committedObjects = false;
  if ((drag?.type === 'legacyInsert' || drag?.type === 'pathMovePending') && !drag.moved) {
    const d = drag,
      member = smartVisualHitAt(d.start, { target: d.target }, false)?.child;
    if (!clickContext?.add && member?.extensions?.smartPart && !member.extensions.smartPart.materialized && smartRoadUI?.selectAt?.(d.target, d.start)) {
      drag = null;
      snapHit = null;
      clickContext = null;
      render();
      panels();
      return;
    }
  }
  if (drag?.type === 'box') {
    const d = drag;
    if(!d.moved&&d.add&&d.targetId&&d.before.includes(d.targetId)){
      selected=d.before.filter(id=>id!==d.targetId);markNodes(null,[]);drag=null;clickContext=null;suppressClick=true;render();panels();return;
    }
    if (d.nodeBox) {
      if (d.moved) {
        const box = {
            x: Math.min(d.start.x, d.current.x),
            y: Math.min(d.start.y, d.current.y),
            x2: Math.max(d.start.x, d.current.x),
            y2: Math.max(d.start.y, d.current.y),
          },
          ids = d.nodeBox.flatMap((id) => {
            const f = featureById(id);
            if (!f) return [];
            return d.freeform
              ? allNodes(f).filter((nodeId) => pointInPolygon(project.nodes[nodeId], d.points))
              : nodesInBox(project, f, box);
          }),
          all = [...new Set([...(d.add ? d.beforeNodes : []), ...ids])];
        markMultipleNodes(all);
        suppressClick = true;
      } else if (!d.add) {
        const hadNodes = nodeSet.size > 0;
        markNodes(null, []);
        const target = d.targetId ? featureById(d.targetId) : hit(d.start);
        if (!target && (!hadNodes || measuringObjects)) selected = [];
        else if (target && !selected.includes(target.id)) {
          selected = [target.id];
          active = target.category;
        }
      }
      drag = null;
      render();
      panels();
      return;
    }
    if (d.moved) {
      const extent = d.freeform ? d.points : [d.start, d.current];
      const box = {
        x: Math.min(...extent.map((q) => q.x)),
        y: Math.min(...extent.map((q) => q.y)),
        x2: Math.max(...extent.map((q) => q.x)),
        y2: Math.max(...extent.map((q) => q.y)),
      };
      const scopeAnchor = featureById(d.targetId) || selected.map(featureById).find(Boolean);
      if (!d.add) selectedRelations = [];
      const ids = selectObjects(scopeAnchor, box, d.freeform ? d.points : boxRegion(box));
      selected = [...new Set([...(d.add ? d.before : []), ...ids])];
      selectedSpan = null;
      suppressClick = true;
    } else if (!d.add && d.targetId) {
      const target = featureById(d.targetId);
      if (target) {
        selected = [target.id];
        active = target.category;
      }
    }
    drag = null;
    render();
    panels();
    return;
  }
  const committedRasterDrag = drag?.type === 'reference' && drag.moved && drag.rasterOnly;
  if (drag?.type === 'reference' && drag.moved) {
    history.push(drag.before);
    future = [];
    suppressClick = true;
    changed(undefined, { rasterReferenceOnly: committedRasterDrag });
  }
  if (drag?.type === 'objects' && drag.moved) {
    let sharedIndex = null;
    if (drag.ids.length >= 128) clearNodeWindows(project, { preserveSVG: true });
    for (const id of drag.ids || []) {
      const source = featureById(id);
      if (!source || !isRoad(source.category)) continue;
      if (drag.ids.length >= 128 && !source.extensions?.smartRoad?.enabled) {
        // Inserted crossings split an existing segment without changing its
        // bounds. The shared tree queries the current nodes for each path.
        sharedIndex ??= roadConnectionIndex(project);
        connectRoads(project, source, sharedIndex);
      } else {
        connectSmartRoadCrossings(project, source, roadCrossingContext(source));
        sharedIndex = null;
      }
    }
    history.push(drag.before);
    future = [];
    suppressClick = true;
    drag = null;
    snapHit = null;
    committedObjects = true;
    changed();
  }
  let committedNode = false;
  if (drag?.type === 'node' && drag.moved) {
    const before = drag.before;
    suppressClick = true;
    try {
      const f = featureById(drag.featureId);
      let sharedSnap = false;
      const draggedEndpointAtStart = f?.nodes?.[0] === drag.id,
        draggedEndpointAtEnd = f?.nodes?.at(-1) === drag.id;
      if (drag.snap && (drag.ids || []).length <= 1) {
        const target = commitSnap(project, drag.snap, f);
        if (draggedEndpointAtStart || draggedEndpointAtEnd)
          bindSmartMemberEndpoint(project, f, drag.id, target.smartMemberAttachment);
        sharedSnap = !!target.id;
        if (target.id && target.id !== drag.id) {
          const replacement = new Map([[drag.id, target.id]]);
          for (const g of nodeOwnerFeatures(drag.id, f)) remapNodes(g, replacement);
          nodeSelection = target.id;
        }
        // Drawing a smart-road endpoint already records its target path.
        // Endpoint dragging used to commit only the physical coordinate,
        // dropping that descriptor on the floor; the next reflow therefore
        // rebuilt the carriageway as an unattached end.  Reuse the same
        // target-path record after the node move, before reflowing members.
        if (f?.extensions?.smartRoad?.enabled && drag.snap.targetId &&
            (draggedEndpointAtStart || draggedEndpointAtEnd)) {
          const atStart = draggedEndpointAtStart,
            scene = deriveSmartProject(project),
            targetPath = snapTargetPath(scene, drag.snap);
          if (targetPath?.length >= 2)
            rememberEndTarget(f, { ...drag.snap, targetPath }, atStart);
        }
      }
      for (const id of drag.smartSourceIds || []) {
        const source = featureById(id);
        if (source) {
          reflowDraggedSmartRoad(source);
          connectSmartRoadCrossings(project, source, roadCrossingContext(source));
        }
      }
      if (f && isRoad(f.category) && !drag.smartSourceIds?.includes(f.id))
        connectSmartRoadCrossings(project, f, roadCrossingContext(f));
      history.push(before);
      future = [];
      const inserted = drag.insertedByLineDrag;
      const localMove = isWaterSurface(f) && !f.extensions?.svgSource &&
        !inserted && !drag.materializedSource && !sharedSnap && drag.ids?.length === 1 && !drag.smartSourceIds?.length;
      const options = localMove ? { nodeIds: new Set([drag.id]), geometryFeatureIds: [f.id],
        railwaysUnchanged: true, unchangedRoads: true, nodeOwnershipUnchanged: !!drag.waterNodeBefore,
        administrativeUnchanged: !!drag.waterNodeBefore } : undefined;
      const journal = localMove && drag.waterNodeBefore ? currentHistoryJournal(history.length - 1) : null;
      drag.committing = true;
      if (inserted) markNodes(null, []);
      changed(inserted ? '插入节点' : '移动节点或对象', options);
      // Any secondary topology change disables the incremental capture and
      // must replay the complete history record as before.
      if (journal && geometryHistoryIds === options.geometryFeatureIds)
        recordHistoryDelta(journal, { waterNode: { featureId: f.id, nodeId: drag.id,
          before: drag.waterNodeBefore, after: project.nodes[drag.id] } });
      committedNode = true;
    } catch (error) {
      project = historyCodec.restore(before);
      invalidateScene();
      notify(error.message);
      render();
      panels();
    }
  }
  if (drag?.type === 'node' && drag.insertedByLineDrag) markNodes(null, []);
  if (drag?.type === 'pan' && drag.moved) suppressClick = true;
  if (activeDragPerf) {
    lastDragPerf = { ...activeDragPerf, type: committedObjects ? 'objects' : drag?.type || null, durationMs: performance.now() - activeDragPerf.started,
      sourceViewBuilds: (window.__ofmpSourceViewBuilds || 0) - activeDragPerf.sourceViewBuildsStart,
      sourceViewRebuilds: (window.__ofmpSourceViewRebuilds || 0) - activeDragPerf.sourceViewRebuildsStart };
    window.__ofmpLastDragPerf = lastDragPerf;
  }
  activeDragPerf = null;
  drag = null;
  snapHit = null;
  if (movedCamera && lastSceneKey) previewCamera();
  else if (!committedObjects && !committedRasterDrag && !committedNode) render();
}
map.addEventListener('pointerup', (event) => {
  if (drag?.type === 'freehand' && event.pointerId === drag.pointerId && event.button === 0) {
    const stroke = drag, q = coord(event);
    drag = null;
    if (activeDragPerf) {
      lastDragPerf = { ...activeDragPerf, type: 'freehand', durationMs: performance.now() - activeDragPerf.started };
      window.__ofmpLastDragPerf = lastDragPerf;
    }
    activeDragPerf = null;
    // A held pause before release does not turn earlier click jitter into a
    // stroke. Activate during movement, or when a large final move was missed.
    if (stroke.moved || Math.hypot(q.x - stroke.start.x, q.y - stroke.start.y) * stroke.scale >= 16)
      finishFreehand(stroke, q);
    else if (!stroke.repeatedClick) appendDraftPoint(q);
    drawingPointerCommitted = true;
    return;
  }
  if (drag?.type === 'box' && event.button === 0) {
    const q = coord(event), last = drag.points?.at(-1);
    drag.current = q;
    if (drag.freeform && (!last || Math.hypot(q.x - last.x, q.y - last.y) >= Math.max(1.5 / scale(), 0.5)) && drag.points.length < 4096)
      drag.points.push({ x: q.x, y: q.y });
  }
  if (drag?.type === 'pan') {
    if (event.pointerId !== drag.pointerId || (event.buttons & drag.heldButton)) return;
    const clearReference = event.button === 0 && !drag.moved && isPlanet(project) && !!referenceSelection;
    endDrag();
    if (clearReference) selectReference(null);
    return;
  }
  // Smart-road capture can consume the pointerdown/up pair before the map
  // sees it. If a tool switch left an old drag behind, discard it instead of
  // turning the first drawing click into a suppressed click.
  if (['line', 'polygon', 'point'].includes(tool)) {
    drag = null;
    snapHit = null;
    return;
  }
  const context = clickContext,
    pendingMember = (drag?.type === 'legacyInsert' || drag?.type === 'pathMovePending') && !drag.moved
      ? smartVisualHitAt(drag.start, { target: drag.target }, false)?.child : null,
    delegatedSmartClick = !context?.add && pendingMember && !pendingMember.extensions?.smartPart?.materialized;
  const clicked = event.button === 0 && tool === 'select' && !drag?.moved &&
    (context?.nodePending || context?.objectPending);
  endDrag();
  if (clicked && !delegatedSmartClick) commitPointerSelection(context);
});
window.addEventListener('pointerup', (event) => {
  if (!map.contains(event.target) && drag?.type === 'pan' && drag.pointerId === event.pointerId &&
      !(event.buttons & drag.heldButton)) endDrag();
}, true);
map.addEventListener('pointercancel', () => {
  cancelClick();
  clickContext = null;
  if (['line', 'polygon', 'point'].includes(tool)) {
    drag = null;
    snapHit = null;
    render();
    return;
  }
  if (drag?.before && typeof drag.before === 'string') {
    project = historyCodec.restore(drag.before);
    invalidateScene();
  }
  drag = null;
  activeDragPerf = null;
  snapHit = null;
  render();
});
function finish(closeArea = false) {
  const continuedFeature = continuing && featureById(continuing.id);
  const closingContinuation = tool === 'polygon' && continuedFeature?.openPath &&
    draft.length >= 1 && (closeArea || draft.at(-1)?.kind === 'draft-start');
  if (draft.length < (closingContinuation ? 1 : continuing ? 2 : { line: 2, polygon: 3 }[tool] || Infinity)) {
    setTool('select');
    return;
  }
  if(fillUI?.isDrawing()){
    const ring=draft.map(({x,y})=>({x,y}));
    fillUI.finishDrawing(ring);return;
  }
  if (holeTarget) {
    const id = holeTarget,
      points = draft.map((q) => ({ x: q.x, y: q.y }));
    try {
      const relationTarget = (project.relations || []).find((item) =>
        item.id === id && relationTypeOf(item) === 'multipolygon') || null;
      const f = featureById(id);
      if (!relationTarget && (!f || f.geometry !== 'polygon')) throw Error('请选择一个面');
      const existing = relationTarget || multipolygonRelationsForWays(project, [id])[0] || null;
      // Validate against the full area: the ring can become an inner hole or a
      // disjoint outer area, so every existing ring must stay untouched.
      holePreview(project, existing || f, points);
      let targetId = null;
      if (
        edit(() => {
          const relation = existing || convertFeatureToMultipolygon(project, id);
          appendRingWay(project, relation.id, points);
          targetId = relation.id;
        }, '绘制孔洞/不相连区')
      )
        selectRelationIds([targetId]);
    } catch (e) {
      notify(e.message);
    }
    return;
  }
  const success = edit(() => {
    const source = sourceFeature(),
      points = draft.map((q) =>
        q.id && project.nodes[q.id]
          ? { ...project.nodes[q.id], id: q.id }
          : commitSnap(project, q, source),
      );
    for (const index of new Set([0, draft.length - 1]))
      if (draft[index]?.targetId) {
        points[index].targetId = draft[index].targetId;
        points[index].targetPath = draft[index].targetPath || snapTargetPath(deriveSmartProject(project), draft[index]);
      }
    let f;
    if (continuing) {
      f = featureById(continuing.id);
      if (!f) throw Error('继续绘制的对象已不存在');
      if (closingContinuation && f.geometry === 'polygon' && f.openPath && points.length === 1) {
        // A real double-click on the opposite endpoint closes an open face
        // without manufacturing a second copy of the endpoint node.
        f.openPath = false;
        if (f.extensions?.boundaryGaps) f.extensions.boundaryGaps = [];
      } else {
        appendContinuation(project, f, points, continuing.atStart);
        if (closingContinuation && f.geometry === 'polygon') {
          if (f.nodes.length > 1 && f.nodes[0] === f.nodes.at(-1)) f.nodes.pop();
          f.openPath = false;
          if (f.extensions?.boundaryGaps) f.extensions.boundaryGaps = [];
        }
      }
    } else f = addFeature(project, active, points);
    if (f.geometry === 'line' && draft.at(-1)?.kind === 'draft-start') {
      const first = f.nodes[0],
        last = f.nodes.at(-1);
      remapNodes(f, new Map([[last, first]]));
    }
    if (f.geometry === 'line') {
      if (!continuing || continuing.atStart) {
        const point = continuing ? points.at(-1) : points[0];
        bindSmartMemberEndpoint(project, f, f.nodes[0], point?.smartMemberAttachment);
      }
      if (!continuing?.atStart)
        bindSmartMemberEndpoint(project, f, f.nodes.at(-1), points.at(-1)?.smartMemberAttachment);
    }
    connectedNewRoad(f);
    if(isAdministrativeBoundary(f,project)) {
      const place=administrativeDrawingPlace && featureById(administrativeDrawingPlace);
      if(place)setAdminRelation(project,place,f,true);
      const changes=maintainAdministrativeBoundaries(project,{complete:true,through:[f.id]});
      selected=remapAdministrativeSelection([f.id],changes);
    }
    else selected = [f.id];
    draft = [];
    hover = null;
  });
  if (success) setTool('select', false);
}
map.addEventListener('dblclick', (e) => {
  e.preventDefault();
  cancelClick();
  if (performance.now() < freehandClickUntil) return;
  // Finishing a draft is unconditional. A short double-click guard is only
  // relevant to bridge/tunnel span tools, never to an active drawing tool.
  if (tool === 'line' || tool === 'polygon') return finish();
  if (performance.now() < blockDoubleClickUntil) return;
  if (removeSpanMode) {
    setTool('select');
    return;
  }
  if (bridgeSelection) return;
  if (tool === 'point') {
    return;
  }
  if (!['select', 'box'].includes(tool)) return;
  const q = coord(e),
    target = hit(q, true);
  if (tool === 'select' && isLabelFeature(target) && editable(target)) {
    selected = [target.id];
    active = target.category;
    beginLabelEditor(target);
    panels();
    return;
  }
  if (!settings(project).doubleClickDraw) return;
  if (!canDraw()) return notify('当前图层不可编辑');
  const geometry = category(editableDrawingCategory()).geometry;
  runCommand('draw');
  if (isCircleCategory(active,project)) return circleTool.beginAt(e);
  if (geometry === 'point') {
    const point = pointPlacement(q);
    if (!isLabelCategoryId(active) && reusePointFeatureAt(point)) return;
    if (isLabelCategoryId(active)) {
      let placed;
      edit(() => {
        placed = addFeature(project, active, [point], { name: '', properties: category(active)?.group === '标记' ? { place: activeLabelPlace } : {} });
        selected = [placed.id];
        beginLabelEditor(placed, true, {deferRender:true});
      }, '创建地名', {pointOnly:true,appendOnly:true});
      syncLabelPreview($('mapLabelEditor').value);
      positionLabelEditor();
      return;
    }
    edit(() => {
      selected = [addFeature(project, active, [point]).id];
    }, '新增 1 个对象', {pointOnly:true,appendOnly:true,historyPoint:point});
    return;
  }
  if (!['line', 'polygon'].includes(geometry)) return;
  let point = q;
  if (
    target &&
    !modifierDown(settings(project).drawSnapModifier) &&
    compatibleSnap({ category: active }, target) &&
    ['line', 'polygon'].includes(target.geometry)
  ) {
    const onLine = nearestOnLine(target, q);
    if (onLine && onLine.d < 20 / scale()) point = { x: onLine.x, y: onLine.y, kind: 'segment', targetId: target.id };
  }
  draft = [modifierDown(settings(project).drawSnapModifier) ? { x: q.x, y: q.y } : snap(q)];
  selected = [];
  render();
});
function zoomStep(direction, q = { x: view.x + view.w / 2, y: view.y + view.h / 2 }) {
  if (Math.abs(direction) > 1) {
    // A combined event can straddle a zoom limit. Retain the valid notches
    // before that limit, just as if Chromium had delivered them separately.
    for (let remaining = Math.abs(direction); remaining > 0; remaining--) {
      const before = zoomLevels.scale;
      zoomStep(Math.sign(direction) * Math.min(1, remaining), q);
      if (zoomLevels.scale === before) break;
    }
    return;
  }
  const before = scale(),
    next = zoomLevels.step(direction);
  if (next < 0.00001 || next > 500) {
    zoomLevels.step(-direction);
    return;
  }
  const factor = before / next;
  view.x = q.x - (q.x - view.x) * factor;
  view.y = q.y - (q.y - view.y) * factor;
  view.w *= factor;
  view.h *= factor;
  if (lastSceneKey) previewCamera();
  else scheduleRender();
}
function zoom(factor, q) {
  zoomStep(factor < 1 ? 1 : -1, q);
}
let touchpadWheelUntil = 0;
$('viewport').addEventListener(
  'wheel',
  (e) => {
    const prompt = $('structureLevelPrompt');
    if (!map.contains(e.target) && !prompt.contains(e.target) && !(cameraFramePending && e.target === $('viewport'))) return;
    e.preventDefault();
    if (!prompt.hidden && settings(project).showStructureLevelPrompt) {
      const bounds = prompt.getBoundingClientRect();
      if (e.clientX >= bounds.left && e.clientX <= bounds.right &&
          e.clientY >= bounds.top && e.clientY <= bounds.bottom) {
        const target = structurePromptTarget();
        if (target) applyStructureLevel(Math.max(-20, Math.min(20,
          Number(target.span?.level ?? target.feature.level ?? 0) + (e.deltaY < 0 ? 1 : -1))), !!selectedSpan);
        return;
      }
    }
    const now = performance.now();
    const touchpad = !e.ctrlKey && !e.metaKey && e.deltaMode === 0 &&
      (e.deltaX !== 0 || Math.abs(e.deltaY) < 40 ||
        Math.abs(e.deltaY) % 100 !== 0 || now < touchpadWheelUntil);
    if (touchpad) {
      touchpadWheelUntil = now + 180;
      view.x += e.deltaX / scale();
      view.y += e.deltaY / scale();
      if (lastSceneKey) previewCamera();
      else scheduleRender();
      return;
    }
    if (e.deltaY) {
      // Chromium combines queued wheel notches (e.g. -100,-100 → -200).
      // Preserve those steps while coalescing only the expensive repaint.
      const magnitude = e.deltaMode ? 1 : Math.abs(e.deltaY) >= 40
        ? Math.max(1, Math.round(Math.abs(e.deltaY) / 100))
        : Math.max(0.01, Math.abs(e.deltaY) / 100);
      zoomStep((e.deltaY < 0 ? 1 : -1) * magnitude, coord(e));
    }
  },
  { passive: false },
);
// Apply every wheel delta to the view immediately, but publish at most one
// scene per animation frame. Before an edit can hit-test the scene, bring the
// DOM to that exact view so an immediate click never targets stale labels.
window.addEventListener('pointerdown', (event) => {
  if (cameraFramePending && event.button !== 1 && tool !== 'pan' && !touchTools.pan && !isPlanet(project) &&
      map.contains(event.target)) {
    if (!cameraSceneCurrent() || cameraOverlayScale !== scale()) render();
    else transformPaintedView();
  }
}, true);

function chooseLayer(id, action) {
  if(action==='fill'){
    // Changing a scatter destination changes inspector navigation, not map
    // geometry. Keep the fill page and its prepared worker snapshot alive.
    active=id;drawingCategory=id;lastEditableCategory=id;
    selected=[];markNodes(null,[]);nodeSelection=null;bridgeSelection=null;
    dirty=true;fillUI?.onLayerChange();panels();render();return;
  }
  if (!action && layerPicker?.restyleCategory?.(id)) return;
  if (action === 'favorite') {
    edit(() => {
      const favorites = favoriteLayers(settings(project).favorites);
      if (favorites.has(id)) favorites.delete(id);
      else favorites.add(id);
      project.extensions.display = { ...project.extensions.display, favorites: [...favorites] };
    }, '设为常用');
    return;
  }
  if (['opacity', 'visible', 'view'].includes(action)) refreshedReferenceProject = null;
  if (action === 'opacity') {
    const anchor = id.startsWith('group:')
      ? document.querySelector(`[data-group="${CSS.escape(id.slice(6))}"][data-action="opacity"]`)
      : isReferenceLayerKey(id)
        ? document.querySelector(`[data-reference-layer="${CSS.escape(id.slice(10))}"] [data-action="opacity"]`)
      : document.querySelector(`[data-category="${CSS.escape(id)}"] [data-action="opacity"]`);
    const control = anchor;
    return showLayerOpacity(project, id, control, (value) => {
      project.extensions.layers ??= {};
      project.extensions.layers.opacity ??= {};
      project.extensions.layers.opacity[id] = value;
      dirty = true;
      contentRevision++;
      lastSceneKey = '';
      render();
      panels();
    });
  }
  try {
    if (isReferenceLayerKey(id)) {
      const reference = project.references.find((item) => referenceLayerKey(item.id) === id);
      if (!reference) return;
      if (!action || action === 'edit') return selectReference(reference.id, { transform: action === 'edit' });
      if (action === 'remove') {
        edit(() => {
          project.references = project.references.filter((item) => item !== reference);
          removeFeatures(project, project.features.filter((feature) =>
            feature.extensions?.svgSource?.refId === reference.id).map((feature) => feature.id));
          referenceSelection = null;
        }, '删除图片');
        return;
      }
      if (action === 'visible') {
        hidden.has(id) ? hidden.delete(id) : hidden.add(id);
        if (hidden.has(id)) referenceSelection = null;
      } else if (action === 'lock') {
        locked.has(id) ? locked.delete(id) : locked.add(id);
      } else if (action === 'view') viewOnly = viewOnly === id ? null : id;
      project.extensions.layers = { ...project.extensions.layers, hidden: [...hidden], locked: [...locked], viewOnly };
      invalidateScene();
      render();
      panels();
      return;
    }
    if (isGroupKey(id)) {
      const group = id.slice(6),
        first = projectCategories(project).find((c) => c.group === group);
      if (action === 'view') {
        viewOnly = viewOnly === id ? null : id;
        if (first) active = first.id;
        selected = selected.filter((fid) => visible(featureById(fid)));
        project.extensions.layers = { ...project.extensions.layers, hidden: [...hidden], locked: [...locked], viewOnly };
        invalidateScene();
        render();
        panels();
        return;
      }
      cancelClick();
      if (action === 'visible') {
        hidden.has(id) ? hidden.delete(id) : hidden.add(id);
        selected = selected.filter((fid) => visible(featureById(fid)));
      } else if (action === 'lock') {
        locked.has(id) ? locked.delete(id) : locked.add(id);
        selected = [];
      }
      project.extensions.layers = { ...project.extensions.layers, hidden: [...hidden], locked: [...locked], viewOnly };
      invalidateScene();
      render();
      panels();
      return;
    }
    if (action === 'view') {
      viewOnly = viewOnly === id ? null : id;
      active = id;
      selected = selected.filter((fid) => visible(featureById(fid)));
      project.extensions.layers = { ...project.extensions.layers, hidden: [...hidden], locked: [...locked], viewOnly };
      invalidateScene();
      render();
      panels();
      return;
    }
    if (!action) {
      drawingCategory = id;
      markNodes(null, []);
    }
    cancelClick();
    if (action === 'visible') {
      hidden.has(id) ? hidden.delete(id) : hidden.add(id);
      selected = selected.filter((fid) => visible(featureById(fid)));
    } else if (action === 'lock') {
      locked.has(id) ? locked.delete(id) : locked.add(id);
      selected = [];
    } else {
      document.activeElement?.blur();
      active = id;
      if (typeof id === 'string' && id.startsWith('label_')) {
        activeLabelPlace = id.slice(6);
        project.extensions.display = { ...project.extensions.display, activeLabelPlace };
      }
      engineeringUI?.onLayerChange(id);
      fillUI?.onLayerChange();
      if (category(id)?.group !== '底图' && !id.startsWith('svg_')) lastEditableCategory = id;
      selected = [];
      nodeSelection = null;
      bridgeSelection = null;
      if (['line', 'polygon', 'point'].includes(tool)) setTool(category(id).geometry);
    }
    // Relation overlays read project.extensions.layers during render(), while
    // ordinary features read the in-memory hidden/locked sets. Persist the
    // layer state before rendering so both update in the same frame.
    project.extensions.layers = { ...project.extensions.layers, hidden: [...hidden], locked: [...locked], viewOnly };
    invalidateScene();
    render();
    panels();
  } finally {
    dirty = true;
    contentRevision++;
  }
}
function choosePlanetLayer(key, action, anchor = null) {
  if (!key || !planetUI || !isPlanet(project)) return;
  const layers = project.extensions.layers ??= {},
    hiddenSet = new Set(layers.hidden || []),
    opacityAnchor = anchor || document.querySelector(`[data-planet-key="${CSS.escape(key)}"][data-action="opacity"]`);
  if (action === 'opacity') {
    const control = opacityAnchor;
    return showLayerOpacity(project, key, control, (value) => {
      project.extensions.layers.opacity ??= {};
      project.extensions.layers.opacity[key] = value;
      dirty = true;
      contentRevision++;
      lastSceneKey = '';
      planetUI.invalidateLayers?.();
      render();
      panels();
    });
  }
  if (action === 'lock') {
    const locks = new Set(layers.locked || []);
    locks.has(key) ? locks.delete(key) : locks.add(key);
    locked = locks;
    project.extensions.layers = { ...layers, locked: [...locks] };
    dirty = true;
    contentRevision++;
    planetUI.invalidateLayers?.();
    panels();
    return;
  }
  if (action === 'visible') {
    hiddenSet.has(key) ? hiddenSet.delete(key) : hiddenSet.add(key);
    if (hiddenSet.has(key) && viewOnly === key) viewOnly = null;
  } else if (action === 'view') {
    viewOnly = viewOnly === key ? null : key;
    hiddenSet.delete(key);
  } else return;
  project.extensions.layers = { ...layers, hidden: [...hiddenSet], viewOnly };
  hidden = hiddenSet;
  dirty = true;
  contentRevision++;
  invalidateScene();
  planetUI.invalidateLayers?.();
  render();
  panels();
}
function referenceForLayer(id) {
  return isPlanet(project) ? planetAtlas(project).references[id] : project.references.find(reference => reference.id === id);
}
function renameLayerReference(reference, name) {
  if (!name || name === reference.name) return;
  if (isPlanet(project)) return planetUI.renameReference(reference.id, name);
  const family = project.extensions.planetOrigin && referenceFamilyId(reference);
  edit(() => {
    for (const item of project.references)
      if (item === reference || family && referenceFamilyId(item) === family) item.name = name;
  }, '重命名图片', { rasterReferenceOnly: true });
}
function moveLayerReferences(source, target, after) {
  const geographic = isPlanet(project), atlas = geographic && planetAtlas(project);
  const order = geographic ? atlas.referenceOrder : project.references.map(reference => reference.id).reverse();
  const records = geographic ? atlas.references : Object.fromEntries(project.references.map(reference => [reference.id, reference]));
  const family = geographic || project.extensions.planetOrigin
    ? id => records[id] ? referenceFamilyId(records[id]) : id : undefined;
  const next = moveReferenceLayers(order, source, target, after, family);
  if (next === order) return;
  edit(() => {
    if (atlas) atlas.referenceOrder = next;
    else project.references.splice(0, project.references.length, ...next.reverse().map(id => records[id]));
  }, '调整图片顺序', geographic ? undefined : { rasterReferenceOnly: true });
}
$('layerList').addEventListener('dblclick', event => {
  const label = event.target.closest('[data-reference-layer] > .layer-name');
  if (!label || label.tagName !== 'SPAN') return;
  const { referenceLayer: id } = label.parentElement.dataset;
  const reference = referenceForLayer(id);
  if (!reference) return;
  event.preventDefault();
  if (referenceSelection !== id || transformOpen) selectReference(id);
  const current = $('layerList').querySelector(`[data-reference-layer="${CSS.escape(id)}"] > .layer-name`);
  if (current?.tagName !== 'SPAN') return;
  const owner = project;
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'layer-name reference-layer-name-editor';
  field.dataset.noTranslate = '';
  field.title = current.title;
  field.setAttribute('aria-label', t('名称'));
  field.value = reference.name || reference.fileName || current.textContent;
  const original = field.value.trim();
  let cancelled = false;
  field.addEventListener('keydown', event => {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    cancelled = event.key === 'Escape';
    field.blur();
  });
  field.addEventListener('blur', () => {
    field.replaceWith(current);
    if (!cancelled && owner === project && field.value.trim() !== original) {
      const selectedReference = referenceForLayer(id);
      if (selectedReference) renameLayerReference(selectedReference, field.value.trim());
    }
  }, { once: true });
  current.replaceWith(field);
  field.focus({ preventScroll: true });
  field.select();
});
$('layerList').onpointerdown = (e) => {
  if (mobile && (e.pointerType === 'touch' || e.target.closest('[data-layer-style],[data-category-style]') || mobileLayerTarget)) return;
  if (e.button !== 0 || e.target.matches('input')) return;
  const planetReference = e.target.closest('[data-planet-reference]');
  if (planetReference) {
    const action = e.target.closest('[data-action]')?.dataset.action;
    const key = e.target.closest('[data-planet-key]')?.dataset.planetKey;
    if (action === 'edit') {
      e.preventDefault();
      document.activeElement?.blur();
      planetUI?.selectReference?.(key || planetReference.dataset.planetReference, { transform: true });
      return;
    }
    if (action === 'remove') {
      e.preventDefault();
      document.activeElement?.blur();
      planetUI?.removeReference?.(key || planetReference.dataset.planetReference);
      return;
    }
    if (action && key) {
      e.preventDefault();
      document.activeElement?.blur();
      choosePlanetLayer(key, action, e.target.closest('[data-action]'));
    }
    return;
  }
  const planetGroup = e.target.closest('[data-planet-key]');
  if (planetGroup) {
    e.preventDefault();
    document.activeElement?.blur();
    choosePlanetLayer(planetGroup.dataset.planetKey, planetGroup.dataset.action, planetGroup);
    return;
  }
  const groupButton = e.target.closest('[data-group][data-action]');
  if (groupButton) {
    e.preventDefault();
    document.activeElement?.blur();
    chooseLayer(groupKey(groupButton.dataset.group), groupButton.dataset.action);
    return;
  }
  const referenceRow = e.target.closest('[data-reference-layer]');
  if (referenceRow) {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    e.preventDefault();
    document.activeElement?.blur();
    chooseLayer(referenceLayerKey(referenceRow.dataset.referenceLayer), action);
    return;
  }
  const row = e.target.closest('[data-category]');
  if (!row) return;
  const id = row.dataset.category,
    action = e.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  e.preventDefault();
  document.activeElement?.blur();
  chooseLayer(id, action);
};
$('layerList').onclick = (e) => {
  if (mobileLayerAction(e)) return;
  if (e.target.matches('input')) return;
  const touch = mobile && (e.pointerType === 'touch' || e.sourceCapabilities?.firesTouchEvents);
  const activate = e.detail === 0 || touch;
  if (touch && document.activeElement === $('layerSearch')) document.activeElement.blur();
  const planetReference = e.target.closest('[data-planet-reference]');
  if (planetReference) {
    const action = e.target.closest('[data-action]')?.dataset.action;
    const key = e.target.closest('[data-planet-key]')?.dataset.planetKey;
    if (action === 'edit' && activate) planetUI?.selectReference?.(key || planetReference.dataset.planetReference, { transform: true });
    else if (action === 'remove' && activate) planetUI?.removeReference?.(key || planetReference.dataset.planetReference);
    else if (action && key && activate)
      choosePlanetLayer(key, action, e.target.closest('[data-action]'));
    else if (e.detail !== 0 && !e.target.closest('[data-action]') &&
        (referenceSelection !== planetReference.dataset.planetReference || transformOpen))
      planetUI?.selectReference?.(planetReference.dataset.planetReference);
    return;
  }
  const planetGroup = e.target.closest('[data-planet-key]');
  if (planetGroup) {
    // Real pointer clicks were already committed by the capture handler;
    // retain this branch for programmatic `.click()` calls used by menus and
    // keyboard access, whose click detail is zero.
    if (activate)
      choosePlanetLayer(planetGroup.dataset.planetKey, planetGroup.dataset.action, planetGroup);
    return;
  }
  const expand = e.target.closest('[data-expand]');
  if (expand) {
    const group = expand.dataset.expand;
    if (expandedGroups.has(group)) expandedGroups.delete(group);
    else expandedGroups.add(group);
    panels();
    return;
  }
  if (!activate) {
    const referenceRow = e.target.closest('[data-reference-layer]');
    if (referenceRow && !e.target.closest('[data-action]'))
      chooseLayer(referenceLayerKey(referenceRow.dataset.referenceLayer));
    const row = e.target.closest('[data-category]');
    if (row && !e.target.closest('[data-action]')) chooseLayer(row.dataset.category);
    return;
  }
  const groupButton = e.target.closest('[data-group][data-action]');
  if (groupButton) {
    chooseLayer(groupKey(groupButton.dataset.group), groupButton.dataset.action);
    return;
  }
  const referenceRow = e.target.closest('[data-reference-layer]');
  if (referenceRow) {
    chooseLayer(referenceLayerKey(referenceRow.dataset.referenceLayer), e.target.closest('[data-action]')?.dataset.action);
    return;
  }
  const row = e.target.closest('[data-category]');
  if (row) chooseLayer(row.dataset.category, e.target.closest('[data-action]')?.dataset.action);
};
document
  .querySelectorAll('[data-tool]')
  .forEach(
    (b) =>
      (b.onclick = () =>
        b.dataset.tool === 'draw'
          ? runCommand('draw')
          : setTool(
              ['box', 'insert'].includes(b.dataset.tool) && tool === b.dataset.tool ? 'select' : b.dataset.tool,
              false,
              { preserveSelection: b.dataset.tool === 'insert' },
            )),
  );
$('fit').onclick = fit;
$('zoomIn').onclick = () => zoom(0.8);
$('zoomOut').onclick = () => zoom(1.25);
$('grid').onchange = () => {
  if (isPlanet(project)) project.extensions.planet.graticule = $('grid').checked;
  else project.extensions.gridVisible = $('grid').checked;
  render();
};
let historyWork = Promise.resolve();
function applyHistoryPoint(entry, redo) {
  if (redo) {
    if (entry.nodeId) project.nodes[entry.nodeId] = { ...entry.point };
    project.features.push(entry.feature);
  } else {
    project.features.pop();
    if (entry.nodeId) delete project.nodes[entry.nodeId];
    selected = selected.filter(id => id !== entry.feature.id);
  }
  return { pointOnly: true, appendOnly: redo, removedPoint: redo ? null : entry,
    nodeIds: entry.nodeId ? new Set([entry.nodeId]) : null };
}
function replayLocalHistory(redo, stack) {
  const journal = localHistory;
  if (journal?.project !== project || journal.revision !== contentRevision ||
      journal.depth !== history.length) return false;
  const source = redo ? journal.redo : journal.undo, destination = redo ? journal.undo : journal.redo;
  const entry = source.at(-1);
  if (!entry) return false;
  if (entry.feature && (redo ? !!featureById(entry.feature.id) : project.features.at(-1) !== entry.feature))
    return false;
  if (entry.references && (!isPlanet(project) || entry.references.some(({ before, after }) =>
    planetAtlas(project).references[before.id] !== (redo ? before : after))))
    return false;
  (redo ? history : future).push(historyState());
  stack.pop();
  let options;
  if (entry.name) {
    project.name = redo ? entry.name.after : entry.name.before;
    options = { projectName: true };
  } else if (entry.references) {
    const atlas = planetAtlas(project);
    const references = entry.references.map(({ before, after }) => redo ? after : before);
    for (const reference of references) {
      if (entry.namesOnly) atlas.references[reference.id] = reference;
      else insertPlanetReference(project, reference, atlas.referenceOrder[atlas.referenceOrder.indexOf(reference.id) + 1]);
    }
    options = { planetReferenceIds: references.map(reference => reference.id), planetReferenceNamesOnly: entry.namesOnly };
  } else if (entry.waterNode) {
    const { featureId, nodeId, before, after } = entry.waterNode;
    project.nodes[nodeId] = { ...(redo ? after : before) };
    options = { nodeIds: new Set([nodeId]), geometryFeatureIds: [featureId],
      railwaysUnchanged: true, unchangedRoads: true, nodeOwnershipUnchanged: true };
  } else if (entry.styles) {
    for (const item of entry.styles) item.feature.style = structuredClone(redo ? item.after : item.before);
    options = { styleFeatureIds: entry.styles.map(item => item.feature.id) };
  } else {
    options = applyHistoryPoint(entry, redo);
  }
  if (!entry.name && !entry.references && !sketchUI?.active())
    setTool('select', false, { deferRender: true, preserveFill: !!fillUI?.isOpen(), railway: !!railwayUI?.isActive() });
  changed(undefined, { ...options, replaying: true });
  destination.push(source.pop());
  journal.revision = contentRevision;
  journal.depth = history.length;
  return true;
}
function stepHistory(redo, preserveEngineering = false) {
  historyWork = historyWork
    .catch(() => {})
    .then(async () => {
      const stack = redo ? future : history;
      if (!stack.length || draft.length || drag) return;
      const target = stack.at(-1);
      if (target.sessionHistory) {
        const start = window.__ofmpTraceHistory && performance.now();
        let options = target.options;
        if (target.point) {
          const entry = target.point;
          // An intervening geometry patch may have replaced the live record.
          // The id, rather than its JS object identity, still owns the tail.
          if (!redo && project.features.at(-1)?.id !== entry.feature.id)
            throw Error('历史记录中的对象与当前项目不一致');
          if (!redo) entry.feature = project.features.at(-1);
          options = applyHistoryPoint(entry, redo);
        } else project[target.field] = redo ? target.after : target.before;
        (redo ? history : future).push(stack.pop());
        const refreshInspector = tool !== 'select' || !!nodeSet.size || !!referenceSelection;
        if (!preserveEngineering && !sketchUI?.active() && (target.point || (target.field === 'extent' && refreshInspector)))
          setTool('select', false, { deferRender: true, preserveFill: !!fillUI?.isOpen(), railway: !!railwayUI?.isActive() });
        changed(undefined, { ...options, replaying: true, refreshInspector });
        if (start) (window.__ofmpHistoryTiming ||= []).push({ started: start, mode: 'delta',
          nodes: target.point?.nodeId ? 1 : 0, features: target.point ? 1 : 0, changed: performance.now() - start });
        return;
      }
      if (!preserveEngineering && replayLocalHistory(redo, stack)) return;
      const before = project,
        rev = contentRevision;
      const trace = window.__ofmpTraceHistory ? { started: performance.now() } : null;
      const data = await readHistoryData(target);
      if (!data || project !== before || contentRevision !== rev || draft.length || drag ||
          (redo ? future : history) !== stack) return;
      const current = snapshot();
      const currentRef = historyState();
      if (trace) trace.captured = performance.now() - trace.started;
      const patch = historyCodec.prepareTransition(project, current, data);
      if (trace) trace.diffed = performance.now() - trace.started;
      const preferences = ['railwayTool','railwayLayout','platformTool','fill','smartFill','buildingGenerator','transformPreferences','referenceTransformPreferences','engineeringSettings','circle'];
      const savedPreferences = preferences.filter(key => project.extensions?.[key] !== undefined)
        .map(key => [key, project.extensions[key]]);
      const realRailway = project.extensions?.display?.smoothRealRailway, defaults = project.defaults;
      const affected = [...patch.changed.values()];
      const removedNodes = [...patch.nodes].filter(([, point]) => point === undefined).map(([id]) => id);
      forgetNodeWindows(project, affected.map(item => item.before).filter(Boolean), removedNodes);
      historyCodec.applyTransition(project, patch);
      const restored = project;
      (redo ? history : future).push(currentRef);
      stack.pop();
      let retainedPreferences=false;
      if (planetFileName && restored.name !== planetFileName) {
        restored.name = planetFileName;
        retainedPreferences = true;
      }
      for (const [key, value] of savedPreferences) {
        if (patch.extKeys.has(key) && JSON.stringify(restored.extensions?.[key]) !== JSON.stringify(value)) retainedPreferences = true;
        restored.extensions[key] = value;
      }
      if (realRailway !== undefined && realRailway !== restored.extensions?.display?.smoothRealRailway) {
        (restored.extensions.display ??= {}).smoothRealRailway = realRailway;
        retainedPreferences = true;
      }
      if (defaults && Object.hasOwn(patch.fields, 'defaults')) {
        if (JSON.stringify(restored.defaults) !== JSON.stringify(defaults)) retainedPreferences = true;
        restored.defaults = defaults;
      }
      if (Object.hasOwn(patch.fields, 'references') || affected.some(({ before, after }) =>
        before?.extensions?.svgSource || after?.extensions?.svgSource)) markSVGSourceChanged(project);
      syncSnapSettings();
      const nodeIds = new Set(patch.nodes.keys());
      if (patch.extKeys.has('customLayers') || affected.some(({ before, after }) =>
        isAdministrativeBoundary(before, project) || isAdministrativeBoundary(after, project)) ||
        [...nodeIds].some(id => [...(tileCache.sourceNodeOwners?.get(id) || [])].some(owner =>
          isAdministrativeBoundary(tileCache.sourceById?.get(owner), project)))) primeAdministrativeTopology(project);
      if (trace) trace.topology = performance.now() - trace.started;
      if (selected.length) {
        const available = new Set(project.features.map(f => f.id));
        selected = selected.filter(id => available.has(id));
      }
      nodeSelection = null;
      continuing = null;
      const refreshInspector = tool !== 'select' || !!nodeSet.size || !!referenceSelection;
      if (!preserveEngineering && !sketchUI?.active())
        setTool('select', false, { deferRender: true,preserveFill:!!fillUI?.isOpen(), railway:!!railwayUI?.isActive() });
      const partialIndex = !patch.extKeys.size && !patch.styleContextChanged && !Object.hasOwn(patch.fields, 'styles');
      const unchangedRoads = partialIndex && !patch.nodes.size && affected.every(({ before, after }) =>
        before?.geometry !== 'line' && after?.geometry !== 'line');
      const extentOnly = partialIndex && !isPlanet(project) && !nodeIds.size && !affected.length &&
        Object.keys(patch.fields).length === 1 && Object.hasOwn(patch.fields, 'extent');
      changed(undefined, { replaying: true, unchangedRoads, nodeIds, extentOnly, refreshInspector,
        historyChanges: partialIndex ? patch.changed : null,
        ...(retainedPreferences ? {} : { restoredData: data, restoredRef: target }) });
      if (trace) {
        trace.mode = 'delta';
        trace.nodes = patch.nodes.size;
        trace.features = patch.changed.size;
        trace.changed = performance.now() - trace.started;
        (window.__ofmpHistoryTiming ||= []).push(trace);
      }
      if (!preserveEngineering) engineeringUI?.syncFromProject();
    })
    .catch((error) => {
      console.error('[B3] stepHistory 恢复失败', {
        project: project?.id,
        history: history.length,
        future: future.length,
        assets: historyCodec.assetIds().length,
        error: error.message,
        stack: error.stack,
      });
      notify('读取历史记录失败：' + error.message);
    });
  return historyWork;
}
$('undo').onclick = async () => {
  if (mobile && mobileDrawing() && !$('androidUndoNode').disabled) return $('androidUndoNode').click();
  if(railwayUI?.cancelDraft())return;
  if (engineeringUI?.isActive() && await engineeringUI.undo()) return;
  cancelClick();
  if (draft.length) {
    if (continuing && draft.length === 1) {
      setTool('select');
      return;
    }
    if (drag?.type === 'freehand') drag = null;
    const before = draftSteps.pop();
    if (before === undefined) draft.pop();
    else draft.length = before;
    hover = null;
    if (!draft.length) setTool('select',false,{railway:!!railwayUI?.isActive(),preserveFill:!!fillUI?.isOpen()});
    else render();
    return;
  }
  return stepHistory(false);
};
$('redo').onclick = async () => {
  if (mobile && mobileDrawing() && !$('androidRedoNode').disabled) return $('androidRedoNode').click();
  return engineeringUI?.isActive() && await engineeringUI.redo() || stepHistory(true);
};
$('projectName').onchange = (e) => {
  const name = e.target.value.trim() || defaultMapName();
  const label = '重命名地图';
  const options = { projectName: !isPlanet(project) };
  if (sessionHistoryEnabled && options.projectName) setSessionHistoryField('name', name, label, options);
  else edit(() => (project.name = name), label, options);
};
$('resize').onclick = () => {
  const width = +$('mapWidth').value,
    height = +$('mapHeight').value;
  if (![width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 1e9)) return notify('请输入有效尺寸');
  const extent = { width, height };
  const options = !isPlanet(project) ? { extentOnly: true, railwaysUnchanged: true, administrativeUnchanged: true } : undefined;
  if (sessionHistoryEnabled && options) setSessionHistoryField('extent', extent, '修改项目设置', options);
  else edit(() => (project.extent = extent), undefined, options);
  fit();
};
async function saveFile(name, data, type = 'application/json') {
  if (window.desktop) return window.desktop.save(name, data);
  const dataType = typeof data === 'string' && /^data:([^;]+);base64,/.exec(data);
  const blob = dataType
    ? new Blob([dataURLBytes(data)], { type: dataType[1] })
    : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
const filename = () => project.name.replace(/[<>:"/\\|?*]/g, '_');
let openedProjectFile = null;
async function saveProjectFile(saveAs = false) {
  document.activeElement?.blur();
  const savedProject = project, savedRevision = revision;
  try {
    const name = filename() + '.ofmp';
    const data = serializeProject(roadMetricsForSave(project));
    const saved = window.desktop?.saveProject
      ? await window.desktop.saveProject(name, data, saveAs, savedProject.id)
      : await saveFile(name, data);
    if (saved) {
      if (typeof saved === 'string' && project === savedProject) {
        openedProjectFile = { id: project.id, path: saved };
        if (isPlanet(project)) {
          project.name = planetFileName = projectFileName(saved);
          snapshotCache = persistedSnapshot = null;
          $('projectName').value = $('caption').textContent = project.name;
          document.title = project.name + ' — OFMP 1.0';
        }
      }
      await advanced?.flush();
      dirty = revision !== savedRevision;
      $('saveState').textContent = dirty ? '项目已保存 · 有新更改' : '项目已保存';
      notify('项目已保存');
    }
    return !!saved && !dirty;
  } catch (e) {
    notify('保存失败：' + e.message); return false;
  }
}
async function exportStyleFile() {
  try {
    const bytes = createStyleArchive(styleBundle(project));
    const ok = await saveFile(filename() + '.style', bytesDataURL(bytes, 'application/zip'));
    if (ok) notify('样式已导出');
  } catch (error) {
    notify('样式导出失败：' + error.message);
  }
}
function importStyleFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'styleFileImport';
  input.accept = '.json,.zip,.style,application/json,application/zip';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const bundle = readStyleFile(await file.arrayBuffer());
      edit(() => applyStyleBundle(project, bundle), '导入样式');
      invalidateScene();
      render();
      panels();
      notify(bundle.recoveredLayers?.length ? `样式已导入，${bundle.recoveredLayers.length} 个缺失或损坏图层已采用 OSM 默认样式` : '样式已导入');
    } catch (error) {
      notify('样式导入失败：' + error.message);
    }
  };
  input.hidden=true;document.body.append(input);
  input.oncancel=()=>input.remove();
  input.addEventListener('change',()=>input.remove(),{once:true});
  input.click();
}
async function applyBuiltInStyle(id) {
  let bundle;
  try {bundle=await loadStylePreset(id);} catch(error) {notify('预设样式导入失败：'+error.message);return;}
  if (edit(() => applyStyleBundle(project, bundle, { replace: true, preset: true }), '应用预设样式', { styleOnly: true }))
    notify('预设样式已应用');
}
$('save').onclick = () => saveProjectFile(false);
$('saveAs').onclick = () => saveProjectFile(true);
async function saveBeforeNewProject() {
  document.activeElement?.blur();
  if (!dirty) return true;
  const current = project, savedRevision = revision;
  try {
    const data = JSON.stringify(current);
    const result = window.desktop?.autosave
      ? await window.desktop.autosave(data)
      : (localStorage.setItem('ofmp.recovery', data), { savedToProject: false });
    if (!result) return false;
    await advanced?.flush();
    if (project !== current || revision !== savedRevision) return false;
    dirty = false;
    $('saveState').textContent = result.savedToProject ? '项目已自动保存' : '恢复文件已保存';
    return true;
  } catch (error) {
    notify('自动保存失败：' + error.message);
    return false;
  }
}
async function startNewProject(planet=false){if(!await saveBeforeNewProject())return false;return planet?planetDialog(null,v=>loadProject(createPlanet(v))):newMapDialog(loadProject);}
$('new').onclick = async () => {
  await startNewProject(false);
};
$('open').onclick = async () => {
  if (window.desktop?.openProject) {
    try {
      const result = await window.desktop.openProject();
      if (result && await openDesktopProject(result) && mobile) await saveAndroidLibraryProject();
    } catch (e) {
      startScreen?.show('打开失败：' + e.message);
      notify('打开失败：' + e.message);
    }
  } else $('fileOpen').click();
};
window.desktop?.onProjectReading?.(() => {
  if (!startScreen?.active()) return;
  startScreen.loading('正在读取地图…');
  void preloadStartupNames();
});
async function openDesktopProject(result){
  if(dirty&&!confirm(t('打开其他项目？当前更改将保留在自动恢复文件中，请先保存需要保留的内容。')))return false;
  let incomingId, incomingName, importedOsm = false;
  const open = async () => {
    const raw = result.project ?? result.data;
    let incoming;
    if (typeof raw === 'string' && isOsmXml(raw)) {
      // `.osm` 文件直接导入成一个新的平面项目；oid 保留 XML id。
      const imported = importOsmXml(raw, {
        name: (result.path || result.name || 'OSM 导入').replace(/^.*[\\/]/, '').replace(/\.(osm|xml)$/i, ''),
      });
      incoming = imported.project;
      importedOsm = true;
      const missing = imported.warnings.find((warning) => warning.code === 'relation-missing-members');
      if (missing) notify(`OSM 导入完成：${missing.count} 个关系成员位于文件范围外，已跳过`);
      else if (imported.warnings.length) notify(`OSM 导入完成，有 ${imported.warnings.length} 条提示`);
    } else incoming = result.project ?? JSON.parse(result.data);
    if (result.token && !importedOsm && (typeof incoming?.id !== 'string' || !/^[\w-]{1,100}$/.test(incoming.id)))
      throw Error('项目数据无效');
    incomingId = incoming.id;
    incomingName = incoming.name;
    const filePath = importedOsm ? '' : result.path || result.name || '';
    const state = await window.desktop?.planetEditState?.();
    if (state && (incoming.id === state.parentId || incoming.id === state.localId)) {
      const parent = await window.desktop.recoverProject(state.parentId, !state.done);
      const parentPath = incoming.id === state.parentId ? filePath : '';
      if (parent && state.done) return loadProject(JSON.parse(parent.data), { keepPlanetEdit: true, filePath: parentPath });
      const local = parent && await window.desktop.recoverProject(state.localId, true);
      if (local && await loadRecoveredPlanetEdit(JSON.parse(local.data), JSON.parse(parent.data), state.view, parentPath)) return;
    }
    const origin = resumablePlanetOrigin(incoming);
    if (origin && state?.localId !== incoming.id) {
      const parent = await window.desktop?.recoverProject?.(origin.atlasProjectId);
      if (parent && await loadRecoveredPlanetEdit(incoming, JSON.parse(parent.data))) return;
    }
    return loadProject(incoming, { filePath });
  };
  if (startScreen?.active()) {
    startScreen.loading('正在读取地图…');
    void preloadStartupNames();
    await welcomeFrame();
    await open();
  } else await runProgress('打开项目', open);
  openedProjectFile = importedOsm ? null : { id: incomingId, path: result.path || result.name || '' };
  if(result.token && !importedOsm) await window.desktop.projectOpened?.(result.token, { id: incomingId, name: incomingName });
  return true;
}
$('fileOpen').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const diskPath = window.desktop?.filePath?.(file);
    const result = diskPath
      ? await window.desktop.openProject(diskPath)
      : { data: await file.text(), name: file.name };
    if (result && await openDesktopProject(result) && mobile) await saveAndroidLibraryProject();
  } catch (error) {
    startScreen?.show('打开失败：' + error.message);
    notify('打开失败：' + error.message);
  }
  e.target.value = '';
};
async function importOsmData() {
  try {
    if (window.desktop?.openProject) {
      const result = await window.desktop.openProject(undefined, 'osm');
      if (result && await openDesktopProject(result) && mobile) await saveAndroidLibraryProject();
    } else $('fileOsm').click();
  } catch (error) {
    startScreen?.show('导入 OSM 失败：' + error.message);
    notify('导入 OSM 失败：' + error.message);
  }
}
async function importOfmpProject() {
  try {
    if (window.desktop?.openProject) {
      const result = await window.desktop.openProject(undefined, 'ofmp');
      if (result && await openDesktopProject(result) && mobile) await saveAndroidLibraryProject();
    } else $('fileOpen').click();
  } catch (error) {
    startScreen?.show('打开失败：' + error.message);
    notify('打开失败：' + error.message);
  }
}
$('fileOsm').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const diskPath = window.desktop?.filePath?.(file);
    const result = diskPath
      ? await window.desktop.openProject(diskPath, 'osm')
      : { data: await file.text(), name: file.name };
    if (result && await openDesktopProject(result) && mobile) await saveAndroidLibraryProject();
  } catch (error) {
    startScreen?.show('导入 OSM 失败：' + error.message);
    notify('导入 OSM 失败：' + error.message);
  }
  e.target.value = '';
};
const importer = installImport({
  planetAnchor: placement => planetUI.imageImportAnchor(placement),
  importTerrain: (name, data, importImage) => terrainImport(() => project, () => view, edit, notify, name, data, importImage),
  importProject: (file) =>
    importProjectFile(file, {
      getProject: () => project,
      edit,
      placeOnPlanet: (input) => planetUI.importFile(input),
      materializeReference:(reference,data)=>planetUI.materializeLocalSVG(reference,data),
      onDone: fit,
    }),
  getProject: () => project,
  getView: () => view,
  getActive: () => active,
  edit,
  onDone: (id, placement) => {
    // Import adds locked image layers to the project. Refresh the UI's layer
    // sets too, so the first unlock removes that lock instead of adding it.
    hidden = new Set(project.extensions.layers?.hidden || []);
    locked = new Set(project.extensions.layers?.locked || []);
    viewOnly = project.extensions.layers?.viewOnly || null;
    // A planet import is archived into the atlas during the edit callback.
    // Refresh the atlas layer DOM in the same turn so the new basemap row is
    // visible immediately, rather than waiting for the next camera event.
    planetUI?.refresh?.();
    render();
    panels();
    // Planet references are imported into the atlas as bottom-map layers.
    // Do not immediately enter the transform inspector for an automatic
    // placement (especially GeoTIFF): overview must stay in its read-only
    // layout until the user explicitly clicks the layer's edit control.
    if (id && !isPlanet(project))
      selectReference(id);
    if (!isPlanet(project) && placement !== 'view') fit();
  },
  notify,
});
async function pasteImage() {
  const data = await window.desktop?.readClipboardImage?.();
  if (!data) return false;
  await importer.openData(data, '剪贴板图片.png');
  return true;
}
function imageFrom(src) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(Error('图片无法解码'));
    i.src = src;
  });
}
let planetExportRegion = null;
const exportDialogController = mapExportDialog(
  () => planetExportRegion ? planetUI.mapExportCatalog() : project,
  () => osmZoom(scale()),
);
function openMapExport(region = null) {
  planetExportRegion = region;
  exportDialogController.open();
  resetOsmExportBounds();
  updateExportFormatOptions();
  showFloatingDialog($('exportDialog'));
}
function androidChoice(id, title, icon, choices, selected, choose, setup) {
  if ($(id)) return;
  const dialog = document.createElement('dialog');
  dialog.id = id;
  dialog.className = 'android-exit-dialog android-choice-dialog';
  dialog.setAttribute('aria-label', title);
  const heading = document.createElement('header');
  heading.className = 'android-exit-heading';
  heading.innerHTML = `<span class="android-exit-mark">${androidIcon(icon)}</span><h2>${title}</h2>`;
  const form = document.createElement('form');
  form.className = 'android-choice-form';
  const rows = document.createElement('div');
  rows.className = 'android-choice-rows';
  for (const [value, label, symbol] of choices) {
    const row = document.createElement('label');
    const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'choice', value, checked: value === selected });
    row.innerHTML = androidIcon(symbol);
    row.append(document.createTextNode(label), radio);
    rows.append(row);
  }
  const details = document.createElement('div');
  const actions = document.createElement('div');
  actions.className = 'android-exit-actions';
  const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: '取消' });
  cancel.onclick = () => dialog.close();
  const apply = Object.assign(document.createElement('button'), { type: 'submit', textContent: '确认', className: 'primary' });
  actions.append(cancel, apply);
  form.append(rows, details, actions);
  form.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    dialog.close();
    Promise.resolve(choose(values.choice, values)).catch(error => notify(error.message));
  };
  setup?.(form, details);
  dialog.append(heading, form);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
async function openAndroidProjectImport() {
  const records = (await startScreen.listProjects()).sort((a, b) => b.modified - a.modified);
  if (!records.length) return notify('设备上没有可导入的存档');
  androidChoice('androidImportSaved', '从软件存档导入', 'open',
    records.map(record => [record.id, record.name, record.planet ? 'globe' : 'save']),
    records[0].id, async id => {
      const data = await startScreen.readProject(id);
      if (data) await importer.open(new File([data], records.find(record => record.id === id).name + '.ofmp', { type: 'application/json' }));
    });
}
function openAndroidImport() {
  const file = $('fileImport');
  file.dataset.originalAccept ??= file.accept;
  androidChoice('androidImportSource', '导入来源', 'import', [
    ['saved', '从软件存档导入', 'open'],
    ['image', '导入底图（图片 / PDF）', 'image'],
    ['osm', '导入 OSM 数据', 'map'],
    ['file', '导入自定义文件', 'import'],
  ], 'image', kind => {
    if (kind === 'saved') return openAndroidProjectImport();
    if (kind === 'osm') return $('fileOsm').click();
    file.accept = kind === 'image' ? 'image/*,.svg,.pdf,application/pdf,.tif,.tiff' : file.dataset.originalAccept;
    file.click();
  });
}
function planetExportOptions() {
  const planet = project.extensions.planet;
  if (mobile) return androidChoice('planetExportScopeDialog', '导出星球地图', 'image', [
    ['select', '在地图上框选区域', 'box'],
    ['coordinates', '输入经纬度范围', 'properties'],
    ['world', '全图（墨卡托投影）', 'globe'],
  ], 'select', (choice, values) => {
    if (choice === 'select') return planetUI.pickExportRegion();
    const bounds = Object.fromEntries(['west','east','south','north'].map(key => [key, Number(values[key])]));
    openMapExport(mercatorExportRegion(planet, choice === 'coordinates' ? bounds : null));
  }, (form, details) => {
    details.className = 'android-export-coordinates';
    const edges = [['west','西经度',-180], ['east','东经度',180],
      ['south','南纬度',-MAX_LATITUDE], ['north','北纬度',MAX_LATITUDE]];
    for (const [key, label, initial] of edges) {
      const row = document.createElement('label');
      row.textContent = label;
      row.append(Object.assign(document.createElement('input'), {
        name: key, type: 'number', step: 'any', required: true, value: initial,
      }));
      details.append(row);
    }
    const update = () => {
      details.hidden = form.elements.choice.value !== 'coordinates';
      for (const input of details.querySelectorAll('input')) input.disabled = details.hidden;
    };
    form.addEventListener('change', update);
    update();
  });
  const dialog = showForm({
    id: 'planetExportScopeDialog',
    title: '导出星球地图',
    fields: [{ id: 'planetExportScope', label: '导出范围', options: [
      ['select', '在地图上框选区域'], ['coordinates', '输入经纬度范围'], ['world', '全图（墨卡托投影）'],
    ], value: 'select' }, ...[
      ['west', '西经度', -180], ['east', '东经度', 180],
      ['south', '南纬度', -MAX_LATITUDE], ['north', '北纬度', MAX_LATITUDE],
    ].map(([id, label, value]) => ({ id, label, type: 'number', step: 'any', required: true, value }))],
    apply(values) {
      if (values.planetExportScope === 'select') planetUI.pickExportRegion();
      else {
        const bounds = Object.fromEntries(['west','east','south','north'].map(key => [key, Number(values[key])]));
        const region = mercatorExportRegion(planet, values.planetExportScope === 'coordinates' ? bounds : null);
        queueMicrotask(() => openMapExport(region));
      }
      return true;
    },
  });
  const select = dialog.querySelector('[name=planetExportScope]');
  const update = () => {
    for (const name of ['west','east','south','north']) {
      const input = dialog.querySelector(`[name=${name}]`);
      input.disabled = select.value !== 'coordinates';
      input.closest('label').hidden = input.disabled;
    }
  };
  select.addEventListener('change', update);
  update();
}
const OSM_EXPORT_NOTE = 'OSM 导出只写入 OSM 实体；对象样式、智能道路装配体、文字、底图和高程等 OFMP 私有数据不会保存，可能有信息损失。读入时的 oid 会尽量保留。';
function projectOsmExportBounds() {
  // Imported OSM projects keep the source bbox. Only that persisted reference
  // may fill the dialog; an unrelated previous export must never leak in.
  const source = project.extensions?.osmSource;
  const bbox = source?.bbox;
  if (!bbox || ![bbox.minlon, bbox.minlat, bbox.maxlon, bbox.maxlat].every(Number.isFinite))
    return null;
  const extent = source.extent;
  const stale = !extent ||
    Math.abs(Number(extent.width) - Number(project.extent.width)) > 1e-6 ||
    Math.abs(Number(extent.height) - Number(project.extent.height)) > 1e-6;
  return {
    topLeft: { lon: bbox.minlon, lat: bbox.maxlat },
    bottomRight: { lon: bbox.maxlon, lat: bbox.minlat },
    stale,
  };
}
function resetOsmExportBounds() {
  const bounds = projectOsmExportBounds();
  const values = bounds
    ? {
        exportOsmWest: bounds.topLeft.lon,
        exportOsmNorth: bounds.topLeft.lat,
        exportOsmEast: bounds.bottomRight.lon,
        exportOsmSouth: bounds.bottomRight.lat,
      }
    : { exportOsmWest: '', exportOsmNorth: '', exportOsmEast: '', exportOsmSouth: '' };
  for (const [id, value] of Object.entries(values)) {
    const input = $(id);
    if (input) input.value = String(value);
  }
  const note = $('exportOsmNote');
  if (note) {
    note.textContent = !bounds ? '当前项目没有地理参考，请填写画布左上角和右下角的经纬度；留空无法导出。'
      : bounds.stale ? '项目画布尺寸已改变，导入时的经纬度参考可能已失效；请确认坐标后再导出。'
        : OSM_EXPORT_NOTE;
  }
}
$('export').onclick = () => {
  if (isPlanet(project)) planetExportOptions();
  else openMapExport();
};
function updateExportFormatOptions() {
  const format = $('exportFormat').value;
  const osm = format === 'osm';
  $('exportImageQuality').disabled = osm || !['jpeg', 'webp'].includes(format);
  if (exportGalleryButton) exportGalleryButton.disabled = exportingMap || osm || !['png', 'jpeg', 'webp'].includes(format);
  for (const id of ['exportMapMode', 'exportZoom', 'exportWidth', 'exportImageQuality'])
    $(id).closest('label').hidden = osm;
  const layerHeading = document.querySelector('#exportDialog .export-layer-heading');
  if (layerHeading) layerHeading.hidden = osm;
  $('exportLayers').hidden = osm;
  $('exportMapNote').hidden = osm;
  $('exportOsmFields').hidden = !osm;
  $('exportOsmNote').hidden = !osm;
  if (osm) {
    $('exportLineColors').hidden = true;
  } else $('exportLineColors').hidden = $('exportMapMode').value !== 'line';
}
$('exportFormat').addEventListener('change', updateExportFormatOptions);
// Changing the map form can also restore its separately remembered format.
$('exportFormat').addEventListener('input', updateExportFormatOptions);
$('exportMapMode').addEventListener('change', updateExportFormatOptions);
let exportingMap = false;
const exportGalleryButton = mobile ? Object.assign(document.createElement('button'), {
  id: 'confirmGalleryExport', type: 'button', className: 'primary', textContent: '导出图片',
}) : null;
if (exportGalleryButton) {
  const footer = document.createElement('div');
  footer.className = 'android-export-actions';
  $('confirmExport').before(footer);
  footer.append(exportGalleryButton, $('confirmExport'));
  exportGalleryButton.onclick = () => exportMap(true);
}
$('confirmExport').onclick = () => exportMap(false);
async function exportMap(gallery) {
  if (exportingMap || (gallery && exportGalleryButton.disabled)) return;
  const format = $('exportFormat').value;
  exportingMap = true;
  $('confirmExport').disabled = true;
  if (exportGalleryButton) exportGalleryButton.disabled = true;
  try {
    await runProgress('导出地图', async (update) => {
      const region = planetExportRegion;
      const documentProject = planetUI?.parentProject() || project;
      const projectPath = await window.desktop?.projectPath?.(documentProject.id);
      const exportName = exportFileBase(documentProject, projectPath ||
        (openedProjectFile?.id === documentProject.id ? openedProjectFile.path : ''));
      if (format === 'osm') {
        if (isPlanet(project)) throw Error('星球总览请先进入局部窗口后再导出 OSM');
        const raw = ['exportOsmWest', 'exportOsmNorth', 'exportOsmEast', 'exportOsmSouth']
          .map((id) => $(id).value);
        if (raw.some((value) => String(value).trim() === ''))
          throw Error('请填写完整的画布经纬度范围');
        const topLeft = { lon: Number($('exportOsmWest').value), lat: Number($('exportOsmNorth').value) };
        const bottomRight = { lon: Number($('exportOsmEast').value), lat: Number($('exportOsmSouth').value) };
        const result = exportOsmXml(project, { topLeft, bottomRight });
        await update(60, '写出 OSM 文件');
        const ok = await saveFile(exportName + '.osm', result.xml, 'application/xml');
        if (ok) {
          $('exportDialog').close();
          notify(result.warnings.length
            ? `OSM 已导出（非 OSM 数据可能丢失），${result.warnings.length} 条提示`
            : 'OSM 已导出（非 OSM 数据可能丢失）');
        }
        return;
      }
      const extent = region ? { width: region.box.w, height: region.box.h } : project.extent;
      const { width, height } = exportDimensions($('exportWidth').value, extent);
      const quality = Number($('exportImageQuality').value) / 100;
      if (['jpeg', 'webp'].includes(format) && (!Number.isFinite(quality) || quality < .5 || quality > 1))
        throw Error('图片质量应为 50–100');
      const {mode,options}=exportDialogController.value();
      await update(15, '渲染导出地图');
      const mapProject = region ? await planetUI.prepareMapExport(region, update) : project;
      if (region) {
        for (const ref of mapProject.references) {
          const source = 'reference:' + ref.sourceReferenceId;
          if (Object.hasOwn(options.layers, source)) options.layers['reference:' + ref.id] = options.layers[source];
        }
      }
      const svg = renderExportMap(mapProject, width, mode, options, {
        groupLayers: format === 'svg',
        vectorClips: format === 'pdf',
      });
      await update(60, '编码并保存文件');
      let ok;
      if (format === 'svg') ok = await saveFile(exportName + '.svg', svg, 'image/svg+xml');
      else if (format === 'pdf') {
        const page = pdfExportPage(svg, width, height);
        ok = window.desktop?.exportVectorPDF
          ? await window.desktop.exportVectorPDF(exportName + '.pdf', page)
          : await printPDFInBrowser(page);
      } else if (format === 'png') {
        const bytes = await encodeMapPNG(svg, width, height, {
          background: mode === 'line' ? options.background : canvasColor(mapProject),
          tileWidth: mobile ? 4096 : 12288,
          onBand: (fraction) => update(60 + 35 * fraction, '编码并保存文件'),
        });
        const name = exportName + '.png';
        if (gallery && !window.desktop?.saveToGallery) throw Error('当前环境不支持保存到系统相册');
        ok = gallery ? await window.desktop.saveToGallery(name, bytesDataURL(bytes, 'image/png'))
          : await saveFile(name, mobile ? bytesDataURL(bytes, 'image/png') : bytes, 'image/png');
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw Error('当前环境无法创建此尺寸的画布');
        await renderRasterTiles(svg, width, height, (tile, _, x, y) => context.drawImage(tile, x, y), {
          background: mode === 'line' ? options.background : canvasColor(mapProject),
        });
        if (context.isContextLost?.()) throw Error('当前环境无法创建此尺寸的画布');
        if (format === 'tiff') {
          const body = region?.projection;
          const model = body && planetExtent(body);
          const georeference = body ? {
            epsg: earthLike(body) ? Number(body.crs.split(':')[1]) : null,
            radius: body.radius,
            flattening: body.crs === 'EPSG:3395' ? body.flattening : 0,
            west: region.box.x - model.width / 2 + (body.centralMeridian || 0) * Math.PI / 180 * body.radius,
            north: model.height / 2 - region.box.y,
          } : null;
          const bytes = createTIFF(context.getImageData(0,0,width,height).data, width, height, extent, georeference);
          ok = await saveFile(exportName + '.tif', bytesDataURL(bytes, 'image/tiff'));
        } else {
          const mime = `image/${format}`, extension = format === 'jpeg' ? 'jpg' : format;
          const data = canvas.toDataURL(mime, quality);
          if (data === 'data:,') throw Error('当前环境无法编码此尺寸的图片');
          if (!data.startsWith(`data:${mime};`)) throw Error('此环境不支持所选格式');
          const name = exportName + '.' + extension;
          if (gallery && !window.desktop?.saveToGallery) throw Error('当前环境不支持保存到系统相册');
          ok = gallery ? await window.desktop.saveToGallery(name, data) : await saveFile(name, data, mime);
        }
      }
      if (ok) {
        $('exportDialog').close();
        if (ok !== 'print') notify(gallery ? '图片已保存到相册' : '地图已导出');
      } else if (gallery) notify('未获得保存到相册的权限');
    });
  } catch (error) {
    notify('导出失败：' + error.message);
  } finally {
    exportingMap = false;
    $('confirmExport').disabled = false;
    updateExportFormatOptions();
  }
}
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => $(b.dataset.close).close()));
window.addEventListener('pointerdown', cancelModifierNodeAction, true);
window.addEventListener('wheel', cancelModifierNodeAction, true);
window.addEventListener('keyup', (e) => {
  if (pendingModifierNodeAction?.key === e.key) {
    const pending = pendingModifierNodeAction;
    // A previous edit can delay keyup delivery without extending the key press.
    const duration = e.timeStamp - pending.startedAt;
    const shortTap = duration >= 0 && duration <= modifierTapLimitMs;
    cancelModifierNodeAction();
    const config = settings(project);
    const binding = pending.action === 'insert'
      ? config.tapInsertNodeKey : config.tapMoveNodeKey;
    if (shortTap && binding === (e.key === 'Control' ? 'ctrl' : 'shift'))
      modifierNodeAction(pending.action, pending);
    if (pending.action === 'insert') scheduleRender();
  }
  shiftDown = e.shiftKey;
  altDown = e.altKey;
  ctrlDown = e.ctrlKey || e.metaKey;
  if (orthogonalDirectionPicking && matchesKey(e, settings(project).directionModifier)) {
    orthogonalDirectionPicking = false;
    orthogonalGuide = null;
    map.style.cursor = 'crosshair';
    scheduleRender();
  }
  updateOperationHint();
  if (engineeringUI?.isActive()) {
    if (matchesKey(e, settings(project).drawSnapModifier)) engineeringUI.refreshQuickSnap();
    scheduleRender();
  }
});
window.addEventListener('blur', () => {
  shiftDown = altDown = ctrlDown = false;
  cancelModifierNodeAction();
});
// Blurring commits the inspector's native change event before any map
// shortcut runs. Forward the key from outside the field so every tool's
// usual input guard and shortcut precedence still apply.
window.addEventListener('keydown', (event) => {
  if (event.isComposing || !['Enter', 'Escape'].includes(event.key) ||
      document.querySelector('dialog[open]')) return;
  const field = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  if (!field?.closest('.inspector') || (field !== document.activeElement && !field.contains(document.activeElement))) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  field.blur();
  document.body.dispatchEvent(new KeyboardEvent('keydown', event));
}, true);
window.addEventListener('keydown', (e) => {
  const soloModifier = e.key === 'Control' || e.key === 'Shift';
  const tapKey = e.key === 'Control' ? 'ctrl' : e.key === 'Shift' ? 'shift' : '';
  const configForTap = settings(project);
  const tapAction = tapKey === configForTap.tapInsertNodeKey ? 'insert' :
    tapKey === configForTap.tapMoveNodeKey ? 'move' : null;
  if (!soloModifier || pendingModifierNodeAction && pendingModifierNodeAction.key !== e.key)
    cancelModifierNodeAction();
  if (soloModifier && tapAction && !e.repeat) {
    cancelModifierNodeAction();
    if (cursorOnMap && tool === 'select' && !drag && !sketchUI?.active() &&
        !(railwayUI?.isActive()&&railwayUI.mode()==='turnout') &&
        !e.altKey && !e.metaKey &&
        !(e.key === 'Control' ? e.shiftKey : e.ctrlKey) &&
        !e.target.closest('input, textarea, select, [contenteditable="true"]') &&
        !document.querySelector('dialog[open]')) {
      pendingModifierNodeAction = {
        key: e.key,
        action: tapAction,
        startedAt: e.timeStamp,
        target: tapAction === 'insert' && cursorWorld ? nearestModifierNodeTarget('insert', cursorWorld) : null,
      };
    }
  }
  shiftDown = e.shiftKey;
  altDown = e.altKey;
  ctrlDown = e.ctrlKey || e.metaKey;
  if (modifierDown(settings(project).drawSnapModifier)) {
    snapHit = null;
    if (!e.repeat && matchesKey(e, settings(project).drawSnapModifier)) engineeringUI?.refreshQuickSnap();
    scheduleRender();
  }
  updateOperationHint();
  const input = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName),
    config = settings(project),
    key = (name) => shortcutKey(e, config.shortcuts?.[name]);
  const dialog = document.querySelector('dialog[open]');
  if (!dialog && transformOpen && key('cancel') && !input) {
    e.preventDefault();
    setTool('select', false, { preserveSelection: true });
    return;
  }
  if (dialog?.id === 'smoothDialog' && railwayUI?.mode() === 'smooth' && railwayUI.isActive() && !input) {
    if (key('undo') || key('redo')) {
      e.preventDefault();
      stepHistory(key('redo'));
      return;
    }
    if (railwayUI.handleKey(e, config.shortcuts)) return;
  }
  if (dialog || e.target.closest('.popup-menu') && !key('measureObjects')) return;
  if (sketchUI?.handleKey(e, config.shortcuts, input)) return;
  if (advanced?.toolKey(e, config.shortcuts)) return;
  if (tool === 'measure' && !input &&
      (key('undoNode') || key('undo')) && measurement?.points.length) {
    e.preventDefault();
    measurement.points.pop();
    measurement.closed = false;
    measurement.finished = false;
    refreshMeasurement();
    return;
  }
  if (tool === 'select' && selected.length && (key('raisePath') || key('lowerPath')) &&
      !input && !pickerHintMode) {
    e.preventDefault();
    const heightPaths = selectedFeatures().filter(ownsPathHeight);
    if (!heightPaths.length) return;
    const delta = key('raisePath') ? 1 : -1;
    edit(() => {
      for (const feature of heightPaths) {
        const next = Math.max(-20, Math.min(20, Number(feature.level ?? 0) + delta));
        feature.level = next;
        for (const span of feature.spans || [])
          if (span.kind === 'bridge' || span.kind === 'tunnel') span.level = next;
        if (smartMemberPart(feature)) markDetachedPartOverride(feature, 'level');
        else syncLocalRoadParts(feature);
      }
    }, '调整高度层级');
    return;
  }
  // Property inputs retain focus after a value is committed. Undo/redo must
  // still address the map transaction in that state; previously Ctrl+Z was
  // swallowed by the now-unchanged input and appeared to stop after only a
  // few operations.
  if (key('undo')) {
    e.preventDefault();
    $('undo').click();
    return;
  }
  if (key('redo')) {
    e.preventDefault();
    $('redo').click();
    return;
  }
  if (railwayUI?.handleKey(e, config.shortcuts)) return;
  const menuCommand=Object.keys(COMMAND_SHORTCUTS).find(action=>key(action));
  if(menuCommand && (!input || ['saveAs','export','import','newPlanet','projectSettings','shortcuts'].includes(menuCommand))) {
    e.preventDefault();
    if(!e.repeat && commandEnabled(menuCommand))runCommand(menuCommand);
    return;
  }
  if(input)for(const action of ['save','new','open'])if(key(action)) {
    e.preventDefault();if(!e.repeat)runCommand(action);return;
  }
  if (engineeringUI?.handleKey(e, config.shortcuts)) return;
  // The inspector name field can keep focus immediately after placing a
  // point.  Escape must still leave point-drawing mode in that state; the
  // generic input guard below otherwise swallows the key before the tool
  // cancellation handler sees it.
  if (input && key('cancel') && tool === 'point') {
    e.preventDefault();
    e.stopPropagation();
    setTool('select');
    return;
  }
  if (input) return;
  if (key('delete') && isPlanet(project) && !planetUI?.isEditing()) {
    if (referenceSelection && !e.target.closest('[contenteditable="true"]')) {
      e.preventDefault();
      if (!e.repeat) runCommand('deleteFeature');
    }
    return;
  }
  if (orthogonalDrawing && ['line', 'polygon'].includes(tool) &&
      matchesKey(e, config.directionModifier) && !e.repeat) {
    e.preventDefault();
    orthogonalDirectionPicking = true;
    orthogonalGuide = null;
    map.style.cursor = 'crosshair';
    render();
    updateOperationHint();
    return;
  }
  if (key('orthogonal')) {
    e.preventDefault();
    if (!e.repeat) toggleOrthogonal();
    return;
  }
  if (key('measure')) {
    e.preventDefault();
    toggleMeasurement();
    return;
  }
  if (tool === 'measure') {
    if (key('cancel')) {
      e.preventDefault(); setTool('select'); return;
    }
    if (key('finish')) {
      e.preventDefault();
      measurement.finished = true;
      measurement.hover = null;
      refreshMeasurement();
      return;
    }
    if (key('undoNode')) {
      e.preventDefault();
      measurement.points.pop();
      measurement.closed = measurement.finished = false;
      refreshMeasurement();
      return;
    }
  }
  if (key('engineering')) {
    e.preventDefault();
    if (!engineeringUI?.isActive()) engineeringUI?.begin();
    return;
  }
  if (key('engineeringQuick') && !['draw', 'continue', 'finish', 'cancel'].some((name) => key(name))) {
    e.preventDefault();
    if (!e.repeat && (!isPlanet(project) || planetUI?.isEditing?.())) engineeringUI?.startQuick();
    return;
  }
  if (
    (drag || ['line', 'polygon'].includes(tool)) &&
    ['objectDragModifier', 'drawSnapModifier', 'directionModifier'].some((name) => matchesKey(e, config[name]))
  ) {
    e.preventDefault();
    return;
  }
  if (key('save')) {
    e.preventDefault();
    $('save').click();
    return;
  }
  if (key('new')) {
    e.preventDefault();
    $('new').click();
    return;
  }
  if (key('open')) {
    e.preventDefault();
    $('open').click();
    return;
  }
  if (key('fit')) {
    e.preventDefault();
    fit();
    return;
  }
  if (key('copy')) {
    e.preventDefault();
    nodeClipboardAction('c');
    return;
  }
  if (key('cut')) {
    e.preventDefault();
    nodeClipboardAction('x');
    return;
  }
  if (key('pasteInPlace')) {
    e.preventDefault();
    nodeClipboardAction('v', true);
    return;
  }
  if (key('paste')) {
    e.preventDefault();
    nodeClipboardAction('v');
    return;
  }
  if (key('connect')) {
    e.preventDefault();
    mergeSelected();
    return;
  }
  if (key('disconnect')) {
    e.preventDefault();
    disconnectSelected();
    return;
  }
  if (key('reverse')) {
    e.preventDefault();
    runCommand('reverse');
    return;
  }
  if (key('boolean')) {
    e.preventDefault();
    advanced?.command('boolean');
    return;
  }
  if (key('simplify')) {
    e.preventDefault();
    advanced?.command('simplify');
    return;
  }
  if (key('smooth')) {
    e.preventDefault();
    advanced?.command('smooth');
    return;
  }
  for (const [name, mode] of [['connector', 'road-connector'], ['joinRoad', 'road-join'], ['roundabout', 'road-roundabout']]) {
    if (!key(name)) continue;
    e.preventDefault();
    roadJunctionUI?.begin(mode);
    return;
  }
  if (key('insertNode') && cursorWorld) {
    e.preventDefault();
    insertNodeAt(cursorWorld);
    return;
  }
  if (key('bridge') || key('tunnel')) {
    e.preventDefault();
    if (e.repeat) return;
    const kind = key('bridge') ? 'bridge' : 'tunnel';
    if (lastStructureKey.kind === kind && performance.now() - lastStructureKey.time < 500 && selected.length) {
      edit(() => {
        for (const f of selectedFeatures())
          setWholeRoadStructure(project, f, kind, structureEditContext(f));
      });
      bridgeSelection = null;
      render();
    } else startBridge(kind);
    lastStructureKey = { kind, time: performance.now() };
    return;
  }
  if (key('finish') && (bridgeSelection || removeSpanMode)) {
    e.preventDefault();
    setTool('select');
    return;
  }
  if (key('delete')) {
    e.preventDefault();
    const customLayer=(project.extensions.customLayers||[]).some(c=>c.id===active);
    if(customLayer&&!selected.length&&!referenceSelection){
      edit(()=>{const id=active,result=deleteProjectLayer(project,id);active=result.category;hidden.delete(id);locked.delete(id);},'删除自定义图层');
    } else if (referenceSelection) {
      edit(() => {
        const refId = referenceSelection;
        project.references = project.references.filter((r) => r.id !== refId);
        removeFeatures(project, project.features.filter((f) => f.extensions?.svgSource?.refId === refId).map((f) => f.id));
        referenceSelection = null;
      });
    } else if (nodeSet.size) {
      deleteNode();
    } else deleteSelected();
    return;
  }
  if (key('cancel') && holeTarget) {
    e.preventDefault();
    setTool('select', true, { preserveSelection: true });
    return;
  }
  if ((key('finish') || key('cancel')) && draft.length) {
    e.preventDefault();
    finish();
    return;
  }
  // Do not make continuing a path depend on the last rendered hover state.
  // `pointermove` and a keyboard shortcut can arrive in separate rendering
  // frames, especially immediately after selecting a smart-road source.  The
  // older path editor's rule is geometric: the selected endpoint under the
  // pointer is continuable.  Re-evaluate that rule here so Tab cannot start a
  // fresh line merely because the hover decoration has not painted yet.
  const endpointForContinue = hoverEndpoint || endpointAt(cursorWorld);
  if(key('draw') && !draft.length && selected.length===1 &&
      isAdministrativePlace(featureById(selected[0]),project)) {
    e.preventDefault();beginAdministrativeDrawing(featureById(selected[0]));return;
  }
  if (key('continue') && endpointForContinue) {
    e.preventDefault();
    nodeSelection = endpointForContinue.nodeId;
    continueLine();
    return;
  }
  if (key('cancel')) {
    e.preventDefault();
    circleTool.close();
    closeMenu();
    selected = [];
    setTool('select');
    return;
  }
});
// A draw shortcut confirms a nonempty path before the layer picker or fill
// reroll shortcut can consume it. All sketch tools share finish(), including
// ordinary lines/areas, continuations and building-generation guides.
window.addEventListener('keydown', (event) => {
  if (!draft.length || !['line','polygon'].includes(tool) ||
      event.ctrlKey || event.metaKey || event.altKey ||
      event.target.closest('input,textarea,select,[contenteditable="true"]') ||
      document.querySelector('dialog[open]')) return;
  if (![settings(project).shortcuts.draw, settings(project).shortcuts.finish].some(key => matchesKey(event, key))) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) finish();
}, true);
let resizeFrame = 0,
  lastViewportSize = null;
new ResizeObserver(() => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    const bounds = $('viewport').getBoundingClientRect();
    const w = map.clientWidth, h = map.clientHeight;
    const previous = lastViewportSize;
    viewportPixelWidth = w;
    if (!w || !h || (previous?.w === w && previous.h === h && previous.left === bounds.left)) return;
    lastViewportSize = { w, h, left: bounds.left, windowWidth: innerWidth, windowHeight: innerHeight };
    if (previous && innerWidth === previous.windowWidth && innerHeight === previous.windowHeight) {
      const metersPerPixel = view.w / previous.w;
      view.x += (bounds.left - previous.left) * metersPerPixel;
      view.w = w * metersPerPixel;
    }
    const centerY = view.y + view.h / 2;
    view.h = (view.w * h) / w;
    view.y = centerY - view.h / 2;
    zoomLevels.reset(scale());
    render();
  });
}).observe(map);
window.addEventListener('beforeunload', () => {
  advanced?.flush();
  assetURLs.clear();
  rasterDetails.clear();
  tileCache.invalidate();
  geometryPreview = null;
  if (dirty && !window.desktop) {
    try {
      localStorage.setItem('ofmp.recovery', JSON.stringify(roadMetricsForSave(project)));
    } catch {}
  }
});
const repaintAfterVisibilityChange = () => {
  if (document.visibilityState !== 'visible') return;
  // Restoring an occluded Chromium surface needs a fresh DOM paint, not a
  // geometry revision. Keep the existing spatial/tile indexes on focus.
  lastSceneKey = '';
  render();
};
window.addEventListener('focus', repaintAfterVisibilityChange);
document.addEventListener('visibilitychange', repaintAfterVisibilityChange);
window.desktop?.onWindowRestored?.(() => {
  // The main process uses this after Windows restores an occluded surface.
  // Scheduling from the renderer ensures the SVG is rebuilt after layout has
  // valid dimensions again, without restoring or changing project data.
  requestAnimationFrame(repaintAfterVisibilityChange);
});

function visibleContinuationReplacement() {
  return mobile && (draft.length < 2 || project.extensions?.display?.smartRoadPreview === false) ? null : continuing;
}
function continueLine() {
  const f = featureById(selected[0]);
  if (!f || !['line', 'polygon'].includes(f.geometry) || !editable(f)) return notify('请选择可编辑线或面');
  if (f.extensions?.svgSource) return notify('SVG 线条请先转移到可编辑图层');
  const id = nodeSelection || f.nodes.at(-1);
  if (id !== f.nodes[0] && id !== f.nodes.at(-1)) return notify('请选择线路起点或终点继续绘制');
  active = f.category;
  setTool(f.geometry, true);
  continuing = { id: f.id, atStart: id === f.nodes[0] };
  draft = [{ ...project.nodes[id], id }];
  if(orthogonalDrawing) {
    const neighbour=project.nodes[continuing.atStart?f.nodes[1]:f.nodes.at(-2)];
    if(neighbour)orthogonalReference={a:{...neighbour},b:{...project.nodes[id]}};
  }
  selected = [];
  // The preview replaces the persisted group in the base scene. Force a new
  // source view now; otherwise VectorTileCache would reuse the scene painted
  // before the continuation gesture began because the project itself has not
  // changed yet.
  invalidateScene();
  render();
  panels();
}
function beginAdministrativeDrawing(place) {
  if(!isAdministrativePlace(place,project)||!editable(place))return notify('请选择可编辑的地名');
  const id=boundaryCategory(adminLevel(place,project));
  if(!id)return notify('行政级别无效');
  if(belongsTo(locked,{category:id}))return notify('对应行政边界图层已锁定');
  finishLabelEditor();
  active=id;drawingCategory=id;
  setTool('line',true);
  administrativeDrawingPlace=place.id;
  selected=[];
  render();panels();
}
function selectObjects(anchor, box, region) {
  const config = settings(project), layer = anchor?.category || active;
  const group = selectionGroup(anchor, layer);
  // Selection uses project geometry, including objects omitted by the current display zoom.
  if (box) tileCache.ensureSourceIndex(project, revision);
  const candidates = (box ? tileCache.sourceCandidates(box) : project.features)
    .filter(f => editable(f) &&
      (!(config.boxSameLayer || config.boxSameSublayer) || selectionGroup(f, f.category) === group) &&
      (!config.boxSameSublayer || f.category === layer));
  if (!region) return candidates.map(f => f.id);
  const z = osmZoom(zoomLevels.layoutScale);
  const water = waterSurfaceLayout(project, candidates, z);
  const fullyInside = config.boxFullyInside;
  return candidates.filter(f => {
    const axis = editingPlatformAxis(f);
    if (axis) return geometryInRegion([axis], region, { fullyInside });
    if (isWaterCutout(project, f, z)) return landBoundaryInRegion(project, f, region, fullyInside);
    if (isWaterSurface(f)) return waterSurfaceInRegion(water, f, region, fullyInside);
    return featureInRegion(project, f, region, fullyInside);
  }).map(f => f.id);
}
function commandEnabled(action) {
  if (sketchUI?.handlesCommand(action)) return sketchUI.commandEnabled(action);
  if (action === 'importTerrain') return !!window.desktop?.decodeGeoTIFF;
  if (action === 'exportTerrain') return !!project.extensions.terrainSources?.length;
  if (isPlanet(project) && !planetUI?.isEditing?.()) {
    if (planetOverviewUnavailable.has(action)) return false;
    if (action === 'deleteFeature') return !!referenceSelection;
    if (action === 'cancel') return tool === 'measure' || !!planetUI?.isPlacing();
  }
  const features = selectedFeatures(), paths = features.filter(f => ['line', 'polygon'].includes(f.geometry));
  if (action === 'copy') return features.length > 0 || selectedRelations.length > 0;
  if (action === 'cut') return features.length > 0;
  if (['reverse', 'smooth', 'simplify', 'joinPaths', 'breakPaths'].includes(action)) return paths.length > 0;
  if (action === 'continue') return features.length === 1 && paths.length === 1 && !paths[0].extensions?.svgSource &&
    editable(paths[0]) && (paths[0].geometry === 'line' || paths[0].openPath);
  if (action === 'deleteNode') return paths.some(f => allNodes(f).some(id => nodeSet.has(id)));
  if (action === 'freeTransform') {
    if (isPlanet(project)) return !!planetUI?.referenceTransformEnabled?.();
    const ref = referenceSelection && project.references.find(r => r.id === referenceSelection);
    return selectedFeatures().some(editable) || !!(ref && !referenceLocked(project, ref));
  }
  if (action === 'flipHorizontal' || action === 'flipVertical') return selectedFeatures().some(editable);
  if (action === 'cropImage') {
    const ref=project.references.find(r=>r.id===referenceSelection);
    return !!ref && !referenceLocked(project,ref) && !ref.projectionMesh && !ref.svgMarkup && ref.kind!=='vector';
  }
  if (action === 'finish') return draft.length > 1;
  if (action === 'deleteFeature') return selected.length > 0 || selectedRelations.length > 0;
  if (action === 'merge') return selected.length > 0;
  if (action === 'undo') return draft.length > 0 || history.length > 0;
  if (action === 'redo') return future.length > 0;
  return true;
}
const planetOverviewUnavailable = new Set([
  'copy', 'cut', 'paste', 'pasteInPlace', 'selectAll', 'cropImage', 'deleteNode', 'reverse',
  'continue', 'joinPaths', 'breakPaths', 'boxTool', 'draw', 'chooseLayer', 'changeLayer',
  'insertNode', 'hole', 'snap', 'hideLayer', 'lockLayer', 'layerOpacity', 'viewOnly',
  'labels',
  'simplify', 'smooth', 'boolean', 'joinRoad', 'connector', 'roundabout', 'railwayDouble',
  'railwayTurnout', 'railwayPlatform', 'engineering', 'sketch', 'fill', 'check', 'inspector', 'relations',
  'interface:showShortcutHints', 'interface:showLayerBadge', 'interface:showMapCaption',
  'interface:showDrawingToolbar',
]);
function runCommand(action) {
  if (sketchUI?.handlesCommand(action)) return sketchUI.selectionCommand(action);
  if (mobile && action === 'import') return openAndroidImport();
  if (mobile && ['shortcuts', 'interface:showShortcutHints'].includes(action)) return;
  if (action === 'importOsm') return importOsmData();
  if (action === 'importOfmp') return importOfmpProject();
  if (action === 'importTerrain') return window.desktop?.decodeGeoTIFF && importer.chooseTerrain();
  if (action === 'exportTerrain') return terrainExport(project, saveFile);
  if (isPlanet(project) && !planetUI?.isEditing?.() && planetOverviewUnavailable.has(action) &&
      !(mobile && ['paste', 'pasteInPlace'].includes(action) && nodeClipboard?.format === 'ofmp-image-clipboard')) return;
  if (action === 'deleteFeature' && isPlanet(project) && referenceSelection)
    return planetUI.removeReference(referenceSelection);
  const roadTool = { joinRoad: 'road-join', connector: 'road-connector', roundabout: 'road-roundabout' }[action];
  if (roadTool) return document.querySelector(`[data-road-tool="${roadTool}"]`).click();
  if (action === 'deleteNodeTool') {
    if (nodeSet.size && commandEnabled('deleteNode')) return deleteNode();
    return setTool(tool === 'delete-node' ? 'select' : 'delete-node',false,{preserveSelection:true});
  }
  if (action === 'touchPan') {
    const enabled = !touchTools.pan;
    setTool('select', false, { preserveSelection: true });
    touchTools.pan = enabled; orthogonalDirectionPicking = false;
    map.style.cursor = touchTools.pan ? 'grab' : tool === 'select' ? 'default' : 'crosshair';
    updateTouchToolbar(); return;
  }
  if (action === 'touchAddSelection') { touchTools.add = !touchTools.add; updateTouchToolbar(); return; }
  if (action === 'touchMoveObjects') {
    const enabled = !touchTools.move;
    setTool('select',false,{preserveSelection:true}); touchTools.move = enabled; touchTools.add = false;
    updateTouchToolbar(); return;
  }
  if (action === 'lockDirection') { touchTools.direction = !touchTools.direction; updateTouchToolbar(); return; }
  if (action === 'pickDirection') {
    if (!['line','polygon'].includes(tool)) return;
    if (!orthogonalDrawing) toggleOrthogonal();
    orthogonalDirectionPicking = true; orthogonalGuide = null; touchTools.pan = false;
    map.style.cursor = 'crosshair'; render(); return;
  }
  if (action === 'removeDraftPoint') {
    if (tool === 'measure' && measurement?.points.length) {
      measurement.points.pop(); measurement.finished = measurement.closed = false; refreshMeasurement(); return;
    }
    if (draft.length) return $('undo').click();
    return;
  }
  if (action === 'clearSelection') {
    selected = []; referenceSelection = null; selectedRelations = []; markNodes(null,[]); render(); panels(); return;
  }
  if (action === 'raiseLevel' || action === 'lowerLevel') {
    const delta = action === 'raiseLevel' ? 1 : -1;
    return edit(() => {
      for (const feature of selectedFeatures().filter(ownsPathHeight)) {
        const next = Math.max(-20,Math.min(20,Number(feature.level ?? 0)+delta)); feature.level = next;
        for (const span of feature.spans || []) if (['bridge','tunnel'].includes(span.kind)) span.level = next;
        if (smartMemberPart(feature)) markDetachedPartOverride(feature,'level'); else syncLocalRoadParts(feature);
        rememberDefaults(project,feature);
      }
    },'调整高度层级');
  }
  if(action==='boxTool')return commandEnabled(action) && setTool('box');
  if(action==='selectTool')return setTool('select');
  if(action==='insertNode')return setTool('insert',false,{preserveSelection:true});
  if(action==='fill')return $('fillTool').click();
  if(action==='engineering')return engineeringUI?.begin();
  if(action==='sketch')return sketchUI?.begin();
  if(action==='measure')return toggleMeasurement();
  if(action==='measureObjects')return toggleObjectMeasurement();
  if(action==='railwayDouble')return railwayUI?.begin('double');
  if(action==='railwayTurnout')return railwayUI?.reverseTurnout() || railwayUI?.begin('turnout');
  if(action==='railwayPlatform')return railwayUI?.begin('platform');
  if (action === 'changeLayer') {
    if (!mobile) return layerPicker.restyleSelection(true);
    mobileLayerTarget = true;
    sidebars.closeMobile();
    sidebars.toggleLeft();
    panels();
    return;
  }
  if (action === 'selectAll') {
    const anchor = selected.map(featureById).find(Boolean);
    setTool('select', false, { preserveSelection: true });
    selectedRelations = [];
    selected = selectObjects(anchor);
    selectedSpan = null;
    markNodes(null, []);
    render();
    panels();
    return;
  }
  if(TAB_COMMANDS[action]) {
    const tab=TAB_COMMANDS[action];
    if(tab==='fill'&&!fillUI?.isOpen())$('fillTool').click();
    if(tab==='engineering'&&!engineeringUI?.isActive())engineeringUI?.begin();
    if(tab==='object'&&!document.querySelector('#properties [data-tab="object"]'))chooseLayer('street');
    if(getComputedStyle(document.querySelector('.inspector')).display==='none')sidebars.toggleRight();
    document.querySelector(`#properties [data-tab="${tab}"]`)?.click();return;
  }
  if(action==='deleteFeature' && referenceSelection) return edit(()=>{
    const id=referenceSelection;project.references=project.references.filter(r=>r.id!==id);
    removeFeatures(project,project.features.filter(f=>f.extensions?.svgSource?.refId===id).map(f=>f.id));referenceSelection=null;
  },'删除图片');
  if (action === 'deleteFeature') return deleteSelected();
  if (action === 'deleteNode') return deleteNode();
  if(action==='cropImage')return selectionTools.beginCrop();
  if(action==='freeTransform') {
    if (mobile && !isPlanet(project)) {
      mobileTransform = null;
      if (referenceSelection) {
        transformOpen = !transformOpen;
        panels();
        render();
      } else {
        markNodes(null, []);
        transformOpen = false;
        selectionTools.beginFree();
        panels();
        render();
      }
      return;
    }
    if (isPlanet(project) && planetUI?.referenceTransformEnabled?.()) {
      transformOpen = true;
      render();
      panels();
      return;
    }
    if (!selected.length && !referenceSelection) return notify('请先选择可编辑对象或底图');
    setTool('select', false, { preserveSelection: true, transform: !transformOpen });
    markNodes(null, []);
    if (getComputedStyle(document.querySelector('.inspector')).display === 'none') sidebars.toggleRight();
    document.querySelector('#properties [data-tab="transform"]')?.click();
    return;
  }
  if (action === 'flipHorizontal' || action === 'flipVertical') {
    const features = selectedFeatures().filter(editable),
      box = transformBounds(project, features);
    if (!box) return;
    return edit(() => transformSelection(project, features.map((feature) => feature.id), box, {
      scaleX: action === 'flipHorizontal' ? -1 : 1,
      scaleY: action === 'flipVertical' ? -1 : 1,
    }), action === 'flipHorizontal' ? '水平翻转' : '垂直翻转');
  }
  const component = INTERFACE_COMPONENTS.find(c => `interface:${c.id}` === action);
  if (component) return edit(() => {
    project.extensions.display ??= {};
    project.extensions.display[component.id] = !settings(project)[component.id];
  }, `显示 / 隐藏${component.heading}`);
  if (action === 'styleExport') return exportStyleFile();
  if (action === 'styleImport') return importStyleFile();
  if (action === 'stylePresetOsm') return applyBuiltInStyle('osm');
  if (action === 'stylePresetGray') return applyBuiltInStyle('gray');
  if (action === 'stylePresetBright') return applyBuiltInStyle('bright');
  if (action === 'stylePresetApple') return applyBuiltInStyle('apple');
  if (action === 'stylePresetDark') return applyBuiltInStyle('dark');
  if (action === 'saveAs') return $('saveAs').click();
  if (action === 'joinPaths') return mergeSelected();
  if (action === 'breakPaths') return disconnectSelected();
  if (action === 'inspector') return !mobile && sidebars.toggleRight();
  if (action === 'relations') return relationUI?.open();
  if (action === 'multipolygonCreate') return createMultipolygonCommand();
  if (action === 'multipolygonUpdate') return updateMultipolygonCommand();
  if (action === 'contentPanel') return sidebars.toggleLeft();
  if (action === 'draw') {
    planetUI?.toMap();
    active = editableDrawingCategory();
    return setTool(category(active).geometry, true);
  }
  if (action === 'newPlanet') return startNewProject(true);
  if (action === 'new') return startNewProject(false);
  if (action === 'chooseLayer') return layerPicker.open();
  if (advanced?.command(action)) return;
  if (action === 'hole') {
    const relation = selectedRelations.length === 1
      ? (project.relations || []).find((item) =>
        item.id === selectedRelations[0] && relationTypeOf(item) === 'multipolygon')
      : null;
    const f = featureById(selected[0]);
    if (relation) {
      active = relationAreaCategory(relation) || 'park';
      setTool('polygon', true);
      holeTarget = relation.id;
      render();
      return;
    }
    if (selected.length !== 1 || f?.geometry !== 'polygon') return notify('请选择一个面');
    active = f.category;
    setTool('polygon', true);
    holeTarget = f.id;
    selected = [f.id];
    render();
    return;
  }
  if (action === 'viewOnly') return chooseLayer(active, 'view');
  if (['copy', 'cut', 'paste', 'pasteInPlace'].includes(action))
    return nodeClipboardAction(
      { copy: 'c', cut: 'x', paste: 'v', pasteInPlace: 'v' }[action],
      action === 'pasteInPlace',
    );
  if (action === 'projectSettings' || action === 'shortcuts') {
    const before = snapshot();
    let settingsRecorded = false;
    return openSettings(action, {
      project,
      before,
      commands: mobile ? {
        run: command => {
          if (command === 'save') return saveAndroidLibraryProject().then(() => notify('已保存')).catch(error => notify('保存失败：' + error.message));
          if (command === 'duplicateProject') return saveAndroidLibraryProject(true).catch(error => notify('保存失败：' + error.message));
          if (command === 'exportProject') {
            const data = roadMetricsForSave(project);
            return saveFile(filename() + '.ofmp', JSON.stringify(data)).catch(error => notify('导出失败：' + error.message));
          }
          return runCommand(command);
        },
        enabled: commandEnabled,
        pressed: (command) => command === 'labels' ? showLabels : $('grid').checked,
      } : undefined,
      cancel: () => {
        project = historyCodec.restore(before);
        syncSnapSettings();
        invalidateScene();
        render();
        panels();
      },
      preview: (redraw) => {
        syncSnapSettings();
        if (redraw) invalidateScene();
        render();
      },
      commit: () => {
        if (!settingsRecorded) {
          history.push(before);
          future = [];
          settingsRecorded = true;
        }
        contentRevision++;
        dirty = true;
        $('saveState').textContent = '未保存 · 自动草稿';
        autosave.configure();
        advanced?.updated('项目设置');
        render();
        panels();
      },
    });
  }
  if (action === 'refresh') {
    render();
    return;
  }
  if (action.startsWith('tool:')) return setTool(action.slice(5));
  if (action === 'continue') {
    if (tool === 'continue-pick') return setTool('select');
    if (!commandEnabled('continue')) return;
    return setTool('continue-pick',true,{preserveSelection:true});
  }
  if (action === 'reverse')
    return edit(() => {
      for (const feature of selectedFeatures().filter((f) => ['line', 'polygon'].includes(f.geometry))) {
        if (reverseSmartSource(project,feature)) continue;
        reverseDirection(feature);
        reversePlatformTrack(project, feature);
        reverseSmartMember(feature);
      }
    }, '反转节点顺序');
  if (action === 'finish') {
    if (tool === 'measure') { measurement.finished = true; measurement.hover = null; refreshMeasurement(); return; }
    return finish();
  }
  if (action === 'cancel') {
    if (planetUI?.isPlacing()) return planetUI.cancelOperation();
    setTool('select');
    return;
  }
  if (action === 'demo') {
    loadProject(demoProject());
    return;
  }
  if (action === 'labels') {
    showLabels = !showLabels;
    render();
    return;
  }
  if (action === 'hideLayer') return chooseLayer(active, 'visible');
  if (action === 'lockLayer') return chooseLayer(active, 'lock');
  if (action === 'layerOpacity') return chooseLayer(active, 'opacity');
  if (action === 'resetLayers') {
    viewOnly = null;
    hidden.clear();
    locked.clear();
    project.extensions.layers = { ...project.extensions.layers, hidden: [], locked: [], viewOnly: null };
    contentRevision++;
    dirty = true;
    invalidateScene();
    render();
    panels();
    return;
  }
  if (action === 'help') return showOperationGuide();
  if (action === 'about') return showAbout();
  if (['grid', 'snap'].includes(action)) {
    $(action).checked = !$(action).checked;
    if (action === 'grid') return $('grid').onchange();
    render();
    return;
  }
  if ($(action) && !$(action).disabled) $(action).click();
}
const RELATION_MENU_LABELS = {
  multipolygon: '复合面',
  boundary: '边界',
  'administrative-boundary': '行政边界',
  route: '线路',
  route_master: '线路总表',
  restriction: '转向限制',
  public_transport: '站点组',
  associatedStreet: '地址关联',
};
const RELATION_MENU_LIMIT = 10;

/**
 * Right-click candidates: multipolygons containing the point first (smallest
 * area first), then other relation types by distance. Beyond the limit the
 * remainder folds into one submenu so the main menu stays short.
 */
function relationContextItems(q) {
  const candidates = relationCandidatesAt(project, q, {
    tolerance: 10 / scale(),
    revision: contentRevision,
    zoom: osmZoom(zoomLevels.layoutScale),
  });
  if (!candidates.length) return [];
  const items = candidates.map(({ relation }) => {
    const type = relationTypeOf(relation);
    return {
      label: relation.name || read(relation, freeTag('name')) || read(relation, freeTag('ref')) ||
        RELATION_MENU_LABELS[type] || type || '关系',
      action: () => selectRelationIds([relation.id]),
    };
  });
  if (items.length <= RELATION_MENU_LIMIT) return [...items, { separator: true }];
  return [
    ...items.slice(0, RELATION_MENU_LIMIT),
    { label: '选择其他关系…', children: items.slice(RELATION_MENU_LIMIT) },
    { separator: true },
  ];
}
map.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  closeMenu();
  const q = coord(e);
  if (mobile) {
    if (isPlanet(project) || (railwayUI?.isActive() && railwayUI.mode() === 'turnout')) return;
    cursorWorld = q;
    const paste = (inPlace) => {
      if (mobileClipboardHasEngineeringGuides && engineeringUI?.canPasteReferences())
        return engineeringUI.pasteReferences({ at: q, inPlace });
      return nodeClipboardAction('v', inPlace);
    };
    return showMenu([
      { label: '粘贴', action: () => paste(false) },
      { label: '粘贴到原位置', action: () => paste(true) },
    ], e.clientX, e.clientY);
  }
  const target = hit(q, true, 'all', true);
  const reference=!target && [...project.references].reverse().find(ref=>referenceVisible(project,ref) && !referenceLocked(project,ref) && referenceHit(ref,q,scale(),false));
  if(reference) {
    selectReference(reference.id);
    return showMenu([{label:'裁剪图片…',disabled:reference.kind==='vector'||!!reference.svgMarkup||!!reference.projectionMesh,action:()=>runCommand('cropImage')},
      {label:'编辑图片',action:()=>selectReference(reference.id, { transform: true })},
      objectMeasurementMenuItem(),
      {label:'删除图片',action:()=>runCommand('deleteFeature')}],e.clientX,e.clientY);
  }
  if (target && !selected.includes(target.id)) {
    selected = [target.id];
    markNodes(null, []);
  }
  if (!target && !selected.length)
    return showMenu(
      [
        ...relationContextItems(q),
        ...(selectedMultipolygonRelation()
          ? [
            { label: '绘制孔洞/不相连区', action: () => runCommand('hole') },
            { label: '更新多面关系…', action: updateMultipolygonCommand },
            { separator: true },
          ]
          : []),
        ...arrangeContextMenu([
          {label:'插入节点',disabled:!nearestModifierNodeTarget('insert',q),action:()=>insertNodeAt(q)},
          objectMeasurementMenuItem(),
          { label: '粘贴到当前图层', shortcut: 'Ctrl+V', action: () => nodeClipboardAction('v') },
          { label: '原位粘贴', shortcut: 'Ctrl+Alt+V', action: () => nodeClipboardAction('v', true) },
          { separator: true },
          { label: '撤销', disabled: !history.length, action: () => runCommand('undo') },
          { label: '适合画布', action: fit },
          { label: '导入…', action: () => $('import').click() },
        ],settings(project).shortcuts,shortcutLabel),
      ],
      e.clientX,
      e.clientY,
    );
  const f = target || featureById(selected[0]);
  if (!f) return;
  if (!editable(f)) {
    render();
    panels();
    return showMenu([objectMeasurementMenuItem()], e.clientX, e.clientY);
  }
  active = f.category;
  nodeSelection = f.extensions?.svgSource ? null : nodeWindow(project, f).nearest(q, NODE_HIT_RADIUS_PX / scale())?.id || null;
  if (nodeSelection && !nodeSet.has(nodeSelection)) markNodes(f, [nodeSelection]);
  render();
  panels();
  const items = [
    ...multipolygonContextItems(),
    {label:'自由变换…',action:()=>runCommand('freeTransform')},
    objectMeasurementMenuItem(),
    ...(f.category === 'svg_text'
      ? [{ label: '转换为地名', action: () => edit(() => transferObjects(project, [f], 'label_suburb')) }]
      : []),
    { label: '复制', shortcut: 'Ctrl+C', action: () => nodeClipboardAction('c') },
    { label: '剪切', shortcut: 'Ctrl+X', action: () => nodeClipboardAction('x') },
    { label: '粘贴到当前图层', shortcut: 'Ctrl+V', action: () => nodeClipboardAction('v') },
    { label: '原位粘贴', shortcut: 'Ctrl+Alt+V', action: () => nodeClipboardAction('v', true) },
    { separator: true },
  ];
  if (draft.length)
    items.push(
      { label: '完成绘制', action: finish },
      { label: '取消绘制', action: () => runCommand('cancel') },
      { separator: true },
    );
  if (!f.extensions?.svgSource && ['line', 'polygon'].includes(f.geometry)) {
    items.push({
      label: '继续绘制',
      disabled: nodeSelection !== null && nodeSelection !== f.nodes[0] && nodeSelection !== f.nodes.at(-1),
      action: continueLine,
    });
    if (f.geometry === 'line')
      items.push(
        { label: '设置桥梁段', action: () => startBridge('bridge', selected.includes(f.id) ? selected : [f.id]) },
        { label: '设置隧道段', action: () => startBridge('tunnel', selected.includes(f.id) ? selected : [f.id]) },
        { label: '设置地面段', action: () => startBridge('ground', selected.includes(f.id) ? selected : [f.id]) },
        {
          label: '删除桥梁/隧道',
          disabled: !f.spans?.length,
          action: () => {
            setTool('select');
            removeSpanMode = true;
            notify(mobile ? '点选区段后，使用选择栏的删除按钮' : '单击选择桥梁、地面或隧道区段，再按 Delete 删除');
          },
        },
      );
    if (f.geometry === 'line')
      items.push({
        label: '尽头样式',
        children: [
          ['round', '圆头'],
          ['butt', '平头'],
          ['square', '方头'],
        ].map(([cap, label]) => ({
          label,
          action: () =>
            edit(() => {
              for (const g of selectedFeatures()) {
                g.style = { ...g.style, startCap: cap, endCap: cap };
                rememberDefaults(project, g, 'caps');
              }
            }),
        })),
      });
    items.push({ label: '反转节点顺序', action: () => runCommand('reverse') });
  }
  items.push(
    { separator: true },
    { label: '删除选中节点', shortcut: 'Delete', disabled: !commandEnabled('deleteNode'), action: deleteNode },
  );
  items.push({
    label: '转移选中对象到图层…',
    children: orderedGroups(projectCategories(project))
      .map((group) => ({
        label: groupName(group),
        children: projectCategories(project)
          .filter(
            (c) =>
              c.group === group &&
              (objectType(c) === objectType(category(f.category)) ||
                (['line', 'polygon'].includes(c.geometry) && ['line', 'polygon'].includes(f.geometry))),
          )
          .map((c) => ({
            label: c.name,
            action: () =>
              edit(() => {
                selected = transferObjects(
                  project,
                  selectedFeatures(),
                  c.id,
                  { preserveAttributes: true, childrenOf: tileCache.sourceChildrenOf, lookup: featureById },
                ).map((feature) => feature.id);
                markNodes(null, []);
                active = c.id;
                drawingCategory = c.id;
              }),
          })),
      }))
      .filter((g) => g.children.length),
  });
  if (!f.extensions?.svgSource) items.push(...(advanced?.contextItems() || []));
  if (['line','polygon'].includes(f.geometry)&&!f.extensions?.svgSource)
    items.push({
      label: '新增节点',
      action: () => insertNodeAt(q),
    });
  if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(f.category)) {
    const parent = featureById(smartMemberPart(f)?.parent) || f;
    items.push({ label: '生成辅路', action: () =>
      parent.extensions?.smartRoad?.enabled
        ? smartRoadUI?.beginSideRange?.(parent, true, 'both')
        : sideRoadDialog(project, parent, (options) => edit(() => {
          createSideRoads(project, parent, options);
        }, '生成普通辅路')) });
    for (const [enabled, label] of [
      [true, '设置辅路区段'],
      [false, '清除辅路区段'],
    ])
      items.push({
        label,
        children: [
          ['both', '双侧'],
          ['left', '左侧'],
          ['right', '右侧'],
        ].map(([side, label]) => ({ label, action: () => smartRoadUI?.beginSideRange?.(parent, enabled, side) })),
      });
  }
  if (!f.extensions?.svgSource)
    items.push(
      {
        label: '合并选中节点',
        disabled: !(
          selected.filter((id) => featureById(id)?.geometry === 'line').length === 2 ||
          nodeSet.size === 2
        ),
        action: mergeSelected,
      },
    );
  items.push({ separator: true }, { label: currentStructureSpan() ? '删除区段' : '删除对象', shortcut: 'Delete', action: deleteSelected });
  if(!f.extensions?.svgSource)items.push({label:'断开路径',disabled:!commandEnabled('breakPaths'),action:disconnectSelected});
  showMenu(arrangeContextMenu(items,settings(project).shortcuts,shortcutLabel), e.clientX, e.clientY);
});

function welcomeFrame() {
  return new Promise(resolve => {
    // The loading message is already in a separate native window. Chromium
    // can throttle frame callbacks in the concealed editor until it is shown.
    let frame;
    const finish = () => {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      resolve();
    };
    const timeout = setTimeout(finish, 50);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
  });
}
let startupNames;
function preloadStartupNames() {
  return startupNames ??= nameGeneratorUI.preload().then(() => null, error => error);
}
async function showLoadedEditor() {
  if (!startScreen?.active()) return;
  startScreen.loading('正在加载本地地名词库…');
  const nameError = await preloadStartupNames();
  startScreen.loading('正在绘制地图…');
  await welcomeFrame();
  viewportPixelWidth = map.clientWidth;
  if (isPlanet(project) || planetUI?.isEditing()) {
    const centerY = view.y + view.h / 2;
    view.h = view.w * map.clientHeight / Math.max(1, map.clientWidth);
    view.y = centerY - view.h / 2;
    zoomLevels.reset(scale());
    render();
  } else fit();
  await planetUI?.waitForInitialPaint();
  await welcomeFrame();
  await startScreen.close();
  return nameError;
}
async function loadProject(data, { keepPlanetEdit = false, deferWelcome = false, filePath = '' } = {}) {
  projectLoadCount++;
  if (mobile && projectLoadCount === 1 && !localStorage.getItem('ofmp.android.activeLayer')) {
    const existing = await startScreen?.listProjects?.().catch(() => []);
    if (existing?.length || localStorage.getItem('ofmp.recovery')) active = 'street';
  }
  if (startScreen?.active()) {
    startScreen.loading('正在整理地图数据…');
    void preloadStartupNames();
    await welcomeFrame();
  }
  let damaged = 0, repaired = 0;
  const p = validateProject(data, {
    tolerant: true,
    onWarning: (count) => (damaged = count),
    onRepair: () => repaired++,
  });
  const diskName = isPlanet(p) ? projectFileName(filePath || await window.desktop?.projectPath?.(p.id)) : '';
  if (diskName) p.name = diskName;
  if (!keepPlanetEdit) await window.desktop?.forgetPlanetEdit?.();
  railwayUI?.close(false, false);
  selectionTools?.cancel();
  smartRoadUI?.close();
  if (engineeringUI?.isActive()) engineeringUI.close();
  sketchUI?.close(false);
  await advanced?.flush();
  markNodes(null, []);
  selectedRelations = [];
  // Object URLs belong to the old project.  Releasing them before preparing
  // previews for the new project prevents two large SVG scenes from coexisting
  // during an open operation.
  assetURLs.clear();
  rasterDetails.clear();
  renderedReferences = null;
  vectorPreviewJobs.clear();
  vectorPreviewFailures.clear();
  // Convert legacy smart-road centreline bridge/tunnel intervals to ordinary
  // derived paths once on load. New edits never store such intervals again.
  migrateLegacySmartRoadStructures(p);
  // Normalize legacy administrative junctions before the first selection
  // and history snapshot. A cached but unverified network would otherwise
  // keep old crossing boundaries indivisible until a later geometry edit.
  maintainAdministrativeBoundaries(p);
  separateLineNodes(p);
  const openedPlanetViewport=p.extensions?.planet?.viewport?{...p.extensions.planet.viewport}:null;
  const openedPlanetCamera=p.extensions?.planet?{longitude:p.extensions.planet.longitude,latitude:p.extensions.planet.latitude,zoom:p.extensions.planet.zoom}:null;
  upgradeSVGText(p);
  await migrateLegacyEmbeddedImages(p,{materialize:(reference,data)=>planetUI.materializeLocalSVG(reference,data)});
  project = p;
  stopObjectMeasurement();
  planetFileName = diskName;
  if (mobile) {
    layerQuery = $('layerSearch').value = '';
    sidebars.closeMobile();
  }
  setProjectCatalog(project);
  if(isPlanet(p)){
    const ratio=map.clientWidth/Math.max(1,map.clientHeight),saved=openedPlanetViewport,
      w=saved?.w>0?saved.w:Math.max(p.extent.width,p.extent.height*ratio)*1.12,h=w/ratio;
    view={x:saved?.w>0?saved.x:(p.extent.width-w)/2,y:saved?.h>0?saved.y+saved.h/2-h/2:(p.extent.height-h)/2,w,h};
  }
  activeLabelPlace = LABEL_TYPES.some(item=>item.id===p.extensions?.display?.activeLabelPlace)
    ? p.extensions.display.activeLabelPlace : LABEL_DEFAULT_PLACE;
  Object.assign(p.extensions.display, { activeLabelPlace });
  contentRevision++;
  // A reference returned by the previous project's history writer must
  // never participate in the first history record of this project.
  snapshotCache = null;
  persistedSnapshot = null;
  selected = [];
  hidden = new Set(p.extensions.layers?.hidden || []);
  locked = new Set(p.extensions.layers?.locked || []);
  viewOnly = p.extensions.layers?.viewOnly || null;
  draft = [];
  continuing = null;
  console.info('[B3] loadProject 清空历史', {
    previousProject: project?.id,
    nextProject: p.id,
    planet: isPlanet(p),
    history: history.length,
    future: future.length,
    assets: historyCodec.assetIds().length,
  });
  history = [];
  future = [];
  historyCodec.reset();
  clearRecentHistory();
  // Release the previous document's spatial indexes and worker before
  // preparing a potentially much larger first frame.
  if (mobile) {
    cameraRenderer?.close();
    cameraRenderer = cameraRequested = null;
    mobileMapSize = null;
    tileCache.invalidate();
    retainedSceneWindow = null;
  }
  invalidateScene();
  // Wait until the newly opened project's history owns the editor state.
  // Without this, the welcome project's asynchronous hydration could race the
  // first property edit of a large imported SVG map.
  await advanced?.hydrate();
  // For startup, wait for the editor's full-size viewport to paint the map.
  // A recovered local edit first loads its parent without painting it here.
  setTool('select', false, { deferRender: true });
  if(isPlanet(p)){
    const planet=p.extensions.planet,saved=openedPlanetViewport;
    if(saved&&saved.w>0&&saved.h>0&&saved.projection===planet.editorProjection){
      const h=saved.w*map.clientHeight/map.clientWidth;view={x:saved.x,y:saved.y+saved.h/2-h/2,w:saved.w,h};
    }else{
      const ratio=map.clientWidth/Math.max(1,map.clientHeight),width=Math.max(p.extent.width,p.extent.height*ratio)*1.12,h=width/ratio;
      view={x:(p.extent.width-width)/2,y:(p.extent.height-h)/2,w:width,h};
    }
    planetUI?.restoreCamera(openedPlanetCamera);
    if (!startScreen?.active()) { zoomLevels.reset(scale()); render(); }
  } else if (!startScreen?.active()) fit();
  panels();
  void primeVectorReferencePreviews(p);
  if(!isPlanet(p))fillUI?.preload();
  syncSnapSettings();
  const notices = [];
  // On large mobile maps the first frame must fit beside the decoded
  // document. Capture the undo baseline on the first mutation instead.
  if (!compactMobileScene()) snapshot();
  const nameError = !deferWelcome && await showLoadedEditor();
  setTimeout(() => primeCameraSource(p, revision), 0);
  if (nameError) notices.push(nameError.message);
  if (repaired) notices.push(`已为 ${repaired} 项无效设置或属性使用默认值`);
  if (damaged) notices.push(`部分存档已损坏，已跳过 ${damaged} 项异常数据并打开其余内容`);
  notify(notices.join('。') || '项目已打开');
}
// End-to-end fixtures keep a project-shaped variable alive across reloads.
// Return the loaded layered project and expose a real save snapshot so tests
// exercise the persistence boundary instead of relying on object identity.
window.__ofmpLoadProjectForTest = async (data) => {
  await loadProject(data);
  return project;
};
window.__ofmpSelectRelationForTest = (id) => selectRelationIds([id]);
window.__ofmpSelectFeatureForTest = (ids) => selectFeatureIds(Array.isArray(ids) ? ids : [ids]);
window.__ofmpSaveProjectForTest = () => JSON.parse(serializeProject(project));
function updateCameraScale(renderScale,layoutScale=renderScale){
  const percent=renderScale*100;
  const text='Z '+osmZoom(layoutScale).toFixed(1)+' · '+(percent<1?percent.toFixed(2):Math.round(percent))+'%',
    zoomLabel = $('zoomLabel');
  if (zoomLabel.textContent !== text) zoomLabel.textContent = text;
  const control=document.querySelector('.scale');
  if (control && !control.hidden && (scaleBarState?.element !== control || scaleBarState.scale !== renderScale)) {
    control.innerHTML = scaleMarkup(renderScale);
    scaleBarState = { element: control, scale: renderScale };
  }
}
async function activateWorkspace(data,viewport){
  console.info('[B3] activateWorkspace start', {
    from: project?.id,
    to: data?.id,
    planet: isPlanet(data),
    history: history.length,
    future: future.length,
    assets: historyCodec.assetIds().length,
  });
  await advanced?.flush();
  const state={project,selected,active,activeLabelPlace,drawingCategory,lastEditableCategory,history,future,hidden,locked,view:{...view},dirty,contentRevision,revision,snapshotCache,persistedSnapshot,viewOnly,referenceSelection};
  project=validateProject(data);selected=[];history=[];future=[];hidden=new Set(project.extensions.layers?.hidden||[]);locked=new Set(project.extensions.layers?.locked||[]);viewOnly=project.extensions.layers?.viewOnly||null;
  historyCodec.beginProject(project.id);
  project.name = state.project.name;
  referenceSelection=null;markNodes(null,[]);draft=[];continuing=null;snapshotCache=persistedSnapshot=null;
  view={...viewport};contentRevision++;invalidateScene();zoomLevels.reset(scale());setTool('select',false,{deferRender:true});
  await advanced?.hydrate();render();panels();
  console.info('[B3] activateWorkspace done', {
    project: project?.id,
    planet: isPlanet(project),
    history: history.length,
    future: future.length,
    assets: historyCodec.assetIds().length,
  });
  return state;
}
async function restoreWorkspace(state){
  console.info('[B3] restoreWorkspace start', {
    from: project?.id,
    to: state?.project?.id,
    history: history.length,
    restoredHistory: state?.history?.length,
    restoredFuture: state?.future?.length,
    assets: historyCodec.assetIds().length,
  });
  await advanced?.flush();
  ({project,selected,active,activeLabelPlace,drawingCategory,lastEditableCategory,history,future,hidden,locked,view,dirty,contentRevision,revision,snapshotCache,persistedSnapshot,viewOnly,referenceSelection}=state);
  historyCodec.beginProject(project.id);
  markNodes(null,[]);draft=[];continuing=null;invalidateScene();zoomLevels.reset(scale());setTool('select',false,{deferRender:true});await advanced?.hydrate();render();panels();
  console.info('[B3] restoreWorkspace done', {
    project: project?.id,
    history: history.length,
    future: future.length,
    assets: historyCodec.assetIds().length,
  });
}
function nearestOnLine(f, q) {
  return f ? (f.nodes.length > 4096 ? nodeWindow(project, f).nearestSegment(q) : nearestBoundary(project, f, q)) : null;
}
function nearestLineForGesture(f, q, event) {
  const childId = event?.target?.closest?.('[data-smart-child]')?.dataset.smartChild;
  const smart = f?.extensions?.smartRoad?.enabled;
  if (!childId || !smart) return nearestOnLine(f, q);
  // Smart members are rendered as offset carriageways, but their SVG data-id
  // intentionally resolves to the source road.  Use the painted member only
  // to locate the station along the road, then return the exact source
  // centreline point that insertAt requires. This keeps the normal line-drag
  // gesture identical for ordinary and smart roads, including edge hits.
  const scene = deriveSmartProject(project, `${contentRevision}:line-drag-hit`);
  const child = scene.features.find((item) => item.id === childId),
    part = child?.extensions?.smartPart;
  if (!child || part?.parent !== f.id || !['main', 'side', 'connector'].includes(part.role))
    return nearestOnLine(f, q);
  const visual = nearestOnPoints(child.nodes.map((id) => scene.nodes[id]).filter(Boolean), q),
    source = nearestOnPoints(f.nodes.map((id) => project.nodes[id]).filter(Boolean), q);
  if (!source) return null;
  return { ...source, d: visual?.d ?? source.d };
}
function insertNodeAt(q, selectionOnly = false) {
  const nearest = nearestSelectedInsertion(q) ||
    nearestPath(project, q, contentRevision, selectionOnly ? f => selected.includes(f.id) && editable(f) : editable);
  if (!nearest) return;
  insertResolvedNode(nearest);
}
function insertResolvedNode(nearest) {
  edit(() => {
    const f = nearest.feature;
    selected = [f.id];
    markNodes(f, [insertAt(project, f, nearest)]);
  }, '插入节点');
}
function nearestDeletableNode(q) {
  const box = {x:view.x,y:view.y,x2:view.x+view.w,y2:view.y+view.h};
  const eligible = f => editable(f) && !f.extensions?.svgSource && ['line','polygon'].includes(f.geometry);
  const find = candidates => {
    let best = null;
    for (const feature of candidates) {
      if (!eligible(feature)) continue;
      const near = nodeWindow(project,feature).nearest(q,NODE_HIT_RADIUS_PX / scale());
      if (!near) continue;
      const point = project.nodes[near.id], distance = Math.hypot(point.x-q.x,point.y-q.y);
      if (!best || distance < best.distance) best = {feature,id:near.id,distance};
    }
    return best;
  };
  return find(selectedFeatures()) || find(tileCache.querySource(project,revision,zoomLevels.layoutScale,box,visible));
}
function nearestSelectedInsertion(q) {
  let best = null;
  for (const feature of selectedFeatures()) {
    if (!editable(feature) || !(feature.geometry === 'line' || mobile && feature.geometry === 'polygon') ||
      mobile && feature.extensions?.svgSource) continue;
    const selectedPairs = [];
    if (nodeOwner === feature.id && nodeSet.size > 1)
      for (let index = 1; index < feature.nodes.length; index++)
        if (nodeSet.has(feature.nodes[index - 1]) && nodeSet.has(feature.nodes[index])) selectedPairs.push(index);
    if (selectedPairs.length) {
      for (const index of selectedPairs) {
        const hit = segmentNear(q, project.nodes[feature.nodes[index - 1]], project.nodes[feature.nodes[index]]);
        if (!best || hit.d < best.d) best = { ...hit, feature };
      }
    } else {
      const hit = nearestOnLine(feature, q);
      if (hit && (!best || hit.d < best.d)) best = { ...hit, feature };
    }
  }
  return best;
}
function nearestModifierNodeTarget(kind, at) {
  if (!at || tool !== 'select' || drag) return null;
  const box = { x: view.x, y: view.y, x2: view.x + view.w, y2: view.y + view.h };
  const eligible = (feature) => editable(feature) && !feature.extensions?.svgSource &&
    (kind === 'insert' ? ['line', 'polygon'].includes(feature.geometry) :
      ['line', 'polygon', 'point'].includes(feature.geometry));
  const selectedCandidates = selectedFeatures().filter(eligible);
  const candidates = selectedCandidates.length ? selectedCandidates :
    tileCache.querySource(project, revision, zoomLevels.layoutScale, box, visible)
      .filter((feature) => eligible(feature) && category(feature.category).group === category(active).group);
  let best = null;
  for (const feature of candidates) {
    const window = nodeWindow(project, feature);
    if (kind === 'insert') {
      for (const segment of window.segments(box)) {
        const point = projectSegment(at, segment.a, segment.b);
        if (!best || point.d < best.distance)
          best = { feature, point, segment, distance: point.d };
      }
    } else {
      for (const node of window.visible(box, 0)) {
        const distance = Math.hypot(node.q.x - at.x, node.q.y - at.y);
        if (!best || distance < best.distance) best = { feature, node, distance };
      }
    }
  }
  return best;
}
function modifierNodeAction(kind, pending = null) {
  if (!cursorOnMap || !cursorWorld || tool !== 'select' || drag) return;
  const best = pending?.target || nearestModifierNodeTarget(kind, cursorWorld);
  if (!best) return;
  if (kind === 'insert') {
    edit(() => {
      const id = insertAt(project, best.feature, best.point, { forceNew: true });
      project.nodes[id] = { ...project.nodes[id], x: cursorWorld.x, y: cursorWorld.y };
      delete project.nodes[id].generatedBy;
      selected = [best.feature.id];
      markNodes(best.feature, [id]);
      if (best.feature.extensions?.smartRoad?.enabled)
        reflowSmartRoadMembers(project, best.feature, smartReflowContext(best.feature));
      if (isRoad(best.feature.category)) connectSmartRoadCrossings(project, best.feature, roadCrossingContext(best.feature));
    }, '插入节点');
    return;
  }
  edit(() => {
    const feature = best.feature;
    const id = best.node.id;
    captureGeneratedMemberNodes(project, feature, [id]);
    const movedId = detachNode(project, feature, id, nodeOwnerFeatures(id, feature));
    const target = cursorWorld;
    if (!target) return;
    project.nodes[movedId] = { ...project.nodes[movedId], x: target.x, y: target.y };
    delete project.nodes[movedId].generatedBy;
    selected = [feature.id];
    markNodes(feature, [movedId]);
    if (feature.extensions?.smartRoad?.enabled)
      reflowSmartRoadMembers(project, feature, smartReflowContext(feature));
    if (isRoad(feature.category)) connectSmartRoadCrossings(project, feature, roadCrossingContext(feature));
  }, '移动节点');
}
function structureSectionTarget(point) {
  const { id, ids } = bridgeSelection;
  const tolerance = 20 / scale();
  function locate(feature) {
    if (feature?.geometry !== 'line' || !editable(feature)) return null;
    const near = nearestOnLine(feature, point);
    return near && near.d <= tolerance ? { feature, near } : null;
  }
  if (id) return locate(featureById(id));
  if (!ids.length) return locate(hit(point));
  let best = null;
  for (const candidate of ids) {
    const target = locate(featureById(candidate));
    if (target && (!best || target.near.d < best.near.d)) best = target;
  }
  return best;
}
function startBridge(kind = 'bridge', selectedIds = selected) {
  const ids = selectedIds
    .map(featureById)
    .filter(Boolean)
    .filter((f) => f.geometry === 'line' && editable(f))
    .map((f) => f.id);
  setTool('select');
  bridgeSelection = { id: null, ids, first: null, kind };
  render();
}
function disconnectSelected() {
  let nearest = null;
  if (!nodeSet.size && cursorWorld)
    for (const f of selectedFeatures()) {
      if (f.geometry !== 'line' || !editable(f)) continue;
      const point = nodeWindow(project, f).nearest(cursorWorld, Infinity);
      if (point && (!nearest || point.d < nearest.point.d)) nearest = { feature: f, point };
    }
  edit(() => {
    for (const f of selectedFeatures()) {
      const ids = nearest
        ? nearest.feature === f
          ? [nearest.point.id]
          : []
        : [...nodeSet].filter((id) => f.nodes.includes(id));
      for (const id of ids) {
        if (f.geometry === 'polygon') openPolygon(project, f, id);
        else if (f.geometry === 'line') {
          const activeSpan = selectedSpan?.featureId === f.id ? selectedSpan.spanId : pickedSpanSelections.get(f);
          const old = f.spans?.find((span) => span.id === activeSpan && ['bridge', 'tunnel'].includes(span.kind));
          const nodes = old && new Set(spanNodes(f, old));
          const cut = project.nodes[id];
          const parts = disconnectSmartRoadAt(project, f, id);
          if (nodes) for (const part of parts) {
            const span = part.spans?.find((candidate) => candidate.kind === old.kind &&
              spanNodes(part, candidate).every((node) => nodes.has(node) ||
                (nodes.has(id) && Math.hypot(project.nodes[node].x - cut.x, project.nodes[node].y - cut.y) < 1e-6)));
            if (span) {
              splitSpanSelections.set(part, span.id);
              pickedSpanSelections.set(part, span.id);
              if (part === f) selectedSpan = inheritedSplitSpan(part, cursorWorld || cut);
            } else if (selectedSpan?.featureId === part.id) selectedSpan = null;
          }
        }
      }
    }
    markNodes(null, []);
  });
}
let pickerHintMode = null;
function updateOperationHint() {
  if (mobile) {
    mobileDrawingBar?.update();
    androidToolbar?.update({
      drawing: !!mobileDrawing() || ['point', 'continue-pick'].includes(tool),
      additive: touchTools.add, planet: isPlanet(project) || !!planetUI?.isEditing(),
    });
    androidSelectionBar?.update();
    applyInterfaceSettings(document, settings(project));
    return;
  }
  if (!$('hint')) return;
  const contextOverride = sketchUI?.active() ? sketchUI.hint() :
    railwayUI?.isActive() ? railwayUI.hint() : roadJunctionUI?.isActive() ? roadJunctionUI.hint() :
    engineeringUI?.isActive() && !['line', 'polygon', 'point'].includes(tool)
      ? engineeringUI.hint() : smartRoadUI?.isActive() ? smartRoadUI.hint() : '';
  const config = settings(project);
  applyInterfaceSettings(document, config);
  $('hint').textContent = operationHint({
    picker: pickerHintMode,
    tool,
    drag: drag?.type,
    reference: project.references.find((r) => r.id === referenceSelection),
    bridge: bridgeSelection,
    removeSpan: removeSpanMode,
    endpoint: hoverEndpoint && !drag,
    selected: selected.length,
    canBoolean: selected.length >= 2 && selectedFeatures().every((f) => f.geometry === 'polygon'),
    canSimplify: selectedFeatures().some((f) => ['line', 'polygon'].includes(f.geometry)),
    canSmooth: selectedFeatures().some((f) => ['line', 'polygon'].includes(f.geometry)),
    canReverse: selectedFeatures().some((f) => f.geometry === 'line'),
    canConnect: commandEnabled('joinPaths'),
    canDisconnect: commandEnabled('breakPaths'),
    nodes: nodeSet.size,
    draft: draft.length,
    hole: holeTarget,
    category: category(active)?.name || '',
    shift: modifierDown(config.drawSnapModifier),
    snap: $('snap')?.checked,
    currentLayer: config.boxSameLayer || config.boxSameSublayer,
    doubleClick: config.doubleClickDraw,
    shortcuts: config.shortcuts,
    selectedSpan,
    lineDragAction: config.lineDragAction,
    objectDragModifier: config.objectDragModifier,
    drawSnapModifier: config.drawSnapModifier,
    tapInsertNodeKey: config.tapInsertNodeKey,
    tapMoveNodeKey: config.tapMoveNodeKey,
    contextOverride,
    orthogonal: orthogonalDrawing,
    orthogonalDirectionPicking,
    directionModifier: config.directionModifier,
    engineering: engineeringUI?.isActive(),
    viewOnly: viewOnly && (isGroupKey(viewOnly) ? viewOnly.slice(6) : category(viewOnly)?.name || viewOnly),
  });
}
function mobileContinuationEndpoints() {
  return selectedFeatures().filter(f => !f.extensions?.svgSource && editable(f) && visible(f) &&
    (f.geometry === 'line' || f.geometry === 'polygon' && f.openPath)).flatMap(f =>
    [...new Set([f.nodes[0], f.nodes.at(-1)])].flatMap(nodeId => {
      const point = project.nodes[nodeId];
      return point ? [{ featureId: f.id, nodeId, point }] : [];
    }));
}
function endpointAt(q) {
  if (!q) return null;
  if (mobile && tool === 'continue-pick') {
    let nearest = null, limit = 14 / scale();
    for (const entry of mobileContinuationEndpoints()) {
      const d = Math.hypot(entry.point.x - q.x, entry.point.y - q.y);
      if (d < limit) { nearest = entry; limit = d; }
    }
    return nearest;
  }
  const f = featureById(selected[0]);
  if (
    ['select','continue-pick'].includes(tool) &&
    !drag &&
    !bridgeSelection &&
    !removeSpanMode &&
    selected.length === 1 &&
    (f?.geometry === 'line' || (f?.geometry === 'polygon' && f.openPath)) &&
    editable(f)
  ) {
    const id = [f.nodes[0], f.nodes.at(-1)].find(
      (id) => Math.hypot(project.nodes[id].x - q.x, project.nodes[id].y - q.y) <= NODE_HIT_RADIUS_PX / scale(),
    );
    if (id) return { featureId: f.id, nodeId: id };
  }
  return null;
}
function updateEndpointHover(q) {
  const next = endpointAt(q);
  if (next?.nodeId !== hoverEndpoint?.nodeId) {
    hoverEndpoint = next;
    render();
  } else updateOperationHint();
}
async function historyJump(index) {
  if (sessionHistoryEnabled) {
    if (index < 0 || index > history.length + future.length) return;
    const redo = index > history.length;
    for (let steps = Math.abs(index - history.length); steps > 0; steps--) {
      const depth = history.length;
      await stepHistory(redo);
      if (depth === history.length) break;
    }
    return;
  }
  const states = [...history, historyState(), ...[...future].reverse()];
  if (index < 0 || index >= states.length) return;
  const before = project,
    rev = contentRevision;
  try {
    const target = states[index];
    console.info('[B3] historyJump 开始恢复', {
      index,
      total: states.length,
      targetKind: target?.__ofmp_history ? 'disk-ref' : 'memory',
      assets: historyCodec.assetIds().length,
    });
    const restored = validateProject(await restoreHistoryState(states[index]));
    if (project !== before || contentRevision !== rev || drag || draft.length) return;
    project = restored;
    history = states.slice(0, index);
    future = states.slice(index + 1).reverse();
    selected = selected.filter((id) => project.features.some((f) => f.id === id));
    setTool('select');
    engineeringUI?.syncFromProject();
    changed();
  } catch (error) {
    console.error('[B3] historyJump 恢复失败', {
      project: project?.id,
      index,
      total: states.length,
      assets: historyCodec.assetIds().length,
      error: error.message,
      stack: error.stack,
    });
    notify('读取历史记录失败：' + error.message);
  }
}
function focusObjects(ids, point) {
  selected = ids.filter((id) => !!featureById(id));
  viewOnly = null;
  const focused = selectedFeatures();
  for (const f of focused) hidden.delete(f.category);
  setTool('select');
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  if (point) {
    minX = maxX = point.x;
    minY = maxY = point.y;
  } else
    for (const f of focused)
      for (const id of allNodes(f)) {
        const q = project.nodes[id];
        if (!q) continue;
        minX = Math.min(minX, q.x);
        maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y);
        maxY = Math.max(maxY, q.y);
      }
  if (Number.isFinite(minX)) {
    const ratio = map.clientWidth / map.clientHeight;
    view.w = point ? Math.max(100, Math.min(view.w, 600)) : Math.max(100, maxX - minX + 80, (maxY - minY + 80) * ratio);
    view.h = view.w / ratio;
    view.x = (minX + maxX - view.w) / 2;
    view.y = (minY + maxY - view.h) / 2;
    zoomLevels.reset(scale());
  }
  invalidateScene();
  render();
  panels();
}
$('layerList').addEventListener('change', (event) => {
  if (!event.target.matches('.layer-index')) return;
  const id = event.target.closest('[data-category]').dataset.category;
  edit(() => swapLayerIndex(project, id, Number(event.target.value)));
});
installLayerReorder($('layerList'), () => project, edit);
installReferenceReorder($('layerList'), moveLayerReferences);
$('layerList').addEventListener(
  'click',
  (event) => {
    if (event.target.matches('.layer-index')) event.stopImmediatePropagation();
  },
  true,
);
$('joinPaths').onclick = mergeSelected;
$('breakPaths').onclick = disconnectSelected;
roadJunctionUI = installRoadJunctionTools({
  preferencesChanged: () => { snapshotCache = null; dirty = true; },
  renderTabs: propertyTabs,
  map,
  point: coord,
  getProject: () => project,
  getActive: () => active,
  getSelected: () => selected,
  getScene: () => deriveSmartProject(project, contentRevision),
  hitRoad: (q) => {
    const found = hit(q);
    return found?.geometry === 'line' && isRoad(found.category) ? found : null;
  },
  getView: () => ({ ...view }),
  getScale: scale,
  setTool,
  edit,
  connectRoad: connectedNewRoad,
  additiveSelection: (event) => additiveSelectionActive(event) || touchTools.add,
  select: (ids) => {
    selected = ids;
    markNodes(null, []);
  },
  setNodeSelection: (featureId, ids) => {
    const feature = featureById(featureId);
    if (!feature || !ids?.length) return markNodes(null, []);
    markNodes(feature, ids.filter((id) => feature.nodes.includes(id)));
  },
  redraw: render,
  panels,
  notify,
});
function refreshPlatformPreview() {
  if (!railwayUI?.isActive() || railwayUI.mode() !== 'platform') return;
  const overlay = $('overlay'), previous = overlay.querySelector('[data-platform-overlay]');
  const markup = railwayUI.overlay();
  if (previous) previous.outerHTML = markup;
  else overlay.insertAdjacentHTML('beforeend', markup);
}
function refreshEngineeringOverlay() {
  const overlay = $('engineeringOverlay');
  if (!overlay || !engineeringUI) return;
  engineeringUI.paintOverlay(overlay);
  const snapLayer = $('engineeringSnap');
  if (!snapLayer) return;
  const mark = map.dataset.tool === 'engineering' && snapHit?.kind &&
    !modifierDown(settings(project).drawSnapModifier) && (snapHit.smartSnap?.point || snapHit);
  snapLayer.setAttribute('visibility', mark ? 'visible' : 'hidden');
  if (mark) {
    const ratio = 1 / scale();
    for (const [key, value] of Object.entries({ cx: mark.x, cy: mark.y, r: 7 * ratio, 'stroke-width': 2 * ratio }))
      snapLayer.setAttribute(key, value);
  }
}
sketchUI = installSketchTool({
  map, canvas: $('sketchCanvas'), bar: $('sketchOptions'), button: $('sketchTool'),
  mobile,
  project: () => project,
  layer: () => active,
  enabled: () => !isPlanet(project),
  point: coord,
  selectionModifier: event => event.altKey ? 'subtract' : event.shiftKey || additiveSelectionActive(event) ? 'add' : null,
  showMenu,
  view: () => view,
  gridOrigin: () => {
    const box = project.extensions.planetOrigin?.box;
    const scale = project.extensions.planetWorkspaceScale || 1;
    return box ? { x: -box.x / scale, y: -box.y / scale } : { x: 0, y: 0 };
  },
  locked: id => locked.has(id) || locked.has('group:' + category(id, project)?.group),
  focusCanvas: () => { document.activeElement?.blur(); closeMenu(); },
  showPanel: () => { if (!mobile) sidebars.openRight(); },
  prepare: () => {
    fillUI?.close();
    engineeringUI?.close();
    railwayUI?.close();
    stopObjectMeasurement();
    selected = [];
    setTool('select', false);
  },
  panels, notify, updateHint: updateOperationHint,
  updateToolbar: () => updateTouchToolbar(),
  rememberSettings: () => { dirty = true; contentRevision++; snapshotCache = null; },
  save: apply => edit(apply, '编辑手绘草图', {
    sketchOnly: true, railwaysUnchanged: true, administrativeUnchanged: true,
  }),
  generate: (layer, geometry, polygons) => edit(() => {
    for (const [outer, ...holes] of polygons) {
      const feature = addFeature(project, layer, outer);
      if (geometry === 'line') {
        feature.nodes.push(feature.nodes[0]);
        connectedNewRoad(feature);
        for (const ring of holes) {
          const inner = addFeature(project, layer, ring);
          inner.nodes.push(inner.nodes[0]);
          connectedNewRoad(inner);
        }
      } else if (holes.length) feature.holes = holes.map(ring => ring.map(point => {
        const id = uid();
        project.nodes[id] = point;
        return id;
      }));
    }
  }, '从草图生成路径', { appendOnly: geometry === 'polygon' }),
});
engineeringUI = installEngineeringTool({
  map, mobile,
  additiveSelection: event => additiveSelectionActive(event) || touchTools.add ||
    !mobile && !!settings(project).autoMultiSelectEngineering,
  keepDrawnSelection: () => mobile ? touchTools.add : settings(project).autoMultiSelectEngineering,
  quickDirection: (from, to) => mobile && touchTools.direction ? constrainDirection(from, to) : to,
  point: coord,
  getProject: () => project,
  getFeatureById: featureById,
  deferSelectedGesture: (q, event) => {
    if (tool !== 'select') return false;
    const selectedPaths = selected.map(featureById).filter((feature) =>
      feature && editable(feature) && !feature.extensions?.svgSource &&
      ['line', 'polygon'].includes(feature.geometry));
    for (const feature of selectedPaths) {
      if (nodeWindow(project, feature).nearest(q, NODE_HIT_RADIUS_PX / scale())) return true;
      const nearest = nearestLineForGesture(feature, q, event),
        tolerance = Math.max(12 / scale(), lineWidth(project, feature, scale()) / 2 + 8 / scale());
      if (nearest && nearest.d <= tolerance) return true;
    }
    return false;
  },
  drawLine: (points, categoryId) => {
    return addFeature(project, categoryId, points);
  },
  nearbyPaths: (q, radius, scope) => {
    const box = { x: q.x - radius, y: q.y - radius,
      x2: q.x + radius, y2: q.y + radius };
    tileCache.sourceView(project, revision, zoomLevels.layoutScale,
      { x: box.x, y: box.y, w: radius * 2, h: radius * 2 }, () => true);
    return tileCache.sourceCandidates(box).filter((feature) =>
      feature.geometry === 'line' && !feature.extensions?.smartRoad?.enabled &&
      (scope === 'rail' ? isRail(feature.category) : isRoad(feature.category)));
  },
  getView: () => ({ ...view }),
  getScale: scale,
  getContentRevision: () => contentRevision,
  isSnapEnabled: () => $('snap').checked && !modifierDown(settings(project).drawSnapModifier),
  snapTolerance: () => Math.max(2, Math.min(40, +$('snapRadius').value || 12)) / scale(),
  getActiveCategory: () => active,
  findPathGuideAt: (q, tolerance, scope, drawingCategory) => {
    const radius = drawingCategory ? tolerance : Math.max(0.2, tolerance);
    const box = { x: q.x - radius, y: q.y - radius, w: radius * 2, h: radius * 2 };
    const sourceTile = tileCache.sourceView(project, revision, zoomLevels.layoutScale, box, visible);
    const scene = deriveSmartProject(sourceTile.project, `${contentRevision}:${sourceTile.key}`);
    let best = null;
    for (const feature of scene.features) {
      if (feature.geometry !== 'line' ||
        scope && !(scope === 'rail' ? isRail(feature.category) : isRoad(feature.category)) ||
        drawingCategory && (!editable(feature) || !compatibleSnap({category:drawingCategory,geometry:'line'},feature,{smart:$('snapSmart').checked})) ||
        drawingCategory && ($('snapSameLayer').checked && feature.category !== drawingCategory ||
          $('snapSameLevel').checked && (feature.level ?? 0) !== defaultLevel(drawingCategory))) continue;
      const points = feature.nodes.map((id) => scene.nodes[id]).filter(Boolean);
      if (points.length < 2) continue;
      const finiteHit = drawingCategory && $('snapNodesOnly').checked
        ? points.reduce((best, p, i) => {
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          return !best || d < best.d ? { ...p, d, index: Math.min(i, points.length - 2) } : best;
        }, null) : nearestOnPoints(points, q);
      if (!finiteHit || finiteHit.d > radius || best && finiteHit.d >= best.distance) continue;
      const endpointDistance = drawingCategory ? 0 : 8 / scale();
      let segment = finiteHit.index;
      let endpoint = null;
      if (Math.hypot(q.x - points[0].x, q.y - points[0].y) <= endpointDistance) {
        segment = 0;
        endpoint = points[0];
      } else if (Math.hypot(q.x - points.at(-1).x, q.y - points.at(-1).y) <= endpointDistance) {
        segment = points.length - 2;
        endpoint = points.at(-1);
      }
      const guide = { id: `path:${feature.id}:${segment}`, type: 'line', invisible: true,
        a: { x: points[segment].x, y: points[segment].y },
        b: { x: points[segment + 1].x, y: points[segment + 1].y },
        sourcePoints: points.slice(Math.max(0, segment - 4),
          Math.min(points.length, segment + 6)).map(({ x, y }) => ({ x, y })) };
      const projected = projectOnGuide(guide, drawingCategory ? finiteHit : endpoint || q);
      if (!projected) continue;
      const oneway = read(feature, ONEWAY);
      best = { guide, ...projected, distance: finiteHit.d,
        road: isRoad(feature.category),
        direction: oneway === 'yes' || oneway === true ? 1 : oneway === '-1' ? -1 : null };
    }
    return best;
  },
  pathGuideAlternatives: (sourcePath, scope) => {
    const parts = /^path:(.+):(\d+)$/.exec(sourcePath);
    if (!parts) return [];
    const featureId = parts[1];
    const sourceTile = tileCache.sourceView(project, revision,
      zoomLevels.layoutScale, view, visible);
    const scene = deriveSmartProject(sourceTile.project,
      `${contentRevision}:${sourceTile.key}`);
    const feature = scene.features.find((item) => item.id === featureId &&
      item.geometry === 'line' &&
      (scope === 'rail' ? isRail(item.category) : isRoad(item.category)));
    if (!feature) return [];
    const points = feature.nodes.map((id) => scene.nodes[id]).filter(Boolean);
    const oneway = read(feature, ONEWAY);
    const direction = oneway === 'yes' || oneway === true ? 1 :
      oneway === '-1' ? -1 : null;
    const result = [];
    for (let segment = 0; segment + 1 < points.length; segment++) {
      const a = points[segment], b = points[segment + 1];
      if (Math.max(a.x, b.x) < view.x || Math.min(a.x, b.x) > view.x + view.w ||
        Math.max(a.y, b.y) < view.y || Math.min(a.y, b.y) > view.y + view.h)
        continue;
      const guide = { id: `path:${feature.id}:${segment}`, type: 'line',
        a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y },
        sourcePoints: points.slice(Math.max(0, segment - 4),
          Math.min(points.length, segment + 6))
          .map(({ x, y }) => ({ x, y })) };
      result.push({ guide, direction });
    }
    return result;
  },
  selectedPathGuides: () => {
    const center = cursorWorld || { x: view.x + view.w / 2,
      y: view.y + view.h / 2 };
    return selected.map((id) => {
      const feature = featureById(id);
      if (!feature || feature.geometry !== 'line' ||
        !(isRail(active) ? isRail(feature.category) : isRoad(feature.category)))
        return null;
      const points = feature.nodes.map((nodeId) => project.nodes[nodeId]).filter(Boolean);
      if (points.length < 2) return null;
      const hit = nearestOnPoints(points, center);
      if (!hit) return null;
      const segment = hit.index;
      const guide = { id: `path:${feature.id}:${segment}`, type: 'line', invisible: true,
        a: { x: points[segment].x, y: points[segment].y },
        b: { x: points[segment + 1].x, y: points[segment + 1].y },
        sourcePoints: points.slice(Math.max(0, segment - 4),
          Math.min(points.length, segment + 6)).map(({ x, y }) => ({ x, y })) };
      const oneway = read(feature, ONEWAY);
      return { guide, point: { x: hit.x, y: hit.y },
        direction: oneway === 'yes' || oneway === true ? 1 :
          oneway === '-1' ? -1 : null };
    }).filter(Boolean);
  },
  snapPoint: (q, guides, kind, selectedCategory) => {
    const point = snap(q, { category: selectedCategory, geometry: 'line',
      level: defaultLevel(selectedCategory),
      style: project.defaults?.[selectedCategory]?.style || {}, pickerPreview: true,
      engineeringCenter: kind === 'circle-center' },
      null, kind === 'circle-center' ? guides : null);
    snapHit = point?.kind ? point : null;
    return point;
  },
  clearSnap: () => { snapHit = null; },
  redrawOverlay: refreshEngineeringOverlay,
  setTool,
  edit,
  preferencesChanged:()=>{snapshotCache=null;dirty=true;},
  undoProject: () => stepHistory(false, true),
  redoProject: () => stepHistory(true, true),
  connectRoad: connectedNewRoad,
  select: (ids) => {
    selected = ids;
    markNodes(null, []);
  },
  redraw: render,
  panels,
  notify,
});
railwayUI = installRailwayTool({
  redrawPlatformPreview: refreshPlatformPreview,
  additiveSelection: (event) => additiveSelectionActive(event) || touchTools.add,
  autoMultiSelectTurnout: () => !!settings(project).autoMultiSelectTurnout,
  select: (ids) => { selected = ids; markNodes(null, []); },
  snapModifier:()=>settings(project).drawSnapModifier,
  getCursor:()=>cursorOnMap?cursorWorld:null,
  isSnapEnabled: () => $('snap').checked && !modifierDown(settings(project).drawSnapModifier),
  map,
  getView:()=>view,
  getTool: () => tool,
  getProject: () => project,
  getSelected: () => selected,
  getNodes:()=>[...nodeSet],
  getRevision:()=>revision,
  coord,
  getScale:scale,
  getFeature: featureById,
  getActive: () => active,
  shortcuts: () => settings(project).shortcuts,
  editable,
  canEdit: () => !isPlanet(project) || !!planetUI?.isEditing?.(),
  closeEngineering: () => engineeringUI?.isActive() && engineeringUI.close(),
  setTool,
  edit,
  dirty: () => { snapshotCache = null; dirty = true; },
  redraw: render,
  panels,
  notify,
});
smartRoadUI = installSmartRoadEditor({
  map,
  getProject: () => project,
  getRevision: () => revision,
  getScale: scale,
  getActive: () => active,
  getSelected: () => selected,
  // A node selection blocks a click only when the pointer is actually on one
  // of those nodes. Blocking the entire smart-road picker while *any* old
  // node stayed selected made the first click on a visible carriageway after
  // drawing select the parent road instead. The editor performs the precise
  // selected-node hit test before it considers roads or junctions.
  canSelect: () => tool === 'select' && !bridgeSelection && !removeSpanMode,
  visualHit: q => hit(q, true),
  select: (ids) => {
    selected = ids;
    nodeSet.clear();
    nodeOwner = null;
    nodeSelection = null;
  },
  editable,
  point: coord,
  cancelGesture: () => { drag = null; cancelClick(); suppressClick = false; },
  allowPathGesture: (event, q) => {
    const point = q || coord(event);
    const candidate = pathGestureCandidateAt(point, event);
    return !!candidate;
  },
  edit,
  redraw: (geometry = true) => {
    if (geometry) invalidateScene();
    render();
  },
  panels,
  isDrawing: () => ['line', 'polygon'].includes(tool),
  isSelectedNode: (q) =>
    selected.some((id) => {
      const f = featureById(id);
      return (
        f &&
        !f.extensions?.svgSource &&
        ['line', 'polygon'].includes(f.geometry) &&
        nodeWindow(project, f).nearest(q, NODE_HIT_RADIUS_PX / scale())
      );
    }),
  resetTool: () => setTool('select'),
  setComponentSelection: (part) => {
    smartPartSelection = part;
  },
  notify,
});
window.__ofmpSmartDebug = (q) => smartRoadUI?.debugNearest?.(q) || null;
// Kept deliberately read-only for desktop memory diagnostics. It exposes
// aggregate sizes only, never project geometry or user data.
window.__ofmpMemoryDebug = () => ({
  projectName: project.name,
  featureCount: project.features.length,
  smartRoadCount: project.features.filter((feature) => feature.extensions?.smartRoad?.enabled).length,
  revision,
  historyEntries: history.length + future.length,
  historyCharacters: [...history, ...future].reduce(
    (total, value) => total + (typeof value === 'string' ? value.length : 0),
    0,
  ),
  historyStateIds: [...history, ...future, historyState()].map((value) => {
    if (value?.__ofmp_history) return `ref:${value.__ofmp_history.slice(0, 8)}`;
    try {
      return JSON.parse(value).id;
    } catch {
      return 'invalid';
    }
  }),
  historyStateKinds: [...history, ...future, historyState()].map((value) => ({
    type: typeof value,
    marker: typeof value === 'string' ? null : JSON.stringify(value)?.slice(0, 100),
  })),
  snapshotCharacters: snapshot().length,
  historyAssets: historyCodec.stats(),
  historyMemory: { ...historyMemoryUsage(), budgetBytes: historyMemoryBudget, warning: historyMemoryWarning },
  referenceDataCharacters: project.references.reduce((total, reference) => total + (reference.data?.length || 0), 0),
});
// Read-only input diagnostics used by the native pointer fuzz harness. This
// deliberately exposes gesture state rather than invoking any editor code, so
// a failed click can be classified from the same state a user sees on screen.
window.__ofmpInputDebug = () => ({
  tool,
  drag: drag?.type || null,
  selected: [...selected],
  selectedRelations: [...selectedRelations],
  selectedSpan: selectedSpan ? { ...selectedSpan } : null,
  continuing: continuing ? { ...continuing } : null,
  faces: project.features.filter(f=>f.geometry==='polygon').map(f=>({id:f.id,openPath:!!f.openPath,nodes:[...f.nodes],gaps:f.extensions?.boundaryGaps||[]})),
  nodeOwner,
  nodes: [...nodeSet],
  nodeCount: nodeSet.size,
  draftCount: draft.length,
  featureCount: project.features.length,
  featureNodes: project.features.map((feature) => ({ id: feature.id, category: feature.category, name: feature.name || '', label: feature.label || null, nodes: feature.nodes?.length || 0, smart: !!feature.extensions?.smartRoad?.enabled, part: feature.extensions?.smartPart?.role || null, points: (feature.nodes || []).map((id) => project.nodes[id]).filter(Boolean).map((q) => ({ x: q.x, y: q.y })) })),
});
let performanceSummaryProject = null, performanceSummaryNodes = 0;
window.__ofmpPerformanceSummary = () => {
  if (performanceSummaryProject !== project) {
    performanceSummaryProject = project;
    performanceSummaryNodes = Object.keys(project.nodes).length;
  }
  return { features: project.features.length, nodes: performanceSummaryNodes };
};
window.__ofmpPerformanceTarget = () => {
  const rect = map.getBoundingClientRect(), matrix = map.getScreenCTM();
  for (const feature of project.features) {
    if (!['primary', 'rail'].includes(feature.category) || feature.nodes.length < 8) continue;
    for (let i = 1; i < feature.nodes.length; i++) {
      const a = project.nodes[feature.nodes[i - 1]], b = project.nodes[feature.nodes[i]],
        point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        screen = new DOMPoint(point.x, point.y).matrixTransform(matrix),
        x = Math.round(screen.x), y = Math.round(screen.y);
      if (x < rect.left + 24 || x > rect.right - 24 || y < rect.top + 24 || y > rect.bottom - 24) continue;
      const owner = hit(point, true);
      if (owner?.id !== feature.id) continue;
      return { id: feature.id, category: feature.category, nodes: feature.nodes.length, world: point,
        screen: { x, y } };
    }
  }
  return null;
};
window.__ofmpSelectionSummary = () => ({ selected, selectedRelations, nodeOwner, nodes: nodeSet.size, tool, active, viewOnly,
  referenceSelection,
  selectedFeatures: selected.map((id) => featureById(id)).filter(Boolean).map((feature) => ({
    id: feature.id, category: feature.category, geometry: feature.geometry, nodes: feature.nodes?.length, visible: visible(feature),
  })) });
// A native performance harness can enable this read-only probe before a drag
// and read the last gesture after pointerup. It is disabled by default, so
// ordinary editing has no timing allocation on the hot path.
window.__ofmpPerformanceDebug = () => ({
  enabled: !!window.__ofmpPerformanceProbe,
  view: { ...view },
  inputRect: (() => {
    const { left, top, width, height } = cameraScreenRect || map.getBoundingClientRect();
    return { left, top, width, height };
  })(),
  active: activeDragPerf ? { ...activeDragPerf } : null,
  last: lastDragPerf ? { ...lastDragPerf } : null,
});
window.__ofmpHitDebug = (q) => {
  const feature = hit(q, true);
  return feature ? { id: feature.id, category: feature.category, geometry: feature.geometry } : null;
};
circleTool = installCircleTool({
  map,
  active: () => isCircleCategory(active,project) && tool === 'polygon',
  getCategory: () => active,
  point: (event, kind) => snap(coord(event), { category: active, geometry: 'polygon',
    engineeringCenter: kind === 'circle-center', level: defaultLevel(active) }),
  edit,
  project: () => project,
  done: () => setTool('select'),
  redraw: render,
  getView: () => view,
  getScale: scale,
  select: ids => { selected = ids; },
});
fillUI = installFillTool({
  map, button: $('fillTool'), getProject: () => project, getTool: () => tool, getActive: () => active,
  getRevision: () => contentRevision, getScale: scale, getView:()=>({...view}), settings: () => settings(project), coord, edit, notify,
  prepareEdit: snapshot,
  draftSize:()=>draft.length,
  setTool, chooseLayer, render: scheduleRender, panels, readOnly: () => isPlanet(project) && !planetUI?.isEditing?.(),
  visibleFeature:visible,
  select: ids => { selected = ids; }, dirty: () => { dirty = true; }, canDraw: id => !belongsTo(locked, { category: id }),
  openLayerPicker: group => layerPicker.open(group),
  closeLayerPicker: () => layerPicker.close(),
  isPickingLayer: () => layerPicker.isOpen(),
  confirmPickedLayer:()=>layerPicker.confirm(),
  ensureContext: () => {
    const restricted = value => ['建筑', '用地'].includes(
      isGroupKey(value) ? value.slice(6) : value ? category(value)?.group : null,
    );
    if (restricted(viewOnly) || restricted(project.extensions.layers?.viewOnly)) {
      viewOnly = null;
      project.extensions.layers = { ...project.extensions.layers, viewOnly: null };
      invalidateScene();
    }
  },
});
administrativeUI=installAdministrativeTool({map,getProject:()=>project,getScale:scale,getView:()=>view,
  getRevision:()=>contentRevision,getGeometryRevision:()=>geometryRevision,coord,edit,render:scheduleRender,setTool,visible,editable,notify,
  onCursor:q=>{cursorOnMap=true;cursorWorld=q;$('position').textContent=`X ${Math.round(q.x)} m · Y ${Math.round(q.y)} m · Z ${osmZoom(zoomLevels.layoutScale).toFixed(1)}`;},
  select:ids=>{selected=ids;}});
relationUI=installRelationPanel({
  getProject:()=>project,
  getSelectedRelationIds:()=>selectedRelations,
  getSelectedFeatures:()=>selected.map(featureById).filter(Boolean),
  setSelectedRelations:selectRelationIds,
  setSelectedFeatures:selectFeatureIds,
  zoomToRelations,
  edit,
  command: runCommand,
  notify,
  onClose:()=>selectRelationIds([]),
  refresh:()=>{render();panels();},
});
const sidebars = installSidebars();
const layerPicker = installLayerPicker({
  onModeChange: (mode) => {
    if(fillUI?.active())fillUI.pickerChanged();
    pickerHintMode = mode;
    updateOperationHint();
  },
  map,
  getProject: () => project,
  getActive: () => active,
  getSearchQuery: () => layerSearchOverlay?.isOpen?.() ? layerSearchOverlay.query() : '',
  onConfirm: (item) => {fillUI?.pickedLayer(item);layerSearchOverlay?.close?.();},
  onClose: () => layerSearchOverlay?.close?.(),
  isInteracting: () => !!drag || ['line', 'polygon'].includes(tool),
  ownsModifier: (event) => sketchUI?.ownsModifierRelease(event) ||
    railwayUI?.isActive() && railwayUI.mode() === 'turnout' && matchesKey(event, settings(project).drawSnapModifier),
  isBlocked: () => planetUI?.isPlacing(),
  ownsDrawing:()=>!!railwayUI?.ownsDrawKey() || !!engineeringUI?.ownsQuickDraw(),
  isSelectionOnly:()=>!!fillUI?.active(),
  canChoose(item, styling) {
    if (roadJunctionUI?.mode() === 'road-roundabout')
      return ['line', 'polygon'].includes(item.geometry);
    if (!styling) return !fillUI?.active() || fillUI.acceptsPickedLayer(item);
    return !selected.length || selected.some((id) => {
      const feature = featureById(id);
      return feature && (feature.geometry === item.geometry ||
        (['line', 'polygon'].includes(feature.geometry) && ['line', 'polygon'].includes(item.geometry) &&
          (item.geometry !== 'polygon' || feature.nodes.length >= 3)));
    });
  },
  canContinue: () => !drag && (!!hoverEndpoint || selected.length===1 && isAdministrativePlace(featureById(selected[0]),project)),
  choose: (id) => {
    chooseLayer(id);
  },
  hasSelection: () => selected.length > 0 &&
    !engineeringUI?.hasReferenceSelection(),
  restyle: (target) => {
    // Alt chooses the layer of the circle being drawn, even if an unrelated
    // existing object was selected before entering the roundabout tool.
    if (roadJunctionUI?.mode() === 'road-roundabout') return chooseLayer(target);
    if (!selected.length) return chooseLayer(target);
    return edit(() => {
      selected = transferObjects(
        project,
        selectedFeatures(),
        target,
        { preserveAttributes: true, childrenOf: tileCache.sourceChildrenOf, lookup: featureById },
      ).map((feature) => feature.id);
      markNodes(null, []);
      active = target;
    });
  },
  paste: async (inPlace) => {
    setTool('select');
    await nodeClipboardAction('v', inPlace);
  },
  draw: (item) => {
    if(fillUI?.active())return;
    planetUI?.toMap();
    setTool(item.geometry, true);
  },
  preview: (item, pointer) => {
    if(fillUI?.active()){snapHit=null;fillUI.pickerPreview(item,pointer);return;}
    const rect = map.getBoundingClientRect();
    if (!item || pointer.x < rect.left || pointer.x > rect.right || pointer.y < rect.top || pointer.y > rect.bottom) {
      snapHit = null;
    } else {
      const q = coord({ clientX: pointer.x, clientY: pointer.y });
      const source = {
        category: item.id,
        geometry: item.geometry,
        level: defaultLevel(item.id),
        style: project.defaults?.[item.id]?.style || {},
        pickerPreview: true,
      };
      snapHit =
        $('snap').checked && !modifierDown(settings(project).drawSnapModifier)
          ? snap(q, source)
          : null;
      if (snapHit && !snapHit.kind) snapHit = null;
    }
    render();
  },
});
setupShell(runCommand, commandEnabled, () => settings(project).shortcuts, {
  mobile, objectMeasurementLabel,
});
advanced = installAdvanced({
  saveFile,
  refreshInspector: panels,
  getProject: () => project,
  getFeature: featureById,
  getSelected: () => selected,
  getNodeSelection: () => ({ featureId: nodeOwner, ids: [...nodeSet] }),
  setNodeSelection: (featureId, ids) => {
    const feature = featureById(featureId);
    if (!feature || !ids?.length) return markNodes(null, []);
    markNodes(feature, ids.filter((id) => allNodes(feature).includes(id)));
  },
  getRevision: () => contentRevision,
  getHistory: () => ({ past: history, future, current: sessionHistoryEnabled ? mobileHistoryCurrent : historyState() }),
  lastUndoState: () => history.at(-1),
  compactHistory: (replacements) => {
    for (const [data, ref] of replacements)
      if (typeof data === 'string') retainHistory(ref, data);
    // stepHistory can be awaiting a disk state while this reply arrives.
    // Preserve stack identity so its eventual pop removes the live entry.
    for(let i=0;i<history.length;i++)history[i]=replacements.get(history[i])||history[i];
    for(let i=0;i<future.length;i++)future[i]=replacements.get(future[i])||future[i];
    const data = snapshot();
    const ref = replacements.get(data);
    if (ref?.__ofmp_history) persistedSnapshot = { data, ref };
  },
  setHistory: (past, next) => {
    history = past;
    future = next;
    localHistory = null;
    prepareNextHistoryRead();
    render();
  },
  historyAssets: () => historyCodec.unsent(),
  acknowledgeAssets: (ids) => historyCodec.acknowledge(ids),
  importAssets: (assets) => historyCodec.import(assets),
  restoreHistoryData: (data) => historyCodec.restore(data),
  edit,
  command: runCommand,
  notify,
  select: (ids) => {
    selected = ids;
    markNodes(null, []);
  },
  selectRelations: (ids) => selectRelationIds(ids),
  mountRailwaySmoothing: (dialog, enabled) => railwayUI.mountSmooth(dialog, enabled),
  applyRailwaySmoothing: (simplify) => railwayUI.apply(simplify),
  preferencesChanged: () => { snapshotCache = null; dirty = true; },
  preview: (value) => {
    geometryPreview = value;
    render();
  },
  jumpHistory: historyJump,
  focus: focusObjects,
  focusIssue: (ids, point, issue) => {
    const fallback = ids.flatMap(id => featureById(id)?.nodes || []).map(id => project.nodes[id])
      .find(q => q && Number.isFinite(q.x) && Number.isFinite(q.y));
    issueFocus = point || fallback ? { point: point || fallback, severity: issue.severity,
      project, revision: contentRevision } : null;
    focusObjects(ids, point || fallback);
  },
  clearIssueFocus: () => { issueFocus = null; render(); },
  restoreSnapshot: (data, label) => {
    const restored = validateProject(stripLegacySnapshotTags(JSON.parse(data)));
    if (restored.id !== project.id) throw Error('快照属于其他项目');
    edit(() => {
      project = restored;
      selected = [];
      setTool('select');
    }, label);
    if(isPlanet(project))render();else fit();
  },
});
advanced.hydrate();
window.desktop?.onPrepareClose?.(async () => {
  const [, checkpoint] = await Promise.allSettled([advanced.flush(), Promise.resolve().then(() => planetUI?.checkpointEditSession())]);
  if (checkpoint.status === 'rejected') notify('保存编辑失败：' + checkpoint.reason.message);
  window.desktop.readyToClose(checkpoint.status === 'fulfilled');
});
const search = document.createElement('input');
search.id = 'layerSearch';
search.placeholder = '搜索图层';
if (mobile) {
  search.type = 'search';
  search.autocomplete = 'off';
  search.enterKeyHint = 'search';
  search.onkeydown = (event) => {
    if (event.key === 'Enter') { event.preventDefault(); search.blur(); }
  };
}
search.setAttribute('aria-label', '搜索图层');
document.querySelector('.layer-actions').after(search);
layerFilterBar = document.createElement('div');
layerFilterBar.id = 'layerFilter';
layerFilterBar.className = 'layer-filter';
layerFilterBar.setAttribute('role', 'toolbar');
layerFilterBar.setAttribute('aria-label', '图层筛选');
search.after(layerFilterBar);
layerFilterBar.onclick = (event) => {
  if (event.target.closest('[data-layer-clear]')) {
    layerDomainFilter.clear();
    layerGroupFilter = ALL_LAYER_GROUP;
    panels();
    return;
  }
  const button = event.target.closest('[data-layer-domain]');
  if (!button) return;
  const domain = button.dataset.layerDomain;
  const current = effectiveLayerDomains();
  if (!current) layerDomainFilter = new Set([domain]);
  else if (current.has(domain)) {
    current.delete(domain);
    layerDomainFilter = current;
  } else {
    current.add(domain);
    layerDomainFilter = current;
  }
  panels();
};
if (mobile) {
  const columns = document.createElement('div');
  columns.className = 'android-layer-columns';
  const categories = document.createElement('nav');
  categories.className = 'android-layer-categories';
  categories.setAttribute('aria-label', '图层类别');
  layerFilterBar.after(columns);
  columns.append(categories, $('layerList'));
} else {
  const browser = document.createElement('div');
  browser.className = 'layer-browser';
  layerTabsBar = document.createElement('nav');
  layerTabsBar.id = 'layerTabs';
  layerTabsBar.className = 'layer-tabs';
  layerTabsBar.setAttribute('aria-label', '图层类别');
  layerTabsBar.onclick = (event) => {
    const button = event.target.closest('[data-layer-tab]');
    if (!button) return;
    layerGroupFilter = button.dataset.layerTab;
    panels();
    $('layerList').scrollTop = 0;
    document.getElementById('layerSearch')?.blur();
  };
  layerFilterBar.after(browser);
  browser.append(layerTabsBar, $('layerList'));
}
search.oninput = () => {
  layerQuery = search.value;
  if (mobile && isPlanet(project) && !planetUI?.isEditing?.()) {
    planetUI.refresh();
    return;
  }
  panels();
};
layerSearchOverlay = installLayerSearchOverlay({
  getProject: () => project,
  picker: layerPicker,
  onQuery: (value) => {
    layerQuery = value;
    search.value = value;
    panels();
  },
});
installObjectSearch({getProject:()=>project,onPreview:items=>{objectSearchPreview=items;render();},onSelect:f=>{selected=[f.id];active=f.category;setTool('select',true,{preserveSelection:true});const coords=f.nodes.map(id=>project.nodes[id]).filter(Boolean);if(coords.length){const xs=coords.map(q=>q.x),ys=coords.map(q=>q.y),x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2;view.x=x-view.w/2;view.y=y-view.h/2;}panels();render();}});
window.desktop?.onShortcutSpace?.(events => {
  const target = document.activeElement || document.body;
  for (const { type, ...keys } of events) target.dispatchEvent(new KeyboardEvent(type, keys));
});
if (window.desktop?.setShortcutSpaceScope) {
  document.addEventListener('focusin', syncShortcutSpaceScope);
  document.addEventListener('focusout', () => queueMicrotask(syncShortcutSpaceScope));
  syncShortcutSpaceScope();
}
const boxTool = document.createElement('button');
boxTool.id = 'boxToolbar';
boxTool.title = '设置框选的形状和选择范围';
const toolActions = document.querySelector('.canvas-bar > div:last-child');
const makeToolConfig = (button, label, items) => {
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-label', label);
  button.onclick = (event) => {
    event.stopPropagation();
    const r = button.getBoundingClientRect();
    showMenu(items(), r.left, r.bottom + 2);
  };
  return button;
};
const snapItems = () => [
  ...[
    ['smartSnap', 'snapSmart', '智能吸附'], ['snapSameLayer', 'snapSameLayer', '仅同一图层'],
    ['snapNodesOnly', 'snapNodesOnly', '仅吸附节点'], ['snapSameLevel', 'snapSameLevel', '仅同一高度层级'],
  ].map(([key, id, label]) => ({
    label: `${$(id).checked ? '✓' : '　'} ${label}`,
    action: () => updateSnapPreference(key, !$(id).checked),
  })),
  { separator: true },
  { label: '吸附距离', children: [6, 12, 20, 30].map((value) => ({ label: value + ' 像素', action: () => updateSnapPreference('snapRadius', value) })) },
  { label: '道路边缘吸附', children: [['off', '停用'], ['center', '中心线吸附道路边缘'], ['edge', '内侧边缘贴合道路外侧']]
    .map(([value, label]) => ({ label, action: () => updateSnapPreference('snapEdge', value) })) },
];
function syncSnapSettings() {
  const s = settings(project);
  $('snapSmart').checked = s.smartSnap;
  for (const id of ['snapSameLayer', 'snapNodesOnly', 'snapSameLevel']) $(id).checked = s[id];
  $('snapRadius').value = s.snapRadius;
  $('snapRoadEdge').value = s.snapEdge;
}
function updateSnapPreference(key, value) {
  Object.assign(project.extensions.display, { [key]: value },
    key === 'snapEdge' && value !== 'off' ? { snapNodesOnly: false } : {});
  snapshotCache = null;
  contentRevision++;
  dirty = true;
  syncSnapSettings();
  render();
}
const magnet = $('snapToolbar');
if (magnet) {
  magnet.onclick = () => {
    $('snap').checked = !$('snap').checked;
    render();
  };

}
const boxItems = () => {
  const config = settings(project);
  return [
    ...(mobile ? [{ label: '框选区域', action: () => runCommand('boxTool') }, { separator: true }] : []),
    {
      label: `${config.boxFreeform ? '✓' : '　'} 自由选择`,
      action: () => edit(() => {
        project.extensions.display = { ...project.extensions.display, boxFreeform: !config.boxFreeform };
      }, '设置框选方式'),
    },
    {
      label: `${config.boxSameLayer ? '✓' : '　'} 仅同一类别`,
      action: () => edit(() => {
        const checked = !config.boxSameLayer;
        project.extensions.display = {
          ...project.extensions.display,
          boxSameLayer: checked,
          ...(checked ? {} : { boxSameSublayer: false }),
        };
      }, '设置框选范围'),
    },
    {
      label: `${config.boxSameSublayer ? '✓' : '　'} 仅同一图层`,
      action: () => edit(() => {
        const checked = !config.boxSameSublayer;
        project.extensions.display = {
          ...project.extensions.display,
          boxSameSublayer: checked,
          ...(checked ? { boxSameLayer: true } : {}),
        };
      }, '设置框选范围'),
    },
    {
      label: `${config.boxFullyInside ? '✓' : '　'} 仅完全位于框内`,
      action: () => edit(() => {
        project.extensions.display = {
          ...project.extensions.display,
          boxFullyInside: !config.boxFullyInside,
        };
      }, '设置框选范围'),
    },
  ];
};
makeToolConfig(boxTool, '框选', boxItems);
const snapMenuArrow = makeToolConfig(document.createElement('button'), '吸附设置', snapItems);
snapMenuArrow.className = 'tool-menu-arrow';
if (mobile) snapMenuArrow.id = 'toolSnapOptions';
const toolButton = (id, description, action) => {
  const button = document.createElement('button');
  button.id = id;
  button.type = 'button';
  button.title = description;
  button.onclick = () => runCommand(action);
  return button;
};
const freeTransformButton = toolButton('freeTransformTool', '打开变换选项卡，拖动控制框自由变换所选对象', 'freeTransform');
const geometryTools = [
  toolButton('simplifyTool', '简化所选线或面的节点', 'simplify'),
  toolButton('smoothTool', '平滑所选线或面的轮廓', 'smooth'),
  toolButton('booleanTool', '对所选面进行合并、相交或相减', 'boolean'),
  toolButton('holeTool', '在选中的面内绘制孔洞或不相连区', 'hole'),
  toolButton('reverseTool', '反转所选线路的节点方向', 'reverse'),
];
const separator = () => document.createElement('i');
const orthogonalButton = $('orthogonalTool'), measureButton = $('measureTool');
const deleteNodeButton = toolButton('deleteNodeTool','删除选中节点，或点击地图上的节点删除','deleteNodeTool');
const continueButton = toolButton('continueDrawingTool','选择对象后，点击起点或终点继续绘制','continue');
const panButton = toolButton('panTool','切换平移，拖动地图移动画面','touchPan');
const moreButton = toolButton('editActionsTool','选择和编辑操作','');
const touchToolbar = installTouchToolbar({button:moreButton,run:runCommand,
  enabled:action => {
    if (action === 'lockDirection') return ['line','polygon'].includes(tool) && !orthogonalDrawing;
    if (['removeDraftPoint','pickDirection'].includes(action)) return ['line','polygon'].includes(tool) && (action !== 'removeDraftPoint' || draft.length > 0) || action === 'removeDraftPoint' && tool === 'measure' && measurement?.points.length > 0;
    if (action === 'cancel') return tool !== 'select' || draft.length > 0 || touchTools.pan || touchTools.move;
    if (action === 'clearSelection') return selected.length > 0 || !!referenceSelection;
    if (action === 'touchMoveObjects') return selectedFeatures().some(editable);
    if (action === 'touchAddSelection') return ['select','box'].includes(tool);
    if (['raiseLevel','lowerLevel'].includes(action)) return selectedFeatures().some(ownsPathHeight);
    if (action === 'deleteFeature') return selected.length > 0 || !!referenceSelection;
    if (action === 'changeLayer') return !drag && !draft.length;
    return commandEnabled(action);
  },state:()=>({touchAddSelection:touchTools.add,touchMoveObjects:touchTools.move,lockDirection:touchTools.direction,pickDirection:orthogonalDirectionPicking})});
updateTouchToolbar = () => {
  const multiContext = !mobile ? '' : engineeringUI?.isActive() ? 'engineering' :
    railwayUI?.isActive() && railwayUI.mode() === 'turnout' ? 'turnout' : '';
  const multiValue = multiContext === 'engineering' ? !!settings(project).autoMultiSelectEngineering :
    multiContext === 'turnout' ? !!settings(project).autoMultiSelectTurnout : false;
  if (mobile && (multiContext !== autoMultiSelectContext || multiValue !== autoMultiSelectValue)) {
    autoMultiSelectContext = multiContext;
    autoMultiSelectValue = multiValue;
    touchTools.add = multiValue;
  }
  touchToolbar.update();
  deleteNodeButton.classList.toggle('active',tool === 'delete-node'); deleteNodeButton.setAttribute('aria-pressed',String(tool === 'delete-node'));
  continueButton.disabled = !continuing && !commandEnabled('continue');
  continueButton.classList.toggle('active',!!continuing || tool === 'continue-pick');
  continueButton.setAttribute('aria-pressed',String(!!continuing || tool === 'continue-pick'));
  const selectButton = document.querySelector('[data-tool="select"]'), drawButton = document.querySelector('[data-tool="draw"]');
  const selectActive = tool === 'select' && !touchTools.pan && !transformOpen && !sketchUI?.active();
  selectButton.classList.toggle('active', selectActive);
  selectButton.setAttribute('aria-pressed', String(selectActive));
  freeTransformButton.classList.toggle('active', transformOpen);
  freeTransformButton.disabled = !commandEnabled('freeTransform');
  freeTransformButton.setAttribute('aria-pressed', String(transformOpen));
  measureButton.classList.toggle('active', tool === 'measure');
  drawButton.classList.toggle('active',['line','polygon','point'].includes(tool) && !continuing);
  drawButton.setAttribute('aria-pressed',String(['line','polygon','point'].includes(tool) && !continuing));
  panButton.classList.toggle('active',touchTools.pan); panButton.setAttribute('aria-pressed',String(touchTools.pan));
};
$('tools').replaceChildren(
  document.querySelector('[data-tool="select"]'), panButton, document.querySelector('[data-tool="draw"]'), continueButton, freeTransformButton, measureButton,
  separator(), document.querySelector('[data-tool="insert"]'), deleteNodeButton, $('joinPaths'), $('breakPaths'),
  separator(), ...geometryTools, moreButton,
  separator(), document.querySelector('[data-road-tool="road-join"]'), document.querySelector('[data-road-tool="road-connector"]'),
  document.querySelector('[data-road-tool="road-roundabout"]'), $('parallelRailwayTool'), $('turnoutRailwayTool'), $('platformRailwayTool'),
  separator(), $('engineeringTool'), $('sketchTool'), $('fillTool'),
);
toolActions.prepend(orthogonalButton, boxTool, magnet, snapMenuArrow);
const canvasBar = document.querySelector('.canvas-bar');
installToolToolbar(canvasBar, { tooltips: !mobile });
if (mobile) {
  androidToolbar = installAndroidToolbar(canvasBar, {
    run: runCommand, closeDrawers: sidebars.closeMobile,
    closeActiveTool: () => {
      if (sketchUI?.active()) sketchUI.close();
      else if (railwayUI?.isActive()) railwayUI.close();
      else if (engineeringUI?.isActive()) engineeringUI.close();
      else if (fillUI?.isOpen()) { fillUI.close(); setTool('select'); }
      else if (roadJunctionUI?.isActive()) roadJunctionUI.close();
      panels(); render();
    },
    draw: () => {
      if (engineeringUI?.ownsQuickDraw()) return engineeringUI.cancelQuickDrawing();
      if (mobileDrawing() || ['point', 'continue-pick'].includes(tool)) return setTool('select');
      sidebars.closeMobile();
      if (mobileContinuationEndpoints().length) return setTool('continue-pick', true, { preserveSelection: true });
      return runCommand('draw');
    },
    add: () => {
      if (!engineeringUI?.isActive() && tool !== 'select') setTool('select', false, { preserveSelection: true });
      touchTools.add = !touchTools.add;
      if (touchTools.add) sidebars.closeMobile();
      updateOperationHint();
    },
    back: () => openAndroidExit(),
  });
  androidSelectionBar = installAndroidSelectionBar();
  const bar = document.createElement('div');
  bar.className = 'android-drawing-bar android-floating-tools';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '路径绘制');
  const modes = document.createElement('div'), actions = document.createElement('div');
  modes.className = 'android-drawing-modes';
  actions.className = 'android-drawing-actions';
  const button = (parent, id, title, icon, activate) => {
    const control = document.createElement('button');
    control.type = 'button';
    control.id = id;
    control.setAttribute('aria-label', title);
    control.innerHTML = androidIcon(icon);
    control.onclick = activate;
    parent.append(control);
    return control;
  };
  const preview = button(modes, 'androidPreview', '滑动以预览', 'preview', () => { mobileDrawMode = 'preview'; mobileDrawingBar.update(); });
  const ink = button(modes, 'androidInk', '滑动以手绘', 'ink', () => { mobileDrawMode = 'ink'; mobileDrawingBar.update(); });
  const undoNode = button(actions, 'androidUndoNode', '撤回节点', 'undo', async () => {
    if (tool === 'measure') return runCommand('removeDraftPoint');
    if (mobileDrawing() === 'quick') { await engineeringUI.undoQuickPoint(); mobileDrawingBar.update(); return; }
    const start = draftSteps.pop();
    if (start === undefined) return;
    mobileDraftRedo.push(draft.splice(start));
    hover = snapHit = null;
    render();
  });
  const redoNode = button(actions, 'androidRedoNode', '重做节点', 'redo', async () => {
    if (mobileDrawing() === 'quick') { await engineeringUI.redoQuickPoint(); mobileDrawingBar.update(); return; }
    const points = mobileDraftRedo.pop();
    if (!points) return;
    draftSteps.push(draft.length);
    draft.push(...points);
    render();
  });
  const complete = button(actions, 'androidFinish', '完成绘制', 'finish', () =>
    mobileDrawing() === 'quick' ? engineeringUI.finishQuickDrawing() :
      tool === 'point' && draft.length ? commitPointDrawing(draft.pop()) : runCommand('finish'));
  const cancel = button(actions, 'androidCancel', '取消绘制', 'close', () => {
    if (mobileDrawing() === 'quick') engineeringUI.cancelQuickDrawing();
    else setTool('select');
  });
  const direction = button(modes, 'androidDirection', '定向', 'lockDirection', () => {
    if (orthogonalDrawing) return runCommand('pickDirection');
    touchTools.direction = !touchTools.direction;
    render();
  });
  let wasMeasuring = false;
  bar.append(modes, actions);
  $('viewport').append(bar);
  mobileDrawingBar = {
    update() {
      const drawing = mobileDrawing();
      const measuring = tool === 'measure' && !!measurement;
      bar.hidden = !['path','quick','continue-pick','point'].includes(drawing) && !measuring;
      $('viewport').classList.toggle('android-drawing-active', !bar.hidden);
      bar.classList.toggle('android-quick-actions', drawing === 'quick');
      modes.hidden = measuring || drawing === 'quick' || drawing === 'point';
      undoNode.hidden = drawing === 'point';
      redoNode.hidden = measuring || drawing === 'point';
      const directionIcon = orthogonalDrawing ? 'pickDirection' : 'lockDirection';
      if (direction.dataset.icon !== directionIcon) {
        direction.dataset.icon = directionIcon;
        direction.innerHTML = editorToolIcon(directionIcon);
        direction.setAttribute('aria-label', t(orthogonalDrawing ? '选取正交方向' : '定向'));
      }
      if (wasMeasuring !== measuring) {
        wasMeasuring = measuring;
        complete.setAttribute('aria-label', t(measuring ? '完成测量' : '完成绘制'));
        cancel.setAttribute('aria-label', t(measuring ? '退出测量' : '取消绘制'));
      }
      if (measuring) {
        undoNode.disabled = !measurement.points.length;
        complete.disabled = measurement.points.length < 2 || measurement.finished;
        return;
      }
      preview.setAttribute('aria-pressed', String(mobileDrawMode === 'preview'));
      ink.setAttribute('aria-pressed', String(mobileDrawMode === 'ink'));
      direction.setAttribute('aria-pressed', String(orthogonalDrawing ? orthogonalDirectionPicking : touchTools.direction));
      const host = drawing === 'quick' ? $('androidEngineeringExtra') : $('viewport');
      if (host && bar.parentElement !== host) host.prepend(bar);
      const quick = drawing === 'quick' ? engineeringUI.quickDrawingState() : null;
      undoNode.disabled = quick ? !quick.undo : !draftSteps.length;
      redoNode.disabled = quick ? !quick.redo : !mobileDraftRedo.length;
      complete.disabled = drawing === 'point' ? !draft.length : quick ? !quick.finish : draft.length < (tool === 'polygon' && !continuing ? 3 : 2);
    },
  };
  installAndroidChrome();
  installAndroidSelectPicker();
  window.ofmpAndroidCheckpoint = () => { if (dirty) void autosave.tick(); return true; };
  window.ofmpAndroidBack = () => {
    if (sketchUI?.closeBrushSize()) return true;
    if (document.activeElement?.matches('input:not([type="hidden"]), textarea, select')) {
      document.activeElement.blur();
      return true;
    }
    const popup = document.querySelector('.popup-menu');
    if (popup) { closeMenu(); return true; }
    if (planetUI?.isPlacing()) { planetUI.cancelOperation(); return true; }
    if (androidToolbar.close()) return true;
    const oldActions = $('toolbarEditActions');
    if (oldActions && !oldActions.hidden) {
      touchToolbar.close(); return true;
    }
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (dialog) {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      return true;
    }
    if (sketchUI?.cancelAreaPreview()) return true;
    const advancedPanel = $('advancedPanel');
    if (advancedPanel && !advancedPanel.hidden) { $('closeAdvanced').click(); return true; }
    if (administrativeUI?.isSetting()) { setTool('select'); return true; }
    if (railwayUI?.cancelDraft()) return true;
    if (mobileTransform) { mobileTransform = null; panels(); return true; }
    if (selectionTools?.isActive()) { selectionTools.cancel(); return true; }
    if (mobileNodeInsert) { stopMobileInsertion(); androidSelectionBar.update(); return true; }
    if (mobileDrawing() === 'guide') { engineeringUI.selectReferences(); return true; }
    if (mobileDrawing()) { $('androidCancel').click(); return true; }
    for (const button of ['androidLayers']) {
      const control = $(button);
      if (control.getAttribute('aria-expanded') === 'true') { control.click(); return true; }
    }
    if (tool !== 'select') { setTool('select'); return true; }
    if (!startScreen?.active()) { openAndroidExit(); return true; }
    return false;
  };
}

function stopMobileInsertion() {
  mobileNodeInsert = false;
  mobileInsertionMarker?.setAttribute('visibility', 'hidden');
}

function previewMobileInsertion(at) {
  const hit = at && nearestSelectedInsertion(coord({ clientX: at.x, clientY: at.y }));
  if (!hit) return mobileInsertionMarker?.setAttribute('visibility', 'hidden');
  mobileInsertionMarker ||= document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  if (!mobileInsertionMarker.isConnected) $('mapCamera').append(mobileInsertionMarker);
  for (const [key, value] of Object.entries({
    cx: hit.x, cy: hit.y, r: 7 / scale(), fill: '#91dfbb', stroke: '#24493d',
    'stroke-width': 2 / scale(), 'pointer-events': 'none', visibility: 'visible',
  })) mobileInsertionMarker.setAttribute(key, value);
}

function finishMobileInsertion(at) {
  const hit = nearestSelectedInsertion(coord({ clientX: at.x, clientY: at.y }));
  if (!hit) return;
  stopMobileInsertion();
  insertResolvedNode(hit);
}

function installAndroidSelectionBar() {
  const bar = document.createElement('div');
  bar.className = 'android-selection-bar android-floating-tools';
  bar.setAttribute('role', 'toolbar');
  $('viewport').append(bar);
  const objects = document.createElement('div'), nodes = document.createElement('div');
  const images = document.createElement('div');
  const sketch = document.createElement('div');
  const viewport = $('viewport');
  const imageMore = androidButton('androidImageMore', '更多', 'more', () => openMore(imageMore, false));
  const add = (parent, id, label, icon, action) => {
    const button = androidButton(id, label, icon, typeof action === 'string' ? () => runCommand(action) : action);
    parent.append(button);
    return button;
  };
  add(images, 'androidImageCopy', '复制', 'copy', () => transferMobileImage('copy'));
  const imageCut = add(images, 'androidImageCut', '剪切', 'cut', () => transferMobileImage('cut'));
  const imageDelete = add(images, 'androidImageDelete', '删除图片', 'trash', () => {
    if (isPlanet(project) && !planetUI?.isEditing()) planetUI.removeReference(referenceSelection);
    else chooseLayer(referenceLayerKey(referenceSelection), 'remove');
  });
  const imageCrop = add(images, 'androidImageCrop', '裁剪图片…', 'crop', 'cropImage');
  const imageLock = add(images, 'androidImageLock', '锁定或解锁', 'lock', () => {
    const ref = mobileImageReference();
    if (!ref) return;
    const geographic = isPlanet(project) && !planetUI?.isEditing();
    const ownId = referenceLayerKey(ref.id);
    const sourceId = referenceLayerKey(ref.sourceReferenceId || ref.id);
    if (ref.locked || locked.has(ownId) || locked.has(sourceId)) {
      edit(() => {
        delete ref.locked;
        locked.delete(ownId);
        locked.delete(sourceId);
        project.extensions.layers = { ...project.extensions.layers, locked: [...locked] };
      }, '取消锁定');
      if (geographic) planetUI.invalidateLayers();
    } else if (geographic) choosePlanetLayer(ownId, 'lock');
    else chooseLayer(ownId, 'lock');
  });
  const imageRename = add(images, 'androidImageRename', '设置名称', 'rename', () => {
    const reference = mobileImageReference();
    if (!reference) return;
    const owner = project;
    const { dialog, content, open } = mobileSheet('androidRename', '设置名称');
    const field = document.createElement('input');
    field.id = 'androidRenameValue';
    field.setAttribute('aria-label', '名称');
    field.value = reference.name || reference.fileName || '';
    content.append(field);
    field.addEventListener('keydown', event => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      if (project === owner) planetUI.renameReference(reference.id, field.value);
      dialog.remove();
    }, { once: true });
    open();
    field.focus({ preventScroll: true });
  });
  images.append(imageMore);
  const moreItems = [
    ['freeTransform', '自由变换', 'transform'], ['simplify', '简化节点', 'simplify'], ['smooth', '平滑线形', 'smooth'],
    ['boolean', '面布尔运算', 'boolean'], ['hole', '绘制孔洞/不相连区', 'hole'], ['reverse', '反转线方向', 'reverse'],
  ];
  add(objects, 'androidCopy', '复制', 'copy', 'copy');
  const cut = add(objects, 'androidCut', '剪切', 'cut', 'cut');
  const remove = add(objects, 'androidDelete', '删除对象', 'trash', 'deleteFeature');
  const insert = add(objects, 'androidInsert', '插入节点', 'insert', () => {
    if (mobileNodeInsert) stopMobileInsertion();
    else {
      sidebars.closeMobile();
      mobileNodeInsert = true;
    }
    insert.setAttribute('aria-pressed', String(mobileNodeInsert));
  });
  const join = add(objects, 'androidJoin', '连接路径', 'connect', mergeSelected);
  add(objects, 'androidChangeLayer', '更改图层', 'layers', 'changeLayer');
  const settingsButton = add(objects, 'androidObjectSettings', '设置', 'properties', openMobileProperties);
  const nameButton = add(objects, 'androidObjectRename', '设置名称', 'rename', openRename);
  function openRename() {
    const input = $('featureName');
    if (!input) return;
    const { dialog, content, open } = mobileSheet('androidRename', '设置名称');
    const field = document.createElement('input');
    field.id = 'androidRenameValue';
    field.setAttribute('aria-label', '名称');
    field.value = input.value;
    content.before(field);
    content.append(document.createElement('hr'));
    nameGeneratorUI.embed(field.id, content);
    dialog.addEventListener('close', () => {
      nameGeneratorUI.closeTarget(field.id);
      if (field.value !== input.value) {
        input.value = field.value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      dialog.remove();
    }, { once: true });
    open();
  }
  const openMore = (button, nodeMode) => {
    const bounds = button.getBoundingClientRect(), features = selectedFeatures();
    const geographic = isPlanet(project) || !!localPlanetCoordinates(project);
    const transform = {
      label: '变换', icon: editorToolIcon('transform'),
      children: [['move', '移动'], ['move', '移动到', 'destination'],
        ...(geographic ? [['move', '按米移动', 'meters']] : []),
        ['scale', '缩放'], ...(referenceSelection ? [['scale', '按尺寸缩放', 'size']] : []),
        ['rotate', '旋转'], ...(geographic || referenceSelection ? [['shear', '错切']] : []),
        ['flip', '翻转']]
        .map(([mode, label, basis]) => ({ label, icon: editorToolIcon('transform'), action: () => {
          sidebars.closeMobile();
          transformOpen = false;
          selectionTools.syncInspector(null);
          if (referenceSelection) selected = [];
          mobileTransform = { mode, basis, key: mobileSelectionKey() };
          panels();
          render();
        } })),
    };
    const measureItem = { ...objectMeasurementMenuItem(), icon: editorToolIcon('measure') };
    if (referenceSelection) {
      const ref = mobileImageReference();
      if (ref && !mobileImageLocked(ref)) {
        const available = [...transform.children, measureItem];
        showMenu(available, bounds.right - 196, bounds.top - available.length * 44 - 12);
      }
      return;
    }
    const areas = features.filter(f => f.geometry === 'polygon' && editable(f));
    const paths = features.filter(f => f.geometry === 'line' && editable(f));
    const commands = (nodeMode ? moreItems.slice(1, 3) : moreItems).map(([command, label, icon]) => ({
      label, icon: editorToolIcon(icon),
      disabled: command === 'boolean' ? areas.length < 2 :
        command === 'hole'
          ? !(features.length === 1 && areas.length === 1) && !selectedMultipolygonRelation()
          : !commandEnabled(command),
      action: () => { sidebars.closeMobile(); runCommand(command);  },
    }));
    commands.push(measureItem);
    if (!nodeMode) {
      commands.splice(1, 0, transform);
      const custom = features.length === 1 && isCustomObjectCategory(features[0].category);
      if (custom) {
        if ($('resetStyle')) commands.unshift({ label: '对象样式…', icon: androidIcon('settings'), action: () => $('resetStyle')?.click() });
        if ($('saveObjectLayer')) commands.unshift({ label: '保存为图层…', icon: androidIcon('layers'), action: () => $('saveObjectLayer')?.click() });
      }
      if (features.some(f => editable(f) && ownsPathHeight(f)))
        commands.push({ label: '升高层级', icon: androidIcon('up'), action: () => runCommand('raiseLevel') },
          { label: '降低层级', icon: androidIcon('down'), action: () => runCommand('lowerLevel') });
      const place = features.length === 1 && features[0];
      if (isAdministrativePlace(place, project) && editable(place)) {
        commands.splice(3, 0,
          { label: '设置行政关系', icon: androidIcon('adminRelations'), action: () => {
            finishLabelEditor(); administrativeUI.begin(place); panels();
          } },
          { label: '绘制行政区划', icon: androidIcon('adminDraw'), action: () => beginAdministrativeDrawing(place) },
        );
      }
      for (const [kind, label] of [['bridge','设置桥梁段'], ['tunnel','设置隧道段'], ['ground','设置地面段']])
        commands.push({ label, icon: editorToolIcon(kind), disabled: !paths.length,
          action: () => { sidebars.closeMobile(); startBridge(kind); } });
      const smart = paths.find(feature => feature.extensions?.smartRoad?.enabled);
      for (const enabled of [true, false]) commands.push({
        label: enabled ? '设置辅路区段' : '清除辅路区段', icon: androidIcon(enabled ? 'sideRangeAdd' : 'sideRangeClear'), disabled: !smart,
        children: [['left','左侧'], ['right','右侧'], ['both','两侧']].map(([side,label]) => ({
          label, icon: editorToolIcon('guideLine'),
          action: () => { sidebars.closeMobile(); smartRoadUI.beginSideRange(smart, enabled, side); },
        })),
      });
    }
    const available = commands.filter(item => !item.disabled);
    showMenu(available, bounds.right - 196, bounds.top - available.length * 44 - 12);
  };
  const more = add(objects, 'androidSelectionMore', '更多', 'more', () => openMore(more, false));
  const nodeCopy = add(nodes, 'androidNodeCopy', '复制', 'copy', 'copy');
  const nodeCut = add(nodes, 'androidNodeCut', '剪切', 'cut', 'cut');
  const removeNodes = add(nodes, 'androidNodeDelete', '删除节点', 'trash', deleteNode);
  const joinNodes = add(nodes, 'androidNodeJoin', '连接路径', 'connect', mergeSelected);
  const split = add(nodes, 'androidNodeBreak', '断开路径', 'disconnect', disconnectSelected);
  const nodeMore = add(nodes, 'androidNodeMore', '更多', 'more', () => openMore(nodeMore, true));
  const sketchCommands = [
    ['androidSketchCopy', '复制', 'copy', 'copy'],
    ['androidSketchCut', '剪切', 'cut', 'cut'],
    ['androidSketchDelete', '擦除选区内草图', 'trash', 'deleteFeature'],
    ['androidSketchPaste', '粘贴', 'paste', 'paste'],
  ].map(([id, label, icon, action]) => [add(sketch, id, label, icon, action), action]);
  const openSketchMore = () => {
    const bounds = sketchMore.getBoundingClientRect();
    showMenu([
      ['粘贴到原位置', 'pasteInPlace', 'paste'], ['水平翻转', 'flipHorizontal', 'flipX'],
      ['垂直翻转', 'flipVertical', 'flipY'], ['填充选区', 'fillSelection', 'bucket'],
      ['全选', 'selectAll', 'box'], ['取消选区', 'clearSelection', 'cancel'],
    ].map(([label, command, icon]) => ({ label, icon: ['flipX', 'flipY'].includes(icon) ? androidIcon(icon) : editorToolIcon(icon),
      disabled: !commandEnabled(command), action: () => runCommand(command),
    })), bounds.right - 196, bounds.top - 6 * 44 - 12);
  };
  const sketchMore = add(sketch, 'androidSketchMore', '更多', 'more', openSketchMore);
  for (const button of [more, nodeMore, imageMore, sketchMore]) {
    installSlidePicker(button, {
      open: () => button === sketchMore ? openSketchMore() : openMore(button, button === nodeMore),
      pick: (x, y) => document.elementFromPoint(x, y)?.closest('.popup-menu [role=menuitem]:not(:disabled)'),
      done: target => target ? target.click() : closeMenu(),
    });
  }
  bar.append(objects, nodes, images, sketch);
  return { update() {
    const sketchSelecting = sketchUI?.selecting();
    const parent = sketchSelecting ? $('sketchOptions') : viewport;
    if (bar.parentElement !== parent) parent.append(bar);
    sketch.hidden = !sketchSelecting;
    if (sketchSelecting) {
      bar.hidden = false;
      objects.hidden = nodes.hidden = images.hidden = true;
      viewport.classList.remove('android-selection-active');
      bar.setAttribute('aria-label', t('选区操作'));
      for (const [button, action] of sketchCommands) button.disabled = !commandEnabled(action);
      return;
    }
    const ref = referenceSelection ? mobileImageReference() : null;
    bar.hidden = !['select', 'box'].includes(tool) || (!selected.length && !referenceSelection) ||
      !!(referenceSelection && !ref) ||
      !!(railwayUI?.isActive() || engineeringUI?.isActive() || roadJunctionUI?.isActive() || fillUI?.isOpen());
    viewport.classList.toggle('android-selection-active', !bar.hidden);
    if (bar.hidden) return;
    images.hidden = !referenceSelection;
    if (referenceSelection) {
      objects.hidden = nodes.hidden = true;
      const locked = mobileImageLocked(ref);
      imageCut.disabled = imageDelete.disabled = locked;
      imageCrop.disabled = locked || !commandEnabled('cropImage');
      imageRename.hidden = !isPlanet(project) || planetUI?.isEditing();
      imageMore.disabled = locked;
      imageLock.disabled = (project.extensions.layers?.locked || []).includes(REFERENCE_GROUP);
      imageLock.setAttribute('aria-label', locked ? '取消锁定' : '锁定');
      imageLock.setAttribute('aria-pressed', String(locked));
      imageLock.innerHTML = androidIcon(locked ? 'lock' : 'unlock');
      return;
    }
    const features = selectedFeatures(), paths = features.filter(f => ['line', 'polygon'].includes(f.geometry) && editable(f));
    const hasNodes = nodeSet.size > 0;
    bar.setAttribute('aria-label', hasNodes ? '节点操作' : '对象操作');
    objects.hidden = hasNodes;
    nodes.hidden = !hasNodes;
    if (hasNodes) {
      const owner = paths.find(f => f.id === nodeOwner), owned = owner && new Set(allNodes(owner));
      nodeCopy.disabled = nodeCut.disabled = !owned || ![...nodeSet].every(id => owned.has(id));
      removeNodes.disabled = !commandEnabled('deleteNode');
      const [a, b] = nodeSet;
      joinNodes.disabled = nodeSet.size === 2
        ? !paths.some(first => first.nodes.includes(a) && paths.some(second => second.nodes.includes(b) &&
          first.geometry === second.geometry && (first !== second || first.nodes[0] === a || first.nodes.at(-1) === a ||
            first.nodes[0] === b || first.nodes.at(-1) === b || first.geometry === 'polygon')))
        : !(nodeSet.size === 1 && paths.length === 2 && paths.every(f => f.nodes.includes(a)));
      split.disabled = !paths.some(f => f.nodes.some((id, i) => nodeSet.has(id) &&
        (f.geometry === 'polygon' || i > 0 && i < f.nodes.length - 1)));
      return;
    }
    cut.disabled = remove.disabled = !features.some(editable);
    insert.disabled = !paths.length;
    insert.setAttribute('aria-pressed', String(mobileNodeInsert));
    settingsButton.disabled = !mobilePropertyGroups($('properties')).some(group => group.length);
    nameButton.disabled = !$('featureName');
    let joinable = paths.length === 1 && paths[0].geometry === 'polygon' && paths[0].openPath;
    if (paths.length > 1 && paths.every(f => f.geometry === 'line')) {
      try { joinable = connectSelectedPaths(project, paths, undefined, { planOnly: true }); }
      catch {}
    }
    join.disabled = !joinable;
  } };
}

function installAndroidChrome() {
  const sketchBar = $('sketchOptions');
  sketchBar.classList.add('android-floating-tools', 'android-tool-options');
  $('viewport').append(sketchBar);
  const sketchPrimitives = document.createElement('div');
  sketchPrimitives.className = 'android-engineering-guides';
  sketchBar.prepend(sketchPrimitives);
  for (const [action, icon] of [['pencil', 'draw'], ['eraser', 'erase'], ['fill', 'bucket'],
    ['selection', 'box'], ['generate', 'sketchGenerateArea'], ['exit', 'chevron']]) {
    const control = sketchBar.querySelector(`[data-sketch="${action}"]`);
    control.setAttribute('aria-label', action === 'exit' ? '收起工具栏' : control.textContent);
    control.innerHTML = action === 'exit' ? androidIcon(icon) : editorToolIcon(icon);
    if (['pencil', 'eraser', 'fill', 'selection'].includes(action)) sketchPrimitives.append(control);
  }
  const sketchFields = document.createElement('div');
  sketchFields.id = 'androidSketchOptions';
  sketchBar.querySelector('.engineering-actions').before(sketchFields);
  const workspace = document.querySelector('.workspace');
  const viewport = $('viewport');
  $('exportDialog').querySelector('h2').textContent = '导出图片';
  $('exportDialog').querySelector('[data-close=exportDialog]').classList.add('dialog-close');
  mobileTransformBar = document.createElement('section');
  mobileTransformBar.className = 'android-transform-bar';
  mobileTransformBar.hidden = true;
  viewport.append(mobileTransformBar);
  const engineeringBar = $('engineeringOptions');
  engineeringBar.classList.add('android-floating-tools');
  engineeringBar.setAttribute('role', 'toolbar');
  engineeringBar.setAttribute('aria-label', '工程工具');
  viewport.append(engineeringBar);
  const primitives = document.createElement('div');
  primitives.className = 'android-engineering-guides';
  engineeringBar.prepend(primitives);
  for (const [key, icon] of [['line', 'guideLine'], ['circle', 'guideCircle'], ['arc', 'guideArc'], ['trim', 'cut'], ['box', 'box']]) {
    const control = engineeringBar.querySelector(`[data-engineering-guide="${key}"]`);
    control.setAttribute('aria-label', control.textContent);
    control.innerHTML = editorToolIcon(icon);
    primitives.append(control);
  }
  for (const [key, icon] of [['quick', 'draw'], ['spiral', 'guideTransition'], ['path', 'guidePath']]) {
    const control = engineeringBar.querySelector(`[data-engineering-guide="${key}"]`);
    control.setAttribute('aria-label', control.textContent);
    control.innerHTML = editorToolIcon(icon);
    if (key === 'path') control.querySelector('svg')?.insertAdjacentHTML('beforeend',
      '<path d="m15 17 3 3 5-5" fill="none" stroke="currentColor" stroke-width="2"/>');
  }
  const engineeringModes = document.createElement('div');
  engineeringModes.id = 'androidEngineeringExtra';
  engineeringModes.className = 'android-engineering-modes android-floating-tools';
  viewport.append(engineeringModes);
  for (const id of ['engineeringCircleMode', 'engineeringArcMode']) {
    const control = $(id);
    const label = document.createElement('label');
    label.append(control);
    engineeringModes.append(label);
  }
  const radius = $('engineeringRadiusPrompt');
  if (radius) engineeringModes.append(radius);
  const closeMobileTool = () => {
    if (railwayUI?.isActive()) railwayUI.close();
    else if (engineeringUI?.isActive()) engineeringUI.close();
    else if (fillUI?.isOpen()) {
      fillUI.close();
      setTool('select');
    }
    else if (roadJunctionUI?.isActive()) roadJunctionUI.close();
    else setTool('select');
    panels(); render();
  };
  androidToolOptions = installAndroidToolOptions(viewport, engineeringBar, closeMobileTool, action => {
    if (!engineeringUI?.isActive()) return;
    if (action === 'path') return engineeringUI.generateSelectedPath();
    if (action === 'transition') return engineeringUI.createSelectedTransition();
    if (engineeringUI.hasReferenceSelection()) {
      if (action === 'copy' && engineeringUI.copySelectedReferences()) mobileClipboardHasEngineeringGuides = true;
      if (action === 'cut' && engineeringUI.cutSelectedReferences()) mobileClipboardHasEngineeringGuides = true;
      if (action === 'deleteFeature') engineeringUI.deleteSelectedReferences();
    }
    const image = mobileImageReference();
    if (image) {
      if (action !== 'deleteFeature') return transferMobileImage(action);
      if (!mobileImageLocked(image)) return runCommand(action);
    } else if (selected.length) return runCommand(action);
  });
  const engineeringExit = document.getElementById('engineeringCancel');
  if (engineeringExit) {
    engineeringExit.innerHTML = androidIcon('chevron');
    engineeringExit.setAttribute('aria-label', '收起工具栏');
    engineeringExit.title = '收起工具栏';
  }
  const engineeringSpiral = engineeringBar.querySelector('[data-engineering-guide="spiral"]');
  const engineeringPath = engineeringBar.querySelector('[data-engineering-guide="path"]');
  if (mobile) {
    engineeringSpiral.hidden = true;
    engineeringPath.hidden = true;
  }
  let sidebarPress = null;
  viewport.addEventListener('pointerdown', event => {
    sidebarPress = event.button === 0 && event.target.closest('#map, [data-ofmp-globe-canvas]') &&
      workspace.matches('.android-left-open, .android-right-open')
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }, true);
  viewport.addEventListener('pointerup', event => {
    if (sidebarPress?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - sidebarPress.x, event.clientY - sidebarPress.y) <= 9) {
      sidebars.closeMobile();
      if (mobileLayerTarget) { mobileLayerTarget = false; panels(); }
    }
    sidebarPress = null;
  }, true);
  for (const [id, side, panel, label, toggle] of [
    ['androidLayers', 'left', '.layers', '地图内容栏', () => { mobileLayerTarget = false; sidebars.toggleLeft(); panels(); }],
  ]) {
    const control = document.createElement('button');
    control.id = id;
    control.type = 'button';
    control.className = 'android-edge-handle ' + side;
    control.setAttribute('aria-label', label);
    const sidebar = workspace.querySelector(panel);
    sidebar.id ||= id + 'Panel';
    control.setAttribute('aria-controls', sidebar.id);
    control.innerHTML = '<svg viewBox="0 0 13 22" fill="currentColor" aria-hidden="true"><circle cx="6.5" cy="5" r="1.35"/><circle cx="6.5" cy="11" r="1.35"/><circle cx="6.5" cy="17" r="1.35"/></svg>';
    control.onclick = toggle;
    workspace.append(control);
    const list = $('layerList');
    const categories = list.previousElementSibling;
    installSlidePicker(control, {
      hold: 240,
      scrollContainer: (x, y) => {
        const categoryBounds = categories.getBoundingClientRect();
        const layerBounds = list.getBoundingClientRect();
        if (x > layerBounds.right || y < layerBounds.top - 36 || y > layerBounds.bottom + 36) return null;
        return !categories.hidden && x < categoryBounds.right ? categories : x >= layerBounds.left ? list : null;
      },
      open: () => {
        if (!workspace.classList.contains('android-left-open')) toggle();
      },
      pick: (x, y) => {
        const categoryBounds = categories.getBoundingClientRect();
        if (!categories.hidden && x < categoryBounds.right) {
          const py = Math.min(categoryBounds.bottom - 1, Math.max(categoryBounds.top + 1, y));
          const entry = document.elementFromPoint(categoryBounds.left + categoryBounds.width / 2, py)
            ?.closest('[data-layer-column]');
          if (entry?.getAttribute('aria-pressed') === 'false') entry.click();
          return null;
        }
        const bounds = list.getBoundingClientRect();
        const py = Math.min(bounds.bottom - 1, Math.max(bounds.top + 1, y));
        const row = document.elementFromPoint(x, py)?.closest('.layer[data-category], .layer[data-reference-layer], [data-planet-reference]');
        return row && list.contains(row) ? row : null;
      },
      done: target => {
        if (target?.dataset.category) chooseLayer(target.dataset.category);
        else if (target?.dataset.planetReference) planetUI?.selectReference?.(target.dataset.planetReference);
        else if (target?.dataset.referenceLayer) chooseLayer(referenceLayerKey(target.dataset.referenceLayer));
        if (target) sidebars.closeMobile();
      },
    });
  }
  const positionPanels = () => workspace.style.setProperty('--android-canvas-top',
    `${viewport.getBoundingClientRect().top - workspace.getBoundingClientRect().top}px`);
  const observer = new ResizeObserver(positionPanels);
  observer.observe(viewport);
  positionPanels();
  sidebars.refreshMobile();
}
async function saveAndroidLibraryProject(copy = false) {
  const owner = project, savedRevision = contentRevision;
  const data = roadMetricsForSave(owner);
  const document = copy ? { ...data, id: crypto.randomUUID(), name: data.name + t(' 副本') } : data;
  await startScreen.save(document, serializeProject(document), androidThumbnail(data));
  if (copy) { notify('已创建副本'); return; }
  if (project !== owner || contentRevision !== savedRevision) return;
  dirty = false;
  await window.desktop?.clearRecovery?.();
}

function androidThumbnail(data) {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 120;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = canvasColor(data);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const atlas = data.extensions?.planetAtlas, features = atlas ? Object.values(atlas.features) : data.features;
  const nodes = atlas?.nodes || data.nodes;
  const point = id => {
    const p = nodes[id];
    if (!p) return null;
    if (!atlas) return p;
    const { longitude, latitude } = unpackAtlasCoordinate(p);
    return { x: longitude, y: -latitude };
  };
  const stride = Math.max(1, Math.ceil(features.length / 5000));
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < features.length; i += stride) {
    const feature = features[i];
    if (feature.category === 'sea') continue;
    const step = Math.max(1, Math.ceil(feature.nodes.length / 100));
    for (let j = 0; j < feature.nodes.length; j += step) {
      const p = point(feature.nodes[j]);
      if (!p) continue;
      x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x);
      y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y);
    }
  }
  if (!Number.isFinite(x1)) {
    [x1, y1, x2, y2] = atlas ? [-180, -90, 180, 90] : [0, 0, data.extent.width, data.extent.height];
  }
  const spanX = Math.max(x2 - x1, atlas ? 0.00001 : 1);
  const spanY = Math.max(y2 - y1, atlas ? 0.00001 : 1);
  const scale = Math.min((canvas.width - 14) / spanX, (canvas.height - 14) / spanY);
  const offsetX = canvas.width / 2 - (x1 + x2) / 2 * scale;
  const offsetY = canvas.height / 2 - (y1 + y2) / 2 * scale;
  const ring = (ids, geometry) => {
    let first = true;
    const step = Math.max(1, Math.ceil(ids.length / 128));
    for (let j = 0; j < ids.length;) {
      const p = point(ids[j]);
      if (p) {
        const x = offsetX + p.x * scale, y = offsetY + p.y * scale;
        if (geometry === 'point') ctx.rect(x - 1, y - 1, 2, 2);
        else ctx[first ? 'moveTo' : 'lineTo'](x, y);
        first = false;
      }
      if (j === ids.length - 1) break;
      j = Math.min(j + step, ids.length - 1);
    }
    if (!first && geometry === 'polygon') ctx.closePath();
  };
  const preview = [];
  for (let i = 0; i < features.length; i += stride) {
    preview.push(features[i]);
  }
  const paintOrder = { polygon: 0, line: 1, point: 2 };
  preview.sort((a,b) => (paintOrder[a.geometry] ?? 2) - (paintOrder[b.geometry] ?? 2));
  for (const feature of preview) {
    const style = data.styles?.[feature.category];
    ctx.strokeStyle = style?.color || '#62898b';
    ctx.fillStyle = style?.fill || style?.color || '#a5b9b2';
    ctx.beginPath();
    ring(feature.nodes, feature.geometry);
    for (const hole of feature.holes || []) ring(hole, 'polygon');
    if (feature.geometry === 'line') ctx.stroke();
    else ctx.fill('evenodd');
  }
  if (atlas && !features.length) {
    ctx.strokeStyle = '#62898b';
    for (const width of [18, 30, 43]) {
      ctx.beginPath();
      ctx.ellipse(96, 60, width, 43, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const y of [41, 60, 79]) {
      ctx.beginPath();
      const x = Math.sqrt(43 ** 2 - (y - 60) ** 2);
      ctx.moveTo(96 - x, y);
      ctx.lineTo(96 + x, y);
      ctx.stroke();
    }
  }
  return canvas.toDataURL('image/webp', .82);
}

function openAndroidExit() {
  if (mobileLeaving || startScreen.active() || $('androidExitDialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'androidExitDialog';
  dialog.className = 'android-exit-dialog';
  dialog.setAttribute('aria-labelledby', 'androidExitTitle');
  dialog.setAttribute('aria-describedby', 'androidExitDescription');
  dialog.innerHTML = `
    <header class="android-exit-heading">
      <span class="android-exit-mark">${androidIcon('back')}</span>
      <div><h2 id="androidExitTitle">返回首页</h2>
        <p id="androidExitDescription">要保存当前存档并退出编辑吗？</p></div>
    </header>
    <div class="android-exit-actions"></div>`;
  const actions = dialog.querySelector('.android-exit-actions');
  for (const [label, save] of [['保存并退出', true], ['不保存', false], ['继续编辑', null]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (save) {
      button.className = 'primary';
      button.insertAdjacentHTML('afterbegin', androidIcon('save'));
    }
    if (save === null) button.autofocus = true;
    button.onclick = async () => {
      dialog.close();
      if (save === null) return;
      mobileLeaving = true;
      try {
        finishLabelEditor();
        if (planetUI.isEditing()) {
          await planetUI.finishEditSession(save, { alreadyConfirmed: true });
          if (planetUI.isEditing()) return;
        }
        clearTimeout(mobileCheckpointTimer);
        if (save) await saveAndroidLibraryProject();
        else {
          await window.desktop?.clearRecovery?.();
          dirty = false;
        }
        setTool('select');
        selected = [];
        markNodes(null, []);
        touchTools.add = false;
        androidToolbar.close();
        sidebars.closeMobile();
        await startScreen.show();
      } catch (error) { notify('保存失败：' + error.message); }
      finally { mobileLeaving = false; }
    };
    actions.append(button);
  }
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
}
const edgeLabel = document.createElement('label');
edgeLabel.textContent = '道路边缘吸附';
const edgeSelect = document.createElement('select');
edgeSelect.id = 'snapRoadEdge';
for (const [v, t] of [
  ['off', '停用'],
  ['center', '中心线吸附道路边缘'],
  ['edge', '内侧边缘贴合道路外侧'],
])
  edgeSelect.add(new Option(t, v));
edgeSelect.value = settings(project).snapEdge;
edgeSelect.onchange = () => updateSnapPreference('snapEdge', edgeSelect.value);
edgeLabel.append(edgeSelect);
document.querySelector('.snap-settings').append(edgeLabel);
const autosave = new AutosaveController({
  getProject: () => project,
  getRevision: () => contentRevision+':'+revision+':'+cameraRevision,
  serialize: serializeProject,
  save: async (data) => {
    if (window.desktop?.autosave) return window.desktop.autosave(data);
    localStorage.setItem('ofmp.recovery', data);
    return { savedToProject: false };
  },
  onStatus: (result) => {
    if (result.ok)
      $('saveState').textContent =
        (result.result.savedToProject ? '项目已自动保存' : '恢复文件已保存') +
        ' · ' +
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    else notify('自动保存失败：' + result.error.message);
  },
});
planetUI = installPlanet({
  getProject: () => project,
  getRevision: () => contentRevision,
  getView: () => view,
  getZoom: () => osmZoom(zoomLevels.layoutScale),
  setView: (center, width, options={}) => {
    view.w = width;
    view.h = (width * map.clientHeight) / map.clientWidth;
    view.x = center.x - width / 2;
    view.y = center.y - view.h / 2;
    zoomLevels.reset(scale());
    if(options.camera && lastSceneKey)previewCamera();
    else if(!options.defer)render();
  },
  edit,
  redraw: render,
  notify,
  save: saveFile,
  loadProject,
  activateWorkspace,restoreWorkspace,
  onCameraScale:updateCameraScale,
  onCameraState:()=>{cameraRevision++;dirty=true;},
  resetTool: () => {
    selected = [];
    setTool('select');
  },
  setPlanetMode: (enabled) => {
    sidebars.setPlanetMode(enabled);
  },
  setPlanetReferenceEditing: (enabled) => sidebars.setPlanetReferenceEditing?.(enabled),
  referenceInspectorOpen: () => transformOpen,
  selectReference,
  refreshPanels: panels,
  openMapExport: region => region ? openMapExport(region) : planetExportOptions(),
  openImports: () => showMenu([
    { label: '导入平面地图…', action: () => planetUI.importPlanarMap() },
    { label: '导入素材…', action: () => $('import').click() },
    { label: '写回截取文件…', action: () => planetUI.writeBackFile() },
  ], document.querySelector('[data-planet=import]').getBoundingClientRect().left,
  document.querySelector('[data-planet=import]').getBoundingClientRect().bottom),
  measurementActive: () => tool === 'measure',
  renderGlobeMeasurement: measurementMarkup,
  pickMeasurement: addMeasurementPoint,
  hoverMeasurement: q => { if (measurement && !measurement.finished) measurement.hover = q; },
  getReferenceSelection: () => referenceSelection,
});
const androidDefaultsKey = 'ofmp.android.newProjectDefaults';
function androidNewProjectDefaults() {
  try { return JSON.parse(localStorage.getItem(androidDefaultsKey)) || {}; }
  catch { return {}; }
}
function showAndroidHomeSettings() {
  const draft = createProject();
  const defaults = androidNewProjectDefaults();
  Object.assign(draft.extensions.display, defaults.display);
  if (defaults.background) draft.extensions.styleTheme.background = defaults.background;
  if (defaults.extent) draft.extent = defaults.extent;
  draft.name = defaults.name || defaultMapName();
  const initialName = draft.name;
  return openSettings('projectSettings', {
    project: draft,
    preview: () => {},
    commit: () => {
      const { styleRanges, ...display } = draft.extensions.display;
      localStorage.setItem(androidDefaultsKey, JSON.stringify({
        display, extent: draft.extent, background: draft.extensions.styleTheme.background,
        name: draft.name === initialName ? defaults.name : draft.name,
      }));
    },
  });
}
startScreen = mobile ? installAndroidHome({
  settings: showAndroidHomeSettings,
  about: showAbout,
  createMap: () => newMapDialog(openAndroidNewProject, androidNewProjectDefaults()),
  createPlanet: () => planetDialog(null, values => openAndroidNewProject(createPlanet(values)), androidNewProjectDefaults()),
  importProject: () => $('open').onclick(),
  open: data => openDesktopProject({ data }),
  exportFile: saveFile,
}) : welcome({
  load: (project) => openDesktopProject({ project }),
  open: () => $('open').click(),
});
async function openAndroidNewProject(data) {
  try {
    await loadProject(data);
    await saveAndroidLibraryProject();
  } catch (error) { notify('保存失败：' + error.message); }
}
window.desktop?.onWelcomeProject?.(async project => {
  try { await openDesktopProject({ project }); }
  catch (error) { startScreen.show('打开失败：' + error.message); }
});
let externalOpenWork=Promise.resolve(),externalOpenRequested=false;
function openPendingDesktopProjects(){
  externalOpenWork=externalOpenWork.catch(()=>{}).then(async()=>{
    const files=await window.desktop?.pendingProjects?.()||[];
    if(files.length)externalOpenRequested=true;
    for (const file of files) try {
      const result = await window.desktop.openProject(file);
      if (result) await openDesktopProject(result);
    } catch (error) {
      startScreen?.show('打开失败：' + error.message);
      notify('打开失败：' + error.message);
    }
    return files.length>0;
  });
  return externalOpenWork;
}
window.desktop?.onExternalProjects?.(openPendingDesktopProjects);
selectionTools=installSelectionTools({map,createMobileToolbar: mobile ? createAndroidSelectionToolbar : null,getProject:()=>project,getSelected:selectedFeatures,
  getReference:()=>project.references.find(r=>r.id===referenceSelection),isEditable:editable,coord,scale,render,panels,notify,
  setTool:()=>{const ref=referenceSelection;setTool('select',true,{preserveFill:!!fillUI?.isOpen(), railway:!!railwayUI?.isActive(),deferRender:true});referenceSelection=ref;},snapshot,
  restore:before=>{project=historyCodec.restore(before);invalidateScene();},
  commit:(before,label)=>{history.push(before);future=[];changed(label);},edit,invalidate:invalidateScene});
setTool('select');
fit();
autosave.configure();
const startupProjectLoadCount=projectLoadCount;
function resumablePlanetOrigin(data) {
  const origin = data?.extensions?.planetOrigin;
  return origin?.editMode === 'full-geometry' && origin.atlasProjectId ? origin : null;
}
async function loadRecoveredPlanetEdit(local, parent, view, filePath = '') {
  if (!planetUI.canResumeEditSession(parent, local)) return false;
  await loadProject(parent, { keepPlanetEdit: true, deferWelcome: true, filePath });
  const resumed = await planetUI.resumeEditSession(local, view);
  const nameError = resumed && await showLoadedEditor();
  if (nameError) notify(nameError.message);
  return resumed;
}
if (mobile) {
  // The home buttons are rendered synchronously. A blocked IndexedDB request
  // must not hold the native splash screen over them.
  void startScreen.show();
  void window.desktop?.startupReady?.();
  void preloadStartupNames();
  void window.desktop?.recover?.().then(async saved => {
    if (saved && startScreen.active()) {
      await startScreen.recover(saved);
      if (startScreen.active()) await startScreen.show();
    }
  }).catch(error => notify('读取上次项目失败：' + error.message));
} else if (window.desktop?.recover) {
  startScreen.loading('正在读取地图…');
  void preloadStartupNames();
  Promise.all([window.desktop.recover(), window.desktop.startupState?.(), window.desktop.planetEditState?.()])
    .then(async ([saved, startup, planetEdit]) => {
      if(await openPendingDesktopProjects()||externalOpenRequested)return;
      // Opening a different document can leave revision at zero. A late
      // recovery must not replace that document (or a new empty project).
      if (revision !== 0 || projectLoadCount!==startupProjectLoadCount) return;
      if (planetEdit) {
        const parent = await window.desktop.recoverProject(planetEdit.parentId, !planetEdit.done);
        const local = !planetEdit.done && await window.desktop.recoverProject(planetEdit.localId, true);
        if (revision !== 0 || projectLoadCount!==startupProjectLoadCount || externalOpenRequested) return;
        if (parent && planetEdit.done) {
          await loadProject(JSON.parse(parent.data), { keepPlanetEdit: true });
          autosave.configure();
          $('saveState').textContent = '已恢复上次项目';
          return;
        }
        if (parent && local && await loadRecoveredPlanetEdit(JSON.parse(local.data), JSON.parse(parent.data), planetEdit.view)) {
          autosave.configure();
          $('saveState').textContent = '已恢复上次项目';
          return;
        }
      }
      const last = startup?.last;
      let preferred = last || saved, parsed;
      if (saved && last && (saved.time || 0) >= (last.time || 0)) {
        try {
          parsed = JSON.parse(last.data);
          const recovered = JSON.parse(saved.data);
          if (recovered.id === parsed.id || resumablePlanetOrigin(recovered)?.atlasProjectId === parsed.id) {
            preferred = saved;
            parsed = recovered;
          }
        } catch {}
      }
      if (preferred) {
        parsed ??= JSON.parse(preferred.data);
        const origin = resumablePlanetOrigin(parsed);
        const parent = origin && await window.desktop.recoverProject?.(origin.atlasProjectId);
        if (revision !== 0 || projectLoadCount!==startupProjectLoadCount || externalOpenRequested) return;
        if (parent && await loadRecoveredPlanetEdit(parsed, JSON.parse(parent.data))) {
          autosave.configure();
          $('saveState').textContent = '已恢复上次项目';
          return;
        }
      }
      if (preferred) {
        await loadProject(parsed ?? JSON.parse(preferred.data), { filePath: preferred === last ? last.path : '' });
        autosave.configure();
        $('saveState').textContent = '已恢复上次项目';
      } else startScreen.show();
    })
    .catch((error) => {
      startScreen.show('读取上次项目失败：' + error.message);
      notify('读取上次项目失败：' + error.message);
    });
} else void startScreen.show();
