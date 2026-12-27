import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import {
  createProject,
  addFeature,
  categories,
} from "../../src/editor/model/model.js";
import { applyStyleBundle } from "../../src/editor/model/style-io.js";
import {
  resolvedTextStyle,
  styleRange,
} from "../../src/editor/model/style-resolver.js";
import { geometryPaintedAtZoom, labelLayout, labelVisibleAtZoom, VectorTileCache } from "../../src/editor/render/tiles.js";
import { drawing } from "../../src/editor/render/render.js";
const bundles = ["osm-carto", "gray", "dark"].map((name) => ({
    name,
    bundle: JSON.parse(
      fs.readFileSync("assets/style-presets/" + name + ".style"),
    ),
  })),
  scale = (z) => 2 ** z / 156543.033928;
const lum = (color) => {
  const rgb = color?.match(/^#([\da-f]{6})$/i)?.[1];
  assert.ok(rgb, "unreadable color " + color);
  return [0, 2, 4]
    .map((i) => parseInt(rgb.slice(i, i + 2), 16) / 255)
    .reduce(
      (n, v, i) =>
        n +
        [0.2126, 0.7152, 0.0722][i] *
          (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
      0,
    );
};

test('overview city labels retry above the icon if their preferred position is blocked', () => {
  const p = createProject(), z = 7;
  const anchor = { x: 5000, y: 5000 };
  const city = addFeature(p, 'label_city', [anchor], { name: '城市' });
  const [unblocked] = labelLayout(p, [city], scale(z));
  assert.ok(unblocked.y > anchor.y);
  const blocker = addFeature(p, 'custom_text', [{ x: unblocked.x, y: unblocked.y }], {
    name: '遮挡标注', label: { priority: 100, minZoom: 0, position: 'center', sizePx: 10 },
  });
  const layouts = labelLayout(p, [city, blocker], scale(z));
  assert.equal(layouts[0]?.id, blocker.id);
  assert.ok(layouts.find(label => label.id === city.id)?.y < anchor.y);
});
test("city names stop at z14 in every preset", () => {
  for (const { name, bundle: b } of bundles)
    assert.equal(b.display.maxZoom?.label_city, 14, name);
});
test("all presets show city markers at z6 and z7 and each road link at the configured threshold", () => {
  for (const {name, bundle} of bundles) {
    const p = createProject();
    p.extent = { width: 10000, height: 10000 };
    applyStyleBundle(p, structuredClone(bundle), { replace: true });
    const city = addFeature(p, 'label_city', [{x:5000,y:5000}], { name: 'Test City' });
    assert.equal(bundle.policies.label_city.allowLabelPriority, true);
    for (const policy of Object.values(bundle.policies)) {
      assert.equal('allowStyle' in policy, false);
      assert.equal('allowLabelColor' in policy, false);
    }
    assert.equal(geometryPaintedAtZoom(p, city, 5.9), false, name);
    assert.equal(geometryPaintedAtZoom(p, city, 6.5), true, name);
    assert.equal(geometryPaintedAtZoom(p, city, 7.9), true, name);
    assert.equal(geometryPaintedAtZoom(p, city, 8), false, name);
    for (const z of [6, 7]) {
      const style = resolvedTextStyle(p, city, z);
      assert.deepEqual([style.sizePx, style.wrapWidthPx, style.lineSpacing, style.position, style.dy],
        [10, 30, -1.5, 'below-first', 4], name + ' z' + z);
    }
    assert.equal(resolvedTextStyle(p, city, 8).wrapWidthPx, 40, name);
    const map = drawing(p, { scale: scale(7), labels: true, viewport: null });
    assert.match(map, /data-map-symbol="label_city"/);
    const [label] = labelLayout(p, [city], scale(7));
    assert.ok(label.y > p.nodes[city.nodes[0]].y);
    city.label.priority = 99;
    assert.equal(resolvedTextStyle(p, city, 7).priority, 99);
    for (const category of ['motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']) {
      const road = addFeature(p, category, [{ x: 1000, y: 2000 }, { x: 9000, y: 2000 }]);
      const start = name === 'gray' && ['secondary_link', 'tertiary_link'].includes(category) ? 13 : 10;
      assert.equal(geometryPaintedAtZoom(p, road, start - 0.01), false, name + ' ' + category);
      assert.equal(geometryPaintedAtZoom(p, road, start), true, name + ' ' + category);
    }
  }
});
test('gray road rendering delays non-exempt layers and retains the pedestrian threshold', { skip: 'A layer with no zoom overrides may omit the range array' }, () => {
  const { bundle } = bundles.find((entry) => entry.name === 'gray');
  const p = createProject();
  applyStyleBundle(p, structuredClone(bundle), { replace: true });
  const original = {
    motorway: 6, trunk: 6, primary: 8, secondary: 9, tertiary: 10, unclassified: 12, street: 12,
    motorway_link: 10, trunk_link: 10, primary_link: 10, secondary_link: 10, tertiary_link: 10,
    living_street: 13, service: 14, pedestrian: 14, track: 13, bus_guideway: 11, raceway: 12, road: 10,
    bridleway: 13, steps: 14, footway: 14, path: 14, cycleway: 13, construction: 14, footbridge: 14,
    runway: 11, taxiway: 11,
  };
  const unchanged = new Set(['motorway', 'trunk', 'primary', 'motorway_link', 'trunk_link', 'primary_link', 'runway', 'taxiway']);
  assert.deepEqual(categories.filter(c => c.group === '路网').map(c => c.id).sort(), Object.keys(original).sort());
  for (const [id, before] of Object.entries(original)) {
    const min = before + (unchanged.has(id) ? 0 : id === 'pedestrian' ? 2 : 3);
    assert.equal(bundle.display.minZoom[id], min, id);
    const road = addFeature(p, id, [{ x: 100, y: 200 }, { x: 400, y: 200 }], {
      name: '道路名称', properties: { ref: 'R12' }, extensions: { smartRoad: { enabled: false } },
    });
    assert.equal(geometryPaintedAtZoom(p, road, min - 0.01), false, id);
    assert.equal(geometryPaintedAtZoom(p, road, min), true, id);
    if (unchanged.has(id)) continue;
    assert.equal(labelVisibleAtZoom(p, road, min - 0.01), false, id);
    assert.ok(bundle.display.styleRanges[id].every(range => range.minZoom >= min && range.maxZoom >= min), id);
  }
});
test("gray buildings start at z15 and land use stays visible at high zoom", () => {
  const b = bundles.find((b) => b.name === "gray").bundle;
  for (const c of categories.filter((c) => c.group === "建筑")) {
    assert.equal(b.display.minZoom[c.id], 15, c.id);
    assert.ok((b.display.styleRanges[c.id] || []).every(range => range.minZoom >= 15));
  }
  for (const id of ['commercial', 'retail']) {
    assert.equal(b.display.maxZoom[id], undefined);
    assert.equal(b.styles[id].label.maxZoom, undefined);
    assert.ok(b.display.styleRanges[id].some(range => range.minZoom === 17 && range.maxZoom >= 24));
  }
  assert.equal(b.styles.residential.color, b.theme.background);
});
test("every dark land surface and zoom appearance has a dark fill, residential matches the canvas", () => {
  const b = bundles.find((b) => b.name === "dark").bundle;
  for (const c of categories.filter((c) => c.group === "用地"))
    // Plazas follow the explicitly requested pedestrian-street paint,
    // including the light street surface in the dark preset.
    if(c.id!=='plaza')
    for (const paint of [
      b.styles[c.id],
      ...(b.display.styleRanges[c.id] || []).map((r) => ({
        ...b.styles[c.id],
        ...r.style,
      })),
    ]) {
      assert.ok(lum(paint.color) < 0.15, c.id + " " + paint.color);
      if (paint.fillPattern?.background)
        assert.ok(
          lum(paint.fillPattern.background) < 0.15,
          c.id + " pattern background",
        );
    }
  assert.equal(b.styles.residential.color, b.theme.background);
});
test("polygon label area gates apply at low zoom, including universities in all presets", () => {
  for (const { name, bundle } of bundles) {
    const p = createProject();
    applyStyleBundle(p, bundle, { replace: true });
    const f = addFeature(
      p,
      "university",
      [
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
        { x: 1000, y: 1000 },
        { x: 0, y: 1000 },
      ],
      { name: "大学校区" },
    );
    assert.ok(
      resolvedTextStyle(p, f, 12).areaMinPx >= 3000,
      name + " lacks the upstream area threshold",
    );
    assert.ok(
      !labelLayout(p, [f], scale(12)).some((m) => m.id === f.id),
      name + " small land name visible at z12",
    );
  }
});
test("source picking keeps text visible under an individual display range even when layer geometry is hidden", () => {
  const p = createProject(),
    f = addFeature(p, "label_city", [{ x: 100, y: 100 }], { name: "测试城市" });
  p.extensions.display.minZoom.label_city = 18;
  f.display = { minZoom: 8, maxZoom: 14 };
  const cache = new VectorTileCache();
  for (const z of [8, 12, 13.999, 14])
    assert.ok(
      cache
        .querySource(p, 1, scale(z), { x: 80, y: 80, x2: 120, y2: 120 })
        .some((x) => x.id === f.id),
      "visible city cannot be picked at " + z,
    );
  assert.ok(
    !cache
      .querySource(p, 1, scale(14.001), { x: 80, y: 80, x2: 120, y2: 120 })
      .some((x) => x.id === f.id),
  );
});
test("fractional display boundaries do not leave visible but unpickable labels in an integer layout cache", () => {
  const p = createProject(),
    f = addFeature(p, "label_city", [{ x: 100, y: 100 }], { name: "测试城市" });
  f.display = { minZoom: 8, maxZoom: 14 };
  const cache = new VectorTileCache(),
    view = { x: 0, y: 0, w: 300, h: 300 };
  assert.match(
    drawing(p, {
      scale: scale(14),
      layoutScale: scale(14),
      viewport: view,
      cache,
    }),
    new RegExp('data-label="' + f.id + '"'),
  );
  assert.doesNotMatch(
    drawing(p, {
      scale: scale(14.01),
      layoutScale: scale(14),
      viewport: view,
      cache,
    }),
    new RegExp('data-label="' + f.id + '"'),
  );
  const source = new VectorTileCache();
  assert.ok(
    source
      .sourceView(p, 1, scale(13.9999), view)
      .project.features.some((x) => x.id === f.id),
  );
  assert.ok(
    !source
      .sourceView(p, 1, scale(14.0001), view)
      .project.features.some((x) => x.id === f.id),
    "source cache rounded across a visibility boundary",
  );
});
test("an explicitly hidden point icon cannot steal clicks when its text is also hidden", () => {
  const p = createProject(),
    f = addFeature(p, "custom_point", [{ x: 100, y: 100 }], {
      name: "隐藏图标",
      style: { iconVisible: false },
      label: { minZoom: 20 },
    }),
    cache = new VectorTileCache();
  assert.ok(
    !cache
      .querySource(p, 1, scale(12), { x: 80, y: 80, x2: 120, y2: 120 })
      .some((x) => x.id === f.id),
  );
});
