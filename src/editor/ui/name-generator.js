import { COUNTRIES, clampCount, nameTypes, nameType, prepareNameGenerator, generatePlaceNames, nameResultsMarkup } from './place-name-service.js';
import { nameLibrary } from './name-library-store.js';
import { sampleNames } from '../model/name-library.js';
import { locale } from './i18n.js';
export { nameGeneratorToggleMarkup } from './name-generator-markup.js';
const html = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
export function installNameGenerator({ getProject, getInput, onApplied = () => {}, onClosed = () => {} }) {
  let popup = null;
  let anchor = null;
  let target = null;
  const options = { country: locale().startsWith('en') ? 'EN' : 'CN', category: 'admin', source: 'random' };
  let names = [];
  let countryChosen = false;
  let localeSeen = locale();

  function settingsCount() {
    return clampCount(getProject()?.extensions?.display?.nameGeneratorCount);
  }
  function selectedCountry() { return COUNTRIES.find((country) => country.id === options.country) || COUNTRIES[0]; }
  function ensurePopup() {
    if (popup) return popup;
    popup = document.createElement('section');
    popup.className = 'name-generator-popover';
    popup.hidden = true;
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '地名生成器');
    popup.addEventListener('click', async (event) => {
      (window.__nameGeneratorEvents ||= []).push(event.target?.className || event.target?.tagName || 'unknown');
      event.stopPropagation();
      const apply = event.target.closest?.('[data-name-generator-apply]');
      if (apply) {
        event.preventDefault();
        applyName(decodeURIComponent(apply.dataset.nameGeneratorApply), apply.dataset.nameGeneratorFor || popup?.dataset.target || target);
        return;
      }
      const refresh = event.target.closest?.('[data-name-generator-refresh]');
      if (refresh) {
        event.preventDefault();
        generate();
        render();
        position();
        return;
      }
      const closeButton = event.target.closest?.('[data-name-generator-close]');
      if (closeButton) {
        event.preventDefault();
        close();
        return;
      }
    }, true);
    document.body.append(popup);
    return popup;
  }
  function renderLoading(message = '正在加载本地地名词库…') {
    const root = ensurePopup();
    root.innerHTML = `<div class="name-generator-heading"><strong>地名生成器</strong><button type="button" data-name-generator-close aria-label="关闭">×</button></div><div class="name-generator-loading">${message}</div>`;
    root.querySelector('[data-name-generator-close]').onclick = close;
  }
  async function ensureLoaded() { await Promise.all([prepareNameGenerator(), nameLibrary.ready]); }
  function position() {
    if (!popup || !anchor || popup.classList.contains('name-generator-inline')) return;
    const margin = 10;
    const a = anchor.getBoundingClientRect();
    const b = popup.getBoundingClientRect();
    const candidates = [
      { left: a.left, top: a.bottom + 8 },
      { left: a.left, top: a.top - b.height - 8 },
      { left: a.right + 8, top: a.top },
      { left: a.left - b.width - 8, top: a.top },
    ];
    const choice = candidates.find((p) => p.top >= margin && p.top + b.height <= innerHeight - margin && p.left >= margin && p.left + b.width <= innerWidth - margin) || candidates[0];
    popup.style.left = `${Math.max(margin, Math.min(innerWidth - b.width - margin, choice.left))}px`;
    popup.style.top = `${Math.max(margin, Math.min(innerHeight - b.height - margin, choice.top))}px`;
  }
  function resultContext() {
    const country = selectedCountry();
    if (country.style) return `${country.name} · 聚落名称`;
    return `${country.name} · ${country.categories?.[options.category] || ''}`;
  }
  function generate() {
    options.category = nameType(options.country, options.category);
    names = options.source === 'library'
      ? sampleNames(nameLibrary.list(options.country, options.category), settingsCount())
      : generatePlaceNames({ ...options, count: settingsCount() });
  }
  function applyName(name, explicitTarget = target) {
    (window.__nameGeneratorEvents ||= []).push(`APPLY:${explicitTarget}:${name}`);
    const appliedTarget = explicitTarget;
    const input = getInput(appliedTarget);
    if (!input) return;
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (popup?.classList.contains('name-generator-inline')) {
      // Keep focus in the rename dialog and open the IME within this tap.
      input.focus();
      input.setSelectionRange(name.length, name.length);
      return;
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const currentInput = getInput(appliedTarget) || input;
    onApplied(appliedTarget, name, currentInput);
    close();
    // A feature name change redraws the inspector synchronously and replaces
    // its input. Focus the surviving control on the next task so both the
    // inspector and the map-label editor retain the same caret contract.
    setTimeout(() => {
      const focusedInput = getInput(appliedTarget) || currentInput;
      if (!focusedInput || focusedInput.hidden) return;
      focusedInput.focus();
      try { focusedInput.setSelectionRange(name.length, name.length); } catch {}
    }, 0);
  }
  function render() {
    const root = ensurePopup();
    const focusedSelect = ['data-name-generator-country', 'data-name-generator-category', 'data-name-generator-source']
      .find(attribute => document.activeElement?.hasAttribute(attribute));
    const country = selectedCountry();
    const categoryOptions = nameTypes(options.country).map(([id, label]) => `<option value="${html(id)}" ${options.category === id ? 'selected' : ''}>${html(country.categories?.[id] || label)}</option>`).join('');
    root.innerHTML = `<div class="name-generator-heading"><strong>地名生成器</strong><span>${html(resultContext())}</span><button type="button" data-name-generator-close aria-label="关闭">×</button></div><div class="name-generator-options"><label><span>语言与地区</span><select data-name-generator-country>${COUNTRIES.map((item) => `<option value="${html(item.id)}" ${item.id === options.country ? 'selected' : ''}>${html(item.name)}</option>`).join('')}</select></label><label data-name-generator-category-wrap ${country.style ? 'hidden' : ''}><span>名称类型</span><select data-name-generator-category>${categoryOptions}</select></label><label class="name-generator-source"><span>生成来源</span><select data-name-generator-source><option value="random" ${options.source === 'random' ? 'selected' : ''}>随机组合器v1.0</option><option value="library" ${options.source === 'library' ? 'selected' : ''}>我的地名库</option></select></label></div><div class="name-generator-results-head"><span>生成结果 <small>${names.length} 个</small></span><button type="button" data-name-generator-refresh title="换一批" aria-label="换一批">↻</button></div><div class="name-generator-results">${nameResultsMarkup(names, {target})}${options.source === 'library' && !names.length ? '<p class="name-library-empty">在 工具-地名库 中添加地名</p>' : ''}</div>`;
    root.querySelector('[data-name-generator-source]').onchange = event => { options.source = event.target.value; generate(); render(); position(); };
    root.querySelector('[data-name-generator-country]').onchange = (event) => { countryChosen = true; options.country = event.target.value; generate(); render(); position(); };
    root.querySelector('[data-name-generator-close]').onclick = close;
    root.querySelector('[data-name-generator-category]').onchange = (event) => { options.category = event.target.value; generate(); render(); position(); };
    root.querySelector('[data-name-generator-refresh]').onclick = () => { generate(); render(); position(); };
    if (focusedSelect) root.querySelector(`[${focusedSelect}]`)?.focus({ preventScroll: true });
  }
  function open(nextTarget, nextAnchor) {
    if (popup && !popup.hidden && target !== nextTarget) close();
    target = nextTarget;
    anchor = nextAnchor;
    ensurePopup().hidden = false;
    ensurePopup().dataset.target = nextTarget;
    renderLoading();
    position();
    ensureLoaded().then(() => { if (!popup || target !== nextTarget) return; generate(); render(); position(); }).catch((error) => {
      if (!popup || target !== nextTarget) return;
      renderLoading(error.message);
      position();
    });
  }
  function close(expectedTarget = null) {
    if (!popup || popup.hidden || (expectedTarget && target !== expectedTarget)) return;
    const closedTarget = target;
    popup.hidden = true;
    if (popup.classList.contains('name-generator-inline')) {
      popup.classList.remove('name-generator-inline');
      document.body.append(popup);
    }
    target = null;
    anchor = null;
    onClosed(closedTarget);
  }
  function toggle(nextTarget, nextAnchor) {
    if (popup && !popup.hidden && target === nextTarget) close(); else open(nextTarget, nextAnchor);
  }
  document.addEventListener('click', (event) => {
    const toggleButton = event.target.closest?.('[data-name-generator-toggle]');
    if (toggleButton) {
      event.preventDefault();
      event.stopPropagation();
      toggle(toggleButton.dataset.nameGeneratorTarget, toggleButton);
      return;
    }
    if (event.target.closest?.('.name-generator-popover, #androidRename, .android-option-picker')) return;
    close();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !popup || popup.hidden || popup.classList.contains('name-generator-inline')) return;
    // The generator is the topmost transient editor. Consume Escape here so
    // it cannot also reach the underlying map-label input and cancel drawing
    // or run the map editor's own Escape action after the generator closes.
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  }, true);
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  nameLibrary.subscribe(() => { if (popup && !popup.hidden && options.source === 'library') { generate(); render(); position(); } });
  document.addEventListener('ofmp:localechange', () => {
    const current = locale();
    if (countryChosen || current === localeSeen) return;
    localeSeen = current;
    options.country = current.startsWith('en') ? 'EN' : 'CN';
    options.category = nameType(options.country, options.category);
    if (popup && !popup.hidden) { generate(); render(); position(); }
  });
  return {
    preload: ensureLoaded,
    close,
    closeTarget: (targetId) => close(targetId),
    toggle,
    embed(target, host) {
      close();
      const root = ensurePopup();
      root.classList.add('name-generator-inline');
      host.append(root);
      open(target, host);
    },
    isOpen: () => !!popup && !popup.hidden,
  };
}

export { clampCount };
