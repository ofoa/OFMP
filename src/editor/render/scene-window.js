// Keep a little geometry outside the screen so panning can move the SVG
// viewBox without rebuilding the vector scene on every pointer movement.
export function sceneCoverage(scene, view) {
  if (!scene) return 0;
  const width = Math.max(0, Math.min(scene.x + scene.w, view.x + view.w) - Math.max(scene.x, view.x));
  const height = Math.max(0, Math.min(scene.y + scene.h, view.y + view.h) - Math.max(scene.y, view.y));
  return width * height;
}

export function sceneNeedsRefresh(scene, view, paintedLayout, layout) {
  if (paintedLayout !== layout || !scene) return true;
  const reserveX = Math.max(0, Math.min(view.w * .05, (scene.w - view.w) / 4));
  const reserveY = Math.max(0, Math.min(view.h * .05, (scene.h - view.h) / 4));
  return view.x < scene.x + reserveX || view.y < scene.y + reserveY ||
    view.x + view.w > scene.x + scene.w - reserveX || view.y + view.h > scene.y + scene.h - reserveY;
}

export function cameraSceneFits(scene, frame, view, current, settled, buffer) {
  if (settled) return frame.w === view.w && frame.h === view.h && sceneWindow(view, scene, buffer) === scene;
  if (frame.w > view.w * 4 || view.w > frame.w * 4) return false;
  const coverage = sceneCoverage(scene, view);
  return coverage > 0 && coverage >= sceneCoverage(current, view);
}

export function sceneWindow(view, previous = null, buffer = 0.35) {
  if (!buffer) return { ...view, screenW: view.w, screenH: view.h };
  const reserveX = view.w * 0.05;
  const reserveY = view.h * 0.05;
  if (previous?.screenW === view.w && previous?.screenH === view.h &&
      view.x >= previous.x + reserveX && view.y >= previous.y + reserveY &&
      view.x + view.w <= previous.x + previous.w - reserveX &&
      view.y + view.h <= previous.y + previous.h - reserveY)
    return previous;
  return {
    x: view.x - view.w * buffer,
    y: view.y - view.h * buffer,
    w: view.w * (1 + 2 * buffer),
    h: view.h * (1 + 2 * buffer),
    screenW: view.w,
    screenH: view.h,
  };
}
