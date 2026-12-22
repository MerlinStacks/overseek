/**
 * Marketing Service
 * 
 * Manages marketing campaigns, automations, and email templates.
 * Merge tag resolution delegated to MergeTagResolver.
 */

import { MarketingCampaign } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Logger } from '../utils/logger';
import { prisma } from '../utils/prisma';
import { SegmentService } from './SegmentService';
import { loadDynamicEmailProducts, resolveMergeTags, resolveMergeTagsWithDynamicProducts } from './MergeTagResolver';
import { EmailService } from './EmailService';
import { EmailDeferredError } from './emailSendLifecycle';
import { getDefaultEmailAccount } from '../utils/getDefaultEmailAccount';
import { campaignTrackingService } from './CampaignTrackingService';
import { automationAnalyticsService } from './AutomationAnalyticsService';
import { QueueFactory, QUEUES } from './queue/QueueFactory';
import { assertAutomationFlowCanRun } from './automation/FlowValidation';
import { MarketingAudienceService } from './MarketingAudienceService';
import { campaignSubjectVariant } from '../utils/marketingExperiment';
import { assertBroadcastReady } from '../utils/marketingReadiness';
import { canonicalEmailDesign } from './EmailDesignCompilation';

export class MarketingService {
    private segmentService: SegmentService;
    private emailService: EmailService;

    constructor() {
        this.segmentService = new SegmentService();
        this.emailService = new EmailService();
    }

    private normalizeFlowDefinition(flowDefinition: any) {
        if (!flowDefinition || !Array.isArray(flowDefinition.nodes)) {
            return flowDefinition;
        }

        const allowedDelayUnits = new Set(['minutes', 'hours', 'days', 'weeks', 'months']);
        let didNormalize = false;

        const nodes = flowDefinition.nodes.map((node: any) => {
            if (String(node?.type).toLowerCase() !== 'delay') {
                return node;
            }

            const config = node?.data?.config || node?.data || {};
            const durationRaw = config.duration;
            const duration = typeof durationRaw === 'number' ? durationRaw : Number(durationRaw);
            const normalizedDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
            const unitRaw = String(config.unit || 'hours').toLowerCase();
            const normalizedUnit = allowedDelayUnits.has(unitRaw) ? unitRaw : 'hours';

            if (normalizedDuration === duration && normalizedUnit === unitRaw) {
                return node;
            }

            didNormalize = true;
            return {
                ...node,
                data: {
                    ...(node?.data || {}),
                    config: {
                        ...config,
                        duration: normalizedDuration,
                        unit: normalizedUnit
                    }
                }
            };
        });

        if (didNormalize) {
            Logger.warn('[MarketingService] Normalized invalid delay node config before saving automation flow');
        }

        return {
            ...flowDefinition,
            nodes
        };
    }

    // -------------------
    // Campaigns (Broadcasts)
    // -------------------

    async listCampaigns(accountId: string) {
        const campaigns = await prisma.marketingCampaign.findMany({
            where: { accountId },
            orderBy: { createdAt: 'desc' }
        });

        if (campaigns.length === 0) return campaigns;

        const campaignIds = campaigns.map((campaign) => campaign.id);
        const [statusGroups, latestLogPerCampaign] = await Promise.all([
            prisma.emailLog.groupBy({
                by: ['sourceId', 'status'],
                where: {
                    accountId,
                    source: 'CAMPAIGN',
                    sourceId: { in: campaignIds }
                },
                _count: true
            }),
            prisma.emailLog.findMany({
                where: {
                    accountId,
                    source: 'CAMPAIGN',
                    sourceId: { in: campaignIds }
                },
                orderBy: { createdAt: 'desc' },
                select: {
                    sourceId: true,
                    createdAt: true
                }
            })
        ]);

        const groupedCounts = new Map<string, { processed: number; sent: number; failed: number; skipped: number }>();
        for (const group of statusGroups) {
            const sourceId = group.sourceId;
            if (!sourceId) continue;

            const current = groupedCounts.get(sourceId) || { processed: 0, sent: 0, failed: 0, skipped: 0 };
            const count = group._count;
            current.processed += count;
            if (group.status === 'SUCCESS' || group.status === 'RETRIED') current.sent += count;
            if (group.status === 'FAILED') current.failed += count;
            if (group.status === 'SKIPPED') current.skipped += count;
            groupedCounts.set(sourceId, current);
        }

        const latestByCampaign = new Map<string, Date>();
        for (const item of latestLogPerCampaign) {
            if (!item.sourceId || latestByCampaign.has(item.sourceId)) continue;
            latestByCampaign.set(item.sourceId, item.createdAt);
        }

        return campaigns.map((campaign) => {
            const progress = groupedCounts.get(campaign.id) || { processed: 0, sent: 0, failed: 0, skipped: 0 };
            return {
                ...campaign,
                progress: {
                    processedCount: progress.processed,
                    sentCount: progress.sent,
                    failedCount: progress.failed,
                    skippedCount: progress.skipped,
                    lastEventAt: latestByCampaign.get(campaign.id) || null
                }
            };
        });
    }

    async getCampaign(id: string, accountId: string) {
        return prisma.marketingCampaign.findFirst({
            where: { id, accountId }
        });
    }

    async createCampaign(accountId: string, data: Partial<MarketingCampaign>) {
        const segmentId = data.segmentId && data.segmentId.trim() !== '' ? data.segmentId : undefined;
        const listId = (data as any).listId && (data as any).listId.trim() !== '' ? (data as any).listId : undefined;

        Logger.info(`Creating campaign`, { accountId, segmentId: segmentId || 'ALL', listId: listId || 'NONE' });

        return prisma.marketingCampaign.create({
            data: {
                accountId,
                name: data.name || 'Untitled Campaign',
                subject: data.subject || '',
                content: data.designJson ? canonicalEmailDesign(data.designJson, data.content || '') : data.content || '',
                ...(data.designJson ? { designJson: data.designJson } : {}),
                status: 'DRAFT',
                scheduledAt: data.scheduledAt,
                segmentId: segmentId,
                listId
            }
        });
    }

    async updateCampaign(id: string, accountId: string, data: Partial<MarketingCampaign>) {
        const compiled = data.designJson ? canonicalEmailDesign(data.designJson, data.content || '') : data.content;
        const changed = await prisma.marketingCampaign.updateMany({
            where: { id, accountId, status: 'DRAFT', sentAt: null },
            data: {
                ...(typeof data.name === 'string' ? { name: data.name } : {}),
                ...(typeof data.subject === 'string' ? { subject: data.subject } : {}),
                ...(typeof compiled === 'string' ? { content: compiled } : {}),
                ...(data.designJson !== undefined ? { designJson: data.designJson } : {}),
                updatedAt: new Date(),
            }
        });
        if (!changed.count) throw Object.assign(new Error('Only unsent drafts can be edited. Unschedule first or duplicate this broadcast.'), { statusCode: 409 });
        return changed;
    }

    async deleteCampaign(id: string, accountId: string) {
        return prisma.marketingCampaign.deleteMany({ where: { id, accountId } });
    }

    async sendTestEmail(campaignId: string, accountId: string, email: string, variant: 'A' | 'B' = 'A') {
        const recipientEmail = email?.trim();
        if (!recipientEmail || !/^\S+@\S+\.\S+$/.test(recipientEmail)) {
            throw new Error('Valid test email is required');
        }

        const campaign = await this.getCampaign(campaignId, accountId);
        if (!campaign) throw new Error('Campaign not found');
        if (!campaign.subject?.trim() || !campaign.content?.trim()) {
            throw new Error('Campaign must have subject and content before testing');
        }

        const defaultEmailAccount = await getDefaultEmailAccount(accountId);
        if (!defaultEmailAccount) {
            throw new Error('No sending-capable email account is configured');
        }

        const account = await prisma.account?.findFirst({
            where: { id: accountId },
            select: { wooUrl: true, domain: true, currency: true }
        });
        const storeUrl = account?.wooUrl || account?.domain || '';
        const normalizedStoreUrl = storeUrl.startsWith('http://') || storeUrl.startsWith('https://')
            ? storeUrl
            : (storeUrl ? `https://${storeUrl}` : '');
        const context = {
            customer: {
                firstName: 'Test',
                lastName: 'Customer',
                email: recipientEmail
            },
            store: { url: normalizedStoreUrl },
            storeUrl: normalizedStoreUrl,
            store_url: normalizedStoreUrl,
            accountId,
            currency: account?.currency || 'USD',
            preferencesUrl: '{{preferences_url}}',
            unsubscribeUrl: '{{unsubscribe_url}}'
        };

        const result = await this.emailService.sendEmail(
            accountId,
            defaultEmailAccount.id,
            recipientEmail,
            resolveMergeTags(variant === 'B' && campaign.subjectB ? campaign.subjectB : campaign.subject, context),
            await resolveMergeTagsWithDynamicProducts(campaign.content, context),
            undefined,
            { source: 'TEST', sourceId: campaignId, category: 'MARKETING', listId: campaign.listId || undefined }
        );

        if (result && typeof result === 'object' && 'skipped' in result && result.skipped) {
            return { success: false, skipped: true, reason: 'reason' in result ? result.reason : 'email_skipped' };
        }

        Logger.info(`Sent campaign test email`, { campaignId, accountId, email: recipientEmail });
        return { success: true };
    }

    async runCampaignJob(campaignId: string, accountId: string, jobId: string, lastAttempt: boolean) {
        // Pre-migration jobs have no stored occurrence. Never let one take over
        // a newly queued send or a draft that has since been unscheduled.
        const legacySchedule = jobId === `campaign-scheduled:${campaignId}`;
        const prefix = `campaign-send:${campaignId}:`;
        const legacyImmediate = jobId.startsWith(prefix) && /^\d+$/.test(jobId.slice(prefix.length));
        // A legacy job has no occurrence fence. Only adopt an unstarted send
        // of the correct kind; partial/deferred deliveries require review.
        const unstarted = { dispatchJobId: null, sentCount: 0, sentAt: null };
        const claim = await prisma.marketingCampaign.updateMany({
            where: {
                id: campaignId, accountId, status: { in: ['SCHEDULED', 'SENDING', 'DEFERRED'] },
                OR: [
                    { dispatchJobId: jobId },
                    ...(legacySchedule ? [{ ...unstarted, status: 'SCHEDULED', scheduledAt: { lte: new Date() } }] : []),
                    ...(legacyImmediate ? [{ ...unstarted, status: 'SENDING', scheduledAt: null }] : [])
                ]
            },
            data: { status: 'SENDING', dispatchJobId: jobId }
        });
        if (!claim.count) {
            if (legacySchedule || legacyImmediate) {
                Logger.warn('Skipped unverified or superseded legacy campaign job; review delivery history', { accountId, campaignId, jobId });
            }
            return;
        }
        try {
            return await this.sendCampaign(campaignId, accountId, { jobId, lastAttempt });
        } catch (error) {
            if (lastAttempt && !(error instanceof EmailDeferredError)) {
                await prisma.marketingCampaign.updateMany({
                    where: { id: campaignId, accountId, dispatchJobId: jobId, status: 'SENDING' },
                    data: { status: 'FAILED', scheduledAt: null }
                });
                Logger.error('Campaign send attempts exhausted', { campaignId, accountId, jobId, error });
            }
            throw error;
        }
    }

    /** Recover interrupted admissions and old schedules rejected by BullMQ.
     * Never send an overdue broadcast automatically or guess an old immediate job ID. */
    async reconcileCampaignJobs() {
        const queue = QueueFactory.getQueue(QUEUES.CAMPAIGNS);
        const before = new Date(Date.now() - 5 * 60_000);
        const report = { checked: 0, changed: 0, needsReview: 0 };
        let cursor: string | undefined;
        while (true) {
            const rows = await prisma.marketingCampaign.findMany({
                where: {
                    updatedAt: { lt: before }, ...(cursor && { id: { gt: cursor } }),
                    status: { in: ['SCHEDULED', 'SENDING', 'DEFERRED'] }
                },
                select: { id: true, accountId: true, status: true, dispatchJobId: true, updatedAt: true, sentCount: true, scheduledAt: true },
                take: 100, orderBy: { id: 'asc' }
            });
            for (const row of rows) {
                report.checked++;
                const context = { accountId: row.accountId, campaignId: row.id, status: row.status, scheduledAt: row.scheduledAt };
                if (!row.dispatchJobId && row.status !== 'SCHEDULED') {
                    report.needsReview++;
                    Logger.warn('Legacy campaign has no verifiable dispatch ID; check delivery history before retry', context);
                    continue;
                }
                const jobId = row.dispatchJobId ?? `campaign-scheduled:${row.id}`;
                const job = await queue.getJob(jobId);
                if (job && (job.data?.accountId !== row.accountId || job.data?.campaignId !== row.id)) {
                    report.needsReview++;
                    Logger.warn('Campaign job identity mismatch; review queue before retry', { ...context, jobId });
                    continue;
                }
                const state = job ? await job.getState() : 'missing';
                if (!['failed', 'completed', 'missing'].includes(state)) continue;
                const { sentCount, ...where } = row;
                const changed = await prisma.marketingCampaign.updateMany({
                    where, data: { status: sentCount ? 'PARTIAL' : 'FAILED', scheduledAt: null }
                });
                if (changed.count) {
                    report.changed++;
                    report.needsReview++;
                    Logger.warn('Campaign queue job missing or terminal; review before retry', { ...context, jobId, state, sentCount });
                }
            }
            if (rows.length < 100) break;
            cursor = rows[rows.length - 1].id;
        }
        return report;
    }

    async sendCampaign(campaignId: string, accountId: string, dispatch?: { jobId: string; lastAttempt: boolean }) {
        const campaign = await this.getCampaign(campaignId, accountId);
        if (!campaign) throw new Error('Campaign not found');
        if (campaign.status === 'SENT') return { success: true, count: campaign.sentCount };
        const where = dispatch ? { id: campaignId, accountId, dispatchJobId: dispatch.jobId } : { id: campaignId };
        assertBroadcastReady(campaign);
        if (!campaign.subject?.trim() || !campaign.content?.trim()) {
            throw new Error('Campaign must have subject and content before sending');
        }

        const defaultEmailAccount = await getDefaultEmailAccount(accountId);
        if (!defaultEmailAccount) {
            throw new Error('No sending-capable email account is configured');
        }

        const account = await prisma.account?.findFirst({
            where: { id: accountId },
            select: { wooUrl: true, domain: true, currency: true }
        });
        const storeUrl = account?.wooUrl || account?.domain || '';

        let totalRecipients: number;

        if ((campaign as any).listId) {
            totalRecipients = await prisma.emailListMember.count({
                where: {
                    accountId,
                    listId: (campaign as any).listId,
                    isSubscribed: true
                }
            });
        } else if (campaign.segmentId) {
            totalRecipients = await this.segmentService.getSegmentCount(accountId, campaign.segmentId);
        } else {
            totalRecipients = await prisma.wooCustomer.count({
                where: { accountId, email: { not: '' } }
            });
        }

        Logger.info(`Sending Campaign`, {
            campaignId,
            recipientCount: totalRecipients,
            segmentId: campaign.segmentId || 'ALL',
            listId: (campaign as any).listId || 'NONE'
        });

        await prisma.marketingCampaign.update({
            where,
            data: { status: 'SENDING', sentAt: campaign.sentAt || new Date(), recipientsCount: totalRecipients, scheduledAt: null }
        });

        let processedCount = 0;
        let sentCount = 0;
        let failedCount = 0;
        let skippedCount = 0;
        const BATCH_SIZE = 1000;
        const seenRecipients = new Set<string>();
        const dynamicProducts = campaign.content.includes('{{new_products')
            ? await loadDynamicEmailProducts(accountId)
            : undefined;

        const sendToBatch = async (customers: Array<{ id: string; email: string | null; firstName?: string | null; lastName?: string | null }>) => {
            const exclusions = await new MarketingAudienceService().exclusions(accountId, customers);
            let customerIndex = 0;
            for (const customer of customers) {
                const exclusion = exclusions[customerIndex++];
                const recipientEmail = customer.email?.trim();
                if (!recipientEmail) continue;
                const recipientKey = recipientEmail.toLowerCase();
                if (seenRecipients.has(recipientKey)) continue;
                seenRecipients.add(recipientKey);

                if (exclusion) {
                    skippedCount++;
                    await prisma.emailLog.upsert({
                        where: { accountId_idempotencyKey: { accountId, idempotencyKey: `campaign:${campaignId}:${recipientKey}` } },
                        create: { accountId, emailAccountId: defaultEmailAccount.id, to: recipientEmail, subject: campaign.subject, status: 'SKIPPED', source: 'CAMPAIGN', sourceId: campaignId, idempotencyKey: `campaign:${campaignId}:${recipientKey}`, canRetry: false, errorMessage: `Audience exclusion: ${exclusion}` },
                        update: {},
                    });
                    continue;
                }

                processedCount++;
                try {
                    const variant = campaign.subjectB ? campaignSubjectVariant(campaignId, recipientEmail) : undefined;
                    const subject = resolveMergeTags(variant === 'B' ? campaign.subjectB! : campaign.subject, {
                        customer,
                        store: { url: storeUrl }
                    });
                    const content = await resolveMergeTagsWithDynamicProducts(campaign.content, {
                        customer,
                        store: { url: storeUrl },
                        accountId,
                        currency: account?.currency || 'USD'
                    }, dynamicProducts);

                    const result = await this.emailService.sendEmail(
                        accountId,
                        defaultEmailAccount.id,
                        recipientEmail,
                        subject,
                        content,
                        undefined,
                        {
                            source: 'CAMPAIGN', sourceId: campaignId, listId: campaign.listId || undefined,
                            campaignVariant: variant,
                            idempotencyKey: `campaign:${campaignId}:${recipientEmail.toLowerCase()}`
                        }
                    );

                    if (result && typeof result === 'object' && 'skipped' in result && result.skipped) {
                        skippedCount++;
                        continue;
                    }

                    sentCount++;
                    if (!('deduplicated' in result && result.deduplicated)) {
                        try {
                            await campaignTrackingService.trackSend(accountId, campaignId, 'broadcast', recipientEmail);
                        } catch (error) {
                            Logger.error('Campaign email accepted but analytics failed', { campaignId, recipientEmail, error });
                        }
                    }
                } catch (error) {
                    if (error instanceof EmailDeferredError) throw error;
                    failedCount++;
                    Logger.error('Error sending campaign email', {
                        campaignId,
                        accountId,
                        recipientEmail,
                        error
                    });
                }
            }
        };

        try {
            if ((campaign as any).listId) {
                let cursor: string | undefined;
                while (true) {
                    const memberships = await prisma.emailListMember.findMany({
                        where: {
                            accountId,
                            listId: (campaign as any).listId,
                            isSubscribed: true,
                            email: { not: '' }
                        },
                        select: { id: true, email: true },
                        orderBy: { id: 'asc' },
                        take: BATCH_SIZE,
                        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
                    });

                    if (memberships.length === 0) break;
                    await sendToBatch(memberships.map((m) => ({ id: m.id, email: m.email, isSubscribed: true })));

                    if (memberships.length < BATCH_SIZE) break;
                    cursor = memberships[memberships.length - 1].id;
                }
            } else if (campaign.segmentId) {
                for await (const batch of this.segmentService.iterateCustomersInSegment(accountId, campaign.segmentId, BATCH_SIZE)) {
                    await sendToBatch(batch);
                }
            } else {
                let cursor: string | undefined;
                while (true) {
                    const params: any = {
                        where: { accountId, email: { not: '' } },
                        select: { id: true, email: true, firstName: true, lastName: true },
                        take: BATCH_SIZE,
                        orderBy: { id: 'asc' }
                    };

                    if (cursor) {
                        params.cursor = { id: cursor };
                        params.skip = 1;
                    }

                    const customers = await prisma.wooCustomer.findMany(params);
                    if (customers.length === 0) break;

                    await sendToBatch(customers);

                    if (customers.length < BATCH_SIZE) break;
                    cursor = customers[customers.length - 1].id;
                }
            }
        } catch (err) {
            if (err instanceof EmailDeferredError) {
                await prisma.marketingCampaign.update({
                    where,
                    data: { status: 'DEFERRED', sentCount, scheduledAt: err.retryAt }
                });
                throw err;
            }
            Logger.error('Error sending campaign', err);
            // Let the durable job retry audience/persistence failures. Stable send
            // keys prevent re-delivering recipients completed before the failure.
            await prisma.marketingCampaign.update({
                where, data: { status: dispatch && !dispatch.lastAttempt ? 'SENDING' : sentCount > 0 ? 'PARTIAL' : 'FAILED', sentCount }
            });
            throw err;
        }

        const finalStatus = sentCount > 0 ? (failedCount > 0 ? 'PARTIAL' : 'SENT') : 'FAILED';
        await prisma.marketingCampaign.update({
            where,
            data: { status: finalStatus, sentCount }
        });

        return { success: sentCount > 0, count: sentCount, processedCount, failedCount, skippedCount };
    }

    private async removeScheduledCampaignJob(campaign: MarketingCampaign) {
        if (campaign.status !== 'SCHEDULED') return;
        try {
            const queue = QueueFactory.getQueue(QUEUES.CAMPAIGNS);
            const scheduledJob = await queue.getJob(campaign.dispatchJobId ?? `campaign-scheduled:${campaign.id}`);
            await scheduledJob?.remove();
        } catch (error) {
            // The database claim already fences superseded jobs, including active ones.
            Logger.warn('Could not remove superseded campaign job', { campaignId: campaign.id, error });
        }
    }

    private async admitCampaign(campaign: MarketingCampaign, scheduledAt: Date | null, scheduleTimezone: string | null) {
        const { id: campaignId, accountId } = campaign;
        const status = scheduledAt ? 'SCHEDULED' : 'SENDING';
        const jobId = `campaign-${scheduledAt ? 'scheduled' : 'send'}-${randomUUID()}`;
        if (!['DRAFT', 'FAILED', 'SCHEDULED'].includes(campaign.status)) return null;
        const changed = await prisma.marketingCampaign.updateMany({
            where: { id: campaignId, accountId, status: campaign.status, updatedAt: campaign.updatedAt, dispatchJobId: campaign.dispatchJobId },
            data: { status, scheduledAt, scheduleTimezone, dispatchJobId: jobId }
        });
        if (!changed.count) return null;
        try {
            await QueueFactory.getQueue(QUEUES.CAMPAIGNS).add(QUEUES.CAMPAIGNS, { accountId, campaignId }, {
                jobId, delay: scheduledAt ? Math.max(0, scheduledAt.getTime() - Date.now()) : 0,
                removeOnComplete: 100, removeOnFail: 500, attempts: 3,
                backoff: { type: 'exponential', delay: 5000 }
            });
        } catch (error) {
            await prisma.marketingCampaign.updateMany({
                where: { id: campaignId, accountId, status, dispatchJobId: jobId },
                data: { status: campaign.status, scheduledAt: campaign.scheduledAt,
                    scheduleTimezone: campaign.scheduleTimezone, dispatchJobId: campaign.dispatchJobId }
            });
            throw error;
        }
        await this.removeScheduledCampaignJob(campaign);
        return jobId;
    }

    async scheduleCampaign(campaignId: string, accountId: string, scheduledAt: Date, scheduleTimezone = 'UTC') {
        const campaign = await this.getCampaign(campaignId, accountId);
        if (!campaign) {
            throw new Error('Campaign not found');
        }
        assertBroadcastReady(campaign);

        if (campaign.status === 'SENT') {
            throw new Error('Campaign already sent');
        }

        if (!campaign.subject?.trim() || !campaign.content?.trim()) {
            throw new Error('Campaign must have subject and content before scheduling');
        }

        const delayMs = scheduledAt.getTime() - Date.now();
        if (!Number.isFinite(delayMs) || delayMs <= 0) {
            throw new Error('Scheduled time must be in the future');
        }

        const jobId = await this.admitCampaign(campaign, scheduledAt, scheduleTimezone);
        if (!jobId) throw Object.assign(new Error('Campaign is no longer schedulable'), { statusCode: 409 });

        return { scheduled: true, scheduledAt, scheduleTimezone };
    }

    async unscheduleCampaign(campaignId: string, accountId: string) {
        const campaign = await this.getCampaign(campaignId, accountId);
        if (!campaign) {
            throw new Error('Campaign not found');
        }

        if (campaign.status !== 'SCHEDULED') {
            return { unscheduled: false, reason: 'not_scheduled' as const };
        }

        const changed = await prisma.marketingCampaign.updateMany({
            where: { id: campaignId, accountId, status: 'SCHEDULED', dispatchJobId: campaign.dispatchJobId },
            data: { status: 'DRAFT', scheduledAt: null, scheduleTimezone: null, dispatchJobId: null }
        });
        if (changed.count) await this.removeScheduledCampaignJob(campaign);

        return changed.count ? { unscheduled: true } : { unscheduled: false, reason: 'not_scheduled' as const };
    }

    async enqueueCampaignSend(campaignId: string, accountId: string) {
        const campaign = await this.getCampaign(campaignId, accountId);
        if (!campaign) {
            throw new Error('Campaign not found');
        }
        assertBroadcastReady(campaign);

        if (['SENDING', 'DEFERRED'].includes(campaign.status)) {
            return { queued: false, reason: 'already_sending' as const };
        }

        if (campaign.status === 'SENT') {
            return { queued: false, reason: 'already_sent' as const };
        }

        const jobId = await this.admitCampaign(campaign, null, null);
        if (!jobId) {
            return { queued: false, reason: 'invalid_status' as const };
        }

        return { queued: true, jobId };
    }

    // -------------------
    // Automations
    // -------------------

    async listAutomations(accountId: string, days?: number) {
        const automations = await prisma.marketingAutomation.findMany({
            where: { accountId },
            orderBy: { createdAt: 'desc' }
        });

        if (automations.length === 0) {
            return [];
        }

        const automationIds = automations.map((automation) => automation.id);
        const exitNodeIdsByAutomation = new Map<string, Set<string>>();
        for (const automation of automations) {
            const flow = automation.flowDefinition as { nodes?: Array<{
                id?: unknown;
                data?: { config?: { actionType?: unknown }; actionType?: unknown };
            }> } | null;
            const exitNodeIds = new Set<string>();
            for (const node of flow?.nodes || []) {
                const actionType = node.data?.config?.actionType ?? node.data?.actionType;
                if (String(actionType || '').toUpperCase() === 'EXIT' && typeof node.id === 'string') {
                    exitNodeIds.add(node.id);
                }
            }
            exitNodeIdsByAutomation.set(automation.id, exitNodeIds);
        }

        const now = new Date();
        const createdAt = days ? { gte: new Date(now.getTime() - days * 86_400_000), lte: now } : undefined;
        const [enrollmentGroups, holdingGroups, completedActionEvents, failedActionEvents, goalEvents, purchaseEvents] = await Promise.all([
            prisma.automationEnrollment.groupBy({
                by: ['automationId', 'status'],
                where: {
                    accountId,
                    enteredAt: createdAt,
                    automationId: { in: automationIds }
                },
                _count: true
            }),
            prisma.automationEnrollment.groupBy({
                by: ['automationId'],
                where: {
                    accountId,
                    automationId: { in: automationIds },
                    status: 'ACTIVE',
                    enteredAt: createdAt,
                    nextRunAt: { gt: now }
                },
                _count: true
            }),
            prisma.automationRunEvent.findMany({
                where: {
                    accountId,
                    automationId: { in: automationIds },
                    eventType: 'NODE_EXECUTED',
                    createdAt,
                    enrollment: { status: 'COMPLETED' },
                    NOT: [
                        { outcome: { contains: 'SKIPPED', mode: 'insensitive' } },
                        { outcome: { contains: 'FAILED', mode: 'insensitive' } },
                        { outcome: 'EMAIL_NOT_CONFIGURED' }
                    ]
                },
                select: {
                    automationId: true,
                    enrollmentId: true,
                    nodeId: true,
                    outcome: true,
                    metadata: true
                }
            }),
            prisma.automationRunEvent.findMany({
                where: {
                    accountId,
                    automationId: { in: automationIds },
                    eventType: 'NODE_EXECUTED',
                    createdAt,
                    outcome: { contains: 'FAILED', mode: 'insensitive' },
                    NOT: { outcome: { contains: 'SKIPPED', mode: 'insensitive' } }
                },
                select: {
                    automationId: true,
                    enrollmentId: true,
                    metadata: true
                }
            }),
            prisma.automationGoalEvent.findMany({
                where: {
                    accountId,
                    automationId: { in: automationIds },
                    createdAt,
                    revenue: { not: null }
                },
                select: { automationId: true, orderId: true, revenue: true }
            }),
            prisma.campaignEvent.findMany({
                where: {
                    accountId,
                    campaignId: { in: automationIds },
                    campaignType: 'automation',
                    eventType: 'purchase',
                    createdAt,
                    revenue: { not: null }
                },
                select: { campaignId: true, orderId: true, revenue: true }
            })
        ]);

        const enrollmentStats = new Map<string, { active: number; completed: number }>();
        for (const group of enrollmentGroups) {
            const existing = enrollmentStats.get(group.automationId) || { active: 0, completed: 0 };
            if (group.status === 'ACTIVE') existing.active = group._count;
            enrollmentStats.set(group.automationId, existing);
        }

        const holdingStats = new Map<string, number>();
        for (const group of holdingGroups) {
            holdingStats.set(group.automationId, group._count);
        }

        const completedEnrollmentIdsByAutomation = new Map<string, Set<string>>();
        for (const event of completedActionEvents) {
            const metadata = (event.metadata && typeof event.metadata === 'object') ? event.metadata as Record<string, unknown> : {};
            if (String(metadata.nodeType || '').toUpperCase() !== 'ACTION') continue;
            const isExit = String(metadata.actionType || '').toUpperCase() === 'EXIT'
                || exitNodeIdsByAutomation.get(event.automationId)?.has(event.nodeId);
            if (isExit) continue;
            const outcome = String(event.outcome || '').toUpperCase();
            if (outcome.includes('SKIPPED') || outcome.includes('FAILED') || outcome === 'EMAIL_NOT_CONFIGURED') continue;

            const enrollmentIds = completedEnrollmentIdsByAutomation.get(event.automationId) || new Set<string>();
            enrollmentIds.add(event.enrollmentId);
            completedEnrollmentIdsByAutomation.set(event.automationId, enrollmentIds);
        }

        for (const [automationId, enrollmentIds] of completedEnrollmentIdsByAutomation) {
            const existing = enrollmentStats.get(automationId) || { active: 0, completed: 0 };
            existing.completed = enrollmentIds.size;
            enrollmentStats.set(automationId, existing);
        }

        const failedEnrollmentIdsByAutomation = new Map<string, Set<string>>();
        for (const event of failedActionEvents) {
            const metadata = (event.metadata && typeof event.metadata === 'object') ? event.metadata as Record<string, unknown> : {};
            if (String(metadata.nodeType || '').toUpperCase() === 'TRIGGER') continue;

            const enrollmentIds = failedEnrollmentIdsByAutomation.get(event.automationId) || new Set<string>();
            enrollmentIds.add(event.enrollmentId);
            failedEnrollmentIdsByAutomation.set(event.automationId, enrollmentIds);
        }

        const failedStats = new Map<string, number>();
        for (const [automationId, enrollmentIds] of failedEnrollmentIdsByAutomation) {
            failedStats.set(automationId, enrollmentIds.size);
        }

        const revenueStats = new Map<string, number>();
        const countedOrders = new Map<string, Set<string>>();
        // Email attribution is authoritative; goal events supplement orders not tracked there.
        const addRevenue = (automationId: string, orderId: string | null, revenue: unknown) => {
            const orders = countedOrders.get(automationId) || new Set<string>();
            if (orderId && orders.has(orderId)) return;
            if (orderId) orders.add(orderId);
            countedOrders.set(automationId, orders);
            revenueStats.set(automationId, (revenueStats.get(automationId) || 0) + Number(revenue || 0));
        };
        for (const event of purchaseEvents) {
            if (event.campaignId) addRevenue(event.campaignId, event.orderId, event.revenue);
        }
        for (const event of goalEvents) {
            addRevenue(event.automationId, event.orderId, event.revenue);
        }

        return automations.map((automation) => {
            const enrollment = enrollmentStats.get(automation.id) || { active: 0, completed: 0 };
            return {
                ...automation,
                metrics: {
                    activeInFlow: enrollment.active,
                    pausedInFlow: holdingStats.get(automation.id) || 0,
                    completedInFlow: enrollment.completed,
                    failedInFlow: failedStats.get(automation.id) || 0,
                    revenue: revenueStats.get(automation.id) || 0
                }
            };
        });
    }

    async getAutomation(id: string, accountId: string) {
        return prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            include: { steps: { orderBy: { stepOrder: 'asc' } } }
        });
    }

    async upsertAutomation(accountId: string, data: any) {
        const { id, name, triggerType, triggerConfig, isActive } = data;

        const flowDefinition = this.normalizeFlowDefinition(data.flowDefinition);
        const triggerNode = flowDefinition?.nodes?.find((node: any) => {
            const nodeType = String(node?.type || '').toUpperCase();
            return nodeType === 'TRIGGER';
        });
        const triggerNodeConfig = triggerNode?.data?.config || triggerNode?.data || {};
        const resolvedTriggerType =
            triggerType
            && String(triggerType).trim() !== ''
            && String(triggerType).toUpperCase() !== 'NONE'
                ? triggerType
                : (triggerNodeConfig.triggerType || triggerType || 'NONE');
        const resolvedTriggerConfig =
            triggerConfig
            || triggerNodeConfig
            || {};

        if (id) {
            throw Object.assign(new Error('Use the revision-checked draft workspace or the status endpoint to update a flow'), { statusCode: 409 });
        }

        const nextIsActive = Boolean(isActive);
        if (nextIsActive) {
            throw Object.assign(new Error('New flows start disabled. Review and publish a draft before enabling.'), { statusCode: 400 });
        }

        return prisma.marketingAutomation.create({
            data: {
                accountId,
                name: name || 'Untitled Flow',
                triggerType: resolvedTriggerType || 'NONE',
                triggerConfig: resolvedTriggerConfig,
                isActive: nextIsActive,
                flowDefinition: { nodes: [], edges: [] },
                draftDefinition: flowDefinition || { nodes: [], edges: [] },
                status: nextIsActive ? 'ACTIVE' : 'PAUSED'
            }
        });
    }

    async deleteAutomation(id: string, accountId: string) {
        return prisma.marketingAutomation.deleteMany({ where: { id, accountId } });
    }

    async setAutomationEnabled(id: string, accountId: string, isActive: boolean) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true, flowDefinition: true, draftDefinition: true, draftRevision: true }
        });

        if (!automation) {
            throw new Error('Automation not found');
        }

        if (isActive) {
            if (automation.draftDefinition) throw Object.assign(new Error('Publish pending draft changes before enabling'), { statusCode: 409 });
            assertAutomationFlowCanRun(automation.flowDefinition as any);
        }

        const changed = await prisma.marketingAutomation.updateMany({
            where: { id, accountId, ...(isActive ? { draftRevision: automation.draftRevision } : {}) },
            data: {
                isActive,
                status: isActive ? 'ACTIVE' : 'PAUSED'
            }
        });
        if (!changed.count) throw Object.assign(new Error('Flow changed while updating its status. Reload and review.'), { statusCode: 409 });
        return { id, isActive, status: isActive ? 'ACTIVE' : 'PAUSED' };
    }

    async getAutomationAnalytics(id: string, accountId: string) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true }
        });
        if (!automation) {
            throw new Error('Automation not found');
        }
        return automationAnalyticsService.getAutomationAnalytics(accountId, id);
    }

    async listAutomationEnrollments(id: string, accountId: string, limit = 50) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true }
        });
        if (!automation) {
            throw new Error('Automation not found');
        }
        return automationAnalyticsService.listEnrollments(accountId, id, limit);
    }

    async listAutomationRunEvents(id: string, accountId: string, limit = 50) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true }
        });
        if (!automation) {
            throw new Error('Automation not found');
        }
        return automationAnalyticsService.listRunEvents(accountId, id, limit);
    }

    async getAutomationNodeAnalytics(id: string, accountId: string, nodeId: string, status = 'completed', page = 1, perPage = 10) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true, flowDefinition: true }
        });
        if (!automation) {
            throw new Error('Automation not found');
        }
        if (!this.automationHasNode(automation.flowDefinition, nodeId)) {
            throw new Error('Node not found');
        }
        return automationAnalyticsService.getNodeAnalytics(accountId, id, nodeId, status, page, perPage);
    }

    async getAutomationEnrollmentJourney(id: string, accountId: string, enrollmentId: string) {
        const enrollment = await prisma.automationEnrollment.findFirst({
            where: { id: enrollmentId, automationId: id, accountId },
            select: { id: true }
        });
        if (!enrollment) {
            throw new Error('Enrollment not found');
        }
        return automationAnalyticsService.getEnrollmentJourney(accountId, id, enrollmentId);
    }

    async getAutomationNodeStats(id: string, accountId: string, nodeIds?: string[]) {
        const automation = await prisma.marketingAutomation.findFirst({
            where: { id, accountId },
            select: { id: true }
        });
        if (!automation) {
            throw new Error('Automation not found');
        }
        return automationAnalyticsService.getNodeStats(accountId, id, nodeIds);
    }

    private automationHasNode(flowDefinition: unknown, nodeId: string): boolean {
        const nodes = (flowDefinition as { nodes?: Array<{ id?: unknown }> } | null)?.nodes;
        return Array.isArray(nodes) && nodes.some((node) => node.id === nodeId);
    }

    // -------------------
    // Templates
    // -------------------

    async listTemplates(accountId: string) {
        return prisma.emailTemplate.findMany({
            where: { accountId },
            orderBy: { updatedAt: 'desc' }
        });
    }

    async upsertTemplate(accountId: string, data: any) {
        const { id, name, subject, designJson } = data;
        const content = designJson ? canonicalEmailDesign(designJson, data.content || '') : data.content;

        if (id) {
            const existing = await prisma.emailTemplate.findFirst({
                where: { id, accountId },
                select: { id: true }
            });
            if (!existing) {
                throw new Error('Template not found');
            }

            return prisma.emailTemplate.update({
                where: { id },
                data: { name, subject, content, designJson }
            });
        }

        return prisma.emailTemplate.create({
            data: { accountId, name, subject, content, designJson }
        });
    }

    async deleteTemplate(id: string, accountId: string) {
        return prisma.emailTemplate.deleteMany({ where: { id, accountId } });
    }

    // Delegate merge tag resolution to MergeTagResolver
    resolveWooCommerceMergeTags = resolveMergeTags;
}
