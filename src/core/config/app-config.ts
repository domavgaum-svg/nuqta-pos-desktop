import crypto from 'node:crypto';
import { AppPaths, resolveAppPaths } from './paths.js';

export interface AppConfig {
  version: string;
  env: 'development' | 'production' | 'test';
  mode: 'single-pc' | 'network';
  host: {
    bindAddress: string;
    port: number;
    loopbackSecret: string;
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

  activeConfig = {
    version: '0.1.0',
    env,
    mode: (process.env.POS_MODE as AppConfig['mode']) || 'single-pc',
    host: {
      bindAddress,
      port,
      loopbackSecret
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
