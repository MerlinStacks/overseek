import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerSegmentCard } from './CustomerSegmentCard';
import { useSegmentCounts } from './useSegmentCounts';

const mocks = vi.hoisted(() => ({ post: vi.fn(), accountId: 'tenant' }));
vi.mock('../../hooks/useApi', () => ({ useApi: () => ({ post: mocks.post, accountId: mocks.accountId, isReady: true }) }));

describe('Customer segment count cards', () => {
    const segment = { id: 'segment', name: 'High Value Customers', description: 'Spend over $500', criteria: { type: 'AND' as const, rules: [{ field: 'totalSpent', operator: 'gt', value: '500' }] }, _count: { campaigns: 0 } };
    beforeEach(() => { vi.resetAllMocks(); mocks.accountId = 'tenant'; });

    function setup(size = 1) {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const actions = { onEdit: vi.fn(), onDelete: vi.fn(), onPreview: vi.fn(), onAdvertising: vi.fn() };
        const segments = Array.from({ length: size }, (_, i) => ({ ...segment, id: `segment${i}` }));
        function Cards() {
            const counts = useSegmentCounts(segments);
            return <><button onClick={counts.refresh}>Refresh list</button>
                {segments.map(row => <CustomerSegmentCard key={row.id} segment={row} selected={false} count={counts.forSegment(row.id)} {...actions} />)}
            </>;
        }
        const result = render(<QueryClientProvider client={client}><Cards /></QueryClientProvider>);
        return { ...result, actions, client };
    }

    it('shows a formatted customer count prominently and removes noisy zero-campaign metadata', async () => {
        mocks.post.mockResolvedValue({ counts: { segment0: 1234 } });
        setup();
        expect(await screen.findByText('1,234')).toBeInTheDocument();
        expect(screen.getByText('matching customers')).toBeInTheDocument();
        expect(screen.getByText('Match all · 1 rule')).toBeInTheDocument();
        expect(screen.queryByText('0 Campaigns')).not.toBeInTheDocument();
        expect(mocks.post).toHaveBeenCalledWith('/api/segments/counts', { ids: ['segment0'] }, expect.anything());
    });
    it('distinguishes loading and true zero membership', async () => {
        let resolve!: (value: { counts: Record<string, number> }) => void;
        mocks.post.mockReturnValue(new Promise(done => { resolve = done; }));
        setup();
        expect(screen.getByText('Counting customers…')).toBeInTheDocument();
        expect(screen.queryByText('0')).not.toBeInTheDocument();
        resolve({ counts: { segment0: 0 } });
        expect(await screen.findByText('0')).toBeInTheDocument();
    });
    it('uses singular wording for one matching customer', async () => {
        mocks.post.mockResolvedValue({ counts: { segment0: 1 } });
        setup();
        expect(await screen.findByText('matching customer')).toBeInTheDocument();
    });
    it('does not report failed counts as zero, and can retry', async () => {
        mocks.post.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue({ counts: { segment0: 42 } });
        setup();
        expect(await screen.findByText('Count unavailable.')).toBeInTheDocument();
        expect(screen.queryByText('0')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Retry count' }));
        expect(await screen.findByText('42')).toBeInTheDocument();
    });
    it('scopes cached counts by account and refreshes on an explicit page refresh', async () => {
        mocks.post.mockResolvedValueOnce({ counts: { segment0: 10 } }).mockResolvedValue({ counts: { segment0: 20 } });
        const view = setup();
        await screen.findByText('10');
        expect(view.client.getQueryCache().getAll()[0].queryKey).toContain('tenant');
        fireEvent.click(screen.getByText('Refresh list'));
        expect(await screen.findByText('20')).toBeInTheDocument();
        await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
        expect(view.client.getQueryCache().getAll()).toHaveLength(1);
    });
    it('loads, polls and refreshes 100 cards in one request per cycle', async () => {
        vi.useFakeTimers();
        try {
            mocks.post.mockImplementation(async (_, { ids }) => ({ counts: Object.fromEntries(ids.map((id: string) => [id, 1])) }));
            setup(100);
            await act(async () => { await vi.advanceTimersByTimeAsync(10); });
            expect(mocks.post).toHaveBeenCalledTimes(1);
            expect(screen.getAllByText('matching customer')).toHaveLength(100);
            await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
            expect(mocks.post).toHaveBeenCalledTimes(2);
            fireEvent.click(screen.getByText('Refresh list'));
            await act(async () => { await vi.advanceTimersByTimeAsync(10); });
            expect(mocks.post).toHaveBeenCalledTimes(3);
        } finally { vi.useRealTimers(); }
    });
    it('preserves edit, delete, member preview and advertising actions', async () => {
        mocks.post.mockResolvedValue({ counts: { segment0: 12 } });
        const { actions } = setup();
        await screen.findByText('12');
        fireEvent.click(screen.getByRole('button', { name: 'Edit High Value Customers' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete High Value Customers' }));
        fireEvent.click(screen.getByRole('button', { name: 'View Members' }));
        fireEvent.click(screen.getByRole('button', { name: 'Advertising' }));
        for (const action of Object.values(actions)) expect(action).toHaveBeenCalledOnce();
    });
});
