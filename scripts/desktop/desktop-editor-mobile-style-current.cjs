const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/editor-mobile-style-2026-11-01/native-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      errors = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (_, level, message) => {
      if (level === 3 || message.startsWith('Camera render failed:')) errors.push(message);
    });
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 500; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error('timeout ' + expression);
    };
    const center = (selector, text) =>
      run(
        `(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})],e=${text ? `es.find(e=>(e.querySelector(':scope > span')?.textContent||e.textContent).trim()===${JSON.stringify(text)})` : 'es[0]'};if(!e)throw Error('missing '+${JSON.stringify(selector + ' ' + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (s, t) => {
      await input.click(await center(s, t));
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const choose = async (s, value) => {
      const index = await run(
        `[...document.querySelector(${JSON.stringify(s)}).options].findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(index >= 0, s + ' ' + value);
      const modal = await run(`!!document.querySelector(${JSON.stringify(s)}).closest('dialog[open]')`);
      await click(s);
      if (!modal) {
        const count = await run(`document.querySelector(${JSON.stringify(s)}).options.length`);
        assert.ok(index === 0 || index === count - 1, 'outside-modal selection uses one native end-point key');
        await input.key(index === 0 ? 'Home' : 'End');
        const focused = await run(`document.activeElement===document.querySelector(${JSON.stringify(s)})`);
        if (focused) await input.key('Enter');
      } else {
        await input.key('Home');
        for (let i = 0; i < index; i++) await input.key('ArrowDown');
        await input.key('Tab');
      }
      await wait(200);

      assert.equal(
        await run(`document.querySelector(${JSON.stringify(s)}).value`),
        s.includes('添加') ? '' : value,
        'native select must commit its selected option',
      );
    };
    const setNumber = async (s, value) => {
      await click(s);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', {
        text: String(value),
      });
      await input.key('Tab');
      await wait(120);
    };
    const shot = async (name, selector) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      wc.invalidate();
      await wait(100);
      let rect;
      if (selector)
        rect = await run(
          `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(rect)).toPNG());
    };
    const load = async (body = '') => {
      for (let i = 0; i < 3 && (await run('!!document.querySelector("dialog[open]")')); i++) await input.key('Escape');
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:700};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await wait(500);
    };
    const rect = (x, y, w, h) => `[{x:${x},y:${y}},{x:${x + w},y:${y}},{x:${x + w},y:${y + h}},{x:${x},y:${y + h}}]`;
    const context = `addFeature(p,'park',${rect(20, 300, 960, 380)},{id:'park'});for(const y of [350,450,550,625])addFeature(p,'footway',[{x:40,y},{x:960,y}],{extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',${rect(450, 400, 100, 150)});addFeature(p,'water',${rect(700, 400, 100, 150)});`;
    const check = async (name, fn) => {
      if (process.env.OFMP_MOBILE_STYLE_CASE && !name.startsWith(process.env.OFMP_MOBILE_STYLE_CASE)) return;
      console.log('START ' + name);
      try {
        results.push({ name, pass: true, ...(await fn()) });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length);
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
    };
    const chord = async (binding) => {
      const parts = binding.split('+'),
        key = parts.pop(),
        modifiers = parts.map((k) => ({ ctrl: 'Control', shift: 'Shift', alt: 'Alt' })[k]);
      for (const modifier of modifiers) await input.keyDown(modifier);
      await input.key(key);
      for (const modifier of modifiers.reverse()) await input.keyUp(modifier);
      await wait(180);
    };
    const upload = async (selector, file) => {
      console.log('IMPORT', selector);
      await wc.debugger.sendCommand('Page.enable');
      await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', {
        enabled: true,
      });
      const chosen = new Promise((resolve, reject) => {
        const listener = async (_event, method, params) => {
          if (method === 'Page.fileChooserOpened') {
            wc.debugger.removeListener('message', listener);
            try {
              await wc.debugger.sendCommand('DOM.setFileInputFiles', {
                files: [file],
                backendNodeId: params.backendNodeId,
              });
              resolve();
            } catch (error) {
              reject(error);
            }
          }
        };
        wc.debugger.on('message', listener);
      });
      let timeout;
      try {
        await Promise.race([
          (async () => {
            await click(selector);
            await chosen;
          })(),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('File chooser did not finish: ' + selector)), 15000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      await wait(180);
      console.log('IMPORTED', selector);
    };
    const openStyle = async () => {
      await click('.property-tabs button', '图层');
      await click('.layer-style-button');
      await until('!!document.querySelector("#layerStyle[open]")');
    };
    const more = async (action) => {
      await click('#editActionsTool');
      await click('[data-touch-action="' + action + '"]');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1100);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(500);
      await check('layer style title and all opacity controls use percentages', async () => {
        await load(`p.styles.park={color:'#d3eadb',opacity:.63,edgeColor:'#607d69',areaStrokeWidthPx:1,
          areaStrokeOpacity:.28,areaIcon:{enabled:true,opacity:.4},label:{opacity:.7},
          fillPattern:{type:'dots',color:'#558866',size:10,opacity:.68,background:'#eef4ee',backgroundOpacity:.75}};
          p.extensions.display.styleRanges.park=[{minZoom:13,maxZoom:18,style:{label:{opacity:.35},
            areaIcon:{opacity:.36},fillPattern:{opacity:.44,backgroundOpacity:.45},areaStrokeOpacity:.46,opacity:.47}}];
          addFeature(p,'park',${rect(100,100,500,320)});`);
        await input.click(await at(350, 100));
        await openStyle();
        assert.equal(await run(`document.querySelector('#layerStyle .dialog-heading h2').textContent`),'图层样式');
        const bounds = id => run(`(()=>{const el=document.getElementById('${id}');return [+el.value,+el.min,+el.max,el.closest('label').querySelector('span').textContent]})()`);
        for (const [tab, ids] of [
          ['基础',[['opacity',63,80]]],
          ['填充',[['areaStrokeOpacity',28,29],['textureOpacity',68,67],['textureBackgroundOpacity',75,76]]],
          ['图标',[['areaIconOpacity',40,41]]],
          ['文字',[['labelOpacity',70,71]]],
        ]) {
          await click('#layerStyle .form-tabs button',tab);
          for (const [id, before, after] of ids) {
            const [value,min,max,caption] = await bounds(id);
            assert.deepEqual([value,min,max],[before,0,100]);
            assert.match(caption,/不透明度 \/ %$/);
            await setNumber('#'+id,after);
          }
        }
        await click('#layerStyle .form-tabs button','显示级别');
        await click('.style-range-toggle');
        const range = '[data-range-field="fillPattern.backgroundOpacity"]';
        assert.equal(await run(`document.querySelector('${range}').value`),'45');
        assert.equal(await run(`document.querySelector('${range}').max`),'100');
        await setNumber(range, 25.5);
        await click('#layerStyle button','应用');
        await until(`!document.querySelector('#layerStyle[open]')`);
        const stored = await run(`(()=>{const s=fixture.styles.park,r=fixture.extensions.display.styleRanges.park;
          return [s.opacity,s.areaStrokeOpacity,s.areaIcon.opacity,s.label.opacity,s.fillPattern.opacity,s.fillPattern.backgroundOpacity,r.find(row=>row.minZoom===13).style.fillPattern.backgroundOpacity];})()`);
        assert.deepEqual(stored,[.8,.29,.41,.71,.67,.76,.255]);

        await load(`p.styles.primary.casingOpacity=.33;addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{extensions:{smartRoad:{enabled:false}}});`);
        await input.click(await at(400,350)); await openStyle();
        await click('#layerStyle .form-tabs button','线条');
        assert.deepEqual((await bounds('casingOpacity')).slice(0,3),[33,0,100]);
        await setNumber('#casingOpacity',68);
        await click('#layerStyle button','应用');
        await until(`!document.querySelector('#layerStyle[open]')`);
        assert.equal(await run(`fixture.styles.primary.casingOpacity`),.68);
      });
      await check('custom layer cards have only Draw, ordinary layer actions use the available width', async () => {
        await load(`addFeature(p,'custom_line',[{x:100,y:180},{x:450,y:180},{x:800,y:350}],{id:'custom'});`);
        await input.click(await at(400, 180));
        console.log('CUSTOM_SELECTION', await run('__ofmpInputDebug()'));
        await click('.property-tabs button', '图层');
        const custom = await run(
          `(()=>{const card=document.querySelector('.layer-property-actions');return{buttons:[...card.querySelectorAll('button')].map(b=>b.textContent.trim()),width:card.getBoundingClientRect().width,buttonWidth:card.querySelector('button').getBoundingClientRect().width,defaults:document.querySelectorAll('[id^="defaultProperties-"]').length}})()`,
        );
        assert.equal(custom.buttons.length, 1);
        assert.ok(custom.buttons[0].includes('绘制自定义线'));
        assert.ok(custom.buttonWidth > custom.width * 0.95);
        assert.equal(custom.defaults, 0);
        await shot('custom-card');
        await load(`addFeature(p,'park',${rect(100, 100, 600, 400)},{id:'park'});`);
        await input.click(await at(100, 280));
        await click('.property-tabs button', '图层');
        const buttons = await run(
          `[...document.querySelectorAll('.layer-property-actions button')].map(b=>({text:b.textContent.trim(),width:b.getBoundingClientRect().width}))`,
        );
        assert.deepEqual(buttons.map(button => button.text), ['图层样式', '类别样式']);
        assert.ok(Math.abs(buttons[0].width - buttons[1].width) < 1);
        return { custom, buttons };
      });
      await check('category style edits common values and preserves individual water rules', async () => {
        const setup = `const ids=['river','stream','canal','drain','ditch'];for(const [i,id] of ids.entries()){
          Object.assign(p.styles[id],{opacity:.72,color:i===0?'#224477':'#446699'});
          p.extensions.display.styleRanges[id]=[{minZoom:15,maxZoom:24,style:{opacity:COMMON ? .7 : i*.03+.6}}];
        }addFeature(p,'river',[{x:110,y:350},{x:900,y:350}]);`;
        const openCategory = async () => {
          await click('.property-tabs button','图层');
          await click('.category-style-button');
          assert.equal(await run(`document.querySelector('#layerStyle h2').textContent`),'类别样式');
        };
        const applyCategory = async () => {
          await click('#layerStyle button','应用');
          assert.equal(await run(`document.querySelector('#layerStyle[open] .form-error')?.textContent || ''`),'');
          await until(`!document.querySelector('#layerStyle[open]')`);
        };
        const data = () => run(`(()=>{const p=fixture,ids=['river','stream','canal','drain','ditch'];return{layers:ids.map(id=>({style:p.styles[id],rules:p.extensions.display.styleRanges[id]})),other:[p.styles.water,p.styles.island]}})()`);
        await load(setup.replace('COMMON','false'));
        await input.click(await at(430,350));await openCategory();
        const before = await data();
        assert.equal(await run(`document.querySelector('#opacity').value`),'72');
        await click('#layerStyle .form-tabs button','线条');
        assert.equal(await run(`document.querySelector('#color').value`),'');
        assert.equal(await run(`document.querySelector('.width-rule-preview')`),null);
        await setNumber('#color','#116688');
        await click('#layerStyle .form-tabs button','显示级别');
        assert.equal(await run(`document.querySelectorAll('.style-range-row').length`),0);
        await shot('category-style-mixed-ranges','#layerStyle');
        await click('.style-range-editor > button');
        await click('.style-range-toggle');
        await choose('[data-range-scope=default] select[aria-label="添加外观属性"]','opacity');
        await setNumber('[data-range-scope=default] [data-range-field=opacity]',35);
        await applyCategory();
        const after = await data();
        assert.deepEqual(after.other,before.other);
        for (const [index,{style,rules}] of after.layers.entries()) {
          assert.equal(style.color,'#116688');
          assert.equal(style.opacity,.72);
          assert.equal(rules.length,2);
          assert.deepEqual(rules[0],before.layers[index].rules[0]);
          assert.equal(rules[1].style.opacity,.35);
        }
        assert.deepEqual(await run(`(async()=>{const {validateProject}=await import('./src/editor/model/model.js');const {resolvedStyle}=await import('./src/editor/model/style-resolver.js');const p=validateProject(JSON.parse(JSON.stringify(fixture)));return ['river','stream','canal','drain','ditch'].map(category=>[p.extensions.display.styleRanges[category].length,resolvedStyle(p,{category,geometry:'line'},18.5).opacity])})()`),Array.from({length:5},()=>[2,.35]));

        await load(setup.replace('COMMON','true'));
        await input.click(await at(430,350));await openCategory();
        await click('#layerStyle .form-tabs button','显示级别');
        assert.equal(await run(`document.querySelectorAll('.style-range-row').length`),1);
        await click('.style-range-toggle');
        await setNumber('[data-range-scope=default] [data-range-field=opacity]',55);
        await applyCategory();
        assert.ok((await data()).layers.every(layer=>layer.rules[0].style.opacity===.55));
        await openCategory();await click('#layerStyle .form-tabs button','显示级别');
        await click('.style-range-header button[aria-label="删除区间"]');
        await applyCategory();
        assert.ok((await data()).layers.every(layer=>layer.rules.length===0));
      });
      await check('delete nodes immediately from selection or by pointing at an unselected path', async () => {
        await load(
          `addFeature(p,'custom_line',[{x:100,y:180},{x:300,y:180},{x:500,y:220},{x:800,y:220}],{id:'first'});addFeature(p,'custom_line',[{x:100,y:420},{x:350,y:460},{x:650,y:420},{x:850,y:450}],{id:'second'});`,
        );
        await input.click(await at(400, 200));
        await input.click(await at(300, 180));
        assert.equal(await run('__ofmpInputDebug().nodeCount'), 1);
        await click('#deleteNodeTool');
        assert.equal(await run('fixture.features.find(f=>f.id==="first").nodes.length'), 3);
        assert.equal(await run('__ofmpInputDebug().tool'), 'select');
        await click('#deleteNodeTool');
        assert.equal(await run('__ofmpInputDebug().tool'), 'delete-node');
        await input.click(await at(350, 460));
        assert.equal(await run('fixture.features.find(f=>f.id==="second").nodes.length'), 3);
        await shot('delete-node-pointing');
        await click('[data-tool=select]');
      });
      await check(
        'touch selection and object movement work without held keys; edge and node editing retain priority',
        async () => {
          await load(
            `addFeature(p,'building',${rect(160, 160, 160, 180)},{id:'a'});addFeature(p,'building',${rect(430, 160, 160, 180)},{id:'b'});`,
          );
          await more('touchAddSelection');
          await input.click(await at(240, 250));
          await input.click(await at(510, 250));
          assert.equal(await run('__ofmpSelectionSummary().selected.length'), 2);
          await more('touchAddSelection');
          await more('touchMoveObjects');
          await input.drag(await at(240, 250), await at(280, 290), { steps: 5 });
          const moved = await run('fixture.features.map(f=>({id:f.id,point:fixture.nodes[f.nodes[0]]}))');
          assert.ok(Math.abs(moved[0].point.x - 200) < 2);
          assert.ok(Math.abs(moved[1].point.x - 470) < 2);
          await shot('touch-multiple-move');
          await more('copy');
          await more('pasteInPlace');
          assert.equal(await run('fixture.features.length'), 4);
          await more('deleteFeature');
          assert.equal(await run('fixture.features.length'), 2);
        },
      );
      await check(
        'drawing can pan, finish, continue and retreat a point entirely through toolbar buttons',
        async () => {
          await load(`addFeature(p,'custom_line',[{x:80,y:100},{x:200,y:100}],{id:'base'});`);
          await input.click(await at(150, 100));
          await click('[data-tool=draw]');
          await input.click(await at(250, 280));
          await click('#panTool');
          const before = await run('__ofmpInputDebug().draftCount');
          await input.drag(await at(500, 400), await at(550, 440), { steps: 4 });
          assert.equal(await run('__ofmpInputDebug().draftCount'), before);
          await click('#panTool');
          await input.click(await at(550, 280));
          await click('#finishDrawingTool');
          const f = await run('fixture.features.at(-1)');
          assert.equal(f.nodes.length, 2);
          await input.click(await at(550, 280));
          await more('continue');
          assert.equal(await run('__ofmpInputDebug().draftCount'), 1);
          await input.click(await at(700, 280));
          await input.click(await at(780, 340));
          await more('removeDraftPoint');
          assert.equal(await run('__ofmpInputDebug().draftCount'), 2);
          await click('#finishDrawingTool');
          assert.equal(await run('fixture.features.at(-1).nodes.length'), 3);
        },
      );
      await check('remaining editing and selection actions are available without keyboard modifiers', async () => {
        await load(`addFeature(p,'custom_line',[{x:120,y:220},{x:400,y:220},{x:800,y:350}],{id:'path'});`);
        await input.click(await at(280, 220));
        await input.click(await at(400, 220));
        await more('split');
        assert.equal(await run('fixture.features.length'), 2);
        await more('cut');
        assert.equal(await run('fixture.features.length'), 0);
        await more('paste');
        assert.equal(await run('fixture.features.length'), 2);
        await more('duplicate');
        assert.equal(await run('fixture.features.length'), 4);
        await more('selectAll');
        assert.equal(await run('__ofmpSelectionSummary().selected.length'), 4);
        await more('raiseLevel');
        assert.ok(await run('fixture.features.every(f=>f.level===1)'));
        await more('lowerLevel');
        assert.ok(await run('fixture.features.every(f=>f.level===0)'));
        await click('#editActionsTool');
        await shot('toolbar-edit-actions');
        await click('#editActionsTool');
        await more('changeLayer');
        await until('!!document.querySelector(".layer-picker")');
        await click('#layerList [data-category=service] .layer-name');
        assert.ok(await run('fixture.features.every(f=>f.category==="service")'));
        await more('clearSelection');
        assert.equal(await run('__ofmpSelectionSummary().selected.length'), 0);
        await shot('editing-tools');
      });
      await check('direction and orthogonal-reference picking have toolbar controls', async () => {
        await load(`addFeature(p,'custom_line',[{x:100,y:120},{x:100,y:600}],{id:'vertical'});`);
        await input.click(await at(100, 300));
        await click('[data-tool=draw]');
        await input.click(await at(300, 300));
        await more('lockDirection');
        await click('#editActionsTool');
        assert.equal(
          await run('document.querySelector("[data-touch-action=lockDirection]").getAttribute("aria-pressed")'),
          'true',
        );
        await click('[data-touch-action=lockDirection]');
        await more('pickDirection');
        const before = await run('__ofmpInputDebug().draftCount');
        await input.click(await at(100, 300));
        assert.equal(await run('__ofmpInputDebug().draftCount'), before);
        assert.ok(await run('document.querySelector("#orthogonalTool").classList.contains("active")'));
        await more('cancel');
        assert.equal(await run('__ofmpInputDebug().tool'), 'select');
      });
      await check(
        'drawing settings remember properties, appearance, height and structure without an independent defaults dialog',
        async () => {
          await load(`addFeature(p,'custom_line',[{x:100,y:180},{x:800,y:180}],{id:'memory'});`);
          await input.click(await at(400, 180));
          await click('.property-tabs button', '对象');
          await choose('#structure', 'tunnel');
          await setNumber('#featureLevel', -2);
          await setNumber('#featureWidth', 12);
          await click('[data-tool=draw]');
          await input.click(await at(200, 400));
          await input.click(await at(700, 400));
          await click('#finishDrawingTool');
          const f = await run('fixture.features.at(-1)');
          assert.equal(f.structure, 'tunnel');
          assert.equal(f.level, -2);
          assert.equal(f.style.widthM, 12);
          return { level: f.level, structure: f.structure, width: f.style.widthM };
        },
      );
      await check('line style tabs keep structure appearance in zoom rules', async () => {
        await load(`addFeature(p,'primary',[{x:80,y:180},{x:900,y:180}],{extensions:{smartRoad:{enabled:false}}});
          p.extensions.display.styleRanges.primary=[{minZoom:10,maxZoom:24,style:{
            structureStyles:{bridge:{color:'#8877aa'},tunnel:{opacity:0.5}}}}];`);
        const structurePaint = () => run(`(async()=>{
          const {resolvedStyle}=await import('./src/editor/model/style-resolver.js');
          const feature=fixture.features[0];
          return [resolvedStyle(fixture,{...feature,structure:'bridge'},17).color,
            resolvedStyle(fixture,{...feature,structure:'tunnel'},17).opacity];
        })()`);
        assert.deepEqual(await structurePaint(), ['#8877aa',0.5]);
        await input.click(await at(450,180));
        await openStyle();
        assert.deepEqual(
          await run('[...document.querySelectorAll("#layerStyle .form-tabs button")].map(e=>e.textContent.trim())'),
          ['基础', '线条', '文字', '编号', '显示级别', 'JSON'],
        );
        await click('#layerStyle .form-tabs button', '显示级别');
        await click('.style-range-row .style-range-toggle');
        assert.ok(await run('[...document.querySelectorAll("[data-range-scope]")].some(e=>e.dataset.rangeScope==="bridge")'));
        assert.ok(await run('[...document.querySelectorAll("[data-range-scope]")].some(e=>e.dataset.rangeScope==="tunnel")'));
        await click('#layerStyle button', '应用');
        assert.deepEqual(await structurePaint(), ['#8877aa',0.5]);
      });
      await check(
        'label ownership moves style controls to layers and line sections to Object',
        async () => {
          await load(`addFeature(p,'primary',[{x:80,y:180},{x:900,y:180}],{name:'测试道路',extensions:{smartRoad:{enabled:false}}});
            addFeature(p,'custom_line',[{x:80,y:540},{x:900,y:540}]);
            p.extensions.display.styleRanges.primary=[{minZoom:10,maxZoom:24,style:{startCap:'round',label:{priority:75}}}];`);
          assert.equal(await run('!!document.querySelector(".property-tabs [data-tab=style]")'), false);
          await input.click(await at(450, 180));
          await click('.property-tabs [data-tab=properties]');
          assert.ok(await run('!!document.querySelector("[data-tab=properties] .object-line-controls #setBridge")'));
          assert.ok(await run('!!document.querySelector("[data-tab=properties] .object-line-controls [data-style=endCap]")'));
          assert.ok(await run('document.querySelector("#resetStyle").hidden'));
          assert.equal(await run('!!document.querySelector("#featureLabelPriority")'), false);
          await openStyle();
          await click('#layerStyle .form-tabs button', '线条');
          assert.deepEqual(await run(`(()=>{const p=document.querySelector('#widthUnits').closest('.form-tab-panel');
            const heading=p.firstElementChild;
            return [heading.textContent, getComputedStyle(heading).borderTopWidth, !!p.querySelector('#startCap,#endCap')];})()`),
            ['宽度', '0px', false]);
          await click('#layerStyle .form-tabs button', '文字');
          assert.ok(await run(`['labelColor','labelSize','labelSpacingPx','labelOffsetPx','labelAngle','labelPosition','labelPriority']
            .every(id=>document.getElementById(id)?.getBoundingClientRect().height>0)`));
          await setNumber('#labelOffsetPx', -14);
          await click('#layerStyle .form-tabs button', '显示级别');
          await click('#layerStyle .style-range-row .style-range-toggle');
          const rangeKeys = () => run(`[...document.querySelector('#layerStyle [data-range-scope=default] select.style-range-add-property').options].map(o=>o.value)`);
          assert.ok((await rangeKeys()).includes('label.offsetPx'));
          assert.ok((await rangeKeys()).includes('label.position'));
          assert.ok((await rangeKeys()).includes('label.spacingPx'));
          assert.equal(await run('!!document.querySelector("#layerStyle [data-range-field=startCap]")'), false);
          assert.ok(await run('!!document.querySelector("#layerStyle [data-range-field=\\"label.priority\\"]")'));
          await click('#layerStyle .form-tabs button', '基础');
          await click('#allowLabelPriority');
          await click('#layerStyle .form-tabs button', '文字');
          assert.ok(await run('document.querySelector("#labelPriority").closest("label").hidden'));
          await click('#layerStyle .form-tabs button', '显示级别');
          assert.equal(await run('!!document.querySelector("#layerStyle [data-range-field=\\"label.priority\\"]")'), false);
          assert.ok(!(await rangeKeys()).includes('label.priority'));
          await click('#layerStyle button', '应用');
          await click('.property-tabs [data-tab=properties]');
          await setNumber('#featureLabelPriority', 91);
          assert.equal(await run('document.querySelector("#featureLabelPriority").valueAsNumber'), 91);
          await shot('label-ownership-inspector');
          await input.click(await at(450, 540));
          await click('.property-tabs [data-tab=properties]');
          await click('#resetStyle');
          await until('!!document.querySelector("#objectStyle[open]")');
          await input.key('Escape');
        },
      );
      await check(
        'Carto city overview shows the marker only at z6 and z7',
        async () => {
          const overview = await run(`(async()=>{
            const {createProject,addFeature}=await import('./src/editor/model/model.js');
            const {applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');
            const {drawing}=await import('./src/editor/render/render.js');
            const panel=document.createElement('div');
            panel.id='cityOverviewAudit';
            panel.style.cssText='position:fixed;inset:84px auto auto 88px;background:#30424c;color:#e4eef5;padding:12px;display:grid;grid-template-columns:repeat(3,208px);gap:8px;z-index:10000';
            document.body.append(panel);
            const results=[];
            for(const preset of ['osm','gray','dark'])for(const zoom of [6,7,8]){
              const scale=2**zoom/156543.033928, p=createProject();
              applyStyleBundle(p,builtInStylePreset(p,preset),{replace:true});
              p.extent={width:208/scale,height:88/scale};
              const city=addFeature(p,'label_city',[{x:104/scale,y:38/scale}],{name:'North Harbour'});
              const cell=document.createElement('section');
              cell.innerHTML='<strong>'+preset+' · z'+zoom+'</strong><svg width="208" height="88" viewBox="0 0 '+p.extent.width+' '+p.extent.height+'"></svg>';
              const map=cell.querySelector('svg');
              map.innerHTML=drawing(p,{scale,layoutScale:scale,labels:true});
              const icon=map.querySelector('[data-map-symbol=label_city]');
              const label=map.querySelector('[data-label="'+city.id+'"]');
              panel.append(cell);
              results.push([preset,zoom,!!icon,icon?.closest('[data-id]')?.getAttribute('color')||null,label?.getBoundingClientRect().width||0]);
            }
            return results;
          })()`);
          for (const [preset, zoom, icon, _color, label] of overview) {
            assert.equal(icon, zoom < 8, preset + ' z' + zoom);
            assert.ok(label, preset + ' z' + zoom);
          }
          assert.deepEqual(overview.slice(0,2).map(row=>row[3]), ['#575749','#424236']);
          await shot('carto-city-overview', '#cityOverviewAudit');
          for (let i = 0; i < overview.length; i += 3) {
            const [low, high] = overview.slice(i, i + 2);
            assert.ok(Math.abs(low[4] - high[4]) < 1, JSON.stringify([low,high]));
          }
          await run('document.getElementById("cityOverviewAudit").remove()');
        },
      );
      await check(
        'line behavior switches arrow controls in both base appearance and zoom rules',
        async () => {
          await load(`addFeature(p,'river',[{x:100,y:180},{x:900,y:180}],{id:'waterway'});
            addFeature(p,'primary',[{x:100,y:480},{x:900,y:480}],{id:'street',extensions:{smartRoad:{enabled:false}}});
            p.extensions.display.styleRanges.river=[{minZoom:15,maxZoom:18,style:{arrowSpacingPx:100}}];`);
          await input.click(await at(450,180));
          await openStyle();
          await click('#layerStyle .form-tabs button', '线条');
          const keys = () => run(`[...document.querySelector('#lineFamily').closest('.form-tab-panel').querySelectorAll('[name]')].map(e=>e.name)`);
          const riverControls = await keys();
          const arrowsVisible = () => run(`['arrowColor','arrowSpacingPx'].map(id=>!!document.getElementById(id)?.getClientRects().length)`);
          assert.deepEqual(await arrowsVisible(), [false, false]);
          await choose('#lineFamily', 'road');
          assert.deepEqual(await arrowsVisible(), [true, true]);
          await setNumber('#arrowSpacingPx', 160);
          await click('#layerStyle .form-tabs button', '显示级别');
          await click('#layerStyle .style-range-toggle');
          const rangeArrows = () => run(`(()=>{const scope=document.querySelector('#layerStyle [data-range-scope=default]');
            return [!!scope.querySelector('option[value=arrowColor]'),!!scope.querySelector('[data-range-field=arrowSpacingPx]')];})()`);
          assert.deepEqual(await rangeArrows(), [true, true]);
          await click('#layerStyle .form-tabs button', '线条');
          await choose('#lineFamily', 'plain');
          assert.deepEqual(await arrowsVisible(), [false, false]);
          await click('#layerStyle .form-tabs button', '显示级别');
          assert.deepEqual(await rangeArrows(), [false, false]);
          await click('#layerStyle .form-tabs button', '线条');
          await choose('#lineFamily', 'road');
          await click('#layerStyle button', '应用');
          await until('!document.querySelector("#layerStyle[open]")');
          assert.equal(await run('fixture.styles.river.arrowSpacingPx'), 160);
          await input.click(await at(450,480));
          await openStyle();
          await click('#layerStyle .form-tabs button', '线条');
          assert.deepEqual(await keys(), riverControls);
          await shot('road-arrow-controls', '#layerStyle');
          await input.key('Escape');
        },
      );
      await check(
        'camera publishes a new scene while native pan is still held',
        async () => {
          await load(`p.extent={width:3600,height:2400};
            for(let i=0;i<600;i++){const x=(i%30)*120+6,y=Math.floor(i/30)*120+12;
              addFeature(p,'building',[{x,y},{x:x+66,y},{x:x+66,y:y+54},{x,y:y+54}]);}
            for(let i=0;i<10;i++){const y=90+i*240;
              addFeature(p,'primary',[{x:5,y},{x:3580,y}],{name:'测试路'+i,extensions:{smartRoad:{enabled:false}}});}`);
          const middle = await center('#map');
          await run(`window.initialCameraGeometry=document.querySelector('[data-scene-geometry]');
            window.initialCameraWidth=document.getElementById('map').viewBox.baseVal.width;`);
          let publishedDuringZoom = false;
          for (let i = 0; i < 9; i++) {
            await input.wheel(middle, -100);
            if (i < 8 && await run(`document.querySelector('[data-scene-geometry]')!==initialCameraGeometry`))
              publishedDuringZoom = true;
          }
          assert.ok(publishedDuringZoom, 'a new scene appears before the last zoom event');
          await until(`document.querySelector('[data-scene-geometry]')!==initialCameraGeometry &&
            !document.getElementById('map').style.transform &&
            !document.getElementById('mapCamera').hasAttribute('transform') &&
            document.getElementById('map').viewBox.baseVal.width<initialCameraWidth*.72`);
          await run(`window.beforeHeldPan=document.querySelector('[data-scene-decorations]');`);
          await input.move(middle);
          await input.down(middle, 'middle');
          await until(`__ofmpInputDebug().drag==='pan'`);
          const width = await run(`document.getElementById('map').clientWidth`);
          let current;
          let publishedDuringPan = false;
          for (let i = 0; i < 100; i++) {
            current = {x:middle.x+width*(0.36+(i%23)*0.004),y:middle.y+40+(i%23)};
            await input.move(current, 4);
            await wait(20);
            if (await run(`document.querySelector('[data-scene-decorations]')!==beforeHeldPan && __ofmpInputDebug().drag==='pan'`)) {
              publishedDuringPan = true;
              break;
            }
          }
          assert.ok(publishedDuringPan, 'a new scene appears before the last pointer movement');
          current = {x:current.x+5,y:current.y+3};
          await input.move(current, 4);
          assert.ok(await run(`document.querySelector('#scene [data-id]') && !!document.querySelector('#scene [data-label]')`));
          await input.up(current, 'middle');
          await until(`!document.getElementById('mapCamera').hasAttribute('transform') && __ofmpInputDebug().drag===null`);
          assert.equal(await run(`import('./src/editor/render/retained-scene.js').then(m=>m.retainedSceneMatches(document.querySelector('#scene')))`), true);
          const beforeZoomOut = await run(`document.getElementById('map').viewBox.baseVal.width`);
          for (let i = 0; i < 3; i++) await input.wheel(middle, 100);
          await until(`document.getElementById('map').viewBox.baseVal.width>${beforeZoomOut}*1.9 &&
            !document.getElementById('mapCamera').hasAttribute('transform')`);
        },
      );
      await check(
        'planet projected camera repositions visible tiles during a native pan',
        async () => {
          await run(`(async()=>{
            const {createPlanet}=await import('./src/planet/project.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js');
            const {projectCoordinate}=await import('./src/planet/coordinates.js'),{addFeature}=await import('./src/editor/model/model.js');
            const p=createPlanet({display:{lodEnabled:false}}),planet=p.extensions.planet;
            Object.assign(planet,{view:'mercator',editorProjection:'mercator',graticule:false});
            const geographic={longitude:0,latitude:0},q=projectCoordinate(0,0,planet);
            const f=addFeature(p,'custom_point',[q],{style:{color:'#ff00ff',iconShape:'circle',iconSizePx:20}});
            p.nodes[f.nodes[0]].geographic={...q,...geographic};
            archivePlanetEdits(p);await __ofmpLoadProjectForTest(p);
            window.visiblePlanetTiles=()=>[...document.querySelectorAll('.planet-vector-tile')].filter(tile=>tile.naturalWidth&&tile.style.display!=='none');
          })()`);
          await until(`document.querySelector('#planetProjection').value==='mercator' && visiblePlanetTiles().length`);
          const middle = await center('#map');
          const beforeZoom = await run(`document.getElementById('map').viewBox.baseVal.width`);
          await input.wheel(middle, -100);
          await until(`document.getElementById('map').viewBox.baseVal.width<${beforeZoom}*.9`);
          await until(`visiblePlanetTiles().length && document.querySelector('.planet-globe').__planetRenderProbe().flatTileState.running===0`);
          await run(`window.retainedPlanetTile=visiblePlanetTiles()[0];window.planetBeforePan=retainedPlanetTile.style.transform;`);
          await input.move(middle);
          await input.down(middle, 'middle');
          const next = {x:middle.x+72,y:middle.y+40};
          await input.move(next, 4);
          await until(`__ofmpInputDebug().drag==='pan' && retainedPlanetTile.style.transform!==planetBeforePan`);
          await input.up(next, 'middle');
          await until(`__ofmpInputDebug().drag===null && visiblePlanetTiles().length`);
        },
      );
      await check(
        'three styles: sparse zoom appearance and bridge/tunnel edits render, inherit and reset through real controls',
        async () => {
          const evidence = [];
          for (const preset of ['1', '2', '4']) {
            await load(
              `for(const [id,y,structure] of [['ground',180,'ground'],['bridge',350,'bridge'],['tunnel',520,'tunnel']])addFeature(p,'primary',[{x:80,y},{x:900,y}],{id,structure,style:{widthM:18},extensions:{smartRoad:{enabled:false}}});`,
            );
            await chord('ctrl+alt+' + preset);
            await wait(200);
            await input.click(await at(450, 180));
            await openStyle();
            const tabs = await run(
              '[...document.querySelectorAll("#layerStyle .form-tabs button")].map(e=>e.textContent.trim())',
            );
            assert.ok(!tabs.includes('桥梁与隧道'));
            assert.equal(await run('document.querySelectorAll("#layerStyle .field-help,#layerStyle > p").length'), 0);
            assert.equal(
              await run(
                '[...document.querySelectorAll("#layerStyle option")].some(o=>o.textContent.includes("随缩放区间变化")||o.textContent.includes("相同"))',
              ),
              false,
            );
            await choose('#paintClass', 'road');
            await click('#layerStyle .form-tabs button', '显示级别');
            const index = await run(
              `(()=>{const rows=[...document.querySelectorAll('.style-range-row')],z=Math.log2(document.getElementById('map').getScreenCTM().a*156543.033928);let i=-1;for(let n=0;n<rows.length;n++)if(+rows[n].querySelector('[data-range-field=minZoom]').value<=z)i=n;return Math.max(0,i)})()`,
            );
            const row = '.style-range-row[data-range-index="' + index + '"]';
            await click(row + ' .style-range-toggle');
            assert.equal(
              await run(
                `document.querySelector(${JSON.stringify(row + ' .style-range-header')}).querySelectorAll('input[type=color],.style-color-input').length`,
              ),
              0,
            );
            if (!(await run(`!!document.querySelector(${JSON.stringify(row + ' [data-range-field="color"]')})`)))
              await choose(row + ' [aria-label="添加外观属性"]', 'color');
            await setNumber(row + ' [data-range-field="color"]', '#8855cc');
            const bridge = row + ' [data-range-scope=bridge]';
            if (
              !(await run(
                `!!document.querySelector(${JSON.stringify(bridge + ' [data-range-field="structureStyles.bridge.pattern"]')})`,
              ))
            )
              await choose(bridge + ' [aria-label="添加桥梁外观属性"]', 'pattern');
            await choose(bridge + ' [data-range-field="structureStyles.bridge.pattern"]', 'dashed');
            const tunnel = row + ' [data-range-scope=tunnel]';
            if (
              !(await run(
                `!!document.querySelector(${JSON.stringify(tunnel + ' [data-range-field="structureStyles.tunnel.color"]')})`,
              ))
            )
              await choose(tunnel + ' [aria-label="添加隧道外观属性"]', 'color');
            await setNumber(tunnel + ' [data-range-field="structureStyles.tunnel.color"]', '#2266bb');
            await shot('ranges-' + preset);
            await click('#layerStyle button', '应用');
            await wait(150);
            const styles = await run(
              `(async()=>{const {resolvedStyle}=await import('./src/editor/model/style-resolver.js'),z=Math.log2(document.getElementById('map').getScreenCTM().a*156543.033928);return fixture.features.map(f=>{const s=resolvedStyle(fixture,f,z);return{id:f.id,color:s.color,pattern:s.pattern,paintClass:s.paintClass}})})()`,
            );
            assert.equal(styles[0].color, '#8855cc');
            assert.equal(styles[1].pattern, 'dashed');
            assert.equal(styles[2].color, '#2266bb');
            assert.ok(styles.every((s) => s.paintClass === 'road'));
            await shot('render-' + preset);
            await openStyle();
            await setNumber('#color', '#118833');
            await click('#layerStyle button', '应用');
            assert.equal(
              await run(
                `(async()=>{const{resolvedStyle}=await import('./src/editor/model/style-resolver.js');return resolvedStyle(fixture,fixture.features[0],Math.log2(document.getElementById('map').getScreenCTM().a*156543.033928)).color})()`,
              ),
              '#8855cc',
            );
            await openStyle();
            await click('#layerStyle .form-tabs button', '显示级别');
            await click(row + ' .style-range-toggle');
            await click(row + ' [data-range-scope=default] button[aria-label="恢复默认颜色"]');
            await click('#layerStyle button', '应用');
            const inherited = await run(
              `(async()=>{const {resolvedStyle}=await import('./src/editor/model/style-resolver.js'),z=Math.log2(document.getElementById('map').getScreenCTM().a*156543.033928);return resolvedStyle(fixture,fixture.features[0],z).color===fixture.styles.primary.color})()`,
            );
            assert.equal(inherited, true);
            evidence.push({ preset, styles, inherited });
          }
          return { evidence };
        },
      );
      await check('scatter panel has no explanatory paragraphs', async () => {
        await load(
          `addFeature(p,'park',${rect(100, 100, 700, 450)});addFeature(p,'footway',[{x:120,y:300},{x:760,y:300}],{extensions:{smartRoad:{enabled:false}}});`,
        );
        await click('#fillTool');
        await click('[data-fill-type=scatter]');
        assert.equal(
          await run('document.querySelectorAll("[data-scatter-description],[data-scatter-model-note]").length'),
          0,
        );
        await shot('scatter-panel');
      });
      console.log(JSON.stringify({ output, results, errors }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      await shot('fatal').catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
