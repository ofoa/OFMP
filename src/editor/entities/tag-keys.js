/**
 * Runtime key namespaces.
 *
 * The live runtime and the persisted .ofmp/.osm formats both use raw OSM tag
 * keys. The `osm:` / `ofmp:` prefixes survive only as a legacy migration for
 * pre-C history states and named snapshots; live code must never add them.
 *
 * `stripLegacyOsmPrefix()` is the one-way migration helper. Never run it on
 * current or file data: after the namespace was removed, `osm:` is a legal
 * OSM key prefix and a second strip would corrupt it.
 */
export const OSM_NAMESPACE = 'osm:';
export const OFMP_NAMESPACE = 'ofmp:';

export const isOsmKey = (key) =>
  typeof key === 'string' && key.startsWith(OSM_NAMESPACE);
export const isOfmpKey = (key) =>
  typeof key === 'string' && key.startsWith(OFMP_NAMESPACE);

/** Legacy raw key -> `osm:`-prefixed key. Only for old artifacts/tests. */
export const osmKey = (rawKey) => OSM_NAMESPACE + rawKey;
/** Legacy raw key -> `ofmp:`-prefixed key. Only for old artifacts/tests. */
export const ofmpKey = (rawKey) => OFMP_NAMESPACE + rawKey;

/** Legacy prefixed key -> raw key. Removes exactly one prefix. */
export function rawOsmKey(key) {
  if (!isOsmKey(key)) throw Error(`OSM 键缺少 ${OSM_NAMESPACE} 前缀：${key}`);
  return key.slice(OSM_NAMESPACE.length);
}
/** Runtime domain key -> raw key. Removes exactly one prefix. */
export function rawOfmpKey(key) {
  if (!isOfmpKey(key)) throw Error(`领域键缺少 ${OFMP_NAMESPACE} 前缀：${key}`);
  return key.slice(OFMP_NAMESPACE.length);
}

/**
 * Strip exactly one legacy runtime `osm:` prefix from tag keys.
 *
 * Pre-C history states and named snapshots keep some tag maps in the old
 * runtime namespace. They are migrated once on restore. Never apply this to
 * live or file data: after the runtime namespace is removed, `osm:` is a legal
 * OSM key prefix and a second strip would corrupt it.
 */
export function stripLegacyOsmPrefix(tags) {
  if (!tags || typeof tags !== 'object') return tags;
  for (const key of Object.keys(tags)) {
    if (!key.startsWith(OSM_NAMESPACE)) continue;
    const raw = key.slice(OSM_NAMESPACE.length);
    if (!Object.hasOwn(tags, raw)) tags[raw] = tags[key];
    delete tags[key];
  }
  return tags;
}

const ownEntries = (value) =>
  value && typeof value === 'object' ? Object.entries(value) : [];

/** File/OSM raw tags -> runtime canonical tags. Runtime keys are raw now. */
export function canonicalOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags));
}
/** Runtime canonical tags -> file/OSM raw tags. */
export function rawOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags));
}
/** File domain properties -> runtime canonical domain properties. */
export function canonicalDomainProperties(properties) {
  return Object.fromEntries(ownEntries(properties));
}
/** Runtime canonical domain properties -> file domain properties. */
export function rawDomainProperties(properties) {
  return Object.fromEntries(ownEntries(properties));
}

export function isCanonicalOsmTags() {
  return true;
}
export function isCanonicalDomainProperties() {
  return true;
}
export function assertOsmTags() {}
export function assertDomainProperties() {}

/**
 * Runtime accessors.
 *
 * The live runtime now stores the same raw keys as the persisted .ofmp/.osm
 * formats; the old `osm:` namespace only survives as a legacy migration for
 * pre-C history states and named snapshots. Keep every tag read/write behind
 * these functions so a future storage change stays a single edit.
 */
const runtimeOsmKey = (rawKey) => rawKey;
const runtimeOfmpKey = (rawKey) => rawKey;
const runtimeRawOsmKey = (key) => key;
const runtimeRawOfmpKey = (key) => key;

const getOsmTag = (tags, rawKey, fallback = undefined) => {
  const key = runtimeOsmKey(rawKey);
  return tags && Object.hasOwn(tags, key) ? tags[key] : fallback;
};
const hasOsmTag = (tags, rawKey) =>
  !!tags && Object.hasOwn(tags, runtimeOsmKey(rawKey));

function setOsmTag(tags, rawKey, value) {
  if (!tags || typeof tags !== 'object') throw Error(`无法写入 OSM 标签：${rawKey}`);
  tags[runtimeOsmKey(rawKey)] = value;
  return value;
}

function deleteOsmTag(tags, rawKey) {
  if (tags && typeof tags === 'object') delete tags[runtimeOsmKey(rawKey)];
}

export function clearOsmTags(tags) {
  if (tags && typeof tags === 'object') for (const key of Object.keys(tags)) delete tags[key];
}

/** Replace all OSM tags from a raw-key source. */
export function replaceOsmTags(tags, source) {
  clearOsmTags(tags);
  for (const [key, value] of ownEntries(source)) setOsmTag(tags, key, value);
  return tags;
}

/** Entries keyed by raw OSM names. */
export function osmTagEntries(tags) {
  return ownEntries(tags).map(([key, value]) => [runtimeRawOsmKey(key), value]);
}

/** Raw-key snapshot of the current runtime tags. */
export function osmTagObject(tags) {
  return Object.fromEntries(osmTagEntries(tags));
}

/**
 * File/raw tags -> runtime tags.
 *
 * Runtime and file shapes are identical now. Return a copy so callers cannot
 * mutate the stored map through a projected object.
 */
export function runtimeOsmTags(tags) {
  return Object.fromEntries(ownEntries(tags).map(([key, value]) => [runtimeOsmKey(key), value]));
}

const getDomainValue = (properties, rawKey, fallback = undefined) => {
  const key = runtimeOfmpKey(rawKey);
  return properties && Object.hasOwn(properties, key) ? properties[key] : fallback;
};
const hasDomainValue = (properties, rawKey) =>
  !!properties && Object.hasOwn(properties, runtimeOfmpKey(rawKey));

function setDomainValue(properties, rawKey, value) {
  if (!properties || typeof properties !== 'object')
    throw Error(`无法写入领域属性：${rawKey}`);
  properties[runtimeOfmpKey(rawKey)] = value;
  return value;
}

function deleteDomainValue(properties, rawKey) {
  if (properties && typeof properties === 'object')
    delete properties[runtimeOfmpKey(rawKey)];
}

export function replaceDomainValues(properties, source) {
  if (properties && typeof properties === 'object')
    for (const key of Object.keys(properties)) delete properties[key];
  for (const [key, value] of ownEntries(source)) setDomainValue(properties, key, value);
  return properties;
}

export function domainValueEntries(properties) {
  return ownEntries(properties).map(([key, value]) => [runtimeRawOfmpKey(key), value]);
}

export function domainValueObject(properties) {
  return Object.fromEntries(domainValueEntries(properties));
}

/**
 * The editor domain bag of a feature.
 *
 * Bound runtime handles expose the real bag through a non-enumerable
 * `__domainBag` getter; plain file-shaped records keep it in `properties`.
 * This is the only place that knows the difference, so every whole-bag reader
 * and writer goes through it instead of touching `feature.properties`.
 */
export function domainBag(feature) {
  if (!feature) return null;
  return feature.__domainBag || feature.properties || null;
}

/** Like `domainBag`, but creates the bag on plain records when it is missing. */
export function ensureDomainBag(feature) {
  if (!feature) return {};
  if (feature.__domainBag) return feature.__domainBag;
  return (feature.properties ??= {});
}

/**
 * Unified field accessors.
 *
 * Every call site decides once whether a field is an OSM tag, an editor-only
 * domain property, or a free tag; the descriptor carries that decision. `read`
 * is strictly single-home: it never consults the other map. Legacy flat files
 * are translated at the persistence boundary (`osmViewOf`), not here.
 *
 * `defaultValue` is optional. A missing default makes `read` return `undefined`
 * when the key is absent, which keeps "explicitly set?" checks working.
 */
const fieldDefault = (field) =>
  field && Object.hasOwn(field, 'defaultValue') ? field.defaultValue : undefined;

export function read(feature, field) {
  return field.kind === 'properties'
    ? getDomainValue(domainBag(feature), field.key, fieldDefault(field))
    : getOsmTag(feature.tags, field.key, fieldDefault(field));
}

export function write(feature, field, value) {
  if (field.kind === 'properties') {
    setDomainValue(ensureDomainBag(feature), field.key, value);
    return value;
  }
  const fallback = fieldDefault(field);
  const sameAsDefault =
    value === fallback || (fallback !== undefined && String(value) === String(fallback));
  const omitted = value === '' || value == null || sameAsDefault;
  if (omitted) deleteOsmTag(feature.tags, field.key);
  else setOsmTag(feature.tags, field.key, value);
  const bag = feature.__domainBag || feature.properties;
  if (!omitted) {
    // A tag value has exactly one home now; any legacy mirror is stale.
    if (bag) deleteDomainValue(bag, field.key);
  } else if (!sameAsDefault) {
    // An explicit clear is authoring state, not a tag. Keep it in the domain
    // bag so a reload shows the cleared field instead of the default.
    setDomainValue(ensureDomainBag(feature), field.key, value == null ? '' : value);
  } else if (bag) deleteDomainValue(bag, field.key);
  return value;
}

export function remove(feature, field) {
  if (field.kind === 'properties') {
    deleteDomainValue(domainBag(feature), field.key);
    return;
  }
  deleteOsmTag(feature.tags, field.key);
  deleteDomainValue(domainBag(feature), field.key);
}

/** Whether the field is present in its declared home. */
export function has(feature, field) {
  return field.kind === 'properties'
    ? hasDomainValue(domainBag(feature), field.key)
    : hasOsmTag(feature.tags, field.key);
}

/**
 * Read the authoring view of a field: the tag value, the explicit clear, or
 * the declared default. OSM semantics must still use `read()`; this entry is
 * for panels, remembered defaults and any code that needs the author's choice.
 */
export function readView(feature, field) {
  if (field.kind === 'properties')
    return getDomainValue(domainBag(feature), field.key, fieldDefault(field));
  if (has(feature, field)) return read(feature, field);
  const authored = getDomainValue(domainBag(feature), field.key, undefined);
  const fallback = fieldDefault(field);
  if (authored !== undefined) {
    const sameAsDefault =
      authored === fallback ||
      (fallback !== undefined && String(authored) === String(fallback));
    if (!sameAsDefault) return authored;
  }
  return fallback;
}

/**
 * Whole-map boundary adapters.
 *
 * These are for code that builds a layer from a raw map (persistence view,
 * feature binder). Ordinary business code must use `read/write/remove/has`.
 */
export function osmTagMap(tags) {
  return {
    get: (key, fallback) => getOsmTag(tags, key, fallback),
    set: (key, value) => {
      setOsmTag(tags, key, value);
      return value;
    },
    delete: (key) => deleteOsmTag(tags, key),
    has: (key) => hasOsmTag(tags, key),
    entries: () => osmTagEntries(tags),
  };
}

export function domainPropertyMap(properties) {
  return {
    get: (key, fallback) => getDomainValue(properties, key, fallback),
    set: (key, value) => {
      setDomainValue(properties, key, value);
      return value;
    },
    delete: (key) => deleteDomainValue(properties, key),
    has: (key) => hasDomainValue(properties, key),
    entries: () => domainValueEntries(properties),
  };
}

/**
 * Thin accessor over a raw-key object.
 *
 * Callers use raw OSM/domain keys (`name`, `flow`) and never spell a runtime
 * prefix. Use `OsmTagStore` for OSM tags and `DomainPropertyStore` for
 * editor-only domain values.
 */
export class KeyStore {
  constructor(namespace, data = {}) {
    this.namespace = namespace;
    this.data = data;
  }

  key(rawKey) {
    return this.namespace + rawKey;
  }

  get(rawKey, fallback = undefined) {
    const key = this.key(rawKey);
    return Object.hasOwn(this.data, key) ? this.data[key] : fallback;
  }

  set(rawKey, value) {
    this.data[this.key(rawKey)] = value;
    return this;
  }

  delete(rawKey) {
    return delete this.data[this.key(rawKey)];
  }

  has(rawKey) {
    return Object.hasOwn(this.data, this.key(rawKey));
  }

  /** Entries keyed by raw names. */
  entries() {
    return Object.entries(this.data).map(([key, value]) => [
      key.slice(this.namespace.length),
      value,
    ]);
  }

  keys() {
    return Object.keys(this.data).map((key) => key.slice(this.namespace.length));
  }

  /** Canonical object, suitable for runtime serialization. */
  canonicalObject() {
    return this.data;
  }

  /** Raw object, suitable for .ofmp/.osm persistence. */
  rawObject() {
    return Object.fromEntries(this.entries());
  }
}

export class OsmTagStore extends KeyStore {
  constructor(data = {}) {
    super('', data);
  }

  static fromRaw(rawTags) {
    return new OsmTagStore(canonicalOsmTags(rawTags));
  }

  static fromCanonical(tags) {
    assertOsmTags(tags);
    return new OsmTagStore(tags);
  }
}

export class DomainPropertyStore extends KeyStore {
  constructor(data = {}) {
    super('', data);
  }

  static fromRaw(rawProperties) {
    return new DomainPropertyStore(canonicalDomainProperties(rawProperties));
  }

  static fromCanonical(properties) {
    assertDomainProperties(properties);
    return new DomainPropertyStore(properties);
  }
}
