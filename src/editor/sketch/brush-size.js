import { t } from '../ui/i18n.js';

const minSize = 1, maxSize = 256;
// Give the common small brushes more travel and keep every size available in the number field.
const sizeAt = position => position <= 32 ? position : position <= 64 ? 32 + 2 * (position - 32) : 96 + 4 * (position - 64);
const positionOf = size => size <= 32 ? size : size <= 96 ? 32 + (size - 32) / 2 : 64 + (size - 96) / 4;

export function brushSizeButton(size) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'sketchBrushSize';
  button.className = 'sketch-brush-size';
  button.dataset.androidCompact = '';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  const sample = document.createElement('span');
  sample.className = 'sketch-brush-sample';
  sample.setAttribute('aria-hidden', 'true');
  const value = document.createElement('output');
  button.append(sample, value);
  const display = size => {
    button.style.setProperty('--sketch-brush-diameter', `${Math.round(4 + Math.sqrt(size))}px`);
    value.value = String(size);
    button.title = `${t('笔刷大小 / px')} · ${size}`;
    button.setAttribute('aria-label', button.title);
  };
  display(size);
  return { button, display };
}

export function openBrushSize(anchor, size, onInput, onClose) {
  const box = document.createElement('section');
  box.id = 'sketchBrushSizePopup';
  box.className = 'sketch-brush-popup opacity-editor';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t('笔刷大小 / px'));
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.id = 'sketchBrushRange';
  slider.className = 'opacity-slider';
  slider.setAttribute('aria-label', t('笔刷大小 / px'));
  Object.assign(slider, { min: 1, max: 104, step: 1 });
  const number = document.createElement('input');
  number.type = 'number';
  number.id = 'sketchBrushNumber';
  number.inputMode = 'numeric';
  number.setAttribute('aria-label', t('笔刷大小 / px'));
  Object.assign(number, { min: minSize, max: maxSize, step: 1 });
  box.append(slider, number);

  function update(value, updateNumber = true) {
    size = value;
    slider.value = String(Math.round(positionOf(value)));
    slider.setAttribute('aria-valuetext', String(value));
    box.style.setProperty('--opacity-value', `${100 * (Number(slider.value) - 1) / 103}%`);
    if (updateNumber) number.value = String(value);
    onInput(value);
  }
  function commit() {
    update(Number.isFinite(number.valueAsNumber) ? Math.max(minSize, Math.min(maxSize, Math.round(number.valueAsNumber))) : size);
  }
  slider.oninput = () => update(sizeAt(slider.valueAsNumber));
  number.oninput = () => {
    if (number.value && number.checkValidity()) update(number.valueAsNumber, false);
  };
  number.onchange = commit;
  update(size);

  function position() {
    const bounds = anchor.getBoundingClientRect(), { width, height } = box.getBoundingClientRect();
    const left = bounds.left + (bounds.width - width) / 2;
    const top = bounds.top - height - 7;
    box.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, left))}px`;
    box.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, top >= 8 ? top : bounds.bottom + 7))}px`;
  }
  const outside = event => {
    if (!box.contains(event.target) && !anchor.contains(event.target)) dismiss();
  };
  function dismiss(restoreFocus = false) {
    commit();
    box.remove();
    anchor.setAttribute('aria-expanded', 'false');
    anchor.removeAttribute('aria-controls');
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', position);
    if (restoreFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
    onClose();
  }
  box.addEventListener('keydown', event => {
    if (!['Escape', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(true);
  });
  document.body.append(box);
  position();
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-controls', box.id);
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', position);
  if (!document.documentElement.classList.contains('android-editor')) slider.focus({ preventScroll: true });
  return dismiss;
}
