// Asynchronous reference caches (rasterised SVGs and downscaled bitmap tiers)
// become available independently of map rendering.  On the ordinary editor
// they only change reference paint, so coalesce their notifications and patch
// the persistent #referenceScene instead of invalidating the vector scene.
// Planet rendering still owns its combined reference/background markup and
// keeps its explicit full redraw.
export function createReferenceRefreshScheduler({
  isPlanet,
  refreshReferences,
  redrawScene,
  requestFrame = (callback) => requestAnimationFrame(callback),
}) {
  let pending = false;
  return function scheduleReferenceRefresh() {
    if (isPlanet()) {
      redrawScene();
      return;
    }
    if (pending) return;
    pending = true;
    requestFrame(() => {
      pending = false;
      // The project may have switched to a planet while the frame was queued.
      if (!isPlanet()) refreshReferences();
    });
  };
}
