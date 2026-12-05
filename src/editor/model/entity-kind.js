import { relationTypeOf } from './relation-catalog.js';
import { nativeAssemblyKind } from '../entities/native.js';

// Presentation kinds for map objects and relations. Everything here is derived
// from authoritative data (geometry, native assembly parameters, relation tags);
// nothing is persisted. UI code must ask this module instead of re-implementing
// pill rules.

export const RELATION_KIND_LABELS = Object.freeze({
  multipolygon: '复合面',
  boundary: '边界',
  route: '线路',
  route_master: '线路总表',
  restriction: '转向限制',
  public_transport: '站点组',
  associatedStreet: '地址关联',
  'administrative-boundary': '行政边界',
});

export const RELATION_KIND_COLORS = Object.freeze({
  multipolygon: '#d67718',
  boundary: '#8a5a8f',
  'administrative-boundary': '#8a5a8f',
  route: '#d9480f',
  restriction: '#c92a2a',
});

export const GEOMETRY_KINDS = Object.freeze({
  point: Object.freeze({ key: 'point', label: '点', color: '#e8590c' }),
  line: Object.freeze({ key: 'line', label: '线', color: '#1c7ed6' }),
  polygon: Object.freeze({ key: 'polygon', label: '面', color: '#7048e8' }),
});

// Native assembly kinds that are user-facing assemblies. Generation-only
// records (buildingGroup / scatter) and line structure sections stay geometry.
export const ASSEMBLY_KIND = Object.freeze({ key: 'assembly', label: '装配体', color: '#0ca678' });

export const ASSEMBLY_SUBLABELS = Object.freeze({
  roadAssembly: '智能道路',
  platform: '站台',
  turnout: '道岔',
});

const UI_ASSEMBLIES = new Set(Object.keys(ASSEMBLY_SUBLABELS));

export const relationTypeLabel = (type) => RELATION_KIND_LABELS[type] || type || '关系';
export const relationTypeColor = (type) => RELATION_KIND_COLORS[type] || '#6b7280';

/** Kind of a relation, keyed by its OSM type tag. */
export function relationKind(type) {
  return { key: type || 'relation', label: relationTypeLabel(type), color: relationTypeColor(type) };
}

/** Kind of a map feature. UI assemblies win over their underlying geometry. */
export const geometryKind = (geometry) => GEOMETRY_KINDS[geometry] || GEOMETRY_KINDS.line;

export function assemblyKind(feature) {
  const kind = nativeAssemblyKind(feature);
  if (!UI_ASSEMBLIES.has(kind)) return null;
  return { ...ASSEMBLY_KIND, subKey: kind, subLabel: ASSEMBLY_SUBLABELS[kind] };
}

export function featureKind(feature) {
  const assembly = assemblyKind(feature);
  if (assembly) return assembly;
  // Multipolygon member ways stay lines: the area identity belongs to the
  // relation, not to its ring member.
  return geometryKind(feature?.geometry);
}

/**
 * Unified resolver for anything the inspector can label: features keep their
 * assembly/geometry identity, relation records use their type tag.
 */
export function entityKind(entity) {
  if (!entity) return null;
  return entity.geometry ? featureKind(entity) : relationKind(relationTypeOf(entity));
}
