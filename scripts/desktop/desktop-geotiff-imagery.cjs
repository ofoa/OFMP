const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const file = process.argv[2];
if (!file) throw Error('Pass an imagery GeoTIFF path');
const output = path.join(root, '.desktop-test', 'geotiff-imagery');
app.setPath('userData', path.join(output, 'profile-' + Date.now()));
const timeout = setTimeout(() => app.exit(2), 180000);
const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  async function until(check) {
    for (let i = 0; i < 110; i++) {
      const result = await run(check);
      if (result) return result;
      await wait();
    }
    throw Error('Timeout: ' + check);
  }
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 950);
    wc.focus();
    const input = await createNativeInput(wc);
    const { fromFile } = await import('geotiff');
    const tiff = await fromFile(file);
    const image = await tiff.getImage();
    const width = image.getWidth(), height = image.getHeight();
    const [dx, dy] = image.getResolution(), [ox, oy] = image.getOrigin();
    const sourceX = Math.floor((116.393 * Math.PI / 180 * 6378137 - ox) / dx);
    const sourceY = Math.floor((6378137 * Math.log(Math.tan(Math.PI / 4 + 39.916 * Math.PI / 360)) - oy) / dy);
    assert.ok(sourceX > 0 && sourceX < width && sourceY > 0 && sourceY < height);
    await until('typeof __ofmpLoadProjectForTest==="function"');
    await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');
      const p=createProject();p.extent={width:${width * dx},height:${height * -dy}};await __ofmpLoadProjectForTest(p)})()`);
    const nodeId = (await wc.debugger.sendCommand('DOM.getDocument')).root.nodeId;
    const field = await wc.debugger.sendCommand('DOM.querySelector', { nodeId, selector: '#fileImport' });
    const start = performance.now();
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: field.nodeId, files: [file] });
    await until('!!document.querySelector("#importDialog[open], #terrainImport[open]")');
    assert.equal(await run('document.getElementById("terrainImport")?.open || false'), false,
      'A single-band photographic GeoTIFF must open the imagery import dialog');
    assert.ok((await run('document.getElementById("importName").textContent')).includes(`${width} × ${height}`));
    await run('document.getElementById("confirmImport").click()');
    await until('!document.getElementById("importDialog").open && !!document.querySelector("#referenceScene image")');
    const importedMs = Math.round(performance.now() - start);
    const sourcePoint = await run(`(()=>{const r=document.querySelector('#referenceScene image');
      return {x:+r.getAttribute('x'),y:+r.getAttribute('y')}})()`);
    const target = await run(`(()=>{const map=document.getElementById('map'),q=new DOMPoint(
      ${sourcePoint.x + sourceX * dx},${sourcePoint.y - sourceY * dy}).matrixTransform(map.getScreenCTM());
      return {x:q.x,y:q.y}})()`);
    const levels = [];
    let zoom = 0, priorStep = Infinity;
    for (const level of [0, 6, 12, 18, 23]) {
      for (; zoom < level; zoom++) await input.wheel(target, -100);
      const settled = performance.now();
      const details = await until(`(async()=> {
        const element=document.querySelector(${JSON.stringify(level ? '#referenceScene [data-raster-detail]' : '#referenceScene image')});
        if(!element)return false; const decoded=new Image();decoded.src=element.getAttribute('href');
        try{await decoded.decode()}catch{return false}
        const step=+element.getAttribute('width') / ${dx} / decoded.width;
        if(!(step < ${priorStep === Infinity ? 'Infinity' : priorStep} || step <= 1.0001))return false;
        return {step, width:decoded.width, height:decoded.height,x:+element.getAttribute('x'),y:+element.getAttribute('y'),
          label:document.getElementById('zoomLabel').textContent};
      })()`);
      priorStep = details.step;
      await wait(320);
      const captured = await wc.capturePage({ x: Math.round(target.x) - 95, y: Math.round(target.y) - 95, width: 190, height: 190 });
      const { data, info: { channels } } = await sharp(captured.toPNG()).raw().toBuffer({ resolveWithObject: true });
      const grays = new Set();
      for (let i = 0; i < data.length; i += channels) grays.add(data[i]);
      assert.ok(grays.size > 30, `Zoom ${level} has no visible photo detail`);
      await fs.writeFile(path.join(output, `zoom-${level}.png`), (await wc.capturePage()).toPNG());
      levels.push({ level, ...details, visibleShades: grays.size, settledMs: Math.round(performance.now() - settled) });
    }
    const full = levels.at(-1);
    assert.ok(Math.abs(full.step - 1) < 1e-5, JSON.stringify(full));
    const displayed = await run(`(async()=>{const element=document.querySelector('#referenceScene [data-raster-detail]');
      const x=+element.getAttribute('x'),y=+element.getAttribute('y'),width=+element.getAttribute('width');
      const bitmap=new Image();bitmap.src=element.getAttribute('href');await bitmap.decode();
      const c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d');
      ctx.drawImage(bitmap,16,16,32,32,0,0,32,32);return {x,y,step:width / ${dx} / bitmap.width,
        pixels:[...ctx.getImageData(0,0,32,32).data].filter((_,i)=>i%4===0)}})()`);
    assert.ok(Math.abs(displayed.step - 1) < 1e-5, JSON.stringify(displayed.step));
    const nativeX = Math.round((displayed.x - sourcePoint.x) / dx) + 16;
    const nativeY = Math.round((displayed.y - sourcePoint.y) / -dy) + 16;
    const native = Array.from(await image.readRasters({ window: [nativeX, nativeY, nativeX + 32, nativeY + 32], interleave: true }));
    assert.ok(new Set(native).size > 10, 'The original sample must have real detail');
    assert.equal(displayed.pixels.filter((pixel, i) => pixel !== native[i]).length, 0,
      `Unresampled display tile must match the original samples at ${nativeX},${nativeY}`);
    await tiff.close();
    await run(`(async()=>{const {createPlanet}=await import('./src/planet/project.js');
      const {projectCoordinate}=await import('./src/planet/coordinates.js');
      const p=createPlanet(), planet=p.extensions.planet, center=projectCoordinate(116.393,39.916,planet);
      Object.assign(planet,{view:'mercator',longitude:116.393,latitude:39.916,graticule:false,
        viewport:{x:center.x-600,y:center.y-460,w:1200,h:920,projection:'mercator'}});
      window.beijingPlanet=p;await __ofmpLoadProjectForTest(p)})()`);
    const planetNode = (await wc.debugger.sendCommand('DOM.getDocument')).root.nodeId;
    const planetField = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: planetNode, selector: '#fileImport' });
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: planetField.nodeId, files: [file] });
    await until('Object.keys(window.beijingPlanet.extensions.planetAtlas.references).length===1');
    await until('document.querySelector(".planet-globe").__planetRenderProbe().flatRasterDetails===1');
    await wait(250);
    const rect = await run(`(()=>{const r=document.querySelector('.planet-raster-canvas').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2)-95,y:Math.round(r.top+r.height/2)-95,width:190,height:190}})()`);
    let planetShades = 0;
    for (let i = 0; i < 60 && planetShades < 80; i++) {
      const pixels = (await wc.capturePage(rect)).toBitmap(), grays = new Set();
      for (let j = 0; j < pixels.length; j += 4) grays.add(pixels[j]);
      planetShades = grays.size;
      if (planetShades < 80) await wait();
    }
    assert.ok(planetShades >= 80, 'Planet imagery must show tonal variation at the original pixel scale');
    await fs.writeFile(path.join(output, 'planet-detail.png'), (await wc.capturePage()).toPNG());
    console.log(JSON.stringify({ output, importedMs, source: [width, height], levels, exactPixels: native.length, planetShades }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    app.exit(1);
  } finally { clearTimeout(timeout); }
}));
require('../../electron/main.cjs');
