(() => {
  if (location.origin !== 'https://appassets.androidplatform.net' &&
      !new URLSearchParams(location.search).has('android-preview')) return;
  document.documentElement.classList.add('android-editor');
  if (location.origin !== 'https://appassets.androidplatform.net') return;

  let port, next = 1;
  const waiting = [], pending = new Map();
  window.addEventListener('message', (event) => {
    if (event.data !== 'ofmp-android-port' || !event.ports[0] || port) return;
    port = event.ports[0];
    port.onmessage = (message) => {
      const result = JSON.parse(message.data), request = pending.get(result.id);
      if (!request) return;
      pending.delete(result.id);
      if (result.error) request.reject(new Error(result.error));
      else request.resolve(result.value);
    };
    for (const message of waiting.splice(0)) port.postMessage(message);
  });
  const call = (method, args = {}) => new Promise((resolve, reject) => {
    const id = next++;
    const message = JSON.stringify({ id, method, args });
    pending.set(id, { resolve, reject });
    if (port) port.postMessage(message);
    else waiting.push(message);
  });
  let recoveryWork = Promise.resolve();
  function queueRecovery(work) {
    const result = recoveryWork.then(work);
    recoveryWork = result.catch(() => {});
    return result;
  }
  function writeRecovery(data) {
    return queueRecovery(async () => {
      const token = await call('beginAutosave');
      try {
        // WebMessagePort uses UTF-16. Bound each JNI transfer and keep
        // surrogate pairs together when Java encodes the chunk as UTF-8.
        for (let start = 0; start < data.length;) {
          let end = Math.min(start + 512 * 1024, data.length);
          const code = data.charCodeAt(end - 1);
          if (end < data.length && code >= 0xd800 && code <= 0xdbff) end--;
          await call('appendAutosave', { token, chunk: data.slice(start, end) });
          start = end;
        }
        return await call('finishAutosave', { token });
      } catch (error) {
        await call('abortAutosave', { token }).catch(() => {});
        throw error;
      }
    });
  }
  async function openRaster(data) {
    const header = /^data:image\/(png|jpeg|webp);base64,/.exec(data);
    if (!header) throw Error('Unsupported bitmap format');
    const token = await call('beginRaster');
    try {
      for (let start = header[0].length; start < data.length; start += 512 * 1024)
        await call('appendRaster', { token, chunk: data.slice(start, start + 512 * 1024) });
      return { token, size: await call('finishRaster', { token, jpeg: header[1] === 'jpeg' }) };
    } catch (error) {
      await call('closeRaster', { token }).catch(() => {});
      throw error;
    }
  }
  async function readRasterWindow(token, window) {
    const query = new URLSearchParams();
    for (const key of ['x', 'y', 'w', 'h', 'width', 'height']) query.set(key, window[key]);
    const response = await fetch('/reference-raster/' + encodeURIComponent(token) + '?' + query, { cache: 'no-store' });
    if (!response.ok) throw Error('影像源已关闭');
    return response.arrayBuffer();
  }
  async function previewRaster(data) {
    const { token, size } = await openRaster(data);
    try {
      const { width, height } = size;
      const ratio = Math.min(1, 2048 / Math.max(width, height), Math.sqrt(4e6 / (width * height)));
      const previewWidth = Math.max(1, Math.round(width * ratio)), previewHeight = Math.max(1, Math.round(height * ratio));
      let previewData = null;
      if (ratio < 1) {
        const bytes = await readRasterWindow(token, { x: 0, y: 0, w: width, h: height, width: previewWidth, height: previewHeight });
        previewData = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(new Blob([bytes], { type: 'image/png' }));
        });
      }
      return { size, previewData, rasterSource: { width, height, previewWidth, previewHeight } };
    } finally { await call('closeRaster', { token }); }
  }
  let startupPending = true;
  window.addEventListener('error', (event) => {
    if (!startupPending) return;
    const script = event.target?.tagName === 'SCRIPT';
    if (!script && !event.message) return;
    void call('startupFailed', { reason: String(event.message || event.target.src).slice(0, 500) }).catch(() => {});
  }, true);
  const nonTextInputTypes = new Set(['button', 'submit', 'range', 'checkbox', 'radio', 'color', 'file', 'hidden']);
  const acceptsKeyboard = element =>
    element?.matches('textarea:not([readonly]), [contenteditable=true]') ||
    element?.matches('input:not([readonly])') && !nonTextInputTypes.has(element.type);
  document.addEventListener('focusout', (event) => {
    if (!acceptsKeyboard(event.target)) return;
    requestAnimationFrame(() => {
      if (!acceptsKeyboard(document.activeElement)) void call('hideKeyboard').catch(() => {});
    });
  });
  window.desktop = {
    previewRaster,
    openRasterSource: async (data, format) => {
      if (format === 'tiff') throw Error('GeoTIFF imagery requires the desktop decoder');
      return (await openRaster(data)).token;
    },
    readRasterWindow,
    closeRasterSource: token => call('closeRaster', { token }),
    startupReady: () => call('startupReady').then(() => { startupPending = false; }),
    openProject: async () => {
      const result = await call('open');
      if (!result?.token || result.data != null) return result;
      const response = await fetch('/project-document/' + encodeURIComponent(result.token), { cache: 'no-store' });
      if (!response.ok) throw Error('Cannot read the selected document');
      return { ...result, project: await response.json() };
    },
    projectOpened: (token, project) => call('opened', { token, projectId: project?.id }),
    saveProject: (name, data, saveAs, projectId) => call('saveProject', { name, data, saveAs, projectId }),
    save: (name, data) => call('export', { name, data }),
    saveToGallery: (name, data) => call('saveToGallery', { name, data }),
    autosave: writeRecovery,
    recover: async () => {
      const result = await call('recover');
      if (!result?.token) return result;
      const response = await fetch('/project-recovery/' + encodeURIComponent(result.token), { cache: 'no-store' });
      if (!response.ok) throw Error('Cannot read the recovery file');
      return { data: await response.text(), time: result.time };
    },
    clearRecovery: () => queueRecovery(() => call('clearRecovery')),
    writeClipboard: (text) => call('clipboardWrite', { text }),
    readClipboard: () => call('clipboardRead'),
  };
})();
