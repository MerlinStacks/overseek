/**
 * useOrders Hook
 *
 * Manages orders data fetching, filtering, pagination, and actions.
 * Extracted from OrdersPage.tsx for maintainability.
 */

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useAccount } from '../context/AccountContext';
import { useDebouncedValue } from './useDebouncedValue';
import { useVisibilityRefreshThrottle } from './useVisibilityRefreshThrottle';
import { useOrderAttributions } from './useOrderAttributions';
import { Logger } from '../utils/logger';
import { printPicklist } from '../utils/printPicklist';
import { emitCrossTabEvent, subscribeToCrossTabEvents } from '../utils/productCrossTabEvents';

interface Order {
    id: number;
    status: string;
    total: number;
    currency: string;
    date_created: string;
    customer_id?: number;
    tags?: string[];
    _customerMeta?: { ordersCount?: number } | null;
    billing: {
        first_name: string;
        last_name: string;
        email: string;
    };
    payment_method_title?: string;
    line_items: Array<{
        name: string;
        quantity: number;
    }>;
}

export function useOrders() {
    const [searchParams, setSearchParams] = useSearchParams();
    const { token, user } = useAuth();
    const { currentAccount } = useAccount();

    // Initialize from URL
    const tagsFromUrl = searchParams.get('tags');
    const searchFromUrl = searchParams.get('q');
    const statusFromUrl = searchParams.get('status');
    const pageFromUrl = Number(searchParams.get('page') || '1');
    const initialPage = Number.isFinite(pageFromUrl) && pageFromUrl > 0 ? Math.trunc(pageFromUrl) : 1;

    // Core state
    const [orders, setOrders] = useState<Order[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSyncing, setIsSyncing] = useState(false);
    const [searchQuery, setSearchQuery] = useState(searchFromUrl || '');
    const [page, setPage] = useState(initialPage);
    const [limit, setLimit] = useState(20);
    const [totalPages, setTotalPages] = useState(1);
    const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

    // Tag filtering
    const [availableTags, setAvailableTags] = useState<string[]>([]);
    const [tagColors, setTagColors] = useState<Record<string, string>>({});
    const [selectedTags, setSelectedTags] = useState<string[]>(
        tagsFromUrl ? tagsFromUrl.split(',').filter(Boolean) : []
    );
    const [showTagDropdown, setShowTagDropdown] = useState(false);
    const [orderScope, setOrderScope] = useState('');
    const [refresh, setRefresh] = useState(0);

    // Status filter
    const [selectedStatus, setSelectedStatus] = useState(statusFromUrl || 'all');
    const [statusCountsKey, setStatusCountsKey] = useState(0);

    // Picklist state
    const [picklistStatus, setPicklistStatus] = useState('processing');
    const requestScope = JSON.stringify([user?.id, token, currentAccount?.id]);
    const accountId = currentAccount?.id;
    const visibleOrders = orderScope === requestScope ? orders : [];
    const { attributions, failedAttributions, retryAttributions } = useOrderAttributions(visibleOrders, accountId, token);
    const activeScope = useRef(requestScope);
    const picklistLock = useRef<string | null>(null), picklistAbort = useRef<AbortController | null>(null), picklistPreview = useRef<(() => void) | null>(null);
    const [picklistRequest, setPicklistRequest] = useState({ scope: '', busy: false });
    const isGeneratingPicklist = picklistRequest.scope === requestScope && picklistRequest.busy;
    useLayoutEffect(() => { activeScope.current = requestScope; return () => { picklistAbort.current?.abort(); picklistPreview.current?.(); activeScope.current = ''; }; }, [requestScope]);

    const debouncedSearch = useDebouncedValue(searchQuery, 400);
    const shouldRefreshOnVisible = useVisibilityRefreshThrottle(45_000);

    // Sync filter state to URL
    useEffect(() => {
        const params: Record<string, string> = {};
        if (selectedTags.length > 0) params.tags = selectedTags.join(',');
        if (debouncedSearch) params.q = debouncedSearch;
        if (selectedStatus && selectedStatus !== 'all') params.status = selectedStatus;
        if (page > 1) params.page = String(page);
        setSearchParams(params, { replace: true });
    }, [selectedTags, debouncedSearch, selectedStatus, page, setSearchParams]);

    // Fetch available tags
    useEffect(() => {
        if (!currentAccount || !token) return;
        const controller = new AbortController();
        fetch('/api/sync/orders/tags', {
            headers: { 'Authorization': `Bearer ${token}`, 'X-Account-ID': currentAccount.id },
            signal: controller.signal
        })
            .then(res => res.json())
            .then(data => { setAvailableTags(data.tags || []); setTagColors(data.tagColors || {}); })
            .catch(err => { if (err.name !== 'AbortError') { setAvailableTags([]); setTagColors({}); } });
        return () => controller.abort();
    }, [currentAccount, token]);

    // Every trigger invalidates the same effect. Even a fetch that ignores
    // cancellation cannot publish rows or clear a successor's loading state.
    const loadOrders = useCallback(async (signal: AbortSignal) => {
        if (!accountId || !token) return;
        setIsLoading(true);
        try {
            const params = new URLSearchParams();
            params.append('page', page.toString());
            params.append('limit', limit.toString());
            // Why debouncedSearch: using raw searchQuery causes fetches on every
            // keystroke, then re-fetches when the debounce fires (double-fetch).
            if (debouncedSearch) params.append('q', debouncedSearch);
            if (selectedTags.length > 0) params.append('tags', selectedTags.join(','));
            if (selectedStatus && selectedStatus !== 'all') params.append('status', selectedStatus);

            const res = await fetch(`/api/sync/orders/search?${params}`, {
                headers: { 'Authorization': `Bearer ${token}`, 'X-Account-ID': accountId },
                signal
            });
            if (!res.ok) throw new Error('Failed to fetch orders');

            const data = await res.json();
            if (signal.aborted) return;
            setOrderScope(requestScope);
            setOrders(data.orders || data);
            setTotalPages(data.totalPages || 1);
        } catch (err) {
            if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
            Logger.error('Failed to fetch orders', { error: err });
        } finally {
            if (!signal.aborted) setIsLoading(false);
        }
    }, [accountId, token, page, limit, debouncedSearch, selectedTags, selectedStatus, requestScope]);

    useEffect(() => {
        const controller = new AbortController();
        void loadOrders(controller.signal);
        return () => controller.abort();
    }, [loadOrders, refresh]);

    const refreshOrders = useCallback(() => {
        setRefresh(value => value + 1);
        setStatusCountsKey(value => value + 1);
    }, []);

    useEffect(() => {
        const unsubscribe = subscribeToCrossTabEvents((event) => {
            if (event.resource !== 'order' || event.accountId !== currentAccount?.id) {
                return;
            }

            refreshOrders();
        });

        return unsubscribe;
    }, [currentAccount?.id, refreshOrders]);

    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                if (!shouldRefreshOnVisible()) {
                    return;
                }
                refreshOrders();
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [refreshOrders, shouldRefreshOnVisible]);

    // Reset page on filter change
    useEffect(() => { setPage(1); }, [debouncedSearch, selectedTags, selectedStatus]);

    // Ref to hold the post-sync fetch timeout for cleanup
    const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const handleSync = useCallback(async () => {
        if (!currentAccount || !token) return;
        setIsSyncing(true);
        try {
            const res = await fetch('/api/sync/manual', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, 'X-Account-ID': currentAccount.id },
                body: JSON.stringify({ accountId: currentAccount.id, types: ['orders'] })
            });
            if (!res.ok) throw new Error('Sync failed');
            const result = await res.json();
            Logger.info('Sync started', { status: result.status });
            // Why ref: so cleanup can cancel if component unmounts during 2s delay
            if (activeScope.current !== requestScope) return;
            if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
            syncTimeoutRef.current = setTimeout(refreshOrders, 2000);
        } catch (err) {
            Logger.error('Sync failed', { error: err });
        } finally {
            setIsSyncing(false);
        }
    }, [currentAccount, token, refreshOrders, requestScope]);

    // Cleanup sync timeout on unmount
    useEffect(() => {
        return () => {
            if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
        };
    }, [requestScope]);

    const handleGeneratePicklist = useCallback(async () => {
        if (!currentAccount || !token || picklistLock.current === requestScope) return;
        const scope = requestScope;
        picklistLock.current = scope; picklistAbort.current?.abort(); picklistAbort.current = new AbortController();
        setPicklistRequest({ scope, busy: true });
        try {
            const params = new URLSearchParams({ status: picklistStatus, limit: '100' });
            const res = await fetch(`/api/inventory/picklist?${params}`, {
                signal: picklistAbort.current.signal,
                headers: { 'Authorization': `Bearer ${token}`, 'X-Account-ID': currentAccount.id }
            });
            if (res.ok) {
                const data = await res.json();
                if (activeScope.current !== scope) return;
                if (data.length === 0) alert('No items found for the selected status.');
                else { picklistPreview.current?.(); picklistPreview.current = printPicklist({ accountId: currentAccount.id, accountName: currentAccount.name, generatedAt: new Date().toISOString(), status: picklistStatus, orderLimit: 100, items: data }); }
            } else {
                if (activeScope.current === scope) alert('Picklist observations unavailable');
            }
        } catch (error) {
            Logger.error('Error generating picklist', { error });
            if (activeScope.current === scope) alert('Picklist preview unavailable. Check bounded whole-unit quantities and source coverage.');
        } finally {
            if (picklistLock.current === scope) picklistLock.current = null;
            if (activeScope.current === scope) setPicklistRequest({ scope, busy: false });
        }
    }, [currentAccount, token, picklistStatus, requestScope]);

    const removeTag = useCallback(async (orderId: number, tag: string) => {
        if (!currentAccount || !token) return;
        try {
            const res = await fetch(`/api/orders/${orderId}/tags/${encodeURIComponent(tag)}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}`, 'X-Account-ID': currentAccount.id }
            });
            if (res.ok) {
                setOrders(prev => prev.map(order =>
                    order.id === orderId ? { ...order, tags: (order.tags || []).filter(t => t !== tag) } : order
                ));
                emitCrossTabEvent({
                    resource: 'order',
                    type: 'tags-updated',
                    accountId: currentAccount.id,
                    resourceId: String(orderId),
                });
            }
        } catch (err) {
            Logger.error('Failed to remove tag', { error: err });
        }
    }, [currentAccount, token]);

    const handleMarkOrderCompleted = useCallback(async (orderId: number) => {
        if (!currentAccount || !token) return false;
        try {
            const res = await fetch('/api/orders/bulk-status', {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'X-Account-ID': currentAccount.id,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ orderIds: [orderId], status: 'completed' })
            });

            if (!res.ok) return false;

            setOrders(prev => prev.map(order =>
                order.id === orderId ? { ...order, status: 'completed' } : order
            ));
            setStatusCountsKey(prev => prev + 1);

            emitCrossTabEvent({
                resource: 'order',
                type: 'status-updated',
                accountId: currentAccount.id,
                resourceId: String(orderId),
            });

            return true;
        } catch (err) {
            Logger.error('Failed to mark order completed', { error: err, orderId });
            return false;
        }
    }, [currentAccount, token]);

    return {
        // State
        orders: visibleOrders, isLoading, isSyncing, searchQuery, setSearchQuery,
        page, setPage, limit, setLimit, totalPages: orderScope === requestScope ? totalPages : 1,
        selectedOrderId, setSelectedOrderId,
        availableTags, tagColors, selectedTags, setSelectedTags,
        showTagDropdown, setShowTagDropdown, attributions, failedAttributions, retryAttributions,
        selectedStatus, setSelectedStatus, statusCountsKey,
        picklistStatus, setPicklistStatus, isGeneratingPicklist,
        currentAccount,

        // Actions
        handleSync, handleGeneratePicklist, removeTag, handleMarkOrderCompleted
    };
}
