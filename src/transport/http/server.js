"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createHttpServer = createHttpServer;
const fastify_1 = __importDefault(require("fastify"));
const cors_1 = __importDefault(require("@fastify/cors"));
const logger_js_1 = require("../../core/logging/logger.js");
const loopback_auth_js_1 = require("../../infrastructure/security/loopback-auth.js");
const app_error_js_1 = require("../../core/errors/app-error.js");
const codes_js_1 = require("../../core/errors/codes.js");
function createHttpServer(deps) {
    const logger = (0, logger_js_1.getLogger)();
    const app = (0, fastify_1.default)({
        logger: false, // We use our central structured logger
        disableRequestLogging: true
    });
    const authenticator = new loopback_auth_js_1.LoopbackAuthenticator(deps.config.host.loopbackSecret);
    // Enable CORS for loopback / local renderer
    app.register(cors_1.default, {
        origin: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Loopback-Secret']
    });
    // Global Error Handler
    app.setErrorHandler((error, request, reply) => {
        if (error instanceof app_error_js_1.AppError) {
            reply.status(error.statusCode).send(error.toJSON());
            return;
        }
        const err = error;
        logger.error({ err, url: request.url }, 'Unhandled error in HTTP transport');
        reply.status(500).send({
            error: {
                code: codes_js_1.ErrorCodes.INTERNAL_ERROR,
                message: err.message || 'Internal Server Error'
            }
        });
    });
    // Loopback Auth Hook
    // Allow health endpoint without secret for initial handshake, or require secret for all?
    // Architecture Doc Section 7: "the shell generates a random per-launch secret, shares it only with its own renderer, and the API rejects requests without it."
    // For unauthenticated health probe from localhost, we can permit /api/v1/health with basic info or check header.
    // Let's protect sensitive / state routes with authenticator, while allowing GET /api/v1/health to verify connectivity.
    app.addHook('onRequest', async (request, reply) => {
        // If request is to health endpoint, allow it
        if (request.url === '/api/v1/health') {
            return;
        }
        // Single-PC mode loopback protection
        const secret = request.headers['x-loopback-secret'] || '';
        try {
            authenticator.validateSecret(secret);
        }
        catch (err) {
            if (err instanceof app_error_js_1.AppError) {
                reply.status(err.statusCode).send(err.toJSON());
                return reply;
            }
            throw err;
        }
    });
    // Health endpoint
    app.get('/api/v1/health', async () => {
        return await deps.healthCheckService.execute();
    });
    // Detailed system status endpoint (protected)
    app.get('/api/v1/system/status', async () => {
        return await deps.healthCheckService.execute();
    });
    // Persistence test endpoint (write)
    app.post('/api/v1/test/persistence', async (request, reply) => {
        const value = request.body?.value;
        if (!value || typeof value !== 'string') {
            throw new app_error_js_1.AppError('Field "value" is required and must be a string', codes_js_1.ErrorCodes.VALIDATION_FAILED, 400);
        }
        const record = deps.persistenceTestService.recordTestValue(value);
        reply.status(201).send({ success: true, record });
    });
    // Persistence test endpoint (read all)
    app.get('/api/v1/test/persistence', async () => {
        const records = deps.persistenceTestService.getAllTestValues();
        return { records };
    });
    return app;
}
//# sourceMappingURL=server.js.map