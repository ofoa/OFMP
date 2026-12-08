const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app, dialog } = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(root, ".desktop-test", "planet-state-" + Date.now());
const realMapSource = path.join(output, "source.ofmp");
let exportSerial = 0;
dialog.showSaveDialog = async () => ({
  canceled: false,
  filePath: path.join(output, "crop-" + ++exportSerial + ".ofmp"),
});
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => {
  console.error("Timeout");
  app.exit(2);
}, 1200000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms = 150) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const until = async (s) => {
      for (let n = 0; n < 400; n++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error("Timeout " + s);
    };
    const click = async (s) => {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('Missing '+${JSON.stringify(s)});e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error("Hidden control");return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const shot = async (name, selector = "#viewport") => {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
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
      if (
        process.env.OFMP_PLANET_REGEX &&
        !new RegExp(process.env.OFMP_PLANET_REGEX).test(name)
      )
        return;
      console.log("START " + name);
      try {
        const metrics = await fn();
        results.push({ name, pass: true, metrics });
      } catch (e) {
        results.push({
          name,
          pass: false,
          error: e.stack,
          state: await run(
            `({prompt:document.querySelector('.planet-prompt')?.textContent,toast:document.getElementById('toast')?.textContent,edit:document.querySelector('[data-planet="edit"]')?.dataset.active,view:document.querySelector('.planet-globe')?.__planetViewportProbe?.(),focus:document.activeElement?.outerHTML?.slice(0,120)})`,
          ),
        });
        await shot("failed-" + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
    };
    const load = async (body = "") => {
      await run(
        `(async()=>{const{createPlanet}=await import('./src/planet/project.js');const{GlobeView}=await import('./src/planet/globe.js');if(!window.globeHook){window.globeHook=true;const render=GlobeView.prototype.render;GlobeView.prototype.render=function(...a){window.testGlobe=this;return render.apply(this,a)}}const{PlanetVectorClient}=await import('./src/planet/vector-client.js');if(!window.vectorHook){window.vectorHook=true;const request=PlanetVectorClient.prototype.request;PlanetVectorClient.prototype.request=async function(channel,args){const bytes=await request.call(this,channel,args);if(bytes)window.vectorResult={text:new TextDecoder().decode(bytes),args,channel};return bytes}}const p=createPlanet();window.testPlanet=p;${body};await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait(700);
    };
    const projection = async (value) => {
      if (await run(`!document.querySelector('.planet-globe').hidden`))
        await selectPlanetProjection(run, 'last-map');
      await click('#planetProjection');
      await input.key("Home");
      const n = await run(
        `Array.from(document.querySelector('#planetProjection').options).findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      for (let i = 0; i < n; i++) await input.key("ArrowDown");
      await input.key("Enter");
      await wait(700);
    };
    const fixture = `const{applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'dark'),{replace:true});Object.assign(p.extensions.planet,{view:'mercator',latitude:0,longitude:0,graticule:false});const cx=p.extent.width/2,cy=p.extent.height/2;p.extensions.planet.viewport={x:cx-1500,y:cy-1100,w:3000,h:2200,projection:'mercator'};const c=document.createElement('canvas');c.width=c.height=256;const x=c.getContext('2d');x.fillStyle='#ee4422';x.fillRect(0,0,128,128);x.fillStyle='#2255ee';x.fillRect(128,0,128,128);x.fillStyle='#22cc55';x.fillRect(0,128,128,128);x.fillStyle='#eeee22';x.fillRect(128,128,128,128);p.references.push({id:'quadrants',name:'quadrants',kind:'image',data:c.toDataURL(),x:cx-1000,y:cy-1000,width:2000,height:2000,opacity:1,visible:true});const{archivePlanetEdits}=await import('./src/planet/atlas.js');archivePlanetEdits(p);`;
    try {
      await wc.debugger.sendCommand("Page.enable");
      await wc.debugger.sendCommand("Page.setInterceptFileChooserDialog", {
        enabled: true,
      });
      wc.debugger.on("message", (_e, method) => {
        if (method === "Page.javascriptDialogOpening")
          void wc.debugger.sendCommand("Page.handleJavaScriptDialog", {
            accept: true,
          });
      });
      await fs.mkdir(output, { recursive: true });
      await fs.copyFile(
        "C:\\Users\\18169\\Downloads\\玭城.ofmp",
        realMapSource,
      );
      win.setSize(1500, 1000);
      wc.setBackgroundThrottling(false);
      wc.focus();
      await wait(500);
      await check('local edit keeps the raster and editor chrome intact during camera and window transitions', async () => {
        await load(fixture + `
          const atlas=p.extensions.planetAtlas, ref=atlas.references.quadrants;
          x.fillStyle='#c824a2';x.fillRect(0,0,256,256);
          ref.data=c.toDataURL();
        `);
        await click('[data-planet="edit"]');
        const viewportPoint = (x, y) => run(`(()=>{
          const r=document.getElementById('viewport').getBoundingClientRect();
          return {x:r.x+r.width*${x},y:r.y+r.height*${y}};
        })()`);
        await input.click(await viewportPoint(.42, .4));
        await input.click(await viewportPoint(.58, .6));
        await input.key('Enter');
        await until("!document.querySelector('[data-planet=save-edit]').hidden && !!document.querySelector('#referenceScene image')");
        await until("document.getElementById('operationProgress')?.hidden!==false");
        await run(`(()=>{
          const map=document.getElementById('map');
          window.localEditTransformed=false;
          new MutationObserver(records=>{
            if(map.style.transform || records.some(record=>record.oldValue?.includes('translate3d(')))
              window.localEditTransformed=true;
          }).observe(map,{attributes:true,attributeFilter:['style'],attributeOldValue:true});
        })()`);
        const center = await viewportPoint(.5, .5);
        await input.wheel(center, 200);
        await input.drag(center, { x: center.x + 32, y: center.y + 24 }, { button: 'middle', steps: 6 });
        win.maximize();
        await wait(350);
        win.unmaximize();
        await wait(350);
        win.minimize();
        await wait(200);
        win.restore();
        await wait(400);
        const screen = await run(`(()=>{
          const bounds=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();
          return {map:bounds('#viewport'),image:bounds('#referenceScene image'),
            header:bounds('body > header'),left:bounds('.layers'),right:bounds('.inspector'),
            transformed:window.localEditTransformed};
        })()`);
        assert.ok(screen.image.width > 60 && screen.image.height > 60, 'image remains present after resize');
        const sample = async (x, y) => {
          const image = await wc.capturePage({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 });
          const [b, g, r] = image.toBitmap();
          return { r, g, b };
        };
        const top = Math.max(screen.map.top + 90, screen.image.top);
        const bottom = Math.min(screen.map.bottom - 50, screen.image.bottom);
        const left = Math.max(screen.map.left, screen.image.left);
        const right = Math.min(screen.map.right, screen.image.right);
        assert.ok(bottom - top > 100 && right - left > 100, 'fixture spans multiple visible rows');
        for (const v of [.25, .5, .75]) {
          const { r, g, b } = await sample((left + right) / 2, top + (bottom - top) * v);
          assert.ok(r > 160 && g < 85 && b > 120, `opaque raster row ${v} has unexpected color ${r},${g},${b}`);
        }
        for (const part of ['header', 'left', 'right']) {
          const region = screen[part];
          const x = part === 'header' ? region.x + region.width * .6 : region.x + region.width * .55;
          const y = part === 'header' ? region.y + region.height * .2 : region.y + region.height * .82;
          const { r, g, b } = await sample(x, y);
          assert.ok(Math.max(r, g, b) < 120, `${part} lost its own background at ${x},${y}: ${r},${g},${b}`);
        }
        await shot('local-edit-appearance', 'body');
        assert.equal(screen.transformed, false, 'local edit camera transformed the entire SVG paint layer');
        await click('[data-planet="cancel-edit"]');
        await until("document.querySelector('[data-planet=save-edit]').hidden");
        return screen;
      });
      await check('Mercator crop hides the previous polar SVG frame', async () => {
        await load(fixture);
        const selectArea = async () => {
          await click('[data-planet=edit]');
          const {x,y,w,h} = await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
          await input.click({x:x+w*.32,y:y+h*.3});
          await input.click({x:x+w*.68,y:y+h*.65});
        };
        const preview = () => run(`(()=>{const e=document.querySelector('.planet-preview');return{hidden:e.hidden,polar:e.classList.contains('polar'),frame:getComputedStyle(e.querySelector('svg')).display,clip:e.style.clipPath}})()`);
        await projection('north');
        await selectArea();
        assert.equal((await preview()).polar,true);
        assert.notEqual((await preview()).frame,'none');
        await input.key('Escape');
        await projection('mercator');
        await selectArea();
        assert.deepEqual(await preview(),{hidden:false,polar:false,frame:'none',clip:'none'});
        await shot('mercator-crop-frame');
        await input.key('Escape');
      });
      await check('render quality lowers the preview backing store without moving the map', async () => {
        await load(fixture);
        const canvas = () => run(`(()=>{const c=document.querySelector('.planet-raster-canvas'),r=c.getBoundingClientRect();return{width:c.width,height:c.height,w:r.width,h:r.height,x:r.x,y:r.y}})()`);
        const original = await canvas();
        assert.ok(original.width > 100);
        await click('.menu-bar > button:first-child');
        const settingsItem = await run(`(()=>{const button=[...document.querySelectorAll('.popup-menu button')].find(e=>e.textContent.includes('项目设置'));const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await input.click(settingsItem);
        const interfaceTab = await run(`(()=>{const button=[...document.querySelectorAll('#projectSettings nav button')].find(e=>e.textContent==='界面');const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await input.click(interfaceTab);
        await click('#renderQuality');
        await input.key('End');
        await input.key('Tab');
        assert.equal(await run(`document.querySelector('#renderQuality').value`),'fast');
        await click('#projectSettingsApply');
        await until(`document.querySelector('#viewport').dataset.renderQuality==='fast'`);
        assert.equal(await run(`getComputedStyle(document.querySelector('#scene')).shapeRendering.toLowerCase()`),'optimizespeed');
        const low = await canvas();
        assert.ok(Math.abs(low.width - original.width / 2) <= 1);
        assert.ok(Math.abs(low.height - original.height / 2) <= 1);
        for (const field of ['x','y','w','h']) assert.equal(low[field], original[field]);
        return { original, low };
      });
      await check(
        "first projected raster frame keeps transparent background",
        async () => {
          await run(
            `(async()=>{const{GeographicRasterScene}=await import('./src/planet/raster-renderer.js'),render=GeographicRasterScene.prototype.render;GeographicRasterScene.prototype.render=function(...args){if(this.renderer.domElement.classList.contains('planet-raster-canvas')&&!window.firstRasterClear){const gl=this.renderer.getContext(),pixel=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);window.firstRasterClear=Array.from(pixel)}return render.apply(this,args)}})()`,
          );
          await load(fixture);
          const pixel = await run("window.firstRasterClear");
          assert.equal(
            pixel?.[3],
            0,
            "first clear made blank pixels opaque: " + JSON.stringify(pixel),
          );
          return { pixel };
        },
      );
      await check(
        "selected basemap inspector can be resized with native drag",
        async () => {
          await load(fixture);
          await click(
            '[data-planet-reference="quadrants"] [data-action="edit"]',
          );
          const state = await run(
            `(()=>{const e=document.querySelector('.sidebar-resizer.right'),r=e.getBoundingClientRect();return{display:getComputedStyle(e).display,x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('.inspector').getBoundingClientRect().width}})()`,
          );
          assert.notEqual(
            state.display,
            "none",
            "basemap inspector resize handle is hidden",
          );
          await input.drag(
            state,
            { x: state.x - 90, y: state.y },
            { steps: 8 },
          );
          const width = await run(
            `document.querySelector('.inspector').getBoundingClientRect().width`,
          );
          assert.ok(width > state.width + 70, JSON.stringify({ state, width }));
          await shot("basemap-inspector", ".inspector");
        },
      );
      await check(
        "globe background comes from current style even when opened close up",
        async () => {
          await load(
            `const{applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'dark'),{replace:true});Object.assign(p.extensions.planet,{zoom:8,graticule:false});`,
          );
          const colors = await run(
            `({actual:'#'+window.testGlobe.mesh.material.color.getHexString(),expected:window.testPlanet.extensions.styleTheme.background})`,
          );
          await shot("dark-globe");
          assert.equal(
            colors.actual.toLowerCase(),
            colors.expected.toLowerCase(),
          );
          return colors;
        },
      );
      for (const view of ["mercator", "north", "south"])
        for (const width of [45000000, 45000, 500])
          await check(
            "flat background color is unchanged by zoom " + view + " " + width,
            async () => {
              await load(
                `const{applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'dark'),{replace:true});const{projectCoordinate}=await import('./src/planet/coordinates.js'),c=projectCoordinate(120,${view === "south" ? -30 : 30},p.extensions.planet);Object.assign(p.extensions.planet,{view:'mercator',graticule:false,viewport:{x:c.x-${width}/2,y:c.y-${width}*.667/2,w:${width},h:${width}*.667,projection:'mercator'}});`,
              );
              if (view !== "mercator") await projection(view);
              const q = await run(
                  `(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`,
                ),
                pixel = (
                  await wc.capturePage({ ...q, width: 1, height: 1 })
                ).toBitmap(),
                rgb = [pixel[2], pixel[1], pixel[0]];
              await shot("dark-flat-" + view + "-" + width);
              assert.ok(
                rgb.every((v, i) => Math.abs(v - [23, 26, 31][i]) <= 2),
                "wrong background pixel " + JSON.stringify(rgb),
              );
              return { rgb };
            },
          );
      await check(
        "worker rendering and main rendering use identical edited icon and visibility rules",
        async () => {
          await load(
            fixture +
              `const{addFeature}=await import('./src/editor/model/model.js');addFeature(p,'metro_station',[{x:cx,y:cy}],{id:'station'});p.styles.metro_station.iconSizePx=27;archivePlanetEdits(p);`,
          );
          await until(
            `window.vectorResult?.text.includes('data-map-symbol="metro_station"')`,
          );
          const comparison = await run(
            `(async()=>{const{planetWindow}=await import('./src/planet/atlas.js'),{planetVectorSVG}=await import('./src/planet/vector-preview.js');const a=window.vectorResult.args,p=planetWindow(window.testPlanet,a.box,{projection:a.projection,local:!!a.local,includeReferences:false,minimumSize:a.minimumSize||0});const expected=planetVectorSVG(p,a.options),actual=window.vectorResult.text;const sizes=s=>{const d=new DOMParser().parseFromString(s,'image/svg+xml'),e=d.querySelector('[data-map-symbol="metro_station"]');return e?.parentElement?.outerHTML};return{actual:sizes(actual),expected:sizes(expected)}})()`,
          );
          assert.equal(comparison.actual, comparison.expected);
          return comparison;
        },
      );
      for (const view of ["mercator", "north", "south", "globe"])
        await check(
          "local edit image stays anchored through zoom and cancel " + view,
          async () => {
            await load(fixture);
            if (view === "globe") {
              await selectPlanetProjection(run, 'globe');
              await wait(500);
            } else if (view !== "mercator") await projection(view);
            console.log("LOADED " + view);
            await shot("before-edit-" + view);
            const before = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            await click('[data-planet="edit"]');
            const points = await run(
              `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return[.46,.54].map(t=>({x:r.x+r.width*t,y:r.y+r.height*t}))})()`,
            );
            console.log("PICK " + JSON.stringify(points));
            for (const q of points) await input.click(q);
            console.log("PICKED");
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(600);
            const geometry = await run(
              `(()=>{const e=document.querySelector('#referenceScene image');if(!e)return null;return{href:e.getAttribute('href')?.slice(0,30),x:e.getAttribute('x'),y:e.getAttribute('y'),width:e.getAttribute('width'),height:e.getAttribute('height')}})()`,
            );
            await shot("local-edit-" + view);
            assert.ok(geometry, "no local reference rendered");
            const position = await run(
              `(()=>{const e=document.querySelector('#referenceScene image'),r=e.getBoundingClientRect(),m=document.getElementById('map').getScreenCTM();return{x:r.x,y:r.y,w:r.width,h:r.height,scale:m.a}})()`,
            );
            await input.wheel(points[0], -300);
            await wait(400);
            await shot("local-edit-zoom-" + view);
            const after = await run(
              `(()=>{const e=document.querySelector('#referenceScene image'),r=e.getBoundingClientRect(),m=document.getElementById('map').getScreenCTM();return{w:r.width,h:r.height,scale:m.a,x:e.getAttribute('x'),y:e.getAttribute('y')}})()`,
            );
            assert.equal(after.x, geometry.x);
            assert.equal(after.y, geometry.y);
            assert.ok(
              Math.abs(after.w / position.w - after.scale / position.scale) <
                0.01,
              "basemap size does not follow world coordinates",
            );
            await click('[data-planet="cancel-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await wait(500);
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              before,
            );
            await shot("after-cancel-" + view);
            return { geometry, position, after };
          },
        );
      for (const view of ["mercator", "north", "south", "globe"])
        await check(
          "real map SVG and translucent image survive local save " + view,
          async () => {
            const lat = view === "south" ? -30 : 30;
            await load(
              `const{applyStyleBundle,builtInStylePreset}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});const{projectCoordinate}=await import('./src/planet/coordinates.js');const c=projectCoordinate(120,${lat},p.extensions.planet),w=45000;Object.assign(p.extensions.planet,{view:'mercator',graticule:false,longitude:120,latitude:${lat},zoom:1200,viewport:{x:c.x-w/2,y:c.y-w*.667/2,w,h:w*.667,projection:'mercator'}});`,
            );
            const doc = await wc.debugger.sendCommand("DOM.getDocument"),
              q = await wc.debugger.sendCommand("DOM.querySelector", {
                nodeId: doc.root.nodeId,
                selector: '#viewport input[accept=".ofmp"]',
              });
            await wc.debugger.sendCommand("DOM.setFileInputFiles", {
              nodeId: q.nodeId,
              files: [realMapSource],
            });
            await until(`!!document.getElementById('planetPlacement')?.open`);
            await click("#planetPlacementApply");
            await until(
              `!document.getElementById('planetPlacement')?.open&&document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(700);
            if (view === "globe") {
              await selectPlanetProjection(run, 'globe');
              await until(
                `window.vectorResult?.channel==='detail'&&(window.vectorResult.text.match(/<text\\b/g)||[]).length>10&&window.testGlobe.vectorRasters.layers.get('detail')?.mesh.visible`,
              );
              await wait(250);
            } else if (view !== "mercator") await projection(view);
            const refs = await run(
              `Object.values(window.testPlanet.extensions.planetAtlas.references).map(r=>({id:r.id,kind:r.kind,name:r.name,sourceSvgId:r.sourceSvgId,source:r.sourceReferenceId,opacity:window.testPlanet.extensions.layers.opacity['reference:'+r.id],length:r.data.length,bounds:r.geoBounds}))`,
            );
            assert.equal(refs.length, 2);
            assert.ok(
              refs.some((r) => r.kind === "image" && r.opacity === 0.5),
              JSON.stringify(refs),
            );
            const vector = refs.find((r) => r.kind === "vector"),
              image = refs.find((r) => r.kind === "image");
            assert.equal(image.sourceSvgId, vector.id);
            await shot("real-map-before-" + view);
            const camera = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            await run(
              `window.originalRefs=JSON.stringify(window.testPlanet.extensions.planetAtlas.references)`,
            );
            await click('[data-planet="edit"]');
            const points =
              view === "globe"
                ? await run(
                    `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return[.39,.61].map(t=>({x:r.x+r.width*t,y:r.y+r.height*t}))})()`,
                  )
                : await run(
                    `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),m=document.getElementById('map').getScreenCTM();return[[-.04,.04],[.04,-.04]].map(([a,b])=>{const q=projectCoordinate(120+a,${lat}+b,window.testPlanet.extensions.planet),s=new DOMPoint(q.x,q.y).matrixTransform(m);return{x:s.x,y:s.y}})})()`,
                  );
            for (const q of points) await input.click(q);
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(1000);
            await shot("real-map-local-" + view);
            const overlayState = await run(
              `Array.from(document.querySelectorAll('.planet-raster-canvas,.planet-vector-overlay,.planet-world-surface')).map(e=>({class:e.className,hidden:e.hidden,display:getComputedStyle(e).display,rect:e.getBoundingClientRect().toJSON()}))`,
            );
            console.log("LOCAL OVERLAYS " + JSON.stringify(overlayState));
            assert.ok(
              overlayState.every((e) => e.display === "none"),
              "planet overlay leaked into local editor: " +
                JSON.stringify(overlayState),
            );
            const localPixels = await run(
              `(async()=>{const result=[];for(const e of document.querySelectorAll('#referenceScene image')){const data=e.getAttribute('href'),i=new Image();i.src=data;await i.decode();const c=document.createElement('canvas');c.width=c.height=1;c.getContext('2d').drawImage(i,0,0,1,1);result.push({data:data.startsWith('data:image/png')?data.split(',')[1]:null,opacity:e.getAttribute('opacity'),pixel:Array.from(c.getContext('2d').getImageData(0,0,1,1).data)})}return result})()`,
            );
            for (let i = 0; i < localPixels.length; i++)
              if (localPixels[i].data)
                await fs.writeFile(
                  path.join(output, "local-raster-" + view + "-" + i + ".png"),
                  Buffer.from(localPixels[i].data, "base64"),
                );
            console.log(
              "LOCAL PIXELS " +
                JSON.stringify(localPixels.map(({ data, ...info }) => info)),
            );
            const imageCount = await run(
              `document.querySelectorAll('#referenceScene image').length`,
            );
            assert.equal(
              imageCount,
              2,
              "SVG or embedded image disappeared in local editor",
            );
            await input.wheel(points[0], -300);
            await wait(500);
            await shot("real-map-local-zoom-" + view);
            await click('[data-planet="save-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(800);
            await shot("real-map-saved-" + view);
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              camera,
              "save changed camera",
            );
            const unchanged = await run(
              `(()=>{const old=JSON.parse(window.originalRefs),now=window.testPlanet.extensions.planetAtlas.references;return Object.keys(old).every(id=>now[id]?.data===old[id].data&&JSON.stringify(now[id].geographicMesh)===JSON.stringify(old[id].geographicMesh))})()`,
            );
            assert.ok(
              unchanged,
              "an unedited materialized SVG/image changed source bytes or geographic location",
            );
            assert.equal(
              await run(
                "Object.keys(window.testPlanet.extensions.planetAtlas.references).length",
              ),
              refs.length,
              "a no-op real-map edit added basemap patches",
            );
            // Change the user's embedded hillshade, write back its patch,
            // reopen that edited region, then verify cancelling is lossless.
            await click('[data-planet="edit"]');
            for (const q of points) await input.click(q);
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            if (
              await run(
                `document.querySelector('.planet-globe').__planetEditProbe().layers.locked.includes('reference:${image.id}')`,
              )
            )
              await click(
                `[data-reference-layer="${image.id}"] [data-action="lock"]`,
              );
            await click(
              `[data-reference-layer="${image.id}"] [data-action="edit"]`,
            );
            await click('#referenceTransform input[name="dx"]');
            await input.key("a", { modifiers: ["control"] });
            await wc.debugger.sendCommand("Input.insertText", { text: "100" });
            await click('#referenceTransform button[type="submit"]');
            await shot("real-map-moved-local-" + view);
            await click('[data-planet="save-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(400);
            const patchState = await run(
              `(()=>{const refs=window.testPlanet.extensions.planetAtlas.references,patch=Object.values(refs).find(r=>r.sourceReferenceId==='${image.id}'&&r.id!=='${image.id}');return{count:Object.keys(refs).length,patch:{id:patch?.id,owner:patch?.sourceSvgId},sourceUnchanged:refs['${image.id}'].data===JSON.parse(window.originalRefs)['${image.id}'].data}})()`,
            );
            assert.equal(patchState.count, 3);
            assert.equal(patchState.patch.owner, vector.id);
            assert.ok(patchState.sourceUnchanged);
            await shot("real-map-moved-saved-" + view);
            await run(
              "window.beforeCancelRefs=JSON.stringify(window.testPlanet.extensions.planetAtlas.references)",
            );
            await click('[data-planet="edit"]');
            for (const q of points) await input.click(q);
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(350);
            const localAlpha = await run(
              `Array.from(document.querySelectorAll('#referenceScene image')).map(e=>Number(e.getAttribute('opacity')))`,
            );
            assert.equal(
              localAlpha.filter((v) => v === 0.5).length,
              2,
              "reopened original/patch opacity diverged",
            );
            await shot("real-map-reopened-" + view);
            await click('[data-planet="cancel-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            assert.equal(
              await run(
                "JSON.stringify(window.testPlanet.extensions.planetAtlas.references)",
              ),
              await run("window.beforeCancelRefs"),
            );
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              camera,
            );
            return { refs };
          },
        );
      for (const view of ["mercator", "north", "south", "globe"])
        await check(
          "local basemap transform writes a patch and retains original pixels " +
            view,
          async () => {
            await load(
              fixture +
                `p.extensions.layers={opacity:{'reference:quadrants':0.5}};`,
            );
            if (view === "globe") {
              await selectPlanetProjection(run, 'globe');
              await wait(500);
            } else if (view !== "mercator") await projection(view);
            const before = await run(
              `({camera:document.querySelector('.planet-globe').__planetViewportProbe(),data:window.testPlanet.extensions.planetAtlas.references.quadrants.data})`,
            );
            await click('[data-planet="edit"]');
            const points = await run(
              `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return[.46,.54].map(t=>({x:r.x+r.width*t,y:r.y+r.height*t}))})()`,
            );
            for (const q of points) await input.click(q);
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await click(
              '[data-reference-layer="quadrants"] [data-action="edit"]',
            );
            await until(
              `!!document.querySelector('#referenceTransform input[name="dx"]')`,
            );
            const boxBefore = await run(
              `(()=>{const e=document.querySelector('#referenceScene image');return{x:Number(e.getAttribute('x')),width:Number(e.getAttribute('width')),opacity:Number(e.getAttribute('opacity'))}})()`,
            );
            await click('#referenceTransform input[name="dx"]');
            await input.key("a", { modifiers: ["control"] });
            await wc.debugger.sendCommand("Input.insertText", { text: "10" });
            await click('#referenceTransform button[type="submit"]');
            await wait(250);
            const boxAfter = await run(
              `(()=>{const e=document.querySelector('#referenceScene image');return{x:Number(e.getAttribute('x')),width:Number(e.getAttribute('width')),opacity:Number(e.getAttribute('opacity'))}})()`,
            );
            assert.ok(Math.abs(boxAfter.x - boxBefore.x - 10) < 1e-6);
            assert.equal(boxAfter.width, boxBefore.width);
            assert.equal(boxAfter.opacity, 0.5);
            await shot("transformed-local-" + view);
            await click('[data-planet="save-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(400);
            const refs = await run(
              `Object.values(window.testPlanet.extensions.planetAtlas.references).map(r=>({id:r.id,source:r.sourceReferenceId,data:r.data,cuts:r.geographicCutouts,opacity:window.testPlanet.extensions.layers.opacity['reference:'+(r.sourceReferenceId||r.id)]}))`,
            );
            assert.equal(refs.length, 2);
            assert.equal(
              refs.find((r) => r.id === "quadrants").data,
              before.data,
            );
            assert.equal(refs.find((r) => r.id === "quadrants").cuts.length, 1);
            assert.ok(refs.every((r) => r.opacity === 0.5));
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              before.camera,
            );
            await shot("transformed-saved-" + view);
            return {
              boxBefore,
              boxAfter,
              refs: refs.map(({ data, ...r }) => r),
            };
          },
        );
      for (const view of ["mercator", "north", "south", "globe"])
        await check(
          "SVG source pixels match editable geometry in repeated local sessions " +
            view,
          async () => {
            const lat = view === "south" ? -30 : 30;
            await load(
              `const{projectCoordinate}=await import('./src/planet/coordinates.js'),{addFeature}=await import('./src/editor/model/model.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js'),c=projectCoordinate(120,${lat},p.extensions.planet);Object.assign(p.extensions.planet,{view:'mercator',longitude:120,latitude:${lat},zoom:15000,graticule:false,viewport:{x:c.x-1500,y:c.y-1000,w:3000,h:2000,projection:'mercator'}});const svg='<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000" viewBox="0 0 2000 2000"><rect data-ofmp-source="green" x="950" y="950" width="100" height="100" fill="#00c800"/><rect data-ofmp-source="red" x="500" y="500" width="200" height="200" fill="#ff0000"/></svg>';p.references=[{id:'svg-marker',name:'SVG markers',kind:'vector',svgMarkup:svg,data:'data:image/svg+xml;base64,'+btoa(svg),x:c.x-1000,y:c.y-1000,width:2000,height:2000,opacity:1}];for(const[key,x,y,w,color]of [['green',950,950,100,'#00c800'],['red',500,500,200,'#ff0000']])addFeature(p,'svg_path',[{x:c.x-1000+x,y:c.y-1000+y},{x:c.x-1000+x+w,y:c.y-1000+y},{x:c.x-1000+x+w,y:c.y-1000+y+w},{x:c.x-1000+x,y:c.y-1000+y+w}],{id:key,geometry:'polygon',style:{color},extensions:{svgSource:{refId:'svg-marker',key}}});archivePlanetEdits(p);`,
            );
            if (view === "globe") {
              await selectPlanetProjection(run, 'globe');
              await wait(600);
            } else if (view !== "mercator") await projection(view);
            for (let session = 0; session < 2; session++) {
              await click('[data-planet="edit"]');
              const points =
                view === "globe"
                  ? await run(
                      `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return[.4,.6].map(t=>({x:r.x+r.width*t,y:r.y+r.height*t}))})()`,
                    )
                  : await run(
                      `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),m=document.getElementById('map').getScreenCTM();return[[-.001,.001],[.001,-.001]].map(([a,b])=>{const q=projectCoordinate(120+a,${lat}+b,window.testPlanet.extensions.planet),s=new DOMPoint(q.x,q.y).matrixTransform(m);return{x:s.x,y:s.y}})})()`,
                    );
              for (const q of points) await input.click(q);
              await input.key("Enter");
              await until(
                `!document.querySelector('[data-planet="save-edit"]').hidden`,
              );
              await until(
                `document.getElementById('operationProgress')?.hidden!==false`,
              );
              await wait(350);
              const color = await run(
                `(async()=>{const probe=document.querySelector('.planet-globe').__planetEditProbe(),f=probe.features.find(f=>f.source?.key==='green'),points=f.points,q={x:(Math.min(...points.map(q=>q.x))+Math.max(...points.map(q=>q.x)))/2,y:(Math.min(...points.map(q=>q.y))+Math.max(...points.map(q=>q.y)))/2},e=document.querySelector('#referenceScene image'),i=new Image();i.src=e.getAttribute('href');await i.decode();const x=(q.x-Number(e.getAttribute('x')))/Number(e.getAttribute('width'))*i.naturalWidth,y=(q.y-Number(e.getAttribute('y')))/Number(e.getAttribute('height'))*i.naturalHeight,c=document.createElement('canvas');c.width=c.height=1;c.getContext('2d').drawImage(i,x,y,1,1,0,0,1,1);const scan=document.createElement("canvas");scan.width=scan.height=256;const ctx=scan.getContext("2d");ctx.drawImage(i,0,0,256,256);const pixels=ctx.getImageData(0,0,256,256).data;let count=0,ux=0,uy=0;for(let a=0;a<65536;a++)if(pixels[a*4+1]>180&&pixels[a*4]<15&&pixels[a*4+2]<15&&pixels[a*4+3]>240){count++;ux+=(a%256+.5)/256;uy+=(Math.floor(a/256)+.5)/256}return{centroid:{x:Number(e.getAttribute("x"))+ux/count*Number(e.getAttribute("width")),y:Number(e.getAttribute("y"))+uy/count*Number(e.getAttribute("height")),count},pixel:Array.from(c.getContext('2d').getImageData(0,0,1,1).data),q,x,y,dims:[i.naturalWidth,i.naturalHeight],attrs:[e.getAttribute("x"),e.getAttribute("y"),e.getAttribute("width"),e.getAttribute("height")],data:e.getAttribute("href")}})()`,
              );
              if (color.data) {
                await fs.writeFile(
                  path.join(
                    output,
                    "svg-source-" + view + "-" + session + ".txt",
                  ),
                  JSON.stringify(color),
                );
                delete color.data;
              }
              console.log("SVG PIXEL " + JSON.stringify(color));
              await shot("svg-anchored-" + view + "-" + session);
              assert.ok(
                color.pixel[1] > 190 &&
                  color.pixel[0] < 10 &&
                  color.pixel[2] < 10 &&
                  color.pixel[3] > 245,
                JSON.stringify(color),
              );
              if (session === 1) {
                const target = await run(
                  `(()=>{const probe=document.querySelector('.planet-globe').__planetEditProbe(),f=probe.features.find(f=>f.source?.key==='green'),q=new DOMPoint((f.points[0].x+f.points[1].x)/2,(f.points[0].y+f.points[1].y)/2).matrixTransform(document.getElementById('map').getScreenCTM());return{id:f.id,x:q.x,y:q.y}})()`,
                );
                await input.click(target);
                assert.ok(
                  (await run("window.__ofmpInputDebug().selected")).includes(
                    target.id,
                  ),
                  "SVG geometry did not select at its rendered position",
                );
                await input.key("Delete");
                await wait(500);
                assert.ok(
                  await run(
                    `!document.querySelector('.planet-globe').__planetEditProbe().features.some(f=>f.source?.key==='green')`,
                  ),
                );
                await shot("svg-deleted-" + view);
              }
              await click('[data-planet="save-edit"]');
              await until(
                `document.querySelector('[data-planet="save-edit"]').hidden`,
              );
              await until(
                `document.getElementById('operationProgress')?.hidden!==false`,
              );
              await wait(300);
              assert.equal(
                await run(
                  `Object.keys(window.testPlanet.extensions.planetAtlas.references).length`,
                ),
                session === 0 ? 1 : 2,
                session === 0
                  ? "no-op SVG edit created a patch"
                  : "an actual SVG deletion did not write its local patch",
              );
              if (session === 1)
                assert.equal(
                  await run(
                    "Object.keys(window.testPlanet.extensions.planetAtlas.features).length",
                  ),
                  1,
                  "SVG deletion also removed an out-of-window source",
                );
            }
          },
        );
      for (const view of ["north", "south"])
        await check(
          "polar edit and export use Mercator planar coordinates " + view,
          async () => {
            const lat = view === "north" ? 30 : -30;
            await load(
              `const{reprojectProject}=await import('./src/planet/reproject.js'),{projectCoordinate}=await import('./src/planet/coordinates.js'),{addFeature}=await import('./src/editor/model/model.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js');reprojectProject(p,{...p.extensions.planet,editorProjection:'${view}'});const c=projectCoordinate(120,${lat},p.extensions.planet);Object.assign(p.extensions.planet,{view:'${view}',graticule:false,viewport:{x:c.x-10000,y:c.y-7000,w:20000,h:14000,projection:'${view}'}});addFeature(p,'custom_point',[c],{name:'projection-control',style:{color:'#ff0000'}});const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const ctx=canvas.getContext('2d');ctx.fillStyle='#22cc55';ctx.fillRect(0,0,128,128);p.references=[{id:'control-image',name:'projection image',kind:'image',data:canvas.toDataURL(),x:c.x-1000,y:c.y-1000,width:2000,height:2000,opacity:1}];archivePlanetEdits(p);`,
            );
            const camera = await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              points = await run(
                `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),m=document.getElementById('map').getScreenCTM();return[[-.02,.02],[.02,-.02]].map(([a,b])=>{const q=projectCoordinate(120+a,${lat}+b,window.testPlanet.extensions.planet),s=new DOMPoint(q.x,q.y).matrixTransform(m);return{x:s.x,y:s.y}})})()`,
              ),
              expected = await run(
                `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js');return projectCoordinate(120,${lat},{...window.testPlanet.extensions.planet,editorProjection:'mercator'})})()`,
              );
            await click('[data-planet="edit"]');
            for (const q of points) await input.click(q);
            await input.key("Enter");
            await until(
              `!document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            const probe = await run(
              `document.querySelector('.planet-globe').__planetEditProbe()`,
            );
            assert.equal(probe.origin.planet.editorProjection, "mercator");
            const transparentCorner = await run(
              `(async()=>{const e=document.querySelector('#referenceScene image'),i=new Image();i.src=e.getAttribute('href');await i.decode();const c=document.createElement('canvas');c.width=c.height=1;c.getContext('2d').drawImage(i,0,0,1,1,0,0,1,1);return{pixel:Array.from(c.getContext('2d').getImageData(0,0,1,1).data),background:document.getElementById('mapBackground').innerHTML,rasters:Array.from(document.querySelectorAll('.planet-raster-canvas')).map(e=>({hidden:e.hidden,display:getComputedStyle(e).display}))}})()`,
            );
            assert.equal(
              transparentCorner.pixel[3],
              0,
              "materialized image made empty space opaque: " +
                JSON.stringify(transparentCorner),
            );
            const f = probe.features.find((f) => f.category === "custom_point"),
              q = f.points[0];
            assert.ok(
              Math.abs(q.x + probe.origin.box.x - expected.x) < 0.002 &&
                Math.abs(q.y + probe.origin.box.y - expected.y) < 0.002,
              "local object is not in the Mercator frame",
            );
            assert.equal(
              await run(
                `document.querySelector('#planetProjection option[value="mercator"]').textContent`,
              ),
              "墨卡托投影",
            );
            await shot("mercator-local-from-" + view);
            await click('[data-planet="cancel-edit"]');
            await until(
              `document.querySelector('[data-planet="save-edit"]').hidden`,
            );
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              camera,
            );
            const beforeExport = exportSerial;
            await click('[data-planet="crop"]');
            for (const q of points) await input.click(q);
            await input.key("Enter");
            for (let i = 0; i < 400; i++) {
              if (
                exportSerial > beforeExport &&
                (await fs
                  .stat(path.join(output, "crop-" + exportSerial + ".ofmp"))
                  .then((s) => s.size > 0)
                  .catch(() => false))
              )
                break;
              await wait(100);
            }
            const exported = JSON.parse(
                await fs.readFile(
                  path.join(output, "crop-" + exportSerial + ".ofmp"),
                  "utf8",
                ),
              ),
              origin = exported.extensions.planetOrigin,
              feature = exported.features.find(
                (f) => f.name === "projection-control",
              ),
              point = exported.nodes[feature.nodes[0]];
            assert.equal(origin.planet.editorProjection, "mercator");
            assert.equal(exported.coordinateSystem.type, "local");
            assert.ok(
              Math.abs(point.x + origin.box.x - expected.x) < 0.002 &&
                Math.abs(point.y + origin.box.y - expected.y) < 0.002,
              "exported point is not in Mercator",
            );
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              camera,
            );
            await run(
              `window.__ofmpLoadProjectForTest(${JSON.stringify(exported)})`,
            );
            await wait(400);
            assert.equal(
              await run(`document.body.classList.contains('planet-overview')`),
              false,
            );
            await shot("mercator-export-from-" + view);
            point.x += 10;
            const editedFile = path.join(
              output,
              "edited-crop-" + view + ".ofmp",
            );
            await fs.writeFile(editedFile, JSON.stringify(exported));
            await run("window.__ofmpLoadProjectForTest(window.testPlanet)");
            await wait(400);
            const beforeWrite = await run(
              `document.querySelector('.planet-globe').__planetViewportProbe()`,
            );
            await click('[data-planet="apply"]');
            const documentNode =
                await wc.debugger.sendCommand("DOM.getDocument"),
              fileNode = await wc.debugger.sendCommand("DOM.querySelector", {
                nodeId: documentNode.root.nodeId,
                selector: '#viewport input[accept=".ofmp"]',
              });
            await wc.debugger.sendCommand("DOM.setFileInputFiles", {
              nodeId: fileNode.nodeId,
              files: [editedFile],
            });
            await until(
              `document.getElementById('operationProgress')?.hidden!==false`,
            );
            await wait(500);
            const written = await run(
                `(()=>{const atlas=window.testPlanet.extensions.planetAtlas,f=Object.values(atlas.features).find(f=>f.name==='projection-control');return atlas.nodes[f.nodes[0]]})()`,
              ),
              expectedGeo = await run(
                `(async()=>{const{geographicCoordinate}=await import('./src/planet/coordinates.js');return geographicCoordinate({x:${point.x + origin.box.x},y:${point.y + origin.box.y}},${JSON.stringify(origin.planet)})})()`,
              );
            assert.ok(
              Math.abs(written[0] / 1e8 - expectedGeo.longitude) < 2e-8 &&
                Math.abs(written[1] / 1e8 - expectedGeo.latitude) < 2e-8,
              "external Mercator edit wrote to the wrong geographic position",
            );
            assert.deepEqual(
              await run(
                `document.querySelector('.planet-globe').__planetViewportProbe()`,
              ),
              beforeWrite,
            );
            await shot("mercator-file-writeback-" + view);
          },
        );
    } catch (e) {
      console.error(e.stack);
      results.push({ name: "harness", pass: false, error: e.stack });
    }
    console.log(
      JSON.stringify({
        output,
        passed: results.filter((x) => x.pass).length,
        failed: results.filter((x) => !x.pass).length,
      }),
    );
    clearTimeout(timer);
    app.exit(results.every((x) => x.pass) ? 0 : 1);
  }),
);
require("../../electron/main.cjs");
