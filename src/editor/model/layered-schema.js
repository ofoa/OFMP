import { isTextFeature } from './catalog.js';
import { nativeAssemblyRecords } from '../entities/native.js';
import { domainBag, domainValueObject, isCanonicalOsmTags, osmTagObject, runtimeOsmTags, stripLegacyOsmPrefix } from '../entities/tag-keys.js';
import { isAreaRing } from '../geometry/stitch.js';
import { osmViewOf } from './properties.js';
import { detachFeature } from './detach.js';
import { relationMembers } from './relation-model.js';
import { relationAreaCategory, relationTypeOf } from './relation-catalog.js';
import {
  hasLegacyMultipolygonHoles,
  migrateLegacyMultipolygonHoles,
  migratePlanetAtlasMultipolygonHoles,
} from '../relation/multipolygon.js';

export const FILE_SCHEMA_VERSION = 6;
export const DATA_MODEL_VERSION = 2;

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
// JSON persistence never keeps `undefined` values; runtime copies must agree,
// otherwise an in-memory project differs from its own saved round trip.
const pruneUndefined = (value) => {
  if (Array.isArray(value)) return value.map(pruneUndefined);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) if (item !== undefined) result[key] = pruneUndefined(item);
  return result;
};
const hasKeys = (value) => value && Object.keys(value).length > 0;
const isRuntimeInput = (value) =>
  value?.__runtimeLayered === true ||
  value?.__runtimeTags === true ||
  (Array.isArray(value?.features) &&
    value.features.some((feature) => feature && Object.hasOwn(feature, '__ref')));
// Detached copy of a live runtime project for migration. Handles are plain
// records after cloning, but their computed property view must be written
// explicitly because structuredClone only copies enumerable own fields.
function cloneRuntimeProject(source) {
  const copy = structuredClone({ ...source, features: [] });
  copy.features = (source.features || []).map((feature) =>
    feature && Object.hasOwn(feature, '__ref')
      ? detachFeature(feature, { shape: 'runtime' })
      : structuredClone(feature),
  );
  return copy;
}
// `toLayeredProject` accepts either a live runtime project or a detached flat
// project. Both use raw tag keys now; the mapping below still copies records so
// the projection never mutates its input.
const withRuntimeTags = (value) => {
  if (!value) return value;
  const runtimeTags = (tags) =>
    tags && !isCanonicalOsmTags(tags) ? runtimeOsmTags(tags) : tags;
  const project = { ...value };
  if (Array.isArray(value.features))
    project.features = value.features.map((feature) =>
      feature?.tags ? { ...feature, tags: runtimeTags(feature.tags) } : feature,
    );
  if (value.nodes)
    project.nodes = Object.fromEntries(
      Object.entries(value.nodes).map(([id, node]) => [
        id,
        node?.tags ? { ...node, tags: runtimeTags(node.tags) } : node,
      ]),
    );
  if (Array.isArray(value.relations))
    project.relations = value.relations.map((relation) =>
      relation?.tags ? { ...relation, tags: runtimeTags(relation.tags) } : relation,
    );
  return project;
};
const osmMeta = (value) => {
  if (!value) return null;
  const { id, ...rest } = value;
  return hasKeys(rest) ? rest : null;
};
// The live atlas and the saved file now share raw OSM keys, so no tag
// conversion is needed at this boundary. Legacy history/snapshot prefixes are
// removed before the data reaches this writer.
const fileShapedAtlas = (atlas) => atlas;
/**
 * Migrate a named snapshot written before the runtime key namespace was
 * removed. Those snapshots were `JSON.stringify(runtimeProject)` copies, so
 * they have no `entities` layer and every tag map may still be prefixed.
 * File-shaped snapshots (`entities` present) are left untouched.
 */
export function stripLegacySnapshotTags(data) {
  if (!data || typeof data !== 'object' || data.entities) return data;
  for (const feature of data.features || []) stripLegacyOsmPrefix(feature?.tags);
  for (const node of Object.values(data.nodes || {})) stripLegacyOsmPrefix(node?.tags);
  for (const relation of data.relations || []) stripLegacyOsmPrefix(relation?.tags);
  for (const feature of Object.values(data.extensions?.planetAtlas?.features || {}))
    stripLegacyOsmPrefix(feature?.tags);
  return data;
}
const oidOf = (value) => {
  const oid = value?.oid ?? value?.osm?.id;
  return Number.isFinite(oid) ? oid : null;
};
const ref = (kind, id) => `osm:${kind}:${id}`;
const nativeRef = (kind, id) => `ofmp:${kind}:${id}`;
const extra = (value, known) =>
  Object.fromEntries(Object.entries(value || {}).filter(([key]) => !known.has(key)));

const FEATURE_KEYS = new Set([
  'id', 'category', 'geometry', 'nodes', 'holes', 'name', 'level', 'structure',
  'style', 'styleRanges', 'label', 'display', 'tags', 'properties',
  'spans', 'routeMembers', 'extensions', 'oid', 'osm',
]);
const NODE_KEYS = new Set(['id', 'x', 'y', 'tags', 'oid', 'osm']);
const RELATION_KEYS = new Set([
  'id', 'oid', 'type', 'a', 'b', 'name', 'category', 'properties',
  'style', 'styleRanges', 'label', 'display', 'tags', 'members', 'osm', 'extensions',
]);

const renderEntry = (feature) => ({
  style: clone(feature.style || {}),
  ...(feature.styleRanges !== undefined ? { styleRanges: clone(feature.styleRanges) } : {}),
  ...(feature.label !== undefined ? { label: clone(feature.label) } : {}),
  ...(feature.display !== undefined ? { display: clone(feature.display) } : {}),
});

const tagPresent = (value) => value != null && value !== '' && value !== 'no' && value !== 'false';

const levelOfTags = (tags, fallback) => {
  const level = Number.parseInt(tags?.layer, 10);
  return Number.isFinite(level) ? level : (fallback ?? 0);
};
const structureOfTags = (tags, fallback) =>
  tagPresent(tags?.tunnel) ? 'tunnel' : tagPresent(tags?.bridge) ? 'bridge' : (fallback ?? 'ground');

export function isLayeredProject(value) {
  return (
    value?.format === 'ofmp' &&
    value.schemaVersion === FILE_SCHEMA_VERSION &&
    !!value.entities &&
    !Array.isArray(value.features)
  );
}

/**
 * Convert the flat runtime project into the layered on-disk format.
 *
 * The runtime stays flat for compatibility with the existing editor; this
 * function is the persistence boundary. It is intentionally lossless: fields
 * that have not yet been assigned a permanent layer are kept in domain meta
 * (extensions/extra) rather than dropped.
 */
export function toLayeredProject(input) {
  // Direct serializer/export callers may hand us an unvalidated legacy flat
  // project. Normalize a clone so new files never write illegal way.holes and
  // read-only projections do not mutate their input.
  const hasAtlasHoles = Object.values(input?.extensions?.planetAtlas?.features || {})
    .some((feature) => feature?.holes?.some((ring) => ring?.length >= 3));
  const runtimeInput = isRuntimeInput(input);
  // A flat project that only carries runtime-shaped tags is still a legacy
  // view: its authored values may live only in `properties`. Live runtime
  // handles (or the layered runtime marker) own authoritative tags instead.
  const liveRuntime =
    input?.__runtimeLayered === true ||
    (Array.isArray(input?.features) &&
      input.features.some((feature) => feature && Object.hasOwn(feature, '__ref')));
  // Normalize before migration: the hole migrations read and write tags through
  // the runtime accessors, so they must not see file-shaped keys.
  let project = runtimeInput ? input : withRuntimeTags(input);
  if (hasLegacyMultipolygonHoles(project) || hasAtlasHoles) {
    // Migration mutates a detached copy. A live handle's computed property view
    // is not cloned by structuredClone, so materialize it first; otherwise the
    // migration (and the serialized file) would lose editor-only values.
    project = liveRuntime
      ? cloneRuntimeProject(project)
      : structuredClone(project);
    migrateLegacyMultipolygonHoles(project);
    migratePlanetAtlasMultipolygonHoles(project);
  }
  const entities = {
    osm: { nodes: {}, ways: {}, relations: {} },
    ofmp: { assemblies: {}, texts: {}, guides: {} },
  };
  const domain = {
    nodeMeta: {},
    osmMeta: {},
    ofmpMeta: {},
    featureOrder: [],
    // Remembered per-category authoring defaults are editor domain state.
    defaults: clone(project.defaults || {}),
  };
  const render = {
    entities: {},
    layers: {
      styles: clone(project.styles || {}),
      display: pruneUndefined(clone(project.extensions?.display || {})),
      stylePolicies: clone(project.extensions?.stylePolicies || {}),
      styleTheme: clone(project.extensions?.styleTheme || {}),
    },
    assets: {
      references: clone(project.references || []),
    },
  };
  const nativeAssemblies = nativeAssemblyRecords(project);

  // One OSM node carries exactly one point feature's tags. Ways may share a
  // node, but a second point feature on the same node is not representable.
  const pointTagsByNode = new Map();
  for (const feature of project.features || []) {
    if (feature.geometry !== 'point' || isTextFeature(feature)) continue;
    const nodeId = feature.nodes?.[0];
    if (!nodeId) continue;
    if (pointTagsByNode.has(nodeId))
      throw Error('同一节点上存在多个点要素，请先分离后再保存');
    pointTagsByNode.set(nodeId, osmViewOf(feature, { legacyViewWins: !liveRuntime }).tags);
  }

  // Imported SVG source geometry is immutable until materialized. Share both
  // its node-id arrays and the node objects themselves across undo states so
  // the source spatial tree can be reused instead of rebuilt.
  const sharedNodeIds = new Set();
  for (const feature of project.features || []) {
    if (!feature.extensions?.svgSource) continue;
    for (const id of feature.nodes || []) sharedNodeIds.add(id);
    for (const ring of feature.holes || []) for (const id of ring) sharedNodeIds.add(id);
  }

  for (const [id, node] of Object.entries(project.nodes || {})) {
    if (sharedNodeIds.has(id)) {
      entities.osm.nodes[id] = node.tags ? { ...node, tags: osmTagObject(node.tags) } : node;
      continue;
    }
    const nodeTags = pointTagsByNode.get(id) || {};
    const oid = oidOf(node);
    entities.osm.nodes[id] = {
      x: node.x,
      y: node.y,
      ...(oid !== null ? { oid } : {}),
      ...(node.osm ? { osm: clone(node.osm) } : {}),
      ...(hasKeys(nodeTags) ? { tags: nodeTags } : {}),
    };
    const rest = extra(node, NODE_KEYS);
    if (hasKeys(rest)) domain.nodeMeta[id] = { extra: rest };
  }

  for (const feature of project.features || []) {
    domain.featureOrder.push(feature.id);
    const baseMeta = {
      category: feature.category,
      geometry: feature.geometry,
      displayName: feature.name || undefined,
      extra: extra(feature, FEATURE_KEYS),
    };
    // Native entities have no OSM tags to carry these fields, so they keep the
    // full editor domain state in the domain layer.
    const nativeMeta = {
      ...baseMeta,
      properties: clone(domainValueObject(domainBag(feature))),
      level: feature.level,
      structure: feature.structure,
      spans: clone(feature.spans || []),
      routeMembers: clone(feature.routeMembers || []),
    };
    const { tags: osmTags, domainProperties } = osmViewOf(feature, {
      legacyViewWins: !liveRuntime,
    });
    const osmMetaEntry = {
      ...baseMeta,
      ...(hasKeys(domainProperties) ? { domainProperties } : {}),
      // Legacy aliases such as `elevated` have no OSM tag of their own; keep
      // them in the domain layer so a save/reload does not silently rename the
      // structure to `bridge`.
      ...(feature.structure && !['ground', 'bridge', 'tunnel'].includes(feature.structure)
        ? { structure: feature.structure }
        : {}),
      spans: nativeAssemblies[feature.id]?.kind === 'line'
        ? []
        : clone(feature.spans || []),
      routeMembers: clone(feature.routeMembers || []),
    };

    if (isTextFeature(feature)) {
      const anchor = feature.nodes?.[0] ? ref('node', feature.nodes[0]) : null;
      entities.ofmp.texts[feature.id] = {
        id: feature.id,
        kind: 'text',
        anchor,
        text: feature.name || osmTagObject(feature.tags).name || '',
        exportPolicy: feature.extensions?.exportPolicy || 'convertWithTags',
      };
      domain.ofmpMeta[nativeRef('text', feature.id)] = {
        ...nativeMeta,
        tags: osmTagObject(feature.tags),
        extensions: clone(feature.extensions || {}),
      };
      render.entities[nativeRef('text', feature.id)] = renderEntry(feature);
      continue;
    }

    if (feature.extensions?.smartRoad?.enabled) {
      const { smartRoad, smartFill, ...restExtensions } = feature.extensions || {};
      entities.ofmp.assemblies[feature.id] = nativeAssemblies[feature.id] || {
        id: feature.id,
        kind: 'roadAssembly',
        axis: { nodes: [...(feature.nodes || [])] },
        members: [],
        parameters: clone(smartRoad) || {},
        generator: clone(smartFill) || null,
        exportPolicy: 'flatten',
      };
      domain.ofmpMeta[nativeRef('assembly', feature.id)] = {
        ...nativeMeta,
        tags: osmTags,
        extensions: clone(restExtensions),
      };
      render.entities[nativeRef('assembly', feature.id)] = renderEntry(feature);
      continue;
    }

    if (feature.geometry === 'point') {
      const nodeId = feature.nodes?.[0];
      if (!nodeId) continue;
      domain.osmMeta[ref('node', nodeId)] = {
        ...osmMetaEntry,
        featureId: feature.id,
        point: true,
        holes: [],
        extensions: clone(feature.extensions || {}),
      };
      render.entities[ref('node', nodeId)] = renderEntry(feature);
      continue;
    }

    if (feature.geometry === 'line' || feature.geometry === 'polygon') {
      // Imported SVG source geometry is immutable and shared across undo
      // states until materialized; keep those array references so the source
      // spatial index can be reused instead of rebuilt.
      const shared = !!feature.extensions?.svgSource;
      entities.osm.ways[feature.id] = {
        id: feature.id,
        oid: oidOf(feature),
        nodes: shared ? feature.nodes : [...(feature.nodes || [])],
        closed: isAreaRing(feature),
        tags: osmTags,
        osm: osmMeta(feature.osm),
      };
      domain.osmMeta[ref('way', feature.id)] = {
        ...osmMetaEntry,
        extensions: clone(feature.extensions || {}),
      };
      render.entities[ref('way', feature.id)] = renderEntry(feature);
    }
  }

  // OSM-backed assemblies (line spans, platforms, turnouts, building groups,
  // scatter) share their id with the way/node they control. They add domain
  // parameters without creating a second feature on load.
  for (const [id, record] of Object.entries(nativeAssemblies))
    if (!entities.ofmp.assemblies[id]) entities.ofmp.assemblies[id] = record;

  for (const relation of project.relations || []) {
    const relationRef = ref('relation', relation.id);
    entities.osm.relations[relation.id] = {
      id: relation.id,
      oid: oidOf(relation),
      tags: relation.tags ? osmTagObject(relation.tags) : { type: relation.type },
      // Legacy `{a,b}` administrative relations get a derived member mirror on
      // every save, so a planet remap of `a`/`b` can never leave stale members.
      members: relationMembers(project, relation),
      osm: osmMeta(relation.osm),
    };
    domain.osmMeta[relationRef] = {
      category: relation.category || relationAreaCategory(relation) || relationTypeOf(relation),
      properties: clone(relation.properties || {}),
      name: relation.name || undefined,
      legacy: {
        type: relation.type,
        ...(relation.a !== undefined ? { a: relation.a } : {}),
        ...(relation.b !== undefined ? { b: relation.b } : {}),
      },
      extensions: clone(relation.extensions || {}),
      extra: extra(relation, RELATION_KEYS),
    };
    render.entities[relationRef] = renderEntry(relation);
  }

  const guides = project.extensions?.engineeringGuides;
  if (guides && typeof guides === 'object') {
    for (const [scope, list] of Object.entries(guides)) {
      if (!Array.isArray(list)) continue;
      list.forEach((guide, index) => {
        const id = guide?.id || `guide-${scope}-${index}`;
        entities.ofmp.guides[id] = {
          id,
          kind: 'guide',
          scope,
          geometry: clone(guide),
          exportPolicy: guide?.exportPolicy || 'skip',
        };
      });
    }
  }

  const { display, stylePolicies, styleTheme, engineeringGuides, ...extensions } =
    project.extensions || {};
  if (extensions.planetAtlas)
    extensions.planetAtlas = fileShapedAtlas(extensions.planetAtlas);

  return {
    format: 'ofmp',
    schemaVersion: FILE_SCHEMA_VERSION,
    dataModelVersion: DATA_MODEL_VERSION,
    id: project.id,
    name: project.name,
    coordinateSystem: clone(project.coordinateSystem),
    extent: clone(project.extent),
    entities,
    domain,
    render,
    extensions,
  };
}

export function serializeProject(project) {
  return JSON.stringify(toLayeredProject(project), null, 2);
}

/**
 * Rehydrate the layered file into the flat runtime project.
 */
export function fromLayeredProject(data) {
  return flattenLayeredProject(data);
}

/**
 * Rehydrate the layered file into the legacy flat object. Kept as the
 * normalization step for migrations and v1 files.
 */
export function flattenLayeredProject(data) {
  if (!isLayeredProject(data)) return data;

  const domain = data.domain || {};
  const render = data.render || {};
  const renderEntities = render.entities || {};
  const nodes = {};

  for (const [id, node] of Object.entries(data.entities?.osm?.nodes || {})) {
    const meta = domain.nodeMeta?.[id] || {};
    nodes[id] = {
      x: node.x,
      y: node.y,
      ...(clone(meta.extra) || {}),
      ...(Number.isFinite(node.oid) ? { oid: node.oid } : {}),
      ...(node.osm ? { osm: clone(node.osm) } : {}),
    };
  }

  const features = [];
  const add = (feature) => {
    if (feature?.id) features.push(feature);
  };
  const styleOf = (key) => renderEntities[key] || {};

  for (const [id, way] of Object.entries(data.entities?.osm?.ways || {})) {
    const meta = domain.osmMeta?.[ref('way', id)] || {};
    const style = styleOf(ref('way', id));
    const tags = clone(way.tags || {});
    add({
      id,
      category: meta.category,
      geometry: meta.geometry || 'line',
      nodes: [...(way.nodes || [])],
      holes: clone(way.holes ?? meta.holes ?? []),
      name: meta.displayName || tags.name || '',
      level: levelOfTags(tags, meta.level),
      structure: structureOfTags(tags, meta.structure),
      style: clone(style.style || {}),
      styleRanges: clone(style.styleRanges || []),
      label: clone(style.label || {}),
      display: clone(style.display || {}),
      tags,
      properties: clone(meta.domainProperties ?? meta.properties ?? {}),
      spans: clone(meta.spans || []),
      routeMembers: clone(meta.routeMembers || []),
      extensions: clone(meta.extensions || {}),
      ...(clone(meta.extra) || {}),
      ...(Number.isFinite(way.oid) ? { oid: way.oid } : {}),
      ...(way.osm ? { osm: clone(way.osm) } : {}),
    });
  }

  for (const [key, meta] of Object.entries(domain.osmMeta || {})) {
    if (!meta?.point || !key.startsWith('osm:node:')) continue;
    const nodeId = key.slice('osm:node:'.length);
    const node = data.entities?.osm?.nodes?.[nodeId];
    if (!node) continue;
    const style = styleOf(key);
    const tags = clone(node.tags || {});
    add({
      id: meta.featureId || nodeId,
      category: meta.category,
      geometry: 'point',
      nodes: [nodeId],
      holes: [],
      name: meta.displayName || tags.name || '',
      level: levelOfTags(tags, meta.level),
      structure: structureOfTags(tags, meta.structure),
      style: clone(style.style || {}),
      styleRanges: clone(style.styleRanges || []),
      label: clone(style.label || {}),
      display: clone(style.display || {}),
      tags,
      properties: clone(meta.domainProperties ?? meta.properties ?? {}),
      spans: [],
      routeMembers: [],
      extensions: clone(meta.extensions || {}),
      ...(clone(meta.extra) || {}),
    });
  }

  for (const [id, assembly] of Object.entries(data.entities?.ofmp?.assemblies || {})) {
    // A line/platform/turnout/building/scatter assembly is a domain mirror of an
    // OSM entity that is already restored from `entities.osm`. Only the
    // road centreline assembly owns a separate native feature.
    const kind = assembly.kind || 'roadAssembly';
    if (kind !== 'roadAssembly') {
      if (kind === 'line') {
        const target = features.find((feature) => feature.id === id);
        if (target) target.spans = clone(assembly.parameters?.spans || []);
      }
      continue;
    }
    const meta = domain.ofmpMeta?.[nativeRef('assembly', id)] || {};
    const style = styleOf(nativeRef('assembly', id));
    add({
      id,
      category: meta.category,
      geometry: meta.geometry || 'line',
      nodes: [...(assembly.axis?.nodes || [])],
      holes: [],
      name: meta.displayName || meta.tags?.name || '',
      level: meta.level ?? 0,
      structure: meta.structure ?? 'ground',
      style: clone(style.style || {}),
      styleRanges: clone(style.styleRanges || []),
      label: clone(style.label || {}),
      display: clone(style.display || {}),
      tags: clone(meta.tags || {}),
      properties: clone(meta.properties || {}),
      spans: clone(meta.spans || []),
      routeMembers: clone(meta.routeMembers || []),
      extensions: {
        ...clone(meta.extensions || {}),
        ...(hasKeys(assembly.parameters)
          ? { smartRoad: clone(assembly.parameters) }
          : meta.smartRoad ? { smartRoad: clone(meta.smartRoad) } : {}),
        ...(assembly.generator ? { smartFill: clone(assembly.generator) } : {}),
      },
      ...(clone(meta.extra) || {}),
    });
  }

  for (const [id, text] of Object.entries(data.entities?.ofmp?.texts || {})) {
    const meta = domain.ofmpMeta?.[nativeRef('text', id)] || {};
    const style = styleOf(nativeRef('text', id));
    const nodeId = text.anchor?.startsWith('osm:node:')
      ? text.anchor.slice('osm:node:'.length)
      : null;
    const extensions = clone(meta.extensions || {});
    if (text.exportPolicy && text.exportPolicy !== 'convertWithTags')
      extensions.exportPolicy = text.exportPolicy;
    else delete extensions.exportPolicy;
    add({
      id,
      category: meta.category,
      geometry: 'point',
      nodes: nodeId ? [nodeId] : [],
      holes: [],
      name: text.text || meta.displayName || '',
      level: meta.level ?? 0,
      structure: meta.structure ?? 'ground',
      style: clone(style.style || {}),
      styleRanges: clone(style.styleRanges || []),
      label: clone(style.label || {}),
      display: clone(style.display || {}),
      tags: clone(meta.tags || {}),
      properties: clone(meta.properties || {}),
      spans: [],
      routeMembers: [],
      extensions,
      ...(clone(meta.extra) || {}),
    });
  }

  for (const [id, point] of Object.entries(data.entities?.ofmp?.points || {})) {
    // Compatibility with v6 files written while point features had their own
    // native table; the node key is authoritative again.
    const meta = domain.ofmpMeta?.[nativeRef('point', id)] || {};
    const style = styleOf(nativeRef('point', id));
    const nodeId = point.anchor?.startsWith('osm:node:')
      ? point.anchor.slice('osm:node:'.length)
      : null;
    const tags = hasKeys(meta.tags)
      ? clone(meta.tags)
      : clone(data.entities?.osm?.nodes?.[nodeId]?.tags || {});
    add({
      id,
      category: meta.category,
      geometry: 'point',
      nodes: nodeId ? [nodeId] : [],
      holes: [],
      name: meta.displayName || tags.name || '',
      level: levelOfTags(tags, meta.level),
      structure: structureOfTags(tags, meta.structure),
      style: clone(style.style || {}),
      styleRanges: clone(style.styleRanges || []),
      label: clone(style.label || {}),
      display: clone(style.display || {}),
      tags,
      properties: clone(meta.domainProperties ?? meta.properties ?? {}),
      spans: clone(meta.spans || []),
      routeMembers: [],
      extensions: clone(meta.extensions || {}),
      ...(clone(meta.extra) || {}),
    });
  }

  const order = new Map((domain.featureOrder || []).map((id, index) => [id, index]));
  features.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));

  const relations = [];
  for (const [id, relation] of Object.entries(data.entities?.osm?.relations || {})) {
    const meta = domain.osmMeta?.[ref('relation', id)] || {};
    const legacy = meta.legacy || {};
    const type = legacy.type || relation.tags?.type;
    relations.push({
      id,
      ...(type ? { type } : {}),
      ...(legacy.a !== undefined ? { a: legacy.a } : {}),
      ...(legacy.b !== undefined ? { b: legacy.b } : {}),
      ...(meta.name ? { name: meta.name } : {}),
      ...(meta.category ? { category: meta.category } : {}),
      properties: clone(meta.properties || {}),
      style: clone(styleOf(ref('relation', id)).style || {}),
      styleRanges: clone(styleOf(ref('relation', id)).styleRanges || []),
      label: clone(styleOf(ref('relation', id)).label || {}),
      display: clone(styleOf(ref('relation', id)).display || {}),
      ...(hasKeys(relation.tags) ? { tags: clone(relation.tags) } : {}),
      ...(relation.members?.length ? { members: clone(relation.members) } : {}),
      ...(Number.isFinite(relation.oid) ? { oid: relation.oid } : {}),
      ...(relation.osm ? { osm: clone(relation.osm) } : {}),
      ...(hasKeys(meta.extensions) ? { extensions: clone(meta.extensions) } : {}),
      ...(clone(meta.extra) || {}),
    });
  }

  const engineeringGuides = {};
  for (const guide of Object.values(data.entities?.ofmp?.guides || {})) {
    (engineeringGuides[guide.scope] ??= []).push(clone(guide.geometry));
  }

  return {
    format: 'ofmp',
    schemaVersion: FILE_SCHEMA_VERSION,
    dataModelVersion: DATA_MODEL_VERSION,
    id: data.id,
    name: data.name,
    coordinateSystem: clone(data.coordinateSystem),
    extent: clone(data.extent),
    nodes,
    features,
    references: clone(render.assets?.references || []),
    relations,
    styles: clone(render.layers?.styles || {}),
    defaults: clone(data.domain?.defaults ?? data.defaults ?? {}),
    extensions: {
      ...clone(data.extensions || {}),
      ...(render.layers?.display ? { display: clone(render.layers.display) } : {}),
      ...(render.layers?.stylePolicies ? { stylePolicies: clone(render.layers.stylePolicies) } : {}),
      ...(render.layers?.styleTheme ? { styleTheme: clone(render.layers.styleTheme) } : {}),
      ...(Object.keys(engineeringGuides).length ? { engineeringGuides } : {}),
    },
  };
}
