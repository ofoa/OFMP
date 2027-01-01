let engine = null;
export const nativeRailwayStats={fits:0,evaluations:0};
export const nativeStationStats = { fits: 0, narrowings: 0, attempts: 0 };
export function nativeStationNarrowing(span, value, height, radius, rate) {
  if (!nativeGeometryStats.enabled || !engine?._station_narrowing) return undefined;
  const pointer = engine._malloc(38 * 8);
  if (!pointer) return undefined;
  try {
    const count = engine._station_narrowing(span, value, height, radius, rate * 1e-6, pointer);
    nativeStationStats.narrowings++;
    if (!count) return null;
    const data = engine.HEAPF64, at = pointer / 8, pieces = [];
    for (let i = 0; i < count; i++) {
      const p = at + 3 + i * 7, k0 = data[p + 4], k1 = data[p + 5];
      pieces.push({ type: Math.abs(k1 - k0) > 1e-14 ? 'spiral' : 'arc', x: data[p], y: data[p + 1], heading: data[p + 2],
        length: data[p + 3], k0, k1, station: data[p + 6] });
    }
    return { pieces, length: data[at], x: data[at + 1], y: data[at + 2] };
  } finally { engine._free(pointer); }
}
export function nativeStationOptimize({ values, curvature, lengths, targets, limit, maximumRate, smoothness, startAngle, endAngle, pinStart, pinEnd }) {
  if (!nativeGeometryStats.enabled || !engine?._station_optimize) return null;
  const data = [lengths.length, limit, maximumRate ?? Infinity, smoothness, startAngle, endAngle,
    Number(pinStart), Number(pinEnd), values.length, ...values, ...curvature, ...lengths, ...targets.flatMap(p => [p.x, p.y])];
  const pointer = engine._malloc(data.length * 8);
  if (!pointer) return null;
  try {
    engine.HEAPF64.set(data, pointer / 8);
    nativeStationStats.attempts++;
    if (!engine._station_optimize(pointer, data.length)) {
      // Diagnostics for the rejection path: the C++ side refuses malformed
      // shapes and non-finite values, and a silent fall back to the JS solver
      // costs an order of magnitude more time.
      nativeStationStats.rejected = {
        segments: lengths.length, count: values.length, length: data.length,
        bounded: Number.isFinite(limit),
        finite: data.every(Number.isFinite),
      };
      return null;
    }
    nativeStationStats.fits++;
    return Array.from(engine.HEAPF64.subarray(pointer / 8 + 9, pointer / 8 + 9 + values.length));
  } finally { engine._free(pointer); }
}
export const nativeGeometryMemory=()=>engine?.HEAPU8.byteLength||0;
export const nativeRailwayAvailable=()=>!!engine?._railway_optimize&&nativeGeometryStats.enabled;
export function nativeRailwayOptimize({states,seed,options,start,end,sourceLength,fitScale,fittingError,ps,weights,midpoints=[],midWeights=[],constraints={},bends=[],ordered=false,iterations=40,noiseFloor=0,freezeZero=false,coarse=false,attempts=2}){
 if(!nativeRailwayAvailable()||seed.length>400||states.length>160)return null;
 const header=[options.minimumRadius,options.curvatureRate,sourceLength,end.x-start.x,end.y-start.y,fitScale,fittingError,constraints.start?.heading||0,constraints.end?.heading||0,(constraints.start?1:0)|(constraints.end?2:0),constraints.start?.radius?(constraints.start.curvature||states[0].sign/constraints.start.radius):0,constraints.end?.radius?(constraints.end.curvature||states.at(-1).sign/constraints.end.radius):0,ps.length,Number(ordered),iterations,noiseFloor,Number(freezeZero),Number(coarse),attempts];
 header.push(bends.length);
 let turn=0;for(let i=1;i<ps.length-1;i++){const a=ps[i-1],b=ps[i],c=ps[i+1],d=Math.atan2(c.y-b.y,c.x-b.x)-Math.atan2(b.y-a.y,b.x-a.x);turn+=Math.abs(Math.atan2(Math.sin(d),Math.cos(d)));}
 header.push(Math.max(Math.PI,turn*1.35+1));
 const count=header.length+states.length*3+(ps.length+midpoints.length)*3+bends.length*6+seed.length,pointer=engine._malloc(count*8);if(!pointer)return null;
 try{
  let at=pointer/8;engine.HEAPF64.set(header,at);at+=header.length;const definitions=at*8;
  for(const state of states){engine.HEAPF64[at++]=state.sign;engine.HEAPF64[at++]=state.floor||0;engine.HEAPF64[at++]=state.minimumK??1/40;}
  const observations=at*8;
  for(const [points,ws]of [[ps,weights],[midpoints,midWeights]])for(let i=0;i<points.length;i++){engine.HEAPF64[at++]=points[i].x-start.x;engine.HEAPF64[at++]=points[i].y-start.y;engine.HEAPF64[at++]=ws[i];}
  for(const b of bends){engine.HEAPF64.set([b.start.x-start.x,b.start.y-start.y,b.end.x-start.x,b.end.y-start.y,b.angle,b.height],at);at+=6;}
  const values=at*8;engine.HEAPF64.set(seed,at);
  if(!engine._railway_optimize(pointer,definitions,states.length,observations,ps.length+midpoints.length,values,seed.length))return null;
  const output=engine._railway_result_data()/8,n=engine.HEAPF64[output+2];if(n!==seed.length)return null;
  nativeRailwayStats.fits++;nativeRailwayStats.evaluations+=engine.HEAPF64[output+1];
  return {cost:engine.HEAPF64[output],values:Array.from(engine.HEAPF64.subarray(output+3,output+3+n))};
 }finally{engine._free(pointer);engine._railway_release_result();}
}
export const nativeGeometryStats = { calls:0, fallbacks:0, enabled:false, indices:0, indexQueries:0, simplifications:0,roadQueries:0 };
export function setNativeGeometryEnabled(enabled) { nativeGeometryStats.enabled=!!enabled&&!!engine; }
if (!globalThis.__ofmpDisableNativeGeometry && !(typeof process !== 'undefined' && process.env?.OFMP_GEOMETRY_JS === '1')) {
  try {
    const { default:create } = await import('./wasm/geometry.mjs');
    const wasmURL = new URL('./wasm/geometry.wasm', import.meta.url);
    const wasmBinary = typeof process !== 'undefined' && process.versions?.node
      ? await (await import('node:fs/promises')).readFile(wasmURL)
      : new Uint8Array(await (await fetch(wasmURL)).arrayBuffer());
    engine = await create({ wasmBinary });
    nativeGeometryStats.enabled = true;
  } catch (error) {
    // Development source can still run before its first native compilation.
    // Release verification requires the binary and tests this status.
    nativeGeometryStats.error = error.message;
  }
}
export function nativePaths(subject, clips, options) {
  if (!engine || !nativeGeometryStats.enabled) return null;
  const groups = clips === null ? [subject] : [subject, clips];
  const count = groups.reduce((n,paths)=>n+1+paths.reduce((sum,p)=>sum+1+p.length*2,0),0);
  const pointer = engine._malloc(count*8);
  if (!pointer) return null;
  try {
    let at = pointer/8;
    for (const paths of groups) {
      engine.HEAPF64[at++] = paths.length;
      for (const path of paths) {
        engine.HEAPF64[at++] = path.length;
        for (const p of path) { engine.HEAPF64[at++]=p.X; engine.HEAPF64[at++]=p.Y; }
      }
    }
    const ok = clips === null
      ? engine._offset_paths(pointer,count,...options)
      : engine._clip_paths(pointer,count,...options);
    if (!ok) { nativeGeometryStats.fallbacks++; return null; }
    let i=engine._result_data()/8;
    const heap=engine.HEAPF64, paths=[],length=heap[i++];
    for(let p=0;p<length;p++) {const path=[],n=heap[i++];for(let j=0;j<n;j++)path.push({X:heap[i++],Y:heap[i++]});paths.push(path);}
    nativeGeometryStats.calls++;
    return paths;
  } finally { engine._free(pointer); engine._release_result(); }
}
const finalizer=typeof FinalizationRegistry==='function'?new FinalizationRegistry(pointer=>{engine._bvh_free(pointer);nativeGeometryStats.indices--;}):null;
export function nativePrepareSegments(items,{preserveRecords=false,minimumCount=65}={}){
  if(!engine?._bvh_create||!nativeGeometryStats.enabled||!finalizer||items.length<minimumCount)return null;
  const pointer=engine._malloc(items.length*32);if(!pointer)return null;
  try{
    let at=pointer/8,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const{a,b}of items){engine.HEAPF64[at++]=a.x;engine.HEAPF64[at++]=a.y;engine.HEAPF64[at++]=b.x;engine.HEAPF64[at++]=b.y;minX=Math.min(minX,a.x,b.x);minY=Math.min(minY,a.y,b.y);maxX=Math.max(maxX,a.x,b.x);maxY=Math.max(maxY,a.y,b.y);}
    const handle=engine._bvh_create(pointer,items.length);if(!handle)return null;
    const records=preserveRecords?items:items.map((item,index)=>({...item,index:item.index??index,minX:Math.min(item.a.x,item.b.x),minY:Math.min(item.a.y,item.b.y),maxX:Math.max(item.a.x,item.b.x),maxY:Math.max(item.a.y,item.b.y)}));
    const prepared={nativeHandle:handle,items:records,box:{minX,minY,maxX,maxY}};
    finalizer.register(prepared,handle,prepared);nativeGeometryStats.indices++;return prepared;
  }finally{engine._free(pointer);}
}
export function nativeDisposeSegments(prepared) {
  if (!prepared?.nativeHandle || !engine) return;
  finalizer.unregister(prepared);
  engine._bvh_free(prepared.nativeHandle);
  prepared.nativeHandle = 0;
  nativeGeometryStats.indices--;
}
export function nativeNearestSegments(prepared, point) {
  if (!prepared?.nativeHandle || !nativeGeometryStats.enabled || !engine?._bvh_nearest) return null;
  const count = engine._bvh_nearest(prepared.nativeHandle, point.x, point.y);
  if (count < 0) return null;
  const at = engine._bvh_hits() / 4, result = [];
  for (let i = 0; i < count; i++) result.push(prepared.items[engine.HEAPU32[at + i]]);
  return result;
}
export function nativeTransverseSegments(prepared, pose, normal, limit) {
  if (!prepared?.nativeHandle || !nativeGeometryStats.enabled || !engine?._bvh_transverse) return null;
  const count = engine._bvh_transverse(prepared.nativeHandle, pose.x, pose.y,
    Math.cos(pose.angle), Math.sin(pose.angle), normal.x, normal.y, limit);
  if (count < 0) return null;
  const at = engine._bvh_hits() / 4, result = [];
  for (let i = 0; i < count; i++) result.push(prepared.items[engine.HEAPU32[at + i]]);
  return result;
}
const roadFinalizer=typeof FinalizationRegistry==='function'?new FinalizationRegistry(pointer=>engine._free(pointer)):null;
export function nativePrepareRoads(roads){
  if(!engine?._bvh_crosses_roads||!nativeGeometryStats.enabled||!roadFinalizer)return null;
  const items=[];for(const road of roads)for(let i=1;i<road.points.length;i++)items.push({a:road.points[i-1],b:road.points[i],road,radius:Math.max(0,Number(road.widthM||0)/2)});
  const index=nativePrepareSegments(items,{preserveRecords:true});if(!index)return null;
  const pointer=engine._malloc(items.length*8);if(!pointer){nativeDisposeSegments(index);return null;}
  let maxRadius=0;for(let i=0;i<items.length;i++){engine.HEAPF64[pointer/8+i]=items[i].radius;maxRadius=Math.max(maxRadius,items[i].radius);}
  const prepared={index,pointer,maxRadius};roadFinalizer.register(prepared,pointer,prepared);return prepared;
}
export function nativeDisposeRoads(prepared){if(!prepared?.pointer)return;roadFinalizer.unregister(prepared);engine._free(prepared.pointer);prepared.pointer=0;nativeDisposeSegments(prepared.index);}
export function nativeNearbyRoads(prepared,ring,padding){
  if(!prepared?.pointer)return null;const box={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  for(const p of ring){box.minX=Math.min(box.minX,p.x);box.minY=Math.min(box.minY,p.y);box.maxX=Math.max(box.maxX,p.x);box.maxY=Math.max(box.maxY,p.y);}
  box.minX-=padding;box.minY-=padding;box.maxX+=padding;box.maxY+=padding;return nativeSegmentQuery(prepared.index,box);
}
export function nativeRoadCollision(prepared,ring,extra=0){
  if(!prepared?.pointer||!nativeGeometryStats.enabled)return null;
  const pointer=engine._malloc(ring.length*16);if(!pointer)return null;
  try{for(let i=0;i<ring.length;i++){engine.HEAPF64[pointer/8+i*2]=ring[i].x;engine.HEAPF64[pointer/8+i*2+1]=ring[i].y;}
    const result=engine._bvh_crosses_roads(prepared.index.nativeHandle,pointer,ring.length,prepared.pointer,prepared.maxRadius,extra);nativeGeometryStats.roadQueries++;
    if(result<0){nativeGeometryStats.fallbacks++;return null;}return !!result;
  }finally{engine._free(pointer);}
}
export function nativeSimplifyChain(project, ids, tolerance, protectedIds) {
  const indices = nativeSimplifyIndices(ids, tolerance, (id) => project.nodes[id], (id) => protectedIds.has(id));
  return indices?.map((index) => ids[index]) ?? null;
}

export function nativeSimplifyIndices(points, tolerance, pointAt = (point) => point, isAnchor = () => false) {
  // Small chains are faster without copying coordinates across the ABI.
  if (!engine?._simplify_chain || !nativeGeometryStats.enabled || points.length < 128) return null;
  const count = points.length, pointer = engine._malloc(count * 24);
  if (!pointer) return null;
  try {
    const anchors = pointer + count * 16, output = anchors + count * 4;
    for (let i = 0; i < count; i++) {
      const q = pointAt(points[i]);
      if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return null;
      engine.HEAPF64[pointer / 8 + i * 2] = q.x;
      engine.HEAPF64[pointer / 8 + i * 2 + 1] = q.y;
      engine.HEAPU32[anchors / 4 + i] = Number(isAnchor(points[i]));
    }
    const length = engine._simplify_chain(pointer, anchors, count, tolerance, output);
    if (length < 0) { nativeGeometryStats.fallbacks++; return null; }
    nativeGeometryStats.simplifications++;
    return Array.from(engine.HEAPU32.subarray(output / 4, output / 4 + length));
  } finally { engine._free(pointer); }
}
export function nativeSegmentQuery(prepared,box,mode=0,dx=0,dy=0,finite=false){
  if(!prepared.nativeHandle||!engine||!nativeGeometryStats.enabled)return null;
  const count=engine._bvh_query(prepared.nativeHandle,box.minX,box.minY,box.maxX,box.maxY,mode,dx,dy,Number(finite));nativeGeometryStats.indexQueries++;
  if(count<0){nativeGeometryStats.fallbacks++;return null;}
  if(mode===1)return count>0;
  const output=[],at=engine._bvh_hits()/4;
  for(let i=0;i<count;i++)output.push(prepared.items[engine.HEAPU32[at+i]]);
  return output;
}
export function nativeContains(prepared,point,tolerance=0,boundary=false){
  if(!prepared.nativeHandle||!engine||!nativeGeometryStats.enabled)return null;
  nativeGeometryStats.indexQueries++;const result=engine._bvh_contains(prepared.nativeHandle,point.x,point.y,tolerance,Number(boundary));
  if(result<0){nativeGeometryStats.fallbacks++;return null;}return !!result;
}

export const nativeEditorStats = { affine: 0, nearest: 0 };
const affineBuffers = new WeakMap();
const releaseAffineBuffer = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry((pointer) => engine._free(pointer)) : null;

export function nativeTransformPoints(points, bx, by, ax, ay, m00, m01, m10, m11) {
  if (!nativeGeometryStats.enabled || !engine?._transform_points || !releaseAffineBuffer || points.length < 2048)
    return false;
  let buffer = affineBuffers.get(points);
  if (!buffer) {
    const bytes = points.length * 16;
    const pointer = engine._malloc(bytes * 2);
    if (!pointer) return false;
    const heap = engine.HEAPF64;
    for (let i = 0, at = pointer / 8; i < points.length; i++) {
      heap[at++] = points[i].x;
      heap[at++] = points[i].y;
    }
    buffer = { pointer, output: pointer + bytes };
    affineBuffers.set(points, buffer);
    releaseAffineBuffer.register(points, pointer, points);
  }
  engine._transform_points(buffer.pointer, buffer.output, points.length, bx, by, ax, ay, m00, m01, m10, m11);
  const heap = engine.HEAPF64;
  for (let i = 0, at = buffer.output / 8; i < points.length; i++) {
    points[i].target.x = heap[at++];
    points[i].target.y = heap[at++];
  }
  nativeEditorStats.affine++;
  return true;
}

export function releaseNativeTransformPoints(points) {
  const buffer = affineBuffers.get(points);
  if (!buffer) return;
  affineBuffers.delete(points);
  releaseAffineBuffer.unregister(points);
  engine._free(buffer.pointer);
}

const releasePathWindow = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry((handle) => engine._path_window_free(handle)) : null;

export function nativePreparePathWindow(ids, nodes, closed) {
  if (!nativeGeometryStats.enabled || !engine?._path_window_create || !releasePathWindow || ids.length < 512)
    return null;
  const pointer = engine._malloc(ids.length * 16);
  if (!pointer) return null;
  try {
    const heap = engine.HEAPF64;
    let at = pointer / 8;
    for (const id of ids) {
      const point = nodes[id];
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
      heap[at++] = point.x;
      heap[at++] = point.y;
    }
    const handle = engine._path_window_create(pointer, ids.length, Number(closed));
    if (!handle) return null;
    const window = { handle };
    releasePathWindow.register(window, handle, window);
    return window;
  } finally {
    engine._free(pointer);
  }
}

export function nativeDisposePathWindow(window) {
  if (!window?.handle) return;
  releasePathWindow.unregister(window);
  engine._path_window_free(window.handle);
  window.handle = 0;
}

export function nativePathNearest(window, point) {
  if (!nativeGeometryStats.enabled || !window?.handle) return null;
  const index = engine._path_window_nearest(window.handle, point.x, point.y);
  nativeEditorStats.nearest++;
  return index >= 0 ? index : null;
}

export function nativeTemplateBoundaryScore(source, target, sourceRing, targetRing, span) {
  if (!engine?._template_boundary_score || !nativeGeometryStats.enabled || source.length + target.length < 16) return null;
  const sets = [source, target, sourceRing, targetRing];
  const pointer = engine._malloc(sets.reduce((sum, points) => sum + points.length, 0) * 16);
  if (!pointer) return null;
  try {
    let at = pointer / 8;
    const args = [];
    for (const points of sets) {
      args.push(at * 8, points.length);
      for (const p of points) { engine.HEAPF64[at++] = p.x; engine.HEAPF64[at++] = p.y; }
    }
    const score = engine._template_boundary_score(...args, span);
    return score >= 0 ? score : null;
  } finally { engine._free(pointer); }
}

const facilityEdges = new WeakMap();
const releaseFacilityEdges = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry((pointer) => engine._free(pointer)) : null;
export function nativeFacilityRayDepth(rings, origin, nx, ny) {
  if (!engine?._facility_ray_depth || !nativeGeometryStats.enabled || !releaseFacilityEdges) return null;
  let packed = facilityEdges.get(rings);
  if (!packed) {
    const count = rings.reduce((sum, ring) => sum + ring.length, 0);
    if (count < 12) return null;
    const pointer = engine._malloc(count * 32);
    if (!pointer) return null;
    let at = pointer / 8;
    for (const ring of rings) for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      engine.HEAPF64[at++] = a.x; engine.HEAPF64[at++] = a.y;
      engine.HEAPF64[at++] = b.x - a.x; engine.HEAPF64[at++] = b.y - a.y;
    }
    packed = { pointer, count };
    facilityEdges.set(rings, packed);
    releaseFacilityEdges.register(rings, pointer);
  }
  return engine._facility_ray_depth(packed.pointer, packed.count, origin.x, origin.y, nx, ny);
}
