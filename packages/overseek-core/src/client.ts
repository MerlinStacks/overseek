import type {
  OverseekConfig,
  OrderListParams,
  OrderListResponse,
  Order,
  ProductListParams,
  ProductListResponse,
  Product,
  CustomerListParams,
  CustomerListResponse,
  Customer,
  SalesSummary,
  SalesChartParams,
  TopProduct,
  AdsSummary,
  ProductRankingParams,
  InventoryHealthItem,
  InventorySettings,
  PurchaseOrder,
  PurchaseOrderListParams,
  ConversationListParams,
  ConversationListResponse,
  Conversation,
  UnreadCountResponse,
  ReviewListParams,
  ReviewListResponse,
  SearchConsoleParams,
  SearchAnalyticsResponse,
  KeywordRanking,
  SyncStatus,
  DateRangeParams,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isInventoryItem(item: unknown): item is InventoryHealthItem {
  return isRecord(item) && typeof item.id === 'string' && Number.isSafeInteger(item.wooId)
    && typeof item.name === 'string' && (item.image === null || typeof item.image === 'string')
    && Number.isFinite(item.stock) && typeof item.velocity === 'string' && /^\d+\.\d{2}$/.test(item.velocity)
    && Number.isSafeInteger(item.daysRemaining);
}

function isSearchAnalytics(data: unknown): data is SearchAnalyticsResponse {
  return isRecord(data) && Array.isArray(data.queries) && data.count === data.queries.length
    && data.queries.every(row => isRecord(row) && typeof row.query === 'string'
      && Number.isSafeInteger(row.clicks) && Number.isSafeInteger(row.impressions)
      && Number.isFinite(row.ctr) && Number.isFinite(row.position));
}

export class OverseekClient {
  private baseUrl: string;
  private token: string;
  private accountId: string;

  constructor(config: OverseekConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.token = config.token;
    this.accountId = config.accountId;
  }

  // ── HTTP helpers ────────────────────────────

  private async request<T>(path: string, params?: Record<string, unknown>): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const res = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'x-account-id': this.accountId,
      },
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(30_000)
        : undefined,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new OverseekAPIError(res.status, body, path);
    }

    return res.json() as Promise<T>;
  }

  // ── Orders ──────────────────────────────────

  async listOrders(params?: OrderListParams): Promise<OrderListResponse> {
    return this.request<OrderListResponse>('/api/orders', params as Record<string, unknown>);
  }

  async getOrder(id: string): Promise<Order> {
    return this.request<Order>(`/api/orders/${encodeURIComponent(id)}`);
  }

  // ── Products ────────────────────────────────

  async listProducts(params?: ProductListParams): Promise<ProductListResponse> {
    return this.request<ProductListResponse>('/api/products', params as Record<string, unknown>);
  }

  async getProduct(id: string | number): Promise<Product> {
    return this.request<Product>(`/api/products/${encodeURIComponent(id)}`);
  }

  // ── Customers ───────────────────────────────

  async listCustomers(params?: CustomerListParams): Promise<CustomerListResponse> {
    return this.request<CustomerListResponse>('/api/customers', params as Record<string, unknown>);
  }

  async getCustomer(id: string): Promise<Customer> {
    return this.request<Customer>(`/api/customers/${encodeURIComponent(id)}`);
  }

  // ── Analytics ───────────────────────────────

  async getSalesSummary(params?: DateRangeParams): Promise<SalesSummary> {
    return this.request<SalesSummary>('/api/analytics/sales', params as Record<string, unknown>);
  }

  async getSalesChart(params?: SalesChartParams): Promise<unknown> {
    return this.request('/api/analytics/sales-chart', params as Record<string, unknown>);
  }

  async getTopProducts(params?: DateRangeParams): Promise<TopProduct[]> {
    return this.request<TopProduct[]>('/api/analytics/top-products', params as Record<string, unknown>);
  }

  async getRecentOrders(): Promise<Order[]> {
    return this.request<Order[]>('/api/analytics/recent-orders');
  }

  async getAdsSummary(): Promise<AdsSummary> {
    return this.request<AdsSummary>('/api/analytics/ads-summary');
  }

  async getProductRankings(params?: ProductRankingParams): Promise<unknown> {
    return this.request('/api/analytics/products/ranking', params as Record<string, unknown>);
  }

  async getCustomerGrowth(params?: DateRangeParams): Promise<unknown> {
    return this.request('/api/analytics/customer-growth', params as Record<string, unknown>);
  }

  async getSalesForecast(days?: number): Promise<unknown> {
    return this.request('/api/analytics/forecast', days ? { days } : undefined);
  }

  async getAcquisitionChannels(params?: DateRangeParams): Promise<unknown> {
    return this.request('/api/analytics/acquisition/channels', params as Record<string, unknown>);
  }

  async getAnomalies(): Promise<unknown> {
    return this.request('/api/analytics/anomalies');
  }

  // ── Inventory ───────────────────────────────

  async getInventoryHealth(): Promise<InventoryHealthItem[]> {
    const items = await this.request<unknown>('/api/inventory/health');
    if (!Array.isArray(items) || !items.every(isInventoryItem)) {
      throw new TypeError('Invalid inventory health response');
    }
    return items;
  }

  async getInventorySettings(): Promise<InventorySettings> {
    return this.request<InventorySettings>('/api/inventory/settings');
  }

  async listPurchaseOrders(params?: PurchaseOrderListParams): Promise<PurchaseOrder[]> {
    return this.request<PurchaseOrder[]>('/api/inventory/purchase-orders', params as Record<string, unknown>);
  }

  async getPurchaseOrder(id: string): Promise<PurchaseOrder> {
    return this.request<PurchaseOrder>(`/api/inventory/purchase-orders/${encodeURIComponent(id)}`);
  }

  // ── Conversations / Inbox ───────────────────

  async listConversations(params?: ConversationListParams): Promise<ConversationListResponse> {
    return this.request<ConversationListResponse>('/api/chat/conversations', params as Record<string, unknown>);
  }

  async getConversation(id: string): Promise<Conversation> {
    return this.request<Conversation>(`/api/chat/${encodeURIComponent(id)}`);
  }

  async getUnreadCount(): Promise<UnreadCountResponse> {
    return this.request<UnreadCountResponse>('/api/chat/unread-count');
  }

  // ── Reviews ─────────────────────────────────

  async listReviews(params?: ReviewListParams): Promise<ReviewListResponse> {
    return this.request<ReviewListResponse>('/api/reviews', params as Record<string, unknown>);
  }

  // ── Search Console ──────────────────────────

  async getKeywordRankings(params: SearchConsoleParams = {}): Promise<KeywordRanking[]> {
    const { days, siteUrl, limit } = params;
    if ('startDate' in params || 'endDate' in params) {
      throw new RangeError('Search Console supports days instead of startDate/endDate');
    }
    if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 365)) {
      throw new RangeError('days must be an integer from 1 to 365');
    }
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
      throw new RangeError('limit must be a non-negative integer');
    }
    const data = await this.request<unknown>('/api/search-console/analytics', { days, siteUrl });
    if (!isSearchAnalytics(data)) throw new TypeError('Invalid search analytics response');
    return data.queries.slice(0, limit).map(({ query, position, clicks, impressions, ctr }) =>
      ({ keyword: query, position, clicks, impressions, ctr }));
  }

  // ── Sync Status ─────────────────────────────

  async getSyncStatus(): Promise<SyncStatus> {
    return this.request<SyncStatus>('/api/sync/status');
  }
}

// ── Error class ───────────────────────────────

export class OverseekAPIError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly path: string,
  ) {
    super(`OverSeek API error ${status} on ${path}: ${body.slice(0, 200)}`);
    this.name = 'OverseekAPIError';
  }
}
