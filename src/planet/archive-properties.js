const payload = '__ofmpArchiveProperties';
import { replaceDomainValues } from '../editor/entities/tag-keys.js';

// A local edit or an exported crop needs the complete feature records. The
// overview only reads geometry and the ordinary small property fields.
export async function materializePlanetProperties(planet, features, read = globalThis.desktop?.readArchiveProperties) {
  const id = planet.extensions?.planetAtlas?.propertyArchiveId;
  if (!id) return;
  const pending = features.filter(feature => feature[payload]);
  if (pending.length && !read) throw Error('无法读取星球存档的外部属性');
  for (let start = 0; start < pending.length; start += 64) {
    const batch = pending.slice(start, start + 64);
    const records = await read(id, batch.map(feature => feature[payload]));
    for (const [index, feature] of batch.entries()) {
      replaceDomainValues((feature.properties ??= {}), {
        ...records[index],
        ...feature.properties,
      });
      delete feature[payload];
    }
  }
}
