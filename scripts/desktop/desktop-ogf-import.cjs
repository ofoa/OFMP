// File → Load OGF data…: the JOSM-style box download for OpenGeoFiction.
// Runs the real renderer, drags a geographic box on the map, merges a stubbed
// server response into the current map, undoes it, then loads a downloaded
// project through the ordinary open pipeline.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'ofmp-ogf-import-')));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SAMPLE_XML = `<osm version="0.6" generator="OpenGeoFiction">
  <node id="1" lat="24.1100" lon="141.8100"/><node id="2" lat="24.1100" lon="141.8300"/>
  <node id="3" lat="24.1300" lon="141.8300"/><node id="4" lat="24.1300" lon="141.8100"/>
  <node id="5" lat="24.1200" lon="141.8200"><tag k="place" v="town"/><tag k="name" v="测试镇"/></node>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/>
    <tag k="landuse" v="forest"/><tag k="name" v="林地"/></way>
  <way id="11"><nd ref="1"/><nd ref="3"/><tag k="highway" v="primary"/><tag k="name" v="主街"/></way>
</osm>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1280, height: 840,
    // Rendering during a drag is published on requestAnimationFrame; a hidden
    // window without this flag would silently drop every intermediate frame.
    webPreferences: { webSecurity: false, backgroundThrottling: false },
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const count = () => js(`(()=>{const e=[...document.querySelectorAll('*')]
    .find(n=>n.children.length===0&&/个对象/.test(n.textContent));return e?e.textContent.trim():'?';})()`);
  // A hidden window throttles requestAnimationFrame, so the drag preview would
  // never be painted; park the window offscreen-active instead.
  win.showInactive();
  await win.loadFile(path.join(process.cwd(), 'index.html'));
  await js(`new Promise((resolve,reject)=>{const deadline=Date.now()+40000;
    const ready=()=>typeof window.__ofmpLoadProjectForTest==='function'?resolve()
      :Date.now()>deadline?reject(Error('editor did not start')):setTimeout(ready,100);ready()})`);

  await js(`(async()=>{
    const m = await import('./src/editor/model/model.js');
    const p = m.createProject();
    p.name = 'OGF 合并目标';
    p.extent = { width: 1000, height: 800 };
    p.extensions.source = { bbox: [141.8, 24.1, 141.9, 24.2] };
    m.addFeature(p, 'street', [{x:100,y:100},{x:900,y:700}], { name: '原有道路' });
    await window.__ofmpLoadProjectForTest(p);
  })()`);
  await wait(400);
  assert.equal(await count(), '1 个对象');

  await js(`document.querySelectorAll('.menu-bar button')[0].click()`);
  await wait(150);
  assert.equal(await js(`(()=>{const b=[...document.querySelectorAll('.popup-menu button')]
    .find(x=>x.textContent.includes('OGF'));if(!b)return 'missing';if(b.disabled)return 'disabled';b.click();return 'ok';})()`), 'ok');
  await wait(300);
  assert.equal(await js(`document.querySelector('#ogfDownloadDialog [name=ogfMode]').value`), 'merge');
  assert.equal(await js(`document.querySelector('#ogfDownloadDialog [name=west]').value`), '141.8');
  assert.equal(await js(`document.querySelector('#ogfPick').disabled`), false);

  // Drag from world (60,560) to (420,760); the box is docked right, so this
  // area of the canvas stays clear.
  await js(`document.querySelector('#ogfPick').click()`);
  await wait(150);
  const pixels = JSON.parse(await js(`(()=>{const map=document.querySelector('#map');
    const at=(x,y)=>{const p=new DOMPoint(x,y).matrixTransform(map.getScreenCTM());
      return {x:Math.round(p.x),y:Math.round(p.y)};};
    return JSON.stringify({a:at(60,560),b:at(420,760)});})()`));
  const send = (type, at, extra = {}) =>
    win.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, x: at.x, y: at.y, ...extra });
  send('mouseDown', pixels.a);
  await wait(80);
  send('mouseMove', { x: Math.round((pixels.a.x + pixels.b.x) / 2), y: Math.round((pixels.a.y + pixels.b.y) / 2) }, { buttons: 1 });
  await wait(120);
  send('mouseMove', pixels.b, { buttons: 1 });
  await wait(150);
  assert.equal(await js(`!!document.querySelector('#overlay rect[stroke="#c2410c"]')`), true,
    'the drag must paint its geographic box on the map');
  send('mouseUp', pixels.b);
  await wait(300);
  const picked = JSON.parse(await js(`JSON.stringify(['west','east','south','north']
    .map(k=>+document.querySelector('#ogfDownloadDialog [name='+k+']').value))`));
  const expected = [141.806, 141.842, 24.105, 24.13];
  picked.forEach((value, index) =>
    assert.ok(Math.abs(value - expected[index]) < 0.0015, `box edge ${index}: ${value} vs ${expected[index]}`));

  // Merge a stubbed response so the test runs without network access.
  await js(`window.fetch = async () => ({ ok: true, status: 200, text: async () => ${JSON.stringify(SAMPLE_XML)} }); true`);
  await js(`document.querySelector('#ogfDownloadDialogApply').click()`);
  await wait(1200);
  assert.match(await js(`document.querySelector('#toast').textContent`), /已合并 OGF 数据：3 个地物/);
  assert.equal(await count(), '4 个对象');
  assert.equal(await js(`document.querySelector('#caption').textContent`), 'OGF 合并目标');
  await js(`document.querySelector('#undo').click()`);
  await wait(500);
  assert.equal(await count(), '1 个对象', 'a merge must be one undoable edit');

  // A downloaded project opens as its own map with geographic bounds.
  const opened = JSON.parse(await js(`(async()=>{
    const m = await import('./src/editor/import/osm.js');
    const { project, stats } = m.createProjectFromOsm(${JSON.stringify(SAMPLE_XML)}, { bbox: [141.8, 24.1, 141.9, 24.2] });
    await window.__ofmpLoadProjectForTest(project);
    const e = await import('./src/editor/export/osm.js');
    return JSON.stringify({ stats, bounds: !!e.geoBounds(project), extent: project.extent });
  })()`));
  await wait(500);
  assert.equal(opened.stats.features, 3);
  assert.equal(opened.bounds, true, 'the new map must be exportable as OSM');
  assert.ok(Math.abs(opened.extent.width - 10157.65) < 1);
  assert.equal(await count(), '3 个对象');
  assert.equal(await js(`document.querySelector('#caption').textContent`), 'OGF 24.100, 141.800');
  console.log('OGF import: dialog, box pick, merge, undo and open all passed.');
  win.destroy();
  app.exit(0);
}).catch((error) => {
  console.error('OGF import test failed:', error);
  app.exit(1);
});
