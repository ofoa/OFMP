import { exportOsmEntities } from '../flatten.js';

const escapeXml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const metaAttributes = (value) => {
  const osm = value || {};
  const attributes = [`version="${Number.isFinite(osm.version) ? osm.version : 0}"`];
  if (Number.isFinite(osm.changeset)) attributes.push(`changeset="${osm.changeset}"`);
  if (osm.timestamp) attributes.push(`timestamp="${escapeXml(osm.timestamp)}"`);
  if (Number.isFinite(osm.uid)) attributes.push(`uid="${osm.uid}"`);
  if (osm.user) attributes.push(`user="${escapeXml(osm.user)}"`);
  if (osm.visible === false) attributes.push('visible="false"');
  return attributes.join(' ');
};

const formatNumber = (value, digits = 7) => {
  const fixed = Number(value).toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
};

const tagMarkup = (tags, indent = '    ') =>
  Object.keys(tags || {})
    .sort()
    .map((key) => `${indent}<tag k="${escapeXml(key)}" v="${escapeXml(tags[key])}"/>\n`)
    .join('');

/**
 * 由画布左上角、右下角经纬度定义线性等距映射。
 * y 轴向下，因此底部纬度可以小于顶部纬度。
 */
export function canvasGeoBounds(project, { topLeft, bottomRight } = {}) {
  // Imports persist their source bbox as the project's geographic reference.
  // Explicit dialog values still win; without them the source bbox is used, but
  // only while the canvas still has the extent it was captured with.
  const source = project?.extensions?.osmSource;
  const bbox = source?.bbox;
  const matchedExtent = source?.extent &&
    Math.abs(Number(source.extent.width) - Number(project?.extent?.width)) <= 1e-6 &&
    Math.abs(Number(source.extent.height) - Number(project?.extent?.height)) <= 1e-6;
  if ((!topLeft || !bottomRight) && matchedExtent && bbox &&
      [bbox.minlon, bbox.minlat, bbox.maxlon, bbox.maxlat].every(Number.isFinite)) {
    topLeft = { lon: bbox.minlon, lat: bbox.maxlat };
    bottomRight = { lon: bbox.maxlon, lat: bbox.minlat };
  }
  if (!topLeft || !bottomRight) throw Error('请指定画布左上角和右下角的经纬度');
  const values = [topLeft.lon, topLeft.lat, bottomRight.lon, bottomRight.lat];
  if (!values.every((value) => Number.isFinite(Number(value)))) throw Error('经纬度必须是有效数字');
  const west = Number(topLeft.lon), east = Number(bottomRight.lon);
  const north = Number(topLeft.lat), south = Number(bottomRight.lat);
  if (east <= west) throw Error('右下角经度必须大于左上角经度');
  if (south >= north) throw Error('右下角纬度必须小于左上角纬度');
  const width = Number(project?.extent?.width), height = Number(project?.extent?.height);
  if (!(width > 0 && height > 0)) throw Error('项目画布尺寸无效');
  return {
    west, east, south, north, width, height,
    toGeo(x, y) {
      return {
        lon: west + (Number(x) / width) * (east - west),
        lat: north + (Number(y) / height) * (south - north),
      };
    },
  };
}

/**
 * 项目里可能同时存在多个内部节点指向同一个 OSM oid（编辑时复制节点会连
 * oid 和 meta 一起复制），也可能有编辑时落在已有节点上的无 tag 新节点。
 * 它们坐标相同但内部 id 不同，导出时会写出多个同坐标节点，JOSM 判为
 * duplicate nodes。
 *
 * 这里按输出精度（7 位小数）分组，只把无 tag 的节点并入同坐标的保留节点，
 * 带 tag 的节点一律不合并以免丢失语义。组内优先级：
 * 有 tag > 正数 oid > oid 绝对值小 > 内部 id 字典序。
 * 返回内部 id 的重定向表，同时供 way/relation 修正引用。
 */
function dedupeCoincidentNodes(entities, geo, warnings) {
  const groups = new Map();
  for (const [id, node] of Object.entries(entities.nodes || {})) {
    const point = geo.toGeo(node.x, node.y);
    const key = `${formatNumber(point.lat)}|${formatNumber(point.lon)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id, node });
  }

  const tagged = (item) => Object.keys(item.node.tags || {}).length > 0;
  const oid = (item) => Number(item.node.oid);
  const positive = (item) => Number.isFinite(oid(item)) && oid(item) > 0;
  const magnitude = (item) => (Number.isFinite(oid(item)) ? Math.abs(oid(item)) : Infinity);

  const redirect = new Map();
  let merged = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => {
      if (tagged(a) !== tagged(b)) return tagged(a) ? -1 : 1;
      if (positive(a) !== positive(b)) return positive(a) ? -1 : 1;
      if (positive(a) && oid(a) !== oid(b)) return oid(a) - oid(b);
      if (magnitude(a) !== magnitude(b)) return magnitude(a) - magnitude(b);
      return String(a.id).localeCompare(String(b.id));
    });
    const survivor = ranked[0];
    for (const item of group) {
      if (item.id === survivor.id || tagged(item)) continue;
      redirect.set(item.id, survivor.id);
      merged++;
    }
  }
  if (merged) warnings.push({ code: 'duplicate-node-coordinates', count: merged });
  return redirect;
}

/**
 * 写出 `.osm` XML。
 *
 * 只读取 `entities.osm`（通过 exportOsmEntities 执行原生实体 flatten），
 * 保留读入时的 oid：正数/负数 id 原样复用，只有缺失或重复的本地对象才在
 * 本次导出会话分配新的负 id，不写回项目。
 * 写出前会合并同坐标的无 tag 重复节点，避免 JOSM 报 duplicate nodes。
 */
export function exportOsmXml(project, { topLeft, bottomRight } = {}) {
  if (project?.coordinateSystem?.type === 'planet')
    throw Error('星球项目请先在局部窗口中打开，再按画布导出 OSM');
  const geo = canvasGeoBounds(project, { topLeft, bottomRight });
  const exported = exportOsmEntities(project);
  const entities = exported.entities || {};
  const warnings = [...(exported.warnings || [])];
  const redirect = dedupeCoincidentNodes(entities, geo, warnings);
  for (const id of redirect.keys()) delete entities.nodes[id];
  const used = { node: new Set(), way: new Set(), relation: new Set() };
  const ids = { node: new Map(), way: new Map(), relation: new Map() };
  let negative = -1;

  const assign = (kind, internalId, oid) => {
    let value = Number.isFinite(oid) ? oid : null;
    if (value !== null && used[kind].has(value)) {
      warnings.push({ code: 'duplicate-oid', kind, id: internalId, oid: value });
      value = null;
    }
    if (value === null) {
      while (used[kind].has(negative)) negative--;
      value = negative--;
    }
    used[kind].add(value);
    ids[kind].set(internalId, value);
    return value;
  };

  for (const [id, node] of Object.entries(entities.nodes || {})) assign('node', id, node.oid);
  for (const [id, way] of Object.entries(entities.ways || {})) assign('way', id, way.oid);
  for (const [id, relation] of Object.entries(entities.relations || {})) assign('relation', id, relation.oid);

  const nodeMarkup = Object.entries(entities.nodes || {})
    .map(([id, node]) => ({ id, node, xmlId: ids.node.get(id) }))
    .sort((a, b) => a.xmlId - b.xmlId)
    .map(({ id, node, xmlId }) => {
      const point = geo.toGeo(node.x, node.y);
      const attributes = [
        `id="${xmlId}"`,
        `lat="${formatNumber(point.lat)}"`,
        `lon="${formatNumber(point.lon)}"`,
        metaAttributes(node.osm),
      ];
      const tags = tagMarkup(node.tags);
      return tags
        ? `  <node ${attributes.join(' ')}>\n${tags}  </node>\n`
        : `  <node ${attributes.join(' ')}/>\n`;
    })
    .join('');

  const wayMarkup = Object.entries(entities.ways || {}).map(([id, way]) => ({
      id, xmlId: ids.way.get(id), nodes: way.nodes || [], tags: way.tags || {}, osm: way.osm,
      closed: way.closed,
    }))
    .sort((a, b) => a.xmlId - b.xmlId)
    .map((way) => {
      const refs = [];
      for (const nodeId of way.nodes) {
        const ref = ids.node.get(redirect.get(nodeId) || nodeId);
        if (!Number.isFinite(ref)) continue;
        // 合并重合节点后，原本相邻的两个不同节点可能变成同一引用；
        // 去掉由此产生的连续重复，避免写出退化边。
        if (refs.length && ref === refs[refs.length - 1]) continue;
        refs.push(ref);
      }
      if (!refs.length) return '';
      // Area ways must be explicitly closed in OSM. Drawn areas and holes store
      // the closing edge implicitly, so repeat the first node here instead of in
      // every feature producer.
      if (way.closed && refs.length > 2 && refs[0] !== refs[refs.length - 1]) refs.push(refs[0]);
      const tags = tagMarkup(way.tags);
      const nd = refs.map((ref) => `    <nd ref="${ref}"/>\n`).join('');
      return tags
        ? `  <way id="${way.xmlId}" ${metaAttributes(way.osm)}>\n${nd}${tags}  </way>\n`
        : `  <way id="${way.xmlId}" ${metaAttributes(way.osm)}>\n${nd}  </way>\n`;
    })
    .join('');

  const relationMarkup = Object.entries(entities.relations || {}).map(([id, relation]) => ({
      id, xmlId: ids.relation.get(id), tags: relation.tags || {}, members: relation.members || [], osm: relation.osm,
    }))
    .sort((a, b) => a.xmlId - b.xmlId)
    .map((relation) => {
      const members = [];
      for (const member of relation.members || []) {
        const internalRef = member.type === 'node' ? (redirect.get(member.ref) || member.ref) : member.ref;
        const ref = ids[member.type]?.get(internalRef);
        if (!Number.isFinite(ref)) {
          warnings.push({ code: 'missing-member', relation: relation.id, member });
          continue;
        }
        members.push(`    <member type="${member.type}" ref="${ref}" role="${escapeXml(member.role || '')}"/>\n`);
      }
      if (!members.length) return '';
      const tags = tagMarkup(relation.tags);
      return `  <relation id="${relation.xmlId}" ${metaAttributes(relation.osm)}>\n${members.join('')}${tags}  </relation>\n`;
    })
    .join('');

  const bounds = `  <bounds minlat="${formatNumber(geo.south)}" minlon="${formatNumber(geo.west)}" maxlat="${formatNumber(geo.north)}" maxlon="${formatNumber(geo.east)}"/>\n`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="OFMP">\n${bounds}${nodeMarkup}${wayMarkup}${relationMarkup}</osm>\n`;
  return {
    xml,
    warnings,
    stats: {
      nodes: Object.keys(entities.nodes || {}).length,
      ways: Object.keys(entities.ways || {}).length,
      relations: Object.keys(entities.relations || {}).length,
    },
  };
}
