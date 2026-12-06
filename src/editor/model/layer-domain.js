/**
 * Top-level layer taxonomy.
 *
 * A layer category keeps its semantic group (路网 / 水系 / 建筑 ...), but the
 * layer panel first splits everything by element kind:
 *
 *   node  – point features (OSM nodes, including place labels)
 *   line  – line features, including closed ways that are not areas
 *   area  – polygon features and multipolygon relations
 *   other – non-area relations, decorative text, SVG, references, assemblies
 *
 * Classification is derived from the existing category record; no stored data
 * changes. Closed walls stay `line` because their category geometry is `line`,
 * which matches how OSM separates closed ways from areas.
 */
export const LAYER_DOMAIN_ORDER = Object.freeze(['node', 'line', 'area', 'other']);

export const LAYER_DOMAIN_LABELS = Object.freeze({
  node: '点图层',
  line: '线图层',
  area: '面图层',
  other: '其他',
});

export function layerDomainOfCategory(category) {
  if (!category) return 'other';
  const id = category.id || '';
  const group = category.group || '';
  // SVG assets and their extracted paths/text are presentation-only.
  if (group === '矢量对象' || id.startsWith('svg_')) return 'other';
  if (category.type === 'text') {
    // OSM place labels are nodes and export as nodes; decorative text is not.
    return group === '标记' ? 'node' : 'other';
  }
  if (category.geometry === 'point') return 'node';
  if (category.geometry === 'polygon') return 'area';
  if (category.geometry === 'line') return 'line';
  return 'other';
}
