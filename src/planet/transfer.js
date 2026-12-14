import '../vendor/polygon-clipping.js';
import { createProject, uid } from '../editor/model/model.js';
import { rings } from '../editor/geometry/rings.js';
import { geographicCoordinate, projectCoordinate, planetExtent, MAX_LATITUDE } from './coordinates.js';
import { polarMode } from './polar.js';
import { polarForward } from './polar.js';
import { REFERENCE_GROUP, referenceLayerKey, referenceGroupKey, referenceVisible, referenceLocked } from '../editor/model/reference-layer.js';
import { layerOpacity } from '../editor/model/layer-opacity.js';
import {mergeProjectLayers} from '../editor/model/project-layers.js';
import {copyEngineering,importEngineering} from '../editor/model/engineering-storage.js';
import {administrativePlaceId,isAdministrativeRelation,isLegacyAdministrativeRelation} from '../editor/model/administrative-semantics.js';
import {memberId} from '../editor/model/relation-model.js';
import {relationTypeOf} from '../editor/model/relation-catalog.js';
import {clipPlanarReference, cropAffineReference} from './svg-reference-crop.js';
import { lockNewRailway } from '../editor/model/railway-lock.js';
import { importScatterCoverage, localScatterCoverage } from './scatter-coverage.js';
import { isRoad } from '../editor/model/catalog.js';
import { planetRoadScale, transformRoadMetrics } from './road-metrics.js';
import { detachFeature, materializeDetachedValues } from '../editor/model/detach.js';

// A live handle carries a computed `properties` view backed by a non-enumerable
// domain bag. Cloned records that cross into another project must be
// file-shaped, so only authored domain values travel with the clone.
const fileShape = (original, record) =>
  materializeDetachedValues(original, record, { shape: 'authored' });

export function transformFeatureFrame(feature, scale, offsetX = 0, offsetY = 0, roadScale = scale) {
  scale = Number.isFinite(Number(scale)) && Number(scale) > 0 ? Number(scale) : 1;
  offsetX = Number.isFinite(Number(offsetX)) ? Number(offsetX) : 0;
  offsetY = Number.isFinite(Number(offsetY)) ? Number(offsetY) : 0;
  const transformedPoints = new WeakSet(), transformedPieces = new WeakSet();
  const point = (entry) => {
    if (!entry || typeof entry !== 'object' || transformedPoints.has(entry)) return;
    transformedPoints.add(entry);
    if (Number.isFinite(entry.x)) entry.x = offsetX + entry.x * scale;
    if (Number.isFinite(entry.y)) entry.y = offsetY + entry.y * scale;
  };
  const metrics = (record, keys, factor = scale) => {
    for (const key of keys) if (Number.isFinite(record?.[key])) record[key] *= factor;
  };
  const ext = feature.extensions || {};
  const alignment = (record) => {
    if (!record) return;
    for (const piece of record.pieces || []) {
      if (transformedPieces.has(piece)) continue;
      transformedPieces.add(piece);
      point(piece);
      metrics(piece, ['length', 'station']);
      metrics(piece, ['k0', 'k1'], 1 / scale);
    }
    for (const key of ['result', 'sketch', 'center', 'axis']) {
      const value = record[key];
      if (Array.isArray(value)) value.forEach(point);
      else point(value);
    }
    metrics(record, ['radius', 'length']);
    point(record.axis?.origin);
    metrics(record.axis, ['length']);
    for (const range of record.ranges || []) alignment(range);
  };
  for (const key of ['railwayAlignment', 'railwayTurnout', 'stationRailSegments', 'stationRailProfile', 'railwayPlatform'])
    alignment(ext[key]);
  metrics(ext.railwayPlatform?.options,
    ['length', 'clearance', 'width', 'minWidth', 'maxWidth', 'bodyLength', 'bodyShift', 'radius', 'profileGap']);
  metrics(ext.railwayPlatform?.options, ['rate'], 1 / (scale * scale));
  point(ext.circle?.center);
  metrics(ext.circle, ['radius']);
  metrics(ext.generatedConnection, ['radius']);
  transformRoadMetrics(feature, roadScale);
  metrics(ext.svgTextBox, Object.keys(ext.svgTextBox || {}));
  const scalePart = (part) => {
    if (!part) return;
    // Materialised smart-road members retain an immutable geometric baseline
    // in addition to node ids.  The node coordinates are projected below;
    // keeping these records in the source-map scale makes the first reflow
    // after a planet import look like a manual edit and can produce a second,
    // visibly displaced carriageway.
    const scaleBaseline = (baseline) => {
      for (const entry of baseline || []) point(entry);
    };
    scaleBaseline(part.baseline);
    scaleBaseline(part.detachedFrom?.baseline);
  };
  scalePart(feature.extensions?.smartPart);
  for (const part of feature.extensions?.additionalSmartParts || []) scalePart(part);
  for (const target of Object.values(ext.smartEndTargets || {}))
    if (Array.isArray(target.path)) target.path.forEach(point);
}

export function transferPlatformLayout(source, target, featureIds, nodeIds, box) {
  const layout = source.extensions?.platformLayout;
  if (!layout) return;
  const result = (target.extensions.platformLayout ??= { version: layout.version, bases: {}, platforms: {}, chains: {} });
  result.bases ??= {};
  result.platforms ??= {};
  result.chains ??= {};
  const featureId = id => featureIds.get(id) || id;
  for (const [id, record] of Object.entries(layout.bases || {})) {
    if (!featureIds.has(id) && !(layout.chains?.[id] || []).some(part => featureIds.has(part.id))) continue;
    const copy = structuredClone(record);
    copy.owner = featureId(copy.owner);
    copy.nodes = copy.nodes.map(point => ({
      ...point, id: nodeIds.get(point.id) || point.id,
      x: box.x + point.x * box.scale, y: box.y + point.y * box.scale,
    }));
    transformFeatureFrame({ extensions: copy.geometry }, box.scale, box.x, box.y);
    result.bases[featureId(id)] = copy;
  }
  for (const [id, record] of Object.entries(layout.platforms || {}))
    if (featureIds.has(id)) result.platforms[featureId(id)] = {
      ...structuredClone(record), tracks: record.tracks.map(featureId), affected: record.affected.map(featureId),
    };
  for (const [id, chain] of Object.entries(layout.chains || {}))
    if (chain.some(part => featureIds.has(part.id))) result.chains[featureId(id)] = chain.map(part => ({
      ...part, id: featureId(part.id), ...(part.clip ? { clip: part.clip.map(node => nodeIds.get(node) || node) } : {}),
    }));
}

const workspaceStateKeys = ['drawingDefaults', 'layerOrder', 'smartFill', 'transformPreferences',
  'areaOperation', 'referenceTransformPreferences', 'engineeringSettings', 'railwayTool', 'railwayLayout', 'platformTool',
  'customLayers'];
export function planetWorkspaceState(extensions) {
  return structuredClone(Object.fromEntries(workspaceStateKeys.filter(key => Object.hasOwn(extensions, key))
    .map(key => [key, extensions[key]])));
}

export function savePlacementWorkspace(placement, source) {
  placement.workspaceState = planetWorkspaceState(source.extensions);
  placement.featureOrder = source.features.map(feature => feature.id);
  const owned = new Set();
  for (const feature of source.features)
    for (const ring of rings(feature)) for (const id of ring) owned.add(id);
  placement.unownedNodes = Object.fromEntries(Object.entries(source.nodes)
    .filter(([id]) => !owned.has(id)).map(([id, point]) => [id, structuredClone(point)]));
}

export function restorePlacementOrder(features, placement) {
  if (!placement?.featureOrder) return;
  const order = new Map(placement.featureOrder.map((id, index) => [id, index]));
  features.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
}

export function writePlacementLayerStyles(project, edited, scale) {
  const local = edited.extensions.display, display = project.extensions.display;
  if (!local || !display || local.styleRevision === display.styleRevision) return;
  const changed = Object.keys(local.styleRevisionByLayer || {}).filter(id =>
    local.styleRevisionByLayer[id] !== display.styleRevisionByLayer?.[id]);
  if (!changed.length) return;
  for (const id of changed) {
    if (!Object.hasOwn(edited.styles, id)) continue;
    const style = structuredClone(edited.styles[id]);
    const ranges = structuredClone(local.styleRanges?.[id] || []);
    transformFeatureFrame({ style, styleRanges: ranges }, scale);
    project.styles[id] = style;
    (display.styleRanges ??= {})[id] = ranges;
    for (const key of ['minZoom', 'maxZoom', 'styleLabelOverridesByLayer']) {
      const table = (display[key] ??= {});
      if (Object.hasOwn(local[key] || {}, id)) table[id] = structuredClone(local[key][id]);
      else delete table[id];
    }
    const policies = (project.extensions.stylePolicies ??= {});
    if (Object.hasOwn(edited.extensions.stylePolicies || {}, id))
      policies[id] = structuredClone(edited.extensions.stylePolicies[id]);
    else delete policies[id];
  }
  display.styleRevision = local.styleRevision;
  display.styleRevisionByLayer = { ...display.styleRevisionByLayer, ...local.styleRevisionByLayer };
  if (edited.extensions.styleTheme) project.extensions.styleTheme = structuredClone(edited.extensions.styleTheme);
  Object.defineProperty(display, '__ofmpBaselineRanges', { value: null, configurable: true });
}

export function matchingMapPlacement(project, projection, box) {
  return project.extensions.planetPlacements?.find(placement =>
    placementMatchesProjection(placement, projection) &&
    ['x', 'y', 'w', 'h'].every(key => Math.abs(placement[key] - box[key]) <= 0.01));
}

export function overlappingMapPlacement(project, projection, box) {
  let best, bestArea = 0;
  const world = polarMode(projection) ? 0 : planetExtent(projection).width;
  for (const frame of project.extensions.planetPlacements || []) {
    if (!placementMatchesProjection(frame, projection) || !(frame.scale > 0)) continue;
    const x = world ? frame.x + world * Math.round((box.x + box.w / 2 - frame.x - frame.w / 2) / world) : frame.x;
    const width = Math.min(x + frame.w, box.x + box.w) - Math.max(x, box.x);
    const height = Math.min(frame.y + frame.h, box.y + box.h) - Math.max(frame.y, box.y);
    const area = width > 0 && height > 0 ? width * height : 0;
    if (area > bestArea) { best = frame; bestArea = area; }
  }
  return best;
}

export function placementProjection(frame) {
  return { editorProjection: frame.projection, centralMeridian: frame.meridian,
    radius: frame.radius, flattening: frame.flattening, crs: frame.crs };
}

export function placementMatchesProjection(frame, planet) {
  return frame.projection === planet?.editorProjection &&
    frame.meridian === (planet?.centralMeridian || 0) &&
    ['radius', 'flattening', 'crs'].every(key => frame[key] == null || frame[key] === planet[key]);
}

export function placementBox(source, planet, { longitude, latitude, anchor = 'center' }) {
  if (![longitude, latitude].every(Number.isFinite) || Math.abs(longitude) > 180 ||
      Math.abs(latitude) > (polarMode(planet) ? 90 : MAX_LATITUDE))
    throw Error(polarMode(planet) ? '请输入有效经纬度；纬度范围为 ±90°' :
      '请输入有效经纬度；墨卡托纬度范围为 ±85.051129°');
  const p = projectCoordinate(longitude, latitude, planet);
  const scale = polarMode(planet) ? 1 : 1 / Math.cos((latitude * Math.PI) / 180);
  const w = source.extent.width * scale,
    h = source.extent.height * scale;
  const anchors = { center: [0.5, 0.5], nw: [0, 0], ne: [1, 0], sw: [0, 1], se: [1, 1] };
  const [ax, ay] = anchors[anchor] || anchors.center;
  return { x: p.x - ax * w, y: p.y - ay * h, w, h, scale };
}
export function importMap(target, source, box, wrap = true, {
  preserveIds = false, adopt = true, retainedNative = null, scatter = true, roadScales = null,
} = {}) {
  if (wrap && (box.x < 0 || box.x + box.w > target.extent.width)) {
    const world = target.extent.width;
    for (const shift of [-world, 0, world]) {
      const origin = box.x + shift;
      const left = Math.max(0, origin),
        right = Math.min(world, origin + box.w);
      if (right <= left) continue;
      const part = cropMap(source, {
        x: (left - origin) / box.scale,
        y: 0,
        w: (right - left) / box.scale,
        h: source.extent.height,
      });
      importMap(target, part, { ...box, x: left, w: right - left }, false, { adopt: false, scatter });
    }
    return;
  }
  const atlas = target.extensions?.planetAtlas;
  const adoptAppearance = adopt && !preserveIds && atlas && source.coordinateSystem?.type === 'local' &&
    !target.features.length && !Object.keys(atlas.features).length;
  if (adoptAppearance) {
    target.styles = structuredClone(source.styles);
    target.defaults = structuredClone(source.defaults);
    for (const key of ['display', 'stylePolicies', 'styleTheme', 'layerOrder', 'drawingDefaults'])
      if (source.extensions?.[key] !== undefined) target.extensions[key] = structuredClone(source.extensions[key]);
    for (const [id, style] of Object.entries(target.styles))
      transformFeatureFrame({ style, styleRanges: target.extensions.display?.styleRanges?.[id] }, box.scale);
    const sourceLayers = source.extensions.layers || {};
    const targetLayers = (target.extensions.layers ??= {});
    for (const key of ['hidden', 'locked'])
      targetLayers[key] = [...new Set([...(targetLayers[key] || []), ...(sourceLayers[key] || [])
        .filter(id => id !== 'group:图片' && !id.startsWith('reference:'))])];
    targetLayers.opacity = { ...Object.fromEntries(Object.entries(sourceLayers.opacity || {})
      .filter(([id]) => id !== REFERENCE_GROUP && !id.startsWith('reference:'))), ...targetLayers.opacity };
  }
  const categories=mergeProjectLayers(target,source);
  const placedTerrain = !preserveIds && target.coordinateSystem?.type === 'planet' && source.coordinateSystem?.type === 'local';
  if (scatter && target.coordinateSystem?.type === 'planet' && !preserveIds)
    importScatterCoverage(target, source, target.extensions.planet, box, categories);
  if (source.extensions.terrainSources?.length) {
    const terrain = new Map((target.extensions.terrainSources || []).map(tile => [tile.id, tile]));
    for (const tile of source.extensions.terrainSources)
      if (!placedTerrain || !terrain.has(tile.id)) terrain.set(tile.id, placedTerrain ? { ...tile, placed: true } : tile);
    target.extensions.terrainSources = [...terrain.values()];
  }
  const stableIds = preserveIds || adoptAppearance;
  const nodeIds = new Map(Object.keys(source.nodes).map((id) => [id, stableIds ? id : uid()]));
  const featureIds = new Map(source.features.map((f) => [f.id, stableIds ? f.id : uid()]));
  const relationIds = new Map((source.relations || []).map((relation) =>
    [relation.id, stableIds ? relation.id : uid()]));
  const refIds = new Map(source.references.map((r) => [r.id, adoptAppearance && !atlas.references[r.id] ? r.id : uid()]));
  const body = source.extensions?.planetOrigin?.planet || target.extensions.planet;
  const nativePlacement = adoptAppearance ? {
    id: uid(),
    x: box.x, y: box.y, w: box.w, h: box.h,
    scale: box.scale,
    projection: target.extensions.planet.editorProjection,
    meridian: target.extensions.planet.centralMeridian || 0,
    radius: target.extensions.planet.radius,
    flattening: target.extensions.planet.flattening,
    crs: target.extensions.planet.crs,
    routeIndex: structuredClone(source.extensions.engineeringRouteIndex || {}),
    layers: structuredClone(source.extensions.layers || {}),
  } : preserveIds ? matchingMapPlacement(target, body, box) : null;
  if (adoptAppearance) {
    savePlacementWorkspace(nativePlacement, source);
    (target.extensions.planetPlacements ??= []).push(nativePlacement);
  }
  const frames = new Map(retainedNative ? (target.extensions.planetPlacements || [])
    .filter(frame => frame.id).map(frame => {
      const projection = placementProjection(frame);
      return [frame.id, { frame, projection, world: planetExtent(projection).width,
        sameProjection: placementMatchesProjection(frame, body) }];
    }) : []);
  target.extensions.lineOverlaps ??= [];
  for (const relation of source.extensions?.lineOverlaps || [])
    if (featureIds.has(relation.above) && featureIds.has(relation.below))
      target.extensions.lineOverlaps.push({
        ...relation,
        above: featureIds.get(relation.above),
        below: featureIds.get(relation.below),
      });
  for (const [id, q] of Object.entries(source.nodes)) {
    const { geographic, ...attributes } = q;
    if (attributes.id) attributes.id = nodeIds.get(attributes.id) || attributes.id;
    if (attributes.generatedFor) attributes.generatedFor = featureIds.get(attributes.generatedFor) || attributes.generatedFor;
    if (Array.isArray(attributes.crossingPeers)) attributes.crossingPeers = attributes.crossingPeers.map(peer => ({
      ...peer, node: nodeIds.get(peer.node) || peer.node, road: featureIds.get(peer.road) || peer.road,
    }));
    const point = target.nodes[nodeIds.get(id)] = { ...attributes, x: box.x + q.x * box.scale, y: box.y + q.y * box.scale };
    if (nativePlacement?.id)
      point.__ofmpNative = [nativePlacement.id, q.x, q.y];
    else if (retainedNative?.has(id)) {
      const native = retainedNative.get(id), info = frames.get(native[0]);
      if (info) {
        const { frame, projection, world, sameProjection } = info;
        let nativePoint = point;
        if (!sameProjection) {
          const { longitude, latitude } = geographicCoordinate(point, body);
          nativePoint = projectCoordinate(longitude, latitude, projection);
        }
        const x = (nativePoint.x - frame.x - (polarMode(projection) ? 0 :
          Math.round((nativePoint.x - frame.x - native[1] * frame.scale) / world) * world)) / frame.scale;
        const y = (nativePoint.y - frame.y) / frame.scale;
        point.__ofmpNative = Math.hypot(x - native[1], y - native[2]) < 3e-8 ? native : [frame.id, x, y];
      }
    }
  }
  for (const original of source.features) {
    // Node ids are immutable strings and immediately remapped below. Cloning
    // the old chains first copied every imported vertex twice.
    const f = fileShape(original, structuredClone({...original,nodes:undefined,holes:undefined}));
    f.id = featureIds.get(f.id);
    f.category=categories.get(original.category)||original.category;
    if (placedTerrain && f.extensions?.terrainTile) f.extensions.terrainPlaced = true;
    f.nodes = original.nodes.map((id) => nodeIds.get(id));
    if (original.holes?.length) f.holes = original.holes.map((r) => r.map((id) => nodeIds.get(id)));
    else delete f.holes;
    if (!stableIds) f.style = structuredClone({ ...source.styles[original.category], ...f.style });
    if (f.spans && !stableIds) f.spans = f.spans.map((s) => ({ ...s, id: uid(), from: nodeIds.get(s.from), to: nodeIds.get(s.to) }));
    if (f.extensions?.boundaryGaps && !stableIds)
      f.extensions.boundaryGaps = f.extensions.boundaryGaps.map((r) => r.map((id) => nodeIds.get(id) ?? id));
    if (f.extensions?.svgSource) f.extensions.svgSource.refId = refIds.get(f.extensions.svgSource.refId);
    f.routeMembers = (f.routeMembers || []).map((id) => featureIds.get(id) || id);
    // Smart-road relationships are feature and node references, rather than
    // renderer state.  importMap remaps every feature/node identity, so keep
    // the source/member relationship in the imported copy as well.  Leaving
    // `smartPart.parent` pointed at the local-window id makes the member look
    // ordinary after a planet edit is written back; the next render then
    // creates a second derived carriageway on top of it.
    const remapPart = (part) => {
      if (!part) return;
      if (part.parent) part.parent = featureIds.get(part.parent) || part.parent;
      for (const entry of [...(part.baseline || []), ...(part.detachedFrom?.baseline || [])]) {
        if (entry.nodeId) entry.nodeId = nodeIds.get(entry.nodeId) || entry.nodeId;
        if (entry.sourceNodeId) entry.sourceNodeId = nodeIds.get(entry.sourceNodeId) || entry.sourceNodeId;
      }
    };
    remapPart(f.extensions?.smartPart);
    for (const part of f.extensions?.additionalSmartParts || []) remapPart(part);
    if (f.extensions?.smartRoad?.nodeLinks) {
      f.extensions.smartRoad.nodeLinks = Object.fromEntries(
        Object.entries(f.extensions.smartRoad.nodeLinks).map(([key, value]) => {
          const match = key.match(/^(.*):(\d+):(\d+)$/);
          return [match ? `${nodeIds.get(match[1]) || match[1]}:${match[2]}:${match[3]}` : key, nodeIds.get(value) || value];
        }),
      );
    }
    for (const target of Object.values(f.extensions?.smartEndTargets || {})) {
      if (target.targetId) target.targetId = featureIds.get(target.targetId) || target.targetId;
      if (target.nodeId) target.nodeId = nodeIds.get(target.nodeId) || target.nodeId;
    }
    const mapFeatures = (ids) => ids?.map(id => featureIds.get(id) || id);
    if (f.extensions?.railwayPlatform) f.extensions.railwayPlatform.tracks = mapFeatures(f.extensions.railwayPlatform.tracks);
    if (f.extensions?.railwayTurnout?.sources) f.extensions.railwayTurnout.sources = mapFeatures(f.extensions.railwayTurnout.sources);
    for (const entry of f.extensions?.bandOverrides || [])
      if (entry.featureId) entry.featureId = featureIds.get(entry.featureId) || entry.featureId;
    let roadScale = box.scale;
    if (atlas && f.geometry === 'line' && isRoad(f.category)) {
      const samePlanet = preserveIds || source.extensions?.planetOrigin?.atlasProjectId === target.id;
      const groundScale = samePlanet
        ? (original.extensions?.planetRoadScale && planetRoadScale(original)) || roadScales?.get(original.id) || box.scale
        : box.scale;
      if (groundScale !== 1) (f.extensions ??= {}).planetRoadScale = groundScale;
      else if (f.extensions) delete f.extensions.planetRoadScale;
      roadScale /= groundScale;
    }
    transformFeatureFrame(f, box.scale, box.x, box.y, roadScale);
    if (!preserveIds && target.coordinateSystem?.type !== 'planet') lockNewRailway(target, f);
    target.features.push(f);
  }
  const layers = (target.extensions.layers ??= {});
  const hidden = new Set(layers.hidden || []), locked = new Set(layers.locked || []);
  layers.opacity ??= {};
  for (const original of source.references) {
    const id = refIds.get(original.id), key = referenceLayerKey(id);
    // Group opacity in the flat editor belongs to the imported reference,
    // never the entire planet basemap group. Preserve pixels and opacity as
    // separate data so later edits can recover the original image exactly.
    layers.opacity[key] = layerOpacity(source, referenceGroupKey(original)) *
      layerOpacity(source, referenceLayerKey(original.id));
    if (!referenceVisible(source, original)) hidden.add(key);
    if (referenceLocked(source, original)) locked.add(key);
    target.references.push({
      ...structuredClone(original),
      id,
      ...(original.sourceSvgId ? {sourceSvgId:refIds.get(original.sourceSvgId) || original.sourceSvgId} : {}),
      ...(original.sourceReferenceId ? {sourceReferenceId:refIds.get(original.sourceReferenceId) || original.sourceReferenceId} : {}),
      x: box.x + original.x * box.scale,
      y: box.y + original.y * box.scale,
      width: original.width * box.scale,
      height: original.height * box.scale,
      ...(original.groundTransformed && original.projectionMesh ? { projectionMesh: {
        ...original.projectionMesh,
        points: original.projectionMesh.points.map(q => ({ x: box.x + q.x * box.scale, y: box.y + q.y * box.scale })),
      } } : {}),
      ...(original.clipPolygon?{clipPolygon:original.clipPolygon.map(q=>({x:box.x+q.x*box.scale,y:box.y+q.y*box.scale}))}:{}),
    });
  }
  layers.hidden = [...hidden];
  layers.locked = [...locked];
  importEngineering(source,target,box,featureIds,stableIds);
  transferPlatformLayout(source,target,featureIds,nodeIds,box);
  for(const relation of source.relations || []){
    if(isLegacyAdministrativeRelation(relation)){
      if(featureIds.has(relation.a) && featureIds.has(relation.b))target.relations.push({
        ...structuredClone(relation),id:stableIds ? relation.id : uid(),a:featureIds.get(relation.a),b:featureIds.get(relation.b),
      });
      continue;
    }
    const members=[];
    let complete=true;
    for(const member of relation.members||[]){
      const next=member.type==='node'?nodeIds.get(memberId(member))
        :member.type==='way'?featureIds.get(memberId(member))
          :member.type==='relation'?relationIds.get(memberId(member)):null;
      if(!next){complete=false;break;}
      members.push({...member,ref:next});
    }
    if(!complete||!members.length)continue;
    const placeId=isAdministrativeRelation(relation)?administrativePlaceId(relation):null,
      mappedPlace=placeId?featureIds.get(placeId):null;
    target.relations.push({
      ...structuredClone(relation),id:relationIds.get(relation.id),members,
      ...(mappedPlace?{extensions:{...(structuredClone(relation.extensions)||{}),
        administrative:{...(relation.extensions?.administrative||{}),placeId:mappedPlace}}}:{}),
    });
  }
  return {featureIds,nodeIds,refIds,relationIds};
}
export function polarSelectionPolygon(a, b, planet, samples = 48) {
  const start = Number(a.longitude), raw = Number(b.longitude) - start;
  let delta = ((raw + 540) % 360) - 180;
  if (Math.abs(delta) < 1e-9 && Math.abs(raw) > 1e-9) delta = raw > 0 ? 180 : -180;
  const end = start + delta,
    north = planet.editorProjection === 'north',
    outer = north ? Math.min(a.latitude, b.latitude) : Math.max(a.latitude, b.latitude),
    inner = north ? Math.max(a.latitude, b.latitude) : Math.min(a.latitude, b.latitude),
    points = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    points.push(polarForward(start + delta * t, outer, planet));
  }
  for (let i = samples; i >= 0; i--) {
    const t = i / samples;
    points.push(polarForward(start + delta * t, inner, planet));
  }
  return points;
}

export function selectionBox(a, b, planet) {
  if (polarMode(planet)) {
    const polygon = polarSelectionPolygon(a, b, planet),
      x = Math.min(...polygon.map((q) => q.x)), y = Math.min(...polygon.map((q) => q.y)),
      x2 = Math.max(...polygon.map((q) => q.x)), y2 = Math.max(...polygon.map((q) => q.y));
    return {
      x, y, w: x2 - x, h: y2 - y,
      polarPolygon: polygon,
      geographicBounds: {
        west: Math.min(a.longitude, b.longitude), east: Math.max(a.longitude, b.longitude),
        south: Math.min(a.latitude, b.latitude), north: Math.max(a.latitude, b.latitude),
      },
    };
  }
  let west = Math.min(a.longitude, b.longitude),
    east = Math.max(a.longitude, b.longitude);
  // Choose the shorter arc, including selections which cross the date line.
  if (east - west > 180) [west, east] = [east, west + 360];
  // Latitude increases northward.  The previous min/max assignment inverted
  // these bounds, producing a negative projected height; local planet edits
  // then failed with “地图尺寸无效” even though the two corners were valid.
  const north = Math.min(MAX_LATITUDE, Math.max(a.latitude, b.latitude)),
    south = Math.max(-MAX_LATITUDE, Math.min(a.latitude, b.latitude));
  const top = projectCoordinate(west, north, planet),
    bottom = projectCoordinate(east, south, planet);
  // Normalize projected coordinates as well as geographic bounds.  Wrapped
  // longitudes and projection implementations may return the two corners in
  // either screen order; a negative width/height makes local edit mode reject
  // an otherwise valid selection.
  return {
    x: Math.min(top.x, bottom.x),
    y: Math.min(top.y, bottom.y),
    w: Math.abs(bottom.x - top.x),
    h: Math.abs(bottom.y - top.y),
    west, east, north, south,
  };
}
function clipSegment(a, b, box) {
  let lo = 0,
    hi = 1;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t);
    else hi = Math.min(hi, t);
    if (lo > hi) return null;
  }
  if (hi - lo < 1e-12) return null;
  return [
    { x: a.x + lo * dx, y: a.y + lo * dy, t: lo },
    { x: a.x + hi * dx, y: a.y + hi * dy, t: hi },
  ];
}
function insidePolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}
function polygonArea(polygon) {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}
function clipSegmentPolygon(a, b, polygon) {
  const dx = b.x - a.x, dy = b.y - a.y, cuts = [0, 1];
  for (let i = 0; i < polygon.length; i++) {
    const c = polygon[i], d = polygon[(i + 1) % polygon.length],
      ex = d.x - c.x, ey = d.y - c.y,
      denominator = dx * ey - dy * ex;
    if (Math.abs(denominator) < 1e-12) continue;
    const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / denominator,
      u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denominator;
    if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) cuts.push(t);
  }
  cuts.sort((x, y) => x - y);
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1], hi = cuts[i], mid = (lo + hi) / 2;
    if (!insidePolygon({ x: a.x + dx * mid, y: a.y + dy * mid }, polygon)) continue;
    return [
      { x: a.x + dx * lo, y: a.y + dy * lo, t: lo },
      { x: a.x + dx * hi, y: a.y + dy * hi, t: hi },
    ];
  }
  return null;
}
export function cropMap(source, box) {
  if (box.w <= 0 || box.h <= 0) throw Error('请选择有宽度和高度的区域');
  const target = createProject();
  target.name = source.name + ' · 截取';
  target.extent = { width: box.w, height: box.h };
  target.styles = structuredClone(source.styles);
  target.defaults = structuredClone(source.defaults);
  target.extensions.display = structuredClone(source.extensions.display || {});
  if(source.extensions.customLayers)target.extensions.customLayers=structuredClone(source.extensions.customLayers);
  if(source.extensions.stylePolicies)target.extensions.stylePolicies=structuredClone(source.extensions.stylePolicies);
  if(source.extensions.styleTheme)target.extensions.styleTheme=structuredClone(source.extensions.styleTheme);
  if(source.extensions.layerOrder)target.extensions.layerOrder=structuredClone(source.extensions.layerOrder);
  // Layer visibility, exclusive-view and opacity are project state.  Keep
  // them with a geographic crop so entering local edit mode does not silently
  // re-enable hidden/transparent bottom maps when the crop is opened.
  target.extensions.layers = structuredClone(source.extensions.layers || {});
  target.extensions.planetOrigin = { planet: structuredClone(source.extensions.planet), box };
  const world = source.extent.width;
  const tolerance = source.coordinateSystem?.type === 'planet' ? 0.01 : 1e-8;
  const matchedPlacement = matchingMapPlacement(source, source.extensions.planet, box);
  const coverage = localScatterCoverage(source.extensions.facilityScatter, box, 1 / (matchedPlacement?.scale || 1));
  const polarClip = box.polarPolygon?.length >= 3 && box.w > 1e-6 && box.h > 1e-6 && polygonArea(box.polarPolygon) > 1e-3
    ? box.polarPolygon : null;
  const derived = new Map(),
    emitted = [],
    intact = new Set(),
    referenceIds = new Map();
  const add = (original, paths, parameters = null) => {
    const f = detachFeature(original, { shape: 'authored' });
    f.id = uid();
    delete f.attachment;
    if(!source.references.some(reference=>reference.id===f.extensions?.svgSource?.refId&&reference.svgMarkup))delete f.extensions?.svgSource;
    delete f.extensions?.boundaryGaps;
    const make = (points) =>
      points.map((q) => {
        const id = uid();
        target.nodes[id] = { x: q.x - box.x, y: q.y - box.y };
        return id;
      });
    f.nodes = make(paths[0]);
    f.holes = paths.slice(1).map(make);
    f.spans = [];
    // cropMap stores local coordinates.  Keep smart-member baselines and
    // captured endpoint target paths in that same local frame; otherwise a
    // cropped smart road is immediately interpreted as a hand-edited member.
    transformFeatureFrame(f, 1, -box.x, -box.y);
    if (parameters)
      for (const span of original.spans || []) {
        const indexes = [original.nodes.indexOf(span.from), original.nodes.indexOf(span.to)].sort((a, b) => a - b);
        const ids = parameters
          .map((t, i) => (t >= indexes[0] - 1e-8 && t <= indexes[1] + 1e-8 ? i : -1))
          .filter((i) => i >= 0);
        if (ids.length >= 2) f.spans.push({ ...span, id: uid(), from: f.nodes[ids[0]], to: f.nodes[ids.at(-1)] });
      }
    f.routeMembers = [];
    lockNewRailway(target, f);
    target.features.push(f);
    if (!derived.has(original.id)) derived.set(original.id, []);
    derived.get(original.id).push(f);
    emitted.push({ original, f });
  };
  for (const f of source.features) {
    for (const offset of box.x + box.w > world ? [0, world] : [0]) {
      const paths = rings(f).map((r) => r.map((id) => ({ ...source.nodes[id], x: source.nodes[id].x + offset })));
      if (!polarClip && !offset && (matchedPlacement || paths.every(path => path.every(q =>
        q.x >= box.x - tolerance && q.x <= box.x + box.w + tolerance &&
        q.y >= box.y - tolerance && q.y <= box.y + box.h + tolerance)))) {
        const feature = detachFeature(f, { shape: 'authored' });
        for (const id of new Set([...(feature.nodes || []), ...(feature.holes || []).flat()])) {
          const point = source.nodes[id];
          const { geographic, ...rest } = point;
          target.nodes[id] ??= { ...rest, x: point.x - box.x, y: point.y - box.y };
        }
        transformFeatureFrame(feature, 1, -box.x, -box.y);
        intact.add(feature.id);
        derived.set(f.id, [feature]);
        emitted.push({ original: f, f: feature });
        target.features.push(feature);
        continue;
      }
      if (f.geometry === 'point') {
        const q = paths[0][0];
        if (q.x >= box.x && q.x <= box.x + box.w && q.y >= box.y && q.y <= box.y + box.h) add(f, paths);
        continue;
      }
      if (f.geometry === 'polygon') {
        const rectangle = [
          [
            [box.x, box.y],
            [box.x + box.w, box.y],
            [box.x + box.w, box.y + box.h],
            [box.x, box.y + box.h],
            [box.x, box.y],
          ],
        ];
        const shape = paths.map((r) => {
          const pts = r.map((q) => [q.x, q.y]);
          return [...pts, pts[0]];
        });
        const clip = polarClip
          ? [[...polarClip.map((q) => [q.x, q.y]), [polarClip[0].x, polarClip[0].y]]]
          : rectangle;
        for (const poly of globalThis.polygonClipping.intersection(shape, clip))
          add(
            f,
            poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))),
          );
      } else {
        let chain = [],
          params = [];
        const flush = () => {
          if (chain.length >= 2) add(f, [chain], params);
          chain = [];
          params = [];
        };
        for (let i = 1; i < paths[0].length; i++) {
          const hit = polarClip
            ? clipSegmentPolygon(paths[0][i - 1], paths[0][i], polarClip)
            : clipSegment(paths[0][i - 1], paths[0][i], box);
          if (!hit) {
            flush();
            continue;
          }
          const [a, b] = hit;
          if (chain.length && Math.hypot(chain.at(-1).x - a.x, chain.at(-1).y - a.y) > 1e-6) flush();
          if (!chain.length) {
            chain.push(a);
            params.push(i - 1 + a.t);
          }
          chain.push(b);
          params.push(i - 1 + b.t);
          if (b.t < 1) flush();
        }
        flush();
      }
    }
  }
  // An offset carriageway can intersect a crop while its design centreline
  // remains just outside the crop rectangle.  Keep that source feature as a
  // complete local path whenever a materialised smart member was emitted;
  // without it the member's parent binding is lost as soon as the crop is
  // opened for editing.
  const emittedSmartParents = new Set(
    emitted
      .map(({ original }) => original.extensions?.smartPart?.parent)
      .filter(Boolean),
  );
  for (const parentId of emittedSmartParents) {
    if (derived.has(parentId)) continue;
    const original = source.features.find((feature) => feature.id === parentId);
    if (!original || original.geometry !== 'line') continue;
    const points = (original.nodes || []).map((id) => source.nodes[id]).filter(Boolean);
    if (points.length >= 2) add(original, [points]);
  }
  for (const { original, f } of emitted) {
    f.routeMembers = (original.routeMembers || []).flatMap((id) => (derived.get(id) || []).map((g) => g.id));
  }
  // cropMap gives every emitted fragment a fresh local identity.  Smart-road
  // bindings are identity based, so leaving the old parent/node IDs here
  // makes a cropped member look like an ordinary road and causes the runtime
  // to generate a duplicate carriageway on the next edit.
  const nearestNode = (feature, point) => {
    let best = null;
    for (const id of feature?.nodes || []) {
      const q = target.nodes[id];
      if (!q || !point) continue;
      const distance = Math.hypot(q.x - point.x, q.y - point.y);
      if (!best || distance < best.distance) best = { id, distance };
    }
    return best?.id;
  };
  const parentFragmentFor = (id, feature) => {
    const candidates = derived.get(id) || [];
    if (candidates.length < 2) return candidates[0] || null;
    const point = feature?.nodes?.[0] && target.nodes[feature.nodes[0]];
    if (!point) return candidates[0];
    return candidates.reduce((best, candidate) => {
      const distance = Math.min(...(candidate.nodes || []).map((nodeId) => {
        const q = target.nodes[nodeId];
        return q ? Math.hypot(q.x - point.x, q.y - point.y) : Infinity;
      }));
      return !best || distance < best.distance ? { candidate, distance } : best;
    }, null)?.candidate || candidates[0];
  };
  for (const { original, f } of emitted) {
    const parentId = f.extensions?.smartPart?.parent;
    if (parentId) {
      const parent = parentFragmentFor(parentId, f);
      if (parent) f.extensions.smartPart.parent = parent.id;
    }
    if (intact.has(f.id)) continue;
    const ownOriginalPoints = (original.nodes || []).map((id) => source.nodes[id]).filter(Boolean);
    const ownPoint = (id) => source.nodes[id] || null;
    for (const part of [f.extensions?.smartPart, ...(f.extensions?.additionalSmartParts || [])].filter(Boolean)) {
      const parent = part.parent && target.features.find((candidate) => candidate.id === part.parent);
      if (Array.isArray(part.baseline)) {
        part.baseline = part.baseline.map((entry) => {
          const point = { x: entry.x, y: entry.y };
          const nodeId = nearestNode(f, point);
          const sourceId = parent && nearestNode(parent, point);
          return {
            ...entry,
            ...(nodeId ? { nodeId } : {}),
            ...(sourceId ? { sourceNodeId: sourceId } : {}),
          };
        }).filter((entry) => entry.nodeId);
      }
    }
    if (f.extensions?.smartRoad?.nodeLinks) {
      const pointsById = new Map(ownOriginalPoints.map((point, index) => [original.nodes[index], point]));
      f.extensions.smartRoad.nodeLinks = Object.fromEntries(Object.entries(f.extensions.smartRoad.nodeLinks).map(([key, value]) => {
        const match = key.match(/^(.*):(\d+):(\d+)$/), point = match && pointsById.get(match[1]);
        return [match && point ? `${nearestNode(f, { x: point.x - box.x, y: point.y - box.y }) || match[1]}:${match[2]}:${match[3]}` : key, value];
      }));
    }
    for (const targetRecord of Object.values(f.extensions?.smartEndTargets || {})) {
      const point = ownPoint(targetRecord.nodeId);
      if (point) targetRecord.nodeId = nearestNode(f, { x: point.x - box.x, y: point.y - box.y }) || targetRecord.nodeId;
      if (targetRecord.targetId) targetRecord.targetId = parentFragmentFor(targetRecord.targetId, f)?.id || targetRecord.targetId;
    }
  }
  // Apply the same remap to every emitted part, including secondary bindings
  // on a joined physical path.  Some joined members are emitted through a
  // different fragment than their first binding and therefore do not pass
  // through the single-part loop above.
  const localFeatureIds = new Set(target.features.map((feature) => feature.id));
  for (const feature of target.features) {
    for (const part of [feature.extensions?.smartPart, ...(feature.extensions?.additionalSmartParts || [])].filter(Boolean)) {
      if (!part.parent || localFeatureIds.has(part.parent)) continue;
      const parent = parentFragmentFor(part.parent, feature);
      if (parent) part.parent = parent.id;
    }
  }
  for(const relation of source.relations.filter(r=>isAdministrativeRelation(r))){
    if(isLegacyAdministrativeRelation(relation)){
      for(const a of derived.get(relation.a)||[])for(const b of derived.get(relation.b)||[])
        target.relations.push({...structuredClone(relation),id:a.id===relation.a&&b.id===relation.b?relation.id:uid(),a:a.id,b:b.id});
      continue;
    }
    const placeId=administrativePlaceId(relation),place=(derived.get(placeId)||[])[0],members=[];
    let complete=true;
    for(const member of relation.members||[]){
      const id=memberId(member);
      if(member.type==='node'){
        // 标签节点跟随被裁出的地名片段。
        if(!place?.nodes?.[0]){complete=false;break;}
        members.push({...member,ref:place.nodes[0]});
      }else if(member.type==='way'){
        const parts=derived.get(id)||[];
        if(!parts.length){complete=false;break;}
        for(const part of parts)members.push({...member,ref:part.id});
      }else{complete=false;break;}
    }
    if(!complete||!members.length)continue;
    target.relations.push({
      ...structuredClone(relation),id:place&&place.id===placeId?relation.id:uid(),members,
      ...(place?{extensions:{...(structuredClone(relation.extensions)||{}),
        administrative:{...(relation.extensions?.administrative||{}),placeId:place.id}}}:{}),
    });
  }
  // Multipolygon area members are real ways on the member layer; cropping must
  // carry the relation so the extracted area still renders as one polygon.
  for (const relation of source.relations.filter((r) => relationTypeOf(r) === 'multipolygon')) {
    const members = [];
    let complete = true;
    for (const member of relation.members || []) {
      if (member.type !== 'way') { complete = false; break; }
      const parts = derived.get(memberId(member)) || [];
      if (!parts.length) { complete = false; break; }
      for (const part of parts) members.push({ ...structuredClone(member), ref: part.id });
    }
    if (!complete || !members.length) continue;
    const outer = members.find((member) => member.role !== 'inner') || members[0];
    const id = `${outer.ref}:multipolygon`;
    target.relations.push({
      ...structuredClone(relation),
      id: target.relations.some((item) => item.id === id) ? uid() : id,
      members,
    });
  }
  target.extensions.lineOverlaps = (source.extensions.lineOverlaps || []).flatMap(relation =>
    (derived.get(relation.above) || []).flatMap(above =>
      (derived.get(relation.below) || []).map(below => ({ ...relation, above: above.id, below: below.id }))));
  if (source.extensions.platformLayout) transferPlatformLayout(source, target,
    new Map([...derived].map(([id, records]) => [id, records[0].id])), new Map(),
    { x: -box.x, y: -box.y, scale: 1 });
  // Keep references clipped to the extracted canvas; image crops are encoded as
  // normalized source rectangles so no full-resolution bitmap allocation is needed.
  for (const original of source.references) {
    for (const offset of box.x + box.w > world ? [0, world] : [0]) {
      if (matchedPlacement && !offset && !original.projectionMesh && !box.polarPolygon) {
        const clipped = clipPlanarReference(original, box);
        if (!clipped) continue;
        const reference = structuredClone(clipped);
        reference.x -= box.x;
        reference.y -= box.y;
        if (reference.clipPolygon) reference.clipPolygon = reference.clipPolygon.map(point =>
          ({ ...point, x: point.x - box.x, y: point.y - box.y }));
        if (reference.sourceReferenceId === reference.id) delete reference.sourceReferenceId;
        delete reference.planetReference;
        referenceIds.set(original.id, [original.id]);
        target.references.push(reference);
        continue;
      }
      let r = { ...original, x: original.x + offset,
        ...(original.clipPolygon?{clipPolygon:original.clipPolygon.map(q=>({x:q.x+offset,y:q.y}))}:{}) };
      if(r.rotation||r.shearX||r.shearY||r.flipX||r.flipY){
        r=cropAffineReference(r,box);if(!r)continue;
      }
      const x = Math.max(box.x, r.x),
        y = Math.max(box.y, r.y),
        right = Math.min(box.x + box.w, r.x + r.width),
        bottom = Math.min(box.y + box.h, r.y + r.height);
      if (right <= x || bottom <= y) continue;
      if (r.kind === 'vector' && !r.svgMarkup) continue;
      const crop = r.crop || { x: 0, y: 0, w: 1, h: 1 };
      const referenceId = uid();
      if (!referenceIds.has(r.id)) referenceIds.set(r.id, []);
      referenceIds.get(r.id).push(referenceId);
      target.references.push({
        ...structuredClone(r),
        id: referenceId,
        // Keep the atlas identity through clipped local windows so writeback
        // can replace the original raster instead of accumulating a duplicate
        // every time the same area is edited.
        sourceReferenceId: r.sourceReferenceId || r.id,
        x: x - box.x,
        y: y - box.y,
        width: right - x,
        height: bottom - y,
        crop: {
          x: crop.x + ((x - r.x) / r.width) * crop.w,
          y: crop.y + ((y - r.y) / r.height) * crop.h,
          w: ((right - x) / r.width) * crop.w,
          h: ((bottom - y) / r.height) * crop.h,
        },
        ...(box.polarPolygon ? {
          clipPolygon: box.polarPolygon.map((q) => ({ x: q.x - box.x, y: q.y - box.y })),
        } : {}),
      });
    }
  }
  for(const feature of target.features) {
    const tracked=feature.extensions?.svgSource;
    if(tracked) {
      const reference=referenceIds.get(tracked.refId)?.[0];
      if(reference)tracked.refId=reference;
      else delete feature.extensions.svgSource;
    }
  }
  // Crop references receive new IDs so they can coexist with the source
  // project. Remap per-reference visibility, exclusive-view and opacity keys
  // to every wrapped copy created at a date line.
  const sourceLayers = source.extensions?.layers || {},
    mappedHidden = new Set(), mappedLocked = new Set(), mappedOpacity = {};
  for (const key of sourceLayers.hidden || []) {
    if (!key.startsWith('reference:')) { mappedHidden.add(key); continue; }
    for (const id of referenceIds.get(key.slice(10)) || []) mappedHidden.add(referenceLayerKey(id));
  }
  for (const key of sourceLayers.locked || []) {
    if (!key.startsWith('reference:')) { mappedLocked.add(key); continue; }
    for (const id of referenceIds.get(key.slice(10)) || []) mappedLocked.add(referenceLayerKey(id));
  }
  for (const [key, value] of Object.entries(sourceLayers.opacity || {})) {
    if (!key.startsWith('reference:')) { mappedOpacity[key] = value; continue; }
    for (const id of referenceIds.get(key.slice(10)) || []) mappedOpacity[referenceLayerKey(id)] = value;
  }
  const mappedView = sourceLayers.viewOnly?.startsWith?.('reference:')
    ? referenceIds.get(sourceLayers.viewOnly.slice(10))?.[0]
    : null;
  target.extensions.layers = {
    ...target.extensions.layers,
    hidden: [...mappedHidden],
    locked: [...mappedLocked],
    opacity: mappedOpacity,
    viewOnly: mappedView ? referenceLayerKey(mappedView) : sourceLayers.viewOnly || null,
  };
  const engineeringOwners = new Map([...derived].map(([id, features]) => [id, features.map(f => f.id)]));
  if (matchedPlacement)
    for (const scope of Object.values(matchedPlacement.routeIndex || {}))
      for (const owners of Object.values(scope))
        for (const id of owners) if (!engineeringOwners.has(id)) engineeringOwners.set(id, [id]);
  copyEngineering(source,target,{x:-box.x,y:-box.y},engineeringOwners);
  if (matchedPlacement) {
    Object.assign(target.extensions, structuredClone(matchedPlacement.workspaceState || {}));
    target.extensions.planetWorkspaceScale = matchedPlacement.scale || 1;
    target.extensions.planetOrigin.editMode = 'full-geometry';
    target.extensions.administrativeOrigin = { featureIds: target.features.map(feature => feature.id) };
    const originalLayers = matchedPlacement.layers || {};
    for (const key of ['hidden', 'locked']) {
      const original = new Set(originalLayers[key] || []), current = new Set(target.extensions.layers[key]);
      if (original.has(REFERENCE_GROUP)) {
        current.add(REFERENCE_GROUP);
        for (const id of referenceIds.keys())
          if (!original.has(referenceLayerKey(id))) current.delete(referenceLayerKey(id));
      }
      for (const id of original)
        if (id.startsWith('reference:') && !referenceIds.has(id.slice(10))) current.add(id);
      target.extensions.layers[key] = [...original].filter(id => current.delete(id)).concat([...current]);
    }
    const originalOpacity = Object.fromEntries(Object.entries(originalLayers.opacity || {})
      .filter(([id]) => !id.startsWith('reference:') || !referenceIds.has(id.slice(10))));
    target.extensions.layers.opacity = { ...originalOpacity, ...target.extensions.layers.opacity };
    if (Object.hasOwn(originalOpacity, REFERENCE_GROUP) && originalOpacity[REFERENCE_GROUP] > 0 &&
        !Object.hasOwn(sourceLayers.opacity || {}, REFERENCE_GROUP))
      for (const id of referenceIds.keys()) {
        const key = referenceLayerKey(id);
        if (Object.hasOwn(target.extensions.layers.opacity, key))
          target.extensions.layers.opacity[key] /= originalOpacity[REFERENCE_GROUP];
      }
    const scale = 1 / (matchedPlacement.scale || 1);
    if (scale !== 1) {
      target.extent.width *= scale;
      target.extent.height *= scale;
      for (const point of Object.values(target.nodes)) { point.x *= scale; point.y *= scale; }
      for (const feature of target.features) transformFeatureFrame(feature, scale);
      for (const [id, style] of Object.entries(target.styles))
        transformFeatureFrame({ style, styleRanges: target.extensions.display?.styleRanges?.[id] }, scale);
      for (const reference of target.references) {
        for (const key of ['x', 'y', 'width', 'height']) reference[key] *= scale;
        for (const point of reference.clipPolygon || []) { point.x *= scale; point.y *= scale; }
      }
      copyEngineering(source,target,{x:-box.x*scale,y:-box.y*scale,scale},engineeringOwners);
      if (source.extensions.platformLayout) transferPlatformLayout(source,target,
        new Map([...derived].map(([id, records]) => [id, records[0].id])), new Map(),
        { x: -box.x * scale, y: -box.y * scale, scale });
    }
    for (const feature of target.features)
      if (feature.extensions?.planetRoadScale === matchedPlacement.scale) delete feature.extensions.planetRoadScale;
    if (source.extensions.planetWorkspaceParent && target.extensions.engineeringGuides)
      target.extensions.engineeringOrigin = {
        projectId: source.extensions.planetWorkspaceParent,
        projection: structuredClone(source.extensions.planet),
        guideIds: Object.fromEntries(Object.entries(target.extensions.engineeringGuides)
          .map(([scope, guides]) => [scope, guides.map(guide => guide.id)])),
        baseline: structuredClone(target.extensions.engineeringGuides),
      };
    if (matchedPlacement.id) for (const [id, point] of Object.entries(target.nodes)) {
      const native = source.extensions.planetNativeNodes?.[id];
      if (native?.[0] === matchedPlacement.id) {
        point.x = native[1];
        point.y = native[2];
      }
    }
    for (const [id, point] of Object.entries(matchedPlacement.unownedNodes || {}))
      target.nodes[id] ??= structuredClone(point);
    restorePlacementOrder(target.features, matchedPlacement);
  }
  if (coverage) target.extensions.facilityScatter = coverage;
  else delete target.extensions.facilityScatter;
  return target;
}
