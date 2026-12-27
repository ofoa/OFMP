import { isRoad } from '../editor/model/catalog.js';import { detachFeature } from '../editor/model/detach.js';

const profileLengths = [
  'forwardWidth', 'backwardWidth', 'medianWidth', 'sideWidth', 'sideGap',
  'sidewalkWidth', 'cycleWidth', 'deckHeight', 'vergeWidth',
];
const partLengths = ['offset', 'widthM'];
const metricScale = value => Number.isFinite(value) && value > 0 ? value : 1;

export function planetRoadScale(feature) {
  return metricScale(feature.extensions?.planetRoadScale);
}

export function planetRoadEditorScale(project, feature) {
  if (!feature?.extensions?.planetRoadScale) return 1;
  return planetRoadScale(feature) / metricScale(project.extensions?.planetWorkspaceScale);
}

const physicalValue = (value, inverse, original) => {
  if (original != null && Number.isFinite(Number(original)) &&
      Math.abs(value - Number(original) / inverse) <= 1e-10 * Math.max(1, Math.abs(value)))
    return Number(original);
  return Number((value * inverse).toPrecision(14));
};

// Atlas road measurements are in authored metres. A view can materialize
// them in its own working coordinates without moving any stored nodes.
export function transformRoadMetrics(feature, scale, original, convert = (value, factor) => value * factor) {
  if (scale === 1) return;
  const ext = feature.extensions;
  const visited = new WeakSet();
  const transform = (record, keys, original) => {
    if (!record || visited.has(record)) return;
    visited.add(record);
    for (const key of keys) if (record[key] != null && Number.isFinite(Number(record[key])))
      record[key] = convert(Number(record[key]), scale, original?.[key]);
  };
  const style = (record, original) => {
    transform(record, ['widthM'], original);
    for (const [kind, branch] of Object.entries(record?.structureStyles || {}))
      style(branch, original?.structureStyles?.[kind]);
  };
  const part = (record, original) => {
    transform(record, partLengths, original);
    transform(record?.detachedFrom, ['offset'], original?.detachedFrom);
  };
  style(feature.style, original?.style);
  for (const [i, rule] of (feature.styleRanges || []).entries()) style(rule.style, original?.styleRanges?.[i]?.style);
  transform(ext?.smartRoad, profileLengths, original?.extensions?.smartRoad);
  part(ext?.smartPart, original?.extensions?.smartPart);
  for (const [i, record] of (ext?.additionalSmartParts || []).entries())
    part(record, original?.extensions?.additionalSmartParts?.[i]);
  for (const [i, record] of (ext?.smartRoadPartOverrides || []).entries())
    transform(record, partLengths, original?.extensions?.smartRoadPartOverrides?.[i]);
}

export function normalizePlanetRoadMetrics(project, originalById) {
  const atlas = project.extensions?.planetAtlas;
  if (!atlas || atlas.roadMetricsVersion === 1) return 0;
  const frames = new Map((project.extensions.planetPlacements || []).map(frame => [frame.id, metricScale(frame.scale)]));
  let repaired = 0;
  if (frames.size && atlas.nativeNodes) for (const feature of Object.values(atlas.features)) {
    if (feature.geometry !== 'line' || !isRoad(feature.category) || feature.extensions?.planetRoadScale) continue;
    const owners = new Set(feature.nodes.map(id => atlas.nativeNodes[id]?.[0]).filter(id => frames.has(id)));
    if (owners.size !== 1) continue;
    const scale = frames.get(owners.values().next().value);
    if (scale === 1) continue;
    transformRoadMetrics(feature, 1 / scale, originalById?.get(feature.id), physicalValue);
    (feature.extensions ??= {}).planetRoadScale = scale;
    repaired++;
  }
  atlas.roadMetricsVersion = 1;
  return repaired;
}

export function matchWorkspaceRoadScales(project, atlas) {
  const workspaceScale = metricScale(project.extensions.planetWorkspaceScale);
  for (const feature of project.features) {
    const scale = atlas.features[feature.id]?.extensions?.planetRoadScale;
    if (scale && scale !== workspaceScale)
      (feature.extensions ??= {}).planetRoadScale ??= scale;
  }
}

export function roadMetricsForSave(project, originalById) {
  if (project.coordinateSystem?.type !== 'local' || !project.extensions?.planetOrigin ||
      project.extensions.planetRoadMetricsAuthored) return project;
  let authored = false;
  const features = project.features.map(feature => {
    const scale = planetRoadEditorScale(project, feature);
    if (scale === 1) return feature;
    const portable = detachFeature(feature, { shape: 'runtime' });
    transformRoadMetrics(portable, 1 / scale, originalById?.get(feature.id), physicalValue);
    authored = true;
    return portable;
  });
  if (!authored) return project;
  const result = { ...project, features, extensions: { ...project.extensions, planetRoadMetricsAuthored: true } };
  // Spreading loses the hidden runtime marker, but the feature handles still
  // carry the live raw tag shape. Keep the marker so the save boundary does not
  // treat them as detached file/tool records.
  if (Object.hasOwn(project, '__runtimeLayered'))
    Object.defineProperty(result, '__runtimeLayered', {
      value: true,
      enumerable: false,
      configurable: true,
    });
  return result;
}

export function materializeWorkspaceRoadMetrics(project) {
  if (project.coordinateSystem?.type !== 'local' || !project.extensions?.planetRoadMetricsAuthored) return;
  for (const feature of project.features)
    transformRoadMetrics(feature, planetRoadEditorScale(project, feature));
  delete project.extensions.planetRoadMetricsAuthored;
}
