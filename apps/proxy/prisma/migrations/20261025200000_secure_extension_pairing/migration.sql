BEGIN;

-- All legacy sessions came from a pairing endpoint without authentication.
UPDATE "extensionSession" SET connected = false;

-- AlterTable
ALTER TABLE "extensionSession" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "generation" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "extensionPairingGrant" (
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "extensionPairingGrant_pkey" PRIMARY KEY ("codeHash")
);

-- CreateTable
CREATE TABLE "extensionUsedRefreshToken" (
    "hash" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "generation" TEXT NOT NULL,

    CONSTRAINT "extensionUsedRefreshToken_pkey" PRIMARY KEY ("hash")
);

-- CreateIndex
CREATE INDEX "extensionSession_refreshToken_idx" ON "extensionSession"("refreshToken");

-- CreateIndex
CREATE INDEX "extensionPairingGrant_userId_expiresAt_idx" ON "extensionPairingGrant"("userId", "expiresAt");

-- AddForeignKey
ALTER TABLE "extensionPairingGrant" ADD CONSTRAINT "extensionPairingGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extensionUsedRefreshToken" ADD CONSTRAINT "extensionUsedRefreshToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "extensionSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
