import { projectedReferenceMarkup } from '../../planet/reference-projection.js';
import { referenceMatrix } from '../geometry/reference-transform.js';

export function updateReferenceImage(element, reference, url) {
  // A reference with an active detail window is a small group rather than a
  // single <image>.  Rebuilding its markup would re-insert the whole embedded
  // bitmap (tens of megabytes of base64) and force Chromium to parse and decode
  // it again on every zoom step, so patch the existing nodes instead.
  if (reference.rasterDetail) return patchRasterDetail(element, reference, url);
  if (element?.localName !== 'image' ||
      element.dataset.referenceId !== String(reference.id) || reference.projectionMesh ||
      reference.exportVectorMarkup || reference.crop || reference.clipPolygon?.length >= 3) return false;
  // Swapping in a source that is not decoded yet blanks the image for a frame;
  // decode it first and keep painting the current one until then.
  if (element.getAttribute('href') !== url) queueReferenceSource(element, url);
  for (const [name, value] of Object.entries({
    x: reference.x, y: reference.y, width: reference.width, height: reference.height,
    opacity: reference.opacity, transform: referenceMatrix(reference),
  })) {
    if (element.getAttribute(name) !== String(value)) element.setAttribute(name, value);
  }
  return true;
}

function queueReferenceSource(element, url) {
  const swap = () => {
    if (element.isConnected !== false && element.getAttribute('href') !== url)
      element.setAttribute('href', url);
  };
  if (typeof Image !== 'function') { swap(); return; }
  const probe = new Image();
  probe.src = url;
  if (typeof probe.decode !== 'function') { swap(); return; }
  probe.decode().then(swap, swap);
}

// Geometry of one raster-detail reference, shared by the markup generator and
// the in-place patcher so both always describe the same rectangle.
function rasterDetailGeometry(r, detail) {
  const { url: detailUrl, window: { u, v, du, dv } } = detail;
  const crop = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  // Place images in map coordinates. Very small normalized SVG image sizes
  // round to zero in Chromium before the map's large zoom transform applies.
  const width = r.width / crop.w, height = r.height / crop.h;
  const x = r.x - crop.x * width, y = r.y - crop.y * height;
  const rectangle = (a, b, w, h) => `M${a} ${b}h${w}v${h}h${-w}Z`;
  const clip = rectangle(r.x, r.y, r.width, r.height);
  return {
    detailUrl, width, height, x, y,
    dx: x + u * width, dy: y + v * height, dw: du * width, dh: dv * height,
    clip, path: clip + ' ' + rectangle(x + u * width, y + v * height, du * width, dv * height),
  };
}

function patchRasterDetail(element, reference, url) {
  const detail = reference.rasterDetail;
  if (!detail?.url || !detail.window) return false;
  if (element?.localName !== 'g' || element.dataset.referenceId !== String(reference.id)) return false;
  const defs = element.firstElementChild, group = defs?.nextElementSibling;
  const [boundsPath, overviewPath] = defs?.localName === 'defs' ? defs.querySelectorAll('path') : [];
  const images = group?.localName === 'g' ? group.querySelectorAll('image') : [];
  const base = images[0], detailImage = images[1];
  if (!boundsPath || !overviewPath || images.length !== 2 || !base
      || detailImage?.dataset.rasterDetail !== 'true') return false;
  const geometry = rasterDetailGeometry(reference, detail);
  const set = (node, attributes) => {
    for (const [name, value] of Object.entries(attributes))
      if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
  };
  const id = `ofmp-raster-detail-${String(reference.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  set(element, { opacity: reference.opacity, transform: referenceMatrix(reference) });
  set(boundsPath, { d: geometry.clip });
  set(overviewPath, { d: geometry.path });
  if (group.getAttribute('clip-path') !== `url(#${id}-bounds)`) group.setAttribute('clip-path', `url(#${id}-bounds)`);
  set(base, {
    href: url, x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height,
    'clip-path': `url(#${id}-overview)`,
  });
  set(detailImage, {
    href: geometry.detailUrl, x: geometry.dx, y: geometry.dy, width: geometry.dw, height: geometry.dh,
  });
  return true;
}

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

function rasterDetailMarkup(r, url, transform) {
  const id = `ofmp-raster-detail-${String(r.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const { width, height, x, y, dx, dy, dw, dh, clip, path, detailUrl } = rasterDetailGeometry(r, r.rasterDetail);
  return `<g data-reference-id="${escape(r.id)}" opacity="${r.opacity}" transform="${transform}"><defs>
    <clipPath id="${id}-bounds"><path d="${clip}"/></clipPath>
    <clipPath id="${id}-overview"><path d="${path}" clip-rule="evenodd"/></clipPath></defs>
    <g clip-path="url(#${id}-bounds)">
      <image href="${escape(url)}" x="${x}" y="${y}" width="${width}" height="${height}" clip-path="url(#${id}-overview)" preserveAspectRatio="none"/>
      <image data-raster-detail="true" href="${escape(detailUrl)}" x="${dx}" y="${dy}" width="${dw}" height="${dh}" preserveAspectRatio="none"/>
    </g></g>`;
}

export function referenceMarkup(r, url) {
  if (r.projectionMesh) return `<g data-reference-id="${escape(r.id)}">${projectedReferenceMarkup(r, url, escape)}</g>`;
  const transform = referenceMatrix(r);
  const common = `x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" opacity="${r.opacity}" transform="${transform}"`;
  const image = r.rasterDetail ? rasterDetailMarkup(r, url, transform) : r.exportVectorMarkup
    ? `<g data-reference-id="${escape(r.id)}" opacity="${r.opacity}" transform="${transform}">${r.exportVectorMarkup}</g>`
    : r.crop
    ? `<svg data-reference-id="${escape(r.id)}" ${common} viewBox="${r.crop.x} ${r.crop.y} ${r.crop.w} ${r.crop.h}" preserveAspectRatio="none" overflow="hidden"><image href="${escape(url)}" x="0" y="0" width="1" height="1" preserveAspectRatio="none"/></svg>`
    : `<image data-reference-id="${escape(r.id)}" href="${escape(url)}" ${common} preserveAspectRatio="none"/>`;
  if (r.clipPolygon?.length >= 3) {
    const id = `ofmp-reference-clip-${String(r.id || 'reference').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const points = r.clipPolygon.map((q) => `${q.x},${q.y}`).join(' ');
    return `<defs><clipPath id="${id}" clipPathUnits="userSpaceOnUse"><polygon points="${points}"/></clipPath></defs><g clip-path="url(#${id})">${image}</g>`;
  }
  return image;
}
