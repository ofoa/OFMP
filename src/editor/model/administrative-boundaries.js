import {
  adminLevel,
  adminBoundaries,
  administrativeBoundaryIds,
  administrativeBoundaryIdsForPlace,
  administrativePlaceId,
  administrativeRelationsForPlace,
  boundaryCategory,
  isAdministrativeBoundary,
  isAdministrativePlace,
  isAdministrativeRelation,
  isBoundaryGeometry,
  setAdminRelation,
  inheritAdministrativeRelations,
} from "./administrative-semantics.js";
export * from "./administrative-semantics.js";
import { memberId, isLegacyAdminRelation } from "./relation-model.js";
import { detachFeature } from "./detach.js";
import {BoundsIndex}from'../render/bounds-index.js';

const EPS = 1e-6;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const coordinateKey = (q) =>
  `${Math.round(q.x / EPS)},${Math.round(q.y / EPS)}`;
const cross = (a, b, c) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const signedArea = (points) =>
  points.reduce((s, a, i) => {
    const b = points[(i + 1) % points.length], origin = points[0];
    return s + (a.x - origin.x) * (b.y - origin.y) - (b.x - origin.x) * (a.y - origin.y);
  }, 0) / 2;
function onSegment(q, a, b) {
  const length = distance(a, b);
  return (
    length > EPS &&
    Math.abs(cross(a, b, q)) / length < EPS &&
    q.x >= Math.min(a.x, b.x) - EPS &&
    q.x <= Math.max(a.x, b.x) + EPS &&
    q.y >= Math.min(a.y, b.y) - EPS &&
    q.y <= Math.max(a.y, b.y) + EPS
  );
}
function inside(q, points, strict = false) {
  let yes = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j],
      b = points[i];
    if (onSegment(q, a, b)) return !strict;
    if (
      a.y > q.y !== b.y > q.y &&
      q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x
    )
      yes = !yes;
  }
  return yes;
}
function intersections(a, b, c, d) {
  const rx = b.x - a.x,
    ry = b.y - a.y,
    sx = d.x - c.x,
    sy = d.y - c.y,
    den = rx * sy - ry * sx;
  if (Math.abs(den) > 1e-12) {
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den,
      u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
    return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9
      ? [
          {
            x: a.x + Math.max(0, Math.min(1, t)) * rx,
            y: a.y + Math.max(0, Math.min(1, t)) * ry,
          },
        ]
      : [];
  }
  return [a, b, c, d].filter((q) => onSegment(q, a, b) && onSegment(q, c, d));
}
function segments(p, lines) {
  return lines.flatMap((f) =>
    f.nodes.slice(1).flatMap((id, i) => {
      const a = p.nodes[f.nodes[i]],
        b = p.nodes[id];
      return a && b && distance(a, b) > EPS
        ? [
            {
              f,
              i,
              a,
              b,
              minX: Math.min(a.x, b.x),
              maxX: Math.max(a.x, b.x),
              minY: Math.min(a.y, b.y),
              maxY: Math.max(a.y, b.y),
            },
          ]
        : [];
    }),
  );
}
// Sweep segment bounds; no map-wide cloning and no work on roads/images.
export function splitAdministrativeIntersections(p) {
  const lines = p.features.filter((f) => isAdministrativeBoundary(f, p));
  if (!lines.length) return [];
  const parts = segments(p, lines).sort((a, b) => a.minX - b.minX),
    cuts = new Map(),
    junctions = new Map(),
    existing = new Map();
  for (const f of lines)
    for (const id of f.nodes) {
      const q = p.nodes[id];
      if (q && !existing.has(coordinateKey(q)))
        existing.set(coordinateKey(q), id);
    }
  const add = (s, q) => {
    const key = coordinateKey(q);
    let id = junctions.get(key) || existing.get(key);
    if (!id) {
      id = crypto.randomUUID();
      p.nodes[id] = { x: q.x, y: q.y };
    }
    junctions.set(key, id);
    const t = Math.max(
      0,
      Math.min(
        1,
        ((q.x - s.a.x) * (s.b.x - s.a.x) + (q.y - s.a.y) * (s.b.y - s.a.y)) /
          distance(s.a, s.b) ** 2,
      ),
    );
    if (!cuts.has(s.f.id)) cuts.set(s.f.id, []);
    cuts.get(s.f.id).push({ pos: s.i + t, id });
  };
  for (let i = 0; i < parts.length; i++)
    for (
      let j = i + 1;
      j < parts.length && parts[j].minX <= parts[i].maxX + EPS;
      j++
    ) {
      const a = parts[i],
        b = parts[j];
      if (a.maxY < b.minY - EPS || b.maxY < a.minY - EPS) continue;
      if (
        a.f === b.f &&
        (Math.abs(a.i - b.i) === 1 ||
          (Math.min(a.i,b.i) === 0 &&
            Math.max(a.i,b.i) === a.f.nodes.length - 2 &&
            distance(p.nodes[a.f.nodes[0]],p.nodes[a.f.nodes.at(-1)]) < EPS))
      )
        continue;
      for (const q of intersections(a.a, a.b, b.a, b.b)) {
        add(a, q);
        add(b, q);
      }
    }
  const changed = [];
  Object.defineProperty(changed, "piecesBySource", { value: new Map() });
  for (const f of lines) {
    const hits = cuts.get(f.id);
    if (!hits?.length) continue;
    const old = detachFeature(f, { shape: 'runtime' }),
      stops = new Map(hits.map((h) => [h.pos.toFixed(8), h]));
    const sequence = f.nodes.map((id, i) => ({ pos: i, id }));
    for (const h of stops.values()) {
      const near = sequence.find((s) => Math.abs(s.pos - h.pos) < 1e-7);
      if (near) {
        // An opened loop has two endpoint occurrences at one location. Keep
        // the final occurrence distinct when canonicalising junction IDs.
        const openEnd=f.openPath && near.pos===f.nodes.length-1 &&
          distance(p.nodes[f.nodes[0]],p.nodes[f.nodes.at(-1)])<EPS;
        if(!openEnd)near.id = h.id;
      }
      else sequence.push(h);
    }
    sequence.sort((a, b) => a.pos - b.pos);
    let ids = sequence
      .map((s) => s.id)
      .filter((id, i, all) => !i || id !== all[i - 1]);
    const splitIds = new Set(hits.map((h) => h.id));
    const closed = (!f.openPath || f.nodes[0]===f.nodes.at(-1)) &&
      ids.length>2 && distance(p.nodes[ids[0]],p.nodes[ids.at(-1)]) < EPS;
    if(closed) {
      const cycle=ids.slice(0,-1),start=cycle.findIndex(id=>splitIds.has(id));
      ids=[...cycle.slice(start),...cycle.slice(0,start),cycle[start]];
    }
    const pieces = [];
    let from = 0;
    for (let i = 1; i < ids.length; i++)
      if (i === ids.length - 1 || splitIds.has(ids[i])) {
        if (i > from) pieces.push(ids.slice(from, i + 1));
        from = i;
      }
    // End-to-end contact must not manufacture a new feature every commit.
    if (
      pieces.length === 1 &&
      pieces[0].every((id, i) => id === f.nodes[i]) &&
      pieces[0].length === f.nodes.length &&
      (!closed || f.openPath === true)
    )
      continue;
    const children = pieces.map((nodes, i) => {
      const child =
        i === 0 ? f : { ...structuredClone(old), id: crypto.randomUUID() };
      if(closed&&nodes[0]===nodes.at(-1)) {
        const end=crypto.randomUUID();
        p.nodes[end]={...p.nodes[nodes[0]]};
        nodes=[...nodes.slice(0,-1),end];
      }
      child.nodes = nodes;
      if(old.extensions?.administrativeManualEnds){
        const ends={};
        for(const[name,id]of [['start',nodes[0]],['end',nodes.at(-1)]])
          for(const[oldName,oldId]of [['start',old.nodes[0]],['end',old.nodes.at(-1)]])
            if(old.extensions.administrativeManualEnds[oldName]&&distance(p.nodes[id],p.nodes[oldId])<EPS)ends[name]=true;
        child.extensions={...child.extensions,administrativeManualEnds:ends};
      }
      if(closed) child.openPath=true;
      // Administrative lines rarely have structures, but inherited span
      // endpoints must remain valid when an imported styled line is split.
      if (old.spans?.length)
        child.spans = old.spans.flatMap((span) => {
          const ai = old.nodes.indexOf(span.from),
            bi = old.nodes.indexOf(span.to);
          if(ai<0||bi<0)return [];
          const position=id=>(sequence.find(s=>s.id===id)||sequence.find(s=>distance(p.nodes[s.id],p.nodes[id])<EPS))?.pos;
          const ranges=[];
          let start=-1;
          for(let j=0;j<nodes.length;j++) {
            let included=false;
            if(j<nodes.length-1) {
              const a=position(nodes[j]);let b=position(nodes[j+1]);
              if(closed&&b<=a)b+=old.nodes.length-1;
              const mid=closed?((a+b)/2)%(old.nodes.length-1):(a+b)/2;
              included=mid>Math.min(ai,bi)-EPS&&mid<Math.max(ai,bi)+EPS;
            }
            if(included&&start<0)start=j;
            if(!included&&start>=0){ranges.push({...span,id:ranges.length?crypto.randomUUID():span.id,from:nodes[start],to:nodes[j]});start=-1}
          }
          return ranges;
        });
      if (i) p.features.push(child);
      return child;
    });
    inheritAdministrativeRelations(p, f.id, children);
    changed.piecesBySource.set(
      f.id,
      children.map((child) => child.id),
    );
    changed.push(...children);
  }
  return changed;
}

// Directed half-edge faces distinguish the smallest bounded region from
// arbitrary enclosing cycles. Shared administrative edges exist only once.
function graph(p, lines) {
  const vertices = new Map(),
    edges = [],
    byPair = new Map(),
    adjacency = new Map();
  const vertex = (id) => {
    const q = p.nodes[id],
      key = coordinateKey(q);
    if (!vertices.has(key)) vertices.set(key, { key, ...q });
    return vertices.get(key);
  };
  for (const s of segments(p, lines)) {
    const a = vertex(s.f.nodes[s.i]),
      b = vertex(s.f.nodes[s.i + 1]);
    if (a.key === b.key) continue;
    const key = [a.key, b.key].sort().join("|");
    if (byPair.has(key)) {
      byPair.get(key).features.add(s.f.id);
      continue;
    }
    const edge = { id: edges.length, a, b, features: new Set([s.f.id]) };
    byPair.set(key, edge);
    edges.push(edge);
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (!adjacency.has(from.key)) adjacency.set(from.key, []);
      adjacency.get(from.key).push({
        edge,
        from,
        to,
        angle: Math.atan2(to.y - from.y, to.x - from.x),
      });
    }
  }
  for (const links of adjacency.values())
    links.sort((a, b) => a.angle - b.angle);
  const seen = new Set(),
    faces = [];
  for (const links of adjacency.values())
    for (const start of links) {
      const walkKey = (h) => `${h.edge.id}:${h.from.key}`;
      if (seen.has(walkKey(start))) continue;
      const walk = [],
        local = new Set();
      let current = start;
      while (
        current &&
        !local.has(walkKey(current)) &&
        walk.length <= edges.length * 2
      ) {
        const key = walkKey(current);
        local.add(key);
        seen.add(key);
        walk.push(current);
        const next = adjacency.get(current.to.key),
          reverse = next.findIndex((h) => h.edge === current.edge);
        current = next[(reverse - 1 + next.length) % next.length];
      }
      const points = walk.map((h) => h.from),
        area = signedArea(points);
      if (
        current === start &&
        area > EPS &&
        new Set(walk.map((h) => h.edge.id)).size === walk.length
      )
        faces.push({
          walk,
          points,
          area,
          features: new Set(walk.flatMap((h) => [...h.edge.features])),
        });
    }
  return { edges, adjacency, faces };
}
const faceDepth = (g, face) =>
  g.faces.filter(
    (other) =>
      other !== face &&
      other.area > face.area &&
      inside(face.points[0], other.points),
  ).length;
const regionContains = (g, q) =>
  g.faces.filter((face) => inside(q, face.points)).length % 2 === 1;
const regionArea = (g) =>
  g.faces.reduce(
    (sum, face) => sum + face.area * (faceDepth(g, face) % 2 ? -1 : 1),
    0,
  );
export function completeAdministrativeRelations(p, { through = null } = {}) {
  const trigger = through && new Set(through);
  const lines = p.features.filter((f) => isAdministrativeBoundary(f, p));
  const places = p.features.filter((f) => isAdministrativePlace(f, p));
  const graphs = new Map(),
    added = [];
  for (const place of places) {
    const members = adminBoundaries(p, place);
    if (!members.length) continue;
    const level = adminLevel(place, p),
      q = p.nodes[place.nodes[0]];
    if (!q) continue;
    if (!graphs.has(level))
      graphs.set(
        level,
        graph(
          p,
          lines.filter((f) => adminLevel(f, p) <= level),
        ),
      );
    const g = graphs.get(level),
      face = g.faces
        .filter((face) => inside(q, face.points, true))
        .sort((a, b) => a.area - b.area)[0];
    if (!face || members.some((f) => !face.features.has(f.id))) continue;
    if (face.walk.some((h) => h.edge.features.size > 1)) continue;
    if (trigger && ![...face.features].some((id) => trigger.has(id))) continue;
    if (
      places.some(
        (other) =>
          other !== place &&
          adminLevel(other, p) <= level &&
          p.nodes[other.nodes[0]] &&
          inside(p.nodes[other.nodes[0]], face.points),
      )
    )
      continue;
    const boundaryEdges = new Set(face.walk.map((h) => h.edge));
    if (
      g.edges.some(
        (edge) =>
          !boundaryEdges.has(edge) &&
          inside(
            { x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 },
            face.points,
            true,
          ),
      )
    )
      continue;
    for (const f of lines)
      if (face.features.has(f.id) && !members.includes(f)) {
        setAdminRelation(p, place, f, true);
        added.push({ place: place.id, boundary: f.id });
      }
  }
  return added;
}

// Bounded half-edge faces are the atomic selectable units of the relation
// editor. They share its existing administrative topology, not road parcels.
export function administrativeFaceIndex(p,place,lines=null){
  const g=graph(p,(lines||p.features).filter(f=>isAdministrativeBoundary(f,p)));
  const spatial=new BoundsIndex();
  for(const face of g.faces){
    face.holes=[];
    spatial.insert(face,{x:Math.min(...face.points.map(q=>q.x)),y:Math.min(...face.points.map(q=>q.y)),
      x2:Math.max(...face.points.map(q=>q.x)),y2:Math.max(...face.points.map(q=>q.y))});
  }
  for(const face of g.faces){
    const q=face.points[0],parent=spatial.query({x:q.x,y:q.y,x2:q.x,y2:q.y})
      .filter(other=>other.area>face.area&&inside(q,other.points,true)).sort((a,b)=>a.area-b.area)[0];
    if(parent)parent.holes.push(face);
  }
  return{graph:g,spatial,placeId:place.id,featuresById:new Map(p.features.map(f=>[f.id,f]))};
}
function faceRelatedGraph(p,place,index){
  const ids=administrativeBoundaryIdsForPlace(p,place.id),key=ids.slice().sort().join('|');
  if(index.relatedKey!==key){index.relatedKey=key;index.relatedIds=new Set(ids);
    const members=ids.map(id=>index.featuresById.get(id)).filter(f=>f&&isBoundaryGeometry(f));
    index.relatedGraph=graph(p,members);}
  return index.relatedGraph;
}
export function administrativeFaceAt(p,place,q,index=administrativeFaceIndex(p,place)){
  const face=(index.spatial?index.spatial.query({x:q.x,y:q.y,x2:q.x,y2:q.y}):index.graph.faces).filter(f=>inside(q,f.points,true)&&!f.holes.some(h=>inside(q,h.points)))
    .sort((a,b)=>a.area-b.area)[0];
  if(!face)return null;
  return{...face,rings:[face.points,...face.holes.map(h=>h.points)],query:{...q},index,
    related:regionContains(faceRelatedGraph(p,place,index),q)};
}
export function toggleAdministrativeFace(p,place,face,{preview=false}={}){
  const related=faceRelatedGraph(p,place,face.index),ids=face.index.relatedIds,desired=new Map();
  for(const boundary of [face,...face.holes])for(const h of boundary.walk){
    const a=h.from,b=h.to,length=distance(a,b),step=Math.min(.001,length/100);
    const side=boundary===face?1:-1;
    const outside={x:(a.x+b.x)/2+side*(b.y-a.y)/length*step,y:(a.y+b.y)/2-side*(b.x-a.x)/length*step};
    const neighbour=regionContains(related,outside);
    const enabled=face.related?neighbour:!neighbour;
    for(const id of h.edge.features)desired.set(id,enabled);
  }
  const add=[],remove=[];
  for(const[id,enabled]of desired)if(ids.has(id)!==enabled)(enabled?add:remove).push(id);
  if(!preview){
    const byId=face.index.featuresById;
    for(const id of add)setAdminRelation(p,place,byId.get(id),true);
    for(const id of remove)setAdminRelation(p,place,byId.get(id),false);
  }
  return{add,remove,related:face.related};
}

export function administrativeProblems(p, place) {
  const relations = administrativeRelationsForPlace(p, place.id);
  if (!relations.length) return [];
  const members = adminBoundaries(p, place),
    issues = [];
  const referenced = new Set(relations.flatMap((relation) => administrativeBoundaryIds(relation)));
  const issue = (code, message) =>
    issues.push({
      code,
      message,
      features: [place.id, ...members.map((f) => f.id)],
      point: p.nodes[place.nodes[0]],
    });
  if (referenced.size !== members.length)
    issue("admin-missing-boundary", "行政关系引用了不存在或无效的边界");
  const g = graph(p, members);
  if ([...g.adjacency.values()].some((links) => links.length !== 2))
    issue("admin-open-ring", "行政边界未闭合或存在分支");
  if (g.edges.some((edge) => edge.features.size > 1))
    issue("admin-duplicate-edge", "行政关系中存在重叠的重复边界");
  if (!issues.some((i) => i.code === "admin-open-ring") && members.length) {
    const q = p.nodes[place.nodes[0]];
    if (!q || !regionContains(g, q))
      issue("admin-place-outside", "地名不在其关联边界围成的区域内");
  }
  return issues;
}

export function administrativeLabelIndex(p) {
  const places = new Map(),
    members = new Map(),
    byBoundary = new Map(),
    graphs = new Map(),
    byId = new Map(p.features.map((f) => [f.id, f]));
  for (const f of p.features)
    if (isAdministrativePlace(f, p)) places.set(f.id, f);
  for (const r of p.relations)
    if (isAdministrativeRelation(r)) {
      const placeId = administrativePlaceId(r);
      if (!placeId || !places.has(placeId)) continue;
      for (const boundaryId of administrativeBoundaryIds(r)) {
        const boundary = byId.get(boundaryId);
        if (!isBoundaryGeometry(boundary)) continue;
        if (!members.has(placeId)) members.set(placeId, []);
        members.get(placeId).push(boundary);
        if (!byBoundary.has(boundaryId)) byBoundary.set(boundaryId, []);
        byBoundary.get(boundaryId).push(places.get(placeId));
      }
    }
  return { places, members, byBoundary, graphs };
}
export function closedAdministrativeRegions(p, places, lookup) {
  const members = new Map(places.map(place => [place.id, new Set()]));
  for (const place of places) {
    const boundaries = members.get(place.id);
    for (const id of administrativeBoundaryIdsForPlace(p, place.id)) boundaries.add(id);
  }

  const regions = new Map();
  for (const [id, boundaries] of members) {
    if (!boundaries.size) continue;
    const lines = [...boundaries].map(lookup);
    if (lines.some(line => !isAdministrativeBoundary(line, p))) continue;
    const g = graph(p, lines);
    if ([...g.adjacency.values()].some(links => links.length !== 2)) continue;
    if (g.faces.reduce((count, face) => count + face.walk.length, 0) !== g.edges.length) continue;
    if (g.faces.length) {
      regions.set(id, g.faces.map(face => ({
        points: face.points,
        hole: faceDepth(g, face) % 2 === 1,
      })));
    }
  }
  return regions;
}
export function boundaryLabelGroups(
  p,
  boundary,
  index = administrativeLabelIndex(p),
) {
  const related = (index.byBoundary.get(boundary.id) || []).filter((f) =>
    f?.name?.trim(),
  );
  const a = p.nodes[boundary.nodes[0]],
    b = p.nodes[boundary.nodes[1]];
  if (!a || !b) return [];
  const groups = new Map();
  for (const place of related) {
    const members = index.members.get(place.id) || [],
      q = p.nodes[place.nodes[0]];
    if (!q) continue;
    if (!index.graphs.has(place.id))
      index.graphs.set(place.id, graph(p, members));
    const g = index.graphs.get(place.id),
      face = g.faces
        .filter((f) => f.features.has(boundary.id))
        .sort((a, b) => a.area - b.area)[0];
    let side = Math.sign(cross(a, b, q)) || 1;
    if (face) {
      const edge = face.walk.find(
        (h) =>
          h.edge.features.has(boundary.id) &&
          ((coordinateKey(a) === h.from.key && coordinateKey(b) === h.to.key) ||
            (coordinateKey(b) === h.from.key && coordinateKey(a) === h.to.key)),
      );
      if (edge)
        side =
          (coordinateKey(a) === edge.from.key ? 1 : -1) *
          (faceDepth(g, face) % 2 ? -1 : 1);
    }
    if (!groups.has(side)) groups.set(side, []);
    groups.get(side).push({ place, area: face ? regionArea(g) : Infinity });
  }
  return [...groups].map(([side, items]) => ({
    side,
    name: [
      ...new Set(
        items
          .sort(
            (a, b) =>
              adminLevel(a.place, p) - adminLevel(b.place, p) ||
              a.place.name.localeCompare(b.place.name),
          )
          .map((f) => f.place.name),
      ),
    ].join(" "),
    places: items.map((f) => f.place.id),
    area: Math.max(...items.map((f) => f.area)),
  }));
}

const topologyStates = new WeakMap();
const topologyRecords = new WeakMap();
function records(p, lines) {
  return new Map(
    lines.map((f) => {
      const keys = f.nodes.map((id) => (p.nodes[id] ? coordinateKey(p.nodes[id]) : 'missing:' + id));
      return [f.id, { signature: f.category + ':' + f.nodes.map((id, i) => id + ':' + keys[i]).join('|'), keys }];
    }),
  );
}
// Collapse obsolete degree-two junctions after a boundary edit. Relations are
// chosen as a set from one parent, never blindly unioned across jurisdictions.
export function mergeAdministrativeDegreeTwo(p, { junctions = null } = {}) {
  const changed = [];
  changed.mergedIds = new Map();
  for (;;) {
    const lines = p.features.filter((f) => isAdministrativeBoundary(f, p)),
      incidence = new Map();
    for (const f of lines)
      for (let i = 0; i < f.nodes.length; i++) {
        const q = p.nodes[f.nodes[i]];
        if (!q) continue;
        const key = coordinateKey(q);
        if (!incidence.has(key)) incidence.set(key, []);
        incidence.get(key).push({ f, i });
      }
    let joined = false;
    for (const [key, hits] of incidence) {
      if (junctions && !junctions.has(key)) continue;
      if (hits.length !== 2) continue;
      const [a, b] = hits;
      if (
        a.f === b.f ||
        a.f.category !== b.f.category ||
        ![0, a.f.nodes.length - 1].includes(a.i) ||
        ![0, b.f.nodes.length - 1].includes(b.i)
      )
        continue;
      if(a.f.extensions?.administrativeManualEnds?.[a.i===0?'start':'end']||
        b.f.extensions?.administrativeManualEnds?.[b.i===0?'start':'end'])continue;
      const left = a.i === 0 ? [...a.f.nodes].reverse() : [...a.f.nodes],
        right = b.i === 0 ? [...b.f.nodes] : [...b.f.nodes].reverse(),
        nodes = [...left, ...right.slice(1)],
        pair = new Set([a.f.id, b.f.id]),
        related = p.relations.filter((r) => isAdministrativeRelation(r) &&
          administrativeBoundaryIds(r).some((id) => pair.has(id))),
        leftPlaces = new Set(related
          .filter(r => administrativeBoundaryIds(r).includes(a.f.id))
          .map(r => administrativePlaceId(r))),
        rightPlaces = new Set(related
          .filter(r => administrativeBoundaryIds(r).includes(b.f.id))
          .map(r => administrativePlaceId(r)));
      // Membership applies to the whole boundary. Merging different sets would
      // either lose a community's edge or extend it over an unrelated edge.
      if (leftPlaces.size !== rightPlaces.size || [...leftPlaces].some(id => !rightPlaces.has(id))) continue;
      const parent = a.f.nodes.length >= b.f.nodes.length ? a.f : b.f;
      const manualEnds = {
        ...(a.f.extensions?.administrativeManualEnds?.[a.i === 0 ? 'end' : 'start'] ? { start: true } : {}),
        ...(b.f.extensions?.administrativeManualEnds?.[b.i === 0 ? 'end' : 'start'] ? { end: true } : {}),
      };
      const feature = { ...parent, nodes };
      if (Object.keys(manualEnds).length || parent.extensions?.administrativeManualEnds)
        feature.extensions = { ...parent.extensions, administrativeManualEnds: manualEnds };
      const relations = p.relations.flatMap((relation) => {
        if (!isAdministrativeRelation(relation)) return [relation];
        const ids = administrativeBoundaryIds(relation);
        if (!ids.some((id) => pair.has(id))) return [relation];
        if (isLegacyAdminRelation(relation))
          return relation.b === parent.id ? [relation] : [];
        // 两条边界合并后，行政关系里对它们的引用都指向保留的那条。
        const members = [];
        const seen = new Set();
        for (const member of relation.members || []) {
          const ref = member.type === 'way' && pair.has(memberId(member)) ? parent.id : memberId(member);
          const key = `${member.type}:${ref}:${member.role || ''}`;
          if (seen.has(key)) continue;
          seen.add(key);
          members.push(member.ref === ref ? member : { ...member, ref });
        }
        return [{ ...relation, members }];
      });
      const position = Math.min(p.features.indexOf(a.f), p.features.indexOf(b.f));
      p.features = p.features.filter((f) => !pair.has(f.id));
      p.features.splice(position, 0, feature);
      p.relations = relations;
      for (const id of pair) if (id !== feature.id) changed.mergedIds.set(id, feature.id);
      changed.push(feature);
      joined = true;
      break;
    }
    if (!joined) break;
  }
  return changed;
}
export function remapAdministrativeSelection(ids, changes) {
  return [
    ...new Set(
      ids.map((id) => {
        const seen = new Set();
        while (changes?.mergedIds?.has(id) && !seen.has(id)) {
          seen.add(id);
          id = changes.mergedIds.get(id);
        }
        return id;
      }),
    ),
  ];
}
const topologySignature = (p, lines) =>
  lines
    .map(
      (f) =>
        `${f.id}:${f.category}:${f.nodes
          .map((id) => {
            const n = p.nodes[id];
            return `${id},${n?.x},${n?.y}`;
          })
          .join(';')}`,
    )
    .join('|');
export function primeAdministrativeTopology(p) {
  topologyRecords.set(
    p,
    records(
      p,
      p.features.filter((f) => isAdministrativeBoundary(f, p)),
    ),
  );
  topologyStates.set(
    p,
    topologySignature(
      p,
      p.features.filter((f) => isAdministrativeBoundary(f, p)),
    ),
  );
}
export function maintainAdministrativeBoundaries(p, { complete = false, through = null } = {}) {
  const lines = p.features.filter((f) => isAdministrativeBoundary(f, p));
  if (!lines.length) {
    topologyStates.delete(p);
    return [];
  }
  const signature = topologySignature(p, lines),
    previous = topologyStates.get(p);
  if (previous === signature && !complete) return [];
  const before = topologyRecords.get(p),
    current = records(p, lines),
    junctions = new Set();
  for (const [id, item] of current)
    if (before?.get(id)?.signature !== item.signature) {
      for (const key of [...item.keys, ...(before?.get(id)?.keys || [])]) junctions.add(key);
    }
  for (const [id, item] of before || []) if (!current.has(id)) for (const key of item.keys) junctions.add(key);
  const changed = splitAdministrativeIntersections(p);
  if (complete)
    completeAdministrativeRelations(p, {
      through: through?.flatMap((id) => changed.piecesBySource?.get(id) || [id]),
    });
  const merged = mergeAdministrativeDegreeTwo(p, { junctions });
  changed.push(...merged);
  changed.mergedIds = merged.mergedIds;
  topologyStates.delete(p);
  // Capture the post-split state so edits unrelated to boundaries do no
  // intersection work. Cache state is ephemeral and never enters a save.
  const next = p.features.filter((f) => isAdministrativeBoundary(f, p));
  topologyStates.set(p, topologySignature(p, next));
  topologyRecords.set(p, records(p, next));
  return changed;
}
