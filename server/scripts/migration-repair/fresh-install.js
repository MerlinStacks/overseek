const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { septemberHistory } = require('../repair_migration_history');
const { buildCustomReference } = require('./plan');

// Generated from the September schema at 13e59a35, never the moving HEAD.
// Later migrations (including concurrent indexes) run normally via Prisma.
function snapshot() {
    const sql = fs.readFileSync(path.resolve(__dirname, '../../prisma/fresh-install-20260923.sql'), 'utf8');
    if (createHash('sha256').update(sql).digest('hex') !== 'c2aad1a5639b8c94b2ee02f9228c1cef5a3e73b649f54880555d9db98c1b65fa') {
        throw new Error('Fresh-install SQL checksum mismatch.');
    }
    return sql;
}

async function install(db, schema) {
    await db.query("SET LOCAL search_path=pg_catalog; SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='120s'");
    // Serialize the emptiness check and ledger creation with Prisma Migrate.
    await db.query('SELECT pg_advisory_xact_lock(72707369)');
    const history = await db.query(`SELECT to_regclass(format('%I._prisma_migrations', $1::text)) AS ledger`, [schema]);
    if (history.rows[0].ledger) return false;
    if (schema !== 'public') throw new Error('Fresh installation requires the public schema.');

    // Allow extension-owned objects (e.g. pgvector), but never adopt an
    // untracked application schema, including one containing only enums.
    const occupied = await db.query(`
        SELECT 1 FROM (
            SELECT 'pg_class'::regclass AS classid, oid FROM pg_class WHERE relnamespace='public'::regnamespace
            UNION ALL SELECT 'pg_type'::regclass, oid FROM pg_type WHERE typnamespace='public'::regnamespace
                AND typelem=0 AND typrelid=0
            UNION ALL SELECT 'pg_proc'::regclass, oid FROM pg_proc WHERE pronamespace='public'::regnamespace
        ) obj WHERE NOT EXISTS (
            SELECT 1 FROM pg_depend d WHERE d.classid=obj.classid AND d.objid=obj.oid AND d.deptype='e'
        ) LIMIT 1`);
    if (occupied.rowCount) throw new Error('Refusing fresh installation on a nonempty schema without Prisma history.');

    const migrations = septemberHistory();
    await db.query('SET LOCAL search_path=public,pg_catalog');
    await db.query(snapshot());
    // All tables were created in this transaction. Recover custom CHECKs,
    // functions, triggers and indexes; historical row backfills have no input.
    await buildCustomReference(db, migrations.filter(m => m.name >= '20260107060000_add_cascade_delete_to_account_relations'));

    // Prisma's PostgreSQL ledger format. Resolve the prefix atomically with
    // the DDL, never leaving a half-baselined schema on interruption.
    await db.query(`CREATE TABLE "_prisma_migrations" (
        id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
        migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
        started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0
    )`);
    for (const migration of migrations) {
        await db.query(`INSERT INTO "_prisma_migrations" (id, migration_name, checksum, finished_at, logs)
            VALUES ($1, $2, $3, now(), 'Fresh installation: September 2026 baseline')`,
        [randomUUID(), migration.name, migration.hash]);
    }
    return true;
}

async function bootstrap(url) {
    if (!url) throw new Error('DATABASE_URL is required for migrations.');
    const schema = new URL(url).searchParams.get('schema') || 'public';
    const db = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
    try {
        await db.connect();
        await db.query('BEGIN');
        const installed = await install(db, schema);
        await db.query('COMMIT');
        return installed;
    } catch (error) {
        await db.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        await db.end();
    }
}

module.exports = { bootstrap, snapshot };
