const projectRoot = require("../helpers/project-root.cjs");
// Runs the real desktop entry with isolated test data. No developer server is used.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'smoke-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let timer = setTimeout(() => {
  console.error('Desktop test timed out');
  app.exit(1);
}, 30000);
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(output, 'saved.ofmp') });
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await fs.mkdir(output, { recursive: true });
      const result = await win.webContents.executeJavaScript(`(async()=>{
    const model=await import(new URL('src/editor/model/model.js',location.href).href);
    const project=model.demoProject();
    const renderer=await import(new URL('src/editor/render/render.js',location.href).href);
    const geometry=await import(new URL('src/editor/geometry/geometry.js',location.href).href);
    const sample=model.createProject();sample.extent={width:100,height:100};
    const a=model.addFeature(sample,'street',[{x:10,y:50},{x:90,y:50}],{style:{widthM:10}});
    const b=model.addFeature(sample,'street',[{x:50,y:10},{x:50,y:90}],{style:{widthM:10}});
    const raster=async p=>{const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(renderer.exportSVG(p,1000));});const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=1000;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return ctx;};
    let ctx=await raster(sample);let pixel=ctx.getImageData(445,500,1,1).data;if(pixel[0]!==255||pixel[1]!==255||pixel[2]!==255)throw Error('Road fusion has a visible seam');
    // 已知问题（2026-11-30）：数据分层后渲染优先读 project.render.entities，
    // 这里直接改 a.style.color / b.style.color 不会生效，交点仍是白色，
    // 下面会报 "Crossing painter order failed"。这是脚本未跟上分层模型
    // （decda86 / origin main 均可复现），不是渲染回归。修复时应改
    // project.render.entities[ref].style.color，或走 applyObjectStyleEdit。
    a.style.color='#ff0000';b.style.color='#0000ff';a.level=2;ctx=await raster(sample);pixel=ctx.getImageData(500,500,1,1).data;if(pixel[0]!==255||pixel[2]!==0)throw Error('Crossing painter order failed');
    const c=model.addFeature(sample,'street',[{x:10,y:10},{x:90,y:90}],{style:{widthM:10,color:'#00ff00'}});b.level=1;ctx=await raster(sample);pixel=ctx.getImageData(500,500,1,1).data;if(pixel[0]!==255||pixel[2]!==0)throw Error('Chained crossing order failed');
    const {addBridgeSpan}=await import('./src/editor/geometry/bridges.js');
    const structures=model.createProject();structures.extent={width:1000,height:1000};
    const line=model.addFeature(structures,'primary',[{x:100,y:250},{x:900,y:250}],{style:{widthM:30,color:'#abcdef'},properties:{oneway:''}});
    addBridgeSpan(structures,line,{x:300,y:250},{x:500,y:250});addBridgeSpan(structures,line,{x:650,y:250},{x:800,y:250},'tunnel');ctx=await raster(structures);
    for(const x of [299,300,301,499,500,501]){pixel=ctx.getImageData(x,250,1,1).data;if(Math.abs(pixel[0]-171)>1||Math.abs(pixel[1]-205)>1||Math.abs(pixel[2]-239)>1)throw Error('Black bridge-boundary seam at '+x+': '+[...pixel]);}
    pixel=ctx.getImageData(700,250,1,1).data;if(pixel[0]<=171||pixel[1]<=205)throw Error('Tunnel surface is not lightened');
    const rail=model.addFeature(structures,'rail',[{x:100,y:500},{x:900,y:500}],{structure:'tunnel',style:{widthPx:5,color:'#000000'}});ctx=await raster(structures);let dark=0,light=0;for(let x=200;x<240;x++){pixel=ctx.getImageData(x,500,1,1).data;if(pixel[0]<40)dark++;if(pixel[0]>200)light++;}if(!dark||!light)throw Error('Rail tunnel lacks visible dashes');
    const neighbours=model.createProject();neighbours.extent={width:1000,height:1000};
    const high=model.addFeature(neighbours,'motorway',[{x:50,y:500},{x:950,y:500}],{style:{widthM:70},properties:{oneway:''}});
    const gold=model.addFeature(neighbours,'primary',[{x:500,y:50},{x:500,y:950}],{style:{widthM:80},properties:{oneway:''}});
    for(const y of [440,560])model.addFeature(neighbours,'service',[{x:50,y},{x:950,y}],{style:{widthM:20},properties:{oneway:''}});
    high.level=2;gold.level=-1;ctx=await raster(neighbours);
    for(const y of [440,560]){pixel=ctx.getImageData(459,y,1,1).data;if(pixel[0]<250||pixel[1]<250||pixel[2]<250)throw Error('Crossing repaint cuts through neighbouring service road at '+y);}
    const islands=model.createProject();islands.extent={width:1000,height:1000};const rectangle=(a,b)=>[{x:a,y:a},{x:b,y:a},{x:b,y:b},{x:a,y:b}];
    model.addFeature(islands,'water',rectangle(400,600));model.addFeature(islands,'island',rectangle(100,900));model.addFeature(islands,'sea',rectangle(0,1000));ctx=await raster(islands);
    for(const [x,y,color] of [[50,50,[170,211,223]],[250,250,[242,240,231]],[500,500,[170,211,223]]]){pixel=ctx.getImageData(x,y,1,1).data;if(color.some((c,i)=>pixel[i]!==c))throw Error('Island/water nesting is incorrect at '+x+','+y+': '+[...pixel]);}
    const health={title:document.title,objects:document.querySelectorAll('#scene [data-id]').length,desktop:typeof window.desktop?.save==='function',nodeIsolated:typeof require==='undefined',url:location.protocol};
    if(!health.desktop||!document.getElementById('layerSearch')||!health.nodeIsolated||health.url!=='file:')throw Error('Desktop initialization failed');
    await window.desktop.save('saved.ofmp',JSON.stringify(project));
    return {...health,visualChecks:8};
   })()`);
      const saved = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8'));
      if (saved.format !== 'ofmp' || saved.schemaVersion !== 5) throw Error('Saved project is invalid');
      win.webContents.setBackgroundThrottling(false);
      await win.webContents.executeJavaScript(
        'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const screenshot = await win.webContents.capturePage();
      if (screenshot.isEmpty()) throw Error('Desktop screenshot is empty');
      await fs.writeFile(path.join(output, 'desktop.png'), screenshot.toPNG());
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ ...result, saveRoundTrip: true }, null, 2));
      console.log('DESKTOP_SMOKE_PASS', JSON.stringify(result));
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
