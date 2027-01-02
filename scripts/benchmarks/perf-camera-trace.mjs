// Reads the app's own camera-frame trace while zooming, which splits a scene
// update into worker time, chunked SVG preparation and the publish step.
//   ELECTRON_RUN_AS_NODE=1 <OFMP.exe> scripts/benchmarks/perf-camera-trace.mjs <map.ofmp>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const map = process.argv[2];
if (!map) throw new Error('usage: perf-camera-trace.mjs <map.ofmp>');
const exe = process.env.OFMP_EXE || 'D:\\Apps\\OFMP\\OFMP.exe';
const port = Number(process.env.OFMP_CDP_PORT || 9345);
const profile = path.join(os.tmpdir(), 'ofmp-camera-trace-profile');
fs.rmSync(profile, { recursive: true, force: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const childEnvironment = { ...process.env };
delete childEnvironment.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [map, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`],
  { stdio: 'ignore', detached: false, env: childEnvironment });

let target = null;
for (let attempt = 0; attempt < 120 && !target; attempt++) {
  await sleep(500);
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null);
  if (list?.ok) target = (await list.json()).find((item) => item.type === 'page' && /index\.html/i.test(item.url));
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
for (let attempt = 0; attempt < 120; attempt++) {
  if (await evaluate(`(window.__ofmpPerformanceSummary?.().features||0)>0`).catch(() => false)) break;
  await sleep(1000);
}

const centre = await evaluate(`(()=>{const r=document.getElementById('map').getBoundingClientRect();
  return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};})()`);
const wheel = async (count, pause = 130) => {
  for (let i = 0; i < count; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: centre.x, y: centre.y, deltaX: 0, deltaY: -100 });
    await sleep(pause);
  }
};

await evaluate(`document.getElementById('fit')?.click()`);
await sleep(1500);
// First burst warms the map; the second crosses zoom bands with caches warm.
await wheel(2);
await sleep(1200);
await evaluate(`window.__ofmpCameraTrace = { samples: [] }`);
await wheel(4);
await sleep(2500);
const samples = await evaluate(`JSON.stringify(window.__ofmpCameraTrace.samples)`);
console.log('camera samples:', samples);
socket.close();
child.kill();
