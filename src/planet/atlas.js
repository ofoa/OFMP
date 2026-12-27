import { createProject, uid } from "../editor/model/model.js";
import { read } from '../editor/entities/tag-keys.js';
import { detachFeature } from '../editor/model/detach.js';
import { freeTag } from '../editor/model/field-schema.js';
import {administrativeBoundaryIds,administrativePlaceId,isAdministrativeRelation,isLegacyAdministrativeRelation} from '../editor/model/administrative-semantics.js';
import {memberId} from '../editor/model/relation-model.js';
import { relationTypeOf } from '../editor/model/relation-catalog.js';
import {mergeProjectLayers} from '../editor/model/project-layers.js';
import {withProjectCatalog} from '../editor/model/project-catalog.js';
import {copyEngineering} from '../editor/model/engineering-storage.js';
import { referencePoint } from "../editor/geometry/reference-transform.js";
import {
  geographicCoordinate,
  projectCoordinate,
  planetExtent,
} from "./coordinates.js";
import { polarMode } from "./polar.js";
import { nodeGeographic } from "./reproject.js";
import { cropMap, importMap, transformFeatureFrame, transferPlatformLayout, matchingMapPlacement, overlappingMapPlacement, savePlacementWorkspace, restorePlacementOrder, placementProjection, placementMatchesProjection, writePlacementLayerStyles } from "./transfer.js";
import { planetRoadScale, transformRoadMetrics } from './road-metrics.js';
import { rasterGeographicBounds, rasterGeographicMesh } from "./geotiff.js";
import { category } from '../editor/model/model.js';
import { geometryVisibleAtZoom } from '../editor/render/tiles.js';
import { withStyleResolutionCache } from '../editor/model/style-resolver.js';
import { osmZoom } from '../editor/state/settings.js';
import { smartMemberParts } from '../smart-roads/model/smart-member.js';
import { relationsInWindow } from '../editor/relation/index.js';
import { windowScatterCoverage, writeScatterCoverage } from './scatter-coverage.js';
import { planetSketchWindow, writePlanetSketchWindow } from '../editor/sketch/storage.js';
import { referenceFamilyId } from '../editor/model/reference-layer.js';

// Planet data is geographic and independent of the SVG editor's metre-sized
// canvas. The editor only materializes a small, disposable projected window.
const QUANTUM = 1e8; // about a millimetre at the equator
const checkedRasterBounds = new WeakSet();
const rasterMeshes = new WeakMap();
const smartMembersByAtlas = new WeakMap();
const projectedRoadMetrics = new WeakMap();
const GRID = 17;
const LEVEL = 6;
const FINE_LEVEL = 12;
const SIDE = 2 ** LEVEL;
const frameFields = ['radius', 'flattening', 'crs', 'editorProjection', 'centralMeridian'];
const referenceFrameMatches = (frame, planet) => frame && frameFields.every(key => frame.projection[key] === planet[key]);
const pack = ({ longitude, latitude }) => [
  Math.round(longitude * QUANTUM),
  Math.round(latitude * QUANTUM),
];
export const unpack = ([longitude, latitude]) => ({
  longitude: longitude / QUANTUM,
  latitude: latitude / QUANTUM,
});
const lonCellAt = (longitude, side) =>
  Math.max(
    0,
    Math.min(
      side - 1,
      Math.floor(
        ((longitude === 180 ? 360 : (((longitude + 180) % 360) + 360) % 360) /
          360) *
          side,
      ),
    ),
  );
const latCellAt = (latitude, side) =>
  Math.max(0, Math.min(side - 1, Math.floor(((latitude + 90) / 180) * side)));
const lonCell = (longitude) => lonCellAt(longitude, SIDE);
const latCell = (latitude) => latCellAt(latitude, SIDE);
const cell = (x, y) => `${x}:${y}`;
const bounds = (points) => {
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  for (const [longitude, latitude] of points) {
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }
  return {
    west: west / QUANTUM,
    east: east / QUANTUM,
    south: south / QUANTUM,
    north: north / QUANTUM,
  };
};
function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
function segmentsIntersect(a, b, c, d) {
  const cross = (p, q, r) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const ab = cross(a, b, c),
    ab2 = cross(a, b, d),
    cd = cross(c, d, a),
    cd2 = cross(c, d, b);
  return (
    (ab === 0 || ab2 === 0 || Math.sign(ab) !== Math.sign(ab2)) &&
    (cd === 0 || cd2 === 0 || Math.sign(cd) !== Math.sign(cd2))
  );
}
function projectedPolygonHit(points, polygon) {
  if (!points.length || !polygon?.length) return false;
  if (points.some((point) => pointInPolygon(point, polygon))) return true;
  const edges = polygon.map((point, i) => [
    point,
    polygon[(i + 1) % polygon.length],
  ]);
  for (let i = 1; i < points.length; i++)
    if (
      edges.some(([a, b]) => segmentsIntersect(points[i - 1], points[i], a, b))
    )
      return true;
  return false;
}
function polygonArea(polygon) {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

export function planetAtlas(project) {
  project.extensions ??= {};
  const atlas = (project.extensions.planetAtlas ??= {
    version: 1,
    coordinateFormat: "lonlat-e8",
    level: LEVEL,
    fineLevel: FINE_LEVEL,
    nodes: {},
    features: {},
    references: {},
    referenceOrder: [],
    tiles: {},
    wide: [],
    fineTiles: {},
    wideFine: [],
    nodeUse: {},
    roadMetricsVersion: 1,
  });
  // Older atlases were keyed by object insertion order.  Materialize that
  // order once so the sidebar and every renderer can share one explicit
  // bottom-map stacking order.
  if (!Array.isArray(atlas.referenceOrder))
    atlas.referenceOrder = Object.keys(atlas.references || {});
  if (!atlas.nodeUse) {
    atlas.nodeUse = {};
    for (const feature of Object.values(atlas.features))
      for (const id of new Set([
        ...feature.nodes,
        ...(feature.holes || []).flat(),
      ]))
        atlas.nodeUse[id] = (atlas.nodeUse[id] || 0) + 1;
  }
  if (!atlas.fineTiles) {
    atlas.fineLevel = FINE_LEVEL;
    atlas.fineTiles = {};
    atlas.wideFine = [];
    for (const feature of Object.values(atlas.features))
      addGrid(
        atlas.fineTiles,
        atlas.wideFine,
        2 ** FINE_LEVEL,
        feature.id,
        feature.geoBounds,
      );
    for (const reference of Object.values(atlas.references))
      addGrid(
        atlas.fineTiles,
        atlas.wideFine,
        2 ** FINE_LEVEL,
        `ref:${reference.id}`,
        reference.geoBounds,
      );
  }
  // Old Mercator preview meshes stopped at ±85°. The source TIFF may reach
  // the poles; window queries must index its geographic source footprint.
  if (!checkedRasterBounds.has(atlas)) {
    checkedRasterBounds.add(atlas);
    for (const reference of Object.values(atlas.references))
      if (reference.geo?.sourceData && !reference.groundTransformed) {
        const next = rasterGeographicBounds(reference.geo);
        if (
          Object.keys(next).some(
            (k) => Math.abs(next[k] - reference.geoBounds[k]) > 1e-7,
          )
        ) {
          removeIndexed(atlas, `ref:${reference.id}`, reference.geoBounds);
          atlas.references[reference.id] = reference;
          reference.geoBounds = next;
          addIndex(atlas, `ref:${reference.id}`, next);
        }
      }
  }
  return atlas;
}

function addGrid(index, wide, side, id, rectangle, fresh = false) {
  const a = lonCellAt(rectangle.west, side),
    b = lonCellAt(rectangle.east, side),
    c = latCellAt(rectangle.south, side),
    d = latCellAt(rectangle.north, side);
  // A wide object is examined on every window query rather than copied into
  // thousands of tile buckets. IDs remain canonical in `features`.
  if (
    (b - a + 1) * (d - c + 1) > 256 ||
    a > b ||
    rectangle.west <= -180 ||
    rectangle.east >= 180
  ) {
    if (fresh || !wide.includes(id)) wide.push(id);
    return;
  }
  for (let y = c; y <= d; y++)
    for (let x = a; x <= b; x++) {
      const entries = (index[cell(x, y)] ??= []);
      if (fresh || !entries.includes(id)) entries.push(id);
    }
}

function addIndex(atlas, id, rectangle, fresh = false) {
  addGrid(atlas.tiles, atlas.wide, SIDE, id, rectangle, fresh);
  addGrid(atlas.fineTiles, atlas.wideFine, 2 ** FINE_LEVEL, id, rectangle, fresh);
}

export function archivePlanetEdits(
  project,
  { projection = project.extensions.planet } = {},
) {
  const atlas = planetAtlas(project),
    planet = projection;
  const archivedNodes = new Set();
  if (project.features.length)
    atlas.geometryRevision = (atlas.geometryRevision || 0) + 1;
  for (const feature of project.features) {
    const previous = atlas.features[feature.id];
    if (previous) removeIndexed(atlas, feature.id, previous.geoBounds);
    const nodeIds = new Set([
      ...feature.nodes,
      ...(feature.holes || []).flat(),
    ]);
    let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity;
    for (const id of nodeIds) {
      if (project.nodes[id] && !archivedNodes.has(id)) {
        archivedNodes.add(id);
        const point = project.nodes[id];
        const geo = nodeGeographic(point, planet);
        // A planar Mercator window may cross the date line using an unwrapped
        // longitude. Canonical atlas nodes always store [-180, 180]; window
        // materialization chooses the nearest world copy again when needed.
        if (geo.longitude < -180 || geo.longitude > 180)
          geo.longitude = ((geo.longitude + 180) % 360 + 360) % 360 - 180;
        atlas.nodes[id] = pack(geo);
        if (point.__ofmpNative) (atlas.nativeNodes ??= {})[id] = point.__ofmpNative;
        else if (atlas.nativeNodes) delete atlas.nativeNodes[id];
        if (Object.keys(point).some(key => !['x', 'y', 'geographic', '__ofmpNative'].includes(key))) {
          const { x, y, geographic, __ofmpNative, ...attributes } = point;
          (atlas.nodeAttributes ??= {})[id] = structuredClone(attributes);
        } else if (atlas.nodeAttributes) delete atlas.nodeAttributes[id];
      }
      const point=atlas.nodes[id];
      if (point) {
        west=Math.min(west,point[0]);east=Math.max(east,point[0]);
        south=Math.min(south,point[1]);north=Math.max(north,point[1]);
      }
    }
    if (west===Infinity) continue;
    // The atlas is a file-shaped store: keep only authored domain values, never
    // the computed `properties` view.
    const record = detachFeature(feature, { shape: 'authored' });
    if (!record.holes?.length) delete record.holes;
    record.geoBounds = {west:west/QUANTUM,east:east/QUANTUM,south:south/QUANTUM,north:north/QUANTUM};
    atlas.features[record.id] = record;
    for (const id of nodeIds)
      atlas.nodeUse[id] = (atlas.nodeUse[id] || 0) + 1;
    addIndex(atlas, record.id, record.geoBounds, true);
  }
  for (const reference of project.references) {
    const previous = atlas.references[reference.id];
    if (previous)
      removeIndexed(atlas, `ref:${reference.id}`, previous.geoBounds);
    const coordinates = reference.groundTransformed && reference.projectionMesh
      ? reference.projectionMesh.points.map(point => pack(nodeGeographic(point, planet))) : [];
    if (!coordinates.length) for (let y = 0; y < GRID; y++)
      for (let x = 0; x < GRID; x++) {
        const point = referencePoint(
          reference,
          (x / (GRID - 1) - 0.5) * reference.width,
          (y / (GRID - 1) - 0.5) * reference.height,
        );
        coordinates.push(pack(geographicCoordinate(point, planet)));
      }
    const id = `ref:${reference.id}`;
    const record = {
      ...structuredClone(reference),
      sourceReferenceId: reference.sourceReferenceId || reference.id,
      geographicMesh: coordinates,
      geoBounds: reference.geo?.sourceData && !reference.groundTransformed
        ? rasterGeographicBounds(reference.geo)
        : bounds(coordinates),
    };
    if (!reference.geo && !reference.groundTransformed && !reference.projectionMesh && !reference.geographicCutouts?.length) {
      const projection = Object.fromEntries(frameFields.map(key => [key, planet[key]]));
      const transform = Object.fromEntries(['x', 'y', 'width', 'height', 'rotation', 'shearX', 'shearY', 'flipX', 'flipY']
        .filter(key => Object.hasOwn(reference, key)).map(key => [key, reference[key]]));
      record.affineFrame = { projection, transform };
    }
    for (const key of [
      "x",
      "y",
      "width",
      "height",
      "rotation",
      "shearX",
      "shearY",
      "projectionMesh",
      "projectionSource",
      "svgRetainedSources",
      "planetReference",
    ])
      delete record[key];
    atlas.references[reference.id] = record;
    if (!atlas.referenceOrder.includes(reference.id))
      atlas.referenceOrder.push(reference.id);
    addIndex(atlas, id, record.geoBounds);
  }
  atlas.referenceOrder = atlas.referenceOrder.filter(
    (id) => atlas.references[id],
  );
  project.features = [];
  project.nodes = {};
  project.references = [];
  return atlas;
}

function materializationSignature(value) {
  const text = value || "";
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${hash >>> 0}`;
}

function referenceMaterializationGeometry(reference) {
  return Object.fromEntries([
    ["x", Number(reference.x) || 0],
    ["y", Number(reference.y) || 0],
    ["width", Number(reference.width) || 0],
    ["height", Number(reference.height) || 0],
    ["rotation", Number(reference.rotation) || 0],
    ["shearX", Number(reference.shearX) || 0],
    ["shearY", Number(reference.shearY) || 0],
    ["flipX", !!reference.flipX],
    ["flipY", !!reference.flipY],
    ["groundTransformed", !!reference.groundTransformed],
  ]);
}

export function referenceMaterialization(reference) {
  return {
    sourceReferenceId: reference.sourceReferenceId || reference.id,
    dataSignature: materializationSignature(reference.data),
    previewDataSignature: materializationSignature(reference.previewData),
    clipSignature: JSON.stringify([reference.crop || null, reference.clipPolygon || null]),
    geometry: referenceMaterializationGeometry(reference),
  };
}

function materializationUnchanged(reference, baseline) {
  if (!baseline) return false;
  const dataSignature =
      baseline.dataSignature ?? materializationSignature(baseline.data),
    previewDataSignature =
      baseline.previewDataSignature ??
      materializationSignature(baseline.previewData),
    geometry = baseline.geometry || {},
    current = referenceMaterializationGeometry(reference);
  return (
    materializationSignature(reference.data) === dataSignature &&
    materializationSignature(reference.previewData) === previewDataSignature &&
    (!Object.hasOwn(baseline, 'clipSignature') || baseline.clipSignature ===
      JSON.stringify([reference.crop || null, reference.clipPolygon || null])) &&
    Object.keys(current).every((key) =>
      typeof current[key] === "boolean"
        ? current[key] === !!geometry[key]
        : Math.abs(current[key] - (Number(geometry[key]) || 0)) <= 1e-6,
    )
  );
}

function canonicalReference(original, local, baseline) {
  const replacement = structuredClone(original),
    ignored = new Set([
      "id",
      "sourceReferenceId",
      "data",
      "previewData",
      "rasterData",
      "rasterSource",
      "x",
      "y",
      "width",
      "height",
      "rotation",
      "shearX",
      "shearY",
      "flipX",
      "flipY",
      "crop",
      "clipPolygon",
      "projectionMesh",
      "projectionSource",
      "geographicMesh",
      "groundTransformed",
      "groundSourceMasks",
      "geographicCutouts",
      "geoBounds",
      "svgProjection",
      "svgSignature",
      "svgRetainedSources",
      "planetReference",
    ]);
  if (baseline.whole === false) ignored.add("svgMarkup");
  const defaults = { opacity: 1, visible: true, locked: false };
  for (const [key, value] of Object.entries(local))
    if (
      !ignored.has(key) &&
      !(original[key] === undefined && value === defaults[key])
    )
      replacement[key] = structuredClone(value);
  replacement.id = original.id;
  replacement.sourceReferenceId = original.sourceReferenceId || original.id;
  return replacement;
}

function writeReferenceOrder(atlas, originalOrder, editedIds, overlays = new Map()) {
  const familyOf = id => referenceFamilyId(atlas.references[overlays.get(id) || id]);
  const order = originalOrder.filter(id => atlas.references[id]), present = new Set(order);
  for (const id of Object.keys(atlas.references)) {
    if (present.has(id)) continue;
    const at = order.findIndex(key => familyOf(key) === familyOf(id));
    order.splice(at === -1 ? order.length : at, 0, id);
  }
  const desired = [...new Set(editedIds.filter(id => atlas.references[id]).map(familyOf))];
  const groups = new Map(desired.map(id => [id, []]));
  const current = new Set();
  for (const id of order) {
    const family = familyOf(id);
    if (!groups.has(family)) continue;
    current.add(family);
    groups.get(family).push(id);
  }
  if ([...current].every((family, index) => family === desired[index])) {
    atlas.referenceOrder = order;
    return;
  }
  // Use only the edited families' slots so references outside the window
  // retain their relative position. A cropped patch travels with its source.
  const replaced = new Set();
  let index = 0;
  atlas.referenceOrder = order.flatMap(id => {
    const family = familyOf(id);
    if (!groups.has(family)) return [id];
    if (replaced.has(family)) return [];
    replaced.add(family);
    return groups.get(desired[index++]);
  });
}

export function insertPlanetReference(project,reference,beforeId=null){
  const atlas=planetAtlas(project),previous=atlas.references[reference.id];
  if(!reference.id||!reference.geoBounds)throw Error('底图缺少地理范围，无法建立索引');
  if(previous)removeIndexed(atlas,'ref:'+reference.id,previous.geoBounds);
  atlas.references[reference.id]=reference;addIndex(atlas,'ref:'+reference.id,reference.geoBounds);
  atlas.referenceOrder=atlas.referenceOrder.filter(id=>id!==reference.id);
  const at=atlas.referenceOrder.indexOf(beforeId);atlas.referenceOrder.splice(at<0?atlas.referenceOrder.length:at,0,reference.id);
}

// Remove one canonical basemap record and all of its spatial index entries.
// Planet layer controls use this instead of deleting the object directly so a
// later window query cannot resurrect a deleted image from a stale tile.
export function removePlanetReference(project, id) {
  const atlas = planetAtlas(project),
    record = atlas.references[id];
  if (!record) return false;
  removeIndexed(atlas, `ref:${id}`, record.geoBounds);
  for (const feature of Object.values(atlas.features))
    if (feature.extensions?.svgSource?.refId === id)
      removeIndexed(atlas, feature.id, feature.geoBounds);
  atlas.referenceOrder = (atlas.referenceOrder || []).filter(
    (key) => key !== id,
  );
  return true;
}

function queryIds(atlas, planet, box, selectBucket = ids => ids) {
  if (polarMode(planet)) {
    // Longitude is discontinuous at the pole. A rectangular polar window can
    // cross every meridian, so a two-corner geographic query loses tiles.
    // Its farthest point from the pole gives a conservative latitude band.
    const side = planetExtent(planet).width,
      center = side / 2,
      radius = Math.max(
        ...[box.x, box.x + box.w].flatMap((x) =>
          [box.y, box.y + box.h].map((y) => Math.hypot(x - center, y - center)),
        ),
      );
    const latitude = Math.max(
        -90,
        90 - ((radius / planet.radius) * 180) / Math.PI,
      ),
      north = planet.editorProjection === "north";
    const ids = new Set(selectBucket(atlas.wide));
    for (const [tile, values] of Object.entries(atlas.tiles)) {
      const row = Number(tile.slice(tile.indexOf(":") + 1));
      if (
        north
          ? ((row + 1) * 180) / SIDE - 90 < latitude
          : (row * 180) / SIDE - 90 > -latitude
      )
        continue;
      for (const id of selectBucket(values)) ids.add(id);
    }
    return ids;
  }
  const from = geographicCoordinate({ x: box.x, y: box.y + box.h }, planet),
    to = geographicCoordinate({ x: box.x + box.w, y: box.y }, planet),
    west = Math.min(from.longitude, to.longitude),
    east = Math.max(from.longitude, to.longitude),
    south =
      box.y + box.h >= planetExtent(planet).height - 1e-6
        ? -90
        : Math.min(from.latitude, to.latitude),
    north = box.y <= 1e-6 ? 90 : Math.max(from.latitude, to.latitude);
  return geographicIds(atlas, { west, east, south, north }, selectBucket);
}

function geographicIds(atlas, { west, east, south, north }, selectBucket, useFine) {
  const fine = useFine ?? (east - west < 1 && north - south < 1),
    side = fine ? 2 ** FINE_LEVEL : SIDE,
    index = fine ? atlas.fineTiles : atlas.tiles,
    ids = new Set(selectBucket(fine ? atlas.wideFine : atlas.wide));
  for (
    let world = Math.floor((west + 180) / 360);
    world <= Math.floor((east + 180) / 360);
    world++
  ) {
    const left = Math.max(west, world * 360 - 180),
      right = Math.min(east, world * 360 + 180);
    const a = lonCellAt(left - world * 360, side),
      b = lonCellAt(right - world * 360, side);
    for (let y = latCellAt(south, side); y <= latCellAt(north, side); y++)
      for (let x = Math.min(a, b); x <= Math.max(a, b); x++)
        for (const id of selectBucket(index[cell(x, y)] || emptyIds)) ids.add(id);
  }
  return ids;
}
const emptyIds = [];
const renderBuckets = new WeakMap();

function includeSmartRoadContext(atlas, seeds) {
  const isMember = ext => ext?.smartPart || ext?.additionalSmartParts?.length || ext?.detachedFrom;
  if (![...seeds].some(id => {
    const ext = atlas.features[id].extensions;
    return ext?.smartRoad?.enabled || ext?.smartEndTargets || isMember(ext);
  })) return;
  let index = smartMembersByAtlas.get(atlas);
  const revision = atlas.geometryRevision || 0;
  if (index?.revision !== revision) {
    const byParent = new Map();
    for (const id in atlas.features) {
      const feature = atlas.features[id];
      if (!isMember(feature.extensions)) continue;
      for (const { parent } of smartMemberParts(feature)) {
        if (!byParent.has(parent)) byParent.set(parent, []);
        byParent.get(parent).push(feature.id);
      }
    }
    index = { revision, byParent };
    smartMembersByAtlas.set(atlas, index);
  }
  // An endpoint can reference a joined member outside the window. That
  // member can in turn depend on several sources, whose other members must
  // be present if a local edit reflows or deletes a source.
  const queue = [...seeds];
  const include = id => {
    if (!id || seeds.has(id) || !atlas.features[id]) return;
    seeds.add(id);
    queue.push(id);
  };
  for (const id of queue) {
    const feature = atlas.features[id];
    if (isMember(feature.extensions))
      for (const part of smartMemberParts(feature)) include(part.parent);
    for (const member of index.byParent.get(id) || []) include(member);
    for (const target of Object.values(feature.extensions?.smartEndTargets || {}))
      include(target.targetId);
  }
}

export function planetWindow(
  project,
  box,
  {
    local = false,
    projection = null,
    minimumSize = 0,
    includeReferences = true,
    detached = false,
    includeScatter = local && detached,
    candidateIds = null,
    projectedNodes = null,
  } = {},
) {
  const atlas = planetAtlas(project),
    planet = projection || project.extensions.planet,
    window = {
      ...project,
      id: uid(),
      nodes: {},
      features: [],
      references: [],
      relations: [],
      extensions: {},
      coordinateSystem: { type: "local", unit: "m" },
    };
  const placement = local && detached ? matchingMapPlacement(project, planet, box) : null;
  const editing = local && detached;
  const workspaceFrame = placement || (editing && overlappingMapPlacement(project, planet, box));
  const workspaceScale = workspaceFrame?.scale || 1;
  const scale = 1 / workspaceScale;
  // A polar overview is a square window around a pole.  Its corners can
  // cover a large part of every longitude while still missing the atlas
  // tiles that contain a global raster reference (the tile query is based on
  // latitude bands and is intentionally conservative for local edits). Once
  // the window covers at least half of the polar disk, include all indexed
  // objects explicitly; close-up polar windows keep the normal spatial query.
  const polarSide = planetExtent(planet).width,
    polarOverview =
      polarMode(planet) && Math.min(box.w, box.h) >= polarSide * 0.5,
    ids = candidateIds ? new Set(candidateIds) : polarOverview
      ? new Set([
          ...Object.keys(atlas.features),
          ...Object.keys(atlas.references).map((id) => `ref:${id}`),
        ])
      : queryIds(atlas, planet, { ...box, x: box.x - 0.01, y: box.y - 0.01, w: box.w + 0.02, h: box.h + 0.02 }),
    worldWidth = planetExtent(planet).width;
  // A materialised smart-road member is a real selectable feature, but its
  // source centreline may sit just outside a tight geographic window.  Always
  // materialise that source alongside the member so local editing never
  // silently turns the member into an orphan ordinary road.
  const supportingParents = new Set();
  const hasSupport = id => atlas.features[id] && (!candidateIds || ids.has(id));
  for (const id of editing ? [] : [...ids]) {
    if (String(id).startsWith('ref:')) continue;
    const ext = atlas.features[id]?.extensions;
    for (const part of [ext?.smartPart, ...(ext?.additionalSmartParts || [])])
      if (part?.parent && hasSupport(part.parent)) supportingParents.add(part.parent);
    for (const end of Object.values(ext?.smartEndTargets || {}))
      if (end.targetId && hasSupport(end.targetId)) supportingParents.add(end.targetId);
  }
  for (const id of supportingParents) ids.add(id);
  window.name = project.name;
  window.styles = scale === 1 ? project.styles : structuredClone(project.styles);
  window.defaults = project.defaults;
  window.extent = local
    ? { width: box.w * scale, height: box.h * scale }
    : planetExtent(planet);
  window.extensions.display = scale === 1 ? project.extensions.display : structuredClone(project.extensions.display);
  window.extensions.styleTheme = project.extensions.styleTheme;
  window.extensions.stylePolicies = project.extensions.stylePolicies;
  if(project.extensions.customLayers)window.extensions.customLayers=project.extensions.customLayers;
  if (project.extensions.layers)
    window.extensions.layers = project.extensions.layers;
  if (editing && project.extensions.terrainSources)
    window.extensions.terrainSources = project.extensions.terrainSources.slice();
  if (placement) {
    Object.assign(window.extensions, structuredClone(placement.workspaceState || {}));
  }
  if (workspaceFrame) window.extensions.planetWorkspaceScale = workspaceScale;
  if (editing) window.extensions.sketchBitmaps = planetSketchWindow(project, planet, box, workspaceScale) || {};
  if (scale !== 1) for (const [id, style] of Object.entries(window.styles))
    transformFeatureFrame({ style, styleRanges: window.extensions.display?.styleRanges?.[id] }, scale);
  if (includeScatter) {
    const scatter = windowScatterCoverage(project, planet, box, local ? scale : 0);
    if (scatter) window.extensions.facilityScatter = scatter;
    else delete window.extensions.facilityScatter;
  }
  if (!local) {
    window.coordinateSystem = project.coordinateSystem;
    window.extensions.planet = { ...planet };
    if (includeReferences && project.extensions.planetPlacements) {
      window.extensions.planetPlacements = project.extensions.planetPlacements;
      window.extensions.planetWorkspaceParent = project.id;
      if (atlas.nativeNodes) window.extensions.planetNativeNodes = atlas.nativeNodes;
    }
  }
  const nativeFrames = atlas.nativeNodes ? new Map((project.extensions.planetPlacements || [])
    .filter(frame => frame.id && frame.radius)
    .map(frame => [frame.id, { frame,
      sourceProjection: placementMatchesProjection(frame, planet) ? null : placementProjection(frame),
    }])) : null;
  const wraps = !polarMode(planet), midpoint = box.x + box.w / 2;
  const localPoint = point => {
    const dx = wraps ? Math.round((midpoint - point.x) / worldWidth) * worldWidth : 0;
    return { x: (point.x + dx - box.x) * scale, y: (point.y - box.y) * scale };
  };
  const place = (packed, id) => {
    const cached = local && projectedNodes?.get(id);
    if (cached) return localPoint(cached);
    const native = nativeFrames && atlas.nativeNodes[id];
    const nativeFrame = native && nativeFrames.get(native[0]);
    const frame = nativeFrame?.frame;
    if (local && frame && frame.id === placement?.id) return { x: native[1], y: native[2] };
    let { longitude, latitude } = unpack(packed);
    let point;
    if (frame) {
      const original = { x: frame.x + native[1] * frame.scale, y: frame.y + native[2] * frame.scale };
      if (nativeFrame.sourceProjection) ({ longitude, latitude } = geographicCoordinate(original, nativeFrame.sourceProjection));
      else point = original;
    }
    point ??= projectCoordinate(longitude, latitude, planet);
    if (local) {
      projectedNodes?.set(id, point);
      return localPoint(point);
    }
    // Choose the nearest copy across the date line for wrapped windows.
    if (wraps) point.x += Math.round((midpoint - point.x) / worldWidth) * worldWidth;
    return { ...point, geographic: { longitude, latitude, ...point } };
  };
  const materializeNode = id => {
    const point = place(atlas.nodes[id], id);
    const attributes = atlas.nodeAttributes?.[id];
    return attributes ? Object.assign(structuredClone(attributes), point) : point;
  };
  const polarWindowNorth = planet.editorProjection === "north",
    polarWindowEdge = polarMode(planet)
      ? (() => {
          const center = planetExtent(planet).width / 2;
          let farthest = 0;
          for (const x of [box.x, box.x + box.w])
            for (const y of [box.y, box.y + box.h])
              farthest = Math.max(farthest, Math.hypot(x - center, y - center));
          return Math.max(
            -90,
            90 - ((farthest / planet.radius) * 180) / Math.PI,
          );
        })()
      : null;
  const overlaps = (rectangle) => {
    if (polarWindowEdge !== null)
      return polarWindowNorth
        ? rectangle.north >= polarWindowEdge
        : rectangle.south <= -polarWindowEdge;
    const a = projectCoordinate(rectangle.west, rectangle.north, planet),
      b = projectCoordinate(rectangle.east, rectangle.south, planet),
      mid =
        (a.x + b.x) / 2 +
        Math.round((box.x + box.w / 2 - (a.x + b.x) / 2) / worldWidth) *
          worldWidth;
    return (
      mid + (b.x - a.x) / 2 >= box.x - 0.01 &&
      mid - (b.x - a.x) / 2 <= box.x + box.w + 0.01 &&
      b.y >= box.y - 0.01 &&
      a.y <= box.y + box.h + 0.01
    );
  };
  const largeEnough = (rectangle) =>
    !minimumSize ||
    Math.max(
      ((rectangle.east - rectangle.west) / 360) * worldWidth,
      Math.abs(
        projectCoordinate(0, rectangle.north, planet).y -
          projectCoordinate(0, rectangle.south, planet).y,
      ),
    ) >= minimumSize;
  const administrativeContext=new Set();
  // Boundary labels need their place and complete relation geometry even
  // when the place itself is outside the visible window. Only administrative
  // cohorts are added; ordinary data retains the spatial query above.
  const initial=new Set(ids);
  const multipolygonContext=new Set();
  for(const relation of project.relations||[]){
    if(relationTypeOf(relation)!=='multipolygon')continue;
    const members=(relation.members||[]).filter(member=>member.type==='way').map(memberId);
    if(!members.some(id=>initial.has(id)))continue;
    for(const id of members){multipolygonContext.add(id);ids.add(id);}
  }
  const administrativePlaces=new Set();
  for(const r of project.relations||[]){
    if(!isAdministrativeRelation(r))continue;
    const placeId=administrativePlaceId(r);
    if(!placeId)continue;
    if(initial.has(placeId)||administrativeBoundaryIds(r).some(id=>initial.has(id)))
      administrativePlaces.add(placeId);
  }
  for(const r of project.relations||[]){
    if(!isAdministrativeRelation(r))continue;
    const placeId=administrativePlaceId(r);
    if(!administrativePlaces.has(placeId))continue;
    administrativeContext.add(placeId);
    for(const id of administrativeBoundaryIds(r))administrativeContext.add(id);
  }
  for(const id of administrativeContext)ids.add(id);
  const featureIds = new Set();
  for (const id of ids) {
    if (id.startsWith("ref:")) continue;
    const record = atlas.features[id];
    if (
      !record ||
      (!administrativeContext.has(id) && !multipolygonContext.has(id) && !supportingParents.has(id) && !polarOverview &&
        ((record.geometry !== "point" && !largeEnough(record.geoBounds)) ||
          !overlaps(record.geoBounds)))
    )
      continue;
    if (
      box.polarPolygon?.length >= 3 &&
      box.w > 1e-6 &&
      box.h > 1e-6 &&
      polygonArea(box.polarPolygon) > 1e-3
    ) {
      const points = [...record.nodes, ...(record.holes || []).flat()]
        .map((nodeId) => atlas.nodes[nodeId])
        .filter(Boolean)
        .map(([longitude, latitude]) =>
          projectCoordinate(longitude / QUANTUM, latitude / QUANTUM, planet),
        );
      if (!projectedPolygonHit(points, box.polarPolygon)) continue;
    }
    featureIds.add(id);
  }
  if (editing) includeSmartRoadContext(atlas, featureIds);
  for (const id of featureIds) {
    const record = atlas.features[id];
    const roadScale = planetRoadScale(record) / workspaceScale;
    const needsLocalFrame = local && ['smartPart', 'additionalSmartParts', 'detachedFrom', 'smartEndTargets', 'circle', 'railwayAlignment',
      'railwayTurnout', 'stationRailSegments', 'stationRailProfile', 'railwayPlatform'].some(key => record.extensions?.[key]);
    let source = record;
    if (!local && roadScale !== 1) {
      source = projectedRoadMetrics.get(record);
      if (!source) {
        source = structuredClone(record);
        transformRoadMetrics(source, roadScale);
        projectedRoadMetrics.set(record, source);
      }
    }
    const feature = detached || needsLocalFrame || local && roadScale !== scale ? structuredClone(source) : { ...source };
    delete feature.geoBounds;
    if (local && (needsLocalFrame || scale !== 1 || roadScale !== 1))
      transformFeatureFrame(feature, scale, -box.x * scale, -box.y * scale, roadScale);
    if (editing && roadScale === 1 && feature.extensions?.planetRoadScale)
      delete feature.extensions.planetRoadScale;
    window.features.push(feature);
    for (const nodeId of [...feature.nodes, ...(feature.holes || []).flat()])
      if (!window.nodes[nodeId] && atlas.nodes[nodeId])
        window.nodes[nodeId] = materializeNode(nodeId);
  }
  if (local && detached) {
    // Editing one sampled subpath materializes its whole SVG source element.
    // Keep its other subpaths available even outside this working window;
    // otherwise refreshing the SVG can duplicate or discard those paths.
    const sourceKey = source => JSON.stringify([source.refId,source.key]),
      cohorts = new Set(window.features.filter(f=>f.extensions?.svgSource)
        .map(f=>sourceKey(f.extensions.svgSource))),
      loaded = new Set(window.features.map(f=>f.id));
    if (cohorts.size) for (const record of Object.values(atlas.features)) {
      const source = record.extensions?.svgSource;
      if (!source || loaded.has(record.id) || !cohorts.has(sourceKey(source))) continue;
      const feature = structuredClone(record);
      delete feature.geoBounds;
      window.features.push(feature);
      for (const id of [...feature.nodes,...(feature.holes||[]).flat()])
        if (!window.nodes[id] && atlas.nodes[id])
          window.nodes[id] = materializeNode(id);
    }
  }
  for (const id of ids) {
    if (!includeReferences) break;
    if (!id.startsWith("ref:")) continue;
    const record = atlas.references[id.slice(4)];
    if (
      !record ||
      (!polarOverview &&
        (!largeEnough(record.geoBounds) || !overlaps(record.geoBounds)))
    )
      continue;
    if (
      box.polarPolygon?.length >= 3 &&
      box.w > 1e-6 &&
      box.h > 1e-6 &&
      polygonArea(box.polarPolygon) > 1e-3
    ) {
      const points = record.geographicMesh.map(([longitude, latitude]) =>
        projectCoordinate(longitude / QUANTUM, latitude / QUANTUM, planet),
      );
      if (!projectedPolygonHit(points, box.polarPolygon)) continue;
    }
    let mesh = record.geographicMesh;
    if (record.geo?.sourceData && !record.groundTransformed) {
      if (!rasterMeshes.has(record.geo)) rasterMeshes.set(record.geo, rasterGeographicMesh(record.geo));
      mesh = rasterMeshes.get(record.geo);
    }
    const points = mesh.map(place),
      x = Math.min(...points.map((point) => point.x)),
      y = Math.min(...points.map((point) => point.y)),
      width = Math.max(...points.map((point) => point.x)) - x,
      height = Math.max(...points.map((point) => point.y)) - y;
    const ref = {
      ...record,
      x,
      y,
      width,
      height,
      opacity: record.opacity ?? 1,
      projectionMesh: { points, subdivisions: Math.round(Math.sqrt(points.length)) - 1, x, y, width, height },
    };
    if (referenceFrameMatches(record.affineFrame, planet) && !record.geographicCutouts?.length) {
      const frame = record.affineFrame.transform;
      const referenceX = polarMode(planet) ? frame.x :
        frame.x + Math.round((box.x + box.w / 2 - frame.x - frame.width / 2) / worldWidth) * worldWidth;
      Object.assign(ref, frame, { x: (referenceX - (local ? box.x : 0)) * scale,
        y: (frame.y - (local ? box.y : 0)) * scale, width: frame.width * scale, height: frame.height * scale });
      if (record.clipPolygon) ref.clipPolygon = record.clipPolygon.map(point => ({
        ...point, x: (point.x + referenceX - frame.x - (local ? box.x : 0)) * scale,
        y: (point.y - (local ? box.y : 0)) * scale,
      }));
      delete ref.projectionMesh;
    }
    delete ref.affineFrame;
    delete ref.geographicMesh;
    delete ref.geoBounds;
    window.references.push(ref);
  }
  const order = new Map(
    (atlas.referenceOrder || Object.keys(atlas.references)).map((id, index) => [
      id,
      index,
    ]),
  );
  // Sidebar order is top first; the painter consumes bottom to top.
  window.references.sort(
    (a, b) =>
      (order.get(b.id) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(a.id) ?? Number.MAX_SAFE_INTEGER),
  );
  if (local && detached && window.references.length) {
    // A planet's image and SVG basemaps share one group. Its local patches
    // inherit the canonical family's controls, while working edits must own
    // their layer metadata rather than mutating the outer workspace.
    const layers = structuredClone(project.extensions.layers || {}),
      hidden = new Set(layers.hidden || []),locked = new Set(layers.locked || []);
    layers.opacity ??= {};
    for (const reference of window.references) {
      reference.planetReference = true;
      const own = 'reference:'+reference.id,
        source = 'reference:'+(reference.sourceReferenceId || reference.id);
      if (!Object.hasOwn(layers.opacity,own) && Object.hasOwn(layers.opacity,source))
        layers.opacity[own] = layers.opacity[source];
      if (hidden.has(source)) hidden.add(own);
      if (locked.has(source)) locked.add(own);
    }
    layers.hidden = [...hidden];layers.locked = [...locked];
    window.extensions.layers = layers;
  }
  const available=new Set(window.features.map(f=>f.id));
  if ((local && detached || includeReferences) && project.extensions.platformLayout)
    transferPlatformLayout(project, window, new Map([...available].map(id => [id, id])), new Map(),
      { x: local ? -box.x * scale : 0, y: local ? -box.y * scale : 0, scale });
  window.relations=relationsInWindow(project, available, { detached });
  if (local || detached || includeReferences) window.extensions.lineOverlaps = (project.extensions.lineOverlaps || [])
    .filter(r => available.has(r.above) && available.has(r.below)).map(r => ({ ...r }));
  if (local) {
    // A boundary included as context for one place can also belong to a
    // second place outside the window. Keep that membership out of the UI
    // but do not let local topology maintenance discard it.
    const external = (project.relations || []).filter(r =>
      r.type === ADMIN_RELATION && available.has(r.b) && !available.has(r.a));
    window.extensions.administrativeOrigin = {
      featureIds: [...available], relationIds: window.relations.map(r => r.id),
      external: structuredClone(external),
    };
  }
  if(local||detached)copyEngineering(project,window,local?{x:-box.x*scale,y:-box.y*scale,scale,projection:planet}:{projection:planet});
  else if(project.extensions.engineeringGuides){
    // Disposable display windows only read these records; copying every
    // transition sample on every camera frame would add needless drag work.
    window.extensions.engineeringGuides=project.extensions.engineeringGuides;
    window.extensions.engineeringRouteIndex=project.extensions.engineeringRouteIndex;
    window.extensions.engineeringProjection=project.extensions.engineeringProjection||project.extensions.planet;
  }
  if(local&&window.extensions.engineeringGuides)window.extensions.engineeringOrigin={
    projectId:project.id,
    projection:structuredClone(planet),
    guideIds:Object.fromEntries(['road','rail'].map(scope=>[scope,(project.extensions.engineeringGuides[scope]||[]).map(g=>g.id)])),
    baseline:structuredClone(window.extensions.engineeringGuides),
  };
  if (placement) {
    for (const [id, point] of Object.entries(placement.unownedNodes || {}))
      window.nodes[id] ??= structuredClone(point);
    restorePlacementOrder(window.features, placement);
  }
  return window;
}

// A rectangle away from the pole subtends one continuous angle interval.
// Unwrap around its centre, not the map seam. Radial extrema can occur on
// edges, so corner latitudes alone are insufficient.
function polarRenderWindow(planet, box) {
  const center = planetExtent(planet).width / 2;
  const x = box.x - center, y = box.y - center;
  const near = Math.hypot(Math.max(0, x, -x - box.w), Math.max(0, y, -y - box.h));
  const far = Math.hypot(Math.max(Math.abs(x), Math.abs(x + box.w)),
    Math.max(Math.abs(y), Math.abs(y + box.h)));
  const degrees = 180 / (Math.PI * planet.radius);
  const mid = geographicCoordinate({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, planet).longitude;
  const unwrap = lon => lon + 360 * Math.round((mid - lon) / 360);
  const angles = [box.x, box.x + box.w].flatMap(x =>
    [box.y, box.y + box.h].map(y => unwrap(geographicCoordinate({ x, y }, planet).longitude)));
  const west = near < 0.01 ? -180 : Math.min(...angles) - 1e-7;
  const east = near < 0.01 ? 180 : Math.max(...angles) + 1e-7;
  const northPole = planet.editorProjection === 'north';
  const maxRadius = far * degrees + 1e-7;
  // Straight chords can run closer to the pole than either endpoint.
  // Every non-wide fine-grid record spans at most 256 longitude cells.
  const fine = east - west < 2 && (far - near) * degrees < 2;
  const upper = fine ? Math.min(180, maxRadius / Math.cos(256 * Math.PI / 2 ** FINE_LEVEL)) : 180;
  const lower = Math.max(0, near * degrees - 1e-7);
  const bounds = { west: fine ? west : -180, east: fine ? east : 180,
    south: northPole ? 90 - upper : lower - 90,
    north: northPole ? 90 - lower : upper - 90 };
  return { fine, bounds, intersects(rect) {
    const span = rect.east - rect.west;
    if (span < 0 || span >= 180) return true;
    const nearest = northPole ? 90 - rect.north : 90 + rect.south;
    const farthest = northPole ? 90 - rect.south : 90 + rect.north;
    if (farthest < near * degrees - 1e-7 ||
        nearest * Math.cos(span * Math.PI / 360) > maxRadius) return false;
    if (east - west >= 360) return true;
    const middle = (west + east) / 2;
    const shift = 360 * Math.round((middle - (rect.west + rect.east) / 2) / 360);
    return rect.east + shift >= west && rect.west + shift <= east;
  }};
}

// Build the render request from the index on the UI side. The worker projects
// and renders this batch; it never needs a second in-memory copy of the atlas.
export function planetVectorData(project, box, { projection, layoutScale, labels, residentFeatures }) {
  return withProjectCatalog(project, () => withStyleResolutionCache(() => {
    const atlas = planetAtlas(project);
    const polar = polarMode(projection), side = planetExtent(projection).width;
    const layers = project.extensions.layers || {};
    const hidden = new Set(layers.hidden || []);
    const zoom = osmZoom(layoutScale);
    const hiddenByCategory = new Map(), visibleByCategory = new Map();
    const hiddenCategory = id => {
      if (!hiddenByCategory.has(id))
        hiddenByCategory.set(id, hidden.has(id) || hidden.has('group:' + category(id, project)?.group));
      return hiddenByCategory.get(id);
    };
    const visibleGeometry = record => {
      if (record.display?.minZoom !== undefined || record.display?.maxZoom !== undefined)
        return geometryVisibleAtZoom(project, record, zoom);
      if (!visibleByCategory.has(record.category))
        visibleByCategory.set(record.category, geometryVisibleAtZoom(project, record, zoom));
      return visibleByCategory.get(record.category);
    };
    const special = (record) => {
      const ext = record.extensions;
      return ext?.smartRoad?.enabled || ext?.smartRoadSections?.length || ext?.smartPart ||
        record.display?.minZoom != null || record.display?.maxZoom != null ||
        record.name || read(record, freeTag('ref')) || record.category.startsWith('boundary_');
    };
    function* visibleBucket(ids) {
      if (ids.length < 8192) {
        yield* ids;
        return;
      }
      let bucket = renderBuckets.get(ids);
      if (!bucket || bucket.length !== ids.length) {
        bucket = { length: ids.length, groups: new Map(), exceptional: [] };
        for (const [index, id] of ids.entries()) {
          const record = atlas.features[id];
          if (!record || record.extensions?.svgSource) continue;
          if (special(record)) bucket.exceptional.push(index);
          else {
            if (!bucket.groups.has(record.category)) bucket.groups.set(record.category, []);
            bucket.groups.get(record.category).push(index);
          }
        }
        renderBuckets.set(ids, bucket);
      }
      const allowed = bucket.exceptional.slice();
      for (const [categoryId, group] of bucket.groups) {
        if (!hiddenCategory(categoryId) && visibleGeometry(atlas.features[ids[group[0]]]))
          for (const index of group) allowed.push(index);
      }
      allowed.sort((a, b) => a - b);
      for (const index of allowed) yield ids[index];
    }
    const overview = polar && Math.min(box.w, box.h) >= side * 0.5;
    const sector = polar && !overview ? polarRenderWindow(projection, box) : null;
    const ids = overview ? visibleBucket(Object.keys(atlas.features))
      : sector ? geographicIds(atlas, sector.bounds, visibleBucket, sector.fine)
      : queryIds(atlas, projection, box, visibleBucket);
    const corners = polar ? null : [
      geographicCoordinate({ x: box.x, y: box.y + box.h }, projection),
      geographicCoordinate({ x: box.x + box.w, y: box.y }, projection),
    ];
    const intersects = (rect) => {
      if (sector) return sector.intersects(rect);
      if (!corners || box.w >= side) return true;
      const [sw, ne] = corners;
      if (rect.north < sw.latitude - 1e-7 || rect.south > ne.latitude + 1e-7) return false;
      const midpoint = (sw.longitude + ne.longitude) / 2;
      const shift = 360 * Math.round((midpoint - (rect.west + rect.east) / 2) / 360);
      return rect.east + shift >= sw.longitude - 1e-7 && rect.west + shift <= ne.longitude + 1e-7;
    };
    const candidates = new Set();
    const parents = new Set();
    const multipolygonMembers = new Set((project.relations || [])
      .filter(relation => relationTypeOf(relation) === 'multipolygon')
      .flatMap(relation => (relation.members || []).filter(member => member.type === 'way').map(memberId)));
    for (const id of ids) {
      const record = atlas.features[id];
      if (!record || record.extensions?.svgSource || hiddenCategory(record.category) || !intersects(record.geoBounds)) continue;
      const ext = record.extensions;
      const smart = ext?.smartRoad?.enabled || ext?.smartRoadSections?.length || ext?.smartPart;
      const label = labels && (record.name || read(record, freeTag('ref')) ||
        record.category.startsWith('boundary_'));
      if (!smart && !label && !multipolygonMembers.has(id) && !visibleGeometry(record)) continue;
      candidates.add(id);
      for (const part of [ext?.smartPart, ...(ext?.additionalSmartParts || [])])
        if (part?.parent) parents.add(part.parent);
      for (const end of Object.values(ext?.smartEndTargets || {}))
        if (end.targetId) parents.add(end.targetId);
    }
    const related = relationsInWindow(project, candidates);
    for (const relation of related)
      if (relationTypeOf(relation) === 'multipolygon')
        for (const member of relation.members || [])
          if (member.type === 'way' && atlas.features[memberId(member)]) candidates.add(memberId(member));
    for (const { a, b } of related) {
      if (a !== undefined) parents.add(a);
      if (b !== undefined) parents.add(b);
    }
    for (const id of parents) if (atlas.features[id]) candidates.add(id);
    const nodes = {}, features = {}, nodeUse = {}, nativeNodes = {};
    const includeNode = node => {
      if (nodes[node]) return;
      const point = atlas.nodes[node];
      if (!point) return;
      nodes[node] = point;
      nodeUse[node] = atlas.nodeUse[node];
      if (atlas.nativeNodes?.[node]) nativeNodes[node] = atlas.nativeNodes[node];
    };
    for (const id of candidates) {
      const feature = features[id] = atlas.features[id];
      // A render worker with this exact feature in the same atlas revision
      // already owns its outer ring, holes and native coordinate records.
      if (residentFeatures?.get(id) === feature) continue;
      for (const node of feature.nodes) includeNode(node);
      for (const hole of feature.holes || []) for (const node of hole) includeNode(node);
    }
    return {
      id: project.id, name: project.name, extent: project.extent,
      coordinateSystem: project.coordinateSystem, styles: project.styles, relations: related,
      extensions: {
        planet: projection, planetPlacements: project.extensions.planetPlacements?.map(({
          workspaceState, layers, routeIndex, featureOrder, unownedNodes, ...frame
        }) => frame),
        display: project.extensions.display, styleTheme: project.extensions.styleTheme,
        stylePolicies: project.extensions.stylePolicies, customLayers: project.extensions.customLayers, layers,
        planetAtlas: { nodes, features, nodeUse, nativeNodes, references: {}, referenceOrder: [], tiles: {}, fineTiles: {}, wide: [], wideFine: [] },
      },
    };
  }));
}

export function planetAtlasSummary(project) {
  const atlas = planetAtlas(project);
  return {
    features: Object.keys(atlas.features).length,
    references: Object.keys(atlas.references).length,
    tiles: Object.keys(atlas.tiles).length,
    fineTiles: Object.keys(atlas.fineTiles).length,
    format: atlas.coordinateFormat,
  };
}

function removeIndexed(atlas, id, rectangle) {
  const removed = atlas.features[id];
  if (removed) atlas.geometryRevision = (atlas.geometryRevision || 0) + 1;
  if (removed)
    for (const nodeId of new Set([
      ...removed.nodes,
      ...(removed.holes || []).flat(),
    ])) {
      atlas.nodeUse[nodeId] = (atlas.nodeUse[nodeId] || 1) - 1;
      if (!atlas.nodeUse[nodeId]) {
        delete atlas.nodeUse[nodeId];
        delete atlas.nodes[nodeId];
        if (atlas.nativeNodes) delete atlas.nativeNodes[nodeId];
        if (atlas.nodeAttributes) delete atlas.nodeAttributes[nodeId];
      }
    }
  delete atlas.features[id];
  if (id.startsWith("ref:")) delete atlas.references[id.slice(4)];
  for (const [index, wide, side] of [
    [atlas.tiles, atlas.wide, SIDE],
    [atlas.fineTiles, atlas.wideFine, 2 ** FINE_LEVEL],
  ]) {
    let removedWide = false;
    for (let at = wide.length - 1; at >= 0; at--)
      if (wide[at] === id) {
        wide.splice(at, 1);
        removedWide = true;
      }
    // addGrid stores an ID in either the wide list or cell buckets. Once all
    // wide duplicates are gone there cannot be a legitimate cell entry, and
    // scanning a full-world fine grid would touch over 16 million cells.
    if (removedWide) continue;
    const left = lonCellAt(rectangle.west, side),
      right = lonCellAt(rectangle.east, side),
      top = latCellAt(rectangle.south, side),
      bottom = latCellAt(rectangle.north, side);
    if (left > right) continue;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const key = cell(x, y),
          entries = index[key];
        if (!entries) continue;
        index[key] = entries.filter((value) => value !== id);
        if (!index[key].length) delete index[key];
      }
  }
}

export function removeFeaturesFromAtlas(atlas, ids) {
  const affected = [];
  for (const id of ids) {
    const feature = atlas.features[id];
    if (!feature) continue;
    affected.push(feature.geoBounds);
    for (const nodeId of new Set([...feature.nodes, ...(feature.holes || []).flat()])) {
      if ((atlas.nodeUse[nodeId] || 1) > 1) atlas.nodeUse[nodeId]--;
      else {
        delete atlas.nodeUse[nodeId];
        delete atlas.nodes[nodeId];
        if (atlas.nativeNodes) delete atlas.nativeNodes[nodeId];
        if (atlas.nodeAttributes) delete atlas.nodeAttributes[nodeId];
      }
    }
    delete atlas.features[id];
  }
  if (!affected.length) return;
  atlas.geometryRevision = (atlas.geometryRevision || 0) + 1;
  for (const [index, wideKey, side] of [
    [atlas.tiles, 'wide', SIDE], [atlas.fineTiles, 'wideFine', 2 ** FINE_LEVEL],
  ]) {
    atlas[wideKey] = atlas[wideKey].filter(id => !ids.has(id));
    const keys = new Set();
    for (const rect of affected) {
      const left = lonCellAt(rect.west, side), right = lonCellAt(rect.east, side);
      const top = latCellAt(rect.south, side), bottom = latCellAt(rect.north, side);
      if (left > right || (right - left + 1) * (bottom - top + 1) > 256 ||
          rect.west <= -180 || rect.east >= 180) continue;
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) keys.add(cell(x, y));
    }
    for (const key of keys) if (index[key]) {
      index[key] = index[key].filter(id => !ids.has(id));
      if (!index[key].length) delete index[key];
    }
  }
}

// Replacing an edited crop must preserve every portion of an old feature
// outside that crop. Four disjoint strips cover the complement of the edited
// rectangle; cropMap clips roads and polygons at their shared boundaries.
export function replacePlanetArea(project,edited,box,preparedOld=null){return withProjectCatalog(project,()=>replaceProjectArea(project,edited,box,preparedOld));}
function replaceProjectArea(project, edited, box, preparedOld = null) {
  const workspaceScale = edited.extensions?.planetWorkspaceScale || 1;
  if (
    edited.coordinateSystem?.type !== "local" ||
    Math.abs(edited.extent.width * workspaceScale - box.w) > 0.01 ||
    Math.abs(edited.extent.height * workspaceScale - box.h) > 0.01
  )
    throw Error("截取项目的画布尺寸已改变，无法准确写回原区域");
  const categoryMapping=mergeProjectLayers(project,edited);
  if([...categoryMapping].some(([a,b])=>a!==b))edited={...edited,features:edited.features.map(f=>({...f,category:categoryMapping.get(f.category)||f.category}))};
  const body = edited.extensions?.planetOrigin?.planet || project.extensions.planet;
  const atlas = planetAtlas(project),
    old = preparedOld || planetWindow(project, box, { projection: body }),
    affected = old.features.map((feature) => feature.id),
    affectedRefs = old.references.map((reference) => reference.id);
  const a = geographicCoordinate({ x: box.x, y: box.y }, body),
    b = geographicCoordinate({ x: box.x + box.w, y: box.y + box.h }, body),
    cut = box.geographicBounds || {
      west: box.west ?? Math.min(a.longitude, b.longitude),
      east: box.east ?? Math.max(a.longitude, b.longitude),
      south: box.south ?? Math.min(a.latitude, b.latitude),
      north: box.north ?? Math.max(a.latitude, b.latitude),
    };
  // The in-place editor keeps complete intersecting features in its local
  // project. Replace those feature records as whole chains; do not clip them
  // into boundary fragments or reconstruct the outside as strips.
  if (edited.extensions?.planetOrigin?.editMode === "full-geometry") {
    const originalRelations=[...project.relations];
    // Use the original editable set, including its context. The overview's
    // render window can include a different set of off-screen support roads.
    const affectedIds = new Set(edited.extensions?.administrativeOrigin?.featureIds ?? affected);
    const rebuiltTerrain = new Set(edited.extensions.terrainRebuiltTiles);
    if (rebuiltTerrain.size)
      for (const feature of Object.values(atlas.features))
        if (!feature.extensions?.terrainPlaced && rebuiltTerrain.has(feature.extensions?.terrainTile)) affectedIds.add(feature.id);
    const originalReferences = { ...atlas.references },
      originalOrder = [...atlas.referenceOrder],
      origin = edited.extensions.planetOrigin,
      materializedIds = new Set(
        origin.materializedReferenceIds || affectedRefs,
      ),
      materializations = origin.referenceMaterializations || {},
      plans = edited.references.map((local) => {
        const baseline = materializations[local.id],
          sourceId =
            baseline?.sourceReferenceId || local.sourceReferenceId || local.id,
          canonicalId = originalReferences[local.id]
            ? local.id
            : originalReferences[sourceId]
              ? sourceId
              : null,
          unchanged =
            canonicalId && materializationUnchanged(local, baseline)
              ? canonicalReference(originalReferences[canonicalId], local, baseline)
              : null;
        return {
          local,
          canonicalId,
          unchanged,
          overlay: !!canonicalId && !!baseline && !baseline.whole && !unchanged &&
            originalReferences[canonicalId].kind !== 'vector' && !originalReferences[canonicalId].svgMarkup,
        };
      });
    const retainedNative = new Map();
    if (atlas.nativeNodes && !matchingMapPlacement(project, body, box))
      for (const id of Object.keys(edited.nodes))
        if (atlas.nativeNodes[id]) retainedNative.set(id, atlas.nativeNodes[id]);
    const roadScales = new Map(edited.features.flatMap(feature => {
      const scale = atlas.features[feature.id]?.extensions?.planetRoadScale;
      return scale ? [[feature.id, scale]] : [];
    }));
    removeFeaturesFromAtlas(atlas, affectedIds);
    for (const id of affectedRefs) {
      const record = atlas.references[id];
      if (record) removeIndexed(atlas, "ref:" + id, record.geoBounds);
    }
    // Import every reference for the SVG feature-to-reference mapping, then
    // restore unchanged source records by their actual identity. Several local
    // patches may belong to one basemap; sourceReferenceId is a group, not an ID.
    const surviving = new Set(edited.features.map(feature => feature.id));
    const externalOverlaps = (project.extensions.lineOverlaps || []).filter(({ above, below }) =>
      (!affectedIds.has(above) || surviving.has(above)) && (!affectedIds.has(below) || surviving.has(below)) &&
      !(affectedIds.has(above) && affectedIds.has(below)));
    project.extensions.lineOverlaps = externalOverlaps;
    const platformLayout = project.extensions.platformLayout;
    if (platformLayout) {
      for (const id of Object.keys(platformLayout.platforms || {}))
        if (affectedIds.has(id)) delete platformLayout.platforms[id];
      const externalBases = new Set(Object.values(platformLayout.platforms || {})
        .flatMap(record => [...record.tracks, ...record.affected]));
      for (const id of new Set([...Object.keys(platformLayout.bases || {}), ...Object.keys(platformLayout.chains || {})])) {
        const chain = platformLayout.chains?.[id] || [];
        if ((affectedIds.has(id) || chain.some(part => affectedIds.has(part.id))) &&
            !externalBases.has(id) && !atlas.features[id] && !chain.some(part => atlas.features[part.id])) {
          if (platformLayout.bases) delete platformLayout.bases[id];
          if (platformLayout.chains) delete platformLayout.chains[id];
        }
      }
    }
    const imported=importMap(project, edited, { ...box, scale: workspaceScale }, false,
      { preserveIds: true, retainedNative, roadScales });
    writeScatterCoverage(project, edited, body, box, workspaceScale);
    writePlanetSketchWindow(project, edited, body, box, workspaceScale, categoryMapping);
    if (edited.extensions.terrainSources?.length) {
      const terrain = new Map((project.extensions.terrainSources || []).map(tile => [tile.id, tile]));
      for (const tile of edited.extensions.terrainSources) terrain.set(tile.id, tile);
      project.extensions.terrainSources = [...terrain.values()];
    }
    const placement = matchingMapPlacement(project, body, box);
    if (placement) {
      writePlacementLayerStyles(project, edited, workspaceScale);
      savePlacementWorkspace(placement, edited);
    }
    // Relations wholly available in the local editor are authoritative there.
    // A relation to an external feature survives with its edited endpoint
    // remapped, rather than being silently lost on a small-area writeback.
    const internal=project.relations.filter(r=>!originalRelations.includes(r));
    const internalById=new Map(internal.map(relation=>[relation.id,relation]));
    const available=new Set([...project.features.map(f=>f.id),...Object.keys(atlas.features)]);
    const availableNodes=new Set([...Object.keys(project.nodes),...Object.keys(atlas.nodes)]);
    project.relations=[...originalRelations.flatMap(r=>{
      if(!isAdministrativeRelation(r))return internalById.has(r.id)?[]:[r];
      if(isLegacyAdministrativeRelation(r)){
        const a=affectedIds.has(r.a),b=affectedIds.has(r.b);
        if(a&&b)return [];
        if(!a&&!b)return [r];
        const mapped=imported.featureIds.get(a?r.a:r.b);
        return mapped?[{...r,[a?'a':'b']:mapped}]:[];
      }
      const placeId=administrativePlaceId(r);
      if(!placeId)return [r];
      // 地名在窗口内被替换时，以本地编辑结果为准；否则保留全局关系，
      // 只清理已经不再存在的成员。
      if(affectedIds.has(placeId))return [];
      const members=(r.members||[]).filter(member=>member.type==='relation'||
        (member.type==='node'?availableNodes.has(memberId(member)):available.has(memberId(member))));
      if(!members.length)return [];
      return members.length===r.members.length?[r]:[{...r,members}];
    }),...internal.filter((relation,index,list)=>list.findIndex(item=>item.id===relation.id)===index)];
    const importedReferences = project.references,
      tempToCanonical = new Map(),
      restored = new Map(),
      localToCanonical = new Map(),
      overlays = new Map();
    project.references = [];
    for (let i = 0; i < importedReferences.length; i++) {
      const reference = importedReferences[i],
        plan = plans[i],
        id = plan.overlay ? reference.id : plan.canonicalId || reference.id;
      tempToCanonical.set(reference.id, id);
      localToCanonical.set(plan.local.id, id);
      if (plan.unchanged) {
        restored.set(id, plan.unchanged);
        continue;
      }
      if (plan.overlay) {
        restored.set(plan.canonicalId, originalReferences[plan.canonicalId]);
        overlays.set(id, plan.canonicalId);
        reference.sourceReferenceId = id;
      }
      reference.id = id;
      project.references.push(reference);
    }
    for (const feature of project.features) {
      const source = feature.extensions?.svgSource;
      if (source && tempToCanonical.has(source.refId))
        source.refId = tempToCanonical.get(source.refId);
    }
    for (const reference of project.references)
      for (const key of ['sourceSvgId','sourceReferenceId'])
        if (tempToCanonical.has(reference[key]))
          reference[key] = tempToCanonical.get(reference[key]);
    archivePlanetEdits(project, { projection: body });
    for (const [id, record] of restored) {
      atlas.references[id] = record;
      addIndex(atlas, "ref:" + id, record.geoBounds);
    }
    for (const [id, record] of Object.entries(originalReferences))
      if (!materializedIds.has(id) && !atlas.references[id]) {
        atlas.references[id] = record;
        addIndex(atlas, "ref:" + id, record.geoBounds);
      }
    writeReferenceOrder(atlas, originalOrder,
      [...edited.references].reverse().map(reference => localToCanonical.get(reference.id)), overlays);
    const renamed = new Map();
    for (const { local, canonicalId, overlay } of plans) {
      const original = originalReferences[canonicalId];
      if (!overlay && original && local.name && local.name !== original.name)
        renamed.set(referenceFamilyId(original), local.name);
    }
    if (renamed.size) for (const reference of Object.values(atlas.references)) {
      const name = renamed.get(referenceFamilyId(reference));
      if (name && reference.name !== name) atlas.references[reference.id] = { ...reference, name };
    }
    const layers = (project.extensions.layers ??= {}),
      localLayers = edited.extensions.layers || {},
      hidden = new Set(layers.hidden || []), locked = new Set(layers.locked || []),
      localHidden = new Set(localLayers.hidden || []), localLocked = new Set(localLayers.locked || []);
    layers.opacity ??= {};
    for (const local of edited.references) {
      const canonicalId = localToCanonical.get(local.id);
      if (!canonicalId) continue;
      const sourceId =
          atlas.references[canonicalId]?.sourceReferenceId || canonicalId,
        localKey = "reference:" + local.id,
        key = "reference:" + sourceId;
      if (localHidden.has(localKey)) hidden.add(key);
      else if (local.id === sourceId) hidden.delete(key);
      if (localLocked.has(localKey)) locked.add(key);
      else if (local.id === sourceId) locked.delete(key);
      if (Object.hasOwn(localLayers.opacity || {}, localKey))
        layers.opacity[key] = localLayers.opacity[localKey];
      else if (local.id === sourceId) delete layers.opacity[key];
    }
    layers.hidden = [...hidden];
    layers.locked = [...locked];
    return { replaced: affected.length, inserted: edited.features.length };
  }
  const world = planetExtent(body);
  const priorOrder = [...atlas.referenceOrder];
  const oldFamilies = new Map(affectedRefs.filter(id => atlas.references[id])
    .map(id => [id, referenceFamilyId(atlas.references[id])]));
  const sourceFeatures = old.features.filter((f) => f.extensions?.svgSource),
    sourceIds = new Set(sourceFeatures.map((f) => f.id));
  const geometryOld = {
    ...old,
    features: old.features.filter((f) => !sourceIds.has(f.id)),
    references: [],
  };
  const positions = geometryOld.features.flatMap((f) =>
    [...f.nodes, ...(f.holes || []).flat()].map((id) => old.nodes[id]),
  );
  // Keep geographic source images intact. Re-encoding a world image as four
  // Mercator strips loses polar pixels and multiplies texture/history memory.
  for (const id of affectedRefs) {
    const r = atlas.references[id];
    if (!r) continue;
    const bounds = r.geoBounds;
    if (
      r.sourceReferenceId &&
      r.sourceReferenceId !== id &&
      cut.west <= bounds.west + 1e-7 &&
      cut.east >= bounds.east - 1e-7 &&
      cut.south <= bounds.south + 1e-7 &&
      cut.north >= bounds.north - 1e-7
    ) {
      removePlanetReference(project, id);
      continue;
    }
    const prior = r.geographicCutouts || [];
    if (
      !prior.some(
        (c) =>
          c.west <= cut.west &&
          c.east >= cut.east &&
          c.south <= cut.south &&
          c.north >= cut.north,
      )
    )
      r.geographicCutouts = [
        ...prior.filter(
          (c) =>
            !(
              cut.west <= c.west &&
              cut.east >= c.east &&
              cut.south <= c.south &&
              cut.north >= c.north
            ),
        ),
        { ...cut },
      ];
  }
  const preserved = [];
  if (positions.length) {
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const point of positions) {
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      top = Math.min(top, point.y);
      bottom = Math.max(bottom, point.y);
    }
    left -= 1;
    right += 1;
    top -= 1;
    bottom += 1;
    const strips = [
      { x: left, y: top, w: right - left, h: Math.max(0, box.y - top) },
      {
        x: left,
        y: box.y + box.h,
        w: right - left,
        h: Math.max(0, bottom - box.y - box.h),
      },
      {
        x: left,
        y: Math.max(top, box.y),
        w: Math.max(0, box.x - left),
        h: Math.max(0, Math.min(bottom, box.y + box.h) - Math.max(top, box.y)),
      },
      {
        x: box.x + box.w,
        y: Math.max(top, box.y),
        w: Math.max(0, right - box.x - box.w),
        h: Math.max(0, Math.min(bottom, box.y + box.h) - Math.max(top, box.y)),
      },
    ];
    // The temporary cropper must not treat the unwrapped copies around the
    // date line as another full-world occurrence of the same feature.
    geometryOld.extent = { width: world.width * 3, height: world.height };
    for (const strip of strips)
      if (strip.w > 1e-6 && strip.h > 1e-6)
        preserved.push({ map: cropMap(geometryOld, strip), strip });
  }
  for (const id of affected) {
    if (sourceIds.has(id)) continue;
    const record = atlas.features[id];
    if (record) removeIndexed(atlas, id, record.geoBounds);
  }
  const roundingTolerance =
    ((project.extensions.planet.radius * Math.PI) / 180) * 1e-8 * 4;
  for (const { map, strip } of preserved) {
    map.features = map.features.filter((feature) => {
      if (feature.geometry !== "line") return true;
      let length = 0;
      for (let i = 1; i < feature.nodes.length; i++) {
        const a = map.nodes[feature.nodes[i - 1]],
          b = map.nodes[feature.nodes[i]];
        length += Math.hypot(b.x - a.x, b.y - a.y);
      }
      return length > roundingTolerance;
    });
    importMap(project, map, { ...strip, scale: 1 }, false, { adopt: false, scatter: false });
  }
  const { refIds } = importMap(project, edited, { ...box, scale: 1 }, false, { adopt: false, scatter: false });
  const localByImported = new Map(edited.references.map(reference => [refIds.get(reference.id), reference]));
  for (const reference of project.references) {
    const local = localByImported.get(reference.id);
    if (local && oldFamilies.has(local.id))
      reference.sourceReferenceId = oldFamilies.get(local.id);
  }
  writeScatterCoverage(project, edited, body, box, 1);
  writePlanetSketchWindow(project, edited, body, box, 1, categoryMapping);
  archivePlanetEdits(project, { projection: body });
  writeReferenceOrder(atlas, priorOrder,
    [...edited.references].reverse().map(reference => refIds.get(reference.id)));
  return { replaced: affected.length, inserted: edited.features.length };
}
