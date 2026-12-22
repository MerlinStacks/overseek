import { DelayedError, type Job } from 'bullmq';
import { automationEngine } from '../services/AutomationEngine';
import { Logger } from '../utils/logger';

export async function processAutomationJob(job: Job<{ enrollmentId?: string; scheduledFor?: string }>) {
    const { enrollmentId, scheduledFor } = job.data;
    if (!enrollmentId) {
        Logger.warn('[Automation Worker] Missing enrollmentId in job payload', { jobId: job.id });
        return;
    }
    const retryAt = await automationEngine.processEnrollment(enrollmentId, scheduledFor);
    if (retryAt) {
        // No action started. Keep this occurrence rather than completing it
        // or consuming a failed attempt on a side-effecting queue.
        await job.moveToDelayed(retryAt.getTime(), job.token);
        throw new DelayedError();
    }
}
