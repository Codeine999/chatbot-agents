-- Per-company Ask-Back mode ('off' | 'shadow' | 'on'), bounded by the
-- deployment-level ASK_BACK_MODE ceiling. Defaults to 'off' so existing rows
-- and single-company deployments stay unchanged until explicitly enabled.
ALTER TABLE "aiSettings" ADD COLUMN "askBackMode" VARCHAR(16) NOT NULL DEFAULT 'off';
