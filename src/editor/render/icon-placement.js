import { DynamicBoundsIndex } from './bounds-index.js';

const svgBoxes = new Map();

// Share the SVG frame with painting so rectangular and offset viewBoxes use
// the same scale and centre in both rendering and collision detection.
export function iconSvgBox(svg) {
  const root = String(svg || '').trim().match(/^<svg\b([^>]*)>/i)?.[1] || '';
  if (svgBoxes.has(root)) return svgBoxes.get(root);
  const viewBox = root.match(/\bviewBox\s*=\s*(["'])([^"']+)\1/i)?.[2]
    ?.trim().split(/[\s,]+/).map(Number);
  const width = Number(root.match(/\bwidth\s*=\s*(["'])([^"']+)\1/i)?.[2]);
  const height = Number(root.match(/\bheight\s*=\s*(["'])([^"']+)\1/i)?.[2]);
  const box = viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0
    ? viewBox : width > 0 && height > 0 ? [0, 0, width, height] : null;
  if (svgBoxes.size >= 256) svgBoxes.clear();
  svgBoxes.set(root, box);
  return box;
}

export function iconBounds(anchor, scale, size, svg, outline = 0, fallbackHeight = size) {
  const viewBox = svg && iconSvgBox(svg);
  const width = viewBox && !(size > 0) ? viewBox[2] : Number(size);
  const height = viewBox ? width * (viewBox[3] / viewBox[2]) : Number(fallbackHeight);
  if (!(width > 0 && height > 0 && scale > 0) || !Number.isFinite(width + height + outline)) return null;
  // A one-pixel gap remains between two symbols, after accounting for their
  // independent outline strokes.
  const x = (width / 2 + outline + 0.5) / scale;
  const y = (height / 2 + outline + 0.5) / scale;
  return { x: anchor.x - x, y: anchor.y - y, x2: anchor.x + x, y2: anchor.y + y };
}

export function rejectedIcons(candidates, scale) {
  const rejected = new Set();
  if (candidates.length < 2) return rejected;
  const acrossLayers = new DynamicBoundsIndex(32 / scale);
  const layers = new Map();
  // Persisted IDs provide a stable tiebreaker across viewports, tiles and export.
  candidates.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { id, category, mode, box } of candidates) {
    if (!layers.has(category)) layers.set(category, new DynamicBoundsIndex(32 / scale));
    const layer = layers.get(category);
    if (layer.query(box).length || (mode === 'cross' && acrossLayers.query(box).length)) {
      rejected.add(id);
      continue;
    }
    layer.insert(id, id, box);
    if (mode === 'cross') acrossLayers.insert(id, id, box);
  }
  return rejected;
}
