import { propertyTabs } from '../../smart-roads/ui/property-tabs.js';
import { matchesKey } from '../input/bindings.js';
import { issueMarker } from '../render/issue-marker.js';
import { ROAD_RAMP_PRESETS } from '../model/engineering-constraints.js';
import { applyInterchange, previewInterchangeOverpasses } from '../model/interchange.js';
import { atDistance } from '../geometry/line-math.js';
import { interchangePlan, interchangeSite } from '../geometry/interchange.js';
import { INTERCHANGE_PRESETS, canRotateInterchange } from '../geometry/interchange-presets.js';
import { t } from './i18n.js';

const TOOL = 'road-interchange';
const unit = angle => ({ x: Math.cos(angle), y: Math.sin(angle) });
const offset = (p, ray, d) => ({ x: p.x + ray.x * d, y: p.y + ray.y * d });
const bearing = v => Math.atan2(v.y, v.x);
const angleBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const pathData = points => points.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(4)},${q.y.toFixed(4)}`).join(' ');
const initialValues = () => ({ scale: 1, directions: {}, parts: {}, orientation: 0 });
const initialConstraints = ({ minimumRadius, curvatureRate, maximumTransitionLength } = ROAD_RAMP_PRESETS[0]) =>
  ({ minimumRadius, rate: curvatureRate, length: maximumTransitionLength, method: 'rate' });
const previews = new Map();
const complete = plan => plan.ramps.length > 0 && !plan.unavailable.length && !plan.sharedUnavailable && !plan.conflict;

// At overview scale a cluster of five bends cannot share the same short
// angular sector. Keep their clockwise order, and rotate the ring of
// controls to minimise the angular displacement from their own curves.
function distributedRays(handles) {
  const sorted = [...handles].sort((a, b) => bearing(a.ray) - bearing(b.ray));
  const pitch = 2 * Math.PI / sorted.length;
  const phase = sorted.reduce((sum, h, i) => sum + bearing(h.ray) - i * pitch, 0) / sorted.length;
  return new Map(sorted.map((h, i) => [h.id, unit(phase + i * pitch)]));
}

function thumbnail(preset) {
  if (previews.has(preset.id)) return previews.get(preset.id);
  const nodes = { west: { x: -2400, y: 0 }, east: { x: 2400, y: 0 },
    north: { x: 0, y: preset.arms === 3 ? 0 : -2400 }, south: { x: 0, y: 2400 } };
  const features = [
    { id: 'a', category: 'motorway', geometry: 'line', nodes: ['west', 'east'] },
    { id: 'b', category: 'primary', geometry: 'line', nodes: ['north', 'south'] },
  ];
  const project = { features, nodes, extensions: {} };
  const site = interchangeSite(project, ['a', 'b'], project, { x: 0, y: 0 });
  const { ramps, feeders, surfaceLinks } = interchangePlan(site, preset, initialValues(), initialConstraints());
  const radius = Math.max(preset.size * 1.25, ...ramps.flatMap(r =>
    r.points.map(p => Math.max(Math.abs(p.x) / 1.5, Math.abs(p.y))))) * 1.1;
  const projectPoint = p => ({ x: 80 + p.x * 47 / radius, y: 50 + p.y * 47 / radius });
  const paths = [...feeders, ...ramps, ...surfaceLinks.map(link => ({ points: link.map(end => end.point) }))]
    .map(r => `<path d="${pathData(r.points.map(projectPoint))}" stroke="#1679b5" stroke-width="1.7"/>`).join('');
  const svg = `<svg viewBox="0 0 160 100" aria-hidden="true"><g fill="none" stroke-linecap="round"><path d="M7 50H153 M80 ${preset.arms === 3 ? 50 : 4}V96" stroke="#475967" stroke-width="3"/>${paths}<path d="M71 50H89" stroke="#f8faf7" stroke-width="5"/><path d="M71 50H89" stroke="#475967" stroke-width="3"/></g></svg>`;
  previews.set(preset.id, svg);
  return svg;
}

export function installInterchangeTool({ map, point, getProject, selected, scene, focus, getScale,
  setTool, edit, select, redraw, refreshOverlay, panels, showPanel, notify, editable }) {
  const button = document.querySelector('[data-road-tool="road-interchange"]');
  let site, owner, plan, drag, activeHandle, panel, queued = 0, upper, overpasses = [];
  let preset = INTERCHANGE_PRESETS[0], criteria = initialConstraints(), values = initialValues();
  let chosenUpper = null;
  const orientationValues = new Map();
  let stableRays = new Map();
  const isActive = () => !!site;
  const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };

  function close() {
    cancelAnimationFrame(queued);
    queued = 0;
    if (drag && map.hasPointerCapture(drag.pointer)) map.releasePointerCapture(drag.pointer);
    site = owner = plan = drag = panel = activeHandle = null;
    map.style.cursor = '';
    button?.classList.remove('active');
    button?.setAttribute('aria-pressed', 'false');
  }

  function calculate(resetRays = false, fitDefault = false) {
    // The long axis of the hairpin layout carries the overpass. The
    // cross street has closely spaced at-grade junctions on both sides.
    upper = chosenUpper ?? (preset.urban === 'frontage' ? (values.orientation + 1) % 2 : 0);
    if (panel) panel.querySelector('[data-interchange-upper]').value = String(upper);
    plan = interchangePlan(site, preset, values, criteria);
    if (fitDefault && !plan.wrongArmCount && !complete(plan)) {
      for (const scale of [.8, .63, .48, .35, .24, .15, .09]) {
        const next = { ...values, scale, layoutScale: scale };
        const candidate = interchangePlan(site, preset, next, criteria);
        if (complete(candidate)) {
          values = next;
          plan = candidate;
          break;
        }
      }
    }
    overpasses = plan.wrongArmCount ? [] : previewInterchangeOverpasses(owner, site, plan, upper);
    if (resetRays && plan.handles.length >= 16) {
      stableRays = distributedRays(plan.handles);
    } else if (resetRays) {
      const occupied = site.arms.map(bearing);
      const azimuth = bearing(site.arms[0]);
      occupied.push(azimuth + .42);
      if (canRotateInterchange(preset)) occupied.push(azimuth - .58);
      const step = Math.min(.27, 4.8 / (occupied.length + plan.handles.length));
      stableRays = new Map(plan.handles.map(h => {
        const desired = bearing(h.ray);
        const clear = angle => occupied.every(other => angleBetween(other, angle) >= step);
        let result = desired;
        for (let i = 1; !clear(result) && i <= 72; i++)
          result = desired + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 36;
        occupied.push(result);
        return [h.id, unit(result)];
      }));
    }
    if (panel) {
      const warning = plan.handles.some(item => item.warning);
      const transition = plan.handles.some(item => item.shortened);
      panel.querySelector('[data-interchange-radius-warning]').hidden = !warning;
      panel.querySelector('[data-interchange-transition-warning]').hidden = !transition;
      panel.querySelector('[data-interchange-insufficient]').hidden = plan.wrongArmCount || plan.conflict || complete(plan);
      const topology = panel.querySelector('[data-interchange-topology]');
      topology.hidden = !plan.wrongArmCount && !plan.conflict;
      if (plan.conflict) topology.textContent = t('匝道相互穿插，请调整半径或立交方向');
      if (plan.wrongArmCount) topology.textContent = t(preset.arms === 3
        ? '此立交需要一条道路在交点结束'
        : '此立交需要两条道路都穿过交点');
      panel.querySelector('[data-interchange-commit]').disabled = !complete(plan);
    }
  }

  function begin() {
    if (site) { panels(); showPanel(); return; }
    const project = getProject(), viewScene = scene(), ids = selected();
    if (ids.some(id => {
      const feature = project.features.find(f => f.id === id) || viewScene.features.find(f => f.id === id);
      return feature && !editable(feature);
    })) { notify('请选择两条可编辑的道路生成立交'); return; }
    try {
      const candidate = interchangeSite(project, ids, viewScene, focus());
      if ([...candidate.shafts, ...candidate.carriers.flat()].some(feature => !editable(feature))) {
        notify('请选择两条可编辑的道路生成立交');
        return;
      }
      site = candidate;
    } catch (error) {
      notify(error.message);
      return;
    }
    owner = project;
    orientationValues.clear();
    activeHandle = null;
    if (site.armCount !== (preset.arms || 4))
      preset = INTERCHANGE_PRESETS.find(item => item.id === (site.armCount === 3 ? 'trumpet' : 'cloverleaf'));
    values = initialValues();
    chosenUpper = null;
    setTool(TOOL, false, { deferRender: true });
    if (!site) return;
    button?.classList.add('active');
    button?.setAttribute('aria-pressed', 'true');
    calculate(true, true);
    redraw();
    panels();
    showPanel();
  }

  function changePreset(next) {
    preset = next;
    orientationValues.clear();
    values = initialValues();
    activeHandle = null;
    calculate(true, true);
    panel?.querySelectorAll('[data-interchange-preset]').forEach(button => {
      const selected = button.dataset.interchangePreset === preset.id;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    refreshOverlay();
  }

  function rotate() {
    // After a turn the same movement id can denote a different kind of
    // ramp. Its old radius (or straight length) belongs to that layout.
    const positions = preset.diamond || preset.arms === 3 || preset.urban === 'frontage' ? 2 : 4;
    const orientation = (values.orientation + 1) % positions;
    orientationValues.set(values.orientation, { values, stableRays });
    const restored = orientationValues.get(orientation);
    values = restored?.values ?? { ...initialValues(), orientation };
    if (restored) stableRays = restored.stableRays;
    activeHandle = null;
    calculate(!restored, !restored);
    refreshOverlay();
  }

  function commit() {
    if (!site || owner !== getProject() || !complete(plan)) return;
    edit(() => {
      applyInterchange(owner, site, plan, { upper });
      // Commit can split the stem and retire its old nodes. Panels are
      // rebuilt synchronously by edit(), so discard the preview first.
      close();
      select([]);
    }, '生成立交');
    setTool('select');
  }

  function handles() {
    const scale = getScale(), size = preset.size * values.scale;
    const radial = (amount, padding) => ({ amount, distance: padding / scale + amount });
    const common = [{ id: 'scale', kind: 'scale', ray: unit(bearing(site.arms[0]) + .42),
      ...radial(size * .30, 22) }];
    const groups = [...new Set(plan.handles.map(h => h.direction))];
    for (const i of groups) common.push({ id: `arm-${i}`, kind: 'direction', direction: i, ray: site.arms[i],
      ...radial(size * (values.directions[i] ?? 1) * .63, 27) });
    const inset = plan.handles.length >= 16 ? Math.max(58, plan.handles.length * 3.25) : 42;
    return [...common, ...plan.handles.map(h => ({
      ...h, ray: stableRays.get(h.id) || h.ray,
      ...radial(h.dimension * 1.03, inset),
    }))];
  }

  function overlay() {
    if (!site || !plan || plan.wrongArmCount) return '';
    const scale = getScale(), { center } = site;
    const paths = [...plan.feeders, ...plan.ramps].map(r => {
      const d = pathData(r.points);
      return `<g data-interchange-${r.collector ? 'feeder' : 'ramp'}="${r.id}"><path d="${d}" stroke="#f0faff" stroke-width="${5 / scale}"/><path d="${d}" stroke="#155d99" stroke-width="${2.5 / scale}"/></g>`;
    }).join('');
    const junctions = plan.surfaceLinks.map(link =>
      `<path d="${pathData(link.map(end => end.point))}" stroke="#155d99" stroke-width="${2.5 / scale}"/>`).join('');
    const bridges = overpasses.map(({ line, from, to }) => {
      const d = pathData([atDistance(line, from), ...line.points.filter((_, i) =>
        line.stations[i] > from && line.stations[i] < to), atDistance(line, to)]);
      return `<path d="${d}" stroke="#f0faff" stroke-width="${8 / scale}"/><path d="${d}" stroke="#67a5ce" stroke-width="${5 / scale}"/>`;
    }).join('');
    const controls = handles().map(h => {
      const q = offset(center, h.ray, h.distance);
      const on = activeHandle === h.id;
      const paint = h.kind === 'scale' ? '#123f6b' : h.kind === 'direction' ? '#2678b6' : '#e3f6ff';
      const shape = h.kind === 'scale'
        ? '<path d="M0 -11 11 0 0 11 -11 0Z"/><path d="M-4 0H4M0-4V4" stroke="#fff" stroke-width="1.5"/>'
        : h.kind === 'direction' ? '<rect x="-7" y="-7" width="14" height="14" rx="4"/>'
          : h.kind === 'straight' ? '<rect x="-6" y="-5" width="12" height="10" rx="2"/><path d="M-3 0H3"/>'
            : '<circle r="5.5"/>';
      return `<path d="M${center.x},${center.y}L${q.x},${q.y}" stroke="#388ac5" stroke-width="${(on ? 1.5 : .7) / scale}" stroke-dasharray="${3 / scale} ${4 / scale}" opacity="${on ? .85 : .32}"/>
        <g transform="translate(${q.x} ${q.y}) scale(${1 / scale})" data-interchange-handle="${h.id}" pointer-events="all" style="cursor:${drag ? 'grabbing' : 'grab'}" fill="${paint}" stroke="#174c79" stroke-width="1.6">
          <circle r="13" fill="transparent" stroke="none"/>${on ? '<circle r="12" fill="#d9f0ff" stroke="#3a8ed1"/>' : ''}${shape}
          ${on && h.value ? `<text x="11" y="-12" fill="#123655" stroke="#fff" stroke-width="3" paint-order="stroke" font-size="12">${h.kind === 'curve' ? 'R' : ''}${Math.round(h.value)} m</text>` : ''}
        </g>`;
    }).join('');
    const markers = [];
    for (const { warning, point } of plan.handles) {
      if (warning && point && !markers.some(q => Math.hypot(q.x - point.x, q.y - point.y) * scale < 20))
        markers.push(point);
    }
    const warnings = markers.map(q => issueMarker(q, scale, 'warning')).join('');
    const toggle = offset(center, unit(bearing(site.arms[0]) - .58), Math.max(36 / scale, preset.size * values.scale * .52));
    const rotate = canRotateInterchange(preset) ? `<g transform="translate(${toggle.x} ${toggle.y}) scale(${1 / scale})"
        data-interchange-rotate pointer-events="all" role="button" tabindex="0" aria-label="${t('切换立交方向')}" style="cursor:pointer">
        <circle r="12" fill="#f2faff" stroke="#1d5787" stroke-width="1.5"/>
        <path d="M5 -4 A7 7 0 1 0 6 4 M5 -8V-3H0" stroke="#1d5787" stroke-width="1.7" stroke-linecap="round"/>
      </g>` : '';
    return `<g data-interchange-overlay fill="none" pointer-events="none">${paths}${bridges}${junctions}${warnings}${controls}${rotate}</g>`;
  }

  function renderPanel(container) {
    if (site && owner !== getProject()) close();
    if (!site) return false;
    const section = document.createElement('section');
    section.className = 'smart-editor interchange-editor';
    section.dataset.panel = 'interchange';
    section.innerHTML = `<div class="button-row"><button type="button" class="primary" data-interchange-commit>生成立交</button><button type="button" data-interchange-cancel>取消</button></div>
      <p class="engineering-warning" data-interchange-radius-warning>曲线半径小于最小半径</p>
      <p class="engineering-warning" data-interchange-transition-warning>部分缓和曲线需要缩短以适应匝道转角</p>
      <p class="engineering-warning" data-interchange-insufficient>所选道路没有足够空间容纳此立交</p>
      <p class="engineering-warning" data-interchange-topology hidden></p>
      <label>上跨道路<select data-interchange-upper><option value="0">第一条道路</option><option value="1">第二条道路</option></select></label>
      <label>匝道参数<select data-interchange-design>${ROAD_RAMP_PRESETS.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
      <label>最小半径 / m<input type="number" min="1" step="1" data-interchange-minimum></label>
      <label>缓和曲线控制方式<select data-interchange-method><option value="rate">曲率变化率</option><option value="length">最大缓和曲线长度</option></select></label>
      <label data-interchange-rate-row>曲率变化率 / 10⁻⁶ m⁻²<input type="number" min="0.001" step="any" data-interchange-rate></label>
      <label data-interchange-length-row>最大缓和曲线长度 / m<input type="number" min="1" step="any" data-interchange-length></label>
      <div class="engineering-candidates interchange-candidates"></div>`;
    const find = selector => section.querySelector(`[data-interchange-${selector}]`);
    find('upper').querySelectorAll('option').forEach((item, i) => {
      if (site.shafts[i].name) item.textContent = site.shafts[i].name;
    });
    find('upper').value = String(upper);
    find('upper').onchange = e => {
      chosenUpper = upper = Number(e.target.value);
      if (!plan.wrongArmCount) overpasses = previewInterchangeOverpasses(owner, site, plan, upper);
      refreshOverlay();
    };
    find('commit').onclick = commit;
    find('cancel').onclick = () => setTool('select');
    find('design').value = criteria.preset ?? ROAD_RAMP_PRESETS[0].id;
    find('design').onchange = e => {
      const p = ROAD_RAMP_PRESETS.find(item => item.id === e.target.value);
      criteria = { ...initialConstraints(p), preset: p.id, method: criteria.method };
      calculate();
      panels();
      refreshOverlay();
    };
    find('method').value = criteria.method;
    find('method').onchange = e => {
      criteria.method = e.target.value;
      calculate();
      panels();
      refreshOverlay();
    };
    find('rate-row').hidden = criteria.method !== 'rate';
    find('length-row').hidden = criteria.method !== 'length';
    for (const [id, key, factor] of [['minimum', 'minimumRadius', 1], ['rate', 'rate', 1e6], ['length', 'length', 1]]) {
      const input = find(id);
      input.value = String(Number((criteria[key] * factor).toPrecision(8)));
      input.onchange = () => {
        if (input.validity.valid && input.valueAsNumber > 0) criteria[key] = input.valueAsNumber / factor;
        input.value = String(Number((criteria[key] * factor).toPrecision(8)));
        calculate();
        refreshOverlay();
      };
    }
    const list = section.querySelector('.interchange-candidates');
    for (const candidate of INTERCHANGE_PRESETS) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'engineering-candidate' + (candidate === preset ? ' active' : '');
      item.dataset.interchangePreset = candidate.id;
      item.setAttribute('aria-pressed', String(candidate === preset));
      item.innerHTML = `${thumbnail(candidate)}<span>${candidate.name}</span>`;
      item.onclick = () => changePreset(candidate);
      list.append(item);
    }
    container.replaceChildren(section);
    panel = section;
    calculate();
    propertyTabs(container, 'interchange', 'interchange:active', { force: true });
    return true;
  }

  button?.addEventListener('click', begin);
  map.addEventListener('editor-tool-change', e => { if (site && e.detail.tool !== TOOL) close(); });
  map.addEventListener('pointerdown', e => {
    if (!site || e.button !== 0) return;
    const element = e.target.closest?.('[data-interchange-handle]');
    const flip = e.target.closest?.('[data-interchange-rotate]');
    if (flip) { consume(e); rotate(); return; }
    if (!element) return;
    const handle = handles().find(h => h.id === element.dataset.interchangeHandle);
    if (!handle) return;
    consume(e);
    activeHandle = handle.id;
    drag = { handle, pointer: e.pointerId, origin: point(e), initial: {
      scale: values.scale, direction: values.directions[handle.direction] ?? 1,
      part: values.parts[handle.id] ?? 1,
    } };
    map.setPointerCapture(e.pointerId);
    refreshOverlay();
  }, true);
  map.addEventListener('pointermove', e => {
    if (drag?.pointer !== e.pointerId) return;
    consume(e);
    const { handle, origin, initial } = drag;
    const q = point(e);
    const movement = (q.x - origin.x) * handle.ray.x + (q.y - origin.y) * handle.ray.y;
    const factor = 1 + movement / handle.amount;
    const bounded = value => Math.max(.025, Math.min(16, value));
    if (handle.kind === 'scale') values.scale = bounded(initial.scale * factor);
    else if (handle.kind === 'direction') values.directions[handle.direction] = bounded(initial.direction * factor);
    else values.parts[handle.id] = bounded(initial.part * factor);
    if (!queued) queued = requestAnimationFrame(() => {
      queued = 0;
      if (!site) return;
      calculate();
      refreshOverlay();
    });
  }, true);
  function endDrag(e) {
    if (drag?.pointer !== e.pointerId) return;
    consume(e);
    if (map.hasPointerCapture(e.pointerId)) map.releasePointerCapture(e.pointerId);
    drag = null;
    calculate();
    refreshOverlay();
  }
  map.addEventListener('pointerup', endDrag, true);
  map.addEventListener('pointercancel', endDrag, true);
  function handleKey(event, keys) {
    if (!site || event.target.closest?.('input,select,textarea,dialog')) return false;
    if (event.target.closest?.('[data-interchange-rotate]') && ['Enter', ' '].includes(event.key)) {
      consume(event); rotate(); return true;
    }
    if (matchesKey(event, keys.cancel)) { consume(event); setTool('select'); return true; }
    if (matchesKey(event, keys.finish)) { consume(event); if (!event.repeat) commit(); return true; }
    return false;
  }
  return { begin, close, overlay, renderPanel, handleKey, isActive };
}
