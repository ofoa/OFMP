import { paintProjectedRasterWindow, projectedRasterWindow } from '../../planet/raster-detail-projection.js';

const block = 256;
const detailLimit = 2048;
const cacheLimit = 8;

export function rasterDetailWindow(size, bounds, screenWidth, screenHeight) {
  const { width, height, previewWidth, previewHeight } = size;
  if (!Object.values(bounds).every(Number.isFinite)) return null;
  if (!(width > 0 && height > 0 && screenWidth > 0 && screenHeight > 0)) return null;
  const left = Math.max(0, bounds.left * width), right = Math.min(width, bounds.right * width);
  const top = Math.max(0, bounds.top * height), bottom = Math.min(height, bounds.bottom * height);
  if (!(right > left && bottom > top)) return null;
  const spanX = (bounds.right - bounds.left) * width;
  const spanY = (bounds.bottom - bounds.top) * height;
  if (size.stretch && !size.projection && right - left > width * 0.75 && bottom - top > height * 0.75) return null;
  // Use powers of two so neighbouring camera positions reuse the same reads.
  const wanted = Math.min(spanX / screenWidth, spanY / screenHeight);
  const budget = Math.max((right - left) / (detailLimit - 2 * block), (bottom - top) / (detailLimit - 2 * block));
  const step = 2 ** Math.max(0, Math.floor(Math.log2(wanted)), Math.ceil(Math.log2(budget)));
  if (width / step <= previewWidth * 1.1 && height / step <= previewHeight * 1.1) return null;
  const stride = block * step;
  const x = Math.floor(left / stride) * stride, y = Math.floor(top / stride) * stride;
  const w = Math.min(width, Math.ceil(right / stride) * stride) - x;
  const h = Math.min(height, Math.ceil(bottom / stride) * stride) - y;
  return { x, y, w, h, width: Math.ceil(w / step), height: Math.ceil(h / step),
    u: x / width, v: y / height, du: w / width, dv: h / height };
}

export function rasterUVBounds(points) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function rasterBitmapSize(data) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(Error('无法读取图片分辨率'));
    image.src = data;
  });
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(Error('无法编码图片细节'));
  }));
}

async function reproject(projection, window, plan, input) {
  if (globalThis.Worker) {
    let worker;
    try {
      worker = new Worker(new URL('../../planet/raster-detail-worker.js', import.meta.url), { type: 'module' });
      return await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = reject;
        worker.postMessage({ projection, window, plan, input });
      });
    } catch {
      // Older WebViews can lack module workers.
    } finally { worker?.terminate(); }
  }
  const output = new Uint8ClampedArray(window.width * window.height * 4);
  paintProjectedRasterWindow(projection, window, plan, input, output);
  return output;
}

// One pending camera window per image. The current overview remains visible
// until its detail is ready. A small LRU also allows zooming back immediately.
export class RasterDetailCache {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.sources = new Map();
    this.cache = new Map();
    this.queue = new Map();
    this.active = false;
  }

  source(reference) {
    if (reference.kind === 'vector' || reference.svgMarkup) return null;
    const meta = reference.rasterSource;
    if (meta && meta.width <= meta.previewWidth && meta.height <= meta.previewHeight) return null;
    const data = meta?.file || reference.rasterData || reference.data;
    if (meta?.format === 'tiff' && !globalThis.desktop?.decodeGeoTIFF) return null;
    if (meta?.file && !globalThis.desktop?.platform) return null;
    if (!data || (!meta && (!reference.previewData || data.startsWith('data:image/svg')))) return null;
    const key = meta?.projection || meta?.file || data;
    if (this.sources.has(key)) return this.sources.get(key);
    const source = { key, data, file: meta?.file, stretch: meta?.stretch, tiff: meta?.format === 'tiff', projection: meta?.projection,
      size: meta?.width > 0 && meta?.height > 0 ? meta : null };
    this.sources.set(key, source);
    if (!source.size) {
      source.ready = Promise.all([rasterBitmapSize(data), rasterBitmapSize(reference.previewData)]).then(([size, preview]) => {
        source.size = { ...size, previewWidth: preview.width, previewHeight: preview.height };
        this.onChange();
      }).catch(() => {});
    }
    return source;
  }

  request(id, source, bounds, screenWidth, screenHeight) {
    const window = source?.size && rasterDetailWindow(source.size, bounds, screenWidth, screenHeight);
    if (!window) {
      this.queue.delete(id);
      return null;
    }
    const sameWindow = entry => entry.source === source &&
      ['x', 'y', 'w', 'h', 'width', 'height'].every(key => entry.window[key] === window[key]);
    const entry = [...this.cache.values()].find(sameWindow);
    if (entry) {
      this.queue.delete(id);
      this.cache.delete(entry);
      this.cache.set(entry, entry);
      return entry;
    }
    if (this.current && sameWindow(this.current)) this.queue.delete(id);
    else if (!(source.failed && sameWindow(source.failed) && source.failed.until > Date.now())) this.queue.set(id, { source, window });
    if (this.queue.size && !this.active && !this.timer) this.timer = setTimeout(() => this.process(), 80);
    return [...this.cache.values()].reverse().find(entry => entry.source === source &&
      entry.window.u < bounds.right && entry.window.u + entry.window.du > bounds.left &&
      entry.window.v < bounds.bottom && entry.window.v + entry.window.dv > bounds.top) || null;
  }

  async process() {
    clearTimeout(this.timer);
    this.timer = null;
    const next = this.queue.entries().next();
    if (next.done || this.active) return;
    const [id, entry] = next.value;
    this.queue.delete(id);
    this.current = entry;
    this.active = true;
    try {
      const url = await this.load(entry.source, entry.window);
      if (this.sources.get(entry.source.key) !== entry.source) return URL.revokeObjectURL(url);
      entry.url = url;
      this.cache.set(entry, entry);
      while (this.cache.size > cacheLimit) {
        const oldest = this.cache.keys().next().value;
        URL.revokeObjectURL(oldest.url);
        this.cache.delete(oldest);
      }
      this.onChange();
    } catch (error) {
      entry.source.failed = { ...entry, until: Date.now() + 3000 };
      console.warn('Raster detail read failed', error);
    } finally {
      this.current = null;
      this.active = false;
      if (this.queue.size) this.timer = setTimeout(() => this.process(), 0);
    }
  }

  async readBitmap(source, window) {
    const native = globalThis.desktop?.readRasterWindow && (source.file || source.tiff || /^data:image\/(?:png|jpeg|webp);base64,/.test(source.data));
    if (native) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          source.handle ??= globalThis.desktop.openRasterSource(source.file ? { file: source.file, stretch: source.stretch } : source.data,
            source.tiff ? 'tiff' : 'bitmap');
          const bytes = await globalThis.desktop.readRasterWindow(await source.handle, window);
          return await createImageBitmap(new Blob([bytes], { type: 'image/png' }),
            { resizeWidth: window.width, resizeHeight: window.height, resizeQuality: 'high' });
        } catch (error) {
          source.handle?.then(id => globalThis.desktop.closeRasterSource(id), () => {});
          source.handle = null;
          if (!String(error.message).includes('影像源已关闭')) {
            if (source.tiff || source.file) throw error;
            break;
          }
        }
      }
      if (source.tiff) throw Error('影像源已关闭');
    }
    source.blob ??= fetch(source.data).then(response => response.blob());
    const { x, y, w, h, width, height } = window;
    return createImageBitmap(await source.blob, x, y, w, h,
      { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  }

  async load(source, window) {
    const plan = source.projection && projectedRasterWindow(source.projection, window);
    const image = !source.projection || plan ? await this.readBitmap(source, plan?.sourceWindow || window) : null;
    try {
      const canvas = document.createElement('canvas');
      if (plan && image) {
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const input = context.getImageData(0, 0, image.width, image.height).data;
        canvas.width = window.width;
        canvas.height = window.height;
        const pixels = await reproject(source.projection, window, plan, input);
        context.putImageData(new ImageData(pixels, window.width, window.height), 0, 0);
      } else {
        canvas.width = window.width;
        canvas.height = window.height;
        if (image) canvas.getContext('2d').drawImage(image, 0, 0);
      }
      return URL.createObjectURL(await canvasBlob(canvas));
    } finally { image?.close(); }
  }

  retain(data) {
    for (const [key, source] of this.sources) if (!data.has(key)) {
      this.sources.delete(key);
      source.handle?.then(id => globalThis.desktop.closeRasterSource(id), () => {});
    }
    for (const [id, entry] of this.queue) if (!data.has(entry.source.key)) this.queue.delete(id);
    for (const entry of this.cache.values()) if (!data.has(entry.source.key)) {
      this.cache.delete(entry);
      URL.revokeObjectURL(entry.url);
    }
  }

  clear() { this.retain(new Set()); }
}
