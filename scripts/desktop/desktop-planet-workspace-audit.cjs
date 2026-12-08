const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app, dialog } = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
  root,
  ".desktop-test",
  "planet-workspace-" + Date.now(),
);
app.setPath("userData", path.join(output, "profile"));
dialog.showSaveDialog = async () => ({
  canceled: false,
  filePath: path.join(output, "saved.ofmp"),
});
dialog.showMessageBoxSync = () => 0;
const timer = setTimeout(() => {
  console.error("Audit timeout");
  app.exit(2);
}, 600000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.on("console-message", (...args) => {
      const e = args[0];
      if ((e.level || args[1]) === "error" || (e.level || args[1]) >= 3)
        console.error("Renderer:", e.message || args[2]);
    });
    const input = await createNativeInput(wc),
      run = (c) => wc.executeJavaScript(c),
      wait = (ms = 150) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const until = async (c, limit = 200) => {
      for (let n = 0; n < limit; n++) {
        if (await run(c)) return;
        await wait(100);
      }
      throw Error("Timeout: " + c);
    };
    const click = async (selector) => {
      const p = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
    };
    const chooseProjection = async (value) => {
      if (await run(`!document.querySelector('.planet-globe').hidden`))
        await selectPlanetProjection(run, 'last-map');
      const selector = '#planetProjection',
        i = await run(
          `Array.from(document.querySelector('${selector}').options).findIndex(o=>o.value===${JSON.stringify(value)})`,
        );
      await click(selector);
      await input.key("Home");
      for (let n = 0; n < i; n++) await input.key("ArrowDown");
      await input.key("Enter");
      await wait(600);
      assert.equal(
        await run(
          `document.querySelector('.planet-globe').__planetViewportProbe().projection`,
        ),
        value,
        "requested projection must actually activate",
      );
    };
    const load = async (body = "") => {
      await input.key("Escape");
      await run(
        `(async()=>{const{createPlanet}=await import('./src/planet/project.js');const{GlobeView}=await import('./src/planet/globe.js');const{PlanetVectorClient}=await import('./src/planet/vector-client.js');if(!window.originalGlobeRender){window.originalGlobeRender=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.auditGlobe=this;window.globeFrames=(window.globeFrames||0)+1;return window.originalGlobeRender.apply(this,args)};const patch=GlobeView.prototype.setPatch;GlobeView.prototype.setPatch=function(...args){window.patchBuilds=(window.patchBuilds||0)+1;return patch.apply(this,args)}}if(!window.originalVectorRequest){window.originalVectorRequest=PlanetVectorClient.prototype.request;PlanetVectorClient.prototype.request=async function(channel,args){const bytes=await window.originalVectorRequest.call(this,channel,args);if(channel.startsWith('tile:')&&bytes){window.capturedVectorTiles??=[];window.capturedVectorTiles.push({channel,text:new TextDecoder().decode(bytes)});if(window.capturedVectorTiles.length>100)window.capturedVectorTiles.shift()}return bytes}}window.capturedVectorTiles=[];const p=createPlanet();window.auditProject=p;${body};await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait(600);
    };
    const rect = () =>
      run(
        `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:r.x+30,y:r.y+90,width:r.width-60,height:r.height-150}})()`,
      );
    const shot = async (name) => {
      const r = await rect();
      for (const k of Object.keys(r)) r[k] = Math.round(r[k]);
      await fs.writeFile(
        path.join(output, name + ".png"),
        (await wc.capturePage(r)).toPNG(),
      );
    };
    const check = async (name, fn) => {
      if (
        process.env.OFMP_PLANET_FILTER &&
        !name.includes(process.env.OFMP_PLANET_FILTER)
      )
        return;
      try {
        const metrics = await fn();
        results.push({ name, pass: true, metrics });
      } catch (e) {
        results.push({
          name,
          pass: false,
          error: e.stack,
          state: await run(
            `({view:document.querySelector('.planet-globe').__planetViewportProbe(),probe:document.querySelector('.planet-globe').__planetRenderProbe?.(),toast:document.getElementById('toast').textContent,prompt:document.querySelector('.planet-prompt').textContent,map:document.getElementById('map').getBoundingClientRect().toJSON(),box:document.getElementById('map').getAttribute('viewBox')})`,
          ),
        });
        await shot("failed-" + results.length).catch(() => {});
      }
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
      console.log(JSON.stringify(results.at(-1)));
    };
    try {
      await wc.debugger.sendCommand("Page.enable");
      wc.debugger.on("message", (_event, method) => {
        if (method === "Page.javascriptDialogOpening")
          void wc.debugger.sendCommand("Page.handleJavaScriptDialog", {
            accept: true,
          });
      });
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(500);
      const colorFixture = `const{archivePlanetEdits}=await import('./src/planet/atlas.js');const c=document.createElement('canvas');c.width=c.height=4;for(const[id,color]of [['red','#ff0000'],['blue','#0000ff']]){const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,4,4);const data=c.toDataURL();p.references.push({id,name:id,kind:'image',data,x:0,y:0,width:p.extent.width,height:p.extent.height,opacity:1,geo:{sourceData:data,keys:{GeographicTypeGeoKey:4326},origin:[-180,90],resolution:[1,-1],size:[360,180],planetReprojected:true}})}archivePlanetEdits(p);p.extensions.planetAtlas.referenceOrder=['red','blue'];`;
      await check('image names and drag order follow the canvas through planet writeback', async () => {
        const images = `const img=(id,color,x,y)=>{const c=document.createElement('canvas');c.width=c.height=16;
          const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,16,16);
          return {id,name:id,kind:'image',data:c.toDataURL(),x,y,width:1400,height:1400};};`;
        const rows = () => run("Array.from(document.querySelectorAll('#layerList [data-reference-layer]'), row => row.dataset.referenceLayer)");
        const row = id => `[data-reference-layer="${id}"]`;
        const point = (selector, vertical = .5) => run(`(()=>{
          const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return {x:r.x+r.width*.5,y:r.y+r.height*${vertical}};
        })()`);
        const rename = async (id, name, save = true) => {
          await input.click(await point(row(id) + ' .layer-name'), { count: 2 });
          await until("document.activeElement?.matches('.reference-layer-name-editor')");
          assert.equal(await run('__ofmpSelectionSummary().referenceSelection'), id);
          await wc.debugger.sendCommand('Input.insertText', { text: name });
          await input.key(save ? 'Enter' : 'Escape');
          await wait();
          assert.equal(await run(`document.querySelector(${JSON.stringify(row(id) + ' .layer-name')}).textContent`), save ? name : id);
        };
        const dragOver = async (id, other) => {
          const start = await point(row(id) + ' .layer-name'), end = await point(row(other) + ' .layer-name', .17);
          await input.move(start);
          await input.down(start);
          await input.move(end, 1);
          await until(`document.querySelector(${JSON.stringify(row(other))}).classList.contains('reorder-before')`);
          await input.up(end);
          await wait(400);
        };
        const pixel = async (color, location = point('#viewport')) => {
          const { x, y } = await location;
          let rgb;
          for (let n = 0; n < 20; n++) {
            const image = await wc.capturePage({x:Math.round(x),y:Math.round(y),width:2,height:2});
            const [b, g, r] = image.toBitmap();
            if (color === 'red' ? r > 230 && b < 25 : b > 230 && r < 25) return;
            rgb = [r, g, b];
            await wait(100);
          }
          assert.fail(`expected ${color}, saw ${rgb}`);
        };
        await run(`(async()=>{
          const {createProject}=await import('./src/editor/model/model.js');
          const p=createProject();p.extent={width:2000,height:2000};${images}
          p.references=[img('blue','#0000ff',300,300),img('red','#ff0000',300,300)];
          window.flatImages=p;await __ofmpLoadProjectForTest(p);
        })()`);
        await click('[data-layer-tab="图片"]');
        assert.deepEqual(await rows(), ['red', 'blue']);
        await pixel('red');
        await rename('blue', 'Plane blue');
        await dragOver('blue', 'red');
        assert.deepEqual(await rows(), ['blue', 'red']);
        assert.deepEqual(await run("flatImages.references.map(ref=>ref.name)"), ['red', 'Plane blue']);
        await pixel('blue');
        await load(`${images}
          const {archivePlanetEdits}=await import('./src/planet/atlas.js');
          const x=p.extent.width/2,y=p.extent.height/2;
          Object.assign(p.extensions.planet,{view:'mercator',graticule:false,
            viewport:{x:x-1800,y:y-1500,w:3600,h:3000,projection:'mercator'}});
          p.references=[img('red','#ff0000',x-700,y-700),img('outside','#00aa00',x+16000,y-700),
            img('blue','#0000ff',x-700,y-700)];
          archivePlanetEdits(p);
        `);
        assert.deepEqual(await rows(), ['red', 'outside', 'blue']);
        const overlap = () => run(`(()=>{
          const q=new DOMPoint(auditProject.extent.width/2,auditProject.extent.height/2)
            .matrixTransform(document.getElementById('map').getScreenCTM());
          return {x:q.x,y:q.y};
        })()`);
        await pixel('red', overlap());
        await input.click(await overlap());
        assert.equal(await run('__ofmpSelectionSummary().referenceSelection'), 'red');
        assert.equal(await run("document.querySelector('.inspector').hidden"), true);
        await click(row('red') + ' .layer-name');
        assert.equal(await run("document.querySelector('.inspector').hidden"), true);
        await rename('red', 'Discarded', false);
        await rename('red', 'Planet red');
        assert.equal(await run("document.querySelector('.inspector').hidden"), true);
        await click(row('red') + ' [data-action=edit]');
        assert.equal(await run("document.querySelector('.inspector').hidden"), false);
        await click(row('red') + ' .layer-name');
        assert.equal(await run("document.querySelector('.inspector').hidden"), true);
        await click('[data-planet=edit]');
        await input.click(await point('#viewport', .42));
        const end = await point('#viewport', .58);
        await input.click({ x: end.x + 70, y: end.y });
        await input.key('Enter');
        await until("!document.querySelector('[data-planet=save-edit]').hidden && document.querySelectorAll('#referenceScene image').length===2");
        await until("document.getElementById('operationProgress')?.hidden!==false");
        await click('[data-layer-tab="图片"]');
        assert.deepEqual(await rows(), ['red', 'blue']);
        await pixel('red');
        await rename('blue', 'Local blue');
        await dragOver('blue', 'red');
        assert.deepEqual(await rows(), ['blue', 'red']);
        await pixel('blue');
        await click('[data-planet=save-edit]');
        await until("document.querySelector('[data-planet=save-edit]').hidden && document.querySelectorAll('[data-planet-reference]').length===3");
        await wait(500);
        assert.deepEqual(await rows(), ['blue', 'outside', 'red']);
        assert.equal(await run("auditProject.extensions.planetAtlas.references.blue.name"), 'Local blue');
        await pixel('blue', overlap());
      });
      await check(
        "opening saved globe preserves camera and updates zoom indicator",
        async () => {
          await load(
            `Object.assign(p.extensions.planet,{longitude:35,latitude:40,zoom:8});`,
          );
          assert.equal(await run("window.auditGlobe.zoom"), 8);
          const before = await run(
              `document.getElementById('zoomLabel').textContent`,
            ),
            r = await rect();
          await input.wheel(
            { x: r.x + r.width / 2, y: r.y + r.height / 2 },
            -500,
          );
          await wait(400);
          assert.notEqual(
            await run(`document.getElementById('zoomLabel').textContent`),
            before,
          );
        },
      );
      await check(
        "planet sidebar opacity precedes exclusive view",
        async () => {
          await load(colorFixture);
          const sidebar=await run(`(()=>{const r=document.getElementById('layerList').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(Math.min(r.height,430))}})()`);
          await fs.writeFile(path.join(output,'planet-sidebar.png'),(await wc.capturePage(sidebar)).toPNG());
          const actions = await run(
            `Array.from(document.querySelector('.layer-group-actions').children).map(e=>e.dataset.action)`,
          );
          assert.ok(
            actions.indexOf("opacity") < actions.indexOf("view"),
            JSON.stringify(actions),
          );
          const alignment=await run(`(()=>{const group=document.querySelectorAll('#layerList .layer-group')[1],row=document.querySelector('[data-planet-reference]');return ['visible','opacity','view'].map(action=>({action,parent:group.querySelector('[data-action="'+action+'"]').getBoundingClientRect().x,child:row.querySelector('[data-action="'+action+'"]').getBoundingClientRect().x}))})()`);
          assert.ok(alignment.every(p=>Math.abs(p.parent-p.child)<1),JSON.stringify(alignment));
        },
      );
      await check(
        "globe zoom indicator changes with native wheel",
        async () => {
          await load();
          const before = await run(
              `document.getElementById('zoomLabel').textContent`,
            ),
            r = await rect();
          await input.wheel(
            { x: r.x + r.width / 2, y: r.y + r.height / 2 },
            -500,
          );
          await wait(500);
          assert.notEqual(
            await run(`document.getElementById('zoomLabel').textContent`),
            before,
          );
        },
      );
      await check(
        "reopening the same planet identity restores its saved camera",
        async () => {
          await load(
            `Object.assign(p.extensions.planet,{longitude:10,latitude:20,zoom:8});`,
          );
          await run(
            `(async()=>{const p=structuredClone(window.auditProject);Object.assign(p.extensions.planet,{longitude:55,latitude:-30,zoom:18});window.auditProject=p;await window.__ofmpLoadProjectForTest(p)})()`,
          );
          await wait(300);
          assert.equal(await run("window.auditGlobe.zoom"), 18);
          assert.equal(await run("window.auditGlobe.longitude"), 55);
          assert.equal(await run("window.auditGlobe.latitude"), -30);
        },
      );
      for (const zoom of [12.01, 13, 13.99, 14.01, 15, 16, 19])
        await check(
          "planet station display thresholds use actual screen zoom " + zoom,
          async () => {
            await load(
              `p.extensions.planet.view='mercator';const{builtInStylePreset,applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});const{addFeature}=await import('./src/editor/model/model.js');const{archivePlanetEdits}=await import('./src/planet/atlas.js');const scale=2**${zoom}/156543.033928,r=document.getElementById('map').getBoundingClientRect(),w=r.width/scale,h=r.height/scale;for(const [id,dx]of [['metro_station',-80],['rail_station',80]])addFeature(p,id,[{x:p.extent.width/2+dx/scale,y:p.extent.height/2}],{id});archivePlanetEdits(p);p.extensions.planet.viewport={x:p.extent.width/2-w/2,y:p.extent.height/2-h/2,w,h,projection:'mercator'};`,
            );
            await until(
              `(()=>{const s=document.querySelector('.planet-globe').__planetRenderProbe().flatTileState;return s.wanted>0&&s.ready>=s.wanted})()`,
            );
            const actual = await run(
              `(()=>{let text=(window.capturedVectorTiles||[]).map(t=>t.text).join('');for(let n=0;n<3;n++){const uris=[...text.matchAll(/data:image\\/svg\\+xml;base64,([A-Za-z0-9+/=]+)/g)].map(m=>m[1]);if(!uris.length)break;text+=' '+uris.map(x=>{try{return atob(x)}catch{return ''}}).join(' ')}const z=Number(document.getElementById('zoomLabel').textContent.match(/Z ([\\d.]+)/)?.[1]);return{metro:text.includes('data-map-symbol="metro_station"'),rail:text.includes('data-map-symbol="rail_station"'),zoom:z,tiles:window.capturedVectorTiles?.length||0}})()`,
            );
            await shot("station-threshold-" + zoom);
            assert.equal(actual.metro, zoom >= 14, JSON.stringify(actual));
            assert.equal(actual.rail, zoom >= 12, JSON.stringify(actual));
            assert.ok(Math.abs(actual.zoom - zoom) < 0.11, JSON.stringify(actual));
            return actual;
          },
        );
      await check("globe camera respects disabled scale control", async () => {
        await load(
          `const{settings}=await import('./src/editor/state/settings.js');p.extensions.display={...p.extensions.display,showScale:false};p.extensions.planet.zoom=8;`,
        );
        const r = await rect();
        await input.wheel(
          { x: r.x + r.width / 2, y: r.y + r.height / 2 },
          -100,
        );
        await wait(250);
        assert.equal(
          await run(`document.querySelector('.scale').hidden`),
          true,
        );
      });
      for (const zoom of [12.01, 13.99, 14.01, 15, 19])
        await check(
          "globe station thresholds use CSS screen zoom " + zoom,
          async () => {
            await load();
            await load(
            `Object.assign(p.extensions.planet,{longitude:0,latitude:0,view:'globe',graticule:false});const{builtInStylePreset,applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});const{addFeature}=await import('./src/editor/model/model.js');const{archivePlanetEdits}=await import('./src/planet/atlas.js');const s=2**${zoom}/156543.033928,h=document.getElementById('map').clientHeight;p.extensions.planet.zoom=s*2*Math.tan(20*Math.PI/180)*2.6*p.extensions.planet.radius/h;for(const[id,dx]of [['metro_station',-80],['rail_station',80]])addFeature(p,id,[{x:p.extent.width/2+dx/s,y:p.extent.height/2}],{id});archivePlanetEdits(p);`,
            );
            await until("document.querySelector('.planet-globe').__planetRenderProbe().vectorDetailReady");
            const actual = await run(
              `(()=>{const text=(window.capturedVectorTiles||[]).map(t=>t.text).join('');return{metro:text.includes('data-map-symbol="metro_station"'),rail:text.includes('data-map-symbol="rail_station"'),zoom:Math.log2(window.auditGlobe.screenScale(window.auditProject.extensions.planet)*156543.033928),hud:document.getElementById('zoomLabel').textContent,tiles:window.capturedVectorTiles?.length||0}})()`,
            );
            assert.equal(actual.metro, actual.zoom >= 14, JSON.stringify(actual));
            assert.equal(actual.rail, true, JSON.stringify(actual));
            await shot("globe-station-" + zoom);
            return actual;
          },
        );
      await check("projected viewport is saved and restored", async () => {
        await load();
        await chooseProjection("north");
        const r = await rect();
        await input.wheel(
          { x: r.x + r.width * 0.5, y: r.y + r.height * 0.5 },
          -500,
        );
        await input.drag(
          { x: r.x + r.width * 0.5, y: r.y + r.height * 0.5 },
          { x: r.x + r.width * 0.5 + 90, y: r.y + r.height * 0.5 + 40 },
          { button: "middle", steps: 6 },
        );
        await wait(300);
        const before = await run(
          `document.querySelector('.planet-globe').__planetViewportProbe()`,
        );
        await run(`document.getElementById('save').click()`);
        await until(`document.getElementById('saveState').textContent.includes('已保存')||document.getElementById('saveState').textContent.includes('已保存')`);
        let saved;
        for (let n = 0; n < 50; n++) {
          try {
            saved = JSON.parse(
              await fs.readFile(path.join(output, "saved.ofmp"), "utf8"),
            );
            break;
          } catch {
            await wait(100);
          }
        }
        assert.ok(saved);
        await run(`window.__ofmpLoadProjectForTest(${JSON.stringify(saved)})`);
        await wait(500);
        const after = await run(
          `document.querySelector('.planet-globe').__planetViewportProbe()`,
        );
        for (const k of ["x", "y", "w", "h"])
          assert.ok(
            Math.abs(before[k] - after[k]) < 1,
            JSON.stringify({ before, after }),
          );
      });
      await check(
        "importing OFMP in a polar view preserves the active camera",
        async () => {
          await load();
          await chooseProjection("north");
          const before = await run(
            `document.querySelector('.planet-globe').__planetViewportProbe()`,
          );
          const source = await run(
              `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:100,height:100};addFeature(p,'street',[{x:20,y:20},{x:80,y:80}]);return JSON.stringify(p)})()`,
            ),
            filePath = path.join(output, "polar-import.ofmp");
          await fs.writeFile(filePath, source);
          const d = await wc.debugger.sendCommand("DOM.getDocument"),
            q = await wc.debugger.sendCommand("DOM.querySelector", {
              nodeId: d.root.nodeId,
              selector: '#viewport input[accept=".ofmp"]',
            });
          await wc.debugger.sendCommand("DOM.setFileInputFiles", {
            nodeId: q.nodeId,
            files: [filePath],
          });
          await until(`!!document.getElementById('planetPlacement')?.open`);
          assert.deepEqual(
            await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            ),
            before,
            "opening import must not switch or reset projection",
          );
          await click("#planetPlacementApply");
          await until(
            `!document.getElementById('planetPlacement')?.open&&document.getElementById('operationProgress')?.hidden!==false`,
          );
          assert.deepEqual(
            await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            ),
            before,
            "committing import must preserve camera",
          );
          assert.equal(
            await run(
              "Object.keys(window.auditProject.extensions.planetAtlas.features).length",
            ),
            1,
          );
        },
      );
      await check("north-up image and SVG import anchors match the planet viewport", async () => {
        const png = path.join(output, 'anchor.png'), svg = path.join(output, 'anchor.svg');
        await fs.writeFile(png, (await wc.capturePage({ x: 10, y: 10, width: 20, height: 20 })).toPNG());
        await fs.writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><path d="M0 0 L20 0 L20 20" stroke="red" fill="none"/></svg>');
        for (const [file, placement, index] of [[png, 'view', 144], [svg, 'origin', 0]]) {
          await load(`const {projectCoordinate}=await import('./src/planet/coordinates.js');
            const planet=p.extensions.planet;Object.assign(planet,{view:'north',editorProjection:'north'});
            const q=projectCoordinate(40,65,planet);
            planet.viewport={x:q.x-80000,y:q.y-60000,w:160000,h:120000,projection:'north'};`);
          const root = (await wc.debugger.sendCommand('DOM.getDocument')).root.nodeId;
          const field = await wc.debugger.sendCommand('DOM.querySelector',{nodeId:root,selector:'#fileImport'});
          await wc.debugger.sendCommand('DOM.setFileInputFiles',{nodeId:field.nodeId,files:[file]});
          await until('document.getElementById("importDialog").open');
          const expected = await run(`(async()=>{const {geographicCoordinate}=await import('./src/planet/coordinates.js');
            const v=document.querySelector('.planet-globe').__planetViewportProbe();
            const f=${placement === 'view' ? 0.5 : 0};
            return geographicCoordinate({x:v.x+f*v.w,y:v.y+f*v.h},window.auditProject.extensions.planet)})()`);
          await run(`document.getElementById('importPlacement').value='${placement}';
            document.getElementById('importScale').value='100';
            document.getElementById('confirmImport').click()`);
          await until('Object.keys(window.auditProject.extensions.planetAtlas.references).length===1');
          const result = await run(`(async()=>{const {groundFrame}=await import('./src/planet/ground-transform.js');
            const p=window.auditProject, atlas=p.extensions.planetAtlas, mesh=Object.values(atlas.references)[0].geographicMesh;
            const frame=groundFrame(${JSON.stringify(expected)},p.extensions.planet);
            const point=i=>frame.forward({longitude:mesh[i][0]/1e8,latitude:mesh[i][1]/1e8});
            return {anchor:point(${index}),south:point(${index}+17),east:point(${index}+1),
              aligned:Object.values(atlas.features).every(f=>JSON.stringify(atlas.nodes[f.nodes[0]])===JSON.stringify(mesh[0]))}})()`);
          assert.ok(Math.hypot(result.anchor.x,result.anchor.y)<0.01, JSON.stringify(result));
          assert.ok(result.south.y>0 && Math.abs(result.south.x)<0.01);
          assert.ok(result.east.x>0 && Math.abs(result.east.y)<0.01);
          assert.ok(result.aligned);
        }
      });
      await check(
        "cropped images keep their exact intersection in the exported OFMP file",
        async () => {
          await load(`p.extensions.planet.view='mercator';
            const {archivePlanetEdits}=await import('./src/planet/atlas.js');
            const c=document.createElement('canvas');c.width=c.height=8;
            const ctx=c.getContext('2d');ctx.fillStyle='#2c70cf';ctx.fillRect(0,0,8,8);
            const side=p.extent.width;
            for(const [name,x,y,w,h] of [['whole',.32,.31,.02,.02],['edge',.36,.34,.04,.02],['west',.28,.34,.04,.02]])
              p.references.push({id:name,name,data:c.toDataURL(),opacity:1,x:side*x,y:side*y,width:side*w,height:side*h});
            archivePlanetEdits(p);delete p.extensions.planetAtlas.references.west.affineFrame;`);
          const file = path.join(output, "saved.ofmp");
          await fs.rm(file, { force: true });
          await click('[data-planet="crop"]');
          for (const part of [0.3, 0.38]) {
            const q = await run(`(()=>{const p=window.auditProject,r=document.getElementById('map');
              const q=new DOMPoint(p.extent.width*${part},p.extent.height*${part}).matrixTransform(r.getScreenCTM());
              return{x:q.x,y:q.y}})()`);
            await input.click(q);
          }
          await input.key('Enter');
          let saved;
          for (let attempt = 0; attempt < 100; attempt++) {
            try { saved = JSON.parse(await fs.readFile(file, 'utf8')); break; }
            catch (error) {
              if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
              await wait(100);
            }
          }
          assert.ok(saved, '截取操作应保存平面 OFMP 文件');
          const images = Object.fromEntries(saved.references.map(image => [image.name, image]));
          assert.deepEqual(Object.keys(images).sort(), ['edge', 'west', 'whole']);
          const side = await run('window.auditProject.extent.width');
          const near = (value, expected, tolerance = 0.001) => assert.ok(Math.abs(value - expected) < tolerance,
            `expected ${expected}, got ${value}`);
          near(images.whole.width / side, 0.02);
          near(images.whole.height / side, 0.02);
          near((images.edge.x + images.edge.width) / saved.extent.width, 1);
          near(images.edge.crop.w, 0.5, 0.04);
          near(images.west.x, 0);
          near(images.west.width / side, 0.02);
        },
      );
      await check(
        "cropped edit replaces a transformed whole image in place",
        async () => {
          await load(`p.extensions.planet.view='mercator';
            const {archivePlanetEdits}=await import('./src/planet/atlas.js');
            const c=document.createElement('canvas');c.width=c.height=32;
            const ctx=c.getContext('2d');ctx.fillStyle='#2c70cf';ctx.fillRect(0,0,32,32);
            const side=p.extent.width;
            for(const [id,x,y] of [['whole',.32,.32],['unchanged',.38,.34]])
              p.references.push({id,name:id,data:c.toDataURL(),opacity:1,x:side*x,y:side*y,width:side*.02,height:side*.02});
            archivePlanetEdits(p);`);
          const original = await run('JSON.stringify(window.auditProject.extensions.planetAtlas.references)');
          const point = (x, y) => run(`(()=>{const p=window.auditProject,r=document.getElementById('map');
            const q=new DOMPoint(p.extent.width*${x},p.extent.height*${y}).matrixTransform(r.getScreenCTM());
            return{x:q.x,y:q.y}})()`);
          await click('[data-planet="edit"]');
          await input.click(await point(0.30, 0.30));
          await input.click(await point(0.39, 0.39));
          await input.key('Enter');
          await until(`!document.querySelector('[data-planet="save-edit"]').hidden`);
          const image = '#referenceScene [data-reference-id="whole"]';
          await until(`!!document.querySelector('${image}')`);
          await click(image);
          await click('#freeTransformTool');
          await until("!!document.querySelector('#referenceTransform')");
          await click('#referenceTransform [data-transform-mode="rotate"]');
          const angle = '#referenceTransform [name="rotation"]';
          await click(angle);
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: '20' });
          await click('#referenceTransform button[type="submit"]');
          await until("!!document.querySelector('#referenceScene [id^=projected-ref-]')");
          await click('[data-planet="save-edit"]');
          await until(`document.querySelector('[data-planet="save-edit"]').hidden`);
          const {references, referenceOrder} = await run('window.auditProject.extensions.planetAtlas');
          const before = JSON.parse(original);
          assert.notDeepEqual(references.whole, before.whole);
          assert.deepEqual(references.unchanged, before.unchanged);
          const copies = Object.values(references).filter(ref => ref.id !== 'whole' && ref.name === 'whole');
          assert.equal(copies.length, 0);
          assert.equal(references.whole.groundTransformed, true);
          assert.ok(referenceOrder.includes('whole'));
        },
      );
      await check(
        "cropped source pixels remain correct in local editing",
        async () => {
          await load(
            `p.extensions.planet.view='mercator';const{archivePlanetEdits}=await import('./src/planet/atlas.js');const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d');for(const[color,a,b]of [['#ff0000',0,0],['#0000ff',64,0],['#00ff00',0,64],['#ffff00',64,64]]){x.fillStyle=color;x.fillRect(a,b,64,64)}p.references.push({id:'quadrants',kind:'image',data:c.toDataURL(),x:p.extent.width*.2,y:p.extent.height*.2,width:p.extent.width*.6,height:p.extent.height*.6,crop:{x:.5,y:0,w:.5,h:.5},visible:true,opacity:1});archivePlanetEdits(p);`,
          );
          await click('[data-planet="edit"]');
          for (const part of [0.3, 0.38]) {
            const q = await run(
              `(()=>{const p=window.auditProject,r=document.getElementById('map');const q=new DOMPoint(p.extent.width*${part},p.extent.height*${part}).matrixTransform(r.getScreenCTM());return{x:q.x,y:q.y}})()`,
            );
            await input.click(q);
          }
          await input.key("Enter");
          await until(
            `!document.querySelector('[data-planet="save-edit"]').hidden`,
          );
          await wait(500);
          const color = await run(
            `(async()=>{
              const e=document.querySelector('#referenceScene [data-reference-id="quadrants"]');
              const {width,height}=document.querySelector('.planet-globe').__planetEditProbe().extent;
              const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
              svg.setAttribute('viewBox','0 0 '+width+' '+height);
              svg.setAttribute('width','16');svg.setAttribute('height','16');
              svg.append(e.cloneNode(true));
              const i=new Image();
              i.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
              await i.decode();
              const c=document.createElement('canvas');c.width=c.height=16;
              const ctx=c.getContext('2d');ctx.drawImage(i,0,0);
              return Array.from(ctx.getImageData(8,8,1,1).data);
            })()`,
          );
          await shot("local-crop-quadrant");
          assert.ok(
            color[2] > 240 && color[0] < 15 && color[1] < 15,
            JSON.stringify(color),
          );
        },
      );
      await check(
        "Delete on a selected basemap removes its local patch family",
        async () => {
          await load(
            colorFixture +
              `p.references.push({id:'red-patch',sourceReferenceId:'red',kind:'image',name:'red patch',data:p.extensions.planetAtlas.references.red.data,x:0,y:0,width:1000,height:1000});archivePlanetEdits(p);`,
          );
          await click('[data-planet-reference="red"] .layer-name');
          await until('__ofmpSelectionSummary().referenceSelection === "red"');
          await input.key('Delete');
          await until('!window.auditProject.extensions.planetAtlas.references.red');
          const refs = await run(
            "Object.values(window.auditProject.extensions.planetAtlas.references).map(r=>({id:r.id,source:r.sourceReferenceId}))",
          );
          assert.ok(
            refs.every((r) => r.id !== "red" && r.source !== "red"),
            JSON.stringify(refs),
          );
          assert.equal(refs.length, 1);
        },
      );
      for (const projection of ["globe", "mercator", "north", "south"])
        await check(
          "deleting image sources releases cached images " + projection,
          async () => {
            await load(colorFixture);
            if (projection !== "globe") await chooseProjection(projection);
            await click('[data-planet-reference="red"] [data-action="remove"]');
            await click(
              '[data-planet-reference="blue"] [data-action="remove"]',
            );
            await wait(200);
            const state = await run(
              `document.querySelector('.planet-globe').__planetRenderProbe()`,
            );
            assert.equal(state.sourceImages, 0, JSON.stringify(state));
            assert.equal(
              state.flatLayers + state.globeLayers,
              0,
              JSON.stringify(state),
            );
          },
        );
      for (const projection of ["globe", "mercator", "north", "south"])
        for (const action of ["save-edit", "cancel-edit"])
          await check(
            "local editing preserves camera and source textures " +
              projection +
              " " +
              action,
            async () => {
              await load(
                colorFixture +
                  `Object.assign(p.extensions.planet,{longitude:20,latitude:20,zoom:8});`,
              );
              if (projection !== "globe") await chooseProjection(projection);
              await wait(400);
              const before = await run(
                `({view:document.querySelector('.planet-globe').__planetViewportProbe(),camera:{longitude:window.auditGlobe.longitude,latitude:window.auditGlobe.latitude,zoom:window.auditGlobe.zoom},probe:document.querySelector('.planet-globe').__planetRenderProbe()})`,
              );
              await run("void(window.savedAuditGlobe=window.auditGlobe)");
              await click('[data-planet="edit"]');
              const r = await rect();
              await input.click({
                x: r.x + r.width * 0.45,
                y: r.y + r.height * 0.45,
              });
              await input.click({
                x: r.x + r.width * 0.55,
                y: r.y + r.height * 0.55,
              });
              await input.key("Enter");
              await until(
                `!document.querySelector('[data-planet="save-edit"]').hidden`,
              );
              await until(
                `document.getElementById('operationProgress')?.hidden!==false`,
              );
              await click('[data-planet="' + action + '"]');
              await until(
                `document.querySelector('[data-planet="save-edit"]').hidden`,
              );
              await wait(600);
              const after = await run(
                `({view:document.querySelector('.planet-globe').__planetViewportProbe(),camera:{longitude:window.auditGlobe.longitude,latitude:window.auditGlobe.latitude,zoom:window.auditGlobe.zoom},probe:document.querySelector('.planet-globe').__planetRenderProbe(),sameGlobe:window.auditGlobe===window.savedAuditGlobe})`,
              );
              for (const key of ["x", "y", "w", "h"])
                assert.ok(
                  Math.abs(after.view[key] - before.view[key]) < 1e-6,
                  JSON.stringify({ key, before: before.view, after: after.view }),
                );
              assert.deepEqual(after.camera, before.camera);
              assert.ok(
                after.sameGlobe,
                "local edit must not reconstruct the globe",
              );
              assert.equal(after.probe.decoded, before.probe.decoded);
              assert.equal(after.probe.globeUploads, before.probe.globeUploads);
              assert.equal(after.probe.flatUploads, before.probe.flatUploads);
              return { before, after };
            },
          );
      await check(
        "globe camera motion does not rebuild raster textures",
        async () => {
          await load(
            `const{archivePlanetEdits}=await import('./src/planet/atlas.js');const c=document.createElement('canvas');c.width=1024;c.height=512;const x=c.getContext('2d');x.fillStyle='#1474a6';x.fillRect(0,0,1024,512);x.fillStyle='#dc3a37';x.fillRect(0,0,512,256);for(let i=0;i<12;i++)p.references.push({id:'image-'+i,kind:'image',data:c.toDataURL(),x:p.extent.width*.1,y:p.extent.height*.1,width:p.extent.width*.8,height:p.extent.height*.8,opacity:.3,visible:true});archivePlanetEdits(p);`,
          );
          await wait(1800);
          const before = await run(
              "window.auditGlobe.rasters?.uploads??window.patchBuilds??0",
            ),
            r = await rect(),
            start = performance.now();
          assert.equal(
            before,
            1,
            "identical image sources should share one GPU texture",
          );
          await input.wheel(
            { x: r.x + r.width / 2, y: r.y + r.height / 2 },
            -1500,
          );
          await wait(1000);
          const builds =
            (await run(
              "(window.auditGlobe.rasters?.uploads??window.patchBuilds??0)",
            )) - before;
          await shot("globe-many-images");
          assert.equal(
            builds,
            0,
            "camera motion rebuilt " + builds + " raster textures",
          );
          return { milliseconds: performance.now() - start };
        },
      );
      await check(
        "basemap opacity does not rebuild vector map or textures",
        async () => {
          await load(colorFixture + `p.extensions.planet.zoom=8;`);
          await until(
            `document.querySelector('.planet-globe').__planetRenderProbe().globeLayers===2`,
          );
          await wait(800);
          const before = await run(
            `({patch:window.patchBuilds,uploads:window.auditGlobe.rasters.uploads})`,
          );
          await click('[data-planet-reference="red"] [data-action="opacity"]');
          await click('.layer-opacity-popup input[type="number"]');
          await input.keyDown("Control");
          await input.key("a");
          await input.keyUp("Control");
          await wc.debugger.sendCommand("Input.insertText", { text: "50" });
          await input.key("Enter");
          await wait(500);
          const after = await run(
            `({patch:window.patchBuilds,uploads:window.auditGlobe.rasters.uploads})`,
          );
          assert.deepEqual(after, before, "opacity must only change GPU alpha");
        },
      );
      for (const projection of ["globe", "mercator", "north", "south"])
        await check(
          "actual basemap pixels and native reordering " + projection,
          async () => {
            await load(
              colorFixture +
                `const{reprojectProject}=await import('./src/planet/reproject.js');reprojectProject(p,{...p.extensions.planet,editorProjection:${JSON.stringify(projection === "globe" ? "mercator" : projection)},view:${JSON.stringify(projection)}});`,
            );
            await until(
              `document.querySelector('.planet-globe').__planetRenderProbe().${projection === "globe" ? "globe" : "flat"}Layers===2`,
            );
            await wait(300);
            const sample = async () => {
              const r = await rect(),
                im = await wc.capturePage({
                  x: Math.round(r.x + r.width * 0.5 + 32),
                  y: Math.round(r.y + r.height * 0.5 + 23),
                  width: 3,
                  height: 3,
                }),
                b = im.toBitmap();
              return { r: b[2], g: b[1], b: b[0] };
            };
            let pixel = await sample();
            assert.ok(
              pixel.r > 240 && pixel.b < 15,
              "top layer red: " + JSON.stringify(pixel),
            );
            const points = await run(
              `(()=>{const a=document.querySelector('[data-planet-reference="red"] .layer-name').getBoundingClientRect(),b=document.querySelector('[data-planet-reference="blue"]').getBoundingClientRect();return{a:{x:a.x+a.width/2,y:a.y+a.height/2},b:{x:b.x+b.width/2,y:b.bottom-2}}})()`,
            );
            await input.drag(points.a, points.b, { steps: 12 });
            await wait(400);
            assert.deepEqual(
              await run(
                "window.auditProject.extensions.planetAtlas.referenceOrder",
              ),
              ["blue", "red"],
            );
            pixel = await sample();
            assert.ok(
              pixel.b > 240 && pixel.r < 15,
              "top layer blue: " + JSON.stringify(pixel),
            );
            await shot("ordered-" + projection);
          },
        );
      for (const projection of ["mercator", "north", "south"])
        await check(
          "projected camera moves continuously " + projection,
          async () => {
            await load();
            await chooseProjection(projection);
            await wait(400);
            const r = await rect(),
              start = { x: r.x + r.width * 0.45, y: r.y + r.height * 0.5 },
              end = { x: start.x + 100, y: start.y + 55 };
            const before = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            await input.down(start, "middle");
            for (let n = 1; n <= 8; n++) {
              await input.move(
                {
                  x: start.x + ((end.x - start.x) * n) / 8,
                  y: start.y + ((end.y - start.y) * n) / 8,
                },
                4,
              );
              await wait(30);
            }
            const during = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            await input.up(end, "middle");
            await wait(500);
            const after = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            assert.ok(
              Math.abs(during.x - before.x) > 1,
              "view only updates after release",
            );
            assert.ok(
              Math.abs(after.x - during.x) < 1,
              "release jumps viewport",
            );
            return { before, during, after };
          },
        );
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timer);
      app.exit(results.some((x) => !x.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
