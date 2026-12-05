import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { transformAsync } from '@babel/core';
import presetEnv from '@babel/preset-env';
import postcss from 'postcss';
import presetCSS from 'postcss-preset-env';

const require = createRequire(import.meta.url);
const assets = path.resolve(process.argv[2]);
const output = path.join(assets, 'assets/android-legacy');
const css = postcss([presetCSS({
  browsers: 'Chrome 66',
  stage: false,
  features: {
    'is-pseudo-class': { preserve: true },
    'not-pseudo-class': true,
    'logical-properties-and-values': true,
  },
})]);

async function write(relative, content) {
  const file = path.join(output, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

async function transformTree(relative) {
  const entries = await readdir(path.join(assets, relative), { withFileTypes: true });
  for (const entry of entries) {
    const file = relative + '/' + entry.name;
    if (entry.isDirectory()) {
      if (file !== 'assets/android-legacy' && file !== 'src/name_generator/data') await transformTree(file);
    } else if (/\.(?:m?js|css)$/.test(file)) {
      const original = await readFile(path.join(assets, file), 'utf8');
      if (file.endsWith('.css')) {
        const result = await css.process(original, { from: file, to: file, map: false });
        await write(file, result.css);
        continue;
      }
      // The name generator installs its API on window through ordinary script tags.
      const classic = ['src/android-host.js', 'src/startup-screen.js'].includes(file) ||
        /^src\/name_generator\/js\/(random|scorer|generator|latin-generator)\.js$/.test(file);
      const result = await transformAsync(original, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceType: classic ? 'script' : 'module',
        comments: false,
        compact: true,
        presets: [[presetEnv, {
          targets: { chrome: '66' },
          modules: classic ? false : 'systemjs',
        }]],
      });
      await write(file, result.code);
    }
  }
}

await mkdir(output, { recursive: true });
await transformTree('src');
await transformTree('assets');
const loader = require.resolve('systemjs/dist/system.min.js');
const polyfills = require.resolve('core-js-bundle/minified.js');
await cp(loader, path.join(output, 'system.js'));
await cp(path.resolve(path.dirname(loader), '../LICENSE'), path.join(output, 'SYSTEMJS-LICENSE'));
await cp(polyfills, path.join(output, 'polyfills.js'));
await cp(path.join(path.dirname(polyfills), 'LICENSE'), path.join(output, 'CORE-JS-LICENSE'));
for (const script of ['runtime', 'start', 'worker']) {
  await cp(new URL(`../../android/legacy-${script}.js`, import.meta.url), path.join(output, `${script}.js`));
}

const html = await readFile(path.join(assets, 'index.html'), 'utf8');
const entry = '<script type="module" src="src/app.js"></script>';
if (!html.includes(entry)) throw new Error('The Android editor entry script could not be found');
await write('index.html', html.replace(entry, [
  '<script src="/assets/android-legacy/polyfills.js"></script>',
  '<script src="/assets/android-legacy/system.js"></script>',
  '<script src="/assets/android-legacy/runtime.js"></script>',
  '<script src="/assets/android-legacy/start.js"></script>',
].join('\n    ')));
console.log('Prepared the compatibility assets for older Android WebViews.');
