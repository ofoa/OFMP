import { parseSVG, sanitizeSVG } from "../editor/import/import.js";
import { referenceMarkup } from "../editor/render/reference.js";
import { referenceCropBounds } from './svg-reference-crop.js';
import {
  referenceAxes,
  referenceCorners,
} from "../editor/geometry/reference-transform.js";

// Rasterize only rotated images or SVG decorations. Axis-aligned images retain
// their original data and are cropped through a normalized source rectangle.
export async function prepareCropReferences(
  project,
  box,
  update,
  materialize = null,
) {
  const references = [];
  const candidates = project.references.flatMap((ref) => {
    if (
      box.x + box.w <= project.extent.width ||
      (!ref.rotation &&
        !ref.shearX &&
        !ref.shearY &&
        !ref.flipX &&
        !ref.flipY &&
        ref.kind !== "vector")
    )
      return [ref];
    return [ref, { ...ref, x: ref.x + project.extent.width }];
  });
  for (let index = 0; index < candidates.length; index++) {
    const ref = candidates[index];
    if (ref.projectionMesh) {
      const bounds = referenceCropBounds(ref, box);
      if (!bounds) continue;
      const { x, y, w, h } = bounds;
      if (materialize) {
        const materialized = await materialize(ref, {
            x,
            y,
            w,
            h,
            ...(box.polarPolygon ? { polarPolygon: box.polarPolygon } : {}),
          }),
          next = {
            ...ref,
            x,
            y,
            width: w,
            height: h,
            kind: "image",
            rotation: 0,
            shearX: 0,
            shearY: 0,
            flipX: false,
            flipY: false,
          };
        for (const key of [
          "projectionMesh",
          "projectionSource",
          "groundTransformed",
          "groundSourceMasks",
          "geographicCutouts",
          "crop",
          "previewData",
          "rasterData",
          "rasterSource",
          "svgMarkup",
          "svgSignature",
          "geo",
          "planetPosition",
          "planetWidth",
          "planetHeight",
        ])
          delete next[key];
        Object.assign(next, materialized);
        references.push(next);
        await update(
          15 + (40 * (index + 1)) / candidates.length,
          "裁剪地理底图",
        );
        continue;
      }
      const scale = Math.min(2048 / w, 2048 / h);
      const image = new Image();
      image.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.ceil(w * scale))}" height="${Math.max(1, Math.ceil(h * scale))}" viewBox="${x} ${y} ${w} ${h}">${referenceMarkup({ ...ref, opacity: 1 }, ref.previewData || ref.data)}</svg>`,
        );
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      const next = {
        ...ref,
        x,
        y,
        width: w,
        height: h,
        rotation: 0,
        shearX: 0,
        shearY: 0,
        flipX: false,
        flipY: false,
        kind: "image",
        data: canvas.toDataURL("image/png"),
      };
      for (const key of [
        "projectionMesh",
        "projectionSource",
        "groundTransformed",
        "groundSourceMasks",
        "geographicCutouts",
        "crop",
        "previewData",
        "rasterData",
        "rasterSource",
        "svgMarkup",
        "svgSignature",
      ])
        delete next[key];
      references.push(next);
      await update(
        15 + (40 * (index + 1)) / candidates.length,
        "裁剪重投影图片",
      );
      continue;
    }
    if (
      !ref.rotation &&
      !ref.shearX &&
      !ref.shearY &&
      !ref.flipX &&
      !ref.flipY &&
      ref.kind !== "vector"
    ) {
      references.push(ref);
      continue;
    }
    const axes = referenceAxes(ref);
    const cx = ref.x + ref.width / 2,
      cy = ref.y + ref.height / 2;
    const corners = referenceCorners(ref);
    const x = Math.max(box.x, Math.min(...corners.map((q) => q.x))),
      y = Math.max(box.y, Math.min(...corners.map((q) => q.y)));
    const w = Math.min(box.x + box.w, Math.max(...corners.map((q) => q.x))) - x,
      h = Math.min(box.y + box.h, Math.max(...corners.map((q) => q.y))) - y;
    if (w <= 0 || h <= 0) continue;
    let data = ref.previewData || ref.data;
    if (ref.kind === "vector" && ref.svgMarkup) {
      const document = parseSVG(ref.svgMarkup);
      document
        .querySelectorAll("[data-ofmp-source]")
        .forEach((element) => element.remove());
      data =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(sanitizeSVG(document));
    }
    const image = new Image();
    image.src = data;
    await image.decode();
    const scale = Math.min(
      4096 / w,
      4096 / h,
      image.width / ref.width,
      image.height / ref.height,
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.translate(cx - x, cy - y);
    ctx.transform(axes.a, axes.b, axes.c, axes.d, 0, 0);
    const crop = ref.crop || { x: 0, y: 0, w: 1, h: 1 };
    ctx.drawImage(
      image,
      crop.x * image.width,
      crop.y * image.height,
      crop.w * image.width,
      crop.h * image.height,
      -ref.width / 2,
      -ref.height / 2,
      ref.width,
      ref.height,
    );
    const next = {
      ...ref,
      data: canvas.toDataURL("image/png"),
      x,
      y,
      width: w,
      height: h,
      rotation: 0,
      shearX: 0,
      shearY: 0,
      flipX: false,
      flipY: false,
      kind: "image",
    };
    delete next.previewData;
    delete next.rasterData;
    delete next.rasterSource;
    delete next.svgMarkup;
    delete next.svgSignature;
    delete next.crop;
    references.push(next);
    await update(
      15 + (40 * (index + 1)) / candidates.length,
      "裁剪图片与 SVG 装饰",
    );
  }
  return { ...project, references };
}
