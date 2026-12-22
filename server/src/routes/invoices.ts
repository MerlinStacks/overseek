/**
 * Invoices Route - Fastify Plugin
 * Handles invoice templates and image uploads for the invoice designer.
 */

import { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { InvoiceService } from '../services/InvoiceService';
import { MissingInvoiceTemplateError, canonicalInvoiceService } from '../services/CanonicalInvoiceService';
import { requireAuthFastify } from '../middleware/auth';
import { Logger } from '../utils/logger';
import path from 'path';
import fs from 'fs';
import sharp from 'sharp';
import { createHmac, randomUUID } from 'crypto';
import { getPublicUploadsDir } from '../utils/uploadPaths';

function getCanonicalSigningSecret(): string {
    return String(
        process.env.INVOICE_CANONICAL_SIGNING_SECRET
        || process.env.RELAY_WEBHOOK_SECRET
        || process.env.JWT_SECRET
        || 'overseek-canonical-invoice-secret'
    );
}

function signCanonicalPayload(artifactId: string, expires: number): string {
    return createHmac('sha256', getCanonicalSigningSecret())
        .update(`${artifactId}:${expires}`)
        .digest('hex');
}

function buildArtifactDownloadUrl(request: FastifyRequest, artifactId: string): string {
    const expires = Date.now() + (5 * 60 * 1000);
    const sig = signCanonicalPayload(artifactId, expires);
    const forwardedProtoHeader = request.headers['x-forwarded-proto'];
    const forwardedProto = Array.isArray(forwardedProtoHeader)
        ? forwardedProtoHeader[0]
        : forwardedProtoHeader;
    const proto = (forwardedProto || request.protocol || 'https').split(',')[0].trim();

    const forwardedHostHeader = request.headers['x-forwarded-host'];
    const forwardedHost = Array.isArray(forwardedHostHeader)
        ? forwardedHostHeader[0]
        : forwardedHostHeader;
    const hostHeader = request.headers.host;
    const host = (forwardedHost || hostHeader || request.hostname).split(',')[0].trim();

    const base = `${proto}://${host}`;
    return `${base}/api/invoices/relay/artifact/${encodeURIComponent(artifactId)}?expires=${encodeURIComponent(String(expires))}&sig=${encodeURIComponent(sig)}`;
}

const invoiceService = new InvoiceService();
const REGENERATE_COOLDOWN_SECONDS = 45;
const regenerateAttempts = new Map<string, number>();

function getRegenerateRetryAfterSeconds(accountId: string, orderId: string): number {
    const key = `${accountId}:${orderId}`;
    const lastAttemptAt = regenerateAttempts.get(key) || 0;
    const elapsedMs = Date.now() - lastAttemptAt;
    const cooldownMs = REGENERATE_COOLDOWN_SECONDS * 1000;

    if (elapsedMs < cooldownMs) {
        return Math.ceil((cooldownMs - elapsedMs) / 1000);
    }

    regenerateAttempts.set(key, Date.now());
    return 0;
}

function getInvoiceImagesDir(): string {
    return path.join(getPublicUploadsDir(), 'invoices');
}


const invoicesRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.addHook('preHandler', requireAuthFastify);

    // Get all templates for account
    fastify.get('/templates', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const templates = await invoiceService.getTemplates(accountId);
            return templates;
        } catch (error) {
            Logger.error('Failed to fetch templates', { error });
            return reply.code(500).send({ error: 'Failed to fetch templates' });
        }
    });

    // Get specific template
    fastify.get<{ Params: { id: string } }>('/templates/:id', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const template = await invoiceService.getTemplate(request.params.id, accountId);
            if (!template) return reply.code(404).send({ error: 'Template not found' });
            return template;
        } catch (error) {
            return reply.code(500).send({ error: 'Failed to fetch template' });
        }
    });

    // Create template
    fastify.post('/templates', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const template = await invoiceService.createTemplate(accountId, request.body as any);
            return template;
        } catch (error: any) {
            Logger.error('Failed to create invoice template', { error, accountId, body: request.body });
            if (error?.code === 'P2002') {
                return reply.code(409).send({ error: 'A template with this name already exists' });
            }
            return reply.code(500).send({ error: 'Failed to create template' });
        }
    });

    // Update template
    fastify.put<{ Params: { id: string } }>('/templates/:id', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const template = await invoiceService.updateTemplate(request.params.id, accountId, request.body as any);
            return template;
        } catch (error) {
            return reply.code(500).send({ error: 'Failed to update template' });
        }
    });

    // Get template version history
    fastify.get<{ Params: { id: string } }>('/templates/:id/versions', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const versions = await invoiceService.getTemplateVersions(request.params.id, accountId);
            return { versions };
        } catch (error) {
            return reply.code(500).send({ error: 'Failed to fetch template versions' });
        }
    });

    // Rollback template to a previous version
    fastify.post<{ Params: { id: string }; Body: { versionId: string } }>('/templates/:id/rollback', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });
        if (!request.body?.versionId) return reply.code(400).send({ error: 'versionId is required' });

        try {
            const template = await invoiceService.rollbackTemplateVersion(
                request.params.id,
                accountId,
                request.body.versionId
            );
            return template;
        } catch (error) {
            return reply.code(500).send({ error: 'Failed to rollback template version' });
        }
    });

    // Upload image for invoice template (using @fastify/multipart)
    fastify.post('/templates/upload-image', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        try {
            const data = await (request as any).file({ limits: { fileSize: 5 * 1024 * 1024 } });
            if (!data) return reply.code(400).send({ error: 'No file uploaded' });

            // Validate image extension
            const allowedTypes = /^(?:jpeg|jpg|png|gif|svg|webp)$/i;
            const ext = path.extname(data.filename || '').toLowerCase();
            if (!allowedTypes.test(ext.slice(1))) {
                return reply.code(400).send({ error: 'Invalid file type. Allowed: PNG, JPG, GIF, SVG, WebP' });
            }

            const fileBuffer: Buffer = await data.toBuffer();
            if ((data as any).file?.truncated || fileBuffer.length > 5 * 1024 * 1024) {
                return reply.code(400).send({ error: 'File too large. Maximum size is 5MB.' });
            }
            if (fileBuffer.length === 0) {
                return reply.code(400).send({ error: 'Uploaded file is empty' });
            }

            // Normalize to a clean raster PNG so browser previews, publicUploads serving,
            // and PDFKit embedding all work safely (including SVG/WebP/GIF logos).
            let normalizedBuffer: Buffer;
            try {
                const image = sharp(fileBuffer, { limitInputPixels: 20_000_000, sequentialRead: true });
                const metadata = await image.metadata();
                if (!['jpeg', 'png', 'gif', 'webp', 'svg'].includes(metadata.format || '')) {
                    return reply.code(400).send({ error: 'Invalid image file. Allowed: PNG, JPG, GIF, SVG, WebP' });
                }
                normalizedBuffer = await image.rotate().toColorspace('srgb').ensureAlpha().png({ palette: false, compressionLevel: 6 }).toBuffer();
            } catch {
                return reply.code(400).send({ error: 'Could not process image file. Please upload a valid PNG, JPG, GIF, SVG, or WebP.' });
            }

            if (normalizedBuffer.length > 10 * 1024 * 1024) {
                return reply.code(400).send({ error: 'Processed image exceeds maximum size' });
            }

            const invoiceImagesDir = getInvoiceImagesDir();
            await fs.promises.mkdir(invoiceImagesDir, { recursive: true });

            // Generate unique filename with account prefix for isolation
            const safeAccountId = accountId.replace(/[^a-zA-Z0-9_-]/g, '') || 'account';
            const baseName = path.basename(data.filename || 'image', ext)
                .replace(/[^a-zA-Z0-9_-]/g, '_')
                .replace(/_+/g, '_')
                .slice(0, 60) || 'image';
            const filename = `${safeAccountId}-${randomUUID()}-${baseName}.png`;
            const filePath = path.join(invoiceImagesDir, filename);

            await fs.promises.writeFile(filePath, normalizedBuffer);

            const imageUrl = `/uploads/invoices/${filename}`;
            Logger.info('Invoice image uploaded', { accountId, filename, url: imageUrl });

            return {
                success: true,
                url: imageUrl,
                filename: data.filename,
                type: 'image/png'
            };
        } catch (error) {
            Logger.error('Failed to upload invoice image', { error, accountId });
            return reply.code(500).send({ error: 'Failed to upload image' });
        }
    });

    fastify.post<{ Params: { orderId: string }; Body: { forceRegenerate?: boolean; regenerateAttempt?: boolean } }>('/orders/:orderId/generate', async (request, reply) => {
        const accountId = request.accountId;
        if (!accountId) return reply.code(400).send({ error: 'Account ID required' });

        const orderId = String(request.params.orderId || '').trim();
        if (!orderId) return reply.code(400).send({ error: 'Order ID required' });

        if (request.body?.regenerateAttempt === true) {
            const retryAfterSeconds = getRegenerateRetryAfterSeconds(accountId, orderId);
            if (retryAfterSeconds > 0) {
                return reply
                    .header('Retry-After', String(retryAfterSeconds))
                    .code(429)
                    .send({
                        success: false,
                        status: 'rate_limited',
                        error: `Please wait ${retryAfterSeconds} seconds before regenerating this invoice again.`,
                        retry_after_seconds: retryAfterSeconds,
                    });
            }
        }

        try {
            const artifact = await canonicalInvoiceService.getOrQueue(accountId, orderId, {
                forceRegenerate: request.body?.forceRegenerate === true,
            });
            const settled = await canonicalInvoiceService.waitForReady(artifact, 15000, 300);

            if (canonicalInvoiceService.isReadableReady(settled)) {
                const downloadUrl = buildArtifactDownloadUrl(request, settled.id);
                return {
                    success: true,
                    status: 'ready',
                    invoice_ref: settled.id,
                    artifact_download_url: downloadUrl,
                    renderer_used: settled.renderer,
                    generated_at: settled.generatedAt,
                };
            }

            if (settled?.status === 'failed' || settled?.status === 'uncertain') {
                const retryAfterSeconds = request.body?.regenerateAttempt === true ? REGENERATE_COOLDOWN_SECONDS : undefined;
                if (retryAfterSeconds) {
                    reply.header('Retry-After', String(retryAfterSeconds));
                }
                return reply.code(409).send({
                    success: false,
                    status: settled.status,
                    invoice_ref: settled.id,
                    error: 'Invoice generation requires reconciliation before retrying',
                    ...(retryAfterSeconds ? { retry_after_seconds: retryAfterSeconds } : {}),
                });
            }

            return reply.code(202).send({
                success: false,
                status: 'pending',
                invoice_ref: settled?.id ?? artifact.id,
                error: 'Invoice generation is pending',
            });
        } catch (error) {
            if ((error as { statusCode?: number }).statusCode === 409) return reply.code(409).send({ success: false, status: 'reconciliation_required', error: 'Existing invoice requires reconciliation; automatic regeneration is disabled' });
            if (error instanceof MissingInvoiceTemplateError) {
                Logger.warn('Canonical invoice generation skipped: missing invoice template', { accountId, orderId });
                return reply.code(409).send({
                    success: false,
                    status: 'missing_template',
                    error: 'No invoice template configured for this account',
                });
            }

            Logger.error('Failed to generate canonical invoice from authenticated route', {
                accountId,
                orderId,
                error,
            });
            return reply.code(500).send({ error: 'Failed to generate invoice' });
        }
    });
};


export default invoicesRoutes;
