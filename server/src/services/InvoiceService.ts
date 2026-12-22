
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { randomUUID } from 'crypto';
import {
    DEFAULT_INVOICE_TEMPLATE_SETTINGS,
    buildInvoiceNumber,
    decodeInvoiceEntities,
    formatInvoiceCurrency,
    formatInvoiceDate,
    getInvoiceLineDisplayTotal,
    getInvoiceLineDisplayUnitPrice,
    getInvoiceItemMeta,
    getOrderGiftWrappingMeta,
    mergeInvoiceSettings,
    resolveInvoiceTemplateString,
    shouldDisplayInvoicePricesIncludingTax,
} from '@overseek/core';
import { Logger } from '../utils/logger';
import { prisma } from '../utils/prisma';
import { getPublicUploadsDir, getUploadsDir } from '../utils/uploadPaths';
import { assertSafeOutboundUrl } from '../utils/urlSafety';
import { INVOICE_SEQUENCE_CHANGED, INVOICE_SOURCE_CHANGED_BEFORE_RENDER, InvoicePreReservationConflict } from './invoiceGenerationErrors';

const INVOICE_DIR = path.join(getUploadsDir(), 'invoices');
const MAX_REMOTE_LOGO_BYTES = 5 * 1024 * 1024;

/**
 * Resolves a stored `/uploads/...` (or full URL containing `/uploads/...`) invoice
 * asset against both the public uploads root (new uploads) and the legacy uploads root,
 * rejecting path traversal.
 */
export function resolveInvoiceUploadAssetPath(assetUrl: string): string | null {
    const trimmed = String(assetUrl || '').trim();
    if (!trimmed) return null;

    let pathname: string;
    if (/^https?:\/\//i.test(trimmed)) {
        try {
            pathname = new URL(trimmed).pathname;
        } catch {
            return null;
        }
    } else {
        pathname = trimmed.split(/[?#]/)[0];
    }

    if (!pathname.startsWith('/uploads/')) return null;

    let relative: string;
    try {
        relative = decodeURIComponent(pathname.slice('/uploads/'.length));
    } catch {
        return null;
    }
    if (!relative || relative.includes('..') || path.isAbsolute(relative)) return null;

    for (const root of [getPublicUploadsDir(), getUploadsDir()]) {
        const resolvedRoot = path.resolve(root);
        const candidate = path.resolve(resolvedRoot, relative);
        if (!candidate.startsWith(`${resolvedRoot}${path.sep}`)) continue;
        if (fs.existsSync(candidate)) return candidate;
    }
    return null;
}

/**
 * Normalizes any supported image (PNG, JPEG, WebP, GIF, SVG, 16-bit, grayscale+alpha, CMYK)
 * into an 8-bit 3-channel sRGB PNG flattened onto white paper so PDFKit can always embed it.
 */
async function normalizeImageForPdf(input: string | Buffer): Promise<Buffer> {
    return sharp(input, { limitInputPixels: 20_000_000, sequentialRead: true })
        .rotate()
        .flatten({ background: '#ffffff' })
        .toColorspace('srgb')
        .removeAlpha()
        .png({ palette: false, compressionLevel: 6 })
        .toBuffer();
}

async function loadPdfImageBuffer(assetUrl: string): Promise<Buffer | null> {
    const trimmed = String(assetUrl || '').trim();
    if (!trimmed) return null;

    const localPath = resolveInvoiceUploadAssetPath(trimmed);
    if (localPath) {
        try {
            return await normalizeImageForPdf(localPath);
        } catch (error) {
            Logger.warn('[InvoiceService] Failed to normalize local invoice image via sharp, falling back to raw bytes', { assetUrl: trimmed, error });
            try {
                return await fs.promises.readFile(localPath);
            } catch {
                return null;
            }
        }
    }

    if (/^https:\/\//i.test(trimmed)) {
        try {
            const safeUrl = await assertSafeOutboundUrl(trimmed);
            const response = await fetch(safeUrl.href, {
                signal: AbortSignal.timeout(5000),
                redirect: 'follow',
            });
            if (!response.ok) return null;
            const contentLength = Number(response.headers.get('content-length') || '0');
            if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_LOGO_BYTES) return null;
            const rawBuffer = Buffer.from(await response.arrayBuffer());
            if (rawBuffer.length === 0 || rawBuffer.length > MAX_REMOTE_LOGO_BYTES) return null;
            return await normalizeImageForPdf(rawBuffer);
        } catch (error) {
            Logger.warn('[InvoiceService] Failed to fetch remote invoice image', { assetUrl: trimmed, error });
            return null;
        }
    }

    return null;
}

type InvoiceTemplateLayout = {
    grid: any[];
    items: any[];
    settings: any;
    versions: Array<{
        id: string;
        createdAt: string;
        name: string;
        layout: {
            grid: any[];
            items: any[];
            settings: any;
        };
    }>;
};

const ADDRESS_COMPARE_FIELDS = [
    'first_name',
    'last_name',
    'company',
    'address_1',
    'address_2',
    'city',
    'state',
    'postcode',
    'country'
] as const;

const normalizeAddressValue = (value: unknown) => String(value || '').trim().toLowerCase();
const INVOICE_FONT_REGULAR = 'OverseekInvoiceSans';
const INVOICE_FONT_BOLD = 'OverseekInvoiceSansBold';
const FALLBACK_FONT_REGULAR = 'Helvetica';
const FALLBACK_FONT_BOLD = 'Helvetica-Bold';
const MAX_PDF_TEXT_LENGTH = 10_000;
const invoiceFontRegisteredDocs = new WeakSet<PDFKit.PDFDocument>();
let invoiceFontRegularPath: string | null = null;
let invoiceFontBoldPath: string | null = null;

const isValidDate = (date: Date): boolean => Number.isFinite(date.getTime());

const resolveWooOrderPlacedDate = (order: any, rawData: any): Date => {
    const candidates = [
        rawData?.date_created_gmt,
        rawData?.dateCreatedGmt,
        order?.dateCreated,
        rawData?.date_created,
        rawData?.dateCreated,
        order?.createdAt,
    ];

    for (const value of candidates) {
        if (!value) continue;

        const rawValue = value instanceof Date ? value.toISOString() : String(value).trim();
        if (!rawValue) continue;

        const hasTimezone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(rawValue);
        const parsed = new Date(hasTimezone ? rawValue : `${rawValue}Z`);
        if (isValidDate(parsed)) return parsed;
    }

    return new Date();
};

const settingsWithTimezone = (settings: any, timezone?: string | null) => {
    const normalizedTimezone = typeof timezone === 'string' && timezone.trim() ? timezone.trim() : null;
    if (!normalizedTimezone) return settings;

    try {
        new Intl.DateTimeFormat('en-US', { timeZone: normalizedTimezone }).format(new Date());
    } catch {
        return settings;
    }

    return {
        ...settings,
        locale: {
            ...settings.locale,
            timezone: normalizedTimezone,
        },
    };
};

const ensureInvoiceFonts = (doc: PDFKit.PDFDocument) => {
    if (invoiceFontRegisteredDocs.has(doc)) {
        return { regular: INVOICE_FONT_REGULAR, bold: INVOICE_FONT_BOLD };
    }

    try {
        if (!invoiceFontRegularPath) {
            invoiceFontRegularPath = require.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff');
        }
        if (!invoiceFontBoldPath) {
            invoiceFontBoldPath = require.resolve('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff');
        }
        doc.registerFont(INVOICE_FONT_REGULAR, invoiceFontRegularPath);
        doc.registerFont(INVOICE_FONT_BOLD, invoiceFontBoldPath);
        invoiceFontRegisteredDocs.add(doc);
        return { regular: INVOICE_FONT_REGULAR, bold: INVOICE_FONT_BOLD };
    } catch (error) {
        Logger.warn('[InvoiceService] Invoice Unicode font unavailable', { error });
        return { regular: FALLBACK_FONT_REGULAR, bold: FALLBACK_FONT_BOLD };
    }
};

const drawTextWithEmojiSupport = (
    doc: PDFKit.PDFDocument,
    value: string,
    x: number,
    y: number,
    options: PDFKit.Mixins.TextOptions,
    baseFont: string
) => {
    const text = normalizePdfText(value);
    if (!text) return;
    doc.font(baseFont).text(text, x, y, options);
};

const normalizePdfText = (value: unknown): string => {
    const decoded = decodeInvoiceEntities(String(value ?? ''));
    return decoded
        .replace(/\u00A0/g, ' ')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/\u2026/g, '...')
        // PDFKit cannot reliably embed color emoji fonts; strip them to avoid bad glyph substitutions.
        .replace(/\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]|\uFE0F|\u200D|\u20E3/gu, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '') // eslint-disable-line no-control-regex -- Strip unsafe control characters from PDF text.
        .replace(/[ \t\f\v]+/g, ' ')
        .replace(/\r\n/g, '\n')
        .trimEnd()
        .slice(0, MAX_PDF_TEXT_LENGTH);
};

const hasAddressFields = (address: Record<string, unknown>) => {
    return ADDRESS_COMPARE_FIELDS.some((field) => normalizeAddressValue(address[field]).length > 0);
};

const isAddressDifferent = (billing: Record<string, unknown>, shipping: Record<string, unknown>) => {
    return ADDRESS_COMPARE_FIELDS.some((field) => normalizeAddressValue(billing[field]) !== normalizeAddressValue(shipping[field]));
};


export class InvoiceService {
    private normalizeLayout(layout: any): InvoiceTemplateLayout {
        let parsed = layout;

        if (typeof parsed === 'string') {
            try {
                // Guard: pathologically large template strings can OOM during parse
                if (parsed.length > 10 * 1024 * 1024) {
                    Logger.warn('[InvoiceService] Template layout string exceeds safe size, skipping parse', {
                        sizeMB: (parsed.length / 1024 / 1024).toFixed(2)
                    });
                    parsed = {};
                } else {
                    parsed = JSON.parse(parsed);
                }
            } catch (error) {
                Logger.warn('[InvoiceService] Failed to parse template layout string', { error });
                parsed = {};
            }
        }

        const baseSettings = parsed?.settings && typeof parsed.settings === 'object'
            ? parsed.settings
            : {};

        const versions = Array.isArray(parsed?.versions) ? parsed.versions : [];

        return {
            grid: Array.isArray(parsed?.grid) ? parsed.grid : [],
            items: Array.isArray(parsed?.items) ? parsed.items : [],
            settings: mergeInvoiceSettings(baseSettings),
            versions: versions
                .filter((v: any) => v?.id && v?.layout)
                .slice(0, 25)
        };
    }

    private createVersionSnapshot(name: string, layout: InvoiceTemplateLayout) {
        return {
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            name,
            layout: {
                grid: layout.grid,
                items: layout.items,
                settings: layout.settings
            }
        };
    }

    private nextVersionList(existingLayout: InvoiceTemplateLayout, currentName: string) {
        const snapshot = this.createVersionSnapshot(currentName, existingLayout);
        return [snapshot, ...existingLayout.versions].slice(0, 25);
    }

    /**
     * Creates or updates the single invoice template for an account.
     * Only one template is allowed per account - always overwrites existing.
     */
    async createTemplate(accountId: string, data: { name: string, layout: any }) {
        // Find existing template for this account
        const existing = await prisma.invoiceTemplate.findFirst({
            where: { accountId }
        });

        const incomingLayout = this.normalizeLayout(data.layout);

        if (existing) {
            const existingLayout = this.normalizeLayout(existing.layout);
            // Update existing template
            return await prisma.invoiceTemplate.update({
                where: { id: existing.id },
                data: {
                    name: data.name,
                    layout: {
                        ...incomingLayout,
                        settings: {
                            ...existingLayout.settings,
                            ...incomingLayout.settings,
                            locale: {
                                ...existingLayout.settings.locale,
                                ...(incomingLayout.settings.locale || {})
                            },
                            numbering: {
                                ...existingLayout.settings.numbering,
                                ...(incomingLayout.settings.numbering || {})
                            },
                            compliance: {
                                ...existingLayout.settings.compliance,
                                ...(incomingLayout.settings.compliance || {})
                            },
                            payment: {
                                ...existingLayout.settings.payment,
                                ...(incomingLayout.settings.payment || {})
                            },
                            branding: {
                                ...existingLayout.settings.branding,
                                ...(incomingLayout.settings.branding || {})
                            }
                        },
                        versions: this.nextVersionList(existingLayout, existing.name)
                    }
                }
            });
        }

        // Create new template
        return await prisma.invoiceTemplate.create({
            data: {
                accountId,
                name: data.name,
                layout: incomingLayout
            }
        });
    }

    async updateTemplate(id: string, accountId: string, data: { name?: string, layout?: any }) {
        // Ensure belongs to account
        const existing = await prisma.invoiceTemplate.findFirst({
            where: { id, accountId }
        });

        if (!existing) throw new Error("Template not found or access denied");

        const existingLayout = this.normalizeLayout(existing.layout);
        const incomingLayout = data.layout
            ? this.normalizeLayout(data.layout)
            : existingLayout;

        const mergedLayout = {
            ...incomingLayout,
            settings: {
                ...existingLayout.settings,
                ...incomingLayout.settings,
                locale: {
                    ...existingLayout.settings.locale,
                    ...(incomingLayout.settings.locale || {})
                },
                numbering: {
                    ...existingLayout.settings.numbering,
                    ...(incomingLayout.settings.numbering || {})
                },
                compliance: {
                    ...existingLayout.settings.compliance,
                    ...(incomingLayout.settings.compliance || {})
                },
                payment: {
                    ...existingLayout.settings.payment,
                    ...(incomingLayout.settings.payment || {})
                },
                branding: {
                    ...existingLayout.settings.branding,
                    ...(incomingLayout.settings.branding || {})
                }
            },
            versions: this.nextVersionList(existingLayout, existing.name)
        };

        return await prisma.invoiceTemplate.update({
            where: { id },
            data: {
                name: data.name ?? existing.name,
                layout: mergedLayout
            }
        });
    }

    async getTemplate(id: string, accountId: string) {
        const template = await prisma.invoiceTemplate.findFirst({
            where: { id, accountId }
        });
        if (!template) return template;
        return {
            ...template,
            layout: this.normalizeLayout(template.layout)
        };
    }

    async getTemplates(accountId: string) {
        const templates = await prisma.invoiceTemplate.findMany({
            where: { accountId },
            orderBy: { createdAt: 'desc' }
        });
        return templates.map((template) => ({
            ...template,
            layout: this.normalizeLayout(template.layout)
        }));
    }

    async getTemplateVersions(id: string, accountId: string) {
        const template = await prisma.invoiceTemplate.findFirst({
            where: { id, accountId }
        });
        if (!template) throw new Error("Template not found or access denied");
        const layout = this.normalizeLayout(template.layout);
        return layout.versions;
    }

    async rollbackTemplateVersion(id: string, accountId: string, versionId: string) {
        const template = await prisma.invoiceTemplate.findFirst({
            where: { id, accountId }
        });
        if (!template) throw new Error("Template not found or access denied");

        const currentLayout = this.normalizeLayout(template.layout);
        const targetVersion = currentLayout.versions.find((version) => version.id === versionId);
        if (!targetVersion) throw new Error("Version not found");

        const rollbackLayout = this.normalizeLayout(targetVersion.layout);
        const versionsAfterRollback = this.nextVersionList(currentLayout, template.name)
            .filter((version) => version.id !== versionId);

        return await prisma.invoiceTemplate.update({
            where: { id: template.id },
            data: {
                layout: {
                    ...rollbackLayout,
                    versions: versionsAfterRollback
                }
            }
        });
    }

    async deleteTemplate(id: string, accountId: string) {
        const existing = await prisma.invoiceTemplate.findFirst({
            where: { id, accountId }
        });

        if (!existing) throw new Error("Template not found or access denied");

        return await prisma.invoiceTemplate.delete({
            where: { id }
        });
    }

    /**
     * Generates a PDF for an order based on a template.
     * Uses pdfkit to generate a professional PDF invoice.
     */
    async generateInvoicePdf(
        accountId: string,
        orderId: string,
        templateId: string,
        options: { layoutMode?: 'template' | 'operational-a4'; expectedTemplateUpdatedAt?: Date; expectedOrderUpdatedAt?: Date } = {}
    ): Promise<{ relativeUrl: string, absolutePath: string }> {
        const layoutMode = options.layoutMode || 'template';
        Logger.info('[InvoiceService] Using non-canonical server PDF renderer (PDFKit)', {
            accountId,
            orderId,
            templateId,
            layoutMode
        });

        // 1. Fetch Order Data with account scoping.
        // Allow either internal WooOrder.id (uuid) or WooCommerce wooId (numeric).
        const parsedWooId = Number(orderId);
        const order = await prisma.wooOrder.findFirst({
            where: {
                accountId,
                OR: [
                    { id: orderId },
                    ...(Number.isFinite(parsedWooId) ? [{ wooId: parsedWooId }] : [])
                ]
            },
            include: {
                account: {
                    select: { timezone: true }
                }
            }
        });

        if (!order) throw new Error("Order not found");

        // 2. Fetch Template
        const template = await prisma.invoiceTemplate.findFirst({
            where: { id: templateId, accountId }
        });

        if (!template) throw new Error("Invoice Template not found");
        if (options.expectedTemplateUpdatedAt && template.updatedAt.getTime() !== options.expectedTemplateUpdatedAt.getTime() || options.expectedOrderUpdatedAt && order.updatedAt.getTime() !== options.expectedOrderUpdatedAt.getTime()) {
            throw new InvoicePreReservationConflict(INVOICE_SOURCE_CHANGED_BEFORE_RENDER);
        }

        const normalizedLayout = this.normalizeLayout(template.layout);
        const settings = normalizedLayout.settings;

        Logger.info(`Generating PDF for Order`, { orderNumber: order.number, templateName: template.name });

        // 3. Parse raw order data for invoice details
        const rawData = order.rawData as any || {};
        const billing = rawData.billing || {};
        const shipping = rawData.shipping || {};
        const lineItems = rawData.line_items || [];

        const mergedSettings = settingsWithTimezone(mergeInvoiceSettings(settings), order.account?.timezone);
        const nextNumber = Math.max(1, Number(mergedSettings.numbering.nextNumber ?? 1001));
        if (!Number.isSafeInteger(nextNumber) || nextNumber >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid invoice sequence');
        const invoiceNumber = buildInvoiceNumber(mergedSettings);
        const issueDate = resolveWooOrderPlacedDate(order, rawData);
        const termsDays = Number(mergedSettings.compliance.paymentTermsDays ?? 14);
        const dueDate = new Date(issueDate);
        dueDate.setDate(issueDate.getDate() + Math.max(0, termsDays));

        const mergedContext = {
            ...rawData,
            order: { ...order, ...rawData },
            invoice: {
                number: invoiceNumber,
                issueDate: formatInvoiceDate(issueDate, mergedSettings),
                dueDate: formatInvoiceDate(dueDate, mergedSettings),
                paymentTermsDays: Math.max(0, termsDays)
            }
        };

        const paymentUrlTemplate = mergedSettings.payment.payNowUrl || '';
        const paymentUrl = paymentUrlTemplate
            ? resolveInvoiceTemplateString(paymentUrlTemplate, mergedContext)
            : '';

        let paymentQrBuffer: Buffer | null = null;
        if (paymentUrl && settings?.payment?.includeQrCode !== false) {
            try {
                paymentQrBuffer = await QRCode.toBuffer(paymentUrl, { type: 'png', width: 220, margin: 0 });
            } catch (error) {
                Logger.warn('[InvoiceService] Failed to generate payment QR', { error });
            }
        }

        const imageBuffers = new Map<string, Buffer>();
        const imageUrls = new Set<string>();
        for (const item of normalizedLayout.items || []) {
            if (item?.type === 'header' && typeof item.logo === 'string' && item.logo.trim()) {
                imageUrls.add(item.logo.trim());
            }
            if (item?.type === 'image' && typeof item.content === 'string' && item.content.trim()) {
                imageUrls.add(item.content.trim());
            }
        }
        if (imageUrls.size > 0) {
            await Promise.all(Array.from(imageUrls).map(async (url) => {
                const buffer = await loadPdfImageBuffer(url);
                if (buffer) imageBuffers.set(url, buffer);
            }));
        }

        const invoiceContext = {
            number: invoiceNumber,
            issueDate: formatInvoiceDate(issueDate, mergedSettings),
            dueDate: formatInvoiceDate(dueDate, mergedSettings),
            paymentTermsDays: Math.max(0, termsDays),
            paymentUrl,
            paymentQrBuffer,
            imageBuffers
        };

        const reserved = await prisma.invoiceTemplate.updateMany({
            where: { id: template.id, accountId, updatedAt: template.updatedAt },
            data: {
                updatedAt: new Date(Math.max(Date.now(), template.updatedAt.getTime() + 1)),
                layout: {
                    ...normalizedLayout,
                    settings: {
                        ...normalizedLayout.settings,
                        numbering: {
                            ...normalizedLayout.settings.numbering,
                            nextNumber: nextNumber + 1
                        }
                    }
                }
            }
        });

        if (reserved.count === 0) throw new InvoicePreReservationConflict(INVOICE_SEQUENCE_CHANGED);
        if (reserved.count !== 1) throw new Error('Unexpected invoice sequence reservation count');
        if (!/^[a-zA-Z0-9_-]{1,200}$/.test(accountId)) throw new Error('Invalid invoice account identity');
        const fileName = `invoice-${randomUUID()}.pdf`;
        const accountDir = path.join(INVOICE_DIR, accountId);
        fs.mkdirSync(accountDir, { recursive: true });
        if (fs.realpathSync(accountDir) !== path.join(fs.realpathSync(INVOICE_DIR), accountId) || fs.lstatSync(accountDir).isSymbolicLink()) throw new Error('Unsafe invoice account directory');
        const filePath = path.join(accountDir, fileName);

        await this.createPdf(filePath, order, billing, shipping, lineItems, template, normalizedLayout, invoiceContext, { layoutMode });

        Logger.info(`Invoice PDF saved`, { filePath });

        // Return relative URL and absolute path
        return {
            relativeUrl: `/uploads/invoices/${accountId}/${fileName}`,
            absolutePath: filePath
        };
    }

    /**
     * Create PDF file using PDFKit based on the saved template layout
     */
    private createPdf(
        filePath: string,
        order: any,
        billing: any,
        shipping: any,
        lineItems: any[],
        template: any,
        normalizedLayout?: InvoiceTemplateLayout,
        invoiceContext?: {
            number: string;
            issueDate: string;
            dueDate: string;
            paymentTermsDays: number;
            paymentUrl?: string;
            paymentQrBuffer?: Buffer | null;
            imageBuffers?: Map<string, Buffer>;
        },
        options: { layoutMode?: 'template' | 'operational-a4' } = {}
    ): Promise<void> {
        return new Promise((resolve, reject) => {
            const doc = new PDFDocument({ margin: 0, size: 'A4' });
            const stream = fs.createWriteStream(filePath);

            doc.on('error', reject);
            doc.pipe(stream);
            const { regular: regularFont, bold: boldFont } = ensureInvoiceFonts(doc);

            // Parse template layout
            let layoutData: any = normalizedLayout || template.layout;
            Logger.info('Template layout raw type', { type: typeof layoutData, hasLayout: !!layoutData });

            if (typeof layoutData === 'string') {
                try {
                    // Guard: pathologically large template strings can OOM during parse
                    if (layoutData.length > 10 * 1024 * 1024) {
                        Logger.warn('[InvoiceService] Layout data string exceeds safe size, skipping parse', {
                            sizeMB: (layoutData.length / 1024 / 1024).toFixed(2)
                        });
                    } else {
                        layoutData = JSON.parse(layoutData);
                        Logger.info('Parsed layout from string');
                    }
                } catch (e) {
                    Logger.error('Failed to parse template layout', { error: e });
                }
            }

            const grid = layoutData?.grid || [];
            const items = layoutData?.items || [];
            const settings = settingsWithTimezone(
                mergeInvoiceSettings(layoutData?.settings || DEFAULT_INVOICE_TEMPLATE_SETTINGS),
                order.account?.timezone
            );
            const localeSettings = settings.locale;
            const complianceSettings = settings.compliance;
            const brandingSettings = settings.branding;

            Logger.info('Template layout extracted', {
                gridCount: grid.length,
                itemsCount: items.length,
                itemTypes: items.map((i: any) => i.type)
            });

            // Helpers — use Intl.NumberFormat with order currency for consistency with HTML preview
            const orderCurrency = (order.rawData as any)?.currency || localeSettings.currency || 'AUD';
            const formatCurrency = (val: any) => {
                return formatInvoiceCurrency(parseFloat(val || 0), settings, orderCurrency);
            };
            const formatDate = (d: Date) => formatInvoiceDate(d, settings);

            const rawData = order.rawData as any || {};
            const pricesIncludeTax = shouldDisplayInvoicePricesIncludingTax(rawData);

            // Page + grid metrics (aligned with designer canvas/react-grid-layout spacing)
            const pageWidth = doc.page.width;
            const marginLeft = 0;
            const marginTop = 0;
            const pageHeight = doc.page.height;
            const printableMarginX = 48;
            const printableWidth = pageWidth - (printableMarginX * 2);
            const DESIGN_WIDTH_PX = 794;
            const GRID_COLS = 12;
            const GRID_ROW_HEIGHT_PX = 30;
            const GRID_MARGIN_X_PX = 16;
            const GRID_MARGIN_Y_PX = 8;

            const pxToPt = pageWidth / DESIGN_WIDTH_PX;
            const colWidthPx = (DESIGN_WIDTH_PX - ((GRID_COLS - 1) * GRID_MARGIN_X_PX)) / GRID_COLS;
            const rowSpanPx = GRID_ROW_HEIGHT_PX + GRID_MARGIN_Y_PX;
            const usablePageHeight = pageHeight;

            const normalizeGridItem = (entry: any, itemType?: string) => {
                let x = Math.max(0, Math.min(GRID_COLS - 1, Number(entry?.x || 0)));
                let w = Math.max(1, Math.min(GRID_COLS, Number(entry?.w || 1)));
                if (x + w > GRID_COLS) w = GRID_COLS - x;

                // Match the client vector renderer behavior: nearly full-width tables snap to full width.
                if (itemType === 'order_table') {
                    x = 0;
                    w = GRID_COLS;
                }

                if (itemType === 'header') {
                    x = 0;
                    w = Math.max(w, 6);
                }

                if (itemType === 'order_details') {
                    x = 6;
                    w = 6;
                }

                if (itemType === 'customer_details') {
                    x = 0;
                    w = 6;
                }

                return {
                    ...entry,
                    x,
                    y: Math.max(0, Number(entry?.y || 0)),
                    w,
                    h: Math.max(1, Number(entry?.h || 1)),
                };
            };

            const toItemBounds = (entry: any) => {
                const xPx = entry.x * (colWidthPx + GRID_MARGIN_X_PX);
                const yPx = entry.y * rowSpanPx;
                const wPx = (entry.w * colWidthPx) + (Math.max(0, entry.w - 1) * GRID_MARGIN_X_PX);
                const hPx = (entry.h * GRID_ROW_HEIGHT_PX) + (Math.max(0, entry.h - 1) * GRID_MARGIN_Y_PX);
                return {
                    xPx,
                    yPx,
                    wPx,
                    hPx,
                    x: marginLeft + (xPx * pxToPt),
                    y: marginTop + (yPx * pxToPt),
                    w: Math.max(20, wPx * pxToPt),
                    h: Math.max(18, hPx * pxToPt),
                };
            };

            // Sort grid items by Y position
            const sortedGrid = [...grid].sort((a: any, b: any) => (a.y - b.y) || (a.x - b.x));

            // Find item config by ID
            const getItemConfig = (id: string) => items.find((i: any) => i.id === id);

            const normalizedEntries = sortedGrid
                .map((gridItem: any) => {
                    const itemConfig = getItemConfig(gridItem.i);
                    if (!itemConfig) return null;
                    return {
                        itemConfig,
                        normalizedGridItem: normalizeGridItem(gridItem, itemConfig.type),
                    };
                })
                .filter((entry: any) => !!entry);

            const contentBoundsPx = normalizedEntries.reduce((acc: any, entry: any) => {
                const bounds = toItemBounds(entry.normalizedGridItem);
                const minX = Math.min(acc.minX, bounds.xPx);
                const maxX = Math.max(acc.maxX, bounds.xPx + bounds.wPx);
                return { minX, maxX };
            }, { minX: Number.POSITIVE_INFINITY, maxX: 0 });

            const primaryTopTypes = new Set(['header', 'customer_details', 'order_details']);
            const primaryTopBottomPx = normalizedEntries.reduce((max: number, entry: any) => {
                if (!primaryTopTypes.has(String(entry?.itemConfig?.type || ''))) return max;
                const bounds = toItemBounds(entry.normalizedGridItem);
                return Math.max(max, bounds.yPx + bounds.hPx);
            }, 0);

            const contentWidthPx = Number.isFinite(contentBoundsPx.minX)
                ? Math.max(1, contentBoundsPx.maxX - contentBoundsPx.minX)
                : DESIGN_WIDTH_PX;
            const fitScaleX = Math.max(1, Math.min(2.5, DESIGN_WIDTH_PX / contentWidthPx));
            const contentOffsetPx = Number.isFinite(contentBoundsPx.minX) ? contentBoundsPx.minX : 0;

            let currentPageIndex = 0;
            const pageFlowOffset = new Map<number, number>();
            const ensurePage = (targetIndex: number) => {
                while (currentPageIndex < targetIndex) {
                    doc.addPage();
                    currentPageIndex += 1;
                }
            };

            // Render a single block
            const renderBlock = (itemConfig: any, x: number, width: number, startY: number, height = 60): number => {
                if (!itemConfig) return 0;

                let blockHeight = 0;
                const type = itemConfig.type;

                switch (type) {
                    case 'header': {
                        // Header with logo and business details
                        const logoWidth = Math.min(120, Math.max(80, width * 0.35));
                        const detailsWidth = Math.max(90, Math.min(220, width - logoWidth - 10));
                        const detailsX = x + width - detailsWidth;
                        const availableHeight = Math.max(30, height - 4);

                        const businessText = String(itemConfig.businessDetails || '').trim();
                        const hasTaxId = Boolean(complianceSettings?.taxIdValue);
                        const taxLabel = complianceSettings?.taxIdLabel || 'Tax ID';
                        const taxText = `${taxLabel}: ${complianceSettings?.taxIdValue || ''}`;

                        let businessFontSize = 10;
                        let taxFontSize = 9;

                        for (let font = 11; font >= 8; font -= 1) {
                            const nextTaxFont = Math.max(8, font - 1);
                            let requiredHeight = 0;

                            if (businessText) {
                                doc.font(regularFont).fontSize(font);
                                requiredHeight += doc.heightOfString(businessText, { width: detailsWidth, align: 'right' });
                            }

                            if (hasTaxId) {
                                if (requiredHeight > 0) requiredHeight += 4;
                                doc.font(boldFont).fontSize(nextTaxFont);
                                requiredHeight += doc.heightOfString(taxText, { width: detailsWidth, align: 'right' });
                            }

                            if (requiredHeight <= availableHeight) {
                                businessFontSize = font;
                                taxFontSize = nextTaxFont;
                                break;
                            }
                        }

                        let detailsY = startY;
                        if (businessText) {
                            doc.font(regularFont).fontSize(businessFontSize);
                            doc.text(businessText, detailsX, detailsY, { width: detailsWidth, align: 'right' });
                            detailsY += doc.heightOfString(businessText, { width: detailsWidth, align: 'right' });
                        }

                        if (hasTaxId) {
                            if (detailsY > startY) detailsY += 4;
                            doc.font(boldFont).fontSize(taxFontSize);
                            doc.text(taxText, detailsX, detailsY, { width: detailsWidth, align: 'right' });
                            detailsY += doc.heightOfString(taxText, { width: detailsWidth, align: 'right' });
                        }

                        blockHeight = Math.max(blockHeight, detailsY - startY);

                        if (itemConfig.logo) {
                            try {
                                const logoUrl = String(itemConfig.logo).trim();
                                const logoSource: Buffer | string | null = invoiceContext?.imageBuffers?.get(logoUrl)
                                    || resolveInvoiceUploadAssetPath(logoUrl);
                                if (logoSource) {
                                    const logoHeight = Math.max(40, Math.min(60, availableHeight));
                                    doc.image(logoSource, x, startY, { fit: [logoWidth, logoHeight] });
                                } else {
                                    Logger.warn('Logo file not found on disk', { logoUrl });
                                }
                            } catch (e) {
                                Logger.warn('Failed to render logo in PDF', { error: e });
                            }
                        }
                        blockHeight = Math.max(blockHeight, Math.min(60, availableHeight));
                        doc.font(regularFont).fontSize(10);
                        break;
                    }

                    case 'customer_details': {
                        const shippingAddress = shipping || {};
                        const showShippingAddress = hasAddressFields(shippingAddress) && isAddressDifferent(billing || {}, shippingAddress);
                        const safeWidth = Number.isFinite(width) ? width : 260;
                        const safeX = Number.isFinite(x) ? x : 40;
                        const safeStartY = Number.isFinite(startY) ? startY : 80;

                        const headingFontSize = showShippingAddress ? 7 : 8;
                        const bodyFontSize = showShippingAddress ? 8 : 9;
                        const lineStep = showShippingAddress ? 10 : 12;

                        const renderAddressBlock = (
                            heading: string,
                            address: Record<string, unknown>,
                            columnX: number,
                            includeContact: boolean
                        ) => {
                            doc.font(boldFont).fontSize(headingFontSize).fillColor('black');
                            doc.text(heading, columnX, safeStartY);

                            let y = safeStartY + 12;
                            doc.font(regularFont).fontSize(bodyFontSize).fillColor('black');
                            const textWidth = showShippingAddress
                                ? Math.max(92, (safeWidth - 14) / 2)
                                : Math.max(120, safeWidth);

                            const writeLine = (text: string, bold = false) => {
                                if (bold) {
                                    doc.font(boldFont).fillColor('black');
                                } else {
                                    doc.font(regularFont).fillColor('black');
                                }
                                const safeText = normalizePdfText(text);
                                drawTextWithEmojiSupport(doc, safeText, columnX, y, { width: textWidth }, bold ? boldFont : regularFont);
                                const usedHeight = Math.max(lineStep, doc.heightOfString(safeText, { width: textWidth }));
                                y += usedHeight + 1;
                            };

                            if (address.first_name || address.last_name) {
                                writeLine(`${address.first_name || ''} ${address.last_name || ''}`.trim(), true);
                            }
                            if (address.company) {
                                writeLine(String(address.company));
                            }
                            if (address.address_1) {
                                writeLine(String(address.address_1));
                            }
                            if (address.address_2) {
                                writeLine(String(address.address_2));
                            }
                            if (address.city || address.state || address.postcode) {
                                writeLine(`${address.city || ''}${address.city && address.state ? ', ' : ''}${address.state || ''} ${address.postcode || ''}`.trim());
                            }
                            if (address.country) {
                                writeLine(String(address.country));
                            }
                            if (includeContact && address.email) {
                                writeLine(String(address.email));
                            }
                            if (includeContact && address.phone) {
                                writeLine(String(address.phone));
                            }

                            return y;
                        };

                        if (showShippingAddress) {
                            const gap = 14;
                            const colWidth = Math.max(92, (safeWidth - gap) / 2);
                            const rightColX = safeX + colWidth + gap;

                            const billEndY = renderAddressBlock('BILL TO', billing || {}, safeX, true);
                            const shipEndY = renderAddressBlock('SHIP TO', shippingAddress, rightColX, false);
                            blockHeight = Math.max(billEndY, shipEndY) - safeStartY + 8;
                        } else {
                            const billEndY = renderAddressBlock('BILL TO', billing || {}, safeX, true);
                            blockHeight = billEndY - safeStartY + 8;
                        }

                        doc.fillColor('black').font(regularFont).fontSize(10);
                        break;
                    }

                    case 'order_details': {
                        doc.fontSize(9);
                        const rawData = order.rawData as any || {};
                        const shippingMethod =
                            rawData.shipping_lines?.[0]?.method_title
                            || rawData.shipping_lines?.[0]?.methodTitle
                            || rawData.shipping_method
                            || rawData.shipping_method_title
                            || order.shippingMethod
                            || 'N/A';
                        const paymentMethod = rawData.payment_method_title || order.paymentMethod || 'N/A';
                        const giftWrapMeta = getOrderGiftWrappingMeta(rawData);
                        const orderDate = formatDate(resolveWooOrderPlacedDate(order, rawData));

                        const detailsData: Array<{ label: string; value: string; highlight: boolean }> = [
                            { label: 'Order Number:', value: normalizePdfText(order.number), highlight: false },
                            { label: 'Order Date:', value: normalizePdfText(orderDate), highlight: false },
                            { label: 'Payment Method:', value: normalizePdfText(paymentMethod), highlight: false },
                            { label: 'Shipping Method:', value: normalizePdfText(shippingMethod), highlight: false },
                        ];
                        if (giftWrapMeta) {
                            detailsData.push({
                                label: `${giftWrapMeta.label}:`,
                                value: giftWrapMeta.value,
                                highlight: true,
                            });
                        }

                        let detY = startY;
                        const detailLabelWidth = Math.min(140, Math.max(88, width * 0.42));
                        const detailValueWidth = Math.max(140, width - detailLabelWidth - 6);
                        const detailLineGap = 3;
                        detailsData.forEach((detail) => {
                            const safeValue = normalizePdfText(detail.value ?? 'N/A');

                            doc.font(regularFont).fontSize(9);
                            const labelHeight = doc.heightOfString(detail.label, { width: detailLabelWidth });

                            doc.font(boldFont).fontSize(9);
                            const valueHeight = doc.heightOfString(safeValue, { width: detailValueWidth });
                            const rowHeight = Math.max(labelHeight, valueHeight);

                            if (detail.highlight) {
                                doc.save();
                                doc.rect(x - 2, detY - 1, width + 4, rowHeight + 2).fill('#fef08a');
                                doc.restore();
                            }

                            doc.font(regularFont).fillColor('black').fontSize(9).text(detail.label, x, detY, { width: detailLabelWidth });
                            doc.fillColor('black').fontSize(9);
                            drawTextWithEmojiSupport(doc, safeValue, x + detailLabelWidth + 6, detY, { width: detailValueWidth }, boldFont);

                            detY += rowHeight + detailLineGap;
                        });
                        doc.fillColor('black').font(regularFont).fontSize(10);
                        blockHeight = detY - startY + 10;
                        break;
                    }

                    case 'order_table': {
                        // Respect saved grid width/position so generated output follows designer layout.
                        doc.fontSize(9).font(boldFont);
                        const tableFooterSafetyBuffer = 18;
                        const tableX = x;
                        const fullTableWidth = width;
                        const minimumTableWidth = 220;
                        const safeTableWidth = Math.max(minimumTableWidth, fullTableWidth);
                        const qtyWidth = Math.max(32, Math.round(safeTableWidth * 0.12));
                        const priceWidth = Math.max(52, Math.round(safeTableWidth * 0.19));
                        const totalWidth = Math.max(52, Math.round(safeTableWidth * 0.19));
                        const descWidth = Math.max(84, safeTableWidth - qtyWidth - priceWidth - totalWidth);

                        doc.fillColor('black').text('Description', tableX, startY);
                        doc.text('Qty', tableX + descWidth, startY, { width: qtyWidth, align: 'center' });
                        doc.text('Unit Price', tableX + descWidth + qtyWidth, startY, { width: priceWidth, align: 'right' });
                        doc.text('Total', tableX + descWidth + qtyWidth + priceWidth, startY, { width: totalWidth, align: 'right' });

                        doc.moveTo(tableX, startY + 12).lineTo(tableX + safeTableWidth, startY + 12).strokeColor('#cbd5e1').lineWidth(1).stroke();
                        doc.strokeColor('black').lineWidth(1);

                        let tableY = startY + 18;
                        doc.font(regularFont).fontSize(9);

                        const renderTableHeader = () => {
                            doc.fontSize(9).font(boldFont);
                            doc.fillColor('black').text('Description', tableX, tableY);
                            doc.text('Qty', tableX + descWidth, tableY, { width: qtyWidth, align: 'center' });
                            doc.text('Unit Price', tableX + descWidth + qtyWidth, tableY, { width: priceWidth, align: 'right' });
                            doc.text('Total', tableX + descWidth + qtyWidth + priceWidth, tableY, { width: totalWidth, align: 'right' });
                            doc.moveTo(tableX, tableY + 12).lineTo(tableX + safeTableWidth, tableY + 12).strokeColor('#cbd5e1').lineWidth(1).stroke();
                            doc.strokeColor('black').lineWidth(1);
                            tableY += 18;
                            doc.font(regularFont).fontSize(9).fillColor('black');
                        };

                        const moveTableToNextPage = () => {
                            doc.addPage();
                            currentPageIndex += 1;
                            tableY = marginTop;
                            renderTableHeader();
                        };

                        // For line-item tables, consume the full printable page height.
                        // Footer placement is handled by layout flow after table growth.
                        const getSafeContentLimitY = () => (marginTop + pageHeight) - tableFooterSafetyBuffer;

                        const ensureSpaceForHeight = (requiredHeight: number) => {
                            let contentLimitY = getSafeContentLimitY();
                            if ((tableY + requiredHeight) > contentLimitY) {
                                moveTableToNextPage();
                                contentLimitY = getSafeContentLimitY();
                            }
                            return contentLimitY;
                        };

                        lineItems.forEach((item: any) => {
                            const itemName = normalizePdfText(item.name || 'Product');
                            const qty = item.quantity || 1;
                            const unitPrice = getInvoiceLineDisplayUnitPrice(item, pricesIncludeTax);
                            const lineTotal = getInvoiceLineDisplayTotal(item, pricesIncludeTax);
                            const itemMeta = getInvoiceItemMeta(item)
                                .filter((meta) => {
                                    const value = String(meta?.value || '').trim();
                                    return value.length > 0;
                                })
                                .slice(0, 12);
                            const formatMetaValue = (value: string) => value.replace(/\s+/g, ' ').trim();

                            const titleHeight = Math.max(12, doc.heightOfString(itemName, { width: descWidth - 10 }));
                            const metaLineHeights = itemMeta.map((meta) => {
                                const metaText = normalizePdfText(`${meta.label}: ${formatMetaValue(String(meta.value || ''))}`);
                                return Math.max(
                                    10,
                                    doc.heightOfString(metaText, {
                                        width: descWidth - 20,
                                        lineGap: 0
                                    })
                                );
                            });
                            const metaHeight = metaLineHeights.reduce((acc, h) => acc + h, 0);
                            const metaSpacingHeight = itemMeta.length > 0 ? 2 : 0;
                            const rowBottomSpacing = 8;
                            const requiredRowHeight = titleHeight + metaSpacingHeight + metaHeight + rowBottomSpacing;
                            ensureSpaceForHeight(requiredRowHeight);

                            drawTextWithEmojiSupport(doc, itemName, tableX, tableY, { width: descWidth - 10 }, regularFont);
                            doc.text(String(qty), tableX + descWidth, tableY, { width: qtyWidth, align: 'center' });
                            doc.text(formatCurrency(unitPrice), tableX + descWidth + qtyWidth, tableY, { width: priceWidth, align: 'right' });
                            doc.text(formatCurrency(lineTotal), tableX + descWidth + qtyWidth + priceWidth, tableY, { width: totalWidth, align: 'right' });

                            const consumedTitleHeight = Math.max(12, titleHeight);
                            tableY += consumedTitleHeight;

                            if (itemMeta.length > 0) {
                                tableY += 2;
                                doc.fontSize(8).fillColor('black');
                                itemMeta.forEach((meta, metaIdx) => {
                                    const metaText = normalizePdfText(`${meta.label}: ${formatMetaValue(String(meta.value || ''))}`);
                                    const metaLineHeight = metaLineHeights[metaIdx] || 10;
                                    ensureSpaceForHeight(metaLineHeight + rowBottomSpacing);
                                    drawTextWithEmojiSupport(doc, metaText, tableX + 10, tableY, { width: descWidth - 20 }, regularFont);
                                    tableY += metaLineHeight;
                                });
                                doc.fillColor('black').fontSize(9);
                            }

                            tableY += 8;
                            doc.moveTo(tableX, tableY - 3).lineTo(tableX + safeTableWidth, tableY - 3).strokeColor('#f1f5f9').lineWidth(0.7).stroke();
                            doc.strokeColor('black').lineWidth(1);
                        });

                        // Totals integrated into table — use rawData for consistency
                        const rawOrderData = order.rawData as any || {};
                        const estimatedTotalsHeight = 90;
                        ensureSpaceForHeight(estimatedTotalsHeight);
                        doc.moveTo(tableX, tableY).lineTo(tableX + safeTableWidth, tableY).strokeColor('#cbd5e1').lineWidth(1).stroke();
                        doc.strokeColor('black').lineWidth(1);
                        tableY += 10;

                        const taxVal = parseFloat(rawOrderData.total_tax ?? order.taxTotal ?? 0);
                        const shipVal = parseFloat(rawOrderData.shipping_total ?? order.shippingTotal ?? 0);
                        const totalVal = parseFloat(rawOrderData.total ?? order.total ?? 0);
                        const subtotal = totalVal - taxVal - shipVal;
                        const totalsX = tableX + safeTableWidth - 170;

                        doc.font(regularFont).fontSize(9).fillColor('black');
                        doc.text('Subtotal', totalsX, tableY);
                        doc.fillColor('black').text(formatCurrency(subtotal), totalsX + 80, tableY, { width: 70, align: 'right' });
                        tableY += 14;

                        if (shipVal > 0) {
                            doc.fillColor('black').text('Shipping', totalsX, tableY);
                            doc.fillColor('black').text(formatCurrency(shipVal), totalsX + 80, tableY, { width: 70, align: 'right' });
                            tableY += 14;
                        }

                        const discountVal = parseFloat(rawOrderData.discount_total ?? 0);
                        if (discountVal > 0) {
                            doc.fillColor('black');
                            doc.text('Discount', totalsX, tableY);
                            doc.text(`-${formatCurrency(discountVal)}`, totalsX + 80, tableY, { width: 70, align: 'right' });
                            tableY += 14;
                            doc.fillColor('black');
                        }

                        doc.fillColor('black').text('Tax', totalsX, tableY);
                        doc.fillColor('black').text(formatCurrency(taxVal), totalsX + 80, tableY, { width: 70, align: 'right' });
                        tableY += 16;

                        doc.moveTo(totalsX, tableY - 3).lineTo(totalsX + 150, tableY - 3).strokeColor('#cbd5e1').lineWidth(1).stroke();
                        doc.strokeColor('black').lineWidth(1);

                        doc.font(boldFont).fontSize(11).fillColor('black');
                        doc.text('Total', totalsX, tableY);
                        doc.text(formatCurrency(totalVal), totalsX + 80, tableY, { width: 70, align: 'right' });
                        doc.fillColor('black');
                        tableY += 20;

                        blockHeight = tableY - startY;
                        break;
                    }

                    case 'totals': {
                        // Standalone totals block — use rawData for consistency
                        const rawTotals = order.rawData as any || {};
                        const totTax = parseFloat(rawTotals.total_tax ?? order.taxTotal ?? 0);
                        const totShip = parseFloat(rawTotals.shipping_total ?? order.shippingTotal ?? 0);
                        const totTotal = parseFloat(rawTotals.total ?? order.total ?? 0);
                        const subtotalVal = totTotal - totTax - totShip;

                        doc.fontSize(9).font(regularFont);

                        let totY = startY;
                        doc.text('Subtotal:', x, totY);
                        doc.text(formatCurrency(subtotalVal), x + 80, totY, { width: 70, align: 'right' });
                        totY += 14;

                        if (totShip > 0) {
                            doc.text('Shipping:', x, totY);
                            doc.text(formatCurrency(totShip), x + 80, totY, { width: 70, align: 'right' });
                            totY += 14;
                        }

                        const totDiscount = parseFloat(rawTotals.discount_total ?? 0);
                        if (totDiscount > 0) {
                            doc.fillColor('#059669');
                            doc.text('Discount:', x, totY);
                            doc.text(`-${formatCurrency(totDiscount)}`, x + 80, totY, { width: 70, align: 'right' });
                            totY += 14;
                            doc.fillColor('black');
                        }

                        doc.text('Tax:', x, totY);
                        doc.text(formatCurrency(totTax), x + 80, totY, { width: 70, align: 'right' });
                        totY += 16;

                        doc.font(boldFont).fontSize(11);
                        doc.text('Total:', x, totY);
                        doc.text(formatCurrency(totTotal), x + 80, totY, { width: 70, align: 'right' });

                        blockHeight = totY - startY + 20;
                        break;
                    }

                    case 'payment_block': {
                        doc.fontSize(10).font(boldFont);
                        doc.text('Payment', x, startY, { width });
                        let payY = startY + 16;

                        const paymentUrl = itemConfig.content
                            ? resolveInvoiceTemplateString(itemConfig.content, {
                                ...rawData,
                                order: { ...order, ...rawData },
                                invoice: invoiceContext || {}
                            })
                            : (invoiceContext?.paymentUrl || '');
                        if (paymentUrl) {
                            doc.fontSize(9).font(regularFont).fillColor(brandingSettings.primaryColor || '#4f46e5');
                            doc.text('Scan to pay', x, payY, { width });
                            doc.fillColor('black');
                            payY += 16;
                        }

                        if (invoiceContext?.paymentQrBuffer) {
                            try {
                                doc.image(invoiceContext.paymentQrBuffer, x, payY, { fit: [90, 90] });
                                payY += 96;
                            } catch (error) {
                                Logger.warn('Failed to render payment QR', { error });
                            }
                        }

                        blockHeight = Math.max(24, payY - startY);
                        break;
                    }

                    case 'text': {
                        let textContent = itemConfig.content || '';
                        const mergedContext = {
                            ...rawData,
                            order: { ...order, ...rawData },
                            invoice: invoiceContext || {}
                        };
                        textContent = normalizePdfText(resolveInvoiceTemplateString(textContent, mergedContext));

                        const style = itemConfig.style || {};
                        doc.fontSize(parseInt(style.fontSize) || 10);
                        if (style.fontWeight === 'bold') doc.font(boldFont);
                        else doc.font(regularFont);

                        drawTextWithEmojiSupport(doc, textContent, x, startY, { width, align: style.textAlign || 'left' }, style.fontWeight === 'bold' ? boldFont : regularFont);
                        blockHeight = doc.heightOfString(textContent, { width }) + 10;
                        break;
                    }

                    case 'image': {
                        // Standalone image block
                        if (itemConfig.content) {
                            try {
                                const imgUrl = String(itemConfig.content).trim();
                                const imgSource: Buffer | string | null = invoiceContext?.imageBuffers?.get(imgUrl)
                                    || resolveInvoiceUploadAssetPath(imgUrl);
                                if (imgSource) {
                                    doc.image(imgSource, x, startY, { fit: [width, 150] });
                                    blockHeight = 150;
                                } else {
                                    Logger.warn('Image file not found on disk', { imgUrl });
                                    blockHeight = 20;
                                }
                            } catch (e) {
                                Logger.warn('Failed to render image in PDF', { error: e });
                                blockHeight = 20;
                            }
                        } else {
                            blockHeight = 20;
                        }
                        break;
                    }

                    case 'footer': {
                        doc.fontSize(9).font(regularFont);
                        const footerParts = [itemConfig.content || 'Thank you for your business!'];
                        if (complianceSettings?.legalFooter) {
                            footerParts.push(String(complianceSettings.legalFooter));
                        }
                        const footerText = normalizePdfText(footerParts.join('\n'));
                        drawTextWithEmojiSupport(doc, footerText, x, startY, { width, align: 'center' }, regularFont);
                        blockHeight = doc.heightOfString(footerText, { width }) + 10;
                        break;
                    }

                    case 'row': {
                        // Row container - render children horizontally
                        const children = itemConfig.children || [];
                        if (children.length > 0) {
                            const childWidth = width / children.length;
                            let maxChildHeight = 0;

                            children.forEach((childId: string, idx: number) => {
                                const childConfig = getItemConfig(childId);
                                if (childConfig) {
                                    const childHeight = renderBlock(childConfig, x + (idx * childWidth), childWidth - 10, startY, height);
                                    maxChildHeight = Math.max(maxChildHeight, childHeight);
                                }
                            });

                            blockHeight = maxChildHeight;
                        }
                        break;
                    }

                    default:
                        blockHeight = 20;
                }

                return blockHeight;
            };

            const activeItemIds = new Set<string>();
            for (const entry of grid) {
                if (typeof entry?.i !== 'string') continue;
                activeItemIds.add(entry.i);
                const cfg = getItemConfig(entry.i);
                if (cfg?.type === 'row' && Array.isArray(cfg.children)) {
                    for (const childId of cfg.children) {
                        if (typeof childId === 'string') activeItemIds.add(childId);
                    }
                }
            }
            const activeItems = activeItemIds.size > 0
                ? items.filter((item: any) => activeItemIds.has(item.id))
                : items;
            const getItemByType = (type: string) =>
                activeItems.find((item: any) => item.type === type)
                || items.find((item: any) => item.type === type);
            const rawHeaderConfig =
                activeItems.find((item: any) => item.type === 'header' && item.logo)
                || activeItems.find((item: any) => item.type === 'header')
                || items.find((item: any) => item.type === 'header' && item.logo)
                || items.find((item: any) => item.type === 'header');
            const imageLogoConfig =
                activeItems.find((item: any) => item.type === 'image' && typeof item.content === 'string' && item.content.trim())
                || items.find((item: any) => item.type === 'image' && typeof item.content === 'string' && item.content.trim());
            const headerConfig = rawHeaderConfig
                ? (!rawHeaderConfig.logo && imageLogoConfig?.content
                    ? { ...rawHeaderConfig, logo: imageLogoConfig.content }
                    : rawHeaderConfig)
                : (imageLogoConfig?.content
                    ? { type: 'header', logo: imageLogoConfig.content, businessDetails: '' }
                    : undefined);
            const customerDetailsConfig = getItemByType('customer_details');
            const orderDetailsConfig = getItemByType('order_details');
            const orderTableConfig = getItemByType('order_table');
            const footerConfig = getItemByType('footer');

            if (options.layoutMode === 'operational-a4' && (headerConfig || customerDetailsConfig || orderDetailsConfig || orderTableConfig)) {
                Logger.debug('[InvoiceService] Rendering operational A4 invoice layout', {
                    accountId: order.accountId,
                    orderId: order.id,
                    pageWidth,
                    pageHeight,
                    printableMarginX,
                    printableWidth,
                });

                const topY = 32;
                const sectionGap = 24;
                const columnGap = 24;
                const halfWidth = Math.floor((printableWidth - columnGap) / 2);

                const headerHeight = headerConfig
                    ? renderBlock(headerConfig, printableMarginX, printableWidth, topY, 104)
                    : 0;

                const detailsY = topY + Math.max(104, headerHeight) + 20;
                const customerHeight = customerDetailsConfig
                    ? renderBlock(customerDetailsConfig, printableMarginX, halfWidth, detailsY, 140)
                    : 0;
                const orderDetailsHeight = orderDetailsConfig
                    ? renderBlock(orderDetailsConfig, printableMarginX + halfWidth + columnGap, halfWidth, detailsY, 160)
                    : 0;

                const tableY = detailsY + Math.max(customerHeight, orderDetailsHeight, 120) + sectionGap;
                const tableHeight = orderTableConfig
                    ? renderBlock(orderTableConfig, printableMarginX, printableWidth, tableY, pageHeight - tableY - 90)
                    : 0;

                if (footerConfig) {
                    const footerY = Math.max(pageHeight - 90, tableY + Math.max(0, tableHeight) + 24);
                    if (footerY > pageHeight - 50) {
                        doc.addPage();
                        currentPageIndex += 1;
                        renderBlock(footerConfig, printableMarginX, printableWidth, pageHeight - 90, 70);
                    } else {
                        renderBlock(footerConfig, printableMarginX, printableWidth, footerY, 70);
                    }
                }
            } else {
                // Render each grid item using designer coordinates for non-standard templates.
                normalizedEntries.forEach((entry: any) => {
                const itemConfig = entry.itemConfig;
                const normalizedGridItem = entry.normalizedGridItem;
                const bounds = toItemBounds(normalizedGridItem);
                const normalizedY = Math.max(0, bounds.y - marginTop);
                const pageIndex = Math.floor(normalizedY / usablePageHeight);
                const localY = normalizedY - (pageIndex * usablePageHeight);
                ensurePage(pageIndex);

                const scaledXPt = ((bounds.xPx - contentOffsetPx) * pxToPt * fitScaleX) + marginLeft;
                const scaledWPt = bounds.wPx * pxToPt * fitScaleX;
                const rawItemX = scaledXPt;
                const maxPageX = marginLeft + pageWidth;
                let itemX = Math.max(marginLeft, Math.min(rawItemX, maxPageX - 20));
                const maxWidthAvailable = Math.max(20, maxPageX - itemX);
                let itemWidth = Math.max(20, Math.min(scaledWPt, maxWidthAvailable));
                const flowOffset = pageFlowOffset.get(pageIndex) || 0;
                let itemY = marginTop + localY + flowOffset;

                if (itemConfig.type === 'header') {
                    itemX = printableMarginX;
                    itemWidth = printableWidth;
                } else if (itemConfig.type === 'customer_details') {
                    itemX = printableMarginX;
                    itemWidth = Math.floor((printableWidth - 24) / 2);
                } else if (itemConfig.type === 'order_details') {
                    itemX = printableMarginX + Math.ceil((printableWidth + 24) / 2);
                    itemWidth = Math.floor((printableWidth - 24) / 2);
                } else if (itemConfig.type === 'order_table') {
                    itemX = printableMarginX;
                    itemWidth = printableWidth;
                } else if (itemConfig.type === 'footer') {
                    itemX = printableMarginX;
                    itemWidth = printableWidth;
                }

                if (itemConfig.type === 'order_table' && pageIndex === 0 && primaryTopBottomPx > 0) {
                    const anchoredTableStartY = marginTop + (primaryTopBottomPx * pxToPt) + 12;
                    itemY = anchoredTableStartY;
                }

                if (itemConfig.type === 'header' && itemY < 32) {
                    itemY = 32;
                }
                const itemHeight = bounds.h;
                const renderedHeight = renderBlock(itemConfig, itemX, itemWidth, itemY, itemHeight);

                const overflow = Math.max(0, renderedHeight - itemHeight);
                if (overflow > 0) {
                    pageFlowOffset.set(pageIndex, flowOffset + overflow + 4);
                }
                });
            }

            // Register handlers before ending doc to avoid race condition
            stream.on('finish', resolve);
            stream.on('error', reject);

            doc.end();
        });
    }
}
