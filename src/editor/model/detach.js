import {
  domainBag,
  domainValueObject,
  osmTagObject,
} from '../entities/tag-keys.js';
import { propertyView } from './properties.js';

const SHAPES = new Set(['runtime', 'authored']);

/**
 * Materialize the detached values a handle would lose when it becomes a plain
 * record.
 *
 * `structuredClone()` and object spread only copy enumerable own fields, so the
 * non-enumerable `__domainBag` behind `propertyView()` never reaches the copy.
 * Every detach boundary must choose one shape explicitly:
 *
 * - `runtime`: write the computed author view (tags + domain + defaults) so the
 *   record can be adopted back into a live project.
 * - `authored`: write only authored domain values. Use for file-shaped records
 *   and semantic inheritance, where defaults must not become stored values.
 *
 * `record` is the caller's (possibly transformed) clone; this function only
 * fills the tag/domain side and never mutates `feature` or geometry.
 */
export function materializeDetachedValues(feature, record, { shape } = {}) {
  if (!SHAPES.has(shape)) throw Error(`未知的 detach 形状：${shape}`);
  if (!record || typeof record !== 'object')
    throw Error('detach 需要一个可写的普通记录');
  if (feature?.tags) record.tags = osmTagObject(feature.tags);
  if (shape === 'runtime') {
    record.properties = propertyView(feature);
    return record;
  }
  const authored = domainValueObject(domainBag(feature));
  if (Object.keys(authored).length) record.properties = authored;
  else delete record.properties;
  return record;
}

/**
 * Clone a live handle (or a plain record) into a detached, mutable record.
 *
 * Use `runtime` for clipboard/split/merge results that will be re-adopted;
 * use `authored` for records crossing a file or inheritance boundary. Callers
 * still own id/ref remapping and geometry transforms.
 */
export function detachFeature(feature, { shape, id } = {}) {
  if (!feature || typeof feature !== 'object')
    throw Error('detach 需要一个要素或普通记录');
  if (!shape) throw Error('detachFeature requires a shape parameter');
  const record = structuredClone(feature);
  delete record.__ref;
  if (id !== undefined) record.id = id;
  return materializeDetachedValues(feature, record, { shape });
}
