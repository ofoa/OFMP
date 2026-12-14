import { pointInPolygon } from '../geometry/line-math.js';
import { closedRingNodes, stitchChains } from '../geometry/stitch.js';
import { relationAreaCategory, relationTypeOf } from '../model/relation-catalog.js';
import { memberId, relationMembers } from '../model/relation-model.js';
import { addFeatures } from '../runtime/feature-adapter.js';
import {
  read,
  domainBag,
  ensureDomainBag,
  osmTagObject,
  osmTagEntries,
  replaceOsmTags,
  replaceDomainValues,
} from '../entities/tag-keys.js';
import { createRelation } from './commands.js';
import { freeTag } from '../model/field-schema.js';
import { orderMembersByConnectivity } from './tools.js';

const uid = () => crypto.randomUUID();
const isWay = (feature) => feature?.geometry === 'line' || feature?.geometry === 'polygon';
const wayById = (project, id) =>
  (project?.features || []).find((feature) => feature.id === id && isWay(feature)) || null;
const clone = (value) => value === undefined ? undefined : structuredClone(value);
const legacyHoles = (project, feature) =>
  project?.entities?.osm?.ways?.[feature.id]?.holes ?? feature?.holes ?? [];
const clearLegacyHoles = (project, feature) => {
  const entity = project?.entities?.osm?.ways?.[feature.id];
  if (entity) delete entity.holes;
  else delete feature.holes;
};
const openRing = (nodes) => nodes?.length > 1 && nodes[0] === nodes.at(-1) ? nodes.slice(0, -1) : [...(nodes || [])];
const sameRing = (left, right) => {
  const a = openRing(left), b = openRing(right);
  if (a.length !== b.length || !a.length) return false;
  const matches = (candidate) => {
    const start = candidate.indexOf(a[0]);
    return start >= 0 && a.every((id, index) => id === candidate[(start + index) % candidate.length]);
  };
  return matches(b) || matches([...b].reverse());
};
const availableId = (used, preferred) => {
  if (!used.has(preferred)) return preferred;
  let index = 2;
  while (used.has(`${preferred}:${index}`)) index++;
  return `${preferred}:${index}`;
};

/**
 * Tags that describe the OSM way itself (a linear feature) and must stay on the
 * member way when a multipolygon moves its area tags to the relation. Mirrors
 * JOSM's `multipoly.lineartagstokeep` idea.
 */
const LINEAR_TAG_KEYS = new Set([
  'barrier', 'fence_type', 'source',
  'highway', 'railway', 'layer', 'bridge', 'tunnel',
  'oneway', 'lanes', 'maxspeed', 'surface',
]);

const ringArea = (points) =>
  Math.abs(points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0)) / 2;

export function multipolygonWayIds(project, relation) {
  return relationMembers(project, relation)
    .filter((member) => member.type === 'way')
    .map((member) => memberId(member));
}

/** Multipolygon relations that already contain at least one of these ways. */
export function multipolygonRelationsForWays(project, wayIds) {
  const ids = new Set(wayIds || []);
  return (project?.relations || []).filter((relation) =>
    relationTypeOf(relation) === 'multipolygon' &&
    multipolygonWayIds(project, relation).some((id) => ids.has(id)));
}

function assertUnclaimed(project, wayIds, ignoreRelationId = null) {
  const ids = new Set(wayIds || []);
  for (const relation of project?.relations || []) {
    if (relation.id === ignoreRelationId || relationTypeOf(relation) !== 'multipolygon') continue;
    const claimed = multipolygonWayIds(project, relation).find((id) => ids.has(id));
    if (claimed)
      throw Error(`线已属于多面关系“${relation.name || relation.id}”，请先更新那条关系`);
  }
}

/**
 * Ring nodes for a member way, with area closure made explicit. Delegates to
 * the geometry layer helper so rings, rendering and commands agree.
 */
export { closedRingNodes as wayRingNodes } from '../geometry/stitch.js';

/** Stitch the selected ways into closed rings, rejecting open or branched input. */
export function multipolygonRingsFromWays(project, wayIds) {
  const chains = [];
  for (const id of wayIds || []) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const nodes = closedRingNodes(feature);
    if (nodes.length >= 2) chains.push(nodes);
  }
  if (!chains.length) throw Error('请选择至少一条闭合线');
  const { rings, open, branched } = stitchChains(chains);
  if (branched.length) throw Error('所选线在端点处存在分叉，无法组成多面关系');
  if (open.length) throw Error('所选线未闭合成环，无法组成多面关系');
  if (!rings.length) throw Error('所选线没有形成闭合环');
  return rings;
}

/**
 * Outer/inner roles from nesting depth: even depth is outer, odd is inner.
 * Disjoint rings never contain each other, so they all stay outer (exclaves).
 */
export function assignRingRoles(project, rings) {
  const entries = rings.map((nodes) => {
    const points = nodes.map((id) => project?.nodes?.[id]).filter(Boolean);
    return { nodes, points, area: ringArea(points) };
  }).filter((entry) => entry.points.length >= 3);
  for (const entry of entries) {
    const probe = entry.points[0];
    entry.depth = entries.reduce((depth, other) =>
      other !== entry && other.area > entry.area && pointInPolygon(probe, other.points)
        ? depth + 1 : depth, 0);
  }
  return entries.map((entry) => ({
    nodes: entry.nodes,
    role: entry.depth % 2 === 0 ? 'outer' : 'inner',
  }));
}

function wayRoleMap(project, wayIds, roles) {
  const map = new Map();
  for (const id of wayIds || []) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const anchor = feature.nodes?.[0];
    const ring = roles.find((candidate) => candidate.nodes.includes(anchor));
    if (ring) map.set(id, ring.role);
  }
  return map;
}

/**
 * Move area tags from member ways to the relation, leaving linear tags on the
 * ways. Conflicting values keep the relation's own tags.
 */
export function moveAreaTagsToRelation(project, relation, outerWayIds, allWayIds = outerWayIds) {
  const tags = { ...osmTagObject(relation.tags) };
  for (const id of outerWayIds || []) {
    const way = wayById(project, id);
    if (!way) continue;
    for (const [key, value] of osmTagEntries(way.tags))
      if (!LINEAR_TAG_KEYS.has(key) && tags[key] === undefined) tags[key] = value;
  }
  tags.type = 'multipolygon';
  relation.tags ??= {};
  replaceOsmTags(relation.tags, tags);
  for (const id of allWayIds || []) {
    const way = wayById(project, id);
    if (!way) continue;
    const kept = Object.fromEntries(
      osmTagEntries(way.tags).filter(([key]) => LINEAR_TAG_KEYS.has(key)),
    );
    if (Object.keys(kept).length) replaceOsmTags((way.tags ??= {}), kept);
    else delete way.tags;
  }
  return tags;
}

/**
 * Fill the area object's domain/render state on the relation when it is still
 * empty. Member ways are left untouched: older files legitimately keep their
 * own category, name, properties and style on the outer way, and deleting the
 * relation must not erase that authored data.
 */
export function normalizeMultipolygonDomain(project, relation) {
  if (relationTypeOf(relation) !== 'multipolygon') return relation;
  const source = multipolygonWaysByRole(project, relation).outer
    .map((id) => wayById(project, id))
    .find((feature) => feature && feature.geometry === 'polygon' && feature.category !== 'relation_part') || null;
  const inferred = relationAreaCategory(relation) ||
    (source?.category && source.category !== 'relation_part' ? source.category : null) ||
    'custom_polygon';
  if (!relation.category || relation.category === 'multipolygon' || relation.category.startsWith('relation_'))
    relation.category = inferred;
  relation.properties ??= clone(domainBag(source) || {});
  relation.name ||= read(relation, freeTag('name')) || source?.name || '';
  for (const key of ['style', 'styleRanges', 'label', 'display'])
    if (relation[key] === undefined && source?.[key] !== undefined) relation[key] = clone(source[key]);
  return relation;
}

const closedMember = (way) =>
  way?.geometry === 'polygon'
    ? !way.openPath
    : way?.extensions?.ring === true ||
      (way?.nodes?.length > 2 && way.nodes[0] === way.nodes.at(-1));

const hasData = (value) =>
  Array.isArray(value) ? value.length > 0 : !!value && typeof value === 'object' ? Object.keys(value).length > 0 : false;

/**
 * Area members move their authored data to the relation, then become untyped
 * member lines. Semantic line members (roads, barriers, custom lines) keep
 * their own layer and data; the relation never rewrites them.
 */
function adoptMemberData(scope, relation, way, role) {
  if (!way) return;
  const area = way.geometry === 'polygon' || way.category === 'relation_part';
  if (!area) return;
  if (role !== 'outer') {
    way.category = 'relation_part';
    way.name = '';
    replaceDomainValues(ensureDomainBag(way), {});
    way.style = {};
    way.styleRanges = [];
    way.label = {};
    way.display = {};
    return;
  }
  const placeholder = !relation.category ||
    relation.category === 'multipolygon' || relation.category.startsWith('relation_');
  if (placeholder && way.category && way.category !== 'relation_part')
    relation.category = way.category;
  const moved = {};
  for (const key of ['properties', 'style', 'styleRanges', 'label', 'display']) {
    // `properties` on a live handle is the computed view; only the domain bag
    // counts as authored data worth moving to the relation.
    const source = key === 'properties' ? domainBag(way) : way[key];
    if (!hasData(relation[key]) && hasData(source)) {
      relation[key] = clone(source);
      moved[key] = true;
    }
  }
  if (!relation.name && way.name) {
    relation.name = way.name;
    moved.name = true;
  }

  way.category = 'relation_part';
  if (moved.name) way.name = '';
  if (moved.properties) replaceDomainValues(ensureDomainBag(way), {});
  if (moved.style) way.style = {};
  if (moved.styleRanges) way.styleRanges = [];
  if (moved.label) way.label = {};
  if (moved.display) way.display = {};
}

/**
 * Multipolygon members are ways stored as `line + ring`. Area members become
 * untyped members on the dedicated member layer; semantic lines keep their
 * existing category and style. Existing files are migrated idempotently.
 */
export function migrateMultipolygonMemberGeometry(scope) {
  const features = (scope?.features || []).filter((feature) => feature && typeof feature === 'object');
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  let changed = 0;
  const mark = (way) => {
    if (!way) return;
    const ring = closedMember(way);
    let next = false;
    if (way.geometry !== 'line') {
      way.geometry = 'line';
      next = true;
    }
    if (ring && way.extensions?.ring !== true) {
      way.extensions = { ...(way.extensions || {}), ring: true };
      next = true;
    } else if (!ring && way.extensions?.ring === true) {
      const extensions = { ...way.extensions };
      delete extensions.ring;
      way.extensions = extensions;
      next = true;
    }
    if (next) changed++;
  };
  for (const relation of scope?.relations || []) {
    if (!relation || typeof relation !== 'object' || relationTypeOf(relation) !== 'multipolygon') continue;
    for (const member of relation.members || []) {
      if (member?.type !== 'way') continue;
      const way = byId.get(memberId(member));
      adoptMemberData(scope, relation, way, member.role || 'outer');
      mark(way);
    }
  }
  // Leftover members from a deleted relation keep the ring representation.
  for (const feature of features)
    if (feature?.category === 'relation_part') mark(feature);
  return changed;
}

/**
 * Create a `type=multipolygon` relation from selected closed ways. All ways are
 * kept as first-class members; only the relation is new.
 */
export function createMultipolygon(project, wayIds, { tags = null, moveTags = true, id = uid() } = {}) {
  const ids = [...new Set((wayIds || []).filter(Boolean))];
  if (!ids.length) throw Error('请选择至少一条闭合线');
  for (const id of ids) if (!wayById(project, id)) throw Error('所选对象不是线或面');
  assertUnclaimed(project, ids);
  const rings = multipolygonRingsFromWays(project, ids);
  const roles = assignRingRoles(project, rings);
  if (!roles.some((ring) => ring.role === 'outer')) throw Error('多面关系至少需要一个外环');
  const roleOf = wayRoleMap(project, ids, roles);
  const members = ids.map((ref) => ({ type: 'way', ref, role: roleOf.get(ref) || 'outer' }));
  const relation = createRelation(project, {
    id,
    tags: { ...(tags || {}), type: 'multipolygon' },
    members,
  });
  if (moveTags)
    moveAreaTagsToRelation(
      project,
      relation,
      members.filter((member) => member.role === 'outer').map((member) => member.ref),
      ids,
    );
  migrateMultipolygonMemberGeometry(project);
  normalizeMultipolygonDomain(project, relation);
  orderMembersByConnectivity(project, relation.id);
  return relation;
}

/**
 * Recompute roles from the existing members plus newly selected ways. Member
 * order is preserved; node/relation members are dropped like JOSM does.
 */
export function updateMultipolygon(project, relationId, extraWayIds = []) {
  const relation = (project?.relations || []).find((item) =>
    item.id === relationId && relationTypeOf(item) === 'multipolygon');
  if (!relation) throw Error('请选择多面关系或它的成员线');
  const existing = multipolygonWayIds(project, relation);
  const extras = [...new Set(extraWayIds || [])].filter((id) => !existing.includes(id));
  assertUnclaimed(project, extras, relation.id);
  const ids = [...existing, ...extras];
  if (!ids.length) throw Error('多面关系没有可用的线成员');
  const rings = multipolygonRingsFromWays(project, ids);
  const roles = assignRingRoles(project, rings);
  if (!roles.some((ring) => ring.role === 'outer')) throw Error('多面关系至少需要一个外环');
  const roleOf = wayRoleMap(project, ids, roles);
  const merged = [];
  const seen = new Set();
  for (const member of relation.members || []) {
    if (member.type !== 'way') continue;
    const id = memberId(member);
    if (!roleOf.has(id) || seen.has(id)) continue;
    seen.add(id);
    merged.push({ type: 'way', ref: id, role: roleOf.get(id) });
  }
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push({ type: 'way', ref: id, role: roleOf.get(id) || 'outer' });
  }
  relation.members = merged;
  moveAreaTagsToRelation(
    project,
    relation,
    merged.filter((member) => member.role === 'outer').map((member) => member.ref),
    ids,
  );
  migrateMultipolygonMemberGeometry(project);
  normalizeMultipolygonDomain(project, relation);
  orderMembersByConnectivity(project, relation.id);
  return relation;
}

/** Way ids grouped by role for a multipolygon relation. */
export function multipolygonWaysByRole(project, relation) {
  const outer = [];
  const inner = [];
  for (const member of relationMembers(project, relation)) {
    if (member.type !== 'way') continue;
    (member.role === 'inner' ? inner : outer).push(memberId(member));
  }
  return { outer, inner };
}

/**
 * The area a multipolygon relation currently represents, as one feature-shaped
 * ring set. Used to validate a new hole against existing outers and inners
 * without materialising a temporary feature in the project. `probe` selects the
 * enclosing outer ring, so relations with disjoint outers (exclaves) validate a
 * hole against the part it was drawn in.
 */
export function relationAreaFeature(project, relation, probe = null) {
  const { outer, inner } = multipolygonWaysByRole(project, relation);
  const outerRings = multipolygonRingsFromWays(project, outer);
  const pointsOf = (nodes) => nodes.map((id) => project?.nodes?.[id]).filter(Boolean);
  const target = (probe && outerRings.find((ring) => {
    const points = pointsOf(ring);
    return points.length >= 3 && pointInPolygon(probe, points);
  })) || outerRings[0];
  const targetPoints = pointsOf(target);
  const innerRings = [];
  for (const id of inner) {
    const feature = wayById(project, id);
    if (!feature) continue;
    const nodes = closedRingNodes(feature);
    const start = project?.nodes?.[nodes[0]];
    if (probe && start && !pointInPolygon(start, targetPoints)) continue;
    innerRings.push(nodes.slice(0, -1));
  }
  return {
    geometry: 'polygon',
    nodes: target.slice(0, -1),
    holes: innerRings,
    rings: outerRings,
  };
}

/** Turn a drawn polygon into a multipolygon relation, reusing its feature id. */
export function convertFeatureToMultipolygon(project, featureId) {
  const feature = wayById(project, featureId);
  if (!feature) throw Error('请选择一个面');
  if (feature.openPath) throw Error('开放的面无法转换为多面关系');
  if (!closedMember(feature)) throw Error('请选择一个面');
  const existing = multipolygonRelationsForWays(project, [featureId]);
  const holes = (legacyHoles(project, feature) || []).filter((ring) => ring.length >= 3);
  const relationIds = new Set((project.relations || []).map((item) => item.id));
  const relation = existing[0] || createMultipolygon(project, [featureId], {
    id: availableId(relationIds, `${featureId}:multipolygon`),
  });
  if (holes.length) {
    const currentInner = multipolygonWaysByRole(project, relation).inner
      .map((id) => wayById(project, id)).filter(Boolean);
    const used = new Set((project.features || []).map((item) => item.id));
    const innerIds = holes.map((ring, index) => {
      const matching = currentInner.find((way) => sameRing(way.nodes, ring));
      if (matching) return matching.id;
      const id = availableId(used, `${featureId}:inner:${index + 1}`);
      used.add(id);
      return ringWay(project, ring, id).id;
    });
    const extras = innerIds.filter((id) => !currentInner.some((way) => way.id === id));
    if (extras.length) updateMultipolygon(project, relation.id, extras);
  }
  clearLegacyHoles(project, feature);
  migrateMultipolygonMemberGeometry(project);
  normalizeMultipolygonDomain(project, relation);
  return relation;
}

function ringWay(project, nodeIds, id = uid()) {
  const [way] = addFeatures(project, [{
    id, category: 'relation_part', geometry: 'line', nodes: [...nodeIds],
    name: '', level: 0, structure: 'ground', style: {}, styleRanges: [],
    label: {}, display: {}, tags: {}, properties: {}, spans: [], routeMembers: [],
    extensions: { ring: true },
  }]);
  return way;
}

/** Append a drawn ring; updateMultipolygon assigns inner/outer by containment. */
export function appendRingWay(project, relationId, points) {
  if (!Array.isArray(points) || points.length < 3) throw Error('边界至少需要三个节点');
  const nodes = points.map((point) => {
    if (point.id && project.nodes?.[point.id]) return point.id;
    const id = uid();
    project.nodes[id] = { x: point.x, y: point.y };
    return id;
  });
  const way = ringWay(project, nodes);
  updateMultipolygon(project, relationId, [way.id]);
  return way;
}

/** Backwards-compatible name for callers that only draw holes. */
export const appendInnerWay = appendRingWay;

export const hasLegacyMultipolygonHoles = (project) =>
  (project?.features || []).some((feature) =>
    legacyHoles(project, feature)?.some((ring) => ring?.length >= 3));

/**
 * Promote every legacy polygon hole to a real inner way. Running this more
 * than once is a no-op after the first pass: the source holes are removed and
 * existing multipolygon relations are reused. Existing relations are not
 * rewritten here, so loading an older file keeps its authored way data.
 */
export function migrateLegacyMultipolygonHoles(project) {
  let migrated = 0;
  for (const feature of [...(project?.features || [])]) {
    if (!legacyHoles(project, feature)?.some((ring) => ring?.length >= 3)) continue;
    if (!closedMember(feature)) continue;
    convertFeatureToMultipolygon(project, feature.id);
    migrated++;
  }
  migrateMultipolygonMemberGeometry(project);
  return migrated;
}

/** Migrate legacy holes stored in a planet atlas without changing node ids. */
export function migratePlanetAtlasMultipolygonHoles(project) {
  const atlas = project?.extensions?.planetAtlas;
  if (!atlas?.features || !atlas?.nodes) return 0;
  const originalIds = new Set(Object.keys(atlas.features));
  const features = Object.values(atlas.features);
  let migrated = 0;
  if (features.some((feature) => feature?.holes?.some((ring) => ring?.length >= 3))) {
    const nodes = Object.fromEntries(Object.entries(atlas.nodes).map(([id, point]) => [id, {
      x: Array.isArray(point) ? point[0] : point.x,
      y: Array.isArray(point) ? point[1] : point.y,
    }]));
    migrated = migrateLegacyMultipolygonHoles({ nodes, features, relations: project.relations || [] });
    for (const feature of features) {
      if (originalIds.has(feature.id)) continue;
      const points = feature.nodes.map((id) => atlas.nodes[id]).filter(Array.isArray);
      if (!points.length) continue;
      feature.geoBounds = {
        west: Math.min(...points.map((point) => point[0])) / 1e8,
        east: Math.max(...points.map((point) => point[0])) / 1e8,
        south: Math.min(...points.map((point) => point[1])) / 1e8,
        north: Math.max(...points.map((point) => point[1])) / 1e8,
      };
      atlas.features[feature.id] = feature;
    }
  }
  migrateMultipolygonMemberGeometry({ features, relations: project.relations || [] });
  return migrated;
}
