import { createEntityIndex } from '../entities/index.js';
import { read } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { RELATION_ROLES, relationTypeOf } from '../model/relation-catalog.js';
import { memberId, memberKey, relationMembers } from '../model/relation-model.js';
import { buildRelationIndex, relationCycles } from './index.js';
import { relationConnectivity } from './tools.js';
import { duplicateRelationIds, relationTopologyIssues } from './topology.js';

const issue = (severity, code, message, extra = {}) => ({ severity, code, message, ...extra });

/**
 * Typed validation for one relation. It only reports; callers decide whether an
 * issue blocks an edit or is an import warning.
 */
export function validateRelation(project, relation, { index, entityIndex, cycles } = {}) {
  const issues = [];
  if (!relation?.id) return [issue('error', 'missing-relation-id', '关系缺少 id')];

  const type = relationTypeOf(relation);
  const tagType = read(relation, freeTag('type'));
  if (relation.type && tagType && relation.type !== tagType)
    issues.push(issue(
      'warning',
      'conflicting-type',
      `关系 type=${relation.type} 与 tags.type=${tagType} 不一致`,
    ));
  const members = relationMembers(project, relation);
  const entities = entityIndex || createEntityIndex(project);
  const roles = type ? RELATION_ROLES[type] : null;
  const seen = new Set();

  members.forEach((member, memberIndex) => {
    const key = memberKey(member);
    if (seen.has(key))
      issues.push(issue('warning', 'duplicate-member', '关系包含重复成员', { memberIndex }));
    seen.add(key);

    if (!entities.has(member.type, memberId(member)))
      issues.push(issue('warning', 'missing-member', '关系成员不存在', { memberIndex, member }));
    if (member.type === 'relation' && memberId(member) === relation.id)
      issues.push(issue('error', 'self-member', '关系不能包含自身', { memberIndex }));
    if (roles && !roles.includes(member.role ?? ''))
      issues.push(issue('warning', 'unknown-role', '未知成员角色：' + member.role, { memberIndex }));
  });

  if (type === 'multipolygon' && !members.some((member) => !member.role || member.role === 'outer'))
    issues.push(issue('warning', 'no-outer', '多面关系缺少 outer 成员'));
  if (type === 'multipolygon') {
    const report = relationConnectivity(project, relation);
    if (report.wayCount && report.openChains)
      issues.push(issue('warning', 'multipolygon-open-ring', '多面关系的 way 未能闭合成环', {
        openChains: report.openChains,
      }));
  }

  if (type === 'restriction') {
    const slots = { from: null, via: null, to: null };
    for (const member of members) if (member.role in slots && !slots[member.role]) slots[member.role] = member;
    for (const role of ['from', 'via', 'to'])
      if (!slots[role])
        issues.push(issue('warning', 'restriction-missing-slot', `转向限制缺少 ${role} 成员`));
    if (slots.via && slots.via.type !== 'node')
      issues.push(issue('warning', 'restriction-wrong-type', 'via 必须是节点'));
    for (const role of ['from', 'to'])
      if (slots[role] && slots[role].type !== 'way')
        issues.push(issue('warning', 'restriction-wrong-type', `${role} 必须是线`));
  }

  if (type === 'route' && !members.some((member) => member.type === 'way'))
    issues.push(issue('warning', 'route-no-way', '线路关系没有 way 成员'));
  if (type === 'route') {
    const report = relationConnectivity(project, relation, { grouped: false });
    if (report.chains > 1 || report.orderBreaks)
      issues.push(issue('warning', 'route-broken-chain', '线路的 way 未按连接顺序排列', {
        chains: report.chains,
        orderBreaks: report.orderBreaks,
      }));
  }

  const relationIndex = index || buildRelationIndex(project);
  const foundCycles = cycles || relationCycles(project, relationIndex);
  if (foundCycles.some((cycle) => cycle.includes(relation.id)))
    issues.push(issue('error', 'relation-cycle', '关系成员形成环'));

  issues.push(...relationTopologyIssues(project, relation, { members, type }));

  return issues;
}

export function validateRelations(project) {
  const index = buildRelationIndex(project);
  const entityIndex = createEntityIndex(project);
  const cycles = relationCycles(project, index);
  const duplicates = duplicateRelationIds(project);
  const byId = new Map();
  const issues = [];
  for (const relation of project?.relations || []) {
    if (!relation?.id) continue;
    if (byId.has(relation.id)) issues.push({ relationId: relation.id, ...issue('error', 'duplicate-relation-id', '关系 id 重复') });
    byId.set(relation.id, relation);
    if (duplicates.has(relation.id))
      issues.push({ relationId: relation.id, ...issue('warning', 'duplicate-relation', '存在完全相同的关系') });
    for (const item of validateRelation(project, relation, { index, entityIndex, cycles }))
      issues.push({ relationId: relation.id, ...item });
  }
  return issues;
}
