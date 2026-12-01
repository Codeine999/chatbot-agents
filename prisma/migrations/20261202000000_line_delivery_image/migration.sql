-- Admin photos sent through the LINE delivery outbox. Nullable, no backfill:
-- every existing delivery is a text message.
ALTER TABLE "lineDelivery"
  ADD COLUMN "mediaUrl" TEXT,
  ADD COLUMN "previewUrl" TEXT;
