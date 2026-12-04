import test from'node:test';import assert from'node:assert/strict';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{createProject,addFeature}from'../../src/editor/model/model.js';import{propertyView}from'../../src/editor/model/properties.js';import{deriveSmartProject,setRoadPreview}from'../../src/smart-roads/model/derived-project.js';import{detachRoadPart}from'../../src/smart-roads/model/detach-part.js';import{connectPaths}from'../../src/editor/geometry/connect-paths.js';import{roadProfile,applyRoadProfile}from'../../src/smart-roads/model/profile.js';import{smartMemberParts}from'../../src/smart-roads/model/smart-member.js';import{reverseDirection}from'../../src/editor/model/properties.js';
for(const ordinary of [false,true])for(const reversed of [false,true])for(const update of [{medianWidth:0},{medianWidth:9},{medianWidth:20},{sideLeft:true,sideWidth:4},{medianGreen:true},{enabled:false}])test(`merged-member preview agrees with commit ordinary=${ordinary} reverse=${reversed} update=${JSON.stringify(update)}`,()=>{
  const p=createProject(),parents=[0,200].map(x=>addFeature(p,'primary',[{x,y:100},{x:x+200,y:100}],{extensions:{smartRoad:{enabled:true,version:2,mode:'divided',forwardWidth:8,backwardWidth:8,medianWidth:3}}}));
  const members=parents.map(parent=>{const s=deriveSmartProject(p);const f=s.features.find(f=>f.extensions?.smartPart?.parent===parent.id&&f.extensions.smartPart.band==='forward');return detachRoadPart(p,s,f);});
  if(ordinary){members[0]=addFeature(p,'street',[{x:-100,y:p.nodes[members[1].nodes[0]].y},{...p.nodes[members[1].nodes[0]]}],{extensions:{smartRoad:{enabled:false}}});}
  connectPaths(p,members[0],members[1],members[0].nodes.at(-1),members[1].nodes[0]);
  const joined=members[0];if(reversed)reverseDirection(joined);
  const before=JSON.stringify(p),changed=parents[1],profile={...roadProfile(changed),forwardWidth:12,...update};
  setRoadPreview(p,changed.id,profile);const preview=deriveSmartProject(p,700);assert.equal(JSON.stringify(p),before,'preview mutated saved project');
  const expected=structuredClone(p),parent=expected.features.find(f=>f.id===changed.id);applyRoadProfile(expected,parent,profile);
  const get=(s)=>{const f=s.features.find(f=>f.id===joined.id);if(!f)return null;return{nodes:f.nodes.map(id=>s.nodes[id]),style:f.style,properties:propertyView(f),parts:smartMemberParts(f).map(p=>({parent:p.parent,band:p.band,offset:p.offset}))};};
  assert.deepEqual(get(preview),get(deriveSmartProject(expected,701)));setRoadPreview(p,changed.id,null);assert.equal(JSON.stringify(p),before);assert.deepEqual(get(deriveSmartProject(p,702)),get(deriveSmartProject(structuredClone(p),703)));
});
