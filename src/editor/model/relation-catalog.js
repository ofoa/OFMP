import { osmCategoryFor } from './osm-tags.js';
import { read, osmTagObject } from '../entities/tag-keys.js';
import { freeTag } from './field-schema.js';

/**
 * Relation type and role catalogue.
 *
 * Roles are strings, not a hard enum: OSM data in the wild contains unknown and
 * mixed-case roles, so validation only warns and import must never drop them.
 */
export const ADMIN_RELATION = 'administrative-boundary';

/**
 * Relation layers are presentation-only pseudo categories. They are never
 * written to OSM and never become ordinary features, but layer visibility,
 * locking, opacity and the style editor use the same category-shaped keys.
 */
export const RELATION_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'relation_multipolygon', name: '多面关系', geometry: 'polygon', group: '关系', order: 5 }),
  Object.freeze({ id: 'relation_boundary', name: '行政边界', geometry: 'line', group: '关系', order: 6 }),
  Object.freeze({ id: 'relation_route', name: '线路', geometry: 'line', group: '关系', order: 7 }),
  Object.freeze({ id: 'relation_restriction', name: '转向限制', geometry: 'point', group: '关系', order: 8 }),
  Object.freeze({ id: 'relation_public_transport', name: '站点组', geometry: 'point', group: '关系', order: 9 }),
  Object.freeze({ id: 'relation_associatedStreet', name: '地址关联', geometry: 'line', group: '关系', order: 10 }),
]);

const CATEGORY_BY_TYPE = new Map([
  ['multipolygon', 'relation_multipolygon'],
  ['boundary', 'relation_boundary'],
  [ADMIN_RELATION, 'relation_boundary'],
  ['route', 'relation_route'],
  ['route_master', 'relation_route'],
  ['restriction', 'relation_restriction'],
  ['public_transport', 'relation_public_transport'],
  ['associatedStreet', 'relation_associatedStreet'],
]);

export const relationCategoryOf = (type) =>
  CATEGORY_BY_TYPE.get(type) || (type ? `relation_${type}` : 'relation_boundary');

export const RELATION_DEFAULT_STYLES = Object.freeze({
  relation_multipolygon: Object.freeze({ color: '#d67718' }),
  relation_boundary: Object.freeze({ color: '#8a5a8f', dashLength: 8, dashGap: 4, widthPx: 2 }),
  relation_route: Object.freeze({ color: '#d9480f', widthPx: 3 }),
  relation_restriction: Object.freeze({ color: '#c92a2a', iconSizePx: 18 }),
});

export const RELATION_ROLES = Object.freeze({
  multipolygon: Object.freeze(['outer', 'inner', '']),
  boundary: Object.freeze(['outer', 'inner', 'admin_centre', 'label', 'subarea', '']),
  route: Object.freeze([
    '', 'stop', 'platform', 'forward', 'backward', 'stop_entry_only', 'stop_exit_only',
  ]),
  restriction: Object.freeze(['from', 'via', 'to']),
  public_transport: Object.freeze(['stop', 'platform', 'stop_area', 'stop_position', 'entrance', '']),
});

export const MEMBER_TYPES = Object.freeze(['node', 'way', 'relation']);

/**
 * Effective relation type.
 *
 * Legacy administrative records are `type` + `a`/`b` driven and every existing
 * administrative/planet subsystem identifies them that way. If such a record
 * also carries a conflicting `tags.type`, the legacy identity wins so editing
 * and validation cannot disagree (locked members but multipolygon rules).
 * `validateRelation()` reports the conflict so the data can be corrected.
 */
export const relationTypeOf = (relation) => {
  if (
    relation?.type === ADMIN_RELATION &&
    (relation.a !== undefined || relation.b !== undefined)
  )
    return ADMIN_RELATION;
  return read(relation, freeTag('type')) || relation?.type || null;
};

/**
 * MultiPolygon 关系的面积语义来自关系自身的 tag（OSM 常把 natural/landuse
 * 放在关系上，成员 way 不带标签）。命中内置面图层时返回该图层 id，用于填充
 * 和着色；没有明确语义时返回 null，保持关系默认样式。
 */
export function relationAreaCategory(relation) {
  if (relationTypeOf(relation) !== 'multipolygon') return null;
  if (relation.category && relation.category !== 'multipolygon' &&
      !String(relation.category).startsWith('relation_')) return relation.category;
  const category = osmCategoryFor(osmTagObject(relation.tags), 'polygon');
  return category === 'custom_polygon' ? null : category;
}

export function relationRolesFor(type) {
  return RELATION_ROLES[type] || null;
}
