import { allNodes } from './rings.js';
import { copySmartRelationships, pasteSmartRelationships } from '../../smart-roads/model/clipboard.js';
import { materializeSVG } from '../import/svg-source.js';
import { uid, category, removeFeature, removeFeatures } from '../model/model.js';
import { ensureProperties, propertyFields, applyPropertyView, propertyView } from '../model/properties.js';
import { detachFeature } from '../model/detach.js';
import { isRail, isRoad, osmHighway, defaultLevel } from '../model/catalog.js';
import { lockNewRailway } from '../model/railway-lock.js';
import { remapNodes } from './bridges.js';
import { osmTagMap, osmTagObject, read, write } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import {
  persistentSmartPart,
  smartMemberPart,
  smartMemberParts,
  joinSmartMemberBindings,
} from '../../smart-roads/model/smart-member.js';
import { translateSmartMemberBaselines, reflowSmartRoadMembers } from '../../smart-roads/model/member-reflow.js';
import { liveMemberEndpointPeers } from '../../smart-roads/model/member-attachments.js';
import { initializeObjectPaint, resolvedStyle, objectPropertyAllowed } from '../model/style-resolver.js';
import { releaseSmartEndTargets, incomingEndTargetRoads } from '../../smart-roads/geometry/end-target.js';
import { drawingRoadProfile, roadProfile, smartRoadAllowed } from '../../smart-roads/model/profile.js';
import { connectSmartRoadCrossings } from '../../smart-roads/model/smart-topology.js';
import { nextDrivingSide } from '../model/driving-side.js';
import { addFeatures } from '../runtime/feature-adapter.js';
import { pasteRelations, relationsForCopy } from '../relation/commands.js';
import {
  administrativePlaceId,
  isAdministrativeRelation,
  isLegacyAdministrativeRelation,
} from '../model/administrative-semantics.js';
import { memberId, relationMembers } from '../model/relation-model.js';

const widthKeys = new Set(['widthM', 'widthPx', 'screenFloorPx', 'innerWidthRatio', 'secondaryWidthRatio']);

function assignCategoryIdentity(feature, target, destination) {
  const previous = category(feature.category);
  feature.category = target;
  feature.tags ??= {};
  const map = osmTagMap(feature.tags);
  for (const [key, value] of Object.entries(previous?.osm || {}))
    if (!Object.hasOwn(destination.osm || {}, key) && map.get(key) === value) map.delete(key);
  for (const [key, value] of Object.entries(destination.osm || {})) map.set(key, value);
}

// A locked attribute is dormant, not deleted. Rendering filters it through
// the destination policy; enabling that attribute later restores its value.
function styleForDestination(p, style, target) {
  return structuredClone(style || {});
}

function inheritedDestinationStyle(p, feature, target) {
  const destination = category(target),
    source = resolvedStyle(p, feature),
    remembered = structuredClone(p.defaults?.[target]?.style || {}),
    inherited = structuredClone(feature.style || {});
  // Metric widths, fixed screen strokes, icon sizes and polygon borders are
  // different attributes. Never carry one into another geometry's width slot.
  for (const key of widthKeys) delete inherited[key];
  delete inherited.width;
  if (destination.geometry === 'line' && objectPropertyAllowed(p, { category: target }, 'widthM')) {
    const metricSource =
      feature.geometry === 'line' &&
      !(Number(source.widthPx) > 0) &&
      objectPropertyAllowed(p, feature, 'widthM') &&
      Number(source.widthM) > 0;
    inherited.widthM = metricSource
      ? source.widthM
      : (remembered.widthM ?? p.styles?.[target]?.widthM ?? destination.widthM);
    delete remembered.widthPx;
  }
  if (destination.geometry !== feature.geometry) {
    for (const key of [
      'iconSvg',
      'iconSizePx',
      'iconShape',
      'fillPattern',
      'areaStrokeWidthPx',
      'lineFamily',
      'renderMode',
    ])
      delete inherited[key];
  }
  return styleForDestination(p, { ...remembered, ...inherited }, target);
}

function moveGroup(p, ids, indexes = null) {
  const selected = new Set(ids);
  if (indexes?.lookup && indexes.childrenOf) {
    for (const id of ids) {
      const parent = indexes.lookup(id);
      if (!parent?.extensions?.smartRoad?.enabled) continue;
      for (const childId of indexes.childrenOf.get(id) || []) {
        const part = persistentSmartPart(indexes.lookup(childId));
        if (part && ['main', 'side', 'area', 'path'].includes(part.role)) selected.add(childId);
      }
    }
    return selected;
  }
  const smartParents = new Set(
    p.features
      .filter((feature) => selected.has(feature.id) && feature.extensions?.smartRoad?.enabled)
      .map((feature) => feature.id),
  );
  if (!smartParents.size) return selected;
  for (const feature of p.features) {
    // A junction ring/turn is a junction member, not a movable continuation
    // of just one parent road. `junction: 'approach'`, however, is still an
    // ordinary carriageway that belongs to the parent and must move with it.
    if (
      smartMemberParts(feature).some(
        (part) => ['main', 'side', 'area', 'path'].includes(part.role) && smartParents.has(part.parent),
      )
    )
      selected.add(feature.id);
  }
  return selected;
}

export function moveObjects(p, ids, delta, gesture = null) {
  let work = gesture?.work;
  if (!work || work.project !== p) {
    const indexes = gesture?.indexes;
    const group = moveGroup(p, ids, indexes);
    const objects = indexes?.lookup
      ? [...group].map(indexes.lookup).filter(Boolean)
      : p.features.filter((f) => group.has(f.id));
    const smartParents = new Set(
      objects.filter((feature) => feature.extensions?.smartRoad?.enabled).map((feature) => feature.id),
    );
    if (objects.some((feature) => feature.extensions?.svgSource)) materializeSVG(p, [...group]);
    {
      const nodes = new Set(objects.flatMap(allNodes));
      const outside = indexes?.nodeOwners
        ? null
        : new Set(p.features.filter((f) => !group.has(f.id)).flatMap(allNodes));
      const replacements = new Map();
      for (const id of nodes)
        if (
          outside
            ? outside.has(id)
            : indexes.sourceSVGNodes?.has(id) ||
              [...(indexes.nodeOwners.get(id) || [])].some((owner) => !group.has(owner))
        ) {
          const next = uid();
          p.nodes[next] = { ...p.nodes[id] };
          replacements.set(id, next);
        }
      for (const f of objects) remapNodes(f, replacements);
    }
    const nodeIds = new Set(objects.flatMap(allNodes));
    let lookup = indexes?.lookup;
    for (const member of objects) {
      if (!smartMemberParts(member).some(part => smartParents.has(part.parent))) continue;
      for (const id of member.nodes) {
        if (!p.nodes[id]?.crossingPeers?.some(peer => peer.endpoint)) continue;
        if (!lookup) {
          const byId = new Map(p.features.map(feature => [feature.id, feature]));
          lookup = id => byId.get(id);
        }
        for (const peer of liveMemberEndpointPeers(p, member, id, lookup))
          nodeIds.add(peer.node);
      }
    }
    work = {
      project: p,
      objects,
      smartParents,
      objectIds: new Set(objects.map(f=>f.id)),
      dependentRoads: incomingEndTargetRoads(p,objects.map(f=>f.id)),
      nodeIds: [...nodeIds],
      relations: p.relations.filter(
        (relation) => relation.type === 'crossing' && group.has(relation.a) && group.has(relation.b),
      ),
    };
    if (gesture) gesture.work = work;
  }
  const { objects, smartParents, nodeIds, relations } = work;
  for (const f of objects)
    for (const target of Object.values(f.extensions?.smartEndTargets || {}))
      if (work.objectIds.has(target.targetId))
      for (const q of target.path || []) {
        q.x += delta.x;
        q.y += delta.y;
      }
  for (const f of objects)
    for (const region of f.extensions?.roadCuts || []) {
      if (region.points)
        for (const q of region.points) {
          q.x += delta.x;
          q.y += delta.y;
        }
      else {
        region.x += delta.x;
        region.y += delta.y;
      }
    }
  for (const id of nodeIds) {
    p.nodes[id].x += delta.x;
    p.nodes[id].y += delta.y;
  }
  const released=[...new Set([...objects,...work.dependentRoads])].filter(f=>releaseSmartEndTargets(p,f));
  translateSmartMemberBaselines(p, smartParents, delta, objects);
  for (const f of released) if(f.extensions?.smartRoad?.enabled)reflowSmartRoadMembers(p,f);
  for (const r of relations) {
    r.anchor.x += delta.x;
    r.anchor.y += delta.y;
  }
}

// Apply a geometric transform to a selection as one unit.  The selection is
// materialized through the same move preparation used by pointer drags first,
// so shared nodes are cloned before a rotation or scale can affect an
// unselected neighbour.  This keeps the property panel and direct dragging on
// the same topology rules.
export function transformObjects(p, ids, { center, scaleX = 1, scaleY = 1, rotation = 0 } = {}) {
  const gesture = {};
  moveObjects(p, ids, { x: 0, y: 0 }, gesture);
  const work = gesture.work;
  if (!work?.nodeIds?.length) return null;
  const points = work.nodeIds.map((id) => p.nodes[id]).filter(Boolean);
  const origin = center || {
    x: (Math.min(...points.map((q) => q.x)) + Math.max(...points.map((q) => q.x))) / 2,
    y: (Math.min(...points.map((q) => q.y)) + Math.max(...points.map((q) => q.y))) / 2,
  };
  const radians = (Number(rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const apply = (q) => {
    const x = origin.x + (q.x - origin.x) * Number(scaleX || 1);
    const y = origin.y + (q.y - origin.y) * Number(scaleY || 1);
    return {
      x: origin.x + (x - origin.x) * cos - (y - origin.y) * sin,
      y: origin.y + (x - origin.x) * sin + (y - origin.y) * cos,
    };
  };
  for (const id of work.nodeIds) {
    const q = p.nodes[id];
    if (q) Object.assign(q, apply(q));
  }
  for (const f of work.objects) {
    for (const target of Object.values(f.extensions?.smartEndTargets || {}))
      if (work.objectIds.has(target.targetId))
      for (const q of target.path || []) Object.assign(q, apply(q));
    for (const region of f.extensions?.roadCuts || []) {
      if (region.points) for (const q of region.points) Object.assign(q, apply(q));
      else if (Number.isFinite(region.x) && Number.isFinite(region.y)) Object.assign(region, apply(region));
    }
    for(const part of smartMemberParts(f))for(const q of part.baseline||[])Object.assign(q,apply(q));
  }
  for (const f of new Set([...work.objects,...work.dependentRoads]))
    if(releaseSmartEndTargets(p, f)&&f.extensions?.smartRoad?.enabled)reflowSmartRoadMembers(p,f);
  for (const relation of work.relations) Object.assign(relation.anchor, apply(relation.anchor));
  return work;
}
const isMultipolygon = (relation) =>
  relation?.type === 'multipolygon' || read(relation, freeTag('type')) === 'multipolygon';

// Clipboard records are detached and file-shaped. Live handles use the runtime
// shape so the computed view survives the copy; plain records keep their
// authored values only.
const clipboardFeature = (feature) =>
  detachFeature(feature, { shape: feature?.__ref ? 'runtime' : 'authored' });
const clipboardRelation = (relation) => {
  const copy = structuredClone(relation);
  if (copy.tags) copy.tags = osmTagObject(copy.tags);
  return copy;
};

export function copyObjects(p, ids, { relationIds = [] } = {}) {
  const requested = new Set(ids || []);
  const explicitRelations = new Set(relationIds);
  const candidates = (p.relations || []).filter((relation) =>
    isMultipolygon(relation) &&
    (explicitRelations.has(relation.id) ||
      relationMembers(p, relation).some((member) =>
        member.type === 'way' && requested.has(memberId(member)))));
  // When copying an outer directly, prefer the holed relation it belongs to
  // over unrelated parent/overlay relations that also reference the same way.
  const holed = explicitRelations.size ? [] : candidates.filter((relation) =>
    relationMembers(p, relation).some((member) => member.type === 'way' && member.role === 'inner'));
  const compositeRelations = explicitRelations.size
    ? candidates.filter((relation) => explicitRelations.has(relation.id))
    : holed.length ? holed : candidates;
  const compositeMemberIds = new Set();
  for (const relation of compositeRelations)
    for (const member of relationMembers(p, relation))
      if (member.type === 'way') compositeMemberIds.add(memberId(member));
  const selected = moveGroup(p, [...new Set([...requested, ...compositeMemberIds])]),
    members = [...selected];
  const features = p.features
    .filter((f) => selected.has(f.id))
    .map((f) => ({ ...clipboardFeature(f), style: { ...p.styles[f.category], ...f.style } }));
  if (!features.length) throw Error('请先选择对象');
  if (compositeRelations.length)
    for (const feature of features)
      if (compositeMemberIds.has(feature.id)) {
        // New composite members must not keep the copied member's parent
        // assembly/relation identity. The copied relation is their only parent.
        delete feature.extensions?.smartPart;
        delete feature.extensions?.detachedFrom;
      }
  const nodes = Object.fromEntries([...new Set(features.flatMap(allNodes))].map((id) => [id, { ...p.nodes[id] }]));
  return {
    format: 'ofmp-object-clipboard',
    version: 1,
    selection: compositeRelations.length ? [...members] : [...(ids || [])],
    preserveLayers: compositeRelations.length > 0,
    ...copySmartRelationships(p, members),
    features,
    nodes,
    relations: compositeRelations.length
      ? compositeRelations.map(clipboardRelation)
      : relationsForCopy(p, members).map(clipboardRelation),
    lineOverlaps: structuredClone(
      (p.extensions.lineOverlaps || []).filter((r) => selected.has(r.above) && selected.has(r.below)),
    ),
  };
}
export function pasteObjects(p, clip, offset, { target = null } = {}) {
  if (clip?.format !== 'ofmp-object-clipboard' || clip.version !== 1 || !Array.isArray(clip.features) || !clip.nodes)
    throw Error('剪贴板中没有有效对象');
  const nodes = new Map(),
    features = new Map();
  for (const [id, q] of Object.entries(clip.nodes)) {
    if (![q.x, q.y].every(Number.isFinite)) throw Error('剪贴板坐标无效');
    const next = uid();
    nodes.set(id, next);
    p.nodes[next] = { x: q.x + offset.x, y: q.y + offset.y };
  }
  const copies = structuredClone(clip.features);
  const smartOrigins = new Map(
    copies
      .map((f) => [f.id, f.extensions?.smartRoad?.enabled ? f.id : smartMemberPart(f)?.parent])
      .filter(([, id]) => id),
  );
  const pastedSmartOrigins = new Map();
  const copiedSourceLinks = new Map();
  for (const f of copies) {
    const next = uid();
    if (smartOrigins.has(f.id)) pastedSmartOrigins.set(next, smartOrigins.get(f.id));
    features.set(f.id, next);
    f.id = next;
    delete f.extensions?.svgSource;
    // 粘贴是新建对象：不能复用服务器的 OSM id，否则导出会出现重复 id。
    f.oid = null;
    f.osm = null;
    remapNodes(f, nodes);
    if (f.extensions?.smartRoad?.nodeLinks) {
      const links = new Map();
      for (const key of Object.keys(f.extensions.smartRoad.nodeLinks)) {
        const old = f.extensions.smartRoad.nodeLinks[key];
        if (!links.has(old)) links.set(old, uid());
        f.extensions.smartRoad.nodeLinks[key] = links.get(old);
      }
      copiedSourceLinks.set(f.id, links);
    }
    for (const part of smartMemberParts(f))
      for (const entry of part.baseline || []) {
        entry.x += offset.x;
        entry.y += offset.y;
      }
    // Imported and older paths may carry a stale, invisible span whose
    // boundary was removed by an earlier node edit. A paste must never write
    // such a dangling reference into the destination project.
    f.spans = (f.spans || [])
      .filter(
        (span) =>
          ['bridge', 'tunnel', 'ground'].includes(span.kind) &&
          span.from !== span.to &&
          f.nodes.includes(span.from) &&
          f.nodes.includes(span.to),
      )
      .map((span) => ({ ...span, id: uid() }));
  }
  for (const f of copies) {
    const bindings = smartMemberParts(f).filter((part) => features.has(part.parent));
    for (const part of bindings) {
      part.parent = features.get(part.parent);
      const links = copiedSourceLinks.get(part.parent);
      for (const entry of part.baseline || [])
        if (links?.has(entry.sourceLinkId)) entry.sourceLinkId = links.get(entry.sourceLinkId);
    }
    joinSmartMemberBindings(f, bindings);
    if (!bindings.length) delete f.extensions?.detachedFrom;
  }
  for (const feature of copies) lockNewRailway(p, feature);
  // Insert first, then keep mutating the live handles: in the layered runtime
  // the plain copies are only templates and no longer see the stored record.
  const inserted = addFeatures(p, copies);
  for(const f of inserted){
    for(const target of Object.values(f.extensions?.smartEndTargets||{}))if(features.has(target.targetId)){
      target.targetId=features.get(target.targetId);
      for(const q of target.path||[]){q.x+=offset.x;q.y+=offset.y;}
    }
    if(releaseSmartEndTargets(p,f)&&f.extensions?.smartRoad?.enabled)reflowSmartRoadMembers(p,f);
  }
  pasteSmartRelationships(p, clip, features);
  p.extensions.lineOverlaps ??= [];
  for (const r of clip.lineOverlaps || []) {
    if (features.has(r.above) && features.has(r.below))
      p.extensions.lineOverlaps.push({ ...r, above: features.get(r.above), below: features.get(r.below) });
  }
  pasteRelations(p, clip.relations, { featureIds: features, nodeIds: nodes, offset });
  if (clip.preserveLayers) return inserted;
  if (target === null) return inserted;
  const explicit = Array.isArray(clip.selection)
    ? new Set(clip.selection.map((id) => features.get(id)))
    : new Set(inserted.map((f) => f.id));
  const sources = new Set(
    inserted.filter((f) => explicit.has(f.id) && f.extensions?.smartRoad?.enabled).map((f) => f.id),
  );
  const selectedCopies = inserted.filter(
    (f) => explicit.has(f.id) && !smartMemberParts(f).some((part) => sources.has(part.parent)),
  );
  return transferObjects(p, selectedCopies, target, {
    preserveAttributes: true,
    smartOrigins: pastedSmartOrigins,
  });
}

// Same-mode reclassification preserves the object's attributes. A change
// between ordinary and smart roads adopts the destination drawing defaults.
export function transferObjects(
  p,
  objects,
  target,
  { preserveAttributes = false, childrenOf = null, lookup = null, smartOrigins = new Map() } = {},
) {
  const c = category(target);
  if (!c) throw Error('目标图层不存在');
  const rememberedTarget = p.defaults?.[target] || {};
  // An unconfigured layer that supports smart roads keeps the incoming mode.
  const targetMode = smartRoadAllowed(p, target)
    ? rememberedTarget.smartRoadEnabled ?? rememberedTarget.smartRoad?.enabled ??
      (rememberedTarget.smartRoad?.mode === 'divided' ? true : undefined)
    : false;
  objects = objects.filter((f) =>
    c.geometry === 'point'
      ? f.geometry === 'point'
      : f.geometry !== 'point' && (c.geometry !== 'polygon' || f.nodes.length >= 3),
  );
  if (objects.some((f) => f.extensions?.svgSource))
    materializeSVG(
      p,
      objects.map((f) => f.id),
    );
  const mainMembers = new Map();
  const convertedIds = new Set();
  if (isRoad(target) && targetMode === false) {
    // Conversion is atomic: keep the explicitly transferred object as the
    // ordinary path, but remove its design source and every other generated
    // member.  Leaving a sibling behind lets the source regenerate geometry
    // over the converted path on the next render.
    const roots = new Set(
      objects
        .filter((f) => f.category !== target)
        .map((f) => f.extensions?.smartRoad?.enabled ? f.id : smartMemberPart(f)?.parent)
        .filter(Boolean),
    );
    const selectedSources = new Set(
      objects.filter((f) => roots.has(f.id) && f.extensions?.smartRoad?.enabled).map((f) => f.id),
    );
    for (const f of objects)
      if (f.category !== target && (roots.has(f.id) || roots.has(smartMemberPart(f)?.parent) || smartOrigins.has(f.id)))
        convertedIds.add(f.id);
    // A selected design source represents one ordinary centreline. Its
    // generated members must not also survive as independent transferred paths.
    objects = objects.filter((f) => !selectedSources.has(smartMemberPart(f)?.parent));
    // Resolve the complete transaction before removing any source: deletion
    // releases its live memberships, so reading them half-way through loses
    // the remaining family and leaves unwanted physical paths behind.
    if (roots.size) {
      const retained = new Set(objects);
      const removed = p.features.filter((feature) => {
        if (retained.has(feature)) return false;
        const parts = smartMemberParts(feature);
        return roots.has(feature.id) || parts.length && parts.every((part) => roots.has(part.parent));
      });
      removeFeatures(p, removed.map((feature) => feature.id));
    }
  }
  const selectedIds = new Set(objects.map((f) => f.id));
  if (c.geometry !== 'line')
    p.relations = p.relations.flatMap((relation) => {
      if (isAdministrativeRelation(relation)) {
        if (isLegacyAdministrativeRelation(relation))
          return !selectedIds.has(relation.a) && !selectedIds.has(relation.b) ? [relation] : [];
        if (selectedIds.has(administrativePlaceId(relation))) return [];
        if (!Array.isArray(relation.members)) return [relation];
        const members = relation.members.filter((member) =>
          !(member.type === 'way' && selectedIds.has(memberId(member))));
        if (!members.some((member) => member.type === 'way')) return [];
        return members.length === relation.members.length ? [relation] : [{ ...relation, members }];
      }
      // 普通关系的 way 成员被移出线类后不再成立。
      if (!Array.isArray(relation.members) || !relation.members.length) return [relation];
      const members = relation.members.filter((member) =>
        !(member.type === 'way' && selectedIds.has(memberId(member))));
      return members.length === relation.members.length ? [relation] : [{ ...relation, members }];
    });
  for (const child of objects) {
    const part = persistentSmartPart(child);
    if (part?.role === 'main' && selectedIds.has(part.parent))
      mainMembers.set(part.parent, [...(mainMembers.get(part.parent) || []), child]);
  }
  if (childrenOf && lookup)
    for (const f of objects)
      if (f.extensions?.smartRoad?.enabled)
        mainMembers.set(f.id, [
          ...new Set([
            ...(mainMembers.get(f.id) || []),
            ...(childrenOf.get(f.id) || [])
              .map(lookup)
              .filter(
                (child) => persistentSmartPart(child)?.parent === f.id && persistentSmartPart(child)?.role === 'main',
              ),
          ]),
        ]);
  const promoted = [];
  for (const f of objects) {
    const wasRailway = f.geometry === 'line' && isRail(f.category);
    const priorProperties = structuredClone(propertyView(f)),
      priorLevel = f.level,
      priorStructure = f.structure,
      wasClosedArea = f.geometry === 'polygon' && !f.openPath,
      destinationStyle = preserveAttributes ? inheritedDestinationStyle(p, f, target) : null;
    const promote = targetMode === true && f.category !== target &&
      isRoad(f.category) && f.geometry === 'line' && !f.extensions?.smartRoad?.enabled &&
      !smartMemberParts(f).length;
    const convertSmartRoad = convertedIds.has(f.id);
    const modeChanged = promote || convertSmartRoad;
    assignCategoryIdentity(f, target, c);
    // The unified SVG path layer preserves whether a path is open or closed.
    f.geometry = target === 'svg_path' ? f.geometry : c.geometry;
    if (!wasRailway) lockNewRailway(p, f);
    f.openPath = false;
    // Removing smart membership changes generation, not the ordinary path's
    // shared attributes. All classification changes use the same inheritance.
    f.style = preserveAttributes && !modeChanged ? destinationStyle : structuredClone(rememberedTarget.style || {});
    // Classification changes retain width, caps and road metadata, but the
    // displayed colour belongs to the destination layer.
    const targetPolicy = p.extensions?.stylePolicies?.[target] || {};
    if (targetPolicy.allowColor === false) {
      for (const key of ['color', 'edgeColor', 'innerColor', 'sleeperColor', 'secondaryColor']) delete f.style[key];
    }
    f.level = preserveAttributes && !modeChanged ? priorLevel : (rememberedTarget.level ?? defaultLevel(target));
    if (modeChanged) {
      const defaults = Object.fromEntries(propertyFields(target)
        .filter(({ defaultValue }) => defaultValue !== null && defaultValue !== '')
        .map(({ key, defaultValue }) => [key, defaultValue]));
      const side = nextDrivingSide(p);
      if (side) defaults.driving_side = side;
      applyPropertyView(f, {
        ...priorProperties,
        ...defaults,
        ...structuredClone(rememberedTarget.properties || {}),
      });
      f.structure = rememberedTarget.structure ?? 'ground';
      for (const key of ['display', 'label', 'styleRanges']) {
        delete f[key];
        if (rememberedTarget.appearance?.[key] !== undefined)
          f[key] = structuredClone(rememberedTarget.appearance[key]);
      }
      if (!rememberedTarget.explicitCaps) f.style.startCap = f.style.endCap = 'round';
    } else if (preserveAttributes) {
      applyPropertyView(f, {
        ...structuredClone(rememberedTarget.properties || {}),
        ...priorProperties,
      });
      f.structure = priorStructure;
    }
    if (c.geometry !== 'line') {
      f.spans = [];
    }
    if (f.geometry === 'polygon' && f.nodes[0] === f.nodes.at(-1)) f.nodes.pop();
    if (f.geometry === 'line' && wasClosedArea && f.nodes[0] !== f.nodes.at(-1)) f.nodes.push(f.nodes[0]);
    delete f.attachment;
    delete f.extensions?.svgSource;
    if (!preserveAttributes) delete f.display?.minZoom;
    if (!preserveAttributes || !isRoad(target) || modeChanged) {
      delete f.extensions?.smartRoad;
      delete f.extensions?.smartPart;
      delete f.extensions?.additionalSmartParts;
      delete f.extensions?.detachedFrom;
    }
    if (convertSmartRoad) {
      for (const key of ['smartRoadSections', 'smartRoadRemovedMembers', 'smartRoadPartOverrides', 'smartEndTargets'])
        delete f.extensions?.[key];
    }
    if (promote) {
      const width = f.style.widthM ?? p.styles?.[target]?.widthM ?? c.widthM;
      const profile = roadProfile({ category: target,
        extensions: { smartRoad: drawingRoadProfile(p, target, width) } }, width);
      f.extensions ??= {};
      delete f.extensions.ordinaryRoad;
      f.extensions.smartRoad = profile;
      f.style.widthM = profile.forwardWidth + profile.backwardWidth;
      write(f, { kind: 'tag', key: 'oneway', defaultValue: 'no' }, 'no');
      promoted.push(f);
    } else if (!convertSmartRoad && !preserveAttributes && targetMode === true && rememberedTarget.smartRoad) {
      f.extensions ??= {};
      f.extensions.smartRoad = structuredClone(p.defaults[target].smartRoad);
    }
    if (isRoad(target)) write(f, { kind: 'tag', key: 'highway' }, osmHighway(target));
    ensureProperties(f);
    if (modeChanged) initializeObjectPaint(p, [f]);
    for (const member of mainMembers.get(f.id) || []) {
      assignCategoryIdentity(member, target, c);
      member.style = styleForDestination(p, member.style, target);
      if (targetPolicy.allowColor === false && !convertedIds.has(member.id)) {
        for (const key of ['color', 'edgeColor', 'innerColor', 'sleeperColor', 'secondaryColor'])
          delete member.style[key];
      } else if (!convertedIds.has(member.id)) member.style.color = f.style.color;
      if (isRoad(target)) write(member, { kind: 'tag', key: 'highway' }, osmHighway(target));
      ensureProperties(member);
    }
  }
  for (const feature of promoted) connectSmartRoadCrossings(p, feature);
  return objects;
}

export function openPolygon(p, f, node) {
  if (f.geometry !== 'polygon' || !f.nodes.includes(node)) throw Error('请选择面边界上的节点');
  const index = f.nodes.indexOf(node),
    copy = uid();
  p.nodes[copy] = { ...p.nodes[node] };
  f.extensions ??= {};
  f.extensions.boundaryGaps ??= [];
  if (!f.openPath) {
    f.nodes = [...f.nodes.slice(index), ...f.nodes.slice(0, index), copy];
    f.extensions.boundaryGaps.push([copy, node]);
  } else {
    f.nodes.splice(index + 1, 0, copy);
    f.extensions.boundaryGaps.push([node, copy]);
  }
  f.openPath = true;
  return copy;
}
