// Keep saved group identifiers stable; names and presentation order are independent.
import { groupLabel } from './i18n.js';
import { COMMON_TYPES } from '../model/catalog.js';

export const ALL_LAYER_GROUP = '__all__';
export const favoriteLayers = (savedFavorites) =>
  new Set(savedFavorites ?? [...COMMON_TYPES, 'label_suburb', 'label_neighbourhood', 'relation_part']);

export const GROUP_ORDER = [
  '标记',
  '路网',
  '交通路线',
  '水系',
  '建筑',
  '用地',
  '设施',
  '特殊线条',
  '自定义',
  '关系',
  '矢量对象',
];
export const groupName = (group) => groupLabel(group === '标记' ? '地名' : group === '路网' ? '道路' : group === '矢量对象' ? 'SVG' : group);
export const drawingGroups = {
  marker: '标记',
  road: '路网',
  transport: '交通路线',
  water: '水系',
  construction: '建筑',
  zoning: '用地',
  amenity: '设施',
  custom: '自定义',
  district: '特殊线条',
};
export const orderedGroups = (categories) =>
  [...new Set(categories.map((c) => c.group))].sort((a, b) => GROUP_ORDER.indexOf(a) - GROUP_ORDER.indexOf(b));
