const choices = new WeakMap();
const MEMORY_KEY = 'ofmp.inspector-tab.v1';
let manualTab;
function rememberedTab() {
  if (manualTab === undefined) {
    try {
      manualTab = globalThis.localStorage?.getItem(MEMORY_KEY) || null;
    } catch {
      manualTab = null;
    }
  }
  return manualTab;
}
function rememberTab(key) {
  if (!['road', 'properties', 'transform', 'layer'].includes(key)) return;
  manualTab = key;
  try {
    globalThis.localStorage?.setItem(MEMORY_KEY, key);
  } catch {}
}
let canvasPanel;
export function parkCanvasControls() {
  canvasPanel ||= document.querySelector('.document-settings');
  if (!canvasPanel) return;
  canvasPanel.hidden = true;
  document.querySelector('.inspector').append(canvasPanel);
}

// Move existing controls, retaining their listeners and focus behavior.
export function propertyTabs(container, preferred = 'road', identity = '', navigation = {}) {
  const previous = choices.get(container);
  const context = (value) => {
    if (typeof value !== 'string') return '';
    if (value.startsWith('engineering:')) return 'engineering';
    if (value.startsWith('sketch:')) return 'sketch';
    if (value.startsWith('railway:')) return 'railway';
    if (value.startsWith('tools:')) return 'tools';
    if (value.startsWith('reference:')) return 'reference';
    if (value.startsWith('drawing:')) return 'drawing';
    if (value.startsWith('part:')) return 'part';
    if (value.startsWith('fill:')) return 'fill';
    if (value.startsWith('junction:')) return 'junction';
    if (value.startsWith('interchange:')) return 'interchange';
    if (value.startsWith('side-range:')) return 'side-range';
    return 'object';
  };
  const sameContext = previous && context(previous.identity) === context(identity);
  // Keep the last page while inspecting another object in the same context.
  // A context transition is intentional: entering engineering or starting a
  // road draw must land on the page that exposes that workflow.
  const remembered = sameContext && previous.tab !== 'attributes' ? previous.tab : null;
  const objectContext = ['object', 'part', 'reference'].includes(context(identity));
  let selected = (objectContext && rememberedTab()) || remembered || preferred;
  if (navigation.force) selected = preferred;
  // A new road-drawing session is a deliberate navigation action.  Do not
  // carry a previously selected object page into the road controls, but
  // keep the user's page after ordinary redraws of the same session.
  if (identity.startsWith('drawing:') && preferred === 'road' && previous?.identity !== identity) selected = 'road';
  const groups = new Map();
  for (const child of [...container.children]) {
    let key = 'properties';
    if (child.matches('.layer-properties')) key = 'layer';
    else if (child.matches('.reference-transform-panel')) key = 'transform';
    else if (child.matches('.object-transform-panel')) key = 'transform';
    else if (child.matches('.smart-road-controls, .road-property-controls')) key = 'road';
    else if (child.dataset.panel || child.matches('.smart-editor')) key = child.dataset.panel || 'junction';
    else if (child.matches('.semantic-properties')) key = child.dataset.inspectorGroup==='road'?'road':'properties';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(child);
  }
  if (navigation.showTransform === false) groups.delete('transform');
  if (navigation.showLayer === false) groups.delete('layer');
  const fixed = ['properties', ...(navigation.showTransform === false ? [] : ['transform']),
    ...(navigation.showLayer === false ? [] : ['layer'])];
  for (const key of fixed) {
    if (!groups.has(key) || (navigation.hasSelection === false && key !== 'layer')) groups.set(key, []);
  }
  const names = {
    road: '道路',
    properties: '对象',
    engineering: '工程',
    sketch: '手绘',
    railway: navigation.railwayTitle || '铁路',
    transform: '变换',
    junction: '路口',
    interchange: '立交',
    layer: '图层',
    fill: '填充',
    tools: '工具',
  };
  const nav = document.createElement('div');
  nav.className = 'property-tabs';
  nav.setAttribute('role', 'tablist');
  const panes = new Map();
  container.replaceChildren(nav);
  const activate = (key, manual = false) => {
    if (manual) rememberTab(key);
    choices.set(container, { identity, tab: key });
    for (const [id, pane] of panes) pane.hidden = id !== key;
    for (const button of nav.children) {
      button.classList.toggle('active', button.dataset.tab === key);
      button.setAttribute('aria-selected', String(button.dataset.tab === key));
    }
    navigation.onActivate?.(key, manual);
  };
  // Keep the inspector navigation stable across object types.  Workflow-only
  // pages and common pages always have the same visual order.
  const order = ['road', 'properties', 'transform', 'engineering', 'sketch', 'railway', 'fill', 'junction', 'interchange', 'tools', 'layer'];
  for (const key of order.filter((key) => groups.has(key))) {
    const children = groups.get(key);
    const pane = document.createElement('section');
    pane.className = 'property-tab-pane';
    pane.dataset.tab = key;
    pane.setAttribute('role', 'tabpanel');
    if (!children.length && key !== 'layer') {
      pane.classList.add('inspector-empty-pane');
      const hint = document.createElement('p');
      hint.className = 'inspector-empty-hint';
      hint.textContent = navigation.hasSelection === false || navigation.hasSelection === undefined
        ? '选择对象以开始' : '此对象没有可设置的选项';
      pane.append(hint);
    } else if(['road','properties'].includes(key)){
      const card=(name,nodes)=>{if(!nodes.length)return;const box=document.createElement('details');box.className='property-section inspector-card';box.open=true;const title=document.createElement('summary');title.textContent=name;box.append(title,...nodes);pane.append(box);};
      if(key==='properties'){
        card('对象',children.filter(c=>!c.matches('.semantic-properties, .object-line-controls')));
        const attrs=children.filter(c=>c.matches('.semantic-properties'));for(const c of attrs)c.querySelector('.section-heading')?.remove();card('属性',attrs);
        pane.append(...children.filter(c=>c.matches('.object-line-controls')));
      }else{
        const controls=children.filter(c=>!c.matches('.semantic-properties')),sides=[];
        for(const c of controls){sides.push(...c.querySelectorAll('.side-range-controls'));pane.append(c);}
        const attrs=children.filter(c=>c.matches('.semantic-properties'));for(const c of attrs)c.querySelector('.section-heading')?.remove();for(const c of controls)attrs.unshift(...c.querySelectorAll('.road-attribute-controls'));card('属性',attrs);pane.append(...sides);
      }
    }else pane.append(...children);
    panes.set(key, pane);
    container.append(pane);
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tab = key;
    button.textContent = names[key];
    button.setAttribute('role', 'tab');
    button.onclick = () => activate(key, true);
    nav.append(button);
  }
  activate(groups.has(selected) ? selected : groups.has(preferred) ? preferred : groups.keys().next().value);
}
