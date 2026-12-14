import { addFeature, projectCategories } from '../model/model.js';
import { close } from './geometry.js';

export function generatedBuildingCategory(project, source) {
  // Fill results carry file-shaped source records, so read the raw building tag.
  const type = source?.tags?.building || 'yes',
    aliases = { detached: 'house', garages: 'building_garage' };
  return (
    projectCategories(project).find(
      (c) =>
        type !== 'yes' &&
        !c.projectLayer &&
        !c.id.startsWith('project_layer_') &&
        c.group === '建筑' &&
        c.geometry === 'polygon' &&
        c.osm?.building === type,
    )?.id ||
    aliases[type] ||
    'building'
  );
}
export function addGeneratedBuilding(project, ring, source, generation) {
  const tags = { ...(source?.tags || { building: 'yes' }) },
    layer = generatedBuildingCategory(project, source),
    points = close(ring).slice(0, -1),
    feature = addFeature(project, layer, points, { tags, properties: { ...tags } });
  feature.extensions.buildingGenerator = {
    sourceStyle: generation.style,
    seed: generation.seed,
    sourceTemplateIndex: source?.template,
    sourceBuildingIndex: source?.building,
    strategy: generation.strategy,
    ...(typeof generation.sourceReuse === 'boolean' ? { sourceReuse: generation.sourceReuse } : {}),
    placementMode: generation.kind || (generation.edge ? 'city-edge' : 'closed-block'),
  };
  return feature;
}
