import { drawing } from "../editor/render/render.js";
import { osmZoom } from "../editor/state/settings.js";
import { relationLayerMarkup } from "../editor/render/relation.js";

export function circleClipPath(circle, box, width, height) {
  const { x: cx, y: cy, r } = circle,
    left = box.x,
    right = left + box.w,
    top = box.y,
    bottom = top + box.h,
    sx = width / box.w,
    sy = height / box.h;
  const corners = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
  const inCircle = ([x, y]) => Math.hypot(x - cx, y - cy) <= r;
  if (corners.every(inCircle)) return null;
  if (
    Math.hypot(
      Math.max(left, Math.min(right, cx)) - cx,
      Math.max(top, Math.min(bottom, cy)) - cy,
    ) > r
  )
    return "";
  const inside = ([x, y]) =>
    x >= left - 1e-7 &&
    x <= right + 1e-7 &&
    y >= top - 1e-7 &&
    y <= bottom + 1e-7;
  const angles = [0, Math.PI * 2],
    points = corners.filter(inCircle);
  const add = (point) => {
    if (inside(point))
      angles.push(
        (Math.atan2(point[1] - cy, point[0] - cx) + Math.PI * 2) %
          (Math.PI * 2),
      );
  };
  for (const x of [left, right]) {
    const d = r * r - (x - cx) ** 2;
    if (d >= 0) for (const sign of [-1, 1]) add([x, cy + sign * Math.sqrt(d)]);
  }
  for (const y of [top, bottom]) {
    const d = r * r - (y - cy) ** 2;
    if (d >= 0) for (const sign of [-1, 1]) add([cx + sign * Math.sqrt(d), y]);
  }
  angles.sort((a, b) => a - b);
  const at = (angle) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  // Sample only visible arcs, to a subpixel chord error. Sampling the whole
  // planet circle would require millions of vertices in a close-up rim view.
  const step = Math.sqrt(1.6 / (r * Math.max(sx, sy)));
  for (let i = 1; i < angles.length; i++) {
    const a = angles[i - 1],
      b = angles[i];
    if (!inside(at((a + b) / 2))) continue;
    const count = Math.max(1, Math.ceil((b - a) / step));
    for (let j = 0; j <= count; j++) points.push(at(a + ((b - a) * j) / count));
  }
  const sorted = points
    .map(([x, y]) => [
      Math.max(0, Math.min(width, (x - left) * sx)),
      Math.max(0, Math.min(height, (y - top) * sy)),
    ])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (list) => {
    const result = [];
    for (const p of list) {
      while (result.length > 1 && cross(result.at(-2), result.at(-1), p) <= 0)
        result.pop();
      result.push(p);
    }
    return result;
  };
  const upper = half(sorted),
    lower = half([...sorted].reverse());
  upper.pop();
  lower.pop();
  const hull = [...upper, ...lower];
  return hull.length < 3
    ? ""
    : hull.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("") + "Z";
}

// Chromium parses SVG translate() arguments as lengths, clamping them to
// 33,554,428 before applying the viewBox. Matrix translations are numbers and
// retain planet coordinates. Keep this at the SVG boundary so icons, arrows,
// embedded SVGs and other translated geometry use the same safe representation.
export function planetVectorSVG(project, options = {}) {
  const {
    scale = 1,
    width = Math.max(1, Math.round(project.extent.width * scale)),
    height = Math.max(1, Math.round(project.extent.height * scale)),
    viewBox = { x: 0, y: 0, w: project.extent.width, h: project.extent.height },
    clipCircle = null,
    compactTile = false,
    ...drawingOptions
  } = options;
  // Texture density affects the SVG output dimensions, never style zoom or
  // pixel-sized symbols. The final image is fitted back into this world box.
  const sx = width / viewBox.w, sy = height / viewBox.h;
  const pad = 2 / Math.min(sx, sy);
  const markup = drawing(project, {
    ...drawingOptions,
    scale: options.layoutScale ?? scale,
    // Quantize only the disposable texture, to less than 1/1024 device
    // pixel. Authored coordinates and label/layout decisions stay exact.
    ...(compactTile ? {
      pathPrecision: 10 ** Math.ceil(Math.log10(Math.max(sx, sy) * 1024)),
      paintViewport: { x: viewBox.x - pad, y: viewBox.y - pad, w: viewBox.w + 2 * pad, h: viewBox.h + 2 * pad },
    } : {}),
  }).replace(
    /\btransform="([^"]*)"/g,
    (_, transforms) =>
      `transform="${transforms.replace(
        /\btranslate\(\s*([-+\d.eE]+)(?:[\s,]+([-+\d.eE]+))?\s*\)/g,
        (_, x, y = "0") => `matrix(1 0 0 1 ${x} ${y})`,
      )}"`,
  ) + relationLayerMarkup(project, {
    scale: options.layoutScale ?? scale,
    zoom: osmZoom(options.layoutScale ?? scale),
    revision: drawingOptions.revision ?? null,
  });
  // Clip in bounded output coordinates. A world-sized SVG clipping surface
  // can be empty even when its circle attributes themselves are representable.
  const clipPath = clipCircle
    ? circleClipPath(clipCircle, viewBox, width, height)
    : null;
  const clip =
    clipPath !== null
      ? `<defs><clipPath id="planet-vector-clip"><path d="${clipPath}"/></clipPath></defs>`
      : "";
  const content = `<g transform="matrix(${sx} 0 0 ${sy} ${-viewBox.x * sx} ${-viewBox.y * sy})">${markup}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${clip}${clipPath !== null ? `<g clip-path="url(#planet-vector-clip)">${content}</g>` : content}</svg>`;
}
