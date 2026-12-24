-- Settings that follow the account between Asc Desktop, the dashboard and the extension.
CREATE TABLE "accountSettings" (
  "userId" TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "values" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
