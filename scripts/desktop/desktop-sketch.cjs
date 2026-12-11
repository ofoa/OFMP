const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const mobile = process.argv.includes('--mobile');
const out = path.join(root, '.desktop-test', mobile ? 'sketch-mobile' : 'sketch-tool');
const savedFile = path.join(out, 'sketch.ofmp');
const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
app.setPath('userData', path.join(out, 'profile'));

app.whenReady().then(async () => {
  await fs.mkdir(out, { recursive: true });
  const win = new BrowserWindow({ width: mobile ? 470 : 1450, height: mobile ? 840 : 950, show: false,
    webPreferences: { backgroundThrottling: false, webSecurity: false } });
  const wc = win.webContents;
  wc.on('console-message', message => {
    if (message.level === 'error') console.error(message.message);
  });
  const js = async code => {
    const value = await wc.executeJavaScript(`(async()=>{try{return await (${code})}catch(e){return {error:e.stack}}})()`);
    if (value?.error) throw Error(value.error);
    return value;
  };
  wc.session.on('will-download', (_, item) => item.setSavePath(savedFile));
  await win.loadFile(path.join(root, 'index.html'), { query: mobile ? { 'android-preview': '1' } : {} });
  for (let i = 0; i < 50 && !await js('typeof __ofmpLoadProjectForTest === "function"'); i++) await wait();
  await js(`(async () => {
    const { createProject, addFeature } = await import('./src/editor/model/model.js');
    const p = createProject();
    p.extent = { width: 660, height: 510 };
    addFeature(p, 'water', [{x:110,y:310},{x:400,y:310},{x:400,y:450},{x:110,y:450}]);
    p.extensions.display.lodEnabled = false;
    await __ofmpLoadProjectForTest(p);
  })()`);
  win.showInactive();
  await wait(300);
  const input = await createNativeInput(wc);
  const bounds = selector => js(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw Error('Missing ' + ${JSON.stringify(selector)});
    element.scrollIntoView({block:'nearest'});
    const r = element.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  const click = async selector => input.click(await bounds(selector));
  const menuItem = label => js(`(() => {
    const item = [...document.querySelectorAll('.popup-menu button')]
      .find(button => button.querySelector('span')?.textContent === ${JSON.stringify(label)});
    if (!item || item.disabled) throw Error('Unavailable menu item '+${JSON.stringify(label)});
    const r = item.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  const at = (x, y) => js(`(() => {
    const p = new DOMPoint(${x},${y}).matrixTransform(document.querySelector('#map').getScreenCTM());
    return {x:p.x,y:p.y};
  })()`);
  const shortcut = async key => {
    await input.keyDown('Control');
    await input.key(key);
    await input.keyUp('Control');
    await wait();
  };
  const layer = async (id, search) => {
    await click('#layerSearch');
    await shortcut('a');
    await wc.debugger.sendCommand('Input.insertText', { text: search });
    await wait(170);
    await click(`[data-category="${id}"] .layer-name`);
  };
  const stroke = async (coords) => {
    const [first, ...rest] = await Promise.all(coords.map(p => at(...p)));
    await input.move(first);
    await input.down(first);
    for (const point of rest) await input.move(point, 1);
    await input.up(rest.at(-1));
    await wait();
  };
  const features = () => js('__ofmpInputDebug().featureNodes');
  const shot = async name => fs.writeFile(path.join(out, name + '.png'), (await wc.capturePage()).toPNG());
  const pixel = async (x, y) => {
    const point = await at(x, y);
    return js(`(() => {const c=document.querySelector('#sketchCanvas'),r=c.getBoundingClientRect();
      return [...c.getContext('2d').getImageData((${point.x}-r.x)*c.width/r.width,(${point.y}-r.y)*c.height/r.height,1,1).data]})()`);
  };

  const assertInk = async (x, y, opacity = 70) => {
    const rgba = await pixel(x, y);
    assert.ok(Math.abs(rgba[3] - opacity * 2.55) <= 1 && rgba.slice(0, 3).every(value => Math.abs(value - 56) <= 1),
      'Unexpected sketch ink: ' + rgba);
  };
  const hasInk = async (x, y) => (await pixel(x, y))[3] >= 170;
  const hasRedPreview = () => js(`(() => {
    const c = document.getElementById('sketchCanvas');
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i] >= 210 && pixels[i+1] < 55 && pixels[i+2] < 80 && pixels[i+3] >= 225) return true;
    return false;
  })()`);
  const sketchMenu = async (label, x = 290, y = 285) => {
    await input.click(await at(x, y), { button: 'right' });
    await input.click(await menuItem(label));
  };

  if (mobile) {
    const touch = async (points) => {
      for (const [i, { x, y }] of points.entries()) {
        await wc.debugger.sendCommand('Input.dispatchTouchEvent', {
          type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }],
        });
        await wait(32);
      }
      await wc.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await wait();
    };
    const tap = click;
    await tap('#sketchTool');
    assert.equal(await js("document.querySelector('#sketchOptions').hidden"), false);
    await wait(240);
    await shot('mobile-sketch');
    assert.equal(await js("!!document.querySelector('#sketchMobileSettings, #androidProperties[open]')"), false);
    assert.ok(await js("!!document.querySelector('#androidSketchOptions #sketchBrushSize') && !document.querySelector('#androidSketchOptions select')"));
    const initialDot = await js("getComputedStyle(document.getElementById('sketchBrushSize')).getPropertyValue('--sketch-brush-diameter')");
    await tap('#sketchBrushSize');
    await touch([await bounds('#sketchBrushRange')]);
    assert.ok(await js("document.getElementById('sketchBrushNumber').valueAsNumber > 9"));
    assert.ok(parseFloat(await js("getComputedStyle(document.getElementById('sketchBrushSize')).getPropertyValue('--sketch-brush-diameter')")) > parseFloat(initialDot));
    const smallBrush = await js(`(() => {
      const slider = document.querySelector('#sketchBrushRange');
      const r = slider.getBoundingClientRect();
      return {x:r.left + 7.5 + (r.width - 15) * 8 / 103, y:r.top + r.height / 2};
    })()`);
    await touch([smallBrush]);
    const brushSize = await js("document.getElementById('sketchBrushNumber').valueAsNumber");
    assert.ok(brushSize >= 3 && brushSize <= 14, 'Brush size after touch: ' + brushSize);
    await shot('mobile-brush-slider');
    await touch(await Promise.all([[218,154],[309,154],[310,230],[220,230],[218,154]].map(p => at(...p))));
    assert.equal(await hasInk(265, 154), true, 'Sketch outline receives touch after using the size slider');
    assert.equal(await js("!!document.getElementById('sketchBrushSizePopup')"), false);
    await tap('[data-sketch=generate]');
    await wait(220);
    assert.equal(await js("document.querySelector('[data-sketch].active')?.dataset.sketch"), 'generate');
    assert.notEqual(await js("document.querySelector('[data-sketch=generate] svg').innerHTML"),
      await js("document.querySelector('#sketchAreaConfirm svg').innerHTML"));
    const promptVisible = () => js("!document.querySelector('.sketch-generate-confirm').hidden");
    assert.equal(await promptVisible(), false);
    await touch(await Promise.all([[260, 192], [285, 192]].map(p => at(...p))));
    assert.equal(await promptVisible(), false, 'Dragging through the region is not a tap');
    await touch([await at(265, 192)]);
    assert.equal((await features()).length, 1, 'The first tap previews without creating an object');
    assert.equal(await promptVisible(), true);
    assert.ok(await hasRedPreview());
    await input.move(await bounds('#sketchAreaCancel'));
    await wait();
    assert.ok(await hasRedPreview(), 'Moving from the map to the toolbar keeps the contour pinned');
    await shot('mobile-generate-confirmation');
    await tap('#sketchGenerateSettings');
    assert.ok(await js("document.getElementById('sketchAdvancedSettings').open"));
    await input.key('Escape');
    assert.equal(await promptVisible(), true, 'Closing advanced settings preserves the pending area');
    await tap('#sketchAreaCancel');
    assert.equal(await promptVisible(), false);
    assert.equal(await hasRedPreview(), false);
    assert.equal((await features()).length, 1);
    await touch([await at(265, 192)]);
    await tap('#sketchAreaConfirm');
    const produced = (await features()).find(f => f.category !== 'water');
    assert.ok(produced, await js("document.getElementById('toast').textContent"));
    assert.deepEqual(produced.points[0], produced.points.at(-1));
    assert.equal(await promptVisible(), false);
    assert.equal(await hasRedPreview(), false);
    assert.equal(await js("document.querySelector('[data-sketch].active')?.dataset.sketch"), 'generate');
    await tap('[data-sketch=selection]');
    await touch(await Promise.all([[225,143],[238,154],[257,168]].map(p => at(...p))));
    await touch(await Promise.all([[240,154],[240,189],[240,260]].map(p => at(...p))));
    assert.equal((await pixel(240, 154))[3], 0);
    assert.equal(await hasInk(240, 260), true);
    assert.ok(await js("!!document.querySelector('#androidSketchOptions #sketch-selectionOperation')"));
    const selectionBar = '#sketchOptions > .android-selection-bar';
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('${selectionBar} > div:not([hidden]) > button'), b => b.id)`),
      ['androidSketchCopy','androidSketchCut','androidSketchDelete','androidSketchPaste','androidSketchMore']);
    assert.equal(await js("document.querySelector('#androidSketchCopy').disabled"), false);
    await shot('mobile-selection');
    await tap('#androidSketchCopy');
    assert.equal(await js("document.querySelector('#androidSketchPaste').disabled"), false);
    await tap('#androidSketchDelete');
    assert.equal(await hasInk(240, 260), false);
    await tap('#androidSketchMore');
    await input.click(await menuItem('粘贴到原位置'));
    assert.equal(await hasInk(240, 260), true);
    await tap('[data-sketch=pencil]');
    assert.equal(await js(`!!document.querySelector('${selectionBar}:not([hidden])')`), false);
    for (const [width, height] of [[320, 740], [360, 780], [760, 480]]) {
      win.setContentSize(width, height);
      await wait(260);
      for (const mode of ['eraser', 'fill', 'selection', 'generate', 'pencil']) {
        await tap(`[data-sketch=${mode}]`);
        const layout = await js(`(() => {
          const bar = document.getElementById('sketchOptions');
          const frame = bar.getBoundingClientRect();
          const controls = [...bar.querySelectorAll('[data-sketch], #androidSketchOptions :is(button,input,select)')]
            .filter(control => control.getClientRects().length);
          return {width: innerWidth, mode: bar.querySelector('[data-sketch].active')?.dataset.sketch,
            overflow: controls.some(control => {
              const r = control.getBoundingClientRect();
              return r.left < frame.left - 1 || r.right > frame.right + 1 || r.top < frame.top - 1 || r.bottom > frame.bottom + 1;
            }), height: frame.height,
            labels: [...bar.querySelectorAll('#androidSketchOptions label > span, .sketch-output-layer')]
              .filter(el => el.getClientRects().length).length};
        })()`);
        assert.equal(layout.mode, mode, JSON.stringify(layout));
        assert.ok(!layout.overflow && layout.height <= 55 && layout.labels === 0, JSON.stringify(layout));
        if (mode === 'generate') {
          assert.equal(await js("!!document.querySelector('#androidSketchOptions #sketchAutoSimplifyTolerance')"), false);
          await tap('#sketchGenerateSettings');
          assert.ok(await js("document.getElementById('sketchAdvancedSettings').open"));
          await tap('#sketchAutoSimplify');
          assert.ok(await js("document.getElementById('sketchAutoSimplifyTolerance').disabled"));
          await tap('#sketchAutoSimplify');
          assert.ok(await js("!document.getElementById('sketchAutoSimplifyTolerance').disabled"));
          if (width === 320) await shot('mobile-generate-advanced');
          await input.key('Escape');
          assert.equal(await js("document.getElementById('sketchAdvancedSettings').open"), false);
        } else {
          assert.equal(await js("!!document.getElementById('sketchGenerateSettings')"), false);
        }
        const ratio = await js(`(() => {
          const bar = document.getElementById('sketchOptions');
          const widthOf = name => bar.querySelector('[data-sketch="' + name + '"]').getBoundingClientRect().width;
          return widthOf('generate') / widthOf('pencil');
        })()`);
        assert.ok(Math.abs(ratio - 1.5) < 0.02, ratio);
        if (width === 320) await shot(`mobile-narrow-${mode}`);
      }
    }
    assert.match(await js("document.querySelector('[data-sketch=exit] svg').innerHTML"), /m7 10 5 5 5-5/);
    await tap('[data-sketch=exit]');
    assert.equal(await js("document.querySelector('#sketchOptions').hidden"), true);
    console.log('Mobile layout: touch stroke, generation, selection drag and clipboard controls passed');
    return app.exit(0);
  }

  await layer('rail', '干线铁路');
  await wc.insertCSS('.canvas-bar button { transition: none !important; }');
  const toolbarStyle = (bar, control) => js(`(() => {
    const b = getComputedStyle(document.querySelector(${JSON.stringify(bar)}));
    const c = getComputedStyle(document.querySelector(${JSON.stringify(control)}));
    return { layout: [b.minHeight,b.padding,b.gap,b.borderBottomWidth,c.height,c.padding,c.borderRadius],
      surface: b.backgroundColor };
  })()`);
  await click('#engineeringTool');
  assert.equal(await js("document.querySelector('#engineeringOptions').hidden"), false);
  const engineering = await toolbarStyle('#engineeringOptions', '[data-engineering-guide=line]');
  const activeButtonStyle = selector => js(`(() => {
    const b = document.querySelector(${JSON.stringify(selector)}), c = getComputedStyle(b);
    return [b.classList.contains('active'), c.color, c.backgroundColor, c.borderColor, c.borderRadius];
  })()`);
  await input.move(await at(300, 320));
  await wait(250);
  const engineeringButton = await activeButtonStyle('#engineeringTool');
  await shot('engineering-toolbar');
  await click('#engineeringCancel');
  await layer('park', '绿地');
  await shortcut('d');
  await input.move(await at(300, 320));
  await wait(250);
  assert.equal(await js("document.querySelector('#sketchOptions').hidden"), false);
  const sketch = await toolbarStyle('#sketchOptions', '[data-sketch=pencil]');
  assert.deepEqual(sketch.layout, engineering.layout);
  assert.notEqual(sketch.surface, engineering.surface);
  assert.equal(engineeringButton[0], true);
  assert.deepEqual((await activeButtonStyle('#sketchTool')).slice(0, 4), [true, 'rgb(240, 240, 240)', 'rgb(65, 65, 65)', 'rgb(119, 119, 119)']);
  assert.equal(await js("document.querySelector('[data-tool=select]').classList.contains('active')"), false);
  assert.equal(await js("getComputedStyle(document.querySelector('#map')).opacity"), '0.5');
  assert.equal(await js("document.querySelector('[data-tab=sketch][role=tab]').getAttribute('aria-selected')"), 'true');
  assert.equal(await js("!!document.querySelector('#properties .sketch-editor select')"), false);
  await click('#sketchBrushSize');
  await input.key('Home');
  assert.equal(await js("document.getElementById('sketchBrushNumber').valueAsNumber"), 1);
  for (let i = 0; i < 8; i++) await input.key('ArrowRight');
  assert.equal(await js("document.getElementById('sketchBrushNumber').valueAsNumber"), 9);
  await click('#sketchBrushNumber');
  await shortcut('a');
  await wc.debugger.sendCommand('Input.insertText', { text: '157' });
  assert.equal(await js("document.querySelector('#sketchBrushSize output').value"), '157');
  await shortcut('a');
  await wc.debugger.sendCommand('Input.insertText', { text: '9' });
  await input.key('Enter');
  assert.equal(await js("!!document.getElementById('sketchBrushSizePopup')"), false);
  assert.equal(await js("document.querySelector('#sketchBrushSize output').value"), '9');
  await stroke([[130,145],[210,114],[277,144],[275,222],[206,252],[132,222],[130,145]]);
  await stroke([[323,151],[383,153],[396,216],[335,225],[323,151]]);
  await input.key('F3');
  await input.click(await at(201, 180));
  await input.key('Enter');
  assert.equal(await js("document.querySelector('#sketch-precision').getAttribute('aria-valuetext')"), '10');
  await input.move(await at(201, 180));
  await wait();
  await assertInk(201, 180);
  const previewImage = () => js("document.querySelector('#sketchCanvas').toDataURL()");
  const defaultPreview = await previewImage();
  await click('#sketch-precision');
  await input.key('Home');
  await input.key('PageUp');
  await input.key('PageUp');
  await input.key('PageUp');
  await input.move(await at(201, 180));
  await wait();
  const precision = Number(await js("document.querySelector('#sketch-precision').getAttribute('aria-valuetext')"));
  assert.ok(precision > 0 && precision !== 10);
  assert.notEqual(await previewImage(), defaultPreview);
  await assertInk(201, 180);
  await shot('generate-preview');
  await input.click(await at(201, 180));
  const firstPark = (await features()).find(f => f.category === 'park');
  assert.ok(firstPark);
  const matchesStroke = await js(`(() => {
    const canvas = document.querySelector('#sketchCanvas'), ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect(), matrix = document.querySelector('#map').getScreenCTM();
    return ${JSON.stringify(firstPark.points)}.every(({x,y}) => {
      const p = new DOMPoint(x,y).matrixTransform(matrix);
      const px = (p.x - rect.x) * canvas.width / rect.width, py = (p.y - rect.y) * canvas.height / rect.height;
      const pixels = ctx.getImageData(Math.round(px)-2, Math.round(py)-2, 5, 5).data;
      return pixels.some((red, i) => i % 4 === 0 && red >= 210 && pixels[i+1] < 55 && pixels[i+2] < 80 && pixels[i+3] >= 225);
    });
  })()`);
  assert.equal(matchesStroke, true, 'Each generated node is on the red closed preview');
  await input.click(await at(356, 190));
  assert.equal((await features()).filter(f => f.category === 'park').length, 2);
  assert.equal(await js("document.querySelector('#sketchOptions').hidden"), false);

  assert.equal(await js("!!document.querySelector('#sketchOutputLock')"), false);
  await layer('label_suburb', '城区');
  assert.match(await js("document.querySelector('.sketch-editor').innerText"), /请选择线图层或面图层/);
  await input.key('F1');
  await stroke([[413,140],[485,140],[490,211]]);
  assert.equal((await pixel(450, 140))[3], 0);
  assert.match(await js("document.getElementById('toast').textContent"), /请选择线图层或面图层/);
  await input.key('F3');
  await input.click(await at(450, 140));
  assert.equal((await pixel(450, 140))[3], 0);
  await layer('rail', '干线铁路');
  assert.match(await js("document.querySelector('.sketch-editor').innerText"), /干线铁路/);
  await input.key('F1');
  await stroke([[413,140],[485,140],[490,211],[420,222],[413,140]]);
  await input.key('Enter');
  await input.click(await at(458, 176));
  const line = (await features()).find(f => f.category === 'rail');
  assert.ok(line);
  assert.deepEqual(line.points[0], line.points.at(-1));
  await input.key('Escape');
  assert.equal(await js("document.querySelector('#sketchOptions').hidden"), true);
  assert.equal(await js("document.querySelector('[data-tool=select]').classList.contains('active')"), true);
  const download = new Promise(resolve => wc.session.once('will-download', (_, item) => item.once('done', resolve)));
  await shortcut('s');
  await download;
  const saved = JSON.parse(await fs.readFile(savedFile, 'utf8'));
  assert.equal(saved.schemaVersion, 5);
  assert.ok(saved.extensions.sketchBitmaps.park.rows.length);
  assert.ok(saved.extensions.sketchBitmaps.rail.rows.length);
  assert.equal(saved.extensions.sketchBitmaps.label_suburb, undefined);
  await js(`__ofmpLoadProjectForTest(${JSON.stringify(saved)})`);
  await layer('park', '绿地');
  await shortcut('d');
  await assertInk(201, 180);
  await input.key('F4');
  assert.equal(await js("document.querySelector('[data-sketch=selection]').getAttribute('aria-pressed')"), 'true');
  await stroke([[160,153],[240,209]]);
  assert.equal(await js("!!document.querySelector('#properties [data-sketch-action]')"), false);
  assert.ok((await pixel(201, 180))[3] > 179, 'Selection overlay is drawn over the ink');
  await input.key('Delete');
  await input.click(await at(106, 100));
  assert.equal((await pixel(201, 180))[3], 0);
  await input.key('F2');
  assert.equal(await js("document.querySelector('#sketchBrushSize output').value"), '15');
  const localErase = await js("document.querySelector('#sketchEraseScope svg').outerHTML");
  await click('#sketchEraseScope');
  assert.equal(await js("document.getElementById('sketchEraseScope').getAttribute('aria-pressed')"), 'true');
  assert.notEqual(await js("document.querySelector('#sketchEraseScope svg').outerHTML"), localErase);
  await input.click(await at(323, 151));
  assert.equal((await pixel(323, 151))[3], 0);
  await shortcut('z');
  assert.equal(await js("document.querySelector('#sketchOptions').hidden"), false);
  await assertInk(323, 151);
  // Test the actual pointer capture and keyboard paths against the saved bitmap.
  await js(`__ofmpLoadProjectForTest(${JSON.stringify(saved)})`);
  await layer('park', '绿地');
  await shortcut('d');
  await input.key('F4');
  await stroke([[160,153],[240,209]]);
  await input.drag(await at(335,146), await at(375,162), { steps: 4, modifiers: ['shift'] });
  await input.keyDown('Alt');
  await input.drag(await at(155,148), await at(180,214), { steps: 4 });
  await input.keyUp('Alt');
  assert.equal(await js("!!document.querySelector('.layer-picker')"), false);
  await input.drag(await at(200,180), await at(290,285), { steps: 5 });
  assert.equal((await pixel(200, 180))[3], 0);
  assert.equal(await hasInk(290, 285), true);
  assert.equal(await hasInk(170, 180), true, 'Subtracted pixels stay behind');
  assert.equal((await pixel(355, 152))[3], 0);
  assert.equal(await hasInk(445, 257), true, 'Added region moves with the selection');
  await shortcut('z');
  assert.ok((await pixel(290, 285))[3] < 170);
  assert.equal(await hasInk(200, 180), true);
  await input.keyDown('Shift');
  await shortcut('z');
  await input.keyUp('Shift');
  assert.equal(await hasInk(290, 285), true);
  await shortcut('x');
  assert.ok((await pixel(290, 285))[3] < 170, 'Cut leaves only the selection overlay');
  await layer('rail', '干线铁路');
  await sketchMenu('粘贴到原位置');
  assert.equal(await hasInk(290, 285), true);
  assert.equal(await hasInk(445, 257), true);
  await sketchMenu('水平翻转');
  assert.equal(await hasInk(445, 285), true);
  assert.ok((await pixel(290, 285))[3] < 170);
  await sketchMenu('水平翻转');
  assert.equal(await hasInk(290, 285), true);
  await input.click(await at(290, 285), { button: 'right' });
  assert.match(await js("document.querySelector('.popup-menu').innerText"), /粘贴到原位置/);
  await input.key('Escape');
  await input.move(await at(290, 285));
  await shortcut('c');
  await input.move(await at(547, 300));
  await shortcut('v');
  assert.equal(await hasInk(470, 300), true);
  await layer('park', '绿地');
  assert.equal((await pixel(290, 285))[3], 0);
  assert.equal(await hasInk(170, 180), true);
  assert.equal((await features()).length, saved.features.length, 'Bitmap actions do not edit vector objects');
  await shortcut(',');
  await click('#projectSettings .form-tabs button:nth-child(3)');
  assert.equal(await js("document.querySelector('#sketchOpacity').valueAsNumber"), 70);
  await click('#sketchOpacity');
  await shortcut('a');
  await wc.debugger.sendCommand('Input.insertText', { text: '35' });
  await click('#projectSettings .dialog-close');
  await wait();
  if (await js("document.querySelector('#sketchOptions').hidden")) await shortcut('d');
  await assertInk(170, 180, 35);
  const finalDownload = new Promise(resolve => wc.session.once('will-download', (_, item) => item.once('done', resolve)));
  await shortcut('s');
  await finalDownload;
  const reopened = JSON.parse(await fs.readFile(savedFile, 'utf8'));
  assert.equal(reopened.extensions.display.sketchOpacity, 35);
  const contains = (layerId, x, y) => {
    const layer = reopened.extensions.sketchBitmaps[layerId];
    const row = layer.rows.find(row => row[0] === Math.floor((y - layer.y) / layer.pixelSize));
    const cell = Math.floor((x - layer.x) / layer.pixelSize);
    return !!row?.some((start, i) => i % 2 === 1 && start <= cell && cell < row[i + 1]);
  };
  assert.equal(contains('park', 290, 285), false);
  assert.equal(contains('rail', 290, 285), true);
  assert.equal(contains('rail', 470, 300), true);
  console.log(JSON.stringify({ features: (await features()).length, savedFile, preview: path.join(out, 'generate-preview.png') }));
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });

setTimeout(() => app.exit(2), 45000).unref();
