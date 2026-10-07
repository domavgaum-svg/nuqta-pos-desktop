import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { HostRuntime } from '../../src/host/runtime.js';
import { StationClient } from '../../src/transport/http/station-client.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';

describe('Integration: Network Mode, LAN HTTPS, Device Pairing & Revocation', () => {
  let tempDir: string;
  let runtime: HostRuntime | null = null;
  const testLoopbackSecret = 'secret-loopback-1234567890abcdef1234567890';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-net-test-'));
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

  it('runs complete Network Mode flow: TLS, pairing, fingerprint pinning, auth, and revocation', async () => {
    // 1. Start Host Runtime in Network Mode
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret: testLoopbackSecret
      }
    });

    await runtime.start();
    const config = runtime.getConfig();

    expect(config.mode).toBe('network');
    expect(config.host.tlsFingerprint).toBeDefined();
    const expectedFingerprint = config.host.tlsFingerprint!;

    const loopbackPort = config.host.port;
    const lanPort = config.host.lanPort;

    // 2. Host Admin creates a Pairing Code over Loopback HTTP
    const codeRes = await fetch(`http://127.0.0.1:${loopbackPort}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: {
        'X-Loopback-Secret': testLoopbackSecret
      }
    });
    expect(codeRes.status).toBe(200);
    const codeData = await codeRes.json();
    expect(codeData.code).toBeDefined();
    expect(codeData.tlsFingerprint).toBe(expectedFingerprint);
    const pairingCode = codeData.code;

    // 3. Station initializes StationClient with pinned fingerprint
    const stationClient = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: lanPort,
      pinnedFingerprint: expectedFingerprint
    });

    // 4. Station pairs over LAN HTTPS with pinned certificate check
    const pairResult = await stationClient.pair(pairingCode, {
      deviceId: 'POS-01',
      deviceName: 'Cashier Station 1',
      deviceType: 'CASHIER_STATION'
    });

    expect(pairResult.deviceId).toBe('POS-01');
    expect(pairResult.deviceToken).toBeDefined();
    expect(stationClient.getVerifiedFingerprint()).toBe(expectedFingerprint);

    // 5. Station executes protected API request using device token
    const statusRes = await stationClient.request<any>('/api/v1/system/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.data.caller.deviceId).toBe('POS-01');
    expect(statusRes.data.caller.deviceName).toBe('Cashier Station 1');

    // 6. Unpaired station is rejected
    const unauthedClient = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: lanPort,
      pinnedFingerprint: expectedFingerprint,
      deviceToken: 'invalid-unpaired-token-99999999'
    });
    const unauthedRes = await unauthedClient.request<any>('/api/v1/system/status');
    expect(unauthedRes.status).toBe(401);
    expect(unauthedRes.data.error.code).toBe(ErrorCodes.DEVICE_NOT_PAIRED);

    // 7. Verify station with wrong pinned fingerprint is aborted
    const wrongFingerprintClient = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: lanPort,
      pinnedFingerprint: 'WRONG_FINGERPRINT_1234567890'
    });
    await expect(wrongFingerprintClient.request('/api/v1/system/status')).rejects.toThrow(/TLS Fingerprint Mismatch/);

    // 8. Host revokes the device
    const revokeRes = await fetch(`http://127.0.0.1:${loopbackPort}/api/v1/devices/revoke`, {
      method: 'POST',
      headers: {
        'X-Loopback-Secret': testLoopbackSecret,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ deviceId: 'POS-01' })
    });
    expect(revokeRes.status).toBe(200);
    const revokeData = await revokeRes.json();
    expect(revokeData.success).toBe(true);

    // 9. Verify revoked device is rejected immediately
    const revokedRes = await stationClient.request<any>('/api/v1/system/status');
    expect(revokedRes.status).toBe(403);
    expect(revokedRes.data.error.code).toBe(ErrorCodes.DEVICE_REVOKED);
  });

  it('rejects station connecting with outdated or incompatible protocol version (426 Upgrade Required)', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret: testLoopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Station client configured with incompatible protocol version (e.g. 99)
    const outdatedStation = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!,
      protocolVersion: '99'
    });

    const res = await outdatedStation.request<any>('/api/v1/system/status');
    expect(res.status).toBe(426);
    expect(res.data.error.code).toBe(ErrorCodes.VERSION_INCOMPATIBLE);
  });

  it('supports concurrent stations operating simultaneously on the host', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret: testLoopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();
    const loopbackPort = config.host.port;
    const lanPort = config.host.lanPort;
    const fingerprint = config.host.tlsFingerprint!;

    // Generate two pairing codes
    const code1Res = await fetch(`http://127.0.0.1:${loopbackPort}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': testLoopbackSecret }
    });
    const code1 = (await code1Res.json()).code;

    const code2Res = await fetch(`http://127.0.0.1:${loopbackPort}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': testLoopbackSecret }
    });
    const code2 = (await code2Res.json()).code;

    const station1 = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: lanPort,
      pinnedFingerprint: fingerprint
    });
    const station2 = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: lanPort,
      pinnedFingerprint: fingerprint
    });

    // Pair both concurrently
    const [pair1, pair2] = await Promise.all([
      station1.pair(code1, { deviceId: 'POS-01', deviceName: 'Register 1', deviceType: 'CASHIER_STATION' }),
      station2.pair(code2, { deviceId: 'POS-02', deviceName: 'Register 2', deviceType: 'CASHIER_STATION' })
    ]);

    expect(pair1.deviceId).toBe('POS-01');
    expect(pair2.deviceId).toBe('POS-02');

    // Concurrent status requests
    const [res1, res2] = await Promise.all([
      station1.request<any>('/api/v1/system/status'),
      station2.request<any>('/api/v1/system/status')
    ]);

    expect(res1.status).toBe(200);
    expect(res1.data.caller.deviceId).toBe('POS-01');
    expect(res2.status).toBe(200);
    expect(res2.data.caller.deviceId).toBe('POS-02');
  });

  it('halts station operations cleanly when host runtime fails or is stopped (Rule 34.25)', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret: testLoopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    const codeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': testLoopbackSecret }
    });
    const { code } = await codeRes.json();

    const station = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });
    await station.pair(code, { deviceId: 'POS-01', deviceName: 'Station 1', deviceType: 'CASHIER_STATION' });

    // Verify operational before shutdown
    const beforeStop = await station.request<any>('/api/v1/system/status');
    expect(beforeStop.status).toBe(200);

    // Stop host runtime
    await runtime.stop();
    runtime = null;

    // Station request must fail with connection error
    await expect(station.request('/api/v1/system/status')).rejects.toThrow();
  });
});
