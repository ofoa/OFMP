import { normalizeProjectLineStyles } from './line-style-schema.js';
import { normalizeStyleZoomRanges, removeInvisibleZoomRules } from './style-range-authoring.js';
import { migrateIconAppearance } from './icon-appearance.js';
// Read the same editable resource used by the preset menu. There is no JS paint
// table or generated fallback: changing the .style file changes new projects too.
export const OSM_STYLE_URL = new URL('../../../assets/style-presets/osm-carto.style', import.meta.url);
export const STYLE_PRESET_URLS = Object.freeze({
  osm: OSM_STYLE_URL,
  gray: new URL('../../../assets/style-presets/gray.style', import.meta.url),
  dark: new URL('../../../assets/style-presets/dark.style', import.meta.url),
  bright: new URL('../../../assets/style-presets/bright.style', import.meta.url),
  apple: new URL('../../../assets/style-presets/dark.style', import.meta.url),
});
async function readResource(url) {
  if (typeof process !== 'undefined' && process.versions?.node && typeof window === 'undefined') {
    const { readFile } = await import('node:fs/promises');
    return readFile(url, 'utf8');
  }
  const response = await fetch(url);
  if (!response.ok) throw Error('无法读取预设样式文件');
  return response.text();
}
export const OSM_CARTO_STYLE = JSON.parse(await readResource(OSM_STYLE_URL));
const GRAY_STYLE = JSON.parse(await readResource(STYLE_PRESET_URLS.gray));
const DARK_STYLE = JSON.parse(await readResource(STYLE_PRESET_URLS.dark));
const BRIGHT_STYLE = JSON.parse(await readResource(STYLE_PRESET_URLS.bright));
for (const bundle of [OSM_CARTO_STYLE, GRAY_STYLE, DARK_STYLE, BRIGHT_STYLE]) {
  for (const [id, style] of Object.entries(bundle.styles)) {
    const ranges = migrateIconAppearance(style, bundle.display.styleRanges?.[id]);
    if (ranges) (bundle.display.styleRanges ??= {})[id] = ranges;
  }
  normalizeStyleZoomRanges(bundle.display.styleRanges);
  removeInvisibleZoomRules(bundle.styles, bundle.display);
  normalizeProjectLineStyles({ styles: bundle.styles, extensions: { display: bundle.display } });
}
export const STYLE_PRESETS = Object.freeze({ osm: OSM_CARTO_STYLE, gray: GRAY_STYLE, dark: DARK_STYLE, bright: BRIGHT_STYLE, apple: DARK_STYLE });
export const stylePreset = id => STYLE_PRESETS[id] ? structuredClone(STYLE_PRESETS[id]) : null;

export function defaultIconCollision(categoryId) {
  return OSM_CARTO_STYLE.styles[categoryId]?.iconCollision;
}

export function defaultIconCollisionPriority(categoryId) {
  return OSM_CARTO_STYLE.styles[categoryId]?.iconCollisionPriority ?? 0;
}
