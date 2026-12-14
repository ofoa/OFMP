import { transitionControlOptions } from '../geometry/alignment/transition-length.js';
import { radiusStep } from '../geometry/alignment/radius-step.js';
import {engineeringRadiusLabels} from './engineering-annotations.js';
import { category, addFeature } from '../model/model.js';
import { issueMarker } from '../render/issue-marker.js';
import { isRoad, isRail } from '../model/catalog.js';
import { engineeringBisectorSnap, isCircularGuide, guidePoint,
  arcSweep, angleOnArc } from
  '../geometry/engineering-alignment.js';
import { read } from '../entities/tag-keys.js';
import { solveEngineeringConnectors, guidePose, guideParameter,
  guideContains, extendGuideToContact, compareEngineeringCandidates } from
  '../geometry/engineering-connector.js';
import { assembleEngineeringRoute } from '../geometry/engineering-route.js';
import { engineeringTrafficScore, quickContinuationPreviews, quickGuide, quickRayEnd, quickSegment, quickSnap } from '../geometry/engineering-quick.js';
import { quickDraftGuides } from '../geometry/engineering-quick-guides.js';
import { RAILWAY_PRESETS, defaultRailwayPreset } from '../geometry/alignment/presets.js';
import { trimEngineeringGuide } from '../geometry/engineering-trim.js';
import { simplifyPolylinePoints } from '../geometry/simplify.js';
import { insertAt } from '../geometry/geometry.js';
import { bindSmartMemberEndpoint } from '../../smart-roads/model/member-attachments.js';
import { persistentSmartPart } from '../../smart-roads/model/smart-member.js';
import { nearestOnPoints } from '../geometry/line-math.js';
import { matchesKey } from '../input/bindings.js';
import { settings, autoSimplifyTolerance } from '../state/settings.js';
import { autoSimplifyControls } from './simplify-controls.js';
import {engineeringConstraints,setEngineeringConstraints} from '../model/engineering-constraints.js';
import { shortcutLabel } from './operation-hints.js';
import { lockIcon } from './icons.js';
import { circleCenters, circleConstruction } from '../geometry/circle-construction.js';
import { createRadiusPrompt, reverseRadiusInput, sizeRadiusInput, positionRadiusPrompt, circleDraftMarkup } from './circle-construction-ui.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function trimEngineeringTerminalOverlap(project, route, nearbyPaths, scope) {
  const points = route.slice();
  for (const start of [true, false]) {
    if (points.length <= 2) break;
    const a = start ? points[0] : points.at(-1),
      b = start ? points[1] : points.at(-2);
    const dx=b.x-a.x, dy=b.y-a.y, length=Math.hypot(dx,dy);
    if(length<1e-8)continue;
    const middle={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    const overlaps=nearbyPaths(middle,length/2+0.001,scope).some(feature=>{
      if(feature.geometry!=='line')return false;
      const nodes=feature.nodes.map(id=>project.nodes[id]);
      for(let i=1;i<nodes.length;i++){
        const c=nodes[i-1],d=nodes[i];if(!c||!d)continue;
        const cross=p=>Math.abs((p.x-a.x)*dy-(p.y-a.y)*dx)/length;
        if(cross(c)>1e-6||cross(d)>1e-6)continue;
        const along=p=>((p.x-a.x)*dx+(p.y-a.y)*dy)/length;
        const u=along(c),v=along(d);
        if(Math.min(length,Math.max(u,v))-Math.max(0,Math.min(u,v))>1e-6)return true;
      }
      return false;
    });
    if(overlaps)start?points.shift():points.pop();
  }
  return points;
}
export function distinctEngineeringCandidates(candidates) {
  const unique = [];
  const buckets = new Map();
  for (const candidate of candidates) {
    const first = candidate.contacts[0].point,
      x = Math.floor(first.x / 0.2), y = Math.floor(first.y / 0.2),
      group = `${candidate.kind}:${candidate.directions.join(':')}`,
      key = (a, b) => `${group}:${a}:${b}`;
    let duplicate = false;
    for (let dx = -1; dx <= 1 && !duplicate; dx++)
      for (let dy = -1; dy <= 1 && !duplicate; dy++)
        duplicate = (buckets.get(key(x + dx, y + dy)) || []).some(prior =>
          distance(prior.contacts[0].point, first) < 0.2 &&
          distance(prior.contacts[1].point, candidate.contacts[1].point) < 0.2 &&
          Math.abs((prior.pieces?.[1]?.length || 0) -
            (candidate.pieces?.[1]?.length || 0)) < 1 &&
          distance(prior.points[Math.floor(prior.points.length / 2)],
            candidate.points[Math.floor(candidate.points.length / 2)]) < 1);
    if (duplicate) continue;
    unique.push(candidate);
    const slot = key(x, y);
    if (!buckets.has(slot)) buckets.set(slot, []);
    buckets.get(slot).push(candidate);
  }
  return unique;
}
const positive = (angle) => (angle % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const pathData = (points) => points.map((p, i) =>
  `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
const arcPath = (guide) => {
  const a = guidePoint(guide, guide.startAngle),
    b = guidePoint(guide, guide.endAngle);
  return `M${a.x},${a.y}A${guide.radius},${guide.radius} 0 ` +
    `${arcSweep(guide) > Math.PI ? 1 : 0} ${guide.clockwise ? 1 : 0} ${b.x},${b.y}`;
};
const finitePoint = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const copyPoint = (p) => ({ x: p.x, y: p.y });
function transitionControlSelect(id, value, change) {
  const select = document.createElement('select');
  select.id = id;
  for (const [key, title] of transitionControlOptions) select.add(new Option(title, key));
  select.value = value;
  select.onchange = () => change(select.value);
  select.onkeydown = event => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || event.altKey) return;
    const index = event.key === 'Home' || event.key === 'ArrowUp' ? 0 : 1;
    event.preventDefault();
    if (select.selectedIndex === index) return;
    change(select.options[index].value);
    document.getElementById(id)?.focus({ preventScroll: true });
  };
  return select;
}

// CD 109 §4.13, with q = 0.6 and representative ramp speeds of 32, 46
// and 65 km/h. Round the resulting drawing lengths to the nearest 5 m.
const rampPresets = [
  ['ramp-tight', '紧凑匝道', 45, 25],
  ['ramp-normal', '一般匝道', 90, 40],
  ['ramp-direct', '直连匝道', 180, 55],
].map(([id, name, minimumRadius, maximumTransitionLength]) => ({
  id, name, minimumRadius, maximumTransitionLength, minimumTangent: 0,
  curvatureRate: 1 / (minimumRadius * maximumTransitionLength),
}));
const quickPresets = [...rampPresets, ...RAILWAY_PRESETS];
const createArc = (center, start, end) => {
  const startAngle = angle(center, start), endAngle = angle(center, end);
  return { type: 'arc', center: copyPoint(center), radius: distance(center, start),
    startAngle, endAngle, clockwise: positive(endAngle - startAngle) <= Math.PI };
};

// Selection tests the visible reference stroke, not its infinite support.
export function referenceTouchesBox(guide, box) {
  const inside = (p) => p.x >= box.x && p.x <= box.x2 &&
    p.y >= box.y && p.y <= box.y2;
  const segment = (a, b) => {
    let low = 0, high = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x2 - a.x],
      [-dy, a.y - box.y], [dy, box.y2 - a.y]]) {
      if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) low = Math.max(low, t);
      else high = Math.min(high, t);
      if (low > high) return false;
    }
    return true;
  };
  if (guide.type === 'line') return segment(guide.a, guide.b);
  if (guide.type === 'spiral' || guide.type === 'polyline') {
    const bounds = guidePointBounds(guide.points);
    if (bounds.x2 < box.x || bounds.x > box.x2 || bounds.y2 < box.y || bounds.y > box.y2) return false;
    for (let i = 1; i < guide.points.length; i++)
      if (segment(guide.points[i - 1], guide.points[i])) return true;
    return false;
  }
  if (!isCircularGuide(guide)) return false;
  const c = guide.center, r = guide.radius;
  if (guide.type === 'circle') {
    const dx = Math.max(box.x - c.x, 0, c.x - box.x2);
    const dy = Math.max(box.y - c.y, 0, c.y - box.y2);
    const far = Math.max(Math.hypot(box.x - c.x, box.y - c.y),
      Math.hypot(box.x2 - c.x, box.y - c.y),
      Math.hypot(box.x - c.x, box.y2 - c.y),
      Math.hypot(box.x2 - c.x, box.y2 - c.y));
    return Math.hypot(dx, dy) <= r && far >= r;
  }
  if (inside(guidePoint(guide, guide.startAngle)) ||
    inside(guidePoint(guide, guide.endAngle))) return true;
  const onArc = (p) => angleOnArc(guide, Math.atan2(p.y - c.y, p.x - c.x));
  for (const x of [box.x, box.x2]) {
    const squared = r * r - (x - c.x) ** 2;
    if (squared < 0) continue;
    const dy = Math.sqrt(squared);
    for (const y of [c.y - dy, c.y + dy])
      if (y >= box.y && y <= box.y2 && onArc({ x, y })) return true;
  }
  for (const y of [box.y, box.y2]) {
    const squared = r * r - (y - c.y) ** 2;
    if (squared < 0) continue;
    const dx = Math.sqrt(squared);
    for (const x of [c.x - dx, c.x + dx])
      if (x >= box.x && x <= box.x2 && onArc({ x, y })) return true;
  }
  return false;
}

// Keep generated-route ownership on the project so a later operation only
// examines paths made from the same guide, rather than searching the map.
export function attachEngineeringGeneratedEndpoints(p, created, guides,
  selectionOrder, scope, outputWidth, getFeatureById,
  nearbyPaths = () => []) {
  const related = new Set();
  const guideById = new Map(guides.map((guide) => [guide.id, guide]));
  const visit = (id) => {
    if (related.has(id)) return;
    const guide = guideById.get(id);
    if (!guide) return;
    related.add(id);
    if (guide.type === 'spiral') {
      visit(guide.from);
      visit(guide.to);
    }
  };
  for (const id of selectionOrder) visit(id);
  const supports = [...related].map((id) => guideById.get(id)).filter(
    (guide) => ['spiral', 'arc', 'circle'].includes(guide.type));
  const routes = (p.extensions ??= {}).engineeringRouteIndex ??=
    { road: {}, rail: {} };
  const index = routes[scope] ??= {};
  const tolerance = 0.5;
  for (const end of [0, created.nodes.length - 1]) {
    const oldId = created.nodes[end], q = p.nodes[oldId];
    if (!q) continue;
    let best = null;
    const candidates = new Map();
    for (const target of nearbyPaths(q, tolerance, scope))
      if (target?.id) candidates.set(target.id, target);
    for (const guide of supports)
      for (const id of index[guide.id] || []) {
        const target = getFeatureById(id);
        if (target) candidates.set(target.id, target);
      }
    for (const target of candidates.values()) {
      if (target.id === created.id || target.geometry !== 'line') continue;
      const nodes = target.nodes.map((nodeId) => p.nodes[nodeId]);
      if (nodes.some((node) => !node) || nodes.length < 2) continue;
      const hit = nearestOnPoints(nodes, q);
      if (hit && hit.d <= tolerance && (!best || hit.d < best.hit.d))
        best = { target, hit };
    }
    if (!best) continue;
    const shared = insertAt(p, best.target, best.hit);
    if (shared === created.nodes[end ? 0 : created.nodes.length - 1])
      continue;
    if (scope === 'road' && !created.extensions?.smartRoad?.enabled && persistentSmartPart(best.target)) {
      const point = p.nodes[shared];
      p.nodes[oldId] = { ...q, x: point.x, y: point.y };
      bindSmartMemberEndpoint(p, created, oldId, { road: best.target.id, node: shared });
      continue;
    }
    created.nodes[end] = shared;
    delete p.nodes[oldId];
  }
  created.extensions ??= {};
  created.extensions.engineeringGuideIds = supports.map((guide) => guide.id);
  for (const guide of supports) {
    const owners = index[guide.id] ??= [];
    if (!owners.includes(created.id)) owners.push(created.id);
  }
}

function guideHit(guides, point, tolerance, preferSpiral = false) {
  let best = null;
  const better = (guide, d) => !best ||
    d < best.distance - 1e-6 ||
    preferSpiral && guide.type === 'spiral' &&
      best.guide.type !== 'spiral' && d <= best.distance + tolerance * 0.2;
  for (const guide of guides) {
    if (guide.type === 'spiral' || guide.type === 'polyline') {
      const bounds = guidePointBounds(guide.points);
      if (point.x < bounds.x - tolerance || point.x > bounds.x2 + tolerance ||
          point.y < bounds.y - tolerance || point.y > bounds.y2 + tolerance) continue;
      for (let i = 1; i < guide.points.length; i++) {
        const a = guide.points[i - 1], b = guide.points[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.max(0, Math.min(1,
          ((point.x - a.x) * dx + (point.y - a.y) * dy) /
          Math.max(1e-12, dx * dx + dy * dy)));
        const nearest = { x: a.x + t * dx, y: a.y + t * dy };
        const d = distance(point, nearest);
        if (d <= tolerance && better(guide, d))
          best = { guide, point: nearest, distance: d };
      }
      continue;
    }
    let nearest, parameter;
    if (isCircularGuide(guide)) {
      parameter = angle(guide.center, point) * guide.radius;
      nearest = guidePose(guide, parameter);
      if (guide.type === 'arc') {
        const start = guidePoint(guide, guide.startAngle),
          end = guidePoint(guide, guide.endAngle);
        const onArc = (a) => guide.clockwise
          ? positive(a - guide.startAngle) <= arcSweep(guide) + 1e-7
          : positive(guide.startAngle - a) <= arcSweep(guide) + 1e-7;
        if (!onArc(parameter / guide.radius)) {
          nearest = distance(point, start) < distance(point, end) ? start : end;
          parameter = angle(guide.center, nearest) * guide.radius;
        }
      }
    } else {
      const dx = guide.b.x - guide.a.x, dy = guide.b.y - guide.a.y;
      const d = Math.hypot(dx, dy);
      if (d < 1e-9) continue;
      parameter = Math.max(0, Math.min(d, guideParameter(guide, point)));
      nearest = guidePose(guide, parameter);
    }
    const d = distance(point, nearest);
    if (d <= tolerance && better(guide, d))
      best = { guide, point: copyPoint(nearest), parameter, distance: d };
  }
  return best;
}

const pointBoundsCache = new WeakMap();
function guidePointBounds(points) {
  let bounds = pointBoundsCache.get(points);
  if (bounds) return bounds;
  bounds = { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity };
  for (const { x, y } of points) {
    bounds.x = Math.min(bounds.x, x);
    bounds.y = Math.min(bounds.y, y);
    bounds.x2 = Math.max(bounds.x2, x);
    bounds.y2 = Math.max(bounds.y2, y);
  }
  pointBoundsCache.set(points, bounds);
  return bounds;
}

const guideHandles = (guide) => guide.type === 'line'
  ? [{ key: 'a', point: guide.a }, { key: 'b', point: guide.b }]
  : guide.type === 'circle'
    ? [{ key: 'center', point: guide.center },
      { key: 'radius', point: guidePoint(guide, guide.radiusAngle ?? 0) }]
    : guide.type === 'arc'
      ? [{ key: 'center', point: guide.center },
        { key: 'start', point: guidePoint(guide, guide.startAngle) },
        { key: 'end', point: guidePoint(guide, guide.endAngle) }]
      : guide.kind === 'composite' && guide.center
        ? [{ key: 'centerArc', point: guide.center }]
        : (['double', 'multi'].includes(guide.kind) || guide.kind === 'quick' && guide.contacts)
        ? [...guide.contacts.map((contact, index) =>
          ({ key: `contact${index}`, point: contact.point })),
          ...(guide.kind === 'multi' && guide.controls?.[2]
            ? [{ key: 'middle', point: guide.controls[2] }] : [])] : [];

export function installEngineeringTool({
  map, point, getProject, getView, getScale, getActiveCategory, snapPoint,
  getContentRevision = () => 0,
  clearSnap, redrawOverlay = () => {}, findPathGuideAt = () => null,
  selectedPathGuides = () => [], pathGuideAlternatives = () => [],
  getFeatureById = () => null,
  deferSelectedGesture = () => false,
  drawLine = null,
  nearbyPaths = () => [],
  isSnapEnabled = () => true,
  snapTolerance = () => 12 / getScale(),
  setTool, edit, undoProject = () => {}, redoProject = () => {},
  connectRoad = () => {}, select, redraw, panels, notify, preferencesChanged=()=>{},
  additiveSelection = () => false,
  keepDrawnSelection = () => false,
  quickDirection = (_, target) => target,
  mobile = false,
}) {
  const toolbar = document.getElementById('engineeringOptions');
  const mainButton = document.getElementById('engineeringTool');
  const actionButtons = [...toolbar.querySelectorAll('[data-engineering-guide]')];
  const circleModeInput = document.getElementById('engineeringCircleMode');
  const arcModeInput = document.getElementById('engineeringArcMode');
  const status = document.getElementById('engineeringStatus');
  const { root: radiusPrompt, input: radiusInput } = createRadiusPrompt(map, '参考圆半径');
  const reversedRadius = () => settings(getProject()).engineeringReverseRadiusInput;
  reverseRadiusInput(radiusInput, reversedRadius);
  radiusPrompt.id = 'engineeringRadiusPrompt';
  const mobileRadius = document.documentElement.classList.contains('android-editor');
  let active = false, action = 'select', scope = 'road';
  let guides = [], selectionOrder = [], pending = [], cursor = null;
  let quickDraft = null, quickPreview = null, quickCursor = null, quickBranch = 'auto';
  let quickNextRadius = null;
  let previewFrame = 0, pendingQuickPointer = null;
  const referencePathCache = new WeakMap();
  let referencePaint = null;
  const referencePath = guide => {
    const shape = guide.points || guide.center || guide.a;
    const end = guide.b || guide.endAngle;
    const start = guide.startAngle, radius = guide.radius;
    const cached = referencePathCache.get(guide);
    if (cached?.shape === shape && cached.end === end && cached.start === start && cached.radius === radius && cached.clockwise === guide.clockwise)
      return cached.path;
    const path = guide.type === 'arc' ? arcPath(guide) :
      guide.type === 'circle' ? '' : pathData(guide.points || [guide.a, guide.b]);
    referencePathCache.set(guide, { shape, end, start, radius, clockwise: guide.clockwise, path });
    return path;
  };
  const draftGuideCache = new WeakMap();
  const draftGuide = piece => {
    const cached = draftGuideCache.get(piece);
    if (cached?.spacing === spacing) return cached.guide;
    const guide = quickGuide(piece, spacing);
    draftGuideCache.set(piece, { spacing, guide });
    return guide;
  };
  let guideProject = null;
  let circleMode = circleModeInput.value, arcMode = arcModeInput.value;
  let radiusOverride = null, dragging = null, suppressClick = false;
  let radiusFocusStage = '', radiusEditing = false, radiusInvalid = false;
  let candidates = [], candidateIndex = 0, candidatePair = null;
  let candidateBase = null;
  let candidateSession=null;
  let candidateSessionUndoLength=0;
  let issues = [], warnings = [], selectedCategory = 'motorway_link';
  let outputLocked = false, routeCache = null;
  const selectionPoints = new Map();
  const selectedRoute = () => routeCache ??= assembleEngineeringRoute(guides, selectionOrder, spacing, { selectionPoints });
  let expandedWarning = null;
  let solveTicket = 0, solving = false;
  let outputWidth = 3, spacing = 3;
  let minimumRadius = 30 * 30 / (127 * (0.06 + 0.15));
  let minimumSpiralLength = 0, maximumCurvatureRate = .5 / (30 / 3.6) ** 3;
  let transitionControl = 'rate', maximumTransitionLength = 30;
  const loadConstraints = () => {
    ({ minimumRadius, maximumCurvatureRate, transitionControl, maximumTransitionLength } =
      engineeringConstraints(getProject(), scope));
    minimumSpiralLength = 0;
  };
  const designConstraints = () => ({
    minimumRadius, minimumSpiralLength, maximumCurvatureRate, transitionControl, maximumTransitionLength,
  });
  const rememberedWidth = () => {
    const id = selectedCategory;
    const style = getProject().defaults?.[id]?.style || {};
    const catalog = getProject().styles?.[id] || {};
    return isRail(id) ? style.widthPx ?? catalog.widthPx ?? category(id).widthPx ?? 2
      : style.widthM ?? catalog.widthM ?? category(id).widthM ?? 3;
  };
  const syncOutputWidth = () => { outputWidth = rememberedWidth(); };
  let simplifyGenerated = true, ignoreDesignWarnings = false;
  let routeAttempted = false;
  let clipboard = null, pasteCount = 0;
  const undoStack = [], redoStack = [];
  const consume = (event) => {
    event.preventDefault(); event.stopImmediatePropagation();
  };
  const refresh = () => { redraw(); panels(); };
  const storedGuides = () => getProject().extensions?.engineeringGuides?.[scope] || [];
  const snapshot = () => structuredClone({ guides, selectionOrder, pending, action, quickDraft,
    circleMode, arcMode, radiusOverride, quickNextRadius, candidates, candidateIndex,
    candidatePair, candidateBase, issues, warnings, outputWidth, spacing,
    minimumRadius, minimumSpiralLength, maximumCurvatureRate, simplifyGenerated,
    ignoreDesignWarnings, routeAttempted });
  const record = () => { undoStack.push({ state: snapshot(), project: false,
    afterRevision: getContentRevision() });
    redoStack.length = 0; };
  const persist = (label) => {
    if(candidateSession)return;
    // Reference data belongs to one project instance. Undo/open can replace
    // that instance while this editor is alive; never write a stale UI copy.
    if (guideProject !== getProject()) { syncFromProject(); return; }
    const stored = engineeringConstraints(getProject(), scope);
    if (JSON.stringify(storedGuides()) === JSON.stringify(guides)) {
      if (stored.minimumRadius === minimumRadius && stored.maximumCurvatureRate === maximumCurvatureRate &&
        stored.transitionControl === transitionControl && stored.maximumTransitionLength === maximumTransitionLength) return;
      setEngineeringConstraints(getProject(), scope, designConstraints());
      preferencesChanged();
      return;
    }
    const applied = edit(() => {
      const storage = getProject().extensions.engineeringGuides ??= { road: [], rail: [] };
      storage[scope] = structuredClone(guides);
      setEngineeringConstraints(getProject(),scope,designConstraints());
    }, label);
    if (applied && undoStack.length) {
      undoStack.at(-1).project = true;
      undoStack.at(-1).afterRevision = getContentRevision();
    }
  };
  const restore = (state) => {
    const quickTool = action === 'quick' || state.action === 'quick';
    const preferences=[minimumRadius,minimumSpiralLength,maximumCurvatureRate,spacing,outputWidth,simplifyGenerated];
    ({ guides, selectionOrder, pending, action, quickDraft, circleMode, arcMode,
      radiusOverride, quickNextRadius, candidates, candidateIndex, candidatePair, candidateBase, issues,
      warnings, outputWidth, spacing, minimumRadius, minimumSpiralLength, maximumCurvatureRate,
      simplifyGenerated,
      ignoreDesignWarnings, routeAttempted } = structuredClone(state));
    [minimumRadius,minimumSpiralLength,maximumCurvatureRate,spacing,outputWidth,simplifyGenerated]=preferences;
    dragging = null;
    quickPreview = null; quickCursor = null;
    pendingQuickPointer = null;
    radiusInvalid = false;
    radiusFocusStage = '';
    radiusEditing = false;
    if (document.activeElement === radiusInput) radiusInput.blur();
    if (quickTool) setTool(action === 'quick' ? 'engineering' : 'select',
      false, { engineering: true });
    clearSnap(); updateChrome(); refresh();
  };
  async function undo() {
    if (!active || !undoStack.length) return false;
    if (undoStack.at(-1).afterRevision !== getContentRevision()) {
      undoStack.length = 0; redoStack.length = 0;
      return false;
    }
    const item = undoStack.pop();
    redoStack.push({ state: snapshot(), project: item.project,
      afterRevision: getContentRevision() });
    if (item.project) await undoProject();
    restore(item.state);
    if (undoStack.length) undoStack.at(-1).afterRevision = getContentRevision();
    redoStack.at(-1).afterRevision = getContentRevision();
    return true;
  }
  async function redo() {
    if (!active || !redoStack.length) return false;
    if (redoStack.at(-1).afterRevision !== getContentRevision()) {
      redoStack.length = 0;
      return false;
    }
    const item = redoStack.pop();
    undoStack.push({ state: snapshot(), project: item.project,
      afterRevision: getContentRevision() });
    if (item.project) await redoProject();
    restore(item.state);
    undoStack.at(-1).afterRevision = getContentRevision();
    if (redoStack.length) redoStack.at(-1).afterRevision = getContentRevision();
    return true;
  }
  function syncFromProject() {
    if (!active) return;
    candidateSession=null;
    loadConstraints();
    guideProject = getProject();
    guides = structuredClone(storedGuides());
    selectionOrder = selectionOrder.filter((id) =>
      guides.some((guide) => guide.id === id));
    candidates = []; candidatePair = null; candidateBase = null;
    issues = []; warnings = [];
    undoStack.length = 0; redoStack.length = 0;
    updateChrome(); refresh();
  }
  function updateChrome() {
    routeCache = null;
    referencePaint = null;
    if (active) syncOutputWidth();
    toolbar.hidden = !active;
    mainButton.classList.toggle('active', active);
    mainButton.setAttribute('aria-pressed', String(active));
    for (const button of actionButtons)
      button.classList.toggle('active', button.dataset.engineeringGuide === action);
    circleModeInput.hidden = action !== 'circle';
    circleModeInput.value = circleMode;
    arcModeInput.hidden = action !== 'arc';
    arcModeInput.value = arcMode;
    document.getElementById('engineeringPhase').textContent =
      { select: '编辑参考元素', box: '框选参考元素', line: '绘制线段', circle: '绘制圆',
        arc: '绘制圆弧', quick: '快捷绘制', spiral: '连接两个元素', trim: '修剪参考元素',
        path: '选择要生成路径的参考元素' }[action];
    updateStatus();
    radiusPrompt.hidden = !active ||
      !mobileRadiusReady() && !keepQuickRadius() && (!radiusStage() || !cursor);
  }
  function updateStatus() {
    const message = action === 'quick'
      ? (quickPreview?.segment?.fallback === 'projected' && quickPreview.starts.length
        ? '沿当前线形延伸，终点未吸附'
        : quickPreview?.segment?.rate
          ? `曲率变化率 ${Number((quickPreview.segment.rate * 1e6).toFixed(2))} × 10⁻⁶ m⁻²` : '')
      : currentIssues()[0]?.message || (solving ? '正在求解可见线段…' : '');
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
  }
  function setAction(next) {
    if (mobile && ['line', 'circle', 'arc', 'quick'].includes(next)) select([]);
    if(candidateSession){guides=structuredClone(candidateSession);candidateSession=null;undoStack.length=candidateSessionUndoLength;redoStack.length=0;}
    solveTicket++; solving = false;
    if (action !== next || pending.length) record();
    action = next; pending = []; radiusOverride = null;
    quickDraft = null; quickPreview = null; quickCursor = null; pendingQuickPointer = null;
    quickNextRadius = null;
    quickBranch = 'auto';
    radiusEditing = false; radiusInvalid = false; radiusFocusStage = '';
    cursor = null; dragging = null; suppressClick = false;
    candidatePair = null; candidateBase = null;
    candidates = []; issues = []; warnings = [];
    routeAttempted = false;
    if (action !== 'select' && !(keepDrawnSelection() && ['line', 'circle', 'arc'].includes(action)))
      selectionOrder = [];
    clearSnap();
    setTool(['select', 'path'].includes(action) ? 'select' : 'engineering',
      false, { engineering: true });
    map.style.cursor = action === 'select' ? 'default' : 'crosshair';
    updateChrome(); refresh();
    const tab = document.querySelector('#properties [data-tab=engineering]');
    if (tab && !tab.classList.contains('active')) tab.click();
  }
  function begin() {
    if (active) { close(); return; }
    const currentCategory = getActiveCategory();
    if (!outputLocked) selectedCategory = currentCategory;
    if (category(selectedCategory)?.geometry !== 'line')
      return notify('请先选择道路或铁路图层');
    scope = isRail(selectedCategory) ? 'rail' : 'road';
    loadConstraints();
    ignoreDesignWarnings = !!getProject().extensions?.display?.engineeringIgnoreWarnings;
    guides = structuredClone(storedGuides());
    guideProject = getProject();
    selectionOrder = []; pending = []; candidates = []; issues = []; warnings = [];
    undoStack.length = 0; redoStack.length = 0;
    syncOutputWidth();
    active = true;
    action = 'select';
    setTool('select', false, { engineering: true, preserveSelection: mobile }); updateChrome(); refresh();
  }
  function startQuick() {
    if (!active) begin();
    if (active) setAction('quick');
  }
  function onLayerChange(id, update = true) {
    if (!active || outputLocked || selectedCategory === id) return;
    selectedCategory = id;
    if(candidateSession)setAction('select');
    solveTicket++; solving = false;
    const nextScope = category(id)?.geometry !== 'line' ? scope : isRail(id) ? 'rail' : 'road';
    if (nextScope !== scope) {
      scope = nextScope;
      loadConstraints();undoStack.length=0;redoStack.length=0;
      guides = structuredClone(storedGuides());
      selectionOrder = []; candidates = []; candidatePair = null;
      candidateBase = null; pending = [];
      quickDraft = null; quickPreview = null; quickCursor = null;
      quickNextRadius = null; pendingQuickPointer = null;
      radiusOverride = null; radiusEditing = false; radiusInvalid = false; radiusFocusStage = '';
    }
    updateChrome();
    if (update) refresh();
    return true;
  }
  function close() {
    if(candidateSession)setAction('select');
    solveTicket++; solving = false;
    active = false; action = 'select'; dragging = null;
    quickDraft = null; quickPreview = null; quickCursor = null;
    quickNextRadius = null; pendingQuickPointer = null;
    pending = []; candidates = []; candidateBase = null;
    radiusOverride = null; radiusEditing = false;
    radiusInvalid = false; radiusFocusStage = '';
    selectionOrder = [];
    issues = []; warnings = []; clearSnap();
    map.style.cursor = 'default';
    setTool('select', false, { engineering: true }); updateChrome(); refresh();
  }
  function selectedReferences() {
    return selectionOrder.map((id) => guides.find((guide) => guide.id === id))
      .filter(Boolean);
  }
  function selectGuide(id, additive = false) {
    solveTicket++; solving = false;
    if (!additive) { selectionOrder = []; select([]); }
    if (selectionOrder.includes(id)) {
      if (additive) selectionOrder = selectionOrder.filter((item) => item !== id);
    } else selectionOrder.push(id);
    issues = []; routeAttempted = false;
    updateChrome(); refresh();
  }
  function currentIssues() {
    const invalid = guides.filter((guide) => guide.type === 'spiral' &&
      guide.invalid).map((guide) => ({ point: guide.contacts?.[0]?.point || guide.points[0],
      message: '此位置暂时无法求解缓和曲线' }));
    const route = routeAttempted && selectionOrder.length
      ? selectedRoute().issues : [];
    return [...invalid, ...route, ...issues];
  }
  function currentWarnings() {
    if (ignoreDesignWarnings) { expandedWarning = null; return []; }
    const quickMinimum = quickSettings().radius;
    const designWarnings = guides.filter((guide) => !guide.invalid)
      .flatMap((guide) => isCircularGuide(guide)
        ? radiusWarnings(guide, guide.quick ? quickMinimum : minimumRadius)
        : guide.type === 'spiral' ? (guide.warnings || []).map((message) =>
          ({ point: guide.contacts?.[0]?.point || guide.points[0], message })) : []);
    const routeWarnings = routeAttempted && selectionOrder.length
      ? selectedRoute().warnings : [];
    const result = [...designWarnings, ...routeWarnings.filter((warning) =>
      !designWarnings.some((entry) => entry.message === warning.message &&
        distance(entry.point, warning.point) < 1e-5))];
    if (expandedWarning && !result.some((entry) =>
      `${entry.point.x}:${entry.point.y}:${entry.message}` === expandedWarning))
      expandedWarning = null;
    return result;
  }
  function radiusWarnings(guide, threshold) {
    if (!isCircularGuide(guide) || guide.radius >= threshold - 1e-7) return [];
    return [{ point: guidePoint(guide, guide.type === 'arc'
      ? guide.startAngle + (guide.clockwise ? 1 : -1) * arcSweep(guide) / 2 : 0),
    message: `半径 ${guide.radius.toFixed(1)} m 小于最小半径 ${threshold.toFixed(1)} m` }];
  }
  function materialize(hit) {
    if (!hit.guide.invisible) return hit.guide;
    const existing = guides.find((guide) => guide.id === hit.guide.id);
    if (existing) return existing;
    record();
    const guide = { ...structuredClone(hit.guide), invisible: false,
      sourcePath: hit.guide.id, sourceDirection: hit.direction || null };
    guides.push(guide);
    persist('提取工程参考线段');
    return guide;
  }
  function resolveHit(q) {
    const reference = guideHit(guides, q, 13 / getScale());
    const path = findPathGuideAt(q, 13 / getScale(), scope);
    if (path && (!reference || path.distance < reference.distance))
      return { ...path, guide: materialize(path) };
    return reference;
  }
  const analyticGuide = (guide) => guide.supportOriginal
    ? { ...guide, ...structuredClone(guide.supportOriginal) } : guide;
  function setCandidate(index) {
    const chosen = candidates[index];
    if (!chosen || !candidatePair) return;
    const [firstId, secondId] = candidatePair;
    const first = guides.find((guide) => guide.id === firstId);
    const second = guides.find((guide) => guide.id === secondId);
    if (!first || !second) return;
    record();
    if (chosen.supportPair) candidateBase = Object.fromEntries(
      chosen.supportPair.map((guide) => [guide.id, structuredClone(guide)]));
    candidateIndex = index;
    for (const guide of [first, second]) {
      const base = candidateBase?.[guide.id];
      if (!base) continue;
      if (!guide.supportOriginal && (guide.type === 'line' || guide.type === 'arc'))
        guide.supportOriginal = guide.type === 'line'
          ? { a: copyPoint(base.a), b: copyPoint(base.b) }
          : { startAngle: base.startAngle, endAngle: base.endAngle,
            clockwise: base.clockwise };
      if (guide.type === 'line') {
        guide.a = copyPoint(base.a); guide.b = copyPoint(base.b);
        if (base.sourcePath) guide.sourcePath = base.sourcePath;
        if (base.sourcePoints) guide.sourcePoints = structuredClone(base.sourcePoints);
        if (base.sourcePath) guide.supportOriginal =
          { a: copyPoint(base.a), b: copyPoint(base.b) };
      } else if (guide.type === 'arc') {
        guide.startAngle = base.startAngle;
        guide.endAngle = base.endAngle;
        guide.clockwise = base.clockwise;
      }
    }
    for (const [guide, contact] of [[first, chosen.contacts[0]],
      [second, chosen.contacts[1]]]) {
      if (guide.type === 'circle' || guide.type === 'spiral' ||
        guideContains(guide, contact.parameter)) continue;
      const start = guide.type === 'line'
        ? contact.parameter < 0
        : distance(contact.point, guidePoint(guide, guide.startAngle)) <
          distance(contact.point, guidePoint(guide, guide.endAngle));
      Object.assign(guide, extendGuideToContact(guide, contact, start));
    }
    const existing = guides.find((guide) => guide.type === 'spiral' &&
      guide.from === firstId && guide.to === secondId &&
      selectionOrder.includes(guide.id));
    const connector = { id: existing?.id || crypto.randomUUID(),
      type: 'spiral', from: firstId, to: secondId,
      kind: chosen.kind, directions: chosen.directions,
      contacts: chosen.contacts, pieces: chosen.pieces, points: chosen.points,
      startPose: chosen.startPose,
      controls: chosen.controls, center: chosen.center, radius: chosen.radius,
      warnings: chosen.warnings };
    if (existing) Object.assign(existing, connector);
    else guides.push(connector);
    selectionOrder = [connector.id];
    pending = []; action = 'select';
    setTool('select', false, { engineering: true });
    issues = []; warnings = chosen.warnings.map((message) =>
      ({ point: chosen.contacts[0].point, message }));
    persist('创建或调整工程缓和曲线');
    updateChrome(); refresh();
  }
  function connectSelected() {
    let selected = selectedReferences();
    if (selected.length < 2) {
      const paths = selectedPathGuides();
      for (const hit of paths) {
        if (selected.some((item) => item.id === hit.guide.id)) continue;
        const guide = materialize(hit);
        selectionOrder.push(guide.id);
        selected.push(guide);
        pending.push({ guideId: guide.id, point: copyPoint(hit.point) });
        if (selected.length === 2) break;
      }
    }
    if (selected.length !== 2) return false;
    const [first, second] = selected;
    if (first.type === 'polyline' || second.type === 'polyline') {
      const guide = first.type === 'polyline' ? first : second;
      issues = [{ point: guide.points[Math.floor(guide.points.length / 2)],
        message: '修剪后的曲线请先生成普通路径，再选取局部线段建立新连接' }];
      updateChrome(); refresh();
      return true;
    }
    const supportA = analyticGuide(first), supportB = analyticGuide(second);
    const p0 = pending[0]?.guideId === first.id ? pending[0].point :
      supportA.type === 'line' ? supportA.b :
        supportA.type === 'spiral' ? supportA.points.at(-1) :
        guidePoint(supportA, supportA.type === 'arc' ? supportA.endAngle : 0);
    const p1 = pending[1]?.guideId === second.id ? pending[1].point :
      supportB.type === 'line' ? supportB.a :
        supportB.type === 'spiral' ? supportB.points[0] :
        guidePoint(supportB, supportB.type === 'arc' ? supportB.startAngle : Math.PI);
    const variants = (guide) => guide.sourcePath
      ? [guide, ...pathGuideAlternatives(guide.sourcePath, scope)
        .filter((hit) => hit.guide.id !== guide.sourcePath)
        .map((hit) => ({ ...hit.guide, id: guide.id,
          sourcePath: hit.guide.id, sourceDirection: guide.sourceDirection }))]
      : [guide];
    const proximity = (guide, q) => guide.type === 'line'
      ? nearestOnPoints([guide.a, guide.b], q)?.d ?? Infinity : 0;
    const ordered = (guide, q) => {
      const [clicked, ...alternatives] = variants(guide);
      return [clicked, ...alternatives.sort((a, b) => proximity(a, q) - proximity(b, q))];
    };
    const firstVariants = ordered(supportA, p0), secondVariants = ordered(supportB, p1);
    // Search the clicked pair and its closest neighbours first. The old
    // row-major scan exhausted one entire path before trying a nearby pair.
    function* localPairs() {
      for (let sum = 0; sum < firstVariants.length + secondVariants.length - 1; sum++)
        for (let i = Math.max(0, sum - secondVariants.length + 1); i <= Math.min(sum, firstVariants.length - 1); i++)
          yield [firstVariants[i], secondVariants[sum - i]];
    }
    const pairCount = firstVariants.length * secondVariants.length, pairs = localPairs();
    if(!candidateSession){candidateSession=structuredClone(guides);candidateSessionUndoLength=undoStack.length;}
    const ticket = ++solveTicket;
    candidates = [];
    candidatePair = [first.id, second.id]; candidateIndex = 0;
    candidateBase = Object.fromEntries([supportA, supportB].map((guide) =>
      [guide.id, structuredClone(guide)]));
    const solvePair = ([a, b]) => {
      const options = solveEngineeringConnectors(a, b, p0, p1,
        { spacing, ...designConstraints() });
      const supportPair = [structuredClone(a), structuredClone(b)];
      for (const option of options)
        candidates.push({ ...option, supportPair,
          clickedSupportCount: Number(a === supportA) + Number(b === supportB) });
    };
    const finish = () => {
      if (ticket !== solveTicket) return;
      solving = false;
      candidates.sort(compareEngineeringCandidates);
      candidates = distinctEngineeringCandidates(candidates);
      if (candidates.length) setCandidate(0);
      else {
        issues = [{ point: p0, message: '此处没有找到可用的欧拉连接' },
          { point: p1, message: '请点选参考元素上的其他位置' }];
        updateChrome(); refresh();
      }
    };
    if (pairCount <= 2) {
      for (let index = 0; index < pairCount; index++)
        solvePair(pairs.next().value);
      finish();
    } else {
      solving = true;
      updateChrome(); refresh();
      let index = 0;
      const step = () => {
        if (ticket !== solveTicket) return;
        const started = performance.now();
        do { solvePair(pairs.next().value); index++; }
        while (index < pairCount && performance.now() - started < 8);
        if (index < pairCount && (index < 24 || !candidates.some((item) => item.hasBothContacts))) {
          status.textContent = `正在求解可见线段 ${index}/${pairCount}…`;
          setTimeout(step, 0);
        }
        else finish();
      };
      setTimeout(step, 0);
    }
    return true;
  }
  function generatePath() {
    if(candidateSession){candidateSession=null;persist('确认工程缓和曲线');}
    // The output layer is the layer selected at the moment of generation.
    // Engineering can stay open while the layer picker changes active; using
    // the category captured on entry silently produced the previous layer's
    // road type.
    const currentCategory = outputLocked ? selectedCategory : getActiveCategory?.();
    if (category(currentCategory)?.geometry !== 'line') {
      notify('请选择线图层生成工程路径');
      return false;
    }
    {
      selectedCategory = currentCategory;
      const nextScope = isRail(selectedCategory) ? 'rail' : 'road';
      if (nextScope !== scope) {
        scope = nextScope;
        loadConstraints();undoStack.length=0;redoStack.length=0;
        guides = structuredClone(storedGuides());
        selectionOrder = selectionOrder.filter((id) => guides.some((guide) => guide.id === id));
      }
    }
    syncOutputWidth();
    const route = selectedRoute();
    issues = []; routeAttempted = true;
    if (!route.points.length) { updateChrome(); refresh(); return false; }
    record();
    let created = null;
    if (edit(() => {
      const tolerance = autoSimplifyTolerance(getProject());
      const quick = selectedReferences().every((guide) => guide.quick);
      let trimmed = quick ? route.points :
        trimEngineeringTerminalOverlap(getProject(), route.points, nearbyPaths, scope);
      let trafficOriented = quick;
      if (!quick && isRoad(selectedCategory)) {
        const drivingSide = settings(getProject()).drivingSide;
        let score = 0;
        for (const atStart of [true, false]) {
          const end = atStart ? trimmed[0] : trimmed.at(-1);
          const inside = atStart ? trimmed.slice(1) : trimmed.slice(0, -1).reverse();
          const hit = findPathGuideAt(end, 0.5, 'road');
          if (!hit) continue;
          const travel = atStart ? angle(end, inside[0]) : angle(inside[0], end);
          const heading = angle(hit.guide.a, hit.guide.b);
          const sign = Math.cos(travel - heading) >= 0 ? 1 : -1;
          score += engineeringTrafficScore({ ...end, angle: heading + (sign < 0 ? Math.PI : 0),
            road: true, flow: hit.direction && sign * hit.direction }, inside, drivingSide);
        }
        if (score < 0) trimmed = [...trimmed].reverse();
        trafficOriented = score !== 0;
      }
      const points = simplifyGenerated
        ? simplifyPolylinePoints(trimmed, tolerance) : trimmed;
      // Use the same line creation path as ordinary drawing.  The active
      // layer's remembered smart-road profile, direction, width and other
      // defaults are therefore applied at creation time instead of being
      // frozen when Engineering was entered.
      created = drawLine
        ? drawLine(points, selectedCategory)
        : addFeature(getProject(), selectedCategory, points);
      if (trafficOriented && isRoad(selectedCategory) && read(created, { kind: 'tag', key: 'oneway', defaultValue: 'no' }) === '-1')
        created.nodes.reverse();
      attachEngineeringGeneratedEndpoints(getProject(), created, guides,
        route.guideIds || selectionOrder, scope, outputWidth, getFeatureById, nearbyPaths);
      if (isRoad(selectedCategory)) connectRoad(created);
      select([created.id]);
    }, '生成工程线路')) {
      undoStack.at(-1).project = true;
      undoStack.at(-1).afterRevision = getContentRevision();
      selectionOrder = [];
      routeAttempted = false;
      action = 'select';
      setTool('select', false, { engineering: true }); updateChrome(); refresh();
      return true;
    }
    undoStack.pop();
    return false;
  }

  function quickSettings() {
    const custom = getProject().extensions?.engineeringSettings?.[scope]?.quick || {};
    const fallback = scope === 'road' ? rampPresets[1] :
      quickPresets.find((preset) => preset.id === defaultRailwayPreset(selectedCategory));
    const profile = quickPresets.find(preset => preset.id === custom.preset) || fallback;
    return { preset: custom.preset ?? fallback.id,
      radius: custom.radius ?? fallback.minimumRadius,
      radiusStep: Object.hasOwn(custom, 'radiusStep') ? custom.radiusStep : custom.preset === 'custom' ? null : profile.radiusStep ?? null,
      rate: custom.rate ?? fallback.curvatureRate,
      transitionControl: custom.transitionControl ?? 'rate',
      maximumTransitionLength: custom.maximumTransitionLength ?? fallback.maximumTransitionLength,
      tangent: rampPresets.some((preset) => preset.id === custom.preset)
        ? 0 : custom.tangent ?? fallback.minimumTangent,
      autoPath: custom.autoPath !== false,
      branch: quickBranch,
      drivingSide: settings(getProject()).drivingSide };
  }
  function updateQuickSettings(values, refreshPanel = true) {
    setEngineeringConstraints(getProject(), scope, { quick: { ...quickSettings(), ...values } });
    preferencesChanged();
    if (quickCursor) previewQuick(quickCursor);
    if (refreshPanel) refresh(); else redraw();
  }
  function quickTarget(raw) {
    if (!isSnapEnabled()) { clearSnap(); return { point: raw, poses: [] }; }
    const tolerance = snapTolerance();
    const reference = guideHit(guides.filter((guide) =>
      !guide.invalid && !guide.invisible &&
      (guide.type === 'line' || isCircularGuide(guide) ||
        guide.type === 'spiral' && guide.pieces?.length)), raw, tolerance);
    const path = findPathGuideAt(raw, tolerance, null, selectedCategory);
    const hit = reference && (!path || reference.distance <= path.distance +
      (reference.guide.type === 'line' ? 0 : Math.min(0.15, tolerance / 5))) ? reference : path;
    if (!hit) return { point: snapPoint(raw, guides, 'line', selectedCategory), poses: [] };
    clearSnap();
    let parameter = hit.parameter ?? guideParameter(hit.guide, hit.point);
    if (hit.guide.type === 'spiral') {
      const length = hit.guide.pieces.reduce((sum, piece) => sum + piece.length, 0);
      for (let i = 0; i < 6; i++) {
        const pose = guidePose(hit.guide, parameter);
        const dx = pose.x - raw.x, dy = pose.y - raw.y;
        const c = Math.cos(pose.angle), s = Math.sin(pose.angle);
        const step = (dx * c + dy * s) / (1 + pose.curvature * (dy * c - dx * s));
        if (!Number.isFinite(step) || Math.abs(step) < 1e-7) break;
        parameter = Math.max(0, Math.min(length, parameter - step));
      }
    }
    const poses = [1, -1].flatMap((sign) => {
      const pose = guidePose(hit.guide, parameter, sign);
      return pose ? [{ ...pose, road: !!hit.road,
        flow: hit.direction ? hit.direction * sign : 0,
        contact: { guide: hit.guide, parameter, direction: sign, sourceDirection: hit.direction } }] : [];
    });
    return { point: poses.length ? copyPoint(poses[0]) : hit.point, poses };
  }
  function previewQuick(raw) {
    if (quickDraft?.points.length) raw = quickDirection(quickDraft.points.at(-1), raw);
    quickCursor = raw;
    const target = quickTarget(raw);
    const options = quickSettings();
    const last = quickDraft?.pieces.at(-1);
    const starts = last ? [last.end] : quickDraft?.starts || [];
    const snapping = isSnapEnabled();
    if (!target.poses.length && starts.length && radiusOverride !== 'straight' && (snapping || radiusOverride)) {
      const picked = quickSnap(starts, raw, options,
        radiusOverride ? Infinity : snapTolerance(), radiusOverride);
      if (picked && (radiusOverride || picked.d < distance(raw, target.point) ||
          !target.point.kind)) {
        target.point = picked;
        clearSnap();
      }
    }
    const context = [options.radius, options.radiusStep, options.rate, options.transitionControl, options.maximumTransitionLength, options.tangent, options.branch,
      options.drivingSide, radiusOverride, snapping].join(':');
    const movement = quickPreview?.raw ? distance(raw, quickPreview.raw) : Infinity;
    const tracking = context === quickPreview?.context && movement <= 18 / getScale()
      ? { route: quickPreview.segment, movement, tolerance: 4 / getScale(),
        endpointTolerance: 2 / getScale() } : null;
    const segment = quickDraft && quickSegment(quickDraft.points.at(-1), starts,
      target.point, target.poses, options, radiusOverride, last, tracking);
    const references = segment?.pieces.map(draftGuide) || [];
    quickPreview = { point: segment?.end ?? target.point, starts: target.poses,
      segment, references, options, context, raw };
    cursor = quickPreview.point;
  }
  function quickContact(endpoint, poses) {
    for (const pose of poses) {
      const contact = pose?.contact;
      if (!contact) continue;
      const parameter = guideParameter(contact.guide, endpoint);
      const onGuide = guidePose(contact.guide, parameter, contact.direction);
      if (onGuide && distance(onGuide, endpoint) < 1e-4 &&
          Math.cos(onGuide.angle - endpoint.angle) > 1 - 1e-8 &&
          guideContains(contact.guide, parameter, 1e-4)) return { ...contact, parameter };
    }
    return null;
  }
  function placeQuick(raw) {
    pendingQuickPointer = null;
    if (quickDraft && distance(quickDraft.lastRaw, raw) < 1e-6) return;
    previewQuick(raw);
    if (!quickDraft) {
      record();
      quickDraft = { points: [copyPoint(quickPreview.point)], starts: quickPreview.starts, pieces: [], lastRaw: raw };
    } else if (quickPreview.segment && !radiusInvalid) {
      record();
      const previous = quickPreview.segment.previous;
      if (previous) {
        quickDraft.pieces[quickDraft.pieces.length - 1] = previous;
        quickDraft.points[quickDraft.points.length - 1] = copyPoint(previous.end);
      }
      quickDraft.points.push(copyPoint(quickPreview.point));
      const segment = quickPreview.segment;
      if (!quickDraft.pieces.length) {
        const first = segment.pieces[0].start;
        quickDraft.startContact = quickContact(first, [segment.source, first, ...quickDraft.starts]);
      }
      quickDraft.endContact = quickContact(segment.end, [segment.target, ...quickPreview.starts]);
      quickDraft.pieces.push(...segment.pieces);
      quickDraft.lastRaw = raw;
      radiusOverride = quickNextRadius; radiusEditing = quickNextRadius !== null;
      quickNextRadius = null;
      radiusInvalid = false; radiusFocusStage = '';
      quickPreview = { point: quickDraft.points.at(-1), references: [] };
      if (radiusEditing) {
        radiusInput.value = String(radiusOverride);
        radiusFocusStage = radiusStageKey();
        radiusInput.focus({ preventScroll: true });
        const caret = reversedRadius() ? 0 : radiusInput.value.length;
        radiusInput.setSelectionRange(caret, caret);
        sizeRadiusInput(radiusInput);
      } else if (document.activeElement === radiusInput) radiusInput.blur();
      if (quickBranch !== 'auto') { quickBranch = 'auto'; panels(); }
    }
    updateChrome(); updateRadiusPrompt(); redraw();
  }
  function finishQuick() {
    if (!quickDraft?.pieces.length) { setAction('select'); return; }
    const pathContact = (endpoint, prior) => {
      if (prior) return prior;
      const hit = findPathGuideAt(endpoint, 1e-4, null, selectedCategory);
      if (!hit || distance(hit.point, endpoint) >= 1e-4) return null;
      const parameter = guideParameter(hit.guide, endpoint);
      const pose = guidePose(hit.guide, parameter);
      const direction = Math.cos(pose.angle - endpoint.angle) < 0 ? -1 : 1;
      return quickContact(endpoint, [{ contact: {
        guide: hit.guide, parameter, direction, sourceDirection: hit.direction,
      } }]);
    };
    const { pieces } = quickDraft;
    const { created, route } = quickDraftGuides(pieces,
      pathContact(pieces[0].start, quickDraft.startContact),
      pathContact(pieces.at(-1).end, quickDraft.endContact), guides, spacing, () => crypto.randomUUID());
    // Draft history is local. Commit the references as one document edit.
    while (undoStack.at(-1)?.state.action === 'quick' && !undoStack.at(-1).project)
      undoStack.pop();
    action = 'select'; quickDraft = null; quickPreview = null; quickCursor = null;
    quickNextRadius = null;
    radiusOverride = null; radiusEditing = false; radiusInvalid = false; radiusFocusStage = '';
    record();
    guides.push(...created);
    selectionOrder = route;
    clearSnap();
    setTool('select', false, { engineering: true, deferRender: true });
    map.style.cursor = 'default';
    persist('快捷绘制工程线形');
    updateChrome(); refresh();
    if (quickSettings().autoPath) generatePath();
  }

  function radiusStage() {
    return action === 'quick' && !!quickPreview?.segment ||
      action === 'circle' && (circleMode === 'center-radius' && pending.length === 1 ||
      circleMode === 'three-point' && pending.length === 2) ||
      action === 'arc' && (arcMode === 'center-start-end' && pending.length === 1 ||
        arcMode === 'start-center-end' && pending.length === 1 ||
        arcMode === 'start-end-radius' && pending.length === 2);
  }
  function radiusGeometry(q) {
    if (!radiusStage() || !q) return null;
    if (action === 'quick') {
      const arc = quickPreview.references.find((guide) => guide.type === 'arc');
      if (arc) return { ...arc, radialPoint: guidePoint(arc, arc.endAngle), invalid: false };
      const anchor = { x: q.x + 24 / getScale(), y: q.y - 24 / getScale() };
      return { center: anchor, radialPoint: anchor, radius: null };
    }
    if (action === 'circle') return circleConstruction(pending, q, circleMode, radiusOverride);
    let center, radius, radialPoint, invalid = false;
    if (arcMode === 'center-start-end') {
      center = pending[0]; radius = radiusOverride ?? distance(center, q);
      const direction = distance(center, q);
      radialPoint = direction > 1e-9
        ? { x: center.x + (q.x - center.x) * radius / direction,
          y: center.y + (q.y - center.y) * radius / direction }
        : { x: center.x + radius, y: center.y };
    } else if (arcMode === 'start-center-end') {
      radialPoint = pending[0];
      const d = distance(radialPoint, q);
      radius = radiusOverride ?? d;
      center = d > 1e-9 ? { x: radialPoint.x +
        (q.x - radialPoint.x) * radius / d,
      y: radialPoint.y + (q.y - radialPoint.y) * radius / d } : q;
    } else {
      const a = pending[0], b = pending[1];
      radius = radiusOverride ?? Math.max(distance(a, b) / 2, distance(a, q));
      center = circleCenters(a, b, radius)
        .sort((left, right) => distance(left, q) - distance(right, q))[0];
      if (!center) {
        const fallback = Math.max(distance(a, b) / 2, distance(a, q));
        center = circleCenters(a, b, fallback)[0];
        radius = fallback;
        invalid = true;
      }
      radialPoint = a;
    }
    return center && radius >= 0.2 && radius <= 1e8
      ? { center, radius, radialPoint, invalid } : null;
  }
  function keepQuickRadius() {
    return action === 'quick' && !!quickDraft &&
      !!radiusFocusStage && (radiusEditing || document.activeElement === radiusInput);
  }
  function mobileRadiusReady() {
    return mobileRadius && (radiusStage() ||
      action === 'quick' && !!(quickDraft?.pieces.length || quickDraft?.starts?.length));
  }
  function updateRadiusPrompt() {
    const geometry = radiusGeometry(cursor);
    if (keepQuickRadius() && (radiusEditing || !geometry)) {
      radiusPrompt.hidden = false;
      radiusPrompt.classList.toggle('invalid', radiusInvalid);
      return;
    }
    radiusPrompt.hidden = !geometry && !mobileRadiusReady();
    if (!geometry) {
      if (!radiusPrompt.hidden) {
        if (!radiusEditing) radiusInput.value = '';
        sizeRadiusInput(radiusInput);
      } else {
        radiusFocusStage = '';
        radiusEditing = false;
      }
      return;
    }
    radiusPrompt.classList.toggle('invalid', radiusInvalid || geometry.invalid);
    positionRadiusPrompt(radiusPrompt, geometry, getView(), getScale());
    if (action === 'quick') {
      const clamp = (coordinate, limit) => `${Math.max(35, Math.min(limit - 35, parseFloat(coordinate)))}px`;
      radiusPrompt.style.left = clamp(radiusPrompt.style.left, map.clientWidth);
      radiusPrompt.style.top = clamp(radiusPrompt.style.top, map.clientHeight);
    }
    if (!radiusEditing) {
      const wasSelected = document.activeElement === radiusInput &&
        radiusInput.selectionStart === 0 &&
        radiusInput.selectionEnd === radiusInput.value.length;
      const radius = radiusOverride ?? geometry.radius;
      const value = Number.isFinite(radius) ? radius.toFixed(2) : '';
      const entry = action === 'quick' && (quickNextRadius !== null || radiusOverride === 'straight')
        ? `${Number.isFinite(radiusOverride) ? radiusOverride : ''} ${quickNextRadius ?? ''}` : value;
      if (radiusInput.value !== entry) radiusInput.value = entry;
      if (wasSelected) radiusInput.select();
    }
    sizeRadiusInput(radiusInput);
    if (mobileRadius) return;
    const stage = radiusStageKey();
    if (radiusFocusStage !== stage) {
      if (document.activeElement?.matches('.inspector input, .inspector textarea, .inspector select')) return;
      radiusFocusStage = stage;
      radiusEditing = false;
      radiusInput.focus({ preventScroll: true });
      radiusInput.select();
    }
  }
  const radiusStageKey = () => `${action}:${circleMode}:${arcMode}:${quickDraft?.points.length ?? pending.length}`;
  function createGuide(q) {
    if (radiusStage() && radiusEditing && radiusInvalid) return false;
    const minimum = Math.max(0.2, 3 / getScale());
    let guide = null;
    if (action === 'line') {
      if (distance(pending[0], q) < minimum) return false;
      guide = { type: 'line', a: copyPoint(pending[0]), b: copyPoint(q) };
    } else if (action === 'circle') {
      const geometry = radiusGeometry(q);
      if (!geometry || geometry.invalid || geometry.radius < minimum) return false;
      guide = { type: 'circle', center: copyPoint(geometry.center),
        radius: geometry.radius,
        radiusAngle: angle(geometry.center, circleMode === 'three-point'
          ? pending[1] : geometry.radialPoint) };
    } else if (action === 'arc') {
      let center, start, end;
      if (arcMode === 'center-start-end') {
        center = pending[0]; start = pending[1]; end = q;
      } else if (arcMode === 'start-center-end') {
        start = pending[0]; center = pending[1]; end = q;
      } else {
        const geometry = radiusGeometry(q);
        if (!geometry || geometry.invalid) return false;
        center = geometry.center; start = pending[0]; end = pending[1];
      }
      if (distance(center, start) < minimum || distance(start, end) < minimum)
        return false;
      guide = createArc(center, start, end);
      if (arcSweep(guide) < 0.005) return false;
    }
    if (!guide) return false;
    const created = { id: crypto.randomUUID(), ...guide };
    guides.push(created);
    pending = []; radiusOverride = null; radiusEditing = false;
    radiusInvalid = false;
    issues = [];
    persist('创建工程参考元素');
    // A completed primitive is immediately an editable reference.  This
    // keeps line, circle and arc creation consistent with ordinary drawing:
    // the next gesture edits the new object instead of silently continuing a
    // stale construction mode.
    selectionOrder = keepDrawnSelection() ? [...selectionOrder, created.id] : [created.id];
    setAction('select');
    return true;
  }
  function movedHandle(guide, key, q) {
    const next = structuredClone(guide);
    if (guide.type === 'line') {
      // Endpoint editing changes only the visible interval of its support.
      const t = guideParameter(guide, q);
      const p = guidePose(guide, t);
      next[key] = { x: p.x, y: p.y };
      if (distance(next.a, next.b) < 0.2) return null;
    } else if (key === 'center') {
      if (guide.type === 'circle') next.center = copyPoint(q);
      else {
        const start = guidePoint(guide, guide.startAngle);
        const end = guidePoint(guide, guide.endAngle);
        next.center = copyPoint(q);
        next.radius = distance(q, start);
        next.startAngle = angle(q, start);
        next.endAngle = angle(q, end);
      }
    } else if (key === 'radius') {
      next.radius = distance(guide.center, q);
      next.radiusAngle = angle(guide.center, q);
    } else if (key === 'start' || key === 'end') {
      next[`${key}Angle`] = angle(guide.center, q);
    }
    return isCircularGuide(next) && next.radius < 0.2 ||
      next.type === 'arc' && arcSweep(next) < 0.005 ? null : next;
  }
  function translate(guide, dx, dy) {
    if (guide.kind === 'quick') {
      const move = (p) => ({ ...p, x: p.x + dx, y: p.y + dy });
      return { ...guide, points: guide.points.map(move), startPose: move(guide.startPose),
        ...(guide.contacts && { contacts: guide.contacts.map(contact => ({ ...contact, point: move(contact.point) })) }),
        ...(guide.controls && { controls: guide.controls.map(move) }),
      };
    }
    if (guide.type === 'spiral') return guide;
    if (guide.type === 'polyline')
      return { ...guide, points: guide.points.map((point) =>
        ({ x: point.x + dx, y: point.y + dy })) };
    return isCircularGuide(guide)
      ? { ...guide, center: { x: guide.center.x + dx,
        y: guide.center.y + dy } }
      : { ...guide, a: { x: guide.a.x + dx, y: guide.a.y + dy },
        b: { x: guide.b.x + dx, y: guide.b.y + dy } };
  }
  function linkedSpiralOptions(spiral) {
    if (spiral.kind !== 'quick') return { requiredKind: spiral.kind };
    return spiral.pieces.length === 1 ? {
      requiredKind: 'single', preferredDirections: spiral.directions,
      preferredTransitionLength: spiral.pieces[0].length,
    } : { preferredDirections: spiral.directions };
  }
  function updateSpiralControl(spiral, index, q) {
    const a = guides.find((guide) => guide.id === spiral.from);
    const b = guides.find((guide) => guide.id === spiral.to);
    if (!a || !b) return false;
    if (spiral.kind === 'composite') {
      const options = solveEngineeringConnectors(a, b,
        spiral.contacts[0].point, spiral.contacts[1].point,
        { spacing, ...designConstraints(),
        requiredKind: 'composite', preferredCenterPoint: q,
        preferredRadius: spiral.radius });
      const chosen = options.find((option) =>
        option.directions[0] === spiral.directions[0] &&
        option.directions[1] === spiral.directions[1]);
      if (!chosen) return false;
      Object.assign(spiral, { contacts: chosen.contacts,
        pieces: chosen.pieces, points: chosen.points,
        startPose: chosen.startPose,
        controls: chosen.controls, center: chosen.center,
        radius: chosen.radius, warnings: chosen.warnings });
      return true;
    }
    const preferred = spiral.contacts.map((contact) => contact.parameter);
    if (index < 2) preferred[index] = guideParameter(index ? b : a, q);
    const targetA = guidePose(a, preferred[0]);
    const targetB = guidePose(b, preferred[1]);
    const options = solveEngineeringConnectors(a, b,
      targetA, targetB,
      { spacing, ...designConstraints(),
        ...linkedSpiralOptions(spiral),
        preferredContacts: preferred,
        preferredMiddlePoint: index === 2 ? q : spiral.controls?.[2] });
    const sameBranch = options.filter((option) =>
      option.directions[0] === spiral.directions[0] &&
      option.directions[1] === spiral.directions[1]);
    const chosen = (sameBranch.length ? sameBranch : options)[0];
    if (!chosen) return false;
    Object.assign(spiral, { contacts: chosen.contacts,
      pieces: chosen.pieces, points: chosen.points,
      startPose: chosen.startPose,
      controls: chosen.controls,
      directions: chosen.directions, warnings: chosen.warnings,
      invalid: false });
    return true;
  }
  function refreshAttachedSpirals(changedIds) {
    const changed = [...changedIds];
    const byId = new Map(guides.map(guide => [guide.id, guide]));
    const dependents = new Map();
    for (const guide of guides) if (guide.type === 'spiral' && guide.from && guide.to) {
      for (const id of [guide.from, guide.to]) {
        if (!dependents.has(id)) dependents.set(id, []);
        dependents.get(id).push(guide);
      }
    }
    issues = [];
    const removed = new Set();
    const visited = new Set();
    for (let i = 0; i < changed.length; i++) {
      for (const spiral of dependents.get(changed[i]) || []) {
        if (visited.has(spiral.id)) continue;
      visited.add(spiral.id);
        const first = byId.get(spiral.from);
        const second = byId.get(spiral.to);
        if (!first || !second || first.invalid || second.invalid ||
          removed.has(first.id) || removed.has(second.id)) {
          if (dragging || spiral.quick) spiral.invalid = true;
          else removed.add(spiral.id);
          changed.push(spiral.id);
          continue;
        }
        const options = solveEngineeringConnectors(first, second,
          spiral.contacts[0].point, spiral.contacts[1].point,
          { spacing, ...designConstraints(),
            preferredContacts: spiral.contacts.map((contact) => contact.parameter),
            preferredCenterPoint: spiral.kind === 'composite'
              ? spiral.center : null,
            preferredRadius: spiral.kind === 'composite'
              ? spiral.radius : null,
            ...linkedSpiralOptions(spiral) });
        const matching = options.filter((option) =>
          option.directions[0] === spiral.directions[0] &&
          option.directions[1] === spiral.directions[1]);
        const chosen = (matching.length ? matching : options)[0];
        if (chosen) Object.assign(spiral, { contacts: chosen.contacts,
          pieces: chosen.pieces, points: chosen.points,
          startPose: chosen.startPose,
          controls: chosen.controls, center: chosen.center,
          radius: chosen.radius,
          directions: chosen.directions, warnings: chosen.warnings,
          invalid: false });
        else {
          if (dragging || spiral.quick) spiral.invalid = true;
          else removed.add(spiral.id);
        }
        changed.push(spiral.id);
      }
    }
    if (removed.size) {
      guides = guides.filter((guide) => !removed.has(guide.id));
      selectionOrder = selectionOrder.filter((id) => !removed.has(id));
    }
    candidates = [];
    candidatePair = null;
    candidateBase = null;
    updateChrome();
  }
  function copySelected() {
    const chosen = guides.filter((guide) => selectionOrder.includes(guide.id) &&
      (guide.type !== 'spiral' || guide.kind === 'quick' &&
        (!guide.from || selectionOrder.includes(guide.from) && selectionOrder.includes(guide.to))));
    if (!chosen.length) return false;
    clipboard = structuredClone(chosen);
    pasteCount = 0;
    return true;
  }
  function pasteSelected({ at = null, inPlace = false } = {}) {
    if (!clipboard) return false;
    record();
    const first = clipboard[0];
    const anchor = first.a || first.center || first.points?.[0];
    const delta = inPlace || at && anchor ? 0 : 10 * ++pasteCount;
    const dx = !inPlace && at && anchor ? at.x - anchor.x : delta;
    const dy = !inPlace && at && anchor ? at.y - anchor.y : delta;
    const ids = new Map(clipboard.map(guide => [guide.id, crypto.randomUUID()]));
    const added = clipboard.map(guide => {
      const copy = translate(guide, dx, dy);
      return { ...copy, id: ids.get(guide.id),
        ...(guide.from && { from: ids.get(guide.from), to: ids.get(guide.to),
          controls: copy.controls?.map(control => ({ ...control, guideId: ids.get(control.guideId) })) }),
      };
    });
    guides.push(...added);
    selectionOrder = added.map((guide) => guide.id);
    persist('粘贴工程参考元素'); refresh();
    return true;
  }
  function deleteSelected() {
    if (!selectionOrder.length) return false;
    record();
    const removed = new Set(selectionOrder);
    guides = guides.filter((guide) => !removed.has(guide.id) &&
      !(guide.type === 'spiral' &&
        (removed.has(guide.from) || removed.has(guide.to))));
    selectionOrder = []; candidates = []; candidatePair = null;
    candidateBase = null;
    persist('删除工程参考元素'); refresh();
    return true;
  }

  function guideIntersections(a, b) {
    const output = [];
    const add = (p) => { if (finitePoint(p) && !output.some((q) =>
      distance(q, p) < 1e-5)) output.push(p); };
    if (['spiral', 'polyline'].includes(a.type) ||
      ['spiral', 'polyline'].includes(b.type)) {
      const pieces = (guide) => ['spiral', 'polyline'].includes(guide.type)
        ? guide.points.slice(1).map((point, index) => ({ type: 'line',
          a: guide.points[index], b: point })) : [guide];
      for (const first of pieces(a)) for (const second of pieces(b))
        for (const point of guideIntersections(first, second)) add(point);
      return output;
    }
    const circularA = isCircularGuide(a), circularB = isCircularGuide(b);
    if (!circularA && !circularB) {
      const av = { x: a.b.x - a.a.x, y: a.b.y - a.a.y };
      const bv = { x: b.b.x - b.a.x, y: b.b.y - b.a.y };
      const cross = (u, v) => u.x * v.y - u.y * v.x;
      const determinant = cross(av, bv);
      if (Math.abs(determinant) > 1e-9)
        add({ x: a.a.x + av.x * cross({ x: b.a.x - a.a.x,
          y: b.a.y - a.a.y }, bv) / determinant,
        y: a.a.y + av.y * cross({ x: b.a.x - a.a.x,
          y: b.a.y - a.a.y }, bv) / determinant });
    } else if (circularA !== circularB) {
      const line = circularA ? b : a, circle = circularA ? a : b;
      const dx = line.b.x - line.a.x, dy = line.b.y - line.a.y;
      const divisor = dx * dx + dy * dy;
      const t = ((circle.center.x - line.a.x) * dx +
        (circle.center.y - line.a.y) * dy) / divisor;
      const foot = { x: line.a.x + dx * t, y: line.a.y + dy * t };
      const h2 = circle.radius ** 2 - distance(foot, circle.center) ** 2;
      if (h2 >= 0) {
        const h = Math.sqrt(h2 / divisor);
        add({ x: foot.x + dx * h, y: foot.y + dy * h });
        add({ x: foot.x - dx * h, y: foot.y - dy * h });
      }
    } else {
      const d = distance(a.center, b.center);
      if (d > 1e-9 && d <= a.radius + b.radius &&
        d >= Math.abs(a.radius - b.radius)) {
        const h = (a.radius ** 2 - b.radius ** 2 + d * d) / (2 * d);
        const wing = Math.sqrt(Math.max(0, a.radius ** 2 - h * h));
        const ux = (b.center.x - a.center.x) / d,
          uy = (b.center.y - a.center.y) / d;
        const middle = { x: a.center.x + ux * h, y: a.center.y + uy * h };
        add({ x: middle.x - uy * wing, y: middle.y + ux * wing });
        add({ x: middle.x + uy * wing, y: middle.y - ux * wing });
      }
    }
    return output.filter((p) => {
      const first = guideHit([a], p, 1e-3), second = guideHit([b], p, 1e-3);
      return first && second;
    });
  }
  function trimAt(q, seen = null) {
    const hit = guideHit(guides, q, 12 / getScale());
    if (!hit) return false;
    const target = hit.guide;
    if (seen?.has(target.id)) return false;
    seen?.add(target.id);
    const intersections = guides.filter((guide) => guide.id !== target.id)
      .flatMap((guide) => guideIntersections(target, guide));
    const trimmed = trimEngineeringGuide(target, intersections, hit.point);
    if (!trimmed.pieces) {
      issues = [{ point: hit.point, message: trimmed.reason }];
      updateChrome(); refresh();
      return true;
    }
    record();
    const deleted = new Set();
    const detached = [];
    for (const spiral of guides.filter((guide) => guide.type === 'spiral' &&
      (guide.from === target.id || guide.to === target.id))) {
      const side = spiral.from === target.id ? 0 : 1;
      const contact = spiral.contacts[side];
      const retained = guideHit(trimmed.pieces, contact.point, 1e-3);
      if (!retained) {
        deleted.add(spiral.id);
        detached.push({ point: contact.point,
          message: '修剪移除了此缓和曲线的接点，连接线已移除' });
        continue;
      }
      if (side === 0) spiral.from = retained.guide.id;
      else spiral.to = retained.guide.id;
      contact.parameter = guideParameter(retained.guide, contact.point);
      if (spiral.controls?.[side]) spiral.controls[side].guideId = retained.guide.id;
    }
    guides = guides.filter((guide) => guide.id !== target.id &&
      !deleted.has(guide.id));
    guides.push(...trimmed.pieces);
    selectionOrder = [];
    candidates = []; candidatePair = null; candidateBase = null;
    persist('修剪工程参考元素');
    issues = []; warnings = [];
    updateChrome(); refresh();
    return true;
  }

  radiusPrompt.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    radiusInput.focus();
  });
  radiusPrompt.addEventListener('click', (event) => event.stopPropagation());
  radiusInput.addEventListener('input', () => {
    radiusEditing = true;
    const raw = radiusInput.value;
    if (action === 'quick') {
      const match = raw.match(/^(\S*)(?: +(\S*))?$/);
      const radius = (value) => value !== '' && Number(value) >= 0.2 && Number(value) <= 1e8;
      radiusInvalid = !match || !!match[1] && !radius(match[1]) ||
        !!match[2] && !radius(match[2]);
      if (!radiusInvalid) {
        radiusOverride = match[1] ? Number(match[1]) : match[2] !== undefined ? 'straight' : null;
        quickNextRadius = match[2] ? Number(match[2]) : null;
      }
    } else {
      const value = Number(raw.trim());
      radiusInvalid = !Number.isFinite(value) || value <= 0;
      radiusOverride = radiusInvalid ? null : value;
    }
    sizeRadiusInput(radiusInput);
    if (action === 'quick' && quickCursor && !radiusInvalid) {
      previewQuick(quickCursor);
      updateRadiusPrompt();
    }
    radiusPrompt.classList.toggle('invalid', radiusInvalid);
    redrawOverlay();
  });
  radiusInput.addEventListener('keydown', (event) => {
    const keys = settings(getProject()).shortcuts;
    if (action === 'quick' && event.key === ' ') {
      event.stopPropagation();
      return;
    }
    if (action === 'quick' && [keys.cancel, keys.finish, keys.draw, keys.engineeringQuick].some(key => matchesKey(event, key))) {
      consume(event);
      radiusInput.blur();
      finishQuick();
      map.focus();
      return;
    }
    if (matchesKey(event, keys.cancel)) {
      consume(event);
      radiusInput.blur();
      setAction('select');
      map.focus();
      return;
    }
    if (!matchesKey(event, keys.finish)) return;
    consume(event);
    if (radiusInvalid) return;
    if (action === 'circle' || action === 'arc' && pending.length === 2) {
      if (createGuide(cursor || pending.at(-1))) refresh();
    } else if (action === 'arc' && pending.length === 1) {
      const geometry = radiusGeometry(cursor);
      if (geometry) {
        pending.push(arcMode === 'center-start-end'
          ? copyPoint(geometry.radialPoint) : copyPoint(geometry.center));
        radiusOverride = null; radiusEditing = false; redraw();
      }
    }
    map.focus();
  });
  circleModeInput.onchange = () => {
    if (pending.length) record();
    circleMode = circleModeInput.value; pending = [];
    radiusOverride = null; radiusEditing = false;
    radiusInvalid = false; radiusFocusStage = '';
    updateChrome(); refresh();
  };
  arcModeInput.onchange = () => {
    if (pending.length) record();
    arcMode = arcModeInput.value; pending = [];
    radiusOverride = null; radiusEditing = false;
    radiusInvalid = false; radiusFocusStage = '';
    updateChrome(); refresh();
  };
  mainButton.onclick = begin;
  for (const button of actionButtons)
    button.onclick = () => {
      button.blur();
      const next = button.dataset.engineeringGuide;
      if (mobile && next === 'path') {
        if (selectionOrder.length) generatePath();
        else notify('请先选择参考线');
        return;
      }
      if (next === 'quick' && action === 'quick') { finishQuick(); return; }
      if(next===action){setAction('select');return;}
      if (next === 'spiral' && connectSelected()) return;
      else if (next === 'path' && selectionOrder.length)
        generatePath();
      else setAction(next);
    };
  document.getElementById('engineeringCancel').onclick = close;
  function setIgnoreWarnings(next) {
    record();
    if (edit(() => {
      (getProject().extensions.display ??= {}).engineeringIgnoreWarnings = next;
    }, '设置工程警告显示')) {
      ignoreDesignWarnings = next;
      undoStack.at(-1).project = true;
      undoStack.at(-1).afterRevision = getContentRevision();
    } else undoStack.pop();
    updateChrome(); refresh();
  }
  const ownsMapEvent = () => active &&
    (mobile || document.querySelector('#properties [data-tab=engineering].active')) &&
    !document.body.classList.contains('picking-layer') &&
    !document.body.classList.contains('restyling-layer') &&
    map.dataset.tool ===
    (['select', 'path'].includes(action) ? 'select' : 'engineering');
  map.addEventListener('editor-tool-change', (event) => {
    if (!active || event.detail?.engineering) return;
    if (mobile) active = false;
    // Ordinary map tools own their complete gesture. A reference drawing
    // action must not keep intercepting pointer or keyboard events after a
    // toolbar, layer-picker, shortcut or context-menu tool switch.
    action = 'select'; pending = []; selectionOrder = [];
    quickDraft = null; quickPreview = null; quickCursor = null;
    quickNextRadius = null; pendingQuickPointer = null;
    radiusOverride = null; radiusEditing = false; radiusInvalid = false;
    dragging = null; suppressClick = false;
    candidates = []; candidatePair = null; candidateBase = null;
    issues = []; warnings = []; routeAttempted = false;
    clearSnap(); updateChrome();
  });
  map.addEventListener('pointermove', (event) => {
    if (!ownsMapEvent()) return;
    const raw = point(event);
    if (action === 'quick') {
      if (event.buttons) return;
      pendingQuickPointer = raw;
      if (!previewFrame) previewFrame = requestAnimationFrame(() => {
        previewFrame = 0;
        const next = pendingQuickPointer;
        pendingQuickPointer = null;
        if (!next || action !== 'quick' || !ownsMapEvent()) return;
        previewQuick(next);
        updateStatus();
        updateRadiusPrompt();
        redrawOverlay();
      });
      return;
    }
    const centerStage = action === 'circle' && circleMode === 'center-radius' &&
      !pending.length || action === 'arc' && (
      arcMode === 'center-start-end' && !pending.length ||
      arcMode === 'start-center-end' && pending.length === 1 ||
      arcMode === 'start-end-radius' &&
      pending.length === 2);
    const drawing = ['line', 'circle', 'arc'].includes(action);
    cursor = drawing && !dragging
      ? snapPoint(raw, guides, centerStage ? 'circle-center' : 'line',
        selectedCategory) : raw;
    if (dragging) {
      if (dragging.kind === 'box') {
        dragging.end = raw;
        dragging.moved = distance(dragging.start, raw) > 1 / getScale();
      } else if (dragging.kind === 'trim') {
        if (distance(raw, dragging.last) >= 7 / getScale()) {
          dragging.last = raw;
          trimAt(raw, dragging.seen);
        }
      } else if (dragging.kind === 'handle') {
        const guide = guides.find((item) => item.id === dragging.id);
        const snapKind = dragging.key === 'center' ? 'circle-center' : 'line';
        const q = ['middle', 'centerArc'].includes(dragging.key) ? raw :
          snapPoint(raw, guides.filter((item) => item.id !== dragging.id),
            snapKind, selectedCategory);
        if (guide.type === 'spiral') {
          if (!dragging.moved) record();
          const moved = updateSpiralControl(guide,
            dragging.key === 'middle' ? 2 :
              dragging.key === 'centerArc' ? 3 :
                Number(dragging.key.slice(-1)), q);
          if (!moved && !dragging.moved) undoStack.pop();
          dragging.moved = moved || dragging.moved;
        } else {
          const next = movedHandle(dragging.original, dragging.key, q);
          if (next && JSON.stringify(next) !== JSON.stringify(guide)) {
            if (!dragging.moved) record();
            Object.assign(guide, next);
            dragging.moved = true;
            refreshAttachedSpirals([guide.id]);
          }
        }
      } else if (dragging.kind === 'guide') {
        const dx = raw.x - dragging.start.x,
          dy = raw.y - dragging.start.y;
        if (dragging.originals.size && Math.hypot(dx, dy) > 0.01) {
          if (!dragging.moved) record();
          dragging.moved = true;
          for (const [id, original] of dragging.originals) {
            const index = guides.findIndex((guide) => guide.id === id);
            if (index >= 0) guides[index] = translate(original, dx, dy);
          }
          refreshAttachedSpirals(dragging.originals.keys());
        }
      }
      map.style.cursor = ['trim', 'box'].includes(dragging.kind)
        ? 'crosshair' : 'grabbing';
    } else if (action === 'select') {
      const handle = guides.filter((guide) => selectionOrder.includes(guide.id))
        .flatMap((guide) => guideHandles(guide))
        .some((item) => distance(item.point, raw) <= 9 / getScale());
      map.style.cursor = handle ? 'grab' : 'default';
      clearSnap();
    } else map.style.cursor = 'crosshair';
    updateRadiusPrompt();
    if (dragging || action !== 'select') redrawOverlay();
  });
  map.addEventListener('pointerdown', (event) => {
    if (!ownsMapEvent() || event.button !== 0) return;
    if (action === 'box') {
      const start = point(event);
      dragging = { kind: 'box', start, end: start, moved: false,
        additive: additiveSelection(event) };
      map.style.cursor = 'crosshair';
      consume(event); suppressClick = true;
      map.setPointerCapture(event.pointerId);
      return;
    }
    if (action === 'trim') {
      dragging = { kind: 'trim', last: point(event), seen: new Set(), moved: false };
      map.style.cursor = 'crosshair';
      trimAt(dragging.last, dragging.seen);
      consume(event); suppressClick = true;
      map.setPointerCapture(event.pointerId);
      return;
    }
    if (action !== 'select') {
      consume(event);
      return;
    }
    const q = point(event);
    // The map editor owns the shared selected-object priority. If a selected
    // path node or stroke is under the pointer, let the normal event layer
    // resolve node selection/dragging before engineering guides do. This is
    // deliberately a delegation gate, not a second engineering hit-test.
    const additive = additiveSelection(event);
    if (deferSelectedGesture(q, event)) {
      if (!mobile || !additive) {
        selectionOrder = []; candidates = []; candidatePair = null; candidateBase = null;
        issues = []; warnings = []; updateChrome();
      }
      return;
    }
    const handles = guides.filter((guide) => selectionOrder.includes(guide.id))
      .sort((a, b) => Number(b.type === 'spiral') - Number(a.type === 'spiral'))
      .flatMap((guide) => guideHandles(guide)
        .map((handle) => ({ ...handle, guide })));
    const handle = handles.find((item) =>
      distance(item.point, q) <= 9 / getScale());
    if (handle && !additive) {
      dragging = { kind: 'handle', id: handle.guide.id,
        key: handle.key, original: structuredClone(handle.guide), moved: false };
    } else {
      // Apply the same selected-object-first rule as the map editor. A
      // selected reference line must keep ownership at an overlap; only when
      // it does not contain the pointer may the visible guide stack decide.
      const selectedGuides = guides.filter((guide) => selectionOrder.includes(guide.id));
      const hit = guideHit(selectedGuides, q, 10 / getScale(), true) ||
        guideHit(guides, q, 10 / getScale(), true);
      if (hit && additive) {
        // Decide the target before ordinary-path pointerdown can select the
        // road underneath it. Modifiers change selection membership only;
        // they must not change ownership of the same reference-line hit.
        selectGuide(hit.guide.id, true);
        consume(event); suppressClick = true;
        return;
      }
      if (hit?.guide.type === 'spiral' && hit.guide.kind !== 'quick') {
        consume(event);
        return;
      }
      if (!hit) return;
      if (!selectionOrder.includes(hit.guide.id))
        selectionOrder = [hit.guide.id];
      dragging = { kind: 'guide', start: q, moved: false,
        originals: new Map(guides.filter((guide) =>
          selectionOrder.includes(guide.id) && (guide.type !== 'spiral' || guide.kind === 'quick' &&
            (!guide.from || selectionOrder.includes(guide.from) && selectionOrder.includes(guide.to))))
          .map((guide) => [guide.id, structuredClone(guide)])) };
    }
    select([]);
    consume(event); suppressClick = true;
    map.setPointerCapture(event.pointerId);
    map.style.cursor = 'grabbing';
  }, true);
  map.addEventListener('pointerup', (event) => {
    if (!dragging) return;
    consume(event);
    if (dragging.kind === 'box') {
      const end = point(event);
      const box = { x: Math.min(dragging.start.x, end.x),
        y: Math.min(dragging.start.y, end.y),
        x2: Math.max(dragging.start.x, end.x),
        y2: Math.max(dragging.start.y, end.y) };
      const hits = guides.filter((guide) => !guide.invalid &&
        !guide.invisible && referenceTouchesBox(guide, box))
        .map((guide) => guide.id);
      selectionOrder = dragging.additive
        ? [...new Set([...selectionOrder, ...hits])] : hits;
      candidates = []; candidatePair = null; candidateBase = null;
      issues = []; warnings = []; routeAttempted = false;
      dragging = null;
      setTimeout(() => { suppressClick = false; }, 0);
      if (map.hasPointerCapture(event.pointerId))
        map.releasePointerCapture(event.pointerId);
      updateChrome(); refresh();
      return;
    }
    if (dragging.moved) {
      const changed = dragging.kind === 'handle' ? [dragging.id] :
        dragging.kind === 'guide' ? [...dragging.originals.keys()] : [];
      for (const id of changed) {
        const guide = guides.find((item) => item.id === id);
        if (guide?.type === 'line')
          guide.supportOriginal = { a: copyPoint(guide.a), b: copyPoint(guide.b) };
        else if (guide?.type === 'arc')
          guide.supportOriginal = { startAngle: guide.startAngle,
            endAngle: guide.endAngle, clockwise: guide.clockwise };
      }
      const removed = new Set(guides.filter((guide) =>
        guide.type === 'spiral' && guide.invalid && !guide.quick).map((guide) => guide.id));
      if (removed.size) {
        guides = guides.filter((guide) => !removed.has(guide.id));
        selectionOrder = selectionOrder.filter((id) => !removed.has(id));
      }
      persist('调整工程参考元素');
    }
    dragging = null;
    setTimeout(() => { suppressClick = false; }, 0);
    if (map.hasPointerCapture(event.pointerId))
      map.releasePointerCapture(event.pointerId);
    refresh();
  }, true);
  map.addEventListener('pointercancel', () => {
    if (!dragging) return;
    if (dragging.moved && dragging.kind !== 'box') {
      const state = undoStack.pop();
      if (state) restore(state.state);
    }
    dragging = null;
    suppressClick = false;
    refresh();
  });
  map.addEventListener('click', (event) => {
    if (!ownsMapEvent() || event.button !== 0) return;
    const warningButton = event.target.closest?.('[data-engineering-warning]');
    if (!warningButton) return;
    consume(event);
    const key = warningButton.dataset.engineeringWarning;
    expandedWarning = expandedWarning === key ? null : key;
    updateChrome(); refresh();
  }, true);
  map.addEventListener('click', (event) => {
    if (!ownsMapEvent() || event.button !== 0) return;
    if (suppressClick) { consume(event); suppressClick = false; return; }
    if (action === 'box') { consume(event); return; }
    const raw = point(event);
    if (action === 'select') {
      if (deferSelectedGesture(raw, event)) return;
      const hit = guideHit(guides, raw, 10 / getScale(), true);
      if (!hit) {
        if (selectionOrder.length && (!mobile || !additiveSelection(event))) {
          selectionOrder = []; candidates = [];
          candidatePair = null; candidateBase = null;
          issues = []; warnings = [];
          updateChrome();
        }
        return;
      }
      consume(event);
      selectionPoints.set(hit.guide.id, copyPoint(hit.point));
      selectGuide(hit.guide.id, additiveSelection(event));
      return;
    }
    consume(event);
    if (action === 'quick') {
      placeQuick(raw);
      return;
    }
    if (action === 'spiral' || action === 'path') {
      const hit = resolveHit(raw);
      if (!hit) {
        selectionOrder = [];
        setAction('select'); return;
      }
      if (action === 'spiral' && selectionOrder.includes(hit.guide.id)) return;
      selectionPoints.set(hit.guide.id, copyPoint(hit.point));
      selectionOrder.push(hit.guide.id);
      if (action === 'spiral') {
        pending.push({ guideId: hit.guide.id, point: copyPoint(hit.point) });
        if (selectedReferences().length === 2) connectSelected();
      }
      updateChrome(); refresh();
      return;
    }
    if (action === 'trim') { trimAt(raw); return; }
    placePrimitive(raw);
  }, true);
  function placePrimitive(raw) {
    const centerStage = action === 'circle' && circleMode === 'center-radius' &&
      !pending.length || action === 'arc' && arcMode === 'center-start-end' &&
      !pending.length;
    const q = snapPoint(raw, guides, centerStage ? 'circle-center' : 'line',
      selectedCategory);
    if (!pending.length) {
      record(); pending = [copyPoint(q)]; issues = [];
      if (mobileRadius) updateRadiusPrompt();
      refresh(); return;
    }
    if (action === 'circle' && circleMode === 'three-point' &&
      pending.length === 1 || action === 'arc' && pending.length < 2) {
      if (distance(pending[0], q) < Math.max(0.2, 3 / getScale())) return;
      const geometry = radiusGeometry(q);
      pending.push(action === 'arc' && arcMode === 'center-start-end' &&
        geometry ? copyPoint(geometry.radialPoint) :
        action === 'arc' && arcMode === 'start-center-end' && geometry
          ? copyPoint(geometry.center) : copyPoint(q));
      radiusOverride = null; radiusEditing = false;
      radiusInvalid = false; radiusFocusStage = '';
    } else {
      if (!createGuide(q)) {
        issues = radiusStage() && radiusEditing && radiusInvalid ? [] :
          [{ point: q, message: action === 'line' ? '线段长度过小' :
            action === 'circle' ? '无法确定有效圆：半径过小或三点共线' :
              '无法确定有效圆弧：半径过小或端点重合' }];
      }
    }
    updateChrome();
    if (mobileRadius) updateRadiusPrompt();
    refresh();
  }
  map.addEventListener('dblclick', (event) => {
    if (ownsMapEvent() && action === 'quick') {
      consume(event);
      finishQuick();
      return;
    }
    if (ownsMapEvent() && ['box', 'line', 'circle', 'arc', 'spiral', 'trim', 'path'].includes(action))
      consume(event);
  }, true);
  map.addEventListener('pointerleave', (event) => {
    if (action !== 'quick' || keepQuickRadius() || radiusPrompt.contains(event.relatedTarget)) return;
    quickPreview = null; quickCursor = null; cursor = null;
    if (document.activeElement === radiusInput) radiusInput.blur();
    clearSnap(); updateStatus(); updateRadiusPrompt(); redraw();
  });
  function handleCandidateKey(event) {
    if (!ownsMapEvent() || event.target.closest?.('input,select,textarea,dialog') || !candidates.length || !candidatePair) return false;
    const keys = settings(getProject()).shortcuts;
    const index = candidates.findIndex((_, i) => matchesKey(event, keys[`engineeringCandidate${i+1}`]));
    if (index < 0) return false;
    consume(event);
    if (index >= 0 && index < candidates.length) setCandidate(index);
    return true;
  }
  // The layer picker listens during capture, so candidate ownership must be
  // resolved here before its numeric layer shortcuts see the same key.
  window.addEventListener('keydown', handleCandidateKey, true);
  function handleKey(event, shortcuts) {
    if (!active || document.querySelector('.layer-picker') ||
      event.target.closest?.('input,select,textarea,dialog'))
      return false;
    // Candidate numbers belong to the engineering solver while its choices
    // are visible.  Consume them before the global layer picker sees them.
    if (handleCandidateKey(event)) return true;
    for (const [name,next] of Object.entries({engineeringLine:'line',
      engineeringCircle:'circle',engineeringArc:'arc',engineeringTrim:'trim',
      engineeringBox:'box',engineeringQuick:'quick',engineeringSpiral:'spiral'})) {
      if (!matchesKey(event,shortcuts[name])) continue;
      consume(event);
      if (!event.repeat && !(next === 'spiral' && connectSelected())) {
        if (next === 'quick' && action === 'quick') finishQuick();
        else setAction(next);
      }
      return true;
    }
    if (!ownsMapEvent()) return false;
    if (action === 'quick' && [shortcuts.finish, shortcuts.cancel, shortcuts.draw].some(key => matchesKey(event, key))) {
      consume(event);
      if (!event.repeat) finishQuick();
      return true;
    }
    // E remains a local generate action while ordinary drawing keeps Enter.
    if (matchesKey(event, shortcuts.engineeringPath)) {
      consume(event);
      if (selectionOrder.length) generatePath();
      else setAction('path');
      return true;
    }
    if (selectionOrder.length) {
      if (matchesKey(event, shortcuts.copy)) { consume(event); copySelected(); return true; }
      if (matchesKey(event, shortcuts.paste) && clipboard) {
        consume(event); pasteSelected(); return true;
      }
    }
    if (selectionOrder.length && matchesKey(event, shortcuts.delete)) {
      consume(event); deleteSelected(); return true;
    }
    if (matchesKey(event, shortcuts.finish)) {
      if (action === 'path' || action === 'select' && selectionOrder.length ||
        action === 'spiral' && selectionOrder.length) {
        consume(event);
        if (selectionOrder.length) generatePath();
        else setAction('path');
        return true;
      }
      // In normal drawing, Enter still finishes the active map operation.
    }
    if (matchesKey(event, shortcuts.cancel)) {
      consume(event);
      if(candidates.length||candidatePair){setAction('select');return true;}
      if (action === 'select') close();
      else setAction('select');
      return true;
    }
    return false;
  }

  function candidateThumbnail(candidate) {
    const pair = candidate.supportPair ||
      candidatePair.map((id) => guides.find((guide) => guide.id === id));
    const sourcePoints = (guide) => {
      if (guide.sourcePoints?.length) return guide.sourcePoints;
      if (guide.type === 'spiral') return guide.points;
      if (guide.type === 'line') return [guide.a, guide.b];
      const start = guide.type === 'arc' ? guide.startAngle : 0;
      const sweep = guide.type === 'arc' ? arcSweep(guide) : Math.PI * 2;
      const sign = guide.type === 'arc' && !guide.clockwise ? -1 : 1;
      return Array.from({ length: 49 }, (_, i) =>
        guidePoint(guide, start + sign * sweep * i / 48));
    };
    const guidePoints = pair.map(sourcePoints);
    const all = candidate.points;
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const rawBounds = { x: Math.min(...xs), y: Math.min(...ys),
      w: Math.max(1, Math.max(...xs) - Math.min(...xs)),
      h: Math.max(1, Math.max(...ys) - Math.min(...ys)) };
    const margin = Math.max(rawBounds.w, rawBounds.h) * 0.12;
    const bounds = { x: rawBounds.x - margin, y: rawBounds.y - margin,
      w: rawBounds.w + 2 * margin, h: rawBounds.h + 2 * margin };
    const factor = Math.min(148 / bounds.w, 84 / bounds.h);
    const mapPoint = (p) => ({ x: 80 + (p.x - bounds.x - bounds.w / 2) * factor,
      y: 50 + (p.y - bounds.y - bounds.h / 2) * factor });
    const transformed = (points) => pathData(points.map(mapPoint));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 160 100');
    svg.setAttribute('aria-hidden', 'true');
    for (const points of guidePoints) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', transformed(points));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', '#253c32');
      path.setAttribute('stroke-width', '5');
      path.setAttribute('stroke-linecap', 'round');
      svg.append(path);
    }
    const curve = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    curve.setAttribute('d', transformed(candidate.points));
    curve.setAttribute('fill', 'none');
    curve.setAttribute('stroke', '#086653');
    curve.setAttribute('stroke-width', '6');
    curve.setAttribute('stroke-linecap', 'round');
    svg.append(curve);
    return svg;
  }
  function renderPanel(container) {
    if (!active) return false;
    const section = document.createElement('div');
    section.className = 'smart-editor engineering-editor';
    section.dataset.panel = 'engineering';
    const heading = document.createElement('h3');
    heading.textContent = '工程';
    section.append(heading);
    const layer = document.createElement('div');
    layer.className = 'engineering-output-layer';
    const layerName = document.createElement('span');
    layerName.textContent = `生成图层：${category(selectedCategory)?.name || selectedCategory}`;
    const lock = document.createElement('button');
    lock.id = 'engineeringOutputLock'; lock.type = 'button';
    lock.title = outputLocked ? '解锁生成图层' : '锁定生成图层';
    lock.setAttribute('aria-label', lock.title);
    lock.setAttribute('aria-pressed', String(outputLocked));
    lock.innerHTML = lockIcon(outputLocked);
    lock.onclick = () => {
      outputLocked = !outputLocked;
      if (!outputLocked) onLayerChange(getActiveCategory());
      refresh();
    };
    layer.append(layerName, lock);
    section.append(layer);
    if (action === 'quick') {
      const config = quickSettings();
      const preset = document.createElement('select');
      preset.id = 'engineeringQuickPreset';
      for (const entry of [...quickPresets, { id: 'custom', name: '自定义' }])
        preset.add(new Option(entry.name, entry.id));
      preset.value = config.preset;
      const row = (title, field) => {
        const label = document.createElement('label');
        label.append(title, field);
        section.append(label);
      };
      preset.onchange = () => {
        const choice = quickPresets.find(({ id }) => id === preset.value);
        updateQuickSettings(choice ? { preset: choice.id, radius: choice.minimumRadius,
          radiusStep: choice.radiusStep ?? null,
          rate: choice.curvatureRate, maximumTransitionLength: choice.maximumTransitionLength, tangent: choice.minimumTangent } : { preset: 'custom' });
      };
      row('线形预设', preset);
      const step = document.createElement('input');
      step.type = 'number'; step.min = '0'; step.step = 'any'; step.id = 'engineeringQuick-radiusStep';
      step.value = config.radiusStep ?? '';
      step.onchange = () => {
        try { updateQuickSettings({ radiusStep: radiusStep(step.value), preset: 'custom' }, false); preset.value = 'custom'; }
        catch { step.value = config.radiusStep ?? ''; }
      };
      row('半径步长 / m', step);
      const method = transitionControlSelect('engineeringQuickTransitionControl', config.transitionControl,
        (value) => updateQuickSettings({ transitionControl: value }));
      row('缓和曲线控制方式', method);
      for (const [key, title, min, max, factor] of [
        ['radius', '最小半径 / m', 1, 1e6, 1],
        ...(config.transitionControl === 'length'
          ? [['maximumTransitionLength', '最大缓和曲线长度 / m', 0.1, 1e6, 1]]
          : [['rate', '最大曲率变化率 / 10⁻⁶ m⁻²', 1e-4, 1e12, 1e6]]),
        ['tangent', '夹直线长度 / m', 0, 1e6, 1],
      ]) {
        const field = document.createElement('input');
        field.type = 'number'; field.step = 'any'; field.id = `engineeringQuick-${key}`;
        field.min = String(min); field.max = String(max);
        field.value = String(Number((config[key] * factor).toPrecision(10)));
        field.onchange = () => {
          const value = field.valueAsNumber;
          if (value >= min && value <= max) {
            preset.value = 'custom';
            updateQuickSettings({ [key]: value / factor, preset: 'custom' }, false);
          }
          else field.value = String(config[key] * factor);
        };
        row(title, field);
      }
      const branch = document.createElement('select');
      branch.id = 'engineeringQuickBranch';
      for (const [value, title] of [['auto', '自动'], ['small', '较小角度'], ['large', '较大角度']])
        branch.add(new Option(title, value));
      branch.value = config.branch;
      branch.onchange = () => {
        quickBranch = branch.value;
        branch.blur();
        if (quickCursor) previewQuick(quickCursor);
        redraw();
      };
      row('切换圆弧方向', branch);
      const auto = document.createElement('input');
      auto.type = 'checkbox';
      auto.id = 'engineeringQuickAutoPath';
      auto.checked = config.autoPath;
      auto.onchange = () => updateQuickSettings({ autoPath: auto.checked });
      row('自动生成路径', auto);
      container.append(section);
      return true;
    }
    if (action === 'spiral') {
      const row = document.createElement('label'), input = document.createElement('input');
      row.className = 'engineering-ignore-warnings';
      row.title = '决定平滑线形窗口是否使用真实铁路参数';
      input.type = 'checkbox';
      input.checked = !!getProject().extensions.display?.smoothRealRailway;
      input.onchange = () => {
        (getProject().extensions.display ??= {}).smoothRealRailway = input.checked;
        preferencesChanged();
      };
      row.append('真实铁路线形', input);
      section.append(row);
    }
    const instruction = document.createElement('p');
    instruction.textContent = {
      line: '点击两个位置绘制线段。',
      circle: '按所选画法绘制圆。',
      arc: '按所选画法绘制圆弧。',
      spiral: '选择两个参考元素或道路中心线，生成欧拉螺线。',
      trim: '点击要修剪掉的参考线部分。',
      path: '选择构成线路的参考元素，然后使用生成路径。',
    }[action];
    if (instruction.textContent) section.append(instruction);
    const ignoreRow = document.createElement('label');
    ignoreRow.className = 'engineering-ignore-warnings';
    const ignoreInput = document.createElement('input');
    ignoreInput.id = 'engineeringIgnoreWarnings';
    ignoreInput.type = 'checkbox';
    ignoreInput.checked = ignoreDesignWarnings;
    ignoreInput.onchange = () => setIgnoreWarnings(ignoreInput.checked);
    ignoreRow.append('忽略线形警告', ignoreInput);
    for (const issue of currentIssues()) {
      const text = document.createElement('p');
      text.className = 'engineering-error';
      text.textContent = issue.message;
      section.append(text);
    }
    for (const warning of currentWarnings().filter((entry) =>
      `${entry.point.x}:${entry.point.y}:${entry.message}` === expandedWarning)) {
      const text = document.createElement('p');
      text.className = 'engineering-warning';
      text.textContent = warning.message;
      section.append(text);
    }
    if (candidates.length && candidatePair) {
      const title = document.createElement('h4');
      title.textContent = '连接线形';
      section.append(title);
      const list = document.createElement('div');
      list.className = 'engineering-candidates';
      candidates.forEach((candidate, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'engineering-candidate';
        button.classList.toggle('active', candidateIndex === index);
        const number = document.createElement('strong');
        number.textContent = String(index + 1);
        button.append(number, candidateThumbnail(candidate));
        const label = document.createElement('span');
        label.textContent = candidate.kind === 'single' ? '单段欧拉' :
          candidate.kind === 'double' ? '双段欧拉' :
            candidate.kind === 'multi' ? '四段欧拉' :
              '直线—欧拉—圆弧—欧拉—直线';
        button.append(label);
        button.onclick = () => setCandidate(index);
        list.append(button);
      });
      section.append(list);
    }
    section.append(ignoreRow);
    const methodRow = document.createElement('label');
    methodRow.append('缓和曲线控制方式', transitionControlSelect(
      'engineeringTransitionControl', transitionControl, (value) => {
        transitionControl = value;
        setEngineeringConstraints(getProject(), scope, designConstraints());
        preferencesChanged();
        refresh();
      }));
    section.append(methodRow);
    if (action === 'spiral') {
      const row = document.createElement('label'), preset = document.createElement('select');
      preset.id = 'engineeringTransitionPreset';
      const choices = scope === 'road' ? rampPresets : RAILWAY_PRESETS;
      preset.add(new Option('自定义', 'custom'));
      for (const choice of choices) preset.add(new Option(choice.name, choice.id));
      const current = choices.find(choice => choice.minimumRadius === minimumRadius &&
        choice.curvatureRate === maximumCurvatureRate && choice.maximumTransitionLength === maximumTransitionLength);
      preset.value = current?.id ?? 'custom';
      preset.onchange = () => {
        const choice = choices.find(entry => entry.id === preset.value);
        if (!choice) return;
        minimumRadius = choice.minimumRadius;
        maximumCurvatureRate = choice.curvatureRate;
        maximumTransitionLength = choice.maximumTransitionLength;
        setEngineeringConstraints(getProject(), scope, designConstraints());
        preferencesChanged();
        refresh();
      };
      row.append('线形预设', preset);
      section.append(row);
    }
    for (const [label, value, set, min, max, step, geometry] of [
      ['最小半径 / m', minimumRadius, (v) => { minimumRadius = v; },
        1, 1000000, 'any', true],
      ...(transitionControl === 'length'
        ? [['最大缓和曲线长度 / m', maximumTransitionLength, (v) => { maximumTransitionLength = v; },
          0.1, 1e6, 'any', true]]
        : [['最大曲率变化率 / 10⁻⁶ m⁻²', Number((maximumCurvatureRate * 1e6).toPrecision(10)),
          (v) => { maximumCurvatureRate = v / 1e6; }, 1e-4, 1e12, 'any', true]]),
      ['节点间距 / m', spacing, (v) => { spacing = v; },
        0.25, 20, 'any', true],
    ]) {
      const row = document.createElement('label');
      row.textContent = label;
      const input = document.createElement('input');
      input.type = 'number'; input.min = String(min); input.max = String(max);
      input.step = String(step); input.value = String(value);
      input.onchange = () => {
        const next = Number(input.value);
        if (Number.isFinite(next) && next >= min && next <= max) {
          if (next === value) return;
          const before=snapshot(),beforeGuides=JSON.stringify(guides);
          set(next);
          if(geometry)refreshAttachedSpirals(guides.filter(guide=>guide.type!=='spiral').map(guide=>guide.id));
          if(beforeGuides!==JSON.stringify(guides)){undoStack.push({state:before,project:false,afterRevision:getContentRevision()});redoStack.length=0;persist('更新工程线形参数');}
          else {setEngineeringConstraints(getProject(),scope,designConstraints());preferencesChanged();}
          if (document.activeElement === input) redraw(); else refresh();
        }
      };
      row.append(input); section.append(row);
    }
    const { rows } = autoSimplifyControls({
      id: 'engineeringAutoSimplify', label: '生成路径时自动简化节点', enabled: simplifyGenerated,
      project: getProject, toggle(value) { simplifyGenerated = value; refresh(); },
      changed: preferencesChanged,
    });
    section.append(...rows);
    const row = document.createElement('div');
    row.className = 'button-row';
    for (const [label, act, disabled] of [
      ['复制', copySelected, !selectionOrder.length],
      ['粘贴', pasteSelected, !clipboard],
      ['删除', deleteSelected, !selectionOrder.length],
      ['生成路径', generatePath, !selectionOrder.length],
    ]) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = label;
      button.disabled = disabled; button.onclick = act;
      row.append(button);
    }
    // Editing actions remain available through the existing map commands.
    container.append(section);
    return true;
  }

  function overlay() {
    if (!active) return { references: '', annotations: '', transient: '' };
    const scale = getScale(), view = getView();
    const pad = 48 / scale;
    const box = { x: view.x - pad, y: view.y - pad,
      x2: view.x + view.w + pad, y2: view.y + view.h + pad };
    const key = [view.x, view.y, view.w, view.h, scale, ...selectionOrder].join(':');
    const cached = referencePaint?.guides === guides && referencePaint.key === key && !dragging && referencePaint;
    const displayed = cached?.displayed || guides.filter((guide) => !guide.invalid && referenceTouchesBox(guide, box));
    const selectedIds = new Set(selectionOrder);
    const stroke = (selected) => selected ? '#1378a1' : '#496a5a';
    const guidesMarkup = cached?.markup ?? displayed.map((guide) => {
      const selected = selectedIds.has(guide.id);
      const color = guide.type === 'spiral'
        ? selected ? '#1378a1' : '#218d70' : stroke(selected);
      const width = (guide.type === 'spiral' ? 3.5 : selected ? 2.8 : 1.8) / scale;
      if (guide.type === 'circle')
        return `<circle cx="${guide.center.x}" cy="${guide.center.y}" r="${guide.radius}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
      return `<path d="${referencePath(guide)}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
    }).join('');
    const revisedPrevious = quickPreview?.segment?.previous;
    const fixedDraft = action === 'quick' ? (quickDraft?.pieces || [])
      .map((piece, i, pieces) => draftGuide(
        revisedPrevious && i === pieces.length - 1 ? revisedPrevious : piece)) : [];
    const quickMinimum = quickSettings().radius;
    const config = settings(getProject());
    const warningKey = [ignoreDesignWarnings, quickMinimum, minimumRadius, routeAttempted,
      config.engineeringRadiusLabels].join(':');
    const annotationCache = cached?.warningKey === warningKey ? cached : null;
    const warningEntries = annotationCache?.warnings ?? currentWarnings();
    const draftWarnings = action === 'quick' && !ignoreDesignWarnings
      ? [...fixedDraft, ...(quickPreview?.references || [])]
        .flatMap((guide) => radiusWarnings(guide, quickMinimum)) : [];
    const radiusLabels = !config.engineeringRadiusLabels ? '' : annotationCache?.radiusLabels ?? engineeringRadiusLabels(displayed, scale, view,
      warningEntries.map(({ point }) => ({
        left: point.x - 11 / scale, right: point.x + 11 / scale,
        top: point.y - 11 / scale, bottom: point.y + 11 / scale,
      })));
    const handles = cached?.handles ?? displayed.filter((guide) => selectedIds.has(guide.id))
      .flatMap((guide) => guideHandles(guide).map(({ point: p, key }) =>
        `<circle data-engineering-handle="${guide.id}:${key}" cx="${p.x}" cy="${p.y}" r="${2.75 / scale}" fill="white" stroke="#147ea2" stroke-width="${2 / scale}"/>`)).join('');
    referencePaint = dragging ? null : { guides, key, displayed, markup: guidesMarkup,
      warningKey, warnings: warningEntries, radiusLabels, handles };
    let draft = '';
    if (action === 'quick') {
      const strokes = (references, opacity) => references.map((guide) => {
        const d = referencePath(guide);
        return `<path d="${d}" fill="none" stroke="#247ddb" stroke-width="${2.5 / scale}" opacity="${opacity}"/>`;
      }).join('');
      const fixedPoints = (quickDraft?.points || []).map((p, i, points) =>
        revisedPrevious && i === points.length - 1 ? revisedPrevious.end : p);
      const points = [...fixedPoints, ...(quickPreview ? [quickPreview.point] : [])];
      const { continuation, arcs } = quickContinuationPreviews(quickPreview?.segment, quickPreview?.options,
        spacing, settings(getProject()), quickNextRadius);
      const ray = continuation && quickRayEnd(continuation.end, view, 12 / scale);
      if (ray) draft += `<g data-engineering-quick-exit opacity=".52">${strokes(continuation.transitions, 1)}<path data-engineering-quick-ray d="${pathData([continuation.end, ray])}" fill="none" stroke="#247ddb" stroke-width="${2 / scale}"/></g>`;
      for (const { direction, guides } of arcs)
        draft += `<g data-engineering-quick-arc="${direction}" opacity=".42">${strokes(guides, 1)}</g>`;
      draft += `<g data-engineering-quick-preview>${strokes(fixedDraft, 1)}${strokes(quickPreview?.references || [], .7)}` +
        points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${3 / scale}" fill="white" stroke="#247ddb" stroke-width="${1.5 / scale}"/>`).join('') + '</g>';
      const radius = radiusGeometry(cursor);
      if (radius?.radius) draft += `<path d="${pathData([radius.center, radius.radialPoint])}" stroke="#247ddb" stroke-width="${1 / scale}" stroke-dasharray="${4 / scale} ${4 / scale}"/>`;
    }
    if (dragging?.kind === 'box') {
      const x = Math.min(dragging.start.x, dragging.end.x);
      const y = Math.min(dragging.start.y, dragging.end.y);
      const w = Math.abs(dragging.end.x - dragging.start.x);
      const h = Math.abs(dragging.end.y - dragging.start.y);
      draft = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#278aab" fill-opacity=".09" stroke="#167a9d" stroke-width="${1.4 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
    }
    if (pending.length && cursor) {
      if (action === 'line')
        draft = `<path d="M${pending[0].x},${pending[0].y}L${cursor.x},${cursor.y}" stroke="#298365" stroke-width="${2 / scale}"/>`;
      if (action === 'circle') {
        const geometry = radiusGeometry(cursor);
        draft = circleDraftMarkup(geometry, pending, cursor, scale);
      }
      if (action === 'arc') {
        if (pending.length >= 2) {
          let arc = null;
          if (arcMode === 'center-start-end')
            arc = createArc(pending[0], pending[1], cursor);
          else if (arcMode === 'start-center-end')
            arc = createArc(pending[1], pending[0], cursor);
          else {
            const geometry = radiusGeometry(cursor);
            if (geometry) arc = createArc(geometry.center, pending[0], pending[1]);
          }
          if (arc && arc.radius > 0.2)
            draft = `<path d="${arcPath(arc)}" fill="none" stroke="#298365" stroke-width="${2 / scale}"/>`;
          if (arcMode === 'start-end-radius')
            draft += `<path d="M${pending[0].x},${pending[0].y}L${pending[1].x},${pending[1].y}" fill="none" stroke="#298365" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
        }
      }
      if (action === 'arc' && pending.length === 1)
        draft += `<path d="M${pending[0].x},${pending[0].y}L${cursor.x},${cursor.y}" fill="none" stroke="#298365" stroke-width="${1 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
    }
    const bisector = action === 'circle' && circleMode === 'center-radius' &&
      !pending.length && cursor && isSnapEnabled() && config.engineeringBisectorSnapping
      ? engineeringBisectorSnap(guides, cursor, 48 / scale, view) : null;
    if (bisector) {
      const u = bisector.direction, half = 40 / scale;
      draft += `<path d="M${bisector.x - u.x * half},${bisector.y - u.y * half}L${bisector.x + u.x * half},${bisector.y + u.y * half}" stroke="#d7822e" stroke-width="${1.3 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>`;
    }
    const escapeText = (value) => String(value).replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
    const marker = (entry, color, symbol, collapsible = false, preview = false) => {
      if (!entry?.point || !finitePoint(entry.point)) return '';
      const key = `${entry.point.x}:${entry.point.y}:${entry.message}`;
      const gapMarker = entry.ends?.length === 2 && entry.ends.every(finitePoint)
        ? `<path d="M${entry.ends[0].x},${entry.ends[0].y}L${entry.ends[1].x},${entry.ends[1].y}" fill="none" stroke="${color}" stroke-width="${1.5 / scale}" stroke-dasharray="${3 / scale} ${3 / scale}"/>` +
          entry.ends.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="${1.5 / scale}" fill="white" stroke="${color}" stroke-width="${1.5 / scale}"/>`).join('') : '';
      const detail = !preview && (!collapsible || expandedWarning === key)
        ? `<text x="${entry.point.x + 12 / scale}" y="${entry.point.y - 10 / scale}" font-size="${12 / scale}" fill="${color}" stroke="white" stroke-width="${3.5 / scale}" paint-order="stroke">${escapeText(entry.message)}</text>` : '';
      return `<g ${collapsible && !preview ? `data-engineering-warning="${escapeText(key)}" pointer-events="all" style="cursor:pointer"` : 'pointer-events="none"'}>${gapMarker}${issueMarker(entry.point, scale, symbol === '!' ? 'warning' : 'error')}${detail}</g>`;
    };
    const marks = currentIssues().map((entry) => marker(entry, '#ae4236', '×')).join('') +
      warningEntries.map((entry) => marker(entry, '#c78a16', '!', true)).join('') +
      draftWarnings.map((entry) => marker(entry, '#c78a16', '!', false, true)).join('');
    const preview = action === 'path' && selectionOrder.length
      ? selectedRoute().points : [];
    const route = preview.length
      ? `<path d="${pathData(preview)}" fill="none" stroke="#2e8565" stroke-width="${Math.max(rememberedWidth(), 3 / scale)}" opacity=".55"/>` : '';
    return { references: guidesMarkup, annotations: radiusLabels, transient: `${route}${handles}${draft}${marks}` };
  }
  function paintOverlay(root) {
    if (!root.firstElementChild)
      root.innerHTML = '<g data-engineering-overlay="true"><g data-engineering-references></g><g></g><g></g></g>';
    const { references, annotations, transient } = overlay();
    const children = root.firstElementChild.children;
    for (const [index, markup] of [references, annotations, transient].entries()) {
      const layer = children[index];
      if (layer.engineeringMarkup === markup) continue;
      layer.innerHTML = markup;
      layer.engineeringMarkup = markup;
    }
  }
  return { begin, startQuick, close, onLayerChange, renderPanel, paintOverlay, undo, redo,
    canCreateTransition: () => selectedReferences().length === 2,
    generateSelectedPath: generatePath,
    createSelectedTransition: connectSelected,
    copySelectedReferences: copySelected,
    cutSelectedReferences: () => copySelected() && deleteSelected(),
    canPasteReferences: () => active && !!clipboard,
    pasteReferences: pasteSelected,
    deleteSelectedReferences: deleteSelected,
    resume: () => {
      if (!active) return;
      setTool(['select', 'path'].includes(action) ? 'select' : 'engineering', true,
        {engineering:true,preserveSelection:true,deferRender:true});
      map.style.cursor = action === 'select' ? 'default' : 'crosshair';
      updateChrome();
    },
    syncFromProject, handleKey,
    refreshQuickSnap: () => {
      if (action === 'quick' && quickCursor) {
        previewQuick(quickCursor); updateStatus(); updateRadiusPrompt(); redraw();
      }
    },
    hasReferenceSelection: () => active && selectionOrder.length > 0,
    canUndo: () => active && undoStack.length > 0,
    canRedo: () => active && redoStack.length > 0,
    isActive: () => active,
    selectReferences: () => { if (active && action !== 'select' && action !== 'box') setAction('select'); },
    ownsQuickDraw: () => action === 'quick' && ownsMapEvent(),
    ownsGuideDraw: () => ['line', 'circle', 'arc'].includes(action) && ownsMapEvent(),
    canStartPrimitive: () => ['circle', 'arc'].includes(action) &&
      pending.length < (action === 'circle' && circleMode === 'center-radius' ? 1 : 2),
    placeTouchPoint(raw) {
      if (!ownsMapEvent()) return;
      if (action === 'quick') placeQuick(raw);
      else if (['line', 'circle', 'arc'].includes(action)) placePrimitive(raw);
    },
    quickDrawingState: () => ({
      undo: undoStack.at(-1)?.state.action === 'quick' && !undoStack.at(-1)?.project,
      redo: redoStack.at(-1)?.state.action === 'quick' && !redoStack.at(-1)?.project,
      finish: !!quickDraft?.pieces.length,
    }),
    undoQuickPoint: () => undo(),
    redoQuickPoint: () => redo(),
    finishQuickDrawing: finishQuick,
    cancelQuickDrawing() {
      setAction('select');
      while (undoStack.at(-1)?.state.action === 'quick' && !undoStack.at(-1)?.project) undoStack.pop();
      redoStack.length = 0;
    },
    hint: () => {
      const keys=settings(getProject()).shortcuts;
      return [['engineeringLine','线段'],['engineeringCircle','圆'],
        ['engineeringArc','圆弧'],['engineeringTrim','修剪'],
        ['engineeringBox','框选'],['engineeringQuick','快捷绘制'],['engineeringSpiral','缓和曲线']]
        .filter(([name])=>keys[name]).map(([name,label])=>`${label}(${shortcutLabel(keys[name])})`)
        .concat('生成路径(Enter/E)').join(' ');
    },
  };
}

