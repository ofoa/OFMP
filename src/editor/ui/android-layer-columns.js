import { updateMarkup } from './retained-markup.js';
import { esc } from '../render/render.js';
import { t } from './i18n.js';
import { projectCategories } from '../model/model.js';
import { groupName, orderedGroups } from './layer-groups.js';

let measure;

function fitSidebar(list, project) {
  const workspace = list.closest('.workspace');
  if (!workspace) return;
  measure ??= document.createElement('canvas').getContext('2d');
  measure.font = `12px ${getComputedStyle(list).fontFamily}`;
  const width = names => Math.max(0, ...names.map(name =>
    Math.max(measure.measureText(name).width, measure.measureText(t(name)).width)));
  // Measure the map's layer catalog in both modes. The overview only shows
  // a few rows, and their filenames should not resize the entire sidebar.
  const layers = projectCategories(project);
  const groups = [...orderedGroups(layers).map(groupName), '图片'];
  const portraitWidth = Math.min(window.innerWidth, window.innerHeight);
  const categoryWidth = document.documentElement.lang === 'en'
    ? Math.min(82, Math.max(72, portraitWidth * .2))
    : Math.min((portraitWidth - 58) * .31, width(groups) + 18);
  const actionWidth = Math.min(30, Math.max(20, portraitWidth * .064));
  const gap = Math.min(5, Math.max(2, portraitWidth * .01));
  const rowChrome = 5 * actionWidth + 6 * gap + 36;
  workspace.style.setProperty('--android-left-content-width',
    `${Math.ceil(categoryWidth + width(layers.map(layer => layer.name)) + rowChrome)}px`);
}

export function refreshAndroidLayerColumns(list, project) {
  const categories = list.previousElementSibling;
  if (!categories?.classList.contains('android-layer-categories')) return;
  fitSidebar(list, project);
  const sections = [...list.querySelectorAll(':scope > .layer-section')];
  if (document.body.classList.contains('planet-overview')) {
    categories.hidden = true;
    sections.forEach(section => { section.hidden = false; });
    list.classList.add('android-planet-layer-list');
    return;
  }
  categories.hidden = false;
  list.classList.remove('android-planet-layer-list');
  let selected = sections.findIndex(section => section.dataset.layerGroup === categories.dataset.selected);
  if (selected < 0) selected = Math.max(0, sections.findIndex(section => section.querySelector('.layer.current')));
  categories.dataset.selected = sections[selected]?.dataset.layerGroup || '';
  updateMarkup(categories, sections.map((section, index) => {
    const heading = section.querySelector('.android-category-heading, .layer-group > span:first-child');
    const title = heading?.firstChild?.textContent?.trim() || section.dataset.layerGroup;
    return `<button type="button" data-layer-column="${index}">${esc(title)}</button>`;
  }).join(''));
  function select(index) {
    sections.forEach((section, position) => {
      section.hidden = position !== index;
      categories.children[position].setAttribute('aria-pressed', String(position === index));
    });
  }
  select(selected);
  categories.onclick = event => {
    const button = event.target.closest('[data-layer-column]');
    if (!button) return;
    const index = Number(button.dataset.layerColumn);
    categories.dataset.selected = sections[index].dataset.layerGroup;
    select(index);
    list.scrollTop = 0;
    document.getElementById('layerSearch').blur();
  };
}
