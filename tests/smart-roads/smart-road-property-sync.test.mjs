import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { smartMemberParts } from '../../src/smart-roads/model/smart-member.js';
test('source metadata propagates to saved members and lanes total is divided without losing odd lanes', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
        { x: 600, y: 0 },
      ],
      {
        extensions: {
          smartRoad: {
            enabled: true,
            mode: 'undivided',
            version: 2,
            forwardWidth: 10,
            backwardWidth: 10,
            medianWidth: 3,
          },
        },
      },
    );
  connectSmartRoadCrossings(p, f);
  const child = p.features.find((x) => smartMemberParts(x).some((part) => part.parent === f.id));
  const q = { ...p.nodes[child.nodes[1]] };
  p.nodes[child.nodes[1]].y += 5;
  Object.assign(p.nodes[child.nodes[1]], q);
  for (const [key, value] of Object.entries({
    lanes: 13,
    maxspeed: 80,
    surface: 'asphalt',
    access: 'private',
    lit: 'yes',
    ref: 'G12',
    description: '检验备注',
  }))
    setProperty(f, key, value, p);
  const children = p.features.filter((x) =>
    smartMemberParts(x).some((part) => part.parent === f.id && part.role === 'main'),
  );
  assert.deepEqual(
    children.map((x) => propertyView(x).lanes).sort((a, b) => a - b),
    [6, 7],
  );
  for (const child of children)
    for (const key of ['maxspeed', 'surface', 'access', 'lit', 'ref', 'description'])
      assert.equal(propertyView(child)[key], propertyView(f)[key], key);
  const scene = deriveSmartProject(p);
  assert.equal(
    scene.features.filter((x) => x.extensions?.smartPart?.role === 'main').reduce((n, x) => n + propertyView(x).lanes, 0),
    13,
  );
});
