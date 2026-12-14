const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');

const output = path.join(root, '.desktop-test', 'multipolygon-selection-' + Date.now());
app.setName('ofmp-multipolygon-selection-' + process.pid);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    if (!win.webContents.getURL().includes('index.html')) return;
    const wc = win.webContents;
    const run = (code) => wc.executeJavaScript(code);
    const wait = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
    const click = async (x, y) => {
      const point = await run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`,
      );
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
      await wait();
    };

    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1200, 900);
      win.hide();
      wc.setBackgroundThrottling(false);
      await wait();

      const ids = await run(`(async()=>{
        const model=await import('./src/editor/model/model.js');
        const project=model.createProject();
        project.extent={width:1000,height:1000};
        project.extensions.display.lodEnabled=false;
        const outer=model.addFeature(project,'water',
          [{x:300,y:300},{x:700,y:300},{x:700,y:700},{x:300,y:700}],{name:'测试水面'});
        outer.holes=[[{x:450,y:450},{x:550,y:450},{x:550,y:550},{x:450,y:550}].map(point=>{
          const id=crypto.randomUUID();project.nodes[id]=point;return id;
        })];
        const legacy=JSON.parse(JSON.stringify(project));
        await __ofmpLoadProjectForTest(legacy);
        const saved=__ofmpSaveProjectForTest();
        const relation=Object.values(saved.entities.osm.relations)
          .find(item=>item.tags?.type==='multipolygon');
        return {
          relation:relation.id,
          outer:relation.members.find(member=>member.role==='outer').ref,
          inner:relation.members.find(member=>member.role==='inner').ref,
        };
      })()`);
      await wait(500);

      await click(350, 350);
      let state = await run(`__ofmpInputDebug()`);
      assert.deepEqual(state.selectedRelations, [ids.relation]);
      assert.deepEqual(state.selected, []);

      await click(300, 500);
      state = await run(`__ofmpInputDebug()`);
      assert.deepEqual(state.selectedRelations, []);
      assert.deepEqual(state.selected, [ids.outer]);

      await click(450, 500);
      state = await run(`__ofmpInputDebug()`);
      assert.deepEqual(state.selectedRelations, []);
      assert.deepEqual(state.selected, [ids.inner]);

      await click(500, 500);
      state = await run(`__ofmpInputDebug()`);
      assert.deepEqual(state.selectedRelations, []);
      assert.deepEqual(state.selected, [], 'the geometric hole is not relation interior');

      const persisted = await run(`__ofmpSaveProjectForTest()`);
      assert.equal(Object.values(persisted.entities.osm.ways).some((way) => way.holes !== undefined), false);
      assert.equal(Object.keys(persisted.entities.osm.relations).length, 1);
      assert.equal(Object.keys(persisted.entities.osm.ways).length, 2);

      console.log('PASS: legacy holes migrate and relation/member selection priority is correct');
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
