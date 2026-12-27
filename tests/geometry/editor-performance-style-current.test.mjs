import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { FillClient } from '../../src/editor/fill/client.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { shortcutSettingFields } from '../../src/editor/ui/project-settings.js';
import { COMMAND_SHORTCUTS } from '../../src/editor/input/command-shortcuts.js';
import { displayedRoadPixels, ROAD_WIDTH_PRESETS } from '../../src/editor/render/road-width-presets.js';
import { svgSolidColor } from '../../src/editor/import/svg-color.js';
import { clip, area, offset, simpleGeometry, polygon, contains } from '../../src/editor/fill/geometry.js';
import { createSeededRandom, preparePack, compiledTemplateMetrics, restoreTemplateMetrics, sourceTemplateStatus } from '../../src/building/src/ofmp-generator.mjs';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { repairLandContacts } from '../../src/editor/fill/land-normalization.js';
import { compiledSourceIdentities, restoreSourceIdentities, expandedSourceExclusions } from '../../src/building/src/source-identities.mjs';

const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const ring=(...args)=>box(...args).map(([x,y])=>({x,y}));
const template=size=>({ring_dm:box(0,0,size*10,size*10),buildings:[{tags:{building:'house'},ring_dm:box(size*2,size*2,size*4,size*4)}]});

test('a land hole sharing an outer edge becomes a real open notch without adding land',()=>{
  const ordinary=[[box(0,0,100,100),box(20,20,20,20)]];
  assert.equal(repairLandContacts(ordinary),ordinary);
  const touching=[[box(0,0,100,100),box(0,20,20,20)]],fixed=repairLandContacts(touching);
  assert.equal(fixed.length,1);assert.equal(fixed[0].length,1);
  assert.equal(area(fixed),9600);assert.equal(area(clip.xor(fixed,touching)),0);
});

test('cancelled hover cannot discard the warmed generator or its immutable preview selection',async t=>{
  const workers=[],previous=globalThis.Worker;
  globalThis.Worker=class {
    constructor(){this.messages=[];workers.push(this);}
    postMessage(message){this.messages.push(message);}
    terminate(){this.terminated=true;}
    reply(result){this.onmessage({data:{id:this.messages.at(-1).id,result}});}
  };
  t.after(()=>{if(previous===undefined)delete globalThis.Worker;else globalThis.Worker=previous;});
  const client=new FillClient(),project=createProject();
  client.prepareStyle(project,1,{style:'china'});
  assert.equal(workers[0].messages[0].snapshot,undefined,'warming a style must not copy the full map');
  workers[0].reply({ready:true});
  const preview=client.request(project,1,{mode:'building',previewOnly:true,point:{x:20,y:20}});
  workers[1].reply({selectionToken:'frozen',selectionPlan:{point:{x:20,y:20},plan:{target:{rings:[ring(0,0,100,100)]}}}});
  await preview;
  const pending=client.request(project,1,{mode:'building',previewOnly:true,point:{x:200,y:20}});
  const cancelled=assert.rejects(pending,/关闭/);client.cancelPreview();await cancelled;
  assert.equal(workers[1].terminated,true);assert.ok(!workers[0].terminated);
  const generated=client.request(project,1,{mode:'building',point:{x:20,y:20},selectionToken:'frozen'});
  assert.ok(workers[0].messages.at(-1).selectionPlan);
  assert.ok(workers[0].messages.at(-1).snapshot,'the warmed worker still needs its first real map snapshot');
  workers[0].reply({buildings:[]});await generated;client.close();
  assert.equal(workers[0].terminated,true);
});

test('a transferred preview survives a different calculator snapshot without shrinking its target',async()=>{
  const p=createProject();p.extent={width:500,height:500};
  for(const [id,points]of [['n',ring(100,100,100,100).slice(0,2)],['e',[{x:200,y:100},{x:200,y:200}]],['s',[{x:200,y:200},{x:100,y:200}]],['w',[{x:100,y:200},{x:100,y:100}]]])
    addFeature(p,'street',points,{id,style:{widthM:4},extensions:{smartRoad:{enabled:false}}});
  const options={buildingMode:'block',style:'japan',ignoreLowRoads:false,excludeLand:false},snapshot=fillSnapshot(p);
  const preview=await executeFill({snapshot,revision:'frozen-geometry',mode:'building',point:{x:150,y:150},options,previewOnly:true});
  const plan=structuredClone(preview.selectionPlan),pack=preparePack({templates:[template(100),template(50)],styleFamily:'japan'});
  const result=await executeFill({snapshot:structuredClone(snapshot),revision:'frozen-geometry',mode:'building',point:{x:150,y:150},options,selectionPlan:plan,seed:'frozen'}, {loadPack:async()=>pack});
  assert.deepEqual(result.rings,preview.rings);assert.equal(result.area,preview.area);assert.ok(result.buildings.length>0);
});

test('compiled source eligibility has exactly the same valid templates and immutable metrics',()=>{
  const raw={templates:[template(50),template(100),{ring_dm:box(0,0,100,100),buildings:[]}]};
  const prepared=compiledTemplateMetrics(structuredClone(raw)),restored=structuredClone(raw);
  assert.equal(restoreTemplateMetrics(restored,structuredClone(prepared)),true);
  for(let i=0;i<raw.templates.length;i++)assert.deepEqual(sourceTemplateStatus(restored,i),sourceTemplateStatus(raw,i));
  assert.deepEqual(compiledTemplateMetrics(restored),prepared);
  restoreSourceIdentities(restored,compiledSourceIdentities(raw));
  assert.deepEqual(expandedSourceExclusions(restored,[0,1,2]),expandedSourceExclusions(raw,[0,1,2]));
});

test('append-only fill history retains exact undo, redo, holes and unrelated geometry',()=>{
  const p=createProject(),codec=new HistoryCodec();
  const line=addFeature(p,'custom_line',Array.from({length:3200},(_,i)=>({x:i,y:Math.sin(i/10)})));
  line.style={color:'#112233'};
  const before=codec.capture(p),original=JSON.parse(JSON.stringify(p));
  const feature=addFeature(p,'building',ring(10,10,20,30).slice(0,-1));
  const added=codec.capture(p,{appendOnly:true}),after=JSON.parse(JSON.stringify(p));
  const plain=value=>JSON.parse(JSON.stringify(value));
  assert.deepEqual(codec.restore(before).nodes,original.nodes);assert.deepEqual(plain(codec.restore(before).features),original.features);
  assert.deepEqual(codec.restore(added).nodes,after.nodes);assert.deepEqual(plain(codec.restore(added).features),after.features);
  p.features=p.features.filter(f=>f!==feature);for(const id of feature.nodes)delete p.nodes[id];
  const removed=codec.capture(p,{appendOnly:true});
  assert.deepEqual(plain(codec.restore(removed).features),plain(p.features),'a deletion must fall back to a complete capture');
});

test('appending generated polygons reuses unchanged physical roads with an identical full snapshot',()=>{
  const p=createProject(),client=new FillClient();
  addFeature(p,'street',[{x:0,y:40},{x:100,y:40}]);addFeature(p,'street',[{x:40,y:0},{x:40,y:40}]);
  client.snapshotCache={project:p,version:p.id+':1:2:',snapshot:fillSnapshot(p,1,2)};
  const f=addFeature(p,'building',ring(10,70,12,20).slice(0,-1));
  assert.equal(client.reuseAfterAppend(p,1,2,2,[f.id]),true);
  assert.deepEqual(client.snapshotCache.snapshot,fillSnapshot(p,2,2));
  const road=addFeature(p,'street',[{x:70,y:0},{x:70,y:100}]);
  assert.equal(client.reuseAfterAppend(p,2,3,2,[road.id]),false);
});

test('road width presets are continuous and affect only the screen conversion',()=>{
  for(const [preset]of ROAD_WIDTH_PRESETS) {
    let previous=0;
    for(let i=0;i<240;i++) {
      const scale=2**(-14+i/12),px=displayedRoadPixels(10,scale,1.8,preset,3);
      assert.ok(Number.isFinite(px)&&px>0,preset);
      assert.ok(px>=previous-1e-12,preset+' decreased while zooming in');previous=px;
    }
  }
  assert.equal(displayedRoadPixels(10,.01,1.8,'metric'),.1);
  assert.equal(displayedRoadPixels(100,20,1.8,'fixed',3),3);
  for(const scale of [.001,.01,.03,.1,1,5]) {
    const expected=Math.max(10*scale,1.8,scale<.03?10*.03*(scale/.03)**.7:10*scale);
    assert.equal(displayedRoadPixels(10,scale,1.8,'cartographic'),expected);
  }
});

test('shortcut sections cover all commands once and do not offer the drawing alias twice',()=>{
  const fields=shortcutSettingFields(createProject()),keys=fields.filter(f=>f.id?.startsWith('key_')).map(f=>f.id.slice(4));
  const hidden=new Set(['chooseLayer','fit','tabEngineering','tabFill','deleteNode',...Array.from({length:9},(_,index)=>`engineeringCandidate${index+1}`)]);
  assert.equal(keys.length,new Set(keys).size);assert.ok(!keys.includes('continue'));
  for(const key of Object.keys(COMMAND_SHORTCUTS).filter(key=>!hidden.has(key)))assert.ok(keys.includes(key),key);
  for(const key of hidden)assert.ok(!keys.includes(key),`${key} is intentionally omitted from shortcut settings`);
  assert.equal(fields[0].heading,'文件与项目');
  assert.ok(!fields.some(f=>f.id==='key_split'),'removed path splitting has no shortcut entry');
});

test('SVG text colors and large source lettering remain valid on reopen and planet import',()=>{
  assert.equal(svgSolidColor('rgb(255, 128, 0)'),'#ff8000');
  assert.equal(svgSolidColor('rgba(100% 0% 0% / .4)'),'#ff0000');
  assert.equal(svgSolidColor('url("file:///C:/18169/2026/texture.svg#g")'),'#778899');
  const p=createProject();
  const f=addFeature(p,'svg_text',[{x:20,y:30}],{name:'大号 SVG 文字',style:{color:'rgb(255, 255, 255)'},label:{sizePx:84},extensions:{svgSource:{refId:'svg',key:'text'}}});
  validateProject(p);assert.equal(f.style.color,'#ffffff');assert.equal(f.label.sizePx,84);
});

test('flat clipping retains PolyTree hole ownership for nested islands and randomized overlapping rectangles',()=>{
  const C=globalThis.ClipperLib,random=createSeededRandom('hole-ownership'),origin=[-100,200];
  const paths=geometry=>geometry.flatMap(poly=>poly.map((ring,i)=>{const path=ring.map(([x,y])=>({X:Math.round((x-origin[0])*1000),Y:Math.round((y-origin[1])*1000)}));if(C.Clipper.Orientation(path)!==(i===0))path.reverse();return path;}));
  const oracle=(a,b,name)=>{
    const engine=new C.Clipper(),tree=new C.PolyTree();engine.AddPaths(paths(a),C.PolyType.ptSubject,true);engine.AddPaths(paths(b),C.PolyType.ptClip,true);
    engine.Execute(C.ClipType[name],tree,C.PolyFillType.pftNonZero,C.PolyFillType.pftNonZero);
    const convert=r=>{const points=r.map(p=>[p.X/1000+origin[0],p.Y/1000+origin[1]]);return [...points,points[0]];};
    return C.JS.PolyTreeToExPolygons(tree).map(p=>[convert(p.outer),...p.holes.map(convert)]);
  };
  for(let i=0;i<80;i++) {
    const a=[[box(-100,200,200,150),box(-50,240,40,40)],[box(-43,247,10,10)]],b=Array.from({length:8},()=>[box(-100+random()*180,200+random()*130,5+random()*70,5+random()*60)]);
    for(const [op,type]of [['union','ctUnion'],['difference','ctDifference'],['intersection','ctIntersection'],['xor','ctXor']]) {
      const actual=clip[op](a,b),expected=oracle(a,b,type);
      assert.ok(Math.abs(area(actual)-area(expected))<.005,op+' changed area');
      assert.equal(actual.length,expected.length,op+' changed components');
      assert.equal(actual.reduce((n,p)=>n+p.length-1,0),expected.reduce((n,p)=>n+p.length-1,0),op+' changed holes');
    }
  }
  const nested=[[box(0,0,100,100),box(10,10,80,80)],[box(20,20,60,60),box(30,30,40,40)]];
  const simple=simpleGeometry(nested);assert.equal(simple.length,2);assert.equal(simple.reduce((s,p)=>s+p.length-1,0),2);
  assert.ok(offset(nested,-2,{angular:true}).length>0);
});
