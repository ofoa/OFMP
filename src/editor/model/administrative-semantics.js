import { BASE_CATEGORIES, LABEL_TYPES, isTextFeature } from './catalog.js';
import { projectCategory } from './project-catalog.js';
import { ADMIN_RELATION, relationTypeOf } from './relation-catalog.js';
import { memberId } from './relation-model.js';
import { read, readView, osmTagMap, osmTagObject, replaceOsmTags } from '../entities/tag-keys.js';
import { freeTag } from './field-schema.js';

export { ADMIN_RELATION };
export const ADMIN_LEVELS = Object.freeze(
  Array.from({ length: 10 }, (_, i) => [
    String(i + 1),
    `行政${i + 1}级（admin${i + 1}）${{ 2: ' · 国家', 4: ' · 省 / 州', 6: ' · 市 / 县', 8: ' · 地方' }[i + 1] || ''}`,
  ]),
);
const DEFAULT_LEVELS = Object.freeze(Object.fromEntries(LABEL_TYPES.map((type) => [type.id, type.adminLevel])));
const records = new Map(BASE_CATEGORIES.map((c) => [c.id, c]));
const record = (f, p) => records.get(f?.category) || projectCategory(f?.category, p);
export const isAdministrativePlace = (f, p) =>
  !!f && f.geometry === 'point' && (isTextFeature(f) || record(f, p)?.type === 'text') && !f.extensions?.svgSource;
/** 行政关系成员可以是边界线，也可以是被复用的河流、道路等线状要素。 */
export const isBoundaryGeometry = (f) =>
  !!f && (f.geometry === 'line' || f.geometry === 'polygon');
export const isAdministrativeBoundary = (f, p) =>
  isBoundaryGeometry(f) &&
  (record(f, p)?.osm?.boundary === 'administrative' || f.category === 'boundary');
export function adminLevel(f, p) {
  const c = record(f, p);
  if (f?.geometry === 'line' && c?.osm?.boundary === 'administrative' && c.osm.admin_level) return +c.osm.admin_level;
  const authored =
    readView(f, { kind: 'properties', key: 'admin_level' }) ?? read(f, freeTag('admin_level'));
  if (authored !== '' && Number.isInteger(Number(authored)) && +authored >= 1 && +authored <= 10) return +authored;
  if (c?.osm?.admin_level) return +c.osm.admin_level;
  return DEFAULT_LEVELS[readView(f, { kind: 'properties', key: 'place' }) || f?.category?.replace(/^label_/, '')] || 10;
}
export function boundaryCategory(level) {
  return BASE_CATEGORIES.find((c) => c.osm?.boundary === 'administrative' && +c.osm.admin_level === +level)?.id;
}

/**
 * 行政关系在 v6 迁移后统一为标准 `type=boundary` + `boundary=administrative`，
 * 编辑器与地名的关联存在 `extensions.administrative.placeId`。旧文件的
 * `{type: 'administrative-boundary', a, b}` 仍然可以读取（a 即 placeId）。
 */
export const isLegacyAdministrativeRelation = (relation) =>
  relation?.type === ADMIN_RELATION && (relation.a !== undefined || relation.b !== undefined);

export const administrativePlaceId = (relation) => {
  const owned = relation?.extensions?.administrative?.placeId;
  if (typeof owned === 'string' && owned) return owned;
  return typeof relation?.a === 'string' ? relation.a : null;
};

/** All node members highlighted with an administrative relation. */
export function administrativePlaceMembers(p, relation) {
  const features = p?.features || [];
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const byNode = new Map();
  for (const feature of features)
    if (feature.geometry === 'point' && feature.nodes?.[0] && !byNode.has(feature.nodes[0]))
      byNode.set(feature.nodes[0], feature);
  const result = [], seen = new Set();
  const add = (nodeId, feature = null, role = '') => {
    if (!nodeId || seen.has(nodeId) || !p?.nodes?.[nodeId]) return;
    seen.add(nodeId);
    result.push({ nodeId, feature: feature || byNode.get(nodeId) || null, role });
  };
  const owner = byId.get(administrativePlaceId(relation));
  if (owner?.nodes?.[0]) add(owner.nodes[0], owner, 'label');
  for (const member of relation?.members || []) {
    if (member?.type !== 'node') continue;
    const nodeId = memberId(member);
    add(nodeId, byNode.get(nodeId), member.role || '');
  }
  return result;
}

export const isAdministrativeRelation = (relation) => {
  if (!relation) return false;
  // Records written by the editor carry the owning place explicitly; older
  // files may have lost or never had the boundary=administrative tag.
  if (relation.extensions?.administrative?.placeId) return true;
  if (isLegacyAdministrativeRelation(relation)) return true;
  return relationTypeOf(relation) === 'boundary' && read(relation, freeTag('boundary')) === 'administrative';
};

/** 关系成员中的边界线 id；旧记录只有单个 `b`。 */
export function administrativeBoundaryIds(relation) {
  if (isLegacyAdministrativeRelation(relation)) return relation.b ? [relation.b] : [];
  return (relation.members || [])
    .filter((member) => member?.type === 'way' && (!member.role || member.role === 'outer'))
    .map((member) => memberId(member));
}

export function administrativeRelationsForPlace(p, placeId) {
  if (!placeId) return [];
  const place = placeFeature(p, placeId);
  const placeNodes = new Set(place?.nodes || []);
  return (p?.relations || []).filter((relation) => {
    if (!isAdministrativeRelation(relation)) return false;
    if (administrativePlaceId(relation) === placeId) return true;
    // Older files can keep a stale place id while their label/admin_centre
    // member still points at the selected place. Count that relation too.
    return (relation.members || []).some(
      (member) =>
        member?.type === 'node' &&
        placeNodes.has(memberId(member)) &&
        ['label', 'admin_centre'].includes(member.role || ''),
    );
  });
}

export function administrativeBoundaryIdsForPlace(p, placeId) {
  const ids = new Set();
  for (const relation of administrativeRelationsForPlace(p, placeId))
    for (const id of administrativeBoundaryIds(relation)) ids.add(id);
  return [...ids];
}

export function adminRelationOf(p, place) {
  return administrativeRelationsForPlace(p, place?.id)[0] || null;
}

const placeFeature = (p, id) =>
  (p?.features || []).find((feature) => feature.id === id) ||
  p?.extensions?.planetAtlas?.features?.[id] ||
  null;

function adminRelationTags(place, p) {
  const level = place ? adminLevel(place, p) : 8;
  const name = place?.name || read(place, freeTag('name')) || '';
  return {
    type: 'boundary',
    boundary: 'administrative',
    admin_level: String(level),
    ...(name ? { name } : {}),
  };
}

const sameTags = (a, b) =>
  Object.keys(b).every((key) => (osmTagMap(a).get(key) ?? '') === b[key]);

/** 地名改名或改级别后，把标签同步到它唯一的行政关系上。 */
export function syncAdministrativeRelationTags(p, place) {
  const relations = administrativeRelationsForPlace(p, place?.id);
  if (!relations.length) return false;
  const desired = adminRelationTags(place, p);
  let changed = false;
  for (const relation of relations) {
    if (sameTags(relation.tags, desired)) continue;
    const index = p.relations.indexOf(relation);
    if (index < 0) continue;
    p.relations[index] = {
      ...relation,
      tags: replaceOsmTags({}, { ...osmTagObject(relation.tags), ...desired }),
    };
    changed = true;
  }
  return changed;
}

/**
 * 把旧文件的 `{a, b}` 行政关系迁移成每个地名一条标准 boundary 关系。
 * 只有第一条旧关系保留 id/oid，避免把同一条服务器关系写两次。
 */
export function migrateAdministrativeRelations(p) {
  const relations = p?.relations;
  if (!Array.isArray(relations)) return [];
  const legacy = relations.filter(isLegacyAdministrativeRelation);
  if (!legacy.length) return [];
  const groups = new Map();
  for (const relation of legacy) {
    if (!relation.a) continue;
    if (!groups.has(relation.a)) groups.set(relation.a, []);
    groups.get(relation.a).push(relation);
  }
  const remaining = relations.filter((relation) => !isLegacyAdministrativeRelation(relation));
  const migrated = [];
  for (const [placeId, list] of groups) {
    const place = placeFeature(p, placeId);
    // 地名已经删除时，旧关系没有可关联的对象，直接丢弃。
    if (!place) continue;
    const first = list[0];
    const oidSource = list.find((relation) => Number.isFinite(relation.oid) && relation.oid > 0) ||
      list.find((relation) => Number.isFinite(relation.oid));
    const boundaryIds = [...new Set(list.map((relation) => relation.b).filter(Boolean))];
    const members = [];
    const labelNode = place?.nodes?.[0];
    if (labelNode) members.push({ type: 'node', ref: labelNode, role: 'label' });
    for (const id of boundaryIds) members.push({ type: 'way', ref: id, role: 'outer' });
    const relation = {
      id: first.id,
      type: 'boundary',
      tags: replaceOsmTags({}, { ...osmTagObject(first.tags), ...adminRelationTags(place, p) }),
      members,
      extensions: {
        ...(first.extensions ? structuredClone(first.extensions) : {}),
        administrative: { placeId },
      },
    };
    if (oidSource?.oid !== undefined) relation.oid = oidSource.oid;
    if (oidSource?.osm) relation.osm = structuredClone(oidSource.osm);
    remaining.push(relation);
    migrated.push(relation);
  }
  p.relations = remaining;
  return migrated;
}

export function adminBoundaries(p, place) {
  const ids = new Set(administrativeBoundaryIdsForPlace(p, place?.id));
  if (!ids.size) return [];
  // 成员可能复用水系/道路等既有线；关系成员资格比图层分类更可信。
  return p.features.filter((f) => ids.has(f.id) && isBoundaryGeometry(f));
}

const boundaryMembers = (ids, role = 'outer') =>
  ids.map((id) => ({ type: 'way', ref: id, role }));

/**
 * 设置/取消地名与一条边界线的关联。整个地名只维护一条关系，成员为
 * label 节点 + 所有 outer 边界。关系对象按替换方式更新，保证行政工具的
 * 暂存撤销仍然按数组快照工作。
 */
export function setAdminRelation(p, place, boundary, enabled = true) {
  if (!isAdministrativePlace(place, p) || !isBoundaryGeometry(boundary)) throw Error('请选择地名和行政边界');
  const current = administrativeRelationsForPlace(p, place.id);
  const legacy = current.filter(isLegacyAdministrativeRelation);
  const owned = current.filter((relation) => !isLegacyAdministrativeRelation(relation));
  const ids = new Set();
  for (const relation of current) for (const id of administrativeBoundaryIds(relation)) ids.add(id);
  if (enabled) ids.add(boundary.id);
  else ids.delete(boundary.id);
  const base = owned[0] || legacy[0];
  if (!ids.size) {
    // 取消最后一条边界后不再保留空关系；旧记录一并移除。
    if (current.length) p.relations = p.relations.filter((relation) => !current.includes(relation));
    return;
  }
  const members = [];
  const labelNode = place.nodes?.[0];
  if (labelNode) members.push({ type: 'node', ref: labelNode, role: 'label' });
  members.push(...boundaryMembers([...ids]));
  const next = {
    ...(base ? structuredClone(base) : { id: crypto.randomUUID() }),
    type: 'boundary',
    tags: replaceOsmTags({}, { ...osmTagObject(base?.tags), ...adminRelationTags(place, p) }),
    members,
    extensions: {
      ...(base?.extensions ? structuredClone(base.extensions) : {}),
      administrative: { placeId: place.id },
    },
  };
  delete next.a;
  delete next.b;
  const existing = owned[0];
  if (existing) p.relations[p.relations.indexOf(existing)] = next;
  else p.relations.push(next);
  if (legacy.length) p.relations = p.relations.filter((relation) => !legacy.includes(relation));
}

/**
 * 删除对象后维护行政关系：地名删除则整条关系删除，边界删除只移除对应成员。
 */
export function pruneAdministrativeRelations(p, removedIds) {
  const removed = removedIds instanceof Set ? removedIds : new Set(removedIds || []);
  return (p.relations || []).flatMap((relation) => {
    if (!isAdministrativeRelation(relation)) return [relation];
    if (isLegacyAdministrativeRelation(relation))
      return !removed.has(relation.a) && !removed.has(relation.b) ? [relation] : [];
    const placeId = administrativePlaceId(relation);
    if (placeId && removed.has(placeId)) return [];
    const members = (relation.members || []).filter((member) => !removed.has(memberId(member)));
    if (!members.some((member) => member.type === 'way')) return [];
    return members.length === relation.members?.length ? [relation] : [{ ...relation, members }];
  });
}

const uniqueMembers = (members) => {
  const seen = new Set();
  return members.filter((member) => {
    const key = `${member.type}:${memberId(member)}:${member.role || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** 两条边界线合并时，把关系成员里的旧 id 换成保留的那条。 */
export function remapAdministrativeBoundaryMember(p, fromId, toId) {
  if (!fromId || !toId || fromId === toId) return;
  for (const relation of [...(p.relations || [])]) {
    if (!isAdministrativeRelation(relation)) continue;
    if (isLegacyAdministrativeRelation(relation)) {
      if (relation.b === fromId) relation.b = toId;
      continue;
    }
    const members = relation.members || [];
    if (!members.some((member) => member.type === 'way' && memberId(member) === fromId)) continue;
    const mapped = members.map((member) =>
      member.type === 'way' && memberId(member) === fromId ? { ...member, ref: toId } : member);
    p.relations[p.relations.indexOf(relation)] = { ...relation, members: uniqueMembers(mapped) };
  }
}

/**
 * 边界线被切分后，把行政关系里的旧成员替换成所有新片段，保留其余成员顺序。
 * 旧格式关系走原来的“每个片段一条关系”，迁移后只会命中第一种分支。
 */
export function inheritAdministrativeRelations(p, original, parts) {
  const partIds = parts.map((part) => part.id).filter(Boolean);
  const ids = [...new Set([original, ...partIds].filter(Boolean))];
  if (!ids.length) return;
  for (const relation of [...(p.relations || [])]) {
    if (!isAdministrativeRelation(relation)) continue;
    if (isLegacyAdministrativeRelation(relation)) {
      if (relation.b !== original) continue;
      const rest = partIds.filter((id) => id !== original);
      if (!rest.length) continue;
      relation.b = rest[0];
      for (const id of rest.slice(1))
        p.relations.push({ ...structuredClone(relation), id: crypto.randomUUID(), b: id });
      continue;
    }
    const members = relation.members || [];
    const index = members.findIndex((member) => member.type === 'way' && memberId(member) === original);
    if (index < 0) continue;
    const role = members[index].role || 'outer';
    const replaced = [
      ...members.slice(0, index),
      ...boundaryMembers(ids, role),
      ...members.slice(index + 1),
    ];
    p.relations[p.relations.indexOf(relation)] = { ...relation, members: replaced };
  }
}
