import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrders } from './useOrders';
import { useOrderAttributions } from './useOrderAttributions';

const m = vi.hoisted(() => ({
    account: { id: 'a' }, crossTab: vi.fn(), params: vi.fn(), fetch: vi.fn()
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'token' }) }));
vi.mock('../context/AccountContext', () => ({ useAccount: () => ({ currentAccount: m.account }) }));
vi.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams(), m.params] }));
vi.mock('../utils/productCrossTabEvents', () => ({ subscribeToCrossTabEvents: m.crossTab }));
vi.mock('../utils/printPicklist', () => ({ printPicklist: vi.fn() }));

const response = (body: unknown) => ({ ok: true, json: async () => body });
beforeEach(() => { vi.resetAllMocks(); vi.stubGlobal('fetch', m.fetch); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('orders request ownership', () => {
    it('ignores superseded cross-tab responses and their loading cleanup', async () => {
        const requests: Array<{ resolve: (value: unknown) => void; signal: AbortSignal }> = [];
        m.fetch.mockImplementation(async (url: string, options: RequestInit) => {
            if (url.endsWith('/tags')) return response({});
            if (url.endsWith('batch-attributions')) return response({ attributions: { 3: null } });
            return new Promise(resolve => requests.push({ resolve, signal: options.signal! }));
        });
        const { result } = renderHook(useOrders);
        await act(async () => m.crossTab.mock.calls[0][0]({ resource: 'order', accountId: 'a' }));
        await act(async () => result.current.setSelectedStatus('completed'));
        expect(requests[1].signal.aborted).toBe(true);
        await act(async () => requests[0].resolve(response({ orders: [{ id: 1 }], totalPages: 1 })));
        expect(result.current.isLoading).toBe(true);
        await act(async () => requests[2].resolve(response({ orders: [{ id: 3 }], totalPages: 8 })));
        await act(async () => requests[1].resolve(response({ orders: [{ id: 2 }], totalPages: 2 })));
        expect(result.current.orders).toEqual([{ id: 3 }]);
        expect(result.current.totalPages).toBe(8);
        expect(result.current.isLoading).toBe(false);
    });
});

describe('attribution recovery', () => {
    it('bounds transient retries, allows manual retry and caches only confirmed misses', async () => {
        m.fetch.mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ ok: false, status: 503 })
            .mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError(); } })
            .mockResolvedValueOnce(response({ attributions: { 5: null } }));
        const { result, rerender } = renderHook(() => useOrderAttributions([{ id: 5 }], 'a', 'token'));
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
        expect(m.fetch).toHaveBeenCalledTimes(3);
        expect(result.current.attributions[5]).toBeUndefined();
        expect(result.current.failedAttributions.has(5)).toBe(true);
        await act(async () => result.current.retryAttributions());
        rerender();
        expect(result.current.attributions[5]).toBeNull();
        expect(m.fetch).toHaveBeenCalledTimes(4);
    });

    it('chunks large pages and isolates identical IDs in different accounts', async () => {
        m.fetch.mockImplementation(async (_url, { body, headers }) => response({
            attributions: Object.fromEntries(JSON.parse(body).orderIds.map((id: number) => [id, { lastTouchSource: headers['X-Account-ID'] }]))
        }));
        const orders = Array.from({ length: 51 }, (_, i) => ({ id: i + 1 }));
        const { result, rerender } = renderHook(account => useOrderAttributions(orders, account, 'token'), { initialProps: 'a' });
        await act(async () => {});
        expect(m.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).orderIds.length)).toEqual([50, 1]);
        expect(result.current.attributions[51]?.lastTouchSource).toBe('a');
        await act(async () => rerender('b'));
        expect(result.current.attributions[51]?.lastTouchSource).toBe('b');
    });
});
