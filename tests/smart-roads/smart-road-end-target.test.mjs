import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { appendContinuation } from "../../src/smart-roads/model/continuation.js";
import { continuationPreviewProject } from "../../src/smart-roads/ui/drawing-preview.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { moveNodes } from "../../src/editor/geometry/node-edit.js";
import { snapTargetPath, endpointIntersection } from "../../src/smart-roads/geometry/end-target.js";
import { moveObjects, transformObjects } from "../../src/editor/geometry/object-edit.js";
import { prepareAffineSelection, applyAffineSelection } from "../../src/editor/geometry/affine-selection.js";
import { connectSmartRoadCrossings } from '../../src/smart-roads/model/smart-topology.js';
import { expectedMemberPath, reflowSmartRoadMembers } from '../../src/smart-roads/model/member-reflow.js';
import { nearestOnPoints, measure } from '../../src/editor/geometry/line-math.js';
import { propertyView, reverseDirection } from '../../src/editor/model/properties.js';
import { reverseSmartMember } from '../../src/smart-roads/model/member-reflow.js';
import { captureGeneratedMemberNodes } from '../../src/smart-roads/model/manual-sections.js';
import { commitSnap } from '../../src/editor/geometry/geometry.js';
import { bindSmartMemberEndpoint } from '../../src/smart-roads/model/member-attachments.js';
globalThis.crypto ??= webcrypto;

for (const mode of ['legacy', 'saved', 'existing vertex'])
test(`${mode} snapped side-road endpoint follows a reflow without freezing the smart member`, () => {
  const project = createProject();
  const axis = addFeature(project, 'primary', [0, 100, 200, 300].map(x => ({ x, y: 50 })));
  connectSmartRoadCrossings(project, axis);
  const member = project.features.find(feature => feature.extensions?.smartPart?.parent === axis.id);
  const y = project.nodes[member.nodes[0]].y;
  const x = mode === 'existing vertex' ? 100 : 150;
  const snapped = commitSnap(project, { kind: 'segment', targetId: member.id, x, y },
    { geometry: 'line', category: 'street', level: 0, structure: 'ground' });
  const branch = addFeature(project, 'street', [{ x, y: y + 40 }, snapped], {
    extensions: { smartRoad: { enabled: false } },
  });
  if (mode !== 'legacy')
    bindSmartMemberEndpoint(project, branch, branch.nodes.at(-1), snapped.smartMemberAttachment);
  connectSmartRoadCrossings(project, branch);
  const saved = validateProject(JSON.parse(JSON.stringify(project)));
  const [savedAxis, savedMember, savedBranch] = [axis, member, branch].map(original =>
    saved.features.find(feature => feature.id === original.id));
  const endpointId = savedBranch.nodes.at(-1), other = { ...saved.nodes[savedBranch.nodes[0]] };
  saved.nodes[savedAxis.nodes[1]].y -= 12;
  const changed = reflowSmartRoadMembers(saved, savedAxis);

  const expected = expectedMemberPath(saved, savedAxis, savedMember.extensions.smartPart);
  assert.ok(savedMember.nodes.every(id => nearestOnPoints(expected, saved.nodes[id]).d < 1e-6));
  const endpoint = saved.nodes[endpointId];
  assert.ok(Math.abs(endpoint.y - y) > 1);
  assert.ok(savedMember.nodes.some(id => id !== endpointId &&
    Math.hypot(saved.nodes[id].x - endpoint.x, saved.nodes[id].y - endpoint.y) < 1e-6));
  assert.ok(changed.includes(savedBranch.id));
  assert.deepEqual(saved.nodes[savedBranch.nodes[0]], other);

  // A deliberate later move of the branch's endpoint releases the connection.
  endpoint.y += 10;
  const detached = { ...endpoint };
  saved.nodes[savedAxis.nodes[1]].y -= 6;
  reflowSmartRoadMembers(saved, savedAxis);
  assert.deepEqual(saved.nodes[endpointId], detached);
});

for (const reason of ['different height', 'edited member'])
test(`legacy endpoint recovery leaves a ${reason} alone`, () => {
  const project = createProject();
  const axis = addFeature(project, 'primary', [0, 100, 200].map(x => ({ x, y: 50 })));
  connectSmartRoadCrossings(project, axis);
  const member = project.features.find(feature => feature.extensions?.smartPart?.parent === axis.id);
  const y = project.nodes[member.nodes[0]].y;
  const snapped = commitSnap(project, { kind: 'segment', targetId: member.id, x: 150, y },
    { geometry: 'line', category: 'street', level: 0, structure: 'ground' });
  if (reason === 'edited member') {
    project.nodes[snapped.smartMemberAttachment.node].y += 3;
    snapped.y += 3;
  }
  const branch = addFeature(project, 'street', [{ x: 150, y: y + 40 }, snapped], {
    level: reason === 'different height' ? 1 : 0,
    extensions: { smartRoad: { enabled: false } },
  });
  project.nodes[axis.nodes[1]].y -= 12;
  reflowSmartRoadMembers(project, axis);
  const endpoint = project.nodes[branch.nodes.at(-1)];
  assert.equal(endpoint.y, snapped.y);
  assert.equal(project.nodes[snapped.smartMemberAttachment.node].generatedBy, undefined);
});

for (const atStart of [false,true]) for (const shallow of [false,true]) for (const reversed of [false,true])
test(`continuing away from an attached endpoint releases only its automatic terminal alignment: start=${atStart}, shallow=${shallow}, reversed=${reversed}`,()=>{
 const p=createProject(),x=atStart?0:200;
 const road=addFeature(p,'street',[{x:x-(shallow?800:50),y:-100},{x:x+(shallow?800:50),y:100}],{extensions:{smartRoad:{enabled:false}}});
 const targetPath=road.nodes.map(id=>({...p.nodes[id]}));
 const attached={x,y:0,targetPath,targetId:road.id};
 const f=addFeature(p,'primary',atStart?[attached,{x:200,y:0}]:[{x:0,y:0},attached]);
 connectSmartRoadCrossings(p,f);
 const children=p.features.filter(g=>g.extensions?.smartPart?.parent===f.id);
 if(reversed)for(const child of children){reverseDirection(child);reverseSmartMember(child);}
 const sourceBefore=f.nodes.map(id=>({id,...p.nodes[id]}));
 const targetBefore=road.nodes.map(id=>({id,...p.nodes[id]}));
 const points=[{x,y:0},{x:x+(atStart?-120:120),y:30},{x:x+(atStart?-240:240),y:60}];
 const preview=continuationPreviewProject(p,f,f.category,points,atStart);
 appendContinuation(p,f,points,atStart);
 for(const scene of [p,preview])for(const child of scene.features.filter(g=>g.extensions?.smartPart?.parent===f.id)){
   const expected=expectedMemberPath(scene,scene.features.find(g=>g.id===f.id),child.extensions.smartPart);
   let station=-1;
   for(const id of child.nodes){
     const q=scene.nodes[id],hit=nearestOnPoints(expected,q);
     assert.ok(hit&&hit.d<1e-6,'released auto attachment must not leave a kink or spur: '+JSON.stringify({q,distance:hit?.d}));
     assert.ok(hit.fraction>=station-1e-8,'released auto attachment must not leave a reversed segment');station=hit.fraction;
   }
   assert.ok(Math.abs(measure(child.nodes.map(id=>scene.nodes[id])).length-measure(expected).length)<1e-6);
 }
 assert.deepEqual(road.nodes.map(id=>({id,...p.nodes[id]})),targetBefore,'the actual target road must not move');
 for(const q of sourceBefore)assert.deepEqual(p.nodes[q.id],{x:q.x,y:q.y},'existing design vertices must not move');
 connectSmartRoadCrossings(p,f);
 const scene=deriveSmartProject(p);
 for(const child of children){
   const expected=expectedMemberPath(p,f,child.extensions.smartPart);
   for(const id of child.nodes)assert.ok(nearestOnPoints(expected,p.nodes[id]).d<1e-6,'topology must retain the corrected geometry');
   assert.ok(scene.features.some(g=>g.id===child.id),'the existing member identity remains bound');
 }
 const saved=JSON.parse(JSON.stringify(p));validateProject(saved);
 const restored=saved.features.find(g=>g.id===f.id);
 reflowSmartRoadMembers(saved,restored);
 for(const child of children){
   const other=saved.features.find(g=>g.id===child.id);
   assert.equal(other.extensions.smartPart.parent,f.id);
   assert.ok(Math.abs(measure(other.nodes.map(id=>saved.nodes[id])).length-measure(expectedMemberPath(saved,restored,other.extensions.smartPart)).length)<1e-6,
     'save/reopen and a subsequent reflow must not resurrect the released terminal spur');
 }
});

for(const atStart of [false,true])test(`continuing an attached endpoint preserves a manually edited member and the opposite attachment: start=${atStart}`,()=>{
 const p=createProject();
 const a=addFeature(p,'street',[{x:-50,y:-100},{x:50,y:100}],{extensions:{smartRoad:{enabled:false}}});
 const b=addFeature(p,'street',[{x:150,y:-100},{x:250,y:100}],{extensions:{smartRoad:{enabled:false}}});
 const f=addFeature(p,'primary',[{x:0,y:0,targetPath:a.nodes.map(id=>p.nodes[id]),targetId:a.id},{x:200,y:0,targetPath:b.nodes.map(id=>p.nodes[id]),targetId:b.id}]);
 connectSmartRoadCrossings(p,f);
 const child=p.features.find(g=>g.extensions?.smartPart?.parent===f.id);
 const end=child.nodes[atStart?0:child.nodes.length-1];
 moveNodes(p,child,[end],{x:4,y:3});
 const old=child.nodes.map(id=>({id,...p.nodes[id]}));
 const opposite=f.extensions.smartEndTargets[atStart?'end':'start'];
 const points=[{...p.nodes[f.nodes[atStart?0:f.nodes.length-1]]},{x:atStart?-120:320,y:30}];
 const preview=continuationPreviewProject(p,f,f.category,points,atStart);
 appendContinuation(p,f,points,atStart);
 for(const q of old)assert.deepEqual(p.nodes[q.id],{x:q.x,y:q.y},'a real member edit is not an automatic attachment');
 assert.deepEqual(f.extensions.smartEndTargets[atStart?'end':'start'],opposite);
 assert.equal(f.extensions.smartEndTargets[atStart?'start':'end'],undefined);
 const paths=(scene)=>scene.features.find(g=>g.id===child.id).nodes.map(id=>scene.nodes[id]);
 assert.deepEqual(paths(p),paths(preview));
});

test('continuation preview resolves a target edited after the attachment was recorded',()=>{
 const p=createProject(),target=addFeature(p,'street',[{x:150,y:-100},{x:250,y:100}],{extensions:{smartRoad:{enabled:false}}});
 const f=addFeature(p,'primary',[{x:0,y:0},{x:200,y:0,targetPath:target.nodes.map(id=>({...p.nodes[id]})),targetId:target.id}]);
 connectSmartRoadCrossings(p,f);
 // Rotate the foreign road about the contact while keeping the design
 // endpoint on it. The persisted path snapshot is now intentionally stale.
 p.nodes[target.nodes[0]].x=100;p.nodes[target.nodes.at(-1)].x=300;
 reflowSmartRoadMembers(p,f);
 const points=[{x:200,y:0},{x:320,y:80}];
 const preview=continuationPreviewProject(p,f,f.category,points,false);
 appendContinuation(p,f,points);
 for(const child of p.features.filter(g=>g.extensions?.smartPart?.parent===f.id)){
   const other=preview.features.find(g=>g.id===child.id);
   assert.deepEqual(other.nodes.map(id=>preview.nodes[id]),child.nodes.map(id=>p.nodes[id]));
 }
});

test('releasing an automatic end copies shared coordinates and retains bridge/tunnel metadata',()=>{
 const p=createProject(),target=addFeature(p,'street',[{x:-600,y:-100},{x:1000,y:100}],{extensions:{smartRoad:{enabled:false}}});
 const f=addFeature(p,'primary',[{x:0,y:0},{x:200,y:0,targetPath:target.nodes.map(id=>p.nodes[id]),targetId:target.id}]);
 connectSmartRoadCrossings(p,f);
 const child=p.features.find(g=>g.extensions?.smartPart?.parent===f.id),old=child.nodes.at(-1),point={...p.nodes[old]};
 const other=addFeature(p,'street',[point,{x:point.x+40,y:point.y+80}],{extensions:{smartRoad:{enabled:false}}});
 other.nodes[0]=old;
 child.spans=[{id:'kept-bridge',kind:'bridge',level:1,from:child.nodes[0],to:old}];
 child.name='Keep member name';const style=structuredClone(child.style),properties=structuredClone(propertyView(child));
 appendContinuation(p,f,[{x:200,y:0},{x:320,y:30}]);
 assert.deepEqual(p.nodes[old],point,'a shared external road coordinate cannot move with the released member');
 assert.equal(other.nodes[0],old);
 assert.equal(child.spans[0].id,'kept-bridge');assert.equal(child.spans[0].kind,'bridge');assert.equal(child.spans[0].level,1);
 assert.ok(child.nodes.includes(child.spans[0].to));assert.notEqual(child.spans[0].to,old);
 assert.equal(child.name,'Keep member name');assert.deepEqual(child.style,style);assert.deepEqual(propertyView(child),properties);
 validateProject(p);
});

for(const capture of [false,true])test(`automatic crossings beyond the old target extension do not remain as a spur after continuation: captured=${capture}`,()=>{
 const p=createProject(),target=addFeature(p,'street',[{x:-600,y:-100},{x:1000,y:100}],{extensions:{smartRoad:{enabled:false}}});
 addFeature(p,'street',[{x:220,y:-80},{x:220,y:80}],{extensions:{smartRoad:{enabled:false}}});
 const f=addFeature(p,'primary',[{x:0,y:0},{x:200,y:0,targetPath:target.nodes.map(id=>p.nodes[id]),targetId:target.id}]);
 connectSmartRoadCrossings(p,f);
 assert.ok(p.features.filter(g=>g.extensions?.smartPart?.parent===f.id).some(g=>g.nodes.some(id=>p.nodes[id].generatedBy==='road-crossing')));
 if(capture)for(const child of p.features.filter(g=>g.extensions?.smartPart?.parent===f.id))
   captureGeneratedMemberNodes(p,child,child.nodes.filter(id=>p.nodes[id].generatedBy));
 appendContinuation(p,f,[{x:200,y:0},{x:320,y:30}]);
 connectSmartRoadCrossings(p,f);
 for(const child of p.features.filter(g=>g.extensions?.smartPart?.parent===f.id)){
   const expected=expectedMemberPath(p,f,child.extensions.smartPart);
   for(const id of child.nodes)assert.ok(nearestOnPoints(expected,p.nodes[id]).d<1e-6);
 }
 validateProject(p);
});
test('stored smart endpoint alignment moves and transforms when its real target is selected too',()=>{
 const p=createProject(),path=[{x:200,y:-100},{x:300,y:100}],target=addFeature(p,'street',path,{extensions:{smartRoad:{enabled:false}}}),f=addFeature(p,'primary',[{x:0,y:0},{x:250,y:0,targetPath:path,targetId:target.id}]);
 const memberPoints=()=>{const scene=deriveSmartProject(p);return scene.features.filter(g=>g.extensions?.smartPart?.parent===f.id&&g.geometry==='line').map(g=>scene.nodes[g.nodes.at(-1)]);};
 const before=memberPoints();moveObjects(p,[f.id,target.id],{x:30,y:40});
 memberPoints().forEach((q,i)=>{assert.ok(Math.abs(q.x-before[i].x-30)<1e-7);assert.ok(Math.abs(q.y-before[i].y-40)<1e-7);});
 transformObjects(p,[f.id,target.id],{center:{x:0,y:0},rotation:90});
 assert.deepEqual(f.extensions.smartEndTargets.end.path.map(q=>[Math.round(q.x),Math.round(q.y)]),[[60,230],[-140,330]]);
 const prepared=prepareAffineSelection(p,[f.id,target.id]);
 applyAffineSelection(prepared,{x:0,y:0,width:100,height:100},{x:10,y:20,width:100,height:100});
 assert.deepEqual(f.extensions.smartEndTargets.end.path.map(q=>[Math.round(q.x),Math.round(q.y)]),[[70,250],[-130,350]]);
});
test('supported layers default smart on, with one metre median and frontage gap; explicit off is retained',()=>{
 const p=createProject(),f=addFeature(p,'primary',[{x:0,y:0},{x:100,y:0}]);
 assert.equal(f.extensions.smartRoad?.enabled,true);
 assert.equal(f.extensions.smartRoad.medianWidth,1);assert.equal(f.extensions.smartRoad.sideGap,1);
 p.defaults.primary={smartRoadEnabled:false};assert.equal(addFeature(p,'primary',[{x:0,y:10},{x:100,y:10}]).extensions.smartRoad,undefined);
});
test('edited saved members, side paths and smart-derived targets use the same endpoint intersection',()=>{
 const p=createProject();
 const targetSource=addFeature(p,'secondary',[{x:200,y:-100},{x:300,y:100}]);
 const targetScene=deriveSmartProject(p),targetChild=targetScene.features.find(g=>g.extensions?.smartPart?.parent===targetSource.id);
 const targetPath=snapTargetPath(targetScene,{targetId:targetChild.id});
 const source=addFeature(p,'primary',[{x:0,y:0},{x:80,y:0},{x:150,y:0}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:7,backwardWidth:7,medianWidth:1,sideLeft:true,sideRight:true,sideGap:1,sideWidth:4}}});
 const scene=deriveSmartProject(p);
 for(const g of scene.features.filter(g=>g.extensions?.smartPart?.parent===source.id&&g.geometry==='line'))detachRoadPart(p,scene,g);
 const children=p.features.filter(g=>g.extensions?.smartPart?.parent===source.id);
 moveNodes(p,children[0],[children[0].nodes[1]],{x:0,y:10});
 const old=Object.fromEntries(children.flatMap(g=>g.nodes.map(id=>[id,structuredClone(p.nodes[id])])));
 const center=endpointIntersection({x:150,y:0},{x:250,y:0},targetPath);
 const points=[{x:150,y:0},{...center,targetPath}];
 const preview=continuationPreviewProject(p,source,source.category,points,false);
 appendContinuation(p,source,points);
 for(const [id,q]of Object.entries(old))assert.deepEqual(p.nodes[id],q);
 for(const child of children){
   const a=p.nodes[child.nodes.at(-2)],b=p.nodes[child.nodes.at(-1)];
   assert.ok(Math.abs(a.y-b.y)<1e-6,'new final segment remains parallel to the centerline');
   assert.deepEqual(b,endpointIntersection(a,b,targetPath));
   const other=preview.features.find(g=>g.id===child.id);assert.deepEqual(other.nodes.map(id=>preview.nodes[id]),child.nodes.map(id=>p.nodes[id]));
 }
});
test('parallel and disjoint target segments leave the final endpoint alone',()=>{
 assert.equal(endpointIntersection({x:0,y:0},{x:10,y:0},[{x:5,y:1},{x:9,y:1}]),null);
 assert.equal(endpointIntersection({x:0,y:0},{x:10,y:0},[{x:5,y:1},{x:5,y:4}]),null);
});
const target=[{x:200,y:-100},{x:300,y:100}];
const onTarget=q=>Math.abs(q.x-250-q.y/2)<1e-6;
test('all derived endpoints intersect the target while retaining their final line direction',()=>{
 const p=createProject(),f=addFeature(p,'primary',[{x:0,y:0},{x:250,y:0,targetPath:target}]);
 const scene=deriveSmartProject(p),children=scene.features.filter(g=>g.extensions?.smartPart?.parent===f.id&&g.geometry==='line');
 assert.ok(children.length>=2);
 for(const g of children){const a=scene.nodes[g.nodes.at(-2)],b=scene.nodes[g.nodes.at(-1)];assert.ok(onTarget(b),JSON.stringify(b));assert.ok(Math.abs(a.y-b.y)<1e-6);}
});
for(const atStart of [false,true])test(`continued endpoints and preview share target geometry atStart=${atStart}`,()=>{
 const p=createProject(),f=addFeature(p,'primary',[{x:0,y:0},{x:100,y:0}]);
 assert.ok(f.extensions.smartRoad?.enabled);
 const before=structuredClone(p.nodes),points=atStart?[{x:0,y:0},{x:-250,y:0,targetPath:target.map(q=>({x:-q.x,y:q.y}))}]:[{x:100,y:0},{x:250,y:0,targetPath:target}];
 const preview=continuationPreviewProject(p,f,f.category,points,atStart);
 appendContinuation(p,f,points,atStart);
 for(const [id,q]of Object.entries(before))assert.deepEqual(p.nodes[id],q);
 for(const project of [p,preview]){const scene=deriveSmartProject(project);for(const g of scene.features.filter(g=>g.extensions?.smartPart?.parent===f.id&&g.geometry==='line')){const q=scene.nodes[g.nodes[atStart?0:g.nodes.length-1]];assert.ok(onTarget(atStart?{x:-q.x,y:q.y}:q),JSON.stringify(q));}}
});
