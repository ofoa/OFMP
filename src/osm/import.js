import { createProject, uid, validateProject } from '../editor/model/model.js';
import { runtimeOsmTags } from '../editor/entities/tag-keys.js';
import { osmCategoryFor } from '../editor/model/osm-tags.js';
import { parseOsmXml } from './format/xml-reader.js';

export { osmCategoryFor };

// 线性等距近似：一个纬度约 111 132 m，经度按中心纬度收缩。OSM 交换格式只
// 需要把节点放回大致位置，真正的投影由后续同步/服务器负责。
const METERS_PER_DEGREE_LAT = 111132;
const METERS_PER_DEGREE_LON = 111320;

export const isOsmXml = (text) =>
  typeof text === 'string' && /<osm(?:Change)?\b/i.test(text.slice(0, 4096));

const tagText = (value) => (value === undefined || value === null ? '' : String(value));

const structureOf = (tags) =>
  tagText(tags?.tunnel) && tagText(tags?.tunnel) !== 'no'
    ? 'tunnel'
    : tagText(tags?.bridge) && tagText(tags?.bridge) !== 'no'
      ? 'bridge'
      : 'ground';

const levelOf = (tags) => {
  const level = Number.parseInt(tags?.layer, 10);
  return Number.isFinite(level) ? level : 0;
};

const isAreaWay = (tags, closed) => {
  if (!closed) return false;
  if (tagText(tags?.area) === 'no') return false;
  if (tagText(tags?.area) === 'yes') return true;
  if (tagText(tags?.highway)) return false;
  // JOSM 的站台 / 航站楼预设允许 closedway；闭合时应作为面，而不是普通线。
  if (tagText(tags?.railway) === 'platform' || tagText(tags?.public_transport) === 'platform')
    return true;
  if (tagText(tags?.aeroway) === 'terminal') return true;
  return ['building', 'landuse', 'natural', 'leisure', 'amenity', 'waterway', 'boundary', 'place']
    .some((key) => tagText(tags?.[key]) !== '');
};

function datasetBounds(dataset) {
  const fromBounds = dataset.bounds;
  if (
    fromBounds &&
    [fromBounds.minlat, fromBounds.minlon, fromBounds.maxlat, fromBounds.maxlon].every(Number.isFinite)
  )
    return fromBounds;
  let minlat = Infinity, minlon = Infinity, maxlat = -Infinity, maxlon = -Infinity;
  for (const node of dataset.nodes.values()) {
    minlat = Math.min(minlat, node.lat);
    maxlat = Math.max(maxlat, node.lat);
    minlon = Math.min(minlon, node.lon);
    maxlon = Math.max(maxlon, node.lon);
  }
  return Number.isFinite(minlat) ? { minlat, minlon, maxlat, maxlon } : null;
}

/**
 * 把 OSM 数据集转成 OFMP 平面项目。只生成 `entities.osm` 对应内容：
 * 节点、way、tagged node 点对象和关系；不创建装配体、文字或参考线。
 * XML id 写入 `oid`，内部 id 重新生成，保证关系成员仍用内部 UUID。
 */
export function projectFromOsmDataset(dataset, { name = 'OSM 导入' } = {}) {
  const bounds = datasetBounds(dataset);
  if (!bounds) throw Error('OSM 数据没有可用坐标');
  const lat = (bounds.minlat + bounds.maxlat) / 2;
  const metersPerLon = METERS_PER_DEGREE_LON * Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const width = Math.max(1, (bounds.maxlon - bounds.minlon) * metersPerLon);
  const height = Math.max(1, (bounds.maxlat - bounds.minlat) * METERS_PER_DEGREE_LAT);
  const project = createProject();
  project.name = name;
  project.extent = { width, height };
  project.coordinateSystem = { type: 'local', unit: 'm' };
  // The canvas-to-geography mapping is defined by the imported bbox. Persisting
  // it lets a later export return to the source coordinates instead of asking
  // the user to type them again (and silently exporting a wrong location if
  // they forget).
  project.extensions.osmSource = {
    bbox: {
      minlon: bounds.minlon,
      minlat: bounds.minlat,
      maxlon: bounds.maxlon,
      maxlat: bounds.maxlat,
    },
    centerLat: lat,
    metersPerLon,
    metersPerLat: METERS_PER_DEGREE_LAT,
    extent: { width, height },
  };

  const nodes = {};
  const nodeIds = new Map();
  for (const node of dataset.nodes.values()) {
    const id = uid();
    nodeIds.set(node.id, id);
    nodes[id] = {
      x: (node.lon - bounds.minlon) * metersPerLon,
      y: (bounds.maxlat - node.lat) * METERS_PER_DEGREE_LAT,
      oid: node.id,
      osm: structuredClone(node.meta),
    };
  }

  const features = [];
  const wayIds = new Map();
  const nodeFeature = new Map();
  for (const node of dataset.nodes.values()) {
    if (!Object.keys(node.tags || {}).length) continue;
    const featureId = uid();
    nodeFeature.set(nodeIds.get(node.id), featureId);
    features.push({
      id: featureId,
      category: osmCategoryFor(node.tags, 'point'),
      geometry: 'point',
      nodes: [nodeIds.get(node.id)],
      holes: [],
      name: node.tags.name || '',
      level: levelOf(node.tags),
      structure: structureOf(node.tags),
      style: {},
      styleRanges: [],
      tags: { ...node.tags },
      properties: {},
      oid: node.id,
      osm: structuredClone(node.meta),
    });
  }
  for (const way of dataset.ways.values()) {
    const nodesList = way.nodes.map((id) => nodeIds.get(id)).filter(Boolean);
    if (nodesList.length < 2) continue;
    const closed = nodesList.length > 3 && nodesList[0] === nodesList.at(-1);
    const geometry = isAreaWay(way.tags, closed) ? 'polygon' : 'line';
    const id = uid();
    wayIds.set(way.id, id);
    features.push({
      id,
      category: osmCategoryFor(way.tags, geometry),
      geometry,
      nodes: nodesList,
      holes: [],
      name: way.tags.name || '',
      level: levelOf(way.tags),
      structure: structureOf(way.tags),
      style: {},
      styleRanges: [],
      tags: { ...way.tags },
      properties: {},
      oid: way.id,
      osm: structuredClone(way.meta),
    });
  }

  const relationIds = new Map();
  for (const relation of dataset.relations.values()) relationIds.set(relation.id, uid());
  const relations = [];
  const warnings = [];
  // 局部 bbox 提取里的 route/boundary 常常引用窗口外成员。逐条记录会产生
  // 十万级对象；保留少量样例，其余只计数。
  let missingMembers = 0;
  for (const relation of dataset.relations.values()) {
    const members = [];
    for (const member of relation.members) {
      const table = member.type === 'node' ? nodeIds
        : member.type === 'way' ? wayIds
          : relationIds;
      const ref = table.get(member.ref);
      if (!ref) {
        missingMembers++;
        if (warnings.length < 50)
          warnings.push({ code: 'relation-missing-member', relation: relation.id, member });
        continue;
      }
      members.push({ type: member.type, ref, role: member.role || '' });
    }
    if (!members.length) continue;
    const tags = { ...relation.tags };
    const extensions = {};
    if (tags.type === 'boundary' && tags.boundary === 'administrative') {
      // 行政边界常用 label 指向地名节点；部分数据（例如 OGF 城市）只给
      // admin_centre，两者都可以作为编辑器的地名关联。
      const label = members.find((member) => member.type === 'node' && member.role === 'label') ||
        members.find((member) => member.type === 'node' && member.role === 'admin_centre');
      const placeId = label ? nodeFeature.get(label.ref) : null;
      if (placeId) extensions.administrative = { placeId };
    }
    relations.push({
      id: relationIds.get(relation.id),
      type: tags.type,
      ...(tags.name ? { name: tags.name } : {}),
      tags: runtimeOsmTags(tags),
      members,
      ...(Object.keys(extensions).length ? { extensions } : {}),
      oid: relation.id,
      osm: structuredClone(relation.meta),
    });
  }
  if (missingMembers > warnings.length)
    warnings.push({ code: 'relation-missing-members', count: missingMembers });

  project.nodes = nodes;
  project.features = features;
  project.relations = relations;
  return { project: validateProject(project), warnings };
}

/** 直接读取 `.osm` 文本并返回已校验的运行时项目。 */
export function importOsmXml(text, options = {}) {
  const { dataset, warnings } = parseOsmXml(text);
  const imported = projectFromOsmDataset(dataset, options);
  return { ...imported, warnings: [...warnings, ...imported.warnings] };
}
