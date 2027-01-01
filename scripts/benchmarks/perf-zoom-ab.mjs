// Isolates the cost of one zoom gesture by hiding one render layer at a time.
//   ELECTRON_RUN_AS_NODE=1 <OFMP.exe> scripts/benchmarks/perf-zoom-ab.mjs <map.ofmp>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const map = process.argv[2];
if (!map) throw new Error('usage: perf-zoom-ab.mjs <map.ofmp>');
const exe = process.env.OFMP_EXE || 'D:\\Apps\\OFMP\\OFMP.exe';
const port = Number(process.env.OFMP_CDP_PORT || 9344);
const profile = path.join(os.tmpdir(), 'ofmp-zoom-ab-profile');
fs.rmSync(profile, { recursive: true, force: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const targets = async () => {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null);
  return response?.ok ? response.json() : null;
};
const childEnvironment = { ...process.env };
delete childEnvironment.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [map, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`],
  { stdio: 'ignore', detached: false, env: childEnvironment });

let target = null;
for (let attempt = 0; attempt < 120 && !target; attempt++) {
  await sleep(500);
  target = (await targets())?.find((item) => item.type === 'page' && /index\.html/i.test(item.url));
}
if (!target) { child.kill(); throw new Error('no editor page target'); }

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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'failed');
  return result.result.value;
};
await send('Runtime.enable');
await send('Performance.enable');
for (let attempt = 0; attempt < 120; attempt++) {
  if (await evaluate(`(window.__ofmpPerformanceSummary?.().features||0)>0`).catch(() => false)) break;
  await sleep(1000);
}

const centre = await evaluate(`(()=>{const r=document.getElementById('map').getBoundingClientRect();
  return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};})()`);

// Frame gaps and long tasks are sampled in the page itself.
await evaluate(`(()=>{
  const s = window.__zoomAb = { frames: 0, maxGap: 0, longTasks: [] };
  let last = performance.now();
  const loop = (t) => { const gap = t - last; last = t; s.frames++;
    if (gap > s.maxGap) s.maxGap = gap; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  new PerformanceObserver((items) => {
    for (const entry of items.getEntries()) s.longTasks.push(Math.round(entry.duration));
  }).observe({ entryTypes: ['longtask'] });
})()`);

const reset = async () => {
  await evaluate(`document.getElementById('fit')?.click()`);
  await sleep(1200);
};
const wheel = async (count) => {
  for (let i = 0; i < count; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: centre.x, y: centre.y, deltaX: 0, deltaY: -100 });
    await sleep(60);
  }
};
const measure = async (name, action) => {
  await evaluate(`(()=>{const s=window.__zoomAb; s.frames=0; s.maxGap=0; s.longTasks=[];})()`);
  await action();
  await sleep(900);
  const row = await evaluate(`(()=>{const s=window.__zoomAb;
    return { frames: s.frames, maxGap: +s.maxGap.toFixed(1), longTasks: s.longTasks };})()`);
  console.log(name.padEnd(28), JSON.stringify(row));
  return row;
};

// Warm the map so the first "reveal" cost is not attributed to a variant.
await reset();
await wheel(4);
await reset();

const results = {};
for (const round of [1, 2]) {
  for (const variant of ['all', 'no-vector', 'no-reference', 'no-both']) {
    await evaluate(`(()=>{
      document.getElementById('scene').style.display = ${variant === 'no-vector' || variant === 'no-both' ? "'none'" : "''"};
      document.getElementById('referenceScene').style.display = ${variant === 'no-reference' || variant === 'no-both' ? "'none'" : "''"};
    })()`);
    await reset();
    results[variant + '#' + round] = await measure(variant + '#' + round, () => wheel(4));
  }
}
fs.writeFileSync(path.join(os.tmpdir(), 'ofmp-zoom-ab.json'), JSON.stringify(results, null, 1));
socket.close();
child.kill();
