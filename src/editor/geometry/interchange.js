import { intersection } from '../model/model.js';
import { isRoad } from '../model/catalog.js';
import { drivingSide } from '../model/driving-side.js';
import { connectionSelection } from './connection-selection.js';
import { nearestIntersection } from './road-connections.js';
import { atDistance, measure, nearestOnPoints } from './line-math.js';
import { eulerEnd, selfIntersects } from './engineering-connector.js';
import { engineeringDesign } from './engineering-alignment.js';
import { interchangeMovements } from './interchange-presets.js';
import { smartMemberParts } from '../../smart-roads/model/smart-member.js';

const add = (a, b, factor = 1) => ({ x: a.x + b.x * factor, y: a.y + b.y * factor });
const sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = p => Math.atan2(p.y, p.x);
const direction = a => ({ x: Math.cos(a), y: Math.sin(a) });
const unit = (a, b) => direction(angle(sub(b, a)));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const RAD = Math.PI / 180;
const EPSILON = 1e-5;

export function interchangeSite(project, selected, scene, focus) {
  const chosen = selected.map(id => project.features.find(f => f.id === id) || scene.features.find(f => f.id === id));
  if (chosen.length !== 2 || chosen.some(f => f?.geometry !== 'line' || !isRoad(f.category)))
    throw Error('请选择两条道路生成立交');
  const sources = chosen.map(road => {
    const ids = new Set(smartMemberParts(road).map(part => part.parent));
    if (road.extensions?.smartPart?.parent) ids.add(road.extensions.smartPart.parent);
    const parents = project.features.filter(f => ids.has(f.id) && f.extensions?.smartRoad?.enabled);
    return parents.length ? parents : [road];
  });
  let best = null;
  for (const first of sources[0]) for (const second of sources[1]) {
    if (first.id === second.id) continue;
    const shafts = [first, second];
    const nodes = Object.fromEntries(shafts.flatMap(f => f.nodes.map(id => [id, project.nodes[id] || scene.nodes[id]])));
    const crossing = nearestIntersection({ nodes }, first, second, focus);
    if (!crossing) continue;
    const score = focus ? distance(focus, crossing.point) : 0;
    if (!best || score < best.score) best = { shafts, nodes, crossing, score };
  }
  if (!best) throw Error(sources[0].some(a => sources[1].some(b => a.id === b.id))
    ? '请选择两条道路生成立交' : '所选道路没有交点');
  const { shafts, nodes, crossing } = best;
  const center = crossing.point;
  const axis = shafts.map((f, i) => {
    const points = f.nodes.map(id => nodes[id]);
    const j = i ? crossing.bSegment : crossing.aSegment;
    return unit(points[j], points[j + 1]);
  });
  if (Math.abs(cross(...axis)) < .25) throw Error('立交交角过小');
  if (cross(...axis) < 0) axis[1] = direction(angle(axis[1]) + Math.PI);
  const arms = [...axis, ...axis.map(v => ({ x: -v.x, y: -v.y }))];
  const carriers = shafts.map(shaft => {
    const group = connectionSelection(project, [shaft.id], scene).features;
    if (shaft.extensions?.smartRoad?.enabled) {
      for (const member of scene.features) {
        if (member.geometry === 'line' && !group.includes(member) &&
            smartMemberParts(member).some(part => part.parent === shaft.id && part.role === 'main'))
          group.push(member);
      }
    }
    const main = group.filter(f => !f.extensions?.smartPart || f.extensions.smartPart.role === 'main');
    return main.length ? main : group;
  });
  const legs = arms.map((arm, i) => {
    return shafts[i % 2].nodes.reduce((extent, id) => Math.max(extent, dot(sub(nodes[id], center), arm)), 0);
  });
  const missing = legs.findIndex(length => length < 5);
  const stem = missing < 0 ? (legs[3] > legs[1] ? 3 : 1) : (missing + 2) % 4;
  return { center, shafts, arms, carriers, scene, stem, legs, armCount: legs.filter(length => length >= 5).length,
    traffic: drivingSide(project, shafts[0]) === 'left' ? -1 : 1 };
}

function arcDefinition(turn, coefficient = 1) {
  return { kind: 'curve', turn, coefficient };
}

function components(movement, turn, peel = turn * 1.5, dimensions) {
  const sign = Math.sign(turn);
  const arc = arcDefinition;
  const sweep = turn - sign * 2 * Math.PI;
  switch (movement.profile) {
    case 'loop': return [arc(sweep, .66)];
    case 'urban-outer': {
      if (!movement.tangent) {
        const entry = turn / 2 + sign * .42;
        return [arc(entry, movement.shoulder), arc(turn - 2 * entry, movement.outside), arc(entry, movement.shoulder)];
      }
      const shoulder = arc(sign * .64, 1.52);
      const link = { kind: 'straight', coefficient: movement.run };
      return [shoulder, link, arc(turn, movement.outside), { ...link }, { ...shoulder }];
    }
    case 'outer': {
      // The circular offset on the quadrant bisector is R(1 ± sin(turn/2)).
      // Leave a margin around the loop, including at skew crossings.
      const s = Math.cos(Math.abs(turn) / 2);
      return [arc(turn, .66 * 1.2 * (1 + s) / Math.max(.035, 1 - s))];
    }
    case 'trumpet-loop': {
      return [arc(sweep, .66)];
    }
    case 'trumpet-flyover': {
      // Sweep out from the motorway before turning onto the common bridge.
      // The straight follows the terminal carriageway through the crossing.
      const divergence = -sign * (movement.divergence ?? 66 * RAD);
      const approach = [arc(divergence, 1.70), arc(turn - divergence, movement.bridgeRadius)];
      if (movement.lead === 'tangent') approach.splice(1, 0, { kind: 'straight', coefficient: 1.05 });
      const throat = { kind: 'straight', coefficient: 1.75 };
      return movement.atStart ? [throat, ...approach.reverse()] : [...approach, throat];
    }
    case 'standard-diamond':
      return [arc(peel, 2.20), { kind: 'straight', coefficient: 1.70 }, arc(turn - peel, 1.04)];
    case 'tangent': return movement.diamond
      ? [arc(peel, 1.82), { kind: 'straight', coefficient: 2.12 }, arc(turn - peel, 1.15)]
      : [arc(-turn * .28, 1.18), { kind: 'straight', coefficient: .72 },
        arc(turn * 1.52, 1.32), arc(-turn * .24, 1.53)];
    case 'reverse': return movement.diamond
      ? [arc(-turn * .25, .70), arc(turn * 1.25, 1.12)]
      : [arc(-turn * .66, 1.48), arc(turn * 1.89, 1.20), arc(-turn * .23, 1.55)];
    case 'flyover':
    case 'stack': {
      const { coreCoefficient, leadAngle, tailAngle } = movement;
      const turns = [arc(-sign * leadAngle, movement.leadRatio),
        arc(turn + sign * (leadAngle + tailAngle), coreCoefficient), arc(-sign * tailAngle, movement.tailRatio)];
      if (movement.profile === 'stack') turns.splice(1, 0, { kind: 'straight', coefficient: .87 });
      return turns;
    }
    case 'opposed-flyover': {
      const sweep = Math.max(Math.abs(turn) + 24 * RAD, 162 * RAD + (Math.abs(turn) - Math.PI / 2) * .24);
      const reverse = sign * (sweep - Math.abs(turn));
      return [arc(-reverse * .56, 3.35), arc(sign * sweep, movement.coreCoefficient ?? 2.40), arc(-reverse * .44, 3.50)];
    }
    case 'three-flyover':
    case 'adjacent-flyover': {
      // Both directions return on the far side of the loops. The movement
      // approaching the loop pair first needs more outward deflection.
      const lead = -sign * Math.min(Math.abs(turn) * (movement.outsideLoopLead ? .82 : .55),
        (movement.outsideLoopLead ? 69 : 54) * RAD);
      const tail = -sign * Math.min(Math.abs(turn) * .55, 54 * RAD);
      // Bracket each middle radius with a tighter bend and a gentler
      // bend, so changes to the middle radius can be absorbed by redistributing
      // turn between the two ends without moving the other ramps.
      const bends = movement.outsideLoopLead
        ? [arc(lead, 1.04), arc(turn - lead - tail, 1.30), arc(tail, 2.40)]
        : [arc(lead, 3.55), arc(turn - lead - tail, movement.coreCoefficient ?? 2.73), arc(tail, 1.72)];
      return movement.mirrored ? bends.reverse() : bends;
    }
    case 'fork-right': return [arc(turn, 2.18)];
    case 'fork-left': {
      // This branch crosses the opposite motorway carriageway. The shallow
      // turn and diagonal give the flyover room before the main curve begins.
      // On a shallow fork a fixed opening can consume more lateral travel
      // than the main arc supplies, putting the tangent beyond the end of
      // the branch. Reserve part of that travel for the approach. Invert
      // (R + r)(1 - cos(a)) + L sin(a) for the opening angle a.
      const [inSize, tangent, outSize] = dimensions ?? [1, 1, 1];
      const main = 1.59 * (movement.atStart ? inSize : outSize);
      const flare = 1.65 * (movement.atStart ? outSize : inSize);
      const chord = .73 * tangent;
      const budget = .62 * main * (1 - Math.cos(turn));
      const opening = Math.acos((main + flare - budget) / Math.hypot(main + flare, chord)) -
        Math.atan2(chord, main + flare);
      const peel = -sign * Math.min(29 * RAD, opening);
      const fromMotorway = [arc(peel, 1.65), { kind: 'straight', coefficient: .73 },
        arc(turn - peel, 1.59)];
      return movement.atStart ? fromMotorway.reverse() : fromMotorway;
    }
    case 'tee-right': return [arc(turn, movement.throat
      ? Math.max(2.65, movement.throat / Math.tan(Math.abs(turn) / 2)) : 2.65)];
    case 'tee-flyover': {
      const mainline = -sign * Math.min(Math.abs(turn) * .31, 32 * RAD);
      const stem = -sign * Math.min(Math.abs(turn) * .13, 14 * RAD);
      const turns = [arc(mainline, 2.25), arc(turn - mainline - stem, 1.55), arc(stem, 1.70)];
      return movement.atStart ? turns.reverse() : turns;
    }
    case 'system-outer': {
      const radius = movement.outerCoefficient ?? 2.40;
      if (movement.commonExit) {
        const approach = [arc(turn * .38, radius), { kind: 'straight', coefficient: 1.65 }, arc(turn * .62, radius * .88)];
        return movement.mirrored ? approach.reverse() : approach;
      }
      return [arc(turn, radius)];
    }
    case 'turbine': {
      // Keep the turns around the core comparable on skew motorways. The
      // entry and exit curves absorb most of the difference in arm headings.
      const sweep = Math.max(Math.abs(turn) + 16 * RAD, 168 * RAD + (Math.abs(turn) - Math.PI / 2) * .20);
      const reverse = sign * (sweep - Math.abs(turn));
      return [arc(-reverse * .59, 1.72), arc(sign * sweep, 1.18),
        { kind: 'straight', coefficient: .72 }, arc(-reverse * .41, 2.05)];
    }
    case 'semi-direct': return [arc(-turn * .17, 1.52), arc(turn * 1.38, 1.02), arc(-turn * .21, 1.42)];
    case 'folded': return [arc(turn, movement.from === movement.major ? .51 : .60)];
    case 'folded-tangent': return [arc(turn * .66, .66), { kind: 'straight', coefficient: .28 }, arc(turn * .34, .85)];
    case 'folded-reverse': return [arc(turn * .12, 1.3), arc(-turn * .14, .9),
      { kind: 'straight', coefficient: .30 }, arc(turn * 1.02, .63)];
    default: return [arc(turn, 1.15)];
  }
}

function placedComponents(movement, turn, placement) {
  const parts = components(movement, turn);
  if (!placement) return parts;
  const curves = parts.filter(part => part.kind === 'curve');
  const [first, middle, last] = curves;
  if (curves.length !== 3) return parts;
  const firstTurn = first.turn * placement[0], lastTurn = last.turn * placement[1];
  const middleTurn = middle.turn + first.turn + last.turn - firstTurn - lastTurn;
  if (Math.sign(middleTurn) !== Math.sign(middle.turn) || Math.abs(middleTurn) > 1.48 * Math.PI) return null;
  first.turn = firstTurn;
  middle.turn = middleTurn;
  last.turn = lastTurn;
  if (movement.profile === 'turbine' && placement[2]) {
    parts.forEach((part, index) => { part.controlIndex = index; });
    const [straight] = parts.splice(2, 1);
    parts.splice(1, 0, straight);
  }
  return parts;
}

function layout(start, definitions, dimensions, design, tapers = [], endCurvature = 0, leads = []) {
  const pieces = [], controls = [];
  let pose = { ...start, curvature: start.curvature ?? 0 };
  const append = (length, curvature) => {
    if (length < EPSILON) return;
    const end = { ...eulerEnd(pose, length, pose.curvature, curvature), curvature };
    pieces.push({ start: pose, end, length });
    pose = end;
  };
  const taper = (shift, before = false) => {
    if (!shift) return;
    const width = Math.abs(shift);
    // Four clothoids make the small lateral shift into or out of a ramp
    // lane and return to the mainline heading. The taper follows the
    // carriageway width so it is not a separate radius control.
    const minimum = design.transitionControl === 'rate' && design.maximumCurvatureRate
      ? Math.cbrt(32 * width / design.maximumCurvatureRate) : 0;
    const length = Math.min(Math.max(36, width * 16, minimum), 4 * design.maximumTransitionLength);
    const curvature = 8 * shift / (length * length);
    if (before) append(width * 2, 0);
    for (const k of [curvature, 0, -curvature, 0]) append(length / 4, k);
    if (!before) append(width * 2, 0);
  };
  taper(tapers[0]);
  if (leads[0]) append(leads[0], 0);
  const elements = [{ curvature: pose.curvature }, ...definitions.map((def, i) => {
    const value = dimensions[def.controlIndex ?? i] * def.coefficient;
    return { ...def, value, curvature: def.kind === 'curve' ? Math.sign(def.turn) / value : 0 };
  }), { curvature: endCurvature }];
  const transitions = elements.slice(1).map((after, i) => {
    const before = elements[i];
    const mean = (before.curvature + after.curvature) / 2;
    const requested = design.minimumSpiral(before.curvature, after.curvature);
    // Leave enough sweep for every independently adjustable circular arc.
    const share = element => element.kind === 'curve' && Math.abs(mean) > EPSILON
      ? Math.abs(element.turn) * (before.kind === 'curve' && after.kind === 'curve' ? .38 : .76) / Math.abs(mean)
      : Infinity;
    const length = Math.min(requested, share(before), share(after));
    return { length, turn: length * mean,
      shortened: design.transitionControl === 'rate' && length + EPSILON < requested };
  });
  // Each transition consumes part of both neighbouring deflections.
  // Limiting them separately can exhaust the circular arc and leave the
  // terminal tangent pointing past its host, especially on tight returns.
  for (let i = 1; i < elements.length - 1; i++) {
    const element = elements[i];
    if (element.kind !== 'curve') continue;
    const used = [i - 1, i].reduce((sum, j) => {
      const neighbor = elements[j === i ? i + 1 : i - 1];
      return sum + Math.max(0, transitions[j].turn * Math.sign(element.turn)) *
        (neighbor.kind === 'curve' ? .5 : 1);
    }, 0);
    if (used <= .96 * Math.abs(element.turn)) continue;
    const factor = .96 * Math.abs(element.turn) / used;
    for (const t of [transitions[i - 1], transitions[i]]) {
      if (t.turn * element.turn <= 0) continue;
      t.length *= factor;
      t.turn *= factor;
      t.shortened ||= design.transitionControl === 'rate';
    }
  }
  for (let i = 1; i < elements.length - 1; i++) {
    const element = elements[i], enter = transitions[i - 1], leave = transitions[i];
    append(enter.length, element.curvature);
    const turn = (transition, neighbor) => transition.turn * (neighbor.kind === 'curve' ? .5 : 1);
    const length = element.kind === 'straight' ? element.value :
      (element.turn - turn(enter, elements[i - 1]) - turn(leave, elements[i + 1])) / element.curvature;
    const point = eulerEnd(pose, length / 2, element.curvature, element.curvature);
    append(length, element.curvature);
    const center = element.curvature ?
      add(point, { x: -Math.sin(point.angle), y: Math.cos(point.angle) }, 1 / element.curvature) : null;
    controls[element.controlIndex ?? i - 1] = { ...element, point, center, shortened: enter.shortened || leave.shortened };
  }
  append(transitions.at(-1).length, endCurvature);
  if (leads[1]) append(leads[1], 0);
  taper(tapers[1], true);
  return { pieces, controls, end: pose };
}

function segments(site, arm, incoming, side, budget) {
  const ray = site.arms[arm];
  const segments = [];
  for (const road of site.carriers[arm % 2]) {
    const points = road.nodes.map(id => site.scene.nodes[id]);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      let b = points[i];
      if (!a || !b || distance(a, b) < EPSILON) continue;
      const forward = unit(a, b);
      // A subdivided straight is still a single possible tangent. Do not
      // exhaust the candidate budget on consecutive ten-metre segments.
      while (points[i + 1] && dot(forward, sub(points[i + 1], b)) >= 0 &&
          Math.abs(cross(forward, sub(points[i + 1], a))) < 1e-7) b = points[++i];
      if (Math.abs(dot(forward, ray)) < .65) continue;
      const order = Math.sign(dot(forward, ray));
      const travel = incoming ? -order : order;
      if ((road.properties?.oneway === 'yes' && travel < 0) || (road.properties?.oneway === '-1' && travel > 0)) continue;
      const lo = dot(sub(a, site.center), ray) * side, hi = dot(sub(b, site.center), ray) * side;
      if (Math.max(lo, hi) < -EPSILON) continue;
      const score = Math.max(Math.min(lo, hi) - budget, budget - Math.max(lo, hi), 0);
      segments.push({ a, b, road, ray: travel === 1 ? forward : direction(angle(forward) + Math.PI), score });
    }
  }
  return segments.sort((a, b) => a.score - b.score).slice(0, 12);
}

const onSegment = (a, b, point) => dot(sub(point, a), sub(point, b)) <= EPSILON;

function localArm(movement) {
  return movement.from === movement.major ? movement.to : movement.from;
}

function surfacePoint(site, segment, arm, station) {
  const ray = site.arms[arm];
  const from = dot(sub(segment.a, site.center), ray);
  const to = dot(sub(segment.b, site.center), ray);
  const fraction = (station - from) / (to - from);
  return fraction >= -EPSILON && fraction <= 1 + EPSILON
    ? add(segment.a, sub(segment.b, segment.a), Math.max(0, Math.min(1, fraction))) : null;
}

function surfaceContacts(site, arm, station) {
  const contacts = [];
  for (const incoming of [false, true]) for (const segment of segments(site, arm, incoming, 1, station)) {
    const point = surfacePoint(site, segment, arm, station);
    if (point && !contacts.some(c => c.segment.road.id === segment.road.id && distance(c.point, point) < EPSILON))
      contacts.push({ segment, point });
  }
  return contacts;
}

const terminalAngles = [0, -8, 8, -16, 16, -24, 24, -32, 32, -40, 40, -48, 48];

function collectorSegment(site, side) {
  const normal = { x: -side.ray.y, y: side.ray.x };
  const roadWidth = Number(side.road.style?.widthM) || 10;
  const offset = site.traffic * Math.max(13, roadWidth / 2 + 8);
  return { ...side, a: add(side.a, normal, offset), b: add(side.b, normal, offset),
    feeder: { line: side, offset } };
}

function fitDiamond(site, movement, dimensions, design, station = null, accepts = null, angles = terminalAngles,
  collectorRoad = null) {
  const reverse = movement.direction !== movement.major;
  const major = movement.major;
  const minor = localArm(movement);
  const majorArm = site.arms[major], minorArm = site.arms[minor];
  const budget = Math.max(...dimensions);
  const diamond = ['standard-diamond', 'tangent'].includes(movement.profile);
  const entry = (heading, difference = 0, peelFactor = 1) => {
    const toward = wrap(angle(minorArm) - angle(heading));
    const base = Math.abs(toward);
    if (diamond) {
      const splayed = movement.profile === 'tangent';
      const sign = Math.sign(toward);
      const peel = Math.max(15, Math.min(splayed ? 40 : 31, base / RAD * (splayed ? .41 : .30))) * peelFactor;
      const roadNormal = base / RAD - 90;
      // Aim roughly across the local road. Angles on either side of the
      // nominal heading let both ramps reach the same at-grade junction.
      const approach = Math.max(-48, Math.min(60, roadNormal + (splayed ? 19 : 13) + difference));
      const terminal = Math.abs(approach - peel) < 3 ? peel - 3 : approach;
      return layout({ x: 0, y: 0, angle: angle(heading) },
        components(movement, sign * terminal * RAD, sign * peel * RAD), dimensions, design);
    }
    const sweep = movement.returnLoop ? Math.min(242 * RAD, Math.max(194 * RAD, base + 129 * RAD)) :
      movement.folded ? Math.min(167 * RAD, Math.max(135 * RAD, base + 68 * RAD)) :
        Math.min(base * .73, 78 * RAD);
    const turn = Math.sign(toward) * (sweep + difference * RAD);
    return layout({ x: 0, y: 0, angle: angle(heading) }, components(movement, turn), dimensions, design);
  };
  const head = direction(angle(majorArm) + (movement.folded ? 0 : Math.PI));
  const nominal = entry(head), exit = direction(nominal.end.angle);
  const sin = cross(majorArm, minorArm);
  const preferredStation = cross(majorArm, add(nominal.end, exit, budget * (diamond ? .38 : movement.folded ? .28 : .9))) / sin;
  const offset = Math.max(20, preferredStation);
  const stations = station == null ? [1, .93, 1.12, 1.28, 1.5].map(factor => offset * factor) : [station];
  const variations = station == null ? [0] : angles;
  const peelFactors = diamond ? [1, .80, 1.20, .59, 1.38] : [1];
  for (const at of stations) for (const peelFactor of peelFactors) for (const variation of variations) {
    const target = add(site.center, minorArm, at);
    const geometry = variation || peelFactor !== 1 ? entry(head, variation, peelFactor) : nominal;
    const ray = direction(geometry.end.angle);
    const ideal = cross(sub(sub(target, site.center), geometry.end), ray) / cross(majorArm, ray);
    let starts = segments(site, major, movement.folded ? reverse : !reverse, 1, Math.max(0, ideal));
    if (collectorRoad) starts = starts.filter(segment => segment.road.id === collectorRoad).map(segment => collectorSegment(site, segment));
    const ends = surfaceContacts(site, minor, at)
      .sort((a, b) => dot(sub(b.point, a.point), majorArm));
    for (const a of starts) {
      const heading = reverse ? direction(angle(a.ray) + Math.PI) : a.ray;
      const draft = entry(heading, variation, peelFactor), tangent = direction(draft.end.angle);
      const determinant = cross(heading, tangent);
      if (Math.abs(determinant) < .1) continue;
      for (const { segment: b, point: terminal } of ends.slice(0, 1)) {
        const residual = sub(sub(terminal, a.a), draft.end);
        const start = add(a.a, heading, cross(residual, tangent) / determinant);
        const straight = cross(heading, residual) / determinant;
        if (!onSegment(a.a, a.b, start) || straight < -EPSILON || diamond && straight > budget * 2) continue;
        if (dot(sub(start, site.center), majorArm) <= EPSILON) continue;
        if (straight > EPSILON)
          draft.pieces.push({ start: draft.end, end: { ...draft.end, ...add(draft.end, tangent, straight) }, length: straight });
        const ramp = finishRamp(movement, draft, start, reverse ? b : a, reverse ? a : b, reverse);
        const motorwaySide = Math.sign(cross(heading, sub(terminal, start)));
        const staysOutside = ramp.points.every(q => motorwaySide * cross(heading, sub(q, start)) >= -.35);
        if (staysOutside && !selfIntersects(ramp.points) && (!accepts || accepts(ramp, terminal))) return ramp;
        if (straight > EPSILON) draft.pieces.pop();
      }
    }
  }
  return null;
}

function localJunctions(site, requests, design, collectors = new Map()) {
  const grouped = new Map();
  for (const request of requests) {
    const arm = localArm(request.movement);
    const group = grouped.get(arm) || [];
    group.push(request);
    grouped.set(arm, group);
  }
  const routes = new Map(), links = [];
  for (const [arm, group] of grouped) {
    const local = site.carriers[arm % 2].map(road => road.nodes.map(id => site.scene.nodes[id]));
    const motorway = site.carriers[1 - arm % 2].map(road => ({
      road, points: road.nodes.map(id => site.scene.nodes[id]),
    }));
    const envelope = Math.max(6, ...motorway.map(({ road, points }) =>
      (nearestOnPoints(points, site.center)?.d || 0) + (Number(road.style?.widthM) || 10) / 2));
    const withLoop = group.some(r => r.movement.returnLoop);
    const sine = Math.abs(cross(site.arms[arm], site.arms[1 - arm % 2]));
    const clearance = (envelope + (withLoop ? 47 : 22)) / sine;
    const preferred = group.flatMap(({ movement, individual }) => {
      if (!individual) return [];
      const point = movement.from === arm ? individual.points[0] : individual.points.at(-1);
      return [dot(sub(point, site.center), site.arms[arm])];
    }).sort((a, b) => a - b);
    const middle = preferred.length ? (preferred[0] + preferred.at(-1)) / 2 : 50;
    const candidates = [...new Set([middle, ...preferred, ...[.9, 1.08, .8, 1.16, .7, 1.27, .57, 1.42, 1.66, 2, 2.4, 2.9]
      .map(factor => middle * factor)].map(station => Math.max(clearance, station)))];
    const ordered = [...group].sort((a, b) => Number(!!b.movement.folded) - Number(!!a.movement.folded));
    // Do not flatten the loop into a shallow arc just to reach the
    // first possible terminal. Slide the whole junction along the local
    // road before trying smaller sweeps. Keep the two approaches apart.
    const attempts = withLoop
      ? [terminalAngles.filter(v => v >= -16), terminalAngles].flatMap((headings, pass) =>
        candidates.map(at => ({ at, headings, relaxed: pass === 1 })))
      : candidates.map(at => ({ at, headings: [null] }));
    // A small loop can reach the near side of the crossroad only within
    // a narrow range of stations. Try these after the ordinary setbacks.
    if (withLoop) for (const gap of [43, 39, 35, 31, 27, 23])
      attempts.push({ at: (envelope + gap) / sine, headings: terminalAngles, relaxed: true });
    for (const { at, headings, relaxed } of attempts) {
      if (at <= EPSILON || at > site.legs[arm] + EPSILON) continue;
      let fitted;
      for (const heading of headings) {
        fitted = [];
        for (const [index, { movement, dimensions }] of ordered.entries()) {
          const fit = fitDiamond(site, movement, dimensions, design, at, (ramp, terminal) => {
            const motorwayContact = movement.direction === movement.major ? ramp.points[0] : ramp.points.at(-1);
            if (withLoop && !relaxed) {
              const headingAtTerminal = route => {
                const line = measure(route.points);
                return unit(terminal, atDistance(line, route.from === arm ? 30 : line.length - 30));
              };
              const approach = headingAtTerminal(ramp);
              if (Math.abs(cross(approach, site.arms[arm])) < .46 ||
                  fitted.some(other => other.major === movement.major &&
                    dot(approach, headingAtTerminal(other)) > Math.cos(23 * RAD))) return false;
            }
            // The first contact with the local road must be the junction.
            // Crossing it earlier would create a false flyover at the gore.
            return local.every(points => interchangeCrossings(ramp.points, points)
              .every(point => distance(point, terminal) < .01)) &&
              motorway.every(({ points }) => interchangeCrossings(ramp.points, points)
              .every(point => distance(point, motorwayContact) < 2)) &&
              fitted.every(other => interchangeCrossings(ramp.points, other.points)
                .every(point => distance(point, terminal) < 1));
          }, index === 0 && heading != null ? [heading] : undefined, collectors.get(movement.id));
          if (!fit) break;
          fitted.push(fit);
        }
        if (fitted.length === group.length) break;
      }
      if (fitted.length !== group.length) continue;
      for (const r of fitted) routes.set(r.id, { ...r, localJunction: arm });
      const contacts = surfaceContacts(site, arm, at);
      if (contacts.length === 2 && contacts[0].segment.road !== contacts[1].segment.road &&
          distance(contacts[0].point, contacts[1].point) >= 1)
        links.push(contacts.map(({ segment, point }) => ({ road: segment.road, point })));
      break;
    }
  }
  return { routes, links };
}

function majorCollectors(site, routes) {
  const groups = new Map();
  const assignments = new Map();
  for (const route of routes.values()) {
    const end = route.from !== route.major ? 1 : 0;
    const road = route.hosts[end].road;
    const pose = end ? route.points.at(-1) : route.points[0];
    const flow = Math.sign(dot(direction(pose.angle), site.arms[route.major]));
    const arm = flow > 0 ? route.major : (route.major + 2) % 4;
    // A collector on one carriageway blocks every other direct ramp
    // crossing it. Include arrivals and departures in the same group.
    const key = `${road.id}:${arm}`;
    const group = groups.get(key) || [];
    group.push({ id: route.id, end });
    groups.set(key, group);
    assignments.set(route.id, road.id);
  }
  return new Map([...groups.values()].filter(group => new Set(group.map(r => r.end)).size < group.length)
    .flatMap(group => group.map(({ id }) => [id, assignments.get(id)])));
}

function finishRamp(movement, draft, start, a, b, reverse = false) {
  const translate = pose => ({ ...pose, ...add(start, pose) });
  const backwards = pose => ({ ...pose, angle: pose.angle + Math.PI, curvature: -pose.curvature });
  const pieces = (reverse ? [...draft.pieces].reverse() : draft.pieces).map(piece => ({
    length: piece.length,
    start: translate(reverse ? backwards(piece.end) : piece.start),
    end: translate(reverse ? backwards(piece.start) : piece.end),
  }));
  const controls = draft.controls.map(control => ({ ...control, point: add(start, control.point),
    center: control.center ? add(start, control.center) : null }));
  const points = [pieces[0].start];
  for (const piece of pieces) {
    const count = Math.min(2000, Math.max(1, Math.ceil(piece.length / 6),
      Math.ceil(Math.abs(piece.end.angle - piece.start.angle) / (4 * RAD))));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const k = piece.start.curvature + (piece.end.curvature - piece.start.curvature) * t;
      points.push(i === count ? piece.end : eulerEnd(piece.start, piece.length * t, piece.start.curvature, k));
    }
  }
  const host = side => ({ road: side.road, a: side.a, b: side.b, feeder: side.feeder, rampId: side.rampId });
  return { ...movement, pieces, controls, points, fromRoad: a.road, toRoad: b.road,
    hosts: [host(a), host(b)] };
}

function sharedApproaches(site, ramps, design) {
  const groups = new Map();
  for (const route of ramps) for (const [end, host] of route.hosts.entries()) {
    if (!host.feeder) continue;
    const axis = (route.diamond ? route.major : end ? route.to : route.from) % 2;
    const arm = dot(host.feeder.line.ray, site.arms[axis]) > 0 ? axis : axis + 2;
    const id = `collector:${arm}:${host.road.id}`;
    const group = groups.get(id) || { id, host, contacts: [] };
    group.contacts.push({ end, host, point: end ? route.points.at(-1) : route.points[0] });
    groups.set(id, group);
  }
  const feeders = [];
  for (const { id, host, contacts } of groups.values()) {
    const { ray } = host.feeder.line;
    const exits = contacts.filter(c => !c.end);
    const entrances = contacts.filter(c => c.end);
    const after = (a, b) => dot(sub(a.point, b.point), ray);
    const lastExit = exits.sort(after).at(-1);
    const firstEntrance = entrances.sort(after)[0];
    // Across a cloverleaf the exit for the loop can be downstream of an
    // incoming ramp. Both use the same collector through the interchange,
    // with a single diverge and a single merge with the motorway.
    const across = lastExit && firstEntrance && after(firstEntrance, lastExit) < 145;
    const approaches = across ? [{ id, contacts, exit: true, entrance: true }] : [
      ...(exits.length ? [{ id: `${id}:exit`, contacts: exits, exit: true, entrance: false }] : []),
      ...(entrances.length ? [{ id: `${id}:entry`, contacts: entrances, exit: false, entrance: true }] : []),
    ];
    for (const approach of approaches) {
      const feeder = sharedApproach(site, approach, host.feeder, design) ||
        curvedApproach(site, approach, host.feeder, design);
      if (!feeder) return null;
      feeders.push(feeder);
    }
  }
  return feeders;
}

function sharedApproach(site, approach, { line, offset }, design) {
  const { id, contacts, exit, entrance } = approach;
  const { ray, road } = line;
  const normal = { x: -ray.y, y: ray.x };
  if (contacts.some(({ point, host }) => Math.abs(dot(sub(point, contacts[0].point), normal)) > .0005 ||
    dot(ray, host.feeder.line.ray) < .999999)) return null;
  contacts.sort((a, b) => dot(sub(a.point, b.point), ray));
  const first = contacts[0].point, last = contacts.at(-1).point;
  const makeTaper = shift => {
    const length = Math.max(78, Math.cbrt(32 * Math.abs(shift) / (design.maximumCurvatureRate || .001)));
    const quarter = Math.min(length / 4, design.maximumTransitionLength);
    if (4 * quarter <= Math.abs(shift)) return null;
    let curvature = shift / (2 * quarter * quarter);
    const transitions = () => {
      const pieces = [];
      let pose = { x: 0, y: 0, angle: angle(ray), curvature: 0 };
      for (const k of [curvature, 0, -curvature, 0]) {
        const next = { ...eulerEnd(pose, quarter, pose.curvature, k), curvature: k };
        pieces.push({ start: pose, end: next, length: quarter });
        pose = next;
      }
      return pieces;
    };
    for (let i = 0; i < 4; i++) curvature *= shift / dot(transitions().at(-1).end, normal);
    const pieces = transitions(), tip = pieces.at(-1).end;
    if (Math.abs(dot(tip, normal) - shift) > .0001 || !Number.isFinite(tip.x + tip.y)) return null;
    return { pieces, tip };
  };
  const outgoing = exit ? makeTaper(offset) : null;
  const incoming = entrance ? makeTaper(-offset) : null;
  if (exit && !outgoing || entrance && !incoming) return null;
  const straightStart = exit ? add(first, ray, -24) : first;
  const straightEnd = entrance ? add(last, ray, 24) : last;
  const start = outgoing ? sub(straightStart, outgoing.tip) : straightStart;
  const finish = incoming ? add(straightEnd, incoming.tip) : straightEnd;
  const hostAt = point => {
    const points = road.nodes.map(node => site.scene.nodes[node]);
    const nearest = nearestOnPoints(points, point);
    return nearest && nearest.d < .0006 ? { road, a: points[nearest.index], b: points[nearest.index + 1] } : null;
  };
  const bounds = { road, a: straightStart, b: straightEnd };
  const source = outgoing ? hostAt(start) : bounds;
  const destination = incoming ? hostAt(finish) : bounds;
  if (!source || !destination) return null;
  const relative = p => ({ ...sub(p, start), angle: angle(ray), curvature: 0 });
  const place = (pose, origin) => ({ ...pose, ...add(origin, pose) });
  const merge = incoming?.pieces.map(piece => ({
    length: piece.length, start: place(piece.start, sub(straightEnd, start)), end: place(piece.end, sub(straightEnd, start)),
  })) || [];
  const pieces = [...(outgoing?.pieces || [])];
  const straightLength = distance(straightStart, straightEnd);
  if (straightLength > EPSILON) pieces.push({
    start: relative(straightStart), end: relative(straightEnd), length: straightLength,
  });
  pieces.push(...merge);
  for (const item of contacts) Object.assign(item.host, { ...bounds, collectorId: id });
  return finishRamp({ id, collector: true, motorwayEnds: [exit, entrance] }, { pieces, controls: [] },
    start, source, destination);
}

function collectorTransition(start, end, design) {
  const gap = distance(start, end);
  const turn = wrap(end.angle - start.angle), bearing = angle(sub(end, start));
  if (gap <= .001) return Math.abs(turn) < .0001 ? [] : null;
  const deflection = wrap(bearing - start.angle);
  if (Math.max(Math.abs(deflection), Math.abs(wrap(bearing - end.angle))) > .55) return null;
  if (Math.abs(turn) < 1e-8 && Math.abs(deflection) < 1e-8) return [{ start, end, length: gap }];
  const build = (length, skew) => {
    const quarter = length / 4;
    // The integral of the four linear curvature intervals is exactly the
    // change of heading. Skew moves the tip sideways without changing it.
    const curvatures = [turn / 3 + skew, turn / 3, turn / 3 - skew, 0].map(value => value / quarter);
    let pose = start;
    return curvatures.map(curvature => {
      const next = { ...eulerEnd(pose, quarter, pose.curvature, curvature), curvature };
      const piece = { start: pose, end: next, length: quarter };
      pose = next;
      return piece;
    });
  };
  let length = gap, skew = (deflection - turn / 2) * 2;
  for (let i = 0; i < 10; i++) {
    if (length > gap * 1.12 || length < gap * .99 || Math.abs(skew) > 1.15) return null;
    const pieces = build(length, skew), tip = pieces.at(-1).end;
    const error = sub(end, tip);
    if (Math.hypot(error.x, error.y) < .0001) {
      if (pieces.some(p => design.transitionControl === 'length' ? p.length > design.maximumTransitionLength :
        Math.abs(p.end.curvature - p.start.curvature) / p.length > design.maximumCurvatureRate * 1.001))
        return null;
      pieces.at(-1).end = end;
      return pieces;
    }
    const stepL = Math.max(.001, length * .0001), stepK = .0001;
    const dl = sub(build(length + stepL, skew).at(-1).end, tip);
    const dk = sub(build(length, skew + stepK).at(-1).end, tip);
    const determinant = cross(dl, dk);
    if (Math.abs(determinant) < 1e-12) return null;
    length += stepL * cross(error, dk) / determinant;
    skew += stepK * cross(dl, error) / determinant;
  }
  return null;
}

function curvedApproach(site, approach, { line: carrier, offset }, design) {
  const { id, contacts, exit, entrance } = approach, { road, ray } = carrier;
  const line = measure(road.nodes.map(node => site.scene.nodes[node]));
  const flow = dot(unit(carrier.a, carrier.b), ray) >= 0 ? 1 : -1;
  const ordered = contacts.map(contact => {
    const heading = contact.host.feeder.line.ray;
    const foot = add(contact.point, { x: heading.y, y: -heading.x }, offset);
    return { pose: { ...contact.point, angle: angle(heading), curvature: 0 },
      station: nearestOnPoints(line.points, foot).distance, host: contact.host };
  }).sort((a, b) => flow * (a.station - b.station));
  const fit = (a, b) => collectorTransition(a, b, design);
  const merge = (anchor, before) => {
    const limit = design.maximumTransitionLength * 4;
    const minimum = Math.min(limit * .85,
      Math.max(106, Math.cbrt(32 * Math.abs(offset) / design.maximumCurvatureRate) + 24));
    for (const factor of [1, 1.35, 1.7, .9, 1.14, 1.5, 2.1]) {
      const length = minimum * factor;
      const station = anchor.station + length * flow * (before ? -1 : 1);
      if (station <= 0 || station >= line.length) continue;
      const q = atDistance(line, station);
      const pose = { x: q.x, y: q.y, angle: Math.atan2(q.uy * flow, q.ux * flow), curvature: 0 };
      const pieces = before ? fit(pose, anchor.pose) : fit(anchor.pose, pose);
      if (!pieces?.length) continue;
      // A neighbouring bend may put the taper back across the motorway
      // before its tangent contact. Try a different station on the carrier.
      const path = finishRamp({}, { pieces, controls: [] }, { x: 0, y: 0 }, {}, {}).points;
      if (interchangeCrossings(path, line.points).some(point => distance(point, pose) > 2)) continue;
      return { pieces, host: { road, a: line.points[q.index], b: line.points[q.index + 1] } };
    }
    return null;
  };
  const pieces = [];
  for (let i = 1; i < ordered.length; i++) {
    const part = fit(ordered[i - 1].pose, ordered[i].pose);
    if (!part) return null;
    pieces.push(...part);
  }
  const outgoing = exit ? merge(ordered[0], true) : null;
  const incoming = entrance ? merge(ordered.at(-1), false) : null;
  if (exit && !outgoing || entrance && !incoming) return null;
  const complete = [...(outgoing?.pieces || []), ...pieces, ...(incoming?.pieces || [])];
  if (!complete.length) return null;
  const route = finishRamp({ id, collector: true, motorwayEnds: [exit, entrance] },
    { pieces: complete, controls: [] }, { x: 0, y: 0 },
    outgoing?.host || ordered[0].host, incoming?.host || ordered.at(-1).host);
  if (selfIntersects(route.points)) return null;
  if (interchangeCrossings(route.points, line.points).some(point =>
    !(exit && distance(point, route.points[0]) < 2) &&
    !(entrance && distance(point, route.points.at(-1)) < 2))) return null;
  for (const { pose, host } of ordered) {
    const tangent = direction(pose.angle);
    Object.assign(host, { a: add(pose, tangent, -2), b: add(pose, tangent, 2), collectorId: id });
  }
  return route;
}

// A stack passes through the core on separate decks. Locate each middle
// circle by the setback of its apex on the bisector, measured from the
// actual intersection. The normal distance from a tangent to that centre
// is (R + r) cos(a) - r - straight sin(a), before spiral corrections.
function approachAngle(radius, flank, straight, normal, inside) {
  // On the side occupied by a loop, stay on the median side of the
  // collector until tangent contact. This is a compound, not reverse, bend.
  if (inside) {
    const extra = Math.max(4, normal - radius);
    return -Math.acos(1 - Math.min(.095, extra / Math.max(1, flank - radius)));
  }
  const base = radius + flank;
  const ratio = (normal + flank) / Math.hypot(base, straight);
  return Math.max(1.5 * RAD, Math.acos(Math.max(-1, Math.min(1, ratio))) - Math.atan2(straight, base));
}

function collectorOffset(site, movement) {
  const offset = (arm, incoming) => {
    const edge = segments(site, arm, incoming, 1, 0)[0];
    if (!edge) return 0;
    const line = collectorSegment(site, edge);
    return site.traffic * cross(line.ray, sub(line.a, site.center));
  };
  return (offset(movement.from, true) + offset(movement.to, false)) / 2;
}

function coreApproach(site, movement, preset, loop) {
  const { from, to, profile } = movement;
  const a = site.arms[from], b = site.arms[to];
  const sine = Math.sqrt((1 - dot(a, b)) / 2);
  const size = preset.size;
  const offset = collectorOffset(site, movement);
  const insideLead = loop?.to === (from + 2) % 4;
  const insideTail = loop?.from === (to + 2) % 4;
  const setback = .145 * size;
  const minimum = (offset + sine * setback + (insideLead || insideTail ? 0 : 5)) / (1 - sine);
  const radius = Math.max(minimum, (.31 + .49 * sine) * size);
  const leadRatio = insideLead ? radius / size + 2.5 : 2.18;
  const tailRatio = insideTail ? radius / size + 2.5 : 2.18;
  const normal = offset + sine * (radius + setback);
  const leadAngle = approachAngle(radius, size * leadRatio, profile === 'stack' ? size * .87 : 0, normal, insideLead);
  const tailAngle = approachAngle(radius, size * tailRatio, 0, normal, insideTail);
  return { coreCoefficient: radius / size, setbackRatio: setback / size, leadAngle, tailAngle,
    insideLead, insideTail, leadRatio, tailRatio };
}

function centerOnApproaches(site, movement, dimensions, a, b, turn) {
  const core = dimensions.length - 2;
  const radius = dimensions[core] * movement.coreCoefficient;
  const bisector = unit({ x: 0, y: 0 }, add(site.arms[movement.from], site.arms[movement.to]));
  const center = add(site.center, bisector, radius + dimensions[core] * movement.setbackRatio);
  const normal = edge => Math.sign(turn) * cross(edge.ray, sub(center, edge.a));
  const leadAngle = approachAngle(radius, movement.leadRatio * dimensions[0], core > 1 ? .87 * dimensions[1] : 0,
    normal(a), movement.insideLead);
  const tailAngle = approachAngle(radius, movement.tailRatio * dimensions.at(-1), 0, normal(b), movement.insideTail);
  return components({ ...movement, leadAngle, tailAngle }, turn);
}

// Work backwards from the desired centre, using each actual tangent and
// the length of the intervening straight. This also works when one arm
// turns through only a few degrees and the other right through the core.
function turbineAtCenter(movement, dimensions, a, b, turn, placement) {
  const parts = components(movement, turn);
  const sign = Math.sign(turn);
  const normal = edge => sign * cross(edge.ray, sub(placement.target, edge.a));
  const [entry, radius, straight, exit] = parts.map((p, i) => p.coefficient * dimensions[i]);
  const lead = approachAngle(radius, entry, placement[2] ? straight : 0, normal(a));
  const tail = approachAngle(radius, exit, placement[2] ? 0 : straight, normal(b));
  return placedComponents(movement, turn, [lead / Math.abs(parts[0].turn),
    tail / Math.abs(parts[3].turn), placement[2]]);
}

// The outer bypass on Kunlun Bridge turns *away* from the inside of the
// junction in the middle. It follows a larger circle about the loop centre.
// For an entry of radius R and a reverse arc H, the centre is at normal
// distance R - (R+H)cos(theta) from the road. Invert both normal distances
// with the actual spirals included, keeping the total deflection exact.
function wrapLoop(movement, dimensions, design, a, b, turn) {
  const parts = components(movement, turn);
  const hand = Math.sign(turn);
  const middle = movement.tangent ? 2 : 1;
  const radius = dimensions[middle] * parts[middle].coefficient;
  const center = movement.tangent
    ? add(movement.loopCenter, movement.outward, movement.loopRadius + radius + movement.margin)
    : movement.loopCenter;
  const normal = edge => hand * cross(edge.ray, sub(center, edge.a));
  const target = [normal(a), normal(b)];
  const low = [0, 0], high = [1, 1];
  const sweep = Math.abs(turn), end = 2 * middle;
  for (let iteration = 0; iteration < 20; iteration++) {
    for (const side of [0, 1]) {
      const fraction = (low[side] + high[side]) / 2;
      parts[end * side].turn = movement.tangent ? turn * .48 * fraction
        : hand * (sweep * .5 + .025 + fraction * (Math.PI - .5 * sweep - .08));
    }
    parts[middle].turn = turn - parts[0].turn - parts[end].turn;
    const draft = layout({ x: 0, y: 0, angle: angle(a.ray) }, parts, dimensions, design);
    const c = draft.controls[middle].center;
    const offsets = [hand * cross(a.ray, c), hand * cross(b.ray, sub(c, draft.end))];
    for (let side = 0; side < 2; side++)
      (offsets[side] < target[side] ? low : high)[side] = (low[side] + high[side]) / 2;
  }
  return parts;
}

function fitRamp(site, movement, dimensions, design, useTaper = true, shared = false, keepStemTaper = false,
  { placement = null } = {}) {
  if (movement.diamond) return fitDiamond(site, movement, dimensions, design);
  const loop = ['loop', 'trumpet-loop'].includes(movement.profile);
  const startSide = loop && !(movement.lead && movement.atStart) ? -1 : 1;
  const endSide = loop && !(movement.lead && !movement.atStart) ? -1 : 1;
  const fromArm = site.arms[movement.from], toArm = site.arms[movement.to];
  const shift = road => Math.max(1.65, Math.min(3.25, (Number(road.style?.widthM) || 8) * .26));
  const tapers = (a, b) => useTaper ? [
    movement.from === movement.stem && movement.splitStem ? site.traffic * 4.5 :
      !keepStemTaper && movement.from === movement.stem ? 0 : site.traffic * shift(a),
    movement.to === movement.stem && movement.splitStem ? -site.traffic * 4.5 :
      !keepStemTaper && movement.to === movement.stem ? 0 : -site.traffic * shift(b),
  ] : [];
  const arrive = angle(fromArm) + Math.PI;
  const partsFor = turn => movement.profile === 'fork-left'
    ? components(movement, turn, undefined, dimensions) : placedComponents(movement, turn, placement);
  const nominalParts = partsFor(wrap(angle(toArm) - arrive));
  if (!nominalParts) return null;
  const nominal = layout({ x: 0, y: 0, angle: arrive }, nominalParts, dimensions, design,
    tapers(site.shafts[movement.from % 2], site.shafts[movement.to % 2]));
  const divisor = cross(fromArm, toArm);
  const startStation = -cross(nominal.end, toArm) / divisor * startSide;
  const endStation = cross(fromArm, nominal.end) / divisor * endSide;
  const starts = segments(site, movement.from, true, startSide, Math.max(0, startStation));
  const ends = segments(site, movement.to, false, endSide, Math.max(0, endStation));
  const shifted = side => shared ? collectorSegment(site, side) : side;
  const singleArc = nominalParts.length === 1 && nominalParts[0].kind === 'curve';
  const expectedCenter = singleArc ? add(add(site.center, fromArm, startStation * startSide),
    nominal.controls[0].center) : null;
  let best = null, bestScore = Infinity;
  for (const a of starts.map(shifted)) for (const b of ends.map(shifted)) {
    const divisor = cross(a.ray, b.ray);
    if (Math.abs(divisor) < .16) continue;
    const turn = wrap(angle(b.ray) - angle(a.ray));
    const definitions = movement.loopCenter ? wrapLoop(movement, dimensions, design, a, b, turn)
      : placement?.target ? turbineAtCenter(movement, dimensions, a, b, turn, placement)
      : !placement && movement.setbackRatio
      ? centerOnApproaches(site, movement, dimensions, a, b, turn) : partsFor(turn);
    if (!definitions) continue;
    let draft = layout({ x: 0, y: 0, angle: angle(a.ray) }, definitions, dimensions, design, tapers(a.road, b.road));
    let start = add(a.a, a.ray, cross(sub(sub(b.a, a.a), draft.end), b.ray) / divisor);
    let end = add(start, draft.end);
    if (movement.profile.startsWith('trumpet-') || movement.profile === 'fork-left') {
      // A skew crossing may need more tangent on the bridge than the
      // stem has left. Extend the ramp back to a real contact on the stem.
      const first = movement.atStart, ray = first ? a.ray : b.ray;
      const forward = site.arms[movement.stem];
      const station = dot(sub(first ? start : end, site.center), forward);
      // On a single bidirectional stem the two ramps need to separate
      // before crossing the mainline. Keep the taper on the stem side.
      const length = ((movement.bridgeLead ?? 36) - station) / Math.abs(dot(ray, forward));
      if (length > EPSILON && movement.splitStem) {
        draft = layout({ x: 0, y: 0, angle: angle(a.ray) }, definitions, dimensions, design,
          tapers(a.road, b.road), 0, first ? [length, 0] : [0, length]);
        if (first) start = add(start, ray, -length);
        else end = add(end, ray, length);
      } else if (length > EPSILON) {
        const point = first ? draft.pieces[0].start : draft.end;
        const delta = first ? -length : length;
        const extended = { ...point, ...add(point, ray, delta) };
        if (first) draft.pieces.unshift({ start: extended, end: point, length });
        else draft.pieces.push({ start: point, end: extended, length });
        if (first) start = add(start, ray, delta);
        else end = add(end, ray, delta);
      }
    }
    if (!onSegment(a.a, a.b, start) || !onSegment(b.a, b.b, end)) continue;
    if (dot(sub(start, site.center), site.arms[movement.from]) * startSide < -EPSILON ||
        dot(sub(end, site.center), site.arms[movement.to]) * endSide < -EPSILON) continue;
    const ramp = finishRamp(movement, draft, sub(start, draft.pieces[0].start), a, b);
    if (selfIntersects(ramp.points)) continue;
    if (!singleArc || starts.length === 1 && ends.length === 1) return ramp;
    const center = ramp.controls[0].center;
    const quadrant = sub(center, site.center);
    const from = cross(quadrant, toArm) / cross(fromArm, toArm) * startSide;
    const to = cross(fromArm, quadrant) / cross(fromArm, toArm) * endSide;
    // Curved carriers can expose several different pairs of tangents. Their
    // circles have the same radius. Prefer the centre in the intended bay.
    const score = distance(center, expectedCenter) + 4 * (Math.max(0, -from) + Math.max(0, -to));
    if (score < bestScore) {
      best = ramp;
      bestScore = score;
    }
  }
  return best;
}

const positionProfiles = new Set(['adjacent-flyover', 'opposed-flyover', 'flyover', 'tee-flyover', 'turbine', 'stack']);
const angularPlacements = [
  [.72, 1], [1.27, 1], [1, .72], [1, 1.27], [.72, .72], [1.27, 1.27],
  [.60, 1.22], [1.22, .60], [.60, .83], [.83, .60], [1.40, .85], [.85, 1.40],
];

function fitInitialRamp(site, movement, dimensions, design, useTaper, shared = false) {
  const fit = fitRamp(site, movement, dimensions, design, useTaper, shared);
  if (fit || !positionProfiles.has(movement.profile)) return fit;
  for (const placement of angularPlacements) {
    const alternative = fitRamp(site, movement, dimensions, design, useTaper, shared, false, { placement });
    if (alternative) return alternative;
  }
  return null;
}

function placementGeometry(route) {
  const step = Math.max(1, Math.floor((route.points.length - 1) / 58));
  const points = route.points.filter((_, index) => index % step === 0 || index === route.points.length - 1);
  const ends = [points[0], points.at(-1)];
  const sections = points.slice(1).map((end, index) => {
    const start = points[index], vector = sub(end, start), length = distance(start, end);
    return { start, end, shift: vector, length, tangent: direction(angle(vector)) };
  });
  return { route, points, sections, ends };
}

function parallelClearance(candidate, neighbor) {
  const limit = 10, limitSquared = limit * limit;
  let cost = 0;
  for (const { start, end, length, tangent } of candidate.sections) {
    const point = add(start, sub(end, start), .5);
    if ([...candidate.ends, ...neighbor.ends].some(q => distance(q, point) < 26)) continue;
    let nearest = limitSquared;
    for (const other of neighbor.sections) {
      if (Math.abs(dot(tangent, other.tangent)) < .9 || !other.length) continue;
      if (point.x < Math.min(other.start.x, other.end.x) - limit ||
          point.x > Math.max(other.start.x, other.end.x) + limit ||
          point.y < Math.min(other.start.y, other.end.y) - limit ||
          point.y > Math.max(other.start.y, other.end.y) + limit) continue;
      const fraction = Math.max(0, Math.min(1, dot(sub(point, other.start), other.shift) / (other.length ** 2)));
      const offset = sub(point, add(other.start, other.shift, fraction));
      nearest = Math.min(nearest, dot(offset, offset));
    }
    cost += length * (1 - Math.sqrt(nearest) / limit) ** 2;
  }
  return cost;
}

function placementCrossings(candidate, neighbor) {
  const joins = candidate.route.hosts.some(host => host.rampId === neighbor.route.id) ||
    neighbor.route.hosts.some(host => host.rampId === candidate.route.id);
  // Chords sampled independently on either side of a tangent join can
  // intersect even when their curves only touch at the shared endpoint.
  // Even a very short weave can be lost when testing the decimated line.
  // Reuse segment bounds across the many pairings in this placement pass.
  const first = candidate.bounds ??= crossingSegments(candidate.route.points);
  const second = neighbor.bounds ??= crossingSegments(neighbor.route.points);
  const intersections = segmentCrossings(first, second, true);
  return intersections.filter(point => [...candidate.ends, ...neighbor.ends]
    .every(end => distance(end, point) >= (joins ? 7 : 4)));
}

// Count crossings per pair of continuous movements. Opposing bridges can
// pass on either side of the core. Along a common slip road a second
// crossing is useful only when a real junction separates the two spans.
function spansCore(site, a, b, [first, last]) {
  const radius = Math.min(a.controls[1].value, b.controls[1].value);
  return distance(first, last) >= .48 * radius &&
    dot(sub(first, site.center), sub(last, site.center)) < 0;
}

function conflictingRamps(site, ramps) {
  const paths = ramps.map(placementGeometry);
  for (const [i, a] of paths.entries()) for (const b of paths.slice(i + 1)) {
    const hits = placementCrossings(a, b);
    if (!hits.length) continue;
    const pair = [a.route, b.route];
    if (pair.some(route => ['loop', 'trumpet-loop'].includes(route.profile))) return true;
    if (hits.length < 2) continue;
    if (hits.length > 2) return true;
    if (a.route.profile === b.route.profile && ['opposed-flyover', 'turbine'].includes(a.route.profile) &&
        Math.abs(a.route.from - b.route.from) === 2 && spansCore(site, a.route, b.route, hits)) continue;
    const parent = pair.find(r => r.commonArrival);
    if (parent) {
      const stations = hits.map(p => nearestOnPoints(parent.points, p).distance);
      const between = ramps.some(route => !pair.includes(route) && route.hosts.some((host, end) => {
        if (host.rampId !== parent.id) return false;
        const s = nearestOnPoints(parent.points, route.points.at(end ? -1 : 0)).distance;
        return s > Math.min(...stations) && s < Math.max(...stations);
      }));
      if (between) continue;
    }
    return true;
  }
  return false;
}

function placementConflicts(candidate, neighbors, knownCrossings) {
  const { route, points } = candidate;
  let cost = 0, protectedCrossings = 0;
  for (const other of neighbors) {
    const protectedRamp = ['loop', 'trumpet-loop', 'outer', 'system-outer'].includes(other.route.profile);
    const hits = knownCrossings ?? placementCrossings(candidate, other);
    for (const point of hits) {
      const skew = point.skew;
      // A crossing between two flyovers is part of several layouts. An
      // intersection with an enclosing ramp, or a shallow weave, costs more.
      if (protectedRamp) protectedCrossings += other.route.profile === 'loop' ? 3 : 1;
      cost += 5 + 5 / Math.max(.14, skew);
    }
    cost += parallelClearance(candidate, other) * 1.8;
    if (!['adjacent-flyover', 'opposed-flyover'].includes(route.profile) || other.route.profile !== 'loop') continue;
    const ring = other.route.controls[0];
    if (!ring.center) continue;
    const clearance = ring.value + 8 - Math.min(...points.map(point => distance(point, ring.center)));
    // An open loop can still have an approach crossing through the land that
    // it encloses. Use its actual circle centre and radius to reserve it.
    cost += Math.max(0, clearance) * .65;
  }
  return { cost, protectedCrossings };
}

function comparePlacements(a, b) {
  return a.protectedCrossings - b.protectedCrossings || a.cost - b.cost;
}

function rampPlacementOptions(site, route, requests, design, shared) {
  const { movement, dimensions } = requests.get(route.id);
  const baselineLength = route.pieces.reduce((sum, piece) => sum + piece.length, 0);
  const baselineCenter = route.controls.filter(c => c.center)[1].center;
  const baselineWarnings = route.controls.filter(c => c.shortened).length;
  return placement => {
    const candidate = fitRamp(site, movement, dimensions, design, !shared, shared, false, { placement });
    if (!candidate) return null;
    const length = candidate.pieces.reduce((sum, piece) => sum + piece.length, 0);
    if (!placement.target && length > baselineLength * (route.profile === 'opposed-flyover' ? 1.45 : 1.27)) return null;
    const shift = distance(baselineCenter, candidate.controls.filter(c => c.center)[1].center);
    const penalty = Math.max(0, length - baselineLength) * .08 + shift * .035 +
      8 * placement.slice(0, 2).reduce((sum, factor) => sum + Math.abs(factor - 1), 0) +
      (placement[2] ? 5 : 0) +
      8 * Math.max(0, candidate.controls.filter(c => c.shortened).length - baselineWarnings);
    return { geometry: placementGeometry(candidate), penalty };
  };
}

function branchedFlyovers(site, { movement, dimensions }, enclosing, receiving, original, design, fixed) {
  const opposite = movement.profile === 'opposed-flyover';
  const pieces = enclosing.pieces;
  const length = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const exit = site.arms[movement.to], approach = site.arms[movement.from];
  const turnSide = Math.sign(wrap(angle(exit) - angle(approach) - Math.PI));
  const expectedStation = 2.2 * dimensions[1];
  const endStation = original ? Math.min(dot(sub(original.points.at(-1), site.center), exit), expectedStation) : expectedStation;
  const arrivals = opposite ? [] : segments(site, movement.to, false, 1, endStation).slice(0, 8).flatMap(host => {
    const to = collectorSegment(site, host);
    return [.5, .18, .82].map(fraction => ({ to, point: add(to.a, sub(to.b, to.a), fraction) }));
  });
  const options = [];
  if (length < 100) return options;
  const armOfLoop = arm => (arm + 2) % 4;
  const loop = fixed.find(({ route }) => route.profile === 'loop' &&
    [armOfLoop(route.from), armOfLoop(route.to)].includes(enclosing.from) &&
    [armOfLoop(route.from), armOfLoop(route.to)].includes(enclosing.to));
  const closest = loop && nearestOnPoints(enclosing.points, loop.route.controls[0].center);
  // The branch goes around the outside of the facing loop. Splitting from
  // the upstream part of the outer ramp sends it through the second loop.
  const earliest = opposite ? .08 : closest
    ? Math.min(.75, Math.max(.14, closest.fraction - loop.route.controls[0].value * .17 / length)) : .14;
  const preferred = opposite ? .43 : Math.max(.47, Math.min(.76, earliest + .03));
  const receivingLength = receiving?.pieces.reduce((sum, piece) => sum + piece.length, 0) || 0;
  const landings = receivingLength >= 100
    ? (opposite ? [.56, .67, .77, .87, .44] : [.56, .70, .84, .42]).map(station => ({ station })).concat(arrivals)
    : arrivals;

  for (const landing of landings) {
    const merging = landing.station != null;
    let admitted = 0;
    for (const tail of merging ? [.42, -.24, -.7, .88, 1.35] : [.76, 1.28, .40]) {
      const trial = (station, lead, exitTurn, finalStation) => {
        if (station < earliest || station > .86 || lead < (opposite ? -2.6 : -1.1) || lead > 2.3 ||
            exitTurn < (merging ? -1.4 : .12) || exitTurn > 2.1) return null;
        let { point: target, to } = landing;
        if (finalStation != null) {
          if (finalStation < .25 || finalStation > .93) return null;
          target = rampPoseAt(receiving.pieces, receivingLength * finalStation);
          const ray = direction(target.angle);
          to = { a: add(target, ray, -2), b: add(target, ray, 2),
            road: receiving.toRoad, ray, rampId: receiving.id };
        }
        if (dot(sub(target, site.center), exit) < 0) return null;
        const start = rampPoseAt(pieces, length * station), heading = start.angle;
        let turn = wrap(angle(to.ray) - heading);
        if (turnSide * turn < 0 && Math.abs(turn) > Math.PI * .72) turn += turnSide * 2 * Math.PI;
        const parts = components(movement, turn);
        // The branch leaves an already-curving approach. At opposite loops
        // it starts before the right turn; at adjacent loops it starts after it.
        parts[0].turn = turnSide * (Math.abs(lead) < .015 ? .015 : lead) * (opposite ? -28 : 19) * RAD;
        parts[2].turn *= Math.abs(exitTurn) < .015 ? .015 : exitTurn;
        parts[1].turn = turn - parts[0].turn - parts[2].turn;
        if (turnSide * parts[1].turn < .08 || Math.abs(parts[1].turn) > 1.48 * Math.PI) return null;
        const draft = layout({ x: 0, y: 0, angle: heading, curvature: start.curvature },
          parts, dimensions, design, [], target.curvature);
        return { start, draft, end: add(start, draft.end), target, to };
      };
      const seeds = opposite ? [preferred, .53, .35] :
        [preferred, Math.max(.31, earliest + .012), Math.max(.64, earliest + .055)];
      for (const seed of seeds) {
        const initial = [seed, opposite ? -1.35 : .6, tail];
        if (landing.station != null) initial.push(landing.station);
        const fit = fitBranchContact(trial, initial);
        if (!fit) continue;
        const { start, draft, station, lead, exitTurn, to } = fit;
        const ray = direction(start.angle);
        const from = { a: add(start, ray, -2), b: add(start, ray, 2),
          road: enclosing.fromRoad, ray, rampId: enclosing.id };
        const candidate = finishRamp(movement, draft, start, from, to);
        if (selfIntersects(candidate.points) || interchangeCrossings(candidate.points, enclosing.points)
            .some(point => distance(point, start) > 7)) continue;
        if (to.rampId && interchangeCrossings(candidate.points, receiving.points)
            .some(point => distance(point, candidate.points.at(-1)) > 7)) continue;
        if (options.some(({ geometry }) => distance(geometry.ends[0], start) < 3 &&
            distance(geometry.ends[1], candidate.points.at(-1)) < 3 &&
            distance(geometry.route.controls[1].center, candidate.controls[1].center) < 3)) continue;
        const penalty = Math.abs(station - preferred) * 28 + Math.abs(lead - (opposite ? -1.2 : .65)) * 7 +
          Math.abs(exitTurn - (merging ? .35 : 1)) * 5;
        const geometry = placementGeometry(candidate);
        const score = placementConflicts(geometry, fixed);
        options.push({ geometry, penalty, merging, cost: score.cost + penalty,
          protectedCrossings: score.protectedCrossings });
        if (++admitted >= 2) break;
      }
      if (admitted >= 2) break;
    }
  }
  options.sort(comparePlacements);
  return [...options.filter(option => option.merging).slice(0, opposite ? 12 : 6),
    ...options.filter(option => !option.merging).slice(0, 8)];
}

function rampPoseAt(pieces, station) {
  for (const piece of pieces) {
    if (station <= piece.length) {
      const curvature = piece.start.curvature + (piece.end.curvature - piece.start.curvature) * station / piece.length;
      return station > EPSILON
        ? { ...eulerEnd(piece.start, station, piece.start.curvature, curvature), curvature }
        : piece.start;
    }
    station -= piece.length;
  }
  return pieces.at(-1).end;
}

// Independent chords on two tangent curves can cross within the first
// sample and create a tiny false overpass. Retain the contact and sample
// both alignments at equal distances from it, in the direction they share.
function sampleBranchContact(parent, branch, end, point, contacts) {
  const indices = [parent.points.findIndex(q => distance(q, point) < EPSILON),
    end ? branch.points.length - 1 : 0];
  if (indices[0] < 0) return;
  const step = end ? -1 : 1;
  const paths = [parent, branch];
  const runs = paths.map(({ points }, i) => {
    let next = indices[i];
    while (points[next + step] && distance(points[next + step], point) < 12) {
      next += step;
      if (contacts.has(points[next])) return indices[i];
    }
    return next;
  });
  const stations = paths.map(({ points, pieces }, i) => {
    let station = measure(points).stations[indices[i]];
    for (let pass = 0; pass < 2; pass++) {
      const pose = rampPoseAt(pieces, station);
      station += dot(sub(point, pose), direction(pose.angle));
    }
    return station;
  });
  paths.forEach((route, i) => {
    const { pieces, points } = route;
    const count = Math.abs(indices[i] - runs[i]);
    if (!count || !points[runs[i] + step]) return;
    const samples = [2, 4, 6, 8, 10].map(t => rampPoseAt(pieces, stations[i] + step * t));
    const first = end ? runs[i] : indices[i] + 1;
    route.points = [...points.slice(0, first), ...(end ? samples.reverse() : samples), ...points.slice(first + count)];
  });
}

function fitBranchContact(trial, variables) {
  const step = .0001;
  const weights = [.22, .62, .65, .24].slice(0, variables.length);
  const mismatch = fit => sub(fit.end, fit.target);
  const offset = (index, amount) => variables.map((value, i) => i === index ? value + amount : value);
  let current = trial(...variables);
  for (let i = 0; current && i < 14; i++) {
    const residual = mismatch(current), error = Math.hypot(residual.x, residual.y);
    if (error < .0001) {
      const [station, lead, exitTurn] = variables;
      return { ...current, station, lead, exitTurn };
    }
    const derivatives = weights.map((weight, index) => {
      const forward = trial(...offset(index, step));
      const backward = forward ? null : trial(...offset(index, -step));
      if (!forward && !backward) return { x: 0, y: 0 };
      const slope = forward ? sub(mismatch(forward), residual) : sub(residual, mismatch(backward));
      return add({ x: 0, y: 0 }, slope, weight / step);
    });
    // Three variables move the two endpoint coordinates. Take the smallest
    // weighted change, allowing the two arc angles to share the correction.
    const xx = derivatives.reduce((sum, d) => sum + d.x * d.x, .0001);
    const xy = derivatives.reduce((sum, d) => sum + d.x * d.y, 0);
    const yy = derivatives.reduce((sum, d) => sum + d.y * d.y, .0001);
    const determinant = xx * yy - xy * xy;
    const response = { x: (xy * residual.y - yy * residual.x) / determinant,
      y: (xy * residual.x - xx * residual.y) / determinant };
    const shift = derivatives.map((slope, index) => dot(slope, response) * weights[index]);
    let improved = false;
    for (const fraction of [1, .5, .25, .125]) {
      const nextVariables = variables.map((value, index) => value + shift[index] * fraction);
      const next = trial(...nextVariables);
      if (!next || distance(next.target, next.end) >= error) continue;
      current = next;
      variables = nextVariables;
      improved = true;
      break;
    }
    if (!improved) return null;
  }
  return null;
}

function opposedFlyoverCrossings(site, route) {
  const radius = route.controls[1].value;
  let cost = 0;
  for (const arm of [route.from, route.to]) {
    const outward = site.arms[arm];
    const axis = [add(site.center, outward, -site.legs[(arm + 2) % 4]),
      add(site.center, outward, site.legs[arm])];
    const crossings = interchangeCrossings(route.points, axis);
    if (crossings.length !== 1) return null;
    const setback = dot(sub(site.center, crossings[0]), outward);
    if (setback < radius * .24) return null;
    cost += Math.abs(setback - radius * .85) * .45 + Math.max(0, radius * .66 - setback) * 1.8;
  }
  return cost;
}

function approachArcCenter(fit, target, placement) {
  const at = values => {
    const candidate = fit(values);
    if (!candidate) return null;
    const center = candidate.geometry.route.controls[1].center;
    return { candidate, center, placement: values, error: distance(center, target) };
  };
  const candidates = [];
  let current = at(placement);
  for (let i = 0; current && i < 6; i++) {
    candidates.push(current.candidate);
    if (current.error < 6) break;
    const [entry, exit] = placement, step = .025;
    const a = at([entry + step, exit]), b = at([entry, exit + step]);
    if (!a || !b) break;
    const dx = sub(a.center, current.center), dy = sub(b.center, current.center);
    const det = cross(dx, dy);
    if (Math.abs(det) < .001) break;
    const movement = sub(target, current.center);
    const shift = [step * cross(movement, dy) / det, step * cross(dx, movement) / det];
    let next;
    for (const fraction of [1, .5, .25]) {
      const values = placement.map((factor, index) => Math.max(.4, Math.min(2.6, factor + shift[index] * fraction)));
      const trial = at(values);
      if (!trial || trial.error + .5 >= current.error) continue;
      next = trial;
      break;
    }
    if (!next) break;
    current = next;
    placement = next.placement;
  }
  return candidates;
}

function opposedCenterOptions(site, route, fixedRoutes, fit) {
  const entry = site.arms[route.from], exit = site.arms[route.to], radius = route.controls[1].value;
  const target = add(add(site.center, entry, radius * .12), exit, radius * .20);
  const ring = fixedRoutes.find(other => other.profile === 'loop' && other.to === route.from)?.controls[0];
  const targets = [target];
  if (ring?.center) {
    // To clear the loop on the outside, the flyover's circle centre must
    // be within R-r-clearance of the loop's centre.
    const offset = sub(target, ring.center);
    const reach = Math.max(0, radius - ring.value - 18);
    const heading = angle(offset);
    for (const bias of [0, .20, -.20])
      targets.push(add(ring.center, direction(heading + bias), Math.min(reach, Math.hypot(offset.x, offset.y))));
  }
  return targets.flatMap(center => approachArcCenter(fit, center, [1.24, 1.36]));
}

function opposedCrossingCost(first, second, fixedRoutes) {
  const crossings = placementCrossings(first, second);
  if (crossings.length !== 2) return null;
  for (const [departing, arriving] of [[first, second], [second, first]]) {
    const id = departing.route.hosts[0].rampId;
    if (!id || id !== arriving.route.hosts[1].rampId) continue;
    const carrier = fixedRoutes.find(route => route.id === id);
    const split = departing.split ??= nearestOnPoints(carrier.points, departing.ends[0]).distance;
    const merge = arriving.merge ??= nearestOnPoints(carrier.points, arriving.ends[1]).distance;
    // Merging before the split creates a movement back onto the wrong arm.
    if (merge <= split) return null;
  }
  const lead = Math.min(first.route.controls[1].value, second.route.controls[1].value) * .5;
  return crossings.reduce((sum, point) => {
    const separation = Math.min(...[...first.ends, ...second.ends].map(end => distance(end, point)));
    // At a grazing crossing even a narrow deck extends a long way
    // toward the fork. Reserve a run-in beyond the edge of that deck.
    const a = nearestOnPoints(first.points, point), b = nearestOnPoints(second.points, point);
    const sine = Math.abs(a.ux * b.uy - a.uy * b.ux);
    const run = 60 + 9 / Math.max(.16, sine);
    return sum + Math.max(0, lead - separation) * 1.7 + Math.max(0, run - separation) * 15;
  }, 0);
}

// A contact sliding along a circular carrier rotates the whole approach
// (including its spirals) about the carrier centre. The middle centre must
// therefore lie on BOTH of these circles. Intersect them before picking
// a side, rather than nudging control points until two samples coincide.
function circularBranchContacts(departure, arrival, movement, dimensions, design, hand, trial) {
  const support = parent => {
    let station = 0;
    for (const piece of parent.pieces) {
      const k = piece.start.curvature;
      if (k && k === piece.end.curvature) {
        const center = add(piece.start, direction(piece.start.angle + Math.PI / 2), 1 / k);
        const total = parent.pieces.reduce((sum, p) => sum + p.length, 0);
        return { center, k, piece, total, station };
      }
      station += piece.length;
    }
    return null;
  };
  const from = support(departure), to = support(arrival);
  if (!from || !to) return [];
  const d = distance(from.center, to.center);
  if (d < EPSILON) return [];
  const axis = unit(from.center, to.center);
  const station = (carrier, vector, center) => {
    const { piece, k } = carrier;
    const delta = wrap(angle(sub(center, carrier.center)) - angle(vector) - piece.start.angle) / k;
    return delta < 0 || delta > piece.length ? null : (carrier.station + delta) / carrier.total;
  };
  const contacts = [];
  // A counterbend can only depart to the inside if it is gentler
  // than its supporting right turn.
  const parts = components(movement, hand * Math.PI);
  const turns = (end, parent) => {
    const degrees = [6, 16, 28, 41, 55, 70, 84];
    if (movement.profile === 'opposed-flyover') degrees.unshift(2);
    if (dimensions[end] * parts[end].coefficient > Math.abs(1 / parent.k)) degrees.push(-8, -20, -35);
    return degrees.map(v => v * RAD * hand);
  };
  const leads = turns(0, from), tails = turns(2, to);
  for (const lead of leads) for (const tail of tails) {
    parts[0].turn = lead;
    parts[1].turn = hand * Math.PI;
    parts[2].turn = tail;
    const draft = layout({ x: 0, y: 0, angle: 0, curvature: from.k }, parts, dimensions, design, [], to.k);
    const center = draft.controls[1].center;
    const u = { x: center.x, y: center.y - 1 / from.k };
    const back = sub(center, draft.end), ray = direction(draft.end.angle);
    const v = { x: dot(back, ray), y: cross(ray, back) - 1 / to.k };
    const u2 = dot(u, u), v2 = dot(v, v);
    const along = (u2 - v2 + d * d) / (2 * d);
    const height2 = u2 - along * along;
    if (height2 < 0) continue;
    const root = add(from.center, axis, along);
    for (const side of [-1, 1]) {
      const point = add(root, { x: -axis.y, y: axis.x }, side * Math.sqrt(height2));
      const s = station(from, u, point), t = station(to, v, point);
      if (s == null || t == null) continue;
      const fit = trial(s, lead * hand * 2, tail * hand * 2, t);
      if (fit && distance(fit.end, fit.target) < .0001) contacts.push({ ...fit, station: s });
    }
  }
  return contacts;
}

// Semi-directional ramps in two- and three-loop junctions split from a
// right turn and merge into another. Their contact stations and the two
// flanking sweeps determine the centre of the middle arc at fixed radius.
function nestedBranches(site, { movement, dimensions }, fixed, design) {
  const inner = movement.outsideLoopLead;
  const three = movement.profile === 'three-flyover';
  const carrier = predicate => fixed.find(({ route }) => route.profile === 'system-outer' && predicate(route))?.route;
  const departure = carrier(route => route.from === movement.from);
  const arrival = carrier(route => route.to === movement.to);
  if (!departure || !arrival) return [];
  const length = route => route.pieces.reduce((sum, piece) => sum + piece.length, 0);
  const startLength = length(departure), endLength = length(arrival);
  const hand = -site.traffic;
  const trial = (s, lead, tail, t) => {
    if (s < .04 || s > .85 || t < .18 || t > .97 || Math.abs(lead) > 3 || Math.abs(tail) > 3) return null;
    const start = rampPoseAt(departure.pieces, startLength * s);
    const target = rampPoseAt(arrival.pieces, endLength * t);
    let turn = wrap(target.angle - start.angle);
    if (turn * hand < 0) turn += hand * 2 * Math.PI;
    const parts = components(movement, turn);
    parts[0].turn = hand * lead * .5;
    parts[2].turn = hand * tail * .5;
    parts[1].turn = turn - parts[0].turn - parts[2].turn;
    if (hand * parts[1].turn < .15 || Math.abs(parts[1].turn) > Math.PI * 1.45) return null;
    const draft = layout({ x: 0, y: 0, angle: start.angle, curvature: start.curvature },
      parts, dimensions, design, [], target.curvature);
    return { start, target, draft, end: add(start, draft.end), t };
  };
  const contact = (parent, pose, road) => {
    const ray = direction(pose.angle);
    return { a: add(pose, ray, -2), b: add(pose, ray, 2), road, rampId: parent.id };
  };
  const options = [];
  const forks = inner ? [.52, .38, .65, .25] : [.22, .35, .12, .49];
  const joins = inner ? [.68, .49, .83] : [.78, .64, .9];
  const starts = movement.mirrored ? joins.map(v => 1 - v) : forks;
  const ends = movement.mirrored ? forks.map(v => 1 - v) : joins;
  const matches = inner ? [] : circularBranchContacts(departure, arrival, movement, dimensions, design, hand, trial);
  if (!matches.length) for (const split of starts) for (const merge of ends) {
    for (const [lead, tail] of [[.5, .5], [1.6, 1.4], [2, .6], [.6, 2], [-.6, .65], [.65, -.6]]) {
      const match = fitBranchContact(trial, [split, lead, tail, merge]);
      if (match) matches.push(match);
    }
  }
  for (const match of matches) {
    const { start, target, draft, station, t } = match;
    if (draft.controls.some(c => !Number.isFinite(c.point.x + c.point.y))) continue;
    if (options.some(o => distance(start, o.geometry.ends[0]) < 4 && distance(target, o.geometry.ends[1]) < 4)) continue;
    const route = finishRamp(movement, draft, start, contact(departure, start, departure.fromRoad),
      contact(arrival, target, arrival.toRoad));
    if (selfIntersects(route.points)) continue;
    const geometry = placementGeometry(route);
    // The outer arc wraps around the core, the shorter one around the
    // neighbouring loop. Balance their reach instead of centring both
    // arcs on the mainline intersection.
    const main = route.controls[1];
    const towardsLoops = site.arms[inner ? (movement.mirrored ? movement.to : movement.from) :
      (movement.mirrored ? movement.from : movement.to)];
    const oppositeArm = site.arms[movement.mirrored ? movement.to : movement.from];
    const ideal = three ? add(site.center, unit({ x: 0, y: 0 }, add(towardsLoops, oppositeArm)),
      main.value - 1.32 * dimensions[1]) : inner ? add(site.center, towardsLoops, main.value * .44)
      : add(add(site.center, towardsLoops, main.value * .52), oppositeArm, main.value * .36);
    let cost = 30 * (Math.abs(station - starts[0]) + Math.abs(t - ends[0])) +
      distance(main.center, ideal) * 1.15 + Math.max(0, main.value * .54 - nearestOnPoints(geometry.points, site.center).d);
    if (three) {
      const crossing = opposedFlyoverCrossings(site, route);
      if (crossing == null) continue;
      cost += crossing;
    }
    let crossings = [];
    let invalid = false;
    for (const other of fixed) {
      const hits = placementCrossings(geometry, other);
      if (!inner && other.route.commonArrival) {
        crossings = hits.map(point => nearestOnPoints(other.route.points, point).distance).sort((a, b) => a - b);
      } else if (hits.length) {
        invalid = true;
        break;
      }
      cost += placementConflicts(geometry, [other], hits).cost;
    }
    if (invalid || crossings.length > 2) continue;
    options.push({ geometry, cost, crossings, junction: movement.mirrored ? startLength * station : endLength * t });
  }
  return options.sort((a, b) => a.cost - b.cost);
}

function nestedFlyoverLayouts(site, moving, fixed, requests, byId, design) {
  const [inside, outside] = [true, false].map(inner => moving.find(q => q.movement.outsideLoopLead === inner));
  if (!inside || !outside) return [];
  const innerOptions = nestedBranches(site, inside, fixed, design);
  const outerOptions = nestedBranches(site, outside, fixed, design);
  const layouts = [];
  for (const a of innerOptions) for (const b of outerOptions) {
    // One crossing on each side of the shared junction is legitimate.
    // Two on the same side form a spurious lens. On short ramps the
    // other crossing can already lie on the continuation of the collector.
    const [first, last] = b.crossings;
    if (last != null && (a.junction <= first || a.junction >= last)) continue;
    const gap = Math.min(...b.crossings.map(at => Math.abs(at - a.junction)));
    const margin = Math.min(85, a.geometry.route.controls[1].value * .52);
    const base = a.cost + b.cost + Math.max(0, margin - gap) * 1.8 + (2 - b.crossings.length) * 45;
    if (layouts.length >= 6 && base >= layouts.at(-1).cost) continue;
    if (placementCrossings(a.geometry, b.geometry).length) continue;
    const cost = base + parallelClearance(a.geometry, b.geometry) * 1.8;
    layouts.push({ cost, a, b });
    layouts.sort((x, y) => x.cost - y.cost);
    if (layouts.length > 6) layouts.pop();
  }
  return layouts.map(({ a, b }) => {
    const replacements = new Map([a, b].map(({ geometry: { route } }) => [route.id, route]));
    return [...requests.keys()].map(id => replacements.get(id) || byId.get(id));
  });
}

function pairedFlyoverLayouts(site, ramps, requests, design, profile) {
  const opposite = profile === 'opposed-flyover';
  const moving = [...requests.values()].filter(({ movement }) => movement.profile === profile);
  const byId = new Map(ramps.filter(Boolean).map(route => [route.id, route]));
  const fixedRoutes = [...byId.values()].filter(route => route.profile !== profile);
  if (moving.length !== 2 || fixedRoutes.length !== requests.size - moving.length) return [];
  const fixed = fixedRoutes.map(placementGeometry);
  if (!opposite) {
    const nested = nestedFlyoverLayouts(site, moving, fixed, requests, byId, design);
    if (nested.length) return nested;
  } else if (moving.every(({ movement }) => movement.coreCoefficient)) {
    const choices = moving.map(request => nestedBranches(site, request, fixed, design));
    const pairs = [];
    for (const a of choices[0]) for (const b of choices[1]) {
      if (pairs.length === 6 && a.cost + b.cost >= pairs.at(-1).cost) break;
      const offset = sub(a.geometry.route.controls[1].center, site.center);
      const symmetry = distance(add(site.center, offset, -1), b.geometry.route.controls[1].center);
      if (pairs.length === 6 && a.cost + b.cost + symmetry >= pairs.at(-1).cost) continue;
      const cost = opposedCrossingCost(a.geometry, b.geometry, fixedRoutes);
      if (cost == null) continue;
      pairs.push({ cost: a.cost + b.cost + cost + symmetry, a, b });
      pairs.sort((a, b) => a.cost - b.cost);
      if (pairs.length > 6) pairs.pop();
    }
    if (pairs.length) return pairs.map(({ a, b }) =>
      [...fixedRoutes, a.geometry.route, b.geometry.route]);
  }
  const options = moving.map(request => {
    const { movement } = request;
    const route = byId.get(movement.id);
    const enclosing = (opposite || movement.outsideLoopLead) && fixedRoutes.find(other =>
      other.profile === 'system-outer' && other.from === movement.from);
    const receiving = enclosing && fixedRoutes.find(other =>
      other.profile === 'system-outer' && other.to === movement.to && other.from !== movement.from);
    const branches = enclosing ? branchedFlyovers(site, request, enclosing, receiving, route, design, fixed) : [];
    const placements = opposite ? [...angularPlacements, [.96, 1.47], [1.10, 1.54], [1.20, 1.32],
      [1.20, 1.49], [1.31, 1.22], [1.34, 1.50], [1.49, 1.30], [1.50, 1.47]] : angularPlacements;
    const independent = [];
    if (route) {
      const fit = rampPlacementOptions(site, route, requests, design, true);
      independent.push({ geometry: placementGeometry(route), penalty: 0 }, ...placements.map(fit).filter(Boolean));
      if (opposite) independent.push(...opposedCenterOptions(site, route, fixedRoutes, fit));
    }
    return [...independent, ...branches]
      .flatMap(({ geometry, penalty }) => {
        const crossingCost = opposite ? opposedFlyoverCrossings(site, geometry.route) : 0;
        if (crossingCost == null) return [];
        const score = placementConflicts(geometry, fixed);
        const independentExit = enclosing && !geometry.route.hosts[0].rampId ? 1 : 0;
        const independentEntry = receiving && !geometry.route.hosts[1].rampId ? 1 : 0;
        return [{ geometry, separateContacts: independentExit + independentEntry,
          cost: score.cost + penalty + crossingCost,
          protectedCrossings: score.protectedCrossings }];
      });
  });

  // Score both flyovers together so moving one arc does not preserve an
  // avoidable crossing with the other arc's original alignment.
  const layouts = [];
  for (const first of options[0]) for (const second of options[1]) {
    const separation = opposite ? opposedCrossingCost(first.geometry, second.geometry, fixedRoutes) : 0;
    if (separation == null) continue;
    const crossings = placementCrossings(first.geometry, second.geometry);
    const pair = placementConflicts(first.geometry, [second.geometry], crossings);
    layouts.push({
      first: first.geometry.route, second: second.geometry.route,
      protectedCrossings: first.protectedCrossings + second.protectedCrossings,
      topologyErrors: opposite ? 0 : crossings.length * 2,
      separateContacts: first.separateContacts + second.separateContacts,
      cost: first.cost + second.cost + pair.cost + separation,
    });
  }
  return layouts.sort((a, b) => a.protectedCrossings - b.protectedCrossings ||
    a.topologyErrors - b.topologyErrors || a.separateContacts - b.separateContacts || a.cost - b.cost)
    .slice(0, 8).map(({ first, second }) => {
    const replacements = new Map([first, second].map(route => [route.id, route]));
    return [...requests.keys()].map(id => replacements.get(id) || byId.get(id));
  });
}

function turbineCenterLayouts(site, ramps, requests, design) {
  const core = ramps.filter(route => route.profile === 'turbine');
  const outer = ramps.filter(route => route.profile !== 'turbine').map(placementGeometry);
  if (core.length !== 4) return [];
  const coreRadius = core.reduce((sum, route) => sum + route.controls[1].value, 0) / core.length;
  const reserved = Math.max(32, coreRadius * .43);
  const compare = (a, b) => a.protectedCrossings - b.protectedCrossings ||
    a.topologyErrors - b.topologyErrors || a.cost - b.cost;
  const options = route => {
    const fit = rampPlacementOptions(site, route, requests, design, true);
    const entry = site.arms[route.from], exit = site.arms[route.to];
    const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(entry, exit))));
    // At Lummen the core circles are staggered along the motorway tangents.
    // Express the displacement in units of radius for independent controls.
    const skew = Math.max(0, Math.min(1, (turn / RAD - 70) / 40));
    const radius = route.controls[1].value;
    // Where the two directions have similar deflections, the four turns
    // would otherwise approach the same circle. Stagger their centres
    // along their own exit tangents, fading as the acute angle opens up.
    const stagger = Math.max(0, 1 - 2.2 * Math.abs(dot(entry, exit)));
    const target = add(add(site.center, entry, radius * (.22 - .19 * skew)),
      exit, -radius * (.14 + .22 * skew + .24 * stagger));
    const rank = ({ geometry, penalty }, placement) => {
      const score = placementConflicts(geometry, outer);
      const intrusion = Math.max(0, reserved - nearestOnPoints(geometry.points, site.center).d);
      const center = geometry.route.controls[1].center;
      return { geometry, placement, center, protectedCrossings: score.protectedCrossings,
        cost: score.cost + penalty + intrusion * 2 + intrusion ** 2 / reserved +
          distance(center, target) * (1.35 + stagger) };
    };
    const evaluate = placement => {
      const candidate = fit(placement);
      return candidate && rank(candidate, placement);
    };
    const original = rank({ geometry: placementGeometry(route), penalty: 0 }, [1, 1, false]);
    const placements = [[.78, .78, false], [1.06, .76, false], [1.29, 1.3, false],
      [.65, .96, true], [.80, 1.12, true], [1.05, 1.27, true], [1.27, 1.42, true],
      [1.49, 1.53, true], [1.62, 1.72, true]];
    const candidates = [original, ...placements.map(evaluate).filter(Boolean)];
    const bisector = unit({ x: 0, y: 0 }, add(entry, exit));
    const normal = { x: -bisector.y * site.traffic, y: bisector.x * site.traffic };
    const centered = [];
    for (const before of [true, false]) {
      const result = evaluate(Object.assign([1, 1, before], { target }));
      if (result) centered.push(result);
    }
    for (const [along, across] of [[0, 0], [0, -.23], [-.18, -.22], [.14, -.24], [-.28, -.1], [.06, -.36],
      [.19, .14], [0, .24], [-.22, .21], [.24, -.06], [.33, -.22], [-.33, -.24]]) {
      const aim = add(add(site.center, bisector, radius * along), normal, radius * across);
      for (const before of [false, true]) {
        const placement = [1, 1, before];
        placement.target = aim;
        const result = evaluate(placement);
        if (result) centered.push(result);
      }
    }
    for (const straightBefore of [false, true]) {
      let best = candidates.filter(candidate => candidate.placement[2] === straightBefore).sort(comparePlacements)[0];
      for (const step of [.16, .07]) {
        if (!best) break;
        const [entry, exit] = best.placement;
        const nearby = [[entry + step, exit], [entry - step, exit], [entry, exit + step], [entry, exit - step]]
          .filter(placement => placement.every(factor => factor >= .5 && factor <= 1.8))
          .map(placement => evaluate([...placement, straightBefore])).filter(Boolean);
        candidates.push(...nearby);
        best = [best, ...nearby].sort(comparePlacements)[0];
      }
    }
    const diverse = [];
    for (const candidate of [...candidates, ...centered].sort(comparePlacements)) {
      if (diverse.some(other => distance(other.center, candidate.center) < Math.max(8, radius * .065))) continue;
      diverse.push(candidate);
      if (diverse.length === 14) break;
    }
    return diverse;
  };
  const byArm = new Map(core.map(route => [route.from, options(route)]));
  const pairs = [0, 1].map(axis => {
    const candidates = [];
    for (const first of byArm.get(axis)) for (const second of byArm.get(axis + 2)) {
      const crossing = turbineCrossingCost(site, first.geometry, second.geometry, 2);
      const opposed = distance(first.center, add(site.center, sub(site.center, second.center)));
      candidates.push({ geometries: [first.geometry, second.geometry],
        protectedCrossings: first.protectedCrossings + second.protectedCrossings,
        topologyErrors: crossing.topologyErrors, cost: first.cost + second.cost + crossing.cost + opposed * .85 });
    }
    return candidates.sort(compare).slice(0, 32);
  });

  const layouts = [];
  const costs = new Map();
  const contactCost = (first, second) => {
    if (!costs.has(first)) costs.set(first, new Map());
    const withFirst = costs.get(first);
    if (!withFirst.has(second)) withFirst.set(second, turbineCrossingCost(site, first, second, 1));
    return withFirst.get(second);
  };
  for (const a of pairs[0]) for (const b of pairs[1]) {
    const conflicts = a.geometries.flatMap(first => b.geometries.map(second => contactCost(first, second)));
    const geometries = [...a.geometries, ...b.geometries];
    const reaches = geometries.map(({ route }) => distance(route.controls[1].point, site.center));
    // Opposite ramps wind around the same centre. Penalise a layout whose
    // main turns collect tightly on one axis and leave the other axis empty.
    const spread = Math.max(...reaches) - Math.min(...reaches);
    layouts.push({ geometries, protectedCrossings: a.protectedCrossings + b.protectedCrossings,
      topologyErrors: a.topologyErrors + b.topologyErrors + conflicts.reduce((sum, result) => sum + result.topologyErrors, 0),
      cost: a.cost + b.cost + spread * .18 + conflicts.reduce((sum, result) => sum + result.cost, 0) });
  }
  return layouts.sort(compare).slice(0, 10).map(({ geometries }) => {
    const replacements = new Map(geometries.map(({ route }) => [route.id, route]));
    return ramps.map(route => replacements.get(route.id) || route);
  });
}

function turbineCrossingCost(site, first, second, expected) {
  const points = placementCrossings(first, second);
  if (points.length > expected) return { topologyErrors: 100 * (points.length - expected), cost: 0 };
  if (points.length === 2 && !spansCore(site, first.route, second.route, points))
    return { topologyErrors: 100, cost: 0 };
  const score = placementConflicts(first, [second], points);
  // Nearly concentric turns produce very long shallow overpasses. At a
  // crossing, a deck of width w occupies w / sin(angle) of the lower road.
  const [a, b] = [first, second].map(g => g.route.controls[1]);
  const separation = Math.max(0, .42 * Math.min(a.value, b.value) - distance(a.center, b.center));
  const excess = points.reduce((sum, p) => {
    const footprint = 12 / Math.max(.06, p.skew);
    const approach = Math.min(...first.ends.concat(second.ends).map(end => distance(p, end)));
    return sum + Math.max(0, footprint - 30) + 5 * Math.max(0, 48 + footprint - approach);
  }, 0);
  return { topologyErrors: expected - points.length, cost: score.cost + separation * 2 + excess * 3 };
}

// The throat and the returning loop are tangent to opposite sides of
// the same stem. Align their centres along that tangent. Rotating the
// motorway-side reverse bend moves the outside circle along the stem.
function trumpetCenters(site, ramps, requests, design) {
  const loop = ramps.find(r => r.profile === 'trumpet-loop');
  const request = [...requests.values()].find(q => q.movement.profile === 'trumpet-flyover');
  if (!loop || !request) return ramps;
  const { movement, dimensions } = request;
  const ring = loop.controls.find(c => c.center && Math.abs(c.turn) > Math.PI);
  if (!ring) return ramps;
  const axis = site.arms[movement.stem];
  const neighbors = ramps.filter(r => r.id !== movement.id).map(placementGeometry);
  let best = null;
  const evaluate = degrees => {
    const route = fitRamp(site, { ...movement, divergence: degrees * RAD }, dimensions, design);
    if (!route) return;
    const main = route.controls[movement.atStart ? 1 : route.controls.length - 2];
    const offset = sub(main.center, ring.center);
    const clearance = main.value - ring.value - Math.hypot(offset.x, offset.y);
    const cost = Math.abs(dot(offset, axis)) + 3 * Math.max(0, Math.min(8, main.value - ring.value) - clearance);
    if (best && cost >= best.cost) return;
    const geometry = placementGeometry(route);
    if (neighbors.some(other => placementCrossings(geometry, other).length)) return;
    best = { route, degrees, cost };
  };
  for (let degrees = 12; degrees <= 120; degrees += 6) evaluate(degrees);
  for (const step of [3, 1.5, .75, .375, .1875]) {
    if (!best) break;
    const { degrees } = best;
    evaluate(degrees + step);
    evaluate(degrees - step);
  }
  return best ? [...neighbors.map(n => n.route), best.route] : ramps;
}

function positionRampCenters(site, ramps, requests, design, shared = false) {
  const placed = ramps.map(placementGeometry);
  for (const [index, initial] of placed.entries()) {
    const { route } = initial;
    if (!positionProfiles.has(route.profile)) continue;
    const neighbors = placed.filter((_, at) => at !== index);
    const baseline = placementConflicts(initial, neighbors);
    if (!baseline.protectedCrossings && baseline.cost < 10) continue;
    let best = initial, score = baseline, bestPlacement = [1, 1];
    const fit = rampPlacementOptions(site, route, requests, design, shared);
    const consider = placement => {
      const candidate = fit(placement);
      if (!candidate) return;
      const { geometry, penalty } = candidate;
      const conflicts = placementConflicts(geometry, neighbors);
      const trial = { ...conflicts, cost: conflicts.cost + penalty };
      if (comparePlacements(trial, { ...score, cost: score.cost - .5 }) < 0) {
        best = geometry;
        score = trial;
        bestPlacement = placement;
      }
    };
    for (const placement of angularPlacements) consider(placement);
    if (best !== initial) for (const step of [.12, .05]) {
      const [first, last] = bestPlacement;
      for (const placement of [[first + step, last], [first - step, last], [first, last + step], [first, last - step]])
        if (placement.every(factor => factor >= .48 && factor <= 1.50)) consider(placement);
    }
    placed[index] = best;
  }
  return placed.map(({ route }) => route);
}

const systemProfiles = new WeakMap();

// With two opposing loops, the two right-turn circles that carry the
// forks also enclose the loops. Locate their nearest points just outside
// the loops. The crossing pair is inscribed between these supports, with
// its two centres staggered perpendicular to their line of centres.
function opposedRadii(site, movements, rings, size, design) {
  if (rings.length !== 2) return null;
  const bridges = movements.filter(m => m.profile === 'opposed-flyover');
  const outer = movements.filter(m => m.profile === 'system-outer');
  if (bridges.length !== 2 || outer.length !== 4) return null;
  const radii = new Map(), carriers = [];
  const radiusAtReach = (m, target) => {
    const sine = Math.sqrt((1 - dot(site.arms[m.from], site.arms[m.to])) / 2);
    const radius = (sine * target - collectorOffset(site, m)) / (1 - sine);
    return Math.max(size * .9, radius);
  };
  for (const bridge of bridges) {
    const support = outer.find(m => m.from === bridge.from);
    const ring = rings.find(loop => loop.to === (bridge.from + 2) % 4).controls[0];
    const reach = Math.max(2.16 * size, distance(ring.center, site.center) + ring.value + 32);
    const outerCoefficient = radiusAtReach(support, reach) / size;
    const carrier = fitRamp(site, { ...support, outerCoefficient }, [size], design, false, true);
    radii.set(support.id, outerCoefficient);
    // If an arm ends too early, keep the required opening so the preview
    // can reduce the whole layout, instead of disconnecting the forks.
    const bisector = unit({ x: 0, y: 0 }, add(site.arms[support.from], site.arms[support.to]));
    carriers.push(carrier?.controls[0] ?? { value: size * outerCoefficient,
      center: add(site.center, bisector, reach + size * outerCoefficient) });
  }
  const [a, b] = carriers;
  const d = distance(a.center, b.center);
  const halfGap = (d - a.value - b.value) / 2;
  const shift = .27 * halfGap;
  // At external tangency, the distances to the supports are R+r1 and
  // R+r2. The projected distances must sum to the support spacing.
  let radius = halfGap;
  for (let i = 0; i < 4; i++) {
    const projected = c => Math.sqrt((radius + c.value) ** 2 - shift ** 2);
    radius += (d - projected(a) - projected(b)) / 2;
  }
  for (const bridge of bridges) radii.set(bridge.id, radius / size);
  for (const m of outer) if (!radii.has(m.id))
    radii.set(m.id, radiusAtReach(m, radius - shift + Math.max(48, size * .62)) / size);
  return radii;
}

function fitOpposedExterior(site, preset, movements, fittedInner, coefficients, design) {
  const flyovers = fittedInner.filter(({ movement }) => movement.profile === 'opposed-flyover');
  if (flyovers.length !== 2) return coefficients;
  const splitArms = new Set(flyovers.map(({ movement }) => movement.from));
  const exterior = movements.filter(m => m.profile === 'system-outer');
  const rings = fittedInner.filter(({ movement }) => movement.profile === 'loop').map(({ ramp }) => ramp);

  // The approach and receiver must both be tangent to the same flyover.
  // A smaller outer circle places its split and merge tangent farther into
  // the usable bay. Set the default only once, before applying handle values.
  const layouts = [[1, 1], [.90, 1], [.80, 1], [.80, 1.23], [.90, 1.16], [.72, 1], [1.12, 1]];
  for (const [sharedFactor, outerFactor] of layouts) {
    const radii = new Map(coefficients);
    const outer = exterior.map(movement => {
      const outerCoefficient = coefficients.get(movement.id) * (splitArms.has(movement.from) ? sharedFactor : outerFactor);
      radii.set(movement.id, outerCoefficient);
      return fitRamp(site, { ...movement, outerCoefficient }, [preset.size], design, false, true);
    });
    if (outer.some(route => !route)) continue;
    const fixed = [...rings, ...outer], geometry = fixed.map(placementGeometry);
    const available = flyovers.map(request => {
      const { movement, ramp } = request;
      const enclosing = outer.find(route => route.from === movement.from);
      const receiving = outer.find(route => route.to === movement.to);
      if (!enclosing || !receiving) return [];
      return branchedFlyovers(site, request, enclosing, receiving, ramp, design, geometry)
        .filter(candidate => !candidate.protectedCrossings && opposedFlyoverCrossings(site, candidate.geometry.route) != null);
    });
    if (available[0].some(first => available[1].some(second =>
      opposedCrossingCost(first.geometry, second.geometry, fixed) != null))) return radii;
  }
  return coefficients;
}

function systemExterior(site, preset, movements, design, orientation) {
  const cache = systemProfiles.get(site) || new Map();
  systemProfiles.set(site, cache);
  const key = [preset.id, preset.size, orientation, design.transitionControl, design.maximumCurvatureRate,
    design.maximumTransitionLength].join(':');
  if (cache.has(key)) return cache.get(key);

  // Estimate the ramp envelope on the approach tangents. This does not use
  // the current handle values or the length of the user's source lines.
  // Each template then keeps a fixed set of radius multipliers while editing.
  const center = { x: 0, y: 0 };
  const innerMovements = movements.filter(m => m.profile !== 'system-outer');
  const inner = innerMovements.flatMap(movement => {
    const from = site.arms[movement.from], to = site.arms[movement.to];
    const heading = angle(from) + Math.PI;
    const parts = components(movement, wrap(angle(to) - heading));
    const draft = layout({ ...center, angle: heading }, parts, parts.map(() => preset.size), design);
    const start = add(center, from, -cross(draft.end, to) / cross(from, to));
    const end = add(start, draft.end);
    return finishRamp(movement, draft, start, { a: start, b: center }, { a: center, b: end }).points;
  });
  const fittedInner = innerMovements.flatMap(movement => {
    const heading = angle(site.arms[movement.from]) + Math.PI;
    const parts = components(movement, wrap(angle(site.arms[movement.to]) - heading));
    const dimensions = parts.map(() => preset.size);
    const ramp = fitInitialRamp(site, movement, dimensions, design, false, true);
    return ramp ? [{ movement, dimensions, ramp }] : [];
  });
  const rings = fittedInner.filter(({ movement }) => movement.profile === 'loop').map(({ ramp }) => ramp);
  // Once the axes are appreciably skewed, fit both supporting circles
  // together. Independent tangencies can leave a bridge right at a fork.
  if (preset.alternative === 'opposed-flyover' && Math.abs(dot(site.arms[0], site.arms[1])) > .30) {
    const radii = opposedRadii(site, movements, rings, preset.size, design);
    if (radii) {
      cache.set(key, radii);
      return radii;
    }
  }
  const ringGeometry = rings.map(placementGeometry);
  const actualInner = fittedInner.map(({ movement, dimensions, ramp }) => {
    if (movement.profile !== 'opposed-flyover') return { movement, points: ramp.points };
    const requests = new Map([[movement.id, { movement, dimensions }]]);
    const fit = rampPlacementOptions(site, ramp, requests, design, true);
    const scored = opposedCenterOptions(site, ramp, rings, fit).flatMap(({ geometry, penalty }) => {
      const crossing = opposedFlyoverCrossings(site, geometry.route);
      if (crossing == null) return [];
      const score = placementConflicts(geometry, ringGeometry);
      return [{ points: geometry.route.points, cost: score.cost + penalty + crossing,
        protectedCrossings: score.protectedCrossings }];
    }).sort(comparePlacements);
    return { movement, points: scored[0]?.points ?? ramp.points };
  });
  const coefficients = new Map();
  const adjacent = innerMovements.find(m => m.outsideLoopLead);
  const three = innerMovements.find(m => m.profile === 'three-flyover');
  for (const m of movements.filter(m => m.profile === 'system-outer')) {
    const from = site.arms[m.from], to = site.arms[m.to], divisor = cross(from, to);
    const cosine = dot(from, to), centerPerRadius = add(center, add(from, to), 1 / Math.abs(divisor));
    const term = (1 + cosine) / Math.max(1e-8, 1 - cosine);
    let radius = preset.size * 1.2;
    for (const point of inner) {
      if (cross(point, to) / divisor < 0 || cross(from, point) / divisor < 0) continue;
      const along = dot(point, centerPerRadius);
      const root = Math.sqrt(Math.max(0, along * along - term * dot(point, point)));
      radius = Math.max(radius, (along + root) / term);
    }
    const clearance = Math.max(16, Number(site.shafts[m.from % 2]?.style?.widthM) || 0,
      Number(site.shafts[m.to % 2]?.style?.widthM) || 0);
    const angularFactor = 1 / Math.sin(Math.acos(cosine) / 2) - 1;
    const initial = (radius * 1.04 + clearance / angularFactor) / preset.size;
    let coefficient = initial;
    // Only the parts of the inner ramps crossing this corner belong in its
    // radial envelope. Including the long, near-parallel approaches to the
    // motorways would move the outer arc's centre hundreds of metres away.
    const bisector = unit(center, add(from, to));
    const sightline = [site.center, add(site.center, bisector, Math.max(site.legs[m.from], site.legs[m.to]))];
    const reach = points => Math.max(0, ...interchangeCrossings(points, sightline)
      .map(q => distance(q, site.center)));
    const protectedPaths = actualInner.filter(({ movement }) => !(adjacent || three) || movement.profile === 'loop');
    const pocket = preset.alternative === 'turbine' ? preset.size * 1.77 * Math.max(0, 1 - cosine ** 2) :
      three ? preset.size * (m.from === three.from || m.to === three.to ? Math.min(2.15, 1.45 + 6 * angularFactor) :
      m.from === three.to ? 0 : 2.24) : adjacent ? preset.size * (m.commonExit ? 1.62 : m.commonArrival ? .92 - .35 * Math.abs(cosine) :
      m.farSide ? 2.40 : 2.14) : 0;
    const innerReach = Math.max(pocket, ...protectedPaths.map(({ points }) => reach(points)));
    const estimate = Math.max(1.30, (innerReach + clearance) / (angularFactor * preset.size));
    const search = innerReach ? [.57, .68, .80, .91, 1.03, 1.16, 1.32, 1.52].map(n => estimate * n) : [];
    if (m.commonExit) search.push(1.25, 1.6, 2, 2.5, 3.15, 3.9, 4.8);
    search.push(initial, initial * 1.13, initial * 1.30);
    for (const outerCoefficient of [...new Set(search)].sort((a, b) => a - b)) {
      const variant = { ...m, outerCoefficient };
      const count = components(variant, wrap(angle(to) - angle(from) - Math.PI)).length;
      const outer = fitRamp(site, variant, Array(count).fill(preset.size), design, false, true);
      if (!outer || reach(outer.points) < innerReach + clearance) continue;
      if (protectedPaths.some(({ points }) => interchangeCrossings(outer.points, points).some(q =>
        [outer.points[0], outer.points.at(-1), points[0], points.at(-1)].every(end => distance(q, end) > 2))))
        continue;
      coefficient = outerCoefficient;
      break;
    }
    coefficients.set(m.id, coefficient);
  }
  if (adjacent || three) {
    // Estimate the central radius from the free diameter between the
    // supporting circles. A curved approach at an acute site gives a
    // little more room than a near-straight one. Only seed the handles
    // here, so a later manual change is never cancelled by this estimate.
    const supports = movements.filter(m => m.profile === 'system-outer' &&
      (three ? m.from === three.from || m.to === three.to : !m.commonExit && !m.commonArrival))
      .map(m => fitRamp(site, { ...m, outerCoefficient: coefficients.get(m.id) },
        [preset.size], design, false, true)?.controls[0]);
    if (supports.length === 2 && supports.every(c => c?.center)) {
      const [a, b] = supports;
      const gap = (distance(a.center, b.center) - a.value - b.value) / 2;
      const allowance = Math.max(0, 1 - Math.min(a.value, b.value) / (3.2 * preset.size));
      const outer = three || innerMovements.find(m => m.profile === 'adjacent-flyover' && !m.outsideLoopLead);
      coefficients.set(outer.id, three ? gap / preset.size * 1.045 :
        Math.min(2.73, Math.max(1.6, gap / preset.size * (1 + .14 * allowance))));
    }
  }
  const outerRadii = preset.alternative === 'opposed-flyover'
    ? fitOpposedExterior(site, preset, movements, fittedInner, coefficients, design) : coefficients;
  cache.set(key, outerRadii);
  return outerRadii;
}

// A Guomao-type quadrant has a single two-way frontage between two forks.
// The end of the hairpin determines its offset. The two turns at the other
// end must meet the same fork, even on skew axes with unequal turn angles.
function frontagePlan(site, preset, values, design) {
  const ramps = [], feeders = [], handles = [], unavailable = [];
  const axis = (1 + (values.orientation ?? 0)) % 2;
  const solve = (lo, hi, residual) => {
    for (let i = 0; i < 36; i++) {
      const middle = (lo + hi) / 2;
      if (residual(middle) < 0) lo = middle;
      else hi = middle;
    }
    return (lo + hi) / 2;
  };
  const draft = (heading, turn, radius) => layout({ x: 0, y: 0, angle: heading },
    [arcDefinition(turn)], [radius], design);
  for (const major of [axis, axis + 2]) for (const side of [1, 3]) {
    const minor = (major + side) % 4;
    const id = `frontage-${major}-${minor}`;
    const hand = side === 1 ? 1 : -1;
    const reverse = hand !== site.traffic;
    const main = segments(site, major, reverse, 1, 135)[0];
    const local = segments(site, minor, !reverse, 1, 65)[0];
    if (!main || !local) { unavailable.push(id); continue; }
    const along = reverse ? direction(angle(main.ray) + Math.PI) : main.ray;
    const v = reverse ? local.ray : direction(angle(local.ray) + Math.PI);
    const determinant = cross(along, v);
    if (hand * determinant < .15) { unavailable.push(id); continue; }
    const origin = add(main.a, along, cross(sub(local.a, main.a), v) / determinant);
    const quadrant = side === 1 ? major : minor;
    const size = preset.size * values.scale * (values.directions[quadrant] ?? 1);
    const dimension = key => size * (values.parts[`${id}-${key}:0`] ?? 1);
    const heading = angle(along);
    // The return leaves the through road upstream of the far fork. A
    // gentler bend turns into the tight cap, rather than a semicircle with
    // both ends at the same station. Keep the two radii independent.
    // With the default 54 m module the entry starts about 23 m before
    // the fork, and the service road is about 53 m from the mainline.
    const open = hand * .24;
    const hair = layout({ x: 0, y: 0, angle: heading },
      [arcDefinition(open), arcDefinition(hand * Math.PI - open)],
      [4.54 * dimension('entry'), .41 * dimension('return')], design);
    const offset = cross(hair.end, along) / cross(v, along);
    const crossing = add(origin, v, offset);
    const turn = wrap(angle(v) - heading);
    const depth = curve => -cross(curve.end, v) / determinant;
    // Keep the inner merge clear of the crossing. Solve using the actual
    // spiral setbacks, which can exceed the tangent length of a small arc.
    const innerAt = radius => draft(heading + Math.PI, turn, radius);
    const innerLimit = solve(.01, size * 3, r => depth(innerAt(r)) - .70 * offset);
    const inner = innerAt(innerLimit * dimension('inner') / size);
    const setback = depth(inner);
    const outerAt = radius => draft(heading + Math.PI, turn - hand * Math.PI, radius);
    const outer = outerAt(solve(.01, 20 * setback, r => depth(outerAt(r)) - setback));
    const near = add(crossing, along, setback);
    const length = dimension('link') * (1.79 + Math.max(0, -dot(sub(crossing, origin), along)) / size);
    const far = add(near, along, length);
    const link = layout({ x: 0, y: 0, angle: heading }, [{ kind: 'straight', coefficient: 1 }], [length], design);
    // Start the exit on a tangent. Otherwise the slip and the hairpin
    // trace the same initial spiral in opposite directions.
    const slipAt = bend => layout({ x: 0, y: 0, angle: heading },
      [{ kind: 'straight', coefficient: .24 }, arcDefinition(-hand * bend),
        { kind: 'straight', coefficient: 1.62 }, arcDefinition(hand * bend)],
      [size, 1.06 * dimension('slip'), dimension('diagonal'), 1.22 * dimension('merge')], design);
    const slip = slipAt(solve(0, Math.PI / 2, bend => -hand * cross(along, add(hair.end, slipAt(bend).end))));
    const source = sub(far, hair.end);
    const touches = (edge, q) => atRoad(site.scene, edge.road, q)?.d < .0005;
    if (!touches(main, source) || !touches(main, add(far, slip.end)) ||
        !touches(local, add(near, inner.end)) || !touches(local, add(near, outer.end)) ||
        dot(sub(add(near, inner.end), origin), v) < 1) {
      // Keep the editable curves visible so a drag that went too far
      // can be corrected with the very same handle.
      unavailable.push(id);
    }
    const host = { road: main.road, a: near, b: far, rampId: id + '-link' };
    const make = (key, curve, start, a, b, backwards, options = {}) => {
      const info = { id: id + '-' + key, profile: 'frontage-' + key, direction: quadrant, ...options };
      const route = finishRamp(info, curve, start, backwards ? b : a, backwards ? a : b, backwards);
      (route.service ? feeders : ramps).push(route);
      // The other turn at the near fork is dependent on its partner.
      const keys = key === 'return' ? ['entry', 'return'] :
        key === 'slip' ? [null, 'slip', 'diagonal', 'merge'] : [key];
      route.controls.forEach((control, i) => {
        if (!keys[i]) return;
        if (key === 'outer') {
          const partner = handles.at(-1);
          partner.shortened ||= control.shortened;
          if (control.value < design.minimumRadius) partner.warning = true;
          return;
        }
        handles.push({ ...control, id: id + '-' + keys[i] + ':0', movement: route.id,
          direction: quadrant, dimension: dimension(keys[i]), ray: unit(site.center, control.point),
          warning: control.kind === 'curve' && control.value < design.minimumRadius });
      });
    };
    make('link', link, near, main, main, false, { collector: true, service: true, motorwayEnds: [false, false] });
    make('return', hair, source, main, host, reverse);
    make('slip', slip, far, host, main, reverse);
    make('inner', inner, near, host, local, reverse);
    make('outer', outer, near, host, local, !reverse);
  }
  const paths = [...ramps, ...feeders].map(placementGeometry);
  const conflict = paths.some((a, i) => paths.slice(i + 1).some(b => placementCrossings(a, b).length));
  return { ramps, feeders, surfaceLinks: [], unavailable, handles, sharedUnavailable: false, terminalArm: null, conflict };
}

export function interchangePlan(site, preset, values, constraints = {}) {
  if (site.armCount !== (preset.arms || 4)) return {
    ramps: [], feeders: [], surfaceLinks: [], unavailable: [], handles: [],
    sharedUnavailable: false, terminalArm: null, wrongArmCount: true,
  };
  const design = engineeringDesign({ minimumRadius: constraints.minimumRadius ?? 45,
    maximumCurvatureRate: constraints.rate ?? .00088, transitionControl: constraints.method,
    maximumTransitionLength: constraints.length, minimumSpiralLength: 0 });
  if (preset.urban === 'frontage') return frontagePlan(site, preset, values, design);
  let ramps = [], conflict;
  const unavailable = [], handles = [], shared = [], terminalRequests = [];
  const requests = new Map();
  const useCollectors = !!(preset.shared || preset.outerFromCore || preset.id === 'cloverleaf' || preset.urban === 'tangent');
  const movements = interchangeMovements(preset, site.traffic, values.orientation, site.stem);
  if (preset.urban) movements.sort((a, b) => Number(a.profile !== 'loop') - Number(b.profile !== 'loop'));
  for (const movement of movements) {
    if (preset.arms === 3 && preset.alternative !== 'flyover') {
      const shaft = movement.stem % 2;
      const sin = Math.abs(cross(site.arms[0], site.arms[1]));
      const envelope = Math.max(...site.carriers[1 - shaft].map(road =>
        (atRoad(site.scene, road, site.center)?.d || 0) + (Number(road.style?.widthM) || 10) / 2));
      movement.splitStem = preset.id.startsWith('trumpet') && site.carriers[shaft].length === 1;
      // Reserve the approach before the first carriageway, including
      // the length that is occupied by a taper on an undivided stem.
      movement.bridgeLead = 62 + (envelope + 9) / sin + (movement.splitStem ? 81 : 0);
      movement.throat = (movement.bridgeLead + 28) / preset.size;
    }
    if (movement.profile === 'trumpet-flyover') {
      // The bridge carries the two opposing carriageways side by side.
      // Concentric bends on its far side differ by the carriageway spacing.
      const sides = [true, false].map(incoming => segments(site, site.stem, incoming, 1, 0)[0]);
      const lateral = edge => cross(site.arms[site.stem], sub(edge.a, site.center));
      const gap = sides.every(Boolean) ? Math.abs(lateral(sides[0]) - lateral(sides[1])) : 0;
      const loop = movements.find(r => r.profile === 'trumpet-loop');
      const size = preset.size * values.scale;
      const inside = .66 * size * (values.directions[loop.direction] ?? 1) * (values.parts[loop.id + ':0'] ?? 1);
      movement.bridgeRadius = (inside + Math.max(9, gap)) / size;
    }
    if (movement.profile === 'flyover' || movement.profile === 'stack')
      Object.assign(movement, coreApproach(site, movement, preset, movements.find(m => m.profile === 'loop')));
  }
  if (preset.alternative === 'adjacent-flyover') {
    // Reflect the layout AND reverse traffic when the other loop is in
    // the acute quadrant. This keeps the long bridge outside the tight loop.
    const first = movements.find(m => m.outsideLoopLead);
    const mirrored = dot(site.arms[first.from], site.arms[first.to]) < 0;
    for (const m of movements) {
      m.mirrored = mirrored;
      if (m.profile === 'adjacent-flyover') m.outsideLoopLead = m.outsideLoopLead !== mirrored;
      if (m.profile !== 'system-outer') continue;
      m.commonExit = mirrored ? m.to === first.from : m.from === first.from;
      m.commonArrival = mirrored ? m.from === (first.to + 2) % 4 : m.to === first.to;
      m.farSide = mirrored ? m.to === (first.to + 2) % 4 : m.from === first.to;
    }
  }
  const nominal = values.layoutScale ? { ...preset, size: preset.size * values.layoutScale } : preset;
  const exterior = preset.shared || preset.outerFromCore
    ? systemExterior(site, nominal, movements, design, values.orientation) : null;
  for (const basic of movements) {
    const movement = exterior?.has(basic.id) ? { ...basic,
      [basic.profile === 'system-outer' ? 'outerCoefficient' : 'coreCoefficient']: exterior.get(basic.id) } : basic;
    if (movement.profile === 'urban-outer') {
      const ring = ramps.find(route => route.profile === 'loop' && route.from === (movement.to + 2) % 4);
      movement.loopCenter = ring?.controls[0].center;
      movement.loopRadius = ring?.controls[0].value;
      movement.outward = unit({x: 0, y: 0}, add(site.arms[movement.from], site.arms[movement.to]));
      movement.margin = 12;
      movement.tangent = preset.urban === 'tangent';
      const sine = Math.sqrt((1 - dot(site.arms[movement.from], site.arms[movement.to])) / 2);
      const size = preset.size * values.scale;
      const inner = movement.loopRadius ?? .66 * size;
      movement.outside = movement.tangent ? 1.35 : (inner + movement.margin) / size;
      const cosine = Math.cos(Math.acos(sine) + .42);
      movement.shoulder = Math.max(.25, (inner / size + movement.outside * cosine) / (1 - cosine));
      movement.run = Math.max(.7, (.66 + (.66 + movement.outside + .2) * sine - movement.outside) /
        Math.max(.05, Math.sqrt(1 - sine ** 2)) * 1.32);
    }
    // A specifically selected carriageway may only carry one direction.
    const foldedExit = movement.folded && movement.from === movement.major;
    const foldedEntry = movement.folded && movement.to === movement.major;
    if (!segments(site, movement.from, !foldedExit, 0, 0).length ||
        !segments(site, movement.to, foldedEntry, 0, 0).length) continue;
    const turn = wrap(angle(site.arms[movement.to]) - angle(site.arms[movement.from]) - Math.PI);
    const definitions = components(movement, turn);
    const dimensions = definitions.map((_, i) =>
      preset.size * values.scale * (values.directions[movement.direction] ?? 1) * (values.parts[`${movement.id}:${i}`] ?? 1));
    requests.set(movement.id, { movement, dimensions });
    const urbanDesign = preset.urban === 'compact' && movement.profile === 'loop' && design.transitionControl === 'rate'
      ? { ...design, minimumSpiral: (a, b) => Math.max(design.minimumSpiral(a, b),
          dimensions[0] * .66 * Math.min(1.46, 1.5 * Math.tan(Math.abs(turn) / 2))) } : design;
    const ramp = preset.urban ? fitInitialRamp(site, movement, dimensions, urbanDesign, false, useCollectors) :
      fitInitialRamp(site, movement, dimensions, design, !movement.profile.startsWith('fork-')) ||
      (movement.stem != null ? fitRamp(site, movement, dimensions, design, true, false, true) : null) ||
      (movement.diamond ? null : fitRamp(site, movement, dimensions, design, false));
    if (useCollectors) shared.push(preset.urban ? ramp : fitInitialRamp(site, movement, dimensions, design, false, true));
    if (movement.diamond) terminalRequests.push({ movement, dimensions, individual: ramp });
    else if (ramp) ramps.push(ramp);
    else unavailable.push(movement.id);
    definitions.forEach((def, i) => {
      const control = ramp?.controls[i] || def;
      const ray = control.point ? unit(site.center, control.point) : site.arms[movement.direction];
      handles.push({ ...control, id: `${movement.id}:${i}`, movement: movement.id, direction: movement.direction,
        ray, dimension: dimensions[i], value: dimensions[i] * def.coefficient,
        warning: def.kind === 'curve' && dimensions[i] * def.coefficient < design.minimumRadius });
    });
  }
  let surfaceLinks = [], feeders = [];
  if (terminalRequests.length) {
    let junctions = localJunctions(site, terminalRequests, design);
    const collectorRoads = majorCollectors(site, junctions.routes);
    if (collectorRoads.size) {
      const joined = localJunctions(site, terminalRequests, design, collectorRoads);
      const connections = joined.routes.size === terminalRequests.length && sharedApproaches(site, [...joined.routes.values()], design);
      if (connections) {
        junctions = joined;
        feeders = connections;
      }
    }
    const { routes: connected } = junctions;
    surfaceLinks = junctions.links;
    for (const { movement } of terminalRequests) {
      const ramp = connected.get(movement.id);
      if (ramp) ramps.push(ramp);
      else unavailable.push(movement.id);
    }
  }
  if (shared.length) {
    // Assembling a set of collectors binds endpoints in place. Trial routes
    // use their own hosts so a failed junction cannot leak into the next fit.
    let rejected = null;
    const bind = routes => {
      const working = routes.map(route => ({ ...route, hosts: route.hosts.map(host => ({ ...host })) }));
      const contacts = new Set();
      for (const route of working) for (const [end, host] of route.hosts.entries()) {
        const parentId = host.rampId;
        if (!parentId) continue;
        const parent = working.find(other => other.id === parentId);
        const point = end ? route.points.at(-1) : route.points[0];
        const hit = parent && nearestOnPoints(parent.points, point);
        if (!hit || hit.d > .2) return null;
        if (distance(parent.points[hit.index], point) > EPSILON &&
            distance(parent.points[hit.index + 1], point) > EPSILON) {
          parent.points = [...parent.points.slice(0, hit.index + 1), point, ...parent.points.slice(hit.index + 1)];
        }
        sampleBranchContact(parent, route, end, point, contacts);
        contacts.add(parent.points.find(q => distance(q, point) < EPSILON));
      }
      const approaches = sharedApproaches(site, working, design);
      if (!approaches) return null;
      const result = { ramps: working, feeders: approaches, conflict: conflictingRamps(site, working) };
      if (!result.conflict) return result;
      rejected ??= result;
      return null;
    };
    let connected;
    if (preset.alternative === 'three-flyover') {
      const bridge = [...requests.values()].find(q => q.movement.profile === preset.alternative);
      const fixed = shared.filter(route => route && route.profile !== preset.alternative);
      if (bridge && fixed.length === requests.size - 1) {
        for (const { geometry } of nestedBranches(site, bridge, fixed.map(placementGeometry), design)) {
          connected = bind([...fixed, geometry.route]);
          if (connected) break;
        }
      }
    } else if (['adjacent-flyover', 'opposed-flyover'].includes(preset.alternative)) {
      for (const layout of pairedFlyoverLayouts(site, shared, requests, design, preset.alternative)) {
        connected = bind(layout);
        if (connected) break;
      }
    } else if (preset.alternative === 'turbine' && shared.every(Boolean)) {
      for (const layout of turbineCenterLayouts(site, shared, requests, design)) {
        connected = bind(layout);
        if (connected) break;
      }
    }
    if (!connected && shared.every(Boolean))
      connected = bind(positionRampCenters(site, shared, requests, design, true)) || bind(shared);
    connected ??= rejected;
    if (connected) {
      ({ ramps, feeders, conflict } = connected);
      const fitted = new Set(ramps.map(route => route.id));
      for (let i = unavailable.length - 1; i >= 0; i--) {
        if (fitted.has(unavailable[i])) unavailable.splice(i, 1);
      }
    }
  } else if (preset.id === 'trumpet' || preset.id === 'trumpet-tangent') {
    ramps = trumpetCenters(site, ramps, requests, design);
    const bridge = unavailable.indexOf(ramps.find(r => r.profile === 'trumpet-flyover')?.id);
    if (bridge >= 0) unavailable.splice(bridge, 1);
  } else if (!useCollectors && !terminalRequests.length && ramps.length) {
    ramps = positionRampCenters(site, ramps, requests, design);
  }
  const byMovement = new Map(ramps.map(ramp => [ramp.id, ramp]));
  for (const handle of handles) {
    const control = byMovement.get(handle.movement)?.controls[Number(handle.id.split(':').at(-1))];
    if (!control) continue;
    Object.assign(handle, { point: control.point, center: control.center, shortened: control.shortened,
      ray: unit(site.center, control.point) });
  }
  const sharedUnavailable = useCollectors && !feeders.length;
  const terminalArm = preset.arms === 3 ? site.stem : null;
  conflict ??= !unavailable.length && !sharedUnavailable && conflictingRamps(site, ramps);
  return { ramps, feeders, surfaceLinks, unavailable, handles, sharedUnavailable, terminalArm, conflict };
}

function crossingSegments(line, bounds) {
  return line.slice(1).flatMap((b, i) => {
    const a = line[i];
    const minX = Math.min(a.x, b.x), minY = Math.min(a.y, b.y);
    const maxX = Math.max(a.x, b.x), maxY = Math.max(a.y, b.y);
    if (bounds && (minX > bounds.maxX || maxX < bounds.minX || minY > bounds.maxY || maxY < bounds.minY)) return [];
    return [{ a, b, minX, minY, maxX, maxY }];
  });
}

export function interchangeCrossings(points, other, bounds) {
  return segmentCrossings(crossingSegments(points, bounds), crossingSegments(other, bounds));
}

function segmentCrossings(a, b, includeSkew = false) {
  const crossings = [];
  for (const x of a) for (const y of b) {
    if (x.minX > y.maxX || x.maxX < y.minX || x.minY > y.maxY || x.maxY < y.minY) continue;
    const crossing = intersection(x.a, x.b, y.a, y.b);
    if (!crossing || crossings.some(q => distance(q, crossing) < EPSILON)) continue;
    if (includeSkew) {
      const skew = Math.abs(cross(unit(x.a, x.b), unit(y.a, y.b)));
      crossings.push({ ...crossing, skew });
    } else crossings.push(crossing);
  }
  return crossings;
}

export const atRoad = (project, road, point) => nearestOnPoints(road.nodes.map(id => project.nodes[id]), point);
