// Live frame monitor for manual reproduction.
//   ELECTRON_RUN_AS_NODE=1 <OFMP.exe> scripts/benchmarks/perf-live-monitor.mjs <map.ofmp> [seconds]
// Starts the packaged app with an isolated profile and DevTools port, then
// samples the page once per second: frame gaps, long tasks, active tool and
// scene size. Every bucket is appended to %TEMP%/ofmp-live.jsonl so the data
// survives even if the app is closed mid-run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const map = process.argv[2];
if (!map) throw new Error('usage: perf-live-monitor.mjs <map.ofmp> [seconds]');
const seconds = Number(process.argv[3] || 300);
const exe = process.env.OFMP_EXE || 'D:\\Apps\\OFMP\\OFMP.exe';
const port = Number(process.env.OFMP_CDP_PORT || 9333);
const profile = path.join(os.tmpdir(), 'ofmp-live-profile');
const log = path.join(os.tmpdir(), 'ofmp-live.jsonl');
fs.rmSync(profile, { recursive: true, force: true });
fs.writeFileSync(log, '');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const list = async () => (await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null))?.ok
  ? (await fetch(`http://127.0.0.1:${port}/json/list`)).json() : null;

const childEnvironment = { ...process.env };
delete childEnvironment.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [map, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`],
  { stdio: 'ignore', detached: false, env: childEnvironment });

let target = null;
for (let attempt = 0; attempt < 120 && !target; attempt++) {
  await sleep(500);
  target = (await list())?.find((item) => item.type === 'page' && /index\.html/i.test(item.url));
}
if (!target) { child.kill(); throw new Error('no editor page target'); }
console.log('editor window opened; DevTools on port', port);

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
  if (result.exceptionDetails) throw new Error('evaluate failed');
  return result.result.value;
};
await send('Runtime.enable');
for (let attempt = 0; attempt < 120; attempt++) {
  const ready = await evaluate(`typeof window.__ofmpPerformanceSummary==='function' &&
    (window.__ofmpPerformanceSummary().features||0)>0`).catch(() => false);
  if (ready) break;
  await sleep(1000);
}
console.log('project open, monitoring for', seconds, 's ->', log);

// In-page monitor: frame gaps, long tasks, and the app's own drag profiler.
await evaluate(`(()=>{
  const state = window.__ofmpLive = { frames: 0, maxGap: 0, gaps: [], longTasks: [] };
  state.last = performance.now();
  const loop = (t) => {
    const gap = t - state.last; state.last = t; state.frames++;
    if (gap > state.maxGap) state.maxGap = gap;
    if (gap > 50) state.gaps.push(Math.round(gap));
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((items) => {
      for (const entry of items.getEntries())
        state.longTasks.push({ t: Math.round(entry.startTime), ms: Math.round(entry.duration) });
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
  return true;
})()`);

const snapshot = `(()=>{
  const s = window.__ofmpLive;
  const bucket = { frames: s.frames, maxGap: +s.maxGap.toFixed(1), gaps: s.gaps, longTasks: s.longTasks };
  s.frames = 0; s.maxGap = 0; s.gaps = []; s.longTasks = [];
  try {
    const d = window.__ofmpInputDebug();
    bucket.tool = d.tool; bucket.drag = d.drag || null; bucket.drafts = d.draftCount;
  } catch {}
  try { bucket.lastDrag = window.__ofmpLastDragPerf || null; } catch {}
  bucket.scene = document.getElementById('scene').querySelectorAll('*').length;
  bucket.refs = document.getElementById('referenceScene').querySelectorAll('*').length;
  return bucket;
})()`;

const started = Date.now();
const timeline = [];
while (Date.now() - started < seconds * 1000) {
  await sleep(1000);
  let bucket = null;
  try { bucket = await evaluate(snapshot); } catch { break; }
  const row = { at: +((Date.now() - started) / 1000).toFixed(1), ...bucket };
  timeline.push(row);
  fs.appendFileSync(log, JSON.stringify(row) + '\n');
  if (row.maxGap > 50 || row.longTasks.length)
    console.log(`t=${row.at}s gap=${row.maxGap}ms long=${row.longTasks.map((x) => x.ms).join('/')} ` +
      `tool=${row.tool} drag=${row.drag || '-'} scene=${row.scene}`);
}
console.log('monitor finished, log at', log);
socket.close();
child.kill();
