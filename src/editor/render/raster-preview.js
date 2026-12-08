// Preserve source bytes for export; cap the editor's decoded texture independently.
//
// SVGs need a separate path here.  A small but very detailed SVG can occupy a
// large amount of native memory in Chromium because the renderer retains its
// parsed vector scene.  The editor may therefore request a raster preview even
// when the SVG's intrinsic dimensions are below the usual bitmap cap.
export function rasterPreviewSize(size, options = {}) {
  const maxDimension = options.maxDimension ?? 4096;
  const maxPixels = options.maxPixels ?? 16e6;
  const requestedScale = Math.max(1, options.scale ?? 1);
  const ratio = Math.min(
    requestedScale,
    maxDimension / Math.max(size.width, size.height),
    Math.sqrt(maxPixels / Math.max(1, size.width * size.height)),
  );
  return { width: Math.max(1, Math.round(size.width * ratio)), height: Math.max(1, Math.round(size.height * ratio)), ratio };
}

export async function rasterPreviewBlob(data, size, options = {}) {
  const { width, height, ratio } = rasterPreviewSize(size, options);
  if (!options.force && ratio === 1) return null;
  // `fetch(data:)` decodes straight into a Blob. Avoid an enormous transient
  // UTF-16 atob string and the copied Uint8Array for every SVG preview.
  let blob = data;
  if (!(blob instanceof Blob)) {
    const response = await fetch(data);
    if (!response.ok) throw Error('无法读取图片预览源');
    blob = await response.blob();
  }
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'high',
  });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  try {
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

export async function rasterPreview(data, size, options) {
  const blob = await rasterPreviewBlob(data, size, options);
  if (!blob) return null;
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || Error('无法生成图片预览'));
    reader.readAsDataURL(blob);
  });
}
