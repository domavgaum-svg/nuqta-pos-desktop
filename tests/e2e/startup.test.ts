import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { HostRuntime } from '../../src/host/runtime.js';

describe('E2E: Host Runtime Startup & Lifecycle', () => {
  let tempDir: string;
  let runtime: HostRuntime | null = null;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-e2e-runtime-'));
    process.env.POS_DATA_DIR = tempDir;
  });

  afterEach(async () => {
    if (runtime) {
      await runtime.stop();
      runtime = null;
    }
    delete process.env.POS_DATA_DIR;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('boots Host Runtime, serves loopback health check, and shuts down cleanly', async () => {
    runtime = new HostRuntime({
      host: {
        bindAddress: '127.0.0.1',
        port: 0, // ephemeral port for testing
        loopbackSecret: 'e2e-test-secret'
      }
    });

    await runtime.start();

    // Verify runtime-info.json was created
    const infoPath = path.join(tempDir, 'runtime-info.json');
    expect(fs.existsSync(infoPath)).toBe(true);
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf-8'));
    expect(info.port).toBeGreaterThan(0);
    expect(info.bindAddress).toBe('127.0.0.1');

    // Query live HTTP health endpoint
    const res = await fetch(`http://127.0.0.1:${info.port}/api/v1/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('healthy');
    expect(body.database.status).toBe('connected');
    expect(body.database.pragmas.journalMode).toBe('wal');
    expect(body.database.pragmas.foreignKeys).toBe(true);
    expect(body.database.pragmas.synchronous).toBe('FULL');

    // Stop runtime
    await runtime.stop();
    runtime = null;

    // Verify runtime-info.json was cleaned up
    expect(fs.existsSync(infoPath)).toBe(false);

    // Verify server no longer accepts requests
    await expect(fetch(`http://127.0.0.1:${info.port}/api/v1/health`)).rejects.toThrow();
  });
});
