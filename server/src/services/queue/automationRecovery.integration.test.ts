import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { Client } from 'pg';
import Redis from 'ioredis';
import { afterAll, beforeAll, expect, it, vi, describe } from 'vitest';

const port = Number(process.env.TEST_BULLMQ_PORT);
const connection = { host: '127.0.0.1', port };
const db = new Client({ connectionString: process.env.TEST_REPORT_DATABASE_URL });
let queue: Queue;
let locks: Redis;
vi.mock('./QueueFactory', () => ({ QUEUES: { AUTOMATIONS: 'test' }, QueueFactory: { getQueue: () => queue } }));
vi.mock('../../utils/prisma', () => ({ prisma: {
    $queryRaw: async (sql: { text: string; values: unknown[] }) => (await db.query(sql.text, sql.values)).rows,
} }));
vi.mock('../../utils/redis', () => ({ get redisClient() { return locks; } }));
vi.mock('../automation/NodeExecutor', () => ({ NodeExecutor: class {} }));
vi.mock('../AutomationEnrollmentService', () => ({ automationEnrollmentService: {} }));
vi.mock('../../utils/logger', () => ({ Logger: { debug: vi.fn(), warn: vi.fn() } }));

describe.skipIf(!port || !process.env.TEST_REPORT_DATABASE_URL)('automation recovery on PostgreSQL and BullMQ', () => {
    beforeAll(async () => {
        queue = new Queue(`automation-test-${randomUUID()}`, { connection });
        locks = new Redis(connection);
        await db.connect();
        await db.query(`
            CREATE TEMP TABLE "MarketingAutomation" (id text, "accountId" text, status text, "isActive" boolean);
            CREATE TEMP TABLE "AutomationEnrollment" (id text, "accountId" text, "automationId" text,
                status text, "nextRunAt" timestamp);
            INSERT INTO "MarketingAutomation" VALUES ('flow','a','ACTIVE',true), ('off','a','PAUSED',false);
            INSERT INTO "AutomationEnrollment" SELECT lpad(i::text,3,'0'),'a','flow','ACTIVE','2026-01-01'
                FROM generate_series(1,203) i;
            INSERT INTO "AutomationEnrollment" VALUES ('future','a','flow','ACTIVE','2100-01-01'),
                ('other','b','flow','ACTIVE','2025-01-01'), ('paused','a','off','ACTIVE','2025-01-01'),
                ('cancelled','a','flow','CANCELLED','2025-01-01');
        `);
    });
    afterAll(async () => {
        locks.disconnect();
        await db.end();
        await queue.obliterate({ force: true });
        await queue.close();
    });

    it('defers a locked occurrence without completing it or spending an attempt', async () => {
        const { processAutomationJob } = await import('../../workers/processAutomationJob');
        const { automationQueueService } = await import('../AutomationQueueService');
        const enrollmentId = randomUUID();
        const key = `automation:enrollment-lock:${enrollmentId}`;
        await locks.set(key, 'owner', 'EX', 60);
        const worker = new Worker(queue.name, processAutomationJob, { connection });
        try {
            await automationQueueService.enqueueEnrollment({ enrollmentId, runAt: new Date(0) });
            await vi.waitFor(async () => expect(await queue.getDelayedCount()).toBe(1));
            const [job] = await queue.getDelayed();
            expect(job.attemptsMade).toBe(0);
            expect(await locks.get(key)).toBe('owner');
            await job.remove();
        } finally {
            await worker.close();
            await locks.del(key);
        }
    });

    it('walks tied dates, wraps around, and leaves retained terminal jobs untouched', async () => {
        const { AutomationEngine } = await import('../AutomationEngine');
        const { automationQueueService } = await import('../AutomationQueueService');
        const runAt = new Date('2026-01-01T00:00:00Z');
        const worker = new Worker(queue.name, async job => {
            if (job.data.enrollmentId === '001') throw new Error('uncertain');
            return 'sent';
        }, { connection });
        try {
            for (const enrollmentId of ['001', '002']) {
                await automationQueueService.enqueueEnrollment({ enrollmentId, runAt });
                const job = await queue.getJob(`automation-enrollment:${enrollmentId}:${runAt.getTime()}`);
                const state = enrollmentId === '001' ? 'failed' : 'completed';
                await vi.waitFor(async () => expect(await job!.getState()).toBe(state), { timeout: 3000 });
            }
        } finally {
            await worker.close();
        }
        const engine = new AutomationEngine();
        await Promise.all([engine.runTicker(), new AutomationEngine().runTicker()]);
        expect(await queue.getWaitingCount()).toBe(98);
        await db.query(`DELETE FROM "AutomationEnrollment" WHERE id='100';
            INSERT INTO "AutomationEnrollment" VALUES ('late','a','flow','ACTIVE','2025-01-01')`);
        await engine.runTicker();
        await engine.runTicker();
        expect(await queue.getWaitingCount()).toBe(201);
        await engine.runTicker();
        expect(await queue.getWaitingCount()).toBe(202);
        expect(await queue.getFailedCount()).toBe(1);
        expect(await queue.getCompletedCount()).toBe(1);
        expect((await queue.getWaiting()).map(j => j.data.enrollmentId).sort()).toEqual([
            ...Array.from({ length: 201 }, (_, i) => String(i + 3).padStart(3, '0')), 'late'
        ]);
    }, 10000);
});
