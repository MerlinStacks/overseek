export const INVOICE_ITEM_TYPES = new Set([
    'header',
    'text',
    'image',
    'order_details',
    'customer_details',
    'order_table',
    'totals',
    'payment_block',
    'footer',
    'row',
]);

export const MAX_INVOICE_ITEMS = 200;
export const MAX_INVOICE_ID_LENGTH = 200;
export const MAX_INVOICE_TEXT_LENGTH = 20000;
export const MAX_INVOICE_ROW_CHILDREN = 12;
export const MAX_INVOICE_GRID_COLS = 12;
export const MAX_INVOICE_GRID_Y = 1000;

const ALLOWED_FONT_WEIGHTS = new Set(['normal', 'bold', '400', '500', '600', '700']);
const ALLOWED_FONT_STYLES = new Set(['normal', 'italic']);
const ALLOWED_TEXT_ALIGNS = new Set(['left', 'center', 'right']);

export interface NormalizedLayoutItem {
    i: string;
    x: number;
    y: number;
    w: number;
    h: number;
    minW?: number;
    minH?: number;
    maxW?: number;
    maxH?: number;
    [key: string]: unknown;
}

export interface NormalizedDesignerItem {
    id: string;
    type: string;
    content?: string;
    logo?: string;
    businessDetails?: string;
    children?: string[];
    style?: Record<string, unknown>;
    [key: string]: unknown;
}

export const generateId = (): string => {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
    } catch {
        // Ignore
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
};

export const TOOLBOX_ITEMS = [
    { id: 'row', type: 'row', label: 'Row Container' },
    { id: 'header', type: 'header', label: 'Header' },
    { id: 'text', type: 'text', label: 'Text Block' }, // Icon handled in component import to avoid circular dep or heavy imports if not needed
    { id: 'image', type: 'image', label: 'Image' },
    { id: 'order_details', type: 'order_details', label: 'Order Details' },
    { id: 'customer_details', type: 'customer_details', label: 'Customer Details' },
    { id: 'order_table', type: 'order_table', label: 'Order Items' },
    { id: 'totals', type: 'totals', label: 'Totals & Tax' },
    { id: 'payment_block', type: 'payment_block', label: 'Payment Block' },
    { id: 'footer', type: 'footer', label: 'Footer' },
];

function toFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

function defaultDimensionsForType(type?: string): { w: number; h: number } {
    switch (type) {
        case 'order_table':
            return { w: 12, h: 4 };
        case 'header':
        case 'row':
            return { w: 12, h: 3 };
        case 'footer':
            return { w: 12, h: 2 };
        case 'customer_details':
            return { w: 6, h: 4 };
        case 'order_details':
        case 'payment_block':
            return { w: 6, h: 3 };
        default:
            return { w: 6, h: 2 };
    }
}

function sanitizeItemStyle(rawStyle: unknown): Record<string, unknown> | undefined {
    if (!rawStyle || typeof rawStyle !== 'object' || Array.isArray(rawStyle)) {
        return undefined;
    }

    const input = rawStyle as Record<string, unknown>;
    const clean: Record<string, unknown> = {};

    if (input.fontSize !== undefined && input.fontSize !== null) {
        if (typeof input.fontSize === 'string' && /^(?:[1-9]\d?|100)px$/.test(input.fontSize.trim())) {
            clean.fontSize = input.fontSize.trim();
        } else {
            const numericMatch = typeof input.fontSize === 'string'
                ? input.fontSize.trim().match(/^(\d+(?:\.\d+)?)\s*(?:px)?$/i)
                : null;
            const numeric = typeof input.fontSize === 'number'
                ? input.fontSize
                : (numericMatch ? Number(numericMatch[1]) : NaN);
            if (Number.isFinite(numeric)) {
                const clamped = Math.max(1, Math.min(100, Math.round(numeric)));
                clean.fontSize = `${clamped}px`;
            }
        }
    }

    if (input.fontWeight !== undefined && input.fontWeight !== null) {
        const weight = String(input.fontWeight).trim();
        if (ALLOWED_FONT_WEIGHTS.has(weight)) {
            clean.fontWeight = weight;
        }
    }

    if (typeof input.fontStyle === 'string' && ALLOWED_FONT_STYLES.has(input.fontStyle.trim())) {
        clean.fontStyle = input.fontStyle.trim();
    }

    if (typeof input.textAlign === 'string' && ALLOWED_TEXT_ALIGNS.has(input.textAlign.trim())) {
        clean.textAlign = input.textAlign.trim();
    }

    if (typeof input.autoFit === 'boolean') {
        clean.autoFit = input.autoFit;
    }

    return Object.keys(clean).length > 0 ? clean : undefined;
}

/**
 * Computes the next valid integer Y coordinate below all existing grid items.
 * Replaces `y: Infinity` which fails strict integer geometry validation and serializes to `null`.
 */
export function getNextLayoutY(layout: readonly Pick<NormalizedLayoutItem, 'y' | 'h'>[]): number {
    return layout.reduce((maxBottom, item) => {
        const y = toFiniteNumber(item?.y);
        const h = toFiniteNumber(item?.h);
        if (y === null || y < 0 || h === null || h <= 0) return maxBottom;
        return Math.max(maxBottom, Math.round(y) + Math.round(h));
    }, 0);
}

/**
 * Sanitizes persisted or legacy invoice template `grid` and `items` arrays so they
 * always satisfy DesignerCanvas geometry, style, text-length, and referential constraints.
 */
export function normalizeInvoiceTemplateData(
    rawGrid: unknown,
    rawItems: unknown
): { grid: NormalizedLayoutItem[]; items: NormalizedDesignerItem[] } {
    const itemsInput = Array.isArray(rawItems) ? rawItems : [];
    const seenItemIds = new Set<string>();
    const items: NormalizedDesignerItem[] = [];

    for (const entry of itemsInput) {
        if (items.length >= MAX_INVOICE_ITEMS) break;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;

        const raw = entry as Record<string, unknown>;
        const id = raw.id;
        const type = raw.type;
        if (typeof id !== 'string' || id.length === 0 || id.length > MAX_INVOICE_ID_LENGTH) continue;
        if (typeof type !== 'string' || !INVOICE_ITEM_TYPES.has(type)) continue;
        if (seenItemIds.has(id)) continue;

        seenItemIds.add(id);

        const normalized: NormalizedDesignerItem = {
            ...raw,
            id,
            type,
        };

        for (const field of ['content', 'logo', 'businessDetails'] as const) {
            const value = raw[field];
            if (typeof value === 'string') {
                normalized[field] = value.length > MAX_INVOICE_TEXT_LENGTH
                    ? value.slice(0, MAX_INVOICE_TEXT_LENGTH)
                    : value;
            } else {
                delete normalized[field];
            }
        }

        const cleanStyle = sanitizeItemStyle(raw.style);
        if (cleanStyle) {
            normalized.style = cleanStyle;
        } else {
            delete normalized.style;
        }

        if (type !== 'row') {
            delete normalized.children;
        }

        items.push(normalized);
    }

    const itemById = new Map(items.map(item => [item.id, item]));

    for (const item of items) {
        if (item.type === 'row') {
            const rawChildren = Array.isArray(item.children) ? item.children : [];
            const seenChildren = new Set<string>();
            const validChildren: string[] = [];
            for (const childId of rawChildren) {
                if (validChildren.length >= MAX_INVOICE_ROW_CHILDREN) break;
                if (typeof childId !== 'string' || seenChildren.has(childId)) continue;
                const child = itemById.get(childId);
                if (!child || child.type === 'row') continue;
                seenChildren.add(childId);
                validChildren.push(childId);
            }
            item.children = validChildren;
        }
    }

    const gridInput = Array.isArray(rawGrid) ? rawGrid : [];
    const seenGridIds = new Set<string>();
    const pendingGrid: Array<{
        raw: Record<string, unknown>;
        i: string;
        x: number;
        y: number | null;
        w: number;
        h: number;
    }> = [];

    for (const entry of gridInput) {
        if (pendingGrid.length >= MAX_INVOICE_ITEMS) break;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;

        const raw = entry as Record<string, unknown>;
        const i = raw.i;
        if (typeof i !== 'string' || i.length === 0 || i.length > MAX_INVOICE_ID_LENGTH) continue;
        if (seenGridIds.has(i)) continue;

        const matchedItem = itemById.get(i);
        if (!matchedItem) continue;

        seenGridIds.add(i);

        const defaults = defaultDimensionsForType(matchedItem.type);
        const rawX = toFiniteNumber(raw.x);
        const rawW = toFiniteNumber(raw.w);
        const rawH = toFiniteNumber(raw.h);
        const rawY = toFiniteNumber(raw.y);

        const x = Math.max(0, Math.min(MAX_INVOICE_GRID_COLS - 1, Math.round(rawX ?? 0)));
        let w = Math.max(1, Math.min(MAX_INVOICE_GRID_COLS, Math.round(rawW ?? defaults.w)));
        if (x + w > MAX_INVOICE_GRID_COLS) {
            w = MAX_INVOICE_GRID_COLS - x;
        }
        const h = Math.max(1, Math.min(MAX_INVOICE_GRID_Y, Math.round(rawH ?? defaults.h)));
        const y = rawY !== null && rawY >= 0
            ? Math.min(MAX_INVOICE_GRID_Y - h, Math.round(rawY))
            : null;

        pendingGrid.push({ raw, i, x, y, w, h });
    }

    let nextBottom = pendingGrid.reduce((maxBottom, entry) => {
        if (entry.y === null) return maxBottom;
        return Math.max(maxBottom, entry.y + entry.h);
    }, 0);

    const grid: NormalizedLayoutItem[] = pendingGrid.map(({ raw, i, x, y, w, h }) => {
        const finalY = y !== null
            ? y
            : Math.min(MAX_INVOICE_GRID_Y - h, nextBottom);
        if (y === null) {
            nextBottom = Math.min(MAX_INVOICE_GRID_Y, finalY + h);
        }
        return {
            ...raw,
            i,
            x,
            y: finalY,
            w,
            h,
        };
    });

    return { grid, items };
}
