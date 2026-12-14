import { installWindowControls } from './window-chrome.js';
import { shortcutLabel } from './operation-hints.js';

let popup = null;
export function closeMenu() {
  popup?.remove();
  popup = null;
}
export function showMenu(items, x, y) {
  closeMenu();
  popup = document.createElement('div');
  popup.className = 'popup-menu';
  popup.setAttribute('role', 'menu');
  for (const item of items) {
    if (item.separator) {
      popup.append(document.createElement('hr'));
      continue;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.disabled = !!item.disabled;
    const label = document.createElement('span');
    label.textContent = item.label;
    if (item.icon) button.insertAdjacentHTML('beforeend', item.icon);
    const shortcut = document.createElement('kbd');
    shortcut.dataset.noTranslate = '';
    shortcut.textContent = item.children ? '›' :
      document.documentElement.classList.contains('android-editor') ? '' : item.shortcut || '';
    button.append(label, shortcut);
    button.onclick = () => {
      if (item.children)
        showMenu(
          [{ label: '‹ 返回', action: () => showMenu(items, x, y) }, { separator: true }, ...item.children],
          x,
          y,
        );
      else {
        closeMenu();
        item.action?.();
      }
    };
    popup.append(button);
  }
  document.body.append(popup);
  const bounds = popup.getBoundingClientRect();
  popup.style.left = Math.max(8, Math.min(x, innerWidth - bounds.width - 8)) + 'px';
  popup.style.top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) + 'px';
  popup.tabIndex = -1;
  popup.focus({ preventScroll: true });
  popup.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const buttons = [...popup.querySelectorAll('button:not(:disabled)')];
      let i = buttons.indexOf(document.activeElement);
      i =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? buttons.length - 1
            : i < 0
              ? e.key === 'ArrowDown'
                ? 0
                : buttons.length - 1
              : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[i]?.focus();
    }
  };
}
document.addEventListener('pointerdown', (e) => {
  if (popup && !popup.contains(e.target) && !e.target.closest('.menu-bar')) closeMenu();
});
export function setupShell(run, enabled = () => true, shortcuts = () => null,
  { mobile = false, objectMeasurementLabel = () => '测量对象' } = {}) {
  if (!mobile) installWindowControls();
  const controls = document.createElement('link');
  controls.rel = 'stylesheet';
  controls.href = new URL('../../styles/controls.css', import.meta.url).href;
  document.head.append(controls);
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('../../styles/desktop.css', import.meta.url).href;
  document.head.append(stylesheet);
  const theme = document.createElement('link');
  theme.rel = 'stylesheet';
  theme.href = new URL('./studio.css', import.meta.url).href;
  document.head.append(theme);
  const menuBar = document.createElement('div');
  menuBar.className = 'menu-bar titlebar-menu';
  menuBar.setAttribute('role', 'menubar');
  const menus = [
    [
      '文件',
      [
        ['新建平面地图', 'new', 'Ctrl+N'],
        ['新建星球…', 'newPlanet'],
        ['打开项目…', 'open', 'Ctrl+O'],
        ['保存', 'save', 'Ctrl+S'],
        ['另存为…', 'saveAs'],
        ['项目设置…', 'projectSettings'],
        ['快捷键…', 'shortcuts'],
        null,
        ['导入…', null, null, [
          ['底图（图片 / PDF / TIFF / SVG）…', 'import'],
          ['地形（GeoTIFF）…', 'importTerrain'],
          ['OSM 数据（.osm）…', 'importOsm'],
          ['OFMP 项目（.ofmp / .json）…', 'importOfmp'],
        ]],
        ['导出地图…', 'export'],
        ['导出地形…', 'exportTerrain'],
        null,
        ['载入示例地图', 'demo'],
      ],
    ],
    [
      '编辑',
      [
        ['撤销', 'undo', 'Ctrl+Z'],
        ['重做', 'redo', 'Ctrl+Shift+Z'],
        null,
        ['复制', 'copy', 'Ctrl+C'],
        ['剪切', 'cut', 'Ctrl+X'],
        ['粘贴', 'paste', 'Ctrl+V'],
        ['粘贴到原位置', 'pasteInPlace', 'Ctrl+Alt+V'],
        ['全选', 'selectAll', 'Ctrl+A'],
        null,
        ['关系…', 'relations'],
        ['创建多面关系…', 'multipolygonCreate'],
        ['更新多面关系…', 'multipolygonUpdate'],
        ['自由变换…', 'freeTransform'],
        ['水平翻转', 'flipHorizontal'],
        ['垂直翻转', 'flipVertical'],
        ['裁剪图片…', 'cropImage'],
        ['删除对象', 'deleteFeature', 'Delete'],
        ['删除选中节点', 'deleteNode'],
        ['反转线方向', 'reverse'],
        ['继续绘制', 'continue'],
        ['连接', 'joinPaths', 'J'],
        ['断开', 'breakPaths', 'P'],
      ],
    ],
    [
      '视图',
      [
        ['适合画布', 'fit'],
        ['放大', 'zoomIn'],
        ['缩小', 'zoomOut'],
        null,
        ['显示 / 隐藏网格', 'grid'],
        ['显示 / 隐藏文字', 'labels'],
        ['显示 / 隐藏快捷键提示', 'interface:showShortcutHints'],
        ['显示 / 隐藏比例尺', 'interface:showScale'],
        ['显示 / 隐藏坐标', 'interface:showCoordinates'],
        ['显示 / 隐藏缩放控件', 'interface:showZoomControls'],
        ['显示 / 隐藏当前图层提示', 'interface:showLayerBadge'],
        ['显示 / 隐藏地图标题', 'interface:showMapCaption'],
        ['显示 / 隐藏绘制工具栏', 'interface:showDrawingToolbar'],
        ['显示 / 隐藏属性面板', 'inspector'],
        ['显示 / 隐藏地图内容栏', 'contentPanel'],
      ],
    ],
    [
      '绘制',
      [
        ['选择工具', 'selectTool'],
        ['框选', 'boxTool'],
        ['开始绘制', 'draw', 'Tab'],
        ['选择当前类别中的图层…', 'chooseLayer'],
        ['更改图层…', 'changeLayer'],
        null,
        ['插入节点', 'insertNode'],
        ['绘制孔洞/不相连区', 'hole'],
        ['反转线方向', 'reverse'],
        null,
        ['取消绘制', 'cancel', 'Esc'],
        ['启用 / 关闭吸附', 'snap'],
      ],
    ],
    [
      '图层',
      [
        ['隐藏 / 显示当前图层', 'hideLayer'],
        ['锁定 / 解锁当前图层', 'lockLayer'],
        ['当前图层不透明度…', 'layerOpacity'],
        ['仅查看当前图层 / 恢复全部', 'viewOnly'],
        ['显示并解锁全部图层', 'resetLayers'],
      ],
    ],
    [
      '样式',
      [
        ['使用 OSM 默认样式', 'stylePresetOsm'],
        ['使用灰色样式', 'stylePresetGray'],
        ['使用明亮样式', 'stylePresetBright'],
        ['使用暗黑样式', 'stylePresetDark'],
        ['导入样式…', 'styleImport'],
        ['导出样式…', 'styleExport'],
      ],
    ],
    [
      '工具',
      [
        ['测量', 'measure'],
        ['测量对象', 'measureObjects'],
        null,
        ['简化节点…', 'simplify', 'G'],
        ['平滑线形…', 'smooth', 'H'],
        ['面布尔运算…', 'boolean'],
        null,
        ['生成接入道', 'joinRoad'],
        ['生成渠化道', 'connector'],
        ['生成环岛', 'roundabout'],
        ['生成复线', 'railwayDouble'],
        ['生成道岔', 'railwayTurnout'],
        ['绘制站台', 'railwayPlatform'],
        null,
        ['工程绘制', 'engineering'],
        ['手绘草图转面', 'sketch'],
        ['智能填充', 'fill'],
        null,
        ['检查地图', 'check'],
        ['历史记录', 'history'],
        ['版本快照', 'snapshots'],
        ['地名库', 'nameLibrary'],
      ],
    ],
    [
      '帮助',
      [
        ['操作指南与快捷键', 'help'],
        ['关于 OFMP', 'about'],
      ],
    ],
  ];
  for (const [title, entries] of mobile ? [] : menus) {
    const button = document.createElement('button');
    button.textContent = title;
    button.setAttribute('role', 'menuitem');
    button.setAttribute('aria-haspopup', 'menu');
    button.onclick = () => {
      const r = button.getBoundingClientRect();
      const toItem = (entry) => {
        if (!entry) return { separator: true };
        const [label, action, shortcut, children] = entry;
        const keyShortcut = shortcuts()?.[action];
        if (children?.length)
          return {
            label,
            shortcut: keyShortcut !== undefined ? shortcutLabel(keyShortcut) : shortcut,
            children: children.map((child) => {
              if (!child) return { separator: true };
              const [childLabel, childAction, childShortcut] = child;
              const childKey = shortcuts()?.[childAction];
              return {
                label: childLabel,
                shortcut: childKey !== undefined ? shortcutLabel(childKey) : childShortcut,
                disabled: !enabled(childAction),
                action: () => run(childAction),
              };
            }),
          };
        return {
          label:
            action === 'measureObjects' ? objectMeasurementLabel() :
            action === 'grid' && document.querySelector('.planet-toolbar:not([hidden])')
              ? '显示 / 隐藏经纬线'
              : label,
          shortcut: keyShortcut !== undefined ? shortcutLabel(keyShortcut) : shortcut,
          disabled: !enabled(action),
          action: () => run(action),
        };
      };
      showMenu(entries.map(toItem), r.left, r.bottom + 4);
    };
    menuBar.append(button);
  }
  const header = document.querySelector('body > header');
  if (!mobile) header.insertBefore(menuBar, header.querySelector('.window-controls'));
  const settings = document.createElement('details');
  settings.className = 'snap-settings';
  settings.open = true;
  settings.innerHTML =
    '<summary>吸附设置</summary><label class="inline"><input type="checkbox" id="snapSmart" checked>智能吸附</label><label class="inline"><input type="checkbox" id="snapSameLayer">仅同一图层</label><label class="inline"><input type="checkbox" id="snapNodesOnly">仅吸附节点</label><label class="inline"><input type="checkbox" id="snapSameLevel">仅同一高度层级</label><label>吸附距离 / 屏幕像素<input type="number" id="snapRadius" min="2" max="40" value="12"></label><p>智能吸附按对象类别限制目标；关闭后允许跨类别吸附，但仍遵守图层和高度层级限制。</p>';
  document.querySelector('.document-settings').append(settings);
  if (!mobile) {
    const projectButton = document.createElement('button');
    projectButton.id = 'openProjectSettings';
    projectButton.textContent = '项目设置…';
    projectButton.onclick = () => run('projectSettings');
    document.querySelector('.document-settings').prepend(projectButton);
  }
  document.getElementById('snap').closest('label').lastChild.textContent = ' 启用吸附';
  const magnet = document.createElement('button');
  magnet.id = 'snapToolbar';
  magnet.textContent = '⌖ 吸附';
  magnet.title = '将绘制与编辑位置对齐附近的节点或路径';
  magnet.onclick = () => {
    const rect = magnet.getBoundingClientRect();
    showMenu(
      [
        ['snap', '启用吸附'],
        ['snapSmart', '智能吸附'],
        ['snapSameLayer', '仅同一图层'],
        ['snapNodesOnly', '仅吸附节点'],
        ['snapSameLevel', '仅同一高度层级'],
      ]
        .map(([id, label]) => ({
          label: (document.getElementById(id).checked ? '✓ ' : '　 ') + label,
          action: () => {
            document.getElementById(id).checked = !document.getElementById(id).checked;
            run('refresh');
          },
        }))
        .concat([
          { separator: true },
          {
            label: '吸附距离',
            children: [6, 12, 20, 30].map((value) => ({
              label: value + ' 像素',
              action: () => {
                document.getElementById('snapRadius').value = value;
              },
            })),
          },
        ]),
      rect.left,
      rect.bottom + 4,
    );
  };
  document.getElementById('tools').append(magnet);
}
