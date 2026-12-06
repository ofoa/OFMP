import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, category } from '../../src/editor/model/model.js';
import { settings, validateSettings } from '../../src/editor/state/settings.js';
import { interfaceSettingFields } from '../../src/editor/state/interface-components.js';
import { projectSettingFields, shortcutSettingFields } from '../../src/editor/ui/project-settings.js';
import { operationHint } from '../../src/editor/ui/operation-hints.js';
import { layerMarkup, layerTabGroups, layerTabsMarkup } from '../../src/editor/ui/editor-ui.js';

const markup = (p, query) => layerMarkup(p, {query, hidden:new Set(), locked:new Set(), expanded:new Set()});
test('pictures have their own category even when empty and remain searchable by filename', () => {
  const project = createProject();
  const view = { hidden: new Set(), locked: new Set() };
  const tabs = layerTabsMarkup(layerTabGroups(project), '图片');
  assert.match(tabs, /data-layer-tab="图片" aria-pressed="true"/);
  assert.match(tabs, /data-layer-tab="__all__"/);
  assert.doesNotMatch(tabs, /<em>/);
  assert.match(layerMarkup(project, { ...view, focusGroup: '图片' }), /暂无图片/);

  project.references.push({ id: 'harbour', name: 'Harbour.png' });
  assert.deepEqual(layerTabGroups(project, { query: 'harbour.png' }), ['__all__', '图片']);
  assert.match(layerMarkup(project, { ...view, focusGroup: '图片' }), /data-reference-layer="harbour"/);
  assert.doesNotMatch(layerMarkup(project, { ...view, focusGroup: '路网' }), /data-reference-layer|data-expand/);
  assert.match(layerMarkup(project, { ...view, focusGroup: '__all__' }), /data-reference-layer="harbour"/);
});
test('Chinese, pinyin and English layer search work by default', () => {
  const p = createProject();
  for (const query of ['国家', 'guo', 'GUO JIA', 'country'])
    assert.match(markup(p, query), /data-category="label_country"/, query);
  for (const query of ['人行道', 'renxingdao', 'ren xing dao', 'footway'])
    assert.match(markup(p, query), /data-category="footway"/, query);
});
test('each matching mode can be independently disabled without bypasses', () => {
  const p = createProject();
  for (const [mode, query] of [['Chinese','国家'], ['Pinyin','guo'], ['English','country']]) {
    p.extensions.display = {['layerSearch'+mode]:false};
    assert.doesNotMatch(markup(p, query), /data-category="label_country"/, mode);
  }
  p.extensions.display = {layerSearchChinese:false,layerSearchPinyin:false,layerSearchEnglish:false};
  assert.doesNotMatch(markup(p, '国家'), /data-category=/);
  assert.match(markup(p, ''), /data-category=/, 'empty search still shows ordinary layers');
});
test('search settings and binding are exposed in the existing settings UI', () => {
  const p=createProject(),s=settings(p), fields=interfaceSettingFields(s);
  assert.equal(s.shortcuts.searchLayer,'space');
  assert.equal(s.shortcuts.searchObject,'shift+space');
  assert.ok(fields.some(f=>f.heading==='图层'));
  for(const mode of ['Chinese','Pinyin','English']) {
    const id='layerSearch'+mode;
    assert.equal(s[id],true);
    assert.equal(fields.find(f=>f.id===id)?.type,'checkbox');
    assert.throws(()=>validateSettings({[id]:'yes'}));
  }
  assert.ok(shortcutSettingFields(p).some(f=>f.id==='key_searchLayer'));
  const projectFields = projectSettingFields(p);
  for (const id of ['layerSearchChinese', 'layerSearchPinyin', 'layerSearchEnglish'])
    assert.equal(projectFields.find(f => f.id === id)?.type, 'checkbox');
  assert.match(operationHint({tool:'select',shortcuts:s.shortcuts}), /搜索\(Space\)/);
  assert.doesNotMatch(operationHint({tool:'line',shortcuts:{...s.shortcuts,searchLayer:'ctrl+f'}}), /Ctrl\+F/);
});
test('search shortcut is project-configurable and does not reuse the layer picker key', () => {
  const p = createProject();
  p.extensions.display = { shortcuts: { searchLayer: 'f7', chooseLayer: 'space' } };
  const s = settings(p);
  assert.equal(s.shortcuts.searchLayer, 'f7');
  assert.equal(s.shortcuts.chooseLayer, 'space');
  assert.equal(shortcutSettingFields(p).find(f => f.id === 'key_searchLayer')?.value, 'f7');
  validateSettings({ shortcuts: { searchLayer: 'f7' } });
});
test('new preset bindings replace saved defaults without overwriting later customizations', () => {
  const p = createProject();
  p.extensions.display = { shortcutVersion: 3, shortcuts: { stylePresetDark: 'ctrl+alt+3' } };
  assert.equal(settings(p).shortcuts.stylePresetBright, 'ctrl+alt+3');
  assert.equal(settings(p).shortcuts.stylePresetDark, 'ctrl+alt+4');
  p.extensions.display.shortcuts.stylePresetBright = 'ctrl+alt+d';
  assert.equal(settings(p).shortcuts.stylePresetBright, 'ctrl+alt+d');
  p.extensions.display.shortcutVersion = 4;
  assert.equal(settings(p).shortcuts.stylePresetDark, 'ctrl+alt+3');
});
test('shared matcher supports group names, OSM English values and actual asset names', async () => {
  const {matchesLayerSearch,matchesSearchText}=await import('../../src/editor/ui/layer-search.js');
  const s=settings(createProject());
  assert.equal(matchesLayerSearch(category('street'),'residential',s),true);
  assert.equal(matchesLayerSearch(category('footway'),'daolu',s),true);
  assert.equal(matchesSearchText(['中国底图.png'],'zhongguo',s),true);
  assert.equal(matchesSearchText(['Earth.PNG'],'earth',s),true);
  assert.equal(matchesLayerSearch(category('footway'),'不可能匹配',s),false);
});
