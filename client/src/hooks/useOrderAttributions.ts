import { useEffect, useState } from 'react';

interface OrderAttribution {
    lastTouchSource: string;
    firstTouchSource?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    referrer?: string;
}

type Results = Record<number, OrderAttribution | null>;
const BATCH_SIZE = 50;

export function useOrderAttributions(orders: { id: number }[], accountId?: string, token?: string | null) {
    const [cache, setCache] = useState<{ scope: string; results: Results }>({ scope: '', results: {} });
    const [failed, setFailed] = useState<Set<number>>(new Set());
    const scope = JSON.stringify([accountId, token]);
    const attributions: Results = cache.scope === scope ? cache.results : {};
    const missing = orders.filter(order => attributions[order.id] === undefined).map(order => order.id);
    const batch = missing.filter(id => !failed.has(id)).slice(0, BATCH_SIZE).join(',');

    useEffect(() => {
        setFailed(new Set());
    }, [scope]);

    useEffect(() => {
        if (!batch || !token || !accountId) return;
        const ids = batch.split(',').map(Number);
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const load = async (attempt: number) => {
            try {
                const response = await fetch('/api/orders/batch-attributions', {
                    method: 'POST', signal,
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Account-ID': accountId },
                    body: JSON.stringify({ orderIds: ids })
                });
                if (!response.ok) throw new Error('Attribution unavailable');
                const { attributions: rows } = await response.json();
                const results: Results = {};
                for (const id of ids) {
                    const row = rows?.[id];
                    if (row !== null && typeof row?.lastTouchSource !== 'string') throw new Error('Incomplete attribution response');
                    results[id] = row;
                }
                if (signal.aborted) return;
                setCache(previous => ({ scope, results: { ...(previous.scope === scope ? previous.results : {}), ...results } }));
            } catch {
                if (signal.aborted) return;
                if (attempt < 2) timer = setTimeout(() => void load(attempt + 1), 500 * 2 ** attempt);
                else setFailed(previous => new Set([...previous, ...ids]));
            }
        };
        void load(0);
        return () => { controller.abort(); clearTimeout(timer); };
    }, [batch, accountId, token, scope]);

    return { attributions, failedAttributions: failed, retryAttributions: () => setFailed(new Set()) };
}
