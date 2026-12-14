import '../../vendor/polygon-clipping.js';
import '../../vendor/clipper.js';
import { allNodes, ringPoints, clearUnusedNodes } from './rings.js';
import { uid } from '../model/model.js';
import { ringCrossings, validArea } from './topology.js';
import { areaRings } from './area-rings.js';
import { pointInPolygon } from './line-math.js';
import { addFeatures } from '../runtime/feature-adapter.js';
import { detachFeature } from '../model/detach.js';
import { pruneAdministrativeRelations } from '../model/administrative-semantics.js';
import { migrateLegacyMultipolygonHoles } from '../relation/multipolygon.js';
const clip = globalThis.polygonClipping;
export const areaGeometry = (p, f) => ringPoints(p, f).map((r) => r.map((q) => [q.x, q.y]));

// The map fills all subpaths with SVG's even-odd rule. Normalize invalid
// operands independently so overlapping holes toggle parity within one face,
// while the requested boolean operation still combines separate faces.
function booleanOperand(project, feature) {
  const rings = ringPoints(project, feature);
  const polygon = rings.map((ring) => ring.map(({ x, y }) => [x, y]));
  if (validArea(rings)) return [polygon];
  const origin = polygon[0][0];
  if (!origin) return [];
  const { Clipper, PolyTree, PolyType, ClipType, PolyFillType, JS } = globalThis.ClipperLib;
  const extent = polygon.reduce((max, ring) => ring.reduce((value, [x, y]) =>
    Math.max(value, Math.abs(x - origin[0]), Math.abs(y - origin[1])), max), 1);
  const scale = Math.min(1e6, 1e12 / extent);
  const engine = new Clipper(Clipper.ioStrictlySimple), result = new PolyTree();
  engine.AddPaths(polygon.map(ring => ring.map(([x, y]) => ({
    X: Math.round((x - origin[0]) * scale), Y: Math.round((y - origin[1]) * scale),
  }))), PolyType.ptSubject, true);
  engine.Execute(ClipType.ctUnion, result, PolyFillType.pftEvenOdd, PolyFillType.pftEvenOdd);
  const toRing = (ring) => ring.map(({ X, Y }) => [origin[0] + X / scale, origin[1] + Y / scale]);
  return JS.PolyTreeToExPolygons(result).map(({ outer, holes }) => [toRing(outer), ...holes.map(toRing)]);
}

const toPoints = (polygon) => polygon.map((ring) =>
  ring.slice(0, -1).map(([x, y]) => ({ x, y })));

export function booleanPreview(p, ids, operation) {
  if (!['union', 'difference', 'intersection', 'xor'].includes(operation)) throw Error('未知面运算');
  const objects = ids.map((id) => p.features.find((f) => f.id === id));
  if (objects.length < 2 || objects.some((f) => !f || f.geometry !== 'polygon')) throw Error('请先选择至少两个面');
  const operands = objects.map((feature) => booleanOperand(p, feature));
  if ((operation === 'difference' && !operands[0].length) ||
      (operation === 'intersection' && operands.some(operand => !operand.length))) return [];
  const inputs = operands.filter(operand => operand.length);
  return inputs.length ? clip[operation](...inputs).map(toPoints) : [];
}
export function xorParts(p, ids) {
  if (ids.length !== 2) throw Error('排除重叠区域目前需要恰好选择两个面');
  const [a, b] = ids.map((id) => p.features.find((f) => f.id === id));
  if (!a || !b || a.geometry !== 'polygon' || b.geometry !== 'polygon')
    throw Error('请先选择两个面');
  const first = booleanOperand(p, a), second = booleanOperand(p, b);
  return [
    ...clip.difference(first, second)
      .map((geometry) => ({ sourceId: a.id, polygon: toPoints(geometry) })),
    ...clip.difference(second, first)
      .map((geometry) => ({ sourceId: b.id, polygon: toPoints(geometry) })),
  ];
}

function newAreaCopy(p, template, polygon, id) {
  const newRing = (points) => points.map((q) => {
    const nodeId = uid();
    p.nodes[nodeId] = { ...q };
    return nodeId;
  });
  const result = {
    ...structuredClone(template),
    id,
    nodes: newRing(polygon[0]),
    holes: polygon.slice(1).map(newRing),
  };
  delete result.openPath;
  if (result.extensions) delete result.extensions.boundaryGaps;
  return result;
}

export function applyAreaParts(p, parts, { keepOriginals = false, sourceIds = parts.map(part => part.sourceId) } = {}) {
  const sources = new Map(sourceIds.map((id) => [id, p.features.find((f) => f.id === id)]));
  if ([...sources.values()].some((f) => !f || f.geometry !== 'polygon')) throw Error('主体对象已不存在');
  const firstBySource = new Set(), copies = [];
  for (const part of parts) {
    const source = sources.get(part.sourceId);
    if (!source) continue;
    const id = keepOriginals || firstBySource.has(source.id) ? uid() : source.id;
    firstBySource.add(source.id);
    copies.push(newAreaCopy(p, source, part.polygon, id));
  }
  const removed = new Set(keepOriginals ? [] : sourceIds);
  p.features = p.features.filter((f) => !removed.has(f.id));
  const inserted = addFeatures(p, copies);
  p.relations = pruneAdministrativeRelations(p, removed);
  migrateLegacyMultipolygonHoles(p);
  clearUnusedNodes(p);
  return inserted;
}

export function applyAreaResult(p, ids, result, { keepOriginals = false, preserveIds = [] } = {}) {
  const source = p.features.find((f) => f.id === ids[0]);
  if (!source) throw Error('主体对象已不存在');
  const template = detachFeature(source, { shape: 'runtime' }),
    preserved = new Set(keepOriginals ? ids : preserveIds),
    removed = new Set(ids.filter((id) => !preserved.has(id)));
  delete template.extensions?.svgSource;
  delete template.attachment;
  template.spans = [];
  const copies = result.map((poly, index) => newAreaCopy(
    p, template, poly, !keepOriginals && index === 0 ? source.id : uid(),
  ));
  // Related metadata on the principal object survives; consumed geometry does not.
  p.features = p.features.filter((f) => !removed.has(f.id));
  const inserted = addFeatures(p, copies);
  p.relations = pruneAdministrativeRelations(p, removed);
  migrateLegacyMultipolygonHoles(p);
  clearUnusedNodes(p);
  return inserted;
}
/**
 * A drawn ring may become an inner hole (inside an existing outer) or a new
 * disconnected outer area, as long as it does not touch or cross an existing
 * boundary. Role assignment is left to updateMultipolygon().
 */
export function holePreview(p, target, points) {
  if (!target) throw Error('请选择一个面');
  if (points.length < 3 || !validArea([points])) throw Error('边界至少需要三个节点，且不能自交');
  const cleanRing = (ring) => {
    if (ring.length < 2) return ring;
    const first = ring[0],
      last = ring.at(-1);
    return first.x === last.x && first.y === last.y ? ring.slice(0, -1) : ring;
  };
  const ring = cleanRing(points.map(({ x, y }) => ({ x, y })));
  const rings = areaRings(p, target)
    .map(({ nodes }) => cleanRing(nodes.map((id) => p?.nodes?.[id]).filter(Boolean)))
    .filter((points) => points.length >= 3);
  for (const existing of rings) {
    if (ringCrossings([ring, existing], true, 1).length)
      throw Error('新边界不能与现有边界相交');
    if (existing.every((point) => pointInPolygon(point, ring)))
      throw Error('新边界不能包住已有边界');
  }
  return [ring.map(({ x, y }) => [x, y])];
}
