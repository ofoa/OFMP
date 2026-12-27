const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const appRoot = process.env.OFMP_RADIUS_APP_ROOT || root;
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/engineering-defaults-interface');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  const run = code => wc.executeJavaScript(code).catch(error => { console.error(code); throw error; });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async code => { for (let i = 0; i < 600; i++) { if (await run(code)) return; await wait(30); } throw Error('Timeout: ' + code); };
  const input = await createNativeInput(wc);
  const click = async selector => {
    await run(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'nearest'});null`);
    await wait(80);
    const position = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Hidden '+${JSON.stringify(selector)});const p={x:r.x+r.width/2,y:r.y+r.height/2},hit=document.elementFromPoint(p.x,p.y);return{...p,obscured:hit!==e&&!e.contains(hit)?hit?.outerHTML.slice(0,200):null}})()`);
    assert.equal(position.obscured,null,selector+' is obscured');
    await input.click({x:position.x,y:position.y});
  };
  const type = async (selector, text) => {
    await click(selector); await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
    await input.key('Backspace'); if (text) await wc.debugger.sendCommand('Input.insertText', { text });
    await input.key('Tab'); await wait(100);
  };
  const choose = async id => {
    const selector = `.layer[data-category="${id}"] .layer-name`;
    if (!await run(`!!document.querySelector(${JSON.stringify(selector)})`)) {
      const group = await run(`import('./src/editor/model/model.js').then(m=>m.category(${JSON.stringify(id)}).group)`);
      await click(`[data-expand="${group}"]`);
    }
    await click(selector);
    assert.equal(await run("document.querySelector('.layer.current')?.dataset.category"), id);
  };
  const option = async (selector, value) => {
    const state=()=>run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return{index:e.selectedIndex,count:e.options.length,target:[...e.options].findIndex(o=>o.value===${JSON.stringify(value)}),value:e.value}})()`);
    let current=await state();assert.ok(current.target>=0,value);
    console.log('Selecting',selector,value,current);
    while(current.index!==current.target){
      await run(`window.defaultsSelectElement=document.querySelector(${JSON.stringify(selector)});null`);
      await click(selector);
      await input.key(current.target===0?'Home':current.target===current.count-1?'End':current.target>current.index?'ArrowDown':'ArrowUp');
      // Some controls rebuild their panel immediately on a native key change;
      // Enter would then reach the canvas instead of accepting the popup.
      if(await run('defaultsSelectElement.isConnected'))await input.key('Enter');
      await wait(80);
      const next=await state();assert.notEqual(next.index,current.index,'native option selection: '+value);current=next;
    }
    assert.equal(current.value,value);
  };
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const shot = async name => {
    await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await wait(120);
    await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
  };
  const load = async () => {
    await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();
      p.extent={width:1000,height:800};p.extensions.display.snap=false;
      p.defaults.street={smartRoadEnabled:false,style:{widthM:9.25}};
      p.defaults.rail={style:{widthPx:3.75}};
      p.extensions.stylePolicies.rail={...p.extensions.stylePolicies.rail,allowWidth:true};
      p.defaults.custom_line={style:{widthM:6.5}};
      p.extensions.engineeringGuides={road:[{id:'road-guide',type:'line',a:{x:100,y:250},b:{x:600,y:250}}],rail:[{id:'rail-guide',type:'line',a:{x:100,y:500},b:{x:600,y:500}}]};
      window.defaultsFixture=p;await __ofmpLoadProjectForTest(p);})()`);
  };
  const noWidth = async () => assert.doesNotMatch(await run("document.querySelector('.engineering-editor').innerText"), /道路宽度|线宽|Road width|Line width/i);
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1400, 950); win.setIgnoreMouseEvents(true); wc.setBackgroundThrottling(false); wc.focus();
    await until("typeof __ofmpLoadProjectForTest==='function'"); await load();
    const generated = [];
    for (const [id, y, key, value] of [['street',250,'widthM',9.25],['rail',500,'widthPx',3.75],['custom_line',250,'widthM',6.5]]) {
      await choose(id); await input.key('e'); await noWidth();
      await input.click(await at(300,y)); await input.key('Enter'); await wait(120);
      const feature = await run('defaultsFixture.features.at(-1)');
      assert.equal(feature.category,id); assert.equal(feature.style[key],value);
      assert.equal(await run(`defaultsFixture.defaults[${JSON.stringify(id)}].style.${key}`),value);
      generated.push({category:id,width:feature.style[key]});
      await click('#engineeringCancel');
    }
    await choose('rail'); await input.key('q'); await noWidth();
    const presets = await run("import('./src/editor/geometry/alignment/presets.js').then(m=>m.RAILWAY_PRESETS.map(p=>({id:p.id,step:p.radiusStep})))");
    for (const p of presets) {
      await option('#engineeringQuickPreset',p.id);
      assert.equal(await run("document.getElementById('engineeringQuick-radiusStep').valueAsNumber"),p.step,p.id);
    }
    const ramp = await run("[...document.getElementById('engineeringQuickPreset').options].find(o=>o.value.startsWith('ramp')).value");
    await option('#engineeringQuickPreset',ramp);
    assert.equal(await run("document.getElementById('engineeringQuick-radiusStep').value"),'');
    await option('#engineeringQuickPreset','mainline');
    await type('#engineeringQuick-radiusStep','');
    assert.equal(await run("document.getElementById('engineeringQuickPreset').value"),'custom');
    await click('#engineeringCancel'); await input.key('q');
    assert.equal(await run("document.getElementById('engineeringQuick-radiusStep').value"),'');
    await click('#engineeringCancel');
    await run('(async()=>{window.defaultsFixture=await __ofmpLoadProjectForTest(__ofmpSaveProjectForTest())})()');
    await input.key('q'); assert.equal(await run("document.getElementById('engineeringQuick-radiusStep').value"),'');
    for (const language of ['zh-CN','en']) {
      await run(`import('./src/editor/ui/i18n.js').then(m=>m.setLocale('${language}'))`);
      await option('#engineeringQuickPreset','mainline');win.setSize(1050,950);await wait(180);
      const layout=await run(`(()=>{const p=document.querySelector('.engineering-editor'),b=p.getBoundingClientRect();return{chinese:/[\\u3400-\\u9fff]/.test(p.innerText),overflow:[...p.querySelectorAll('input,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>b.right+2}).map(e=>e.id)}})()`);
      assert.deepEqual(layout.overflow,[]);if(language==='en')assert.equal(layout.chinese,false);
      const toolbarOverflow=await run(`(()=>{const p=document.getElementById('engineeringOptions'),b=p.getBoundingClientRect();return [...p.querySelectorAll('button')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.left<b.left||r.right>b.right+1||r.bottom>b.bottom+1)}).map(e=>e.id||e.dataset.engineeringGuide)})()`);
      assert.deepEqual(toolbarOverflow,[],'engineering toolbar controls remain inside the canvas column');
      await shot('quick-'+language);
    }
    win.setSize(1400,950);await wait(120);
    await click('#engineeringCancel');
    console.log('After engineering exit',await run("({hidden:document.getElementById('engineeringOptions').hidden,tool:__ofmpInputDebug().tool,active:document.activeElement?.id})"));
    await until("document.getElementById('engineeringOptions').hidden");
    await run("import('./src/editor/ui/i18n.js').then(m=>m.setLocale('zh-CN'))");
    // Select the generated railway through the canvas before opening smoothing.
    await input.click(await at(350,500)); await input.key('h'); await until("!!document.getElementById('smoothRealRailway')");
    if (!await run("document.getElementById('smoothRealRailway').checked")) await click('#smoothRealRailway');
    await until("!!document.getElementById('railwayRadiusStep')");
    for (const p of presets) {
      await option('#railwayPreset',p.id);
      assert.equal(await run("document.getElementById('railwayRadiusStep').valueAsNumber"),p.step,p.id);
    }
    await type('#railwayRadiusStep','');
    assert.equal(await run("document.getElementById('railwayPreset').value"),'custom');
    await input.key('Escape');
    await run('(async()=>{window.defaultsFixture=await __ofmpLoadProjectForTest(__ofmpSaveProjectForTest())})()');
    await input.click(await at(350,500)); await input.key('h');
    await until("!!document.getElementById('railwayRadiusStep')");
    assert.equal(await run("document.getElementById('railwayRadiusStep').value"),'');
    await input.key('Escape');
    const circles=[];
    for (const [entry,target,y,geometry] of [['rail','rail',200,'line'],['rail','custom_polygon',400,'polygon'],['custom_polygon','custom_line',600,'line']]) {
      await choose(entry);
      if(entry==='rail'&&target!==entry){
        await input.click(await at(350,500));
        assert.ok((await run('__ofmpSelectionSummary().selected')).length,'test begins with an existing railway selected');
      }
      await click('[data-road-tool="road-roundabout"]');
      assert.equal(await run("!!document.querySelector('.road-junction-editor select')"),false);
      await input.click(await at(750,y)); await input.move(await at(810,y)); await wait(80);
      assert.equal(await run("[...document.querySelectorAll('[role=status],.toast')].some(e=>e.textContent.includes('移动鼠标设置半径，再点击完成环岛'))"),false);
      if (target!==entry) {
        const before=await run('defaultsFixture.features.length');
        const existing=await run('JSON.stringify(defaultsFixture.features)');
        await input.key('Alt');
        assert.ok(await run("!!document.querySelector('.layer-picker')"),'Alt opens the layer picker during roundabout drawing');
        await input.key('x');
        for(let i=0;i<20;i++){
          const current=await run("document.querySelector('[data-picker-category].current')?.dataset.pickerCategory");
          if(current===target)break;
          const order=await run("[...document.querySelectorAll('[data-picker-category]')].map(e=>e.dataset.pickerCategory)");
          await input.key(order.indexOf(target)<order.indexOf(current)?'ArrowUp':'ArrowDown');
        }
        assert.equal(await run("document.querySelector('[data-picker-category].current')?.dataset.pickerCategory"),target);
        await input.key('Enter');
        assert.equal(await run("document.querySelector('.layer.current')?.dataset.category"),target);
        assert.equal(await run('defaultsFixture.features.length'),before,'confirming a layer must not generate the roundabout');
        assert.equal(await run('JSON.stringify(defaultsFixture.features)'),existing,'switching the drawing layer must not restyle existing objects');
        assert.equal(await run('__ofmpInputDebug().tool'),'road-roundabout');
      }
      await input.click(await at(810,y));
      const f=await run('defaultsFixture.features.at(-1)');
      assert.equal(f.category,target);assert.equal(f.geometry,geometry);
      circles.push({category:target,geometry});
    }
    await choose('custom_polygon');await click('[data-road-tool="road-roundabout"]');
    for(const language of ['zh-CN','en']) {
      await run(`import('./src/editor/ui/i18n.js').then(m=>m.setLocale('${language}'))`);
      win.setSize(1050,950);await wait(180);
      const layout=await run(`(()=>{const p=document.querySelector('.road-junction-editor'),b=p.getBoundingClientRect();return{chinese:/[\\u3400-\\u9fff]/.test(p.innerText),overflow:[...p.querySelectorAll('input,select')].filter(e=>e.getBoundingClientRect().right>b.right+2).map(e=>e.outerHTML)}})()`);
      assert.deepEqual(layout.overflow,[]);if(language==='en')assert.equal(layout.chinese,false);
      await shot('roundabout-'+language);
    }
    const report={generated,presets,circles,clearedIncrementPersisted:true};
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));clearTimeout(timeout);app.exit(0);
  } catch(error) {console.error(error);await shot('failure').catch(()=>{});clearTimeout(timeout);app.exit(1);}
}));
require(path.join(appRoot,'electron/main.cjs'));
