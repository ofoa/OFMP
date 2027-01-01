// One-off renderer-side probe. Attaches to an app already started with
// --remote-debugging-port and evaluates the given expression in the page.
//   ELECTRON_RUN_AS_NODE=1 <OFMP.exe> scripts/benchmarks/perf-page-probe.mjs "<expression>" [port]
const port = Number(process.argv[3] || process.env.OFMP_CDP_PORT || 9333);
let expression = process.argv[2];
if (!expression) throw new Error('usage: perf-page-probe.mjs "<expression>" [port]');
// A leading @ reads the expression from a file; Windows shells make long
// quoted expressions unreliable through argv.
if (expression.startsWith('@')) {
  const { readFile } = await import('node:fs/promises');
  expression = await readFile(expression.slice(1), 'utf8');
}

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = list.find((item) => item.type === 'page' && /index\.html/i.test(item.url));
if (!target) throw new Error('editor page target not found');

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
const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'failed');
console.log(JSON.stringify(result.result.value, null, 1));
socket.close();
