import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { resolveUserDataDir, resolveAppPaths, isInsideDirectory } from '../../src/core/config/paths.js';
import { AppError } from '../../src/core/errors/app-error.js';

describe('Core: Paths and Storage Isolation', () => {
  const originalEnv = process.env.POS_DATA_DIR;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-paths-'));
  });

  afterEach(() => {
    if (originalEnv) {
      process.env.POS_DATA_DIR = originalEnv;
    } else {
      delete process.env.POS_DATA_DIR;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('resolves user data directory from POS_DATA_DIR override', () => {
    process.env.POS_DATA_DIR = tempDir;
    const resolved = resolveUserDataDir();
    expect(resolved).toBe(path.resolve(tempDir));
  });

  it('creates required subdirectories under user data dir', () => {
    process.env.POS_DATA_DIR = tempDir;
    const paths = resolveAppPaths();
    expect(fs.existsSync(paths.dataDir)).toBe(true);
    expect(fs.existsSync(paths.logDir)).toBe(true);
    expect(fs.existsSync(paths.backupDir)).toBe(true);
    expect(paths.dbPath).toBe(path.join(paths.dataDir, 'pos.db'));
  });

  it('correctly detects if a path is inside another directory', () => {
    const parent = 'C:\\Program Files\\POS Platform';
    const inside = 'C:\\Program Files\\POS Platform\\data\\pos.db';
    const outside = 'C:\\Users\\User\\AppData\\Roaming\\pos-platform\\data\\pos.db';

    expect(isInsideDirectory(inside, parent)).toBe(true);
    expect(isInsideDirectory(outside, parent)).toBe(false);
  });
});
