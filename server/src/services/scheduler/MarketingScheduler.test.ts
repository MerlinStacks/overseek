import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../queue/QueueFactory', () => ({
    QueueFactory: {
        createQueue: vi.fn(() => ({ add: vi.fn() })),
        getQueue: vi.fn()
    }
}));

vi.mock('../../utils/logger', () => ({
    Logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

const prismaMocks = vi.hoisted(() => ({
    marketingAutomation: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
    analyticsSession: {
        findMany: vi.fn(),
        updateMany: vi.fn()
    }
}));

vi.mock('../../utils/prisma', () => ({ prisma: prismaMocks }));

const automationEngineMock = vi.hoisted(() => ({
    processTrigger: vi.fn(),
    runTicker: vi.fn()
}));

vi.mock('../AutomationEngine', () => ({
    automationEngine: {
        ...automationEngineMock
    }
}));

import { MarketingScheduler } from './MarketingScheduler';

describe('MarketingScheduler lifecycle ticker', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        MarketingScheduler.stop();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('checks lifecycle automations immediately on startup', () => {
        const lifecycleCheck = vi.spyOn(MarketingScheduler, 'checkLifecycleAutomations')
            .mockResolvedValue(undefined);

        MarketingScheduler.start();

        expect(lifecycleCheck).toHaveBeenCalledTimes(1);
    });

    it('shares a scan across thresholds, skips invalid windows and prevents overlapping ticks', async () => {
        vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
        prismaMocks.marketingAutomation.findMany.mockResolvedValue([30, 60, 'bad'].map(days => ({
            accountId: 'store', id: String(days), triggerConfig: { daysWithoutPurchase: days }
        })));
        prismaMocks.$queryRaw.mockResolvedValue([{
            wooId: 1, email: 'buyer@example.test', ordersCount: 2, totalSpent: '12.50',
            lastPurchaseAt: new Date('2026-04-02T00:00:00Z')
        }]);
        await Promise.all([MarketingScheduler.checkLifecycleAutomations(), MarketingScheduler.checkLifecycleAutomations()]);
        expect(prismaMocks.$queryRaw).toHaveBeenCalledTimes(1);
        expect(automationEngineMock.processTrigger).toHaveBeenCalledTimes(1);
        expect(automationEngineMock.processTrigger).toHaveBeenCalledWith('store', 'NO_PURCHASE_IN_X_DAYS',
            expect.objectContaining({ automationId: '30', daysSinceLastPurchase: 60,
                customer: expect.objectContaining({ totalSpent: 12.5 }) }));
    });

    it('allows a later scan after a database failure', async () => {
        prismaMocks.marketingAutomation.findMany.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
        await expect(MarketingScheduler.checkLifecycleAutomations()).rejects.toThrow('offline');
        await MarketingScheduler.checkLifecycleAutomations();
        expect(prismaMocks.marketingAutomation.findMany).toHaveBeenCalledTimes(2);
    });

    it('identifies abandoned-cart enrollments by analytics session ID', async () => {
        prismaMocks.analyticsSession.findMany.mockResolvedValue([{
            id: 'session-1',
            accountId: 'account-1',
            email: 'customer@example.com',
            wooCustomerId: null,
            cartValue: 12.41,
            cartItems: [],
            currency: 'GBP',
            currentPath: '/checkout',
            visitorId: 'visitor-1'
        }]);
        automationEngineMock.processTrigger.mockResolvedValue({ enrolled: 1 });
        prismaMocks.analyticsSession.updateMany.mockResolvedValue({ count: 1 });

        await MarketingScheduler.checkAbandonedCarts();

        expect(automationEngineMock.processTrigger).toHaveBeenCalledWith(
            'account-1',
            'ABANDONED_CART',
            expect.objectContaining({
                sessionId: 'session-1',
                visitorId: 'visitor-1'
            })
        );
        expect(prismaMocks.analyticsSession.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['session-1'] } },
            data: { abandonedNotificationSentAt: expect.any(Date) }
        });
    });
});
