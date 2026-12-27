// Runtime selection-highlight dispatch.
//
// Entity data stays in the layered store; this module only decides how the
// current selection is painted. Providers are registered per entity kind and
// return SVG markup. A provider must never mutate the selection or the data
// layers. When nothing is selected the entry returns an empty string, so the
// next overlay update clears the previous highlight.

const providers = [];

export function registerSelectionHighlight(provider) {
  if (!provider?.id || typeof provider.markup !== 'function')
    throw new Error('selection highlight provider requires id and markup');
  const index = providers.findIndex((item) => item.id === provider.id);
  if (index >= 0) providers[index] = provider;
  else providers.push(provider);
  providers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** One entry point: dispatch the current selection to the matching providers. */
export function selectionHighlightMarkup(ctx) {
  if (!ctx?.project) return '';
  const parts = [];
  for (const provider of providers) {
    if (provider.when && !provider.when(ctx)) continue;
    const markup = provider.markup(ctx);
    if (markup) parts.push(markup);
  }
  return parts.join('');
}

/** Remove generated highlight groups and any provider-owned DOM effects. */
export function clearSelectionHighlights(root) {
  root?.querySelectorAll?.('[data-selection-highlight]').forEach((node) => node.remove());
  for (const provider of providers) provider.clear?.(root);
}
