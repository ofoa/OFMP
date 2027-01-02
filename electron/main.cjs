const { app, BrowserWindow, dialog, ipcMain, Menu, screen, clipboard, nativeTheme, globalShortcut, net, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
// Keep Chromium's normal Windows compositor enabled. Earlier builds forced a
// software/GPU-disabled path, which can lose its backing surface after a
// minimize, Alt-Tab, or display change and leave the editor black.
let win, welcomeWindow, editorRevealed = false, startupCancelled = false, planetEditCheckpoint;
const isMac = process.platform === 'darwin';
let quitRequested = false;
const { installWindowsSpaceShortcuts } = require('./keyboard-routing.cjs');
const {projectPaths,createOpenQueue}=require('./file-open.cjs');
const externalProjects=createOpenQueue(()=>win,()=>editorRevealed);
if(!app.requestSingleInstanceLock()){app.quit();return;}
externalProjects.enqueue(projectPaths(process.argv,app.isPackaged));
app.on('second-instance',(_,argv,workingDirectory)=>externalProjects.enqueue(projectPaths(argv,app.isPackaged,workingDirectory)));
app.on('open-file', (event, file) => {
  event.preventDefault();
  externalProjects.enqueue([file]);
  if (isMac && app.isReady() && !win) void createEditorWindow();
});
const { createVersions } = require('./versions.cjs');
const { installWindowChrome, EDITOR_WINDOW_WIDTH, EDITOR_TITLE_BAR } = require('./window-chrome.cjs');
const { suppressNativeSystemMenu } = require('./windows-keyboard.cjs');
const { createWelcomeWindow } = require('./welcome-window.cjs');
const versions = createVersions(path.join(app.getPath('userData'), 'versions'));
const { atomicWrite, createStorage, nameForProjectFile } = require('./storage.cjs');
const planetArchive = require('./planet-archive.cjs').createPlanetArchive(path.join(app.getPath('userData'), 'planet-archives'));
const storage = createStorage(path.join(app.getPath('userData'), 'recovery'), planetArchive);
const recent = require('./recent-files.cjs').createRecentFiles(app.getPath('userData'));
const config = require('./app-config.cjs').createAppConfig(app.getPath('userData'));
const { createPluginHost } = require('./plugin-host.cjs');
const pluginRoot = process.env.OFMP_PLUGIN_ROOT && process.env.OFMP_PLUGIN_ROOT.trim()
  ? path.resolve(process.env.OFMP_PLUGIN_ROOT.trim())
  : (app.isPackaged ? path.dirname(process.execPath) : app.getAppPath());
const pluginHost = createPluginHost({
  root: pluginRoot,
  dataDir: path.join(app.getPath('userData'), 'plugins'),
  builtinCatalogPath: path.join(__dirname, '../assets/plugin-store/catalog.json'),
  fetchImpl: (url, init) => net.fetch(url, init),
  openFolderImpl: (dir) => shell.openPath(dir),
});
ipcMain.handle('plugins:list', () => pluginHost.list());
ipcMain.handle('plugins:set-enabled', (_, id, enabled) => pluginHost.setEnabled(id, enabled));
ipcMain.handle('plugins:get-bundle', (_, id) => pluginHost.getBundle(id));
ipcMain.handle('plugins:open-folder', () => pluginHost.openFolder());
ipcMain.handle('plugins:store', () => pluginHost.store());
ipcMain.handle('plugins:set-store-source', (_, url) => pluginHost.setStoreSource(url));
ipcMain.handle('plugins:install', (_, id) => pluginHost.install(id));
ipcMain.handle('plugins:agreement-get', () => pluginHost.agreementGet());
ipcMain.handle('plugins:agreement-accept', () => pluginHost.agreementAccept());
ipcMain.handle('plugins:storage-get', (_, id, key) => pluginHost.storageGet(id, key));
ipcMain.handle('plugins:storage-set', (_, id, key, value) => pluginHost.storageSet(id, key, value));
ipcMain.handle('plugins:storage-remove', (_, id, key) => pluginHost.storageRemove(id, key));
ipcMain.handle('plugins:http-request', (_, id, request, requestId) => pluginHost.httpRequest(id, request, requestId));
ipcMain.handle('plugins:http-abort', (_, id, requestId) => pluginHost.httpAbort(id, requestId));
ipcMain.handle('plugins:ai-config-get', () => pluginHost.aiConfigGet());
ipcMain.handle('plugins:ai-config-set', (_, value) => pluginHost.aiConfigSet(value));
ipcMain.handle('name-library-read', () => config.get('nameLibrary'));
ipcMain.handle('name-library-write', (_, value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.values(value).some(names => !Array.isArray(names) || names.some(n => typeof n !== 'string')))
    throw Error('地名库数据无效');
  return config.set('nameLibrary', value);
});
ipcMain.handle('recent-files', () => recent.list());
ipcMain.handle('project-path', (_, id) => storage.projectPath(id));
ipcMain.handle('startup-state', async () => ({ seen: await recent.seen(), last: await recent.last() }));
ipcMain.handle('pending-projects',()=>externalProjects.take());
ipcMain.on('system-language', event => {
  event.returnValue = app.getPreferredSystemLanguages()[0] || app.getLocale();
});
ipcMain.handle('welcome-state', (event) => welcomeWindow?.owns(event.sender) ? welcomeWindow.state : null);
ipcMain.on('welcome-close', event => {
  if (welcomeWindow?.owns(event.sender)) welcomeWindow.close();
});
ipcMain.handle('welcome-create', (event, project) => {
  if (!welcomeWindow?.owns(event.sender) || !win || editorRevealed || project?.format !== 'ofmp') return;
  win.webContents.send('welcome-project', project);
});
ipcMain.handle('welcome-open', async (event) => {
  if (!welcomeWindow?.owns(event.sender) || editorRevealed) return;
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'OFMP', extensions: ['ofmp', 'json'] }],
  });
  if (!result.canceled) externalProjects.enqueue(result.filePaths);
});
ipcMain.on('startup-status', (event, step, message, locale) => {
  if (event.sender !== win?.webContents || editorRevealed) return;
  welcomeWindow?.update(step, message, locale);
});
ipcMain.handle('startup-reveal', async event => {
  const editor = win;
  if (event.sender !== editor?.webContents || editorRevealed) return;
  await welcomeWindow?.shown;
  if (editor !== win || editor.isDestroyed() || editorRevealed || startupCancelled) return;
  editorRevealed = true;
  welcomeWindow?.dismiss();
  win.show();
  win.focus();
  await recent.markSeen();
});
const openCandidates=new Map();
ipcMain.handle('project-opened',async(event,token,metadata)=>{
  const candidate=openCandidates.get(token);
  if(!candidate || event.sender!==candidate.sender)return;
  openCandidates.delete(token);
  const identity = candidate.metadata || {
    id: typeof metadata?.id === 'string' && /^[\w-]{1,100}$/.test(metadata.id) ? metadata.id : null,
    name: typeof metadata?.name === 'string' ? metadata.name : '',
  };
  if (!identity.id) return;
  await storage.rememberOpened(identity.id,candidate.path);
  await recent.remember(candidate.path,identity.name);
});
async function createEditorWindow() {
  if (win && !win.isDestroyed()) return;
  editorRevealed = false;
  startupCancelled = false;
  const editor = new BrowserWindow({
    width: EDITOR_WINDOW_WIDTH,
    height: 950,
    show: false,
    minWidth: 0,
    minHeight: 360,
    ...(isMac ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 15, y: 18 } } : {
      frame: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: EDITOR_TITLE_BAR,
    }),
    roundedCorners: true,
    icon: path.join(__dirname, '../assets/ofmp.ico'),
    backgroundColor: '#181f24',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win = editor;
  // Let the asynchronous native style update finish before displaying the
  // editor, so Windows cannot steal Alt+Space for its system menu.
  await suppressNativeSystemMenu(editor).catch(() => false);
  const welcome = createWelcomeWindow(() => {
    startupCancelled = true;
    if (!editorRevealed && !editor.isDestroyed()) editor.close();
  });
  welcomeWindow = welcome;
  await configureEditorWindow(editor, welcome);
}

async function configureEditorWindow(win, welcome) {
  let repaintTimer;
  const repaintSurface = () => {
    if (win.isDestroyed()) return;
    win.webContents.invalidate?.();
    win.webContents.send('window-restored');
  };
  const repaint = () => {
    if (repaintTimer === undefined) repaintSurface();
    // Repaint again after the native surface has settled. Focus and window
    // state events can arrive together while the surface is being recreated.
    clearTimeout(repaintTimer);
    repaintTimer = setTimeout(() => {
      repaintTimer = undefined;
      repaintSurface();
    }, 120);
  };
  for (const event of ['focus', 'show', 'restore', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'])
    win.on(event, repaint);
  win.once('closed', () => clearTimeout(repaintTimer));
  let closing = false,
    allowClose = false,
    closeTimer,
    readyToClose;
  win.on('close', (event) => {
    if (allowClose) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    const finishClose = () => {
      if (allowClose) return;
      allowClose = true;
      win.close();
    };
    const onReady = readyToClose = async (readyEvent, canClose = true) => {
      if (readyEvent.sender !== win.webContents) return;
      ipcMain.removeListener('ready-close', onReady);
      clearTimeout(closeTimer);
      if (!canClose) { closing = false; quitRequested = false; return; }
      await versions.flush();
      await config.flush();
      finishClose();
    };
    ipcMain.on('ready-close', onReady);
    closeTimer = setTimeout(async () => {
      try { await planetEditCheckpoint; }
      catch { await onReady({ sender: win.webContents }, false); return; }
      finishClose();
    }, 2500);
    win.webContents.send('prepare-close');
  });
  win.once('closed', () => {
    clearTimeout(closeTimer);
    if (readyToClose) ipcMain.removeListener('ready-close', readyToClose);
    // Clear the window reference before dismissing the welcome window, which
    // can itself trigger window-all-closed when startup was cancelled.
    clearEditorWindow(win, welcome);
    if (isMac && quitRequested) setImmediate(() => app.quit());
  });
  if (!isMac) win.setMenuBarVisibility(false);
  if (process.platform === 'win32') installWindowsSpaceShortcuts(win, ipcMain, globalShortcut);
  // A frameless Windows window still exposes the native system menu for
  // Alt+Space before Chromium receives the keyboard event.  That steals the
  // shortcut chord and leaves the menu floating over the editor. Consume
  // only the keyboard invocation of that menu; the custom title-bar buttons
  // continue to provide the window actions.
  if (process.platform === 'win32' && typeof win.hookWindowMessage === 'function') {
    const WM_SYSCOMMAND = 0x0112,
      SC_KEYMENU = 0xF100;
    win.hookWindowMessage(WM_SYSCOMMAND, (wParam) => {
      const command = wParam?.length >= 4 ? wParam.readUInt32LE(0) & 0xFFF0 : 0;
      if (command === SC_KEYMENU) return;
    });
  }
  installWindowChrome(win);
  require('./window-layout.cjs').installWindowLayout(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadFile(path.join(__dirname, '../index.html'));
}

function clearEditorWindow(editor, welcome) {
  if (win !== editor) return;
  win = undefined;
  welcomeWindow = undefined;
  openCandidates.clear();
  welcome.dismiss();
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'windowMenu' }]) : null);
  return createEditorWindow();
});
if (isMac) {
  app.on('activate', () => {
    if (app.isReady() && !win && !quitRequested) void createEditorWindow();
    else if (editorRevealed && win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
    }
  });
  app.on('before-quit', () => { quitRequested = true; });
}
ipcMain.handle('history-save', (_, payload) => versions.saveHistory(payload));
ipcMain.handle('history-load', (_, id, lazy) => versions.loadHistory(id, lazy === true));
ipcMain.handle('history-read', (_, id, state, knownAssets) => versions.readHistoryState(id, state, knownAssets));
ipcMain.handle('snapshot-list', (_, id) => versions.listSnapshots(id));
ipcMain.handle('snapshot-create', (_, { id, name, data }) => versions.createSnapshot(id, name, data));
ipcMain.handle('snapshot-read', (_, { id, snapshot }) => versions.readSnapshot(id, snapshot));
ipcMain.handle('snapshot-delete', (_, { id, snapshot }) => versions.deleteSnapshot(id, snapshot));
ipcMain.handle('save', async (_, { name, data }) => {
  if (typeof name !== 'string' || (typeof data !== 'string' && !(data instanceof Uint8Array)))
    throw Error('Invalid file');
  if (name.endsWith('.ofmp') && typeof data !== 'string') throw Error('Invalid project');
  const result = await dialog.showSaveDialog(win, { defaultPath: path.basename(name) });
  if (result.canceled) return false;
  if (name.endsWith('.ofmp')) {
    const savedName = await storage.saveProject(data, result.filePath);
    await recent.remember(result.filePath, savedName);
  } else
    await atomicWrite(
      result.filePath,
      typeof data === 'string' && /^data:(?:image\/(?:png|jpeg|webp|tiff)|application\/(?:pdf|zip));base64,/.test(data)
        ? Buffer.from(data.slice(data.indexOf(',') + 1), 'base64') : data,
    );
  return true;
});
ipcMain.handle('export-vector-pdf', async (event, { name, html, widthPt, heightPt }) => {
  if (event.sender !== win?.webContents || typeof name !== 'string' || typeof html !== 'string' ||
      ![widthPt, heightPt].every(value => Number.isFinite(value) && value > 0)) throw Error('Invalid PDF export');
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.basename(name),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (result.canceled) return false;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofmp-pdf-'));
  const file = path.join(directory, 'map.html');
  let printWindow;
  try {
    await fs.writeFile(file, html);
    printWindow = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, javascript: false, backgroundThrottling: false },
    });
    await printWindow.loadFile(file);
    const pdf = await printWindow.webContents.printToPDF({
      pageSize: { width: widthPt / 72, height: heightPt / 72 },
      printBackground: true,
      preferCSSPageSize: true,
    });
    await atomicWrite(result.filePath, pdf);
    return true;
  } finally {
    printWindow?.destroy();
    await fs.unlink(file).catch(() => {});
    await fs.rmdir(directory).catch(() => {});
  }
});
ipcMain.handle('save-project', async (_, { name, data, saveAs }) => {
  if (typeof name !== 'string' || typeof data !== 'string') throw Error('项目数据无效');
  if (!saveAs) {
    const file = await storage.saveExisting(data);
    if (file) {await recent.remember(file,nameForProjectFile(JSON.parse(data),file));return file;}
  }
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.basename(name),
    filters: [{ name: 'OFMP', extensions: ['ofmp'] }],
  });
  if (result.canceled) return null;
  const savedName = await storage.saveProject(data, result.filePath);
  await recent.remember(result.filePath, savedName);
  return result.filePath;
});
app.on('window-all-closed', () => {
  if (!isMac || quitRequested) versions.flush().finally(() => app.quit());
});
ipcMain.handle('autosave', async (_, data) => {
  if (typeof data !== 'string') throw Error('项目数据无效');
  return storage.autosave(data);
});
ipcMain.handle('recover', async () => {
  const [saved, latest] = await Promise.all([storage.recover(), versions.recoverLatest()]);
  if (!latest) return saved;
  if (!saved) return latest;
  const time = (await fs.stat(saved.path)).mtimeMs;
  return latest.time > time ? latest : saved;
});
ipcMain.handle('recover-project', (_, id, draftOnly) => storage.recoverProject(id, draftOnly === true));
ipcMain.handle('planet-edit-state', () => storage.planetEditState());
ipcMain.handle('planet-edit-checkpoint', async (_, state) => {
  const task = storage.checkpointPlanetEdit(state);
  planetEditCheckpoint = task;
  try { await task; }
  finally { if (planetEditCheckpoint === task) planetEditCheckpoint = null; }
});
ipcMain.handle('planet-edit-forget', () => storage.forgetPlanetEdit());
ipcMain.handle('clipboard-write', (_, text) => {
  if (typeof text !== 'string' || text.length > 8e6) throw Error('剪贴板数据过大');
  clipboard.writeText(text);
});
ipcMain.handle('clipboard-read', () => clipboard.readText());
ipcMain.handle('svg-image', async (_, { file, href }) => {
  if (
    typeof file !== 'string' ||
    !file.toLowerCase().endsWith('.svg') ||
    typeof href !== 'string' ||
    /^[a-z][a-z0-9+.-]*:/i.test(href)
  )
    return null;
  const base = path.dirname(path.resolve(file)),
    target = path.resolve(base, decodeURIComponent(href));
  if (!target.startsWith(base + path.sep)) return null;
  const mime = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }[path.extname(target).toLowerCase()];
  if (!mime) return null;
  return 'data:image/' + mime + ';base64,' + (await fs.readFile(target)).toString('base64');
});
ipcMain.handle('clipboard-image', () => {
  const image = clipboard.readImage();
  return image.isEmpty() ? null : image.toDataURL();
});
ipcMain.handle('decode-geotiff', (_, data, mode) => require('./geotiff.cjs').decodeGeoTIFF(data, mode));
ipcMain.handle('raster-preview', (_, data) => require('./geotiff.cjs').previewRaster(data));
ipcMain.handle('raster-source-open', (event, data, format) => require('./geotiff.cjs').openRasterSource(event.sender, data, format));
ipcMain.handle('raster-source-close', (event, id) => require('./geotiff.cjs').closeRasterSource(event.sender, id));
ipcMain.handle('raster-window-read', (event, id, window) => require('./geotiff.cjs').readRasterWindow(event.sender, id, window));
ipcMain.handle('archive-properties', (_, id, descriptors) => {
  if (!Array.isArray(descriptors) || descriptors.length > 64) throw Error('存档属性索引无效');
  return planetArchive.readProperties(id, descriptors);
});
ipcMain.handle('open-project', async (event, recentPath) => {
  if(recentPath&&(typeof recentPath!=='string'||!path.isAbsolute(recentPath)||! /\.(ofmp|json)$/i.test(recentPath)))throw Error('请选择OFMP项目文件');
  const result = recentPath
    ? { canceled: false, filePaths: [recentPath] }
    : await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [{ name: 'OFMP', extensions: ['ofmp', 'json'] }],
      });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  event.sender.send('project-reading');
  const { data, metadata: scanned } = await planetArchive.read(file);
  // The editor already parses and validates ordinary saves. Register their
  // identity after a successful open instead of parsing the full JSON twice.
  if (scanned) await planetArchive.noteIdentity(file, scanned.id);
  const token=require('node:crypto').randomUUID();
  openCandidates.set(token,{sender:event.sender, metadata:scanned, path:file});
  while(openCandidates.size>8)openCandidates.delete(openCandidates.keys().next().value);
  return { data, path: file,token };
});
