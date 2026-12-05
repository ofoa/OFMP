import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleEngineeringRoute } from '../../src/editor/geometry/engineering-route.js';

const line = (id, x) => ({ id, type: 'line', a: {x,y:0}, b: {x:x+10,y:0} });
const connector = (id, from, to, points) => ({ id, type:'spiral', from:from.id, to:to.id,
  contacts:[{point:points[0],parameter:10},{point:points.at(-1),parameter:0}], points });
const a=line('a',0), b=line('b',20), c=line('c',40);
const ab=connector('ab',a,b,[a.b,b.a]), bc=connector('bc',b,c,[b.b,c.a]);

test('two selected references automatically include unselected intermediate references and connectors',()=>{
  const result=assembleEngineeringRoute([a,b,c,ab,bc],['a','c']);
  assert.deepEqual(result.issues,[]);
  assert.ok(result.guideIds.includes('b'));
  assert.ok(result.guideIds.includes('ab') && result.guideIds.includes('bc'));
  assert.deepEqual(result.points[0],a.a);
  assert.deepEqual(result.points.at(-1),c.b);
});
test('shortest search compares complete geometry instead of the number of connectors',()=>{
  const detour=connector('detour',a,c,[a.b,{x:15,y:0},{x:15,y:50},{x:35,y:50},{x:35,y:0},c.a]);
  const result=assembleEngineeringRoute([a,b,c,ab,bc,detour],['a','c']);
  assert.ok(result.guideIds.includes('bc'));
  assert.ok(!result.guideIds.includes('detour'));
});
test('an unrelated selected reference is skipped while the largest connected selection is retained',()=>{
  const unrelated=line('unrelated',1000);
  const result=assembleEngineeringRoute([a,b,c,ab,bc,unrelated],['unrelated','a','c']);
  assert.deepEqual(result.skippedIds,['unrelated']);
  assert.ok(result.guideIds.includes('a') && result.guideIds.includes('c'));
});
test('the legacy route mask handles selections spanning more than 32 references', () => {
  const disconnected = Array.from({ length: 33 }, (_, index) => line(`unused-${index}`, 1000 + index * 30));
  const guides = [...disconnected, a, b, c, ab, bc];
  const selected = [...disconnected.map(guide => guide.id), a.id, c.id];
  const expected = assembleEngineeringRoute(guides, selected);
  const nativeBigInt = globalThis.BigInt;
  try {
    globalThis.BigInt = undefined;
    const actual = assembleEngineeringRoute(guides, selected);
    assert.deepEqual(actual, expected);
    assert.deepEqual(actual.skippedIds, disconnected.map(guide => guide.id));
  } finally {
    globalThis.BigInt = nativeBigInt;
  }
});
test('single circle picks the shortest tangent arc through the selected position',()=>{
  const circle={id:'circle',type:'circle',center:{x:0,y:0},radius:50};
  const left={id:'left',type:'line',a:{x:50,y:-50},b:{x:50,y:-20}};
  const right={id:'right',type:'line',a:{x:-20,y:50},b:{x:-50,y:50}};
  const first=connector('first',left,circle,[{x:50,y:-20},{x:50,y:0}]);
  first.contacts[1].parameter=0;
  const last=connector('last',circle,right,[{x:0,y:50},{x:-20,y:50}]);
  last.contacts[0].parameter=Math.PI*25;
  const result=assembleEngineeringRoute([circle,left,right,first,last],['circle'],2,
    {selectionPoints:new Map([['circle',{x:35.355339,y:35.355339}]])});
  assert.ok(Math.abs(result.arcLength-Math.PI*25)<.1);
  assert.ok(result.points.every(p=>p.x>=-20 && p.y>=-20));
  assert.deepEqual(result.guideIds,['first','circle','last']);
  const q={x:Math.sqrt(.5)*50,y:Math.sqrt(.5)*50};
  const extraSupport={id:'extraSupport',type:'line',a:{x:q.x-10,y:q.y+10},b:{x:q.x-30,y:q.y+30}};
  const extra=connector('extra',circle,extraSupport,[q,extraSupport.a]);
  extra.contacts[0].parameter=Math.PI*50/4;
  const choose=angle=>assembleEngineeringRoute([circle,left,right,first,last,extraSupport,extra],['circle'],2,
    {selectionPoints:new Map([['circle',{x:50*Math.cos(angle),y:50*Math.sin(angle)}]])});
  const shorter=choose(Math.PI/8), longer=choose(Math.PI*3/8);
  assert.ok(shorter.guideIds.includes('extra') && !shorter.guideIds.includes('last'));
  assert.ok(longer.guideIds.includes('last') && !longer.guideIds.includes('extra'));
  assert.ok(shorter.arcLength<longer.arcLength);
});
test('unselected finite references meeting at tangent endpoints are included automatically',()=>{
  const start=line('start',0), middle=line('middle',10), end=line('end',20);
  const result=assembleEngineeringRoute([start,middle,end],['start','end']);
  assert.deepEqual(result.points,[{x:0,y:0},{x:10,y:0},{x:20,y:0},{x:30,y:0}]);
  assert.ok(result.guideIds.includes('middle'));
});
