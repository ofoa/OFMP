import { rings, allNodes, ringOf, clearUnusedNodes } from './rings.js';
import { materializeSVG } from '../import/svg-source.js';
import { addFeature, category, removeFeature, uid } from '../model/model.js';
import { detachNode } from './bridges.js';
import { nodeWindow } from './node-window.js';
import { measure } from './line-math.js';
import { reflowSmartRoadMembers, removeSmartRoadMemberNodes, syncSmartRoadTopology } from '../../smart-roads/model/member-reflow.js';
import { releaseSmartRoadForDeletedMember } from '../../smart-roads/model/smart-member.js';
import { captureGeneratedMemberNodes } from '../../smart-roads/model/manual-sections.js';
import { releaseSmartEndTargets, incomingEndTargetRoads } from '../../smart-roads/geometry/end-target.js';
import { detachFeature } from '../model/detach.js';

export function nodesInBox(p, f, box) {
  if (f.nodes.length > 4096)
    return nodeWindow(p, f)
      .visible(box)
      .map((item) => item.id);
  return allNodes(f).filter((id) => {
    const q = p.nodes[id];
    return q.x >= box.x && q.x <= box.x2 && q.y >= box.y && q.y <= box.y2;
  });
}
export function deleteNodes(p, f, ids, ownersOf = null, smartMembers = null) {
  if (f.extensions?.svgSource) materializeSVG(p, [f.id]);
  const removed = new Set(ids),
    next = f.nodes.filter((id) => !removed.has(id));
  const holes = (f.holes || []).map((r) => r.filter((id) => !removed.has(id))).filter((r) => r.length >= 3);
  if (!removed.size) return;
  // Record source stations before altering the centreline. Only matching
  // untouched member nodes are removed; manually edited ranges stay intact.
  const before = measure(f.nodes.map((id) => p.nodes[id]).filter(Boolean));
  const sourceFractions =
    f.extensions?.smartRoad?.enabled && before.length
      ? f.nodes
          .map((id, index) => ({ id, fraction: before.stations[index] / before.length }))
          .filter((entry) => removed.has(entry.id) && entry.fraction > 1e-8 && entry.fraction < 1 - 1e-8)
          .map((entry) => entry.fraction)
      : [];
  if (next.length < { point: 1, line: 2, polygon: 3 }[f.geometry]) {
    // Deleting the last usable nodes of one physical member is intentional.
    // Record the removed source range before its ordinary-path removal so
    // the runtime cannot recreate it on the next repaint.
    releaseSmartRoadForDeletedMember(p, f);
    removeFeature(p, f.id);
    return;
  }
  // A materialised smart-road member is a locally editable physical path.
  // Removing one of its nodes must never trim the centreline or sibling
  // members; only source-road edits are allowed to propagate topology.
  const surviving = new Set(next);
  const replacement = new Map();
  let following = null;
  for (let i = f.nodes.length - 1; i >= 0; i--) {
    const id = f.nodes[i];
    if (surviving.has(id)) following = id;
    else replacement.set(id, following);
  }
  let previous = null;
  for (const id of f.nodes) {
    if (surviving.has(id)) previous = id;
    else if (!replacement.get(id)) replacement.set(id, previous);
  }
  f.spans = (f.spans || []).flatMap((span) => {
    const from = replacement.get(span.from) || span.from;
    const to = replacement.get(span.to) || span.to;
    return from === to ? [] : [{ ...span, from, to }];
  });
  p.relations = p.relations.filter(
    (r) =>
      r.type !== 'crossing' ||
      ![r.a, r.b].includes(f.id) ||
      !ids.some((id) => Math.hypot(p.nodes[id].x - r.anchor.x, p.nodes[id].y - r.anchor.y) < 1e-6),
  );
  f.nodes = next;
  if (f.holes) f.holes = holes;
  if (f.extensions?.smartPart?.materialized) syncSmartRoadTopology(p, f);
  if (sourceFractions.length) removeSmartRoadMemberNodes(p, f, sourceFractions);
  else if (f.extensions?.smartRoad?.enabled) reflowSmartRoadMembers(p, f);
  if (ownersOf) {
    for (const id of removed)
      if (!ownersOf(id).some((feature) => allNodes(feature).includes(id))) delete p.nodes[id];
  } else {
    const used = new Set(p.features.flatMap(allNodes));
    for (const id of removed) if (!used.has(id)) delete p.nodes[id];
  }
}
export function copyNodes(p, f, ids) {
  const chosen = new Set(ids),
    ring = ringOf(f, ids[0]) || f.nodes;
  if (ids.some((id) => !ring.includes(id))) throw Error('请在同一条边界上选择节点');
  const ordered = ring.filter((id, i, a) => chosen.has(id) && a.indexOf(id) === i);
  if (ordered.length < 2) throw Error('至少选择两个节点才能复制为路径');
  const metadata = detachFeature(f, { shape: f.__ref ? 'runtime' : 'authored' });
  metadata.style = { ...p.styles?.[f.category], ...metadata.style };
  delete metadata.id;
  delete metadata.nodes;
  delete metadata.holes;
  delete metadata.attachment;
  delete metadata.extensions?.svgSource;
  metadata.spans = [];
  const spans = (f.spans || []).flatMap((span) => {
    const a = f.nodes.indexOf(span.from),
      b = f.nodes.indexOf(span.to),
      inside = ordered
        .map((id, index) => ({ index, at: f.nodes.indexOf(id) }))
        .filter((q) => q.at >= Math.min(a, b) && q.at <= Math.max(a, b));
    return inside.length >= 2 ? [{ kind: span.kind, from: inside[0].index, to: inside.at(-1).index }] : [];
  });
  return {
    format: 'ofmp-node-clipboard',
    version: 1,
    metadata,
    spans,
    points: ordered.map((id) => ({ ...p.nodes[id] })),
  };
}
export function pasteNodes(p, clip, offset = { x: 0, y: 0 }) {
  if (
    clip?.format !== 'ofmp-node-clipboard' ||
    clip.version !== 1 ||
    !Array.isArray(clip.points) ||
    clip.points.length < 2 ||
    clip.points.some((q) => ![q.x, q.y].every(Number.isFinite))
  )
    throw Error('剪贴板中没有有效节点路径');
  const metadata = structuredClone(clip.metadata),
    c = category(metadata.category);
  if (!c) throw Error('剪贴板分类无效');
  // A subset of a polygon remains an open path until explicitly closed by the user.
  metadata.geometry = 'line';
  metadata.openPath = c.geometry === 'polygon';
  metadata.spans = [];
  delete metadata.attachment;
  delete metadata.id;
  const f = addFeature(
    p,
    c.id,
    clip.points.map((q) => ({ x: q.x + offset.x, y: q.y + offset.y })),
    metadata,
  );
  f.spans = (clip.spans || [])
    .filter(
      (s) =>
        ['bridge', 'tunnel', 'ground'].includes(s.kind) &&
        Number.isInteger(s.from) &&
        Number.isInteger(s.to) &&
        s.from >= 0 &&
        s.to < f.nodes.length &&
        s.from < s.to,
    )
    .map((s) => ({ id: uid(), kind: s.kind, from: f.nodes[s.from], to: f.nodes[s.to] }));
  return f;
}
export function moveNodes(p, f, ids, delta, { shared = false } = {}) {
  const dependents=(delta.x||delta.y)?incomingEndTargetRoads(p,[f.id]):[];
  if (f.extensions?.svgSource) materializeSVG(p, [f.id]);
  captureGeneratedMemberNodes(p, f, ids);
  const moved = ids.map((id) => (shared && !f.extensions?.smartRoad?.enabled ? id : detachNode(p, f, id)));
  for (const id of new Set(moved)) {
    p.nodes[id].x += delta.x;
    p.nodes[id].y += delta.y;
    if (delta.x || delta.y) delete p.nodes[id].generatedBy;
  }
  releaseSmartEndTargets(p, f);
  for(const parent of dependents)if(parent!==f&&releaseSmartEndTargets(p,parent))reflowSmartRoadMembers(p,parent);
  return moved;
}
