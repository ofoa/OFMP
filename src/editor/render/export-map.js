import { category } from '../model/model.js';
import { withProjectCatalog } from '../model/project-catalog.js';
import { deriveSmartProject } from '../../smart-roads/model/derived-project.js';
import { exportSVG, esc } from './render.js';
import { exportLayerSelected, exportGroupName, exportStroke, exportLayerTree } from './export-options.js';
import { geometryVisibleAtZoom } from './tiles.js';
import { exportDimensions } from './map-export.js';
import { referenceCorners } from '../geometry/reference-transform.js';
import { isAreaRing } from '../geometry/stitch.js';
import { exportSVGReferences, hiddenSVGSourceIds } from './export-svg-source.js';
import { editableSVGLayers } from './editable-svg.js';
const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"';
export function exportLayerWrapper(project, { editableLayers = true } = {}) {
  const records = [];
  // A layer can occupy several painter planes (casing, fill, elevated section,
  // text). Keep those runs separate so grouping never changes the visible map.
  const wrap = (f, markup) => {
    if (!markup) return '';
    const c = category(f.category, project),
      group = exportGroupName(c?.group || f.exportGroup || '图片'),
      name = c?.name || f.name || '图片',
      id = records.length,
      groupKey = c?.group || group,
      layer = f.category || 'reference:' + f.id;
    records.push({ group, groupKey, name, layer });
    return `<!--ofmp-export-open-${id}-->${markup}<!--ofmp-export-close-${id}-->`;
  };
  wrap.finish = (svg) => {
    if (editableLayers) return editableSVGLayers(svg, records, exportLayerTree(project));
    const tokens = [...svg.matchAll(/<!--ofmp-export-(open|close)-(\d+)-->/g)];
    let at = 0,
      out = '';
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i],
        record = records[Number(token[2])],
        previous = tokens[i - 1],
        next = tokens[i + 1];
      out += svg.slice(at, token.index);
      at = token.index + token[0].length;
      if (token[1] === 'open') {
        const adjacent = previous?.[1] === 'close' && previous.index + previous[0].length === token.index,
          last = adjacent && records[Number(previous[2])],
          sameGroup = last && last.groupKey === record.groupKey;
        if (!sameGroup)
          out += `<g inkscape:groupmode="layer" inkscape:label="${esc(record.group)}" id="export-category-${token[2]}" data-export-category="${esc(record.groupKey)}">`;
        if (!sameGroup || last.layer !== record.layer)
          out += `<g inkscape:groupmode="layer" inkscape:label="${esc(record.name)}" id="export-layer-${token[2]}" data-export-layer="${esc(record.layer)}">`;
      } else {
        const adjacent = next?.[1] === 'open' && token.index + token[0].length === next.index,
          following = adjacent && records[Number(next[2])],
          sameGroup = following && following.groupKey === record.groupKey;
        if (!sameGroup || following.layer !== record.layer) out += '</g>';
        if (!sameGroup) out += '</g>';
      }
    }
    return out + svg.slice(at);
  };
  return wrap;
}
function exportProject(project, selected) {
  const hidden = hiddenSVGSourceIds(project, selected);
  const indexedRefs = new Set(
    project.features.filter((f) => f.extensions?.svgSource).map((f) => f.extensions.svgSource.refId),
  );
  return {
    ...project,
    features: project.features
      .filter((f) => !hidden.has(f.id))
      .map((f) => {
        if (!f.extensions?.svgSource) return f;
        const extensions = { ...f.extensions };
        delete extensions.svgSource;
        return { ...f, extensions };
      }),
    references: project.references.filter((r) => !indexedRefs.has(r.id) && selected('reference:' + r.id)),
  };
}
export function renderExportMap(project, width, mode, options, layout = {}) {
  return withProjectCatalog(project, () => {
    const selected = (id) => exportLayerSelected(project, mode, options, id),
      p =
        mode === 'line'
          ? exportProject(project, selected)
          : { ...project, references: exportSVGReferences(project, selected) },
      wrap = layout.groupLayers === false
        ? Object.assign((_feature, markup) => markup, { finish: (svg) => svg })
        : exportLayerWrapper(project, { editableLayers: mode === 'line' && layout.editableLayers !== false });
    if (mode !== 'line')
      return wrap.finish(
        exportSVG(p, width, (f) => selected(f.category), true, {
          zoom: options.zoom,
          vectorClips: layout.vectorClips,
          layerWrap: wrap,
          referenceVisibleOverride: (_p, r) => selected(r.category || 'reference:' + r.id),
        }),
      );
    const { height } = exportDimensions(width, p.extent),
      scene = deriveSmartProject(p),
      parts = [];
    for (const f of scene.features) {
      if (!selected(f.category) || !geometryVisibleAtZoom(p, f, options.zoom) || f.extensions?.smartRoad?.enabled)
        continue;
      const points = f.nodes.map((id) => scene.nodes[id]).filter(Boolean);
      if (!points.length) continue;
      const stroke = Number(exportStroke(p, options, f.category));
      if (!(stroke > 0)) continue;
      let d;
      if (f.geometry === 'point') d = `M${points[0].x} ${points[0].y}l.000001 0`;
      else
        d = [f.nodes, ...(f.holes || [])]
          .map(
            (ids) =>
              ids.map((id, i) => `${i ? 'L' : 'M'}${scene.nodes[id].x} ${scene.nodes[id].y}`).join(' ') +
              (isAreaRing(f) ? 'Z' : ''),
          )
          .join(' ');
      parts.push(wrap(f, `<path data-id="${esc(f.id)}" d="${d}" stroke-width="${stroke}"/>`));
    }
    for (const r of p.references)
      if (selected('reference:' + r.id)) {
        const corners = referenceCorners(r),
          d = corners.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join(' ') + 'Z';
        parts.push(
          wrap(
            { ...r, exportGroup: '图片' },
            `<path d="${d}" stroke-width="${exportStroke(p, options, 'reference:' + r.id)}"/>`,
          ),
        );
      }
    return wrap.finish(
      `<svg ${NS} width="${width}" height="${height}" viewBox="0 0 ${p.extent.width} ${p.extent.height}"><path d="M0 0h${p.extent.width}v${p.extent.height}H0Z" fill="${esc(options.background)}"/><g fill="none" stroke="${esc(options.lineColor)}" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</g></svg>`,
    );
  });
}
