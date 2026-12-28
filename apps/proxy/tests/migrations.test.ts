import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const legacySql = await readFile(
  new URL(
    "../prisma/migrations/20260104150123_add_user_schema/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const currentSql = await readFile(
  new URL(
    "../prisma/migrations/20261025180000_align_asc_schema/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const secureSql = await readFile(
  new URL(
    "../prisma/migrations/20261025200000_secure_extension_pairing/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const dropPasswordsSql = await readFile(
  new URL(
    "../prisma/migrations/20261227120000_drop_legacy_passwords/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
let database: PGlite;
const accountSessionsSql = await readFile(
  new URL(
    "../prisma/migrations/20261026120000_account_sessions/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
afterEach(async () => {
  await database?.close();
});

async function legacyDatabase() {
  database = new PGlite();
  await database.exec(legacySql);
  return database;
}

describe("PostgreSQL migrations", () => {
  test("duplicate provider identities abort account-sessions migration without merging or dropping accounts", async () => {
    const db = await legacyDatabase();
    await db.exec(currentSql);
    await db.exec(secureSql);
    await db.exec(`INSERT INTO "user" (id, name, email) VALUES ('u', 'User', 'user@example.com');
      INSERT INTO account (id, "userId", "providerId", "accountId") VALUES
      ('a1', 'u', 'google', 'same-provider-id'), ('a2', 'u', 'google', 'same-provider-id')`);
    await expect(db.exec(accountSessionsSql)).rejects.toThrow();
    await db.exec("ROLLBACK");
    expect(
      (await db.query("SELECT count(*)::int AS count FROM account")).rows,
    ).toEqual([{ count: 2 }]);
    expect(
      (await db.query("SELECT to_regclass('public.\"rateLimit\"') AS limiter"))
        .rows,
    ).toEqual([{ limiter: null }]);
    expect(
      (
        await db.query(
          "SELECT count(*)::int AS count FROM information_schema.columns WHERE table_name = 'extensionPairingGrant' AND column_name = 'sourceSessionId'",
        )
      ).rows,
    ).toEqual([{ count: 0 }]);
  }, 30000);
  test("secure pairing migration invalidates legacy sessions without deleting records", async () => {
    const db = await legacyDatabase();
    await db.exec(currentSql);
    await db.exec(`INSERT INTO "user" (id, name, email) VALUES ('u', 'User', 'user@example.com');
      INSERT INTO "extensionSession" (id, "userId", "deviceId", "refreshToken", connected) VALUES ('legacy', 'u', 'device', 'legacy-hash', true)`);
    await db.exec(secureSql);
    expect(
      (
        await db.query(
          'SELECT id, connected, generation, "expiresAt" FROM "extensionSession"',
        )
      ).rows,
    ).toEqual([
      { id: "legacy", connected: false, generation: null, expiresAt: null },
    ]);
  }, 30000);
  test("creates a fresh schema that accepts Better Auth and extension records", async () => {
    const db = await legacyDatabase();
    await db.exec(currentSql);
    expect(
      (await db.query('SELECT "maintenance_mode" FROM "settings"')).rows,
    ).toEqual([{ maintenance_mode: false }]);
    await db.exec(`
      INSERT INTO "user" (id, name, email) VALUES ('u', 'Test', 'test@example.com');
      INSERT INTO "account" (id, "accountId", "providerId", "userId") VALUES ('a', 'u', 'github', 'u');
      INSERT INTO "session" (id, "expiresAt", "userId", token) VALUES ('s', CURRENT_TIMESTAMP, 'u', 'token');
      INSERT INTO "verification" (id, identifier, value, "expiresAt") VALUES ('v', 'email', 'code', CURRENT_TIMESTAMP);
      INSERT INTO "extensionSession" (id, "userId", "refreshToken", "deviceId") VALUES ('e', 'u', 'hash', 'device');
    `);
    expect(
      (await db.query('SELECT image, "emailVerified", tokens FROM "user"'))
        .rows,
    ).toEqual([{ image: null, emailVerified: false, tokens: 10 }]);
    await expect(
      db.exec(
        "INSERT INTO \"user\" (id, name, email) VALUES ('other', 'Other', 'test@example.com')",
      ),
    ).rejects.toThrow();
    await expect(
      db.exec(
        "INSERT INTO \"session\" (id, \"expiresAt\", \"userId\", token) VALUES ('other', CURRENT_TIMESTAMP, 'u', 'token')",
      ),
    ).rejects.toThrow();
  }, 30000);

  test("copies legacy profiles and retains original data, passwords and premium status", async () => {
    const db = await legacyDatabase();
    await db.exec(`INSERT INTO "User" (id, username, email, password, premium)
      VALUES ('old-id', 'Old name', 'old@example.com', 'original-password-data', true)`);
    await db.exec(currentSql);
    expect(
      (await db.query('SELECT id, name, email, premium FROM "user"')).rows,
    ).toEqual([
      {
        id: "old-id",
        name: "Old name",
        email: "old@example.com",
        premium: true,
      },
    ]);
    expect((await db.query('SELECT password FROM "User"')).rows).toEqual([
      { password: "original-password-data" },
    ]);
    // The last migration forgets only the passwords.
    await db.exec(dropPasswordsSql);
    await db.exec(dropPasswordsSql);
    expect((await db.query('SELECT * FROM "User"')).rows).toEqual([
      {
        id: "old-id",
        createdAt: expect.any(Date),
        username: "Old name",
        email: "old@example.com",
        premium: true,
      },
    ]);
    expect(
      (
        await db.query(
          'SELECT "createdAt" = "updatedAt" AS preserved FROM "user"',
        )
      ).rows,
    ).toEqual([{ preserved: true }]);
  }, 30000);

  test("rolls back schema changes if legacy emails conflict", async () => {
    const db = await legacyDatabase();
    await db.exec(`INSERT INTO "User" (id, username, email, password, premium) VALUES
      ('one', 'One', 'same@example.com', 'first-password', false),
      ('two', 'Two', 'same@example.com', 'second-password', false)`);
    await expect(db.exec(currentSql)).rejects.toThrow();
    await db.exec("ROLLBACK");
    expect(
      (await db.query('SELECT count(*)::int AS count FROM "User"')).rows,
    ).toEqual([{ count: 2 }]);
    expect(
      (await db.query("SELECT to_regclass('public.user') AS current_table"))
        .rows,
    ).toEqual([{ current_table: null }]);
  }, 30000);
});
