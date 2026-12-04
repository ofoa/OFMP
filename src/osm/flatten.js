import { parseRef } from '../editor/entities/ref.js';
import { isLayeredProject, toLayeredProject } from '../editor/model/layered-schema.js';

const clone = (value) => (value === undefined ? undefined : structuredClone(value));

const DEFAULT_POLICY = Object.freeze({
  assembly: 'flatten',
  text: 'convertWithTags',
  guide: 'skip',
});

export const exportPolicyOf = (record, kind) => record?.exportPolicy || DEFAULT_POLICY[kind] || 'skip';

const nodeIdOf = (ref) => {
  const parsed = parseRef(ref);
  return parsed && parsed.ns === 'osm' && parsed.kind === 'node' ? parsed.id : null;
};

function referencedNodes(entities) {
  const ids = new Set();
  for (const way of Object.values(entities.osm.ways || {})) {
    for (const id of way.nodes || []) ids.add(id);
  }
  return ids;
}

/**
 * Stage B export boundary: read only the OSM entity layer and apply each native
 * entity's `exportPolicy`.
 *
 * - `flatten` (assemblies): members are already OSM entities, so nothing new is
 *   written; the control axis never leaks into the export.
 * - `convertWithTags` (texts): the anchor node receives the text as `name`.
 * - `skip`: the native record produces no OSM data; a text anchor that no way
 *   references is dropped so the export does not gain an untagged node.
 *
 * The input project is never mutated. Guides are never exported.
 */
export function exportOsmEntities(project) {
  const layered = isLayeredProject(project) ? project : toLayeredProject(project);
  const entities = layered.entities || {};
  const nodes = clone(entities.osm?.nodes || {});
  const ways = clone(entities.osm?.ways || {});
  const relations = clone(entities.osm?.relations || {});
  const referenced = referencedNodes(entities);
  const policy = { assemblies: [], texts: [], guides: [] };
  const warnings = [];

  // Anchors of exported texts and node members of flattened assemblies must
  // survive even when another skipped text shares the same node.
  const protectedNodes = new Set(referenced);
  for (const text of Object.values(entities.ofmp?.texts || {})) {
    if (exportPolicyOf(text, 'text') === 'skip') continue;
    const nodeId = nodeIdOf(text.anchor);
    if (nodeId) protectedNodes.add(nodeId);
  }
  for (const assembly of Object.values(entities.ofmp?.assemblies || {})) {
    if (exportPolicyOf(assembly, 'assembly') === 'skip') continue;
    for (const member of assembly.members || []) {
      const parsed = parseRef(member.ref);
      if (parsed?.ns === 'osm' && parsed.kind === 'node') protectedNodes.add(parsed.id);
    }
  }

  for (const [id, text] of Object.entries(entities.ofmp?.texts || {})) {
    const name = exportPolicyOf(text, 'text');
    policy.texts.push({ id, exportPolicy: name });
    const nodeId = nodeIdOf(text.anchor);
    if (name === 'skip') {
      if (nodeId && !protectedNodes.has(nodeId)) delete nodes[nodeId];
      continue;
    }
    const node = nodeId ? nodes[nodeId] : null;
    if (!node) {
      warnings.push({ code: 'text-without-anchor', id, anchor: text.anchor ?? null });
      continue;
    }
    if (text.text || text.tags?.name)
      node.tags = { ...(node.tags || {}), name: text.text || text.tags.name };
  }

  for (const [id, assembly] of Object.entries(entities.ofmp?.assemblies || {})) {
    const name = exportPolicyOf(assembly, 'assembly');
    policy.assemblies.push({ id, exportPolicy: name });
    if (name === 'skip') continue;
    for (const member of assembly.members || []) {
      const parsed = parseRef(member.ref);
      if (!parsed || parsed.ns !== 'osm') {
        warnings.push({ code: 'non-osm-member', id, ref: member.ref ?? null });
        continue;
      }
      const table = parsed.kind === 'way' ? ways : parsed.kind === 'node' ? nodes : relations;
      if (!table[parsed.id]) warnings.push({ code: 'missing-member', id, ref: member.ref });
    }
  }

  for (const [id, guide] of Object.entries(entities.ofmp?.guides || {})) {
    policy.guides.push({ id, exportPolicy: exportPolicyOf(guide, 'guide'), scope: guide.scope });
  }

  return { entities: { nodes, ways, relations }, policy, warnings };
}
