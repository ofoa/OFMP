const { nativeImage } = require('electron');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { readMonochrome, monochromePNG, canReadGrayStrips, grayStripPNG } = require('./tiff-window.cjs');
let sharp;
let windowWorker;
let nextWindow = 0;
const windowJobs = new Map();

function linkedWindow(file, window, width, height, { stretch, grayStrips } = {}) {
  if (!windowWorker) {
    windowWorker = new Worker(path.join(__dirname, 'tiff-window-worker.cjs'));
    windowWorker.on('message', ({ id, result, error }) => {
      const job = windowJobs.get(id);
      if (!job) return;
      windowJobs.delete(id);
      if (error) job.reject(Error(error));
      else job.resolve(result);
      if (!windowJobs.size) windowWorker?.unref();
    });
    windowWorker.once('exit', () => {
      windowWorker = null;
      for (const job of windowJobs.values()) job.reject(Error('影像读取进程已退出'));
      windowJobs.clear();
    });
    windowWorker.on('error', error => {
      for (const job of windowJobs.values()) job.reject(error);
      windowJobs.clear();
    });
  }
  const id = ++nextWindow;
  windowWorker.ref();
  return new Promise((resolve, reject) => {
    windowJobs.set(id, { resolve, reject });
    windowWorker.postMessage({ id, file, directory: 0, window, width, height, stretch, grayStrips });
  });
}

function nativeBitmap(bytes) {
  if (!sharp) {
    sharp = require('sharp');
    sharp.cache({ memory: 32, files: 0, items: 16 });
  }
  return sharp(bytes, { limitInputPixels: false, sequentialRead: true }).autoOrient();
}

function bitmapInput(data) {
  if (data && typeof data === 'object' && typeof data.file === 'string') {
    if (!path.isAbsolute(data.file) || !/\.(png|jpe?g|webp)$/i.test(data.file)) throw Error('图片文件路径无效');
    return data.file;
  }
  const header = /^data:image\/(?:png|jpeg|webp);base64,/.exec(data);
  if (!header) throw Error('图片格式不支持区域读取');
  return Buffer.from(data.slice(header[0].length), 'base64');
}

exports.previewRaster = async (data) => {
  const input = bitmapInput(data), bitmap = nativeBitmap(input);
  const metadata = await bitmap.metadata(), { width, height } = metadata.autoOrient;
  const ratio = Math.min(1, 4096 / Math.max(width, height), Math.sqrt(16e6 / (width * height)));
  const previewWidth = Math.max(1, Math.round(width * ratio)), previewHeight = Math.max(1, Math.round(height * ratio));
  const previewData = ratio < 1 || typeof input === 'string'
    ? 'data:image/png;base64,' + (await bitmap.resize(previewWidth, previewHeight, { fit: 'fill' }).png().toBuffer()).toString('base64')
    : null;
  return { size: { width, height }, rasterSource: { width, height, previewWidth, previewHeight }, previewData };
};

async function openTIFF(data) {
  const { fromArrayBuffer, fromFile } = await import('geotiff');
  if (data && typeof data === 'object' && typeof data.file === 'string') {
    const { file, stretch } = data;
    if (!path.isAbsolute(file) || !/\.tiff?$/i.test(file)) throw Error('GeoTIFF 文件路径无效');
    return { tiff: await fromFile(file), bytes: file, stretch };
  }
  if (typeof data !== 'string') throw Error('GeoTIFF 数据无效');
  const buffer = Buffer.from(data, 'base64');
  const bytes = buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength
    ? buffer.buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return { tiff: await fromArrayBuffer(bytes), bytes: Buffer.from(bytes) };
}

async function rasterPNG(image, width, height, window) {
  const rgb = await image.readRGB({ window, width, height, interleave: true });
  const channels = rgb.length / (width * height), bitmap = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    bitmap[i * 4] = rgb[i * channels + 2];
    bitmap[i * 4 + 1] = rgb[i * channels + 1];
    bitmap[i * 4 + 2] = rgb[i * channels];
    bitmap[i * 4 + 3] = channels === 4 ? rgb[i * channels + 3] : 255;
  }
  return nativeImage.createFromBitmap(bitmap, { width, height });
}

async function tiffPNG(image, bytes, width, height, window, firstDirectory) {
  const samples = image.getFileDirectory().BitsPerSample || [];
  const sourcePixels = window ? (window[2] - window[0]) * (window[3] - window[1]) : image.getWidth() * image.getHeight();
  // GeoTIFF's readRGB allocates the unscaled window before resampling it.
  // libvips streams ordinary 8-bit imagery where no suitable overview exists.
  if (firstDirectory && sourcePixels > 16e6 && Array.from(samples).every(bits => bits === 8)) {
    try {
      if (!sharp) nativeBitmap(bytes);
      let bitmap = sharp(bytes, { limitInputPixels: false, sequentialRead: true });
      if (window) bitmap = bitmap.extract({ left: window[0], top: window[1], width: window[2] - window[0], height: window[3] - window[1] });
      return await bitmap.resize(width, height, { fit: 'fill' }).png().toBuffer();
    } catch {
      // GeoTIFF remains the decoder for scientific sample formats and
      // platforms without a matching libvips binary.
    }
  }
  return (await rasterPNG(image, width, height, window)).toPNG();
}

const sources = new Map();
const watched = new WeakSet();

async function overviewFor(tiff, base, width, height) {
  let result = base;
  for (let index = 1, count = await tiff.getImageCount(); index < count; index++) {
    const image = await tiff.getImage(index);
    const tags = image.getFileDirectory();
    if (!(tags.NewSubfileType & 1) && tags.SubfileType !== 2) continue;
    if (image.getWidth() >= width && image.getHeight() >= height &&
        image.getWidth() < result.getWidth() && image.getHeight() < result.getHeight()) result = image;
  }
  return result;
}

exports.openRasterSource = async (sender, data, format) => {
  const source = format === 'bitmap' ? { bitmap: bitmapInput(data) } : await openTIFF(data);
  const id = randomUUID();
  if (sender.isDestroyed()) { await source.tiff?.close(); throw Error('影像窗口已关闭'); }
  if (!watched.has(sender)) {
    watched.add(sender);
    sender.once('destroyed', () => {
      for (const [key, source] of sources) if (source.sender === sender)
        void exports.closeRasterSource(sender, key);
    });
  }
  sources.set(id, { sender, ...source });
  // The renderer can have separate caches for the projected view and globe.
  // Bound the number of retained compressed sources across both views.
  const owned = [...sources].filter(([, entry]) => entry.sender === sender);
  if (owned.length > 4) await exports.closeRasterSource(sender, owned[0][0]);
  return id;
};

exports.closeRasterSource = async (sender, id) => {
  const source = sources.get(id);
  if (source?.sender !== sender) return;
  sources.delete(id);
  await source.tiff?.close();
};

exports.readRasterWindow = async (sender, id, requested) => {
  const source = sources.get(id);
  if (!source || source.sender !== sender) throw Error('影像源已关闭');
  const { x, y, w, h, width, height } = requested;
  if (![x, y, w, h, width, height].every(Number.isSafeInteger) ||
      x < 0 || y < 0 || Math.min(w, h, width, height) <= 0 || Math.max(width, height) > 2048)
    throw Error('影像窗口无效');
  sources.delete(id);
  sources.set(id, source);
  if (source.bitmap) {
    const bitmap = nativeBitmap(source.bitmap);
    return bitmap.extract({ left: x, top: y, width: w, height: h })
      .resize(width, height, { fit: 'fill' }).png().toBuffer();
  }
  const { tiff } = source, base = await tiff.getImage(), bw = base.getWidth(), bh = base.getHeight();
  if (x + w > bw || y + h > bh) throw Error('影像窗口超出原图');
  // Use a native overview where the requested edges align with its pixels.
  // Otherwise the full-resolution directory preserves the exact tile edges.
  let image = await overviewFor(tiff, base, bw * width / w, bh * height / h);
  let window = [x, y, x + w, y + h].map((value, i) => value * (i % 2 ? image.getHeight() / bh : image.getWidth() / bw));
  if (!window.every(Number.isInteger)) { image = base; window = [x, y, x + w, y + h]; }
  if (typeof source.bytes === 'string' && image === base && canReadGrayStrips(image)) {
    const result = await linkedWindow(source.bytes, window, width, height, { grayStrips: true });
    return grayStripPNG(result.values, result.width, result.height);
  }
  if (source.stretch) {
    const result = typeof source.bytes === 'string' && image === base
      ? await linkedWindow(source.bytes, window, width, height, { stretch: source.stretch })
      : await readMonochrome(image, window, width, height, source.stretch);
    return monochromePNG(result.values, result.width, result.height, result.stretch);
  }
  return tiffPNG(image, source.bytes, width, height, window, image === base);
};

exports.decodeGeoTIFF = async function (data, mode = 'image') {
  const { tiff, bytes } = await openTIFF(data);
  try {
    const image = await tiff.getImage(),
      w = image.getWidth(),
      h = image.getHeight();
    const keys = image.getGeoKeys() || {},
      origin = image.getOrigin(),
      res = image.getResolution();
    if (!res.slice(0, 2).every((n) => Number.isFinite(n) && n !== 0)) throw Error('GeoTIFF 缺少有效的地理比例信息');
    const geo = { origin, resolution: res, keys, size: [w, h],
      transform: image.getFileDirectory().ModelTransformation
        ? Array.from(image.getFileDirectory().ModelTransformation) : null };
    if (mode === 'terrain') {
      if (image.getSamplesPerPixel() !== 1) throw Error('地形 GeoTIFF 必须包含一个高程波段');
      const values = await image.readRasters({ samples: [0], interleave: true });
      return { geo, values, noData: image.getGDALNoData() };
    }
    let sx = res[0],
      sy = res[1];
    if (keys.GTModelTypeGeoKey === 2) {
      const lat = origin[1] + (sy * h) / 2;
      sx *= 111319.490793 * Math.cos((lat * Math.PI) / 180);
      sy *= 111319.490793;
    } else {
      const units = keys.ProjLinearUnitsGeoKey || 9001,
        factor = { 9001: 1, 9002: 0.3048, 9003: 1200 / 3937 }[units];
      if (!factor) throw Error('暂不支持此 GeoTIFF 坐标单位：' + units);
      sx *= factor;
      sy *= factor;
    }
    const ratio = Math.min(1, 4096 / Math.max(w, h), Math.sqrt(16e6 / (w * h))),
      width = Math.max(1, Math.round(w * ratio)),
      height = Math.max(1, Math.round(h * ratio));
    const overview = await overviewFor(tiff, image, width, height);
    const largeMonochrome = typeof bytes === 'string' && image.getSamplesPerPixel() === 1 &&
      overview === image && w * h > 64e6;
    const grayStrips = largeMonochrome && canReadGrayStrips(image);
    const numericMonochrome = largeMonochrome && (image.getBitsPerSample() > 8 || image.getSampleFormat() !== 1);
    const previewScale = Math.min(1, 2048 / Math.max(width, height));
    const thumbnail = grayStrips || numericMonochrome ? await linkedWindow(bytes, undefined,
      grayStrips ? Math.max(1, Math.round(width * previewScale)) : width,
      grayStrips ? Math.max(1, Math.round(height * previewScale)) : height, { grayStrips }) : null;
    const preview = grayStrips ? grayStripPNG(thumbnail.values, thumbnail.width, thumbnail.height)
      : thumbnail ? monochromePNG(thumbnail.values, thumbnail.width, thumbnail.height, thumbnail.stretch)
      : await tiffPNG(overview, bytes, width, height, undefined, overview === image);
    return {
      data: 'data:image/png;base64,' + preview.toString('base64'),
      size: thumbnail ? { width: thumbnail.width, height: thumbnail.height } : { width, height },
      stretch: thumbnail?.stretch,
      widthM: Math.abs(sx * w),
      heightM: Math.abs(sy * h),
      geo,
      rotation: 0,
    };
  } finally {
    await tiff.close();
  }
};
