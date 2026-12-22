import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { lifecycleCustomers } from './lifecycleCustomers';

const query = vi.hoisted(() => vi.fn());
vi.mock('../../utils/prisma', () => ({ prisma: { $queryRaw: query } }));

describe.skipIf(!process.env.TEST_REPORT_DATABASE_URL)('lifecycle customer scan', () => {
    const db = new Client({ connectionString: process.env.TEST_REPORT_DATABASE_URL });
    beforeAll(async () => {
        await db.connect();
        query.mockImplementation(async sql => (await db.query(sql.text, sql.values)).rows);
        await db.query(`
            CREATE TEMP TABLE "WooCustomer" ("accountId" text, "wooId" int, email text, "firstName" text,
                "lastName" text, "ordersCount" int, "totalSpent" numeric);
            CREATE TEMP TABLE "WooOrder" ("accountId" text, "wooCustomerId" int, "billingEmail" text,
                status text, "dateCreated" timestamp);
            INSERT INTO "WooCustomer" VALUES
                ('a',1,'a@test',null,null,1,1), ('a',2,'b@test',null,null,1,1),
                ('a',3,'c@test',null,null,1,1), ('a',4,'d@test',null,null,1,1),
                ('a',5,'e@test',null,null,1,1), ('a',6,'',null,null,1,1),
                ('a',7,'g@test',null,null,0,1), ('b',1,'other@test',null,null,1,1);
            INSERT INTO "WooOrder" VALUES
                ('a',1,null,'completed','2025-01-01'), ('a',1,null,'on-hold','2025-05-03'),
                ('a',0,'a@test','processing','2026-02-01'), ('a',null,'B@TEST','processing','2025-03-05'),
                ('a',2,null,'cancelled','2026-02-02'), ('b',2,'b@test','completed','2026-02-03'),
                ('a',3,null,'completed','2026-01-01'), ('b',4,'d@test','completed','2025-02-01'),
                ('a',5,null,'completed','2025-02-01'), ('a',5,null,'completed','2026-02-01'),
                ('a',6,null,'completed','2025-02-01'), ('a',7,null,'completed','2025-02-01');
            INSERT INTO "WooCustomer" SELECT 'a', i, i || '@test', null, null, 1, 1 FROM generate_series(10,510) i;
            INSERT INTO "WooOrder" SELECT 'a', i, null, 'completed', '2025-01-01' FROM generate_series(10,510) i;
        `);
    });
    afterAll(async () => { await db.end(); });

    it('pages once per Woo ID and respects ID precedence, guest fallback, account and strict cutoff', async () => {
        const customers = [];
        for await (const row of lifecycleCustomers('a', new Date('2026-01-01T00:00:00Z'))) customers.push(row);
        expect(query).toHaveBeenCalledTimes(2);
        expect(customers.map(c => c.wooId)).toEqual([1, 2, ...Array.from({ length: 501 }, (_, i) => i + 10)]);
        expect(customers[0].lastPurchaseAt).toEqual(new Date(2025, 4, 3));
        expect(customers[1].lastPurchaseAt).toEqual(new Date(2025, 2, 5));
    });
});
