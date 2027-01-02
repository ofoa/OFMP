// CPU profile of the station preview solver, the slowest single operation
// measured on a real map (see perf-stages.mjs).
//   ELECTRON_RUN_AS_NODE=1 <path to OFMP.exe> scripts/benchmarks/perf-platform-solver.mjs <map.ofmp> [runs]
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import inspector from 'node:inspector';

globalThis.crypto ??= webcrypto;

const [{ validateProject }, platforms, { pathPose }, { PLATFORM_DEFAULTS }, native] = await Promise.all([
  import('../../src/editor/model/model.js'),
  import('../../src/editor/model/platforms.js'),
  import('../../src/editor/geometry/alignment/turnout.js'),
  import('../../src/editor/geometry/alignment/platform.js'),
  import('../../src/geometry-native/index.mjs'),
]);

const file = process.argv[2];
if (!file) throw new Error('usage: perf-platform-solver.mjs <map.ofmp> [runs]');
const runs = Number(process.argv[3] || 3);

const project = validateProject(JSON.parse(await fs.readFile(file, 'utf8')), { tolerant: true });
const rails = platforms.platformRails(project);
const hosts = rails.filter((rail) => rail.path && rail.path.length > 0);
if (hosts.length < 2) throw new Error('map has no usable station rail pair');
const [first, second] = hosts;
const hit = pathPose(first.path, first.path.length / 2);
const pick = { first, second, hit, side: 1 };
const options = { ...PLATFORM_DEFAULTS.island, length: 240 };

// Warm up once so JIT and lazy module state are not part of the profile.
platforms.previewPlatformPlan(project, pick, options, null, rails);
// nativeStationStats and nativeRailwayStats both expose a `fits` counter, so
// keep the two snapshots separate instead of merging them.
const statsBefore = {
  station: { ...native.nativeStationStats },
  railway: { ...native.nativeRailwayStats },
};

const session = new inspector.Session();
session.connect();
await new Promise((resolve) => session.post('Profiler.enable', resolve));
await new Promise((resolve) => session.post('Profiler.start', resolve));
const times = [];
for (let i = 0; i < runs; i++) {
  const started = performance.now();
  platforms.previewPlatformPlan(project, pick, options, null, rails);
  times.push(+(performance.now() - started).toFixed(1));
}
const { profile } = await new Promise((resolve, reject) =>
  session.post('Profiler.stop', (error, result) => error ? reject(error) : resolve(result)));
session.disconnect();

// Self time per function, matching scripts/benchmarks/summarize-cpu-profile.mjs.
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parentOf = new Map();
for (const node of profile.nodes) for (const child of node.children || []) parentOf.set(child, node.id);
const label = (node) => {
  const frame = node.callFrame;
  const name = frame.functionName || (frame.url.includes('wasm') ? 'wasm' : '(anonymous)');
  return frame.url ? `${name}|${frame.url.split('/').slice(-2).join('/')}:${frame.lineNumber + 1}` : name;
};
const stackOf = (id) => {
  const path = [];
  for (let at = id; at && path.length < 8; at = parentOf.get(at)) path.push(label(byId.get(at)));
  return path;
};
const weights = new Map();
for (let i = 0; i < (profile.samples || []).length; i++)
  weights.set(profile.samples[i], (weights.get(profile.samples[i]) || 0) + (profile.timeDeltas?.[i] || 1000));
const totals = new Map(), stacks = new Map();
for (const [id, micros] of weights) {
  const frame = byId.get(id).callFrame;
  const key = `${frame.functionName}|${frame.url.split('/').slice(-2).join('/')}:${frame.lineNumber + 1}`;
  totals.set(key, (totals.get(key) || 0) + micros / 1000);
  // Attribute native time to the nearest JavaScript caller: the wasm frames
  // themselves carry no names in this build.
  const path = stackOf(id);
  const owner = path.find((entry) => entry.includes('.js:')) || path.at(-1) || '?';
  stacks.set(owner, (stacks.get(owner) || 0) + micros / 1000);
}
const hot = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
  .map(([key, ms]) => ({ where: key, ms: Math.round(ms) }));
const callers = [...stacks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14)
  .map(([where, ms]) => ({ where, ms: Math.round(ms) }));

const statsAfter = {
  station: { ...native.nativeStationStats },
  railway: { ...native.nativeRailwayStats },
};
console.log(JSON.stringify({
  map: file, runs, solverMs: times,
  rails: rails.length, hosts: hosts.length,
  optimizerFitsPerPreview: +((statsAfter.station.fits - statsBefore.station.fits) / runs).toFixed(1),
  optimizerAttemptsPerPreview: +((statsAfter.station.attempts - statsBefore.station.attempts) / runs).toFixed(1),
  narrowingPerPreview: +((statsAfter.station.narrowings - statsBefore.station.narrowings) / runs).toFixed(1),
  railwayFitsPerPreview: +((statsAfter.railway.fits - statsBefore.railway.fits) / runs).toFixed(1),
  optimizerRejected: native.nativeStationStats.rejected || null,
  railwayEvaluationsPerPreview: +((statsAfter.evaluations - statsBefore.evaluations) / runs).toFixed(0),
  profileChars: JSON.stringify(profile).length,
  hot,
  callers,
}, null, 1));
