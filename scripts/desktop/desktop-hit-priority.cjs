const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(root, '.desktop-test', `hit-priority-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const run = async (expression) => {
    const result = await wc.debugger.sendCommand('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1400, 900);
    wc.focus();
    const loadFixture = async (topLayer) => run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject();
      p.extent={width:600,height:350};
      p.extensions.display={...p.extensions.display,lodEnabled:false,labelCollision:false};
      const centre=addFeature(p,'primary',[{x:80,y:175},{x:520,y:175}],{
        name:'smart centreline',
        extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:8,backwardWidth:8,medianWidth:0}}
      });
      const peer=addFeature(p,${JSON.stringify(topLayer)},[{x:250,y:175},{x:520,y:175}],{
        name:'overlapping peer',
        extensions:{smartRoad:{enabled:false}}
      });
      window.__hitFixture={centre:centre.id,peer:peer.id,topLayer:${JSON.stringify(topLayer)}};
      await window.__ofmpLoadProjectForTest(p);
    })()`);
    const pointAt = async (x) => run(`(()=>{
        const point=new DOMPoint(${x},175).matrixTransform(document.getElementById('map').getScreenCTM());
        return {x:point.x,y:point.y};
      })()`);
    const clickFixture = async (x = 300, button = 'left') => {
      await input.click(await pointAt(x), { button });
      await wait(200);
      return { fixture: await run('window.__hitFixture'), selected: await run('window.__ofmpInputDebug().selected') };
    };
    await loadFixture('primary');
    await wait(500);
    const sameLayer = await clickFixture();
    assert.deepEqual(sameLayer.selected, [sameLayer.fixture.centre],
      `clicking a smart-road centreline over a same-layer path must select the centreline source: ${JSON.stringify(sameLayer)}`);
    await loadFixture('rail');
    await wait(350);
    const higherLayer = await clickFixture();
    assert.deepEqual(higherLayer.selected, [higherLayer.fixture.peer],
      `a visibly higher rail must still win over the road centreline: ${JSON.stringify(higherLayer)}`);
    await clickFixture(150);
    const selectedCentreline = await run('window.__ofmpInputDebug().selected');
    await clickFixture(300, 'right');
    const rightClickSelected = await run('window.__ofmpInputDebug().selected');
    assert.deepEqual(rightClickSelected, selectedCentreline,
      `right-clicking an overlap must retain the already selected path: ${JSON.stringify({ selectedCentreline, rightClickSelected })}`);
    await input.key('Escape');
    await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=createProject(); p.extent={width:600,height:350};
      p.extensions.display={...p.extensions.display,lodEnabled:false,labelCollision:false};
      const road=addFeature(p,'primary',[{x:80,y:175},{x:520,y:175}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:8,backwardWidth:8,medianWidth:0}}});
      p.styles.bridge_name.iconVisible=false;
      p.styles.bridge_name.label={...p.styles.bridge_name.label,sizePx:22};
      p.styles.spring.iconVisible=false;
      p.styles.spring.label={...p.styles.spring.label,opacity:0};
      p.extensions.display.styleRanges.spring=[];
      const marker=addFeature(p,'bridge_name',[{x:300,y:175}],{name:'Harbour Bridge'});
      const hidden=addFeature(p,'spring',[{x:460,y:175}],{name:'Hidden Spring'});
      window.__textOnly={road:road.id,marker:marker.id,hidden:hidden.id};
      await window.__ofmpLoadProjectForTest(p);
    })()`);
    await wait(300);
    const textOnly = await run('window.__textOnly');
    const textEdge = () => run(`(()=>{
      const label=document.querySelector('#scene [data-label="'+window.__textOnly.marker+'"]');
      if(!label)throw Error('Expected visible bridge text');
      const r=label.getBoundingClientRect(),x=r.right+3,y=(r.top+r.bottom)/2;
      return {x,y,glyph:document.elementsFromPoint(x,y).some(e=>e.closest('[data-label]')===label)};
    })()`);
    const edge = await textEdge();
    assert.equal(edge.glyph, false, 'exercise padding outside the actual text glyph');
    await input.click(edge);
    assert.deepEqual(await run('__ofmpInputDebug().selected'), [textOnly.marker]);
    await clickFixture(150);
    assert.deepEqual(await run('__ofmpInputDebug().selected'), [textOnly.road]);
    await input.click(edge, { button: 'right' });
    assert.deepEqual(await run('__ofmpInputDebug().selected'), [textOnly.marker], 'visible text owns the context menu above a selected smart road');
    await input.key('Escape');
    await input.drag(edge, { x: edge.x + 24, y: edge.y + 31 }, { steps: 8 });
    const moved = await textEdge();
    // Keep reporting the padding drag delta while its exact displacement is unverified.
    await clickFixture(460);
    assert.deepEqual(await run('__ofmpInputDebug().selected'), [textOnly.road], 'invisible text has no hit target');
    for (const [key, tool] of [['=', 'parallelRailwayTool'], ['-', 'platformRailwayTool']]) {
      const fixture = await run(`(async()=>{
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const p=createProject(); p.extent={width:600,height:350};
        p.extensions.display.lodEnabled=false;
        for (const layer of ['rail','building','traffic_signals']) {
          p.styles[layer].paintClass=layer==='traffic_signals'?'marker':'entity';
          p.extensions.display.styleRanges[layer]=[];
        }
        const rail=addFeature(p,'rail',[{x:80,y:175},{x:520,y:175}]);
        const building=addFeature(p,'building',[{x:220,y:145},{x:380,y:145},{x:380,y:195},{x:220,y:195}],{level:2});
        const marker=addFeature(p,'traffic_signals',[{x:400,y:175}]);
        await __ofmpLoadProjectForTest(p);
        return {rail:rail.id,building:building.id,marker:marker.id};
      })()`);
      await input.click(await pointAt(300));
      assert.deepEqual(await run('__ofmpInputDebug().selected'), [fixture.building], 'in ordinary mode the raised building wins');
      await input.click(await pointAt(400));
      assert.deepEqual(await run('__ofmpInputDebug().selected'), [fixture.marker], 'in ordinary mode the marker is above the railway');
      await input.click(await pointAt(580));
      await input.key(key);
      assert.equal(await run(`document.getElementById('${tool}').getAttribute('aria-pressed')`), 'true');
      assert.deepEqual(await run(`(()=>{
        const scene=document.getElementById('scene');
        const rail=[...scene.querySelectorAll('[data-id="${fixture.rail}"]')].at(-1);
        const building=scene.querySelector('[data-id="${fixture.building}"]');
        return {aboveBuilding:!!(building?.compareDocumentPosition(rail)&Node.DOCUMENT_POSITION_FOLLOWING),
          inTopPlane:!!rail?.closest('[data-top-paint]')};
      })()`), { aboveBuilding: true, inTopPlane: true }, 'the railway uses the normal top paint plane');
      await input.click(await pointAt(300));
      assert.deepEqual(await run('__ofmpInputDebug().selected'), [fixture.rail], `${tool} must pick the railway painted above the building`);
      await input.click(await pointAt(400));
      assert.deepEqual(await run('__ofmpInputDebug().selected'), [fixture.rail], `${tool} must pick the railway painted above the point icon`);
      await fs.writeFile(path.join(output, `${tool}.png`), (await wc.capturePage()).toPNG());
      await input.key('Escape');
      await input.click(await pointAt(300));
      assert.deepEqual(await run('__ofmpInputDebug().selected'), [fixture.building], 'leaving the tool restores ordinary paint order');
    }
    const platform = await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const {platformRails,previewPlatformPlan,applyPlatformPlan}=await import('./src/editor/model/platforms.js');
      const {platformPick,PLATFORM_DEFAULTS}=await import('./src/editor/geometry/alignment/platform.js');
      const p=createProject(); p.extent={width:600,height:350}; p.extensions.display.lodEnabled=false;
      for(const y of [167,183]) addFeature(p,'rail',[{x:50,y},{x:550,y}]).extensions.platformLocked=true;
      const station=applyPlatformPlan(p,previewPlatformPlan(p,platformPick(platformRails(p),{x:300,y:175}),
        {...PLATFORM_DEFAULTS.island,length:200}));
      const crossing=addFeature(p,'rail',[{x:300,y:80},{x:300,y:260}],{level:2});
      await __ofmpLoadProjectForTest(p);
      return {station:station.id,crossing:crossing.id};
    })()`);
    await input.key('-');
    const axis = await run(`(()=>{const p=new DOMPoint(300,175).matrixTransform(document.getElementById('map').getScreenCTM());
      return {x:p.x,y:p.y,platform:document.elementFromPoint(p.x,p.y)?.dataset.platformMove};})()`);
    assert.equal(axis.platform, platform.station, 'the visible platform axis lies over the crossing track');
    await input.click(axis);
    assert.deepEqual(await run('__ofmpInputDebug().selected'), [platform.station], 'the platform axis must win over the track beneath it');
    await fs.writeFile(path.join(output, 'platform-axis-priority.png'), (await wc.capturePage()).toPNG());
    const visibility = await run(`(async()=>{
      const {createProject,addFeature,category}=await import('./src/editor/model/model.js');
      const {createMultipolygon}=await import('./src/editor/relation/multipolygon.js');
      const p=createProject(); p.extent={width:600,height:350};
      p.extensions.display={...p.extensions.display,lodEnabled:false,labelCollision:false};
      const plain=addFeature(p,'water',[{x:80,y:100},{x:220,y:100},{x:220,y:220},{x:80,y:220}]);
      const outer=addFeature(p,'water',[{x:340,y:100},{x:520,y:100},{x:520,y:220},{x:340,y:220}]);
      const relation=createMultipolygon(p,[outer.id]);
      await __ofmpLoadProjectForTest(p);
      window.__visibilityFixture={plain:plain.id,relation:relation.id,group:category('water').group};
      return window.__visibilityFixture;
    })()`);
    const visibilityState = () => run(`(()=>{
      const f=window.__visibilityFixture;
      return {
        plain: !!document.querySelector('#scene [data-id="' + f.plain + '"]'),
        relation: !!document.querySelector('#overlay [data-relation-id="' + f.relation + '"]'),
      };
    })()`);
    const openWaterLayer = async () => run(`(async()=>{
      const f=window.__visibilityFixture;
      if(!document.querySelector('#layerList [data-category="water"]')){
        document.querySelector('#layerTabs [data-layer-tab="' + f.group + '"]')?.click();
        await new Promise(r=>setTimeout(r,50));
      }
      return !!document.querySelector('#layerList [data-category="water"] [data-action="visible"]');
    })()`);
    assert.equal(await openWaterLayer(), true, 'water layer row is available in the layer panel');
    assert.deepEqual(await visibilityState(), { plain: true, relation: true }, 'plain and multipolygon water faces start visible');
    const toggleWater = async () => {
      await run(`document.querySelector('#layerList [data-category="water"] [data-action="visible"]').click()`);
      await wait(50);
    };
    await toggleWater();
    assert.deepEqual(await visibilityState(), { plain: false, relation: false },
      'hiding a layer hides plain and multipolygon faces in the same frame');
    await toggleWater();
    assert.deepEqual(await visibilityState(), { plain: true, relation: true },
      'showing a layer restores plain and multipolygon faces in the same frame');
    await toggleWater();
    assert.deepEqual(await visibilityState(), { plain: false, relation: false },
      'repeated toggles keep plain and multipolygon face visibility synchronized');
    await toggleWater();
    assert.deepEqual(await visibilityState(), { plain: true, relation: true },
      'a second visibility cycle restores both faces together');
    const result = { sameLayer, higherLayer, selectedCentreline, rightClickSelected, textOnly, platform, visibility, markerMovement: { x: moved.x - edge.x, y: moved.y - edge.y } };
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ pass: true, ...result, output }));
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    console.error(error.stack);
    clearTimeout(timer);
    app.exit(1);
  }
}));

require('../../electron/main.cjs');
