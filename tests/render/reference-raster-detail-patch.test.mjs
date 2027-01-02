// The editor patches a reference <image>/<g> in place instead of re-inserting
// its markup, because a rebuild re-parses the embedded bitmap.  These tests
// keep the patch and the markup generator producing identical nodes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceMarkup, updateReferenceImage } from '../../src/editor/render/reference.js';

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, (match) => ENTITIES[match]);

class Node {
  constructor(localName, attributes, parent) {
    this.localName = localName;
    this.attributes = new Map(attributes);
    this.children = [];
    this.parent = parent;
    this.dataset = {};
    for (const [name, value] of this.attributes)
      if (name.startsWith('data-'))
        this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  get firstElementChild() { return this.children[0] || null; }
  get nextElementSibling() {
    const siblings = this.parent?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  querySelectorAll(localName) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.localName === localName) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
}

// Minimal parser for the SVG fragments this module emits.
function parse(markup) {
  const holder = new Node('#holder', [], null);
  const stack = [holder];
  for (const match of markup.matchAll(/<(\/?)([a-zA-Z:]+)((?:\s+[a-zA-Z:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g)) {
    const [, closing, name, raw, selfClosing] = match;
    if (closing) { stack.pop(); continue; }
    const attributes = [...raw.matchAll(/([a-zA-Z:-]+)\s*=\s*"([^"]*)"/g)]
      .map(([, key, value]) => [key, decode(value)]);
    const node = new Node(name, attributes, stack.at(-1));
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return holder.children[0];
}

const shape = (node) => ({
  localName: node.localName,
  attributes: Object.fromEntries(node.attributes),
  children: node.children.map(shape),
});

const reference = (detail, overrides = {}) => ({
  id: 'ref-1', name: 'ground', x: 100, y: 200, width: 800, height: 600, opacity: 0.9,
  rotation: 12, shearX: 0, shearY: 0, flipX: false, flipY: false,
  rasterDetail: detail, ...overrides,
});
const baseURL = 'data:image/png;base64,BASE';
const first = reference({ url: 'blob:detail-1', window: { u: 0.1, v: 0.2, du: 0.25, dv: 0.25 } });
const second = reference({ url: 'blob:detail-2', window: { u: 0.3, v: 0.15, du: 0.4, dv: 0.3 } });

test('patching a raster-detail reference equals rebuilding its markup', () => {
  const live = parse(referenceMarkup(first, baseURL));
  const expected = parse(referenceMarkup(second, baseURL));
  assert.equal(updateReferenceImage(live, second, baseURL), true);
  assert.deepEqual(shape(live), shape(expected));
});

test('a patch keeps the outer clip paths and both images in place', () => {
  const live = parse(referenceMarkup(first, baseURL));
  const [bounds, overview] = live.querySelectorAll('path');
  const images = live.querySelectorAll('image');
  assert.equal(updateReferenceImage(live, second, baseURL), true);
  const [nextBounds, nextOverview] = live.querySelectorAll('path');
  assert.equal(nextBounds, bounds, 'clip path node identity changed');
  assert.equal(nextOverview, overview, 'overview clip node identity changed');
  assert.deepEqual(live.querySelectorAll('image'), images, 'image node identity changed');
});

test('a reference without a detail window still patches as a plain image', () => {
  const plain = reference(null);
  const markup = parse(referenceMarkup(plain, baseURL));
  assert.equal(updateReferenceImage(markup, { ...plain, opacity: 0.4 }, baseURL), true);
  assert.equal(markup.getAttribute('opacity'), '0.4');
});

test('an unrelated element is rejected rather than corrupted', () => {
  const live = parse(referenceMarkup(first, baseURL));
  live.dataset.referenceId = 'other';
  assert.equal(updateReferenceImage(live, second, baseURL), false);
});
