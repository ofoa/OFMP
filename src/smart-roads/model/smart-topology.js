import { connectRoads, roadConnectionIndex } from '../../editor/model/model.js';
import { disconnectLineAt, insertAt, mergeLinesAtNodes, splitLineAt } from '../../editor/geometry/geometry.js';
import { detachNode } from '../../editor/geometry/bridges.js';
import { atDistance, measure } from '../../editor/geometry/line-math.js';
import { insertSmartRoadMemberNode, reflowSmartRoadMembers, syncSmartRoadTopology } from './member-reflow.js';
import { persistentSmartPart, smartMemberParts, smartMemberViews, joinSmartMemberBindings } from './smart-member.js';
import { deriveSmartProject } from './derived-project.js';
import { detachRoadPart } from './detach-part.js';
import { applyPropertyView, ensureProperties, propertyView } from '../../editor/model/properties.js';
import { crossSection } from '../geometry/cross-section.js';
import { offsetPath } from '../geometry/offset-path.js';
import { syncRoadPartWidth, syncRoadPartTraffic, syncDetachedRoadParts } from './profile.js';
import { syncSmartRoadProperty } from './member-properties.js';
import {claimJoinedMemberGap,claimMergedMemberGap} from './member-join.js';
import {inheritSmartEndTargets} from '../geometry/end-target.js';

const EPSILON = 1e-7;

const memberPoint = (project, feature, local) => {
  const path = measure(feature.nodes.map((id) => project.nodes[id]).filter(Boolean));
  return atDistance(path, Math.max(0, Math.min(1, local)) * path.length);
};

const sourceAt = (part, local) => {
  const from = Number(part.sourceFrom ?? 0),
    to = Number(part.sourceTo ?? 1);
  return from + (part.sourceReversed ? 1 - local : local) * (to - from);
};

function placeMemberOnHalf(project, feature, original, parent, split, side) {
  const oldFrom = Number(original.sourceFrom ?? 0),
    oldTo = Number(original.sourceTo ?? 1),
    map = side === 'left' ? (value) => value / split : (value) => (value - split) / (1 - split),
    globalFrom = side === 'left' ? oldFrom : Math.max(split, oldFrom),
    globalTo = side === 'left' ? Math.min(split, oldTo) : oldTo,
    part = feature.extensions.smartPart;
  part.parent = parent.id;
  part.sourceFrom = Math.max(0, Math.min(1, map(globalFrom)));
  part.sourceTo = Math.max(part.sourceFrom, Math.min(1, map(globalTo)));
  const oldBaseline = new Map((original.baseline || []).map((entry) => [entry.nodeId, entry]));
  part.baseline = feature.nodes.flatMap((nodeId, index) => {
    const saved = oldBaseline.get(nodeId);
    if (!saved) {
      if (index !== 0 && index !== feature.nodes.length - 1) return [];
      const point = project.nodes[nodeId];
      return [{ ...point, nodeId, fraction: index ? 1 : 0 }];
    }
    const parentFraction = map(sourceAt(original, Number(saved.fraction || 0))),
      width = part.sourceTo - part.sourceFrom,
      forward = width > EPSILON ? (parentFraction - part.sourceFrom) / width : 0,
      fraction = part.sourceReversed ? 1 - forward : forward;
    return [{ ...saved, nodeId, fraction: Math.max(0, Math.min(1, fraction)) }];
  });
}

function splitRemovedIntervals(records, split, side) {
  const map = side === 'left' ? (value) => value / split : (value) => (value - split) / (1 - split);
  return (records || []).flatMap((record) => {
    const from = Math.max(Number(record.from ?? 0), side === 'left' ? 0 : split),
      to = Math.min(Number(record.to ?? 1), side === 'left' ? split : 1);
    return to - from > EPSILON ? [{ ...record, from: map(from), to: map(to) }] : [];
  });
}

// Split the editable centreline and every persistent physical member at the
// same source station. Runtime-only bands are generated independently for the
// two new sources; materialised bands remain ordinary paths and keep their
// manual edits on the appropriate half.
export function splitSmartRoadAt(project, feature, nodeId) {
  if (!feature?.extensions?.smartRoad?.enabled) return splitLineAt(project, feature, nodeId);
  const sourcePath = measure(feature.nodes.map((id) => project.nodes[id]).filter(Boolean)),
    index = feature.nodes.indexOf(nodeId);
  if (index <= 0 || index >= feature.nodes.length - 1 || !sourcePath.length) throw Error('请选择线路中间的节点');
  const split = sourcePath.stations[index] / sourcePath.length,
    bandCuts = new Map(
      crossSection(project, feature, feature.style?.widthM).map((band) => {
        const offset = measure(offsetPath(sourcePath.points, band.offset, { withSourceIndex: true }));
        const at = offset.points.findIndex((point) => point.sourceIndex === index);
        return [band.id, at >= 0 && offset.length ? offset.stations[at] / offset.length : split];
      }),
    ),
    members = project.features
      .map((item) => ({ item, part: persistentSmartPart(item) }))
      .filter(({ part }) => part?.parent === feature.id && ['main', 'side', 'area', 'path'].includes(part.role)),
    removed = structuredClone(feature.extensions.smartRoadRemovedMembers || []),
    other = splitLineAt(project, feature, nodeId);
  feature.extensions.smartRoadRemovedMembers = splitRemovedIntervals(removed, split, 'left');
  other.extensions.smartRoadRemovedMembers = splitRemovedIntervals(removed, split, 'right');

  for (const { item, part } of members) {
    const original = structuredClone(part),
      cut = bandCuts.get(part.band) ?? split,
      from = Number(original.sourceFrom ?? 0),
      to = Number(original.sourceTo ?? 1);
    if (to <= cut + EPSILON) {
      placeMemberOnHalf(project, item, original, feature, cut, 'left');
      continue;
    }
    if (from >= cut - EPSILON) {
      placeMemberOnHalf(project, item, original, other, cut, 'right');
      continue;
    }
    // A centreline station is not an offset-path arc-length fraction. Locate
    // the cut through its durable vertex relation, including on edited paths.
    const linked = original.baseline?.find(
        (entry) => entry.sourceNodeId === nodeId && item.nodes.includes(entry.nodeId),
      ),
      local =
        linked?.fraction ?? (original.sourceReversed ? 1 - (cut - from) / (to - from) : (cut - from) / (to - from)),
      boundary = linked?.nodeId || insertAt(project, item, memberPoint(project, item, local)),
      tail = splitLineAt(project, item, boundary),
      left = original.sourceReversed ? tail : item,
      right = original.sourceReversed ? item : tail;
    placeMemberOnHalf(project, left, original, feature, cut, 'left');
    placeMemberOnHalf(project, right, original, other, cut, 'right');
  }
  return other;
}

export function disconnectSmartRoadAt(project, feature, nodeId) {
  if (!feature?.extensions?.smartRoad?.enabled) return disconnectLineAt(project, feature, nodeId);
  const index = feature.nodes.indexOf(nodeId);
  if (index <= 0 || index >= feature.nodes.length - 1) {
    const result = disconnectLineAt(project, feature, nodeId);
    // `disconnectLineAt` may detach a shared endpoint and assign the source
    // a new physical node ID.  Reflow through the common identity path so
    // every persistent member follows that logical endpoint immediately.
    reflowSmartRoadMembers(project, feature);
    syncSmartRoadTopology(project);
    return result;
  }
  const other = splitSmartRoadAt(project, feature, nodeId);
  detachNode(project, other, nodeId);
  const leftNodes = new Set(
    project.features.filter((item) => persistentSmartPart(item)?.parent === feature.id).flatMap((item) => item.nodes),
  );
  for (const item of project.features.filter((item) => persistentSmartPart(item)?.parent === other.id))
    for (const id of [item.nodes[0], item.nodes.at(-1)]) if (leftNodes.has(id)) detachNode(project, item, id);
  syncSmartRoadTopology(project);
  feature.style = { ...feature.style, endCap: 'butt' };
  other.style = { ...other.style, startCap: 'butt' };
  return [feature, other];
}

const reverseRange = (record) => ({ ...record, from: 1 - Number(record.to ?? 1), to: 1 - Number(record.from ?? 0) });

function joinMemberHalves(project, a, b, pa, pb) {
  // A binding may own an interior interval of an already joined physical
  // path. Only whole-path endpoints can be merged without cutting off the
  // other bindings. Never infer the joint from the primary binding alone.
  const endpoint=(f,p,end)=>{
    const ids=new Set((p.baseline||[]).map(q=>q.nodeId));
    const nodes=f.nodes.filter(id=>ids.has(id));
    return end?nodes.at(-1):nodes[0];
  };
  const nodeA=endpoint(a,pa,!pa.sourceReversed),nodeB=endpoint(b,pb,!!pb.sourceReversed);
  if(![a.nodes[0],a.nodes.at(-1)].includes(nodeA)||![b.nodes[0],b.nodes.at(-1)].includes(nodeB))return false;
  mergeLinesAtNodes(project, a, b, nodeA, nodeB);
  claimMergedMemberGap(a,pa,pb);
  return true;
}

function reverseMemberSource(part) {
  const from = Number(part.sourceFrom ?? 0),
    to = Number(part.sourceTo ?? 1);
  part.sourceFrom = 1 - to;
  part.sourceTo = 1 - from;
  part.sourceReversed = !part.sourceReversed;
}

// Join two compatible smart-road centrelines while retaining every physical
// member as a normal saved path. Members are re-ranged onto the combined
// source instead of being deleted and regenerated; this preserves local path
// edits and prevents a later repaint from creating a coincident replacement.
export function mergeSmartRoadsAtNodes(project, first, second, nodeA, nodeB) {
  if (first === second) {
    const joined = mergeLinesAtNodes(project, first, second, nodeA, nodeB);
    if (first.extensions?.smartRoad?.enabled) reflowSmartRoadMembers(project, first);
    return joined;
  }
  let smartA = !!first?.extensions?.smartRoad?.enabled,
    smartB = !!second?.extensions?.smartRoad?.enabled;
  if ((smartA && smartMemberParts(second).length) || (smartB && smartMemberParts(first).length))
    throw Error('中心线与派生道路不能合并；请分别选择中心线或派生道路');
  if (!smartA && !smartB) return mergeLinesAtNodes(project, first, second, nodeA, nodeB);
  const endpointTargets=[...Object.values(first.extensions?.smartEndTargets||{}),...Object.values(second.extensions?.smartEndTargets||{})].map(record=>structuredClone(record));
  if (first.category !== second.category) throw Error('不同道路类型应保留为两个对象');
  // A plain road of the same type is a valid continuation of a smart road.
  // Promote only its source semantics; its existing nodes remain the source
  // centreline and no geometry is replaced during this transaction.  The
  // runtime then derives the formerly plain interval with the same profile,
  // while already materialised members on the smart half keep their edits.
  if (smartA !== smartB) {
    const template = smartA ? first : second;
    const ordinary = smartA ? second : first;
    ordinary.extensions ??= {};
    ordinary.extensions.smartRoad = structuredClone(template.extensions.smartRoad);
    applyPropertyView(ordinary, {
      ...propertyView(ordinary),
      oneway:
        template.extensions.smartRoad.mode === 'oneway'
          ? template.extensions.smartRoad.onewayDirection === '-1'
            ? '-1'
            : 'yes'
          : 'no',
    });
    ensureProperties(ordinary);
    smartA = smartB = true;
  }
  const indexA = first.nodes.indexOf(nodeA),
    indexB = second.nodes.indexOf(nodeB);
  if (![0, first.nodes.length - 1].includes(indexA) || ![0, second.nodes.length - 1].includes(indexB))
    throw Error('合并智能道路时请选择两条道路的端点');
  const family = new Set([first.id, second.id]);
  const local = {
    ...project,
    features: project.features.filter(
      (item) => family.has(item.id) || smartMemberParts(item).some((part) => family.has(part.parent)),
    ),
  };
  const scene = deriveSmartProject(local);
  for (const child of scene.features) {
    const part = child.extensions?.smartPart;
    if (
      [first.id, second.id].includes(part?.parent) &&
      child.geometry === 'line' &&
      ['main', 'side', 'path'].includes(part.role) &&
      !persistentSmartPart(child)
    )
      detachRoadPart(project, scene, child);
  }
  const originalMembers = new Map(
    project.features.flatMap((item) =>
      smartMemberParts(item).map((part) => [
        part,
        { category: item.category, width: item.style?.widthM, offset: Number(part.offset || 0) },
      ]),
    ),
  );
  // Selection order is authoritative. A merge is a deliberate request to
  // continue the first road, so the second source adopts its cross-section
  // before its source ranges are joined.
  const secondLinks = second.extensions.smartRoad.nodeLinks;
  const oldProfile={...second.extensions.smartRoad,nodeLinks:undefined},newProfile={...first.extensions.smartRoad,nodeLinks:undefined};
  second.extensions.smartRoad = { ...structuredClone(first.extensions.smartRoad), nodeLinks: secondLinks || {} };
  second.style = structuredClone(first.style || {});
  applyPropertyView(second, propertyView(first));
  ensureProperties(second);
  syncDetachedRoadParts(project,second,project.features.flatMap(smartMemberViews));
  if(JSON.stringify(oldProfile)!==JSON.stringify(newProfile))reflowSmartRoadMembers(project, second);

  const lengthA = measure(first.nodes.map((id) => project.nodes[id]).filter(Boolean)).length,
    lengthB = measure(second.nodes.map((id) => project.nodes[id]).filter(Boolean)).length,
    gap=Math.hypot(project.nodes[nodeA].x-project.nodes[nodeB].x,project.nodes[nodeA].y-project.nodes[nodeB].y),
    total = lengthA + gap + lengthB;
  if (total < EPSILON) throw Error('道路长度无效');
  const membersA = project.features
      .flatMap((item) => smartMemberParts(item).map((part) => ({ item, part })))
      .filter(({ part }) => part?.parent === first.id),
    membersB = project.features
      .flatMap((item) => smartMemberParts(item).map((part) => ({ item, part })))
      .filter(({ part }) => part?.parent === second.id),
    reverseA = indexA === 0,
    reverseB = indexB === second.nodes.length - 1;
  let removedA = structuredClone(first.extensions.smartRoadRemovedMembers || []),
    removedB = structuredClone(second.extensions.smartRoadRemovedMembers || []);
  if (reverseA) {
    for (const { part } of membersA) reverseMemberSource(part);
    removedA = removedA.map(reverseRange);
  }
  if (reverseB) {
    for (const { part } of membersB) reverseMemberSource(part);
    removedB = removedB.map(reverseRange);
  }

  const bands = crossSection(project, first, first.style?.widthM);
  for (const [members, reverse] of [
    [membersA, reverseA],
    [membersB, reverseB],
  ])
    for (const { item, part } of members) {
      const offset = originalMembers.get(part).offset * (reverse ? -1 : 1);
      const component = part.band.replace(/(?:Left|Right)$/, '');
      const compatible = (band) =>
        band.role === part.role && (part.role === 'main' || band.id.replace(/(?:Left|Right)$/, '') === component);
      const band =
        bands.find((band) => compatible(band) && Math.abs(band.offset - offset) < EPSILON) ||
        bands.find((band) => compatible(band) && Math.sign(band.offset) === Math.sign(offset));
      if (band) {
        part.band = band.id;
        part.offset = band.offset;
        syncRoadPartWidth(item, part, band);
        syncRoadPartTraffic(first, item, part, band);
      }
    }

  const identified =
    nodeA !== nodeB &&
    Math.hypot(project.nodes[nodeA].x - project.nodes[nodeB].x, project.nodes[nodeA].y - project.nodes[nodeB].y) < 1e-6;
  mergeLinesAtNodes(project, first, second, nodeA, nodeB);
  inheritSmartEndTargets(first,endpointTargets);
  // Geometry joins may identify coincident source endpoints. Retain the
  // second source's durable links, coalescing only that identified endpoint;
  // otherwise an unchanged incoming vertex receives a fresh physical ID.
  const links = (first.extensions.smartRoad.nodeLinks ??= {}),
    linkMap = new Map();
  for (const [key, link] of Object.entries(second.extensions.smartRoad.nodeLinks || {})) {
    if (links[key] && links[key] !== link) linkMap.set(link, links[key]);
    else links[key] = link;
  }
  for (const { part } of membersB)
    for (const entry of part.baseline || []) {
      if (identified && entry.sourceNodeId === nodeB) entry.sourceNodeId = nodeA;
      if (linkMap.has(entry.sourceLinkId)) entry.sourceLinkId = linkMap.get(entry.sourceLinkId);
    }
  const boundary = lengthA / total,secondStart=(lengthA+gap)/total,secondScale=lengthB/total;
  for (const { part } of membersA) {
    part.sourceFrom *= boundary;
    part.sourceTo *= boundary;
  }
  for (const { part } of membersB) {
    part.parent = first.id;
    part.sourceFrom = secondStart + part.sourceFrom * secondScale;
    part.sourceTo = secondStart + part.sourceTo * secondScale;
  }
  for (const key of Object.keys(propertyView(first))) syncSmartRoadProperty(project, first, key);
  first.extensions.smartRoadRemovedMembers = [
    ...removedA.map((record) => ({ ...record, from: record.from * boundary, to: record.to * boundary })),
    ...removedB.map((record) => ({
      ...record,
      from: secondStart + record.from * secondScale,
      to: secondStart + record.to * secondScale,
    })),
  ];
  // Members can already be one physical path when their centrelines are
  // joined later. Claim only a genuine consecutive joint in that path.
  for(const {item:a,part:pa} of membersA)
    for(const {item:b,part:pb} of membersB)
      if(a===b&&Math.abs(pa.sourceTo-boundary)<EPSILON&&Math.abs(pb.sourceFrom-secondStart)<EPSILON)
        claimJoinedMemberGap(a,pa,pb);
  const usedB = new Set();
  for (const { item: a, part: pa } of membersA) {
    if(!project.features.includes(a))continue;
    if(membersB.some(record=>record.item===a))continue;
    if (a.geometry !== 'line' || Math.abs(pa.sourceTo - boundary) > EPSILON) continue;
    const match = membersB.find(({ item: b, part: pb }) => {
      return (
        b !== a &&
        project.features.includes(b) &&
        !membersA.some(record=>record.item===b) &&
        !usedB.has(b.id) &&
        b.geometry === 'line' &&
        Math.abs(pb.sourceFrom - secondStart) < EPSILON &&
        pa.role === pb.role &&
        pa.band === pb.band &&
        // The second family has already adopted the selected source profile.
        // Compare its effective current cross-section, not the old widths and
        // offsets captured before that adoption.
        a.category === b.category &&
        Math.abs(Number(a.style?.widthM) - Number(b.style?.widthM)) < EPSILON &&
        Math.abs(Number(pa.offset) - Number(pb.offset)) < EPSILON
      );
    });
    if (match) {
      if(joinMemberHalves(project, a, match.item,pa,match.part))usedB.add(match.item.id);
    }
  }
  for (const item of new Set([...membersA, ...membersB].map((record) => record.item)))
    if(project.features.includes(item)&&smartMemberParts(item).length>1)joinSmartMemberBindings(item,smartMemberParts(item));
  reflowSmartRoadMembers(project, first);
  // Physical bridge/tunnel intervals belong to persistent child paths.
  // Re-merging centre lines must not reconstruct or repartition those spans.
  return first;
}

// Connect one editable source line and then mirror every newly inserted
// crossing node into the untouched physical members of every affected smart
// road. Keeping this transaction outside the renderer prevents a repaint or
// click from changing topology.
export function connectSmartRoadCrossings(project, feature, context = null, options) {
  if (!feature) return [];
  const local = context?.candidates
    ? {
        ...project,
        viewportSource: project,
        features: [...new Set([feature, ...context.candidates, ...(context.children || [])])],
      }
    : project;
  if (!feature.extensions?.smartRoad?.enabled) {
    connectRoads(project, feature, roadConnectionIndex(local), options);
    return [feature.id];
  }
  feature.extensions.smartEndTargets ??= {};
  // Never add a topology node to the centreline. Materialise each generated
  // physical band once, then run the ordinary-road topology operation on
  // those real paths. The runtime suppresses their corresponding generated
  // intervals, so this cannot produce a second coincident carriageway.
  // This is a topology pass, not a source edit. Reflow here would move or
  // remove pre-existing vertices just after an append-only continuation and
  // make the committed geometry differ from its preview. Source geometry
  // and profile edits already reflow their inherited intervals explicitly.
  const scene = deriveSmartProject(local);
  const generated = (scene.smartBands?.get(feature.id) || []).filter((item) => {
    const part = item.extensions?.smartPart;
    return part && ['main', 'side', 'path'].includes(part.role);
  });
  const materialized = generated.map((child) => detachRoadPart(project, scene, child, context)).filter(Boolean);
  const members = (
    context?.candidates ? [...new Set([...(context.children || []), ...materialized])] : project.features
  ).filter((item) => persistentSmartPart(item) && smartMemberParts(item).some(
    part => part.parent === feature.id && ['main', 'side', 'path'].includes(part.role),
  ));
  // Offset carriageways can cross short paths that never approach the
  // editing centreline. Query again using the actual member geometry.
  const nearby = context?.candidatesFor ? members.flatMap(context.candidatesFor) : [];
  const indexed = context?.candidates
    ? { ...local, features: [...new Set([...local.features, ...members, ...nearby])] }
    : project;
  const index = roadConnectionIndex(indexed);
  for (const member of members) connectRoads(project, member, index, options);
  return members.map((member) => member.id);
}
