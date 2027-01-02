// Frame-level measurement of the packaged app through the DevTools protocol.
//   ELECTRON_RUN_AS_NODE=1 <path to OFMP.exe> scripts/benchmarks/perf-browser.mjs <map.ofmp>
// Environment: OFMP_EXE (default D:\Apps\OFMP\OFMP.exe), OFMP_CDP_PORT (default 9333).
// The app is started with an isolated --user-data-dir so it does not fight the
// running editor for the single-instance lock.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const map = process.argv[2];
if (!map) throw new Error('usage: perf-browser.mjs <map.ofmp>');
const exe = process.env.OFMP_EXE || 'D:\\Apps\\OFMP\\OFMP.exe';
const port = Number(process.env.OFMP_CDP_PORT || 9333);
const profile = path.join(os.tmpdir(), 'ofmp-perf-profile');
fs.rmSync(profile, { recursive: true, force: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const endpoint = async (route) => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`).catch(() => null);
  return response?.ok ? response.json() : null;
};

// This script usually runs inside ELECTRON_RUN_AS_NODE; the child must not inherit
// it or the packaged app would start as plain node instead of opening a window.
const childEnvironment = { ...process.env };
delete childEnvironment.ELECTRON_RUN_AS_NODE;

const child = spawn(exe, [map, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`],
  { stdio: 'ignore', detached: false, env: childEnvironment });

let target = null;
for (let attempt = 0; attempt < 120 && !target; attempt++) {
  await sleep(500);
  const list = await endpoint('/json/list');
  target = list?.find((item) => item.type === 'page' && /index\.html/i.test(item.url));
}
if (!target) { child.kill(); throw new Error('editor page did not expose a DevTools target'); }

const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let serial = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(Error(JSON.stringify(message.error))) : resolve(message.result);
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++serial;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'evaluate failed');
  return result.result.value;
};

await send('Runtime.enable');
await send('Performance.enable');
process.stderr.write('[perf] editor target attached\n');
let projectReady = false;
for (let attempt = 0; attempt < 120; attempt++) {
  const ready = await evaluate(`typeof window.__ofmpPerformanceSummary==='function' &&
    (window.__ofmpPerformanceSummary().features||0)>0`).catch(() => false);
  if (ready) { projectReady = true; break; }
  if (attempt % 10 === 9) process.stderr.write(`[perf] waiting for project (${attempt + 1}s)\n`);
  await sleep(1000);
}
if (!projectReady) { socket.close(); child.kill(); throw new Error('project did not open in the editor'); }
process.stderr.write('[perf] project open\n');
if (process.env.OFMP_HIDE_REFERENCE === '1')
  await evaluate(`document.getElementById('referenceScene').style.display='none'`);
if (process.env.OFMP_HIDE_SCENE === '1')
  await evaluate(`document.getElementById('scene').style.display='none'`);
const summary = await evaluate('window.__ofmpPerformanceSummary()');

const metrics = async () => Object.fromEntries(
  (await send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
const sceneStats = () => evaluate(`(()=>{
  const scene=document.getElementById('scene'), ref=document.getElementById('referenceScene');
  return {
    sceneNodes: scene.querySelectorAll('*').length,
    scenePaths: scene.querySelectorAll('path').length,
    sceneLabels: scene.querySelectorAll('[data-label]').length,
    sceneBytes: scene.innerHTML.length,
    referenceChildren: ref.querySelectorAll('*').length,
    referenceBytes: ref.innerHTML.length,
    mapTransform: document.getElementById('mapCamera').getAttribute('transform')||'',
  };
})()`);
const startSampling = () => evaluate(`(()=>{
  window.__ofmpPerfFrames=[]; window.__ofmpPerfOn=true;
  const loop=(t)=>{ if(!window.__ofmpPerfOn) return; window.__ofmpPerfFrames.push(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop); return true;
})()`);
const stopSampling = () => evaluate(`(()=>{
  window.__ofmpPerfOn=false;
  const f=window.__ofmpPerfFrames||[];
  const d=[]; for(let i=1;i<f.length;i++) d.push(+(f[i]-f[i-1]).toFixed(1));
  if(!d.length) return {frames:0};
  const sorted=[...d].sort((a,b)=>a-b);
  return {
    frames:d.length,
    p50:sorted[Math.floor(sorted.length*.5)],
    p95:sorted[Math.floor(sorted.length*.95)],
    max:sorted.at(-1),
    over33:d.filter(x=>x>33).length,
    over50:d.filter(x=>x>50).length,
    mean:+(d.reduce((a,b)=>a+b,0)/d.length).toFixed(1),
  };
})()`);

// Count reference-layer DOM rebuilds. A full innerHTML replacement makes Chromium
// decode the embedded bitmaps again, which is the difference between a patched
// attribute and a 100+ ms frame.
await evaluate(`(()=>{
  window.__ofmpRefStats={rebuilds:0,attribute:0,nodes:0};
  const scene=document.getElementById('referenceScene');
  new MutationObserver((records)=>{
    for(const record of records){
      if(record.type==='attributes') window.__ofmpRefStats.attribute++;
      else { window.__ofmpRefStats.nodes+=record.addedNodes.length;
             if(record.addedNodes.length>1) window.__ofmpRefStats.rebuilds++; }
    }
  }).observe(scene,{childList:true,attributes:true,subtree:true});
  return true;
})()`);
const refStats = () => evaluate('window.__ofmpRefStats');

const viewport = await evaluate(`(()=>{const r=document.getElementById('map').getBoundingClientRect();
  return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};})()`);
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });

async function wheel(count, deltaY, pause = 40) {
  for (let i = 0; i < count; i++) {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: viewport.x, y: viewport.y, deltaX: 0, deltaY,
    });
    await sleep(pause);
  }
}
async function drag(steps = 24, stepPause = 16) {
  await mouse('mousePressed', viewport.x, viewport.y, { button: 'middle', buttons: 4, clickCount: 1 });
  for (let i = 1; i <= steps; i++)
    await mouse('mouseMoved', viewport.x + i * 6, viewport.y - i * 3, { button: 'middle', buttons: 4 });
  await mouse('mouseReleased', viewport.x + steps * 6, viewport.y - steps * 3, { button: 'middle', buttons: 0, clickCount: 1 });
}

const results = {};
async function scenario(name, action, settle = 700) {
  const before = await metrics();
  const refBefore = await refStats();
  await startSampling();
  const started = Date.now();
  await action();
  const elapsed = Date.now() - started;
  await sleep(settle);
  const frames = await stopSampling();
  const after = await metrics();
  const refAfter = await refStats();
  const delta = {};
  for (const key of ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration',
    'LayoutCount', 'RecalcStyleCount', 'Nodes', 'JSHeapUsedSize'])
    delta[key] = +((after[key] ?? 0) - (before[key] ?? 0)).toFixed(3);
  results[name] = {
    elapsedMs: elapsed,
    frames,
    referenceRebuilds: refAfter.rebuilds - refBefore.rebuilds,
    referenceAttributePatches: refAfter.attribute - refBefore.attribute,
    scriptMs: +(delta.ScriptDuration * 1000).toFixed(1),
    layoutMs: +(delta.LayoutDuration * 1000).toFixed(1),
    styleMs: +(delta.RecalcStyleDuration * 1000).toFixed(1),
    taskMs: +(delta.TaskDuration * 1000).toFixed(1),
    layoutCount: delta.LayoutCount,
    styleCount: delta.RecalcStyleCount,
    nodes: delta.Nodes,
    stats: await sceneStats(),
  };
  // Write after every scenario: a later stage failing must not lose the data.
  fs.writeFileSync(path.join(os.tmpdir(), 'ofmp-perf-browser.json'),
    JSON.stringify({ summary, results }, null, 1));
  process.stderr.write(`[perf] ${name}: p50=${results[name].frames.p50} max=${results[name].frames.max} ` +
    `script=${results[name].scriptMs}ms layout=${results[name].layoutMs}ms style=${results[name].styleMs}ms\n`);
}

const report = (label) => process.stderr.write(`[perf] ${new Date().toISOString().slice(11, 23)} ${label}\n`);
const resetView = async () => {
  await evaluate(`document.getElementById('fit')?.click()`);
  await sleep(1200);
};
const setReferences = (visible) => evaluate(
  `document.getElementById('referenceScene').style.display=${visible ? "''" : "'none'"}`);

// Zoom in/out pairs are always restarted from the fitted view so both the
// reference-visible and reference-hidden runs start from the same cache state.
async function zoomPair(name) {
  await resetView();
  await scenario(name + '.in', () => wheel(6, -100));
  await scenario(name + '.out', () => wheel(6, 100));
}

// Chrome tracing gives the composition of a long frame: paint, raster, image
// decode and compositing are invisible to Performance.getMetrics.
async function traceScenario(name, action) {
  const events = [];
  const collect = (params) => {
    if (params.value) for (const event of params.value) events.push(event);
    else if (params.data) for (const line of params.data.split('\n')) if (line.trim()) events.push(JSON.parse(line));
  };
  socket.addEventListener('message', (message) => {
    const parsed = JSON.parse(message.data);
    if (parsed.method === 'Tracing.dataCollected') collect(parsed.params);
  });
  await send('Tracing.start', {
    categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,toplevel,viz',
    transferMode: 'ReportEvents',
  });
  await action();
  await sleep(800);
  let traceComplete = false;
  const done = new Promise((resolve) => {
    const timer = setInterval(() => { if (traceComplete) { clearInterval(timer); resolve(); } }, 100);
  });
  socket.addEventListener('message', (message) => {
    if (JSON.parse(message.data).method === 'Tracing.tracingComplete') traceComplete = true;
  });
  await send('Tracing.end');
  await done;
  const totals = {};
  for (const event of events) {
    if (event.ph !== 'X' || !Number.isFinite(event.dur)) continue;
    const key = event.name;
    totals[key] = (totals[key] || 0) + event.dur / 1000;
  }
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 14)
    .map(([name, ms]) => ({ name, ms: Math.round(ms) }));
  results[name + '.trace'] = rows;
  process.stderr.write(`[perf] trace ${name}: ${rows.map((r) => r.name + '=' + r.ms).join(' ')}\n`);
}

const traceEnabled = process.env.OFMP_TRACE === '1';

await sleep(1500);
await resetView();
await scenario('idle', async () => { await sleep(600); });
// At the fitted view the LOD hides everything, so both pan and zoom must be
// measured where the map actually has visible geometry.
await scenario('zoom-in-first', () => wheel(6, -100));
await scenario('pan-populated', () => drag(24));
await scenario('zoom-in-warm', () => wheel(4, -100));
await scenario('zoom-out', () => wheel(6, 100));
if (traceEnabled) {
  await resetView();
  await traceScenario('zoom-in-first', () => wheel(6, -100));
}
await zoomPair('ref-on');
await setReferences(false);
await sleep(600);
await zoomPair('ref-off');
await scenario('pan-ref-off', () => drag(24));
await setReferences(true);
await sleep(600);
await zoomPair('ref-on-again');
if (process.env.OFMP_DEEP_ZOOM === '1') {
  await resetView();
  await scenario('deep-zoom', () => wheel(12, -100, 140));
  await scenario('deep-zoom-out', () => wheel(12, 100, 140));
}

console.log(JSON.stringify({ summary, results }, null, 1));
socket.close();
child.kill();
