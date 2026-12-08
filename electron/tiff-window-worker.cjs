const { parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');
const { readMonochrome, readGrayStrips } = require('./tiff-window.cjs');

const files = new Map();
let queue = Promise.resolve();

parentPort.on('message', request => {
  queue = queue.then(async () => {
    const { id, file, directory, window, width, height, stretch, grayStrips } = request;
    try {
      if (!files.has(file)) {
        const { fromFile } = await import('geotiff');
        files.set(file, { tiff: await fromFile(file) });
        if (files.size > 2) {
          const oldest = files.keys().next().value;
          const entry = files.get(oldest);
          await entry.tiff.close();
          await entry.fd?.close();
          files.delete(oldest);
        }
      }
      const entry = files.get(file), image = await entry.tiff.getImage(directory);
      if (grayStrips) entry.fd ??= await fs.open(file, 'r');
      const result = grayStrips
        ? await readGrayStrips(image, entry.fd, window, width, height)
        : await readMonochrome(image, window, width, height, stretch);
      parentPort.postMessage({ id, result }, [result.values.buffer]);
    } catch (error) { parentPort.postMessage({ id, error: error.message }); }
  });
});
