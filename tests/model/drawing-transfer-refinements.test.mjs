import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject, category, removeFeature } from '../../src/editor/model/model.js';
import { copyObjects, pasteObjects, transferObjects } from '../../src/editor/geometry/object-edit.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { roadWidth } from '../../src/editor/render/road-width.js';
import { arrowLayout, VectorTileCache } from '../../src/editor/render/tiles.js';
import { projectSettingFields } from '../../src/editor/ui/project-settings.js';
import { autoSimplifyTolerance, rememberAutoSimplifyTolerance, rememberSimplifyTolerance,
  settings, simplifyTolerance } from '../../src/editor/state/settings.js';
import { osmTagObject } from '../../src/editor/entities/tag-keys.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { detachRoadPart } from '../../src/smart-roads/model/detach-part.js';
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';
import { smartMemberPart, releaseSmartRoadForDeletedMember } from '../../src/smart-roads/model/smart-member.js';
import { toggleSmartRoad } from '../../src/smart-roads/model/profile.js';

globalThis.crypto ??= webcrypto;

const triangle = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 80 }];
const ordinary = { extensions: { smartRoad: { enabled: false } } };

for (const category of ['water', 'building', 'custom_polygon']) {
  test(`Alt ${category} to ramp uses remembered width in properties AND rendering`, () => {
    const p = createProject();
    p.defaults.trunk_link = { smartRoadEnabled: false, style: { widthM: 9 },
      properties: { lanes: 1, maxspeed: 35, oneway: '-1' } };
    const f = addFeature(p, category, triangle);
    transferObjects(p, [f], 'trunk_link', { preserveAttributes: true });
    assert.equal(f.style.widthM, 9, 'missing source width must use destination memory');
    assert.equal(resolvedStyle(p, f, 19).widthM, 9);
    assert.equal(roadWidth(p, f, 2), 9, 'screen width must agree with the inspector');
    assert.equal(propertyView(f).lanes, 1);
    assert.equal(propertyView(f).maxspeed, 35);
    assert.equal(propertyView(f).oneway, '-1');
    validateProject(p);
  });
}

for (const explicit of [false, true]) {
  test(`Alt metric road inherits existing width (${explicit ? 'explicit' : 'effective default'})`, () => {
    const p = createProject();
    p.defaults.trunk_link = { smartRoadEnabled: false, style: { widthM: 9 }, properties: { lanes: 1 } };
    const f = addFeature(p, 'primary', triangle.slice(0, 2), {
      ...ordinary, ...(explicit ? { style: { widthM: 18 } } : {}), properties: { lanes: 3 } });
    const before = explicit ? 18 : category('primary').widthM;
    assert.equal(resolvedStyle(p, f).widthM, before, 'renderer must receive the same default width as the inspector');
    transferObjects(p, [f], 'trunk_link', { preserveAttributes: true });
    assert.equal(resolvedStyle(p, f).widthM, before);
    assert.equal(propertyView(f).lanes, 3);
  });
}

test('fixed-pixel source cannot override the metric width of its destination', () => {
  const p = createProject(), f = addFeature(p, 'rail', triangle.slice(0, 2));
  p.defaults.trunk_link = { smartRoadEnabled: false, style: { widthM: 9 } };
  transferObjects(p, [f], 'trunk_link', { preserveAttributes: true });
  assert.equal(resolvedStyle(p, f, 19).widthM, 9);
  assert.equal(resolvedStyle(p, f, 19).widthPx, undefined);
  assert.equal(roadWidth(p, f, 2), 9);
});

test('smart-to-ordinary conversion takes the destination defaults and retains semantic metadata', () => {
  const p=createProject(), f=addFeature(p,'primary',triangle.slice(0,2),{
    name:'North Road',style:{widthM:18},properties:{lanes:3,oneway:'-1',maxspeed:70,ref:'A42'},level:2,structure:'bridge'});
  p.defaults.trunk_link={smartRoadEnabled:false,style:{widthM:7},properties:{lanes:1,oneway:'yes',maxspeed:30}};
  transferObjects(p,[f],'trunk_link',{preserveAttributes:true});
  assert.equal(f.extensions.smartRoad,undefined);
  assert.equal(f.style.widthM,7);
  assert.equal(propertyView(f).lanes,1);
  assert.equal(propertyView(f).oneway,'yes');
  assert.equal(propertyView(f).maxspeed,30);
  assert.equal(f.name,'North Road');
  assert.equal(propertyView(f).ref,'A42');
  assert.equal(f.level,1);
  assert.equal(f.structure,'ground');
});

test('cross-layer paste applies ordinary defaults only to the copy, preserving the original smart family', () => {
  const p = createProject();
  p.defaults.street = { style: { widthM: 7 }, properties: { lanes: 1 } };
  const source = addFeature(p, 'primary', triangle.slice(0,2), { name:'North Road', properties:{ ref:'A42' } });
  const members = connectSmartRoadCrossings(p, source);
  const [copy] = pasteObjects(p, copyObjects(p, [source.id]), { x: 0, y: 100 }, { target: 'street' });
  assert.ok(p.features.includes(source));
  assert.ok(members.every(id => p.features.some(f => f.id === id && smartMemberPart(f)?.parent === source.id)));
  assert.equal(p.features.length, members.length + 2);
  assert.equal(copy.extensions.smartRoad, undefined);
  assert.equal(copy.style.widthM, 7);
  assert.equal(propertyView(copy).lanes, 1);
  assert.equal(propertyView(copy).ref, 'A42');
  assert.equal(copy.name, source.name);
  validateProject(p);
});

test('ordinary-to-smart transfer uses target properties and saves normal independently editable members', () => {
  for (const paste of [false, true]) {
    const p = createProject();
    p.defaults.primary = { smartRoadEnabled: true, style: { widthM: 20 }, properties: { lanes: 4 } };
    const source = addFeature(p, 'street', triangle.slice(0,2), {
      name:'North Road', style:{widthM:5}, properties:{ref:'A42',lanes:2,oneway:'yes'},
    });
    const [smart] = paste
      ? pasteObjects(p, copyObjects(p, [source.id]), { x: 0, y: 100 }, { target: 'primary' })
      : transferObjects(p, [source], 'primary', { preserveAttributes: true });
    assert.equal(smart.extensions.smartRoad.version, 2);
    assert.equal(smart.style.widthM, 20);
    assert.equal(propertyView(smart).lanes, 4);
    assert.equal(propertyView(smart).oneway, 'no');
    assert.equal(propertyView(smart).ref, 'A42');
    assert.equal(smart.name, 'North Road');
    const members = p.features.filter(f => smartMemberPart(f)?.parent === smart.id);
    assert.deepEqual(members.map(f => smartMemberPart(f).band).sort(), ['backward', 'forward']);
    assert.ok(members.every(f => smartMemberPart(f).materialized));
    validateProject(p);
  }
});

test('checkbox conversion and drawing save the same road family and delete a member the same way', () => {
  const build = toggle => {
    const p = createProject(), id = 'primary';
    p.defaults[id] = toggle
      ? { smartRoadEnabled: false, style: { widthM: 10 } }
      : { smartRoadEnabled: true, style: { widthM: 20 } };
    const source = addFeature(p, id, triangle.slice(0,2));
    if (toggle) toggleSmartRoad(p, source, true);
    else connectSmartRoadCrossings(p, source);
    validateProject(p);
    return { p, source };
  };
  const savedFamily = ({p, source}) => {
    const ids = new Map([[source.id, 'source']]);
    const normalizeId = value => {
      if (!ids.has(value)) ids.set(value, 'id' + ids.size);
      return ids.get(value);
    };
    const canonical = value => JSON.parse(JSON.stringify(value).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, normalizeId));
    return canonical({ features:p.features, nodes:p.nodes });
  };
  const drawn = build(false), converted = build(true);
  assert.deepEqual(savedFamily(converted), savedFamily(drawn));
  for (const family of [drawn, converted]) {
    const member = family.p.features.find(f => smartMemberPart(f)?.band === 'forward');
    const sibling = family.p.features.find(f => smartMemberPart(f)?.band === 'backward');
    assert.ok(releaseSmartRoadForDeletedMember(family.p, member));
    removeFeature(family.p, member.id);
    assert.deepEqual(family.p.features, [sibling]);
    assert.ok(family.p.features.includes(sibling));
    assert.equal(smartMemberPart(sibling), null);
  }
});

test('classification tags change with the layer while descriptive properties survive', () => {
  const p=createProject(), road=addFeature(p,'primary',triangle.slice(0,2),ordinary);
  p.defaults.trunk_link={smartRoadEnabled:false};
  setProperty(road,'description','Keep this note');
  transferObjects(p,[road],'trunk_link',{preserveAttributes:true});
  assert.equal(propertyView(road).highway,'trunk_link');
  assert.equal(osmTagObject(road.tags).highway,'trunk_link');
  assert.equal(propertyView(road).description,'Keep this note');
  const area=addFeature(p,'water',triangle);
  transferObjects(p,[area],'trunk_link',{preserveAttributes:true});
  assert.equal(osmTagObject(area.tags).natural,undefined);
  assert.equal(osmTagObject(area.tags).highway,'trunk_link');
});
test('transferring a smart source updates the classification identity of its materialized mains',()=>{
  const p=createProject(),source=addFeature(p,'primary',triangle.slice(0,2)),scene=deriveSmartProject(p);
  const members=scene.features.filter(f=>f.extensions?.smartPart?.parent===source.id&&f.extensions.smartPart.role==='main').map(f=>detachRoadPart(p,scene,f));
  const childrenOf=new Map([[source.id,members.map(f=>f.id)]]),byId=new Map(p.features.map(f=>[f.id,f]));
  transferObjects(p,[source],'secondary',{preserveAttributes:true,childrenOf,lookup:id=>byId.get(id)});
  for(const child of members){assert.equal(child.category,'secondary');assert.equal(osmTagObject(child.tags).highway,'secondary');assert.equal(propertyView(child).highway,'secondary');}
});

for (const category of ['water', 'building', 'custom_polygon']) {
  test(`closed ${category} converts to a closed ring without duplicating the start node`, () => {
    const p = createProject(), f = addFeature(p, category, triangle);
    const ids = [...f.nodes], coordinates = structuredClone(p.nodes);
    transferObjects(p, [f], 'custom_line', { preserveAttributes: true });
    assert.deepEqual(f.nodes, [...ids, ids[0]]);
    assert.deepEqual(p.nodes, coordinates);
    assert.equal(f.geometry, 'line');
  });
}

test('open area boundary stays open when converted to a line', () => {
  const p = createProject(), f = addFeature(p, 'water', triangle, { openPath: true });
  const ids = [...f.nodes];
  transferObjects(p, [f], 'custom_line', { preserveAttributes: true });
  assert.deepEqual(f.nodes, ids);
});

for (const both of [false, true]) {
  test(`new smart road aligns the start ${both ? 'and end' : 'alone'} to snapped target paths`, () => {
    const p = createProject();
    const start = [{ x: -50, y: -100 }, { x: 50, y: 100 }];
    const end = [{ x: 200, y: -100 }, { x: 300, y: 100 }];
    const f = addFeature(p, 'primary', [{ x: 0, y: 0, targetPath: start },
      { x: 250, y: 0, ...(both ? { targetPath: end } : {}) }]);
    const scene = deriveSmartProject(p);
    const children = scene.features.filter(g => g.extensions?.smartPart?.parent === f.id && g.geometry === 'line');
    assert.ok(children.length >= 2);
    for (const child of children) {
      const a = scene.nodes[child.nodes[0]], b = scene.nodes[child.nodes.at(-1)];
      assert.ok(Math.abs(a.x - a.y / 2) < 1e-6, JSON.stringify(a));
      if (both) assert.ok(Math.abs(b.x - 250 - b.y / 2) < 1e-6, JSON.stringify(b));
    }
  });
}

test('direction arrows default to z17 and honor the project threshold in both directions', () => {
  const p = createProject(), f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 3000, y: 0 }],
    { ...ordinary, properties: { oneway: 'yes' } });
  const at = z => arrowLayout(p, f, 2 ** z / 156543.033928);
  assert.equal(settings(p).arrowMinZoom, 17);
  assert.equal(at(16.99).length, 0);
  assert.ok(at(17).length > 0);
  p.extensions.display.arrowMinZoom = 19;
  assert.equal(at(18.99).length, 0);
  assert.ok(at(19).length > 0);
  p.extensions.display.arrowMinZoom = 15;
  assert.ok(at(15).length > 0);
  const cache = new VectorTileCache(), scale = 2 ** 16 / 156543.033928,
    entry = cache.layout(p, 0, scale), viewport = {x:0,y:-100,w:3000,h:200};
  for (const view of [undefined, viewport]) {
    assert.ok(cache.query(entry,view).marks.some(m=>m.kind==='arrow'));
    p.extensions.display.arrowMinZoom = 19;
    assert.equal(cache.query(entry,view).marks.some(m=>m.kind==='arrow'),false);
    p.extensions.display.arrowMinZoom = 15;
    assert.ok(cache.query(entry,view).marks.some(m=>m.kind==='arrow'));
  }
  assert.ok(projectSettingFields(p).some(f => f.id === 'arrowMinZoom'));
});

test('project settings do not expose or override style-owned legacy appearance controls', () => {
  const p = createProject(), obsolete = ['roadZoomOffset', 'bridgeMinZoom', 'railSimplifyZoom',
    'labelSpacingPx', 'arrowSpacingPx', 'roadEdgePx'];
  const fields = new Set(projectSettingFields(p).map(f => f.id));
  for (const key of obsolete) assert.equal(fields.has(key), false, key);
  for (const key of ['lodEnabled','labelCollision']) assert.equal(fields.has(key), false, key);
  assert.equal(simplifyTolerance(p), 0.2);
  const before = settings(p);
  for (const key of obsolete) p.extensions.display[key] = 20;
  for (const key of obsolete) assert.equal(settings(p)[key], before[key], key + ' legacy override must be inactive');
});

test('manual and automatic simplification each remember an independent tolerance', () => {
  const p = createProject();
  assert.equal(simplifyTolerance(p), 0.2);
  assert.equal(autoSimplifyTolerance(p), 0.2);

  // A project from before the split may have a very large shared tolerance.
  p.extensions.display.simplifyTolerance = 8749.8;
  const legacy = JSON.parse(JSON.stringify(p));
  validateProject(legacy);
  assert.equal(simplifyTolerance(legacy), 8749.8);
  assert.equal(autoSimplifyTolerance(legacy), 0.2);

  assert.equal(rememberAutoSimplifyTolerance(legacy, 0.35), true);
  assert.equal(simplifyTolerance(legacy), 8749.8);
  assert.equal(rememberSimplifyTolerance(legacy, 0.6), true);
  const reopened = JSON.parse(JSON.stringify(legacy));
  validateProject(reopened);
  assert.equal(simplifyTolerance(reopened), 0.6);
  assert.equal(autoSimplifyTolerance(reopened), 0.35);

  reopened.extensions.display.autoSimplifyTolerance = 'invalid';
  const repaired = [];
  validateProject(reopened, { tolerant: true, onRepair: key => repaired.push(key) });
  assert.deepEqual(repaired, ['autoSimplifyTolerance']);
  assert.equal(simplifyTolerance(reopened), 0.6);
  assert.equal(autoSimplifyTolerance(reopened), 0.2);
});
