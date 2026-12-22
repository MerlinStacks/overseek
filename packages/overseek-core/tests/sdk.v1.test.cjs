const { test } = require('node:test');
const assert = require('node:assert/strict');
const { OverseekClient } = require('../dist/cjs/client');
const inventory = require('../test-fixtures/inventory-health.v1.json');

const client = new OverseekClient({ baseUrl: 'https://shop.test/', token: 'secret', accountId: 'tenant' });
function respond(t, path, payload) {
  return t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, `https://shop.test${path}`);
    assert.equal(init.headers.Authorization, 'Bearer secret');
    assert.equal(init.headers['x-account-id'], 'tenant');
    return Response.json(payload);
  });
}

test('inventory preserves product and variation IDs and velocity strings', async t => {
  respond(t, '/api/inventory/health', inventory);
  assert.deepEqual(await client.getInventoryHealth(), inventory);
});

test('inventory rejects a malformed variation rather than returning partial stock', async t => {
  respond(t, '/api/inventory/health', [inventory[0], { ...inventory[1], velocity: 2 }]);
  await assert.rejects(client.getInventoryHealth(), /inventory health/i);
});

test('rankings adapt analytics in server order with a local limit', async t => {
  const metrics = { clicks: 5, impressions: 40, ctr: 12.5, position: 3.2 };
  respond(t, '/api/search-console/analytics?days=14&siteUrl=sc-domain%3Ashop.test', {
    queries: ['shirts', 'shoes'].map(query => ({ query, ...metrics })), count: 2,
  });
  assert.deepEqual(await client.getKeywordRankings({ days: 14, siteUrl: 'sc-domain:shop.test', limit: 1 }),
    [{ keyword: 'shirts', ...metrics }]);
});

test('empty analytics uses server defaults', async t => {
  respond(t, '/api/search-console/analytics', { queries: [], count: 0 });
  assert.deepEqual(await client.getKeywordRankings(), []);
});

test('rejects unsupported filters before sending a request', async t => {
  const fetch = respond(t, '', {});
  for (const params of [{ startDate: '2026-01-01' }, { endDate: '2026-01-31' }, { days: 366 }, { limit: -1 }]) {
    await assert.rejects(client.getKeywordRankings(params), RangeError);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('malformed analytics cannot be mistaken for no rankings', async t => {
  respond(t, '/api/search-console/analytics', { queries: [{}], count: 1 });
  await assert.rejects(client.getKeywordRankings(), /search analytics/i);
});
