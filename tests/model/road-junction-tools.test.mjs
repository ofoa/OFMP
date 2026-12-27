import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

globalThis.crypto ??= webcrypto;

import { addFeature, category, createProject, validateProject } from "../../src/editor/model/model.js";
import {
  addConnectors,
  addRoundabout,
  applyJoin,
  connectorPreview,
  joinPreview,
} from "../../src/editor/geometry/road-connections.js";
import { setStructureSpan } from "../../src/editor/geometry/bridges.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { radiusAfterHandleDrag } from "../../src/editor/ui/road-junction-tools.js";

const road = (project, points, oneway = 'yes') =>
  addFeature(project, 'street', points, { properties: { oneway, driving_side: 'right' }, extensions: {} });

test('渠化或接入拖动控制柄从当前位置连续调整半径', () => {
  const crossing = { x: 0, y: 0 },
    startCursor = { x: 12, y: 9 },
    startRadius = 20,
    tinyMove = { x: 12.15, y: 9.1 },
    result = radiusAfterHandleDrag(startRadius, startCursor, tinyMove, crossing);
  assert.ok(Math.abs(result - startRadius) < 0.2, '微小控制柄移动只能产生微小半径变化');
  assert.equal(radiusAfterHandleDrag(startRadius, startCursor, startCursor, crossing), startRadius);
});

test('连接道保留原路径并生成共享端点的普通路径', () => {
  const project = createProject();
  const east = road(project, [
    { x: -100, y: 0 },
    { x: 100, y: 0 },
  ]);
  const south = road(project, [
    { x: 0, y: -100 },
    { x: 0, y: 100 },
  ]);
  const before = project.features.length;
  const preview = connectorPreview(
    project,
    [east, south],
    { x: 0, y: 0 },
    { x: -200, y: -200, w: 400, h: 400 },
    { radius: 20, precision: 2 },
  );
  assert.equal(preview.length, 1);
  const [connector] = addConnectors(project, preview, { category: 'service', width: 6, radius: 20, precision: 2 });
  assert.equal(project.features.length, before + 1);
  assert.equal(connector.extensions.smartRoad, undefined);
  assert.equal(connector.extensions.generatedConnection.radius, 20);
  assert.equal(propertyView(connector).oneway, 'yes');
  assert.equal(connector.style.widthM, 6);
  assert.ok(east.nodes.includes(connector.nodes[0]));
  assert.ok(south.nodes.includes(connector.nodes.at(-1)));
});

test('连接道拒绝零或负半径', () => {
  const project = createProject();
  const east = road(project, [{ x: -100, y: 0 }, { x: 100, y: 0 }]);
  const south = road(project, [{ x: 0, y: -100 }, { x: 0, y: 100 }]);
  for (const radius of [0, -20])
    assert.throws(() => connectorPreview(project, [east, south], { x: 0, y: 0 }, null,
      { radius, precision: 1 }), /没有可生成/);
});

test('四条单向路径可一次生成十字路口的四条顺向连接道', () => {
  const project = createProject();
  const selected = [
    road(project, [{ x: -100, y: -4 }, { x: 100, y: -4 }]),
    road(project, [{ x: 4, y: -100 }, { x: 4, y: 100 }]),
    road(project, [{ x: 100, y: 4 }, { x: -100, y: 4 }]),
    road(project, [{ x: -4, y: 100 }, { x: -4, y: -100 }]),
  ];
  const preview = connectorPreview(project, selected, { x: 0, y: 0 }, { x: -200, y: -200, w: 400, h: 400 }, { radius: 18, precision: 2 });
  assert.equal(preview.length, 4);
  const made = addConnectors(project, preview, { category: 'service', radius: 18, precision: 2 });
  assert.equal(made.length, 4);
  assert.ok(made.every((feature) => feature.extensions.smartRoad === undefined));
});

test('五条互不相连的所选路径会拒绝过于复杂的连接道', () => {
  const project = createProject();
  const selected = Array.from({ length: 5 }, (_, index) =>
    road(project, [{ x: -100, y: index * 10 }, { x: 100, y: index * 10 }]),
  );
  assert.throws(
    () => connectorPreview(project, selected, { x: 0, y: 0 }, null, { radius: 18 }),
    /道路过于复杂.*渠化道/,
  );
});

test('接入修改支路但不修改目标道路身份，并保持曲线两端切向', () => {
  const project = createProject();
  const base = road(project, [
    { x: -100, y: 0 },
    { x: 100, y: 0 },
  ]);
  const branch = road(project, [
    { x: 0, y: -100 },
    { x: 0, y: 0 },
  ]);
  const preview = joinPreview(project, [base, branch], { x: 0, y: 0 }, null, { radius: 20, precision: 1 });
  assert.equal(preview.length, 1);
  applyJoin(project, preview);
  assert.equal(project.features.length, 2);
  assert.ok(base.nodes.includes(branch.nodes.at(-1)));
  const points = branch.nodes.map((id) => project.nodes[id]);
  assert.ok(points.at(-1).x > 0);
  const firstCurve = preview[0].points[0],
    nextCurve = preview[0].points[1];
  const lastCurve = preview[0].points.at(-1),
    priorCurve = preview[0].points.at(-2);
  assert.ok(Math.abs(nextCurve.x - firstCurve.x) < 0.2);
  assert.ok(Math.abs(lastCurve.y - priorCurve.y) < 0.2);
});

test('接入可同时处理七条丁字交叉支路', () => {
  const project = createProject();
  const base = road(project, [{ x: -200, y: 0 }, { x: 200, y: 0 }]);
  const branches = Array.from({ length: 7 }, (_, index) =>
    road(project, [{ x: -120 + index * 40, y: -100 }, { x: -120 + index * 40, y: 0 }]));
  const many = joinPreview(project, [base, ...branches], { x: 0, y: 0 }, null,
    { radius: 10, precision: 1 });
  assert.equal(many.length, 7);
  applyJoin(project, many);
  assert.equal(project.features.length, 8);
  assert.ok(branches.every((branch) => base.nodes.includes(branch.nodes.at(-1))));
});

test('环岛是闭合的普通单向路径并按角度精度采样', () => {
  const project = createProject();
  const ring = addRoundabout(project, { x: 200, y: 100 }, 30, { category: 'tertiary', width: 8, precisionDegrees: 10 });
  assert.equal(ring.geometry, 'line');
  assert.equal(ring.nodes[0], ring.nodes.at(-1));
  assert.equal(ring.nodes.length, 37);
  assert.equal(propertyView(ring).oneway, '-1', 'default right-hand traffic circulates counterclockwise on screen');
  assert.equal(ring.extensions.ordinaryRoundabout, true);
  assert.equal(ring.extensions.smartRoad, undefined);
});

test('环岛在非道路的线、面和项目图层使用对应的几何和属性', () => {
  const project = createProject();
  project.extensions.customLayers = [{ id: 'park_circle_test', name: '测试公园', group: '用地', geometry: 'polygon', order: 10 }];
  const center = { x: 200, y: 100 };
  for (const id of ['stream', 'park', 'custom_polygon', 'park_circle_test']) {
    const loop = addRoundabout(project, center, 30, { category: id, width: 31, precisionDegrees: 10 });
    assert.equal(loop.category, id);
    assert.equal(loop.geometry, category(id, project).geometry);
    assert.equal(loop.nodes[0] === loop.nodes.at(-1), loop.geometry === 'line');
    assert.equal(new Set(loop.nodes).size, 36);
    assert.equal(loop.extensions.ordinaryRoundabout, undefined);
    assert.equal(propertyView(loop).junction, undefined);
    assert.notEqual(loop.style.widthM, 31);
    for (const nodeId of loop.nodes) {
      const point = project.nodes[nodeId];
      assert.ok(Math.abs(Math.hypot(point.x - center.x, point.y - center.y) - 30) < 1e-10);
    }
  }
  validateProject(project);
});

test('桥梁、地面和隧道区段都保存各自高度层级', () => {
  const project = createProject();
  const feature = road(project, [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 300, y: 0 },
  ]);
  setStructureSpan(project, feature, { x: 0, y: 0 }, { x: 100, y: 0 }, 'bridge');
  setStructureSpan(project, feature, { x: 100, y: 0 }, { x: 200, y: 0 }, 'ground');
  setStructureSpan(project, feature, { x: 200, y: 0 }, { x: 300, y: 0 }, 'tunnel');
  feature.spans.find((span) => span.kind === 'bridge').level = 4;
  feature.spans.find((span) => span.kind === 'ground').level = 2;
  feature.spans.find((span) => span.kind === 'tunnel').level = -3;
  assert.deepEqual(
    feature.spans.map((span) => [span.kind, span.level]),
    [
      ['bridge', 4],
      ['ground', 2],
      ['tunnel', -3],
    ],
  );
});
