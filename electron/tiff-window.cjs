const nativePixelBudget = 16 * 1024 * 1024;

exports.monochromePNG = function monochromePNG(values, width, height, { maximum, noData }) {
  const { nativeImage } = require('electron');
  const bitmap = Buffer.alloc(width * height * 4), normalization = Math.log1p(maximum);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === noData || !Number.isFinite(value)) continue;
    const shade = 255 - Math.round(255 * Math.min(1, Math.log1p(Math.max(0, value)) / normalization));
    bitmap[i * 4] = bitmap[i * 4 + 1] = bitmap[i * 4 + 2] = shade;
    bitmap[i * 4 + 3] = 255;
  }
  return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
};

exports.canReadGrayStrips = function canReadGrayStrips(image) {
  const tags = image.getFileDirectory();
  return !image.isTiled && image.getSamplesPerPixel() === 1 && image.getSampleFormat() === 1 &&
    image.getBitsPerSample() === 8 && (tags.Compression ?? 1) === 1 &&
    (tags.Orientation ?? 1) === 1 && (tags.FillOrder ?? 1) === 1 && (tags.Predictor ?? 1) === 1 &&
    [0, 1].includes(tags.PhotometricInterpretation);
};

exports.grayStripPNG = function grayStripPNG(values, width, height) {
  const { nativeImage } = require('electron');
  const bitmap = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    bitmap[i * 4] = bitmap[i * 4 + 1] = bitmap[i * 4 + 2] = values[i];
    bitmap[i * 4 + 3] = 255;
  }
  return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
};

// An uncompressed scanline TIFF supports direct byte-range reads. For
// reduced levels, sample inside each output pixel instead of decoding all
// native scanlines. At native resolution every original byte is retained.
exports.readGrayStrips = async function readGrayStrips(image, file, window, width, height) {
  const sourceWidth = image.getWidth(), rowsPerStrip = image.getTileHeight();
  const { StripOffsets, StripByteCounts, PhotometricInterpretation } = image.getFileDirectory();
  const [x, y, right, bottom] = window || [0, 0, sourceWidth, image.getHeight()];
  const spanX = right - x, spanY = bottom - y;
  const samplesX = Math.max(1, Math.min(3, Math.floor(spanX / width)));
  const samplesY = Math.max(1, Math.min(3, Math.floor(spanY / height)));
  const noData = image.getGDALNoData(), invert = PhotometricInterpretation === 0;
  const columns = Array.from({ length: width * samplesX }, (_, i) =>
    Math.floor((i + 0.5) * spanX / (width * samplesX)));
  const values = new Float32Array(width * height);
  async function readRow(row) {
    const strip = Math.floor(row / rowsPerStrip);
    const offset = (row % rowsPerStrip) * sourceWidth + x;
    if (offset + spanX > StripByteCounts[strip]) throw Error('Incomplete TIFF scanline');
    const buffer = Buffer.allocUnsafe(spanX);
    const { bytesRead } = await file.read(buffer, 0, spanX, StripOffsets[strip] + offset);
    if (bytesRead !== spanX) throw Error('Incomplete TIFF scanline');
    return buffer;
  }
  const batch = 12;
  for (let start = 0; start < height; start += batch) {
    await Promise.all(Array.from({ length: Math.min(batch, height - start) }, async (_, i) => {
      const row = start + i;
      const rows = await Promise.all(Array.from({ length: samplesY }, (_, sample) =>
        readRow(y + Math.floor((row + (sample + 0.5) / samplesY) * spanY / height))));
      for (let col = 0; col < width; col++) {
        let sum = 0, count = 0;
        for (const pixels of rows) for (let k = 0; k < samplesX; k++) {
          const value = pixels[columns[col * samplesX + k]];
          if (value === noData) continue;
          sum += value;
          count++;
        }
        const gray = count ? Math.round(sum / count) : NaN;
        values[row * width + col] = invert ? 255 - gray : gray;
      }
    }));
  }
  return { values, width, height };
};

// A tiled TIFF without reduced-resolution IFDs cannot provide a true
// overview without decoding the entire image. Sample a bounded grid of
// native tiles. Pan/zoom only requests complete windows once they are small.
async function sampledOverview(image, window, width, height, noData) {
  const [left, top, right, bottom] = window;
  const tileWidth = image.getTileWidth(), tileHeight = image.getTileHeight();
  const values = new Float32Array(width * height);
  const { getDecoder } = await import('geotiff');
  const decoder = await getDecoder(image.getFileDirectory());
  const compressed = new Map(), averages = new WeakMap();
  const pool = { decode: async (directory, bytes) => {
    if (bytes.byteLength > 1536) return decoder.decode(directory, bytes);
    const key = Buffer.from(bytes).toString('base64');
    if (!compressed.has(key)) {
      if (compressed.size >= 32) compressed.delete(compressed.keys().next().value);
      compressed.set(key, decoder.decode(directory, bytes));
    }
    return compressed.get(key);
  } };
  const tileMeans = new Map();
  const tileMean = async (x, y) => {
    const fullTile = x + tileWidth <= image.getWidth() && y + tileHeight <= image.getHeight();
    const native16 = image.getBitsPerSample() === 16 && image.getSampleFormat() === 1 && image.littleEndian;
    const buffer = fullTile && native16 && (await image.getTileOrStrip(x / tileWidth, y / tileHeight, 0, pool)).data;
    if (buffer && averages.has(buffer)) return averages.get(buffer);
    const source = buffer ? new Uint16Array(buffer) : await image.readRasters({ samples: [0], interleave: true,
      window: [x, y, Math.min(image.getWidth(), x + tileWidth), Math.min(image.getHeight(), y + tileHeight)] });
    let sum = 0, count = 0;
    for (let offset = 0; offset < source.length; offset += 17) {
      const value = source[offset];
      if (value !== noData && Number.isFinite(value)) { sum += value; count++; }
    }
    const mean = count ? sum / count : NaN;
    if (buffer) averages.set(buffer, mean);
    return mean;
  };
  const batch = 16;
  for (let start = 0; start < values.length; start += batch) {
    await Promise.all(Array.from({ length: Math.min(batch, values.length - start) }, async (_, offset) => {
      const index = start + offset, col = index % width, row = Math.floor(index / width);
      const x = Math.floor((left + (col + 0.5) * (right - left) / width) / tileWidth) * tileWidth;
      const y = Math.floor((top + (row + 0.5) * (bottom - top) / height) / tileHeight) * tileHeight;
      const key = x + ':' + y;
      if (!tileMeans.has(key)) tileMeans.set(key, tileMean(x, y));
      values[index] = await tileMeans.get(key);
    }));
  }
  return values;
}

async function readMonochrome(image, window, width, height, stretch) {
  window ??= [0, 0, image.getWidth(), image.getHeight()];
  const [x, y, right, bottom] = window, area = (right - x) * (bottom - y);
  if (area > nativePixelBudget) {
    const ratio = Math.sqrt((stretch ? 512 : 1024) / (width * height));
    width = Math.min(width, Math.max(1, Math.round(width * ratio)));
    height = Math.min(height, Math.max(1, Math.round(height * ratio)));
    const noData = stretch?.noData ?? image.getGDALNoData();
    const values = await sampledOverview(image, window, width, height, noData);
    const maximum = Math.max(1, ...values.filter(Number.isFinite));
    stretch ??= { maximum: Math.max(100, maximum), noData };
    return { values, width, height, stretch };
  }
  const values = await image.readRasters({ samples: [0], interleave: true, window, width, height });
  return { values, width, height, stretch };
}

exports.readMonochrome = readMonochrome;
