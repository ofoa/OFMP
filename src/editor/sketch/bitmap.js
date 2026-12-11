const EMPTY = [];
const key = (x, y) => `${x},${y}`;

function subtract(runs, cuts) {
  const result = [];
  let j = 0;
  for (const [start, end] of runs) {
    let left = start;
    while (j < cuts.length && cuts[j][1] <= left) j++;
    let i = j;
    while (i < cuts.length && cuts[i][0] < end && left < end) {
      if (cuts[i][0] > left) result.push([left, cuts[i][0]]);
      left = Math.max(left, cuts[i++][1]);
    }
    if (left < end) result.push([left, end]);
  }
  return result;
}

function addRun(runs, start, end) {
  const result = [];
  for (const [a, b] of runs) {
    if (b < start) result.push([a, b]);
    else if (a > end) {
      result.push([start, end]);
      start = a;
      end = b;
    } else {
      start = Math.min(start, a);
      end = Math.max(end, b);
    }
  }
  result.push([start, end]);
  return result;
}

function firstOverlap(runs, left) {
  let lo = 0, hi = runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (runs[mid][1] <= left) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function union(runs, added) {
  const result = [];
  let i = 0, j = 0;
  while (i < runs.length || j < added.length) {
    const span = j === added.length || i < runs.length && runs[i][0] <= added[j][0] ? runs[i++] : added[j++];
    const last = result.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else result.push([...span]);
  }
  return result;
}

export function combineRegions(base, change, operation) {
  if (operation === 'replace') return change;
  const result = new Map(base);
  for (const [y, spans] of change) {
    const previous = result.get(y) || EMPTY;
    const next = operation === 'add' ? union(previous, spans) : subtract(previous, spans);
    if (next.length) result.set(y, next);
    else result.delete(y);
  }
  return result;
}

export function intersectRegions(base, mask) {
  const result = new Map();
  const smaller = base.size <= mask.size ? base : mask;
  for (const y of smaller.keys()) {
    const a = base.get(y) || EMPTY, b = mask.get(y) || EMPTY, spans = [];
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      const left = Math.max(a[i][0], b[j][0]), right = Math.min(a[i][1], b[j][1]);
      if (left < right) spans.push([left, right]);
      if (a[i][1] <= b[j][1]) i++;
      else j++;
    }
    if (spans.length) result.set(y, spans);
  }
  return result;
}

export function regionBounds(region) {
  if (!region.size) return null;
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const [y, spans] of region) {
    box.left = Math.min(box.left, spans[0][0]);
    box.right = Math.max(box.right, spans.at(-1)[1]);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y + 1);
  }
  return box;
}

export function shiftRegion(region, dx, dy) {
  return new Map([...region].map(([y, spans]) => [y + dy, spans.map(([a, b]) => [a + dx, b + dx])]));
}

export function flipRegion(region, bounds, horizontal) {
  const center = horizontal ? bounds.left + bounds.right : bounds.top + bounds.bottom;
  return new Map([...region].map(([y, spans]) => horizontal
    ? [y, spans.slice().reverse().map(([a, b]) => [center - b, center - a])]
    : [center - y - 1, spans]));
}

// Reproject a bitmap clipboard onto the target pixel grid. Use coverage when
// downsampling so a narrow stroke can survive a move to coarser pixels.
export function rasterizeRegion(region, scale, source, target) {
  if (scale === 1 && Number.isInteger(target.x) && Number.isInteger(target.y))
    return shiftRegion(region, target.x - source.x, target.y - source.y);
  const result = new Map();
  const near = value => Math.floor(value + 1e-8);
  const far = value => Math.ceil(value - 1e-8);
  for (const [y, spans] of region) {
    const top = target.y + (y - source.y) * scale;
    const left = target.x - source.x * scale;
    const transformed = [];
    for (const [a, b] of spans) {
      const lo = near(left + a * scale), hi = Math.max(lo + 1, far(left + b * scale));
      if (transformed.length && lo <= transformed.at(-1)[1]) transformed.at(-1)[1] = hi;
      else transformed.push([lo, hi]);
    }
    for (let row = near(top), end = Math.max(row + 1, far(top + scale)); row < end; row++)
      result.set(row, union(result.get(row) || EMPTY, transformed));
  }
  return result;
}

export class SketchBitmap {
  constructor(record, pixelSize = 1, origin = { x: 0, y: 0 }) {
    this.pixelSize = Number.isFinite(record?.pixelSize) && record.pixelSize > 0 ? record.pixelSize : pixelSize;
    this.origin = Number.isFinite(record?.x) && Number.isFinite(record?.y) ? { x: record.x, y: record.y } : origin;
    this.rows = new Map();
    for (const row of Array.isArray(record?.rows) ? record.rows : EMPTY) {
      if (!Array.isArray(row) || !Number.isSafeInteger(row[0])) continue;
      const runs = [];
      for (let i = 1; i + 1 < row.length; i += 2) {
        const a = row[i], b = row[i + 1];
        if (Number.isSafeInteger(a) && Number.isSafeInteger(b) && a < b && (!runs.length || runs.at(-1)[1] < a))
          runs.push([a, b]);
      }
      if (runs.length) this.rows.set(row[0], runs);
    }
  }

  record() {
    return { pixelSize: this.pixelSize, ...this.origin, rows: [...this.rows].sort(([a], [b]) => a - b)
      .map(([y, runs]) => [y, ...runs.flat()]) };
  }

  grid(point) {
    return { x: (point.x - this.origin.x) / this.pixelSize, y: (point.y - this.origin.y) / this.pixelSize };
  }

  world(point) {
    return { x: this.origin.x + point.x * this.pixelSize, y: this.origin.y + point.y * this.pixelSize };
  }

  bounds() {
    if (this.cachedBounds) return this.cachedBounds;
    if (!this.rows.size) return null;
    return this.cachedBounds = regionBounds(this.rows);
  }

  apply(y, from, to, paint) {
    if (!(from < to)) return false;
    const runs = this.rows.get(y) || EMPTY;
    const i = firstOverlap(runs, from);
    if (paint ? runs[i]?.[0] <= from && runs[i][1] >= to : !runs[i] || runs[i][0] >= to) return false;
    const next = paint ? addRun(runs, from, to) : subtract(runs, [[from, to]]);
    if (next.length) this.rows.set(y, next);
    else this.rows.delete(y);
    this.cachedBounds = null;
    return true;
  }

  applyRegion(region, paint, selection) {
    let changed = false;
    if (!selection) {
      for (const [y, spans] of region) {
        const current = this.rows.get(y) || EMPTY;
        const next = paint ? union(current, spans) : subtract(current, spans);
        if (next.length === current.length && next.every(([a, b], i) => a === current[i][0] && b === current[i][1]))
          continue;
        if (next.length) this.rows.set(y, next);
        else this.rows.delete(y);
        changed = true;
      }
      if (changed) this.cachedBounds = null;
      return changed;
    }
    for (const [y, spans] of region) for (const [a, b] of spans)
      for (const [left, right] of selection(y))
        changed = this.apply(y, Math.max(a, left), Math.min(b, right), paint) || changed;
    return changed;
  }

  component(point, { blank = false, selection, limit } = {}) {
    const x = Math.floor(point.x), y = Math.floor(point.y);
    const bounds = limit || this.bounds();
    if (!bounds || x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) return null;
    const rows = new Map(), visited = new Map(), queue = [];
    const spans = row => {
      if (rows.has(row)) return rows.get(row);
      const ink = this.rows.get(row) || EMPTY;
      let runs = blank ? subtract([[bounds.left, bounds.right]], ink) : ink;
      if (selection) {
        const clipped = [];
        for (const [a, b] of selection(row)) {
          for (let i = firstOverlap(runs, a); i < runs.length && runs[i][0] < b; i++)
            clipped.push([Math.max(a, runs[i][0]), Math.min(b, runs[i][1])]);
        }
        runs = clipped;
      }
      rows.set(row, runs);
      return runs;
    };
    const enqueue = (row, left, right) => {
      const runs = spans(row);
      for (let i = firstOverlap(runs, left); i < runs.length && runs[i][0] < right; i++) {
        let seen = visited.get(row);
        if (!seen) visited.set(row, seen = new Set());
        if (seen.has(i)) continue;
        seen.add(i);
        queue.push([row, runs[i]]);
      }
    };
    enqueue(y, x, x + 1);
    if (!queue.length) return null;
    const result = new Map();
    for (let i = 0; i < queue.length; i++) {
      const [row, span] = queue[i], [a, b] = span;
      const painted = this.rows.get(row) || EMPTY;
      if (blank && !selection && (a === bounds.left || b === bounds.right || row === bounds.top || row === bounds.bottom - 1 ||
          !painted.length)) return null;
      if (!result.has(row)) result.set(row, []);
      result.get(row).push(span);
      if (row > bounds.top) enqueue(row - 1, a, b);
      if (row < bounds.bottom - 1) enqueue(row + 1, a, b);
    }
    for (const runs of result.values()) runs.sort(([a], [b]) => a - b);
    return result;
  }
}

export function polygonSelection(points) {
  const cached = new Map();
  return y => {
    if (cached.has(y)) return cached.get(y);
    const scan = y + 0.5, hits = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[j], b = points[i];
      if ((a.y > scan) !== (b.y > scan)) hits.push(a.x + (scan - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    hits.sort((a, b) => a - b);
    const runs = [];
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const a = Math.ceil(hits[i] - 0.5), b = Math.ceil(hits[i + 1] - 0.5);
      if (a < b) runs.push([a, b]);
    }
    cached.set(y, runs);
    return runs;
  };
}

// Intersect each scan line with the swept brush, independent of pointer
// event spacing. The brush is a capsule with two circular end caps.
export function brushRegion(a, b, diameter) {
  const radius = diameter / 2;
  const result = new Map();
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  const normal = length ? { x: -dy * radius / length, y: dx * radius / length } : null;
  const strip = normal && [a, b, b, a].map((point, i) => {
    const sign = i < 2 ? 1 : -1;
    return { x: point.x + sign * normal.x, y: point.y + sign * normal.y };
  });
  for (let y = Math.ceil(Math.min(a.y, b.y) - radius - 0.5); y <= Math.floor(Math.max(a.y, b.y) + radius - 0.5); y++) {
    const scan = y + 0.5, hits = [];
    for (const q of [a, b]) if (Math.abs(scan - q.y) <= radius) {
      const half = Math.sqrt(Math.max(0, radius ** 2 - (scan - q.y) ** 2));
      hits.push(q.x - half, q.x + half);
    }
    for (let i = 0; strip && i < 4; i++) {
      const p = strip[i], q = strip[(i + 1) % 4];
      if ((p.y > scan) !== (q.y > scan)) hits.push(p.x + (scan - p.y) * (q.x - p.x) / (q.y - p.y));
    }
    if (!hits.length) continue;
    const left = Math.ceil(Math.min(...hits) - 0.5), right = Math.floor(Math.max(...hits) - 0.5) + 1;
    if (left < right) result.set(y, [[left, right]]);
  }
  return result;
}

export function contourRings(region) {
  const edges = new Map();
  const all = [];
  const edge = (x, y, u, v, direction) => {
    const start = key(x, y);
    if (!edges.has(start)) edges.set(start, []);
    const segment = { start: { x, y }, end: key(u, v), direction, used: false };
    edges.get(start).push(segment);
    all.push(segment);
  };
  for (const [y, runs] of region) {
    for (const [a, b] of runs) {
      edge(b, y, b, y + 1, 1);
      edge(a, y + 1, a, y, 3);
    }
    for (const [a, b] of subtract(runs, region.get(y - 1) || EMPTY)) edge(a, y, b, y, 0);
    for (const [a, b] of subtract(runs, region.get(y + 1) || EMPTY)) edge(b, y + 1, a, y + 1, 2);
  }
  const rings = [];
  for (const first of all) {
    if (first.used) continue;
    const ring = [];
    let next = first;
    do {
      next.used = true;
      ring.push(next);
      const turn = direction => [1, 0, 3, 2][(direction - next.direction + 4) % 4];
      next = (edges.get(next.end) || EMPTY).filter(e => e === first || !e.used)
        .sort((a, b) => turn(a.direction) - turn(b.direction))[0];
    } while (next && next !== first);
    if (next === first && ring.length >= 4)
      rings.push(ring.filter((e, i) => e.direction !== ring[(i + ring.length - 1) % ring.length].direction).map(e => e.start));
  }
  return rings;
}
