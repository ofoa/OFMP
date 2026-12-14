import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSelectionHighlights,
  registerSelectionHighlight,
  selectionHighlightMarkup,
} from '../../src/editor/render/selection-highlight.js';

test('selection highlight dispatches providers by order and when()', () => {
  registerSelectionHighlight({
    id: 'test-second', order: 20,
    markup: () => '<g data-selection-highlight="second"/>',
  });
  registerSelectionHighlight({
    id: 'test-first', order: 10,
    markup: () => '<g data-selection-highlight="first"/>',
  });
  registerSelectionHighlight({
    id: 'test-skipped', order: 15,
    when: () => false,
    markup: () => '<g data-selection-highlight="skipped"/>',
  });
  const markup = selectionHighlightMarkup({ project: {} });
  assert.equal(
    markup,
    '<g data-selection-highlight="first"/><g data-selection-highlight="second"/>',
  );
});

test('selection highlight clears when there is no project or selection', () => {
  assert.equal(selectionHighlightMarkup(), '');
  assert.equal(selectionHighlightMarkup({}), '');
});

test('clearSelectionHighlights removes groups and calls provider clear hooks', () => {
  let cleared = 0;
  registerSelectionHighlight({
    id: 'test-clear', order: 99,
    markup: () => '',
    clear: () => { cleared += 1; },
  });
  let removed = 0;
  const root = {
    querySelectorAll(selector) {
      assert.equal(selector, '[data-selection-highlight]');
      return [{ remove: () => { removed += 1; } }];
    },
  };
  clearSelectionHighlights(root);
  assert.equal(removed, 1);
  assert.equal(cleared, 1);
});
