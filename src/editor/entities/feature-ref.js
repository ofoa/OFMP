import { isTextFeature } from '../model/catalog.js';
import { nativeAssemblyKind } from './native.js';
import { ofmpRef, osmRef } from './ref.js';

const UI_ASSEMBLIES = new Set(['roadAssembly', 'platform', 'turnout']);

/**
 * Map an editor feature to its stable layered identity. Point features are the
 * OSM node they own; smart-road sources are addressed as assemblies; text is an
 * OFMP native entity.
 */
export function featureRef(feature) {
  if (!feature?.id) return null;
  if (isTextFeature(feature)) return ofmpRef('text', feature.id);
  if (UI_ASSEMBLIES.has(nativeAssemblyKind(feature))) return ofmpRef('assembly', feature.id);
  if (feature.geometry === 'point') return feature.nodes?.[0] ? osmRef('node', feature.nodes[0]) : null;
  if (feature.geometry === 'line' || feature.geometry === 'polygon') return osmRef('way', feature.id);
  return null;
}
