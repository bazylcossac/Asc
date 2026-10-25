import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const legacySql = await readFile(new URL("../prisma/migrations/20260104150123_add_user_schema/migration.sql", import.meta.url), "utf8");
const currentSql = await readFile(new URL("../prisma/migrations/20261025180000_align_asc_schema/migration.sql", import.meta.url), "utf8");
let database: PGlite;
afterEach(async () => { await database?.close(); });

async function legacyDatabase() {
  database = new PGlite();
  await database.exec(legacySql);
  return database;
}

describe("PostgreSQL migrations", () => {
  test("creates a fresh schema that accepts Better Auth and extension records", async () => {
    const db = await legacyDatabase();
    await db.exec(currentSql);
    expect((await db.query('SELECT "maintenance_mode" FROM "settings"')).rows)
      .toEqual([{ maintenance_mode: false }]);
    await db.exec(`
      INSERT INTO "user" (id, name, email) VALUES ('u', 'Test', 'test@example.com');
      INSERT INTO "account" (id, "accountId", "providerId", "userId") VALUES ('a', 'u', 'github', 'u');
      INSERT INTO "session" (id, "expiresAt", "userId", token) VALUES ('s', CURRENT_TIMESTAMP, 'u', 'token');
      INSERT INTO "verification" (id, identifier, value, "expiresAt") VALUES ('v', 'email', 'code', CURRENT_TIMESTAMP);
      INSERT INTO "extensionSession" (id, "userId", "refreshToken", "deviceId") VALUES ('e', 'u', 'hash', 'device');
    `);
    expect((await db.query('SELECT image, "emailVerified", tokens FROM "user"')).rows)
      .toEqual([{ image: null, emailVerified: false, tokens: 10 }]);
    await expect(db.exec('INSERT INTO "user" (id, name, email) VALUES (\'other\', \'Other\', \'test@example.com\')'))
      .rejects.toThrow();
    await expect(db.exec('INSERT INTO "session" (id, "expiresAt", "userId", token) VALUES (\'other\', CURRENT_TIMESTAMP, \'u\', \'token\')'))
      .rejects.toThrow();
  }, 30000);

  test("copies legacy profiles and retains original data, passwords and premium status", async () => {
    const db = await legacyDatabase();
    await db.exec(`INSERT INTO "User" (id, username, email, password, premium)
      VALUES ('old-id', 'Old name', 'old@example.com', 'original-password-data', true)`);
    await db.exec(currentSql);
    expect((await db.query('SELECT id, name, email, premium FROM "user"')).rows)
      .toEqual([{ id: "old-id", name: "Old name", email: "old@example.com", premium: true }]);
    expect((await db.query('SELECT password FROM "User"')).rows)
      .toEqual([{ password: "original-password-data" }]);
    expect((await db.query('SELECT "createdAt" = "updatedAt" AS preserved FROM "user"')).rows)
      .toEqual([{ preserved: true }]);
  }, 30000);

  test("rolls back schema changes if legacy emails conflict", async () => {
    const db = await legacyDatabase();
    await db.exec(`INSERT INTO "User" (id, username, email, password, premium) VALUES
      ('one', 'One', 'same@example.com', 'first-password', false),
      ('two', 'Two', 'same@example.com', 'second-password', false)`);
    await expect(db.exec(currentSql)).rejects.toThrow();
    await db.exec("ROLLBACK");
    expect((await db.query('SELECT count(*)::int AS count FROM "User"')).rows).toEqual([{ count: 2 }]);
    expect((await db.query("SELECT to_regclass('public.user') AS current_table")).rows)
      .toEqual([{ current_table: null }]);
  }, 30000);
});
