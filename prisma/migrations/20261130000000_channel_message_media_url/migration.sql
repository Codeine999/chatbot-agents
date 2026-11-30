-- Stored copy of a photo a non-LINE channel customer sent. Nullable, no backfill:
-- photos received before this column existed were never downloaded.
ALTER TABLE "channelMessages" ADD COLUMN "mediaUrl" TEXT;
