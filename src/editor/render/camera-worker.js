import '../../webview-compat.js';
import { drawing } from './render.js';
import { VectorTileCache } from './tiles.js';
import { category } from '../model/model.js';
import { restoreStyleContext } from '../model/style-context.js';

let project, key, cache;
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'project') {
      key = data.key;
      project = { ...data.project, nodes: {}, features: [] };
      restoreStyleContext(project, data.styleContext);
      cache = new VectorTileCache();
    } else if (data.key === key && data.type === 'nodes') {
      for (const [id, point] of data.items) project.nodes[id] = point;
    } else if (data.key === key && data.type === 'features') {
      project.features.push(...data.items);
    } else if (data.type === 'render') {
      if (data.key !== key || !project) throw Error(`Camera project ${data.key} is unavailable (loaded ${key})`);
      const hidden = new Set(data.hidden), references = new Set(data.references), excluded = new Set(data.excluded);
      const groups = new Map();
      const visible = (feature) => {
        if (!groups.has(feature.category)) groups.set(feature.category, 'group:' + category(feature.category, project)?.group);
        const group = groups.get(feature.category), source = feature.extensions?.svgSource;
        return (!data.viewOnly || data.viewOnly === feature.category || data.viewOnly === group) &&
          !hidden.has(group) && !hidden.has(feature.category) && !excluded.has(feature.id) &&
          !excluded.has(feature.extensions?.smartPart?.parent) && (!source || references.has(source.refId));
      };
      let scene, start = data.trace ? performance.now() : null;
      const timings = data.trace ? {} : null;
      drawing(project, {
        ...data.options,
        cache,
        visible,
        references: false,
        background: false,
        externalBackground: true,
        streamSceneParts: true,
        onStage: timings && ((name, end) => {
          timings[name] = end - start;
          performance.measure(`ofmp:camera-worker-${name}`, { start, end });
          performance.clearMeasures(`ofmp:camera-worker-${name}`);
          start = end;
        }),
        sceneParts: (parts) => { scene = parts; },
      });
      if (!scene) throw Error('Camera render did not produce a scene');
      self.postMessage({ id: data.id, parts: scene, timings });
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
self.postMessage({ ready: true });
