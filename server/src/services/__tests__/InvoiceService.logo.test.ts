import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../utils/prisma', () => ({ prisma: {} }));

import { resolveInvoiceUploadAssetPath } from '../InvoiceService';

describe('resolveInvoiceUploadAssetPath', () => {
    let tempRoot: string;
    let publicDir: string;

    beforeEach(() => {
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'overseek-invoice-logo-'));
        publicDir = path.join(tempRoot, 'public');
        fs.mkdirSync(path.join(publicDir, 'invoices'), { recursive: true });
        fs.mkdirSync(path.join(tempRoot, 'invoices'), { recursive: true });
        vi.stubEnv('UPLOADS_DIR', tempRoot);
        vi.stubEnv('PUBLIC_UPLOADS_DIR', publicDir);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        fs.rmSync(tempRoot, { recursive: true, force: true });
    });

    it('resolves new logos from public uploads dir and legacy logos from private uploads dir', () => {
        const publicLogo = path.join(publicDir, 'invoices', 'acc-uuid-new.png');
        const legacyLogo = path.join(tempRoot, 'invoices', 'acc-uuid-old.webp');
        fs.writeFileSync(publicLogo, 'png');
        fs.writeFileSync(legacyLogo, 'webp');

        expect(resolveInvoiceUploadAssetPath('/uploads/invoices/acc-uuid-new.png')).toBe(publicLogo);
        expect(resolveInvoiceUploadAssetPath('/uploads/invoices/acc-uuid-old.webp')).toBe(legacyLogo);
        expect(resolveInvoiceUploadAssetPath('https://app.example.com/uploads/invoices/acc-uuid-new.png?v=2')).toBe(publicLogo);
    });

    it('rejects traversal paths and missing files', () => {
        expect(resolveInvoiceUploadAssetPath('/uploads/invoices/../../etc/passwd')).toBeNull();
        expect(resolveInvoiceUploadAssetPath('/uploads/invoices/missing.png')).toBeNull();
        expect(resolveInvoiceUploadAssetPath('')).toBeNull();
    });
});
