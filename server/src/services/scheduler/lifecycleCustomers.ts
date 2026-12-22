import { Prisma } from '@prisma/client';
import { prisma } from '../../utils/prisma';

type LifecycleCustomer = {
    wooId: number;
    email: string;
    firstName: string | null;
    lastName: string | null;
    ordersCount: number;
    totalSpent: Prisma.Decimal;
    lastPurchaseAt: Date;
};

const PAGE_SIZE = 500;

/** Release each database connection before dispatching any triggers. */
export async function* lifecycleCustomers(accountId: string, cutoff: Date) {
    let after: number | undefined;
    for (;;) {
        // COALESCE deliberately prefers an ID match even over a more recent
        // guest purchase. OFFSET 0 keeps the lookup from being inlined twice.
        const rows: LifecycleCustomer[] = await prisma.$queryRaw(Prisma.sql`
            SELECT c."wooId", c.email, c."firstName", c."lastName", c."ordersCount", c."totalSpent",
                   purchase."lastPurchaseAt"
            FROM "WooCustomer" c
            CROSS JOIN LATERAL (
                SELECT COALESCE(
                    (SELECT max(o."dateCreated") FROM "WooOrder" o
                     WHERE o."accountId" = c."accountId" AND c."wooId" <> 0
                       AND o."wooCustomerId" = c."wooId"
                       AND o.status IN ('processing', 'on-hold', 'completed')),
                    (SELECT o."dateCreated" FROM "WooOrder" o
                     WHERE o."accountId" = c."accountId" AND o."billingEmail" IS NOT NULL
                       AND lower(o."billingEmail") = lower(c.email)
                       AND o.status IN ('processing', 'on-hold', 'completed')
                     ORDER BY o."dateCreated" DESC LIMIT 1)
                ) AS "lastPurchaseAt" OFFSET 0
            ) purchase
            WHERE c."accountId" = ${accountId} AND c.email <> '' AND c."ordersCount" > 0
              ${after === undefined ? Prisma.empty : Prisma.sql`AND c."wooId" > ${after}`}
              AND purchase."lastPurchaseAt" < ${cutoff.toISOString()}::timestamp
            ORDER BY c."wooId" LIMIT ${PAGE_SIZE}
        `);
        yield* rows;
        if (rows.length < PAGE_SIZE) return;
        after = rows[rows.length - 1].wooId;
    }
}
