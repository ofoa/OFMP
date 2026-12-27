import { groupName } from './layer-groups.js';
import { layerIcon } from './layer-picker.js';

export function updateLayerBadge(viewport, layer, { mixed = false } = {}) {
  if (!viewport) return;
  let badge = viewport.querySelector('.active-layer-badge');
  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'active-layer-badge';
    badge.setAttribute('aria-live', 'polite');
    viewport.append(badge);
  }
  const key = mixed ? '__mixed__' : layer?.id;
  if (!key || badge.dataset.layer === key) return;
  badge.dataset.layer = key;
  badge.classList.toggle('mixed', mixed);
  badge.replaceChildren();
  const texts = mixed ? ['混合'] : [layerIcon(layer), groupName(layer.group), layer.name];
  for (const text of texts) {
    const span = document.createElement('span');
    span.textContent = text;
    badge.append(span);
  }
}
