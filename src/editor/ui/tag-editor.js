const TAG_VIEW_KEY = 'ofmp.inspector-tag-view.v1';

export function tagViewFor(categoryId) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(TAG_VIEW_KEY) || '{}');
    return saved?.[categoryId] === 'list' ? 'list' : 'semantic';
  } catch {
    return 'semantic';
  }
}

export function rememberTagView(categoryId, view) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(TAG_VIEW_KEY) || '{}');
    saved[categoryId] = view;
    globalThis.localStorage?.setItem(TAG_VIEW_KEY, JSON.stringify(saved));
  } catch {}
}

/**
 * Shared semantic / raw-tag editor for features and relations.
 *
 * Each target owns its own storage and write rules:
 *   read(key) -> string
 *   keys() -> string[]
 *   supports(key) -> boolean      (optional, defaults to true)
 *   write(key, value) -> void
 *   remove(key) -> void
 *
 * The editor only decides which fields exist and how they are laid out; both
 * views call the same target methods, so no edit path bypasses validation.
 */
export function renderTagEditor({
  categoryId,
  fields = [],
  targets = [],
  locked = new Map(),
  edit,
  writeLabel = '修改标签',
  deleteLabel = '删除标签',
  readOnly = false,
  note = '',
}) {
  const container = document.createElement('div');
  container.className = 'semantic-properties';
  const first = targets[0];

  const fieldsBox = document.createElement('div');
  fieldsBox.className = 'semantic-fields';
  for (const field of fields) {
    const label = document.createElement('label');
    label.append(document.createTextNode(field.label));
    let input;
    if (field.type === 'select') {
      input = document.createElement('select');
      for (const [value, title] of field.options) input.add(new Option(title, value));
      const raw = first?.read(field.key) ?? '';
      if (!field.options.some(([value]) => value === String(raw)) && raw !== '')
        input.add(new Option('原始值：' + raw, raw));
    } else {
      input = document.createElement('input');
      input.type = ['number', 'integer'].includes(field.type) ? 'number' : 'text';
      if (input.type === 'number') {
        input.min = '0';
        input.step = 'any';
      }
    }
    input.dataset.property = field.key;
    input.disabled = readOnly;
    const applicable = targets.filter((target) => !target.supports || target.supports(field.key));
    const values = applicable.map((target) => target.read(field.key) ?? '');
    const shared = values.length && values.every((value) => value === values[0]);
    if (!shared && values.length > 1) {
      if (field.type === 'select') input.add(new Option('', '__mixed__'), 0);
      input.value = field.type === 'select' ? '__mixed__' : '';
    } else input.value = values[0] ?? '';
    input.onchange = () => {
      if (input.value === '__mixed__' || readOnly) return;
      edit(() => applicable.forEach((target) => target.write(field.key, input.value)), writeLabel);
      if (field.type === 'integer' && input.value !== '') input.value = String(Math.round(Number(input.value)));
    };
    label.append(input);
    fieldsBox.append(label);
  }
  if (note) {
    const paragraph = document.createElement('p');
    paragraph.className = 'property-note';
    paragraph.textContent = note;
    fieldsBox.append(paragraph);
  }

  const listBox = document.createElement('div');
  listBox.className = 'tag-list';
  // Abandoned custom rows are cleaned up, but never the row still being filled
  // in and never a semantic / entity-determined column.
  const pruneIncomplete = (except = null) => {
    for (const row of listBox.querySelectorAll('.tag-row[data-tag-custom]')) {
      if (row === except) continue;
      const key = row.querySelector('[data-tag-key]')?.value.trim();
      const value = row.querySelector('[data-tag-value]')?.value.trim();
      if (!key || !value) row.remove();
    }
  };
  const makeRow = (key, value, { readOnly: rowReadOnly = false, custom = false } = {}) => {
    const lockedRow = locked.has(key);
    const disabled = readOnly || rowReadOnly || lockedRow;
    const row = document.createElement('div');
    row.className = disabled ? 'tag-row tag-locked' : 'tag-row';
    if (custom) row.dataset.tagCustom = '';
    const keyInput = document.createElement('input');
    keyInput.dataset.tagKey = '';
    keyInput.value = key;
    keyInput.placeholder = '键';
    const valueInput = document.createElement('input');
    valueInput.dataset.tagValue = '';
    valueInput.value = value;
    valueInput.placeholder = '值';
    const separator = document.createElement('span');
    separator.textContent = '=';
    if (disabled) {
      keyInput.disabled = valueInput.disabled = true;
      row.title = lockedRow ? '由所属图层 / 关系类型决定' : '只读';
      row.append(keyInput, separator, valueInput);
      return row;
    }
    let currentKey = key;
    const commit = () => {
      const nextKey = keyInput.value.trim();
      if (!nextKey || locked.has(nextKey)) return;
      const nextValue = valueInput.value;
      edit(() => {
        for (const target of targets) {
          if (currentKey !== nextKey) target.remove(currentKey);
          target.write(nextKey, nextValue);
        }
      }, writeLabel);
      currentKey = nextKey;
      pruneIncomplete(row);
    };
    keyInput.onchange = () => {
      if (!keyInput.value.trim() || !valueInput.value.trim()) {
        pruneIncomplete(row);
        return;
      }
      commit();
    };
    valueInput.onchange = () => {
      if (!keyInput.value.trim()) {
        pruneIncomplete(row);
        return;
      }
      commit();
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    if (custom) {
      remove.dataset.tagRemove = '';
      remove.textContent = '×';
      remove.title = '删除标签';
      remove.onclick = () => {
        edit(() => targets.forEach((target) => target.remove(currentKey)), deleteLabel);
        row.remove();
      };
    } else {
      remove.dataset.tagClear = '';
      remove.textContent = '🗑';
      remove.title = '删除值';
      remove.onclick = () => {
        const targetKey = keyInput.value.trim();
        if (!targetKey) return;
        edit(() => targets.forEach((target) => target.remove(targetKey)), deleteLabel);
        valueInput.value = '';
      };
    }
    row.append(keyInput, separator, valueInput, remove);
    return row;
  };

  for (const [key, value] of locked) listBox.append(makeRow(key, String(value), { readOnly: true }));
  // Semantic fields exist even before a value is authored. Show their keys in
  // the tag list with an empty value so the raw view is a complete mirror.
  const semanticKeys = new Set(fields.map((field) => field.key));
  for (const key of semanticKeys) {
    if (locked.has(key)) continue;
    const values = targets.map((target) => target.read(key) ?? '');
    const shared = values.length && values.every((value) => value === values[0]) ? values[0] : '';
    listBox.append(makeRow(key, shared));
  }
  const customKeys = new Set();
  for (const target of targets)
    for (const key of target.keys?.() || [])
      if (key !== 'name' && !locked.has(key) && !semanticKeys.has(key)) customKeys.add(key);
  for (const key of customKeys) {
    const values = targets.map((target) => target.read(key) ?? '');
    const shared = values.length && values.every((value) => value === values[0]) ? values[0] : '';
    listBox.append(makeRow(key, shared, { custom: true }));
  }

  const listPanel = document.createElement('div');
  listPanel.className = 'tag-list-panel';
  const actions = document.createElement('div');
  actions.className = 'tag-list-actions';
  if (!readOnly) {
    const add = document.createElement('button');
    add.type = 'button';
    add.dataset.tagAdd = '';
    add.textContent = '添加标签 +';
    add.title = '添加标签';
    add.setAttribute('aria-label', '添加标签');
    add.onclick = () => {
      pruneIncomplete();
      const row = makeRow('', '', { custom: true });
      listBox.append(row);
      row.querySelector('[data-tag-key]')?.focus();
    };
    actions.append(add);
  }
  listPanel.append(listBox, actions);

  const switchBox = document.createElement('div');
  switchBox.className = 'tag-view-switch';
  switchBox.setAttribute('role', 'tablist');
  const semanticButton = document.createElement('button');
  semanticButton.type = 'button';
  semanticButton.dataset.tagView = 'semantic';
  semanticButton.textContent = '语义';
  const listButton = document.createElement('button');
  listButton.type = 'button';
  listButton.dataset.tagView = 'list';
  listButton.textContent = '标签';
  const applyView = (view) => {
    container.dataset.tagView = view;
    fieldsBox.hidden = view === 'list';
    listPanel.hidden = view !== 'list';
    for (const button of [semanticButton, listButton])
      button.classList.toggle('active', button.dataset.tagView === view);
  };
  semanticButton.onclick = () => {
    applyView('semantic');
    rememberTagView(categoryId, 'semantic');
  };
  listButton.onclick = () => {
    applyView('list');
    rememberTagView(categoryId, 'list');
  };
  switchBox.append(semanticButton, listButton);
  if (fields.length) {
    container.append(switchBox);
    applyView(tagViewFor(categoryId));
  } else {
    applyView('list');
  }
  container.append(fieldsBox, listPanel);
  return container;
}
