const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const file = process.argv[2];
if (!file) throw Error('Pass a GeoTIFF path as the first argument');
const output = path.join(root, '.desktop-test', 'large-geotiff');
const saved = path.join(output, 'linked.ofmp');
app.setPath('userData', path.join(output, 'profile-' + Date.now()));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const stop = setTimeout(() => app.exit(2), 180000);
const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));

async function waitForVisibleDetail(wc, bounds) {
  let shades = 0, contrast = 0;
  for (let attempt = 0; attempt < 60; attempt++) {
    const pixels = (await wc.capturePage(bounds)).toBitmap(), colors = new Set();
    for (let p = 0; p < pixels.length; p += 4) colors.add(pixels[p]);
    shades = colors.size;
    contrast = shades ? Math.max(...colors) - Math.min(...colors) : 0;
    if (shades > 30 && contrast > 100) return { shades, contrast };
    await wait(100);
  }
  throw Error(`Visible detail is missing near the test location. Observed ${shades} shades and ${contrast} levels of contrast.`);
}

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = expression => wc.executeJavaScript(expression);
  const until = async (check, limit = 250) => {
    for (let retry = 0; retry < limit; retry++) {
      if (await run(check)) return;
      await wait();
    }
    throw Error('Timeout: ' + check);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    const input = await createNativeInput(wc);
    win.setSize(1500, 960);
    wc.focus();
    await until('typeof __ofmpLoadProjectForTest === "function"');
    const { fromFile } = await import('geotiff');
    const source = await fromFile(file), info = await source.getImage();
    const width = info.getWidth(), height = info.getHeight(), [dx, dy] = info.getResolution();
    await source.close();
    const resetProject = `async () => {const {createProject}=await import('./src/editor/model/model.js');
      const p=createProject();p.extent={width:${width * Math.abs(dx)},height:${height * Math.abs(dy)}};await __ofmpLoadProjectForTest(p)}`;
    await run(`(${resetProject})()`);
    const rootNode = (await wc.debugger.sendCommand('DOM.getDocument')).root.nodeId;
    const inputNode = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: rootNode, selector: '#fileImport' });
    const started = performance.now();
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [file] });
    await until('document.getElementById("importDialog").open');
    const previewReadyMs = Math.round(performance.now() - started);
    assert.ok((await run('document.getElementById("importName").textContent')).includes(`${width} × ${height}`));
    await run('document.getElementById("confirmImport").click()');
    await until('!!document.querySelector("#referenceScene image") && !document.getElementById("importDialog").open');
    const importedMs = Math.round(performance.now() - started);
    const origin = await run(`(() => {
      const r=document.querySelector('#referenceScene image'), root=document.getElementById('map');
      const p=new DOMPoint(+r.getAttribute('x')+r.getAttribute('width')*${187128 / width},
        +r.getAttribute('y')+r.getAttribute('height')*${35628 / height}).matrixTransform(root.getScreenCTM());
      return {x:p.x,y:p.y};
    })()`);
    await fs.writeFile(path.join(output, 'overview.png'), (await wc.capturePage()).toPNG());
    await run(`window.auditFrames=[];window.sampleFrames=true;requestAnimationFrame(function frame(now){
      window.auditFrames.push(now);if(window.sampleFrames)requestAnimationFrame(frame)})`);
    for (let step = 0; step < 30; step++) await input.wheel(origin, -100);
    const zoomDone = performance.now();
    await until('!!document.querySelector("#referenceScene [data-raster-detail]")');
    const detail = await run(`(async()=>{const el=document.querySelector('[data-raster-detail]'), image=new Image();
      image.src=el.getAttribute('href');await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      const shades=new Set();for(let p=0;p<pixels.length;p+=4)if(pixels[p+3]>0)shades.add(pixels[p]);
      return {width:c.width,height:c.height,shades:shades.size}})()`);
    assert.ok(detail.shades > 20, 'the close-up shows real built-up-area variation');
    const rectangle = { x: Math.round(origin.x) - 90, y: Math.round(origin.y) - 90, width: 180, height: 180 };
    const visible = await waitForVisibleDetail(wc, rectangle);
    const detailMs = Math.round(performance.now() - zoomDone);
    await fs.writeFile(path.join(output, 'detail.png'), (await wc.capturePage()).toPNG());
    await run('window.auditFrames=[]');
    const xBefore = await run('document.getElementById("map").getScreenCTM().e');
    await input.drag(origin, { x: origin.x + 100, y: origin.y + 35 }, { button: 'middle', steps: 16, stepDelay: 18 });
    const xAfter = await run('document.getElementById("map").getScreenCTM().e');
    assert.notEqual(xBefore, xAfter);
    const frameGaps = await run('window.sampleFrames=false;window.auditFrames.slice(1).map((now,i)=>now-window.auditFrames[i])');
    await fs.rm(saved, { force: true });
    await run('document.getElementById("saveAs").click()');
    let content;
    for (let retry = 0; retry < 100; retry++) {
      try { content = JSON.parse(await fs.readFile(saved, 'utf8')); break; }
      catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        await wait();
      }
    }
    assert.ok(content?.references[0]?.rasterSource.file);
    assert.equal(content.references[0].rasterData, undefined);
    const savedBytes = (await fs.stat(saved)).size;
    await run(`__ofmpLoadProjectForTest(${JSON.stringify(content)})`);
    await until('!!document.querySelector("#referenceScene image")');
    await run(`(async()=>{const {createPlanet}=await import('./src/planet/project.js');
      const {rasterProjection}=await import('./src/planet/geotiff.js');
      const {projectCoordinate}=await import('./src/planet/coordinates.js');
      const p=createPlanet(),planet=p.extensions.planet,geo=${JSON.stringify(content.references[0].geo)};
      const [lon,lat]=rasterProjection(geo).forward([geo.origin[0]+187128*geo.resolution[0],geo.origin[1]+35628*geo.resolution[1]]);
      const center=projectCoordinate(lon,lat,planet);
      Object.assign(planet,{view:'mercator',longitude:lon,latitude:lat,zoom:1200,graticule:false,
        viewport:{x:center.x-40000,y:center.y-33000,w:80000,h:66000,projection:'mercator'}});
      window.largeTiffPlanet=p;await __ofmpLoadProjectForTest(p);
    })()`);
    const planetDocument = (await wc.debugger.sendCommand('DOM.getDocument')).root.nodeId;
    const planetInput = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: planetDocument, selector: '#fileImport' });
    const planetStart = performance.now();
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: planetInput.nodeId, files: [file] });
    await until('Object.keys(window.largeTiffPlanet.extensions.planetAtlas.references).length===1');
    await until('document.querySelector(".planet-globe").__planetRenderProbe().flatLayers===1');
    const bounds = await run(`(()=>{const r=document.querySelector('.planet-raster-canvas').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2-90),y:Math.round(r.top+r.height/2-90),width:180,height:180}})()`);
    const planetDetail = await waitForVisibleDetail(wc, bounds);
    const planetMs = Math.round(performance.now() - planetStart);
    await fs.writeFile(path.join(output, 'planet-detail.png'), (await wc.capturePage()).toPNG());
    const editControls = await run(`(()=>{const button=document.querySelector('[data-planet=edit]').getBoundingClientRect();
      const r=document.getElementById('map').getBoundingClientRect();
      return {button:{x:button.left+button.width/2,y:button.top+button.height/2},
        center:{x:r.left+r.width/2,y:r.top+r.height/2}}})()`);
    await input.click(editControls.button);
    const center = editControls.center;
    await input.click({ x: center.x - 140, y: center.y - 120 });
    await input.click({ x: center.x + 140, y: center.y + 120 });
    const editStart = performance.now();
    await input.key('Enter');
    await until('!document.querySelector("[data-planet=save-edit]").hidden && !!document.querySelector("#referenceScene [data-raster-detail]")');
    const editBounds = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2-90),y:Math.round(r.top+r.height/2-90),width:180,height:180}})()`);
    const editDetail = await waitForVisibleDetail(wc, editBounds);
    const editMs = Math.round(performance.now() - editStart);
    await fs.writeFile(path.join(output, 'local-edit-detail.png'), (await wc.capturePage()).toPNG());
    console.log(JSON.stringify({ width, height, previewReadyMs, importedMs, detailMs, detail, visible, savedBytes, planetMs, planetDetail,
      editMs, editDetail, panFrames: frameGaps.length, panLargestFrameGapMs: Math.round(Math.max(...frameGaps)), output }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    app.exit(1);
  } finally { clearTimeout(stop); }
}));
require('../../electron/main.cjs');
