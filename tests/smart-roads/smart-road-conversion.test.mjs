import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject, validateProject } from "../../src/editor/model/model.js";
import { propertyView } from "../../src/editor/model/properties.js";
import { applyRoadProfile, changeRoadMode, roadProfile, roadWidthMeters } from "../../src/smart-roads/model/profile.js";

globalThis.crypto ??= webcrypto;

for (const saved of [undefined, { mode: 'undivided', forwardWidth: 5, backwardWidth: 7 },
  { enabled: false, mode: 'undivided', forwardWidth: 5, backwardWidth: 7 }]) {
  test(`explicit smart drawing toggle wins over incomplete or disabled remembered profile: ${JSON.stringify(saved)}`, () => {
    const project = createProject();
    project.defaults.primary = { smartRoadEnabled: true, smartRoad: saved };
    const source = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    assert.equal(source.extensions.smartRoad.enabled, true);
    assert.equal(source.extensions.smartRoad.mode, 'undivided');
    assert.equal(source.style.widthM, source.extensions.smartRoad.forwardWidth + source.extensions.smartRoad.backwardWidth);
    assert.notEqual(project.defaults.primary.smartRoad?.enabled, true, 'normalizing a new object does not migrate saved defaults');
    project.defaults.primary.smartRoadEnabled = false;
    const ordinary = addFeature(project, 'primary', [{ x: 0, y: 10 }, { x: 100, y: 10 }]);
    assert.equal(ordinary.extensions.smartRoad, undefined);
  });
}

test('drawing defaults create an undivided smart road with editable directional widths', () => {
  const project = createProject();
  project.defaults.primary = {
    smartRoadEnabled: true,
    smartRoad: { enabled: true, mode: 'undivided', forwardWidth: 5, backwardWidth: 7 },
  };
  const road = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  assert.equal(road.extensions.smartRoad.mode, 'undivided');
  assert.equal(road.style.widthM, 12);
  assert.equal(propertyView(road).oneway, 'no');
  assert.equal(validateProject(project).features[0].extensions.smartRoad.backwardWidth, 7);
  project.defaults.primary.smartRoadEnabled = false;
  const ordinary = addFeature(project, 'primary', [{ x: 0, y: 20 }, { x: 100, y: 20 }]);
  assert.equal(ordinary.extensions.smartRoad, undefined);
});

for (const mode of ['undivided', 'divided', 'oneway'])
  test(`smart drawing always uses two-way undivided form even when ${mode} was remembered`, () => {
    const project = createProject();
    project.defaults.primary = {
      smartRoadEnabled: true,
      smartRoad: { enabled: true, mode, forwardWidth: 5, backwardWidth: 7 },
    };
    const road = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    assert.equal(road.extensions.smartRoad.mode, 'undivided');
    assert.equal(road.extensions.smartRoad.version, 2);
    assert.equal(road.style.widthM, 12);
    assert.equal(propertyView(road).oneway, 'no');
  });

test('loading a one-way smart road preserves its actual main carriageway', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    extensions: { smartRoad: { enabled: true, mode: 'oneway', forwardWidth: 5 } },
  });
  const main = addFeature(project, 'primary', [{ x: 0, y: 2 }, { x: 100, y: 2 }], {
    extensions: { smartPart: { parent: source.id, role: 'main', band: 'main', materialized: true } },
  });
  validateProject(project);
  assert.equal(project.features.includes(main), true);
});

for (const mode of ['oneway', 'undivided'])
  test(`a stale ${mode} form request normalizes to undivided without deleting hand-edited members`, () => {
    const project = createProject();
    const source = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
      style: { widthM: 3 },
      extensions: { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 4, backwardWidth: 4 } },
    });
    for (const band of ['main-forward', 'main-backward']) {
      const child = addFeature(project, 'primary', [{ x: 0, y: 5 }, { x: 50, y: 8 }, { x: 100, y: 5 }], {
        extensions: { smartPart: { runtime: 3, materialized: true, parent: source.id, role: 'main', band } },
      });
      child.style.widthM = 4;
    }
    assert.equal(roadWidthMeters(source, 3), 8);
    const snapshot=project.features.slice(1).map(f=>({id:f.id,nodes:[...f.nodes]}));
    applyRoadProfile(project, source, { ...roadProfile(source), mode });
    assert.deepEqual(project.features.slice(1).map(f=>({id:f.id,nodes:[...f.nodes]})),snapshot);
    assert.equal(source.extensions.smartRoad.mode, 'undivided');
    assert.equal(source.extensions.smartRoad.version, 2);
    assert.equal(source.extensions.smartRoad.enabled, true);
    assert.equal(source.nodes.length, 2);
    assert.equal(source.style.widthM, 8);
    assert.equal(propertyView(source).oneway, 'no');
  });

test('old secondary connector reads its physical width from the saved profile', () => {
  const project = createProject();
  const link = addFeature(project, 'secondary_link', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    style: {},
    extensions: { smartRoad: { enabled: true, mode: 'oneway', forwardWidth: 4, backwardWidth: 1.5 } },
  });
  assert.equal(link.style.widthM, undefined);
  assert.equal(roadWidthMeters(link, 3), 4);
  applyRoadProfile(project, link, { ...roadProfile(link), forwardWidth: 6 });
  assert.equal(link.style.widthM, 6);
  assert.equal(link.extensions.smartRoad, undefined);
});
