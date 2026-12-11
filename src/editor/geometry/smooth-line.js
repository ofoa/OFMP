import { uid } from '../model/model.js';
import { allNodes, clearUnusedNodes } from './rings.js';
import { ringCrossings,validArea } from './topology.js';
import { eulerEnd } from './engineering-connector.js';
import { reflowSmartRoadMembers, syncSmartRoadTopology } from '../../smart-roads/model/member-reflow.js';
import { connectSmartRoadCrossings } from '../../smart-roads/model/smart-topology.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a, b) => a.x * b.y - a.y * b.x;
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const same = (a, b) => distance(a, b) < 1e-7;

function spiralArcSpiral(heading, turn, radius, pointCount = 0) {
  const curvature = Math.sign(turn) / radius;
  const spiral = radius * Math.abs(turn) * 0.25;
  const arc = radius * Math.abs(turn) - spiral;
  const pieces = [[spiral, 0, curvature], [arc, curvature, curvature],
    [spiral, curvature, 0]];
  let pose = { x: 0, y: 0, angle: heading };
  const points = pointCount ? [{ x: 0, y: 0 }] : null;
  const intervals = pointCount - 1;
  const sideCount = Math.max(2, Math.floor(intervals / 5));
  const counts = [sideCount, intervals - 2 * sideCount, sideCount];
  let chordError = 0;
  for (const [index, [length, k0, k1]] of pieces.entries()) {
    if (points) {
      const count = counts[index];
      chordError = Math.max(chordError, length * length / (count * count * radius * 8));
      for (let i = 1; i <= count; i++) {
        const s = length * i / count;
        const q = eulerEnd(pose, s, k0, k0 + (k1 - k0) * i / count);
        points.push({ x: q.x, y: q.y });
      }
    }
    pose = eulerEnd(pose, length, k0, k1);
  }
  return { pose, points, chordError };
}

function lineIntersection(a, directionA, b, directionB) {
  const denominator = cross(directionA, directionB);
  if (Math.abs(denominator) < 1e-5) return null;
  const along = cross(subtract(b, a), directionB) / denominator;
  return { x: a.x + directionA.x * along, y: a.y + directionA.y * along };
}

// Distance to a polyline is 1-Lipschitz. The bound below certifies that no
// untested point on a source segment exceeds the requested deviation.
function directedWithin(from, to, tolerance) {
  let budget = 20000;
  // The certificate needs distance and segment index only. Precompute the
  // target segments once instead of rebuilding its station table per query.
  const segments = to.slice(1).flatMap((b, index) => {
    const a = to[index], dx = b.x - a.x, dy = b.y - a.y, square = dx * dx + dy * dy;
    return square < 1e-18 ? [] : [{ a, dx, dy, square, index,
      x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) }];
  });
  const hit = (point) => {
    let best = Infinity, index = -1;
    for (const segment of segments) {
      const outsideX = Math.max(segment.x - point.x, 0, point.x - segment.x2);
      const outsideY = Math.max(segment.y - point.y, 0, point.y - segment.y2);
      if (outsideX * outsideX + outsideY * outsideY >= best) continue;
      const x = point.x - segment.a.x, y = point.y - segment.a.y;
      const t = Math.max(0, Math.min(1, (x * segment.dx + y * segment.dy) / segment.square));
      const dx = x - t * segment.dx, dy = y - t * segment.dy, square = dx * dx + dy * dy;
      if (square < best) { best = square; index = segment.index; }
    }
    return index < 0 ? null : { d: Math.sqrt(best), index };
  };
  const check = (a, b, da, db, depth) => {
    if (Math.max(da, db) > tolerance + 1e-7) return false;
    const length = distance(a, b);
    if ((da + db + length) / 2 <= tolerance + 1e-7) return true;
    if (depth >= 22 || --budget < 0) return false;
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dm = hit(middle)?.d ?? Infinity;
    return check(a, middle, da, dm, depth + 1) &&
      check(middle, b, dm, db, depth + 1);
  };
  for (let i = 1; i < from.length; i++) {
    const a = from[i - 1], b = from[i];
    const ha = hit(a), hb = hit(b);
    if (!ha || !hb) return false;
    if (ha.d < 1e-7 && hb.d < 1e-7 && ha.index === hb.index) continue;
    if (!check(a, b, ha.d, hb.d, 0)) return false;
  }
  return true;
}

function withinDeviation(original, candidate, tolerance) {
  return directedWithin(original, candidate, tolerance) &&
    directedWithin(candidate, original, tolerance);
}

function fitBend(points, first, last, tolerance, startFraction, endFraction, pointCount) {
  const source = points.slice(first - 1, last + 2);
  const start = source[0], next = source[1];
  const beforeEnd = source.at(-2), end = source.at(-1);
  const firstLength = distance(start, next), lastLength = distance(beforeEnd, end);
  if (Math.min(firstLength, lastLength) < 1e-6) return null;
  const a = { x: (next.x - start.x) / firstLength, y: (next.y - start.y) / firstLength };
  const b = { x: (end.x - beforeEnd.x) / lastLength,
    y: (end.y - beforeEnd.y) / lastLength };
  const heading = Math.atan2(a.y, a.x);
  const turn = wrap(Math.atan2(b.y, b.x) - heading);
  if (Math.abs(turn) < Math.PI / 180 || Math.abs(turn) > Math.PI * 0.92) return null;
  const crossing = lineIntersection(start, a, beforeEnd, b);
  if (!crossing) return null;
  const unit = spiralArcSpiral(heading, turn, 1).pose;
  const sum = { x: a.x + b.x, y: a.y + b.y };
  const tangentUnit = dot(unit, sum) / dot(sum, sum);
  if (!(tangentUnit > 0)) return null;
  const minimum = Math.max(0, dot(subtract(crossing, next), a),
    dot(subtract(beforeEnd, crossing), b));
  const maximum = Math.min(dot(subtract(crossing, start), a) -
      startFraction * firstLength,
    dot(subtract(end, crossing), b) - (1 - endFraction) * lastLength);
  if (!(maximum > minimum + 1e-5)) return null;
  const low = Math.max(0.001, minimum / tangentUnit);
  const high = maximum / tangentUnit;
  if (!(high > low)) return null;
  for (let i = 0; i < 48; i++) {
    const radius = high - (high - low) * i / 47;
    const shape = spiralArcSpiral(heading, turn, radius, pointCount);
    const tangent = tangentUnit * radius;
    const origin = { x: crossing.x - a.x * tangent, y: crossing.y - a.y * tangent };
    const curve = shape.points.map((point) => ({ x: origin.x + point.x, y: origin.y + point.y }));
    const candidate = [start, ...curve, end];
    // Reserve the analytic curve's chord error, so a denser sampling of the
    // same Euler/arc shape cannot consume the allowed geometric deviation.
    if (tolerance > shape.chordError * 2 &&
        withinDeviation(source, candidate, tolerance - shape.chordError * 2))
      return { first, last, curve, radius, pointCount,
        resample: (count) => spiralArcSpiral(heading, turn, radius, count).points
          .map((point) => ({ x: origin.x + point.x, y: origin.y + point.y })) };
  }
  return null;
}

function bendGroups(points) {
  const groups = [];
  let current = null;
  for (let i = 1; i < points.length - 1; i++) {
    const before = subtract(points[i], points[i - 1]);
    const after = subtract(points[i + 1], points[i]);
    const angle = Math.atan2(cross(before, after), dot(before, after));
    const sign = Math.abs(angle) >= Math.PI / 180 ? Math.sign(angle) : 0;
    if (!sign) { current = null; continue; }
    if (current?.sign === sign && current.last === i - 1) current.last = i;
    else groups.push(current = { first: i, last: i, sign });
  }
  return groups;
}

function smoothChain(points, tolerance) {
  if (points.length < 3) return { points: [...points], bends: 0 };
  const groups = bendGroups(points);
  // Allocate samples from the source corners, independent of the allowed
  // deviation. Merging several corners into one bend keeps their combined
  // allocation. A looser fit may cover more corners, never fewer samples.
  const cornerSamples = points.map((point, i) => {
    if (!i || i === points.length - 1) return 0;
    const before = subtract(point, points[i - 1]), after = subtract(points[i + 1], point);
    const turn = Math.abs(Math.atan2(cross(before, after), dot(before, after)));
    return Math.max(12, Math.ceil(turn / (Math.PI / 90)));
  });
  const fitted = [];
  const solve = (first, last, startFraction, endFraction) => {
    const pointCount = cornerSamples.slice(first, last + 1).reduce((sum, count) => sum + count + 1, 0);
    const bend = fitBend(points, first, last, tolerance, startFraction, endFraction, pointCount);
    if (bend) { fitted.push(bend); return; }
    if (first === last) return;
    let split = first, longest = -1;
    for (let i = first; i < last; i++) {
      const size = distance(points[i], points[i + 1]);
      if (size > longest) { longest = size; split = i; }
    }
    solve(first, split, startFraction, 0.5);
    solve(split + 1, last, 0.5, endFraction);
  };
  for (const [index, group] of groups.entries()) {
    const previous = groups[index - 1], next = groups[index + 1];
    solve(group.first, group.last,
      previous?.last === group.first - 1 ? 0.5 : 0.15,
      next?.first === group.last + 1 ? 0.5 : 0.85);
  }
  fitted.sort((a, b) => a.first - b.first);
  const assemble = () => {
    const result = [points[0]];
    let cursor = 0;
    for (const bend of fitted) {
      const startIndex = bend.first - 1;
      while (cursor < startIndex) result.push(points[++cursor]);
      for (const point of bend.curve) if (!same(result.at(-1), point)) result.push(point);
      cursor = bend.last;
    }
    while (cursor < points.length - 1) result.push(points[++cursor]);
    return result;
  };
  let result = assemble();
  const target = points.length + fitted.reduce((sum, bend) => sum +
    cornerSamples.slice(bend.first, bend.last + 1).reduce((a, b) => a + b, 0), 0);
  // Tangent endpoints can coincide when neighbouring bends meet. Deduplicate
  // the join and distribute its sample to the analytic curves themselves.
  if (fitted.length && result.length < target) {
    let missing = target - result.length;
    for (const bend of fitted) {
      const extra = Math.ceil(missing / fitted.length);
      if (!extra) break;
      bend.pointCount += extra;
      bend.curve = bend.resample(bend.pointCount);
      missing -= extra;
    }
    result = assemble();
  }
  return { points: result, bends: fitted.length };
}

function smoothOpen(points, tolerance, protectedIds) {
  if (points.length < 3) return { points: [...points], bends: 0 };
  const anchors = [0, ...points.slice(1, -1)
    .flatMap((point, index) => protectedIds.has(point.id) ? [index + 1] : []),
  points.length - 1];
  const result = [];
  let count = 0;
  for (let i = 1; i < anchors.length; i++) {
    const part = smoothChain(points.slice(anchors[i - 1], anchors[i] + 1), tolerance);
    if (i > 1) part.points.shift();
    result.push(...part.points);
    count += part.bends;
  }
  return { points: result, bends: count };
}

function lockEndpointDirections(source, result) {
  if (source.length < 3 || result.length < 3) return result;
  const start = source[0], next = source[1], end = source.at(-1), beforeEnd = source.at(-2);
  const setAlong = (index, origin, direction) => {
    const point = result[index], length = distance(origin, point);
    if (!point || length < 1e-7) return;
    result[index] = { ...point, x: origin.x + direction.x * length, y: origin.y + direction.y * length };
  };
  const firstLength = distance(start, next), lastLength = distance(beforeEnd, end);
  if (firstLength > 1e-7) setAlong(1, start, {
    x: (next.x - start.x) / firstLength,
    y: (next.y - start.y) / firstLength,
  });
  const last = result.length - 2;
  if (lastLength > 1e-7) setAlong(last, end, {
    x: (beforeEnd.x - end.x) / lastLength,
    y: (beforeEnd.y - end.y) / lastLength,
  });
  return result;
}

function smoothClosed(points, tolerance, protectedIds) {
  if (points.length < 4) return { points: [...points], bends: 0 };
  let far = 1;
  for (let i = 2; i < points.length - 1; i++)
    if (distance(points[i], points[0]) > distance(points[far], points[0])) far = i;
  const first = smoothOpen(points.slice(0, far + 1), tolerance, protectedIds);
  const second = smoothOpen([points[far], ...points.slice(far + 1)], tolerance, protectedIds);
  const joined = [...first.points.slice(0, -1), ...second.points];
  lockEndpointDirections(points, joined);
  if (same(joined[0], joined.at(-1))) joined[joined.length - 1] = { ...joined[0], id: joined[0].id };
  else joined.push({ ...joined[0], id: joined[0].id });
  return { points: joined, bends: first.bends + second.bends };
}
function selectedRanges(points, selection) {
  const chosen = new Set(selection || []), ranges = [];
  let start = -1;
  for (let i = 0; i < points.length; i++) {
    if (chosen.has(points[i].id) && start < 0) start = i;
    if (start >= 0 && (!chosen.has(points[i + 1]?.id) || i === points.length - 1)) {
      ranges.push([start, i]);
      start = -1;
    }
  }
  return ranges;
}
function smoothSelected(points, tolerance, protectedIds, selection) {
  const ranges = selectedRanges(points, selection);
  if (!ranges.length) return { points: [...points], bends: 0 };
  let output = [...points], bends = 0;
  // Work from the end so replacing one range never changes later indexes.
  for (const [from, to] of ranges.reverse()) {
    const a = Math.max(0, from - 1), b = Math.min(output.length - 1, to + 1);
    if (b - a < 2) continue;
    const source = output.slice(a, b + 1);
    const part = smoothOpen(source, tolerance, protectedIds);
    if (!part.bends) continue;
    // Keep an ephemeral selection marker on the replacement curve.  A fitted
    // bend normally replaces the selected source vertices with newly sampled
    // points, so their old ids cannot be used to restore the node selection
    // after the edit.  Mark only the interior of the replaced span; the two
    // neighbouring tangent anchors remain unselected.
    const replacement = lockEndpointDirections(source, part.points)
      .map((point, index, all) => ({
        ...point,
        ...(index > 0 && index < all.length - 1 ? { _selectedForEdit: true } : {}),
      }));
    output.splice(a, b - a + 1, ...replacement);
    bends += part.bends;
  }
  return { points: output, bends };
}
function smoothSelectedRing(points,tolerance,protectedIds,selection){
 const chosen=new Set(selection),anchor=points.findIndex(p=>!chosen.has(p.id));
 if(!points.some(p=>chosen.has(p.id)))return {points:[...points,points[0]],bends:0};
 if(anchor<0)return smoothClosed([...points,points[0]],tolerance,protectedIds);
 const rotated=[...points.slice(anchor),...points.slice(0,anchor)];
 return smoothSelected([...rotated,rotated[0]],tolerance,protectedIds,selection);
}

export function smoothPreview(project, ids, tolerance, nodeSelections = null) {
  if (!Number.isFinite(tolerance) || tolerance < 0.1 || tolerance > 1e6)
    throw Error('最大允许偏差应为 0.1–1000000 米');
  const usage = new Map();
  for (const feature of project.features)
    for (const id of new Set(allNodes(feature))) usage.set(id, (usage.get(id) || 0) + 1);
  const protectedIds = new Set([...usage].filter(([, count]) => count > 1).map(([id]) => id));
  for (const feature of project.features) {
    for (const span of feature.spans || []) {
      protectedIds.add(span.from); protectedIds.add(span.to);
    }
  }
  const features = [];
  let before = 0, after = 0, bends = 0;
  for (const id of ids) {
    const feature = project.features.find((item) => item.id === id);
    if (!feature || !['line', 'polygon'].includes(feature.geometry)) continue;
    const sourceRings = feature.geometry === 'polygon'
      ? [feature.nodes, ...(feature.holes || [])]
      : [feature.nodes];
    const selection = nodeSelections?.[feature.id];
    const resultRings = [];
    let featureBends = 0;
    for (const ringIds of sourceRings) {
      const original = ringIds.map((nodeId) => ({ ...project.nodes[nodeId], id: nodeId }));
      if(feature.geometry==='polygon')while(original.length>3&&same(original[0],original.at(-1)))original.pop();
      if (original.length < 3) { resultRings.push(original); continue; }
      const closed = feature.geometry === 'polygon' || same(original[0], original.at(-1));
      const { points: rawResult, bends: count } = selection?.length
        ? closed?smoothSelectedRing(feature.geometry==='polygon'?original:original.slice(0,-1),tolerance,protectedIds,selection):smoothSelected(original, tolerance, protectedIds, selection)
        : closed
          ? smoothClosed(feature.geometry==='polygon'?[...original,original[0]]:original, tolerance, protectedIds)
          : smoothOpen(original, tolerance, protectedIds);
      const result = closed ? rawResult : lockEndpointDirections(original, rawResult);
      const originalCrossingPoints = closed&&same(original[0],original.at(-1)) ? original.slice(0, -1) : original;
      const resultCrossingPoints = closed ? result.slice(0, -1) : result;
      if (!ringCrossings([originalCrossingPoints], closed).length &&
        ringCrossings([resultCrossingPoints], closed).length)
        throw Error('平滑后会产生自交，请减小最大允许偏差');
      resultRings.push(result);
      before += original.length;
      after += result.length;
      featureBends += count;
    }
    if (!featureBends) continue;
    if(feature.geometry==='polygon'&&!validArea(resultRings.map(r=>same(r[0],r.at(-1))?r.slice(0,-1):r)))throw Error('此次平滑会破坏面或孔洞，请减小最大允许偏差');
    bends += featureBends;
    const selectedPoints = selection?.length
      ? resultRings.flat().filter((point) => point._selectedForEdit || selection.includes(point.id))
      : [];
    features.push(feature.geometry === 'polygon'
      ? { id, rings: resultRings, selectedPoints }
      : { id, points: resultRings[0], selectedPoints });
  }
  if (!ids.length) throw Error('请选择需要平滑的线或面');
  return { features, before, after, bends };
}

export function applySmoothing(project, preview, { connectCrossings = true } = {}) {
  const selected = {};
  const smartRoads = [];
  for (const item of preview.features) {
    const feature = project.features.find((candidate) => candidate.id === item.id);
    if (!feature) throw Error('所选对象已不存在');
    const ringsToApply = item.rings || [item.points];
    const pointIds=new Map();
    const converted=ringsToApply.map(ring=>ring.map((point) => {
      if (pointIds.has(point))return pointIds.get(point);
      if (point.id && project.nodes[point.id]){pointIds.set(point,point.id);return point.id;}
      const id = uid();
      project.nodes[id] = { x: point.x, y: point.y };
      pointIds.set(point,id);
      return id;
    }));
    feature.nodes=converted[0];
    const selectedPoints = item.selectedPoints || [];
    const selectedIds = [];
    for (const point of selectedPoints) {
      const id=pointIds.get(point);if(id)selectedIds.push(id);
    }
    if (selectedIds.length) selected[item.id] = [...new Set(selectedIds)];
    if (feature.geometry === 'polygon') feature.holes = converted.slice(1);
  }
  for (const item of preview.features) {
    const feature = project.features.find((candidate) => candidate.id === item.id);
    if (feature?.extensions?.smartRoad?.enabled) {
      reflowSmartRoadMembers(project, feature);
      smartRoads.push(feature);
    }
    if (feature?.extensions?.smartPart?.materialized)
      syncSmartRoadTopology(project, feature);
  }
  if (connectCrossings) for (const feature of smartRoads)
    connectSmartRoadCrossings(project, feature, null, { preserveSmartPeers: true });
  clearUnusedNodes(project);
  return { selected, smartRoads };
}
