const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', 'measurement-ticks-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 30000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const contents = win.webContents;
  if (!contents.getURL().endsWith('/index.html')) return;
  const run = code => contents.executeJavaScript(code);
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1280, 840);
    contents.focus();
    const input = await createNativeInput(contents);
    await run(`(async () => {
      for (let i = 0; i < 100 && !window.__ofmpLoadProjectForTest; i++)
        await new Promise(resolve => setTimeout(resolve, 50));
      const { createProject } = await import('./src/editor/model/model.js');
      const project = createProject();
      project.extent = { width: 5000, height: 3000 };
      await __ofmpLoadProjectForTest(project);
    })()`);
    const clickAt = async (x, y) => input.click(await run(`(() => {
      const point = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
      return { x: point.x, y: point.y };
    })()`));
    const lines = () => run(`[...document.querySelectorAll('#overlay > [data-measurement]')].map(group => ({
      ticks: group.querySelectorAll('path').length - 2,
      points: group.querySelectorAll('circle').length,
      labels: [...group.querySelectorAll('text')].map(label => label.textContent),
      strokeWidth: Number(group.querySelector('path')?.getAttribute('stroke-width')),
      fontSize: Number(group.querySelector('text')?.getAttribute('font-size')),
      closed: group.querySelector('path')?.getAttribute('d').endsWith('Z'),
    }))`);

    await input.click(await run(`(() => {
      const b = document.getElementById('measureTool').getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    })()`));
    await clickAt(400, 700);
    await clickAt(4200, 700);
    await input.key('Enter');
    const [first] = await lines();
    assert.equal(first.points, 2);
    assert.ok(first.ticks > 0, 'the long first measurement has scale marks');

    await clickAt(400, 1500);
    await clickAt(4200, 1500);
    const preview = await lines();
    assert.equal(preview.length, 2);
    assert.equal(preview[1].points, 2);
    assert.deepEqual(preview[1], first, 'equal-length measurements use the same tick interval, stroke and text sizes');
    await input.key('Enter');
    assert.deepEqual(await lines(), preview, 'finishing retains the ticks and distance of both measurements');
    assert.deepEqual(preview[0], first, 'the first measurement keeps its own ticks');
    assert.match(preview[1].labels.at(-1), / km$/);

    await clickAt(2100, 1550);
    await clickAt(3400, 1550);
    await clickAt(3400, 2250);
    await clickAt(2100, 1550);
    const closed = await lines();
    assert.deepEqual(closed.slice(0, 2), preview);
    assert.equal(closed[2].closed, true);
    assert.ok(closed[2].ticks > 0);
    assert.match(closed[2].labels.at(-1), /m²$/);
    await fs.writeFile(path.join(output, 'measurements.png'), (await contents.capturePage()).toPNG());

    await input.key('Escape');
    await run(`(async () => {
      const { createPlanet } = await import('./src/planet/project.js');
      const project = createPlanet();
      project.extensions.planet.view = 'mercator';
      await __ofmpLoadProjectForTest(project);
    })()`);
    await input.key('m');
    const clickMap = async (x, y) => input.click(await run(`(() => {
      const box = document.getElementById('map').getBoundingClientRect();
      return { x: box.left + box.width * ${x}, y: box.top + box.height * ${y} };
    })()`));
    for (const y of [0.38, 0.62]) {
      await clickMap(0.31, y);
      await clickMap(0.71, y);
      await input.key('Enter');
    }
    const planet = await lines();
    assert.equal(planet.length, 2, 'both measurements render in the projected planet view');
    for (const line of planet) {
      assert.equal(line.points, 2);
      assert.ok(line.ticks > 0);
      assert.match(line.labels.at(-1), / km$/);
    }
    assert.equal(planet[0].strokeWidth, planet[1].strokeWidth);
    assert.equal(planet[0].fontSize, planet[1].fontSize);
    console.log(JSON.stringify({ measurements: closed, planet, output }));
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timer);
    app.exit(1);
  }
}));

require(path.join(process.env.OFMP_PLATFORM_PACKAGE_ROOT || root, 'electron/main.cjs'));
