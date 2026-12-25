import { removeStructureSpan, setWholeStructure } from '../../editor/geometry/structures.js';
import { setStructureSpan } from '../../editor/geometry/bridges.js';
import { atDistance, measure, nearestOnPoints } from '../../editor/geometry/line-math.js';
import { smartMemberNodeRange, smartMemberPart, smartMemberParts } from './smart-member.js';
import { syncSmartRoadTopology } from './member-reflow.js';
import { hasDirectionalMain } from './profile.js';
import { deriveSmartProject } from './derived-project.js';
import { detachRoadPart } from './detach-part.js';

const EPSILON = 1e-7;

function detachedSource(feature) {
  return smartMemberPart(feature);
}

function makeStructureIndependent(feature) {
  const source = detachedSource(feature);
  if (!source) return false;
  source.inherits ??= {};
  source.inherits.structure = false;
  source.inherits.level = false;
  return true;
}

function hasStructure(feature) {
  return (
    ['bridge', 'tunnel', 'elevated'].includes(feature?.structure) ||
    (feature?.spans || []).some((span) => ['bridge', 'tunnel'].includes(span.kind))
  );
}

function wholeBand(source) {
  return Number(source.sourceFrom ?? 0) <= EPSILON && Number(source.sourceTo ?? 1) >= 1 - EPSILON;
}

const pointsOf = (project, feature) => feature.nodes.map((id) => project.nodes[id]).filter(Boolean);

function stationAt(line, point) {
  if (Number.isInteger(point.index) && point.index >= 0 && point.index < line.points.length - 1 && point.t >= 0 && point.t <= 1) {
    const from = line.stations[point.index], to = line.stations[point.index + 1];
    return from + (to - from) * point.t;
  }
  return nearestOnPoints(line.points, point)?.distance ?? 0;
}

function spanFractions(project, feature, span) {
  const line = measure(pointsOf(project, feature));
  const a = feature.nodes.indexOf(span.from);
  const b = feature.nodes.indexOf(span.to);
  if (a < 0 || b < 0 || !line.length) return null;
  return {
    from: Math.min(line.stations[a], line.stations[b]) / line.length,
    to: Math.max(line.stations[a], line.stations[b]) / line.length,
  };
}

function refreshBaseline(project, child, part) {
  const line = measure(pointsOf(project, child));
  const previous = new Map((part.baseline || []).map((entry) => [entry.nodeId, entry]));
  part.baseline = child.nodes.map((nodeId, index) => ({
    ...project.nodes[nodeId],
    nodeId,
    ...(previous.get(nodeId)?.sourceNodeId ? { sourceNodeId: previous.get(nodeId).sourceNodeId } : {}),
    fraction: line.length ? line.stations[index] / line.length : index / Math.max(1, child.nodes.length - 1),
  }));
}

// Persistent smart-road members are normal editable paths, but untouched
// structure data still belongs to their source road.  Rebuild only that data
// from source fractions; geometry and independently edited member structures
// remain untouched.
function syncLegacyInheritedMemberStructures(project, parent, context = null) {
  const sourceSpans = (parent.spans || [])
    .map((span) => ({ span, range: spanFractions(project, parent, span) }))
    .filter((entry) => entry.range);
  for (const child of context?.children || project.features) {
    const part = smartMemberPart(child);
    if (!part || part.parent !== parent.id || part.inherits?.structure === false || child.geometry !== 'line') continue;
    const from = Number(part.sourceFrom ?? 0);
    const to = Number(part.sourceTo ?? 1);
    const width = to - from;
    if (width <= EPSILON) continue;
    child.structure = parent.structure;
    child.level = parent.level;
    child.spans = [];
    const childLine = measure(pointsOf(project, child));
    if (!childLine.length) continue;
    for (const { span, range } of sourceSpans) {
      const lo = Math.max(from, range.from);
      const hi = Math.min(to, range.to);
      if (hi - lo <= EPSILON) continue;
      let localA = (lo - from) / width;
      let localB = (hi - from) / width;
      if (part.sourceReversed) [localA, localB] = [1 - localB, 1 - localA];
      setStructureSpan(
        project,
        child,
        atDistance(childLine, localA * childLine.length),
        atDistance(childLine, localB * childLine.length),
        span.kind,
      );
      const copied = child.spans.at(-1);
      if (copied && Number.isFinite(Number(span.level))) copied.level = Number(span.level);
    }
    refreshBaseline(project, child, part);
  }
}

// One-time compatibility migration for old files that stored bridge/tunnel
// ranges on a smart-road centreline. New editing and merging never call this.
export function migrateLegacySmartRoadStructures(project) {
  for (const parent of project.features.filter((f) => f.extensions?.smartRoad?.enabled)) {
    if (!hasStructure(parent)) continue;
    // Materialise the current derived members so the migration has concrete
    // paths to receive the old centreline intervals.
    smartRoadMembers(project, parent);
    syncLegacyInheritedMemberStructures(project, parent);
    for (const child of project.features) {
      const part = smartMemberPart(child);
      if (part?.parent !== parent.id) continue;
      part.inherits ??= {};
      part.inherits.structure = false;
      part.inherits.level = false;
    }
    parent.spans = [];
    if (['bridge', 'tunnel', 'elevated'].includes(parent.structure)) parent.structure = 'ground';
    parent.level = 0;
  }
}

export function setRoadStructureSpan(project, feature, a, b, kind, context = null) {
  if (!feature || feature.geometry !== 'line') return false;
  const level = context?.level;
  const member = detachedSource(feature);
  if (member) {
    setStructureSpan(project, feature, a, b, kind, { level });
    // Structure boundaries are ordinary topology vertices too. Register the
    // inserted boundary with the source and sibling members before refreshing
    // inherited structure metadata.
    syncSmartRoadTopology(project, feature);
    makeStructureIndependent(feature);
    reconcileWholeRoadStructure(project, feature, context);
    return true;
  }
  if (!feature.extensions?.smartRoad?.enabled) {
    setStructureSpan(project, feature, a, b, kind, { level });
    return true;
  }
  // A smart-road centreline is a design guide, not a physical path. Structure
  // intervals belong only to the ordinary derived paths shown to the mapper.
  const source = measure(pointsOf(project, feature));
  applySmartRoadStructure(project, feature, source, stationAt(source, a), stationAt(source, b), kind);
  return true;
}

function smartRoadMembers(project, parent, includeAdditional = false) {
  const scene = deriveSmartProject(project), members = new Map();
  const belongs = (feature) => feature.geometry === 'line' && (includeAdditional
    ? smartMemberParts(feature).some(part => part.parent === parent.id)
    : smartMemberPart(feature)?.parent === parent.id);
  for (const child of project.features) if (belongs(child)) members.set(child.id, child);
  for (const candidate of scene.features) {
    if (members.has(candidate.id) || candidate.geometry !== 'line' || candidate.extensions?.smartPart?.parent !== parent.id) continue;
    const member = detachRoadPart(project, scene, candidate);
    if (member) members.set(member.id, member);
  }
  return [...members.values()];
}

function sourceVertexStations(parent, line) {
  const byNode = new Map(), byLink = new Map(), occurrences = new Map();
  parent.nodes.forEach((id, index) => {
    const station = line.stations[index];
    byNode.set(id, byNode.has(id) ? undefined : station);
    const occurrence = occurrences.get(id) || 0;
    byLink.set(`${id}:${occurrence}`, station);
    occurrences.set(id, occurrence + 1);
  });
  const links = new Map(Object.entries(parent.extensions.smartRoad.nodeLinks || {}).map(([key, id]) =>
    [id, byLink.get(key.slice(0, key.lastIndexOf(':')))]));
  return entry => links.get(entry.sourceLinkId) ?? byNode.get(entry.sourceNodeId);
}

function memberSection(project, child, part, source, vertexStation) {
  const [start, end] = smartMemberNodeRange(child, part);
  const nodes = child.nodes.slice(start, end + 1);
  const line = measure(nodes.map(id => project.nodes[id]));
  if (!line.length) return null;
  const from = (part.sourceFrom ?? 0) * source.length, to = (part.sourceTo ?? 1) * source.length;
  const reverse = !!part.sourceReversed;
  const anchors = [{ source: from, member: reverse ? line.length : 0 }];
  const vertices = new Map((part.baseline || []).map(entry => [entry.nodeId, entry]));
  const order = nodes.map((_, index) => index);
  if (reverse) order.reverse();
  for (const index of order) {
    const entry = vertices.get(nodes[index]);
    const station = entry && vertexStation(entry);
    if (station > anchors.at(-1).source + EPSILON && station < to - EPSILON)
      anchors.push({ source: station, member: line.stations[index] });
  }
  anchors.push({ source: to, member: reverse ? 0 : line.length });
  return { line, start, from, to, anchors };
}

function memberBoundary(section, source, station) {
  const { line, start, anchors } = section;
  const upper = anchors.findIndex((anchor, index) => index > 0 && anchor.source >= station - EPSILON);
  const a = anchors[upper - 1], b = anchors[upper];
  const located = (distance) => {
    const point = atDistance(line, distance);
    return { ...point, index: point.index + start };
  };
  if (Math.abs(station - a.source) <= EPSILON) return located(a.member);
  if (Math.abs(station - b.source) <= EPSILON) return located(b.member);
  const predicted = a.member + (b.member - a.member) * (station - a.source) / (b.source - a.source);
  const q = atDistance(source, station);
  const lo = Math.min(a.member, b.member), hi = Math.max(a.member, b.member);
  const alongSource = p => (p.x - q.x) * q.ux + (p.y - q.y) * q.uy;
  let best = predicted, error = Infinity;
  // Intersect the centreline normal with the corresponding part of the actual
  // carriageway. Anchors exclude unrelated branches and joined continuations.
  for (let index = atDistance(line, lo).index; index < line.points.length - 1 && line.stations[index] <= hi; index++) {
    const left = alongSource(line.points[index]), right = alongSource(line.points[index + 1]);
    if (left * right > 0 || Math.abs(right - left) <= EPSILON) continue;
    const distance = line.stations[index] + (line.stations[index + 1] - line.stations[index]) * left / (left - right);
    if (distance < lo - EPSILON || distance > hi + EPSILON || Math.abs(distance - predicted) >= error) continue;
    best = distance;
    error = Math.abs(distance - predicted);
  }
  return located(best);
}

function applySmartRoadStructure(project, parent, source, first, second, kind) {
  const lo = Math.min(first, second), hi = Math.max(first, second);
  if (hi - lo <= EPSILON) return;
  const members = smartRoadMembers(project, parent, true);
  const vertexStation = sourceVertexStations(parent, source);
  for (const child of members) {
    for (const part of smartMemberParts(child)) {
      if (part.parent !== parent.id) continue;
      const section = memberSection(project, child, part, source, vertexStation);
      if (!section) continue;
      const from = Math.max(lo, section.from), to = Math.min(hi, section.to);
      if (to - from <= EPSILON) continue;
      const a = memberBoundary(section, source, from), b = memberBoundary(section, source, to);
      if (Math.abs(a.distance - b.distance) <= EPSILON) continue;
      setStructureSpan(project, child, a, b, kind, { located: true });
      part.inherits ??= {};
      part.inherits.structure = false;
      part.inherits.level = false;
    }
  }
  // There is deliberately no centreline structure state to be inherited later.
  parent.structure = 'ground';
  parent.level = 0;
  parent.spans = [];
}

export function setWholeRoadStructure(project, feature, kind, context = null) {
  if (!feature || feature.geometry !== 'line') return false;
  if (feature.extensions?.smartRoad?.enabled) {
    for (const child of smartRoadMembers(project, feature)) {
      setWholeStructure(child, kind);
      const part = smartMemberPart(child);
      part.inherits ??= {};
      part.inherits.structure = false;
      part.inherits.level = false;
    }
    // The centreline never owns physical height. Only derived paths receive
    // the structure state.
    feature.structure = 'ground';
    feature.level = 0;
    feature.spans = [];
    return true;
  }
  setWholeStructure(feature, kind);
  if (detachedSource(feature)) makeStructureIndependent(feature);
  return true;
}

// A divided source owns two physical main bands. One may become ground while
// the other remains on a bridge. Once both full bands are explicitly ground,
// persist the same ordinary ground state on the source road as well.
function reconcileWholeRoadStructure(project, feature, context = null) {
  const source = detachedSource(feature);
  if (!source || !wholeBand(source) || source.role !== 'main') return false;
  const parent = context?.parent || project.features.find((item) => item.id === source.parent);
  if (!parent?.extensions?.smartRoad?.enabled) return false;

  const expectedBands = hasDirectionalMain(parent.extensions.smartRoad) ? ['forward', 'backward'] : ['main'];
  const cleared = new Set();
  for (const child of context?.children || project.features) {
    const childSource = detachedSource(child);
    if (
      childSource?.parent === parent.id &&
      childSource.role === 'main' &&
      wholeBand(childSource) &&
      expectedBands.includes(childSource.band) &&
      !hasStructure(child)
    )
      cleared.add(childSource.band);
  }
  if (!expectedBands.every((band) => cleared.has(band))) return false;

  parent.structure = 'ground';
  parent.level = 0;
  parent.spans = [];
  return true;
}

export function removeRoadStructureSpan(project, feature, spanId, context = null) {
  if (!feature || !(feature.spans || []).some((span) => span.id === spanId)) return false;
  removeStructureSpan(feature, spanId);
  if (detachedSource(feature)) makeStructureIndependent(feature);
  else if (feature.extensions?.smartRoad?.enabled) {
    // Legacy centreline spans are removed rather than propagated. New edits
    // never create them.
    feature.spans = [];
    feature.structure = 'ground';
    feature.level = 0;
  }
  reconcileWholeRoadStructure(project, feature, context);
  return true;
}

export function clearRoadStructure(project, feature) {
  if (feature?.geometry !== 'line') return false;
  const changed = hasStructure(feature);
  feature.spans = [];
  if (['bridge', 'tunnel', 'elevated'].includes(feature.structure)) feature.structure = 'ground';
  if (feature.structure === 'ground') feature.level = 0;
  if (detachedSource(feature)) makeStructureIndependent(feature);
  else if (feature.extensions?.smartRoad?.enabled) {
    for (const child of smartRoadMembers(project, feature)) {
      child.spans = [];
      if (['bridge', 'tunnel', 'elevated'].includes(child.structure)) child.structure = 'ground';
      child.level = 0;
    }
    feature.structure = 'ground';
    feature.level = 0;
    feature.spans = [];
  }
  reconcileWholeRoadStructure(project, feature);
  return changed;
}
