import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { createProject } from '../../src/editor/model/model.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { VectorTileCache } from '../../src/editor/render/tiles.js';
import { createPlanet } from '../../src/planet/project.js';

globalThis.crypto ??= webcrypto;

// 分层运行时按 properties 推导 OSM tags；显式给出 highway 让初始 adopt 与
// 后续 restore 的推导结果一致，测试聚焦增量补丁本身。
const path = (id, nodes, extensions = {}) => ({
  id, nodes, extensions, name: '', category: 'primary', geometry: 'line',
  properties: { highway: 'primary' },
});

test('cold history applies only changed nodes and features, retaining paint order and smart-member ownership', () => {
  const codec = new HistoryCodec(), project = createProject();
  for (let i = 0; i <= 2050; i++) project.nodes[i] = { x: i, y: 100 };
  const source = path('source', ['0', '1', '2'], { smartRoad: { enabled: true } });
  const member = path('member', ['3', '4'], { smartMember: { parent: source.id } });
  const keep = path('keep', ['5', '6']);
  project.features = [source, member, keep];
  // 分层运行时会把扁平记录包装成 live handle，后续编辑必须改 handle。
  const live = (id) => project.features.find((feature) => feature.id === id);
  const sourceLive = live('source'), keepLive = live('keep');
  const before = codec.capture(project);
  project.nodes['1'] = { x: 1, y: 175 };
  delete project.nodes['3'];
  project.nodes.fresh = { x: 300, y: 150 };
  sourceLive.nodes.splice(1, 1, 'fresh', '1');
  project.features.splice(1, 1);
  const after = codec.capture(project);

  const cold = new HistoryCodec();
  cold.import(codec.unsent());
  const nodes = project.nodes, untouched = nodes['2050'];
  const cache = new VectorTileCache();
  cache.ensureSourceIndex(project, 0);
  for (const [revision, from, to, keys] of [[1, after, before, ['source', 'member']], [2, before, after, ['source', 'member']]]) {
    const index = cache.sourceIndex;
    const patch = cold.prepareTransition(project, from, to);
    assert.deepEqual([...patch.changed.keys()].sort(), keys.sort());
    assert.deepEqual([...patch.nodes.keys()].sort(), ['1', '3', 'fresh']);
    cold.applyTransition(project, patch);
    // 运行时项目的 layers 通过 getter 暴露；比较扁平数据而不是属性描述符。
    // 期望值用仍持有渲染层的 codec 还原，避免扁平 restore 与 live handle 混比。
    const flatten = (value) => JSON.parse(JSON.stringify(value));
    assert.deepEqual(flatten(project), flatten(codec.restore(to)));
    assert.equal(project.nodes, nodes);
    assert.equal(nodes['2050'], untouched);
    assert.equal(project.features.at(-1), keepLive);
    assert.equal(cache.patchSourceHistory(project, revision, patch.changed, [...patch.nodes.keys()]), true);
    assert.equal(cache.sourceIndex, index);
    const rebuilt = new VectorTileCache();
    rebuilt.ensureSourceIndex(project, revision);
    const bounds = { x: -50, y: 0, x2: 400, y2: 200 };
    assert.deepEqual(cache.sourceCandidates(bounds).map(f => f.id).sort(), rebuilt.sourceCandidates(bounds).map(f => f.id).sort());
    assert.deepEqual(cache.sourceNodeOwners, rebuilt.sourceNodeOwners);
    assert.deepEqual(cache.sourceParentsOf, rebuilt.sourceParentsOf);
    assert.deepEqual(cache.sourcePaintOrder, rebuilt.sourcePaintOrder);
  }
});

test('history transitions restore SVG node geometry after source transform and materialization', () => {
  const codec = new HistoryCodec(), project = createProject();
  project.references = [{ id: 'r', x: 0 }];
  project.nodes = { a: { x: 0, y: 0 }, b: { x: 5, y: 10 } };
  project.features = [path('source', ['a', 'b'], { svgSource: { refId: 'r', key: 'first' } })];
  const original = codec.capture(project);
  project.nodes.a = { x: 100, y: 0 };
  project.references[0].x = 100;
  const transformed = codec.capture(project);
  delete project.features[0].extensions.svgSource;
  project.nodes.a = { x: 200, y: 0 };
  const materialized = codec.capture(project);
  for (const [from, to] of [[materialized, transformed], [transformed, original], [original, transformed], [transformed, materialized]]) {
    codec.applyTransition(project, codec.prepareTransition(project, from, to));
    const expected = codec.restore(to);
    assert.deepEqual(project.nodes, expected.nodes);
    assert.deepEqual(project.features, expected.features);
  }
});

test('globe history only replaces changed atlas records and leaves other nodes and feature instances live', () => {
  const codec = new HistoryCodec(), project = createPlanet();
  const atlas = project.extensions.planetAtlas;
  atlas.roadMetricsVersion = 1;
  atlas.nodes.a = [1, 2];
  atlas.nodes.b = [3, 4];
  atlas.nodes.c = [5, 6];
  atlas.features.keep = path('keep', ['b', 'c']);
  atlas.features.edit = path('edit', ['a', 'b']);
  const keep = atlas.features.keep, b = atlas.nodes.b;
  const before = codec.capture(project);
  atlas.nodes.a = [7, 8];
  atlas.features.edit.name = 'Renamed';
  atlas.geometryRevision++;
  const after = codec.capture(project);
  for (const [from, to] of [[after, before], [before, after]]) {
    const patch = codec.prepareTransition(project, from, to);
    assert.deepEqual([...patch.atlasNodes.keys()], ['a']);
    codec.applyTransition(project, patch);
    assert.deepEqual(project, codec.restore(to));
    assert.equal(project.extensions.planetAtlas.features.keep, keep);
    assert.equal(project.extensions.planetAtlas.nodes.b, b);
  }
});
