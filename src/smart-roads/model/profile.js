import { restoreBands } from './band-overrides.js';
import { isRoad } from '../../editor/model/catalog.js';
import { category, removeFeatures } from '../../editor/model/model.js';
import { defaultFrontageType } from './frontage-defaults.js';
import { crossSection } from '../geometry/cross-section.js';
import { smartMemberPart } from './smart-member.js';
import { reflowSmartRoadMembers } from './member-reflow.js';
import { connectSmartRoadCrossings } from './smart-topology.js';
import { osmTagObject, replaceOsmTags, read, readView, write } from '../../editor/entities/tag-keys.js';
import { resolveField } from '../../editor/model/properties.js';

const DRIVING_SIDE = { kind: 'tag', key: 'driving_side' };
const onewayField = (feature) =>
  resolveField(feature.category, 'oneway') || { kind: 'tag', key: 'oneway', defaultValue: 'no' };

const drawingProfiles = new WeakMap();
export function drawingProfilePreview(project, id) {
  const profile = drawingProfiles.get(project)?.get(id);
  return profile ? structuredClone(profile) : null;
}
export function setDrawingProfilePreview(project, id, profile) {
  let profiles = drawingProfiles.get(project);
  if (!profiles) drawingProfiles.set(project, (profiles = new Map()));
  if (profile) profiles.set(id, structuredClone(profile));
  else profiles.delete(id);
}

export const hasDirectionalMain = (profile) =>
  profile.mode === 'divided' || (profile.mode === 'undivided' && Number(profile.version) >= 2);

export function smartRoadAllowed(project, category) {
  return ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(category);
}

export function drawingSmartRoadEnabled(project, id) {
  return smartRoadAllowed(project, id) && (project.defaults?.[id]?.smartRoadEnabled ?? true);
}

// Drawing and its preview share the same remembered profile.
export function drawingRoadProfile(project, id, width) {
  const preview = drawingProfilePreview(project, id);
  if (preview) return { ...preview, version: 2, mode: 'undivided' };
  const saved = project.defaults?.[id];
  if (saved?.smartRoad) {
    const profile = structuredClone(saved.smartRoad);
    const remembered = Number(saved.mainWidths?.[profile.mode === 'oneway' ? 'oneway' : 'twoway']);
    const current =
      Number(profile.forwardWidth || 0) + (profile.mode === 'oneway' ? 0 : Number(profile.backwardWidth || 0));
    if (Number.isFinite(remembered) && remembered > 0 && current > 0) {
      const ratio = remembered / current;
      profile.forwardWidth *= ratio;
      if (profile.mode !== 'oneway') profile.backwardWidth *= ratio;
    }
    return { ...profile, version: 2, mode: 'undivided' };
  }
  // Ordinary-road direction memory must not repartition a smart cross section.
  const profile = roadProfile({ category: id, properties: { oneway: 'no' } }, width);
  const remembered = Number(saved?.mainWidths?.twoway);
  const current = Number(profile.forwardWidth || 0) + Number(profile.backwardWidth || 0);
  if (Number.isFinite(remembered) && remembered > 0 && current > 0) {
    const ratio = remembered / current;
    profile.forwardWidth *= ratio;
    profile.backwardWidth *= ratio;
  }
  return { ...profile, version: 2, mode: 'undivided' };
}

// One inspector value describes one directional main path, never the sum of
// the two paths. Keep the median and all auxiliary widths untouched.
export function withMainRoadWidth(profile, width) {
  return { ...profile, version: 2, mode: 'undivided', forwardWidth: width, backwardWidth: width };
}

// Mode conversion preserves the width of one physical main carriageway.
// The centreline's stored width describes the whole cross-section, so it is
// deliberately not the value copied back to an ordinary path.
export function toggleSmartRoad(project, target, enabled, context = null, crossingContext = null) {
  const drawing = typeof target === 'string';
  const id = drawing ? target : target.category;
  if (!smartRoadAllowed(project, id)) throw Error('此图层不支持智能道路');
  project.defaults[id] ??= {};
  const saved = project.defaults[id];
  const fallback = saved.style?.widthM ?? project.styles[id]?.widthM ?? 14;
  const wasSmart = drawing ? drawingSmartRoadEnabled(project, id) : !!target.extensions?.smartRoad?.enabled;
  if (enabled === wasSmart) return;
  const previous = drawing ? drawingRoadProfile(project, id, fallback) : roadProfile(target, fallback);
  if (!enabled) {
    if (!drawing) return applyRoadProfile(project, target, {...previous, enabled:false}, context);
    saved.style = {...saved.style, widthM:previous.forwardWidth};
    rememberProfile(project, {category:id, extensions:{smartRoad:{...previous, enabled:false}}});
    return;
  }
  const width = drawing ? fallback : target.style?.widthM ?? fallback;
  const profile = {...withMainRoadWidth(previous, width), enabled:true};
  if (drawing) rememberProfile(project, {category:id, extensions:{smartRoad:profile}});
  else {
    applyRoadProfile(project, target, profile, context);
    connectSmartRoadCrossings(project, target, crossingContext);
  }
}

export function roadProfile(feature, width = 14) {
  const saved = feature.extensions?.smartRoad;
  const lane = Math.max(1, width / 2);
  const oneway = read(feature, onewayField(feature));
  const defaults = {
    version: 1,
    enabled: true,
    mode: ['yes', '-1'].includes(oneway) ? 'oneway' : 'undivided',
    onewayDirection: oneway === '-1' ? '-1' : 'yes',
    forwardWidth: ['yes', '-1'].includes(oneway) ? width : lane,
    backwardWidth: lane,
    medianWidth: 1,
    sideLeft: false,
    sideRight: false,
    sideWidth: 6,
    sideGap: 1,
    sideType: defaultFrontageType(feature.category || ''),
    sideStructure: 'ground',
    // Internal legacy geometry fallback; intentionally not exposed in the
    // road property panel.
    deckHeight: 6,
    sidewalkLeft: false,
    sidewalkRight: false,
    sidewalkWidth: 2,
    cycleLeft: false,
    cycleRight: false,
    cycleWidth: 2,
  };
  const result = { ...defaults, ...saved };
  delete result.medianGreen; delete result.sideGreen; delete result.vergeWidth;
  result.enabled = true;
  if (!['oneway', 'undivided', 'divided'].includes(result.mode)) result.mode = defaults.mode;
  for (const key of [
    'forwardWidth',
    'backwardWidth',
    'medianWidth',
    'sideWidth',
    'sideGap',
    'sidewalkWidth',
    'cycleWidth',
  ]) {
    const value = Number(result[key]);
    const minimum =
      key === 'sideGap' ? -100 : key.endsWith('Width') && key !== 'medianWidth' ? 1 : 0;
    result[key] = Number.isFinite(value) ? Math.max(minimum, Math.min(200, value)) : defaults[key];
  }
  if (!isRoad(result.sideType)) result.sideType = defaults.sideType;
  if (!['ground', 'follow'].includes(result.sideStructure)) result.sideStructure = 'ground';
  result.onewayDirection = result.onewayDirection === '-1' ? '-1' : 'yes';
  result.deckHeight = Number.isFinite(Number(result.deckHeight))
    ? Math.max(1, Math.min(100, Number(result.deckHeight)))
    : 6;
  return result;
}

// A smart road's saved directional widths are the source of truth. Its
// centreline style may carry an older width, while the actual carriageways
// are generated from the profile; reading that style in the inspector made a
// rendered 4 m road appear as 3 m until the user re-entered the value.
export function roadWidthMeters(feature, fallback) {
  if (!feature?.extensions?.smartRoad?.enabled) return feature?.style?.widthM ?? fallback;
  const profile = roadProfile(feature, feature?.style?.widthM ?? fallback);
  return profile.forwardWidth + (profile.mode === 'oneway' ? 0 : profile.backwardWidth);
}

export function rememberProfile(project, feature) {
  project.defaults ??= {};
  const previous = project.defaults[feature.category] || {};
  const profile = feature.extensions.smartRoad;
  const modeKey = profile.mode === 'oneway' ? 'oneway' : 'twoway';
  const mainWidth =
    profile.mode === 'oneway'
      ? Number(profile.forwardWidth) || 0
      : (Number(profile.forwardWidth) || 0) + (Number(profile.backwardWidth) || 0);
  const next = {
    ...previous,
    smartRoadEnabled: feature.extensions.smartRoad.enabled !== false,
    smartRoad: structuredClone(profile),
    mainWidths: { ...previous.mainWidths, [modeKey]: mainWidth },
  };
  // Old builds wrote directional snapshots under this name. Remove it when
  // touching a profile so the inspector has one authoritative width memory.
  delete next.roadModeWidths;
  project.defaults[feature.category] = next;
}

export function changeRoadMode(project, feature, profile, mode, width) {
  if (mode === profile.mode) return { ...profile };
  // Changing traffic form must not silently change the current road width.
  // Directional widths merely repartition the same total carriageway width.
  const total = profile.forwardWidth + (profile.mode === 'oneway' ? 0 : profile.backwardWidth);
  if (mode === 'oneway') return { ...profile, mode, forwardWidth: total };
  if (profile.mode === 'oneway') return { ...profile, mode, forwardWidth: total / 2, backwardWidth: total / 2 };
  return { ...profile, mode };
}

export function applyRoadProfile(project, feature, profile, context = null) {
  profile={...profile};delete profile.medianGreen;delete profile.sideGreen;delete profile.vergeWidth;
  const previous = roadProfile(feature);
  if (profile.enabled !== false && smartRoadAllowed(project, feature.category))
    profile = { ...profile, version: 2, mode: 'undivided' };
  // Only an explicit switch out of intelligent-road mode removes the source
  // profile. Undivided and one-way intelligent roads remain editable sources.
  if (profile.enabled === false || !smartRoadAllowed(project, feature.category)) {
    const children =
      context?.children || project.features.filter((item) => smartMemberPart(item)?.parent === feature.id);
    const mainIds = [];
    for (const child of children) {
      const part = smartMemberPart(child);
      if (part?.parent !== feature.id) continue;
      if (part.role === 'main') mainIds.push(child.id);
      else {
        delete child.extensions.smartPart;
        delete child.extensions.detachedFrom;
      }
    }
    removeFeatures(project, mainIds);
    delete feature.extensions.smartRoad;
    delete feature.extensions.smartRoadSections;
    delete feature.extensions.smartRoadRemovedMembers;
    delete feature.extensions.smartRoadPartOverrides;
    feature.extensions.ordinaryRoad = true;
    feature.style.widthM = profile.forwardWidth;
    write(feature, onewayField(feature), profile.mode === 'oneway' ? profile.onewayDirection : 'no');
    rememberProfile(project, {
      category: feature.category,
      extensions: {
        smartRoad: { ...profile, enabled: false },
      },
    });
    return;
  }
  if (hasDirectionalMain(previous) && !hasDirectionalMain(profile)) {
    const children = context?.children || project.features;
    removeFeatures(
      project,
      children
        .filter((child) => {
          const part = smartMemberPart(child);
          return part?.parent === feature.id && part.role === 'main';
        })
        .map((child) => child.id),
    );
  }
  if (!hasDirectionalMain(previous) && hasDirectionalMain(profile)) {
    // Reuse the old saved main member as the forward member. Leaving it under
    // the retired "main" band paints a third path over the median. Its existing
    // baseline lets the normal reflow move inherited intervals while preserving
    // independently edited nodes and the saved member's identity.
    for (const child of context?.children || project.features) {
      const part = smartMemberPart(child);
      if (part?.parent !== feature.id || part.role !== 'main' || part.band !== 'main') continue;
      child.extensions.smartPart = { ...part, runtime: 3, materialized: true, band: 'forward' };
      delete child.extensions.detachedFrom;
    }
  }
  for (const [key, bands] of [
    ['sideLeft', ['side-Left']],
    ['sideRight', ['side-Right']],
  ])
    if (profile[key] && !previous[key]) restoreBands(project, feature, bands, context?.lookup);
  delete feature.extensions.ordinaryRoad;
  feature.extensions.smartRoad = structuredClone(profile);
  if (profile.enabled) {
    feature.style.widthM = profile.forwardWidth + (profile.mode === 'oneway' ? 0 : profile.backwardWidth);
    write(feature, onewayField(feature), profile.mode === 'oneway' ? profile.onewayDirection : 'no');
  }
  rememberProfile(project, feature);
  const bands = syncDetachedRoadParts(project, feature, context?.children);
  // Geometry is inherited per untouched member interval. Updating a road
  // profile therefore reflows only those baseline nodes; hand-shaped pieces
  // remain regular paths and retain their local geometry.
  reflowSmartRoadMembers(project, feature, context, bands);
}

const inherited = (source, field) => source?.inherits?.[field] !== false;
export function syncRoadPartWidth(child, source, band) {
  if (inherited(source, 'width')) child.style = { ...child.style, widthM: band.width };
}

export function syncRoadPartTraffic(parent, child, source, band) {
  if (inherited(source, 'drivingSide'))
    write(child, DRIVING_SIDE, read(parent, DRIVING_SIDE) || '');
  if (inherited(source, 'direction')) {
    let direction = source.splitDirection ? (source.splitDirection > 0 ? 'yes' : '-1') : band.direction;
    if (source.sourceReversed) direction = direction === 'yes' ? '-1' : direction === '-1' ? 'yes' : direction;
    write(child, onewayField(child), direction);
  }
}

// A directly edited main/side member owns its geometry, while the parent road
// still owns any presentation field that the mapper has not overridden on
// that component. Keeping this synchronisation in the model (rather than in
// the panel) makes profile edits from drawing defaults, property controls and
// imported projects obey the same rule.
export function syncDetachedRoadParts(project, feature, children = null) {
  if (!feature?.extensions?.smartRoad?.enabled) return;
  const width = feature.style?.widthM || project.styles?.[feature.category]?.widthM || 14;
  const bands = new Map(crossSection(project, feature, width).map((band) => [band.id, band]));
  for (const child of children || project.features || []) {
    const source = smartMemberPart(child);
    if (!source || source.parent !== feature.id) continue;
    const band = bands.get(source.band);
    // The mapper may keep a local path after removing the corresponding
    // profile band. It remains visible and editable; there is simply no live
    // parent presentation to inherit until that band is enabled again.
    if (!band) continue;
    // Rendering and junction attachment read the saved cross-section offset,
    // not the member's hand-edited coordinates. A width/median change must
    // refresh it along with the geometry; stale offsets caused the paired
    // width renderer to add compensation and paint over the median.
    // A legacy split-direction member has its own within-band offset.
    if (!source.splitDirection) {
      source.offset = band.offset;
      if (source.legacy) child.extensions.detachedFrom.offset = band.offset;
    }
    const groundFrontage =
      band.role !== 'main' && band.id !== 'median' && roadProfile(feature).sideStructure === 'ground';
    if (inherited(source, 'category')) {
      // Category inheritance rewrites the whole tag set. A member with a
      // manually overridden direction must keep that author value.
      const direction = inherited(source, 'direction')
        ? undefined
        : readView(child, onewayField(child));
      child.category = band.category;
      replaceOsmTags(
        (child.tags ??= {}),
        band.role === 'main' ? osmTagObject(feature.tags) : { ...category(band.category).osm },
      );
      if (direction !== undefined) write(child, onewayField(child), direction);
    }
    syncRoadPartWidth(child, source, band);
    if (inherited(source, 'color')) {
      const color = band.color ?? (band.role === 'main' ? feature.style?.color : undefined);
      child.style = { ...child.style };
      if (color !== undefined) child.style.color = color;
      else delete child.style.color;
    }
    if (inherited(source, 'structure')) child.structure = groundFrontage ? 'ground' : feature.structure;
    if (inherited(source, 'level')) child.level = groundFrontage ? 0 : feature.level;
    syncRoadPartTraffic(feature, child, source, band);
  }
  return bands;
}

export function setSmartRoadName(project, feature, name, children = null) {
  feature.name = name;
  if (!feature.extensions?.smartRoad?.enabled) return;
  for (const child of children || project.features || []) {
    const source = smartMemberPart(child);
    if (source?.parent === feature.id && source.role === 'main') child.name = name;
  }
}
