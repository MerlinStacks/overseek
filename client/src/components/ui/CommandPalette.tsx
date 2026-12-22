
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Logger } from '../../utils/logger';
import { Command } from 'cmdk';
import { useNavigate } from 'react-router-dom';
import { Search, Package, FileText, Settings, LayoutDashboard, Users, BarChart2, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAccount } from '../../context/AccountContext';
import { useCommandPalette } from '../../hooks/useCommandPalette';

interface SearchResult {
    id: string | number;
    title: string;
    subtitle?: string;
    type: 'product' | 'order' | 'customer' | 'semantic';
    similarity?: number;
}

interface GlobalProductResult {
    id: string;
    name: string;
    sku?: string;
}

interface GlobalOrderResult {
    id: string;
    number?: string | number;
    status?: string;
}

interface GlobalCustomerResult {
    id: string;
    firstName?: string;
    lastName?: string;
    email?: string;
}

interface GlobalSearchPayload {
    products?: GlobalProductResult[];
    orders?: GlobalOrderResult[];
    customers?: GlobalCustomerResult[];
}

interface SemanticSearchPayloadItem {
    id: string;
    name: string;
    similarity: number;
}

export function CommandPalette() {
    const { isOpen, close } = useCommandPalette();
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<SearchResult[]>([]);
    const [semanticResults, setSemanticResults] = useState<SearchResult[]>([]);
    const [loading, setLoading] = useState(false);
    const [searchError, setSearchError] = useState('');
    const [semanticMode, setSemanticMode] = useState(false);
    const navigate = useNavigate();
    const { token } = useAuth();
    const { currentAccount } = useAccount();
    const accountId = currentAccount?.id;

    useEffect(() => {
        const down = (e: KeyboardEvent) => {
            if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                // Toggle handled by context - we just need to import toggle
                const event = new CustomEvent('commandpalette:toggle');
                window.dispatchEvent(event);
            }
        };

        document.addEventListener('keydown', down);
        return () => document.removeEventListener('keydown', down);
    }, []);

    // Reset query when closing
    useEffect(() => {
        if (!isOpen) {
            setQuery('');
        }
    }, [isOpen]);

    // Clear scoped results before painting a different account or query.
    useLayoutEffect(() => {
        setResults([]);
        setSemanticResults([]);
        setSearchError('');
        const term = query.trim();
        const enabled = isOpen && term.length >= 2 && !!token && !!accountId;
        setLoading(enabled);
        if (!enabled) return;
        const controller = new AbortController();
        const { signal } = controller;
        const headers = { 'Authorization': `Bearer ${token}`, 'X-Account-ID': accountId };

        const timer = setTimeout(async () => {
            try {
                const searches: Promise<Response>[] = [
                    fetch(`/api/search/global?q=${encodeURIComponent(term)}`, { headers, signal })
                ];

                // Add semantic search if mode is enabled and query is descriptive
                if (semanticMode && term.length >= 3) {
                    searches.push(
                        fetch(`/api/search/semantic?q=${encodeURIComponent(term)}&limit=5`, { headers, signal })
                    );
                }

                const [globalRes, semanticRes] = await Promise.allSettled(searches);
                if (signal.aborted) return;

                const newResults: SearchResult[] = [];

                // Parse unified global search results
                if (globalRes.status === 'fulfilled' && globalRes.value.ok) {
                    const data: GlobalSearchPayload = await globalRes.value.json();
                    if (signal.aborted) return;

                    // Products
                    if (data.products) {
                        newResults.push(...data.products.slice(0, 5).map((p) => ({
                            id: p.id,
                            title: p.name,
                            subtitle: p.sku ? `SKU: ${p.sku}` : undefined,
                            type: 'product' as const
                        })));
                    }

                    // Orders
                    if (data.orders) {
                        newResults.push(...data.orders.slice(0, 5).map((o) => ({
                            id: o.id,
                            title: `Order #${o.number || o.id}`,
                            subtitle: o.status,
                            type: 'order' as const
                        })));
                    }

                    // Customers
                    if (data.customers) {
                        newResults.push(...data.customers.slice(0, 5).map((c) => ({
                            id: c.id,
                            title: `${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email || 'Unknown customer',
                            subtitle: c.email || '',
                            type: 'customer' as const
                        })));
                    }
                } else setSearchError('Search is temporarily unavailable. Try again shortly.');

                setResults(newResults);

                // Handle semantic results separately
                if (semanticRes && semanticRes.status === 'fulfilled' && semanticRes.value.ok) {
                    const data: SemanticSearchPayloadItem[] = await semanticRes.value.json();
                    if (signal.aborted) return;
                    if (Array.isArray(data)) {
                        setSemanticResults(data.map((r) => ({
                            id: r.id,
                            title: r.name,
                            subtitle: `${Math.round(r.similarity * 100)}% match`,
                            type: 'semantic' as const,
                            similarity: r.similarity
                        })));
                    }
                } else if (semanticRes) {
                    setSearchError(previous => previous || 'AI search is temporarily unavailable.');
                }
            } catch (err) {
                if (signal.aborted) return;
                setSearchError('Search is temporarily unavailable. Try again shortly.');
                Logger.error('Search failed', { error: err });
            } finally {
                if (!signal.aborted) setLoading(false);
            }
        }, 300);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [query, token, accountId, semanticMode, isOpen]);

    const runCommand = (command: () => void) => {
        close();
        command();
    };


    if (!isOpen) return null;

    return (
        <Command.Dialog
            open={isOpen}
            onOpenChange={(open) => !open && close()}
            label="Global Command Menu"
            shouldFilter={false}
            className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[15vh] bg-slate-900/40 animate-in fade-in duration-150 motion-reduce:animate-none"
            onClick={(e) => {
                if (e.target === e.currentTarget) close();
            }}
        >
            <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                <div className="flex items-center border-b border-slate-200 dark:border-slate-700 px-5 pt-3 pb-2">
                    <Search className="w-5 h-5 mr-3 text-slate-500 dark:text-slate-400" />
                    <Command.Input
                        value={query}
                        onValueChange={setQuery}
                        placeholder={semanticMode ? "Ask AI to find anything..." : "Type a command or search..."}
                        className="flex-1 h-12 bg-transparent outline-none text-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 font-medium w-full border-none focus:ring-0"
                    />
                    <div className="flex gap-2 items-center">
                        <button
                            type="button"
                            onClick={() => setSemanticMode(!semanticMode)}
                            aria-pressed={semanticMode}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${semanticMode
                                ? 'bg-[var(--brand-subtle)] text-[var(--brand-text)] border border-[var(--brand-border)]'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                                }`}
                            title="Toggle AI Smart Search"
                        >
                            <Sparkles size={12} />
                            AI
                        </button>
                        <kbd className="hidden sm:inline-flex h-6 select-none items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 font-mono text-[10px] font-medium text-slate-500 dark:text-slate-400 pointer-events-none">
                            <span className="text-xs">
                                {navigator.platform.indexOf('Mac') > -1 ? '⌘' : 'Ctrl'}
                            </span>K
                        </kbd>
                    </div>
                </div>

                <Command.List className="max-h-[60vh] overflow-y-auto p-2 scroll-py-2 custom-scrollbar">
                    {loading && (
                        <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                            <div className="w-5 h-5 border-2 rounded-full animate-spin motion-reduce:animate-none border-[var(--brand-text)] border-t-transparent" />
                            {semanticMode ? 'AI Searching...' : 'Searching...'}
                        </div>
                    )}

                    {searchError && <p role="status" className="py-4 text-center text-sm text-amber-700 dark:text-amber-400">{searchError}</p>}
                    {!loading && !searchError && results.length === 0 && semanticResults.length === 0 && query !== '' && (
                        <Command.Empty className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                            {query.trim().length < 2 ? 'Type at least two characters.' : 'No results found.'}
                        </Command.Empty>
                    )}

                    {query === '' && (
                        <Command.Group heading="Navigation" className="text-xs font-semibold text-slate-400 dark:text-slate-500 mb-2 px-2 uppercase tracking-wider py-2">
                            <div className="space-y-1">
                                <CommandItem onSelect={() => runCommand(() => navigate('/dashboard'))}>
                                    <LayoutDashboard className="w-4 h-4 mr-3" />
                                    <span>Dashboard</span>
                                </CommandItem>

                                <CommandItem onSelect={() => runCommand(() => navigate('/inventory'))}>
                                    <Package className="w-4 h-4 mr-3" />
                                    <span>Inventory</span>
                                </CommandItem>

                                <CommandItem onSelect={() => runCommand(() => navigate('/orders'))}>
                                    <FileText className="w-4 h-4 mr-3" />
                                    <span>Orders</span>
                                </CommandItem>

                                <CommandItem onSelect={() => runCommand(() => navigate('/contacts'))}>
                                    <Users className="w-4 h-4 mr-3" />
                                    <span>Contacts</span>
                                </CommandItem>

                                <CommandItem onSelect={() => runCommand(() => navigate('/reports'))}>
                                    <BarChart2 className="w-4 h-4 mr-3" />
                                    <span>Reports</span>
                                </CommandItem>

                                <CommandItem onSelect={() => runCommand(() => navigate('/settings'))}>
                                    <Settings className="w-4 h-4 mr-3" />
                                    <span>Settings</span>
                                </CommandItem>
                            </div>
                        </Command.Group>
                    )}

                    {results.length > 0 && (
                        <Command.Group heading="Top Results" className="text-xs font-semibold text-slate-400 dark:text-slate-500 mt-2 px-2 uppercase tracking-wider py-2">
                            <div className="space-y-1">
                                {results.map((result) => (
                                    <CommandItem
                                        key={`${result.type}-${result.id}`}
                                        onSelect={() => runCommand(() => {
                                            if (result.type === 'product') {
                                                navigate(`/inventory/product/${result.id}`);
                                            } else if (result.type === 'customer') {
                                                navigate(`/customers/${result.id}`);
                                            } else {
                                                navigate(`/orders/${result.id}`);
                                            }
                                        })}
                                    >
                                        {result.type === 'product' ? (
                                            <Package className="w-4 h-4 mr-3 text-slate-500 dark:text-slate-400" />
                                        ) : result.type === 'customer' ? (
                                            <Users className="w-4 h-4 mr-3 text-amber-500 dark:text-amber-400" />
                                        ) : (
                                            <FileText className="w-4 h-4 mr-3 text-emerald-500 dark:text-emerald-400" />
                                        )}
                                        <div className="flex flex-col">
                                            <span className="font-medium text-slate-900 dark:text-white">{result.title}</span>
                                            {result.subtitle && <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">{result.subtitle}</span>}
                                        </div>
                                    </CommandItem>
                                ))}
                            </div>
                        </Command.Group>
                    )}

                    {semanticResults.length > 0 && (
                        <Command.Group heading="AI Smart Matches" className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-2 px-2 py-2">
                            <div className="space-y-1">
                                {semanticResults.map((result) => (
                                    <CommandItem
                                        key={`semantic-${result.id}`}
                                        onSelect={() => runCommand(() => navigate(`/inventory/product/${result.id}`))}
                                    >
                                        <Sparkles className="w-4 h-4 mr-3 text-[var(--brand-text)]" />
                                        <div className="flex flex-col flex-1">
                                            <span className="font-medium text-slate-900 dark:text-white">{result.title}</span>
                                            <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">{result.subtitle}</span>
                                        </div>
                                    </CommandItem>
                                ))}
                            </div>
                        </Command.Group>
                    )}
                </Command.List>
            </div>
        </Command.Dialog>
    );
}

// Wrapper for Command.Item with consistent styling
function CommandItem({ children, onSelect }: { children: React.ReactNode, onSelect: () => void }) {
    return (
        <Command.Item
            onSelect={onSelect}
            className="flex items-center px-4 py-3 rounded-lg text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none aria-selected:bg-[var(--brand-subtle)] aria-selected:text-[var(--brand-text)] data-[selected=true]:bg-[var(--brand-subtle)] data-[selected=true]:text-[var(--brand-text)] transition-colors"
        >
            <>{children}</>
        </Command.Item>
    );
}
