import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { setAdminRelation } from "../../src/editor/model/administrative-boundaries.js";
import { stylePreset } from "../../src/editor/model/style-resource.js";
import {
  applyStyleBundle,
  validateStyleBundle,
} from "../../src/editor/model/style-io.js";
import { labelLayout, VectorTileCache } from "../../src/editor/render/tiles.js";
import { drawing } from "../../src/editor/render/render.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";

const administrativeNames = { administrativeBoundaryNames: true };
const administrativeLayout = (p, features, scale) =>
  labelLayout(p, features, scale, null, null, administrativeNames);

test("administrative relation names are transient and never mutate layer style", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_state", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]),
    place = addFeature(p, "label_state", [{ x: 200, y: 100 }], {
      name: "新关联地名",
    });
  p.styles.boundary_state.label = { opacity: 0, minZoom: 0 };
  for (const range of p.extensions.display.styleRanges.boundary_state)
    range.style.label = { opacity: 0, minZoom: 0 };
  const stylesBefore = structuredClone(p.styles);
  const rangesBefore = structuredClone(p.extensions.display.styleRanges);
  setAdminRelation(p, place, edge, true);
  assert.deepEqual(p.styles, stylesBefore);
  assert.deepEqual(p.extensions.display.styleRanges, rangesBefore);
  const s = 2 ** 15 / 156543.033928;
  assert.equal(labelLayout(p, [edge], s).length, 0);
  assert.ok(administrativeLayout(p, [edge], s).length);

  const cache = new VectorTileCache();
  const viewport = { x: -100, y: -200, w: 4300, h: 500, x2: 4200, y2: 300 };
  const shown = drawing(p, { scale: s, labels: true, references: false, cache, revision: 1,
    viewport, ...administrativeNames });
  assert.match(shown, /data-admin-boundary-label=/);
  const hidden = drawing(p, { scale: s, labels: true, references: false, cache, revision: 1, viewport });
  assert.doesNotMatch(hidden, /data-admin-boundary-label=/);
});

for (const preset of ["osm", "gray", "dark"])
  test(`${preset}: unnamed shared boundary renders two side names through the normal label pipeline`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    const edge = addFeature(p, "boundary_state", [
      { x: 0, y: 400 },
      { x: 3000, y: 400 },
    ]);
    const a = addFeature(p, "label_state", [{ x: 800, y: 200 }], {
        name: "甲省",
      }),
      b = addFeature(p, "label_state", [{ x: 800, y: 600 }], { name: "乙省" });
    const stylesBefore = structuredClone(p.styles);
    setAdminRelation(p, a, edge, true);
    setAdminRelation(p, b, edge, true);
    assert.deepEqual(p.styles, stylesBefore);
    const s = 2 ** 15 / 156543.033928;
    const marks = administrativeLayout(p, [edge], s);
    assert.deepEqual(
      new Set(marks.map((m) => m.name)),
      new Set(["甲省", "乙省"]),
    );
    assert.ok(
      marks.every(
        (m) => m.administrativeSide === 1 || m.administrativeSide === -1,
      ),
    );
    const ys = marks.map((m) => m.points[0].y);
    assert.ok(Math.min(...ys) < 400 && Math.max(...ys) > 400);
    const stations=marks.map(m=>(m.points[0].x+m.points.at(-1).x)/2);
    assert.ok(Math.max(...stations)-Math.min(...stations)<1e-6,'the two side names form one aligned pair');
    const svg = drawing(p, { scale: s, labels: true, references: false, ...administrativeNames });
    assert.match(svg, /data-admin-boundary-label=/);
  });
test("administrative line text rejects invalid options during style import", () => {
  const b = stylePreset("osm");
  b.styles.boundary_state.label = { boundaryNames: "yes" };
  assert.throws(() => validateStyleBundle(b), /行政/);
});
test("a relation name update invalidates ordinary tile labels without requiring boundary geometry edits", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_state", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]),
    place = addFeature(p, "label_state", [{ x: 500, y: 100 }], {
      name: "旧名称",
    });
  setAdminRelation(p, place, edge, true);
  const s = 2 ** 15 / 156543.033928;
  assert.ok(administrativeLayout(p, [edge], s).some((m) => m.name === "旧名称"));
  place.name = "新名称";
  assert.ok(administrativeLayout(p, [edge], s).some((m) => m.name === "新名称"));
  setAdminRelation(p, place, edge, false);
  assert.equal(administrativeLayout(p, [edge], s).length, 0);
});
test("a legacy boundaryNames field cannot enable administrative names in the ordinary map", () => {
  const p = createProject(),
    edge = addFeature(p, "boundary_local", [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
    ]),
    place = addFeature(p, "label_town", [{ x: 100, y: 100 }], { name: "旧文件地名" });
  p.styles.boundary_local.label = { ...p.styles.boundary_local.label, boundaryNames: true };
  setAdminRelation(p, place, edge, true);
  const s = 2 ** 15 / 156543.033928;
  assert.equal(labelLayout(p, [edge], s).length, 0);
  assert.ok(administrativeLayout(p, [edge], s).length);
});
for (const preset of ["gray", "dark"])
  test(`${preset}: administrative paint matches its label across ground/bridge/tunnel and all zoom overrides`, () => {
    const p = createProject();
    applyStyleBundle(p, stylePreset(preset), { replace: true });
    for (const id of [
      "boundary_admin1",
      "boundary_country",
      "boundary_state",
      "boundary_county",
      "boundary_local",
      "boundary_admin10",
    ]) {
      const color = p.styles[id].label.color;
      for (const z of [4, 10, 14, 18, 22])
        for (const structure of ["ground", "elevated", "tunnel"]) {
          const f = addFeature(
            p,
            id,
            [
              { x: 0, y: 0 },
              { x: 1000, y: 0 },
            ],
            { structure },
          );
          assert.equal(
            resolvedStyle(p, f, z).color,
            color,
            `${id} z${z} ${structure}`,
          );
          if (preset === "dark") {
            const paint = resolvedStyle(p, f, z);
            for (const key of ["edgeColor", "backgroundColor"])
              if (paint[key])
                assert.equal(
                  paint[key],
                  p.styles[id].label.haloColor,
                  `${id} ${key}`,
                );
          }
        }
    }
  });
