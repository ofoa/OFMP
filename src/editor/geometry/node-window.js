import { rings } from './rings.js';
import { projectSegment } from './geometry.js';
import {
  nativePrepareSegments, nativeSegmentQuery, nativeDisposeSegments, nativeGeometryStats,
  nativePreparePathWindow, nativeDisposePathWindow, nativePathNearest,
} from '../../geometry-native/index.mjs';

const cache = new WeakMap();
const immutableSourceTrees = new WeakMap();
const projectStates = new WeakMap();
function projectState(project) {
  let state = projectStates.get(project);
  if (!state) {
    state = { ordinaryRevision: 0, sourceRevision: 0, owners: new Map() };
    projectStates.set(project, state);
  }
  return state;
}
// NOTE: both register/unregister walk `window.ids`, which are the live node
// arrays returned by `rings(feature)` — not a snapshot taken when the window was
// built. If a handle's `feature.nodes` array is replaced (e.g. separateLineNodes
// or a layered-runtime handle swap), unregister can miss ids that were
// registered from the old array, leaving this window in `state.owners` under
// those ids. That is tolerated: updateNodeWindows drops any window still
// registered on a node that no longer exists, and doing so is idempotent. A
// complete fix would store `registeredIds` per window and unregister from that
// snapshot. See docs/DATA-STRUCTURE-REFACTOR.md §9.3.
function unregister(state, window) {
  if (!window || window.feature.extensions?.svgSource) return;
  for (const ids of window.ids)
    for (const id of ids) {
      const owners = state.owners.get(id);
      owners?.delete(window);
      if (owners?.size === 0) state.owners.delete(id);
    }
}
function register(state, window) {
  if (window.feature.extensions?.svgSource) return;
  for (const ids of window.ids)
    for (const id of ids) {
      if (!state.owners.has(id)) state.owners.set(id, new Set());
      state.owners.get(id).add(window);
    }
}
const intersects = (a, b) => !b || !(a.x2 < b.x || a.x > b.x2 || a.y2 < b.y || a.y > b.y2);
const distance = (q, b) => Math.hypot(Math.max(b.x - q.x, 0, q.x - b.x2), Math.max(b.y - q.y, 0, q.y - b.y2));

class NodeWindow {
  constructor(project, feature) {
    this.project = project;
    this.feature = feature;
    this.ids = rings(feature);
    this.lengths = this.ids.map((ids) => ids.length);
    this.closed = feature.geometry === 'polygon' && !feature.openPath;
    this.positions = new Map();
    this.nativePaths = [];
    const source = feature.extensions?.svgSource && immutableSourceTrees.get(feature.nodes);
    const reusable = source && source.holes === feature.holes && source.closed === this.closed &&
      source.first === project.nodes[feature.nodes[0]] &&
      source.last === project.nodes[feature.nodes.at(-1)];
    this.roots = reusable
      ? source.roots
      : this.ids.map((ids, ring) => this.build(ring, 0, ids.length, null));
    if (feature.extensions?.svgSource && !reusable)
      immutableSourceTrees.set(feature.nodes, {
        holes: feature.holes,
        closed: this.closed,
        first: project.nodes[feature.nodes[0]],
        last: project.nodes[feature.nodes.at(-1)],
        roots: this.roots,
      });
  }
  nativePath(ring) {
    return this.nativePaths[ring] ??= nativePreparePathWindow(this.ids[ring], this.project.nodes, this.closed || ring > 0);
  }
  disposeNativePaths() {
    this.nativePaths.forEach(nativeDisposePathWindow);
    this.nativePaths.length = 0;
  }
  build(ring, start, end, parent) {
    if (start === end) return null;
    const node = { ring, start, end, parent };
    if (end - start > 64) {
      const mid = (start + end) >>> 1;
      node.left = this.build(ring, start, mid, node);
      node.right = this.build(ring, mid, end, node);
    }
    this.bounds(node);
    return node;
  }
  bounds(node) {
    node.x = node.y = Infinity;
    node.x2 = node.y2 = -Infinity;
    const include = (q) => {
      // A stale feature handle (replaced by a history restore) can still list a
      // node that no longer exists; skip it instead of reading `undefined.x`.
      if (!q) return;
      node.x = Math.min(node.x, q.x);
      node.y = Math.min(node.y, q.y);
      node.x2 = Math.max(node.x2, q.x2 ?? q.x);
      node.y2 = Math.max(node.y2, q.y2 ?? q.y);
    };
    if (node.left) {
      include(node.left);
      include(node.right);
    } else {
      const ids = this.ids[node.ring];
      for (let i = node.start; i <= Math.min(node.end, ids.length - 1); i++) include(this.project.nodes[ids[i]]);
      if (node.end === ids.length && ((this.feature.geometry === 'polygon' && !this.feature.openPath) || node.ring > 0))
        include(this.project.nodes[ids[0]]);
    }
  }
  update(ids) {
    nativeDisposeSegments(this.nativeSegments);
    this.nativeSegments = null;
    this.disposeNativePaths();
    for (const id of ids) {
      let position = this.positions.get(id);
      if (!position) {
        for (let ring = 0; ring < this.ids.length; ring++) {
          const index = this.ids[ring].indexOf(id);
          if (index >= 0) {
            position = { ring, index };
            this.positions.set(id, position);
            break;
          }
        }
      }
      if (!position) continue;
      const update = (node, index) => {
        if (!node || index < node.start || index >= node.end) return;
        if (node.left) {
          update(node.left, index);
          update(node.right, index);
        }
        this.bounds(node);
      };
      update(this.roots[position.ring], position.index);
      if (position.index) update(this.roots[position.ring], position.index - 1);
      else if (this.closed || position.ring > 0)
        update(this.roots[position.ring], this.ids[position.ring].length - 1);
    }
  }
  visible(box, pixelSize = 0) {
    const result = [];
    const visit = (node) => {
      if (!node || !intersects(node, box)) return;
      const collapse = pixelSize > 0 && Math.max(node.x2 - node.x, node.y2 - node.y) <= pixelSize &&
        (!box || (node.x >= box.x && node.y >= box.y && node.x2 <= box.x2 && node.y2 <= box.y2));
      if (node.left && !collapse) {
        visit(node.left);
        visit(node.right);
        return;
      }
      const ids = this.ids[node.ring];
      const end = node.left ? node.start + 1 : node.end;
      for (let i = node.start; i < end; i++) {
        const id = ids[i],
          q = this.project.nodes[id];
        if (intersects({ x: q.x, y: q.y, x2: q.x, y2: q.y }, box)) {
          result.push({ id, q, ring: node.ring });
        }
      }
    };
    this.roots.forEach(visit);
    return result;
  }
  visibleEdgeRuns(box, pixelSize = 0) {
    const runs = [];
    const gaps = new Set((this.feature.extensions?.boundaryGaps || []).flatMap(([a, b]) => [a + '|' + b, b + '|' + a]));
    let previousEnd = -1, previousRing = -1;
    const append = (ring, start, end) => {
      const ids = this.ids[ring], last = runs.at(-1);
      const to = this.project.nodes[ids[end % ids.length]];
      if (ring === previousRing && start === previousEnd) last.push(to);
      else runs.push([this.project.nodes[ids[start]], to]);
      previousEnd = end;
      previousRing = ring;
    };
    const visit = node => {
      if (!node || !intersects(node, box)) return;
      const { ring, start } = node, ids = this.ids[ring];
      const edgeEnd = Math.min(node.end, ids.length - (this.closed || ring > 0 ? 0 : 1));
      if (edgeEnd <= start) return;
      if (!gaps.size && Math.max(node.x2 - node.x, node.y2 - node.y) <= pixelSize) {
        append(ring, start, edgeEnd);
      } else if (node.left) {
        visit(node.left);
        visit(node.right);
      } else {
        for (let i = start; i < edgeEnd; i++) {
          const a = this.project.nodes[ids[i]], b = this.project.nodes[ids[(i + 1) % ids.length]];
          if (Math.max(a.x, b.x) < box.x || Math.min(a.x, b.x) > box.x2 ||
              Math.max(a.y, b.y) < box.y || Math.min(a.y, b.y) > box.y2 ||
              (gaps.size && gaps.has(ids[i] + '|' + ids[(i + 1) % ids.length]))) continue;
          append(ring, i, i + 1);
        }
      }
    };
    this.roots.forEach(visit);
    return runs;
  }
  nearest(q, radius) {
    let best = null;
    const visit = (node) => {
      if (!node || distance(q, node) > (best?.d ?? radius) || best?.d === 0) return;
      if (node.left) {
        const first = distance(q, node.left) < distance(q, node.right);
        visit(first ? node.left : node.right);
        visit(first ? node.right : node.left);
        return;
      }
      const ids = this.ids[node.ring];
      for (let i = node.start; i < node.end; i++) {
        const point = this.project.nodes[ids[i]],
          d = Math.hypot(point.x - q.x, point.y - q.y);
        if (d <= (best?.d ?? radius)) best = { id: ids[i], d, ring: node.ring, index: i };
      }
    };
    this.roots.forEach(visit);
    if (best) this.positions.set(best.id, { ring: best.ring, index: best.index });
    return best;
  }
  nearestMatchingNode(q, radius, exclude = null, endpointsOnly = false) {
    let best = null, limit = radius;
    const visit = node => {
      if (!node || distance(q,node) > limit || limit === 0) return;
      // Keep the same left-to-right order as visible(): exactly coincident
      // and equidistant nodes must retain the existing snap tie behaviour.
      if (node.left) { visit(node.left); visit(node.right); return; }
      const ids = this.ids[node.ring];
      for (let i=node.start;i<node.end;i++) {
        const id=ids[i];
        if (id===exclude || (endpointsOnly && id!==this.feature.nodes[0] && id!==this.feature.nodes.at(-1))) continue;
        const point=this.project.nodes[id],d=Math.hypot(point.x-q.x,point.y-q.y);
        if (d<limit) {limit=d;best={id,q:point,d,ring:node.ring,index:i};}
      }
    };
    this.roots.forEach(visit);
    if (best) this.positions.set(best.id,{ring:best.ring,index:best.index});
    return best;
  }
  nearestSegment(q, radius = Infinity) {
    let best = null;
    const omitted = new Set(
      (this.feature.extensions?.boundaryGaps || []).flatMap(([a, b]) => [a + '|' + b, b + '|' + a]),
    );
    const visit = (node) => {
      if (!node || distance(q, node) > (best?.d ?? radius) || best?.d === 0) return;
      if (node.left) {
        const first = distance(q, node.left) < distance(q, node.right);
        visit(first ? node.left : node.right);
        visit(first ? node.right : node.left);
        return;
      }
      const ids = this.ids[node.ring],
        closed = (this.feature.geometry === 'polygon' && !this.feature.openPath) || node.ring > 0;
      for (let i = node.start; i < Math.min(node.end, ids.length - (closed ? 0 : 1)); i++) {
        const a = ids[i],
          b = ids[(i + 1) % ids.length];
        if (omitted.has(a + '|' + b)) continue;
        const hit = projectSegment(q, this.project.nodes[a], this.project.nodes[b]);
        if (hit.d <= radius && (!best || hit.d < best.d)) best = { ...hit, index: i, ring: node.ring };
      }
    };
    this.roots.forEach((root, ring) => {
      if (Number.isFinite(radius) || omitted.size || !nativeGeometryStats.enabled || this.lengths[ring] < 512) return visit(root);
      if (!root || distance(q, root) > (best?.d ?? Infinity) || best?.d === 0) return;
      const index = nativePathNearest(this.nativePath(ring), q);
      if (index === null) return visit(root);
      const ids = this.ids[ring];
      const hit = projectSegment(q, this.project.nodes[ids[index]], this.project.nodes[ids[(index + 1) % ids.length]]);
      if (!best || hit.d < best.d) best = { ...hit, index, ring };
    });
    return best;
  }
  segments(box, useNative = true) {
    // Keep the editable node hierarchy, but batch repeated long-path edge
    // queries through the native BVH. Rebuild only after coordinates change.
    if (useNative && box && nativeGeometryStats.enabled && this.lengths.reduce((n, length) => n + length, 0) >= 256) {
      if (!this.nativeSegments) {
        const edges = [];
        this.ids.forEach((ids, ring) => {
          const closed = (this.feature.geometry === 'polygon' && !this.feature.openPath) || ring > 0;
          for (let i = 0; i < ids.length - (closed ? 0 : 1); i++)
            edges.push({ f:this.feature, a:this.project.nodes[ids[i]], b:this.project.nodes[ids[(i+1)%ids.length]], index:i, ring });
        });
        this.nativeSegments = nativePrepareSegments(edges,{preserveRecords:true});
      }
      if (this.nativeSegments) {
        const result = nativeSegmentQuery(this.nativeSegments,{minX:box.x,minY:box.y,maxX:box.x2,maxY:box.y2},3);
        if (result) return result;
      }
    }
    const result = [];
    const visit = (node) => {
      if (!node || !intersects(node, box)) return;
      if (node.left) {
        visit(node.left);
        visit(node.right);
        return;
      }
      const ids = this.ids[node.ring],
        closed = (this.feature.geometry === 'polygon' && !this.feature.openPath) || node.ring > 0;
      for (let i = node.start; i < Math.min(node.end, ids.length - (closed ? 0 : 1)); i++) {
        const a = this.project.nodes[ids[i]],
          b = this.project.nodes[ids[(i + 1) % ids.length]];
        if (!box || (Math.max(a.x, b.x) >= box.x && Math.min(a.x, b.x) <= box.x2 &&
                     Math.max(a.y, b.y) >= box.y && Math.min(a.y, b.y) <= box.y2))
          result.push({ f: this.feature, a, b, index: i, ring: node.ring });
      }
    };
    this.roots.forEach(visit);
    return result;
  }
  outline(box, pixelSize = 0) {
    return this.roots.map((root, ring) => {
      const out = [],
        ids = this.ids[ring];
      const add = (i) => {
        if (out[out.length - 1] !== ids[i]) out.push(ids[i]);
      };
      const visit = (node) => {
        if (!node) return;
        if (!intersects(node, box) || Math.max(node.x2 - node.x, node.y2 - node.y) <= pixelSize) {
          add(node.start);
          add(node.end - 1);
          return;
        }
        if (node.left) {
          visit(node.left);
          visit(node.right);
        } else for (let i = node.start; i < node.end; i++) add(i);
      };
      visit(root);
      return out;
    });
  }
}
export function nodeWindow(project, feature) {
  let entry = cache.get(feature);
  const state = projectState(project),
    revision = feature.extensions?.svgSource ? state.sourceRevision : state.ordinaryRevision,
    currentRings = rings(feature);
  if (
    !entry ||
    entry.project !== project ||
    entry.revision !== revision ||
    entry.closed !== (feature.geometry === 'polygon' && !feature.openPath) ||
    entry.ids.length !== currentRings.length ||
    entry.ids.some((ids, i) => ids !== currentRings[i]) ||
    entry.lengths.some((length, i) => length !== currentRings[i]?.length)
  ) {
    if (entry?.project === project && entry.revision === revision) unregister(state, entry);
    entry?.disposeNativePaths();
    entry = new NodeWindow(project, feature);
    entry.revision = revision;
    cache.set(feature, entry);
    register(state, entry);
  }
  return entry;
}
export function updateNodeWindows(project, ids) {
  const state = projectState(project), affected = new Set();
  for (const id of ids)
    for (const window of state.owners.get(id) || []) affected.add(window);
  if (!affected.size) return;
  // Undo replaces the live feature handle while the old window can stay
  // registered against a node that no longer exists. Any window still owning a
  // removed node is stale: drop it instead of rebuilding it from a dead chain.
  // This also reclaims owner entries that unregister missed after a live node
  // array replacement; repeated calls are safe. See
  // docs/DATA-STRUCTURE-REFACTOR.md §9.3.
  const stale = new Set();
  for (const id of ids)
    if (!Object.hasOwn(project.nodes, id))
      for (const window of state.owners.get(id) || []) stale.add(window);
  for (const window of affected) {
    if (stale.has(window)) {
      unregister(state, window);
      if (cache.get(window.feature) === window) cache.delete(window.feature);
      window.disposeNativePaths();
      continue;
    }
    // A local edit can replace node chains as well as coordinates. Rebuild
    // that window before reading deleted nodes from its former chain.
    const current = nodeWindow(project, window.feature);
    if (current === window) current.update(ids);
  }
}
export function forgetNodeWindows(project, features) {
  const state = projectState(project);
  for (const feature of features) {
    const entry = cache.get(feature);
    if (entry?.project !== project) continue;
    unregister(state, entry);
    entry.disposeNativePaths();
    cache.delete(feature);
  }
}
export function clearNodeWindows(project, { preserveSVG = false } = {}) {
  const state = projectState(project);
  state.ordinaryRevision++;
  state.owners.clear();
  if (!preserveSVG) state.sourceRevision++;
}
export const viewportBounds = (view, pad = 0) =>
  view ? { x: view.x - pad, y: view.y - pad, x2: view.x + view.w + pad, y2: view.y + view.h + pad } : null;
