import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { transferObjects, copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { splitLineAt, disconnectLineAt } from '../../src/editor/geometry/geometry.js';
import { featureInBox, featureInRegion } from '../../src/editor/geometry/rings.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
globalThis.crypto ??= webcrypto;

test('pasting a smart source to its own layer preserves it and its original members', () => {
  const p = createProject();
  const source = addFeature(
    p,
    'primary',
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    {
      extensions: { smartRoad: { enabled: true, mode: 'divided' } },
    },
  );
  const child = addFeature(
    p,
    'service',
    [
      { x: 0, y: 20 },
      { x: 100, y: 20 },
    ],
    {
      extensions: { smartPart: { runtime: 3, parent: source.id, role: 'side', band: 'side', materialized: true } },
    },
  );
  const copies = pasteObjects(p, copyObjects(p, [source.id]), { x: 200, y: 0 }, { target: 'primary' });
  assert.equal(copies.length, 1);
  assert.equal(p.features.length, 4, 'a copied source retains its physical side path as well');
  assert.equal(copies[0].extensions.smartRoad?.enabled, true);
  assert.equal(child.extensions.smartPart?.parent, source.id);
  assert.equal(child.category, 'service');
  const copiedChild = p.features.find((f) => f.extensions?.smartPart?.parent === copies[0].id);
  assert.ok(copiedChild);
  assert.equal(copiedChild.category, 'service');
  assert.notEqual(copiedChild.id, child.id);
});

for (const paste of [false, true])
  for (const sourceSelected of [false, true]) {
    test(`ordinary destination applies its defaults and converts one smart family path (${paste}/${sourceSelected})`, () => {
      const p = createProject();
      p.defaults.secondary = {
        smartRoadEnabled: false,
        explicitCaps: true,
        style: { widthM: 7, color: '#123456', startCap: 'butt', endCap: 'square' },
        properties: { oneway: '-1', lanes: 3, maxspeed: 60, toll: 'yes' },
        structure: 'tunnel',
        level: -2,
      };
      p.styles.secondary = { color: '#123456' };
      const source = addFeature(
        p,
        'primary',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        {
          extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 8 } },
        },
      );
      const children = ['main', 'side', 'path', 'connector'].map((role, i) =>
        addFeature(
          p,
          'primary',
          [
            { x: 0, y: 10 * i },
            { x: 100, y: 10 * i },
          ],
          {
            extensions: {
              smartPart: {
                runtime: 3,
                materialized: true,
                parent: source.id,
                role,
                band: role,
              },
            },
          },
        ),
      );
      const objects = sourceSelected ? [source, ...children] : [children[0]];
      objects[0].name = 'Project road';
      setProperty(objects[0], 'ref', 'A42');
      const converted = paste
        ? pasteObjects(
            p,
            copyObjects(
              p,
              objects.map((f) => f.id),
            ),
            { x: 200, y: 0 },
            { target: 'secondary' },
          )
        : transferObjects(p, objects, 'secondary', { preserveAttributes: true });
      assert.equal(converted.length, 1, 'one selected smart source converts to one ordinary path');
      assert.ok(!converted[0].extensions.smartRoad && !converted[0].extensions.smartPart);
      assert.equal(propertyView(converted[0]).oneway, '-1');
      assert.equal(propertyView(converted[0]).lanes, 3);
      assert.equal(propertyView(converted[0]).maxspeed, 60);
      assert.equal(propertyView(converted[0]).toll, 'yes');
      assert.equal(converted[0].style.widthM, 7);
      assert.equal(converted[0].style.startCap, 'butt');
      assert.equal(converted[0].style.endCap, 'square');
      assert.equal(resolvedStyle(p, converted[0]).color, '#123456');
      assert.equal(converted[0].structure, 'tunnel');
      assert.equal(converted[0].level, -2);
      assert.equal(converted[0].name, 'Project road');
      assert.equal(propertyView(converted[0]).ref, 'A42');
      assert.equal(p.features.length, paste ? children.length + 2 : 1);
      if (paste) for (const feature of [source, ...children]) assert.ok(p.features.includes(feature));
    });
  }

for (const disconnect of [false, true])
  test(`both halves inherit names when ${disconnect ? 'disconnecting' : 'splitting'} a path`, () => {
    const p = createProject(),
      f = addFeature(
        p,
        'primary',
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 100, y: 0 },
        ],
        { name: '保留道路名' },
      );
    if (disconnect) disconnectLineAt(p, f, f.nodes[1]);
    else splitLineAt(p, f, f.nodes[1]);
    assert.equal(p.features.length, 2);
    assert.ok(p.features.every((f) => f.name === '保留道路名'));
  });

test('free selection cannot select an open path by its imaginary closing segment', () => {
  const p = createProject(),
    line = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  const box = { x: 45, y: 45, x2: 55, y2: 55 };
  const region = [
    { x: 45, y: 45 },
    { x: 55, y: 45 },
    { x: 55, y: 55 },
    { x: 45, y: 55 },
  ];
  assert.equal(featureInRegion(p, line, region), false);
  assert.equal(featureInBox(p, line, box), false);
});

for (const fullyInside of [false, true])
  test(`rectangular and free regions agree for text, point, line and area (${fullyInside})`, () => {
    const p = createProject(),
      box = { x: 10, y: 10, x2: 90, y2: 90 };
    const region = [
      { x: 10, y: 10 },
      { x: 90, y: 10 },
      { x: 90, y: 90 },
      { x: 10, y: 90 },
    ];
    for (const [id, points] of [
      ['label_suburb', [{ x: 50, y: 50 }]],
      ['tree', [{ x: 10, y: 50 }]],
      [
        'primary',
        [
          { x: 0, y: 50 },
          { x: 100, y: 50 },
        ],
      ],
      [
        'water',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      ],
    ]) {
      const f = addFeature(p, id, points);
      assert.equal(featureInBox(p, f, box, fullyInside), featureInRegion(p, f, region, fullyInside), id);
    }
  });

test('fully inside a concave lasso requires the complete segment, not just its endpoints', () => {
  const p = createProject();
  const line = addFeature(p, 'primary', [
    { x: 10, y: 70 },
    { x: 90, y: 70 },
  ]);
  const region = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 60, y: 100 },
    { x: 60, y: 40 },
    { x: 40, y: 40 },
    { x: 40, y: 100 },
    { x: 0, y: 100 },
  ];
  assert.equal(featureInRegion(p, line, region, true), false);
  assert.equal(featureInRegion(p, line, region), true);
});
