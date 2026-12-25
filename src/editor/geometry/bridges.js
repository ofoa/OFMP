import { allNodes } from './rings.js';
export function extendPath(f, ids, atStart = false) {
  if (!ids.length) return;
  const oldEnd = atStart ? f.nodes[0] : f.nodes.at(-1);
  const newEnd = ids.at(-1);
  for (const span of f.spans || []) {
    if (span.from === oldEnd) span.from = newEnd;
    if (span.to === oldEnd) span.to = newEnd;
  }
  f.nodes = atStart ? [...ids.slice().reverse(), ...f.nodes] : [...f.nodes, ...ids];
}
// Span boundaries reference persistent nodes, so moving/inserting nodes keeps the bridge attached.
export function remapNodes(f, map) {
  const get = (id) => map.get(id) || id;
  const replace = (ids) => {
    let result = ids;
    for (let i = 0; i < ids.length; i++)
      if (map.has(ids[i]) && get(ids[i]) !== ids[i]) {
        if (result === ids) result = ids.slice();
        result[i] = get(ids[i]);
      }
    return result;
  };
  f.nodes = replace(f.nodes);
  const links = f.extensions?.smartRoad?.nodeLinks;
  if (links) {
    f.extensions.smartRoad.nodeLinks = Object.fromEntries(
      Object.entries(links).map(([key, value]) => {
        const parts = key.match(/^(.*):(\d+):(\d+)$/);
        return [parts ? `${get(parts[1])}:${parts[2]}:${parts[3]}` : key, value];
      }),
    );
  }
  for (const target of Object.values(f.extensions?.smartEndTargets || {})) target.nodeId = get(target.nodeId);
  if (f.extensions?.boundaryGaps) f.extensions.boundaryGaps = f.extensions.boundaryGaps.map((pair) => pair.map(get));
  if (f.holes) f.holes = f.holes.map(replace);
  for (const span of f.spans || []) {
    span.from = get(span.from);
    span.to = get(span.to);
  }
  for (const entry of [f.extensions?.smartPart, ...(f.extensions?.additionalSmartParts || [])].flatMap(
    (p) => p?.baseline || [],
  )) {
    if (entry.nodeId) entry.nodeId = get(entry.nodeId);
    if (entry.sourceNodeId) entry.sourceNodeId = get(entry.sourceNodeId);
  }
}
export function spanNodes(f, span) {
  const a = f.nodes.indexOf(span.from),
    b = f.nodes.indexOf(span.to);
  return a < 0 || b < 0 ? [] : f.nodes.slice(Math.min(a, b), Math.max(a, b) + 1);
}
export function splitSpans(original, left, right) {
  for (const part of [left, right]) {
    const included = new Set(part.nodes);
    part.spans = (original.spans || []).flatMap((span) => {
      const ids = spanNodes(original, span).filter((id) => included.has(id));
      return ids.length < 2
        ? []
        : [{ ...span, id: part === right ? crypto.randomUUID() : span.id, from: ids[0], to: ids.at(-1) }];
    });
  }
}
export function setStructureSpan(p, f, a, b, kind = 'bridge', { located = false, level } = {}) {
  if (!['bridge', 'tunnel', 'ground'].includes(kind)) throw Error('区段类型无效');
  if (f.geometry !== 'line') throw Error('桥梁段只能设置在线路上');
  // A ground interval inside a whole bridge/tunnel needs an explicit
  // structured span on either side.  Leaving the feature-level structure in
  // place would make the apparent gap inherit that structure again.
  if (kind === 'ground' && ['bridge', 'tunnel', 'elevated'].includes(f.structure)) {
    const originalKind = f.structure === 'elevated' ? 'bridge' : f.structure;
    const originalLevel = Number.isFinite(Number(f.level)) ? Number(f.level) : originalKind === 'bridge' ? 1 : -1;
    if (!(f.spans || []).length)
      f.spans = [
        { id: crypto.randomUUID(), kind: originalKind, level: originalLevel, from: f.nodes[0], to: f.nodes.at(-1) },
      ];
    else
      f.spans = f.spans.map((span) => ({
        ...span,
        level: Number.isFinite(Number(span.level)) ? Number(span.level) : originalLevel,
      }));
    f.structure = 'ground';
    f.level = 0;
  }
  const insert = (q) => {
    let best = null;
    const start = located ? q.index + 1 : 1;
    const end = located ? start + 1 : f.nodes.length;
    for (let i = start; i < end; i++) {
      const x = p.nodes[f.nodes[i - 1]],
        y = p.nodes[f.nodes[i]],
        dx = y.x - x.x,
        dy = y.y - x.y,
        t = Math.max(0, Math.min(1, ((q.x - x.x) * dx + (q.y - x.y) * dy) / (dx * dx + dy * dy || 1))),
        v = { x: x.x + dx * t, y: x.y + dy * t },
        d = Math.hypot(q.x - v.x, q.y - v.y);
      if (!best || d < best.d) best = { ...v, d, i, t };
    }
    if (!best || best.d > 1e-4) throw Error('桥梁端点必须在线上');
    if (best.t < 1e-7) return f.nodes[best.i - 1];
    if (best.t > 1 - 1e-7) return f.nodes[best.i];
    const id = crypto.randomUUID();
    p.nodes[id] = { x: best.x, y: best.y, generatedBy: 'structure-boundary' };
    f.nodes.splice(best.i, 0, id);
    return id;
  };
  if (!located && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) throw Error('请选择两个不同位置');
  // With known segment indices, insert the later endpoint first so the
  // earlier endpoint still refers to its original segment, even at a crossing.
  if (located && (a.index > b.index || (a.index === b.index && a.t > b.t))) [a, b] = [b, a];
  const later = located ? insert(b) : null;
  const from = insert(a), to = later ?? insert(b);
  f.spans ??= [];
  let lo = Math.min(f.nodes.indexOf(from), f.nodes.indexOf(to)),
    hi = Math.max(f.nodes.indexOf(from), f.nodes.indexOf(to));
  const rest = [];
  // The new selection replaces structures only inside the selected interval.
  for (const span of f.spans) {
    const x = Math.min(f.nodes.indexOf(span.from), f.nodes.indexOf(span.to)),
      y = Math.max(f.nodes.indexOf(span.from), f.nodes.indexOf(span.to));
    if (y <= lo || x >= hi) {
      rest.push({ ...span, from: f.nodes[x], to: f.nodes[y] });
      continue;
    }
    if (x < lo) rest.push({ ...span, to: f.nodes[lo], from: f.nodes[x] });
    if (y > hi) rest.push({ ...span, id: crypto.randomUUID(), from: f.nodes[hi], to: f.nodes[y] });
  }
  // Ground intervals are real spans as well.  Their explicit record is what
  // lets a mapper assign a local height level without changing the rest of
  // the path, and prevents later whole-road edits from silently swallowing
  // the selected interval.
  const span = {
    id: crypto.randomUUID(),
    kind,
    level: level ?? (
      Math.abs(Number(f.level)) > 1 && Number.isFinite(Number(f.level))
        ? Number(f.level)
        : kind === 'bridge'
          ? 1
          : kind === 'tunnel'
            ? -1
            : 0
    ),
    from: f.nodes[lo],
    to: f.nodes[hi],
  };
  const sorted = [...rest, span].sort(
    (a, b) =>
      Math.min(f.nodes.indexOf(a.from), f.nodes.indexOf(a.to)) -
      Math.min(f.nodes.indexOf(b.from), f.nodes.indexOf(b.to)),
  );
  f.spans = [];
  for (const s of sorted) {
    const previous = f.spans.at(-1);
    if (previous && previous.kind === s.kind && previous.level === s.level && previous.to === s.from)
      previous.to = s.to;
    else f.spans.push(s);
  }
  return span;
}
export function addBridgeSpan(p, f, a, b, kind = 'bridge') {
  return setStructureSpan(p, f, a, b, kind);
}
export function detachNode(p, f, id, owners = null) {
  if (
    owners
      ? !owners.some((g) => g !== f && allNodes(g).includes(id))
      : !p.features.some((g) => g !== f && allNodes(g).includes(id))
  )
    return id;
  const next = crypto.randomUUID();
  p.nodes[next] = { ...p.nodes[id] };
  remapNodes(f, new Map([[id, next]]));
  if(f.extensions?.smartRoad?.enabled)
    for(const child of p.features)
      for(const part of [child.extensions?.smartPart,...(child.extensions?.additionalSmartParts||[])])
        if(part?.parent===f.id)for(const entry of part.baseline||[])
          if(entry.sourceNodeId===id)entry.sourceNodeId=next;

  return next;
}
