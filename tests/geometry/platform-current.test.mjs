import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, syncPlatforms, movePlatformEnd } from '../../src/editor/model/platforms.js';
import { PLATFORM_DEFAULTS, platformPick, platformPlan, platformWidth, eulerShift, transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { alignmentPoint, wrapAngle, validateAlignment } from '../../src/editor/geometry/alignment/alignment.js';
import { drawing } from '../../src/editor/render/render.js';
import { pathPose, measuredPath } from '../../src/editor/geometry/alignment/turnout.js';
import { selfIntersects } from '../../src/editor/geometry/engineering-connector.js';
const fixture = (ys = [0, 5], ends = [1000, 1000]) => {
  const p = createProject();
  ys.forEach((y, i) => addFeature(p, 'rail', [{ x: 0, y }, { x: ends[i] || 1000, y }]));
  return p;
};
const plan = (p, q, options = {}, final = true) => {
  const rails = platformRails(p), mode = options.mode || 'island';
  return platformPlan(rails, platformPick(rails, q, mode), { ...PLATFORM_DEFAULTS[mode], ...options }, { final });
};
const close = (a,b,eps=1e-4) => assert.ok(Math.abs(a-b)<eps, `${a} != ${b}`);

test('Euler station shifts retain exact zero end curvature and heading', () => {
  for (const sign of [-1,1]) {
    const a = eulerShift(160, sign*5), last = a.pieces.at(-1), end = alignmentPoint(last,last.length);
    close(end.x,160); close(end.y,sign*5); close(end.angle,0); close(last.k1,0);
    for(let i=1;i<a.pieces.length;i++) {
      const prev=a.pieces[i-1],at=alignmentPoint(prev,prev.length),next=a.pieces[i];
      close(at.x,next.x);close(at.y,next.y);close(wrapAngle(at.angle-next.heading),0);close(prev.k1,next.k0);
    }
  }
});
test('island platforms widen adjacent tracks and propagate an entire same-grade corridor', () => {
  const p=fixture([-5,0,5,10,15]),r=plan(p,{x:500,y:2.5});
  assert.equal(r.changes.length,5);
  assert.ok(Math.min(...r.width)>=10 && Math.max(...r.width)<10.3);
  for(const change of r.changes)for(let i=1;i<change.alignment.pieces.length;i++){
    const prev=change.alignment.pieces[i-1],next=change.alignment.pieces[i],end=alignmentPoint(prev,prev.length);
    close(end.x,next.x);close(end.y,next.y);close(wrapAngle(end.angle-next.heading),0);close(prev.k1,next.k0);
  }
  const f=applyPlatformPlan(p,r);
  assert.equal(f.category,'platform_area');
  assert.equal(validateProject(structuredClone(p)).features.length,6);
});
test('two locked tracks retain their geometry and fill a gap wider than the set platform width', () => {
  const p=fixture([0,15]);for(const f of p.features)f.extensions.platformLocked=true;
  const before=JSON.stringify(p.nodes),r=plan(p,{x:450,y:7});
  assert.equal(r.changes.length,0);close(Math.min(...r.width),11.6);close(Math.max(...r.width),11.6);
  applyPlatformPlan(p,r);
  const original=JSON.parse(before);for(const [id,q]of Object.entries(original))assert.deepEqual(p.nodes[id],q);
});
test('a side platform follows one railway without invoking station track layout', () => {
  const p = fixture([0, 5, 10]), initial = plan(p, { x: 600, y: 2.5 });
  applyPlatformPlan(p, initial);
  const rails = platformRails(p), before = JSON.stringify(p.features.filter(f => f.category === 'rail').map(f => f.nodes.map(id => p.nodes[id])));
  const host = rails[0], q = pathPose(host.path, 180), pick = platformPick(rails, q, 'side');
  assert.ok(pick && !pick.second);
  const preview = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.side, length: 220 });
  assert.ok(preview?.points?.length >= 4);
  assert.deepEqual(preview.changes, []);
  applyPlatformPlan(p, preview);
  assert.equal(JSON.stringify(p.features.filter(f => f.category === 'rail').map(f => f.nodes.map(id => p.nodes[id]))), before);
});
test('platform simplification retains both ends and the space between the tracks after regeneration', () => {
  const p = fixture([0, 15]);
  const raw = plan(p, { x: 450, y: 7 });
  const compact = plan(p, { x: 450, y: 7 }, { simplifyTolerance: 0.2 });
  assert.ok(raw.points.length > compact.points.length);
  assert.equal(compact.points.length, 4);
  assert.deepEqual(compact.center, raw.center);
  const platform = applyPlatformPlan(p, compact);
  const saved = platform.nodes.map((id) => ({ ...p.nodes[id] }));
  syncPlatforms(p, { force: true });
  assert.deepEqual(platform.nodes.map((id) => p.nodes[id]), saved);
});
test('one locked track moves only the opposite side, and another height is unaffected', () => {
  const p=fixture([0,5,9]);p.features[0].extensions.platformLocked=true;p.features[2].level=1;
  const r=plan(p,{x:500,y:2});assert.deepEqual(r.changes.map(c=>c.id),[p.features[1].id]);
});
test('side and island lengths stop at the shorter adjoining rail endpoint', () => {
  const p=fixture([0,14],[1000,520]);for(const f of p.features)f.extensions.platformLocked=true;
  const island=plan(p,{x:500,y:6},{length:200});
  assert.ok(Math.max(...island.points.map(q=>q.x))<=520.0001);
  const side=plan(p,{x:990,y:-6},{mode:'side',length:160});
  assert.ok(Math.max(...side.points.map(q=>q.x))<=1000.0001);
});
test('island picking is local, adjacent, and independent of reversed node direction', () => {
  const p=fixture([0,5,10,15]);p.features[1].nodes.reverse();
  const rails=platformRails(p),pick=platformPick(rails,{x:500,y:7});
  assert.deepEqual(new Set([pick.first.id,pick.second.id]),new Set([p.features[1].id,p.features[2].id]));
  assert.ok(plan(p,{x:500,y:7}));
});
test('a railway carrying turnout metadata remains a valid platform host', () => {
  const p = fixture([0, 8]);
  const turnoutRail = p.features[0];
  turnoutRail.extensions.railwayTurnout = { radius: 350, sources: [p.features[1].id] };
  const rails = platformRails(p);
  const pick = platformPick(rails, { x: 500, y: 0 }, 'side', 65);
  assert.equal(pick?.first.id, turnoutRail.id, 'pick the rail directly under the pointer instead of its nearby parallel neighbor');
  const preview = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.side, length: 120 }, null, rails);
  assert.ok(preview?.points?.length >= 4, preview?.blocked || 'platform preview should be generated from the selected turnout rail');
  assert.equal(preview.request.tracks[0], turnoutRail.id);
});
test('fish-belly platforms have a broad middle and narrower ends', () => {
  const p=fixture(),r=plan(p,{x:500,y:2.5},{shape:'belly',length:300});
  assert.ok(r.width[0]<7);assert.ok(r.width.at(-1)<7);assert.ok(Math.max(...r.width)>11.8);
  assert.ok(Math.abs(r.width[0]-r.width.at(-1))<0.15);
});
test('fish-belly throats are substantially shorter at equal length and maximum width', () => {
  const p=fixture();
  const straight=plan(p,{x:500,y:2.5},{width:12,length:300});
  const belly=plan(p,{x:500,y:2.5},{shape:'belly',minWidth:6,maxWidth:12,length:300});
  assert.ok(belly.changes[0].warp.approach < straight.changes[0].warp.approach*0.8);
});
test('fish-belly narrowing and throat remain continuous through the platform ends',()=>{
  const p=fixture(),r=plan(p,{x:500,y:2.5},{shape:'belly',minWidth:6,maxWidth:12,length:300});
  for(const c of r.changes){
    const w=c.warp;
    for(const x of [w.start,w.end]){
      const arc=w.bow.pieces.find(p=>p.x<x-1&&alignmentPoint(p,p.length).x>x+1);
      assert.ok(arc,'No independent curve starts or reverses curvature at a platform end');
      assert.ok(Math.abs(arc.k0)>1e-6);
    }
    for(let i=1;i<w.bow.pieces.length;i++){
      const before=w.bow.pieces[i-1],after=w.bow.pieces[i],at=alignmentPoint(before,before.length);
      close(at.x,after.x);close(at.y,after.y);close(wrapAngle(at.angle-after.heading),0);close(before.k1,after.k0);
    }
  }
});

test('equal-width length and offset control the actual broad part rather than labels alone',()=>{
  const options={...PLATFORM_DEFAULTS.island,shape:'belly',length:300,bodyLength:100,bodyShift:30};
  for(const x of [130,160,200,230])close(platformWidth(options,x/300),12,.015);
  assert.ok(platformWidth(options,90/300)<11.7);
  assert.ok(platformWidth(options,260/300)<11.7);
  const p=fixture(),value=plan(p,{x:500,y:2.5},options);
  const widthAt=x=>value.width[Math.round((x-350)/300*(value.width.length-1))];
  assert.ok(widthAt(510)>11.9);assert.ok(widthAt(450)<11.8);
});

test('a fish-belly terminal keeps the full width on the terminal side in both drawing directions',()=>{
  for(const reversed of[false,true])for(const mode of['side','island']){
    const p=fixture();if(reversed)for(const f of p.features)f.nodes.reverse();
    const value=plan(p,{x:945,y:mode==='island'?2.5:-3},{mode,shape:'belly',length:260,bodyLength:70});
    const terminal=reversed?value.width[0]:value.width.at(-1),other=reversed?value.width.at(-1):value.width[0];
    const maximum=PLATFORM_DEFAULTS[mode].maxWidth;
    close(terminal,maximum,mode==='island'?.2:.015);assert.ok(other<maximum-1);
    assert.equal(reversed?value.options.terminalStart:value.options.terminalEnd,true);
    assert.ok(value.points.every(q=>q.x<=1000.02));
  }
});

test('one ending rail keeps the platform end broad while the continuing rail rejoins outside it',()=>{
  const p=fixture([0,5],[1000,700]),value=plan(p,{x:650,y:2.5},{shape:'belly',length:240});
  assert.equal(value.options.terminalEnd,true);
  assert.ok(value.width.at(-1)>11.8);
  assert.ok(value.points.every(q=>q.x<700.02));
  const continuing=value.changes.find(c=>c.id===p.features[0].id),last=continuing.points.at(-1);
  close(last.x,1000,.02);close(last.y,0,.02);
});

test('resizing a side platform recomputes its terminal end and keeps equal-width distance in metres',()=>{
  const p=fixture(),value=plan(p,{x:940,y:-3},{mode:'side',shape:'belly',length:260,bodyLength:60});
  const f=applyPlatformPlan(p,value);movePlatformEnd(p,f,1,{x:920,y:-3});
  const d=f.extensions.railwayPlatform,n=d.center.length,left=p.nodes[f.nodes[n-1]],right=p.nodes[f.nodes[n]];
  close(Math.hypot(left.x-right.x,left.y-right.y),PLATFORM_DEFAULTS.side.minWidth,.03);
});
test('an invaded platform adapts through serialization and construction-line endpoint editing', () => {
  const p=fixture([0,16]),f=applyPlatformPlan(p,plan(p,{x:500,y:8}));
  const first=f.extensions.railwayPlatform.center[0].y;
  for(const rail of p.features.filter(f=>f.category==='rail'))for(const id of rail.nodes)p.nodes[id].y+=4;
  assert.equal(syncPlatforms(p),true);close(f.extensions.railwayPlatform.center[0].y,first+4);
  const loaded=validateProject(structuredClone(p)),platform=loaded.features.find(item=>item.id===f.id);
  assert.equal(syncPlatforms(loaded),false);
  platform.extensions.platformLocked=true;
  const old=platform.extensions.railwayPlatform.start;
  movePlatformEnd(loaded,platform,0,{x:470,y:4});
  assert.ok(platform.extensions.railwayPlatform.start>old);
  assert.equal(platform.extensions.platformLocked,true);
});
test('a locked platform stays in place while its host rails move', () => {
  const p=fixture([0,16]),f=applyPlatformPlan(p,plan(p,{x:500,y:8}));f.extensions.platformLocked=true;
  const before=f.nodes.map(id=>({...p.nodes[id]}));
  for(const rail of p.features.filter(f=>f.category==='rail'))for(const id of rail.nodes)p.nodes[id].y+=10;
  syncPlatforms(p);assert.deepEqual(f.nodes.map(id=>p.nodes[id]),before);
});
test('rail edit mode paints the railway geometry above buildings and below its labels', () => {
  const p=fixture();p.features[0].name='站场';
  const building=addFeature(p,'building',[{x:200,y:-20},{x:800,y:-20},{x:800,y:20},{x:200,y:20}]);
  const markup=drawing(p,{scale:4,railwayEditing:true});
  assert.ok(markup.indexOf(`data-id="${building.id}"`)<markup.indexOf(`data-railway-lock="${p.features[0].id}"`));
  assert.match(markup,/#269b70/);
});
test('sixteen platforms are constructed by spreading and locking a parallel bank without track collisions or growing sample history',()=>{
  const p=fixture(Array.from({length:32},(_,i)=>i*4.8)),ids=p.features.map(f=>f.id);
  for(let i=0;i<16;i++){
    const rs=platformRails(p),a=rs.find(r=>r.id===ids[i*2]),b=rs.find(r=>r.id===ids[i*2+1]);
    const ha=transverseHit(a.path,{x:500,y:0,angle:0},2000),hb=transverseHit(b.path,ha,2000);
    const value=platformPlan(rs,platformPick(rs,{x:500,y:(ha.y+hb.y)/2}),{...PLATFORM_DEFAULTS.island,width:12,length:300},{final:true});
    assert.deepEqual(new Set([value.pick.first.id,value.pick.second.id]),new Set([a.id,b.id]));
    assert.ok(Math.min(...value.width)>11.8);
    applyPlatformPlan(p,value);a.feature.extensions.platformLocked=b.feature.extensions.platformLocked=true;
  }
  const rails=platformRails(p);assert.ok(Object.keys(p.nodes).length<7000);
  for(let x=0;x<=1000;x+=20){
    const ys=ids.map(id=>transverseHit(rails.find(r=>r.id===id).path,{x,y:0,angle:0},2000)?.y);
    for(let i=1;i<ys.length;i++)assert.ok(ys[i]-ys[i-1]>4.25,`${x} ${i}: ${ys[i]-ys[i-1]}`);
  }
});
test('curved hosts receive continuous true curves and retain platform clearance',()=>{
  const p=createProject();
  for(const r of [900,905])addFeature(p,'rail',Array.from({length:61},(_,i)=>({x:1200+r*Math.sin(i*.01),y:1200-r*Math.cos(i*.01)})));
  const rs=platformRails(p),q={x:1200+902.5*Math.sin(.3),y:1200-902.5*Math.cos(.3)};
  const value=platformPlan(rs,platformPick(rs,q),{...PLATFORM_DEFAULTS.island,width:9,length:180},{final:true});
  assert.ok(value);assert.ok(Math.min(...value.width)>8.6);
  for(const c of value.changes)assert.equal(validateAlignment(c.alignment,c.alignment.options),true);
  applyPlatformPlan(p,value);assert.equal(validateProject(structuredClone(p)).features.length,3);
});
test('connected turnout branches move with a displaced shared station node',()=>{
  const p=createProject(),a=addFeature(p,'rail',[{x:0,y:0},{x:500,y:0},{x:1000,y:0}]);
  addFeature(p,'rail',[{x:0,y:5},{x:1000,y:5}]);
  const branch=addFeature(p,'rail',[{id:a.nodes[1],...p.nodes[a.nodes[1]]},{x:620,y:-30}],{
    extensions:{railwayTurnout:{radius:350,sources:[a.id]}}});
  const shared=a.nodes[1],before={...p.nodes[shared]},value=plan(p,{x:500,y:2.5},{length:250});
  applyPlatformPlan(p,value);
  assert.ok(a.nodes.includes(shared));assert.ok(branch.nodes.includes(shared));
  assert.ok(Math.abs(p.nodes[shared].y-before.y)>1);
  assert.ok(branch.extensions.railwayTurnout.pieces.length>0);
});
test('platform height follows the local railway section instead of the feature default',()=>{
  const p=fixture();
  for(const f of p.features){f.spans=[{from:f.nodes[0],to:f.nodes[1],level:2,kind:'bridge'}];f.extensions.platformLocked=true;}
  const f=applyPlatformPlan(p,plan(p,{x:500,y:2.5}));
  assert.equal(f.level,2);assert.equal(f.structure,'bridge');
});
test('curved fish-belly platforms stop at rail terminals in either direction with either side locked',()=>{
  for(const radius of [1000,3000])for(const terminal of[false,true])for(const locked of['none','inner','outer'])for(const reversed of[false,true]){
    const p=createProject();
    for(let i=0;i<4;i++){
      const r=radius+i*4.8,ps=Array.from({length:81},(_,j)=>{const a=(j/80-.5)*Math.min(1.2,1100/radius);
        return{x:900+r*Math.sin(a),y:350+r*(1-Math.cos(a))+i*4.8};});
      const f=addFeature(p,'rail',reversed?ps.reverse():ps);
      if(locked==='inner'&&i===1||locked==='outer'&&i===2)f.extensions.platformLocked=true;
    }
    const rs=platformRails(p),pose=pathPose(rs[1].path,rs[1].path.length*(terminal?.92:.5)),other=transverseHit(rs[2].path,pose);
    const q={x:(pose.x+other.x)/2,y:(pose.y+other.y)/2};
    const options={...PLATFORM_DEFAULTS.island,shape:'belly',length:300,minWidth:6,maxWidth:12};
    const value=previewPlatformPlan(p,platformPick(rs,q),options);
    const context=`R${radius} ${terminal} ${locked} ${reversed}`;
    assert.ok(value?.points,context+' '+value?.blocked);
    assert.equal(selfIntersects([...value.points,value.points[0]]),false,context);
    assert.ok(Math.min(...value.width)>=options.minWidth,context);
    if(terminal){
      assert.ok(value.options.terminalStart||value.options.terminalEnd,context+' terminal detection');
      const edge=value.options.terminalStart?value.width[0]:value.width.at(-1);
      const otherEdge=value.options.terminalStart?value.width.at(-1):value.width[0];
      assert.ok(edge>=otherEdge,context+' terminal must remain at least as broad as the through end');
    }
    const changed=value.changes.find(c=>c.id===value.pick.first.id),path=changed?measuredPath(changed.points):value.pick.first.path;
    assert.ok(value.stationRange.end<=path.length+1e-5,context);
    for(const c of value.changes)assert.equal(validateAlignment(c.alignment,c.alignment.options),true,context);
    const f=applyPlatformPlan(p,value),surface=f.nodes.map(id=>p.nodes[id]),half=surface.length/2;
    assert.ok(f.extensions.railwayPlatform.center.length>5,context);
    assert.equal(selfIntersects([...surface,surface[0]]),false,context+' final surface');
    const widths=surface.slice(0,half).map((q,i)=>Math.hypot(q.x-surface.at(-1-i).x,q.y-surface.at(-1-i).y));
    assert.ok(Math.min(...widths)>=options.minWidth,context+' final minimum width '+Math.min(...widths));
    assert.deepEqual(surface,value.points,context+' exact preview');
  }
});
