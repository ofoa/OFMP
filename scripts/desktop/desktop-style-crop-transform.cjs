const projectRoot = require("../helpers/project-root.cjs");
const {app,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createNativeInput}=require("../helpers/desktop-native-input.cjs");
const output=path.join(projectRoot, "scripts",'../.desktop-test/style-crop-transform-'+Date.now());
app.setPath('userData',path.join(output,'profile'));app.commandLine.appendSwitch('disable-gpu');
let saved='test.ofmp';dialog.showSaveDialog=async(_win,options)=>({canceled:false,filePath:path.join(output,saved||path.basename(options.defaultPath))});
const timeout=setTimeout(()=>{console.error('TIMEOUT');app.exit(1);},180000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  const wc=win.webContents,input=await createNativeInput(wc),results=[],errors=[];
  wc.on('console-message',(_,level,message)=>{if(level>=3)errors.push(message);});
  const run=async code=>{const r=await wc.debugger.sendCommand('Runtime.evaluate',{expression:code,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const wait=(ms=160)=>new Promise(r=>setTimeout(r,ms));
  const rect=selector=>run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);
  const button=async selector=>{const r=await rect(selector);await input.click({x:r.x+r.width/2,y:r.y+r.height/2});await wait();};
  const textButton=async(selector,text)=>{const r=await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e)throw Error('Missing '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await input.click(r);await wait();};
  const menu=async(name,item)=>{await textButton('.menu-bar > button',name);await textButton('.popup-menu button',item);};
  const screen=(x,y)=>run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const click=async(x,y,opts)=>{await input.click(await screen(x,y),opts);await wait();};
  const fill=async(selector,text)=>{await button(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:String(text)});await wait();};
  const crop=async(name,selector)=>{const r=await rect(selector);await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage({x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)})).toPNG());};
  const state=()=>run('window.__ofmpInputDebug()');
  const load=async(body='')=>{
    await input.key('Escape');
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');const p=createProject();p.extent={width:600,height:400};applyStyleBundle(p,builtInStylePreset(p,'osm'));p.extensions.display.lodEnabled=false;const canvas=document.createElement('canvas');canvas.width=400;canvas.height=240;const ctx=canvas.getContext('2d');for(let i=0;i<4;i++){ctx.fillStyle=['#dcaf64','#78afa1','#829bc1','#c37b87'][i];ctx.fillRect(i%2*200,Math.floor(i/2)*120,200,120);}ctx.fillStyle='white';ctx.font='32px sans-serif';ctx.fillText('Crop image',110,130);p.references.push({id:'picture',name:'裁剪示例.png',data:canvas.toDataURL(),x:160,y:130,width:240,height:144,rotation:0,opacity:1,visible:true,locked:false});${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'crop-style.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'));})()`);
    let previous='',stable=0;
    for(let i=0;i<60;i++){
      await wait(100);
      const current=await run(`(()=>{if(document.getElementById('fileOpen').value)return '';const m=document.getElementById('map');return JSON.stringify([m.getBoundingClientRect().toJSON(),m.getAttribute('viewBox')]);})()`);
      stable=current&&current===previous?stable+1:0;previous=current;if(stable>=4)return;
    }
    throw Error('project loading/layout did not settle');
  };
  const save=async name=>{saved=name+'.ofmp';await menu('文件','另存为');for(let i=0;i<30;i++){try{return JSON.parse(await fs.readFile(path.join(output,saved),'utf8'));}catch{await wait(80);}}throw Error('save timeout');};
  const handlePoint=selector=>run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const p=new DOMPoint(0,0).matrixTransform(e.getScreenCTM());return{x:p.x,y:p.y}})()`);
  const check=async(name,fn)=>{if(process.env.OFMP_LAYER_TEST_FILTER&&!name.includes(process.env.OFMP_LAYER_TEST_FILTER))return;try{await fn();results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.stack});await fs.writeFile(path.join(output,name+'-failure.png'),(await wc.capturePage()).toPNG());await input.key('Escape');await run(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);}console.log(name,results.at(-1).pass);};
  try{
    await fs.mkdir(output,{recursive:true});win.setSize(1500,1000);wc.focus();await wait(400);
    await check('place-name-icons-and-boolean-operation-memory', async () => {
      await load(`addFeature(p,'label_city',[{x:120,y:100}],{name:'测试城市'});
        for (const x of [130,220]) addFeature(p,'park',[{x,y:220},{x:x+160,y:220},{x:x+160,y:360},{x,y:360}]);`);
      await click(120,100);
      await textButton('.property-tabs button','图层');
      await button('.layer-style-button');
      await textButton('#layerStyle .form-tabs button','图标');
      assert.ok(await run("document.querySelector('#layerStyle [name=iconVisible]').getBoundingClientRect().width > 0"));
      await button('#layerStyle [name=iconVisible]');
      await crop('place-icon-controls','#layerStyle');
      await button('#layerStyleApply');
      assert.ok(await run("document.querySelector('#scene [data-map-symbol=label_city]')"));
      await input.keyDown('Control');
      await input.key('b');
      await input.keyUp('Control');
      await input.drag(await screen(105,205),await screen(400,373));
      assert.equal((await state()).selected.length,2);
      await input.keyDown('Control');
      await input.keyDown('Shift');
      await input.key('b');
      await input.keyUp('Shift');
      await input.keyUp('Control');
      await button('#areaOperation');
      await input.key('ArrowDown');
      await input.key('Tab');
      assert.equal(await run("document.getElementById('areaOperation').value"), 'difference');
      await button('#areaDialog .button-row button:first-child');
      await input.keyDown('Control');
      await input.keyDown('Shift');
      await input.key('b');
      await input.keyUp('Shift');
      await input.keyUp('Control');
      assert.equal(await run("document.getElementById('areaOperation').value"), 'difference');
      await button('#areaDialog .button-row button:first-child');
    });
    await check('layer-color-applies-immediately-and-preserves-controls',async()=>{
      await load(`p.defaults.primary={smartRoadEnabled:false};addFeature(p,'primary',[{x:50,y:80},{x:550,y:80}],{name:'主干道'});`);
      await click(290,80);await textButton('.property-tabs button','图层');await button('.layer-style-button');
      await fill('#layerStyle [data-color-for="color"]','#15ab78');await button('#layerStyleApply');
      assert.equal(await run(`document.querySelector('#layerStyle[open]') ? JSON.stringify([...document.querySelectorAll('#layerStyle :invalid')].map(e=>({name:e.name,value:e.value,reason:e.validationMessage})))+document.querySelector('#layerStyle .form-error').textContent : 'closed'`),'closed');
      assert.ok(await run(`document.querySelector('#scene [stroke="#15ab78"]')!==null`),'new fill is painted before another map interaction');await crop('road-after-style','#scene');
      await button('.layer-style-button');await textButton('#layerStyle .form-tabs button','显示级别');
      assert.ok(await run(`document.querySelectorAll('.style-range-row').length>4`));await crop('style-ranges','#layerStyle');
      await textButton('#layerStyle .form-tabs button','桥梁与隧道');assert.ok(await run(`document.querySelector('#layerStyleApply').getBoundingClientRect().bottom<=innerHeight-8`),'apply button remains visible');await crop('style-structures','#layerStyle');await input.key('Escape');
      await button('.layer-style-button');await crop('style-basic','#layerStyle');await input.key('Escape');await click(290,80);
      assert.ok(await run(`document.querySelector('.property-tabs [data-tab="transform"]')!==null`),'object transform control retained');
    });
    await check('crop-native-handles-dimming-and-undo',async()=>{
      await load();await click(280,200);await menu('编辑','裁剪图片');
      assert.equal(await run(`document.querySelectorAll('[data-crop-handle]').length`),8);
      assert.equal(await run(`document.querySelectorAll('[data-reference-handle="rotate"]').length`),0);
      const from=await handlePoint('[data-crop-handle="nw"]'),to=await screen(200,155);
      await wait(160);await input.drag(from,to,{steps:12,stepDelay:25,settle:220});
      assert.equal(await run(`document.querySelector('[data-crop-overlay] > path').getAttribute('fill-opacity')`),'.6');
      await crop('image-crop','[data-crop-overlay]');await crop('crop-toolbar','.selection-tool-bar');await button('[data-selection-apply]');
      const p=await save('cropped');const ref=p.references[0];assert.ok(ref.crop.x>.1&&ref.crop.y>.1);assert.ok(ref.width<240&&ref.height<144);assert.ok(Math.abs(ref.x-200)<1&&Math.abs(ref.y-155)<1,'crop follows actual mouse coordinates');
      const data=p.references[0].data;await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait();
      const undone=await save('crop-undo');assert.equal(undone.references[0].width,240);assert.equal(undone.references[0].crop,undefined);assert.equal(undone.references[0].data,data);
    });
    await check('crop-right-click-ratio-cancel-and-eight-handles',async()=>{
      for(const name of ['nw','n','ne','e','se','s','sw','w']){
        await load();await click(280,200);await input.click(await screen(280,200),{button:'right'});await wait();await textButton('.popup-menu button','裁剪图片').catch(async e=>{console.log('crop-handle-failure',name,await state(),await run(`[...document.querySelectorAll('.popup-menu button')].map(e=>e.textContent)`));throw e;});
        const from=await handlePoint(`[data-crop-handle="${name}"]`);const center=await screen(280,202);
        await input.drag(from,{x:from.x+(center.x-from.x)*.15,y:from.y+(center.y-from.y)*.15},{steps:4,settle:80});
        await input.key('Escape');await wait();assert.equal((await save('cancel-'+name)).references[0].crop,undefined);
      }
      await load();await click(280,200);await menu('编辑','裁剪图片');await button('.selection-tool-bar select');await input.key('Home');await input.key('ArrowDown');await input.key('ArrowDown');await input.key('Enter');await wait();
      assert.equal(await run(`document.querySelector('.selection-tool-bar select').value`),'1');await button('[data-selection-apply]');await wait();const p=await save('square');assert.ok(Math.abs(p.references[0].width-p.references[0].height)<1e-6);
    });
    await check('free-transform-group-handles-rotation-cancel-and-undo',async()=>{
      await load(`addFeature(p,'primary',[{x:50,y:70},{x:240,y:70}]);addFeature(p,'rail',[{x:80,y:320},{x:450,y:320}]);`);
      await click(150,70);await input.keyDown('Control');await click(280,320);await input.keyUp('Control');
      assert.equal((await state()).selected.length,2);const before=await save('before-free');
      await menu('编辑','自由变换');assert.equal(await run(`document.querySelectorAll('[data-reference-handle]').length`),9);
      assert.ok(await run(`(()=>{const frame=document.querySelector('[data-reference-selection="free-transform"] > path').getBoundingClientRect(),ids=window.__ofmpInputDebug().selected;return [...document.querySelectorAll('#scene [data-id]')].filter(e=>ids.includes(e.dataset.id)).every(e=>{const r=e.getBoundingClientRect();return r.left>=frame.left-1&&r.right<=frame.right+1&&r.top>=frame.top-1&&r.bottom<=frame.bottom+1})})()`),'free transform frame encloses the painted smart family');
      const from=await handlePoint('[data-reference-handle="se"]');await input.drag(from,{x:from.x+60,y:from.y+35},{steps:8,settle:180});
      await crop('free-transform','[data-reference-selection="free-transform"]');await input.key('Enter');await wait();const after=await save('free-scaled');
      for(const f of after.features)assert.notDeepEqual(f.nodes.map(id=>after.nodes[id]),before.features.find(g=>g.id===f.id).nodes.map(id=>before.nodes[id]));
      await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait();const undone=await save('free-undo');assert.deepEqual(undone.nodes,before.nodes);
      await menu('编辑','自由变换');
      const rotate=await handlePoint('[data-reference-handle="rotate"]'), end={x:rotate.x+80,y:rotate.y+60};
      await input.move(rotate);await input.down(rotate);await input.move(end,1);await wait(120);
      await input.key('Escape');await input.up(end);await wait();
      assert.deepEqual((await save('free-cancel')).nodes,before.nodes);
    });
    await check('flip-commands-menu-keyboard-and-label-layout',async()=>{
      await load(`addFeature(p,'primary',[{x:50,y:70},{x:250,y:70},{x:250,y:190}]);`);
      await click(250,70);await menu('编辑','自由变换');
      await button('[data-transform-mode="scale"]');
      const aspect = await run(`(()=>{
        const style=getComputedStyle(document.querySelector('.transform-aspect-control'));
        return {font:style.fontSize,color:style.color};
      })()`);
      await button('[data-transform-mode="flip"]');
      const axes = await run(`[...document.querySelectorAll('.transform-flip-row')].map(row=>{
        const text=row.querySelector('span'),button=row.querySelector('button');
        return {text:text.getBoundingClientRect().toJSON(),button:button.getBoundingClientRect().toJSON(),
          font:getComputedStyle(text).fontSize,color:getComputedStyle(text).color};
      })`);
      assert.equal(axes.length,2);
      assert.equal(axes[0].text.y,axes[1].text.y);
      assert.equal(axes[0].button.y,axes[1].button.y);
      for(const axis of axes){
        assert.equal(axis.font,aspect.font);
        assert.equal(axis.color,aspect.color);
        assert.ok(axis.text.bottom<=axis.button.top);
        assert.ok(Math.abs(axis.text.left-axis.button.left)<1);
      }
      await crop('flip-layout','.object-transform-panel');
      await textButton('.menu-bar > button','编辑');
      const menuItems=await run(`[...document.querySelectorAll('.popup-menu button')].map(e=>e.textContent)`);
      const transformIndex=menuItems.findIndex(text=>text.startsWith('自由变换…')),
        horizontalIndex=menuItems.findIndex(text=>text.startsWith('水平翻转')),
        verticalIndex=menuItems.findIndex(text=>text.startsWith('垂直翻转'));
      assert.equal(horizontalIndex,transformIndex+1,'horizontal flip follows free transform');
      assert.equal(verticalIndex,horizontalIndex+1,'vertical flip follows horizontal flip');
      await input.key('Escape');
      const before=await state(),id=before.featureNodes[0].id,nodes=before.featureNodes[0].points;
      await input.keyDown('Shift');await input.key('h');await input.keyUp('Shift');await wait();
      const horizontal=await state();
      assert.deepEqual(horizontal.featureNodes[0].points.map(point=>point.x),[250,50,50]);
      await input.keyDown('Shift');await input.key('v');await input.keyUp('Shift');await wait();
      const vertical=await state();
      assert.deepEqual(vertical.featureNodes[0].points.map(point=>point.y),[190,190,70]);
      assert.equal(id,vertical.featureNodes[0].id);
    });
    await check('portable-export-import-and-preset-file',async()=>{
      await load();saved='shared.style';await menu('样式','导出样式');await wait(300);const bytes=await fs.readFile(path.join(output,saved));assert.equal(bytes.readUInt32LE(0),0x04034b50);
      await menu('样式','导入样式');await run(`(async()=>{const i=document.getElementById('styleFileImport');const t=new DataTransfer();t.items.add(new File([Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}),c=>c.charCodeAt(0))],'shared.style'));i.files=t.files;i.dispatchEvent(new Event('change'));})()`);await wait(400);
      await menu('样式','使用 OSM');await wait(400);const p=await save('preset-from-archive');assert.match(p.styles.metro_station.iconSvg,/<svg/);
    });
    await check('icon-collision-controls-and-visible-hit', async () => {
      await run(`(async()=>{
        const {createProject,addFeature} = await import('./src/editor/model/model.js');
        const p = createProject();
        p.extent = {width:600,height:400};
        p.extensions.display.lodEnabled = false;
        addFeature(p, 'traffic_signals', [{x:120,y:100}], {id:'a-signal'});
        addFeature(p, 'traffic_signals', [{x:120,y:100}], {id:'b-signal'});
        p.extensions.display.styleRanges.traffic_signals = [];
        await window.__ofmpLoadProjectForTest(p);
      })()`);
      await wait(420);
      const icons = () => run("[...document.querySelectorAll('#scene [data-map-symbol=traffic_signals]')].map(node=>node.closest('[data-id]').dataset.id)");
      await click(120,100);
      assert.deepEqual(await icons(), ['a-signal']);
      assert.deepEqual((await state()).selected, ['a-signal']);
      await textButton('.property-tabs button','图层');
      await button('.layer-style-button');
      await textButton('#layerStyle .form-tabs button','图标');
      assert.equal(await run("document.getElementById('iconCollision').value"), 'layer');
      assert.ok(await run("document.getElementById('iconCollisionPriority').closest('label').hidden"));
      const choose = (selector, value) => run(`(()=>{const field=document.querySelector(${JSON.stringify(selector)});field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await choose('#iconCollision', 'cross');
      assert.ok(await run("!document.getElementById('iconCollisionPriority').closest('label').hidden"));
      await fill('#iconCollisionPriority', 75);
      assert.equal(await run("document.querySelector('#layerStyle .form-tabs .active').textContent"), '图标');
      const ends = await run("['iconCollision','iconCollisionPriority'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.right,r.width]})");
      assert.ok(ends.every(([right,width]) => width > 0 && Math.abs(right - ends[0][0]) < 1));
      await wait(300);
      await fs.writeFile(path.join(output,'icon-collision-controls.png'),(await wc.capturePage()).toPNG());
      await textButton('#layerStyle .form-tabs button','显示级别');
      await textButton('#layerStyle .style-range-editor button', '添加缩放区间');
      const toggle = '#layerStyle .style-range-row:last-child .style-range-toggle';
      if (await run(`document.querySelector(${JSON.stringify(toggle)}).getAttribute('aria-expanded') === 'false'`)) await button(toggle);
      const row = '#layerStyle .style-range-row:last-child';
      await choose(row + ' .style-range-add-property', 'iconCollision');
      await choose(row + ' [data-range-field=iconCollision]', 'allow');
      await button('#layerStyleApply');
      assert.equal(await run("document.querySelector('#layerStyle[open]') ? document.querySelector('#layerStyle .form-error').textContent : 'closed'"), 'closed');
      assert.deepEqual(new Set(await icons()), new Set(['a-signal','b-signal']));
      const p = await save('icon-collision-controls');
      assert.equal(p.styles.traffic_signals.iconCollision, 'cross');
      assert.equal(p.styles.traffic_signals.iconCollisionPriority, 75);
      assert.ok(p.extensions.display.styleRanges.traffic_signals.some(rule => rule.style.iconCollision === 'allow'));
    });
    await check('canvas-color-style-roundtrip',async()=>{
      await load();await click(590,390);await textButton('.property-tabs button','图层');await button('.layer-style-button');
      await fill('#layerStyle [data-color-for="canvasColor"]','#ddeedd');await button('#layerStyleApply');
      assert.equal(await run(`document.querySelector('#mapBackground path').getAttribute('fill')`),'#ddeedd');
      const p=await save('canvas-style');assert.equal(p.extensions.styleTheme.background,'#ddeedd');
      await crop('canvas-style','#mapBackground');
    });
    await check('name-generator-loads-from-src',async()=>{
      assert.equal(await run(`(async()=> (await fetch('./src/name_generator/js/generator.js')).ok)()`),true);
      await run(`(async()=>{const m=await import('./src/editor/ui/place-name-service.js');await m.prepareNameGenerator();if(m.generatePlaceNames({country:'CN',category:'admin',count:10}).length!==10)throw Error('generator failed')})()`);
      assert.ok(await run(`[...document.scripts].some(s=>s.src.includes('/src/name_generator/'))`));
    });
    assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results},null,2));clearTimeout(timeout);app.exit(results.some(r=>!r.pass)?1:0);
  }catch(e){console.error(e.stack);clearTimeout(timeout);app.exit(1);}
}));
require("../../electron/main.cjs");
