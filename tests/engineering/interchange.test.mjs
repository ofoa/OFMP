import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject, validateProject } from '../../src/editor/model/model.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { applyInterchange } from '../../src/editor/model/interchange.js';
import { atRoad, interchangeCrossings, interchangePlan, interchangeSite } from '../../src/editor/geometry/interchange.js';
import { INTERCHANGE_PRESETS, interchangeMovements } from '../../src/editor/geometry/interchange-presets.js';
import { gradeAt } from '../../src/editor/geometry/structure-grade.js';
import { nearestOnPoints } from '../../src/editor/geometry/line-math.js';
import { eulerEnd } from '../../src/editor/geometry/engineering-connector.js';

globalThis.crypto ??= webcrypto;
const values = overrides => ({ scale: 1, directions: {}, parts: {}, orientation: 0, ...overrides });
const center = { x: 1800, y: 1800 };
const preset = id => INTERCHANGE_PRESETS.find(p => p.id === id);
const rampCount = design => {
  const special = {
    'clover-frontage': 16, 'parclo-a2': 4, 'parclo-b2': 4, 'directional-fork': 2,
  };
  if (special[design.id]) return special[design.id];
  if (design.arms || design.diamond || ['folded', 'single-exit'].includes(design.surface)) return 4;
  if (design.surface === 'single-entry') return 5;
  return design.surface ? 6 : 8;
};

function contact(plan, scene, route, end) {
  const host = route.hosts[end];
  const point = end ? route.points.at(-1) : route.points[0];
  const feeder = [...plan.feeders, ...plan.ramps].find(f => f.id === (host.rampId || host.collectorId));
  return feeder ? nearestOnPoints(feeder.points, point) : atRoad(scene, host.road, point);
}

// At a split from a curved ramp the last chord is not the tangent.
// Recover the exact tangent and curvature at the station of the join.
function checkContact(plan, scene, route, end) {
  const pose = end ? route.pieces.at(-1).end : route.pieces[0].start;
  const host = route.hosts[end];
  const hit = contact(plan, scene, route, end);
  const context = `${route.id} end ${end}`;
  assert.ok(hit.d < 1e-6, context);
  if (route.diamond && (end ? route.to : route.from) !== route.major) return;
  const parent = plan.ramps.find(r => r.id === host.rampId);
  if (!parent) {
    assert.ok(Math.abs(Math.cos(pose.angle) * hit.uy - Math.sin(pose.angle) * hit.ux) < 1e-6, context);
    assert.equal(Math.abs(pose.curvature), 0, context);
    return;
  }
  let s = hit.distance;
  for (const piece of parent.pieces) {
    if (s > piece.length + 1) { s -= piece.length; continue; }
    for (let i = 0; i < 5; i++) {
      s = Math.max(0, Math.min(s, piece.length));
      const k = piece.start.curvature + (piece.end.curvature - piece.start.curvature) * s / piece.length;
      const q = s ? eulerEnd(piece.start, s, piece.start.curvature, k) : piece.start;
      if (Math.hypot(pose.x - q.x, pose.y - q.y) < .00011) {
        assert.ok(Math.abs(Math.sin(pose.angle - q.angle)) < 1e-6, context);
        assert.ok(Math.abs(pose.curvature - k) < 1e-7, context);
        return;
      }
      s += (pose.x - q.x) * Math.cos(q.angle) + (pose.y - q.y) * Math.sin(q.angle);
    }
    s -= piece.length;
  }
  assert.fail(context);
}

function fixture({ degrees = 90, rotation = 0, tee = false, smart = false, left = false, dense = false } = {}) {
  const project = createProject();
  if (left) project.extensions.display.drivingSide = 'left';
  const angle = degrees * Math.PI / 180;
  const azimuth = rotation * Math.PI / 180;
  const point = (x, y) => ({ x: center.x + x, y: center.y + y });
  const options = { level: 0, extensions: { smartRoad: { enabled: smart, mode: 'divided', forwardWidth: 8, backwardWidth: 8, medianWidth: 3 } } };
  const path = (heading, beginsAtCenter = false) => {
    const start = beginsAtCenter ? 0 : -2500, steps = dense ? (2500 - start) / 10 : 1;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const station = start + (2500 - start) * i / steps;
      return point(station * Math.cos(heading), station * Math.sin(heading));
    });
  };
  const a = addFeature(project, 'motorway', path(azimuth), options);
  const b = addFeature(project, 'trunk', path(azimuth + angle, tee), structuredClone(options));
  const scene = deriveSmartProject(project);
  return { project, a, b, scene, site: interchangeSite(project, [a.id, b.id], scene, center) };
}

test('each layout solves its directed movements and produces continuous engineering pieces', () => {
  for (const design of INTERCHANGE_PRESETS) for (const degrees of [68, 90, 110]) {
    const { site, scene } = fixture({ degrees, tee: design.arms === 3 });
    const plan = interchangePlan(site, design, values());
    assert.deepEqual(plan.unavailable, [], `${design.id} at ${degrees}°`);
    assert.equal(plan.ramps.length, rampCount(design));
    for (const ramp of plan.ramps) {
      assert.ok(contact(plan, scene, ramp, 0).d < 1e-5);
      assert.ok(contact(plan, scene, ramp, 1).d < 1e-5);
      for (let i = 1; i < ramp.pieces.length; i++)
        assert.deepEqual(ramp.pieces[i].start, ramp.pieces[i - 1].end);
    }
  }
});

test('cloverleaf has eight individual curves and independent group and overall scales', () => {
  const { site } = fixture();
  const design = preset('cloverleaf');
  const base = interchangePlan(site, design, values());
  const first = base.handles.find(h => h.value < 100);
  assert.equal(base.handles.length, 8);
  const changed = interchangePlan(site, design, values({
    scale: 2, directions: { [first.direction]: 1.25 }, parts: { [first.id]: .2 },
  }), { minimumRadius: 140 });
  for (const h of changed.handles) {
    const before = base.handles.find(b => b.id === h.id);
    const expected = before.value * 2 * (h.direction === first.direction ? 1.25 : 1) * (h.id === first.id ? .2 : 1);
    assert.ok(Math.abs(h.value - expected) < 1e-7);
  }
  assert.ok(changed.handles.find(h => h.id === first.id).warning);
  assert.equal(changed.ramps.length, 8);
});

test('full cloverleaf routes the outside ramps around all four loops', () => {
  for (const degrees of [68, 90, 110]) for (const left of [false, true]) {
    const { site } = fixture({ degrees, left });
    const { ramps } = interchangePlan(site, preset('cloverleaf'), values());
    const outer = ramps.filter(r => r.profile === 'outer');
    const loops = ramps.filter(r => r.profile === 'loop');
    assert.equal(outer.length, 4);
    assert.equal(loops.length, 4);
    for (const a of outer) for (const b of loops)
      assert.deepEqual(interchangeCrossings(a.points, b.points), [], `${degrees}°, ${left ? 'left' : 'right'} traffic`);
  }
});

test('compact outer reverse bends wrap their own loop, even on acute axes', () => {
  for (const degrees of [42, 90, 132]) {
    const { site } = fixture({ degrees, rotation: 27.5, smart: true });
    const plan = interchangePlan(site, preset('clover-compact'), values());
    assert.equal(plan.conflict, false);
    const outside = plan.ramps.filter(r => r.profile === 'urban-outer');
    assert.equal(outside.length, 4);
    for (const ramp of outside) {
      const loop = plan.ramps.find(r => r.profile === 'loop' && r.from === (ramp.to + 2) % 4);
      const [entry, bend, exit] = ramp.controls;
      assert.ok(entry.turn * bend.turn < 0 && exit.turn * bend.turn < 0);
      const ring = loop.controls[0];
      assert.ok(Math.hypot(bend.center.x - ring.center.x, bend.center.y - ring.center.y) < .02);
      assert.ok(Math.abs(bend.value - ring.value - 12) < .01);
    }
  }
});

test('slender cloverleaf has four shared two-way streets with a real fork at each end', () => {
  for (const degrees of [42, 90, 132]) {
    const { project, site } = fixture({ degrees, rotation: 27.5, smart: true });
    const plan = interchangePlan(site, preset('clover-frontage'), values());
    assert.equal(plan.feeders.length, 4);
    const made = applyInterchange(project, site, plan, { upper: 1 });
    assert.equal(made.length, 20);
    for (const street of made.slice(0, 4)) {
      assert.equal(street.properties.oneway, 'no');
      for (const node of [street.nodes[0], street.nodes.at(-1)]) {
        const branches = made.slice(4).filter(r => r.nodes[0] === node || r.nodes.at(-1) === node);
        assert.equal(branches.length, 2);
        assert.equal(branches.filter(r => r.nodes[0] === node).length, 1);
      }
    }
    for (const ramp of plan.ramps.filter(r => r.profile === 'frontage-return')) {
      const a = ramp.points[0], b = ramp.points.at(-1), axis = site.arms[1];
      const advance = Math.abs((a.x - b.x) * axis.x + (a.y - b.y) * axis.y);
      assert.ok(advance > 18 && advance < 30);
    }
    validateProject(project);
  }
});

test('surface approaches do not cross a local carriageway before reaching the junction', () => {
  for (const [id, degrees] of [['single-reverse',60], ['parclo-adjacent',42], ['parclo-opposite',42]]) {
    const { site, scene } = fixture({ degrees, rotation: 27.5, smart: true });
    const plan = interchangePlan(site, preset(id), values());
    assert.deepEqual(plan.unavailable, []);
    for (const route of plan.ramps) {
      const terminal = route.from === route.major ? route.points.at(-1) : route.points[0];
      for (const road of site.carriers[1 - route.major % 2])
        for (const q of interchangeCrossings(route.points, road.nodes.map(n => scene.nodes[n])))
          assert.ok(Math.hypot(q.x - terminal.x, q.y - terminal.y) < .01, id);
    }
  }
});

test('layouts still find merge locations on roads sampled every 10 metres', () => {
  for (const design of INTERCHANGE_PRESETS) {
    const { site } = fixture({ degrees: 75, dense: true, tee: design.arms === 3 });
    const plan = interchangePlan(site, design, values());
    assert.deepEqual(plan.unavailable, [], design.id);
    assert.equal(plan.ramps.length, rampCount(design));
  }
});

test('all layouts solve on two fully oblique road axes and keep tangent merges', () => {
  for (const [rotation, degrees] of [[23, 53], [34, 76], [-27, 113]]) {
    for (const design of INTERCHANGE_PRESETS) {
      const { site, scene } = fixture({ rotation, degrees, tee: design.arms === 3, smart: true });
      const plan = interchangePlan(site, design, values({ scale: .75 }));
      assert.deepEqual(plan.unavailable, [], `${design.id} at ${rotation}° and ${rotation + degrees}°`);
      assert.equal(plan.sharedUnavailable, false, `${design.id} at ${rotation}° and ${rotation + degrees}°`);
      for (const route of plan.ramps) {
        const crossings = interchangeCrossings(route.points, route.points);
        const vertices = new Set(route.points.map(p => `${p.x.toFixed(5)},${p.y.toFixed(5)}`));
        assert.ok(crossings.every(q => vertices.has(`${q.x.toFixed(5)},${q.y.toFixed(5)}`)),
          `${design.id}: ${route.id} crosses itself`);
        checkContact(plan, scene, route, 0);
        checkContact(plan, scene, route, 1);
      }
    }
  }
});

test('stack and turbine save a mainline exit and entrance shared by both turning movements', () => {
  for (const id of ['stack', 'turbine']) {
    const { project, site } = fixture({ degrees: 73, rotation: 22 });
    const plan = interchangePlan(site, preset(id), values());
    assert.equal(plan.feeders.length, 8);
    const generated = applyInterchange(project, site, plan);
    assert.equal(generated.length, 16);
    for (const feeder of generated.slice(0, 8)) {
      const branches = generated.slice(8).filter(r => feeder.nodes.includes(r.nodes[0]) || feeder.nodes.includes(r.nodes.at(-1)));
      assert.equal(branches.length, 2);
    }
    const points = f => f.nodes.map(n => project.nodes[n]);
    for (const [i, a] of generated.entries()) for (const b of generated.slice(i + 1)) {
      for (const q of interchangeCrossings(points(a), points(b))) {
        if ([...a.nodes.slice(0, 1), a.nodes.at(-1), b.nodes[0], b.nodes.at(-1)].some(n =>
          Math.hypot(q.x - project.nodes[n].x, q.y - project.nodes[n].y) < 2)) continue;
        const one = gradeAt(project, a, q), two = gradeAt(project, b, q);
        assert.ok(one.structure !== two.structure || one.level !== two.level, `${id}: crossing ramps at the same grade`);
        assert.ok(one.structure !== 'ground' || two.structure !== 'ground', `${id}: crossing ramps both at grade`);
      }
    }
    validateProject(project);
  }
});

test('the outer right turns stay outside the four core paths on skew system interchanges', () => {
  for (const id of ['stack', 'turbine']) for (const rotation of [18, 41]) {
    const { site } = fixture({ degrees: 73, rotation, smart: true });
    const plan = interchangePlan(site, preset(id), values());
    assert.equal(plan.feeders.length, 8);
    for (const outer of plan.ramps.filter(r => r.profile === 'system-outer')) {
      for (const inner of plan.ramps.filter(r => r.profile === id))
        assert.deepEqual(interchangeCrossings(outer.points, inner.points), [], `${id} ${outer.id} crosses ${inner.id}`);
    }
  }
});

test('folded diamonds and same-side partial cloverleafs have one entrance loop and one exit loop on the same side', () => {
  for (const id of ['diamond-folded', 'parclo-adjacent']) for (const traffic of [-1, 1]) {
    const turns = interchangeMovements(preset(id), traffic, 1).filter(m => m.folded);
    assert.equal(turns.length, 2);
    assert.equal(turns[0].major, turns[1].major);
    assert.equal(turns[0].to, turns[0].major);
    assert.equal(turns[1].from, turns[1].major);
    assert.notEqual(turns[0].from, turns[1].to);
  }
});

test('the four diamond ramps make exactly two shared local junctions on a doubly oblique crossing', () => {
  for (const id of ['diamond', 'diamond-splayed', 'diamond-folded']) {
    const { project, site, b } = fixture({ degrees: 74, rotation: 31 });
    const made = applyInterchange(project, site, interchangePlan(site, preset(id), values()));
    const way = new Set(b.nodes);
    const terminals = made.flatMap(r => [r.nodes[0], r.nodes.at(-1)]).filter(n => way.has(n));
    assert.equal(terminals.length, 4, id);
    assert.equal(new Set(terminals).size, 2, id);
  }
});

test('paired surface ramps meet at the local junction without a second crossing', () => {
  const { site } = fixture({ degrees: 82, rotation: 32, smart: true });
  for (const id of ['single', 'parclo-a2', 'parclo-b2', 'diamond-folded']) {
    const plan = interchangePlan(site, preset(id), values());
    assert.deepEqual(plan.unavailable, [], id);
    for (const [i, a] of plan.ramps.entries()) for (const b of plan.ramps.slice(i + 1)) {
      if (a.localJunction !== b.localJunction) continue;
      const end = a.from === a.localJunction ? a.points[0] : a.points.at(-1);
      assert.ok(interchangeCrossings(a.points, b.points).every(q => Math.hypot(q.x - end.x, q.y - end.y) < 1),
        `${id}: ${a.id} and ${b.id}`);
    }
  }
});

test('a divided crossroad connects both carriageways at each saved diamond terminal', () => {
  const { project, site, b } = fixture({ degrees: 76, rotation: 32, smart: true });
  const plan = interchangePlan(site, preset('diamond'), values());
  assert.equal(plan.surfaceLinks.length, 2);
  const before = new Set(project.features.map(f => f.id));
  const ramps = applyInterchange(project, site, plan);
  assert.equal(ramps.length, 4);
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  const scene = deriveSmartProject(reopened);
  const crossroad = scene.features.filter(f => f.extensions?.smartPart?.parent === b.id);
  const connectors = reopened.features.filter(f =>
    !before.has(f.id) && f.category === b.category && !f.extensions?.smartPart);
  assert.equal(connectors.length, 2);
  for (const link of connectors) {
    assert.equal(link.properties.oneway, 'no');
    const hosts = link.nodes.map(id => crossroad.filter(f => atRoad(scene, f, scene.nodes[id]).d < 1e-5));
    assert.ok(hosts.every(matches => matches.length === 1));
    assert.notEqual(hosts[0][0].id, hosts[1][0].id);
  }
});

test('two-loop junctions keep adjacent flyovers apart and cross opposing flyovers on opposite sides', () => {
  for (const id of ['system-two-opposite', 'system-two-adjacent']) {
    for (const degrees of [53, 82, 113]) for (const orientation of [0, 1]) {
      const { site } = fixture({ degrees, rotation: 31, smart: true });
      const { ramps, unavailable, conflict } = interchangePlan(site, preset(id), values({ orientation }));
      const context = `${id} ${degrees}° / ${orientation}`;
      assert.equal(conflict, false, context);
      assert.deepEqual(unavailable, [], context);
      assert.equal(ramps.length, 8, context);
      assert.equal(ramps.filter(r => r.profile === 'loop').length, 2, context);
      const covers = ramps.filter(r => r.profile === 'system-outer');
      const flyovers = ramps.filter(r => r.profile === preset(id).alternative);
      assert.equal(flyovers.length, 2, context);
      const core = ramps.filter(r => r.profile === 'loop' || flyovers.includes(r));
      const crossings = interchangeCrossings(flyovers[0].points, flyovers[1].points);
      assert.equal(crossings.length, id === 'system-two-opposite' ? 2 : 0, context);
      if (crossings.length) {
        const [a,b] = crossings;
        assert.ok((a.x - center.x) * (b.x - center.x) + (a.y - center.y) * (b.y - center.y) < 0, context);
      }
      for (const edge of covers) for (const inside of core) {
        const intersections = interchangeCrossings(edge.points, inside.points);
        if (edge.commonArrival && inside.profile === 'adjacent-flyover' && !inside.outsideLoopLead) {
          assert.ok(intersections.length <= 2, context);
          continue;
        }
        for (const point of intersections) {
          const joins = (route, host) => route.hosts.some((end, i) => {
            const p = route.points.at(i ? -1 : 0);
            return end.rampId === host.id && Math.hypot(p.x - point.x, p.y - point.y) < 1e-5;
          });
          assert.ok(joins(edge, inside) || joins(inside, edge), `${context}: ${edge.id} / ${inside.id}`);
        }
      }
    }
  }
});

test('opposing bridges have room between the deck and the nearest fork on skew roads', () => {
  for (const degrees of [60, 120]) {
    const { site } = fixture({ degrees, rotation: 27.5, smart: true });
    const plan = interchangePlan(site, preset('system-two-opposite'), values(), { rate: 1 / 1125 });
    const [a, b] = plan.ramps.filter(r => r.profile === 'opposed-flyover');
    const crossings = interchangeCrossings(a.points, b.points);
    assert.equal(crossings.length, 2);
    for (const q of crossings) for (const ramp of [a, b]) {
      for (const tip of [ramp.points[0], ramp.points.at(-1)])
        assert.ok(Math.hypot(q.x - tip.x, q.y - tip.y) > 60, `${degrees}° / ${ramp.id}`);
    }
  }
});

test('the central flyovers of a stack keep the two directions of each diagonal separate', () => {
  for (const degrees of [53, 68, 82, 90, 103, 113]) {
    const { site } = fixture({ degrees, rotation: 32, smart: true });
    const { ramps, feeders, unavailable } = interchangePlan(site, preset('stack'), values());
    assert.deepEqual(unavailable, [], `${degrees}°`);
    assert.equal(feeders.length, 8, `${degrees}°`);
    const flyovers = ramps.filter(ramp => ramp.profile === 'stack');
    assert.equal(flyovers.length, 4);
    for (const [i, ramp] of flyovers.entries()) for (const other of flyovers.slice(i + 1)) {
      if (Math.abs(ramp.from - other.from) === 2)
        assert.deepEqual(interchangeCrossings(ramp.points, other.points), [], `${degrees}° / ${ramp.id} / ${other.id}`);
    }
  }
});

test('a four-level stack uses one continuous deck for each diagonal', () => {
  for (const upper of [0, 1]) {
    const { project, site } = fixture({ degrees: 82, rotation: 32, smart: true });
    const plan = interchangePlan(site, preset('stack'), values());
    const made = applyInterchange(project, site, plan, { upper });
    const flyovers = plan.ramps.flatMap((route, i) =>
      route.profile === 'stack' ? [{ route, road: made[plan.feeders.length + i] }] : []);
    const decks = flyovers.map(({ road }) => {
      const spans = road.spans.filter(span => span.kind === 'bridge');
      assert.equal(spans.length, 1);
      return spans[0].level;
    });
    assert.equal(decks[0], decks[2]);
    assert.equal(decks[1], decks[3]);
    assert.deepEqual([...new Set(decks)].sort(), [2, 3]);
    for (const { route, road } of flyovers) {
      for (const shaft of site.shafts) {
        const main = shaft.nodes.map(id => project.nodes[id]);
        for (const crossing of interchangeCrossings(route.points, main)) {
          assert.equal(gradeAt(project, road, crossing).structure, 'bridge');
        }
      }
    }
  }
});

test('trumpets end the unused spur without leaving detached ramp starts', () => {
  for (const smart of [false, true]) for (const id of ['trumpet', 'trumpet-tangent']) {
    const { project, site } = fixture({ degrees: 73, rotation: 22, tee: true, smart });
    const plan = interchangePlan(site, preset(id), values());
    const ramps = applyInterchange(project, site, plan);
    assert.equal(ramps.length, 4);
    const saved = deriveSmartProject(validateProject(JSON.parse(JSON.stringify(project))));
    const through = saved.features.filter(f => !f.extensions?.engineeringGuideIds?.length);
    for (const ramp of ramps) for (const id of [ramp.nodes[0], ramp.nodes.at(-1)])
      assert.ok(through.some(f => atRoad(saved, f, project.nodes[id])?.d < 1e-5));
    const stem = through.filter(f => f.category === 'trunk');
    assert.ok(stem.length && stem.every(f => atRoad(saved, f, center).d > 10));
    const rampIds = new Set(ramps.map(ramp => ramp.id));
    for (const road of smart ? stem : [])
      assert.ok([road.nodes[0], road.nodes.at(-1)].some(node => {
        const point = saved.nodes[node];
        return point.crossingPeers?.some(peer => rampIds.has(peer.road)) ||
          ramps.some(ramp => ramp.nodes[0] === node || ramp.nodes.at(-1) === node);
      }), `${id}: a stem carriageway ends beyond its last connected ramp`);
    validateProject(project);
  }
});

test('three-arm interchanges keep reciprocal non-loop ramps apart', () => {
  for (const id of ['trumpet', 'trumpet-tangent', 'directional-t', 'directional-fork']) {
    for (const degrees of [53, 82, 113]) for (const left of [false, true]) {
      const { site } = fixture({ degrees, rotation: 32, tee: true, smart: true, left });
      for (const orientation of [0, 1]) {
        const { ramps, unavailable } = interchangePlan(site, preset(id), values({ orientation }));
        const context = `${id}, ${degrees}°, ${left ? 'left' : 'right'} traffic, orientation ${orientation}`;
        assert.deepEqual(unavailable, [], context);
        for (const ramp of ramps) {
          if (ramp.profile === 'trumpet-loop') continue;
          const opposite = ramps.find(r => r.from === ramp.to && r.to === ramp.from);
          if (!opposite || opposite.profile === 'trumpet-loop') continue;
          assert.deepEqual(interchangeCrossings(ramp.points, opposite.points), [], context);
        }
      }
    }
  }
});

test('trumpet left turns cross the motorway together along the terminal road', () => {
  for (const id of ['trumpet', 'trumpet-tangent']) for (const degrees of [53, 68, 82, 110, 113]) {
    for (const left of [false, true]) for (const orientation of [0, 1]) {
      const context = `${id} / ${degrees}° / ${left ? 'left' : 'right'} / ${orientation}`;
      const { project, a, site } = fixture({ degrees, rotation: 32, tee: true, smart: true, left });
      const main = a.nodes.map(id => project.nodes[id]);
      const { ramps, unavailable } = interchangePlan(site, preset(id), values({ orientation }));
      assert.deepEqual(unavailable, [], context);
      const leftTurns = ramps.filter(ramp => (ramp.from + site.traffic + 4) % 4 === ramp.to);
      assert.equal(leftTurns.length, 2, context);
      const stem = site.arms[site.stem];
      const crossings = leftTurns.map(ramp => {
        const [crossing, ...extra] = interchangeCrossings(ramp.points, main);
        assert.ok(crossing && !extra.length, `${context}: ${ramp.id} must cross the mainline once`);
        const { ux, uy } = nearestOnPoints(ramp.points, crossing);
        assert.ok(Math.abs(ux * stem.x + uy * stem.y) >= .966, `${context}: ${ramp.id} crosses away from the throat`);
        return crossing;
      });
      const spread = (crossings[0].x - crossings[1].x) * stem.y - (crossings[0].y - crossings[1].y) * stem.x;
      assert.ok(Math.abs(spread) < 22, context);
      assert.deepEqual(interchangeCrossings(leftTurns[0].points, leftTurns[1].points), [], context);
    }
  }
});

test('selecting two derived carriageways resolves the same interchange as selecting their centrelines', () => {
  const { site, scene, project } = fixture({ smart: true });
  const design = preset('cloverleaf');
  const plan = interchangePlan(site, design, values());
  assert.equal(plan.ramps.length, 8);
  for (const ramp of plan.ramps)
    assert.ok(ramp.fromRoad.extensions.smartPart?.parent && ramp.toRoad.extensions.smartPart?.parent);
  const pair = [plan.ramps[0].fromRoad.id, plan.ramps[0].toRoad.id];
  const single = interchangePlan(interchangeSite(project, pair, scene, center), design, values());
  const movements = p => p.ramps.map(r => [r.fromRoad.id, r.toRoad.id, r.profile]);
  assert.deepEqual(movements(single), movements(plan));
  assert.deepEqual(single.unavailable, []);
});

test('generation keeps mainlines grade-separated and stores editable ramp arcs and transitions', () => {
  const { project, site, a, b } = fixture();
  const plan = interchangePlan(site, preset('cloverleaf'), values());
  const roads = applyInterchange(project, site, plan);
  assert.equal(plan.feeders.length, 4);
  const ramps = roads.slice(plan.feeders.length);
  assert.ok(gradeAt(project, a, center).level > gradeAt(project, b, center).level);
  const guides = new Map(project.extensions.engineeringGuides.road.map(g => [g.id, g]));
  for (const ramp of roads) {
    assert.equal(ramp.properties.oneway, 'yes');
    const ids = ramp.extensions.engineeringGuideIds;
    const type = ramps.includes(ramp) ? 'arc' : 'line';
    assert.ok(ids.some(id => guides.get(id)?.type === type));
    for (const id of ids) {
      const g = guides.get(id);
      assert.deepEqual(project.extensions.engineeringRouteIndex.road[id], [ramp.id]);
      if (g.type === 'spiral') assert.ok(guides.has(g.from) && guides.has(g.to));
    }
  }
  validateProject(project);
  assert.equal(ramps.length, 8);
});

test('materialized smart carriageways retain their bridge levels and ramp bindings after reload', () => {
  const { project, site, a } = fixture({ smart: true });
  const plan = interchangePlan(site, preset('cloverleaf'), values());
  const roads = applyInterchange(project, site, plan);
  const saved = JSON.parse(JSON.stringify(project));
  validateProject(saved);
  const scene = deriveSmartProject(saved);
  const upper = scene.features.filter(f => f.extensions?.smartPart?.parent === a.id && f.extensions.smartPart.role === 'main');
  assert.equal(upper.length, 2);
  assert.ok(upper.every(f => gradeAt(scene, f, center).level === 1));
  const attached = new Set(Object.values(saved.nodes).flatMap(node =>
    (node.crossingPeers || []).filter(peer => peer.endpoint).map(peer => `${peer.road}:${peer.node}`)));
  const restored = roads.map(r => saved.features.find(f => f.id === r.id));
  const collectors = restored.slice(0, plan.feeders.length);
  for (const road of collectors) for (const endpoint of [road.nodes[0], road.nodes.at(-1)])
    assert.ok(attached.has(`${road.id}:${endpoint}`));
  for (const [i, ramp] of restored.slice(collectors.length).entries()) {
    for (const [end, host] of plan.ramps[i].hosts.entries()) {
      const parent = collectors[plan.feeders.findIndex(f => f.id === host.collectorId)];
      assert.ok(parent.nodes.includes(ramp.nodes.at(end ? -1 : 0)));
    }
  }
});
