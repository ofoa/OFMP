import { extractRoadFaces, createSeededRandom } from '../../building/src/ofmp-generator.mjs';
import { fillOptions, majorRoads } from './options.js';
import {
  clip,
  close,
  polygon,
  points,
  contains,
  area,
  regularize,
  buildingGroups,
  polygonArea,
  lineBuffer,
  pointDistance,
  offset,
  simpleGeometry,
} from './geometry.js';
import { prepareSegments, nearbySegments } from '../../building/src/prepared-ring.mjs';
import { localRegions, localRegionAt } from './local-regions.js';
import { physicalRooms, differenceInCells } from './physical-rooms.js';
import { openLandSite } from './open-land-site.js';
import { discardLandSlivers, trimClearanceTails } from './clearance-boundaries.js';
import { frontageEnvelope } from './frontage-room.js';
const topologyFeatureIds = new WeakMap();
let topologySerial = 0;
const topologySignatures = new Map();
const topologyNetworks = new WeakMap();
function featureGeometryToken(f) {
  const meta = JSON.stringify([
      f.id, f.role, f.category, f.geometry, f.widthM, f.kinds, f.levels, f.level, f.startCap, f.endCap,
    ]),
    saved = topologyFeatureIds.get(f),
    unchanged =
      saved?.meta === meta &&
      saved.values.length === f.rings.length &&
      f.rings.every(
        (r, i) =>
          saved.values[i].length === r.length * 2 &&
          r.every((q, j) => q.x === saved.values[i][j * 2] && q.y === saved.values[i][j * 2 + 1]),
      );
  if (unchanged) return saved.id;
  const values = f.rings.map((r) => Float64Array.from(r.flatMap((p) => [p.x, p.y]))),
    signature = meta + '|' + JSON.stringify(f.rings);
  if (!topologySignatures.has(signature)) topologySignatures.set(signature, ++topologySerial);
  const id = topologySignatures.get(signature);
  topologyFeatureIds.set(f, { id, meta, values });
  while (topologySignatures.size > 8192) topologySignatures.delete(topologySignatures.keys().next().value);
  return id;
}
const exclusionPreparations = new Map();
function preparedExclusion(kind, features, parameters, calculate) {
  const key = [kind, ...parameters, ...features.map(featureGeometryToken)].join(':');
  if (exclusionPreparations.has(key)) return exclusionPreparations.get(key);
  const value = calculate();
  exclusionPreparations.set(key, value);
  while (exclusionPreparations.size > 4) exclusionPreparations.delete(exclusionPreparations.keys().next().value);
  return value;
}
function topologyKey(snapshot, options, mode) {
  const ids = snapshot.features
    .filter((f) => f.geometry === 'line' || ['water', 'island'].includes(f.role))
    .map(featureGeometryToken);
  return [
    snapshot.extent.width,
    snapshot.extent.height,
    mode,
    options.minArea,
    options.ignoreLowRoads,
    options.ignoreTunnels,
    options.administrative,
    ...ids,
  ].join(':');
}

function geometryBounds(geometry) {
  const box = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  for (const poly of geometry)
    for (const ring of poly)
      for (const [x, y] of ring) {
        box.minX = Math.min(box.minX, x);
        box.minY = Math.min(box.minY, y);
        box.maxX = Math.max(box.maxX, x);
        box.maxY = Math.max(box.maxY, y);
      }
  return box;
}
export function hasExistingBuildings(index, geometry) {
  const box = geometryBounds(geometry);
  return (index.buildingFootprints || []).some(
    (b) =>
      b.maxX >= box.minX &&
      b.minX <= box.maxX &&
      b.maxY >= box.minY &&
      b.minY <= box.maxY &&
      area(clip.intersection(geometry, b.shape)) > 0.01,
  );
}

export function boundaryProject(snapshot, settings, mode = 'land') {
  const options = fillOptions(settings),
    p = { features: [], nodes: {}, styles: {}, defaults: {} },
    roads = [];
  const add = (id, category, ring, widthM, extra = {}) => {
    const nodes = ring.map((q, i) => {
      const key = id + ':' + i;
      p.nodes[key] = { ...q };
      return key;
    });
    p.features.push({
      id,
      category,
      geometry: 'line',
      nodes,
      style: { widthM },
      ...extra,
    });
  };
  for (const f of snapshot.features) {
    if (f.geometry === 'line') {
      const isStreet = f.role === 'road' || f.role === 'path',
        include = isStreet
          ? f.role !== 'path' || mode === 'building'
          : ['rail', 'waterLine'].includes(f.role) || (f.role === 'admin' && options.administrative);
      if (!include) continue;
      const category = isStreet
        ? majorRoads.has(f.category)
          ? f.category
          : f.role === 'path'
            ? 'footway'
            : 'street'
        : 'rail';
      // Structure is resolved per segment. A tunnel's interior cannot divide
      // a surface block; an adjoining ground interval still can.
      let chain = [],
        segmentGrades = [],
        chainIndex = 0;
      const flush = () => {
        if (chain.length > 1) {
          const id = f.id + ':part:' + chainIndex++;
          add(id, category, chain, f.widthM);
          const original = f.rings[0],
            same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-8;
          roads.push({
            id,
            sourceId: f.id,
            category: f.category,
            points: chain,
            widthM: f.widthM,
            role: f.role,
            segmentGrades,
            startCap: same(chain[0], original[0]) ? f.startCap || 'round' : 'butt',
            endCap: same(chain.at(-1), original.at(-1)) ? f.endCap || 'round' : 'butt',
          });
        }
        chain = [];
        segmentGrades = [];
      };
      for (let i = 0; i < f.rings[0].length - 1; i++) {
        if (options.ignoreTunnels && f.kinds?.[i] === 'tunnel') {
          flush();
          continue;
        }
        if (!chain.length) chain.push(f.rings[0][i]);
        chain.push(f.rings[0][i + 1]);
        segmentGrades.push((f.kinds?.[i] ?? 'ground') + ':' + (f.levels?.[i] ?? f.level ?? 0));
      }
      flush();
    } else if (['water', 'island'].includes(f.role)) {
      const id = f.id,
        nodes = f.rings[0].map((q, i) => {
          const key = id + ':' + i;
          p.nodes[key] = { ...q };
          return key;
        });
      p.features.push({
        id,
        category: f.role === 'island' ? 'island' : 'water',
        geometry: 'polygon',
        nodes,
      });
    }
  }
  return { project: p, roads };
}

export function parcelIndex(
  snapshot,
  settings = {},
  mode = 'land',
  onStage = () => {},
  graphCache = null,
  { physicalOnly = false, deferExclusions = false, topology = null, roadGeometry = null } = {},
) {
  const options = fillOptions(settings);
  const key = graphCache ? topologyKey(snapshot, options, mode) : null;
  let result = physicalOnly ? topology || { faces: [], roads: [] } : graphCache?.get(key);
  const network = (!physicalOnly && result && topologyNetworks.get(result)) || boundaryProject(snapshot, options, mode);
  onStage('boundary');
  if (!result) {
    result = extractRoadFaces(network.project, {
      // A user may fill a real small parcel. The generation-size preference
      // must not discard its topological face before it can be queried.
      minArea: mode === 'land' ? 0.0001 : options.minArea,
      maxArea: 1e15,
      minWidth: 0,
      maxWidth: 1e12,
      preserveInteriorRoads: false,
      boundaryRoadPolicy: options.ignoreLowRoads ? 'tertiary-and-above-only' : 'all',
      deferSetback: true,
      includeTopology: mode === 'land',
      connectPhysicalEnds: mode === 'land',
      onStage,
    });
    topologyNetworks.set(result, network);
    if (graphCache) {
      graphCache.set(key, result);
      while (graphCache.size > 12) graphCache.delete(graphCache.keys().next().value);
    }
  }
  onStage('faces');
  const grouped =
    !deferExclusions && (mode === 'building' || options.excludeBuildings)
      ? preparedExclusion(
          'buildings',
          snapshot.features.filter((f) => f.role === 'building'),
          [options.buildingGap, mode === 'building' ? 0 : options.buildingClearance, mode],
          () =>
            buildingGroups(
              snapshot.features,
              options.buildingGap,
              mode === 'building' ? 0 : options.buildingClearance,
              { angular: mode === 'land' },
            ),
        )
      : [];
  onStage('buildings');
  const existing =
    !deferExclusions && options.excludeLand
      ? snapshot.features.filter((f) => f.role === 'land').map((f) => polygon(f.rings))
      : [];
  const surfaceFeatures = deferExclusions ? [] : snapshot.features;
  const wet = preparedExclusion(
    'water',
    surfaceFeatures.filter((f) => ['water', 'island'].includes(f.role)),
    [],
    () => {
      const islands = surfaceFeatures
        .filter((f) => f.role === 'island')
        .map((f) => ({
          shape: polygon(f.rings),
          area: polygonArea(close(f.rings[0])),
        }));
      const water = surfaceFeatures
        .filter((f) => f.role === 'water')
        .flatMap((f) => {
          const shape = polygon(f.rings),
            surfaceArea = polygonArea(close(f.rings[0])),
            cuts = islands.filter((i) => i.area < surfaceArea - 1e-7).map((i) => i.shape);
          return cuts.length ? clip.difference(shape, ...cuts) : [shape];
        });
      return water.length ? clip.union(...water) : [];
    },
  );
  onStage('water');
  // A complete topology proof already prepared every physical road segment.
  // Its spatial index can serve the selected face as well: queries remain
  // bounded by the face, while off-face roads cannot influence its clipping.
  const prepareRoads = () => {
    const deadEnds = new Map(result.roads.map((r) => [r.id, r.deadEnd]));
    const roads = network.roads.map((r) => ({
      ...r,
      deadEnd: deadEnds.get(r.id) || false,
    }));
    // Connected road segments need a join at bends. A terminating branch
    // at a T-junction is different: its round cap can protrude through a
    // narrower through road and cut a notch into the parcel opposite it.
    const vertices = new Map(),
      vertexKey = (q) => Math.round(q.x * 1000) + ':' + Math.round(q.y * 1000);
    for (const road of roads) {
      if (!['road', 'path', 'rail', 'waterLine', 'admin'].includes(road.role)) continue;
      if (
        mode === 'land' &&
        options.ignoreLowRoads &&
        ['road', 'path'].includes(road.role) &&
        !majorRoads.has(road.category)
      )
        continue;
      for (let i = 0; i < road.points.length; i++) {
        const key = vertexKey(road.points[i]);
        if (!vertices.has(key)) vertices.set(key, []);
        vertices.get(key).push({ road, i });
      }
    }
    const direction = (road, i, j) => {
      const p = road.points[i], q = road.points[j];
      if (!q) return null;
      const dx = q.x - p.x, dy = q.y - p.y, length = Math.hypot(dx, dy);
      return length > 1e-8 ? { x: dx / length, y: dy / length } : null;
    };
    const dot = (a, b) => a.x * b.x + a.y * b.y;
    const joinedCap = (road, i, cap) => {
      const neighbours = vertices.get(vertexKey(road.points[i]))?.filter((v) => v.road !== road || v.i !== i);
      if (!neighbours?.length) return cap;
      if (mode !== 'land' || road.role !== 'road') return 'round';
      const j = i === 0 ? 1 : i - 1,
        end = direction(road, i, j),
        grade = road.segmentGrades[Math.min(i, j)];
      if (!end) return cap;
      const arms = [];
      for (const v of neighbours) {
        if (v.road.role !== 'road') continue;
        for (const k of [v.i - 1, v.i + 1]) {
          if (v.road.segmentGrades[Math.min(v.i, k)] !== grade) continue;
          const arm = direction(v.road, v.i, k);
          if (arm) arms.push(arm);
        }
      }
      if (!arms.length) return cap;
      const continuation = arms.reduce((best, arm) => Math.min(best, dot(end, arm)), 1);
      // A pair of other arms defines the through road only if it is both
      // nearly straight and more aligned than a continuation of this end.
      const hasThroughRoad = arms.some((a, k) =>
        arms.slice(k + 1).some((b) => dot(a, b) < Math.min(-0.85, continuation - 0.01)),
      );
      return hasThroughRoad ? 'butt' : 'round';
    };
    for (const road of roads) {
      road.startCap = joinedCap(road, 0, road.startCap);
      road.endCap = joinedCap(road, road.points.length - 1, road.endCap);
    }
    const interiorByRoad = new Map(),
      rawRoadSegments = roads.flatMap((road) =>
        road.points.slice(1).map((b, i) => ({
          a: road.points[i],
          b,
          road,
          startCap: i === 0 ? road.startCap : 'round',
          endCap: i === road.points.length - 2 ? road.endCap : 'round',
        })),
      );
    for (const s of result.interiorSegments || []) {
      if (!interiorByRoad.has(s.roadId)) interiorByRoad.set(s.roadId, []);
      interiorByRoad.get(s.roadId).push(s);
    }
    const splitInterior = (s) => {
      if (mode !== 'land' || !interiorByRoad.has(s.road.id)) return [{ ...s, deadEnd: false }];
      const dx = s.b.x - s.a.x,
        dy = s.b.y - s.a.y,
        l2 = dx * dx + dy * dy;
      if (l2 < 1e-9) return [];
      const ts = [0, 1],
        ranges = [];
      for (const r of interiorByRoad.get(s.road.id)) {
        if (pointDistance(r.a, s.a, s.b) > 0.75 || pointDistance(r.b, s.a, s.b) > 0.75) continue;
        const values = [r.a, r.b]
          .map((p) => Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2)))
          .sort((a, b) => a - b);
        if (values[1] - values[0] > 1e-8) {
          ts.push(...values);
          ranges.push(values);
        }
      }
      const values = [...new Set(ts)].sort((a, b) => a - b),
        at = (t) => ({ x: s.a.x + dx * t, y: s.a.y + dy * t });
      return values.slice(1).map((to, i) => {
        const from = values[i],
          mid = (from + to) / 2;
        return {
          ...s,
          a: at(from),
          b: at(to),
          deadEnd: ranges.some(([a, b]) => mid >= a && mid <= b),
          startCap: from === 0 ? s.startCap : 'butt',
          endCap: to === 1 ? s.endCap : 'butt',
        };
      });
    };
    const roadSegments = prepareSegments(rawRoadSegments.flatMap(splitInterior));
    return { roads, roadSegments, maxRoadRadius: roads.reduce((max, r) => Math.max(max, r.widthM / 2 || 0), 0) };
  };
  const { roads, roadSegments, maxRoadRadius } = roadGeometry?.mode === mode ? roadGeometry : prepareRoads();
  return {
    snapshot,
    topology: result,
    options,
    mode,
    onStage,
    faces: result.faces,
    roads,
    roadSegments,
    maxRoadRadius,
    roadFootprints: new WeakMap(),
    groups: grouped,
    buildingFootprints:
      !deferExclusions && mode === 'building'
        ? snapshot.features
            .filter((f) => f.role === 'building')
            .map((f) => {
              const shape = polygon(f.rings);
              return { shape, ...geometryBounds([shape]) };
            })
        : [],
    existing,
    landAnchors: [...existing, ...grouped].map((shape) => ({
      rings: points([shape])[0],
      ...geometryBounds([shape]),
    })),
    wet,
    network: network.project,
  };
}
export function roadsNear(index, rings) {
  const pts = rings.flat(),
    padding =
      20 +
      index.maxRoadRadius +
      Math.max(index.options.roadClearance, index.options.pathClearance) +
      index.options.alleyClearance,
    box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of pts) {
    box.minX = Math.min(box.minX, p.x);
    box.maxX = Math.max(box.maxX, p.x);
    box.minY = Math.min(box.minY, p.y);
    box.maxY = Math.max(box.maxY, p.y);
  }
  box.minX -= padding;
  box.minY -= padding;
  box.maxX += padding;
  box.maxY += padding;
  return nearbySegments(index.roadSegments, box).map(({ a, b, road, index: i, startCap, endCap, deadEnd }) => ({
    ...road,
    id: road.id + ':segment:' + i,
    points: [a, b],
    startCap,
    endCap,
    ...(index.mode === 'land' ? { deadEnd } : {}),
  }));
}
export function excludePhysicalRoads(index, geometry, { land = false, phase = 0, subset = 'all' } = {}) {
  if (!geometry.length) return geometry;
  const box = geometryBounds(geometry),
    padding = index.maxRoadRadius;
  box.minX -= padding;
  box.minY -= padding;
  box.maxX += padding;
  box.maxY += padding;
  const masks = [];
  for (const segment of nearbySegments(index.roadSegments, box)) {
    const road = segment.road;
    if (!['road', 'path', 'rail', 'waterLine', 'admin'].includes(road.role)) continue;
    const ignored =
      index.options.ignoreLowRoads &&
      (road.role === 'path' || (road.role === 'road' && !majorRoads.has(road.category)));
    if ((subset === 'boundaries' && ignored) || (subset === 'ignored' && !ignored)) continue;
    if (
      land &&
      (road.role === 'path' || (road.role === 'road' && index.options.ignoreLowRoads && !majorRoads.has(road.category)))
    )
      continue;
    // Physical occupancy is independent of polygonization: removing a leaf
    // from the centreline graph never makes its surface available for land.
    const variation =
        Math.sin((segment.a.x + segment.b.x) / 230 + phase) * Math.cos((segment.a.y + segment.b.y) / 310 - phase),
      extra = land && road.role !== 'admin' ? index.options.setback * (1 + index.options.randomness * variation) : 0,
      radius = Math.max(road.role === 'admin' ? 0.01 : 0, (Number(road.widthM) || 0) / 2) + extra;
    let cached = index.roadFootprints.get(segment);
    if (!cached || cached.radius !== radius) {
      cached = {
        radius,
        geometry: lineBuffer([segment.a, segment.b], radius, {
          startCap: segment.startCap,
          endCap: segment.endCap,
        }),
      };
      index.roadFootprints.set(segment, cached);
    }
    masks.push(...cached.geometry);
  }
  return masks.length ? differenceInCells(geometry, masks) : geometry;
}

export function pointOnPhysicalRoute(index, q, roles = null) {
  const radius = index.maxRoadRadius;
  for (const segment of nearbySegments(index.roadSegments, {
    minX: q.x - radius,
    maxX: q.x + radius,
    minY: q.y - radius,
    maxY: q.y + radius,
  })) {
    if (roles && !roles.has(segment.road.role)) continue;
    const r = segment.road.widthM / 2;
    if (!(r > 0) || pointDistance(q, segment.a, segment.b) > r + 1e-7) continue;
    const surface = lineBuffer([segment.a, segment.b], r, {
      startCap: segment.startCap,
      endCap: segment.endCap,
    });
    if (points(surface).some((rings) => contains(rings, q))) return true;
  }
  return false;
}
const roomCache = new WeakMap();
function realLandComponent(rings) {
  const a = area([polygon(rings)]),
    perimeter = rings.reduce(
      (n, r) => n + r.slice(1).reduce((v, b, i) => v + Math.hypot(b.x - r[i].x, b.y - r[i].y), 0),
      0,
    );
  return a > 0.0001 && (2 * a) / Math.max(perimeter, 0.0001) > 0.008;
}
function hasLandRoom(rings, width) {
  if (!realLandComponent(rings)) return false;
  if (!(width > 0)) return true;
  let values = roomCache.get(rings);
  if (!values) roomCache.set(rings, (values = new Map()));
  if (!values.has(width)) values.set(width, offset([polygon(rings)], -width / 2, { angular: true }).length > 0);
  return values.get(width);
}
function regionsOfFace(index, face, query = null, { skipPassages = false } = {}) {
  if (face.preparedLandRegions) return face.preparedLandRegions;
  index.parcelRegions ??= new Map();
  const { options, mode } = index;
  let key = '';
  const cached = index.parcelRegions.get(face);
  if (mode !== 'land' && !skipPassages && cached?.has(key)) return cached.get(key);
  index.landFreeGeometry ??= new Map();
  let geometry = mode === 'land' ? index.landFreeGeometry.get(face) : null;
  const occupied = mode === 'building' && hasExistingBuildings(index, face.physicalGeometry || [polygon([face.ring])]);
  index.faceOccupancy ??= new Map();
  index.faceOccupancy.set(face, occupied);
  const cutNarrow = mode === 'land' ? options.minWidth > 0 : occupied;
  if (!geometry) {
    geometry = face.physicalGeometry || [polygon([face.ring])];
    if (mode === 'land') {
      // A long-wave spatial field varies each coherent street frontage rather
      // than jittering its vertices. Re-visiting the block yields one preview.
      const random = createSeededRandom(
          options.seed ||
            face.ring
              .slice(0, 3)
              .map((p) => p.x + ':' + p.y)
              .join('|'),
        ),
        phase = random() * Math.PI * 2;
      if (face.physicalGeometry)
        geometry = options.setback > 0 ? offset(geometry, -options.setback, { angular: true }) : geometry;
      else {
        // A centre-line face can contain concave or almost parallel junction
        // edges. Intersecting shifted support lines can collapse that face
        // altogether. Actual road surfaces below already carry their widths
        // and setbacks, so subtract those from the original face instead.
        geometry = [polygon([face.ring])];
      }
      // Dynamic land boundaries can close a road spur without changing the
      // cached centre-line graph. Subtract eligible road surfaces locally so
      // the resulting connected components retain that closure.
      // Discard water and occupied polygons before constructing road masks.
      // In coastal faces this greatly reduces the actual working extent.
      if (index.existing.length) geometry = differenceInCells(geometry, index.existing);
      if (index.wet.length) geometry = differenceInCells(geometry, index.wet);
      if (index.groups.length) geometry = differenceInCells(geometry, index.groups);
      geometry = excludePhysicalRoads(index, geometry, {
        land: true,
        phase,
      });
      index.onStage?.('road-surfaces');
    }
    if (mode !== 'land') {
      if (index.existing.length) geometry = differenceInCells(geometry, index.existing);
      if (index.wet.length) geometry = differenceInCells(geometry, index.wet);
      if (index.groups.length) geometry = differenceInCells(geometry, index.groups);
    }
    if (mode === 'land') geometry = discardLandSlivers(simpleGeometry(geometry));
    index.onStage?.('exclusions');
    if (!geometry.length) return [];
    // Width decisions are local and apply to every obstacle type. Their output
    // uses original straight sections, never a morphological offset contour.
    geometry = regularize(geometry, {
      ...options,
      minWidth: mode === 'land' ? 0 : cutNarrow ? options.minWidth : 0,
      simplify: mode === 'land' ? 0 : options.simplify,
      angular: mode === 'land',
    });
    if (mode === 'land') {
      index.landFreeGeometry.set(face, geometry);
      while (index.landFreeGeometry.size > 32)
        index.landFreeGeometry.delete(index.landFreeGeometry.keys().next().value);
    }
  }
  if (mode === 'land' && query) {
    const distance = (rings) =>
      contains(rings, query)
        ? 0
        : Math.min(...rings.flatMap((ring) => ring.slice(1).map((b, i) => pointDistance(query, ring[i], b))));
    index.landComponents ??= new Map();
    if (!index.landComponents.has(face))
      index.landComponents.set(
        face,
        points(geometry).map((rings, i) => ({ rings, i, room: hasLandRoom(rings, options.minWidth) })),
      );
    const components = index.landComponents.get(face),
      broad = components.filter((c) => c.room),
      // A component that cannot satisfy the configured minimum width is not a
      // usable land parcel. Falling back to it was the source of hairline
      // slivers and tiny gaps between buildings.
      pool = broad;
    const selected = pool
      .map((c) => ({ ...c, distance: distance(c.rings) }))
      .sort((a, b) => a.distance - b.distance || polygonArea(a.rings[0]) - polygonArea(b.rings[0]))[0];
    if (!selected) return [];
    key = 'component:' + selected.i;
    if (!skipPassages && cached?.has(key)) return cached.get(key);
    // Disconnected components cannot affect a cut in the clicked component.
    // Keep their cached free geometry, without decomposing every distant
    // building pocket on the map for this one pointer position.
    geometry = [polygon(selected.rings)];
  }
  if (skipPassages) return points(geometry);
  const acceptCut = null;
  let regions = (
    cutNarrow
      ? mode === 'land'
        ? localRegions(geometry, { ...options, landPassages: true, localWidthOnly: true, onStage: index.onStage })
        : localRegions(geometry, {
            ...options,
            landPassages: mode === 'land',
            acceptCut,
            onStage: index.onStage,
          })
      : points(geometry)
  ).sort((a, b) => polygonArea(a[0]) - polygonArea(b[0]));
  if (mode === 'land' && cutNarrow && options.minWidth > 0) {
    regions = regions.flatMap((r) => trimClearanceTails(r, { minWidth: options.minWidth, acceptCut }));
    index.onStage?.('land-clearance-tails');
  }
  if (mode === 'land') {
    const broad = regions.filter((r) => hasLandRoom(r, options.minWidth));
    regions = broad
      .filter(realLandComponent)
      .flatMap((r) => points(simpleGeometry([polygon(r)])))
      .filter(realLandComponent);
  }
  if (!cached) index.parcelRegions.set(face, new Map());
  const entries = index.parcelRegions.get(face);
  entries.set(key, regions);
  while (entries.size > 32) entries.delete(entries.keys().next().value);
  while (index.parcelRegions.size > 32) index.parcelRegions.delete(index.parcelRegions.keys().next().value);
  return regions;
}
export function parcelAt(index, q, { raw = false } = {}) {
  const { options } = index;
  const face = index.faces.filter((f) => faceContains(f, q)).sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0]
    ?? (index.mode === 'land' ? physicalLandFaceAt(index, q) : null);
  if (!face) return null;
  const candidates = regionsOfFace(index, face, q).filter((poly) => contains(poly, q));
  if (!candidates.length) return null;
  // Keeping the actual clipped component avoids filling another parcel on
  // the far side of an existing building cluster or a narrow connecting neck.
  const selected = candidates.sort((a, b) => polygonArea(a[0]) - polygonArea(b[0]))[0];
  const sourceArea = area([polygon(selected)]);
  let geometry = [polygon(selected)];
  if (index.mode === 'building') {
    index.physicalParcels ??= new WeakMap();
    let choices = index.physicalParcels.get(selected);
    if (!choices) {
      choices = buildingFreeChoices(index, geometry, index.faceOccupancy.get(face));
      index.physicalParcels.set(selected, choices);
    }
    geometry = choices.find((g) => points(g).some((p) => contains(p, q))) || [];
  }
  const parts = points(geometry).filter((r) => polygonArea(r[0]) >= 9),
    physical = parts.map(polygon);
  if (!parts.some((r) => contains(r, q))) return null;
  return {
    rings: parts.flat(),
    parts,
    geometry: physical,
    cacheIdentity: geometry,
    area: area(physical),
    face,
    roads: roadsNear(index, parts.flat()),
    // Keep the city-edge decision tied to the identified physical block. A
    // building exclusion can reduce the usable free area below the threshold;
    // that must not silently turn a genuinely oversized block into a normal
    // closed-block generation.
    edge: sourceArea > options.maxBlockArea || area(physical) > options.maxBlockArea,
    sourceArea,
    raw,
  };
}

export const faceContains = (face, q) =>
  (face.recoveryPoint && Math.hypot(face.recoveryPoint.x - q.x, face.recoveryPoint.y - q.y) < 1e-7) ||
  (face.physicalGeometry
    ? points(face.physicalGeometry).some((rings) => contains(rings, q))
    : contains([face.ring], q));

// Exact physical arrangement is a second representation of the same block
// boundaries, used when the centreline graph has a numerical/topological gap.
// The frame bounds the arrangement calculation only.
const touchesFrame = (bounds, box, tolerance) =>
  bounds.minX <= box.minX + tolerance || bounds.minY <= box.minY + tolerance ||
  bounds.maxX >= box.maxX - tolerance || bounds.maxY >= box.maxY - tolerance;
export function physicalLandFaceAt(index, q, { allowOpen = false } = {}) {
  if (!index.physicalLandGeometry) {
    const box = index.coverage || {
        minX: 0,
        minY: 0,
        maxX: index.snapshot.extent.width,
        maxY: index.snapshot.extent.height,
      },
      masks = [...index.existing, ...index.wet];
    for (const road of index.roads) {
      if (index.mode === 'land') continue;
      if (index.options.ignoreLowRoads && ['road', 'path'].includes(road.role) && !majorRoads.has(road.category))
        continue;
      const radius = Math.max(road.role === 'admin' ? 0.01 : 0, Number(road.widthM || 0) / 2);
      if (radius > 0) masks.push(...lineBuffer(road.points, radius, road));
    }
    if (index.mode === 'land')
      for (const segment of nearbySegments(index.roadSegments, index.roadSegments.box)) {
        const road = segment.road;
        if (index.options.ignoreLowRoads && ['road', 'path'].includes(road.role) && !majorRoads.has(road.category))
          continue;
        const radius = Math.max(road.role === 'admin' ? 0.01 : 0, Number(road.widthM || 0) / 2);
        if (radius > 0)
          masks.push(
            ...lineBuffer([segment.a, segment.b], radius, { startCap: segment.startCap, endCap: segment.endCap }),
          );
      }
    index.physicalLandGeometry = physicalRooms(box.maxX - box.minX, box.maxY - box.minY, masks, 1024, {
      x: box.minX,
      y: box.minY,
    });
    index.onStage?.('physical-rooms');
  }
  index.physicalLandParts ??= points(index.physicalLandGeometry);
  const containing = index.physicalLandParts.filter((rings) => contains(rings, q));
  // Rails and water lines divide the room but are not road click-rejections.
  // A pointer on their occupied strip selects the nearest real adjacent
  // room, retaining the physical boundary instead of returning no parcel.
  const distance = (rings) =>
    Math.min(...rings.flatMap((ring) => ring.slice(1).map((b, i) => pointDistance(q, ring[i], b))));
  const selected = containing.length
    ? containing.sort((a, b) => polygonArea(a[0]) - polygonArea(b[0]))[0]
    : index.physicalLandParts
        .map((rings) => ({ rings, distance: distance(rings) }))
        .sort((a, b) => a.distance - b.distance)[0]?.rings;
  if (!selected) return null;
  const box = index.coverage ?? { minX: 0, minY: 0, maxX: index.snapshot.extent.width, maxY: index.snapshot.extent.height },
    artificialFrame =
      box.minX > 0 ||
      box.minY > 0 ||
      box.maxX < index.snapshot.extent.width ||
      box.maxY < index.snapshot.extent.height,
    frameContact = touchesFrame(geometryBounds([polygon(selected)]), box, 0.002),
    pointerMargin = Math.max(0.002, Number(index.options.setback || 0)),
    pointerAtFrame =
      q.x <= box.minX + pointerMargin ||
      q.y <= box.minY + pointerMargin ||
      q.x >= box.maxX - pointerMargin ||
      q.y >= box.maxY - pointerMargin,
    open = frameContact && (artificialFrame || pointerAtFrame);
  if (open && !allowOpen) return null;
  index.physicalLandFaces ??= new WeakMap();
  if (index.physicalLandFaces.has(selected)) return index.physicalLandFaces.get(selected);
  const geometry = [polygon(selected)],
    face = {
      ring: selected[0],
      widths: selected[0].map(() => 0),
      physicalGeometry: geometry,
      centerlineAreaM2: area(geometry),
    };
  if (!open) {
    index.faces.push(face);
    index.physicalLandFaces.set(selected, face);
  }
  return face;
}

// An ignored-road block can remain topologically open far outside the local
// view, while buildings and genuine narrow passages already bound the clicked
// free room. Apply those SAME land constraints before deciding to expand.
// A search-window edge is never accepted as a final boundary.
export function constrainedLandFaceAt(index, q, { contextual = false } = {}) {
  const physical = physicalLandFaceAt(index, q, { allowOpen: true });
  if (!physical) return null;
  if (contextual) {
    const free = regionsOfFace(index, physical, q, { skipPassages: true });
    index.openLandCandidate = {
      geometry: index.landFreeGeometry?.get(physical),
      point: q,
    };
    if (free.length && !free.some((r) => contains(r, q))) {
      const nearby = contextualLandFaceAt(index, q);
      if (nearby) return nearby;
    }
  }
  const regions = regionsOfFace(index, physical, q);
  index.openLandCandidate = {
    geometry: index.landFreeGeometry?.get(physical),
    point: q,
  };
  if (!regions.length) return null;
  const selected = regions.find((r) => contains(r, q)) || regions[0],
    geometry = [polygon(selected)],
    b = geometryBounds(geometry),
    box = index.coverage ?? { minX: 0, minY: 0, maxX: index.snapshot.extent.width, maxY: index.snapshot.extent.height };
  // Insetting a region also insets an artificial frame.
  const frameMargin = (index.options.setback || 0) + 0.004;
  if (touchesFrame(b, box, frameMargin)) return null;
  const face = {
    ring: selected[0],
    widths: selected[0].map(() => 0),
    physicalGeometry: geometry,
    centerlineAreaM2: area(geometry),
    preparedLandRegions: [selected],
  };
  index.faces.push(face);
  return face;
}

// A genuinely open, complex urban region needs a nearby geometric site.
// Its size follows actual building clearance and street direction; no search
// frame or fixed-area rectangle is used. Closed major-road blocks bypass it.
export function contextualLandFaceAt(index, q) {
  const geometry = index.openLandCandidate?.geometry;
  if (!geometry) return null;
  const context = {
    buildings: index.groups,
    roads: index.roads,
    coverage: index.coverage,
    extent: index.snapshot.extent,
    minWidth: index.options.minWidth,
    setback: index.options.setback,
    buildingFit: index.options.buildingFit,
    onStage: index.onStage,
  };
  let selected = null;
  if (index.options.ignoreLowRoads) {
    // Open major-road networks have no enclosing block. Use the complete
    // local street arrangement to observe an urban room, then dissolve its
    // internal street notches. Ignored streets remain traversable: only the
    // original major-road/building geometry constrains the final site.
    const all = {
      ...index,
      options: { ...index.options, ignoreLowRoads: false },
      faces: [],
      physicalLandGeometry: null,
      physicalLandParts: null,
      physicalLandFaces: null,
      landFreeGeometry: new Map(),
      parcelRegions: new Map(),
      landComponents: new Map(),
      roadFootprints: new WeakMap(),
    };
    const physical = physicalLandFaceAt(all, q, { allowOpen: true });
    if (physical) {
      const raw = regionsOfFace(all, physical, q, { skipPassages: true });
      const site = raw.length ? openLandSite(all.landFreeGeometry.get(physical), q, context) : null;
      if (site) {
        const envelope = [polygon([frontageEnvelope(site[0])])];
        selected = points(clip.intersection(geometry, envelope))
          .filter((r) => contains(r, q))
          .sort((a, b) => polygonArea(b[0]) - polygonArea(a[0]))[0];
        if (selected) {
          const buildingEdges =
            all.buildingEdges ||
            prepareSegments(
              index.groups.flatMap((p) =>
                points([p]).flatMap((rs) => rs.flatMap((r) => r.slice(1).map((b, i) => ({ a: r[i], b })))),
              ),
            );
          const touches = (p) =>
            nearbySegments(buildingEdges, {
              minX: p.x - 0.03,
              maxX: p.x + 0.03,
              minY: p.y - 0.03,
              maxY: p.y + 0.03,
            }).some((e) => pointDistance(p, e.a, e.b) < 0.03);
          const acceptCut = ({ a, b }) => touches(a) || touches(b);
          const regions = localRegionAt([polygon(selected)], q, {
            ...index.options,
            landPassages: true,
            acceptCut,
          });
          selected =
            regions
              .flatMap((r) => trimClearanceTails(r, { ...index.options, acceptCut }))
              .filter((r) => contains(r, q))[0] || selected;
        }
      }
    }
  }
  selected ||= openLandSite(geometry, q, context);
  if (!selected) return null;
  if (index.options.minWidth > 0) {
    const pieces = localRegions([polygon(selected)], {
      ...index.options,
      landPassages: true,
      localWidthOnly: true,
    }).flatMap((r) => trimClearanceTails(r, index.options));
    const broad = pieces.filter((r) => hasLandRoom(r, index.options.minWidth));
    const distance = (r) =>
      contains(r, q)
        ? 0
        : Math.min(...r.flatMap((chain) => chain.slice(1).map((b, i) => pointDistance(q, chain[i], b))));
    selected = broad.sort((a, b) => distance(a) - distance(b))[0];
    if (!selected) return null;
  }
  const g = [polygon(selected)],
    face = {
      ring: selected[0],
      widths: selected[0].map(() => 0),
      physicalGeometry: g,
      centerlineAreaM2: area(g),
      preparedLandRegions: [selected],
      contextualOpenRegion: true,
      recoveryPoint: { ...q },
    };
  index.faces.push(face);
  index.onStage?.('open-region-clearance-site');
  return face;
}

// A road surface is the only hard rejection for land clicks. Preferences
// about setbacks, building clusters and minimum size must not turn a valid
// click into "no block". Never invent a rectangle: recovery stays inside the
// same real topological face and selects one connected free component.
export function landParcelAt(index, q) {
  if (pointOnPhysicalRoute(index, q, new Set(['road', 'path']))) return null;
  const normal = parcelAt(index, q);
  if (normal) return normal;
  const face =
    index.faces.filter((f) => faceContains(f, q)).sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0] ||
    physicalLandFaceAt(index, q);
  if (!face) return null;
  const relaxed = {
    ...index,
    options: {
      ...index.options,
      setback: 0,
      minWidth: index.options.minWidth,
      minArea: 0.0001,
      simplify: 0,
    },
    parcelRegions: new Map(),
    landFreeGeometry: new Map(),
    roadFootprints: new WeakMap(),
    landComponents: new Map(),
  };
  // A click can fall in an excluded building or the soft setback margin.
  // Prefer the already valid nearest free pocket. Relax clearance only when
  // the face really has no usable pocket, rather than recalculating the full
  // arrangement at zero setback for every such click.
  const preferred = regionsOfFace(index, face, q);
  const free = preferred.length ? preferred : regionsOfFace(relaxed, face, q);
  let choices = free;
  if (!choices.length) {
    // Overlapping cluster buffers can consume a whole face even though its
    // real building footprints leave space. Relax grouping before exclusions.
    const ungrouped = {
      ...relaxed,
      groups: buildingGroups(index.snapshot.features, 0, index.options.buildingClearance, { angular: true }),
      parcelRegions: new Map(),
      landFreeGeometry: new Map(),
      landComponents: new Map(),
      roadFootprints: new WeakMap(),
    };
    choices = regionsOfFace(ungrouped, face, q);
  }
  if (!choices.length) {
    // An occupied face does not license land on a building. Look for a real
    // neighbouring free room and preserve the same building clearance in all
    // recovery paths, even after relaxing grouping and road retreat.
    const surrounding = index.physicalLandGeometry || index.faces.map((f) => polygon([f.ring]));
    let ground = excludePhysicalRoads(relaxed, surrounding, { land: true });
    if (index.options.excludeBuildings)
      ground = differenceInCells(
        ground,
        buildingGroups(index.snapshot.features, 0, index.options.buildingClearance, { angular: true }),
      );
    if (index.wet.length) ground = differenceInCells(ground, index.wet);
    if (index.existing.length) ground = differenceInCells(ground, index.existing);
    const frame = index.coverage ?? { minX: 0, minY: 0, maxX: index.snapshot.extent.width, maxY: index.snapshot.extent.height };
    const broad = points(simpleGeometry(ground)).filter((r) =>
      !touchesFrame(geometryBounds([polygon(r)]), frame, 0.002) && hasLandRoom(r, index.options.minWidth));

    const distance = (r) =>
      contains(r, q)
        ? 0
        : Math.min(...r.flatMap((chain) => chain.slice(1).map((b, i) => pointDistance(q, chain[i], b))));
    const nearest = broad.sort((a, b) => distance(a) - distance(b))[0];
    choices = nearest
      ? localRegions([polygon(nearest)], { ...index.options, landPassages: true, localWidthOnly: true }).flatMap((r) =>
          trimClearanceTails(r, index.options),
        )
      : [];
    choices = choices.filter((r) => hasLandRoom(r, index.options.minWidth));
  }
  const distance = (rings) =>
    contains(rings, q)
      ? 0
      : Math.min(...rings.flatMap((ring) => ring.slice(1).map((b, i) => pointDistance(q, ring[i], b))));
  const selected = choices
    .filter((rings) => area([polygon(rings)]) > 0.0001)
    .sort((a, b) => distance(a) - distance(b))[0];
  if (!selected) return null;
  const geometry = [polygon(selected)];
  return {
    rings: selected,
    parts: [selected],
    geometry,
    area: area(geometry),
    face,
    roads: roadsNear(index, selected),
    recovered: true,
  };
}

export function buildingFreeChoices(index, geometry, occupied) {
  // First separate rooms at roads which really are boundaries. Only the
  // roads explicitly ignored by the selected hierarchy may leave several
  // physical pieces grouped as one logical block.
  const semantic = excludePhysicalRoads(index, geometry, {
      subset: 'boundaries',
    }),
    options = index.options,
    result = [];
  const usable = (g) => points(g).filter((p) => polygonArea(p[0]) >= 9 && offset([polygon(p)], -1).length);
  for (const room of usable(semantic)) {
    const components = usable(excludePhysicalRoads(index, [polygon(room)], { subset: 'ignored' }));
    const free = regularize(components.map(polygon), {
      ...options,
      minWidth: occupied ? options.minWidth : 0,
      minArea: 9,
      angular: true,
    });
    if (components.length === 1) {
      // Land and administrative limits can leave a narrow pocket even with
      // no existing buildings. Apply the same local width classification to
      // those constraints; an unrelated building must not toggle the rule.
      const constrained = index.existing.length > 0 || options.administrative;
      const regions = constrained
        ? localRegions(free, { ...options, landPassages: true, localWidthOnly: true }).flatMap((r) =>
            trimClearanceTails(r, { minWidth: options.minWidth }),
          )
        : localRegions(free, { ...options, tailsOnly: !occupied });
      result.push(...regions.map((p) => [polygon(p)]));
    } else if (free.length) result.push(free);
  }
  return result;
}
