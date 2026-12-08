import * as THREE from "../../assets/vendor/three/three.module.js";
import { localGlobeGrid } from "./globe-grid.js";
import {
  geographicCoordinate,
  projectCoordinate,
  planetExtent,
  longitudeLabel,
  latitudeLabel,
} from "./coordinates.js";
import { polarMode } from "./polar.js";
import { globeSelectionGeometry } from "./globe-selection.js";
import {
  GeographicRasterScene,
  RasterTextureStore,
} from "./raster-renderer.js";
import { projectedRasterFrame } from "./raster-geography.js";

const rad = Math.PI / 180;
function surface(longitude, latitude, planet, altitude = 1) {
  const lat = latitude * rad,
    lon = longitude * rad;
  const e2 = planet.flattening * (2 - planet.flattening);
  const n = altitude / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return new THREE.Vector3(
    n * Math.cos(lat) * Math.sin(lon),
    n * (1 - e2) * Math.sin(lat),
    n * Math.cos(lat) * Math.cos(lon),
  );
}
function globeGeometry(planet) {
  const geometry = new THREE.SphereGeometry(1, 192, 128);
  const position = geometry.attributes.position,
    uv = geometry.attributes.uv;
  for (let i = 0; i < position.count; i++) {
    const q = surface(uv.getX(i) * 360 - 180, uv.getY(i) * 180 - 90, planet);
    position.setXYZ(i, q.x, q.y, q.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}
export class GlobeView {
  constructor(host, planet, { onPick, onMove, onChange, onPress, onRelease, onCropStart, onCropCancel, onRender, textureStore = null }) {
    this.host = host;
    this.planet = planet;
    this.onPick = onPick;
    this.onMove = onMove;
    this.onChange = onChange;
    this.onRender = onRender;
    this.renderFrame = 0;
    this.renderWidth = 0;
    this.renderHeight = 0;
    this.longitude = planet.longitude || 0;
    this.latitude = planet.latitude ?? 20;
    this.zoom = planet.zoom || 1;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    });
    // A globe frame is a full-canvas WebGL pass.  Capping the backing store
    // at 1.5x keeps interaction close to GIS viewers on high-DPI displays
    // without changing the map's logical CSS resolution.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    host.append(this.renderer.domElement);
    this.labels = document.createElement("div");
    this.labels.className = "globe-labels";
    host.append(this.labels);
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.ownsTextureStore = !textureStore;
    this.textureStore = textureStore || new RasterTextureStore();
    this.rasters = new GeographicRasterScene(this.renderer, this.textureStore, () => this.requestRender());
    this.vectorRasters = new GeographicRasterScene(
      this.renderer,
      this.textureStore,
    );
    this.vectorLayers = new Map();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 20);
    const geometry = globeGeometry(planet);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: "#dce6df" }),
    );
    this.group.add(this.mesh);
    this.grid = new THREE.Group();
    this.group.add(this.grid);
    this.selectionGroup = new THREE.Group();
    this.selectionFill = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: "#2f9b70", transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthTest: true, depthWrite: false }),
    );
    this.selectionOutline = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: "#16875d", depthTest: true, depthWrite: false }),
    );
    this.selectionGroup.add(this.selectionFill, this.selectionOutline);
    this.selectionGroup.visible = false;
    this.group.add(this.selectionGroup);
    this.selectionData = null;
    this.labelData = [];
    this.labelPool = [];
    const line = (coordinates) => {
      const geo = new THREE.BufferGeometry().setFromPoints(
        coordinates.map(([lon, lat]) => surface(lon, lat, planet, 1.001)),
      );
      this.grid.add(
        new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({
            color: "#547e89",
            transparent: true,
            opacity: 0.55,
          }),
        ),
      );
    };
    for (let lon = -180; lon < 180; lon += 30) {
      line(Array.from({ length: 181 }, (_, i) => [lon, i - 90]));
      this.labelData.push({ lon, meridian: true, text: longitudeLabel(lon) });
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      line(Array.from({ length: 361 }, (_, i) => [i - 180, lat]));
      this.labelData.push({ lat, meridian: false, text: latitudeLabel(lat) });
    }
    this.ray = new THREE.Raycaster();
    this.abort = new AbortController();
    const options = { signal: this.abort.signal };
    const canvas = this.renderer.domElement;
    canvas.dataset.ofmpGlobeCanvas = '';
    canvas.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 && e.button !== 1) return;
        canvas.setPointerCapture(e.pointerId);
        this.drag = {
          button: e.button,
          x: e.clientX,
          y: e.clientY,
          lon: this.longitude,
          lat: this.latitude,
          moved: false,
          cropStart: this.interaction === 'crop' && e.pointerType === 'touch' ? this.pick(e) : null,
          reference: e.button === 0 && !this.interaction && onPress?.(this.pick(e), e),
        };
      },
      options,
    );
    canvas.addEventListener(
      "pointermove",
      (e) => {
        if (this.drag?.reference) {
          this.drag.moved ||= Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) > 3;
        } else if (this.drag && (this.drag.button === 1 || !this.interaction)) {
          const dx = e.clientX - this.drag.x,
            dy = e.clientY - this.drag.y;
          this.drag.moved ||= Math.hypot(dx, dy) > 3;
          this.longitude =
            ((((this.drag.lon - (dx * 0.25) / this.zoom + 180) % 360) + 360) %
              360) -
            180;
          this.latitude = Math.max(
            -89.9,
            Math.min(89.9, this.drag.lat + (dy * 0.25) / this.zoom),
          );
          this.requestRender();
          this.cameraChanged = true;
          return; // Camera motion does not need a surface hit per pointer event.
        }
        if (this.drag?.cropStart && !this.drag.moved &&
            Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) > 4) {
          this.drag.moved = true;
          this.drag.startedCrop = onCropStart?.(this.drag.cropStart);
        }
        const point = this.pick(e);
        if (point) onMove?.(point, e);
      },
      options,
    );
    canvas.addEventListener(
      "pointerup",
      (e) => {
        if (this.drag?.reference) {
          onRelease?.(this.drag.moved ? this.pick(e) : null, e);
        } else if (
          this.drag &&
          this.drag.button === 0 &&
          (!this.drag.moved || this.interaction === "crop")
        ) {
          const p = this.pick(e);
          if (p) onPick?.(p);
        }
        this.drag = null;
        this.cameraChanged = true;
        this.requestRender();
      },
      options,
    );
    canvas.addEventListener("pointercancel", () => {
      if (this.drag?.reference) onRelease?.(null);
      if (this.drag?.startedCrop) onCropCancel?.();
      this.drag = null;
    }, options);
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom = Math.max(
          0.5,
          Math.min(50000, this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)),
        );
        this.requestRender();
        this.cameraChanged = true;
      },
      { ...options, passive: false },
    );
    this.resize = new ResizeObserver(() => this.requestRender());
    this.resize.observe(host);
    this.render();
  }
  requestRender() {
    if (this.disposed || this.renderFrame) return;
    this.renderFrame = requestAnimationFrame(() => {
      this.renderFrame = 0;
      this.render();
      if (this.cameraChanged) {
        this.cameraChanged = false;
        this.onChange?.(this);
      }
    });
  }
  setSelection(box) {
    // Keep the overlay just above the ellipsoid but below the near plane even
    // at street-level zoom. A fixed 1.003 radius is clipped by the camera when
    // the user zooms in close to the surface.
    const overlayAltitude = 1 + Math.min(0.0005, 0.1 / Math.max(1, this.zoom));
    const geometry = globeSelectionGeometry(box?.selectionCorners, this.planet.flattening, 24, overlayAltitude);
    if (!geometry) {
      this.selectionData = null;
      this.selectionGroup.visible = false;
      this.requestRender();
      return;
    }
    const fill = new THREE.BufferGeometry();
    fill.setAttribute("position", new THREE.Float32BufferAttribute(geometry.positions, 3));
    fill.setIndex(geometry.indices);
    fill.computeVertexNormals();
    const outline = new THREE.BufferGeometry();
    outline.setAttribute("position", new THREE.Float32BufferAttribute(geometry.outline, 3));
    this.selectionFill.geometry.dispose();
    this.selectionOutline.geometry.dispose();
    this.selectionFill.geometry = fill;
    this.selectionOutline.geometry = outline;
    this.selectionData = geometry;
    this.selectionGroup.visible = true;
    this.requestRender();
  }
  screenScale(projection = this.planet) {
    const r =
        this.frameRect || this.renderer.domElement.getBoundingClientRect(),
      y = r.top + r.height / 2,
      a = this.pick({ clientX: r.left + r.width / 2 - 1, clientY: y }, r),
      b = this.pick({ clientX: r.left + r.width / 2 + 1, clientY: y }, r);
    if (!a || !b) return r.width / (2 * Math.PI * this.planet.radius);
    if (!["north", "south"].includes(projection.editorProjection))
      b.longitude =
        a.longitude + ((b.longitude - a.longitude + 540) % 360) - 180;
    const p = projectCoordinate(a.longitude, a.latitude, projection),
      q = projectCoordinate(b.longitude, b.latitude, projection);
    return 2 / Math.max(1e-12, Math.hypot(q.x - p.x, q.y - p.y));
  }
  visibleWindow(projection = this.planet, margin = 0.3) {
    const r =
        this.frameRect || this.renderer.domElement.getBoundingClientRect(),
      points = [];
    for (const x of [0, 0.25, 0.5, 0.75, 1])
      for (const y of [0, 0.25, 0.5, 0.75, 1]) {
        const g = this.pick(
          {
            clientX: r.left + x * r.width,
            clientY: r.top + y * r.height,
          },
          r,
        );
        if (g) {
          g.longitude =
            this.longitude +
            (((g.longitude - this.longitude + 540) % 360) - 180);
          points.push(projectCoordinate(g.longitude, g.latitude, projection));
        }
      }
    if (!points.length) return null;
    const x = Math.min(...points.map((p) => p.x)),
      y = Math.min(...points.map((p) => p.y)),
      w = Math.max(...points.map((p) => p.x)) - x,
      h = Math.max(...points.map((p) => p.y)) - y;
    return {
      x: x - w * margin,
      y: y - h * margin,
      w: w * (1 + 2 * margin),
      h: h * (1 + 2 * margin),
    };
  }
  // Used by desktop visual regression tests to inspect the source canvas
  // before WebGL compositing. The renderer backbuffer is not guaranteed to be
  // readable after a frame when preserveDrawingBuffer is disabled.
  textureProbe() {
    let image =
      [...this.rasters.layers.values()].find((layer) => layer.mesh.visible)
        ?.texture.image || this.mesh?.material?.map?.image;
    if (image && !image.getContext) {
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      image = canvas;
    }
    if (!image?.getContext) return { ok: false, reason: "no-texture-canvas" };
    const width = image.width,
      height = image.height,
      context = image.getContext("2d");
    if (!width || !height || !context)
      return { ok: false, reason: "empty-texture-canvas" };
    const data = context.getImageData(0, 0, width, height).data;
    let textured = 0,
      samples = 0;
    for (
      let y = Math.floor(height * 0.2);
      y < Math.floor(height * 0.8);
      y += Math.max(4, Math.floor(height / 90))
    )
      for (
        let x = Math.floor(width * 0.2);
        x < Math.floor(width * 0.8);
        x += Math.max(4, Math.floor(width / 90))
      ) {
        const i = (y * width + x) * 4,
          r = data[i],
          g = data[i + 1],
          b = data[i + 2],
          a = data[i + 3];
        samples++;
        if (
          a > 20 &&
          (Math.min(r, g, b) < 190 ||
            Math.max(r, g, b) - Math.min(r, g, b) > 38)
        )
          textured++;
      }
    return {
      ok: textured > Math.max(20, samples * 0.015),
      textured,
      samples,
      width,
      height,
    };
  }
  pick(
    event,
    box = this.frameRect || this.renderer.domElement.getBoundingClientRect(),
  ) {
    this.ray.setFromCamera(
      {
        x: ((event.clientX - box.left) / box.width) * 2 - 1,
        y: 1 - ((event.clientY - box.top) / box.height) * 2,
      },
      this.camera,
    );
    // Analytic ellipsoid intersection remains accurate at street-level zoom and
    // does not search the preview mesh's triangles on every pointer movement.
    const inverse = this.group.matrixWorld.clone().invert();
    const ray = this.ray.ray.clone().applyMatrix4(inverse);
    const polarRadius = 1 - this.planet.flattening;
    ray.origin.y /= polarRadius;
    ray.direction.y /= polarRadius;
    ray.direction.normalize();
    const q = ray.intersectSphere(
      new THREE.Sphere(new THREE.Vector3(), 1),
      new THREE.Vector3(),
    );
    if (!q) return null;
    q.y *= polarRadius;
    return {
      longitude: Math.atan2(q.x, q.z) / rad,
      latitude:
        Math.atan2(
          q.y / (1 - this.planet.flattening) ** 2,
          Math.hypot(q.x, q.z),
        ) / rad,
    };
  }
  projectSurface({ longitude, latitude }) {
    const point = surface(longitude, latitude, this.planet).applyMatrix4(this.group.matrixWorld);
    const normal = surface(longitude, latitude, { flattening: 0 }).transformDirection(this.group.matrixWorld);
    if (normal.dot(this.camera.position.clone().sub(point)) <= 0) return null;
    const screen = point.project(this.camera);
    return { x: (screen.x + 1) * this.frameRect.width / 2, y: (1 - screen.y) * this.frameRect.height / 2 };
  }
  render() {
    if (this.disposed || !this.host.clientWidth) return;
    const width = this.host.clientWidth,
      height = this.host.clientHeight;
    const workspace = this.host.closest('.workspace');
    const fullWidth = workspace?.clientWidth || width;
    const offset = workspace ? this.host.getBoundingClientRect().left - workspace.getBoundingClientRect().left : 0;
    if (width !== this.renderWidth || height !== this.renderHeight) {
      this.renderer.setSize(width, height, false);
      this.renderWidth = width;
      this.renderHeight = height;
    }
    if (this.camera.view?.fullWidth !== fullWidth || this.camera.view?.fullHeight !== height ||
        this.camera.view?.offsetX !== offset || this.camera.view?.width !== width)
      this.camera.setViewOffset(fullWidth, height, offset, 0, width, height);
    this.group.rotation.set(
      // Camera geometry and all pick/layout callers share this frame's rect.
      this.latitude * rad,
      -this.longitude * rad,
      0,
      "XYZ",
    );
    this.group.updateMatrixWorld(true);
    const center = surface(
      this.longitude,
      this.latitude,
      this.planet,
    ).applyMatrix4(this.group.matrixWorld);
    this.camera.position.copy(center);
    this.camera.position.z += 2.6 / this.zoom;
    // At non-equatorial latitudes the ellipsoid's radial surface point is not
    // exactly on the camera's +Z axis. Aim at the actual anchor so very close
    // globe selections and their overlays remain in the viewport.
    this.camera.lookAt(center);
    this.camera.near = Math.min(0.01, 1 / this.zoom);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.frameRect = this.renderer.domElement.getBoundingClientRect();
    this.scene.updateMatrixWorld(true);
    const local = this.grid.visible && this.zoom > 3;
    const gridLabels = local ? localGlobeGrid(this, surface) : null;
    if (this.localGrid) this.localGrid.visible = local;
    for (const line of this.grid.children) line.visible = !local;
    const selectionVisible = !!this.selectionData;
    this.selectionGroup.visible = false;
    this.renderer.render(this.scene, this.camera);
    this.rasters.updateGlobe(this);
    this.rasters.render();
    // The overview is a fallback, not another set of roads and symbols below
    // the detailed tile. Its fixed texture would magnify into huge old icons.
    const hasOverview = ['overview', 'northCap', 'southCap'].some(key => this.vectorLayers.has(key));
    const detailed = this.zoom >= 3 && (!hasOverview || this.vectorDetailShown === true);
    for (const [key, layer] of this.vectorRasters.layers)
      layer.mesh.visible =
        key === "detail" || key.startsWith('detail:')
          ? detailed
          : ["overview", "northCap", "southCap"].includes(key)
            ? !detailed
            : true;
    this.vectorRasters.updateGlobe(this);
    this.vectorRasters.render();
    if (this.grid.visible) {
      const auto = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.mesh.visible = false;
      this.renderer.render(this.scene, this.camera);
      this.mesh.visible = true;
      this.renderer.autoClear = auto;
    }
    if (selectionVisible) {
      const auto = this.renderer.autoClear,
        meshVisible = this.mesh.visible,
        gridVisible = this.grid.visible;
      this.selectionGroup.visible = true;
      this.mesh.visible = false;
      this.grid.visible = false;
      this.renderer.autoClear = false;
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = auto;
      this.mesh.visible = meshVisible;
      this.grid.visible = gridVisible;
    }
    this.onRender?.();
    this.labels.hidden = !this.grid.visible;
    if (!this.grid.visible) return;
    let labelIndex = 0;
    const putLabel = (text, x, y) => {
      const label =
        this.labelPool[labelIndex] ||
        (this.labelPool[labelIndex] = document.createElement("span"));
      if (label.textContent !== text) label.textContent = text;
      label.style.left = x + "px";
      label.style.top = y + "px";
      if (label.parentNode !== this.labels) this.labels.append(label);
      labelIndex++;
    };
    if (gridLabels) {
      for (const label of gridLabels) {
        putLabel(label.text, label.x, label.y);
      }
      while (this.labels.children.length > labelIndex)
        this.labels.lastElementChild.remove();
      return;
    }
    const occupied = [];
    for (const data of this.labelData) {
      let best = null;
      for (let i = 0; i <= 180; i += 2) {
        const lon = data.meridian ? data.lon : i * 2 - 180,
          lat = data.meridian ? i - 90 : data.lat;
        const p = surface(lon, lat, this.planet).applyMatrix4(
          this.group.matrixWorld,
        );
        const normalLength = Math.hypot(p.x, p.y, p.z) || 1;
        const dx = this.camera.position.x - p.x,
          dy = this.camera.position.y - p.y,
          dz = this.camera.position.z - p.z,
          viewLength = Math.hypot(dx, dy, dz) || 1;
        const facing =
          (p.x * dx + p.y * dy + p.z * dz) / normalLength / viewLength;
        if (facing < 0) continue;
        const screen = p.clone().project(this.camera);
        if (Math.abs(screen.x) > 0.94 || Math.abs(screen.y) > 0.93) continue;
        if (!best || facing < best.facing)
          best = {
            facing,
            x: ((screen.x + 1) * width) / 2,
            y: ((1 - screen.y) * height) / 2,
          };
      }
      if (
        !best ||
        occupied.some((p) => Math.hypot(p.x - best.x, p.y - best.y) < 40)
      )
        continue;
      occupied.push(best);
      putLabel(data.text, best.x, best.y);
    }
    while (this.labels.children.length > labelIndex)
      this.labels.lastElementChild.remove();
  }
  setRenderQuality(qualityScale) {
    const ratio = Math.min(devicePixelRatio || 1, 1.5) * qualityScale;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
  }
  setBackground(background) {
    if (this.disposed) return;
    const color = background || "#f2f0e7";
    if (this.background === color) return;
    this.background = color;
    this.mesh.material.color.set(color);
    this.requestRender();
  }
  async setOverview(image, planet, background = false) {
    if (this.disposed) return;
    this.setBackground(background);
    this.vectorLayers.set("overview", {
      id: "overview",
      image,
      frame: projectedRasterFrame(planet, {
        x: 0,
        y: 0,
        w: planetExtent(planet).width,
        h: planetExtent(planet).height,
      }),
    });
    await this.vectorRasters.setLayers(
      [...this.vectorLayers.values()],
      this.planet,
    );
    this.requestRender();
  }
  setPatch(
    box,
    image = null,
    detail = false,
    projection = this.planet,
    slot = null,
  ) {
    const key = slot || (detail ? "detail" : "patch");
    if (!box) {
      if (!this.vectorLayers.delete(key)) return;
      this[key] = null;
    } else if (image) {
      this.vectorLayers.set(key, {
        id: key,
        image,
        frame: projectedRasterFrame(projection, box),
      });
      this[key] = { material: { map: { image } }, box };
    } else return;
    if (this.patchUpdateQueued) return;
    this.patchUpdateQueued = true;
    queueMicrotask(() => {
      this.patchUpdateQueued = false;
      if (this.disposed) return;
      this.vectorRasters
        .setLayers([...this.vectorLayers.values()], this.planet)
        .then(() => this.requestRender());
    });
  }
  async setReferences(layers) {
    await this.rasters.setLayers(layers, this.planet);
    this.requestRender();
  }
  dispose() {
    this.rasters.dispose();
    this.vectorRasters.dispose();
    if (this.ownsTextureStore) this.textureStore.clear();
    this.disposed = true;
    if (this.renderFrame) cancelAnimationFrame(this.renderFrame);
    this.renderFrame = 0;
    this.abort.abort();
    this.resize.disconnect();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) {
        o.material.map?.dispose();
        o.material.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.host.replaceChildren();
  }
}
