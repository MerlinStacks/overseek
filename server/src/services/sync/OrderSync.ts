import { BaseSync, SyncResult } from './BaseSync';
import { WooService } from '../woo';
import { prisma } from '../../utils/prisma';
import { IndexingService } from '../search/IndexingService';
import { OrderTaggingService } from '../OrderTaggingService';
import { EventBus, EVENTS } from '../events';
import { recordOrderLifecycle } from '../CriticalEventOutbox';
import { Logger } from '../../utils/logger';
import { WooOrderSchema, WooOrder } from './wooSchemas';
import { esClient } from '../../utils/elastic';
import { isExcludedOrderStatus, normalizeOrderStatus } from '../../constants/orderStatus';
import { recalculateCustomerTotals, updateCustomerTotals, withOrderTotalsTransaction } from './orderCustomerTotals';
import { materializeContact } from '../ContactMaterialization';
import { queueContactProjection } from '../ContactProjection';
import { importOrderSnapshot } from '../deliveryEstimates/importOrderSnapshot';
import { Prisma } from '@prisma/client';
import { mergeOrderTags } from '../OrderTaggingService';
import { campaignTrackingService } from '../CampaignTrackingService';
import { SyncJobData } from '../queue/SyncQueue';
import { parseWooOrderId } from '../../utils/orderIds';
import { isOlderOrder, orderVersion } from './orderVersion';

const PURCHASE_TRACKING_STATUSES = ['pending', 'processing', 'on-hold', 'completed'];

export class OrderSync extends BaseSync {
    protected entityType = 'orders';

    private async isFirstOrderForCustomer(accountId: string, order: WooOrder): Promise<boolean> {
        const rawEmail = (order as any).billing?.email;
        const billingEmail = rawEmail && rawEmail.trim() ? rawEmail.toLowerCase().trim() : null;
        const externalCustomerId = (order as any).customer_id > 0 ? Number((order as any).customer_id) : null;

        if (!billingEmail && !externalCustomerId) {
            return false;
        }

        const count = await prisma.wooOrder.count({
            where: {
                accountId,
                status: { in: PURCHASE_TRACKING_STATUSES },
                OR: [
                    ...(externalCustomerId ? [{ wooCustomerId: externalCustomerId }] : []),
                    ...(billingEmail ? [{ billingEmail }] : [])
                ]
            }
        });

        return count === 1;
    }

    protected async sync(woo: WooService, accountId: string, incremental: boolean, job?: any, syncId?: string, jobData?: SyncJobData): Promise<SyncResult> {
        const targeted = jobData?.wooOrderId !== undefined;
        const orderId = targeted ? parseWooOrderId(jobData.wooOrderId) : null;
        if (targeted && orderId === null) throw new Error('Invalid targeted WooCommerce order ID');
        const after = !targeted && incremental ? await this.getLastSync(accountId) : undefined;
        // A live purchase is not a historical baseline, even on a newly connected store.
        const isBaselineSync = !targeted && !after;
        let page = 1;
        let hasMore = true;
        let totalProcessed = 0;
        let totalDeleted = 0;
        let totalSkipped = 0;
        let validationFailures = 0;

        const syncStartedAt = new Date();
        let expectedTotal = 0;
        const fullScan = !targeted && !incremental;
        const seen = new Set<number>();
        let expectedPages = 0;

        while (hasMore) {
            const { data: rawOrders, totalPages, total } = targeted
                ? { data: [(await woo.getOrder(orderId!)).data], totalPages: 1, total: 1 }
                : await woo.getOrders({ page, after, per_page: 50 });
            if (targeted && rawOrders[0]?.id !== orderId) throw new Error('Targeted WooCommerce order unavailable or identity mismatch');
            if (page === 1) {
                expectedTotal = total;
                expectedPages = totalPages;
            }
            if (fullScan) {
                const reason = `Order sync incomplete on page ${page}:`;
                if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(totalPages) ||
                    (total === 0 ? totalPages !== 0 && totalPages !== 1 : totalPages < 1)) {
                    throw new Error(`${reason} missing or invalid X-WP-Total or X-WP-TotalPages. Check WooCommerce and proxy response headers.`);
                }
                if (total !== expectedTotal || totalPages !== expectedPages) {
                    throw new Error(`${reason} expected ${expectedTotal} orders / ${expectedPages} pages, received ${total} orders / ${totalPages} pages. Retry when store activity is lower.`);
                }
                if (!rawOrders.length && total > 0) {
                    throw new Error(`${reason} empty result despite ${total} orders / ${totalPages} pages. Check WooCommerce filters and caching.`);
                }
            }
            if (!rawOrders.length) {
                break;
            }


            const orders: WooOrder[] = [];
            const excludedWooIds: number[] = [];
            for (const raw of rawOrders) {
                const result = WooOrderSchema.safeParse(raw);
                if (result.success) {
                    if (fullScan) {
                        if (seen.has(result.data.id)) throw new Error(`Order sync incomplete on page ${page}: duplicate order ${result.data.id}. Check pagination and proxy caching.`);
                        seen.add(result.data.id);
                    }
                    const normalizedStatus = normalizeOrderStatus(result.data.status);
                    if (isExcludedOrderStatus(normalizedStatus)) {
                        // Track excluded-status orders per page (not across all pages)
                        // so we can touch their updatedAt without upserting new records.
                        excludedWooIds.push(result.data.id);
                        totalSkipped++;
                        Logger.debug('Skipping order with excluded status', {
                            accountId, syncId, orderId: result.data.id,
                            status: result.data.status
                        });
                        continue;
                    }
                    orders.push(result.data);
                } else {
                    if (targeted) throw new Error('Invalid targeted WooCommerce order response');
                    totalSkipped++;
                    validationFailures++;
                    Logger.warn('Skipping invalid order', {
                        accountId, syncId, orderId: raw?.id,
                        // Field paths and codes explain schema failures without logging customer data.
                        errors: result.error.issues.slice(0, 3).map(i => ({ path: i.path.join('.'), code: i.code }))
                    });
                }
            }

            // Touch updatedAt on non-standard-status orders that already exist in DB
            // so reconciliation doesn't delete them (they still exist in WooCommerce).
            // Uses raw SQL because Prisma's @updatedAt can't be set explicitly via Client.
            if (excludedWooIds.length > 0) {
                await prisma.$executeRawUnsafe(
                    `UPDATE "WooOrder" SET "updatedAt" = NOW() WHERE "accountId" = $1 AND "wooId" = ANY($2::int[])`,
                    accountId, excludedWooIds
                );
            }

            if (!orders.length) {
                hasMore = this.hasMorePages(page, totalPages, rawOrders.length, 50);
                if (job) {
                    const progress = totalPages > 0 ? Math.round((page / totalPages) * 100) : (hasMore ? 0 : 100);
                    await job.updateProgress(progress);
                    await this.assertNotCancelled(job);
                }
                page++;
                if (hasMore) await new Promise(r => setTimeout(r, 500));
                continue;
            }

            if (new Set(orders.map(order => order.id)).size !== orders.length) throw new Error('Duplicate order source identities; no source transition admitted');
            const snapshots = new Map<number, unknown>();
            const manualTags = new Map<number, string[]>();
            const existingOrders = await withOrderTotalsTransaction(accountId, async tx => {
                await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "WooOrder" WHERE "accountId" = ${accountId} AND "wooId" IN (${Prisma.join(orders.map(order => order.id))}) ORDER BY "id" FOR UPDATE`);
                const existing = await tx.wooOrder.findMany({
                    where: { accountId, wooId: { in: orders.map(o => o.id) } },
                    select: { wooId: true, status: true, wooCustomerId: true, billingEmail: true, rawData: true }
                });
                const associations: Array<{ wooId: number; status: string; wooCustomerId: number | null; billingEmail: string | null }> = [];
                const byId = new Map(existing.map(row => [row.wooId, row]));
                const contactIds: string[] = [];
                for (const order of orders) {
                    const prior = byId.get(order.id);
                    const previous = prior?.rawData;
                    const version = orderVersion(order);
                    if (isOlderOrder(version, previous)) {
                        // It exists upstream even though our local copy is newer.
                        if (fullScan) await tx.wooOrder.updateMany({
                            where: { accountId, wooId: order.id }, data: { updatedAt: new Date() }
                        });
                        continue;
                    }
                    const storedTags = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous.tags ?? [] : [];
                    const tags = mergeOrderTags(storedTags);
                    manualTags.set(order.id, tags);
                    const rawEmail = order.billing?.email;
                    const billingEmail = rawEmail && rawEmail.trim() ? rawEmail.toLowerCase().trim() : null;
                    const billingCountry = order.billing?.country || null;
                    const wooCustomerId = order.customer_id > 0 ? order.customer_id : null;
                    const data = {
                        status: normalizeOrderStatus(order.status),
                        total: order.total === '' ? '0' : order.total,
                        currency: order.currency,
                        billingEmail,
                        billingCountry,
                        wooCustomerId,
                        dateModified: version ?? new Date(),
                        rawData: { ...order, tags } as any
                    };
                    if (prior) associations.push(prior);
                    associations.push({ wooId: order.id, status: order.status, wooCustomerId, billingEmail });
                    const persisted = await tx.wooOrder.upsert({
                        where: { accountId_wooId: { accountId, wooId: order.id } },
                        update: data,
                        create: {
                            ...data, accountId, wooId: order.id, number: order.number,
                            dateCreated: new Date(order.date_created_gmt || order.date_created || new Date())
                        }
                    });
                    snapshots.set(order.id, await importOrderSnapshot(tx, accountId, order.id, order.meta_data, persisted?.deliveryEstimateSnapshot));
                    await recordOrderLifecycle(tx, accountId, { ...order, tags, deliveryEstimateSnapshot: snapshots.get(order.id) ?? null }, prior?.status ?? null, isBaselineSync);
                    const contact = await materializeContact(tx, accountId, {
                        source: 'ORDER', sourceKey: `order:${order.id}`, wooCustomerId, email: billingEmail,
                        firstName: order.billing?.first_name, lastName: order.billing?.last_name
                    });
                    contactIds.push(contact.id);
                }
                if (contactIds.length) {
                    await updateCustomerTotals(tx, accountId, associations, contactIds);
                    await queueContactProjection(tx, accountId, contactIds);
                }
                return existing;
            });
            const existingMap = new Map(existingOrders.map(o => [o.wooId, o.status]));
            const persistedOrders = orders.filter(order => snapshots.has(order.id))
                .map(order => ({ ...order, tags: manualTags.get(order.id) || [], deliveryEstimateSnapshot: snapshots.get(order.id) ?? null }));

            // Full sync also closes signals recovered by the periodic safety net.
            const { recordPurchasesImported } = await import('./SyncFreshness');
            if (persistedOrders.length) await recordPurchasesImported(accountId, persistedOrders.map(order => order.id));
            if (targeted) {
                const { queueOrderStockRefresh } = await import('./LiveStoreSync');
                for (const order of persistedOrders) await queueOrderStockRefresh(accountId, order, jobData?.sourceEventId);
            }

            let orderTagsMap: Map<number, string[]> | undefined;
            try {
                if (persistedOrders.length) orderTagsMap = await OrderTaggingService.extractTagsForOrders(accountId, persistedOrders);
            } catch (error: any) {
                Logger.warn('Tag coverage unavailable; existing search tags will be preserved by skipping this page indexing', { accountId, syncId, error: error.message });
            }


            // Build tags map (batch or individual fallback)
            const finalTagsMap = new Map<number, string[]>();

            for (const order of persistedOrders) {
                // Also run for unchanged/baseline orders so a full sync can
                // recover missed attribution without replaying flow actions.
                try {
                    await campaignTrackingService.trackOrderPurchase(accountId, order);
                } catch (error) {
                    Logger.warn('Failed to attribute synced order purchase', { accountId, orderId: order.id, error });
                }
                const normalizedStatus = normalizeOrderStatus(order.status);
                const existingStatus = existingMap.get(order.id);
                const isNew = !existingStatus;
                const isStatusChanged = existingStatus && existingStatus !== normalizedStatus;

                const orderDate = new Date(order.date_created_gmt || order.date_created || new Date());
                const isRecent = (new Date().getTime() - orderDate.getTime()) < 24 * 60 * 60 * 1000;

                if (!isBaselineSync && isNew && isRecent) {
                    EventBus.emit(EVENTS.ORDER.CREATED, { accountId, order });
                }

                if (isStatusChanged) {
                    EventBus.emit(EVENTS.ORDER.STATUS_CHANGED, {
                        accountId,
                        order,
                        previousStatus: existingStatus,
                        newStatus: normalizedStatus
                    });
                }

                const shouldEmitLifecycleChange = isStatusChanged || (isNew && !isBaselineSync);

                if ((normalizedStatus === 'processing' || normalizedStatus === 'on-hold') && shouldEmitLifecycleChange) {
                    EventBus.emit(EVENTS.ORDER.PAID, { accountId, order });
                }

                if (normalizedStatus === 'completed' && shouldEmitLifecycleChange) {
                    EventBus.emit(EVENTS.ORDER.COMPLETED, { accountId, order });
                }

                if (isNew && !isBaselineSync && await this.isFirstOrderForCustomer(accountId, order)) {
                    EventBus.emit(EVENTS.ORDER.FIRST, { accountId, order });
                }

                // Why gated: emitting for every order on every sync cycle causes
                // redundant BOM consumption checks. Only new/changed orders matter.
                if (shouldEmitLifecycleChange) {
                    EventBus.emit(EVENTS.ORDER.SYNCED, { accountId, order });
                }

                // Resolve tags
                if (orderTagsMap) {
                    const computed = orderTagsMap.get(order.id);
                    if (!computed) throw new Error('Incomplete order tag batch');
                    finalTagsMap.set(order.id, mergeOrderTags(order.tags, computed));
                }
            }

            // Bulk index entire page in one ES call
            try {
                if (orderTagsMap) await IndexingService.bulkIndexOrders(accountId, persistedOrders, finalTagsMap);
            } catch (error: any) {
                Logger.warn('Bulk index orders failed, skipping ES indexing for this page', { accountId, syncId, error: error.message });
            }
            totalProcessed += orders.length;

            Logger.info(`Synced batch of ${persistedOrders.length} orders`, { accountId, syncId, page, totalPages, skipped: totalSkipped });

            // use WooCommerce's x-wp-totalpages header instead of checking batch size
            // (batch size is unreliable due to WC filtering and Zod validation skips)
            hasMore = this.hasMorePages(page, totalPages, rawOrders.length, 50);

            if (job) {
                const progress = totalPages > 0 ? Math.round((page / totalPages) * 100) : 100;
                await job.updateProgress(progress);
                await this.assertNotCancelled(job);
            }

            page++;

            // Throttle API pagination to avoid overwhelming the WooCommerce store
            if (hasMore) await new Promise(r => setTimeout(r, 500));
        }

        // Throw before any sweep or BaseSync success checkpoint. A row count
        // alone cannot detect overlapping pages that omit a different ID.
        if (fullScan && (validationFailures || seen.size !== expectedTotal)) {
            throw new Error(`Order sync incomplete: verified ${seen.size}/${expectedTotal} distinct orders; ${validationFailures} invalid rows. Check page filters and order validation logs.`);
        }

        // Reconciliation: remove orders not touched during this full sync.
        // Count-first pattern: we check the 30% safety cap via SQL count() before
        // loading any IDs into Node memory. Previously we loaded every stale wooId
        // (even just to evaluate the cap), which on a store with 100k stale rows
        // put ~10MB of objects on the heap for a decision that doesn't need them.
        if (!targeted && !incremental && totalProcessed > 0 && validationFailures === 0) {
            const staleCount = await prisma.wooOrder.count({
                where: { accountId, updatedAt: { lt: syncStartedAt } }
            });

            if (staleCount > 0) {
                const localTotal = await prisma.wooOrder.count({ where: { accountId } });
                const MAX_DELETE_RATIO = 0.3;
                const maxDeletions = Math.max(10, Math.floor(localTotal * MAX_DELETE_RATIO));

                if (staleCount > maxDeletions) {
                    Logger.warn(`Reconciliation aborted: would delete ${staleCount}/${localTotal} orders (>${Math.round(MAX_DELETE_RATIO * 100)}% cap). Likely API issue.`, {
                        accountId, syncId,
                        toDelete: staleCount,
                        localTotal,
                        syncedTotal: totalProcessed
                    });
                } else {
                    // Select, delete and repair totals together. Keyset bounds remain valid after deletion.
                    const ES_DELETE_CHUNK = 500;
                    let cursor: string | undefined;
                    while (true) {
                        const chunk = await withOrderTotalsTransaction(accountId, async tx => {
                            const stale = await tx.wooOrder.findMany({
                                where: { accountId, updatedAt: { lt: syncStartedAt }, ...(cursor ? { id: { gt: cursor } } : {}) },
                                select: { id: true, wooId: true, wooCustomerId: true, billingEmail: true },
                                orderBy: { id: 'asc' },
                                take: ES_DELETE_CHUNK,
                            });
                            if (stale.length) {
                                // Lock selected rows against concurrent webhook updates, then recheck staleness.
                                const deleted = await tx.$queryRaw<typeof stale>`
                                    DELETE FROM "WooOrder" WHERE "accountId" = ${accountId}
                                    AND "id" = ANY(${stale.map(o => o.id)}::text[])
                                    AND "updatedAt" < ${syncStartedAt}
                                    RETURNING "id", "wooId", "wooCustomerId", "billingEmail"
                                `;
                                await updateCustomerTotals(tx, accountId, deleted);
                                // Do not commit away the retry set until ES acknowledges the deletes.
                                if (deleted.length) {
                                    const result = await esClient.bulk({ refresh: false, operations: deleted.map(o => (
                                        { delete: { _index: 'orders', _id: `${accountId}_${o.wooId}` } }
                                    )) }, { requestTimeout: 10000, maxRetries: 0 });
                                    if (result.items.some(item => item.delete?.error && item.delete.status !== 404)) {
                                        throw new Error('Failed to delete reconciled orders from Elasticsearch');
                                    }
                                }
                                return { stale, deleted };
                            }
                            return { stale, deleted: [] };
                        });
                        if (chunk.stale.length === 0) break;
                        totalDeleted += chunk.deleted.length;
                        cursor = chunk.stale[chunk.stale.length - 1].id;
                        if (job) await this.assertNotCancelled(job);
                        if (chunk.stale.length < ES_DELETE_CHUNK) break;
                    }

                    Logger.info(`Reconciliation: Deleted ${totalDeleted} orphaned orders`, { accountId, syncId });
                }
            }
        }

        const excludedByStatus = totalSkipped - validationFailures;
        const summary = { accountId, syncId, expectedTotal, totalProcessed, totalSkipped, excludedByStatus, validationFailures, incremental };
        if (validationFailures > 0 || (expectedTotal > 0 && totalProcessed + excludedByStatus < expectedTotal)) {
            Logger.warn(`Order sync incomplete: processed ${totalProcessed}/${expectedTotal} orders (${totalSkipped} skipped)`, summary);
        } else {
            Logger.info(`Order sync complete: ${totalProcessed}/${expectedTotal} orders processed (${excludedByStatus} excluded by status)`, {
                ...summary, totalDeleted
            });
        }

        // Targeted imports already repair their affected totals in the transaction above.
        if (!targeted) {
            if (!incremental || isBaselineSync) {
                await this.recalculateCustomerCounts(accountId, syncId);
            } else {
                // CustomerSync can change identities or replace totals even when no orders changed.
                // updatedAt also retains old associations for recovery after a failed ES attempt.
                await recalculateCustomerTotals(accountId, new Date(after!));
            }
        }

        // After a full sync, refresh ES indices to ensure all changes (including deletes) are searchable
        if (!targeted && !incremental) {
            try {
                await esClient.indices.refresh({ index: 'orders' });
                Logger.info('Refreshed ES orders index after full sync', { accountId, syncId });
            } catch (error: any) {
                Logger.warn('Failed to refresh ES orders index', { accountId, syncId, error: error.message });
            }
        }

        return { itemsProcessed: totalProcessed, itemsDeleted: totalDeleted };
    }

    /** Explicit full rebuild retained for recovery and existing protected callers. */
    protected async recalculateCustomerCounts(accountId: string, syncId?: string): Promise<void> {
        Logger.info('Rebuilding customer totals from local orders', { accountId, syncId });
        await this.recalculateCustomerTotals(accountId);
    }

    public async recalculateCustomerTotals(accountId: string): Promise<void> {
        await recalculateCustomerTotals(accountId);
    }
}
