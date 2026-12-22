import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderSync } from '../OrderSync';
import { prisma } from '../../../utils/prisma';
import { WooService } from '../../woo';
import { EventBus } from '../../events';
import { esClient } from '../../../utils/elastic';
import { materializeContact } from '../../ContactMaterialization';
import { snapshotFixture, snapshotMetadata } from '../../deliveryEstimates/__tests__/snapshotFixture';
import { OrderTaggingService } from '../../OrderTaggingService';
vi.mock('../../CriticalEventOutbox', () => ({ recordOrderLifecycle: vi.fn() }));
import { IndexingService } from '../../search/IndexingService';
import { campaignTrackingService } from '../../CampaignTrackingService';
import { Logger } from '../../../utils/logger';
import { recordPurchasesImported } from '../SyncFreshness';
import { queueOrderStockRefresh } from '../LiveStoreSync';
vi.mock('../SyncFreshness', () => ({ recordPurchasesImported: vi.fn() }));
vi.mock('../LiveStoreSync', () => ({ queueOrderStockRefresh: vi.fn() }));

vi.mock('../../CampaignTrackingService', () => ({ campaignTrackingService: { trackOrderPurchase: vi.fn() } }));

vi.mock('../../ContactMaterialization', async importOriginal => ({
    ...await importOriginal<typeof import('../../ContactMaterialization')>(),
    materializeContact: vi.fn().mockResolvedValue({ id: 'contact' })
}));

vi.mock('../../../utils/prisma', () => ({
    prisma: {
        $queryRaw: vi.fn(),
        $transaction: vi.fn(),
        $executeRaw: vi.fn(),
        $executeRawUnsafe: vi.fn(),
        wooOrder: {
            count: vi.fn(),
            findMany: vi.fn(),
            upsert: vi.fn(),
            updateMany: vi.fn(),
            findUnique: vi.fn(),
            deleteMany: vi.fn(),
        },
        wooCustomer: {
            updateMany: vi.fn(),
            findMany: vi.fn(),
        },
        syncState: {
            findUnique: vi.fn(),
        },
    },
    Prisma: {
        sql: vi.fn(),
        join: vi.fn(),
    },
}));

vi.mock('../../../utils/logger', () => ({
    Logger: {
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
        error: vi.fn(),
    },
}));

vi.mock('../../search/IndexingService', () => ({
    IndexingService: {
        bulkIndexOrders: vi.fn(),
        deleteOrder: vi.fn(),
        bulkIndexCustomers: vi.fn(),
    },
}));

vi.mock('../../OrderTaggingService', async importOriginal => ({
    ...await importOriginal<typeof import('../../OrderTaggingService')>(),
    OrderTaggingService: {
        extractTagsForOrders: vi.fn().mockImplementation(async (_accountId: string, orders: Array<{ id: number }>) => new Map(orders.map(order => [order.id, []]))),
        extractTagsFromOrder: vi.fn().mockResolvedValue([]),
        getTagMappings: vi.fn().mockResolvedValue([]),
    },
}));

vi.mock('../../events', () => ({
    EventBus: {
        emit: vi.fn(),
    },
    EVENTS: {
        ORDER: {
            CREATED: 'order.created',
            STATUS_CHANGED: 'order.status_changed',
            PAID: 'order.paid',
            COMPLETED: 'order.completed',
            FIRST: 'order.first',
            SYNCED: 'order.synced',
        },
    },
}));

vi.mock('../../../utils/elastic', () => ({
    esClient: {
        bulk: vi.fn(),
        indices: {
            refresh: vi.fn(),
        },
    },
}));

describe('OrderSync meta persistence', () => {
    const accountId = 'acc_meta';
    const syncId = 'sync_meta';
    const mockWoo = {
        getOrders: vi.fn(),
        getOrder: vi.fn(),
    } as unknown as WooService;

    beforeEach(() => {
        vi.clearAllMocks();
        (prisma.$transaction as any).mockImplementation(async (work: any) => work(prisma));
        (prisma.syncState.findUnique as any).mockResolvedValue(null);
        (prisma.wooOrder.findMany as any).mockResolvedValue([]);
        (prisma.wooOrder.count as any).mockResolvedValue(0);
        (prisma.wooOrder.deleteMany as any).mockResolvedValue({ count: 0 });
        (prisma.wooCustomer.updateMany as any).mockResolvedValue({ count: 0 });
        (prisma.wooCustomer.findMany as any).mockResolvedValue([]);
        (prisma.$queryRaw as any).mockResolvedValue([]);
        (esClient.bulk as any).mockResolvedValue({ errors: false, items: [] });
    });

    it('imports only the authoritative targeted order without sweeping or reading the checkpoint', async () => {
        const incoming = { id: 42, number: '42', status: 'processing', currency: 'AUD', total: '25', date_created_gmt: new Date().toISOString() };
        mockWoo.getOrder = vi.fn().mockResolvedValue({ data: incoming });
        (prisma.wooOrder.upsert as any).mockImplementation(async ({ create }: any) => create);
        const result = await (new OrderSync() as any).sync(mockWoo, accountId, false, undefined, syncId, { accountId, wooOrderId: 42 });
        expect(mockWoo.getOrder).toHaveBeenCalledExactlyOnceWith(42);
        expect(mockWoo.getOrders).not.toHaveBeenCalled();
        expect(prisma.syncState.findUnique).not.toHaveBeenCalled();
        expect(prisma.wooOrder.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { accountId_wooId: { accountId, wooId: 42 } }, create: expect.objectContaining({ total: '25' })
        }));
        expect(EventBus.emit).toHaveBeenCalledWith('order.created', expect.objectContaining({ accountId, order: expect.objectContaining({ id: 42 }) }));
        expect(IndexingService.bulkIndexOrders).toHaveBeenCalledWith(accountId, expect.arrayContaining([expect.objectContaining({ id: 42 })]), expect.any(Map));
        expect(prisma.wooOrder.deleteMany).not.toHaveBeenCalled();
        expect(esClient.indices.refresh).not.toHaveBeenCalled();
        expect(result).toEqual({ itemsProcessed: 1, itemsDeleted: 0 });
        expect(recordPurchasesImported).toHaveBeenCalledWith(accountId, [42]);
        expect(queueOrderStockRefresh).toHaveBeenCalledWith(accountId, expect.objectContaining({ id: 42 }), undefined);
    });

    it.each([undefined, { id: 43 }, { id: 42, billing: 'invalid' }])('rejects unavailable, mismatched or malformed targeted responses: %j', async data => {
        mockWoo.getOrder = vi.fn().mockResolvedValue({ data });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, true, undefined, syncId, { accountId, wooOrderId: 42 })).rejects.toThrow();
        expect(prisma.wooOrder.upsert).not.toHaveBeenCalled();
        expect(mockWoo.getOrders).not.toHaveBeenCalled();
    });

    it('propagates early Woo API failures so the queue retries', async () => {
        mockWoo.getOrder = vi.fn().mockRejectedValue(new Error('404 not yet visible'));
        await expect((new OrderSync() as any).sync(mockWoo, accountId, true, undefined, syncId, { accountId, wooOrderId: 42 })).rejects.toThrow('404 not yet visible');
        expect(prisma.wooOrder.upsert).not.toHaveBeenCalled();
    });

    it('counts intentional excluded-status orders without reporting an incomplete sync', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ id: 42, number: '42', status: 'checkout-draft', currency: 'AUD', total: '25' }], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect(prisma.wooOrder.upsert).not.toHaveBeenCalled();
        expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(expect.any(String), accountId, [42]);
        expect(Logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('Order sync incomplete'), expect.anything());
        expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('Order sync complete'), expect.objectContaining({
            totalProcessed: 0, totalSkipped: 1, excludedByStatus: 1, validationFailures: 0,
        }));
    });

    it('warns on actual schema failures with paths/codes but no customer values', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ id: 42, status: 'processing', billing: 'private-customer-data' }], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect(Logger.warn).toHaveBeenCalledWith('Skipping invalid order', expect.objectContaining({ orderId: 42, errors: expect.arrayContaining([expect.objectContaining({ code: expect.any(String), path: expect.any(String) })]) }));
        expect(Logger.warn).toHaveBeenCalledWith(expect.stringContaining('Order sync incomplete'), expect.objectContaining({ validationFailures: 1, excludedByStatus: 0 }));
        expect(JSON.stringify(vi.mocked(Logger.warn).mock.calls)).not.toContain('private-customer-data');
        expect(prisma.wooOrder.deleteMany).not.toHaveBeenCalled();
    });

    it('locks existing orders and preserves stored manual tags through provider sync and indexing', async () => {
        const incoming = { id: 42, number: '42', status: 'processing', currency: 'AUD', total: '25', line_items: [], meta_data: [] };
        (prisma.wooOrder.findMany as any).mockResolvedValue([{ wooId: 42, status: 'processing', rawData: { tags: ['Manual'] } }]);
        (prisma.wooOrder.upsert as any).mockImplementation(async ({ update }: any) => update);
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect((prisma.wooOrder.upsert as any).mock.calls[0][0].update.rawData.tags).toEqual(['Manual']);
        expect((IndexingService.bulkIndexOrders as any).mock.calls[0][2].get(42)).toEqual(['Manual']);
        expect((prisma.$queryRaw as any).mock.calls.some(([sql]: any[]) => sql?.strings?.join('').includes('FOR UPDATE'))).toBe(true);
        expect(campaignTrackingService.trackOrderPurchase).toHaveBeenCalledWith(accountId, expect.objectContaining({ id: 42, status: 'processing' }));
        expect(EventBus.emit).not.toHaveBeenCalled();
    });

    it('continues syncing when attribution fails so a later sync can retry', async () => {
        vi.mocked(campaignTrackingService.trackOrderPurchase).mockRejectedValueOnce(new Error('temporary failure'));
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ id: 42, number: '42', status: 'completed', currency: 'AUD', total: '25' }], totalPages: 1, total: 1 });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, true)).resolves.toBeDefined();
        expect(IndexingService.bulkIndexOrders).toHaveBeenCalled();
    });

    it('does not replace existing search tags with empty tags after extraction failure', async () => {
        const incoming = { id: 42, number: '42', status: 'processing', currency: 'AUD', total: '25', line_items: [], meta_data: [] };
        (prisma.wooOrder.upsert as any).mockImplementation(async ({ update }: any) => update);
        (OrderTaggingService.extractTagsForOrders as any).mockRejectedValueOnce(new Error('Product coverage unavailable'));
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect(IndexingService.bulkIndexOrders).not.toHaveBeenCalled();
        expect(OrderTaggingService.extractTagsFromOrder).not.toHaveBeenCalled();
    });

    it('imports first valid snapshot with CAS, keeps it across changed/invalid/deleted metadata and emits stored promise', async () => {
        let stored: any = null;
        const snapshot = snapshotFixture();
        (prisma.syncState.findUnique as any).mockResolvedValue({ lastSyncedAt: new Date('2026-09-01') });
        (prisma.wooOrder.findMany as any).mockResolvedValue([{ wooId: 42, status: 'pending' }]);
        (prisma.wooOrder.upsert as any).mockImplementation(async ({ create }: any) => ({ ...create, deliveryEstimateSnapshot: stored }));
        (prisma.wooOrder.updateMany as any).mockImplementation(async ({ where, data }: any) => {
            expect(where.accountId).toBe(accountId);
            expect(where.wooId).toBe(42);
            expect(where.deliveryEstimateSnapshot).toHaveProperty('equals');
            if (stored !== null) return { count: 0 };
            stored = data.deliveryEstimateSnapshot;
            return { count: 1 };
        });
        (prisma.wooOrder.findUnique as any).mockImplementation(async () => ({ deliveryEstimateSnapshot: stored }));
        const values = [{ invalid: true }, snapshot, { ...snapshot, capturedAt: '2026-09-23T10:00:00Z' }, null, undefined];
        for (const value of values) {
            mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ id: 42, number: '42', status: 'processing', currency: 'AUD', total: '25', customer_id: 0, billing: { email: 'test@example.com' }, date_created_gmt: '2026-09-22T00:00:00Z', meta_data: value === undefined ? [] : snapshotMetadata(value) }], totalPages: 1, total: 1 });
            await (new OrderSync() as any).sync(mockWoo, accountId, true);
        }
        expect(stored).toEqual(snapshot);
        expect(prisma.wooOrder.updateMany).toHaveBeenCalledTimes(1);
        const events = (EventBus.emit as any).mock.calls.filter(([name]: any[]) => name === 'order.status_changed');
        expect(events[0][1].order.deliveryEstimateSnapshot).toBeNull();
        for (const event of events.slice(1)) expect(event[1].order.deliveryEstimateSnapshot).toEqual(snapshot);
        for (const [args] of (prisma.wooOrder.upsert as any).mock.calls) expect(args.update).not.toHaveProperty('deliveryEstimateSnapshot');
    });

    it('publishes winning concurrent snapshot after a lost CAS', async () => {
        const winner = snapshotFixture();
        (prisma.wooOrder.findMany as any).mockResolvedValue([{ wooId: 42, status: 'pending' }]);
        (prisma.wooOrder.upsert as any).mockResolvedValue({ deliveryEstimateSnapshot: null });
        (prisma.wooOrder.updateMany as any).mockResolvedValue({ count: 0 });
        (prisma.wooOrder.findUnique as any).mockResolvedValue({ deliveryEstimateSnapshot: winner });
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ id: 42, number: '42', status: 'processing', currency: 'AUD', total: '25', meta_data: snapshotMetadata({ ...winner, capturedAt: '2026-09-23T10:00:00Z' }) }], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect(EventBus.emit).toHaveBeenCalledWith('order.status_changed', expect.objectContaining({ order: expect.objectContaining({ deliveryEstimateSnapshot: winner }) }));
    });

    it('preserves line breaks and emojis in line item meta_data rawData', async () => {
        const orderWithMeta = {
            id: 9001,
            number: '9001',
            status: 'processing',
            currency: 'AUD',
            total: '25.00',
            customer_id: 0,
            billing: { email: 'test@example.com' },
            line_items: [
                {
                    id: 1,
                    product_id: 200,
                    quantity: 1,
                    name: 'Custom item',
                    meta_data: [
                        {
                            id: 99,
                            key: 'engraving_text',
                            value: 'Line 1\nLine 2 🫶🏼 cafe 你好',
                            display_key: 'Engraving',
                            display_value: 'Line 1\nLine 2 🫶🏼 cafe 你好',
                        },
                    ],
                },
            ],
            date_created_gmt: '2026-01-01T00:00:00Z',
            date_modified_gmt: '2026-01-01T00:00:00Z',
        };

        mockWoo.getOrders = vi
            .fn()
            .mockResolvedValueOnce({ data: [orderWithMeta], totalPages: 1, total: 1 });

        (prisma.wooOrder.upsert as any).mockImplementation(async ({ create, update }: any) => ({
            ...create,
            ...update,
        }));

        const sync = new OrderSync();
        await (sync as any).sync(mockWoo, accountId, true, undefined, syncId);

        expect(prisma.wooOrder.upsert).toHaveBeenCalledTimes(1);
        const upsertArg = (prisma.wooOrder.upsert as any).mock.calls[0][0];
        const persistedMeta = upsertArg.update.rawData.line_items[0].meta_data[0].value;

        expect(persistedMeta).toBe('Line 1\nLine 2 🫶🏼 cafe 你好');
        expect(persistedMeta.includes('\n')).toBe(true);
        expect(persistedMeta.includes('🫶🏼')).toBe(true);
    });

    it('does not emit lifecycle events during an initial baseline import', async () => {
        const historicalOrder = {
            id: 9002,
            number: '9002',
            status: 'processing',
            currency: 'AUD',
            total: '50.00',
            customer_id: 0,
            billing: { email: 'historical@example.com' },
            line_items: [],
            date_created_gmt: '2024-01-01T00:00:00Z',
            date_modified_gmt: '2024-01-01T00:00:00Z'
        };
        mockWoo.getOrders = vi.fn().mockResolvedValue({
            data: [historicalOrder],
            totalPages: 1,
            total: 1
        });
        (prisma.wooOrder.upsert as any).mockResolvedValue({});

        const sync = new OrderSync();
        await (sync as any).sync(mockWoo, accountId, true, undefined, syncId);

        expect(EventBus.emit).not.toHaveBeenCalled();
    });

    const incoming = { id: 9100, number: '9100', status: 'refunded', currency: 'AUD', total: '20.00',
        customer_id: 0, billing: { email: 'NEW@example.com' }, line_items: [],
        date_created_gmt: '2024-01-01T00:00:00Z', date_modified_gmt: '2026-01-01T00:00:00Z' };

    it('repairs old registered and new guest totals in the persistence transaction', async () => {
        (prisma.syncState.findUnique as any).mockResolvedValue({ lastSyncedAt: new Date() });
        (prisma.wooOrder.findMany as any).mockResolvedValueOnce([
            { wooId: 9100, status: 'refunded', wooCustomerId: 42, billingEmail: 'old@example.com' }
        ]);
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        await (new OrderSync() as any).sync(mockWoo, accountId, true);
        expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), accountId, [42], ['new@example.com'], ['contact'], accountId);
        expect(materializeContact).toHaveBeenCalledWith(prisma, accountId, expect.objectContaining({ source: 'ORDER', email: 'new@example.com' }));
        expect(prisma.$transaction).toHaveBeenCalledTimes(3);
        expect(prisma.wooCustomer.updateMany).not.toHaveBeenCalled();
    });

    it('does not emit or index a page whose aggregate write fails', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        (prisma.$executeRaw as any).mockRejectedValueOnce(new Error('totals failed'));
        await expect((new OrderSync() as any).sync(mockWoo, accountId, true)).rejects.toThrow('totals failed');
        expect(EventBus.emit).not.toHaveBeenCalled();
        expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it.each([
        { total: 2, totalPages: 1 },
        { total: 0, totalPages: 0 },
        { total: NaN, totalPages: NaN }
    ])('blocks reconciliation on incomplete full scan $total/$totalPages', async headers => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], ...headers });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, false)).rejects.toThrow('Order sync incomplete');
        expect(prisma.wooOrder.count).not.toHaveBeenCalled();
        expect(esClient.bulk).not.toHaveBeenCalled();
    });
    it('identifies stripped headers and a changing page count without sweeping', async () => {
        mockWoo.getOrders = vi.fn()
            .mockResolvedValueOnce({ data: [], total: NaN, totalPages: NaN })
            .mockResolvedValueOnce({ data: [incoming], total: 2, totalPages: 2 })
            .mockResolvedValueOnce({ data: [], total: 3, totalPages: 3 });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, false))
            .rejects.toThrow(/page 1.*X-WP-Total.*X-WP-TotalPages.*proxy/i);
        await expect((new OrderSync() as any).sync(mockWoo, accountId, false))
            .rejects.toThrow(/page 2.*2 orders.*2 pages.*3 orders.*3 pages/);
        expect(prisma.wooOrder.count).not.toHaveBeenCalled();
        expect(esClient.bulk).not.toHaveBeenCalled();
    });
    it('detects duplicate IDs across pages even when row counts match', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], total: 2, totalPages: 2 });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, false)).rejects.toThrow('duplicate order');
        expect(prisma.wooOrder.count).not.toHaveBeenCalled();
        expect(esClient.bulk).not.toHaveBeenCalled();
    });
    it('keeps a newer webhook version seen without replaying the stale sync payload', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [{ ...incoming, date_modified_gmt: '2026-05-01T10:00:00' }], total: 1, totalPages: 1 });
        (prisma.wooOrder.findMany as any).mockResolvedValueOnce([{ wooId: incoming.id, status: 'completed',
            rawData: { date_modified_gmt: '2026-05-01T11:00:00Z' } }]);
        await (new OrderSync() as any).sync(mockWoo, accountId, false);
        expect(prisma.wooOrder.updateMany).toHaveBeenCalledWith({ where: { accountId, wooId: incoming.id }, data: { updatedAt: expect.any(Date) } });
        expect(prisma.wooOrder.upsert).not.toHaveBeenCalled();
        expect(IndexingService.bulkIndexOrders).not.toHaveBeenCalled();
        expect(EventBus.emit).not.toHaveBeenCalled();
        expect(campaignTrackingService.trackOrderPurchase).not.toHaveBeenCalled();
    });

    it('uses actual deleted associations and never deletes unselected stale orders', async () => {
        const stale = { id: 'stale-1', wooId: 99, wooCustomerId: null, billingEmail: 'deleted@example.com' };
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        (prisma.wooOrder.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([stale]);
        (prisma.wooOrder.count as any).mockResolvedValueOnce(1).mockResolvedValueOnce(20);
        (prisma.$queryRaw as any).mockImplementation(async (sql: TemplateStringsArray) =>
            (Array.isArray(sql) ? sql.join('') : (sql as unknown as { strings: string[] }).strings.join('')).includes('DELETE FROM') ? [stale] : []);
        const result = await (new OrderSync() as any).sync(mockWoo, accountId, false);
        expect(result.itemsDeleted).toBe(1);
        expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), accountId, [], ['deleted@example.com'], [], accountId);
        expect(prisma.wooOrder.deleteMany).not.toHaveBeenCalled();
        expect(esClient.bulk).toHaveBeenCalledWith({ refresh: false, operations: [
            { delete: { _index: 'orders', _id: `${accountId}_99` } }
        ] }, { requestTimeout: 10000, maxRetries: 0 });
    });

    it('paginates reconciliation past deleted cursor rows with bounded bulk requests', async () => {
        const stale = Array.from({ length: 501 }, (_, i) => ({ id: `stale-${String(i).padStart(4, '0')}`,
            wooId: i, wooCustomerId: i + 1, billingEmail: null }));
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        (prisma.wooOrder.findMany as any).mockResolvedValueOnce([])
            .mockResolvedValueOnce(stale.slice(0, 500)).mockResolvedValueOnce(stale.slice(500));
        (prisma.wooOrder.count as any).mockResolvedValueOnce(501).mockResolvedValueOnce(2000);
        (prisma.$queryRaw as any).mockImplementation(async (sql: TemplateStringsArray, ...values: any[]) =>
            (Array.isArray(sql) ? sql.join('') : (sql as unknown as { strings: string[] }).strings.join('')).includes('DELETE FROM') ? stale.filter(o => values[1].includes(o.id)) : []);
        const result = await (new OrderSync() as any).sync(mockWoo, accountId, false);
        expect(result.itemsDeleted).toBe(501);
        expect((prisma.wooOrder.findMany as any).mock.calls[2][0]).toMatchObject({
            where: { accountId, id: { gt: 'stale-0499' } }, take: 500
        });
        expect((prisma.wooOrder.findMany as any).mock.calls[2][0]).not.toHaveProperty('cursor');
        expect((esClient.bulk as any).mock.calls.map(([args]: any[]) => args.operations.length)).toEqual([500, 1]);
    });

    it('aborts the deletion transaction when ES cannot acknowledge the retry set', async () => {
        const stale = { id: 'stale', wooId: 99, wooCustomerId: 2, billingEmail: null };
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        (prisma.wooOrder.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([stale]);
        (prisma.wooOrder.count as any).mockResolvedValueOnce(1).mockResolvedValueOnce(20);
        (prisma.$queryRaw as any).mockImplementation(async (sql: TemplateStringsArray) =>
            (Array.isArray(sql) ? sql.join('') : (sql as unknown as { strings: string[] }).strings.join('')).includes('DELETE FROM') ? [stale] : []);
        (esClient.bulk as any).mockResolvedValueOnce({ errors: true, items: [{ delete: { status: 503, error: {} } }] });
        await expect((new OrderSync() as any).sync(mockWoo, accountId, false)).rejects.toThrow('Failed to delete reconciled orders');
    });

    it('preserves the count-first deletion safety cap', async () => {
        mockWoo.getOrders = vi.fn().mockResolvedValue({ data: [incoming], totalPages: 1, total: 1 });
        (prisma.wooOrder.count as any).mockResolvedValueOnce(31).mockResolvedValueOnce(100);
        await (new OrderSync() as any).sync(mockWoo, accountId, false);
        expect(prisma.wooOrder.findMany).toHaveBeenCalledTimes(1);
        expect(esClient.bulk).not.toHaveBeenCalled();
    });
});
