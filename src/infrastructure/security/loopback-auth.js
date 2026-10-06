"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LoopbackAuthenticator = void 0;
const app_error_js_1 = require("../../core/errors/app-error.js");
const codes_js_1 = require("../../core/errors/codes.js");
class LoopbackAuthenticator {
    loopbackSecret;
    constructor(loopbackSecret) {
        this.loopbackSecret = loopbackSecret;
    }
    validateSecret(providedSecret) {
        if (!providedSecret) {
            throw new app_error_js_1.AppError('Missing loopback authorization secret', codes_js_1.ErrorCodes.INVALID_LOOPBACK_SECRET, 401);
        }
        if (providedSecret !== this.loopbackSecret) {
            throw new app_error_js_1.AppError('Invalid loopback authorization secret', codes_js_1.ErrorCodes.INVALID_LOOPBACK_SECRET, 403);
        }
        return true;
    }
}
exports.LoopbackAuthenticator = LoopbackAuthenticator;
//# sourceMappingURL=loopback-auth.js.map