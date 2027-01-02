import { androidButton } from './android-chrome.js';
import { locale } from './i18n.js';
import { friendlyError } from '../plugins/runtime.js';

const L = (zh, en) => (locale() === 'en' ? en : zh);
const AGREEMENT_TITLE = 'OFMP 插件市场协议';
const AGREEMENT_PARAGRAPHS = [
  '1.当您安装、启用、加载插件，或点击同意、实际使用插件功能时，即视为您同意本协议。',
  '2.OFMP 插件框架及官方插件不会设计恶意损害用户财产或信息的逻辑；框架会在安装/启用时提示插件声明的权限与能力。第三方插件的安全性、功能与行为需用户自行确认。',
  '3.本协议仅规范插件框架的加载、运行接口和责任边界，不替代具体插件的使用协议。插件具体功能、联网行为、数据处理和联机方式，请以插件自身说明为准，由用户自行确认。',
  '4.第三方插件通常由开发者发布在 GitHub 等平台，OFMP 不托管、不审核、不背书。用户安装前应自行查看来源、权限声明、许可证和仓库信息。',
  '5.插件框架及插件功能可能为测试性质，按现状提供。非官方第三方插件造成的任何损失，OFMP 不承担责任；官方插件造成的问题，OFMP 尽合理努力协助恢复，但不承诺无限责任。',
  '6.使用插件前请自行备份本地 .ofmp 项目文件。禁止利用插件框架 API 恶意破坏文件、窃取信息、绕过权限或攻击网络，违者框架可限制加载或禁用。',
  '7.协议更新将在软件内公示，继续使用视为接受；停用或卸载插件即终止对应使用关系。',
  '8.本协议目前没有完善的内容由 OFMP 创作者自行解释，若有争议请联系创作者或在 GitHub 提交 issue。',
  '9.本协议最终解释权归 OFMP 创作者所有。',
  '协议更新日期：2027-01-01',

];
let activeMarket = null;

function versionParts(value) {
  const text = String(value ?? '').trim();
  const core = text.split(/[-+]/)[0];
  if (!/^\d+(\.\d+)*$/.test(core)) return null;
  return core.split('.').map(part => Number(part));
}

function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  if (!a || !b) return 0;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function makeButton(text, className, onClick, options = {}) {
  const button = node('button', className, text);
  button.type = 'button';
  if (options.title) button.title = options.title;
  if (options.disabled) button.disabled = true;
  button.onclick = () => {
    if (!button.disabled) void onClick();
  };
  return button;
}

function statusFor(plugin) {
  if (!plugin.valid) return { text: L('不可用', 'Unavailable'), name: 'invalid' };
  if (plugin.loadError) return { text: L('加载失败', 'Load failed'), name: 'failed' };
  if (plugin.loading) return { text: L('加载中…', 'Loading…'), name: 'loading' };
  if (!plugin.enabled) return { text: L('已禁用', 'Disabled'), name: 'disabled' };
  if (plugin.active) return { text: L('可运行', 'Runnable'), name: 'enabled' };
  return { text: L('已启用', 'Enabled'), name: 'enabled' };
}

export function showPluginMarket(runtime) {
  if (activeMarket?.panel?.isConnected) {
    activeMarket.focus?.();
    return activeMarket.panel;
  }

  const emptySnapshot = {
    root: null,
    localPluginDir: null,
    directoryError: null,
    initError: null,
    bridgeAvailable: false,
    plugins: [],
  };
  const snapshot = () => {
    try {
      return runtime?.snapshot?.() || emptySnapshot;
    } catch (error) {
      console.error('Could not read plugin state', error);
      return { ...emptySnapshot, initError: friendlyError(error) };
    }
  };
  const state = {
    view: 'local',
    data: snapshot(),
    busy: new Set(),
    localError: null,
    localNotice: null,
    store: { loading: false, loaded: false, data: null, error: null, sourceDraft: '' },
    installing: null,
    storeError: null,
    storeNotice: null,
    agreement: { loading: true, snapshot: null, error: null, viewing: false, accepting: false, saveError: null },
  };

  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const layer = node('div', 'plugin-market-layer');

  const panel = document.createElement('section');
  panel.id = 'pluginMarketPanel';
  panel.className = 'plugin-market-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'pluginMarketTitle');
  panel.tabIndex = -1;
  panel.dataset.noTranslate = '';

  const header = node('div', 'dialog-heading');
  const heading = node('h2', '', L('插件市场', 'Plugin market'));
  heading.id = 'pluginMarketTitle';
  const headerActions = node('div', 'pm-header-actions');
  const termsButton = makeButton(L('插件市场协议', 'Plugin market agreement'), 'pm-button pm-agreement-button', () => openAgreement());
  const closeButton = androidButton('pluginMarketClose', L('关闭', 'Close'), 'close', () => closeMarket());
  closeButton.classList.add('dialog-close');
  headerActions.append(termsButton, closeButton);
  header.append(heading, headerActions);

  const body = node('div', 'plugin-market-body');
  const tabs = node('div', 'plugin-market-tabs');
  tabs.setAttribute('role', 'tablist');
  const localTab = makeButton('', 'pm-tab', () => setView('local'));
  localTab.setAttribute('role', 'tab');
  localTab.dataset.tab = 'local';
  const storeTab = makeButton('', 'pm-tab', () => setView('store'));
  storeTab.setAttribute('role', 'tab');
  storeTab.dataset.tab = 'store';
  tabs.append(localTab, storeTab);

  const localPanel = node('section', 'pm-panel');
  localPanel.dataset.panel = 'local';
  localPanel.setAttribute('role', 'tabpanel');
  const storePanel = node('section', 'pm-panel');
  storePanel.dataset.panel = 'store';
  storePanel.setAttribute('role', 'tabpanel');
  storePanel.hidden = true;
  body.append(tabs, localPanel, storePanel);
  const updateBanner = node('div', 'pm-update-banner');
  updateBanner.hidden = true;
  const agreementOverlay = node('div', 'pm-agreement-overlay');
  agreementOverlay.hidden = true;
  panel.append(header, updateBanner, body, agreementOverlay);
  layer.append(panel);
  document.body.append(layer);

  activeMarket = { panel, focus: () => panel.focus({ preventScroll: true }) };
  let unsubscribe = null;
  let closing = false;

  function cleanup() {
    unsubscribe?.();
    unsubscribe = null;
    document.removeEventListener('ofmp:localechange', onLocale);
    document.removeEventListener('keydown', onKeyDown, true);
  }

  function closeMarket() {
    if (closing) return;
    closing = true;
    cleanup();
    if (activeMarket?.panel === panel) activeMarket = null;
    layer.classList.remove('open');
    layer.inert = true;
    if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    const remove = () => layer.remove();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) remove();
    else setTimeout(remove, 230);
  }

  function agreementAccepted() {
    const snapshot = state.agreement.snapshot;
    return Boolean(snapshot && Number.isFinite(snapshot.version) && Number.isFinite(snapshot.acceptedVersion) &&
      snapshot.acceptedVersion >= snapshot.version);
  }

  function agreementVisible() {
    return !agreementAccepted() || Boolean(state.agreement.viewing);
  }

  function focusAgreementCard() {
    const card = agreementOverlay.querySelector('.pm-agreement-card');
    if (card) card.focus({ preventScroll: true });
  }

  function openAgreement() {
    if (!agreementAccepted()) return;
    state.agreement.viewing = true;
    render();
    focusAgreementCard();
  }

  function closeAgreementView() {
    state.agreement.viewing = false;
    render();
    termsButton.focus({ preventScroll: true });
  }

  async function loadAgreement() {
    if (state.agreement.loading && state.agreement.snapshot) return;
    state.agreement.loading = true;
    state.agreement.error = null;
    render();
    try {
      if (typeof runtime?.agreementGet !== 'function') {
        throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      }
      const result = await runtime.agreementGet();
      if (!layer.isConnected || closing) return;
      if (!result || typeof result !== 'object') {
        throw new Error(L('无法读取插件市场协议状态', 'Could not read the plugin market agreement state'));
      }
      state.agreement.snapshot = result;
    } catch (error) {
      if (layer.isConnected && !closing) state.agreement.error = errorText(error);
    } finally {
      state.agreement.loading = false;
      if (layer.isConnected && !closing) {
        render();
        if (!agreementAccepted()) focusAgreementCard();
        else if (agreementVisible()) focusAgreementCard();
        if (agreementAccepted() && !state.store.loaded && !state.store.loading) void loadStore();
      }
    }
  }

  async function acceptAgreement() {
    if (state.agreement.accepting) return;
    state.agreement.accepting = true;
    state.agreement.saveError = null;
    render();
    try {
      if (typeof runtime?.agreementAccept !== 'function') {
        throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      }
      const snapshot = await runtime.agreementAccept();
      if (!snapshot || typeof snapshot !== 'object') {
        throw new Error(L('无法保存插件市场协议状态', 'Could not save the plugin market agreement state'));
      }
      state.agreement.snapshot = snapshot;
      state.agreement.viewing = false;
      state.agreement.error = null;
      if (!layer.isConnected || closing) return;
      render();
      termsButton.focus({ preventScroll: true });
      if (!state.store.loaded && !state.store.loading) void loadStore();
    } catch (error) {
      state.agreement.saveError = errorText(error);
    } finally {
      state.agreement.accepting = false;
      if (layer.isConnected && !closing) {
        render();
        if (!agreementAccepted()) focusAgreementCard();
      }
    }
  }

  function onKeyDown(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (event.key === 'Escape') {
      if (event.defaultPrevented || target?.closest('dialog[open], .popup-menu')) return;
      event.preventDefault();
      event.stopPropagation();
      if (agreementVisible()) {
        if (agreementAccepted() && state.agreement.viewing) closeAgreementView();
        else closeMarket();
      } else {
        closeMarket();
      }
      return;
    }
    if (event.key !== 'Tab' || target?.closest('dialog[open], .popup-menu')) return;
    const overlayVisible = agreementVisible();
    const scope = overlayVisible ? agreementOverlay : panel;
    const focusables = [...scope.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
    )].filter(element => element.getClientRects().length > 0);
    if (!focusables.length) {
      event.preventDefault();
      if (overlayVisible) focusAgreementCard();
      else panel.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!scope.contains(active) || !focusables.includes(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function availableUpdates() {
    const entries = Array.isArray(state.store.data?.catalog?.plugins) ? state.store.data.catalog.plugins : [];
    const plugins = Array.isArray(state.data.plugins) ? state.data.plugins : [];
    const updates = [];
    for (const plugin of plugins) {
      if (!plugin.valid) continue;
      const entry = entries.find(item => item.id === plugin.id);
      if (!entry || !entry.installable) continue;
      if (compareVersions(entry.version, plugin.version) > 0) updates.push({ plugin, entry });
    }
    return updates;
  }

  function updateTabs(updates) {
    heading.textContent = L('插件市场', 'Plugin market');
    closeButton.setAttribute('aria-label', L('关闭', 'Close'));
    termsButton.textContent = L('插件市场协议', 'Plugin market agreement');
    localTab.textContent = L('本地插件', 'Local plugins') + ' (' + (state.data.plugins?.length || 0) + ')';
    storeTab.replaceChildren(document.createTextNode(L('插件商店', 'Plugin store')));
    if (updates.length) {
      const count = node('span', 'pm-tab-count', String(updates.length));
      count.setAttribute('aria-label', L(updates.length + ' 个更新', updates.length + ' updates'));
      storeTab.append(count);
    }
    for (const [tab, id] of [[localTab, 'local'], [storeTab, 'store']]) {
      const selected = state.view === id;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
    }
    localPanel.hidden = state.view !== 'local';
    storePanel.hidden = state.view !== 'store';
  }

  function renderUpdateBanner(updates) {
    if (!updates.length) {
      updateBanner.hidden = true;
      updateBanner.replaceChildren();
      return;
    }
    updateBanner.hidden = false;
    const first = updates[0];
    const text = updates.length === 1
      ? L(
        (first.plugin.name || first.plugin.id) + ' 可更新：v' + first.plugin.version + ' → v' + first.entry.version + '。',
        (first.plugin.name || first.plugin.id) + ' can be updated: v' + first.plugin.version + ' → v' + first.entry.version + '.',
      )
      : L(
        updates.length + ' 个插件可更新（包括 ' + (first.plugin.name || first.plugin.id) + '）。',
        updates.length + ' plugins can be updated (including ' + (first.plugin.name || first.plugin.id) + ').',
      );
    updateBanner.replaceChildren(
      node('span', 'pm-update-text', text),
      makeButton(L('查看更新', 'View updates'), 'pm-button primary', () => setView('store')),
    );
    updateBanner.title = updates
      .map(({ plugin, entry }) => (plugin.name || plugin.id) + ' v' + plugin.version + ' → v' + entry.version)
      .join('\n');
  }

  function renderAgreement() {
    const visible = agreementVisible();
    const hadFocus = visible && agreementOverlay.contains(document.activeElement);
    agreementOverlay.hidden = !visible;
    header.inert = visible;
    body.inert = visible;
    updateBanner.inert = visible;
    agreementOverlay.replaceChildren();
    if (!visible) {
      agreementOverlay.removeAttribute('role');
      agreementOverlay.removeAttribute('aria-modal');
      agreementOverlay.removeAttribute('aria-labelledby');
      agreementOverlay.removeAttribute('aria-describedby');
      return;
    }
    const accepted = agreementAccepted();
    agreementOverlay.setAttribute('role', accepted ? 'dialog' : 'alertdialog');
    agreementOverlay.setAttribute('aria-modal', 'true');
    agreementOverlay.setAttribute('aria-labelledby', 'pmAgreementTitle');
    agreementOverlay.setAttribute('aria-describedby', 'pmAgreementText');

    const card = node('div', 'pm-agreement-card');
    card.tabIndex = -1;
    const title = node('h3', 'pm-agreement-title', AGREEMENT_TITLE);
    title.id = 'pmAgreementTitle';
    const text = node('div', 'pm-agreement-text');
    text.id = 'pmAgreementText';
    for (const paragraph of AGREEMENT_PARAGRAPHS) text.append(node('p', '', paragraph));
    card.append(title, text);

    const loading = state.agreement.loading && !state.agreement.snapshot;
    const loadError = state.agreement.error && !state.agreement.snapshot;
    if (loading) {
      card.append(node('p', 'pm-hint', L('正在加载协议状态…', 'Loading agreement status…')));
    } else if (loadError) {
      card.append(node('p', 'pm-error', state.agreement.error));
    } else if (!accepted) {
      card.append(node('p', 'pm-hint', L(
        '请阅读并同意以上协议后继续使用插件市场。',
        'Read and accept the agreement to continue using the plugin market.',
      )));
      if (state.agreement.saveError) card.append(node('p', 'pm-error', state.agreement.saveError));
    }

    const footer = node('div', 'pm-agreement-actions');
    if (loading) {
      // No actions while the persisted agreement state is loading.
    } else if (loadError) {
      footer.append(
        makeButton(L('重试', 'Retry'), 'pm-button primary', () => void loadAgreement()),
        makeButton(L('关闭', 'Close'), 'pm-button', () => closeMarket()),
      );
    } else if (!accepted) {
      footer.append(
        makeButton(L('暂不使用', 'Not now'), 'pm-button', () => closeMarket(), { disabled: state.agreement.accepting }),
        makeButton(
          state.agreement.accepting ? L('同意中…', 'Accepting…') : L('同意并继续', 'Agree and continue'),
          'pm-button primary',
          () => void acceptAgreement(),
          { disabled: state.agreement.accepting },
        ),
      );
    } else {
      footer.append(makeButton(L('关闭', 'Close'), 'pm-button primary', () => closeAgreementView()));
    }
    if (footer.childNodes.length) card.append(footer);
    agreementOverlay.append(card);
    if (hadFocus) card.focus({ preventScroll: true });
  }

  function render() {
    if (!layer.isConnected || closing) return;
    const updates = availableUpdates();
    updateTabs(updates);
    renderUpdateBanner(updates);
    renderAgreement();
    if (state.view === 'local') renderLocal();
    else renderStore();
  }

  function setView(view) {
    if (state.view === view) return;
    if (view === 'store' && !agreementAccepted()) return;
    state.view = view;
    state.localError = null;
    state.localNotice = null;
    state.storeError = null;
    state.storeNotice = null;
    render();
    if (view === 'store' && !state.store.loaded && !state.store.loading) void loadStore();
  }

  function errorText(error) {
    return friendlyError(error);
  }

  // ---- Local plugins -----------------------------------------------------

  async function rescan() {
    if (state.busy.has('scan')) return;
    state.busy.add('scan');
    state.localError = null;
    state.localNotice = null;
    render();
    try {
      if (!runtime?.scan) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      state.data = await runtime.scan();
      state.localNotice = L('已重新扫描 Local-plugin', 'Rescanned Local-plugin');
    } catch (error) {
      state.localError = errorText(error);
    } finally {
      state.busy.delete('scan');
      render();
    }
  }

  async function openFolder() {
    if (state.busy.has('folder')) return;
    state.busy.add('folder');
    state.localError = null;
    state.localNotice = null;
    render();
    try {
      if (!runtime?.openFolder) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      await runtime.openFolder();
      state.localNotice = L('已打开 Local-plugin 文件夹', 'Opened the Local-plugin folder');
    } catch (error) {
      state.localError = errorText(error);
    } finally {
      state.busy.delete('folder');
      render();
    }
  }

  async function setEnabled(plugin, enabled) {
    const key = 'toggle:' + plugin.id;
    if (state.busy.has(key)) return;
    state.busy.add(key);
    state.localError = null;
    state.localNotice = null;
    render();
    try {
      if (!runtime?.setEnabled) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      state.data = await runtime.setEnabled(plugin.id, enabled);
      state.localNotice = enabled
        ? L('已启用：', 'Enabled: ') + plugin.name
        : L('已禁用：', 'Disabled: ') + plugin.name;
    } catch (error) {
      state.localError = errorText(error);
    } finally {
      state.busy.delete(key);
      render();
    }
  }

  async function runCommand(plugin, command) {
    state.localError = null;
    state.localNotice = null;
    let ok = false;
    try {
      ok = await runtime.runPluginCommand(plugin.id, command.id);
    } catch (error) {
      state.localError = errorText(error);
    }
    if (ok) state.localNotice = L('已运行命令：', 'Ran command: ') + command.title;
    else if (!state.localError) state.localError = L('命令执行失败：', 'Command failed: ') + command.title;
    render();
  }

  function pluginCard(plugin) {
    const status = statusFor(plugin);
    const update = availableUpdates().find(item => item.plugin.id === plugin.id) || null;
    const card = node('article', 'pm-card pm-card-' + status.name + (update ? ' pm-card-update' : ''));
    card.dataset.pluginId = plugin.id;
    const top = node('div', 'pm-card-top');
    const title = node('div', 'pm-card-title');
    const name = node('strong', 'pm-name', plugin.name || plugin.id);
    title.append(name);
    if (plugin.version) title.append(node('span', 'pm-version', 'v' + plugin.version));
    title.append(node('span', 'pm-badge pm-badge-' + status.name, status.text));
    if (update) {
      const badge = node('span', 'pm-badge pm-badge-update', L('可更新 v', 'Update v') + update.entry.version);
      badge.title = L('插件商店版本 v', 'Store version v') + update.entry.version;
      title.append(badge);
    }
    top.append(title);

    const busy = state.busy.has('toggle:' + plugin.id);
    const toggleLabel = node('label', 'pm-toggle');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = Boolean(plugin.enabled);
    toggle.disabled = !plugin.valid || busy || !state.data.bridgeAvailable;
    toggle.setAttribute('aria-label', L('启用 ', 'Enable ') + (plugin.name || plugin.id));
    toggle.onchange = () => void setEnabled(plugin, toggle.checked);
    toggleLabel.append(toggle, node('span', '', L('启用', 'Enable')));
    top.append(toggleLabel);
    card.append(top);

    const metaParts = ['id: ' + plugin.id, L('目录', 'Folder') + ': ' + plugin.dirName];
    if (plugin.author) metaParts.push(plugin.author);
    if (plugin.apiVersion) metaParts.push('API v' + plugin.apiVersion);
    card.append(node('div', 'pm-meta', metaParts.join(' · ')));

    if (plugin.description) card.append(node('p', 'pm-desc', plugin.description));
    if (plugin.error) card.append(node('p', 'pm-error', plugin.error));
    if (plugin.loadError) card.append(node('p', 'pm-error', L('加载失败：', 'Load failed: ') + plugin.loadError));

    if (plugin.valid && plugin.enabled && plugin.active) {
      const commandBox = node('div', 'pm-commands');
      if (plugin.commands?.length) {
        commandBox.append(node('span', 'pm-commands-label', L('插件命令', 'Commands')));
        for (const command of plugin.commands) {
          commandBox.append(makeButton(command.title, 'pm-command', () => runCommand(plugin, command), {
            title: command.description || command.title,
          }));
        }
      } else {
        commandBox.append(node('span', 'pm-hint', L('该插件未注册命令', 'This plugin registers no commands')));
      }
      card.append(commandBox);
    }
    return card;
  }

  function renderLocal() {
    localPanel.replaceChildren();
    const data = state.data;
    const toolbar = node('div', 'pm-toolbar');
    toolbar.append(
      makeButton(L('重新扫描', 'Rescan'), 'pm-button primary', rescan, {
        disabled: state.busy.has('scan') || !data.bridgeAvailable,
        title: L('重新读取 Local-plugin 中的插件', 'Read plugins in Local-plugin again'),
      }),
      makeButton(L('打开 Local-plugin 文件夹', 'Open Local-plugin folder'), 'pm-button', openFolder, {
        disabled: state.busy.has('folder') || !data.bridgeAvailable,
        title: data.localPluginDir || '',
      }),
    );
    localPanel.append(toolbar);

    const location = node('div', 'pm-location');
    location.append(node('span', 'pm-location-label', L('自动扫描目录', 'Scanned folder')));
    const pathText = data.localPluginDir || (data.bridgeAvailable ? L('尚未扫描', 'Not scanned yet') : L('不可用（仅桌面版）', 'Unavailable (desktop app only)'));
    location.append(node('code', 'pm-path', pathText));
    localPanel.append(location);

    if (data.initError) localPanel.append(node('p', 'pm-error', data.initError));
    if (data.directoryError) localPanel.append(node('p', 'pm-error', data.directoryError));
    if (state.localError) localPanel.append(node('p', 'pm-error', state.localError));
    if (state.localNotice) localPanel.append(node('p', 'pm-notice', state.localNotice));

    const plugins = Array.isArray(data.plugins) ? data.plugins : [];
    if (!data.bridgeAvailable) {
      localPanel.append(node('p', 'pm-empty', runtime
        ? L('插件宿主不可用。请在 OFMP 桌面程序中打开插件市场。', 'The plugin host is unavailable. Open the plugin market in the OFMP desktop app.')
        : L('插件运行时未初始化。', 'The plugin runtime is not initialized.')));
    } else if (!data.root && !data.initError) {
      localPanel.append(node('p', 'pm-empty', L('正在扫描 Local-plugin…', 'Scanning Local-plugin…')));
    } else if (plugins.length === 0) {
      localPanel.append(node('p', 'pm-empty', L(
        'Local-plugin 中还没有插件。将插件文件夹放入上面的目录后点击“重新扫描”，或到“插件商店”安装示例插件。',
        'Local-plugin has no plugins yet. Put a plugin folder in the directory above and click “Rescan”, or install a sample plugin from the plugin store.',
      )));
    } else {
      const list = node('div', 'pm-cards');
      for (const plugin of plugins) list.append(pluginCard(plugin));
      localPanel.append(list);
    }
  }

  // ---- Plugin store ------------------------------------------------------

  function applyStoreResult(result) {
    state.store.data = result || null;
    state.store.error = result?.error || null;
    state.store.sourceDraft = typeof result?.source === 'string' ? result.source : '';
    state.store.loaded = true;
  }

  async function loadStore() {
    if (state.store.loading) return;
    state.store.loading = true;
    state.store.error = null;
    state.storeNotice = null;
    state.storeError = null;
    render();
    try {
      if (!runtime?.store) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      applyStoreResult(await runtime.store());
    } catch (error) {
      state.store.error = friendlyError(error);
      state.store.loaded = true;
    } finally {
      state.store.loading = false;
      render();
    }
  }

  async function saveStoreSource(url) {
    if (state.store.loading) return;
    state.store.loading = true;
    state.storeError = null;
    state.storeNotice = null;
    render();
    try {
      if (!runtime?.setStoreSource) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      applyStoreResult(await runtime.setStoreSource(url));
      if (!state.store.error) state.storeNotice = L('插件商店已刷新', 'Plugin store refreshed');
    } catch (error) {
      state.storeError = friendlyError(error);
    } finally {
      state.store.loading = false;
      render();
    }
  }

  async function installPlugin(entry) {
    if (state.installing) return;
    state.installing = entry.id;
    state.storeError = null;
    state.storeNotice = null;
    render();
    try {
      if (!runtime?.install) throw new Error(L('插件运行时未初始化', 'Plugin runtime is not initialized'));
      const result = await runtime.install(entry.id);
      state.data = snapshot();
      state.storeNotice = result.updated
        ? L('已更新插件：', 'Updated plugin: ') + entry.name + ' v' + entry.version
        : L('已安装插件：', 'Installed plugin: ') + entry.name + ' v' + entry.version;
    } catch (error) {
      state.storeError = friendlyError(error);
    } finally {
      state.installing = null;
      render();
    }
  }

  function storeEntryCard(entry, localPlugins) {
    const localSame = localPlugins.filter(plugin => plugin.id === entry.id);
    const installed = localSame.find(plugin => plugin.valid) || null;
    const broken = localSame.find(plugin => !plugin.valid) || null;
    const updateAvailable = Boolean(installed && compareVersions(entry.version, installed.version) > 0);
    const card = node('article', 'pm-card pm-store-card');
    card.dataset.storePluginId = entry.id;
    const top = node('div', 'pm-card-top');
    const title = node('div', 'pm-card-title');
    title.append(node('strong', 'pm-name', entry.name || entry.id), node('span', 'pm-version', 'v' + entry.version));
    if (installed) {
      title.append(node(
        'span',
        'pm-badge ' + (updateAvailable ? 'pm-badge-update' : 'pm-badge-installed'),
        updateAvailable ? L('可更新', 'Update available') : L('已安装', 'Installed'),
      ));
    }
    if (!entry.installable) title.append(node('span', 'pm-badge pm-badge-invalid', L('不可安装', 'Not installable')));
    top.append(title);
    card.append(top);

    const metaParts = ['id: ' + entry.id];
    if (entry.author) metaParts.push(entry.author);
    card.append(node('div', 'pm-meta', metaParts.join(' · ')));
    if (entry.description) card.append(node('p', 'pm-desc', entry.description));
    if (entry.error) card.append(node('p', 'pm-error', entry.error));
    if (broken) card.append(node('p', 'pm-error', L(
      'Local-plugin 中存在同 id 的损坏插件，请先移除或修复它。',
      'A broken plugin with the same id exists in Local-plugin. Remove or repair it first.',
    )));

    const actions = node('div', 'pm-card-actions');
    const installing = state.installing === entry.id;
    const label = installing
      ? L('正在安装…', 'Installing…')
      : updateAvailable
        ? L('更新', 'Update')
        : installed
          ? L('重新安装', 'Reinstall')
          : L('安装', 'Install');
    actions.append(makeButton(label, 'pm-button primary', () => installPlugin(entry), {
      disabled: !entry.installable || Boolean(state.installing) || Boolean(broken),
      title: entry.installable === false ? (entry.error || '') : L('下载并安装到 Local-plugin', 'Download and install into Local-plugin'),
    }));
    if (updateAvailable) actions.append(node('span', 'pm-hint', L('已安装 v', 'Installed v') + installed.version));
    card.append(actions);
    return card;
  }

  function renderStore() {
    const priorInput = storePanel.querySelector('.pm-source-input');
    let focusState = null;
    if (priorInput && document.activeElement === priorInput) {
      focusState = { start: priorInput.selectionStart, end: priorInput.selectionEnd };
      priorInput.blur();
    }
    storePanel.replaceChildren();
    const data = state.store.data;
    const loading = state.store.loading;

    storePanel.append(node('p', 'pm-hint', L(
      '内置示例源随程序分发；也可以填写一个 HTTP(S) 的 catalog.json 地址。插件压缩包会校验后安装到 Local-plugin。',
      'The built-in sample store ships with the app; you can also use an HTTP(S) catalog.json URL. Archives are verified and installed into Local-plugin.',
    )));

    const sourceRow = node('div', 'pm-source-row');
    const input = document.createElement('input');
    input.className = 'pm-source-input';
    input.type = 'text';
    input.value = state.store.sourceDraft;
    input.placeholder = L('留空使用内置示例源，或填写 https://…/catalog.json', 'Leave empty for the built-in store, or enter https://…/catalog.json');
    input.setAttribute('aria-label', L('插件商店源地址', 'Plugin store source URL'));
    input.disabled = loading;
    input.oninput = () => {
      state.store.sourceDraft = input.value;
    };
    const saveButton = makeButton(L('使用此源并刷新', 'Use this source and refresh'), 'pm-button primary', () => saveStoreSource(input.value.trim()), {
      disabled: loading || !state.data.bridgeAvailable,
    });
    const builtinButton = makeButton(L('恢复内置源', 'Use built-in store'), 'pm-button', () => saveStoreSource(''), {
      disabled: loading || !state.data.bridgeAvailable,
    });
    sourceRow.append(input, saveButton, builtinButton);
    storePanel.append(sourceRow);

    if (data) {
      const sourceLine = node('div', 'pm-location');
      sourceLine.append(node('span', 'pm-location-label', L('当前来源', 'Current source')));
      if (data.builtin) {
        sourceLine.append(node('span', 'pm-source-current', L('内置示例源', 'Built-in sample store')));
      } else {
        sourceLine.append(node('code', 'pm-path', data.source || ''));
      }
      storePanel.append(sourceLine);
    }
    if (loading) storePanel.append(node('p', 'pm-loading', L('正在读取插件商店…', 'Loading the plugin store…')));
    if (state.store.error) storePanel.append(node('p', 'pm-error', state.store.error));
    if (state.storeError) storePanel.append(node('p', 'pm-error', state.storeError));
    if (state.storeNotice) storePanel.append(node('p', 'pm-notice', state.storeNotice));

    const catalog = data?.catalog;
    if (data && !state.store.error && catalog) {
      const entries = Array.isArray(catalog.plugins) ? catalog.plugins : [];
      const head = node('div', 'pm-store-head');
      head.append(node('h3', '', catalog.name || L('插件商店', 'Plugin store')));
      head.append(node('span', 'pm-hint', L('共 ', '') + entries.length + L(' 个插件', entries.length === 1 ? ' plugin' : ' plugins')));
      storePanel.append(head);
      if (Array.isArray(catalog.warnings) && catalog.warnings.length) {
        const warnings = node('ul', 'pm-warnings');
        for (const warning of catalog.warnings) warnings.append(node('li', '', warning));
        storePanel.append(warnings);
      }
      if (!entries.length) {
        storePanel.append(node('p', 'pm-empty', L('该插件源没有提供可安装的插件。', 'This store provides no installable plugins.')));
      } else {
        const localPlugins = Array.isArray(state.data.plugins) ? state.data.plugins : [];
        const list = node('div', 'pm-cards');
        for (const entry of entries) list.append(storeEntryCard(entry, localPlugins));
        storePanel.append(list);
      }
    } else if (data && !state.store.error && !catalog) {
      storePanel.append(node('p', 'pm-empty', L('插件目录为空。', 'The plugin catalog is empty.')));
    }

    if (focusState && !loading) {
      const nextInput = storePanel.querySelector('.pm-source-input');
      if (nextInput) {
        nextInput.focus();
        try {
          nextInput.setSelectionRange(focusState.start, focusState.end);
        } catch {
          // Some input states do not support selection APIs.
        }
      }
    }
  }

  try {
    if (typeof runtime?.subscribe === 'function') {
      unsubscribe = runtime.subscribe(() => {
        state.data = snapshot();
        render();
      });
    }
  } catch (error) {
    console.error('Could not subscribe to plugin state', error);
  }
  const onLocale = () => render();
  document.addEventListener('ofmp:localechange', onLocale);
  document.addEventListener('keydown', onKeyDown, true);

  render();
  layer.getBoundingClientRect();
  layer.classList.add('open');
  panel.focus({ preventScroll: true });
  void loadAgreement();
  return panel;
}
