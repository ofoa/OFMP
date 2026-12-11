import { SketchBitmap } from './bitmap.js';

function projectionKey(projection) {
  return JSON.stringify([projection.editorProjection, projection.centralMeridian,
    projection.radius, projection.flattening, projection.crs]);
}

function clip(bitmap, box) {
  const a = bitmap.grid(box), b = bitmap.grid({ x: box.x + box.w, y: box.y + box.h });
  const left = Math.ceil(a.x - 0.5), right = Math.ceil(b.x - 0.5);
  const top = Math.ceil(a.y - 0.5), bottom = Math.ceil(b.y - 0.5);
  const rows = new Map();
  for (const [y, runs] of bitmap.rows) if (y >= top && y < bottom) {
    const spans = runs.filter(([l, r]) => l < right && r > left)
      .map(([l, r]) => [Math.max(left, l), Math.min(right, r)]);
    if (spans.length) rows.set(y, spans);
  }
  return rows;
}

export function cropSketches(records, box, workspaceScale = 1, keepGrid = false) {
  if (!records) return;
  const entries = [];
  for (const [id, record] of Object.entries(records)) {
    const bitmap = new SketchBitmap(record);
    bitmap.rows = clip(bitmap, box);
    if (!keepGrid && !bitmap.rows.size) continue;
    bitmap.origin = { x: (bitmap.origin.x - box.x) / workspaceScale, y: (bitmap.origin.y - box.y) / workspaceScale };
    bitmap.pixelSize /= workspaceScale;
    entries.push([id, bitmap.record()]);
  }
  if (entries.length) return Object.fromEntries(entries);
}

export function planetSketchWindow(project, projection, box, workspaceScale) {
  return cropSketches(project.extensions.planetSketches?.[projectionKey(projection)], box, workspaceScale, true);
}

export function writePlanetSketchWindow(project, edited, projection, box, scale, categoryMapping) {
  const incoming = edited.extensions.sketchBitmaps;
  if (!incoming) return;
  const frame = projectionKey(projection);
  const existing = project.extensions.planetSketches?.[frame];
  const records = { ...existing };
  const categories = new Map(Object.entries(incoming || {}).map(([id, raster]) => [categoryMapping.get(id) || id, raster]));
  for (const id of new Set([...Object.keys(records), ...categories.keys()])) {
    if (!Object.hasOwn(records, id) && !categories.get(id)?.rows?.length) continue;
    const source = new SketchBitmap(categories.get(id));
    source.origin = { x: source.origin.x * scale + box.x, y: source.origin.y * scale + box.y };
    source.pixelSize *= scale;
    const previous = Object.hasOwn(records, id) ? records[id] : undefined;
    const output = new SketchBitmap(previous, source.pixelSize, source.origin);
    // The editor retains the original grid for each layer. Index offsets
    // absorb small floating-point changes to the origin during translation.
    const dx = Math.round((source.origin.x - output.origin.x) / output.pixelSize);
    const dy = Math.round((source.origin.y - output.origin.y) / output.pixelSize);
    const changed = output.applyRegion(clip(output, box), false);
    for (const [y, spans] of clip(source, box))
      for (const [a, b] of spans) output.apply(y + dy, a + dx, b + dx, true);
    if (output.rows.size) records[id] = output.record();
    else if (changed || previous) delete records[id];
  }
  if (!Object.keys(records).length && !existing) return;
  const frames = { ...project.extensions.planetSketches };
  if (Object.keys(records).length) frames[frame] = records;
  else delete frames[frame];
  project.extensions.planetSketches = frames;
}
