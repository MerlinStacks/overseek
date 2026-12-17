import { execFileSync } from 'node:child_process';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/prisma', () => ({ prisma: {} }));
vi.mock('../utils/logger', () => ({ Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../utils/runtimeMetrics', () => ({ registerRuntimeMetricsProvider: vi.fn() }));

import { WooService } from './woo';

describe('WooCommerce transport over HTTPS with the real client', () => {
    let woo: WooService;
    const requests: { headers: IncomingHttpHeaders; target: string; body: string }[] = [];
    const credentials = { consumerKey: 'ck_test', consumerSecret: 'cs_test' };
    const authHeader = `Basic ${Buffer.from('ck_test:cs_test').toString('base64')}`;
    const server = createServer({}, (request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            requests.push({ headers: request.headers, target: request.url!, body });
            if (request.url === '/shop/wp-json/wc/v3/products/999') {
                response.writeHead(302, { Location: '/redirect-target' }).end();
                return;
            }
            // WordPress only populates get_json_params() for JSON content types.
            const parsed = body && request.headers['content-type']?.startsWith('application/json') ? JSON.parse(body) : null;
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ parsed }));
        });
    });

    beforeAll(async () => {
        const directory = mkdtempSync(join(tmpdir(), 'overseek-woo-tls-'));
        try {
            const key = join(directory, 'key.pem');
            const cert = join(directory, 'cert.pem');
            execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
            server.setSecureContext({ key: readFileSync(key), cert: readFileSync(cert) });
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Missing test server port');
        vi.stubEnv('NODE_ENV', 'test');
        vi.stubEnv('ALLOW_INSECURE_TLS', 'true');
        try {
            woo = new WooService({ url: `https://localhost:${address.port}/shop/`, ...credentials, accountId: 'tenant-a' });
        } finally {
            vi.unstubAllEnvs();
        }
    });
    afterAll(async () => {
        WooService.destroyAgents();
        if (server.listening) {
            await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        }
    });

    const activation = { schemaVersion: 1, revision: 10, action: 'activate', epoch: null, cursor: null, owners: [], estimateMode: 'production', settingsRevision: 24 };
    const input = { schemaVersion: 1 as const, scope: 'settings', entityId: 0, revision: 24, payload: { enabled: true } };
    const operation = { operationId: 'immutable_uuid', sequence: 1, productWooId: 10, variationWooId: null, stockOwnerWooId: 10, delta: 5 };
    it.each([
        { resource: 'control', payload: activation, send: () => woo.deliveryControl(activation) },
        { resource: 'inputs', payload: input, send: () => woo.postDeliveryInputs(input) },
        { resource: 'receipts/prepare', payload: { schemaVersion: 1, operation }, send: () => woo.postGuardedReceipt('prepare', operation) },
    ])('delivers a parseable JSON $resource envelope and the account header', async ({ resource, payload, send }) => {
        expect(await send()).toEqual({ parsed: payload });
        const request = requests.at(-1)!;
        expect(request.target).toBe(`/shop/wp-json/overseek/v1/delivery-estimates/${resource}`);
        expect(request.headers.authorization).toBe(authHeader);
        expect(request.headers['x-overseek-account-id']).toBe('tenant-a');
        expect(request.headers.accept).toBe('application/json');
        expect(JSON.parse(request.body)).toEqual(payload);
    });

    it.each([
        { target: '/shop/wp-json/wc/v3/orders?per_page=20', send: () => woo.getOrders() },
        { target: '/shop/wp-json/wc/v3/products/10/variations/11', send: () => woo.getGuardedStockOwner(10, 11) },
        { target: '/shop/wp-json/overseek/v1/delivery-estimates/capabilities', send: () => woo.getDeliveryDiscovery('capabilities') },
        { target: '/shop/wp-json/overseek/v1/settings', send: () => woo.updatePluginSettings({ account_id: 'tenant-a' }) },
    ])('sends credentials only in the Authorization header for $target', async ({ target, send }) => {
        await send();
        expect(requests.at(-1)).toMatchObject({ target, headers: { authorization: authHeader } });
    });

    it('uploads video bytes with header authentication and no credentials in the target', async () => {
        await woo.uploadProductVideo({ filename: 'demo clip.mp4', mimetype: 'video/mp4', buffer: Buffer.from('video bytes') });
        expect(requests.at(-1)).toMatchObject({
            target: '/shop/wp-json/overseek/v1/media/product-video',
            headers: { authorization: authHeader, 'content-type': 'video/mp4', 'x-overseek-filename': 'demo%20clip.mp4' },
            body: 'video bytes',
        });
    });

    it('reads public WordPress content without sending WooCommerce credentials', async () => {
        await woo.getPages();
        const request = requests.at(-1)!;
        expect(request.target).toBe('/shop/wp-json/wp/v2/pages?per_page=20&context=view');
        expect(request.headers.authorization).toBeUndefined();
    });

    it('does not follow redirects with store credentials', async () => {
        const start = requests.length;
        await expect(woo.getGuardedStockOwner(999, 999)).rejects.toMatchObject({ response: { status: 302 } });
        expect(requests.slice(start).map(request => request.target)).toEqual(['/shop/wp-json/wc/v3/products/999']);
    });

    it.each(['http://localhost', 'https://user:password@localhost', 'https://localhost?consumer_key=ck_test'])(
        'rejects store URLs that cannot use header-only HTTPS authentication',
        url => expect(() => new WooService({ url, ...credentials })).toThrow('Use an HTTPS WooCommerce store URL')
    );
});
