-- PDF files customers send to the inbox. Nullable columns, no backfill:
-- files received before this were never downloaded.
ALTER TYPE "LineChatMessageType" ADD VALUE 'file';
ALTER TABLE "lineChatHistory" ADD COLUMN "fileName" TEXT, ADD COLUMN "fileSize" INTEGER;
ALTER TABLE "channelMessages" ADD COLUMN "fileName" TEXT, ADD COLUMN "fileSize" INTEGER;
