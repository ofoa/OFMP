import { toolbarContentWidth } from './tool-toolbar.js';
export function installSidebars() {
  const workspace = document.querySelector('.workspace');
  const left = document.querySelector('.layers');
  const right = document.querySelector('.inspector');
  const mobile = document.documentElement.classList.contains('android-editor');
  // The layer browser splits into a tab column and a list, so the old 260px
  // default truncated layer names and action buttons.
  const DEFAULT_LEFT_WIDTH = 340;
  let leftWidth = mobile ? 0 : DEFAULT_LEFT_WIDTH,
    rightWidth = mobile ? 0 : 300,
    normalRightWidth = 300,
    planetMode = false;
  function update() {
    if (mobile) {
      workspace.classList.toggle('android-left-open', !!leftWidth);
      workspace.classList.toggle('android-right-open', !!rightWidth);
      document.getElementById('androidLayers')?.setAttribute('aria-expanded', String(!!leftWidth));
      document.getElementById('androidInspector')?.setAttribute('aria-expanded', String(!!rightWidth));
      return;
    }
    workspace.style.gridTemplateColumns = `${leftWidth}px minmax(0, 1fr) ${rightWidth}px`;
    left.style.visibility = leftWidth ? '' : 'hidden';
    left.style.minWidth = '0';
    right.style.minWidth = '0';
    right.style.display = rightWidth ? '' : 'none';
    workspace.querySelector('.sidebar-resizer.right')?.style.setProperty('display', rightWidth ? '' : 'none');
    applyPositions();
  }
  let dragging = null;
  const move = (event) => {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    const delta = event.clientX - dragging.start;
    // Keep both tool groups clickable. Raising the native minimum width does
    // not resize an existing window while a sidebar handle is being dragged.
    const available = Math.max(0,workspace.clientWidth-dragging.toolbarWidth-2);
    if (dragging.side === 'left') leftWidth = Math.max(0, Math.min(500, available-rightWidth, dragging.width + delta));
    else normalRightWidth = rightWidth = Math.max(240, Math.min(500, available-leftWidth, dragging.width - delta));
    update();
  };
  const finish = (event) => {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    event.stopPropagation();
    if (dragging.side === 'left' && leftWidth < 35) leftWidth = 0;
    dragging = null; update();
  };
  window.addEventListener('pointermove', move, {capture:true,passive:false});
  window.addEventListener('pointerup', finish, true);
  window.addEventListener('pointercancel', finish, true);
  window.addEventListener('blur', () => { dragging = null; });
  for (const [side, pane] of [
    ['left', left],
    ['right', right],
  ]) {
    if (mobile) break;
    const handle = document.createElement('div');
    handle.className = 'sidebar-resizer ' + side;
    handle.title = side === 'left' ? '拖动调整地图内容栏' : '拖动调整属性栏';
    workspace.append(handle);
    handle.onpointerdown = (event) => {
      event.preventDefault(); event.stopPropagation();
      handle.setPointerCapture(event.pointerId);
      dragging = {side,pointerId:event.pointerId,start:event.clientX,
        toolbarWidth:toolbarContentWidth(workspace.querySelector('.canvas-bar')),
        width:side === 'left' ? leftWidth : rightWidth};
    };
    handle.ondblclick = () => {
      if (side === 'left') leftWidth = DEFAULT_LEFT_WIDTH;
      else normalRightWidth = rightWidth = 300;
      update();
    };
  }
  function applyPositions() {
    if (mobile) return;
    workspace.querySelector('.sidebar-resizer.left').style.left = Math.max(0, leftWidth - 3) + 'px';
    workspace.querySelector('.sidebar-resizer.right').style.right = Math.max(0, rightWidth - 3) + 'px';
  }
  update();
  applyPositions();
  return {
    refreshMobile: update,
    closeMobile() {
      if (!mobile || !(leftWidth || rightWidth)) return;
      leftWidth = rightWidth = 0;
      update();
    },
    setPlanetMode(enabled) {
      enabled = !!enabled;
      if (enabled === planetMode) return;
      if (enabled) {
        // Remember the plane editor width once on entry. Repeated planet
        // refreshes must leave a manually resized inspector unchanged.
        if (!planetMode) normalRightWidth = rightWidth || normalRightWidth || 300;
        rightWidth = 0;
      } else {
        rightWidth = mobile ? 0 : normalRightWidth || 300;
      }
      planetMode = enabled;
      update();
      applyPositions();
    },
    setPlanetReferenceEditing(enabled) {
      if (mobile || !planetMode) return;
      rightWidth = enabled ? (normalRightWidth || 300) : 0;
        update();
      applyPositions();
    },
    openRight() {
      if (mobile || rightWidth) return;
      rightWidth = 300;
      leftWidth = 0;
      update();
    },
    toggleRight() {
      if (mobile) return;
      rightWidth = rightWidth ? 0 : 300;
        update();
    },
    toggleLeft() {
      leftWidth = leftWidth ? 0 : DEFAULT_LEFT_WIDTH;
      if (mobile && leftWidth) rightWidth = 0;
      update();
    },
  };
}
