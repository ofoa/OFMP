import { androidButton } from '../editor/ui/android-chrome.js';
import { refreshAndroidLayerColumns } from '../editor/ui/android-layer-columns.js';
import { matchesKey } from '../editor/input/bindings.js';
import { t } from '../editor/ui/i18n.js';
import { eyeIcon, lockIcon } from '../editor/ui/icons.js';
import { ProgressiveVectorTiles } from './progressive-tiles.js';
import { canvasColor } from "../editor/model/style-theme.js";

import { planetVectorSVG, circleClipPath } from "./vector-preview.js";
import {styleContext, restoreStyleContext} from '../editor/model/style-context.js';
import { matchWorkspaceRoadScales, roadMetricsForSave } from './road-metrics.js';
import { vectorImage } from "./vector-image.js";
import { editorGraticulePlan, usesGraticule } from './editor-grid.js';
import {migrateLegacyEmbeddedImages} from '../editor/import/legacy-images.js';
import {mercatorSelection} from './edit-window.js';

import { reprojectProject } from "./reproject.js";
import { prepareCropReferences } from "./crop-references.js";
import { GlobeView } from "./globe.js";
import {
  isPlanet,
  geographicCoordinate,
  projectCoordinate,
  planetCRS,
  planetExtent,
  MAX_LATITUDE,
  longitudeLabel,
  latitudeLabel,
} from "./coordinates.js";
import { planetDialog } from "./setup.js";
import { importMap, placementBox, selectionBox, cropMap } from "./transfer.js";
import { validateProject } from "../editor/model/model.js";
import { serializeProject } from "../editor/model/layered-schema.js";
import {
  REFERENCE_GROUP,
  referenceLayerKey,
  planetBasemapLocked,
} from "../editor/model/reference-layer.js";
import { layerOpacity, opacityIcon } from "../editor/model/layer-opacity.js";

import { showForm } from "../editor/ui/form.js";
import { runProgress } from "../editor/ui/progress.js";
import {
  planetAtlas,
  archivePlanetEdits,
  planetWindow,
  replacePlanetArea,
  referenceMaterialization,
  insertPlanetReference,
} from "./atlas.js";
import { removePlanetReference } from "./atlas.js";
import { polarMode } from "./polar.js";
import { referenceControls } from "../editor/ui/reference-controls.js";
import { referenceCursor, referenceHandleHit } from "../editor/geometry/reference-transform.js";
import { selectionFrameMarkup } from '../editor/render/selection-frame.js';
import { geographicMeshContains, groundBounds, groundDrag, groundFrame, groundTransform, localPlanetCoordinates, longitudeNear,
  projectReferenceMesh, rasterScreenFrame, rasterTransformFrame } from './ground-transform.js';
import { rasterGeographicMesh } from './geotiff.js';
import * as THREE from "../../assets/vendor/three/three.module.js";
import {
  GeographicRasterScene,
  RasterTextureStore,
} from "./raster-renderer.js";
import { projectedRasterFrame } from "./raster-geography.js";
import { osmZoom, settings } from "../editor/state/settings.js";
import { renderQualityScale } from "../editor/state/interface-components.js";
import { PlanetVectorClient } from "./vector-client.js";
import { materializePlanetProperties } from "./archive-properties.js";

export function installPlanet({
  getProject,
  getRevision,
  getView,
  getZoom,
  setView,
  edit,
  redraw,
  notify,
  save,
  resetTool,
  loadProject,
  activateWorkspace,
  restoreWorkspace,
  onCameraScale = () => {},
  onCameraState = () => {},
  setPlanetMode = () => {},
  setPlanetReferenceEditing = () => {},
  selectReference = () => {},
  getReferenceSelection = () => null,
  refreshPanels = () => {},
  openMapExport = () => {},
  openImports = () => {},
  renderGlobeMeasurement = () => '',
  measurementActive = () => false,
  pickMeasurement = () => {},
  hoverMeasurement = () => {},
}) {
  const viewport = document.getElementById("viewport"),
    map = document.getElementById("map");
  const toolbar = document.createElement("div");
  const htmlText = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char],
    );
  toolbar.className = "planet-toolbar";
  toolbar.hidden = true;
  toolbar.innerHTML =
    '<button data-planet="import">导入</button><button data-planet="export">导出</button><button data-planet="crop" title="截取局部区域进行编辑">截取</button><button data-planet="edit" title="截取区域并在当前窗口编辑">编辑</button><button data-planet="save-edit" title="保存当前区域的编辑">保存编辑</button><button data-planet="cancel-edit" title="取消当前区域的编辑">取消编辑</button>';
  const projectionControl = document.createElement("select");
  projectionControl.id = "planetProjection";
  projectionControl.setAttribute("aria-label", "星球视图");
  projectionControl.innerHTML =
    '<option value="globe">球体</option><option value="mercator">墨卡托投影</option><option value="north">北极投影</option><option value="south">南极投影</option>';
  toolbar.prepend(projectionControl);
  const collapse = document.createElement("button");
  collapse.className = "planet-toolbar-toggle";
  collapse.textContent = "收起";
  collapse.setAttribute("aria-expanded", "true");
  collapse.onclick = () => {
    const collapsed = toolbar.classList.toggle("collapsed");
    collapse.textContent = collapsed ? "星球工具" : "收起";
    collapse.setAttribute("aria-expanded", String(!collapsed));
  };
  toolbar.append(collapse);
  const host = document.createElement("div");
  host.className = "planet-globe";
  host.hidden = true;
  const prompt = document.createElement("div");
  prompt.className = "planet-prompt";
  const mobile = () => document.documentElement.classList.contains('android-editor');
  const promptText = document.createElement('span');
  promptText.setAttribute('role', 'status');
  const promptActions = document.createElement('div');
  promptActions.className = 'planet-prompt-actions android-floating-tools';
  promptActions.hidden = true;
  const cancelSelection = androidButton('androidPlanetCancel', '取消', 'close', clearOperation);
  const confirmSelection = androidButton('androidPlanetConfirm', '确认', 'finish', finishOperation);
  promptActions.append(cancelSelection, confirmSelection);
  prompt.append(promptText);
  function showPrompt(touchText, desktopText, ready = false) {
    promptText.textContent = mobile() ? touchText : desktopText;
    promptActions.hidden = !mobile();
    confirmSelection.disabled = !ready;
    prompt.hidden = false;
  }
  prompt.hidden = true;
  const preview = document.createElement("div");
  preview.className = "planet-preview";
  preview.hidden = true;
  const previewFrame = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  );
  previewFrame.classList.add("planet-preview-frame");
  previewFrame.setAttribute("aria-hidden", "true");
  previewFrame.setAttribute("hidden", "");
  const previewPolygon = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "polygon",
  );
  previewPolygon.setAttribute("fill", "#62af8944");
  previewPolygon.setAttribute("stroke", "#2f9b70");
  previewPolygon.setAttribute("stroke-width", "2");
  previewPolygon.setAttribute("stroke-dasharray", "3 3");
  previewFrame.append(previewPolygon);
  preview.append(previewFrame);
  viewport.append(host, toolbar, prompt, preview, promptActions);
  host.__planetViewportProbe = () => ({
    ...getView(),
    projection: params()?.editorProjection,
    mode: params()?.view,
  });
  host.__planetEditProbe = () =>
    editingLocal()
      ? {
          origin: getProject().extensions.planetOrigin,
          extent: getProject().extent,
          layers: getProject().extensions.layers,
          features: getProject().features.map((f) => ({
            id: f.id,
            category: f.category,
            source: f.extensions?.svgSource,
            points: f.nodes.map((id) => getProject().nodes[id]),
          })),
          references: getProject().references.map((r) => ({
            id: r.id,
            source: r.sourceReferenceId,
          })),
        }
      : null;
  const flatImage = document.createElement("div");
  flatImage.setAttribute("pointer-events", "none");
  flatImage.setAttribute("aria-label", "星球只读地图预览");
  flatImage.className = "planet-vector-overlay";
  Object.assign(flatImage.style, {
    position: "absolute",
    pointerEvents: "none",
    display: "none",
    zIndex: "0",
    transformOrigin: "0 0",
    willChange: "transform",
  });
  // Large projected rasters must stay out of the world-coordinate SVG. SVG
  // image elements are treated as CSS-pixel boxes by Chromium once their
  // coordinates exceed the normal canvas range, which clips a 40-million-m
  // world image at the left edge. Both preview images use local CSS rectangles
  // derived from the current world view, as do the image handles above them.
  // Keep the projected world surface separate from the viewport.  The
  // viewport colour represents the outside of the canvas; this element is
  // the canvas itself (a rectangle in Mercator and a disk in polar views).
  // That makes the projection boundary visible even when no basemap is
  // loaded, and keeps the colour relationship identical to plane mode.
  const worldSurface = document.createElement("div");
  worldSurface.className = "planet-world-surface";
  Object.assign(worldSurface.style, {
    position: "absolute",
    pointerEvents: "none",
    zIndex: "0",
  });
  map.style.position = "relative";
  map.style.zIndex = "1";
  // Both overlays must be children before using them as insertion anchors.
  // Inserting worldSurface before the detached raster element throws
  // NotFoundError and aborts the entire planet controller during startup.
  viewport.insertBefore(worldSurface, map);

  viewport.insertBefore(flatImage, map);
  const coordinateOverlay = document.createElement("canvas");
  coordinateOverlay.className = "planet-coordinate-overlay";
  coordinateOverlay.setAttribute("aria-label", "星球经纬网");
  Object.assign(coordinateOverlay.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    display: "none",
    zIndex: "2",
  });
  viewport.append(coordinateOverlay);
  const globeReferenceOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  globeReferenceOverlay.setAttribute('aria-hidden', 'true');
  Object.assign(globeReferenceOverlay.style, { position: 'absolute', inset: '0', width: '100%',
    height: '100%', pointerEvents: 'none', zIndex: '3' });
  host.append(globeReferenceOverlay);
  const globeMeasurement = globeReferenceOverlay.cloneNode();
  host.append(globeMeasurement);
  const flatReferenceOverlay = globeReferenceOverlay.cloneNode();
  flatReferenceOverlay.classList.add('planet-reference-frame');
  flatReferenceOverlay.style.display = 'none';
  viewport.append(flatReferenceOverlay);
  let flatReferenceFrame = null;
  const geoTiffMeshes = new WeakMap();
  let referencePreviewFrame = null;
  let globe = null,
    projectId = null,
    planetKey = null,
    interactionDown = null,
    lastRevision = -1,
    overviewToken = 0,
    overviewTimer = null,
    overviewLayoutScale = 0,
    working = false,
    detailTimer = null,
    mode = null,
    placed = null,
    first = null,
    selectionReady = false,
    thumbnail = null,
    source = null,
    editSession = null,
    panDown = null,
    referenceDrag = null,
    lastGeo = null;

  const textureStore = new RasterTextureStore();
  let vectorClient = null;
  async function vectorBytes(channel, project, args) {
    vectorClient ||= new PlanetVectorClient();
    vectorJobs++;
    return vectorClient.requestWindow(channel, project, {
      ...args,
      visible: planetFeatureVisible(null, project),
      opacity: layerOpacity(project, planetDataGroup),
    }, vectorStateKey(project));
  }
  const styleIdentities = new WeakMap();
  let nextStyleIdentity = 0;
  const vectorStateKey = (p) => {
    if (!styleIdentities.has(p.styles))
      styleIdentities.set(p.styles, ++nextStyleIdentity);
    const layers = p.extensions.layers || {},
      hidden = new Set(layers.hidden || []),
      view = layers.viewOnly;
    return [
      p.id,
      planetAtlas(p).geometryRevision || 0,
      styleIdentities.get(p.styles),
      p.extensions.display?.styleRevision || 0,
      settings(p).renderQuality,
      Number(hidden.has("group:OFMP数据")),
      view && view !== "group:OFMP数据" ? 0 : 1,
      layerOpacity(p, "group:OFMP数据"),
    ].join(":");
  };
  let materialGPU = null,
    materialRasters = null,
    materialTail = Promise.resolve();
  function materializeReference(reference, planet, box) {
    const job = materialTail.then(() =>
      renderMaterializedReference(reference, planet, box),
    );
    materialTail = job.catch(() => {});
    return job;
  }
  async function renderMaterializedReference(reference, planet, box) {
    if (!materialGPU) {
      materialGPU = new THREE.WebGLRenderer({
        alpha: true,
        antialias: false,
        preserveDrawingBuffer: true,
      });
      // This offscreen scene disables autoClear. Initialize the GL clear alpha
      // before its first manual clear, rather than waiting for render().
      materialGPU.setClearColor(0x000000, 0);
      materialRasters = new GeographicRasterScene(materialGPU, textureStore);
    }
    const factor = Math.min(
        2048 / Math.max(1, box.w),
        2048 / Math.max(1, box.h),
      ),
      width = Math.max(1, Math.round(box.w * factor)),
      height = Math.max(1, Math.round(box.h * factor));
    materialGPU.setSize(width, height, false);
    await materialRasters.setLayers(
      [{ id: "materialize", reference, opacity: 1 }],
      planet,
    );
    materialRasters.updateFlat(box, planet);
    materialGPU.clear();
    materialRasters.render();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.drawImage(materialGPU.domElement, 0, 0);
    if (box.polarPolygon?.length) {
      context.globalCompositeOperation = "destination-in";
      context.beginPath();
      box.polarPolygon.forEach((p, i) =>
        context[i ? "lineTo" : "moveTo"](
          (p.x - box.x) * factor,
          (p.y - box.y) * factor,
        ),
      );
      context.closePath();
      context.fill();
    }
    return canvas.toDataURL("image/png");
  }
  let flatGPU = null,
    flatRasters = null,
    rasterLayerKey = "",
    globeLayerKey = "",
    layerDOMKey = "",
    vectorJobs = 0;
  const rasterLayerItems = () => {
    const p = getProject(),
      atlas = planetAtlas(p);
    return [...atlas.referenceOrder]
      .reverse()
      .map((id) => atlas.references[id])
      .filter(Boolean)
      .map((reference) => ({
        id: reference.id,
        reference: reference.id === referenceDrag?.id ? referenceDrag.preview || reference : reference,
        visible: planetReferenceVisible(p, reference),
        opacity: planetReferenceOpacity(p, reference),
      }));
  };
  function refreshRasterLayers() {
    const p = getProject(),
      key = [
        p.id,
        getRevision(),
        JSON.stringify(p.extensions.layers || {}),
        planetAtlas(p).referenceOrder.join("|"),
      ].join(":");
    let items;
    if ((globeMode() ? globeLayerKey : rasterLayerKey) !== key) {
      items = rasterLayerItems();
      textureStore.prune(
        new Set(
          items.map(
            (item) => item.reference?.geo?.sourceData || item.reference?.data,
          ),
        ),
      );
      // Hidden renderers keep reusable layers, but must release removed or
      // replaced sources rather than retaining their old decoded/GPU images.
      flatRasters?.retain(items);
      globe?.rasters.retain(items);
    }
    if (globeMode()) {
      if (globe && globeLayerKey !== key) {
        globeLayerKey = key;
        globe
          .setReferences(items)
          .catch((error) => notify("底图渲染失败：" + error.message));
      }
    } else {
      if (items?.length === 0) {
        rasterLayerKey = key;
        if (flatGPU) flatGPU.domElement.hidden = true;
        return;
      }
      if (!items && (!flatGPU || flatGPU.domElement.hidden && !flatRasters.layers.size)) return;
      if (!flatGPU) {
        flatGPU = new THREE.WebGLRenderer({ alpha: true, antialias: false });
        flatGPU.setClearColor(0x000000, 0);
        const canvas = flatGPU.domElement;
        canvas.className = "planet-raster-canvas";
        Object.assign(canvas.style, {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          zIndex: "0",
        });
        viewport.insertBefore(canvas, flatImage);
        flatRasters = new GeographicRasterScene(flatGPU, textureStore);
      }
      const pixelRatio = Math.min(devicePixelRatio || 1, 1.5) * renderQualityScale(settings(p));
      if (flatGPU.getPixelRatio() !== pixelRatio) flatGPU.setPixelRatio(pixelRatio);
      flatGPU.domElement.hidden = false;
      const draw = () => {
        const r = map.getBoundingClientRect(),
          parent = viewport.getBoundingClientRect();
        Object.assign(flatGPU.domElement.style, {
          left: r.left - parent.left + "px",
          top: r.top - parent.top + "px",
          width: r.width + "px",
          height: r.height + "px",
        });
        if (
          flatGPU.domElement.width !== Math.floor(r.width * pixelRatio) ||
          flatGPU.domElement.height !== Math.floor(r.height * pixelRatio)
        )
          flatGPU.setSize(r.width, r.height, false);
        flatRasters.updateFlat(getView(), params());
        flatGPU.setClearColor(canvasColor(p),1);
        flatGPU.clear();
        flatRasters.render();
      };
      if (rasterLayerKey !== key) {
        rasterLayerKey = key;
        flatRasters
          .setLayers(items, params())
          .then(() => {
            if (!globeMode() && p === getProject()) draw();
          })
          .catch((error) => notify("底图渲染失败：" + error.message));
      }
      draw();
    }
  }
  host.__planetRenderProbe = () => ({
    flatUploads: flatRasters?.uploads || 0,
    globeUploads: globe?.rasters.uploads || 0,
    decoded: textureStore.decoded,
    sourceImages: textureStore.images.size,
    vectorJobs,
    flatLayers: flatRasters?.layers.size || 0,
    globeLayers: globe?.rasters.layers.size || 0,
    flatTileState:{running:flatTiles.running,wanted:flatTiles.wanted.length,ready:[...flatTiles.entries.values()].filter(t=>t.image).length,errors:[...flatTiles.entries.values()].filter(t=>t.error).map(t=>String(t.error.message||t.error)).slice(0,3)},
    vectorMetrics: vectorClient?.renderMetrics.slice() || [],
    vectorPending:vectorClient?.pending.size||0,
    vectorLayers:globe?.vectorRasters.layers.size||0,
    vectorDetailReady:globe?.vectorDetailReady===true,
  });
  const planetDataGroup = "group:OFMP数据";
  const planetBaseGroup = REFERENCE_GROUP;
  const editingLocal = () => editSession?.localId === getProject().id && !isPlanet(getProject());
  const params = () =>
    getProject().extensions?.planet || editSession?.projection || editSession?.planet?.extensions?.planet ||
    getProject().extensions?.planetOrigin?.planet;
  const globeMode = () => isPlanet(getProject()) && params().view === "globe";
  const layerState = (project) => project.extensions?.layers || {};
  const planetFeatureVisible = (feature, project = getProject()) => {
    const layers = layerState(project),
      hidden = new Set(layers.hidden || []),
      view = layers.viewOnly;
    return !hidden.has(planetDataGroup) && (!view || view === planetDataGroup);
  };
  const planetFeatureOpacity = (_feature, project = getProject(), base = 1) =>
    base * layerOpacity(project, planetDataGroup);
  // In the planet workspace every imported raster/SVG/GeoTIFF is a bottom-map
  // layer. Do not let the flat editor's separate 图片/矢量对象 grouping make
  // the single “底图” controls affect only one asset kind.
  const planetReferenceVisible = (project, reference) => {
    const layers = layerState(project),
      hidden = new Set(layers.hidden || []),
      view = layers.viewOnly,
      key = referenceLayerKey(reference.sourceReferenceId || reference.id);
    return (
      reference.visible !== false &&
      !hidden.has(planetBaseGroup) &&
      !hidden.has(key) &&
      (!view || view === planetBaseGroup || view === key)
    );
  };
  const planetReferenceOpacity = (project, reference) =>
    (reference.opacity ?? 1) *
    layerOpacity(project, planetBaseGroup) *
    layerOpacity(
      project,
      referenceLayerKey(reference.sourceReferenceId || reference.id),
    );
  function clearOperation() {
    if (thumbnail?.src.startsWith("blob:")) URL.revokeObjectURL(thumbnail.src);
    mode = null;
    source = null;
    thumbnail = null;
    placed = null;
    first = null;
    selectionReady = false;
    toolbar.querySelector('[data-planet=export]').dataset.selecting = 'false';
    preview.hidden = true;
    if (globe) {
      globe.interaction = false;
      globe.setPatch(null);
      globe.setSelection(null);
    }
    prompt.hidden = true;
    promptActions.hidden = true;
    promptText.textContent = "";
    interactionDown = null;
  }
  const imageFrom = (svg) =>
    new Promise((resolve, reject) => {
      const image = new Image();
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve(image);
      };
      image.onload = async () => {
        // An SVG can finish its own load event before a nested data-image has
        // been decoded. Wait for decode plus two paint frames before sampling
        // it into a canvas; otherwise the planet texture contains transparent
        // rows and shows the gray base sphere through the missing image.
        try {
          await image.decode?.();
        } catch {
          /* onload is still usable */
        }
        finish();
      };
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("地图预览图片无法读取"));
      };
      image.src = url;
    });
  async function overview() {
    const p = getProject(),
      token = ++overviewToken;
    if (!globe || !globeMode() || globe.zoom >= 3) return;
    overviewLayoutScale = globe.screenScale(params());
    try {
      const projection = {
          ...params(),
          editorProjection: "mercator",
          centralMeridian: 0,
        },
        extent = planetExtent(projection),
        scale = 2048 / extent.width,
        quality = renderQualityScale(settings(p));
      const image = await vectorImage(
        await vectorBytes("overview", p, {
          projection,
          box: { x: 0, y: 0, w: extent.width, h: extent.height },
          minimumSize: extent.width / 2048,
          options: {
            scale,
            width: Math.round(extent.width * scale * quality),
            height: Math.round(extent.height * scale * quality),
            layoutScale: globe.screenScale(projection),
            labels: false,
            background: false,
          },
        }),
        () => token === overviewToken && p === getProject() && globeMode(),
      );
      if (
        !image ||
        token !== overviewToken ||
        p !== getProject() ||
        !globe ||
        !globeMode()
      ) {
        image?.close?.();
        return;
      }
      await globe.setOverview(image, projection, canvasColor(p));
      for (const hemisphere of ["north", "south"]) {
        const capProjection = { ...projection, editorProjection: hemisphere },
          side = planetExtent(capProjection).width,
          capImage = await vectorImage(
            await vectorBytes("overview-" + hemisphere, p, {
              projection: capProjection,
              box: { x: 0, y: 0, w: side, h: side },
              minimumSize: side / 1024,
              options: {
                scale: 1024 / side,
                width: Math.round(1024 * quality),
                height: Math.round(1024 * quality),
                layoutScale: globe.screenScale(capProjection),
                labels: false,
                background: false,
                clipCircle: { x: side / 2, y: side / 2, r: side / 6 },
              },
            }),
            () => token === overviewToken && p === getProject() && globeMode(),
          );
        if (
          !capImage ||
          token !== overviewToken ||
          p !== getProject() ||
          !globe ||
          !globeMode()
        ) {
          capImage?.close?.();
          return;
        }
        globe.setPatch(
          { x: 0, y: 0, w: side, h: side },
          capImage,
          true,
          capProjection,
          hemisphere + "Cap",
        );
      }
    } catch (error) {
      console.error("星球矢量总览失败", error);
      notify("星球矢量总览失败：" + error.message);
    }
  }
  function scheduleOverview() {
    if (!globeMode() || !globe || globe.zoom >= 3) return;
    if (
      Math.abs(Math.log2(globe.screenScale(params()) / overviewLayoutScale)) <
      1e-6
    )
      return;
    if(overviewTimer)return;
    overviewTimer = setTimeout(()=>{overviewTimer=null;++overviewToken;overview();},80);
  }
  async function loadVectorTile(tile) {
    const pad=128/tile.scale, queryBox={x:tile.box.x-pad,y:tile.box.y-pad,w:tile.box.w+2*pad,h:tile.box.h+2*pad};
    const extent=planetExtent(tile.projection), pixels=Math.round(tile.pixels * Math.min(devicePixelRatio || 1,1.5) * renderQualityScale(settings(tile.project)));
    const bytes = await vectorBytes('tile:'+tile.key,tile.project,{
      box:tile.box,queryBox,local:true,projection:tile.projection,
      options:{scale:tile.scale,layoutScale:tile.scale,width:pixels,height:pixels,
        viewBox:{x:pad,y:pad,w:tile.box.w,h:tile.box.h},background:false,labels:true,compactTile:true,
        clipCircle:polarMode(tile.projection)?{x:extent.width/2-queryBox.x,y:extent.height/2-queryBox.y,r:extent.width/2}:null},
    });
    const started = performance.now();
    const image = await vectorImage(bytes,()=>tile.project===getProject());
    const metrics = vectorClient.renderMetrics.findLast(sample => sample.channel === 'tile:' + tile.key);
    if (metrics) metrics.decodeMs = performance.now() - started;
    return image;
  }
  const detailTiles=new ProgressiveVectorTiles({
    load:loadVectorTile,
    onCoverage:complete=>{
      if(!globe)return;
      const shown = complete || (!!detailTiles.sourceKey && !!globe.vectorDetailShown);
      if (globe.vectorDetailReady === complete && globe.vectorDetailShown === shown) return;
      globe.vectorDetailReady=complete;
      globe.vectorDetailShown=shown;
      globe.requestRender();
    },
    show:tile=>{if(globe&&globeMode()&&globe.vectorLayers.get('detail:'+tile.key)?.image!==tile.image)globe.setPatch(tile.box,tile.image,true,tile.projection,'detail:'+tile.key);},
    hide:tile=>{if(globe?.vectorLayers.has('detail:'+tile.key))globe.setPatch(null,null,true,tile.projection,'detail:'+tile.key);},
    remove:tile=>{if(globe)globe.setPatch(null,null,true,tile.projection,'detail:'+tile.key);tile.image?.close?.();},
  });
  let flatTileFrame = null;
  const flatTiles=new ProgressiveVectorTiles({
    load:loadVectorTile,
    clipFallback:true,
    // Larger flat tiles share one label, junction and paint pass across
    // neighboring areas, with fewer repeated 128 px context margins.
    tilePixels:768,
    limit:24,
    show:(tile,replacements=[])=>{
      if(globeMode()||editingLocal()||!flatTileFrame)return;
      if (!tile.element) {
        tile.element = tile.image;
        tile.element.className = 'planet-vector-tile';
        Object.assign(tile.element.style, {
          position: 'absolute', pointerEvents: 'none', left: '0', top: '0',
          width: `${tile.image.naturalWidth}px`, height: `${tile.image.naturalHeight}px`,
          transformOrigin: '0 0', willChange: 'transform',
        });
        flatImage.append(tile.element);
      }
      tile.element.style.display='block';
      const holes = replacements.map(box => {
        const x1 = Math.max(0, (box.x - tile.box.x) / tile.box.w) * 100;
        const y1 = Math.max(0, (box.y - tile.box.y) / tile.box.h) * 100;
        const x2 = Math.min(1, (box.x + box.w - tile.box.x) / tile.box.w) * 100;
        const y2 = Math.min(1, (box.y + box.h - tile.box.y) / tile.box.h) * 100;
        return `${x1}% ${y1}%, ${x2}% ${y1}%, ${x2}% ${y2}%, ${x1}% ${y2}%, ${x1}% ${y1}%, 0% 0%`;
      });
      const clip = holes.length
        ? `polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, ${holes.join(', ')})` : '';
      if (tile.element.style.clipPath !== clip) tile.element.style.clipPath = clip;
      if (tile.positionFrame !== flatTileFrame) {
        placeFlatOverlay(tile.element, tile.box, flatTileFrame);
        tile.positionFrame = flatTileFrame;
      }
    },
    hide:tile=>{if(tile.element)tile.element.style.display='none';},
    remove:tile=>{tile.element?.remove();tile.image?.close?.();},
  });
  function detailOverview() {
    if(!globe||!globeMode()||globe.zoom<3)return;
    // Globe textures must use a north-up, east-right local map frame. Reusing
    // the editor's polar projection mirrors the local tangent frame by 180° on
    // the globe, which turns every road and place label upside down. Keep polar
    // tiles only near their respective poles, where Mercator becomes unstable.
    const p=getProject(), projection={...params(),editorProjection:Math.abs(globe.latitude)>75?(globe.latitude>0?'north':'south'):'mercator'};
    const box=globe.visibleWindow(projection,0);if(!box||box.w<=0||box.h<=0)return;
    detailTiles.update({sourceKey:[vectorStateKey(p),projection.editorProjection].join(':'),box,scale:globe.screenScale(projection),project:p,projection});
  }
  function scheduleDetail() {
    if(detailTimer)return;
    detailTimer=setTimeout(()=>{detailTimer=null;detailOverview();},32);
  }
  function placeFlatOverlay(image, box, frame) {
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!(width > 0 && height > 0)) return;
    // Preserve the decoded tile's dimensions. Resizing an SVG image on each
    // camera frame rerasterizes every road and glyph in the browser; a
    // compositor transform moves the same tile while fresh detail arrives.
    const { view, left, top, screenWidth, screenHeight, parentX, parentY, density } = frame;
    // Neighboring tiles must share the same physical pixel edge. Otherwise
    // Chromium antialiases both texture edges against the background.
    const snap = (value, origin) => Math.round((origin + value) * density) / density - origin;
    const x = snap(left + ((box.x - view.x) / view.w) * screenWidth, parentX),
      y = snap(top + ((box.y - view.y) / view.h) * screenHeight, parentY),
      right = snap(left + ((box.x + box.w - view.x) / view.w) * screenWidth, parentX),
      bottom = snap(top + ((box.y + box.h - view.y) / view.h) * screenHeight, parentY),
      sx = (right - x) / width,
      sy = (bottom - y) / height;
    image.style.transform = `translate3d(${x}px,${y}px,0) scale(${sx},${sy})`;
  }
  function clearFlatVector() {
    flatTileFrame = null;
    flatTiles.clear();
    flatImage.removeAttribute("src");
    flatImage.style.display = "none";
    flatImage.style.removeProperty("transform");
  }
  function drawCoordinateOverlay() {
    const p = getProject(),
      show =
        usesGraticule(p) && !globeMode() && document.getElementById("grid")?.checked;
    if (!show) {
      coordinateOverlay.style.display = "none";
      return;
    }
    const rect = viewport.getBoundingClientRect(),
      mapRect = editingLocal() ? rect : map.getBoundingClientRect(),
      view = getView();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * ratio)),
      height = Math.max(1, Math.round(rect.height * ratio));
    if (coordinateOverlay.width !== width) coordinateOverlay.width = width;
    if (coordinateOverlay.height !== height) coordinateOverlay.height = height;
    coordinateOverlay.style.display = "block";
    const ctx = coordinateOverlay.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const sx = (x) =>
      mapRect.left - rect.left + ((x - view.x) / view.w) * mapRect.width;
    const sy = (y) =>
      mapRect.top - rect.top + ((y - view.y) / view.h) * mapRect.height;
    ctx.save();
    ctx.beginPath();
    ctx.rect(
      mapRect.left - rect.left,
      mapRect.top - rect.top,
      mapRect.width,
      mapRect.height,
    );
    ctx.clip();
    // Match the former SVG graticule exactly: SVG inherited the app font and
    // polar/mercator grids intentionally used different stroke opacity.
    const gridStroke = "#63828b";
    const fontFamily = getComputedStyle(map).fontFamily || "sans-serif";
    ctx.strokeStyle = gridStroke;
    ctx.fillStyle = "#213e45";
    ctx.lineWidth = 1;
    ctx.font = `12px ${fontFamily}`;
    const text = (x, y, value) => {
      ctx.save();
      // The legacy SVG applied opacity to the grid stroke only; labels kept
      // an opaque fill and an opaque white halo.
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.strokeText(value, x, y);
      ctx.fillStyle = "#213e45";
      ctx.fillText(value, x, y);
      ctx.restore();
    };
    const planet = params(),
      plan = editorGraticulePlan(p, view, {width:mapRect.width,height:mapRect.height});
    coordinateOverlay.dataset.gridLines=String(plan.lines.length);
    coordinateOverlay.dataset.gridLabels=String(plan.labels.length);
    ctx.globalAlpha = ["north","south"].includes(planet.editorProjection) ? 1 : 0.5;
    for(const line of plan.lines){
      ctx.strokeStyle=gridStroke;ctx.beginPath();
      line.points.forEach((point,index)=>ctx[index?'lineTo':'moveTo'](sx(point.x),sy(point.y)));
      ctx.stroke();
    }
    for(const label of plan.labels)text(sx(label.x),sy(label.y),label.text);
    ctx.restore();
  }
  function updateWorldSurface(rect = viewport.getBoundingClientRect(), mapRect = map.getBoundingClientRect()) {
    const p = getProject();
    if (!isPlanet(p) || editingLocal() || globeMode()) {
      worldSurface.style.display = "none";
      return;
    }
    const view = getView(),
      extent = planetExtent(params());
    const sx = (x) =>
      mapRect.left -
      rect.left +
      ((x - view.x) / Math.max(1e-9, view.w)) * mapRect.width;
    const sy = (y) =>
      mapRect.top -
      rect.top +
      ((y - view.y) / Math.max(1e-9, view.h)) * mapRect.height;
    // Keep CSS lengths within the viewport. At city zoom the projected world
    // is wider than Chromium's maximum layout size; a world-sized div then
    // disappears or exposes the outside-canvas color at particular zooms.
    const polar = polarMode(params()),
      left = polar ? mapRect.left - rect.left : Math.max(mapRect.left - rect.left, sx(0)),
      top = polar ? mapRect.top - rect.top : Math.max(mapRect.top - rect.top, sy(0)),
      right = polar ? left + mapRect.width : Math.min(mapRect.right - rect.left, sx(extent.width)),
      bottom = polar ? top + mapRect.height : Math.min(mapRect.bottom - rect.top, sy(extent.height)),
      path = polar ? circleClipPath(
        {x:extent.width/2,y:extent.height/2,r:extent.width/2},view,mapRect.width,mapRect.height,
      ) : null;
    Object.assign(worldSurface.style, {
      display: "block",
      left: `${left}px`,
      top: `${top}px`,
      width: `${Math.max(0, right - left)}px`,
      height: `${Math.max(0, bottom - top)}px`,
      borderRadius: "0",
      clipPath: path === null ? "none" : path === "" ? 'inset(100%)' : `path('${path}')`,
      background: canvasColor(p),
    });
  }
  function positionFlatTiles(settled = true, mapRect = map.getBoundingClientRect(), parentRect = viewport.getBoundingClientRect()) {
    if(globeMode()||editingLocal())return;
    const p=getProject(),box={...getView()},projection={...params()};
    if (!planetFeatureVisible(null, p)) {
      if (flatTileFrame) clearFlatVector();
      return;
    }
    if (flatImage.style.display !== 'block')
      Object.assign(flatImage.style,{display:'block',left:'0',top:'0',width:'100%',height:'100%'});
    const frame = {
      view: box, left: mapRect.left - parentRect.left, top: mapRect.top - parentRect.top,
      screenWidth: mapRect.width, screenHeight: mapRect.height,
      parentX: parentRect.left, parentY: parentRect.top, density: devicePixelRatio,
    };
    const anchor = flatTileFrame;
    const sameLayout = anchor?.screenWidth === frame.screenWidth && anchor.screenHeight === frame.screenHeight &&
      anchor.parentX === frame.parentX && anchor.parentY === frame.parentY && anchor.density === frame.density;
    if (sameLayout && !settled && box.w >= anchor.view.w / 4 && box.w <= anchor.view.w * 4) {
      const sx = anchor.view.w / box.w, sy = anchor.view.h / box.h;
      const dx = frame.left - anchor.left * sx + (anchor.view.x - box.x) * frame.screenWidth / box.w;
      const dy = frame.top - anchor.top * sy + (anchor.view.y - box.y) * frame.screenHeight / box.h;
      flatImage.style.transform = `translate3d(${dx}px,${dy}px,0) scale(${sx},${sy})`;
    } else {
      flatTileFrame = frame;
      flatImage.style.removeProperty('transform');
      for (const tile of flatTiles.entries.values()) {
        if (tile.element?.style.display !== 'block') continue;
        placeFlatOverlay(tile.element, tile.box, frame);
        tile.positionFrame = frame;
      }
    }
    return { box, scale: mapRect.width / box.w, project: p, projection };
  }
  function scheduleFlat(frame = positionFlatTiles()) {
    if (!frame) return;
    flatTiles.update({sourceKey:[vectorStateKey(frame.project),frame.projection.editorProjection].join(':'),...frame});
  }
  async function waitForInitialPaint() {
    const p = getProject();
    if (!isPlanet(p) || !planetFeatureVisible(null, p)) return;
    const atlas = planetAtlas(p);
    if (!Object.keys(atlas.features).length) return;
    const settled = tiles => tiles.wanted.every(({ key }) => {
      const entry = tiles.entries.get(key);
      return entry?.image || entry?.error;
    });
    const ready = () => {
      if (!globeMode()) return settled(flatTiles);
      if (!globe) return true;
      if (globe.zoom >= 3) return detailTiles.wanted.length && settled(detailTiles);
      return globe.vectorLayers.size > 0;
    };
    // The archive is loaded before this point. A missing graphics context
    // or worker must still let users open the already loaded map.
    const deadline = performance.now() + 15000;
    while (p === getProject() && !ready() && performance.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 32));
  }
  function renderPlanetLayers(project) {
    const list = document.getElementById("layerList");
    if (!list) return;
    const show = isPlanet(project) && !editingLocal();
    if (!show) return;
    const mobile = document.documentElement.classList.contains('android-editor');
    const query = mobile ? document.getElementById('layerSearch')?.value.trim().toLocaleLowerCase() || '' : '';
    const matches = (...values) => !query || values.some(value => String(value || '').toLocaleLowerCase().includes(query));
    const domKey = [
      project.id,
      getRevision(),
      JSON.stringify(project.extensions.layers || {}),
      planetAtlas(project).referenceOrder.join("|"),
      query,
    ].join(":");
    if (layerDOMKey === domKey && list.querySelector("[data-planet-key]"))
      return;
    layerDOMKey = domKey;
    const atlas = planetAtlas(project),
      referenceOrder =
        atlas.referenceOrder || Object.keys(atlas.references || {}),
      allItems = referenceOrder
        .map((id) => atlas.references[id])
        .filter(Boolean),
      grouped = new Map();
    for (const ref of allItems) {
      const key = ref.sourceReferenceId || ref.id;
      if (!grouped.has(key)) grouped.set(key, ref);
    }
    const items = [...grouped.values()],
      layers = layerState(project),
      hidden = new Set(layers.hidden || []),
      view = layers.viewOnly,
      baseHidden = hidden.has(planetBaseGroup),
      action = (key, group = false) => {
        const encoded = htmlText(key);
        const lock = key === planetBaseGroup ? `<button data-planet-key="${encoded}" data-action="lock" title="锁定或解锁图片">${lockIcon(layers.locked?.includes(key))}</button>` : '';
        return `<span class="layer-group-actions"><button data-planet-key="${encoded}" data-action="visible" title="显示或隐藏">${eyeIcon(!(group ? hidden.has(key) : false))}</button>${lock}<button data-planet-key="${encoded}" data-action="view" class="${view === key ? "on" : ""}" title="仅显示此图层">${view === key ? "◉" : "◎"}</button><button data-planet-key="${encoded}" data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(project, key))}</button></span>`;
      },
      referenceAction = (ref) => {
        const key = referenceLayerKey(ref.sourceReferenceId || ref.id),
          isHidden = baseHidden || hidden.has(key) || ref.visible === false;
        return `<button data-planet-key="${htmlText(ref.id)}" data-action="edit" title="调整图片">✎</button><button data-planet-key="${htmlText(ref.id)}" data-action="remove" title="删除图片">×</button><button data-planet-key="${htmlText(key)}" data-action="visible" title="显示或隐藏">${eyeIcon(!isHidden)}</button><button data-planet-key="${htmlText(key)}" data-action="lock" title="锁定或解锁">${lockIcon(planetBasemapLocked(project, ref))}</button><button data-planet-key="${htmlText(key)}" data-action="view" class="${view === key ? "on" : ""}" title="仅显示此底图">${view === key ? "◉" : "◎"}</button><button data-planet-key="${htmlText(key)}" data-action="opacity" title="不透明度">${opacityIcon(layerOpacity(project, key))}</button>`;
      };
    const swatch = (kind) =>
      kind === "vector" ? "#7b9b84" : kind === "geo" ? "#b69d77" : "#8da9b4";
    const referenceRows = items
      .map((ref) => {
        const name =
          ref.name ||
          ref.fileName ||
          (ref.geo
            ? "GeoTIFF 底图"
            : ref.kind === "vector"
              ? "SVG 底图"
              : "图片底图");
        if (!matches(name, '底图', 'Basemap')) return '';
        const id = htmlText(ref.id),
          safeName = htmlText(name),
          key = referenceLayerKey(ref.sourceReferenceId || ref.id),
          isHidden = baseHidden || hidden.has(key) || ref.visible === false;
        return `<div draggable="true" class="layer ${isHidden || (view && view !== key && view !== planetBaseGroup) ? "off" : ""}" data-planet-reference="${id}" data-reference-layer="${id}"><span class="swatch polygon" style="--swatch:${swatch(ref.geo ? "geo" : ref.kind)}"></span><span class="layer-name" title="${safeName}">${safeName}</span>${referenceAction(ref)}</div>`;
      })
      .join("");
    // Keep the exact layer-section/layer structure used by the plane editor.
    // Planet mode only changes the rows supplied to this existing renderer;
    // selection, spacing, hover and resizing therefore remain identical.
    const dataSection = matches('OFMP数据', 'OFMP data')
      ? `<section class="layer-section" data-layer-group="planet-data"><div class="layer-group"><span>OFMP数据</span>${action(planetDataGroup, true)}</div></section>` : '';
    const baseSection = referenceRows || matches('底图', 'Basemap')
      ? `<section class="layer-section" data-layer-group="planet-base"><div class="layer-group"><span>底图${items.length ? ` <em>${items.length}</em>` : ""}</span>${action(planetBaseGroup, true)}</div>${referenceRows || (mobile ? '<p class="android-layer-empty">暂无图片</p>' : '')}</section>` : '';
    list.innerHTML = dataSection + baseSection;
    if (mobile) refreshAndroidLayerColumns(list);
  }
  // Reuse the plane layer drag interaction for planet bottom maps. The order
  // is persisted in the atlas and is also used by planetWindow(), so the row
  // order and visual occlusion order cannot diverge.
  const planetLayerList = document.getElementById("layerList");
  if (planetLayerList?.dataset.reorderHandlersInstalled === "true") return;
  if (planetLayerList)
    planetLayerList.dataset.reorderHandlersInstalled = "true";
  let planetDragSource = null,
    planetDragTarget = null,
    planetDragAfter = false;
  const clearPlanetDrag = () => {
    planetLayerList
      ?.querySelectorAll(".reorder-source,.reorder-before,.reorder-after")
      .forEach((row) =>
        row.classList.remove(
          "reorder-source",
          "reorder-before",
          "reorder-after",
        ),
      );
    planetDragSource = planetDragTarget = null;
  };
  planetLayerList?.addEventListener("dragstart", (event) => {
    const row = event.target.closest("[data-planet-reference]");
    if (!row || event.target.closest("button,input"))
      return event.preventDefault();
    planetDragSource = row.dataset.planetReference;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", planetDragSource);
    requestAnimationFrame(() => row.classList.add("reorder-source"));
  });
  planetLayerList?.addEventListener("dragover", (event) => {
    const row = event.target.closest("[data-planet-reference]");
    if (
      !planetDragSource ||
      !row ||
      row.dataset.planetReference === planetDragSource
    )
      return;
    event.preventDefault();
    planetLayerList
      .querySelectorAll(".reorder-before,.reorder-after")
      .forEach((item) =>
        item.classList.remove("reorder-before", "reorder-after"),
      );
    planetDragTarget = row.dataset.planetReference;
    const rect = row.getBoundingClientRect();
    planetDragAfter = event.clientY > rect.top + rect.height / 2;
    row.classList.add(planetDragAfter ? "reorder-after" : "reorder-before");
  });
  planetLayerList?.addEventListener("drop", (event) => {
    if (!planetDragSource || !planetDragTarget) return clearPlanetDrag();
    event.preventDefault();
    const source = planetDragSource,
      target = planetDragTarget,
      after = planetDragAfter;
    clearPlanetDrag();
    edit(() => {
      const atlas = planetAtlas(getProject()),
        order = [
          ...(atlas.referenceOrder || Object.keys(atlas.references || {})),
        ].filter((id) => atlas.references[id] && id !== source);
      const at = order.indexOf(target);
      order.splice(Math.max(0, at + Number(after)), 0, source);
      atlas.referenceOrder = order;
    }, "调整星球底图顺序");
  });
  planetLayerList?.addEventListener("dragend", clearPlanetDrag);
  // Native dragging is unreliable for rows that contain action buttons in
  // Electron. Mirror the plane sidebar's pointer fallback so bottom-map rows
  // can be reordered with the same gesture in planet overview.
  let planetPointerDrag = null;
  const planetPointerClear = () => {
    if (
      planetPointerDrag?.row?.hasPointerCapture?.(planetPointerDrag.pointerId)
    )
      planetPointerDrag.row.releasePointerCapture(planetPointerDrag.pointerId);
    planetPointerDrag = null;
    clearPlanetDrag();
  };
  planetLayerList?.addEventListener("pointerdown", (event) => {
    const row = event.target.closest("[data-planet-reference]");
    if (!row || event.button !== 0 || event.target.closest("button,input"))
      return;
    planetPointerDrag = {
      row,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    row.setPointerCapture?.(event.pointerId);
  });
  planetLayerList?.addEventListener("pointermove", (event) => {
    if (!planetPointerDrag || event.pointerId !== planetPointerDrag.pointerId)
      return;
    if (
      !planetPointerDrag.moved &&
      Math.hypot(
        event.clientX - planetPointerDrag.x,
        event.clientY - planetPointerDrag.y,
      ) < 4
    )
      return;
    planetPointerDrag.moved = true;
    planetDragSource = planetPointerDrag.row.dataset.planetReference;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const row = element?.closest?.("[data-planet-reference]");
    if (
      !row ||
      !planetLayerList.contains(row) ||
      row.dataset.planetReference === planetDragSource
    )
      return;
    planetDragTarget = row.dataset.planetReference;
    const rect = row.getBoundingClientRect();
    planetDragAfter = event.clientY > rect.top + rect.height / 2;
    planetLayerList
      .querySelectorAll(".reorder-before,.reorder-after")
      .forEach((item) =>
        item.classList.remove("reorder-before", "reorder-after"),
      );
    row.classList.add(planetDragAfter ? "reorder-after" : "reorder-before");
    event.preventDefault();
  });
  planetLayerList?.addEventListener("pointerup", (event) => {
    if (!planetPointerDrag || event.pointerId !== planetPointerDrag.pointerId)
      return;
    if (!planetPointerDrag.moved || !planetDragSource || !planetDragTarget)
      return planetPointerClear();
    const source = planetDragSource,
      target = planetDragTarget,
      after = planetDragAfter;
    planetPointerClear();
    edit(() => {
      const atlas = planetAtlas(getProject()),
        order = [
          ...(atlas.referenceOrder || Object.keys(atlas.references || {})),
        ].filter((id) => atlas.references[id] && id !== source);
      const at = order.indexOf(target);
      order.splice(Math.max(0, at + Number(after)), 0, source);
      atlas.referenceOrder = order;
    }, "调整星球底图顺序");
  });
  planetLayerList?.addEventListener("pointercancel", planetPointerClear);
  function refresh() {
    const p = getProject(),
      enabled = isPlanet(p) || editingLocal();
    if (editSession && p !== editSession.planet && p.id !== editSession.localId)
      editSession = null;
    setPlanetMode(isPlanet(p) && !editingLocal());
    setPlanetReferenceEditing(
      isPlanet(p) && !editingLocal() && !!getReferenceSelection(),
    );
    // The controller can refresh before the main panel rebuild (notably after
    // importing a GeoTIFF). Keep the workspace layout class in sync here so
    // the planar inspector never reserves a 300px column in planet overview.
    document.body.classList.toggle(
      "planet-workspace",
      isPlanet(p) && !editingLocal(),
    );
    document.body.classList.toggle(
      "planet-overview",
      isPlanet(p) && !editingLocal(),
    );
    document.body.classList.toggle(
      "planet-reference-editing",
      isPlanet(p) && !editingLocal() && !!getReferenceSelection(),
    );
    const inspector = document.querySelector(".inspector");
    if (inspector)
      inspector.hidden =
        isPlanet(p) && !editingLocal() && !getReferenceSelection();
    renderPlanetLayers(p);
    updateWorldSurface();
    drawFlatReferenceFrame();
    drawCoordinateOverlay();
    toolbar.hidden = !enabled || document.documentElement.classList.contains('android-editor') &&
      !toolbar.hasAttribute('data-mobile-open');
    projectionControl.disabled=editingLocal();
    toolbar.classList.toggle("planet-editing", editingLocal());
    toolbar.querySelector("[data-planet=save-edit]").hidden = !editingLocal();
    toolbar.querySelector("[data-planet=cancel-edit]").hidden = !editingLocal();
    for (const id of ["import", "export", "crop", "edit"])
      toolbar.querySelector(`[data-planet=${id}]`).hidden = editingLocal() || mobile() && ['import', 'export'].includes(id);
    const grid = document.getElementById("grid");
    if (grid)
      grid.parentElement.lastChild.textContent = usesGraticule(p)
        ? "显示经纬线"
        : "显示网格";
    const workspaceMode = document.querySelector(".workspace-mode");
    if (workspaceMode)
      workspaceMode.textContent = isPlanet(p)
        ? "星球工作区 / 经纬度定位"
        : editingLocal()
          ? "星球编辑区 / 局部投影"
          : "二维地图工作区 / 米制坐标";
    // A planet overview must never leave the ordinary map's XY footer behind.
    // Refresh can run before the first pointer event, so derive an initial
    // longitude/latitude from the current globe center or the flat viewport.
    if (isPlanet(p)) {
      const geo =
        lastGeo ||
        (globeMode() && params()
          ? {
              longitude: Number(params().longitude) || 0,
              latitude: Number(params().latitude) || 0,
            }
          : geographicCoordinate(
              {
                x: getView().x + getView().w / 2,
                y: getView().y + getView().h / 2,
              },
              params(),
            ));
      updatePlanetPosition(geo);
    }
    for (const id of ["mapWidth", "mapHeight", "resize"])
      document.getElementById(id).disabled = isPlanet(p);
    if (editingLocal()) {
      projectionControl.value='mercator';
      flatImage.style.display = "none";
      if (flatGPU) flatGPU.domElement.hidden = true;
      host.hidden = true;
      prompt.hidden = true;
      return;
    }
    const key = isPlanet(p)
      ? [
          params().radius,
          params().flattening,
          params().crs,
          params().centralMeridian,
        ].join(":")
      : "";
    if (projectId !== p.id || planetKey !== key) {
      planetKey = key;
      globe?.dispose();
      globe = null;

      clearFlatVector();
      projectId = p.id;

      rasterLayerKey = globeLayerKey = "";
      detailTiles.clear();
      flatTiles.clear();
      lastRevision = -1;
      ++overviewToken;
      clearTimeout(overviewTimer); overviewTimer=null;
      overviewLayoutScale = 0;
      clearTimeout(detailTimer); detailTimer=null;
      clearOperation();
    }
    if (!isPlanet(p)) {
      clearFlatVector();

      host.hidden = true;
      if (flatGPU) flatGPU.domElement.hidden = true;
      prompt.hidden = true;
      if (globe) {
        globe.dispose();
        globe = null;
      }
      return;
    }
    if (
      p.features.length ||
      Object.keys(p.nodes).length ||
      p.references.length
    ) {
      // Upgrade legacy world-size SVG geometry into the geographic archive.
      archivePlanetEdits(p);
    }
    const isGlobe = globeMode();
    if (isGlobe) {
      flatImage.style.display = "none";
      if (flatGPU) flatGPU.domElement.hidden = true;
    } else {
      scheduleFlat();
    }
    projectionControl.value = isGlobe ? 'globe' : params().editorProjection || "mercator";
    host.hidden = !isGlobe;
    prompt.hidden = !mode;
    if (isGlobe && !globe) {
      try {
        globe = new GlobeView(host, params(), {
          textureStore,
          onPick: pick,
          onPress: beginReferenceDrag,
          onRelease: finishReferenceDrag,
          onCropStart: q => {
            if (!mobile() || mode !== 'crop' || first || !q) return false;
            pick(q);
            return true;
          },
          onCropCancel: discardDragCorner,
          onRender: () => {
            drawGlobeReferenceFrame();
            if (globe && measurementActive())
              globeMeasurement.innerHTML = renderGlobeMeasurement(geo => globe.projectSurface(geo));
            else if (globeMeasurement.firstChild) globeMeasurement.replaceChildren();
          },
          onMove: (q, event) => {
            lastGeo = q;
            if (referenceDrag) previewReferenceDrag(q, event);
            move(q);
            if (!mode && measurementActive()) {
              hoverMeasurement(q);
              globe.requestRender();
            }
            updatePlanetPosition(q);
          },
          onChange: (state) => {
            const changed =
              params().longitude !== state.longitude ||
              params().latitude !== state.latitude ||
              params().zoom !== state.zoom;
            Object.assign(params(), {
              longitude: state.longitude,
              latitude: state.latitude,
              zoom: state.zoom,
            });
            if (changed) onCameraState();
            updatePlanetPosition({
              longitude: state.longitude,
              latitude: state.latitude,
            });
            onCameraScale(state.screenScale(params()));
            const scaleControl = document.querySelector(".scale");
            if (scaleControl)
              scaleControl.hidden =
                !settings(getProject()).showScale || Number(state.zoom) < 3;
            scheduleDetail();
            scheduleOverview();
          },
        });
        host.__planetTextureProbe = () =>
          globe?.textureProbe?.() || { ok: false, reason: "no-globe" };
      } catch (error) {
        params().view = "mercator";
          clearTimeout(detailTimer); detailTimer=null;
        host.hidden = true;
        notify("球体图形初始化失败，已切换墨卡托视图：" + error.message);
      }
    }
    if (globe) {
      globe.setRenderQuality(renderQualityScale(settings(p)));
      globe.setBackground(canvasColor(p));
      globe.grid.visible = grid.checked;
      if (isGlobe) globe.render();
      if (isGlobe) onCameraScale(globe.screenScale(params()));
    }
    if (!isGlobe) onCameraScale(map.clientWidth / getView().w);
    refreshRasterLayers();
    if (!isGlobe) storeFlatViewport();
    if (globe && isGlobe && lastRevision !== vectorStateKey(p)) {
      lastRevision = vectorStateKey(p);
      overview();
      scheduleDetail();
    }
  }
  function storeFlatViewport() {
    const planet = params(), view = getView(), previous = planet.viewport;
    if (previous && ['x', 'y', 'w', 'h'].every(key => previous[key] === view[key]) &&
        previous.projection === planet.editorProjection) return;
    planet.viewport = { ...view, projection: planet.editorProjection };
    planet.viewports = { ...planet.viewports, [planet.editorProjection]: planet.viewport };
    onCameraState();
  }
  let cameraWork = null;
  let flatSettleTimer = null;
  let pendingFlatFrame = null;
  function refreshCamera() {
    if (editingLocal()) { drawCoordinateOverlay(); return; }
    if (!isPlanet(getProject()) || globeMode()) return;
    const mapRect = map.getBoundingClientRect(), parentRect = viewport.getBoundingClientRect();
    storeFlatViewport();
    updateWorldSurface(parentRect, mapRect);
    drawFlatReferenceFrame(mapRect, parentRect);
    pendingFlatFrame = positionFlatTiles(false, mapRect, parentRect);
    clearTimeout(flatSettleTimer);
    const owner = getProject(), projection = params().editorProjection;
    flatSettleTimer = setTimeout(() => {
      if (getProject() === owner && params().editorProjection === projection) positionFlatTiles();
    }, 120);
    if (cameraWork !== null) return;
    cameraWork = setTimeout(() => {
      cameraWork = null;
      const frame = pendingFlatFrame;
      pendingFlatFrame = null;
      if (!isPlanet(getProject()) || editingLocal() || globeMode()) return;
      drawCoordinateOverlay();
      refreshRasterLayers();
      if (frame?.project === getProject() && frame.projection.editorProjection === params().editorProjection)
        scheduleFlat(frame);
    }, 24);
  }
  function updatePlanetPosition(q) {
    if (!q) return;
    const element = document.getElementById("position");
    if (!element) return;
    const z = globeMode()
        ? osmZoom(globe?.screenScale(params()) || 1e-5)
        : getZoom?.() || 0,
      suffix = globeMode()
        ? `Z ${Number(z).toFixed(1)} · 视角高度 ${Math.round(((params()?.radius || 6378137) * 2.6) / Math.max(0.5, globe?.zoom || params()?.zoom || 1))} m`
        : `Z ${Number(z).toFixed(1)}`;
    element.textContent = `经度 ${q.longitude.toFixed(4)}° · 纬度 ${q.latitude.toFixed(4)}° · ${suffix}`;
  }
  function toMap() {
    if (!globeMode()) return;
    const extent = getProject().extent;
    const center = projectCoordinate(
      globe?.longitude ?? params().longitude,
      globe?.latitude ?? params().latitude,
      params(),
    );
    const width =
      map.clientWidth /
      Math.max(
        1e-12,
        globe?.screenScale(params()) || map.clientWidth / extent.width,
      );
    params().view = params().editorProjection || "mercator";
    clearTimeout(detailTimer); detailTimer=null;
    clearOperation();
    setView(center, width);
    refresh();
  }
  function toggle() {
    if (globeMode()) toMap();
    else {
      const v = getView(),
        center = geographicCoordinate(
          { x: v.x + v.w / 2, y: v.y + v.h / 2 },
          params(),
        );
      const zoom = Math.max(
        1,
        Math.min(50000, getProject().extent.width / (2 * v.w)),
      );
      Object.assign(params(), center, { view: "globe", zoom });
      if (globe) {
        globe.longitude = center.longitude;
        globe.latitude = center.latitude;
        globe.zoom = zoom;
      }
      if (!getReferenceSelection()) resetTool();
      clearOperation();
      refresh();
      scheduleDetail();
    }
  }
  function focusBox(box) {
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const width =
      Math.max(
        box.w,
        (box.h * map.clientWidth) / Math.max(1, map.clientHeight),
      ) * 1.4;
    if (!globeMode()) {
      setView(center, width);
      return;
    }
    const geo = geographicCoordinate(center, params());
    const zoom = Math.max(
      1,
      Math.min(50000, getProject().extent.width / (2 * width)),
    );
    Object.assign(params(), geo, { zoom });
    if (globe) Object.assign(globe, geo, { zoom });
    refresh();
    scheduleDetail();
  }
  function drawPreview() {
    if (!placed) return;
    if (globeMode()) {
      preview.hidden = true;
      if (mode === "crop" && placed.selectionCorners?.length === 2) {
        globe?.setSelection(placed);
        return;
      }
      globe?.setSelection(null);
      // A crop box belongs to the projection in which its two geographic
      // points were picked. Never carry a polar boundary into Mercator.
      const patch = polarMode(params())
        ? placed
        : { ...placed, polarPolygon: null };
      globe?.setPatch(patch, thumbnail);
      return;
    }
    const view = getView(),
      box = map.getBoundingClientRect(),
      parent = viewport.getBoundingClientRect(),
      scale = box.width / view.w;
    preview.hidden = false;
    preview.style.backgroundImage = thumbnail
      ? `url("${thumbnail.src}")`
      : "none";
    Object.assign(preview.style, {
      left: box.left - parent.left + (placed.x - view.x) * scale + "px",
      top: box.top - parent.top + (placed.y - view.y) * scale + "px",
      width: placed.w * scale + "px",
      height: placed.h * scale + "px",
    });
    const polarBoundary =
      polarMode(params()) && placed.polarPolygon?.length >= 3;
    preview.classList.toggle("polar", polarBoundary);
    if (polarBoundary) {
      previewFrame.removeAttribute("hidden");
      previewFrame.setAttribute(
        "viewBox",
        `0 0 ${Math.max(1, placed.w)} ${Math.max(1, placed.h)}`,
      );
      previewFrame.setAttribute("width", "100%");
      previewFrame.setAttribute("height", "100%");
      const local = placed.polarPolygon.map((q) => ({
        x: Math.max(0, Math.min(placed.w, q.x - placed.x)),
        y: Math.max(0, Math.min(placed.h, q.y - placed.y)),
      }));
      previewPolygon.setAttribute(
        "points",
        local.map((q) => `${q.x},${q.y}`).join(" "),
      );
      // The thumbnail itself follows the same latitude/longitude boundary;
      // leaving the preview as a rectangle made polar captures look as if the
      // edge was still an ordinary screen-space box.
      preview.style.clipPath = `polygon(${local.map((q) => `${(q.x / Math.max(1, placed.w)) * 100}% ${(q.y / Math.max(1, placed.h)) * 100}%`).join(",")})`;
    } else {
      previewFrame.setAttribute("hidden", "");
      preview.style.clipPath = "none";
    }
  }
  function move(q) {
    if (!mode) return;
    if (mode === "place")
      placed = placementBox(source, params(), {
        ...q,
        latitude: Math.max(-85.051128, Math.min(85.051128, q.latitude)),
      });
    else if (first && !selectionReady) {
      placed = selectionBox(first, q, params());
      placed.selectionCorners = [{ ...first }, { ...q }];
    }
    drawPreview();
    if (globeMode()) {
      lastGeo = q;
      updatePlanetPosition(q);
    }
  }
  async function commitPlacement() {
    if (!placed || !source || working) return;
    working = true;
    try {
      await runProgress("导入平面地图", async (update) => {
        await update(20, "准备地图对象");
        const p = getProject();
        if (
          placed.y < 0 ||
          placed.y + placed.h > p.extent.height ||
          placed.w > p.extent.width
        )
          throw Error("地图超出墨卡托可用纬度范围，请移动位置或缩小源地图");
        edit(() => {
          importMap(p, source, placed);
          archivePlanetEdits(p);
        }, "导入平面地图");
        await update(90, "更新星球预览");
        clearOperation();
        refresh();
        refreshPanels();
      });
    } catch (error) {
      notify(error.message);
    } finally {
      working = false;
    }
  }
  async function commitCrop() {
    if (!placed || working) return;
    working = true;
    try {
      await runProgress("截取平面地图", async (update) => {
        await update(15, "裁剪边缘对象");
        const { projection, box } = mercatorSelection(params(), placed),
          subset = planetWindow(getProject(), box, { projection, includeScatter: true });
        const prepared = await prepareCropReferences(
          subset,
          box,
          update,
          (ref, box) =>
            materializeReference(
              planetAtlas(getProject()).references[ref.id],
              projection,
              box,
            ),
        );
        const result = cropMap(prepared, box);
        await materializePlanetProperties(getProject(), result.features);
        result.extensions.planetOrigin.atlasProjectId = getProject().id;
        await update(75, "保存平面项目");
        await save(
          result.name + ".ofmp",
          serializeProject(roadMetricsForSave(result)),
          "application/json",
        );
        clearOperation();
      });
    } catch (error) {
      notify(error.message);
    } finally {
      working = false;
    }
  }
  async function beginEditSession() {
    if (!placed || working || !isPlanet(getProject()) || !loadProject) return;
    console.info('[B3] 进入局部编辑开始', { planet: getProject().id });
    working = true;
    try {
      await runProgress("进入局部编辑", async (update) => {
        const project = getProject(),
          { projection: planet, box } = mercatorSelection(
            project.extensions.planet,
            placed,
          );
        await update(15, "截取区域对象");
        // A local edit window clips what is rendered by the viewport, but it
        // must keep every intersecting feature's complete node chain. Clipping
        // here would split a crossing road into two unrelated features when
        // the edited window is written back.
        const result = planetWindow(project, box, {
          projection: planet,
          local: true,
          detached: true,
        });
        await materializePlanetProperties(project, result.features);
        result.styles = structuredClone(result.styles);
        result.defaults = structuredClone(result.defaults);
        result.extensions = structuredClone(result.extensions);
        if (!result.extensions.planetWorkspaceScale || result.extensions.planetWorkspaceScale === 1)
          restoreStyleContext(result, structuredClone(styleContext(project)));
        const localFeatureIds = new Set(result.features.map(f=>f.id)),
          svgSources = new Map();
        for (const f of result.references.some(r=>r.svgMarkup) ? Object.values(planetAtlas(project).features) : []) {
          const source = f.extensions?.svgSource;
          if (!source) continue;
          if (!svgSources.has(source.refId)) svgSources.set(source.refId,[]);
          svgSources.get(source.refId).push({key:source.key,category:f.category,local:localFeatureIds.has(f.id)});
        }
        // The normal editor renders references as ordinary SVG images.  Atlas
        // references, however, are geographic meshes and GeoTIFFs may carry
        // a source raster in a different projection.  Materialize every
        // visible mesh into one local-window image before loading the editor;
        // this keeps the local canvas in Mercator projection and avoids
        // drawing a global reference at its old coordinates (which previously
        // left only thin strips in the edit view).  The geographic metadata is
        // retained so writeback can rebuild the atlas reference and preserve
        // the original GeoTIFF source for later polar/globe rendering.
        const referenceMaterializations = {};
        for (const reference of result.references) {
          if (!reference.projectionMesh) {
            if (reference.svgMarkup) reference.svgRetainedSources = (svgSources.get(reference.id) || [])
              .filter(source => !source.local).map(({ key, category }) => ({ key, category }));
            referenceMaterializations[reference.id] = {
              ...referenceMaterialization(reference),
              whole: true,
            };
            continue;
          }
          const original = planetAtlas(project).references[reference.id];
          const data = await materializeReference(original, planet, box);
          if (!data) continue;
          if (original.svgMarkup) {
            const sourceReference = { ...original };
            for (const key of [
              "data",
              "previewData",
              "svgMarkup",
              "svgSignature",
              "svgProjection",
            ])
              delete sourceReference[key];
            reference.svgProjection = {
              reference: sourceReference,
              planet: { ...planet },
              box: { ...box },
              retainedSources: (svgSources.get(reference.id)||[]).filter(s=>!s.local)
                .map(({key,category})=>({key,category})),
            };
            reference.svgSignature = original.svgSignature || [...new Map((svgSources.get(reference.id)||[])
              .map(s=>[s.key,layerOpacity(result,s.category)]))]
              .sort(([a],[b])=>String(a).localeCompare(String(b)))
              .map(([key,opacity])=>`${key}:${opacity}`).join(',');
          }
          Object.assign(reference, {
            data,
            previewData: undefined,
            x: 0,
            y: 0,
            width: result.extent.width,
            height: result.extent.height,
            rotation: 0,
            shearX: 0,
            shearY: 0,
            flipX: false,
            flipY: false,
          });
          delete reference.projectionMesh;
          delete reference.projectionSource;
          delete reference.crop;
          delete reference.groundTransformed;
          delete reference.groundSourceMasks;
          delete reference.geographicCutouts;
          // An edited local bitmap owns its new footprint. The original TIFF
          // is restored from the canonical atlas only when this materialization
          // was unchanged; it must not override a genuinely edited bitmap.
          delete reference.geo;
          delete reference.planetPosition;
          delete reference.planetWidth;
          delete reference.planetHeight;
          referenceMaterializations[reference.id] =
            referenceMaterialization(reference);
        }
        result.extensions.planetOrigin = {
          planet: structuredClone(planet),
          box,
          atlasProjectId: project.id,
          editMode: "full-geometry",
          // Keep the distinction between a reference that was not in the
          // edit window and one that the user deliberately removed.  The
          // atlas writeback must preserve the former and honor the latter.
          materializedReferenceIds: result.references.map(
            (reference) => reference.id,
          ),
          referenceMaterializations,
        };
        editSession = {
          planet: project,
          projection: planet,
          localId: result.id,
          box,
          // Keep the outer planet viewport separately from the temporary local
          // editor viewport. loadProject() fits the local document by design;
          // write-back must restore the camera that opened the edit.
          view: { ...getView() },
        };
        editSession.workspace = await activateWorkspace(result, {
          x: 0,
          y: 0,
          w: result.extent.width,
          h: result.extent.height,
        });
        console.info('[B3] 进入局部编辑完成', {
          planet: editSession.planet.id,
          local: getProject().id,
        });
        setView(
          { x: result.extent.width / 2, y: result.extent.height / 2 },
          Math.max(
            result.extent.width,
            (result.extent.height * map.clientWidth) / Math.max(1, map.clientHeight),
          ) * 1.12,
        );
        clearOperation();
        notify("已进入局部编辑，完成后请点击“保存编辑”");
        await update(90, "局部编辑已就绪");
      });
    } catch (error) {
      editSession = null;
      notify("进入局部编辑失败：" + error.message);
    } finally {
      working = false;
      refresh();
    }
  }
  function canResumeEditSession(parent, local) {
    const origin = local?.extensions?.planetOrigin, box = origin?.box;
    return !!parent && !!local && isPlanet(parent) && !isPlanet(local) && origin?.editMode === 'full-geometry' &&
      origin.atlasProjectId === parent.id && [box?.x, box?.y, box?.w, box?.h].every(Number.isFinite) && box.w > 0 && box.h > 0 &&
      ['radius', 'flattening', 'crs', 'centralMeridian'].every(key => parent.extensions.planet[key] === origin.planet?.[key]);
  }
  async function resumeEditSession(local, savedView) {
    const parent = getProject();
    if (!canResumeEditSession(parent, local)) return false;
    matchWorkspaceRoadScales(local, planetAtlas(parent));
    const { planet: projection, box } = local.extensions.planetOrigin;
    const viewport = savedView && [savedView.x, savedView.y, savedView.w, savedView.h].every(Number.isFinite) &&
      savedView.w > 0 && savedView.h > 0 ? savedView : { x: 0, y: 0, w: local.extent.width, h: local.extent.height };
    editSession = { planet: parent, projection, box, localId: local.id };
    editSession.workspace = await activateWorkspace(local, viewport);
    const center = { x: viewport.x + viewport.w / 2, y: viewport.y + viewport.h / 2 };
    const width = savedView === viewport ? viewport.w :
      Math.max(viewport.w, viewport.h * map.clientWidth / Math.max(1, map.clientHeight)) * 1.12;
    setView(center, width);
    refresh();
    return true;
  }
  function checkpointEditSession() {
    if (!editingLocal() || !window.desktop?.checkpointPlanetEdit) return;
    return window.desktop.checkpointPlanetEdit({ parent: JSON.stringify(editSession.planet),
      local: JSON.stringify(roadMetricsForSave(getProject())), localId: editSession.localId, view: { ...getView() } });
  }
  async function finishEditSession(saveChanges, { alreadyConfirmed = false } = {}) {
    if (!editingLocal() || working) return;
    if (
      !saveChanges && !alreadyConfirmed &&
      !window.confirm(t("取消编辑将丢失当前区域的修改，确定取消吗？"))
    )
      return;
    working = true;
    console.info('[B3] 局部编辑保存/取消开始', {
      local: getProject().id,
      planet: editSession.planet?.id,
      saveChanges,
    });
    try {
      await runProgress(
        saveChanges ? "保存局部编辑" : "取消局部编辑",
        async (update) => {
          const session = editSession,
            edited = getProject(),
            old = saveChanges
              ? planetWindow(session.planet, session.box, {
                  projection: session.projection,
                })
              : null;
          editSession = null;
          await restoreWorkspace(session.workspace);
          console.info('[B3] 已恢复星球工作区', {
            planet: getProject().id,
            saveChanges,
          });
          if (saveChanges) {
            await update(40, "合并区域编辑");
            const changed = edit(
              () => replacePlanetArea(getProject(), edited, session.box, old),
              "写回星球局部编辑",
            );
            console.info('[B3] 局部编辑写回完成', { planet: getProject().id, changed });
            if (!changed) {
              await resumeEditSession(edited, null);
              return;
            }
          }
          await window.desktop?.checkpointPlanetEdit?.({ parent: JSON.stringify(getProject()), localId: session.localId });
          await update(90, saveChanges ? "已写回星球数据" : "已恢复原星球数据");
        },
      );
    } catch (error) {
      notify(
        (saveChanges ? "保存编辑失败：" : "取消编辑失败：") + error.message,
      );
    } finally {
      working = false;
      refresh();
    }
  }
  function referenceAt(geo, { editable = false } = {}) {
    if (!isPlanet(getProject()) || editingLocal() || !geo) return null;
    const contains = (ref) => {
      const bounds = ref?.geoBounds;
      if (!bounds || !Number.isFinite(bounds.west) || !Number.isFinite(bounds.east) ||
          !Number.isFinite(bounds.south) || !Number.isFinite(bounds.north) ||
          geo.latitude < bounds.south || geo.latitude > bounds.north) return false;
      if (bounds.east - bounds.west >= 359.999) return true;
      const west = ((bounds.west + 180) % 360 + 360) % 360 - 180;
      const east = ((bounds.east + 180) % 360 + 360) % 360 - 180;
      const longitude = ((geo.longitude + 180) % 360 + 360) % 360 - 180;
      return west <= east
        ? longitude >= west && longitude <= east
        : longitude >= west || longitude <= east;
    };
    const atlas = planetAtlas(getProject());
    for (const id of atlas.referenceOrder || Object.keys(atlas.references || {})) {
      const ref = atlas.references[id];
      if (ref && planetReferenceVisible(getProject(), ref) &&
        !planetBasemapLocked(getProject(), ref) && (!editable || !boundsCoverWholeWorld(ref)) && contains(ref) &&
        !ref.geographicCutouts?.some(cut => {
          const longitude = longitudeNear(geo.longitude, (cut.west + cut.east) / 2);
          return longitude >= cut.west && longitude <= cut.east &&
            geo.latitude >= cut.south && geo.latitude <= cut.north;
        }) &&
        (boundsCoverWholeWorld(ref) || geographicMeshContains(referenceGeographicMesh(ref) || [], geo))) return ref;
    }
    return null;
  }
  function selectReferenceGeo(geo) {
    const ref = referenceAt(geo);
    if (!ref) return false;
    if (ref.id !== getReferenceSelection()) {
      selectReference(ref.id);
      setPlanetReferenceEditing(true);
      refreshPanels();
    }
    return true;
  }
  function beginReferenceDrag(geo, event) {
    if (!geo || mode || referenceDrag || measurementActive()) return false;
    const selected = selectedEditableReference();
    const spherical = globeMode();
    const screen = spherical ? globeReferenceFrame(selected) : flatReferenceFrame;
    const point = screen && referencePointer(event, spherical ? globe.frameRect : map.getBoundingClientRect());
    const handle = point && referenceHandleHit(screen.box, point, 1, screen.handles);
    const ref = handle && handle !== 'move' ? selected : referenceAt(geo, { editable: true });
    const data = geographicReference(ref);
    if (!data) return false;
    referenceDrag = { id: ref.id, projectId: getProject().id, data, start: geo,
      pointerId: event.pointerId,
      screen: { x: event.clientX, y: event.clientY },
      handle: ref === selected && handle || 'move' };
    // Opening the inspector resizes the viewport. Defer selection until the
    // gesture ends so pressing an unselected picture doesn't move it away
    // from the cursor before the user has dragged a single pixel.
    return true;
  }
  function finishReferenceDrag(geo, event) {
    const drag = referenceDrag;
    referenceDrag = null;
    if (referencePreviewFrame !== null) cancelAnimationFrame(referencePreviewFrame);
    referencePreviewFrame = null;
    if (!drag || drag.projectId !== getProject().id || !isPlanet(getProject())) return;
    const ref = selectedEditableReference(drag.id);
    if (!ref) {
      if (drag.preview) refreshReferencePreview();
      return;
    }
    if (!geo) {
      if (drag.preview) refreshReferencePreview();
      if (event && !drag.preview && drag.id !== getReferenceSelection()) selectReference(drag.id);
      return;
    }
    try {
      const { frame, box, mesh } = drag.data;
      const transform = groundDrag(frame, params(), box, drag.handle, drag.start, geo, event?.shiftKey);
      const committed = edit(() => commitReferenceTransform(ref, mesh, transform), "变换图片", { planetReferenceId: ref.id });
      if (committed && drag.id !== getReferenceSelection()) {
        const anchor = !globeMode() && event && {
          point: projectCoordinate(geo.longitude, geo.latitude, params()),
          scale: map.getBoundingClientRect().width / getView().w,
        };
        selectReference(drag.id);
        if (anchor) {
          const rect = map.getBoundingClientRect();
          const { x, y } = referencePointer(event, rect);
          if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height)
            setView({
              x: anchor.point.x + (rect.width / 2 - x) / anchor.scale,
              y: anchor.point.y + (rect.height / 2 - y) / anchor.scale,
            }, rect.width / anchor.scale);
        }
      }
      if (!committed && drag.preview) refreshReferencePreview();
    } catch (error) {
      notify(error.message);
      if (drag.preview) refreshReferencePreview();
    }
  }
  const referencePointer = (event, rect) => ({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  function refreshReferencePreview() {
    rasterLayerKey = globeLayerKey = "";
    // Reference movement only changes the raster and its selection frame.
    // Keep the atlas vector tiles and editor scene out of the drag loop.
    refreshRasterLayers();
    if (globeMode()) globe?.requestRender();
    else drawFlatReferenceFrame();
  }
  function previewReferenceDrag(geo, event) {
    const drag = referenceDrag;
    if (!drag || !geo || drag.projectId !== getProject().id || !event ||
        Math.hypot(event.clientX - drag.screen.x, event.clientY - drag.screen.y) <= 3) return;
    drag.pending = { geo, shift: event.shiftKey };
    if (referencePreviewFrame !== null) return;
    referencePreviewFrame = requestAnimationFrame(() => {
      referencePreviewFrame = null;
      if (referenceDrag !== drag || drag.projectId !== getProject().id) return;
      const ref = selectedEditableReference(drag.id);
      if (!ref) return;
      try {
        const { frame, box, mesh } = drag.data, { geo, shift } = drag.pending;
        const transform = groundDrag(frame, params(), box, drag.handle, drag.start, geo, shift);
        drag.preview = transformedReference(ref, mesh, transform);
        refreshReferencePreview();
      } catch {
        // Retain the last valid preview outside the geographic chart.
      }
    });
  }
  function pointerGeographic(event) {
    const r = map.getBoundingClientRect(), v = getView();
    return geographicCoordinate({
      x: v.x + (event.clientX - r.left) / r.width * v.w,
      y: v.y + (event.clientY - r.top) / r.height * v.h,
    }, params());
  }
  function pick(q) {
    if (mode === "place") {
      move(q);
    } else if (mode === "crop") {
      if (!first) {
        first = q;
        showPrompt("点选区域的对角", "选择区域对角 · Esc 取消");
      } else {
        placed = selectionBox(first, q, params());
        placed.selectionCorners = [{ ...first }, { ...q }];
        selectionReady = true;
        drawPreview();
        const exporting = toolbar.querySelector('[data-planet=export]').dataset.selecting === 'true';
        showPrompt(exporting ? '确认导出范围' : '确认所选区域',
          exporting ? 'Enter 确认导出区域 · Esc 取消' : 'Enter 保存截取区域 · Esc 取消', true);
      }
    } else if (globeMode()) {
      // GlobeView owns its canvas, so its click never reaches the planar map
      // pointer handler. Keep basemap selection consistent across globe and
      // projected views while leaving edit/crop operations above untouched.
      if (measurementActive()) {
        pickMeasurement(q, geo => globe.projectSurface(geo));
        globe.requestRender();
      } else selectReferenceGeo(q);
    }
  }
  function discardDragCorner() {
    if (mode !== 'crop' || selectionReady) return;
    first = null;
    placed = null;
    preview.hidden = true;
    globe?.setSelection(null);
    showPrompt('点选区域的第一个角', '选择经纬度矩形的第一个角 · Esc 取消');
  }
  for (const name of ["pointerdown", "pointerup", "dblclick"])
    map.addEventListener(
      name,
      (e) => {
        if (
          !isPlanet(getProject()) ||
          globeMode() ||
          mode ||
          ("button" in e && e.button !== 0)
        )
          return;
        if (name === 'pointerdown') {
          if (!beginReferenceDrag(pointerGeographic(e), e)) return;
          map.setPointerCapture(e.pointerId);
        } else if (name === 'pointerup') {
          if (!referenceDrag || e.pointerId !== referenceDrag.pointerId) return;
          const start = referenceDrag.screen;
          finishReferenceDrag(Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3
            ? pointerGeographic(e) : null, e);
        }
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  for (const name of ['pointercancel', 'lostpointercapture']) map.addEventListener(name, e => {
    if (!globeMode() && referenceDrag?.pointerId === e.pointerId) finishReferenceDrag(null);
  }, true);
  map.addEventListener(
    "pointermove",
    (e) => {
      if (referenceDrag?.pointerId === e.pointerId && !globeMode()) {
        previewReferenceDrag(pointerGeographic(e), e);
        e.stopImmediatePropagation();
        return;
      }
      if (!mode && isPlanet(getProject()) && !globeMode() && map.dataset.tool === 'select' && !e.buttons) {
        const handle = flatReferenceFrame && referenceHandleHit(flatReferenceFrame.box,
          referencePointer(e, map.getBoundingClientRect()), 1, flatReferenceFrame.handles);
        map.style.cursor = handle && handle !== 'move' ? referenceCursor(flatReferenceFrame.box, handle, flatReferenceFrame.handles)
          : referenceAt(pointerGeographic(e), { editable: true }) ? 'move' : 'grab';
      }
      if (panDown) {
        const { bounds: r, view: base } = panDown;
        const dx = ((panDown.x - e.clientX) / r.width) * base.w,
          dy = ((panDown.y - e.clientY) / r.height) * base.h;
        setView(
          { x: base.x + dx + base.w / 2, y: base.y + dy + base.h / 2 },
          base.w, { camera: true },
        );
        return;
      }
      if (!mode) return;
      if (mode === 'crop' && interactionDown?.touch && !first &&
          Math.hypot(e.clientX - interactionDown.x, e.clientY - interactionDown.y) > 4) {
        pick(pointerGeographic(interactionDown));
        interactionDown.startedCrop = true;
      }
      const r = map.getBoundingClientRect(),
        v = getView();
      move(
        geographicCoordinate(
          {
            x: v.x + ((e.clientX - r.left) / r.width) * v.w,
            y: v.y + ((e.clientY - r.top) / r.height) * v.h,
          },
          params(),
        ),
      );
    },
    true,
  );
  map.addEventListener(
    "pointerdown",
    (e) => {
      if (!mode) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.button === 1) {
        panDown = { x: e.clientX, y: e.clientY, view: { ...getView() }, bounds: map.getBoundingClientRect() };
        map.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      interactionDown = { x: e.clientX, y: e.clientY, clientX: e.clientX, clientY: e.clientY, touch: e.pointerType === 'touch' && mobile() };
      if (interactionDown.touch) {
        map.setPointerCapture(e.pointerId);
        if (mode === 'place') pick(pointerGeographic(e));
        return;
      }
      if (mode === "place") {
        map.setPointerCapture(e.pointerId);
        return;
      }
      const r = map.getBoundingClientRect(),
        v = getView();
      pick(
        geographicCoordinate(
          {
            x: v.x + ((e.clientX - r.left) / r.width) * v.w,
            y: v.y + ((e.clientY - r.top) / r.height) * v.h,
          },
          params(),
        ),
      );
    },
    true,
  );
  map.addEventListener(
    "pointerup",
    (e) => {
      if (panDown) {
        panDown = null;
        if (map.hasPointerCapture?.(e.pointerId))
          map.releasePointerCapture(e.pointerId);
        return;
      }
      if (!mode || !interactionDown) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const moved =
        Math.hypot(
          e.clientX - interactionDown.x,
          e.clientY - interactionDown.y,
        ) > 4;
      const press = interactionDown;
      interactionDown = null;
      if (press.touch) {
        if (mode === 'crop' && !first && moved) {
          pick(pointerGeographic(press));
        }
        pick(pointerGeographic(e));
        return;
      }
      if (mode === "place" && !moved) {
        const r = map.getBoundingClientRect(),
          v = getView();
        pick(
          geographicCoordinate(
            {
              x: v.x + ((e.clientX - r.left) / r.width) * v.w,
              y: v.y + ((e.clientY - r.top) / r.height) * v.h,
            },
            params(),
          ),
        );
        commitPlacement();
      } else if (mode === "crop" && moved && !selectionReady) {
        const r = map.getBoundingClientRect(),
          v = getView();
        pick(
          geographicCoordinate(
            {
              x: v.x + ((e.clientX - r.left) / r.width) * v.w,
              y: v.y + ((e.clientY - r.top) / r.height) * v.h,
            },
            params(),
          ),
        );
      }
    },
    true,
  );
  map.addEventListener('pointercancel', () => {
    if (interactionDown?.startedCrop) discardDragCorner();
    interactionDown = null;
  }, true);
  map.addEventListener(
    "click",
    (e) => {
      if (mode) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  function finishOperation() {
    if (mode === 'place') return commitPlacement();
    if (mode !== 'crop' || !selectionReady || !placed) return;
    if (toolbar.querySelector('[data-planet=export]').dataset.selecting === 'true') {
      const selection = placed;
      clearOperation();
      try { openMapExport(mercatorSelection(params(), selection)); }
      catch (error) { notify(error.message); }
    } else if (toolbar.querySelector('[data-planet=edit]').dataset.active === 'true') {
      beginEditSession();
    } else commitCrop();
  }
  window.addEventListener('keydown', (e) => {
    if (!mode || document.querySelector('dialog[open]')) return;
    const shortcuts = settings(getProject()).shortcuts;
    if (matchesKey(e, shortcuts.cancel)) clearOperation();
    else if (matchesKey(e, shortcuts.finish)) finishOperation();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".ofmp";
  file.hidden = true;
  viewport.append(file);
  let filePurpose = "import";
  file.onchange = async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    try {
      source = await runProgress("读取平面地图", async (update) => {
        await update(10);
        const p = validateProject(JSON.parse(await selected.text()), { tolerant: true });
        await migrateLegacyEmbeddedImages(p,{materialize:(reference,data)=>{
          const info=reference.svgProjection;return materializeReference({...info.reference,data},info.planet,info.box);
        }});
        if (isPlanet(p)) throw Error("请选择平面地图项目");
        await update(70);
        return p;
      });
      if (filePurpose === "replace") {
        const origin = source.extensions?.planetOrigin;
        if (origin?.atlasProjectId !== getProject().id || !origin.box)
          throw Error("此平面项目不是从当前星球截取的编辑区域");
        const current = params(),
          previous = origin.planet;
        if (
          ["radius", "flattening", "crs", "centralMeridian"].some(
            (key) => current[key] !== previous[key],
          )
        )
          throw Error("星球投影参数已改变，无法将截取区域写回原位置");
        const box = origin.box,
          target = getProject(),
          projection = {
            ...current,
            editorProjection: origin.planet.editorProjection || "mercator",
          };
        let old = planetWindow(target, box, { projection });
        if (target !== getProject()) throw Error("星球项目在写回过程中已切换");
        edit(() => {
          replacePlanetArea(target, source, box, old);
        }, "写回星球局部文件");
        refresh();
        notify("已将截取区域的编辑写回星球");
        clearOperation();
        return;
      }
      const w = Math.min(768, source.extent.width),
        h = Math.max(
          1,
          Math.round((w * source.extent.height) / source.extent.width),
        );
      const scale = Math.min(
        768 / source.extent.width,
        768 / source.extent.height,
      );
      thumbnail = await imageFrom(
        planetVectorSVG(source, {
          scale,
          labels: false,
          visible: planetFeatureVisible,
          featureOpacityOverride: planetFeatureOpacity,
          referenceVisibleOverride: planetReferenceVisible,
          referenceOpacityOverride: planetReferenceOpacity,
          referenceURL: (data, preview) => preview || data,
        }),
      );
      const center = globeMode()
        ? { longitude: globe?.longitude ?? params().longitude, latitude: globe?.latitude ?? params().latitude }
        : geographicCoordinate(
            {
              x: getView().x + getView().w / 2,
              y: getView().y + getView().h / 2,
            },
            params(),
          );
      showForm({
        id: "planetPlacement",
        title: "放置平面地图",
        fields: [
          {
            id: "placementMethod",
            label: "放置方式",
            value: "coordinates",
            options: [
              ["coordinates", "输入经纬度"],
              ["pointer", mobile() ? "在地图上摆放" : "鼠标摆放预览"],
            ],
          },
          {
            id: "anchor",
            label: "定位点",
            value: "center",
            options: [
              ["center", "中心"],
              ["nw", "左上角"],
              ["ne", "右上角"],
              ["sw", "左下角"],
              ["se", "右下角"],
            ],
          },
          {
            id: "longitude",
            label: "经度 / °E",
            type: "number",
            value: center.longitude,
            min: -180,
            max: 180,
            step: "any",
          },
          {
            id: "latitude",
            label: "纬度 / °N",
            type: "number",
            value: center.latitude,
            min: -85.051128,
            max: 90,
            step: "any",
          },
        ],
        apply: (v) => {
          if (Math.abs(Number(v.latitude)) > MAX_LATITUDE)
            prepareProjectionTransfer(
              Number(v.latitude) > 0 ? "north" : "south",
            );
          placed = placementBox(source, params(), v);
          mode = "place";
          if (globe) globe.interaction = "place";
          if (v.placementMethod === "coordinates") commitPlacement();
          else {
            showPrompt('点选地图摆放位置', '移动预览后单击放置 · Enter 确认 · Esc 取消', true);
            drawPreview();
          }
          return true;
        },
      });
    } catch (error) {
      notify("导入失败：" + error.message);
      clearOperation();
    }
  };
  function switchProjection(editorProjection, keepGlobe = false) {
    const current = params(),
      v = { ...getView() },
      center = globeMode()
        ? { longitude: globe.longitude, latitude: globe.latitude }
        : geographicCoordinate({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, current),
      remembered = current.viewports?.[editorProjection],
      next = {
        ...current,
        editorProjection,
        view: keepGlobe ? "globe" : editorProjection,
      };
    // The atlas already stores geographic coordinates. Switching a camera is
    // not a geometry edit and must not serialize its entire undo snapshot.
    reprojectProject(getProject(), next);
    const projected = projectCoordinate(
        center.longitude,
        center.latitude,
        next,
      ),
      target = remembered?.w > 0 ? remembered : null;
    setView(
      target
        ? { x: target.x + target.w / 2, y: target.y + target.h / 2 }
        : projected,
      target?.w || v.w,
      { defer: true },
    );
    onCameraState();
    redraw();
    refresh();
  }
  projectionControl.onchange = () => {
    const projection = projectionControl.value;
    clearOperation();
    if (measurementActive()) resetTool();
    if (projection === 'globe') { if (!globeMode()) toggle(); }
    else if (globeMode() && projection === params().editorProjection) toMap();
    else switchProjection(projection);
  };
  function prepareProjectionTransfer(editorProjection) {
    if (params().editorProjection === editorProjection) return;
    const pendingSource = source,
      pendingThumbnail = thumbnail;
    switchProjection(editorProjection, globeMode());
    source = pendingSource;
    thumbnail = pendingThumbnail;
  }
  toolbar.querySelector("[data-planet=import]").onclick = () => {
    filePurpose = "import";
    openImports();
  };
  toolbar.querySelector("[data-planet=export]").onclick = () => openMapExport();
  toolbar.querySelector("[data-planet=crop]").onclick = () => {
    clearOperation();
    mode = "crop";
    resetTool();
    toolbar.querySelector("[data-planet=edit]").dataset.active = "false";
    showPrompt("点选区域的第一个角", "选择经纬度矩形的第一个角 · Esc 取消");
    if (globe) globe.interaction = "crop";
  };
  toolbar.querySelector("[data-planet=edit]").onclick = () => {
    clearOperation();
    mode = "crop";
    resetTool();
    toolbar.querySelector("[data-planet=edit]").dataset.active = "true";
    showPrompt("点选区域的第一个角", "选择经纬度矩形的第一个角 · Esc 取消");
    if (globe) globe.interaction = "crop";
  };
  toolbar.querySelector("[data-planet=save-edit]").onclick = () =>
    finishEditSession(true);
  toolbar.querySelector("[data-planet=cancel-edit]").onclick = () =>
    finishEditSession(false);
  function openSettings() {
    planetDialog(
      {
        ...params(),
        name: getProject().name,
        display: getProject().extensions.display,
      },
      (v) => {
        edit(() => {
          const p = getProject();
          reprojectProject(p, { ...params(), ...v });
          p.name = v.name;
          p.extensions.display = { ...p.extensions.display, ...v.display };
        });
        globe?.dispose();
        globe = null;
        lastRevision = -1;
        refresh();
        redraw();
      },
    );
  }
  const unpackReference = ([longitude, latitude]) => ({ longitude: longitude / 1e8, latitude: latitude / 1e8 });
  const boundsCoverWholeWorld = ref => ref.geoBounds.east - ref.geoBounds.west >= 359.9;
  function selectedEditableReference(id = getReferenceSelection()) {
    if (!isPlanet(getProject()) || editingLocal() || !id) return null;
    const ref = planetAtlas(getProject()).references[id];
    return ref && planetReferenceVisible(getProject(), ref) && !planetBasemapLocked(getProject(), ref) &&
      !boundsCoverWholeWorld(ref) ? ref : null;
  }
  function geographicReference(ref) {
    if (!ref || boundsCoverWholeWorld(ref)) return null;
    const mesh = referenceGeographicMesh(ref);
    if (!mesh?.length) return null;
    const center = unpackReference(mesh[Math.floor(mesh.length / 2)]);
    const frame = groundFrame(center, params());
    return { mesh, frame, box: rasterTransformFrame(mesh.map(point => frame.forward(unpackReference(point))), ref.id) };
  }
  function referenceGeographicMesh(ref) {
    if (!ref?.geo?.sourceData || ref.groundTransformed) return ref?.geographicMesh;
    if (!geoTiffMeshes.has(ref)) geoTiffMeshes.set(ref, rasterGeographicMesh(ref.geo));
    return geoTiffMeshes.get(ref);
  }
  function drawFlatReferenceFrame(rect, parent) {
    flatReferenceFrame = null;
    const ref = !globeMode() && !mode && selectedEditableReference(referenceDrag?.id || getReferenceSelection());
    const mesh = ref && referenceGeographicMesh(referenceDrag?.preview || ref);
    if (!mesh?.length) {
      flatReferenceOverlay.style.display = 'none';
      flatReferenceOverlay.replaceChildren();
      return;
    }
    const planet = params(), view = getView();
    rect ??= map.getBoundingClientRect();
    parent ??= viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      flatReferenceOverlay.style.display = 'none';
      return;
    }
    const sx = rect.width / view.w, sy = rect.height / view.h;
    const points = projectReferenceMesh(mesh, geo => {
      const point = projectCoordinate(geo.longitude, geo.latitude, planet);
      return { x: (point.x - view.x) * sx, y: (point.y - view.y) * sy };
    }, polarMode(planet) ? 0 : planetExtent(planet).width * sx, rect.width / 2);
    flatReferenceFrame = rasterScreenFrame(points, ref.id);
    Object.assign(flatReferenceOverlay.style, {
      display: 'block', left: `${rect.left - parent.left}px`, top: `${rect.top - parent.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`,
    });
    flatReferenceOverlay.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    flatReferenceOverlay.innerHTML = flatReferenceFrame ? selectionFrameMarkup(flatReferenceFrame.box, 1, flatReferenceFrame) : '';
  }
  function globeReferenceFrame(ref) {
    const mesh = referenceGeographicMesh(ref?.id === referenceDrag?.id ? referenceDrag?.preview || ref : ref);
    if (!mesh?.length || !globe?.frameRect) return null;
    if (!globe.projectSurface(unpackReference(mesh[Math.floor(mesh.length / 2)]))) return null;
    const points = mesh.map(point => globe.projectSurface(unpackReference(point)));
    const visible = points.filter(Boolean);
    return visible.length === points.length ? rasterScreenFrame(points, ref.id)
      : visible.length > 2 ? { box: groundBounds(visible, ref.id) } : null;
  }
  function drawGlobeReferenceFrame() {
    if (globeReferenceOverlay.parentNode !== host) host.append(globeReferenceOverlay);
    const frame = !mode && globeReferenceFrame(selectedEditableReference(referenceDrag?.id || getReferenceSelection()));
    globeReferenceOverlay.innerHTML = frame ? selectionFrameMarkup(frame.box, 1, frame) : '';
  }
  function transformedReference(ref, mesh, transform) {
    const next = mesh.map(point => transform(unpackReference(point)));
    if (next.some(p => !Number.isFinite(p.longitude) || !Number.isFinite(p.latitude)))
      throw Error("无法执行变换");
    const center = next[Math.floor(next.length / 2)].longitude;
    const packed = next.map(p => [Math.round(longitudeNear(p.longitude, center) * 1e8), Math.round(p.latitude * 1e8)]);
    const geoBounds = {
      west: Math.min(...packed.map(p => p[0])) / 1e8, east: Math.max(...packed.map(p => p[0])) / 1e8,
      south: Math.min(...packed.map(p => p[1])) / 1e8, north: Math.max(...packed.map(p => p[1])) / 1e8,
    };
    const moved = { ...ref, geographicMesh: packed, geoBounds, groundTransformed: true };
    if (ref.geographicCutouts?.length) {
      moved.groundSourceMasks = [...(ref.groundSourceMasks || []), { mesh, bounds: ref.geographicCutouts }];
      delete moved.geographicCutouts;
    }
    delete moved.affineFrame;
    return moved;
  }
  function commitReferenceTransform(ref, mesh, transform) {
    if (!selectedEditableReference(ref.id)) return;
    const project = getProject(), atlas = planetAtlas(project);
    const following = atlas.referenceOrder[atlas.referenceOrder.indexOf(ref.id) + 1];
    const moved = transformedReference(ref, mesh, transform);
    insertPlanetReference(project, moved, following);
  }
  function planetReferenceControls(id, host, view) {
    if (!isPlanet(getProject()) || editingLocal()) return null;
    const ref = planetAtlas(getProject()).references[id],
      data = geographicReference(ref);
    if (!data) {
      const note = document.createElement('p');
      note.className = 'transform-note';
      note.textContent = ref && ref.geoBounds.east - ref.geoBounds.west >= 359.9
        ? '覆盖整圈经度的底图无法使用局部变换' : '无法执行变换';
      host.append(note);
      return;
    }
    const proxy = { ...data.box, rotation: 0, shearX: 0, shearY: 0, locked: planetBasemapLocked(getProject(), ref) };
    const proxyProject = { ...getProject(), references: [proxy] };
    return referenceControls(
      proxyProject,
      proxy.id,
      (fn, label) => edit(fn, label, { planetReferenceId: ref.id }),
      () => {},
      () => {},
      host,
      undefined,
      { frame: data.frame, apply: options => commitReferenceTransform(ref, data.mesh, groundTransform(data.frame, params(), options)) },
      view,
    );
  }
  return {
    refresh,
    renameReference(id, value) {
      const project = getProject();
      if (!isPlanet(project) || editingLocal()) return false;
      const atlas = planetAtlas(project);
      const reference = atlas.references[id];
      const name = value.trim();
      if (!reference || !name) return false;
      const source = reference.sourceReferenceId || id;
      // Cropping can leave multiple raster patches under the same sidebar row.
      const references = Object.values(atlas.references).filter(item =>
        (item.sourceReferenceId || item.id) === source && item.name !== name);
      if (!references.length) return true;
      return edit(() => {
        for (const item of references) atlas.references[item.id] = { ...item, name };
      }, '重命名图片', {
        planetReferenceIds: references.map(item => item.id),
        planetReferenceNamesOnly: true,
      });
    },
    refreshReferences({ namesOnly = false } = {}) {
      if (!isPlanet(getProject()) || editingLocal()) return;
      layerDOMKey = "";
      renderPlanetLayers(getProject());
      if (namesOnly) return;
      rasterLayerKey = globeLayerKey = "";
      refreshRasterLayers();
      drawFlatReferenceFrame();
      if (globeMode()) globe?.requestRender();
    },
    restoreCamera(camera) {
      if (camera) {
        Object.assign(params(), camera);
        if (globe) Object.assign(globe, camera);
      }
    },
    materializeLocalSVG(reference, data) {
      const info = reference.svgProjection;
      return materializeReference(
        { ...info.reference, data },
        info.planet,
        info.box,
      );
    },
    // Layer visibility/opacity lives outside the editor geometry revision.
    // Invalidate both atlas compositor paths explicitly so globe patches and
    // flat projected rasters apply the same state immediately.
    invalidateLayers() {
      // Raster alpha, visibility and order are independent of vector tiles.
      rasterLayerKey = globeLayerKey = "";
      refresh();
    },
    importFile(input) {
      const transfer = new DataTransfer();
      transfer.items.add(input);
      file.files = transfer.files;
      return file.onchange();
    },
    toMap,
    touchGlobeMeasurement(event, commit) {
      if (!globe || !globeMode()) return false;
      const point = event && globe.pick(event);
      if (commit && point) pickMeasurement(point, geo => globe.projectSurface(geo));
      else hoverMeasurement(point);
      globe.requestRender();
      return true;
    },
    fit() {
      if (!globeMode()) return false;
      params().zoom = 1;
      if (globe) globe.zoom = 1;
      clearOperation();
      refresh();
      scheduleDetail();
      return true;
    },
    focusReference(id) {
      if (!isPlanet(getProject())) return false;
      const ref = planetAtlas(getProject()).references[id];
      if (!ref) return false;
      const planet = params(),
        a = projectCoordinate(ref.geoBounds.west, ref.geoBounds.north, planet),
        b = projectCoordinate(ref.geoBounds.east, ref.geoBounds.south, planet);
      focusBox({
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(b.x - a.x),
        h: Math.abs(b.y - a.y),
      });
      return true;
    },
    isGlobe: globeMode,
    transformTouchGlobe(before, after) {
      if (!globeMode() || !globe) return false;
      globe.longitude = ((globe.longitude - (after.x - before.x) * 0.25 / globe.zoom + 540) % 360) - 180;
      globe.latitude = Math.max(-89.9, Math.min(89.9, globe.latitude + (after.y - before.y) * 0.25 / globe.zoom));
      globe.zoom = Math.max(0.5, Math.min(50000, globe.zoom * after.distance / before.distance));
      globe.cameraChanged = true;
      globe.requestRender();
      return true;
    },
    globeScaleVisible: () =>
      !globeMode() || Number(globe?.zoom ?? params()?.zoom ?? 1) >= 3,
    isEditing: editingLocal,
    finishEditSession,
    parentProject: () => editSession?.planet,
    canResumeEditSession,
    resumeEditSession,
    checkpointEditSession,
    refreshCamera,
    waitForInitialPaint,
    cursorLabel(q) {
      const local = editingLocal() ? localPlanetCoordinates(getProject()) : null;
      if (!local && !isPlanet(getProject())) return null;
      const geo = local ? local.toGeo(q) : globeMode() ? lastGeo : geographicCoordinate(q, params());
      if (!geo) return null;
      const z = globeMode()
        ? osmZoom(globe?.screenScale(params()) || 1e-5)
        : getZoom?.() || 0;
      const suffix = globeMode()
        ? `Z ${Number(z).toFixed(1)} · 视角高度 ${Math.round(((params()?.radius || 6378137) * 2.6) / Math.max(0.5, globe?.zoom || params()?.zoom || 1))} m`
        : `Z ${Number(z).toFixed(1)}`;
      return `经度 ${geo.longitude.toFixed(4)}° · 纬度 ${geo.latitude.toFixed(4)}° · ${suffix}`;
    },
    isPlacing: () => !!mode,
    cancelOperation: clearOperation,
    settings: openSettings,
    pickExportRegion() {
      toolbar.querySelector('[data-planet=crop]').click();
      toolbar.querySelector('[data-planet=export]').dataset.selecting = 'true';
    },
    mapExportCatalog() {
      const project = getProject(), atlas = planetAtlas(project);
      return { ...project, references: (atlas.referenceOrder || Object.keys(atlas.references))
        .map(id => atlas.references[id]).filter(Boolean) };
    },
    async prepareMapExport({ projection, box }, update) {
      const project = getProject(), subset = planetWindow(project, box, { projection });
      const prepared = await prepareCropReferences(subset, box, update, (ref, area) =>
        materializeReference(planetAtlas(project).references[ref.id], projection, area));
      const result = cropMap(prepared, box);
      result.name = project.name;
      return result;
    },
    importPlanarMap() { filePurpose = 'import'; file.click(); },
    writeBackFile() { filePurpose = 'replace'; file.click(); },
    refreshMeasurement: () => globe?.requestRender(),
    selectReference(id) {
      if (
        !isPlanet(getProject()) ||
        editingLocal() ||
        !planetAtlas(getProject()).references[id]
      )
        return false;
      selectReference(id);
      // Overview sidebars are normally collapsed in planet mode.  Selecting
      // a basemap must immediately open the planet transform inspector; the
      // callback alone only changes selection state and does not run the
      // controller refresh cycle.
      setPlanetReferenceEditing(true);
      return true;
    },
    referenceControls: planetReferenceControls,
    referenceTransformEnabled: () => !!selectedEditableReference(),
    removeReference(id) {
      if (!isPlanet(getProject()) || editingLocal()) return false;
      const ref = planetAtlas(getProject()).references[id];
      if (!ref) return false;
      edit(() => {
        const source = ref.sourceReferenceId || id;
        for (const candidate of Object.values(
          planetAtlas(getProject()).references,
        ))
          if ((candidate.sourceReferenceId || candidate.id) === source)
            removePlanetReference(getProject(), candidate.id);
      }, "删除星球底图");
      if (getReferenceSelection() === id) {
        selectReference(null);
        setPlanetReferenceEditing(false);
      }
      this.invalidateLayers({ keepFlatRaster: false });
      return true;
    },
    toggleReference(id) {
      if (!isPlanet(getProject()) || editingLocal()) return false;
      const ref = planetAtlas(getProject()).references[id];
      if (!ref) return false;
      edit(
        () => {
          ref.visible = ref.visible === false;
        },
        ref.visible === false ? "显示星球底图" : "隐藏星球底图",
      );
      this.invalidateLayers();
      return true;
    },
  };
}
