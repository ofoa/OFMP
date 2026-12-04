import { ofmpRef, osmRef, parseRef } from '../entities/ref.js';

const OSM_TABLE = { node: 'nodes', way: 'ways', relation: 'relations' };
const OFMP_TABLE = { assembly: 'assemblies', text: 'texts', guide: 'guides' };

const clone = (value) => (value === undefined ? undefined : structuredClone(value));

export const emptyRenderEntry = () => ({ style: {}, styleRanges: [], label: {}, display: {} });

/**
 * Runtime store for the fully layered model. There is deliberately no
 * `features` array: every object is addressed by EntityRef and stored in one of
 * the three layers.
 */
export function createLayerStore() {
  return {
    entities: {
      osm: { nodes: {}, ways: {}, relations: {} },
      ofmp: { assemblies: {}, texts: {}, guides: {} },
    },
    domain: { nodeMeta: {}, osmMeta: {}, ofmpMeta: {}, featureOrder: [], defaults: {} },
    render: {
      entities: {},
      layers: { styles: {}, display: {}, stylePolicies: {}, styleTheme: {} },
      assets: { references: [] },
    },
  };
}

export function runtimeFromLayered(data) {
  if (!data?.entities?.osm || !data?.entities?.ofmp || !data?.domain || !data?.render)
    throw Error('分层项目数据无效');
  return {
    format: 'ofmp',
    schemaVersion: data.schemaVersion,
    dataModelVersion: data.dataModelVersion,
    id: data.id,
    name: data.name,
    coordinateSystem: clone(data.coordinateSystem),
    extent: clone(data.extent),
    entities: clone(data.entities),
    domain: clone(data.domain),
    render: clone(data.render),
    extensions: clone(data.extensions || {}),
  };
}

const layerTable = (parsed) =>
  parsed.ns === 'osm'
    ? { table: OSM_TABLE[parsed.kind], scope: 'osm' }
    : { table: OFMP_TABLE[parsed.kind], scope: 'ofmp' };

export function entityRecord(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  const { table } = layerTable(parsed);
  return table ? project?.entities?.[parsed.ns]?.[table]?.[parsed.id] || null : null;
}

export function domainRecord(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  if (parsed.ns === 'ofmp') return project?.domain?.ofmpMeta?.[ref] || null;
  if (parsed.kind === 'node')
    return project?.domain?.osmMeta?.[ref] || project?.domain?.nodeMeta?.[parsed.id] || null;
  return project?.domain?.osmMeta?.[ref] || null;
}

export function renderRecord(project, ref) {
  return project?.render?.entities?.[ref] || null;
}

export function setRenderRecord(project, ref, fields) {
  project.render.entities[ref] = { ...emptyRenderEntry(), ...fields };
  return project.render.entities[ref];
}

export function featureIdOf(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return null;
  if (parsed.ns === 'osm' && parsed.kind === 'node')
    return project?.domain?.osmMeta?.[ref]?.featureId ?? null;
  return parsed.id;
}

export function refOfFeatureId(project, id) {
  if (!id) return null;
  if (project.entities.osm.ways[id]) return osmRef('way', id);
  if (project.entities.ofmp.assemblies[id]) return ofmpRef('assembly', id);
  if (project.entities.ofmp.texts[id]) return ofmpRef('text', id);
  for (const [key, meta] of Object.entries(project.domain.osmMeta || {})) {
    if (!meta?.point) continue;
    const parsed = parseRef(key);
    if (parsed?.ns === 'osm' && parsed.kind === 'node' && meta.featureId === id)
      return osmRef('node', parsed.id);
  }
  return null;
}

/**
 * Ordered EntityRefs of all editor-visible objects. Pure OSM nodes that are not
 * a point feature have no domain entry and are not listed.
 */
export function listRefs(project) {
  const refById = new Map();
  // An OSM-backed assembly (line spans, platform, turnout, building/scatter)
  // shares its id with the way it controls. The way remains the editor-visible
  // feature; the assembly is its domain mirror, so it must not replace the way.
  for (const id of Object.keys(project.entities.ofmp.assemblies)) refById.set(id, ofmpRef('assembly', id));
  for (const id of Object.keys(project.entities.osm.ways)) refById.set(id, osmRef('way', id));
  for (const id of Object.keys(project.entities.ofmp.texts)) refById.set(id, ofmpRef('text', id));
  for (const [key, meta] of Object.entries(project.domain.osmMeta || {})) {
    const parsed = parseRef(key);
    if (parsed?.ns === 'osm' && parsed.kind === 'node' && meta?.point)
      refById.set(meta.featureId || parsed.id, osmRef('node', parsed.id));
  }

  const ordered = [];
  const seen = new Set();
  for (const id of project.domain.featureOrder || []) {
    const ref = refById.get(id);
    if (ref && !seen.has(ref)) {
      seen.add(ref);
      ordered.push(ref);
    }
  }
  for (const ref of refById.values()) if (!seen.has(ref)) ordered.push(ref);
  return ordered;
}

export function addEntity(project, ref, { entity, domain, render } = {}) {
  const parsed = parseRef(ref);
  if (!parsed) throw Error('无效的实体引用：' + ref);
  const { table, scope } = layerTable(parsed);
  if (!table || !entity) throw Error('实体数据无效：' + ref);

  project.entities[scope][table][parsed.id] = { ...entity, id: parsed.id };
  if (render) setRenderRecord(project, ref, render);
  const isPointFeature = parsed.ns === 'osm' && parsed.kind === 'node' && domain?.point;
  if (domain) {
    let target;
    if (parsed.ns === 'ofmp') target = project.domain.ofmpMeta[ref] = clone(domain);
    else if (parsed.kind === 'node' && !isPointFeature)
      target = project.domain.nodeMeta[parsed.id] = clone(domain);
    else target = project.domain.osmMeta[ref] = clone(domain);

    const featureId = parsed.ns === 'osm' && parsed.kind === 'node' ? domain.featureId : parsed.id;
    if (featureId && !project.domain.featureOrder.includes(featureId))
      project.domain.featureOrder.push(featureId);
    return target;
  }
  return null;
}

export function removeEntity(project, ref) {
  const parsed = parseRef(ref);
  if (!parsed) return false;
  const { table, scope } = layerTable(parsed);
  if (!table) return false;

  delete project.entities[scope][table][parsed.id];
  delete project.render.entities[ref];
  if (parsed.ns === 'ofmp') delete project.domain.ofmpMeta[ref];
  else if (parsed.kind === 'node') {
    const meta = project.domain.osmMeta[ref];
    delete project.domain.osmMeta[ref];
    delete project.domain.nodeMeta[parsed.id];
    if (meta?.featureId)
      project.domain.featureOrder = project.domain.featureOrder.filter((id) => id !== meta.featureId);
    return true;
  } else delete project.domain.osmMeta[ref];

  project.domain.featureOrder = project.domain.featureOrder.filter((id) => id !== parsed.id);
  return true;
}
