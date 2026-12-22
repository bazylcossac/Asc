import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createDeviceAuth, issuePairingGrant, type SqlQuery } from "@asc/auth";
import { hashProof, randomProof } from "@asc/contracts";

const fixture = await readFile(
  new URL("./fixtures/existing-asc-auth-schema.sql", import.meta.url),
  "utf8",
);
const upgrade = await readFile(
  new URL("../../../docs/sql/upgrade-existing-asc.sql", import.meta.url),
  "utf8",
);
let database: PGlite;

beforeEach(async () => {
  database = new PGlite();
  await database.exec(fixture);
  await database.exec(`
    INSERT INTO "user" (id, name, email, "emailVerified", image, premium) VALUES ('existing-user', 'Existing', 'existing@example.com', true, '', true);
    INSERT INTO account (id, "accountId", "providerId", "userId", "accessToken", scope, "createdAt", "updatedAt")
      VALUES ('existing-account', 'provider-id', 'google', 'existing-user', 'old-provider-token', 'openid', NOW(), NOW());
    INSERT INTO session (id, "expiresAt", "ipAddress", "userAgent", "userId", token, "createdAt", "updatedAt")
      VALUES ('existing-session', NOW() + INTERVAL '1 day', '127.0.0.1', 'Test browser', 'existing-user', 'old-web-session', NOW(), NOW());
    INSERT INTO "extensionSession" (id, "userId", "refreshToken", "deviceId", connected)
      VALUES ('old-extension', 'existing-user', 'old-refresh-hash', 'old-device', true);
  `);
});
afterEach(async () => {
  await database?.close();
});

test("existing schema upgrade preserves accounts and sessions, disables legacy extension credentials and enables PKCE", async () => {
  await database.exec(upgrade);
  expect(
    (await database.query('SELECT id, premium, pro FROM "user"')).rows,
  ).toEqual([{ id: "existing-user", premium: true, pro: false }]);
  expect(
    (await database.query('SELECT id, "accessToken" FROM account')).rows,
  ).toEqual([{ id: "existing-account", accessToken: "old-provider-token" }]);
  expect((await database.query("SELECT id, token FROM session")).rows).toEqual([
    { id: "existing-session", token: "old-web-session" },
  ]);
  expect(
    (await database.query('SELECT id, connected FROM "extensionSession"')).rows,
  ).toEqual([{ id: "old-extension", connected: false }]);
  await database.exec(
    `INSERT INTO "rateLimit" (id, key, count, "lastRequest") VALUES ('r', 'test', 1, 1)`,
  );

  const query: SqlQuery = (sql, values) => database.query(sql, values);
  const extensionId = "a".repeat(32);
  const redirectUri = `https://${extensionId}.chromiumapp.org/callback`;
  const verifier = randomProof();
  const { redirectUrl } = await issuePairingGrant(
    query,
    "existing-user",
    {
      state: randomProof(),
      codeChallenge: await hashProof(verifier),
      redirectUri,
    },
    [extensionId],
    Date.now(),
    "existing-session",
  );
  const auth = createDeviceAuth(
    query,
    "test-secret-with-at-least-thirty-two-bytes",
  );
  const credentials = await auth.exchange({
    code: new URL(redirectUrl).searchParams.get("code"),
    codeVerifier: verifier,
    redirectUri,
    deviceId: crypto.randomUUID(),
  });
  expect((await auth.authenticate(credentials.accessToken)).userId).toBe(
    "existing-user",
  );
});

test("duplicate provider identities roll back the entire upgrade without deleting accounts", async () => {
  await database.exec(
    `INSERT INTO account (id, "accountId", "providerId", "userId", "accessToken", scope, "createdAt", "updatedAt") VALUES ('duplicate-account', 'provider-id', 'google', 'existing-user', 'other-token', 'openid', NOW(), NOW())`,
  );
  await expect(database.exec(upgrade)).rejects.toThrow();
  await database.exec("ROLLBACK");
  expect(
    (await database.query("SELECT count(*)::int AS count FROM account")).rows,
  ).toEqual([{ count: 2 }]);
  expect(
    (await database.query('SELECT connected FROM "extensionSession"')).rows,
  ).toEqual([{ connected: true }]);
  expect(
    (
      await database.query(
        "SELECT to_regclass('public.\"rateLimit\"') AS limiter",
      )
    ).rows,
  ).toEqual([{ limiter: null }]);
});

test("duplicate emails are left intact and block the unique constraint", async () => {
  await database.exec(
    `INSERT INTO "user" (id, name, email, "emailVerified", image) VALUES ('duplicate-user', 'Duplicate', 'existing@example.com', true, '')`,
  );
  await expect(database.exec(upgrade)).rejects.toThrow();
  await database.exec("ROLLBACK");
  expect(
    (await database.query('SELECT count(*)::int AS count FROM "user"')).rows,
  ).toEqual([{ count: 2 }]);
  expect(
    (
      await database.query(
        "SELECT count(*)::int AS count FROM information_schema.columns WHERE table_name = 'user' AND column_name = 'pro'",
      )
    ).rows,
  ).toEqual([{ count: 0 }]);
});
