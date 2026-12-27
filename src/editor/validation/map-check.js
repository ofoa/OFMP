import { compareGrade } from '../geometry/paint-order.js';
import { administrativeProblems, isAdministrativePlace, administrativePlaceId, isAdministrativeRelation } from '../model/administrative-boundaries.js';
import { rings, allNodes, ringPoints, clearUnusedNodes } from '../geometry/rings.js';
import { polygonArea, pointInPolygon } from '../geometry/line-math.js';
import { ringCrossings } from '../geometry/topology.js';
import { isRoad } from '../model/catalog.js';
import { gradeAt } from '../geometry/structure-grade.js';
import { remapNodes } from '../geometry/bridges.js';
import { removeFeatures } from '../model/model.js';
import { smartMemberParts, suppressSmartMember } from '../../smart-roads/model/smart-member.js';
import { deriveSmartProject } from '../../smart-roads/model/derived-project.js';
import { spatialIndex } from '../geometry/spatial-index.js';
import { projectSegment } from '../geometry/geometry.js';
import {partialOverlaps} from './partial-overlaps.js';

export function emptySmartRoadIds(project) {
  const sources = project.features.filter(f => f.geometry === 'line' && isRoad(f.category) &&
    f.extensions?.smartRoad?.enabled && !f.extensions?.ordinaryRoad &&
    f.nodes.length >= 2 && f.nodes.every(id => finite(project.nodes[id])));
  if (!sources.length) return new Set();
  const bound = new Set(project.features.flatMap(feature => smartMemberParts(feature).map(part => part.parent)));
  const candidates = sources.filter(feature => !bound.has(feature.id));
  if (!candidates.length) return new Set();
  // A normal smart road can have exclusively runtime members. An absent
  // persisted member alone does not make the source empty.
  const scene = deriveSmartProject({ ...project, features: candidates,
    styles: project.styles || {}, defaults: project.defaults || {} });
  return new Set(candidates.filter(feature => !scene.smartBands.get(feature.id)?.length).map(feature => feature.id));
}

const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-7;
const finite = (q) => q && Number.isFinite(q.x) && Number.isFinite(q.y);
function cleanRing(points, closed) {
  const result = points.filter((q, i) => !i || !same(q, points[i - 1]));
  if (closed && result.length > 1 && same(result[0], result.at(-1))) result.pop();
  return result;
}
function canonical(points, closed) {
  let ring = cleanRing(points, closed);
  let changed = true;
  while (changed && ring.length > (closed ? 3 : 2)) {
    changed = false;
    ring = ring.filter((q, i, a) => {
      if (!closed && (!i || i === a.length - 1)) return true;
      const before = a[(i + a.length - 1) % a.length],
        after = a[(i + 1) % a.length];
      if (!same(before, after) && projectSegment(q, before, after).d < 1e-7) {
        changed = true;
        return false;
      }
      return true;
    });
  }
  const coordinates = ring.map((q) => q.x.toFixed(6) + ',' + q.y.toFixed(6));
  const rotate = (a) => {
    let best = 0;
    for (let i = 1; i < a.length; i++) if (a[i] < a[best]) best = i;
    return [...a.slice(best), ...a.slice(0, best)].join(';');
  };
  return [coordinates, [...coordinates].reverse()].map((a) => (closed ? rotate(a) : a.join(';'))).sort()[0];
}
function duplicateKey(p, f) {
  const pts = ringPoints(p, f),
    closed = f.geometry === 'polygon' || (pts[0].length > 2 && same(pts[0][0], pts[0].at(-1)));
  return JSON.stringify([
    f.category,
    f.geometry,
    Number(f.level || 0),
    f.structure || 'ground',
    f.geometry === 'point' ? f.name || '' : null,
    f.extensions?.smartRoad || null,
    f.extensions?.smartPart?.parent || null,
    canonical(pts[0], closed),
    pts
      .slice(1)
      .map((r) => canonical(r, true))
      .sort(),
    (f.spans || []).map((s) => [s.kind, s.level, p.nodes[s.from], p.nodes[s.to]]),
  ]);
}
function repeatedPlan(p, f) {
  const mapping = new Map(),
    result = rings(f).map((ids) => {
      const next = [];
      for (const id of ids) {
        if (next.length && same(p.nodes[next.at(-1)], p.nodes[id])) {
          if (id !== next.at(-1)) mapping.set(id, next.at(-1));
        } else next.push(id);
      }
      if (f.geometry === 'polygon' && !f.openPath && next.length > 1 && same(p.nodes[next[0]], p.nodes[next.at(-1)])) {
        const id = next.pop();
        if (id !== next[0]) mapping.set(id, next[0]);
      }
      return next;
    });
  const changed = result.some((ids, i) => ids.length !== rings(f)[i].length);
  return changed && result.every((ids) => ids.length >= (f.geometry === 'polygon' ? 3 : f.geometry === 'line' ? 2 : 1))
    ? { mapping, result }
    : null;
}
export function inspectMap(p) {
  const issues = [],
    used = new Set(),
    seen = new Map(),
    valid = [],
    duplicateKeys = new Map();
  const issue = (code, severity, message, features, point, fixable = false) =>
    issues.push({
      id: issues.length,
      code,
      severity,
      message,
      features,
      point: finite(point) ? { x: point.x, y: point.y } : undefined,
      fixable,
    });
  for (const f of p.features) {
    const ids = allNodes(f);
    ids.forEach((id) => used.add(id));
    const available = ids.map((id) => p.nodes[id]).filter(finite);
    if (ids.some((id) => !p.nodes[id])) {
      issue('missing-node', 'error', '对象引用了不存在的节点', [f.id], available[0]);
      continue;
    }
    if (ids.some((id) => !finite(p.nodes[id]))) {
      issue('invalid-coordinate', 'error', '节点坐标不是有效数字', [f.id], available[0]);
      continue;
    }
    const pts = ringPoints(p, f);
    if (!pts[0].length) {
      issue('empty-object', 'error', '对象没有节点', [f.id]);
      continue;
    }
    valid.push(f);
    for (const [r, ring] of pts.entries()) {
      const minimum = f.geometry === 'polygon' ? 3 : f.geometry === 'line' ? 2 : 1;
      if (ring.length < minimum)
        issue('insufficient-nodes', 'error', '对象或孔洞的节点数量不足', [f.id], ring[0] || pts[0][0]);
      const pairs = ring.length - (f.geometry === 'polygon' && !f.openPath ? 0 : 1);
      for (let i = 0; i < pairs; i++) {
        if (i === ring.length - 1 && same(ring[0], ring.at(-1))) continue;
        if (same(ring[i], ring[(i + 1) % ring.length])) {
          issue('repeated-node', 'warning', '存在相邻重复节点', [f.id], ring[i], !!repeatedPlan(p, f));
          break;
        }
      }
      if (f.geometry === 'polygon' && polygonArea(ring) < 1e-8)
        issue('zero-area', 'error', r ? '孔洞面积为零' : '面面积为零', [f.id], ring[0]);
    }
    if (f.geometry === 'line' && pts[0].slice(1).every((q, i) => same(q, pts[0][i])))
      issue('zero-length', 'error', '线路长度为零', [f.id], pts[0][0]);
    const closed = f.geometry === 'polygon' || (pts[0].length > 2 && same(pts[0][0], pts[0].at(-1)));
    if (f.geometry !== 'point')
      for (const cross of ringCrossings(
        pts.map((r) => cleanRing(r, closed)),
        closed,
        8,
      ))
        issue(
          'self-intersection',
          f.geometry === 'polygon' ? 'error' : 'warning',
          cross.ring === cross.otherRing ? '边界或线路存在自交' : '孔洞与其他边界相交',
          [f.id],
          cross.point,
        );
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].length && !pointInPolygon(pts[i][0], pts[0]))
        issue('hole-outside', 'error', '孔洞位于面外', [f.id], pts[i][0]);
      for (let j = 1; j < i; j++)
        if (pts[i].length && pts[j].length && (pointInPolygon(pts[i][0], pts[j]) || pointInPolygon(pts[j][0], pts[i])))
          issue('hole-overlap', 'error', '两个孔洞重叠或互相包含', [f.id], pts[i][0]);
    }
    const key = duplicateKey(p, f);
    duplicateKeys.set(f.id,key);
    if (seen.has(key))
      issue('duplicate-object', 'warning', '两个对象的分类和几何完全重叠', [seen.get(key), f.id], pts[0][0], true);
    else seen.set(key, f.id);
  }
  const roads = valid.filter((f) => isRoad(f.category) && f.geometry === 'line');
  const emptySmartRoads = emptySmartRoadIds(p);
  for (const f of roads)
    if (emptySmartRoads.has(f.id))
      issue('empty-smart-road', 'warning', '智能道路未关联派生道路', [f.id], p.nodes[f.nodes[0]], true);
  for(const place of valid.filter(f=>isAdministrativePlace(f,p)))
    for(const warning of administrativeProblems(p,place))
      issue(warning.code,'warning',warning.message,warning.features,warning.point);
  const featureIds=new Set(valid.map(f=>f.id));
  for(const relation of p.relations.filter(r=>isAdministrativeRelation(r)))
    for(const id of [administrativePlaceId(relation)].filter(Boolean))
      if(!featureIds.has(id))issue('admin-missing-place','warning','行政关系引用了不存在的地名',[],undefined);
  // Inspection is a snapshot. Do not reuse an editing index after a repair.
  const snapshot = { ...p, features: roads },
    index = spatialIndex(snapshot, roads, 0),
    reported = new Set();
  const keys = duplicateKeys;
  for(const overlap of partialOverlaps(p,valid,keys))
    issue('partial-overlap','info','对象的部分区段重叠，请确认是否符合绘图意图',overlap.features,overlap.point);
  for (const f of roads)
    for (const id of [f.nodes[0], f.nodes.at(-1)]) {
      const q = p.nodes[id],
        box = { x: q.x - 0.05, y: q.y - 0.05, x2: q.x + 0.05, y2: q.y + 0.05 };
      for (const item of index.query(index.segments, box, (g) => g !== f)) {
        const other = item.f;
        if (other === f || [item.a, item.b].some(point => Math.hypot(q.x - point.x, q.y - point.y) <= 1e-6)) continue;
        const hit = projectSegment(q, item.a, item.b);
        if (hit.d > 0.05 || compareGrade(gradeAt(p, f, q), gradeAt(p, other, hit))) continue;
        const key = [f.id, other.id].sort().join('|') + '|' + q.x.toFixed(6) + ',' + q.y.toFixed(6);
        if (reported.has(key) || keys.get(f.id) === keys.get(other.id)) continue;
        reported.add(key);
        issue('unjoined-endpoint', 'info', '道路端点接近其他道路，请确认是否需要对齐', [f.id, other.id], q);
      }
    }
  const orphan = Object.keys(p.nodes).filter((id) => !used.has(id));
  if (orphan.length)
    issue('orphan-node', 'info', '有 ' + orphan.length + ' 个未被对象使用的节点', [], p.nodes[orphan[0]]);
  return issues.sort(
    (a, b) => ({ error: 0, warning: 1, info: 2 })[a.severity] - { error: 0, warning: 1, info: 2 }[b.severity],
  );
}
// Revalidate before editing: old results must never delete changed geometry.
export function repairMapIssue(p, issue) {
  const objects = issue.features.map((id) => p.features.find((f) => f.id === id));
  if (objects.some((f) => !f) || objects.some((f) => allNodes(f).some((id) => !finite(p.nodes[id])))) return false;
  if (issue.code === 'empty-smart-road' && objects.length === 1) {
    if (!emptySmartRoadIds(p).has(objects[0].id)) return false;
    removeFeatures(p, [objects[0].id]);
    return true;
  }
  if (issue.code === 'repeated-node' && objects.length === 1) {
    const f = objects[0],
      plan = repeatedPlan(p, f);
    if (!plan) return false;
    for (const item of p.features) remapNodes(item, plan.mapping);
    f.nodes = plan.result[0];
    if (f.holes) f.holes = plan.result.slice(1);
    for (const item of p.features)
      if (item.extensions?.smartPart?.baseline) {
        const seen = new Set();
        item.extensions.smartPart.baseline = item.extensions.smartPart.baseline.filter(
          (q) => !seen.has(q.nodeId) && seen.add(q.nodeId),
        );
      }
    clearUnusedNodes(p);
    return true;
  }
  if (issue.code === 'duplicate-object' && objects.length === 2) {
    const [a, b] = objects;
    if (duplicateKey(p, a) !== duplicateKey(p, b)) return false;
    const remove = !b.name?.trim() || a.name?.trim() ? b : a;
    suppressSmartMember(p, remove);
    const ids = [
      remove.id,
      ...p.features.filter((f) => f.extensions?.smartPart?.parent === remove.id).map((f) => f.id),
    ];
    removeFeatures(p, ids);
    return true;
  }
  return false;
}
