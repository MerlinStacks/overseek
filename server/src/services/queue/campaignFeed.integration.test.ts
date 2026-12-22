import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Queue, QueueEvents, Worker } from 'bullmq';
import Fastify from 'fastify';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { MarketingService } from '../MarketingService';
import feedsRoutes from '../../routes/feeds';

// Opt in with a disposable loopback Redis. Use isolated queue names even there.
const port = Number(process.env.TEST_BULLMQ_PORT);
const connection = { host: '127.0.0.1', port };
const queues = new Map<string, Queue>();
vi.mock('./QueueFactory', () => ({
    QUEUES: { CAMPAIGNS: 'campaign', FEED_OPTIMIZE: 'feed' },
    QueueFactory: { getQueue: (name: string) => queues.get(name) }
}));
const db = vi.hoisted(() => ({ findFirst: vi.fn(), updateMany: vi.fn() }));
vi.mock('../../utils/prisma', () => ({ prisma: { marketingCampaign: db } }));
vi.mock('../../middleware/auth', () => ({ requireAuthFastify: async (req: any) => { req.accountId = req.headers['x-account-id']; } }));
vi.mock('../../utils/accountFeatures', () => ({ isAccountFeatureEnabled: async () => true }));
vi.mock('../feedHealth', () => ({ getFeedHealth: vi.fn() }));
vi.mock('../feedMapping', () => ({ FEED_FEATURE_KEY: 'feed', FeedMappingService: {
    parseChannel: (channel: string) => channel, getMaxBulkOptimizeRows: async () => 50
} }));
vi.mock('../SegmentService', () => ({ SegmentService: class {} }));
vi.mock('../EmailService', () => ({ EmailService: class {} }));
vi.mock('../CampaignTrackingService', () => ({ campaignTrackingService: {} }));
vi.mock('../AutomationAnalyticsService', () => ({ automationAnalyticsService: {} }));
vi.mock('../MergeTagResolver', () => ({ resolveMergeTags: vi.fn() }));
vi.mock('../../utils/getDefaultEmailAccount', () => ({ getDefaultEmailAccount: async () => null }));

describe.skipIf(!port)('campaign and feed BullMQ admission', () => {
    function createQueue(key: string) {
        const queue = new Queue(`${key}-${randomUUID()}`, { connection });
        queues.set(key, queue);
        return queue;
    }
    afterAll(async () => {
        for (const queue of queues.values()) {
            await queue.obliterate({ force: true });
            await queue.close();
        }
    });

    it('replaces the delayed job, cancels it, and allows retry after terminal sender failure', async () => {
        const queue = createQueue('campaign');
        const service = new MarketingService();
        const campaign = { id: randomUUID(), accountId: 'a', status: 'DRAFT', subject: 'Test',
            content: '<a href="{{unsubscribe_url}}">Leave</a>', dispatchJobId: null as string | null };
        db.findFirst.mockImplementation(async () => ({ ...campaign }));
        db.updateMany.mockImplementation(async ({ data }) => {
            Object.assign(campaign, data);
            return { count: 1 };
        });
        await service.scheduleCampaign(campaign.id, 'a', new Date(Date.now() + 120_000));
        await service.scheduleCampaign(campaign.id, 'a', new Date(Date.now() + 180_000));
        expect((await queue.getDelayed()).map(job => job.id)).toEqual([campaign.dispatchJobId]);
        await service.unscheduleCampaign(campaign.id, 'a');
        expect(await queue.getDelayedCount()).toBe(0);
        const { jobId } = await service.enqueueCampaignSend(campaign.id, 'a');
        const events = new QueueEvents(queue.name, { connection });
        const worker = new Worker(queue.name, async job => service.runCampaignJob(
            job.data.campaignId, job.data.accountId, job.id!, job.attemptsMade + 1 >= job.opts.attempts!
        ), { connection });
        try {
            const job = await queue.getJob(jobId!);
            await expect(job!.waitUntilFinished(events, 25_000)).rejects.toThrow('sending-capable');
            expect((await queue.getJob(jobId!))?.attemptsMade).toBe(3);
            expect(campaign.status).toBe('FAILED');
            await worker.pause();
            expect((await service.enqueueCampaignSend(campaign.id, 'a')).queued).toBe(true);
            expect(campaign.dispatchJobId).not.toBe(jobId);
        } finally {
            await worker.close();
            await events.close();
        }
    }, 30_000);

    it.skipIf(!process.env.TEST_CAMPAIGN_DATABASE_URL)('admits one concurrent send against PostgreSQL and fences the replaced job', async () => {
        const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.TEST_CAMPAIGN_DATABASE_URL }) });
        const queue = queues.get('campaign') ?? createQueue('campaign');
        const service = new MarketingService();
        const accountId = randomUUID();
        const id = randomUUID();
        try {
            await client.account.create({ data: {
                id: accountId, name: 'Admission test', wooUrl: `https://${accountId}.test`, wooConsumerKey: '', wooConsumerSecret: '',
                marketingCampaigns: { create: { id, name: 'Test', subject: 'Test', content: '<a href="{{unsubscribe_url}}">Leave</a>' } }
            } });
            db.findFirst.mockImplementation(args => client.marketingCampaign.findFirst(args));
            db.updateMany.mockImplementation(args => client.marketingCampaign.updateMany(args));
            const read = () => client.marketingCampaign.findUniqueOrThrow({ where: { id } });
            await service.scheduleCampaign(id, accountId, new Date(Date.now() + 120_000));
            const scheduled = await read();
            const results = await Promise.all([service.enqueueCampaignSend(id, accountId), service.enqueueCampaignSend(id, accountId)]);
            const winners = results.filter(result => result.queued);
            expect(winners).toHaveLength(1);
            const jobId = winners[0].jobId!;
            expect(await queue.getJob(scheduled.dispatchJobId!)).toBeUndefined();
            expect((await queue.getJob(jobId))?.data).toEqual({ campaignId: id, accountId });
            const send = vi.spyOn(service, 'sendCampaign').mockRejectedValue(new Error('unexpected send'));
            await service.runCampaignJob(id, accountId, scheduled.dispatchJobId!, true);
            expect(send).not.toHaveBeenCalled();
            expect(await read()).toMatchObject({ status: 'SENDING', dispatchJobId: jobId });
        } finally {
            db.findFirst.mockReset();
            db.updateMany.mockReset();
            await client.account.deleteMany({ where: { id: accountId } }).finally(() => client.$disconnect());
        }
    });

    it('completes feed jobs and restricts status to the owning account and channel', async () => {
        const queue = createQueue('feed');
        const app = Fastify();
        await app.register(feedsRoutes);
        const events = new QueueEvents(queue.name, { connection });
        const worker = new Worker(queue.name, async job => ({ processed: job.data.rows.length }), { connection });
        try {
            const headers = { 'x-account-id': 'a' };
            const url = '/google/rows/optimize-bulk';
            const response = await app.inject({ method: 'POST', url, headers, payload: { fields: ['title'], rows: [{ wooId: 1 }] } });
            expect(response.statusCode).toBe(202);
            const { jobId } = response.json();
            await (await queue.getJob(jobId))!.waitUntilFinished(events, 3000);
            const status = `${url}/${jobId}`;
            expect((await app.inject({ url: status, headers })).json()).toMatchObject({ state: 'completed', result: { processed: 1 } });
            expect((await app.inject({ url: status, headers: { 'x-account-id': 'b' } })).statusCode).toBe(403);
            expect((await app.inject({ url: status.replace('google', 'meta'), headers })).statusCode).toBe(403);
        } finally {
            await worker.close();
            await events.close();
            await app.close();
        }
    });

    it.skipIf(!process.env.TEST_CAMPAIGN_DATABASE_URL)('fences queued legacy sends across a schedule change and partial delivery', async () => {
        const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.TEST_CAMPAIGN_DATABASE_URL }) });
        const queue = queues.get('campaign') ?? createQueue('campaign');
        const service = new MarketingService();
        const accountId = randomUUID();
        const id = randomUUID();
        const jobId = `campaign-send:${id}:${Date.now()}`;
        try {
            await client.account.create({ data: {
                id: accountId, name: 'Legacy fixture', wooUrl: 'https://example.invalid', wooConsumerKey: '', wooConsumerSecret: '',
                marketingCampaigns: { create: { id, name: 'Old', subject: 'Old', content: 'Body',
                    status: 'SCHEDULED', scheduledAt: new Date(Date.now() + 60_000) } }
            } });
            db.updateMany.mockImplementation(args => client.marketingCampaign.updateMany(args));
            const send = vi.spyOn(service, 'sendCampaign').mockResolvedValue({ success: true, count: 1 });
            await queue.add('campaign', { accountId, campaignId: id }, { jobId });
            const legacy = await queue.getJob(jobId);
            expect(legacy!.id).toBe(jobId);
            await service.runCampaignJob(id, accountId, legacy!.id!, true);
            await service.runCampaignJob(id, accountId, `campaign-scheduled:${id}`, true);
            await client.marketingCampaign.update({ where: { id }, data: { status: 'SENDING', scheduledAt: null, sentCount: 1 } });
            await service.runCampaignJob(id, accountId, jobId, true);
            expect(send).not.toHaveBeenCalled();
            await client.marketingCampaign.update({ where: { id }, data: { sentCount: 0 } });
            await service.runCampaignJob(id, accountId, jobId, true);
            expect(send).toHaveBeenCalledOnce();
            expect((await client.marketingCampaign.findUniqueOrThrow({ where: { id } })).dispatchJobId).toBe(jobId);
        } finally {
            db.updateMany.mockReset();
            await client.account.deleteMany({ where: { id: accountId } }).finally(() => client.$disconnect());
        }
    });
});
