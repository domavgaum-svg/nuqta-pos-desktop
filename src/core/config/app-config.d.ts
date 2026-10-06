import { AppPaths } from './paths.js';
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
export declare function loadAppConfig(overrides?: Partial<AppConfig>): AppConfig;
export declare function getAppConfig(): AppConfig;
//# sourceMappingURL=app-config.d.ts.map