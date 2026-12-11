import { simplifyChain, simplifyRing } from './simplify-kernel.js';
export { simplifyChain, simplifyPolylinePoints } from './simplify-kernel.js';
import { rings, allNodes, ringPoints, clearUnusedNodes } from './rings.js';
import { validArea, ringCrossings } from './topology.js';
import { reflowSmartRoadMembers, syncSmartRoadTopology } from '../../smart-roads/model/member-reflow.js';
import { connectSmartRoadCrossings } from '../../smart-roads/model/smart-topology.js';
function selectedRanges(ids, selection) {
  const chosen = new Set(selection || []), ranges = [];
  let start = -1;
  for (let i = 0; i < ids.length; i++) {
    if (chosen.has(ids[i]) && start < 0) start = i;
    if (start >= 0 && (!chosen.has(ids[i + 1]) || i === ids.length - 1)) {
      ranges.push([start, i]);
      start = -1;
    }
  }
  return ranges;
}
function simplifySelectedChain(p, ids, tolerance, selection, protectedIds) {
  const ranges = selectedRanges(ids, selection);
  if (!ranges.length) return [...ids];
  const keep = new Set(ids);
  for (const [from, to] of ranges) {
    const a = Math.max(0, from - 1), b = Math.min(ids.length - 1, to + 1);
    if (b - a < 2) continue;
    const part = simplifyChain(p, ids.slice(a, b + 1), tolerance,protectedIds);
    for (const id of ids.slice(a + 1, b)) keep.delete(id);
    for (const id of part) keep.add(id);
  }
  return ids.filter((id) => keep.has(id));
}
function simplifySelectedRing(p,ids,tolerance,selection,protectedIds){
  const chosen=new Set(selection),anchor=ids.findIndex(id=>!chosen.has(id));
  if(!ids.some(id=>chosen.has(id)))return [...ids];
  if(anchor<0)return simplifyRing(p,ids,tolerance,protectedIds);
  const rotated=[...ids.slice(anchor),...ids.slice(0,anchor)];
  return simplifySelectedChain(p,[...rotated,rotated[0]],tolerance,selection,protectedIds).slice(0,-1);
}
function selectedResultIds(original, result, selection) {
  const chosen = new Set(selection || []);
  if (!chosen.size) return [];
  const selectedIndexes = original.flatMap((id, index) => chosen.has(id) ? [index] : []);
  const surviving = result.filter((id) => chosen.has(id));
  if (surviving.length) return surviving;
  // RDP may remove every selected vertex in a run. Keep the node focus on the
  // nearest surviving vertex in that run (including its tangent anchors), so
  // a second node operation continues to target the same local region.
  const lo = Math.max(0, Math.min(...selectedIndexes) - 1);
  const hi = Math.min(original.length - 1, Math.max(...selectedIndexes) + 1);
  const candidates = result.filter((id) => {
    const index = original.indexOf(id);
    return index >= lo && index <= hi;
  });
  return candidates.length ? [candidates[Math.floor(candidates.length / 2)]] : [];
}
export function simplifyPreview(p, ids, tolerance, nodeSelections = null) {
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1e6)
    throw Error('简化误差需大于 0，且不超过 1000000 米');
  const usage = new Map();
  for (const f of p.features) for (const id of new Set(allNodes(f))) usage.set(id, (usage.get(id) || 0) + 1);
  const protectedIds = new Set([...usage].filter(([, n]) => n > 1).map(([id]) => id));
  for (const f of p.features) {
    for (const s of f.spans || []) {
      protectedIds.add(s.from);
      protectedIds.add(s.to);
    }
  }
  const result = [];
  let before = 0,
    after = 0;
  for (const id of ids) {
    const f = p.features.find((f) => f.id === id);
    if (!f || !['line', 'polygon'].includes(f.geometry)) continue;
    const original = rings(f),
      next = original.map((sourceRing) =>
        (() => {
          const r=[...sourceRing];
          if(f.geometry==='polygon')while(r.length>3&&Math.hypot(p.nodes[r[0]].x-p.nodes[r.at(-1)].x,p.nodes[r[0]].y-p.nodes[r.at(-1)].y)<1e-7)r.pop();
          const localProtected = new Set(protectedIds);
          // Keep the first and last physical segments of a path as tangent
          // anchors.  RDP may remove the neighbour of an endpoint while the
          // endpoint itself survives, silently changing how the path leaves
          // or enters the object.
          const closedLine = f.geometry === 'line' && r.length > 2 &&
            Math.hypot(p.nodes[r[0]].x - p.nodes[r.at(-1)].x,
              p.nodes[r[0]].y - p.nodes[r.at(-1)].y) < 1e-7;
          if (f.geometry === 'line' && r.length > 2 && !closedLine) {
            localProtected.add(r[1]);
            localProtected.add(r.at(-2));
          }
          const selection = nodeSelections?.[f.id];
          return selection?.length
            ? f.geometry==='polygon'?simplifySelectedRing(p,r,tolerance,selection,localProtected):simplifySelectedChain(p, r, tolerance, selection,localProtected)
            : f.geometry === 'polygon'
              ? simplifyRing(p, r, tolerance, localProtected)
              : simplifyChain(p, r, tolerance, localProtected);
        })(),
      );
    if (next.some((r) => r.length < (f.geometry === 'polygon' ? 3 : 2))) throw Error('误差过大会使面退化，请减小误差');
    const pts = next.map((r) => r.map((id) => p.nodes[id]));
    if (
      f.geometry === 'line' &&
      pts[0].slice(1).every((q, i) => Math.hypot(q.x - pts[0][i].x, q.y - pts[0][i].y) < 1e-8)
    )
      throw Error('误差过大会使线路退化，请减小误差');
    if (f.geometry === 'polygon' && !validArea(pts)) throw Error('此次简化会造成自交或破坏孔洞，请减小误差');
    if (f.geometry === 'line' && !ringCrossings(ringPoints(p, f), false).length && ringCrossings(pts, false).length)
      throw Error('此次简化会使线路自交，请减小误差');
    before += original.flat().length;
    after += next.flat().length;
    const selection = nodeSelections?.[f.id];
    result.push({
      id: f.id,
      nodes: next[0],
      holes: next.slice(1),
      selectedNodes: selection?.length ? selectedResultIds(original.flat(), next.flat(), selection) : [],
    });
  }
  if (!result.length) throw Error('请选择需要简化的线或面');
  return { features: result, before, after, protectedCount: protectedIds.size };
}
export function applySimplification(p, preview, { recheckRoads = [] } = {}) {
  const selected = {};
  const smartRoads = new Set(recheckRoads);
  for (const item of preview.features) {
    const f = p.features.find((f) => f.id === item.id);
    if (!f) throw Error('所选对象已不存在');
    if (f.extensions?.smartRoad?.enabled &&
        (f.nodes.length !== item.nodes.length || f.nodes.some((id, i) => id !== item.nodes[i])))
      smartRoads.add(f);
    f.nodes = [...item.nodes];
    if (f.geometry === 'polygon') f.holes = item.holes.map((r) => [...r]);
    if (item.selectedNodes?.length) selected[item.id] = item.selectedNodes.filter((id) => allNodes(f).includes(id));
  }
  for (const item of preview.features) {
    const source = p.features.find((f) => f.id === item.id);
    if (source?.extensions?.smartRoad?.enabled) reflowSmartRoadMembers(p, source);
    if (source?.extensions?.smartPart?.materialized) syncSmartRoadTopology(p, source);
  }
  for (const source of smartRoads) connectSmartRoadCrossings(p, source, null, { preserveSmartPeers: true });
  clearUnusedNodes(p);
  return { selected };
}
