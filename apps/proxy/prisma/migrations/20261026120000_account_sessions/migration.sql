BEGIN;
ALTER TABLE "extensionSession" ADD COLUMN label TEXT,
  ADD COLUMN "lastSeenAt" TIMESTAMP(3), ADD COLUMN "revokedAt" TIMESTAMP(3);
ALTER TABLE "extensionPairingGrant" ADD COLUMN "sourceSessionId" TEXT;
ALTER TABLE "extensionPairingGrant" ADD CONSTRAINT "extensionPairingGrant_sourceSessionId_fkey"
  FOREIGN KEY ("sourceSessionId") REFERENCES "session"(id) ON DELETE CASCADE;
CREATE INDEX "extensionPairingGrant_sourceSessionId_idx" ON "extensionPairingGrant"("sourceSessionId");
CREATE INDEX "extensionSession_userId_connected_idx" ON "extensionSession"("userId", connected);
-- Fail rather than silently merge identities if legacy duplicates exist.
CREATE UNIQUE INDEX "account_providerId_accountId_key" ON account("providerId", "accountId");
CREATE TABLE "rateLimit" (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  count INTEGER NOT NULL,
  "lastRequest" BIGINT NOT NULL
);
COMMIT;
