import { mobileColorSwatch, usesMobileColors } from './android-color-picker.js';
import { editStyleProperty, compactStructureStyles } from '../model/style-authoring.js';
import { editableStyleRanges, compactRangeAppearance, removeRetiredAppearance } from '../model/style-range-authoring.js';
import { GLOBAL_WIDTH_AND_REFERENCE_FIELDS, rangeChoicesFromControls, renderRangeControls, styleOpacityLabel } from './style-range-controls.js';
import { canvasColor } from '../model/style-theme.js';
import { category, projectCategories } from '../model/model.js';
import { isCustomObjectCategory } from '../model/project-catalog.js';
import { baseMinimumZoom } from '../state/settings.js';
import { validateStyleBundle, STYLE_FORMAT, STYLE_VERSION } from '../model/style-io.js';
import { showForm } from './form.js';
import { lineFamily } from '../model/style-resolver.js';
import { defaultIconCollision, defaultIconCollisionPriority } from '../model/style-resource.js';
import { objectAppearanceFromCategory, applyObjectStyleEdit, recolorLayer,
  equalStyleValue, sharedStyleValues, applySharedStyleChanges } from '../model/layer-style-edit.js';
import { mountRecentPalette } from './color-control.js';
import { objectType, isTextCategory } from '../model/catalog.js';
import { PAINT_CLASSES, paintClass } from '../geometry/paint-order.js';
import { ROAD_WIDTH_PRESETS, metricWidthFloor, metricWidthMode } from '../render/road-width-presets.js';
import { normalizeLineStyle } from '../model/line-style-schema.js';
import { t } from './i18n.js';

const patterns = [
  ['solid', '实线'],
  ['dashed', '虚线'],
  ['dotted', '点线'],
  ['sleepers', '枕木线'],
  ['hollow', '中空线'],
];
const patternChoices = () => patterns;
const textureFields = ['texture', 'textureColor', 'textureSize', 'textureName', 'textureSvg', 'textureWidth',
  'textureHeight', 'textureStrokeWidth', 'textureOpacity', 'textureBackground', 'textureBackgroundOpacity',
  'textureMinZoom', 'textureMaxZoom', 'textureLowSvg', 'textureLowUntil'];
const same = (a, b) => (a === '' && b === null) || (a === null && b === '') || JSON.stringify(a) === JSON.stringify(b);
const styleValueFromControl = (path, value) => styleOpacityLabel(path) && value !== '' && value != null ? value / 100 : value;
function takeOldWidthAndReferenceOverrides(style) {
  const kept = {};
  for (const key of GLOBAL_WIDTH_AND_REFERENCE_FIELDS) {
    if (style?.[key] === undefined) continue;
    kept[key] = style[key];
    delete style[key];
  }
  for (const [kind, paint] of Object.entries(style?.structureStyles || {})) {
    const overrides = takeOldWidthAndReferenceOverrides(paint);
    if (Object.keys(overrides).length) (kept.structureStyles ??= {})[kind] = overrides;
    if (!Object.keys(paint).length) delete style.structureStyles[kind];
  }
  if (style?.structureStyles && !Object.keys(style.structureStyles).length) delete style.structureStyles;
  return kept;
}
export async function importSvgText(file, text = null) {
  const sourceName = String(file?.name || '').trim();
  // XML declarations and a UTF-8 BOM are valid in standalone SVG files. The
  // editor stores the inner SVG markup, so normalize those prologues before
  // validating and embedding it.
  const svg = String(text == null ? await file?.text?.() : text)
    .replace(/^\uFEFF/, '')
    .replace(/^\s*<\?xml[^>]*\?>\s*/i, '')
    .trim();
  if (!/^<svg(?:\s|>)/i.test(svg)) throw Error('导入文件不是 SVG');
  return { sourceName, svg };
}
export async function importTexture(file) {
  if (!/\.png$/i.test(file.name) && file.type !== 'image/png') return importSvgText(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes.length < 24 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(12) !== 0x49484452) throw Error('导入文件不是 PNG');
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height) throw Error('PNG 纹理尺寸无效');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return {
    sourceName: file.name,
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" href="data:image/png;base64,${btoa(binary)}"/></svg>`,
  };
}
// The zoom-range editor exposes only dimensions that the active geometry and
// policy actually own.  A polygon has an outline width, a point has an icon
// size, and a line only has a width when the style explicitly supports one.
export function zoomRangeDimensions(c, policy = {}, style = {}, range = {}) {
  if (c?.geometry === 'point') return [['iconSizePx', '图标大小 / px']];
  if (c?.geometry === 'polygon')
    return [
      ['areaStrokeWidthPx', '描边宽度 / px'],
      ...(style.areaIcon || range?.style?.areaIcon ? [['areaIcon.sizePx', '面内图标大小 / px']] : []),
    ];
  if (c?.geometry !== 'line') return [];
  if (style.widthUnits === 'm' || (!style.widthUnits && style.widthM !== undefined && style.widthPx === undefined))
    return [['widthM', '宽度 / m']];
  return [['widthPx', '线宽 / px']];
}
export function layerStyleDialog(project, id, apply, options = {}) {
  const categories = projectCategories(project);
  const objectFeature = options.feature || null;
  const objectMode = !!objectFeature;
  const categoryLayers = options.categoryLayers;
  if (objectMode && !isCustomObjectCategory(objectFeature.category)) return;
  const targetId = objectMode ? objectFeature.category : id;
  const textMode = isTextCategory(targetId);
  const c = category(targetId, project),
    style = compactStructureStyles(
      structuredClone(objectMode ? objectFeature.style || {} : project.styles?.[targetId] || {}),
      objectMode ? objectFeature.styleRanges || [] : project.extensions?.display?.styleRanges?.[targetId] || [],
    );
  if (objectMode && objectFeature.label) style.label = { ...style.label, ...structuredClone(objectFeature.label) };
  const display = objectMode ? { styleRanges: objectFeature.styleRanges || [] } : project.extensions?.display || {};
  const policy = objectMode ? {} : project.extensions?.stylePolicies?.[targetId] || {},
    label = style.label || {},
    line = c.geometry === 'line';
  const touched = new Set();
  const rawRanges = objectMode ? objectFeature.styleRanges || [] : display.styleRanges?.[targetId] || [];
  const rawStyle = objectMode ? objectFeature.style || {} : project.styles?.[targetId] || {};
  let authoredRanges = structuredClone(
    objectMode ? objectFeature.styleRanges || [] : display.styleRanges?.[targetId] || [],
  );
  if(line)normalizeLineStyle(style,authoredRanges,targetId);
  editableStyleRanges(style, authoredRanges);
  // An old preset may depend on per-zoom conversion or shield values. Keep
  // those declarations in order, outside the editable lists and their JSON.
  const oldOverrides = authoredRanges.flatMap((range) => {
    const paint = takeOldWidthAndReferenceOverrides(range.style);
    return Object.keys(paint).length ? [{ ...range, style: paint }] : [];
  });
  for (let i = authoredRanges.length - 1; i >= 0; i--)
    if (!Object.keys(authoredRanges[i].style).length) authoredRanges.splice(i, 1);
  const initial = {},
    bindings = [],
    editedRangeColors = [];
  const field = (key, label, value, extra = {}) => {
    initial[key] = value;
    return { id: key, label, value, ...extra };
  };
  const bind = (key, title, value, path, extra = {}) => {
    bindings.push({ key, path });
    return field(key, title, value, extra);
  };
  const number = (key, title, value, path, extra = {}) =>
    bind(key, title, value, path, { type: 'number', step: 'any', min: 0, ...extra });
  const opacity = (key, value, path) =>
    number(key, styleOpacityLabel(path.join('.')), value == null ? '' : Number((value * 100).toPrecision(14)), path, { max: 100 });
  const color = (key, title, value, path) => bind(key, title, value, path, { type: 'color' });
  const iconCollisionControls = () => [
    bind('iconCollision', '图标避让', style.iconCollision ?? defaultIconCollision(targetId) ?? 'allow', ['iconCollision'], {
      options: [['allow', '允许重叠'], ['layer', '同图层避让'], ['cross', '跨图层避让']],
    }),
    number('iconCollisionPriority', '图标避让优先级', style.iconCollisionPriority ??
      defaultIconCollisionPriority(targetId), ['iconCollisionPriority'], { max: 100 }),
  ];
  const basic = [
    ...(!objectMode ? [
      field('appearanceCategory','从图层复制外观',categories.find(item=>item.id!==targetId&&objectType(item)===objectType(c))?.id,{options:categories.filter(item=>item.id!==targetId&&objectType(item)===objectType(c)&&!isCustomObjectCategory(item.id)).map(item=>[item.id,`${item.group} · ${item.name}`])}),
      field('copyLayerAppearance','复制外观…','',{type:'button'}),
    ]:[]),
    ...(objectMode
      ? [
          field(
            'appearanceCategory',
            '从图层复制外观',
            categories.find((item) => objectType(item) === objectType(c) && !isCustomObjectCategory(item.id))?.id,
            {
              options: categories
                .filter((item) => objectType(item) === objectType(c) && !isCustomObjectCategory(item.id))
                .map((item) => [item.id, `${item.group} · ${item.name}`]),
            },
          ),
          field('copyAppearance', '复制外观…', '', { type: 'button' }),
        ]
      : []),
    ...(!objectMode
      ? [{ heading: '画布' }, field('canvasColor', '画布颜色', canvasColor(project), { type: 'color' })]
      : []),
    { heading: '外观' },
    ...(!textMode && ['line', 'polygon'].includes(c.geometry) ? [bind(
      'paintClass',
      '遮挡优先级',
      paintClass({ ...objectFeature, category: targetId, geometry: c.geometry, style }, project),
      ['paintClass'],
      { options: PAINT_CLASSES },
    )] : []),
    ...(!line?[color('color', c.geometry === 'polygon' ? '填充颜色' : '颜色', style.color || '#000000', ['color'])]:[]),
    opacity('opacity', style.opacity ?? 1, ['opacity']),
    ...(!objectMode
      ? [
          { heading: '对象权限' },
          field('allowColor', '允许对象单独设置颜色', policy.allowColor !== false, { type: 'checkbox' }),
          field('allowVisibility', '允许对象单独设置显示级别', policy.allowVisibility === true, { type: 'checkbox' }),
          field('allowLabelPriority', '允许对象单独设置文字避让优先级',
            policy.allowLabelPriority === true, { type: 'checkbox' }),
          ...(line
            ? [field('allowWidth', '允许对象单独设置宽度', policy.allowWidth !== false, { type: 'checkbox' })]
            : []),
        ]
      : []),
  ];
  const areaIcons =
    c.geometry === 'polygon'
      ? [
          bind('areaIconEnabled', '显示图标', style.areaIcon?.enabled === true, ['areaIcon', 'enabled'], {
            type: 'checkbox',
          }),
          number('areaIconSize', '图标大小 / px', style.areaIcon?.sizePx ?? 14, ['areaIcon', 'sizePx']),
          color('areaIconColor', '图标颜色', style.areaIcon?.color || '#666666', ['areaIcon', 'color']),
          number('areaIconMinZoom', '图标起始层级', style.areaIcon?.minZoom ?? 17, ['areaIcon', 'minZoom'], {
            max: 24,
          }),
          number('areaIconMaxZoom', '图标停止层级', style.areaIcon?.maxZoom ?? 24, ['areaIcon', 'maxZoom'], {
            max: 24,
          }),
          opacity('areaIconOpacity', style.areaIcon?.opacity ?? 1, ['areaIcon', 'opacity']),
          number('areaIconMinArea', '显示图标的最小面积 / px²', style.areaIcon?.minAreaPx ?? 0, [
            'areaIcon',
            'minAreaPx',
          ]),
          ...iconCollisionControls(),
          field('iconImport', '导入 SVG 图标…', '', { type: 'button' }),
          field('iconReset', '移除 SVG 图标', '', { type: 'button' }),
          field('iconName', 'SVG 图标文件名', style.areaIcon?.sourceName || '', {}),
          field(
            'iconSvg',
            'SVG 图标源码',
            style.areaIcon?.svg || '',
            { type: 'textarea' },
          ),
        ]
      : [];
  const strokes = line
      ? [
          { heading: '宽度' },
          bind('widthUnits','宽度单位',style.widthUnits||'m',['widthUnits'],{options:[['m','m（地图米）'],['px','px（屏幕像素）']]}),
          number('widthM','宽度 / m',style.widthM??c.widthM??1,['widthM'],{min:.01}),
          number('widthPx','宽度 / px',style.widthPx??3,['widthPx'],{min:.01}),
          bind('roadWidthPreset', '米制宽度换算', metricWidthMode(style.roadWidthPreset), ['roadWidthPreset'], { options: ROAD_WIDTH_PRESETS }),
          number('widthFactor', '远景加宽系数', style.widthFactor ?? 1, ['widthFactor'], { max: 3, step: 0.05 }),
          number('screenFloorPx', '保底宽度 / px', metricWidthFloor(style, 24), ['screenFloorPx']),
          {heading:'主线'},
          color('color','颜色',style.color||'#000000',['color']),
          bind('lineFamily', '线条行为', lineFamily({ category: targetId }, style), ['lineFamily'], {
            options: [
              ['plain', '普通线'],
              ['road', '道路'],
              ['rail', '铁路'],
              ['water', '水道'],
            ],
          }),
          ...(objectMode ? [['startCap', '起点线帽'], ['endCap', '终点线帽']] : []).map(([key, title]) =>
            bind(key, title, style[key] || 'round', [key], {
              options: [['round', '圆头'], ['butt', '平头'], ['square', '方头']],
            })),
          bind(
            'pattern',
            '线形',
            style.pattern || 'solid',
            ['pattern'],
            { options: patternChoices(style) },
          ),
          field('dashArray','虚线序列（如 4 2）',style.dashArray?.join(' ')||''),
          bind('dashUnits','虚线序列单位',style.dashUnits||'px',['dashUnits'],{options:[['px','px（屏幕像素）'],['world','m（地图米）']]}),
          number('dashPhase','虚线偏移',style.dashPhase??0,['dashPhase'],{ min: undefined }),
          color('arrowColor', '方向箭头颜色', style.arrowColor || '#596660', ['arrowColor']),
          number('arrowSpacingPx', '方向箭头间距 / px', style.arrowSpacingPx ?? '', ['arrowSpacingPx']),
          color('sleeperColor','枕木颜色',style.sleeperColor||'#ffffff',['sleeperColor']),
          color('innerColor','内线颜色',style.innerColor||'#ffffff',['innerColor']),
          number('innerWidthRatio','内线宽度 / 主线宽度',style.innerWidthRatio??.45,['innerWidthRatio']),
          {heading:'沿线图案'},
          field('linePatternSvg','SVG 线型',style.linePattern?.svg||'',{type:'textarea'}),
          number('linePatternWidth', '沿线图案宽度 / px', style.linePattern?.widthPx ?? '', ['linePattern', 'widthPx'], { min: .01 }),
          number('linePatternHeight', '沿线图案高度 / px', style.linePattern?.heightPx ?? '', ['linePattern', 'heightPx'], { min: .01 }),
          field('linePatternLowSvg', '低缩放 SVG 图案', style.linePattern?.lowZoomSvg || '', { type: 'textarea' }),
          number('linePatternLowUntil', '切换至主图案的缩放级别', style.linePattern?.lowZoomUntil ?? '', ['linePattern', 'lowZoomUntil'], { max: 24 }),
          {heading:'副线'},
          bind('secondaryPattern','副线线形',style.secondaryPattern || (style.secondaryColor ? 'solid' : 'none'),['secondaryPattern'],{options:[...patterns.slice(0, 3),['none','无副线']]}),
          color('secondaryColor','副线颜色',style.secondaryColor||'#ffffff',['secondaryColor']),
          number('secondaryWidthRatio','副线宽度比例',style.secondaryWidthRatio??.42,['secondaryWidthRatio']),
          field('secondaryDashArray','副线虚线序列（如 4 2）',style.secondaryDashArray?.join(' ')||''),
          {heading:'描边'},
          bind('casingPattern', '描边线形', style.casingPattern || 'solid', ['casingPattern'], {
            options: [...patterns.slice(0, 3), ['none', '无描边']],
          }),
          opacity('casingOpacity', style.casingOpacity ?? 1, ['casingOpacity']),
          color('edgeColor', '描边颜色', style.edgeColor || '#c5bcb0', ['edgeColor']),
          number('edgeWidthPx', '描边宽度 / px', style.casingWidthPx > 0
            ? Math.max(0, (style.casingWidthPx - Math.max(Number(style.widthPx) || 0,
              style.backgroundColor ? Number(style.backgroundWidthPx) || 0 : 0)) / 2)
            : style.edgeWidthPx ?? .5, ['edgeWidthPx']),
          field('casingDashArray', '描边虚线序列（如 4 2）', style.casingDashArray?.join(' ') || ''),
          color('backgroundColor','描边内底色',style.backgroundColor||'#ffffff',['backgroundColor']),
          number('backgroundWidthPx','描边内底色宽度 / px',style.backgroundWidthPx??0,['backgroundWidthPx']),
        ]
      : c.geometry === 'polygon'
        ? [
            field('texture', '纹理', style.fillPattern?.type || 'solid', {
              options: [
                ['solid', '纯色'],
                ['dots', '点状'],
                ['diagonal', '斜线'],
                ['crosshatch', '交叉线'],
                ['hatch', '水平线'],
                ['svg', '自定义纹理'],
              ],
            }),
            field('textureColor', '纹理颜色', style.fillPattern?.color || '#8a9988', { type: 'color' }),
            field('textureSize', '默认平铺间距 / px', style.fillPattern?.size || 12, {
              type: 'number',
              min: 1,
              max: 256,
            }),
            number('textureWidth', '平铺宽度 / px', style.fillPattern?.width ?? '', ['fillPattern', 'width'], { min: .01 }),
            number('textureHeight', '平铺高度 / px', style.fillPattern?.height ?? '', ['fillPattern', 'height'], { min: .01 }),
            number('textureStrokeWidth', '纹理线宽 / px', style.fillPattern?.strokeWidth ?? '', ['fillPattern', 'strokeWidth']),
            opacity('textureOpacity', style.fillPattern?.opacity, ['fillPattern', 'opacity']),
            color('textureBackground', '纹理底色', style.fillPattern?.background || style.color || '#ffffff', ['fillPattern', 'background']),
            opacity('textureBackgroundOpacity', style.fillPattern?.backgroundOpacity, ['fillPattern', 'backgroundOpacity']),
            number('textureMinZoom', '纹理开始显示级别', style.fillPattern?.minZoom ?? '', ['fillPattern', 'minZoom'], { max: 24 }),
            number('textureMaxZoom', '纹理停止显示级别', style.fillPattern?.maxZoom ?? '', ['fillPattern', 'maxZoom'], { max: 24 }),
            field('textureImport', '导入 SVG 或 PNG 纹理…', '', { type: 'button' }),
            field('textureName', '纹理来源文件名', style.fillPattern?.sourceName || ''),
            field('textureSvg', 'SVG 纹理（导入后内嵌）', style.fillPattern?.svg || '', { type: 'textarea' }),
            field('textureLowSvg', '低缩放 SVG 图案', style.fillPattern?.lowZoomSvg || '', { type: 'textarea' }),
            number('textureLowUntil', '切换至主图案的缩放级别', style.fillPattern?.lowZoomUntil ?? '', ['fillPattern', 'lowZoomUntil'], { max: 24 }),
            color('areaEdgeColor', '边线颜色', style.edgeColor || '#808080', ['edgeColor']),
            number('areaStrokeWidthPx', '描边宽度 / px', style.areaStrokeWidthPx ?? 0, ['areaStrokeWidthPx']),
            number('areaStrokeMinAreaPx', '显示边线的最小面积 / px²', style.areaStrokeMinAreaPx ?? 0, [
              'areaStrokeMinAreaPx',
            ]),
            opacity('areaStrokeOpacity', style.areaStrokeOpacity ?? 1, ['areaStrokeOpacity']),
          ]
        : [
            bind('iconVisible', '显示点图标', (style.iconVisible ?? !textMode) === true, ['iconVisible'], { type: 'checkbox' }),
            bind('iconShape', '图标形状', style.iconShape || 'custom', ['iconShape'], {
              options: [['circle', '圆形'], ['square', '方形'], ['triangle', '三角形'], ['custom', '自定义']],
            }),
            number('iconSizePx', '图标大小 / px', style.iconSizePx ?? 16, ['iconSizePx']),
            number('iconStrokeWidthPx', '图标描边 / px', style.iconStrokeWidthPx ?? 0, ['iconStrokeWidthPx'], {
              max: 32,
            }),
            color('iconStrokeColor', '图标描边颜色', style.iconStrokeColor || '#ffffff', ['iconStrokeColor']),
            ...iconCollisionControls(),
            field('iconImport', '导入自定义 SVG 图标…', '', { type: 'button' }),
            field('iconReset', '移除自定义图标', '', { type: 'button' }),
            field('iconName', '自定义图标文件名', style.iconSourceName || ''),
            field('iconSvg', '自定义 SVG 源码', style.iconSvg || '', { type: 'textarea' }),
          ];
  const text = [
    color('labelColor', '文字颜色', label.color || style.color || '#000000', ['label', 'color']),
    number('labelSize', '字号 / px', label.sizePx ?? 12, ['label', 'sizePx']),
    bind('labelFamily', '字体', label.fontFamily || 'sans-serif', ['label', 'fontFamily']),
    bind('labelFontStyle','文字样式',label.fontStyle||'normal',['label','fontStyle'],{options:[['normal','常规'],['italic','斜体']]}),
    bind('labelWeight', '字重', String(label.weight || 400), ['label', 'weight'], {
      options: [
        ['400', '正常'],
        ['500', '中等'],
        ['600', '半粗'],
        ['700', '粗体'],
      ],
    }),
    color('haloColor', '文字描边颜色', label.haloColor || '#ffffff', ['label', 'haloColor']),
    number('haloPx', '文字描边 / px', label.haloPx ?? 1, ['label', 'haloPx']),
    opacity('labelOpacity', label.opacity ?? 1, ['label','opacity']),
    number('labelMarginPx','文字边距 / px',label.marginPx??7,['label','marginPx']),
    number('labelWrapWidthPx','换行宽度 / px',label.wrapWidthPx??'', ['label','wrapWidthPx']),
    number('labelLineSpacing','行距 / px',label.lineSpacing??'', ['label','lineSpacing'],{min:-1000}),
    ...(line ? [number('labelSpacingPx','沿线文字间距 / px',label.spacingPx??'', ['label','spacingPx'])] : []),
    number('labelOffsetPx','垂直偏移 / px',label.offsetPx??'', ['label','offsetPx'],{min:-1000}),
    ...(c.geometry === 'point' ? [number('labelDy','图标下方垂直偏移 / px',label.dy??'', ['label','dy'],{min:-1000})] : []),
    number('labelAngle','文字角度',label.angle??'', ['label','angle'],{min:-360,max:360}),
    ...(line ? [bind('boundaryNames', '关联地名分列边界两侧', label.boundaryNames === true, ['label', 'boundaryNames'], {
      type: 'checkbox',
    })] : []),
    ...(c.geometry !== 'point' ? [number('labelAreaMinPx','显示文字的最小面积 / px²',label.areaMinPx??0,['label','areaMinPx'])] : []),
    number('labelRepeatDistancePx','同名文字最小间距 / px',label.repeatDistancePx??'', ['label','repeatDistancePx']),
    number('labelMinZoom', '文字开始显示级别', label.minZoom ?? '', ['label', 'minZoom'], { max: 24, step: 0.5 }),
    number('labelMaxZoom', '文字停止显示级别', label.maxZoom ?? '', ['label', 'maxZoom'], { max: 24, step: 0.5 }),
    ...(c.geometry !== 'polygon'
      ? [
          bind(
            'labelPosition',
            '文字位置',
            line && !['line', 'horizontal', 'left', 'right'].includes(label.position)
              ? 'line'
              : label.position || 'auto',
            ['label', 'position'],
            {
              options: line
                ? [
                    ['line', '沿线路'],
                    ['horizontal', '水平居中'],
                    ['left', '线路左侧'],
                    ['right', '线路右侧'],
                  ]
                : [
                    ['auto', '自动'],
                    ['left', '左侧'],
                    ['right', '右侧'],
                    ['below', '图标下方'],
                    ['below-first', '优先图标下方'],
                    ['above', '图标上方'],
                    ['center', '居中'],
                  ],
            },
          ),
        ]
      : []),
    number('labelPriority', '文字避让优先级', label.priority ?? 0, ['label', 'priority'], {
      min: -10000,
      max: 10000,
    }),
    bind('collisionGroup', '避让分组', label.collisionGroup || '', ['label', 'collisionGroup']),
    bind('allowOverlap', '允许文字重叠', !!label.allowOverlap, ['label', 'allowOverlap'], {
      type: 'checkbox',
    }),
  ];
  const zoom = [
    field(
      'minZoom',
      objectMode ? '对象开始显示级别' : '图层开始显示级别',
      objectMode
        ? (objectFeature.display?.minZoom ?? baseMinimumZoom(c, project))
        : (display.minZoom?.[targetId] ?? baseMinimumZoom(c, project)),
      { type: 'number', min: 0, max: 24, step: 0.5 },
    ),
    field(
      'maxZoom',
      objectMode ? '对象停止显示级别' : '图层停止显示级别',
      objectMode ? (objectFeature.display?.maxZoom ?? '') : (display.maxZoom?.[targetId] ?? ''),
      { type: 'number', min: 0, max: 24, step: 0.5 },
    ),
  ];
  const ref = style.roadRef || {};
  const references = line
    ? [
        bind('refEnabled', '显示道路编号', !!ref.enabled, ['roadRef', 'enabled'], { type: 'checkbox' }),
        bind('refPlacement', '排列方式', ref.placement || 'shield', ['roadRef', 'placement'], {
          options: [
            ['shield', '编号框，沿线路重复'],
            ['line', '文字沿线路排列'],
          ],
        }),
        color('refFill', '填充颜色', ref.fillColor || '#f1f1f1', ['roadRef', 'fillColor']),
        color('refStroke', '描边颜色', ref.strokeColor || '#c6c6c6', ['roadRef', 'strokeColor']),
        number('refStrokeWidth', '描边宽度 / px', ref.strokeWidthPx ?? 1, ['roadRef', 'strokeWidthPx']),
        color('refColor', '文字颜色', ref.color || '#333333', ['roadRef', 'color']),
        number('refSize', '字号 / px', ref.sizePx ?? 10, ['roadRef', 'sizePx']),
        number('refFontWidth', '字符宽度 / px', ref.fontWidthPx ?? 6.2, ['roadRef', 'fontWidthPx']),
        number('refFontHeight', '字符高度 / px', ref.fontHeightPx ?? 12.1, ['roadRef', 'fontHeightPx']),
        number('refRadius', '圆角 / px', ref.radiusPx ?? 2, ['roadRef', 'radiusPx']),
        number('refPaddingX', '水平留白 / px', ref.paddingXPx ?? 4, ['roadRef', 'paddingXPx']),
        number('refPaddingY', '垂直留白 / px', ref.paddingYPx ?? 2, ['roadRef', 'paddingYPx']),
        number('refMinZoom', '开始显示级别', ref.minZoom ?? 13, ['roadRef', 'minZoom'], { max: 24 }),
        number('refMaxZoom', '停止显示级别', ref.maxZoom ?? 24, ['roadRef', 'maxZoom'], { max: 24 }),
        number('refSpacing', '同一线路间距 / px', ref.spacingPx ?? 760, ['roadRef', 'spacingPx']),
        number('refRepeat', '相同编号最小间距 / px', ref.repeatDistancePx ?? 400, ['roadRef', 'repeatDistancePx']),
        number('refMargin', '避让留白 / px', ref.marginPx ?? 0, ['roadRef', 'marginPx']),
        number('refMaxChars', '每行最多字符', ref.maxChars ?? 11, ['roadRef', 'maxChars'], { min: 1, step: 1 }),
        number('refMaxRows', '每框最多行数', ref.maxRows ?? 4, ['roadRef', 'maxRows'], { min: 1, step: 1 }),
      ]
    : [];
  const advanced = [
    field('styleJSON', objectMode ? '完整对象样式 JSON' : '完整图层样式 JSON', JSON.stringify(style, null, 2), {
      type: 'textarea',
      help: '保留全部高级属性。图形控件只覆盖本次实际修改的字段；未修改字段沿用此 JSON。',
    }),
    field('rangesJSON', objectMode ? '对象缩放区间 JSON' : '缩放区间 JSON', JSON.stringify(authoredRanges, null, 2), {
      type: 'textarea',
    }),
  ];
  function parsed(raw, name) {
    try {
      return JSON.parse(raw);
    } catch {
      throw Error(name + '不是有效 JSON');
    }
  }
  function dash(value) {
    const out = value
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (out.length && (out.length % 2 || out.some((n) => !Number.isFinite(n) || n < 0) || !out.some((n) => n > 0)))
      throw Error('虚线序列需要偶数个非负数');
    return out;
  }
  const rangeFields = rangeChoicesFromControls([basic, strokes, areaIcons, text, references], bindings);
  function parseValues(values, touched, batchRanges = null) {
    const out = parsed(values.styleJSON, '样式'),
      ranges = batchRanges ?? parsed(values.rangesJSON, '缩放区间');
    if (!out || typeof out !== 'object' || Array.isArray(out)) throw Error('样式必须为 JSON 对象');
    if (!Array.isArray(ranges)) throw Error('缩放区间不是有效 JSON');
    if (!batchRanges && ranges.some((range) => [range?.style, ...Object.values(range?.style?.structureStyles || {})]
      .some((paint) => GLOBAL_WIDTH_AND_REFERENCE_FIELDS.some((key) => paint?.[key] !== undefined))))
      throw Error('宽度换算和编号应在图层全局设置');
    if (!batchRanges) ranges.push(...structuredClone(oldOverrides));
    for (const key of ['color', 'edgeColor'])
      if (values[key] && !same(values[key], initial[key])) recolorLayer(out, [], key, values[key]);
    const conversionKeys = ['roadWidthPreset', 'widthFactor', 'screenFloorPx'];
    const changedConversion = line && (values.widthUnits === 'm' || batchRanges) &&
      conversionKeys.some((key) => touched.has(key) || !same(values[key], initial[key]));
    for (const { key, path } of bindings)
      if (touched.has(key) || !same(values[key], initial[key])) {
        if (conversionKeys.includes(key)) continue;
        const value = values[key];
        if (key === 'paintClass') {
          // One selected plane governs the geometry at every zoom and on
          // every structure, including styles imported with old overrides.
          out.paintClass = value;
          for (const record of [out, ...ranges.map(range => range.style)]) {
            if (!record) continue;
            if (record !== out) delete record.paintClass;
            for (const branch of Object.values(record.structureStyles || {})) delete branch.paintClass;
          }
          continue;
        }
        editStyleProperty(
          out, [],
          path,
          key === 'labelWeight' ? Number(value) : styleValueFromControl(path.join('.'), value),
        );
        if (path[0] === 'roadRef')
          for (const { style } of ranges)
            for (const paint of [style, ...Object.values(style?.structureStyles || {})])
              if (paint?.roadRef) delete paint.roadRef[path[1]];
      }
    if (changedConversion) {
      out.roadWidthPreset = values.roadWidthPreset;
      if (values.roadWidthPreset === 'road') {
        out.widthFactor = Number.isFinite(values.widthFactor) ? values.widthFactor : 1;
        out.screenFloorPx = Number.isFinite(values.screenFloorPx) ? values.screenFloorPx : 0.5;
      } else {
        delete out.widthFactor;
        delete out.screenFloorPx;
      }
    }
    if (line && (changedConversion || !same(values.widthUnits, initial.widthUnits))) {
      for (const branch of [out, ...ranges.map(({ style }) => style)].filter(Boolean)) {
        for (const part of [branch, ...Object.values(branch.structureStyles || {})]) {
          if (part !== out && changedConversion)
            for (const key of conversionKeys) delete part[key];
          if (part !== out && !same(values.widthUnits, initial.widthUnits)) delete part.widthUnits;
        }
      }
    }
    if (values.iconSvg !== undefined && values.iconSvg.trim() && !/^\s*<svg[\s>]/i.test(values.iconSvg))
      throw Error('SVG 图标请使用导入按钮，不能填写网址');
    if ((touched.has('iconSvg') || !same(values.iconSvg, initial.iconSvg)) && values.iconSvg !== undefined) {
      editStyleProperty(
        out,
        c.geometry === 'point' ? ranges : [],
        c.geometry === 'polygon' ? ['areaIcon', 'svg'] : ['iconSvg'],
        values.iconSvg.trim() || undefined,
      );
    }
    if (values.iconName !== undefined && (!batchRanges || touched.has('iconName'))) {
      const parent = c.geometry === 'polygon' ? (out.areaIcon ??= {}) : out,
        key = c.geometry === 'polygon' ? 'sourceName' : 'iconSourceName';
      if (values.iconName.trim()) parent[key] = values.iconName.trim();
      else delete parent[key];
    }
    if (line) {
      if(values.widthUnits==='px'&&(touched.has('widthUnits')||touched.has('widthPx')))out.widthPx=Number(values.widthPx)||3;
      if(touched.has('pattern')&&['dashed','dotted','sleepers'].includes(out.pattern)&&!values.dashArray.trim())out.dashArray=out.pattern==='dotted'?[1,3]:[4,2];
      for (const key of ['dashArray', 'casingDashArray', 'secondaryDashArray'])
        if (touched.has(key) || values[key] !== initial[key]) {
          const sequence = dash(values[key]);
          editStyleProperty(out, [], [key], sequence.length ? sequence : undefined);
        }
      if (touched.has('linePatternSvg') || !same(values.linePatternSvg, initial.linePatternSvg))
        editStyleProperty(out, [], ['linePattern', 'svg'], values.linePatternSvg.trim() || undefined);
      if (touched.has('linePatternLowSvg') || !same(values.linePatternLowSvg, initial.linePatternLowSvg))
        editStyleProperty(out, [], ['linePattern', 'lowZoomSvg'], values.linePatternLowSvg.trim() || undefined);
      if (!out.linePattern?.svg) delete out.linePattern;
    }
    removeRetiredAppearance(out, c.geometry);
    if (
      c.geometry === 'polygon' &&
      textureFields.some(
        (k) => touched.has(k) || !same(values[k], initial[k]),
      )
    ) {
      if (values.texture === 'solid') delete out.fillPattern;
      else if (values.texture === 'svg') {
        if (!String(values.textureSvg || '').trim()) throw Error('请导入或填写 SVG 纹理');
        out.fillPattern = {
          ...(out.fillPattern || {}),
          type: 'svg',
          svg: values.textureSvg,
          ...(values.textureName?.trim() ? { sourceName: values.textureName.trim() } : {}),
        };
        if (touched.has('textureColor') || !same(values.textureColor, initial.textureColor)) out.fillPattern.color = values.textureColor;
        if (touched.has('textureSize') || !same(values.textureSize, initial.textureSize)) out.fillPattern.size = values.textureSize;
      } else out.fillPattern = { ...(out.fillPattern || {}), type: values.texture, color: values.textureColor, size: values.textureSize };
      if (out.fillPattern) {
        if (touched.has('textureLowSvg') || !same(values.textureLowSvg, initial.textureLowSvg))
          editStyleProperty(out, [], ['fillPattern', 'lowZoomSvg'], values.textureLowSvg.trim() || undefined);
        for (const [control, key] of [['textureWidth','width'],['textureHeight','height'],['textureStrokeWidth','strokeWidth'],['textureOpacity','opacity'],['textureBackgroundOpacity','backgroundOpacity'],['textureMinZoom','minZoom'],['textureMaxZoom','maxZoom']]) {
          if (touched.has(control) || !same(values[control], initial[control])) {
            const value = values[control];
            if (value === '' || value == null) delete out.fillPattern[key];
            else out.fillPattern[key] = styleValueFromControl('fillPattern.' + key, Number(value));
          }
        }
        if (touched.has('textureBackground') || !same(values.textureBackground, initial.textureBackground))
          out.fillPattern.background = values.textureBackground;
        if (touched.has('textureName') || !same(values.textureName, initial.textureName)) {
          if (values.textureName?.trim()) out.fillPattern.sourceName = values.textureName.trim();
          else delete out.fillPattern.sourceName;
        }
      }
    }
    if (
      c.geometry === 'polygon' &&
      textureFields.some(
        (k) => touched.has(k) || !same(values[k], initial[k]),
      )
    )
      editStyleProperty(out, [], ['fillPattern'], out.fillPattern);
    for (const key of ['color', 'edgeColor']) {
      if (values[key] && !same(values[key], initial[key])) recolorLayer(out, [], key, values[key]);
    }
    if (!batchRanges) compactRangeAppearance(out, ranges);
    validateStyleBundle({
      format: STYLE_FORMAT,
      version: STYLE_VERSION,
      styles: { [id]: batchRanges ? structuredClone(out) : out },
      display: { styleRanges: { [id]: batchRanges ? structuredClone(ranges) : ranges } },
    });
    return {
      style: out,
      styleRanges: ranges,
      preserveRangeOverrides: true,
      minZoom: values.minZoom,
      maxZoom: values.maxZoom,
      recentColors: [
        ...bindings
          .filter(({ key, path }) => /color$/i.test(path.at(-1)) && !same(values[key], initial[key]))
          .map(({ key }) => values[key]),
        ...editedRangeColors,
      ],
      removeFillPattern: !out.fillPattern,
      removeStructureStyles: !out.structureStyles,
      removeDashArray: !out.dashArray,
      removeLinePattern: !out.linePattern,
      canvasColor: values.canvasColor,
      policies: objectMode
        ? undefined
        : {
            ...policy,
            allowColor: values.allowColor,
            allowVisibility: values.allowVisibility,
            allowLabelPriority: values.allowLabelPriority,
            ...(line ? { allowWidth: values.allowWidth } : {}),
          },
    };
  }
  if (options.readFields) return { initial, rawStyle, rawRanges, parseValues };
  const layerFields = categoryLayers?.map(layerId => ({
    id: layerId, ...layerStyleDialog(project, layerId, null, { readFields: true }),
  }));
  const mixed = new Set();
  let sharedPaint, commonRanges, sharedRangeJSON;
  if (layerFields) {
    sharedPaint = sharedStyleValues(layerFields.map(layer => layer.rawStyle));
    const first = layerFields[0].rawRanges;
    commonRanges = layerFields.every(layer => equalStyleValue(layer.rawRanges, first));
    authoredRanges = structuredClone(commonRanges ? first : []);
    sharedRangeJSON = JSON.stringify(authoredRanges, null, 2);
    const shared = sharedStyleValues(layerFields.map(layer => layer.initial));
    for (const key of Object.keys(initial)) if (!Object.hasOwn(shared, key)) mixed.add(key);
  }
  let dialog;
  dialog = showForm({
    id: objectMode ? 'objectStyle' : 'layerStyle',
    title: objectMode
      ? `自定义${textMode ? '文本' : c.geometry === 'point' ? '点' : c.geometry === 'line' ? '线' : '面'}样式`
      : layerFields ? '类别样式' : '图层样式',
    tabs: [
      { label: '基础', fields: basic },
      {
        label: c.geometry === 'point' ? '图标' : c.geometry === 'polygon' ? '填充' : '线条',
        fields: strokes,
      },
      ...(c.geometry === 'polygon' ? [{ label: '图标', fields: areaIcons }] : []),
      { label: '文字', fields: text },
      ...(line ? [{ label: '编号', fields: references }] : []),
      { label: '显示级别', fields: zoom },
      { label: 'JSON', fields: advanced },
    ].map((tab) => ({ ...tab, fields: tab.fields.map(({ help, ...field }) => {
      if (!layerFields) return field;
      if (field.id === 'styleJSON') return { ...field, value: JSON.stringify(sharedPaint, null, 2) };
      if (field.id === 'rangesJSON') return { ...field, value: sharedRangeJSON };
      if (!mixed.has(field.id) || field.type === 'button' || field.id === 'appearanceCategory') return field;
      return { ...field, value: '', ...(field.options && !field.options.some(([key]) => key === '')
        ? { options: [['', ''], ...field.options] } : {}) };
    }) })),
    action: async (name, _values, controls) => {
      if(name==='copyLayerAppearance'&&!objectMode){
        const source=_values.appearanceCategory;
        const draft={...project,styles:{...project.styles},extensions:{...project.extensions,display:structuredClone(project.extensions.display||{}),stylePolicies:structuredClone(project.extensions.stylePolicies||{})}};
        for (const target of categoryLayers || [targetId]) {
          draft.styles[target] = structuredClone(project.styles[source] || {});
          for (const key of ['minZoom','maxZoom','styleRanges']) {
            const values = draft.extensions.display[key] ??= {};
            const value = project.extensions.display?.[key]?.[source];
            if (value === undefined) delete values[target];
            else values[target] = structuredClone(value);
          }
          draft.extensions.stylePolicies[target]=structuredClone(project.extensions.stylePolicies?.[source]||{});
        }
        dialog.close();layerStyleDialog(draft,targetId,apply,{...options,copiedCategory:!!layerFields});return;
      }
      if (name === 'copyAppearance' && objectMode) {
        const draft = structuredClone(objectFeature);
        applyObjectStyleEdit(draft, objectAppearanceFromCategory(project, _values.appearanceCategory));
        dialog.close();
        layerStyleDialog(project, targetId, apply, { ...options, feature: draft });
        return;
      }
      if (name === 'iconReset') {
        for (const control of [controls.iconName, controls.iconSvg]) {
          control.value = '';
          control.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return;
      }
      if (!['iconImport', 'textureImport'].includes(name)) return;
      const texture = name === 'textureImport';
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = texture ? '.svg,.png,image/svg+xml,image/png' : '.svg,image/svg+xml';
      input.hidden = true;
      // A modal dialog makes the rest of the document inert, including file
      // inputs. Keep the chooser in the active modal's interaction subtree.
      dialog.append(input);
      try {
        await new Promise((resolve, reject) => {
          input.oncancel = () => resolve();
          input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) {
              resolve();
              return;
            }
            try {
              const imported = await (texture ? importTexture(file) : importSvgText(file));
              const control = controls[texture ? 'textureSvg' : 'iconSvg'],
                sourceName = controls[texture ? 'textureName' : 'iconName'];
              if (!texture && controls.areaIconEnabled) {
                controls.areaIconEnabled.checked = true;
                controls.areaIconEnabled.dispatchEvent(new Event('input', { bubbles: true }));
              }
              if (texture && controls.texture) controls.texture.value = 'svg';
              if (texture && controls.texture) controls.texture.dispatchEvent(new Event('input', { bubbles: true }));
              if (texture && imported.width && imported.height) {
                controls.textureWidth.value = imported.width;
                controls.textureHeight.value = imported.height;
                for (const dimension of [controls.textureWidth, controls.textureHeight])
                  dimension.dispatchEvent(new Event('input', { bubbles: true }));
              }
              control.value = imported.svg;
              sourceName.value = imported.sourceName;
              control.dispatchEvent(new Event('input', { bubbles: true }));
              sourceName.dispatchEvent(new Event('input', { bubbles: true }));
              control.dispatchEvent(new Event('change', { bubbles: true }));
              sourceName.dispatchEvent(new Event('change', { bubbles: true }));
              resolve();
            } catch (error) {
              reject(error);
            }
          };
          input.click();
        });
      } finally {
        input.remove();
      }
    },
    apply: (values) => {
      if (!layerFields) return apply(parseValues(values, touched));
      const paint = parsed(values.styleJSON, '样式');
      const editedRanges = parsed(values.rangesJSON, '缩放区间');
      if (!paint || typeof paint !== 'object' || Array.isArray(paint)) throw Error('样式必须为 JSON 对象');
      if (!Array.isArray(editedRanges) || editedRanges.some(rule => !rule?.style ||
          typeof rule.style !== 'object' || Array.isArray(rule.style))) throw Error('缩放区间不是有效 JSON');
      const rangesChanged = !equalStyleValue(editedRanges, authoredRanges);
      const editedFields = new Set([...touched].filter(key => !['styleJSON', 'rangesJSON', 'appearanceCategory'].includes(key)));
      if (!editedFields.size && !rangesChanged && equalStyleValue(paint, sharedPaint) && !options.copiedCategory) return true;
      const newRules = editedRanges.filter(rule => Object.keys(rule.style).length).map((rule, index) => {
        if (commonRanges && index < authoredRanges.length && authoredRanges.some(original => equalStyleValue(original, rule))) return rule;
        return { ...rule, categoryRule: true };
      });
      const edits = layerFields.map(layer => {
        const next = { ...layer.initial };
        for (const key of editedFields) if (Object.hasOwn(next, key) && Object.hasOwn(values, key)) next[key] = values[key];
        next.styleJSON = JSON.stringify(applySharedStyleChanges(layer.rawStyle, sharedPaint, paint));
        const rules = !rangesChanged ? layer.rawRanges : commonRanges ? newRules : [...layer.rawRanges, ...newRules];
        if (next.minZoom === '') next.minZoom = null;
        const payload = layer.parseValues(next, editedFields, structuredClone(rules));
        if (!editedFields.has('canvasColor')) delete payload.canvasColor;
        return [layer.id, payload];
      });
      return apply(edits);
    },
  });
  dialog.classList.add('layer-style-editor');
  for (const event of ['input', 'change'])
    dialog.addEventListener(event, (e) => {
      if (e.target.name) touched.add(e.target.name);
    });
  // Keep navigation and Apply visible while the active page scrolls.
  const nav = dialog.querySelector('.form-tabs'),
    scroll = dialog.querySelector('.form-scroll');
  if (!dialog.classList.contains('android-settings-page')) scroll.before(nav);
  const input = (key) => dialog.querySelector(`[name="${key}"]`);
  for (const key of mixed) {
    if (['styleJSON', 'rangesJSON', 'appearanceCategory'].includes(key)) continue;
    const control = input(key);
    if (!control) continue;
    control.dataset.categoryMixed = 'true';
    if (control.type === 'checkbox') control.indeterminate = true;
    if (control.type === 'color') control.dataset.authoredColor = '';
    control.addEventListener('input', () => { delete control.dataset.categoryMixed; }, { once: true });
  }
  for (const { key, path } of bindings) {
    const control = input(key);
    if (control) control.dataset.stylePath = path.join('.');
  }
  const assetPaths = c.geometry === 'polygon'
    ? { texture: 'fillPattern.type', textureColor: 'fillPattern.color', textureSize: 'fillPattern.size',
        textureSvg: 'fillPattern.svg', textureLowSvg: 'fillPattern.lowZoomSvg', textureName: 'fillPattern.sourceName',
        iconSvg: 'areaIcon.svg', iconName: 'areaIcon.sourceName' }
    : line
      ? { dashArray: 'dashArray', casingDashArray: 'casingDashArray', secondaryDashArray: 'secondaryDashArray',
          linePatternSvg: 'linePattern.svg', linePatternLowSvg: 'linePattern.lowZoomSvg' }
      : { iconSvg: 'iconSvg', iconName: 'iconSourceName' };
  for (const [key, path] of Object.entries(assetPaths)) {
    const control = input(key);
    if (control) control.dataset.stylePath = path;
  }
  if (c.geometry === 'polygon') {
    const texture = input('texture');
    const updateTexture = () => {
      const kind = texture.value, patterned = kind !== 'solid', svg = kind === 'svg';
      for (const key of ['textureColor', 'textureSize', 'textureWidth', 'textureHeight', 'textureOpacity',
        'textureBackground', 'textureBackgroundOpacity', 'textureMinZoom', 'textureMaxZoom'])
        input(key).closest('label').hidden = !patterned;
      input('textureStrokeWidth').closest('label').hidden = !patterned || svg;
      for (const key of ['textureName', 'textureSvg', 'textureLowSvg', 'textureLowUntil'])
        input(key).closest('label').hidden = !svg;
    };
    texture.addEventListener('input', updateTexture);
    texture.addEventListener('change', updateTexture);
    updateTexture();
  }
  if (c.geometry === 'point') {
    const shape = input('iconShape');
    const visible = input('iconVisible');
    const source = input('iconSvg');
    const importButton = dialog.querySelector('#iconImport');
    const resetButton = dialog.querySelector('#iconReset');
    const sourceActions = document.createElement('div');
    sourceActions.className = 'point-icon-actions';
    shape.closest('label').after(sourceActions);
    sourceActions.append(importButton, resetButton);
    const updatePointIcon = () => {
      const enabled = visible.checked || !!visible.dataset.categoryMixed;
      const formal = enabled && (shape.value === 'custom' || !!shape.dataset.categoryMixed);
      const custom = Boolean(source.value.trim());
      for (const key of ['iconShape', 'iconSizePx', 'iconStrokeWidthPx', 'iconStrokeColor'])
        input(key).closest('label').hidden = !enabled;
      sourceActions.hidden = !formal;
      input('iconName').closest('label').hidden = !formal;
      source.closest('label').hidden = !formal;
      resetButton.hidden = !custom;
    };
    for (const control of [visible, shape, source])
      control.addEventListener('input', updatePointIcon);
    updatePointIcon();
  }
  if (c.geometry === 'point' || c.geometry === 'polygon') {
    const visible = input(c.geometry === 'point' ? 'iconVisible' : 'areaIconEnabled');
    const mode = input('iconCollision');
    const priority = input('iconCollisionPriority');
    const updateIconCollision = () => {
      const enabled = visible.checked || !!visible.dataset.categoryMixed;
      mode.closest('label').hidden = !enabled;
      priority.closest('label').hidden = !enabled || (mode.value !== 'cross' && !mode.dataset.categoryMixed);
    };
    for (const control of [visible, mode]) control.addEventListener('input', updateIconCollision);
    updateIconCollision();
  }
  const zoomPanel = input('minZoom').closest('.form-tab-panel');
  const host = document.createElement('div');
  host.className = 'style-range-editor';
  const title = document.createElement('h3');
  title.textContent = '缩放区间外观';
  host.append(title);
  const rows = document.createElement('div');
  host.append(rows);
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = '＋ 添加缩放区间';
  host.append(add);
  zoomPanel.append(host);
  let ranges = structuredClone(authoredRanges);
  const save = () => {
    input('rangesJSON').value = JSON.stringify(ranges, null, 2);
  };
  const enhanceColors = (row) => {
    for (const control of row.querySelectorAll('input[type="color"]')) {
      if (control.parentElement.classList.contains('style-color-input')) continue;
      // Native color inputs silently coerce rgba() to black. The authored
      // value belongs to the text/form control; the native picker is a view.
      const value = control.dataset.authoredColor ?? initial[control.name] ?? control.value,
        swatch = usesMobileColors() ? mobileColorSwatch(control, project) : document.createElement('input'),
        caption = control.closest('label').firstChild.textContent;
      if (!usesMobileColors()) swatch.type = 'color';
      control.type = 'text';
      control.className = 'style-color-hex';
      control.value = value;
      control.dataset.colorFor = control.dataset.rangeField || control.id;
      const inheritedColor = /^(bridge|tunnel)_/.test(control.name);
      const cssColor = control.dataset.colorFor.endsWith('haloColor');
      if (!cssColor) {
        control.pattern = '#[0-9a-fA-F]{6}';
        control.maxLength = 7;
      }
      const updateSwatch = () => {
        if (control.value === '' && control.dataset.categoryMixed) {
          swatch.classList.add('color-unset');
          control.setCustomValidity('');
          return;
        }
        if (control.value === '' && inheritedColor) {
          control.placeholder = '继承图层外观';
          swatch.classList.add('color-unset');
          control.setCustomValidity('');
          return;
        }
        if (control.value === '' && control.clearColorOverride) {
          control.clearColorOverride();
          control.placeholder = '沿用图层';
          swatch.classList.add('color-unset');
          control.setCustomValidity('');
          return;
        }
        const valid = cssColor ? CSS.supports('color', control.value) : /^#[0-9a-f]{6}$/i.test(control.value);
        control.setCustomValidity(valid ? '' : t('请输入有效颜色'));
        if (!valid) return;
        const rgba = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(control.value);
        swatch.value = rgba
          ? '#' +
            rgba
              .slice(1, 4)
              .map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0'))
              .join('')
          : control.value;
        swatch.classList.remove('color-unset');
      };
      control.setAttribute('aria-label', caption + ' 颜色值');
      swatch.setAttribute('aria-label', caption + ' 选色');
      const wrap = document.createElement('span');
      wrap.className = 'style-color-input';
      control.before(wrap);
      wrap.append(swatch, control);
      swatch.disabled = control.disabled;
      if (!control.disabled && !usesMobileColors()) mountRecentPalette(control, project, { floating: true, host: wrap });
      control.addEventListener('input', updateSwatch);
      swatch.oninput = () => {
        control.value = swatch.value;
        control.dispatchEvent(new Event('input', { bubbles: true }));
      };
      if (control.dataset.emptyColor === 'true') {
        control.value = '';
        control.placeholder = control.dataset.emptyPlaceholder;
        swatch.classList.add('color-unset');
      } else updateSwatch();
    }
  };
  const expandedRanges = new Set();
  const mergeStyleTree = (target, source) => {
    for (const [key, value] of Object.entries(source || {}))
      target[key] = value && typeof value === 'object' && !Array.isArray(value)
        ? mergeStyleTree(target[key] && typeof target[key] === 'object' ? target[key] : {}, value)
        : value;
    return target;
  };
  const render = () => {
    const scrollingPanel = dialog.classList.contains('android-settings-page') ? zoomPanel : scroll;
    const previousScroll = scrollingPanel.scrollTop;
    const currentRow = [...rows.children].find(
      (row) => row.getBoundingClientRect().bottom >= scrollingPanel.getBoundingClientRect().top,
    );
    const currentIndex = currentRow?.dataset.rangeIndex,
      currentTop = currentRow?.getBoundingClientRect().top;
    rows.replaceChildren();
    ranges.forEach((range, index) => {
      const row = document.createElement('div');
      row.className = 'style-range-row';
      row.dataset.rangeIndex = index;
      const header = document.createElement('div');
      header.className = 'style-range-header style-range-no-color';
      for (const [key, caption, value] of [
        ['minZoom', '从 z', range.minZoom ?? 0],
        ['maxZoom', '至 z', range.maxZoom == null ? 24 : Math.floor(Number(range.maxZoom) + 1e-6)],
      ]) {
        const label = document.createElement('label'),
          title = document.createElement('span'),
          control = document.createElement('input');
        title.className = 'style-range-caption';
        title.textContent = caption;
        control.type = 'number';
        control.min = '0';
        control.max = '24';
        control.step = '1';
        control.value = value;
        control.dataset.rangeField = key;
        control.oninput = () => {
          if (control.checkValidity()) {
            if (control.value === '') delete range[key];
            else range[key] = Number(control.value);
            save();
          }
        };
        label.append(title, control);
        header.append(label);
      }
      row.append(header);
      const activePolicy = objectMode ? {} : { ...policy, allowWidth: input('allowWidth')?.checked };
      const rowZoom = Number(range.minZoom ?? 0);
      const effectiveRangeStyle = ranges.slice(0, index + 1)
        .filter((candidate) => rowZoom >= Number(candidate.minZoom ?? -Infinity) && rowZoom <= Math.floor(Number(candidate.maxZoom ?? 24)))
        .reduce((result, candidate) => mergeStyleTree(result, candidate.style), {});
      const choices = rangeFields.filter(([key]) => !['widthM', 'widthPx'].includes(key) ||
        !!input('widthUnits')?.dataset.categoryMixed || zoomRangeDimensions(c, activePolicy,
          { ...style, widthUnits: input('widthUnits')?.value || style.widthUnits }, range).some(([path]) => path === key));
      const canEdit = (path) => {
        const key = path.split('.').at(-1);
        if (c.geometry === 'point' && key === 'paintClass') return false;
        if (!objectMode && ['startCap', 'endCap'].includes(key)) return false;
        if (['arrowColor', 'arrowSpacingPx'].includes(key)) return input('lineFamily')?.value === 'road';
        if (line && path === 'label.areaMinPx')
          return effectiveRangeStyle.label?.boundaryNames ?? input('boundaryNames').checked;
        return path !== 'label.priority' || !input('allowLabelPriority')?.checked;
      };
      row.dataset.dimensionCount = String(choices.filter(([key]) => canEdit(key)).length);
      const details = renderRangeControls({
        row,
        range,
        style,
        effectiveStyle: effectiveRangeStyle,
        choices,
        line,
        save,
        render: () => {
          expandedRanges.add(index);
          render();
        },
        enhanceColors,
        canEdit,
      });
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'style-range-toggle';
      const open = expandedRanges.has(index);
      details.hidden = !open;
      toggle.textContent = open ? '收起' : '编辑';
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? '收起缩放区间属性' : '展开缩放区间属性');
      toggle.onclick = () => {
        if (expandedRanges.has(index)) expandedRanges.delete(index);
        else expandedRanges.add(index);
        const open = expandedRanges.has(index);
        details.hidden = !open;
        toggle.textContent = open ? '收起' : '编辑';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? '收起缩放区间属性' : '展开缩放区间属性');
      };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = '删除区间';
      remove.setAttribute('aria-label', '删除区间');
      remove.onclick = () => {
        ranges.splice(index, 1);
        expandedRanges.clear();
        save();
        render();
      };
      header.append(toggle, remove);
      rows.append(row);
    });
    const anchor = [...rows.children].find((row) => row.dataset.rangeIndex === currentIndex);
    scrollingPanel.scrollTop = anchor ? scrollingPanel.scrollTop + anchor.getBoundingClientRect().top - currentTop : previousScroll;
  };
  add.onclick = () => {
    ranges.push({ minZoom: 15, maxZoom: 24, style: {}, ...(layerFields ? { categoryRule: true } : {}) });
    save();
    render();
  };
  input('rangesJSON').onchange = () => {
    try {
      const next = JSON.parse(input('rangesJSON').value);
      if (Array.isArray(next)) {
        ranges = next;
        render();
      }
    } catch {
      /* The form reports invalid JSON on apply. */
    }
  };
  const boundaryNames = input('boundaryNames');
  const showBoundaryArea = () => {
    if (boundaryNames) input('labelAreaMinPx').closest('label').hidden = !boundaryNames.checked && !boundaryNames.dataset.categoryMixed;
  };
  showBoundaryArea();
  boundaryNames?.addEventListener('change', () => {
    showBoundaryArea();
    render();
  });
  input('lineFamily')?.addEventListener('change', render);
  const priorityPermission = input('allowLabelPriority');
  if (priorityPermission) {
    const priorityRow = input('labelPriority').closest('label');
    const updatePriority = () => {
      priorityRow.hidden = priorityPermission.checked;
      render();
    };
    priorityPermission.addEventListener('change', updatePriority);
    updatePriority();
  } else render();
  enhanceColors(dialog);
  const updateWidthMode = () => {
    if(!line)return;
    const metric=input('widthUnits').value==='m';
    const mixedUnits = !!input('widthUnits').dataset.categoryMixed;
    input('roadWidthPreset').closest('label').hidden=!metric && !mixedUnits;
    const updatePaintControls = () => {
      const hide = (key, hidden) => { input(key).closest('label').hidden = hidden; };
      const main = input('pattern').value, casing = input('casingPattern').value, secondary = input('secondaryPattern').value;
      const dashed = ['dashed', 'dotted', 'sleepers'].includes(main);
      const sideDash = ['dashed', 'dotted'].includes(secondary);
      const borderDash = ['dashed', 'dotted'].includes(casing);
      hide('widthM', !metric && !mixedUnits);
      hide('widthPx', metric && !mixedUnits);
      for (const key of ['arrowColor', 'arrowSpacingPx']) hide(key, input('lineFamily').value !== 'road' && !input('lineFamily').dataset.categoryMixed);
      for (const key of ['screenFloorPx', 'widthFactor']) hide(key,
        (!metric && !mixedUnits) || input('roadWidthPreset').value !== 'road');
      hide('dashArray', !dashed && main !== '');
      for (const key of ['dashUnits', 'dashPhase']) hide(key, !dashed && !sideDash && !borderDash && ![main, secondary, casing].includes(''));
      hide('sleeperColor', !['sleepers', ''].includes(main));
      hide('innerColor', !['hollow', ''].includes(main));
      hide('innerWidthRatio', !['sleepers', 'hollow', ''].includes(main));
      for (const key of ['secondaryColor', 'secondaryWidthRatio']) hide(key, secondary === 'none');
      hide('secondaryDashArray', !sideDash && secondary !== '');
      const hasSvg = !!input('linePatternSvg').value.trim();
      for (const key of ['linePatternWidth', 'linePatternHeight', 'linePatternLowSvg']) hide(key, !hasSvg);
      hide('linePatternLowUntil', !hasSvg || !input('linePatternLowSvg').value.trim());
      for (const key of ['casingOpacity', 'edgeColor', 'backgroundColor', 'backgroundWidthPx'])
        hide(key, casing === 'none');
      hide('casingDashArray', !borderDash && casing !== '');
      hide('edgeWidthPx', casing === 'none');
    };
    updatePaintControls();
  };
  for(const key of ['lineFamily','widthUnits','roadWidthPreset','pattern','secondaryPattern','casingPattern'])input(key)?.addEventListener('change', updateWidthMode);
  for (const key of ['linePatternSvg', 'linePatternLowSvg'])
    input(key)?.addEventListener('input', updateWidthMode);
  for(const [key,array]of [['pattern','dashArray'],['secondaryPattern','secondaryDashArray'],['casingPattern','casingDashArray']])input(key)?.addEventListener('change',()=>{
    if(['dashed','dotted','sleepers'].includes(input(key).value)&&!input(array).value.trim()){input(array).value=input(key).value==='dotted'?'1 3':'4 2';touched.add(array);}
  });
  updateWidthMode();
  if (dialog.classList.contains('android-settings-page')) {
    for (const panel of scroll.querySelectorAll('.form-tab-panel')) {
      let rows;
      for (const item of [...panel.children]) {
        if (!rows || item.matches('h3,hr')) {
          const card = document.createElement('section');
          card.className = 'android-settings-card';
          rows = document.createElement('div');
          rows.className = 'android-settings-rows';
          panel.append(card);
          if (item.matches('h3')) card.append(item);
          card.append(rows);
          if (item.matches('h3,hr')) {
            if (item.matches('hr')) item.remove();
            continue;
          }
        }
        rows.append(item);
      }
    }
  }
  return dialog;
}
