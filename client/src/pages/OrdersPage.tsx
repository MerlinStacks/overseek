/**
 * Orders Page
 *
 * Displays a paginated, searchable list of WooCommerce orders with tag filtering.
 * State management delegated to useOrders hook.
 */

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, Search, Tag, TrendingUp, X, Eye, ShoppingBag, CheckCircle2, FileText } from 'lucide-react';
import { formatDate, formatTime, formatCurrency } from '../utils/format';
import { Pagination } from '../components/ui/Pagination';
import { OrderPreviewModal } from '../components/orders/OrderPreviewModal';
import { OrderStatusTabs } from '../components/orders/OrderStatusTabs';
import { FraudIcon } from '../components/orders/FraudIcon';
import { openSafeUrl } from '../utils/url';
import { useOrders } from '../hooks/useOrders';
import { EmptyState } from '../components/ui/EmptyState';
import { TableSkeleton } from '../components/ui/Skeleton';
import { RelativeTime } from '../components/ui/RelativeTime';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Logger } from '../utils/logger';
import { InvoiceGenerationIssueModal } from '../components/invoicing/InvoiceGenerationIssueModal';
import { generateCanonicalInvoice, InvoiceGenerationError } from '../utils/invoiceGeneration';
import type { InvoiceGenerationIssue } from '../utils/invoiceGeneration';

export function OrdersPage() {
    const { token } = useAuth();
    const toast = useToast();
    const {
        orders, isLoading, isSyncing, searchQuery, setSearchQuery,
        page, setPage, limit, setLimit, totalPages,
        selectedOrderId, setSelectedOrderId,
        availableTags, tagColors, selectedTags, setSelectedTags,
        showTagDropdown, setShowTagDropdown, attributions, failedAttributions, retryAttributions,
        selectedStatus, setSelectedStatus, statusCountsKey,
        picklistStatus, setPicklistStatus, isGeneratingPicklist,
        currentAccount,
        handleSync, handleGeneratePicklist, removeTag, handleMarkOrderCompleted
    } = useOrders();
    const [busyActionOrderIds, setBusyActionOrderIds] = useState<Record<number, { completing?: boolean; invoicing?: boolean }>>({});
    const [invoiceIssue, setInvoiceIssue] = useState<InvoiceGenerationIssue | null>(null);
    const [invoiceCooldownSeconds, setInvoiceCooldownSeconds] = useState(0);

    useEffect(() => {
        if (invoiceCooldownSeconds <= 0) return;
        const timer = window.setInterval(() => {
            setInvoiceCooldownSeconds((seconds) => Math.max(0, seconds - 1));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [invoiceCooldownSeconds]);

    const setOrderActionState = useCallback((orderId: number, key: 'completing' | 'invoicing', value: boolean) => {
        setBusyActionOrderIds(prev => ({
            ...prev,
            [orderId]: { ...prev[orderId], [key]: value }
        }));
    }, []);

    const handleQuickComplete = useCallback(async (orderId: number) => {
        setOrderActionState(orderId, 'completing', true);
        const ok = await handleMarkOrderCompleted(orderId);
        if (ok) toast.success(`Order #${orderId} marked as completed`);
        else toast.error(`Failed to update order #${orderId}`);
        setOrderActionState(orderId, 'completing', false);
    }, [handleMarkOrderCompleted, setOrderActionState, toast]);

    const handleQuickInvoice = useCallback(async (orderId: number, regenerateAttempt = false) => {
        if (!token || !currentAccount?.id) return;
        setOrderActionState(orderId, 'invoicing', true);
        try {
            const { downloadUrl } = await generateCanonicalInvoice({
                orderId,
                token,
                accountId: currentAccount.id,
                forceRegenerate: true,
                regenerateAttempt,
            });
            if (!openSafeUrl(downloadUrl)) throw new Error('Invalid canonical invoice download URL');
            setInvoiceIssue(null);
            setInvoiceCooldownSeconds(0);
            toast.success(`Invoice generated for order #${orderId}`);
        } catch (error) {
            if (error instanceof InvoiceGenerationError && (error.issue.statusCode === 409 || error.issue.statusCode === 429)) {
                setInvoiceIssue(error.issue);
                setInvoiceCooldownSeconds(error.issue.retryAfterSeconds || (error.issue.statusCode === 429 ? 45 : 0));
                return;
            }
            const message = error instanceof Error ? error.message : String(error);
            Logger.error('Quick invoice generation failed', { error: message, orderId });
            toast.error(`Failed to generate invoice for #${orderId}`);
        } finally {
            setOrderActionState(orderId, 'invoicing', false);
        }
    }, [token, currentAccount?.id, setOrderActionState, toast]);

    return (
        <div className="min-w-0 space-y-4">
            <OrderPreviewModal
                orderId={selectedOrderId}
                isOpen={!!selectedOrderId}
                onClose={() => setSelectedOrderId(null)}
            />
            <InvoiceGenerationIssueModal
                issue={invoiceIssue}
                isRegenerating={invoiceIssue ? busyActionOrderIds[invoiceIssue.orderId]?.invoicing === true : false}
                cooldownSeconds={invoiceCooldownSeconds}
                onClose={() => setInvoiceIssue(null)}
                onRegenerate={() => invoiceIssue && void handleQuickInvoice(invoiceIssue.orderId, true)}
            />

            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-slate-100">Orders</h1>
                    <span className="text-sm text-gray-500">Store: {currentAccount?.name}</span>
                </div>

                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 items-stretch sm:items-center w-full lg:w-auto">
                    {/* Picklist Toolbar */}
                    <div className="hidden md:flex items-center gap-2 bg-gray-50 p-1.5 rounded-lg border border-gray-200">
                        <select
                            value={picklistStatus}
                            onChange={(e) => setPicklistStatus(e.target.value)}
                            className="bg-transparent text-sm border-none focus:ring-0 text-gray-700 font-medium py-1"
                        >
                            <option value="processing">Processing</option>
                            <option value="pending">Pending</option>
                            <option value="on-hold">On Hold</option>
                        </select>
                        <button
                            onClick={handleGeneratePicklist}
                            disabled={isGeneratingPicklist}
                            className="bg-[var(--primary-color)] text-[var(--primary-foreground)] px-3 py-1.5 rounded-md text-sm font-medium hover:bg-[var(--primary-hover)] transition-colors flex items-center gap-2 disabled:opacity-50"
                        >
                            {isGeneratingPicklist ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                            Picklist
                        </button>
                    </div>

                    <div className="relative flex-1 sm:flex-none">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                            type="text"
                            placeholder="Search orders..."
                            className="w-full sm:w-auto pl-10 pr-4 py-2 border border-gray-300 rounded-lg outline-hidden focus:ring-2 focus:ring-[var(--focus-color)]"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>

                    {/* Tag Filter Dropdown */}
                    {availableTags.length > 0 && (
                        <div className="relative">
                            <button
                                onClick={() => setShowTagDropdown(!showTagDropdown)}
                                className="flex items-center gap-2 bg-white border border-gray-300 text-gray-700 px-3 py-2 rounded-lg hover:bg-gray-50 transition-colors"
                            >
                                <Tag size={16} />
                                <span className="hidden sm:inline">Tags</span>
                                {selectedTags.length > 0 && (
                                    <span className="bg-[var(--primary-color)] text-[var(--primary-foreground)] text-xs px-1.5 py-0.5 rounded-full">
                                        {selectedTags.length}
                                    </span>
                                )}
                            </button>
                            {showTagDropdown && (
                                <div className="absolute right-0 mt-2 w-56 bg-white border border-gray-200 rounded-lg shadow-lg z-20 max-h-64 overflow-y-auto">
                                    <div className="p-2 border-b border-gray-100 flex justify-between items-center">
                                        <span className="text-xs font-semibold text-gray-500 uppercase">Filter by Tag</span>
                                        {selectedTags.length > 0 && (
                                            <button onClick={() => setSelectedTags([])} className="text-xs text-[var(--brand-text)] hover:underline">
                                                Clear all
                                            </button>
                                        )}
                                    </div>
                                    {availableTags.map(tag => (
                                        <label key={tag} className="flex items-center gap-2 px-3 py-2 hover:bg-gray-50 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={selectedTags.includes(tag)}
                                                onChange={(e) => {
                                                    if (e.target.checked) setSelectedTags([...selectedTags, tag]);
                                                    else setSelectedTags(selectedTags.filter(t => t !== tag));
                                                }}
                                                className="rounded-sm border-gray-300 text-[var(--brand-text)] focus:ring-[var(--focus-color)]"
                                            />
                                            <span className="text-sm text-gray-700">{tag}</span>
                                        </label>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    <button
                        onClick={handleSync}
                        disabled={isSyncing}
                        className="flex items-center justify-center gap-2 bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                    >
                        <RefreshCw size={18} className={isSyncing ? "animate-spin" : ""} />
                        <span className="hidden sm:inline">{isSyncing ? 'Syncing...' : 'Sync Orders'}</span>
                        <span className="sm:hidden">{isSyncing ? 'Syncing' : 'Sync'}</span>
                    </button>
                </div>
            </div>

            <OrderStatusTabs key={statusCountsKey} selectedStatus={selectedStatus} onStatusChange={setSelectedStatus} />

            <div className="bg-white rounded-xl shadow-xs border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                        <thead>
                            <tr className="bg-gray-50 border-b border-gray-200 text-xs uppercase text-gray-500 font-semibold">
                                <th className="px-3 md:px-6 py-3 md:py-4">Order</th>
                                <th className="px-3 md:px-6 py-3 md:py-4">Date</th>
                                <th className="px-3 md:px-6 py-3 md:py-4">Status</th>
                                <th className="px-3 md:px-6 py-3 md:py-4">Customer</th>
                                <th className="px-6 py-4">Total</th>
                                <th className="px-6 py-4">Tags</th>
                                <th className="px-6 py-4">Attribution</th>
                                <th className="px-6 py-4">Items</th>
                                <th className="px-6 py-4">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {isLoading ? (
                                <TableSkeleton rows={8} columns={9} />
                            ) : orders.length === 0 ? (
                                <tr><td colSpan={9}>
                                    <EmptyState
                                        icon={<ShoppingBag size={48} />}
                                        title="No orders found"
                                        description="Orders will appear here once customers make purchases, or try adjusting your filters."
                                        action={{ label: 'Sync Orders', onClick: handleSync, icon: <RefreshCw size={16} /> }}
                                    />
                                </td></tr>
                            ) : (
                                orders.map((order) => (
                                    <tr key={order.id} className="hover:bg-gray-50 transition-colors">
                                        <td className="px-3 md:px-6 py-3 md:py-4 font-medium outline-hidden">
                                            <div className="flex items-center gap-2">
                                                <button onClick={() => setSelectedOrderId(order.id)} className="p-1 hover:bg-[var(--brand-subtle)] rounded text-gray-400 hover:text-[var(--brand-text)] transition-colors" title="Quick preview">
                                                    <Eye size={16} />
                                                </button>
                                                <FraudIcon orderId={order.id} />
                                                <Link to={`/orders/${order.id}`} className="text-[var(--brand-text)] hover:text-[var(--brand-text)] hover:underline" onClick={(e) => e.stopPropagation()}>
                                                    #{order.id}
                                                </Link>
                                            </div>
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4 text-gray-600 text-sm">
                                            <div>{formatDate(order.date_created)}</div>
                                            <div className="text-xs text-gray-400">{formatTime(order.date_created)}</div>
                                            <RelativeTime date={order.date_created} />
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4">
                                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium capitalize
                                                ${order.status === 'completed' ? 'bg-green-100 text-green-800' :
                                                    order.status === 'processing' ? 'bg-blue-100 text-blue-800' :
                                                        order.status === 'cancelled' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'}`}>
                                                {order.status}
                                            </span>
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4 text-sm text-gray-900">
                                            {order.customer_id && order.customer_id > 0 ? (
                                                <Link to={`/customers/${order.customer_id}`} className="block hover:text-[var(--brand-text)]" onClick={(e) => e.stopPropagation()} title={order.billing.email}>
                                                    <div className="font-medium">{order.billing.first_name} {order.billing.last_name}</div>
                                                    <div className="text-gray-500 text-xs truncate max-w-[150px]">{order.billing.email}</div>
                                                    {order._customerMeta?.ordersCount !== undefined && (
                                                        <div className="text-[var(--brand-text)] text-xs font-medium">
                                                            {order._customerMeta.ordersCount} order{order._customerMeta.ordersCount !== 1 ? 's' : ''} incl. this one
                                                        </div>
                                                    )}
                                                </Link>
                                            ) : (
                                                <div title={order.billing.email}>
                                                    <div className="font-medium">{order.billing.first_name} {order.billing.last_name}</div>
                                                    <div className="text-gray-500 text-xs truncate max-w-[150px]">{order.billing.email}</div>
                                                    {order._customerMeta?.ordersCount !== undefined && (
                                                        <div className="text-[var(--brand-text)] text-xs font-medium">
                                                            {order._customerMeta.ordersCount} order{order._customerMeta.ordersCount !== 1 ? 's' : ''} incl. this one
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4 text-sm font-medium">
                                            <span
                                                title={order.payment_method_title || 'Unknown payment method'}
                                                className="cursor-default border-b border-dotted border-gray-300"
                                            >
                                                {formatCurrency(order.total, order.currency)}
                                            </span>
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4">
                                            <div className="flex flex-wrap gap-1 max-w-[180px]">
                                                {(order.tags || []).slice(0, 3).map(tag => (
                                                    <span
                                                        key={tag}
                                                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm text-xs group"
                                                        style={{ backgroundColor: tagColors[tag] || '#E5E7EB', color: tagColors[tag] ? '#ffffff' : '#4B5563' }}
                                                    >
                                                        {tag}
                                                        <button onClick={(e) => { e.stopPropagation(); removeTag(order.id, tag); }} className="ml-0.5 opacity-60 hover:opacity-100 transition-opacity" title="Remove tag">
                                                            <X size={10} />
                                                        </button>
                                                    </span>
                                                ))}
                                                {(order.tags || []).length > 3 && <span className="text-xs text-gray-400">+{order.tags!.length - 3}</span>}
                                            </div>
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4">
                                            {attributions[order.id] ? (
                                                <span
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[var(--brand-subtle)] text-[var(--brand-text)] cursor-default"
                                                    title={[
                                                        attributions[order.id]!.firstTouchSource && `First touch: ${attributions[order.id]!.firstTouchSource}`,
                                                        attributions[order.id]!.utmSource && `UTM Source: ${attributions[order.id]!.utmSource}`,
                                                        attributions[order.id]!.utmMedium && `UTM Medium: ${attributions[order.id]!.utmMedium}`,
                                                        attributions[order.id]!.utmCampaign && `UTM Campaign: ${attributions[order.id]!.utmCampaign}`,
                                                        attributions[order.id]!.referrer && `Referrer: ${attributions[order.id]!.referrer}`,
                                                    ].filter(Boolean).join('\n') || 'Direct traffic'}
                                                >
                                                    <TrendingUp size={10} />
                                                    {attributions[order.id]!.lastTouchSource}
                                                </span>
                                            ) : attributions[order.id] === null ? (
                                                <span className="text-xs text-gray-400">-</span>
                                            ) : failedAttributions.has(order.id) ? (
                                                <button type="button" className="text-xs underline" onClick={retryAttributions}>Retry attribution</button>
                                            ) : (
                                                <span className="text-xs text-gray-300">...</span>
                                            )}
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4 text-sm text-gray-500">
                                            <span
                                                title={order.line_items.map(item => `${item.quantity}x ${item.name}`).join('\n') || 'No items'}
                                                className="cursor-default border-b border-dotted border-gray-300"
                                            >
                                                {order.line_items.length} item{order.line_items.length !== 1 ? 's' : ''}
                                            </span>
                                        </td>
                                        <td className="px-3 md:px-6 py-3 md:py-4">
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handleQuickComplete(order.id)}
                                                    disabled={order.status === 'completed' || busyActionOrderIds[order.id]?.completing}
                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-green-200 text-green-700 bg-green-50 hover:bg-green-100 disabled:opacity-50 disabled:cursor-not-allowed"
                                                    title={order.status === 'completed' ? 'Order already completed' : 'Mark as completed'}
                                                >
                                                    {busyActionOrderIds[order.id]?.completing ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                                                    Complete
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleQuickInvoice(order.id)}
                                                    disabled={busyActionOrderIds[order.id]?.invoicing}
                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                                                    title="Generate invoice"
                                                >
                                                    {busyActionOrderIds[order.id]?.invoicing ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />}
                                                    Invoice
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
                {!isLoading && orders.length > 0 && (
                    <Pagination
                        currentPage={page}
                        totalPages={totalPages}
                        onPageChange={setPage}
                        itemsPerPage={limit}
                        onItemsPerPageChange={(newLimit) => { setLimit(newLimit); setPage(1); }}
                        allowItemsPerPage={true}
                    />
                )}
            </div>
        </div>
    );
}
