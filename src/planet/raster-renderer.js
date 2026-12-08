import * as THREE from "../../assets/vendor/three/three.module.js";
import { isVectorImage } from "./vector-image.js";
import { svgSize } from '../editor/import/import.js';
import {
  referenceRasterFrame,
  projectedRasterFrame,
  sourceCoordinate,
  imageUV,
} from "./raster-geography.js";
import { geographicCoordinate, projectCoordinate, planetExtent } from "./coordinates.js";
import { polarMode } from './polar.js';
import { RasterDetailCache, rasterUVBounds } from '../editor/render/raster-detail.js';

// One source texture per image; the camera only changes uniforms. In particular
// no canvas rasterization, PNG encoding, image decode or texture allocation is
// part of a pan/zoom frame. The same projection shader serves globe, projected
// overview and local-reference materialization.
const vertex = `varying vec2 screen;
void main(){screen=position.xy;gl_Position=vec4(position.xy,0.,1.);}`;
const fragment = `precision highp float;
varying vec2 screen;
uniform sampler2D sourceImage;
uniform sampler2D detailImage;
uniform vec4 detailUV;
uniform sampler2D cutoutMasks;
uniform int cutoutCount;
uniform int globeMode,sourceKind,targetKind;
uniform mat4 inverseProjection,cameraWorld,inverseGlobe;
uniform vec3 cameraOrigin;
uniform vec3 globeAnchor,cameraDelta;
uniform vec2 anchorGeo;
uniform vec4 anchorTrig;
uniform float flattening,alpha,sourceRadius,sourceE,sourceMeridian,sourceSign,sourceSouth;
uniform float targetRadius,targetE,targetMeridian,targetSign;
uniform float sourceLongitudeCenter;
uniform vec2 sourceOffset;
uniform vec2 sourceOrigin,viewCenter,viewSize,uvCenter;
uniform vec4 sourceMatrix,crop;
uniform bool direct;
uniform bool longitudeWrap;
const float PI=3.141592653589793;
float atanhStable(float x){return abs(x)<.01?x*(1.+x*x*(1./3.+x*x/5.)):.5*log((1.+x)/(1.-x));}
float atanStable(float y,float x){float a=y/x;return x>0.&&abs(a)<.01?a*(1.-a*a*(1./3.-a*a/5.)):atan(y,x);}
float sinStable(float x){return abs(x)<.01?x*(1.-x*x*(1./6.-x*x/120.)):sin(x);}
float cosStable(float x){return abs(x)<.01?1.-x*x*(.5-x*x/24.):cos(x);}
vec2 sourceDelta(vec2 delta){
 if(sourceKind==0)return delta*180./PI;
 float h=delta.y/2.,ds=2.*(anchorTrig.y*cosStable(h)-anchorTrig.x*sinStable(h))*sinStable(h);
 if(sourceKind==1){
  float s=anchorTrig.x,dy=atanhStable(ds/(anchorTrig.y*anchorTrig.y-s*ds));
  float e=sourceE;
  dy-=e*atanhStable(e*ds/(1.-e*e*s*(s+ds)));
  return sourceRadius*vec2(delta.x,dy);
 }
 h=delta.x/2.;
 float sn=anchorTrig.z,cs=anchorTrig.w,dSin=2.*(cs*cosStable(h)-sn*sinStable(h))*sinStable(h),dCos=-2.*(sn*cosStable(h)+cs*sinStable(h))*sinStable(h);
 float d=sourceRadius*(PI/2.-sourceSign*anchorGeo.y),dd=-sourceRadius*sourceSign*delta.y;
 return vec2(-d*dSin-dd*(sn+dSin),-sourceSign*(d*dCos+dd*(cs+dCos)));
}
vec2 sourcePoint(vec2 g){
 g.x+=360.*floor((sourceLongitudeCenter-g.x)/360.+.5);
 float lon=(g.x-sourceMeridian)*PI/180.,lat=g.y*PI/180.;
 if(sourceKind==0)return g;
 if(sourceKind==1){float s=sin(lat);return vec2(sourceRadius*lon,sourceRadius*log(tan(PI/4.+clamp(lat,-1.57079631,1.57079631)/2.)*pow((1.-sourceE*s)/(1.+sourceE*s),sourceE/2.)));}
 if(sourceKind==4){
  float theta=lat;
  if(abs(lat)>1.57079)theta=sign(lat)*PI/2.;
  else for(int i=0;i<16;i++){
   float step=(2.*theta+sin(2.*theta)-PI*sin(lat))/max(.000001,2.+2.*cos(2.*theta));
   theta-=step;
   if(abs(step)<.000001)break;
  }
  return sourceOffset+sourceRadius*vec2(2.82842712474619/PI*lon*cos(theta),1.414213562373095*sin(theta));
 }
 if(sourceKind==3){
  float e2=.00669437999014,ep2=e2/(1.-e2),s=sin(lat),c=cos(lat),t=tan(lat),N=sourceRadius/sqrt(1.-e2*s*s),T=t*t,C=ep2*c*c,A=c*lon;
  float A2=A*A,A3=A2*A,A4=A2*A2,A5=A4*A,A6=A4*A2;
  float M=sourceRadius*((1.-e2/4.-3.*e2*e2/64.-5.*e2*e2*e2/256.)*lat-(3.*e2/8.+3.*e2*e2/32.+45.*e2*e2*e2/1024.)*sin(2.*lat)+(15.*e2*e2/256.+45.*e2*e2*e2/1024.)*sin(4.*lat)-35.*e2*e2*e2/3072.*sin(6.*lat));
  return vec2(500000.+.9996*N*(A+(1.-T+C)*A3/6.+(5.-18.*T+T*T+72.*C-58.*ep2)*A5/120.),sourceSouth+.9996*(M+N*t*(A*A/2.+(5.-T+9.*C+4.*C*C)*A4/24.+(61.-58.*T+T*T+600.*C-330.*ep2)*A6/720.)));
 }
 float d=sourceRadius*(PI/2.-sourceSign*lat);return vec2(-d*sin(lon),-sourceSign*d*cos(lon));
}
vec2 flatGeo(vec2 q){
 if(targetKind==1){
  float y=q.y/targetRadius,phi=2.*atan(exp(y))-PI/2.;
  for(int i=0;i<8;i++){float s=targetE*sin(phi);phi=2.*atan(exp(y)*pow((1.+s)/(1.-s),targetE/2.))-PI/2.;}
  return vec2(q.x/targetRadius*180./PI+targetMeridian,phi*180./PI);
 }
 float d=length(q);if(d>PI*targetRadius/2.)discard;
 return vec2(atan(-q.x,-targetSign*q.y)*180./PI+targetMeridian,targetSign*(90.-d/targetRadius*180./PI));
}
// Recover a small geographic displacement around the CPU-computed camera
// anchor. Evaluating atan/exp at absolute world coordinates and subtracting
// two Mercator eastings lost tens of metres on real GPU drivers.
vec2 flatDelta(vec2 d){
 if(targetKind==2){
  float r=length(viewCenter),dr=(2.*dot(viewCenter,d)+dot(d,d))/(length(viewCenter+d)+r);
  return vec2(atanStable(targetSign*(d.x*viewCenter.y-d.y*viewCenter.x),dot(viewCenter,viewCenter)+dot(d,viewCenter)),-targetSign*dr/targetRadius);
 }
 float e=targetE,s=anchorTrig.x,c=anchorTrig.y,dy=d.y/targetRadius;
 float a=dy*c*(1.-e*e*s*s)/(1.-e*e);
 for(int i=0;i<4;i++){
  float h=a/2.,ds=2.*(c*cosStable(h)-s*sinStable(h))*sinStable(h);
  float y=atanhStable(ds/(c*c-s*ds))-e*atanhStable(e*ds/(1.-e*e*s*(s+ds)));
  float sn=s+ds,cs=c*cosStable(a)-s*sinStable(a);
  a-=(y-dy)*cs*(1.-e*e*sn*sn)/(1.-e*e);
 }
 return vec2(d.x/targetRadius,a);
}
void main(){
 vec2 uv,g,geoDelta;bool anchored=false;
 if(globeMode==0&&direct){
  vec2 d=vec2(screen.x*viewSize.x/2.,-screen.y*viewSize.y/2.);
  if(targetKind==1)d.y=-d.y;
  uv=uvCenter+vec2(dot(sourceMatrix.xy,d),dot(sourceMatrix.zw,d));
  if(targetKind==2&&length(viewCenter+vec2(screen.x*viewSize.x/2.,-screen.y*viewSize.y/2.))>PI*targetRadius/2.)discard;
  if(cutoutCount>0)g=flatGeo(viewCenter+vec2(screen.x*viewSize.x/2.,(targetKind==1?1.:-1.)*screen.y*viewSize.y/2.));
 }else{
  if(globeMode==1){
   vec4 p=inverseProjection*vec4(screen,1.,1.);
   vec3 direction=normalize((inverseGlobe*cameraWorld*vec4(p.xyz/p.w,0.)).xyz);
   vec3 d=direction;d.y/=(1.-flattening);d=normalize(d);
   float b=dot(globeAnchor+cameraDelta,d),c=2.*dot(globeAnchor,cameraDelta)+dot(cameraDelta,cameraDelta),disc=b*b-c;if(disc<0.)discard;
   float t=c/(-b+sqrt(disc));if(t<0.)discard;
   vec3 delta=cameraDelta+t*d;
   vec2 a=globeAnchor.xz,dp=delta.xz;
   float rho=length(a),dr=(2.*dot(a,dp)+dot(dp,dp))/(length(a+dp)+rho),y=globeAnchor.y/(1.-flattening),dy=delta.y/(1.-flattening);
   geoDelta=vec2(atanStable(dp.x*a.y-dp.y*a.x,dot(a,a)+dot(dp,a)),atanStable(rho*dy-y*dr,rho*rho+y*y+rho*dr+y*dy));
   g=(anchorGeo+geoDelta)*180./PI;
  }else{
   vec2 d=vec2(screen.x*viewSize.x/2.,(targetKind==1?1.:-1.)*screen.y*viewSize.y/2.);
   if(targetKind==2&&length(viewCenter+d)>PI*targetRadius/2.)discard;
   anchored=max(viewSize.x,viewSize.y)<targetRadius*.1&&(targetKind==1||length(viewCenter)>max(viewSize.x,viewSize.y));
   if(anchored){geoDelta=flatDelta(d);g=(anchorGeo+geoDelta)*180./PI;}
   else g=flatGeo(viewCenter+d);
  }
  // A Mercator delta is singular at a polar camera anchor. Use the absolute
  // projection there; the texture bounds then exclude its unsupported poles.
  if((globeMode==1||anchored)&&sourceKind<3&&!(sourceKind==1&&abs(anchorGeo.y)>1.5)){vec2 q=sourceDelta(geoDelta);uv=uvCenter+vec2(dot(sourceMatrix.xy,q),dot(sourceMatrix.zw,q));}
  else{vec2 q=sourcePoint(g)-sourceOrigin;uv=vec2(dot(sourceMatrix.xy,q),dot(sourceMatrix.zw,q));}
 }
 for(int i=0;i<cutoutCount;i++){
  vec4 bounds=texture2D(cutoutMasks,vec2((float(i)+.5)/float(cutoutCount),.5));
  float lon=g.x+360.*floor(((bounds.x+bounds.z)/2.-g.x)/360.+.5);
  if(lon>=bounds.x&&lon<=bounds.z&&g.y>=bounds.y&&g.y<=bounds.w)discard;
 }
 if(longitudeWrap)uv.x=fract(uv.x);
 // Positive containment also rejects NaN UVs at projection singularities.
 if(!(uv.x>=0.&&uv.y>=0.&&uv.x<=1.&&uv.y<=1.))discard;
 uv=crop.xy+uv*crop.zw;
 vec4 color=texture2D(sourceImage,vec2(uv.x,1.-uv.y));
 if(detailUV.z>0.&&all(greaterThanEqual(uv,detailUV.xy))&&all(lessThanEqual(uv,detailUV.xy+detailUV.zw))){
  vec2 detail=(uv-detailUV.xy)/detailUV.zw;
  color=texture2D(detailImage,vec2(detail.x,1.-detail.y));
 }
 // Interpolate associated sRGB texels, then recover the straight color.
 // Decoding associated RGB as sRGB before division darkens translucent white
 // halos. UNPACK_PREMULTIPLY_ALPHA cannot fix an ImageBitmap after decoding.
 vec3 straight=color.a>0.?color.rgb/color.a:vec3(0.);
 gl_FragColor=vec4(sRGBTransferEOTF(vec4(straight,1.)).rgb,color.a*alpha);
 #include <colorspace_fragment>
}`;

const meshVertex = `
attribute vec2 geo;
varying vec2 imageUV, originalGeo;
varying vec3 surfacePoint;
void main() {
  imageUV = uv;
  originalGeo = geo;
  surfacePoint = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;
const meshFragment = `
uniform sampler2D sourceImage, cutoutMasks, sourceMasks;
uniform sampler2D detailImage;
uniform vec4 detailUV;
uniform vec3 viewer;
uniform vec4 crop;
uniform int cutoutCount, sourceMaskCount;
uniform vec2 sourceMaskSize;
uniform float alpha, polarRadius;
uniform bool globe;
varying vec2 imageUV, originalGeo;
varying vec3 surfacePoint;
bool inBounds(vec2 point, vec4 b) {
  float lon = point.x + 360. * floor(((b.x+b.z)/2. - point.x)/360. + .5);
  return lon >= b.x && lon <= b.z && point.y >= b.y && point.y <= b.w;
}
vec4 maskValue(float col, float row) {
  return texture2D(sourceMasks, (vec2(col,row)+.5)/sourceMaskSize);
}
void main() {
  if (globe && dot(viewer - surfacePoint, surfacePoint / vec3(1., polarRadius * polarRadius, 1.)) < 0.) discard;
  for (int i = 0; i < cutoutCount; i++) {
    vec4 b = texture2D(cutoutMasks, vec2((float(i)+.5)/float(cutoutCount),.5));
    if (inBounds(originalGeo, b)) discard;
  }
  for (int i = 0; i < sourceMaskCount; i++) {
    float row = float(i), n = maskValue(0., row).x;
    vec2 ij = clamp(imageUV, 0., 1.) * (n - 1.);
    vec2 cell = min(floor(ij), vec2(n - 2.)), f = ij - cell;
    float index = 2. + cell.x + cell.y*n;
    vec2 a = maskValue(index,row).xy, b = maskValue(index+1.,row).xy,
      c = maskValue(index+n,row).xy, d = maskValue(index+n+1.,row).xy;
    b.x += 360.*floor((a.x-b.x)/360.+.5);
    c.x += 360.*floor((a.x-c.x)/360.+.5);
    d.x += 360.*floor((a.x-d.x)/360.+.5);
    vec2 q = f.x+f.y <= 1. ? a+f.x*(b-a)+f.y*(c-a)
      : d+(1.-f.x)*(c-d)+(1.-f.y)*(b-d);
    if (inBounds(q, maskValue(1.,row))) discard;
  }
  vec2 uv = crop.xy + imageUV * crop.zw;
  vec4 c = texture2D(sourceImage, vec2(uv.x, 1.-uv.y));
  if(detailUV.z>0.&&all(greaterThanEqual(uv,detailUV.xy))&&all(lessThanEqual(uv,detailUV.xy+detailUV.zw))){
    vec2 detail=(uv-detailUV.xy)/detailUV.zw;
    c=texture2D(detailImage,vec2(detail.x,1.-detail.y));
  }
  vec3 straight = c.a > 0. ? c.rgb/c.a : vec3(0.);
  gl_FragColor = vec4(sRGBTransferEOTF(vec4(straight,1.)).rgb,c.a*alpha);
  #include <colorspace_fragment>
}`;

function rasterMeshGeometry(reference) {
  const points = reference.geographicMesh, n = Math.round(Math.sqrt(points.length));
  const geometry = new THREE.BufferGeometry();
  const uvs = [], original = [], indices = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      uvs.push(x / (n - 1), y / (n - 1));
      original.push(points[i][0] / 1e8, points[i][1] / 1e8);
      if (x + 1 < n && y + 1 < n) indices.push(i, i + 1, i + n, i + 1, i + n + 1, i + n);
    }
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('geo', new THREE.Float32BufferAttribute(original, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points.length * 3), 3));
  geometry.setIndex(indices);
  return geometry;
}

function meshViewUV(geometry, pointAt) {
  const { uv } = geometry.attributes, indices = geometry.index.array;
  const screen = Array.from({ length: uv.count }, (_, index) => pointAt(index));
  const points = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i], ib = indices[i + 1], ic = indices[i + 2];
      const a = screen[ia], b = screen[ib], c = screen[ic];
      if (!a || !b || !c) continue;
      const dx = x - a.x, dy = y - a.y, bx = b.x - a.x, by = b.y - a.y,
        cx = c.x - a.x, cy = c.y - a.y, determinant = bx * cy - by * cx;
      if (!determinant) continue;
      const u = (dx * cy - dy * cx) / determinant, v = (bx * dy - by * dx) / determinant;
      if (u < 0 || v < 0 || u + v > 1) continue;
      points.push({ x: uv.getX(ia) * (1 - u - v) + uv.getX(ib) * u + uv.getX(ic) * v,
        y: uv.getY(ia) * (1 - u - v) + uv.getY(ib) * u + uv.getY(ic) * v });
      break;
    }
  }
  return points;
}

function rasterSourceMasks(masks) {
  const rows = (masks || []).flatMap(({ mesh, bounds }) => bounds.map(rect => ({ mesh, rect })));
  const width = Math.max(1, ...rows.map(row => row.mesh.length + 2)), height = Math.max(1, rows.length);
  const data = new Float32Array(width * height * 4);
  for (const [i, { mesh, rect }] of rows.entries()) {
    const offset = i * width * 4;
    data[offset] = Math.round(Math.sqrt(mesh.length));
    data.set([rect.west, rect.south, rect.east, rect.north], offset + 4);
    for (const [j, point] of mesh.entries()) {
      data[offset + (j + 2) * 4] = point[0] / 1e8;
      data[offset + (j + 2) * 4 + 1] = point[1] / 1e8;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return { texture, width, height, count: rows.length };
}

export class RasterTextureStore {
  constructor() {
    this.images = new Map();
    this.decoded = 0;
  }
  async image(data) {
    if (!this.images.has(data)) {
      const promise = (async () => {
        const image = new Image();
        if (typeof data === "string" && data.startsWith("data:image/svg+xml")) {
          const comma = data.indexOf(","),
            xml = data.slice(0, comma).includes(";base64")
              ? new TextDecoder().decode(
                  Uint8Array.from(atob(data.slice(comma + 1)), (c) =>
                    c.charCodeAt(0),
                  ),
                )
              : decodeURIComponent(data.slice(comma + 1)),
            doc = new DOMParser().parseFromString(xml, "image/svg+xml"),
            root = doc.documentElement,
            size=svgSize(doc),
            w = size.width,
            h = size.height,
            ratio = Math.min(1, 4096 / Math.max(w, h));
          if (!root.hasAttribute("viewBox"))
            root.setAttribute("viewBox", `0 0 ${w} ${h}`);
          root.setAttribute("width", Math.max(1, Math.round(w * ratio)));
          root.setAttribute("height", Math.max(1, Math.round(h * ratio)));
          const url = URL.createObjectURL(
            new Blob([new XMLSerializer().serializeToString(root)], {
              type: "image/svg+xml",
            }),
          );
          try {
            image.src = url;
            await image.decode();
          } finally {
            URL.revokeObjectURL(url);
          }
        } else {
          image.src = data;
          await image.decode();
        }
        this.decoded++;
        return image;
      })();
      this.images.set(data, promise);
      promise.catch(() => this.images.delete(data));
    }
    return this.images.get(data);
  }
  clear() {
    this.images.clear();
  }
  prune(sources) {
    for (const key of this.images.keys())
      if (!sources.has(key)) this.images.delete(key);
  }
}

export class GeographicRasterScene {
  constructor(renderer, store = new RasterTextureStore(), redraw = null) {
    this.renderer = renderer;
    this.store = store;
    this.scene = new THREE.Scene();
    this.layers = new Map();
    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.camera = new THREE.Camera();
    this.uploads = 0;
    this.token = 0;
    this.frameCache = new WeakMap();
    this.textures = new Map();
    this.redraw = redraw;
    this.details = redraw && new RasterDetailCache(redraw);
  }
  release(layer) {
    layer.disposed = true;
    layer.detailTexture?.dispose();
    const entry = this.textures.get(layer.data);
    if (entry && !--entry.users) {
      entry.texture.dispose();
      if (
        typeof ImageBitmap !== "undefined" &&
        entry.texture.image instanceof ImageBitmap
      )
        entry.texture.image.close();
      this.textures.delete(layer.data);
    }
    layer.mesh.material.dispose();
    if (layer.mesh.geometry !== this.geometry) layer.mesh.geometry.dispose();
    layer.cutoutTexture?.dispose();
    layer.sourceMaskTexture?.dispose();
    this.scene.remove(layer.mesh);
  }
  retain(layers) {
    ++this.token;
    const sources = new Map(
      layers.map((item) => [
        item.id,
        this.overviewData(item),
      ]),
    );
    for (const [id, layer] of this.layers)
      if (!sources.has(id) || sources.get(id) !== layer.data) {
        this.release(layer);
        this.layers.delete(id);
      }
    this.retainDetails();
  }
  overviewData(item) {
    const ref = item.reference;
    return item.image || ref?.geo?.sourceData || (this.details && ref?.previewData) || ref?.data;
  }
  retainDetails() {
    this.details?.retain(new Set([...this.layers.values()].map(layer => layer.detailSource?.key).filter(Boolean)));
  }
  async setLayers(layers, planet) {
    const token = ++this.token,
      keep = new Set(layers.map((l) => l.id));
    for (const [id, layer] of this.layers)
      if (!keep.has(id)) {
        this.release(layer);
        this.layers.delete(id);
      }
    for (const [index, item] of layers.entries()) {
      let layer = this.layers.get(item.id);
      const data = this.overviewData(item);
      if (!data) continue;
      const mapped = !!item.reference?.groundTransformed;
      if (!layer || layer.data !== data || layer.mapped !== mapped) {
        if (item.visible === false && !layer) continue;
        const image =
          typeof data === "string" ? await this.store.image(data) : data;
        if (token !== this.token) return;
        let entry = this.textures.get(data);
        if (!entry) {
          const texture = new THREE.Texture(image);
          // Association precedes filtering; color-space conversion follows it
          // in the shader. Ordinary image uploads and decoded vector images
          // therefore use exactly the same alpha convention.
          texture.colorSpace = THREE.NoColorSpace;
          texture.premultiplyAlpha = true;
          texture.needsUpdate = true;
          const vectorTile =
            isVectorImage(image) ||
            (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap);
          texture.generateMipmaps = !vectorTile;
          texture.minFilter = vectorTile
            ? THREE.LinearFilter
            : THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.anisotropy = vectorTile
            ? 1
            : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
          entry = { texture, users: 0 };
          this.textures.set(data, entry);
          this.uploads++;
        }
        entry.users++;
        const texture = entry.texture;
        const material = mapped ? new THREE.ShaderMaterial({
          vertexShader: meshVertex, fragmentShader: meshFragment,
          transparent: true, side: THREE.DoubleSide, forceSinglePass: true,
          depthTest: false, depthWrite: false,
          uniforms: {
            sourceImage: { value: texture }, alpha: { value: 1 },
            detailImage: { value: null }, detailUV: { value: new THREE.Vector4() },
            cutoutMasks: { value: null }, cutoutCount: { value: 0 },
            crop: { value: new THREE.Vector4(0, 0, 1, 1) },
            globe: { value: false }, polarRadius: { value: 1 },
            viewer: { value: new THREE.Vector3() },
            sourceMasks: { value: null }, sourceMaskSize: { value: new THREE.Vector2() },
            sourceMaskCount: { value: 0 },
          },
        }) : new THREE.ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: fragment,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          uniforms: {
            sourceImage: { value: texture },
            detailImage: { value: null }, detailUV: { value: new THREE.Vector4() },
            cutoutMasks: { value: null },
            cutoutCount: { value: 0 },
            globeMode: { value: 0 },
            sourceKind: { value: 0 },
            targetKind: { value: 1 },
            inverseProjection: { value: new THREE.Matrix4() },
            cameraWorld: { value: new THREE.Matrix4() },
            inverseGlobe: { value: new THREE.Matrix4() },
            cameraOrigin: { value: new THREE.Vector3() },
            globeAnchor: { value: new THREE.Vector3() },
            cameraDelta: { value: new THREE.Vector3() },
            anchorGeo: { value: new THREE.Vector2() },
            anchorTrig: { value: new THREE.Vector4() },
            longitudeWrap: { value: false },
            sourceLongitudeCenter: { value: 0 },
            flattening: { value: planet.flattening },
            alpha: { value: 1 },
            sourceRadius: { value: planet.radius },
            sourceE: { value: 0 },
            sourceMeridian: { value: 0 },
            sourceSign: { value: 1 },
            sourceSouth: { value: 0 },
            targetRadius: { value: planet.radius },
            targetE: { value: 0 },
            targetMeridian: { value: 0 },
            targetSign: { value: 1 },
            sourceOrigin: { value: new THREE.Vector2() },
            sourceOffset: { value: new THREE.Vector2() },
            sourceMatrix: { value: new THREE.Vector4() },
            crop: { value: new THREE.Vector4(0, 0, 1, 1) },
            viewCenter: { value: new THREE.Vector2() },
            viewSize: { value: new THREE.Vector2() },
            uvCenter: { value: new THREE.Vector2() },
            direct: { value: false },
          },
        });
        const mesh = new THREE.Mesh(this.geometry, material);
        mesh.frustumCulled = false;
        if (layer) this.release(layer);
        layer = { mesh, texture, data, mapped };
        this.layers.set(item.id, layer);
        this.scene.add(mesh);
      }
      if (mapped && layer.reference !== item.reference) {
        if (layer.mesh.geometry !== this.geometry) layer.mesh.geometry.dispose();
        layer.mesh.geometry = rasterMeshGeometry(item.reference);
        layer.reference = item.reference;
        layer.globeFlattening = null;
        layer.projectedPositions = null;
      }
      const cached = item.reference && this.frameCache.get(item.reference);
      layer.frame = mapped ? { crop: item.reference.crop } :
        item.frame ||
        (cached?.mesh === item.reference.geographicMesh &&
        cached?.crop === item.reference.crop &&
        cached?.geo === item.reference.geo
          ? cached.frame
          : referenceRasterFrame(item.reference, planet));
      if (item.reference)
        this.frameCache.set(item.reference, {
          mesh: item.reference.geographicMesh,
          crop: item.reference.crop,
          geo: item.reference.geo,
          frame: layer.frame,
        });
      layer.mesh.renderOrder = index;
      layer.mesh.visible = item.visible !== false;
      layer.id = item.id;
      layer.detailSource = item.reference && layer.mesh.visible ? this.details?.source(item.reference) : null;
      layer.mesh.material.uniforms.alpha.value = item.opacity ?? 1;
      const f = layer.frame,
        u = layer.mesh.material.uniforms;
      const cuts = item.reference?.geographicCutouts;
      if (layer.cuts !== cuts || !layer.cutoutTexture) {
        layer.cutoutTexture?.dispose();
        const data = new Float32Array(Math.max(1, cuts?.length || 0) * 4);
        for (const [i, c] of (cuts || []).entries())
          data.set([c.west, c.south, c.east, c.north], i * 4);
        layer.cutoutTexture = new THREE.DataTexture(
          data,
          Math.max(1, cuts?.length || 0),
          1,
          THREE.RGBAFormat,
          THREE.FloatType,
        );
        layer.cutoutTexture.needsUpdate = true;
        layer.cutoutTexture.minFilter = layer.cutoutTexture.magFilter =
          THREE.NearestFilter;
        layer.cuts = cuts;
        u.cutoutMasks.value = layer.cutoutTexture;
        u.cutoutCount.value = cuts?.length || 0;
      }
      u.crop.value.set(f.crop?.x || 0, f.crop?.y || 0, f.crop?.w ?? 1, f.crop?.h ?? 1);
      if (mapped) {
        const masks = item.reference.groundSourceMasks;
        if (layer.sourceMasks !== masks || !layer.sourceMaskTexture) {
          layer.sourceMaskTexture?.dispose();
          const { texture, width, height, count } = rasterSourceMasks(masks);
          layer.sourceMasks = masks;
          layer.sourceMaskTexture = texture;
          u.sourceMasks.value = texture;
          u.sourceMaskSize.value.set(width, height);
          u.sourceMaskCount.value = count;
        }
        continue;
      }
      u.sourceKind.value = f.kind;
      u.sourceRadius.value = f.radius || planet.radius;
      u.sourceE.value = f.eccentricity || 0;
      u.sourceMeridian.value = f.centralMeridian || 0;
      u.sourceLongitudeCenter.value = f.longitudeCenter ?? f.centralMeridian ?? 0;
      u.sourceSign.value = f.sign || 1;
      u.sourceSouth.value = f.south ? 10000000 : 0;
      u.sourceOrigin.value.set(f.origin.x, f.origin.y);
      u.sourceOffset.value.set(f.east || 0, f.north || 0);
      u.sourceMatrix.value.fromArray(f.matrix);
    }
    this.retainDetails();
  }

  updateDetail(layer, points, width, height) {
    if (!layer.detailSource || points.length < 2) return;
    const crop = layer.frame.crop || { x: 0, y: 0, w: 1, h: 1 };
    const bounds = rasterUVBounds(points.map(point => ({ x: crop.x + point.x * crop.w, y: crop.y + point.y * crop.h })));
    this.showDetail(layer, this.details.request(layer.id, layer.detailSource, bounds, width, height));
  }

  showDetail(layer, entry) {
    if (layer.detailEntry === entry) return;
    layer.detailEntry = entry;
    const uniforms = layer.mesh.material.uniforms;
    if (!entry) {
      uniforms.detailUV.value.set(0, 0, 0, 0);
      layer.detailTexture?.dispose();
      layer.detailTexture = null;
      uniforms.detailImage.value = null;
      return;
    }
    const image = new Image();
    image.src = entry.url;
    image.decode().then(() => {
      if (layer.disposed || layer.detailEntry !== entry) return;
      layer.detailTexture?.dispose();
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.NoColorSpace;
      texture.premultiplyAlpha = true;
      texture.generateMipmaps = false;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      uniforms.detailImage.value = layer.detailTexture = texture;
      const { u, v, du, dv } = entry.window;
      uniforms.detailUV.value.set(u, v, du, dv);
      this.redraw();
    }).catch(() => {});
  }

  updateFlat(view, planet) {
    const target = projectedRasterFrame(planet, view),
      center = geographicCoordinate(
        { x: view.x + view.w / 2, y: view.y + view.h / 2 },
        planet,
      ),
      q = sourceCoordinate(center.longitude, center.latitude, target);
    let samples;
    for (const layer of this.layers.values()) {
      if (layer.mapped) {
        const u = layer.mesh.material.uniforms, positions = layer.mesh.geometry.attributes.position;
        const points = layer.reference.geographicMesh;
        const world = planetExtent(planet).width;
        const projection = [planet.radius, planet.flattening, planet.crs, planet.centralMeridian, planet.editorProjection].join(':');
        if (layer.projection !== projection || !layer.projectedPositions) {
          layer.projection = projection;
          layer.projectedPositions = points.map(([lon, lat]) => projectCoordinate(lon / 1e8, lat / 1e8, planet));
        }
        const centerX = layer.projectedPositions[Math.floor(points.length / 2)].x;
        const shift = polarMode(planet) ? 0 : world * Math.round((view.x + view.w / 2 - centerX) / world);
        for (const [i, p] of layer.projectedPositions.entries()) {
          positions.setXYZ(i, 2 * (p.x + shift - view.x) / view.w - 1, 1 - 2 * (p.y - view.y) / view.h, 0);
        }
        positions.needsUpdate = true;
        layer.mesh.matrix.identity();
        layer.mesh.matrixWorldNeedsUpdate = true;
        layer.mesh.matrixAutoUpdate = false;
        u.globe.value = false;
        if (layer.detailSource) this.updateDetail(layer, meshViewUV(layer.mesh.geometry,
          i => ({ x: positions.getX(i), y: positions.getY(i) })),
        this.renderer.domElement.width, this.renderer.domElement.height);
        continue;
      }
      const f = layer.frame,
        u = layer.mesh.material.uniforms;
      u.globeMode.value = 0;
      u.longitudeWrap.value = false;
      u.targetKind.value = target.kind;
      u.targetRadius.value = target.radius;
      u.targetE.value = target.eccentricity || 0;
      u.targetMeridian.value = target.centralMeridian || 0;
      u.targetSign.value = target.sign || 1;
      u.viewCenter.value.set(q.x, q.y);
      u.viewSize.value.set(view.w, view.h);
      u.direct.value =
        f.kind === target.kind &&
        f.radius === target.radius &&
        (f.eccentricity || 0) === (target.eccentricity || 0) &&
        (f.centralMeridian || 0) === (target.centralMeridian || 0) &&
        (f.sign || 1) === (target.sign || 1);
      const lon = center.longitude * Math.PI / 180, lat = center.latitude * Math.PI / 180,
        meridian = (f.centralMeridian || 0) * Math.PI / 180,
        uv = imageUV(f, center.longitude, center.latitude);
      u.anchorGeo.value.set(lon,lat);
      u.anchorTrig.value.set(Math.sin(lat),Math.cos(lat),Math.sin(lon-meridian),Math.cos(lon-meridian));
      u.uvCenter.value.set(uv.x, uv.y);
      if (layer.detailSource) {
        samples ??= [0, 0.5, 1].flatMap(x => [0, 0.5, 1].map(y =>
          geographicCoordinate({ x: view.x + x * view.w, y: view.y + y * view.h }, planet)));
        this.updateDetail(layer, samples.map(p => imageUV(f, p.longitude, p.latitude)),
          this.renderer.domElement.width, this.renderer.domElement.height);
      }
    }
  }
  updateGlobe(globe) {
    this.globeCamera = globe.camera;
    const inverse = globe.group.matrixWorld.clone().invert(),
      origin = globe.camera.position.clone().applyMatrix4(inverse),
      lat = (globe.latitude * Math.PI) / 180,
      lon = (globe.longitude * Math.PI) / 180,
      f = globe.planet.flattening,
      e2 = f * (2 - f),
      n = 1 / Math.sqrt(1 - e2 * Math.sin(lat) ** 2),
      anchor = new THREE.Vector3(
        n * Math.cos(lat) * Math.sin(lon),
        n * (1 - f) * Math.sin(lat),
        n * Math.cos(lat) * Math.cos(lon),
      ),
      delta = new THREE.Vector3(
        origin.x - anchor.x,
        origin.y / (1 - f) - anchor.y,
        origin.z - anchor.z,
      );
    let samples;
    const rect = globe.frameRect || this.renderer.domElement.getBoundingClientRect();
    for (const layer of this.layers.values()) {
      if (layer.mapped) {
        const u = layer.mesh.material.uniforms, positions = layer.mesh.geometry.attributes.position;
        const points = layer.reference.geographicMesh, e2 = f * (2 - f);
        if (layer.globeFlattening !== f) {
          for (const [i, [longitude, latitude]] of points.entries()) {
            const lon = longitude * Math.PI / 180e8, lat = latitude * Math.PI / 180e8;
            const n = 1 / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
            positions.setXYZ(i, n * Math.cos(lat) * Math.sin(lon),
              n * (1 - e2) * Math.sin(lat), n * Math.cos(lat) * Math.cos(lon));
          }
          positions.needsUpdate = true;
          layer.globeFlattening = f;
        }
        layer.mesh.matrixAutoUpdate = false;
        layer.mesh.matrix.copy(globe.group.matrixWorld);
        layer.mesh.matrixWorldNeedsUpdate = true;
        u.globe.value = true;
        u.polarRadius.value = 1 - f;
        u.viewer.value.copy(origin);
        if (layer.detailSource) this.updateDetail(layer, meshViewUV(layer.mesh.geometry, i => {
          const geo = points[i], screen = globe.projectSurface({ longitude: geo[0] / 1e8, latitude: geo[1] / 1e8 });
          return screen && { x: screen.x / rect.width * 2 - 1, y: 1 - screen.y / rect.height * 2 };
        }), this.renderer.domElement.width, this.renderer.domElement.height);
        continue;
      }
      const u = layer.mesh.material.uniforms,
        frame = layer.frame,
        meridian = ((frame.centralMeridian || 0) * Math.PI) / 180,
        uv = imageUV(frame, globe.longitude, globe.latitude);
      u.globeMode.value = 1;
      u.flattening.value = globe.planet.flattening;
      u.inverseProjection.value.copy(globe.camera.projectionMatrixInverse);
      u.cameraWorld.value.copy(globe.camera.matrixWorld);
      u.inverseGlobe.value.copy(inverse);
      u.cameraOrigin.value.copy(origin);
      u.globeAnchor.value.copy(anchor);
      u.cameraDelta.value.copy(delta);
      u.anchorGeo.value.set(lon, lat);
      u.anchorTrig.value.set(
        Math.sin(lat),
        Math.cos(lat),
        Math.sin(lon - meridian),
        Math.cos(lon - meridian),
      );
      u.uvCenter.value.set(uv.x, uv.y);
      u.longitudeWrap.value =
        [0, 1].includes(frame.kind) &&
        Math.abs(frame.matrix[1]) + Math.abs(frame.matrix[2]) < 1e-15 &&
        Math.abs(1 / frame.matrix[0]) >=
          (frame.kind === 0 ? 359.99 : 2 * Math.PI * frame.radius * 0.99999);
      if (layer.detailSource) {
        samples ??= [0, 0.5, 1].flatMap(x => [0, 0.5, 1].map(y =>
          globe.pick({ clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y }, rect))).filter(Boolean);
        this.updateDetail(layer, samples.map(p => imageUV(frame, p.longitude, p.latitude)),
          this.renderer.domElement.width, this.renderer.domElement.height);
      }
    }
  }
  render() {
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    // The full-screen shader emits clip coordinates itself. Only geographic
    // meshes use the scene camera's view/projection matrices.
    this.renderer.render(this.scene, this.globeCamera || this.camera);
    this.renderer.autoClear = auto;
  }
  dispose() {
    ++this.token;
    for (const layer of this.layers.values()) this.release(layer);
    this.layers.clear();
    this.details?.clear();
    this.geometry.dispose();
  }
}
