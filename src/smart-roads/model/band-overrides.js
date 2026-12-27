import { sliceStructuredPath } from '../geometry/slice-structured-path.js';
import { drivingSide } from '../../editor/model/driving-side.js';
import { measure, sliceLine } from '../../editor/geometry/line-math.js';
import { offsetPath } from '../geometry/offset-path.js';
import { read } from '../../editor/entities/tag-keys.js';

export function bandIdentity(feature) {
  const part = feature.extensions?.smartPart;
  if (part) return part;
  const saved = feature.extensions?.detachedFrom;
  if (!saved || typeof saved.band !== 'string') return null;
  return {
    sourceObject: saved.sourceObject || feature.id,
    parent: saved.road,
    band: saved.band,
    sourceFrom: saved.sourceFrom || 0,
    sourceTo: saved.sourceTo ?? 1,
    sourceReversed: !!saved.sourceReversed,
    splitDirection: saved.splitDirection,
    role:
      saved.role ||
      (saved.band.startsWith('side-') && !saved.band.startsWith('side-gap-')
        ? 'side'
        : feature.geometry === 'polygon'
          ? 'area'
          : 'main'),
    offset: saved.offset || 0,
  };
}

// A manual edit overrides only its source interval. The edited object's own
// geometry is authoritative; the rest of the band stays generated and linked.
export function applyBandOverrides(project, parent, generated) {
  const overrides = (parent.extensions?.bandOverrides || []).filter(
    (r) => r && typeof r.band === 'string' && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from,
  );
  if (!overrides.length) return generated;
  const source = measure(parent.nodes.map((id) => project.nodes[id]));
  generated.features = generated.features.flatMap((child) => {
    const part = child.extensions.smartPart;
    if (
      child.geometry !== 'line' ||
      read(child, { kind: 'tag', key: 'oneway', defaultValue: 'no' }) !== 'no' ||
      !overrides.some((r) => r.band === part.band && r.splitDirection)
    )
      return [child];
    const points = child.nodes.map((id) => generated.nodes[id] || project.nodes[id]);
    const rightHand = drivingSide(project, parent) !== 'left';
    return [1, -1].map((direction) => {
      const offset = (child.style.widthM / 4) * direction * (rightHand ? 1 : -1);
      const shifted = offsetPath(points, offset, { withSourceIndex: true });
      const id = child.id + ':lane:' + direction;
      const indices = new Map(child.nodes.map((id, i) => [id, i]));
      const mapping = new Map();
      const nodes = shifted.map((q, i) => {
        const node = id + ':' + i;
        generated.nodes[node] = { x: q.x, y: q.y };
        if (!mapping.has(q.sourceIndex)) mapping.set(q.sourceIndex, node);
        return node;
      });
      return {
        ...child,
        id,
        nodes,
        style: { ...child.style, widthM: child.style.widthM / 2 },
        properties: { ...child.properties, oneway: direction > 0 ? 'yes' : '-1' },
        spans: (child.spans || [])
          .map((s) => ({ ...s, from: mapping.get(indices.get(s.from)), to: mapping.get(indices.get(s.to)) }))
          .filter((s) => s.from && s.to && s.from !== s.to),
        extensions: {
          ...child.extensions,
          smartPart: { ...part, splitDirection: direction, offset: part.offset + offset },
        },
      };
    });
  });
  generated.features = generated.features.flatMap((child) => {
    const part = child.extensions.smartPart;
    let intervals = [{ from: part.sourceFrom || 0, to: part.sourceTo ?? 1 }];
    for (const r of overrides.filter(
      (r) => r.band === part.band && (!r.splitDirection || r.splitDirection === part.splitDirection),
    )) {
      intervals = intervals.flatMap((v) => {
        if (r.to <= v.from || r.from >= v.to) return [v];
        return [
          { from: v.from, to: Math.min(v.to, r.from) },
          { from: Math.max(v.from, r.to), to: v.to },
        ].filter((q) => q.to - q.from > 1e-7);
      });
    }
    if (
      intervals.length === 1 &&
      intervals[0].from === (part.sourceFrom || 0) &&
      intervals[0].to === (part.sourceTo ?? 1)
    )
      return [child];
    const line = measure(child.nodes.map((id) => generated.nodes[id] || project.nodes[id]));
    const result = intervals.map((range, i) => {
      const local = (f) => (f - (part.sourceFrom || 0)) / ((part.sourceTo ?? 1) - (part.sourceFrom || 0));
      const id = child.id + ':override:' + i;
      if (child.geometry === 'line') {
        const sliced = sliceStructuredPath(
          { nodes: new Proxy(generated.nodes, { get: (target, key) => target[key] || project.nodes[key] }) },
          child,
          local(range.from) * line.length,
          local(range.to) * line.length,
          id,
          generated.nodes,
        );
        return {
          ...child,
          id,
          ...sliced,
          extensions: { ...child.extensions, smartPart: { ...part, sourceFrom: range.from, sourceTo: range.to } },
        };
      }
      const center = sliceLine(source, range.from * source.length, range.to * source.length);
      const points =
        child.geometry === 'polygon'
          ? [
              ...offsetPath(center, part.offset - child.style.widthM / 2),
              ...offsetPath(center, part.offset + child.style.widthM / 2).reverse(),
            ]
          : sliceLine(line, local(range.from) * line.length, local(range.to) * line.length);
      const nodes = points.map((q, n) => {
        const key = id + ':' + n;
        generated.nodes[key] = { x: q.x, y: q.y };
        return key;
      });
      return {
        ...child,
        id,
        nodes,
        spans: [],
        extensions: { ...child.extensions, smartPart: { ...part, sourceFrom: range.from, sourceTo: range.to } },
      };
    });
    return result;
  });
  return generated;
}

export function restoreBands(project, parent, bands, lookup = null) {
  const matches = (band) => bands.some((prefix) => band === prefix || band.startsWith(prefix));
  parent.extensions.detachedBands = (parent.extensions.detachedBands || []).filter((band) => !matches(band));
  const present = lookup ? null : new Set(project.features.map((f) => f.id));
  // Re-enabling restores deleted pieces, but must not discard existing manual
  // geometry merely because the same band's checkbox was toggled.
  parent.extensions.bandOverrides = (parent.extensions.bandOverrides || []).filter(
    (r) => !matches(r.band) || (lookup ? !!lookup(r.featureId) : present.has(r.featureId)),
  );
}
