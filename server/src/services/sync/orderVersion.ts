/** Woo returns timezone-less UTC strings in *_gmt. Read the source payload
 * rather than historical dateModified values that sometimes used server time. */
export function orderVersion(payload: unknown): Date | undefined {
    if (!payload || typeof payload !== 'object') return;
    const row = payload as Record<string, unknown>;
    for (const value of [row.date_modified_gmt, row.date_modified]) {
        if (typeof value !== 'string' || !value) continue;
        const date = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value}Z`);
        if (Number.isFinite(date.getTime())) return date;
    }
}

// Woo timestamps have second precision. Admit ties so same-second edits and
// retries can still repair projections. Never erase a known version with none.
export function isOlderOrder(incoming: Date | undefined, stored: unknown): boolean {
    const current = orderVersion(stored);
    return !!current && (!incoming || incoming < current);
}
