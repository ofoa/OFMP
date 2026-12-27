import { category } from '../model/model.js';
import { isRoad, isRail } from '../model/catalog.js';
import { resolvedStyle, withStyleResolutionCache, lineFamily } from '../model/style-resolver.js';
import { deriveSmartProject } from '../../smart-roads/model/derived-project.js';
import { minorPaths } from './options.js';
import { joinedRoadEnds } from '../render/junction-terminals.js';
import { osmZoom } from '../state/settings.js';
import { buildingUse } from '../scatter/context-geometry.js';
import { drivingSide } from '../model/driving-side.js';
import { isAdministrativeBoundary } from '../model/administrative-semantics.js';
import { RAIL_TRANSFER_POINTS } from '../scatter/bus.js';
import { read } from '../entities/tag-keys.js';
import { resolveField, freeTag } from '../model/properties.js';

const fieldOf = (feature, key) =>
  resolveField(feature.category, key) || freeTag(key);

// Send geometry and physical widths once per content revision, never project
// images, atlas blocks, history or style packs on every mouse movement.
export function fillSnapshot(...args) {
  return withStyleResolutionCache(() => prepareFillSnapshot(...args));
}
function prepareFillSnapshot(project, revision = 0, scale = 1, excludedIds = []) {
  const scene = deriveSmartProject(project, revision),
    features = [],
    roadNodes = new Map(),
    excluded = new Set(excludedIds);
  const physicalWidth = (f) => {
    const s = resolvedStyle(project, f);
    return Number(f.style?.widthM ?? s.widthM) || (Number(s.widthPx) > 0 ? Number(s.widthPx) / scale : 1);
  };
  const joined = joinedRoadEnds(
    scene,
    scene.features,
    physicalWidth,
    (f) => {const style=resolvedStyle(project,f,osmZoom(scale));return lineFamily(f,style)==='road'&&style.casingPattern!=='none';},
    revision + ':' + scale,
  );
  for (const f of joined) {
    if (excluded.has(f.id) || f.extensions?.smartRoad?.enabled || f.geometry === 'point') continue;
    const c = category(f.category),
      group = c?.group;
    let role = isRoad(f.category)
      ? minorPaths.has(f.category)
        ? 'path'
        : 'road'
      : isRail(f.category)
        ? 'rail'
        : isAdministrativeBoundary(f, project)
          ? 'admin'
          : group === '建筑'
            ? 'building'
            : group === '用地'
              ? 'land'
              : group === '水系'
                ? f.category === 'island'
                  ? 'island'
                  : f.geometry === 'polygon'
                    ? 'water'
                    : 'waterLine'
                : null;
    if (!role) continue;
    const rings = [f.nodes, ...(f.holes || [])].map((ids) =>
      ids
        .map((id) => scene.nodes[id])
        .filter(Boolean)
        .map(({ x, y }) => ({ x, y })),
    );
    if (rings[0].length < 2) continue;
    const s = resolvedStyle(project, f),
      railWidth = 3.5,
      widthM =
        role === 'admin'
          ? 0
          : role === 'rail'
            ? railWidth
            : Number(f.style?.widthM ?? s.widthM) || (Number(s.widthPx) > 0 ? Number(s.widthPx) / scale : 1);
    const spans = (f.spans || []).map((span) => {
      const a = f.nodes.indexOf(span.from), b = f.nodes.indexOf(span.to);
      return { min: Math.min(a, b), max: Math.max(a, b), level: span.level, kind: span.kind };
    });
    const levels = [],
      kinds = rings[0].slice(1).map((_, i) => {
        const span = spans.find(({ min, max }) => i >= min && i < max);
        levels.push(span?.level ?? f.level ?? 0);
        return span?.kind || f.structure || 'ground';
      });
    if (f.geometry === 'line' && ['road', 'path'].includes(role)) {
      for (const [i, id] of f.nodes.entries()) {
        const before = i > 0 ? i - 1 : i;
        const after = i < kinds.length ? i : i - 1;
        if (kinds[before] !== 'ground' || kinds[after] !== 'ground' || levels[before] !== levels[after]) continue;
        const point = scene.nodes[id];
        if (point) roadNodes.set(id, { point, level: levels[after], feature: f.id });
      }
    }
    features.push({
      id: f.id,
      category: f.category,
      role,
      geometry: f.geometry,
      rings,
      widthM,
      kinds,
      levels,
      level: f.level ?? 0,
      roundabout: read(f, freeTag('junction')) === 'roundabout',
      ...(['road', 'path'].includes(role)
        ? {
            oneway: read(f, fieldOf(f, 'oneway')) || 'no',
            name: f.name || read(f, freeTag('name')) || '',
            ref: read(f, fieldOf(f, 'ref')) || '',
            drivingSide: drivingSide(project, f),
            access: read(f, fieldOf(f, 'access')) || 'yes',
            motorroad: read(f, freeTag('motorroad')) || 'no',
            indoor: read(f, freeTag('indoor')) || 'no',
            location: read(f, freeTag('location')) || 'surface',
          }
        : {}),
      ...(role === 'building' ? { hostUse: buildingUse(f) } : {}),
      startCap: f.style?.startCap || s.startCap || 'round',
      endCap: f.style?.endCap || s.endCap || 'round',
    });
  }
  const facilities = scene.features
    .filter(
      (f) =>
        f.geometry === 'point' &&
        (['bank', 'crossing', 'mall', 'department_store'].includes(f.category) || RAIL_TRANSFER_POINTS.has(f.category)) &&
        !excluded.has(f.id),
    )
    .map((f) => ({
      id: f.id,
      category: f.category,
      point: { ...scene.nodes[f.nodes[0]] },
    }));
  const surfaceConnections = [];
  for (const { point, level, feature } of roadNodes.values()) {
    for (const peer of point.crossingPeers || []) {
      const other = roadNodes.get(peer.node);
      if (!other || other.feature === feature || other.level === level) continue;
      // Parts can be split or merged after the link was created. Resolve the
      // live peer node, rather than the historical feature ID in the record.
      if (Math.hypot(point.x - other.point.x, point.y - other.point.y) > 1e-7) continue;
      surfaceConnections.push({ x: point.x, y: point.y, levels: [level, other.level], features: [feature, other.feature] });
    }
  }
  return { extent: { ...project.extent }, features, facilities, surfaceConnections };
}
