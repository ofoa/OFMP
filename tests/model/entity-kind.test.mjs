import test from 'node:test';
import assert from 'node:assert/strict';
import { entityKind, featureKind, relationKind } from '../../src/editor/model/entity-kind.js';

test('feature kinds follow native assemblies before geometry', () => {
  assert.deepEqual(featureKind({ geometry: 'point' }), { key: 'point', label: '点', color: '#e8590c' });
  assert.deepEqual(featureKind({ geometry: 'line' }), { key: 'line', label: '线', color: '#1c7ed6' });
  assert.deepEqual(featureKind({ geometry: 'polygon' }), { key: 'polygon', label: '面', color: '#7048e8' });
  assert.deepEqual(
    featureKind({ geometry: 'line', extensions: { smartRoad: { enabled: true } } }),
    { key: 'assembly', label: '装配体', color: '#0ca678', subKey: 'roadAssembly', subLabel: '智能道路' },
  );
  assert.deepEqual(
    featureKind({ geometry: 'polygon', extensions: { railwayPlatform: { tracks: ['rail-1'] } } }),
    { key: 'assembly', label: '装配体', color: '#0ca678', subKey: 'platform', subLabel: '站台' },
  );
  assert.deepEqual(
    featureKind({ geometry: 'line', extensions: { railwayTurnout: { contacts: [] } } }),
    { key: 'assembly', label: '装配体', color: '#0ca678', subKey: 'turnout', subLabel: '道岔' },
  );
  assert.deepEqual(
    featureKind({ geometry: 'polygon', extensions: { smartPart: { parent: 'road-1', role: 'area' } } }),
    { key: 'polygon', label: '面', color: '#7048e8' },
  );
  assert.deepEqual(
    featureKind({ geometry: 'line', spans: [{ kind: 'bridge' }] }),
    { key: 'line', label: '线', color: '#1c7ed6' },
    'line structure sections are not UI assemblies',
  );
  assert.deepEqual(
    featureKind({ geometry: 'line', extensions: { ring: true } }),
    { key: 'line', label: '线', color: '#1c7ed6' },
    'multipolygon member rings stay lines',
  );
});

test('relation kinds follow the relation type tag', () => {
  assert.deepEqual(relationKind('multipolygon'), { key: 'multipolygon', label: '复合面', color: '#d67718' });
  assert.deepEqual(relationKind('boundary'), { key: 'boundary', label: '边界', color: '#8a5a8f' });
  assert.deepEqual(relationKind('route'), { key: 'route', label: '线路', color: '#d9480f' });
  assert.deepEqual(relationKind(''), { key: 'relation', label: '关系', color: '#6b7280' });
});

test('the unified resolver distinguishes features from relation records', () => {
  assert.deepEqual(entityKind({ geometry: 'line' }), { key: 'line', label: '线', color: '#1c7ed6' });
  assert.deepEqual(
    entityKind({ tags: { type: 'multipolygon' }, members: [] }),
    { key: 'multipolygon', label: '复合面', color: '#d67718' },
  );
  assert.deepEqual(
    entityKind({ type: 'administrative-boundary', a: 'place-1', b: 'way-1' }),
    { key: 'administrative-boundary', label: '行政边界', color: '#8a5a8f' },
  );
  assert.equal(entityKind(null), null);
});
