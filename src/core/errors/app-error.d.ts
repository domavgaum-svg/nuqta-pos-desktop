import { ErrorCode } from './codes.js';
export interface AppErrorDetails {
    [key: string]: unknown;
}
export declare class AppError extends Error {
    readonly code: ErrorCode;
    readonly statusCode: number;
    readonly details?: AppErrorDetails;
    constructor(message: string, code?: ErrorCode, statusCode?: number, details?: AppErrorDetails);
    toJSON(): {
        error: {
            code: ErrorCode;
            message: string;
            details: AppErrorDetails | undefined;
        };
    };
}
//# sourceMappingURL=app-error.d.ts.map