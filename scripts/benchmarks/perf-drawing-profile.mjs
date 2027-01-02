// CPU profile of one scene build (drawing) after a zoom-band change, which is
// the frame that stalls while zooming out.
//   ELECTRON_RUN_AS_NODE=1 <OFMP.exe> scripts/benchmarks/perf-drawing-profile.mjs <map.ofmp> [zoom] [runs]
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import inspector from 'node:inspector';

globalThis.crypto ??= webcrypto;
const root = '../../src/';
const [{ validateProject }, { drawing }, { VectorTileCache }, { sceneWindow }] = await Promise.all([
  import(root + 'editor/model/model.js'),
  import(root + 'editor/render/render.js'),
  import(root + 'editor/render/tiles.js'),
  import(root + 'editor/render/scene-window.js'),
]);

const file = process.argv[2];
if (!file) throw new Error('usage: perf-drawing-profile.mjs <map.ofmp> [zoom] [runs]');
const zoom = Number(process.argv[3] || 14);
const runs = Number(process.argv[4] || 3);

const project = validateProject(JSON.parse(await fs.readFile(file, 'utf8')), { tolerant: true });
const centre = project.extent
  ? { x: project.extent.width / 2, y: project.extent.height / 2 } : { x: 0, y: 0 };
const scaleAt = (z) => 2 ** z / 156543.033928;
const options = (z, revision, cache) => {
  const scale = scaleAt(z);
  return {
    scale, layoutScale: scale, revision, cache, references: false, labels: true, background: false,
    viewport: sceneWindow({ x: centre.x - 350 / scale, y: centre.y - 200 / scale, w: 700 / scale, h: 400 / scale }, null, 0),
  };
};

// Warm up one band so module caches and JIT are not part of the profile.
const warm = new VectorTileCache();
drawing(project, options(zoom, 1, warm));

const session = new inspector.Session();
session.connect();
await new Promise((resolve) => session.post('Profiler.enable', resolve));
await new Promise((resolve) => session.post('Profiler.start', resolve));
const times = [];
for (let i = 0; i < runs; i++) {
  // A new cache per run keeps the measurement on the cold path a zoom-band
  // change takes, while the band itself differs by half a zoom level.
  const cache = new VectorTileCache();
  const started = performance.now();
  drawing(project, options(zoom + 0.5 * (i % 2), i + 1, cache));
  times.push(+(performance.now() - started).toFixed(1));
}
const { profile } = await new Promise((resolve, reject) =>
  session.post('Profiler.stop', (error, result) => error ? reject(error) : resolve(result)));
session.disconnect();

const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parentOf = new Map();
for (const node of profile.nodes) for (const child of node.children || []) parentOf.set(child, node.id);
const label = (node) => {
  const frame = node.callFrame;
  const name = frame.functionName || (frame.url.includes('wasm') ? 'wasm' : '(anonymous)');
  return frame.url ? `${name}|${frame.url.split('/').slice(-2).join('/')}:${frame.lineNumber + 1}` : name;
};
const weights = new Map();
for (let i = 0; i < (profile.samples || []).length; i++)
  weights.set(profile.samples[i], (weights.get(profile.samples[i]) || 0) + (profile.timeDeltas?.[i] || 1000));
const totals = new Map();
for (const [id, micros] of weights) {
  const key = label(byId.get(id));
  totals.set(key, (totals.get(key) || 0) + micros / 1000);
}
const hot = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18)
  .map(([where, ms]) => ({ where, ms: Math.round(ms) }));
console.log(JSON.stringify({ map: file, zoom, runs, drawingMs: times, hot }, null, 1));
