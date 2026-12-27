import { projectCategories } from '../model/model.js';
import { orderedGroups } from '../ui/layer-groups.js';
import { orderedLayers } from '../ui/layer-picker.js';
export const exportGroupName = (group) =>
  group === '路网' ? '道路' : group === '标记' ? '地名' : group === '矢量对象' ? 'SVG' : group;
export const defaultExportStroke = () => 5;
export const exportStroke = (project, options, layer) => options.widths?.[layer] ?? defaultExportStroke(project);
export function exportLayerTree(project) {
  const all = projectCategories(project),
    groups = orderedGroups(all).map((group) => ({
      id: group,
      name: exportGroupName(group),
      layers: orderedLayers(project, group).map((c) => ({
        id: c.id,
        name: c.name,
      })),
    }));
  const indexed = new Set(
    project.features.filter((f) => f.extensions?.svgSource).map((f) => f.extensions.svgSource.refId),
  );
  const images = (project.references || []).filter((r) => !r.svgMarkup || !indexed.has(r.id));
  if (images.length)
    groups.push({
      id: '图片',
      name: '图片',
      layers: images.map((r) => ({
        id: 'reference:' + r.id,
        name: r.name || '图片',
      })),
    });
  return groups;
}
const clamp = (value, min, max, fallback) =>
  Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
export function exportPreferences(project, saved = {}, currentZoom = 16) {
  const mode = (kind) => {
    const old = saved[kind] || {};
    return {
      format: ['svg', 'png', 'jpeg', 'webp', 'pdf', 'tiff', 'osm'].includes(old.format) ? old.format : 'svg',
      zoom: clamp(old.zoom, 0, 24, kind === 'line' ? 24 : Math.round(clamp(currentZoom, 0, 24, 16) * 10) / 10),
      background: old.background || '#ffffff',
      lineColor: old.lineColor || '#000000',
      layers: { ...(old.layers || {}) },
      widths: Object.fromEntries(
        exportLayerTree(project).flatMap((group) =>
          group.layers
            .filter((layer) => Object.hasOwn(old.widths || {}, layer.id) || Object.hasOwn(old.widths || {}, group.id))
            .map((layer) => [layer.id, clamp(old.widths?.[layer.id] ?? old.widths?.[group.id], 0.001, 100000, 5)]),
        ),
      ),
    };
  };
  return {
    mode: saved.mode === 'line' ? 'line' : 'normal',
    shared: {
      width: clamp(saved.shared?.width, 1, 1000000, 2400),
      quality: clamp(saved.shared?.quality, 50, 100, 92),
    },
    normal: mode('normal'),
    line: mode('line'),
  };
}
export function exportLayerSelected(project, mode, options, id) {
  if (Object.hasOwn(options.layers || {}, id)) return !!options.layers[id];
  if (mode !== 'line') return true;
  return projectCategories(project).find((c) => c.id === id)?.group === '路网';
}
