# OFMP 数据分层重构 · 实施说明

> 最后更新：2026-12-02。本文是数据分层重构的总览与权威结论；更细的历史审计与关系/检查器开发记录保存在本地 `docs/dev/relation/`（不随本文发布），索引见 [§17](#17-相关开发文档索引)。

本文完整说明 OFMP 从「扁平 `nodes + features` 数据」切换到「OSM 实体 / OFMP 原生实体 → 领域层 → 渲染层」三层数据模型的实现，包括：

- 分层数据模型、`EntityRef`、`id` / `oid` 规则与磁盘格式 v6；
- 通用 OSM relation：成员模型、索引、编辑、校验、渲染；
- OFMP 原生实体与 Assembly（道路中心线、桥隧分段、站台、道岔、生成组、设施散布）；
- 渲染层拆分与 `renderFields()` 读取入口；
- 运行时 tags / `domainProperties` 的统一存储、显式清空与 detach 边界；
- 旧版扁平档的图层分类、升级迁移与 OSM 导入分类；
- 关系检查器、属性面板归属与装配体术语的现状；
- OSM `.osm` XML 导入/导出与往返约束；
- 运行时分层切换的调用链、迁移策略与实施中处理过的问题；
- 当前进度、最新测试结果与已知边界。

## 1. 设计原则

三条硬规则：

1. **层间只引用，不复制。** 领域层引用实体 ID，渲染层引用实体/领域 ID。
2. **每一层只存上一层无法表达的信息。** 能进 OSM 标签的进 OSM 实体；OSM 表达不了的进原生实体或领域层；纯视觉的进渲染层。
3. **OSM 实体永远不依赖 OFMP。** 导出 OSM 时只读 `entities.osm`，再把原生实体的 `flatten` 产物写出去。

数据不变量：

1. OSM 实体不引用 `entities.ofmp`、`domain`、`render`。
2. 原生实体可以引用 OSM 实体；反向不允许。
3. 领域层不复制标签/几何，只放业务信息。
4. 渲染层不复制语义/几何，只放视觉信息。
5. 一个字段只有一个权威来源：`tags` 管 OSM 语义，实体管几何，领域管业务，渲染管视觉。
6. 导出 OSM 时只读 `entities.osm`，并按 `exportPolicy` 物化原生实体。
7. 不向 OSM/OGF 写 `ofmp:*` 标签。
8. `id`（内部 UUID）与 `oid`（OSM ID）分离；引用、关系、装配体、渲染都用 `id` / `EntityRef`，`oid` 只用于 XML 与同步。

```text
                    Render Layer
              style / label / display / assets
                            ▲
                            │ 引用
                    Domain Layer
        装配关系 / 业务属性 / 生成规则 / 约束
                    ▲                   ▲
                    │ 引用              │ 引用
        ┌───────────┴──────────┐   ┌────┴──────────────────┐
        │ OSM Entities         │   │ OFMP Native Entities  │
        │ node / way / relation│   │ assembly / text / guide│
        │ 可直接导出 OSM        │   │ flatten / skip         │
        └──────────────────────┘   └───────────────────────┘
                    Entity Layer
```

## 2. 分层数据模型

### 2.1 OSM 实体

```js
entities.osm = {
  nodes: {
    "uuid": {
      id: "uuid",                  // 内部稳定身份
      oid: 123456789,              // OSM 数据 id；null = 未同步，负数 = 本地待上传
      x, y,
      tags: {},                    // 点要素标签的权威存储
      osm: { version, changeset, timestamp, uid, user, visible, incomplete }
    }
  },
  ways: {
    "uuid": {
      id: "uuid",
      oid: 987654321,
      nodes: ["uuid", "..."],
      holes: [["uuid", "..."]],    // 面要素内环
      tags: {},
      osm: { ... }
    }
  },
  relations: {
    "uuid": {
      id: "uuid",
      oid: 555000111,
      members: [{ type: "node" | "way" | "relation", ref: "uuid", role: "" }],
      tags: {},
      osm: { ... }
    }
  }
};
```

约束：

- `id` 是内部 UUID，`oid` 是 OSM 数据 id，两者不能混用；
- `oid` 只在同类型内唯一：`(node, oid)`、`(way, oid)`、`(relation, oid)`；
- `oid === null` 从未同步；`oid < 0` 本地新建、待上传；`oid > 0` 服务器 ID；
- 只能使用 OSM 能表达的字段；不存 `style`、`category`、`displayName`、`spans`、`smartRoad`；
- `members` 只能引用 `entities.osm` 中的实体，引用内部 UUID / `EntityRef`，不用 `oid`；
- 可以直接序列化为 `.osm` / `osmChange`；
- 复制/粘贴时生成新 `id`，`oid` 置为 `null`，不复制正数 `oid`。

点要素的 1:1 规则：

- 一个点要素就是一个带标签的 OSM node，记录在 `entities.osm.nodes`；
- node 复用只发生在拓扑层：一个 node 可以被多条 way 引用（路口、端点），但同一 node 上不能有两个点要素；
- 线/面对象的 `oid` / `osm` 写在 way 上；点/文字对象的 `oid` / `osm` 写在其锚点 node 上，不在两处重复保存。

`oid` 索引只在运行时建立，不写入 JSON：

```js
findByOid(kind, oid) -> EntityRef | null
// node/way/relation 各自一张表，不使用全局 oid 表
```

### 2.2 OFMP 原生实体

```js
entities.ofmp = {
  assemblies: {
    "uuid": {
      kind: "roadAssembly" | "line" | "platform" | "turnout" | "buildingGroup" | "scatter",
      axis: { nodes: ["uuid", "..."] } | null,
      members: [
        { role: "forward", ref: "osm:way:uuid" },
        { role: "backward", ref: "osm:way:uuid" }
      ],
      parameters: {},              // 断面、站台、道岔、生成参数
      generator: {},               // 生成器/来源
      exportPolicy: "flatten" | "skip" | "convertWithTags"
    }
  },

  texts: {
    "uuid": {
      kind: "text",
      anchor: "osm:node:uuid",
      text: "...",
      exportPolicy: "convertWithTags" | "skip"
    }
  },

  guides: {
    "uuid": {
      kind: "guide",
      scope: "engineering",
      geometry: { kind: "line" | "arc" | "circle" | "clothoid", ... },
      exportPolicy: "skip"
    }
  }
};
```

约束：

- 原生实体可以引用 OSM 实体，反之不允许；
- 原生实体本身不写入 `.osm`；
- 道路中心线、文字、工程参考线不能出现在 OSM relation 的成员里；
- `exportPolicy`：
  - `flatten`：把成员或生成结果物化为 OSM 实体，原生记录本身不导出；
  - `skip`：完全不导出；
  - `convertWithTags`：转换为带标签的 OSM 实体（例如文字 → 带 `name` 的 node）。

### 2.3 EntityRef

跨层引用统一使用字符串 key：

```text
osm:node:<uuid>      osm:way:<uuid>        osm:relation:<uuid>
ofmp:assembly:<uuid> ofmp:text:<uuid>      ofmp:guide:<uuid>
```

```js
export const osmRef = (kind, id) => `osm:${kind}:${id}`;
export const ofmpRef = (kind, id) => `ofmp:${kind}:${id}`;
export const parseRef = (ref) => {
  const [ns, kind, ...rest] = ref.split(":");
  return { ns, kind, id: rest.join(":") };
};
```

- 单次查找用 `osmEntity()` / `nativeEntity()`；
- 循环或导出时用 `createEntityIndex(project)` 一次性建立 id/oid 索引，避免 O(N²) 重建投影；
- 跨层引用、关系成员、装配体成员、渲染样式、撤销恢复都用 `EntityRef` / `id`，不用 `oid`。这样上传后 `oid` 变化不会重写引用。

### 2.4 领域层

领域层不重复存几何或标签，只存实体无法表达的业务信息：

```js
domain = {
  nodeMeta: { nodeId: { extra? } },
  osmMeta: {
    "osm:way:<id>" | "osm:node:<id>" | "osm:relation:<id>": {
      category, geometry, displayName, domainProperties,
      structure?, spans?, routeMembers?, tags?, extensions?, extra?
    }
  },
  ofmpMeta: {
    "ofmp:text:<id>" | "ofmp:assembly:<id>": {
      category, geometry, displayName, properties, level, structure,
      tags, spans, routeMembers, extensions, extra
    }
  },
  featureOrder: [featureId],   // 兼容视图 features 的顺序来源
  defaults: {}                 // 编辑器记住的分类默认可视/属性
};
```

- `category` 是表现/业务分类，渲染层据此选样式，不是 OSM 身份；
- `displayName` 仅在和 `tags.name` 不同时保存；
- `domainProperties` 放 OSM 无法表达的编辑器字段；
- `properties` 不再是独立权威存储，它是 `tags` 的类型化视图；保存时由 `osmViewOf()` 合并回 `tags`；
- `level` / `structure` 写成 `tags.layer` / `tags.bridge` / `tags.tunnel`；`elevated` 这类非标准结构额外保存在 `domain.*Meta.structure`。

### 2.5 渲染层

```js
render = {
  entities: {
    "osm:way:<id>" | "osm:node:<id>" | "ofmp:text:<id>" | "ofmp:assembly:<id>": {
      style: {},
      styleRanges?: [],
      label?: {},
      display?: {}
    }
  },
  layers: {
    styles: { categoryId: {} },
    display: {},            // 含 styleRanges、min/maxZoom 等项目级显示规则
    stylePolicies: {},
    styleTheme: {}
  },
  assets: {
    references: []          // 图片、SVG
  }
};
```

约束：

- 只放视觉信息；不存语义标签、几何、装配关系；
- 通过 `EntityRef` 查找；
- 导出 OSM 时完全不读取本层；
- “未设置”与“空值”必须区分：新建/绑定的 render 记录只保证 `style` 存在，其余字段没有就是没有；只有真正加载 v6 分层文件时才归一化为空数组/对象。

## 3. 磁盘格式 v6

`FILE_SCHEMA_VERSION = 6`，`DATA_MODEL_VERSION = 2`，见 [layered-schema.js](../src/editor/model/layered-schema.js)。

```text
{
  format: "ofmp", schemaVersion: 6, dataModelVersion: 2,
  id, name, coordinateSystem, extent,
  entities: {
    osm:  { nodes: {...}, ways: {...}, relations: {...} },
    ofmp: { assemblies: {...}, texts: {...}, guides: {...} }
  },
  domain: { nodeMeta, osmMeta, ofmpMeta, featureOrder, defaults },
  render: { entities, layers: { styles, display, stylePolicies, styleTheme }, assets },
  extensions: { ...项目级扩展（planet、smartRoadModel、各类版本号等） }
}
```

### 3.1 字段归属

| 字段 | 权威位置 | 说明 |
| --- | --- | --- |
| `id` | 实体层 | 内部 UUID，不写进 OSM |
| `oid` | 实体层 | OSM 数据 id；`null` / 负数 / 正数三种状态 |
| `tags` | `entities.osm.*.tags` | 唯一 OSM 语义来源 |
| `properties` | 派生视图 + `domain.*Meta.domainProperties` | 能映射成标签的读 tags；纯编辑器字段进领域层 |
| `name` | `entities.osm.*.tags.name` | OSM 名称 |
| `displayName` | `domain.*Meta.displayName` | 仅当与 `tags.name` 不同 |
| `category` | `domain.*Meta.category` | 图层/业务分类，不是 OSM 标签 |
| `geometry` / `nodes` / `holes` | 实体层 | OSM way/relation 几何；原生实体用 axis/geometry |
| `widthM` | `tags.width` 或 `render.style.widthM` | 物理宽度进 tags，制图宽度进渲染 |
| `level` | `tags.layer` | 不混用 OSM `level` |
| `structure` | `tags.bridge` / `tags.tunnel`（非标准值另存 domain） | 地面段删除这两个标签 |
| `spans` | `domain.osmMeta` / `domain.ofmpMeta` 的 `spans` | 线路装配体保存分段与连续性；核心 way 仍单条 |
| `routeMembers` | `domain.*Meta.routeMembers` | 预留结构，后续迁到 `type=route` 关系 |
| `defaults` | `domain.defaults` | 编辑器记住的分类默认外观/属性 |
| `style` / `styleRanges` / `label` / `display` | `render.entities[ref]` | 纯视觉 |
| `smartRoad` / `smartFill` | `entities.ofmp.assemblies[id].parameters` / `.generator` | 中心线 + 断面 + 成员 |
| `railwayPlatform` / `railwayAlignment` / `railwayTurnout` | `entities.ofmp.assemblies` | 站台/道岔装配记录 |
| `buildingGenerator` / `scatter` | `entities.ofmp.assemblies` + domain 参数 | 生成来源与覆盖范围 |
| `engineeringGuideIds` | `entities.ofmp.guides` | 工程参考线 |
| `svgSource` / `svgTextBox` | `render.assets` / `render.entities` | 导入素材 |
| `displayUnion` / `displaySurfaceOnly` / `renderSourceObject` | `render` / `domain.extra` | 纯渲染标记或编辑器元数据 |
| 其余未归属字段 | `domain.*.extra` | 无损保留，往返不丢 |

### 3.2 无损往返规则

- 未归属字段统一进 `domain.*.extra`，读取时合并回扁平记录；保存时再拆回去；
- 节点记录不写冗余 `id`，空的 `oid` / `osm` / `tags` 不写，避免运行时形状与文件形状不一致；
- `render.layers.display` 写入前递归 `pruneUndefined()`，因为 `structuredClone` 保留 `undefined` 键而 JSON 会丢弃；
- 点要素标签写入 `entities.osm.nodes.tags`，运行时暴露在 `domain.osmMeta`，`project.nodes` 保持纯坐标表；
- 带 `extensions.svgSource` 的不可变几何跨撤销状态共享同一节点数组/节点对象，避免空间索引重建与大字符串重编码；
- `flattenLayeredProject()` 可以把 v6 文件还原为扁平对象，仅用于旧数据迁移和外部平面数据。

### 3.3 运行时 tags / properties 与 detach 边界

运行时与持久化同形（2026-12-02 起）：**运行时 `tags`、`domainProperties` 与 `.ofmp` / `.osm` 一样使用原始 OSM 键**。`osm:` / `ofmp:` 前缀只出现在旧历史状态和旧命名快照里，由恢复边界一次性迁移。`osm:` 本身是合法的 OSM 键前缀，**不能**按“键以 `osm:` 开头”判断泄漏。

#### 3.3.1 单字段只有一个家

单字段读写统一走 [tag-keys.js](../src/editor/entities/tag-keys.js)：

```js
read(feature, field)        // 权威存储位置
write(feature, field, value)
remove(feature, field)
has(feature, field)         // 存在性
readView(feature, field)    // 作者视图，保留显式清空
```

- 字段描述符声明 `kind: "tag" | "properties" | "free"`；归属由描述符决定，不再用裸 key 查表推断；
- `tag` / `free` 只写 `tags`；`properties`（领域字段）只写非枚举 `__domainBag`，普通记录上暴露为 `properties`；
- `propertyView(feature)` 是只读计算视图（tag 值 + 域字段 + 默认值 + 显式清空），每次新建，不持久化；
- 三态约定：缺失 = 默认值；`""` = 显式清空（存 `domainProperties[key] = ""`）；有值 = 正常值；
- `JSON.stringify(handle)` 依赖非枚举 `toJSON` 物化视图；`structuredClone(handle)` / `{...handle}` 只复制可枚举属性，会静默丢掉 `__domainBag`。

已知限制：默认值本来就是 `""` 的字段（如 `driving_side`）无法区分“默认”和“显式清空”；旧命名快照没有形状标记，恢复时统一剥一层前缀，是唯一残留歧义（该过渡期未发布）。

#### 3.3.2 detach：跨边界必须显式选择形状

统一入口 [detach.js](../src/editor/model/detach.js)：

```js
detachFeature(feature, { shape, id })
materializeDetachedValues(feature, record, { shape })
```

| shape | properties 内容 | 用途 |
| --- | --- | --- |
| `runtime` | `propertyView(feature)`，含默认值 | 剪贴板、拆分/合并结果，之后会 `adoptFeature` |
| `authored` | `domainValueObject(domainBag(feature))`，空则删除 | 文件形状、星球导入/截取、语义继承 |

helper 只负责克隆、删 `__ref`、tags 转原始键、物化领域值；**不改 id/ref、不裁剪几何、不清理 `attachment` / `svgSource`**，这些仍由调用方处理。

已复用：`cloneFeature()`、`cloneRuntimeProject()` 的 handle 分支、星球 `fileShape()`；并已迁移到 helper 的就地物化点包括 geometry 拆分/合并、area-operations、剪贴板、节点复制、行政边界切分、智能道路预览、road-metrics、星球归档、平行线应用、transfer。

静态守卫：

- [tag-keys.test.mjs](../tests/entities/tag-keys.test.mjs)：命名空间 helper 内部化、`stripLegacyOsmPrefix()` 仅用于恢复边界、禁止从 handle 读 `properties`；
- [detach-boundaries.test.mjs](../tests/entities/detach-boundaries.test.mjs)：扫描裸 `structuredClone(feature|f)`，要求就近物化或命中白名单；
- `{...handle}` 的静态检测尚未加入（大量合法的普通对象展开会误报），新增边界仍需人工确认。

细节推导、迁移边界与测试清单见 [07-runtime-tag-properties-storage.md](dev/relation/07-runtime-tag-properties-storage.md) 的「与运行时前缀的关系」「统一约定」「测试现状」三节。

## 4. Assembly：原生实体的核心抽象

OFMP 有一类“一个对象控制多个 OSM 实体”的数据，统一用 Assembly 表达：

| 原生实体 | OSM 产物 | 说明 |
| --- | --- | --- |
| 道路中心线 | 两侧 carriageway、sidewalk、cycleway way | 中心线本身不导出 |
| 带桥隧分段的线路 | 按 span 拆分的 way + `bridge` / `tunnel` | 分段参数在领域层 |
| 铁路站台 | 轨道 way、站台 way/面 | 站台布局在领域层 |
| 道岔 | 轨道 way | 几何与约束在领域层 |
| 建筑生成组 | 建筑 way | 生成参数在领域层 |
| 设施散布 | 设施 node/way | 覆盖范围在领域层 |

统一结构：

```js
{
  id,
  kind,
  axis,                  // 控制轴/中心线，领域层独有
  members: [{ role, ref }],
  parameters,            // 断面、站台、生成参数
  generator,             // 生成器/来源
  exportPolicy: "flatten"
}
```

道路中心线示例：

```js
// 实体层：真实可导出的 OSM way
entities.osm.ways["way-fwd"] = {
  nodes: [...],
  tags: { highway: "primary", oneway: "yes", lanes: "2", width: "7.5" }
};
entities.osm.ways["way-bwd"] = {
  nodes: [...],
  tags: { highway: "primary", oneway: "-1", lanes: "2", width: "7.5" }
};

// 实体层：原生装配体
entities.ofmp.assemblies["road-1"] = {
  kind: "roadAssembly",
  axis: { nodes: [...] },
  members: [
    { role: "forward", ref: "osm:way:way-fwd" },
    { role: "backward", ref: "osm:way:way-bwd" }
  ],
  parameters: { mode: "divided", carriagewayWidthM: 7.5, medianWidthM: 2 },
  exportPolicy: "flatten"
};

// 领域层 / 渲染层
domain.ofmpMeta["ofmp:assembly:road-1"] = { category: "road_assembly", displayName: "青屿大道" };
render.entities["ofmp:assembly:road-1"] = { style: { medianColor: "#dddddd" } };
```

规则：

- 中心线只存在于原生实体，不写进 OSM；
- 两侧 way 是真实 OSM 实体，可直接导出；
- 编辑中心线后由装配体重新生成成员 way；直接编辑派生 way 时标记装配体为脏，或提供“脱离装配体”；
- 导入 OSM 不创建装配体；提供“从选中 way 创建道路装配体”的领域操作；
- 不在 OSM 中创建 `type=ofmp_road` 之类的自定义 relation。

桥隧分段：

```js
entities.ofmp.assemblies["line-1"] = {
  kind: "line",
  axis: { nodes: [...] },
  members: [
    { role: "ground", ref: "osm:way:way-ground" },
    { role: "bridge", ref: "osm:way:way-bridge" },
    { role: "tunnel", ref: "osm:way:way-tunnel" }
  ],
  parameters: { spans: [...] },
  exportPolicy: "flatten"
};
```

当前实现中 `spans` 仍由单条核心 way 承载，装配体保存分段与连续性；物理拆成多段核心 way 尚未完成。

## 5. 关系数据模型

### 5.1 两类关系

| 关系 | 层 | 说明 |
| --- | --- | --- |
| OSM relation | `entities.osm.relations` | 有 `tags`、有序 `members`、角色、OSM 元数据；可直接导出 |
| OFMP 领域关联 | `entities.ofmp.assemblies` + 领域元数据 | 装配体成员、覆盖范围、非 OSM 业务关系；不导出 |

- OSM 关系的成员只能引用 `entities.osm`；不能引用 Assembly/文字/工程参考线。
- 道路中心线控制两侧 way 这类关系不是 OSM relation，而是原生 Assembly。
- 运行时仍暴露扁平 `project.relations` 兼容数组，旧行政工具、历史快照和星球代码不需要一次性重写；持久化写入 `entities.osm.relations`。

### 5.2 成员引用规则

| 成员类型 | `ref` 指向 | 说明 |
| --- | --- | --- |
| `node` | `entities.osm.nodes[id]` | 点对象、路径顶点；文字对象的锚点节点也可以被引用 |
| `way` | `entities.osm.ways[id]` | 线或多边形 way |
| `relation` | `entities.osm.relations[id]` | 父子关系，例如 route_master → route、boundary → subarea |

- 成员引用统一用 `osm:` EntityRef 或运行时内部 UUID，由 `parseRef()` / `memberId()` 统一解析；
- 关系成员永远引用内部 UUID，不引用会变化的服务器 `oid`；复制、粘贴、上传后重写 ID、星球窗口合并都不会破坏成员关系；
- 一个 node 被两个点要素包裹时，保存会直接报错（同一节点不能有两个点要素），不会静默合并。

### 5.3 类型与角色

首批支持的类型：

| `tags.type` | 必需标签 | 成员与角色 | 说明 |
| --- | --- | --- | --- |
| `multipolygon` | 无（通常带 `natural` / `landuse` / `building`） | `outer`、`inner`，way 为主 | 外环可拆成多条未闭合 way |
| `boundary` | `boundary=administrative`、`admin_level` | `outer`、`inner`、`admin_centre`、`label`、`subarea` | 行政边界；与旧行政关系兼容 |
| `route` | `route=bus/train/...` | 有序 `stop`、`platform`、`way`，可带 `forward` / `backward` | 线路，顺序有语义 |
| `route_master` | `route_master=...` | `relation` 成员 | 线路总表 |
| `restriction` | `restriction=...` | `from`、`via`、`to` | 转向限制；`via` 可为 node 或 way |
| `public_transport` | `public_transport=stop_area/...` | `stop`、`platform`、`stop_area` 等 | 站点组 |
| `associatedStreet` | `type=associatedStreet` | `street`、`house`、`address` | 地址关联 |

角色是字符串，不是枚举。对已知类型做白名单校验，未知角色原样保留并提示：

```js
export const RELATION_ROLES = {
  multipolygon: ["outer", "inner", ""],
  boundary: ["outer", "inner", "admin_centre", "label", "subarea", ""],
  route: ["", "stop", "platform", "forward", "backward", "stop_entry_only", "stop_exit_only"],
  restriction: ["from", "via", "to"],
  public_transport: ["stop", "platform", "stop_area", "stop_position", "entrance", ""],
};
```

不做“角色必须小写”的硬校验；导入时保留历史大小写，编辑器提示并建议规范化。

### 5.4 多面关系

`multipolygon` 的几何由 way 成员拼环：

1. 按成员出现顺序收集 way 的节点链；
2. 以端点为键建立邻接表；
3. 从任意端点开始，优先选择未使用且与当前端点相接的 way；
4. 回到起点形成闭环；无法继续时保留开放链并报告 `open-ring`；
5. 某端点有超过两条未使用 way 时报告 `branched-ring`；
6. 环方向不作为唯一判据，优先按角色分类，再用几何包含关系验证；
7. inner 环取代表点做 point-in-polygon，选择面积最小的包含 outer；无包含报告 `inner-outside`。

实现走“派生为临时面对象”路线：为关系生成带 `holes` 的派生 polygon，复用现有面填充、描边、标签、命中与缩放规则；开放链退化为成员线。一个 way 可以同时属于多个多面关系。

### 5.5 行政关系兼容与迁移

旧行政关系是“地名对象 ↔ 边界线对象”，不是标准 OSM boundary relation。迁移分两步，当前已完成第二步：

```js
// 读取旧文件时：{a, b} → 标准关系
{
  id: "legacy-uuid",
  type: "boundary",
  tags: { type: "boundary", boundary: "administrative", admin_level: "8", name: "..." },
  members: [
    { type: "node", ref: "place-node-id", role: "label" },
    { type: "way", ref: "boundary-feature-id", role: "outer" },
    { type: "way", ref: "other-boundary-id", role: "outer" }
  ],
  extensions: { administrative: { placeId: "place-feature-id" } }
}
```

- 迁移后不再写 `a` / `b`；旧字段只在读取阶段被识别；
- 同一地名的多条旧关系合并为一条标准关系，新增/取消边界时替换该关系对象，保持撤销快照可用；
- 行政工具、边界拓扑、星球窗口、样式与校验都通过 `extensions.administrative.placeId` 和 `outer` 成员查找边界；
- 文件里仍保留 `domain.osmMeta["osm:relation:<id>"].legacy = {type, a, b}` 用于无损往返；保存时 `members` 由 `relationMembers()` 重新派生，避免星球裁剪后残留指向已删除对象的镜像。

### 5.6 运行时关系索引

```js
export function buildRelationIndex(project) {
  // parentsByMember: "way:<id>" -> Set<relationId>
  // childrenByRelation: relationId -> Set<relationId>
  // relationsByType: type -> Set<relationId>
}
```

- 索引不持久化，避免双向数据不一致；
- 用途：成员选中时显示所属关系；route/boundary 渲染找父关系；删除对象时级联清理成员；校验重复成员、环引用、空关系；复制/粘贴与星球窗口物化时重映射成员；
- 索引随 `revision` / 关系数组变化重建；单个关系对象变化只失效该关系。

### 5.7 删除与拓扑编辑

- 删除节点：若它是 `via`、`label` 或 route 的 `stop` 成员，先提示；确认后从关系中移除；
- 断开/连接/反向/分割 way：同步更新关系成员；
- 删除对象后清理成员，空关系按规则提示或保留；
- 复制对象：关系成员一起复制并重映射，关系标签保留，`osm` 清空；
- 合并项目/星球窗口：成员 ID 重映射；跨窗口父关系保留为不完整关系。

### 5.8 校验不变量

1. `members` 中每个 `ref` 在当前项目或星球窗口中存在，或显式标记 `incomplete`；
2. `type` 只允许 `node`、`way`、`relation`；
3. 同一关系不允许完全重复的 `(type, ref, role)`；不同角色重复给警告；
4. 关系不能直接或间接包含自身；
5. `way` 成员必须是 `line` / `polygon`；`node` 成员必须存在对应节点；
6. `multipolygon` 至少一个 `outer`；`boundary` 至少一个 `outer` 或 `admin_centre`；`restriction` 必须有 `from` / `via` / `to`；
7. 空关系保存时警告，导入时允许保留。

拓扑检查在 `validateRelation()` / [topology.js](../src/editor/relation/topology.js) 中执行：空关系、未知类型、环闭合/分叉/自交/重复线段、转向限制槽位与连接、站点顺序、重复关系。

## 6. 关系编辑与撤销

### 6.1 已接入能力

- 菜单“编辑 → 关系…”打开关系面板，列表支持搜索、类型展示、成员数与错误数；
- 编辑器支持名称、标签、成员增删、角色下拉、上下移、反转、按连接性排序、缩放到关系、选择全部成员；
- `restriction` 支持“按选择填入 from/via/to”，校验缺少槽位与 primitive 类型；
- 父关系/子关系可浏览；删除关系会清理父关系的成员引用；
- 关系伪图层支持锁定只读；锁定或旧行政关系时成员与标签控件不可编辑；
- “关系样式…”复用图层样式对话框，读写 `relation_*` 伪类别；
- 复制/粘贴会带上成员全部在选区内的关系，并重映射成员、清空 `oid` / `osm`。

### 6.2 选择模型

关系选择是**并行集合** `selectedRelations`，不改变普通对象 `selected` 的既有语义：

- 选中关系时清空普通对象选择和节点选择，但地图仍高亮关系；
- 普通对象命中优先于关系命中，避免关系线覆盖对象后无法选中对象；
- 关系列表可选、可缩放、可“选择全部成员”；当前列表多选与批量操作尚未完成。

### 6.3 命令层与事务

为什么需要命令层：

- 关系修改经常跨多个对象（后端 way、成员顺序、行政地名关联），必须在一个事务里完成；
- 历史记录仍以项目快照为主，但命令层负责校验和级联，避免 UI 直接改数组导致索引与成员不一致。

命令 API（[commands.js](../src/editor/relation/commands.js)）：

```js
createRelation / deleteRelation
addMembers / removeMembers
changeMemberRole / reorderMembers / reverseMembers
setRelationTags
relationsForCopy / pasteRelations
```

所有命令都通过 `app.edit(transaction, label)` 执行，进入统一撤销栈。历史快照仍按扁平 `nodes + features` 压缩（维持增量 diff 能力），恢复后重新构造分层运行时，避免撤销把项目降级成扁平对象。

### 6.4 关系检查器与属性面板（摘要）

术语与显示规则（2026-11-30 决策）：

- 统一使用**装配体**（assembly），不再新增「智能关系」说法；判定由 `nativeAssemblyKind()` 派生，智能道路 / 站台 / 道岔共用「装配体」药丸；
- **能单独选中的对象才显示面板**；不能单独选中的派生部件点击归父级；
- 选中、渲染、高亮分开：持久化的是选中对象与渲染数据，高亮属于表现层；
- 命中暂不改，`hitFeature()` / `smartVisualHitAt()` / `hitRelation()` 保持现状。

目标页签（[04-inspector-provider.md](dev/relation/04-inspector-provider.md)）：

| 种类 | 页签 |
| --- | --- |
| 点 / 线 / 面 / 关系 | `对象` / `变换` / `图层/渲染` |
| 道路 | `道路` / `对象` / `变换` / `图层/渲染`（只有道路有额外页） |

- OSM 无关数据进「道路」页；名称、OSM 标签、父对象/成员/操作进「对象」页；高度与结构归「图层/渲染」页；
- 对象页提供**语义模式**（下拉框 + 输入框）与**列表模式**（纯 `键 = 值` 标签列表）两种视图，同源编辑，切换不丢改动；
- 分类标签（`category.osm`、关系 `type`）与派生标签（`oneway`、`admin_level`）只读；只有自由标签允许 `× · 删除标签`，语义/实体列只允许 `🗑 · 删除值`；
- 未填完的自定义标签行在失焦切换时不提交；提交时只清理其他未填完的自定义行。

现状：第一版面板结构已落地（[05-panel-ownership-and-assembly.md](dev/relation/05-panel-ownership-and-assembly.md)）。页签已是 `对象 / 变换 / 图层/渲染`（道路多一个 `道路` 页），控件归页优先读分区声明的 `data-inspector-page`，类名匹配只作迁移期兜底；对象页语义/标签列表两种视图已统一。把右栏面板改为“按对象种类注册分区”的统一入口（Inspector Provider）尚未开始，`panels()` 仍是显式刷新入口。术语细节见 [03-entity-kind.md](dev/relation/03-entity-kind.md)。

## 7. 渲染

### 7.1 管线

```text
drawing(project, options)
  → { geometry, decorations, geometryPlan } 等分段
  → #sceneUnderlay（水下/底图） / #scene（普通对象） / #overlay（选择、测量、关系/装配体叠加）
  → resolvedStyle(project, feature, zoom) 解析样式
  → extensions.display.styleRanges 管缩放规则
```

样式读取统一走 `renderFields(project, feature)`（[entry.js](../src/editor/render/entry.js)）：

- 有 `featureRef` 且 `render.entities[ref]` 存在 → 用记录中的 `style/styleRanges/label/display`；
- 活手柄（live handle）→ 原样返回，避免每帧复制；
- 无记录 → 回退扁平字段；再缺失 → 使用图层默认样式。

### 7.2 两条渲染路线

- **路线 A：派生为临时 feature（多面）**。为 `multipolygon` 生成带 `holes` 的派生面对象，复用现有面填充、描边、文字、图标、导出、命中测试；需要按关系 ID 和成员签名缓存，成员变化时失效。
- **路线 B：独立关系绘制层（boundary / route / restriction）**。在普通场景之上叠加线、图标、标签和高亮；关系选择/命中有独立测试，不干扰普通对象的绘制顺序与保留场景。

当前组合使用：多面走 A，线路/边界/限制走 B；叠加层目前复用 `#overlay`，独立的 `#relationScene` 分组尚未拆出。

### 7.3 各类型绘制

- **multipolygon**：派生面进入普通面绘制，默认在 landuse 之上、建筑之下；外环描边 + 内环挖洞；无效几何降级为成员线并提示；完全缺失成员时画虚线轮廓，不阻塞其他渲染。
- **boundary**：way 成员画虚线，线型来自 `relation_boundary` 样式；标签优先取 `label` 成员名称，其次关系 `name`；行政级别影响文字优先级与线宽；不重复描边普通道路/水系。
- **route**：按成员顺序拼接 way，允许不连续；叠加在普通道路之上；stop/platform 画标记；断链处提示；选中时显示顺序编号。
- **restriction**：在 `via` 节点画禁止转向图标，可选 from/to 箭头；低缩放只画小点。
- **Assembly**：样式从 `render.entities["ofmp:assembly:<id>"]` 读取；中心线/控制轴只画编辑辅助或视觉参考；两侧 way 仍走普通对象渲染；装配体可有独立可见性、锁定和缩放规则；导出时只输出核心 way。

### 7.4 关系伪类别与样式

关系不是基础类别，需要“伪类别”参与图层样式、`styleRanges`、可见性、锁定、不透明度和缩放范围：

```js
export const RELATION_CATEGORIES = [
  { id: "relation_multipolygon", name: "多面关系", geometry: "polygon", group: "关系", order: 5 },
  { id: "relation_boundary", name: "行政边界", geometry: "line", group: "关系", order: 6 },
  { id: "relation_route", name: "线路", geometry: "line", group: "关系", order: 7 },
  { id: "relation_restriction", name: "转向限制", geometry: "point", group: "关系", order: 8 },
];
```

- 样式键使用伪类别 ID，不把 `type=multipolygon` 当样式键；
- 关系自己的 `style` / `styleRanges` 覆盖伪类别默认值；
- 关系标签（`name`、`ref`、`name:*`）用于文字，不进入样式；
- 不把关系样式写进 OSM 标签。

### 7.5 缓存与命中

- 关系几何按关系 ID + 成员签名缓存；`revision` 变化重建，`geometryRevision` 变化只重建受影响成员；
- 关系数组引用变化重建全部关系索引，单个关系对象变化只失效该关系；
- 视口裁剪只组装与 `paintViewport` 相交的关系；低缩放跳过 inner 环与标签；
- 命中优先级：普通对象节点/线段 → 限制图标 → 关系线/面 → 空白；
- 关系被普通对象完全覆盖时，可隐藏上层对象或用关系列表选择。

### 7.6 星球模式

- 成员在窗口内的部分正常绘制；
- 成员在窗口外时标记 `incomplete`，画虚线/提示；
- 跨窗口 `multipolygon` 只绘制窗口内可闭合的环，无法闭合时降级为成员线；
- 关系样式从项目样式解析，不从窗口临时项目另建一套；
- 窗口写回后失效关系缓存；
- 当前已实现“成员可用即物化”的普通关系，缺失成员不阻塞渲染。

## 8. OSM 格式互通

### 8.1 分层定位与流程

- 导入只产生 `entities.osm`，不创建 Assembly、文字、工程参考线；
- 导出只读取 `entities.osm`，不读取领域层和渲染层；
- 原生实体在导出前按 `exportPolicy` 处理；
- `.osm` 里不写 `ofmp:*` 标签，也不写装配体/中心线记录；
- 导入和导出都走中间数据集，不在解析过程中直接改项目，失败时不会留下半个项目。

```text
导入：.osm 文件
  → 解析为 OSM 数据集（node/way/relation + metadata）
  → 校验引用完整性
  → 投影/地理参考转换
  → 写入 entities.osm
  → 由 tags 派生 domain.osmMeta.category 与 properties 视图
  → 生成默认 render 样式
  → 单个 edit() 事务写入项目

导出：OFMP 项目
  → 读取 entities.osm
  → 对 entities.ofmp 执行 flatten / convertWithTags
  → 合并 tags 与 properties 视图
  → 分配负 ID（本地新建）
  → 写 OSM XML / osmChange
```

### 8.2 地理参考

平面项目没有经纬度。当前实现：

- 导入：按数据包围盒生成米制项目，内部坐标为米；
- 导出：在“导出地图…”选择 `OSM 数据 (.osm)` 后，填写画布左上角/右下角经纬度，按线性等距映射换算；
- 星球项目不能直接按画布导出 OSM，需先进入局部窗口；
- 不会静默把米制坐标当经纬度：没有地理参考时用对话框让用户确认角点。

### 8.3 中间模型

```js
export function createOsmDataset() {
  return {
    bounds: null,
    nodes: new Map(),      // osm id -> { id, lat, lon, tags, meta }
    ways: new Map(),       // osm id -> { id, nodes: [ids], tags, meta }
    relations: new Map(),  // osm id -> { id, members: [{type, ref, role}], tags, meta }
  };
}
```

中间模型直接使用 OSM ID，不用内部 UUID；负 ID 在导出/上传阶段分配。`meta` 保存 `version / changeset / timestamp / uid / user / visible / incomplete / action`。

### 8.4 XML 读写

读取（[import.js](../src/osm/import.js)）：

- 读取 `osm`、`bounds`、`node`、`way`、`relation`、`changeset`、`member`、`tag`、`nd`；
- 保留属性：`id`、`lat`、`lon`、`version`、`timestamp`、`changeset`、`uid`、`user`、`visible`、`action`；
- 成员顺序严格按 XML 出现顺序；
- 非法 XML、重复 ID、悬空引用给出可定位错误；
- 支持 osmChange 包装。

写出（[xml-writer.js](../src/osm/format/xml-writer.js)）：

```xml
<?xml version='1.0' encoding='UTF-8'?>
<osm version='0.6' generator='OFMP'>
  <bounds minlat='...' minlon='...' maxlat='...' maxlon='...'/>
  <node id='-1' lat='...' lon='...' version='0' changeset='...' timestamp='...' visible='true'>
    <tag k='name' v='...'/>
  </node>
  <way id='-2' version='0' changeset='...'>
    <nd ref='-1'/>
  </way>
  <relation id='-3' version='0' changeset='...'>
    <member type='way' ref='-2' role='outer'/>
    <tag k='type' v='multipolygon'/>
  </relation>
</osm>
```

osmChange 顺序：create 为 node → way → relation；modify 同序；delete 为 relation → way → node，避免悬空引用。

### 8.5 实体映射

| OFMP 分层 | OSM | 说明 |
| --- | --- | --- |
| `entities.osm.nodes` | `node` | 直接导出；点对象标签写到对应 node |
| `entities.osm.ways` | `way` | 节点顺序即 `nd` 顺序 |
| `entities.osm.relations` | `relation` | 成员顺序、角色、标签原样导出 |
| `entities.ofmp.texts` | `node`（`convertWithTags`）或跳过 | OSM 没有文字对象 |
| `entities.ofmp.assemblies` | 其核心成员 way（`flatten`） | 装配体本身不导出 |
| `entities.ofmp.guides` | 无（`skip`） | 工程参考线不导出 |
| 面要素 `holes` | `multipolygon` relation | 导出前转换，不能只写闭合 way |

### 8.6 标签映射

导入：

1. 用 `tags` 匹配图层目录的 `osm` 字段，例如 `highway=residential` → `street`；
2. 匹配不到时按 `building=*`、`natural=water` / `waterway=*`、`landuse=*` 等回退；其余进 `custom_point` / `custom_line` / `custom_polygon`，原始标签完整保留；
3. 分类结果写入 `domain.osmMeta.category`，不写回 tags；
4. 调用 `ensureProperties()` 生成 properties 视图；
5. 不删除未知标签。

匹配规则按 JOSM 预设的标签组合解释，而不是只看单个主键：

- 图层的每个限定键都是必需键；命中多个图层时匹配键越多越优先；缺少限定键或限定值不同则只有通用 base 命中；
- `building=*` 的 `*` 等价于 JOSM 的 `keyvalue!`：键存在且不是 `no` / `none` 即匹配；未知建筑类型进通用建筑图层；
- 闭合的 `railway=platform` / `aeroway=terminal` way 按面导入；`highway=pedestrian + area=yes` 进广场；
- 行政边界按级别划分；`boundary=administrative` 缺少有效 `admin_level` 时进 `custom_line`，保留标签但不臆造级别；
- `place=*` 节点不自动转成文字对象，否则会丢失 `oid`，破坏“导入 → 导出保留原 ID”的约束；
- 不逐一映射全部 JOSM 预设，POI 级预设保留为 `custom_*`，原始标签完整保留，后续可在编辑器内升级图层。

导出：

1. 复制 `entities.osm.*.tags`；
2. 合并 properties 视图中的已知字段；
3. 保证 `highway` / `railway` / `building` / `landuse` / `natural` / `waterway` 等主标签存在；
4. 不写 `category`、`style`、`displayName`、`domainProperties`、`extensions`。

### 8.7 多边形、洞与关系成员

- 无洞多边形：导出为闭合 way，首尾节点相同；
- 有洞多边形：外环保留原 way，每个洞生成匿名 inner way，再写 `type=multipolygon` 关系，关系标签从原对象复制；
- 导入 multipolygon 默认保留为关系（保真）；只有所有环都是闭合 way 且无额外标签时，才可选折叠为带 `holes` 的面对象，权威数据仍是关系；
- 关系成员按内部 UUID → OSM ID 转换：

| 内部成员（只能引用 `entities.osm`） | 导出 OSM |
| --- | --- |
| `{type:"node", ref:"osm:node:<uuid>"}` | `<member type="node" ref="<osm id>" role="..."/>` |
| `{type:"way", ref:"osm:way:<uuid>"}` | `<member type="way" ref="<osm way id>" role="..."/>` |
| `{type:"relation", ref:"osm:relation:<uuid>"}` | `<member type="relation" ref="<osm relation id>" role="..."/>` |

导出前建立 `node/way/relation` 三张内部 UUID → OSM ID 表；已同步对象用正 `oid`，新建对象分配负 `oid`。

### 8.8 点对象、文字与生成对象

- 点对象：OFMP 用“共享 node + 一个点要素”表达；导出时把点要素标签写到 node；导入时先建共享节点，有标签才建点要素；一个 node 最多一个带标签点要素；
- 文字对象：OSM 没有文字实体。默认 `convertWithTags` 导出为 node + `name` 标签（可配合 `place=locality` 等），也可 `skip`；不导出无标签 node；
- 智能道路：中心线不导出，两侧 carriageway / sidewalk / cycleway 正常导出；成员未物化时先 `flatten`；
- 建筑生成器、设施散布生成的对象是 OSM 实体，正常导出；生成参数留在领域层；
- SVG/图片参考属于渲染层，不导出。

### 8.9 `id` / `oid` 与负 ID

- 导入：XML `id` 写入 `oid`，内部 `id` 重新生成；
- 导出：复用已有正/负 `oid`；缺失或重复的本地对象才在本次导出会话分配新负 ID；
- 分配表只在本次会话内有效，不写回项目；重复 `oid` 产生 `duplicate-oid` 警告；
- 复制/粘贴不复制正数 `oid`，否则同一服务器对象会被上传两次。

## 9. 运行时分层

### 9.1 对象模型

运行时也是三层唯一存储，`features` / `nodes` / `styles` 只是兼容视图：

| 层 | 内容 |
| --- | --- |
| `entities.osm.nodes/ways/relations` | OSM 实体几何与标签 |
| `entities.ofmp.assemblies/texts/guides` | 原生实体 |
| `domain.osmMeta / ofmpMeta / nodeMeta` | `category/geometry/displayName/properties/spans/routeMembers/extensions/extra` |
| `domain.featureOrder` | `features` 视图的顺序来源 |
| `render.entities[ref]` | `style/styleRanges/label/display` |
| `render.layers` | 项目级 `styles/display/stylePolicies/styleTheme` |

`runtimeProject()` 把 `entities/domain/render` 定义为**不可枚举**属性，因此：

- `JSON.stringify(project)`、`{...project}`、`structuredClone(project)` 得到的仍是扁平形状（`nodes/features/styles/defaults/relations/extensions`），旧测试与旧 IPC 不受影响；
- 保存走 `serializeProject()` 读三层，不依赖扁平视图。

`features` 是过渡期兼容视图（[feature-adapter.js](../src/editor/runtime/feature-adapter.js)）：

- `materializeFeatures(project)` 按 `featureOrder` 生成句柄数组；
- 每个句柄的字段都是 getter/setter：`nodes` ↔ `entities.osm.ways[id].nodes`，`level` ↔ `tags.layer`，`style` ↔ `render.entities[ref]`，`extras` ↔ `domain.*.extra`；
- 旧代码 `feature.xxx = y` 仍然生效，写的是三层记录本身；
- `invalidateFeatures()` 是结构变更后的唯一失效点；句柄身份在此之前保持稳定，相机/路网缓存可以安全复用。

### 9.2 调用链

打开与校验：

```text
JSON.parse / 导入器输出
  → validateProject(data)
      ├ 已是 v6 分层：runtimeProject(data, { normalizeRender: true })
      └ 旧扁平/v5： validateProjectData → runtimeProject(toLayeredProject(data))
  → app.loadProject() 继续使用 project.features / project.nodes 平铺接口
    但读写指针已落到 entities / domain / render
```

编辑：

```text
addFeature / 工具
  → addFeatures(project, records) → adoptFeature(record)
      ├ 实体层：ways / nodes / assemblies / texts
      ├ 领域层：category、properties、extras、featureOrder
      └ 渲染层：style、styleRanges、label、display
  → 返回绑定句柄（getter/setter 直连三层记录）
```

渲染：

```text
drawing(project)
  → tiles.js 可见性：objectVisibleAtZoom / displayLevelOverride / displayLevelMax
      全部读取 renderFields(p, f).display
  → pieces() / surface() / casing()：featureStyle → resolvedStyle
  → renderFields(project, feature)：render 层优先，活手柄原样返回，缺失回退扁平字段

相机：requestCameraScene
  → CameraRenderer.request/sync（分块 postMessage project/features/nodes）
  → camera-worker.js drawing(projectSnapshot, { streamSceneParts: true })
  → publishCameraScene → prepareCameraScene() 增量挂载

叠加层：renderEditorOverlays(renderScale)
  → relationLayerMarkup() / assemblyLayerMarkup()
```

> 相机与路网缓存（`roadGeometry`、`framePaths`、`RoadTerminalIndex`）以 feature 对象和 `f.nodes` 数组身份为 key。分层句柄的 `nodes` getter 始终返回 `entity.nodes` 同一数组，`__features` 集合在结构变更前保持稳定，因此缓存仍然命中。

历史与保存：

```text
历史：edit() → HistoryCodec.capture(project)
        快照仍按平铺 nodes + features 压缩（维持增量 diff 能力）
      撤销恢复 → runtimeProject(toLayeredProject(snapshot))
        避免撤销后退回扁平对象

保存：saveProjectFile → serializeProject(roadMetricsForSave(project))
        → JSON.stringify(toLayeredProject(project), null, 2)
      自动保存 / Android 存档 → 同一个 serializeProject
```

新代码与外部读取：

```text
project-api.js
  → projectView(project) → layeredProject()
      → osmEntities / nativeEntities / domainView / renderView
  → projectEntity / projectDomain / projectRender / projectRefOf
```

### 9.3 实施中处理过的问题

| 问题 | 原因 | 处理 |
| --- | --- | --- |
| `push` 之后修改副本，修改丢失 | `push` 把普通记录 adopt 成新句柄，外部副本与存储脱钩 | `addFeatures` / `collection.add()` 返回插入后的句柄，粘贴、拆分、面运算改用返回值 |
| 删除后重新插入的句柄失效 | 句柄仍指向已删除的层记录 | `materialize()` 检查实体记录是否还在；不存在则用 `cloneFeature` 复制快照重新 adopt |
| 集合方法重复插入 | `add()` 内部 `push` 与 `splice/unshift` 重复插入同一批句柄 | 拆成“只解析、不改集合”的 `materialize(items)`，各方法自行决定插入位置 |
| `FeatureCollection extends Array` 的副作用 | `map/filter/slice` 返回子类实例，`deepEqual` 因原型不同失败 | 改为普通 Array + 非枚举方法，`filter/map` 自然返回普通数组 |
| 历史恢复把运行时降级成扁平 | `restore()` 返回 `JSON.parse` 的扁平对象 | capture 记录是否分层；restore 末尾按需 `runtimeProject(toLayeredProject(...))` |
| SVG 源几何引用身份丢失 | 分层转换默认复制节点数组/对象，导致空间树重建 | `toLayeredProject` 对 `extensions.svgSource` 保留原数组与节点对象；restore 后重新登记 `svgCache` |
| 点要素标签归属 | 文件把标签写在 node，编辑器把 `project.nodes` 当纯坐标表 | 运行时标签放 `domain.osmMeta[ref].tags`；保存时写回 `node.tags` |
| 节点编辑元数据往返丢失 | `generatedBy/generatedFor` 等写在节点上，运行时只暴露实体表 | `runtimeProject` 加载时把 `nodeMeta.extra` 合并回节点，保存时拆回去 |
| `elevated` 结构别名 | OSM 只有 `bridge=yes`，保存/重载会变成 `bridge` | 句柄 setter 把非标准结构写入 `domain.structure`；读取时优先 domain |
| 装配体的 `extensions` 赋值被装饰器吃掉 | `extensions.smartRoad` 是指向 `parameters` 的 getter，整体赋值未写入实体 | assembly 的 `extensions` setter 先拆出 `smartRoad/smartFill` 写实体，再装饰其余字段 |
| “未设置”与“空值”混淆 | 新建 render 记录默认写 `styleRanges: []` 会被当成已授权样式 | 新建/绑定只保证 `style` 存在；只有加载 v6 分层文件才归一化空值 |
| `undefined` 键与 JSON | `structuredClone` 保留 `undefined`，JSON 丢弃 | 写 `render.layers.display` 前递归 `pruneUndefined()` |
| 节点记录冗余字段 | 写入器补 `id/oid:null/tags:{}/osm:null`，与运行时形状不同 | 不再写冗余 `id`，空的 `oid/osm/tags` 不写 |
| 测试对原型/引用敏感 | 句柄与扁平记录、集合原型、restore 引用不同 | 历史/行政区/平台测试改为 JSON 归一化后比较；平台快照先过 `validateProject` |
| 撤销“线上插入的节点”后报 `undefined.x`，底图不刷新/无法选中 | 保存后撤销走冷 ref 历史，`applyTransition` 替换 live handle；旧 NodeWindow 仍登记在已删除节点上，`updateNodeWindows` 用旧句柄重建索引，在 `revision++` 前抛错 | 以 `state.owners` 为准：仍登记在已删节点上的窗口判定过期，注销并丢弃；`bounds` 跳过缺失节点。残留边界：`unregister` 遍历实时节点数组而非注册快照，句柄数组整体替换时 owners 可能残留旧登记，由下次更新幂等清理；完整修法是为每个窗口保存 `registeredIds` 快照 |

## 10. 迁移与版本策略

- `.ofmp` 的 `schemaVersion` 升到 6；新增 `dataModelVersion: 2` 表示三层字段归属版本；
- `dataModelVersion: 1` 的分层文件仍可读取（旧字段位置），保存后写 v2；
- 高于 2 直接拒绝；
- `schemaVersion` 必须精确等于 6；高于 6 报“不支持此项目版本”，不静默降级；
- `validateProject()` 保持严格/宽容两种模式；旧项目打开时先迁移再校验；
- 不提供“另存为旧版”选项，避免能力倒挂。

### 10.1 旧扁平档的分类与升级

「旧版」指 `schemaVersion: 5` 的扁平档（`VERSION = 5`，无 `entities` 分层、无 `layered-schema.js`、无 `src/osm/`）。`package.json` 的版本号不可靠，判断新旧要看 `schemaVersion` 与是否存在 `entities.osm/ofmp`。

旧档打开时，**主分类来自每个对象已保存的 `category`**，不会按 tags 重新匹配所有图层。只有以下历史迁移会改分类，顺序固定：

1. 设施别名与退休分类（如 `aerialway_station_point` → `aerialway_station`，`parking_point` / `hospital` / `school` → `custom_point`）；
2. 建筑子类型推断（仅 `schemaVersion < 6`，由 `tags.building` / `properties.building` 映射到细分建筑图层；`building=yes/no` 保持通用 `building`）；
3. `category = boundary` → `boundary_*` 并补 `boundary=administrative` / `admin_level`；
4. `label_poi` → `custom_point`；`svg_line` / `svg_polygon` → `svg_path`；
5. 版本阶梯 v1→…→v5→v6 与 `dataModelVersion` → 2；
6. 校验阶段只保证 `category` 可解析、`geometry` 与图层匹配，`ensureProperties()` 补默认值但**不改分类**。

升级流程：

```text
读取 JSON
  → validateProject()
      ├ 已是 v6 分层：runtimeProject()
      └ 旧扁平/v5：validateProjectData()（结构/关系/几何/样式迁移、建筑推断、版本阶梯）
                    → toLayeredProject()（osmViewOf 语义投影）
                    → runtimeProject()（生成运行时句柄）
```

OSM 导入与旧档升级共用 `catalog.osm` 匹配，但方向不同：导入按标签组合匹配图层（限定键越多越优先，未命中进 `custom_*` 并完整保留标签），分类结果只写 `domain.osmMeta.category`，不回写 tags；`place=*` 节点不自动转文字对象，避免丢失 `oid`。

完整的旧档升级边界矩阵、OSM 导入分类矩阵、properties 写入审计与命名空间历史见 [06-legacy-layer-classification-and-migration.md](dev/relation/06-legacy-layer-classification-and-migration.md)。

v5 → v6 迁移要点：

1. 旧行政关系补成员镜像并合并为标准 `type=boundary`，写入 `extensions.administrative.placeId`；
2. 初始化 `schemaVersion: 6`、`dataModelVersion`；
3. 旧项目没有 `oid`，全部置为 `null`；运行时建立不持久化的 oid 索引；
4. 关系索引打开后由 `buildRelationIndex()` 构建；
5. 历史快照自然包含关系；补充“关系引用的节点不被 `compactGeometry` 误删”“快速路径不漏关系变更”用例；
6. 星球窗口先兼容旧行政关系，再按成员筛选物化普通关系；
7. 新增关系伪类别 `relation_*` 与最简默认样式；旧项目没有这些键时使用内置默认值，不强制写回。

## 11. 实施进度（2026-12-02）

> 图例：`[x]` 已实现并有用例；`[ ]` 未完成或仍需收尾。

### 阶段零 · 运行时 tags / properties 统一

- [x] `properties` 不再单独存储，改为由 tags + 领域字段 + 默认值计算出的只读视图
- [x] 绑定句柄不再暴露 `properties` 访问器，读取改用 `propertyView()`
- [x] 运行时 tags 与文件一样使用原始键；不再给领域字段加 `ofmp:` 前缀
- [x] 旧历史状态 / 旧命名快照的 `osm:` 前缀一次性迁移，合法 `osm:` 键原样往返
- [x] 单字段读写统一走 `read/write/remove/has/readView`，字段描述符声明 `kind`
- [x] `detachFeature` / `materializeDetachedValues` 统一克隆边界，`runtime` / `authored` 两种形状
- [x] 静态守卫：`tag-keys.test.mjs`、`detach-boundaries.test.mjs`
- [x] 保存/装载、历史、命名快照、星球 atlas 的形状不变量用例
- [ ] `{...handle}` 的静态检测（当前靠人工确认）

### 阶段一 · 分层投影

- [x] `EntityRef`、`osm:` / `ofmp:` key 与解析（[ref.js](../src/editor/entities/ref.js)）
- [x] `osmEntities()` / `nativeEntity()` / `domainView()` / `renderView()` 投影
- [x] `createEntityIndex()`：id/oid、父关系与实体查找
- [x] 分层持久化：`schemaVersion: 6` + `dataModelVersion: 2`
- [x] 运行时分层存储 + `features/nodes/styles` 兼容视图
- [x] 稳定 `project-api` 读写门面（[project-api.js](../src/editor/api/project-api.js)）

### 阶段二 · OSM 实体与关系

- [x] 通用关系：有序成员、`node/way/relation`、角色、标签、OSM 元数据
- [x] 旧行政关系 `{a,b}` 迁移为标准 boundary 关系，保留派生 `label/outer` 成员镜像
- [x] 关系索引、命令层、`edit()` 撤销适配
- [x] 关系列表、搜索、新建/删除、成员增删、角色、上下移、反转、选择联动
- [x] multipolygon / boundary / route / restriction 叠加渲染与命中
- [x] 关系伪图层 `relation_*`：可见性、锁定、不透明度、缩放规则、样式解析
- [x] 关系样式编辑入口（复用图层样式对话框）
- [x] 按连接性排序；route 断链、restriction 三槽位与多面开环校验
- [x] 复制/粘贴关系成员重映射，清空 `oid/osm`
- [x] 星球窗口物化成员可用的普通关系
- [x] JOSM 风格关系拓扑检查：空关系、未知类型、环闭合/分叉/自交/重复线段、转向限制槽位与连接、站点顺序、重复关系
- [ ] 关系列表多选与批量操作
- [x] 带孔面 → `multipolygon` 关系迁移（旧 `feature.holes` 提升为 inner way + relation，导出直接写 relation）
- [ ] 通用 `detachMultipolygon()`：多 inner 关系整体回退为简单面（与 §3.3.2 的 `detachFeature` 无关）
- [ ] 移除剩余 `feature.holes` 读取路径，决定 `island` 是继续 `polygon + holes` 还是迁移为独立 land feature

### 阶段三 · 原生实体与 Assembly

- [x] `entities.ofmp`：assembly / text / guide
- [x] 道路中心线装配体（智能道路）
- [x] 桥隧 `spans` 由线路装配体保存并往返
- [x] 站台、道岔、建筑生成组、设施散布暴露 Assembly 记录
- [x] `exportPolicy` 执行器：flatten / skip / convertWithTags
- [x] 从选中 way 创建道路装配体、脱离回普通 way
- [ ] 保存时把 `spans` 物理拆成多段核心 way（目前核心 way 仍是单条，装配体保存分段）
- [ ] 装配体专用编辑面板（中心线/断面/分段/站台的可视化编辑入口）

### 阶段四 · 渲染层拆分

- [x] `style/styleRanges/label/display` 按 `EntityRef` 读取，缺失时回退扁平字段
- [x] 渲染层缺失时使用图层默认样式，不阻塞项目打开
- [x] 关系伪图层默认样式与缩放样式
- [x] Assembly 叠加绘制：中心线、站台中心、道岔触点
- [ ] 关系 / Assembly / 原生实体完全共用同一个绘制入口（当前 `renderFields()` + 独立叠加层，已共用样式读取但绘制入口尚未合并）
- [ ] 删除 `features` 兼容视图与 `feature-adapter.js`
- [ ] 关系层独立的 `#relationScene` 分组（当前复用 `#overlay`）
- [ ] 关系层导出到 SVG/PNG/PDF（当前只导出普通场景）

### 阶段五 · OSM 格式互通

- [x] `.osm` XML 读取（node / way / relation / tag / nd / member / bounds，含 osmChange 包装）
- [x] `.osm` XML 写出（只读 `entities.osm`，保留 `oid`，缺失或重复 oid 才分配负 ID）
- [x] 地理参考：导出窗口填写画布角点经纬度；导入按数据包围盒生成米制项目
- [x] 未知标签保留、多边形洞转 multipolygon、关系成员映射
- [x] “导出 → 导入 → 导出”核心往返测试（[xml-roundtrip.test.mjs](../tests/osm/xml-roundtrip.test.mjs)）
- [x] 只读 `entities.osm` 的导出边界与原生实体 flatten 执行器
- [ ] 墓碑（`visible=false` 保留策略）、未下载完整成员标记
- [ ] `.osm.gz` / `.osm.zip` / `.osm.bz2` / `.osm.xz` 压缩格式
- [ ] 大文件流式解析（当前整文件驻留内存）

## 12. 测试与验证（2026-12-02）

### 官方单元套件

```text
node --preserve-symlinks --preserve-symlinks-main --test --test-concurrency=4
（scripts/test/run-suite.mjs）

用例 4754 / 通过 4696 / 失败 0 / 跳过 58
```

- `tests/model` 下仍有 4 个既存的 `overlap-revisions` 失败，不在官方套件内；
- Electron `desktop-hit-priority` 通过；
- Electron `desktop-engineering-defaults-current` 首次组合运行时，因鼠标悬停在测试区域导致原生下拉框未切换；移除干扰后单独复跑通过。

### 定向验证

- [x] `tests/entities`：分层 schema、投影、运行时句柄、关系模型、`tag-keys` / `detach-boundaries` 全部通过
- [x] `tests/entities/runtime-file-shape-invariants`、`runtime-boundary-shape`：保存/装载、历史、命名快照、星球归档的原始键与作者值不变量
- [x] `tests/entities/legacy-migration-matrix`（24 例）、`legacy-import-smoke`（4 例）：旧扁平档升级
- [x] `tests/osm`：导出策略、XML 往返（含合法 `osm:` 键原样往返）、标签匹配全部通过
- [x] `tests/render/relation-rendering`、`assembly-rendering`：关系/装配体叠加渲染通过
- [x] `tests/model/relation-topology`：关系拓扑检查通过
- [x] 智能道路关键回归通过
- [x] `tests/render/editor-performance-contract.test.mjs` 13/13 通过（直接使用 v6 运行时 `createProject()`，覆盖相机缓存与分层句柄身份兼容）
- [x] `npm run test:inspector-layout` 15 项、`tests/model/entity-kind.test.mjs` 3 项、`tests/render/selection-highlight.test.mjs` 3 项通过

## 13. 关键决策

| 编号 | 决策 | 结论 |
| --- | --- | --- |
| D1 | 实体层是否拆成 OSM 与原生两类 | 是。`entities.osm` 只放可直接导出的 node/way/relation；`entities.ofmp` 放 assembly/text/guide |
| D2 | 旧 `feature` 怎么处理 | 保留为兼容视图，通过 `coreEntity()` / `nativeEntity()` 投影；不再新增混合字段 |
| D3 | 道路中心线放哪 | 放 `entities.ofmp.assemblies` 的 `axis`，不写进 OSM；核心层只放它控制的 carriageway way |
| D4 | 桥隧分段怎么表达 | 核心层按分段拆 way；领域层 Assembly 保存 `spans` 和连续性（物理拆分仍待收尾） |
| D5 | 旧行政关系怎么办 | 读取时迁移为标准 `type=boundary` + `boundary=administrative`；`legacy {a,b}` 仅存于 domain 元数据用于往返 |
| D6 | 关系成员如何引用 | OSM 关系成员只用 `osm:` 引用；装配体和领域关系可用 `ofmp:` + `osm:` |
| D7 | 原生实体是否导出 | 原生记录本身不导出；按 `exportPolicy` 执行 flatten / skip / convertWithTags |
| D8 | 关系渲染方式 | multipolygon 派生为几何再走现有渲染；route/restriction 走独立叠加层；Assembly 走原生渲染 |
| D9 | OSM ID 如何与内部 ID 区分 | 内部 UUID 用 `id`，OSM 数据 id 单独用 `oid`；`oid = null` 未同步、负数待上传、正数服务器 ID；引用始终用 `id`/`EntityRef` |
| D10 | 运行时 tags 是否保留 `osm:` 前缀 | 否。运行时 tags 与文件同为原始键；前缀只用于旧历史状态/命名快照的一次性迁移 |
| D11 | 克隆 feature 时 properties 取什么 | 必须显式选择形状：`runtime` 取完整 `propertyView()`（含默认值，供重新绑定为运行时句柄）；`authored` 只取作者领域袋（供文件/继承） |

> D1/D3 是最重要的约束：**OSM 实体必须保持纯净可导出；OFMP 的“一个对象控制多条 way”能力由原生 Assembly 承载。** 这样既不会把中心线伪装成 OSM way，也不会让核心层依赖渲染或领域数据。

## 14. 验收总原则

- 任何阶段结束时，旧 `.ofmp` 项目可打开、保存、渲染、撤销。
- 只读 `entities.osm` 能导出合法 `.osm`；领域层和渲染层不会泄漏到导出结果。
- 删除 render 层，地图仍能以默认样式显示；删除 domain 层，OSM 实体仍完整。
- 原生实体按 `exportPolicy` 处理：flatten 产物正确，skip 不产生垃圾数据。
- 新增关系/Assembly 在平面和星球模式下行为一致；星球窗口不会丢父关系或成员。
- OSM 导入导出对同一份受支持数据满足“导出 → 导入 → 导出”稳定。
- 任一字段只出现在一个权威层，不出现两份不同值。
- 运行时 tags / `domainProperties` 与文件同形（原始键）；合法 `osm:` 键 import/export 与历史恢复均原样往返。
- 所有 handle 克隆边界显式选择 `runtime` / `authored` 形状；裸 `structuredClone(feature)` 会被静态守卫拦截。
- 旧扁平档迁移后分类、标签、作者值不丢；保存/装载只做无损归一化，不制造作者值。

## 15. JOSM 参考

只借鉴职责划分，不复制代码：

| 主题 | JOSM 实现 | OFMP 对应 |
| --- | --- | --- |
| 实体模型 | `OsmPrimitive` / `Node` / `Way` / `Relation` / `DataSet` | `entities.osm` + `createEntityIndex()` |
| 关系成员 | `Relation.members` / `RelationMember` | `members: [{type, ref, role}]` |
| 关系索引 | `OsmPrimitive.referrers` | `buildRelationIndex()`（派生，不持久化） |
| 多面拼环 | `MultipolygonBuilder` / `MultipolygonTest` | `render/relation.js` 的拼环与派生面渲染 |
| 关系编辑 | `RelationEditor` / `MemberTableModel` / `RelationTree` | 关系面板 + 成员表 + 父/子关系 |
| 关系校验 | `RelationChecker` / `TurnrestrictionTest` / `PublicTransportRouteTest` | `relation/validate.js` + `topology.js` |
| XML 读写 | `OsmReader` / `OsmWriter` / `OsmChangeBuilder` | `src/osm/import.js` / `format/xml-writer.js` |
| 命令撤销 | `Command` / `ChangeMembersCommand` / `SequenceCommand` | `relation/commands.js` + `app.edit()` 事务 |

## 16. 术语

> **OSM 实体（OSM entity）**：`entities.osm` 中的 node/way/relation。字段与 OSM 一致，可直接导出；内部用 UUID（`id`）标识，OSM 数据 id 单独放在 `oid`。
>
> **OFMP 原生实体（native entity）**：`entities.ofmp` 中的 assembly/text/guide。没有直接的 OSM 记录，按 `exportPolicy` 决定 flatten、跳过或转换。
>
> **Assembly（装配体）**：原生实体的一种，表示“一个控制轴/参数控制多条 OSM 实体”，例如道路中心线控制两侧 carriageway，或桥隧分段控制多条 way。
>
> **领域层（domain）**：按 `EntityRef` 存储 category、displayName、业务属性、生成来源和装配参数，不复制几何或标签。
>
> **渲染层（render）**：按 `EntityRef` 存储 style/styleRanges/label/display/assets，不参与 OSM 导出。
>
> **成员（member）**：relation 中的一项，包含类型、内部引用和角色。顺序在 route、multipolygon 和 restriction 中有语义。
>
> **运行时句柄（live handle）**：`project.features` 中按 EntityRef 绑定到三层记录的 feature 形对象；字段是 getter/setter，读写直接落到 entities/domain/render，避免同步副本。
>
> **物化窗口（planet window）**：星球模式中为局部编辑临时生成的米制项目。窗口关闭时写回 atlas。

## 17. 相关开发文档索引

`docs/dev/` 已被 `.gitignore` 忽略，以下文档仅保存在本地开发环境、不随本文发布；本文保留结论与摘要。

| 文档 | 内容 |
| --- | --- |
| [relation/README.md](dev/relation/README.md) | 关系/检查器总索引、作者评审清单、验证命令与下一步 |
| [01-holed-area-multipolygon.md](dev/relation/01-holed-area-multipolygon.md) | 带孔面迁移为 `multipolygon` 关系：存储、渲染、命令、迁移与测试 |
| [02-layer-domains.md](dev/relation/02-layer-domains.md) | 图层点 / 线 / 面 / 其他分类与交互 |
| [03-entity-kind.md](dev/relation/03-entity-kind.md) | 装配体术语、种类判定、选中/渲染/高亮分层 |
| [04-inspector-provider.md](dev/relation/04-inspector-provider.md) | 检查器统一入口的目标页签、分区注册与分阶段落地 |
| [05-panel-ownership-and-assembly.md](dev/relation/05-panel-ownership-and-assembly.md) | 属性面板归属、双编辑界面与装配体第一版实现 |
| [06-legacy-layer-classification-and-migration.md](dev/relation/06-legacy-layer-classification-and-migration.md) | 旧扁平档分类逻辑、升级流程、边界矩阵与 properties 审计 |
| [07-runtime-tag-properties-storage.md](dev/relation/07-runtime-tag-properties-storage.md) | 运行时 tags / properties 存储、只读视图与三态、前缀迁移与 detach 规约 |
| [history-delta-smoke.md](dev/relation/history-delta-smoke.md) | 历史增量撤销冒烟与验证脚本 |
| [undo-stale-node-window.md](dev/relation/undo-stale-node-window.md) | 撤销后 NodeWindow 过期问题（已修复）记录 |
