"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppError = void 0;
const codes_js_1 = require("./codes.js");
class AppError extends Error {
    code;
    statusCode;
    details;
    constructor(message, code = codes_js_1.ErrorCodes.INTERNAL_ERROR, statusCode = 500, details) {
        super(message);
        this.name = 'AppError';
        this.code = code;
        this.statusCode = statusCode;
        this.details = details;
        Object.setPrototypeOf(this, new.target.prototype);
    }
    toJSON() {
        return {
            error: {
                code: this.code,
                message: this.message,
                details: this.details,
            },
        };
    }
}
exports.AppError = AppError;
//# sourceMappingURL=app-error.js.map