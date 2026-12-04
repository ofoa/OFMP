import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;

const { validateProject } = await import('../../src/editor/model/model.js');
const { serializeProject } = await import('../../src/editor/model/layered-schema.js');
const { propertyView } = await import('../../src/editor/model/properties.js');

// 表驱动迁移矩阵。每一行对应文档 7「旧档升级边界矩阵」的一个编号；
// 文档编号变更时必须同步这里，避免矩阵与实现脱节。
let nodeSeq = 0;
function makeNodes(coords) {
  const nodes = {};
  const ids = coords.map(([x, y]) => {
    const id = `n${++nodeSeq}`;
    nodes[id] = { x, y };
    return id;
  });
  return { nodes, ids };
}
// 旧版导出的要素通常带 level / name；即使缺失，真实打开路径也会用 tolerant
// 模式补齐。这里仍显式给出，让 fixture 更接近实际旧档。
function legacyFeature(category, geometry, ids, extra) {
  return { id: `f${++nodeSeq}`, category, geometry, nodes: ids, level: 0, name: '', ...extra };
}
function line(category, coords, extra = {}) {
  const { nodes, ids } = makeNodes(coords);
  return { nodes, feature: legacyFeature(category, 'line', ids, extra) };
}
function polygon(category, coords, extra = {}) {
  const { nodes, ids } = makeNodes(coords);
  return { nodes, feature: legacyFeature(category, 'polygon', ids, extra) };
}
function point(category, coord, extra = {}) {
  const { nodes, ids } = makeNodes([coord]);
  return { nodes, feature: legacyFeature(category, 'point', ids, extra) };
}
function project(parts, extra = {}) {
  const nodes = Object.assign({}, ...parts.map((part) => part.nodes));
  const features = parts.map((part) => part.feature);
  return {
    format: 'ofmp',
    schemaVersion: 5,
    id: 'legacy-matrix',
    name: '旧档矩阵',
    coordinateSystem: { type: 'local', unit: 'm' },
    extent: { width: 1000, height: 1000 },
    nodes,
    features,
    references: [],
    relations: [],
    styles: {},
    defaults: {},
    extensions: {},
    ...extra,
  };
}
const wayTags = (data, id) => data.entities.osm.ways[id]?.tags || {};
const wayMeta = (data, id) => data.domain.osmMeta[`osm:way:${id}`] || {};
const nodeTags = (data, nodeId) => data.entities.osm.nodes[nodeId]?.tags || {};

// 与真实“打开旧档”一致：主打开路径用 tolerant 模式，缺失的 level/name 会被
// 补齐；非法要素在 tolerant 下是丢弃而不是抛错，所以“拒绝”类用例必须用严格模式。
function migrate(build, { tolerant = true } = {}) {
  const source = build();
  const restored = validateProject(structuredClone(source), { tolerant });
  const data = JSON.parse(serializeProject(restored));
  return { source, restored, data, feature: restored.features[0] };
}

const cases = [
  {
    id: 1,
    name: '建筑 + properties.aeroway=terminal：保持 building，残留进 domain',
    build: () =>
      project([
        polygon('building', [[0, 0], [20, 0], [20, 20], [0, 20]], {
          tags: {},
          properties: { aeroway: 'terminal' },
        }),
      ]),
    check: ({ data, feature }) => {
      assert.equal(feature.category, 'building');
      assert.equal(wayTags(data, feature.id).aeroway, undefined);
      assert.equal(wayMeta(data, feature.id).domainProperties.aeroway, 'terminal');
    },
  },
  {
    id: 2,
    name: '通用 building + tags.building=house：变 house',
    build: () =>
      project([polygon('building', [[0, 0], [20, 0], [20, 20], [0, 20]], { tags: { building: 'house' } })]),
    check: ({ feature, data }) => {
      assert.equal(feature.category, 'house');
      assert.equal(wayTags(data, feature.id).building, 'house');
    },
  },
  {
    id: 3,
    name: '通用 building + tags.aeroway=terminal：变 airport_terminal',
    build: () =>
      project([
        polygon('building', [[0, 0], [20, 0], [20, 20], [0, 20]], {
          tags: { aeroway: 'terminal' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(feature.category, 'airport_terminal');
      assert.equal(wayTags(data, feature.id).aeroway, 'terminal');
    },
  },
  {
    id: 4,
    name: '道路 + 残留铁路属性：保持 street，tags 不污染',
    build: () =>
      project([
        line('street', [[0, 0], [100, 0]], {
          tags: { highway: 'residential' },
          properties: { railway: 'rail' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(feature.category, 'street');
      assert.equal(wayTags(data, feature.id).railway, undefined);
      assert.equal(wayMeta(data, feature.id).domainProperties.railway, 'rail');
    },
  },
  {
    id: 5,
    name: 'street properties.oneway=no 与 tags.oneway=yes 冲突：字段为准并删 tag',
    build: () =>
      project([
        line('street', [[0, 0], [100, 0]], {
          tags: { highway: 'residential', oneway: 'yes' },
          properties: { oneway: 'no' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).oneway, undefined);
      assert.equal(propertyView(feature).oneway, 'no');
    },
  },
  {
    id: 6,
    name: "motorway properties.oneway='' 与 tags.oneway=yes：删 tag，空值保留",
    build: () =>
      project([
        line('motorway', [[0, 0], [100, 0]], {
          tags: { highway: 'motorway', oneway: 'yes' },
          properties: { oneway: '' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).oneway, undefined);
      assert.equal(wayMeta(data, feature.id).domainProperties.oneway, '');
      assert.equal(propertyView(feature).oneway, '');
    },
  },
  {
    id: 7,
    name: '导入 surface=asphalt（等于默认值）：打开不改写',
    build: () =>
      project([
        line('street', [[0, 0], [100, 0]], {
          tags: { highway: 'residential', surface: 'asphalt' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).surface, 'asphalt');
    },
  },
  {
    id: 8,
    name: 'street 带 name / wikipedia 未知标签：原样保留',
    build: () =>
      project([
        line('street', [[0, 0], [100, 0]], {
          tags: { highway: 'residential', name: '梧桐路', wikipedia: 'zh:梧桐路' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).name, '梧桐路');
      assert.equal(wayTags(data, feature.id).wikipedia, 'zh:梧桐路');
    },
  },
  {
    id: 9,
    name: 'street 缺 highway 标签：升级时补固定语义',
    build: () => project([line('street', [[0, 0], [100, 0]], { tags: {} })]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).highway, 'residential');
    },
  },
  {
    id: 10,
    name: 'street level=2 / structure=bridge：写 layer / bridge',
    build: () =>
      project([
        line('street', [[0, 0], [100, 0]], {
          tags: { highway: 'residential' },
          level: 2,
          structure: 'bridge',
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(wayTags(data, feature.id).layer, '2');
      assert.equal(wayTags(data, feature.id).bridge, 'yes');
    },
  },
  {
    id: 11,
    name: 'cafe 点 + operator 属性：点标签包含 operator',
    build: () =>
      project([point('cafe', [50, 50], { tags: { amenity: 'cafe' }, properties: { operator: '某某' } })]),
    check: ({ feature, data }) => {
      assert.equal(nodeTags(data, feature.nodes[0]).operator, '某某');
    },
  },
  {
    id: 12,
    name: '旧 boundary + admin_level=4：变 boundary_state',
    build: () =>
      project([
        line('boundary', [[0, 0], [100, 0]], {
          tags: {},
          properties: { admin_level: '4' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(feature.category, 'boundary_state');
      assert.equal(wayTags(data, feature.id).boundary, 'administrative');
      assert.equal(wayTags(data, feature.id).admin_level, '4');
    },
  },
  {
    id: 13,
    name: 'label_poi：变 custom_point',
    build: () => project([point('label_poi', [10, 10], { name: '旧兴趣点' })]),
    check: ({ feature }) => {
      assert.equal(feature.category, 'custom_point');
    },
  },
  {
    id: 14,
    name: 'parking_point：变 custom_point + retiredFacility',
    build: () => project([point('parking_point', [10, 10], {})]),
    check: ({ feature }) => {
      assert.equal(feature.category, 'custom_point');
      assert.equal(feature.extensions.retiredFacility, 'parking_point');
    },
  },
  {
    id: 15,
    name: 'svg_line：变 svg_path',
    build: () => project([line('svg_line', [[0, 0], [100, 0]], {})]),
    check: ({ feature }) => {
      assert.equal(feature.category, 'svg_path');
    },
  },
  {
    id: 16,
    name: '旧行政关系 {type,a,b}：转标准 boundary 关系',
    build: () => {
      const label = point('label_city', [10, 10], { name: '青屿市' });
      const boundary = line('boundary_state', [[0, 0], [100, 0]], {
        tags: { boundary: 'administrative', admin_level: '4' },
      });
      const source = project([label, boundary]);
      source.relations.push({
        id: 'admin-legacy',
        type: 'administrative-boundary',
        a: label.feature.id,
        b: boundary.feature.id,
      });
      return source;
    },
    check: ({ restored, data }) => {
      const relation = Object.values(data.entities.osm.relations)[0];
      assert.ok(relation);
      assert.equal(relation.tags.type, 'boundary');
      assert.equal(relation.tags.boundary, 'administrative');
      assert.equal(relation.tags.admin_level, '6');
      assert.deepEqual(
        relation.members.map((member) => member.role).sort(),
        ['label', 'outer'],
      );
      assert.ok(restored.relations.length >= 1);
    },
  },
  {
    id: 17,
    name: 'schemaVersion=1 + 线宽 5px：转 widthM',
    build: () =>
      project([line('street', [[0, 0], [100, 0]], { tags: {}, style: { width: 5 } })], {
        schemaVersion: 1,
      }),
    check: ({ feature }) => {
      assert.equal(feature.style.widthM, 5);
      assert.equal(feature.style.width, undefined);
    },
  },
  {
    id: 18,
    name: 'schemaVersion=2 + 铁路 widthM=7：补 widthPx',
    build: () =>
      project([line('rail', [[0, 0], [100, 0]], { tags: {}, style: { widthM: 7 } })], {
        schemaVersion: 2,
      }),
    check: ({ feature }) => {
      assert.equal(feature.style.widthPx, 7);
    },
  },
  {
    id: 19,
    name: 'schemaVersion=7：拒绝',
    build: () => project([line('street', [[0, 0], [100, 0]], { tags: {} })], { schemaVersion: 7 }),
    expectThrow: true,
  },
  {
    id: 20,
    name: '未知 category：拒绝',
    build: () => project([line('ghost_layer', [[0, 0], [100, 0]], { tags: {} })]),
    expectThrow: true,
  },
  {
    id: 21,
    name: 'category / geometry 不匹配：拒绝',
    build: () => project([point('street', [10, 10], { tags: {} })]),
    expectThrow: true,
  },
  {
    id: 23,
    name: 'building 的 properties.building：迁读后删除',
    build: () =>
      project([
        polygon('building', [[0, 0], [20, 0], [20, 20], [0, 20]], {
          tags: {},
          properties: { building: 'detached' },
        }),
      ]),
    check: ({ feature, data }) => {
      assert.equal(feature.category, 'building');
      assert.equal(wayTags(data, feature.id).building, 'detached');
      assert.equal(wayMeta(data, feature.id).domainProperties?.building, undefined);
      assert.equal(propertyView(feature).building, undefined);
    },
  },
  {
    id: 24,
    name: '两个点要素占同一 node：拒绝',
    build: () => {
      const first = point('cafe', [10, 10], { tags: { amenity: 'cafe' } });
      const second = point('cafe', [10, 10], { tags: { amenity: 'cafe' } });
      second.feature.nodes = [...first.feature.nodes];
      return project([first, second]);
    },
    expectThrow: true,
  },
];

for (const item of cases)
  test(`legacy matrix #${item.id} ${item.name}`, () => {
    if (item.expectThrow) {
      assert.throws(() => migrate(item.build, { tolerant: false }));
      return;
    }
    item.check(migrate(item.build));
  });

test('legacy matrix #22 旧 polygon.holes：转 multipolygon 关系', () => {
  const building = polygon('building', [[0, 0], [20, 0], [20, 20], [0, 20]], {
    tags: { building: 'yes' },
  });
  const hole = makeNodes([[5, 5], [10, 5], [10, 10], [5, 10]]);
  Object.assign(building.nodes, hole.nodes);
  building.feature.holes = [hole.ids];
  const source = project([{ nodes: building.nodes, feature: building.feature }]);

  const restored = validateProject(structuredClone(source));
  const data = JSON.parse(serializeProject(restored));
  const relation = Object.values(data.entities.osm.relations).find(
    (item) => item.tags?.type === 'multipolygon',
  );
  assert.ok(relation);
  assert.deepEqual(
    relation.members.map((member) => member.role).sort(),
    ['inner', 'outer'],
  );
  assert.equal(data.entities.osm.ways[building.feature.id].holes, undefined);
  assert.equal(restored.features.some((feature) => feature.holes?.length), false);
});
