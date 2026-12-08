import { geographicCoordinate } from './coordinates.js';
import { imageUV, referenceRasterFrame } from './raster-geography.js';

const meshSize = 17;

function geographicPoint(projection, u, v) {
  const { box, planet } = projection;
  return geographicCoordinate({ x: box.x + u * box.w, y: box.y + v * box.h }, planet);
}

function sourcePoint(projection, geo) {
  const { frame } = projection, uv = imageUV(frame, geo.longitude, geo.latitude);
  const crop = frame.crop || { x: 0, y: 0, w: 1, h: 1 };
  return { x: crop.x + uv.x * crop.w, y: crop.y + uv.y * crop.h };
}

export function rasterProjectionSource(reference, planet, box, size, preview) {
  if (reference.groundTransformed || reference.svgMarkup || reference.rasterSource?.projection) return null;
  const frame = referenceRasterFrame(reference, planet);
  const projection = { frame, box, planet, size, cutouts: reference.geographicCutouts || [] };
  const samples = [0, 0.5, 1].flatMap(x => [0, 0.5, 1].map(y => sourcePoint(projection, geographicPoint(projection, x, y))));
  const xs = samples.map(p => p.x), ys = samples.map(p => p.y);
  const original = reference.rasterSource;
  const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
  const width = Math.ceil(spanX * size.width), height = Math.ceil(spanY * size.height);
  // Reprojection can output a 2048px bitmap by enlarging a few pixels from
  // the original overview. Track the actual detail available in that bitmap.
  const previewWidth = Math.max(1, Math.min(preview.width, Math.ceil(spanX * (original?.previewWidth || size.width))));
  const previewHeight = Math.max(1, Math.min(preview.height, Math.ceil(spanY * (original?.previewHeight || size.height))));
  if (!(width > 0 && height > 0 && (width > previewWidth * 1.1 || height > previewHeight * 1.1))) return null;
  return { rasterSource: { width, height, previewWidth, previewHeight,
    projection, format: original?.format, file: original?.file, stretch: original?.stretch },
  ...(original?.file ? {} : { rasterData: reference.rasterData || reference.geo?.sourceData || reference.data }) };
}

export function projectedRasterWindow(projection, window) {
  const { size } = projection;
  const samples = [];
  for (let y = 0; y < meshSize; y++) for (let x = 0; x < meshSize; x++) {
    const geo = geographicPoint(projection, window.u + x * window.du / (meshSize - 1),
      window.v + y * window.dv / (meshSize - 1));
    const uv = sourcePoint(projection, geo);
    samples.push({ x: uv.x * size.width, y: uv.y * size.height });
  }
  const xs = samples.map(p => p.x), ys = samples.map(p => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs)) - 1), y = Math.max(0, Math.floor(Math.min(...ys)) - 1);
  const w = Math.min(size.width, Math.ceil(Math.max(...xs)) + 1) - x;
  const h = Math.min(size.height, Math.ceil(Math.max(...ys)) + 1) - y;
  if (!(w > 0 && h > 0)) return null;
  return { samples, sourceWindow: { x, y, w, h,
    width: Math.min(w, 2048, window.width + 2), height: Math.min(h, 2048, window.height + 2) } };
}

export function paintProjectedRasterWindow(projection, window, plan, input, output) {
  const { sourceWindow: source, samples } = plan;
  const { width, height } = window;
  const { size, frame } = projection;
  const crop = frame.crop || { x: 0, y: 0, w: 1, h: 1 };
  const left = crop.x * size.width, right = (crop.x + crop.w) * size.width;
  const top = crop.y * size.height, bottom = (crop.y + crop.h) * size.height;
  const factor = (n, count) => (n + 0.5) * (meshSize - 1) / count;
  const columns = Array.from({ length: width }, (_, x) => geographicPoint(projection,
    window.u + (x + 0.5) / width * window.du, window.v).longitude);
  for (let y = 0; y < height; y++) {
    const row = factor(y, height), r = Math.floor(row), fy = row - r;
    const lat = geographicPoint(projection, window.u, window.v + (y + 0.5) / height * window.dv).latitude;
    const cuts = projection.cutouts.filter(c => lat >= c.south && lat <= c.north);
    for (let x = 0; x < width; x++) {
      if (cuts.some(c => {
        const lon = columns[x] + 360 * Math.round(((c.west + c.east) / 2 - columns[x]) / 360);
        return lon >= c.west && lon <= c.east;
      })) continue;
      const col = factor(x, width), c = Math.floor(col), fx = col - c, i = r * meshSize + c;
      const a = samples[i], b = samples[i + 1], d = samples[i + meshSize], e = samples[i + meshSize + 1];
      const px = (a.x + (b.x - a.x) * fx) * (1 - fy) + (d.x + (e.x - d.x) * fx) * fy;
      const py = (a.y + (b.y - a.y) * fx) * (1 - fy) + (d.y + (e.y - d.y) * fx) * fy;
      if (px < left || py < top || px > right || py > bottom) continue;
      const sx = Math.floor((px - source.x) * source.width / source.w);
      const sy = Math.floor((py - source.y) * source.height / source.h);
      if (sx < 0 || sx >= source.width || sy < 0 || sy >= source.height) continue;
      const at = (y * width + x) * 4, from = (sy * source.width + sx) * 4;
      for (let channel = 0; channel < 4; channel++) output[at + channel] = input[from + channel];
    }
  }
}
