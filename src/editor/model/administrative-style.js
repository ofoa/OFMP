import { STYLE_PRESETS } from "./style-resource.js";

// Administrative relation names are an editor aid, not authored layer style.
// Resolve a visible text style for the current frame without mutating the
// project or its zoom ranges.
export function administrativeTextStyle(project, id, current = {}) {
  const preset =
    Object.values(STYLE_PRESETS).find(
      (bundle) =>
        bundle.theme?.background === project.extensions?.styleTheme?.background,
    ) || STYLE_PRESETS.osm;
  const fallback =
    preset.styles[id]?.label || STYLE_PRESETS.osm.styles[id]?.label;
  if (!fallback) return { ...current };
  return current?.opacity === 0
    ? structuredClone(fallback)
    : { ...structuredClone(fallback), ...current };
}
