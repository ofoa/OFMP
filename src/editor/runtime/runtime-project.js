import { materializeFeatures, replaceFeatures } from './feature-adapter.js';
import { osmTagObject } from '../entities/tag-keys.js';

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const hasKeys = (value) => value && Object.keys(value).length > 0;
const relationRef = (id) => `osm:relation:${id}`;

const defineAlias = (target, key, get, set, enumerable = true) => {
  Object.defineProperty(target, key, { enumerable, configurable: true, get, set });
};
const hidden = (target, key, value) =>
  Object.defineProperty(target, key, { value, enumerable: false, writable: true, configurable: true });

// File data and the live layers share raw OSM keys, so loading a validated
// file needs no tag conversion. Pre-C snapshot/history prefixes are removed by
// their own restore boundaries before they reach this function.
function relationRecords(data) {
  const records = [];
  for (const [id, relation] of Object.entries(data.entities?.osm?.relations || {})) {
    const meta = data.domain?.osmMeta?.[relationRef(id)] || {};
    const legacy = meta.legacy || {};
    const render = data.render?.entities?.[relationRef(id)] || {};
    const rawTags = osmTagObject(relation.tags);
    records.push({
      id,
      ...(legacy.type || rawTags.type ? { type: legacy.type || rawTags.type } : {}),
      ...(legacy.a !== undefined ? { a: legacy.a } : {}),
      ...(legacy.b !== undefined ? { b: legacy.b } : {}),
      ...(meta.name ? { name: meta.name } : {}),
      ...(meta.category ? { category: meta.category } : {}),
      properties: clone(meta.properties || {}),
      style: clone(render.style || {}),
      styleRanges: clone(render.styleRanges || []),
      label: clone(render.label || {}),
      display: clone(render.display || {}),
      ...(hasKeys(relation.tags) ? { tags: clone(relation.tags) } : {}),
      ...(relation.members?.length ? { members: clone(relation.members) } : {}),
      ...(Number.isFinite(relation.oid) ? { oid: relation.oid } : {}),
      ...(relation.osm ? { osm: clone(relation.osm) } : {}),
      ...(hasKeys(meta.extensions) ? { extensions: clone(meta.extensions) } : {}),
      ...(clone(meta.extra) || {}),
    });
  }
  return records;
}

function guideGroups(data) {
  const groups = {};
  for (const guide of Object.values(data.entities?.ofmp?.guides || {})) {
    (groups[guide.scope] ??= []).push(clone(guide.geometry || {}));
  }
  return groups;
}

/**
 * Build the layered runtime project. `data` must already be in the saved v6
 * shape; this function only adds the transitional flat aliases used by the
 * editor while subsystems migrate to EntityRef access.
 */
export function runtimeProject(data, { normalizeRender = false } = {}) {
  const extensions = clone(data.extensions || {});
  const guides = guideGroups(data);
  if (Object.keys(guides).length) extensions.engineeringGuides = guides;

  const project = {
    format: 'ofmp',
    schemaVersion: data.schemaVersion,
    dataModelVersion: data.dataModelVersion,
    id: data.id,
    name: data.name,
    coordinateSystem: clone(data.coordinateSystem),
    extent: clone(data.extent),
    extensions,
    // Relations stay a runtime array until stage A replaces them with the
    // member model; the writer already splits them back into entities.osm.
    relations: relationRecords(data),
  };
  hidden(project, '__runtimeLayered', true);
  // The three layers are the storage, but they must not leak into the legacy
  // flat JSON view: spreading or serializing a runtime project has to produce
  // the same nodes/features/styles shape a flat project produces.
  hidden(project, 'entities', data.entities);
  hidden(project, 'domain', data.domain);
  hidden(project, 'render', data.render);
  // Editor-only node fields (generator marks, overrides) are persisted in
  // nodeMeta.extra. The runtime node table is the live view, so merge them back
  // once instead of making every node reader consult two records.
  for (const [id, meta] of Object.entries(data.domain?.nodeMeta || {})) {
    const node = data.entities?.osm?.nodes?.[id];
    if (node && meta?.extra) Object.assign(node, clone(meta.extra));
  }
  // Loaded layered files expose the same normalized render shape the legacy
  // flat importer produced. Conversions from already-validated flat data keep
  // absent appearance absent so in-memory equality survives a JSON round trip.
  if (normalizeRender)
    for (const entry of Object.values(data.render?.entities || {})) {
      entry.style ??= {};
      entry.styleRanges ??= [];
      entry.label ??= {};
      entry.display ??= {};
    }
  // Point tags belong to the point feature's domain record. Keeping them off
  // the node keeps `project.nodes` a plain coordinate table, which every legacy
  // reader expects; the writer regenerates node.tags for OSM export.
  for (const [ref, meta] of Object.entries(data.domain?.osmMeta || {})) {
    if (!meta?.point || !ref.startsWith('osm:node:')) continue;
    const node = data.entities?.osm?.nodes?.[ref.slice('osm:node:'.length)];
    if (!node) continue;
    if (node.tags) {
      if (!meta.tags) meta.tags = { ...node.tags };
      delete node.tags;
    }
  }

  defineAlias(project, 'features', () => materializeFeatures(project), (value) => {
    replaceFeatures(project, value || []);
  });
  defineAlias(project, 'nodes',
    () => project.entities.osm.nodes,
    (value) => { project.entities.osm.nodes = value || {}; });
  defineAlias(project, 'styles',
    () => project.render.layers.styles,
    (value) => { project.render.layers.styles = value || {}; });
  defineAlias(project, 'defaults',
    () => project.domain.defaults,
    (value) => { project.domain.defaults = value || {}; });
  defineAlias(project, 'references',
    () => project.render.assets.references,
    (value) => { project.render.assets.references = value || []; });
  for (const [key, layer] of [
    ['display', 'display'],
    ['stylePolicies', 'stylePolicies'],
    ['styleTheme', 'styleTheme'],
  ]) {
    defineAlias(extensions, key,
      () => project.render.layers[layer],
      (value) => { project.render.layers[layer] = value || {}; });
  }
  return project;
}

export const isRuntimeProject = (project) =>
  !!project && Object.hasOwn(project, '__runtimeLayered') && project.__runtimeLayered === true;
