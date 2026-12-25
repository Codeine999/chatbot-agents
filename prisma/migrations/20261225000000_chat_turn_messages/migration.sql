-- CreateTable
CREATE TABLE "chatTurnMessages" (
    "key" TEXT NOT NULL,
    "room" TEXT NOT NULL,
    "sourceId" TEXT,
    "standalone" BOOLEAN NOT NULL,
    "length" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "leaderKey" TEXT,
    "frozenAt" TIMESTAMP(3),
    "activeUntil" TIMESTAMP(3),
    "runner" TEXT,

    CONSTRAINT "chatTurnMessages_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "chatTurnMessages_room_leaderKey_idx" ON "chatTurnMessages"("room", "leaderKey");

-- CreateIndex
CREATE INDEX "chatTurnMessages_leaderKey_idx" ON "chatTurnMessages"("leaderKey");

-- CreateIndex
CREATE INDEX "chatTurnMessages_receivedAt_idx" ON "chatTurnMessages"("receivedAt");

