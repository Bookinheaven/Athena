const { app, BrowserWindow, ipcMain, screen, dialog, shell, net, safeStorage } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { createAuthBroker } = require('./authBroker.cjs');

let mainWindow;
let authBroker;

const START_URL = process.env.ELECTRON_START_URL || 'http://localhost:5173';
const DIST_INDEX_PATH = path.resolve(__dirname, '../dist/index.html');
const DIST_DIR_URL = pathToFileURL(path.resolve(__dirname, '../dist') + path.sep).href;

function isTrustedSender(event) {
  const frameUrl = event?.senderFrame?.url || '';
  if (!frameUrl) return false;
  if (app.isPackaged) {
    return frameUrl.startsWith(DIST_DIR_URL);
  }
  try {
    return new URL(frameUrl).origin === new URL(START_URL).origin;
  } catch {
    return false;
  }
}

function isAllowedAppNavigation(targetUrl) {
  if (!targetUrl) return false;
  if (app.isPackaged) {
    return targetUrl.startsWith(DIST_DIR_URL);
  }
  try {
    return new URL(targetUrl).origin === new URL(START_URL).origin;
  } catch {
    return false;
  }
}

function getAuthBroker() {
  if (!authBroker) {
    authBroker = createAuthBroker({
      safeStorage,
      net,
      isPackaged: app.isPackaged,
      platform: process.platform,
      userDataPath: app.getPath('userData'),
      apiBaseUrl: process.env.ELECTRON_API_BASE_URL || process.env.VITE_API_URL || 'http://localhost:5000',
    });
  }
  return authBroker;
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(1400, Math.max(1024, Math.floor(width * 0.85)));
  const winHeight = Math.min(900, Math.max(700, Math.floor(height * 0.85)));

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0c0c0e',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppNavigation(navigationUrl)) {
      event.preventDefault();
    }
  });

  if (app.isPackaged) {
    mainWindow.loadFile(DIST_INDEX_PATH);
  } else {
    mainWindow.loadURL(START_URL);
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximized-change', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximized-change', false);
  });

  const senderId = mainWindow.webContents.id;
  mainWindow.webContents.on('render-process-gone', () => {
    getAuthBroker().cancelAllForSender(senderId);
  });
  mainWindow.webContents.once('destroyed', () => {
    getAuthBroker().cancelAllForSender(senderId);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerTrustedHandle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedSender(event)) {
      throw new Error('Untrusted IPC sender origin.');
    }
    return handler(event, ...args);
  });
}

// Window control IPC handlers
ipcMain.on('window-minimize', (event) => {
  if (isTrustedSender(event) && mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', (event) => {
  if (isTrustedSender(event) && mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('window-close', (event) => {
  if (isTrustedSender(event) && mainWindow) mainWindow.close();
});

registerTrustedHandle('window-is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});

// Workspace native handlers
registerTrustedHandle('dialog:showOpenDialog', async (_event, options) => {
  if (mainWindow) {
    return dialog.showOpenDialog(mainWindow, options);
  }
  return { canceled: true, filePaths: [] };
});

registerTrustedHandle('shell:openPath', async (_event, fullPath) => {
  try {
    const error = await shell.openPath(fullPath);
    if (error) {
      console.error('Error opening path:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in shell.openPath:', err);
    return false;
  }
});

registerTrustedHandle('shell:openExternal', async (_event, rawUrl) => {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    await shell.openExternal(parsed.toString());
    return true;
  } catch (err) {
    console.error('Error in shell.openExternal:', err);
    return false;
  }
});

// Authenticated API & Opaque Session Vault IPC Broker handlers
registerTrustedHandle('api:request', (event, payload) =>
  getAuthBroker().apiRequest(payload, { senderId: event?.sender?.id })
);
registerTrustedHandle('api:cancel', (event, requestId) =>
  getAuthBroker().cancelApiRequest(requestId, { senderId: event?.sender?.id })
);
registerTrustedHandle('auth:login', (_event, credentials) => getAuthBroker().login(credentials));
registerTrustedHandle('auth:logout', () => getAuthBroker().logout());
registerTrustedHandle('auth:logoutAll', () => getAuthBroker().logoutAll());
registerTrustedHandle('auth:me', () => getAuthBroker().me());
registerTrustedHandle('auth:listAccounts', () => getAuthBroker().listAccounts());
registerTrustedHandle('auth:switchAccount', (_event, targetUserId) => getAuthBroker().switchAccount(targetUserId));
registerTrustedHandle('auth:removeAccount', (_event, userId) => getAuthBroker().removeAccount(userId));
registerTrustedHandle('auth:clearActiveSession', () => getAuthBroker().clearActiveSession());

app.whenReady().then(async () => {
  await getAuthBroker().init();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
