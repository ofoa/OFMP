import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import {
  createProject,
  addFeature,
  validateProject,
  removeFeature,
} from "../../src/editor/model/model.js";
import {
  copyObjects,
  pasteObjects,
} from "../../src/editor/geometry/object-edit.js";
import {
  compatibleSnap,
  canShare,
} from "../../src/editor/geometry/geometry.js";
import { inspectMap } from "../../src/editor/validation/map-check.js";
import { propertyView } from "../../src/editor/model/properties.js";
import {saveObjectAsLayer} from '../../src/editor/model/project-layers.js';
import {
  adminLevel,
  boundaryCategory,
  setAdminRelation,
  adminBoundaries,
  splitAdministrativeIntersections,
  completeAdministrativeRelations,
  administrativeProblems,
  boundaryLabelGroups,
  maintainAdministrativeBoundaries,
  primeAdministrativeTopology,
  isAdministrativePlace,
  administrativePlaceMembers,
  ADMIN_RELATION,
} from "../../src/editor/model/administrative-boundaries.js";

const line = (p, points, level = 8, extra = {}) =>
  addFeature(
    p,
    boundaryCategory(level),
    points.map(([x, y]) => ({ x, y })),
    extra,
  );
const place = (p, x, y, name = "甲地", level = 8) =>
  addFeature(p, "label_town", [{ x, y }], {
    name,
    properties: { admin_level: String(level) },
  });
const related = (p, f) => new Set(adminBoundaries(p, f).map((g) => g.id));
const square = (p) => [
  line(p, [
    [0, 0],
    [100, 0],
  ]),
  line(p, [
    [100, 0],
    [100, 100],
  ]),
  line(p, [
    [100, 100],
    [0, 100],
  ]),
  line(p, [
    [0, 100],
    [0, 0],
  ]),
];

test("administrative relation selection resolves every node member once", () => {
  const p = createProject();
  const owner = place(p, 10, 10, "主地名");
  const centre = addFeature(p, "cafe", [{ x: 20, y: 20 }], { name: "行政中心" });
  p.nodes["raw-node"] = { x: 30, y: 30 };
  const relation = {
    id: "admin-many-points",
    type: "boundary",
    tags: { type: "boundary", boundary: "administrative", admin_level: "8" },
    extensions: { administrative: { placeId: owner.id } },
    members: [
      { type: "node", ref: owner.nodes[0], role: "label" },
      { type: "node", ref: centre.nodes[0], role: "admin_centre" },
      { type: "node", ref: "raw-node", role: "" },
      { type: "node", ref: owner.nodes[0], role: "label" },
    ],
  };
  const members = administrativePlaceMembers(p, relation);
  assert.deepEqual(new Set(members.map((member) => member.nodeId)),
    new Set([owner.nodes[0], centre.nodes[0], "raw-node"]));
  assert.equal(members.filter((member) => member.nodeId === owner.nodes[0]).length, 1);
  assert.equal(members.find((member) => member.nodeId === centre.nodes[0]).feature.id, centre.id);
  assert.equal(members.find((member) => member.nodeId === "raw-node").feature, null);
  assert.deepEqual(administrativePlaceMembers(p, { type: ADMIN_RELATION, a: owner.id, b: "edge" })
    .map((member) => member.nodeId), [owner.nodes[0]]);
});

test("admin1–10 defaults and explicit overrides support custom text layers", () => {
  const p = createProject();
  assert.equal(adminLevel(addFeature(p, "label_country", [{ x: 0, y: 0 }])), 2);
  assert.equal(adminLevel(place(p, 50, 50, "甲", 7)), 7);
  assert.equal(adminLevel(addFeature(p, "custom_text", [{ x: 0, y: 0 }])), 10);
  const custom=addFeature(p,'custom_text',[{x:150,y:50}],{name:'自定义行政区'});
  const {layer}=saveObjectAsLayer(p,custom,{group:'标记',name:'自定义地名图层'});
  const another=addFeature(p,layer.id,[{x:160,y:60}],{properties:{admin_level:'5'}});
  assert.equal(isAdministrativePlace(another,p),true);
  assert.equal(adminLevel(another,p),5);
  const edge=line(p,[[100,0],[200,0]],4);
  setAdminRelation(p,another,edge,true);
  assert.equal(adminBoundaries(p,another).length,1);
  for (let n = 1; n <= 10; n++) assert.ok(boundaryCategory(n));
});
test("an administrative relation linked by its label node counts despite a stale place id", () => {
  const p = createProject();
  const target = place(p, 50, 50, "测试", 6);
  const edge = line(p, [[0, 0], [100, 0]], 6);
  p.relations.push({
    id: "stale-admin",
    type: "boundary",
    tags: { type: "boundary", boundary: "administrative" },
    members: [
      { type: "node", ref: target.nodes[0], role: "label" },
      { type: "way", ref: edge.id, role: "outer" },
    ],
    extensions: { administrative: { placeId: "old-place-id" } },
  });
  assert.deepEqual(adminBoundaries(p, target).map((feature) => feature.id), [edge.id]);
});
test("a boundary level belongs to its specific layer, ignoring stale tags retained by a layer transfer", () => {
  const p = createProject(),
    f = line(
      p,
      [
        [0, 0],
        [100, 0],
      ],
      8,
      {
        properties: { admin_level: "4" },
        tags: { boundary: "administrative", admin_level: "4" },
      },
    );
  assert.equal(adminLevel(f, p), 8);
});
for (const [shape, expected] of [
  ["cross", 4],
  ["T", 3],
  ["shared-end", 2],
])
  test(`${shape}: boundaries split at crossings with inherited relationships and attributes`, () => {
    const p = createProject(),
      label = place(p, 20, 20);
    const a = line(
      p,
      [
        [0, 50],
        [100, 50],
      ],
      8,
      {
        name: "原边界",
        properties: { description: "保留" },
        style: { opacity: 0.4 },
      },
    );
    setAdminRelation(p, label, a, true);
    const b = line(
      p,
      shape === "cross"
        ? [
            [50, 0],
            [50, 100],
          ]
        : shape === "T"
          ? [
              [50, 50],
              [50, 100],
            ]
          : [
              [100, 50],
              [150, 50],
            ],
    );
    const originals = [...a.nodes, ...b.nodes];
    splitAdministrativeIntersections(p);
    const boundaries = p.features.filter((f) => f.geometry === "line");
    assert.equal(boundaries.length, expected);
    const members = adminBoundaries(p, label);
    assert.equal(members.length, shape === "shared-end" ? 1 : 2);
    for (const f of members) {
      assert.equal(f.name, "原边界");
      assert.equal(f.properties?.description ?? propertyView(f).description, "保留");
      assert.equal(f.style.opacity, 0.4);
    }
    for (const id of originals) assert.ok(p.nodes[id]);
    const snapshot = JSON.stringify(p);
    splitAdministrativeIntersections(p);
    assert.equal(JSON.stringify(p), snapshot, "idempotent");
  });
test("multiple crossings on a polyline split in path order without dropping attributes", () => {
  const p = createProject(),
    label = place(p, 5, 5),
    a = line(p, [
      [0, 10],
      [100, 10],
      [100, 100],
    ]);
  setAdminRelation(p, label, a, true);
  line(p, [
    [80, 0],
    [80, 30],
  ]);
  line(p, [
    [20, 0],
    [20, 30],
  ]);
  line(p, [
    [90, 50],
    [110, 50],
  ]);
  splitAdministrativeIntersections(p);
  assert.equal(adminBoundaries(p, label).length, 4);
  assert.equal(
    administrativeProblems(p, label).some((i) => i.code === "admin-open-ring"),
    true,
  );
});
test("a minimal complete ring adds all remaining boundaries and clears topology warning", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edges = square(p);
  setAdminRelation(p, label, edges[0], true);
  assert.ok(administrativeProblems(p, label).length);
  completeAdministrativeRelations(p);
  assert.deepEqual(related(p, label), new Set(edges.map((f) => f.id)));
  assert.deepEqual(administrativeProblems(p, label), []);
});
test("drawing a shared separator closes both neighbouring unfinished relations", () => {
  const p = createProject(),
    left = place(p, 25, 50, "西区"),
    right = place(p, 75, 50, "东区"),
    outer = square(p);
  setAdminRelation(p, left, outer[3], true);
  setAdminRelation(p, right, outer[1], true);
  const separator = line(p, [
    [50, 0],
    [50, 100],
  ]);
  setAdminRelation(p, left, separator, true);
  splitAdministrativeIntersections(p);
  completeAdministrativeRelations(p);
  assert.equal(adminBoundaries(p, left).length, 4);
  assert.equal(adminBoundaries(p, right).length, 4);
  assert.ok(related(p, left).has(separator.id));
  assert.ok(related(p, right).has(separator.id));
  assert.deepEqual(administrativeProblems(p, left), []);
  assert.deepEqual(administrativeProblems(p, right), []);
  const labels = boundaryLabelGroups(p, separator);
  assert.equal(labels.length, 2);
  assert.notEqual(labels[0].side, labels[1].side);
});
for (const blocker of [
  "peer",
  "higher-place",
  "inner-boundary",
  "dangling-boundary",
])
  test(`${blocker}: ambiguous faces never silently acquire relationships`, () => {
    const p = createProject(),
      label = place(p, 25, 50),
      edges = square(p);
    setAdminRelation(p, label, edges[0], true);
    if (blocker === "peer") place(p, 75, 50, "同级");
    if (blocker === "higher-place") place(p, 75, 50, "上级", 4);
    if (blocker === "inner-boundary")
      line(
        p,
        [
          [65, 40],
          [85, 40],
          [85, 70],
          [65, 70],
          [65, 40],
        ],
        6,
      );
    if (blocker === "dangling-boundary")
      line(
        p,
        [
          [80, 40],
          [90, 70],
        ],
        8,
      );
    completeAdministrativeRelations(p);
    assert.equal(adminBoundaries(p, label).length, 1);
  });
test("lower-level places and boundaries do not prevent higher-level completion", () => {
  const p = createProject(),
    label = place(p, 25, 50, "县", 6),
    edges = [
      line(
        p,
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 100],
        ],
        6,
      ),
      line(
        p,
        [
          [0, 100],
          [0, 0],
        ],
        6,
      ),
    ];
  place(p, 75, 50, "村", 10);
  line(
    p,
    [
      [65, 40],
      [85, 70],
    ],
    10,
  );
  setAdminRelation(p, label, edges[0], true);
  completeAdministrativeRelations(p);
  assert.equal(adminBoundaries(p, label).length, 2);
});
test("a reverse path and several administrative levels produce correctly grouped side names", () => {
  const p = createProject(),
    a = place(p, 25, 20, "甲省", 4),
    b = place(p, 25, 30, "甲市", 6),
    c = place(p, 25, 80, "乙省", 4),
    edge = line(
      p,
      [
        [100, 50],
        [0, 50],
      ],
      4,
    );
  for (const f of [a, b, c]) setAdminRelation(p, f, edge, true);
  const labels = boundaryLabelGroups(p, edge);
  assert.equal(labels.length, 2);
  assert.ok(labels.some((l) => l.name === "甲省 甲市"));
  assert.ok(labels.some((l) => l.name === "乙省"));
});
test("copy, save/reload and deleting a shared edge preserve or remove only matching relationships", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edges = square(p);
  for (const e of edges) setAdminRelation(p, label, e, true);
  const copied = pasteObjects(
    p,
    copyObjects(p, [label.id, ...edges.map((f) => f.id)]),
    { x: 200, y: 0 },
  );
  const copiedPlace = copied.find((f) => f.geometry === "point");
  assert.equal(adminBoundaries(p, copiedPlace).length, 4);
  const loaded = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(adminBoundaries(loaded, copiedPlace).length, 4);
  removeFeature(loaded, edges[0].id);
  assert.equal(adminBoundaries(loaded, label).length, 3);
  assert.equal(adminBoundaries(loaded, copiedPlace).length, 4);
});
test("an ordinary boundary edit completes waiting relations but manually removed links stay removed", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edges = square(p);
  const last = edges.pop();
  p.features = p.features.filter((f) => f !== last);
  setAdminRelation(p, label, edges[0], true);
  primeAdministrativeTopology(p);
  p.features.push(last);
  maintainAdministrativeBoundaries(p, { complete: true, through: [last.id] });
  // Editing the closing edge now coalesces its obsolete degree-two joins.
  // Test the resulting ring and the user's explicit unlink, not the old
  // assumption that a square must always remain four separate features.
  const linked=adminBoundaries(p,label);
  assert.equal(administrativeProblems(p,label).length,0);
  setAdminRelation(p, label, linked[0], false);
  maintainAdministrativeBoundaries(p);
  assert.equal(adminBoundaries(p, label).length, linked.length-1);
  assert.ok(!adminBoundaries(p,label).some(f=>f.id===linked[0].id));
});
test("drawing elsewhere never recreates a manually removed boundary relationship", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edges = square(p);
  for (const e of edges) setAdminRelation(p, label, e, true);
  primeAdministrativeTopology(p);
  setAdminRelation(p, label, edges[0], false);
  const remote = line(p, [
    [200, 200],
    [300, 200],
  ]);
  maintainAdministrativeBoundaries(p, { complete: true, through: [remote.id] });
  assert.equal(adminBoundaries(p, label).length, 3);
});
test("overlapping duplicate boundaries block automatic guesses instead of being silently added together", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edges = square(p);
  setAdminRelation(p, label, edges[0], true);
  line(p, [
    [0, 0],
    [100, 0],
  ]);
  completeAdministrativeRelations(p);
  assert.equal(adminBoundaries(p, label).length, 1);
});
test("different administrative levels share the same drawing and drag snap family", () => {
  const p = createProject(),
    a = line(
      p,
      [
        [0, 0],
        [100, 0],
      ],
      8,
    ),
    b = line(
      p,
      [
        [100, 0],
        [100, 100],
      ],
      4,
    );
  assert.equal(compatibleSnap(a, b), true);
  assert.equal(canShare(a, b), true);
  const road = addFeature(p, "street", [
    { x: 100, y: 0 },
    { x: 200, y: 0 },
  ]);
  assert.equal(compatibleSnap(a, road), false);
});
test("map check reports incomplete administrative relationships as warnings", () => {
  const p = createProject(),
    label = place(p, 50, 50),
    edge = line(p, [
      [0, 0],
      [100, 0],
    ]);
  setAdminRelation(p, label, edge, true);
  const warning = inspectMap(p).find((i) => i.code === "admin-open-ring");
  assert.ok(warning);
  assert.equal(warning.severity, "warning");
  assert.ok(warning.features.includes(label.id));
});
test("nested rings represent an excluded area and its boundary labels face the containing territory", () => {
  const p = createProject(),
    label = place(p, 20, 50),
    outer = line(p, [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 0],
    ]),
    inner = line(p, [
      [40, 40],
      [60, 40],
      [60, 60],
      [40, 60],
      [40, 40],
    ]);
  for (const f of [outer, inner]) setAdminRelation(p, label, f, true);
  assert.deepEqual(administrativeProblems(p, label), []);
  const groups = boundaryLabelGroups(p, inner);
  // The first inner edge goes east; the administrative territory is north
  // of it, outside the hole, hence the negative normal.
  assert.equal(groups[0].side, -1);
  p.nodes[label.nodes[0]] = { x: 50, y: 50 };
  assert.ok(
    administrativeProblems(p, label).some(
      (w) => w.code === "admin-place-outside",
    ),
  );
});
test("disjoint closed exclaves use their own ring direction, not a distant place coordinate", () => {
  const p = createProject(),
    label = place(p, 20, 20),
    a = line(p, [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 0],
    ]),
    b = line(p, [
      [200, 200],
      [300, 200],
      [300, 300],
      [200, 300],
      [200, 200],
    ]);
  setAdminRelation(p, label, a, true);
  setAdminRelation(p, label, b, true);
  assert.deepEqual(administrativeProblems(p, label), []);
  assert.equal(boundaryLabelGroups(p, b)[0].side, 1);
});
