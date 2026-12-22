import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';
import { CROAnalytics } from './cro';
import { AcquisitionAnalytics } from './acquisition';
import { segmentService } from '../SegmentService';

const db = vi.hoisted(() => ({ query: vi.fn(), segments: vi.fn() }));
vi.mock('../../utils/prisma', () => ({ prisma: { $queryRaw: db.query, customerSegment: { findMany: db.segments } } }));

// Only session-local tables are used. No application schema or fixtures required.
describe.skipIf(!process.env.TEST_REPORT_DATABASE_URL)('PostgreSQL report aggregates', () => {
    const conn = new Client({ connectionString: process.env.TEST_REPORT_DATABASE_URL });
    const range = ['mine', '2026-01-01T00:00:00Z', '2026-01-31T00:00:00Z'] as const;
    beforeAll(async () => {
        await conn.connect();
        db.query.mockImplementation(async sql => (await conn.query(sql.text, sql.values)).rows);
        await conn.query(`
            CREATE TEMP TABLE "AnalyticsSession" (id text PRIMARY KEY, "accountId" text, "lastActiveAt" timestamp,
                "deviceType" text, "lastTouchSource" text, referrer text, "totalVisits" int);
            CREATE TEMP TABLE "AnalyticsEvent" ("sessionId" text, "createdAt" timestamp, type text);
            INSERT INTO "AnalyticsSession" VALUES
                ('a','mine','2026-01-01','Desktop','Search','https://www.google.com/a?to=https://fb.me',2),
                ('b','mine','2026-01-31','Desktop','Search','https://www.google.com/a?to=https://fb.me',1),
                ('c','mine','2026-01-12','',NULL,NULL,1),
                ('d','mine','2026-02-12','Tablet','Social','HTTPS://M.FB.ME:443/a',3),
                ('e','other','2026-01-12','Desktop','Search','https://google.com',1);
            INSERT INTO "AnalyticsEvent" VALUES
                ('a','2026-01-01','purchase'), ('a','2026-01-31','purchase'), ('b','2026-02-01','purchase'),
                ('c','2026-01-02','view'), ('d','2026-01-10','purchase'), ('e','2026-01-10','purchase');
            CREATE TEMP TABLE "WooCustomer" ("accountId" text, "wooId" int, email text, "totalSpent" numeric, "ordersCount" int);
            INSERT INTO "WooCustomer" VALUES ('mine',1,'a@test.invalid',100,2),('mine',2,'b@test.invalid',30,1),('other',1,'a@test.invalid',100,5);
            CREATE TEMP TABLE "WooOrder" ("accountId" text, "wooCustomerId" int, "billingEmail" text, status text, "dateCreated" timestamp);
            INSERT INTO "WooOrder" VALUES ('mine',1,NULL,'completed',now() - interval '1 day'),('other',2,NULL,'completed',now() - interval '1 day');
        `);
    });
    afterAll(async () => { await conn.end(); });

    it('retains purchase-only groups and separates event dates from activity dates', async () => {
        expect(await CROAnalytics.getConversionByDevice(...range, { throwOnError: true })).toEqual([
            { deviceType: 'Desktop', sessions: 2, purchases: 2, conversionRate: 100 },
            { deviceType: 'Unknown', sessions: 1, purchases: 0, conversionRate: 0 },
            { deviceType: 'Tablet', sessions: 0, purchases: 1, conversionRate: 0 }
        ]);
        expect(await CROAnalytics.getConversionBySource(...range, { throwOnError: true })).toEqual([
            { source: 'Search', sessions: 2, purchases: 2, conversionRate: 100 },
            { source: 'Direct', sessions: 1, purchases: 0, conversionRate: 0 },
            { source: 'Social', sessions: 0, purchases: 1, conversionRate: 0 }
        ]);
        expect(await CROAnalytics.getBounceRate(...range, { throwOnError: true }))
            .toEqual({ totalSessions: 3, bouncedSessions: 2, bounceRate: 66.67 });
    });

    it('counts repeat purchases once for exits, and keeps direct and purchase-only channels', async () => {
        expect(await AcquisitionAnalytics.getAcquisitionChannels(...range)).toMatchObject([
            { channel: 'Google', sessions: 2, conversions: 2, exitRate: 50, domainCount: 1 },
            { channel: 'Direct / None', sessions: 1, conversions: 0, exitRate: 100, domainCount: 0, domains: [] },
            { channel: 'Facebook', sessions: 0, conversions: 1, exitRate: 0, domainCount: 1 }
        ]);
    });

    it('bounds examples while retaining exact counts for large channels', async () => {
        await conn.query(`INSERT INTO "AnalyticsSession"
            SELECT 'url'||i,'large',now(),NULL,NULL,'https://s'||(i%30)||'.google.com/'||i,1 FROM generate_series(1,100000) i`);
        const rows = await AcquisitionAnalytics.getAcquisitionChannels('large');
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ channel: 'Google', domainCount: 100000, sessions: 100000 });
        expect(rows[0].domains).toHaveLength(20);
    });

    it('shares a scan for empty, simple and behavioural rules and skips invalid definitions', async () => {
        const high = { field: 'totalSpent', operator: 'gte', value: '100' };
        const recent = { field: 'purchasedWithinDays', operator: 'within', value: '7' };
        const email = { field: 'email', operator: 'startsWith', value: 'B@' };
        db.segments.mockResolvedValue([
            { id: 'all', criteria: { type: 'AND', rules: [] } },
            { id: 'either', criteria: { type: 'OR', rules: [high, email] } },
            { id: 'none', criteria: { type: 'AND', rules: [recent, email] } },
            { id: 'recent', criteria: { type: 'AND', rules: [recent] } },
            { id: 'invalid', criteria: {} }
        ]);
        db.query.mockClear();
        const ids = ['all', 'either', 'none', 'recent', 'invalid', 'foreign'];
        expect(await segmentService.getSegmentCounts('mine', ids)).toEqual({ all: 2, either: 2, none: 0, recent: 1 });
        expect(db.segments).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'mine', id: { in: ids } } }));
        expect(db.query).toHaveBeenCalledOnce();
    });
});
