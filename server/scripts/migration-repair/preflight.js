/** Read-only compatibility report for existing installations. No repair or deployment. */
const { Client } = require('pg');
const { readHistory } = require('../repair_migration_history');

const dispatch = '20261217000000_campaign_dispatch_job';
const indexes = [
    ['20261217010000_lifecycle_purchase_email', 'WooOrder_lifecycle_email_date_idx', 'WooOrder'],
    ['20261218000000_automation_due_scan', 'AutomationEnrollment_due_scan_idx', 'AutomationEnrollment'],
];

function checkHistory(rows, migrations) {
    const errors = [];
    const known = new Map(migrations.map(m => [m.name, m.hash]));
    const applied = new Set();
    for (const row of rows) {
        const name = row.migration_name;
        if (row.rolled_back_at) continue;
        if (!row.finished_at) errors.push(`Unresolved migration: ${name}`);
        else if (!known.has(name)) errors.push(`Unknown migration: ${name}`);
        else if (known.get(name) !== row.checksum) errors.push(`Checksum mismatch: ${name}`);
        else if (applied.has(name)) errors.push(`Duplicate migration: ${name}`);
        else applied.add(name);
    }
    const pending = migrations.map(m => m.name).filter(name => !applied.has(name));
    if (pending.some(name => name < dispatch)) errors.push('Prior release history incomplete; review migration status before upgrading.');
    if (pending.length && migrations.some(m => m.name > pending[0] && applied.has(m.name))) {
        errors.push('Migration history has gaps.');
    }
    return { applied: applied.size, pending, errors };
}

async function preflight(url) {
    if (!url) throw new Error('DATABASE_URL required');
    const schema = new URL(url).searchParams.get('schema') || 'public';
    const db = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
    try {
        await db.connect();
        await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'");
        await db.query(`SELECT set_config('search_path', 'pg_catalog,' || quote_ident($1), true)`, [schema]);
        const ledger = await db.query(`SELECT to_regclass(format('%I._prisma_migrations', $1::text)) AS ledger`, [schema]);
        if (!ledger.rows[0].ledger) {
            return { errors: ['No Prisma ledger. Use db:migrate only for a confirmed empty database; review untracked installs separately.'] };
        }
        const history = await db.query('SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations"');
        const report = checkHistory(history.rows, readHistory());
        if (report.errors.length) return report;
        const columns = (await db.query(`SELECT table_name, column_name, udt_name, is_nullable, column_default
            FROM information_schema.columns WHERE table_schema=$1 AND table_name IN
            ('MarketingCampaign','WooOrder','AutomationEnrollment')`, [schema])).rows;
        const required = {
            MarketingCampaign: ['id', 'accountId', 'status', 'scheduledAt', 'sentAt', 'sentCount', 'updatedAt'],
            WooOrder: ['accountId', 'billingEmail', 'dateCreated', 'status'],
            AutomationEnrollment: ['id', 'accountId', 'automationId', 'nextRunAt', 'status'],
        };
        for (const [table, names] of Object.entries(required)) {
            for (const name of names) {
                if (!columns.some(c => c.table_name === table && c.column_name === name)) report.errors.push(`Missing ${table}.${name}`);
            }
        }
        const field = columns.find(c => c.table_name === 'MarketingCampaign' && c.column_name === 'dispatchJobId');
        if (field ? field.udt_name !== 'text' || field.is_nullable !== 'YES' || field.column_default !== null : !report.pending.includes(dispatch)) {
            report.errors.push('MarketingCampaign.dispatchJobId must be nullable text with no default.');
        }
        for (const [migration, name, table] of indexes) {
            const existing = (await db.query(`SELECT i.indisvalid, t.relname FROM pg_class c
                JOIN pg_namespace ns ON ns.oid=c.relnamespace LEFT JOIN pg_index i ON i.indexrelid=c.oid
                LEFT JOIN pg_class t ON t.oid=i.indrelid WHERE ns.nspname=$1 AND c.relname=$2`, [schema, name])).rows[0];
            if (report.pending.includes(migration) ? existing : !existing?.indisvalid || existing.relname !== table) {
                report.errors.push(`Check missing, invalid or conflicting index: ${name}`);
            }
        }
        if (report.errors.length) return report;
        report.campaigns = (await db.query(`SELECT status, count(*)::int AS count,
            count(*) FILTER (WHERE ${field ? '"dispatchJobId" IS NULL' : 'true'})::int AS unbound
            FROM "MarketingCampaign" WHERE status IN ('SCHEDULED','SENDING','DEFERRED')
            GROUP BY status ORDER BY status`)).rows;
        return report;
    } finally {
        await db.query('ROLLBACK').catch(() => {});
        await db.end();
    }
}

if (require.main === module) {
    require('dotenv').config({ quiet: true });
    preflight(process.env.DATABASE_URL).then(report => {
        console.log(JSON.stringify(report, null, 2));
        if (report.errors.length) process.exitCode = 1;
    }).catch(error => {
        console.error(`Upgrade preflight failed (${error.code || 'check DATABASE_URL and permissions'}).`);
        process.exitCode = 1;
    });
}
module.exports = { preflight, checkHistory };
