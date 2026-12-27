import { pointInPolygon } from './line-math.js';
import { memberId, relationMembers } from '../model/relation-model.js';
import { relationTypeOf } from '../model/relation-catalog.js';

const pointsOf = (project, ring) =>
  (ring.nodes || []).map((id) => project?.nodes?.[id]).filter(Boolean);

/**
 * Unified area rings for a polygon feature or a multipolygon relation.
 *
 * A feature carries the outer ring in `nodes` and holes in `holes`; a relation
 * carries the same geometry as outer/inner way members. Callers that only need
 * "what rings make up this area" should use this instead of reading `holes`
 * directly, so the migration to relations does not leak into every caller.
 */
export function areaRings(project, target) {
  if (!target) return [];
  if (Array.isArray(target.nodes)) {
    const rings = [];
    if (target.nodes.length >= 3)
      rings.push({ role: 'outer', nodes: [...target.nodes] });
    for (const hole of target.holes || [])
      if (Array.isArray(hole) && hole.length >= 3)
        rings.push({ role: 'inner', nodes: [...hole] });
    return rings;
  }
  if (relationTypeOf(target) !== 'multipolygon') return [];
  return relationMembers(project, target)
    .filter((member) => member.type === 'way')
    .map((member) => {
      const feature = (project?.features || []).find((item) => item.id === memberId(member));
      return feature && Array.isArray(feature.nodes) && feature.nodes.length >= 3
        ? { role: member.role === 'inner' ? 'inner' : 'outer', nodes: [...feature.nodes] }
        : null;
    })
    .filter(Boolean);
}

/** Point-in-area test that honours holes for both features and relations. */
export function areaContains(project, target, q) {
  const rings = areaRings(project, target);
  const inners = rings.filter((ring) => ring.role === 'inner');
  return rings.some((ring) => {
    if (ring.role !== 'outer') return false;
    const outer = pointsOf(project, ring);
    if (outer.length < 3 || !pointInPolygon(q, outer)) return false;
    return !inners.some((hole) => pointInPolygon(q, pointsOf(project, hole)));
  });
}
