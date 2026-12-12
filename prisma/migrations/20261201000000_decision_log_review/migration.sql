-- Admin review of unanswered questions. Nullable, no backfill: every existing
-- fallback row reads as open.
ALTER TABLE "decisionLogs"
  ADD COLUMN "reviewStatus" VARCHAR(20),
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedBy" UUID,
  ADD COLUMN "knowledgeType" VARCHAR(20),
  ADD COLUMN "knowledgeId" UUID;
