-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'ADMIN', 'STAFF', 'VIEWER');

-- CreateEnum
CREATE TYPE "ReceiptTransportMode" AS ENUM ('LEGACY', 'GUARDED');

-- CreateEnum
CREATE TYPE "ConversationChannel" AS ENUM ('EMAIL', 'CHAT', 'FACEBOOK', 'INSTAGRAM', 'TIKTOK', 'SMS');

-- CreateEnum
CREATE TYPE "MessageDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "WholesalePersonalisationType" AS ENUM ('ENGRAVE', 'SUBLIMATE', 'UV', 'DTF', 'EMBROIDERY');

-- CreateEnum
CREATE TYPE "WholesaleTaxBasis" AS ENUM ('INCLUSIVE', 'EXCLUSIVE');

-- CreateEnum
CREATE TYPE "WholesaleCatalogStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "WholesaleCatalogSuspensionReason" AS ENUM ('OUT_OF_STOCK', 'NO_PRICE_TIERS');

-- CreateEnum
CREATE TYPE "WholesaleCatalogGenerationStatus" AS ENUM ('QUEUED', 'RENDERING', 'AWAITING_APPROVAL', 'APPROVED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "WholesaleCatalogValidityArtifactStatus" AS ENUM ('CURRENT', 'UPDATING', 'FAILED');

-- CreateEnum
CREATE TYPE "WholesaleCatalogShareArtifactStatus" AS ENUM ('QUEUED', 'RENDERING', 'READY', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT,
    "avatarUrl" TEXT,
    "shiftStart" TEXT,
    "shiftEnd" TEXT,
    "emailSignature" TEXT,
    "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false,
    "resetToken" TEXT,
    "resetTokenExpiry" TIMESTAMP(3),
    "twoFactorSecret" TEXT,
    "isTwoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
    "twoFactorBackupCodes" JSONB DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "receiptTransportMode" "ReceiptTransportMode" NOT NULL DEFAULT 'LEGACY',
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "sitemapUrl" TEXT,
    "wooUrl" TEXT NOT NULL,
    "wooConsumerKey" TEXT NOT NULL,
    "wooConsumerSecret" TEXT NOT NULL,
    "webhookSecret" TEXT,
    "wooNeedsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "weightUnit" TEXT NOT NULL DEFAULT 'kg',
    "dimensionUnit" TEXT NOT NULL DEFAULT 'cm',
    "revenueTaxInclusive" BOOLEAN NOT NULL DEFAULT true,
    "autoSendInvoiceOnNewOrder" BOOLEAN NOT NULL DEFAULT false,
    "invoiceRecipientEmail" TEXT,
    "subscribeNewCustomersByDefault" BOOLEAN NOT NULL DEFAULT true,
    "reviewShowCountryFlags" BOOLEAN NOT NULL DEFAULT false,
    "reviewerNameDisplay" TEXT NOT NULL DEFAULT 'full',
    "reviewShowTransparencyBadge" BOOLEAN NOT NULL DEFAULT true,
    "reviewShowVerifiedCountBadge" BOOLEAN NOT NULL DEFAULT true,
    "reviewModerationMode" TEXT NOT NULL DEFAULT 'auto_publish',
    "reviewModerationThreshold" INTEGER NOT NULL DEFAULT 4,
    "goldPrice" DECIMAL(10,2) DEFAULT 0,
    "goldPriceCurrency" TEXT DEFAULT 'USD',
    "goldPrice18ct" DECIMAL(10,2) DEFAULT 0,
    "goldPrice9ct" DECIMAL(10,2) DEFAULT 0,
    "goldPrice18ctWhite" DECIMAL(10,2) DEFAULT 0,
    "goldPrice9ctWhite" DECIMAL(10,2) DEFAULT 0,
    "goldPriceMargin" DECIMAL(10,2) DEFAULT 10,
    "goldPriceUpdatedAt" TIMESTAMP(3),
    "openRouterApiKey" TEXT,
    "aiModel" TEXT DEFAULT 'mistralai/mistral-7b-instruct',
    "embeddingModel" TEXT DEFAULT 'openai/text-embedding-3-small',
    "appearance" JSONB DEFAULT '{}',
    "orderTagMappings" JSONB DEFAULT '[]',
    "excludedIps" JSONB DEFAULT '[]',
    "crawlerBlockPageHtml" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "defaultSearchConsoleSiteUrl" TEXT,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'WOOCOMMERCE',
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversionDelivery" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "httpStatus" INTEGER,
    "response" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversionDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversionEventReceipt" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversionEventReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountRateLimit" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "maxRequests" INTEGER NOT NULL DEFAULT 1000,
    "windowSeconds" INTEGER NOT NULL DEFAULT 900,
    "tier" TEXT NOT NULL DEFAULT 'STANDARD',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountRateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsSettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "accountSid" TEXT NOT NULL,
    "authToken" TEXT NOT NULL,
    "fromNumber" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "smsCostPerSegment" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "from" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorMessage" TEXT,
    "errorCode" TEXT,
    "source" TEXT,
    "sourceId" TEXT,
    "messageId" TEXT,
    "segments" INTEGER,
    "price" TEXT,
    "priceUnit" TEXT,
    "statusAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'INFO',
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "link" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationRead" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountUser" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'STAFF',
    "permissions" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "roleId" TEXT,

    CONSTRAINT "AccountUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountRole" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountFeature" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "featureKey" TEXT NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountFeature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WidgetDefinition" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "defaultConfig" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WidgetDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DashboardLayout" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Main Dashboard',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DashboardLayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DashboardWidget" (
    "id" TEXT NOT NULL,
    "dashboardId" TEXT NOT NULL,
    "widgetKey" TEXT NOT NULL,
    "position" JSONB NOT NULL,
    "settings" JSONB DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DashboardWidget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncState" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "cursor" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "triggerSource" TEXT NOT NULL DEFAULT 'SYSTEM',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "itemsProcessed" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "SyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncSchedule" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "intervalMinutes" INTEGER NOT NULL DEFAULT 5,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastScheduledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooOrder" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" DECIMAL(10,2) NOT NULL,
    "billingEmail" TEXT,
    "billingCountry" TEXT,
    "wooCustomerId" INTEGER,
    "deliveryEstimateSnapshot" JSONB,
    "rawData" JSONB NOT NULL,
    "dateCreated" TIMESTAMP(3) NOT NULL,
    "dateModified" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WooOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooProduct" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "status" TEXT,
    "catalogVisibility" TEXT,
    "dateCreated" TIMESTAMP(3),
    "price" DECIMAL(10,2),
    "stockStatus" TEXT,
    "permalink" TEXT,
    "mainImage" TEXT,
    "images" JSONB DEFAULT '[]',
    "isGoldPriceApplied" BOOLEAN NOT NULL DEFAULT false,
    "goldPriceType" TEXT,
    "weight" DECIMAL(10,4),
    "length" DECIMAL(10,2),
    "width" DECIMAL(10,2),
    "height" DECIMAL(10,2),
    "cogs" DECIMAL(10,2),
    "miscCosts" JSONB DEFAULT '[]',
    "supplierId" TEXT,
    "seoScore" INTEGER DEFAULT 0,
    "seoData" JSONB DEFAULT '{}',
    "merchantCenterScore" INTEGER DEFAULT 0,
    "merchantCenterIssues" JSONB DEFAULT '[]',
    "binLocation" TEXT,
    "baseTurnaroundDays" INTEGER,
    "productionMinDays" INTEGER,
    "productionMaxDays" INTEGER,
    "stockQuantity" INTEGER,
    "manageStock" BOOLEAN NOT NULL DEFAULT false,
    "rawData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WooProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductVariation" (
    "productionMinDays" INTEGER,
    "productionMaxDays" INTEGER,
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "sku" TEXT,
    "price" DECIMAL(10,2),
    "salePrice" DECIMAL(10,2),
    "stockStatus" TEXT,
    "stockQuantity" INTEGER,
    "manageStock" BOOLEAN NOT NULL DEFAULT false,
    "weight" DECIMAL(10,4),
    "length" DECIMAL(10,2),
    "width" DECIMAL(10,2),
    "height" DECIMAL(10,2),
    "cogs" DECIMAL(10,2),
    "miscCosts" JSONB DEFAULT '[]',
    "binLocation" TEXT,
    "isGoldPriceApplied" BOOLEAN NOT NULL DEFAULT false,
    "goldPriceType" TEXT,
    "images" JSONB DEFAULT '[]',
    "rawData" JSONB,
    "supplierId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductVariation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceiptAccount" (
    "accountId" TEXT NOT NULL,
    "cascadeLeaseToken" TEXT,
    "cascadeLeaseExpiresAt" TIMESTAMP(3),
    "cascadeLastServedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cutoverEpoch" TEXT,
    "cutoverState" TEXT NOT NULL DEFAULT 'legacy',
    "receivingFrozen" BOOLEAN NOT NULL DEFAULT false,
    "workersRestartedBy" TEXT,
    "workersRestartedAt" TIMESTAMP(3),
    "controlRevision" BIGINT NOT NULL DEFAULT 0,
    "controlAckRevision" BIGINT NOT NULL DEFAULT 0,
    "desiredActive" BOOLEAN NOT NULL DEFAULT false,
    "revalidationRequested" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "controlAction" TEXT,
    "controlCursor" TEXT,
    "controlPayload" JSONB,
    "controlAttempts" INTEGER NOT NULL DEFAULT 0,
    "controlNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "controlLeaseToken" TEXT,
    "controlLeaseExpiresAt" TIMESTAMP(3),
    "controlError" TEXT,
    "pluginReadiness" JSONB,
    "capability" TEXT NOT NULL DEFAULT 'unknown',
    "capabilityExpiresAt" TIMESTAMP(3),
    "capabilityAttempts" INTEGER NOT NULL DEFAULT 0,
    "capabilityNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastServedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,

    CONSTRAINT "ReceiptAccount_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "ReceiptLegacyWork" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'purchase_order',
    "sourceId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "targets" JSONB,
    "reconciliation" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptLegacyWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceiptOwner" (
    "accountId" TEXT NOT NULL,
    "certifiedEpoch" TEXT,
    "stockOwnerWooId" INTEGER NOT NULL,
    "lastSequence" BIGINT NOT NULL DEFAULT 0,
    "appliedSequence" BIGINT NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "parked" BOOLEAN NOT NULL DEFAULT false,
    "cascadePending" BOOLEAN NOT NULL DEFAULT false,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptOwner_pkey" PRIMARY KEY ("accountId","stockOwnerWooId")
);

-- CreateTable
CREATE TABLE "ReceiptCycle" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "skippedLines" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReceiptOperation" (
    "operationId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'purchase_order',
    "sourceId" TEXT,
    "productId" TEXT NOT NULL,
    "variationId" TEXT,
    "productWooId" INTEGER NOT NULL,
    "variationWooId" INTEGER,
    "stockOwnerWooId" INTEGER NOT NULL,
    "sequence" BIGINT NOT NULL,
    "delta" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "stockQuantity" DOUBLE PRECISION,
    "appliedAt" TIMESTAMP(3),
    "reconciliation" JSONB,
    "cascadeState" TEXT NOT NULL DEFAULT 'done',
    "cascadeAttempts" INTEGER NOT NULL DEFAULT 0,
    "cascadeNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cascadeError" TEXT,
    "cascadeCompletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReceiptOperation_pkey" PRIMARY KEY ("operationId")
);

-- CreateTable
CREATE TABLE "DeliveryInputSync" (
    "id" TEXT NOT NULL,
    "proofRebuilds" INTEGER NOT NULL DEFAULT 0,
    "accountId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "entityId" INTEGER NOT NULL,
    "desiredRevision" BIGINT NOT NULL DEFAULT 1,
    "ackRevision" BIGINT NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "priority" INTEGER NOT NULL DEFAULT 1,
    "resyncGeneration" INTEGER NOT NULL DEFAULT 0,
    "inboundGeneration" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "inboundRenewAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastAcknowledgedAt" TIMESTAMP(3),
    "lastDiagnostic" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryInputSync_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliverySyncAccount" (
    "accountId" TEXT NOT NULL,
    "lastDiagnostic" JSONB,
    "capabilityDetails" JSONB,
    "inboundCapabilityStatus" TEXT NOT NULL DEFAULT 'unknown',
    "inboundRequested" BOOLEAN NOT NULL DEFAULT false,
    "inboundFullRequested" BOOLEAN NOT NULL DEFAULT false,
    "inboundGeneration" INTEGER NOT NULL DEFAULT 0,
    "inboundBuildGeneration" INTEGER NOT NULL DEFAULT 0,
    "inboundPhase" TEXT NOT NULL DEFAULT 'products',
    "inboundCursor" TEXT,
    "inboundAttempts" INTEGER NOT NULL DEFAULT 0,
    "inboundFailed" BOOLEAN NOT NULL DEFAULT false,
    "inboundNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inboundLastBuildAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inboundVersion" INTEGER NOT NULL DEFAULT 0,
    "inboundLastError" TEXT,
    "capabilityStatus" TEXT NOT NULL DEFAULT 'unknown',
    "capabilityExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "hasWork" BOOLEAN NOT NULL DEFAULT true,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastServedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resyncRequested" BOOLEAN NOT NULL DEFAULT false,
    "resyncGeneration" INTEGER NOT NULL DEFAULT 0,
    "resyncPhase" TEXT NOT NULL DEFAULT 'products',
    "resyncCursor" TEXT,
    "lastBuildAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "buildAttempts" INTEGER NOT NULL DEFAULT 0,
    "buildNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "buildFailed" BOOLEAN NOT NULL DEFAULT false,
    "buildLastError" TEXT,
    "buildVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliverySyncAccount_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "DeliveryInboundDirtyTarget" (
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryInboundDirtyTarget_pkey" PRIMARY KEY ("accountId","wooId")
);

-- CreateTable
CREATE TABLE "DeliveryEstimateSettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryEstimateSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "leadTimeMin" INTEGER,
    "leadTimeMax" INTEGER,
    "paymentTerms" TEXT,
    "leadTimeDefault" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierItem" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "cost" DECIMAL(10,2) NOT NULL,
    "leadTime" INTEGER,
    "moq" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockWriteOff" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "finalizedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finalizedAt" TIMESTAMP(3),
    "totalCost" DECIMAL(24,4) NOT NULL DEFAULT 0,

    CONSTRAINT "StockWriteOff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockWriteOffItem" (
    "id" TEXT NOT NULL,
    "writeOffId" TEXT NOT NULL,
    "productId" TEXT,
    "variationId" INTEGER,
    "internalProductId" TEXT,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "type" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCostOverride" DECIMAL(16,4),
    "unitCost" DECIMAL(16,4) NOT NULL,
    "totalCost" DECIMAL(24,4) NOT NULL,
    "stockBefore" INTEGER,
    "stockAfter" INTEGER,
    "operationId" TEXT,
    "cascadeState" TEXT NOT NULL DEFAULT 'none',
    "cascadeAttempts" INTEGER NOT NULL DEFAULT 0,
    "cascadeNextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cascadeError" TEXT,

    CONSTRAINT "StockWriteOffItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InternalProduct" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "description" TEXT,
    "stockQuantity" INTEGER NOT NULL DEFAULT 0,
    "cogs" DECIMAL(10,2),
    "miscCosts" JSONB DEFAULT '[]',
    "binLocation" TEXT,
    "mainImage" TEXT,
    "images" JSONB DEFAULT '[]',
    "supplierId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InternalProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BOM" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variationId" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BOM_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BOMItem" (
    "id" TEXT NOT NULL,
    "bomId" TEXT NOT NULL,
    "supplierItemId" TEXT,
    "childProductId" TEXT,
    "childVariationId" INTEGER,
    "internalProductId" TEXT,
    "quantity" DECIMAL(10,4) NOT NULL,
    "wasteFactor" DECIMAL(5,4) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deactivatedReason" TEXT,

    CONSTRAINT "BOMItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BOMDeductionLedger" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "componentType" TEXT NOT NULL,
    "componentId" TEXT NOT NULL,
    "componentName" TEXT NOT NULL,
    "wooId" INTEGER,
    "parentWooId" INTEGER,
    "quantityDeducted" DOUBLE PRECISION NOT NULL,
    "previousStock" DOUBLE PRECISION NOT NULL,
    "newStock" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'EXECUTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rolledBackAt" TIMESTAMP(3),
    "guardedOperationId" TEXT,
    "guardedReversalOperationId" TEXT,

    CONSTRAINT "BOMDeductionLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "orderNumber" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "orderDate" TIMESTAMP(3),
    "expectedDate" TIMESTAMP(3),
    "totalAmount" DECIMAL(10,2),
    "notes" TEXT,
    "trackingNumber" TEXT,
    "trackingLink" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderItem" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "productId" TEXT,
    "supplierItemId" TEXT,
    "variationWooId" INTEGER,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitCost" DECIMAL(10,2) NOT NULL,
    "totalCost" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAccount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT,
    "name" TEXT,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdPerformanceSnapshot" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "spend" DOUBLE PRECISION NOT NULL,
    "revenue" DOUBLE PRECISION NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "conversions" DOUBLE PRECISION NOT NULL,
    "roas" DOUBLE PRECISION NOT NULL,
    "ctr" DOUBLE PRECISION NOT NULL,
    "cpc" DOUBLE PRECISION NOT NULL,
    "cpa" DOUBLE PRECISION NOT NULL,
    "campaignBreakdown" JSONB,
    "deviceBreakdown" JSONB,
    "geoBreakdown" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdPerformanceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "platform" TEXT,
    "campaignId" TEXT,
    "campaignName" TEXT,
    "confidenceScore" INTEGER NOT NULL,
    "confidenceLevel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "implementedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "dismissReason" TEXT,
    "userFeedback" TEXT,
    "outcomeRecordedAt" TIMESTAMP(3),
    "roasBefore" DOUBLE PRECISION,
    "roasAfter" DOUBLE PRECISION,
    "roasChange" DOUBLE PRECISION,
    "wasSuccessful" BOOLEAN,
    "outcomeNotes" TEXT,
    "dataPoints" JSONB,
    "tags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecommendationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingLearning" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "condition" TEXT NOT NULL,
    "recommendation" TEXT NOT NULL,
    "explanation" TEXT,
    "source" TEXT NOT NULL DEFAULT 'user',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPending" BOOLEAN NOT NULL DEFAULT false,
    "appliedCount" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "derivedFromRecommendationIds" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingLearning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAlert" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "platform" TEXT,
    "adAccountId" TEXT,
    "campaignId" TEXT,
    "campaignName" TEXT,
    "data" JSONB,
    "isAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedBy" TEXT,
    "notificationSent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledAdAction" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "adAccountId" TEXT,
    "campaignId" TEXT,
    "campaignName" TEXT,
    "parameters" JSONB NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "executedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "autoExecute" BOOLEAN NOT NULL DEFAULT false,
    "executeAfter" TIMESTAMP(3),
    "maxDailySpend" DOUBLE PRECISION,
    "sourceType" TEXT NOT NULL DEFAULT 'manual',
    "error" TEXT,
    "resultData" JSONB,
    "recommendationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledAdAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdActionLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "executedAt" TIMESTAMP(3) NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdActionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreativeExperiment" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "platform" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "campaignId" TEXT,
    "adGroupId" TEXT,
    "primaryMetric" TEXT NOT NULL DEFAULT 'ctr',
    "minSampleSize" INTEGER NOT NULL DEFAULT 100,
    "confidenceLevel" DOUBLE PRECISION NOT NULL DEFAULT 0.95,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreativeExperiment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreativeVariant" (
    "id" TEXT NOT NULL,
    "experimentId" TEXT NOT NULL,
    "variantLabel" TEXT NOT NULL,
    "isControl" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "headlines" JSONB,
    "descriptions" JSONB,
    "primaryTexts" JSONB,
    "externalAdId" TEXT,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "conversions" INTEGER NOT NULL DEFAULT 0,
    "spend" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ctr" DOUBLE PRECISION,
    "conversionRate" DOUBLE PRECISION,
    "roas" DOUBLE PRECISION,
    "pValue" DOUBLE PRECISION,
    "isSignificant" BOOLEAN NOT NULL DEFAULT false,
    "metricsUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreativeVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExecutiveReport" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "generatedBy" TEXT,
    "metrics" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExecutiveReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooCustomer" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "totalSpent" DECIMAL(10,2) NOT NULL,
    "ordersCount" INTEGER NOT NULL,
    "rawData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WooCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooReview" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "productName" TEXT,
    "reviewer" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "dateCreated" TIMESTAMP(3) NOT NULL,
    "rawData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "reviewerEmail" TEXT,
    "wooCustomerId" TEXT,
    "wooOrderId" TEXT,
    "matchStatus" TEXT,

    CONSTRAINT "WooReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewRequest" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "orderId" TEXT,
    "rating" INTEGER,
    "emailLogId" TEXT,
    "emailMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "metadata" JSONB DEFAULT '{}',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewIngestion" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "reviewRequestId" TEXT,
    "incomingMessageId" TEXT NOT NULL,
    "emailLogId" TEXT,
    "wooReviewId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "errorMessage" TEXT,
    "rawData" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ReviewIngestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooPage" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT,
    "status" TEXT,
    "permalink" TEXT,
    "content" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "seoScore" INTEGER DEFAULT 0,
    "seoData" JSONB DEFAULT '{}',
    "dateCreated" TIMESTAMP(3) NOT NULL,
    "dateModified" TIMESTAMP(3) NOT NULL,
    "rawData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WooPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WooBlogPost" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT,
    "status" TEXT,
    "permalink" TEXT,
    "content" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "seoScore" INTEGER DEFAULT 0,
    "seoData" JSONB DEFAULT '{}',
    "dateCreated" TIMESTAMP(3) NOT NULL,
    "dateModified" TIMESTAMP(3) NOT NULL,
    "rawData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WooBlogPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "channel" "ConversationChannel" NOT NULL DEFAULT 'CHAT',
    "wooCustomerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "snoozedUntil" TIMESTAMP(3),
    "assignedTo" TEXT,
    "visitorToken" TEXT,
    "guestEmail" TEXT,
    "guestName" TEXT,
    "title" TEXT,
    "externalConversationId" TEXT,
    "socialAccountId" TEXT,
    "mergedIntoId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationNote" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "contentType" TEXT NOT NULL DEFAULT 'TEXT',
    "senderType" TEXT NOT NULL,
    "senderId" TEXT,
    "isInternal" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMP(3),
    "deliveryStatus" "MessageDeliveryStatus" NOT NULL DEFAULT 'SENT',
    "deliveryChannel" TEXT,
    "deliveryProvider" TEXT,
    "providerMessageId" TEXT,
    "deliveryError" TEXT,
    "deliveryAttemptedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "clientRequestId" TEXT,
    "emailMessageId" TEXT,
    "scheduledFor" TIMESTAMP(3),
    "scheduledBy" TEXT,
    "attachmentPaths" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageReaction" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageReaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CannedResponse" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "shortcut" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "labelId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CannedResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CannedResponseLabel" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CannedResponseLabel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationLabel" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationLabel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationLabelAssignment" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationLabelAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxMacro" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "color" TEXT DEFAULT '#6366f1',
    "actions" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxMacro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "tokenExpiry" TIMESTAMP(3),
    "metadata" JSONB DEFAULT '{}',
    "webhookSecret" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlockedContact" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT,
    "blockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blockedBy" TEXT,

    CONSTRAINT "BlockedContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HelpCollection" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "slug" TEXT NOT NULL,
    "icon" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HelpArticle" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "excerpt" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpArticle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailTemplate" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT,
    "content" TEXT NOT NULL,
    "designJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingCampaign" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "designJson" JSONB,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "segmentId" TEXT,
    "listId" TEXT,
    "recipientsCount" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "openedCount" INTEGER NOT NULL DEFAULT 0,
    "clickedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingAutomation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "triggerType" TEXT NOT NULL,
    "triggerConfig" JSONB DEFAULT '{}',
    "flowDefinition" JSONB DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PAUSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationStep" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "stepOrder" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "config" JSONB NOT NULL,

    CONSTRAINT "AutomationStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationEnrollment" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooCustomerId" INTEGER,
    "email" TEXT NOT NULL,
    "contextData" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "statusReason" TEXT,
    "currentNodeId" TEXT,
    "lastProcessedNodeId" TEXT,
    "triggerEntityType" TEXT,
    "triggerEntityId" TEXT,
    "dedupeKey" TEXT,
    "nextRunAt" TIMESTAMP(3),
    "enteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "conversionAt" TIMESTAMP(3),
    "convertedOrderId" TEXT,
    "convertedRevenue" DECIMAL(10,2),
    "lastEmailLogId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRunEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "nodeId" TEXT,
    "eventType" TEXT NOT NULL,
    "outcome" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRunEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationGoalEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "goalType" TEXT NOT NULL,
    "orderId" TEXT,
    "revenue" DECIMAL(10,2),
    "attributionWindowHours" INTEGER NOT NULL DEFAULT 168,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationGoalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeneratedCoupon" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "wooCouponId" INTEGER,
    "code" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "discountType" TEXT NOT NULL,
    "description" TEXT,
    "expiresAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "orderId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeneratedCoupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "campaignId" TEXT,
    "campaignType" TEXT,
    "eventType" TEXT NOT NULL,
    "recipientEmail" TEXT,
    "recipientPhone" TEXT,
    "linkUrl" TEXT,
    "orderId" TEXT,
    "revenue" DOUBLE PRECISION,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsSession" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "country" TEXT,
    "city" TEXT,
    "deviceType" TEXT,
    "browser" TEXT,
    "os" TEXT,
    "referrer" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "currentPath" TEXT,
    "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cartValue" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "cartItems" JSONB DEFAULT '[]',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "wooCustomerId" INTEGER,
    "email" TEXT,
    "firstTouchSource" TEXT,
    "firstTouchAt" TIMESTAMP(3),
    "lastTouchSource" TEXT,
    "lastTouchAt" TIMESTAMP(3),
    "totalVisits" INTEGER NOT NULL DEFAULT 1,
    "fpScore" INTEGER,
    "fpScoredAt" TIMESTAMP(3),
    "abandonedNotificationSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalyticsSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsEvent" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "visitId" TEXT,
    "type" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "pageTitle" TEXT,
    "orderId" INTEGER,
    "payload" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsVisit" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "visitNumber" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "referrer" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "deviceType" TEXT,
    "browser" TEXT,
    "os" TEXT,
    "country" TEXT,
    "city" TEXT,
    "pageviews" INTEGER NOT NULL DEFAULT 0,
    "actions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailAccount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "smtpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "smtpHost" TEXT,
    "smtpPort" INTEGER,
    "smtpUsername" TEXT,
    "smtpPassword" TEXT,
    "smtpSecure" BOOLEAN NOT NULL DEFAULT true,
    "imapEnabled" BOOLEAN NOT NULL DEFAULT false,
    "imapHost" TEXT,
    "imapPort" INTEGER,
    "imapUsername" TEXT,
    "imapPassword" TEXT,
    "imapSecure" BOOLEAN NOT NULL DEFAULT true,
    "relayEndpoint" TEXT,
    "relayApiKey" TEXT,
    "relayProfileId" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailSettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "bounceTrackingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "maxSendPerSecond" INTEGER NOT NULL DEFAULT 1,
    "maxSendPerDay" INTEGER NOT NULL DEFAULT 6000,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "emailAccountId" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorMessage" TEXT,
    "errorCode" TEXT,
    "source" TEXT,
    "sourceId" TEXT,
    "messageId" TEXT,
    "trackingId" TEXT,
    "firstOpenedAt" TIMESTAMP(3),
    "openCount" INTEGER NOT NULL DEFAULT 0,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "maxRetries" INTEGER NOT NULL DEFAULT 3,
    "canRetry" BOOLEAN NOT NULL DEFAULT true,
    "lastRetryAt" TIMESTAMP(3),
    "emailPayload" JSONB,
    "emailBodyExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTrackingEvent" (
    "id" TEXT NOT NULL,
    "emailLogId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "linkUrl" TEXT,
    "ipCountry" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageTrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailUnsubscribe" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'MARKETING',
    "reason" TEXT,
    "contactStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailUnsubscribe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailList" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailListMember" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "wooCustomerId" TEXT,
    "isSubscribed" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT,
    "subscribedAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailListMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerSegment" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "criteria" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceSync" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT,
    "audienceName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "memberCount" INTEGER,
    "isLookalike" BOOLEAN NOT NULL DEFAULT false,
    "sourceAudienceId" TEXT,
    "lookalikePercent" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceSync_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportTemplate" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'CUSTOM',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportSchedule" (
    "id" TEXT NOT NULL,
    "reportTemplateId" TEXT,
    "accountId" TEXT NOT NULL,
    "reportType" TEXT NOT NULL DEFAULT 'CUSTOM',
    "frequency" TEXT NOT NULL,
    "dayOfWeek" INTEGER,
    "dayOfMonth" INTEGER,
    "time" TEXT NOT NULL DEFAULT '09:00',
    "emailRecipients" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "source" TEXT DEFAULT 'USER',
    "previousValue" JSONB,
    "validationStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventorySettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "lowStockThresholdDays" INTEGER NOT NULL DEFAULT 14,
    "alertEmails" TEXT[],
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventorySettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceTemplate" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceArtifact" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "layoutHash" TEXT NOT NULL,
    "renderer" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "storagePath" TEXT,
    "mimeType" TEXT DEFAULT 'application/pdf',
    "fileSize" INTEGER,
    "errorMessage" TEXT,
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformCredentials" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "credentials" JSONB NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformCredentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSettings" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'default',
    "registrationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "accountCreationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIPrompt" (
    "id" TEXT NOT NULL,
    "promptId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AIPrompt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountAIPrompt" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "promptId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountAIPrompt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Policy" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'POLICY',
    "category" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "notifyNewMessages" BOOLEAN NOT NULL DEFAULT true,
    "notifyNewOrders" BOOLEAN NOT NULL DEFAULT true,
    "notifyLowStock" BOOLEAN NOT NULL DEFAULT false,
    "notifyDailySummary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdSuggestionContext" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdSuggestionContext_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "channels" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "subscriptionLookup" JSONB,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountBackupSettings" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "frequency" TEXT NOT NULL DEFAULT 'WEEKLY',
    "maxBackups" INTEGER NOT NULL DEFAULT 5,
    "lastBackupAt" TIMESTAMP(3),
    "nextBackupAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountBackupSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredBackup" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "recordCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "type" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredBackup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchConsoleAccount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "siteUrl" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchConsoleAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackedKeyword" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "targetUrl" TEXT,
    "currentPosition" DOUBLE PRECISION DEFAULT 0,
    "currentCtr" DOUBLE PRECISION DEFAULT 0,
    "currentImpressions" INTEGER DEFAULT 0,
    "currentClicks" INTEGER DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "groupId" TEXT,
    "estimatedRevenue" DOUBLE PRECISION DEFAULT 0,
    "estimatedSearchVolume" INTEGER,
    "cannibalizationPages" JSONB,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackedKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeywordRankHistory" (
    "id" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,
    "previousPosition" DOUBLE PRECISION,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "ctr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordRankHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeywordGroup" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KeywordGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
CREATE TABLE "CompetitorKeyword" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "currentPosition" DOUBLE PRECISION,
    "rankingUrl" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompetitorKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorRankHistory" (
    "id" TEXT NOT NULL,
    "competitorKeywordId" TEXT NOT NULL,
    "position" DOUBLE PRECISION,
    "previousPosition" DOUBLE PRECISION,
    "rankingUrl" TEXT,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetitorRankHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrawlerLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "crawlerName" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'unknown',
    "sampleAgent" TEXT,
    "hitCount" INTEGER NOT NULL DEFAULT 1,
    "blockedHitCount" INTEGER NOT NULL DEFAULT 0,
    "date" DATE NOT NULL,
    "country" TEXT,
    "city" TEXT,

    CONSTRAINT "CrawlerLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrawlerRule" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "crawlerName" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'ALLOW',
    "reason" TEXT,
    "blockedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrawlerRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingCarrierAccount" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "carrier" TEXT NOT NULL DEFAULT 'AUSPOST',
    "displayName" TEXT NOT NULL DEFAULT 'Australia Post',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "credentialsEncrypted" TEXT,
    "config" JSONB DEFAULT '{}',
    "senderAddress" JSONB DEFAULT '{}',
    "lastTestedAt" TIMESTAMP(3),
    "lastTestStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingCarrierAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingPackagePreset" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'custom_box',
    "innerLengthMm" INTEGER,
    "innerWidthMm" INTEGER,
    "innerHeightMm" INTEGER,
    "outerLengthMm" INTEGER NOT NULL,
    "outerWidthMm" INTEGER NOT NULL,
    "outerHeightMm" INTEGER NOT NULL,
    "fallbackItemWeightGrams" INTEGER,
    "forcedPackageWeightGrams" INTEGER,
    "packagingWeightGrams" INTEGER NOT NULL DEFAULT 0,
    "maxWeightGrams" INTEGER,
    "selectionPriority" INTEGER NOT NULL DEFAULT 0,
    "carrierProductCode" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingPackagePreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingItemOverride" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "wooProductId" INTEGER NOT NULL,
    "wooVariationId" INTEGER,
    "packagePresetId" TEXT,
    "weightGrams" INTEGER,
    "lengthMm" INTEGER,
    "widthMm" INTEGER,
    "heightMm" INTEGER,
    "packingMode" TEXT NOT NULL DEFAULT 'combine_quantities',
    "dangerousGoods" BOOLEAN NOT NULL DEFAULT false,
    "fragile" BOOLEAN NOT NULL DEFAULT false,
    "customsDescription" TEXT,
    "countryOfOrigin" TEXT,
    "hsCode" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingItemOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingShipmentDraft" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT,
    "wooOrderId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "readinessStatus" TEXT NOT NULL DEFAULT 'pending',
    "readinessErrors" JSONB DEFAULT '[]',
    "selectedPackagePresetId" TEXT,
    "packageSelectionConfidence" TEXT,
    "packageSelectionReason" TEXT,
    "manualOuterLengthMm" INTEGER,
    "manualOuterWidthMm" INTEGER,
    "manualOuterHeightMm" INTEGER,
    "manualWeightGrams" INTEGER,
    "addressValidationStatus" TEXT NOT NULL DEFAULT 'pending',
    "addressValidationErrors" JSONB DEFAULT '[]',
    "correctedAddress" JSONB DEFAULT '{}',
    "selectedServiceCode" TEXT,
    "selectedPrintStationId" TEXT,
    "lastRateRequest" JSONB DEFAULT '{}',
    "lastRateResponse" JSONB DEFAULT '{}',
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingShipmentDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingLabel" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT,
    "wooOrderId" INTEGER NOT NULL,
    "carrier" TEXT NOT NULL DEFAULT 'AUSPOST',
    "carrierAccountId" TEXT,
    "carrierShipmentId" TEXT,
    "carrierLabelId" TEXT,
    "trackingNumber" TEXT,
    "trackingUrl" TEXT,
    "latestTrackingStatus" TEXT,
    "latestTrackingSummary" TEXT,
    "trackingSyncedAt" TIMESTAMP(3),
    "serviceCode" TEXT,
    "serviceName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'created',
    "labelFormat" TEXT NOT NULL DEFAULT 'PDF',
    "labelFilePath" TEXT,
    "labelStoredUntil" TIMESTAMP(3),
    "costAmount" DECIMAL(10,2),
    "costCurrency" TEXT DEFAULT 'AUD',
    "requestSnapshot" JSONB DEFAULT '{}',
    "responseSnapshot" JSONB DEFAULT '{}',
    "errorMessage" TEXT,
    "createdByUserId" TEXT,
    "printedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingLabel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingTrackingEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "carrier" TEXT NOT NULL DEFAULT 'AUSPOST',
    "trackingNumber" TEXT,
    "eventCode" TEXT,
    "normalizedMilestone" TEXT,
    "normalizedState" TEXT,
    "status" TEXT,
    "description" TEXT,
    "location" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "automationDispatchedAt" TIMESTAMP(3),
    "automationTriggerType" TEXT,
    "rawEvent" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShippingTrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingAutomationDispatch" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "trackingEventId" TEXT NOT NULL,
    "triggerType" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'dispatched',
    "errorMessage" TEXT,
    "dispatchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShippingAutomationDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingPrintStation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stationTokenHash" TEXT NOT NULL,
    "tokenRotatedAt" TIMESTAMP(3),
    "agentVersion" TEXT,
    "minimumSupportedVersion" TEXT,
    "status" TEXT NOT NULL DEFAULT 'offline',
    "lastSeenAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "lastErrorMessage" TEXT,
    "defaultPrinterName" TEXT,
    "capabilities" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingPrintStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingPrintJob" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "printStationId" TEXT,
    "printerName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "reassignedFromStationId" TEXT,
    "requestedByUserId" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pickedUpAt" TIMESTAMP(3),
    "printedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingPrintJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingAuditEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT,
    "labelId" TEXT,
    "draftId" TEXT,
    "userId" TEXT,
    "eventType" TEXT NOT NULL,
    "beforeSnapshot" JSONB DEFAULT '{}',
    "afterSnapshot" JSONB DEFAULT '{}',
    "metadata" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShippingAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingCarrierTransaction" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "carrier" TEXT NOT NULL DEFAULT 'AUSPOST',
    "carrierAccountId" TEXT,
    "transactionId" TEXT NOT NULL,
    "transactionDate" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "trackingNumber" TEXT,
    "carrierShipmentId" TEXT,
    "serviceCode" TEXT,
    "serviceName" TEXT,
    "amount" DECIMAL(10,2),
    "taxAmount" DECIMAL(10,2),
    "currency" TEXT DEFAULT 'AUD',
    "paymentMethod" TEXT,
    "status" TEXT,
    "rawTransaction" JSONB DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingCarrierTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebVitalSample" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "rating" TEXT NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "pageType" TEXT NOT NULL DEFAULT 'other',
    "device" TEXT NOT NULL DEFAULT 'desktop',
    "effectiveType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebVitalSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogDefaults" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "priceTaxBasis" "WholesaleTaxBasis" NOT NULL,
    "gstRate" DECIMAL(7,4) NOT NULL,
    "termsDocument" JSONB NOT NULL,
    "confidentialityNotice" TEXT NOT NULL,
    "privacyNotice" TEXT NOT NULL,
    "setupChecklist" JSONB NOT NULL,
    "version" TEXT NOT NULL,
    "termsHash" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogDefaults_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleBrandProfile" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "logoUrl" TEXT,
    "primaryColor" TEXT,
    "accentColor" TEXT,
    "headingFont" TEXT,
    "bodyFont" TEXT,
    "businessDetails" JSONB NOT NULL,
    "importSources" JSONB NOT NULL,
    "importedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleBrandProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleProductProfile" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "notesDocument" JSONB,
    "personalisationTypes" "WholesalePersonalisationType"[],
    "imageUrl" TEXT,
    "priceTaxBasis" "WholesaleTaxBasis" NOT NULL,
    "priceSetVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleProductProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesalePriceTier" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "minimumQuantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,4),
    "isPoa" BOOLEAN NOT NULL DEFAULT false,
    "leadTimeDays" INTEGER,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesalePriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publicTitle" TEXT NOT NULL,
    "subtitle" TEXT,
    "coverText" TEXT,
    "pricesIncludeTax" BOOLEAN NOT NULL,
    "supplementaryPriceNotice" TEXT,
    "brandingOverrides" JSONB NOT NULL,
    "paymentCallout" JSONB NOT NULL,
    "termsSections" JSONB NOT NULL,
    "footerDetails" JSONB NOT NULL,
    "defaultsVersion" TEXT NOT NULL,
    "status" "WholesaleCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogProduct" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "catalogId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "categoryKey" TEXT,
    "categoryLabel" TEXT,
    "categorySortOrder" INTEGER NOT NULL DEFAULT 0,
    "isSuspended" BOOLEAN NOT NULL DEFAULT false,
    "suspensionReason" "WholesaleCatalogSuspensionReason",
    "suspendedAt" TIMESTAMP(3),
    "restoreAllowed" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogRevision" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "catalogId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WholesaleCatalogRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogGeneration" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "catalogId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "retryOfId" TEXT,
    "status" "WholesaleCatalogGenerationStatus" NOT NULL DEFAULT 'QUEUED',
    "versionNumber" INTEGER,
    "progressStage" TEXT,
    "progressPercent" INTEGER NOT NULL DEFAULT 0,
    "cancelRequestedAt" TIMESTAMP(3),
    "masterFilePath" TEXT,
    "basePagesPath" TEXT,
    "fileSize" INTEGER,
    "pageCount" INTEGER,
    "productCount" INTEGER NOT NULL,
    "inputSnapshot" JSONB NOT NULL,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvalNote" TEXT,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "originalGeneratedAt" TIMESTAMP(3),
    "validityArtifactStatus" "WholesaleCatalogValidityArtifactStatus" NOT NULL DEFAULT 'CURRENT',
    "validityRevision" INTEGER NOT NULL DEFAULT 1,
    "staleAt" TIMESTAMP(3),
    "staleReasons" JSONB,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogShare" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "catalogId" TEXT NOT NULL,
    "generationId" TEXT NOT NULL,
    "customerId" TEXT,
    "createdById" TEXT NOT NULL,
    "customerSnapshot" JSONB NOT NULL,
    "tokenHash" TEXT,
    "passwordHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "artifactStatus" "WholesaleCatalogShareArtifactStatus" NOT NULL DEFAULT 'QUEUED',
    "artifactError" TEXT,
    "personalizedPdfPath" TEXT,
    "personalizedPagesPath" TEXT,
    "personalizedFileName" TEXT,
    "confidentialityTextSnapshot" TEXT NOT NULL,
    "confidentialityHash" TEXT NOT NULL,
    "privacyNoticeSnapshot" TEXT NOT NULL,
    "emailedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogViewer" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "firstAccessedAt" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "confidentialityAcceptedAt" TIMESTAMP(3),
    "acceptedConfidentialityText" TEXT,
    "acceptedConfidentialityHash" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogViewer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogViewerSession" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "viewerId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "deviceSummary" TEXT,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WholesaleCatalogViewerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WholesaleCatalogAccessLog" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "viewerId" TEXT,
    "sessionId" TEXT,
    "eventType" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "pageNumber" INTEGER,
    "isScanner" BOOLEAN NOT NULL DEFAULT false,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WholesaleCatalogAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_token_key" ON "RefreshToken"("token");

-- CreateIndex
CREATE INDEX "WebhookDelivery_accountId_status_idx" ON "WebhookDelivery"("accountId", "status");

-- CreateIndex
CREATE INDEX "WebhookDelivery_accountId_receivedAt_idx" ON "WebhookDelivery"("accountId", "receivedAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_receivedAt_idx" ON "WebhookDelivery"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "ConversionDelivery_accountId_status_idx" ON "ConversionDelivery"("accountId", "status");

-- CreateIndex
CREATE INDEX "ConversionDelivery_accountId_platform_createdAt_idx" ON "ConversionDelivery"("accountId", "platform", "createdAt");

-- CreateIndex
CREATE INDEX "ConversionDelivery_eventId_idx" ON "ConversionDelivery"("eventId");

-- CreateIndex
CREATE INDEX "ConversionEventReceipt_createdAt_idx" ON "ConversionEventReceipt"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConversionEventReceipt_accountId_eventId_key" ON "ConversionEventReceipt"("accountId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountRateLimit_accountId_key" ON "AccountRateLimit"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsSettings_accountId_key" ON "SmsSettings"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "SmsLog_messageId_key" ON "SmsLog"("messageId");

-- CreateIndex
CREATE INDEX "SmsLog_accountId_createdAt_idx" ON "SmsLog"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsLog_accountId_status_idx" ON "SmsLog"("accountId", "status");

-- CreateIndex
CREATE INDEX "SmsLog_source_sourceId_idx" ON "SmsLog"("source", "sourceId");

-- CreateIndex
CREATE INDEX "Notification_accountId_isRead_idx" ON "Notification"("accountId", "isRead");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "NotificationRead_accountId_userId_readAt_idx" ON "NotificationRead"("accountId", "userId", "readAt" DESC);

-- CreateIndex
CREATE INDEX "NotificationRead_notificationId_idx" ON "NotificationRead"("notificationId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationRead_notificationId_userId_key" ON "NotificationRead"("notificationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountUser_userId_accountId_key" ON "AccountUser"("userId", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountRole_accountId_name_key" ON "AccountRole"("accountId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AccountFeature_accountId_featureKey_key" ON "AccountFeature"("accountId", "featureKey");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetDefinition_key_key" ON "WidgetDefinition"("key");

-- CreateIndex
CREATE UNIQUE INDEX "SyncState_accountId_entityType_key" ON "SyncState"("accountId", "entityType");

-- CreateIndex
CREATE INDEX "SyncLog_accountId_startedAt_idx" ON "SyncLog"("accountId", "startedAt");

-- CreateIndex
CREATE INDEX "SyncLog_accountId_entityType_status_idx" ON "SyncLog"("accountId", "entityType", "status");

-- CreateIndex
CREATE INDEX "SyncSchedule_enabled_nextRunAt_idx" ON "SyncSchedule"("enabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncSchedule_accountId_entityType_key" ON "SyncSchedule"("accountId", "entityType");

-- CreateIndex
CREATE INDEX "WooOrder_accountId_dateCreated_idx" ON "WooOrder"("accountId", "dateCreated");

-- CreateIndex
CREATE INDEX "WooOrder_accountId_status_dateCreated_idx" ON "WooOrder"("accountId", "status", "dateCreated" DESC);

-- CreateIndex
CREATE INDEX "WooOrder_accountId_billingEmail_idx" ON "WooOrder"("accountId", "billingEmail");

-- CreateIndex
CREATE INDEX "WooOrder_accountId_wooCustomerId_idx" ON "WooOrder"("accountId", "wooCustomerId");

-- CreateIndex
CREATE INDEX "WooOrder_accountId_updatedAt_idx" ON "WooOrder"("accountId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WooOrder_accountId_wooId_key" ON "WooOrder"("accountId", "wooId");

-- CreateIndex
CREATE INDEX "WooProduct_accountId_sku_idx" ON "WooProduct"("accountId", "sku");

-- CreateIndex
CREATE INDEX "WooProduct_accountId_id_idx" ON "WooProduct"("accountId", "id");

-- CreateIndex
CREATE INDEX "WooProduct_accountId_stockStatus_idx" ON "WooProduct"("accountId", "stockStatus");

-- CreateIndex
CREATE INDEX "WooProduct_accountId_status_catalogVisibility_dateCreated_idx" ON "WooProduct"("accountId", "status", "catalogVisibility", "dateCreated" DESC);

-- CreateIndex
CREATE INDEX "WooProduct_accountId_updatedAt_idx" ON "WooProduct"("accountId", "updatedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "WooProduct_accountId_wooId_key" ON "WooProduct"("accountId", "wooId");

-- CreateIndex
CREATE INDEX "ProductVariation_supplierId_idx" ON "ProductVariation"("supplierId");

-- CreateIndex
CREATE INDEX "ProductVariation_productId_stockStatus_idx" ON "ProductVariation"("productId", "stockStatus");

-- CreateIndex
CREATE INDEX "ProductVariation_productId_updatedAt_idx" ON "ProductVariation"("productId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductVariation_productId_wooId_key" ON "ProductVariation"("productId", "wooId");

-- CreateIndex
CREATE INDEX "ReceiptAccount_capability_due_idx" ON "ReceiptAccount"("capability", "capabilityNextAttemptAt", "lastServedAt");

-- CreateIndex
CREATE INDEX "ReceiptAccount_control_due_idx" ON "ReceiptAccount"("controlAction", "controlNextAttemptAt");

-- CreateIndex
CREATE INDEX "ReceiptLegacyWork_accountId_state_idx" ON "ReceiptLegacyWork"("accountId", "state");

-- CreateIndex
CREATE INDEX "ReceiptLegacyWork_state_nextAttemptAt_idx" ON "ReceiptLegacyWork"("state", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ReceiptOwner_parked_nextAttemptAt_idx" ON "ReceiptOwner"("parked", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ReceiptCycle_accountId_purchaseOrderId_active_idx" ON "ReceiptCycle"("accountId", "purchaseOrderId", "active");

-- CreateIndex
CREATE INDEX "ReceiptOperation_state_nextAttemptAt_idx" ON "ReceiptOperation"("state", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ReceiptOperation_accountId_state_idx" ON "ReceiptOperation"("accountId", "state");

-- CreateIndex
CREATE INDEX "ReceiptOperation_cascadeState_cascadeNextAttemptAt_idx" ON "ReceiptOperation"("cascadeState", "cascadeNextAttemptAt");

-- CreateIndex
CREATE INDEX "ReceiptOperation_accountId_purchaseOrderId_idx" ON "ReceiptOperation"("accountId", "purchaseOrderId");

-- CreateIndex
CREATE INDEX "ReceiptOperation_cycleId_idx" ON "ReceiptOperation"("cycleId");

-- CreateIndex
CREATE UNIQUE INDEX "ReceiptOperation_accountId_stockOwnerWooId_sequence_key" ON "ReceiptOperation"("accountId", "stockOwnerWooId", "sequence");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_accountId_idx" ON "DeliveryInputSync"("accountId");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_accountId_status_nextAttemptAt_idx" ON "DeliveryInputSync"("accountId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_accountId_scope_id_idx" ON "DeliveryInputSync"("accountId", "scope", "id");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_attention_idx" ON "DeliveryInputSync"("accountId", "status", "id");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_dispatch_account_idx" ON "DeliveryInputSync"("accountId", "status", "priority", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_status_priority_nextAttemptAt_idx" ON "DeliveryInputSync"("status", "priority", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "DeliveryInputSync_inbound_renew_idx" ON "DeliveryInputSync"("scope", "status", "inboundRenewAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryInputSync_accountId_scope_entityId_key" ON "DeliveryInputSync"("accountId", "scope", "entityId");

-- CreateIndex
CREATE INDEX "DeliverySyncAccount_dispatch_idx" ON "DeliverySyncAccount"("hasWork", "capabilityStatus", "nextAttemptAt", "lastServedAt");

-- CreateIndex
CREATE INDEX "DeliverySyncAccount_resyncRequested_lastBuildAt_idx" ON "DeliverySyncAccount"("resyncRequested", "lastBuildAt");

-- CreateIndex
CREATE INDEX "DeliverySyncAccount_build_due_idx" ON "DeliverySyncAccount"("resyncRequested", "buildFailed", "buildNextAttemptAt", "lastBuildAt");

-- CreateIndex
CREATE INDEX "DeliverySyncAccount_inbound_due_idx" ON "DeliverySyncAccount"("inboundRequested", "inboundFailed", "inboundNextAttemptAt", "inboundLastBuildAt");

-- CreateIndex
CREATE INDEX "DeliveryInboundDirtyTarget_accountId_createdAt_wooId_idx" ON "DeliveryInboundDirtyTarget"("accountId", "createdAt", "wooId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryEstimateSettings_accountId_key" ON "DeliveryEstimateSettings"("accountId");

-- CreateIndex
CREATE INDEX "Supplier_accountId_idx" ON "Supplier"("accountId");

-- CreateIndex
CREATE INDEX "StockWriteOff_accountId_status_finalizedAt_idx" ON "StockWriteOff"("accountId", "status", "finalizedAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockWriteOff_accountId_reference_key" ON "StockWriteOff"("accountId", "reference");

-- CreateIndex
CREATE INDEX "StockWriteOffItem_writeOffId_idx" ON "StockWriteOffItem"("writeOffId");

-- CreateIndex
CREATE INDEX "StockWriteOffItem_cascadeState_cascadeNextAttemptAt_idx" ON "StockWriteOffItem"("cascadeState", "cascadeNextAttemptAt");

-- CreateIndex
CREATE INDEX "InternalProduct_accountId_idx" ON "InternalProduct"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "InternalProduct_accountId_sku_key" ON "InternalProduct"("accountId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "BOM_productId_variationId_key" ON "BOM"("productId", "variationId");

-- CreateIndex
CREATE INDEX "BOMItem_bomId_isActive_idx" ON "BOMItem"("bomId", "isActive");

-- CreateIndex
CREATE INDEX "BOMItem_childProductId_isActive_idx" ON "BOMItem"("childProductId", "isActive");

-- CreateIndex
CREATE INDEX "BOMItem_internalProductId_isActive_idx" ON "BOMItem"("internalProductId", "isActive");

-- CreateIndex
CREATE INDEX "BOMItem_deactivatedReason_idx" ON "BOMItem"("deactivatedReason");

-- CreateIndex
CREATE INDEX "BOMDeductionLedger_accountId_orderId_idx" ON "BOMDeductionLedger"("accountId", "orderId");

-- CreateIndex
CREATE INDEX "BOMDeductionLedger_status_idx" ON "BOMDeductionLedger"("status");

-- CreateIndex
CREATE INDEX "PurchaseOrder_accountId_status_idx" ON "PurchaseOrder"("accountId", "status");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_productId_purchaseOrderId_idx" ON "PurchaseOrderItem"("productId", "purchaseOrderId");

-- CreateIndex
CREATE INDEX "AdAccount_accountId_idx" ON "AdAccount"("accountId");

-- CreateIndex
CREATE INDEX "AdPerformanceSnapshot_accountId_date_idx" ON "AdPerformanceSnapshot"("accountId", "date");

-- CreateIndex
CREATE INDEX "AdPerformanceSnapshot_adAccountId_date_idx" ON "AdPerformanceSnapshot"("adAccountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AdPerformanceSnapshot_adAccountId_date_key" ON "AdPerformanceSnapshot"("adAccountId", "date");

-- CreateIndex
CREATE INDEX "RecommendationLog_accountId_createdAt_idx" ON "RecommendationLog"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "RecommendationLog_accountId_status_idx" ON "RecommendationLog"("accountId", "status");

-- CreateIndex
CREATE INDEX "RecommendationLog_recommendationId_idx" ON "RecommendationLog"("recommendationId");

-- CreateIndex
CREATE INDEX "MarketingLearning_accountId_isActive_idx" ON "MarketingLearning"("accountId", "isActive");

-- CreateIndex
CREATE INDEX "MarketingLearning_accountId_isPending_idx" ON "MarketingLearning"("accountId", "isPending");

-- CreateIndex
CREATE INDEX "AdAlert_accountId_createdAt_idx" ON "AdAlert"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "AdAlert_accountId_isAcknowledged_idx" ON "AdAlert"("accountId", "isAcknowledged");

-- CreateIndex
CREATE INDEX "AdAlert_accountId_type_createdAt_idx" ON "AdAlert"("accountId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "ScheduledAdAction_accountId_status_idx" ON "ScheduledAdAction"("accountId", "status");

-- CreateIndex
CREATE INDEX "ScheduledAdAction_scheduledFor_status_idx" ON "ScheduledAdAction"("scheduledFor", "status");

-- CreateIndex
CREATE INDEX "ScheduledAdAction_autoExecute_status_scheduledFor_idx" ON "ScheduledAdAction"("autoExecute", "status", "scheduledFor");

-- CreateIndex
CREATE INDEX "AdActionLog_accountId_executedAt_idx" ON "AdActionLog"("accountId", "executedAt");

-- CreateIndex
CREATE INDEX "AdActionLog_campaignId_idx" ON "AdActionLog"("campaignId");

-- CreateIndex
CREATE INDEX "CreativeExperiment_accountId_status_idx" ON "CreativeExperiment"("accountId", "status");

-- CreateIndex
CREATE INDEX "CreativeExperiment_adAccountId_status_idx" ON "CreativeExperiment"("adAccountId", "status");

-- CreateIndex
CREATE INDEX "CreativeVariant_experimentId_status_idx" ON "CreativeVariant"("experimentId", "status");

-- CreateIndex
CREATE INDEX "ExecutiveReport_accountId_createdAt_idx" ON "ExecutiveReport"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "WooCustomer_accountId_email_idx" ON "WooCustomer"("accountId", "email");

-- CreateIndex
CREATE INDEX "WooCustomer_accountId_updatedAt_idx" ON "WooCustomer"("accountId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WooCustomer_accountId_wooId_key" ON "WooCustomer"("accountId", "wooId");

-- CreateIndex
CREATE INDEX "WooReview_accountId_status_idx" ON "WooReview"("accountId", "status");

-- CreateIndex
CREATE INDEX "WooReview_accountId_rating_idx" ON "WooReview"("accountId", "rating");

-- CreateIndex
CREATE INDEX "WooReview_accountId_dateCreated_idx" ON "WooReview"("accountId", "dateCreated" DESC);

-- CreateIndex
CREATE INDEX "WooReview_accountId_updatedAt_idx" ON "WooReview"("accountId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WooReview_accountId_wooId_key" ON "WooReview"("accountId", "wooId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRequest_token_key" ON "ReviewRequest"("token");

-- CreateIndex
CREATE INDEX "ReviewRequest_accountId_email_idx" ON "ReviewRequest"("accountId", "email");

-- CreateIndex
CREATE INDEX "ReviewRequest_accountId_productId_idx" ON "ReviewRequest"("accountId", "productId");

-- CreateIndex
CREATE INDEX "ReviewRequest_accountId_status_idx" ON "ReviewRequest"("accountId", "status");

-- CreateIndex
CREATE INDEX "ReviewRequest_accountId_expiresAt_idx" ON "ReviewRequest"("accountId", "expiresAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_accountId_emailMessageId_idx" ON "ReviewRequest"("accountId", "emailMessageId");

-- CreateIndex
CREATE INDEX "ReviewIngestion_accountId_status_idx" ON "ReviewIngestion"("accountId", "status");

-- CreateIndex
CREATE INDEX "ReviewIngestion_reviewRequestId_idx" ON "ReviewIngestion"("reviewRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewIngestion_accountId_incomingMessageId_key" ON "ReviewIngestion"("accountId", "incomingMessageId");

-- CreateIndex
CREATE INDEX "WooPage_accountId_status_idx" ON "WooPage"("accountId", "status");

-- CreateIndex
CREATE INDEX "WooPage_accountId_dateModified_idx" ON "WooPage"("accountId", "dateModified" DESC);

-- CreateIndex
CREATE INDEX "WooPage_accountId_updatedAt_idx" ON "WooPage"("accountId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WooPage_accountId_wooId_key" ON "WooPage"("accountId", "wooId");

-- CreateIndex
CREATE INDEX "WooBlogPost_accountId_status_idx" ON "WooBlogPost"("accountId", "status");

-- CreateIndex
CREATE INDEX "WooBlogPost_accountId_dateModified_idx" ON "WooBlogPost"("accountId", "dateModified" DESC);

-- CreateIndex
CREATE INDEX "WooBlogPost_accountId_updatedAt_idx" ON "WooBlogPost"("accountId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WooBlogPost_accountId_wooId_key" ON "WooBlogPost"("accountId", "wooId");

-- CreateIndex
CREATE INDEX "Conversation_accountId_status_idx" ON "Conversation"("accountId", "status");

-- CreateIndex
CREATE INDEX "Conversation_accountId_channel_idx" ON "Conversation"("accountId", "channel");

-- CreateIndex
CREATE INDEX "Conversation_accountId_status_updatedAt_idx" ON "Conversation"("accountId", "status", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "Conversation_accountId_isRead_idx" ON "Conversation"("accountId", "isRead");

-- CreateIndex
CREATE INDEX "Conversation_accountId_assignedTo_idx" ON "Conversation"("accountId", "assignedTo");

-- CreateIndex
CREATE INDEX "Conversation_visitorToken_idx" ON "Conversation"("visitorToken");

-- CreateIndex
CREATE INDEX "Conversation_externalConversationId_idx" ON "Conversation"("externalConversationId");

-- CreateIndex
CREATE INDEX "Conversation_accountId_mergedIntoId_idx" ON "Conversation"("accountId", "mergedIntoId");

-- CreateIndex
CREATE INDEX "ConversationNote_conversationId_idx" ON "ConversationNote"("conversationId");

-- CreateIndex
CREATE INDEX "Message_scheduledFor_idx" ON "Message"("scheduledFor");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_clientRequestId_key" ON "Message"("conversationId", "clientRequestId");

-- CreateIndex
CREATE INDEX "MessageReaction_messageId_idx" ON "MessageReaction"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageReaction_messageId_userId_emoji_key" ON "MessageReaction"("messageId", "userId", "emoji");

-- CreateIndex
CREATE INDEX "CannedResponse_accountId_labelId_idx" ON "CannedResponse"("accountId", "labelId");

-- CreateIndex
CREATE UNIQUE INDEX "CannedResponse_accountId_shortcut_key" ON "CannedResponse"("accountId", "shortcut");

-- CreateIndex
CREATE INDEX "CannedResponseLabel_accountId_idx" ON "CannedResponseLabel"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "CannedResponseLabel_accountId_name_key" ON "CannedResponseLabel"("accountId", "name");

-- CreateIndex
CREATE INDEX "ConversationLabel_accountId_idx" ON "ConversationLabel"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationLabel_accountId_name_key" ON "ConversationLabel"("accountId", "name");

-- CreateIndex
CREATE INDEX "ConversationLabelAssignment_conversationId_idx" ON "ConversationLabelAssignment"("conversationId");

-- CreateIndex
CREATE INDEX "ConversationLabelAssignment_labelId_idx" ON "ConversationLabelAssignment"("labelId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationLabelAssignment_conversationId_labelId_key" ON "ConversationLabelAssignment"("conversationId", "labelId");

-- CreateIndex
CREATE INDEX "InboxMacro_accountId_idx" ON "InboxMacro"("accountId");

-- CreateIndex
CREATE INDEX "SocialAccount_accountId_idx" ON "SocialAccount"("accountId");

-- CreateIndex
CREATE INDEX "SocialAccount_platform_externalId_idx" ON "SocialAccount"("platform", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_accountId_platform_externalId_key" ON "SocialAccount"("accountId", "platform", "externalId");

-- CreateIndex
CREATE INDEX "BlockedContact_accountId_idx" ON "BlockedContact"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "BlockedContact_accountId_email_key" ON "BlockedContact"("accountId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "HelpCollection_slug_key" ON "HelpCollection"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "HelpArticle_slug_key" ON "HelpArticle"("slug");

-- CreateIndex
CREATE INDEX "HelpArticle_collectionId_idx" ON "HelpArticle"("collectionId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailTemplate_accountId_name_key" ON "EmailTemplate"("accountId", "name");

-- CreateIndex
CREATE INDEX "MarketingCampaign_accountId_status_idx" ON "MarketingCampaign"("accountId", "status");

-- CreateIndex
CREATE INDEX "MarketingCampaign_accountId_scheduledAt_idx" ON "MarketingCampaign"("accountId", "scheduledAt");

-- CreateIndex
CREATE INDEX "AutomationEnrollment_automationId_status_nextRunAt_idx" ON "AutomationEnrollment"("automationId", "status", "nextRunAt");

-- CreateIndex
CREATE INDEX "AutomationEnrollment_accountId_status_nextRunAt_idx" ON "AutomationEnrollment"("accountId", "status", "nextRunAt");

-- CreateIndex
CREATE INDEX "AutomationEnrollment_accountId_email_status_idx" ON "AutomationEnrollment"("accountId", "email", "status");

-- CreateIndex
CREATE INDEX "AutomationEnrollment_accountId_triggerEntityType_triggerEnt_idx" ON "AutomationEnrollment"("accountId", "triggerEntityType", "triggerEntityId");

-- CreateIndex
CREATE INDEX "AutomationEnrollment_accountId_dedupeKey_idx" ON "AutomationEnrollment"("accountId", "dedupeKey");

-- CreateIndex
CREATE INDEX "AutomationRunEvent_accountId_automationId_createdAt_idx" ON "AutomationRunEvent"("accountId", "automationId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRunEvent_accountId_enrollmentId_createdAt_idx" ON "AutomationRunEvent"("accountId", "enrollmentId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRunEvent_automationId_nodeId_createdAt_idx" ON "AutomationRunEvent"("automationId", "nodeId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationGoalEvent_accountId_automationId_createdAt_idx" ON "AutomationGoalEvent"("accountId", "automationId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationGoalEvent_accountId_enrollmentId_createdAt_idx" ON "AutomationGoalEvent"("accountId", "enrollmentId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationGoalEvent_accountId_orderId_idx" ON "AutomationGoalEvent"("accountId", "orderId");

-- CreateIndex
CREATE INDEX "GeneratedCoupon_accountId_automationId_createdAt_idx" ON "GeneratedCoupon"("accountId", "automationId", "createdAt");

-- CreateIndex
CREATE INDEX "GeneratedCoupon_accountId_enrollmentId_createdAt_idx" ON "GeneratedCoupon"("accountId", "enrollmentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GeneratedCoupon_accountId_code_key" ON "GeneratedCoupon"("accountId", "code");

-- CreateIndex
CREATE INDEX "CampaignEvent_accountId_campaignId_idx" ON "CampaignEvent"("accountId", "campaignId");

-- CreateIndex
CREATE INDEX "CampaignEvent_accountId_eventType_createdAt_idx" ON "CampaignEvent"("accountId", "eventType", "createdAt");

-- CreateIndex
CREATE INDEX "CampaignEvent_recipientEmail_createdAt_idx" ON "CampaignEvent"("recipientEmail", "createdAt");

-- CreateIndex
CREATE INDEX "AnalyticsSession_accountId_lastActiveAt_idx" ON "AnalyticsSession"("accountId", "lastActiveAt");

-- CreateIndex
CREATE INDEX "AnalyticsSession_accountId_cartValue_idx" ON "AnalyticsSession"("accountId", "cartValue");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsSession_accountId_visitorId_key" ON "AnalyticsSession"("accountId", "visitorId");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_sessionId_idx" ON "AnalyticsEvent"("sessionId");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_sessionId_type_idx" ON "AnalyticsEvent"("sessionId", "type");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_visitId_idx" ON "AnalyticsEvent"("visitId");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_createdAt_idx" ON "AnalyticsEvent"("createdAt");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_type_createdAt_idx" ON "AnalyticsEvent"("type", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AnalyticsEvent_orderId_idx" ON "AnalyticsEvent"("orderId");

-- CreateIndex
CREATE INDEX "AnalyticsVisit_sessionId_startedAt_idx" ON "AnalyticsVisit"("sessionId", "startedAt");

-- CreateIndex
CREATE INDEX "EmailAccount_accountId_idx" ON "EmailAccount"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailSettings_accountId_key" ON "EmailSettings"("accountId");

-- CreateIndex
CREATE INDEX "EmailSettings_accountId_idx" ON "EmailSettings"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailLog_trackingId_key" ON "EmailLog"("trackingId");

-- CreateIndex
CREATE INDEX "EmailLog_accountId_createdAt_idx" ON "EmailLog"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailLog_emailAccountId_idx" ON "EmailLog"("emailAccountId");

-- CreateIndex
CREATE INDEX "EmailLog_trackingId_idx" ON "EmailLog"("trackingId");

-- CreateIndex
CREATE INDEX "EmailLog_status_canRetry_idx" ON "EmailLog"("status", "canRetry");

-- CreateIndex
CREATE INDEX "EmailLog_emailBodyExpiresAt_idx" ON "EmailLog"("emailBodyExpiresAt");

-- CreateIndex
CREATE INDEX "MessageTrackingEvent_emailLogId_idx" ON "MessageTrackingEvent"("emailLogId");

-- CreateIndex
CREATE INDEX "EmailUnsubscribe_accountId_idx" ON "EmailUnsubscribe"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailUnsubscribe_accountId_email_key" ON "EmailUnsubscribe"("accountId", "email");

-- CreateIndex
CREATE INDEX "EmailList_accountId_isActive_idx" ON "EmailList"("accountId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "EmailList_accountId_name_key" ON "EmailList"("accountId", "name");

-- CreateIndex
CREATE INDEX "EmailListMember_accountId_email_idx" ON "EmailListMember"("accountId", "email");

-- CreateIndex
CREATE INDEX "EmailListMember_accountId_listId_isSubscribed_idx" ON "EmailListMember"("accountId", "listId", "isSubscribed");

-- CreateIndex
CREATE UNIQUE INDEX "EmailListMember_listId_email_key" ON "EmailListMember"("listId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerSegment_accountId_name_key" ON "CustomerSegment"("accountId", "name");

-- CreateIndex
CREATE INDEX "AudienceSync_accountId_platform_idx" ON "AudienceSync"("accountId", "platform");

-- CreateIndex
CREATE INDEX "AudienceSync_adAccountId_idx" ON "AudienceSync"("adAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceSync_accountId_segmentId_platform_adAccountId_key" ON "AudienceSync"("accountId", "segmentId", "platform", "adAccountId");

-- CreateIndex
CREATE INDEX "ReportTemplate_accountId_idx" ON "ReportTemplate"("accountId");

-- CreateIndex
CREATE INDEX "ReportSchedule_accountId_idx" ON "ReportSchedule"("accountId");

-- CreateIndex
CREATE INDEX "AuditLog_accountId_resource_resourceId_idx" ON "AuditLog"("accountId", "resource", "resourceId");

-- CreateIndex
CREATE INDEX "AuditLog_accountId_createdAt_idx" ON "AuditLog"("accountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InventorySettings_accountId_key" ON "InventorySettings"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceTemplate_accountId_name_key" ON "InvoiceTemplate"("accountId", "name");

-- CreateIndex
CREATE INDEX "InvoiceArtifact_accountId_orderId_status_idx" ON "InvoiceArtifact"("accountId", "orderId", "status");

-- CreateIndex
CREATE INDEX "InvoiceArtifact_accountId_generatedAt_idx" ON "InvoiceArtifact"("accountId", "generatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceArtifact_accountId_orderId_templateVersion_layoutHas_key" ON "InvoiceArtifact"("accountId", "orderId", "templateVersion", "layoutHash");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformCredentials_platform_key" ON "PlatformCredentials"("platform");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformSettings_key_key" ON "PlatformSettings"("key");

-- CreateIndex
CREATE UNIQUE INDEX "AIPrompt_promptId_key" ON "AIPrompt"("promptId");

-- CreateIndex
CREATE INDEX "AccountAIPrompt_accountId_idx" ON "AccountAIPrompt"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountAIPrompt_accountId_promptId_key" ON "AccountAIPrompt"("accountId", "promptId");

-- CreateIndex
CREATE INDEX "Policy_accountId_type_idx" ON "Policy"("accountId", "type");

-- CreateIndex
CREATE INDEX "PushSubscription_accountId_idx" ON "PushSubscription"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_userId_endpoint_key" ON "PushSubscription"("userId", "endpoint");

-- CreateIndex
CREATE UNIQUE INDEX "AdSuggestionContext_accountId_key" ON "AdSuggestionContext"("accountId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_accountId_createdAt_idx" ON "NotificationDelivery"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_eventType_createdAt_idx" ON "NotificationDelivery"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_createdAt_idx" ON "NotificationDelivery"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccountBackupSettings_accountId_key" ON "AccountBackupSettings"("accountId");

-- CreateIndex
CREATE INDEX "StoredBackup_accountId_createdAt_idx" ON "StoredBackup"("accountId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "SearchConsoleAccount_accountId_idx" ON "SearchConsoleAccount"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "SearchConsoleAccount_accountId_siteUrl_key" ON "SearchConsoleAccount"("accountId", "siteUrl");

-- CreateIndex
CREATE INDEX "TrackedKeyword_accountId_isActive_idx" ON "TrackedKeyword"("accountId", "isActive");

-- CreateIndex
CREATE INDEX "TrackedKeyword_groupId_idx" ON "TrackedKeyword"("groupId");

-- CreateIndex
CREATE UNIQUE INDEX "TrackedKeyword_accountId_keyword_key" ON "TrackedKeyword"("accountId", "keyword");

-- CreateIndex
CREATE INDEX "KeywordRankHistory_keywordId_date_idx" ON "KeywordRankHistory"("keywordId", "date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "KeywordRankHistory_keywordId_date_key" ON "KeywordRankHistory"("keywordId", "date");

-- CreateIndex
CREATE INDEX "KeywordGroup_accountId_idx" ON "KeywordGroup"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "KeywordGroup_accountId_name_key" ON "KeywordGroup"("accountId", "name");

-- CreateIndex
CREATE INDEX "CompetitorDomain_accountId_idx" ON "CompetitorDomain"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorDomain_accountId_domain_key" ON "CompetitorDomain"("accountId", "domain");

-- CreateIndex
CREATE INDEX "CompetitorKeyword_competitorId_idx" ON "CompetitorKeyword"("competitorId");

-- CreateIndex
CREATE INDEX "CompetitorKeyword_keyword_idx" ON "CompetitorKeyword"("keyword");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorKeyword_competitorId_keyword_key" ON "CompetitorKeyword"("competitorId", "keyword");

-- CreateIndex
CREATE INDEX "CompetitorRankHistory_competitorKeywordId_date_idx" ON "CompetitorRankHistory"("competitorKeywordId", "date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorRankHistory_competitorKeywordId_date_key" ON "CompetitorRankHistory"("competitorKeywordId", "date");

-- CreateIndex
CREATE INDEX "CrawlerLog_accountId_date_idx" ON "CrawlerLog"("accountId", "date");

-- CreateIndex
CREATE INDEX "CrawlerLog_accountId_crawlerName_idx" ON "CrawlerLog"("accountId", "crawlerName");

-- CreateIndex
CREATE UNIQUE INDEX "CrawlerLog_accountId_crawlerName_date_key" ON "CrawlerLog"("accountId", "crawlerName", "date");

-- CreateIndex
CREATE INDEX "CrawlerRule_accountId_action_idx" ON "CrawlerRule"("accountId", "action");

-- CreateIndex
CREATE UNIQUE INDEX "CrawlerRule_accountId_crawlerName_key" ON "CrawlerRule"("accountId", "crawlerName");

-- CreateIndex
CREATE INDEX "ShippingCarrierAccount_accountId_idx" ON "ShippingCarrierAccount"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingCarrierAccount_accountId_carrier_key" ON "ShippingCarrierAccount"("accountId", "carrier");

-- CreateIndex
CREATE INDEX "ShippingPackagePreset_accountId_idx" ON "ShippingPackagePreset"("accountId");

-- CreateIndex
CREATE INDEX "ShippingPackagePreset_accountId_isActive_idx" ON "ShippingPackagePreset"("accountId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingPackagePreset_accountId_name_key" ON "ShippingPackagePreset"("accountId", "name");

-- CreateIndex
CREATE INDEX "ShippingItemOverride_accountId_idx" ON "ShippingItemOverride"("accountId");

-- CreateIndex
CREATE INDEX "ShippingItemOverride_accountId_wooProductId_idx" ON "ShippingItemOverride"("accountId", "wooProductId");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingItemOverride_accountId_wooProductId_wooVariationId_key" ON "ShippingItemOverride"("accountId", "wooProductId", "wooVariationId");

-- CreateIndex
CREATE INDEX "ShippingShipmentDraft_accountId_idx" ON "ShippingShipmentDraft"("accountId");

-- CreateIndex
CREATE INDEX "ShippingShipmentDraft_accountId_orderId_idx" ON "ShippingShipmentDraft"("accountId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingShipmentDraft_accountId_wooOrderId_key" ON "ShippingShipmentDraft"("accountId", "wooOrderId");

-- CreateIndex
CREATE INDEX "ShippingLabel_accountId_idx" ON "ShippingLabel"("accountId");

-- CreateIndex
CREATE INDEX "ShippingLabel_accountId_orderId_idx" ON "ShippingLabel"("accountId", "orderId");

-- CreateIndex
CREATE INDEX "ShippingLabel_accountId_trackingNumber_idx" ON "ShippingLabel"("accountId", "trackingNumber");

-- CreateIndex
CREATE INDEX "ShippingLabel_accountId_createdAt_idx" ON "ShippingLabel"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "ShippingLabel_accountId_status_idx" ON "ShippingLabel"("accountId", "status");

-- CreateIndex
CREATE INDEX "ShippingTrackingEvent_accountId_idx" ON "ShippingTrackingEvent"("accountId");

-- CreateIndex
CREATE INDEX "ShippingTrackingEvent_accountId_labelId_idx" ON "ShippingTrackingEvent"("accountId", "labelId");

-- CreateIndex
CREATE INDEX "ShippingTrackingEvent_accountId_trackingNumber_idx" ON "ShippingTrackingEvent"("accountId", "trackingNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingTrackingEvent_labelId_eventCode_occurredAt_key" ON "ShippingTrackingEvent"("labelId", "eventCode", "occurredAt");

-- CreateIndex
CREATE INDEX "ShippingAutomationDispatch_accountId_idx" ON "ShippingAutomationDispatch"("accountId");

-- CreateIndex
CREATE INDEX "ShippingAutomationDispatch_accountId_labelId_idx" ON "ShippingAutomationDispatch"("accountId", "labelId");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingAutomationDispatch_accountId_trackingEventId_trigge_key" ON "ShippingAutomationDispatch"("accountId", "trackingEventId", "triggerType", "email");

-- CreateIndex
CREATE INDEX "ShippingPrintStation_accountId_idx" ON "ShippingPrintStation"("accountId");

-- CreateIndex
CREATE INDEX "ShippingPrintStation_accountId_status_idx" ON "ShippingPrintStation"("accountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingPrintStation_accountId_name_key" ON "ShippingPrintStation"("accountId", "name");

-- CreateIndex
CREATE INDEX "ShippingPrintJob_accountId_idx" ON "ShippingPrintJob"("accountId");

-- CreateIndex
CREATE INDEX "ShippingPrintJob_accountId_printStationId_idx" ON "ShippingPrintJob"("accountId", "printStationId");

-- CreateIndex
CREATE INDEX "ShippingPrintJob_accountId_status_idx" ON "ShippingPrintJob"("accountId", "status");

-- CreateIndex
CREATE INDEX "ShippingAuditEvent_accountId_idx" ON "ShippingAuditEvent"("accountId");

-- CreateIndex
CREATE INDEX "ShippingAuditEvent_accountId_orderId_idx" ON "ShippingAuditEvent"("accountId", "orderId");

-- CreateIndex
CREATE INDEX "ShippingAuditEvent_accountId_labelId_idx" ON "ShippingAuditEvent"("accountId", "labelId");

-- CreateIndex
CREATE INDEX "ShippingCarrierTransaction_accountId_idx" ON "ShippingCarrierTransaction"("accountId");

-- CreateIndex
CREATE INDEX "ShippingCarrierTransaction_accountId_transactionDate_idx" ON "ShippingCarrierTransaction"("accountId", "transactionDate");

-- CreateIndex
CREATE INDEX "ShippingCarrierTransaction_accountId_trackingNumber_idx" ON "ShippingCarrierTransaction"("accountId", "trackingNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ShippingCarrierTransaction_accountId_carrier_transactionId_key" ON "ShippingCarrierTransaction"("accountId", "carrier", "transactionId");

-- CreateIndex
CREATE INDEX "WebVitalSample_accountId_metric_createdAt_idx" ON "WebVitalSample"("accountId", "metric", "createdAt");

-- CreateIndex
CREATE INDEX "WebVitalSample_accountId_pageType_metric_idx" ON "WebVitalSample"("accountId", "pageType", "metric");

-- CreateIndex
CREATE INDEX "WebVitalSample_createdAt_idx" ON "WebVitalSample"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogDefaults_accountId_key" ON "WholesaleCatalogDefaults"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleBrandProfile_accountId_key" ON "WholesaleBrandProfile"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleProductProfile_productId_key" ON "WholesaleProductProfile"("productId");

-- CreateIndex
CREATE INDEX "WholesaleProductProfile_accountId_productId_idx" ON "WholesaleProductProfile"("accountId", "productId");

-- CreateIndex
CREATE INDEX "WholesalePriceTier_accountId_profileId_idx" ON "WholesalePriceTier"("accountId", "profileId");

-- CreateIndex
CREATE UNIQUE INDEX "WholesalePriceTier_profileId_minimumQuantity_key" ON "WholesalePriceTier"("profileId", "minimumQuantity");

-- CreateIndex
CREATE INDEX "WholesaleCatalog_accountId_status_idx" ON "WholesaleCatalog"("accountId", "status");

-- CreateIndex
CREATE INDEX "WholesaleCatalog_accountId_updatedAt_idx" ON "WholesaleCatalog"("accountId", "updatedAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogProduct_accountId_catalogId_idx" ON "WholesaleCatalogProduct"("accountId", "catalogId");

-- CreateIndex
CREATE INDEX "WholesaleCatalogProduct_accountId_catalogId_categorySortOrd_idx" ON "WholesaleCatalogProduct"("accountId", "catalogId", "categorySortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogProduct_catalogId_productId_key" ON "WholesaleCatalogProduct"("catalogId", "productId");

-- CreateIndex
CREATE INDEX "WholesaleCatalogRevision_accountId_catalogId_createdAt_idx" ON "WholesaleCatalogRevision"("accountId", "catalogId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogRevision_catalogId_revisionNumber_key" ON "WholesaleCatalogRevision"("catalogId", "revisionNumber");

-- CreateIndex
CREATE INDEX "WholesaleCatalogGeneration_accountId_catalogId_createdAt_idx" ON "WholesaleCatalogGeneration"("accountId", "catalogId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogGeneration_accountId_status_createdAt_idx" ON "WholesaleCatalogGeneration"("accountId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogGeneration_accountId_retryOfId_idx" ON "WholesaleCatalogGeneration"("accountId", "retryOfId");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogGeneration_catalogId_versionNumber_key" ON "WholesaleCatalogGeneration"("catalogId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogShare_tokenHash_key" ON "WholesaleCatalogShare"("tokenHash");

-- CreateIndex
CREATE INDEX "WholesaleCatalogShare_accountId_catalogId_idx" ON "WholesaleCatalogShare"("accountId", "catalogId");

-- CreateIndex
CREATE INDEX "WholesaleCatalogShare_accountId_generationId_idx" ON "WholesaleCatalogShare"("accountId", "generationId");

-- CreateIndex
CREATE INDEX "WholesaleCatalogShare_accountId_customerId_createdAt_idx" ON "WholesaleCatalogShare"("accountId", "customerId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogShare_accountId_expiresAt_idx" ON "WholesaleCatalogShare"("accountId", "expiresAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogViewer_accountId_shareId_createdAt_idx" ON "WholesaleCatalogViewer"("accountId", "shareId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogViewer_shareId_email_key" ON "WholesaleCatalogViewer"("shareId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "WholesaleCatalogViewerSession_tokenHash_key" ON "WholesaleCatalogViewerSession"("tokenHash");

-- CreateIndex
CREATE INDEX "WholesaleCatalogViewerSession_accountId_shareId_expiresAt_idx" ON "WholesaleCatalogViewerSession"("accountId", "shareId", "expiresAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogViewerSession_accountId_viewerId_idx" ON "WholesaleCatalogViewerSession"("accountId", "viewerId");

-- CreateIndex
CREATE INDEX "WholesaleCatalogAccessLog_accountId_shareId_createdAt_idx" ON "WholesaleCatalogAccessLog"("accountId", "shareId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogAccessLog_accountId_viewerId_createdAt_idx" ON "WholesaleCatalogAccessLog"("accountId", "viewerId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogAccessLog_accountId_sessionId_createdAt_idx" ON "WholesaleCatalogAccessLog"("accountId", "sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "WholesaleCatalogAccessLog_accountId_eventType_createdAt_idx" ON "WholesaleCatalogAccessLog"("accountId", "eventType", "createdAt");

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRateLimit" ADD CONSTRAINT "AccountRateLimit_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsSettings" ADD CONSTRAINT "SmsSettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsLog" ADD CONSTRAINT "SmsLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationRead" ADD CONSTRAINT "NotificationRead_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationRead" ADD CONSTRAINT "NotificationRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationRead" ADD CONSTRAINT "NotificationRead_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountUser" ADD CONSTRAINT "AccountUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountUser" ADD CONSTRAINT "AccountUser_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountUser" ADD CONSTRAINT "AccountUser_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AccountRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRole" ADD CONSTRAINT "AccountRole_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountFeature" ADD CONSTRAINT "AccountFeature_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DashboardLayout" ADD CONSTRAINT "DashboardLayout_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DashboardWidget" ADD CONSTRAINT "DashboardWidget_dashboardId_fkey" FOREIGN KEY ("dashboardId") REFERENCES "DashboardLayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncState" ADD CONSTRAINT "SyncState_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncLog" ADD CONSTRAINT "SyncLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncSchedule" ADD CONSTRAINT "SyncSchedule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooOrder" ADD CONSTRAINT "WooOrder_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooProduct" ADD CONSTRAINT "WooProduct_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooProduct" ADD CONSTRAINT "WooProduct_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVariation" ADD CONSTRAINT "ProductVariation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "WooProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVariation" ADD CONSTRAINT "ProductVariation_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptAccount" ADD CONSTRAINT "ReceiptAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptLegacyWork" ADD CONSTRAINT "ReceiptLegacyWork_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ReceiptAccount"("accountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptOwner" ADD CONSTRAINT "ReceiptOwner_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptCycle" ADD CONSTRAINT "ReceiptCycle_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptOperation" ADD CONSTRAINT "ReceiptOperation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptOperation" ADD CONSTRAINT "ReceiptOperation_accountId_stockOwnerWooId_fkey" FOREIGN KEY ("accountId", "stockOwnerWooId") REFERENCES "ReceiptOwner"("accountId", "stockOwnerWooId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptOperation" ADD CONSTRAINT "ReceiptOperation_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "ReceiptCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryInputSync" ADD CONSTRAINT "DeliveryInputSync_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySyncAccount" ADD CONSTRAINT "DeliverySyncAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryInboundDirtyTarget" ADD CONSTRAINT "DeliveryInboundDirtyTarget_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryEstimateSettings" ADD CONSTRAINT "DeliveryEstimateSettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierItem" ADD CONSTRAINT "SupplierItem_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOffItem" ADD CONSTRAINT "StockWriteOffItem_writeOffId_fkey" FOREIGN KEY ("writeOffId") REFERENCES "StockWriteOff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalProduct" ADD CONSTRAINT "InternalProduct_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalProduct" ADD CONSTRAINT "InternalProduct_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOM" ADD CONSTRAINT "BOM_productId_fkey" FOREIGN KEY ("productId") REFERENCES "WooProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMItem" ADD CONSTRAINT "BOMItem_bomId_fkey" FOREIGN KEY ("bomId") REFERENCES "BOM"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMItem" ADD CONSTRAINT "BOMItem_supplierItemId_fkey" FOREIGN KEY ("supplierItemId") REFERENCES "SupplierItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMItem" ADD CONSTRAINT "BOMItem_childProductId_fkey" FOREIGN KEY ("childProductId") REFERENCES "WooProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMItem" ADD CONSTRAINT "BOMItem_childProductId_childVariationId_fkey" FOREIGN KEY ("childProductId", "childVariationId") REFERENCES "ProductVariation"("productId", "wooId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMItem" ADD CONSTRAINT "BOMItem_internalProductId_fkey" FOREIGN KEY ("internalProductId") REFERENCES "InternalProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BOMDeductionLedger" ADD CONSTRAINT "BOMDeductionLedger_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "WooProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_supplierItemId_fkey" FOREIGN KEY ("supplierItemId") REFERENCES "SupplierItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdPerformanceSnapshot" ADD CONSTRAINT "AdPerformanceSnapshot_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreativeVariant" ADD CONSTRAINT "CreativeVariant_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "CreativeExperiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooCustomer" ADD CONSTRAINT "WooCustomer_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooReview" ADD CONSTRAINT "WooReview_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooReview" ADD CONSTRAINT "WooReview_wooCustomerId_fkey" FOREIGN KEY ("wooCustomerId") REFERENCES "WooCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooReview" ADD CONSTRAINT "WooReview_wooOrderId_fkey" FOREIGN KEY ("wooOrderId") REFERENCES "WooOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewIngestion" ADD CONSTRAINT "ReviewIngestion_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewIngestion" ADD CONSTRAINT "ReviewIngestion_reviewRequestId_fkey" FOREIGN KEY ("reviewRequestId") REFERENCES "ReviewRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooPage" ADD CONSTRAINT "WooPage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WooBlogPost" ADD CONSTRAINT "WooBlogPost_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_wooCustomerId_fkey" FOREIGN KEY ("wooCustomerId") REFERENCES "WooCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_assignedTo_fkey" FOREIGN KEY ("assignedTo") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationNote" ADD CONSTRAINT "ConversationNote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationNote" ADD CONSTRAINT "ConversationNote_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_scheduledBy_fkey" FOREIGN KEY ("scheduledBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReaction" ADD CONSTRAINT "MessageReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReaction" ADD CONSTRAINT "MessageReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CannedResponse" ADD CONSTRAINT "CannedResponse_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CannedResponse" ADD CONSTRAINT "CannedResponse_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "CannedResponseLabel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CannedResponseLabel" ADD CONSTRAINT "CannedResponseLabel_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationLabel" ADD CONSTRAINT "ConversationLabel_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationLabelAssignment" ADD CONSTRAINT "ConversationLabelAssignment_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationLabelAssignment" ADD CONSTRAINT "ConversationLabelAssignment_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ConversationLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxMacro" ADD CONSTRAINT "InboxMacro_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlockedContact" ADD CONSTRAINT "BlockedContact_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlockedContact" ADD CONSTRAINT "BlockedContact_blockedBy_fkey" FOREIGN KEY ("blockedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpArticle" ADD CONSTRAINT "HelpArticle_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "HelpCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "CustomerSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_listId_fkey" FOREIGN KEY ("listId") REFERENCES "EmailList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingAutomation" ADD CONSTRAINT "MarketingAutomation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationStep" ADD CONSTRAINT "AutomationStep_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "MarketingAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationEnrollment" ADD CONSTRAINT "AutomationEnrollment_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "MarketingAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationEnrollment" ADD CONSTRAINT "AutomationEnrollment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRunEvent" ADD CONSTRAINT "AutomationRunEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRunEvent" ADD CONSTRAINT "AutomationRunEvent_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "MarketingAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRunEvent" ADD CONSTRAINT "AutomationRunEvent_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "AutomationEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationGoalEvent" ADD CONSTRAINT "AutomationGoalEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationGoalEvent" ADD CONSTRAINT "AutomationGoalEvent_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "MarketingAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationGoalEvent" ADD CONSTRAINT "AutomationGoalEvent_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "AutomationEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedCoupon" ADD CONSTRAINT "GeneratedCoupon_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedCoupon" ADD CONSTRAINT "GeneratedCoupon_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "MarketingAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedCoupon" ADD CONSTRAINT "GeneratedCoupon_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "AutomationEnrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignEvent" ADD CONSTRAINT "CampaignEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsSession" ADD CONSTRAINT "AnalyticsSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsEvent" ADD CONSTRAINT "AnalyticsEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AnalyticsSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsEvent" ADD CONSTRAINT "AnalyticsEvent_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "AnalyticsVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsVisit" ADD CONSTRAINT "AnalyticsVisit_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AnalyticsSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailSettings" ADD CONSTRAINT "EmailSettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_emailAccountId_fkey" FOREIGN KEY ("emailAccountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTrackingEvent" ADD CONSTRAINT "MessageTrackingEvent_emailLogId_fkey" FOREIGN KEY ("emailLogId") REFERENCES "EmailLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailUnsubscribe" ADD CONSTRAINT "EmailUnsubscribe_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailList" ADD CONSTRAINT "EmailList_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailListMember" ADD CONSTRAINT "EmailListMember_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailListMember" ADD CONSTRAINT "EmailListMember_listId_fkey" FOREIGN KEY ("listId") REFERENCES "EmailList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailListMember" ADD CONSTRAINT "EmailListMember_wooCustomerId_fkey" FOREIGN KEY ("wooCustomerId") REFERENCES "WooCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerSegment" ADD CONSTRAINT "CustomerSegment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSync" ADD CONSTRAINT "AudienceSync_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSync" ADD CONSTRAINT "AudienceSync_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "CustomerSegment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSync" ADD CONSTRAINT "AudienceSync_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTemplate" ADD CONSTRAINT "ReportTemplate_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_reportTemplateId_fkey" FOREIGN KEY ("reportTemplateId") REFERENCES "ReportTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySettings" ADD CONSTRAINT "InventorySettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceTemplate" ADD CONSTRAINT "InvoiceTemplate_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceArtifact" ADD CONSTRAINT "InvoiceArtifact_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountAIPrompt" ADD CONSTRAINT "AccountAIPrompt_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdSuggestionContext" ADD CONSTRAINT "AdSuggestionContext_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountBackupSettings" ADD CONSTRAINT "AccountBackupSettings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredBackup" ADD CONSTRAINT "StoredBackup_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchConsoleAccount" ADD CONSTRAINT "SearchConsoleAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackedKeyword" ADD CONSTRAINT "TrackedKeyword_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "KeywordGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackedKeyword" ADD CONSTRAINT "TrackedKeyword_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeywordRankHistory" ADD CONSTRAINT "KeywordRankHistory_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "TrackedKeyword"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeywordGroup" ADD CONSTRAINT "KeywordGroup_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorDomain" ADD CONSTRAINT "CompetitorDomain_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorKeyword" ADD CONSTRAINT "CompetitorKeyword_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "CompetitorDomain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorRankHistory" ADD CONSTRAINT "CompetitorRankHistory_competitorKeywordId_fkey" FOREIGN KEY ("competitorKeywordId") REFERENCES "CompetitorKeyword"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlerLog" ADD CONSTRAINT "CrawlerLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlerRule" ADD CONSTRAINT "CrawlerRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingCarrierAccount" ADD CONSTRAINT "ShippingCarrierAccount_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPackagePreset" ADD CONSTRAINT "ShippingPackagePreset_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingItemOverride" ADD CONSTRAINT "ShippingItemOverride_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingItemOverride" ADD CONSTRAINT "ShippingItemOverride_packagePresetId_fkey" FOREIGN KEY ("packagePresetId") REFERENCES "ShippingPackagePreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingShipmentDraft" ADD CONSTRAINT "ShippingShipmentDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingShipmentDraft" ADD CONSTRAINT "ShippingShipmentDraft_selectedPackagePresetId_fkey" FOREIGN KEY ("selectedPackagePresetId") REFERENCES "ShippingPackagePreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingLabel" ADD CONSTRAINT "ShippingLabel_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingLabel" ADD CONSTRAINT "ShippingLabel_carrierAccountId_fkey" FOREIGN KEY ("carrierAccountId") REFERENCES "ShippingCarrierAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingTrackingEvent" ADD CONSTRAINT "ShippingTrackingEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingTrackingEvent" ADD CONSTRAINT "ShippingTrackingEvent_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ShippingLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingAutomationDispatch" ADD CONSTRAINT "ShippingAutomationDispatch_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingAutomationDispatch" ADD CONSTRAINT "ShippingAutomationDispatch_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ShippingLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingAutomationDispatch" ADD CONSTRAINT "ShippingAutomationDispatch_trackingEventId_fkey" FOREIGN KEY ("trackingEventId") REFERENCES "ShippingTrackingEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPrintStation" ADD CONSTRAINT "ShippingPrintStation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPrintJob" ADD CONSTRAINT "ShippingPrintJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPrintJob" ADD CONSTRAINT "ShippingPrintJob_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ShippingLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPrintJob" ADD CONSTRAINT "ShippingPrintJob_printStationId_fkey" FOREIGN KEY ("printStationId") REFERENCES "ShippingPrintStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingPrintJob" ADD CONSTRAINT "ShippingPrintJob_reassignedFromStationId_fkey" FOREIGN KEY ("reassignedFromStationId") REFERENCES "ShippingPrintStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingAuditEvent" ADD CONSTRAINT "ShippingAuditEvent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingAuditEvent" ADD CONSTRAINT "ShippingAuditEvent_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "ShippingLabel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShippingCarrierTransaction" ADD CONSTRAINT "ShippingCarrierTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebVitalSample" ADD CONSTRAINT "WebVitalSample_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogDefaults" ADD CONSTRAINT "WholesaleCatalogDefaults_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogDefaults" ADD CONSTRAINT "WholesaleCatalogDefaults_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleBrandProfile" ADD CONSTRAINT "WholesaleBrandProfile_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleProductProfile" ADD CONSTRAINT "WholesaleProductProfile_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleProductProfile" ADD CONSTRAINT "WholesaleProductProfile_productId_fkey" FOREIGN KEY ("productId") REFERENCES "WooProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesalePriceTier" ADD CONSTRAINT "WholesalePriceTier_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesalePriceTier" ADD CONSTRAINT "WholesalePriceTier_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WholesaleProductProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalog" ADD CONSTRAINT "WholesaleCatalog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogProduct" ADD CONSTRAINT "WholesaleCatalogProduct_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogProduct" ADD CONSTRAINT "WholesaleCatalogProduct_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "WholesaleCatalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogProduct" ADD CONSTRAINT "WholesaleCatalogProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "WooProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogRevision" ADD CONSTRAINT "WholesaleCatalogRevision_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogRevision" ADD CONSTRAINT "WholesaleCatalogRevision_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "WholesaleCatalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogRevision" ADD CONSTRAINT "WholesaleCatalogRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogGeneration" ADD CONSTRAINT "WholesaleCatalogGeneration_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogGeneration" ADD CONSTRAINT "WholesaleCatalogGeneration_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "WholesaleCatalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogGeneration" ADD CONSTRAINT "WholesaleCatalogGeneration_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogGeneration" ADD CONSTRAINT "WholesaleCatalogGeneration_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogGeneration" ADD CONSTRAINT "WholesaleCatalogGeneration_retryOfId_fkey" FOREIGN KEY ("retryOfId") REFERENCES "WholesaleCatalogGeneration"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogShare" ADD CONSTRAINT "WholesaleCatalogShare_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogShare" ADD CONSTRAINT "WholesaleCatalogShare_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "WholesaleCatalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogShare" ADD CONSTRAINT "WholesaleCatalogShare_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "WholesaleCatalogGeneration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogShare" ADD CONSTRAINT "WholesaleCatalogShare_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "WooCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogShare" ADD CONSTRAINT "WholesaleCatalogShare_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogViewer" ADD CONSTRAINT "WholesaleCatalogViewer_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogViewer" ADD CONSTRAINT "WholesaleCatalogViewer_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WholesaleCatalogShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogViewerSession" ADD CONSTRAINT "WholesaleCatalogViewerSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogViewerSession" ADD CONSTRAINT "WholesaleCatalogViewerSession_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WholesaleCatalogShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogViewerSession" ADD CONSTRAINT "WholesaleCatalogViewerSession_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "WholesaleCatalogViewer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogAccessLog" ADD CONSTRAINT "WholesaleCatalogAccessLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogAccessLog" ADD CONSTRAINT "WholesaleCatalogAccessLog_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WholesaleCatalogShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogAccessLog" ADD CONSTRAINT "WholesaleCatalogAccessLog_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "WholesaleCatalogViewer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WholesaleCatalogAccessLog" ADD CONSTRAINT "WholesaleCatalogAccessLog_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "WholesaleCatalogViewerSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
