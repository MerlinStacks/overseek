const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkHistory } = require('../migration-repair/preflight');
const { readHistory } = require('../repair_migration_history');

const migrations = readHistory();
const prior = migrations.filter(m => m.name < '20261217000000_campaign_dispatch_job')
    .map(m => ({ migration_name: m.name, checksum: m.hash, finished_at: new Date() }));

test('a clean prior release can upgrade despite a recorded rollback', () => {
    const result = checkHistory([...prior, { ...prior[0], finished_at: null, rolled_back_at: new Date() }], migrations);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.pending.slice(0, 3), ['20261217000000_campaign_dispatch_job',
        '20261217010000_lifecycle_purchase_email', '20261218000000_automation_due_scan']);
});

test('preflight rejects failed, altered, incomplete, duplicate and unknown history', () => {
    for (const [rows, error] of [
        [[...prior, { ...prior[0], finished_at: null }], /Unresolved/],
        [[{ ...prior[0], checksum: 'wrong' }, ...prior.slice(1)], /Checksum mismatch/],
        [prior.slice(1), /gaps/],
        [[...prior, prior[0]], /Duplicate/],
        [[...prior, { ...prior[0], migration_name: 'unknown' }], /Unknown/],
    ]) assert.match(checkHistory(rows, migrations).errors.join(' '), error);
});
