import { isShortcutTrigger, matchesKey, releasesShortcutTrigger } from '../input/bindings.js';
import { settings } from '../state/settings.js';
import { projectCategories, category } from "../model/model.js";
import { orderedLayers } from "./layer-picker.js";
import { matchesLayerSearch } from "./layer-search.js";
import { groupName } from "./layer-groups.js";
import { read } from '../entities/tag-keys.js';
import { resolveField, freeTag } from '../model/properties.js';

const fieldOf = (feature, key) =>
  resolveField(feature.category, key) || freeTag(key);
export function searchObjects(project, query) {
  if (!String(query).trim()) return [];
  const cats = projectCategories(project),
    groups = [...new Set(cats.map((c) => c.group))],
    rank = new Map(
      groups.flatMap((g, i) =>
        orderedLayers(project, g).map((c, j) => [c.id, i * 10000 + j]),
      ),
    );
  return project.features
    .filter((f) =>
      matchesLayerSearch(
        {
          id: f.id,
          name: [
            f.name,
            read(f, freeTag('name')),
            read(f, fieldOf(f, 'ref')),
            category(f.category, project)?.name,
          ]
            .filter(Boolean)
            .join(" "),
        },
        query,
      ),
    )
    .sort((a, b) => {
      const ap = a.extensions?.smartRoad?.enabled
          ? -1
          : a.extensions?.smartPart
            ? 1
            : 0,
        bp = b.extensions?.smartRoad?.enabled
          ? -1
          : b.extensions?.smartPart
            ? 1
            : 0;
      return (
        (rank.get(a.category) ?? 1e9) - (rank.get(b.category) ?? 1e9) ||
        ap - bp ||
        (a.name || "").localeCompare(b.name || "", "zh-CN") ||
        a.id.localeCompare(b.id)
      );
    });
}
export function installObjectSearch({ getProject, onSelect, onPreview }) {
  const root = document.createElement("div");
  root.className = "layer-search-overlay object-search-overlay";
  root.hidden = true;
  root.setAttribute("role", "search");
  root.innerHTML =
    '<span class="layer-search-icon">⌕</span><input type="search" aria-label="搜索对象" placeholder="搜索对象" autocomplete="off"><button type="button" aria-label="关闭搜索">Esc</button><div class="object-search-results" role="listbox"></div><div class="object-search-pages"></div>';
  document.getElementById("viewport").append(root);
  const input = root.querySelector("input"),
    results = root.querySelector(".object-search-results"),
    pages = root.querySelector(".object-search-pages");
  let items = [],
    index = 0,
    pendingShortcutSearch = null;
  const close = () => {
    root.hidden = true;
    onPreview([]);
  };
  const confirm = () => {
    const f = items[index];
    if (!f) return;
    close();
    onSelect(f);
  };
  const paint = () => {
    const size = Math.max(
        1,
        Math.min(
          50,
          Number(getProject().extensions?.display?.objectSearchRows) || 8,
        ),
      ),
      start = Math.floor(index / size) * size;
    results.replaceChildren();
    for (let i = start; i < Math.min(items.length, start + size); i++) {
      const f = items[i],
        row = document.createElement("button");
      row.type = "button";
      row.className = "object-search-result";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === index));
      const name = document.createElement("strong"),
        type = document.createElement("span"),
        layer = category(f.category, getProject());
      name.textContent =
        f.name || read(f, freeTag('name')) || read(f, fieldOf(f, 'ref')) || "未命名";
      type.textContent =
        (layer ? `${groupName(layer.group)} / ${layer.name}` : f.category) +
        (f.extensions?.smartRoad?.enabled
          ? " · 智能道路"
          : f.extensions?.smartPart
            ? " · 派生道路"
            : "");
      row.append(name, type);
      row.onclick = () => {
        index = i;
        confirm();
      };
      row.onpointerenter = () => {
        index = i;
        onPreview([items[index]]);
        for (const child of results.children)
          child.setAttribute("aria-selected", String(child === row));
      };
      results.append(row);
    }
    if (!items.length)
      results.textContent = input.value
        ? "没有匹配的对象"
        : "输入名称或图层名称";
    pages.replaceChildren();
    for (const [label, step] of [
      ["上一页", -1],
      ["下一页", 1],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.disabled = step < 0 ? start === 0 : start + size >= items.length;
      b.onclick = () => {
        index = Math.max(0, Math.min(items.length - 1, index + step * size));
        paint();
      };
      pages.append(b);
    }
    const count = document.createElement("span");
    count.textContent = items.length
      ? `${Math.floor(index / size) + 1} / ${Math.ceil(items.length / size)} · ${items.length} 个`
      : "";
    pages.append(count);
    onPreview(items[index] ? [items[index]] : []);
  };
  input.oninput = () => {
    items = searchObjects(getProject(), input.value);
    index = 0;
    paint();
  };
  root.querySelector("button").onclick = close;
  root.onpointerdown = (e) => e.stopPropagation();
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!root.hidden && !root.contains(e.target)) close();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing && !isShortcutTrigger(e, 'space')) return;
      const keys = settings(getProject()).shortcuts;
      if (e.repeat && pendingShortcutSearch && isShortcutTrigger(e, pendingShortcutSearch)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (matchesKey(e, keys.searchObject) && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pendingShortcutSearch = keys.searchObject;
        return;
      }
      if (root.hidden) return;
      if (matchesKey(e, keys.cancel)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (
        e.target === input &&
        [keys.nextChoice, keys.previousChoice, keys.finish].some(key => matchesKey(e, key))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (matchesKey(e, keys.finish)) confirm();
        else {
          index = Math.max(
            0,
            Math.min(
              items.length - 1,
              index + (matchesKey(e, keys.nextChoice) ? 1 : -1),
            ),
          );
          paint();
        }
      }
    },
    true,
  );
  window.addEventListener(
    "keyup",
    (e) => {
      if (!pendingShortcutSearch || !releasesShortcutTrigger(e, pendingShortcutSearch)) return;
      pendingShortcutSearch = null;
      if ((!e.isComposing || isShortcutTrigger(e, 'space')) && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        root.hidden = false;
        input.value = '';
        items = [];
        index = 0;
        paint();
        input.focus();
        return;
      }
    },
    true,
  );
  window.addEventListener('blur', () => { pendingShortcutSearch = null; });
  return { close, isOpen: () => !root.hidden };
}
