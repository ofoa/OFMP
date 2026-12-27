import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import {
  createProject,
  addFeature,
  validateProject,
} from "../../src/editor/model/model.js";
import {
  adminBoundaries,
  setAdminRelation,
  isAdministrativeRelation,
} from "../../src/editor/model/administrative-boundaries.js";
import { createPlanet } from "../../src/planet/project.js";
import { placementBox, importMap, cropMap } from "../../src/planet/transfer.js";
import {
  archivePlanetEdits,
  planetWindow,
  replacePlanetArea,
} from "../../src/planet/atlas.js";
const source = () => {
  const p = createProject();
  p.extent = { width: 1000, height: 800 };
  const place = addFeature(p, "custom_text", [{ x: 500, y: 400 }], {
    name: "测试行政区",
    properties: { admin_level: "8" },
  });
  const boundary = addFeature(p, "boundary_local", [
    { x: 100, y: 100 },
    { x: 900, y: 100 },
    { x: 900, y: 700 },
    { x: 100, y: 700 },
    { x: 100, y: 100 },
  ]);
  setAdminRelation(p, place, boundary, true);
  return p;
};
test("merge/import remaps administrative relationship endpoints", () => {
  const p = source(),
    target = createProject();
  importMap(target, p, { x: 0, y: 0, w: 1000, h: 800, scale: 1 }, false);
  const place = target.features.find((f) => f.geometry === "point");
  assert.equal(adminBoundaries(target, place).length, 1);
  const relation = target.relations.find((r) => isAdministrativeRelation(r));
  assert.ok(relation);
  assert.equal(relation.extensions.administrative.placeId, place.id);
  assert.equal(
    relation.members.find((member) => member.type === "way").ref,
    target.features.find((f) => f.geometry === "line").id,
  );
});
test("cropping preserves relations to every emitted boundary fragment", () => {
  const p = source(),
    crop = cropMap(p, { x: 200, y: 0, w: 600, h: 800 }),
    place = crop.features.find((f) => f.geometry === "point");
  assert.equal(adminBoundaries(crop, place).length, 2);
});
test("planet archival, save/reload, projected windows and full-geometry writeback preserve relations", () => {
  const p = source(),
    planet = createPlanet(),
    box = placementBox(p, planet.extensions.planet, {
      longitude: 20,
      latitude: 40,
    });
  importMap(planet, p, box, false);
  archivePlanetEdits(planet);
  assert.equal(
    planet.relations.filter((r) => isAdministrativeRelation(r)).length,
    1,
  );
  const loaded = validateProject(JSON.parse(JSON.stringify(planet)), {
    tolerant: true,
  });
  assert.equal(
    loaded.relations.filter((r) => isAdministrativeRelation(r)).length,
    1,
  );
  const edited = planetWindow(loaded, box, { local: true, detached: true });
  edited.extensions.planetOrigin = { box, editMode: "full-geometry" };
  const place = edited.features.find((f) => f.geometry === "point");
  assert.equal(adminBoundaries(edited, place).length, 1);
  place.name = "新行政区名";
  replacePlanetArea(loaded, edited, box);
  const again = planetWindow(loaded, box, { local: true, detached: true }),
    next = again.features.find((f) => f.geometry === "point");
  assert.equal(next.name, "新行政区名");
  assert.equal(adminBoundaries(again, next).length, 1);
  assert.equal(
    loaded.relations.filter((r) => isAdministrativeRelation(r)).length,
    1,
  );
});
test("a boundary in a small view retains the name metadata of its offscreen place", () => {
  const p = source(),
    planet = createPlanet(),
    box = placementBox(p, planet.extensions.planet, {
      longitude: 0,
      latitude: 0,
    });
  importMap(planet, p, box, false);
  archivePlanetEdits(planet);
  const window = planetWindow(
    planet,
    { x: box.x + 80, y: box.y + 70, w: 100, h: 100 },
    { local: true, detached: true },
  );
  const place = window.features.find((f) => f.geometry === "point");
  assert.ok(place);
  assert.equal(adminBoundaries(window, place).length, 1);
});
