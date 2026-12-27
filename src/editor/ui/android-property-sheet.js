export function mobileSheet(name, label) {
  const dialog = document.createElement('dialog');
  dialog.id = name;
  dialog.className = 'android-tool-settings android-property-sheet';
  dialog.setAttribute('aria-label', label);
  const content = document.createElement('div');
  content.className = 'android-tool-settings-body';
  content.tabIndex = -1;
  dialog.append(content);
  let pressedOutside = false;
  const outside = event => event.target === dialog && event.clientY < dialog.getBoundingClientRect().top;
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('click', event => {
    if (pressedOutside && outside(event)) dialog.close();
  });
  document.body.append(dialog);
  return { dialog, content, open() { if (!dialog.open) { dialog.showModal(); content.focus({ preventScroll: true }); } } };
}

export function mobilePropertyGroups(container) {
  const sketch = container.querySelector('.property-tab-pane[data-tab="sketch"] .sketch-editor');
  if (sketch) return [[...sketch.children]];
  const object = container.querySelector('.property-tab-pane[data-tab="object"]');
  const roadPane = container.querySelector('.property-tab-pane[data-tab="road"]');
  const layer = container.querySelector('.property-tab-pane[data-tab="layer"]');
  const fields = (node, exclude) => [...(node?.children || [])].flatMap(child => {
    if (child.matches('#resetStyle,#saveObjectLayer,[data-mobile-hide],.tag-list-panel,.tag-view-switch') || exclude?.(child)) return [];
    if (child.matches('label, button, .slider-field')) return [child];
    if (child.matches('p, summary, hr, .section-heading, output, .admin-relation-count, .admin-relation-warning')) return [];
    return fields(child, exclude);
  });
  const identity = object?.querySelector(':scope > .inspector-card:first-child');
  const objectAttributes = [...(object?.querySelectorAll(':scope > .inspector-card > .semantic-properties') || [])];
  const objectRest = [...(object?.children || [])].filter(child => !child.matches('.inspector-card'));
  const road = roadPane;
  const roadAttributes = [...(road?.querySelectorAll('.road-attribute-controls') || [])];
  const isAdminAction = child => child.matches('[data-draw-admin], [data-admin-relations]');
  return [
    fields(road, child => child.matches('.road-attribute-controls')),
    fields(identity, child => isAdminAction(child) || child.matches('.semantic-properties') ||
      (child.matches('label') && child.querySelector('#featureName'))),
    [...roadAttributes.flatMap(node => fields(node)),
      ...objectAttributes.flatMap(node => fields(node, isAdminAction)),
      ...objectRest.flatMap(node => fields(node, isAdminAction))],
    [
      ...[...(layer?.querySelectorAll('.render-settings') || [])].flatMap(node => fields(node)),
      ...fields(layer?.querySelector('.object-line-controls')),
      ...fields(layer?.querySelector('.object-structure-controls')),
    ],
  ];
}
