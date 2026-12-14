import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { connectSmartRoadCrossings, mergeSmartRoadsAtNodes } from '../../src/smart-roads/model/smart-topology.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import {
  persistentSmartPart,
  smartMemberParts,
  smartMemberViews,
  releaseSmartRoadForDeletedMember,
} from '../../src/smart-roads/model/smart-member.js';
import { copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
import { appendContinuation } from '../../src/smart-roads/model/continuation.js';
import { connectPaths } from '../../src/editor/geometry/connect-paths.js';
import { manualIntervals } from '../../src/smart-roads/model/manual-sections.js';
import { applyRoadProfile } from '../../src/smart-roads/model/profile.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { splitLineAt } from '../../src/editor/geometry/geometry.js';
import { reflowSmartRoadMembers } from '../../src/smart-roads/model/member-reflow.js';

const profile = { enabled: true, mode: 'undivided', version: 2, forwardWidth: 10, backwardWidth: 10, medianWidth: 4 };
function road(p, points) {
  const f = addFeature(
    p,
    'primary',
    points.map(([x, y]) => ({ x, y })),
    { extensions: { smartRoad: structuredClone(profile) } },
  );
  connectSmartRoadCrossings(p, f);
  return f;
}
const mains = (p, parent) =>
  p.features.filter((f) => persistentSmartPart(f)?.parent === parent.id && persistentSmartPart(f).role === 'main');
function moveBack(p, f) {
  const id = f.nodes[1],
    q = p.nodes[id],
    before = { ...q };
  q.x += 2;
  q.y += 5;
  Object.assign(q, before);
}
function noDuplicates(p) {
  const scene = deriveSmartProject(p),
    seen = new Set();
  for (const f of scene.features.filter((f) => f.extensions?.smartPart?.role === 'main')) {
    const path = f.nodes.map((id) => {
      const q = scene.nodes[id];
      return [q.x.toFixed(5), q.y.toFixed(5)].join(',');
    });
    const key = [path.join('|'), path.reverse().join('|')].sort()[0];
    assert.ok(!seen.has(key), 'duplicate physical carriageway ' + key);
    seen.add(key);
  }
  return scene;
}
for (const reverseA of [false, true])
  for (const reverseB of [false, true])
    test(`source merge retains families A=${reverseA} B=${reverseB}`, () => {
      const p = createProject(),
        ap = [
          [0, 300],
          [300, 300],
          [600, 300],
        ],
        bp = [
          [600, 300],
          [900, 300],
          [1200, 300],
        ];
      const a = road(p, reverseA ? ap.reverse() : ap),
        b = road(p, reverseB ? bp.reverse() : bp);
      moveBack(p, mains(p, a)[0]);
      moveBack(p, mains(p, b)[0]);
      const inheritedInterior = [...mains(p, a), ...mains(p, b)].flatMap((f) => f.nodes.slice(1, -1));
      const nodeA = a.nodes.find((id) => p.nodes[id].x === 600),
        nodeB = b.nodes.find((id) => p.nodes[id].x === 600);
      const joined = mergeSmartRoadsAtNodes(p, a, b, nodeA, nodeB);
      assert.equal(p.features.filter((f) => f.extensions?.smartRoad?.enabled).length, 1);
      assert.equal(mains(p, joined).length, 2, 'compatible main paths should coalesce, retaining both memberships');
      const survivingNodes = new Set(mains(p, joined).flatMap((f) => f.nodes));
      for (const id of inheritedInterior)
        assert.ok(survivingNodes.has(id), 'unchanged inner nodes must retain their IDs through a source merge');
      for (const f of p.features.filter((f) => f.extensions?.smartPart))
        assert.ok(
          p.features.some(
            (parent) => parent.id === f.extensions.smartPart.parent && parent.extensions?.smartRoad?.enabled,
          ),
          'orphan smart-road membership',
        );
      for (let n = 0; n < 3; n++) {
        reflowSmartRoadMembers(p, joined);
        noDuplicates(p);
      }
      validateProject(JSON.parse(JSON.stringify(p)));
    });
for (const swap of [false, true])
  test('split member merge restores complete source coverage, order=' + swap, () => {
    const p = createProject(),
      parent = road(p, [
        [0, 300],
        [300, 300],
        [600, 300],
        [900, 300],
        [1200, 300],
      ]),
      member = mains(p, parent)[0];
    moveBack(p, member);
    const cut = member.nodes[2],
      right = splitLineAt(p, member, cut),
      first = swap ? right : member,
      second = swap ? member : right;
    const joined = mergeSmartRoadsAtNodes(p, first, second, swap ? right.nodes[0] : cut, swap ? cut : right.nodes[0]),
      part = persistentSmartPart(joined);
    assert.ok(part, 'merged physical path must remain a member');
    assert.equal(part.sourceFrom, 0);
    assert.equal(part.sourceTo, 1);
    const before = p.features.length;
    noDuplicates(p);
    assert.equal(p.features.length, before);
    reflowSmartRoadMembers(p, parent);
    assert.equal(mains(p, parent).length, 2);
    assert.equal(
      noDuplicates(p).features.filter((f) => f.extensions?.smartPart?.role === 'main').length,
      2,
      'runtime cannot regenerate a covered interval',
    );
  });
test('merging physical members of different sources retains both source relationships', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]),
    left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
    right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
  moveBack(p, left);
  moveBack(p, right);
  const joined = mergeSmartRoadsAtNodes(p, left, right, left.nodes.at(-1), right.nodes[0]);
  const links = [joined.extensions.smartPart, ...(joined.extensions.additionalSmartParts || [])].filter(Boolean);
  assert.deepEqual(
    new Set(links.map((link) => link.parent)),
    new Set([a.id, b.id]),
    'joining only two children must keep both independent source bindings',
  );
  assert.equal(
    p.features.filter((f) => f.extensions?.smartRoad?.enabled).length,
    2,
    'do not implicitly merge the two centreline objects',
  );
  assert.equal(noDuplicates(p).features.filter((f) => f.extensions?.smartPart?.role === 'main').length, 3);
  const far = right.nodes.at(-1),
    before = { ...p.nodes[far] };
  p.nodes[a.nodes[1]].y += 80;
  reflowSmartRoadMembers(p, a);
  assert.deepEqual(p.nodes[far], before, 'editing source A cannot rewrite the section belonging to source B');
  p.nodes[b.nodes[1]].y -= 50;
  reflowSmartRoadMembers(p, b);
  noDuplicates(p);
  const again = JSON.parse(JSON.stringify(p));
  for (const source of again.features.filter((f) => f.extensions?.smartRoad?.enabled))
    reflowSmartRoadMembers(again, source);
  assert.equal(noDuplicates(again).features.filter((f) => f.extensions?.smartPart?.role === 'main').length, 3);
});
test('split across a cross-family join partitions all memberships and can rejoin without duplication', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]);
  const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
    right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
  moveBack(p, left);
  moveBack(p, right);
  const seam = left.nodes.at(-1),
    joined = mergeSmartRoadsAtNodes(p, left, right, seam, right.nodes[0]);
  const tail = splitLineAt(p, joined, seam);
  assert.equal(smartMemberParts(joined).length, 1);
  assert.equal(smartMemberParts(tail).length, 1);
  assert.equal(persistentSmartPart(joined).parent, a.id);
  assert.equal(persistentSmartPart(tail).parent, b.id);
  mergeSmartRoadsAtNodes(p, joined, tail, seam, tail.nodes[0]);
  assert.equal(smartMemberParts(joined).length, 2);
  for (const source of [a, b]) reflowSmartRoadMembers(p, source);
  assert.equal(noDuplicates(p).features.filter((f) => f.extensions?.smartPart?.role === 'main').length, 3);
});
test('closing a single smart source does not duplicate or reparent its family', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [300, 600],
      [0, 600],
    ]);
  moveBack(p, mains(p, a)[0]);
  mergeSmartRoadsAtNodes(p, a, a, a.nodes[0], a.nodes.at(-1));
  assert.equal(a.nodes[0], a.nodes.at(-1));
  assert.equal(mains(p, a).length, 2);
  for (const m of mains(p, a)) {
    assert.equal(persistentSmartPart(m).sourceFrom, 0);
    assert.equal(persistentSmartPart(m).sourceTo, 1);
  }
  noDuplicates(p);
});
for (const reversed of [false, true])
  test(`joining members then their sources reuses the already joined member, reverse=${reversed}`, () => {
    const p = createProject(),
      a = road(p, [
        [0, 300],
        [300, 300],
        [600, 300],
      ]),
      b = road(
        p,
        reversed
          ? [
              [1200, 300],
              [900, 300],
              [600, 300],
            ]
          : [
              [600, 300],
              [900, 300],
              [1200, 300],
            ],
      );
    const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
      right = mains(p, b).find(
        (f) => Math.abs(f.extensions.smartPart.offset - left.extensions.smartPart.offset * (reversed ? -1 : 1)) < 1e-6,
      );
    moveBack(p, left);
    moveBack(p, right);
    const bEnd = b.nodes.find((id) => p.nodes[id].x === 600);
    mergeSmartRoadsAtNodes(
      p,
      left,
      right,
      left.nodes.at(-1),
      right.nodes.find((id) => p.nodes[id].x === 600),
    );
    mergeSmartRoadsAtNodes(p, a, b, a.nodes.at(-1), bEnd);
    for (const f of p.features)
      for (const part of smartMemberParts(f))
        assert.equal(part.parent, a.id, 'all memberships must follow the surviving source');
    assert.equal(mains(p, a).length, 2, 'two complete physical main paths');
    assert.equal(smartMemberParts(left).length, 1);
    for (let i = 0; i < 3; i++) {
      reflowSmartRoadMembers(p, a);
      assert.equal(noDuplicates(p).features.filter((f) => f.extensions?.smartPart?.role === 'main').length, 2);
    }
  });
test('copying and deleting a cross-family joined member cannot leave foreign source bindings', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]);
  const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
    right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
  moveBack(p, left);
  moveBack(p, right);
  mergeSmartRoadsAtNodes(p, left, right, left.nodes.at(-1), right.nodes[0]);
  const [copy] = pasteObjects(p, copyObjects(p, [left.id]), { x: 0, y: 500 });
  const savedCopy = typeof copy === 'string' ? p.features.find((f) => f.id === copy) : copy;
  assert.ok(savedCopy);
  assert.equal(smartMemberParts(savedCopy).length, 0, 'a lone physical copy is an ordinary path');
  releaseSmartRoadForDeletedMember(p, left);
  assert.equal(
    p.features.filter((f) => f.extensions?.smartRoad?.enabled).length,
    0,
    'deleting the joined main path releases both source families',
  );
  assert.ok(p.features.every((f) => smartMemberParts(f).length === 0));
});
test('a design centreline cannot be merged into a physical carriageway or mutate data on rejection', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    child = mains(p, a)[0];
  moveBack(p, child);
  const before = JSON.stringify(p);
  assert.throws(() => mergeSmartRoadsAtNodes(p, a, child, a.nodes.at(-1), child.nodes[0]), /中心线.*派生道路/);
  assert.equal(JSON.stringify(p), before);
});
for (const atStart of [false, true])
  test(`continuation respects whole-path endpoints after a cross-family merge, start=${atStart}`, () => {
    const p = createProject(),
      a = road(p, [
        [0, 300],
        [300, 300],
        [600, 300],
      ]),
      b = road(p, [
        [600, 300],
        [900, 300],
        [1200, 300],
      ]);
    const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
      right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
    moveBack(p, left);
    moveBack(p, right);
    const joined = mergeSmartRoadsAtNodes(p, left, right, left.nodes.at(-1), right.nodes[0]),
      old = [...joined.nodes],
      positions = old.map((id) => ({ ...p.nodes[id] }));
    const source = atStart ? b : a,
      id = atStart ? source.nodes[0] : source.nodes.at(-1),
      q = p.nodes[id];
    appendContinuation(
      p,
      source,
      [
        { ...q, id },
        { x: q.x + (atStart ? -100 : 100), y: q.y + 50 },
      ],
      atStart,
    );
    assert.deepEqual(
      joined.nodes,
      old,
      'a source endpoint in the middle of the joined physical path cannot branch that path',
    );
    old.forEach((id, i) => assert.deepEqual(p.nodes[id], positions[i]));
    const endId = b.nodes.at(-1),
      end = p.nodes[endId];
    appendContinuation(
      p,
      b,
      [
        { ...end, id: endId },
        { x: end.x + 200, y: end.y + 30 },
      ],
      false,
    );
    assert.ok(joined.nodes.length > old.length, 'the real outer endpoint must continue');
    old.forEach((id, i) => assert.deepEqual(p.nodes[id], positions[i]));
  });
test('closing a joined physical path does not make a repeated endpoint claim another source interval', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]);
  const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
    right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
  moveBack(p, left);
  moveBack(p, right);
  const original = [...left.nodes];
  mergeSmartRoadsAtNodes(p, left, right, left.nodes.at(-1), right.nodes[0]);
  Object.assign(p.nodes[left.nodes.at(-1)], p.nodes[left.nodes[0]]);
  connectPaths(p, left, left, left.nodes[0], left.nodes.at(-1));
  const view = smartMemberViews(left).find((f) => persistentSmartPart(f).parent === a.id);
  assert.deepEqual([...view.nodes], original, 'the closing repeat of the first node is not part of source A');
  const tail = smartMemberViews(left).find((f) => persistentSmartPart(f).parent === b.id);
  assert.deepEqual(
    [...tail.nodes],
    left.nodes.slice(original.length - 1),
    'source B must own the closing occurrence, not the first occurrence',
  );
});
test('copying a merged source preserves fresh inherited baselines instead of freezing the copied members', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]);
  moveBack(p, mains(p, a)[0]);
  moveBack(p, mains(p, b)[0]);
  mergeSmartRoadsAtNodes(p, a, b, a.nodes.at(-1), b.nodes[0]);
  const copies = pasteObjects(p, copyObjects(p, [a.id]), { x: 100, y: 800 }),
    source = copies.find((f) => f.extensions?.smartRoad?.enabled);
  const members = mains(p, source);
  assert.equal(members.length, 2);
  for (const child of members)
    assert.equal(manualIntervals(p, child).length, 0, 'copy offset must translate the inherited baseline too');
  const before = members.map((f) => [...f.nodes]);
  reflowSmartRoadMembers(p, source);
  members.forEach((f, i) => assert.deepEqual(f.nodes, before[i], 'copied vertices keep their IDs on first reflow'));
});
test('editing one source after member merge cannot erase another source bridge or tunnel span', () => {
  const p = createProject(),
    a = road(p, [
      [0, 300],
      [300, 300],
      [600, 300],
    ]),
    b = road(p, [
      [600, 300],
      [900, 300],
      [1200, 300],
    ]);
  const left = mains(p, a).find((f) => f.extensions.smartPart.band === 'forward'),
    right = mains(p, b).find((f) => f.extensions.smartPart.band === 'forward');
  moveBack(p, left);
  moveBack(p, right);
  right.spans = [{ id: 'retained-bridge', kind: 'bridge', from: right.nodes[0], to: right.nodes.at(-1), level: 2 }];
  mergeSmartRoadsAtNodes(p, left, right, left.nodes.at(-1), right.nodes[0]);
  const spans = structuredClone(left.spans);
  p.nodes[a.nodes[1]].y += 50;
  reflowSmartRoadMembers(p, a);
  assert.deepEqual(left.spans, spans, 'the remote structure interval must survive an unrelated source reflow');
});
for (const reversed of [false, true])
  test(`merging different cross-sections consistently rebinds band widths and sides, reversed=${reversed}`, () => {
    const p = createProject(),
      a = road(p, [
        [0, 300],
        [300, 300],
        [600, 300],
      ]),
      b = road(
        p,
        reversed
          ? [
              [1200, 300],
              [900, 300],
              [600, 300],
            ]
          : [
              [600, 300],
              [900, 300],
              [1200, 300],
            ],
      );
    setProperty(a, 'lanes', 13, p);
    setProperty(a, 'maxspeed', 60, p);
    setProperty(b, 'maxspeed', 90, p);
    applyRoadProfile(p, b, { ...b.extensions.smartRoad, forwardWidth: 14, backwardWidth: 14, medianWidth: 8 });
    moveBack(p, mains(p, a)[0]);
    moveBack(p, mains(p, b)[0]);
    const idB = b.nodes.find((id) => p.nodes[id].x === 600);
    mergeSmartRoadsAtNodes(p, a, b, a.nodes.at(-1), idB);
    for (const member of mains(p, a)) {
      assert.equal(member.style.widthM, 10, 'an inherited width must follow the surviving cross-section');
      const part = persistentSmartPart(member),
        expected = part.band === 'forward' ? 7 : -7;
      assert.ok(Math.abs(part.offset - expected) < 1e-7, 'the rebound band must carry its actual new offset');
      assert.ok(member.nodes.every((id) => Math.abs(p.nodes[id].y - (300 + expected)) < 1e-5));
      const direction = part.band === 'forward' ? 'yes' : '-1';
      assert.equal(
        propertyView(member).oneway,
        part.sourceReversed ? (direction === 'yes' ? '-1' : 'yes') : direction,
        'travel direction follows the rebound physical band',
      );
      assert.equal(propertyView(member).maxspeed, 60, 'the surviving source metadata applies to all inherited intervals');
    }
    const lanes = mains(p, a).map((f) => propertyView(f).lanes);
    assert.ok(lanes.every((n) => n === 6 || n === 7));
  });
