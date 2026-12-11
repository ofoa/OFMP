export const RENDER_QUALITY_SCALE = Object.freeze({ high: 1, balanced: 0.75, fast: 0.5 });
export const renderQualityScale = settings => RENDER_QUALITY_SCALE[settings?.renderQuality] ?? 1;

export const INTERFACE_COMPONENTS = [
  {
    heading: '地图显示',
    fields: [{ id: 'renderQuality', label: '渲染质量', type: 'select', default: 'high',
      options: [['high', '清晰'], ['balanced', '均衡'], ['fast', '流畅']] }],
  },
  {
    heading: '绘制选项',
    fields: [
      { id: 'freehandDetail', label: '手绘路径精细度', type: 'select', default: 'balanced',
        options: [['smooth', '更平滑'], ['balanced', '均衡'], ['detail', '保留细节']] },
      { id: 'showDrawingDistance', label: '绘制时显示距离', type: 'checkbox', default: false },
      { id: 'showDrawingBearing', label: '绘制时显示方向角', type: 'checkbox', default: false },
      { id: 'sketchPixelSize', label: '草图像素大小 / m', min: 0.01, max: 1000, step: 'any', default: 1 },
      { id: 'sketchOpacity', label: '手绘不透明度 / %', min: 0, max: 100, step: 1, default: 70 },
    ],
  },
  {
    heading: '快捷键提示',
    id: 'showShortcutHints',
    selector: '#hint',
    fields: [
      { id: 'hintFontSize', label: '字号 / px', min: 9, max: 18, step: 1, default: 12 },
      { id: 'showContinueDrawingHint', label: '显示继续绘制提示', type: 'checkbox', default: true },
      { id: 'showAdministrativeDrawingHint', label: '显示绘制行政区划提示', type: 'checkbox', default: true },
    ],
  },
  {
    heading: '图层',
    id: 'showLayerBadge',
    label: '显示当前图层提示',
    selector: '.active-layer-badge',
    fields: [
      { id: 'pickerRows', label: '图层选择框显示行数', min: 5, max: 21, step: 2, default: 7 },
      { id: 'objectSearchRows', label: '对象搜索每页结果数', min: 1, max: 50, step: 1, default: 8 },
      { id: 'layerSearchChinese', label: '搜索匹配中文', type: 'checkbox', default: true },
      { id: 'layerSearchPinyin', label: '搜索匹配拼音', type: 'checkbox', default: true },
      { id: 'layerSearchEnglish', label: '搜索匹配英文', type: 'checkbox', default: true },
    ],
  },
  {
    heading: '地名生成器',
    fields: [{ id: 'nameGeneratorCount', label: '每批生成数量', min: 1, max: 50, step: 1, default: 10 }],
  },
  { heading: '比例尺', id: 'showScale', selector: '.scale' },
  { heading: '缩放控件', id: 'showZoomControls', selector: '.zoom' },
  { heading: '坐标显示', id: 'showCoordinates', selector: '#position' },
  { heading: '地图标题', id: 'showMapCaption', selector: '.map-caption' },
  { heading: '绘制工具栏', id: 'showDrawingToolbar', selector: '.canvas-bar' },
];
export const INTERFACE_DEFAULTS = Object.fromEntries(
  INTERFACE_COMPONENTS.flatMap((c) => [
    ...(c.id ? [[c.id, true]] : []),
    ...(c.fields || []).map((f) => [f.id, f.default]),
  ]),
);
export function interfaceSettingFields(settings, { mobile = false } = {}) {
  const mobileExcluded = ['showShortcutHints', 'showDrawingToolbar', 'showZoomControls', 'showCoordinates', 'showMapCaption'];
  return INTERFACE_COMPONENTS.filter(c => !mobile || !mobileExcluded.includes(c.id)).flatMap((c) => [
    { heading: c.heading },
    ...(c.id && !(mobile && c.id === 'showLayerBadge')
      ? [{ id: c.id, label: c.label || `显示${c.heading}`, type: 'checkbox', value: settings[c.id] }] : []),
    ...(c.fields || []).map((f) => ({ ...f, type: f.type || 'number', value: settings[f.id] })),
  ]);
}
export function applyInterfaceSettings(document, settings) {
  const mobile = document.documentElement?.classList.contains('android-editor');
  for (const c of INTERFACE_COMPONENTS)
    if (c.id && c.id !== 'showScale')
      document.querySelectorAll(c.selector).forEach((el) => {
        el.hidden = mobile && c.id === 'showShortcutHints' || !settings[c.id] && !(mobile && c.id === 'showDrawingToolbar');
      });
  const hint = document.getElementById('hint');
  if (hint) hint.style.fontSize = `${settings.hintFontSize}px`;
  const viewport = document.getElementById('viewport');
  const quality = settings.renderQuality || 'high';
  if (viewport && viewport.dataset.renderQuality !== quality) viewport.dataset.renderQuality = quality;
}
