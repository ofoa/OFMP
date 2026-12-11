// Synchronisation between a smart road's editable centreline and its real
// member paths. Untouched intervals use the complete continuous offset of
// the updated source; manually edited intervals retain their physical nodes.
// Nodes in a manually edited interval remain exactly where the mapper put
// them.  This is the boundary that lets normal path editing and smart-road
// editing coexist safely.
import { atDistance, measure, sliceLine, nearestOnPoints } from '../../editor/geometry/line-math.js';
import { offsetPath } from '../geometry/offset-path.js';
import { alignGeneratedEnds, releaseSmartEndTargets, endpointIntersection } from '../geometry/end-target.js';
import { crossSection } from '../geometry/cross-section.js';
import { manualIntervals, bindSourceNodeIds, sourceLinkId, captureGeneratedMemberNodes } from './manual-sections.js';
import { persistentSmartPart, smartMemberParts, smartMemberViews } from './smart-member.js';
import { reverseDirection } from '../../editor/model/properties.js';
import { syncDetachedRoadParts } from './profile.js';
import { liveMemberEndpointPeers, restoreLegacyMemberEndpoints } from './member-attachments.js';

const EPSILON = 1e-7;
const roadBandRoles = new Set(['main', 'side', 'area', 'path']);

// `junction: 'approach'` describes where a normal carriageway reaches a
// junction.  It does not make that carriageway junction-owned.  The latter
// are the ring and connector roles, which have no parent-road baseline to
// reflow.  Keep this distinction in one predicate: a direct road edit before
// or after creating a roundabout must behave identically.
const roadBandMember = (part) => !!part && ['main', 'side', 'area', 'path'].includes(part.role);

const pointsOf = (project, feature) =>
  (feature?.nodes || [])
    .map((id) => project.nodes[id])
    .filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));

const sourceFraction = (part, local) => {
  const from = Number(part.sourceFrom ?? 0);
  const to = Number(part.sourceTo ?? 1);
  return from + (part.sourceReversed ? 1 - local : local) * (to - from);
};

const localFraction = (part, source) => {
  const from = Number(part.sourceFrom ?? 0);
  const width = Number(part.sourceTo ?? 1) - from;
  if (Math.abs(width) < EPSILON) return 0;
  const local = Math.max(0, Math.min(1, (source - from) / width));
  return part.sourceReversed ? 1 - local : local;
};

function currentBand(project, parent, part, bands = null) {
  const width = parent.style?.widthM || project.styles?.[parent.category]?.widthM || 14;
  const list = bands instanceof Map ? bands.values() : bands || crossSection(project, parent, width);
  return [...list].find((band) => band.id === part.band) || null;
}

// The expected centreline for one real child.  It deliberately uses the
// current parent cross-section so changing divided/undivided widths moves
// only inherited geometry; a manually changed section is retained below.
export function expectedMemberPath(project, parent, part, bands = null) {
  const source = pointsOf(project, parent);
  const band = currentBand(project, parent, part, bands);
  if (source.length < 2 || !band) return [];
  const offset = offsetPath(source, band.offset);
  const path = measure(offset);
  if (path.length < EPSILON) return [];
  const from = Math.max(0, Math.min(1, Number(part.sourceFrom ?? 0)));
  const to = Math.max(from, Math.min(1, Number(part.sourceTo ?? 1)));
  const points = alignGeneratedEnds(
    parent,
    sliceLine(path, from * path.length, to * path.length),
    from,
    to,
    source,
    project,
  );
  return part.sourceReversed ? points.reverse() : points;
}

function touches(intervals, fraction) {
  return intervals.some((interval) => fraction >= interval.from - EPSILON && fraction <= interval.to + EPSILON);
}

function baselinePoint(path, local) {
  const measured = path?.points && path?.stations ? path : measure(path);
  return measured.length ? atDistance(measured, Math.max(0, Math.min(1, local)) * measured.length) : null;
}

// A generic shared-node operation may replace a source endpoint with a new
// physical node ID.  Endpoint identity is logical, so repair only the exact
// global endpoint bindings here; interior orphan identities are handled by
// the normal source-station reconciliation and must never be guessed from a
// nearby fraction.
function normalizeEndpointIdentities(parent, members) {
  const start = parent.nodes[0],
    end = parent.nodes.at(-1);
  if (!start || !end) return;
  for (const child of members) {
    const part = persistentSmartPart(child);
    if (!part?.baseline?.length) continue;
    for (const entry of part.baseline) {
      const global = sourceFraction(part, Number(entry.fraction ?? 0));
      if (global <= EPSILON) {
        entry.sourceNodeId = start;
        entry.sourceLinkId = sourceLinkId(null, parent, 0, start);
      } else if (global >= 1 - EPSILON) {
        entry.sourceNodeId = end;
        entry.sourceLinkId = sourceLinkId(null, parent, parent.nodes.length - 1, end);
      }
    }
  }
}

/** Synchronize the durable source identity of every materialised member. */
export function syncSmartRoadTopology(project, changedFeature = null) {
  const parents = project.features.filter(
    (feature) => feature.extensions?.smartRoad?.enabled && feature.geometry === 'line',
  );
  for (const parent of parents) {
    const members = project.features.flatMap(smartMemberViews).filter((feature) => {
      const part = persistentSmartPart(feature);
      return part?.parent === parent.id && roadBandRoles.has(part.role) && feature.geometry === 'line';
    });
    if (!members.length) continue;
    normalizeEndpointIdentities(parent, members);

    // A materialised member is deliberately an independently editable path.
    // Its inserted/deleted nodes are local geometry and must remain local:
    // never infer a source insertion/deletion from a changed member and never
    // manufacture matching nodes on siblings.  The only cross-path repair
    // performed here is endpoint identity normalisation above.  Source-road
    // edits use the explicit source operations below
    // (insertSmartRoadMemberNode/removeSmartRoadMemberNodes/reflow) where the
    // user has asked for whole-road propagation.
  }
}

// An untouched member must look exactly like a freshly generated band after
// source nodes are inserted, removed, or moved. Updating old normalized
// fractions in place lets a former corner drift to the wrong side of a new
// corner and can create the triangular fold shown by users. Reconcile the
// whole inherited path while reusing node IDs, so topology and selection stay
// stable and no coincident replacement path is created.
function removeCrossingPeers(project, peers, child, lookup, changed) {
  const source = child._smartMemberOwner || child;
  for (const peer of peers) {
    if (peer.endpoint || project.nodes[peer.node]?.generatedFor !== source.id) continue;
    const road = lookup?.(peer.road) || project.features.find(f => f.id === peer.road);
    if (road && removeCollinearCrossing(project, peer.node, road, child)) changed?.add(road.id);
  }
}

function removeAbandonedCrossing(project, id, child, nodeOwners, lookup, changed) {
  const point = project.nodes[id], source = child._smartMemberOwner || child;
  if (point?.crossingPeers) {
    removeCrossingPeers(project, point.crossingPeers, child, lookup, changed);
    return;
  }
  if (point?.generatedBy !== 'road-crossing' || point.generatedFor !== source.id) return;
  const owners = nodeOwners
    ? [...(nodeOwners.get(id) || [])].map((ownerId) => lookup?.(ownerId) || project.features.find((f) => f.id === ownerId))
    : project.features.filter((feature) => feature.nodes?.includes(id));
  const remaining = owners.filter((feature) => feature && feature !== source && feature.nodes?.includes(id));
  if (remaining.length === 1 && removeCollinearCrossing(project, id, remaining[0], child))
    changed?.add(remaining[0].id);
}

function removeCollinearCrossing(project, id, road, child) {
  // A different smart family's saved topology is owned by that family.
  // Leaving a now-collinear junction is harmless; deleting it here would
  // let edits to one disconnected source rewrite the other source's paths.
  if (persistentSmartPart(road)?.parent && persistentSmartPart(road).parent !== persistentSmartPart(child)?.parent)
    return;
  const at = road.nodes.indexOf(id);
  if (at <= 0 || at >= road.nodes.length - 1 || (road.spans || []).some((span) => span.from === id || span.to === id))
    return;
  const a = project.nodes[road.nodes[at - 1]],
    b = project.nodes[id],
    c = project.nodes[road.nodes[at + 1]];
  if (
    !a ||
    !b ||
    !c ||
    Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) >
      EPSILON * Math.max(1, Math.hypot(c.x - a.x, c.y - a.y))
  )
    return;
  road.nodes.splice(at, 1);
  return true;
}

function reconcileInheritedPath(
  project,
  parent,
  child,
  part,
  expected,
  changed,
  nodeOwners = null,
  svgNodes = null,
  lookup = null,
  manual = [],
  liveOwners = null,
) {
  if (expected.points.length < 2) return false;
  const oldNodes = [...child.nodes];
  const oldNodeSet = new Set(oldNodes);
  const oldBaseline = Array.isArray(part.baseline) ? part.baseline : [];
  const oldEntries = new Map(oldBaseline.map((entry) => [entry.nodeId, entry]));
  const planned = expected.points.map((point, index) => ({
    x: point.x,
    y: point.y,
    fraction: expected.length
      ? expected.stations[index] / expected.length
      : index / Math.max(1, expected.points.length - 1),
  }));
  bindSourceNodeIds(project, parent, part, planned);
  const retainedAnchors = new Map(),
    bySource = new Map(planned.filter((p) => p.sourceLinkId).map((p) => [p.sourceLinkId, p]));
  const boundaryNodes = new Set(
    (child.spans || []).flatMap((span) => [span.from, span.to]).filter((id) => oldNodeSet.has(id)),
  );
  const endpointPeers = new Map();
  for (const id of oldNodes) {
    const peers = liveMemberEndpointPeers(project, child, id, lookup);
    if (peers.length) endpointPeers.set(id, peers);
  }
  for (const id of new Set([...boundaryNodes, ...endpointPeers.keys()])) {
    let entry = oldEntries.get(id);
    const sourcePoint = entry?.sourceLinkId && bySource.get(entry.sourceLinkId);
    if (sourcePoint) {
      if (endpointPeers.has(id)) retainedAnchors.set(sourcePoint, id);
      continue;
    }
    if (!entry && endpointPeers.has(id)) {
      const hit = nearestOnPoints(oldBaseline, project.nodes[id]);
      if (hit) {
        const start = oldBaseline[hit.index].fraction, end = oldBaseline[hit.index + 1].fraction;
        entry = { fraction: start + (end - start) * hit.t };
      }
    }
    if (!entry) continue;
    const before = oldBaseline
        .filter((point) => point.fraction <= entry.fraction && bySource.has(point.sourceLinkId))
        .at(-1),
      after = oldBaseline.find((point) => point.fraction >= entry.fraction && bySource.has(point.sourceLinkId));
    const fraction =
      before && after && after.fraction - before.fraction > EPSILON
        ? bySource.get(before.sourceLinkId).fraction +
          ((entry.fraction - before.fraction) / (after.fraction - before.fraction)) *
            (bySource.get(after.sourceLinkId).fraction - bySource.get(before.sourceLinkId).fraction)
        : entry.fraction;
    const coincident = endpointPeers.has(id) &&
      planned.find(point => Math.abs(point.fraction - fraction) <= EPSILON && !retainedAnchors.has(point));
    const point = coincident || atDistance(expected, Math.max(0, Math.min(1, fraction)) * expected.length);
    const anchor = coincident || { x: point.x, y: point.y, fraction };
    if (!coincident) planned.push(anchor);
    retainedAnchors.set(anchor, id);
  }
  planned.sort((a, b) => a.fraction - b.fraction);
  const blocks = manual
    .map((range) => {
      const lo = localFraction(part, range.from),
        hi = localFraction(part, range.to);
      const from = Math.min(lo, hi),
        to = Math.max(lo, hi);
      const entries = oldBaseline.filter((entry) => entry.fraction >= from - EPSILON && entry.fraction <= to + EPSILON);
      const boundary = (entry, fallback) => {
        const match = entry?.sourceLinkId && planned.find((point) => point.sourceLinkId === entry.sourceLinkId);
        return match?.fraction ?? (entry ? nearestOnPoints(expected.points, entry)?.fraction : null) ?? fallback;
      };
      const nextFrom = from <= EPSILON ? 0 : boundary(entries[0], from),
        nextTo = to >= 1 - EPSILON ? 1 : boundary(entries.at(-1), to);
      return {
        from: Math.min(nextFrom, nextTo),
        to: Math.max(nextFrom, nextTo),
        nodes: oldNodes.slice(range.first, range.last + 1),
        baseline: entries.map((entry) => ({
          ...entry,
          fraction: nextFrom + ((entry.fraction - from) / Math.max(EPSILON, to - from)) * (nextTo - nextFrom),
        })),
      };
    })
    .sort((a, b) => a.from - b.from);
  const inherited = new Map();
  for (const entry of oldBaseline) {
    if (!entry.sourceNodeId || !oldNodeSet.has(entry.nodeId) || project.nodes[entry.nodeId]?.generatedBy) continue;
    const key = entry.sourceLinkId || entry.sourceNodeId;
    if (!inherited.has(key)) inherited.set(key, []);
    inherited.get(key).push(entry.nodeId);
  }
  const used = new Set();
  const manualNodes = new Set(blocks.flatMap((block) => block.nodes));
  const nodes = [],
    baseline = [];
  const appendBlock = (block) => {
    for (const id of block.nodes)
      if (!used.has(id)) {
        used.add(id);
        nodes.push(id);
      }
    baseline.push(...block.baseline);
  };
  let blockIndex = 0;
  for (const [index, point] of planned.entries()) {
    while (blockIndex < blocks.length && blocks[blockIndex].from <= point.fraction + EPSILON)
      appendBlock(blocks[blockIndex++]);
    if (blocks.some((block) => point.fraction >= block.from - EPSILON && point.fraction <= block.to + EPSILON))
      continue;
    const source = point.sourceLinkId || point.sourceNodeId;
    const anchorId = retainedAnchors.get(point);
    let id =
      anchorId ||
      inherited.get(source)?.find((candidate) => !used.has(candidate) && !manualNodes.has(candidate));
    if (!id && (index === 0 || index === expected.points.length - 1)) {
      const endpoint = index === 0 ? oldNodes[0] : oldNodes.at(-1);
      if (endpoint && !used.has(endpoint) && !manualNodes.has(endpoint) && !project.nodes[endpoint]?.generatedBy)
        id = endpoint;
    }
    const previous = id && project.nodes[id];
    if (
      previous &&
      Math.hypot(previous.x - point.x, previous.y - point.y) > EPSILON &&
      liveOwners.get(id)?.some((owner) => owner !== (child._smartMemberOwner || child) && owner.nodes?.includes(id))
    )
      id = null;
    if (!id) id = crypto.randomUUID();
    used.add(id);
    const peers = endpointPeers.get(anchorId);
    const crossings = previous?.crossingPeers?.filter(peer => !peer.endpoint);
    const moved = previous && Math.hypot(previous.x - point.x, previous.y - point.y) > EPSILON;
    if (crossings?.length && moved) removeCrossingPeers(project, crossings, child, lookup, changed);
    const retainedPeers = !moved && crossings?.length ? [...(peers || []), ...crossings] : peers;
    project.nodes[id] = {
      ...(peers ? previous : {}),
      x: point.x,
      y: point.y,
      ...(boundaryNodes.has(anchorId) && !point.sourceLinkId ? { generatedBy: 'structure-boundary' } : {}),
    };
    if (retainedPeers?.length) project.nodes[id].crossingPeers = retainedPeers;
    if (peers) for (const peer of peers) {
      const endpoint = project.nodes[peer.node];
      if (endpoint.x === point.x && endpoint.y === point.y) continue;
      endpoint.x = point.x;
      endpoint.y = point.y;
      changed.add(peer.road);
    }
    nodes.push(id);
    baseline.push({ ...point, nodeId: id });
  }
  while (blockIndex < blocks.length) appendBlock(blocks[blockIndex++]);
  const liveBaseline = baseline.filter((entry) => used.has(entry.nodeId));
  const nearestNode = (fraction) =>
    liveBaseline.reduce((best, entry) =>
      Math.abs(entry.fraction - fraction) < Math.abs(best.fraction - fraction) ? entry : best,
    ).nodeId;
  child.spans = (child.spans || []).flatMap((span) => {
    const from =
      !oldNodeSet.has(span.from) || used.has(span.from) ? span.from : nearestNode(oldEntries.get(span.from)?.fraction ?? 0);
    const to = !oldNodeSet.has(span.to) || used.has(span.to) ? span.to : nearestNode(oldEntries.get(span.to)?.fraction ?? 1);
    return from === to ? [] : [{ ...span, from, to }];
  });
  child.nodes = nodes;
  part.baseline = baseline;
  const unused = oldNodes.filter((id) => !used.has(id));
  if (unused.length) {
    for (const id of unused) removeAbandonedCrossing(project, id, child, nodeOwners, lookup, changed);
    // An optional gesture index predates inserted crossings. Never delete a
    // node based on that stale index while a current path still references it.
    for (const id of unused) {
      if (!svgNodes?.has(id) && !liveOwners.get(id)?.some((owner) => owner.nodes?.includes(id)))
        delete project.nodes[id];
    }
  }
  return true;
}

// Reposition only inherited baseline nodes after an ordinary source-node
// drag, source-node insertion/deletion, or profile change.  Member geometry
// has no special rendering status here: it remains the ordinary saved path.
export function reflowSmartRoadMembers(project, parent, context = null, preparedBands = null) {
  if (!parent?.extensions?.smartRoad?.enabled || parent.geometry !== 'line') return [];
  releaseSmartEndTargets(project, parent);
  const children = (context?.children || project.features || []).flatMap(smartMemberViews);
  // Width edits only move inherited members; they cannot create a second
  // member with the same source interval. Avoid the full duplicate scan on
  // that hot path while retaining it for mode/band changes.
  const removed = context?.skipDedupe ? new Set() : removeCoincidentMembers(project, parent, children);
  const changed = new Set(),
    expectedCache = new Map();
  const members = children.filter((child) => {
    const part = persistentSmartPart(child);
    return part?.parent === parent.id && roadBandMember(part) && child.geometry === 'line';
  });
  normalizeEndpointIdentities(parent, members);
  const width = parent.style?.widthM || project.styles?.[parent.category]?.widthM || 14;
  const bands = preparedBands || crossSection(project, parent, width);
  // Index only this family's existing nodes once. Querying every object for
  // every moved vertex made copy-on-write unnecessarily expensive on maps.
  const relevant = new Set(members.flatMap((child) => child.nodes)),
    liveOwners = new Map(), roadsById = new Map();
  for (const owner of project.features) {
    if (!context?.lookup) roadsById.set(owner.id, owner);
    for (const id of owner.nodes || [])
      if (relevant.has(id)) {
        if (!liveOwners.has(id)) liveOwners.set(id, []);
        liveOwners.get(id).push(owner);
      }
  }
  const lookup = context?.lookup || (id => roadsById.get(id));
  restoreLegacyMemberEndpoints(project, members, project.features);
  for (const child of children) {
    if (removed?.has(child)) continue;
    const part = persistentSmartPart(child);
    if (!part || part.parent !== parent.id || !roadBandMember(part) || child.geometry !== 'line') continue;
    const baseline = part.baseline;
    if (!Array.isArray(baseline) || !baseline.length) continue;
    const expectedKey = [part.band, part.sourceFrom ?? 0, part.sourceTo ?? 1, part.sourceReversed ? 1 : 0].join(':');
    let expected = expectedCache.get(expectedKey);
    if (!expected) {
      const points = expectedMemberPath(project, parent, part, bands);
      if (points.length < 2) continue;
      expected = measure(points);
      expectedCache.set(expectedKey, expected);
    }
    const localNodes = new Set(child.nodes);
    captureGeneratedMemberNodes(
      project,
      child,
      (child.spans || []).flatMap((span) => [span.from, span.to]).filter((id) => localNodes.has(id)),
    );
    const manual = manualIntervals(project, child);
    if (
      reconcileInheritedPath(
        project,
        parent,
        child,
        part,
        expected,
        changed,
        context?.nodeOwners,
        context?.svgNodes,
        lookup,
        manual,
        liveOwners,
      )
    )
      changed.add(child.id);
  }
  return [...changed];
}

// Repeated materialisation used to leave two inherited copies of the same
// source interval. Remove only provable duplicates: same parent/band/range,
// no manual interval, and coincident sampled geometry. A hand-edited member
// is never discarded by this guard.
function removeCoincidentMembers(project, parent, children = project.features) {
  const seen = new Map(),
    remove = new Set();
  for (const child of children) {
    const part = persistentSmartPart(child);
    if (!part || part.parent !== parent.id || !roadBandMember(part) || child.geometry !== 'line') continue;
    if (manualIntervals(project, child).length) continue;
    const key = [part.band, part.role, part.sourceFrom ?? 0, part.sourceTo ?? 1, part.sourceReversed ? 1 : 0].join(':');
    const earlier = seen.get(key);
    if (!earlier) {
      seen.set(key, child);
      continue;
    }
    const a = pointsOf(project, earlier),
      b = pointsOf(project, child);
    if (
      a.length !== b.length ||
      a.some((point, index) => Math.hypot(point.x - b[index].x, point.y - b[index].y) > 1e-5)
    )
      continue;
    remove.add(child);
  }
  if (!remove.size) return remove;
  project.features = project.features.filter((feature) => !remove.has(feature));
  return remove;
}

// A source node inserted on an untouched interval becomes an ordinary node
// on the corresponding physical member.  This preserves the user's ability
// to continue editing the path without converting it into a regenerated
// renderer fragment.
export function insertSmartRoadMemberNode(project, parent, sourceNodeId) {
  if (!parent?.extensions?.smartRoad?.enabled || parent.geometry !== 'line') return [];
  const source = pointsOf(project, parent);
  const sourcePath = measure(source);
  const sourceIndex = parent.nodes.indexOf(sourceNodeId);
  if (sourceIndex <= 0 || sourceIndex >= parent.nodes.length - 1 || !sourcePath.length) return [];
  const sourceFractionAtNode = sourcePath.stations[sourceIndex] / sourcePath.length;
  const inserted = [];
  for (const child of (project.features || []).flatMap(smartMemberViews)) {
    const part = persistentSmartPart(child);
    if (!part || part.parent !== parent.id || !roadBandMember(part) || child.geometry !== 'line') continue;
    const local = localFraction(part, sourceFractionAtNode);
    if (
      sourceFractionAtNode <= (part.sourceFrom ?? 0) + EPSILON ||
      sourceFractionAtNode >= (part.sourceTo ?? 1) - EPSILON
    )
      continue;
    const manual = manualIntervals(project, child);
    // `reflowSmartRoadMembers` has already reconciled an untouched member to
    // the complete freshly generated band, including this source corner.
    // Insert only into a hand-edited path whose local interval cannot be
    // regenerated wholesale.
    if (!manual.length) continue;
    if (touches(manual, sourceFractionAtNode)) continue;
    const expected = expectedMemberPath(project, parent, part);
    const point = baselinePoint(expected, local);
    if (!point) continue;
    const baseline = Array.isArray(part.baseline) ? part.baseline : (part.baseline = []);
    if (baseline.some((entry) => Math.abs(entry.fraction - local) < 1e-6)) continue;
    const at = baseline.findIndex((entry) => entry.fraction > local);
    const before = at < 0 ? child.nodes.length : child.nodes.indexOf(baseline[at].nodeId);
    if (before < 0) continue;
    const nodeId = crypto.randomUUID();
    project.nodes[nodeId] = { x: point.x, y: point.y };
    child.nodes.splice(before, 0, nodeId);
    baseline.splice(at < 0 ? baseline.length : at, 0, {
      x: point.x,
      y: point.y,
      fraction: local,
      nodeId,
      sourceNodeId,
      sourceLinkId: sourceLinkId(project, parent, sourceIndex, sourceNodeId),
    });
    inserted.push(child.id);
  }
  return inserted;
}

// The generic node editor calls this after deleting source nodes.  It only
// removes baseline nodes that were not part of a local edit; all remaining
// nodes then reflow to the changed source centreline.
export function removeSmartRoadMemberNodes(project, parent, sourceFractions) {
  if (!parent?.extensions?.smartRoad?.enabled || !sourceFractions?.length) return [];
  const changed = [];
  for (const child of (project.features || []).flatMap(smartMemberViews)) {
    const part = persistentSmartPart(child);
    if (!part || part.parent !== parent.id || !roadBandMember(part) || child.geometry !== 'line') continue;
    const manual = manualIntervals(project, child);
    if (!manual.length) continue;
    const baseline = Array.isArray(part.baseline) ? part.baseline : [];
    const removed = new Set();
    for (const sourceFractionAtNode of sourceFractions) {
      if (touches(manual, sourceFractionAtNode)) continue;
      const local = localFraction(part, sourceFractionAtNode);
      let nearest = -1;
      for (let index = 1; index < baseline.length - 1; index++)
        if (nearest < 0 || Math.abs(baseline[index].fraction - local) < Math.abs(baseline[nearest].fraction - local))
          nearest = index;
      if (nearest >= 0 && Math.abs(baseline[nearest].fraction - local) < 2e-3) removed.add(baseline[nearest].nodeId);
    }
    if (removed.size && child.nodes.filter((id) => !removed.has(id)).length >= 2) {
      child.nodes = child.nodes.filter((id) => !removed.has(id));
      part.baseline = baseline.filter((entry) => !removed.has(entry.nodeId));
      for (const id of removed) delete project.nodes[id];
      changed.push(child.id);
    }
  }
  reflowSmartRoadMembers(project, parent);
  return changed;
}

// Ordinary continuation is append-only. Generate actual offset vertices (including the
// former endpoint's new corner), never sample them with centreline fractions.
// A shifted endpoint is a local transition; it cannot translate the new band.
export function continueSmartRoadMembers(project, parent, previousSource, atStart = false, continuedTarget = null) {
  if (!parent?.extensions?.smartRoad?.enabled || previousSource?.length < 2) return [];
  const oldPath = measure(previousSource),
    source = pointsOf(project, parent),
    nextPath = measure(source);
  const count = parent.nodes.length - previousSource.length;
  if (count <= 0 || !oldPath.length || !nextPath.length) return [];
  const seamIndex = atStart ? count : previousSource.length - 1;
  const previousId = previousSource[atStart ? 0 : previousSource.length - 1].id || parent.nodes[seamIndex];
  const seamLink = sourceLinkId(project, parent, seamIndex, previousId);
  const extension = nextPath.length - oldPath.length;
  const mapOld = (f) => (f * oldPath.length + (atStart ? extension : 0)) / nextPath.length;
  const changed = [],
    paths = new Map();
  const sourceOccurrences = [],
    counts = new Map();
  parent.nodes.forEach((id, index) => {
    sourceOccurrences[index] = counts.get(id) || 0;
    counts.set(id, sourceOccurrences[index] + 1);
  });
  for (const child of (project.features || []).flatMap(smartMemberViews)) {
    const part = persistentSmartPart(child);
    if (part?.parent !== parent.id || !roadBandMember(part) || child.geometry !== 'line') continue;
    const band = currentBand(project, parent, part);
    if (!band || !part.baseline?.length) continue;
    const oldFrom = Number(part.sourceFrom ?? 0),
      oldTo = Number(part.sourceTo ?? 1);
    const growing = atStart ? oldFrom <= EPSILON : oldTo >= 1 - EPSILON;
    const corresponding =
      part.baseline.find((entry) => entry.sourceLinkId === seamLink) ||
      part.baseline.find((entry) => entry.sourceNodeId === previousId);
    const memberAtStart = atStart !== !!part.sourceReversed;
    let endpointId = memberAtStart ? child.nodes[0] : child.nodes.at(-1);
    const owner = child._smartMemberOwner || child;
    const eligible =
      growing && corresponding?.nodeId === endpointId && [owner.nodes[0], owner.nodes.at(-1)].includes(endpointId);
    const nextFrom = atStart && eligible ? 0 : mapOld(oldFrom);
    const nextTo = !atStart && eligible ? 1 : mapOld(oldTo);
    if (!paths.has(band.offset)) {
      const full = measure(offsetPath(source, band.offset, { withSourceIndex: true }));
      const byLink = new Map(),
        occurrences = new Map();
      full.points.forEach((point, i) => {
        const id = parent.nodes[point.sourceIndex];
        point.sourceOccurrence = occurrences.get(point.sourceIndex) || 0;
        occurrences.set(point.sourceIndex, point.sourceOccurrence + 1);
        byLink.set(
          sourceLinkId(
            project,
            parent,
            point.sourceIndex,
            id,
            point.sourceOccurrence,
            sourceOccurrences[point.sourceIndex],
          ),
          i,
        );
      });
      paths.set(band.offset, { full, byLink, oldFull: measure(offsetPath(previousSource, band.offset)) });
    }
    const { full, byLink, oldFull } = paths.get(band.offset);
    const seamCorners = full.points.flatMap((point, i) => (point.sourceIndex === seamIndex ? [i] : []));
    if (continuedTarget && eligible && seamCorners.length) {
      const oldEnd = atStart ? 0 : oldFull.points.length - 1;
      const aligned = endpointIntersection(oldFull.points[atStart ? 1 : oldEnd - 1], oldFull.points[oldEnd], continuedTarget.path);
      const point = project.nodes[endpointId];
      const localEnd = memberAtStart ? 0 : child.nodes.length - 1;
      const manualEnd = manualIntervals(project, child).some(range => range.first <= localEnd && range.last >= localEnd);
      // Only undo the automatic endpoint extension. A manually edited end,
      // or a joined interior endpoint, remains an ordinary immutable path.
      if (aligned && !manualEnd && Math.hypot(point.x - aligned.x, point.y - aligned.y) < 1e-5) {
        const corner = full.points[atStart ? seamCorners.at(-1) : seamCorners[0]];
        const oldId = endpointId;
        if (Math.hypot(point.x - corner.x, point.y - corner.y) > EPSILON) {
          if (project.features.some(f => f !== owner && f.nodes?.includes(oldId))) {
            endpointId = crypto.randomUUID();
            child.nodes = child.nodes.map(id => id === oldId ? endpointId : id);
            for (const span of child.spans || []) {
              if (span.from === oldId) span.from = endpointId;
              if (span.to === oldId) span.to = endpointId;
            }
          }
          project.nodes[endpointId] = { x: corner.x, y: corner.y };
          Object.assign(corresponding, { nodeId: endpointId, x: corner.x, y: corner.y });
          // Crossing nodes on the old terminal extension can now lie beyond
          // the new corner. Remove only generated, unprotected nodes outside
          // that terminal segment; keep real user vertices and span anchors.
          const neighbours = memberAtStart ? part.baseline.slice(1) : part.baseline.slice(0, -1).reverse();
          const neighbour = neighbours.find(entry => entry.sourceNodeId && project.nodes[entry.nodeId] && !project.nodes[entry.nodeId].generatedBy);
          const anchor = neighbour && child.nodes.indexOf(neighbour.nodeId);
          if (anchor >= 0) {
            const terminal = memberAtStart ? child.nodes.slice(1, anchor) : child.nodes.slice(anchor + 1, -1);
            const protectedIds = new Set((child.spans || []).flatMap(s => [s.from, s.to]));
            const segment = [project.nodes[neighbour.nodeId], corner];
            for (const id of terminal) {
              if (project.nodes[id]?.generatedBy !== 'road-crossing' || protectedIds.has(id) ||
                  nearestOnPoints(segment, project.nodes[id]).d < 1e-6) continue;
              child.nodes.splice(child.nodes.indexOf(id), 1);
              part.baseline = part.baseline.filter(entry => entry.nodeId !== id);
              removeAbandonedCrossing(project, id, child);
              if (!project.features.some(f => f.nodes?.includes(id))) delete project.nodes[id];
            }
          }
        }
      }
    }
    // Rebase using the member's own offset stations. Centreline and offset
    // arc lengths differ around corners; conflating them moves every bend.
    for (const entry of part.baseline) {
      const oldStation = part.sourceReversed ? 1 - entry.fraction : entry.fraction;
      const oldGlobal = oldFrom + oldStation * (oldTo - oldFrom);
      let global = (oldFull.length * oldGlobal + (atStart ? full.length - oldFull.length : 0)) / full.length;
      const linked = byLink.get(entry.sourceLinkId);
      if (linked !== undefined) global = full.stations[linked] / full.length;
      entry.fraction = localFraction({ ...part, sourceFrom: nextFrom, sourceTo: nextTo }, global);
    }
    part.sourceFrom = nextFrom;
    part.sourceTo = nextTo;
    if (!eligible) continue; // Joined source endpoint is interior: do not branch.
    const extensionCorner = atStart ? seamCorners[0] : seamCorners.at(-1);
    let indices = full.points
      .map((point, i) => ({ point, i }))
      .filter(
        ({ point, i }) =>
          (atStart ? point.sourceIndex < seamIndex : point.sourceIndex > seamIndex) || i === extensionCorner,
      );
    if (part.sourceReversed) indices.reverse();
    const endpoint = project.nodes[endpointId];
    const seam = source[seamIndex],
      outgoing = source[atStart ? seamIndex - 1 : seamIndex + 1];
    const appended = [];
    for (const { point: nominal, i } of indices) {
      let point = nominal;
      if (point.sourceIndex === seamIndex && Math.hypot(point.x - endpoint.x, point.y - endpoint.y) < EPSILON) continue;
      // The former endpoint is immutable. A new miter can fall behind it;
      // appending that miter would draw a short reversal before the extension.
      // Join it perpendicularly to the outgoing offset, then follow that
      // offset. This keeps the new straight section parallel without moving
      // any existing node or walking backwards to the new miter.
      if (
        point.sourceIndex === seamIndex &&
        outgoing &&
        (point.x - endpoint.x) * (outgoing.x - seam.x) + (point.y - endpoint.y) * (outgoing.y - seam.y) < -EPSILON
      ) {
        const dx = outgoing.x - seam.x,
          dy = outgoing.y - seam.y;
        const t = ((endpoint.x - point.x) * dx + (endpoint.y - point.y) * dy) / (dx * dx + dy * dy);
        point = { ...point, x: point.x + t * dx, y: point.y + t * dy };
      }
      const nodeId = crypto.randomUUID();
      project.nodes[nodeId] = { x: point.x, y: point.y };
      const sourceId = parent.nodes[point.sourceIndex];
      const occurrence = point.sourceIndex === seamIndex ? point.sourceOccurrence + 1 : point.sourceOccurrence;
      appended.push({
        x: point.x,
        y: point.y,
        nodeId,
        sourceNodeId: sourceId,
        sourceLinkId: sourceLinkId(
          project,
          parent,
          point.sourceIndex,
          sourceId,
          occurrence,
          sourceOccurrences[point.sourceIndex],
        ),
        fraction: localFraction(
          part,
          point === nominal ? full.stations[i] / full.length : nearestOnPoints(full.points, point).fraction,
        ),
      });
    }
    if (memberAtStart) {
      child.nodes.unshift(...appended.map((entry) => entry.nodeId));
      part.baseline.unshift(...appended);
    } else {
      child.nodes.push(...appended.map((entry) => entry.nodeId));
      part.baseline.push(...appended);
    }
    changed.push(child.id);
  }
  return changed;
}

// Moving the whole smart road moves its member paths in the same operation.
// Translate their inherited baseline too, otherwise the next source edit
// would mistake that group move for a manual deviation of every node.
export function translateSmartMemberBaselines(project, parentIds, delta, candidates = project.features) {
  if (!parentIds?.size || !Number.isFinite(delta?.x) || !Number.isFinite(delta?.y)) return;
  for (const child of (candidates || []).flatMap(smartMemberViews)) {
    const part = persistentSmartPart(child);
    if (!part || !roadBandMember(part) || !parentIds.has(part.parent) || !Array.isArray(part.baseline)) continue;
    for (const entry of part.baseline) {
      entry.x += delta.x;
      entry.y += delta.y;
    }
  }
}

// Reversing a physical member is an ordinary path operation, but its durable
// smart-road membership still has to describe the new node order. Without
// this update the next centreline edit would rebuild the member in its former
// direction and silently undo the user's reversal.
export function reverseSmartMember(feature) {
  const parts = smartMemberParts(feature);
  if (!parts.length) return false;
  for (const part of parts) {
    part.sourceReversed = !part.sourceReversed;
    if (Array.isArray(part.baseline)) {
      part.baseline.reverse();
      for (const entry of part.baseline) entry.fraction = 1 - Number(entry.fraction || 0);
    }
  }
  return true;
}

// Reverse the source's parameterisation while keeping every physical path
// where it is. Bands and ranges describe physical membership, so they must
// reverse with the design line; reflowing the old bindings swaps sides and
// destroys the unedited neighbours of a local manual interval.
export function reverseSmartSource(project, parent) {
  if (!parent.extensions?.smartRoad?.enabled) return false;
  const profile = parent.extensions.smartRoad,
    counts = new Map();
  for (const id of parent.nodes) counts.set(id, (counts.get(id) || 0) + 1);
  reverseDirection(parent);
  const band = (id) =>
    id === 'forward'
      ? 'backward'
      : id === 'backward'
        ? 'forward'
        : String(id).replace(/Left|Right/g, (s) => (s === 'Left' ? 'Right' : 'Left'));
  [profile.forwardWidth, profile.backwardWidth] = [profile.backwardWidth, profile.forwardWidth];
  for (const prefix of ['side', 'cycle', 'sidewalk'])
    [profile[prefix + 'Left'], profile[prefix + 'Right']] = [profile[prefix + 'Right'], profile[prefix + 'Left']];
  if (profile.nodeLinks)
    profile.nodeLinks = Object.fromEntries(
      Object.entries(profile.nodeLinks).map(([key, value]) => {
        const m = key.match(/^(.*):(\d+):(\d+)$/);
        return [m ? `${m[1]}:${(counts.get(m[1]) || 1) - 1 - Number(m[2])}:${m[3]}` : key, value];
      }),
    );
  for (const child of project.features)
    for (const part of smartMemberParts(child))
      if (part.parent === parent.id) {
        const from = Number(part.sourceFrom ?? 0),
          to = Number(part.sourceTo ?? 1);
        part.sourceFrom = 1 - to;
        part.sourceTo = 1 - from;
        part.sourceReversed = !part.sourceReversed;
        part.band = band(part.band);
        part.offset = -Number(part.offset || 0);
        if (part.legacy && child.extensions.detachedFrom) {
          child.extensions.detachedFrom.band = part.band;
          child.extensions.detachedFrom.offset = part.offset;
        }
      }
  for (const key of ['bandOverrides', 'smartRoadRemovedMembers', 'smartRoadPartOverrides', 'smartRoadSections'])
    for (const record of parent.extensions[key] || []) {
      const from = Number(record.from ?? 0),
        to = Number(record.to ?? 1);
      record.from = 1 - to;
      record.to = 1 - from;
      if (record.band) record.band = band(record.band);
      if (record.side === 'left') record.side = 'right';
      else if (record.side === 'right') record.side = 'left';
    }
  if (parent.extensions.detachedBands) parent.extensions.detachedBands = parent.extensions.detachedBands.map(band);
  releaseSmartEndTargets(project, parent);
  syncDetachedRoadParts(project, parent);
  return true;
}
