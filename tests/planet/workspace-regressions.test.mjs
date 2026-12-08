import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { createPlanet } from "../../src/planet/project.js";
import {
  archivePlanetEdits,
  planetWindow,
  replacePlanetArea,
  referenceMaterialization,
} from "../../src/planet/atlas.js";
import { cropMap } from "../../src/planet/transfer.js";
import { clipPlanarReference } from "../../src/planet/svg-reference-crop.js";

test('a planar image crops at each crossed selection edge and preserves source coordinates', () => {
  const box = { x: 10, y: 10, w: 100, h: 100 };
  const image = { x: 20, y: 20, width: 40, height: 40, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
  assert.equal(clipPlanarReference(image, box), image);
  assert.equal(clipPlanarReference({ ...image, x: -40 }, box), null);
  for (const [position, geometry, crop] of [
    [{ x: -10 }, [10, 20, 20, 40], [0.5, 0.25, 0.25, 0.5]],
    [{ x: 90 }, [90, 20, 20, 40], [0.25, 0.25, 0.25, 0.5]],
    [{ y: -10 }, [20, 10, 40, 20], [0.25, 0.5, 0.5, 0.25]],
    [{ y: 90 }, [20, 90, 40, 20], [0.25, 0.25, 0.5, 0.25]],
  ]) {
    const actual = clipPlanarReference({ ...image, ...position }, box);
    assert.deepEqual([actual.x, actual.y, actual.width, actual.height], geometry);
    assert.deepEqual([actual.crop.x, actual.crop.y, actual.crop.w, actual.crop.h], crop);
  }
});

test('local writeback replaces an edited whole image and leaves unchanged images alone', () => {
  const p = createPlanet();
  const box = { x: p.extent.width / 2, y: p.extent.height / 2, w: 2000, h: 2000 };
  p.references = [
    { id: 'other', name: 'Other image', data: 'other', x: box.x + 750, y: box.y + 100, width: 300, height: 300 },
    { id: 'base', name: 'Original image', data: 'source', x: box.x + 200, y: box.y + 100, width: 300, height: 300 },
  ];
  archivePlanetEdits(p);
  const atlas = p.extensions.planetAtlas;
  const before = structuredClone(atlas.references);
  const write = (change) => {
    const edited = planetWindow(p, box, { local: true, detached: true });
    edited.extensions.planetOrigin = {
      editMode: 'full-geometry',
      materializedReferenceIds: edited.references.map(reference => reference.id),
      referenceMaterializations: Object.fromEntries(edited.references.map(reference =>
        [reference.id, { ...referenceMaterialization(reference), whole: true }])),
    };
    change?.(edited);
    replacePlanetArea(p, edited, box);
  };
  write(edited => {
    const base = edited.references.find(reference => reference.id === 'base');
    Object.assign(base, { x: base.x + 120, name: 'Edited image', crop: { x: 0.2, y: 0, w: 0.8, h: 1 } });
  });
  const copy = Object.values(atlas.references).find(reference => reference.name === 'Edited image');
  assert.ok(copy);
  assert.equal(copy.id, 'base');
  assert.equal(copy.sourceReferenceId, copy.id);
  assert.equal(copy.affineFrame.transform.x, before.base.affineFrame.transform.x + 120);
  assert.deepEqual(copy.crop, { x: 0.2, y: 0, w: 0.8, h: 1 });
  assert.notDeepEqual(atlas.references.base, before.base);
  assert.deepEqual(atlas.references.other, before.other);
  assert.deepEqual(atlas.referenceOrder, ['other', 'base']);
  const written = structuredClone(atlas.references);
  write();
  assert.deepEqual(atlas.references, written);
  assert.deepEqual(atlas.referenceOrder, ['other', 'base']);
});

for (const workflow of ['local', 'file']) {
  test(`${workflow} writeback adopts edited image order and preserves unedited basemap slots`, () => {
    const p = createPlanet();
    const box = { x: p.extent.width / 2, y: p.extent.height / 2, w: 2000, h: 2000 };
    const raster = (id, x, y) => ({ id, name: id, data: id, kind: 'image', x, y, width: 300, height: 300 });
    p.references = [
      raster('top', box.x + 200, box.y + 300),
      raster('outside', box.x + 4500, box.y + 300),
      raster('bottom', box.x + 200, box.y + 300),
    ];
    archivePlanetEdits(p);
    const atlas = p.extensions.planetAtlas;
    const outside = structuredClone(atlas.references.outside);
    const sourceMesh = structuredClone(atlas.references.bottom.geographicMesh);
    const old = planetWindow(p, box);
    const edited = workflow === 'local'
      ? planetWindow(p, box, { local: true, detached: true })
      : cropMap(old, box);
    if (workflow === 'local') {
      edited.extensions = structuredClone(edited.extensions);
      edited.extensions.planetOrigin = {
        editMode: 'full-geometry',
        materializedReferenceIds: edited.references.map(reference => reference.id),
        referenceMaterializations: Object.fromEntries(edited.references.map(reference =>
          [reference.id, { ...referenceMaterialization(reference), whole: true }])),
      };
    }
    assert.deepEqual(edited.references.map(reference => reference.name), ['bottom', 'top']);
    edited.references.reverse();
    if (workflow === 'local') edited.references[1].name = 'New title';
    replacePlanetArea(p, edited, box, old);
    const topFirstFamilies = new Set(atlas.referenceOrder.map(id => atlas.references[id].sourceReferenceId || id));
    assert.deepEqual([...topFirstFamilies], ['bottom', 'outside', 'top']);
    assert.deepEqual(atlas.references.outside, outside);
    assert.equal(atlas.references.bottom.name, workflow === 'local' ? 'New title' : 'bottom');
    assert.equal(atlas.references.bottom.data, 'bottom');
    assert.deepEqual(atlas.references.bottom.geographicMesh, sourceMesh);
    if (workflow === 'file') {
      const patches = atlas.referenceOrder.filter(id => id !== 'bottom' && atlas.references[id].sourceReferenceId === 'bottom');
      assert.equal(patches.length, 1);
      assert.ok(atlas.referenceOrder.indexOf(patches[0]) < atlas.referenceOrder.indexOf('outside'));
    }
  });
}

for (const operation of ["pixels", "move", "rotate", "scale"])
  test(
    "editing a materialized local raster preserves its source outside the window: " +
      operation,
    () => {
      const p = createPlanet();
      p.references = [
        {
          id: "base",
          data: "global-original",
          x: 0,
          y: 0,
          width: p.extent.width,
          height: p.extent.height,
        },
      ];
      archivePlanetEdits(p);
      const box = {
          x: p.extent.width * 0.45,
          y: p.extent.height * 0.45,
          w: 1000,
          h: 1000,
        },
        old = planetWindow(p, box),
        edited = planetWindow(p, box, { local: true, detached: true });
      edited.extensions = structuredClone(edited.extensions);
      const local = edited.references[0];
      Object.assign(local, {
        data: "local-crop",
        x: 0,
        y: 0,
        width: 1000,
        height: 1000,
      });
      delete local.projectionMesh;
      edited.extensions.planetOrigin = {
        editMode: "full-geometry",
        materializedReferenceIds: ["base"],
        referenceMaterializations: { base: referenceMaterialization(local) },
      };
      if (operation === "pixels") local.data = "painted-crop";
      else if (operation === "move") local.x += 100;
      else if (operation === "rotate") local.rotation = 15;
      else local.width *= 0.8;
      replacePlanetArea(p, edited, box, old);
      const refs = p.extensions.planetAtlas.references;
      assert.equal(
        refs.base?.data,
        "global-original",
        "local edits discarded pixels outside their window",
      );
      assert.equal(refs.base.geographicCutouts, undefined);
      const patches = Object.values(refs).filter((r) => r.id !== "base");
      assert.equal(patches.length, 1);
      assert.equal(patches[0].sourceReferenceId, patches[0].id);
      assert.equal(patches[0].data, local.data);
      assert.ok(
        p.extensions.planetAtlas.referenceOrder.indexOf(patches[0].id) <
          p.extensions.planetAtlas.referenceOrder.indexOf("base"),
        "transformed local pixels must paint above their retained source",
      );
    },
  );

test("file writeback keeps the canonical global raster and its polar source pixels", () => {
  const p = createPlanet(),
    b = p.extensions.planet;
  p.references.push({
    id: "earth",
    data: "original-global-pixels",
    x: 0,
    y: 0,
    width: p.extent.width,
    height: p.extent.height,
    geo: {
      sourceData: "original-global-pixels",
      keys: { GeographicTypeGeoKey: 4326 },
      size: [360, 180],
      origin: [-180, 90],
      resolution: [1, -1],
    },
  });
  archivePlanetEdits(p);
  const before = structuredClone(p.extensions.planetAtlas.references.earth),
    q = projectCoordinate(20, 20, b),
    box = { x: q.x, y: q.y, w: 10000, h: 10000 },
    old = planetWindow(p, box),
    edited = cropMap({ ...old, references: [] }, box);
  replacePlanetArea(p, edited, box, old);
  const after = p.extensions.planetAtlas.references.earth;
  assert.ok(after, "canonical global raster was removed");
  assert.equal(after.data, before.data);
  assert.deepEqual(after.geo, before.geo);
  assert.deepEqual(after.geographicMesh, before.geographicMesh);
  assert.deepEqual(after.geoBounds, before.geoBounds);
  assert.equal(after.geographicCutouts.length, 1);
});
test("repeated writeback of the same raster window does not accumulate covered image layers", () => {
  const p = createPlanet();
  p.references.push({
    id: "base",
    data: "original",
    x: 0,
    y: 0,
    width: p.extent.width,
    height: p.extent.height,
  });
  archivePlanetEdits(p);
  const box = {
    x: p.extent.width * 0.45,
    y: p.extent.height * 0.45,
    w: 1000,
    h: 1000,
  };
  for (let i = 0; i < 4; i++) {
    const old = planetWindow(p, box),
      edited = cropMap({ ...old, references: [] }, box);
    edited.references = [
      {
        id: "local",
        sourceReferenceId: "base",
        kind: "image",
        data: "crop-" + i,
        x: 0,
        y: 0,
        width: box.w,
        height: box.h,
      },
    ];
    replacePlanetArea(p, edited, box, old);
  }
  assert.equal(Object.keys(p.extensions.planetAtlas.references).length, 2);
});
test("local edit writes back reference visibility and opacity controls", () => {
  const p = createPlanet();
  p.references.push({
    id: "base",
    data: "original",
    x: 0,
    y: 0,
    width: p.extent.width,
    height: p.extent.height,
  });
  archivePlanetEdits(p);
  const box = {
      x: p.extent.width * 0.45,
      y: p.extent.height * 0.45,
      w: 1000,
      h: 1000,
    },
    old = planetWindow(p, box),
    edited = planetWindow(p, box, { local: true, detached: true });
  edited.extensions = structuredClone(edited.extensions);
  edited.extensions.planetOrigin = {
    editMode: "full-geometry",
    materializedReferenceIds: ["base"],
    referenceMaterializations: {
      base: referenceMaterialization(edited.references[0]),
    },
  };
  edited.extensions.layers = {
    hidden: ["reference:base"],
    opacity: { "reference:base": 0.43 },
  };
  replacePlanetArea(p, edited, box, old);
  assert.equal(p.extensions.layers.opacity["reference:base"], 0.43);
  assert.ok(p.extensions.layers.hidden.includes("reference:base"));
});
test("file writeback then local edit preserves distinct references belonging to one source", () => {
  const p = createPlanet();
  p.references.push({
    id: "base",
    data: "original",
    x: 0,
    y: 0,
    width: p.extent.width,
    height: p.extent.height,
  });
  archivePlanetEdits(p);
  const box = {
      x: p.extent.width * 0.45,
      y: p.extent.height * 0.45,
      w: 1000,
      h: 1000,
    },
    first = planetWindow(p, box),
    crop = cropMap({ ...first, references: [] }, box);
  crop.references = [
    {
      id: "local",
      sourceReferenceId: "base",
      kind: "image",
      data: "edited pixels",
      x: 0,
      y: 0,
      width: box.w,
      height: box.h,
    },
  ];
  replacePlanetArea(p, crop, box, first);
  const before = structuredClone(p.extensions.planetAtlas.references),
    old = planetWindow(p, box),
    edited = planetWindow(p, box, { local: true, detached: true });
  edited.extensions = structuredClone(edited.extensions);
  edited.extensions.planetOrigin = {
    editMode: "full-geometry",
    materializedReferenceIds: edited.references.map((r) => r.id),
    referenceMaterializations: Object.fromEntries(
      edited.references.map((r) => [r.id, referenceMaterialization(r)]),
    ),
  };
  replacePlanetArea(p, edited, box, old);
  assert.deepEqual(p.extensions.planetAtlas.references, before);
});
import { operationHint } from "../../src/editor/ui/operation-hints.js";
import {
  addRoundabout,
  joinPreview,
  applyJoin,
} from "../../src/editor/geometry/road-connections.js";
import { planetVectorSVG } from "../../src/planet/vector-preview.js";
import {
  projectCoordinate,
  planetExtent,
} from "../../src/planet/coordinates.js";
import { sourceCoordinate } from "../../src/planet/raster-geography.js";
import { GlobeView } from "../../src/planet/globe.js";
import { removePlanetReference } from "../../src/planet/atlas.js";

test("deleting an SVG basemap also releases its source-only paths and nodes", () => {
  const p = createPlanet();
  p.references.push({
    id: "svg",
    kind: "vector",
    data: "source svg",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
  });
  addFeature(
    p,
    "svg_path",
    [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ],
    { extensions: { svgSource: { refId: "svg", key: "path" } } },
  );
  const ordinary = addFeature(p, "street", [
    { x: 0, y: 20 },
    { x: 100, y: 20 },
  ]);
  archivePlanetEdits(p);
  removePlanetReference(p, "svg");
  assert.equal(Object.keys(p.extensions.planetAtlas.features).length, 1);
  assert.ok(p.extensions.planetAtlas.features[ordinary.id]);
  assert.equal(Object.keys(p.extensions.planetAtlas.nodes).length, 2);
});

test("globe screen zoom remains local across the date line", () => {
  const planet = createPlanet().extensions.planet,
    globe = {
      planet,
      renderer: {
        domElement: {
          getBoundingClientRect: () => ({
            left: 0,
            top: 0,
            width: 800,
            height: 600,
          }),
        },
      },
      pick: ({ clientX }) => ({
        longitude: clientX < 400 ? 179.999 : -179.999,
        latitude: 0,
      }),
    };
  const scale = GlobeView.prototype.screenScale.call(globe, planet),
    expected = 2 / (((planet.radius * Math.PI) / 180) * 0.002);
  assert.ok(Math.abs(scale / expected - 1) < 1e-7);
});

for (const south of [false, true])
  test(`UTM source positioning uses transverse Mercator, southern=${south}`, () => {
    const point = sourceCoordinate(3, 0, {
      kind: 3,
      radius: 6378137,
      centralMeridian: 3,
      south,
    });
    assert.ok(Math.abs(point.x - 500000) < 1e-7);
    assert.ok(Math.abs(point.y - (south ? 10000000 : 0)) < 1e-7);
  });

for (const hemisphere of ["north", "south"])
  test(`global GeoTIFF is available for local editing near the ${hemisphere} pole`, () => {
    const p = createPlanet();
    p.references.push({
      id: "earth",
      kind: "image",
      data: "data:image/png;base64,AA==",
      x: 0,
      y: 0,
      width: p.extent.width,
      height: p.extent.height,
      geo: {
        sourceData: "data:image/png;base64,AA==",
        keys: { GeographicTypeGeoKey: 4326 },
        size: [360, 180],
        origin: [-180, 90],
        resolution: [1, -1],
      },
    });
    archivePlanetEdits(p);
    const projection = { ...p.extensions.planet, editorProjection: hemisphere },
      point = projectCoordinate(
        30,
        hemisphere === "north" ? 89 : -89,
        projection,
      ),
      box = { x: point.x - 500, y: point.y - 500, w: 1000, h: 1000 };
    assert.equal(planetWindow(p, box, { projection }).references.length, 1);
  });

for (const zoom of [12, 13, 14, 15, 16, 17, 19])
  for (const resolution of [0.5, 1.5, 2])
    test(`planet style zoom follows screen scale, not texture resolution z${zoom} resolution=${resolution}`, () => {
      const p = createProject(),
        scale = 2 ** zoom / 156543.033928;
      p.extent = { width: 800 / scale, height: 500 / scale };
      p.extensions.display = {
        ...(p.extensions.display || {}),
        minZoom: { metro_station: 0 },
      };
      p.styles.metro_station = {
        iconVisible: true,
        iconSvg:
          '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#12abcdef"/></svg>',
        iconSizePx: 12,
      };
      p.extensions.display.styleRanges = {
        metro_station: [
          { minZoom: 0, maxZoom: 13.999999, style: { iconVisible: false } },
          { minZoom: 14, maxZoom: 15.999999, style: { iconSizePx: 8 } },
          { minZoom: 16, maxZoom: 24, style: { iconSizePx: 16 } },
        ],
      };
      addFeature(p, "metro_station", [{ x: 400 / scale, y: 250 / scale }]);
      const actual = planetVectorSVG(p, {
          scale: scale * resolution,
          layoutScale: scale,
          labels: false,
        }),
        reference = planetVectorSVG(p, {
          scale,
          layoutScale: scale,
          labels: false,
        });
      const icon = (markup) => markup.match(/<g data-style-icon[^>]*>/g);
      assert.deepEqual(icon(actual), icon(reference));
      assert.equal(
        actual.includes("#12abcdef"),
        reference.includes("#12abcdef"),
      );
    });

test("shortcut help contains only label(key) tokens, even in contextual tools", () => {
  for (const contextOverride of [
    "点选目标道路和丁字支路 · Enter 确认接入 · Esc 取消",
    "选择区段两端 取消(Esc)",
    "线段(L) 圆(C) 生成路径(Enter/E)",
    "移动并点击锁定环岛半径 · Esc 取消",
  ]) {
    const value = operationHint({
      tool: "select",
      contextOverride,
      viewOnly: "道路",
      shortcuts: { draw: "tab", road: "r" },
    });
    assert.equal(value.replace(/[^\s()·]+\([^()\r\n]+\)/gu, "").trim(), "");
  }
});

for (const seam of [true, false])
  for (const reverseRing of [false, true])
    for (const into of [false, true])
      for (const branchFirst of [false, true])
        test(`roundabout T join seam=${seam} ringReverse=${reverseRing} into=${into} branchFirst=${branchFirst}`, () => {
          const p = createProject(),
            ring = addRoundabout(p, { x: 0, y: 0 }, 100, {
              precisionDegrees: 5,
              direction: reverseRing ? "-1" : "yes",
            });
          if (!seam) {
            const ids = ring.nodes.slice(0, -1);
            ring.nodes = [...ids.slice(18), ...ids.slice(0, 18), ids[18]];
          }
          const points = [
            { x: 100, y: 0 },
            { x: 200, y: 0 },
            { x: 300, y: 0 },
          ];
          const branch = addFeature(
            p,
            "tertiary",
            into ? points.reverse() : points,
            { properties: { oneway: "yes" } },
          );
          const selected = branchFirst ? [branch, ring] : [ring, branch];
          const preview = joinPreview(p, selected, { x: 100, y: 0 }, null, {
            radius: 18,
            precision: 1,
          });
          assert.equal(preview[0].base.id, ring.id);
          const before = ring.nodes.map((id) => ({ ...p.nodes[id] }));
          applyJoin(p, preview);
          assert.equal(p.features.length, 2);
          for (const q of before)
            assert.ok(
              ring.nodes.some(
                (id) =>
                  Math.hypot(p.nodes[id].x - q.x, p.nodes[id].y - q.y) < 1e-7,
              ),
            );
          assert.ok(branch.nodes.some((id) => ring.nodes.includes(id)));
        });

test("planet basemap sidebar order is top first, painter order is bottom first", () => {
  const p = createPlanet();
  for (const id of ["top", "bottom"])
    p.references.push({
      id,
      data: "data:image/png;base64,AA==",
      x: p.extent.width / 2,
      y: p.extent.height / 2,
      width: 1000,
      height: 1000,
      kind: "image",
    });
  archivePlanetEdits(p);
  p.extensions.planetAtlas.referenceOrder = ["top", "bottom"];
  const w = planetWindow(p, {
    x: 0,
    y: 0,
    w: p.extent.width,
    h: p.extent.height,
  });
  assert.deepEqual(
    w.references.map((r) => r.id),
    ["bottom", "top"],
  );
});
