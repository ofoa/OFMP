import { isTextFeature } from '../model/catalog.js';
import { osmRef, ofmpRef } from '../entities/ref.js';
import { nativeEntities } from '../entities/native.js';
import { domainBag, domainValueObject, read } from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { relationAreaCategory, relationTypeOf } from '../model/relation-catalog.js';

const displayName = (feature) =>
  feature?.name && feature.name !== read(feature, freeTag('name')) ? feature.name : undefined;

/**
 * Domain projection: category, display name and editor-only business fields.
 * It never copies geometry or OSM tags.
 */
export function domainView(project) {
  const osmMeta = {};
  const ofmpMeta = {};

  for (const feature of project?.features || []) {
    const meta = {
      category: feature.category,
      ...(displayName(feature) ? { displayName: displayName(feature) } : {}),
      properties: structuredClone(domainValueObject(domainBag(feature))),
    };
    if (feature.geometry === 'line' || feature.geometry === 'polygon') {
      osmMeta[osmRef('way', feature.id)] = meta;
    } else if (isTextFeature(feature)) {
      ofmpMeta[ofmpRef('text', feature.id)] = meta;
    } else if (feature.geometry === 'point' && feature.nodes?.[0]) {
      osmMeta[osmRef('node', feature.nodes[0])] = meta;
    }
  }

  for (const relation of project?.relations || []) {
    if (!relation?.id) continue;
    osmMeta[osmRef('relation', relation.id)] = {
      category: relation.category || relationAreaCategory(relation) || relationTypeOf(relation),
      ...(relation.name ? { displayName: relation.name } : {}),
      properties: structuredClone(domainValueObject(relation.properties)),
    };
  }

  const native = nativeEntities(project);
  for (const assembly of Object.values(native.assemblies)) {
    ofmpMeta[ofmpRef('assembly', assembly.id)] = {
      category: assembly.parameters?.category || 'road_assembly',
    };
  }
  for (const guide of Object.values(native.guides)) {
    ofmpMeta[ofmpRef('guide', guide.id)] = {
      category: 'engineering_guide',
      properties: { scope: guide.scope },
    };
  }

  return { osmMeta, ofmpMeta };
}

export function domainEntry(project, ref) {
  const domain = domainView(project);
  return domain.osmMeta[ref] || domain.ofmpMeta[ref] || null;
}
