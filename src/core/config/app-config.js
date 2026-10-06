"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadAppConfig = loadAppConfig;
exports.getAppConfig = getAppConfig;
const node_crypto_1 = __importDefault(require("node:crypto"));
const paths_js_1 = require("./paths.js");
let activeConfig = null;
function loadAppConfig(overrides) {
    const env = process.env.NODE_ENV || 'development';
    const paths = overrides?.paths || (0, paths_js_1.resolveAppPaths)();
    const loopbackSecret = overrides?.host?.loopbackSecret || process.env.POS_LOOPBACK_SECRET || node_crypto_1.default.randomBytes(32).toString('hex');
    const port = overrides?.host?.port ?? (process.env.POS_PORT ? parseInt(process.env.POS_PORT, 10) : 47821);
    const bindAddress = overrides?.host?.bindAddress ?? (process.env.POS_BIND_ADDRESS || '127.0.0.1');
    activeConfig = {
        version: '0.1.0',
        env,
        mode: process.env.POS_MODE || 'single-pc',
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
function getAppConfig() {
    if (!activeConfig) {
        return loadAppConfig();
    }
    return activeConfig;
}
//# sourceMappingURL=app-config.js.map