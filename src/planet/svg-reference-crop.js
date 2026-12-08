import { referenceCorners } from '../editor/geometry/reference-transform.js';
import { referenceMarkup } from '../editor/render/reference.js';

export function referenceCropBounds(reference, box) {
  const points = reference.projectionMesh?.points || referenceCorners(reference);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const x = Math.max(box.x, left), y = Math.max(box.y, top);
  const w = Math.min(box.x + box.w, right) - x, h = Math.min(box.y + box.h, bottom) - y;
  if (!(w > 0 && h > 0)) return null;
  const epsilon = 0.002;
  const whole = !box.polarPolygon && left >= box.x - epsilon && top >= box.y - epsilon &&
    right <= box.x + box.w + epsilon && bottom <= box.y + box.h + epsilon;
  return { x, y, w, h, whole };
}

export function clipPlanarReference(reference, box, bounds = referenceCropBounds(reference, box)) {
  if (!bounds) return null;
  if (bounds.whole) return reference;
  if (reference.rotation || reference.shearX || reference.shearY || reference.flipX || reference.flipY)
    return cropAffineReference(reference, box);
  const { x, y, w, h } = bounds;
  const crop = reference.crop || { x: 0, y: 0, w: 1, h: 1 };
  return { ...reference, x, y, width: w, height: h, crop: {
    x: crop.x + (x - reference.x) / reference.width * crop.w,
    y: crop.y + (y - reference.y) / reference.height * crop.h,
    w: w / reference.width * crop.w,
    h: h / reference.height * crop.h,
  } };
}

// Keep both the canonical vector source and its decoration-only preview as
// SVG. Cropping an affine reference's unrotated rectangle changes the image
// transform; rendering it to a bitmap instead loses detail at planet zooms.
export function cropAffineReference(reference, box) {
  const corners=referenceCorners(reference),
    x=Math.max(box.x,Math.min(...corners.map(q=>q.x))),
    y=Math.max(box.y,Math.min(...corners.map(q=>q.y))),
    width=Math.min(box.x+box.w,Math.max(...corners.map(q=>q.x)))-x,
    height=Math.min(box.y+box.h,Math.max(...corners.map(q=>q.y)))-y;
  if(!(width>0&&height>0))return null;
  const wrap=content=>`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">${content}</svg>`;
  const markup=reference.svgMarkup?.replace(/<svg\b([^>]*)>/,(_tag,attrs)=>{
    const match=/\bviewBox\s*=\s*["']([^"']*)["']/i.exec(attrs),
      values=match?.[1].trim().split(/[\s,]+/).map(Number),
      original=values?.length===4&&values.every(Number.isFinite)?values:[0,0,reference.width,reference.height],
      crop=reference.crop||{x:0,y:0,w:1,h:1},
      view=[original[0]+original[2]*crop.x,original[1]+original[3]*crop.y,original[2]*crop.w,original[3]*crop.h];
    const rest=attrs.replace(/\s(?:x|y|width|height|viewBox|preserveAspectRatio)\s*=\s*(?:"[^"]*"|'[^']*')/gi,'');
    return `<svg${rest} x="${reference.x}" y="${reference.y}" width="${reference.width}" height="${reference.height}" viewBox="${view.join(' ')}" preserveAspectRatio="none" overflow="hidden">`;
  });
  const svgMarkup=markup?wrap(referenceMarkup({...reference,opacity:1,exportVectorMarkup:markup},'')):null,
    preview=wrap(referenceMarkup({...reference,opacity:1},reference.data));
  const next={...reference,x,y,width,height,rotation:0,shearX:0,shearY:0,flipX:false,flipY:false,
    ...(svgMarkup?{svgMarkup}:{}),data:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(preview)};
  delete next.previewData;delete next.rasterData;delete next.rasterSource;
  delete next.crop;delete next.clipPolygon;delete next.svgSignature;
  return next;
}
