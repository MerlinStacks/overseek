import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const products = vi.hoisted(() => vi.fn());
vi.mock('../../utils/prisma', () => ({ prisma: { wooProduct: { findMany: products } } }));

// Uses the real shared index names. Require an explicitly disposable cluster.
const url = process.env.TEST_ELASTICSEARCH_URL;
describe.skipIf(!url)('Elasticsearch search contract', () => {
    const a = randomUUID();
    const b = randomUUID();
    let es: typeof import('../../utils/elastic').esClient;
    let indexer: typeof import('./IndexingService').IndexingService;
    let search: typeof import('./SearchQueryService').SearchQueryService;
    let verified = false;

    beforeAll(async () => {
        expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        vi.stubEnv('ELASTICSEARCH_URL', url!);
        es = (await import('../../utils/elastic')).esClient;
        expect((await es.info()).cluster_name).toMatch(/^overseek-test-/);
        verified = true;
        indexer = (await import('./IndexingService')).IndexingService;
        search = (await import('./SearchQueryService')).SearchQueryService;
        await indexer.initializeIndices();
    }, 30000);

    afterAll(async () => {
        try {
            if (verified) await es.deleteByQuery({
                index: ['customers', 'products', 'orders'], ignore_unavailable: true,
                query: { terms: { accountId: [a, b] } }, refresh: true
            });
        } finally {
            await es?.close();
            vi.unstubAllEnvs();
        }
    });

    it('isolates tenants and returns only palette fields after repeated initialization', async () => {
        for (const account of [a, b]) {
            await indexer.indexProduct(account, { id: account, wooId: 42, name: 'Blue shirt', sku: 'BLUE', cogs: 25 }, false);
            await indexer.indexCustomer(account, { id: account, wooId: 73, email: 'Ada.Lovelace@Example.COM', rawData: { address: 'Private' } }, false);
            await indexer.indexOrder(account, { id: 123, number: 'WC-88', status: 'processing', total: '25', billing: { email: 'private@example.com' } }, [], false);
        }
        await es.indices.refresh({ index: ['customers', 'products', 'orders'] });
        await indexer.initializeIndices();
        expect((await search.globalSearch(a, 'Blue shirt')).products).toEqual([{ id: a, name: 'Blue shirt', sku: 'BLUE' }]);
        expect((await search.globalSearch(a, 'lovelace@example')).customers).toEqual([{ id: a, email: 'Ada.Lovelace@Example.COM' }]);
        expect((await search.globalSearch(a, 'WC-88')).orders).toEqual([{ id: 123, number: 'WC-88', status: 'processing' }]);
    }, 30000);

    it('keeps the last searchable copy on failure and prunes only scoped legacy documents after success', async () => {
        for (const account of [a, b]) {
            await es.index({ index: 'products', id: `${account}_old`, document: { accountId: account, name: 'Legacy' } });
        }
        products.mockResolvedValueOnce([{ id: 'bad', wooId: 81, stockQuantity: 'invalid' }]);
        await expect(indexer.rebuildProductsForAccount(a)).rejects.toThrow(/Bulk index products failed/);
        expect(await es.exists({ index: 'products', id: `${a}_old` })).toBe(true);
        products.mockResolvedValueOnce([{ id: 'new', wooId: 81, name: 'Replacement' }]);
        expect(await indexer.rebuildProductsForAccount(a)).toBe(1);
        expect(await es.exists({ index: 'products', id: `${a}_old` })).toBe(false);
        expect(await es.exists({ index: 'products', id: `${b}_old` })).toBe(true);
        expect((await search.globalSearch(a, 'Replacement')).products).toEqual([{ id: 'new', name: 'Replacement' }]);
    });
});
