import { TOUCH_ACTIONS } from './touch-toolbar.js';
// Hand-drawn, shared 24-unit geometry. Road tools use the same junction and
// centreline vocabulary as the reference drawings in assets, redrawn for 20px.
const icons = {
  guideLine: '<path d="m5 19 14-14"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/>',
  guideCircle: '<circle cx="12" cy="12" r="8"/><path d="M12 12h8"/><circle cx="12" cy="12" r="1"/>',
  guideArc: '<path d="M4 18A14 14 0 0 1 19 4"/><circle cx="4" cy="18" r="1.7"/><circle cx="19" cy="4" r="1.7"/>',
  guideTransition: '<path d="M3 19h4c8 0 8-12 14-14M3 15h5m10-9 3-1 1 3"/>',
  guidePath: '<path d="M3 19h4a7 7 0 0 0 7-7 7 7 0 0 1 7-7M3 15h4a3 3 0 0 0 3-3A11 11 0 0 1 21 1"/>',
  bridge: '<path d="M2 11h20M5 11v8m14-8v8M5 17a7 7 0 0 1 14 0M2 19h20"/>',
  tunnel: '<path d="M3 20v-7a9 9 0 0 1 18 0v7M7 20v-7a5 5 0 0 1 10 0v7M2 20h20"/>',
  ground: '<path d="M3 10h18M3 15h18M5 19l3-4m3 4 3-4m3 4 3-4"/>',
  snapOff: '<path d="M5 4v10a7 7 0 0 0 14 0V4h-5v10a2 2 0 0 1-4 0V4Z M5 9h5 M14 9h5M3 3l18 18"/>',
  select: '<path d="m5 3 14 10-7 1-3 7Z"/>',
  draw: '<path d="m4 20 4-1 12-12-3-3L5 16Z M14 7l3 3 M5 16l3 3"/>',
  erase: '<path d="m3 15 10-11 7 7-8 9H8Z M7 11l8 8m-3 1h9"/>',
  sketchEraseStroke: '<path d="m5 13 8-9 6 5-7 8H9Z M8 10l7 6 M3 20h4m3 0h3m3 0h5"/>',
  sketchEraseRegion: '<path d="M20 11c1 2 1 6-1 8-2 2-5 2-7 1-3 1-6 0-8-2-2-2-2-6 0-8m0-3c1-2 4-4 7-3"/><path d="m7 12 7-8 6 5-6 7h-4Z M10 9l6 5"/>',
  sketchGenerateArea: '<path d="M3 5v2m0 3v2m0 3v2h2M5 3h2m3 0h2m3 0h2v2"/><path d="m7 11 6-4 7 3 1 7-6 4-7-3Z" fill="currentColor" fill-opacity=".2"/><path d="M19 3v4m-2-2h4"/>',
  bucket: '<path d="m4 12 7-7 8 8-7 7Z M8 3l7 7m-8 5h10m4 1s-2 2-2 3a2 2 0 0 0 4 0c0-1-2-3-2-3Z"/>',
  transform: '<path d="m5 8 12-4 3 13-13 3Z M4 5a8 8 0 0 1 9-3m-2-2 2 2-2 2"/><path d="M3 7h4v4H3Z M15 2h4v4h-4Z M18 15h4v4h-4Z M5 18h4v4H5Z" fill="var(--toolbar-icon-surface)"/>',
  simplify:
    '<path d="M3 18 8 5l6 12 7-13" opacity=".4"/><path d="M3 18 21 4"/><circle cx="3" cy="18" r="2"/><circle cx="21" cy="4" r="2"/>',
  smooth: '<path d="M3 19C5 2 10 2 12 12s7 10 9-7"/><circle cx="3" cy="19" r="1.5"/><circle cx="21" cy="5" r="1.5"/>',
  boolean:
    '<rect x="3" y="3" width="12" height="12"/><rect x="9" y="9" width="12" height="12"/><path d="M9 9h6v6H9Z" fill="currentColor" stroke="none" opacity=".5"/>',
  hole: '<path d="M3 3h18v18H3Z M9 9h6v6H9Z"/><path d="m10 10 4 4m0-4-4 4"/>',
  reverse: '<path d="M3 8h17l-4-4 M21 16H4l4 4"/>',
  insert:
    '<path d="m3 18 7-7 11-5"/><circle cx="10" cy="11" r="3" fill="var(--toolbar-icon-surface)"/><path d="M17 14v7 M13.5 17.5h7"/>',
  deleteNodeTool:
    '<path d="M3 18 10 11 21 5" opacity=".45"/><circle cx="10" cy="11" r="3" fill="var(--toolbar-icon-surface)"/><path d="m16 15 6 6m0-6-6 6"/>',
  finish: '<path d="m4 12 5 5L20 5"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  pan: '<path d="M7 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v9c0 5-3 7-7 7-3 0-5-2-7-5l-2-3a2 2 0 0 1 3-2l3 3"/>',
  touchAddSelection: '<path d="m4 3 11 8-5 1-2 5Z M18 13v8m-4-4h8"/>',
  touchMoveObjects: '<path d="M12 2v20M2 12h20m-13-7 3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>',
  selectAll:
    '<rect x="3" y="3" width="18" height="18" stroke-dasharray="3 2"/><rect x="7" y="7" width="4" height="4"/><rect x="13" y="13" width="4" height="4"/>',
  clearSelection: '<path d="M9 3H3v6m12-6h6v6m0 6v6h-6m-6 0H3v-6m5-7 8 8m0-8-8 8"/>',
  continue: '<path d="m3 20 4-1L18 8l-3-3L4 16Z M12 8l3 3 M4 16l3 3 M18 14v8 M14 18h8"/>',
  removeDraftPoint:
    '<path d="M3 18 10 10 20 5" opacity=".5"/><circle cx="3" cy="18" r="1.7"/><circle cx="10" cy="10" r="1.7"/><path d="m17 2 6 6m0-6-6 6"/>',
  lockDirection:
    '<path d="M3 18 18 3m-6 0h6v6"/><rect x="12" y="15" width="9" height="7" rx="1"/><path d="M14 15v-2a2.5 2.5 0 0 1 5 0v2"/>',
  pickDirection: '<path d="M3 19 21 5 M4 4l3 3m4-3 3 3M6 10l3 3"/><path d="m13 13 8 4-4 1-1 4Z"/>',
  cancel: '<path d="m5 5 14 14m0-14L5 19"/>',
  copy: '<path d="M7 4V2h14v14h-2"/><rect x="3" y="7" width="14" height="14" rx="1"/>',
  cut: '<circle cx="5" cy="6" r="3"/><circle cx="5" cy="18" r="3"/><path d="m8 8 13 13M8 16 21 3"/>',
  paste: '<path d="M8 5H4v17h16V5h-4"/><rect x="8" y="2" width="8" height="5" rx="1"/><path d="M8 12h8m-8 5h8"/>',
  pasteInPlace:
    '<path d="M8 5H3v17h17V5h-4"/><rect x="8" y="2" width="8" height="5" rx="1"/><path d="M12 10v9m-4-4h8"/><circle cx="12" cy="15" r="2"/>',
  duplicate: '<rect x="3" y="3" width="12" height="12"/><path d="M18 9h3v12H9v-3m6-7v8m-4-4h8"/>',
  deleteFeature: '<path d="M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  split:
    '<path d="M3 18 9 12m6-5 6-5m-6 10 6 6"/><circle cx="10" cy="11" r="2"/><circle cx="14" cy="8" r="2"/><path d="m15 17 4 4m0-4-4 4"/>',
  raiseLevel: '<path d="m3 17 9 5 9-5M3 13l9 5 9-5M12 14V2m-4 4 4-4 4 4"/>',
  lowerLevel: '<path d="m3 6 9-4 9 4M3 10l9-4 9 4M12 10v12m-4-4 4 4 4-4"/>',
  changeLayer: '<path d="m3 7 9-5 9 5-9 5Z M3 12l9 5 9-5M3 17l9 5 9-5"/>',
  connect:
    '<path d="m3 19 6-6 M15 11l6-6 M9 13l6-2"/><circle cx="9" cy="13" r="2.5" fill="var(--toolbar-icon-surface)"/><circle cx="15" cy="11" r="2.5" fill="var(--toolbar-icon-surface)"/>',
  disconnect:
    '<path d="m3 19 5-5 M16 10l5-5 M10 5l4 14"/><circle cx="8" cy="14" r="2.5"/><circle cx="16" cy="10" r="2.5"/>',
  join: '<path d="M3 7h18 M6 21v-4c0-6 4-10 10-10 M13 4l3 3-3 3"/>',
  channel:
    '<path d="M5 3v18 M3 5h18" stroke-width="1.2" opacity=".5"/><path d="M5 21v-2A14 14 0 0 1 19 5h2" stroke-width="2"/>',
  roundabout:
    '<circle cx="12" cy="12" r="5"/><path d="M12 2v5 M17 12h5 M12 17v5 M2 12h5 M11 6l3 1-1 3 M18 12l-1 3-3-1"/>',
  interchange:
    '<path d="M12 2v20 M2 12h7m6 0h7"/><path d="M12 8a4 4 0 1 0-4 4m4-4a4 4 0 1 1 4 4m-4 4a4 4 0 1 0-4-4m4 4a4 4 0 1 1 4-4" stroke-width="1.35"/>',
  engineering:
    '<path d="M4 21V4 M4 16 21 4" stroke-dasharray="2 3" opacity=".6"/><path d="M4 21C4 11 10 10 21 4"/><circle cx="13" cy="15" r="4"/><path d="m13 15 3-2"/>',
  sketch: '<path d="M4 20V8l5-4 5 2 5-3 2 15-8 3Z"/><path d="M7 16h3v-3h3v-3h4" stroke-width="2"/>',
  parallelRailway:'<path d="M4 21V10q0-6 6-6h11 M9 21V11q0-2 2-2h10 M2 16h9m1-14v9 M15 15h7m-3-3 3 3-3 3"/>',
  turnoutRailway:'<path d="M5 2v20 M19 2v20 M5 20C5 12 19 12 19 4 M2 5h6m-6 5h6m8 4h6m-6 5h6"/>',
  platformRailway:'<path d="M3 2v20M21 2v20M1 6h4M1 18h4M19 6h4M19 18h4"/><path d="M9 4h6v16H9Z" fill="currentColor" fill-opacity=".25"/>',
  fill: '<path d="M10 3H3v18h18v-8"/><path d="M6 12h4v6H6Z M13 13h4v5h-4Z"/><path d="m18 1 1.5 3.5L23 6l-3.5 1.5L18 11l-1.5-3.5L13 6l3.5-1.5Z" fill="currentColor" stroke="none"/>',
  orthogonal:
    '<path d="M4 4v16h16 M8 15h5v5"/><circle cx="4" cy="4" r="1.2" fill="currentColor" stroke="none"/><circle cx="20" cy="20" r="1.2" fill="currentColor" stroke="none"/>',
  measure: '<path d="m3 16 13-13 5 5L8 21Z M13 6l2 2 M10 9l3 3 M7 12l2 2 M4 15l3 3"/>',
  snap: '<path d="M5 4v10a7 7 0 0 0 14 0V4h-5v10a2 2 0 0 1-4 0V4Z M5 9h5 M14 9h5"/>',
  box: '<path d="M9 3H3v6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6" stroke-dasharray="3 2"/><path d="m9 8 8 5-4 1-2 4Z"/>',
  undo: '<path d="m9 4-6 6 6 6 M3 10h10a7 7 0 0 1 7 7v3"/>',
  redo: '<path d="m15 4 6 6-6 6 M21 10H11a7 7 0 0 0-7 7v3"/>',
  fit: '<path d="M9 3H3v6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6"/><rect x="7" y="8" width="10" height="8" rx="1"/>',
};

export function editorToolIcon(icon) {
  return `<svg class="tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icons[icon]}</svg>`;
}

const tools = [
  ['[data-tool="select"]', 'select', '选择与编辑'],
  ['[data-tool="draw"]', 'draw', '绘制对象'],
  ['#continueDrawingTool', 'continue', '继续绘制'],
  ['#freeTransformTool', 'transform', '自由变换'],
  ['[data-tool="insert"]', 'insert', '插入节点'],
  ['#deleteNodeTool', 'deleteNodeTool', '删除节点'],
  ['#joinPaths', 'connect', '连接路径'],
  ['#breakPaths', 'disconnect', '断开路径'],
  ['#simplifyTool', 'simplify', '简化节点'],
  ['#smoothTool', 'smooth', '平滑线形'],
  ['#booleanTool', 'boolean', '面布尔运算'],
  ['#holeTool', 'hole', '绘制孔洞'],
  ['#reverseTool', 'reverse', '反转线方向'],
  ['#editActionsTool', 'more', '更多编辑工具'],
  ['#panTool', 'pan', '平移画面'],
  ['[data-road-tool="road-join"]', 'join', '生成接入道'],
  ['[data-road-tool="road-connector"]', 'channel', '生成渠化道'],
  ['[data-road-tool="road-roundabout"]', 'roundabout', '生成环岛'],
  ['[data-road-tool="road-interchange"]', 'interchange', '生成立交'],
  ['#engineeringTool', 'engineering', '工程绘制'],
  ['#sketchTool', 'sketch', '手绘草图转面'],
  ['#parallelRailwayTool', 'parallelRailway', '生成复线'],
  ['#turnoutRailwayTool', 'turnoutRailway', '生成道岔'],
  ['#platformRailwayTool', 'platformRailway', '绘制站台'],
  ['#fillTool', 'fill', '智能填充'],
  ['#orthogonalTool', 'orthogonal', '正交'],
  ['#measureTool', 'measure', '测量距离与面积'],
  ['#snapToolbar', 'snap', '吸附'],
  ['#boxToolbar', 'box', '框选'],
  ['#undo', 'undo', '撤销'],
  ['#redo', 'redo', '重做'],
  ['#fit', 'fit', '适合画布'],
];
for (const [, actions] of TOUCH_ACTIONS)
  for (const [action, title] of actions) tools.push([`[data-touch-action="${action}"]`, action, title]);

export function toolbarContentWidth(bar) {
  if(!bar)return 0;
  const style=getComputedStyle(bar);
  return [...bar.children].reduce((sum,group)=>{
    const children=[...group.children],gap=parseFloat(getComputedStyle(group).columnGap)||0;
    return sum+children.reduce((n,child)=>{const s=getComputedStyle(child);return n+child.getBoundingClientRect().width+(parseFloat(s.marginLeft)||0)+(parseFloat(s.marginRight)||0);},0)+Math.max(0,children.length-1)*gap;
  },(parseFloat(style.columnGap)||0)+(parseFloat(style.paddingLeft)||0)+(parseFloat(style.paddingRight)||0));
}
export function installToolToolbar(bar, { tooltips = true } = {}) {
  if (!bar) return;
  const doc = bar.ownerDocument;
  const updateSize = () => {
    bar.classList.remove('compact-icons');
    if (toolbarContentWidth(bar) > bar.clientWidth) bar.classList.add('compact-icons');
  };
  if (tooltips) {
    const observer = new ResizeObserver(updateSize);
    observer.observe(bar);
    observer.observe(bar.closest('.workspace'));
    for (const side of bar.closest('.workspace').querySelectorAll('aside')) observer.observe(side);
  }
  const tooltip = doc.createElement('div');
  tooltip.id = 'toolToolbarTooltip';
  tooltip.className = 'tool-toolbar-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  const name = doc.createElement('strong');
  const description = doc.createElement('div');
  tooltip.append(name, description);
  doc.body.append(tooltip);
  let current = null;
  let timer;
  const hide = () => {
    clearTimeout(timer);
    current?.removeAttribute('aria-describedby');
    current = null;
    tooltip.hidden = true;
  };
  const show = (button, title, summary, delay) => {
    hide();
    current = button;
    timer = setTimeout(() => {
      if (!button.isConnected || !button.getClientRects().length) return hide();
      name.textContent = title;
      description.textContent = summary;
      tooltip.hidden = false;
      button.setAttribute('aria-describedby', tooltip.id);
      const anchor = button.getBoundingClientRect();
      const bounds = tooltip.getBoundingClientRect();
      tooltip.style.left = `${Math.max(8, Math.min(anchor.left, doc.documentElement.clientWidth - bounds.width - 8))}px`;
      tooltip.style.top = `${
        anchor.bottom + 8 + bounds.height <= doc.documentElement.clientHeight - 8
          ? anchor.bottom + 8
          : Math.max(8, anchor.top - bounds.height - 8)
      }px`;
    }, delay);
  };
  for (const [selector, icon, title] of tools) {
    const button = bar.querySelector(selector) || doc.querySelector(`.toolbar-actions-popover ${selector}`);
    if (!button) continue;
    const summary = button.title;
    button.removeAttribute('title');
    button.setAttribute('aria-label', title);
    button.setAttribute('aria-description', summary);
    button.classList.add('tool-icon-button');
    button.innerHTML = editorToolIcon(icon);
    if (!tooltips) continue;
    button.addEventListener('pointerenter', () => show(button, title, summary, 320));
    button.addEventListener('pointerleave', hide);
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) show(button, title, summary, 0);
    });
    button.addEventListener('blur', hide);
  }
  bar.addEventListener('pointerdown', hide);
  bar.addEventListener('click', event => {
    hide();
    // A pointer-selected tool leaves keyboard commands with the canvas.
    // Otherwise pressing Tab changes focus modality on the same button and
    // the following Enter is swallowed as toolbar activation.
    const button=event.target.closest('button');
    if(event.detail>0&&button===doc.activeElement)button.blur();
  });
  // Keyboard-focused buttons own activation. Mouse-focused buttons still
  // leave Enter to the map's finish/regenerate shortcut.
  bar.addEventListener('keydown', (event) => {
    if (['Enter', ' '].includes(event.key) && event.target.matches('button:focus-visible')) event.stopPropagation();
  });
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  doc.addEventListener('scroll', hide, true);
  doc.defaultView.addEventListener('resize', hide);
  doc.defaultView.addEventListener('blur', hide);
}
