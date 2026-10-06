import { Logger } from 'pino';
export interface LoggerConfig {
    logDir?: string;
    level?: string;
}
export declare function initializeLogger(config?: LoggerConfig): Logger;
export declare function getLogger(): Logger;
//# sourceMappingURL=logger.d.ts.map