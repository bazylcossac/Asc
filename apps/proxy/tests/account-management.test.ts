import { beforeEach, afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createDeviceAuth, issuePairingGrant, type SqlQuery } from "@asc/auth";
import { deleteAccount } from "@asc/auth/accounts";
import {
  createSessionManagement,
  parseSessionTarget,
} from "@asc/auth/management";
import { hashProof, randomProof } from "@asc/contracts";
import {
  authConfiguration,
  logAuthEvent,
} from "../../website/utils/auth-config";
import { deletionProblem } from "../../website/utils/account-deletion-check";
import { isAccountMutationAllowed } from "../../website/utils/account-authorization";

const extensionId = "a".repeat(32);
const redirectUri = `https://${extensionId}.chromiumapp.org/callback`;
const secret = "test-only-auth-secret-with-at-least-32-bytes";
let database: PGlite;
let query: SqlQuery;
let auth: ReturnType<typeof createDeviceAuth>;
let management: ReturnType<typeof createSessionManagement>;

beforeEach(async () => {
  database = new PGlite();
  const directory = new URL("../prisma/migrations/", import.meta.url);
  for (const migration of (await readdir(directory))
    .filter((name) => /^\d/.test(name))
    .sort())
    await database.exec(
      await readFile(new URL(`${migration}/migration.sql`, directory), "utf8"),
    );
  await database.exec(`INSERT INTO "user" (id, name, email) VALUES ('one', 'One', 'one@example.com'), ('two', 'Two', 'two@example.com');
    INSERT INTO "session" (id, "userId", token, "expiresAt", "userAgent") VALUES
      ('current', 'one', 'secret-current', NOW() + INTERVAL '1 day', 'Browser one'),
      ('other', 'one', 'secret-other', NOW() + INTERVAL '1 day', 'Browser two'),
      ('foreign', 'two', 'secret-foreign', NOW() + INTERVAL '1 day', 'Browser foreign')`);
  query = (sql, values) => database.query(sql, values);
  auth = createDeviceAuth(query, secret);
  management = createSessionManagement(query);
});
afterEach(async () => {
  await database?.close();
});

async function pairing(
  userId = "one",
  sourceSessionId = "current",
  deviceId = crypto.randomUUID(),
) {
  const codeVerifier = randomProof();
  const grant = await issuePairingGrant(
    query,
    userId,
    {
      state: randomProof(),
      codeChallenge: await hashProof(codeVerifier),
      redirectUri,
    },
    [extensionId],
    Date.now(),
    sourceSessionId,
  );
  return {
    code: new URL(grant.redirectUrl).searchParams.get("code")!,
    codeVerifier,
    redirectUri,
    deviceId,
    deviceLabel: "Chrome on Windows",
  };
}

describe("account session management", () => {
  test("pairing issuance cannot bind a grant to another user's source session", async () => {
    await expect(pairing("one", "foreign")).rejects.toThrow();
    await database.exec(
      "UPDATE \"session\" SET \"expiresAt\" = NOW() - INTERVAL '1 day' WHERE id = 'current'",
    );
    await expect(pairing()).rejects.toThrow();
  });
  test("lists only the owner's sessions and never exposes bearer tokens, generation or device IDs", async () => {
    await auth.exchange(await pairing());
    await auth.exchange(await pairing("two", "foreign"));
    const sessions = await management.list("one", "current");
    expect(sessions).toHaveLength(3);
    expect(
      sessions
        .filter((session) => session.current)
        .map((session) => session.id),
    ).toEqual(["current"]);
    expect(
      sessions.find((session) => session.kind === "extension")?.label,
    ).toBe("Chrome on Windows");
    const serialized = JSON.stringify(sessions);
    for (const sensitive of [
      "secret-",
      "token",
      "generation",
      "deviceId",
      "foreign",
      "two@example.com",
    ])
      expect(serialized).not.toContain(sensitive);
  });
  test("two installations can use the same account; revoking one leaves the other valid", async () => {
    const first = await auth.exchange(await pairing());
    const second = await auth.exchange(await pairing());
    expect(first.sessionId).not.toBe(second.sessionId);
    expect(
      await management.revoke("one", {
        kind: "extension",
        id: first.sessionId,
      }),
    ).toBe(true);
    await expect(auth.authenticate(first.accessToken)).rejects.toThrow();
    await expect(
      auth.refresh({ refreshToken: first.refreshToken }),
    ).rejects.toThrow();
    expect((await auth.authenticate(second.accessToken)).userId).toBe("one");
  });
  test("cannot revoke another user's website or extension session or inject identity fields", async () => {
    const foreign = await auth.exchange(await pairing("two", "foreign"));
    expect(
      await management.revoke("one", { kind: "website", id: "foreign" }),
    ).toBe(false);
    expect(
      await management.revoke("one", {
        kind: "extension",
        id: foreign.sessionId,
      }),
    ).toBe(false);
    expect(
      await management.revoke("one", {
        kind: "website",
        id: "other",
        userId: "two",
      }),
    ).toBe(false);
    expect((await auth.authenticate(foreign.accessToken)).userId).toBe("two");
  });
  test("revoking a website session invalidates its pending code without revoking already paired extensions", async () => {
    const active = await auth.exchange(await pairing());
    const pending = await pairing();
    await management.revoke("one", { kind: "website", id: "current" });
    await expect(auth.exchange(pending)).rejects.toThrow();
    expect((await auth.authenticate(active.accessToken)).userId).toBe("one");
    await expect(pairing()).rejects.toThrow();
  });
  test("bulk revocation preserves the current website and other accounts but clears devices and pending grants", async () => {
    const own = await auth.exchange(await pairing());
    const foreign = await auth.exchange(await pairing("two", "foreign"));
    const pending = await pairing();
    await management.revokeOthers("one", "current");
    expect(
      (await management.list("one", "current")).map((row) => row.id),
    ).toEqual(["current"]);
    await expect(auth.authenticate(own.accessToken)).rejects.toThrow();
    await expect(auth.exchange(pending)).rejects.toThrow();
    expect((await auth.authenticate(foreign.accessToken)).userId).toBe("two");
  });
  test("session targets have strict, bounded schemas", () => {
    for (const value of [
      null,
      [],
      { kind: "other", id: "one" },
      { kind: "website", id: "x".repeat(129) },
      { kind: "website", id: "' OR 1=1" },
    ])
      expect(parseSessionTarget(value)).toBeUndefined();
  });
});

describe("website auth configuration", () => {
  test("authentication logs discard provider tokens, cookies and database details", () => {
    const output = spyOn(console, "error").mockImplementation(() => {});
    try {
      logAuthEvent("error", "Bearer private-token", {
        password: "database-secret",
      });
      expect(output).toHaveBeenCalledWith("Asc authentication service error");
      expect(JSON.stringify(output.mock.calls)).not.toContain("private-token");
      expect(JSON.stringify(output.mock.calls)).not.toContain(
        "database-secret",
      );
    } finally {
      output.mockRestore();
    }
  });
  const production = {
    NODE_ENV: "production",
    BETTER_AUTH_URL: "https://asc.example",
    NEXT_PUBLIC_BASE_URL: "https://asc.example",
    BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-provider-secret",
  };
  test("uses secure cookies, authoritative DB sessions, encrypted OAuth tokens and explicit linking", () => {
    const configuration = authConfiguration(production);
    expect(configuration.advanced.defaultCookieAttributes).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    expect(configuration.session.cookieCache.enabled).toBe(false);
    expect(configuration.account.encryptOAuthTokens).toBe(true);
    expect(configuration.account.accountLinking.disableImplicitLinking).toBe(
      true,
    );
    expect(configuration.rateLimit.storage).toBe("database");
    expect(configuration.disabledPaths).toContain("/list-sessions");
  });
  test("fails closed on missing secrets, localhost production, mismatch or missing Google credentials", () => {
    for (const patch of [
      { BETTER_AUTH_SECRET: "short" },
      { BETTER_AUTH_URL: "http://localhost:3000" },
      { BETTER_AUTH_URL: "" },
      { NEXT_PUBLIC_BASE_URL: "https://evil.example" },
      { GOOGLE_CLIENT_ID: "" },
      { GOOGLE_CLIENT_SECRET: "" },
    ])
      expect(() => authConfiguration({ ...production, ...patch })).toThrow();
  });
  test("mutation Origin must be exact; CORS is not authorization", () => {
    for (const value of [
      undefined,
      "null",
      "https://evil.example",
      "https://asc.example.evil",
      "https://asc.example:444",
    ])
      expect(
        isAccountMutationAllowed(
          new Headers(value ? { origin: value } : {}),
          "https://asc.example",
        ),
      ).toBe(false);
    expect(
      isAccountMutationAllowed(
        new Headers({ origin: "https://asc.example" }),
        "https://asc.example",
      ),
    ).toBe(true);
  });
});

describe("account deletion", () => {
  const rows = async (sql: string) => (await database.query(sql)).rows;

  test("removes everything of the account, also with connected devices, and nothing of others", async () => {
    await database.exec(`
      INSERT INTO "User" (id, username, email, password, premium) VALUES
        ('one', 'One', 'one@example.com', 'old', false), ('two', 'Two', 'two@example.com', 'old', false);
      INSERT INTO "account" (id, "userId", "providerId", "accountId") VALUES ('a1', 'one', 'google', '1');
      INSERT INTO "accountSettings" ("userId", "values") VALUES ('one', '{"theme":"dark"}'), ('two', '{}');
      INSERT INTO "device" ("deviceId", "userId", "operatingSystem") VALUES (1, 'one', 'mac'), (2, 'two', 'mac');`);
    const deviceId = crypto.randomUUID();
    const mine = await auth.exchange(await pairing("one", "current", deviceId));
    // A used refresh token and an unused pairing code belong to the account too.
    await auth.refresh({ refreshToken: mine.refreshToken });
    await pairing();
    await auth.exchange(await pairing("two", "foreign"));
    expect(await rows('SELECT 1 FROM "extensionUsedRefreshToken"')).toHaveLength(1);

    expect(await deleteAccount(query, "one")).toBe(true);
    const owned = (await rows(
      `SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'userId'`,
    )) as { name: string }[];
    expect(owned.length).toBeGreaterThan(5);
    for (const { name } of owned)
      expect([name, await rows(`SELECT 1 FROM "${name}" WHERE "userId" = 'one'`)]).toEqual([name, []]);
    expect(await rows('SELECT 1 FROM "extensionUsedRefreshToken"')).toEqual([]);
    for (const name of ["user", "User"])
      expect(await rows(`SELECT id FROM "${name}"`)).toEqual([{ id: "two" }]);
    for (const name of ["session", "accountSettings", "device", "extensionSession"])
      expect([name, await rows(`SELECT 1 FROM "${name}" WHERE "userId" = 'two'`)]).toHaveProperty("1.length", 1);
    expect(await deleteAccount(query, "one")).toBe(false);
  });

  test("needs the typed email and a recent sign-in", () => {
    const now = Date.now();
    const recent = new Date(now - 60_000);
    expect(deletionProblem("One@example.com", recent, " one@EXAMPLE.com ", now)).toBeUndefined();
    for (const typed of [undefined, null, "", "two@example.com", ["one@example.com"]])
      expect(deletionProblem("one@example.com", recent, typed, now)).toBe("Type the email of this account.");
    for (const signedIn of [new Date(now - 11 * 60_000), "not a date"])
      expect(deletionProblem("one@example.com", signedIn, "one@example.com", now)).toContain("sign in again");
  });
});
