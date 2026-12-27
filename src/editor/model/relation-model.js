import { parseRef } from '../entities/ref.js';
import { MEMBER_TYPES, relationTypeOf } from './relation-catalog.js';

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const isWayFeature = (feature) =>
  feature?.geometry === 'line' || feature?.geometry === 'polygon';

/**
 * Legacy administrative relations are the flat `{a, b}` records created by the
 * boundary tool. Their members are derived from the current place/boundary
 * pair, never trusted from a stored `members` array: planet import/crop remaps
 * `a`/`b` and a stale mirror would otherwise point at deleted objects.
 */
export const isLegacyAdminRelation = (relation) =>
  !!relation &&
  relationTypeOf(relation) === 'administrative-boundary' &&
  (relation.a !== undefined || relation.b !== undefined);

/**
 * Derive the member mirror for a legacy administrative relation. Members use
 * bare internal ids (v6 compatibility); OSM relations with explicit members
 * keep whatever they stored.
 */
export function legacyRelationMembers(project, relation) {
  const features = project?.features || [];
  const members = [];
  const place = features.find((feature) => feature.id === relation.a);
  // A place always has a node array in a validated project, but legacy or
  // imported records may be malformed. Guard explicitly instead of indexing
  // whatever shape `nodes` happens to have (a string would yield one char).
  const placeNodes = place?.nodes;
  if (Array.isArray(placeNodes) && placeNodes.length)
    members.push({ type: 'node', ref: placeNodes[0], role: 'label' });
  const boundary = features.find(
    (feature) => feature.id === relation.b && isWayFeature(feature),
  );
  if (boundary) members.push({ type: 'way', ref: boundary.id, role: 'outer' });
  return members;
}

export function relationMembers(project, relation) {
  if (!relation) return [];
  if (isLegacyAdminRelation(relation))
    return legacyRelationMembers(project, relation);
  return Array.isArray(relation.members) ? clone(relation.members) : [];
}

/**
 * Member refs may be bare internal ids (`way-uuid`) or EntityRefs
 * (`osm:way:way-uuid`). Both resolve to the same internal id.
 */
export function memberId(member) {
  const ref = member?.ref;
  const parsed = parseRef(ref);
  return parsed && parsed.ns === 'osm' ? parsed.id : ref;
}

export const memberKey = (member) => `${member?.type}:${memberId(member)}`;

/**
 * Normalize an incoming member. The type can be inferred from an EntityRef;
 * bare refs must supply it. Returns null for unsupported shapes.
 */
export function normalizeMember(member) {
  if (!member) return null;
  const parsed = parseRef(member.ref);
  const type = member.type || (parsed?.ns === 'osm' ? parsed.kind : null);
  const ref = parsed && parsed.ns === 'osm' ? parsed.id : member.ref;
  if (!MEMBER_TYPES.includes(type) || typeof ref !== 'string' || !ref) return null;
  return { type, ref, role: member.role ?? '' };
}

export const relationType = relationTypeOf;

/**
 * Convert a map selection into a relation member. Smart-road sources are native
 * assemblies and must never be written into `entities.osm.relations`; text
 * anchors and point features are OSM nodes, everything linear is a way.
 */
export function featureAsMember(feature) {
  if (!feature || feature.extensions?.smartRoad?.enabled) return null;
  if (!Array.isArray(feature.nodes) || !feature.nodes.length) return null;
  if (feature.geometry === 'point')
    return { type: 'node', ref: feature.nodes[0], role: '' };
  if (feature.geometry === 'line' || feature.geometry === 'polygon')
    return { type: 'way', ref: feature.id, role: '' };
  return null;
}
