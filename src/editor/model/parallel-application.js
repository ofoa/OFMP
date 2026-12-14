import { uid } from './model.js';
import { parallelSpans } from '../geometry/alignment/parallel.js';
import { reflowSmartRoadMembers, syncSmartRoadTopology } from '../../smart-roads/model/member-reflow.js';
import { detachFeature } from './detach.js';

export function applyParallelPlan(project, source, plan) {
  const original = detachFeature(source, { shape: 'runtime' });
  const createNode = point => {
    const id = uid();
    project.nodes[id] = { x: point.x, y: point.y };
    return id;
  };
  return plan.paths.map((path, i) => {
    const indices = plan.sourceIndices[i];
    let mapping = path.map((point, j) => ({ index: indices[j], id: createNode(point) }));
    const retain = plan.side === 'center' && i === 0;
    if (retain && plan.partial) {
      const replacements = new Map();
      for (const item of mapping) {
        if (!replacements.has(item.index)) replacements.set(item.index, []);
        replacements.get(item.index).push(item);
      }
      mapping = original.nodes.flatMap((id, index) =>
        replacements.get(index) || (plan.aliases.has(index) ? [] : [{ id, index }]));
    }
    const target = retain ? source : structuredClone(original);
    target.nodes = mapping.map(item => item.id);
    if (original.spans)
      target.spans = parallelSpans(original, mapping.map(item => item.index), target.nodes, uid, plan.positions);
    if (plan.holes[i]) target.holes = plan.holes[i].map(ring => ring.map(createNode));
    delete target.extensions?.railwayAlignment;
    if (retain) {
      if (source.extensions?.smartRoad?.enabled) reflowSmartRoadMembers(project, source);
      else if (source.extensions?.smartPart?.materialized) syncSmartRoadTopology(project, source);
      return target;
    }
    target.id = uid();
    if (plan.partial && original.geometry === 'polygon') {
      target.geometry = 'line';
      target.openPath = true;
      delete target.holes;
    }
    // Actual object relationships must not point back to the original's
    // members, stations, support nodes or platform tracks.
    for (const field of ['smartRoad', 'smartPart', 'additionalSmartParts', 'smartEndTargets',
      'railwayPlatform', 'railwayTurnout']) delete target.extensions?.[field];
    if (original.extensions?.smartRoad?.enabled || original.extensions?.smartPart)
      target.extensions = { ...target.extensions, ordinaryRoad: true };
    delete target.attachment;
    project.features.push(target);
    return target;
  });
}
