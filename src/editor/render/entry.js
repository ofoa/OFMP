import { isTextFeature } from '../model/catalog.js';
import { osmRef, ofmpRef } from '../entities/ref.js';
import { featureRef } from '../entities/feature-ref.js';
import { nativeEntities } from '../entities/native.js';

const entry = (feature) => ({
  style: structuredClone(feature.style || {}),
  styleRanges: structuredClone(feature.styleRanges || []),
  label: structuredClone(feature.label || {}),
  display: structuredClone(feature.display || {}),
});

/**
 * Render projection: only visual data, keyed by EntityRef. No tags, geometry or
 * business fields belong here.
 */
export function renderView(project) {
  const entities = {};
  for (const feature of project?.features || []) {
    const value = entry(feature);
    if (feature.geometry === 'line' || feature.geometry === 'polygon') {
      entities[osmRef('way', feature.id)] = value;
    } else if (isTextFeature(feature)) {
      entities[ofmpRef('text', feature.id)] = value;
    } else if (feature.geometry === 'point' && feature.nodes?.[0]) {
      entities[osmRef('node', feature.nodes[0])] = value;
    }
    if (feature.extensions?.smartRoad?.enabled) {
      entities[ofmpRef('assembly', feature.id)] = value;
    }
  }
  for (const relation of project?.relations || [])
    if (relation?.id) entities[osmRef('relation', relation.id)] = entry(relation);

  const native = nativeEntities(project);
  for (const guide of Object.values(native.guides)) {
    const source = project?.features?.find((feature) => feature.extensions?.engineeringGuideIds?.includes?.(guide.id));
    entities[ofmpRef('guide', guide.id)] = source
      ? entry(source)
      : { style: {}, styleRanges: [], label: {}, display: {} };
  }

  return { entities };
}

export function renderEntry(project, ref) {
  return renderView(project).entities[ref] || null;
}

/**
 * Runtime render lookup by EntityRef.
 *
 * The flat feature is still the editing state, so it remains the fallback. If a
 * project carries a render layer (project.render.entities), that layer wins;
 * this is the single seam the renderer uses instead of reading feature fields
 * directly.
 */
export function renderFields(project, feature) {
  const ref = featureRef(feature);
  const stored = ref ? project?.render?.entities?.[ref] : null;
  if (!stored) return feature;
  // A layered runtime handle already reads straight from the render record; do
  // not detach it into a plain copy, which would drop the live bindings.
  if (feature.style === stored.style && feature.styleRanges === stored.styleRanges) return feature;
  return {
    ...feature,
    style: stored.style ?? feature.style ?? {},
    styleRanges: stored.styleRanges ?? feature.styleRanges ?? [],
    label: stored.label ?? feature.label ?? {},
    display: stored.display ?? feature.display ?? {},
  };
}
