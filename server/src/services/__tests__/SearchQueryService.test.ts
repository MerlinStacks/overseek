import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchQueryService } from '../search/SearchQueryService';

const { search } = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('../../utils/elastic', () => ({ esClient: { msearch: search } }));
vi.mock('../../utils/prisma', () => ({ prisma: {} }));
vi.mock('../../utils/logger', () => ({ Logger: { error: vi.fn() } }));

describe('SearchQueryService.globalSearch', () => {
    const empty = { _shards: { failed: 0 }, hits: { hits: [] } };
    beforeEach(() => {
        search.mockReset();
        search.mockResolvedValue({ responses: [empty, empty, empty] });
    });

    it.each([
        ['  Ada.Lovelace@Example.COM  ', '*Ada.Lovelace@Example.COM*'],
        ['  Lovelace@EXAMPLE  ', '*Lovelace@EXAMPLE*'],
        ['a*b?c\\d@example.com', '*a\\*b\\?c\\\\d@example.com*'],
    ])('matches trimmed email substrings case-insensitively and literally: %j', async (query, pattern) => {
        await SearchQueryService.globalSearch('tenant-1', query);

        expect(search).toHaveBeenCalledTimes(1);
        const { searches } = search.mock.calls[0][0];
        expect([searches[0].index, searches[2].index, searches[4].index]).toEqual(['products', 'customers', 'orders']);
        for (const request of [searches[1], searches[3], searches[5]]) {
            expect(request.query.bool.filter).toEqual([{ term: { accountId: 'tenant-1' } }]);
            expect(request.query.bool.minimum_should_match).toBe(1);
            expect(request.size).toBe(5);
        }
        expect(searches[3].query.bool.should).toEqual([
            { match: { firstName: query.trim() } },
            { match: { lastName: query.trim() } },
            { wildcard: { email: { value: pattern, case_insensitive: true } } }
        ]);
    });

    it.each(['', ' \t\n ', ' a '])('skips searches shorter than two trimmed characters: %j', async query => {
        expect(await SearchQueryService.globalSearch('tenant-1', query)).toEqual({
            products: [], customers: [], orders: []
        });
        expect(search).not.toHaveBeenCalled();
    });

    it('distinguishes incomplete results from empty matches', async () => {
        for (const partial of [{ ...empty, timed_out: true }, { error: { type: 'index_not_found_exception' } }, { ...empty, _shards: { failed: 1 } }]) {
            search.mockResolvedValueOnce({ responses: [empty, partial, empty] });
            await expect(SearchQueryService.globalSearch('tenant-1', 'shirt')).rejects.toThrow();
        }
        search.mockRejectedValueOnce(new Error('offline'));
        await expect(SearchQueryService.globalSearch('tenant-1', 'shirt')).rejects.toThrow();
    });

    it('returns mixed-case customer source data from the email search', async () => {
        const customer = { accountId: 'tenant-1', email: 'Ada.Lovelace@Example.COM' };
        search.mockResolvedValue({ responses: [empty, { ...empty, hits: { hits: [{ _source: customer }] } }, empty] });

        expect(await SearchQueryService.globalSearch('tenant-1', ' lovelace@example ')).toEqual({
            products: [], customers: [customer], orders: []
        });
    });
});
