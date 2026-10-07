import https from 'node:https';
import { TLSSocket } from 'node:tls';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { StationCredentialStore } from '../../infrastructure/security/station-credential-store.js';

export interface StationClientConfig {
  hostAddress: string;
  hostPort: number;
  pinnedFingerprint: string;
  deviceToken?: string;
  protocolVersion?: string;
  credentialStore?: StationCredentialStore;
}

export class StationClient {
  private readonly config: StationClientConfig;
  private verifiedFingerprint: string | null = null;

  constructor(config: StationClientConfig) {
    this.config = config;
  }

  public getVerifiedFingerprint(): string | null {
    return this.verifiedFingerprint;
  }

  public async request<T = unknown>(
    endpoint: string,
    options: {
      method?: string;
      body?: unknown;
      token?: string;
      protocolVersion?: string;
      headers?: Record<string, string>;
    } = {}
  ): Promise<{ status: number; data: T }> {
    const method = options.method || 'GET';
    const postData = options.body ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body)) : null;
    const token = options.token || this.config.deviceToken;
    const protoVersion = options.protocolVersion || this.config.protocolVersion || '1';

    const headers: Record<string, string> = {
      'X-Protocol-Version': protoVersion,
      ...(options.headers || {})
    };
    if (postData) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      headers['Content-Length'] = Buffer.byteLength(postData).toString();
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: this.config.hostAddress,
          port: this.config.hostPort,
          path: endpoint,
          method,
          headers,
          agent: false, // Ensures a fresh connection with TLS handshake verification
          rejectUnauthorized: false
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = body ? JSON.parse(body) : null;
              resolve({ status: res.statusCode || 500, data: parsed as T });
            } catch (err) {
              reject(new AppError(`Failed to parse response JSON: ${body}`, ErrorCodes.INTERNAL_ERROR));
            }
          });
        }
      );

      // Verify certificate fingerprint on secureConnect
      req.on('socket', (socket) => {
        socket.on('secureConnect', () => {
          const tlsSocket = socket as TLSSocket;
          const cert = tlsSocket.getPeerCertificate();
          if (cert && cert.fingerprint256) {
            const fingerprint = cert.fingerprint256.replace(/:/g, '').toUpperCase();
            this.verifiedFingerprint = fingerprint;

            const expected = this.config.pinnedFingerprint.replace(/:/g, '').toUpperCase();
            if (fingerprint !== expected) {
              const err = new Error(
                `TLS Fingerprint Mismatch! Pinned=${expected}, Received=${fingerprint}`
              );
              req.destroy(err);
              reject(err);
            }
          }
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      if (postData) {
        req.write(postData);
      }
      req.end();
    });
  }

  public async pair(
    pairingCode: string,
    deviceInfo: {
      deviceId: string;
      deviceName: string;
      deviceType: string;
    }
  ): Promise<{ deviceToken: string; deviceId: string; tlsFingerprint: string }> {
    const res = await this.request<{
      success: boolean;
      deviceToken: string;
      deviceId: string;
      tlsFingerprint: string;
    }>('/api/v1/devices/pair', {
      method: 'POST',
      body: {
        pairingCode,
        ...deviceInfo
      }
    });

    if (res.status !== 201 || !res.data.success) {
      throw new AppError('Pairing failed', ErrorCodes.UNAUTHORIZED, res.status, res.data as any);
    }

    this.config.deviceToken = res.data.deviceToken;

    if (this.config.credentialStore) {
      await this.config.credentialStore.save({
        deviceId: res.data.deviceId,
        deviceCode: res.data.deviceId,
        deviceName: deviceInfo.deviceName,
        deviceType: (deviceInfo.deviceType || 'POS') as any,
        deviceToken: res.data.deviceToken,
        hostAddress: this.config.hostAddress,
        hostPort: this.config.hostPort,
        pinnedFingerprint: this.config.pinnedFingerprint,
        pairedAt: new Date().toISOString()
      });
    }

    return res.data;
  }

  public static async fromCredentialStore(
    credentialStore: StationCredentialStore
  ): Promise<StationClient | null> {
    const creds = await credentialStore.load();
    if (!creds) {
      return null;
    }
    return new StationClient({
      hostAddress: creds.hostAddress,
      hostPort: creds.hostPort,
      pinnedFingerprint: creds.pinnedFingerprint,
      deviceToken: creds.deviceToken,
      credentialStore
    });
  }
}
