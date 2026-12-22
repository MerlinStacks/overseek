import { beforeEach, expect, it, vi } from 'vitest';
import { AutomationEngine } from '../AutomationEngine';

const m = vi.hoisted(() => ({
    query: vi.fn(), findUnique: vi.fn(), set: vi.fn(), eval: vi.fn(),
    addBulk: vi.fn(), getJobCounts: vi.fn(), completeEnrollment: vi.fn(),
}));
vi.mock('../../utils/prisma', () => ({ prisma: { $queryRaw: m.query, automationEnrollment: { findUnique: m.findUnique } } }));
vi.mock('../../utils/redis', () => ({ redisClient: { set: m.set, eval: m.eval } }));
vi.mock('../queue/QueueFactory', () => ({ QUEUES: { AUTOMATIONS: 'queue' }, QueueFactory: { getQueue: () => m } }));
vi.mock('../AutomationEnrollmentService', () => ({ automationEnrollmentService: { completeEnrollment: m.completeEnrollment } }));
vi.mock('../automation/NodeExecutor', () => ({ NodeExecutor: class {} }));
vi.mock('../../utils/logger', () => ({ Logger: { warn: vi.fn(), debug: vi.fn() } }));

const nextRunAt = new Date('2026-01-01T00:00:00Z');
beforeEach(() => {
    vi.resetAllMocks();
    m.getJobCounts.mockResolvedValue({ waiting: 498, prioritized: 1 });
    m.query.mockResolvedValue([{ id: 'a', nextRunAt }, { id: 'b', nextRunAt }]);
    m.set.mockResolvedValue('OK');
});

it('respects queue capacity and retries the same page after ambiguous bulk admission', async () => {
    const engine = new AutomationEngine();
    m.getJobCounts.mockResolvedValueOnce({ waiting: 500 });
    await engine.runTicker();
    expect(m.query).not.toHaveBeenCalled();
    m.addBulk.mockRejectedValueOnce(new Error('timeout'));
    await expect(engine.runTicker()).rejects.toThrow('timeout');
    await Promise.all([engine.runTicker(), engine.runTicker()]);
    expect(m.addBulk).toHaveBeenCalledTimes(2);
    expect(m.addBulk.mock.calls[0][0]).toEqual([expect.objectContaining({
        opts: expect.objectContaining({ jobId: `automation-enrollment:a:${nextRunAt.getTime()}` }),
    })]);
    expect(m.addBulk.mock.calls[1]).toEqual(m.addBulk.mock.calls[0]);
    expect(m.query.mock.calls[1][0].text).toEqual(m.query.mock.calls[0][0].text);
});

it('does not run a newer occurrence for an obsolete job even when both are overdue', async () => {
    const engine = new AutomationEngine();
    m.findUnique.mockResolvedValue({ status: 'ACTIVE', currentNodeId: 'removed', nextRunAt,
        automation: { status: 'ACTIVE', isActive: true, flowDefinition: { nodes: [] } } });
    await engine.processEnrollment('a', '2025-01-01T00:00:00.000Z');
    expect(m.completeEnrollment).not.toHaveBeenCalled();
    expect(m.eval).toHaveBeenCalledOnce();
    await engine.processEnrollment('a', nextRunAt.toISOString());
    expect(m.completeEnrollment).toHaveBeenCalledOnce();
});
