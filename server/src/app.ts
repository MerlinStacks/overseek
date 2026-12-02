require('dotenv').config({ quiet: true });

import Fastify, { FastifyError, LogController } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyCompress from '@fastify/compress';
import fastifyMultipart from '@fastify/multipart';
import http from 'http';
import { prisma } from './utils/prisma';
import { esClient } from './utils/elastic';
import { QueueFactory } from './services/queue/QueueFactory';
import { automationEngine } from './services/AutomationEngine';
import { RATE_LIMITS, UPLOAD_LIMITS } from './config/limits';
import { registerRoutes } from './config/routes';
import { Logger, fastifyLoggerConfig } from './utils/logger';
import { registerCAPIPlatforms } from './config/capi';
import { initializeSocketIO } from './config/socket';
import { subscribeEventBus } from './config/events';
import { setupSocketHandlers } from './config/socketHandlers';
import { requireSuperAdminFastify } from './middleware/auth';
import { publicUploadsRoutes } from './routes/publicUploads';

QueueFactory.init();

const fastify = Fastify({
    logger: fastifyLoggerConfig,
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: true,
});

const RATE_LIMIT_ALLOWLIST_PREFIXES = [
    '/api/auth/login', '/api/auth/refresh', '/api/auth/me',
    '/api/sync', '/api/webhooks', '/api/webhook/',
    '/health', '/api/t/', '/api/tracking-email-events', '/wp-json/overseek/v1/tracking-email-events',
    '/api/artwork-events', '/wp-json/overseek/v1/artwork-events',
    '/api/notifications', '/api/chat', '/api/fp/', '/api/dashboard',
    '/api/status-center'
];

const DASHBOARD_POLL_ALLOWLIST_PATHS = new Set([
    '/api/tracking/live',
    '/api/tracking/carts',
    '/api/tracking/visitors-24h',
    '/api/tracking/status',
    '/api/analytics/visitors/log',
    '/api/analytics/ecommerce/log',
]);

function shouldSkipGlobalRateLimit(req: { method: string; url: string }): boolean {
    const path = req.url.split('?')[0];
    // Never exempt unauthenticated public live-chat endpoints from rate limiting
    if (path.startsWith('/api/chat/public')) return false;
    if (RATE_LIMIT_ALLOWLIST_PREFIXES.some(prefix => path.startsWith(prefix))) return true;

    // These authenticated live-dashboard polls are intentionally frequent and
    // can otherwise exhaust the shared IP bucket for teams behind one NAT/proxy.
    return req.method === 'GET' && DASHBOARD_POLL_ALLOWLIST_PATHS.has(path);
}

async function build() {
    const envOrigins = process.env.CORS_ORIGINS
        ? process.env.CORS_ORIGINS.split(',').map(v => v.trim()).filter(Boolean)
        : [];
    const allowedOrigins = envOrigins.length > 0
        ? envOrigins
        : (process.env.CLIENT_URL ? [process.env.CLIENT_URL, 'http://localhost:5173'] : ['http://localhost:5173']);

    // CORS
    await fastify.register(cors, (_instance) => (request, cb) => {
        const path = request.url.split('?')[0];
        const isPublicPluginIngestion = path.startsWith('/api/t/') || path.startsWith('/api/fp/');

        cb(null, {
            origin: (origin, originCb) => {
                // Allow non-browser clients / same-origin requests with no Origin header.
                if (!origin) {
                    originCb(null, true);
                    return;
                }

                if (origin === '*') {
                    originCb(null, false);
                    return;
                }

                originCb(null, isPublicPluginIngestion || allowedOrigins.includes(origin));
            },
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
            allowedHeaders: ['Content-Type', 'Authorization', 'x-account-id', 'x-wc-webhook-signature', 'x-wc-webhook-topic'],
        });
    });

    // Rate limiting
    await fastify.register(rateLimit, {
        max: RATE_LIMITS.MAX_REQUESTS,
        timeWindow: RATE_LIMITS.WINDOW_MS,
        allowList: shouldSkipGlobalRateLimit,
        errorResponseBuilder: () => ({ error: 'Too many requests, please try again later.' })
    });

    // Security headers
    await fastify.register(helmet, {
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                objectSrc: ["'none'"],
                upgradeInsecureRequests: [],
            }
        },
        dnsPrefetchControl: { allow: false },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        hsts: { maxAge: 31536000, includeSubDomains: true },
    });

    // Never expose the private/legacy invoice and attachment root statically.
    await fastify.register(publicUploadsRoutes);
    await fastify.register(fastifyCompress, { encodings: ['br', 'gzip', 'deflate'], threshold: 1024 });
    await fastify.register(fastifyMultipart, { limits: { fileSize: UPLOAD_LIMITS.MAX_FILE_SIZE } });

    // Request ID
    fastify.addHook('onRequest', async (request, reply) => {
        const existingId = request.headers['x-request-id'] as string;
        const requestId = existingId || `req-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        (request as any).requestId = requestId;
        reply.header('x-request-id', requestId);
    });

    // Logging
    fastify.addHook('onRequest', async (request) => { (request as any).startTime = Date.now(); });
    fastify.addHook('onResponse', async (request, reply) => {
        const duration = Date.now() - ((request as any).startTime || Date.now());
        const safePath = request.url.split('?')[0];
        if (!safePath.includes('/health')) {
            Logger.http(`${request.method} ${safePath}`, { status: reply.statusCode, duration: `${duration}ms`, requestId: (request as any).requestId });
        }
    });

    // Cache headers
    fastify.addHook('onSend', async (request, reply, payload) => {
        const path = request.url.split('?')[0];

        // Preserve explicit/static cache strategy for uploaded assets.
        if (path.startsWith('/uploads/')) return payload;

        // Only force no-store on sensitive/public-ingest endpoints.
        const shouldDisableCache = path.startsWith('/api/auth/') || path.startsWith('/api/tracking/') || path.startsWith('/health');
        if (shouldDisableCache) {
            reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            reply.header('Pragma', 'no-cache');
            reply.header('Expires', '0');
        }
        return payload;
    });

    // Routes
    await registerRoutes(fastify);
    await registerCAPIPlatforms();

    // Bull Board
    const bullBoardAdapter = QueueFactory.createBoard();
    await fastify.register(async (adminScope) => {
        adminScope.addHook('preHandler', requireSuperAdminFastify);
        await adminScope.register(bullBoardAdapter.registerPlugin(), { prefix: '/admin/queues' });
    });

    // Health check
    fastify.get('/health-fastify', async () => {
        let esStatus: string;
        try {
            const health = await esClient.cluster.health();
            esStatus = health.status;
        } catch { esStatus = 'unreachable'; }
        return { status: 'ok', framework: 'fastify', timestamp: new Date().toISOString(), services: { elasticsearch: esStatus, socket: 'active' } };
    });

    // Error handler
    fastify.setErrorHandler((error: FastifyError, request, reply) => {
        const errnoCode = (error as NodeJS.ErrnoException).code;
        const isUploadsPath = request.url.startsWith('/uploads/');
        const isMissingUpload = isUploadsPath &&
            ((errnoCode === 'ENOENT') || (errnoCode === 'ENOTDIR') || /no such file/i.test(error.message));
        const isForbiddenUpload = isUploadsPath && ((errnoCode === 'EACCES') || (errnoCode === 'EPERM'));
        if (isMissingUpload) {
            Logger.warn('Missing upload asset', { path: request.url, method: request.method, requestId: (request as any).requestId });
            return reply.status(404).send({ error: 'File not found', statusCode: 404, requestId: (request as any).requestId });
        }
        if (isForbiddenUpload) {
            Logger.warn('Upload asset access denied', { path: request.url, method: request.method, requestId: (request as any).requestId });
            return reply.status(403).send({ error: 'Access denied', statusCode: 403, requestId: (request as any).requestId });
        }
        if (isUploadsPath) {
            Logger.warn('Upload asset resolution failed', {
                path: request.url,
                method: request.method,
                requestId: (request as any).requestId,
                code: errnoCode,
                error: error.message,
            });
            return reply.status(404).send({ error: 'File not found', statusCode: 404, requestId: (request as any).requestId });
        }
        const statusCode = error.statusCode || 500;
        const isClientError = statusCode >= 400 && statusCode < 500;
        if (isClientError) {
            Logger.warn('Client Error', { error: error.message, path: request.url, method: request.method, statusCode });
        } else {
            Logger.error('Server Error', { error: error.message, stack: error.stack, path: request.url, method: request.method, requestId: (request as any).requestId });
        }
        reply.status(statusCode).send({ error: isClientError ? error.message : 'Internal Server Error', statusCode, requestId: (request as any).requestId });
    });

    // Graceful shutdown
    fastify.addHook('onClose', async () => {
        Logger.info('Graceful shutdown initiated...');
        const { WooService } = await import('./services/woo');
        await QueueFactory.closeQueues();
        Logger.info('BullMQ queues closed.');
        WooService.destroyAgents();
        Logger.info('HTTP agent pools destroyed.');
        await prisma.$disconnect();
        Logger.info('Prisma disconnected.');
    });

    return fastify;
}

let server: http.Server;
let io: import('socket.io').Server | undefined;

async function initializeApp() {
    const app = await build();
    server = app.server;
    const { io: socketIo, chatService } = await initializeSocketIO(server, app);
    io = socketIo;
    const disposeEvents = subscribeEventBus(chatService, automationEngine);
    fastify.addHook('onClose', async () => { disposeEvents(); });
    setupSocketHandlers(io);
    return app;
}

const appPromise = initializeApp();

export { fastify, server, io, automationEngine, appPromise };
