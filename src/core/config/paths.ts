import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { AppError } from '../errors/app-error.js';
import { ErrorCodes } from '../errors/codes.js';

export interface AppPaths {
  userDataDir: string;
  dataDir: string;
  logDir: string;
  backupDir: string;
  securityDir: string;
  dbPath: string;
  installDir: string;
}

export function resolveInstallDir(): string {
  // If running inside packaged Electron
  const proc = process as unknown as { resourcesPath?: string };
  if (proc.resourcesPath) {
    return path.dirname(proc.resourcesPath);
  }
  // If running in development / node
  return path.resolve(process.cwd());
}

export function resolveUserDataDir(): string {
  if (process.env.POS_DATA_DIR) {
    return path.resolve(process.env.POS_DATA_DIR);
  }

  // Windows standard %APPDATA% or %LOCALAPPDATA%
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || process.env.LOCALAPPDATA;
    if (appData) {
      return path.join(appData, 'pos-platform');
    }
  }

  // Fallback / Linux / macOS
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'pos-platform');
  }
  return path.join(home, '.pos-platform');
}

export function isInsideDirectory(childPath: string, parentPath: string): boolean {
  const relative = path.relative(parentPath, childPath);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

export function resolveAppPaths(): AppPaths {
  const installDir = resolveInstallDir();
  const userDataDir = resolveUserDataDir();
  const dataDir = path.join(userDataDir, 'data');
  const logDir = path.join(userDataDir, 'logs');
  const backupDir = path.join(userDataDir, 'backups');
  const securityDir = path.join(userDataDir, 'security');
  const dbPath = path.join(dataDir, 'pos.db');

  // Verify that database is NOT located inside the installation directory!
  // In development, if POS_DATA_DIR is not set, we can allow or use .dev-data outside src/install,
  // but if explicitly checked, dbPath must not be inside installDir.
  const isDev = process.env.NODE_ENV !== 'production' && !process.env.TEST_PACKAGED;
  if (!isDev && isInsideDirectory(dbPath, installDir)) {
    throw new AppError(
      `Database path "${dbPath}" must NOT be located inside the installation directory "${installDir}".`,
      ErrorCodes.CONFIG_ERROR
    );
  }

  // Ensure directories exist
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(securityDir, { recursive: true });

  return {
    userDataDir,
    dataDir,
    logDir,
    backupDir,
    securityDir,
    dbPath,
    installDir
  };
}
