-- Fallback for customers with no purchase under their Woo ID. The existing
-- case-sensitive billingEmail index cannot support this lookup.
CREATE INDEX CONCURRENTLY "WooOrder_lifecycle_email_date_idx"
ON "WooOrder" ("accountId", lower("billingEmail"), "dateCreated" DESC)
WHERE "status" IN ('processing', 'on-hold', 'completed') AND "billingEmail" IS NOT NULL;
