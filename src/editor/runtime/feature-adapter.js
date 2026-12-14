import { isTextFeature } from '../model/catalog.js';
import { detachFeature } from '../model/detach.js';
import { ensureProperties, osmViewOf, propertyView } from '../model/properties.js';
import {
  osmTagMap,
  read,
  runtimeOsmTags,
} from '../entities/tag-keys.js';
import { freeTag } from '../model/field-schema.js';
import { ofmpRef, osmRef, parseRef } from '../entities/ref.js';
import { entityRecord, listRefs, removeEntity } from './layered-runtime.js';

const tagPresent = (value) => value != null && value !== '' && value !== 'no' && value !== 'false';
const EMPTY_HOLES = [];

// Fields with an explicit layer home. Anything else on a flat feature record is
// editor metadata (openPath, attachment, generator marks…) which lives in the
// domain record's `extra` bag so it survives save, copy and undo unchanged.
const FEATURE_KEYS = new Set([
  'id', 'category', 'geometry', 'nodes', 'holes', 'name', 'level', 'structure',
  'style', 'styleRanges', 'label', 'display', 'tags', 'properties',
  'spans', 'routeMembers', 'extensions', 'oid', 'osm',
]);
const extraOf = (record) =>
  Object.fromEntries(Object.entries(record || {}).filter(([key]) => !FEATURE_KEYS.has(key)));
const hasKeys = (value) => value && Object.keys(value).length > 0;

const define = (target, key, get, set) => {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get,
    ...(set ? { set } : {}),
  });
};
const hidden = (target, key, value) =>
  Object.defineProperty(target, key, { value, enumerable: false, writable: true, configurable: true });
// The domain bag is the only writable storage behind the computed `properties`
// view. Keep it non-enumerable so cloning/saving a handle never persists it.
const bindDomainBag = (feature, domain) =>
  Object.defineProperty(feature, '__domainBag', {
    get: () => domain.properties,
    enumerable: false,
    configurable: true,
  });
// A handle is a live view, not a record: `properties` is no longer stored as an
// accessor. JSON serialization still materializes the computed view so saved,
// compared and copied shapes keep every editor-only value. `structuredClone`
// bypasses `toJSON`, so detaching boundaries call `propertyView()` explicitly.
const bindJsonView = (feature) =>
  Object.defineProperty(feature, 'toJSON', {
    value() {
      return { ...this, properties: propertyView(this) };
    },
    enumerable: false,
    configurable: true,
  });

// Bindings start with only a style slot so "no authored appearance" stays
// distinguishable from "empty appearance" on freshly created features.
const ensureRender = (project, ref) =>
  (((((project.render ??= {}).entities) ??= {})[ref]) ??= { style: {} });

function bindRender(feature, render) {
  define(feature, 'style', () => (render.style ??= {}), (value) => { render.style = value || {}; });
  // Absent appearance stays absent, matching the flat feature contract that
  // distinguishes "authored" zoom ranges/labels from defaults.
  define(feature, 'styleRanges', () => render.styleRanges, (value) => { render.styleRanges = value; });
  define(feature, 'label', () => render.label, (value) => { render.label = value; });
  define(feature, 'display', () => render.display, (value) => { render.display = value; });
}

// Expose persisted editor-only fields as live props; new keys added at runtime
// stay ordinary props and are picked up by the writer as extras again.
function bindExtras(feature, domain) {
  const extra = domain.extra;
  if (!extra) return;
  for (const key of Object.keys(extra)) {
    if (FEATURE_KEYS.has(key) || Object.hasOwn(feature, key)) continue;
    define(feature, key, () => extra[key], (value) => { extra[key] = value; });
  }
}

function bindOsmTags(feature, tags, domain = null) {
  const map = osmTagMap(tags);
  define(feature, 'tags', () => tags, (value) => {
    Object.keys(tags).forEach((key) => delete tags[key]);
    Object.assign(tags, value || {});
  });
  define(feature, 'level', () => {
    const level = Number.parseInt(map.get('layer'), 10);
    return Number.isFinite(level) ? level : 0;
  }, (value) => {
    if (!Number.isFinite(value) || value === 0) map.delete('layer');
    else map.set('layer', String(value));
  });
  define(feature, 'structure', () =>
    domain?.structure ?? (tagPresent(map.get('tunnel')) ? 'tunnel' : tagPresent(map.get('bridge')) ? 'bridge' : 'ground'), (value) => {
    if (value === 'elevated') {
      // Legacy synonym used by footbridges; OSM still only knows bridge=yes.
      if (domain) domain.structure = 'elevated';
      map.set('bridge', 'yes');
      map.delete('tunnel');
    } else if (value === 'bridge') {
      if (domain) delete domain.structure;
      map.set('bridge', 'yes');
      map.delete('tunnel');
    } else if (value === 'tunnel') {
      if (domain) delete domain.structure;
      map.set('tunnel', 'yes');
      map.delete('bridge');
    } else {
      if (domain) delete domain.structure;
      map.delete('bridge');
      map.delete('tunnel');
    }
  });
}

function bindWay(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.osm.ways[parsed.id];
  if (!entity) return null;
  entity.nodes ??= [];
  entity.tags ??= {};
  const domain = (project.domain.osmMeta[ref] ??= { geometry: 'line' });
  domain.properties ??= structuredClone(domain.domainProperties || {});
  const assembly = project.entities?.ofmp?.assemblies?.[parsed.id];
  const spanOwner = assembly?.kind === 'line' ? (assembly.parameters ??= {}) : domain;
  const feature = {};
  bindDomainBag(feature, domain);
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => domain.geometry || 'line', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => entity.nodes, (value) => { entity.nodes = value; });
  define(feature, 'holes', () => entity.holes || EMPTY_HOLES, (value) => {
    if (value?.length) entity.holes = value;
    else delete entity.holes;
  });
  define(feature, 'oid', () => entity.oid ?? null, (value) => { entity.oid = value; });
  define(feature, 'osm', () => entity.osm ?? null, (value) => { entity.osm = value; });
  bindOsmTags(feature, entity.tags, domain);
  define(feature, 'name', () => domain.displayName ?? read(feature, freeTag('name')) ?? '', (value) => { domain.displayName = value; });
  define(feature, 'spans', () => (spanOwner.spans ??= []), (value) => { spanOwner.spans = value || []; });
  define(feature, 'routeMembers', () => (domain.routeMembers ??= []), (value) => { domain.routeMembers = value || []; });
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  bindExtras(feature, domain);
  bindJsonView(feature);
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function bindPoint(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.osm.nodes[parsed.id];
  if (!entity) return null;
  const domain = (project.domain.osmMeta[ref] ??= { geometry: 'point', point: true });
  domain.featureId ??= parsed.id;
  domain.tags ??= entity.tags ? { ...entity.tags } : {};
  domain.properties ??= structuredClone(domain.domainProperties || {});
  const nodes = [parsed.id];
  const feature = {};
  bindDomainBag(feature, domain);
  define(feature, 'id', () => domain.featureId, (value) => { domain.featureId = value; });
  define(feature, 'geometry', () => domain.geometry || 'point', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => nodes, (value) => {
    const next = value?.[0];
    if (!next || next === nodes[0]) return;
    const oldRef = osmRef('node', nodes[0]);
    const newRef = osmRef('node', next);
    project.domain.osmMeta[newRef] = domain;
    if (project.domain.osmMeta[oldRef] === domain) delete project.domain.osmMeta[oldRef];
    if (project.render.entities[oldRef]) {
      project.render.entities[newRef] = project.render.entities[oldRef];
      delete project.render.entities[oldRef];
    }
    nodes[0] = next;
    feature.__ref = newRef;
  });
  define(feature, 'holes', () => (domain.holes ??= []), (value) => { domain.holes = value || []; });
  define(feature, 'oid', () => entity.oid ?? null, (value) => { entity.oid = value; });
  define(feature, 'osm', () => entity.osm ?? null, (value) => { entity.osm = value; });
  bindOsmTags(feature, domain.tags, domain);
  define(feature, 'name', () => domain.displayName ?? read(feature, freeTag('name')) ?? '', (value) => { domain.displayName = value; });
  define(feature, 'spans', () => [], () => {});
  define(feature, 'routeMembers', () => [], () => {});
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  bindExtras(feature, domain);
  bindJsonView(feature);
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function anchorNode(project, entity) {
  if (!entity.anchor?.startsWith('osm:node:')) return null;
  return entity.anchor.slice('osm:node:'.length);
}

function bindText(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.ofmp.texts[parsed.id];
  if (!entity) return null;
  const domain = (project.domain.ofmpMeta[ref] ??= { geometry: 'point' });
  domain.properties ??= {};
  domain.tags ??= {};
  const nodeId = anchorNode(project, entity);
  const nodes = nodeId ? [nodeId] : [];
  const feature = {};
  bindDomainBag(feature, domain);
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => domain.geometry || 'point', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => nodes, (value) => {
    const next = value?.[0] ?? null;
    entity.anchor = next ? osmRef('node', next) : null;
    nodes.splice(0, nodes.length, ...(next ? [next] : []));
  });
  define(feature, 'holes', () => (domain.holes ??= []), (value) => { domain.holes = value || []; });
  define(feature, 'tags', () => domain.tags, (value) => { domain.tags = value || {}; });
  define(feature, 'name', () => domain.displayName ?? entity.text ?? '', (value) => {
    domain.displayName = value;
    entity.text = value;
  });
  define(feature, 'level', () => domain.level ?? 0, (value) => { domain.level = value; });
  define(feature, 'structure', () => domain.structure ?? 'ground', (value) => { domain.structure = value; });
  define(feature, 'spans', () => [], () => {});
  define(feature, 'routeMembers', () => [], () => {});
  define(feature, 'extensions', () => (domain.extensions ??= {}), (value) => { domain.extensions = value || {}; });
  bindRender(feature, ensureRender(project, ref));
  bindExtras(feature, domain);
  bindJsonView(feature);
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

function decorateAssemblyExtensions(extensions, entity) {
  Object.defineProperties(extensions, {
    smartRoad: {
      enumerable: true, configurable: true,
      get: () => entity.parameters,
      set: (value) => { entity.parameters = value; },
    },
    smartFill: {
      enumerable: true, configurable: true,
      get: () => entity.generator ?? undefined,
      set: (value) => { entity.generator = value ?? null; },
    },
  });
  return extensions;
}

function bindAssembly(project, ref) {
  const parsed = parseRef(ref);
  const entity = project.entities.ofmp.assemblies[parsed.id];
  if (!entity) return null;
  entity.axis ??= { nodes: [] };
  entity.axis.nodes ??= [];
  const domain = (project.domain.ofmpMeta[ref] ??= { geometry: 'line' });
  domain.properties ??= {};
  domain.tags ??= {};
  const feature = {};
  bindDomainBag(feature, domain);
  define(feature, 'id', () => entity.id);
  define(feature, 'geometry', () => domain.geometry || 'line', (value) => { domain.geometry = value; });
  define(feature, 'category', () => domain.category, (value) => { domain.category = value; });
  define(feature, 'nodes', () => entity.axis.nodes, (value) => { entity.axis.nodes = value; });
  define(feature, 'holes', () => (domain.holes ??= []), (value) => { domain.holes = value || []; });
  define(feature, 'oid', () => null, () => {});
  define(feature, 'osm', () => null, () => {});
  define(feature, 'tags', () => domain.tags, (value) => { domain.tags = value || {}; });
  define(feature, 'name', () => domain.displayName ?? read(feature, freeTag('name')) ?? '', (value) => { domain.displayName = value; });
  define(feature, 'level', () => domain.level ?? 0, (value) => { domain.level = value; });
  define(feature, 'structure', () => domain.structure ?? 'ground', (value) => { domain.structure = value; });
  define(feature, 'spans', () => (domain.spans ??= []), (value) => { domain.spans = value || []; });
  define(feature, 'routeMembers', () => (domain.routeMembers ??= []), (value) => { domain.routeMembers = value || []; });
  const extensions = (domain.extensions ??= {});
  decorateAssemblyExtensions(extensions, entity);
  define(feature, 'extensions', () => extensions, (value) => {
    // smartRoad/smartFill live in the assembly record, so an assigned
    // extensions object must move them there instead of just decorating over
    // the stale values.
    const { smartRoad, smartFill, ...rest } = value || {};
    if (smartRoad !== undefined) entity.parameters = smartRoad;
    if (smartFill !== undefined) entity.generator = smartFill ?? null;
    domain.extensions = decorateAssemblyExtensions(rest, entity);
  });
  bindRender(feature, ensureRender(project, ref));
  bindExtras(feature, domain);
  bindJsonView(feature);
  ensureProperties(feature);
  hidden(feature, '__ref', ref);
  return feature;
}

export function bindFeature(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  if (parsed.ns === 'osm' && parsed.kind === 'way') return bindWay(project, ref);
  if (parsed.ns === 'osm' && parsed.kind === 'node') return bindPoint(project, ref);
  if (parsed.ns === 'ofmp' && parsed.kind === 'text') return bindText(project, ref);
  if (parsed.ns === 'ofmp' && parsed.kind === 'assembly') return bindAssembly(project, ref);
  return null;
}

const isHandle = (value) => value && typeof value === 'object' && Object.hasOwn(value, '__ref');

/**
 * Detach a feature from its live layer bindings and return a plain record that
 * callers may freely mutate before inserting it again.
 *
 * Runtime shape: the computed author view is materialized explicitly because
 * `structuredClone()` cannot see the non-enumerable domain bag.
 */
export function cloneFeature(project, feature, { id } = {}) {
  return detachFeature(feature, {
    shape: 'runtime',
    id: id ?? crypto.randomUUID(),
  });
}

/**
 * A plain Array enriched with layer-aware mutation methods. Keeping the Array
 * prototype (instead of subclassing) matters: map/filter return plain arrays and
 * deep-equality checks against legacy `[feature]` literals keep working.
 */
function featureCollection(project, handles = []) {
  const collection = [];
  const syncOrder = () => {
    project.domain.featureOrder = collection.filter(Boolean).map((feature) => feature.id);
    hidden(project, '__features', collection);
  };
  // Resolve every item to a live handle (or keep null holes) without changing
  // the collection; each mutator decides where the results belong.
  const materialize = (items) =>
    items.map((item) => {
      if (item == null) return item;
      // A handle whose layer record was deleted (removed then re-inserted, a
      // common undo/merge pattern) must be written back from its snapshot.
      const live = isHandle(item) && entityRecord(project, item.__ref);
      if (live) return item;
      return adoptFeature(
        project,
        isHandle(item) ? cloneFeature(project, item, { id: item.id }) : item,
        { invalidate: false, siblings: items },
      );
    });
  Object.defineProperties(collection, {
    syncOrder: { value: syncOrder, configurable: true },
    add: {
      value: (...items) => {
        const inserted = materialize(items);
        for (const handle of inserted) Array.prototype.push.call(collection, handle);
        if (inserted.length) syncOrder();
        return inserted.filter(Boolean);
      },
      configurable: true,
    },
    push: {
      value: (...items) => {
        collection.add(...items);
        return collection.length;
      },
      configurable: true,
    },
    unshift: {
      value: (...items) => {
        const inserted = materialize(items);
        Array.prototype.unshift.apply(collection, inserted);
        syncOrder();
        return collection.length;
      },
      configurable: true,
    },
    splice: {
      value: (start, deleteCount, ...items) => {
        const removed = Array.prototype.splice.call(collection, start, deleteCount);
        for (const feature of removed) if (feature?.__ref) removeEntity(project, feature.__ref);
        const inserted = materialize(items);
        Array.prototype.splice.apply(collection, [start, 0, ...inserted]);
        syncOrder();
        return removed;
      },
      configurable: true,
    },
    pop: {
      value: () => {
        const feature = Array.prototype.pop.call(collection);
        if (feature?.__ref) removeEntity(project, feature.__ref);
        syncOrder();
        return feature;
      },
      configurable: true,
    },
    shift: {
      value: () => {
        const feature = Array.prototype.shift.call(collection);
        if (feature?.__ref) removeEntity(project, feature.__ref);
        syncOrder();
        return feature;
      },
      configurable: true,
    },
  });
  for (const handle of handles) Array.prototype.push.call(collection, handle);
  return collection;
}

/**
 * Transitional adapter: legacy editor code keeps receiving feature-shaped
 * objects, but every field is a live view over entities/domain/render. This is
 * removed once all subsystems address EntityRefs directly.
 */
export function materializeFeatures(project) {
  if (project.__features) return project.__features;
  const collection = featureCollection(project);
  for (const ref of listRefs(project)) {
    const handle = bindFeature(project, ref);
    if (handle) Array.prototype.push.call(collection, handle);
  }
  hidden(project, '__features', collection);
  return collection;
}

export function replaceFeatures(project, items) {
  const current = materializeFeatures(project);
  const next = items
    .map((item) => {
      if (item == null) return null;
      if (isHandle(item) && entityRecord(project, item.__ref)) return item;
      return adoptFeature(
        project,
        isHandle(item) ? cloneFeature(project, item, { id: item.id }) : item,
        { invalidate: false, siblings: items },
      );
    })
    .filter(Boolean);
  const keep = new Set(next.map((feature) => feature.__ref));
  for (const feature of current)
    if (feature?.__ref && !keep.has(feature.__ref)) removeEntity(project, feature.__ref);
  const collection = featureCollection(project, next);
  hidden(project, '__features', collection);
  project.domain.featureOrder = next.map((feature) => feature.id);
  return collection;
}

/**
 * Append flat records to a project and return the inserted features. In the
 * layered runtime every returned item is a live handle; a flat project returns
 * inserted copies so callers never mutate the records they handed in.
 */
export function addFeatures(project, items) {
  const features = project.features;
  if (features && typeof features.add === 'function') return features.add(...items);
  const inserted = structuredClone(items);
  features.push(...inserted);
  return inserted;
}

export function invalidateFeatures(project) {
  if (Object.hasOwn(project, '__features')) delete project.__features;
}

/**
 * Write a flat feature record (from tools, clipboard or import) into the three
 * runtime layers and return its bound handle.
 */
export function adoptFeature(project, record, { invalidate = true, siblings = null } = {}) {
  const id = record.id;
  if (!id) throw Error('新要素缺少 id');
  const geometry = record.geometry || 'line';
  // `record` is a plain input (tools, clipboard, import, or a detached clone).
  // The marker distinguishes an attached runtime record, whose domain bag is
  // authoritative, from file/tool input where `properties` may be the only
  // copy of an authored value. Tag keys are raw in both cases.
  const runtimeShaped = record.__runtimeTags === true;
  const runtimeTags = runtimeShaped ? record.tags || {} : runtimeOsmTags(record.tags || {});
  const { tags: fileTags, domainProperties } = osmViewOf(
    {
      ...record,
      tags: runtimeTags,
    },
    { legacyViewWins: !runtimeShaped },
  );
  const tags = runtimeOsmTags(fileTags);
  const extraFields = extraOf(record);
  const extraEntry = hasKeys(extraFields) ? { extra: structuredClone(extraFields) } : {};
  const structureEntry =
    record.structure && !['ground', 'bridge', 'tunnel'].includes(record.structure)
      ? { structure: record.structure }
      : {};
  const render = { style: structuredClone(record.style || {}) };
  if (record.styleRanges !== undefined) render.styleRanges = structuredClone(record.styleRanges);
  if (record.label !== undefined) render.label = structuredClone(record.label);
  if (record.display !== undefined) render.display = structuredClone(record.display);

  if (isTextFeature(record)) {
    const nodeId = record.nodes?.[0] ?? null;
    project.entities.ofmp.texts[id] = {
      id, kind: 'text', anchor: nodeId ? osmRef('node', nodeId) : null,
      text: record.name || osmTagMap(tags).get('name') || '',
      exportPolicy: record.extensions?.exportPolicy || 'convertWithTags',
    };
    project.domain.ofmpMeta[ofmpRef('text', id)] = {
      category: record.category, geometry: 'point',
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      level: record.level ?? 0, structure: record.structure ?? 'ground',
      tags: { ...runtimeTags },
      extensions: structuredClone(record.extensions || {}),
      ...extraEntry,
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ofmpRef('text', id)] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ofmpRef('text', id));
  }

  if (record.extensions?.smartRoad?.enabled) {
    const members = (siblings || project.__adoptSiblings || [])
      .filter((part) => part.extensions?.smartPart?.parent === id)
      .map((part) => ({
        role: part.extensions.smartPart.role || 'member',
        ref: part.geometry === 'point' ? osmRef('node', part.nodes?.[0]) : osmRef('way', part.id),
        refKind: part.geometry === 'point' ? 'node' : 'way',
        id: part.id,
      }));
    const { smartRoad, smartFill, ...rest } = record.extensions || {};
    project.entities.ofmp.assemblies[id] = {
      id, kind: 'roadAssembly', axis: { nodes: [...(record.nodes || [])] },
      members, parameters: structuredClone(smartRoad), generator: structuredClone(smartFill) || null,
      exportPolicy: 'flatten',
    };
    project.domain.ofmpMeta[ofmpRef('assembly', id)] = {
      category: record.category, geometry: 'line',
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      level: record.level ?? 0, structure: record.structure ?? 'ground',
      spans: structuredClone(record.spans || []),
      routeMembers: structuredClone(record.routeMembers || []),
      tags,
      extensions: structuredClone(rest),
      ...extraEntry,
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ofmpRef('assembly', id)] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ofmpRef('assembly', id));
  }

  if (geometry === 'point') {
    const nodeId = record.nodes?.[0];
    if (!nodeId) throw Error('点要素缺少节点');
    project.entities.osm.nodes[nodeId] ??= { x: 0, y: 0 };
    const ref = osmRef('node', nodeId);
    project.domain.osmMeta[ref] = {
      category: record.category, geometry: 'point', point: true, featureId: id,
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      domainProperties,
      tags: { ...tags },
      extensions: structuredClone(record.extensions || {}),
      ...extraEntry,
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ref] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ref);
  }

  if (geometry === 'line' || geometry === 'polygon') {
    project.entities.osm.ways[id] = {
      id, oid: record.oid ?? null,
      nodes: [...(record.nodes || [])],
      tags, osm: structuredClone(record.osm || null),
      ...(record.holes?.length ? { holes: structuredClone(record.holes) } : {}),
    };
    const ref = osmRef('way', id);
    project.domain.osmMeta[ref] = {
      category: record.category, geometry,
      displayName: record.name || undefined,
      properties: structuredClone(record.properties || {}),
      domainProperties,
      ...structureEntry,
      spans: structuredClone(record.spans || []),
      routeMembers: structuredClone(record.routeMembers || []),
      extensions: structuredClone(record.extensions || {}),
      ...extraEntry,
    };
    project.domain.featureOrder.push(id);
    project.render.entities[ref] = render;
    if (invalidate) invalidateFeatures(project);
    return bindFeature(project, ref);
  }

  throw Error('不支持的要素类型：' + record.category);
}
