import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFlowInsights } from './useFlowInsights';

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('defers history until Insights and keeps valid enrollments when other reads are malformed', async () => {
    const enrollment = { id: '1', email: 'demo@example.test', status: 'ACTIVE' };
    const fetch = vi.fn(async (path: string) => Response.json(path.includes('/enrollments') ? [enrollment] : {}));
    vi.stubGlobal('fetch', fetch);
    const { result, rerender } = renderHook(show => useFlowInsights('flow', 'account', 'token', show), { initialProps: false });
    await waitFor(() => expect(result.current.analytics).toBeNull());
    expect(fetch).toHaveBeenCalledTimes(1);
    rerender(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.historyUnavailable).toBe(true);
    expect(result.current.recentEnrollments).toEqual([enrollment]);
    expect(fetch).toHaveBeenCalledTimes(3);
});

it('ignores late analytics after an account change even when fetch ignores cancellation', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const analytics = {
        enrollments: { active: 1, completed: 0, cancelled: 0, total: 1 },
        email: { sends: 0, opens: 0, clicks: 0, unsubscribes: 0 },
        goals: { conversions: 0, revenue: 0 },
        execution: { sent: 0, skipped: 0, failed: 0, waiting: 0, cooldownBlocked: 0,
            quietHoursBlocked: 0, frequencyCapped: 0, duplicateEnrollments: 0, recoveredOrders: 0 },
    };
    const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json(analytics));
    vi.stubGlobal('fetch', fetch);
    const { result, rerender } = renderHook(id => useFlowInsights('flow', id, 'token', false), { initialProps: 'a' });
    rerender('b');
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await waitFor(() => expect(result.current.analytics).toEqual(analytics));
    await act(async () => finish(Response.json({ ...analytics, goals: { conversions: 1, revenue: 99 } })));
    expect(result.current.analytics?.goals.revenue).toBe(0);
});
