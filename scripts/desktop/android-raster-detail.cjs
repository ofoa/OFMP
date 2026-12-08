const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android/Sdk');
const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const serial = process.env.OFMP_ANDROID_SERIAL || 'emulator-5556';
const file = process.argv[2];
const command = (...args) => execFileSync(adb, ['-s', serial, ...args], { encoding: 'utf8', timeout: 10000 }).trim();
const wait = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const pid = command('shell', 'pidof', 'org.ofmp.editor').split(' ')[0];
  const port = command('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
  let socket;
  try {
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = pages.find(p => new URL(p.url).pathname === '/index.html');
    assert.ok(page, 'editor WebView is open');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let next = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const reply = JSON.parse(event.data), request = pending.get(reply.id);
      if (!request) return;
      pending.delete(reply.id);
      if (reply.error) request.reject(Error(reply.error.message));
      else request.resolve(reply.result);
    };
    const send = (method, params) => new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
      return reply.result.value;
    };
    const until = async expression => {
      for (let retry = 0; retry < 125; retry++) {
        if (await evaluate(expression)) return;
        await wait();
      }
      throw Error('Timeout: ' + expression);
    };
    await until('typeof __ofmpLoadProjectForTest==="function"');
    const makeFixture = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 4096;
      canvas.height = 2048;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 4096, 2048);
      ctx.fillStyle = '#000';
      for (let x = 0; x < 4096; x += 2) ctx.fillRect(x, 0, 1, 2048);
      const data = canvas.toDataURL(), preview = await desktop.previewRaster(data);
      const token = await desktop.openRasterSource(data, 'bitmap');
      try {
        const bytes = await desktop.readRasterWindow(token, { x: 1300, y: 128, w: 8, h: 1, width: 8, height: 1 });
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        canvas.width = 8;
        canvas.height = 1;
        ctx.drawImage(image, 0, 0);
        image.close();
        window.rasterAudit = { data, previewData: preview.previewData, rasterSource: preview.rasterSource };
        return { width: preview.size.width, preview: preview.rasterSource.previewWidth,
          pixels: Array.from(ctx.getImageData(0, 0, 8, 1).data).filter((_, index) => index % 4 === 0) };
      } finally { await desktop.closeRasterSource(token); }
    };
    const result = await evaluate('(' + makeFixture + ')()');
    assert.equal(result.width, 4096);
    assert.equal(result.preview, 2048);
    assert.deepEqual(result.pixels, [0, 255, 0, 255, 0, 255, 0, 255]);
    if (file) {
      const project = JSON.parse(fs.readFileSync(file, 'utf8'));
      project.references = [{ id: 'android-raster-audit', name: 'Android raster audit', opacity: 1,
        visible: true, x: 0, y: 0, width: 4096, height: 2048 }];
      project.extent = { width: 4096, height: 2048 };
      await evaluate('(() => {const p=' + JSON.stringify(project) +
        ';Object.assign(p.references[0],window.rasterAudit);return __ofmpLoadProjectForTest(p);})()');
      assert.equal(await evaluate('!!document.querySelector("#referenceScene [data-raster-detail]")'), false);
      await evaluate('for(let i=0;i<18;i++) document.getElementById("zoomIn").click(); true');
      try { await until('!!document.querySelector("#referenceScene [data-raster-detail]")'); }
      catch (error) {
        console.error(await evaluate('JSON.stringify({view:document.getElementById("map").getAttribute("viewBox"),width:document.getElementById("map").clientWidth,zoom:document.getElementById("zoomLabel").textContent,images:document.querySelectorAll("#referenceScene image").length,toast:document.getElementById("toast").textContent})'));
        throw error;
      }
    }
    console.log(JSON.stringify({ serial, ...result, editorZoom: !!file }));
  } finally {
    socket?.close();
    command('forward', '--remove', 'tcp:' + port);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
