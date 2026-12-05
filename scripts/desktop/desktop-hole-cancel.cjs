const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');

const output = path.join(root, '.desktop-test', 'hole-cancel-' + Date.now());
app.setName('ofmp-hole-cancel-' + process.pid);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    if (!win.webContents.getURL().includes('index.html')) return;
    const wc = win.webContents;
    const run = (code) => wc.executeJavaScript(code);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 260));
    const click = async (x, y) => {
      const point = await run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`,
      );
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
      await wait();
    };
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };

    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1200, 900);
      win.hide();
      wc.setBackgroundThrottling(false);
      await wait();
      const areaId = await run(`(async()=>{
        const model=await import('./src/editor/model/model.js');
        const project=model.createProject();
        project.extent={width:1000,height:1000};
        project.extensions.display.lodEnabled=false;
        const area=model.addFeature(project,'water',
          [{x:300,y:300},{x:700,y:300},{x:700,y:700},{x:300,y:700}],{name:'测试水面'});
        await __ofmpLoadProjectForTest(project);
        __ofmpSelectFeatureForTest(area.id);
        return area.id;
      })()`);
      await wait();
      const before = await run(`JSON.stringify(__ofmpSaveProjectForTest())`);
      await run(`document.getElementById('holeTool').click()`);
      await key('Escape');
      const emptyCancelled = await run(`__ofmpInputDebug()`);
      assert.equal(emptyCancelled.tool, 'select');
      assert.deepEqual(emptyCancelled.selected, [areaId]);
      assert.equal(await run(`JSON.stringify(__ofmpSaveProjectForTest())`), before,
        'cancelling a hole before its first point must not edit the project');

      await run(`document.getElementById('holeTool').click()`);
      await click(250, 250);
      await click(450, 250);
      await click(450, 450);
      assert.equal((await run(`__ofmpInputDebug()`)).draftCount, 3);

      await key('Enter');
      const rejected = await run(`__ofmpInputDebug()`);
      assert.equal(rejected.tool, 'polygon');
      assert.equal(rejected.draftCount, 3);
      assert.equal(await run(`JSON.stringify(__ofmpSaveProjectForTest())`), before,
        'an invalid Enter must not edit the project');

      await key('Escape');
      const cancelled = await run(`__ofmpInputDebug()`);
      assert.equal(cancelled.tool, 'select');
      assert.equal(cancelled.draftCount, 0);
      assert.deepEqual(cancelled.selected, [areaId]);
      assert.equal(await run(`JSON.stringify(__ofmpSaveProjectForTest())`), before,
        'cancelling an invalid hole must not edit the project');

      console.log('PASS: invalid hole stays editable on Enter and cancels cleanly on Escape');
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.log(output);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);

require('../../electron/main.cjs');
