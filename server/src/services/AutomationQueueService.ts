import { QueueFactory, QUEUES } from './queue/QueueFactory';
import { Logger } from '../utils/logger';
import { QUEUE_LIMITS } from '../config/limits';

interface EnqueueEnrollmentOptions {
    enrollmentId: string;
    runAt?: Date | null;
}

export class AutomationQueueService {
    private queue = QueueFactory.getQueue(QUEUES.AUTOMATIONS);

    private enrollmentJob({ enrollmentId, runAt }: EnqueueEnrollmentOptions) {
        // Preserve the persisted schedule even when it is already due. The ticker may
        // discover the same enrollment more than once; a stable job id lets BullMQ
        // deduplicate those enqueue attempts instead of running duplicate actions.
        const targetRunAt = runAt || new Date();
        const delay = Math.max(0, targetRunAt.getTime() - Date.now());
        const jobId = `automation-enrollment:${enrollmentId}:${targetRunAt.getTime()}`;

        return {
            name: 'process-enrollment',
            data: { enrollmentId, scheduledFor: targetRunAt.toISOString() },
            opts: { jobId, delay }
        };
    }

    async recoveryCapacity() {
        const counts = await this.queue.getJobCounts('waiting', 'prioritized', 'paused');
        return Math.max(0, QUEUE_LIMITS.MAX_QUEUE_DEPTH
            - (counts.waiting || 0) - (counts.prioritized || 0) - (counts.paused || 0));
    }

    async recoverDue(rows: { id: string; nextRunAt: Date }[]) {
        if (!rows.length) return;
        await this.queue.addBulk(rows.map(row => this.enrollmentJob({
            enrollmentId: row.id, runAt: row.nextRunAt
        })));
    }

    async enqueueEnrollment(options: EnqueueEnrollmentOptions): Promise<void> {
        const { name, data, opts } = this.enrollmentJob(options);
        await this.queue.add(name, data, opts);

        Logger.debug('[AutomationQueueService] Enqueued automation enrollment', {
            enrollmentId: data.enrollmentId, runAt: data.scheduledFor, ...opts
        });
    }
}

export const automationQueueService = new AutomationQueueService();
