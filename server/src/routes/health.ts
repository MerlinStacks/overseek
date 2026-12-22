/**
 * Health Check Route - Fastify Plugin
 * 
 * Provides health and readiness endpoints for monitoring.
 */

import { FastifyPluginAsync } from 'fastify';
import { prisma } from '../utils/prisma';
import { redisClient } from '../utils/redis';
import { esClient } from '../utils/elastic';
import { IndexingService } from '../services/search/IndexingService';
import { Logger } from '../utils/logger';
import { getLatestMemorySnapshot } from '../utils/memoryMonitor';
import { QueueFactory } from '../services/queue/QueueFactory';
import { sendOperationalAlert } from '../services/OperationalAlertService';

interface HealthStatus {
    status: 'healthy' | 'degraded' | 'unhealthy';
    timestamp: string;
    uptime: number;
    version: string;
    checks: {
        database: boolean;
        redis: boolean;
        elasticsearch: boolean;
    };
    runtime?: {
        memory: {
            heapUsedPct: number;
            rssMb: number;
            eventLoopLagP95Ms: number;
            eventLoopLagMeanMs: number;
            eventLoopLagMaxMs: number;
        };
        queues: Record<string, {
            waiting: number;
            active: number;
            delayed: number;
            failed: number;
            completed: number;
            paused: number;
            prioritized: number;
            backlog: number;
        }>;
    };
}

type QueueDepthSnapshot = NonNullable<HealthStatus['runtime']>['queues'];

function positiveEnvInt(name: string, fallback: number): number {
    const parsed = Number(process.env[name]);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function alertOnQueuePressure(queues: QueueDepthSnapshot): void {
    const failedThreshold = positiveEnvInt('OPERATIONAL_ALERT_QUEUE_FAILED_THRESHOLD', 10);
    const backlogThreshold = positiveEnvInt('OPERATIONAL_ALERT_QUEUE_BACKLOG_THRESHOLD', 500);

    for (const [queueName, queue] of Object.entries(queues)) {
        if (queue.failed >= failedThreshold) {
            sendOperationalAlert({
                severity: 'warning',
                category: 'queue',
                title: `[Queue] Failed jobs above threshold`,
                message: `${queueName} has ${queue.failed} failed jobs`,
                fingerprint: `queue:failed:${queueName}`,
                metadata: { queueName, threshold: failedThreshold, queue },
            });
        }

        if (queue.backlog >= backlogThreshold) {
            sendOperationalAlert({
                severity: 'warning',
                category: 'queue',
                title: `[Queue] Backlog above threshold`,
                message: `${queueName} has ${queue.backlog} queued jobs`,
                fingerprint: `queue:backlog:${queueName}`,
                metadata: { queueName, threshold: backlogThreshold, queue },
            });
        }
    }
}

const healthRoutes: FastifyPluginAsync = async (fastify) => {
    /**
     * GET /health
     * Basic health check - returns 200 if server is running.
     */
    fastify.get('/', async (_request, _reply) => {
        return {
            status: 'healthy',
            timestamp: new Date().toISOString(),
            uptime: process.uptime()
        };
    });

    /**
     * GET /health/ready
     * Readiness check - verifies all dependencies are connected.
     */
    fastify.get('/ready', async (_request, reply) => {
        const checks = {
            database: false,
            redis: false,
            elasticsearch: false
        };

        // Check database
        try {
            await prisma.$queryRaw`SELECT 1`;
            checks.database = true;
        } catch (error) {
            Logger.warn('[Health] Database check failed', { error });
        }

        // Check Redis
        try {
            await redisClient.ping();
            checks.redis = true;
        } catch (error) {
            Logger.warn('[Health] Redis check failed', { error });
        }

        // Check Elasticsearch
        try {
            const esHealth = await esClient.cluster.health({}, { requestTimeout: 2000, maxRetries: 0 });
            checks.elasticsearch = IndexingService.indicesReady && esHealth.status !== 'red' && !esHealth.timed_out;
        } catch (error) {
            Logger.warn('[Health] Elasticsearch check failed', { error });
        }

        const healthyCount = Object.values(checks).filter(Boolean).length;
        const allHealthy = healthyCount === 3;
        const allDown = healthyCount === 0;

        // Determine overall status
        let overallStatus: 'healthy' | 'degraded' | 'unhealthy';
        if (allHealthy) {
            overallStatus = 'healthy';
        } else if (allDown) {
            overallStatus = 'unhealthy';
        } else {
            overallStatus = 'degraded';
        }

        const status: HealthStatus = {
            status: overallStatus,
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            version: process.env.npm_package_version || '1.0.0',
            checks
        };

        if (overallStatus !== 'healthy') {
            sendOperationalAlert({
                severity: allDown ? 'critical' : 'warning',
                category: 'readiness',
                title: `[Health] Readiness ${overallStatus}`,
                message: `Dependency health check is ${overallStatus}`,
                fingerprint: `health:ready:${overallStatus}:${Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name).sort().join(',')}`,
                metadata: { checks, uptime: process.uptime() },
            });
        }

        try {
            const memory = getLatestMemorySnapshot();
            const queues = await QueueFactory.getQueueDepthSnapshot();
            alertOnQueuePressure(queues);
            status.runtime = {
                memory: {
                    heapUsedPct: memory.heapUsedPct,
                    rssMb: memory.rssMb,
                    eventLoopLagP95Ms: memory.eventLoopLagP95Ms,
                    eventLoopLagMeanMs: memory.eventLoopLagMeanMs,
                    eventLoopLagMaxMs: memory.eventLoopLagMaxMs,
                },
                queues
            };
        } catch (error) {
            Logger.warn('[Health] Runtime telemetry collection failed', { error });
        }

        // Return 503 if critical dependencies (database or redis) are down.
        // Allow 200 (degraded) if only Elasticsearch is still starting up.
        const criticalDown = !checks.database || !checks.redis;
        return reply.code(criticalDown ? 503 : 200).send(status);
    });

    /**
     * GET /health/live
     * Liveness check - simple ping for container orchestrators.
     */
    fastify.get('/live', async (_request, reply) => {
        return reply.code(200).send('OK');
    });

    /**
     * GET /health/version
     * App version check for PWA update detection.
     * Returns current server version and optional update metadata.
     */
    fastify.get('/version', async (_request, _reply) => {
        // Unknown is safer than inventing a new release every day. Production
        // frontend checks are served from its build manifest by nginx.
        const version = process.env.APP_VERSION || null;

        return {
            version,
            // Optional: Add release notes or feature highlights
            message: 'Latest improvements and bug fixes',
            features: [
                'Performance improvements',
                'Bug fixes and stability'
            ]
        };
    });

    /**
     * GET /health/memory
     * Returns latest process memory snapshot for operational monitoring.
     */
    fastify.get('/memory', async (_request, _reply) => {
        const snapshot = getLatestMemorySnapshot();
        return {
            status: 'healthy',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            memory: snapshot
        };
    });
};

export default healthRoutes;
