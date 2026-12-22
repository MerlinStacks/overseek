-- The global recovery ticker has no leading account or automation filter.
CREATE INDEX CONCURRENTLY "AutomationEnrollment_due_scan_idx"
ON "AutomationEnrollment" ("nextRunAt", id)
WHERE status = 'ACTIVE' AND "nextRunAt" IS NOT NULL;
