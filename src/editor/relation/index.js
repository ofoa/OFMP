import { memberId, memberKey, relationMembers, relationType } from '../model/relation-model.js';

const emptySet = () => new Set();
const refKey = (kind, id) => `${kind}:${id}`;

/**
 * Runtime index over `project.relations`.
 *
 * It is never persisted: member -> parent, relation -> child and type -> ids
 * are all derived, so a save/load cannot introduce two disagreeing sources.
 * Legacy administrative relations are indexed through their derived members.
 */
export function buildRelationIndex(project) {
  const relationById = new Map();
  const parentsByMember = new Map(); // "type:id" -> Set<relationId>
  const childrenByRelation = new Map(); // relationId -> Set<childRelationId>
  const relationsByType = new Map(); // type -> Set<relationId>

  const relations = project?.relations || [];
  for (const relation of relations) {
    if (!relation?.id) continue;
    relationById.set(relation.id, relation);
    const type = relationType(relation) || 'unknown';
    if (!relationsByType.has(type)) relationsByType.set(type, new Set());
    relationsByType.get(type).add(relation.id);
  }

  for (const relation of relations) {
    if (!relation?.id) continue;
    for (const member of relationMembers(project, relation)) {
      const key = memberKey(member);
      if (!parentsByMember.has(key)) parentsByMember.set(key, new Set());
      parentsByMember.get(key).add(relation.id);
      if (member.type === 'relation') {
        if (!childrenByRelation.has(relation.id)) childrenByRelation.set(relation.id, emptySet());
        childrenByRelation.get(relation.id).add(memberId(member));
      }
    }
  }

  return {
    relationById,
    parentsByMember,
    childrenByRelation,
    relationsByType,
    relationsOfType(type) {
      return relationsByType.get(type) || emptySet();
    },
    relationsForMember(type, id) {
      return parentsByMember.get(refKey(type, id)) || emptySet();
    },
    /** Relations that contain this relation as a member. */
    parentsOf(relationId) {
      return parentsByMember.get(refKey('relation', relationId)) || emptySet();
    },
    childrenOf(relationId) {
      return childrenByRelation.get(relationId) || emptySet();
    },
  };
}

/**
 * Relations that should be materialized into a planet window.
 *
 * Legacy `{a, b}` records need both endpoints in the window. General relations
 * are included as soon as one member (or an included child relation) is
 * available, so a route/boundary that crosses the window still draws its local
 * part; missing members are simply absent from the window geometry.
 */
export function relationsInWindow(project, available, { detached = false } = {}) {
  const relations = project?.relations || [];
  const included = new Set();
  for (const relation of relations) {
    if (!relation?.id) continue;
    const endpoints = [relation.a, relation.b].filter((id) => id !== undefined);
    if (endpoints.length && endpoints.every((id) => available.has(id))) included.add(relation.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const relation of relations) {
      if (!relation?.id || included.has(relation.id)) continue;
      const members = relationMembers(project, relation);
      if (!members.length) continue;
      const touched = members.some((member) =>
        member.type === 'relation'
          ? included.has(memberId(member))
          : available.has(memberId(member)));
      if (!touched) continue;
      included.add(relation.id);
      changed = true;
    }
  }
  return relations
    .filter((relation) => included.has(relation.id))
    .map((relation) => (detached ? structuredClone(relation) : relation));
}

/**
 * Return relation cycles, e.g. `[[a, b, a]]`. Restriction/route hierarchies are
 * supposed to be a DAG; a cycle would make recursive rendering and download
 * never terminate.
 */
export function relationCycles(project, index = buildRelationIndex(project)) {
  const cycles = [];
  const state = new Map(); // relationId -> 1 visiting, 2 done
  const stack = [];

  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const child of index.childrenOf(id)) {
      if (!index.relationById.has(child)) continue;
      if (state.get(child) === 1) {
        const start = stack.indexOf(child);
        cycles.push([...stack.slice(start), child]);
      } else if (state.get(child) !== 2) {
        visit(child);
      }
    }
    stack.pop();
    state.set(id, 2);
  };

  for (const id of index.relationById.keys()) if (!state.has(id)) visit(id);
  return cycles;
}
