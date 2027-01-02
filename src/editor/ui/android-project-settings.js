import { androidIcon } from './android-chrome.js';

const pages = [
  {
    label: '文件', key: 'files', groups: [
      ['项目', [
        ['open', '打开项目…', 'open'],
        ['new', '新建平面地图', 'new'],
        ['newPlanet', '新建星球…', 'globe'],
      ]],
      ['保存与导入导出', [
        ['save', '保存', 'save'], ['duplicateProject', '创建副本', 'copy'],
        ['import', '导入', 'import'], ['exportProject', '导出存档', 'export'], ['export', '导出图片', 'image'],
        ['exportTerrain', '导出地形…', 'terrain'],
      ]],
    ],
  },
  {
    label: '地图', key: 'map', groups: [
      ['地图显示', [
        ['grid', '显示网格', 'grid', 'toggle'], ['labels', '显示文字', 'labels', 'toggle'],
        ['measure', '测量', 'measure'], ['check', '检查地图', 'check'],
        ['cityStatistics', '城市统计', 'measure'],
        ['history', '历史记录', 'undo'], ['snapshots', '版本快照', 'save'], ['nameLibrary', '地名库', 'labels'],
      ]],
      ['地图样式', [
        ['stylePresetOsm', 'OSM 默认样式', null, ['#efece4', '#f5d0a5', '#a8ced9']],
        ['stylePresetGray', '灰色样式', null, ['#ffffff', '#d5dfe6', '#a4cce1']],
        ['stylePresetBright', '明亮样式', null, ['#eef1f8', '#ffd567', '#9ee0f3']],
        ['stylePresetDark', '暗黑样式', null, ['#171b1f', '#d3dde5', '#34546a']],
        ['styleImport', '导入样式…', 'import'], ['styleExport', '导出样式…', 'export'],
      ]],
    ],
  },
];

export function androidSettingsTabs(commands) {
  return pages.map(page => ({
    label: page.label,
    className: 'android-settings-commands',
    fields: page.groups.flatMap(([heading, entries]) => [
      { heading },
      ...entries.map(([id, label, , appearance]) => ({
        id: 'mobileCommand-' + id,
        label,
        type: 'button',
        disabled: !commands.enabled(id),
        commitBeforeAction: appearance !== 'toggle',
      })),
    ]),
  }));
}

export function prepareAndroidSettings(dialog, commands, projectName) {
  const close = dialog.querySelector('.dialog-close');
  close.innerHTML = androidIcon('back');
  close.setAttribute('aria-label', commands ? '返回地图' : '返回首页');
  dialog.querySelector('.dialog-heading').prepend(close);
  const panes = [...dialog.querySelectorAll('.form-tab-panel')];
  for (const [index, pane] of panes.entries()) {
    const page = commands ? pages[index] : undefined;
    const actions = new Map(page?.groups.flatMap(([, entries]) => entries.map(entry => [entry[0], entry])) || []);
    if (page) pane.dataset.page = page.key;
    let section, rows;
    function startGroup(title) {
      section = document.createElement('section');
      section.className = 'android-settings-card';
      if (title) {
        const heading = document.createElement('h3');
        heading.textContent = title;
        section.append(heading);
      }
      if (page?.key === 'files' && title === '项目') {
        const name = document.createElement('p');
        name.className = 'android-settings-name';
        name.textContent = projectName;
        name.dataset.noTranslate = '';
        section.append(name);
      }
      rows = document.createElement('div');
      rows.className = 'android-settings-rows';
      section.append(rows);
      pane.append(section);
    }
    for (const item of [...pane.children]) {
      if (item.tagName === 'H3') {
        startGroup(item.textContent);
        item.remove();
        continue;
      }
      if (!rows) startGroup('');
      const entry = actions.get(item.id.replace('mobileCommand-', ''));
      if (entry) {
        const [id, name, icon, appearance] = entry;
        const caption = document.createElement('span');
        caption.textContent = name;
        item.replaceChildren(caption);
        if (Array.isArray(appearance)) {
          const swatch = document.createElement('i');
          swatch.className = 'android-settings-swatch';
          swatch.setAttribute('aria-hidden', 'true');
          for (const [i, key] of ['ground', 'road', 'water'].entries()) swatch.style.setProperty('--' + key, appearance[i]);
          item.prepend(swatch);
        } else item.insertAdjacentHTML('afterbegin', androidIcon(icon));
        if (appearance === 'toggle') {
          const update = () => item.setAttribute('aria-pressed', String(commands.pressed(id)));
          item.addEventListener('click', update);
          update();
        }
      }
      rows.append(item);
    }
  }
}
