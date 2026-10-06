"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveInstallDir = resolveInstallDir;
exports.resolveUserDataDir = resolveUserDataDir;
exports.isInsideDirectory = isInsideDirectory;
exports.resolveAppPaths = resolveAppPaths;
const node_path_1 = __importDefault(require("node:path"));
const node_os_1 = __importDefault(require("node:os"));
const node_fs_1 = __importDefault(require("node:fs"));
const app_error_js_1 = require("../errors/app-error.js");
const codes_js_1 = require("../errors/codes.js");
function resolveInstallDir() {
    // If running inside packaged Electron
    const proc = process;
    if (proc.resourcesPath) {
        return node_path_1.default.dirname(proc.resourcesPath);
    }
    // If running in development / node
    return node_path_1.default.resolve(process.cwd());
}
function resolveUserDataDir() {
    if (process.env.POS_DATA_DIR) {
        return node_path_1.default.resolve(process.env.POS_DATA_DIR);
    }
    // Windows standard %APPDATA% or %LOCALAPPDATA%
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || process.env.LOCALAPPDATA;
        if (appData) {
            return node_path_1.default.join(appData, 'pos-platform');
        }
    }
    // Fallback / Linux / macOS
    const home = node_os_1.default.homedir();
    if (process.platform === 'darwin') {
        return node_path_1.default.join(home, 'Library', 'Application Support', 'pos-platform');
    }
    return node_path_1.default.join(home, '.pos-platform');
}
function isInsideDirectory(childPath, parentPath) {
    const relative = node_path_1.default.relative(parentPath, childPath);
    return !relative.startsWith('..') && !node_path_1.default.isAbsolute(relative);
}
function resolveAppPaths() {
    const installDir = resolveInstallDir();
    const userDataDir = resolveUserDataDir();
    const dataDir = node_path_1.default.join(userDataDir, 'data');
    const logDir = node_path_1.default.join(userDataDir, 'logs');
    const backupDir = node_path_1.default.join(userDataDir, 'backups');
    const dbPath = node_path_1.default.join(dataDir, 'pos.db');
    // Verify that database is NOT located inside the installation directory!
    // In development, if POS_DATA_DIR is not set, we can allow or use .dev-data outside src/install,
    // but if explicitly checked, dbPath must not be inside installDir.
    const isDev = process.env.NODE_ENV !== 'production' && !process.env.TEST_PACKAGED;
    if (!isDev && isInsideDirectory(dbPath, installDir)) {
        throw new app_error_js_1.AppError(`Database path "${dbPath}" must NOT be located inside the installation directory "${installDir}".`, codes_js_1.ErrorCodes.CONFIG_ERROR);
    }
    // Ensure directories exist
    node_fs_1.default.mkdirSync(dataDir, { recursive: true });
    node_fs_1.default.mkdirSync(logDir, { recursive: true });
    node_fs_1.default.mkdirSync(backupDir, { recursive: true });
    return {
        userDataDir,
        dataDir,
        logDir,
        backupDir,
        dbPath,
        installDir
    };
}
//# sourceMappingURL=paths.js.map