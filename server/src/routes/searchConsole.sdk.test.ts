import { OverseekClient } from '@overseek/core';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { expect, it, vi } from 'vitest';
import searchConsoleRoutes from './searchConsole';

const getSearchAnalytics = vi.hoisted(() => vi.fn());
vi.mock('../services/search-console/SearchConsoleService', () => ({ SearchConsoleService: { getSearchAnalytics } }));
vi.mock('../middleware/auth', () => ({
    requireAuthFastify: async (request: FastifyRequest, reply: FastifyReply) => {
        if (request.headers.authorization !== 'Bearer test') return reply.code(401).send();
        request.accountId = request.headers['x-account-id'] as string;
    }
}));

it('serves scoped SDK rankings through the Search Console analytics route', async () => {
    const app = Fastify();
    try {
        await app.register(searchConsoleRoutes, { prefix: '/api/search-console' });
        const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
        const client = new OverseekClient({ baseUrl, token: 'test', accountId: 'tenant' });
        const metrics = { clicks: 2, impressions: 10, position: 1.5, ctr: 20 };
        getSearchAnalytics.mockResolvedValueOnce([{ query: 'blue shirt', ...metrics }]).mockResolvedValueOnce([]);
        const siteUrl = 'https://shop.test/store/';
        expect(await client.getKeywordRankings({ siteUrl, days: 90 })).toEqual([{ keyword: 'blue shirt', ...metrics }]);
        expect(getSearchAnalytics).toHaveBeenCalledWith('tenant', { days: 90 }, siteUrl);
        expect(await client.getKeywordRankings()).toEqual([]);
        expect(getSearchAnalytics).toHaveBeenLastCalledWith('tenant', { days: 28 }, undefined);
    } finally {
        await app.close();
    }
});
