import { AppConfig } from '../core/config/app-config.js';
export declare class HostRuntime {
    private config;
    private dbConnection;
    private migrationRunner;
    private httpServer;
    private isRunning;
    constructor(customConfig?: Partial<AppConfig>);
    getConfig(): AppConfig;
    start(): Promise<void>;
    stop(): Promise<void>;
}
//# sourceMappingURL=runtime.d.ts.map