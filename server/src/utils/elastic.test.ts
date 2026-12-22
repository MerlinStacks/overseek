import { describe, expect, it, vi } from 'vitest';
const ping = vi.hoisted(() => vi.fn());
vi.mock('@elastic/elasticsearch', () => ({ Client: class { ping = ping; } }));
import { isElasticsearchAvailable } from './elastic';
import { elasticsearchUrl, parseEnvironment } from './env';
describe('Elasticsearch availability probes', () => {
    it('validates the same URL as the client without exposing credentials', () => {
        const base = { DATABASE_URL: 'postgresql://localhost/db', JWT_SECRET: 'test', NODE_ENV: 'test' };
        expect(elasticsearchUrl(base)).toBe('http://localhost:9200');
        const env = { ...base, ELASTICSEARCH_URL: 'https://search.example.test:9200/prefix' };
        expect(parseEnvironment(env).ELASTICSEARCH_URL).toBe(elasticsearchUrl(env));
        for (const value of ['', 'ftp://user:secret@search:9200', 'http://search/#secret']) {
            const invalid = { ...base, ELASTICSEARCH_URL: value };
            for (const parse of [elasticsearchUrl, parseEnvironment]) {
                expect(() => parse(invalid)).toThrow(/^Invalid environment variables: ELASTICSEARCH_URL$/);
            }
        }
    });
    it('coalesces concurrent probes and bounds the request timeout', async () => {
        let resolve!: () => void; ping.mockReturnValueOnce(new Promise<void>(r => { resolve = r; }));
        const first = isElasticsearchAvailable(); const second = isElasticsearchAvailable(); expect(ping).toHaveBeenCalledOnce();
        expect(ping).toHaveBeenCalledWith({}, { requestTimeout: 5000, maxRetries: 0 }); resolve(); expect(await first).toBe(true); expect(await second).toBe(true); await isElasticsearchAvailable(); expect(ping).toHaveBeenCalledOnce();
    });
});
