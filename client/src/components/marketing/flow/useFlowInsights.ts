import { useEffect, useState } from 'react';
import { z } from 'zod';

const count = z.int().nonnegative();
const analyticsSchema = z.object({
    enrollments: z.object({ active: count, completed: count, cancelled: count, total: count }),
    email: z.object({ sends: count, opens: count, clicks: count, unsubscribes: count }),
    goals: z.object({ conversions: count, revenue: z.number() }),
    execution: z.object({
        sent: count, skipped: count, failed: count, waiting: count, cooldownBlocked: count,
        quietHoursBlocked: count, frequencyCapped: count, duplicateEnrollments: count, recoveredOrders: count,
    }),
    nodePerformance: z.array(z.object({
        nodeId: z.string(), executions: count, failed: count, skipped: count,
        failureRate: z.number(), avgExecutionMs: z.number().nullable(), lastOutcome: z.string().nullable(),
    })).optional(),
});
const enrollmentsSchema = z.array(z.object({ id: z.string(), email: z.string(), status: z.string() }));
const eventsSchema = z.array(z.object({
    id: z.string(), eventType: z.string(), outcome: z.string().nullish(), nodeId: z.string().nullish(),
    createdAt: z.string(), metadata: z.record(z.string(), z.unknown()).nullish(),
}));

export type AutomationAnalytics = z.infer<typeof analyticsSchema>;

function useFlowRead<T>(path: string | null, accountId: string | undefined, token: string | null, schema: z.ZodType<T>) {
    const [result, setResult] = useState<{
        path: string; accountId: string; token: string; data: T | null;
    } | null>(null);

    useEffect(() => {
        setResult(null);
        if (!path || !accountId || !token) return;
        const controller = new AbortController();
        const { signal } = controller;
        const load = async () => {
            try {
                const response = await fetch(path, {
                    signal, headers: { Authorization: `Bearer ${token}`, 'x-account-id': accountId },
                });
                if (!response.ok) throw new Error('Flow insights unavailable');
                const data = schema.parse(await response.json());
                if (!signal.aborted) setResult({ path, accountId, token, data });
            } catch {
                if (!signal.aborted) setResult({ path, accountId, token, data: null });
            }
        };
        void load();
        return () => controller.abort();
    }, [path, accountId, token, schema]);

    // Never show a previous flow's data while the new effect is pending.
    return result && result.path === path && result.accountId === accountId && result.token === token
        ? result.data : undefined;
}

export function useFlowInsights(flowId: string | undefined, accountId: string | undefined, token: string | null, showHistory: boolean) {
    const base = flowId ? `/api/marketing/automations/${encodeURIComponent(flowId)}` : null;
    const analytics = useFlowRead(base && `${base}/analytics`, accountId, token, analyticsSchema);
    const enrollments = useFlowRead(base && showHistory ? `${base}/enrollments?limit=5` : null, accountId, token, enrollmentsSchema);
    const events = useFlowRead(base && showHistory ? `${base}/run-events?limit=8` : null, accountId, token, eventsSchema);
    return {
        analytics, recentEnrollments: enrollments ?? [], recentRunEvents: events ?? [],
        loading: analytics === undefined || (showHistory && (enrollments === undefined || events === undefined)),
        historyUnavailable: enrollments === null || events === null,
    };
}
