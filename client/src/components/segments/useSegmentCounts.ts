import { useApi } from '../../hooks/useApi';
import { useApiQuery } from '../../hooks/useApiQuery';
import type { CustomerSegmentSummary } from './CustomerSegmentCard';

export interface SegmentCount {
    value?: number;
    loading: boolean;
    error: boolean;
    retry: () => void;
}

/** One polling owner per list. Search and refresh never create new cache entries. */
export function useSegmentCounts(segments: CustomerSegmentSummary[], enabled = true) {
    const api = useApi();
    const keys = segments.map(segment => [segment.id, segment.updatedAt ?? JSON.stringify(segment.criteria)])
        .sort(([a], [b]) => a.localeCompare(b));
    const ready = enabled && api.isReady && keys.length > 0;
    const query = useApiQuery<Record<string, number>>({
        queryKey: ['segment-customer-counts', api.accountId, keys],
        enabled: ready, staleTime: 30_000, refetchInterval: 60_000,
        queryFn: async signal => {
            const result: Record<string, number> = {};
            for (let start = 0; start < keys.length; start += 100) {
                const ids = keys.slice(start, start + 100).map(([id]) => id);
                const { counts } = await api.post<{ counts: Record<string, number> }>('/api/segments/counts', { ids }, { signal });
                for (const id of ids) {
                    if (Number.isSafeInteger(counts[id]) && counts[id] >= 0) result[id] = counts[id];
                }
            }
            return result;
        }
    });
    const refresh = () => {
        // useApiQuery exposes the failure on the cards and also rejects refetch.
        if (ready) void query.refetch().catch(() => {});
    };
    const forSegment = (id: string): SegmentCount => ({
        value: query.data?.[id],
        loading: query.isLoading,
        error: Boolean(query.error) || (!query.isLoading && query.data?.[id] === undefined),
        retry: refresh
    });
    return { refresh, forSegment };
}
