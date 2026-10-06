import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import selfsigned from 'selfsigned';
import { getLogger } from '../../core/logging/logger.js';

export interface TlsCredentials {
  cert: string;
  key: string;
  fingerprint: string;
}

export function computeCertificateFingerprint(certPem: string): string {
  // Strip PEM headers/footers to get base64 DER
  const base64 = certPem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
  const der = Buffer.from(base64, 'base64');
  return crypto.createHash('sha256').update(der).digest('hex').toUpperCase();
}

export async function ensureHostTlsCredentials(securityDir: string, hostAddress: string): Promise<TlsCredentials> {
  const logger = getLogger();
  if (!fs.existsSync(securityDir)) {
    fs.mkdirSync(securityDir, { recursive: true });
  }

  const certPath = path.join(securityDir, 'host-cert.pem');
  const keyPath = path.join(securityDir, 'host-key.pem');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    const cert = fs.readFileSync(certPath, 'utf-8');
    const key = fs.readFileSync(keyPath, 'utf-8');
    const fingerprint = computeCertificateFingerprint(cert);
    return { cert, key, fingerprint };
  }

  logger.info({ hostAddress }, 'Generating new Host self-signed TLS certificate for LAN communication');

  const pems = await (selfsigned as any).generate(
    [
      { name: 'commonName', value: hostAddress },
      { name: 'organizationName', value: 'POS Platform Host' }
    ],
    {
      days: 365,
      algorithm: 'sha256',
      keySize: 2048,
      extensions: [
        {
          name: 'subjectAltName',
          altNames: [
            { type: 2, value: 'localhost' },
            { type: 7, ip: hostAddress },
            { type: 7, ip: '127.0.0.1' }
          ]
        }
      ]
    }
  );

  const cert = pems.cert;
  const key = pems.private;
  const fingerprint = computeCertificateFingerprint(cert);

  fs.writeFileSync(certPath, cert, { mode: 0o600 });
  fs.writeFileSync(keyPath, key, { mode: 0o600 });

  logger.info({ fingerprint }, 'Self-signed TLS certificate generated and stored');
  return { cert, key, fingerprint };
}
