// Area-owned markers are authored on their surface, not placed a second time.
import { mapSymbol, mapSymbolAppearance } from '../render/map-symbols.js';
export const AREA_FACILITIES = Object.freeze({
  parking: 'parking_point',
  hospital_area: 'hospital',
  education: 'school',
  university: 'school',
  college: 'school',
  kindergarten: 'school',
});
export const RETIRED_FACILITIES = Object.freeze({
  parking_point: 'parking',
  hospital: 'hospital_area',
  school: 'education',
});
export const POINT_ALIASES = Object.freeze({
  aerialway_station_point: 'aerialway_station',
  caravan_site_point: 'caravan_site',
});
export function migrateFacilityStyleBundle(input) {
  const retired = [...Object.keys(RETIRED_FACILITIES), ...Object.keys(POINT_ALIASES)];
  if (
    !retired.some(
      (id) => input.styles?.[id] || input.display?.styleRanges?.[id] || input.theme?.layerOrder?.includes(id),
    )
  )
    return input;
  const bundle = structuredClone(input);
  for (const id of retired) {
    const target = RETIRED_FACILITIES[id];
    if (target && bundle.styles?.[target] && !bundle.styles[target].areaIcon && bundle.styles[id]) {
      const s = bundle.styles[id];
      bundle.styles[target].areaIcon = {
        enabled: id === 'school' ? false : s.iconVisible !== false,
        svg: s.iconSvg || mapSymbol(id, s.color || '#666666'),
        sizePx: s.iconSizePx || 14,
        color: s.color || '#666666',
        minZoom: id === 'parking_point' ? 14 : id === 'hospital' ? 15 : 17,
        maxZoom: 24,
        opacity: 1,
      };
      if (id === 'parking_point') {
        const ranges = ((bundle.display ??= {}).styleRanges ??= {});
        (ranges[target] ??= []).push({ minZoom: 14, maxZoom: 16, style: { areaIcon: { minAreaPx: 750 } } });
      }
    }
    delete bundle.styles?.[id];
    delete bundle.policies?.[id];
    for (const section of Object.values(bundle.display || {}))
      if (section && typeof section === 'object') delete section[id];
  }
  if (bundle.theme?.layerOrder) bundle.theme.layerOrder = bundle.theme.layerOrder.filter((id) => !retired.includes(id));
  return bundle;
}
export function migrateAreaFacilities(project) {
  const archived = project.extensions?.planetAtlas?.features;
  for (const records of [project.features, archived || {}]) {
    for (const id in records) {
      const f = records[id];
      if (!f) continue;
      if (POINT_ALIASES[f.category]) f.category = POINT_ALIASES[f.category];
      const area = RETIRED_FACILITIES[f.category];
      if (!area) continue;
      const old = f.category;
      // A historical marker has no surveyed outline. Preserve its exact position
      // and appearance as a custom point; never invent a polygon or erase data.
      f.style = {
        ...(project.styles?.[old] || mapSymbolAppearance(old, project.styles?.[area]?.areaIcon?.color || '#666666')),
        ...f.style,
      };
      f.extensions = { ...f.extensions, retiredFacility: old };
      f.category = 'custom_point';
    }
  }
}
