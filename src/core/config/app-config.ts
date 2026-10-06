import crypto from 'node:crypto';
import { AppPaths, resolveAppPaths } from './paths.js';
import { getPreferredLanAddress } from '../../infrastructure/network/interface.js';

export interface AppConfig {
  version: string;
  env: 'development' | 'production' | 'test';
  mode: 'single-pc' | 'network';
  host: {
    bindAddress: string;
    port: number;
    loopbackSecret: string;
    lanAddress: string;
    lanPort: number;
    tlsFingerprint?: string;
  };
  paths: AppPaths;
}

let activeConfig: AppConfig | null = null;

export function loadAppConfig(overrides?: Partial<AppConfig>): AppConfig {
  const env = (process.env.NODE_ENV as AppConfig['env']) || 'development';
  const paths = overrides?.paths || resolveAppPaths();
  const loopbackSecret = overrides?.host?.loopbackSecret || process.env.POS_LOOPBACK_SECRET || crypto.randomBytes(32).toString('hex');
  const port = overrides?.host?.port ?? (process.env.POS_PORT ? parseInt(process.env.POS_PORT, 10) : 47821);
  const bindAddress = overrides?.host?.bindAddress ?? (process.env.POS_BIND_ADDRESS || '127.0.0.1');
  const lanAddress = overrides?.host?.lanAddress ?? (process.env.POS_LAN_ADDRESS || getPreferredLanAddress());
  const lanPort = overrides?.host?.lanPort ?? (process.env.POS_LAN_PORT ? parseInt(process.env.POS_LAN_PORT, 10) : 47821);
  const mode = (process.env.POS_MODE as AppConfig['mode']) || overrides?.mode || 'single-pc';

  activeConfig = {
    version: '0.1.0',
    env,
    mode,
    host: {
      bindAddress,
      port,
      loopbackSecret,
      lanAddress,
      lanPort,
      ...overrides?.host
    },
    paths,
    ...overrides
  };

  return activeConfig;
}

export function getAppConfig(): AppConfig {
  if (!activeConfig) {
    return loadAppConfig();
  }
  return activeConfig;
}
