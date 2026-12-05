const pendingMessages = [];
// A classic worker can receive work before its asynchronous modules finish loading.
function retainMessage(event) {
  event.stopImmediatePropagation();
  pendingMessages.push({ data: event.data, ports: event.ports });
}
self.addEventListener('message', retainMessage, true);
importScripts('/assets/android-legacy/polyfills.js', '/assets/android-legacy/system.js', '/assets/android-legacy/runtime.js');
const workerEntry = new URL(new URL(self.location.href).searchParams.get('entry'), self.location.href);
if (workerEntry.origin !== self.location.origin) throw new Error('Invalid editor worker address');
System.import('/src/webview-compat.js').then(() => System.import(workerEntry.href)).then(() => {
  self.removeEventListener('message', retainMessage, true);
  for (const message of pendingMessages) {
    self.dispatchEvent(new MessageEvent('message', message));
  }
  pendingMessages.length = 0;
}).catch(error => {
  setTimeout(() => { throw error; });
});
