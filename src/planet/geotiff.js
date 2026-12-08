import "../../assets/vendor/proj4/proj4.js";
import {
  geographicCoordinate,
  projectCoordinate,
  MAX_LATITUDE,
} from "./coordinates.js";
import { mollweideFrame, mollweideForward, mollweideInverse } from './mollweide.js';
const proj4 = globalThis.proj4;
proj4.defs(
  "EPSG:3395",
  "+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs",
);
proj4.defs("EPSG:4490", "+proj=longlat +ellps=GRS80 +no_defs");
export function rasterProjection(geo) {
  const mollweide = mollweideFrame(geo.keys);
  if (mollweide) return {
    forward: ([x, y]) => mollweideInverse(x, y, mollweide),
    inverse: ([longitude, latitude]) => {
      const point = mollweideForward(longitude, latitude, mollweide);
      return [point.x, point.y];
    },
  };
  const code =
    geo.keys.ProjectedCSTypeGeoKey || geo.keys.GeographicTypeGeoKey || 4326;
  if (code === 32767 && geo.keys.ProjCoordTransGeoKey === 7) {
    const keys = geo.keys, a = keys.GeogSemiMajorAxisGeoKey;
    const b = keys.GeogSemiMinorAxisGeoKey || a;
    if (a > 0 && b > 0 && b <= a) {
      const ellipsoid = `+a=${a} +b=${b} +no_defs`;
      return proj4(`+proj=merc ${ellipsoid} +units=m +lon_0=${keys.ProjNatOriginLongGeoKey || 0} +k=${keys.ProjScaleAtNatOriginGeoKey || 1} +x_0=${keys.ProjFalseEastingGeoKey || 0} +y_0=${keys.ProjFalseNorthingGeoKey || 0}`,
        `+proj=longlat ${ellipsoid}`);
    }
  }
  if (code >= 32601 && code <= 32660)
    proj4.defs(
      "EPSG:" + code,
      `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`,
    );
  if (code >= 32701 && code <= 32760)
    proj4.defs(
      "EPSG:" + code,
      `+proj=utm +zone=${code - 32700} +south +datum=WGS84 +units=m +no_defs`,
    );
  if (!proj4.defs("EPSG:" + code))
    throw Error(
      `GeoTIFF 坐标系 EPSG:${code} 暂不支持，请先重投影为 WGS84、Web Mercator 或 UTM`,
    );
  return proj4("EPSG:" + code, "EPSG:4326");
}
export function rasterGeographicBounds(geo) {
  const projection = rasterProjection(geo),
    [w, h] = geo.size,
    t = geo.transform,
    points = [];
  for (let i = 0; i <= 32; i++)
    for (const [x, y] of [
      [i / 32, 0],
      [i / 32, 1],
      [0, i / 32],
      [1, i / 32],
    ]) {
      const a = x * w,
        b = y * h,
        q = t
          ? [t[0] * a + t[1] * b + t[3], t[4] * a + t[5] * b + t[7]]
          : [
              geo.origin[0] + a * geo.resolution[0],
              geo.origin[1] + b * geo.resolution[1],
            ],
        g = projection.forward(q);
      if (g.every(Number.isFinite)) points.push(g);
    }
  if (!points.length) throw Error("底图地理范围无效");
  return {
    west: Math.min(...points.map((p) => p[0])),
    east: Math.max(...points.map((p) => p[0])),
    south: Math.max(-90, Math.min(...points.map((p) => p[1]))),
    north: Math.min(90, Math.max(...points.map((p) => p[1]))),
  };
}

export function rasterGeographicMesh(geo, subdivisions = 16) {
  const projection = rasterProjection(geo), [w, h] = geo.size, t = geo.transform;
  const points = [];
  for (let row = 0; row <= subdivisions; row++)
    for (let col = 0; col <= subdivisions; col++) {
      const x = col * w / subdivisions, y = row * h / subdivisions;
      const source = t ? [t[0] * x + t[1] * y + t[3], t[4] * x + t[5] * y + t[7]]
        : [geo.origin[0] + x * geo.resolution[0], geo.origin[1] + y * geo.resolution[1]];
      points.push(projection.forward(source).map(value => Math.round(value * 1e8)));
    }
  return points;
}
export async function placeGeoTIFF(decoded, planet, notify, update) {
  // Store the geographic source independently of the current browsing view.
  // A Mercator preview cannot represent pixels at either pole.
  planet = { ...planet, editorProjection: "mercator" };
  const geo = decoded.geo,
    projection = rasterProjection(geo),
    [ox, oy] = geo.origin,
    [rx, ry] = geo.resolution;
  const [sw, sh] = geo.size || [decoded.size.width, decoded.size.height];
  const matrix = geo.transform;
  const toSource = (x, y) =>
    matrix
      ? [
          matrix[0] * x + matrix[1] * y + matrix[3],
          matrix[4] * x + matrix[5] * y + matrix[7],
        ]
      : [ox + rx * x, oy + ry * y];
  const fromSource = (east, north) => {
    if (!matrix) return [(east - ox) / rx, (north - oy) / ry];
    const det = matrix[0] * matrix[5] - matrix[1] * matrix[4];
    if (!det) throw Error("GeoTIFF 地理变换不可逆");
    const x = east - matrix[3],
      y = north - matrix[7];
    return [
      (x * matrix[5] - y * matrix[1]) / det,
      (y * matrix[0] - x * matrix[4]) / det,
    ];
  };
  const coordinates = [];
  for (let i = 0; i <= 32; i++)
    for (const [x, y] of [
      [i / 32, 0],
      [i / 32, 1],
      [0, i / 32],
      [1, i / 32],
    ]) {
      const [longitude, latitude] = projection.forward(
        toSource(sw * x, sh * y),
      );
      if (
        Number.isFinite(longitude) &&
        Number.isFinite(latitude) &&
        Math.abs(latitude) <= MAX_LATITUDE
      )
        coordinates.push(projectCoordinate(longitude, latitude, planet));
    }
  if (mollweideFrame(geo.keys)) {
    const bounds = rasterGeographicBounds(geo);
    coordinates.push(projectCoordinate(bounds.west, Math.min(MAX_LATITUDE, bounds.north), planet),
      projectCoordinate(bounds.east, Math.max(-MAX_LATITUDE, bounds.south), planet));
  }
  if (!coordinates.length) throw Error("GeoTIFF 不在墨卡托可用纬度范围内");
  const box = {
    x: Math.min(...coordinates.map((q) => q.x)),
    y: Math.min(...coordinates.map((q) => q.y)),
  };
  box.w = Math.max(...coordinates.map((q) => q.x)) - box.x;
  box.h = Math.max(...coordinates.map((q) => q.y)) - box.y;
  const image = new Image();
  image.src = decoded.data;
  await image.decode();
  const input = document.createElement("canvas");
  input.width = image.width;
  input.height = image.height;
  const sourceContext = input.getContext("2d", { willReadFrequently: true });
  sourceContext.drawImage(image, 0, 0);
  const source = sourceContext.getImageData(0, 0, image.width, image.height);
  const ratio = Math.min(1, 2048 / Math.max(image.width, image.height));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(image.width * ratio));
  output.height = Math.max(1, Math.round(image.height * ratio));
  const context = output.getContext("2d"),
    pixels = context.createImageData(output.width, output.height);
  for (let y = 0; y < output.height; y++) {
    for (let x = 0; x < output.width; x++) {
      const q = geographicCoordinate(
        {
          x: box.x + ((x + 0.5) / output.width) * box.w,
          y: box.y + ((y + 0.5) / output.height) * box.h,
        },
        planet,
      );
      const [east, north] = projection.inverse([q.longitude, q.latitude]);
      const [px, py] = fromSource(east, north);
      const sx = Math.floor((px / sw) * image.width),
        sy = Math.floor((py / sh) * image.height);
      if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue;
      const at = (y * output.width + x) * 4,
        from = (sy * image.width + sx) * 4;
      pixels.data.set(source.data.subarray(from, from + 4), at);
    }
    if (y % 32 === 0)
      await update(20 + (70 * y) / output.height, "按经纬度重投影 GeoTIFF");
  }
  context.putImageData(pixels, 0, 0);
  return {
    ...decoded,
    data: output.toDataURL("image/png"),
    previewData: undefined,
    widthM: box.w,
    heightM: box.h,
    planetPosition: { x: box.x, y: box.y },
    geo: { ...geo, planetReprojected: true, sourceData: decoded.data },
  };
}
