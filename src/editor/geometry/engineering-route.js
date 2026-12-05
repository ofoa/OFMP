import { isCircularGuide, angleOnArc } from './engineering-alignment.js';
import { guidePose, guideParameter } from './engineering-connector.js';

const TAU = Math.PI * 2;
const positive = (value) => (value % TAU + TAU) % TAU;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const append = (target, points) => {
  for (const point of points)
    if (!target.length || gap(target.at(-1), point) > 1e-5)
      target.push({ x: point.x, y: point.y });
};
const polylineLength = (points) => points?.slice(1).reduce((sum, point, index) =>
  sum + gap(points[index], point), 0) || 0;

// Each search state arrives on a particular connector. Keeping the arrival
// tangent prevents the search from taking an impossible turn on a support.
function routeNetwork(guides, spacing) {
  const byId = new Map(guides.map(g => [g.id, g]));
  const departures = new Map(), states = [];
  const edges = [...guides], endpoints = new Map();
  for (const guide of guides) {
    if (guide.type === 'circle' || guide.invalid || guide.from && guide.to) continue;
    const points = standaloneReferencePoints(guide, spacing);
    if (points.length < 2) continue;
    for (const atStart of [true, false]) {
      const point = atStart ? points[0] : points.at(-1), tangent = tangentOf(points, atStart);
      const sign = atStart ? -1 : 1;
      const out = { x: tangent.x * sign, y: tangent.y * sign };
      const x = Math.floor(point.x / .1), y = Math.floor(point.y / .1);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
        for (const previous of endpoints.get(`${x+dx}:${y+dy}`) || []) {
          if (previous.guide.id === guide.id || gap(previous.point, point) > .01 ||
              tangentAgreement(previous.out, out) > -.99) continue;
          edges.push({ id: `tangent:${previous.guide.id}:${guide.id}:${edges.length}`, type: 'spiral',
            from: previous.guide.id, to: guide.id, synthetic: true, points: [previous.point, point],
            tangent: previous.out, contacts: [
              {point: previous.point, parameter: guideParameter(previous.guide, previous.point)},
              {point, parameter: guideParameter(guide, point)},
            ] });
        }
      const key = `${x}:${y}`;
      if (!endpoints.has(key)) endpoints.set(key, []);
      endpoints.get(key).push({ guide, point, out });
    }
  }
  for (const guide of edges) {
    if (guide.type !== 'spiral' || guide.invalid || !guide.contacts ||
        guide.points?.length < 2 || !byId.has(guide.from) || !byId.has(guide.to)) continue;
    for (const reverse of [false, true]) {
      const points = reverse ? [...guide.points].reverse() : guide.points;
      const state = { id: states.length, guide, from: reverse ? guide.to : guide.from,
        to: reverse ? guide.from : guide.to, points,
        entry: guide.synthetic ? { x:guide.tangent.x*(reverse?-1:1), y:guide.tangent.y*(reverse?-1:1) } : tangentOf(points, true),
        exit: guide.synthetic ? { x:guide.tangent.x*(reverse?-1:1), y:guide.tangent.y*(reverse?-1:1) } : tangentOf(points, false), length: polylineLength(points) };
      states.push(state);
      if (!departures.has(state.from)) departures.set(state.from, []);
      departures.get(state.from).push(state);
    }
  }
  const joins = new Map();
  const join = (a, b) => {
    const key = `${a.id}:${b.id}`;
    if (joins.has(key)) return joins.get(key);
    const support = byId.get(a.to), from = connectorPoint(a.guide, a.to), to = connectorPoint(b.guide, b.from);
    const points = referencePiece(support, from, to, a.exit, b.entry, spacing);
    let result = null;
    if (points.length >= 2 && gap(points[0], a.points.at(-1)) <= .1 &&
        gap(points.at(-1), b.points[0]) <= .1 &&
        tangentAgreement(tangentOf(points, true), a.exit) >= .9 &&
        tangentAgreement(tangentOf(points, false), b.entry) >= .9 ||
        gap(a.points.at(-1), b.points[0]) <= .01 && gap(from.point, to.point) <= .01 && tangentAgreement(a.exit, b.entry) >= .99)
      result = { points, length: polylineLength(points) };
    joins.set(key, result);
    return result;
  };
  const tail = (state, atStart) => {
    const id = atStart ? state.from : state.to, support = byId.get(id);
    if (support.type === 'circle') return null;
    const contact = connectorPoint(state.guide, id), tangent = atStart ? state.entry : state.exit;
    const outer = outerPoint(support, contact, tangent, atStart);
    if (!outer) return null;
    const edge = { point: outer, parameter: guideParameter(support, outer) };
    const points = referencePiece(support, atStart ? edge : contact, atStart ? contact : edge,
      atStart ? null : tangent, atStart ? tangent : null, spacing);
    if (!points.length || gap(atStart ? points.at(-1) : points[0], atStart ? state.points[0] : state.points.at(-1)) > .1) return null;
    return points;
  };
  return { byId, states, departures, join, tail };
}

function circleRoute(network, circle, spacing, selectedPoint) {
  const arrivals = network.states.filter(s => s.to === circle.id);
  const exits = network.departures.get(circle.id) || [];
  let best = null;
  for (const a of arrivals) for (const b of exits) {
    if (a.guide.id === b.guide.id) continue;
    const arc = network.join(a, b);
    if (!arc || arc.points.length < 2) continue;
    if (selectedPoint) {
      const angle = p => Math.atan2(p.y - circle.center.y, p.x - circle.center.x);
      const from = angle(arc.points[0]), step = angle(arc.points[1]);
      const direction = Math.sin(step - from) >= 0 ? 1 : -1;
      if (positive(direction * (angle(selectedPoint) - from)) > arc.length / circle.radius + .01) continue;
    }
    const length = a.length + arc.length + b.length;
    if (!best || arc.length < best.arcLength - .001 || Math.abs(arc.length - best.arcLength) < .001 && length < best.length) {
      const points = []; append(points, a.points); append(points, arc.points); append(points, b.points);
      best = { points, length, arcLength: arc.length, guideIds: [a.guide.id, circle.id, b.guide.id], issues: [],
        warnings: [a.guide,b.guide].flatMap(g => (g.warnings || []).map(message => ({point:g.contacts[0].point,message}))) };
    }
  }
  return best;
}

function routeMasks(ids) {
  const bitCount = mask => {
    let count = 0;
    for (; mask; mask &= mask - 1) count++;
    return count;
  };
  if (typeof BigInt === 'function') {
    const zero = BigInt(0), one = BigInt(1);
    return {
      bits: new Map(ids.map((id, i) => [id, one << BigInt(i)])),
      zero,
      union: (a, b) => a | b,
      contains: (mask, subset) => (mask | subset) === mask,
      count(mask) {
        let count = 0;
        for (; mask; mask &= mask - one) count++;
        return count;
      },
    };
  }
  const words = Math.ceil(ids.length / 32);
  return {
    bits: new Map(ids.map((id, i) => {
      const bit = new Uint32Array(words);
      bit[i >>> 5] = 1 << (i & 31);
      return [id, bit];
    })),
    zero: new Uint32Array(words),
    union: (a, b) => a.map((word, i) => word | b[i]),
    contains: (mask, subset) => mask.every((word, i) => ((word | subset[i]) >>> 0) === word),
    count: mask => mask.reduce((total, word) => total + bitCount(word), 0),
  };
}

export function assembleEngineeringRoute(guides, selectedIds, spacing = 2, options = {}) {
  const byId = new Map(guides.map(g => [g.id, g]));
  const selectedQuick = [...new Set(selectedIds)].map(id => byId.get(id));
  const quickChain = selectedQuick.length && selectedQuick.every(guide => guide?.quick && !guide.invalid);
  if (quickChain) {
    const points = [];
    for (const guide of selectedQuick) {
      const piece = standaloneReferencePoints(guide, spacing);
      if (!piece.length || points.length && gap(points.at(-1), piece[0]) > 1e-4) break;
      append(points, piece);
      if (guide === selectedQuick.at(-1))
        return { points, guideIds: selectedQuick.map(item => item.id), issues: [], warnings: [] };
    }
  }
  const unique = collapseCoincidentSpirals(guides, selectedIds);
  guides = unique.guides; selectedIds = unique.selectedIds;
  const legacy = assembleSelectedRoute(guides, selectedIds, spacing);
  byId.clear();
  for (const guide of guides) byId.set(guide.id, guide);
  const requested = [...new Set(selectedIds)].filter(id => byId.has(id));
  if (!requested.length) return legacy;
  const orientQuickRoute = result => {
    if (!quickChain || !result.points.length) return result;
    const start = standaloneReferencePoints(selectedQuick[0], spacing)[0];
    const end = standaloneReferencePoints(selectedQuick.at(-1), spacing).at(-1);
    const a = result.points[0], b = result.points.at(-1);
    if (gap(start, b) + gap(end, a) < gap(start, a) + gap(end, b))
      return { ...result, points: [...result.points].reverse() };
    return result;
  };
  const network = routeNetwork(guides, spacing);
  if (requested.length === 1 && byId.get(requested[0]).type === 'circle')
    return circleRoute(network, byId.get(requested[0]), spacing,
      options.selectionPoints?.get(requested[0])) || legacy;
  if (requested.length === 1) return legacy;
  // An already fully selected chain is also a useful upper bound, and keeps
  // the established orientation when the shortest route has the same length.
  const { bits, zero, union, contains, count } = routeMasks(requested);
  const maskFor = state => union(union(bits.get(state.from) || zero, bits.get(state.to) || zero), bits.get(state.guide.id) || zero);
  const heap = [], distances = new Map(), labels = new Map();
  const push = item => {
    const key = `${item.state.id}:${item.mask}`;
    if ((distances.get(key) ?? Infinity) <= item.length + 1e-8) return;
    const known = labels.get(item.state.id) || [];
    if (known.some(old => contains(old.mask, item.mask) && old.length <= item.length + 1e-8)) return;
    const remaining = known.filter(old => {
      if (!contains(item.mask, old.mask) || old.length < item.length - 1e-8) return true;
      distances.delete(`${item.state.id}:${old.mask}`);
      return false;
    });
    remaining.push({mask:item.mask,length:item.length});
    labels.set(item.state.id, remaining);
    distances.set(key, item.length); heap.push(item);
    let i = heap.length - 1;
    while (i) { const parent = (i - 1) >> 1; if (heap[parent].length <= item.length) break; heap[i] = heap[parent]; i = parent; }
    heap[i] = item;
  };
  const pop = () => {
    const result = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (i * 2 + 1 < heap.length) {
        let child = i * 2 + 1;
        if (child + 1 < heap.length && heap[child + 1].length < heap[child].length) child++;
        if (heap[child].length >= last.length) break;
        heap[i] = heap[child]; i = child;
      }
      heap[i] = last;
    }
    return result;
  };
  for (const state of network.states) {
    if (bits.has(state.from)) {
      const points = network.tail(state, true);
      if (points) push({ state, mask: maskFor(state), length: polylineLength(points) + state.length, start: points, previous: null });
    }
    if (bits.has(state.guide.id) && !bits.has(state.from))
      push({ state, mask: maskFor(state), length: state.length, start: [], previous: null });
  }
  let best = legacy.points.length ? { coverage: requested.length, length: polylineLength(legacy.points), result: legacy } : null;
  while (heap.length) {
    const item = pop(), state = item.state;
    if (distances.get(`${state.id}:${item.mask}`) !== item.length) continue;
    if (best?.coverage === requested.length && item.length > best.length + 1e-6) break;
    let end = bits.has(state.guide.id) ? [] : null;
    if (bits.has(state.to)) end = network.tail(state, false);
    if (end) {
      const coverage = count(item.mask), length = item.length + polylineLength(end);
      if (!best || coverage > best.coverage || coverage === best.coverage && length < best.length - .001)
        best = { coverage, length, item, end };
    }
    for (const next of network.departures.get(state.to) || []) {
      if (next.guide.id === state.guide.id) continue;
      const join = network.join(state, next);
      if (!join) continue;
      push({ state: next, mask: union(item.mask, maskFor(next)), length: item.length + join.length + next.length,
        previous: item, join: join.points, start: item.start });
    }
  }
  if (best?.result) return orientQuickRoute(best.result);
  if (best?.item) {
    const chain = []; for (let item = best.item; item; item = item.previous) chain.push(item);
    chain.reverse(); const points = []; append(points, chain[0].start);
    for (const item of chain) { if (item.join) append(points, item.join); append(points, item.state.points); }
    append(points, best.end);
    const guideIds = [...new Set(chain.flatMap(item => [item.state.from, item.state.guide.id, item.state.to]))];
    const warnings = [...new Set(chain.map(item => item.state.guide))].flatMap(g =>
      (g.warnings || []).map(message => ({ point:g.contacts[0].point, message })));
    return orientQuickRoute({ points, issues: [], warnings, guideIds, skippedIds: requested.filter(id => !guideIds.includes(id)) });
  }
  if (legacy.points.length) return orientQuickRoute(legacy);
  const first = requested.map(id => byId.get(id)).find(g => !g.invalid);
  return first ? { points: standaloneReferencePoints(first, spacing), issues: [], warnings: [],
    guideIds: [first.id], skippedIds: requested.filter(id => id !== first.id) } : legacy;
}

function sameSpiralPath(first, second) {
  const a = first.points, b = second.points;
  if (a?.length < 2 || b?.length < 2) return false;
  const aLength = polylineLength(a), bLength = polylineLength(b);
  const tolerance = 0.01;
  if (aLength < tolerance || Math.abs(aLength - bLength) > tolerance) return false;
  const reversed = gap(a[0], b.at(-1)) <= tolerance &&
    gap(a.at(-1), b[0]) <= tolerance;
  if (!reversed && (gap(a[0], b[0]) > tolerance ||
    gap(a.at(-1), b.at(-1)) > tolerance)) return false;
  const atFraction = (points, total, fraction) => {
    let distance = total * fraction;
    for (let index = 1; index < points.length; index++) {
      const span = gap(points[index - 1], points[index]);
      if (distance <= span || index === points.length - 1) {
        const t = span ? Math.min(1, distance / span) : 0;
        return { x: points[index - 1].x +
          (points[index].x - points[index - 1].x) * t,
        y: points[index - 1].y +
          (points[index].y - points[index - 1].y) * t };
      }
      distance -= span;
    }
    return points.at(-1);
  };
  for (let index = 1; index < 32; index++)
    if (gap(atFraction(a, aLength, index / 32),
      atFraction(b, bLength, reversed ? 1 - index / 32 : index / 32)) > tolerance)
      return false;
  return true;
}

function spiralContainedIn(inner, outer) {
  const a = inner.points, b = outer.points;
  if (a?.length < 2 || b?.length < 2) return false;
  const tolerance = 0.01;
  const nearest = (point) => {
    let best = Infinity;
    for (let index = 1; index < b.length; index++) {
      const first = b[index - 1], last = b[index];
      const dx = last.x - first.x, dy = last.y - first.y;
      const t = Math.max(0, Math.min(1,
        ((point.x - first.x) * dx + (point.y - first.y) * dy) /
          Math.max(dx * dx + dy * dy, 1e-12)));
      best = Math.min(best, Math.hypot(point.x - first.x - t * dx,
        point.y - first.y - t * dy));
    }
    return best;
  };
  const stride = Math.max(1, Math.floor(a.length / 64));
  for (let index = 0; index < a.length; index += stride)
    if (nearest(a[index]) > tolerance) return false;
  return nearest(a.at(-1)) <= tolerance;
}

function collapseCoincidentSpirals(guides, selectedIds) {
  const selected = new Set(selectedIds);
  const involved = new Set(selectedIds);
  for (const guide of guides)
    if (guide.type === 'spiral' && selected.has(guide.id)) {
      involved.add(guide.from);
      involved.add(guide.to);
    }
  const spirals = guides.filter((guide) => guide.type === 'spiral' &&
    (involved.has(guide.id) ||
      selected.has(guide.from) && selected.has(guide.to)))
    .map((guide) => ({ guide, length: polylineLength(guide.points) }))
    .sort((a, b) => Number(!a.guide.invalid) - Number(!b.guide.invalid) ||
      b.length - a.length ||
      Number(selected.has(b.guide.id)) - Number(selected.has(a.guide.id)))
    .map(({ guide }) => guide);
  const aliases = new Map();
  for (let index = 0; index < spirals.length; index++) {
    const guide = spirals[index];
    const original = spirals.slice(0, index).find((candidate) =>
      !aliases.has(candidate.id) &&
        (sameSpiralPath(candidate, guide) ||
          spiralContainedIn(guide, candidate)));
    if (original) aliases.set(guide.id, original.id);
  }
  if (!aliases.size) return { guides, selectedIds };
  const canonical = (id) => aliases.get(id) || id;
  return {
    guides: guides.filter((guide) => !aliases.has(guide.id)).map((guide) =>
      guide.type === 'spiral' && (aliases.has(guide.from) || aliases.has(guide.to))
        ? { ...guide, from: canonical(guide.from), to: canonical(guide.to) } : guide),
    selectedIds: [...new Set(selectedIds.map(canonical))],
  };
}

function referencePiece(guide, first, last, incomingTangent, outgoingTangent, spacing) {
  if (guide.type === 'spiral') {
    const span = last.parameter - first.parameter;
    const count = Math.max(1, Math.min(2048,
      Math.ceil(Math.abs(span) / Math.max(0.5, spacing))));
    return Array.from({ length: count + 1 }, (_, index) => {
      const at = guidePose(guide, first.parameter + span * index / count);
      return { x: at.x, y: at.y };
    });
  }
  if (!isCircularGuide(guide)) return [first.point, last.point];
  const from = first.parameter / guide.radius;
  const to = last.parameter / guide.radius;
  const originalArc = guide.type === 'arc' && guide.supportOriginal
    ? { ...guide, ...guide.supportOriginal } : guide;
  const alignment = (direction) => {
    const at = (angle) => ({ x: -direction * Math.sin(angle),
      y: direction * Math.cos(angle) });
    const entry = at(from), exit = at(to);
    const entryScore = incomingTangent
      ? incomingTangent.x * entry.x + incomingTangent.y * entry.y : 0;
    const exitScore = outgoingTangent
      ? outgoingTangent.x * exit.x + outgoingTangent.y * exit.y : 0;
    const sweep = direction > 0 ? positive(to - from) : positive(from - to);
    let hidden = 0;
    if (guide.type === 'arc') {
      const boundaries = [0, sweep];
      for (const edge of [originalArc.startAngle, originalArc.endAngle])
        for (let winding = -2; winding <= 2; winding++) {
          const at = direction * (edge - from + winding * TAU);
          if (at > 1e-8 && at < sweep - 1e-8) boundaries.push(at);
        }
      boundaries.sort((a, b) => a - b);
      for (let i = 1; i < boundaries.length; i++) {
        const middle = from + direction *
          (boundaries[i - 1] + boundaries[i]) / 2;
        if (!angleOnArc(originalArc, middle))
          hidden += boundaries[i] - boundaries[i - 1];
      }
    }
    return { score: entryScore + exitScore - hidden * 0.03 - sweep * 1e-5,
      eligible: hidden <= Math.PI + 1e-7,
      mismatch: Math.min(incomingTangent ? entryScore : 1,
        outgoingTangent ? exitScore : 1) };
  };
  const positiveAlignment = alignment(1);
  const negativeAlignment = alignment(-1);
  if (guide.type === 'arc' && !positiveAlignment.eligible &&
    !negativeAlignment.eligible) return [];
  const direction = positiveAlignment.eligible &&
    (!negativeAlignment.eligible || positiveAlignment.score >= negativeAlignment.score)
    ? 1 : -1;
  const sweep = direction > 0 ? positive(to - from) : positive(from - to);
  const count = Math.max(2, Math.min(2048,
    Math.ceil(sweep * guide.radius / Math.max(0.5, spacing))));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = from + direction * sweep * index / count;
    return { x: guide.center.x + guide.radius * Math.cos(angle),
      y: guide.center.y + guide.radius * Math.sin(angle) };
  });
}

function outerPoint(guide, contact, outgoingTangent, atStart) {
  if (guide.type === 'circle') return null;
  if (guide.type === 'spiral') {
    const options = [guide.points[0], guide.points.at(-1)];
    return options.map((point) => ({ point, alignment:
      ((contact.point.x - point.x) * outgoingTangent.x +
        (contact.point.y - point.y) * outgoingTangent.y) * (atStart ? 1 : -1) }))
      .sort((a, b) => b.alignment - a.alignment)[0].point;
  }
  if (guide.type === 'line') {
    const options = [guide.a, guide.b];
    const tangent = outgoingTangent;
    const ranked = options.map((point) => ({ point,
      alignment: ((contact.point.x - point.x) * tangent.x +
        (contact.point.y - point.y) * tangent.y) * (atStart ? 1 : -1) }));
    ranked.sort((a, b) => b.alignment - a.alignment);
    return ranked[0].point;
  }
  const options = [guidePose(guide, guide.startAngle * guide.radius),
    guidePose(guide, guide.endAngle * guide.radius)];
  const ranked = options.map((point, index) => ({ point, index,
    alignment: ((contact.point.x - point.x) * outgoingTangent.x +
      (contact.point.y - point.y) * outgoingTangent.y) * (atStart ? 1 : -1) }));
  ranked.sort((a, b) => b.alignment - a.alignment);
  return ranked[0].point;
}

const connectorPoint = (connector, guideId) =>
  connector.from === guideId ? connector.contacts[0] : connector.contacts[1];
const tangentOf = (points, atStart) => {
  const a = atStart ? points[0] : points.at(-2);
  const b = atStart ? points[1] : points.at(-1);
  const d = gap(a, b) || 1;
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
};
const tangentAgreement = (first, second) =>
  first.x * second.x + first.y * second.y;
const guideCenter = (guide) => isCircularGuide(guide)
  ? guide.center : guide.type === 'polyline'
    ? guide.points[Math.floor(guide.points.length / 2)]
    : guide.type === 'spiral'
      ? guide.points[Math.floor(guide.points.length / 2)]
    : { x: (guide.a.x + guide.b.x) / 2,
    y: (guide.a.y + guide.b.y) / 2 };

function standaloneReferencePoints(guide, spacing) {
  if (guide.type === 'spiral')
    return guide.points.map((point) => ({ ...point }));
  if (guide.type === 'polyline')
    return guide.points.map((point) => ({ ...point }));
  if (guide.type === 'line') {
    const points = [guide.a, guide.b].map((point) => ({ ...point }));
    return guide.sourceDirection === -1 ? points.reverse() : points;
  }
  const sweep = guide.type === 'circle' ? TAU :
    guide.clockwise ? positive(guide.endAngle - guide.startAngle) :
      positive(guide.startAngle - guide.endAngle);
  const direction = guide.type === 'arc' && !guide.clockwise ? -1 : 1;
  const start = guide.type === 'circle' ? 0 : guide.startAngle;
  const count = Math.max(8, Math.min(4096,
    Math.ceil(sweep * guide.radius / Math.max(0.5, spacing))));
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = start + direction * sweep * index / count;
    return { x: guide.center.x + guide.radius * Math.cos(angle),
      y: guide.center.y + guide.radius * Math.sin(angle) };
  });
}

// Geometry without a connector ID can still form a route when the selected
// finite primitives meet at their endpoints with a continuous tangent.
function tangentChain(selectedGuides, spacing) {
  if (selectedGuides.length < 2 || selectedGuides.some((guide) =>
    guide.type === 'circle' || guide.invalid)) return null;
  const pieces = selectedGuides.map((guide) =>
    standaloneReferencePoints(guide, spacing));
  if (pieces.some((points) => points.length < 2)) return null;
  const linked = new Map();
  const endpoint = (points, end) => end ? points.at(-1) : points[0];
  const outward = (points, end) => {
    const a = endpoint(points, end), b = end ? points.at(-2) : points[1];
    const size = gap(a, b) || 1;
    return { x: (a.x - b.x) / size, y: (a.y - b.y) / size };
  };
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++)
      for (const a of [0, 1]) for (const b of [0, 1]) {
        const first = endpoint(pieces[i], a), last = endpoint(pieces[j], b);
        if (gap(first, last) > 0.1) continue;
        const x = outward(pieces[i], a), y = outward(pieces[j], b);
        if (x.x * y.x + x.y * y.y > -0.99) continue;
        const keyA = `${i}:${a}`, keyB = `${j}:${b}`;
        if (linked.has(keyA) || linked.has(keyB)) continue;
        linked.set(keyA, [j, b]);
        linked.set(keyB, [i, a]);
      }
  const loose = [];
  for (let i = 0; i < pieces.length; i++)
    for (const end of [0, 1])
      if (!linked.has(`${i}:${end}`)) loose.push([i, end]);
  if (loose.length !== 2) return null;
  loose.sort((a, b) => a[0] - b[0]);
  const route = [], used = new Set();
  let [current, entering] = loose[0];
  while (!used.has(current)) {
    used.add(current);
    append(route, entering ? [...pieces[current]].reverse() : pieces[current]);
    const next = linked.get(`${current}:${1 - entering}`);
    if (!next) break;
    [current, entering] = next;
  }
  return used.size === pieces.length ? route : null;
}

// Connectors, rather than coordinate coincidence, express topology. A guide
// can be crossed by other nearby features without becoming part of this route.
// Selection order is only used to orient the two terminal ends.
function assembleSelectedRoute(guides, selectedIds, spacing = 2) {
  const unique = collapseCoincidentSpirals(guides, selectedIds);
  guides = unique.guides;
  selectedIds = unique.selectedIds;
  const byId = new Map(guides.map((guide) => [guide.id, guide]));
  const selected = new Set(selectedIds);
  // Only connectors taking part in this route may turn another spiral into a
  // support. An unselected later connector must not change an earlier route.
  const activeSpirals = guides.filter((guide) => guide.type === 'spiral' &&
    (selected.has(guide.id) ||
      selected.has(guide.from) && selected.has(guide.to)));
  const supportingSpirals = new Set(activeSpirals.flatMap((guide) =>
    [guide.from, guide.to]));
  const references = guides.filter((guide) => guide.type !== 'spiral' ||
    guide.quick || supportingSpirals.has(guide.id));
  const allConnectors = guides.filter((guide) => guide.type === 'spiral' &&
    !supportingSpirals.has(guide.id) &&
    byId.has(guide.from) && byId.has(guide.to));
  const connectors = allConnectors.filter((connector) => selected.has(connector.id) ||
    selected.has(connector.from) && selected.has(connector.to));
  const standalone = references.filter((guide) => selected.has(guide.id));
  if (!connectors.length && standalone.length === 1)
    return { points: standaloneReferencePoints(standalone[0], spacing),
      issues: [], warnings: [] };
  const touching = tangentChain(selectedIds.map((id) => byId.get(id))
    .filter(Boolean), spacing);
  if (touching?.length)
    return { points: touching, issues: [], warnings: [] };
  const degree = new Map();
  for (const connector of connectors)
    for (const id of [connector.from, connector.to]) {
      if (!degree.has(id)) degree.set(id, []);
      degree.get(id).push(connector);
    }
  const issues = [];
  for (const connector of connectors.filter((item) => item.invalid))
    issues.push({ point: connector.contacts[0].point,
      message: '此缓和曲线已不再与参考元素平滑连接' });
  // A selected finite reference may extend a terminal reference by a
  // tangent endpoint without owning a spiral itself. Resolve those joins
  // after the connector chain has established its two actual route ends.
  const detached = new Map(references.filter((guide) =>
    selected.has(guide.id) && !degree.has(guide.id))
    .map((guide) => [guide.id, guide]));
  for (const [id, edges] of degree)
    if (edges.length > 2) issues.push({ point: guideCenter(byId.get(id)),
      message: '此处连接了超过两条缓和曲线，无法确定唯一线路' });
  if (!connectors.length) {
    if (!issues.length) issues.push({ point: { x: 0, y: 0 },
      message: '尚未选择缓和曲线' });
    return { points: [], issues, warnings: [] };
  }
  const terminal = [...degree].filter(([, edges]) => edges.length === 1)
    .map(([id]) => id);
  if (terminal.length !== 0 && terminal.length !== 2 && !issues.length) {
    const component = new Map();
    let group = 0;
    for (const id of degree.keys()) {
      if (component.has(id)) continue;
      const queue = [id];
      component.set(id, group);
      for (const current of queue)
        for (const edge of degree.get(current) || []) {
          const other = edge.from === current ? edge.to : edge.from;
          if (!component.has(other)) {
            component.set(other, group);
            queue.push(other);
          }
        }
      group++;
    }
    const candidates = [];
    for (let i = 0; i < terminal.length; i++)
      for (let j = i + 1; j < terminal.length; j++) {
        const first = terminal[i], second = terminal[j];
        if (component.get(first) === component.get(second)) continue;
        const a = connectorPoint(degree.get(first)[0], first).point;
        const b = connectorPoint(degree.get(second)[0], second).point;
        candidates.push({ a, b, distance: gap(a, b) });
      }
    candidates.sort((a, b) => a.distance - b.distance);
    if (candidates.length) {
      const { a, b, distance } = candidates[0];
      issues.push({ point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        ends: [a, b], message: distance <= 0.1
          ? '这两段缓和曲线在此重合，但没有建立连续连接'
          : `这两段缓和曲线在此断开，相距 ${Number(distance.toFixed(2))} m` });
    } else for (const id of terminal) {
      const point = connectorPoint(degree.get(id)[0], id).point;
      issues.push({ point, message: '此接点所在的线路存在分叉，无法确定唯一走向' });
    }
  }
  if (issues.length) return { points: [], issues, warnings: [] };
  const rank = (id) => {
    const position = selectedIds.indexOf(id);
    return position < 0 ? Infinity : position;
  };
  let current = terminal.length ? terminal.sort((a, b) => rank(a) - rank(b))[0]
    : [...degree.keys()].sort((a, b) => rank(a) - rank(b))[0];
  const start = current;
  const used = new Set();
  const route = [];
  const warnings = connectors.flatMap((connector) =>
    (connector.warnings || []).map((message) => ({
      point: connector.contacts[0].point, message })));
  let incoming = null;
  let lastTangent = null;
  const warnJoin = (reference, tangent, atStart, contact) => {
    if (reference.length < 2 || !tangent) return;
    if (tangentAgreement(tangentOf(reference, atStart), tangent) < 0.9)
      warnings.push({ point: contact.point,
        message: '此接点的线路方向不平滑；可切换缓和曲线候选或调整参考元素' });
  };
  while (used.size < connectors.length) {
    const edges = (degree.get(current) || []).filter((edge) => !used.has(edge.id));
    if (!edges.length) break;
    const next = edges[0];
    const reference = byId.get(current);
    if (incoming) {
      const from = connectorPoint(incoming, current);
      const to = connectorPoint(next, current);
      const forward = next.from === current ? next.points : [...next.points].reverse();
      const followingTangent = tangentOf(forward, true);
      const piece = referencePiece(reference, from, to, lastTangent,
        followingTangent, spacing);
      if (!piece.length && gap(from.point, to.point) > 0.1)
        issues.push({ point: from.point,
          message: '圆弧拼接需要经过超过半圈的不可见弧' });
      warnJoin(piece, lastTangent, true, from);
      warnJoin(piece, followingTangent, false, to);
      append(route, piece);
    } else if (selected.has(current) || next.kind === 'composite') {
      const contact = connectorPoint(next, current);
      const forward = next.from === current ? next.points : [...next.points].reverse();
      const tangent = tangentOf(forward, true);
      const outer = outerPoint(reference, contact, tangent, true);
      if (!outer) issues.push({ point: contact.point,
        message: '完整圆只有一个接点；请修剪为圆弧或再接一条缓和曲线' });
      else {
        const piece = referencePiece(reference,
        { parameter: reference.type === 'spiral'
          ? guideParameter(reference, outer) : reference.type === 'arc'
          ? Math.atan2(outer.y - reference.center.y,
            outer.x - reference.center.x) * reference.radius :
          ((outer.x - reference.a.x) * (reference.b.x - reference.a.x) +
            (outer.y - reference.a.y) * (reference.b.y - reference.a.y)) /
            Math.max(gap(reference.a, reference.b), 1e-9), point: outer },
        contact, null, tangent, spacing);
        if (!piece.length && gap(outer, contact.point) > 0.1)
          issues.push({ point: contact.point,
            message: '圆弧拼接需要经过超过半圈的不可见弧' });
        warnJoin(piece, tangent, false, contact);
        append(route, piece);
      }
    }
    used.add(next.id);
    const forward = next.from === current ? next.points : [...next.points].reverse();
    if (route.length && gap(route.at(-1), forward[0]) > Math.max(0.1, spacing * 0.05))
      issues.push({ point: forward[0], message: '此接点没有与前一段平滑接合' });
    append(route, forward);
    lastTangent = tangentOf(forward, false);
    incoming = next;
    current = next.from === current ? next.to : next.from;
    if (current === start && !terminal.length) break;
  }
  if (used.size !== connectors.length)
    for (const connector of connectors.filter((item) => !used.has(item.id)))
      issues.push({ point: connector.contacts[0].point,
        message: '这段缓和曲线与已选线路不连通' });
  if (terminal.length && incoming &&
    (selected.has(current) || incoming.kind === 'composite')) {
    const reference = byId.get(current);
    const contact = connectorPoint(incoming, current);
    const outer = outerPoint(reference, contact, lastTangent, false);
    if (!outer) issues.push({ point: contact.point,
      message: '完整圆只有一个接点；请修剪为圆弧或再接一条缓和曲线' });
    else {
      const parameter = reference.type === 'spiral'
        ? guideParameter(reference, outer) : reference.type === 'arc'
        ? Math.atan2(outer.y - reference.center.y,
          outer.x - reference.center.x) * reference.radius
        : ((outer.x - reference.a.x) * (reference.b.x - reference.a.x) +
          (outer.y - reference.a.y) * (reference.b.y - reference.a.y)) /
          Math.max(gap(reference.a, reference.b), 1e-9);
      const piece = referencePiece(reference, contact,
        { parameter, point: outer }, lastTangent, null, spacing);
      if (!piece.length && gap(contact.point, outer) > 0.1)
        issues.push({ point: contact.point,
          message: '圆弧拼接需要经过超过半圈的不可见弧' });
      warnJoin(piece, lastTangent, true, contact);
      append(route, piece);
    }
  }
  let routeStartReference = byId.get(start);
  let routeEndReference = byId.get(current);
  const analyticTangent = (guide, at, travel) => {
    const pose = guidePose(guide, guideParameter(guide, at));
    if (!pose) return travel;
    const direction = { x: Math.cos(pose.angle), y: Math.sin(pose.angle) };
    return tangentAgreement(direction, travel) < 0
      ? { x: -direction.x, y: -direction.y } : direction;
  };
  while (detached.size && route.length >= 2 && !issues.length) {
    const matches = [];
    for (const guide of detached.values()) {
      if (guide.type === 'circle') continue;
      const points = standaloneReferencePoints(guide, spacing);
      if (points.length < 2) continue;
      for (const reversed of [false, true]) {
        const oriented = reversed ? [...points].reverse() : points;
        const first = oriented[0], last = oriented.at(-1);
        const startGap = gap(last, route[0]);
        const startDot = tangentAgreement(analyticTangent(guide, last,
          tangentOf(oriented, false)),
        analyticTangent(routeStartReference, route[0],
          tangentOf(route, true)));
        if (startGap <= 0.1 && startDot >= 0.99)
          matches.push({ guide, points: oriented, end: 'start',
            score: startGap + (1 - startDot) });
        const endGap = gap(first, route.at(-1));
        const endDot = tangentAgreement(analyticTangent(guide, first,
          tangentOf(oriented, true)),
        analyticTangent(routeEndReference, route.at(-1),
          tangentOf(route, false)));
        if (endGap <= 0.1 && endDot >= 0.99)
          matches.push({ guide, points: oriented, end: 'end',
            score: endGap + (1 - endDot) });
      }
    }
    matches.sort((a, b) => a.score - b.score);
    if (!matches.length) break;
    const chosen = matches[0];
    if (matches.some((other) => other !== chosen &&
      other.guide.id !== chosen.guide.id &&
      other.end === chosen.end &&
      Math.abs(other.score - chosen.score) < 0.01)) {
      issues.push({ point: chosen.end === 'start' ? route[0] : route.at(-1),
        message: '此处有多个相切参考元素，无法确定唯一线路' });
      break;
    }
    const extension = chosen.points.map((point) => ({ ...point }));
    if (chosen.end === 'start') {
      extension[extension.length - 1] = { ...route[0] };
      route.unshift(...extension.slice(0, -1));
      routeStartReference = chosen.guide;
    } else {
      extension[0] = { ...route.at(-1) };
      append(route, extension.slice(1));
      routeEndReference = chosen.guide;
    }
    detached.delete(chosen.guide.id);
  }
  // A spiral used as a support can itself start or end on another selected
  // reference. Its support contact is usually inside that reference, so the
  // endpoint-only tangent search above cannot discover this valid join.
  for (const atStart of [true, false]) {
    let attached = true;
    while (attached) {
      attached = false;
      const support = atStart ? routeStartReference : routeEndReference;
      if (support?.type !== 'spiral' || !support.contacts) break;
      const routePoint = atStart ? route[0] : route.at(-1);
      const tangent = tangentOf(route, atStart);
      for (const id of [support.from, support.to]) {
        const guide = detached.get(id);
        if (!guide) continue;
        const contact = connectorPoint(support, id);
        if (gap(routePoint, contact.point) > 0.1) continue;
        const outer = outerPoint(guide, contact, tangent, atStart);
        if (!outer) continue;
        const outerContact = { point: outer,
          parameter: guideParameter(guide, outer) };
        const piece = atStart
          ? referencePiece(guide, outerContact, contact, null, tangent, spacing)
          : referencePiece(guide, contact, outerContact, tangent, null, spacing);
        if (piece.length < 2 ||
          gap(atStart ? piece.at(-1) : piece[0], routePoint) > 0.1) continue;
        const edgeTangent = tangentOf(piece, !atStart);
        if (tangentAgreement(edgeTangent, tangent) < 0.99) continue;
        if (atStart) {
          piece[piece.length - 1] = { ...route[0] };
          route.unshift(...piece.slice(0, -1));
          routeStartReference = guide;
        } else {
          piece[0] = { ...route.at(-1) };
          append(route, piece.slice(1));
          routeEndReference = guide;
        }
        detached.delete(id);
        attached = true;
        break;
      }
    }
  }
  for (const guide of detached.values()) {
    const points = standaloneReferencePoints(guide, spacing);
    const nearby = points.flatMap((point) =>
      [route[0], route.at(-1)].filter(Boolean).map((end) =>
        ({ point, end, distance: gap(point, end) })))
      .sort((a, b) => a.distance - b.distance)[0];
    issues.push({ point: nearby?.point || guideCenter(guide),
      ends: nearby ? [nearby.point, nearby.end] : undefined,
      message: '此参考元素在标记位置未接入已选线路' });
  }
  // Compare actual travel along each source path, not raw oneway flags:
  // the two reference segments may have opposite stored node orders.
  const directionVotes = !issues.length && route.length >= 2
    ? terminal.filter((id) =>
    byId.get(id).sourceDirection).map((id) => {
    const guide = byId.get(id);
    const atStart = id === start;
    const contact = connectorPoint(degree.get(id)[0], id);
    const pose = guidePose(guide, contact.parameter, 1);
    const tangent = atStart ? tangentOf(route, true) :
      tangentOf(route, false);
    const travel = Math.cos(pose.angle) * tangent.x +
      Math.sin(pose.angle) * tangent.y >= 0 ? 1 : -1;
    return { id, agrees: travel === guide.sourceDirection };
    }) : [];
  if (directionVotes.length) {
    directionVotes.sort((a, b) => rank(a.id) - rank(b.id));
    const priority = directionVotes[0];
    if (!priority.agrees) route.reverse();
    for (const other of directionVotes.slice(1))
      if (other.agrees !== priority.agrees)
        warnings.push({ point: connectorPoint(degree.get(other.id)[0],
          other.id).point,
        message: '两端既有道路的通行方向冲突；线路仍已生成' });
  }
  return { points: issues.length ? [] : route, issues, warnings };
}
