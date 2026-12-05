import { domainEntry } from '../domain/meta.js';
import { featureRef } from '../entities/feature-ref.js';
import { layeredProject } from '../entities/index.js';
import { nativeEntity } from '../entities/native.js';
import { osmEntity } from '../entities/osm.js';
import { renderEntry } from '../render/entry.js';

const emptyRender = () => ({ style: {}, styleRanges: [], label: {}, display: {} });

/**
 * Stable read facade for new editor code, exporters, inspectors and plugins.
 *
 * The runtime project is still the flat editing state; these helpers are the
 * only supported way for new code to address entities and their layers.
 */
export function projectView(project) {
  return layeredProject(project);
}

export function projectRefOf(feature) {
  return featureRef(feature);
}

export function projectEntity(project, ref) {
  return osmEntity(project, ref) || nativeEntity(project, ref);
}

export function projectDomain(project, ref) {
  return domainEntry(project, ref);
}

export function projectRender(project, ref) {
  const entry = renderEntry(project, ref);
  return entry ? { ...emptyRender(), ...entry } : emptyRender();
}
