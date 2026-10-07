import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { initializeLogger } from '../../src/core/logging/logger.js';

describe('Logger Rotation & Redaction', () => {
  let testLogDir: string;

  beforeEach(() => {
    testLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-log-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(testLogDir, { recursive: true, force: true });
    } catch {}
  });

  it('redacts PINs, passwords, secrets, and auth tokens', async () => {
    const logger = initializeLogger({ logDir: testLogDir, level: 'info' });
    logger.info({
      pin: '1234',
      password: 'super-secret-password',
      token: 'jwt-device-token-abc',
      secret: 'loopback-secret-xyz',
      msg: 'User authentication attempt'
    });

    await new Promise((r) => setTimeout(r, 60));

    const logFile = path.join(testLogDir, 'host.log');
    expect(fs.existsSync(logFile)).toBe(true);
    const content = fs.readFileSync(logFile, 'utf8');

    expect(content).not.toContain('1234');
    expect(content).not.toContain('super-secret-password');
    expect(content).not.toContain('jwt-device-token-abc');
    expect(content).not.toContain('loopback-secret-xyz');
    expect(content).toContain('[Redacted]');
  });

  it('rotates logs when file exceeds max size limit', async () => {
    const logFile = path.join(testLogDir, 'host.log');
    // Pre-create host.log exceeding 1MB
    const largeBuffer = Buffer.alloc(1024 * 1024 + 100, 'x');
    fs.writeFileSync(logFile, largeBuffer);

    // Initializing with maxBytes of 1MB should trigger rotation
    const logger = initializeLogger({ logDir: testLogDir, maxBytes: 1024 * 1024 });
    logger.info('New message after rotation');

    await new Promise((r) => setTimeout(r, 60));

    expect(fs.existsSync(path.join(testLogDir, 'host.log.1'))).toBe(true);
    expect(fs.existsSync(logFile)).toBe(true);
    const newContent = fs.readFileSync(logFile, 'utf8');
    expect(newContent).toContain('New message after rotation');
  });
});
