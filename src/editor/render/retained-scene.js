import { yieldCameraWork } from './camera-client.js';

const scenes = new WeakMap();
const svgNS = 'http://www.w3.org/2000/svg';

// Preserve unchanged SVG paths when a small edit changes a large scene. The
// parsed target is still the complete renderer output; matching nodes merely
// retain their browser geometry instead of being destroyed and uploaded again.
export function updateSVGContents(element, markup) {
  if (!element.firstChild || markup.length < 20000) {
    element.innerHTML = markup;
    return;
  }
  const target = document.createElementNS(svgNS, 'g');
  target.innerHTML = markup;
  patchChildren(element, target);
}

function patchChildren(element, target) {
  const patch = (current, next) => {
    if (current.isEqualNode(next)) return;
    if (
      current.nodeType !== next.nodeType ||
      current.nodeName !== next.nodeName ||
      current.namespaceURI !== next.namespaceURI
    ) {
      current.replaceWith(next);
      return;
    }
    if (current.nodeType !== 1) {
      current.nodeValue = next.nodeValue;
      return;
    }
    for (const attr of [...current.attributes])
      if (!next.hasAttributeNS(attr.namespaceURI, attr.localName))
        current.removeAttributeNS(attr.namespaceURI, attr.localName);
    for (const attr of next.attributes)
      if (current.getAttributeNS(attr.namespaceURI, attr.localName) !== attr.value)
        current.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    children(current, next);
  };
  const children = (current, next) => {
    const old = [...current.childNodes],
      wanted = [...next.childNodes];
    let start = 0,
      oldEnd = old.length,
      newEnd = wanted.length;
    while (start < oldEnd && start < newEnd && old[start].isEqualNode(wanted[start])) start++;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1].isEqualNode(wanted[newEnd - 1])) {
      oldEnd--;
      newEnd--;
    }
    const count = Math.min(oldEnd - start, newEnd - start);
    for (let i = 0; i < count; i++) patch(old[start + i], wanted[start + i]);
    for (let i = start + count; i < oldEnd; i++) old[i].remove();
    const anchor = old[oldEnd] || null;
    for (let i = start + count; i < newEnd; i++) current.insertBefore(wanted[i], anchor);
  };
  children(element, target);
}

// Geometry and decorations keep their ordinary painter order. Replacing a
// name or adding a point only changes the decoration group, so Chromium does
// not parse, lay out and upload thousands of unchanged paths again.
// The renderer supplies complete SVG fragments in painter order. Compare
// those exact strings and parse only changed fragments, keeping the same DOM
// tree as a full render without guessing SVG boundaries from source text.
function updateGeometryPlan(scene, plan, patchRoadBands) {
  const parse = (markup) => {
    const temp = document.createElementNS(svgNS, 'g');
    temp.innerHTML = markup;
    return [...temp.childNodes];
  };
  let state = scene.geometryPlan;
  if (!state || state.main.parentNode !== scene.geometryNode) {
    const main = document.createElementNS(svgNS, 'g');
    main.setAttribute('stroke-linecap', 'round');
    main.setAttribute('stroke-linejoin', 'round');
    scene.geometryNode.replaceChildren(main);
    state = scene.geometryPlan = { main, prefix: null, prefixNodes: [], items: new Map() };
  }
  if (state.prefix !== plan.prefix) {
    for (const node of state.prefixNodes) node.remove();
    state.prefixNodes = parse(plan.prefix);
    for (const node of state.prefixNodes) scene.geometryNode.insertBefore(node, state.main);
    state.prefix = plan.prefix;
  }
  const next = new Map(),
    records = [],
    changed = [],
    occurrences = new Map();
  for (const item of plan.items) {
    const occurrence = occurrences.get(item.key) || 0;
    occurrences.set(item.key, occurrence + 1);
    const key = item.key + ':' + occurrence,
      prior = state.items.get(key);
    const record =
      prior && prior.markup === item.markup && prior.nodes.every((node) => node.parentNode === state.main)
        ? prior
        : { markup: item.markup, nodes: [] };
    next.set(key, record);
    records.push(record);
    if (prior !== record) changed.push({ prior, record });
  }
  // One fragment parse for each batch of changed paint items. Each detached
  // wrapper is discarded, so painter order and the final SVG tree are exact.
  for (let start = 0; start < changed.length; start += 128) {
    const batch = changed.slice(start, start + 128);
    const wrappers = parse(batch.map(({ record }) => `<g>${record.markup}</g>`).join(''));
    for (const [i, { prior, record }] of batch.entries()) {
      const nodes = [...wrappers[i].childNodes];
      record.nodes = nodes;
      for (const [j, old] of (prior?.nodes || []).entries()) {
        const updated = nodes[j];
        const roadBand = patchRoadBands && old.getAttribute?.('data-structure-layer');
        if (roadBand && roadBand === updated?.getAttribute?.('data-structure-layer')) {
          // A width edit can change one casing, fill and junction in a group
          // of thousands of paths. Keep the unaffected browser geometry.
          patchChildren(old, updated);
          nodes[j] = old;
          continue;
        }
        if (old.localName !== 'path' || updated?.localName !== 'path' || old.firstChild || updated.firstChild ||
            old.getAttribute('d') !== updated.getAttribute('d')) {
          old.remove();
          continue;
        }
        for (const attr of [...old.attributes])
          if (!updated.hasAttributeNS(attr.namespaceURI, attr.localName)) old.removeAttributeNS(attr.namespaceURI, attr.localName);
        for (const attr of updated.attributes)
          if (old.getAttributeNS(attr.namespaceURI, attr.localName) !== attr.value) old.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
        nodes[j] = old;
      }
    }
  }
  for (const [key, record] of state.items) if (!next.has(key)) for (const node of record.nodes) node.remove();
  let cursor = state.main.firstChild;
  for (const record of records)
    for (const node of record.nodes) {
      if (node === cursor) cursor = cursor.nextSibling;
      else state.main.insertBefore(node, cursor);
    }
  state.items = next;
}
export function updateRetainedScene(element, { geometry, decorations, geometryPlan, iconCollisions }, { patchRoadBands = false, patchDecorations = false } = {}) {
  let scene = scenes.get(element);
  if (!scene || scene.geometryNode.parentNode !== element || scene.decorationNode.parentNode !== element) {
    const geometryNode = document.createElementNS(svgNS, 'g');
    const decorationNode = document.createElementNS(svgNS, 'g');
    geometryNode.dataset.sceneGeometry = '';
    decorationNode.dataset.sceneDecorations = '';
    decorationNode.setAttribute('stroke-linecap', 'round');
    decorationNode.setAttribute('stroke-linejoin', 'round');
    element.replaceChildren(geometryNode, decorationNode);
    scene = { geometryNode, decorationNode };
    scenes.set(element, scene);
  }
  if (scene.geometry !== geometry) {
    if (geometryPlan) updateGeometryPlan(scene, geometryPlan, patchRoadBands);
    else {
      updateSVGContents(scene.geometryNode, geometry);
      scene.geometryPlan = null;
    }
    scene.geometry = geometry;
    scene.labelNodes = null;
  }
  if (scene.decorations !== decorations) {
    if (patchDecorations) updateSVGContents(scene.decorationNode, decorations);
    else scene.decorationNode.innerHTML = decorations;
    scene.decorations = decorations;
    scene.labelNodes = null;
  }
  scene.iconCollisions = iconCollisions;
}

export function hasSuppressedIcon(element, id) {
  return scenes.get(element)?.iconCollisions?.has(id) ?? false;
}

function parseCameraBatch(batch) {
  const holder = document.createElementNS(svgNS, 'g');
  holder.innerHTML = batch.map(({ markup }) => `<g>${markup}</g>`).join('');
  batch.forEach((record, i) => { record.nodes = [...holder.children[i].childNodes]; });
}

function orderChildren(parent, nodes) {
  const wanted = new Set(nodes);
  for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
  let cursor = parent.firstChild;
  for (const node of nodes) {
    if (node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(node, cursor);
  }
}

async function prepareCameraRoadBand(markup, band, previous, valid) {
  const { structure, fused } = band;
  const prior = previous?.structure === structure && previous.fused === fused ? previous : null;
  const node = prior?.node || document.createElementNS(svgNS, 'g');
  if (!prior) node.setAttribute('data-structure-layer', structure);
  const casingRoot = !fused ? node : prior?.casingRoot || document.createElementNS(svgNS, 'g');
  if (fused && !prior) {
    casingRoot.setAttribute('data-ground-casings', 'true');
    casingRoot.setAttribute('mask', 'url(#ground-casing-fusion)');
    node.append(casingRoot);
  }
  let position = band.casingOffset;
  async function readStrokes(lengths, old, parent) {
    const records = new Map();
    let batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return true;
      await yieldCameraWork();
      if (!valid()) return false;
      parseCameraBatch(batch);
      if (!prior) for (const record of batch) parent.append(...record.nodes);
      batch = [];
      size = 0;
      return true;
    };
    for (const [index, key] of band.keys.entries()) {
      const length = lengths[index], text = markup.slice(position, position += length);
      const saved = old?.get(key);
      if (saved?.markup === text && saved.nodes.every(n => n.parentNode === parent)) records.set(key, saved);
      else {
        const record = { markup: text, nodes: [] };
        records.set(key, record);
        batch.push(record);
        size += length;
        if ((batch.length >= 96 || size >= 64 * 1024) && !await flush()) return null;
      }
    }
    return await flush() ? records : null;
  }
  const casings = await readStrokes(band.casingLengths, prior?.casings, casingRoot);
  if (!casings || !valid()) return null;
  if (fused) position += '</g>'.length;
  const transitions = markup.slice(position, position += band.transitionLength);
  const middle = prior?.middle.markup === transitions ? prior.middle : { markup: transitions, nodes: [] };
  if (middle !== prior?.middle && transitions) parseCameraBatch([middle]);
  if (!prior) node.append(...middle.nodes);
  const surfaces = await readStrokes(band.surfaceLengths, prior?.surfaces, node);
  if (!surfaces || !valid()) return null;
  const result = { structure, fused, node, casingRoot, casings, surfaces, middle };
  if (prior) result.publish = () => {
    const casingNodes = [...casings.values()].flatMap(record => record.nodes);
    const surfaceNodes = [...surfaces.values()].flatMap(record => record.nodes);
    if (fused) orderChildren(casingRoot, casingNodes);
    orderChildren(node, [...(fused ? [casingRoot] : casingNodes), ...middle.nodes, ...surfaceNodes]);
  };
  return result;
}

// Assemble a complete camera frame out of the live tree in short tasks.
// Input can advance the old scene while markup for the new one is parsed.
export async function prepareCameraScene(element, parts, valid, reuseGeometry = false) {
  const previous = scenes.get(element);
  // Reuse same-scale geometry only when there is an existing plan to patch.
  // No live children are moved or removed until the complete frame is ready.
  const reusable = reuseGeometry && parts.geometryPlan && previous?.geometryPlan &&
    previous.geometryPlan.main.parentNode === previous.geometryNode &&
    previous.geometryNode.parentNode === element;
  const geometryNode = reusable ? previous.geometryNode : document.createElementNS(svgNS, 'g');
  const decorationNode = document.createElementNS(svgNS, 'g');
  if (!reusable) geometryNode.dataset.sceneGeometry = '';
  decorationNode.dataset.sceneDecorations = '';
  decorationNode.setAttribute('stroke-linecap', 'round');
  decorationNode.setAttribute('stroke-linejoin', 'round');
  let geometryPlan = null;
  if (parts.geometryPlan) {
    const { prefix, items } = parts.geometryPlan;
    const prior = reusable ? previous.geometryPlan : null;
    const main = prior?.main || document.createElementNS(svgNS, 'g'), occurrences = new Map();
    const prefixHolder = document.createElementNS(svgNS, 'g');
    if (prior?.prefix !== prefix) prefixHolder.innerHTML = prefix;
    geometryPlan = {
      main, prefix, items: new Map(),
      prefixNodes: prior?.prefix === prefix ? prior.prefixNodes : [...prefixHolder.childNodes],
    };
    if (!prior) {
      main.setAttribute('stroke-linecap', 'round');
      main.setAttribute('stroke-linejoin', 'round');
      geometryNode.append(...geometryPlan.prefixNodes, main);
    }
    for (let start = 0; start < items.length;) {
      await yieldCameraWork();
      if (!valid()) return null;
      const batch = [];
      let length = 0;
      const limit = Math.min(items.length, start + 192);
      do {
        const band = reusable && parts.roadBands?.get(start), item = items[start++];
        const occurrence = occurrences.get(item.key) || 0;
        occurrences.set(item.key, occurrence + 1);
        const key = item.key + ':' + occurrence;
        const before = prior?.items.get(key);
        if (before?.markup === item.markup && before.nodes.every(node => node.parentNode === main)) {
          geometryPlan.items.set(key, before);
        } else {
          const record = { markup: item.markup, nodes: null };
          geometryPlan.items.set(key, record);
          if (band) {
            record.band = await prepareCameraRoadBand(item.markup, band, before?.band, valid);
            if (!record.band) return null;
            record.nodes = [record.band.node];
          } else {
            batch.push(record);
            length += item.markup.length;
          }
        }
      } while (start < limit && batch.length < 64 && length < 95000);
      if (batch.length) parseCameraBatch(batch);
    }
    if (!prior) {
      for (const record of geometryPlan.items.values()) main.append(...record.nodes);
    }
  } else geometryNode.innerHTML = parts.geometry;
  const items = parts.decorationItems || [parts.decorations];
  for (let start = 0; start < items.length;) {
    await yieldCameraWork();
    if (!valid()) return null;
    const batch = [];
    let length = 0;
    do {
      const markup = items[start++];
      batch.push(markup);
      length += markup.length;
    } while (start < items.length && batch.length < 96 && length < 128000);
    decorationNode.insertAdjacentHTML('beforeend', batch.join(''));
  }
  const bottom = document.createElementNS(svgNS, 'g');
  bottom.innerHTML = parts.bottom || '';
  return (underlay) => {
    for (const record of geometryPlan?.items.values() || []) if (record.band?.publish) {
      record.band.publish();
      record.band.publish = null;
    }
    if (reusable) {
      const prior = previous.geometryPlan;
      if (prior.prefix !== geometryPlan.prefix) {
        for (const node of prior.prefixNodes) node.remove();
        for (const node of geometryPlan.prefixNodes) geometryNode.insertBefore(node, prior.main);
      }
      for (const [key, record] of prior.items)
        if (geometryPlan.items.get(key) !== record)
          for (const node of record.nodes) if (!geometryPlan.items.get(key)?.nodes.includes(node)) node.remove();
      let cursor = prior.main.firstChild;
      for (const record of geometryPlan.items.values())
        for (const node of record.nodes) {
          if (node === cursor) cursor = cursor.nextSibling;
          else prior.main.insertBefore(node, cursor);
        }
      previous.decorationNode.replaceWith(decorationNode);
    } else element.replaceChildren(geometryNode, decorationNode);
    if (underlay.paintMarkup !== parts.bottom) {
      underlay.replaceChildren(...bottom.childNodes);
      underlay.paintMarkup = parts.bottom;
      underlay.dataset.hasPaint = String(Boolean(parts.bottom));
    }
    scenes.set(element, {
      geometryNode, decorationNode, geometryPlan,
      geometry: parts.geometry, decorations: parts.decorations, iconCollisions: parts.iconCollisions,
    });
  };
}

export function retainedSceneMatches(element) {
  const scene = scenes.get(element);
  if (!scene) return true;
  const expected = document.createElementNS(svgNS, 'g');
  expected.innerHTML = scene.geometry ?? scene.geometryPlan.prefix +
    '<g stroke-linecap="round" stroke-linejoin="round">' +
    Array.from(scene.geometryPlan.items.values(), item => item.markup).join('') + '</g>';
  const actual = scene.geometryNode.childNodes,
    wanted = expected.childNodes;
  return actual.length === wanted.length && [...actual].every((node, i) => node.isEqualNode(wanted[i]));
}

export function renderedLabels(element, id) {
  const scene = scenes.get(element);
  let labels = scene?.labelNodes;
  if (!labels) {
    labels = new Map();
    for (const node of element.querySelectorAll('[data-label]')) {
      const key = node.getAttribute('data-label');
      if (!labels.has(key)) labels.set(key, []);
      labels.get(key).push(node);
    }
    if (scene) scene.labelNodes = labels;
  }
  return (labels.get(id) || []).filter((node) => {
    if (!node.isConnected) return false;
    for (let parent = node; parent && parent !== element; parent = parent.parentElement) {
      if (
        parent.getAttribute('visibility') === 'hidden' ||
        parent.getAttribute('display') === 'none' ||
        parent.hasAttribute('data-fast-drag-hidden') ||
        parent.getAttribute('opacity') === '0' ||
        parent.style?.display === 'none' ||
        parent.style?.visibility === 'hidden'
      )
        return false;
    }
    return true;
  });
}

export function hasRenderedLabel(element, id) {
  return renderedLabels(element, id).length > 0;
}
