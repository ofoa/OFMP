(function () {
  'use strict';

  // These engines cannot enable WebAssembly under the editor's existing CSP.
  self.__ofmpDisableNativeGeometry = true;

  const NativeWorker = self.Worker;
  if (NativeWorker) {
    self.Worker = class CompatibleWorker extends NativeWorker {
      constructor(url, options) {
        const entry = new URL(url, self.location.href);
        if (!options || options.type !== 'module' || entry.origin !== self.location.origin) {
          super(url, options);
          return;
        }
        const bootstrap = new URL('/assets/android-legacy/worker.js', self.location.href);
        bootstrap.searchParams.set('entry', entry.href);
        super(bootstrap.href, { name: options.name });
      }
    };
  }

  if (typeof self.queueMicrotask !== 'function') {
    self.queueMicrotask = callback => Promise.resolve().then(callback);
  }
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function () {
      return new Response(this).arrayBuffer();
    };
  }
  if (typeof Blob.prototype.text !== 'function') {
    Blob.prototype.text = function () {
      return new Response(this).text();
    };
  }

  if (typeof document === 'undefined') return;
  const replaceChildren = function (...children) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...children);
  };
  for (const prototype of [Element.prototype, DocumentFragment.prototype]) {
    if (typeof prototype.replaceChildren !== 'function') prototype.replaceChildren = replaceChildren;
  }
})();
