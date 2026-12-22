import { beforeEach, describe, expect, it, vi } from 'vitest';

const elastic = vi.hoisted(() => ({
    bulk: vi.fn(), delete: vi.fn(), index: vi.fn(), deleteByQuery: vi.fn(),
    available: vi.fn(), products: vi.fn(),
    indices: { exists: vi.fn(), create: vi.fn(), putMapping: vi.fn(), putSettings: vi.fn(), delete: vi.fn() }
}));

vi.mock('../../utils/elastic', () => ({
    esClient: {
        bulk: elastic.bulk, delete: elastic.delete, index: elastic.index,
        indices: elastic.indices, deleteByQuery: elastic.deleteByQuery
    },
    isElasticsearchAvailable: elastic.available
}));
vi.mock('../../utils/prisma', () => ({ prisma: { wooProduct: { findMany: elastic.products } } }));

vi.mock('../../utils/logger', () => ({
    Logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

import { IndexingService } from './IndexingService';

describe('IndexingService product document IDs', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        elastic.available.mockResolvedValue(true);
        elastic.bulk.mockResolvedValue({ errors: false, items: [] });
    });

    it('preserves existing indexes on mapping conflicts and reports incomplete initialization', async () => {
        elastic.indices.exists.mockResolvedValue(true);
        elastic.indices.putMapping.mockRejectedValueOnce({ meta: { body: { error: { type: 'illegal_argument_exception' } } } });
        await expect(IndexingService.initializeIndices()).rejects.toThrow(/customers/);
        expect(IndexingService.indicesReady).toBe(false);
        expect(elastic.indices.delete).not.toHaveBeenCalled();
        expect(elastic.indices.create).not.toHaveBeenCalled();
        expect(elastic.indices.putMapping).toHaveBeenCalledTimes(5);
        await IndexingService.initializeIndices();
        expect(IndexingService.indicesReady).toBe(true);
    });

    it('does not retry every index when the cluster is offline', async () => {
        elastic.available.mockResolvedValue(false);
        await expect(IndexingService.initializeIndices()).rejects.toThrow(/unavailable/);
        expect(elastic.indices.exists).not.toHaveBeenCalled();
    });

    it('does not purge existing search results when a rebuild loses Elasticsearch', async () => {
        elastic.products.mockResolvedValueOnce([{ id: 'internal', wooId: 42 }]);
        elastic.available.mockResolvedValue(false);
        await expect(IndexingService.rebuildProductsForAccount('a')).rejects.toThrow(/unavailable/);
        expect(elastic.deleteByQuery).not.toHaveBeenCalled();
    });

    it('uses wooId for Elasticsearch _id while preserving the internal id', async () => {
        await IndexingService.bulkIndexProducts('account-1', [{
            id: 'internal-product-uuid',
            wooId: 42,
            name: 'Product',
            rawData: {},
            variations: [{ id: 'internal-variation-uuid', wooId: 84 }]
        }]);

        const operations = elastic.bulk.mock.calls[0][0].operations;
        expect(operations[0]).toEqual({
            index: { _index: 'products', _id: 'account-1_42' }
        });
        expect(operations[1]).toMatchObject({
            id: 'internal-product-uuid',
            wooId: 42,
            nameSort: 'product',
            variations: [{ id: 84 }]
        });
    });

    it('propagates deletion failures but treats an absent document as successful', async () => {
        elastic.delete.mockRejectedValueOnce(new Error('offline'));
        await expect(IndexingService.deleteProduct('a', 42)).rejects.toThrow('offline');
        elastic.delete.mockRejectedValueOnce({ meta: { statusCode: 404 } });
        await expect(IndexingService.deleteProduct('a', 42)).resolves.toBeUndefined();
        expect(elastic.delete).toHaveBeenCalledWith({ index: 'products', id: 'a_42', refresh: true });
    });

    it('removes trash rather than reindexing it, including bulk rebuilds', async () => {
        const trash = { id: 'uuid', wooId: 42, status: 'trash', rawData: {} };
        await IndexingService.indexProduct('a', trash);
        await IndexingService.bulkIndexProducts('a', [trash, { id: 'live', wooId: 43 }]);
        expect(elastic.index).not.toHaveBeenCalled();
        expect(elastic.delete).toHaveBeenCalledTimes(2);
        expect(elastic.bulk.mock.calls[0][0].operations).toHaveLength(2);
        expect(elastic.bulk.mock.calls[0][0].operations[1].wooId).toBe(43);
    });
});
