const { test } = require('node:test');
const assert = require('node:assert/strict');
const { splitSql } = require('../migration-repair/sql');
const { loadMigrations, septemberHistory } = require('../repair_migration_history');
const { snapshot } = require('../migration-repair/fresh-install');
const { backfill } = require('../migration-repair/plan');

test('SQL lexer preserves dollar bodies, nested parentheses and quoted semicolons', () => {
    const sql = `-- ; ignore
    CREATE FUNCTION x() RETURNS text LANGUAGE sql AS $tag$SELECT 'a;b';$tag$;
    /* outer /* inner ; */ end */ SELECT 'it''s;a', "a;b", fn(1, 2);`;
    assert.deepEqual(splitSql(sql), [
        "CREATE FUNCTION x() RETURNS text LANGUAGE sql AS $tag$SELECT 'a;b';$tag$",
        `SELECT 'it''s;a', "a;b", fn(1, 2)`,
    ]);
    assert.deepEqual(splitSql('ADD COLUMN a numeric(10,2), ADD COLUMN b text', ','), ['ADD COLUMN a numeric(10,2)', 'ADD COLUMN b text']);
    assert.throws(() => splitSql('SELECT $$bad'), /Unbalanced/);
});
test('the sixty migrations reviewed for September recovery remain intact', () => {
    const migrations = septemberHistory();
    assert.equal(migrations.length, 60);
    for (const migration of migrations) assert.ok(splitSql(migration.sql).length, migration.name);
    assert.match(snapshot(), /CREATE TYPE "ConversationChannel" AS ENUM .*'SMS'/);
});
test('the pinned repair refuses the newer application image before connecting', () => {
    assert.throws(() => loadMigrations(), /Repair specification does not match this image/);
});
test('recovery backfills preserve existing contact classification and sync state', () => {
    assert.match(backfill('UPDATE "EmailUnsubscribe"\nSET "contactStatus" = NULL'), /WHERE "contactStatus" IS NULL$/);
    assert.match(backfill('INSERT INTO "DeliverySyncAccount" SELECT 1'), /ON CONFLICT \("accountId"\) DO NOTHING$/);
});
