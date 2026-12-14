import { domainBag, domainValueObject, osmTagObject, read, write } from '../../editor/entities/tag-keys.js';
import { resolveField } from '../../editor/model/field-schema.js';

const ONEWAY = { kind: 'tag', key: 'oneway', defaultValue: 'no' };
const LANES = { kind: 'tag', key: 'lanes', defaultValue: 2 };
const fieldOf = (feature, key, fallback) => resolveField(feature.category, key) || fallback;

// Semantic inheritance is shared by saved paths and runtime-only bands.
// A UUID supplies a stable, unbiased side for an odd remaining lane; repainting
// or changing another property must not swap that lane between carriageways.
export function smartBandProperties(source, band) {
  // Authored values only: tags plus the editor domain bag. Declared defaults are
  // not copied onto a band, so an inherited clear cannot appear from nothing.
  const properties = { ...osmTagObject(source.tags), ...domainValueObject(domainBag(source)) };
  const oneway = band.direction ?? read(source, fieldOf(source, 'oneway', ONEWAY));
  properties.oneway = oneway;
  const lanes = read(source, fieldOf(source, 'lanes', LANES));
  if (band.role === 'main' && ['forward', 'backward'].includes(band.id || band.band) && Number.isFinite(lanes)) {
    const parity = [...source.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 2;
    const extra = (band.id || band.band) === (parity ? 'forward' : 'backward');
    properties.lanes = Math.floor(lanes / 2) + (lanes % 2 && extra ? 1 : 0);
  }
  return properties;
}
export function syncSmartRoadProperty(project, source, key, field = null) {
  if (!source.extensions?.smartRoad?.enabled || ['oneway', 'driving_side', 'highway'].includes(key)) return;
  for (const child of project.features || []) {
    const part = [child.extensions?.smartPart, ...(child.extensions?.additionalSmartParts || [])].find(
      (p) => p?.parent === source.id,
    );
    if (!part) continue;
    const inherited = smartBandProperties(source, part);
    const value = inherited[key];
    if (value === undefined) continue;
    write(child, field || resolveField(child.category, key) || { kind: 'properties', key }, value);
  }
}
