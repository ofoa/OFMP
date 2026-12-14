import { allNodes } from "../geometry/rings.js";
import { styleContext, restoreStyleContext } from "../model/style-context.js";
import { HistoryAssetStore, assetDigest } from './history-asset-store.js';
import { normalizePlanetRoadMetrics } from '../../planet/road-metrics.js';
import { domainBag, domainValueObject, osmTagObject, stripLegacyOsmPrefix } from '../entities/tag-keys.js';
import { toLayeredProject } from '../model/layered-schema.js';
import { isRuntimeProject, runtimeProject } from '../runtime/runtime-project.js';
import { materializeFeatures } from '../runtime/feature-adapter.js';
import { applyHistoryNodes, historyNodeBucket, historyNodeChanges, prepareHistoryTransition } from './history-transition.js';

function sourceStamp(feature, ref) {
  const { nodes, holes, ...metadata } = feature;
  return JSON.stringify([
    ref?.x,
    ref?.y,
    ref?.width,
    ref?.height,
    ref?.rotation,
    ref?.shearX,
    ref?.shearY,
    ref?.flipX,
    ref?.flipY,
    metadata,
  ]);
}

// Compact history is canonically written with the project id first. Debug
// bookkeeping must not parse a hundred-megabyte atlas on the UI thread.
export function historyProjectId(value) {
  if (value?.__ofmp_history) return `ref:${value.__ofmp_history.slice(0, 8)}`;
  if (typeof value !== "string") return "invalid";
  const id = /"id"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(value.slice(0, 1024));
  if (!id) return "invalid";
  try {
    return JSON.parse(id[1]);
  } catch {
    return "invalid";
  }
}

function compactStringAssets(raw, intern) {
  if (raw.length < 2050) return raw;
  const chunks = [];
  let copied = 0;
  // Long user strings can still occur outside the explicitly compacted
  // feature fields.  Scan only quotes that can begin JSON values; object
  // keys account for a large fraction of quotes in coordinate-heavy states
  // and can never be assets.  This keeps the fallback safe while avoiding a
  // full escape check for every key name.
  const valueQuote = (from) => {
    for (let i = from - 1; i >= 0 && from - i <= 16; i--) {
      const c = raw[i];
      if (/\s/.test(c)) continue;
      return c === ':' || c === '[' || c === ',';
    }
    return false;
  };
  for (let start = raw.indexOf('"'); start >= 0;) {
    if (!valueQuote(start)) {
      start = raw.indexOf('"', start + 1);
      continue;
    }
    let end = raw.indexOf('"', start + 1);
    while (raw[end - 1] === '\\') {
      let slash = end - 2;
      while (raw[slash] === '\\') slash--;
      if ((end - slash) % 2 === 1) break;
      end = raw.indexOf('"', end + 1);
    }
    if (end < 0) throw Error('历史记录字符串无效');
    if (end - start > 2049 && raw[end + 1] !== ':') {
      const value = JSON.parse(raw.slice(start, end + 1));
      if (value.length >= 2048) {
        chunks.push(raw.slice(copied, start), JSON.stringify({ __ofmp_asset: intern(value) }));
        copied = end + 1;
      }
    }
    start = raw.indexOf('"', end + 1);
  }
  return copied ? (chunks.push(raw.slice(copied)), chunks.join('')) : raw;
}

// Imported geometry is shared by undo states until transferred to a working layer.
export class HistoryCodec {
  constructor() {
    this.assets = new HistoryAssetStore();
    this.byValue = new Map();
    this.byDigest = new Map();
    this.compactQueue = new Set();
    this.compactScheduled = false;
    this.compactGeneration = 0;
    this.compactWorker = null;
    this.sent = new Set();
    this.svgCache = new WeakMap();
    this.parsedSVG = new Map();
    this.parsedSVGBytes = 0;
    this.styleBaselines = new WeakMap();
    this.nodeBlocks = [];
    this.nodeOwner = null;
    this.parsedNodes = new Map();
    this.parsedNodeBytes = 0;
    this.chains = new WeakMap();
    this.parsedChains = new Map();
    this.parsedChainBytes = 0;
    this.recentCaptures = [];
    this.projectScope = null;
  }

  /**
   * Asset ids belong to one project's history folder. Reusing an id interned by
   * another project wrote snapshots that reference assets only present there.
   * Keeping assets/sent lets the previous workspace's undo states still expand.
   */
  beginProject(projectId) {
    if (!projectId || this.projectScope === projectId) return;
    this.projectScope = projectId;
    this.byValue = new Map();
    this.byDigest = new Map();
    this.styleBaselines = new WeakMap();
    this.lastCapture = null;
    this.recentCaptures.length = 0;
    this.recentNodeTransition = null;
  }

  intern(value) {
    let id = this.byValue.get(value);
    if (!id) {
      const existing=this.byDigest.size?(this.byDigest.get(assetDigest(value))||[]):[];
      id=existing.find(candidate=>this.assets.get(candidate)===value);
      if(id)return id;
      id = crypto.randomUUID();
      this.byValue.set(value, id);
      this.assets.set(id, value);
    }
    return id;
  }

  compactGeometry(projectNodes, projectFeatures, projectReferences) {
    const regularNodes = new Set();
    // Only the presence of source geometry matters here. Building a union
    // of every imported node id merely to read Set.size retained hundreds of
    // thousands of redundant entries in large geographic histories.
    if (
      !projectFeatures.some(
        (feature) =>
          feature.extensions?.svgSource &&
          (feature.nodes.length || feature.holes?.some((ring) => ring.length)),
      )
    )
      return null;
    const references = new Map(projectReferences.map((r) => [r.id, r]));
    const features = projectFeatures.map((f) => {
      if (!f.extensions?.svgSource) {
        for (const id of allNodes(f)) regularNodes.add(id);
        return f;
      }
      const ref = references.get(f.extensions.svgSource.refId);
      const stamp = sourceStamp(f, ref);
      let cached = this.svgCache.get(f);
      if (
        !cached ||
        cached.stamp !== stamp ||
        cached.nodes !== f.nodes ||
        cached.holes !== f.holes
      ) {
        const nodes = {};
        for (const id of f.nodes) nodes[id] = projectNodes[id];
        for (const ring of f.holes || [])
          for (const id of ring) nodes[id] = projectNodes[id];
        // Restoration appends immutable node-id chains after the metadata.
        // Canonicalize that order here too; otherwise the first undo creates
        // another multi-megabyte asset for identical source geometry. Tags are
        // stored in the live raw shape so re-adopting the source cannot double a
        // prefix, and the domain bag keeps editor-only values.
        const { nodes: chain, holes, ...metadata } = f;
        const bag = domainValueObject(domainBag(f) || {});
        const source = {
          ...metadata,
          ...(f.tags ? { tags: this.layered ? osmTagObject(f.tags) : f.tags } : {}),
          ...(Object.keys(bag).length ? { properties: bag } : {}),
          nodes: chain,
          ...(holes ? { holes } : {}),
        };
        const asset = this.intern(JSON.stringify({ feature: source, nodes }));
        cached = { stamp, nodes: f.nodes, holes: f.holes, asset };
        this.svgCache.set(f, cached);
      }
      return { __ofmp_svg: cached.asset };
    });
    const nodes = {};
    for (const id of regularNodes)
      if (projectNodes[id]) nodes[id] = projectNodes[id];
    return { nodes, features };
  }

  capture(project, {pointOnly=false,appendOnly=false,styleFeatureIds=null,nodeIds=null,geometryFeatureIds=null,planetReferenceOnly=false}={}) {
    this.beginProject(project?.id);
    // Restored states must keep the same runtime shape as the live project;
    // otherwise the first undo silently downgrades the editor to flat features.
    this.layered = isRuntimeProject(project);
    const configs={},configPointers={};
    const pack = value => compactStringAssets(JSON.stringify(value), string => this.intern(string));
    const config = (value,threshold=0,key=null) => {
      if(!value||typeof value!=='object')return value;
      if(key){
        configPointers[key]=value;
        // Point/text edits leave style and engineering tables unchanged.
        // Drawing can still update the remembered defaults for that point.
        if (fast && key !== 'defaults' && previous.configPointers?.[key] === value)
          return configs[key] = previous.configs[key];
      }
      const raw=JSON.stringify(value);
      const encoded=raw.length>=threshold?{__ofmp_config:this.intern(raw)}:value;
      if(key)configs[key]=encoded;
      return encoded;
    };
    const previous=this.lastCapture,
      additions=appendOnly&&previous?.project===project?project.features.filter(f=>!previous.features.has(f)):null,
      append=!!additions&&project.features.length-additions.length===previous.featureCount&&additions.every(f=>!f.extensions?.svgSource),
      styleOnly=styleFeatureIds && previous?.project===project && project.features.length===previous.featureCount &&
        project.features.every(f=>previous.features.has(f)) ? new Set(styleFeatureIds) : null,
      geometryOnly=geometryFeatureIds && nodeIds && previous?.project===project && project.features.length===previous.featureCount &&
        project.features.every(f=>previous.features.has(f)) ? new Set(geometryFeatureIds) : null,
      fast=(pointOnly&&previous?.project===project&&project.features.every(f=>f.geometry==='point'||previous.features.has(f)))||append||styleOnly||geometryOnly,
      reuseFeature = (f) => previous.features.has(f) && (append || (geometryOnly ? !geometryOnly.has(f.id) : styleOnly ? !styleOnly.has(f.id) : f.geometry !== 'point')),
      pointIds=new Set(project.features.filter(f=>f.geometry==='point'&&!f.extensions?.svgSource).flatMap(f=>f.nodes)),
      changedIds=geometryOnly?nodeIds:append?new Set(additions.flatMap(allNodes)):styleOnly?new Set():fast?new Set([...previous.pointIds,...pointIds]):null;
    if (globalThis.__ofmpFillPerformanceProbe)
      (globalThis.__ofmpHistoryCaptureTimings ??= []).push({ geometryOnly: !!geometryOnly, nodeIds: nodeIds?.size, fast: !!fast });
    let geometry;
    if(fast){
      const nodes=previous.regularNodes;
      if(nodes!==project.nodes){
        if(append){for(const id of changedIds)if(project.nodes[id])nodes[id]=project.nodes[id];}
        else if(geometryOnly){for(const id of nodeIds){if(Object.hasOwn(project.nodes,id))nodes[id]=project.nodes[id];else delete nodes[id];}}
        else if(!styleOnly){for(const id of previous.pointIds)if(!pointIds.has(id))delete nodes[id];for(const id of pointIds)if(project.nodes[id])nodes[id]=project.nodes[id];}
      }
      geometry={nodes,features:project.features.map(f=>reuseFeature(f)?previous.features.get(f):f)};
    }else geometry = this.compactGeometry(
      project.nodes,
      project.features,
      project.references,
    );
    let compact = geometry ? { ...project, ...geometry } : project;
    const context = styleContext(project);
    if (context) {
      let asset = this.styleBaselines.get(context.styles);
      if (!asset) {
        asset = this.intern(JSON.stringify(context.styles));
        this.styleBaselines.set(context.styles, asset);
      }
      compact = {
        ...compact,
        extensions: {
          ...compact.extensions,
          __ofmpStyleContext: {
            baseline: { __ofmp_config: asset },
            basePaintOverrides: context.basePaintOverrides,
          },
        },
      };
    }
    const atlas = project.extensions?.planetAtlas;
    let atlasCapture;
    if (atlas) {
      const cached = previous?.atlasCapture;
      if (planetReferenceOnly && cached?.atlas === atlas && cached.revision === atlas.geometryRevision) {
        atlasCapture = cached;
      } else {
        const entries = Object.entries(atlas.features);
        const imported = this.compactGeometry(atlas.nodes, entries.map(([, feature]) => feature), Object.values(atlas.references));
        const features = imported ? Object.fromEntries(entries.map(([id], i) => [id, imported.features[i]])) : atlas.features;
        const geometry = {
          features,
          nodes: config(imported?.nodes || atlas.nodes),
          nativeNodes: config(atlas.nativeNodes),
          nodeUse: config(atlas.nodeUse),
        };
        atlasCapture = { atlas, revision: atlas.geometryRevision, geometry, packedFeatures: pack(features) };
      }
      const encoded = { ...atlas, ...atlasCapture.geometry };
      // Spatial tables and node-use counts are data, but do not need the
      // expensive per-scalar JSON replacer. Immutable content-addressed blobs
      // also stop unchanged indexes being copied into every history state.
      for (const key of [
        "tiles",
        "fineTiles",
        "wide",
        "wideFine",
      ])
        if (encoded[key] && typeof encoded[key] === "object")
          encoded[key] = {
            __ofmp_config: this.intern(JSON.stringify(encoded[key])),
          };
      compact = {
        ...compact,
        extensions: { ...compact.extensions, planetAtlas: encoded },
      };
    }
    compact = {
      ...compact,
      nodes: this.compactNodes(compact.nodes, project.id,nodeIds || changedIds),
      features: compact.features.map((f,i) =>
        fast && reuseFeature(project.features[i])
          ? previous.features.get(project.features[i])
          : f.__ofmp_svg
          ? f
          : {
              ...f,
              ...(f.tags ? { tags: this.layered ? osmTagObject(f.tags) : f.tags } : {}),
              nodes: this.compactChain(f.nodes),
              ...(f.holes
                ? { holes: f.holes.map((r) => this.compactChain(r)) }
                : {}),
              // The default line style is repeated on many medium-size
              // features. Intern it before the snapshot reaches the JSON
              // writer; this keeps the compact chain budget below the
              // session-history threshold without changing restored data.
              ...(f.style?{style:config(f.style,128)}:{}),
              // Snapshots store the domain bag, never the computed view.
              ...((bag)=>Object.keys(bag).length?{properties:config(bag,128)}:{})(domainValueObject(domainBag(f))),
              ...(f.extensions?{extensions:config(f.extensions,512)}:{}),
            },
      ),
    };
    compact = {
      ...compact,
      styles: config(compact.styles,0,'styles'),
      defaults: config(compact.defaults,0,'defaults'),
      // Reference payloads are immutable strings. Intern the original value
      // before JSON encoding, rather than escaping, scanning and decoding
      // several megabytes of identical SVG/image data on every edit.
      references: compact.references.map(reference=>Object.fromEntries(Object.entries(reference).map(([key,value])=>[
        key,typeof value==='string'&&value.length>=2048?{__ofmp_asset:this.intern(value)}:value,
      ]))),
      extensions: {
        ...compact.extensions,
        stylePolicies: config(compact.extensions?.stylePolicies,0,'policies'),
        ...(compact.extensions?.facilityScatter
          ? { facilityScatter: config(compact.extensions.facilityScatter, 2048) }
          : {}),
        ...(compact.extensions?.engineeringGuides?{engineeringGuides:config(compact.extensions.engineeringGuides,0,'guides')}:{}),
        ...(compact.extensions?.engineeringRouteIndex?{engineeringRouteIndex:config(compact.extensions.engineeringRouteIndex,0,'routes')}:{}),
        display: {
          ...compact.extensions?.display,
          styleRanges: config(compact.extensions?.display?.styleRanges,0,'ranges'),
        },
      },
    };
    const { features, ...header } = compact;
    // Mark the new, fully raw shape. States captured before this marker keep
    // the old runtime namespace and are migrated once on restore.
    if (this.layered) header.__ofmpTagShape = 'raw';
    const serialized = new WeakMap();
    const records = features.map(feature => {
      const raw = fast && previous.serialized.get(feature) || pack(feature);
      serialized.set(feature, raw);
      return raw;
    });
    this.lastCapture = { project, pointIds, configs, configPointers, serialized, atlasCapture,
      featureCount: project.features.length, regularNodes: geometry?.nodes || project.nodes,
      features: new WeakMap(project.features.map((f, i) => [f, features[i]])) };
    let encodedHeader, transitionHeader, encodedAtlas;
    if (atlasCapture) {
      // Keep features inline for the disk history index, while reusing their
      // serialized representation when only a basemap changes.
      const { extensions, ...base } = header;
      const { planetAtlas: archive, ...otherExtensions } = extensions;
      const { features: archivedFeatures, ...atlasHeader } = archive;
      encodedAtlas = pack(atlasHeader).slice(0, -1) + ',"features":' + atlasCapture.packedFeatures + '}';
      const encodedExtensions = pack(otherExtensions).slice(0, -1);
      const encodedBase = pack({ id: project.id, ...base }).slice(0, -1) + ',"extensions":';
      transitionHeader = encodedBase + encodedExtensions + '}}';
      encodedHeader = encodedBase + encodedExtensions + ',"planetAtlas":' + encodedAtlas + '}';
    } else encodedHeader = pack({ id: project.id, ...header }).slice(0, -1);
    const data = encodedHeader + ',"features":[' + records.join(',') + ']}';
    // Keep the last few compact layouts for immediate undo. Their feature
    // strings already belong to the writer, and are often shared by edits.
    if (data.length <= 24 * 1024 * 1024) {
      this.recentCaptures.unshift({ data, records, ids: project.features.map(f => f.id),
        header: transitionHeader || encodedHeader + '}', atlas: encodedAtlas });
      if (this.recentCaptures.length > 2) this.recentCaptures.pop();
    } else this.recentCaptures.length = 0;
    return data;
  }

  expand(data) {
    // Expand reserved, single-field reference objects before parsing. A JSON
    // reviver otherwise visits every x/y coordinate and scalar in a large map.
    // Quotes inside user strings are escaped, so these object tokens cannot
    // match marker-looking text inside names, SVG markup or other string data.
    return data.replace(
      /\{\s*"(__ofmp_config|__ofmp_asset)"\s*:\s*"([^"\\]+)"\s*\}/g,
      (_, kind, id) => {
        if (!this.assets.has(id)) {
          const error = Error(
            kind === "__ofmp_config"
              ? "历史记录缺少样式配置"
              : "历史记录缺少素材",
          );
          console.error('[B3] expand 缺少资产', {
            kind,
            id,
            assets: this.assets.size,
            recentAssetIds: [...this.assets.keys()].slice(-20),
            dataLength: data.length,
            stack: error.stack,
          });
          throw error;
        }
        const value = this.assets.get(id);
        return kind === "__ofmp_config" ? value : JSON.stringify(value);
      },
    );
  }

  transitionState(data) {
    const capture = this.recentCaptures.find(entry => entry.data === data);
    if (capture) return { ...capture, header: JSON.parse(capture.header) };
    const { features, ...header } = JSON.parse(data);
    const atlas = header.extensions.planetAtlas;
    delete header.extensions.planetAtlas;
    return { header, atlas: atlas && JSON.stringify(atlas),
      records: features.map(feature => JSON.stringify(feature)),
      ids: features.map(feature => feature.id ?? this.svgPayload(feature.__ofmp_svg).feature.id) };
  }

  prepareTransition(project, current, target) {
    return prepareHistoryTransition(project, this.transitionState(current), this.transitionState(target), {
      readNodes: id => this.nodeBlock(id),
      nodeChanges: (before, after) => this.transitionNodes(before, after),
      decode: value => value === undefined ? undefined : JSON.parse(this.expand(JSON.stringify(value))),
      readFeature: (raw, nodes) => this.restoreGeometry([JSON.parse(this.expand(raw))], nodes)[0],
    });
  }

  transitionNodes(before, after) {
    const left = before.__ofmp_node_blocks?.join(','), right = after.__ofmp_node_blocks?.join(',');
    const readBlock = id => this.nodeBlock(id);
    if (!left || !right) return historyNodeChanges(before, after, readBlock);
    if (left === right) return new Map();
    const last = this.recentNodeTransition;
    if (last?.left === left && last.right === right) return new Map(last.forward);
    if (last?.left === right && last.right === left) return new Map(last.inverse);
    const inverse = new Map(), forward = historyNodeChanges(before, after, readBlock, inverse);
    this.recentNodeTransition = forward.size === inverse.size ? { left, right, forward: new Map(forward), inverse } : null;
    return forward;
  }

  applyTransition(project, patch) {
    for (const [key, value] of Object.entries(patch.fields)) {
      if (value === undefined) delete project[key];
      else project[key] = value;
    }
    applyHistoryNodes(project.nodes, patch.nodes);
    if (patch.atlasNodes) applyHistoryNodes(patch.extensions.planetAtlas.nodes, patch.atlasNodes);
    project.features = patch.features;
    if (isRuntimeProject(project)) {
      // 分层运行时的 extensions.display/stylePolicies/styleTheme 是 render.layers
      // 的别名；整体替换 extensions 会丢掉这些绑定，必须按 key 写回。
      const extensions = project.extensions;
      for (const key of patch.extKeys) {
        if (Object.hasOwn(patch.extensions, key)) extensions[key] = patch.extensions[key];
        else delete extensions[key];
      }
      if (patch.styleContextChanged)
        extensions.display = { ...(patch.extensions.display ?? extensions.display) };
      // replaceFeatures 会把扁平记录包成新的 live handle；历史补丁和瓦片缓存
      // 按对象身份比较，这里把 after 换成当前 handle。
      const live = new Map(project.features.map((feature) => [feature.id, feature]));
      for (const [id, item] of patch.changed)
        if (item.after) item.after = live.get(id) ?? item.after;
    } else if (patch.extKeys.size || patch.styleContextChanged) project.extensions = patch.extensions;
    if (patch.context) restoreStyleContext(project, {
      styles: patch.context.baseline, basePaintOverrides: patch.context.basePaintOverrides,
    });
    if (patch.extKeys.has('planetAtlas')) normalizePlanetRoadMetrics(project);
    // Incremental capture's cached blocks describe the state we just left.
    if (patch.changed.size || patch.nodes.size || patch.extKeys.has('planetAtlas')) {
      this.lastCapture = null;
      this.nodeBlocks = [];
    }
  }

  restoreAtlas(atlas) {
    const entries = Object.entries(atlas.features);
    const features = this.restoreGeometry(entries.map(([, feature]) => feature), atlas.nodes, Object.values(atlas.references));
    atlas.features = Object.fromEntries(entries.map(([id], index) => [id, features[index]]));
    return atlas;
  }

  restore(data) {
    const project = JSON.parse(this.expand(data));
    // Internal capture marker: never expose it on a restored project.
    const rawTags = project.__ofmpTagShape === 'raw';
    delete project.__ofmpTagShape;
    if (project.nodes?.__ofmp_node_blocks)
      project.nodes = this.restoreNodes(project.nodes.__ofmp_node_blocks);
    const context = project.extensions?.__ofmpStyleContext;
    if (context) {
      delete project.extensions.__ofmpStyleContext;
      restoreStyleContext(project, {
        styles: context.baseline,
        basePaintOverrides: context.basePaintOverrides,
      });
    }
    project.features = this.restoreGeometry(
      project.features,
      project.nodes,
      project.references,
    );
    const atlas = project.extensions?.planetAtlas;
    if (atlas) {
      this.restoreAtlas(atlas);
      normalizePlanetRoadMetrics(project);
    }
    if (!this.layered) return project;
    const layered = toLayeredProject(project);
    // Pre-C states kept relation and planet-atlas tags in the old runtime
    // namespace; the projection above may have preserved them once the wrappers
    // became identity. New states carry the raw marker and skip this.
    if (!rawTags) {
      for (const relation of Object.values(layered.entities?.osm?.relations || {}))
        stripLegacyOsmPrefix(relation.tags);
      for (const feature of Object.values(layered.extensions?.planetAtlas?.features || {}))
        stripLegacyOsmPrefix(feature.tags);
    }
    const runtime = runtimeProject(layered);
    if ((project.features || []).some((feature) => feature?.extensions?.svgSource))
      this.primeSvgCache(runtime, project.features);
    return runtime;
  }

  /**
   * The flat restore snapshots the immutable SVG asset cache against its own
   * feature objects. Re-register the same entries for the runtime handles so
   * the first capture after an undo does not re-serialize huge coordinates.
   */
  primeSvgCache(runtime, restoredFeatures) {
    const byId = new Map((restoredFeatures || []).map((feature) => [feature?.id, feature]));
    const references = new Map((runtime.references || []).map((reference) => [reference.id, reference]));
    for (const feature of materializeFeatures(runtime)) {
      const source = byId.get(feature.id);
      const cached = source && this.svgCache.get(source);
      if (!cached) continue;
      this.svgCache.set(feature, {
        ...cached,
        // Recompute against the handle's own metadata: JSON key order differs
        // from the restored flat record.
        stamp: sourceStamp(feature, references.get(feature.extensions?.svgSource?.refId)),
        nodes: feature.nodes,
        holes: feature.holes,
      });
    }
  }

  compactNodes(nodes, owner,changedIds=null) {
    if (this.nodeOwner !== owner) {
      this.nodeOwner = owner;
      this.nodeBlocks = [];
    }
    const buckets = new Map();
    if (changedIds && this.nodeBlocks.length) {
      for (const id of changedIds) {
        const bucket = historyNodeBucket(id);
        if (!buckets.has(bucket)) {
          const block = Object.create(null);
          for (const key of this.nodeBlocks[bucket]?.keys || [])
            if (Object.hasOwn(nodes, key)) block[key] = nodes[key];
          buckets.set(bucket, block);
        }
        const block = buckets.get(bucket);
        if (Object.hasOwn(nodes, id)) block[id] = nodes[id];
        else delete block[id];
      }
    } else {
      const keys = Object.keys(nodes);
      if (keys.length < 2000) { this.nodeBlocks = []; return nodes; }
      // Group keys rather than building a second full set of node tables in
      // memory. Only the block about to be serialised needs a dictionary.
      const groups = Array.from({ length: 256 }, () => []);
      for (const id of keys) groups[historyNodeBucket(id)].push(id);
      for (const [bucket, ids] of groups.entries()) {
        if (!ids.length) {
          if (bucket < this.nodeBlocks.length) this.nodeBlocks[bucket] = null;
          continue;
        }
        const block = Object.create(null);
        for (const id of ids) block[id] = nodes[id];
        const raw = JSON.stringify(block);
        if (raw !== this.nodeBlocks[bucket]?.raw)
          this.nodeBlocks[bucket] = { keys: ids, raw, id: this.intern(raw) };
      }
      return { __ofmp_node_blocks: this.nodeBlocks.filter(Boolean).map(block => block.id) };
    }
    for (const [bucket, block] of buckets) {
      const keys = Object.keys(block);
      if (!keys.length) { this.nodeBlocks[bucket] = null; continue; }
      // Let V8 encode numeric coordinates directly. Building and comparing
      // four JS scalars per node cost hundreds of ms on the complete map.
      // Serialized content also detects in-place edits and extra fields.
      const raw = JSON.stringify(block), previous = this.nodeBlocks[bucket];
      if (raw !== previous?.raw)
        this.nodeBlocks[bucket] = { keys, raw, id: this.intern(raw) };
    }
    return { __ofmp_node_blocks: this.nodeBlocks.filter(Boolean).map(block => block.id) };
  }

  restoreNodes(ids) {
    const nodes = {};
    for (const id of ids) {
      const block = this.nodeBlock(id);
      for (const key of block.keys) {
        const q = block.values[key];
        nodes[key] = block.other?.has(key) ? structuredClone(q) : { x: q.x, y: q.y };
      }
    }
    return nodes;
  }

  nodeBlock(id) {
    const cached = this.parsedNodes.get(id);
    if (cached) return cached;
    const raw = this.assets.get(id);
    if (raw === undefined) throw Error("历史记录缺少节点数据");
    const values = JSON.parse(raw), keys = Object.keys(values);
    let other;
    for (const key of keys) {
      const q = values[key];
      if (!q || typeof q !== "object" || Array.isArray(q) ||
          Object.keys(q).length !== 2 || !Object.hasOwn(q, "x") || !Object.hasOwn(q, "y")) {
        (other ??= new Set()).add(key);
      }
    }
    const block = { values, keys, other, characters: raw.length };
    while (this.parsedNodeBytes + raw.length > 32 * 1024 * 1024 && this.parsedNodes.size) {
      const first = this.parsedNodes.keys().next().value;
      this.parsedNodeBytes -= this.parsedNodes.get(first).characters;
      this.parsedNodes.delete(first);
    }
    if (raw.length < 32 * 1024 * 1024) {
      this.parsedNodes.set(id, block);
      this.parsedNodeBytes += raw.length;
    }
    return block;
  }

  restoreGeometry(features, projectNodes, references = []) {
    const byId = new Map((references || []).map((r) => [r.id, r]));
    return features.map((f) => {
      if (!f.__ofmp_svg) {
        if (f.nodes?.__ofmp_chain)
          f.nodes = this.restoreChain(f.nodes.__ofmp_chain);
        if (f.holes)
          f.holes = f.holes.map((r) =>
            r.__ofmp_chain ? this.restoreChain(r.__ofmp_chain) : r,
          );
        return f;
      }
      const payload = this.svgPayload(f.__ofmp_svg);
      for (const [id, q] of Object.entries(payload.nodes)) {
        if (!Object.hasOwn(projectNodes, id)) projectNodes[id] = q;
      }
      // The source geometry is immutable until materializeSVG makes an editable
      // copy. Reuse its node-id arrays across undo states so the source spatial
      // tree can also be reused instead of rebuilding 100k+ nodes on each undo.
      const { nodes, holes, ...metadata } = payload.feature;
      const feature = structuredClone(metadata);
      feature.nodes = nodes;
      if (holes) feature.holes = holes;
      this.svgCache.set(feature, {
        stamp: sourceStamp(
          feature,
          byId.get(feature.extensions?.svgSource?.refId),
        ),
        nodes,
        holes,
        asset: f.__ofmp_svg,
      });
      return feature;
    });
  }

  svgPayload(id) {
    const raw = this.assets.get(id);
    if (raw === undefined) throw Error('历史记录缺少 SVG 几何');
    let payload = this.parsedSVG.get(id);
    if (payload) return payload;
    payload = JSON.parse(raw);
    if (raw.length < 64 * 1024 * 1024) {
      while (this.parsedSVGBytes + raw.length > 64 * 1024 * 1024 && this.parsedSVG.size) {
        const oldest = this.parsedSVG.keys().next().value;
        this.parsedSVGBytes -= this.assets.get(oldest)?.length || 0;
        this.parsedSVG.delete(oldest);
      }
      this.parsedSVG.set(id, payload);
      this.parsedSVGBytes += raw.length;
    }
    return payload;
  }

  compactChain(ids) {
    if (!Array.isArray(ids) || ids.length < 32) return ids;
    let cached = this.chains.get(ids);
    if (
      !cached ||
      cached.values.length !== ids.length ||
      ids.some((id, i) => id !== cached.values[i])
    ) {
      cached = { values: ids.slice(), id: this.intern(JSON.stringify(ids)) };
      this.chains.set(ids, cached);
    }
    return { __ofmp_chain: cached.id };
  }

  restoreChain(id) {
    const raw = this.assets.get(id);
    if (raw === undefined) throw Error("历史记录缺少节点序列");
    let values = this.parsedChains.get(id);
    if (!values) {
      values = JSON.parse(raw);
      while (
        this.parsedChainBytes + raw.length > 16 * 1024 * 1024 &&
        this.parsedChains.size
      ) {
        const first = this.parsedChains.keys().next().value;
        this.parsedChainBytes -= this.assets.get(first).length;
        this.parsedChains.delete(first);
      }
      if (raw.length <= 16 * 1024 * 1024) {
        this.parsedChains.set(id, values);
        this.parsedChainBytes += raw.length;
      }
    }
    const ids = values.slice();
    this.chains.set(ids, { values, id });
    return ids;
  }

  import(assets) {
    const incoming = Object.keys(assets || {});
    if (incoming.length)
      console.info('[B3] HistoryCodec.import', {
        count: incoming.length,
        assets: this.assets.size,
        ids: incoming.slice(-20),
      });
    for (const [id, value] of Object.entries(assets || {})) {
      this.assets.set(id, value);
      this.byValue.set(value, id);
      this.sent.add(id);
      this.compactQueue.add(id);
    }
    this.scheduleCompaction();
  }

  unsent() {
    return Object.fromEntries(
      [...this.assets.keys()].filter(id=>!this.sent.has(id)).map(id=>[id,this.assets.get(id)]),
    );
  }

  assetIds() {
    return [...this.assets.keys()];
  }

  acknowledge(ids) {
    ids.forEach((id) => this.sent.add(id));
    for(const id of ids)this.compactQueue.add(id);
    this.scheduleCompaction();
  }

  compactAcknowledged() {
    for(const id of this.compactQueue)this.compactAsset(id);
    this.compactQueue.clear();
  }
  compactAsset(id){
    const text=this.assets.compact(id);if(!text)return;
    this.indexCompactedAsset(id,text,assetDigest(text));
  }
  indexCompactedAsset(id,text,key){
    const ids=this.byDigest.get(key)||[];
    if(!ids.includes(id))ids.push(id);this.byDigest.set(key,ids);
    if(this.byValue.get(text)===id)this.byValue.delete(text);
  }
  async compactAssetInBackground(id) {
    const text=Map.prototype.get.call(this.assets,id);
    if(typeof text!=='string'||text.length<8192)return;
    if(typeof Worker!=='function'||this.compactWorkerFailed){this.compactAsset(id);return;}
    const generation=this.compactGeneration;
    try {
      const worker=this.compactWorker ||= new Worker(new URL('./history-compact-worker.js',import.meta.url),{type:'module'});
      const result=await new Promise(resolve=>{
        this.compactPendingFinish=()=>resolve(null);
        worker.onmessage=({data})=>resolve(data.id===id?data:null);
        worker.onerror=()=>resolve(null);
        worker.postMessage({id,text});
      });
      if(generation!==this.compactGeneration)return;
      this.compactPendingFinish=null;
      if(!result||result.error){
        worker.terminate();this.compactWorker=null;this.compactWorkerFailed=true;
        this.compactAsset(id);return;
      }
      // A read, reset or explicit synchronous compaction may have happened
      // while this job ran. Commit only to the exact string that was sent.
      if(Map.prototype.get.call(this.assets,id)===text&&result.bytes.length<text.length){
        this.assets.set(id,{bytes:result.bytes,characters:text.length});
        this.indexCompactedAsset(id,text,result.key);
      }
    } catch {
      if(generation===this.compactGeneration){
        this.compactWorker?.terminate();this.compactWorker=null;this.compactPendingFinish=null;
        this.compactWorkerFailed=true;this.compactAsset(id);
      }
    }
  }
  scheduleCompaction() {
    if(this.compactScheduled||!this.compactQueue.size)return;
    this.compactScheduled=true;
    const generation=this.compactGeneration;
    const run=async()=>{if(generation!==this.compactGeneration)return;const id=this.compactQueue.values().next().value;
      if(id!==undefined){this.compactQueue.delete(id);await this.compactAssetInBackground(id);}
      if(generation!==this.compactGeneration)return;
      this.compactScheduled=false;
      this.scheduleCompaction();};
    if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:3000});
    else setTimeout(run,0).unref?.();
  }

  reset() {
    console.info('[B3] HistoryCodec.reset', {
      assets: this.assets.size,
      recentAssetIds: [...this.assets.keys()].slice(-20),
      stack: new Error('B3 HistoryCodec.reset').stack,
    });
    this.compactGeneration++;
    this.compactWorker?.terminate();this.compactWorker=null;
    this.compactPendingFinish?.();this.compactPendingFinish=null;
    this.compactScheduled=false;
    this.compactWorkerFailed=false;
    this.lastCapture=null;
    this.recentCaptures.length = 0;
    this.recentNodeTransition = null;
    this.assets.clear();
    this.byValue.clear();
    this.byDigest.clear();
    this.compactQueue.clear();
    this.sent.clear();
    this.svgCache = new WeakMap();
    this.styleBaselines = new WeakMap();
    this.parsedSVG.clear();
    this.parsedSVGBytes = 0;
    this.nodeBlocks = [];
    this.nodeOwner = null;
    this.parsedNodes.clear();
    this.parsedNodeBytes = 0;
    this.chains = new WeakMap();
    this.parsedChains.clear();
    this.parsedChainBytes = 0;
    this.projectScope = null;
  }

  stats() {
    return this.assets.stats();
  }
}
