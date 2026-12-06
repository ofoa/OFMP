const { ipcMain, screen } = require('electron');
const EDITOR_WINDOW_WIDTH = 1600;
const EDITOR_TITLE_BAR = { color: '#202c29', symbolColor: '#d8e5e9', height: 52 };

function installWindowChrome(win) {
  const work = screen.getDisplayMatching(win.getBounds()).workArea;
  const width = Math.min(EDITOR_WINDOW_WIDTH, work.width);
  const height = Math.min(950, work.height);
  win.setMinimumSize(0, Math.min(650, work.height));
  win.setBounds({
    x: work.x + Math.round((work.width - width) / 2),
    y: work.y + Math.round((work.height - height) / 2),
    width,
    height,
  });
  const publishWindowState = () => {
    if (!win.isDestroyed()) win.webContents.send('window-state', {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
    });
  };
  const publishWindowStateAfterTransition = () => {
    publishWindowState();
    setTimeout(publishWindowState, 180);
  };
  win.on('maximize', publishWindowState);
  win.on('unmaximize', publishWindowState);
  win.on('enter-full-screen', publishWindowStateAfterTransition);
  win.on('leave-full-screen', publishWindowStateAfterTransition);
  win.webContents.once('did-finish-load', publishWindowState);
  ipcMain.on('window-action', (event, action) => {
    if (event.sender !== win.webContents) return;
    if (action === 'close') win.close();
    else if (action === 'minimize') win.minimize();
  });
  win.once('closed', () => {
    ipcMain.removeAllListeners('window-action');
    win.removeListener('maximize', publishWindowState);
    win.removeListener('unmaximize', publishWindowState);
    win.removeListener('enter-full-screen', publishWindowStateAfterTransition);
    win.removeListener('leave-full-screen', publishWindowStateAfterTransition);
  });
}
module.exports = { installWindowChrome, EDITOR_WINDOW_WIDTH, EDITOR_TITLE_BAR };
