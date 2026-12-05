const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(root, ".desktop-test", "administrative-" + Date.now());
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 240000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      run = (code) => wc.executeJavaScript(code),
      wait = () => new Promise((r) => setTimeout(r, 180)),
      results = [];
    wc.on("console-message", (event) => {
      if (event.level === "error" || event.level >= 3)
        console.error("Renderer:", event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1550, 1000);
      wc.focus();
      const input = await createNativeInput(wc);
      const click = async (selector, text) => {
        const q = await run(
          `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getBoundingClientRect().width>0&&(!${JSON.stringify(text || "")}||e.textContent.trim()===${JSON.stringify(text || "")}));if(!e)throw Error('Missing control: ${selector} ${text || ""}');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(q);
        await wait();
      };
      const at = async (x, y) =>
        run(
          `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
      const capture = async (name, selector) => {
        const clip = selector
          ? await run(
              `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
            )
          : undefined;
        const image = await wc.capturePage(clip);
        await fs.writeFile(path.join(output, name + ".png"), image.toPNG());
      };
      const test = async (name, fn) => {
        try {
          await fn();
          results.push({ name, pass: true });
        } catch (e) {
          results.push({ name, pass: false, error: e.stack });
        }
        console.log(JSON.stringify(results.at(-1)));
      };
      await wait();
      await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');
      const{setAdminRelation}=await import('./src/editor/model/administrative-boundaries.js');
      const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;
      window.adminFixture=p;
      addFeature(p,'park',[{x:220,y:230},{x:470,y:230},{x:470,y:620},{x:220,y:620}],{name:'西城公园'});
      addFeature(p,'street',[{x:150,y:300},{x:850,y:300}],{name:'中山路'});
      addFeature(p,'street',[{x:150,y:540},{x:850,y:540}],{name:'和平路'});
      addFeature(p,'building',[{x:590,y:450},{x:710,y:450},{x:710,y:490},{x:590,y:490}],{name:'教学楼'});
      const edge=(points)=>addFeature(p,'boundary_local',points.map(([x,y])=>({x,y})));
      const edges=[edge([[200,200],[800,200]]),edge([[800,200],[800,650]]),edge([[800,650],[200,650]]),edge([[200,650],[200,200]])];
      window.adminLeft=addFeature(p,'custom_text',[{x:350,y:420}],{name:'西城区',properties:{admin_level:'8'}});
      window.adminRight=addFeature(p,'custom_text',[{x:650,y:420}],{name:'东城区',properties:{admin_level:'8'}});
      setAdminRelation(p,adminLeft,edges[3],true);setAdminRelation(p,adminRight,edges[1],true);
      await __ofmpLoadProjectForTest(p);})()`);
      await wait();
      await input.click(await at(350, 420));
      await wait();
      await test("selected-place-has-one-level-field-and-admin-drawing-prompt", async () => {
        await click("#properties .property-tabs button", "对象");
        assert.equal(
          await run(`document.querySelector('[data-admin-level]').value`),
          "8",
        );
        assert.match(
          await run(
            `document.querySelector('[data-admin-draw-prompt]')?.textContent||''`,
          ),
          /绘制行政区划\(Tab\)/,
        );
        await capture("place-administration-panel", "#properties");
      });
      await test("Tab-draws-correct-boundary-and-completes-both-shared-faces", async () => {
        await input.click(await at(350, 420));
        await input.key("Tab");
        await wait();
        assert.equal(
          await run(`document.getElementById('map').dataset.tool`),
          "line",
        );
        await input.click(await at(500, 200));
        await input.click(await at(500, 650));
        await input.key("Enter");
        await wait();
        const state = await run(
          `(async()=>{const{adminBoundaries,administrativeProblems}=await import('./src/editor/model/administrative-boundaries.js');return[adminLeft,adminRight].map(f=>({count:adminBoundaries(adminFixture,f).length,issues:administrativeProblems(adminFixture,f)}))})()`,
        );
        assert.deepEqual(
          state.map((s) => s.count),
          [4, 4],
        );
        assert.ok(state.every((s) => s.issues.length === 0));
        await capture("shared-regions-complete", "#map");
      });
      await input.click(await at(350, 420));
      await wait();
      await click("#properties .property-tabs button", "对象");
      await test("relation-tool-dims-map-and-red-hover-removes-existing-link", async () => {
        await click("[data-admin-relations]");
        assert.equal(
          await run(`getComputedStyle(document.getElementById('mapLabelGeneratorToggle')).display`),
          "none",
        );
        await input.move(await at(500, 400));
        await wait();
        const hover = await run(
          `document.querySelector('[data-administrative-edit] [data-hover="true"]')?.getAttribute('stroke')`,
        );
        assert.equal(hover, "#f15b65");
        await capture("relation-remove-hover", "#map");
        await input.click(await at(500, 400));
        await wait();
        assert.ok(
          await run(
            `document.querySelector('.admin-relation-warning')?.textContent.includes('未闭合')`,
          ),
        );
      });
      await test("green-hover-adds-link-and-clears-panel-warning", async () => {
        await input.move(await at(500, 400));
        await wait();
        assert.equal(
          await run(
            `document.querySelector('[data-administrative-edit] [data-hover="true"]')?.getAttribute('stroke')`,
          ),
          "#35eb9a",
        );
        await capture("relation-add-hover", "#map");
        await input.click(await at(500, 400));
        await wait();
        assert.equal(
          await run(`!!document.querySelector('.admin-relation-warning')`),
          false,
        );
        await input.key("Escape");
        await wait();
        assert.equal(
          await run(`!!document.querySelector('[data-administrative-edit]')`),
          false,
        );
      });
      await test("shared-boundary-has-two-sided-labels-in-each-preset", async () => {
        for (const preset of ["osm", "gray", "dark"]) {
          // Styles are model fixtures; actual renderer and native selection remain unchanged.
          await run(
            `(async()=>{const{stylePreset}=await import('./src/editor/model/style-resource.js');const{applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(adminFixture,stylePreset('${preset}'),{replace:true});adminFixture.extensions.display.lodEnabled=false;await __ofmpLoadProjectForTest(adminFixture);})()`,
          );
          await wait();
          await click("#zoomIn");
          await click("#zoomIn");
          await click("#zoomIn");
          await capture(preset + "-administrative-names", "#map");
          const names = await run(
            `Array.from(document.querySelectorAll('[data-admin-boundary-label]')).map(e=>e.textContent)`,
          );
          if (!names.length)
            console.log(
              "LABEL_DIAGNOSTIC " +
                JSON.stringify(
                  await run(
                    `(async()=>{const {labelLayout}=await import('./src/editor/render/tiles.js');const{boundaryLabelGroups}=await import('./src/editor/model/administrative-boundaries.js');const s=document.getElementById('map').getScreenCTM().a;return{scale:s,zoom:document.getElementById('zoomLabel').textContent,relations:adminFixture.relations.length,marks:labelLayout(adminFixture,adminFixture.features,s).map(m=>({id:m.id,name:m.name,side:m.administrativeSide})),edges:adminFixture.features.filter(f=>f.category==='boundary_local').map(f=>({id:f.id,groups:boundaryLabelGroups(adminFixture,f)}))}})()`,
                  ),
                ),
            );
          assert.ok(
            names.some((s) => s.includes("西城区")),
            preset + JSON.stringify(names),
          );
          assert.ok(
            names.some((s) => s.includes("东城区")),
            preset,
          );
          const paint = await run(
            `(()=>{const f=adminFixture.features.find(f=>f.category==='boundary_local'&&f.nodes.every(id=>Math.abs(adminFixture.nodes[id].x-500)<1));if(!f)throw Error('Missing shared edge');return{expected:adminFixture.styles.boundary_local.color,actual:[...document.querySelectorAll('[data-id="'+f.id+'"] [stroke]')].map(e=>e.getAttribute('stroke')).filter(v=>v!=='transparent')}})()`,
          );
          assert.ok(
            paint.actual.includes(paint.expected),
            preset + JSON.stringify(paint),
          );
          const pair=await run(`(()=>{const f=adminFixture.features.find(f=>f.category==='boundary_local'&&f.nodes.every(id=>Math.abs(adminFixture.nodes[id].x-500)<1));return [...document.querySelectorAll('[data-admin-boundary-label][data-label="'+f.id+'"]')].map(e=>e.textContent)})()`);
          assert.ok(pair.includes('西城区')&&pair.includes('东城区'),preset+' shared sides '+JSON.stringify(pair));
          const clip=await run(`(()=>{const f=adminFixture.features.find(f=>f.category==='boundary_local'&&f.nodes.every(id=>Math.abs(adminFixture.nodes[id].x-500)<1));const rects=[...document.querySelectorAll('[data-admin-boundary-label][data-label="'+f.id+'"]')].map(e=>e.getBoundingClientRect());const x=Math.max(0,Math.floor(Math.min(...rects.map(r=>r.x))-22)),y=Math.max(0,Math.floor(Math.min(...rects.map(r=>r.y))-22));return{x,y,width:Math.ceil(Math.max(...rects.map(r=>r.right))-x+22),height:Math.ceil(Math.max(...rects.map(r=>r.bottom))-y+22)}})()`);
          await fs.writeFile(path.join(output,preset+'-paired-labels-crop.png'),(await wc.capturePage(clip)).toPNG());
        }
      });
      await test("administrative-text-controls-edit-the-live-layer", async () => {
        await input.click(await at(500, 500));
        await wait();
        await click("#properties .property-tabs button", "图层");
        await click(".layer-style-button");
        await click("dialog[open] .form-tabs button", "文字");
        const fields = await run(
          `['boundaryNames','labelOffsetPx','labelAreaMinPx'].map(id=>{const e=document.getElementById(id);return{id,visible:!!e&&e.getBoundingClientRect().width>0}})`,
        );
        assert.ok(
          fields.every((f) => f.visible),
          JSON.stringify(fields),
        );
        await capture("administrative-text-style", "dialog[open]");
        await click("#boundaryNames");
        assert.equal(
          await run(`document.getElementById('boundaryNames').checked`),
          false,
        );
        await click("dialog[open] button", "应用");
        console.log(
          "APPLY_DIAGNOSTIC " +
            JSON.stringify(
              await run(
                `(async()=>{const{resolvedTextStyle}=await import('./src/editor/model/style-resolver.js');const f=adminFixture.features.find(f=>f.category==='boundary_local');return{error:document.querySelector('dialog[open] .form-error')?.textContent,open:!!document.querySelector('dialog[open]'),base:adminFixture.styles.boundary_local.label.boundaryNames,resolved:resolvedTextStyle(adminFixture,f,18).boundaryNames}})()`,
              ),
            ),
        );
        assert.equal(
          await run(
            `document.querySelectorAll('[data-admin-boundary-label]').length`,
          ),
          0,
        );
      });
      await test("smart-road-checkbox-right-aligns-and-mode-conversion-keeps-single-width", async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.defaults.motorway={smartRoadEnabled:false,style:{widthM:11}};window.widthFixture=p;window.widthRoad=addFeature(p,'motorway',[{x:100,y:400},{x:900,y:400}]);await __ofmpLoadProjectForTest(p);})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        await click("#properties .property-tabs button", "道路");
        const bounds = await run(
          `(()=>{const e=document.querySelector('[data-smart-road-enabled]'),r=e.getBoundingClientRect(),parent=e.closest('label').getBoundingClientRect();return{gap:parent.right-r.right,checked:e.checked}})()`,
        );
        assert.ok(bounds.gap < 4, JSON.stringify(bounds));
        assert.equal(bounds.checked, false);
        await click("[data-smart-road-enabled]");
        assert.equal(
          await run(`widthRoad.extensions.smartRoad.forwardWidth`),
          11,
        );
        assert.equal(
          await run(`widthRoad.extensions.smartRoad.backwardWidth`),
          11,
        );
        await click("[data-smart-road-enabled]");
        assert.equal(await run(`widthRoad.style.widthM`), 11);
        await capture("smart-road-toggle", "#properties");
      });
      await test("custom-draw-binding-starts-administration-and-drawing-undo-is-atomic", async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{setAdminRelation}=await import('./src/editor/model/administrative-boundaries.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.shortcuts={draw:'q',continue:'tab'};p.extensions.display.lodEnabled=false;const a=addFeature(p,'custom_text',[{x:350,y:400}],{name:'快捷键行政区',properties:{admin_level:'8'}}),edge=addFeature(p,'boundary_local',[{x:200,y:200},{x:800,y:200},{x:800,y:650},{x:200,y:650}]);setAdminRelation(p,a,edge,true);await __ofmpLoadProjectForTest(p);})()`,
        );
        await input.click(await at(350, 400));
        await wait();
        const before = await run(`__ofmpInputDebug().featureCount`);
        await input.key("Tab");
        await wait();
        assert.equal(await run(`__ofmpInputDebug().tool`), "select");
        await input.click(await at(350, 400));
        await input.key("q");
        await wait();
        assert.equal(await run(`__ofmpInputDebug().tool`), "line");
        await input.click(await at(200, 650));
        await input.click(await at(200, 200));
        await input.key("Enter");
        await wait();
        assert.equal(await run(`__ofmpInputDebug().featureCount`), before + 1);
        await input.keyDown("Control");
        await input.key("z");
        await input.keyUp("Control");
        await wait();
        await wait();
        assert.equal(await run(`__ofmpInputDebug().featureCount`), before);
        await input.keyDown("Control");
        await input.keyDown("Shift");
        await input.key("z");
        await input.keyUp("Shift");
        await input.keyUp("Control");
        await wait();
        await wait();
        assert.equal(await run(`__ofmpInputDebug().featureCount`), before + 1);
        await input.click(await at(350, 400));
        await wait();
        await click("#properties .property-tabs button", "对象");
        assert.match(
          await run(
            `document.querySelector('.admin-relation-count').textContent`,
          ),
          /2/,
        );
        assert.equal(
          await run(`!!document.querySelector('.admin-relation-warning')`),
          false,
        );
      });
      for (const width of [240, 300, 500])
        await test("administrative-actions-fit-sidebar-" + width, async () => {
          const resize = await run(
            `(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('.inspector').getBoundingClientRect().width}})()`,
          );
          await input.drag(
            { x: resize.x, y: resize.y },
            { x: resize.x + resize.width - width, y: resize.y },
            { steps: 12 },
          );
          await wait();
          const bounds = await run(
            `Array.from(document.querySelectorAll('.administrative-properties .button-row button')).map(e=>{e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{width:r.width,y:r.y,overflow:e.scrollWidth>e.clientWidth}})`,
          );
          assert.equal(bounds.length, 2);
          assert.ok(
            bounds.every(
              (r) =>
                r.width > 40 && !r.overflow && Math.abs(r.y - bounds[0].y) < 1,
            ),
            JSON.stringify(bounds),
          );
          await capture(
            "administrative-actions-" + width,
            ".administrative-properties .button-row",
          );
        });
      await test('opening-an-existing-unsplit-boundary-network-normalizes-it-before-selection',async()=>{
        await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};for(const points of [[{x:100,y:100},{x:900,y:700}],[{x:100,y:700},{x:900,y:100}]])addFeature(p,'boundary_local',points);await __ofmpLoadProjectForTest(p);})()`);
        assert.equal(await run(`__ofmpInputDebug().featureCount`),4);
      });
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
      console.log(
        JSON.stringify({
          output,
          failed: results.filter((r) => !r.pass).length,
        }),
      );
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
