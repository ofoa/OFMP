// History delta smoke: proves that undo/redo replays a project delta instead of
// restoring a full snapshot, and that the layered runtime stays consistent.
// Run with: npm run test:history-delta
const { app } = require('electron');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test', 'history-delta-' + Date.now());
app.setName('ofmp-history-delta-' + process.pid);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => {
  console.error('History delta smoke timed out');
  app.exit(2);
}, 120000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents, run = (code) => wc.executeJavaScript(code);
    wc.on('console-message', (event) => {
      if (event.level === 'error' || event.level >= 3) console.error('Renderer:', event.message);
    });
    try {
      win.setSize(1400, 900);
      await run(`new Promise(resolve => {
        const check = () => typeof __ofmpLoadProjectForTest === 'function' ? resolve() : setTimeout(check, 50);
        check();
      })`);
      // 普通道路要显式关闭智能道路：默认 primary 会建成装配，反向操作与删除
      // 会走智能成员逻辑，不适合验证普通要素的增量补丁。
      const fixture = await run(`(async () => {
        const { createProject, addFeature } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.extent = { width: 800, height: 600 };
        project.extensions.display = { lodEnabled: false };
        const road = addFeature(project, 'primary', [
          {x:100,y:300},{x:200,y:320},{x:300,y:290},{x:400,y:330},
          {x:500,y:300},{x:600,y:320},{x:700,y:300},
        ], { name: '测试道路', properties: { oneway: '' },
          extensions: { smartRoad: { enabled: false } } });
        addFeature(project, 'water', [{x:200,y:400},{x:600,y:400},{x:600,y:550},{x:200,y:550}]);
        await __ofmpLoadProjectForTest(project);
        window.__ofmpTraceHistory = true;
        window.__historyFullRestores = 0;
        const { HistoryCodec } = await import('./src/editor/state/history-codec.js');
        const restore = HistoryCodec.prototype.restore;
        HistoryCodec.prototype.restore = function (...args) {
          window.__historyFullRestores++;
          return restore.apply(this, args);
        };
        return { road: road.id };
      })()`);
      await wait(400);
      const snapshot = () => run(`(async () => {
        const { flattenLayeredProject } = await import('./src/editor/model/layered-schema.js');
        return flattenLayeredProject(__ofmpSaveProjectForTest());
      })()`);
      const ids = (value) => value.features.map((feature) => feature.id).sort().join();
      const nodesOf = (value) => JSON.stringify(
        value.features.find((feature) => feature.id === fixture.road)?.nodes);

      const before = await snapshot();
      await run(`__ofmpSelectFeatureForTest(${JSON.stringify(fixture.road)})`);
      await wait(250);
      const selection = await run('__ofmpSelectionSummary()');
      if (!selection.selected?.length) throw Error('fixture road was not selected');
      // 确定性几何编辑：反转线方向会重排节点，不依赖简化阈值。
      await run(`(() => {
        const edit = document.querySelectorAll('[role=menubar] > button')[1];
        edit.click();
        const item = [...document.querySelectorAll('.popup-menu > button')].find((button) =>
          /反转线方向|Reverse/.test(button.textContent));
        if (!item || item.disabled) throw Error('reverse action unavailable');
        item.click();
      })()`);
      await wait(500);
      const edited = await snapshot();
      const editedNodes = nodesOf(edited);
      const beforeNodes = nodesOf(before);
      if (editedNodes === beforeNodes) throw Error('reverse action did not change the line');

      await run(`document.getElementById('undo').onclick()`);
      await wait(700);
      const undone = await snapshot();
      await run(`document.getElementById('redo').onclick()`);
      await wait(700);
      const redone = await snapshot();

      const timings = (await run('window.__ofmpHistoryTiming')) || [];
      const fullRestores = await run('window.__historyFullRestores');
      const checks = {
        sameFeatureSet: ids(edited) === ids(before),
        editChangedGeometry: editedNodes !== beforeNodes,
        undoRestoredGeometry: nodesOf(undone) === beforeNodes,
        redoReappliedGeometry: nodesOf(redone) === editedNodes,
        deltaReplay: timings.slice(-2).length === 2 && timings.slice(-2).every((timing) => timing.mode === 'delta'),
        noFullRestore: fullRestores === 0,
      };
      console.log('HISTORY_DELTA', JSON.stringify({ checks, timings: timings.slice(-2) }, null, 2));
      if (Object.values(checks).some((value) => !value)) throw Error('history delta smoke failed: ' + JSON.stringify(checks));
      console.log('HISTORY_DELTA_PASS');
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require('../../electron/main.cjs');
