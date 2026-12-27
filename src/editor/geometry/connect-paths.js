import { capturePlatformJoin, joinPlatformTracks } from '../model/platforms.js';
import { openPolygon } from './object-edit.js';
import { splitLineAt } from './geometry.js';
import { remapNodes } from './bridges.js';
import { reverseDirection } from '../model/properties.js';
import { smartMemberParts, joinSmartMemberBindings } from '../../smart-roads/model/smart-member.js';
import { reverseSmartMember } from '../../smart-roads/model/member-reflow.js';
import { remapAdministrativeBoundaryMember } from '../model/administrative-semantics.js';
import { read, write } from '../entities/tag-keys.js';

const ONEWAY = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
const FLOW = { kind: 'properties', key: 'flow', defaultValue: 'forward' };

export function reverseForJoin(feature) {
  reverseDirection(feature);
  reverseSmartMember(feature);
  // `reverseDirection` describes the user's reverse command. Joining needs
  // the opposite semantic adjustment: node storage changes while real-world
  // traffic keeps flowing the same way.
  const oneway = read(feature, ONEWAY);
  if (oneway === 'yes') write(feature, ONEWAY, '-1');
  else if (oneway === '-1') write(feature, ONEWAY, 'yes');
  const flow = read(feature, FLOW);
  if (flow === 'forward') write(feature, FLOW, 'backward');
  else if (flow === 'backward') write(feature, FLOW, 'forward');
}

// Follow the first path into the joint and the second path out of it.
// Interior selections leave the unused halves as independent objects.
export function connectPaths(project, first, second, nodeA, nodeB, options = {}) {
  if (!['line', 'polygon'].includes(first.geometry) || second.geometry !== first.geometry) {
    throw Error('请选择线路节点');
  }
  if (first === second && first.geometry === 'polygon') {
    const gaps = first.extensions?.boundaryGaps || [];
    const gap = gaps.find((pair) => pair.includes(nodeA) && pair.includes(nodeB));
    if (gap) {
      first.extensions.boundaryGaps = gaps.filter((pair) => pair !== gap);
      if (samePosition(project, nodeA, nodeB)) {
        remapNodes(first, new Map([[nodeB, nodeA]]));
        first.nodes = first.nodes.filter((id, i, nodes) => i === 0 || id !== nodes[i - 1]);
        if (first.nodes.length > 1 && first.nodes[0] === first.nodes.at(-1)) first.nodes.pop();
      }
      first.openPath = first.extensions.boundaryGaps.length > 0;
      return first;
    }
  }
  if (first.geometry === 'polygon') {
    if (!first.openPath) nodeA = openPolygon(project, first, nodeA);
    if (second !== first && !second.openPath) {
      openPolygon(project, second, nodeB);
      nodeB = second.nodes[0];
    }
  }
  const indexA = first.nodes.indexOf(nodeA);
  const indexB = second.nodes.indexOf(nodeB);
  if (indexA < 0 || indexB < 0) throw Error('所选节点不在线路上');
  if (first === second) {
    if (indexA === indexB) return first;
    if (![indexA, indexB].includes(0) || ![indexA, indexB].includes(first.nodes.length - 1)) {
      throw Error('同一条线请选择首尾节点');
    }
    const start = first.nodes[0];
    const end = first.nodes.at(-1);
    if (first.geometry === 'polygon') {
      if (samePosition(project, start, end)) {
        remapNodes(first, new Map([[end, start]]));
        first.nodes.pop();
      }
      first.openPath = false;
      if (first.extensions) first.extensions.boundaryGaps = [];
      return first;
    }
    if (samePosition(project, start, end)) remapNodes(first, new Map([[end, start]]));
    else first.nodes.push(start);
    if (first.extensions?.administrativeManualEnds) first.extensions.administrativeManualEnds = {};
    return first;
  }

  if (indexA > 0 && indexA < first.nodes.length - 1) splitLineAt(project, first, nodeA);
  if (indexB > 0 && indexB < second.nodes.length - 1) {
    second = splitLineAt(project, second, nodeB);
    nodeB = second.nodes[0];
  }
  const stationJoin = capturePlatformJoin(project, first, second),
    reversedA = first.nodes[0] === nodeA, reversedB = second.nodes.at(-1) === nodeB;
  if (reversedA) reverseForJoin(first);
  if (reversedB) reverseForJoin(second);
  // A materialised carriageway is still the same smart-road component after
  // an ordinary path is joined to it, regardless of selection order. Keep
  // its baseline tied to the original physical nodes; the joined extension
  // is a manual interval and must not be regenerated from the centreline.

  // Metadata remains that of the first selected object, including travel direction.
  // The second path's implicit intervals used its own base grade. Freeze
  // them before it inherits the first object's metadata at the joint.
  if ((first.level ?? 0) !== (second.level ?? 0) || (first.structure || 'ground') !== (second.structure || 'ground')) {
    const cuts = new Set([0, second.nodes.length - 1]);
    for (const span of second.spans || [])
      for (const id of [span.from, span.to]) {
        const i = second.nodes.indexOf(id);
        if (i >= 0) cuts.add(i);
      }
    const indices = [...cuts].sort((a, b) => a - b),
      old = second.spans || [];
    second.spans = indices.slice(1).map((to, i) => {
      const from = indices[i],
        span = old.find(
          (s) =>
            Math.min(second.nodes.indexOf(s.from), second.nodes.indexOf(s.to)) <= from &&
            Math.max(second.nodes.indexOf(s.from), second.nodes.indexOf(s.to)) >= to,
        );
      return {
        ...span,
        id: crypto.randomUUID(),
        from: second.nodes[from],
        to: second.nodes[to],
        kind: span?.kind || second.structure || 'ground',
        level: span?.level ?? second.level ?? 0,
      };
    });
  }
  // A turnout endpoint may land on a host endpoint by position while its
  // travel tangent faces the opposite way. In that case keep the two node
  // identities separate and let the ordinary path-join flow handle it; a
  // positional coincidence alone must never create a reverse-facing splice.
  const directionalCoincident = !options.requireDirectionalCoincident || (() => {
    if (first.nodes.length < 2 || second.nodes.length < 2) return false;
    const a0 = project.nodes[first.nodes.at(-2)], a1 = project.nodes[first.nodes.at(-1)],
      b0 = project.nodes[second.nodes[0]], b1 = project.nodes[second.nodes[1]];
    const ax = a1.x - a0.x, ay = a1.y - a0.y,
      bx = b1.x - b0.x, by = b1.y - b0.y,
      al = Math.hypot(ax, ay), bl = Math.hypot(bx, by);
    return al > 1e-8 && bl > 1e-8 && (ax * bx + ay * by) / (al * bl) > 0.8;
  })();
  const coincident = samePosition(project, nodeA, nodeB) && directionalCoincident;
  if (first.extensions?.administrativeManualEnds || second.extensions?.administrativeManualEnds)
    first.extensions = {
      ...first.extensions,
      administrativeManualEnds: {
        ...(first.extensions?.administrativeManualEnds?.start ? { start: true } : {}),
        ...(second.extensions?.administrativeManualEnds?.end ? { end: true } : {}),
      },
    };
  if (coincident) remapNodes(second, new Map([[nodeB, nodeA]]));
  const bindings = [...smartMemberParts(first), ...smartMemberParts(second)].map((part) => structuredClone(part));
  for (let i = coincident ? 1 : 0; i < second.nodes.length; i++) {
    first.nodes.push(second.nodes[i]);
  }
  if (first.geometry === 'polygon') {
    first.holes = [...(first.holes || []), ...(second.holes || [])];
    first.extensions.boundaryGaps = [
      ...(first.extensions.boundaryGaps || []),
      ...(second.extensions?.boundaryGaps || []),
    ];
  }
  first.spans = [...(first.spans || []), ...(second.spans || [])];
  if (first.geometry === 'line') mergeJoinedStructureSpans(first);
  project.relations = project.relations.filter((relation) => {
    if (relation.type === 'crossing') {
      if (relation.a === second.id) relation.a = first.id;
      if (relation.b === second.id) relation.b = first.id;
      return relation.a !== relation.b;
    }
    return true;
  });
  remapAdministrativeBoundaryMember(project, second.id, first.id);
  joinSmartMemberBindings(first, bindings);
  project.features = project.features.filter((feature) => feature !== second);
  joinPlatformTracks(project, first, stationJoin, reversedA, reversedB, coincident ? { kept: nodeA, removed: nodeB } : null);
  return first;
}

function mergeJoinedStructureSpans(feature) {
  if (!feature.spans.length) return;
  const positions = new Map();
  feature.nodes.forEach((node, index) => {
    if (!positions.has(node)) positions.set(node, index);
  });
  const ordered = feature.spans.map((span) => {
    const from = positions.get(span.from), to = positions.get(span.to);
    return { span, start: Math.min(from, to), end: Math.max(from, to) };
  }).sort((a, b) => a.start - b.start);
  const level = feature.level ?? 0;
  const isStructure = (kind) => kind === 'bridge' || kind === 'tunnel';
  const ranges = [];
  const defaultSpan = { kind: feature.structure, level };
  let end = 0;
  for (const range of ordered) {
    if (isStructure(defaultSpan.kind) && end < range.start)
      ranges.push({ span: defaultSpan, start: end, end: range.start, implicit: true });
    ranges.push(range);
    end = Math.max(end, range.end);
  }
  if (isStructure(defaultSpan.kind) && end < feature.nodes.length - 1)
    ranges.push({ span: defaultSpan, start: end, end: feature.nodes.length - 1, implicit: true });

  const merged = [];
  for (const range of ranges) {
    const previous = merged.at(-1), { span } = range;
    if (previous && previous.end === range.start &&
        isStructure(span.kind) && previous.span.kind === span.kind &&
        (previous.span.level ?? level) === (span.level ?? level)) {
      previous.end = range.end;
      if (previous.implicit && !range.implicit) previous.span = span;
      previous.implicit = previous.implicit && range.implicit;
      previous.span = { ...previous.span, from: feature.nodes[previous.start], to: feature.nodes[range.end] };
    } else merged.push(range);
  }
  feature.spans = merged.filter((range) => !range.implicit).map(({ span }) => span);
}

function samePosition(project, a, b) {
  return Math.hypot(project.nodes[a].x - project.nodes[b].x, project.nodes[a].y - project.nodes[b].y) < 1e-6;
}

// Plan all joints before mutating anything. An endpoint cluster owns at most
// two paths: a branch is ambiguous and must never be joined arbitrarily.
export function connectSelectedPaths(project, features, merge = connectPaths, { planOnly = false } = {}) {
  const lines = [...new Set(features)].filter((f) => f.geometry === 'line' && f.nodes.length >= 2);
  if (lines.length < 2) throw Error('请选择至少两条可连接的路径');
  const ends = (f) => [f.nodes[0], f.nodes.at(-1)];
  if (lines.length === 2) {
    if (planOnly) return true;
    const [a, b] = lines;
    const pairs = ends(a).flatMap((left) =>
      ends(b).map((right) => ({
        left,
        right,
        distance: Math.hypot(
          project.nodes[left].x - project.nodes[right].x,
          project.nodes[left].y - project.nodes[right].y,
        ),
      })),
    );
    pairs.sort((a, b) => a.distance - b.distance);
    const joined = merge(project, a, b, pairs[0].left, pairs[0].right);
    if (joined.nodes[0] !== joined.nodes.at(-1) && samePosition(project, ...ends(joined)))
      connectPaths(project, joined, joined, ...ends(joined));
    return [joined];
  }
  const clusters = [],
    endpointCluster = new Map();
  for (const f of lines)
    for (const id of ends(f)) {
      const point = project.nodes[id];
      let cluster = clusters.find((c) => Math.hypot(c.point.x - point.x, c.point.y - point.y) < 1e-6);
      if (!cluster) {
        cluster = { point, ends: [] };
        clusters.push(cluster);
      }
      cluster.ends.push({ f, id });
      endpointCluster.set(`${f.id}:${id}`, cluster);
    }
  const adjacency = new Map(lines.map((f) => [f, []]));
  for (const c of clusters)
    if (c.ends.length === 2 && c.ends[0].f !== c.ends[1].f) {
      const [a, b] = c.ends;
      adjacency.get(a.f).push(b.f);
      adjacency.get(b.f).push(a.f);
    }
  const visited = new Set(),
    plans = [];
  for (const seed of lines) {
    if (visited.has(seed)) continue;
    const component = [],
      stack = [seed];
    while (stack.length) {
      const f = stack.pop();
      if (visited.has(f)) continue;
      visited.add(f);
      component.push(f);
      stack.push(...adjacency.get(f));
    }
    if (component.length < 2) continue;
    if (component.some((f) => ends(f).some((id) => endpointCluster.get(`${f.id}:${id}`).ends.length > 2))) continue;
    plans.push(component);
  }
  if (!plans.length) throw Error('没有可连接的端点链；交会端点只能由两条路径共用');
  if (planOnly) return true;
  const result = [];
  for (const component of plans) {
    // Begin at the first selected path and grow at either end, retaining its metadata.
    let current = component[0];
    const remaining = new Set(component.slice(1));
    while (remaining.size) {
      let joint = null;
      for (const f of remaining)
        for (const a of ends(current)) for (const b of ends(f)) if (samePosition(project, a, b)) joint ??= { f, a, b };
      if (!joint) throw Error('连接端点已发生变化');
      current = merge(project, current, joint.f, joint.a, joint.b);
      remaining.delete(joint.f);
    }
    if (current.nodes[0] !== current.nodes.at(-1) && samePosition(project, ...ends(current)))
      connectPaths(project, current, current, ...ends(current));
    result.push(current);
  }
  return result;
}
