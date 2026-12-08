import { projectedReferenceMarkup } from '../../planet/reference-projection.js';
import { referenceMatrix } from '../geometry/reference-transform.js';

export function updateReferenceImage(element, reference, url) {
  if (element?.localName !== 'image' || element.getAttribute('href') !== url ||
      element.dataset.referenceId !== String(reference.id) || reference.projectionMesh ||
      reference.exportVectorMarkup || reference.crop || reference.rasterDetail || reference.clipPolygon?.length >= 3) return false;
  for (const [name, value] of Object.entries({
    x: reference.x, y: reference.y, width: reference.width, height: reference.height,
    opacity: reference.opacity, transform: referenceMatrix(reference),
  })) {
    if (element.getAttribute(name) !== String(value)) element.setAttribute(name, value);
  }
  return true;
}

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

function rasterDetailMarkup(r, url, transform) {
  const { url: detail, window: { u, v, du, dv } } = r.rasterDetail;
  const crop = r.crop || { x: 0, y: 0, w: 1, h: 1 };
  const id = `ofmp-raster-detail-${String(r.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  // Place images in map coordinates. Very small normalized SVG image sizes
  // round to zero in Chromium before the map's large zoom transform applies.
  const width = r.width / crop.w, height = r.height / crop.h;
  const x = r.x - crop.x * width, y = r.y - crop.y * height;
  const dx = x + u * width, dy = y + v * height, dw = du * width, dh = dv * height;
  const rectangle = (a, b, w, h) => `M${a} ${b}h${w}v${h}h${-w}Z`;
  const clip = rectangle(r.x, r.y, r.width, r.height);
  const path = clip + ' ' + rectangle(dx, dy, dw, dh);
  return `<g data-reference-id="${escape(r.id)}" opacity="${r.opacity}" transform="${transform}"><defs>
    <clipPath id="${id}-bounds"><path d="${clip}"/></clipPath>
    <clipPath id="${id}-overview"><path d="${path}" clip-rule="evenodd"/></clipPath></defs>
    <g clip-path="url(#${id}-bounds)">
      <image href="${escape(url)}" x="${x}" y="${y}" width="${width}" height="${height}" clip-path="url(#${id}-overview)" preserveAspectRatio="none"/>
      <image data-raster-detail="true" href="${escape(detail)}" x="${dx}" y="${dy}" width="${dw}" height="${dh}" preserveAspectRatio="none"/>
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
