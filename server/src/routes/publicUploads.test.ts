import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ realpath: vi.fn(), open: vi.fn() }));
vi.mock('fs/promises', () => m);
vi.mock('../utils/uploadPaths', () => ({ getUploadsDir: () => '/private', getPublicUploadsDir: () => '/public' }));
import { publicUploadsRoutes } from './publicUploads';
afterEach(() => vi.resetAllMocks());
it('never opens invoices, incoming attachments, arbitrary files or traversal URLs', async () => {
    const app = Fastify(); await app.register(publicUploadsRoutes);
    for (const path of [
        'invoices/private.pdf',
        'invoices/acc1/INV-1001.pdf',
        'invoices/secret.png',
        'invoices/acc1-550e8400-e29b-41d4-a716-446655440000-evil.svg',
        'attachments/secret.png',
        'secret.txt',
        'email-assets/wrong/secret.png',
    ]) expect((await app.inject(`/uploads/${path}`)).statusCode).toBe(404);
    expect(m.open).not.toHaveBeenCalled(); await app.close();
});
it('serves uploaded invoice template raster logos from public or legacy roots', async () => {
    const { Readable } = await import('stream');
    const relative = 'invoices/acc1-550e8400-e29b-41d4-a716-446655440000-logo.png';
    m.realpath.mockImplementation(async (file: string) => file);
    m.open.mockResolvedValue({
        stat: async () => ({ isFile: () => true, size: 12 }),
        createReadStream: () => Readable.from(Buffer.from('png-bytes')),
        close: async () => undefined,
    });
    const app = Fastify(); await app.register(publicUploadsRoutes);
    const res = await app.inject(`/uploads/${relative}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    await app.close();
});
it('rejects a public or legacy asset resolving outside its root', async () => {
    m.realpath.mockImplementation(async (file: string) => file.includes('avatar-') ? '/private/invoices/secret.png' : file);
    const app = Fastify(); await app.register(publicUploadsRoutes);
    expect((await app.inject('/uploads/avatar-123-456.png')).statusCode).toBe(404);
    expect(m.open).not.toHaveBeenCalled();
    await app.close();
});
