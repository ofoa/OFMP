// Stage-level timing for a real .ofmp project. Runs without a browser:
//   ELECTRON_RUN_AS_NODE=1 <path to OFMP.exe> scripts/benchmarks/perf-stages.mjs <map.ofmp> [zoom...]
// Every stage runs on the same project and viewport so the numbers can be
// compared directly with the CDP frame measurements in perf-browser.mjs.
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';

globalThis.crypto ??= webcrypto;

const [{ validateProject }, { drawing }, { VectorTileCache }, { sceneWindow }, platforms] = await Promise.all([
  import('../../src/editor/model/model.js'),
  import('../../src/editor/render/render.js'),
  import('../../src/editor/render/tiles.js'),
  import('../../src/editor/render/scene-window.js'),
  import('../../src/editor/model/platforms.js'),
]);

const file = process.argv[2];
if (!file) throw new Error('usage: perf-stages.mjs <map.ofmp> [zoom ...]');
const zooms = process.argv.slice(3).map(Number).filter(Number.isFinite);
if (!zooms.length) zooms.push(14, 16, 18);

const rows = {};
const measure = (name, action) => {
  const started = performance.now();
  const value = action();
  rows[name] = +(performance.now() - started).toFixed(1);
  return value;
};

const text = await fs.readFile(file, 'utf8');
const raw = measure('parse.json', () => JSON.parse(text));
const project = measure('validateProject', () => validateProject(raw, { tolerant: true }));

let nodeRecords = 0, hugeFeatures = 0, platformCount = 0, railCount = 0, referenceChars = 0;
for (const feature of project.features) {
  nodeRecords += (feature.nodes || []).length;
  if ((feature.nodes || []).length > 4096) hugeFeatures++;
  if (feature.extensions?.railwayPlatform) platformCount++;
  if (feature.category && /^rail/.test(feature.category)) railCount++;
}
for (const reference of project.references || [])
  referenceChars += (reference.data || '').length + (reference.svgMarkup || '').length;

const summary = {
  file, bytes: text.length,
  features: project.features.length,
  nodeRecords,
  uniqueNodes: Object.keys(project.nodes).length,
  hugeFeatures, platformCount, railCount,
  references: (project.references || []).length,
  referenceChars,
  extent: project.extent,
};

// Per-edit bookkeeping: invalidateScene() calls this on every geometry edit.
const platformFeatures = project.features.filter((f) => f.extensions?.railwayPlatform?.center?.length);
for (let i = 0; i < 3; i++) measure('syncPlatforms#' + i, () => platforms.syncPlatforms(project));
for (let i = 0; i < 3; i++) {
  measure('platformRails#' + i, () => platforms.platformRails(project));
  measure('platformHostRails#' + i, () => platforms.platformHostRails(project));
}

// What the station tool posts to its worker: the context is structured-cloned
// on every postMessage, so its clone cost is part of the station interaction.
const rails = platforms.platformRails(project);
const contextModule = await import('../../src/editor/ui/railway-platform.js').catch(() => null);
if (contextModule?.planningContext) {
  const context = measure('planningContext', () =>
    contextModule.planningContext(project, rails, platformFeatures));
  measure('structuredClone(context)', () => structuredClone(context));
  measure('structuredClone(dragContext)', () =>
    structuredClone(contextModule.dragPlanningContext(project, rails, platformFeatures)));
  rows['contextChars'] = JSON.stringify(context).length;
}

// A real preview solve for the first station-sized rail pair.
const { pathPose } = await import('../../src/editor/geometry/alignment/turnout.js');
const { PLATFORM_DEFAULTS } = await import('../../src/editor/geometry/alignment/platform.js');
const hosts = rails.filter((rail) => rail.path && rail.path.length > 0);
if (hosts.length >= 2) {
  const [first, second] = hosts;
  for (let i = 0; i < 2; i++) {
    try {
      const hit = pathPose(first.path, first.path.length / 2);
      measure('previewPlatformPlan#' + i, () =>
        platforms.previewPlatformPlan(project, { first, second, hit, side: 1 },
          { ...PLATFORM_DEFAULTS.island, length: 240 }, null, rails));
    } catch (error) {
      rows['previewPlatformPlan.error#' + i] = error.message;
    }
  }
}

// Reference markup is rebuilt whenever the retained <image> cannot be patched.
// The three embedded bitmaps are ~40 MB of base64, so this escape() pass is
// worth timing on its own.
const { referenceMarkup } = await import('../../src/editor/render/reference.js');
for (const reference of (project.references || []).slice(0, 1)) {
  measure('referenceMarkup', () => referenceMarkup({ ...reference, opacity: 1 }, reference.data).length);
}

// Render stages at each zoom, centred on the map so every level sees content.
const centre = project.extent
  ? { x: project.extent.width / 2, y: project.extent.height / 2 }
  : { x: 0, y: 0 };
const zoomRows = {};
for (const zoom of zooms) {
  const scale = 2 ** zoom / 156543.033928;
  const view = { x: centre.x - 350 / scale, y: centre.y - 200 / scale, w: 700 / scale, h: 400 / scale };
  const cache = new VectorTileCache();
  const options = {
    scale, layoutScale: scale, viewport: sceneWindow(view, null, 0), cache, revision: 1,
    references: false, labels: true, background: false,
  };
  const coldStart = performance.now();
  const coldMarkup = drawing(project, options);
  const coldMs = +(performance.now() - coldStart).toFixed(1);
  const warmStart = performance.now();
  drawing(project, options);
  const warmMs = +(performance.now() - warmStart).toFixed(1);

  // One edited node, then the ordinary edit render path.
  const edited = project.features.find((f) => f.geometry === 'line' && f.nodes.length > 1 && f.nodes.length < 4096);
  let editedMs = null;
  if (edited) {
    const id = edited.nodes[0], before = project.nodes[id].x;
    project.nodes[id].x = before + 0.01;
    cache.markSourceDirty(project, 2, [edited.id], [id]);
    const started = performance.now();
    drawing(project, { ...options, revision: 2 });
    editedMs = +(performance.now() - started).toFixed(1);
    project.nodes[id].x = before;
  }

  // One wheel notch: the layout cache key contains the exact scale.
  const notchScale = 2 ** (zoom + 0.25) / 156543.033928;
  const notchStart = performance.now();
  drawing(project, { ...options, scale: notchScale, layoutScale: notchScale, revision: 2 });
  const zoomNotchMs = +(performance.now() - notchStart).toFixed(1);

  zoomRows['z' + zoom] = {
    coldMs, warmMs, editedMs, zoomNotchMs,
    markupBytes: coldMarkup.length, cacheStats: cache.stats,
  };
}

console.log(JSON.stringify({ summary, stages: rows, zooms: zoomRows }, null, 1));
