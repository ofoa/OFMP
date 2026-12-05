import { esc } from '../render/render.js';
import { shortcutLabel } from './operation-hints.js';
import { keyName, shortcutKeyPattern } from '../input/bindings.js';
import { showFloatingDialog } from './floating-dialog.js';
import { androidIcon } from './android-chrome.js';
import { locale, t } from './i18n.js';

export function showForm({
  id,
  title,
  description = '',
  fields = [],
  tabs = null,
  submit = '应用',
  submitActions = [],
  apply,
  live = false,
  immediate = false,
  cancel,
  action,
  placement,
  inspector = false,
  modal = false,
}) {
  const dialog = document.createElement(inspector ? 'section' : 'dialog');
  dialog.id = id;
  dialog.className = inspector ? 'geometry-tool-form' : 'editor-dialog';
  if (inspector) {
    dialog.dataset.panel = 'tools';
    dialog.open = true;
    dialog.close = () => {
      if (!dialog.open) return;
      dialog.open = false;
      dialog.dispatchEvent(new Event('close'));
    };
  }
  if (placement) dialog.dataset.floatingPlacement = placement;
  dialog.innerHTML = `${inspector ? `<h3>${esc(title)}</h3>` : `<div class="dialog-heading"><h2>${esc(title)}</h2><button type="button" class="dialog-close" aria-label="取消">×</button></div>`}${description ? `<p>${esc(description)}</p>` : ''}<form></form>`;
  const form = dialog.querySelector('form');
  form.noValidate = true;
  const content = document.createElement('div');
  content.className = inspector ? 'geometry-tool-fields' : 'form-scroll';
  form.append(content);
  const controls = {};
  const formFields = tabs ? tabs.flatMap((tab) => tab.fields) : fields;
  let committed = false, submitting = false;
  let cancelled = false;
  function dismissDialog() {
    if (!committed && !cancelled) {
      cancelled = true;
      cancel?.();
    }
    dialog.close();
  }
  function commitAndClose() {
    if (immediate || (initialValues !== null && JSON.stringify(values()) === initialValues)) {
      committed = true;
      dialog.close();
      return true;
    }
    return update(true);
  }
  function renderFields(list, parent) {
    for (const field of list) {
      if (field.heading || field.separator) {
        const heading = document.createElement(field.separator ? 'hr' : 'h3');
        heading.textContent = field.heading || '';
        parent.append(heading);
        continue;
      }
      if (field.type === 'button') {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = field.label;
        button.id = field.id;
        button.disabled = !!field.disabled;
        button.onclick = async () => {
          try {
            if (field.commitBeforeAction && !await commitAndClose()) return;
            await action?.(field.id, values(), controls);
          } catch (failure) {
            error.textContent = failure.message;
          }
        };
        parent.append(button);
        continue;
      }
      const label = document.createElement('label');
      const caption = document.createElement('span');
      caption.textContent = field.label;
      label.append(caption);
      let control;
      if (field.options) {
        control = document.createElement('select');
        for (const [value, name] of field.options) control.add(new Option(name, value));
      } else {
        control = document.createElement(field.type === 'textarea' ? 'textarea' : 'input');
        if (field.type !== 'textarea') control.type = field.type || 'text';
        for (const key of ['min', 'max', 'step', 'required']) if (field[key] !== undefined) control[key] = field[key];
      }
      control.id = field.domId || field.id;
      control.name = field.id;
      if (field.placeholder) control.placeholder = field.placeholder;
      control.value = field.value ?? '';
      if (field.type === 'checkbox') {
        control.checked = !!field.value;
        label.className = inspector ? 'standard-checkbox-row' : 'inline';
        if (inspector) label.append(control);
        else label.prepend(control);
      } else label.append(control);
      if (field.shortcut) {
        control.readOnly = true;
        control.inputMode = 'none';
        control.dataset.shortcut = control.value;
        control.value = shortcutLabel(control.value);
        control.placeholder = '按下快捷键';
        control.onfocus = () => control.select();
        const captureBinding = (parts, event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          const key = parts.at(-1);
          if (!shortcutKeyPattern.test(key)) return;
          control.dataset.shortcut = parts.join('+');
          control.value = shortcutLabel(control.dataset.shortcut);
          control.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const capture = (event) => {
          const parts = [];
          if (event.ctrlKey || event.metaKey) parts.push('ctrl');
          if (event.shiftKey) parts.push('shift');
          if (event.altKey) parts.push('alt');
          const key = keyName(event.key, event.code);
          if (!parts.includes(key)) parts.push(key);
          captureBinding(parts, event);
        };
        let modifier = null, modifierComboCaptured = false;
        control.addEventListener('keydown', (event) => {
          if (['ctrl', 'shift', 'alt'].includes(keyName(event.key, event.code))) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) {
              const parts = [];
              if (event.ctrlKey || event.metaKey) parts.push('ctrl');
              if (event.shiftKey) parts.push('shift');
              if (event.altKey) parts.push('alt');
              if (parts.length >= 2) {
                captureBinding(parts, event);
                modifierComboCaptured = true;
              }
              modifier = event.key;
            }
            return;
          }
          modifier = null;
          modifierComboCaptured = false;
          capture(event);
        }, true);
        control.addEventListener('keyup', (event) => {
          if (event.key !== modifier) return;
          modifier = null;
          if (!modifierComboCaptured) capture(event);
          modifierComboCaptured = false;
        }, true);
      }
      controls[field.id] = control;
      parent.append(label);
      if (field.help) {
        const help = document.createElement('p');
        help.className = 'field-help';
        help.textContent = field.help;
        parent.append(help);
      }
    }
  }
  if (tabs?.length) {
    content.classList.add('form-scroll-tabbed');
    const tabBar = document.createElement('nav');
    tabBar.className = 'form-tabs';
    const panels = [];
    for (const [index, tab] of tabs.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = tab.label;
      button.className = index === 0 ? 'active' : '';
      const panel = document.createElement('section');
      panel.className = 'form-tab-panel';
      if (tab.className) panel.classList.add(tab.className);
      panel.hidden = index !== 0;
      renderFields(tab.fields, panel);
      button.onclick = () => {
        panels.forEach(({ button: otherButton, panel: otherPanel }) => {
          const active = otherButton === button;
          otherButton.classList.toggle('active', active);
          otherPanel.hidden = !active;
        });
      };
      tabBar.append(button);
      panels.push({ button, panel });
    }
    content.append(tabBar, ...panels.map(({ panel }) => panel));
  } else renderFields(fields, content);
  const error = document.createElement('p');
  error.className = 'form-error';
  error.setAttribute('role', 'alert');
  const buttons = document.createElement('div');
  buttons.className = inspector ? 'button-row' : 'dialog-actions';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = '取消';
  if (!inspector) dismiss.className = 'cancel-settings';
  dismiss.onclick = dismissDialog;
  const confirm = document.createElement('button');
  confirm.type = 'submit';
  if (!inspector) confirm.className = 'primary';
  confirm.textContent = submit;
  confirm.id = id + 'Apply';
  buttons.append(dismiss, confirm);
  for (const item of submitActions) {
    const button = document.createElement('button');
    button.type = 'submit';
    button.id = item.id;
    button.className = inspector ? '' : item.className || '';
    button.dataset.submitAction = item.action;
    button.textContent = item.label;
    buttons.append(button);
  }
  if (inspector) {
    const feedback = document.createElement('div');
    feedback.className = 'geometry-tool-feedback';
    feedback.append(error);
    form.append(feedback, buttons);
  } else {
    form.append(error);
    if (!immediate) form.append(buttons);
  }
  const initialValues = formFields.some(field => field.commitBeforeAction) ? JSON.stringify(values()) : null;
  function values() {
    return Object.fromEntries(
      formFields
        .filter((f) => controls[f.id])
        .map((field) => {
          const control = controls[field.id];
          return [
            field.id,
            field.type === 'checkbox'
              ? control.checked
              : field.type === 'number'
                ? control.value === ''
                  ? null
                  : Number(control.value)
                : field.shortcut ? control.dataset.shortcut : control.value,
          ];
        }),
    );
  }
  function update(commit, action) {
    if (!form.checkValidity()) {
      const invalid = [...form.elements].find(control => !control.checkValidity());
      const caption = invalid?.closest('label')?.querySelector('span')?.textContent || '';
      const english = locale().startsWith('en');
      const message = invalid?.validationMessage || '请检查输入内容';
      const localized = t(message);
      error.textContent = (caption ? caption + (english ? ': ' : '：') : '') +
        (english && /\p{Script=Han}/u.test(localized) ? t('请检查输入内容') : localized);
      return false;
    }
    try {
      if (commit && submitting) return false;
      const complete = result => {
        if (result === false || !dialog.open) return false;
        error.textContent = '';
        if (commit) {
          committed = true;
          dialog.close();
        }
        return true;
      };
      const result = apply(values(), { preview: !commit && !immediate, action });
      if (typeof result?.then !== 'function') return complete(result);
      if (commit) {
        submitting = true;
        for (const button of buttons.querySelectorAll('button[type=submit]')) button.disabled = true;
      }
      return result.then(complete, failure => {
        error.textContent = failure.message;
        return false;
      }).finally(() => {
        if (commit) {
          submitting = false;
          for (const button of buttons.querySelectorAll('button[type=submit]')) button.disabled = false;
        }
      });
    } catch (failure) {
      error.textContent = failure.message;
      return false;
    }
  }
  if (immediate) form.onchange = () => update(false);
  else form.oninput = form.onchange = () => { if (live) update(false); };
  form.onsubmit = (event) => {
    event.preventDefault();
    update(!immediate, event.submitter?.dataset.submitAction);
  };
  const closeButton = dialog.querySelector('.dialog-close');
  if (closeButton) closeButton.onclick = () => (live ? commitAndClose() : dismissDialog());
  dialog.oncancel = (event) => {
    event.preventDefault();
    dismissDialog();
  };
  dialog.addEventListener('close', () => {
    if (!committed && !cancelled) cancel?.();
    dialog.remove();
  });
  if (!inspector) {
    if (document.documentElement.classList.contains('android-editor')) {
      const longForm = tabs?.length || formFields.filter(field => !field.heading && !field.separator).length > 7 ||
        formFields.some(field => field.type === 'textarea');
      if (longForm) {
        dialog.classList.add('android-settings-page');
        const header = dialog.querySelector('.dialog-heading');
        closeButton.innerHTML = androidIcon('back');
        header.prepend(closeButton);
      } else {
        dialog.classList.add('android-compact-form');
        closeButton.hidden = true;
        let outside = false;
        const onBackdrop = event => event.target === dialog && event.clientY < dialog.getBoundingClientRect().top;
        dialog.addEventListener('pointerdown', event => { outside = onBackdrop(event); });
        dialog.addEventListener('click', event => { if (outside && onBackdrop(event)) dismissDialog(); });
      }
    }
    document.body.append(dialog);
    if (modal && !document.documentElement.classList.contains('android-editor')) dialog.showModal();
    else showFloatingDialog(dialog);
    if (dialog.matches('.android-settings-page,.android-compact-form')) {
      const heading = dialog.querySelector('.dialog-heading');
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
  return dialog;
}
