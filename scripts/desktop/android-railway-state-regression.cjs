const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'ofmp-mobile-railway-')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 390, height: 780, webPreferences: { webSecurity: false } });
  const js = code => win.webContents.executeJavaScript(code);
  await win.loadFile(path.join(process.cwd(), 'index.html'), { query: { 'android-preview': '1' } });
  await js(`(async () => {
    const { createProject, addFeature } = await import('./src/editor/model/model.js');
    const project = createProject();
    project.extent = { width: 320, height: 200 };
    addFeature(project, 'rail', [{x:40,y:70},{x:280,y:70}]);
    await __ofmpLoadProjectForTest(project);
  })()`);
  win.webContents.debugger.attach('1.3');
  const point = async (x, y) => js(`(() => {const p = new DOMPoint(${x},${y}).matrixTransform(document.querySelector('#map').getScreenCTM());return {x:p.x,y:p.y};})()`);
  const tap = async at => {
    await js(`(() => { const map = document.querySelector('#map'); for (const type of ['pointerdown','pointerup']) map.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'touch',pointerId:1,isPrimary:true,clientX:${at.x},clientY:${at.y},button:0})); })()`);
    await wait(120);
  };
  const hold = async at => {
    await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await wait(650);
    await win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(100);
  };
  await js("document.querySelector('#parallelRailwayTool').click()");
  assert.equal(await js("document.querySelector('#parallelRailwayTool').getAttribute('aria-pressed')"), 'true');
  await tap(await point(140, 70));
  assert.equal(await js("document.querySelector('#parallelRailwayTool').getAttribute('aria-pressed')"), 'true');
  await tap(await point(100, 150));
  assert.equal(await js("document.querySelector('#parallelRailwayTool').getAttribute('aria-pressed')"), 'false');
  await js("document.querySelector('#turnoutRailwayTool').click()");
  await hold(await point(100, 150));
  assert.equal(await js("!!document.querySelector('.popup-menu')"), false);
  assert.equal(await js("document.querySelector('#turnoutRailwayTool').getAttribute('aria-pressed')"), 'true');
  await js("document.querySelector('#androidToolCollapse').click()");
  await hold(await point(100, 150));
  assert.equal(await js("!!document.querySelector('.popup-menu')"), true);
  await js("document.querySelector('.popup-menu').remove();document.querySelector('#platformRailwayTool').click()");
  const click = async at => {
    for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({type,button:'left',clickCount:1,x:Math.round(at.x),y:Math.round(at.y)});
    await wait(150);
  };
  await click(await point(140, 70));
  assert.equal(await js("document.querySelector('.android-platform-lock-dock').hidden"), false);
  await click(await point(100, 150));
  assert.equal(await js("document.querySelector('#platformRailwayTool').getAttribute('aria-pressed')"), 'true');
  assert.equal(await js("document.querySelector('.android-tool-options[data-tool-options=railway]').hidden"), false);
  assert.equal(await js("document.querySelector('.android-platform-lock-dock').hidden"), true);
  await js("document.querySelector('#androidGroup-rail').click()");
  assert.equal(await js("document.querySelector('.android-tool-options[data-tool-options=railway]').hidden"), true);
  assert.equal(await js("document.querySelector('.android-platform-lock-dock').hidden"), true);
  console.log('Parallel selection and blank exit; turnout and normal long press passed.');
  win.destroy();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
