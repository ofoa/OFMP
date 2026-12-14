import { toggleSmartRoad, roadProfile } from '../../smart-roads/model/profile.js';

const featureOf = (project, id) => (project?.features || []).find((feature) => feature.id === id) || null;

/**
 * Turn a selected ordinary road way into a road Assembly (smart-road source).
 * Its existing geometry becomes the centreline; the editor no longer exports
 * the centreline itself, only the generated carriageways.
 */
export function createRoadAssembly(project, featureId, context = null) {
  const feature = featureOf(project, featureId);
  if (!feature || feature.geometry !== 'line') throw Error('请选择一条道路线');
  if (feature.extensions?.smartRoad?.enabled) return feature;
  toggleSmartRoad(project, feature, true, context);
  return feature;
}

/**
 * Detach an Assembly back to an ordinary way. Generated main members are
 * removed and the centreline keeps the cross-section width, so the map does not
 * gain duplicate geometry after leaving the assembly model.
 */
export function detachRoadAssembly(project, featureId, context = null) {
  const feature = featureOf(project, featureId);
  if (!feature?.extensions?.smartRoad?.enabled) return false;
  toggleSmartRoad(project, feature, false, context);
  return true;
}

/** Cross-section width of an assembly before/after detaching. */
export function assemblyWidth(feature) {
  if (!feature) return 0;
  const profile = roadProfile(feature);
  return profile.forwardWidth + (profile.mode === 'oneway' ? 0 : profile.backwardWidth);
}
