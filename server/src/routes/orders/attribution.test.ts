import Fastify from 'fastify';
import { Client } from 'pg';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import attributionRoutes from './attribution';

const db = vi.hoisted(() => ({ orders: vi.fn(), query: vi.fn() }));
vi.mock('../../utils/prisma', () => ({ prisma: { wooOrder: { findMany: db.orders }, $queryRaw: db.query } }));
vi.mock('../../middleware/auth', () => ({ requireAuthFastify: async (request: any) => { request.user = { accountId: 'tenant' }; } }));

let app: ReturnType<typeof Fastify>;
beforeEach(async () => {
    vi.resetAllMocks();
    app = Fastify();
    await app.register(attributionRoutes);
    db.query.mockResolvedValueOnce([]); // No matching purchase events
});
afterEach(async () => { await app.close(); });

const order = (wooId: number) => ({
    wooId, billingEmail: ' Person@Example.com ', wooCustomerId: 12, dateCreated: new Date('2026-05-01T00:00:00Z'), rawData: {}
});
async function request(orders: ReturnType<typeof order>[]) {
    db.orders.mockResolvedValue(orders);
    const response = await app.inject({ method: 'POST', url: '/batch-attributions', payload: { orderIds: orders.map(o => o.wooId) } });
    expect(response.statusCode).toBe(200);
    return response.json().attributions;
}

it.each([1, 50])('uses one fallback query for %i unmatched orders', async count => {
    db.query.mockResolvedValueOnce([{ wooId: count, lastTouchSource: 'newsletter' }]);
    const results = await request(Array.from({ length: count }, (_, index) => order(index + 1)));
    expect(results[count].lastTouchSource).toBe('newsletter');
    expect(db.query).toHaveBeenCalledTimes(2);
});

it('skips the fallback for embedded attribution and missing identities', async () => {
    const results = await request([{ ...order(1), rawData: { utm_source: 'store' } }, { ...order(2), billingEmail: '', wooCustomerId: 0 }]);
    expect(results).toMatchObject({ 1: { lastTouchSource: 'store' }, 2: null });
    expect(db.query).toHaveBeenCalledOnce();
});

it.skipIf(!process.env.TEST_ATTRIBUTION_DATABASE_URL)('selects the latest tenant match within each order window in PostgreSQL', async () => {
    const client = new Client({ connectionString: process.env.TEST_ATTRIBUTION_DATABASE_URL });
    await client.connect();
    try {
        await client.query(`CREATE TEMP TABLE "AnalyticsSession" (LIKE public."AnalyticsSession");
            ALTER TABLE "AnalyticsSession" ALTER COLUMN "visitorId" DROP NOT NULL`);
        await client.query(`INSERT INTO "AnalyticsSession"
            (id, "accountId", email, "wooCustomerId", "lastActiveAt", "lastTouchSource", "updatedAt", "createdAt", "totalVisits", "cartValue", "cartItems", currency)
            SELECT source, tenant, email, customer, active::timestamp, source, now(), now(), 1, 0, '[]'::jsonb, 'USD'
            FROM (VALUES
                ('email', 'tenant', 'PERSON@example.com', NULL, '2026-04-01'),
                ('customer', 'tenant', NULL, 12, '2026-05-02'),
                ('too late', 'tenant', NULL, 12, '2026-05-02 00:00:01'),
                ('other', 'different', 'person@example.com', 12, '2026-05-01')
            ) AS r(source, tenant, email, customer, active)`);
        db.query.mockImplementationOnce(async sql => (await client.query(sql.text, sql.values)).rows);
        const results = await request([order(1), { ...order(2), wooCustomerId: 0 },
            { ...order(3), wooCustomerId: 0, dateCreated: new Date('2026-05-01T00:00:01Z') }]);
        expect(results).toMatchObject({ 1: { lastTouchSource: 'customer' }, 2: { lastTouchSource: 'email' }, 3: null });
    } finally { await client.end(); }
});
