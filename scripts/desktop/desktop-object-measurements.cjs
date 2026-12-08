const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', 'object-measurements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function check(mobile) {
  const win = new BrowserWindow({
    show: false, width: mobile ? 460 : 1440, height: mobile ? 850 : 940,
    webPreferences: { webSecurity: false, backgroundThrottling: false },
  });
  const wc = win.webContents, js = code => wc.executeJavaScript(code);
  await win.loadFile(path.join(root, 'index.html'), { query: mobile ? { 'android-preview': '1' } : {} });
  await js(`(async () => {
    const { createProject, addFeature } = await import('./src/editor/model/model.js');
    const { setLocale } = await import('./src/editor/ui/i18n.js');
    const p = createProject();
    p.extent = { width: 800, height: 650 };
    p.extensions.display.lodEnabled = false;
    const point = (x, y) => ({ x, y });
    addFeature(p, 'footway', [point(185, 270), point(275, 270), point(365, 270), point(475, 270)], { id: 'walk' });
    addFeature(p, 'park', [point(180, 350), point(320, 350), point(320, 435), point(180, 435)], { id: 'park' });
    addFeature(p, 'label_town', [point(560, 435)], { id: 'unassociated', name: '无边界地名' });
    await __ofmpLoadProjectForTest(p);
    setLocale('zh-CN');
  })()`);

  const input = await createNativeInput(wc);
  const at = (x, y) => js(`(() => {
    const q = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
    return {x:q.x, y:q.y};
  })()`);
  const tap = async ({ x, y }) => {
    await wc.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await wc.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await pause(150);
  };
  const click = mobile ? tap : input.click;
  const button = async (selector, name) => {
    const point = await js(`(() => {
      const elements = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const button = ${name ? `elements.find(el => (el.querySelector('span') || el).textContent.trim() === ${JSON.stringify(name)})` : 'elements[0]'};
      if (!button) throw Error('Missing button ' + ${JSON.stringify(name || selector)});
      button.scrollIntoView({ block: 'nearest' });
      const rect = button.getBoundingClientRect();
      return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    })()`);
    await click(point);
  };
  const values = () => js(`Array.from(document.querySelectorAll('[data-measured-feature]'),
    node => [node.dataset.measuredFeature, node.dataset.measurementKind, node.textContent])`);
  const empty = async () => assert.deepEqual(await values(), []);
  const walk = async () => assert.deepEqual(await values(), [['walk', 'length', '290 m']]);
  const toggle = async () => {
    await input.keyDown('Control');
    await input.key('m');
    await input.keyUp('Control');
    await pause(100);
  };
  const menu = name => button('.popup-menu > button', name);
  const tools = () => button('.menu-bar > button', '工具');
  const more = () => button('#androidSelectionMore');
  const shot = async name => {
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    wc.invalidate();
    await pause(150);
    await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
  };
  try {
    win.showInactive();
    await pause(300);
    if (mobile) {
      await click(await at(320, 270));
      await more();
      await menu('测量对象');
      await walk();
      await more();
      await menu('取消测量对象');
      await empty();
      await more();
      await menu('测量对象');
      await click(await at(540, 340));
      await empty();
      await click(await at(560, 435));
      assert.deepEqual(await js('__ofmpSelectionSummary().selected'), ['unassociated']);
      await more();
      await menu('测量对象');
      assert.match(await js("document.querySelector('#toast').textContent"), /请选择可测量/);
      await empty();
      await click(await at(320, 270));
      await more();
      await menu('测量对象');
      await walk();
    } else {
      await toggle();
      assert.match(await js("document.querySelector('#toast').textContent"), /请选择可测量/);
      await empty();
      await tools();
      const items = await js("Array.from(document.querySelectorAll('.popup-menu > button > span'), e => e.textContent)");
      assert.deepEqual(items.slice(0, 2), ['测量', '测量对象']);
      await input.key('Escape');
      await click(await at(320, 270));
      await toggle();
      await walk();
      await tools();
      await menu('取消测量对象');
      await empty();
      await input.click(await at(320, 270), { button: 'right' });
      await menu('测量对象');
      await walk();
      await input.click(await at(320, 270), { button: 'right' });
      await menu('取消测量对象');
      await empty();
      await click(await at(250, 350));
      assert.deepEqual(await js('__ofmpSelectionSummary().selected'), ['park']);
      await toggle();
      assert.deepEqual(await values(), [['park', 'area', '11900 m²']]);
      await input.drag(await at(158, 326), await at(341, 370));
      assert.deepEqual(await values(), [['park', 'area', '11900 m²'], ['park', 'nodes', '140 m']]);
      await click(await at(540, 340));
      await empty();
      await click(await at(320, 270));
      await input.drag(await at(164, 237), await at(309, 297));
      await toggle();
      assert.deepEqual(await values(), [['walk', 'nodes', '90 m']]);
      await shot('desktop-nodes');
      await click(await at(540, 340));
      await empty();
      assert.deepEqual(await js('__ofmpSelectionSummary().selected'), []);
      await click(await at(320, 270));
      await toggle();
      await walk();
      await toggle();
      await empty();
      await js("import('./src/editor/ui/i18n.js').then(({setLocale}) => setLocale('en'))");
      await button('.menu-bar > button', 'Tools');
      await menu('Measure objects');
      await walk();
      await button('.menu-bar > button', 'Tools');
      await menu('Stop measuring objects');
      await empty();
      await toggle();
      await walk();
    }
    await shot(mobile ? 'mobile' : 'desktop');
  } finally {
    win.destroy();
  }
}

const timeout = setTimeout(() => app.exit(2), 60000);
app.whenReady().then(async () => {
  await fs.mkdir(output, { recursive: true });
  await check(false);
  await check(true);
  console.log('Desktop and Android preview object measurement passed:', output);
  clearTimeout(timeout);
  app.exit(0);
}).catch(error => {
  console.error(error);
  clearTimeout(timeout);
  app.exit(1);
});
