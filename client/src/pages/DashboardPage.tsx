import { Responsive, WidthProvider } from 'react-grid-layout/legacy';
import { Logger } from '../utils/logger';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { useAuth } from '../context/AuthContext';
import { useAccount } from '../context/AccountContext';
import { renderWidget, WidgetRegistry } from '../components/widgets/WidgetRegistry';
import { usePermissions } from '../hooks/usePermissions';
import { DashboardPageSkeleton } from '../components/ui/PageSkeletons';
import { Loader2, Plus, X, Lock, Unlock } from 'lucide-react';
import { isEqual } from '../utils/debounce';
import { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useMobile } from '../hooks/useMobile';
import { getDateRange, getComparisonRange, getComparisonLabel, DateRangeOption, ComparisonOption } from '../utils/dateUtils';
import { api } from '../services/api';
import { isRecord } from '../utils/responseValidation';

const ResponsiveGridLayoutWithWidth = WidthProvider(Responsive);
interface GridLayoutItem {
    i: string;
    x: number;
    y: number;
    w: number;
    h: number;
}
type Layouts = Partial<Record<string, readonly GridLayoutItem[]>>;

interface WidgetInstance {
    id: string; // Generated ID or DB ID
    widgetKey: string;
    position: { x: number, y: number, w: number, h: number };
    settings?: unknown;
}

const DASHBOARD_COLS = { lg: 12, md: 10, sm: 6, xs: 4, xxs: 2 } as const;

function findNextWidgetPosition(
    existingWidgets: WidgetInstance[],
    defaultW: number,
    defaultH: number,
    cols: number
) {
    const width = Math.max(1, Math.min(defaultW, cols));
    const height = Math.max(1, defaultH);
    const occupied = new Set<string>();

    for (const widget of existingWidgets) {
        const w = Math.max(1, Math.min(widget.position.w, cols));
        const x = Math.max(0, Math.min(widget.position.x, cols - w));
        const y = Math.max(0, widget.position.y);
        const h = Math.max(1, widget.position.h);

        for (let row = y; row < y + h; row += 1) {
            for (let col = x; col < x + w; col += 1) {
                occupied.add(`${col},${row}`);
            }
        }
    }

    for (let y = 0; y < 2000; y += 1) {
        for (let x = 0; x <= cols - width; x += 1) {
            let canPlace = true;
            for (let row = y; row < y + height && canPlace; row += 1) {
                for (let col = x; col < x + width; col += 1) {
                    if (occupied.has(`${col},${row}`)) {
                        canPlace = false;
                        break;
                    }
                }
            }
            if (canPlace) {
                return { x, y, w: width, h: height };
            }
        }
    }

    return { x: 0, y: existingWidgets.length * 2, w: width, h: height };
}

function getDeviceAwareWidgetSize(
    defaultW: number,
    defaultH: number,
    breakpoint: string,
    cols: number
) {
    const isTablet = breakpoint === 'md' || breakpoint === 'sm';
    const isMobile = breakpoint === 'xs' || breakpoint === 'xxs';

    let width = defaultW;
    let height = defaultH;

    if (isTablet) {
        width = Math.max(2, Math.min(defaultW, cols));
        height = Math.max(2, Math.min(defaultH, 4));
    }

    if (isMobile) {
        width = cols;
        height = Math.max(2, Math.min(defaultH, 4));
    }

    return {
        w: Math.max(1, Math.min(width, cols)),
        h: Math.max(1, height)
    };
}

interface DashboardWidgetResponse {
    id: string;
    widgetKey: string;
    position: string | { x: number; y: number; w: number; h: number };
    settings?: unknown;
}

const MAX_DASHBOARD_WIDGETS = 50;

function normalizeWidgetPosition(raw: unknown, fallbackW: number, fallbackH: number): { x: number; y: number; w: number; h: number } {
    let parsed: unknown = raw;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            parsed = null;
        }
    }
    const pos = isRecord(parsed) ? parsed : {};
    const toInt = (value: unknown, fallback: number) =>
        typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
    const x = Math.max(0, Math.min(11, toInt(pos.x, 0)));
    const rawW = Math.max(1, Math.min(12, toInt(pos.w, fallbackW)));
    const w = x + rawW > 12 ? 12 - x : rawW;
    const y = Math.max(0, Math.min(2000, toInt(pos.y, 0)));
    const h = Math.max(1, Math.min(100, toInt(pos.h, fallbackH)));
    return { x, y, w, h };
}

function normalizeWidgetSettings(raw: unknown): Record<string, unknown> | undefined {
    return isRecord(raw) ? raw : undefined;
}

export function DashboardPage() {
    const { user, token } = useAuth(); const { currentAccount } = useAccount();
    if (!token || !currentAccount) return <p>Sign in and select an account to view your dashboard.</p>;
    return <ScopedDashboardPage key={JSON.stringify([user?.id, token, currentAccount.id])} />;
}
function ScopedDashboardPage() {
    const { token } = useAuth();
    const { currentAccount } = useAccount();
    const accountId = currentAccount?.id;
    const version = useRef<string | null>(null);
    const active = useRef(false); const blocked = useRef(false); const saving = useRef(false); const queued = useRef<WidgetInstance[] | null>(null);
    const request = useRef<AbortController | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    useEffect(() => { active.current = true; const controller = new AbortController(); request.current = controller; return () => { active.current = false; controller.abort(); }; }, []);
    const { hasPermission } = usePermissions();
    const isMobile = useMobile();
    const [widgets, setWidgets] = useState<WidgetInstance[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [showAddWidget, setShowAddWidget] = useState(false);
    const addWidgetRef = useRef<HTMLDivElement>(null);
    // Mobile lock state: locked by default on mobile to prevent accidental drag
    const [isLayoutLocked, setIsLayoutLocked] = useState(true);
    // Track current breakpoint to maintain layout stability during resize
    const [currentBreakpoint, setCurrentBreakpoint] = useState<string>('lg');

    // Date State
    const [dateOption, setDateOption] = useState<DateRangeOption>('today');
    const [comparisonOption, setComparisonOption] = useState<ComparisonOption>('smart');

    const fetchLayout = useCallback(async () => {
        if (!accountId || !active.current) return;
        setIsLoading(true);
        try {
            const data = await api.request<{ widgets: DashboardWidgetResponse[]; updatedAt: string }>('/api/dashboard', {
                signal: request.current?.signal,
                method: 'GET',
                token: token || undefined,
                accountId,
                headers: {
                    'X-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone
                }
            });

            // Transform DB widgets to state
            if (!active.current) return;
            if (!Array.isArray(data.widgets) || typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Invalid dashboard snapshot');
            const mapped: WidgetInstance[] = [];
            for (const w of data.widgets) {
                if (mapped.length >= MAX_DASHBOARD_WIDGETS) break;
                if (!isRecord(w) || typeof w.id !== 'string' || !w.id || typeof w.widgetKey !== 'string') continue;
                if (!Object.prototype.hasOwnProperty.call(WidgetRegistry, w.widgetKey)) continue;
                const entry = WidgetRegistry[w.widgetKey];
                mapped.push({
                    id: w.id, // Use unique ID for key
                    widgetKey: w.widgetKey,
                    position: normalizeWidgetPosition(w.position, entry.defaultW, entry.defaultH),
                    settings: normalizeWidgetSettings(w.settings)
                });
            }
            version.current = data.updatedAt; blocked.current = false; setSaveError(null);
            setWidgets(mapped);
        } catch (err) {
            Logger.error('An error occurred', { error: err });
            if (active.current) setSaveError('Dashboard could not be loaded. Saving is paused.');
        } finally {
            if (active.current) setIsLoading(false);
        }
    }, [accountId, token]);

    useEffect(() => {
        fetchLayout();
    }, [fetchLayout]);

    /** Close the Add Widget dropdown when clicking outside */
    useEffect(() => {
        if (!showAddWidget) return;
        const handler = (e: MouseEvent) => {
            if (addWidgetRef.current && !addWidgetRef.current.contains(e.target as Node)) {
                setShowAddWidget(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [showAddWidget]);

    /**
     * Handle breakpoint changes to maintain layout stability.
     * This prevents react-grid-layout from recalculating layouts during resize.
     */
    const onBreakpointChange = (newBreakpoint: string) => {
        setCurrentBreakpoint(newBreakpoint);
    };

    const onLayoutChange = (_layout: readonly GridLayoutItem[], allLayouts: Layouts) => {
        // Don't persist layout changes on mobile to protect desktop layout
        if (isMobile) return;
        // Only persist when layout is unlocked to prevent accidental saves
        if (isLayoutLocked) return;

        // Always use the lg layout for persistence (our source of truth)
        const lgLayout = allLayouts?.lg;
        if (!lgLayout) return;

        // Update local state positions from lg layout
        const newWidgets = widgets.map(w => {
            const match = lgLayout.find((l) => l.i === w.id);
            if (match) {
                return {
                    ...w,
                    position: { x: match.x, y: match.y, w: match.w, h: match.h }
                };
            }
            return w;
        });

        if (!isEqual(widgets, newWidgets)) {
            setWidgets(newWidgets);
            debouncedSave(newWidgets);
        }
    };

    const saveLayout = useCallback(async (newWidgets: WidgetInstance[]) => {
        if (!accountId || !active.current || blocked.current || !version.current) return;
        queued.current = newWidgets;
        if (saving.current) return;
        saving.current = true;
        setIsSaving(true);
        try {
            while (queued.current && active.current) {
            const snapshot = queued.current; queued.current = null;
            const result: { updatedAt: string } = await api.request<{ updatedAt: string }>('/api/dashboard', {
                signal: request.current?.signal,
                method: 'POST',
                token: token || undefined,
                accountId,
                headers: {
                    'X-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone
                },
                body: JSON.stringify({
                    version: version.current,
                    widgets: snapshot.slice(0, MAX_DASHBOARD_WIDGETS).map(w => {
                        const entry = WidgetRegistry[w.widgetKey];
                        const settings = normalizeWidgetSettings(w.settings);
                        return {
                            widgetKey: w.widgetKey,
                            position: normalizeWidgetPosition(w.position, entry?.defaultW ?? 4, entry?.defaultH ?? 3),
                            ...(settings ? { settings } : {})
                        };
                    })
                })
            });
            if (!active.current) return;
            if (typeof result.updatedAt !== 'string' || !Number.isFinite(Date.parse(result.updatedAt))) throw new Error('Save acknowledgement unavailable');
            version.current = result.updatedAt;
            }
        } catch (err) {
            Logger.error('Save failed', { error: err });
            blocked.current = true; queued.current = null;
            if (active.current) setSaveError('Layout was not acknowledged or changed elsewhere. Local edits remain visible; automatic saving is paused.');
        } finally {
            saving.current = false;
            if (active.current) setIsSaving(false);
        }
    }, [token, accountId]);

    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cancelSave = useCallback(() => { if (saveTimer.current) clearTimeout(saveTimer.current); saveTimer.current = null; }, []);
    const debouncedSave = useCallback((newWidgets: WidgetInstance[]) => { cancelSave(); saveTimer.current = setTimeout(() => { saveTimer.current = null; void saveLayout(newWidgets); }, 2000); }, [cancelSave, saveLayout]);
    useEffect(() => cancelSave, [cancelSave]);
    /**
     * Memoized responsive layouts for all breakpoints.
     * Generated from widget positions, only recalculates when widgets change.
     * This prevents layout reset when the library re-renders.
     */
    const responsiveLayouts = useMemo(() => {
        const layouts: { [key: string]: { i: string; x: number; y: number; w: number; h: number, static?: boolean }[] } = {};

        for (const [bp, cols] of Object.entries(DASHBOARD_COLS)) {
            layouts[bp] = widgets.map(widget => {
                // Clamp width to max available columns
                const w = Math.min(widget.position.w, cols);
                // Clamp x position so item stays within bounds
                const x = Math.min(widget.position.x, Math.max(0, cols - w));
                return {
                    i: widget.id,
                    x,
                    y: widget.position.y,
                    w,
                    h: widget.position.h,
                    static: isLayoutLocked
                };
            });
        }
        return layouts;
    }, [widgets, isLayoutLocked]);

    const addWidget = (key: string) => {
        if (isLayoutLocked || widgets.length >= MAX_DASHBOARD_WIDGETS) return;
        const entry = WidgetRegistry[key];
        if (!entry) return;
        const cols = DASHBOARD_COLS[currentBreakpoint as keyof typeof DASHBOARD_COLS] || DASHBOARD_COLS.lg;
        const defaultSize = getDeviceAwareWidgetSize(entry.defaultW, entry.defaultH, currentBreakpoint, cols);
        const nextPosition = findNextWidgetPosition(widgets, defaultSize.w, defaultSize.h, cols);
        const newWidget: WidgetInstance = {
            id: `new-${crypto.randomUUID()}`,
            widgetKey: key,
            position: nextPosition
        };
        const updated = [...widgets, newWidget];
        setWidgets(updated);
        debouncedSave(updated);
        setShowAddWidget(false);
    };

    useEffect(() => {
        if (isLayoutLocked) {
            setShowAddWidget(false);
        }
    }, [isLayoutLocked]);

    const removeWidget = (id: string) => {
        const updated = widgets.filter(w => w.id !== id);
        setWidgets(updated);
        debouncedSave(updated);
    };

    // Memoize date calculations to prevent all widgets re-rendering on every resize
    const dateRange = useMemo(() => getDateRange(dateOption), [dateOption]);
    const comparisonRange = useMemo(() => getComparisonRange(dateRange, comparisonOption), [dateRange, comparisonOption]);
    const comparisonLabel = useMemo(() => getComparisonLabel(dateRange, comparisonOption), [dateRange, comparisonOption]);

    if (isLoading) return <DashboardPageSkeleton />;

    return (
        <div className="space-y-4">
            {saveError && <p role="alert" className="text-amber-800 dark:text-amber-200">{saveError} <button type="button" onClick={() => { cancelSave(); void fetchLayout(); }}>Discard local layout changes and reload</button></p>}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Dashboard</h1>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Overview of your store performance</p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    {/* Date Logic Controls - Premium styling */}
                    <div className="flex bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm overflow-hidden">
                        <select
                            value={dateOption}
                            onChange={(e) => setDateOption(e.target.value as DateRangeOption)}
                            aria-label="Date range"
                                className="bg-transparent border-r border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 outline-hidden focus:bg-slate-50 dark:focus:bg-slate-700/50 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-[var(--focus-color)]"
                        >
                            <option value="today">Today</option>
                            <option value="yesterday">Yesterday</option>
                            <option value="7d">Last 7 Days</option>
                            <option value="30d">Last 30 Days</option>
                            <option value="90d">Last 90 Days</option>
                            <option value="ytd">Year to Date</option>
                            <option value="all">All Time</option>
                        </select>
                        <select
                            value={comparisonOption}
                            onChange={(e) => setComparisonOption(e.target.value as ComparisonOption)}
                            aria-label="Comparison period"
                                className="bg-transparent px-4 py-2.5 text-sm text-slate-500 dark:text-slate-400 outline-hidden focus:bg-slate-50 dark:focus:bg-slate-700/50 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-[var(--focus-color)]"
                        >
                            <option value="none">No Comparison</option>
                            <option value="smart">Smart Comparison</option>
                            <option value="previous_period">vs Previous Period</option>
                            <option value="previous_year">vs Previous Year</option>
                        </select>
                    </div>

                    <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden md:block"></div>

                    {isSaving && <span className="text-xs text-slate-400 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Saving...</span>}

                    {/* Layout Lock Toggle */}
                    <button
                        onClick={() => setIsLayoutLocked(!isLayoutLocked)}
                        aria-label={isLayoutLocked ? 'Unlock layout editing' : 'Lock layout editing'}
                        className={`px-3 py-2.5 rounded-xl text-sm flex items-center gap-2 transition-all duration-200 border font-medium ${isLayoutLocked
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                            : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20 hover:bg-amber-100 dark:hover:bg-amber-500/20'
                            }`}
                        title={isLayoutLocked ? 'Unlock to edit layout' : 'Lock layout'}
                    >
                        {isLayoutLocked ? <Lock size={16} /> : <Unlock size={16} />}
                        {isLayoutLocked ? 'Locked' : 'Editing'}
                    </button>

                    <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">
                        {isLayoutLocked ? 'Unlock to add, remove, and rearrange widgets' : 'You can add, remove, and rearrange widgets'}
                    </span>

                    <div className="relative" ref={addWidgetRef}>
                        <button
                            onClick={() => {
                                if (isLayoutLocked) return;
                                setShowAddWidget(!showAddWidget);
                            }}
                            aria-label="Add dashboard widget"
                            aria-expanded={showAddWidget}
                            aria-controls="dashboard-widget-menu"
                            disabled={isLayoutLocked}
                            title={isLayoutLocked ? 'Unlock to add widgets' : 'Add Widget'}
                            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 transition-all duration-200 ${isLayoutLocked
                                ? 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed shadow-none'
                                    : 'bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-color)]'
                                }`}
                        >
                            <Plus size={16} /> Add Widget
                        </button>

                        {showAddWidget && (
                            <div id="dashboard-widget-menu" className="absolute top-full right-0 mt-2 w-64 bg-white dark:bg-slate-800 rounded-lg shadow-lg border border-slate-200 dark:border-slate-700 z-50 overflow-hidden">
                                <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
                                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Available Widgets</span>
                                </div>
                                <div className="max-h-64 overflow-y-auto py-1">
                                    {Object.entries(WidgetRegistry)
                                        .filter(([, entry]) => !entry.requiredPermission || hasPermission(entry.requiredPermission))
                                        .map(([key, entry]) => (
                                            <button
                                                key={key}
                                                onClick={() => addWidget(key)}
                                                    className="w-full text-left px-4 py-2.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-[var(--brand-subtle)] hover:text-[var(--brand-text)] transition-colors"
                                            >
                                                {entry.label}
                                            </button>
                                        ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <ResponsiveGridLayoutWithWidth
                key={`grid-${isLayoutLocked ? 'locked' : 'unlocked'}-${currentBreakpoint}`}
                className="layout"
                layouts={responsiveLayouts}
                breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
                cols={DASHBOARD_COLS}
                rowHeight={100}
                onLayoutChange={(layoutArg, layoutsArg) => {
                    onLayoutChange(
                        layoutArg as unknown as readonly GridLayoutItem[],
                        layoutsArg as Layouts
                    );
                }}
                onBreakpointChange={onBreakpointChange}
                isDraggable={!isLayoutLocked}
                isResizable={!isLayoutLocked}
                draggableHandle={!isLayoutLocked ? ".drag-handle" : undefined}
                compactType="vertical"
                preventCollision={false}
            >
                {widgets
                    .filter(w => {
                        const entry = WidgetRegistry[w.widgetKey];
                        // Hide widget if user lacks required permission
                        return !entry?.requiredPermission || hasPermission(entry.requiredPermission);
                    })
                    .map(w => (
                        <div key={w.id} className="bg-transparent h-full relative group">
                            {/* Widget Controls - hidden when locked */}
                            {!isLayoutLocked && (
                                <div className="absolute top-2 right-2 z-20 flex items-center gap-1 pointer-events-none">
                                    <button
                                        onClick={(e) => { e.stopPropagation(); removeWidget(w.id); }}
                                        aria-label="Remove widget"
                                        className="p-1 opacity-0 group-hover:opacity-100 transition-opacity bg-white/80 dark:bg-slate-700/80 rounded-sm hover:bg-red-50 dark:hover:bg-red-500/20 hover:text-red-500 dark:hover:text-red-400 text-gray-400 dark:text-slate-400 pointer-events-auto shadow-xs"
                                        title="Remove Widget"
                                    >
                                        <X size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        aria-label="Drag widget"
                                        title="Drag Widget"
                                        className="drag-handle p-1 cursor-move opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity bg-white dark:bg-slate-700 rounded-sm text-gray-500 dark:text-slate-400 pointer-events-auto shadow-xs hover:bg-white dark:hover:bg-slate-600 focus-visible:ring-2 focus-visible:ring-[var(--focus-color)]"
                                    >
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="9" cy="12" r="1" /><circle cx="9" cy="5" r="1" /><circle cx="9" cy="19" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="5" r="1" /><circle cx="15" cy="19" r="1" /></svg>
                                    </button>
                                </div>
                            )}
                            {renderWidget(w.widgetKey, {
                                settings: (typeof w.settings === 'object' && w.settings !== null ? w.settings : undefined) as Record<string, unknown> | undefined,
                                className: "h-full",
                                dateRange,
                                comparison: comparisonRange,
                                comparisonLabel
                            })}
                        </div>
                    ))}
            </ResponsiveGridLayoutWithWidth>
        </div>
    );
}
