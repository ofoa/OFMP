import { isTextFeature } from '../model/catalog.js';
import { read } from './tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { osmRef, parseRef } from './ref.js';

/**
 * Native assembly kind for a flat feature. A feature has at most one assembly
 * record; OSM-backed platforms/buildings/turnouts stay in `entities.osm` while
 * this record carries the domain parameters that control them.
 */
export function nativeAssemblyKind(feature) {
  if (!feature) return null;
  if (feature.extensions?.smartRoad?.enabled) return 'roadAssembly';
  if (feature.extensions?.railwayPlatform) return 'platform';
  if (feature.extensions?.railwayTurnout) return 'turnout';
  if (feature.extensions?.buildingGenerator) return 'buildingGroup';
  if (feature.extensions?.scatter) return 'scatter';
  if (feature.spans?.length || ['bridge', 'tunnel', 'elevated'].includes(feature.structure)) return 'line';
  return null;
}

const selfRef = (feature) =>
  feature.geometry === 'point' ? osmRef('node', feature.nodes?.[0]) : osmRef('way', feature.id);

const selfMember = (feature, role = 'core') => ({
  role,
  ref: selfRef(feature),
  refKind: feature.geometry === 'point' ? 'node' : 'way',
  id: feature.id,
});

const wayMember = (id, role) => ({ role, ref: osmRef('way', id), refKind: 'way', id });

function assemblyMembers(feature, kind, features) {
  const members = [];
  if (kind === 'roadAssembly') {
    for (const part of features) {
      if (part.extensions?.smartPart?.parent !== feature.id) continue;
      members.push({
        role: part.extensions.smartPart.role || 'member',
        ref: selfRef(part),
        refKind: part.geometry === 'point' ? 'node' : 'way',
        id: part.id,
      });
    }
  } else if (kind === 'platform') {
    const data = feature.extensions?.railwayPlatform || {};
    for (const id of data.tracks || []) members.push(wayMember(id, 'track'));
    for (const id of data.affected || []) members.push(wayMember(id, 'affected'));
  } else if (kind === 'turnout') {
    members.push(selfMember(feature));
    for (const contact of feature.extensions?.railwayTurnout?.contacts || [])
      if (contact?.rail) members.push(wayMember(contact.rail, 'rail'));
  } else {
    members.push(selfMember(feature));
  }
  const seen = new Set();
  return members.filter((member) => {
    const key = `${member.refKind}:${member.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const assemblyParameters = (feature, kind) => {
  if (kind === 'roadAssembly') return structuredClone(feature.extensions?.smartRoad) || {};
  if (kind === 'line')
    return {
      structure: feature.structure || 'ground',
      level: Number.isFinite(Number(feature.level)) ? Number(feature.level) : 0,
      spans: structuredClone(feature.spans || []),
    };
  if (kind === 'platform') return structuredClone(feature.extensions?.railwayPlatform) || {};
  if (kind === 'turnout') return structuredClone(feature.extensions?.railwayTurnout) || {};
  if (kind === 'buildingGroup') return structuredClone(feature.extensions?.buildingGenerator) || {};
  if (kind === 'scatter') return structuredClone(feature.extensions?.scatter) || {};
  return {};
};

const assemblyRecord = (feature, features, kind = nativeAssemblyKind(feature)) => ({
  id: feature.id,
  kind,
  axis:
    kind === 'platform'
      ? null
      : { nodes: [...(feature.nodes || [])] },
  members: assemblyMembers(feature, kind, features),
  parameters: assemblyParameters(feature, kind),
  generator: feature.extensions?.smartFill ? structuredClone(feature.extensions.smartFill) : null,
  exportPolicy: 'flatten',
});

/** All assembly records for a flat project, keyed by feature id. */
export function nativeAssemblyRecords(project) {
  const features = project?.features || [];
  const records = {};
  for (const feature of features) {
    if (isTextFeature(feature)) continue;
    const kind = nativeAssemblyKind(feature);
    if (kind) records[feature.id] = assemblyRecord(feature, features, kind);
  }
  return records;
}

const textRecord = (feature) => ({
  id: feature.id,
  kind: 'text',
  anchor: feature.nodes?.[0] ? osmRef('node', feature.nodes[0]) : null,
  text: feature.name || read(feature, freeTag('name')) || '',
  exportPolicy: feature.extensions?.exportPolicy || 'convertWithTags',
});

const guideRecord = (guide, scope, index) => {
  const id = guide?.id || `guide-${scope}-${index}`;
  return {
    id,
    kind: 'guide',
    scope,
    geometry: structuredClone(guide),
    exportPolicy: guide?.exportPolicy || 'skip',
  };
};

/**
 * Read-only view of OFMP-native entities. These records are never written to
 * .osm directly; their members/exportPolicy decide what is flattened.
 *
 * Point features are not native entities: one point feature is one tagged OSM
 * node, so it belongs to entities.osm.nodes with a 1:1 relationship.
 */
export function nativeEntities(project) {
  const assemblies = nativeAssemblyRecords(project);
  const texts = {};
  const guides = {};

  const features = project?.features || [];
  for (const feature of features) {
    if (isTextFeature(feature)) texts[feature.id] = textRecord(feature);
  }

  const guideGroups = project?.extensions?.engineeringGuides || {};
  for (const [scope, list] of Object.entries(guideGroups)) {
    if (!Array.isArray(list)) continue;
    list.forEach((guide, index) => {
      const record = guideRecord(guide, scope, index);
      guides[record.id] = record;
    });
  }

  return { assemblies, texts, guides };
}

/**
 * Single-entity lookup. It reads only the matching source record so it does not
 * clone every assembly or guide. Use createEntityIndex() in loops.
 */
export function nativeEntity(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed || parsed.ns !== 'ofmp') return null;
  const { kind, id } = parsed;

  if (kind === 'assembly') {
    const features = project?.features || [];
    const feature = features.find((item) => item.id === id && nativeAssemblyKind(item));
    return feature ? assemblyRecord(feature, features) : null;
  }

  if (kind === 'text') {
    const feature = (project?.features || []).find(
      (item) => item.id === id && isTextFeature(item),
    );
    return feature ? textRecord(feature) : null;
  }

  if (kind === 'guide') {
    for (const [scope, list] of Object.entries(project?.extensions?.engineeringGuides || {})) {
      if (!Array.isArray(list)) continue;
      for (const [index, guide] of list.entries()) {
        const record = guideRecord(guide, scope, index);
        if (record.id === id) return record;
      }
    }
  }

  return null;
}
