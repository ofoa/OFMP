import { addFeature, removeFeatures, uid } from './model.js';
import { materializeConnectionSelection } from '../geometry/connection-selection.js';
import { connectionCategory } from '../geometry/road-connections.js';
import { atRoad, interchangeCrossings } from '../geometry/interchange.js';
import { atDistance, measure, nearestOnPoints, sliceLine } from '../geometry/line-math.js';
import { setStructureSpan } from '../geometry/bridges.js';
import { gradeAt } from '../geometry/structure-grade.js';
import { insertAt, splitLineAt } from '../geometry/geometry.js';
import { quickDraftGuides } from '../geometry/engineering-quick-guides.js';
import { guideContains, guideParameter, guidePose } from '../geometry/engineering-connector.js';
import { bindSmartMemberEndpoint } from '../../smart-roads/model/member-attachments.js';
import { persistentSmartPart, smartMemberParts, suppressSmartMember } from '../../smart-roads/model/smart-member.js';
import { setRoadStructureSpan } from '../../smart-roads/model/structure-edit.js';
import { splitSmartRoadAt } from '../../smart-roads/model/smart-topology.js';

const coords = ({ x, y }) => ({ x, y });
const pathOf = (project, road) => road.nodes.map(id => project.nodes[id]);
const measureRoad = (project, road) => measure(pathOf(project, road));
const samePlane = (a, b) => a.structure === 'ground' && b.structure === 'ground' ||
  a.level === b.level && a.structure === b.structure;

// A visual allowance along the alignment, not a vertical-profile design.
// Two nearby crossings share one deck instead of dropping to ground for
// a few metres and immediately climbing to the next bridge.
const approachRun = 55;
const deckHalfSpan = (width, sine) => (width / 2 + 4) / Math.max(.16, sine) + 5;

function bridge(project, road, line, from, to, level, kind = 'bridge') {
  from = Math.max(0, from);
  to = Math.min(line.length, to);
  if (to - from < .05) return;
  setStructureSpan(project, road, atDistance(line, from), atDistance(line, to), kind, { level });
}

export function interchangeOverpasses(project, site, upper, layers = site.carriers, collectors = []) {
  const lower = layers[1 - upper], spans = [];
  const lowerIds = new Set(site.carriers[1 - upper].map(road => road.id));
  const collectorLines = collectors.filter(route => !route.service && lowerIds.has(route.fromRoad.id));
  const sin = Math.abs(site.arms[0].x * site.arms[1].y - site.arms[0].y * site.arms[1].x);
  const reach = Math.max(30, ...site.shafts.map(f => Number(f.style?.widthM) * 2 || 0)) / sin;
  const { x, y } = site.center;
  const bounds = { minX: x - reach, minY: y - reach, maxX: x + reach, maxY: y + reach };
  const crossingRoads = [
    ...lower.map(road => ({ road, points: pathOf(project, road), width: Number(road.style?.widthM) || 10 })),
    ...collectorLines.map(route => ({ points: route.points, width: 10 })),
  ];
  for (const road of layers[upper]) {
    const line = measureRoad(project, road);
    for (const crossingRoad of crossingRoads) {
      const other = crossingRoad.road;
      const offset = q => Math.hypot(q.x - site.center.x, q.y - site.center.y);
      const q = interchangeCrossings(line.points, crossingRoad.points, bounds)
        .sort((a, b) => offset(a) - offset(b))[0];
      if (!q || offset(q) > reach) continue;
      const ownGrade = gradeAt(project, road, q);
      const otherGrade = other ? gradeAt(project, other, q) : { level: 0, structure: 'ground' };
      if (!samePlane(ownGrade, otherGrade)) continue;
      const at = nearestOnPoints(line.points, q);
      const crossingAngle = Math.abs(at.ux * site.arms[1 - upper].y - at.uy * site.arms[1 - upper].x);
      const halfWidth = deckHalfSpan(crossingRoad.width, crossingAngle);
      spans.push({ road, other, q, line, level: Math.max(ownGrade.level, otherGrade.level + 1),
        from: Math.max(0, at.distance - halfWidth), to: Math.min(line.length, at.distance + halfWidth) });
    }
  }
  // Retain each contact for detaching at-grade nodes at all crossings.
  // Extending adjacent spans to the same join also works on split roads.
  spans.sort((a, b) => a.road.id.localeCompare(b.road.id) || a.from - b.from);
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1], next = spans[i];
    if (prev.road === next.road && prev.level === next.level && next.from - prev.to < 2 * approachRun)
      prev.to = Math.max(prev.to, next.from);
  }
  return spans;
}

function collectorDecks(project, site, upper, layers, feeders) {
  const upperIds = new Set(site.carriers[upper].map(road => road.id));
  const below = [
    ...layers[1 - upper].map(road => pathOf(project, road)),
    ...feeders.filter(route => !upperIds.has(route.fromRoad.id)).map(route => route.points),
  ];
  const level = Math.max(1, ...layers[upper].map(road => gradeAt(project, road, site.center).level));
  const decks = new Map();
  for (const route of feeders) {
    if (route.service || !upperIds.has(route.fromRoad.id)) continue;
    const line = measure(route.points);
    const stations = below.flatMap(path => interchangeCrossings(route.points, path))
      .map(point => nearestOnPoints(line.points, point).distance)
      .filter(at => at > 2 && at < line.length - 2);
    if (!stations.length) continue;
    const sine = Math.abs(site.arms[0].x * site.arms[1].y - site.arms[0].y * site.arms[1].x);
    const allowance = deckHalfSpan(12, sine);
    const first = Math.min(...stations) - allowance;
    const last = Math.max(...stations) + allowance;
    // The end of a shared collector may be a continuing ramp. Keep that
    // junction on the deck when it is too close for a descent.
    decks.set(route.id, {
      from: !route.motorwayEnds[0] && first < approachRun ? 0 : Math.max(2, first),
      to: !route.motorwayEnds[1] && last > line.length - approachRun ? line.length : Math.min(line.length - 2, last),
      level,
    });
  }
  return decks;
}

function rampOverpasses(project, ramp, line, obstacles, surface, retainedPaths) {
  const crossings = [], obstaclesByStation = [];
  for (const otherRoad of obstacles) {
    const path = retainedPaths.get(otherRoad.id) || pathOf(project, otherRoad);
    for (const q of interchangeCrossings(line.points, path)) {
      const contact = nearestOnPoints(line.points, q);
      const at = contact.distance;
      if (at < 2 || line.length - at < 2) continue;
      if (surface?.roads.includes(otherRoad) && (surface.end ? line.length - at : at) < 30) continue;
      const other = gradeAt(project, otherRoad, q), current = gradeAt(project, ramp, q);
      obstaclesByStation.push({ at, ...other });
      if (!samePlane(other, current)) continue;
      const otherContact = nearestOnPoints(path, q);
      const sine = Math.abs(contact.ux * otherContact.uy - contact.uy * otherContact.ux);
      const halfWidth = Math.min(deckHalfSpan(Number(otherRoad.style?.widthM) || 8, sine),
        at - 1, line.length - at - 1);
      crossings.push({ from: at - halfWidth, to: at + halfWidth, level: Math.max(current.level, other.level + 1) });
    }
  }
  const groups = [];
  for (const crossing of crossings.sort((a, b) => a.from - b.from)) {
    const previous = groups.at(-1);
    // Keep closely spaced crossings on one deck, including the space between
    // the two carriageways of the same road.
    if (previous && crossing.from - previous.to <= 2 * approachRun) {
      previous.to = Math.max(previous.to, crossing.to);
      previous.level = Math.max(previous.level, crossing.level);
    } else groups.push(crossing);
  }
  for (const { from, to, level } of groups) {
    const occupied = new Set(obstaclesByStation.filter(p => p.at >= from && p.at <= to &&
      ['bridge', 'elevated'].includes(p.structure)).map(p => p.level));
    let deckLevel = level;
    while (occupied.has(deckLevel)) deckLevel++;
    bridge(project, ramp, line, from, to, deckLevel);
  }
}

function stackDecks(project, ramps, mainlines, center) {
  const flyovers = ramps.filter(route => ['stack', 'flyover', 'three-flyover'].includes(route.profile));
  const crossings = new Map();
  if (!flyovers.length) return crossings;
  let highestMainline = Math.max(0, ...mainlines.map(road => gradeAt(project, road, center).level));
  for (const route of flyovers) {
    const stations = [];
    const line = measure(route.points);
    const remember = point => {
      const { distance } = nearestOnPoints(line.points, point);
      if (distance > 2 && distance < line.length - 2) stations.push(distance);
    };
    for (const mainline of mainlines) for (const point of interchangeCrossings(route.points, pathOf(project, mainline))) {
      const grade = gradeAt(project, mainline, point);
      highestMainline = Math.max(highestMainline, grade.level);
      remember(point);
    }
    for (const other of flyovers) {
      if ((other.from % 2) === (route.from % 2)) continue;
      for (const point of interchangeCrossings(route.points, other.points)) remember(point);
    }
    if (stations.length) crossings.set(route.id, {
      from: Math.max(2, Math.min(...stations) - 18),
      to: Math.min(line.length - 2, Math.max(...stations) + 18),
      diagonal: route.from % 2,
    });
  }
  for (const deck of crossings.values()) deck.level = highestMainline + 1 + deck.diagonal;
  return crossings;
}

function saveGuides(project, route, feature, spacing) {
  const guides = ((project.extensions.engineeringGuides ??= {}).road ??= []);
  const index = ((project.extensions.engineeringRouteIndex ??= {}).road ??= {});
  const contact = (host, pose) => {
    if (!host) return null;
    if (host.rampId) {
      const ids = new Set(host.road.extensions?.engineeringGuideIds || []);
      const guide = guides.find(item => {
        if (!ids.has(item.id)) return false;
        const station = guideParameter(item, pose);
        if (!guideContains(item, station, .01)) return false;
        const contact = guidePose(item, station);
        return contact && Math.hypot(contact.x - pose.x, contact.y - pose.y) < .1 &&
          Math.abs(Math.sin(contact.angle - pose.angle)) < .015;
      });
      if (guide) return { guide };
    }
    const heading = Math.atan2(host.b.y - host.a.y, host.b.x - host.a.x);
    if (Math.abs(Math.sin(heading - pose.angle)) > 1e-4) return null;
    return { guide: { id: host.road.id, type: 'line', invisible: true, a: host.a, b: host.b } };
  };
  const { created, route: ids } = quickDraftGuides(route.pieces,
    contact(route.hosts[0], route.pieces[0].start),
    contact(route.hosts[1], route.pieces.at(-1).end), guides, spacing, uid);
  for (const guide of created) {
    // Only the actual ramp alignment belongs to the generated ramp. The
    // existing-road tangents remain independent supports for editing.
    if (ids.includes(guide.id)) index[guide.id] = [feature.id];
  }
  guides.push(...created);
  feature.extensions.engineeringGuideIds = ids;
}

function connection(project, road, q) {
  const hit = atRoad(project, road, q);
  if (!hit || hit.d > .001) throw Error('匝道端点未接入所选道路');
  const node = insertAt(project, road, hit);
  const smart = persistentSmartPart(road);
  return { node, smart, point: { ...coords(project.nodes[node]), id: smart ? undefined : node } };
}

function terminalTrim(project, site, plan) {
  const arm = plan.terminalArm;
  if (arm == null) return null;
  const shaft = site.shafts[arm % 2];
  if (!project.features.includes(shaft) || shaft.extensions?.engineeringGuideIds?.length ||
      shaft.extensions?.svgSource || persistentSmartPart(shaft)) return null;
  const road = measureRoad(project, shaft), center = site.center;
  const atStart = Math.hypot(road.points[0].x - center.x, road.points[0].y - center.y) < 5;
  if (!atStart && Math.hypot(road.points.at(-1).x - center.x, road.points.at(-1).y - center.y) >= 5) return null;
  const stations = plan.ramps.flatMap(route => {
    const q = route.from === arm ? route.points[0] : route.to === arm ? route.points.at(-1) : null;
    return q ? [nearestOnPoints(road.points, q).distance] : [];
  });
  if (stations.length < 2) return null;
  const cut = atStart ? Math.min(...stations) - 1 : Math.max(...stations) + 1;
  if (cut <= 2 || cut >= road.length - 2) return null;
  const family = project.features.filter(f => f.id === shaft.id || f.extensions?.smartPart?.parent === shaft.id);
  const familyIds = new Set(family.map(f => f.id));
  const beyond = new Set(family.flatMap(f => f.nodes.filter(id => {
    const at = nearestOnPoints(road.points, project.nodes[id]).distance;
    return atStart ? at < cut - .01 : at > cut + .01;
  })));
  const otherShaft = site.shafts[1 - arm % 2];
  if (project.features.some(f => !familyIds.has(f.id) && f.id !== otherShaft.id &&
      f.nodes.some(id => beyond.has(id)))) return null;
  if ([...beyond].some(id => project.nodes[id].crossingPeers?.some(peer => peer.endpoint))) return null;
  if (project.relations.some(relation => family.some(f => JSON.stringify(relation).includes(f.id)))) return null;
  return { shaft, atStart, point: atDistance(road, cut) };
}

export function previewInterchangeOverpasses(project, site, plan, upper) {
  const scene = site.scene, layers = site.carriers;
  const mainline = terminalTrim(project, site, plan) ? [] :
    interchangeOverpasses(scene, site, upper, layers, plan.feeders);
  const collectors = collectorDecks(scene, site, upper, layers, plan.feeders);
  const flyovers = stackDecks(scene, plan.ramps, layers.flat(), site.center);
  const mainLevel = Math.max(0, ...mainline.map(span => span.level));
  const rampBridges = [...plan.feeders, ...plan.ramps].flatMap(route => {
    const bridge = flyovers.get(route.id) || collectors.get(route.id);
    if (!bridge) return [];
    const level = bridge.diagonal == null ? bridge.level : Math.max(bridge.level, mainLevel + 1 + bridge.diagonal);
    return [{ ...bridge, level, line: measure(route.points) }];
  });
  return [...mainline, ...rampBridges].sort((a, b) => a.level - b.level);
}

function retainedStemPaths(project, trim, plan, materialized) {
  const retained = new Map();
  if (!trim) return retained;
  const stations = new Map();
  for (const route of plan.ramps) for (const [end, host] of route.hosts.entries()) {
    const road = materialized.get(host.road.id);
    const part = persistentSmartPart(road);
    if (road !== trim.shaft && part?.parent !== trim.shaft.id) continue;
    const line = measureRoad(project, road);
    const point = end ? route.points.at(-1) : route.points[0];
    const { distance } = nearestOnPoints(line.points, point);
    const atStart = trim.atStart !== !!part?.sourceReversed;
    const previous = stations.get(road.id)?.limit;
    const limit = previous == null ? distance : atStart ? Math.min(distance, previous) : Math.max(distance, previous);
    stations.set(road.id, { line, limit, atStart });
  }
  for (const [id, { line, limit, atStart }] of stations) {
    retained.set(id, atStart ? sliceLine(line, limit, line.length) : sliceLine(line, 0, limit));
  }
  return retained;
}

function trimStemCarriageways(project, stem, atStart, ramps, guides) {
  const rampIds = new Set(ramps.map(ramp => ramp.id));
  const members = project.features.filter(member => persistentSmartPart(member)?.parent === stem.id);
  for (const member of members) {
    const part = persistentSmartPart(member);
    if (part.role !== 'main' || smartMemberParts(member).length !== 1) continue;
    const cutStart = atStart !== !!part.sourceReversed;
    const ordered = cutStart ? member.nodes : [...member.nodes].reverse();
    const cut = ordered.findIndex(id => project.nodes[id].crossingPeers?.some(peer =>
      peer.endpoint && rampIds.has(peer.road)));
    if (cut <= 0 || cut >= ordered.length - 1) continue;
    const stub = new Set(ordered.slice(0, cut));
    if ([...stub].some(id => project.nodes[id].crossingPeers?.length) ||
        project.features.some(road => road !== member && road.nodes.some(id => id === ordered[cut] || stub.has(id))) ||
        project.relations.some(relation => JSON.stringify(relation).includes(member.id))) continue;

    // Each direction has its own last ramp contact. Suppress the cut source
    // interval so the centreline cannot regenerate that bit of carriageway.
    const tail = splitLineAt(project, member, ordered[cut]);
    const deleted = cutStart ? member : tail;
    const kept = cutStart ? tail : member;
    suppressSmartMember(project, deleted);
    for (const guide of guides) if (guide.sourcePath === deleted.id) guide.sourcePath = kept.id;
    removeFeatures(project, [deleted.id]);
  }
}

export function applyInterchange(project, site, plan, { upper = 0, spacing = 4 } = {}) {
  if (plan.conflict) throw Error('匝道相互穿插，请调整半径或立交方向');
  if (!plan.ramps.length || plan.unavailable.length || plan.sharedUnavailable)
    throw Error('所选道路没有足够空间容纳此立交');
  const materialized = new Map();
  const trim = terminalTrim(project, site, plan);
  const layers = site.carriers.map(features => features.map(feature => {
    if (!materialized.has(feature.id)) {
      const [road] = materializeConnectionSelection(project, { scene: site.scene, features: [feature] });
      if (!road) throw Error('无法接入所选道路');
      materialized.set(feature.id, road);
    }
    return materialized.get(feature.id);
  }));
  for (const { road, other, q, line, from, to, level } of trim ? [] : interchangeOverpasses(project, site, upper, layers, plan.feeders)) {
    const shared = other && road.nodes.find(id => other.nodes.includes(id) &&
      Math.hypot(project.nodes[id].x - q.x, project.nodes[id].y - q.y) < 1e-5);
    if (shared) {
      const id = uid();
      project.nodes[id] = { ...project.nodes[shared] };
      road.nodes = road.nodes.map(node => node === shared ? id : node);
      for (const span of road.spans || []) {
        if (span.from === shared) span.from = id;
        if (span.to === shared) span.to = id;
      }
    }
    setRoadStructureSpan(project, road, atDistance(line, from), atDistance(line, to), 'bridge', { level });
  }
  const existing = layers.flat();
  const retainedPaths = retainedStemPaths(project, trim, plan, materialized);
  const decks = stackDecks(project, plan.ramps, existing, site.center);
  const collectorBridges = collectorDecks(project, site, upper, layers, plan.feeders);
  const category = connectionCategory(site.shafts);
  const made = [], generated = new Map();
  const branches = plan.ramps.filter(route => route.hosts.some(host => host.rampId));
  const mainRamps = plan.ramps.filter(route => !branches.includes(route));
  for (const route of [...plan.feeders, ...mainRamps, ...branches]) {
    const roads = route.hosts.map((host, i) => {
      if (route.collector && !route.motorwayEnds[i]) return null;
      const planned = host.rampId || host.collectorId;
      const road = planned ? generated.get(planned) : materialized.get(host.road.id);
      if (!road) throw Error('匝道端点未接入所选道路');
      return road;
    });
    const [from, to] = roads;
    const line = measure(route.points);
    const source = from ? connection(project, from, line.points[0]) : { point: coords(line.points[0]) };
    const destination = to ? connection(project, to, line.points.at(-1)) : { point: coords(line.points.at(-1)) };
    const start = route.service ? { level: 0, structure: 'ground' } :
      from ? gradeAt(project, from, source.point) : gradeAt(project, to, destination.point);
    const end = to ? gradeAt(project, to, destination.point) : start;
    const nodes = [source.point, ...route.points.slice(1, -1).map(coords), destination.point];
    // A short collector bridge at the split must not turn the entire
    // loop into an elevated road. Match the departure only at that end.
    const leaveBridge = start.structure !== 'ground' && end.structure === 'ground';
    const base = leaveBridge ? end : start;
    const ramp = addFeature(project, category, nodes, {
      level: base.level, structure: base.structure,
      properties: { oneway: route.service ? 'no' : 'yes', driving_side: (from || to || route.fromRoad).properties?.driving_side || '' },
      extensions: { smartRoad: { enabled: false }, engineeringGuideIds: [] },
    });
    if (leaveBridge)
      bridge(project, ramp, line, 0, Math.min(24, line.length * .35), start.level,
        start.structure === 'elevated' ? 'bridge' : start.structure);
    else if (start.level !== end.level || start.structure !== end.structure)
      bridge(project, ramp, line, line.length - Math.min(24, line.length * .35),
        line.length, end.level, end.structure === 'elevated' ? 'bridge' : end.structure);
    const surface = route.diamond && { roads: layers[1 - route.major % 2], end: route.from === route.major };
    const deck = decks.get(route.id) || collectorBridges.get(route.id);
    if (deck) bridge(project, ramp, line, deck.from, deck.to, deck.level);
    else rampOverpasses(project, ramp, line, [...existing, ...made], surface, retainedPaths);
    if (source.smart) bindSmartMemberEndpoint(project, ramp, ramp.nodes[0], { road: from.id, node: source.node });
    if (destination.smart) bindSmartMemberEndpoint(project, ramp, ramp.nodes.at(-1), { road: to.id, node: destination.node });
    const guideHosts = route.hosts.map((host, i) => roads[i] ? { ...host, road: roads[i] } : null);
    saveGuides(project, { ...route, hosts: guideHosts }, ramp, spacing);
    made.push(ramp);
    generated.set(route.id, ramp);
  }
  for (const link of plan.surfaceLinks) {
    const ends = link.map(({ road, point }) => ({ road: materialized.get(road.id), point }));
    const [first, second] = ends.map(({ road, point }) => gradeAt(project, road, point));
    if (!samePlane(first, second)) continue;
    const contacts = ends.map(({ road, point }) => connection(project, road, point));
    const connector = addFeature(project, ends[0].road.category, contacts.map(contact => contact.point), {
      level: first.level, structure: first.structure,
      properties: { oneway: 'no' },
      extensions: { smartRoad: { enabled: false } },
    });
    for (const [i, contact] of contacts.entries()) if (contact.smart)
      bindSmartMemberEndpoint(project, connector, connector.nodes[i], { road: ends[i].road.id, node: contact.node });
  }
  if (trim) {
    const oldMembers = project.features.filter(f => persistentSmartPart(f)?.parent === trim.shaft.id);
    const node = insertAt(project, trim.shaft, trim.point);
    const tail = splitSmartRoadAt(project, trim.shaft, node);
    const unused = trim.atStart ? trim.shaft : tail;
    const kept = trim.atStart ? tail : trim.shaft;
    const guides = project.extensions.engineeringGuides.road;
    if (trim.atStart) {
      const replacements = new Map([[unused.id, kept.id]]);
      for (const old of oldMembers) {
        const part = persistentSmartPart(old);
        if (part?.parent !== unused.id) continue;
        const next = project.features.find(f => {
          const candidate = persistentSmartPart(f);
          return candidate?.parent === kept.id && candidate.band === part.band;
        });
        if (next) replacements.set(old.id, next.id);
      }
      for (const guide of guides) if (replacements.has(guide.sourcePath))
        guide.sourcePath = replacements.get(guide.sourcePath);
    }
    removeFeatures(project, project.features.filter(f => f.id === unused.id ||
      persistentSmartPart(f)?.parent === unused.id).map(f => f.id));
    trimStemCarriageways(project, kept, trim.atStart, made, guides);
  }
  return made;
}
