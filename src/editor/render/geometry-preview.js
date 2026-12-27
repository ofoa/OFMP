import { boundaryPath } from '../geometry/boundaries.js';
import { rings } from '../geometry/rings.js';
import { closedRingNodes, stitchChains } from '../geometry/stitch.js';
import { esc } from './render.js';
import { nodeWindow, viewportBounds } from '../geometry/node-window.js';
import { labelMetrics } from '../model/catalog.js';
import { resolvedTextStyle } from '../model/style-resolver.js';
import { isTextFeature as isLabelFeature } from '../model/catalog.js';
export function selectionMarkup(p, f, nodes, scale, view = null, labelZoom = Math.log2(scale * 156543.033928), labelCenter = null) {
  if (isLabelFeature(f)) {
    const q = p.nodes[f.nodes[0]];
    if (!q) return '';
    const { boxWidth, boxHeight } = labelMetrics(f, scale, resolvedTextStyle(p, f, labelZoom));
    // Place-name selection uses the same dashed frame as imported images.
    // The HTML editor is transparent while active, so this SVG frame is the
    // only text-box border in both selection and editing states.
    const center = labelCenter || q;
    return `<rect data-label-selection="${esc(f.id)}" x="${center.x - boxWidth / 2}" y="${center.y - boxHeight / 2}" width="${boxWidth}" height="${boxHeight}" fill="none" stroke="#426a58" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
  }
  const box = viewportBounds(view, 12 / scale);
  const handle = (id, q, ring) => {
    const selected = nodes.has(id);
    return `<circle data-node="${esc(id)}" data-ring="${ring}" cx="${q.x}" cy="${q.y}" r="${(selected ? 3 : 2) / scale}" fill="${selected ? '#277d61' : 'white'}" stroke="#277d61" stroke-width="${1.5 / scale}"/>`;
  };
  const outline = path => `<path d="${path}" fill="none" stroke="#23876c" stroke-width="${2 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
  if (box && f.nodes.length + (f.holes || []).reduce((total, ring) => total + ring.length, 0) > 128) {
    const index = nodeWindow(p, f),
      cells = new Map();
    for (const node of index.visible(box, 6 / scale)) {
      const cell = Math.floor(node.q.x * scale / 6) + ':' + Math.floor(node.q.y * scale / 6);
      if (!cells.has(cell) || nodes.has(node.id)) cells.set(cell, node);
    }
    const path = index.visibleEdgeRuns(box, 1 / scale)
      .map(run => run.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ')).join(' ');
    const handles = Array.from(cells.values(), ({ id, q, ring }) => handle(id, q, ring)).join('');
    return (path ? outline(path) : '') + handles;
  }
  return rings(f)
    .map((ids, ring) => {
      const points = ids.map((id) => p.nodes[id]),
        path = boundaryPath(p, f, ids, f.geometry === 'polygon' && (!f.openPath || ring > 0));
      return (
        outline(path) +
        ids
          .map(
            (id, i) => !box || (points[i].x >= box.x && points[i].x <= box.x2 &&
              points[i].y >= box.y && points[i].y <= box.y2) ? handle(id, points[i], ring) : '',
          )
          .join('')
      );
    })
    .join('');
}
/**
 * Selection outline for selected multipolygon member ways. Each member is an
 * open line, so drawing them one by one leaves butt-cap notches and a broken
 * dash phase at every shared node. Stitch the selected chains into rings first,
 * then draw one continuous outline and deduplicated node handles.
 */
export function memberWaySelectionMarkup(p, features, nodes, scale, view = null) {
  // Member ways converted from a drawn face keep their closing edge implicit
  // (`extensions.ring` without repeating the first node). Raw `feature.nodes`
  // would leave that edge out of the stitched outline.
  const chains = features.map((feature) => closedRingNodes(feature)).filter((ids) => ids.length >= 2);
  if (!chains.length) return '';
  const box = viewportBounds(view, 12 / scale);
  const pathOf = (ids) =>
    ids.map((id, index) => {
      const q = p.nodes[id];
      return q ? `${index ? 'L' : 'M'}${q.x},${q.y}` : '';
    }).join('');
  const outline = (d, closed) =>
    `<path d="${d}${closed ? 'Z' : ''}" fill="none" stroke="#23876c" stroke-width="${2 / scale}" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
  const { rings: closedRings, open } = stitchChains(chains);
  let markup = closedRings.map((ring) => outline(pathOf(ring), true)).join('') +
    open.map((chain) => outline(pathOf(chain), false)).join('');
  const seen = new Set();
  for (const feature of features)
    for (const id of feature.nodes || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const q = p.nodes[id];
      if (!q) continue;
      if (box && (q.x < box.x || q.x > box.x2 || q.y < box.y || q.y > box.y2)) continue;
      const selected = nodes.has(id);
      markup += `<circle data-node="${esc(id)}" data-ring="0" cx="${q.x}" cy="${q.y}" r="${(selected ? 3 : 2) / scale}" fill="${selected ? '#277d61' : 'white'}" stroke="#277d61" stroke-width="${1.5 / scale}"/>`;
    }
  return markup;
}

// Imported SVG paths are displayed by their reference image. A selected source
// path only needs a lightweight outline; creating one DOM handle per imported
// node made large SVGs consume gigabytes and stalled pointer events.
export function sourceSelectionMarkup(p, f, scale) {
  if (f.extensions?.svgTextBox) {
    const q = p.nodes[f.nodes[0]],
      b = f.extensions.svgTextBox;
    return `<rect data-source-selection="${esc(f.id)}" x="${q.x + b.x}" y="${q.y + b.y}" width="${b.x2 - b.x}" height="${b.y2 - b.y}" fill="none" stroke="#426a58" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
  }
  let x = Infinity,
    y = Infinity,
    x2 = -Infinity,
    y2 = -Infinity;
  for (const ids of rings(f))
    for (const id of ids) {
      const q = p.nodes[id];
      if (!q) continue;
      x = Math.min(x, q.x);
      y = Math.min(y, q.y);
      x2 = Math.max(x2, q.x);
      y2 = Math.max(y2, q.y);
    }
  if (!Number.isFinite(x)) return '';
  return `<rect data-source-selection="${esc(f.id)}" x="${x}" y="${y}" width="${Math.max(1, x2 - x)}" height="${Math.max(1, y2 - y)}" fill="none" stroke="#426a58" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
}
export function geometryPreviewMarkup(polygons, scale, closed = true) {
  return polygons
    .map(
      (poly) =>
        `<path data-geometry-preview="true" d="${poly.map((r) => r.map((q, i) => (i ? 'L' : 'M') + q.x + ',' + q.y).join(' ') + (closed ? 'Z' : '')).join(' ')}" fill="${closed ? '#237f6855' : 'none'}" fill-rule="evenodd" stroke="#14785f" stroke-width="${2 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`,
    )
    .join('');
}
