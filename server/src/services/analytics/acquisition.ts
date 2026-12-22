import { prisma } from '../../utils/prisma';
import { Logger } from '../../utils/logger';
import { REVENUE_STATUSES } from '../../constants/orderStatus';
import { Prisma } from '@prisma/client';
import { reportWindow } from './reportWindow';

type Channel = {
    channel: string;
    sessions: number;
    conversions: number;
    buyers: number;
    domainCount: number;
    domains: string[];
};

export class AcquisitionAnalytics {

    /**
     * Get Acquisition Channels (Referrers)
     */
    static async getAcquisitionChannels(accountId: string, startDate?: string, endDate?: string) {
        const rows = await prisma.$queryRaw<Channel[]>(Prisma.sql`
            WITH active AS (
                SELECT s.id, s.referrer
                FROM "AnalyticsSession" s
                WHERE s."accountId" = ${accountId} ${reportWindow(Prisma.sql`s."lastActiveAt"`, startDate, endDate)}
            ), purchases AS (
                SELECT s.id, s.referrer, count(*) AS sales
                FROM "AnalyticsEvent" e JOIN "AnalyticsSession" s ON s.id = e."sessionId"
                WHERE s."accountId" = ${accountId} AND e.type = 'purchase'
                    ${reportWindow(Prisma.sql`e."createdAt"`, startDate, endDate)}
                GROUP BY s.id
            ), activity AS (
                SELECT NULLIF(COALESCE(a.referrer, p.referrer), '') AS url,
                    a.id IS NOT NULL AS active, p.sales
                FROM active a FULL JOIN purchases p USING (id)
            ), authorities AS (
                -- Keep one example per authority; count every distinct URL, including
                -- purchase-only sessions, without collecting all the URLs in an array.
                SELECT lower(split_part(split_part(split_part(
                           CASE WHEN starts_with(url, 'https://') THEN substr(url, 9)
                                WHEN starts_with(url, 'http://') THEN substr(url, 8)
                                ELSE regexp_replace(trim(url), '^(https?:)?//', '', 'i') END,
                           '/', 1), '?', 1), '#', 1)) COLLATE "C" AS authority,
                       count(*) FILTER (WHERE active) AS visits, COALESCE(SUM(sales), 0) AS sales, count(sales) AS buyers,
                       count(DISTINCT url COLLATE "C") AS urls, min(url COLLATE "C") AS example
                FROM activity GROUP BY 1
            ), hosts AS MATERIALIZED (
                -- Parse port, credentials and mobile subdomains once per authority,
                -- not once per distinct tracking URL.
                SELECT *, regexp_replace(split_part(split_part(authority, '@', -1), ':', 1),
                    '^(www[.])?(m[.])?(l[.])?(lm[.])?', '') AS host
                FROM authorities
            ), classified AS (
                SELECT *, CASE
                    WHEN host IS NULL OR host = '' THEN 'Direct / None'
                    WHEN host LIKE '%facebook.%' OR host IN ('fb.com', 'fb.me') THEN 'Facebook'
                    WHEN host LIKE '%instagram.%' THEN 'Instagram'
                    WHEN host LIKE '%google.%' THEN 'Google'
                    WHEN host LIKE '%youtube.%' OR host = 'youtu.be' THEN 'YouTube'
                    WHEN host LIKE '%tiktok.%' THEN 'TikTok'
                    WHEN host LIKE '%bing.%' THEN 'Bing'
                    WHEN host LIKE '%yahoo.%' THEN 'Yahoo'
                    WHEN host LIKE '%duckduckgo.%' THEN 'DuckDuckGo'
                    WHEN host LIKE '%linkedin.%' THEN 'LinkedIn'
                    WHEN host LIKE '%twitter.%' OR host = 'x.com' OR host LIKE '%t.co%' THEN 'X / Twitter'
                    WHEN host LIKE '%pinterest.%' THEN 'Pinterest'
                    WHEN host LIKE '%reddit.%' THEN 'Reddit'
                    ELSE host END AS channel
                FROM hosts
            ), ranked AS (
                SELECT *, row_number() OVER (PARTITION BY channel ORDER BY example) AS pos
                FROM classified
            )
            SELECT channel, SUM(visits)::float8 AS sessions, SUM(sales)::float8 AS conversions,
                   SUM(buyers)::float8 AS buyers, SUM(urls)::float8 AS "domainCount",
                   COALESCE(array_agg(left(example, 512) ORDER BY pos) FILTER (WHERE pos <= 20 AND example IS NOT NULL), '{}') AS domains
            FROM ranked GROUP BY channel ORDER BY sessions DESC, channel LIMIT 50
        `);
        return rows.map(({ buyers, ...row }) => ({
            ...row,
            exitRate: row.sessions ? Math.round(Math.max(row.sessions - buyers, 0) / row.sessions * 10000) / 100 : 0
        }));
    }

    /**
     * Get Acquisition Campaigns (UTM)
     */
    static async getAcquisitionCampaigns(accountId: string, startDate?: string, endDate?: string) {
        try {
            const dateFilter: any = {};
            if (startDate) dateFilter.gte = new Date(startDate);
            if (endDate) dateFilter.lte = new Date(endDate);

            const normalizeCampaign = (source?: string | null, medium?: string | null, campaign?: string | null) => ({
                source: source || '(direct)',
                medium: medium || '(none)',
                campaign: campaign || '(not set)'
            });

            const getKey = (source?: string | null, medium?: string | null, campaign?: string | null) => {
                const normalized = normalizeCampaign(source, medium, campaign);
                return `${normalized.source}\u0000${normalized.medium}\u0000${normalized.campaign}`;
            };

            const [sessionGroups, purchaseEvents] = await Promise.all([
                prisma.analyticsSession.groupBy({
                    by: ['utmSource', 'utmMedium', 'utmCampaign'],
                    where: {
                        accountId,
                        OR: [
                            { utmSource: { not: null } },
                            { utmCampaign: { not: null } }
                        ],
                        ...(Object.keys(dateFilter).length > 0 && { lastActiveAt: dateFilter })
                    },
                    _count: { id: true },
                    orderBy: { _count: { id: 'desc' } },
                    take: 50
                }),
                prisma.analyticsEvent.findMany({
                    where: {
                        session: { accountId },
                        type: 'purchase',
                        ...(Object.keys(dateFilter).length > 0 && { createdAt: dateFilter })
                    },
                    select: {
                        orderId: true,
                        session: { select: { utmSource: true, utmMedium: true, utmCampaign: true } }
                    }
                })
            ]);

            const orderIds = Array.from(new Set(purchaseEvents.map(event => event.orderId).filter((id): id is number => typeof id === 'number')));
            const orders = orderIds.length > 0 ? await prisma.wooOrder.findMany({
                where: {
                    accountId,
                    wooId: { in: orderIds },
                    status: { in: REVENUE_STATUSES },
                    ...(Object.keys(dateFilter).length > 0 && { dateCreated: dateFilter })
                },
                select: { wooId: true, total: true }
            }) : [];
            const revenueByOrderId = new Map(orders.map(order => [order.wooId, Number(order.total)]));

            const campaigns = new Map<string, {
                source: string;
                medium: string;
                campaign: string;
                sessions: number;
                conversions: number;
                revenue: number;
                countedOrders: Set<number>;
            }>();

            const ensureCampaign = (source?: string | null, medium?: string | null, campaign?: string | null) => {
                const normalized = normalizeCampaign(source, medium, campaign);
                const key = getKey(source, medium, campaign);
                if (!campaigns.has(key)) {
                    campaigns.set(key, {
                        ...normalized,
                        sessions: 0,
                        conversions: 0,
                        revenue: 0,
                        countedOrders: new Set()
                    });
                }
                return campaigns.get(key)!;
            };

            for (const group of sessionGroups) {
                const row = ensureCampaign(group.utmSource, group.utmMedium, group.utmCampaign);
                row.sessions = group._count.id;
            }

            for (const event of purchaseEvents) {
                const row = ensureCampaign(event.session?.utmSource, event.session?.utmMedium, event.session?.utmCampaign);
                row.conversions++;

                if (event.orderId && revenueByOrderId.has(event.orderId) && !row.countedOrders.has(event.orderId)) {
                    row.revenue += revenueByOrderId.get(event.orderId) || 0;
                    row.countedOrders.add(event.orderId);
                }
            }

            return Array.from(campaigns.values()).map(({ countedOrders: _countedOrders, ...row }) => row).sort((a, b) => b.sessions - a.sessions).slice(0, 50);
        } catch (error) {
            Logger.error('Analytics Campaigns Error', { error });
            return [];
        }
    }
}
