const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test', 'drawing-refinements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code).catch(error => {
      error.message += '\nExpression: ' + code.slice(0, 300); throw error;
    }),
    input = await createNativeInput(wc), results = [],
    wait = (ms = 180) => new Promise(resolve => setTimeout(resolve, ms));
  const state = () => run('window.__ofmpInputDebug()');
  wc.on('console-message', (_, level, message) => { if (level >= 2) console.error('Renderer:', message); });
  const button = async selector => {
    const q = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    assert.ok(q, 'Missing ' + selector);
    await input.click(q); await wait();
  };
  const choose = async id => {
    const selector = '[data-category="' + id + '"] .layer-name';
    if (!await run(`!!document.querySelector(${JSON.stringify(selector)})`)) {
      const group = await run(`import('./src/editor/model/model.js').then(({category})=>category(${JSON.stringify(id)}, drawingFixture)?.group)`);
      await button('[data-layer-tab="' + group + '"]');
    }
    await button(selector);
  };
  const textButton = async (text, scope = 'body') => {
    const q=await run(`(()=>{const e=[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')].find(e=>e.getBoundingClientRect().width&&e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing visible button '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(q);await wait();
  };
  const at = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const load = async (extra = '') => {
    await input.key('Escape');
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.defaults.primary={smartRoadEnabled:false};window.drawingFixture=p;${extra};await window.__ofmpLoadProjectForTest(p)})()`);
    await wait();
  };
  const shot = async (name, selector = '#map', padding = 0) => {
    const box = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.x)-${padding}),y:Math.max(0,Math.floor(r.y)-${padding}),width:Math.min(innerWidth,Math.ceil(r.right)+${padding})-Math.max(0,Math.floor(r.x)-${padding}),height:Math.min(innerHeight,Math.ceil(r.bottom)+${padding})-Math.max(0,Math.floor(r.y)-${padding})}})()`);
    await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(box)).toPNG());
  };
  const check = async (name, action) => {
    if (process.env.OFMP_DRAW_FILTER && !name.includes(process.env.OFMP_DRAW_FILTER)) return;
    try { await action(); results.push({ name, pass: true }); }
    catch (error) { results.push({ name, pass: false, error: error.stack, state: await state() }); await shot(name.replace(/\W/g, '-') + '-failed'); }
    finally { await input.keyUp('Shift'); await input.keyUp('Control'); await input.keyUp('Alt'); }
    console.log(JSON.stringify(results.at(-1)));
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  };
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1500, 1000); wc.focus(); await wait(600);
    await check('smart road drag keeps the newly drawn side road attached', async () => {
      await load(`p.defaults.primary.smartRoadEnabled=true;
        p.defaults.street={smartRoadEnabled:false};
        const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
        const axis=addFeature(p,'primary',[{x:200,y:400},{x:450,y:400},{x:800,y:400}]);
        connectSmartRoadCrossings(p,axis);
        const member=p.features.find(f=>f.extensions?.smartPart?.parent===axis.id&&f.extensions.smartPart.band==='forward');
        window.junctionFixture={axis:axis.id,member:member.id,y:p.nodes[member.nodes[0]].y};`);
      const { axis, y } = await run('junctionFixture');
      const inspect = () => run(`(()=>{
        const p=drawingFixture,{axis,member}=junctionFixture;
        const source=p.features.find(f=>f.id===axis),child=p.features.find(f=>f.id===member),branch=p.features.find(f=>f.category==='street');
        const end=branch&&p.nodes[branch.nodes.at(-1)];
        return {axis:p.nodes[source.nodes[1]],end,
          matches:end&&child.nodes.some(n=>n!==branch.nodes.at(-1)&&Math.hypot(p.nodes[n].x-end.x,p.nodes[n].y-end.y)<1e-6),
          bound:child.nodes.some(n=>p.nodes[n].crossingPeers?.some(peer=>peer.endpoint&&peer.road===branch?.id))};
      })()`);
      await choose('street'); await input.key('Tab');
      await input.click(await at(520, y + 110)); await input.click(await at(520, y)); await input.key('Enter'); await wait();
      const before=await inspect();
      assert.ok(before.bound && before.matches, JSON.stringify(before));
      await input.click(await at(448,400));
      assert.ok((await state()).selected.includes(axis));
      await input.drag(await at(450,400),await at(450,305));
      const after=await inspect();
      assert.ok(Math.abs(after.axis.y-before.axis.y)>50, JSON.stringify(after));
      assert.ok(after.bound && after.matches && Math.abs(after.end.y-before.end.y)>30, JSON.stringify(after));
      const branchEnd = async () => (await state()).featureNodes.find(f=>f.category==='street').points.at(-1);
      await input.keyDown('Control'); await input.key('z'); await input.keyUp('Control'); await wait();
      assert.deepEqual(await branchEnd(), before.end);
      await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('z');
      await input.keyUp('Shift'); await input.keyUp('Control'); await wait();
      assert.deepEqual(await branchEnd(), after.end);
    });
    const checkHistoryStep = async (redo = false) => {
      await input.keyDown('Control');
      if (redo) await input.keyDown('Shift');
      await input.key('z');
      if (redo) await input.keyUp('Shift');
      await input.keyUp('Control');
      await wait();
      assert.doesNotMatch(await run("document.getElementById('toast').textContent"), /读取历史记录失败/);
    };
    await check('history undoes a member insertion immediately with the member selected', async () => {
      for (const persistent of [false, true]) {
        await load(`const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
          const {deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');
          const axis=addFeature(p,'primary',[{x:180,y:390},{x:820,y:390}],{
            extensions:{smartRoad:{enabled:true,version:2,mode:'divided',forwardWidth:10,backwardWidth:10,medianWidth:32}}});
          if (${persistent}) connectSmartRoadCrossings(p,axis);
          const scene=deriveSmartProject(p);
          const member=scene.features.find(f=>f.extensions?.smartPart?.parent===axis.id&&f.extensions.smartPart.band==='forward');
          window.directUndoFixture={y:scene.nodes[member.nodes[0]].y};`);
        const { y } = await run('directUndoFixture');
        await input.click(await at(470, y));
        const before = await state();
        assert.equal(before.selected.length, 1);
        const member = before.featureNodes.find(f => f.id === before.selected[0]);
        assert.equal(member?.part, 'main');
        await input.drag(await at(470, y), await at(470, y + 55));
        const inserted = await state();
        assert.deepEqual(inserted.selected, [member.id]);
        assert.equal(inserted.featureNodes.find(f => f.id === member.id).nodes, member.nodes + 1);
        await checkHistoryStep();
        const undone = await state();
        assert.deepEqual(undone.featureNodes, before.featureNodes);
        assert.deepEqual(undone.selected, [member.id]);
        await checkHistoryStep(true);
        assert.deepEqual((await state()).featureNodes, inserted.featureNodes);

        const added = inserted.featureNodes.find(f => f.id === member.id).points
          .find(point => !member.points.some(original => original.x === point.x && original.y === point.y));
        await input.drag(await at(added.x, added.y), await at(added.x + 18, added.y + 8));
        const moved = await state();
        const movedMember = moved.featureNodes.find(f => f.id === member.id);
        assert.equal(movedMember.nodes, member.nodes + 1);
        assert.notDeepEqual(movedMember.points, inserted.featureNodes.find(f => f.id === member.id).points);
        await checkHistoryStep();
        assert.deepEqual((await state()).featureNodes, inserted.featureNodes);
        await checkHistoryStep(true);
        assert.deepEqual((await state()).featureNodes, moved.featureNodes);
      }
    });
    await check('history restores a dragged member insertion with its smart centreline selected', async () => {
      await load(`p.defaults.primary.smartRoadEnabled=true;
        const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
        const axis=addFeature(p,'primary',[{x:180,y:390},{x:820,y:390}],{
          extensions:{smartRoad:{enabled:true,version:2,mode:'divided',forwardWidth:10,backwardWidth:10,medianWidth:32}}});
        connectSmartRoadCrossings(p,axis);
        const member=p.features.find(f=>f.extensions?.smartPart?.parent===axis.id&&f.extensions.smartPart.band==='forward');
        window.undoMemberFixture={axis:axis.id,member:member.id,y:p.nodes[member.nodes[0]].y};`);
      const { axis, member, y } = await run('undoMemberFixture');
      const read = async () => (await state()).featureNodes.find(f => f.id === member);
      const before = await read();
      await input.click(await at(470, y));
      assert.deepEqual((await state()).selected, [member]);
      await input.drag(await at(470, y), await at(470, y + 55));
      const inserted = await read();
      assert.equal(inserted.nodes, before.nodes + 1);
      await input.click(await at(370, 390));
      assert.deepEqual((await state()).selected, [axis]);
      await checkHistoryStep();
      assert.deepEqual(await read(), before);
      assert.deepEqual((await state()).selected, [axis]);
      await checkHistoryStep(true);
      assert.deepEqual(await read(), inserted);

      const extra = inserted.points.find(point => !before.points.some(p => p.x === point.x && p.y === point.y));
      await input.click(await at(extra.x, extra.y));
      await input.click(await at(extra.x, extra.y));
      assert.equal((await state()).nodeOwner, member);
      await input.key('Delete'); await wait();
      assert.deepEqual(await read(), before);
      await input.click(await at(370, 390));
      assert.deepEqual((await state()).selected, [axis]);
      await checkHistoryStep();
      assert.deepEqual(await read(), inserted);
      await checkHistoryStep(true);
      assert.deepEqual(await read(), before);
    });
    await check('history restores smart-road splits, joins and whole-object deletion', async () => {
      await load(`const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
        const axis=addFeature(p,'primary',[{x:150,y:410},{x:480,y:410},{x:810,y:410}],{
          extensions:{smartRoad:{enabled:true,version:2,mode:'divided',forwardWidth:10,backwardWidth:10,medianWidth:32}}});
        connectSmartRoadCrossings(p,axis);`);
      const geometry = async () => (await state()).featureNodes;
      const original = await geometry();
      await input.click(await at(330, 410));
      await input.click(await at(480, 410));
      await input.key('p'); await wait();
      const split = await geometry();
      assert.equal(split.filter(f => f.smart).length, 2);
      await checkHistoryStep();
      assert.deepEqual(await geometry(), original);
      await checkHistoryStep(true);
      assert.deepEqual(await geometry(), split);

      await input.click(await at(330, 410));
      await input.keyDown('Control'); await input.keyDown('Shift');
      await input.click(await at(650, 410));
      await input.keyUp('Shift'); await input.keyUp('Control');
      assert.equal((await state()).selected.length, 2);
      await input.key('j'); await wait();
      const joined = await geometry();
      assert.equal(joined.filter(f => f.smart).length, 1);
      await checkHistoryStep();
      assert.deepEqual(await geometry(), split);
      await checkHistoryStep(true);
      assert.deepEqual(await geometry(), joined);

      await input.click(await at(330, 410));
      await input.key('Delete'); await wait();
      const released = await geometry();
      assert.equal(released.length, 2);
      assert.ok(released.every(f => !f.smart && f.part === null));
      await checkHistoryStep();
      assert.deepEqual(await geometry(), joined);
      await checkHistoryStep(true);
      assert.deepEqual(await geometry(), released);

      await input.click(await at(330, released[0].points[0].y));
      assert.deepEqual((await state()).selected, [released[0].id]);
      await input.key('Delete'); await wait();
      assert.deepEqual(await geometry(), released.slice(1));
      await checkHistoryStep();
      assert.deepEqual(await geometry(), released);
      await checkHistoryStep(true);
      assert.deepEqual(await geometry(), released.slice(1));
    });
    await check('smart road drag after channelization moves its carriageways and connector ends', async () => {
      await load(`p.defaults.primary.smartRoadEnabled=true;
        const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');
        const a=addFeature(p,'primary',[{x:150,y:380},{x:375,y:380},{x:850,y:380}]);
        const b=addFeature(p,'primary',[{x:570,y:110},{x:570,y:670}]);
        connectSmartRoadCrossings(p,a);connectSmartRoadCrossings(p,b);
        window.channelAxes=[a.id,b.id];`);
      const axes = await run('channelAxes');
      await input.click(await at(375, 380));
      await input.keyDown('Control'); await input.keyDown('Shift');
      await input.click(await at(570, 230));
      await input.keyUp('Shift'); await input.keyUp('Control');
      assert.deepEqual((await state()).selected.sort(), axes.slice().sort());
      await button('[data-road-tool="road-connector"]');
      await input.move(await at(570, 380)); await wait();
      assert.equal(await run("document.querySelectorAll('[data-road-junction-preview] path').length"), 4);
      await input.key('Enter'); await wait();

      const read = () => run(`(()=>{
        const p=drawingFixture,[a,b]=channelAxes;
        const parts=id=>p.features.filter(f=>f.extensions?.smartPart?.parent===id)
          .map(f=>[f.id,f.nodes.map(n=>[p.nodes[n].x,p.nodes[n].y])]);
        const connectors=p.features.filter(f=>f.extensions?.generatedConnection);
        const contacts=id=>p.features.filter(f=>f.extensions?.smartPart?.parent===id)
          .flatMap(f=>f.nodes.flatMap(n=>(p.nodes[n].crossingPeers||[]).filter(v=>v.endpoint).map(v=>{
            const a=p.nodes[n],b=p.nodes[v.node];return [v.node,a.x,a.y,Math.hypot(a.x-b.x,a.y-b.y)];
          }))).sort((a,b)=>a[0].localeCompare(b[0]));
        return {a:parts(a),contacts:contacts(a),otherContacts:contacts(b),
          connectors:connectors.map(f=>f.id),axis:p.nodes[p.features.find(f=>f.id===a).nodes[1]]};
      })()`);
      const before = await read();
      assert.equal(before.connectors.length, 4);
      assert.equal(before.contacts.length, 4);
      assert.equal(before.otherContacts.length, 4);
      await input.click(await at(375, 380));
      assert.ok((await state()).selected.includes(axes[0]));
      await input.drag(await at(375, 380), await at(375, 300), { steps: 16 });
      const after = await read();
      assert.ok(Math.abs(after.axis.y - before.axis.y) > 60);
      assert.deepEqual(after.a.map(([id]) => id), before.a.map(([id]) => id));
      assert.notDeepEqual(after.a, before.a);
      assert.deepEqual(after.otherContacts, before.otherContacts);
      assert.deepEqual(after.contacts.map(q => q[0]), before.contacts.map(q => q[0]));
      assert.ok(after.contacts.every((q, i) => q[3] < 1e-6 && Math.abs(q[2] - before.contacts[i][2]) > 15),
        JSON.stringify({ before: before.contacts, after: after.contacts }));
      await shot('smart-channelization-after-drag');

      const geometry = async () => (await state()).featureNodes
        .filter(f => before.connectors.includes(f.id) || before.a.some(([id]) => id === f.id));
      const finalGeometry = await geometry();
      await input.keyDown('Control'); await input.key('z'); await input.keyUp('Control'); await wait();
      const restored = await geometry();
      assert.notDeepEqual(restored, finalGeometry);
      assert.equal(restored.length, finalGeometry.length);
      await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('z');
      await input.keyUp('Shift'); await input.keyUp('Control'); await wait();
      assert.deepEqual(await geometry(), finalGeometry);
    });
    await check('saved custom layers use the regular drawing tools', async () => {
      for (const [kind, places] of [
        ['custom_line', [[350, 350], [475, 350], [475, 475]]],
        ['custom_point', [[350, 350]]],
        ['custom_text', [[350, 350]]],
      ]) {
        await load(`const {saveObjectAsLayer}=await import('./src/editor/model/project-layers.js');
          const f=addFeature(p,'${kind}',[{x:100,y:100},{x:200,y:100}],{name:'原对象',
            style:{color:'#ab1234',...('${kind}'==='custom_line'?{widthPx:4}:{})}});
          window.testSavedLayer=saveObjectAsLayer(p,f,{group:'${kind === 'custom_text' ? '标记' : '自定义'}',name:'测试图层'}).layer.id;`);
        const id = await run('testSavedLayer');
        await choose(id);
        await input.key('Tab');
        await input.click(await at(...places[0]));
        if (kind === 'custom_line') {
          await input.click(await at(...places[1]));
          await input.move(await at(...places[2])); await wait();
          assert.ok(await run("!!document.querySelector('[data-smart-preview] [stroke=\"#ab1234\"]')"));
          await input.key('Enter');
        } else if (kind === 'custom_text') {
          assert.ok(await run("document.activeElement.id==='mapLabelEditor'"));
          await wc.debugger.sendCommand('Input.insertText', { text: '新增地名' });
          await input.key('Enter');
        }
        await wait();
        const features = (await state()).featureNodes.filter(f => f.category === id);
        assert.equal(features.length, 2, kind);
        if (kind === 'custom_text') assert.equal(features.at(-1).name, '新增地名');
      }
    });
    await check('map text caret and selection use the displayed typography', async () => {
      await load(`addFeature(p,'custom_text',[{x:520,y:400}],{name:'我方泛  ABC',
        label:{sizePx:28,weight:700,fontFamily:'Georgia, sans-serif',fontStyle:'italic',lineSpacing:8}});`);
      await input.click(await at(520, 400), { count: 2 });
      const read = () => run(`(()=>{
        const e=document.getElementById('mapLabelEditor'), svg=document.querySelector('#scene text[data-label]');
        const styles=getComputedStyle(e), painted=getComputedStyle(svg), matrix=svg.getScreenCTM();
        const rect=e.getBoundingClientRect(), svgSize=parseFloat(painted.fontSize)*Math.hypot(matrix.a,matrix.b);
        return {focus:document.activeElement===e, font:styles.fontFamily, svgFont:painted.fontFamily,
          size:parseFloat(styles.fontSize),svgSize,style:styles.fontStyle,svgStyle:painted.fontStyle,
          lineHeight:parseFloat(styles.lineHeight),height:rect.height,svgWhitespace:painted.whiteSpace,
          text:e.value, left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom};
      })()`);
      const before = await read();
      assert.ok(before.focus);
      assert.equal(before.font, before.svgFont);
      assert.equal(before.style, before.svgStyle);
      assert.equal(before.svgWhitespace, 'pre');
      assert.ok(Math.abs(before.svgSize - before.size) < .5, JSON.stringify(before));
      const position = await run(`(()=>{
        const e=document.querySelector('#mapLabelEditor'),span=document.querySelector('#scene text[data-label] tspan');
        const q=span.getEndPositionOfChar(1).matrixTransform(span.getScreenCTM());
        const rect=e.getBoundingClientRect();
        return{x:q.x,y:(rect.top+rect.bottom)/2};
      })()`);
      await input.click(position);
      assert.equal(await run('document.getElementById("mapLabelEditor").selectionStart'), 2);
      await input.keyDown('Shift'); await input.key('ArrowLeft'); await input.keyUp('Shift');
      assert.deepEqual(await run(`(()=>{const e=document.getElementById('mapLabelEditor');return[e.selectionStart,e.selectionEnd]})()`), [1, 2]);
      await shot('map-text-selection-aligned', '#mapLabelEditorWrap', 22);
      await wc.debugger.sendCommand('Input.insertText', { text: '法' });
      await input.key('Enter'); await wait();
      assert.equal((await state()).featureNodes.find(f => f.category === 'custom_text').name, '我法泛  ABC');

      const multiline = '上行\n下行文字';
      await load(`const {saveObjectAsLayer}=await import('./src/editor/model/project-layers.js');
        const f=addFeature(p,'custom_text',[{x:520,y:400}],{name:${JSON.stringify(multiline)},
          label:{sizePx:24,weight:700,lineSpacing:12,angle:25}});
        saveObjectAsLayer(p,f,{group:'标记',name:'旋转文字图层'});`);
      await input.click(await at(520, 400), { count: 2 });
      const secondLine = await run(`(()=>{
        const e=document.getElementById('mapLabelEditor');
        const span=document.querySelectorAll('#scene text[data-label] tspan')[1];
        const q=span.getEndPositionOfChar(1).matrixTransform(span.getScreenCTM());
        return {x:q.x,y:q.y,active:document.activeElement===e,lineHeight:parseFloat(getComputedStyle(e).lineHeight)};
      })()`);
      assert.ok(secondLine.active);
      assert.ok(Math.abs(secondLine.lineHeight - 36) < .5);
      await input.click({ x: secondLine.x, y: secondLine.y });
      assert.equal(await run('document.getElementById("mapLabelEditor").selectionStart'), 5);
      await input.key('Escape');
    });
    await check('drawing metrics follow the ordinary line and polygon previews', async () => {
      const readout = () => run("document.querySelector('[data-drawing-metrics] text:last-child')?.textContent ?? null");
      for (const [category, distance, bearing] of [
        ['primary', false, false], ['primary', true, false], ['water', false, true], ['water', true, true],
      ]) {
        await load(`Object.assign(p.extensions.display,{showDrawingDistance:${distance},showDrawingBearing:${bearing}})`);
        await choose(category); await input.key('Tab');
        await input.click(await at(300, 350)); await input.move(await at(450, 350)); await wait();
        const label = await readout();
        if (!distance && !bearing) assert.equal(label, null);
        else {
          assert.equal(label.includes(' m'), distance);
          assert.equal(label.includes(' °'), bearing);
          if (distance) assert.ok(Math.abs(parseFloat(label) - 150) < 2, label);
          if (bearing) assert.match(label, /90\.0 °$/);
        }
        await input.key('Escape'); await wait();
        assert.equal(await readout(), null);
      }
    });
    for (const category of ['primary', 'water']) for (const finish of ['Enter', 'Escape'])
      await check(`${category} draft ${finish} commits all clicked vertices`, async () => {
        await load(); await choose(category); await input.key('Tab');
        for (const p of [[200, 250], [600, 250], [500, 450]]) { await input.click(await at(...p)); await wait(); }
        await input.key(finish); await wait();
        const s = await state(); assert.equal(s.featureCount, 1, JSON.stringify(s));
        assert.equal(s.featureNodes[0].nodes, 3); assert.equal(s.tool, 'select');
        assert.deepEqual(s.selected, [s.featureNodes[0].id]);
      });
    for (const start of [false, true]) for (const finish of ['Enter', 'Escape'])
      await check(`continuation ${start ? 'start' : 'end'} ${finish} commits and preserves existing vertices`, async () => {
        await load(`addFeature(p,'primary',[{x:300,y:350},{x:600,y:350}]);`);
        await choose('primary'); await input.click(await at(450, 350));
        await input.move(await at(start ? 300 : 600, 350)); await input.key('Tab');
        await input.click(await at(start ? 150 : 750, 350)); await wait();
        await input.key(finish); await wait();
        const s = await state(), f = s.featureNodes[0]; assert.equal(f.nodes, 3, JSON.stringify(s));
        assert.ok(f.points.some(q => Math.abs(q.x - 300) < 1 && Math.abs(q.y - 350) < 1));
        assert.ok(f.points.some(q => Math.abs(q.x - 600) < 1 && Math.abs(q.y - 350) < 1));
        assert.equal(s.tool, 'select'); assert.deepEqual(s.selected, [f.id]);
      });
    await check('new place text Escape saves the entered name and exits drawing',async()=>{
      await load();await choose('label_suburb');await input.key('Tab');
      await input.click(await at(450,350));await wait();
      const editor = () => run(`(()=>{const e=document.getElementById('mapLabelEditor');const r=e.getBoundingClientRect();return{active:document.activeElement?.id,hidden:e.hidden,value:e.value,rect:r.toJSON()}})()`);
      const placed = await editor();
      assert.equal(placed.active, 'mapLabelEditor', JSON.stringify({ placed, state: await state() }));
      await wc.debugger.sendCommand('Input.insertText',{text:'保存的地名'});
      assert.equal((await editor()).value, '保存的地名');
      await input.key('Escape');await wait();
      const s=await state();assert.equal(s.featureCount,1,JSON.stringify(s));
      assert.equal(s.featureNodes[0].name,'保存的地名');assert.equal(s.tool,'select');
    });
    await check('smart drawing intersects both starting and ending target paths through native clicks',async()=>{
      await load(`addFeature(p,'primary',[{x:200,y:100},{x:400,y:700}]);addFeature(p,'primary',[{x:700,y:100},{x:900,y:700}]);p.defaults.primary.smartRoadEnabled=true;`);
      await choose('primary');await input.key('Tab');
      await input.click(await at(300,400));await input.click(await at(800,400));await input.key('Enter');await wait();
      const s=await state();assert.equal(s.featureCount,5,JSON.stringify(s));
      assert.equal(s.featureNodes.filter(f=>f.smart).length,1);
      assert.equal(s.featureNodes.filter(f=>f.part==='main').length,2);
      const ends=await run(`(async()=>{const{deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const p=window.drawingFixture,parent=p.features.find(f=>f.extensions?.smartRoad?.enabled),scene=deriveSmartProject(p);return{count:p.features.length,targets:parent.extensions.smartEndTargets,ends:scene.features.filter(f=>f.extensions?.smartPart?.parent===parent.id&&f.geometry==='line').map(f=>({a:scene.nodes[f.nodes[0]],b:scene.nodes[f.nodes.at(-1)]}))}})()`);
      assert.equal(ends.count,5);assert.ok(ends.targets.start&&ends.targets.end);assert.equal(ends.ends.length,2);
      for(const {a,b}of ends.ends){assert.ok(Math.abs(a.x-300-(a.y-400)/3)<1e-6);assert.ok(Math.abs(b.x-800-(b.y-400)/3)<1e-6);}
      await shot('smart-start-end-targets');
    });
    const circleLayer = `p.extensions.customLayers=[{id:'custom_test_circle',name:'测试圆形图层',group:'自定义',geometry:'polygon',order:20,drawMode:'circle'}]`;
    await check('custom circle layer uses engineering radius interaction and commits a circle object', async () => {
      await load(circleLayer + ';p.extensions.display.showDrawingDistance=true'); await choose('custom_test_circle'); await input.key('Tab');
      await input.click(await at(400, 350)); await input.move(await at(550, 350)); await wait();
      assert.ok(await run(`!!document.querySelector('.engineering-radius-prompt:not([hidden]) input')`));
      assert.equal(await run("!!document.querySelector('[data-drawing-metrics]')"), false);
      await shot('circle-radius', '.engineering-radius-prompt:not([hidden])');
      await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: '120' }); await input.key('Enter'); await wait();
      const s = await state(); assert.equal(s.featureCount, 1, JSON.stringify(s));
      assert.equal(s.featureNodes[0].category, 'custom_test_circle');
      for (const q of s.featureNodes[0].points) assert.ok(Math.abs(Math.hypot(q.x - 400, q.y - 350) - 120) < 1);
      await shot('circle-object');
    });
    await check('custom circle has no toolbar and Escape commits the center-radius preview', async () => {
      await load(circleLayer); await choose('custom_test_circle'); await input.key('Tab');
      assert.equal(await run(`!!document.getElementById('customCircleOptions')`),false);
      await input.click(await at(500,350)); await input.move(await at(650,350)); await wait();
      const radius=await run(`document.querySelector('[data-circle-construction] circle')?.getAttribute('r')`);
      assert.ok(Math.abs(Number(radius)-150)<1,String(radius));
      await shot('circle-center-radius-preview', '[data-circle-construction]', 6); await input.key('Escape'); await wait();
      const s=await state();assert.equal(s.featureCount,1,JSON.stringify(s));
      for(const q of s.featureNodes[0].points) assert.ok(Math.abs(Math.hypot(q.x-500,q.y-350)-150)<1);
      assert.equal(s.tool,'select');
    });
    await check('roundabout uses the current area or line layer', async () => {
      await load();
      for (const [category, y, geometry] of [['custom_polygon', 280, 'polygon'], ['custom_line', 500, 'line']]) {
        await choose(category);
        await button('[data-road-tool="road-roundabout"]');
        await input.click(await at(450, y));
        await input.move(await at(530, y));
        await wait();
        assert.ok(await run(`!!document.querySelector('[data-road-junction-preview="road-roundabout"] path')`));
        await input.click(await at(530, y));
        await wait();
        const feature = await run('drawingFixture.features.at(-1)');
        assert.equal(feature.category, category);
        assert.equal(feature.geometry, geometry);
        assert.equal(feature.nodes[0] === feature.nodes.at(-1), geometry === 'line');
        assert.equal(feature.properties.junction, undefined);
        assert.ok(Math.abs(feature.extensions.circle.radius - 80) < 2);
      }
      assert.equal(await run(`!!document.querySelector('[data-category="custom_circle"]')`), false);
    });
    await check('smart selection joins both derived roads using the ordinary join transaction', async () => {
      await load(`const path=[{x:600,y:100},{x:600,y:700}];const base=addFeature(p,'primary',path,{properties:{oneway:'yes'}});p.defaults.primary.smartRoadEnabled=true;const source=addFeature(p,'primary',[{x:100,y:400},{x:600,y:400,targetPath:path}]);window.drawIds={base:base.id,source:source.id};`);
      await input.click(await at(350,400));
      await input.keyDown('Shift');await input.click(await at(600,250));await input.keyUp('Shift');
      const before=await state();assert.equal(before.selected.length,2,JSON.stringify(before));
      await button('[data-road-tool="road-join"]');await input.move(await at(600,400));await wait();
      assert.equal(await run(`document.querySelector('[data-road-junction-preview]')?.querySelectorAll('path').length`),2);
      assert.equal((await state()).featureCount,2,'preview must not persist generated members');
      await shot('smart-join-preview'); await textButton('确认','.inspector');
      const s=await state();assert.equal(s.featureNodes.filter(f=>f.part==='main').length,2,JSON.stringify(s));
      assert.equal(s.selected.length,2);
      assert.deepEqual(s.featureNodes.find(f=>f.smart).points,[{x:100,y:400},{x:600,y:400}]);
    });
    await check('smart selection channelizes all four derived carriageways', async () => {
      await load(`p.defaults.primary.smartRoadEnabled=true;addFeature(p,'primary',[{x:150,y:400},{x:850,y:400}]);addFeature(p,'primary',[{x:500,y:100},{x:500,y:700}]);`);
      await input.click(await at(300,400));await input.keyDown('Shift');
      await input.click(await at(500,250));await input.keyUp('Shift');
      await button('[data-road-tool="road-connector"]');await input.move(await at(500,400));await wait();
      assert.equal(await run(`document.querySelector('[data-road-junction-preview]')?.querySelectorAll('path').length`),4);
      await shot('smart-channel-preview');await textButton('确认','.inspector');
      const s=await state();assert.equal(s.featureNodes.filter(f=>f.part==='main').length,4,JSON.stringify(s));
      assert.equal(s.featureNodes.filter(f=>f.category==='primary_link').length,4,JSON.stringify(s));
    });
    await check('Alt closed area to trunk ramp uses destination memory and closes the ring', async () => {
      await load(`p.defaults.trunk_link={smartRoadEnabled:false,style:{widthM:9},properties:{lanes:1}};addFeature(p,'water',[{x:250,y:250},{x:650,y:250},{x:650,y:550},{x:250,y:550}]);`);
      await input.click(await at(250,400));assert.equal((await state()).selected.length,1);
      await input.keyDown('Alt');await choose('trunk_link');await input.keyUp('Alt');await wait();
      const s=await state();assert.equal(s.featureNodes[0].category,'trunk_link',JSON.stringify(s));
      assert.equal(s.featureNodes[0].nodes,5);assert.deepEqual(s.featureNodes[0].points[0],s.featureNodes[0].points.at(-1));
      const id=s.featureNodes[0].id;
      assert.equal(await run(`document.querySelector('#scene [data-id="${id}"] path[stroke-width]')?.getAttribute('stroke-width')`),'9');
      await shot('area-to-ramp');
    });
    await check('checkbox conversion persists carriageways and deleting one keeps the other', async () => {
      await load(`addFeature(p,'primary',[{x:150,y:400},{x:850,y:400}],{style:{widthM:50}});`);
      await input.click(await at(420,400)); await wait();
      await button('#properties [data-smart-road-enabled]');
      const family = () => run(`window.drawingFixture.features.map(f=>({
        id:f.id,parent:f.extensions?.smartPart?.parent,band:f.extensions?.smartPart?.band,
        materialized:f.extensions?.smartPart?.materialized,smart:f.extensions?.smartRoad?.enabled,
        points:f.nodes.map(id=>window.drawingFixture.nodes[id]) }))`);
      const saved = await family();
      const source = saved.find(f=>f.smart);
      const members = saved.filter(f=>f.parent === source.id);
      assert.deepEqual(members.map(f=>f.band).sort(), ['backward','forward']);
      assert.ok(members.every(f=>f.materialized));
      const [removed, kept] = members;
      await input.click(await at(450,500));
      const click = { x:450, y:removed.points[0].y };
      await input.click(await at(click.x,click.y)); await wait();
      assert.deepEqual((await state()).selected, [removed.id]);
      await input.key('Delete'); await wait();
      const final = await family();
      assert.deepEqual(final.map(f=>f.id),[kept.id]);
      assert.deepEqual(final[0].points,kept.points);
    });
    for(const z of [16.1,17.1,18.1]) await check(`OSM simplified facility actual pixels z${z}`,async()=>{
      await load(`const scale=2**${z}/156543.033928,r=document.getElementById('map').getBoundingClientRect();p.extent={width:r.width/(scale*1.12),height:r.height/(scale*1.12)};p.extensions.display.lodEnabled=true;const ids=['bus_stop','dentist','restaurant','cafe','ice_cream','parcel_locker','convenience','bakery','bicycle','nursing_home','tree','fountain','bar','pub'];for(let i=0;i<ids.length;i++)addFeature(p,ids[i],[{x:(100+i%6*115)/scale,y:(120+Math.floor(i/6)*150)/scale}],{name:ids[i]});`);
      const zoom=await run(`Math.log2(document.getElementById('map').getScreenCTM().a*156543.033928)`);assert.ok(Math.abs(zoom-z)<.02,String(zoom));
      const s=await state();
      for(const id of z<17?['bus_stop']:z<18?['dentist','restaurant','cafe','ice_cream','parcel_locker','convenience','bakery','bicycle']:['nursing_home']) {
        const fid=s.featureNodes.find(f=>f.category===id).id;
        const size=await run(`(()=>{const e=document.querySelector('#scene [data-id="${fid}"] [data-icon-simplified]');return e?{width:e.getBoundingClientRect().width,shape:e.getAttribute('data-icon-simplified')}:null})()`);
        assert.ok(size,`${id} missing simplified icon`);assert.ok(Math.abs(size.width-(id==='nursing_home'?6:4))<.1,JSON.stringify({id,size}));
      }
      await shot('osm-facilities-z'+z, '#scene');
    });
    await check('project road display settings expose the arrow threshold and omit retired controls',async()=>{
      await load(`addFeature(p,'primary',[{x:100,y:400},{x:900,y:400}],{properties:{oneway:'yes'}});`);
      assert.ok(await run(`document.querySelectorAll('#scene [data-direction]').length`));
      await input.keyDown('Control');await input.key(',');await input.keyUp('Control');await wait();
      await textButton('道路','#projectSettings');
      assert.equal(await run(`document.querySelector('#projectSettings #arrowMinZoom').value`),'17');
      for(const id of ['roadZoomOffset','bridgeMinZoom','railSimplifyZoom','labelSpacingPx','arrowSpacingPx','roadEdgePx','lodEnabled','labelCollision'])
        assert.equal(await run(`!!document.querySelector('#projectSettings #${id}')`),false,id);
      await shot('road-display-settings','#projectSettings');
      for(const [zoom,visible] of [[19,false],[15,true]]) {
        await button('#projectSettings #arrowMinZoom');await input.keyDown('Control');await input.key('a');await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText',{text:String(zoom)});await input.key('Tab');await wait();
        assert.equal(await run(`document.querySelectorAll('#scene [data-direction]').length>0`),visible,'live arrow threshold z'+zoom);
      }
      await textButton('应用','#projectSettings');
      assert.ok(await run(`document.querySelectorAll('#scene [data-direction]').length`));
    });
    console.log(JSON.stringify({ output, tests: results.length, failed: results.filter(r => !r.pass).length }));
    clearTimeout(timeout); app.exit(results.some(r => !r.pass) ? 1 : 0);
  } catch (error) { console.error(error.stack); clearTimeout(timeout); app.exit(1); }
}));
require('../../electron/main.cjs');
