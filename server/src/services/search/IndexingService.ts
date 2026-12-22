import { esClient, isElasticsearchAvailable } from '../../utils/elastic';
import { Logger } from '../../utils/logger';
import { normalizeOrderStatus } from '../../constants/orderStatus';

export class IndexingService {

    private static readonly PRODUCT_DOCUMENT_VERSION = 3;
    private static mappingsReady = false;

    static get indicesReady() {
        return this.mappingsReady;
    }

    private static async ensureIndex(index: string, { settings, properties }: any) {
        const options = { maxRetries: 0, requestTimeout: 10000 };
        if (!await esClient.indices.exists({ index }, options)) {
            try {
                await esClient.indices.create({ index, settings, mappings: { properties } }, options);
                return;
            } catch (error: any) {
                // Another instance may have created it; verify its mapping below.
                if (error.meta?.body?.error?.type !== 'resource_already_exists_exception') throw error;
            }
        }
        // Mapping conflicts require an explicit migration. Never drop a shared index.
        await esClient.indices.putMapping({ index, properties }, options);
        await esClient.indices.putSettings({ index, settings }, options);
    }

    static async initializeIndices() {
        this.mappingsReady = false;
        Logger.info('Initializing Elasticsearch indices...');
        if (!await isElasticsearchAvailable()) throw new Error('Elasticsearch unavailable');
        const jobs = new Map<string, Promise<void>>();
        const prepare = (index: string, mapping: any) => jobs.set(index, this.ensureIndex(index, mapping));

        // 1. Customers
        prepare('customers', {
            settings: {
                max_result_window: 50000
            },
            properties: {
                accountId: { type: 'keyword' },
                id: { type: 'keyword' },
                email: { type: 'keyword' },
                firstName: { type: 'text', fields: { keyword: { type: 'keyword' } } },
                lastName: { type: 'text', fields: { keyword: { type: 'keyword' } } },
                totalSpent: { type: 'float' },
                ordersCount: { type: 'integer' },
                dateCreated: { type: 'date' }
            }
        });

        // 2. Products
        prepare('products', {
            settings: {
                max_result_window: 50000
            },
            properties: {
                accountId: { type: 'keyword' },
                id: { type: 'keyword' },
                wooId: { type: 'integer' },
                projectionVersion: { type: 'integer' },
                name: { type: 'text' },
                nameSort: { type: 'keyword' },
                sku: { type: 'keyword' },
                stock_status: { type: 'keyword' },
                stock_quantity: { type: 'integer' },
                low_stock_amount: { type: 'integer' },
                price: { type: 'float' },
                date_created: { type: 'date' },
                mainImage: { type: 'keyword' },
                images: { type: 'nested', properties: { src: { type: 'keyword' } } },
                categories: { type: 'nested', properties: { name: { type: 'keyword' } } },
                seoScore: { type: 'integer' },
                merchantCenterScore: { type: 'integer' },
                cogs: { type: 'float' },
                type: { type: 'keyword' }
            }
        });

        // 3. Orders
        prepare('orders', {
            settings: {
                max_result_window: 50000
            },
            properties: {
                accountId: { type: 'keyword' },
                id: { type: 'keyword' },
                number: { type: 'keyword' },
                status: { type: 'keyword' },
                total: { type: 'float' },
                total_tax: { type: 'float' },
                net_sales: { type: 'float' },
                currency: { type: 'keyword' },
                date_created: { type: 'date' },
                tags: { type: 'keyword' },
                billing: { properties: { first_name: { type: 'text' }, last_name: { type: 'text' }, email: { type: 'keyword' } } },
                line_items: {
                    type: 'nested',
                    properties: {
                        name: { type: 'text', fields: { keyword: { type: 'keyword' } } },
                        sku: { type: 'keyword' },
                        productId: { type: 'keyword' },
                        variationId: { type: 'keyword' },
                        quantity: { type: 'integer' },
                        total: { type: 'float' },
                        total_tax: { type: 'float' },
                        net_total: { type: 'float' },
                        meta_data: {
                            type: 'nested',
                            properties: { key: { type: 'keyword' }, value: { type: 'text' } }
                        }
                    }
                },
            }
        });

        // 4. Ad Spend
        prepare('ad_spend', {
            settings: {
                max_result_window: 50000
            },
            properties: {
                accountId: { type: 'keyword' },
                spend: { type: 'float' },
                impressions: { type: 'integer' },
                clicks: { type: 'integer' },
                roas: { type: 'float' },
                currency: { type: 'keyword' },
                date_start: { type: 'date' },
                date_stop: { type: 'date' }
            }
        });

        // 5. Reviews
        prepare('reviews', {
            settings: {
                max_result_window: 50000
            },
            properties: {
                accountId: { type: 'keyword' },
                id: { type: 'keyword' },
                productId: { type: 'keyword' },
                productName: { type: 'text' },
                reviewer: { type: 'text' },
                rating: { type: 'integer' },
                content: { type: 'text' },
                status: { type: 'keyword' },
                dateCreated: { type: 'date' }
            }
        });

        const names = [...jobs.keys()];
        const outcomes = await Promise.allSettled(jobs.values());
        const failed = outcomes.flatMap((outcome, i) => {
            if (outcome.status === 'fulfilled') return [];
            Logger.error(`Failed to initialize index ${names[i]}`, { error: outcome.reason?.message });
            return [names[i]];
        });
        if (failed.length) throw new Error(`Failed to initialize Elasticsearch indices: ${failed.join(', ')}`);
        this.mappingsReady = true;
        Logger.info('Elasticsearch indices initialization complete.');
    }

    static async indexCustomer(accountId: string, customer: any, refresh: boolean = true) {
        const externalId = customer.wooId ?? customer.id;
        const rawData = customer.rawData || customer;
        await esClient.index({
            index: 'customers',
            id: `${accountId}_${externalId}`,
            document: {
                accountId,
                id: customer.wooId != null ? customer.id : externalId,
                wooId: externalId,
                email: customer.email,
                firstName: customer.firstName ?? customer.first_name,
                lastName: customer.lastName ?? customer.last_name,
                totalSpent: parseFloat(String(customer.totalSpent ?? customer.total_spent ?? 0)),
                ordersCount: customer.ordersCount ?? customer.orders_count ?? 0,
                dateCreated: customer.dateCreated ?? customer.date_created ?? customer.createdAt,
                rawData,
                contactStatus: rawData.contactStatus
            },
            refresh
        });
    }

    static async indexProduct(accountId: string, product: any, refresh: boolean = true) {
        // Handle both Prisma object (camelCase) and raw Woo object (snake_case)
        const rawData = product.rawData || product;
        const externalId = product.wooId ?? product.id;

        if (product.status === 'trash' || rawData.status === 'trash') {
            await this.deleteProduct(accountId, externalId);
            return;
        }

        await esClient.index({
            index: 'products',
            id: `${accountId}_${externalId}`,
            document: {
                accountId,
                id: product.id,
                projectionVersion: this.PRODUCT_DOCUMENT_VERSION,
                wooId: externalId,
                name: product.name,
                nameSort: product.name?.toLowerCase() || '',
                sku: product.sku,
                stock_status: product.stockStatus || product.stock_status,
                stock_quantity: product.stockQuantity ?? product.stock_quantity ?? null,
                low_stock_amount: product.low_stock_amount ?? 5,
                price: parseFloat(product.price?.toString() || '0'),
                date_created: product.dateCreated || product.createdAt || product.date_created,
                mainImage: product.mainImage || product.images?.[0]?.src || null,
                images: (Array.isArray(product.images) ? product.images : rawData.images)?.map((img: any) => ({ src: img.src })) || [],
                categories: rawData.categories?.map((cat: any) => ({ name: cat.name })) || [],
                seoScore: product.seoScore || 0,
                merchantCenterScore: product.merchantCenterScore || 0,
                cogs: product.cogs ? parseFloat(product.cogs.toString()) : 0,
                type: rawData.type || 'simple',
                variations: product.variations?.map((v: any) => ({
                    id: v.wooId ?? v.id,
                    stock_status: v.stockStatus || v.stock_status,
                    stock_quantity: v.stockQuantity ?? v.stock_quantity ?? null,
                    price: parseFloat(v.price?.toString() || '0'),
                    sku: v.sku
                })) || []
            },
            refresh
        });
    }

    static async indexOrder(accountId: string, order: any, tags: string[] = [], refresh: boolean = true, signal?: AbortSignal) {
        await esClient.index({
            index: 'orders',
            id: `${accountId}_${order.id}`,
            document: {
                accountId,
                id: order.id,
                number: order.number ?? order.id,
                status: normalizeOrderStatus(order.status),
                total: parseFloat(order.total),
                total_tax: parseFloat(order.total_tax || '0'),
                net_sales: parseFloat(order.total) - parseFloat(order.total_tax || '0'),
                currency: order.currency,
                date_created: IndexingService.formatDateToUTC(order.date_created_gmt || order.date_created),
                payment_method_title: order.payment_method_title || '',
                customer_id: order.customer_id || 0,
                tags: (await import('../OrderTaggingService')).mergeOrderTags(order.tags ?? [], tags),
                billing: order.billing,
                line_items: order.line_items?.map((item: any) => ({
                    name: item.name,
                    sku: item.sku,
                    productId: item.product_id,
                    variationId: item.variation_id || 0,
                    quantity: item.quantity,
                    total: parseFloat(item.total || '0') + parseFloat(item.total_tax || '0'),
                    total_tax: parseFloat(item.total_tax || '0'),
                    net_total: parseFloat(item.total || '0'),
                    meta_data: item.meta_data?.map((m: any) => ({
                        key: m.key,
                        value: typeof m.value === 'string' ? m.value : JSON.stringify(m.value)
                    })) || []
                })) || [],
                meta_data: order.meta_data?.map((m: any) => ({
                    key: m.key,
                    value: typeof m.value === 'string' ? m.value : JSON.stringify(m.value)
                })) || []
            },
            refresh
        }, signal ? { signal, requestTimeout: 15000 } : undefined);
    }

    static async indexReview(accountId: string, review: any, refresh: boolean = true) {
        await esClient.index({
            index: 'reviews',
            id: `${accountId}_${review.id}`,
            document: {
                accountId,
                id: review.id,
                productId: review.product_id,
                productName: review.product_name,
                reviewer: review.reviewer,
                rating: review.rating,
                content: review.review,
                status: review.status,
                dateCreated: review.date_created
            },
            refresh
        });
    }

    // --- Bulk Indexing Methods (for sync) ---

    /**
     * Bulk index reviews in a single ES request.
     */
    static async bulkIndexReviews(accountId: string, reviews: any[]) {
        if (!reviews.length) return;
        if (!await isElasticsearchAvailable()) return;

        const operations = reviews.flatMap(review => [
            { index: { _index: 'reviews', _id: `${accountId}_${review.id}` } },
            {
                accountId,
                id: review.id,
                productId: review.product_id,
                productName: review.product_name,
                reviewer: review.reviewer,
                rating: review.rating,
                content: review.review,
                status: review.status,
                dateCreated: review.date_created
            }
        ]);

        const result = await esClient.bulk({ operations, refresh: 'wait_for' });
        if (result.errors) {
            const failed = result.items.filter((item: any) => item.index?.error);
            Logger.warn(`Bulk index reviews: ${failed.length}/${reviews.length} failed`, { accountId });
        }
    }

    /**
     * Bulk index orders in a single ES request.
     * tagsMap: Map<orderId, tags[]> for per-order tags.
     */
    static async bulkIndexOrders(accountId: string, orders: any[], tagsMap?: Map<number, string[]>) {
        if (!orders.length) return;
        if (!await isElasticsearchAvailable()) return;

        const { mergeOrderTags } = await import('../OrderTaggingService');
        const operations = orders.flatMap(order => {
            const tags = mergeOrderTags(order.tags ?? [], tagsMap?.get(order.id) || []);
            return [
                { index: { _index: 'orders', _id: `${accountId}_${order.id}` } },
                {
                    accountId,
                    id: order.id,
                    number: order.number ?? order.id,
                    status: normalizeOrderStatus(order.status),
                    total: parseFloat(order.total),
                    total_tax: parseFloat(order.total_tax || '0'),
                    net_sales: parseFloat(order.total) - parseFloat(order.total_tax || '0'),
                    currency: order.currency,
                    date_created: IndexingService.formatDateToUTC(order.date_created_gmt || order.date_created),
                    payment_method_title: order.payment_method_title || '',
                    customer_id: order.customer_id || 0,
                    tags,
                    billing: order.billing,
                    line_items: order.line_items?.map((item: any) => ({
                        name: item.name,
                        sku: item.sku,
                        productId: item.product_id,
                        variationId: item.variation_id || 0,
                        quantity: item.quantity,
                        total: parseFloat(item.total || '0') + parseFloat(item.total_tax || '0'),
                        total_tax: parseFloat(item.total_tax || '0'),
                        net_total: parseFloat(item.total || '0'),
                        meta_data: item.meta_data?.map((m: any) => ({
                            key: m.key,
                            value: typeof m.value === 'string' ? m.value : JSON.stringify(m.value)
                        })) || []
                    })) || [],
                    meta_data: order.meta_data?.map((m: any) => ({
                        key: m.key,
                        value: typeof m.value === 'string' ? m.value : JSON.stringify(m.value)
                    })) || []
                }
            ];
        });

        const result = await esClient.bulk({ operations, refresh: 'wait_for' });
        if (result.errors) {
            const failed = result.items.filter((item: any) => item.index?.error);
            Logger.warn(`Bulk index orders: ${failed.length}/${orders.length} failed`, { accountId });
        }
    }

    /**
     * Bulk index customers in a single ES request.
     */
    static async bulkIndexCustomers(accountId: string, customers: any[]) {
        if (!customers.length) return;
        if (!await isElasticsearchAvailable()) return;

        const operations = customers.flatMap(c => [
            { index: { _index: 'customers', _id: `${accountId}_${c.id}` } },
            {
                accountId,
                id: c.id,
                email: c.email,
                firstName: c.first_name,
                lastName: c.last_name,
                totalSpent: parseFloat(c.total_spent || '0'),
                ordersCount: c.orders_count || 0,
                dateCreated: c.date_created
            }
        ]);

        const result = await esClient.bulk({ operations, refresh: 'wait_for' });
        if (result.errors) {
            const failed = result.items.filter((item: any) => item.index?.error);
            Logger.warn(`Bulk index customers: ${failed.length}/${customers.length} failed`, { accountId });
        }
    }

    /**
     * Bulk index products in a single ES request.
     */
    static async bulkIndexProducts(accountId: string, products: any[], refresh: false | 'wait_for' = 'wait_for') {
        for (const product of products) {
            if (product.status === 'trash' || product.rawData?.status === 'trash') {
                await this.deleteProduct(accountId, product.wooId ?? product.id);
            }
        }
        products = products.filter(product => product.status !== 'trash' && product.rawData?.status !== 'trash');
        if (!products.length) return;
        if (!await isElasticsearchAvailable()) throw new Error('Elasticsearch unavailable during product indexing');

        const operations = products.flatMap(product => {
            const rawData = product.rawData || product;
            const externalId = product.wooId ?? product.id;
            return [
                { index: { _index: 'products', _id: `${accountId}_${externalId}` } },
                {
                    accountId,
                    id: product.id,
                    projectionVersion: this.PRODUCT_DOCUMENT_VERSION,
                    wooId: externalId,
                    name: product.name,
                    nameSort: product.name?.toLowerCase() || '',
                    sku: product.sku,
                    stock_status: product.stockStatus || product.stock_status,
                    stock_quantity: product.stockQuantity ?? product.stock_quantity ?? null,
                    low_stock_amount: product.low_stock_amount ?? 5,
                    price: parseFloat(product.price?.toString() || '0'),
                    date_created: product.dateCreated || product.createdAt || product.date_created,
                    mainImage: product.mainImage || product.images?.[0]?.src || null,
                    images: (Array.isArray(product.images) ? product.images : rawData.images)?.map((img: any) => ({ src: img.src })) || [],
                    categories: rawData.categories?.map((cat: any) => ({ name: cat.name })) || [],
                    seoScore: product.seoScore || 0,
                    merchantCenterScore: product.merchantCenterScore || 0,
                    cogs: product.cogs ? parseFloat(product.cogs.toString()) : 0,
                    type: rawData.type || 'simple',
                    variations: product.variations?.map((v: any) => ({
                        id: v.wooId ?? v.id,
                        stock_status: v.stockStatus || v.stock_status,
                        stock_quantity: v.stockQuantity ?? v.stock_quantity ?? null,
                        price: parseFloat(v.price?.toString() || '0'),
                        sku: v.sku
                    })) || []
                }
            ];
        });

        const result = await esClient.bulk({ operations, refresh });
        if (result.errors) {
            const failed = result.items.filter((item: any) => item.index?.error);
            Logger.warn(`Bulk index products: ${failed.length}/${products.length} failed`, { accountId });
            throw new Error(`Bulk index products failed for ${failed.length}/${products.length} documents`);
        }
    }

    /**
     * Rebuild one account's product projection from PostgreSQL.
     * The database remains the source of truth and the public document payload
     * keeps its existing internal `id`; only Elasticsearch's private `_id`
     * changes to the stable WooCommerce ID.
     */
    static async rebuildProductsForAccount(accountId: string): Promise<number> {
        const { prisma } = await import('../../utils/prisma');

        const batchSize = 200;
        let cursor: string | undefined;
        let indexed = 0;

        while (true) {
            const products = await prisma.wooProduct.findMany({
                where: { accountId, ...(cursor ? { id: { gt: cursor } } : {}) },
                include: { variations: true },
                orderBy: { id: 'asc' },
                take: batchSize,
            });

            if (products.length === 0) break;
            await this.bulkIndexProducts(accountId, products, false);
            indexed += products.length;
            cursor = products[products.length - 1].id;
            if (products.length < batchSize) break;
        }

        // Publish replacement documents before pruning legacy IDs. Concurrent
        // current-version writes must also survive this account's cleanup.
        const refreshed = await esClient.indices.refresh({ index: 'products' });
        if (refreshed._shards.failed) throw new Error('Product projection refresh incomplete');
        const cleanup = await esClient.deleteByQuery({
            index: 'products',
            query: { bool: {
                filter: [{ term: { accountId } }],
                must_not: [{ range: { projectionVersion: { gte: this.PRODUCT_DOCUMENT_VERSION } } }]
            } },
            refresh: true,
            conflicts: 'proceed'
        });
        if (cleanup.timed_out || cleanup.failures?.length || cleanup.version_conflicts) {
            throw new Error('Product projection cleanup incomplete');
        }
        return indexed;
    }

    /** Rebuild product documents once when their indexed projection changes. */
    static async ensureProductIndexProjection(): Promise<void> {
        if (!await isElasticsearchAvailable()) return;

        const mappings = await esClient.indices.getMapping({ index: 'products' }) as any;
        const currentMeta = mappings?.products?.mappings?._meta || {};
        if (Number(currentMeta.overseekProductDocumentVersion || 0) >= this.PRODUCT_DOCUMENT_VERSION) {
            return;
        }

        const { prisma } = await import('../../utils/prisma');
        const accounts = await prisma.account.findMany({ select: { id: true } });

        for (const account of accounts) {
            const indexed = await this.rebuildProductsForAccount(account.id);
            Logger.info('Rebuilt product index projection', {
                accountId: account.id,
                indexed
            });
        }

        await esClient.indices.putMapping({
            index: 'products',
            _meta: {
                ...currentMeta,
                overseekProductDocumentVersion: this.PRODUCT_DOCUMENT_VERSION
            }
        } as any);
    }

    /**
     * Delete a single customer from the index
     */
    static async deleteCustomer(accountId: string, wooId: number) {
        try {
            await esClient.delete({
                index: 'customers',
                id: `${accountId}_${wooId}`,
                refresh: true
            });
            Logger.info(`Deleted customer from ES`, { accountId, wooId });
        } catch (error: any) {
            // Ignore 404 errors (already deleted)
            if (error.meta?.statusCode !== 404) {
                Logger.warn(`Failed to delete customer from ES`, { accountId, wooId, error: error.message });
            }
        }
    }

    /**
     * Delete a single product from the index
     */
    static async deleteProduct(accountId: string, wooId: number) {
        try {
            await esClient.delete({
                index: 'products',
                id: `${accountId}_${wooId}`,
                refresh: true
            });
            Logger.info(`Deleted product from ES`, { accountId, wooId });
        } catch (error: any) {
            if (error.meta?.statusCode !== 404) {
                Logger.warn(`Failed to delete product from ES`, { accountId, wooId, error: error.message });
                throw error;
            }
        }
    }

    /**
     * Delete a single order from the index
     */
    static async deleteOrder(accountId: string, wooId: number) {
        try {
            await esClient.delete({
                index: 'orders',
                id: `${accountId}_${wooId}`,
                refresh: true
            });
            Logger.info(`Deleted order from ES`, { accountId, wooId });
        } catch (error: any) {
            if (error.meta?.statusCode !== 404) {
                Logger.warn(`Failed to delete order from ES`, { accountId, wooId, error: error.message });
            }
        }
    }

    static async deleteAccountData(accountId: string) {
        Logger.info(`Deleting Elasticsearch data for account ${accountId}...`);
        const indices = ['customers', 'products', 'orders', 'reviews', 'ad_spend'];

        for (const index of indices) {
            try {
                const exists = await esClient.indices.exists({ index });
                if (exists) {
                    await esClient.deleteByQuery({
                        index,
                        query: {
                            term: { accountId: accountId }
                        },
                        refresh: true
                    });
                }
            } catch (error: any) {
                Logger.error(`Failed to delete data from index ${index} for account ${accountId}`, { error: error.message });
            }
        }

        // Failsafe Verification
        let remainingDocs = 0;
        for (const index of indices) {
            try {
                const exists = await esClient.indices.exists({ index });
                if (exists) {
                    const { count } = await esClient.count({
                        index,
                        query: {
                            term: { accountId: accountId }
                        }
                    });
                    if (count > 0) {
                        remainingDocs += count;
                        Logger.warn(`Failsafe Warning: ${count} documents remain in ${index} for account ${accountId} after deletion query.`);
                    }
                }
            } catch (e) { /* ignore check error */ }
        }

        if (remainingDocs === 0) {
            Logger.info(`Successfully verified deletion of all ES data for account ${accountId}.`);
        }
    }

    private static formatDateToUTC(dateString: string): string {
        if (!dateString) return new Date().toISOString();
        // If it already ends in Z, assume it's UTC
        if (dateString.endsWith('Z')) return dateString;
        // Otherwise, append Z to force UTC interpretation for GMT strings
        return `${dateString}Z`;
    }
}
