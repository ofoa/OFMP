import { canvasColor } from '../model/style-theme.js';
import { enhancePaintColorInput } from './color-control.js';
import { allNodes } from '../geometry/rings.js';
import { settings, SHORTCUT_VERSION, validateSettings } from '../state/settings.js';
import { showForm } from './editor-ui.js';
import { androidSettingsTabs, prepareAndroidSettings } from './android-project-settings.js';
import { esc } from '../render/render.js';
import { referenceCorners } from '../geometry/reference-transform.js';
import { interfaceSettingFields } from '../state/interface-components.js';
import { COMMAND_SHORTCUTS, CONTEXT_SHORTCUTS } from '../input/command-shortcuts.js';
import { locale, setLocale, t } from './i18n.js';
const quickPreviewOptions = [
  ['quickPreviewArcToLine', '圆弧后预览直线'],
  ['quickPreviewSameArc', '圆弧后预览同向圆弧'],
  ['quickPreviewReverseArc', '圆弧后预览反向圆弧'],
  ['quickPreviewLineToArc', '直线后预览圆弧'],
];
export function fitCanvasToContent(p, padding = 50) {
  if (!Number.isFinite(padding) || padding < 0) throw Error('留白必须为非负米数');
  const points = p.features.flatMap((f) => allNodes(f).map((id) => p.nodes[id]));
  for (const r of p.references) points.push(...referenceCorners(r));
  if (!points.length) return { x: 0, y: 0 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const q of points) {
    minX = Math.min(minX, q.x);
    minY = Math.min(minY, q.y);
    maxX = Math.max(maxX, q.x);
    maxY = Math.max(maxY, q.y);
  }
  const offset = { x: padding - minX, y: padding - minY };
  const width = Math.max(1, maxX - minX + 2 * padding),
    height = Math.max(1, maxY - minY + 2 * padding);
  if (width > 1e9 || height > 1e9) throw Error('画布范围超过支持的尺寸');
  for (const q of Object.values(p.nodes)) {
    q.x += offset.x;
    q.y += offset.y;
  }
  for (const r of p.references) {
    r.x += offset.x;
    r.y += offset.y;
  }
  for (const r of p.relations)
    if (r.anchor) {
      r.anchor.x += offset.x;
      r.anchor.y += offset.y;
    }
  p.extent = { width, height };
  return offset;
}
export function projectSettingFields(p) {
  const s = settings(p);
  return [
    { id: 'language', label: '语言', value: locale(), options: [['zh-CN', '中文'], ['en', 'English']] },
    ...interfaceSettingFields(s),
    { heading: '画布' },
    { id: 'name', label: '项目名称', value: p.name },
    { id: 'canvasColor', label: '画布颜色', type: 'color', value: canvasColor(p) },
    {
      id: 'width',
      label: '宽度 / m',
      type: 'number',
      value: p.extent.width,
      min: 1,
      max: 1e9,
      step: 'any',
      required: true,
    },
    {
      id: 'height',
      label: '高度 / m',
      type: 'number',
      value: p.extent.height,
      min: 1,
      max: 1e9,
      step: 'any',
      required: true,
    },
    { id: 'fitContent', label: '画布适合全部内容', type: 'button' },
    {
      id: 'padding',
      label: '内容四周留白 / m',
      type: 'number',
      value: 0,
      min: 0,
      max: 1e8,
      step: 1,
      required: true,
    },
    { heading: '智能道路' },
    { id: 'showStructureLevelPrompt', label: '选中桥梁或隧道时显示高度层级框', type: 'checkbox', value: s.showStructureLevelPrompt },
    {
      id: 'smartRoadPreview',
      label: '实时预览智能道路与路口',
      type: 'checkbox',
      value: s.smartRoadPreview,
    },
    { id: 'arrowMinZoom', label: '方向箭头开始显示级别 / z', type: 'number', value: s.arrowMinZoom, min: 0, max: 24, step: 0.5 },
    { id: 'engineeringReverseRadiusInput', label: '半径框反向输入', type: 'checkbox', value: s.engineeringReverseRadiusInput },
    { id: 'engineeringBisectorSnapping', label: '绘制参考圆时吸附角平分线', type: 'checkbox', value: s.engineeringBisectorSnapping },
    { id: 'engineeringRadiusLabels', label: '显示工程参考线半径标注', type: 'checkbox', value: s.engineeringRadiusLabels },
    { id: 'quickPreviewContinuations', label: '快捷绘制时预览下一段', type: 'checkbox', value: s.quickPreviewContinuations },
    ...quickPreviewOptions.map(([id, label]) => ({ id, label, type: 'checkbox', value: s[id] })),
    { heading: '选择与吸附' },
    { id: 'boxFreeform', label: '自由选择', type: 'checkbox', value: s.boxFreeform },
    { id: 'boxSameLayer', label: '框选仅同一类别', type: 'checkbox', value: s.boxSameLayer },
    { id: 'boxSameSublayer', label: '框选仅同一图层', type: 'checkbox', value: s.boxSameSublayer },
    { id: 'boxFullyInside', label: '框选仅选择完全位于框内的对象', type: 'checkbox', value: s.boxFullyInside },
    { id: 'autoMultiSelectEngineering', label: '工程绘制时自动多选', type: 'checkbox', value: s.autoMultiSelectEngineering },
    { id: 'autoMultiSelectTurnout', label: '生成道岔时自动多选', type: 'checkbox', value: s.autoMultiSelectTurnout },
    { id: 'allowCopyToSVG', label: '允许复制到 SVG 图层', type: 'checkbox', value: s.allowCopyToSVG },
    { id: 'pasteToLastLayer', label: '粘贴到底图时使用上一次编辑图层', type: 'checkbox', value: s.pasteToLastLayer },
    ...[
      ['smartSnap', '智能吸附'], ['snapSameLayer', '仅同一图层'],
      ['snapNodesOnly', '仅吸附节点'], ['snapSameLevel', '仅同一高度层级'],
    ].map(([id, label]) => ({ id, label, type: 'checkbox', value: s[id] })),
    { id: 'snapRadius', label: '吸附距离 / 屏幕像素', type: 'number', value: s.snapRadius, min: 2, max: 40, step: 1 },
    { id: 'snapEdge', label: '道路边缘吸附', value: s.snapEdge, options: [
      ['off', '停用'], ['center', '中心线吸附道路边缘'], ['edge', '内侧边缘贴合道路外侧'],
    ] },
    {
      id: 'drivingSide',
      label: '全局行驶侧',
      value: s.drivingSide,
      options: [
        ['right', '靠右通行'],
        ['left', '靠左通行'],
      ],
    },
    { heading: '自动保存' },
    { id: 'autosaveEnabled', label: '启用自动保存', type: 'checkbox', value: s.autosaveEnabled },
    {
      id: 'autosaveMinutes',
      label: '保存间隔 / 分钟',
      type: 'number',
      value: s.autosaveMinutes,
      min: 1,
      max: 120,
      step: 1,
      help: '已保存的项目写回原文件；未命名项目保存为磁盘恢复文件。',
    },
  ];
}
export function projectSettings(p, apply, cancel, fitContent, commands) {
  const s = settings(p);
  const mobile = document.documentElement.classList.contains('android-editor');
  const fields = projectSettingFields(p);
  const byId = new Map(fields.filter((field) => field.id).map((field) => [field.id, field]));
  const tab = (label, heading, ids) => ({
    label,
    fields: [{ heading }, ...ids.map((id) => byId.get(id)).filter(Boolean)],
  });
  const dialog = showForm({
    id: 'projectSettings',
    live: true,
    immediate: mobile,
    modal: mobile,
    cancel: mobile ? undefined : cancel,
    action: (id, values, controls) => {
      if (id.startsWith('mobileCommand-')) return commands.run(id.slice('mobileCommand-'.length));
      fitContent(values.padding);
      controls.width.value = p.extent.width;
      controls.height.value = p.extent.height;
    },
    title: '项目设置',
    tabs: [
      ...(mobile && commands ? androidSettingsTabs(commands) : []),
      tab('画布', '画布尺寸与布局', ['name', 'canvasColor', 'width', 'height', ...(mobile && !commands ? [] : ['fitContent', 'padding'])]),
      { label: '道路与工程', fields: [
        { heading: '道路' }, ...['showStructureLevelPrompt', 'smartRoadPreview', 'arrowMinZoom', 'drivingSide'].map(id => byId.get(id)),
        { heading: '工程' }, ...['engineeringReverseRadiusInput', 'engineeringBisectorSnapping', 'engineeringRadiusLabels',
          'quickPreviewContinuations', ...quickPreviewOptions.map(([id]) => id)].map(id => byId.get(id)),
      ] },
      { label:'界面与绘制', fields:interfaceSettingFields(s, { mobile }) },
      { label: '选择与吸附', fields: [...tab('选择与吸附', '框选与输入', [
        'boxFreeform', 'boxSameLayer', 'boxSameSublayer', 'boxFullyInside',
        'autoMultiSelectEngineering', 'autoMultiSelectTurnout',
        'allowCopyToSVG', 'pasteToLastLayer',
      ]).fields, { heading: '吸附' }, ...[
        'smartSnap', 'snapSameLayer', 'snapNodesOnly', 'snapSameLevel', 'snapRadius', 'snapEdge',
      ].map(id => byId.get(id))].map(field => field.id?.startsWith('snap') ? { ...field, domId: 'setting-' + field.id } : field) },
      tab('自动保存', '自动保存', ['autosaveEnabled', 'autosaveMinutes']),
      { label: '语言', fields: [{ heading: '界面语言' }, byId.get('language')] },
      ...(mobile ? [] : [{ label: '快捷键', fields: shortcutSettingFields(p) }]),
    ],
    apply: (v, mode) => {
      setLocale(v.language || locale());
      const shortcuts = { ...s.shortcuts };
      for (const [key, value] of Object.entries(v))
        if (key.startsWith('key_')) shortcuts[key.slice(4)] = value;
      const normalized = {
        ...v,
        boxSameLayer: v.boxSameSublayer ? true : !!v.boxSameLayer,
        boxSameSublayer: !!v.boxSameLayer && !!v.boxSameSublayer,
        shortcuts,
        shortcutVersion: SHORTCUT_VERSION,
      };
      delete normalized.language;
      for (const key of Object.keys(normalized)) if (key.startsWith('key_')) delete normalized[key];
      validateSettings(normalized);
      if (v.fit && !p.features.length && !p.references.length) throw Error('画布没有内容');
      return apply(normalized, mode);
    },
  });
  const previewSwitch = dialog.querySelector('#quickPreviewContinuations');
  const previewLabels = quickPreviewOptions.map(([id]) => dialog.querySelector(`#${id}`).closest('label'));
  const updatePreviewOptions = () => {
    for (const label of previewLabels) label.hidden = !previewSwitch.checked;
  };
  previewSwitch.addEventListener('change', updatePreviewOptions);
  updatePreviewOptions();
  const sameLayer = dialog.querySelector('#boxSameLayer');
  const sameSublayer = dialog.querySelector('#boxSameSublayer');
  if (sameLayer && sameSublayer) {
    sameSublayer.addEventListener('change', () => {
      if (sameSublayer.checked) sameLayer.checked = true;
    });
    sameLayer.addEventListener('change', () => {
      if (!sameLayer.checked) sameSublayer.checked = false;
    });
  }
  if (!mobile) enhanceShortcutControls(dialog);
  else {
    enhancePaintColorInput(dialog.querySelector('[name=canvasColor]'), p);
    prepareAndroidSettings(dialog, commands, p.name);
    if (!commands) dialog.querySelector('.dialog-close').setAttribute('aria-label', t('返回首页'));
  }
  return dialog;
}

const shortcutNames = {
  addSelection: '追加选择',
  searchLayer: '搜索图层',
  finish: '完成绘制', continue: '继续绘制', cancel: '取消操作', boolean: '面布尔运算',
  simplify: '简化节点', smooth: '平滑线形', draw: '绘制', chooseLayer: '打开图层选择',
  fit: '适合画布', confirmLayer: '确认图层', restyle: '更改图层', measure: '测量', measureObjects: '测量对象',
  marker: '地名', zoning: '用地', water: '水系', district: '特殊线条', construction: '建筑',
  transport: '交通路线', road: '道路', amenity: '设施', custom: '自定义', insertNode: '插入节点',
  connect: '连接路径', disconnect: '断开路径（解除连接）', reverse: '反转线方向', connector: '生成渠化道', joinRoad: '生成接入道',
  roundabout: '环岛', orthogonal: '正交绘制', engineering: '工程', fill:'智能填充',
  engineeringLine: '工程线段', engineeringCircle: '工程圆', engineeringArc: '工程圆弧',
  engineeringTrim: '工程修剪', engineeringBox: '工程框选', engineeringQuick: '工程快捷绘制', engineeringSpiral: '工程缓和曲线',
  railwayDouble: '复线', railwayTurnout: '道岔', railwayPlatform: '站台',
  bridge: '桥梁区段', tunnel: '隧道区段', save: '保存项目',
  new: '新建地图', open: '打开项目', undo: '撤销', redo: '重做', copy: '复制', cut: '剪切',
  paste: '粘贴', pasteInPlace: '粘贴到原位置', delete: '删除对象',
};
export function shortcutName(key) {
  return shortcutNames[key] || COMMAND_SHORTCUTS[key]?.[1] || CONTEXT_SHORTCUTS[key]?.[1] || key;
}

export function shortcutSettingFields(p) {
  const s = settings(p);
  const hiddenShortcutSettings = new Set([
    ...Array.from({ length: 9 }, (_, index) => `engineeringCandidate${index + 1}`),
    'chooseLayer', 'fit', 'tabEngineering', 'tabFill', 'deleteNode',
  ]);
  const shortcut = (key) => ({ id: 'key_' + key, label: shortcutName(key), value: s.shortcuts[key], shortcut: true });
  const group = (heading, keys) => [{ heading }, ...keys.map(shortcut)];
  const assigned=new Set();
  const section=(heading,keys)=>group(heading,keys.filter(key=>!hiddenShortcutSettings.has(key)&&s.shortcuts[key]!==undefined&&!assigned.has(key)&&assigned.add(key)));
  return [
    ...section('文件与项目',['new','newPlanet','open','save','saveAs','import','export','projectSettings','shortcuts']),
    ...section('编辑与剪贴板',['undo','redo','copy','cut','paste','pasteInPlace','delete','freeTransform','flipHorizontal','flipVertical','cropImage']),
    ...section('选择与节点',['selectTool','boxTool','selectAll','insertNode','deleteNode','connect','disconnect','reverse']),
    ...section('绘制与形状',['draw','finish','cancel','undoNode','hole','boolean','simplify','smooth','orthogonal']),
    { heading: '鼠标与修饰键' },
    { id: 'key_addSelection', label: shortcutNames.addSelection, value: s.shortcuts.addSelection,
      options: [['ctrl', 'Ctrl'], ['shift', 'Shift'], ['ctrl+shift', 'Ctrl / Shift']] },
    { id: 'tapInsertNodeKey', label: '轻按添加节点', value: s.tapInsertNodeKey,
      options: [['ctrl', 'Ctrl'], ['shift', 'Shift'], ['', '停用']] },
    { id: 'tapMoveNodeKey', label: '轻按移动节点', value: s.tapMoveNodeKey,
      options: [['shift', 'Shift'], ['ctrl', 'Ctrl'], ['', '停用']] },
    { id: 'lineDragAction', label: '拖动线以', value: s.lineDragAction,
      options: [['insert', '插入节点'], ['move', '移动线']] },
    { id: 'objectDragModifier', label: '移动线修饰键', value: s.objectDragModifier,
      shortcut: true },
    { id: 'doubleClickDraw', label: '双击画布或线路开始新线', type: 'checkbox', value: s.doubleClickDraw },
    { id: 'drawSnapModifier', label: '临时取消吸附', value: s.drawSnapModifier, shortcut: true },
    { id: 'directionModifier', label: '按固定方向绘制', value: s.directionModifier, shortcut: true },
    ...section('道路与填充',['joinRoad','connector','roundabout','bridge','tunnel','raisePath','lowerPath','fill','measure','measureObjects']),
    ...section('工程绘制',['engineering','engineeringLine','engineeringCircle','engineeringArc','engineeringTrim','engineeringBox','engineeringQuick','engineeringSpiral','engineeringPath', ...Array.from({length:9},(_,i)=>`engineeringCandidate${i+1}`)]),
    ...section('手绘草图转面',['sketch','sketchPencil','sketchEraser','sketchFill','sketchSelection','sketchGenerate','sketchExit']),
    ...section('轨道布置',['railwayDouble','railwayTurnout','railwayPlatform','railwayLock','railwayUnlock']),
    ...section('图层选择',['searchLayer','searchObject','chooseLayer','confirmLayer','previousChoice','nextChoice','restyle','marker','road','transport','water','construction','zoning','amenity','district','custom']),
    ...section('图层管理',['hideLayer','lockLayer','layerOpacity','viewOnly','resetLayers']),
    ...section('视图',['fit','zoomIn','zoomOut','grid','labels','snap','contentPanel','inspector']),
    ...section('样式',['stylePresetOsm','stylePresetGray','stylePresetBright','stylePresetDark','styleImport','styleExport']),
    ...section('选项卡',['tabRoad','tabProperties','tabLayer','tabEngineering','tabFill']),
    ...section('检查与历史',['check','history','snapshots','nameLibrary','help']),
    ...Object.keys(COMMAND_SHORTCUTS).filter(key=>!hiddenShortcutSettings.has(key)&&!assigned.has(key)).map(shortcut),
  ];
}

export function shortcutSettings(p, apply, cancel) {
  const s = settings(p);
  const dialog = showForm({
    id: 'shortcutSettings',
    title: '快捷键',
    live: true,
    cancel,
    fields: shortcutSettingFields(p),
    apply: (values, mode) => {
      const normalized = { shortcutVersion: SHORTCUT_VERSION, shortcuts: { ...s.shortcuts } };
      for (const [key, value] of Object.entries(values)) {
        if (key.startsWith('key_')) normalized.shortcuts[key.slice(4)] = value;
        else normalized[key] = value;
      }
      validateSettings(normalized);
      return apply(normalized, mode);
    },
  });
  enhanceShortcutControls(dialog);
  return dialog;
}

function enhanceShortcutControls(dialog) {
  const grid = dialog.querySelector('#key_draw')?.closest('.form-tab-panel') || dialog.querySelector('.form-scroll');
  grid.classList.add('shortcut-settings-grid');
  const dragAction = dialog.querySelector('#lineDragAction');
  const dragActionLabel = dragAction.closest('label');
  const dragActionChoices = document.createElement('span');
  dragActionChoices.className = 'line-drag-choices';
  const choiceButtons = [['insert', '插入节点'], ['move', '移动线']].map(([value, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
      dragAction.value = value;
      dragAction.dispatchEvent(new Event('change', { bubbles: true }));
    };
    dragActionChoices.append(button);
    return [value, button];
  });
  dragActionLabel.append(dragActionChoices);
  const modifierLabel = dialog.querySelector('#objectDragModifier')?.closest('label')?.querySelector('span');
  const updateModifierLabel = () => {
    if (modifierLabel) modifierLabel.textContent = dragAction.value === 'insert'
      ? '移动线修饰键' : '插入节点修饰键';
    for (const [value, button] of choiceButtons)
      button.setAttribute('aria-pressed', String(dragAction.value === value));
  };
  dragAction.addEventListener('change', updateModifierLabel);
  updateModifierLabel();
}
