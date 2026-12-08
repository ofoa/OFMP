const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(os.tmpdir(), `ofmp-planet-test-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
let savedFile;
dialog.showSaveDialog = async (_window, options) => {
  savedFile = path.join(output, options.defaultPath);
  return { canceled: false, filePath: savedFile };
};
const watchdog = setTimeout(() => app.exit(2), 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, js = code => wc.executeJavaScript(code);
  const input = await createNativeInput(wc);
  const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
  const errors = [];
  wc.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const until = async condition => {
    for (let i = 0; i < 100; i++) {
      const result = await js(condition);
      if (result) return result;
      await wait();
    }
    throw Error(`Timed out: ${condition}\n${errors.join('\n')}`);
  };
  const point = (selector, dx = 0, dy = 0) => js(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x:r.x+r.width/2+${dx}, y:r.y+r.height/2+${dy} };
  })()`);
  const click = async selector => input.click(await point(selector));
  const choose = async (selector, delta) => {
    const current = await js(`(() => {
      const select=document.querySelector(${JSON.stringify(selector)});
      select.focus(); return select.selectedIndex;
    })()`);
    for (let i = 0; i < Math.abs(delta - current); i++)
      await input.key(delta > current ? 'ArrowDown' : 'ArrowUp');
    await input.key('Tab');
  };
  const fill = async (selector, value) => {
    await click(selector);
    await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
    await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
    await input.key('Tab');
  };
  const importFile = async (bytes, filename) => js(`(() => {
    const bytes=Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString('base64'))}),c=>c.charCodeAt(0));
    const dt=new DataTransfer();dt.items.add(new File([bytes],${JSON.stringify(filename)},{type:'image/tiff'}));
    const file=document.getElementById('fileTerrainImport');file.files=dt.files;file.dispatchEvent(new Event('change'));
  })()`);
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1400, 1000);
    wc.focus();
    await js(`(async () => {
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const plane=createProject('Selection fixture',800,600);
      plane.extent={width:800,height:600};
      for (const [key,y] of [['rail',150],['metro',230],['tertiary',320]])
        addFeature(plane,key,[{x:140,y},{x:450,y}],{extensions:{ordinaryRoad:true}});
      Object.assign(plane.extensions.display, {boxSameLayer:true,boxSameSublayer:true});
      await window.__ofmpLoadProjectForTest(plane);
    })()`);
    await until("document.querySelector('#map').getBoundingClientRect().width > 0");
    await click('#layerList [data-category=rail] .layer-name');
    await until("document.querySelector('#layerList [data-category=rail]').classList.contains('current')");
    await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
    const selected = await js("[...document.querySelectorAll('#overlay [data-node]')].map(node => Number(node.getAttribute('cy')))");
    assert.deepEqual(selected, [150, 150]);
    const selectAll = async () => {
      await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
      return js("[...document.querySelectorAll('#overlay [data-node]')].map(node => Number(node.getAttribute('cy'))).sort((a,b)=>a-b)");
    };
    const setScope = (onlyCategory, onlyLayer) => js(`(async () => {
      const { createProject, addFeature } = await import('./src/editor/model/model.js');
      const p = createProject();
      p.extent = { width: 800, height: 600 };
      for (const [category,y,end] of [['rail',150,450],['rail',175,900],['metro',230,450],['tertiary',320,450]])
        addFeature(p, category, [{x:140,y},{x:end,y}], { extensions: { ordinaryRoad: true } });
      Object.assign(p.extensions.display, {boxSameLayer:${onlyCategory},boxSameSublayer:${onlyLayer},boxFullyInside:true});
      await window.__ofmpLoadProjectForTest(p);
    })()`);
    for (const [onlyCategory, ys] of [[true, [150,150,230,230]], [false, [150,150,230,230,320,320]]]) {
      await setScope(onlyCategory, false);
      await click('#layerList [data-category=rail] .layer-name');
      assert.deepEqual(await selectAll(), ys);
    }
    await click('#engineeringTool');
    await click('[data-engineering-guide=spiral]');
    await choose('#engineeringTransitionControl', 1);
    await until("document.querySelector('#engineeringTransitionControl').value==='length'");
    assert.match(await js("document.querySelector('[data-panel=engineering]').textContent"), /最大缓和曲线长度/);
    await js("document.activeElement.blur()");
    await input.key('q');
    await until("!!document.querySelector('#engineeringQuickTransitionControl')");
    await choose('#engineeringQuickTransitionControl', 1);
    await until("!!document.querySelector('#engineeringQuick-maximumTransitionLength')");
    assert.equal(await js("!!document.querySelector('#engineeringQuick-rate')"), false);
    await choose('#engineeringQuickTransitionControl', 0);
    await until("!!document.querySelector('#engineeringQuick-rate')");

    await js(`(async () => {
      const {createPlanet}=await import('./src/planet/project.js');
      const {projectCoordinate}=await import('./src/planet/coordinates.js');
      const p=createPlanet(), body=p.extensions.planet, c=projectCoordinate(0,1,body);
      body.view='mercator';body.latitude=1;
      body.viewport={x:c.x-180000,y:c.y-110000,w:360000,h:220000,projection:'mercator'};
      await window.__ofmpLoadProjectForTest(p);
    })()`);
    await until("document.querySelector('#planetProjection')?.value==='mercator'");
    assert.equal(await js("document.querySelector('[data-planet=settings],[data-planet=apply]')"), null);
    const menu = name => js(`[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent===${JSON.stringify(name)})?.getBoundingClientRect().toJSON()`);
    const toolsMenu = await menu('工具');
    await input.click({ x: toolsMenu.x + toolsMenu.width / 2, y: toolsMenu.y + toolsMenu.height / 2 });
    assert.equal(await js("document.querySelector('.popup-menu button').disabled"), false);
    assert.equal(await js("[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('生成复线')).disabled"), true);
    await click('.popup-menu button');
    await input.click(await point('#map', -100));
    await input.click(await point('#map', 100));
    await input.key('Enter');
    await until("document.querySelector('#overlay [data-measurement] text')?.textContent.includes('km')");
    await input.key('Escape');

    await choose('#planetProjection', 0);
    await until("!document.querySelector('.planet-globe').hidden");
    await input.key('m');
    await input.click(await point('.planet-globe canvas', -80));
    await input.click(await point('.planet-globe canvas', 80));
    await input.key('Enter');
    await until("document.querySelector('.planet-globe [data-measurement] text')?.textContent.includes('km')");
    assert.ok(await js(`(() => {
      const boxes=[...document.querySelectorAll('.planet-globe [data-measurement] text')].map(n=>n.getBoundingClientRect());
      return boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<b.left||b.right<a.left||a.bottom<b.top||b.bottom<a.top));
    })()`), 'globe mileage labels must not overlap');
    await fs.writeFile(path.join(output, 'globe-measure.png'), (await wc.capturePage()).toPNG());
    await input.key('Escape');
    for (const [index, name] of [[2, 'north'], [3, 'south'], [1, 'mercator']]) {
      await choose('#planetProjection', index);
      await until(`document.querySelector('#planetProjection').value==='${name}' && document.querySelector('.planet-globe').hidden`);
    }

    const { writeArrayBuffer, fromArrayBuffer } = await import('geotiff');
    const tiles = [];
    for (const index of [0, 1]) {
      const tile = writeArrayBuffer(Array.from({ length: 16 }, (_, i) => 5 + 10 * Math.floor(i / 4)), {
        width: 4, height: 4, BitsPerSample: [8], SampleFormat: [1], SamplesPerPixel: 1,
        PhotometricInterpretation: 1, GTModelTypeGeoKey: 2, GeographicTypeGeoKey: 4326,
        ModelPixelScale: [.02, .02, 0], ModelTiepoint: [0, 0, 0, index * .08, 1, 0],
      });
      tiles.push(tile);
      await importFile(tile, `terrain-${index}.tif`);
      await until("!!document.querySelector('#terrainImport[open]')");
      await click('#terrainImportApply');
      await until("!document.querySelector('#terrainImport[open]')");
    }
    await click('[data-planet=export]');
    await choose('#planetExportScope', 1);
    for (const [key, value] of Object.entries({ west: -.1, east: .25, south: .85, north: 1.15 }))
      await fill(`#planetExportScopeDialog [name=${key}]`, value);
    await click('#planetExportScopeDialogApply');
    await until("document.querySelector('#exportDialog').open");
    await choose('#exportFormat', 5);
    assert.equal(await js("document.querySelector('#exportFormat').value"), 'tiff');
    await fill('#exportWidth', 350);
    await click('#confirmExport');
    await until("!document.querySelector('#exportDialog').open");
    const bytes = await fs.readFile(savedFile);
    const image = await (await fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).getImage();
    assert.equal(image.getWidth(), 350);
    assert.equal(image.getGeoKeys().ProjectedCSTypeGeoKey, 3857);
    assert.ok(Math.abs(image.getOrigin()[0] - (-.1 * Math.PI / 180 * 6378137)) < 1e-5);

    await click('[data-planet=export]');
    await click('#planetExportScopeDialogApply');
    await input.drag(await point('#map', -230, -130), await point('#map', 190, 120));
    await input.key('Enter');
    await until("document.querySelector('#exportDialog').open");
    await input.key('Escape');
    await until("!document.querySelector('#exportDialog').open");
    await click('[data-planet=export]');
    await choose('#planetExportScope', 2);
    await click('#planetExportScopeDialogApply');
    await until("document.querySelector('#exportDialog').open");
    await click('#confirmExport');
    await until("!document.querySelector('#exportDialog').open");
    const worldBytes = await fs.readFile(savedFile);
    const world = await (await fromArrayBuffer(worldBytes.buffer.slice(worldBytes.byteOffset,
      worldBytes.byteOffset + worldBytes.byteLength))).getImage();
    assert.ok(Math.abs(world.getOrigin()[0] + Math.PI * 6378137) < 1e-5);
    assert.equal(world.getWidth(), world.getHeight());

    const fileMenu = await menu('文件');
    await input.click({ x: fileMenu.x + fileMenu.width / 2, y: fileMenu.y + fileMenu.height / 2 });
    const terrain = await js("[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('导出地形')).getBoundingClientRect().toJSON()");
    await input.click({ x: terrain.x + terrain.width / 2, y: terrain.y + terrain.height / 2 });
    await click('#terrainExportApply');
    await until("!document.querySelector('#terrainExport[open]')");
    assert.deepEqual(await fs.readFile(savedFile), Buffer.from(tiles[0]));
    await input.keyDown('Control'); await input.key('s'); await input.keyUp('Control');
    await until("document.querySelector('#saveState').textContent.includes('项目已保存')");
    const planet = JSON.parse(await fs.readFile(savedFile, 'utf8'));
    const atlas = planet.extensions.planetAtlas;
    const contours = Object.values(atlas.features).filter(feature => feature.extensions.terrainTile);
    assert.deepEqual(contours.map(feature => +feature.tags.ele).sort((a,b)=>a-b), [10, 20, 30]);
    for (const feature of contours) {
      const longitudes = feature.nodes.map(id => atlas.nodes[id][0] / 1e8);
      assert.ok(Math.min(...longitudes) < .02 && Math.max(...longitudes) > .14);
    }
    console.log('Planet toolbar, menu, measurement, terrain and GeoTIFF verified in', output);
    clearTimeout(watchdog); app.exit(0);
  } catch (error) {
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    console.error(error, errors, output);
    clearTimeout(watchdog); app.exit(1);
  }
}));
require('../../electron/main.cjs');
