import test from 'node:test';
import { turnoutPlan, selectedTurnoutPlan, turnoutTrims, railwayPlaneAt } from '../../src/editor/geometry/alignment/turnout-plan.js';
import { joinTurnout } from '../../src/editor/geometry/alignment/turnout-join.js';
import { insertAt } from '../../src/editor/geometry/geometry.js';
import assert from 'node:assert/strict';
import { parallelPath, parallelPlan } from '../../src/editor/geometry/alignment/parallel.js';
import { applyParallelPlan } from '../../src/editor/model/parallel-application.js';
import { measuredPath, crossover, branchTurnout, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { advance, distance, wrapAngle } from '../../src/editor/geometry/alignment/alignment.js';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { propertyView } from '../../src/editor/model/properties.js';
import {
  railwaySelection,
  prepareRailwayApplication,
  applyRailwayApplication,
} from '../../src/editor/geometry/alignment/project.js';
import { extendPath } from '../../src/editor/geometry/bridges.js';
import { connectPaths } from '../../src/editor/geometry/connect-paths.js';
import { gradeAt } from '../../src/editor/geometry/structure-grade.js';
import fs from 'node:fs';
import { mergeSmartRoadsAtNodes } from '../../src/smart-roads/model/smart-topology.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { lastSelectedParallelFeature } from '../../src/editor/ui/railway-layout.js';
globalThis.crypto ??= webcrypto;

const host=(id,points,order=0,level=0)=>({id,order,path:measuredPath(points),feature:{id,nodes:points.map((_,i)=>`${id}:${i}`),level,structure:level?'bridge':'ground'}});

test('selecting multiple hosts excludes other tracks from all turnout checks', () => {
  const rails = [0, 5, 10, 15].map((y, i) => host('r' + i, [{ x: 0, y }, { x: 1000, y }], i));
  const solve = (y, selected) => turnoutPlan(rails, { x: 500, y }, { snap: false, selected });
  assert.ok(solve(7.5, ['r1']).sources.includes('r1'));
  assert.deepEqual(solve(7.5, ['r2', 'r3']).sources, ['r2', 'r3']);
  assert.deepEqual(solve(7.5, ['r1', 'r2', 'r3']).sources, ['r1', 'r2']);
  assert.deepEqual(solve(5, ['r0', 'r2']), turnoutPlan([rails[0], rails[2]], { x: 500, y: 5 }, { snap: false }));
});

test('an explicitly selected turnout never gets replaced by a third track', () => {
  const rails = [0, 5, 10].map((y, i) => host('r' + i, [{ x: 0, y }, { x: 900, y }], i));
  const q = { x: 450, y: 2.5 }, options = { snap: false, selected: ['r0', 'r2'] };
  rails[2].feature.extensions = { railwayTurnout: { radius: 350 } };
  assert.deepEqual(turnoutPlan(rails, q, options)?.sources, options.selected);
  assert.deepEqual(turnoutPlan(rails, q, options), turnoutPlan([rails[0], rails[2]], q, options));
  rails[2].feature.extensions.turnoutIgnored = true;
  assert.deepEqual(turnoutPlan(rails, q, options)?.sources, options.selected);
  assert.equal(turnoutPlan(rails.slice(0, 2), q, options), null);
});

test('turnout integration removes the shorter tail from one rail and leaves the receiving rail untouched', () => {
  const p = createProject();
  const rails = [[0, 1000, 0], [350, 1350, 5]].map(([x, end, y], i) => {
    const points = [{ x, y }, { x: end, y }];
    const feature = addFeature(p, 'rail', points, { level: 2, structure: 'bridge' });
    return { id: feature.id, order: i, feature, path: measuredPath(points) };
  });
  const q = { x: 580, y: 2.5 }, options = { snap: false, direction: 1 };
  const result = selectedTurnoutPlan(rails, q, options, true);
  const trims = turnoutTrims(rails, result, true);
  assert.equal(trims.length, 1);
  const [trim] = trims;
  const removed = (plan) => plan.contacts.map((contact, i) => {
    const forward = Math.cos(contact.angle) > 0;
    return (i === 0 ? forward : !forward) ? rails[i].path.length - contact.station : contact.station;
  });
  const candidates = [1, -1].flatMap((direction) => removed(turnoutPlan(rails, q, { ...options, direction })));
  assert.ok(Math.abs(trim.removed - Math.min(...candidates)) < 1e-6);
  const receiver = rails[1 - trim.index].feature;
  const before = structuredClone(receiver);
  const receiverPoints = receiver.nodes.map((id) => structuredClone(p.nodes[id]));
  const turnout = addFeature(p, 'rail', result.points, { level: 2, structure: 'bridge' });
  const contacts = [];
  const contact = result.contacts[trim.index];
  contacts[trim.index] = {
    rail: contact.id, railNode: insertAt(p, rails[trim.index].feature, contact),
    node: trim.index ? turnout.nodes.at(-1) : turnout.nodes[0],
  };
  const joined = joinTurnout(p, turnout, contacts, trims);
  assert.equal(joined.id, rails[trim.index].id);
  assert.equal(p.features.length, 2);
  assert.deepEqual(receiver, before);
  assert.deepEqual(receiver.nodes.map((id) => p.nodes[id]), receiverPoints);
  const joinPoint = result.contacts[1 - trim.index];
  assert.ok(distance(p.nodes[joined.nodes.at(-1)], joinPoint) < 1e-6);
  assert.equal(joined.level, 2);
  assert.equal(joined.structure, 'bridge');
  assert.ok(validateProject(p));
});

test('standalone mode still merges an endpoint turnout into its terminal host only', () => {
  const p = createProject();
  const rails = [[0, 1000, 0], [0, 1800, 5]].map(([x, end, y], i) => {
    const points = [{ x, y }, { x: end, y }];
    const feature = addFeature(p, 'rail', points);
    return { id: feature.id, order: i, feature, path: measuredPath(points) };
  });
  const result = turnoutPlan(rails, { x: 1050, y: 2.5 });
  assert.equal(result.snap, 'endpoint');
  const turnout = addFeature(p, 'rail', result.points);
  const contacts = result.contacts.map((contact, i) => ({
    rail: contact.id, railNode: insertAt(p, rails[i].feature, contact),
    node: i ? turnout.nodes.at(-1) : turnout.nodes[0],
  }));
  const joined = joinTurnout(p, turnout, contacts, turnoutTrims(rails, result, false));
  assert.equal(joined.id, rails[0].id);
  assert.equal(p.features.length, 2);
  assert.equal(rails[1].feature.nodes.length, 3);
  assert.ok(joined.nodes.length > 3);
});

test('an endpoint connection keeps the through rail intact and requires no trimming', () => {
  const rails = [
    host('end', [{ x: 0, y: 0 }, { x: 1000, y: 0 }]),
    host('through', [{ x: 0, y: 5 }, { x: 1800, y: 5 }], 1),
  ];
  const result = selectedTurnoutPlan(rails, { x: 1050, y: 2.5 }, { direction: 1 }, true);
  assert.deepEqual(turnoutTrims(rails, result, true), [{ index: 0, keepBefore: true, removed: 0, terminal: true }]);
  const exterior = selectedTurnoutPlan(rails.slice(0, 1), { x: 900, y: 6 }, { snap: false }, true);
  assert.deepEqual(exterior.sources, ['end']);
  assert.deepEqual(exterior.pieces.map((piece) => piece.type), ['arc']);
  assert.deepEqual(turnoutTrims(rails, exterior, true), [], 'an open branch must keep its host intact');
});

test('legacy turnout locks have no effect on candidate tracks', () => {
  const rails = [0, 5, 10].map((y, i) => host(`rail${i}`, [{ x: 0, y }, { x: 1000, y }], i));
  const cursor = { x: 500, y: 2.5 };
  const expected = turnoutPlan(rails, cursor, { snap: false });
  assert.deepEqual(expected.sources, ['rail0', 'rail1']);
  rails[1].feature.extensions = { turnoutIgnored: true };
  assert.deepEqual(turnoutPlan(rails, cursor, { snap: false }), expected);
});

test('turnout simplification keeps the same contacts, analytic curves and end tangents', () => {
  const rails = [0, 8, 16].map((y, i) => host(`rail${i}`, [{ x: 0, y }, { x: 1000, y }], i));
  const cursor = { x: 500, y: 4 };
  const raw = turnoutPlan(rails, cursor, { snap: false });
  const compact = turnoutPlan(rails, cursor, { snap: false, simplifyTolerance: 0.2 });
  assert.ok(compact.points.length < raw.points.length);
  assert.deepEqual(compact.contacts, raw.contacts);
  assert.deepEqual(compact.pieces, raw.pieces);
  assert.deepEqual(compact.points.slice(0, 2), raw.points.slice(0, 2));
  assert.deepEqual(compact.points.slice(-2), raw.points.slice(-2));
});

test('platform locking does not block turnout planning and occupied pairs search nearby alternatives',()=>{
 const rails=[0,5,10,15].map((y,i)=>host('r'+i,[{x:0,y},{x:1000,y}],i));
 rails[0].feature.extensions={platformLocked:true};
 const q={x:500,y:2.5},first=turnoutPlan(rails,q,{snap:false});assert.deepEqual(first.sources,['r0','r1']);
 for(const direction of[1,-1]){
  const value=crossover(rails[0],rails[1],q,350,direction),r=host('t'+direction,value.points,10);
  r.feature.extensions={railwayTurnout:{...value,result:value.points}};rails.push(r);
 }
 const alternative=turnoutPlan(rails,q,{snap:false});assert.ok(alternative);
 assert.deepEqual(alternative.sources,['r1','r2']);
 rails[1].feature.extensions={turnoutIgnored:true};
 const ignored=turnoutPlan(rails,{x:500,y:12.5},{snap:false});assert.ok(ignored);assert.deepEqual(ignored.sources,['r2','r3']);
 assert.equal(rails[0].feature.extensions.platformLocked,true);
});

test('complex dense yards keep turnout preview local and bounded in time',()=>{
 const rails=Array.from({length:40},(_,i)=>host('dense'+i,Array.from({length:3001},(_,j)=>({x:j*4,y:i*4.8+50*Math.sin(j/600)})),i));
 for(let i=0;i<150;i++)rails.push(host('far'+i,[{x:0,y:5000+i*10},{x:12000,y:5000+i*10}],100+i));
 const begin=performance.now(),q={x:6000,y:12*4.8+2.4+50*Math.sin(2.5)};
 const value=turnoutPlan(rails,q,{snap:false});assert.ok(value);assert.equal(value.sources.length,2);assert.ok(value.length<200);
 const cold=performance.now()-begin,start=performance.now();
 for(let i=0;i<12;i++)assert.ok(turnoutPlan(rails,{...q,x:q.x+i*.5},{snap:false}));
 assert.ok(cold<1500,`cold ${cold} ms`);assert.ok(performance.now()-start<1500,'twelve warm previews must not rescan every rail segment');
});

test('turnout planning uses local adjacent tracks and never crosses an intervening track',()=>{
 for(const flip of [false,true])for(const direction of [-1,1])for(const gap of [4,6,12])for(const height of [gap*.3,gap*1.3]){
  const rails=[0,gap,gap*2].map((y,i)=>host(`r${i}`,(flip?[{x:2000,y},{x:0,y}]:[{x:0,y},{x:2000,y}]),i));
  rails.unshift(host('remote',[{x:0,y:-1000},{x:2000,y:-1000},{x:2000,y:1000},{x:0,y:1000}],-10));
  const result=turnoutPlan(rails,{x:900,y:height},{direction,radius:350,reach:30,snap:false});
  assert.ok(result);assert.equal(result.sources.length,2);assert.ok(!result.sources.includes('remote'));assert.ok(result.length<250);
  assert.deepEqual(result.sources,height<gap?['r0','r1']:['r1','r2']);
 }
});
test('endpoint continuation snaps only ahead of a nearby end and can be disabled',()=>{
 for(const reverse of [false,true])for(const atStart of [false,true]){
  let points=[{x:0,y:0},{x:1000,y:0}];if(reverse)points.reverse();
  const end=atStart?points[0]:points.at(-1),out=end.x===0?-1:1,q={x:end.x+out*50,y:2.5};
  const rails=[host('end',points),host('through',[{x:-500,y:5},{x:1800,y:5}],1)];
  const value=turnoutPlan(rails,q,{radius:350,reach:30,snapReach:10,snap:true});
  assert.ok(value);assert.equal(value.snap,'endpoint');assert.ok(distance(value.points[0],end)<1e-5);assert.ok(value.length<130);
  const loose=turnoutPlan(rails,q,{radius:350,reach:30,snap:false});assert.ok(!loose?.snap);assert.ok(!loose||distance(loose.points[0],end)>1);
 }
 assert.equal(turnoutPlan([host('short',[{x:0,y:0},{x:100,y:0}])],{x:1000,y:5},{radius:350,reach:30}),null);
});
test('actual turnout contacts must remain on matching height intervals',()=>{
 const points=y=>[{x:0,y},{x:300,y},{x:490,y},{x:510,y},{x:700,y},{x:1000,y}],a=host('a',points(0)),b=host('b',points(6),1);
 a.feature.spans=[{from:a.feature.nodes[1],to:a.feature.nodes[4],level:1,kind:'bridge'}];b.feature.spans=[{from:b.feature.nodes[2],to:b.feature.nodes[3],level:1,kind:'bridge'}];
 const value=turnoutPlan([a,b],{x:500,y:3},{radius:1100,reach:30,snap:false});
 // Approximate turnouts may slide their contacts independently. A short
 // bridge on B is not proof of impossibility: both actual contacts must
 // remain on the locally selected bridge, rather than matching remote ground.
 if(value?.contacts.length===2)for(const contact of value.contacts){
  const rail=contact.id===a.id?a:b;
  assert.deepEqual(railwayPlaneAt(rail.feature,pathHit(rail.path,contact).index),{level:1,structure:'bridge'});
 }
});

test('turnout hosts respect local bridge intervals and unequal track lengths',()=>{
 const a=host('a',[{x:0,y:0},{x:400,y:0},{x:600,y:0},{x:1000,y:0}]),b=host('b',[{x:0,y:6},{x:1000,y:6}],1);
 a.feature.spans=[{from:a.feature.nodes[1],to:a.feature.nodes[2],level:1,kind:'bridge'}];
 const result=turnoutPlan([a,b],{x:500,y:3},{radius:350,reach:30,snap:false});assert.ok(!result||result.sources.length===1);
 assert.equal(crossover(host('tiny',[{x:0,y:0},{x:15,y:0}]),host('tiny2',[{x:0,y:5},{x:15,y:5}]),{x:7,y:2.5},350),null);
});
test('curved yards choose adjacent hosts in both directions and permit grade-separated crossings',()=>{
 const circle=r=>Array.from({length:121},(_,i)=>{const angle=-1+i/60;return{x:r*Math.sin(angle),y:r*Math.cos(angle)};});
 const rails=[600,606,612].map((r,i)=>host(`c${i}`,circle(r),i));
 for(const direction of [-1,1])for(const radius of [603,609])for(const angle of [-.4,0,.4]){
  const q={x:radius*Math.sin(angle),y:radius*Math.cos(angle)},result=turnoutPlan(rails,q,{radius:350,reach:30,direction,snap:false});
  assert.ok(result);assert.equal(result.sources.length,2);assert.deepEqual(result.sources,radius===603?['c0','c1']:['c1','c2']);assert.ok(result.length>40&&result.length<150);
 }
 const straight=[0,6,12].map((y,i)=>host(`r${i}`,[{x:0,y},{x:2000,y}],i,i===1?1:0));
 const result=turnoutPlan(straight,{x:800,y:6},{radius:350,reach:30,snap:false});assert.ok(result);assert.deepEqual(result.sources,['r0','r2']);
});

test('joining intelligent roads preserves the source and derived carriageway height intervals', () => {
  for (const levelA of [-1, 0, 1])
    for (const levelB of [-1, 0, 2]) {
      const p = createProject(),
        structure = (n) => (n < 0 ? 'tunnel' : n > 0 ? 'bridge' : 'ground'),
        smart = { enabled: true, version: 2, mode: 'undivided', forwardWidth: 5, backwardWidth: 5 };
      const a = addFeature(
        p,
        'primary',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 200, y: 0 },
        ],
        { level: levelA, structure: structure(levelA), extensions: { smartRoad: { ...smart } } },
      );
      const b = addFeature(
        p,
        'primary',
        [
          { x: 200, y: 0 },
          { x: 300, y: 0 },
          { x: 400, y: 0 },
        ],
        { level: levelB, structure: structure(levelB), extensions: { smartRoad: { ...smart } } },
      );
      mergeSmartRoadsAtNodes(p, a, b, a.nodes.at(-1), b.nodes[0]);
      for (const x of [50, 150, 250, 350])
        assert.deepEqual(gradeAt(p, a, { x, y: 0 }), {
          level: x < 200 ? levelA : levelB,
          structure: structure(x < 200 ? levelA : levelB),
        });
      const scene = deriveSmartProject(p),
        members = scene.features.filter((f) => f.extensions?.smartPart?.parent === a.id && f.geometry === 'line');
      assert.ok(members.length);
      for (const f of members)
        for (const x of [50, 150, 250, 350])
          assert.equal(gradeAt(scene, f, { x, y: 0 }).level, x < 200 ? levelA : levelB);
      validateProject(p);
    }
});

test(
  'latest actual-map rail slides an interior contact while retaining the terminal connection',
  { skip: !fs.existsSync('.desktop-test/railway-v2/user-map-copy.ofmp') },
  () => {
    const p = JSON.parse(fs.readFileSync('.desktop-test/railway-v2/user-map-copy.ofmp', 'utf8')),
      id = 'd0d4f7c1-96b4-4ca3-813f-9e798700feda',
      f = p.features.find((f) => f.id === id),
      before = structuredClone(p.nodes);
    const job = railwaySelection(p, [id])[0],
      r = fitRailway(job.points, { ...p.extensions.railwayTool, constraints: job.constraints });
    assert.deepEqual(
      r.contactChanges.map((c) => c.name),
      ['end'],
    );
    assert.ok(distance(r.points[0], job.points[0]) < 1e-6);
    const prepared = prepareRailwayApplication(p, [{ id, ...r }]);
    applyRailwayApplication(p, prepared);
    validateProject(p);
    assert.equal(f.nodes[0], job.points[0].id);
    const contact = r.contactChanges[0],
      host = p.features.find((f) => f.id === contact.id);
    assert.ok(host.nodes.includes(f.nodes.at(-1)));
    for (const other of p.features.filter((g) => g.id !== id))
      for (const n of other.nodes || []) if (before[n]) assert.deepEqual(p.nodes[n], before[n]);
    assert.ok(r.pieces.every((p) => Math.max(Math.abs(p.k0), Math.abs(p.k1)) <= 1 / 600 + 1e-12));
  },
);

test('connection preserves every original segment grade in either node order', () => {
  for (const reversedA of [false, true])
    for (const reversedB of [false, true])
      for (const levelA of [-1, 0, 2])
        for (const levelB of [-2, 0, 1]) {
          const p = createProject(),
            a = addFeature(
              p,
              'rail',
              [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
                { x: 20, y: 0 },
              ],
              { level: levelA, structure: levelA < 0 ? 'tunnel' : levelA > 0 ? 'bridge' : 'ground' },
            ),
            b = addFeature(
              p,
              'rail',
              [
                { x: 20, y: 0 },
                { x: 30, y: 0 },
                { x: 40, y: 0 },
              ],
              { level: levelB, structure: levelB < 0 ? 'tunnel' : levelB > 0 ? 'bridge' : 'ground' },
            );
          a.spans = [{ id: crypto.randomUUID(), from: a.nodes[0], to: a.nodes[1], kind: 'bridge', level: 3 }];
          b.spans = [{ id: crypto.randomUUID(), from: b.nodes[1], to: b.nodes[2], kind: 'tunnel' }];
          const samples = [5, 15, 25, 35].map((x) => ({ x, y: 0 })),
            before = samples.map((q, i) => gradeAt(p, i < 2 ? a : b, q));
          const endA = a.nodes.at(-1),
            startB = b.nodes[0];
          if (reversedA) a.nodes.reverse();
          if (reversedB) b.nodes.reverse();
          connectPaths(p, a, b, endA, startB);
          assert.deepEqual(
            samples.map((q) => gradeAt(p, a, q)),
            before,
            JSON.stringify({ reversedA, reversedB, levelA, levelB }),
          );
          validateProject(p);
        }
});

test('turnout endpoint coincidence is merged only when the joined tangents agree', () => {
  const p = createProject(),
    first = addFeature(p, 'rail', [{ x: 0, y: 0 }, { x: 10, y: 0 }]),
    reverseFacing = addFeature(p, 'rail', [{ x: 10, y: 0 }, { x: 0, y: 0 }]);
  const firstEnd = first.nodes.at(-1), secondStart = reverseFacing.nodes[0];
  connectPaths(p, first, reverseFacing, firstEnd, secondStart, { requireDirectionalCoincident: true });
  assert.notEqual(first.nodes[1], first.nodes[2], 'opposite-facing endpoints keep separate node identities');
  assert.equal(p.nodes[first.nodes[1]].x, p.nodes[first.nodes[2]].x);
  assert.equal(p.nodes[first.nodes[1]].y, p.nodes[first.nodes[2]].y);

  const q = createProject(),
    aligned = addFeature(q, 'rail', [{ x: 0, y: 0 }, { x: 10, y: 0 }]),
    onward = addFeature(q, 'rail', [{ x: 10, y: 0 }, { x: 20, y: 0 }]);
  connectPaths(q, aligned, onward, aligned.nodes.at(-1), onward.nodes[0], { requireDirectionalCoincident: true });
  assert.equal(aligned.nodes.length, 3, 'same-facing endpoints share one node');
});

test('generated turnout does not splice a reverse-facing terminal into the host path', () => {
  const p = createProject(),
    rail = addFeature(p, 'rail', [{ x: 0, y: 0 }, { x: 10, y: 0 }]),
    turnout = addFeature(p, 'rail', [{ x: 10, y: 0 }, { x: 0, y: 0 }]);
  const railNode = rail.nodes.at(-1), turnoutNode = turnout.nodes[0];
  const originalRailNodes = [...rail.nodes], originalTurnoutNodes = [...turnout.nodes];
  joinTurnout(p, turnout, [{ rail: rail.id, railNode, node: turnoutNode }],
    [{ index: 0, terminal: true, keepBefore: true, removed: 0 }]);
  assert.equal(p.features.length, 2, 'a reverse-facing terminal must remain in the normal independent-path flow');
  assert.deepEqual(rail.nodes, originalRailNodes, 'the host railway must not be truncated or reversed');
  assert.deepEqual(turnout.nodes, originalTurnoutNodes, 'the turnout geometry must not be spliced back over the host');
  for (const feature of [rail, turnout])
    for (let index = 1; index < feature.nodes.length; index++) {
      const before = p.nodes[feature.nodes[index - 1]], after = p.nodes[feature.nodes[index]];
      assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 1e-8,
        'the committed path must not contain a zero-length splice followed by a reverse-facing segment');
    }
});

test('multiple parallel tracks have exact consecutive spacing on all three source positions', () => {
  const p = createProject(),
    f = addFeature(p, 'rail', [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ]);
  assert.deepEqual(
    parallelPlan(p, f, { count: 4, spacing: 5, side: 'left' }).paths.map((p) => p[0].y),
    [5, 10, 15, 20],
  );
  assert.deepEqual(
    parallelPlan(p, f, { count: 3, spacing: 5, side: 'right' }).paths.map((p) => p[0].y),
    [-5, -10, -15],
  );
  assert.deepEqual(
    parallelPlan(p, f, { count: 4, spacing: 5, side: 'center' }).paths.map((p) => p[0].y),
    [-10, -5, 0, 5, 10],
  );
});

test('curved turnouts keep tangent contacts and plausible length instead of refusing a curve', () => {
  for (const hostRadius of [200, 600, 2000])
    for (const gap of [4, 10])
      for (const direction of [-1, 1])
        for (const radius of [180, 350, 1100]) {
          const path = (r) =>
            measuredPath(
              Array.from({ length: 161 }, (_, i) => {
                const a = -0.8 + i * 0.01;
                return { x: r * Math.sin(a), y: r * (1 - Math.cos(a)) };
              }),
            );
          const a = { id: 'a', path: path(hostRadius) },
            b = {
              id: 'b',
              path: measuredPath(
                Array.from({ length: 161 }, (_, i) => {
                  const t = -0.8 + i * 0.01;
                  return { x: (hostRadius + gap) * Math.sin(t), y: hostRadius - (hostRadius + gap) * Math.cos(t) };
                }),
              ),
            };
          const result = crossover(a, b, { x: 0, y: -gap / 2 }, radius, direction);
          assert.ok(result, `host ${hostRadius}, gap ${gap}, R ${radius}, dir ${direction}`);
          const nominal = 2 * Math.sqrt(radius * gap - (gap * gap) / 4);
          assert.ok(result.length > nominal * 0.55 && result.length < nominal * 1.8);
          const first = result.pieces[0],
            last = result.pieces.at(-1),
            end = advance({ x: last.x, y: last.y, angle: last.heading }, last.length, last.k0);
          assert.ok(distance(end, result.contacts[1]) < 0.005);
          assert.ok(Math.abs(wrapAngle(first.heading - result.contacts[0].angle)) < 1e-6);
          assert.ok(Math.abs(wrapAngle(end.angle - result.contacts[1].angle)) < 1e-6);
        }
});

test('a curved pair keeps both turnout directions available when node order hides one traversal', () => {
  const pointsA = [
    { x: 13628.740752523076, y: 9913.10997610132 }, { x: 13619.28900693589, y: 9904.83556311661 },
    { x: 13609.546418715012, y: 9896.90565897817 }, { x: 13599.525538016434, y: 9889.33047878815 },
    { x: 13589.239273485482, y: 9882.119780702273 }, { x: 13578.700875628227, y: 9875.282853359626 },
    { x: 13567.923919742523, y: 9868.828503917272 }, { x: 13566.219900733307, y: 9867.84268906733 },
    { x: 13377.635570807262, y: 9758.03321927665 }, { x: 13291.624679289684, y: 9707.95053002313 },
  ];
  const pointsB = [
    { x: 13584.82734533359, y: 9874.851902182265 },
    { x: 13687.734379685224, y: 9938.737521396764 },
  ];
  const make = (id, points, order) => ({
    id, order, path: measuredPath(points),
    feature: { id, nodes: points.map((_, i) => `${id}:${i}`), level: 0, structure: 'ground' },
  });
  const rails = [make('curved-a', pointsA, 0), make('curved-b', pointsB, 1)],
    pointer = { x: 13631.20449651243, y: 9909.14137423969 },
    options = { selected: rails.map((rail) => rail.id), direction: 1, radius: 350, snap: false, reach: 60 };
  for (const radius of [350, 1100]) {
    const direct = turnoutPlan(rails, pointer, { ...options, radius });
    assert.ok(direct, `the requested direction must not be rejected at the curved endpoint (R${radius})`);
    assert.equal(direct.direction, 1);
    assert.equal(direct.contacts.length, 2);
  }
  const recovered = selectedTurnoutPlan(rails, pointer, options, false);
  assert.ok(recovered);
  assert.equal(recovered.direction, 1);
  assert.equal(recovered.contacts.length, 2);
  for (const direction of [-1, 1]) {
    const plan = turnoutPlan(rails, pointer, { ...options, direction, radius: 350 });
    assert.ok(plan);
    assert.equal(plan.contacts.length, 2);
    assert.ok(plan.length < 250);
  }
});

test('continuing an open turnout retains its first circle even below the new route minimum radius', () => {
  for (const reverse of [false, true]) {
    const p = createProject(),
      host = addFeature(p, 'rail', [
        { x: -1000, y: 0 },
        { x: 1000, y: 0 },
      ]);
    const turnout = branchTurnout(
      { id: host.id, path: measuredPath(host.nodes.map((id) => p.nodes[id])) },
      { x: 0, y: 10 },
      350,
    );
    const f = addFeature(p, 'rail_branch', turnout.points, {
      extensions: { railwayTurnout: { ...turnout, result: turnout.points } },
    });
    if (reverse) f.nodes.reverse();
    const q = turnout.pieces[0],
      end = advance({ x: q.x, y: q.y, angle: q.heading }, q.length, q.k0),
      tail = advance(end, 500, q.k0);
    const id = crypto.randomUUID();
    p.nodes[id] = { x: tail.x, y: tail.y };
    extendPath(f, [id], reverse);
    const job = railwaySelection(p, [f.id])[0],
      r = fitRailway(job.points, {
        minimumRadius: 600,
        curvatureRate: 1 / 36000,
        minimumTangent: 50,
        constraints: job.constraints,
      });
    const arc = reverse ? r.pieces.at(-1) : r.pieces[0];
    assert.equal(arc.type, 'arc');
    assert.ok(Math.abs(1 / Math.abs(arc.k0) - 350) < 1e-6);
    applyRailwayApplication(p, prepareRailwayApplication(p, [{ id: f.id, ...r }]));
    validateProject(p);
  }
});

test('a newly drawn route from a turnout tip keeps the actual adjoining circle radius', () => {
  const p = createProject(),
    turnout = branchTurnout(
      {
        id: 'host',
        path: measuredPath([
          { x: -1000, y: 0 },
          { x: 1000, y: 0 },
        ]),
      },
      { x: 0, y: 10 },
      350,
    );
  const host = addFeature(p, 'rail_branch', turnout.points, {
    extensions: { railwayTurnout: { ...turnout, result: turnout.points } },
  });
  const last = turnout.pieces.at(-1),
    end = advance({ x: last.x, y: last.y, angle: last.heading }, last.length, last.k0);
  const points = [0, 100, 220, 400].map((s) => advance(end, s, last.k0));
  const f = addFeature(p, 'rail_branch', points);
  f.nodes[0] = host.nodes.at(-1);
  const job = railwaySelection(p, [f.id])[0];
  assert.ok(job.constraints.start.inherited);
  const r = fitRailway(job.points, {
    minimumRadius: 600,
    curvatureRate: 1 / 36000,
    minimumTangent: 50,
    constraints: job.constraints,
  });
  assert.equal(r.pieces[0].type, 'arc');
  assert.ok(Math.abs(1 / Math.abs(r.pieces[0].k0) - 350) < 1e-6);
  applyRailwayApplication(p, prepareRailwayApplication(p, [{ id: f.id, ...r }]));
  validateProject(p);
});

test('turnout continuation absorbs pointer error at a free endpoint without moving shared geometry or losing spans', () => {
  const p = createProject(),
    turnout = branchTurnout(
      {
        id: 'host',
        path: measuredPath([
          { x: -1000, y: 0 },
          { x: 1000, y: 0 },
        ]),
      },
      { x: 0, y: 10 },
      350,
    );
  const f = addFeature(p, 'rail_branch', turnout.points, {
    extensions: { railwayTurnout: { ...turnout, result: turnout.points } },
  });
  const piece = turnout.pieces[0],
    end = advance({ x: piece.x, y: piece.y, angle: piece.heading }, piece.length, piece.k0);
  const tail = advance(end, 400, piece.k0),
    id = crypto.randomUUID();
  p.nodes[id] = { x: tail.x, y: tail.y + 0.35 };
  extendPath(f, [id]);
  const other = addFeature(p, 'street', [{ ...p.nodes[id] }, { x: tail.x + 80, y: tail.y + 0.35 }]);
  other.nodes[0] = id;
  const saved = { ...p.nodes[id] };
  f.spans = [{ id: crypto.randomUUID(), from: f.nodes[2], to: id, kind: 'bridge', level: 1 }];
  const job = railwaySelection(p, [f.id])[0],
    r = fitRailway(job.points, {
      minimumRadius: 1200,
      curvatureRate: 1 / 168000,
      minimumTangent: 80,
      constraints: job.constraints,
    });
  assert.ok(r.freeEndpointChanges?.length);
  assert.equal(r.pieces[0].k0, piece.k0);
  applyRailwayApplication(p, prepareRailwayApplication(p, [{ id: f.id, ...r }]));
  validateProject(p);
  assert.notEqual(f.nodes.at(-1), id);
  assert.deepEqual(p.nodes[id], saved);
  assert.equal(f.spans[0].to, f.nodes.at(-1));
});

test('non-rail polygons and intelligent-road sources remain valid editable geometry', () => {
  for (const category of ['park', 'primary']) {
    const p = createProject(),
      polygon = category === 'park';
    const f = addFeature(
      p,
      category,
      polygon
        ? [
            { x: 0, y: 0 },
            { x: 200, y: 0 },
            { x: 200, y: 100 },
            { x: 0, y: 100 },
          ]
        : [
            { x: 0, y: 0 },
            { x: 1500, y: 0 },
            { x: 2500, y: 800 },
            { x: 4000, y: 1200 },
          ],
      {
        extensions: polygon
          ? {}
          : { smartRoad: { enabled: true, mode: 'undivided', version: 2, forwardWidth: 7, backwardWidth: 7 } },
      },
    );
    const job = railwaySelection(p, [f.id])[0];
    const result = {
      id: f.id,
      ...fitRailway(job.points, { minimumRadius: 10, curvatureRate: 0.01, minimumTangent: 5 }),
    };
    applyRailwayApplication(p, prepareRailwayApplication(p, [result]));
    validateProject(p);
    assert.equal(f.category, category);
    assert.equal(f.geometry, polygon ? 'polygon' : 'line');
  }
});

test('parallel paths use derived-road offsets and preserve closed corners', () => {
  const ps = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  const result = parallelPath(ps, 5, true);
  assert.equal(result.length, 4);
  assert.deepEqual(result, [
    { x: 5, y: 5 },
    { x: 95, y: 5 },
    { x: 95, y: 95 },
    { x: 5, y: 95 },
  ]);
});
test('closed line loops retain their closing segment independently of node identity', () => {
  const project = {
    nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 }, e: { x: 0, y: 0 } },
  };
  const result = parallelPlan(project, { geometry: 'line', nodes: ['a', 'b', 'c', 'd', 'e'] }, { spacing: 5 });
  assert.equal(result.closed, true);
  assert.equal(result.paths[0].length, 5);
  assert.deepEqual(result.paths[0][0], result.paths[0].at(-1));
});

test('parallel application preserves alternating bridge, tunnel and ground overrides across bevels and partial selections', () => {
  const project = createProject();
  const source = addFeature(project, 'rail', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 8, y: 20 }, { x: 8, y: 60 },
    { x: 120, y: 90 }, { x: 185, y: 90 }, { x: 240, y: 130 }, { x: 300, y: 130 },
  ], { name: 'Rail fixture', level: 0, style: { widthPx: 2.3 }, tags: { gauge: '1435' },
    properties: { maxspeed: '160' }, extensions: { platformLocked: true } });
  const indices = [1, 3, 3, 5, 5, 7];
  const structures = [['bridge', 2], ['tunnel', -3], ['ground', 0]];
  source.spans = structures.map(([kind, level], i) => ({
    id: `old-${i}`, kind, level, from: source.nodes[indices[i * 2]], to: source.nodes[indices[i * 2 + 1]],
  }));
  source.label = { offsetPx: 5 };
  const original = structuredClone(source);
  const plan = parallelPlan(project, source, { spacing: .5, count: 2, side: 'right' });
  assert.ok(plan.paths[0].length > original.nodes.length, 'fixture creates a bevel with an extra node');
  const tracks = applyParallelPlan(project, source, plan);
  assert.deepEqual(source, original);
  for (const [i, track] of tracks.entries()) {
    const mapping = plan.sourceIndices[i];
    assert.deepEqual(track.spans.map(({ kind, level }) => [kind, level]), structures);
    assert.deepEqual(track.spans.flatMap(span => [span.from, span.to])
      .map(id => mapping[track.nodes.indexOf(id)]), indices);
    for (const key of ['category', 'name', 'style', 'tags', 'label', 'extensions', 'level', 'structure'])
      assert.deepEqual(track[key], original[key], key);
    assert.deepEqual(propertyView(track), propertyView(source));
  }
  const partial = parallelPlan(project, source, { spacing: .5, side: 'center', nodes: original.nodes.slice(2, 6) });
  const [kept, copy] = applyParallelPlan(project, source, partial);
  assert.equal(kept.id, original.id);
  assert.equal(kept.nodes[0], original.nodes[0]);
  assert.equal(kept.nodes.at(-1), original.nodes.at(-1));
  assert.deepEqual(kept.spans.map(({ kind, level }) => [kind, level]), structures);
  assert.deepEqual(copy.spans.map(({ kind, level }) => [kind, level]), structures.slice(0, 2));
  validateProject(structuredClone(project));
});

test('a retraced edge at a tunnel portal offsets once and preserves the portal on either visit', () => {
  const project = createProject();
  const source = addFeature(project, 'metro', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 },
    { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 300, y: 0 },
  ]);
  source.spans = [
    { id: 'bridge', kind: 'bridge', level: 2, from: source.nodes[0], to: source.nodes[3] },
    { id: 'tunnel', kind: 'tunnel', level: 4, from: source.nodes[4], to: source.nodes[5] },
  ];
  const original = structuredClone(source);
  const plan = parallelPlan(project, source, { side: 'right', spacing: 4.5 });
  const [copy] = applyParallelPlan(project, source, plan);
  assert.deepEqual(source, original);
  assert.deepEqual(copy.nodes.map(id => project.nodes[id]), [0, 100, 200, 300].map(x => ({ x, y: -4.5 })));
  assert.deepEqual(copy.spans.map(({ kind, level, from, to }) =>
    [kind, level, project.nodes[from].x, project.nodes[to].x]), [['bridge', 2, 0, 100], ['tunnel', 4, 200, 300]]);
});
test('real alignment handles polygonal loops with true curves and hard constraints', () => {
  const r = fitRailway(
    [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
      { x: 0, y: 0 },
    ],
    { minimumRadius: 10, curvatureRate: 0.01, minimumTangent: 5 },
  );
  assert.equal(r.closed, true);
  assert.equal(r.curves, 4);
  assert.ok(distance(r.points[0], r.points.at(-1)) < 1e-5);
  assert.ok(r.pieces.every((p) => Math.abs(p.k0) <= 0.1));
});
test('left right center and partial-node layouts have physical line spacing', () => {
  const p = { nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 }, d: { x: 300, y: 0 } } },
    f = { nodes: ['a', 'b', 'c', 'd'], geometry: 'line' };
  assert.equal(parallelPlan(p, f, { side: 'left', spacing: 8 }).paths[0][0].y, 8);
  assert.equal(parallelPlan(p, f, { side: 'right', spacing: 8 }).paths[0][0].y, -8);
  assert.deepEqual(
    parallelPlan(p, f, { side: 'center', spacing: 8 }).paths.map((p) => p[0].y),
    [-4, 4],
  );
  assert.deepEqual(parallelPlan(p, f, { nodes: ['b', 'c'] }).order, [1, 2]);
  assert.throws(() => parallelPlan(p, f, { nodes: ['a', 'd'] }), /连续/);
});
const rail = (id, y, start = 0, end = 2000, angle = 0) => ({
  id,
  path: measuredPath([
    { x: start, y },
    { x: end, y: y + Math.tan(angle) * (end - start) },
  ]),
});
test('crossover arcs meet both tangents for reversed and near-parallel tracks', () => {
  for (const angle of [0, 0.03, -0.03])
    for (const direction of [-1, 1])
      for (const radius of [180, 350, 1100]) {
        const a = rail('a', 0),
          b = rail('b', 5, 0, 2000, angle),
          q = { x: 1000, y: 5 + (Math.tan(angle) * 1000) / 2 };
        const r = crossover(a, b, q, radius, direction);
        assert.ok(r, `${angle}, ${direction}, ${radius}`);
        let previous = null;
        for (const p of r.pieces) {
          assert.ok(Math.abs(Math.abs(p.k0) - 1 / radius) < 1e-12);
          if (previous) assert.ok(distance(previous, p) < 1e-5);
          previous = advance({ x: p.x, y: p.y, angle: p.heading }, p.length, p.k0);
        }
        assert.ok(distance(previous, r.contacts[1]) < 1e-4);
        assert.ok(Math.abs(wrapAngle(previous.angle - r.contacts[1].angle)) < 1e-4);
      }
});
test('beyond-end crossover terminates on the actual shorter track endpoint', () => {
  const r = crossover(rail('a', 0), rail('b', 5, 0, 1000), { x: 1040, y: 2.5 }, 350, 1);
  assert.ok(r);
  assert.ok(distance(r.contacts[1], { x: 1000, y: 5 }) < 1e-6);
});
test('open turnout is exactly one requested-radius circle tangent to source', () => {
  for (const direction of [-1, 1]) {
    const r = branchTurnout(rail('a', 0), { x: 1000, y: 25 }, 350, direction);
    assert.ok(r);
    assert.equal(r.pieces.length, 1);
    assert.equal(Math.abs(r.pieces[0].k0), 1 / 350);
    assert.ok(distance(r.points.at(-1), { x: 1000, y: 25 }) < 1e-5);
  }
});
test('real alignment preserves attached start and end tangents as constraints', () => {
  const r = fitRailway(
    [
      { x: 0, y: 0 },
      { x: 1500, y: 30 },
      { x: 2400, y: 800 },
      { x: 4000, y: 1000 },
    ],
    {
      minimumRadius: 600,
      curvatureRate: 1 / 36000,
      minimumTangent: 50,
      constraints: { start: { heading: 0 }, end: { heading: 0 } },
    },
  );
  assert.ok(Math.abs(wrapAngle(r.pieces[0].heading)) < 1e-4);
  assert.ok(Math.abs(wrapAngle(r.endHeading)) < 1e-4);
});

test('parallel selection uses the last selected path or area and ignores unsupported objects', () => {
  const features = new Map([
    ['rail-a', { id: 'rail-a', category: 'rail', geometry: 'line' }],
    ['rail-b', { id: 'rail-b', category: 'metro', geometry: 'line' }],
    ['park', { id: 'park', category: 'park', geometry: 'polygon' }],
    ['road', { id: 'road', category: 'primary', geometry: 'line' }],
    ['svg', { id: 'svg', category: 'svg_path', geometry: 'polygon', extensions: { svgSource: { sourceId: 'imported' } } }],
    ['point', { id: 'point', category: 'bus_stop', geometry: 'point' }],
  ]);
  const getFeature = (id) => features.get(id);

  assert.equal(lastSelectedParallelFeature(['rail-a', 'road'], getFeature), features.get('road'));
  assert.equal(lastSelectedParallelFeature(['rail-a', 'park'], getFeature), features.get('park'));
  assert.equal(lastSelectedParallelFeature(['park', 'rail-b'], getFeature), features.get('rail-b'));
  assert.equal(lastSelectedParallelFeature(['road', 'park', 'point'], getFeature), features.get('park'));
  assert.equal(lastSelectedParallelFeature(['rail-a', 'svg'], getFeature), features.get('rail-a'));
  assert.equal(lastSelectedParallelFeature(['svg', 'point'], getFeature), null);
  assert.equal(lastSelectedParallelFeature([], getFeature), null);
});

test('parallel plans accept ordinary paths and filled areas without railway metadata', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', [
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 160, y: 40 },
  ]);
  const park = addFeature(project, 'park', [
    { x: 300, y: 0 },
    { x: 380, y: 0 },
    { x: 380, y: 60 },
    { x: 300, y: 60 },
  ], { geometry: 'polygon' });

  assert.equal(parallelPlan(project, road, { spacing: 4 }).paths.length, 1);
  const areaPlan = parallelPlan(project, park, { spacing: 4 });
  assert.equal(areaPlan.closed, true);
  assert.equal(areaPlan.paths.length, 1);
  assert.equal(areaPlan.paths[0].length, 4);
});
