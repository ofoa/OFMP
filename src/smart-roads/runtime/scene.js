import { alignGeneratedEnds } from '../geometry/end-target.js';
import { atDistance, measure, sliceLine } from '../../editor/geometry/line-math.js';
import { category } from '../../editor/model/model.js';
import { isRoad } from '../../editor/model/catalog.js';
import { crossSection } from '../geometry/cross-section.js';
import { offsetPath } from '../geometry/offset-path.js';
import { roadProfile } from '../model/profile.js';
import { smartBandProperties } from '../model/member-properties.js';
import { osmTagObject, runtimeOsmTags } from '../../editor/entities/tag-keys.js';
import { detachFeature } from '../../editor/model/detach.js';
import { applyRoadProfile } from '../model/profile.js';
import { partIntervals } from '../model/part-overrides.js';
import { isPersistentSmartMember, legacyDetachedPart, smartMemberPart, smartMemberParts } from '../model/smart-member.js';

// Runtime v3 has one persistent source of truth: project features plus their
// smartRoad profile and section records.  Everything below is an immutable
// view.  In particular, no generated carriageway can be saved by selecting it.
const cache = new WeakMap();
const previews = new WeakMap();
const junctionPreviews = new WeakMap();
const EPSILON = 1e-7;

// Per-band semantics live in the derived properties view. Copy the ones that
// are OSM tags into the derived tags too, so every accessor can read a derived
// feature through the same typed `read()` entry as a stored feature.
const DERIVED_TAG_KEYS = [
  'oneway', 'lanes', 'driving_side', 'ref', 'access', 'motorroad', 'indoor', 'location',
];
const derivedSemanticTags = (properties) =>
  Object.fromEntries(
    DERIVED_TAG_KEYS
      .filter((key) => properties[key] != null && properties[key] !== '')
      .map((key) => [key, properties[key]]),
  );

function safePoints(project, feature) {
  return (feature.nodes || [])
    .map((id) => project.nodes[id])
    .filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));
}

function compact(points) {
  return points.filter(
    (point, index) => !index || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > EPSILON,
  );
}

function intervalsSubtract(intervals, from, to) {
  return intervals.flatMap((interval) => {
    if (to <= interval.from + EPSILON || from >= interval.to - EPSILON) return [interval];
    return [
      { from: interval.from, to: Math.min(interval.to, from) },
      { from: Math.max(interval.from, to), to: interval.to },
    ].filter((part) => part.to - part.from > EPSILON);
  });
}

function intervalsAdd(intervals, from, to) {
  const source = [...intervals, { from, to }]
    .filter((part) => part.to - part.from > EPSILON)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const output = [];
  for (const interval of source) {
    const previous = output.at(-1);
    if (previous && interval.from <= previous.to + EPSILON) previous.to = Math.max(previous.to, interval.to);
    else output.push({ ...interval });
  }
  return output;
}

function sideIntervals(feature, band) {
  if (!band.id.startsWith('side-')) return [{ from: 0, to: 1 }];
  const side = band.id.endsWith('Left') ? 'left' : 'right';
  const profile = roadProfile(feature, feature.style?.widthM);
  let output = profile['side' + (side === 'left' ? 'Left' : 'Right')] ? [{ from: 0, to: 1 }] : [];
  for (const section of feature.extensions?.smartRoadSections || []) {
    if (!section || (section.side !== 'both' && section.side !== side)) continue;
    const from = Math.max(0, Math.min(1, Number(section.from)));
    const to = Math.max(0, Math.min(1, Number(section.to)));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from <= EPSILON) continue;
    output = section.enabled ? intervalsAdd(output, from, to) : intervalsSubtract(output, from, to);
  }
  return output;
}

function isRuntimeDetachedPart(feature) {
  return isPersistentSmartMember(feature) || !!legacyDetachedPart(feature);
}

// A mapper can pull one displayed carriageway out of a smart road and edit
// its nodes directly. The saved child owns precisely this source interval;
// the generator must leave a hole for it. Doing this in the runtime, before
// paint and junction processing, prevents the duplicate arms and accidental
// joins caused by the former "copy on click" implementation.
function detachedPartIntervals(project) {
  const index = new Map();
  const add = (parent, band, sourceFrom, sourceTo) => {
    const range = {
      from: Math.max(0, Math.min(1, Number(sourceFrom ?? 0))),
      to: Math.max(0, Math.min(1, Number(sourceTo ?? 1))),
    };
    if (!Number.isFinite(range.from) || !Number.isFinite(range.to) || range.to - range.from <= EPSILON) return;
    const key = parent + '\u0000' + band;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(range);
  };
  for (const feature of project.features || []) {
    for (const source of smartMemberParts(feature)) {
    if (!source?.parent || !source.band) continue;
    add(source.parent, source.band, source.sourceFrom, source.sourceTo);
    }
  }
  for (const feature of project.features || [])
    for (const record of feature.extensions?.smartRoadRemovedMembers || [])
      if (typeof record?.band === 'string') add(feature.id, record.band, record.from, record.to);
  return index;
}

function detachedIntervals(scene, parent, band) {
  return scene.detachedPartIntervals.get(parent.id + '\u0000' + band.id) || [];
}

function visibleIntervals(scene, parent, band, interval) {
  return detachedIntervals(scene, parent, band).reduce(
    (remaining, detached) => intervalsSubtract(remaining, detached.from, detached.to),
    [{ ...interval }],
  );
}

function derivedId(parent, band, index) {
  return `runtime:${parent.id}:${band.id}:${index}`;
}

function generatedNodes(scene, id, points) {
  return points.map((point, index) => {
    const node = `${id}:${index}`;
    scene.nodes[node] = { x: point.x, y: point.y };
    return node;
  });
}

function sourceSpans(feature, ids, range, offset, scene) {
  const rendered = ids.map((id) => scene.nodes[id]);
  const nearestNode = (point) =>
    ids.reduce((best, id, at) => {
      const q = rendered[at];
      const distance = Math.hypot(q.x - point.x, q.y - point.y);
      return !best || distance < best.distance ? { id, distance } : best;
    }, null)?.id;
  return (feature.spans || [])
    .map((span) => {
      const a = feature.nodes.indexOf(span.from);
      const b = feature.nodes.indexOf(span.to);
      if (a < 0 || b < 0 || !offset.length) return null;
      const spanFrom = Math.min(offset.stations[a], offset.stations[b]) / offset.length;
      const spanTo = Math.max(offset.stations[a], offset.stations[b]) / offset.length;
      const from = Math.max(range.from, spanFrom);
      const to = Math.min(range.to, spanTo);
      if (to - from <= EPSILON) return null;
      return {
        ...span,
        from: nearestNode(atDistance(offset, from * offset.length)),
        to: nearestNode(atDistance(offset, to * offset.length)),
      };
    })
    .filter(Boolean)
    .filter((span) => span.from && span.to && span.from !== span.to);
}

// A frontage segment remains one ordinary path when it starts or ends.  The
// mapper's requested construction is deliberately simple: extend its end by
// one node to the *matching directional main carriageway* about 20 m away.
// Do not manufacture an automatic ramp, Bezier, or a second selectable path.
function mergeSideEnds(mainPath, range, points, band) {
  if (band.role !== 'side' || points.length < 2 || mainPath.length < EPSILON) return points;
  const sourceAt = (fraction) =>
    atDistance(mainPath, Math.max(0, Math.min(mainPath.length, fraction * mainPath.length)));
  const distance = Math.min(20, mainPath.length * 0.12);
  const fractionDistance = distance / mainPath.length;
  let result = [...points];
  if (range.from > EPSILON) {
    const main = sourceAt(range.from - fractionDistance);
    result = [main, ...result];
  }
  if (range.to < 1 - EPSILON) {
    const main = sourceAt(range.to + fractionDistance);
    result = [...result, main];
  }
  return compact(result);
}

function generateBand(scene, project, feature, band, bands) {
  const source = compact(safePoints(project, feature));
  if (source.length < 2) return [];
  const atGround = band.role !== 'main' && band.id !== 'median' && roadProfile(feature).sideStructure === 'ground';
  if (band.role === 'area') {
    // Area bands are not sliced into several pieces. An independently saved
    // surface replaces the complete derived surface for its band.
    if (detachedIntervals(scene, feature, band).length) return [];
    const left = offsetPath(source, band.offset - band.width / 2);
    const right = offsetPath(source, band.offset + band.width / 2).reverse();
    const points = compact([...left, ...right]);
    if (points.length < 3) return [];
    const id = derivedId(feature, band, 0);
    return [
      {
        ...feature,
        id,
        // Median/verge bands are filled areas. Keeping the source road's
        // line-only category here made a materialized smart road contain an
        // invalid `primary` polygon; the error only surfaced later on save or
        // validation. Use the band category so this derived view can always
        // be safely frozen as an ordinary map object.
        category: band.category,
        geometry: 'polygon',
        nodes: generatedNodes(scene, id, points),
        name: '',
        holes: [],
        structure: atGround ? 'ground' : feature.structure,
        level: atGround ? 0 : feature.level,
        style: { widthM: band.width, ...(band.color ? { color: band.color } : {}) },
        tags: { ...category(band.category).osm },
        spans: [],
        extensions: {
          smartPart: {
            parent: feature.id,
            category: band.category,
            band: band.id,
            role: band.role,
            offset: band.offset,
            sourceFrom: 0,
            sourceTo: 1,
            runtime: 3,
          },
        },
      },
    ];
  }
  const offset = offsetPath(source, band.offset);
  const path = measure(offset);
  const sourcePath = measure(source);
  // In a divided road the relevant attachment is the physical carriageway
  // travelling in the same direction, rather than the abstract centreline.
  // Undivided roads have one shared centreline and intentionally fall back to
  // it.
  const matchingMain = bands.find((candidate) => candidate.role === 'main' && candidate.direction === band.direction);
  const mainPath = matchingMain ? measure(offsetPath(source, matchingMain.offset)) : sourcePath;
  if (path.length < EPSILON) return [];
  return sideIntervals(feature, band).flatMap((range, rangeIndex) => {
    return visibleIntervals(scene, feature, band, range).flatMap((visibleRange, visibleIndex) => {
      return partIntervals(feature, band, visibleRange).flatMap((segment, segmentIndex) => {
        const override = segment.override || {};
        const categoryId = override.category || band.category;
        const width = Number.isFinite(Number(override.widthM)) ? Math.max(1, Number(override.widthM)) : band.width;
        const structure = override.structure || (atGround ? 'ground' : feature.structure);
        const level = Number.isFinite(Number(override.level)) ? Number(override.level) : atGround ? 0 : feature.level;
        // A side path set to “ground frontage” must not inherit the source
        // road's bridge/tunnel spans.  The previous implementation changed its
        // top-level structure but retained those spans, so the renderer split
        // the derived frontage back into bridge pieces and painted it as high
        // level infrastructure.
        const inheritsStructureSpans = structure === feature.structure && !atGround && !override.structure;
        const points = alignGeneratedEnds(feature,mergeSideEnds(
          mainPath,
          segment,
          compact(sliceLine(path, segment.from * path.length, segment.to * path.length)),
          band,
        ),segment.from,segment.to,source,project);
        if (points.length < 2) return [];
        const id = derivedId(feature, band, `${rangeIndex}-${visibleIndex}-${segmentIndex}`);
        const nodes = generatedNodes(scene, id, points);
        const derivedProperties = smartBandProperties(feature, band);
        return [
          {
            ...feature,
            id,
            category: categoryId,
            geometry: 'line',
            nodes,
            name: band.role === 'main' ? feature.name : '',
            holes: [],
            structure,
            level,
            style: {
              ...(band.role === 'main' ? feature.style : {}),
              widthM: width,
              ...(override.color !== undefined ? { color: override.color } : band.color ? { color: band.color } : {}),
            },
            properties: derivedProperties,
            tags: runtimeOsmTags({
              ...(band.role === 'main' && !override.category
                ? osmTagObject(feature.tags)
                : category(categoryId).osm),
              ...derivedSemanticTags(derivedProperties),
            }),
            spans: inheritsStructureSpans ? sourceSpans(feature, nodes, segment, path, scene) : [],
            extensions: {
              smartPart: {
                parent: feature.id,
                category: categoryId,
                band: band.id,
                role: band.role,
                offset: band.offset,
                sourceFrom: segment.from,
                sourceTo: segment.to,
                widthM: width,
                structure,
                level,
                runtime: 3,
              },
            },
          },
        ];
      });
    });
  });
}

function generatedRoad(scene, project, feature) {
  const width = feature.style?.widthM || project.styles[feature.category]?.widthM || category(feature.category).widthM;
  const bands = crossSection(project, feature, width);
  return bands.flatMap((band) => generateBand(scene, project, feature, band, bands));
}

function makeBaseScene(project) {
  const scene = {
    ...project,
    // Crossing-specific relations are retired. Runtime rendering is derived
    // solely from structure rank and height level, so old saved records stay
    // in the source file for compatibility but never enter the scene.
    extensions: {
      ...project.extensions,
      lineOverlaps: [],
    },
    nodes: Object.create(project.nodes),
    features: [],
    smartSource: project.viewportSource || project,
    smartParents: new Map(project.features.map((feature) => [feature.id, feature])),
    smartBands: new Map(),
    smartClipRegions: new Map(),
    // `generateBand` used to traverse every saved feature for every derived
    // band looking for detached paths. Index them once per runtime scene:
    // global maps with many smart roads otherwise created a large burst of
    // throwaway arrays each time a road was drawn or edited.
    detachedPartIntervals: detachedPartIntervals(project),
  };
  const addBand = (parent, feature) => {
    if (!scene.smartBands.has(parent)) scene.smartBands.set(parent, []);
    scene.smartBands.get(parent).push(feature);
  };
  for (const feature of project.features) {
    if (isRuntimeDetachedPart(feature)) {
      // A materialised member is already a real project path. Never replace
      // it with a generated child after a click or node edit.
      scene.features.push(feature);
      for(const part of smartMemberParts(feature))
        if (part?.parent && ['main', 'side', 'area', 'path'].includes(part.role)) addBand(part.parent, feature);
      continue;
    }
    const smart = feature.geometry === 'line' && isRoad(feature.category) && feature.extensions?.smartRoad?.enabled;
    if (!smart || feature.extensions?.ordinaryRoad) {
      // A plain road remains one physical path, but in the runtime it still
      // gets the same source-band identity as an undivided smart road. This
      // lets ordinary primary/secondary/tertiary roads participate in a
      // junction without changing their saved feature or adding a duplicate.
      if (feature.geometry === 'line' && isRoad(feature.category)) {
        const child = {
          ...feature,
          extensions: {
            ...feature.extensions,
            smartPart: {
              parent: feature.id,
              category: feature.category,
              band: 'main',
              role: 'main',
              offset: 0,
              sourceFrom: 0,
              sourceTo: 1,
              runtime: 3,
            },
          },
        };
        scene.features.push(child);
        scene.smartBands.set(feature.id, [child]);
      } else scene.features.push(feature);
      continue;
    }
    const bands = generatedRoad(scene, project, feature);
    scene.features.push(...bands);
    for (const child of bands) addBand(feature.id, child);
  }
  return scene;
}

function sourceWithPreview(project) {
  const previewSource = project.viewportSource || project;
  const road = previews.get(previewSource);
  const junction = junctionPreviews.get(previewSource);
  if (!road?.size && !junction) return project;
  const affected=new Set(road?.keys()||[]);
  const features=project.features.map(feature=>{
    if(!(affected.has(feature.id)||smartMemberParts(feature).some(part=>affected.has(part.parent))))return feature;
    const copy = detachFeature(feature, { shape: 'runtime' });
    return copy;
  });
  const source = {
    ...project,
    nodes:Object.assign(Object.create(project.nodes),Object.fromEntries(features.filter((f,i)=>f!==project.features[i]).flatMap(f=>f.nodes.map(id=>[id,{...project.nodes[id]}])))),
    features,
    defaults:{...project.defaults},
    relations:structuredClone(project.relations||[]),
    extensions: { ...project.extensions, ...(junction || {}) },
  };
  // Preview the same inherited member reflow used by a committed profile edit.
  // Joined members can carry several source bindings; copy the whole physical
  // path once, then reflow each affected binding without touching saved data.
  for(const feature of [...source.features])if(affected.has(feature.id))
    applyRoadProfile(source,feature,structuredClone(road.get(feature.id)),{skipDedupe:true});
  return source;
}

export function setRuntimeRoadPreview(project, id, profile) {
  let values = previews.get(project);
  if (!values) previews.set(project, (values = new Map()));
  if (profile) values.set(id, structuredClone(profile));
  else values.delete(id);
  cache.delete(project);
}

export function setRuntimeJunctionPreview(project, extensions) {
  if (extensions) junctionPreviews.set(project, structuredClone(extensions));
  else junctionPreviews.delete(project);
  cache.delete(project);
}

export function deriveRuntimeRoadScene(project, revision) {
  if (project.smartSource) return project;
  const previous = cache.get(project);
  // Callers that do not provide an editor revision are commonly model tools
  // and tests that mutate one project object in place. Treating `undefined`
  // as a revision made a changed roundabout reuse yesterday's derived bands
  // until some unrelated click invalidated the cache.
  if (revision !== undefined && previous && previous.revision === revision) return previous.scene;
  const source = sourceWithPreview(project);
  const scene = makeBaseScene(source);
  // Roundabouts and channelized turns are ordinary paths created explicitly
  // by the editor.  Retired smart-junction templates must not regenerate or
  // clip roads after selection, movement, reload, or a smart-road reflow.
  scene.smartJunctions = [];
  scene.extensions = { ...scene.extensions, lineOverlaps: [] };
  // Kept as a compatibility view for editing code that expects the complete
  // physical carriageways before any display-only transform. There is no
  // longer a local crossing transform, so both views intentionally reference
  // the same uncut paths and empty relation list.
  scene.beforeLocalCrossings = {
    features: scene.features,
    extensions: scene.extensions,
  };
  if (revision !== undefined) cache.set(project, { revision, scene });
  return scene;
}
