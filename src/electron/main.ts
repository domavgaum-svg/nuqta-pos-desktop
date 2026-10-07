import { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { HostRuntime } from '../host/runtime.js';
import { SecureStorage } from '../infrastructure/security/secure-storage.js';
import { resolveAppPaths } from '../core/config/paths.js';

import { configureRemoteDebugging } from './remote-debugging.js';

// Production guard: remote debugging is never enabled in production/packaged builds
configureRemoteDebugging(app.commandLine, app.isPackaged);

if (app.isPackaged) {
  process.env.POS_PACKAGED = 'true';
}

// Enforce directory isolation early before app.whenReady() so Chromium internal storage respects POS_DATA_DIR
const appPaths = resolveAppPaths();
try {
  app.setPath('userData', appPaths.userDataDir);
} catch {
  // Can fail in unit test environments without full Electron app lifecycle
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let hostRuntime: HostRuntime | null = null;
let secureStorage: SecureStorage | null = null;
let isQuitting = false;

function getSecureStorage(): SecureStorage {
  if (!secureStorage) {
    const paths = resolveAppPaths();
    secureStorage = new SecureStorage({
      storageDir: paths.securityDir
    });
  }
  return secureStorage;
}

async function startHostRuntime(): Promise<void> {
  if (!hostRuntime) {
    hostRuntime = new HostRuntime();
    await hostRuntime.start();
  }
}

async function createMainWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 768,
    minWidth: 800,
    minHeight: 600,
    title: 'POS Platform (Host)',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // When window close is requested, we hide or close the window,
  // but Host Runtime remains running in the background.
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    const indexPath = path.join(__dirname, '../ui/index.html');
    await mainWindow.loadFile(indexPath);
  }
}

function createTray(): void {
  // Empty 16x16 icon for tray
  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('POS Platform Host Runtime');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open POS UI',
      click: () => {
        if (!mainWindow) {
          createMainWindow();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Host Status: Running',
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Quit POS Platform',
      click: async () => {
        isQuitting = true;
        if (mainWindow) {
          mainWindow.destroy();
        }
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => {
    if (!mainWindow) {
      createMainWindow();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// IPC Handlers: Native Capabilities Only per Architecture Section 8
ipcMain.handle('get-runtime-config', async () => {
  if (!hostRuntime) {
    throw new Error('Host Runtime is not running');
  }
  const config = hostRuntime.getConfig();
  return {
    port: config.host.port,
    bindAddress: config.host.bindAddress,
    loopbackSecret: config.host.loopbackSecret,
    version: config.version
  };
});

ipcMain.handle('get-app-info', async () => {
  return {
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged
  };
});

ipcMain.handle('secure-storage:diagnostics', async () => {
  return getSecureStorage().getDiagnostics();
});

ipcMain.handle('secure-storage:get', async (_event, key: string) => {
  return getSecureStorage().getSecret(key);
});

ipcMain.handle('secure-storage:set', async (_event, key: string, value: string) => {
  return getSecureStorage().setSecret(key, value);
});

ipcMain.handle('secure-storage:delete', async (_event, key: string) => {
  return getSecureStorage().deleteSecret(key);
});

ipcMain.handle('secure-storage:has', async (_event, key: string) => {
  return getSecureStorage().hasSecret(key);
});

app.whenReady().then(async () => {
  try {
    // 1. Start background Host Runtime
    await startHostRuntime();

    // 2. Setup Tray
    createTray();

    // 3. Open UI Window
    await createMainWindow();
  } catch (err) {
    console.error('Fatal initialization error:', err);
    try {
      const paths = resolveAppPaths();
      const logDir = paths.logDir;
      if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, { recursive: true });
      }
      const errLog = path.join(logDir, 'startup-error.log');
      fs.appendFileSync(
        errLog,
        `[${new Date().toISOString()}] Fatal initialization error: ${err instanceof Error ? err.stack || err.message : String(err)}\n`
      );
    } catch {}
    dialog.showErrorBox(
      'POS Platform Startup Failure',
      `A fatal error occurred while starting the POS Platform Host:\n\n${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
  }
});

app.on('before-quit', async (event) => {
  if (hostRuntime) {
    event.preventDefault();
    const runtime = hostRuntime;
    hostRuntime = null;
    await runtime.stop();
    isQuitting = true;
    app.quit();
  }
});

app.on('window-all-closed', () => {
  // On Windows, when the Host UI window is closed, the Host Runtime MUST keep running.
  // We do NOT call app.quit() here!
});
