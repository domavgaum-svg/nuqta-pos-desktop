"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeLogger = initializeLogger;
exports.getLogger = getLogger;
const pino_1 = __importDefault(require("pino"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
let activeLogger = null;
function initializeLogger(config) {
    const level = config?.level || process.env.LOG_LEVEL || 'info';
    const redact = [
        'pin',
        'password',
        'token',
        'secret',
        'authorization',
        'headers.authorization',
        'headers["x-loopback-secret"]',
        '*.pin',
        '*.password',
        '*.token',
        '*.secret'
    ];
    if (config?.logDir) {
        if (!node_fs_1.default.existsSync(config.logDir)) {
            node_fs_1.default.mkdirSync(config.logDir, { recursive: true });
        }
        const logFilePath = node_path_1.default.join(config.logDir, 'host.log');
        const fileStream = node_fs_1.default.createWriteStream(logFilePath, { flags: 'a' });
        activeLogger = (0, pino_1.default)({
            level,
            redact,
            timestamp: pino_1.default.stdTimeFunctions.isoTime,
        }, pino_1.default.multistream([
            { stream: process.stdout },
            { stream: fileStream }
        ]));
    }
    else {
        activeLogger = (0, pino_1.default)({
            level,
            redact,
            timestamp: pino_1.default.stdTimeFunctions.isoTime,
        });
    }
    return activeLogger;
}
function getLogger() {
    if (!activeLogger) {
        activeLogger = (0, pino_1.default)({
            level: process.env.LOG_LEVEL || 'info',
            timestamp: pino_1.default.stdTimeFunctions.isoTime,
        });
    }
    return activeLogger;
}
//# sourceMappingURL=logger.js.map