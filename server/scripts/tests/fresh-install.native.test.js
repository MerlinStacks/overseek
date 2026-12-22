const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { catalogue } = require('../migration-repair/catalogue');
const { bootstrap } = require('../migration-repair/fresh-install');
const { preflight } = require('../migration-repair/preflight');

const url = process.env.FRESH_INSTALL_TEST_DATABASE_URL;
test('startup baselines only empty databases and Prisma deploys the remaining history once',
    { skip: !url, timeout: 120000 }, async t => {
        const target = new URL(url);
        assert.match(target.pathname, /^\/fresh_install_test_[a-z0-9_]+$/);
        assert.equal(target.hostname, '127.0.0.1');
        assert.equal(target.search, '');
        const db = new Client({ connectionString: url });
        const options = {
            cwd: path.resolve(__dirname, '../..'),
            env: { ...process.env, DATABASE_URL: url, MIGRATION_AUTO_REPAIR: 'false' },
            stdio: 'pipe', encoding: 'utf8', timeout: 45000,
        };
        const startup = () => execFileSync(process.execPath, ['scripts/startup_migrations.js'], options);
        const history = async () => (await db.query(`SELECT id, migration_name, checksum, finished_at
            FROM "_prisma_migrations" ORDER BY migration_name`)).rows;
        await db.connect();
        try {
            await db.query('CREATE TABLE public.existing_data (id int)');
            assert.match((await preflight(url)).errors.join(' '), /No Prisma ledger/);
            assert.throws(startup, /nonempty schema/);
            assert.equal((await db.query(`SELECT to_regclass('public._prisma_migrations') AS ledger`)).rows[0].ledger, null);
            await db.query('DROP TABLE public.existing_data');

            // Interrupt ledger writes after DDL and one history row. The
            // next connection must still see a completely empty database.
            const query = Client.prototype.query;
            let inserts = 0;
            const fault = t.mock.method(Client.prototype, 'query', function (sql, ...args) {
                if (sql.startsWith('INSERT INTO "_prisma_migrations"') && ++inserts === 2) {
                    throw new Error('simulated interruption');
                }
                return query.call(this, sql, ...args);
            });
            await assert.rejects(bootstrap(url), /simulated interruption/);
            fault.mock.restore();
            assert.equal((await db.query(`SELECT 1 FROM pg_tables WHERE schemaname='public'`)).rowCount, 0);

            startup();
            const first = await history();
            assert.ok(first.every(row => row.finished_at));
            assert.ok(first.some(row => row.migration_name === '20261217000000_campaign_dispatch_job'));
            assert.equal(new Set(first.map(row => row.migration_name)).size, first.length);
            assert.deepEqual(await preflight(url), { applied: first.length, pending: [], errors: [], campaigns: [] });
            assert.deepEqual(await history(), first);
            const schema = await catalogue(db, 'public');
            assert.ok(schema.triggers.some(t => t.name === 'receipt_operation_immutable' && t.enabled === 'O'));
            assert.ok(schema.triggers.some(t => t.name === 'delivery_bom_item_write' && t.enabled === 'O'));
            for (const name of ['ReceiptCycle_active_po_key', 'ScopedOperation_pending_critical_event_idx', 'EmailLog_accountId_lower_to_idx',
                'WooOrder_lifecycle_email_date_idx', 'AutomationEnrollment_due_scan_idx']) {
                assert.ok(schema.indexes.some(i => i.name === name && i.valid), name);
            }
            await assert.rejects(db.query(`INSERT INTO "AdCopyGenerationQuota" VALUES ('a',now(),41,NULL,now())`), { code: '23514' });
            await db.query(`INSERT INTO "Account" (id,name,"wooUrl","wooConsumerKey","wooConsumerSecret","updatedAt")
                VALUES ('fresh','test','https://shop.test','','',now())`);
            await db.query(`INSERT INTO "WooProduct" (id,"accountId","wooId",name,"rawData","updatedAt","productionMinDays","productionMaxDays")
                VALUES ('shirt','fresh',123,'Shirt','{}',now(),1,3)`);
            assert.equal((await db.query(`SELECT 1 FROM "DeliveryInboundDirtyTarget" WHERE "accountId"='fresh' AND "wooId"=123`)).rowCount, 1);
            await assert.rejects(db.query(`UPDATE "WooProduct" SET "productionMinDays"=5 WHERE id='shirt'`), { code: '23514' });
            startup();
            assert.deepEqual(await history(), first);
            assert.equal((await db.query(`SELECT name FROM "Account" WHERE id='fresh'`)).rows[0].name, 'test');
            for (const args of [['status'], ['diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code']]) {
                execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', ...args,
                    '--config', 'prisma/prisma.config.ts'], options);
            }
        } finally {
            await db.end();
        }
    });
