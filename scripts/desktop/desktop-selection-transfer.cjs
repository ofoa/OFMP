const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, ".desktop-test", 'selection-transfer-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc);
  const run = async (s) => {
    const value = await wc.executeJavaScript(`(async()=>{try{return await (${s})}catch(e){return {__testError:e.stack}}})()`);
    if (value?.__testError) throw Error(value.__testError);
    return value;
  };
  const wait = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:p.x,y:p.y}})()`);
  const click = async (x, y, options) => input.click(await at(x, y), options);
  const button = async (selector) => {
    const p = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(p); await wait();
  };
  const state = () => run('window.__ofmpInputDebug()');
  const load = async (body, config = {}) => {
    await input.key('Escape');
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:600,height:350};p.extensions.display={lodEnabled:false,labelCollision:false,...${JSON.stringify(config)}};window.__fixture={};${body};await __ofmpLoadProjectForTest(p);})()`);
    await wait(420);
    if (!await run(`document.getElementById('engineeringOptions').hidden`)) await button('#engineeringTool');
    await button('[data-tool="select"]');
  };
  const results = [], failures = [];
  const check = async (name, fn) => {
    if (process.env.OFMP_TEST_FILTER && !name.includes(process.env.OFMP_TEST_FILTER)) return;
    try { await fn(); results.push({ name, passed: true }); }
    catch (error) { failures.push({ name, error: error.stack, state: await state() }); results.push({ name, passed: false }); }
    const screenshot = (await wc.capturePage()).toPNG();
    await fs.writeFile(path.join(output, name + '.png'), screenshot);
    console.log(name, results.at(-1).passed ? 'PASS' : 'FAIL', results.at(-1).passed?'':JSON.stringify(failures.at(-1)));
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1400, 940); wc.focus(); await wait(500);
    await check('polygon-hole-uses-parent-selection-and-edge-gestures', async () => {
      const polygon = `
        const f=addFeature(p,'park',[{x:70,y:45},{x:480,y:45},{x:480,y:295},{x:70,y:295}]);
        f.holes=[['h1','h2','h3','h4']];
        Object.assign(p.nodes,{h1:{x:155,y:110},h2:{x:365,y:110},h3:{x:365,y:230},h4:{x:155,y:230}});
        window.__fixture={p,id:f.id};`;
      const fixture = async () => run(`(()=>{const {p,id}=window.__fixture,f=p.features.find(f=>f.id===id);
        return {id,outer:f.nodes.map(id=>p.nodes[id]),inner:f.holes[0].map(id=>p.nodes[id])};})()`);
      const handles = () => run(`['0','1'].map(ring=>document.querySelectorAll('#overlay [data-node][data-ring="'+ring+'"]').length)`);
      await load(polygon, {snap:false,lineDragAction:'insert'});
      const before = await fixture();
      await click(260,173);
      assert.deepEqual((await state()).selected,[],'empty hole interior stays empty');
      for (const y of [45,110]) {
        await click(550,315);
        await click(260,y);
        assert.deepEqual((await state()).selected,[before.id]);
        assert.equal((await state()).nodeCount,0);
        assert.deepEqual(await handles(),[4,4]);
      }
      await click(550,315);
      await click(260,110,{button:'right'});
      assert.deepEqual((await state()).selected,[before.id]);
      assert.equal((await state()).nodeCount,0);
      assert.deepEqual(await handles(),[4,4]);
      assert.ok(await run(`document.querySelector('.popup-menu')?.textContent.includes('自由变换')`));
      await input.key('Escape');
      await input.drag(await at(260,110),await at(260,125),{steps:12});
      const inserted = await fixture();
      assert.equal(inserted.inner.length,5);
      assert.deepEqual(inserted.outer,before.outer);

      await load(polygon, {snap:false,lineDragAction:'move'});
      const original = await fixture();
      await input.drag(await at(260,110),await at(280,126),{steps:12});
      const moved = await fixture();
      assert.deepEqual((await state()).selected,[original.id]);
      for (const key of ['outer','inner']) for (const [i, point] of original[key].entries()) {
        assert.ok(Math.abs(moved[key][i].x-point.x-20)<2);
        assert.ok(Math.abs(moved[key][i].y-point.y-16)<2);
      }
    });
    for (const top of ['rail','smart']) await check(`15-selected-shift-drag-under-${top}`, async () => {
      await load(`
        const own=addFeature(p,'primary',[{x:60,y:150},{x:300,y:150},{x:540,y:150}],{style:{widthM:8}});
        const above=addFeature(p,${JSON.stringify(top === 'rail' ? 'rail' : 'secondary')},[{x:200,y:151},{x:380,y:151},{x:540,y:151}],
          ${top === 'smart' ? "{extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:8,backwardWidth:8,medianWidth:8}}}" : '{}'});
        window.__fixture={own:own.id,above:above.id};
      `, { lineDragAction:'insert', objectDragModifier:'shift', directionModifier:'' });
      const ids=await run('window.__fixture');
      await click(120,150);
      assert.deepEqual((await state()).selected,[ids.own]);
      const before=(await state()).featureNodes.find(f=>f.id===ids.own).points;
      await input.drag(await at(220,150),await at(240,162),{modifiers:['shift']});
      const after=await state();
      assert.deepEqual(after.selected,[ids.own],'drag near a higher stroke must keep the selected path alone');
      assert.equal(after.featureNodes.find(f=>f.id===ids.own).points.length,before.length,'a move gesture inserted a node');
      assert.ok(after.featureNodes.find(f=>f.id===ids.own).points.some((q,i)=>Math.hypot(q.x-before[i].x,q.y-before[i].y)>5),
        'the selected path must actually move');
      // A stationary modifier-click remains additive; it cannot be disabled
      // as a side effect of prioritising a drag on a selected path.
      await click(420,151,{modifiers:['control']});
      assert.equal((await state()).selected.length,2,'Ctrl click still adds another object');
      await click(420,151,{modifiers:['shift']});
      assert.deepEqual((await state()).selected,[ids.own],'Shift click still toggles the other object');
    });
    await check('09-engineering-exclusive-selection', async () => {
      await load(`const f=addFeature(p,'primary',[{x:80,y:150},{x:520,y:150}]);window.__fixture.road=f.id`);
      await click(220, 150);
      await button('#engineeringTool');
      await button('[data-engineering-guide="line"]');
      await click(120, 150); await click(500, 150);
      await button('[data-engineering-guide="select"]');
      await click(220, 150);
      const s = await state();
      const guides = await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#1378a1"]').length`);
      assert.equal(s.selected.length + Number(guides > 0), 1, 'one click must not leave both a map object and a guide selected');
      // Selected map nodes retain priority and must also clear guide selection.
      await click(80, 150);
      assert.ok((await state()).nodeCount > 0);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#1378a1"]').length`), 0);
    });
    await check('10-engineering-candidate-numbers', async () => {
      await load(''); await button('#engineeringTool');
      await button('[data-engineering-guide="line"]');
      await click(40, 70); await click(270, 70);
      await button('[data-engineering-guide="line"]');
      await click(400, 90); await click(400, 280);
      await button('[data-engineering-guide="spiral"]');
      await click(180, 70); await click(400, 200);
      await wait(600);
      assert.ok(await run(`document.querySelectorAll('.engineering-candidate').length`) >= 2);
      for (const number of ['2', '1']) {
        await input.key(number); await wait();
        assert.equal(await run(`document.querySelectorAll('.engineering-candidate')[${Number(number) - 1}].classList.contains('active')`), true);
        assert.equal(await run(`!!document.querySelector('.layer-picker')`), false);
      }
    });
    await check('11-disconnected-path-names', async () => {
      await load(`addFeature(p,'primary',[{x:80,y:150},{x:300,y:150},{x:520,y:150}],{name:'两段均保留道路名称'})`);
      await click(220, 150); await click(300, 150); await input.key('p'); await wait();
      const paths = (await state()).featureNodes;
      assert.equal(paths.length, 2);
      assert.ok(paths.every((f) => f.name === '两段均保留道路名称'));
    });
    for (const paste of [false, true]) for (const multiple of [false, true]) await check(`12-smart-conversion-${paste ? 'paste' : 'alt'}${multiple ? '-multiple' : ''}`, async () => {
      await load(`
        p.defaults.secondary={smartRoadEnabled:false,style:{widthM:7},properties:{oneway:'-1',lanes:3,maxspeed:60}};
        const f=addFeature(p,'primary',[{x:80,y:150},{x:300,y:150},{x:520,y:150}],{name:'转为普通路径',extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:12,backwardWidth:12,medianWidth:60,sideRight:true,sideType:'service',sideWidth:6,sideGap:12}}});
        connectSmartRoadCrossings(p,f);window.__fixture={source:f.id};
      `);
      await click(220, 150);
      if (multiple) {
        await click(220, 186, { modifiers: ['control'] });
        assert.equal((await state()).selected.length, 2);
      }
      if (paste) {
        await input.keyDown('Control'); await input.key('c'); await input.keyUp('Control');
        await button('[data-category="secondary"] .layer-name');
        await input.move(await at(220, 250));
        await input.keyDown('Control'); await input.key('v'); await input.keyUp('Control');
      } else {
        await input.key('Alt'); await input.key('4'); await input.key('Enter');
      }
      await wait(300);
      const s = await state();
      assert.equal(s.featureCount, 1, 'source and every derived path are removed');
      assert.equal(s.featureNodes[0].smart, false);
      assert.equal(s.featureNodes[0].part, null);
      assert.equal(s.featureNodes[0].category, 'secondary');
      assert.deepEqual(s.selected, [s.featureNodes[0].id]);
      assert.equal(await run(`document.querySelector('[data-road-width]')?.value`), '7');
      assert.equal(await run(`document.querySelector('[data-property="oneway"]')?.value`), '-1');
    });
    for (const mode of ['ordinary', 'smart-source', 'smart-parent-member', 'smart-member', 'smart-below']) {
      for (const gesture of ['click', 'node', 'context', 'drag']) {
        await check(`13-locked-${mode}-${gesture}`, async () => {
          await load(`
            let y=150;
            const smart=${JSON.stringify(mode)}!=='ordinary';
            let source;
            if(smart){source=addFeature(p,'primary',[{x:80,y:150},{x:300,y:150},{x:520,y:150}],{extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:12,backwardWidth:12,medianWidth:60,sideRight:true,sideType:'service',sideWidth:6,sideGap:12}}});connectSmartRoadCrossings(p,source);}
            if(['smart-member','smart-parent-member'].includes(${JSON.stringify(mode)})){
              const child=p.features.find(f=>f.extensions?.smartPart?.role==='side');
              if(!child)throw Error('missing side member');y=p.nodes[child.nodes[0]].y;
              if(${JSON.stringify(mode)}==='smart-parent-member'){child.structure='bridge';child.level=1;}
            }
            const below=addFeature(p,'secondary',[{x:80,y},{x:300,y},{x:520,y}],{style:{widthM:8},name:'可编辑道路'});
            if(${JSON.stringify(mode)}==='ordinary'||${JSON.stringify(mode)}==='smart-below')addFeature(p,'rail',[{x:80,y},{x:300,y},{x:520,y}],{style:{widthM:8},name:'锁定铁路'});
            p.extensions.layers={locked:[${JSON.stringify(mode)}==='ordinary'||${JSON.stringify(mode)}==='smart-below'?'rail':${JSON.stringify(mode)}==='smart-member'?'service':'primary']};
            window.__fixture={below:below.id,y,smart:source?.id};
          `, { lineDragAction: 'move', objectDragModifier: '', directionModifier: '' });
          const f = await run('window.__fixture');
          const expected = mode === 'smart-below' ? f.smart : f.below;
          if (gesture === 'node') {
            await click(220, f.y); await click(300, f.y);
            const s = await state(); assert.equal(s.nodeOwner, expected); assert.ok(s.nodeCount > 0);
          } else if (gesture === 'drag') {
            await input.drag(await at(220, f.y), await at(230, f.y + 10));
            const s = await state(); assert.deepEqual(s.selected, [expected]);
            const moved = s.featureNodes.find((g) => g.id === expected);
            assert.ok(moved.points.some((q) => q.y > f.y + 3));
            for (const g of s.featureNodes.filter((g) => mode === 'smart-below' ? g.category === 'rail' : g.id !== expected))
              assert.ok(!g.points.some((q) => Math.abs(q.y - (f.y + 10)) < 1), 'locked geometry must not move');
          } else {
            await click(220, f.y, gesture === 'context' ? { button: 'right' } : undefined);
            assert.deepEqual((await state()).selected, [expected]);
          }
        });
      }
    }
    for (const freeform of [false, true]) for (const scope of ['all', 'group', 'category']) {
      await check(`14-region-${freeform ? 'free' : 'box'}-${scope}`, async () => {
        await load(`
          const a=addFeature(p,'label_suburb',[{x:210,y:100}],{name:'测试城区'});
          const b=addFeature(p,'tree',[{x:400,y:110}]);
          const c=addFeature(p,'primary',[{x:150,y:200},{x:450,y:200}]);
          const d=addFeature(p,'secondary',[{x:150,y:230},{x:450,y:230}]);
          window.__fixture={label:a.id,point:b.id,road:c.id,other:d.id};
        `, { boxFreeform: freeform, boxFullyInside: true, boxSameLayer: scope !== 'all', boxSameSublayer: scope === 'category' });
        await button('[data-category="primary"] .layer-name');
        const points = [[100, 50], [500, 50], [500, 270], [100, 270], [100, 50]];
        if (freeform) {
          await input.move(await at(...points[0])); await input.down(await at(...points[0]));
          for (let i = 1; i < points.length; i++) {
            const [a, b] = [points[i - 1], points[i]];
            for (let j = 1; j <= 12; j++) { await input.move(await at(a[0] + (b[0] - a[0]) * j / 12, a[1] + (b[1] - a[1]) * j / 12), 1); await wait(8); }
          }
          await input.up(await at(...points.at(-1)));
        } else await input.drag(await at(100, 50), await at(500, 270));
        await wait();
        const ids = await run('window.__fixture');
        const expected = new Set(scope === 'all' ? Object.values(ids) : scope === 'group' ? [ids.road, ids.other] : [ids.road]);
        assert.deepEqual(new Set((await state()).selected), expected);
        await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
        await wait();
        assert.deepEqual(new Set((await state()).selected), expected, 'Select All uses the same layer filters as region selection');
      });
    }
    for (const mode of ['box', 'free', 'all']) await check(`16-selection-below-display-zoom-${mode}`, async () => {
      await load(`
        p.extensions.display.minZoom={primary:0,park:24,label_suburb:24};
        p.extensions.layers={hidden:['secondary'],locked:['rail']};
        const road=addFeature(p,'primary',[{x:160,y:170},{x:260,y:170}]);
        const land=addFeature(p,'park',[{x:300,y:75},{x:360,y:75},{x:360,y:135},{x:300,y:135}]);
        const label=addFeature(p,'label_suburb',[{x:415,y:215}],{name:'低缩放不可见地名'});
        const hidden=addFeature(p,'secondary',[{x:165,y:200},{x:245,y:200}]);
        const locked=addFeature(p,'rail',[{x:165,y:225},{x:245,y:225}]);
        const outside=addFeature(p,'primary',[{x:505,y:280},{x:625,y:280}]);
        window.__fixture={road:road.id,land:land.id,label:label.id,hidden:hidden.id,locked:locked.id,outside:outside.id};
      `, { lodEnabled: true, boxFreeform: mode === 'free', boxFullyInside: true });
      const ids = await run('window.__fixture');
      const painted = await run(`[...document.querySelectorAll('#scene [data-id]')].map(e=>e.dataset.id)`);
      assert.ok(painted.includes(ids.road), 'the road must be drawn at the current zoom');
      assert.ok(!painted.includes(ids.land) && !painted.includes(ids.label), 'the park and label must be below their display zoom');
      if (mode === 'all') {
        await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
      } else if (mode === 'free') {
        const corners = await Promise.all([[110, 45], [480, 45], [480, 260], [110, 260], [110, 45]].map(point => at(...point)));
        await input.move(corners[0]); await input.down(corners[0]);
        for (const corner of corners.slice(1)) { await input.move(corner, 12); await wait(45); }
        await input.up(corners.at(-1));
      } else {
        await input.drag(await at(110, 45), await at(480, 260));
      }
      await wait();
      const before = await state();
      const expected = [ids.road, ids.land, ids.label];
      if (mode === 'all') expected.push(ids.outside);
      assert.deepEqual(new Set(before.selected), new Set(expected));
      await input.keyDown('Shift'); await input.key('h'); await input.keyUp('Shift');
      await wait();
      const after = await state();
      const minPlusMax = mode === 'all' ? 160 + 625 : 160 + 415;
      for (const feature of before.featureNodes) {
        const points = after.featureNodes.find(entry => entry.id === feature.id).points;
        const expectedPoints = !expected.includes(feature.id) ? feature.points :
          feature.points.map(point => ({ ...point, x: minPlusMax - point.x }));
        assert.deepEqual(points, expectedPoints, feature.id);
      }
    });
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, failures }, null, 2));
    console.log('SELECTION_TRANSFER_RESULT', JSON.stringify({ output, passed: results.length - failures.length, failed: failures.length, failures }));
    clearTimeout(timer); app.exit(failures.length ? 1 : 0);
  } catch (error) { console.error(error); clearTimeout(timer); app.exit(1); }
}));
require("../../electron/main.cjs");
