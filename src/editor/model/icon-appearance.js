import { mapSymbol } from '../render/map-symbols.js';

export const ICON_SHAPES = ['circle', 'square', 'triangle', 'custom'];
export const ICON_COLLISION_MODES = ['allow', 'layer', 'cross'];

const oldPointKeys = ['iconMode', 'iconSimplifyZoom', 'iconSimplifyShape'];
const oldAreaKeys = ['largeAreaEnabled', 'largeAreaMinZoom', 'largeAreaPixels'];
const hasAny = (record, keys) => keys.some(key => Object.hasOwn(record || {}, key));
const matches = (range, zoom) => zoom >= (range.minZoom ?? -Infinity) && zoom < Math.floor(range.maxZoom ?? Infinity) + 1;

function promoteIconStart(base, rules) {
  const icon = base.areaIcon;
  if (!icon || !Number.isInteger(icon.minZoom)) return rules;
  const starts = rules.filter(rule => rule?.style?.areaIcon?.minZoom != null);
  const early = starts.find(rule => !rule.categoryRule && rule.maxZoom === icon.minZoom - 1 &&
    rule.minZoom === rule.style.areaIcon.minZoom && Number.isInteger(rule.minZoom));
  if (!early || starts.some(rule => rule !== early && (rule.minZoom ?? -Infinity) < icon.minZoom)) return rules;
  // Before this interval the original base also hid the icon, so lowering it
  // to the start of the interval preserves the same visibility at every zoom.
  icon.minZoom = early.minZoom;
  delete early.style.areaIcon.minZoom;
  if (!Object.keys(early.style.areaIcon).length) delete early.style.areaIcon;
  return Object.keys(early.style).length ? rules : rules.filter(rule => rule !== early);
}

function appendRule(ranges, minZoom, maxZoom, style) {
  const previous = ranges.at(-1);
  if (previous?.maxZoom === minZoom - 1 && JSON.stringify(previous.style) === JSON.stringify(style))
    previous.maxZoom = maxZoom;
  else ranges.push({ minZoom, maxZoom, style });
}

export function migrateIconAppearance(style, ranges) {
  const rules = Array.isArray(ranges) ? ranges : [];
  const base = style || {};
  const entries = [base, ...rules.map(range => range?.style).filter(Boolean)];
  for (const paint of entries) {
    const icon = paint.areaIcon;
    if (!icon) continue;
    delete icon.streetSideMinZoom;
    if (!Object.hasOwn(icon, 'category')) continue;
    const svg = icon.svg || mapSymbol(icon.category, icon.color || base.areaIcon?.color || '#666666');
    if (svg) icon.svg = svg;
    delete icon.category;
  }
  const oldPoint = entries.some(paint => hasAny(paint, oldPointKeys));
  const oldArea = entries.some(paint => hasAny(paint.areaIcon, oldAreaKeys));
  if (!oldPoint && !oldArea) return Array.isArray(ranges) ? promoteIconStart(base, rules) : ranges;

  const pointShape = (paint, zoom) => {
    if (paint.iconShape) return paint.iconShape;
    if (paint.iconMode === 'dot' || zoom < Number(paint.iconSimplifyZoom)) {
      const shape = paint.iconSimplifyShape;
      return ['circle', 'square', 'triangle'].includes(shape) ? shape : 'circle';
    }
    return 'custom';
  };
  const regularShape = oldPoint && hasAny(base, oldPointKeys) ? pointShape(base, Infinity) : base.iconShape;
  const additions = [];
  for (let zoom = 0; zoom <= 24; zoom++) {
    const active = rules.filter(range => range?.style && matches(range, zoom)).map(range => range.style);
    const next = {};
    if (oldPoint && (regularShape || active.some(paint => paint.iconShape || hasAny(paint, oldPointKeys)))) {
      const shape = pointShape(Object.assign({}, base, ...active), zoom);
      const inherited = active.findLast(paint => paint.iconShape)?.iconShape ?? regularShape;
      if (shape !== inherited) next.iconShape = shape;
    }
    if (oldArea) {
      const icon = Object.assign({}, base.areaIcon, ...active.map(paint => paint.areaIcon));
      const start = Math.max(0, Number(icon.largeAreaMinZoom ?? 14));
      if (icon.largeAreaEnabled && zoom >= Math.floor(start) && zoom < Math.floor(Number(icon.minZoom ?? 17))) {
        next.areaIcon = { minZoom: start, minAreaPx: Number(icon.largeAreaPixels ?? 750) };
      }
    }
    if (Object.keys(next).length) appendRule(additions, zoom, zoom, next);
  }

  if (regularShape) base.iconShape = regularShape;
  for (const paint of entries) {
    for (const key of oldPointKeys) delete paint[key];
    if (paint.areaIcon) for (const key of oldAreaKeys) delete paint.areaIcon[key];
  }
  return promoteIconStart(base, [...rules, ...additions]);
}

