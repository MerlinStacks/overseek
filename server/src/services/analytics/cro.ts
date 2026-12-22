import { Prisma } from '@prisma/client';
import { prisma } from '../../utils/prisma';
import { Logger } from '../../utils/logger';
import { reportWindow } from './reportWindow';

type Options = { throwOnError?: boolean };
type ConversionGroup = { label: string; sessions: number; purchases: number };
const percentage = (count: number, total: number) => total ? Math.round(count / total * 10000) / 100 : 0;

export class CROAnalytics {
    static async getConversionByDevice(accountId: string, startDate?: string, endDate?: string, options: Options = {}) {
        const groups = await this.conversionGroups(accountId, 'device', startDate, endDate, options);
        return groups.map(({ label, ...metrics }) => ({ deviceType: label, ...metrics }));
    }

    static async getConversionBySource(accountId: string, startDate?: string, endDate?: string, options: Options = {}) {
        const groups = await this.conversionGroups(accountId, 'source', startDate, endDate, options);
        return groups.map(({ label, ...metrics }) => ({ source: label, ...metrics }));
    }

    private static async conversionGroups(accountId: string, dimension: 'device' | 'source', start?: string, end?: string, options: Options = {}) {
        const label = dimension === 'device'
            ? Prisma.sql`COALESCE(NULLIF(s."deviceType", ''), 'Unknown')`
            : Prisma.sql`COALESCE(NULLIF(s."lastTouchSource", ''), 'Direct')`;
        try {
            // Aggregate separately so repeated purchases never multiply the session count,
            // and a purchase remains visible even if its session moved out of range.
            const groups = await prisma.$queryRaw<ConversionGroup[]>(Prisma.sql`
                SELECT label, SUM(visits)::float8 AS sessions, SUM(sales)::float8 AS purchases
                FROM (
                    SELECT ${label} AS label, count(*) AS visits, 0 AS sales
                    FROM "AnalyticsSession" s
                    WHERE s."accountId" = ${accountId} ${reportWindow(Prisma.sql`s."lastActiveAt"`, start, end)}
                    GROUP BY 1
                    UNION ALL
                    SELECT ${label}, 0, count(*)
                    FROM "AnalyticsEvent" e JOIN "AnalyticsSession" s ON s.id = e."sessionId"
                    WHERE s."accountId" = ${accountId} AND e.type = 'purchase'
                        ${reportWindow(Prisma.sql`e."createdAt"`, start, end)}
                    GROUP BY 1
                ) counts
                GROUP BY label ORDER BY sessions DESC, label
            `);
            return groups.map(row => ({ ...row, conversionRate: percentage(row.purchases, row.sessions) }));
        } catch (error) {
            Logger.error(`[CROAnalytics] Conversion by ${dimension} error`, { error });
            if (options.throwOnError) throw error;
            return [];
        }
    }

    static async getBounceRate(accountId: string, startDate?: string, endDate?: string, options: Options = {}) {
        try {
            const [counts] = await prisma.$queryRaw<{ totalSessions: number; bouncedSessions: number }[]>(Prisma.sql`
                SELECT count(*)::float8 AS "totalSessions",
                       (count(*) FILTER (WHERE "totalVisits" <= 1))::float8 AS "bouncedSessions"
                FROM "AnalyticsSession"
                WHERE "accountId" = ${accountId} ${reportWindow(Prisma.sql`"lastActiveAt"`, startDate, endDate)}
            `);
            return { ...counts, bounceRate: percentage(counts.bouncedSessions, counts.totalSessions) };
        } catch (error) {
            Logger.error('[CROAnalytics] Bounce rate error', { error });
            if (options.throwOnError) throw error;
            return { totalSessions: 0, bouncedSessions: 0, bounceRate: 0 };
        }
    }
}
