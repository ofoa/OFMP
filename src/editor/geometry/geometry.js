import { remapPlatformTrackNode, splitPlatformTrack } from '../model/platforms.js';
import { nodeWindow } from './node-window.js';
import { inheritAdministrativeRelations,isAdministrativeBoundary,remapAdministrativeBoundaryMember } from '../model/administrative-semantics.js';
import { rings, allNodes } from './rings.js';
import { materializeSVG } from '../import/svg-source.js';
import { detachNode, remapNodes, splitSpans } from './bridges.js';
import { category, uid, intersection } from '../model/model.js';
import { read, write } from '../entities/tag-keys.js';

const ONEWAY = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
const FLOW = { kind: 'properties', key: 'flow', defaultValue: 'forward' };
import { isRoad, isRail } from '../model/catalog.js';
import { reverseDirection, applyPropertyView, propertyView } from '../model/properties.js';
import { detachFeature } from '../model/detach.js';
import { localSnapWindows, spatialIndex } from './spatial-index.js';
import { insertSmartRoadMemberNode, reflowSmartRoadMembers, syncSmartRoadTopology } from '../../smart-roads/model/member-reflow.js';
import { suppressSmartMember, splitSmartMember } from '../../smart-roads/model/smart-member.js';
import { addFeatures } from '../runtime/feature-adapter.js';
export function projectSegment(q, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  const p = { x: a.x + dx * t, y: a.y + dy * t };
  return { ...p, t, d: Math.hypot(q.x - p.x, q.y - p.y) };
}
export function canShare(a, b) {
  // A smart centreline is a design axis, not a physical junction. Its snap
  // position may coincide with another path but never owns that path's node.
  if (a.extensions?.smartRoad?.enabled || b.extensions?.smartRoad?.enabled) return false;
  const aGroup = category(a.category)?.group,
    bGroup = category(b.category)?.group;
  if (a.geometry === 'polygon' && b.geometry === 'polygon' && aGroup === bGroup && ['用地', '建筑'].includes(aGroup))
    return a.level === b.level;
  return (
    a.level === b.level &&
    (a.structure || 'ground') === (b.structure || 'ground') &&
    a.geometry === 'line' &&
    b.geometry === 'line' &&
    ((category(a.category).group === '路网' && category(b.category).group === '路网') ||
      isAdministrativeBoundary(a)&&isAdministrativeBoundary(b) || a.category === b.category)
  );
}
// Shared compatibility policy for drawing and every drag gesture.
export function compatibleSnap(source, target, { smart = true } = {}) {
  if (!source || !target) return true;
  if (!smart) return true;
  if(isAdministrativeBoundary(source))return isAdministrativeBoundary(target);
  // Road-attached points share one smart-snap rule.  Keeping this list in the
  // common compatibility gate makes drawing and node dragging agree.
  if (['junction', 'motorway_junction', 'bridge_name', 'traffic_signals', 'crossing',
    'bus_stop', 'highway_ford', 'parking_entrance', 'fuel',
    'charging_station', 'barrier_toll_booth', 'barrier_lift_gate'].includes(source.category))
    return isRoad(target.category);
  if (['rail_station', 'metro_station', 'tram_stop'].includes(source.category))
    return target.geometry !== 'point' && category(target.category)?.group === '交通路线';
  if (['rail_crossing', 'rail_halt'].includes(source.category)) return isRail(target.category);
  if (category(source.category)?.group === '水系') return category(target.category)?.group === '水系';
  if (isRoad(source.category)) return isRoad(target.category);
  if (source.category === 'metro')
    return ['metro', 'light_rail', 'tram', 'monorail'].includes(target.category);
  if (isRail(source.category)) return isRail(target.category) && target.category !== 'metro';
  // Areas are edited as a family.  Smart snapping must connect adjacent
  // land-use polygons and buildings even when their concrete OSM categories
  // differ (park -> commercial, building -> office, etc.).
  const sourceGroup = category(source.category)?.group;
  const targetGroup = category(target.category)?.group;
  if (sourceGroup === targetGroup && ['用地', '建筑'].includes(sourceGroup)) return true;
  return source.category === target.category;
}
export function findSnap(
  p,
  q,
  {
    enabled = true,
    tolerance = 10,
    sameLayer = false,
    nodesOnly = false,
    endpointsOnly = false,
    sameLevel = true,
    source,
    filter = () => true,
    excludeNode = null,
    indexRevision = 0,
    candidates = null,
    smart = true,
  } = {},
) {
  if (!enabled) return q;
  const eligible = (f) =>
      filter(f) && compatibleSnap(source, f, { smart }) &&
      (!sameLayer || f.category === source.category) && (!sameLevel || f.level === source.level),
    index = candidates ? null : spatialIndex(p, p.features, indexRevision),
    box = { x: q.x - tolerance, y: q.y - tolerance, x2: q.x + tolerance, y2: q.y + tolerance };
  let result = null,
    best = tolerance;
  let node = index?.nearestNode(q,tolerance,eligible,excludeNode,endpointsOnly) || null;
  // Match the source index's spatial scan order for equidistant nodes.
  const localWindows = candidates && localSnapWindows(p, candidates, eligible);
  if (localWindows) {
    for (const { f, window } of localWindows) {
      if (endpointsOnly && (f.geometry !== 'line' || f.nodes[0] === f.nodes.at(-1))) continue;
      const hit = window.nearestMatchingNode(q, node?.d ?? tolerance, excludeNode, endpointsOnly);
      if (hit) node = { ...hit, f };
      if (node?.d === 0) break;
    }
  }
  if (node) result={...node.q,nodeId:node.id,targetId:node.f.id,kind:'node',...(endpointsOnly?{endpoint:true}:{})};
  // Prefer an existing node over a nearly coincident projection onto a segment.
  if (result || endpointsOnly) return result || q;
  const frame = canvasFrameSnap(p, q, tolerance, nodesOnly);
  if (nodesOnly) return frame || q;
  const edges = localWindows ? localWindows
    .filter(item => item.x <= box.x2 && item.x2 >= box.x && item.y <= box.y2 && item.y2 >= box.y)
    .flatMap(({ window }) => window.segments(box, false)) : index.query(index.segments, box, eligible);
  for (const item of edges) {
    if (excludeNode && item.f.id === source.id) {
      const ids = rings(item.f)[item.ring] || [];
      const a = ids[item.index],
        b = ids[(item.index + 1) % ids.length];
      // A moving node may snap to another node or a remote segment of its
      // own line, but never to either incident segment.
      if (a === excludeNode || b === excludeNode) continue;
    }
    const r = projectSegment(q, item.a, item.b);
    if (r.d < best) {
      best = r.d;
      result = { x: r.x, y: r.y, targetId: item.f.id, kind: 'segment' };
    }
  }
  return frame && (!result || Math.hypot(frame.x-q.x,frame.y-q.y)<best) ? frame : result || q;
}
// Canvas boundaries are construction guides, independent of object category,
// height and visibility. They never create topology nodes in another object.
export function canvasFrameSnap(p, q, tolerance, cornersOnly = false) {
  const w=p.extent?.width,h=p.extent?.height;
  if(!(w>0&&h>0))return null;
  const corners=[{x:0,y:0},{x:w,y:0},{x:w,y:h},{x:0,y:h}];
  let result=null,best=tolerance;
  const edgePoints=[{x:Math.max(0,Math.min(w,q.x)),y:0},{x:w,y:Math.max(0,Math.min(h,q.y))},{x:Math.max(0,Math.min(w,q.x)),y:h},{x:0,y:Math.max(0,Math.min(h,q.y))}];
  for(let i=0;i<4;i++){
    const target=cornersOnly?corners[i]:edgePoints[i],hit={...target,d:Math.hypot(q.x-target.x,q.y-target.y)};
    if(hit.d<best){best=hit.d;result={x:hit.x,y:hit.y,kind:'canvas'};}
  }
  return result;
}
export function insertAt(p, f, q, { forceNew = false } = {}) {
  const index = nodeWindow(p, f);
  const existing = index.nearest(q, 1e-6);
  if (existing && !forceNew) return existing.id;
  const nearest = index.nearestSegment(q);
  const best = nearest && { ...nearest, i: nearest.index, ids: rings(f)[nearest.ring] };
  if (!best || best.d > 1e-4) throw Error('交点不在线段上');
  if (f.extensions?.svgSource) materializeSVG(p, [f.id]);
  const id = uid();
  p.nodes[id] = { x: best.x, y: best.y };
  best.ids.splice(best.i + 1, 0, id);
  if (f.extensions?.smartRoad?.enabled) {
    reflowSmartRoadMembers(p, f);
    insertSmartRoadMemberNode(p, f, id);
  } else if (f.extensions?.smartPart?.materialized) {
    syncSmartRoadTopology(p, f);
  }
  return id;
}
export function commitSnap(p, q, source) {
  // Carry the snap target through to the drawing transaction. The branch
  // always keeps its own endpoint ID when it meets a physical carriageway.
  const physicalPoint = () => ({
    x: q.x,
    y: q.y,
    ...(q.smartAttachment ? { smartAttachment: q.smartAttachment } : {}),
  });
  if (!q.targetId || q.kind === 'edge' || q.kind === 'smart-offset') return physicalPoint();
  const target = p.features.find((f) => f.id === q.targetId);
  if (!target || !compatibleSnap(source, target) || !canShare(source, target)) return physicalPoint();
  const id = q.kind === 'node' && p.nodes[q.nodeId] ? q.nodeId : insertAt(p, target, q);
  if (source?.geometry !== 'line' || isAdministrativeBoundary(source)) return { ...p.nodes[id], id };
  return target.extensions?.smartPart?.materialized && isRoad(source.category)
    ? { ...physicalPoint(), smartMemberAttachment: { road: target.id, node: id } }
    : physicalPoint();
}
export function crossings(p, a, b) {
  const hits = [],
    add = (q) => {
      if (q && !hits.some((h) => Math.hypot(h.x - q.x, h.y - q.y) < 1e-5)) hits.push({ x: q.x, y: q.y });
    };
  for (let i = 0; i < a.nodes.length - 1; i++)
    for (let j = 0; j < b.nodes.length - 1; j++) {
      const x = p.nodes[a.nodes[i]],
        y = p.nodes[a.nodes[i + 1]],
        u = p.nodes[b.nodes[j]],
        v = p.nodes[b.nodes[j + 1]],
        q = intersection(x, y, u, v);
      if (q) add(q);
      else {
        for (const n of [x, y]) if (projectSegment(n, u, v).d < 1e-7) add(n);
        for (const n of [u, v]) if (projectSegment(n, x, y).d < 1e-7) add(n);
      }
    }
  return hits;
}
// Find crossings for a group of lines with a uniform grid. This avoids the
// all-pairs segment scan used by rendering junctions and crossing repainting.
export function crossingPairs(p, lines, cellSize = 512) {
  const segments = [],
    cells = new Map(),
    large = [],
    key = (x, y) => x + ',' + y,
    add = (x, y, i) => {
      const k = key(Math.floor(x / cellSize), Math.floor(y / cellSize));
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(i);
    };
  for (const f of lines) {
    if (f.geometry !== 'line') continue;
    for (let i = 1; i < f.nodes.length; i++) {
      const a = p.nodes[f.nodes[i - 1]],
        b = p.nodes[f.nodes[i]],
        s = {
          f,
          a,
          b,
          i,
          minX: Math.min(a.x, b.x),
          maxX: Math.max(a.x, b.x),
          minY: Math.min(a.y, b.y),
          maxY: Math.max(a.y, b.y),
        };
      const x1 = Math.floor(s.minX / cellSize),
        x2 = Math.floor(s.maxX / cellSize),
        y1 = Math.floor(s.minY / cellSize),
        y2 = Math.floor(s.maxY / cellSize),
        at = segments.length;
      segments.push(s);
      if ((x2 - x1 + 1) * (y2 - y1 + 1) > 4096) large.push(at);
      else for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) add(x, y, at);
    }
  }
  const out = new Map(),
    seen = new Set();
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i],
      x1 = Math.floor(s.minX / cellSize),
      x2 = Math.floor(s.maxX / cellSize),
      y1 = Math.floor(s.minY / cellSize),
      y2 = Math.floor(s.maxY / cellSize),
      candidates = new Set(large);
    for (let x = x1; x <= x2; x++)
      for (let y = y1; y <= y2; y++) for (const j of cells.get(key(x, y)) || []) if (j > i) candidates.add(j);
    for (const j of candidates) {
      if (j <= i) continue;
      const t = segments[j];
      if (s.f === t.f || s.maxX < t.minX || t.maxX < s.minX || s.maxY < t.minY || t.maxY < s.minY) continue;
      const hits = [];
      const q = intersection(s.a, s.b, t.a, t.b);
      if (q) hits.push(q);
      else
        for (const n of [s.a, s.b])
          if (projectSegment(n, t.a, t.b).d < 1e-7) hits.push(n);
          else for (const n of [t.a, t.b]) if (projectSegment(n, s.a, s.b).d < 1e-7) hits.push(n);
      if (!hits.length) continue;
      const a = s.f.id,
        b = t.f.id,
        k = a < b ? a + '|' + b : b + '|' + a;
      if (!out.has(k)) out.set(k, []);
      for (const h of hits)
        if (!out.get(k).some((v) => Math.hypot(v.x - h.x, v.y - h.y) < 1e-5)) out.get(k).push({ x: h.x, y: h.y });
    }
  }
  return out;
}
export function splitLineAt(p, f, nodeId) {
  const i = f.nodes.indexOf(nodeId);
  if (!['line', 'polygon'].includes(f.geometry) || i <= 0 || i >= f.nodes.length - 1)
    throw Error('请选择线路中间的节点');
  const original = structuredClone(f);
  let other = detachFeature(f, { shape: 'runtime', id: uid() });
  other.nodes = f.nodes.slice(i);
  f.nodes = f.nodes.slice(0, i + 1);
  if(isAdministrativeBoundary(f,p)){
    const ends=original.extensions?.administrativeManualEnds||{};
    f.extensions={...f.extensions,administrativeManualEnds:{...(ends.start?{start:true}:{}),end:true}};
    other.extensions={...other.extensions,administrativeManualEnds:{start:true,...(ends.end?{end:true}:{})}};
  }
  splitSmartMember(p, original, f, other, nodeId);
  splitSpans(original, f, other);
  if (f.geometry === 'polygon') {
    f.openPath = true;
    other.openPath = true;
  }
  // Insert before the remaining edits so they land on the layered record.
  [other] = addFeatures(p, [other]);
  splitPlatformTrack(p, f, other, nodeId);
  if (f.geometry === 'line' && !isAdministrativeBoundary(f, p)) {
    const next = detachNode(p, other, nodeId, [f, other]);
    remapPlatformTrackNode(p, other, nodeId, next);
  }
  inheritAdministrativeRelations(p,f.id,[other]);
  return other;
}
export function disconnectLineAt(p, f, nodeId) {
  if (f.geometry !== 'line') throw Error('只能断开线路');
  const at = f.nodes.indexOf(nodeId);
  if (at < 0) throw Error('节点不在线路上');
  const point=p.nodes[nodeId];
  const manualBreak=parts=>{
    if(isAdministrativeBoundary(f,p))for(const part of parts){
      const ends={...part.extensions?.administrativeManualEnds};
      for(const [name,id]of [['start',part.nodes[0]],['end',part.nodes.at(-1)]]){
        const q=p.nodes[id];if(q&&Math.hypot(q.x-point.x,q.y-point.y)<1e-6)ends[name]=true;
      }
      part.extensions={...part.extensions,administrativeManualEnds:ends};
    }
    return parts;
  };
  if (f.nodes[0] === f.nodes.at(-1)) {
    f.nodes.pop();
    f.nodes = [...f.nodes.slice(at), ...f.nodes.slice(0, at), nodeId];
    const copy = uid();
    p.nodes[copy] = { ...p.nodes[nodeId] };
    f.nodes[f.nodes.length - 1] = copy;
    f.style = { ...f.style, startCap: 'butt', endCap: 'butt' };
    return manualBreak([f]);
  }
  if (at > 0 && at < f.nodes.length - 1) {
    const other = splitLineAt(p, f, nodeId);
    detachNode(p, other, nodeId);
    remapPlatformTrackNode(p, other, nodeId, other.nodes[0]);
    f.style = { ...f.style, endCap: 'butt' };
    other.style = { ...other.style, startCap: 'butt' };
    return manualBreak([f, other]);
  }
  detachNode(p, f, nodeId);
  remapPlatformTrackNode(p, f, nodeId, f.nodes[at]);
  f.style = { ...f.style, ...(at === 0 ? { startCap: 'butt' } : { endCap: 'butt' }) };
  return manualBreak([f]);
}
export function mergeLines(p, a, b) {
  if (a.geometry !== 'line' || b.geometry !== 'line') throw Error('只能合并两条线路');
  // Detached runtime copies materialize the computed property view, so
  // editor-only values survive the merge and reorientation.
  let x = detachFeature(a, { shape: 'runtime' }),
    y = detachFeature(b, { shape: 'runtime' });
  const same = (u, v) => Math.hypot(p.nodes[u].x - p.nodes[v].x, p.nodes[u].y - p.nodes[v].y) < 1e-6;
  const orientForMerge = (feature) => {
    reverseDirection(feature);
    // Reorientation is an internal normalization needed to concatenate two
    // paths. Unlike the user's “reverse node order” command, it must preserve
    // the real-world travel direction while the stored node order changes.
    const oneway = read(feature, ONEWAY);
    if (oneway === 'yes') write(feature, ONEWAY, '-1');
    else if (oneway === '-1') write(feature, ONEWAY, 'yes');
    const flow = read(feature, FLOW);
    if (flow === 'forward') write(feature, FLOW, 'backward');
    else if (flow === 'backward') write(feature, FLOW, 'forward');
  };
  if (same(x.nodes[0], y.nodes.at(-1))) {
    orientForMerge(x);
    orientForMerge(y);
  }
  else if (same(x.nodes[0], y.nodes[0])) orientForMerge(x);
  else if (same(x.nodes.at(-1), y.nodes.at(-1))) orientForMerge(y);
  if (!same(x.nodes.at(-1), y.nodes[0])) throw Error('两条线的端点必须重合');
  // The first selected object is the result's source of truth. A deliberate
  // join is allowed across width/form differences; only the second geometry
  // and its structure spans are appended.
  const discarded = y.nodes[0],
    joint = x.nodes.at(-1);
  a.nodes = [...x.nodes, ...y.nodes.slice(1)];
  if(x.extensions?.administrativeManualEnds||y.extensions?.administrativeManualEnds)
    a.extensions={...a.extensions,administrativeManualEnds:{...(x.extensions?.administrativeManualEnds?.start?{start:true}:{}),...(y.extensions?.administrativeManualEnds?.end?{end:true}:{})}};
  applyPropertyView(a, propertyView(x));
  a.spans = [...(x.spans || []), ...(y.spans || [])];
  for (const f of p.features) remapNodes(f, new Map([[discarded, joint]]));
  for (const r of p.relations)
    if (r.type === 'crossing') {
      if (r.a === b.id) r.a = a.id;
      if (r.b === b.id) r.b = a.id;
    }
  remapAdministrativeBoundaryMember(p, b.id, a.id);
  suppressSmartMember(p, b);
  p.features = p.features.filter((f) => f !== b);
  return a;
}

export { connectPaths as mergeLinesAtNodes } from './connect-paths.js';
