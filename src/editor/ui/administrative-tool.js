import { androidButton } from './android-chrome.js';
import { write } from '../entities/tag-keys.js';
import {
  ADMIN_LEVELS,
  adminLevel,
  isAdministrativePlace,
  isAdministrativeBoundary,
  adminBoundaries,
  administrativeBoundaryIdsForPlace,
  isBoundaryGeometry,
  setAdminRelation,
  syncAdministrativeRelationTags,
  administrativeProblems,
  administrativeFaceIndex,administrativeFaceAt,toggleAdministrativeFace,
} from "../model/administrative-boundaries.js";
import { canvasColor } from "../model/style-theme.js";
import { resolvedStyle } from "../model/style-resolver.js";
import { prepareSegments, nearbySegments } from '../../building/src/prepared-ring.mjs';

export function administrativeProperties(
  host,
  objects,
  { project, edit, beginRelations, beginDrawing, isSetting },
) {
  if (
    !objects.length ||
    !objects.every((f) => isAdministrativePlace(f, project))
  )
    return;
  const section = document.createElement("section");
  section.className = "semantic-properties administrative-properties";
  const heading = document.createElement("div");
  heading.className = "section-heading";
  heading.textContent = "行政关系";
  const row = document.createElement("label");
  row.append("行政级别");
  const level = document.createElement("select");
  level.dataset.adminLevel = "true";
  const values = objects.map((f) => String(adminLevel(f, project)));
  if (!values.every((v) => v === values[0]))
    level.add(new Option("多个值", ""));
  for (const [value, text] of ADMIN_LEVELS) level.add(new Option(text, value));
  level.value = values.every((v) => v === values[0]) ? values[0] : "";
  level.onchange = () => {
    if (level.value)
      edit(
        () =>
          objects.forEach((f) => {
            write(f, { kind: 'properties', key: 'admin_level' }, level.value);
            syncAdministrativeRelationTags(project, f);
          }),
        "设置行政级别",
      );
  };
  row.append(level);
  section.append(heading, row);
  if (objects.length === 1) {
    const f = objects[0],
      actions = document.createElement("div");
    actions.className = "button-row";
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.adminRelations = "true";
    button.textContent = isSetting(f) ? "结束设置" : "设置行政关系";
    button.classList.toggle("active", isSetting(f));
    button.onclick = () => beginRelations(f);
    const draw = document.createElement("button");
    draw.type = "button";
    draw.dataset.drawAdmin = "true";
    draw.textContent = "绘制行政区划";
    draw.onclick = () => beginDrawing(f);
    actions.append(button, draw);
    section.append(actions);
    const members = adminBoundaries(project, f),
      count = document.createElement("div");
    count.className = "admin-relation-count";
    count.textContent = `已关联 ${members.length} 条边界`;
    section.append(count);
    const warnings = administrativeProblems(project, f);
    if (warnings.length) {
      const list = document.createElement("ul");
      list.className = "admin-relation-warning";
      list.setAttribute("role", "status");
      for (const warning of warnings) {
        const item = document.createElement("li");
        item.textContent = warning.message;
        list.append(item);
      }
      section.append(list);
    }
  }
  host.append(section);
}

export function installAdministrativeTool({
  map,
  getProject: liveProject,
  getScale,
  getView,
  getRevision,
  getGeometryRevision = getRevision,
  onCursor = () => {},
  coord,
  edit,
  render,
  setTool,
  select,
  visible,
  editable,
  notify,
}) {
  const mobile = document.documentElement.classList.contains('android-editor');
  let staged = null, touchPick = null;
  const undo = [], redo = [];
  const getProject = () => staged || liveProject();
  const actions = document.createElement('div');
  actions.className = 'android-floating-tools android-admin-actions';
  actions.hidden = true;
  const undoButton = androidButton('androidAdminUndo', '撤回', 'undo', () => step(undo, redo));
  const redoButton = androidButton('androidAdminRedo', '重做', 'redo', () => step(redo, undo));
  function syncHistoryButtons() {
    undoButton.disabled = !undo.length;
    redoButton.disabled = !redo.length;
  }
  function step(from, to) {
    if (!staged || !from.length) return;
    to.push(staged.relations);
    staged.relations = from.pop();
    hoverFace = null;
    facePlan = null;
    syncHistoryButtons();
    render();
  }
  if (mobile) {
    const divider = document.createElement('span');
    divider.className = 'android-tool-divider';
    actions.append(undoButton, redoButton, divider,
      androidButton('androidAdminCancel', '取消', 'close', () => setTool('select')),
      androidButton('androidAdminConfirm', '确认', 'finish', () => {
        const preview = staged, place = preview && getProject().features.find(f => f.id === placeId);
        if (!preview || !place) return;
        const project = liveProject();
        const previous = new Set(adminBoundaries(project, place).map(f => f.id));
        const next = new Set(adminBoundaries(preview, place).map(f => f.id));
        if ([...new Set([...previous, ...next])].some(id => previous.has(id) !== next.has(id)))
          edit(() => {
            for (const item of preview.features)
              if (previous.has(item.id) !== next.has(item.id))
                setAdminRelation(project, place, item, next.has(item.id));
          }, '设置行政关系', { pointOnly: true, administrativeRelationsOnly: true });
        setTool('select');
      }));
    map.parentElement.append(actions);
  }
  function relationEdit(change, label) {
    if (!staged) {
      edit(change, label, { pointOnly: true, administrativeRelationsOnly: true });
      return;
    }
    const previous = [...staged.relations];
    change();
    if (previous.length !== staged.relations.length || previous.some((item, index) => item !== staged.relations[index])) {
      undo.push(previous);
      redo.length = 0;
      syncHistoryButtons();
    }
    render();
  }
  let placeId = null,
    hoverId = null;
  let cache = null;
  let hoverFace=null,facePlan=null;
  let placeCache = null;
  const place = () => {
    const p=getProject();
    if(placeCache?.project!==p || placeCache.id!==placeId || placeCache.features!==p.features)
      placeCache={project:p,id:placeId,features:p.features,value:p.features.find(f=>f.id===placeId)};
    return placeCache.value;
  };
  const setting = () => !!placeId && !!place();
  const stop = () => {
    staged = null;
    undo.length = 0;
    redo.length = 0;
    syncHistoryButtons();
    touchPick = null;
    actions.hidden = true;
    placeId = null;
    hoverId = null;
    hoverFace=null;facePlan=null;
    cache = null;
  };
  const lines = () => {
    const p = getProject(),
      revision = getGeometryRevision();
    const level=adminLevel(place(),p);
    if (cache?.project === p && cache.revision === revision&&cache.level===level) return cache.lines;
    const related = new Set(administrativeBoundaryIdsForPlace(p, place()?.id));
    const items = p.features
      .filter((f) => (isAdministrativeBoundary(f, p) || related.has(f.id)) &&
        isBoundaryGeometry(f) && visible(f))
      .map((f) => ({
        f,
        color: resolvedStyle(p, f).color || '#a47b9f',
        path: f.nodes
          .map((id) => p.nodes[id])
          .filter(Boolean)
          .map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`)
          .join(" "),
      }));
    const segments=prepareSegments(items.flatMap(({f})=>f.nodes.slice(1).flatMap((id,i)=>{
      const a=p.nodes[f.nodes[i]],b=p.nodes[id];return a&&b?[{a,b,f}]:[];
    })));
    cache = { project: p, revision, level, lines: items, segments,
      faces:administrativeFaceIndex(p,place(),items.map(item=>item.f)) };
    return items;
  };
  const hit = (q) => {
    lines();
    let result = null,
      best = 14 / getScale();
    for (const { f,a,b } of nearbySegments(cache.segments,{minX:q.x-best,maxX:q.x+best,minY:q.y-best,maxY:q.y+best})) {
      if (!editable(f)) continue;
        const dx = b.x - a.x,
          dy = b.y - a.y,
          t = Math.max(
            0,
            Math.min(
              1,
              ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1),
            ),
          );
        const d = Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
        if (d < best) {
          best = d;
          result = f;
        }
    }
    return result;
  };
  const relatedIds = () => new Set(adminBoundaries(getProject(), place()).map(f=>f.id));
  const appearance = (id,color,related) => {
    const linked=related.has(id),hover=id===hoverId;
    const faceAdd=facePlan?.add.includes(id),faceRemove=facePlan?.remove.includes(id);
    return {'data-related':String(linked),'data-hover':String(hover),
      stroke:faceRemove?'#f15b65':faceAdd?'#35eb9a':hover?(linked?'#f15b65':'#35eb9a'):linked?'#26ba80':color,
      'stroke-width':String((hover||faceAdd||faceRemove?8:linked?5:3.5)/getScale()),opacity:String(hover||faceAdd||faceRemove?1:linked?.95:.8)};
  };
  const updateHover = (previous) => {
    const overlay=map.querySelector('[data-administrative-edit]');
    if(!overlay){render();return;}
    if(cache.domOverlay!==overlay){cache.domOverlay=overlay;cache.domEdges=new Map([...overlay.querySelectorAll('[data-admin-edge]')].map(e=>[e.dataset.adminEdge,e]));cache.byId=new Map(cache.lines.map(item=>[item.f.id,item]));}
    const related=relatedIds();
    for(const id of new Set([previous,hoverId])){
      const node=cache.domEdges.get(id),item=cache.byId.get(id);if(!node||!item)continue;
      for(const [key,value]of Object.entries(appearance(id,item.color,related)))node.setAttribute(key,value);
    }
  };
  map.addEventListener("editor-tool-change", (e) => {
    if (e.detail.tool !== "administrative") stop();
  });
  map.addEventListener(
    "pointermove",
    (e) => {
      if (!setting()) return;
      // Let actual viewport drags use the shared pan handler, but do not run
      // the ordinary endpoint/smart-road hover resolver for relation picking.
      if(e.buttons)return;
      e.stopImmediatePropagation();
      const q=coord(e);onCursor(q);
      const next = hit(q)?.id || null;
      const face=next?null:administrativeFaceAt(getProject(),place(),q,cache.faces);
      const faceKey=f=>f?f.walk.map(h=>h.edge.id).join(','):'';
      if(faceKey(face)!==faceKey(hoverFace)){
        hoverId=next;hoverFace=face;facePlan=face?toggleAdministrativeFace(getProject(),place(),face,{preview:true}):null;
        render();return;
      }
      if (next !== hoverId) {
        const previous=hoverId;
        hoverId = next;
        updateHover(previous);
      }
    },
    true,
  );
  function pickRelation(event) {
    const q = coord(event);
    const boundary = hit(q);
    const feature = place();
    if (!boundary) {
      const project = getProject();
      const face = administrativeFaceAt(project, feature, q, cache.faces);
      if (!face) return;
      const plan = toggleAdministrativeFace(project, feature, face, { preview: true });
      const byId = new Map(project.features.map(item => [item.id, item]));
      if ([...plan.add, ...plan.remove].some(id => !editable(byId.get(id)))) {
        notify('所选面包含已锁定的行政边界');
        return;
      }
      relationEdit(() => toggleAdministrativeFace(getProject(), feature, face),
        face.related ? '删除行政区域' : '增加行政区域');
      return;
    }
    const related = relatedIds().has(boundary.id);
    relationEdit(() => setAdminRelation(getProject(), feature, boundary, !related),
      related ? '取消行政关系' : '设置行政关系');
  }
  map.addEventListener('pointerdown', e => {
    if (!setting() || e.button !== 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mobile) touchPick = { id: e.pointerId, x: e.clientX, y: e.clientY };
    else pickRelation(e);
  }, true);
  map.addEventListener('pointerup', e => {
    if (!setting() || e.button !== 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!mobile || touchPick?.id !== e.pointerId) return;
    const press = touchPick;
    touchPick = null;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 9) pickRelation(e);
  }, true);
  map.addEventListener('pointercancel', e => {
    if (touchPick?.id === e.pointerId) touchPick = null;
  }, true);
  map.addEventListener(
    "click",
    (e) => {
      if (setting()) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  map.addEventListener(
    "dblclick",
    (e) => {
      if (setting()) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  return {
    refreshRelations(){
      const overlay=map.querySelector('[data-administrative-edit]');
      if(!overlay)return false;
      lines();const related=relatedIds(),byId=new Map(cache.lines.map(item=>[item.f.id,item]));
      if(hoverFace){hoverFace=administrativeFaceAt(getProject(),place(),hoverFace.query,cache.faces);facePlan=hoverFace?toggleAdministrativeFace(getProject(),place(),hoverFace,{preview:true}):null;}
      const faceNode=overlay.querySelector('[data-admin-face]');
      if(faceNode&&hoverFace)faceNode.setAttribute('fill',hoverFace.related?'#f15b65':'#35eb9a');
      for(const node of overlay.querySelectorAll('[data-admin-edge]')){
        const id=node.dataset.adminEdge,item=byId.get(id);if(!item)continue;
        for(const[key,value]of Object.entries(appearance(id,item.color,related)))
          if(node.getAttribute(key)!==value)node.setAttribute(key,value);
      }
      return true;
    },
    isSetting: (f) => setting() && (!f || f.id === placeId),
    begin(f) {
      if (setting() && f.id === placeId) {
        stop();
        setTool("select");
        return;
      }
      if (!isAdministrativePlace(f, getProject()) || !editable(f))
        return notify("请选择可编辑的地名");
      setTool("administrative");
      select([f.id]);
      placeId = f.id;
      if (mobile) {
        const project = liveProject();
        staged = { ...project, relations: [...project.relations], styles: structuredClone(project.styles),
          extensions: { ...project.extensions, display: structuredClone(project.extensions.display) } };
        syncHistoryButtons();
        actions.hidden = false;
      }
      hoverId = null;
      hoverFace=null;facePlan=null;
      render();
    },
    overlay() {
      if (!setting()) return "";
      const p = getProject(),
        s = getScale(),
        v = getView(),
        related = relatedIds();
      let out = `<g data-administrative-edit="${placeId}" pointer-events="none"><rect x="${v.x}" y="${v.y}" width="${v.w}" height="${v.h}" fill="${canvasColor(p)}" opacity=".78"/>`;
      if(hoverFace){
        const d=hoverFace.rings.map(r=>r.map((q,i)=>`${i?'L':'M'}${q.x},${q.y}`).join(' ')+' Z').join(' ');
        out+=`<path data-admin-face="true" d="${d}" fill="${hoverFace.related?'#f15b65':'#35eb9a'}" fill-opacity=".2" fill-rule="evenodd"/>`;
      }
      for (const { f, path, color } of lines()) {
        const attributes=Object.entries(appearance(f.id,color,related)).map(([key,value])=>`${key}="${value}"`).join(' ');
        out += `<path data-admin-edge="${f.id}" ${attributes} d="${path}" fill="none" stroke-linejoin="round"/>`;
      }
      const q = p.nodes[place().nodes[0]];
      if (q)
        out += `<circle cx="${q.x}" cy="${q.y}" r="${6 / s}" fill="#26ba80" stroke="#ffffff" stroke-width="${2 / s}"/>`;
      return out + "</g>";
    },
  };
}
