import { selectionFrameMarkup } from '../render/selection-frame.js';
import { layerOpacity } from '../model/layer-opacity.js';
import { runProgress } from '../ui/progress.js';
import { showFloatingDialog } from '../ui/floating-dialog.js';
import { extractSVGText } from './svg-text.js';
import { isPlanet, earthLike, projectCoordinate } from '../../planet/coordinates.js';
import { groundFrame, groundTransform, localPlanetCoordinates, localReferenceTransform, rasterTransformFrame,
  referenceGrid, setLocalReferenceMesh } from '../../planet/ground-transform.js';
import { placeGeoTIFF } from '../../planet/geotiff.js';
import { separateSVGImages } from './svg-images.js';
import { parseSVG, svgSize, svgPixelWidth, sanitizeSVG, extractSVG } from './import.js';
import { convertScale, metresPerPixel, SOURCE_UNITS, MAP_UNITS } from './import-units.js';
import { addFeature, uid } from '../model/model.js';
import { migrateReferenceLayers, referenceVisible, referenceLocked, referenceLayerKey } from '../model/reference-layer.js';
import { clearNodeWindows } from '../geometry/node-window.js';
import { referencePoint, referenceLocal, referenceCorners, referenceHandleHit, referenceCursor as frameCursor } from '../geometry/reference-transform.js';
import { referenceControls as renderReferenceControls } from '../ui/reference-controls.js';
import { rasterPreview, rasterPreviewSize } from '../render/raster-preview.js';
import { openPDF, renderPDFPage } from './pdf-import.js';
import { readImportPreferences, rememberImportPreferences } from './import-preferences.js';
const $ = (id) => document.getElementById(id);
const encode = (text) =>
  'data:image/svg+xml;base64,' +
  btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''));
const readData = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(Error('无法读取图片'));
    r.readAsDataURL(file);
  });
const imageSize = (data) =>
  new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve({ width: i.naturalWidth, height: i.naturalHeight });
    i.onerror = () => reject(Error('图片无法解码'));
    i.src = data;
  });

export function refreshSVGReferences(p, visible = () => true,materialize=null) {
  const sources = new Map();
  for (const f of p.features) {
    const source = f.extensions?.svgSource;
    if (!source || !visible(f)) continue;
    if (!sources.has(source.refId)) sources.set(source.refId, new Map());
    // The reference itself applies the SVG group opacity once.
    sources.get(source.refId).set(source.key, layerOpacity(p, f.category));
  }
  for (const r of p.references) {
    if (!r.svgMarkup) continue;
    // A local planet workspace does not load every source element of a large
    // SVG. Absent, out-of-window elements are not deletions by the user.
    const values = new Map();
    for (const source of r.svgProjection?.retainedSources || r.svgRetainedSources || [])
      if (visible({category:source.category,extensions:{svgSource:{refId:r.id,key:source.key}}}))
        values.set(source.key,layerOpacity(p,source.category));
    for (const [key,opacity] of sources.get(r.id) || []) values.set(key,opacity);
    const signature = [...values]
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .map(([key, opacity]) => `${key}:${opacity}`)
      .join(',');
    if (r.svgSignature === signature) continue;
    const doc = parseSVG(r.svgMarkup);
    for (const el of doc.querySelectorAll('[data-ofmp-source]')) {
      const key = el.getAttribute('data-ofmp-source');
      if (!values.has(key)) el.remove();
      else {
        const opacity = values.get(key);
        if (opacity < 1) {
          const original = Number.parseFloat(el.style.opacity || el.getAttribute('opacity') || '1');
          el.style.opacity = String((Number.isFinite(original) ? original : 1) * opacity);
        }
      }
    }
    r.svgSignature = signature;
    const data=encode(sanitizeSVG(doc));
    if(r.svgProjection){
      // Source elements still use the original SVG's coordinates. A cropped
      // geographic reference must reproject them into its retained window;
      // assigning this full SVG to the local rectangle stretches it again.
      materialize?.(r,data).then(result=>{
        if(r.svgSignature===signature&&p.references.includes(r)){r.data=result;delete r.previewData;}
      }).catch(error=>{r.svgSignature=undefined;console.error('SVG 局部预览失败',error)});
    }else{r.data=data;delete r.previewData;}
  }
}

export function installImport({ getProject, getView = () => ({ x: 0, y: 0, w: 0, h: 0 }), planetAnchor, edit, onDone, notify, importProject, importTerrain }) {
  let pending = null,
    source = 'px',
    world = 'm';
  const mobile = document.documentElement.classList.contains('android-editor');
  if (mobile) {
    const dialog = $('importDialog');
    const heading = dialog.querySelector('.dialog-heading');
    const confirm = $('confirmImport');
    const cancel = heading.querySelector('[data-close]');
    const content = document.createElement('div');
    content.className = 'android-import-fields';
    content.append(...[...dialog.children].filter(item => item !== heading && item !== confirm));
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    cancel.textContent = '取消';
    cancel.className = 'cancel-settings';
    actions.append(cancel, confirm);
    dialog.classList.add('android-compact-form');
    dialog.append(content, actions);
  }
  async function bitmapPreview(data, size) {
    const options = mobile ? { maxDimension: 2048, maxPixels: 4e6 } : {};
    const previewData = await rasterPreview(data, size, options);
    const preview = rasterPreviewSize(size, options);
    return { previewData, rasterSource: { ...size, previewWidth: preview.width, previewHeight: preview.height } };
  }
  async function openMobileRaster(file) {
    if (window.desktop?.previewRaster && /^(image\/(png|jpeg|webp))$/.test(file.type))
      return openDataRaw(await readData(file), file.name);
    const url = URL.createObjectURL(file);
    try {
      const size = await imageSize(url);
      pending = { file, name: file.name, size, ...(await bitmapPreview(file, size)) };
      show();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function openDataRaw(data, name) {
    if (window.desktop?.previewRaster && /^data:image\/(?:png|jpeg|webp);base64,/.test(data)) {
      try {
        pending = { data, name, ...(await window.desktop.previewRaster(data)) };
        show();
        return;
      } catch {
        // Cross-platform builds can use Chromium when native image decoding
        // is unavailable for their architecture or this input format.
      }
    }
    const size = await imageSize(data);
    pending = { data, name, size, ...(await bitmapPreview(data, size)) };
    show();
  }
  const openData = (data, name) => runProgress('读取图片', () => openDataRaw(data, name));
  function show() {
    const [width, height] = pending.geo?.size || [pending.size.width, pending.size.height];
    $('importName').textContent = pending.name + ' · ' + width + ' × ' + height;
    $('svgOptions').hidden = !pending.doc;
    $('geoImportInfo').hidden = !pending.geo && !pending.rasterSource?.file;
    $('importPlacementRow').hidden = !!pending.geo;
    $('importPlacement').querySelector('[value=origin]').textContent =
      isPlanet(getProject()) ? '当前画面左上角' : '画布左上角';
    $('geoImportInfo').textContent = pending.rasterSource?.file
      ? '项目会链接到原始图片文件。请保留该文件以查看完整细节。'
      : pending.geo?.planetReprojected
      ? !earthLike(getProject().extensions.planet)
        ? '当前星球与地球不同，已保留原始经纬度并按当前星球重新投影。'
        : '已按经纬度定位并转换为当前星球投影。'
      : '已读取地理信息，无需指定比例尺。';
    $('importUnits').hidden = !!pending.geo;
    $('pdfImportOptions').hidden = !pending.pdf;
    if (pending.pdf) {
      const page = $('pdfImportPage');
      page.replaceChildren();
      for (let n = 1; n <= pending.pdf.numPages; n++) page.add(new Option('第 ' + n + ' 页', String(n)));
      page.value = String(pending.page || 1);
    }
    $('sourceUnit').querySelector('[value=width]') || $('sourceUnit').add(new Option('宽度', 'width'));
    $('sourceUnit').querySelector('[value=height]') || $('sourceUnit').add(new Option('高度', 'height'));
    const remembered = readImportPreferences(getProject(), localStorage);
    source = remembered.source;
    world = remembered.world;
    $('sourceUnit').value = source;
    $('worldUnit').value = world;
    $('importScale').value = String(remembered.scale);
    $('importPlacement').value = remembered.placement;
    showFloatingDialog($('importDialog'));
  }
  async function openRaw(file, terrain = false) {
    try {
      if (terrain && !/\.tiff?$/i.test(file.name) && file.type !== 'image/tiff')
        throw Error('请选择 GeoTIFF 地形文件');
      if (/\.ofmp$/i.test(file.name)) return await importProject(file);
      if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
        const original = parseSVG(await file.text());
        let missing = 0;
        for (const el of original.querySelectorAll('image')) {
          const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
          if (href && !href.startsWith('data:')) {
            try {
              const embedded = await window.desktop?.svgImage?.(window.desktop.filePath(file), href);
              if (embedded) {
                el.removeAttribute('xlink:href');
                el.setAttribute('href', embedded);
              } else missing++;
            } catch {
              missing++;
            }
          }
        }
        // Extract embedded images before sanitizing the vector document. Some
        // complex SVGs use image references inside <defs>/<use>; sanitizing
        // first can remove that reference and leave a selectable but empty
        // picture layer later in the import flow.
        // Split the source once and keep the vector document image-free. The
        // previous flow extracted a raster copy from a clone but built `doc`
        // from the untouched original, so every embedded <image> was retained
        // in both the SVG reference and the separate image reference.
        const vectorSource = original.cloneNode(true);
        const imageMarkup = separateSVGImages(vectorSource);
        const directImage = [...original.querySelectorAll('image')].find((element) => {
          if (element.closest('defs,clipPath,mask')) return false;
          const href = element.getAttribute('href') || element.getAttribute('xlink:href') || '';
          return /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif)(?:;charset=[\w-]+)?(?:;base64)?,/i.test(href);
        });
        const directImageData = directImage
          ? (directImage.getAttribute('href') || directImage.getAttribute('xlink:href') || '')
              .replace(/^data:image\/jpg([;,])/i, 'data:image/jpeg$1')
          : null;
        const doc = parseSVG(sanitizeSVG(vectorSource)),
          size = svgSize(doc);
        if (missing) notify('有 ' + missing + ' 张外部图片无法读取，请将图片嵌入 SVG 或放在 SVG 同目录下');
        pending = { name: file.name, doc, size, imageMarkup, directImageData, data: encode(sanitizeSVG(doc)) };
        show();
      } else if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        const pdf = await openPDF(file);
        try {
          pending = { name: file.name, pdf, page: 1, ...(await renderPDFPage(pdf, 1)) };
          show();
        } catch (error) {
          await pdf.destroy();
          throw error;
        }
      } else if (/\.tiff?$/i.test(file.name) || file.type === 'image/tiff') {
        if (!window.desktop?.decodeGeoTIFF) throw Error('GeoTIFF 需要在桌面版导入');
        const path = file.size >= 64 * 1024 * 1024 && window.desktop.filePath(file);
        const data = path ? null : await readData(file);
        const source = path ? { file: path } : data.split(',')[1];
        if (terrain && importTerrain) {
          importTerrain(file.name, data ?? (() => readData(file)), () => importRasterTIFF(file.name, source));
          return;
        }
        await importRasterTIFF(file.name, source);
      } else if (!mobile && file.size >= 64 * 1024 * 1024 && /\.(png|jpe?g|webp)$/i.test(file.name) &&
          window.desktop?.previewRaster && window.desktop.filePath(file)) {
        const sourcePath = window.desktop.filePath(file);
        const { size, previewData, rasterSource } = await window.desktop.previewRaster({ file: sourcePath });
        pending = { name: file.name, data: previewData, size, rasterSource: { ...rasterSource, file: sourcePath } };
        show();
      } else if (mobile) await runProgress('读取图片', () => openMobileRaster(file));
      else await openData(await readData(file), file.name);
    } catch (error) {
      notify('导入失败：' + error.message);
    }
  }
  async function importRasterTIFF(name, source) {
    const decoded = await window.desktop.decodeGeoTIFF(source);
    const [width, height] = decoded.geo.size;
    if (source.file || width > decoded.size.width || height > decoded.size.height) {
      if (!source.file) decoded.rasterData = source;
      decoded.rasterSource = { format: 'tiff', width, height,
        ...(source.file ? { file: source.file } : {}), ...(decoded.stretch ? { stretch: decoded.stretch } : {}),
        previewWidth: decoded.size.width, previewHeight: decoded.size.height };
    }
    const placed = isPlanet(getProject())
      ? await runProgress('导入 GeoTIFF', (update) =>
          placeGeoTIFF(decoded, getProject().extensions.planet, notify, update),
        )
      : decoded;
    pending = { name, ...placed };
    if (isPlanet(getProject())) {
      pending.automatic = true;
      await $('confirmImport').onclick();
    } else show();
  }
  const open = (file) => runProgress('读取素材', () => openRaw(file));
  const terrainInput = document.createElement('input');
  Object.assign(terrainInput, { id: 'fileTerrainImport', type: 'file', accept: '.tif,.tiff,image/tiff', hidden: true });
  $('fileImport').after(terrainInput);
  terrainInput.onchange = () => {
    const file = terrainInput.files[0];
    terrainInput.value = '';
    if (file) runProgress('读取素材', () => openRaw(file, true));
  };
  $('import').onclick = () => $('fileImport').click();
  $('fileImport').onchange = (e) => {
    const file = e.target.files[0];
    if (file) open(file);
    e.target.value = '';
  };
  $('pdfImportPage').onchange = async () => {
    const target = pending;
    const page = +$('pdfImportPage').value;
    $('confirmImport').disabled = true;
    $('pdfImportPage').disabled = true;
    try {
      const rendered = await renderPDFPage(target.pdf, page);
      if (pending === target) {
        Object.assign(target, rendered, { page });
        $('importName').textContent = target.name + ' · 第 ' + page + ' 页';
      }
    } catch (error) {
      notify('PDF 页面读取失败：' + error.message);
      $('pdfImportPage').value = String(target.page);
    } finally {
      $('confirmImport').disabled = false;
      $('pdfImportPage').disabled = false;
    }
  };
  $('importDialog').addEventListener('close', () => {
    // HTMLDialogElement queues close events. An old close may arrive after
    // the next import has reopened this dialog; it must not dispose that data.
    if (!$('importDialog').open) releasePending(pending);
  });
  function releasePending(target) {
    target?.pdf?.destroy();
    if (pending === target) pending = null;
  }
  function sourcePixels(unit, target = pending) {
    const width = target.doc ? svgPixelWidth(target.doc) : target.size.width;
    return unit === 'width'
      ? width
      : unit === 'height'
        ? (width * target.size.height) / target.size.width
        : SOURCE_UNITS[unit];
  }
  for (const id of ['sourceUnit', 'worldUnit'])
    $(id).onchange = () => {
      const nextSource = $('sourceUnit').value,
        nextWorld = $('worldUnit').value,
        n = +$('importScale').value;
      if (Number.isFinite(n) && n > 0)
        $('importScale').value = Number(
          (
            (((n * MAP_UNITS[world]) / sourcePixels(source)) * sourcePixels(nextSource)) /
            MAP_UNITS[nextWorld]
          ).toPrecision(12),
        );
      source = nextSource;
      world = nextWorld;
    };
  $('confirmImport').onclick = () =>
    runProgress('导入素材', async (update) => {
      try {
        if (!pending) return;
        const target = pending;
        const { size, doc, name, geo, widthM, heightM } = target,
          n = +$('importScale').value;
        if (!geo && (!Number.isFinite(n) || n <= 0)) throw Error('比例必须大于 0');
        const factor = doc
            ? (((n * MAP_UNITS[world]) / sourcePixels(source, target)) * svgPixelWidth(doc)) / size.width
            : (n * MAP_UNITS[world]) / sourcePixels(source, target),
          width = geo ? widthM : size.width * factor,
          height = geo ? heightM : size.height * factor;
        if (![width, height].every((v) => Number.isFinite(v) && v > 0)) throw Error('导入尺寸无效');
        const id = uid();
        const placement = $('importPlacement').value;
        const view = getView();
        const position = target.planetPosition || (placement === 'view'
          ? { x: view.x + (view.w - width) / 2, y: view.y + (view.h - height) / 2 }
          : { x: 0, y: 0 });
        let skipped = 0;
        // A separated image from an SVG used to remain an SVG containing a
        // nested <image>. Chromium can display that in the DOM, but the map's
        // retained SVG scene is not reliable for nested image resources: the
        // layer exists and can be selected while its pixels are missing.
        // Rasterize the separated image once at import time so the image layer
        // has the same stable data path as a normal imported PNG.
        let separatedImageData = null;
        if (doc) {
          const imageMarkup = target.imageMarkup || separateSVGImages(doc);
          // Prefer the extracted SVG image document so multiple embedded
          // rasters are composited into one image reference. Using the first
          // direct <image> as a shortcut could silently drop the other images.
          separatedImageData = imageMarkup ? null : target.directImageData || null;
          if (!separatedImageData && imageMarkup) {
            const imageSVG = encode(imageMarkup);
            try {
              separatedImageData = await rasterPreview(imageSVG, size, {
                force: true,
                maxDimension: 4096,
                maxPixels: 16e6,
              });
            } catch {
              // Keep the sanitized SVG as a fallback for browsers that cannot
              // create an ImageBitmap from an SVG data URL. The image layer
              // must still be imported and remain editable as a reference.
              separatedImageData = imageSVG;
            }
            separatedImageData ||= imageSVG;
          }
        }
        await update(20, '创建素材与图层');
        const data = target.file ? await readData(target.file) : target.data;
        if (pending !== target || (!target.automatic && !$('importDialog').open)) return;
        const planet = !geo && isPlanet(getProject()) && getProject().extensions.planet;
        const frame = planet && groundFrame(planetAnchor(placement), planet);
        const northUp = point => {
          const geographic = frame.inverse(point);
          const projected = projectCoordinate(geographic.longitude, geographic.latitude, planet);
          return { ...projected, geographic: { ...projected, ...geographic } };
        };
        const placePoint = point => frame ? northUp({
          x: point.x - (placement === 'view' ? width / 2 : 0),
          y: point.y - (placement === 'view' ? height / 2 : 0),
        }) : { x: position.x + point.x, y: position.y + point.y };
        const placeReference = reference => {
          if (frame) {
            const points = referenceGrid({ ...reference, x: 0, y: 0 }, 16).map(placePoint);
            setLocalReferenceMesh(reference, points, 16);
          }
          return reference;
        };
        const ok = edit(() => {
          const p = getProject(),
            ref = {
              id,
              name: target.pdf ? name + ' · 第 ' + target.page + ' 页' : name,
              data,
              x: position.x,
              y: position.y,
              width,
              height,
              opacity: doc || target.automatic ? 1 : 0.6,
              visible: true,
              rotation: 0,
              locked: true,
              ...(target.previewData ? { previewData: target.previewData } : {}),
              ...(target.rasterSource ? { rasterSource: target.rasterSource } : {}),
              ...(target.rasterData ? { rasterData: target.rasterData } : {}),
              ...(target.planetPosition ? { planetPosition: { ...target.planetPosition } } : {}),
              ...(geo ? { planetWidth: widthM, planetHeight: heightM } : {}),
              ...(geo ? { geo } : {}),
            };
          if (doc) {
            const addSVGFeature = (category, points, options) => {
              const feature = addFeature(p, category, points, options);
              if (frame) feature.nodes.forEach((id, index) => {
                p.nodes[id].geographic = points[index].geographic;
              });
              return feature;
            };
            if (separatedImageData)
              p.references.push(placeReference({
                ...ref,
                id: uid(),
                name: name + ' · 图片',
                data: separatedImageData,
                locked: true,
                kind: 'image',
              }));
            ref.kind = 'vector';
            ref.data = encode(sanitizeSVG(doc));
            for (const el of doc.querySelectorAll('path,line,polyline,polygon,rect,circle,ellipse,text'))
              if (!el.closest('defs,clipPath,mask')) el.setAttribute('data-ofmp-source', uid());
            const result = extractSVG(doc);
            skipped = result.skipped;
            const tracked = new Set();
            for (const text of extractSVGText(doc)) {
              tracked.add(text.key);
              addSVGFeature('svg_text', [placePoint({ x: text.x * factor, y: text.y * factor })], {
                name: text.name,
                extensions: {
                  svgSource: { refId: id, key: text.key },
                  svgTextBox: Object.fromEntries(
                    Object.entries(text.bounds).map(([key, value]) => [key, value * factor]),
                  ),
                },
                style: { color: text.color },
                label: { sizePx: text.size * factor },
              });
            }
            for (let i = 0; i < result.paths.length; i++) {
              const key = result.sources[i];
              if (!key) continue;
              tracked.add(key);
              const points = result.paths[i].map((q) => placePoint({ x: q.x * factor, y: q.y * factor })),
                closed =
                  points.length >= 4 && Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y) < 1e-6;
              if (closed) points.pop();
              addSVGFeature('svg_path', points, {
                geometry: closed ? 'polygon' : 'line',
                name: '',
                extensions: { svgSource: { refId: id, key } },
                style: { ...result.styles[i], widthM: Math.max(0.1, (result.styles[i]?.widthM || 1) * factor) },
              });
            }
            // Unsupported decorative elements remain visible in the original reference.
            for (const el of doc.querySelectorAll('[data-ofmp-source]'))
              if (!tracked.has(el.getAttribute('data-ofmp-source'))) el.removeAttribute('data-ofmp-source');
            ref.svgMarkup = sanitizeSVG(doc);
          }
          p.references.push(placeReference(ref));
          if (!geo) rememberImportPreferences(p, { source, world, scale: n, placement });
          migrateReferenceLayers(p);
          refreshSVGReferences(p);
        });
        await update(90, '更新地图');
        if (ok) {
          if (!geo) rememberImportPreferences(getProject(), { source, world, scale: n, placement }, localStorage);
          releasePending(target);
          $('importDialog').close();
          onDone(doc ? null : id, placement);
          if (skipped) notify('素材已导入，复杂矢量装饰保留在底图中');
        }
      } catch (error) {
        notify(error.message);
      }
    });
  document.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    if ($('importDialog').open) return notify('请先完成当前素材的导入');
    open(e.dataTransfer.files[0]);
  });
  document.addEventListener('paste', (e) => {
    if (e.target.closest('input,textarea,[contenteditable]')) return;
    const image = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (image) {
      e.preventDefault();
      if (!$('importDialog').open) open(image.getAsFile());
    }
  });
  return { open, openData, chooseTerrain: () => terrainInput.click() };
}

export { referenceTransform, dragReference } from '../geometry/reference-transform.js';
const referenceSelectionFrame = ref => ref.groundTransformed && ref.projectionMesh
  ? rasterTransformFrame(ref.projectionMesh.points, ref.id) : ref;
export const referenceHit = (ref, point, scale, handles) => referenceHandleHit(referenceSelectionFrame(ref), point, scale, handles);
export const referenceCursor = (ref, handle) => frameCursor(referenceSelectionFrame(ref), handle);
export function referenceOverlay(p, id, scale) {
  const ref = p.references.find(ref => ref.id === id);
  if (!ref || !referenceVisible(p, ref) || referenceLocked(p, ref)) return '';
  const corners = referenceCorners(ref);
  const path = corners.map((q, i) => (i ? 'L' : 'M') + q.x + ' ' + q.y).join('') + 'Z';
  // SVG references use the same selection outline as images, but their
  // geometry remains editable through the SVG path features.  Showing image
  // transform handles here made SVG selection look like an image operation
  // and allowed accidental transforms of the source reference.
  if (ref.kind === 'vector' || ref.kind === 'svg' || ref.svgMarkup)
    return '<g data-reference-selection="'+ref.id+'" pointer-events="none"><path data-reference-outline d="'+path+'" fill="none" stroke="#426a58" stroke-width="'+(1/scale)+'" stroke-dasharray="'+(3/scale)+' '+(3/scale)+'"/></g>';
  return selectionFrameMarkup(referenceSelectionFrame(ref),scale);
}

export function syncReferenceVectors(p, before, after) {
  // Raster images cannot own imported SVG paths. Avoid scanning every map
  // feature on every pointer move for the common image-drag case.
  if ((after.kind === 'image' || after.kind == null) && !after.svgMarkup) return;
  mapReferenceVectorNodes(p, after.id, point => {
    const q = referenceLocal(before, point);
    return referencePoint(after, q.x / before.width * after.width, q.y / before.height * after.height);
  });
}
function mapReferenceVectorNodes(p, id, transform) {
  const ids = new Set(p.features.filter(f => f.extensions?.svgSource?.refId === id)
    .flatMap(f => [...f.nodes, ...(f.holes || []).flat()]));
  if (!ids.size) return;
  clearNodeWindows(p);
  for (const node of ids) Object.assign(p.nodes[node], transform(p.nodes[node]));
}
export function referenceControls(p, id, edit, select, toggleLock, host, onMemoryChange, view) {
  const ref = p.references.find(ref => ref.id === id);
  const coordinates = ref && localPlanetCoordinates(p);
  if (!coordinates) return renderReferenceControls(p, id, edit, select, syncReferenceVectors, host, onMemoryChange, undefined, view);
  const { frame, box, apply } = localReferenceTransform(ref, coordinates);
  const proxy = { ...box, rotation: 0, shearX: 0, shearY: 0, kind: ref.kind, locked: referenceLocked(p, ref) };
  return renderReferenceControls({ ...p, references: [proxy] }, id, edit, select, syncReferenceVectors, host, onMemoryChange, {
    frame,
    apply(options) {
      const map = apply(groundTransform(frame, coordinates.planet, options),
        options.destination ? coordinates.fromGeo(options.destination).x : undefined);
      if (ref.svgMarkup || ref.kind === 'vector') mapReferenceVectorNodes(p, id, map);
    },
  }, view);
}
