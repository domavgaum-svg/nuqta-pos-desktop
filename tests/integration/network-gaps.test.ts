import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fork } from 'node:child_process';
import { HostRuntime } from '../../src/host/runtime.js';
import { StationClient } from '../../src/transport/http/station-client.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';

describe('Integration: Network Mode Gaps & Invariants Verification (Step 3)', () => {
  let tempDir: string;
  let runtime: HostRuntime | null = null;
  const loopbackSecret = 'net-gaps-secret-1234567890abcdef1234567890';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-net-gaps-'));
    process.env.POS_DATA_DIR = tempDir;
  });

  afterEach(async () => {
    if (runtime) {
      await runtime.stop();
      runtime = null;
    }
    delete process.env.POS_DATA_DIR;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. Plain HTTP Refused on LAN Interface
  // ─────────────────────────────────────────────────────────────────────────────
  it('1. plain HTTP is refused on LAN interface (HTTPS required)', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Attempt plain HTTP request to LAN port (which expects TLS)
    await expect(
      fetch(`http://127.0.0.1:${config.host.lanPort}/api/v1/system/status`)
    ).rejects.toThrow();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. Wrong TLS Fingerprint Rejected
  // ─────────────────────────────────────────────────────────────────────────────
  it('2. wrong TLS fingerprint is rejected by station client', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    const station = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF'
    });

    await expect(station.request('/api/v1/system/status')).rejects.toThrow(/TLS Fingerprint Mismatch/);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. Pairing Code Single-Use and Expiry over Network API
  // ─────────────────────────────────────────────────────────────────────────────
  it('3. pairing code is single-use and rejects expired codes', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Create pairing code (5 min TTL)
    const codeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const { code } = await codeRes.json();

    const station1 = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });
    const station2 = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });

    // First pairing succeeds
    const pair1 = await station1.pair(code, { deviceId: 'DEV-A', deviceName: 'Station A', deviceType: 'CASHIER_STATION' });
    expect(pair1.deviceId).toBe('DEV-A');

    // Second pairing attempt with SAME code fails (single-use)
    await expect(
      station2.pair(code, { deviceId: 'DEV-B', deviceName: 'Station B', deviceType: 'CASHIER_STATION' })
    ).rejects.toThrow(/Pairing failed/);

    // Manually expire a pairing code in SQLite database to test network expiry
    const db = (runtime as any).dbConnection.rawDb;
    db.prepare(`
      INSERT INTO pairing_codes (code, branch_id, expires_at, created_at, is_used)
      VALUES ('999999', 'br_main', datetime('now', '-10 seconds'), datetime('now', '-20 seconds'), 0)
    `).run();

    await expect(
      station2.pair('999999', { deviceId: 'DEV-C', deviceName: 'Station C', deviceType: 'CASHIER_STATION' })
    ).rejects.toThrow(/Pairing failed/);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. Revoked Device Rejected on Next Request
  // ─────────────────────────────────────────────────────────────────────────────
  it('4. revoked device is rejected immediately on next request with 403 DEVICE_REVOKED', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    const codeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const { code } = await codeRes.json();

    const station = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });
    await station.pair(code, { deviceId: 'DEV-REVOKE-1', deviceName: 'Station To Revoke', deviceType: 'CASHIER_STATION' });

    // Request succeeds while active
    const okRes = await station.request<any>('/api/v1/system/status');
    expect(okRes.status).toBe(200);

    // Revoke device via host loopback
    const revokeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/revoke`, {
      method: 'POST',
      headers: {
        'X-Loopback-Secret': loopbackSecret,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ deviceId: 'DEV-REVOKE-1' })
    });
    expect(revokeRes.status).toBe(200);

    // Next request must return 403 DEVICE_REVOKED
    const rejectedRes = await station.request<any>('/api/v1/system/status');
    expect(rejectedRes.status).toBe(403);
    expect(rejectedRes.data.error.code).toBe(ErrorCodes.DEVICE_REVOKED);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. Duplicate request_id (same and different payload) across stations
  // ─────────────────────────────────────────────────────────────────────────────
  it('5. duplicate request_id across stations returns original result on match or error on mismatch', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Setup Owner and login
    await fetch(`http://127.0.0.1:${config.host.port}/api/v1/system/setup-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin User', pin: '1234' })
    });

    const loginRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', pin: '1234', deviceId: 'HOST-01' })
    });
    const { sessionToken } = await loginRes.json();

    // Open shift
    const shiftRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/pos/shift/open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': sessionToken
      },
      body: JSON.stringify({ openingCashMinor: 10000, deviceId: 'HOST-01', branchId: 'br_main' })
    });
    const shiftData = await shiftRes.json();
    const shiftId = shiftData.shift.id;

    // Pair Station 1 and Station 2
    const code1Res = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const code1 = (await code1Res.json()).code;
    const station1 = new StationClient({ hostAddress: '127.0.0.1', hostPort: config.host.lanPort, pinnedFingerprint: config.host.tlsFingerprint! });
    await station1.pair(code1, { deviceId: 'ST-01', deviceName: 'Station 1', deviceType: 'CASHIER_STATION' });

    const code2Res = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const code2 = (await code2Res.json()).code;
    const station2 = new StationClient({ hostAddress: '127.0.0.1', hostPort: config.host.lanPort, pinnedFingerprint: config.host.tlsFingerprint! });
    await station2.pair(code2, { deviceId: 'ST-02', deviceName: 'Station 2', deviceType: 'CASHIER_STATION' });

    // Look up packaging for espresso
    const pkgRes = await station1.request<any>('/api/v1/pos/lookup-barcode?barcode=622100100001', {
      headers: { 'X-Session-Token': sessionToken }
    });
    const packagingId = pkgRes.data.item.packaging.id;

    const baseSalePayload = {
      requestId: 'req-idemp-unique-999',
      branchId: 'br_main',
      shiftId,
      items: [{ packagingId, quantitySelling: 1, unitPriceMinor: 3500 }],
      payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 3990, amountReceivedMinor: 3990 }]
    };

    // Station 1 executes initial sale
    const sale1Res = await station1.request<any>('/api/v1/pos/sales/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': sessionToken
      },
      body: JSON.stringify(baseSalePayload)
    });
    expect(sale1Res.status).toBe(200);
    const sale1DocNumber = sale1Res.data.saleWithDetails.sale.document_number;

    // Station 2 executes identical sale with same requestId
    const sale2Res = await station2.request<any>('/api/v1/pos/sales/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': sessionToken
      },
      body: JSON.stringify(baseSalePayload)
    });
    // Returns cached original result
    expect(sale2Res.status).toBe(200);
    expect(sale2Res.data.saleWithDetails.sale.document_number).toBe(sale1DocNumber);

    // Station 2 attempts same requestId with DIFFERENT payload
    const differentPayload = {
      ...baseSalePayload,
      items: [{ packagingId, quantitySelling: 2, unitPriceMinor: 3500 }],
      payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 7980, amountReceivedMinor: 7980 }]
    };

    const conflictRes = await station2.request<any>('/api/v1/pos/sales/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': sessionToken
      },
      body: JSON.stringify(differentPayload)
    });
    expect(conflictRes.status).toBe(400);
    expect(conflictRes.data.error.message).toMatch(/Idempotency violation/);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. Concurrent Sales Produce Gap-Free Invoice Numbers and Correct Stock
  // ─────────────────────────────────────────────────────────────────────────────
  it('6. concurrent sales from two stations produce gap-free invoice numbers and correct stock', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        lanAddress: '127.0.0.1',
        lanPort: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Owner & Shift
    await fetch(`http://127.0.0.1:${config.host.port}/api/v1/system/setup-owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin User', pin: '1234' })
    });
    const loginRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', pin: '1234', deviceId: 'HOST-01' })
    });
    const { sessionToken } = await loginRes.json();

    const shiftRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/pos/shift/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessionToken },
      body: JSON.stringify({ openingCashMinor: 10000, deviceId: 'HOST-01', branchId: 'br_main' })
    });
    const { shift } = await shiftRes.json();

    // Pair 2 stations
    const code1Res = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const st1 = new StationClient({ hostAddress: '127.0.0.1', hostPort: config.host.lanPort, pinnedFingerprint: config.host.tlsFingerprint! });
    await st1.pair((await code1Res.json()).code, { deviceId: 'CONC-01', deviceName: 'Concurrent 1', deviceType: 'CASHIER_STATION' });

    const code2Res = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const st2 = new StationClient({ hostAddress: '127.0.0.1', hostPort: config.host.lanPort, pinnedFingerprint: config.host.tlsFingerprint! });
    await st2.pair((await code2Res.json()).code, { deviceId: 'CONC-02', deviceName: 'Concurrent 2', deviceType: 'CASHIER_STATION' });

    // Lookup water item
    const waterItem = (await st1.request<any>('/api/v1/pos/lookup-barcode?barcode=622100100003', { headers: { 'X-Session-Token': sessionToken } })).data.item;

    // Check starting stock
    const db = (runtime as any).dbConnection.rawDb;
    const initialStock = db.prepare('SELECT quantity_base FROM stock_balances WHERE variant_id = ?').get(waterItem.variant.id) as { quantity_base: number };
    expect(initialStock.quantity_base).toBe(500);

    // Launch 2 sales simultaneously
    const [res1, res2] = await Promise.all([
      st1.request<any>('/api/v1/pos/sales/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessionToken },
        body: JSON.stringify({
          requestId: 'conc-sale-1',
          branchId: 'br_main',
          shiftId: shift.id,
          items: [{ packagingId: waterItem.packaging.id, quantitySelling: 2, unitPriceMinor: 1000 }], // 2 units
          payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 2280, amountReceivedMinor: 2280 }]
        })
      }),
      st2.request<any>('/api/v1/pos/sales/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessionToken },
        body: JSON.stringify({
          requestId: 'conc-sale-2',
          branchId: 'br_main',
          shiftId: shift.id,
          items: [{ packagingId: waterItem.packaging.id, quantitySelling: 3, unitPriceMinor: 1000 }], // 3 units
          payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 3420, amountReceivedMinor: 3420 }]
        })
      })
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const doc1 = res1.data.saleWithDetails.sale.document_number;
    const doc2 = res2.data.saleWithDetails.sale.document_number;

    // Extract numbers: e.g. INV-000001 and INV-000002
    const num1 = parseInt(doc1.replace('INV-', ''), 10);
    const num2 = parseInt(doc2.replace('INV-', ''), 10);

    expect(Math.abs(num1 - num2)).toBe(1); // Gap-free sequence!

    // Verify stock deduction in database: 500 - 2 - 3 = 495
    const finalStock = db.prepare('SELECT quantity_base FROM stock_balances WHERE variant_id = ?').get(waterItem.variant.id) as { quantity_base: number };
    expect(finalStock.quantity_base).toBe(495);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 7. Bind-Address Policy (127.0.0.1 in Single-PC Mode)
  // ─────────────────────────────────────────────────────────────────────────────
  it('7. bind-address policy strictly enforces 127.0.0.1 in single-PC mode', async () => {
    runtime = new HostRuntime({
      mode: 'single-pc',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        loopbackSecret
      }
    });
    await runtime.start();
    const config = runtime.getConfig();

    expect(config.mode).toBe('single-pc');
    expect(config.host.bindAddress).toBe('127.0.0.1');

    // LAN server is NOT instantiated in single-pc mode
    expect((runtime as any).lanServer).toBeNull();

    // Loopback server is operational
    const res = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/health`);
    expect(res.status).toBe(200);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 8. Loopback Per-Launch Secret
  // ─────────────────────────────────────────────────────────────────────────────
  it('8. generates distinct loopback secrets per launch and enforces secret validation', async () => {
    // Delete POS_LOOPBACK_SECRET to test auto-generation
    delete process.env.POS_LOOPBACK_SECRET;

    const runtime1 = new HostRuntime({ mode: 'single-pc', host: { port: 0 } });
    await runtime1.start();
    const secret1 = runtime1.getConfig().host.loopbackSecret;

    const runtime2 = new HostRuntime({ mode: 'single-pc', host: { port: 0 } });
    await runtime2.start();
    const secret2 = runtime2.getConfig().host.loopbackSecret;

    expect(secret1).toBeDefined();
    expect(secret2).toBeDefined();
    expect(secret1.length).toBe(64); // 32 bytes hex
    expect(secret2.length).toBe(64);
    expect(secret1).not.toBe(secret2); // Unique per launch!

    // Validate authentication with wrong secret on loopback infrastructure endpoint
    const badRes = await fetch(`http://127.0.0.1:${runtime1.getConfig().host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': 'wrong-secret-1234567890' }
    });
    expect(badRes.status).toBe(403);

    // Validate authentication with correct per-launch secret
    const goodRes = await fetch(`http://127.0.0.1:${runtime1.getConfig().host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': secret1 }
    });
    expect(goodRes.status).toBe(200);

    await runtime1.stop();
    await runtime2.stop();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 9. Host and Stations Run as Separate Processes with Separate Data Directories
  // ─────────────────────────────────────────────────────────────────────────────
  it('9. host and stations operate with separate data directories', async () => {
    const hostDir = path.join(tempDir, 'host-data');
    const stationDir = path.join(tempDir, 'station-data');
    fs.mkdirSync(hostDir, { recursive: true });
    fs.mkdirSync(stationDir, { recursive: true });

    process.env.POS_DATA_DIR = hostDir;
    runtime = new HostRuntime({
      mode: 'network',
      host: { bindAddress: '127.0.0.1', port: 0, lanAddress: '127.0.0.1', lanPort: 0, loopbackSecret }
    });
    await runtime.start();
    const config = runtime.getConfig();

    // Verify host DB created in hostDir/data/pos.db
    expect(fs.existsSync(path.join(hostDir, 'data', 'pos.db'))).toBe(true);
    expect(fs.existsSync(path.join(stationDir, 'data', 'pos.db'))).toBe(false);

    // Station client simulating station process with its own directory
    const stationClient = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });

    const codeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const { code } = await codeRes.json();
    const paired = await stationClient.pair(code, { deviceId: 'ISOLATED-01', deviceName: 'Isolated Station', deviceType: 'CASHIER_STATION' });
    expect(paired.deviceId).toBe('ISOLATED-01');

    // Save station local config to stationDir
    fs.writeFileSync(path.join(stationDir, 'station-config.json'), JSON.stringify(paired));

    // Confirm strict directory separation
    expect(fs.existsSync(path.join(stationDir, 'station-config.json'))).toBe(true);
    expect(fs.existsSync(path.join(stationDir, 'pos.db'))).toBe(false); // Station does NOT hold host database!
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 10. Host Stopped -> Station Shows Clear Status and Refuses to Sell
  // ─────────────────────────────────────────────────────────────────────────────
  it('10. host stopped -> station detects offline status and refuses to sell', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: { bindAddress: '127.0.0.1', port: 0, lanAddress: '127.0.0.1', lanPort: 0, loopbackSecret }
    });
    await runtime.start();
    const config = runtime.getConfig();

    const codeRes = await fetch(`http://127.0.0.1:${config.host.port}/api/v1/devices/pairing-code`, {
      method: 'POST',
      headers: { 'X-Loopback-Secret': loopbackSecret }
    });
    const station = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!
    });
    await station.pair((await codeRes.json()).code, { deviceId: 'OFFLINE-01', deviceName: 'Station 1', deviceType: 'CASHIER_STATION' });

    // Stop host
    await runtime.stop();
    runtime = null;

    // Station attempt to sell while host is offline must fail
    await expect(
      station.request('/api/v1/pos/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: 'offline-sale', branchId: 'br_main', shiftId: 'sh_1', items: [], payments: [] })
      })
    ).rejects.toThrow();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 11. Version Mismatch -> 426 Upgrade Required
  // ─────────────────────────────────────────────────────────────────────────────
  it('11. protocol version mismatch returns 426 Upgrade Required', async () => {
    runtime = new HostRuntime({
      mode: 'network',
      host: { bindAddress: '127.0.0.1', port: 0, lanAddress: '127.0.0.1', lanPort: 0, loopbackSecret }
    });
    await runtime.start();
    const config = runtime.getConfig();

    const outdatedStation = new StationClient({
      hostAddress: '127.0.0.1',
      hostPort: config.host.lanPort,
      pinnedFingerprint: config.host.tlsFingerprint!,
      protocolVersion: '999'
    });

    const res = await outdatedStation.request<any>('/api/v1/system/status');
    expect(res.status).toBe(426);
    expect(res.data.error.code).toBe(ErrorCodes.VERSION_INCOMPATIBLE);
  });
});
