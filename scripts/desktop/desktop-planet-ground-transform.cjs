const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', 'planet-ground-transform-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, run = code => wc.executeJavaScript(code);
  const input = await createNativeInput(wc);
  const wait = (ms = 160) => new Promise(resolve => setTimeout(resolve, ms));
  const until = async condition => {
    for (let i = 0; i < 100; i++) {
      if (await run(condition)) return;
      await wait(80);
    }
    throw Error('Timeout: ' + condition);
  };
  const elementPoint = selector => run(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) throw Error('Missing element: ' + ${JSON.stringify(selector)});
    const r = e.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  const click = async selector => input.click(await elementPoint(selector));
  const fill = async (selector, value) => {
    await click(selector);
    await input.keyDown('Control');
    await input.key('a');
    await input.keyUp('Control');
    await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
  };
  const point = (longitude, latitude) => run(`(() => {
    const {project, planet} = window.transformTest;
    const p = project(${longitude}, ${latitude}, planet);
    const r = document.querySelector('.planet-raster-canvas').getBoundingClientRect();
    const v = document.querySelector('.planet-globe').__planetViewportProbe();
    return {x:r.left+(p.x-v.x)*r.width/v.w,y:r.top+(p.y-v.y)*r.height/v.h};
  })()`);
  const record = () => run('window.transformTest.p.extensions.planetAtlas.references.raster');
  const field = (panel, name) => `#${panel} [name="${name}"]`;
  const capture = async name => {
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await wait(160);
    const pixels = (await wc.capturePage()).toPNG();
    await fs.writeFile(path.join(output, name + '.png'), pixels);
    return pixels;
  };
  const errors = [];
  wc.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 1000);
    wc.focus();
    await run(`(async () => {
      const {createPlanet} = await import('./src/planet/project.js');
      const {projectCoordinate: project} = await import('./src/planet/coordinates.js');
      const {archivePlanetEdits} = await import('./src/planet/atlas.js');
      const {addFeature} = await import('./src/editor/model/model.js');
      const p = createPlanet(), planet = p.extensions.planet;
      p.extensions.display.lodEnabled = false;
      const a = project(-3,65,planet), b = project(3,62,planet);
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 24;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#e508d7'; ctx.fillRect(0,0,24,24);
      p.references.push({id:'raster',name:'Transform fixture',data:canvas.toDataURL(),opacity:1,
        x:a.x,y:a.y,width:b.x-a.x,height:b.y-a.y});
      const c = project(-3,2.8,planet), d = project(-1,1.2,planet);
      p.references.push({id:'local-raster',name:'Local transform fixture',data:canvas.toDataURL(),opacity:1,
        x:c.x,y:c.y,width:d.x-c.x,height:d.y-c.y});
      const line = addFeature(p,'rail',[project(-4,2,planet),project(4,2,planet)]);
      archivePlanetEdits(p);
      p.extensions.planetAtlas.references.raster.geographicCutouts =
        [{west:-2.75,east:-1.25,south:62.25,north:63.25}];
      planet.view = 'mercator'; planet.longitude = 0; planet.latitude = 62; planet.zoom = 5;
      const center = project(0,63,planet);
      planet.viewport = { x:center.x-3250000, y:center.y-2100000, w:6500000, h:4200000, projection:'mercator' };
      window.transformTest = {p,planet,project,line:line.id};
      await window.__ofmpLoadProjectForTest(p);
    })()`);
    await until("document.querySelector('.planet-raster-canvas')?.width > 0");
    const initialView = await run("document.querySelector('.planet-globe').__planetViewportProbe().x");
    await input.keyDown('Control');
    await input.key('b');
    await input.keyUp('Control');
    const blank = await point(-12, 64), blankEnd = { x: blank.x + 50, y: blank.y + 12 };
    await input.move(blank);
    await input.down(blank);
    await input.move(blankEnd, 1);
    await wait(160);
    const boxDuringPan = await run(`!!document.querySelector('#overlay [fill="#3c857222"]')`);
    await input.up(blankEnd);
    assert.equal(boxDuringPan, false, 'dragging blank space in overview must not start object box selection');
    await until(`document.querySelector('.planet-globe').__planetViewportProbe().x !== ${initialView}`);
    await wait(500);
    await input.click(await point(0, 63.5));
    await until("document.querySelectorAll('[data-reference-handle]').length === 9");
    assert.equal(await run("document.getElementById('freeTransformTool').disabled"), false);
    assert.equal(await run("document.querySelector('.inspector').hidden"), true);
    await input.keyDown('Control');
    await input.key('f');
    await input.keyUp('Control');
    await until("!!document.querySelector('#referenceTransform')");
    const assertFrame = async () => {
      const actual = await run(`(() => {
        const f = document.querySelector('.planet-reference-frame');
        const line = f.querySelector('[data-reference-outline]');
        const r = f.getBoundingClientRect(), g = document.querySelector('.planet-raster-canvas').getBoundingClientRect();
        const corners = [0, 16, 32, 48].map(i => {
          const points = [...line.getAttribute('d').matchAll(/[ML]([-\\d.e+]+) ([-\\d.e+]+)/g)];
          return {x:r.left+Number(points[i][1]),y:r.top+Number(points[i][2])};
        });
        const handles = [...f.querySelectorAll('[data-reference-handle]')].map(el => {
          const r = el.getBoundingClientRect();
          return {x:r.x+r.width/2,y:r.y+r.height/2};
        });
        return {corners,handles,sameViewport:['left','top','width','height'].every(k=>Math.abs(r[k]-g[k])<1)};
      })()`);
      const mesh = (await record()).geographicMesh;
      const expected = await Promise.all([0, 16, 288, 272].map(i => point(mesh[i][0] / 1e8, mesh[i][1] / 1e8)));
      const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
      assert.ok(actual.sameViewport);
      actual.corners.forEach((q, i) => assert.ok(distance(q, expected[i]) < 1, JSON.stringify({q, expected: expected[i]})));
      assert.equal(actual.handles.length, 9);
      assert.ok(actual.handles.every((h, i) => actual.handles.slice(i + 1).every(other => distance(h, other) > 6)));
    };
    await assertFrame();
    const initial = await record();
    await fill(field('referenceTransform', 'dLat'), -5);
    const move = await run(`Object.fromEntries(Array.from(document.querySelectorAll('#referenceTransform input')).map(i=>[i.name,i.valueAsNumber]))`);
    assert.equal(Object.keys(move).length, 6);
    assert.ok(move.dy < -550000 && move.dy > -565000, JSON.stringify(move));
    await capture('move-fields');
    await click('#referenceTransform button[type="submit"]');
    const south = await record();
    assert.ok(south.geoBounds.north < initial.geoBounds.north - 4.8);
    assert.ok(south.geoBounds.east - south.geoBounds.west < initial.geoBounds.east - initial.geoBounds.west);
    assert.equal(south.groundTransformed, true);
    assert.equal(south.groundSourceMasks.length, 1);
    assert.deepEqual(south.groundSourceMasks[0].bounds, initial.geographicCutouts);
    const maskPixels = await run(`(async () => {
      const THREE = await import('./assets/vendor/three/three.module.js');
      const {GeographicRasterScene} = await import('./src/planet/raster-renderer.js');
      const {groundFrame, groundTransform} = await import('./src/planet/ground-transform.js');
      const {p,planet,project} = window.transformTest;
      const ref = p.extensions.planetAtlas.references.raster, source = ref.groundSourceMasks[0].mesh;
      const geo = ([x,y]) => ({longitude:x/1e8,latitude:y/1e8});
      const transform = groundTransform(groundFrame(geo(source[144]),planet),planet,
        {destination:geo(ref.geographicMesh[144])});
      const renderer = new THREE.WebGLRenderer({alpha:true,preserveDrawingBuffer:true});
      renderer.setClearColor(0,0);
      renderer.setSize(256,256);
      const scene = new GeographicRasterScene(renderer);
      await scene.setLayers([{id:ref.id,reference:ref}],planet);
      const a = project(ref.geoBounds.west,ref.geoBounds.north,planet);
      const b = project(ref.geoBounds.east,ref.geoBounds.south,planet);
      const view = {x:a.x,y:a.y,w:b.x-a.x,h:b.y-a.y};
      scene.updateFlat(view,planet);
      renderer.clear();
      scene.render();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = ctx.canvas.height = 256;
      ctx.drawImage(renderer.domElement,0,0);
      const sample = (longitude,latitude) => {
        const g = transform({longitude,latitude}), q = project(g.longitude,g.latitude,planet);
        return [...ctx.getImageData(256*(q.x-view.x)/view.w,256*(q.y-view.y)/view.h,1,1).data];
      };
      const cut = sample(-2,62.75), opaque = sample(1,62.75);
      scene.dispose();
      renderer.dispose();
      return {cut,opaque};
    })()`);
    assert.equal(maskPixels.cut[3], 0, JSON.stringify(maskPixels));
    assert.ok(maskPixels.opaque[0] > 200 && maskPixels.opaque[3] > 245, JSON.stringify(maskPixels));
    await click('#referenceTransform [data-transform-mode="scale"]');
    await fill(field('referenceTransform', 'scaleX'), 80);
    await click('#referenceTransform button[type="submit"]');
    const scaled = await record();
    assert.ok(scaled.geoBounds.east - scaled.geoBounds.west < south.geoBounds.east - south.geoBounds.west);
    await click('#referenceTransform [data-transform-mode="move"]');
    await fill(field('referenceTransform', 'longitude'), 1.25);
    assert.ok(await run(`document.querySelector('${field('referenceTransform', 'dx')}').valueAsNumber > 50000`));
    await click('#referenceTransform button[type="submit"]');
    assert.equal((await record()).geographicMesh[144][0], 125000000);
    await click('#referenceTransform [data-transform-mode="shear"]');
    await fill(field('referenceTransform', 'shearX'), 12);
    await click('#referenceTransform button[type="submit"]');
    assert.notDeepEqual((await record()).geographicMesh, scaled.geographicMesh);
    const midpoint = (await record()).geographicMesh[144];
    const start = await point(midpoint[0] / 1e8, midpoint[1] / 1e8);
    const imageBeforeDrag = await record();
    const north = await point(midpoint[0] / 1e8 + 0.5, midpoint[1] / 1e8 + 2);
    await input.drag(start, north, { steps: 16, settle: 260 });
    const imageAfterDrag = await record();
    assert.ok(imageAfterDrag.geographicMesh[144][0] > midpoint[0]);
    assert.ok(imageAfterDrag.geographicMesh[144][1] > midpoint[1]);
    assert.ok(imageAfterDrag.geoBounds.east - imageAfterDrag.geoBounds.west >
      imageBeforeDrag.geoBounds.east - imageBeforeDrag.geoBounds.west);
    const rotate = await run(`(() => {
      const group = document.querySelector('[data-reference-handle="rotate"]');
      const r = group.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    await input.drag(rotate, { x: rotate.x + 30, y: rotate.y + 10 }, { steps: 8 });
    assert.notDeepEqual((await record()).geographicMesh, imageAfterDrag.geographicMesh);
    await assertFrame();
    await input.click(await point(-12, 64));
    await until("!document.body.classList.contains('planet-reference-editing')");
    const unselected = (await record()).geographicMesh[144];
    const unselectedStart = await point(unselected[0] / 1e8, unselected[1] / 1e8);
    const unselectedEnd = { x: unselectedStart.x + 35, y: unselectedStart.y - 21 };
    await input.drag(unselectedStart, unselectedEnd, { steps: 8 });
    await until("__ofmpSelectionSummary().referenceSelection === 'raster'");
    assert.equal(await run("document.querySelector('.inspector').hidden"), true);
    const dragged = (await record()).geographicMesh[144];
    const draggedPixel = await point(dragged[0] / 1e8, dragged[1] / 1e8);
    assert.ok(Math.hypot(draggedPixel.x - unselectedEnd.x, draggedPixel.y - unselectedEnd.y) < 3,
      JSON.stringify({ draggedPixel, unselectedEnd }));
    await assertFrame();
    const mercator = await capture('mercator');
    const lock = '[data-planet-reference="raster"] [data-action="lock"]';
    await click(lock);
    await until("!document.querySelector('.planet-reference-frame [data-reference-handle]')");
    const lockedBefore = await record(), lockedCenter = lockedBefore.geographicMesh[144];
    const lockedPoint = await point(lockedCenter[0] / 1e8, lockedCenter[1] / 1e8);
    await input.drag(lockedPoint, { x: lockedPoint.x - 24, y: lockedPoint.y + 16 }, { steps: 6 });
    assert.deepEqual(await record(), lockedBefore, 'dragging a locked raster must leave its mesh and source intact');
    await click(lock);
    await input.click(await point(lockedCenter[0] / 1e8, lockedCenter[1] / 1e8));
    await until("document.querySelectorAll('.planet-reference-frame [data-reference-handle]').length === 9");
    await selectPlanetProjection(run, 'globe');
    await until(`!document.querySelector('.planet-globe').hidden &&
      !!document.querySelector('.planet-globe svg [data-reference-handle]')`);
    const globe = await capture('globe');
    assert.ok(!globe.equals(mercator), 'the globe screenshot must capture the active globe');
    const globeHandle = await elementPoint('.planet-globe svg [data-reference-handle="s"]');
    const beforeGlobeResize = await record();
    await input.drag(globeHandle, { x: globeHandle.x, y: globeHandle.y + 15 }, { steps: 6 });
    const globeResized = await record();
    assert.notDeepEqual(globeResized.geographicMesh, beforeGlobeResize.geographicMesh);
    assert.deepEqual(globeResized.groundSourceMasks, beforeGlobeResize.groundSourceMasks);
    await selectPlanetProjection(run, 'last-map');
    const mapCenter = await elementPoint('#map');
    for (let i = 0; i < 24; i++) {
      const corner = await point(5, 0);
      const bounds = await run("document.getElementById('map').getBoundingClientRect().toJSON()");
      if (corner.y < bounds.bottom - 70 && corner.x < bounds.right - 30) break;
      await input.wheel(mapCenter, 100);
    }
    await click('[data-planet="edit"]');
    const editA = await point(-5, 4), editB = await point(5, 0);
    const mapBounds = await run("document.getElementById('map').getBoundingClientRect().toJSON()");
    for (const q of [editA, editB])
      assert.ok(q.x > mapBounds.left && q.x < mapBounds.right && q.y > mapBounds.top && q.y < mapBounds.bottom,
        JSON.stringify({ q, mapBounds }));
    await input.click(editA);
    await input.click(editB);
    await input.key('Enter');
    await until(`!document.querySelector('[data-planet="save-edit"]').hidden`);
    const featurePoint = await run(`(() => {
      const f = document.querySelector('.planet-globe').__planetEditProbe().features[0], [a,b] = f.points;
      const q = new DOMPoint((a.x+b.x)/2,(a.y+b.y)/2).matrixTransform(document.getElementById('map').getScreenCTM());
      return {x:q.x,y:q.y};
    })()`);
    await input.click(featurePoint);
    await click('#freeTransformTool');
    const local = () => run("document.querySelector('.planet-globe').__planetEditProbe().features[0].points");
    const before = await local();
    await fill(field('objectTransform', 'dy'), 2000);
    assert.ok(await run(`document.querySelector('${field('objectTransform', 'dLat')}').valueAsNumber > 0`));
    await click('#objectTransform button[type="submit"]');
    const after = await local();
    assert.ok(after[0].y < before[0].y - 2000);
    await click('#objectTransform [data-transform-mode="shear"]');
    await fill(field('objectTransform', 'shearY'), 12);
    await click('#objectTransform button[type="submit"]');
    assert.notEqual((await local())[0].y, after[0].y);
    const eastHandle = '#overlay [data-reference-selection="free-transform"] [data-reference-handle="e"]';
    let frameHandle = await elementPoint(eastHandle);
    const handleViewport = await run("document.getElementById('viewport').getBoundingClientRect().toJSON()");
    if (frameHandle.x > handleViewport.right - 48) {
      const start = await elementPoint('#viewport');
      const dx = handleViewport.right - 72 - frameHandle.x;
      await input.drag(start, { x: start.x + dx, y: start.y }, { button: 'middle', steps: 10 });
      frameHandle = await elementPoint(eastHandle);
    }
    assert.ok(frameHandle.x > handleViewport.left && frameHandle.x + 28 < handleViewport.right,
      'east handle and drag destination are inside the map');
    const beforeFreeDrag = await local();
    await input.drag(frameHandle, { x: frameHandle.x + 28, y: frameHandle.y }, { steps: 6 });
    assert.ok((await local())[1].x > beforeFreeDrag[1].x, 'the east handle must resize the selected railway');
    const frameCenter = await elementPoint('#overlay [data-reference-selection="free-transform"] [data-reference-outline]');
    const paintedRail = async () => run(`(() => {
      const id = document.querySelector('.planet-globe').__planetEditProbe().features[0].id;
      const elements = [...document.querySelectorAll('#scene [data-id]')]
        .filter(el => el.dataset.id === id && getComputedStyle(el).visibility === 'visible');
      return elements.map(el => el.getBoundingClientRect().left).sort((a, b) => a - b)[0];
    })()`);
    const beforeMove = await paintedRail();
    await input.move(frameCenter);
    await input.down(frameCenter);
    const destination = { x: frameCenter.x + 35, y: frameCenter.y + 12 };
    await input.move(destination, 1);
    await wait(180);
    const duringMove = await paintedRail();
    await input.up(destination);
    assert.ok(duringMove - beforeMove > 25, JSON.stringify({ duringMove, beforeMove }));
    await input.key('Escape');
    await input.click(await run(`(() => {
      const p = window.transformTest, origin = document.querySelector('.planet-globe').__planetEditProbe().origin;
      const q = p.project(-2,1.5,origin.planet);
      const pixel = new DOMPoint(q.x-origin.box.x,q.y-origin.box.y)
        .matrixTransform(document.getElementById('map').getScreenCTM());
      return {x:pixel.x,y:pixel.y};
    })()`));
    await click('#freeTransformTool');
    await until("!!document.querySelector('#referenceTransform')");
    await click('#referenceTransform [data-transform-mode="rotate"]');
    await fill(field('referenceTransform', 'rotation'), 20);
    await click('#referenceTransform button[type="submit"]');
    await until("!!document.querySelector('#referenceScene [id^=projected-ref-]')");
    const original = await run('window.transformTest.p.extensions.planetAtlas.references["local-raster"]');
    await click('[data-planet="save-edit"]');
    await until(`document.querySelector('[data-planet="save-edit"]').hidden`);
    const written = await run(`(() => {
      const atlas = window.transformTest.p.extensions.planetAtlas;
      return { references: atlas.references, order: atlas.referenceOrder };
    })()`);
    assert.notDeepEqual(written.references['local-raster'], original);
    const copies = Object.values(written.references).filter(r=>r.id !== 'local-raster' && r.name === original.name);
    assert.equal(copies.length, 0);
    const copy = written.references['local-raster'];
    assert.equal(copy.sourceReferenceId, copy.id);
    assert.ok(copy.groundTransformed && copy.geographicMesh.length === 289);
    assert.ok(written.order.includes('local-raster'));
    assert.deepEqual(errors.filter(e => /THREE.WebGLProgram|OFMP edit failed/i.test(e)), []);
    console.log(JSON.stringify({ output, linkedMove: move, before, after }));
    app.exit(0);
  } catch (error) {
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
    console.error(output, error, errors);
    app.exit(1);
  } finally { clearTimeout(timer); }
}));
require(path.join(root, 'electron/main.cjs'));
