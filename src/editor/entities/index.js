import { isTextFeature } from '../model/catalog.js';
import { domainView } from '../domain/meta.js';
import { renderView } from '../render/entry.js';
import { findByOid, osmEntities, osmEntity, osmRefs } from './osm.js';
import { nativeAssemblyKind, nativeEntities, nativeEntity } from './native.js';
import { isOfmpRef, isOsmRef, ofmpRef, osmRef, parseRef } from './ref.js';

/**
 * Compatibility entry point for the layered data model.
 *
 * The current .ofmp document remains flat. This projection lets new code read
 * the three layers without changing existing rendering/editing paths.
 */
export function layeredProject(project) {
  return {
    entities: {
      osm: osmEntities(project),
      ofmp: nativeEntities(project),
    },
    domain: domainView(project),
    render: renderView(project),
  };
}

const OSM_KINDS = new Set(['node', 'way', 'relation']);
const refOf = (kind, id) => (OSM_KINDS.has(kind) ? osmRef(kind, id) : ofmpRef(kind, id));
const oidOf = (value) => {
  const oid = value?.oid ?? value?.osm?.id;
  return Number.isFinite(oid) ? oid : null;
};

/**
 * One-pass id/oid index for code that looks up many entities (exporters,
 * validation, loops). Single lookups such as osmEntity() scan the flat project
 * without cloning and do not need this.
 */
export function createEntityIndex(project) {
  const ids = {
    node: new Set(), way: new Set(), relation: new Set(),
    assembly: new Set(), text: new Set(), guide: new Set(),
  };
  const oids = { node: new Map(), way: new Map(), relation: new Map() };

  for (const [id, node] of Object.entries(project?.nodes || {})) {
    ids.node.add(id);
    const oid = oidOf(node);
    if (oid !== null) oids.node.set(oid, id);
  }

  for (const feature of project?.features || []) {
    const oid = oidOf(feature);
    if (feature.geometry === 'line' || feature.geometry === 'polygon') {
      ids.way.add(feature.id);
      if (oid !== null) oids.way.set(oid, feature.id);
    } else if (isTextFeature(feature)) {
      ids.text.add(feature.id);
    }
    if (nativeAssemblyKind(feature)) ids.assembly.add(feature.id);
  }

  for (const relation of project?.relations || []) {
    ids.relation.add(relation.id);
    const oid = oidOf(relation);
    if (oid !== null) oids.relation.set(oid, relation.id);
  }

  for (const [scope, list] of Object.entries(project?.extensions?.engineeringGuides || {}))
    if (Array.isArray(list))
      list.forEach((guide, index) => ids.guide.add(guide?.id || `guide-${scope}-${index}`));

  return {
    has: (kind, id) => !!ids[kind]?.has(id),
    ref: (kind, id) => (ids[kind]?.has(id) ? refOf(kind, id) : null),
    findByOid: (kind, oid) => {
      const id = Number.isFinite(oid) ? oids[kind]?.get(oid) : null;
      return id ? { kind, id, ref: refOf(kind, id) } : null;
    },
  };
}

export {
  createEntityIndex as entityIndex,
  findByOid,
  isOfmpRef,
  isOsmRef,
  nativeEntities,
  nativeEntity,
  ofmpRef,
  osmEntities,
  osmEntity,
  osmRef,
  osmRefs,
  parseRef,
};
