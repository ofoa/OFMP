import test from 'node:test';
import assert from 'node:assert/strict';
import { createReferenceRefreshScheduler } from '../../src/editor/render/reference-refresh.js';

function schedulerFixture(planet = false) {
  const frames = [];
  const calls = [];
  let isPlanet = planet;
  const schedule = createReferenceRefreshScheduler({
    isPlanet: () => isPlanet,
    refreshReferences: () => calls.push('references'),
    redrawScene: () => calls.push('redraw'),
    requestFrame: callback => frames.push(callback),
  });
  return {
    schedule,
    calls,
    frames,
    runFrame() { frames.shift()?.(); },
    setPlanet(value) { isPlanet = value; },
  };
}

test('completed reference previews refresh only the reference layer, once per frame', () => {
  const fixture = schedulerFixture();
  fixture.schedule();
  fixture.schedule();
  fixture.schedule();
  assert.equal(fixture.frames.length, 1);
  assert.deepEqual(fixture.calls, []);
  fixture.runFrame();
  assert.deepEqual(fixture.calls, ['references']);
  // A later cache tier or detail completion may schedule the next refresh.
  fixture.schedule();
  fixture.runFrame();
  assert.deepEqual(fixture.calls, ['references', 'references']);
});

test('reference preview completion never invalidates the vector scene on ordinary maps', () => {
  const fixture = schedulerFixture();
  fixture.schedule();
  fixture.runFrame();
  assert.equal(fixture.calls.includes('redraw'), false);
});

test('planet maps keep their full redraw and queued ordinary refreshes become no-ops', () => {
  const fixture = schedulerFixture(true);
  fixture.schedule();
  assert.deepEqual(fixture.calls, ['redraw']);
  assert.equal(fixture.frames.length, 0);

  fixture.setPlanet(false);
  fixture.schedule();
  assert.equal(fixture.frames.length, 1);
  fixture.setPlanet(true);
  fixture.runFrame();
  assert.deepEqual(fixture.calls, ['redraw']);
});
