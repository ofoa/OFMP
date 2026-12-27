import { isTextFeature } from '../model/catalog.js';
import { isLegacyAdminRelation, relationMembers } from '../model/relation-model.js';
import { isAreaRing } from '../geometry/stitch.js';
import { osmTagObject } from './tag-keys.js';
import { osmRef, parseRef } from './ref.js';

const oidOf = (value) => {
  const oid = value?.oid ?? value?.osm?.id;
  return Number.isFinite(oid) ? oid : null;
};

const isWayFeature = (feature) =>
  feature?.geometry === 'line' || feature?.geometry === 'polygon';

const nodeEntry = (id, node, tags) => ({
  id,
  oid: oidOf(node),
  x: node.x,
  y: node.y,
  tags,
  osm: node.osm || null,
});

const wayEntry = (feature) => ({
  id: feature.id,
  oid: oidOf(feature),
  nodes: [...(feature.nodes || [])],
  // OSM requires area ways to repeat the first node; drawn areas keep the
  // closing edge implicit, so the exporter has to normalise it.
  closed: isAreaRing(feature),
  tags: osmTagObject(feature.tags),
  osm: feature.osm || null,
});

const relationEntry = (project, relation) => ({
  id: relation.id,
  oid: oidOf(relation),
  tags: relation.tags ? osmTagObject(relation.tags) : { type: relation.type },
  members: relationMembers(project, relation),
  // Legacy administrative relations keep their a/b pair authoritative while the
  // member mirror is derived; general relations are members-first.
  legacy: isLegacyAdminRelation(relation),
  osm: relation.osm || null,
});

/**
 * Point features share the OSM node they are anchored to. The node exposes the
 * union of their tags so a bare entities.osm export stays valid; per-feature
 * tags remain in the domain layer.
 */
function pointTags(project) {
  const tags = new Map();
  for (const feature of project?.features || []) {
    if (feature.geometry !== 'point' || isTextFeature(feature)) continue;
    const nodeId = feature.nodes?.[0];
    if (!nodeId) continue;
    tags.set(nodeId, { ...(tags.get(nodeId) || {}), ...osmTagObject(feature.tags) });
  }
  return tags;
}

function nodeTags(project, nodeId) {
  return { ...(pointTags(project).get(nodeId) || {}) };
}

/**
 * Read-only OSM projection of the current flat .ofmp project.
 *
 * This is the first migration step: the stored document stays unchanged, but
 * every new access goes through this layer. `oid` is the OSM id; `id` is the
 * internal stable id and is the only key used by references.
 */
export function osmEntities(project) {
  const tags = pointTags(project);
  const nodes = {};
  for (const [id, node] of Object.entries(project?.nodes || {})) {
    nodes[id] = nodeEntry(id, node, { ...(tags.get(id) || {}) });
  }

  const ways = {};
  for (const feature of project?.features || []) {
    if (isWayFeature(feature)) ways[feature.id] = wayEntry(feature);
  }

  const relations = {};
  for (const relation of project?.relations || []) {
    relations[relation.id] = relationEntry(project, relation);
  }

  return { nodes, ways, relations };
}

export function osmRefs(project) {
  const entities = osmEntities(project);
  return {
    nodes: Object.keys(entities.nodes).map((id) => osmRef('node', id)),
    ways: Object.keys(entities.ways).map((id) => osmRef('way', id)),
    relations: Object.keys(entities.relations).map((id) => osmRef('relation', id)),
  };
}

/**
 * Single-entity lookup. It scans the flat project directly instead of building
 * the whole projection, so it does not clone unrelated geometry. Use
 * createEntityIndex() when doing many lookups in a loop.
 */
export function osmEntity(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed || parsed.ns !== 'osm') return null;
  const { kind, id } = parsed;
  if (kind === 'node') {
    const node = project?.nodes?.[id];
    return node ? nodeEntry(id, node, nodeTags(project, id)) : null;
  }
  if (kind === 'way') {
    const feature = (project?.features || []).find((item) => item.id === id && isWayFeature(item));
    return feature ? wayEntry(feature) : null;
  }
  if (kind === 'relation') {
    const relation = (project?.relations || []).find((item) => item.id === id);
    return relation ? relationEntry(project, relation) : null;
  }
  return null;
}

export function findByOid(project, kind, oid) {
  if (!Number.isFinite(oid)) return null;
  if (kind === 'node') {
    for (const [id, node] of Object.entries(project?.nodes || {}))
      if (oidOf(node) === oid) return { kind, id, ref: osmRef(kind, id) };
  } else if (kind === 'way') {
    for (const feature of project?.features || [])
      if (isWayFeature(feature) && oidOf(feature) === oid)
        return { kind, id: feature.id, ref: osmRef(kind, feature.id) };
  } else if (kind === 'relation') {
    for (const relation of project?.relations || [])
      if (oidOf(relation) === oid)
        return { kind, id: relation.id, ref: osmRef(kind, relation.id) };
  }
  return null;
}
