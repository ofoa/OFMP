import { BASE_CATEGORIES } from '../model/catalog.js';
import { propertyFields } from '../model/properties.js';

const categoryOsm = new Map(BASE_CATEGORIES.map((c) => [c.id, c.osm]));
// Categories whose OSM meaning is implied by the layer name; the catalog
// leaves them untagged so the style editor owns their appearance.  The
// importer reuses this table, so a downloaded `landuse=residential` lands back
// on the `residential` layer instead of the generic area layer.
export const LAYER_SEMANTICS = {
  residential: { landuse: 'residential' },
  industrial: { landuse: 'industrial' },
  park: { leisure: 'park' },
};
// flow is a style-only hint and never goes to OSM.
const SKIP_PROPERTY_KEYS = new Set(['flow']);
const NUMERIC_PROPERTY_KEYS = new Set(['lanes', 'gauge']);

export function geoBounds(project) {
  const bbox = project?.extensions?.source?.bbox;
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return null;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  if (!(maxLon > minLon) || !(maxLat > minLat)) return null;
  const extent = project.extent;
  if (!extent || !(extent.width > 0) || !(extent.height > 0)) return null;
  return { minLon, minLat, maxLon, maxLat };
}

const escapeXml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function featureTags(f) {
  if (f.category === 'custom_text' || f.category?.startsWith('svg_')) return null;
  const tags = { ...(LAYER_SEMANTICS[f.category] || categoryOsm.get(f.category) || {}) };
  if (f.category.startsWith('label_')) tags.place = f.properties?.place || f.category.slice(6);
  for (const [key, value] of Object.entries(f.tags || {})) {
    if (value === '' || value === null || value === undefined) continue;
    tags[key] = String(value);
  }
  if (f.geometry === 'polygon' && f.category === 'platform_area') {
    tags.public_transport = 'platform';
    tags.area = 'yes';
  }
  if (f.properties)
    for (const field of propertyFields(f.category)) {
      const { key } = field;
      const value = f.properties[key];
      if (SKIP_PROPERTY_KEYS.has(key) || value === undefined || value === null || value === '') continue;
      if (key === 'oneway') {
        if (value === 'yes' || value === '-1') tags[key] = String(value);
        continue;
      }
      if (NUMERIC_PROPERTY_KEYS.has(key)) {
        if (Number.isFinite(+value) && +value > 0) tags[key] = String(value);
        continue;
      }
      const fallback = field.defaultValue;
      if (fallback !== null && fallback !== undefined && fallback !== '' && String(value) === String(fallback))
        continue;
      tags[key] = String(value);
    }
  if (f.geometry === 'line') {
    if (f.structure === 'bridge' || f.structure === 'elevated') {
      tags.bridge ??= 'yes';
      if (Number.isFinite(f.level) && f.level !== 0) tags.layer = String(f.level);
    } else if (f.structure === 'tunnel') {
      tags.tunnel ??= 'yes';
      if (Number.isFinite(f.level) && f.level !== 0) tags.layer = String(f.level);
    }
  }
  if (f.name && String(f.name).trim()) tags.name = String(f.name).trim();
  return tags;
}

const tagLines = (tags, indent = '    ') =>
  Object.keys(tags)
    .sort()
    .map((key) => `${indent}<tag k="${escapeXml(key)}" v="${escapeXml(tags[key])}"/>`)
    .join('\n');

export function projectToOsmXml(project) {
  const bounds = geoBounds(project);
  if (!bounds) throw Error('当前项目没有地理范围（经 / 纬度），无法导出 OSM');
  const { minLon, minLat, maxLon, maxLat } = bounds;
  const { width, height } = project.extent;
  const toLatLon = (node) => [
    maxLat - (node.y / height) * (maxLat - minLat),
    minLon + (node.x / width) * (maxLon - minLon),
  ];

  let nodeCount = 0;
  let wayCount = 0;
  let relationCount = 0;
  let written = 0;
  const sharedNodes = new Map();
  const nodeLines = [];
  const wayLines = [];
  const relationLines = [];
  const skipped = new Map();

  const coordKey = (node) => {
    const [lat, lon] = toLatLon(node);
    return `${lat.toFixed(7)},${lon.toFixed(7)}`;
  };
  const sharedRef = (node) => {
    const key = coordKey(node);
    let id = sharedNodes.get(key);
    if (id === undefined) {
      id = --nodeCount;
      sharedNodes.set(key, id);
      const [lat, lon] = toLatLon(node);
      nodeLines.push(`  <node id="${id}" version="0" lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"/>`);
    }
    return id;
  };
  const pointNode = (f, tags) => {
    const node = project.nodes[f.nodes[0]];
    if (!node) return;
    const id = --nodeCount;
    const [lat, lon] = toLatLon(node);
    nodeLines.push(
      `  <node id="${id}" version="0" lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">\n${tagLines(tags)}\n  </node>`,
    );
  };
  const ringRefs = (nodeIds) => {
    let coords = nodeIds.map((id) => project.nodes[id]).filter(Boolean);
    if (coords.length > 1 && coordKey(coords[0]) === coordKey(coords.at(-1))) coords = coords.slice(0, -1);
    const refs = [];
    for (const node of coords) {
      const ref = sharedRef(node);
      if (refs.at(-1) !== ref) refs.push(ref);
    }
    if (refs.length > 1 && refs[0] === refs.at(-1)) refs.pop();
    return refs.length >= 3 ? [...refs, refs[0]] : null;
  };
  const lineRefs = (nodeIds) => {
    const refs = [];
    for (const id of nodeIds) {
      const node = project.nodes[id];
      if (!node) continue;
      const ref = sharedRef(node);
      if (refs.at(-1) !== ref) refs.push(ref);
    }
    return refs.length >= 2 ? refs : null;
  };
  const writeWay = (tags, refs) => {
    const id = --wayCount;
    wayLines.push(
      `  <way id="${id}" version="0">\n${refs.map((ref) => `    <nd ref="${ref}"/>`).join('\n')}\n${tagLines(tags)}\n  </way>`,
    );
    return id;
  };
  const skip = (category) => skipped.set(category, (skipped.get(category) || 0) + 1);

  for (const f of project.features) {
    const tags = featureTags(f);
    if (tags === null) {
      skip(f.category);
      continue;
    }
    const nodeIds = f.nodes || [];
    if (!nodeIds.length) {
      skip(f.category);
      continue;
    }
    if (f.geometry === 'point' || nodeIds.length === 1) {
      pointNode(f, tags);
      written++;
      continue;
    }
    if (f.geometry === 'polygon') {
      const outer = ringRefs(nodeIds);
      if (!outer) {
        skip(f.category);
        continue;
      }
      const holes = (f.holes || []).map(ringRefs).filter(Boolean);
      if (!holes.length) {
        writeWay(tags, outer);
        written++;
        continue;
      }
      const outerId = writeWay({}, outer);
      const innerIds = holes.map((ring) => writeWay({}, ring));
      const relationId = --relationCount;
      relationLines.push(
        `  <relation id="${relationId}" version="0">\n    <member type="way" ref="${outerId}" role="outer"/>\n${innerIds
          .map((id) => `    <member type="way" ref="${id}" role="inner"/>`)
          .join('\n')}\n${tagLines({ type: 'multipolygon', ...tags })}\n  </relation>`,
      );
      written++;
      continue;
    }
    const refs = lineRefs(nodeIds);
    if (!refs) {
      skip(f.category);
      continue;
    }
    writeWay(tags, refs);
    written++;
  }

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<osm version="0.6" generator="OFMP 1.0 OSM exporter">',
    `  <bounds minlat="${minLat}" minlon="${minLon}" maxlat="${maxLat}" maxlon="${maxLon}"/>`,
    ...nodeLines,
    ...wayLines,
    ...relationLines,
    '</osm>',
    '',
  ].join('\n');

  return {
    xml,
    stats: {
      features: written,
      nodes: -nodeCount,
      ways: -wayCount,
      relations: -relationCount,
      skipped: [...skipped.entries()].map(([category, count]) => `${category} × ${count}`),
    },
  };
}
