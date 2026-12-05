import { BASE_CATEGORIES } from './catalog.js';

const osmCategories = BASE_CATEGORIES.filter(
  (category) => category.osm && Object.keys(category.osm).length,
);

const tagText = (value) => (value === undefined || value === null ? '' : String(value));

/** `*` 表示“该键存在且不是 no/none”，与 JOSM 预设中只要求键存在的写法对应。 */
const hasValue = (value) => {
  const text = tagText(value).toLowerCase();
  return text !== '' && text !== 'no' && text !== 'none';
};
const matchesValue = (actual, expected) =>
  expected === '*' ? hasValue(actual) : tagText(actual) === tagText(expected);

/**
 * 用 tag 组合匹配内置图层，语义与 JOSM 预设的必需键一致：`osm` 里的每个键都
 * 必须存在并匹配，缺少任一限定键就不算命中。例如 water=sea 需要 water 键，
 * 只有 natural=water 时落到普通水面；railway=rail 没有 usage 时落到通用铁路，
 * 而不是任意支线。带 `*` 的键只要求键存在且不是 no/none（如 building=*）。
 */
export function osmCategoryFor(tags, geometry) {
  const best = { id: null, score: -Infinity };
  for (const category of osmCategories) {
    if (category.geometry !== geometry) continue;
    const keys = Object.keys(category.osm).filter((key) => tagText(category.osm[key]) !== '');
    if (!keys.length) continue;
    let matched = 0;
    let rejected = false;
    for (const key of keys) {
      const actual = tags?.[key];
      if (actual === undefined || !matchesValue(actual, category.osm[key])) {
        rejected = true;
        break;
      }
      matched += category.osm[key] === '*' ? 0.5 : 1;
    }
    if (rejected) continue;
    const score = matched - keys.length * 0.1;
    if (score > best.score) {
      best.id = category.id;
      best.score = score;
    }
  }
  if (best.id) return best.id;
  return geometry === 'point' ? 'custom_point' : geometry === 'polygon' ? 'custom_polygon' : 'custom_line';
}
