import * as Y from '../../../assets/vendor/yjs/yjs.mjs';

// The collaboration channel synchronizes the editable map data, not local UI
// state.  Keep this list in one place so every peer runs the same filter.
export const COLLAB_ROOT_KEY = 'ofmp-collab';
export const COLLAB_LOCAL_ORIGIN = 'ofmp-collab-local';
export const COLLAB_REMOTE_ORIGIN = 'ofmp-collab-remote';
export const COLLAB_INIT_ORIGIN = 'ofmp-collab-init';

export const SHARED_DISPLAY_KEYS = Object.freeze([
  'styleRanges',
  'minZoom',
  'maxZoom',
  'styleLabelOverridesByLayer',
  'styleRevisionByLayer',
  'styleRevision',
  'pointTextStyleVersion',
  'drivingSide',
]);

// Project extension keys that are local preferences or local view state.
// planet*/terrain* are also excluded by prefix below.
const LOCAL_ONLY_EXTENSION_KEYS = new Set([
  'layers',
  'planet',
  'planetAtlas',
  'terrainSources',
  'terrainPlacement',
  'terrainPlaced',
  'terrainRebuiltTiles',
  'gridVisible',
  'svgSource',
  'svgTextBox',
  'platformTool',
  'railwayTool',
  'railwayLayout',
  'fill',
  'smartFill',
  'buildingGenerator',
  'transformPreferences',
  'referenceTransformPreferences',
  'engineeringSettings',
  'circle',
  'importPreferences',
  'drawingDefaults',
  'platformLocked',
  'activeLabelPlace',
  'smoothRealRailway',
  'layerOrder',
  '__ofmpStyleContext',
]);

// On adopting a host project, retain only harmless local editor preferences.
// View-state and old-project atlas/terrain/reference data are deliberately not
// carried into the newly adopted project.
const ADOPTED_LOCAL_EXTENSION_KEYS = new Set([
  'gridVisible',
  'platformTool',
  'railwayTool',
  'railwayLayout',
  'fill',
  'smartFill',
  'buildingGenerator',
  'transformPreferences',
  'referenceTransformPreferences',
  'engineeringSettings',
  'circle',
  'importPreferences',
  'drawingDefaults',
  'smoothRealRailway',
  'layerOrder',
]);

const FEATURE_LOCAL_EXTENSION_KEYS = new Set(['svgSource', 'svgTextBox']);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function cloneJson(value) {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (isPlainObject(value)) {
    const copy = {};
    for (const key of Object.keys(value)) {
      if (value[key] === undefined) continue;
      copy[key] = cloneJson(value[key]);
    }
    return copy;
  }
  return value;
}

function jsonEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => hasOwn(b, key) && jsonEqual(a[key], b[key]));
  }
  return false;
}

export function isSharedExtensionKey(key) {
  if (typeof key !== 'string' || key === 'display') return key === 'display';
  if (key.startsWith('__ofmp')) return false;
  if (key.startsWith('planet') || key.startsWith('terrain')) return false;
  return !LOCAL_ONLY_EXTENSION_KEYS.has(key);
}

function filterExtensions(extensions) {
  const source = isPlainObject(extensions) ? extensions : {};
  const result = {};
  for (const key of Object.keys(source)) {
    if (key === 'display') continue;
    if (!isSharedExtensionKey(key)) continue;
    const value = cloneJson(source[key]);
    if (value !== undefined) result[key] = value;
  }
  if (isPlainObject(source.display)) {
    const display = {};
    for (const key of SHARED_DISPLAY_KEYS) {
      if (hasOwn(source.display, key) && source.display[key] !== undefined) {
        display[key] = cloneJson(source.display[key]);
      }
    }
    if (Object.keys(display).length) result.display = display;
  }
  return result;
}

function filterFeature(feature) {
  const copy = cloneJson(feature);
  if (isPlainObject(copy.extensions)) {
    for (const key of FEATURE_LOCAL_EXTENSION_KEYS) delete copy.extensions[key];
    if (!Object.keys(copy.extensions).length) delete copy.extensions;
  }
  return copy;
}

function recordKey(record, index, prefix) {
  return record && typeof record.id === 'string' && record.id
    ? record.id
    : '__ofmp_' + prefix + '_' + index;
}

// Keep feature/relation order stable while allowing new records to be inserted
// without rewriting every existing record's order.
export function assignRecordOrders(keys, baselineSection) {
  const existing = keys.map((key) => {
    const order = baselineSection && baselineSection[key] ? baselineSection[key].__ofmpOrder : undefined;
    return Number.isFinite(order) ? order : null;
  });
  const present = existing.filter((order) => order !== null);
  const ascending = present.every((order, index) => index === 0 || order > present[index - 1]);
  if (!ascending) return keys.map((_, index) => (index + 1) * 1024);
  const result = existing.slice();
  for (let index = 0; index < keys.length; index++) {
    if (result[index] !== null) continue;
    let nextIndex = index + 1;
    while (nextIndex < keys.length && existing[nextIndex] === null) nextIndex++;
    const previous = index > 0 ? result[index - 1] : null;
    const next = nextIndex < keys.length ? existing[nextIndex] : null;
    if (previous !== null && next !== null) {
      if (next - previous <= 1e-6) {
        return keys.map((_, position) => (position + 1) * 1024);
      }
      result[index] = (previous + next) / 2;
    } else if (previous !== null) {
      result[index] = previous + 1024;
    } else if (next !== null) {
      result[index] = next - 1024;
    } else {
      result[index] = (index + 1) * 1024;
    }
  }
  return result;
}

export function extractProjectCore(project, baseline = null) {
  const source = project && typeof project === 'object' ? project : {};
  const features = {};
  const featureList = Array.isArray(source.features) ? source.features : [];
  const featureKeys = featureList.map((feature, index) => recordKey(feature, index, 'feature'));
  const featureOrders = assignRecordOrders(featureKeys, baseline && baseline.features);
  featureList.forEach((feature, index) => {
    const copy = filterFeature(feature);
    copy.__ofmpOrder = featureOrders[index];
    features[featureKeys[index]] = copy;
  });
  const relations = {};
  const relationList = Array.isArray(source.relations) ? source.relations : [];
  const relationKeys = relationList.map((relation, index) => recordKey(relation, index, 'relation'));
  const relationOrders = assignRecordOrders(relationKeys, baseline && baseline.relations);
  relationList.forEach((relation, index) => {
    const copy = cloneJson(relation);
    copy.__ofmpOrder = relationOrders[index];
    relations[relationKeys[index]] = copy;
  });
  return {
    format: source.format,
    schemaVersion: source.schemaVersion,
    id: source.id,
    name: source.name,
    coordinateSystem: cloneJson(source.coordinateSystem),
    extent: cloneJson(source.extent),
    nodes: isPlainObject(source.nodes) ? cloneJson(source.nodes) : {},
    features,
    relations,
    styles: isPlainObject(source.styles) ? cloneJson(source.styles) : {},
    defaults: isPlainObject(source.defaults) ? cloneJson(source.defaults) : {},
    extensions: filterExtensions(source.extensions),
  };
}

export function isSupportedProject(project) {
  return !!project && project.coordinateSystem?.type !== 'planet';
}

function createMapValue() {
  return new Y.Map();
}

function materializeYValue(value) {
  if (value instanceof Y.Map) {
    const object = {};
    for (const [key, child] of value.entries()) object[key] = materializeYValue(child);
    return object;
  }
  return cloneJson(value);
}

export function materializeCore(docOrMap) {
  const map = docOrMap instanceof Y.Doc ? docOrMap.getMap(COLLAB_ROOT_KEY) : docOrMap;
  return materializeYValue(map);
}

function syncTree(map, baseline, current, seeded = false) {
  let changed = false;
  if (!isPlainObject(current)) return false;
  const oldKeys = Object.keys(baseline);
  for (const key of oldKeys) {
    if (!hasOwn(current, key)) {
      if (map.has(key)) map.delete(key);
      delete baseline[key];
      changed = true;
    }
  }
  for (const key of Object.keys(current)) {
    const value = current[key];
    if (value === undefined) continue;
    const hadPrevious = hasOwn(baseline, key);
    const previous = baseline[key];
    if (isPlainObject(value)) {
      let child = map.get(key);
      if (child instanceof Y.Map) {
        if (!hadPrevious || !isPlainObject(previous)) {
          // A remote peer created this subtree before this side saw it.  Seed
          // the local baseline from the document so later local edits merge at
          // field level instead of replacing the remote subtree.
          baseline[key] = materializeYValue(child);
          if (syncTree(child, baseline[key], value)) changed = true;
        } else if (!jsonEqual(previous, value)) {
          if (syncTree(child, previous, value)) changed = true;
        }
      } else {
        if (child !== undefined) map.delete(key);
        const next = createMapValue();
        map.set(key, next);
        baseline[key] = {};
        syncTree(next, baseline[key], value);
        changed = true;
      }
    } else {
      if (!hadPrevious || !jsonEqual(previous, value)) {
        map.set(key, cloneJson(value));
        baseline[key] = cloneJson(value);
        changed = true;
      }
    }
  }
  return changed;
}

// Write the project's shared fields into the Y document, touching only values
// that changed relative to baseline.  baseline is updated in place to mirror
// the values last synchronized by this side.
export function syncProjectToDoc(doc, baseline, project) {
  const core = extractProjectCore(project, baseline);
  const root = doc.getMap(COLLAB_ROOT_KEY);
  let changed = false;
  doc.transact(() => {
    changed = syncTree(root, baseline, core);
  }, COLLAB_LOCAL_ORIGIN);
  return { core, changed };
}

export function createDocumentFromProject(project) {
  const doc = new Y.Doc();
  const baseline = {};
  const core = extractProjectCore(project, null);
  const root = doc.getMap(COLLAB_ROOT_KEY);
  doc.transact(() => {
    syncTree(root, baseline, core);
  }, COLLAB_INIT_ORIGIN);
  return { doc, baseline, core };
}

export function createEmptyDocument() {
  return { doc: new Y.Doc(), baseline: null };
}

export function resetBaseline(baseline, core) {
  for (const key of Object.keys(baseline)) delete baseline[key];
  const copy = cloneJson(core);
  for (const key of Object.keys(copy)) baseline[key] = copy[key];
  return baseline;
}

function orderedValues(section) {
  const entries = Object.entries(isPlainObject(section) ? section : {});
  entries.sort((a, b) => {
    const ao = Number(a[1]?.__ofmpOrder);
    const bo = Number(b[1]?.__ofmpOrder);
    const af = Number.isFinite(ao);
    const bf = Number.isFinite(bo);
    if (af && bf && ao !== bo) return ao - bo;
    if (af !== bf) return af ? -1 : 1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  return entries.map(([key, value]) => {
    const copy = cloneJson(value);
    delete copy.__ofmpOrder;
    return { key, value: copy };
  });
}

function localBaseExtensions(base, replace) {
  const source = isPlainObject(base && base.extensions) ? base.extensions : {};
  const result = {};
  for (const key of Object.keys(source)) {
    if (key === 'display') continue;
    if (isSharedExtensionKey(key)) continue;
    if (replace && !ADOPTED_LOCAL_EXTENSION_KEYS.has(key)) continue;
    result[key] = cloneJson(source[key]);
  }
  return result;
}

function localBaseDisplay(base) {
  const source = isPlainObject(base && base.extensions && base.extensions.display)
    ? base.extensions.display : {};
  const result = {};
  for (const key of Object.keys(source)) {
    if (SHARED_DISPLAY_KEYS.includes(key)) continue;
    if (key.startsWith('__ofmp')) continue;
    result[key] = cloneJson(source[key]);
  }
  return result;
}

export function buildProjectFromCore(core, baseProject, { replace = false } = {}) {
  const source = isPlainObject(core) ? core : {};
  const base = isPlainObject(baseProject) ? baseProject : {};
  const baseExt = isPlainObject(base.extensions) ? base.extensions : {};
  const baseDisplay = isPlainObject(baseExt.display) ? baseExt.display : {};
  const sharedExtensions = filterExtensions(source.extensions);
  const localExtensions = localBaseExtensions(base, replace);
  const localDisplay = localBaseDisplay(base);
  // Keep each peer's own reference-image bindings on its local objects.  The
  // synced core deliberately strips SVG source data, so without this merge a
  // remote edit would detach the host's own SVG-origin features.  Adopting the
  // host project (replace) does not retain the guest's old SVG bindings.
  const baseFeatureExtensions = new Map();
  if (!replace && Array.isArray(base.features)) {
    for (const feature of base.features) {
      if (feature && typeof feature.id === 'string' && isPlainObject(feature.extensions)) {
        baseFeatureExtensions.set(feature.id, feature.extensions);
      }
    }
  }
  const extensions = {};
  for (const key of Object.keys(sharedExtensions)) {
    if (key === 'display') continue;
    extensions[key] = cloneJson(sharedExtensions[key]);
  }
  for (const key of Object.keys(localExtensions)) {
    if (key in extensions) continue;
    extensions[key] = localExtensions[key];
  }
  const display = { ...localDisplay };
  if (isPlainObject(sharedExtensions.display)) {
    for (const key of Object.keys(sharedExtensions.display)) display[key] = cloneJson(sharedExtensions.display[key]);
  }
  extensions.display = display;
  const styles = isPlainObject(source.styles) ? cloneJson(source.styles) : {};
  const project = {
    format: source.format,
    schemaVersion: source.schemaVersion,
    id: source.id,
    name: source.name,
    coordinateSystem: cloneJson(source.coordinateSystem),
    extent: cloneJson(source.extent),
    nodes: isPlainObject(source.nodes) ? cloneJson(source.nodes) : {},
    features: orderedValues(source.features).map(({ value }) => {
      if (isPlainObject(value.extensions)) {
        for (const localKey of FEATURE_LOCAL_EXTENSION_KEYS) delete value.extensions[localKey];
      }
      const localFeatureExtensions = value && typeof value.id === 'string' ? baseFeatureExtensions.get(value.id) : null;
      if (localFeatureExtensions) {
        for (const localKey of FEATURE_LOCAL_EXTENSION_KEYS) {
          if (!hasOwn(localFeatureExtensions, localKey)) continue;
          if (!isPlainObject(value.extensions)) value.extensions = {};
          if (!hasOwn(value.extensions, localKey)) value.extensions[localKey] = cloneJson(localFeatureExtensions[localKey]);
        }
      }
      if (isPlainObject(value.extensions) && !Object.keys(value.extensions).length) delete value.extensions;
      return value;
    }),
    references: replace ? [] : cloneJson(Array.isArray(base.references) ? base.references : []),
    relations: orderedValues(source.relations).map(({ value }) => value),
    styles,
    defaults: isPlainObject(source.defaults) ? cloneJson(source.defaults) : {},
    extensions,
  };
  Object.defineProperty(display, '__ofmpBaselineRanges', {
    value: display.styleRanges || {},
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(display, '__ofmpBaselineStyles', {
    value: cloneJson(styles),
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return project;
}

export function encodeDocumentState(doc) {
  return Y.encodeStateAsUpdate(doc);
}

export function applyDocumentUpdate(doc, update, origin = COLLAB_REMOTE_ORIGIN) {
  if (!(update instanceof Uint8Array)) throw new TypeError('Collaboration update must be a Uint8Array');
  Y.applyUpdate(doc, update, origin);
}

export function createProjectDocument(project) {
  return createDocumentFromProject(project);
}
