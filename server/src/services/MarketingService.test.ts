import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MarketingService } from './MarketingService';
import { EmailDeferredError } from './emailSendLifecycle';
import { getDefaultEmailAccount } from '../utils/getDefaultEmailAccount';
import { campaignSubjectVariant } from '../utils/marketingExperiment';

// Define mocks using vi.hoisted to allow access inside vi.mock factory
const mocks = vi.hoisted(() => ({
    queue: { add: vi.fn(), getJob: vi.fn() },
    prisma: {
        marketingCampaign: {
            findFirst: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn(),
            create: vi.fn(),
            deleteMany: vi.fn(),
            findMany: vi.fn(),
        },
        wooCustomer: {
            findMany: vi.fn(),
            count: vi.fn(),
        },
        wooProduct: {
            findMany: vi.fn(),
        },
        account: {
            findFirst: vi.fn(),
        },
        emailTemplate: {
            findMany: vi.fn(),
            update: vi.fn(),
            create: vi.fn(),
            deleteMany: vi.fn(),
        },
        marketingAutomation: {
            findMany: vi.fn(),
            findFirst: vi.fn(),
            update: vi.fn(),
            create: vi.fn(),
            deleteMany: vi.fn(),
        },
        automationEnrollment: {
            groupBy: vi.fn(),
        },
        automationRunEvent: {
            findMany: vi.fn(),
        },
        automationGoalEvent: {
            findMany: vi.fn().mockResolvedValue([]),
        },
        campaignEvent: {
            findMany: vi.fn().mockResolvedValue([]),
        }
    },
    emailService: {
        sendEmail: vi.fn().mockResolvedValue({ id: 'msg-1' }),
    },
    emailAccount: {
        id: 'email-account-1',
    },
    campaignTrackingService: {
        trackSend: vi.fn().mockResolvedValue(undefined),
    },
    logger: {
        warn: vi.fn(),
        info: vi.fn(),
        debug: vi.fn(),
        error: vi.fn(),
    },
    segmentService: {
        getCustomerIdsInSegment: vi.fn(),
        getSegmentCount: vi.fn(),
        iterateCustomersInSegment: vi.fn(),
    }
}));

vi.mock('../utils/prisma', () => ({
    prisma: mocks.prisma,
}));
vi.mock('./queue/QueueFactory', () => ({
    QUEUES: { CAMPAIGNS: 'campaign-send' }, QueueFactory: { getQueue: () => mocks.queue }
}));

vi.mock('../utils/logger', () => ({
    Logger: mocks.logger,
}));

vi.mock('./SegmentService', () => {
    // Must return an object with a SegmentService property that is constructable
    return {
        SegmentService: class {
            getCustomerIdsInSegment = mocks.segmentService.getCustomerIdsInSegment;
            getSegmentCount = mocks.segmentService.getSegmentCount;
            iterateCustomersInSegment = mocks.segmentService.iterateCustomersInSegment;
        }
    };
});

vi.mock('../utils/getDefaultEmailAccount', () => ({
    getDefaultEmailAccount: vi.fn(async () => mocks.emailAccount),
}));

vi.mock('./EmailService', () => ({
    EmailService: class {
        sendEmail = mocks.emailService.sendEmail;
    }
}));

vi.mock('./CampaignTrackingService', () => ({
    campaignTrackingService: mocks.campaignTrackingService,
}));
// These tests isolate batching/rendering. Eligibility and readiness have their
// own tests with actual rules and database-scoped fixtures.
vi.mock('./MarketingAudienceService', () => ({ MarketingAudienceService: class { async exclusions(_accountId: string, rows: unknown[]) { return rows.map(() => null); } } }));
vi.mock('../utils/marketingReadiness', () => ({ assertBroadcastReady: vi.fn() }));

describe('MarketingService Optimization', () => {
    let marketingService: MarketingService;

    beforeEach(() => {
        marketingService = new MarketingService();
        vi.clearAllMocks();
        mocks.prisma.wooCustomer.findMany.mockReset();
        // Default: campaign.update resolves (called twice: SENDING + SENT)
        mocks.prisma.marketingCampaign.update.mockResolvedValue({});
        mocks.prisma.account.findFirst.mockResolvedValue({ wooUrl: 'https://shop.test', domain: null, currency: 'GBP' });
        mocks.prisma.wooProduct.findMany.mockResolvedValue([]);
        mocks.emailService.sendEmail.mockReset().mockResolvedValue({ messageId: 'message' });
    });

    it('keeps the previous schedule intact when queue admission fails', async () => {
        const original = { id: 'campaign', accountId: 'account', status: 'SCHEDULED', dispatchJobId: 'original',
            subject: 'Hello', content: 'Body', scheduledAt: new Date(Date.now() + 60_000), scheduleTimezone: 'UTC' };
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue(original);
        mocks.prisma.marketingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mocks.queue.add.mockRejectedValueOnce(new Error('offline'));
        await expect(marketingService.scheduleCampaign('campaign', 'account', new Date(Date.now() + 120_000))).rejects.toThrow('offline');
        const jobId = mocks.queue.add.mock.calls[0][2].jobId;
        expect(jobId).not.toContain(':');
        expect(mocks.queue.getJob).not.toHaveBeenCalled();
        expect(mocks.prisma.marketingCampaign.updateMany).toHaveBeenLastCalledWith({
            where: { id: 'campaign', accountId: 'account', status: 'SCHEDULED', dispatchJobId: jobId },
            data: { status: 'SCHEDULED', scheduledAt: original.scheduledAt, scheduleTimezone: 'UTC', dispatchJobId: 'original' }
        });
    });

    it('only fails the current send after sender lookup exhausts retries', async () => {
        mocks.prisma.marketingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({ status: 'SENDING', subject: 'Subject', content: 'Body' });
        vi.mocked(getDefaultEmailAccount).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
        await expect(marketingService.runCampaignJob('campaign', 'account', 'current', false)).rejects.toThrow('sending-capable');
        expect(mocks.prisma.marketingCampaign.updateMany).toHaveBeenCalledTimes(1);
        await expect(marketingService.runCampaignJob('campaign', 'account', 'current', true)).rejects.toThrow('sending-capable');
        expect(mocks.prisma.marketingCampaign.updateMany).toHaveBeenLastCalledWith({
            where: { id: 'campaign', accountId: 'account', status: 'SENDING', dispatchJobId: 'current' },
            data: { status: 'FAILED', scheduledAt: null }
        });
        mocks.prisma.marketingCampaign.updateMany.mockResolvedValueOnce({ count: 0 });
        await marketingService.runCampaignJob('campaign', 'account', 'superseded', true);
        expect(mocks.prisma.marketingCampaign.findFirst).toHaveBeenCalledTimes(2);
        expect(mocks.emailService.sendEmail).not.toHaveBeenCalled();
    });

    it('reconciles an orphan schedule without automatically sending overdue mail', async () => {
        const row = { id: 'campaign', accountId: 'account', status: 'SCHEDULED', dispatchJobId: null, updatedAt: new Date(0) };
        mocks.prisma.marketingCampaign.findMany.mockResolvedValueOnce([{ ...row, sentCount: 0 }]);
        mocks.prisma.marketingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mocks.queue.getJob.mockResolvedValueOnce(undefined);
        await marketingService.reconcileCampaignJobs();
        expect(mocks.prisma.marketingCampaign.updateMany).toHaveBeenCalledWith({
            where: row, data: { status: 'FAILED', scheduledAt: null }
        });
        expect(mocks.queue.add).not.toHaveBeenCalled();
    });

    it('reports unverifiable legacy sends and mismatched queued jobs without modifying them', async () => {
        const base = { accountId: 'account', dispatchJobId: null, updatedAt: new Date(0), sentCount: 0 };
        mocks.prisma.marketingCampaign.findMany.mockResolvedValueOnce([
            { ...base, id: 'sending', status: 'SENDING' },
            { ...base, id: 'deferred', status: 'DEFERRED' },
            { ...base, id: 'scheduled', status: 'SCHEDULED' },
        ]);
        mocks.queue.getJob.mockResolvedValueOnce({
            data: { accountId: 'other', campaignId: 'scheduled' }, getState: async () => 'completed'
        });
        expect(await marketingService.reconcileCampaignJobs()).toMatchObject({ needsReview: 3, changed: 0 });
        expect(mocks.queue.getJob).toHaveBeenCalledTimes(1);
        expect(mocks.queue.add).not.toHaveBeenCalled();
        expect(mocks.prisma.marketingCampaign.updateMany).not.toHaveBeenCalled();
    });

    it('sends pinned A/B subjects and records their assignment with the logical email', async () => {
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({ id: 'campaign', subject: 'Subject A', subjectB: 'Subject B', content: '<p>Content</p>' });
        const emails = Array.from({ length: 100 }, (_, index) => `customer${index}@example.com`);
        const a = emails.find(email => campaignSubjectVariant('campaign', email) === 'A')!;
        const b = emails.find(email => campaignSubjectVariant('campaign', email) === 'B')!;
        mocks.prisma.wooCustomer.count.mockResolvedValue(2);
        mocks.prisma.wooCustomer.findMany.mockResolvedValue([{ id: 'a', email: a }, { id: 'b', email: b }]);
        await marketingService.sendCampaign('campaign', 'account');
        expect(mocks.emailService.sendEmail.mock.calls.map(call => [call[3], call[6].campaignVariant])).toEqual([['Subject A', 'A'], ['Subject B', 'B']]);
    });

    it('should fetch customers in batches using pagination (Optimized)', async () => {
        const accountId = 'acc-1';
        const campaignId = 'camp-1';
        const batchSize = 1000;

        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({
            id: campaignId,
            accountId,
            segmentId: null,
            subject: 'Hello {{customer.firstName}}',
            content: '<p>Body</p>'
        });

        // Mock count
        mocks.prisma.wooCustomer.count.mockResolvedValue(1005); // slightly more than one batch

        // Mock findMany for batches
        // 1st call: returns 1000
        // 2nd call: returns 5
        // 3rd call: returns 0 (break) or logic handles it

        const batch1 = new Array(1000).fill(0).map((_, i) => ({ id: `1-${i}`, email: `a${i}@b.com` }));
        const batch2 = new Array(5).fill(0).map((_, i) => ({ id: `2-${i}`, email: `c${i}@d.com` }));

        mocks.prisma.wooCustomer.findMany
            .mockResolvedValueOnce(batch1)
            .mockResolvedValueOnce(batch2)
            .mockResolvedValueOnce([]); // 3rd call empty? Or code stops because batch2 < batchSize

        await marketingService.sendCampaign(campaignId, accountId);

        // Verify count is called
        expect(mocks.prisma.wooCustomer.count).toHaveBeenCalledWith({
            where: { accountId, email: { not: '' } }
        });

        // Verify findMany called with take: 1000
        expect(mocks.prisma.wooCustomer.findMany).toHaveBeenCalledWith(expect.objectContaining({
            take: batchSize,
            orderBy: { id: 'asc' }
        }));

        // Verify multiple calls
        expect(mocks.prisma.wooCustomer.findMany).toHaveBeenCalledTimes(2); // Should be 2 because 2nd batch < batchSize, so loop breaks.
    });

    it.each(['test', 'send'])('campaign %s leaves delivery snapshot content blank without an order', async mode => {
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({
            id: 'campaign', accountId: 'a', subject: 'Update {{order.estimatedFulfilment}}',
            content: '<p>Hello</p>{{delivery_estimate heading:Delivery}}{{order.estimatedDelivery}}'
        });
        mocks.prisma.wooCustomer.count.mockResolvedValue(1);
        mocks.prisma.wooCustomer.findMany.mockResolvedValue([{ id: 'customer', email: 'customer@example.com' }]);
        if (mode === 'test') await marketingService.sendTestEmail('campaign', 'a', 'test@example.com');
        else await marketingService.sendCampaign('campaign', 'a');
        expect(mocks.emailService.sendEmail.mock.calls[0][3]).toBe('Update ');
        expect(mocks.emailService.sendEmail.mock.calls[0][4]).toBe('<p>Hello</p>');
    });

    it('should use SegmentService iterator when segmentId is present', async () => {
        const accountId = 'acc-1';
        const campaignId = 'camp-2';
        const segmentId = 'seg-1';

        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({
            id: campaignId,
            accountId,
            segmentId,
            subject: 'Hello {{customer.firstName}}',
            content: '<p>Body</p>'
        });

        mocks.segmentService.getSegmentCount.mockResolvedValue(500);

        // Mock async iterator
        async function* mockIterator() {
            yield [{ id: 's1', email: 's@s.com' }];
        }

        mocks.segmentService.iterateCustomersInSegment.mockReturnValue(mockIterator());

        await marketingService.sendCampaign(campaignId, accountId);

        expect(mocks.segmentService.getSegmentCount).toHaveBeenCalledWith(accountId, segmentId);
        expect(mocks.segmentService.iterateCustomersInSegment).toHaveBeenCalledWith(accountId, segmentId, 1000);
    });

    it('defers a campaign instead of skipping the remaining recipients at quota exhaustion', async () => {
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({ id: 'campaign', subject: 'Hello', content: '<p>Body</p>' });
        mocks.prisma.wooCustomer.count.mockResolvedValue(2);
        mocks.prisma.wooCustomer.findMany.mockResolvedValue([{ id: '1', email: 'one@test.com' }, { id: '2', email: 'two@test.com' }]);
        const retryAt = new Date(Date.now() + 86_400_000);
        mocks.emailService.sendEmail.mockResolvedValueOnce({ messageId: 'one' }).mockRejectedValueOnce(new EmailDeferredError(retryAt));
        await expect(marketingService.sendCampaign('campaign', 'account')).rejects.toBeInstanceOf(EmailDeferredError);
        expect(mocks.prisma.marketingCampaign.update).toHaveBeenLastCalledWith({ where: { id: 'campaign' }, data: { status: 'DEFERRED', sentCount: 1, scheduledAt: retryAt } });
        expect(mocks.emailService.sendEmail.mock.calls[1][6]).toMatchObject({ idempotencyKey: 'campaign:campaign:two@test.com' });
    });

    it('records partial delivery instead of declaring a campaign fully sent', async () => {
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({ id: 'campaign', subject: 'Hello', content: '<p>Body</p>' });
        mocks.prisma.wooCustomer.count.mockResolvedValue(2);
        mocks.prisma.wooCustomer.findMany.mockResolvedValue([{ id: '1', email: 'one@test.com' }, { id: '2', email: 'two@test.com' }]);
        mocks.emailService.sendEmail.mockResolvedValueOnce({ messageId: 'one', deduplicated: true }).mockRejectedValueOnce(new Error('Mailbox unavailable'));
        await marketingService.sendCampaign('campaign', 'account');
        expect(mocks.prisma.marketingCampaign.update).toHaveBeenLastCalledWith({ where: { id: 'campaign' }, data: { status: 'PARTIAL', sentCount: 1 } });
        expect(mocks.campaignTrackingService.trackSend).not.toHaveBeenCalled();
    });

    it('counts completed flows only when a contact action completed', async () => {
        mocks.prisma.marketingAutomation.findMany.mockResolvedValue([
            {
                id: 'automation-1',
                accountId: 'acc-1',
                name: 'Care Guide',
                flowDefinition: {
                    nodes: [
                        { id: 'send-email', data: { config: { actionType: 'SEND_EMAIL' } } },
                        { id: 'exit-flow', data: { config: { actionType: 'EXIT' } } }
                    ],
                    edges: []
                }
            }
        ]);
        mocks.prisma.automationEnrollment.groupBy
            .mockResolvedValueOnce([{ automationId: 'automation-1', status: 'COMPLETED', _count: 3 }])
            .mockResolvedValueOnce([]);
        mocks.prisma.automationRunEvent.findMany
            .mockResolvedValueOnce([
                {
                    automationId: 'automation-1',
                    enrollmentId: 'condition-only',
                    outcome: 'true',
                    metadata: { nodeType: 'CONDITION' }
                },
                {
                    automationId: 'automation-1',
                    enrollmentId: 'action-completed',
                    nodeId: 'send-email',
                    outcome: 'EMAIL_SENT',
                    metadata: { nodeType: 'ACTION' }
                },
                {
                    automationId: 'automation-1',
                    enrollmentId: 'action-completed',
                    nodeId: 'exit-flow',
                    outcome: 'NEXT',
                    metadata: { nodeType: 'ACTION' }
                },
                {
                    automationId: 'automation-1',
                    enrollmentId: 'exit-only',
                    nodeId: 'exit-flow',
                    outcome: 'NEXT',
                    metadata: { nodeType: 'ACTION' }
                },
                {
                    automationId: 'automation-1',
                    enrollmentId: 'action-skipped',
                    nodeId: 'send-email',
                    outcome: 'EMAIL_SKIPPED',
                    metadata: { nodeType: 'ACTION' }
                }
            ])
            .mockResolvedValueOnce([]);
        mocks.prisma.automationGoalEvent.findMany.mockResolvedValue([]);

        const result = await marketingService.listAutomations('acc-1');

        expect(result[0].metrics.completedInFlow).toBe(1);
        expect(mocks.prisma.automationRunEvent.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
            where: expect.objectContaining({
                eventType: 'NODE_EXECUTED',
                enrollment: { status: 'COMPLETED' },
                NOT: [
                    { outcome: { contains: 'SKIPPED', mode: 'insensitive' } },
                    { outcome: { contains: 'FAILED', mode: 'insensitive' } },
                    { outcome: 'EMAIL_NOT_CONFIGURED' }
                ]
            })
        }));
    });

    it('combines email purchase attribution and goals once per flow/order', async () => {
        mocks.prisma.marketingAutomation.findMany.mockResolvedValue([
            { id: 'flow-1' }, { id: 'flow-2' }, { id: 'empty-flow' }
        ]);
        mocks.prisma.automationEnrollment.groupBy.mockResolvedValue([]);
        mocks.prisma.automationRunEvent.findMany.mockResolvedValue([]);
        mocks.prisma.campaignEvent.findMany.mockResolvedValueOnce([
            { campaignId: 'flow-1', orderId: 'order-1', revenue: 100 },
            { campaignId: 'flow-1', orderId: 'order-1', revenue: 100 },
            { campaignId: 'flow-1', orderId: 'order-2', revenue: 50 },
            { campaignId: 'flow-1', orderId: null, revenue: 5 }
        ]);
        mocks.prisma.automationGoalEvent.findMany.mockResolvedValueOnce([
            { automationId: 'flow-1', orderId: 'order-1', revenue: '100.00' },
            { automationId: 'flow-1', orderId: 'order-3', revenue: '25.50' },
            { automationId: 'flow-1', orderId: 'order-3', revenue: '25.50' },
            { automationId: 'flow-1', orderId: null, revenue: '10.00' },
            { automationId: 'flow-2', orderId: 'order-1', revenue: '100.00' }
        ]);

        const result = await marketingService.listAutomations('acc-1');

        expect(result.map(flow => flow.metrics.revenue)).toEqual([190.5, 100, 0]);
        expect(mocks.prisma.campaignEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                accountId: 'acc-1', campaignId: { in: ['flow-1', 'flow-2', 'empty-flow'] },
                campaignType: 'automation', eventType: 'purchase', createdAt: undefined,
                revenue: { not: null }
            }
        }));
    });

    it('filters activity and revenue by period without hiding older flows', async () => {
        mocks.prisma.marketingAutomation.findMany.mockResolvedValue([{ id: 'flow-1' }]);
        mocks.prisma.automationEnrollment.groupBy.mockResolvedValue([]);
        mocks.prisma.automationRunEvent.findMany.mockResolvedValue([]);
        const before = Date.now();
        const result = await marketingService.listAutomations('acc-1', 30);
        const range = mocks.prisma.campaignEvent.findMany.mock.calls.at(-1)![0].where.createdAt;

        expect(range.gte.getTime()).toBeGreaterThanOrEqual(before - 30 * 86_400_000);
        expect(range.lte.getTime()).toBeLessThanOrEqual(Date.now());
        expect(range.lte.getTime() - range.gte.getTime()).toBe(30 * 86_400_000);
        expect(mocks.prisma.marketingAutomation.findMany).toHaveBeenLastCalledWith({
            where: { accountId: 'acc-1' }, orderBy: { createdAt: 'desc' }
        });
        for (const call of mocks.prisma.automationEnrollment.groupBy.mock.calls.slice(-2)) {
            expect(call[0].where).toMatchObject({ accountId: 'acc-1', enteredAt: range });
        }
        for (const call of mocks.prisma.automationRunEvent.findMany.mock.calls.slice(-2)) {
            expect(call[0].where).toMatchObject({ accountId: 'acc-1', createdAt: range });
        }
        expect(mocks.prisma.automationGoalEvent.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
            where: expect.objectContaining({ accountId: 'acc-1', createdAt: range })
        }));
        expect(result).toHaveLength(1);
    });

    it('loads dynamic products once for the whole campaign', async () => {
        const accountId = 'acc-1';
        mocks.prisma.marketingCampaign.findFirst.mockResolvedValue({
            id: 'camp-products', accountId, segmentId: null, subject: 'New arrivals',
            content: '{{new_products count:3 columns:1 showButton:true}}',
        });
        mocks.prisma.wooCustomer.count.mockResolvedValue(2);
        mocks.prisma.wooCustomer.findMany.mockResolvedValueOnce([
            { id: 'one', email: 'one@example.com' },
            { id: 'two', email: 'two@example.com' },
        ]);

        await marketingService.sendCampaign('camp-products', accountId);

        expect(mocks.prisma.wooProduct.findMany).toHaveBeenCalledTimes(1);
        expect(mocks.emailService.sendEmail).toHaveBeenCalledTimes(2);
    });
});
