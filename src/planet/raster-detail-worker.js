import { paintProjectedRasterWindow } from './raster-detail-projection.js';

self.onmessage = ({ data: { projection, window, plan, input } }) => {
  const output = new Uint8ClampedArray(window.width * window.height * 4);
  paintProjectedRasterWindow(projection, window, plan, input, output);
  self.postMessage(output, [output.buffer]);
};
