import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { drivingSide, rememberDrivingSide } from '../../src/editor/model/driving-side.js';
import { propertyView, setProperty } from '../../src/editor/model/properties.js';
import { changeRoadDrivingSide as switchSide, changeGlobalDrivingSide as switchGlobal } from '../../src/smart-roads/model/driving-side.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { detachRoadPart, markDetachedPartOverride } from '../../src/smart-roads/model/detach-part.js';
import { syncDetachedRoadParts, applyRoadProfile, roadProfile } from '../../src/smart-roads/model/profile.js';
import { reverseSmartMember } from '../../src/smart-roads/model/member-reflow.js';
import { appendContinuation } from '../../src/smart-roads/model/continuation.js';
import { connectorPreview, addRoundabout } from '../../src/editor/geometry/road-connections.js';
import { crossSection } from '../../src/smart-roads/geometry/cross-section.js';
import { arrowLayout } from '../../src/editor/render/tiles.js';
import { drawing } from '../../src/editor/render/render.js';
import { roadDrawingPreview } from '../../src/smart-roads/ui/drawing-preview.js';
import { createSideRoads } from '../../src/editor/geometry/side-roads.js';
import { copyObjects, pasteObjects } from '../../src/editor/geometry/object-edit.js';
globalThis.crypto ??= webcrypto;

const flip=value=>value==='yes'?'-1':value==='-1'?'yes':value;
const points=(p,f)=>f.nodes.map(id=>({id,...p.nodes[id]}));
const snapshot=(p,members)=>members.map(f=>({id:f.id,nodes:points(p,f),oneway:propertyView(f).oneway}));
function fixture(side='right',materialized=true,asymmetric=false){
  const p=createProject();p.extensions.display.drivingSide=side;
  const f=addFeature(p,'primary',[{x:0,y:0},{x:300,y:0},{x:600,y:0}]);
  Object.assign(f.extensions.smartRoad,{forwardWidth:asymmetric?8:10,backwardWidth:asymmetric?12:10,sideLeft:true,sideRight:true,cycleLeft:true,cycleRight:true});
  const scene=deriveSmartProject(p),members=materialized?scene.features.filter(c=>c.extensions?.smartPart?.parent===f.id&&c.geometry==='line').map(c=>detachRoadPart(p,scene,c)):[];
  return{p,f,members};
}
for(const side of ['left','right'])test(`new road preview uses remembered ${side} traffic side rather than the opposite global side`,()=>{
  const p=createProject();p.extensions.display.drivingSide=side==='left'?'right':'left';rememberDrivingSide(p,side);
  const route=[{x:0,y:100},{x:1000,y:100}],preview=roadDrawingPreview(p,'primary',route,null,2);
  const f=addFeature(p,'primary',route);assert.equal(drivingSide(p,f),side);
  const actual=drawing(p,{scale:2,layoutScale:2,references:false,labels:true,background:false});
  const marks=svg=>[...svg.matchAll(/data-direction="[^"]+"[^>]*transform="([^"]+)"/g)].map(m=>m[1]).sort();
  assert.ok(marks(actual).length);assert.deepEqual(marks(preview),marks(actual));
});
for(const side of ['left','right'])for(const asymmetric of [false,true])test(`generated strips keep their geometry when traffic changes from ${side} asymmetric=${asymmetric}`,()=>{
  const{p,f}=fixture(side,false,asymmetric),scene=deriveSmartProject(p);
  const collect=s=>s.features.filter(c=>c.extensions?.smartPart?.parent===f.id&&c.geometry==='line').map(c=>({points:c.nodes.map(id=>s.nodes[id]),width:c.style.widthM,direction:c.properties.oneway})).sort((a,b)=>a.points[0].y-b.points[0].y);
  const before=collect(scene);switchSide(p,f,side==='left'?'right':'left');
  assert.deepEqual(collect(deriveSmartProject(p)),before.map(c=>({...c,direction:flip(c.direction)})));
});
for(const side of ['left','right'])for(const asymmetric of [false,true])test(`smart materialized traffic side changes flow but preserves physical identity ${side} asymmetric=${asymmetric}`,()=>{
  const{p,f,members}=fixture(side,true,asymmetric),edited=members[0];p.nodes[edited.nodes[1]].y+=20;
  const before=snapshot(p,members);switchSide(p,f,side==='left'?'right':'left');
  for(const old of before){const child=members.find(c=>c.id===old.id);assert.deepEqual(points(p,child),old.nodes);assert.equal(propertyView(child).oneway,flip(old.oneway));}
  const rendered=deriveSmartProject(p).features.filter(c=>c.extensions?.smartPart?.parent===f.id&&c.geometry==='line');
  assert.equal(rendered.length,members.length,'no coincident generated sibling');
  switchSide(p,f,side);assert.deepEqual(snapshot(p,members),before,'round trip has no history of geometric edits');
});
for(const side of ['left','right'])test(`global ${side} affects inherited members but keeps object override and ordinary one-way direction`,()=>{
  const{p,f,members}=fixture(side==='left'?'right':'left'),before=snapshot(p,members);
  const explicit=addFeature(p,'secondary',[{x:0,y:200},{x:600,y:200}],{properties:{driving_side:drivingSide(p)}}),oldBands=crossSection(p,explicit,20);
  const ordinary=addFeature(p,'street',[{x:0,y:300},{x:600,y:300}],{properties:{oneway:'yes'}});
  switchGlobal(p,side);for(let i=0;i<members.length;i++)assert.equal(propertyView(members[i]).oneway,flip(before[i].oneway));
  assert.deepEqual(crossSection(p,explicit,20),oldBands);assert.equal(propertyView(ordinary).oneway,'yes');assert.equal(drivingSide(p,f),side);
});
test('reversed member direction remains relative to its own node order when parent changes traffic side',()=>{
  const{p,f,members}=fixture();const child=members[0];child.nodes.reverse();reverseSmartMember(child);syncDetachedRoadParts(p,f);const before=snapshot(p,[child])[0];
  switchSide(p,f,'left');assert.equal(propertyView(child).oneway,flip(before.oneway));assert.deepEqual(points(p,child),before.nodes);
  applyRoadProfile(p,f,{...roadProfile(f),medianWidth:4});assert.equal(propertyView(child).oneway,flip(before.oneway));
});
test('manual direction override survives a traffic-side change and subsequent profile edits',()=>{
  const{p,f,members}=fixture(),child=members[0];setProperty(child,'oneway','-1');markDetachedPartOverride(child,'direction');
  switchSide(p,f,'left');applyRoadProfile(p,f,{...roadProfile(f),medianWidth:4});assert.equal(propertyView(child).oneway,'-1');
});
test('deleted bands and range overrides stay on the same physical side after changing traffic side',()=>{
  const{p,f}=fixture('right',false);f.extensions.detachedBands=['forward'];
  f.extensions.smartRoadRemovedMembers=[{band:'forward',from:.2,to:.3}];
  f.extensions.smartRoadPartOverrides=[{band:'backward',from:.4,to:.6,color:'#112233'}];
  const old=deriveSmartProject(p),before=old.features.filter(c=>c.extensions?.smartPart?.parent===f.id).map(c=>({points:c.nodes.map(id=>old.nodes[id]),color:c.style.color,width:c.style.widthM}));
  switchSide(p,f,'left');const scene=deriveSmartProject(p),after=scene.features.filter(c=>c.extensions?.smartPart?.parent===f.id).map(c=>({points:c.nodes.map(id=>scene.nodes[id]),color:c.style.color,width:c.style.widthM}));
  const sort=a=>a.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));assert.deepEqual(sort(after),sort(before));
});
test('traffic side, manual geometry and continuation survive file round trip',()=>{
  const{p,f,members}=fixture();p.nodes[members[0].nodes[1]].y+=30;switchSide(p,f,'left');
  const before=snapshot(p,members);appendContinuation(p,f,[p.nodes[f.nodes.at(-1)],{x:800,y:0}]);
  for(const old of before)for(const q of old.nodes)assert.deepEqual(p.nodes[q.id],{x:q.x,y:q.y});
  const restored=validateProject(JSON.parse(JSON.stringify(p))),parent=restored.features.find(g=>g.id===f.id);
  assert.equal(drivingSide(restored,parent),'left');
  for(const old of before){const child=restored.features.find(g=>g.id===old.id);assert.equal(propertyView(child).oneway,old.oneway);assert.ok(child.nodes.length>old.nodes.length);}
});
test('opening a legacy file whose traffic side changed without updating its members repairs flow without moving nodes',()=>{
  const{p,f,members}=fixture();p.nodes[members[0].nodes[1]].y+=25;const before=snapshot(p,members);
  setProperty(f,'driving_side','left'); // State saved by the old broken property handler.
  const restored=validateProject(JSON.parse(JSON.stringify(p)));
  for(const old of before){const child=restored.features.find(g=>g.id===old.id);assert.equal(propertyView(child).oneway,flip(old.oneway));assert.deepEqual(points(restored,child),old.nodes);}
  const parent=restored.features.find(g=>g.id===f.id);switchSide(restored,parent,'right');
  for(const old of before)assert.equal(propertyView(restored.features.find(g=>g.id===old.id)).oneway,old.oneway);
});
for(const side of ['left','right'])test(`ordinary channelization inherits global ${side} and respects per-object override`,()=>{
  const p=createProject();p.extensions.display.drivingSide=side;
  const roads=[addFeature(p,'street',[{x:-100,y:0},{x:100,y:0}],{properties:{oneway:'yes'}}),addFeature(p,'street',[{x:0,y:-100},{x:0,y:100}],{properties:{oneway:'yes'}})];
  const preview=connectorPreview(p,roads,null,null,{radius:12});assert.ok(preview.length>0);assert.ok(preview.every(c=>side==='left'?c.turn<0:c.turn>0));
  for(const f of roads)setProperty(f,'driving_side',side==='left'?'right':'left');
  assert.ok(connectorPreview(p,roads,null,null,{radius:12}).every(c=>side==='left'?c.turn>0:c.turn<0));
});
for(const side of ['left','right'])test(`ordinary roundabout circulates correctly for ${side} traffic`,()=>{
  const p=createProject();p.extensions.display.drivingSide=side;
  const f=addRoundabout(p,{x:0,y:0},50,{category:'tertiary',width:8});const pts=f.nodes.map(id=>p.nodes[id]);
  const area=pts.slice(1).reduce((s,b,i)=>s+pts[i].x*b.y-b.x*pts[i].y,0)*(propertyView(f).oneway==='-1'?-1:1);
  assert.ok(side==='left'?area>0:area<0,'screen clockwise = left hand traffic');
});
test('ordinary two-way arrows inherit global side and one-way arrows keep their travel direction',()=>{
  const p=createProject(),f=addFeature(p,'street',[{x:0,y:100},{x:1000,y:100}],{style:{widthM:40},properties:{oneway:'no'}});
  p.extensions.display.drivingSide='right';const a=arrowLayout(p,f,2);p.extensions.display.drivingSide='left';const b=arrowLayout(p,f,2);
  assert.ok(a.length);assert.deepEqual(a.map(m=>({x:m.x,angle:m.angle})),b.map(m=>({x:m.x,angle:m.angle})));for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i].y+b[i].y-200)<1e-8);
  for(const direction of ['yes','-1']){
    // oneway 是 tag 字段，测试应通过公共写入入口模拟真实编辑；属性箭头渲染只读 tags。
    setProperty(f,'oneway',direction);p.extensions.display.drivingSide='right';const right=arrowLayout(p,f,2);
    p.extensions.display.drivingSide='left';assert.deepEqual(arrowLayout(p,f,2),right,'handedness cannot reverse an ordinary one-way road');
  }
});
for(const side of ['left','right'])test(`ordinary frontage paths inherit ${side} traffic and honor an object override`,()=>{
  const p=createProject();p.extensions.display.drivingSide=side;
  const main=addFeature(p,'street',[{x:0,y:0},{x:500,y:0}],{properties:{oneway:'no'},style:{widthM:20}});
  for(const value of [side,side==='left'?'right':'left']){
    setProperty(main,'driving_side',value);
    const made=createSideRoads(p,main,{side:'both',width:6});
    for(const child of made){const y=p.nodes[child.nodes[0]].y;assert.equal(propertyView(child).oneway,(y>0)===(value==='right')?'yes':'-1');assert.equal(propertyView(child).driving_side,value);}
  }
});
test('reapplying the same traffic side is idempotent and clearing an object override follows global',()=>{
  const{p,f}=fixture();switchSide(p,f,'left');const once=JSON.stringify(p);
  switchSide(p,f,'left');assert.equal(JSON.stringify(p),once);switchGlobal(p,'left');const twice=JSON.stringify(p);
  switchGlobal(p,'left');assert.equal(JSON.stringify(p),twice);switchSide(p,f,'');assert.equal(drivingSide(p,f),'left');
  switchGlobal(p,'right');assert.equal(drivingSide(p,f),'right');
  assert.throws(()=>switchGlobal(p,'invalid'));assert.throws(()=>switchSide(p,f,'invalid'));
});
test('changing a pasted smart family cannot alter the original family traffic or geometry',()=>{
  const{p,f,members}=fixture();switchSide(p,f,'left');const before=snapshot(p,members);
  const copies=pasteObjects(p,copyObjects(p,[f.id,...members.map(g=>g.id)]),{x:0,y:200});
  const parent=copies.find(g=>g.extensions?.smartRoad?.enabled),children=copies.filter(g=>g.extensions?.smartPart?.parent===parent.id),copyBefore=snapshot(p,children);
  switchSide(p,parent,'right');assert.deepEqual(snapshot(p,members),before);
  for(const old of copyBefore){const child=children.find(c=>c.id===old.id);assert.equal(propertyView(child).oneway,flip(old.oneway));assert.deepEqual(points(p,child),old.nodes);}
});
