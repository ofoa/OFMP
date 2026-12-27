import { addFeature, category, intersection, uid } from '../model/model.js';
import { isRoad } from '../model/catalog.js';
import { atDistance, measure, nearestOnPoints, sliceLine } from './line-math.js';
import { insertAt } from './geometry.js';
import { circularConnection } from '../../smart-roads/geometry/circular-path.js';
import { bindSmartMemberEndpoint } from '../../smart-roads/model/member-attachments.js';
import { persistentSmartPart, smartMemberViews } from '../../smart-roads/model/smart-member.js';
import { simplifyPolylinePoints } from './simplify.js';
import { autoSimplifyTolerance } from '../state/settings.js';
import { drivingSide } from '../model/driving-side.js';
import { readView } from '../entities/tag-keys.js';

// 派生智能分带的语义只在 properties 视图里，这里刻意读作者视图；确认所有
// 派生分支都携带 tags 后再改回 read。
const ONEWAY_VIEW = { kind: 'tag', key: 'oneway' };
const DRIVING_SIDE_VIEW = { kind: 'tag', key: 'driving_side' };

const EPSILON = 1e-6;
const ROAD_ORDER = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'street',
  'living_street',
  'service',
];

const pointsOf = (project, feature) => feature.nodes.map((id) => project.nodes[id]).filter(Boolean);
const oneWay = (feature) => !!feature && ['yes', '-1'].includes(readView(feature, ONEWAY_VIEW));
const flowSign = (feature) => (readView(feature, ONEWAY_VIEW) === '-1' ? -1 : 1);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const inView = (point, view) =>
  !view || (point.x >= view.x && point.x <= view.x + view.w && point.y >= view.y && point.y <= view.y + view.h);

export function connectionCategory(features) {
  const candidates = features
    .map((feature) => feature.category.replace(/_link$/, ''))
    .filter((id) => ROAD_ORDER.includes(id))
    .sort((a, b) => ROAD_ORDER.indexOf(b) - ROAD_ORDER.indexOf(a));
  const weakest = candidates[0] || 'service';
  return ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(weakest) ? weakest + '_link' : 'service';
}

export function validateConnectionSelection(features, mode = 'connector') {
  if (features.length < 2) throw Error(mode === 'join' ? '生成接入道至少需要两条单向道路' : '生成渠化道至少需要两条单向道路');
  if (features.some((feature) => feature.geometry !== 'line' || !isRoad(feature.category) || !oneWay(feature)))
    throw Error('该功能仅对普通的单向道路路径生效');
}

function intersections(project, a, b, view = null) {
  const output = [];
  const pa = pointsOf(project, a),
    pb = pointsOf(project, b);
  for (let i = 1; i < pa.length; i++)
    for (let j = 1; j < pb.length; j++) {
      const point = intersection(pa[i - 1], pa[i], pb[j - 1], pb[j]);
      if (!point || !inView(point, view)) continue;
      if (!output.some((entry) => distance(entry.point, point) < EPSILON))
        output.push({ point, aSegment: i - 1, bSegment: j - 1 });
    }
  return output;
}

export function nearestIntersection(project, a, b, cursor, view = null) {
  return (
    intersections(project, a, b, view).sort(
      (x, y) => distance(x.point, cursor || x.point) - distance(y.point, cursor || y.point),
    )[0] || null
  );
}

function stationAt(project, feature, point) {
  const path = measure(pointsOf(project, feature));
  path.closed = feature.nodes.length>2 && feature.nodes[0]===feature.nodes.at(-1);
  const hit = nearestOnPoints(path.points, point);
  return hit ? { path, station: hit.fraction * path.length } : null;
}

const pathStation = (path, station) => path.closed
  ? ((station%path.length)+path.length)%path.length : Math.max(0,Math.min(path.length,station));
const pathPoint = (path, station) => atDistance(path,pathStation(path,station));

function tangentAt(path, station, sign = 1) {
  const delta = Math.max(0.05, Math.min(1, path.length / 1000));
  const first = pathPoint(path, station - delta * sign);
  const last = pathPoint(path, station + delta * sign);
  const size = Math.hypot(last.x - first.x, last.y - first.y) || 1;
  return { x: (last.x - first.x) / size, y: (last.y - first.y) / size };
}

function connectorAt(project, from, to, crossing, options = {}) {
  const a = stationAt(project, from, crossing),
    b = stationAt(project, to, crossing);
  if (!a || !b || a.path.length < EPSILON || b.path.length < EPSILON) return null;
  const requestedRadius = Number(options.radius);
  if (Number.isFinite(requestedRadius) && requestedRadius <= 0) return null;
  const radius = Number.isFinite(requestedRadius) ? requestedRadius : 18;
  const precision = Math.max(0.25, Number(options.precision) || 2);
  const fa = flowSign(from),
    fb = flowSign(to);
  const crossingFrom = tangentAt(a.path, a.station, fa);
  const crossingTo = tangentAt(b.path, b.station, fb);
  const tangentLength = radius;
  if (!Number.isFinite(tangentLength) || tangentLength < EPSILON) return null;
  const aStation = a.path.closed ? pathStation(a.path,a.station-fa*tangentLength) : a.station-fa*tangentLength;
  const bStation = b.path.closed ? pathStation(b.path,b.station+fb*tangentLength) : b.station+fb*tangentLength;
  if ((!a.path.closed && (aStation < 0 || aStation > a.path.length)) ||
      (!b.path.closed && (bStation < 0 || bStation > b.path.length)) ||
      (a.path.closed && radius>=a.path.length/2) || (b.path.closed && radius>=b.path.length/2)) return null;
  if (Math.abs(aStation - a.station) < EPSILON || Math.abs(bStation - b.station) < EPSILON) return null;
  const start = atDistance(a.path, aStation),
    end = atDistance(b.path, bStation),
    ta = tangentAt(a.path, aStation, fa),
    tb = tangentAt(b.path, bStation, fb);
  const turn = ta.x * tb.y - ta.y * tb.x,
    dot = ta.x * tb.x + ta.y * tb.y;
  if (dot < -0.94 || Math.abs(turn) < 0.08) return null;
  const points = circularConnection({ ...start, dx: ta.x, dy: ta.y },
    { ...end, dx: tb.x, dy: tb.y }, precision);
  return { points, start, end, aStation, bStation, turn, from, to, crossing,
    fromTangent: ta };
}

function connectedGroups(project, features, tolerance) {
  const parent = new Map(features.map((feature) => [feature.id, feature.id]));
  const root = (id) => {
    while (parent.get(id) !== id) id = parent.get(id);
    return id;
  };
  const join = (a, b) => {
    a = root(a);
    b = root(b);
    if (a !== b) parent.set(b, a);
  };
  for (let i = 0; i < features.length; i++)
    for (let j = i + 1; j < features.length; j++) {
      const a = pointsOf(project, features[i]),
        b = pointsOf(project, features[j]);
      if ([a[0], a.at(-1)].some((x) => [b[0], b.at(-1)].some((y) => distance(x, y) <= tolerance)))
        join(features[i].id, features[j].id);
    }
  return new Set(features.map((feature) => root(feature.id))).size;
}

export function connectorPreview(project, features, cursor, view, options = {}) {
  validateConnectionSelection(features, 'connector');
  const tolerance = Math.max(0.1, Number(options.endpointTolerance) || 1);
  if (connectedGroups(project, features, tolerance) > 4) throw Error('所选道路过于复杂，无法生成渠化道');
  const candidates = [];
  for (let i = 0; i < features.length; i++)
    for (let j = 0; j < features.length; j++) {
      if (i === j) continue;
      const hit = nearestIntersection(project, features[i], features[j], cursor, view);
      if (!hit) continue;
      const item = connectorAt(project, features[i], features[j], hit.point, options);
      if (!item) continue;
      const trafficSide = drivingSide(project, features[i]);
      // Map coordinates grow downward on screen, so the cross-product sign is
      // reversed from the conventional Cartesian diagram: a right turn is
      // positive here and a left-hand-traffic turn is negative.
      const preferred = trafficSide === 'left' ? item.turn < 0 : item.turn > 0;
      if (preferred) candidates.push(item);
    }
  const unique = [];
  for (const item of candidates)
    if (
      !unique.some(
        (other) =>
          other.from.id === item.from.id &&
          other.to.id === item.to.id &&
          distance(other.crossing, item.crossing) < EPSILON,
      )
    )
      unique.push(item);
  if (!unique.length) throw Error('所选道路在画面内没有可生成的顺向渠化道');
  if (unique.length > 8) throw Error('所选道路过于复杂，无法生成渠化道');
  return unique;
}

function endpointOn(project, branch, base, tolerance) {
  // A closed path has no branch endpoint. Its repeated storage seam must not
  // make a roundabout look like a T-branch when selection order changes.
  if(branch.nodes.length>2 && branch.nodes[0]===branch.nodes.at(-1))return null;
  const basePath = measure(pointsOf(project, base));
  const endpoints = [
    { atStart: true, point: project.nodes[branch.nodes[0]] },
    { atStart: false, point: project.nodes[branch.nodes.at(-1)] },
  ];
  return (
    endpoints
      .map((entry) => ({ ...entry, hit: nearestOnPoints(basePath.points, entry.point) }))
      .filter((entry) => entry.hit && entry.hit.d <= tolerance)
      .sort((a, b) => a.hit.d - b.hit.d)[0] || null
  );
}

export function joinPreview(project, features, cursor, view, options = {}) {
  validateConnectionSelection(features, 'join');
  const tolerance = Math.max(0.25, Number(options.endpointTolerance) || 2);
  const bases = features
    .map((base) => ({
      base,
      branches: features
        .filter((feature) => feature !== base)
        .map((branch) => ({ branch, endpoint: endpointOn(project, branch, base, tolerance) }))
        .filter(entry => entry.endpoint),
    }))
    .filter((entry) => entry.branches.length);
  if (!bases.length) throw Error('接入要求路径的起点或终点位于目标路径上');
  bases.sort((a, b) => {
    const da = Math.min(...a.branches.map((entry) => distance(entry.endpoint.point, cursor || entry.endpoint.point)));
    const db = Math.min(...b.branches.map((entry) => distance(entry.endpoint.point, cursor || entry.endpoint.point)));
    return b.branches.length - a.branches.length || da - db;
  });
  // Work with the actual T groups instead of demanding that every selected
  // path end on one common base. Parallel members of a selected family must
  // not invalidate an otherwise valid join. This also supports several
  // ordinary T groups, using the same geometric operation for each branch.
  const output = [], usedBranches = new Set(), usedBases = new Set();
  for (const chosen of bases) {
    if (usedBranches.has(chosen.base.id)) continue;
    for (const { branch, endpoint } of chosen.branches) {
      if (usedBranches.has(branch.id) || usedBases.has(branch.id)) continue;
      if (!inView(endpoint.point, view)) continue;
      const branchFlowsInto = endpoint.atStart ? flowSign(branch) < 0 : flowSign(branch) > 0;
      const from = branchFlowsInto ? branch : chosen.base;
      const to = branchFlowsInto ? chosen.base : branch;
      const item = connectorAt(project, from, to, endpoint.point, options);
      if (!item) throw Error('接入半径超过了路径可用长度，或路径方向无法平滑连接');
      output.push({ ...item, base: chosen.base, branch, endpoint, branchFlowsInto });
      usedBranches.add(branch.id);
      usedBases.add(chosen.base.id);
    }
  }
  if (!output.length) throw Error('画面内没有可接入的丁字交叉点');
  return output;
}

function replaceNodes(project, feature, points) {
  const old = new Set(feature.nodes);
  feature.nodes = points.map((point) => {
    const id = point.id && project.nodes[point.id] ? point.id : uid();
    project.nodes[id] ??= { x: point.x, y: point.y };
    old.delete(id);
    return id;
  });
  for (const id of old)
    if (!project.features.some((other) => other !== feature && other.nodes.includes(id))) delete project.nodes[id];
  feature.spans = [];
  feature.style = { ...feature.style, startCap: 'round', endCap: 'round' };
}

function bindJoinSeam(project, branch, seam) {
  for (const member of smartMemberViews(branch)) {
    const baseline = persistentSmartPart(member)?.baseline;
    if (!baseline?.length) continue;
    const hit = nearestOnPoints(baseline, seam);
    if (!hit || hit.d > EPSILON) continue;
    const a = baseline[hit.index], b = baseline[hit.index + 1];
    if (hit.t <= EPSILON && member.nodes.includes(a.nodeId)) return a.nodeId;
    if (hit.t >= 1 - EPSILON && member.nodes.includes(b.nodeId)) return b.nodeId;
    if (hit.t <= EPSILON || hit.t >= 1 - EPSILON) continue;
    const nodeId = uid();
    project.nodes[nodeId] = { x: seam.x, y: seam.y };
    baseline.splice(hit.index + 1, 0, { ...project.nodes[nodeId], nodeId,
      fraction: a.fraction + (b.fraction - a.fraction) * hit.t });
    return nodeId;
  }
}

export function applyJoin(project, preview, options = {}) {
  const changed = [];
  for (const item of preview) {
    const branch = item.branch,
      path = measure(branch.nodes.map(id => ({ ...project.nodes[id], id }))),
      branchStation = item.branchFlowsInto ? item.aStation : item.bStation,
      retained = item.endpoint.atStart
        ? sliceLine(path, branchStation, path.length)
        : sliceLine(path, 0, branchStation);
    const target = item.branchFlowsInto ? item.end : item.start,
      targetNode = insertAt(project, item.base, target),
      smartTarget = persistentSmartPart(item.base),
      curvePoints = options.simplifyGenerated
        ? simplifyPolylinePoints(item.points, autoSimplifyTolerance(project))
        : item.points,
      curve = item.endpoint.atStart
        ? item.branchFlowsInto
          ? [...curvePoints].reverse()
          : curvePoints
        : item.branchFlowsInto
          ? curvePoints
          : [...curvePoints].reverse();
    const contact = item.endpoint.atStart ? 0 : curve.length - 1;
    curve[contact] = { ...project.nodes[targetNode], id: smartTarget ? undefined : targetNode };
    // Bound the rewritten tail at its tangent point so the unchanged part
    // of a two-node carriageway still inherits edits from its centreline.
    const seam = item.endpoint.atStart ? 0 : retained.length - 1;
    const seamId = bindJoinSeam(project, branch, retained[seam]);
    if (seamId) retained[seam] = { ...retained[seam], id: seamId };
    const farEnd = item.endpoint.atStart ? retained.length - 1 : 0;
    retained[farEnd] = item.endpoint.atStart ? path.points.at(-1) : path.points[0];
    const points = item.endpoint.atStart
      ? [...curve, ...retained.slice(1)]
      : [...retained, ...curve.slice(1)];
    replaceNodes(project, branch, points);
    if (smartTarget) bindSmartMemberEndpoint(project, branch,
      item.endpoint.atStart ? branch.nodes[0] : branch.nodes.at(-1), { road: item.base.id, node: targetNode });
    changed.push(branch);
  }
  return changed;
}

export function addConnectors(project, preview, options = {}) {
  const features = [];
  for (const item of preview) {
    const categoryId = options.category || connectionCategory([item.from, item.to]);
    const fromNode = insertAt(project, item.from, item.start),
      toNode = insertAt(project, item.to, item.end),
      smartFrom = persistentSmartPart(item.from),
      smartTo = persistentSmartPart(item.to),
      curvePoints = options.simplifyGenerated
        ? simplifyPolylinePoints(item.points, autoSimplifyTolerance(project))
        : item.points,
      points = curvePoints.map((point, index) =>
        index === 0 ? { ...project.nodes[fromNode], id: smartFrom ? undefined : fromNode }
          : index === curvePoints.length - 1 ? { ...project.nodes[toNode], id: smartTo ? undefined : toNode } : point,
      );
    const feature = addFeature(project, categoryId, points, {
      style: Number(options.width) > 0 ? { widthM: Number(options.width) } : {},
      properties: { oneway: 'yes', driving_side: readView(item.from, DRIVING_SIDE_VIEW) || '' },
      extensions: {
        generatedConnection: { radius: Number(options.radius) || 18, precision: Number(options.precision) || 2 },
      },
    });
    if (smartFrom) bindSmartMemberEndpoint(project, feature, feature.nodes[0], { road: item.from.id, node: fromNode });
    if (smartTo) bindSmartMemberEndpoint(project, feature, feature.nodes.at(-1), { road: item.to.id, node: toNode });
    features.push(feature);
  }
  return features;
}

export function addRoundabout(project, center, radius, options = {}) {
  const categoryId = options.category || 'tertiary';
  const geometry = category(categoryId, project)?.geometry;
  if (!['line', 'polygon'].includes(geometry)) throw Error('请选择线或面图层');
  const points = roundaboutPoints(center, radius, options.precisionDegrees);
  points.pop();
  const road = geometry === 'line' && isRoad(categoryId);
  const result = addFeature(project, categoryId, points, {
    ...(road ? {
      style: Number(options.width) > 0 ? { widthM: Number(options.width) } : {},
      // `oneway` is a declared tag field and is mirrored into tags by
      // ensureProperties. `junction` is a free OSM tag, so it belongs in tags.
      properties: { oneway: options.direction === '-1' || (!options.direction && drivingSide(project) === 'right') ? '-1' : 'yes' },
      tags: { junction: 'roundabout' },
    } : {}),
    extensions: {
      circle: { center: { ...center }, radius, precisionDegrees: 360 / points.length },
      ...(road ? { ordinaryRoundabout: true } : {}),
    },
  });
  if (geometry === 'line') result.nodes.push(result.nodes[0]);
  return result;
}

export function roundaboutPoints(center, radius, precisionDegrees = 6) {
  const count = Math.max(12, Math.min(720, Math.ceil(360 / Math.max(0.5, Number(precisionDegrees) || 6))));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = ((index % count) * Math.PI * 2) / count;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}

export function connectionDefaults(features = []) {
  const categoryId = connectionCategory(features);
  return {
    category: categoryId,
    width: category(categoryId)?.widthM || 4,
    radius: 18,
    precision: 2,
    precisionDegrees: 6,
  };
}
