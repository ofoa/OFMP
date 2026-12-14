import { snapTargetPath, activeEndTarget } from '../geometry/end-target.js';
import { deriveSmartProject } from '../model/derived-project.js';
import { createProject, addFeature } from '../../editor/model/model.js';
import { isRoad } from '../../editor/model/catalog.js';
import { remapNodes } from '../../editor/geometry/bridges.js';
import { drawing } from '../../editor/render/render.js';
import { drawingProfilePreview, setDrawingProfilePreview } from '../model/profile.js';
import { appendContinuation } from '../model/continuation.js';
import { smartMemberPart } from '../model/smart-member.js';
import { restoreStyleContext, styleContext } from '../../editor/model/style-context.js';
import { detachFeature } from '../../editor/model/detach.js';
import { projectLayerDefinitions } from '../../editor/model/project-catalog.js';

// A pointer gesture can invalidate the overlay more than once for the same
// cursor position (selection/panel updates commonly schedule a second frame).
// Keep the last completed markup per source project so those duplicate frames
// do not rebuild the transient model and production renderer again.
const lastPreview = new WeakMap();
const previewKey = (active, points, continuation, scale, layoutScale, revision, profile, flushSmartDraftEnds) =>
  JSON.stringify([
    active,
    continuation?.id || '',
    continuation?.atStart ? 1 : 0,
    Number(scale).toPrecision(12),
    Number(layoutScale).toPrecision(12),
    revision,
    points.map((point) => [point.x, point.y, point.id || '', point.kind || '', point.targetId || '', point.nodeId || '']),
    profile || null,
    flushSmartDraftEnds,
  ]);

function rendererExtensions(project, categories) {
  // Keep only settings read by the production road renderer. Planet atlases,
  // imported raster metadata and other large editor extensions never affect a
  // local road preview; cloning them on every pointermove was a needless
  // source of allocation and GC pauses.
  return {
    customLayers: projectLayerDefinitions(project).filter(layer => categories.has(layer.id)),
    ...(project.extensions?.smartRoadModel === undefined ? {} : { smartRoadModel: project.extensions.smartRoadModel }),
    display: structuredClone(project.extensions?.display || {}),
    drawingDefaults: structuredClone(project.extensions?.drawingDefaults || {}),
    styleTheme: structuredClone(project.extensions?.styleTheme || {}),
    ...(project.extensions?.stylePolicies ? { stylePolicies: structuredClone(project.extensions.stylePolicies) } : {}),
  };
}

// The live canvas already contains the persisted source/member group.  During
// continuation that group must be hidden while the hypothetical group is
// painted, otherwise the unchanged section is painted twice and its casing,
// arrows and labels appear darker or duplicated.  Keep the membership rule
// here beside the preview builder so the canvas and preview use one family
// definition.
export function continuationFeatureIds(project, continuation) {
  if (!continuation?.id) return new Set();
  return new Set((project.features || [])
    .filter((feature) => feature.id === continuation.id || smartMemberPart(feature)?.parent === continuation.id)
    .map((feature) => feature.id));
}

// Clone only the active road group. A whole-project clone is wasteful and it
// cannot solve the real problem: materialised members must retain their local
// edits while the continuation is rendered by the production scene builder.
// Build the exact transient project that is handed to the production renderer
// for a continuation. Keeping this as a pure project builder lets the commit
// path and the preview path be compared node-for-node in regression tests,
// instead of only comparing an opaque SVG string.
export function continuationPreviewProject(project, source, active, drafted, atStart, profile = null) {
  const preview = createProject();
  const group = project.features.filter((feature) =>
    feature.id === source.id || smartMemberPart(feature)?.parent === source.id,
  );
  const nodeIds = new Set(group.flatMap((feature) => [...(feature.nodes || []),...(feature.holes||[]).flat()]));
  preview.nodes = Object.fromEntries([...nodeIds].map((id) => [id, structuredClone(project.nodes[id])]));
  preview.features = group.map((feature) =>
    detachFeature(feature, { shape: 'runtime' }),
  );
  preview.references = [];
  preview.extent = structuredClone(project.extent);
  // Keep renderer configuration (style theme, paint order, display/L0D
  // settings and map flags) identical to the committed scene.  Only the
  // active source/member geometry is copied below; cloning the whole project
  // would make pointer-move previews expensive.  Omitting these extensions
  // made the transient scene choose different style/label/arrow rules from
  // the scene produced after the click.
  const categories = new Set(preview.features.map((feature) => feature.category));
  preview.extensions = rendererExtensions(project, categories);
  restoreStyleContext(preview,styleContext(project));
  preview.styles = Object.fromEntries(
    [...categories]
      .map((id) => [id, structuredClone(project.styles?.[id])]),
  );
  preview.defaults = { [active]: structuredClone(project.defaults?.[active] || {}) };
  preview.extensions.display = { ...preview.extensions.display, lodEnabled: false };

  const clonedSource = preview.features.find((feature) => feature.id === source.id);
  // The preview contains the active family only. Resolve attached roads from
  // the real scene before leaving them out, so edited targets use their live
  // geometry just as the committed continuation does.
  const sourcePoints = source.nodes.map(id => project.nodes[id]);
  if (clonedSource.extensions?.smartEndTargets) clonedSource.extensions.smartEndTargets = {};
  for (const key of ['start', 'end']) {
    const target = activeEndTarget(source, key, sourcePoints, project);
    if (target) clonedSource.extensions.smartEndTargets[key] = structuredClone(target);
  }
  if (profile)
    clonedSource.extensions = { ...clonedSource.extensions, smartRoad: structuredClone(profile) };
  appendContinuation(preview, clonedSource, drafted, atStart);
  // finish() folds a draft-start endpoint back onto the original endpoint
  // after the continuation transaction. Apply the same remap before asking
  // the production renderer for the preview, otherwise the last preview
  // segment contains a temporary duplicate node that will disappear on click.
  if (drafted.at(-1)?.kind === 'draft-start') {
    const first = clonedSource.nodes[0], last = clonedSource.nodes.at(-1);
    if (first && last && first !== last) remapNodes(clonedSource, new Map([[last, first]]));
  }
  return preview;
}

export function roadGroupPreview(project, source, active, drafted, atStart, profile = null) {
  return continuationPreviewProject(project, source, active, drafted, atStart, profile);
}

export function roadDrawingPreview(project, active, points, continuation, scale, revision = 0, layoutScale = scale, flushSmartDraftEnds = false) {
  if (points.length < 2 || (isRoad(active) && project.extensions?.display?.smartRoadPreview === false)) return '';
  const original = continuation && project.features.find((feature) => feature.id === continuation.id);
  const drafted = points.map((point) => ({ ...point, x: point.x, y: point.y }));
  if(drafted.at(-1)?.targetId && !drafted.at(-1).targetPath) drafted.at(-1).targetPath=snapTargetPath(deriveSmartProject(project,revision),drafted.at(-1));
  const liveProfile = original ? drawingProfilePreview(project, original.id) : drawingProfilePreview(project, active);
  const key = previewKey(active, drafted, continuation, scale, layoutScale, revision, liveProfile, flushSmartDraftEnds);
  const cached = lastPreview.get(project);
  if (cached?.key === key) return cached.markup;
  let preview;
  if (original) {
    preview = continuationPreviewProject(project, original, active, drafted, continuation.atStart, liveProfile);
  } else {
    preview = createProject();
    preview.extent = structuredClone(project.extent);
    // Ordinary and smart previews share the committed renderer settings while
    // retaining only the road being drawn in their transient geometry.
    preview.extensions = rendererExtensions(project, new Set([active]));
    restoreStyleContext(preview,styleContext(project));
    preview.styles = { [active]: structuredClone(project.styles?.[active]) };
    preview.defaults = { [active]: structuredClone(project.defaults?.[active] || {}) };
    if (liveProfile) setDrawingProfilePreview(preview, active, liveProfile);
    preview.extensions.display = { ...preview.extensions.display, lodEnabled: false };
    addFeature(preview, active, drafted);
  }
  // The production renderer now paints the post-continuation road group. It
  // is never given a centreline-only or synthetic arrow/label fallback.
  const markup = `<g opacity=".5" pointer-events="none" data-smart-preview="true">${drawing(preview, { scale, layoutScale, references: false, labels: true, background: false, flushSmartDraftEnds: flushSmartDraftEnds && !original })}</g>`;
  lastPreview.set(project, { key, markup });
  return markup;
}
