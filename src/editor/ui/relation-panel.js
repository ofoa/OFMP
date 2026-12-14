import { esc } from '../render/render.js';
import { showFloatingDialog } from './floating-dialog.js';
import { showMenu } from './menus.js';
import { RELATION_ROLES, relationAreaCategory, relationTypeOf } from '../model/relation-catalog.js';
import { categorySemantics, propertyFields } from '../model/properties.js';
import { renderTagEditor } from './tag-editor.js';
import {
  featureAsMember,
  isLegacyAdminRelation,
  memberId,
  memberKey,
  relationMembers,
} from '../model/relation-model.js';
import { read, osmTagObject, osmTagEntries } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import {
  addMembers,
  changeMemberRole,
  createRelation,
  deleteRelation,
  removeMembers,
  reorderMembers,
  reverseMembers,
  setRelationTags,
} from '../relation/commands.js';
import { projectCategories } from '../model/model.js';
import { orderedGroups, groupName } from './layer-groups.js';
import { orderedLayers } from './layer-picker.js';
import { createEntityIndex } from '../entities/index.js';
import { buildRelationIndex, relationCycles } from '../relation/index.js';
import { orderMembersByConnectivity, setRestrictionSlots } from '../relation/tools.js';
import { validateRelation } from '../relation/validate.js';
import { relationLocked } from '../render/relation.js';
import {
  featureKind,
  geometryKind,
  relationKind,
  relationTypeLabel,
  relationTypeColor,
  RELATION_KIND_LABELS,
} from '../model/entity-kind.js';

const CREATE_TYPES = [
  'multipolygon', 'boundary', 'route', 'restriction', 'public_transport', 'associatedStreet',
];

const typeLabel = relationTypeLabel;
const shortId = (id) => String(id || '').slice(0, 8);
const featureOf = (project, id) => (project?.features || []).find((feature) => feature.id === id) || null;

/** All descendants of a relation, used to keep "add to relation" acyclic. */
function descendantRelations(index, id, found = new Set()) {
  for (const child of index.childrenOf(id)) {
    if (found.has(child)) continue;
    found.add(child);
    descendantRelations(index, child, found);
  }
  return found;
}

/** Polygon layers a composite face can adopt as its area identity. */
function polygonLayerChoices(project) {
  return orderedGroups(projectCategories(project))
    .flatMap((group) => orderedLayers(project, group))
    .filter((item) => item.geometry === 'polygon' && !item.legacy && !item.internal);
}

const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Remove per-relation style keys that only mirror the old layer style. Keys the
 * author changed keep their value and stay an explicit override.
 */
function stripInheritedStyle(style, inherited) {
  if (!style || !inherited) return;
  for (const key of Object.keys(style))
    if (sameValue(style[key], inherited[key])) delete style[key];
}

/**
 * Move a composite face to another polygon layer. Tags, domain fields and the
 * per-relation render override are updated atomically: fixed classification
 * tags of the old layer are removed only when they still carry the old fixed
 * value, so free tags written by the author survive the switch.
 */
function setAreaCategory(project, relation, categoryId) {
  const live = (project.relations || []).find((item) => item.id === relation.id);
  if (!live) return;
  const oldId = relationAreaCategory(live);
  const oldSemantics = oldId ? categorySemantics(oldId) : {};
  const nextSemantics = categoryId ? categorySemantics(categoryId) : {};
  const tags = { ...osmTagObject(live.tags) };
  for (const [key, value] of Object.entries(oldSemantics))
    if (tags[key] === value && nextSemantics[key] !== value) delete tags[key];
  for (const [key, value] of Object.entries(nextSemantics)) tags[key] = value;
  setRelationTags(project, live.id, tags);
  live.category = categoryId || 'multipolygon';

  // Domain values are a second copy of the same classification. Leaving the
  // old layer's fixed fields behind made the saved file disagree with its tags.
  if (live.properties && typeof live.properties === 'object')
    for (const [key, value] of Object.entries(oldSemantics))
      if (sameValue(live.properties[key], value) && nextSemantics[key] !== value)
        delete live.properties[key];

  // A stored relation style overrides the layer style. Drop the keys that were
  // copied from the old layer so the new layer becomes visible; explicit author
  // overrides differ from the old layer style and are preserved.
  const inherited = oldId ? project?.styles?.[oldId] : null;
  stripInheritedStyle(live.style, inherited);
  const stored = project?.render?.entities?.[`osm:relation:${live.id}`];
  stripInheritedStyle(stored?.style, inherited);
  const meta = project?.domain?.osmMeta?.[`osm:relation:${live.id}`];
  if (meta) {
    meta.category = live.category;
    meta.properties = live.properties;
  }
}

function memberLabel(project, member) {
  const id = memberId(member);
  if (member.type === 'node') {
    const feature = (project?.features || []).find(
      (item) => item.geometry === 'point' && item.nodes?.[0] === id,
    );
    return feature?.name || read(feature, freeTag('name')) || `节点 ${shortId(id)}`;
  }
  if (member.type === 'way') {
    const feature = featureOf(project, id);
    return feature?.name || read(feature, freeTag('name')) || `线 ${shortId(id)}`;
  }
  if (member.type === 'relation') {
    const relation = (project?.relations || []).find((item) => item.id === id);
    return relation?.name || (relation && typeLabel(relationTypeOf(relation))) || `关系 ${shortId(id)}`;
  }
  return shortId(id);
}

function memberFeatureIds(project, members) {
  const ids = [];
  for (const member of members) {
    const id = memberId(member);
    if (member.type === 'node') {
      const feature = (project?.features || []).find(
        (item) => item.geometry === 'point' && item.nodes?.[0] === id,
      );
      if (feature) ids.push(feature.id);
    } else if (member.type === 'way') {
      if (featureOf(project, id)) ids.push(id);
    }
  }
  return ids;
}

function roleOptions(type, current) {
  const roles = RELATION_ROLES[type] ? [...RELATION_ROLES[type]] : [''];
  if (!roles.includes(current || '')) roles.push(current || '');
  return roles
    .map((role) => `<option value="${esc(role)}" ${role === (current || '') ? 'selected' : ''}>${esc(role || '（无）')}</option>`)
    .join('');
}

function issueMarkup(issues) {
  if (!issues.length) return '<p class="relation-ok">没有发现问题</p>';
  return `<ul class="relation-issues">${issues.map((issue) =>
    `<li class="${issue.severity}">${esc(issue.message)}</li>`).join('')}</ul>`;
}

function tagsMarkup(relation, legacy) {
  const tags = osmTagObject(relation.tags);
  const type = relationTypeOf(relation) || relation.type || 'multipolygon';
  // The relation type is the classification tag. It is owned by the relation
  // kind, pinned first, and cannot be renamed or removed here.
  const locked = `<div class="relation-tag-row tag-locked" title="由关系类型决定">
      <input data-tag-key value="type" disabled>
      <span>=</span>
      <input data-tag-value value="${esc(type)}" disabled>
    </div>`;
  const rows = Object.entries(tags).filter(([key]) => key !== 'type').map(([key, value]) => `
    <div class="relation-tag-row">
      <input data-tag-key value="${esc(key)}" ${legacy ? 'disabled' : ''}>
      <span>=</span>
      <input data-tag-value value="${esc(String(value))}" ${legacy ? 'disabled' : ''}>
      ${legacy ? '' : '<button type="button" data-tag-remove title="删除标签">×</button>'}
    </div>`).join('');
  return `<div class="relation-section"><h3>标签</h3><div class="relation-tags">${locked}${rows}</div>
    ${legacy ? '' : '<div class="tag-list-actions"><button type="button" data-tag-add title="添加标签" aria-label="添加标签">添加标签 +</button></div>'}</div>`;
}

function membersMarkup(project, relation, members, legacy, type, locked = false) {
  const readOnly = legacy || locked;
  const rows = members.map((member, index) => {
    const missing = member.type === 'relation'
      ? !(project?.relations || []).some((item) => item.id === memberId(member))
      : member.type === 'way'
        ? !featureOf(project, memberId(member))
        : !project?.nodes?.[memberId(member)];
    return `<tr class="${missing ? 'missing' : ''}">
      <td>${index + 1}</td>
      <td>${esc(member.type)}</td>
      <td>${esc(memberLabel(project, member))}</td>
      <td>${readOnly
        ? esc(member.role || '')
        : `<select data-member-role="${index}">${roleOptions(type, member.role)}</select>`}</td>
      <td class="relation-member-actions">${readOnly ? '' : `
        <button type="button" data-member-up="${index}" title="上移">↑</button>
        <button type="button" data-member-down="${index}" title="下移">↓</button>
        <button type="button" data-member-remove="${index}" title="移除">×</button>`}</td>
    </tr>`;
  }).join('');
  return `<div class="relation-section"><h3>成员（${members.length}）</h3>
    <div class="relation-member-toolbar">
      ${readOnly ? '' : '<button type="button" data-add-selection>添加选择</button>'}
      <button type="button" data-select-members>选择全部成员</button>
      <button type="button" data-zoom-relation>缩放到关系</button>
      ${readOnly ? '' : '<button type="button" data-reverse-members>反转顺序</button>'}
      ${readOnly ? '' : '<button type="button" data-sort-connectivity>按连接性排序</button>'}
      ${readOnly || type !== 'restriction' ? '' : '<button type="button" data-restriction-slots>按选择填入 from/via/to</button>'}
    </div>
    <table class="relation-members"><thead><tr>
      <th>#</th><th>类型</th><th>对象</th><th>角色</th><th></th>
    </tr></thead><tbody>${rows || '<tr><td colspan="5">暂无成员</td></tr>'}</tbody></table>
  </div>`;
}

function parentsMarkup(project, relation) {
  const parents = [...buildRelationIndex(project).parentsOf(relation.id)];
  if (!parents.length) return '';
  return `<div class="relation-section"><h3>父关系</h3>
    <div class="relation-parents">${parents.map((id) => {
      const parent = (project?.relations || []).find((item) => item.id === id);
      return `<button type="button" data-parent-relation="${esc(id)}">${esc(
        parent?.name || typeLabel(parent && relationTypeOf(parent)),
      )}</button>`;
    }).join('')}</div></div>`;
}

const rowPill = (label, color) =>
  `<span class="relation-row-pill" style="--relation-color:${esc(color)}">${esc(label)}</span>`;
/** A member row pill always describes that member's own entity kind. */
function memberPill(project, member) {
  if (member.type === 'relation') {
    const relation = (project?.relations || []).find((item) => item.id === memberId(member));
    return relationKind(relation && relationTypeOf(relation));
  }
  const id = memberId(member);
  const feature = member.type === 'way'
    ? featureOf(project, id)
    : (project?.features || []).find((item) => item.geometry === 'point' && item.nodes?.[0] === id);
  return feature
    ? featureKind(feature)
    : geometryKind(member.type === 'node' ? 'point' : 'line');
}

/** Inspector member rows: every member is a jump target. */
function inspectorMembersMarkup(project, members) {
  const rows = members.map((member, index) => {
    const pill = memberPill(project, member);
    return `<li>
      ${rowPill(pill.label, pill.color)}
      <span class="relation-member-name">${esc(memberLabel(project, member))}${member.role ? ` · ${esc(member.role)}` : ''}</span>
      <button type="button" data-inspector-member="${index}" title="转到" aria-label="转到 ${esc(memberLabel(project, member))}">></button>
    </li>`;
  }).join('');
  return `<details class="property-section relation-member-section" open>
    <summary>成员（${members.length}）</summary>
    <ul class="relation-member-list">${rows || '<li class="relation-empty">暂无成员</li>'}</ul>
  </details>`;
}

/** Inspector parent rows use each parent relation's own type pill. */
function inspectorParentsMarkup(project, relation, { readOnly = false } = {}) {
  const parents = [...buildRelationIndex(project).parentsOf(relation.id)];
  const rows = parents.map((id) => {
    const parent = (project?.relations || []).find((item) => item.id === id);
    const pill = relationKind(parent && relationTypeOf(parent));
    const name = parent?.name || pill.label;
    return `<li>
      ${rowPill(pill.label, pill.color)}
      <span class="relation-member-name">${esc(name)}</span>
      <button type="button" data-inspector-parent="${esc(id)}" title="转到" aria-label="转到 ${esc(name)}">></button>
    </li>`;
  }).join('');
  return `<details class="property-section relation-parents-section" open>
    <summary>父对象</summary>
    <ul class="relation-parent-list">${rows || '<li class="relation-empty">暂无父对象</li>'}</ul>
    ${readOnly ? '' : '<div class="add-to-relation"><button type="button" data-inspector-add-parent>添加到关系…</button></div>'}
  </details>`;
}

function editorMarkup(project, relation) {
  if (!relation) return '<p class="relation-empty">还没有关系。选择对象后点击“新建”。</p>';
  const type = relationTypeOf(relation);
  const legacy = isLegacyAdminRelation(relation);
  const locked = relationLocked(project, relation);
  const readOnly = legacy || locked;
  const members = relationMembers(project, relation);
  const issues = validateRelation(project, relation);
  return `<div class="relation-editor-head">
      <span class="relation-type-badge" style="--relation-color:${esc(relationTypeColor(type))}">${esc(typeLabel(type))}</span>
      <label>名称<input data-relation-name value="${esc(relation.name || '')}" placeholder="未命名" ${locked ? 'disabled' : ''}></label>
      <button type="button" data-delete-relation ${locked ? 'disabled' : ''}>删除关系</button>
    </div>
    ${legacy ? '<p class="relation-note">旧行政关系由行政工具维护，成员由地名和边界派生，不能直接编辑。</p>' : ''}
    ${locked ? '<p class="relation-note">该关系所在图层已锁定，只能查看。</p>' : ''}
    ${tagsMarkup(relation, readOnly)}
    ${membersMarkup(project, relation, members, legacy, type, locked)}
    <div class="relation-section"><h3>校验</h3>${issueMarkup(issues)}</div>
    ${parentsMarkup(project, relation)}`;
}

function listMarkup(project, relations, currentId, query) {
  const match = (relation) => {
    if (!query) return true;
    const type = relationTypeOf(relation);
    const text = [
      relation.name, type, typeLabel(type), read(relation, freeTag('name')), read(relation, freeTag('ref')),
    ].filter(Boolean).join(' ').toLowerCase();
    return text.includes(query.toLowerCase());
  };
  let index = null, entityIndex = null, cycles = null;
  const rows = relations.filter(match).map((relation) => {
    const type = relationTypeOf(relation);
    const members = relationMembers(project, relation);
    let issues = [];
    try {
      index ??= buildRelationIndex(project);
      entityIndex ??= createEntityIndex(project);
      cycles ??= relationCycles(project, index);
      issues = validateRelation(project, relation, { index, entityIndex, cycles });
    } catch {
      issues = [];
    }
    const errors = issues.filter((issue) => issue.severity === 'error').length;
    return `<button type="button" class="relation-row ${relation.id === currentId ? 'active' : ''}" data-relation-row="${esc(relation.id)}">
      <span class="relation-type-dot" style="--relation-color:${esc(relationTypeColor(type))}"></span>
      <strong>${esc(relation.name || read(relation, freeTag('name')) || read(relation, freeTag('ref')) || typeLabel(type))}</strong>
      <span class="relation-row-meta">${members.length} 成员${errors ? ` · ${errors} 错误` : ''}</span>
    </button>`;
  }).join('');
  return rows || '<p class="relation-empty">没有匹配的关系</p>';
}

const STYLE_ID = 'relation-ui-style';
function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .relation-dialog { width: min(980px, 94vw); }
    .relation-body { display: flex; gap: 12px; min-height: 420px; max-height: 70vh; padding: 10px 14px 14px; }
    .relation-sidebar { width: 280px; display: flex; flex-direction: column; gap: 8px; border-right: 1px solid rgba(0,0,0,.12); padding-right: 10px; }
    .relation-toolbar { display: flex; gap: 6px; }
    .relation-toolbar select { flex: 1; min-width: 0; }
    .relation-list { flex: 1; overflow: auto; display: flex; flex-direction: column; gap: 4px; }
    .relation-row { display: grid; grid-template-columns: 12px 1fr; grid-template-rows: auto auto; gap: 2px 8px; text-align: left; padding: 7px 8px; border: 1px solid transparent; border-radius: 6px; background: rgba(0,0,0,.03); }
    .relation-row.active { border-color: #e8590c; background: rgba(232,89,12,.08); }
    .relation-type-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--relation-color); align-self: center; }
    .relation-row strong { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .relation-row-meta { grid-column: 2; font-size: 12px; opacity: .7; }
    .relation-editor { flex: 1; min-width: 0; overflow: auto; padding-right: 4px; }
    .relation-editor-head { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
    .relation-editor-head label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; flex: 1; min-width: 160px; }
    .relation-type-badge { display: inline-block; padding: 5px 9px; border-radius: 999px; color: #fff; background: var(--relation-color); font-size: 12px; }
    .relation-note { padding: 8px 10px; border-radius: 6px; background: rgba(232,89,12,.1); }
    .relation-section { margin-top: 12px; }
    .relation-section h3 { font-size: 13px; margin: 0 0 6px; }
    .relation-tag-row { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
    .relation-tag-row input { flex: 1; min-width: 60px; }
    .relation-tag-row.tag-locked input { opacity: .72; }
    .tag-list-actions { display: flex; justify-content: flex-end; margin-top: 4px; }
    .tag-list-actions > button { width: auto; min-width: 0; height: 26px; padding: 0 9px; font-size: 12px; white-space: nowrap; }
    .relation-members { width: 100%; border-collapse: collapse; font-size: 12px; }
    .relation-members th, .relation-members td { padding: 4px 6px; border-bottom: 1px solid rgba(0,0,0,.08); text-align: left; }
    .relation-members tr.missing td { background: rgba(201,42,42,.08); }
    .relation-member-actions { white-space: nowrap; }
    .relation-member-toolbar { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
    .relation-issues { margin: 0; padding-left: 18px; }
    .relation-issues .error { color: #c92a2a; }
    .relation-issues .warning { color: #b26a00; }
    .relation-ok { margin: 0; opacity: .7; }
    .relation-empty { opacity: .7; }
    .relation-parents { display: flex; gap: 6px; flex-wrap: wrap; }
    .relation-row-pill {
      flex: 0 0 auto; padding: 0 7px; border: 1px solid var(--relation-color, #6b7280);
      border-radius: 999px; background: transparent; color: var(--relation-color, #6b7280);
      font-size: 11px; line-height: 1.5; white-space: nowrap;
    }
    .relation-member-list, .relation-parent-list {
      display: flex; flex-direction: column; gap: 3px; margin: 0; padding: 0; list-style: none;
    }
    .relation-member-list li, .relation-parent-list li { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .relation-member-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .relation-member-list li > button, .relation-parent-list li > button {
      flex: 0 0 auto; width: auto; min-width: 22px; padding: 0 6px;
    }
    .relation-inspector .relation-section { margin-top: 8px; }
    .relation-inspector-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .relation-inspector-head .relation-row-meta { margin: 0; }
    .relation-inspector-actions {
      display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px;
      width: 100%; margin-top: 8px;
    }
    .relation-inspector-actions > button { width: 100%; min-width: 0; }
    .relation-inspector-actions [data-inspector-ring],
    .relation-inspector-actions [data-inspector-edit] { grid-column: span 3; }
    .relation-inspector-actions [data-inspector-members],
    .relation-inspector-actions [data-inspector-zoom],
    .relation-inspector-actions [data-inspector-delete] { grid-column: span 2; }
    .relation-inspector-actions .relation-action-wide { grid-column: 1 / -1; }
    .relation-inspector-actions [data-inspector-delete] {
      color: #ff7b7b; border-color: rgba(255, 123, 123, .45);
    }
    .relation-primary .relation-name-field { display: block; margin-bottom: 6px; }
    .relation-primary .relation-section { margin-top: 8px; }
  `;
  document.head.append(style);
}

/**
 * Relation list + member editor. The dialog is created once and repainted from
 * the live project after every edit; map selection stays owned by app.js.
 */
export function installRelationPanel(deps) {
  let dialog = null;
  let currentId = null;

  const project = () => deps.getProject();

  const withEdit = (fn, label) => {
    const ok = deps.edit(() => fn(project()), label);
    paint();
    return ok;
  };

  const relationOf = (id) => (project().relations || []).find((item) => item.id === id) || null;
  const lockedNow = () => {
    const relation = relationOf(currentId);
    return !!relation && relationLocked(project(), relation);
  };

  function paint() {
    if (!dialog) return;
    const p = project();
    const relations = p.relations || [];
    if (!relationOf(currentId)) currentId = relations[0]?.id || null;
    // 地图上点选新关系时，即使当前筛选类型不同也要显示它。
    const external = deps.getSelectedRelationIds?.()[0] || null;
    if (external && external !== currentId && relations.some((relation) => relation.id === external)) {
      currentId = external;
      const relation = relationOf(external);
      const currentFilter = dialog.querySelector('[data-relation-filter]');
      if (currentFilter?.value && relation && relationTypeOf(relation) !== currentFilter.value)
        currentFilter.value = '';
    }
    const filter = dialog.querySelector('[data-relation-filter]');
    if (filter) {
      const present = [...new Set(relations.map((relation) => relationTypeOf(relation)).filter(Boolean))];
      const known = [...CREATE_TYPES, ...Object.keys(RELATION_KIND_LABELS).filter((type) => !CREATE_TYPES.includes(type))];
      const types = [...new Set([...known.filter((type) => present.includes(type)),
        ...present.filter((type) => !known.includes(type))])];
      const signature = types.join('|');
      if (filter.dataset.signature !== signature) {
        const selected = filter.value;
        filter.innerHTML = '<option value="">全部</option>' + types.map((type) =>
          `<option value="${esc(type)}">${esc(typeLabel(type))}</option>`).join('');
        filter.dataset.signature = signature;
        if (types.includes(selected)) filter.value = selected;
      }
      if (filter.value && !present.includes(filter.value)) filter.value = '';
    }
    const selectedType = filter?.value || '';
    const shown = selectedType
      ? relations.filter((relation) => relationTypeOf(relation) === selectedType)
      : relations;
    if (!shown.some((relation) => relation.id === currentId)) currentId = shown[0]?.id || null;
    const query = dialog.querySelector('[data-relation-search]')?.value || '';
    const list = dialog.querySelector('[data-relation-list]');
    if (list) list.innerHTML = listMarkup(p, shown, currentId, query);
    const editor = dialog.querySelector('[data-relation-editor]');
    if (editor) editor.innerHTML = editorMarkup(p, relationOf(currentId));
  }

  function open(relationId = null) {
    installStyles();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'relationsDialog';
      dialog.className = 'editor-dialog relation-dialog';
      dialog.innerHTML = `
        <div class="dialog-heading"><h2>关系</h2><button type="button" class="dialog-close" aria-label="关闭">×</button></div>
        <div class="relation-body">
          <aside class="relation-sidebar">
            <div class="relation-toolbar">
              <select data-relation-new-type title="新建关系类型">${CREATE_TYPES.map((type) =>
                `<option value="${type}">${esc(typeLabel(type))}</option>`).join('')}</select>
              <button type="button" data-relation-new>新建</button>
            </div>
            <input type="search" data-relation-search placeholder="搜索关系" autocomplete="off">
            <div class="relation-toolbar">
              <select data-relation-filter title="按关系类型筛选"><option value="">全部</option></select>
            </div>
            <div class="relation-list" data-relation-list></div>
          </aside>
          <section class="relation-editor" data-relation-editor></section>
        </div>`;
      dialog.querySelector('.dialog-close').onclick = () => dialog.close();
      dialog.addEventListener('close', () => deps.onClose?.());
      dialog.addEventListener('click', onClick);
      dialog.addEventListener('change', onChange);
      dialog.addEventListener('input', (event) => {
        if (event.target.matches('[data-relation-search]')) paint();
      });
      document.body.append(dialog);
      showFloatingDialog(dialog);
    }
    if (relationId) {
      currentId = relationId;
      // 从地图或列表打开指定关系时，不能让它被当前筛选条件隐藏。
      const filter = dialog.querySelector('[data-relation-filter]');
      const relation = relationOf(relationId);
      if (filter?.value && relation && relationTypeOf(relation) !== filter.value) filter.value = '';
    }
    else if (deps.getSelectedRelationIds().length) currentId = deps.getSelectedRelationIds()[0];
    if (!dialog.open) showFloatingDialog(dialog);
    paint();
    return dialog;
  }

  function currentMembers() {
    const relation = relationOf(currentId);
    return relation ? relationMembers(project(), relation) : [];
  }

  function onClick(event) {
    const row = event.target.closest('[data-relation-row]');
    if (row && event.target.closest('button') === row) {
      currentId = row.dataset.relationRow;
      deps.setSelectedRelations([currentId]);
      paint();
      return;
    }
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    const p = project();
    const guarded = [
      'deleteRelation', 'addSelection', 'reverseMembers', 'sortConnectivity', 'relationStyle',
      'restrictionSlots', 'memberUp', 'memberDown', 'memberRemove', 'tagAdd', 'tagRemove',
    ];
    if (lockedNow() && guarded.some((key) => data[key] !== undefined)) {
      deps.notify('该关系所在图层已锁定，只能查看');
      return;
    }

    if (data.relationNew !== undefined) {
      const type = dialog.querySelector('[data-relation-new-type]')?.value || 'multipolygon';
      const members = deps.getSelectedFeatures().map(featureAsMember).filter(Boolean);
      const created = { id: null };
      deps.edit(() => {
        const relation = createRelation(p, { tags: { type }, members });
        created.id = relation.id;
      }, '新建关系');
      if (created.id) {
        currentId = created.id;
        deps.setSelectedRelations([currentId]);
        const filter = dialog.querySelector('[data-relation-filter]');
        if (filter) filter.value = '';
      }
      paint();
      return;
    }
    if (data.deleteRelation !== undefined) {
      if (!currentId) return;
      deps.edit(() => deleteRelation(p, currentId), '删除关系');
      currentId = null;
      deps.setSelectedRelations([]);
      paint();
      return;
    }
    if (data.addSelection !== undefined) {
      const members = deps.getSelectedFeatures().map(featureAsMember).filter(Boolean);
      if (!members.length) return deps.notify('请先在地图上选择对象');
      withEdit(() => addMembers(p, currentId, members), '添加关系成员');
      return;
    }
    if (data.selectMembers !== undefined) {
      deps.setSelectedFeatures(memberFeatureIds(p, currentMembers()));
      return;
    }
    if (data.zoomRelation !== undefined) {
      deps.zoomToRelations([currentId]);
      return;
    }
    if (data.reverseMembers !== undefined) {
      withEdit(() => reverseMembers(p, currentId), '反转关系成员');
      return;
    }
    if (data.sortConnectivity !== undefined) {
      let report = null;
      withEdit(() => {
        report = orderMembersByConnectivity(p, currentId);
      }, '按连接性排序成员');
      if (report?.openChains)
        deps.notify(`${report.chains} 条链，${report.openChains} 条未闭合`);
      return;
    }
    if (data.restrictionSlots !== undefined) {
      const members = deps.getSelectedFeatures().slice(0, 3).map(featureAsMember).filter(Boolean);
      if (members.length !== 3) return deps.notify('请按 from、via、to 顺序选择三个对象');
      withEdit(() => setRestrictionSlots(p, currentId, members), '填入转向限制成员');
      return;
    }
    if (data.memberUp !== undefined) {
      const index = Number(data.memberUp);
      if (index > 0) withEdit(() => reorderMembers(p, currentId, index, index - 1), '调整成员顺序');
      return;
    }
    if (data.memberDown !== undefined) {
      const index = Number(data.memberDown);
      if (index < currentMembers().length - 1)
        withEdit(() => reorderMembers(p, currentId, index, index + 1), '调整成员顺序');
      return;
    }
    if (data.memberRemove !== undefined) {
      const membersNow = currentMembers();
      const member = membersNow[Number(data.memberRemove)];
      const outers = membersNow.filter((item) => item?.type === 'way' && item.role !== 'inner');
      const collapseOuter = member?.type === 'way' && member.role === 'inner' && outers.length === 1
        ? memberId(outers[0])
        : null;
      if (member) withEdit(() => removeMembers(p, currentId, [memberKey(member)]), '移除关系成员');
      if (currentId && !relationOf(currentId)) {
        currentId = null;
        deps.setSelectedRelations([]);
        if (collapseOuter && (p.features || []).some((feature) => feature.id === collapseOuter))
          deps.setSelectedFeatures([collapseOuter]);
      }
      return;
    }
    if (data.tagAdd !== undefined) {
      const tags = dialog.querySelector('.relation-tags');
      tags?.insertAdjacentHTML('beforeend', '<div class="relation-tag-row"><input data-tag-key placeholder="键"><span>=</span><input data-tag-value placeholder="值"><button type="button" data-tag-remove>×</button></div>');
      return;
    }
    if (data.tagRemove !== undefined) {
      const remove = button.closest('.relation-tag-row');
      remove?.remove();
      commitTags();
      return;
    }
    if (data.parentRelation !== undefined) {
      currentId = data.parentRelation;
      deps.setSelectedRelations([currentId]);
      paint();
    }
  }

  function commitTags(root = dialog, relationId = currentId) {
    const relation = relationOf(relationId);
    if (!relation || isLegacyAdminRelation(relation) || relationLocked(project(), relation)) return;
    const tags = {};
    for (const row of root.querySelectorAll('.relation-tag-row')) {
      const key = row.querySelector('[data-tag-key]')?.value?.trim();
      const value = row.querySelector('[data-tag-value]')?.value ?? '';
      // The classification tag is owned by the relation kind and cannot be
      // changed through the free tag list.
      if (key && key !== 'type') tags[key] = value;
    }
    tags.type = relationTypeOf(relation) || relation.type || 'multipolygon';
    withEdit(() => setRelationTags(project(), relationId, tags), '修改关系标签');
  }

  function onChange(event) {
    if (event.target.matches('[data-relation-filter]')) {
      paint();
      deps.setSelectedRelations(currentId ? [currentId] : []);
      return;
    }
    const p = project();
    const relation = relationOf(currentId);
    if (!relation) return;
    if (event.target.matches('[data-relation-name]')) {
      if (lockedNow()) return;
      const value = event.target.value;
      withEdit(() => {
        const live = relationOf(currentId);
        if (live) live.name = value.trim();
      }, '修改关系名称');
      return;
    }
    if (event.target.matches('[data-member-role]')) {
      if (lockedNow()) return;
      const index = Number(event.target.dataset.memberRole);
      withEdit(() => changeMemberRole(p, currentId, index, event.target.value), '修改成员角色');
      return;
    }
    if (event.target.matches('[data-tag-key],[data-tag-value]')) commitTags();
  }

  /**
   * Right-sidebar inspector for the selected relation. The object page carries
   * identity, OSM tags and members; the layer page is appended by the caller.
   * Without tabs (mobile) the flat list keeps the same identity and tag editor.
   */
  function renderInspector(container, { tabs = false } = {}) {
    installStyles();
    const p = project();
    const id = deps.getSelectedRelationIds()[0];
    const relation = (p.relations || []).find((item) => item.id === id);
    if (!relation) return false;
    const type = relationTypeOf(relation);
    const areaId = relationAreaCategory(relation);
    const legacy = isLegacyAdminRelation(relation);
    const locked = relationLocked(p, relation);
    const readOnly = legacy || locked;
    const members = relationMembers(p, relation);
    const issues = validateRelation(p, relation);
    const notes = `${legacy ? '<p class="relation-note">旧行政关系由行政工具维护，成员由地名和边界派生，不能直接编辑。</p>' : ''}${locked ? '<p class="relation-note">该关系所在图层已锁定，只能查看。</p>' : ''}`;
    const title = relation.name || read(relation, freeTag('name')) || read(relation, freeTag('ref')) || typeLabel(type);
    const color = relationTypeColor(type);
    const badge = `<span class="relation-type-badge" style="--relation-color:${esc(color)}">${esc(typeLabel(type))}</span>`;
    const meta = `<p class="relation-row-meta">${members.length} 成员${issues.length ? ` · ${issues.length} 项校验提示` : ''}${locked ? ' · 已锁定' : ''}</p>`;
    const canDrawRing = relationTypeOf(relation) === 'multipolygon';
    const actions = `<div class="relation-inspector-actions">
        ${canDrawRing ? `<button type="button" data-inspector-ring ${locked ? 'disabled' : ''}>绘制孔洞/不相连区</button>` : ''}
        <button type="button" data-inspector-edit class="${canDrawRing ? '' : 'relation-action-wide'}">编辑关系…</button>
        <button type="button" data-inspector-members>选择成员</button>
        <button type="button" data-inspector-zoom>缩放到关系</button>
        <button type="button" data-inspector-delete ${locked ? 'disabled' : ''}>删除关系</button>
      </div>`;
    const memberList = `<div class="relation-section"><h3>成员（${members.length}）</h3>
        <ul class="relation-issues">${members.map((member) =>
          `<li>${esc(member.type)} · ${esc(memberLabel(p, member))}${member.role ? ` · ${esc(member.role)}` : ''}</li>`).join('') || '<li>暂无成员</li>'}</ul>
      </div>`;
    const memberRows = inspectorMembersMarkup(p, members);
    const parentRows = inspectorParentsMarkup(p, relation, { readOnly });
    const inspectorActions = `<details class="property-section relation-actions" open><summary>操作</summary>${actions}</details>`;
    const validation = `<details class="property-section relation-validation-section" ${issues.length ? 'open' : ''}>
        <summary>校验${issues.length ? `（${issues.length}）` : ''}</summary>
        <div class="relation-section">${issueMarkup(issues)}</div>
      </details>`;
    const nameField = `<label class="name-generator-field relation-name-field">名称<span class="name-generator-input-wrap"><input data-relation-name value="${esc(relation.name || '')}" placeholder="未命名" ${locked ? 'disabled' : ''}></span></label>`;
    const areaChoices = type === 'multipolygon' ? polygonLayerChoices(p) : [];
    const areaValue = areaId || '';
    const areaField = areaChoices.length
      ? `<label class="relation-area-field">所属图层<select data-relation-area ${locked ? 'disabled' : ''}>
          <option value="" ${areaValue ? '' : 'selected'}>（未指定）</option>
          ${areaChoices.map((item) => `<option value="${esc(item.id)}" ${item.id === areaValue ? 'selected' : ''}>${esc(groupName(item.group))} / ${esc(item.name)}</option>`).join('')}
        </select></label>`
      : '';
    const tagSlot = '<div class="relation-tag-slot"></div>';
    if (!tabs) {
      container.innerHTML = `<div class="relation-inspector">
        <div class="relation-inspector-head">${badge}<strong>${esc(title)}</strong></div>
        ${meta}${nameField}${areaField}${tagSlot}${actions}${memberList}${validation}
      </div>`;
    } else {
      // Keep these sections as direct children so the tab renderer can group
      // only identity + tags under 属性 and leave the rest independent.
      container.innerHTML =
        `${notes}${nameField}${areaField}${tagSlot}` +
        `${inspectorActions}${memberRows}${parentRows}${validation}`;
    }
    // Relations reuse the simple area's semantic fields (湖泊 / 水面 …) and
    // write the same key=value list, so both editing schemes stay available.
    const tagHost = container.querySelector('.relation-tag-slot');
    if (tagHost) {
      const tagTarget = {
        read: (key) => read(relation, freeTag(key)) ?? '',
        keys: () => osmTagEntries(relation.tags).map(([key]) => key).filter((key) => key !== 'type'),
        supports: () => true,
        write: (key, value) => {
          const live = relationOf(relation.id);
          if (!live) return;
          setRelationTags(p, relation.id, { ...osmTagObject(live.tags), [key]: value });
        },
        remove: (key) => {
          const live = relationOf(relation.id);
          if (!live) return;
          const tags = { ...osmTagObject(live.tags) };
          delete tags[key];
          setRelationTags(p, relation.id, tags);
        },
      };
      const lockedTags = new Map([['type', type || 'multipolygon']]);
      for (const [key, value] of Object.entries(areaId ? categorySemantics(areaId) : {}))
        if (key !== 'type') lockedTags.set(key, value);
      tagHost.replaceWith(
        renderTagEditor({
          categoryId: areaId || `relation_${type || 'relation'}`,
          fields: areaId ? propertyFields(areaId) : [],
          targets: [tagTarget],
          locked: lockedTags,
          readOnly,
          edit: (fn, label) => deps.edit(fn, label),
          writeLabel: '修改关系标签',
          deleteLabel: '删除标签',
        }),
      );
    }
    const stillSelected = () => deps.getSelectedRelationIds().includes(relation.id);
    container.onclick = (event) => {
      if (!stillSelected()) return;
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.inspectorMember !== undefined) {
        const member = members[Number(button.dataset.inspectorMember)];
        if (!member) return;
        if (member.type === 'relation') return deps.setSelectedRelations([memberId(member)]);
        return deps.setSelectedFeatures(memberFeatureIds(p, [member]));
      }
      if (button.dataset.inspectorParent !== undefined)
        return deps.setSelectedRelations([button.dataset.inspectorParent]);
      if (button.dataset.inspectorAddParent !== undefined) {
        const index = buildRelationIndex(p);
        const blocked = descendantRelations(index, relation.id);
        blocked.add(relation.id);
        for (const parentId of index.parentsOf(relation.id)) blocked.add(parentId);
        const candidates = (p.relations || []).filter(
          (item) => item.id && !blocked.has(item.id) && !isLegacyAdminRelation(item),
        );
        if (!candidates.length) return deps.notify('没有可添加的关系');
        const bounds = button.getBoundingClientRect();
        return showMenu(
          candidates.map((item) => ({
            label: item.name || read(item, freeTag('name')) || typeLabel(relationTypeOf(item)),
            action: () =>
              deps.edit(
                () => addMembers(p, item.id, [{ type: 'relation', ref: relation.id, role: '' }]),
                '添加关系成员',
              ),
          })),
          bounds.right,
          bounds.bottom,
        );
      }
      if (button.dataset.inspectorRing !== undefined) {
        deps.setSelectedRelations([relation.id]);
        deps.command?.('hole');
        if (dialog?.open) dialog.close();
        return;
      }
      if (button.dataset.inspectorEdit !== undefined) return open(relation.id);
      if (button.dataset.inspectorMembers !== undefined)
        return deps.setSelectedFeatures(memberFeatureIds(p, members));
      if (button.dataset.inspectorZoom !== undefined) return deps.zoomToRelations([relation.id]);
      if (button.dataset.inspectorDelete !== undefined) {
        if (locked) return deps.notify('该关系所在图层已锁定，只能查看');
        deps.edit(() => deleteRelation(p, relation.id), '删除关系');
        deps.setSelectedRelations([]);
        deps.refresh();
      }
    };
    container.onchange = (event) => {
      if (!stillSelected()) return;
      if (event.target.matches('[data-relation-name]')) {
        if (readOnly) return;
        const value = event.target.value;
        deps.edit(() => {
          const live = relationOf(relation.id);
          if (live) live.name = value.trim();
        }, '修改关系名称');
        return;
      }
      if (event.target.matches('[data-relation-area]')) {
        if (readOnly) return;
        deps.edit(() => setAreaCategory(p, relation, event.target.value), '修改复合面图层');
        return;
      }
    };
    return true;
  }

  return {
    open,
    close: () => dialog?.close(),
    isOpen: () => !!dialog?.open,
    renderInspector,
    refresh: paint,
  };
}
