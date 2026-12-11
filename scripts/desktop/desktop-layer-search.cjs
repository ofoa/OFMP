const projectRoot = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, '.desktop-test', `layer-search-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const input = await createNativeInput(wc);
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(`(async()=>{try{return await (${code})}catch(e){return {__testError:e.stack}}})()`).then((value) => {
    if (value?.__testError) throw Error(value.__testError);
    return value;
  });
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:p.x,y:p.y}})()`);
  const insertText = async (text) => { await wc.debugger.sendCommand('Input.insertText', { text }); await wait(); };
  const load = async () => {
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:350};addFeature(p,'street',[{x:60,y:150},{x:540,y:150}]);addFeature(p,'label_country',[{x:150,y:80}],{name:'国家'});addFeature(p,'footway',[{x:60,y:220},{x:540,y:220}]);p.references.push({id:'search-image',name:'街区底图.png',data:document.createElement('canvas').toDataURL(),x:10,y:10,width:40,height:40,opacity:1});const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'search.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(500);
    const select = await run(`(()=>{const e=document.querySelector('[data-tool="select"]');const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(select);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1280, 820); wc.focus(); await wait(300);
    await load();

    const mapContent = await run(`(() => {
      const tabs = document.querySelector('#layerTabs');
      const list = document.querySelector('#layerList');
      const tab = group => tabs.querySelector('[data-layer-tab="' + group + '"]');
      const allIsDefault = tab('__all__').getAttribute('aria-pressed') === 'true';
      tab('路网').click();
      const roads = list.querySelectorAll('[data-category]').length;
      const imageInRoads = !!list.querySelector('[data-reference-layer]');
      const favorites = !!list.querySelector('[data-action="favorite"]');
      const standaloneExpand = !!list.querySelector('[data-expand]');
      tab('__all__').click();
      const roadExpand = () => list.querySelector('[data-expand="路网"]');
      const roadRows = () => list.querySelectorAll('[data-layer-group="路网"] [data-category]');
      const collapsedCount = roadRows().length;
      const imageInAll = !!list.querySelector('[data-reference-layer]');
      roadExpand().click();
      const expandedCount = roadRows().length;
      const favorite = () => list.querySelector('[data-layer-group="路网"] [data-action="favorite"][aria-pressed="false"]');
      const chosen = favorite().closest('[data-category]').dataset.category;
      favorite().click();
      const chosenRow = () => list.querySelector('[data-category="' + chosen + '"]');
      roadExpand().click();
      const pinned = chosenRow()?.querySelector('[data-action="favorite"]').getAttribute('aria-pressed') === 'true';
      chosenRow().querySelector('[data-action="favorite"]').click();
      const unpinned = !chosenRow();
      tab('图片').click();
      const contentWidth = Math.ceil(Math.max(...[...tabs.querySelectorAll('button span')].map(
        span => span.getBoundingClientRect().width)) + 27);
      return {
        width: tabs.getBoundingClientRect().width,
        contentWidth,
        counts: tabs.querySelectorAll('em').length,
        all: !!tab('__all__'),
        allIsDefault,
        relations: !!tab('关系'),
        roads,
        imageInRoads,
        favorites,
        standaloneExpand,
        collapsedCount,
        expandedCount,
        imageInAll,
        pinned,
        unpinned,
        imageId: list.querySelector('[data-reference-layer]')?.dataset.referenceLayer,
        section: list.querySelector('.layer-section')?.dataset.layerGroup,
        sections: list.querySelectorAll('.layer-section').length,
      };
    })()`);
    assert.ok(mapContent.roads > 20, 'the roads category includes layers formerly hidden under More');
    const { width, contentWidth, collapsedCount, expandedCount, ...sidebarContent } = mapContent;
    assert.ok(Math.abs(width - contentWidth) < 2, JSON.stringify({ width, contentWidth }));
    assert.ok(collapsedCount < expandedCount && expandedCount === mapContent.roads);
    assert.deepEqual({ ...sidebarContent, roads: undefined }, {
      counts: 0, all: true, allIsDefault: true, relations: false, roads: undefined,
      imageInRoads: false, favorites: true, standaloneExpand: false, imageInAll: true, pinned: true, unpinned: true,
      imageId: 'search-image', section: '图片', sections: 1,
    });
    await run("import('./src/editor/ui/i18n.js').then(({setLocale})=>setLocale('en'))");
    await wait();
    assert.ok(await run(`document.querySelector('#layerTabs').getBoundingClientRect().width > ${width}`),
      'the English labels require a wider category column');
    await run("import('./src/editor/ui/i18n.js').then(({setLocale})=>setLocale('zh-CN'))");
    await wait();
    const sidebarBounds = await run(`(() => {
      const { x, y, width, height } = document.querySelector('.layers').getBoundingClientRect();
      return { x: Math.ceil(x), y: Math.ceil(y), width: Math.floor(width) - 1, height: Math.floor(height) - 1 };
    })()`);
    await wait();
    await fs.writeFile(path.join(output, 'image-category.png'), (await wc.capturePage(sidebarBounds)).toPNG());
    await run("document.querySelector('[data-layer-tab=\"__all__\"]').click()");
    await wait();
    await fs.writeFile(path.join(output, 'all-categories.png'), (await wc.capturePage(sidebarBounds)).toPNG());
    assert.equal(await run(`(() => {
      document.querySelector('[data-layer-domain="line"]').click();
      const tabs = document.querySelector('#layerTabs');
      const result = tabs.querySelector('[data-layer-tab="路网"]') &&
        !tabs.querySelector('[data-layer-tab="建筑"]');
      document.querySelector('[data-layer-clear]').click();
      tabs.querySelector('[data-layer-tab="路网"]').click();
      return !!result;
    })()`), true, 'line filter hides area-only categories');
    await wait();
    await fs.writeFile(path.join(output, 'road-category.png'), (await wc.capturePage(sidebarBounds)).toPNG());

    const order = () => run("[...document.querySelectorAll('#layerList .layer[data-category]')].map(row => row.dataset.category)");
    const layerPoint = (id, fraction) => run(`(() => {
      const r = document.querySelector('#layerList [data-category="${id}"] .layer-name').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height * ${fraction} };
    })()`);
    const first = await order();
    const expected = [...first];
    expected.splice(expected.indexOf('motorway'), 1);
    expected.splice(expected.indexOf('primary') + 1, 0, 'motorway');
    await input.drag(await layerPoint('motorway', .5), await layerPoint('primary', .85), { steps: 12 });
    assert.deepEqual(await order(), expected, 'dragging a layer name uses the same within-category insertion order');
    await run("document.querySelector('[data-layer-tab=\"__all__\"]').click()");
    await wait();
    await input.drag(await layerPoint('motorway', .5), await layerPoint('trunk', .15), { steps: 12 });
    await run("document.querySelector('[data-layer-tab=\"路网\"]').click()");
    await wait();
    assert.deepEqual(await order(), first, 'dragging in All updates the same category order');

    const sidebar = await run(`(()=>{const e=document.getElementById('layerSearch');const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(sidebar); await insertText('guo');
    assert.ok(await run(`document.querySelector('[data-category="label_country"]')`), 'sidebar pinyin search should show 国家');
    await input.key('Escape');

    await input.click(await at(300, 150));
    await input.key('Alt');
    assert.equal(await run(`document.querySelector('.layer-picker')?.classList.contains('layer-picker')`), true, 'Alt opens layer picker');
    await input.key(' ');
    assert.equal(await run(`document.querySelector('.layer-search-overlay')?.hidden`), false, 'Space opens top search');
    assert.equal(await run(`document.querySelector('.layer-search-overlay input')===document.activeElement`), true, 'search input receives focus');
    const searchLayout = await run(`(()=>{const overlay=document.querySelector('.layer-search-overlay');const viewport=document.getElementById('viewport');const o=overlay.getBoundingClientRect();const v=viewport.getBoundingClientRect();const bg=getComputedStyle(overlay).backgroundColor;return {overlay:{x:o.x,y:o.y,right:o.right,bottom:o.bottom,width:o.width,height:o.height},viewport:{x:v.x,y:v.y,right:v.right,bottom:v.bottom,width:v.width,height:v.height},centerDelta:Math.abs((o.left+o.right)/2-(v.left+v.right)/2),background:bg}})()`);
    assert.ok(searchLayout.overlay.y >= searchLayout.viewport.y - 1 && searchLayout.overlay.bottom <= searchLayout.viewport.bottom + 1, `search overlay should be inside viewport: ${JSON.stringify(searchLayout)}`);
    assert.ok(searchLayout.centerDelta < 2, `search overlay should be centered in viewport: ${JSON.stringify(searchLayout)}`);
    const bgChannels = searchLayout.background.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)?.slice(1).map(Number) || [];
    assert.ok(bgChannels.length === 3 && Math.max(...bgChannels) - Math.min(...bgChannels) <= 16, `search overlay should use neutral gray glass: ${JSON.stringify(searchLayout)}`);
    await insertText('renxingdao');
    const rows = await run(`[...document.querySelectorAll('.layer-picker .picker-row')].map(e=>e.textContent)`);
    assert.ok(rows.some((text) => text.includes('人行道')), `picker filtered by pinyin: ${JSON.stringify(rows)}`);
    await input.key('Escape');
    assert.equal(await run(`document.querySelector('.layer-search-overlay')?.hidden`), true, 'Escape closes search first');
    assert.equal(await run(`!!document.querySelector('.layer-picker')`), true, 'Escape leaves picker open');
    await input.key(' ');
    await insertText('renxingdao');
    const viewportRect = await run(`(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return {x:Math.max(0,r.x-40),y:Math.max(0,r.y-20),width:Math.min(innerWidth-r.x+40,Math.min(innerWidth,1020)),height:Math.min(180,innerHeight-r.y+20)}})()`);
    const overlayCrop = await wc.capturePage(viewportRect);
    await fs.writeFile(path.join(output, 'layer-search-overlay.png'), overlayCrop.toPNG());
    await input.key('Enter');
    await wait(220);
    const debug = await run(`window.__ofmpInputDebug()`);
    const selected = debug.featureNodes.filter((feature) => debug.selected.includes(feature.id)).map((feature) => feature.category);
    assert.ok(selected.includes('footway'), `confirmed layer should be footway: ${JSON.stringify({ selected, debug })}`);

    // The canvas remains the positioning context at narrow widths too.
    win.setSize(760, 700);
    await wait(220);
    await input.key(' ');
    const narrowLayout = await run(`(()=>{const overlay=document.querySelector('.layer-search-overlay');const viewport=document.getElementById('viewport');const o=overlay.getBoundingClientRect();const v=viewport.getBoundingClientRect();return {inside:o.left>=v.left-1&&o.right<=v.right+1&&o.top>=v.top-1&&o.bottom<=v.bottom+1,centerDelta:Math.abs((o.left+o.right)/2-(v.left+v.right)/2),width:o.width,viewportWidth:v.width}})()`);
    assert.ok(narrowLayout.inside && narrowLayout.centerDelta < 2, `narrow search overlay should remain inside and centered: ${JSON.stringify(narrowLayout)}`);
    await fs.writeFile(path.join(output, 'layer-search-overlay-narrow.png'), (await wc.capturePage({ x: 0, y: 0, width: 760, height: 220 })).toPNG());
    await input.key('Escape');

    console.log('LAYER_SEARCH_PASS', JSON.stringify({ output, rows }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('LAYER_SEARCH_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
