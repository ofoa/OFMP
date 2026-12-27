import { addFeature, uid } from '../editor/model/model.js';
import { replaceOsmTags, osmTagObject } from '../editor/entities/tag-keys.js';
import { showForm } from '../editor/ui/form.js';
import { runProgress } from '../editor/ui/progress.js';
import { isPlanet, projectCoordinate, planetParameters, MAX_LATITUDE } from './coordinates.js';
import { clearUnusedNodes } from '../editor/geometry/rings.js';
import { groundFrame, localPlanetCoordinates, longitudeNear } from './ground-transform.js';
import { archivePlanetEdits, planetAtlas, removeFeaturesFromAtlas } from './atlas.js';
import { rasterProjection } from './geotiff.js';
import { terrainLevels, terrainSampleCoordinate } from './terrain.js';
import { connectedTerrain, terrainBounds } from './terrain-mosaic.js';

function extract(tiles) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
    const complete = (result, error) => {
      worker.terminate();
      if (error) reject(Error(error));
      else resolve(result);
    };
    worker.onmessage = ({ data }) => complete(data.paths, data.error);
    worker.onerror = e => complete(null, e.message || '等高线计算失败');
    worker.postMessage(tiles, tiles.map(({ dem }) => dem.values.buffer));
  });
}

export function importContours(project, tiles, paths, view, edit) {
  const geo = tiles[0].geo, tileIds = new Set(tiles.map(tile => tile.id));
  const geoProject = isPlanet(project), local = localPlanetCoordinates(project);
  const body = geoProject ? { ...project.extensions.planet } : local?.planet || planetParameters();
  const inverse = rasterProjection(geo);
  const geographic = point => {
    const [longitude, latitude] = inverse.forward(terrainSampleCoordinate(geo, point));
    return { longitude, latitude };
  };
  const center = geographic({ x: geo.size[0] / 2, y: geo.size[1] / 2 });
  if (geoProject) {
    body.editorProjection = tiles.some(tile => tile.bounds[3] > MAX_LATITUDE) ? 'north'
      : tiles.some(tile => tile.bounds[1] < -MAX_LATITUDE) ? 'south' : 'mercator';
    body.centralMeridian = 0;
  }
  const placement = !local && !geoProject && (project.extensions.terrainPlacement || {
    center, x: view.x + view.w / 2, y: view.y + view.h / 2,
  });
  const frame = placement && groundFrame(placement.center, body);
  const mapPoint = point => {
    const g = geographic(point);
    if (geoProject) return projectCoordinate(longitudeNear(g.longitude, center.longitude), g.latitude, body);
    if (local) return local.fromGeo(g);
    const q = frame.forward(g);
    return { x: q.x + placement.x, y: q.y + placement.y };
  };
  const incoming = paths.map(path => ({ ...path, points: path.points.map(mapPoint) }));
  if (incoming.some(path => path.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))))
    throw Error('底图地理范围无效');
  const affected = feature => !feature.extensions?.terrainPlaced && tileIds.has(feature.extensions?.terrainTile);
  return edit(() => {
    if (placement) project.extensions.terrainPlacement = placement;
    const removed = new Set(project.features.filter(affected).map(feature => feature.id));
    if (removed.size) project.features = project.features.filter(feature => !removed.has(feature.id));
    if (geoProject) {
      const atlas = planetAtlas(project);
      const ids = new Set(Object.values(atlas.features).filter(affected).map(feature => feature.id));
      removeFeaturesFromAtlas(atlas, ids);
    } else if (project.extensions.planetOrigin?.editMode === 'full-geometry') {
      // The local window only has the contours intersecting it. Writeback also
      // replaces the old paths from the same DEM mosaic outside the window.
      project.extensions.terrainRebuiltTiles = [...new Set([
        ...(project.extensions.terrainRebuiltTiles || []), ...tileIds,
      ])];
    }
    for (const path of incoming) {
      const target = addFeature(project, path.major ? 'contour_major' : 'contour', path.points, {
        name: String(path.elevation), extensions: { terrainTile: tiles[0].id },
      });
      replaceOsmTags((target.tags ??= {}), {
        ...osmTagObject(target.tags),
        ele: String(path.elevation),
      });
    }
    if (geoProject) archivePlanetEdits(project, { projection: body });
    else clearUnusedNodes(project);
  }, '导入地形');
}

export async function prepareTerrainImport(sources, { name, source, options }, decode, generate = extract) {
  const d = await decode(source);
  const same = sources.find(tile => !tile.placed && tile.source === source);
  const incoming = { id: same?.id || uid(), name, source, geo: d.geo, bounds: terrainBounds(d.geo), options };
  const decoded = new Map([[incoming.id, d]]);
  const catalog = [];
  for (const old of sources) {
    if (old === same) { catalog.push(incoming); continue; }
    if (old.placed || old.bounds) { catalog.push(old); continue; }
    const dem = await decode(old.source);
    decoded.set(old.id, dem);
    catalog.push({ ...old, geo: dem.geo, bounds: terrainBounds(dem.geo) });
  }
  if (!same) catalog.push(incoming);
  const connected = connectedTerrain(catalog.filter(tile => !tile.placed), incoming);
  const tiles = connected.map(tile => tile.options ? tile : { ...tile, options });
  const mosaics = await Promise.all(tiles.map(async tile => ({
    dem: decoded.get(tile.id) || await decode(tile.source),
    options: tile.options,
  })));
  const paths = await generate(mosaics);
  const updated = new Map(tiles.map(tile => [tile.id, tile]));
  return { catalog: catalog.map(tile => updated.get(tile.id) || tile), tiles, paths };
}

export function terrainImport(getProject, getView, edit, notify, name, source, imageImport) {
  const owner = getProject();
  const dialog = showForm({ id: 'terrainImport', title: '导入地形', fields: [
    { id: 'terrainType', label: '导入方式', value: 'terrain',
      options: [['terrain', '生成等高线'], ['image', '作为底图']] },
    { id: 'interval', label: '等高距 / m', type: 'number', min: .01, value: 10, step: 'any', required: true },
    { id: 'majorEvery', label: '每几条设为重要等高线', type: 'number', min: 1, value: 5, required: true },
    { id: 'elevationScale', label: '高程转米系数', type: 'number', min: .000001, value: 1, step: 'any', required: true },
  ], async apply(values) {
    if (values.terrainType === 'image') { await imageImport(); return true; }
    try {
      const done = await runProgress('导入地形', async update => {
        await update(15, '读取高程');
        const options = terrainLevels({
          interval: +values.interval, majorEvery: +values.majorEvery, elevationScale: +values.elevationScale,
        });
        const decode = data => window.desktop.decodeGeoTIFF(data.slice(data.indexOf(',') + 1), 'terrain');
        const terrainSource = typeof source === 'function' ? await source() : source;
        const result = await prepareTerrainImport(owner.extensions.terrainSources || [], { name, source: terrainSource, options },
          decode, async tiles => {
            await update(35, '生成等高线');
            return extract(tiles);
          });
        if (!dialog.open) return false;
        if (owner !== getProject()) throw Error('项目已切换');
        const committed = importContours(owner, result.tiles, result.paths, getView(), (commit, label) => edit(() => {
          commit();
          owner.extensions.terrainSources = result.catalog;
        }, label));
        await update(95);
        return committed;
      });
      return done;
    } catch (error) { notify(error.message); return false; }
  } });
  const type = dialog.querySelector('[name=terrainType]');
  type.onchange = () => {
    for (const field of dialog.querySelectorAll('input')) {
      field.disabled = type.value === 'image';
      field.closest('label').hidden = field.disabled;
    }
  };
}

export function terrainExport(project, save) {
  const sources = project.extensions.terrainSources || [];
  if (!sources.length) return;
  showForm({ id: 'terrainExport', title: '导出地形', fields: [
    { id: 'terrainSource', label: '高程图块', value: sources[0].id, options: sources.map(tile => [tile.id, tile.name]) },
  ], async apply({ terrainSource }) {
    const tile = sources.find(item => item.id === terrainSource);
    return tile && await save(tile.name, tile.source.replace(/^data:[^;,]+(?=;)/, 'data:image/tiff'), 'image/tiff');
  } });
}
