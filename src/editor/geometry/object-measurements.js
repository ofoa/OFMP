import { atDistance, measure, polygonArea } from './line-math.js';
import { rings } from './rings.js';
import { closedAdministrativeRegions, isAdministrativePlace } from '../model/administrative-boundaries.js';
import { groundFrame } from '../../planet/ground-transform.js';

const number = new Intl.NumberFormat('en', { useGrouping: false, maximumSignificantDigits: 4 });
export function formatObjectMeasurement(value, area = false) {
  const square = area ? '²' : '', kilo = area ? 1e6 : 1000;
  if (value >= kilo) return `${number.format(value / kilo)} km${square}`;
  if (value < 1) return `${number.format(value * kilo)} mm${square}`;
  return `${number.format(value)} m${square}`;
}

function ringMoments(points, origin) {
  let twiceArea = 0, x = 0, y = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const ax = a.x - origin.x, ay = a.y - origin.y;
    const bx = b.x - origin.x, by = b.y - origin.y;
    const cross = ax * by - bx * ay;
    twiceArea += cross;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  const direction = Math.sign(twiceArea);
  return { area: Math.abs(twiceArea) / 2, x: x * direction / 6, y: y * direction / 6 };
}

function areaInMetres(rings, coordinates) {
  const frame = groundFrame(coordinates.toGeo(rings[0].points[0]), coordinates.planet);
  return rings.reduce((area, { points, hole }) =>
    area + (hole ? -1 : 1) * polygonArea(points.map(point => frame.forward(coordinates.toGeo(point)))), 0);
}

function polygonMeasurement(rings, coordinates) {
  const origin = rings[0]?.points[0];
  if (!origin) return null;
  let area = 0, x = 0, y = 0;
  for (const { points, hole } of rings) {
    const moments = ringMoments(points, origin), sign = hole ? -1 : 1;
    area += sign * moments.area;
    x += sign * moments.x;
    y += sign * moments.y;
  }
  if (area <= 0) return null;
  return {
    value: coordinates ? areaInMetres(rings, coordinates) : area,
    point: { x: origin.x + x / area, y: origin.y + y / area },
  };
}

function pathMeasurement(points, coordinates) {
  if (points.length < 2 || points.some(point => !point)) return null;
  let line;
  if (coordinates) {
    const geo = points.map(coordinates.toGeo), stations = [0];
    for (let i = 1; i < geo.length; i++) {
      const { x, y } = groundFrame(geo[i - 1], coordinates.planet).forward(geo[i]);
      stations.push(stations[i - 1] + Math.hypot(x, y));
    }
    line = { points, stations, length: stations.at(-1) };
  } else {
    line = measure(points);
  }
  if (!(line.length > 0) || !Number.isFinite(line.length)) return null;
  const point = atDistance(line, line.length / 2);
  return point && { value: line.length, point };
}

function selectedRuns(ids, selected, closed) {
  if (closed && ids[0] === ids.at(-1)) ids = ids.slice(0, -1);
  if (closed) {
    const gap = ids.findIndex(id => !selected.has(id));
    if (gap === -1) return [ids.concat(ids[0])];
    ids = ids.slice(gap + 1).concat(ids.slice(0, gap));
  }
  const runs = [];
  let run = [];
  for (const id of ids) {
    if (selected.has(id)) run.push(id);
    else {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

export function objectMeasurements(project, features, selection, {
  lookup = id => project.features.find(feature => feature.id === id),
  coordinates = null,
} = {}) {
  const places = features.filter(feature => isAdministrativePlace(feature, project));
  const regions = places.length ? closedAdministrativeRegions(project, places, lookup) : new Map();
  const results = [];
  const pointsOf = ids => ids.map(id => project.nodes[id]);
  const add = (feature, kind, result) => {
    if (result?.point && result.value > 0 && Number.isFinite(result.value))
      results.push({ feature: feature.id, kind, ...result });
  };

  for (const feature of features) {
    if (feature.extensions?.svgSource) continue;
    if (feature.geometry === 'point') {
      const region = regions.get(feature.id);
      if (region) {
        const result = polygonMeasurement(region, coordinates);
        if (result) add(feature, 'administrative', { ...result, point: project.nodes[feature.nodes[0]] });
      }
      continue;
    }
    const path = feature.geometry === 'line' || feature.openPath;
    const ids = rings(feature), outer = pointsOf(ids[0]);
    const partialPath = path && selection.size && ids[0].some(id => selection.has(id)) &&
      ids[0].some(id => !selection.has(id));
    if (path) {
      if (!partialPath) add(feature, 'length', pathMeasurement(outer, coordinates));
    } else {
      const polygon = ids.map((ring, i) => ({ points: i ? pointsOf(ring) : outer, hole: i > 0 }));
      if (polygon.every(({ points }) => points.length >= 3 && points.every(Boolean)))
        add(feature, 'area', polygonMeasurement(polygon, coordinates));
    }
    if (selection.size > 1 && (!path || partialPath))
      ids.forEach((ring, i) => {
        for (const run of selectedRuns(ring, selection, i > 0 || !path || ring[0] === ring.at(-1)))
          add(feature, 'nodes', pathMeasurement(pointsOf(run), coordinates));
      });
  }
  return results;
}
