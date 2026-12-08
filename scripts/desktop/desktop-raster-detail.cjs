const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', 'raster-detail');
const savedFile = path.join(output, 'raster-detail.ofmp');
app.setPath('userData', path.join(output, 'profile-' + Date.now()));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedFile });
const timer = setTimeout(() => app.exit(2), 120000);
const wait = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = expression => wc.executeJavaScript(expression);
  const until = async (check) => {
    for (let retry = 0; retry < 100; retry++) {
      if (await run(check)) return;
      await wait();
    }
    throw Error('Timeout: ' + check);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1400, 940);
    wc.focus();
    const input = await createNativeInput(wc);
    await until('typeof __ofmpLoadProjectForTest === "function"');
    await run(`(async () => {
      const { createProject } = await import('./src/editor/model/model.js');
      const p = createProject(); p.extent = { width: 8192, height: 4096 };
      await __ofmpLoadProjectForTest(p);
    })()`);
    const pixels = Buffer.alloc(8192 * 4096);
    for (let y = 0; y < 4096; y++) for (let x = 1; x < 8192; x += 2) pixels[y * 8192 + x] = 255;
    const png = await sharp(pixels, { raw: { width: 8192, height: 4096, channels: 1 } }).png().toBuffer();
    const fixture = path.join(output, 'striped-8192.png');
    await fs.writeFile(fixture, png);
    const document = await wc.debugger.sendCommand('DOM.getDocument');
    const field = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: document.root.nodeId, selector: '#fileImport' });
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: field.nodeId, files: [fixture] });
    await until('document.getElementById("importDialog").open');
    await run('document.getElementById("importPlacement").value="origin"; document.getElementById("confirmImport").click()');
    await until('!!document.querySelector("#referenceScene image") && !document.getElementById("importDialog").open');
    assert.equal(await run('!!document.querySelector("[data-raster-detail]")'), false);
    const overview = await run(`(async()=>{const image=new Image();image.src=document.querySelector('#referenceScene image').getAttribute('href');
      await image.decode();return image.width})()`);
    assert.equal(overview, 4096);
    const center = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    for (let step = 0; step < 17; step++) await input.wheel(center, -100);
    await until('!!document.querySelector("#referenceScene [data-raster-detail]")');
    const detail = await run(`(async()=>{
      const image=new Image();image.src=document.querySelector('[data-raster-detail]').getAttribute('href');await image.decode();
      const canvas=document.createElement('canvas');canvas.width=8;canvas.height=1;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
      return {width:image.width,height:image.height,values:[...ctx.getImageData(0,0,8,1).data].filter((_,i)=>i%4===0)};
    })()`);
    assert.ok(detail.width <= 2048 && detail.height <= 2048);
    assert.deepEqual(detail.values, [0, 255, 0, 255, 0, 255, 0, 255]);
    await fs.rm(savedFile, { force: true });
    await run('document.getElementById("saveAs").click()');
    let project;
    for (let retry = 0; retry < 100; retry++) {
      try { project = JSON.parse(await fs.readFile(savedFile, 'utf8')); break; }
      catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        await wait();
      }
    }
    assert.ok(project);
    assert.equal(project.references[0].data, 'data:image/png;base64,' + png.toString('base64'));
    assert.equal(project.references[0].rasterSource.width, 8192);
    assert.equal(project.references[0].rasterDetail, undefined);
    await run(`__ofmpLoadProjectForTest(${JSON.stringify(project)})`);
    for (let step = 0; step < 17; step++) await input.wheel(center, -100);
    await until('!!document.querySelector("#referenceScene [data-raster-detail]")');

    const { writeArrayBuffer } = await import('geotiff');
    const geoWidth = 6144, geoHeight = 512;
    const tiffValues = new Uint8Array(geoWidth * geoHeight);
    for (let i = 1; i < tiffValues.length; i += 2) tiffValues[i] = 255;
    const tiff = Buffer.from(await writeArrayBuffer(tiffValues, { width: geoWidth, height: geoHeight,
      GeographicTypeGeoKey: 4326, ModelPixelScale: [0.0001, 0.0001, 0], ModelTiepoint: [0, 0, 0, 20, 20, 0],
      BitsPerSample: [8], SamplesPerPixel: 1, PhotometricInterpretation: 1 }));
    const tiffResult = await run(`(async()=>{
      const data=${JSON.stringify(tiff.toString('base64'))};
      const preview=await desktop.decodeGeoTIFF(data), key=await desktop.openRasterSource(data,'tiff');
      try {
        const bytes=await desktop.readRasterWindow(key,{x:2048,y:16,w:8,h:1,width:8,height:1});
        const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
        const canvas=document.createElement('canvas');canvas.width=8;canvas.height=1;
        const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);image.close();
        return { width:preview.size.width, pixels:[...ctx.getImageData(0,0,8,1).data].filter((_,i)=>i%4===0) };
      } finally { await desktop.closeRasterSource(key); }
    })()`);
    assert.equal(tiffResult.width, 4096);
    assert.deepEqual(tiffResult.pixels, detail.values);
    console.log(JSON.stringify({ output, overview, detail, tiffResult }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    app.exit(1);
  } finally { clearTimeout(timer); }
}));
require('../../electron/main.cjs');
