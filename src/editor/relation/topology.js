import { relationTypeOf } from '../model/relation-catalog.js';
import { read } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { memberId, memberKey, relationMembers } from '../model/relation-model.js';
import { relationConnectivity } from './tools.js';

const issue = (severity, code, message, extra = {}) => ({ severity, code, message, ...extra });

const wayFeature = (project, id) =>
  (project?.features || []).find(
    (feature) => feature.id === id && (feature.geometry === 'line' || feature.geometry === 'polygon'),
  ) || null;

const isClosed = (nodes) => nodes.length > 2 && nodes[0] === nodes.at(-1);

/**
 * 借鉴 JOSM MultipolygonTest / TurnrestrictionTest / PublicTransportRouteTest
 * 的关系拓扑检查。只报告，不修改数据；调用方决定错误是否阻止保存。
 */
export function relationTopologyIssues(project, relation, { members = null, type = null } = {}) {
  const issues = [];
  const list = members || relationMembers(project, relation);
  const relationType = type || relationTypeOf(relation);
  if (!relationType)
    issues.push(issue('warning', 'missing-type', '关系缺少 type 标签'));
  if (!list.length) {
    issues.push(issue('warning', 'empty-relation', '关系没有任何成员'));
    return issues;
  }

  const wayMembers = list.filter((member) => member?.type === 'way');
  if (relationType === 'multipolygon' || relationType === 'boundary') {
    const report = relationConnectivity(project, relation, { grouped: true });
    if (relationType === 'boundary' && report.wayCount && report.openChains)
      issues.push(issue('warning', 'boundary-open-ring', '行政边界未闭合成环', {
        openChains: report.openChains,
      }));
    if (report.chains > 1 && relationType === 'boundary')
      issues.push(issue('warning', 'boundary-multiple-rings', '行政边界由多个不相连的环组成', {
        chains: report.chains,
      }));

    // 重复线段：同一个节点对在多个成员或同一成员里出现两次，导出后是无意义数据。
    const segments = new Set();
    for (const member of wayMembers) {
      const feature = wayFeature(project, memberId(member));
      if (!feature) continue;
      const nodes = feature.nodes || [];
      for (let i = 1; i < nodes.length; i++) {
        const key = [nodes[i - 1], nodes[i]].sort().join('|');
        if (segments.has(key))
          issues.push(issue('warning', 'relation-duplicate-segment', '关系成员存在重复线段', {
            segment: key,
          }));
        segments.add(key);
      }
    }

    // 端点度数大于 2 表示多个环或分叉在同一节点汇合，JOSM 同样会警告。
    const degree = new Map();
    for (const member of wayMembers) {
      const feature = wayFeature(project, memberId(member));
      if (!feature?.nodes?.length || isClosed(feature.nodes)) continue;
      for (const id of [feature.nodes[0], feature.nodes.at(-1)])
        degree.set(id, (degree.get(id) || 0) + 1);
    }
    if ([...degree.values()].some((count) => count > 2))
      issues.push(issue('warning', 'relation-branching', '关系成员在节点处分叉'));

    // 单个 way 重复访问同一节点通常意味着自交的错误环。
    for (const member of wayMembers) {
      const feature = wayFeature(project, memberId(member));
      const nodes = feature?.nodes || [];
      const seen = new Set();
      for (let i = 0; i < nodes.length; i++) {
        if (i === nodes.length - 1 && nodes[i] === nodes[0]) break;
        if (seen.has(nodes[i])) {
          issues.push(issue('warning', 'relation-way-self-intersection', '关系成员在自身路径上重复经过同一节点', {
            memberIndex: list.indexOf(member),
          }));
          break;
        }
        seen.add(nodes[i]);
      }
    }

    if (relationType === 'boundary') {
      const labels = list.filter((member) => member.role === 'label');
      if (labels.length > 1)
        issues.push(issue('warning', 'boundary-multiple-label', '行政边界有多个 label 成员'));
      if (list.some((member) => member.role === 'label' && member.type !== 'node'))
        issues.push(issue('warning', 'boundary-label-type', 'label 成员必须是节点'));
      if (!read(relation, freeTag('admin_level')))
        issues.push(issue('warning', 'boundary-missing-admin-level', '行政边界缺少 admin_level 标签'));
    }
  }

  if (relationType === 'restriction') {
    const slots = { from: [], via: [], to: [] };
    for (const member of list) if (member.role in slots) slots[member.role].push(member);
    for (const role of ['from', 'via', 'to'])
      if (slots[role].length > 1)
        issues.push(issue('warning', 'restriction-duplicate-slot', `转向限制有多个 ${role} 成员`));
    const from = slots.from[0], via = slots.via[0], to = slots.to[0];
    const sameMember = (a, b) => a && b && memberKey(a) === memberKey(b);
    if (sameMember(from, to) && from?.type === 'way')
      issues.push(issue('warning', 'restriction-from-equals-to', '转向限制的 from 与 to 是同一对象'));
    if (from?.type === 'way' && to?.type === 'way' && via) {
      const fromNodes = wayFeature(project, memberId(from))?.nodes || [];
      const toNodes = wayFeature(project, memberId(to))?.nodes || [];
      if (isClosed(fromNodes) || isClosed(toNodes))
        issues.push(issue('warning', 'restriction-closed-way', '转向限制的 from/to 是闭合环'));
      if (via.type === 'node') {
        const id = memberId(via);
        const connected = fromNodes.includes(id) && toNodes.includes(id);
        if (!connected)
          issues.push(issue('warning', 'restriction-via-not-connected', 'via 节点不在 from 与 to 的共同端点'));
      } else if (via.type === 'way') {
        const viaNodes = wayFeature(project, memberId(via))?.nodes || [];
        const involves = (nodes) => nodes.some((id) => viaNodes.includes(id));
        if (!involves(fromNodes) || !involves(toNodes))
          issues.push(issue('warning', 'restriction-via-not-connected', 'via 线路未连接 from 与 to'));
      }
    }
  }

  if (relationType === 'route' || relationType === 'public_transport') {
    const stops = list.filter((member) =>
      member.type === 'node' &&
      ['stop', 'platform', 'stop_position', 'stop_entry_only', 'stop_exit_only'].includes(member.role || ''));
    if (stops.length > 1) {
      const sequence = [];
      for (const member of wayMembers) {
        const nodes = wayFeature(project, memberId(member))?.nodes || [];
        for (const id of nodes)
          if (sequence.at(-1) !== id) sequence.push(id);
      }
      let previous = -1;
      let offWay = false;
      let outOfOrder = false;
      for (const stop of stops) {
        const at = sequence.indexOf(memberId(stop));
        if (at < 0) {
          offWay = true;
          continue;
        }
        if (at < previous) outOfOrder = true;
        previous = at;
      }
      if (offWay)
        issues.push(issue('warning', 'route-stop-off-way', '线路站点不在任何 way 成员上'));
      if (outOfOrder)
        issues.push(issue('warning', 'route-stop-order', '线路站点顺序与 way 行进方向不一致'));
    }
  }

  return issues;
}

/** 完全相同的关系（类型、标签、成员顺序）通常表示重复导入。 */
export function duplicateRelationIds(project) {
  const signatures = new Map();
  const duplicates = new Set();
  for (const relation of project?.relations || []) {
    if (!relation?.id) continue;
    const signature = JSON.stringify([
      relationTypeOf(relation),
      relation.tags || {},
      relationMembers(project, relation).map(memberKey),
    ]);
    if (signatures.has(signature)) duplicates.add(relation.id);
    else signatures.set(signature, relation.id);
  }
  return duplicates;
}
