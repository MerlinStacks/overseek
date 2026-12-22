import { esClient } from '../../utils/elastic';
import { Logger } from '../../utils/logger';
import { normalizeOrderStatus } from '../../constants/orderStatus';
import { prisma } from '../../utils/prisma';

export class SearchQueryService {

    /**
     * Get order counts grouped by status from PostgreSQL.
     * Why: Serves as a verification source when ES is suspected to be stale,
     * since Postgres is updated directly by both sync and webhooks.
     */
    static async getOrderStatusCountsFromDB(accountId: string): Promise<{ total: number; counts: Record<string, number> }> {
        try {
            const rows = await prisma.$queryRaw<Array<{ status: string; count: bigint }>>`
                SELECT status, COUNT(*)::bigint as count
                FROM "WooOrder"
                WHERE "accountId" = ${accountId}
                GROUP BY status
            `;

            const counts: Record<string, number> = {};
            let total = 0;
            for (const row of rows) {
                const count = Number(row.count);
                counts[row.status] = count;
                total += count;
            }

            return { total, counts };
        } catch (error) {
            Logger.error('Get Order Status Counts From DB Error', { error });
            return { total: 0, counts: {} };
        }
    }

    /**
     * Perform a multi-index search
     */
    static async globalSearch(accountId: string, query: string) {
        query = (query || '').trim();
        if (!query || query.length < 2) return { products: [], customers: [], orders: [] };

        try {
            const filter = [{ term: { accountId } }];
            const options = { requestTimeout: 4000, maxRetries: 0 };
            const limits = { size: 5, track_total_hits: false, timeout: '3s' };
            // Escape user wildcards while matching existing mixed-case keyword values.
            const emailPattern = `*${query.replace(/[\\*?]/g, '\\$&')}*`;

            // One round trip, with a separate top five for each result type.
            const { responses } = await esClient.msearch({ searches: [
                // 1. Products Search - Prioritize exact phrase matches
                { index: 'products', allow_partial_search_results: false },
                {
                    ...limits,
                    _source: ['id', 'name', 'sku'],
                    track_scores: true,
                    query: {
                        bool: {
                            filter,
                            should: [
                                // Highest priority: exact phrase match on name
                                { match_phrase: { name: { query, boost: 10 } } },
                                // High priority: all words present in name
                                { match: { name: { query, operator: 'and', boost: 5 } } },
                                // Medium priority: any words present in name
                                { match: { name: { query, boost: 2 } } },
                                // Lower priority: SKU and category matches
                                { term: { sku: { value: query.toUpperCase(), boost: 3 } } },
                                { match: { sku: { query, boost: 1 } } },
                                // Category name matching
                                {
                                    nested: {
                                        path: 'categories',
                                        query: { term: { 'categories.name': query } }
                                    }
                                }
                            ],
                            minimum_should_match: 1
                        }
                    },
                    sort: [{ _score: { order: 'desc' } }]
                },

                // 2. Customers Search
                { index: 'customers', allow_partial_search_results: false },
                {
                    ...limits,
                    _source: ['id', 'firstName', 'lastName', 'email'],
                    query: {
                        bool: {
                            filter,
                            should: [
                                { match: { firstName: query } },
                                { match: { lastName: query } },
                                { wildcard: { email: { value: emailPattern, case_insensitive: true } } }
                            ],
                            minimum_should_match: 1
                        }
                    }
                },

                // 3. Orders Search
                { index: 'orders', allow_partial_search_results: false },
                {
                    ...limits,
                    _source: ['id', 'number', 'status'],
                    query: {
                        bool: {
                            filter,
                            should: [
                                { term: { id: query } },
                                { term: { number: query } }
                            ],
                            minimum_should_match: 1
                        }
                    }
                }
            ] }, options);

            // A 200 from _msearch can still contain failed individual searches.
            if (responses.length !== 3) throw new Error('Incomplete Elasticsearch response');
            const [products, customers, orders] = responses.map(result => {
                if ('error' in result || result.timed_out || result._shards.failed > 0) {
                    throw new Error('Incomplete Elasticsearch results');
                }
                return result.hits.hits.map(hit => hit._source);
            });
            return { products, customers, orders };

        } catch (error) {
            throw new Error('Global search unavailable', { cause: error });
        }
    }

    static async searchOrders(accountId: string, query?: string, page: number = 1, limit: number = 50, tags?: string[], status?: string) {
        try {
            const must: any[] = [{ term: { accountId } }];

            // Status filter
            const normalizedStatus = normalizeOrderStatus(status);
            if (normalizedStatus && normalizedStatus !== 'all') {
                must.push({ term: { status: normalizedStatus } });
            }

            // Tag filter
            if (tags && tags.length > 0) {
                must.push({ terms: { tags: tags } });
            }

            if (query && query.trim().length > 0) {
                must.push({
                    bool: {
                        should: [
                            { term: { id: query } },
                            { match: { 'billing.first_name': { query, fuzziness: 'AUTO' } } },
                            { match: { 'billing.last_name': { query, fuzziness: 'AUTO' } } },
                            { match: { 'billing.email': query } },
                            // Search line item names
                            {
                                nested: {
                                    path: 'line_items',
                                    query: {
                                        match: { 'line_items.name': query }
                                    }
                                }
                            },
                            // Search order-level metadata
                            {
                                nested: {
                                    path: 'meta_data',
                                    query: {
                                        match: { 'meta_data.value': query }
                                    }
                                }
                            },
                            // Search line-item metadata (doubly nested)
                            {
                                nested: {
                                    path: 'line_items',
                                    query: {
                                        nested: {
                                            path: 'line_items.meta_data',
                                            query: {
                                                match: { 'line_items.meta_data.value': query }
                                            }
                                        }
                                    }
                                }
                            }
                        ],
                        minimum_should_match: 1
                    }
                });
            }

            const from = (page - 1) * limit;

            const result = await esClient.search({
                index: 'orders',
                query: { bool: { must } },
                sort: [{ date_created: 'desc' } as any],
                from,
                size: limit,
                track_total_hits: true
            });

            const hits = result.hits.hits || [];
            const total = (result.hits.total as any)?.value || 0;

            const orders = hits.map(h => h._source as any);
            const customerIds = Array.from(new Set(
                orders
                    .map(order => Number(order?.customer_id))
                    .filter(customerId => Number.isFinite(customerId) && customerId > 0)
            ));

            const customers = customerIds.length > 0
                ? await prisma.wooCustomer.findMany({
                    where: { accountId, wooId: { in: customerIds } },
                    select: { id: true, wooId: true, ordersCount: true }
                })
                : [];
            const customerMetaByWooId = new Map(customers.map(customer => [customer.wooId, {
                internalId: customer.id,
                wooId: customer.wooId,
                ordersCount: customer.ordersCount,
            }]));

            return {
                orders: orders.map(order => ({
                    ...order,
                    _customerMeta: customerMetaByWooId.get(Number(order?.customer_id)) ?? null,
                })),
                total,
                page,
                totalPages: Math.ceil(total / limit)
            };

        } catch (error) {
            Logger.error('Order Search Error', { error });
            return [];
        }
    }

    /**
     * Get order counts grouped by status using ES aggregation.
     * Returns a map of status -> count, plus total.
     */
    static async getOrderStatusCounts(accountId: string): Promise<{ total: number; counts: Record<string, number> }> {
        try {
            const result = await esClient.search({
                index: 'orders',
                size: 0,
                query: { term: { accountId } },
                track_total_hits: true,
                aggs: {
                    status_counts: {
                        terms: { field: 'status', size: 20 }
                    }
                }
            });

            const total = (result.hits.total as any)?.value || 0;
            const buckets = (result.aggregations as any)?.status_counts?.buckets || [];
            const counts: Record<string, number> = {};
            for (const bucket of buckets) {
                counts[bucket.key] = bucket.doc_count;
            }

            return { total, counts };
        } catch (error) {
            Logger.error('Get Order Status Counts Error', { error });
            return { total: 0, counts: {} };
        }
    }

    /**
     * Get all unique tags for orders in an account using ES aggregation
     */
    static async getOrderTags(accountId: string): Promise<string[]> {
        try {
            const result = await esClient.search({
                index: 'orders',
                size: 0,
                query: { term: { accountId } },
                aggs: {
                    unique_tags: {
                        terms: { field: 'tags', size: 500 }
                    }
                }
            });

            const buckets = (result.aggregations as any)?.unique_tags?.buckets || [];
            return buckets.map((b: any) => b.key);
        } catch (error) {
            Logger.error('Get Order Tags Error', { error });
            return [];
        }
    }
}
