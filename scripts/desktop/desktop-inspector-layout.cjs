// Inspector layout regression: tab groups, pills, collapsed sections, parent
// jumps, and the two-way sync for height/structure rendering settings.
const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'inspector-layout-' + Date.now());
app.setName('ofmp-inspector-layout-' + process.pid);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    if (!win.webContents.getURL().includes('index.html')) return;
    const wc = win.webContents,
      run = (code) => wc.executeJavaScript(code),
      wait = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms)),
      results = [];
    wc.on('console-message', (event) => {
      if (event.level === 'error' || event.level >= 3) console.error('Renderer:', event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      const input = await createNativeInput(wc);
      const test = async (name, task) => {
        try {
          await task();
          results.push({ name, pass: true });
        } catch (e) {
          results.push({ name, pass: false, error: e.stack });
        }
        console.log(JSON.stringify(results.at(-1)));
      };
      const clickAt = async (x, y) => {
        const point = await run(
          `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
        await input.click(point);
        await wait();
      };
      const load = async (kind, relation = false) => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{createRelation}=await import('./src/editor/relation/commands.js');const p=createProject();p.extent={width:1000,height:800};const line=addFeature(p,${JSON.stringify(kind)},[{x:100,y:400},{x:500,y:400},{x:900,y:400}],{name:'测试对象'});${
            relation
              ? `createRelation(p,{tags:{type:'route'},name:'测试线路',members:[{type:'way',ref:line.id,role:''}]});`
              : ''
          }await __ofmpLoadProjectForTest(p)})()`,
        );
        await wait();
        await clickAt(500, 400);
      };
      const tabState = () => run(
        `(()=>({keys:[...document.querySelectorAll('#properties > .property-tabs > button[data-tab]')].map(b=>b.dataset.tab),labels:[...document.querySelectorAll('#properties > .property-tabs > button[data-tab]')].map(b=>b.textContent),active:document.querySelector('#properties > .property-tabs button.active')?.dataset.tab,badge:document.querySelector('#properties .property-tab-badge')?.textContent}))()`,
      );
      await wait();

      await load('street', true);
      await test('first-tab-uses-group-name-with-geometry-pill', async () => {
        const state = await tabState();
        assert.equal(state.labels[0], '道路', JSON.stringify(state));
        assert.equal(state.badge, '线', JSON.stringify(state));
        assert.ok(state.keys.includes('layer') && state.labels.includes('图层/渲染'), JSON.stringify(state));
      });
      await test('operations-use-one-collapsed-section', async () => {
        const state = await run(
          `(()=>{const s=document.querySelector('#properties > .property-tab-pane[data-tab="object"] .object-operations');return{summary:s?.querySelector('summary')?.textContent,actions:[...s?.querySelectorAll('[data-geometry-action]')||[]].map(b=>b.dataset.geometryAction)}})()`,
        );
        assert.equal(state.summary, '操作', JSON.stringify(state));
        assert.ok(state.actions.includes('simplify') && state.actions.includes('smooth'), JSON.stringify(state));
      });
      await test('parent-section-holds-list-and-add-button', async () => {
        const state = await run(
          `(()=>{const s=document.querySelector('#properties .object-parents');const row=s?.querySelector('.object-parent-list li');return{heading:s?.querySelector('summary')?.textContent,rows:s?.querySelectorAll('.object-parent-list li').length,pill:row?.querySelector('.relation-row-pill')?.textContent,color:row?.querySelector('.relation-row-pill')?.style.getPropertyValue('--relation-color'),jump:row?.querySelector('button')?.textContent,add:s?.querySelector('.add-to-relation button')?.textContent}})()`,
        );
        assert.ok(
          state.heading === '父对象' && state.rows === 1 && state.pill === '线路' &&
            state.color === '#d9480f' && state.jump === '>' && state.add === '添加到关系…',
          JSON.stringify(state),
        );
      });
      await test('parent-jump-lands-on-first-tab', async () => {
        await run(`(()=>{document.querySelector('#properties .object-parents button').click()})()`);
        await wait();
        const state = await tabState();
        assert.equal(state.active, state.keys[0], JSON.stringify(state));
      });
      await test('height-and-structure-live-on-the-layer-page', async () => {
        await load('street', true);
        const state = await run(
          `(()=>{const layer=document.querySelector('#properties > .property-tab-pane[data-tab="layer"]');const object=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');return{level:!!layer?.querySelector('#featureLevel'),structure:!!layer?.querySelector('#structure'),objectLevel:!!object?.querySelector('#featureLevel'),settings:layer?.querySelector('.render-settings summary')?.textContent}})()`,
        );
        assert.ok(
          state.level && state.structure && !state.objectLevel && state.settings === '高度与结构',
          JSON.stringify(state),
        );
      });

      await load('street', false);
      await test('without-parents-only-the-add-button-is-shown', async () => {
        const state = await run(
          `(()=>{const s=document.querySelector('#properties .object-parents');return{exists:!!s,rows:s?.querySelectorAll('.object-parent-list li').length,add:s?.querySelector('.add-to-relation button')?.textContent}})()`,
        );
        assert.ok(state.exists && state.rows === 0 && state.add === '添加到关系…', JSON.stringify(state));
      });
      await load('rail', false);
      await test('rail-structure-sections-live-on-object-page', async () => {
        const state = await run(
          `(()=>{const pane=n=>document.querySelector('#properties > .property-tab-pane[data-tab="'+n+'"]');return{object:!!pane('object')?.querySelector('.object-structure-controls'),layer:!!pane('layer')?.querySelector('.object-structure-controls'),summary:pane('object')?.querySelector('.object-structure-controls summary')?.textContent}})()`,
        );
        assert.ok(state.object && !state.layer, JSON.stringify(state));
        assert.equal(state.summary, '桥隧区段', JSON.stringify(state));
      });
      await load('street', false);
      await test('road-structure-sections-live-on-road-page', async () => {
        const state = await run(
          `(()=>{const pane=n=>document.querySelector('#properties > .property-tab-pane[data-tab="'+n+'"]');return{road:!!pane('road')?.querySelector('.object-structure-controls'),object:!!pane('object')?.querySelector('.object-structure-controls'),layer:!!pane('layer')?.querySelector('.object-structure-controls')}})()`,
        );
        assert.ok(state.road && !state.object && !state.layer, JSON.stringify(state));
      });
      await load('primary', false);
      await test('smart-road-uses-assembly-pill-without-layer-switch', async () => {
        const state = await run(
          `(()=>({badge:document.querySelector('#properties .property-tab-badge')?.textContent,layer:!!document.querySelector('#featureCategory'),sideRange:!!document.querySelector('#properties .side-range-controls')}))()`,
        );
        assert.equal(state.badge, '装配体', JSON.stringify(state));
        assert.equal(state.layer, false, JSON.stringify(state));
        assert.equal(state.sideRange, true, JSON.stringify(state));
      });
      await test('smart-part-uses-geometry-pill-with-smart-parent-row', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const parent=addFeature(p,'primary',[{x:100,y:400},{x:900,y:400}],{name:'智能主路'});parent.extensions={...(parent.extensions||{}),smartRoad:{enabled:true}};const part=addFeature(p,'street',[{x:100,y:500},{x:900,y:500}],{name:'辅路'});part.extensions={...(part.extensions||{}),smartPart:{parent:parent.id,category:'street',band:'side-right',role:'side',offset:10,sourceFrom:0,sourceTo:1,runtime:3,materialized:true}};await __ofmpLoadProjectForTest(p);await __ofmpSelectFeatureForTest(part.id)})()`,
        );
        await wait();
        const state = await run(
          `(()=>{const row=document.querySelector('#properties .object-parents .object-parent-list li');return{badge:document.querySelector('#properties .property-tab-badge')?.textContent,pill:row?.querySelector('.relation-row-pill')?.textContent,color:row?.querySelector('.relation-row-pill')?.style.getPropertyValue('--relation-color'),name:row?.querySelector('.object-parent-name')?.textContent}})()`,
        );
        assert.equal(state.badge, '线', JSON.stringify(state));
        assert.ok(
          state.pill === '装配体' && state.color === '#0ca678' && state.name.includes('智能主路'),
          JSON.stringify(state),
        );
      });
      await load('street', false);
      await test('object-page-switches-between-semantic-and-tag-list', async () => {
        const state = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');const card=p?.querySelector(':scope > .inspector-card');return{view:p?.querySelector('.semantic-properties')?.dataset.tagView,fields:!!p?.querySelector('.semantic-fields'),list:!!p?.querySelector('.tag-list'),semanticKeys:[...p?.querySelectorAll('.semantic-fields [data-property]')||[]].map(i=>i.dataset.property),locked:p?.querySelector('.tag-row.tag-locked input')?.value,group:card?.querySelector(':scope > summary')?.textContent,operationsInside:!!card?.querySelector('.object-operations'),operationsOutside:!!p?.querySelector('.object-operations'),sideRange:!!document.querySelector('#properties .side-range-controls')}})()`,
        );
        assert.equal(state.view, 'semantic', JSON.stringify(state));
        assert.ok(state.fields && state.list, JSON.stringify(state));
        assert.ok(state.semanticKeys.includes('structure') && state.semanticKeys.includes('level'), JSON.stringify(state));
        assert.equal(state.locked, 'highway', JSON.stringify(state));
        assert.equal(state.group, '属性', JSON.stringify(state));
        assert.ok(!state.operationsInside && state.operationsOutside, JSON.stringify(state));
        assert.equal(state.sideRange, false, JSON.stringify(state));
        await run(
          `(()=>{document.querySelector('#properties .tag-view-switch [data-tag-view="list"]').click()})()`,
        );
        await wait();
        const after = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');return{fields:p.querySelector('.semantic-fields').hidden,list:p.querySelector('.tag-list-panel').hidden,rows:[...p.querySelectorAll('.tag-row:not(.tag-locked)')].map(row=>({key:row.querySelector('[data-tag-key]')?.value,value:row.querySelector('[data-tag-value]')?.value}))}})()`,
        );
        assert.ok(after.fields && !after.list, JSON.stringify(after));
        assert.ok(
          after.rows.some((row) => row.key === 'maxspeed' && row.value === ''),
          JSON.stringify(after.rows),
        );
        assert.ok(
          ['layer', 'bridge', 'tunnel'].every((key) => after.rows.some((row) => row.key === key)),
          JSON.stringify(after.rows),
        );
      });
      await test('custom-tag-rows-keep-half-filled-inputs-and-semantic-columns-use-trash', async () => {
        const half = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');p.querySelector('[data-tag-add]').click();const rows=()=>[...p.querySelectorAll('.tag-list .tag-row')];const row=rows().at(-1);const key=row.querySelector('[data-tag-key]');key.value='custom:check';key.dispatchEvent(new Event('change',{bubbles:true}));return{custom:rows().filter(r=>r.dataset.tagCustom!==undefined).length,key:key.value,connected:key.isConnected}})()`,
        );
        assert.equal(half.custom, 1, JSON.stringify(half));
        assert.equal(half.key, 'custom:check', JSON.stringify(half));
        assert.equal(half.connected, true, JSON.stringify(half));
        await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');const row=[...p.querySelectorAll('.tag-list .tag-row')].find(r=>r.querySelector('[data-tag-key]')?.value==='custom:check');const value=row.querySelector('[data-tag-value]');value.value='ok';value.dispatchEvent(new Event('change',{bubbles:true}))})()`,
        );
        await wait();
        const state = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');const rows=[...p.querySelectorAll('.tag-list .tag-row')];const custom=rows.find(r=>r.querySelector('[data-tag-key]')?.value==='custom:check');const surface=rows.find(r=>r.querySelector('[data-tag-key]')?.value==='surface');return{value:custom?.querySelector('[data-tag-value]')?.value,customButton:custom?.querySelector('button')?.textContent,customTitle:custom?.querySelector('button')?.title,surfaceButton:surface?.querySelector('button')?.textContent,surfaceTitle:surface?.querySelector('button')?.title,surfaceCustom:surface?.dataset.tagCustom??null}})()`,
        );
        assert.equal(state.value, 'ok', JSON.stringify(state));
        assert.equal(state.customButton, '×', JSON.stringify(state));
        assert.equal(state.customTitle, '删除标签', JSON.stringify(state));
        assert.equal(state.surfaceButton, '🗑', JSON.stringify(state));
        assert.equal(state.surfaceTitle, '删除值', JSON.stringify(state));
        assert.equal(state.surfaceCustom, null, JSON.stringify(state));
      });
      await test('platform-member-shows-assembly-parent-and-members', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const rail=addFeature(p,'rail',[{x:100,y:300},{x:900,y:300}],{name:'站台轨道'});const platform=addFeature(p,'platform_area',[{x:300,y:250},{x:700,y:250},{x:700,y:350},{x:300,y:350}],{name:'一号站台'});platform.extensions={...(platform.extensions||{}),railwayPlatform:{tracks:[rail.id]}};window.__assemblyIds={rail:rail.id,platform:platform.id};await __ofmpLoadProjectForTest(p);await __ofmpSelectFeatureForTest(rail.id)})()`,
        );
        await wait();
        const parent = await run(
          `(()=>{const row=document.querySelector('#properties .object-parents .object-parent-list li');return{pill:row?.querySelector('.relation-row-pill')?.textContent,name:row?.querySelector('.object-parent-name')?.textContent}})()`,
        );
        assert.ok(
          parent.pill === '装配体' && parent.name.includes('一号站台'),
          JSON.stringify(parent),
        );
        await run(`window.__ofmpSelectFeatureForTest(window.__assemblyIds.platform)`);
        await wait();
        const members = await run(
          `(()=>{const s=document.querySelector('#properties .object-members');const row=s?.querySelector('.object-member-list li');return{summary:s?.querySelector('summary')?.textContent,pill:row?.querySelector('.relation-row-pill')?.textContent,name:row?.querySelector('.object-member-name')?.textContent,jump:row?.querySelector('button')?.textContent}})()`,
        );
        assert.ok(
          members.summary === '成员（1）' && members.pill === '线' &&
            members.name.includes('站台轨道') && members.jump === '>',
          JSON.stringify(members),
        );
      });
      await test('administrative-place-finds-parent-without-label-member', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{createRelation}=await import('./src/editor/relation/commands.js');const p=createProject();p.extent={width:1000,height:800};const place=addFeature(p,'label_city',[{x:500,y:400}],{name:'华夏'});const boundary=addFeature(p,'boundary_county',[{x:200,y:200},{x:800,y:200},{x:800,y:700},{x:200,y:700}],{name:'华夏边界'});const relation=createRelation(p,{tags:{type:'boundary',boundary:'administrative',admin_level:'6'},name:'华夏',members:[{type:'way',ref:boundary.id,role:'outer'}],extensions:{administrative:{placeId:place.id}}});window.__auditAdminRelationId=relation.id;await __ofmpLoadProjectForTest(p);await __ofmpSelectFeatureForTest(place.id)})()`,
        );
        await wait();
        const state = await run(
          `(()=>{const row=document.querySelector('#properties .object-parents .object-parent-list li');return{pill:row?.querySelector('.relation-row-pill')?.textContent,color:row?.querySelector('.relation-row-pill')?.style.getPropertyValue('--relation-color'),name:row?.querySelector('.object-parent-name')?.textContent,jump:row?.querySelector('button')?.textContent}})()`,
        );
        assert.ok(
          state.pill === '边界' && state.color === '#8a5a8f' && state.name === '华夏' && state.jump === '>',
          JSON.stringify(state),
        );
      });
      await test('administrative-selection-highlights-boundary', async () => {
        const state = await run(
          `(()=>{const g=document.querySelector('#overlay [data-selection-highlight="administrative"]');return{exists:!!g,paths:g?.querySelectorAll('path').length}})()`,
        );
        assert.ok(state.exists && state.paths >= 2, JSON.stringify(state));
      });
      await test('administrative-relation-highlights-boundary-and-label', async () => {
        await run(`window.__ofmpSelectRelationForTest(window.__auditAdminRelationId)`);
        await wait();
        const state = await run(
          `(()=>{const g=document.querySelector('#overlay [data-selection-highlight="administrative"]');return{paths:g?.querySelectorAll('path').length,label:g?.querySelectorAll('rect,circle').length}})()`,
        );
        assert.ok(state.paths >= 2 && state.label >= 1, JSON.stringify(state));
      });
      await test('administrative-relation-highlights-every-node-member-once', async () => {
        const expected = await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{createRelation}=await import('./src/editor/relation/commands.js');const p=createProject();p.extent={width:1000,height:800};const owner=addFeature(p,'label_city',[{x:400,y:350}],{name:'主地名'});const centre=addFeature(p,'cafe',[{x:500,y:400}],{name:'行政中心'});const label=addFeature(p,'label_town',[{x:600,y:450}],{name:'副地名'});const boundary=addFeature(p,'boundary_county',[{x:200,y:200},{x:800,y:200},{x:800,y:700},{x:200,y:700}],{name:'边界'});const relation=createRelation(p,{tags:{type:'boundary',boundary:'administrative',admin_level:'6'},name:'多点行政关系',members:[{type:'node',ref:owner.nodes[0],role:'label'},{type:'node',ref:centre.nodes[0],role:'admin_centre'},{type:'node',ref:label.nodes[0],role:''},{type:'node',ref:owner.nodes[0],role:'label'},{type:'way',ref:boundary.id,role:'outer'}],extensions:{administrative:{placeId:owner.id}}});await __ofmpLoadProjectForTest(p);await __ofmpSelectRelationForTest(relation.id);return[owner.nodes[0],centre.nodes[0],label.nodes[0]]})()`,
        );
        await wait();
        const highlighted = await run(
          `Array.from(document.querySelectorAll('#overlay [data-selection-highlight="administrative"] [data-administrative-place-node]')).map(node=>node.dataset.administrativePlaceNode)`,
        );
        assert.deepEqual(new Set(highlighted), new Set(expected));
        assert.equal(highlighted.length, expected.length);
      });

      const ids = await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{createRelation}=await import('./src/editor/relation/commands.js');const p=createProject();p.extent={width:1000,height:800};const water=addFeature(p,'water',[{x:300,y:300},{x:700,y:300},{x:700,y:600},{x:300,y:600}],{name:'测试湖'});const child=createRelation(p,{tags:{type:'multipolygon',natural:'water'},name:'测试湖面',members:[{type:'way',ref:water.id,role:'outer'}]});const parent=createRelation(p,{tags:{type:'route'},name:'父线路',members:[{type:'relation',ref:child.id,role:''}]});await __ofmpLoadProjectForTest(p);window.__auditRelations={water:water.id,child:child.id,parent:parent.id};window.__ofmpSelectRelationForTest(child.id);return window.__auditRelations})()`,
      );
      await wait();
      await test('relation-panel-uses-tabs-without-extra-head-badge', async () => {
        const state = await run(
          `(()=>({labels:[...document.querySelectorAll('#properties > .property-tabs > button[data-tab]')].map(b=>b.textContent),badge:document.querySelector('#properties .property-tab-badge')?.textContent,head:!!document.querySelector('#properties .relation-inspector-head'),actions:document.querySelector('#properties .relation-actions summary')?.textContent,edit:!!document.querySelector('#properties [data-inspector-edit]'),actionLabels:[...document.querySelectorAll('#properties .relation-inspector-actions button')].map(b=>b.textContent),members:document.querySelector('#properties .relation-member-section summary')?.textContent}))()`,
        );
        assert.equal(state.labels[0], '对象', JSON.stringify(state));
        assert.equal(state.badge, '复合面', JSON.stringify(state));
        assert.ok(!state.head, JSON.stringify(state));
        assert.ok(state.actions === '操作' && state.edit, JSON.stringify(state));
        assert.deepEqual(
          state.actionLabels,
          ['绘制孔洞/不相连区', '编辑关系…', '选择成员', '缩放到关系', '删除关系'],
          JSON.stringify(state),
        );
        assert.ok(state.members.startsWith('成员（1'), JSON.stringify(state));
      });
      await test('relation-sections-follow-member-parent-validation-order', async () => {
        const state = await run(
          `(()=>{const pane=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');const member=pane?.querySelector('.relation-member-section');const parent=pane?.querySelector('.relation-parents-section');const validation=pane?.querySelector('.relation-validation-section');return{memberBeforeParent:!!(member&&parent&&(member.compareDocumentPosition(parent)&Node.DOCUMENT_POSITION_FOLLOWING)),parentSummary:parent?.querySelector('summary')?.textContent,addParent:!!pane?.querySelector('[data-inspector-add-parent]'),validationTag:validation?.tagName,validationSummary:validation?.querySelector('summary')?.textContent}})()`,
        );
        assert.ok(state.memberBeforeParent, JSON.stringify(state));
        assert.equal(state.parentSummary, '父对象', JSON.stringify(state));
        assert.ok(state.addParent, JSON.stringify(state));
        assert.equal(state.validationTag, 'DETAILS', JSON.stringify(state));
        assert.ok(state.validationSummary.startsWith('校验'), JSON.stringify(state));
      });
      await test('relation-object-page-has-semantic-and-tag-views', async () => {
        const state = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');const tag=p?.querySelector('.semantic-properties');const locked=[...p?.querySelectorAll('.tag-row.tag-locked input[data-tag-key]')||[]].map(i=>i.value);return{view:tag?.dataset.tagView,switch:[...p?.querySelectorAll('.tag-view-switch button')||[]].map(b=>b.textContent),fields:!!p?.querySelector('.semantic-fields'),locked}})()`,
        );
        assert.equal(state.view, 'semantic', JSON.stringify(state));
        assert.deepEqual(state.switch, ['语义', '标签'], JSON.stringify(state));
        assert.ok(state.fields && state.locked[0] === 'type', JSON.stringify(state));
        await run(
          `(()=>{document.querySelector('#properties .tag-view-switch [data-tag-view="list"]').click()})()`,
        );
        await wait();
        const after = await run(
          `(()=>{const p=document.querySelector('#properties > .property-tab-pane[data-tab="object"]');return{fields:p.querySelector('.semantic-fields').hidden,list:p.querySelector('.tag-list-panel').hidden,rows:[...p.querySelectorAll('.tag-row:not(.tag-locked)')].map(row=>({key:row.querySelector('[data-tag-key]')?.value,value:row.querySelector('[data-tag-value]')?.value}))}})()`,
        );
        assert.ok(after.fields && !after.list, JSON.stringify(after));
        assert.ok(
          after.rows.some((row) => row.key === 'intermittent' && row.value === ''),
          JSON.stringify(after.rows),
        );
      });
      await test('composite-face-switches-area-layer', async () => {
        const before = await run(
          `(()=>document.querySelector('#properties [data-relation-area]')?.value)()`,
        );
        assert.equal(before, 'water');
        await run(
          `(()=>{const s=document.querySelector('#properties [data-relation-area]');s.value='reservoir';s.dispatchEvent(new Event('change',{bubbles:true}))})()`,
        );
        await wait();
        const after = await run(
          `(()=>{const s=document.querySelector('#properties [data-relation-area]');return{value:s?.value,locked:[...document.querySelectorAll('#properties .tag-row.tag-locked input[data-tag-key]')].map(i=>i.value)}})()`,
        );
        assert.equal(after.value, 'reservoir', JSON.stringify(after));
        assert.ok(after.locked.includes('water') && after.locked[0] === 'type', JSON.stringify(after));
      });
      await test('relation-member-rows-are-pilled-lists-with-jumps', async () => {
        const state = await run(
          `(()=>{const row=document.querySelector('#properties .relation-member-list li');const pill=row?.querySelector('.relation-row-pill');return{pill:pill?.textContent,color:pill?.style.getPropertyValue('--relation-color'),background:pill?getComputedStyle(pill).backgroundColor:null,jump:row?.querySelector('button')?.textContent}})()`,
        );
        assert.equal(state.pill, '线', JSON.stringify(state));
        assert.equal(state.color, '#1c7ed6', JSON.stringify(state));
        assert.ok(['transparent', 'rgba(0, 0, 0, 0)'].includes(state.background), JSON.stringify(state));
        assert.equal(state.jump, '>', JSON.stringify(state));
        await run(`(()=>{document.querySelector('#properties .relation-member-list button').click()})()`);
        await wait();
        const after = await tabState();
        assert.equal(after.badge, '线', JSON.stringify(after));
        assert.equal(after.labels[0], '对象', JSON.stringify(after));
      });
      await wait();
      await run(`window.__ofmpSelectRelationForTest(window.__auditRelations.child)`);
      await wait();
      await test('relation-selection-uses-highlight-layer', async () => {
        const state = await run(
          `(()=>{const g=document.querySelector('#overlay [data-selection-highlight="relation"]');return{exists:!!g,ids:[...g?.querySelectorAll('[data-relation-id]')||[]].map(n=>n.dataset.relationId)}})()`,
        );
        assert.ok(state.exists && state.ids.length > 0, JSON.stringify(state));
      });
      await test('closing-relation-dialog-clears-relation-selection-and-inspector', async () => {
        await run(`document.querySelector('#properties [data-inspector-edit]').click()`);
        await wait();
        assert.equal(await run(`document.getElementById('relationsDialog')?.open`), true);
        await run(`document.querySelector('#relationsDialog .dialog-close').click()`);
        await wait();
        const state = await run(
          `(()=>({selected:__ofmpSelectionSummary().selectedRelations.length,highlight:!!document.querySelector('#overlay [data-selection-highlight="relation"]'),badge:document.querySelector('#properties .property-tab-badge')?.textContent||''}))()`,
        );
        assert.equal(state.selected, 0, JSON.stringify(state));
        assert.equal(state.highlight, false, JSON.stringify(state));
        assert.notEqual(state.badge, '复合面', JSON.stringify(state));
        await run(`window.__ofmpSelectRelationForTest(window.__auditRelations.child)`);
        await wait();
      });
      await test('relation-parent-section-is-pilled-list-with-jump', async () => {
        const state = await run(
          `(()=>{const s=document.querySelector('#properties .relation-parents-section');const row=s?.querySelector('.relation-parent-list li');return{summary:s?.querySelector('summary')?.textContent,pill:row?.querySelector('.relation-row-pill')?.textContent,color:row?.querySelector('.relation-row-pill')?.style.getPropertyValue('--relation-color'),name:row?.querySelector('.relation-member-name')?.textContent,jump:row?.querySelector('button')?.textContent}})()`,
        );
        assert.ok(
          state.summary === '父对象' && state.pill === '线路' && state.color === '#d9480f' &&
            state.name === '父线路' && state.jump === '>',
          JSON.stringify(state),
        );
        await run(`(()=>{document.querySelector('#properties .relation-parents-section button').click()})()`);
        await wait();
        const after = await tabState();
        assert.equal(after.badge, '线路', JSON.stringify(after));
      });

      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      const failed = results.filter((item) => !item.pass);
      console.log(JSON.stringify({ output, passed: results.length - failed.length, failed: failed.length }));
      clearTimeout(timer);
      app.exit(failed.length ? 1 : 0);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(2);
    }
  }),
);
require('../../electron/main.cjs');
