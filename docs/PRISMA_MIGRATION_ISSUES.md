# Prisma Migration Issues and Workaround

## Problem

The current release (HEAD, 77 migrations) fails when running `prisma migrate deploy` on a fresh database. Multiple migrations fail because:

1. **Missing schema elements**: Some migrations reference tables and enums that don't have corresponding CREATE migrations:
   - `ConversationChannel` enum — created manually, no migration exists
   - `CompetitorDomain` table — created manually, no migration exists
   - `PlatformSettings` table — created manually, no migration exists

2. **Schema mismatch between container and git**: The Docker image (`ghcr.io/merlinstacks/overseek-api:latest`) contains:
   - 148 models in `schema.prisma`
   - Compiled JavaScript in `dist/` built against that 148-model schema
   - No TypeScript source code (`src/` is absent from the image)

   The git repository (both V2.4 and HEAD) contains:
   - 97 models in `schema.prisma`
   - Full TypeScript source in `server/src/`

3. **Application code expects missing tables**: Even after successful migration, the compiled application code references tables/columns that don't exist in the 97-model schema:
   - `OrderTagIndexOutbox` table
   - `Message.deliveryStatus` column
   - `EmailAccount.smtpEnabled` column
   - `Conversation.channel` column
   - `AudienceSync` table
   - `WebVitalSample` table
   - `WooOrder.wooCustomerId` column
   - `AuditLog` table
   - `Account.wooNeedsReconnect` column

## Root Cause

The Docker image was built from a different codebase/version than what's in the git repository. The image has:
- A larger schema (148 vs 97 models)
- Pre-compiled application code
- Migration files that may not match the git repository's migrations

When you checkout the git repo and try to run migrations, you're using the git repo's migrations (26 at V2.4, 77 at HEAD) with a fresh database, but the application code in the container expects the image's schema.

## Workaround (V2.4 Baseline)

The tested workaround uses V2.4 as a clean baseline:

### 1. Database Reset

```bash
sudo -u postgres psql -c "DROP DATABASE IF EXISTS overseek;"
sudo -u postgres psql -c "CREATE DATABASE overseek;"
```

### 2. Grant CREATE on public schema

```bash
sudo -u postgres psql -d overseek -c "GRANT CREATE ON SCHEMA public TO overseek;"
```

### 3. Checkout V2.4 and copy migrations

```bash
git checkout V2.4
# Copy migrations from git to compose directory
sudo rm -rf /opt/ace/compose/overseek/server/prisma/migrations/*
sudo cp -r server/prisma/migrations/* /opt/ace/compose/overseek/server/prisma/migrations/
```

### 4. Copy V2.4 schema to container

```bash
sudo podman cp server/prisma/schema.prisma overseek_api_1:/app/server/prisma/schema.prisma
```

### 5. Copy V2.4 source code to container

```bash
# Create directories
sudo podman exec overseek_api_1 sh -c 'mkdir -p /app/server/src /app/packages/overseek-core /app/client'

# Copy source via tar
tar -czf /tmp/overseek_src.tar.gz server/src packages/overseek-core client
sudo podman cp /tmp/overseek_src.tar.gz overseek_api_1:/tmp/
sudo podman exec overseek_api_1 sh -c 'cd /app && tar -xzf /tmp/overseek_src.tar.gz && rm /tmp/overseek_src.tar.gz'

# Copy scripts
sudo podman cp server/scripts/ overseek_api_1:/app/server/scripts/
```

### 6. Rebuild application in container

```bash
# Fix TypeScript platform issue in core package
sudo podman exec overseek_api_1 sh -c 'cd /app/packages/overseek-core && npm install typescript@5.6.3 --save-dev'

# Update core package build script to use local tsc
sudo podman exec overseek_api_1 sh -c '
  cd /app/packages/overseek-core
  node -e "
    const fs = require(\"fs\");
    let data = JSON.parse(fs.readFileSync(\"package.json\", \"utf8\"));
    data.scripts[\"build:cjs\"] = \"./node_modules/.bin/tsc -p tsconfig.cjs.json\";
    fs.writeFileSync(\"package.json\", JSON.stringify(data, null, 2));
  "
'

# Update server build script
sudo podman exec overseek_api_1 sh -c '
  cd /app/server
  node -e "
    const fs = require(\"fs\");
    let data = JSON.parse(fs.readFileSync(\"package.json\", \"utf8\"));
    data.scripts.build = \"npm --prefix .. run build -w @overseek/core && /app/packages/overseek-core/node_modules/.bin/tsc\";
    fs.writeFileSync(\"package.json\", JSON.stringify(data, null, 2));
  "
'

# Exclude test files from compilation
sudo podman exec overseek_api_1 sh -c '
  cd /app/server
  node -e "
    const fs = require(\"fs\");
    let data = JSON.parse(fs.readFileSync(\"tsconfig.json\", \"utf8\"));
    data.exclude.push(\"src/**/*.test.ts\", \"src/**/*.test.tsx\", \"src/**/*.bench.test.ts\", \"src/**/__tests__/**\");
    fs.writeFileSync(\"tsconfig.json\", JSON.stringify(data, null, 2));
  "
'

# Install dependencies and build
sudo podman exec overseek_api_1 sh -c '
  cd /app/server
  npm install vitest marked --save-dev
  npm run build
'
```

### 7. Regenerate Prisma client

```bash
sudo podman exec overseek_api_1 sh -c '
  cd /app/server
  npx prisma generate --config ./prisma/prisma.config.ts
'
```

### 8. Restart container

```bash
sudo podman restart overseek_api_1
```

### 9. Manual fixes for missing schema elements

Some migrations in V2.4 require manual intervention because the schema elements they reference don't have corresponding CREATE migrations:

#### ConversationChannel enum (migration `20260115000000_add_sms_channel`)

```sql
-- Create the enum with base values
CREATE TYPE "ConversationChannel" AS ENUM ('EMAIL', 'CHAT', 'FACEBOOK', 'INSTAGRAM', 'TIKTOK');

-- Apply the migration (add SMS)
ALTER TYPE "ConversationChannel" ADD VALUE 'SMS';

-- Mark migration as applied
INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (
    gen_random_uuid(),
    '10605c2e5e538a7a30e8b04275ed47c5d94e6f9443a23b5f08c630c46b97ca79',
    '20260115000000_add_sms_channel',
    NOW() - INTERVAL '2 minutes',
    NOW() - INTERVAL '2 minutes',
    1
);
```

#### CompetitorDomain table (migration `20260223000000_competitor_domain_default_updated_at`)

```sql
CREATE TABLE "CompetitorDomain" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompetitorDomain_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CompetitorDomain" ADD CONSTRAINT "CompetitorDomain_accountId_fkey" 
    FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "CompetitorDomain_accountId_domain_key" ON "CompetitorDomain"("accountId", "domain");
CREATE INDEX "CompetitorDomain_accountId_idx" ON "CompetitorDomain"("accountId");

-- Apply migration
UPDATE "CompetitorDomain" SET "updatedAt" = NOW() WHERE "updatedAt" IS NULL;
ALTER TABLE "CompetitorDomain" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- Mark migration as applied
INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
VALUES (
    gen_random_uuid(),
    'a7b2c7a2219c06f8f93d7574ac2a0a8ee9bfde05a85d635e9be7370adc325f90',
    '20260223000000_competitor_domain_default_updated_at',
    NOW() - INTERVAL '1 minute',
    NOW() - INTERVAL '1 minute',
    2
);
```

## Verification

```bash
# Health check
curl http://localhost:3311/health/live
# Expected: OK

# Verify migrations
sudo -u postgres psql -d overseek -c "SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;"
# Expected: 26

# Verify tables
sudo -u postgres psql -d overseek -c "SELECT COUNT(*) FROM pg_tables WHERE schemaname='public';"
# Expected: 38
```

## Notes

- This workaround uses V2.4 (commit `9a6ddfce`) as the baseline
- V2.4 has 26 migrations and 97 models
- The application runs but some background scheduled jobs may fail due to missing tables/columns from the 148-model schema
- The "Unknown job type" warnings in the scheduler logs are expected — those jobs exist in the 148-model schema but not in V2.4

## Future Considerations

The proper fix would be to ensure the Docker image and git repository are in sync:
1. Build the Docker image from the git repository's source code
2. Ensure migration files in the image match the git repository
3. Either include TypeScript source in the image or ensure compiled code matches the schema
