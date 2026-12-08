import { EARTH, northing } from "./coordinates.js";
import { mollweideFrame, mollweideForward } from './mollweide.js';

const rad = Math.PI / 180;
export function sourceCoordinate(longitude, latitude, frame) {
  const lon = (longitude - (frame.centralMeridian || 0)) * rad,
    lat = latitude * rad,
    r = frame.radius || EARTH.radius;
  if (frame.kind === 0) return { x: longitude, y: latitude };
  if (frame.kind === 4) return mollweideForward(longitude, latitude, frame);
  if (frame.kind === 1) {
    const e = frame.eccentricity || 0,
      s = Math.sin(lat);
    return {
      x: r * lon,
      y:
        r *
        Math.log(
          Math.tan(
            Math.PI / 4 +
              Math.max(-Math.PI / 2 + 1e-9, Math.min(Math.PI / 2 - 1e-9, lat)) /
                2,
          ) *
            ((1 - e * s) / (1 + e * s)) ** (e / 2),
        ),
    };
  }
  if (frame.kind === 3) {
    const e2 = 0.00669437999014,
      ep2 = e2 / (1 - e2),
      s = Math.sin(lat),
      c = Math.cos(lat),
      t = Math.tan(lat),
      N = r / Math.sqrt(1 - e2 * s * s),
      T = t * t,
      C = ep2 * c * c,
      A = c * lon,
      M =
        r *
        ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * lat -
          ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) *
            Math.sin(2 * lat) +
          ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * lat) -
          ((35 * e2 ** 3) / 3072) * Math.sin(6 * lat));
    return {
      x:
        500000 +
        0.9996 *
          N *
          (A +
            ((1 - T + C) * A ** 3) / 6 +
            ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120),
      y:
        (frame.south ? 10000000 : 0) +
        0.9996 *
          (M +
            N *
              t *
              ((A * A) / 2 +
                ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
                ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720)),
    };
  }
  const sign = frame.sign || 1,
    d = r * (Math.PI / 2 - sign * lat);
  return { x: -d * Math.sin(lon), y: -sign * d * Math.cos(lon) };
}
export function affineInverse(a, b, c) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    ex = c.x - a.x,
    ey = c.y - a.y,
    det = dx * ey - dy * ex;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return {
    origin: { x: a.x, y: a.y },
    matrix: [ey / det, -ex / det, -dy / det, dx / det],
  };
}
export function imageUV(frame, longitude, latitude) {
  if(Number.isFinite(frame.longitudeCenter))longitude+=360*Math.round((frame.longitudeCenter-longitude)/360);
  const q = sourceCoordinate(longitude, latitude, frame),
    x = q.x - frame.origin.x,
    y = q.y - frame.origin.y,
    m = frame.matrix;
  return { x: m[0] * x + m[1] * y, y: m[2] * x + m[3] * y };
}
export function referenceRasterFrame(reference, planet) {
  const geo = reference.geo;
  if (geo?.sourceData) {
    const code = Number(
        geo.keys?.ProjectedCSTypeGeoKey ||
          geo.keys?.GeographicTypeGeoKey ||
          4326,
      ),
      size = geo.size;
    let frame;
    const mollweide = mollweideFrame(geo.keys);
    if (mollweide) frame = mollweide;
    else if ([4326, 4490].includes(code)) frame = { kind: 0 };
    else if ([3857, 3395].includes(code))
      frame = {
        kind: 1,
        radius: EARTH.radius,
        eccentricity:
          code === 3395
            ? Math.sqrt(EARTH.flattening * (2 - EARTH.flattening))
            : 0,
      };
    else if (
      (code >= 32601 && code <= 32660) ||
      (code >= 32701 && code <= 32760)
    )
      frame = {
        kind: 3,
        radius: EARTH.radius,
        centralMeridian: (code % 100) * 6 - 183,
        south: code >= 32701,
      };
    else throw Error("底图坐标系暂不支持：EPSG:" + code);
    const t = geo.transform,
      origin = t
        ? { x: t[3], y: t[7] }
        : { x: geo.origin[0], y: geo.origin[1] },
      b = t
        ? { x: origin.x + t[0] * size[0], y: origin.y + t[4] * size[0] }
        : { x: origin.x + geo.resolution[0] * size[0], y: origin.y },
      c = t
        ? { x: origin.x + t[1] * size[1], y: origin.y + t[5] * size[1] }
        : { x: origin.x, y: origin.y + geo.resolution[1] * size[1] };
    return {
      ...frame,
      ...affineInverse(origin, b, c),
      longitudeCenter:Number.isFinite(reference.geoBounds?.west)&&Number.isFinite(reference.geoBounds?.east)
        ? (reference.geoBounds.west+reference.geoBounds.east)/2:frame.centralMeridian||0,
      crop: { x: 0, y: 0, w: 1, h: 1 },
    };
  }
  const mesh = reference.geographicMesh;
  if (!mesh?.length) throw Error("底图缺少地理定位网格");
  const n = Math.round(Math.sqrt(mesh.length)),
    geoAt = (i) => ({
      longitude: mesh[i][0] / 1e8,
      latitude: mesh[i][1] / 1e8,
    });
  const candidates = [
    {
      kind: 1,
      radius: planet.radius,
      eccentricity:
        planet.crs === "EPSG:3395"
          ? Math.sqrt(planet.flattening * (2 - planet.flattening))
          : 0,
      centralMeridian: planet.centralMeridian || 0,
    },
    { kind: 0 },
    {
      kind: 2,
      radius: planet.radius,
      sign: 1,
      centralMeridian: planet.centralMeridian || 0,
    },
    {
      kind: 2,
      radius: planet.radius,
      sign: -1,
      centralMeridian: planet.centralMeridian || 0,
    },
  ];
  let best = null;
  for (const candidate of candidates) {
    const at = (i) => {
        const g = geoAt(i);
        return sourceCoordinate(g.longitude, g.latitude, candidate);
      },
      inverse = affineInverse(at(0), at(n - 1), at(n * (n - 1)));
    if (!inverse) continue;
    const frame = { ...candidate, ...inverse },
      error =
        mesh.reduce((sum, _p, i) => {
          const g = geoAt(i),
            q = imageUV(frame, g.longitude, g.latitude);
          return (
            sum +
            (q.x - (i % n) / (n - 1)) ** 2 +
            (q.y - Math.floor(i / n) / (n - 1)) ** 2
          );
        }, 0) / mesh.length;
    if (!best || error < best.error) best = { ...frame, error };
  }
  if (!best || best.error > 1e-5) throw Error("底图的地理定位网格无法准确还原");
  return { ...best, longitudeCenter:geoAt(Math.floor(mesh.length/2)).longitude, crop: reference.crop || { x: 0, y: 0, w: 1, h: 1 } };
}

export function projectedRasterFrame(projection, box) {
  const frame = ["north", "south"].includes(projection.editorProjection)
    ? {
        kind: 2,
        radius: projection.radius,
        sign: projection.editorProjection === "south" ? -1 : 1,
        centralMeridian: projection.centralMeridian || 0,
      }
    : {
        kind: 1,
        radius: projection.radius,
        eccentricity:
          projection.crs === "EPSG:3395"
            ? Math.sqrt(projection.flattening * (2 - projection.flattening))
            : 0,
        centralMeridian: projection.centralMeridian || 0,
      };
  const extent =
      frame.kind === 2
        ? Math.PI * projection.radius
        : 2 * Math.PI * projection.radius,
    top =
      frame.kind === 2 ? extent / 2 : northing(85.0511287798066, projection);
  return {
    ...frame,
    longitudeCenter:frame.kind===1?(box.x+box.w/2-extent/2)/frame.radius*180/Math.PI+frame.centralMeridian:frame.centralMeridian,
    origin: {
      x: box.x - extent / 2,
      y: frame.kind === 2 ? box.y - top : top - box.y,
    },
    matrix: [1 / box.w, 0, 0, (frame.kind === 2 ? 1 : -1) / box.h],
    crop: { x: 0, y: 0, w: 1, h: 1 },
  };
}
