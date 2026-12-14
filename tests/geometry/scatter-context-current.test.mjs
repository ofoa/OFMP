import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import {
  scatterFacilities,
  CONTEXT_SCATTER_DATA,
  BUSINESS_TYPES,
  SCATTER_TYPES,
} from "../../src/editor/scatter/generator.js";
import {
  signalJunctions,
  pedestrianCrossings,
} from "../../src/editor/scatter/signals.js";
import {
  inside,
  buildingUse,
  hostPoint,
  preparedContext,
} from "../../src/editor/scatter/context-geometry.js";
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { setProperty } from "../../src/editor/model/properties.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { executeFill } from "../../src/editor/fill/worker.js";
import { stylePreset } from "../../src/editor/model/style-resource.js";
import { areaIconVisible } from "../../src/editor/render/area-icon.js";
import { exportSVG } from "../../src/editor/render/render.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";
import { validateStyleBundle } from "../../src/editor/model/style-io.js";
import { styleLayoutScale } from "../../src/editor/render/style-zoom.js";
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const rings = [box(0, 0, 1000, 700)];
const road = (id, category, points, extra = {}) => ({
  id,
  category,
  role: "road",
  geometry: "line",
  widthM: 12,
  kinds: points.slice(1).map(() => "ground"),
  rings: [points],
  ...extra,
});
const buildings = Array.from({ length: 96 }, (_, i) => ({
  id: "b" + i,
  category: "building_retail",
  hostUse: "retail",
  role: "building",
  geometry: "polygon",
  rings: [box(30 + (i % 16) * 60, 80 + Math.floor(i / 16) * 90, 40, 60)],
}));
const snapshot = {
  extent: { width: 1000, height: 700 },
  features: [
    road("street", "primary", [
      { x: 0, y: 50 },
      { x: 1000, y: 50 },
    ]),
    ...buildings,
  ],
};
test("host samples use unique complete footprints and separately attribute the additional shopping-centre data", () => {
  assert.ok(CONTEXT_SCATTER_DATA.excludedPartialHosts > 0);
  assert.ok(CONTEXT_SCATTER_DATA.mergedDuplicateHosts > 0);
  assert.equal(
    new Set(CONTEXT_SCATTER_DATA.hosts.map((h) => h.id)).size,
    CONTEXT_SCATTER_DATA.hosts.length,
  );
  assert.equal(CONTEXT_SCATTER_DATA.hostSources.length, 6);
  for (const s of CONTEXT_SCATTER_DATA.hostSources)
    assert.match(s.sha256, /^[a-f0-9]{64}$/);
  assert.equal(buildingUse({ category: "building_retail" }), "mall");
  assert.equal(
    buildingUse({ category: "building_supermarket" }),
    "supermarket",
  );
  assert.equal(buildingUse({ category: "building_hotel" }), "hotel");
  assert.equal(
    buildingUse({
      category: "building_retail",
      properties: { shop: "department_store" },
    }),
    "department_store",
  );
});
const largeHost = {
  id: "large-host",
  category: "building_retail",
  role: "building",
  geometry: "polygon",
  rings: [box(150, 150, 120, 100)],
};
const largeSnapshot = {
  features: [
    largeHost,
    road("front", "primary", [
      { x: 0, y: 130 },
      { x: 500, y: 130 },
    ]),
  ],
};
test("large malls have high food occupancy and several tenants without imposing a fixed minimum count", () => {
  let occupied = 0,
    total = 0,expected=0;
  const counts = new Set();
  for (let seed = 0; seed < 100; seed++) {
    const a = scatterFacilities({
      snapshot: largeSnapshot,
      rings,
      category: "restaurant",
      seed: "host-detail-" + seed,
    });
    total += a.points.length;
    expected+=a.diagnostics.hostsDetail.find(h=>h.id===largeHost.id)?.occurrenceProbability||0;
    if (a.points.length) occupied++;
    counts.add(a.points.length);
    assert.ok(a.points.every((p) => inside(largeHost.rings, p)));
  }
  assert.ok(Math.abs(occupied-expected)<4*Math.sqrt(expected*(1-expected/100)),JSON.stringify({occupied,expected}));
  assert.ok(total>occupied,'occupied malls should support multiple independently observed tenants');
  assert.ok(counts.size > 2);
  assert.ok(
    counts.has(0),
    "the model should not impose an unconditional one-restaurant fallback",
  );
});
test("a bank inside a mixed-use building changes ATM matching without reclassifying other tenants", () => {
  const withBank = {
    ...largeSnapshot,
    facilities: [{ category: "bank", point: { x: 210, y: 200 } }],
  };
  for (const category of ["restaurant", "cafe", "clothes", "bakery"])
    for (let seed = 0; seed < 20; seed++) {
      const a = {
        snapshot: largeSnapshot,
        rings,
        category,
        seed: "bank-mall-" + seed,
      };
      assert.deepEqual(
        scatterFacilities(a).points,
        scatterFacilities({ ...a, snapshot: withBank }).points,
      );
    }
});
test("one existing restaurant in a neighbouring building does not consume mall tenant capacity", () => {
  const s = {
    features: [
      ...largeSnapshot.features,
      {
        id: "neighbour",
        role: "building",
        geometry: "polygon",
        category: "apartments",
        rings: [box(280, 150, 40, 100)],
      },
    ],
  };
  for (let seed = 0; seed < 20; seed++) {
    const request = {
        snapshot: s,
        rings,
        category: "restaurant",
        seed: "local-count-" + seed,
      },
      a = scatterFacilities(request),
      b = scatterFacilities({ ...request, existing: [{ x: 300, y: 200 }] });
    assert.deepEqual(
      a.diagnostics.placements.filter((p) => p.host === largeHost.id),
      b.diagnostics.placements.filter((p) => p.host === largeHost.id),
    );
  }
});
test("host reference points remain inside concave buildings and avoid courtyards", () => {
  for (const shape of [
    [box(0, 0, 100, 100), box(20, 20, 60, 60)],
    [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 20 },
        { x: 20, y: 20 },
        { x: 20, y: 100 },
        { x: 0, y: 100 },
      ],
    ],
  ])
    assert.ok(inside(shape, hostPoint(shape)));
});
test("business collision checks all road decks, even when a narrow road centreline is closer", () => {
  const s = {
      features: [
        road(
          "narrow",
          "service",
          [
            { x: 0, y: 100 },
            { x: 500, y: 100 },
          ],
          { widthM: 2 },
        ),
        road(
          "wide",
          "motorway",
          [
            { x: 0, y: 110 },
            { x: 500, y: 110 },
          ],
          { widthM: 30 },
        ),
      ],
    },
    prepared = preparedContext(s);
  assert.equal(
    prepared.nearestRoad({ x: 200, y: 102 }).segment.feature.id,
    "narrow",
  );
  assert.equal(prepared.roadDeckAt({ x: 200, y: 102 }), true);
});
test("all business types and signals use traceable OSM observations and retain zero-count host exposure", () => {
  assert.equal(CONTEXT_SCATTER_DATA.sources.length, 6);
  for (const s of CONTEXT_SCATTER_DATA.sources)
    assert.match(s.sha256, /^[a-f0-9]{64}$/);
  assert.ok(CONTEXT_SCATTER_DATA.hosts.length > 8000);
  assert.ok(
    CONTEXT_SCATTER_DATA.hosts.some((h) => !Object.keys(h.slots).length),
  );
  for (const c of BUSINESS_TYPES) {
    assert.ok(CONTEXT_SCATTER_DATA.business[c].count > 0);
  }
  for (const g of Object.values(CONTEXT_SCATTER_DATA.signals.groups))
    assert.equal(g.probability, g.signalised / g.junctions);
  assert.ok(
    CONTEXT_SCATTER_DATA.signals.groups["primary:4"].probability >
      CONTEXT_SCATTER_DATA.signals.groups["residential:3"].probability,
  );
});
for (const category of ["restaurant", "cafe", "convenience", "clothes", "atm"])
  test(
    category +
      " matches real host patterns, respects masks and suppresses existing facilities",
    () => {
      const context =
        category === "atm"
          ? {
              ...snapshot,
              facilities: buildings.map((b) => ({
                category: "bank",
                point: { x: b.rings[0][0].x + 20, y: b.rings[0][0].y + 30 },
              })),
            }
          : category === "convenience"
            ? {
                ...snapshot,
                features: [
                  ...snapshot.features.map((f) =>
                    f.role === "building" ? { ...f, hostUse: "housing" } : f,
                  ),
                  ...Array.from({ length: 6 }, (_, i) =>
                    road(
                      "shopfront-" + i,
                      "street",
                      [
                        { x: 0, y: 50 + i * 90 },
                        { x: 1000, y: 50 + i * 90 },
                      ],
                      { widthM: 8 },
                    ),
                  ),
                ],
              }
            : snapshot;
      let request = {
        snapshot: context,
        rings,
        category,
        seed: "host-regression",
        density: 3,
      };
      for(let attempt=0;attempt<20&&!scatterFacilities(request).points.length;attempt++)request={...request,seed:'host-regression-'+attempt};
      const a = scatterFacilities(request),
        b = scatterFacilities({ ...request, seed: "another-host-seed" });
      assert.ok(a.points.length > 0);
      assert.deepEqual(a, scatterFacilities(request));
      assert.notDeepEqual(a.points, b.points);
      assert.ok(a.points.every((p) => inside(rings, p)));
      assert.equal(
        scatterFacilities({ ...request, existing: a.points }).points.length,
        0,
      );
      const partial = scatterFacilities({
        ...request,
        existing: a.points.slice(0, Math.ceil(a.points.length / 2)),
      });
      assert.ok(partial.points.length <= a.points.length);
      assert.equal(
        scatterFacilities({ ...request, density: 0 }).points.length,
        0,
      );
      const mask = [box(0, 0, 500, 700), box(150, 150, 150, 300)];
      assert.ok(
        scatterFacilities({ ...request, rings: mask }).points.every((p) =>
          inside(mask, p),
        ),
      );
    },
  );
test("bank background changes ATM host matching without leaking that label into bank generation", () => {
  const withBanks = {
    ...snapshot,
    facilities: buildings.map((b) => ({
      category: "bank",
      point: { x: b.rings[0][0].x + 20, y: b.rings[0][0].y + 30 },
    })),
  };
  let a = 0,
    b = 0;
  for (let seed = 0; seed < 30; seed++) {
    a += scatterFacilities({
      snapshot,
      rings,
      category: "atm",
      seed: String(seed),
    }).points.length;
    b += scatterFacilities({
      snapshot: withBanks,
      rings,
      category: "atm",
      seed: String(seed),
    }).points.length;
  }
  assert.ok(b > a, JSON.stringify({ a, b }));
});
const grid = {
  extent: snapshot.extent,
  features: [100, 350, 650, 900].flatMap((x, i) => [
    road("vertical" + i, "primary", [
      { x, y: 30 },
      { x, y: 670 },
    ]),
    road("horizontal" + i, "secondary", [
      { x: 30, y: 100 + i * 150 },
      { x: 970, y: 100 + i * 150 },
    ]),
  ]),
};
test("signals identify geometric ground junctions and never draw at ordinary nodes, bridges or tunnels", () => {
  const full = scatterFacilities({
    snapshot: grid,
    rings,
    category: "traffic_signals",
    density: 10,
    seed: "signals",
  });
  assert.equal(full.points.length, 16);
  assert.equal(signalJunctions(grid).length, 16);
  const bridge = {
    ...grid,
    features: grid.features.map((f) =>
      f.id.startsWith("horizontal") ? { ...f, kinds: ["bridge"] } : f,
    ),
  };
  assert.equal(signalJunctions(bridge).length, 0);
  const tunnel = {
    ...grid,
    features: grid.features.map((f) =>
      f.id.startsWith("horizontal") ? { ...f, kinds: ["tunnel"] } : f,
    ),
  };
  assert.equal(signalJunctions(tunnel).length, 0);
  assert.equal(
    signalJunctions({
      features: [
        road("one", "primary", [
          { x: 10, y: 10 },
          { x: 100, y: 10 },
          { x: 100, y: 100 },
        ]),
      ],
    }).length,
    0,
  );
});
test("existing signals on approaches suppress their own junction without changing other random choices", () => {
  for (let i = 0; i < 20; i++) {
    const request = {
      snapshot: grid,
      rings,
      category: "traffic_signals",
      seed: "signals-" + i,
    };
    const a = scatterFacilities(request),
      b = scatterFacilities({
        ...request,
        existing: a.points.slice(0, 4).map((p) => ({ x: p.x + 10, y: p.y })),
      });
    assert.ok(b.points.length <= a.points.length);
    assert.ok(
      b.points.every((p) => a.points.some((q) => q.x === p.x && q.y === p.y)),
    );
  }
  const all = scatterFacilities({
    snapshot: grid,
    rings,
    category: "traffic_signals",
    density: 10,
    seed: "saturated",
  });
  assert.equal(
    scatterFacilities({
      snapshot: grid,
      rings,
      category: "traffic_signals",
      density: 10,
      seed: "saturated",
      existing: all.points,
    }).points.length,
    0,
  );
});
test("divided-carriageway intersections retain each real path crossing", () => {
  const s = {
    features: [
      road("a", "primary", [
        { x: 300, y: 100 },
        { x: 300, y: 600 },
      ]),
      road("b", "primary", [
        { x: 310, y: 100 },
        { x: 310, y: 600 },
      ]),
      road("cross", "secondary", [
        { x: 100, y: 300 },
        { x: 800, y: 300 },
      ]),
    ],
  };
  const js = signalJunctions(s);
  assert.equal(js.length, 2);
  assert.ok(js.every((junction) => junction.members.length === 1));
});

test("a single road pair can receive signals at two nearby crossings", () => {
  const snapshot = { features: [
    road("straight", "primary", [{x:100,y:300},{x:800,y:300}]),
    road("loop", "secondary", [{x:300,y:180},{x:300,y:350},{x:318,y:350},{x:318,y:180}]),
  ] };
  const result = scatterFacilities({ snapshot, rings, category: "traffic_signals", seed: "two crossings" });
  assert.deepEqual(result.points.map(({x,y})=>[x,y]), [[300,300],[318,300]]);
});

test("traffic signals are emitted at every qualifying real path crossing", () => {
  const road = (id, points) => ({
    id,
    category: "primary",
    role: "road",
    geometry: "line",
    rings: [points],
    kinds: points.slice(1).map(() => "ground"),
    levels: points.slice(1).map(() => 0),
    level: 0,
    widthM: 8,
    oneway: "yes",
    access: "yes",
    motorroad: "no",
    indoor: "no",
    roundabout: false,
  });
  // Four actual lane centre-lines make four geometric crossings. The result
  // must contain those four path points; no directional offset or synthetic
  // point is allowed to turn this into a different layout.
  const snapshot = {
    features: [
      road("north-a", [{ x: -100, y: -20 }, { x: 100, y: -20 }]),
      road("north-b", [{ x: 100, y: 20 }, { x: -100, y: 20 }]),
      road("east-a", [{ x: -20, y: -100 }, { x: -20, y: 100 }]),
      road("east-b", [{ x: 20, y: 100 }, { x: 20, y: -100 }]),
    ],
  };
  const points = scatterFacilities({
    snapshot,
    rings: [box(-200, -200, 400, 400)],
    category: "traffic_signals",
  }).points;
  assert.deepEqual(points, [
    { x: -20, y: -20 },
    { x: -20, y: 20 },
    { x: 20, y: -20 },
    { x: 20, y: 20 },
  ]);
});

test("signals are fully deterministic across seeds and density settings", () => {
  const expected = scatterFacilities({
    snapshot: grid,
    rings,
    category: "traffic_signals",
    seed: "base",
  });
  assert.equal(expected.points.length, 16);
  for (const density of [0, 0.1, 1, 10])
    for (let seed = 0; seed < 12; seed++)
      assert.deepEqual(
        scatterFacilities({
          snapshot: grid,
          rings,
          category: "traffic_signals",
          density,
          seed: "different-" + seed,
        }),
        expected,
      );
});

test("service entrances, residential junctions, ramps, self crossings and roundabouts never gain signals", () => {
  const major = road("main", "primary", [
    { x: 0, y: 350 },
    { x: 1000, y: 350 },
  ]);
  for (const category of [
    "service",
    "street",
    "living_street",
    "unclassified",
    "primary_link",
    "secondary_link",
  ]) {
    const s = {
      features: [
        major,
        road("side", category, [
          { x: 500, y: 100 },
          { x: 500, y: 600 },
        ]),
      ],
    };
    assert.equal(
      scatterFacilities({
        snapshot: s,
        rings,
        category: "traffic_signals",
        density: 10,
      }).points.length,
      0,
      category,
    );
  }
  const minor = {
    features: grid.features.map((f) => ({ ...f, category: "street" })),
  };
  assert.equal(
    scatterFacilities({
      snapshot: minor,
      rings,
      category: "traffic_signals",
      density: 10,
    }).points.length,
    0,
  );
  const roundabout = {
    features: grid.features.map((f) => ({ ...f, roundabout: true })),
  };
  assert.equal(
    scatterFacilities({
      snapshot: roundabout,
      rings,
      category: "traffic_signals",
    }).points.length,
    0,
  );
  const self = {
    features: [
      road("self", "primary", [
        { x: 100, y: 100 },
        { x: 900, y: 600 },
        { x: 100, y: 600 },
        { x: 900, y: 100 },
      ]),
    ],
  };
  assert.equal(
    scatterFacilities({ snapshot: self, rings, category: "traffic_signals" })
      .points.length,
    0,
  );
});

test("a genuine major-road T junction gets one fixed marker and an existing approach signal suppresses it", () => {
  const s = {
    features: [
      road("main", "primary", [
        { x: 0, y: 350 },
        { x: 1000, y: 350 },
      ]),
      road("side", "tertiary", [
        { x: 500, y: 350 },
        { x: 500, y: 600 },
      ]),
    ],
  };
  const request = { snapshot: s, rings, category: "traffic_signals" };
  assert.deepEqual(scatterFacilities(request).points, [{ x: 500, y: 350 }]);
  assert.equal(
    scatterFacilities({ ...request, existing: [{ x: 500, y: 365 }] }).points
      .length,
    0,
  );
});
test("pedestrian crossings use actual ground intersections without guessing mid-block signal control", () => {
  const s = {
    features: [
      road("major", "primary", [
        { x: 0, y: 350 },
        { x: 1000, y: 350 },
      ]),
      ...[100, 300, 500, 700, 900].map((x) => ({
        id: "walk" + x,
        category: "footway",
        role: "path",
        geometry: "line",
        kinds: ["ground"],
        rings: [
          [
            { x, y: 100 },
            { x, y: 600 },
          ],
        ],
      })),
    ],
  };
  assert.equal(pedestrianCrossings(s).length, 5);
  const r = scatterFacilities({
    snapshot: s,
    rings,
    category: "crossing",
    density: 10,
    seed: "crossings",
  });
  assert.equal(r.points.length, 5);
  assert.ok(r.points.every((p) => p.y === 350));
  assert.equal(
    scatterFacilities({
      snapshot: s,
      rings,
      category: "crossing",
      density: 10,
      seed: "crossings",
      existing: r.points,
    }).points.length,
    0,
  );
  const signals = scatterFacilities({
    snapshot: s,
    rings,
    category: "traffic_signals",
    density: 10,
    seed: "crossing-signals",
  });
  assert.equal(signals.points.length, 0);
  const bridge = {
    features: s.features.map((f) =>
      f.role === "path" ? { ...f, kinds: ["bridge"] } : f,
    ),
  };
  assert.equal(pedestrianCrossings(bridge).length, 0);
});
test("scatter places crossings only where a pedestrian route crosses through motor traffic", () => {
  const points = (coordinates) => coordinates.map(([x, y]) => ({ x, y }));
  const walk = (id, category, coordinates, extra = {}) => ({
    id, category, role: "path", geometry: "line", rings: [points(coordinates)], ...extra,
  });
  const snapshot = { features: [
    road("west", "primary", points([[0, 350], [550, 350]])),
    road("east", "primary", points([[1000, 350], [550, 350]])),
    road("dead-end", "primary", points([[850, 100], [850, 200]])),
    walk("tee", "pedestrian", [[100, 100], [100, 350]]),
    walk("touch-and-return", "footway", [[270, 280], [300, 350], [330, 280]]),
    walk("north", "pedestrian", [[550, 100], [550, 350]]),
    walk("south", "footway", [[550, 600], [550, 350]]),
    walk("through", "pedestrian", [[700, 100], [700, 600]]),
    walk("above", "footway", [[750, 100], [750, 600]], { levels: [1] }),
    walk("along-dead-end", "pedestrian", [[800, 200], [900, 200]]),
  ], facilities: [{ category: "crossing", point: { x: 450, y: 350 } }] };
  assert.deepEqual(scatterFacilities({ snapshot, rings, category: "crossing", density: 10 }).points,
    [{ x: 550, y: 350 }, { x: 700, y: 350 }]);
});
test("facility scattering follows recorded ground connections across different drawing levels", async () => {
  const p = createProject();
  const pt = (x, y) => ({ x, y });
  const add = (kind, id, coords, level) => addFeature(p, kind, coords.map(([x, y]) => pt(x, y)), {
    id, level, extensions: { smartRoad: { enabled: false } },
  });
  const horizontal = add("primary", "east-west", [[100, 300], [400, 300], [700, 300], [950, 300]], 1);
  const vertical = add("primary", "north-south", [[400, 100], [400, 300], [400, 500]], 0);
  const walk = add("footway", "walk", [[700, 200], [700, 300], [700, 400]], 0);
  let revision = 0;
  const run = (category) => scatterFacilities({ snapshot: fillSnapshot(p, ++revision), rings, category, density: 10 }).points;
  assert.deepEqual(run("traffic_signals"), []);
  assert.deepEqual(run("crossing"), []);
  const link = (node, peer) => {
    p.nodes[node].crossingPeers = [{ node: peer, road: "older-feature-id" }];
  };
  link(horizontal.nodes[1], vertical.nodes[1]);
  link(horizontal.nodes[2], walk.nodes[1]);
  assert.deepEqual(run("traffic_signals"), [pt(400, 300)]);
  assert.deepEqual(run("crossing"), [pt(700, 300)]);
  add("residential", "built-up", [[30, 30], [970, 30], [970, 650], [30, 650]], 0);
  add("primary", "ordinary-intersection", [[200, 100], [200, 500]], 1);
  const message = {
    snapshot: fillSnapshot(p, ++revision), revision: "saved-junction-coverage",
    mode: "scatter", scatterRange: "built", facilityCategory: "traffic_signals",
    point: pt(400, 300), scatterCoverage: [{ parts: [rings] }],
  };
  const covered = await executeFill(message);
  assert.deepEqual(covered.scatter, [pt(400, 300)]);
  assert.equal(covered.complete, false);
  const repeated = await executeFill({ ...message, scatterExisting: covered.scatter });
  assert.deepEqual(repeated.scatter, []);
  horizontal.spans = [{ from: horizontal.nodes[0], to: horizontal.nodes.at(-1), kind: "bridge", level: 1 }];
  assert.deepEqual(run("traffic_signals"), []);
  assert.deepEqual(run("crossing"), []);
});
test("fill snapshots preserve building identity, background banks and grade/roundabout context", () => {
  const p = createProject(),
    b = addFeature(p, "building_office", box(0, 0, 100, 100).slice(0, -1));
  addFeature(p, "bank", [{ x: 50, y: 50 }]);
  const r = addFeature(
    p,
    "primary",
    [
      { x: 0, y: 200 },
      { x: 300, y: 200 },
    ],
    {
      // junction 是自由 OSM 标签，按字段归属存 tags；填充分快照只从 tags 读取。
      tags: { junction: "roundabout" },
      extensions: { smartRoad: { enabled: false } },
    },
  );
  const s = fillSnapshot(p);
  assert.equal(s.features.find((f) => f.id === b.id).hostUse, "office");
  assert.equal(s.facilities[0].category, "bank");
  assert.equal(s.features.find((f) => f.id === r.id).roundabout, true);
});
test("all three area-icon styles follow OSM hospital/parking rules and education uses names without a default symbol", () => {
  for (const style of ["osm", "gray", "dark"]) {
    const p = createProject();
    p.styles = stylePreset(style).styles;
    const small = addFeature(p, "parking", box(0, 0, 20, 20).slice(0, -1)),
      large = addFeature(p, "parking", box(300, 0, 400, 400).slice(0, -1));
    const visible = (f, zoom) => areaIconVisible(p, f, resolvedStyle(p, f, zoom).areaIcon, zoom);
    assert.equal(visible(small, 16), false);
    assert.equal(visible(small, 17), true);
    assert.equal(visible(large, 13.99), false);
    assert.equal(visible(large, 14), true);
    setProperty(small, "parking", "street_side");
    assert.equal(visible(small, 17), true);
    setProperty(small, "parking", "lane");
    assert.equal(visible(small, 17), true);
    assert.equal(visible(small, 18), true);
    assert.equal(
      areaIconVisible(p, large, p.styles.hospital_area.areaIcon, 14.99),
      false,
    );
    assert.equal(
      areaIconVisible(p, large, p.styles.hospital_area.areaIcon, 15),
      true,
    );
    for (const c of ["education", "university", "college", "kindergarten"])
      assert.equal(p.styles[c].areaIcon.enabled, false);
  }
});
test("area icon starts, stops, opacity, range overrides and export zoom are independent of polygon fill and image width", () => {
  const p = createProject();
  p.extent = { width: 1000, height: 1000 };
  p.extensions.display.lodEnabled = false;
  const f = addFeature(p, "parking", box(100, 100, 500, 500).slice(0, -1));
  p.extensions.display.styleRanges.parking = [];
  p.styles.parking.areaIcon = {
    ...p.styles.parking.areaIcon,
    minZoom: 16.25,
    maxZoom: 18.5,
    opacity: 0.4,
  };
  const render = (zoom, width = 1000) =>
    exportSVG(p, width, () => true, false, { zoom });
  assert.ok(!render(16.24).includes("data-area-icon="));
  assert.ok(render(16.25).includes("data-area-icon="));
  assert.ok(render(18.5).includes("data-area-icon="));
  assert.ok(!render(18.51).includes("data-area-icon="));
  assert.ok(render(16.25, 20000).includes("data-area-icon="));
  assert.match(render(17), /data-area-icon="[^"]+" opacity="0.4"/);
  p.extensions.display.styleRanges.parking = [
    { minZoom: 17, maxZoom: 18, style: { areaIcon: { sizePx: 22 } } },
  ];
  assert.equal(resolvedStyle(p, f, 17).areaIcon.sizePx, 22);
  assert.equal(resolvedStyle(p, f, 17).areaIcon.minZoom, 16.25);
  const scale = 2 ** 16.26 / 156543.033928,
    layout = styleLayoutScale(p, scale, 2 ** 16 / 156543.033928, 0);
  assert.ok(Math.log2(layout * 156543.033928) >= 16.25);
  p.styles.parking.areaIcon.opacity = 0;
  assert.ok(!render(17).includes("data-area-icon="));
});
test("invalid area icon visibility intervals cannot be saved in a style file", () => {
  const bundle = structuredClone(stylePreset("osm"));
  bundle.styles.parking.areaIcon.minZoom = 19;
  bundle.styles.parking.areaIcon.maxZoom = 18;
  assert.throws(() => validateStyleBundle(bundle), /停止层级/);
});
test("area-owned icons paint above buildings and roads rather than being buried in the polygon fill plane", () => {
  const p = createProject();
  p.extent = { width: 500, height: 500 };
  p.extensions.display.lodEnabled = false;
  const parking = addFeature(p, "parking", box(0, 0, 500, 500).slice(0, -1));
  const building = addFeature(
    p,
    "building",
    box(100, 100, 300, 300).slice(0, -1),
  );
  const street = addFeature(
    p,
    "primary",
    [
      { x: 0, y: 250 },
      { x: 500, y: 250 },
    ],
    { extensions: { smartRoad: { enabled: false } } },
  );
  const svg = exportSVG(p, 1000, () => true, false, { zoom: 18 }),
    mark = svg.indexOf(`data-area-icon="${parking.id}"`);
  assert.ok(mark > svg.lastIndexOf(`data-id="${building.id}"`));
  assert.ok(mark > svg.lastIndexOf(`data-id="${street.id}"`));
});

test("signal coordinates survive road reordering and reversal, including divided carriageways", () => {
  const s = {
    features: [
      road("a", "primary", [
        { x: 300, y: 100 },
        { x: 300, y: 600 },
      ]),
      road("b", "primary", [
        { x: 310, y: 100 },
        { x: 310, y: 600 },
      ]),
      road("c", "secondary", [
        { x: 100, y: 300 },
        { x: 800, y: 300 },
      ]),
    ],
  };
  const request = { rings, category: "traffic_signals" };
  const a = scatterFacilities({ ...request, snapshot: s });
  assert.equal(a.points.length, 2);
  const reversed = {
    features: s.features
      .slice()
      .reverse()
      .map((f) => ({ ...f, rings: [f.rings[0].slice().reverse()] })),
  };
  const reversedPoints = scatterFacilities({ ...request, snapshot: reversed }).points;
  assert.equal(reversedPoints.length, a.points.length);
  assert.deepEqual(reversedPoints.map((p) => [Math.round(p.x * 1e6), Math.round(p.y * 1e6)]), a.points.map((p) => [Math.round(p.x * 1e6), Math.round(p.y * 1e6)]));
  const driveway = {
    features: s.features.map((f) =>
      f.id === "c" ? { ...f, category: "service" } : f,
    ),
  };
  assert.equal(
    scatterFacilities({ ...request, snapshot: driveway }).points.length,
    0,
  );
});
