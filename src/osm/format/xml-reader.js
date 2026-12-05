/**
 * 最小 OSM XML 读取器。
 *
 * 渲染进程有 DOMParser，但测试与主进程没有；OSM XML 的结构又足够简单
 * （osm / node / way / relation / tag / nd / member / bounds），所以这里用
 * 单遍标签扫描，避免引入新的 XML 依赖。只接受 OSM 0.6 使用的元素。
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(value) {
  return String(value ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (match, code) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X'
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(point) ? String.fromCodePoint(point) : match;
    }
    return ENTITIES[code] ?? match;
  });
}

function parseAttributes(source) {
  const attributes = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(source || ''))) attributes[match[1]] = decode(match[2] ?? match[3] ?? '');
  return attributes;
}

const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const visible = (attributes) => attributes.visible !== 'false' && attributes.visible !== '0';

function metaOf(attributes, inheritedAction) {
  const meta = {
    version: number(attributes.version),
    changeset: number(attributes.changeset),
    timestamp: attributes.timestamp || null,
    uid: number(attributes.uid),
    user: attributes.user || null,
    visible: visible(attributes),
    action: attributes.action || inheritedAction || null,
  };
  if (meta.version === null) delete meta.version;
  if (meta.changeset === null) delete meta.changeset;
  if (meta.uid === null) delete meta.uid;
  return meta;
}

/**
 * 解析 `.osm` / `.osmChange` 文本。
 *
 * @returns {{dataset: {bounds: object|null, nodes: Map, ways: Map, relations: Map}, warnings: object[]}}
 */
export function parseOsmXml(text) {
  if (typeof text !== 'string' || !text.trim()) throw Error('OSM 文件内容为空');
  const source = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '');
  const dataset = {
    bounds: null,
    nodes: new Map(),
    ways: new Map(),
    relations: new Map(),
  };
  const warnings = [];
  const stack = [];
  let current = null;
  let sawRoot = false;
  let wrapperAction = null;

  const finish = () => {
    if (!current) return;
    const { kind, id } = current;
    if (kind === 'node') {
      if (dataset.nodes.has(id)) throw Error(`OSM 节点 id 重复：${id}`);
      dataset.nodes.set(id, current);
    } else if (kind === 'way') {
      if (dataset.ways.has(id)) throw Error(`OSM 线 id 重复：${id}`);
      dataset.ways.set(id, current);
    } else {
      if (dataset.relations.has(id)) throw Error(`OSM 关系 id 重复：${id}`);
      dataset.relations.set(id, current);
    }
    current = null;
  };

  const openEntity = (kind, attributes) => {
    const id = number(attributes.id);
    if (id === null) throw Error(`OSM ${kind} 缺少 id`);
    if (!visible(attributes) || (attributes.action || wrapperAction) === 'delete') return null;
    if (kind === 'node') {
      const lat = number(attributes.lat), lon = number(attributes.lon);
      if (lat === null || lon === null) throw Error(`OSM 节点 ${id} 缺少有效经纬度`);
      return { kind, id, lat, lon, tags: {}, meta: metaOf(attributes, wrapperAction) };
    }
    if (kind === 'way') return { kind, id, nodes: [], tags: {}, meta: metaOf(attributes, wrapperAction) };
    return { kind, id, members: [], tags: {}, meta: metaOf(attributes, wrapperAction) };
  };

  const element = /<\s*(\/?)\s*([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let match;
  while ((match = element.exec(source))) {
    const closing = match[1] === '/';
    const name = match[2];
    const selfClosing = match[4] === '/';
    const attributes = parseAttributes(match[3]);

    if (closing) {
      if (['node', 'way', 'relation'].includes(name) && current?.kind === name) finish();
      if (name === 'delete' || name === 'modify' || name === 'create') wrapperAction = null;
      const at = stack.lastIndexOf(name);
      if (at >= 0) stack.length = at;
      continue;
    }

    if (name === 'osm' || name === 'osmChange') {
      sawRoot = true;
      stack.push(name);
      continue;
    }
    if (name === 'create' || name === 'modify' || name === 'delete') {
      wrapperAction = name;
      if (!selfClosing) stack.push(name);
      continue;
    }
    if (name === 'bounds') {
      dataset.bounds = {
        minlat: number(attributes.minlat),
        minlon: number(attributes.minlon),
        maxlat: number(attributes.maxlat),
        maxlon: number(attributes.maxlon),
      };
      continue;
    }
    if (name === 'node' || name === 'way' || name === 'relation') {
      const entity = openEntity(name, attributes);
      if (entity) current = entity;
      if (!selfClosing) stack.push(name);
      else finish();
      continue;
    }
    if (name === 'tag') {
      if (current && attributes.k !== undefined)
        current.tags[attributes.k] = attributes.v ?? '';
      continue;
    }
    if (name === 'nd') {
      if (current?.kind === 'way') {
        const ref = number(attributes.ref);
        if (ref !== null) current.nodes.push(ref);
      }
      continue;
    }
    if (name === 'member') {
      if (current?.kind === 'relation') {
        const type = attributes.type;
        const ref = number(attributes.ref);
        if (['node', 'way', 'relation'].includes(type) && ref !== null)
          current.members.push({ type, ref, role: attributes.role ?? '' });
        else warnings.push({ code: 'invalid-member', relation: current.id, member: attributes });
      }
      continue;
    }
    if (name === 'changeset') {
      // changeset 内的 tag 不属于任何实体，跳过整段。
      if (!selfClosing) stack.push(name);
      continue;
    }
    if (!selfClosing) stack.push(name);
  }

  // 未闭合的实体也按已读内容收尾，避免一个缺失的 </node> 丢失整个文件。
  finish();
  if (!sawRoot) throw Error('不是有效的 OSM XML 文件');
  if (!dataset.nodes.size && !dataset.ways.size && !dataset.relations.size)
    throw Error('OSM 文件不包含任何数据');
  return { dataset, warnings };
}
