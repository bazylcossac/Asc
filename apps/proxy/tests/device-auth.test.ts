import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import jwt from "jsonwebtoken";
import { Hono } from "hono";
import {
  AuthenticationError,
  createDeviceAuth,
  forgetExpired,
  issuePairingGrant,
  type SqlQuery,
} from "@asc/auth";
import { randomProof, hashProof, parseDeviceCredentials } from "@asc/contracts";
import {
  createAccountSettings,
  type AccountSettingsStore,
} from "@asc/auth/settings";
import { createDeviceRouter } from "../routes/device";
import { requireDevice } from "../lib/require-device";
import { authorizeExtension } from "../../website/utils/extension-authorization";
import { createAccountController } from "../../extension/src/background/account";
import { createMessageRouter } from "../../extension/src/background/router";
import { createTabPairing, type TabPairingAttempt } from "../../extension/src/background/tab-pairing";
import {
  createRpcClient,
  RPC,
  type DeviceCredentials,
  type DescribeResponse,
} from "@asc/contracts";

const unusedByPairing = {
  preferences: async () => { throw new Error("Not used by pairing"); },
  setPreferences: async () => { throw new Error("Not used by pairing"); },
  desktopStatus: async () => { throw new Error("Not used by pairing"); },
  settings: async () => ({}),
};

const extensionId = "a".repeat(32);
const redirectUri = `https://${extensionId}.chromiumapp.org/callback`;
const secret = "test-only-secret-with-at-least-32-bytes";
const migrationDirectory = new URL("../prisma/migrations/", import.meta.url);
const migrations = await Promise.all(
  (await readdir(migrationDirectory))
    .filter((name) => /^\d/.test(name))
    .sort()
    .map((name) =>
      readFile(new URL(`${name}/migration.sql`, migrationDirectory), "utf8"),
    ),
);
let database: PGlite;
let now: number;
let query: SqlQuery;
let auth: ReturnType<typeof createDeviceAuth>;
let settings: AccountSettingsStore;
beforeEach(async () => {
  database = new PGlite();
  for (const sql of migrations) await database.exec(sql);
  await database.exec(
    `INSERT INTO "user" (id, name, email) VALUES ('one', 'One', 'one@example.com'), ('two', 'Two', 'two@example.com')`,
  );
  now = Date.now();
  query = (sql, values) => database.query(sql, values);
  auth = createDeviceAuth(query, secret, () => now);
  settings = createAccountSettings(query);
});
afterEach(async () => {
  await database?.close();
});

async function grant(userId = "one", deviceId = crypto.randomUUID()) {
  const codeVerifier = randomProof();
  const state = randomProof();
  const { redirectUrl } = await issuePairingGrant(
    query,
    userId,
    { state, codeChallenge: await hashProof(codeVerifier), redirectUri },
    [extensionId],
    now,
  );
  const redirect = new URL(redirectUrl);
  expect(redirect.searchParams.get("state")).toBe(state);
  return {
    code: redirect.searchParams.get("code")!,
    codeVerifier,
    redirectUri,
    deviceId,
  };
}

describe("database-backed pairing and session lifecycle", () => {
  test("the app deletes only its own account, with every device and setting", async () => {
    const [mine, laptop] = [await auth.exchange(await grant()), await auth.exchange(await grant())];
    const other = await auth.exchange(await grant("two"));
    await settings.save("one", { theme: "dark" });
    const router = createDeviceRouter(() => auth, settings);
    const remove = async (token?: string) =>
      (await router.request("/deleteAccount", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: JSON.stringify({ userId: "two" }),
      })).status;
    const users = async () =>
      (await query('SELECT id FROM "user" ORDER BY id', [])).rows.map(({ id }) => id);

    expect(await remove()).toBe(401);
    expect(await remove("x".repeat(30))).toBe(401);
    expect(await users()).toEqual(["one", "two"]);
    expect(await remove(mine.accessToken)).toBe(200);
    expect(await users()).toEqual(["two"]);
    for (const table of ["extensionSession", "accountSettings", "extensionPairingGrant"])
      expect((await query(`SELECT 1 FROM "${table}" WHERE "userId" = 'one'`, [])).rows).toEqual([]);
    await expect(auth.authenticate(laptop.accessToken)).rejects.toBeInstanceOf(AuthenticationError);
    expect((await auth.authenticate(other.accessToken)).userId).toBe("two");
    expect(await remove(mine.accessToken)).toBe(401);
  });

  test("ordinary-tab consent survives a worker restart and exchanges through trusted external RPC", async () => {
    const origin = "https://asc.example";
    const app = new Hono().route("/user", createDeviceRouter(() => auth, settings));
    let credentials: DeviceCredentials | undefined;
    let attempt: TabPairingAttempt | undefined;
    let authorizationUrl = "";
    const account = createAccountController({
      webOrigin: origin, apiOrigin: "https://api.asc.example", redirectUri,
      authorize: async () => { throw new Error("Native popup must not be used"); },
      readRefresh: async () => credentials, readAccess: async () => credentials,
      writeCredentials: async (value) => { credentials = value; },
      clearCredentials: async () => { credentials = undefined; },
      getDeviceId: async () => crypto.randomUUID(),
      request: async (url, init) => app.request(new URL(url).pathname, init),
    });
    const tabDependencies = {
      webOrigin: origin, redirectUri,
      read: async () => attempt,
      write: async (value: TabPairingAttempt) => { attempt = value; },
      clear: async () => { attempt = undefined; },
      createTab: async () => 45,
      navigateTab: async (_id: number, url: string) => { authorizationUrl = url; },
      closeTab: async () => {}, complete: account.completePairing, busy: account.isPairing,
    };
    const firstWorker = createTabPairing(tabDependencies);
    expect(await firstWorker.start()).toEqual({ opened: true });
    expect(credentials).toBeUndefined();
    expect(authorizationUrl).not.toContain(attempt!.verifier);
    const restarted = createTabPairing(tabDependencies);
    const router = createMessageRouter({ extensionId, webOrigin: origin, version: "1" }, {
      ready: Promise.resolve(), openConnection: async () => {}, ...unusedByPairing,
      startPairing: account.startPairing, startTabPairing: restarted.start,
      completePairing: restarted.complete, connectionStatus: account.status,
      disconnect: account.disconnect, capture: async () => "unused",
      describe: async () => ({ message: { content: "unused" } }),
      maintenance: async () => ({ maintenanceMode: false }),
    });
    const result = await authorizeExtension(Object.fromEntries(new URL(authorizationUrl).searchParams), new Headers({ origin }), {
      origin, extensionIds: extensionId, getUser: async () => ({ id: "one" }),
      issue: (userId, input, allowedIds) => issuePairingGrant(query, userId, input, allowedIds, now),
    });
    if (!result.ok) throw new Error("Consent failed");
    const callback = { protocolVersion: 1, requestId: crypto.randomUUID(), type: RPC.COMPLETE_PAIRING, payload: { redirectUrl: result.redirectUrl } };
    const sender = { url: authorizationUrl, origin, tab: { id: 45, url: authorizationUrl }, frameId: 0 };
    expect(await router.external(callback, { ...sender, tab: { ...sender.tab, id: 46 } })).toMatchObject({ ok: false, error: "CALLBACK_REJECTED" });
    expect(credentials).toBeUndefined();
    const response = await router.external(callback, sender);
    expect(response).toMatchObject({ ok: true, result: { connected: true } });
    expect(JSON.stringify(response)).not.toContain(credentials!.accessToken);
    expect(JSON.stringify(response)).not.toContain(credentials!.refreshToken);
    expect((await auth.authenticate(credentials!.accessToken)).userId).toBe("one");
    expect(await router.external(callback, sender)).toMatchObject({ ok: false, error: "CALLBACK_REJECTED" });
  });
  test("Ungoogled Chromium grants bind PKCE to the exact callback and reject replay", async () => {
    const codeVerifier = randomProof();
    const callback = `https://${extensionId}.ch40m1umapp.qjz9zk/callback`;
    const { redirectUrl } = await issuePairingGrant(query, "one", {
      state: randomProof(), codeChallenge: await hashProof(codeVerifier), redirectUri: callback,
    }, [extensionId], now);
    const input = { code: new URL(redirectUrl).searchParams.get("code")!, codeVerifier, redirectUri: callback, deviceId: crypto.randomUUID() };
    expect(new URL(redirectUrl).origin + new URL(redirectUrl).pathname).toBe(callback);
    await expect(auth.exchange({ ...input, redirectUri })).rejects.toBeInstanceOf(AuthenticationError);
    await expect(auth.exchange({ ...input, codeVerifier: randomProof() })).rejects.toBeInstanceOf(AuthenticationError);
    const credentials = await auth.exchange(input);
    expect((await auth.authenticate(credentials.accessToken)).userId).toBe("one");
    await expect(auth.exchange(input)).rejects.toBeInstanceOf(AuthenticationError);
  });
  test("refresh near the absolute deadline returns valid credentials without extending access past the session", async () => {
    const first = await auth.exchange(await grant());
    now = first.refreshExpiresAt - 5 * 60_000;
    const refreshed = await auth.refresh({ refreshToken: first.refreshToken });
    expect(refreshed.accessExpiresAt).toBe(first.refreshExpiresAt);
    expect(parseDeviceCredentials(refreshed)).toEqual(refreshed);
    expect((await auth.authenticate(refreshed.accessToken)).userId).toBe("one");
    now = first.refreshExpiresAt + 1;
    await expect(auth.authenticate(refreshed.accessToken)).rejects.toThrow();
  });
  test("a delayed revoke from an old generation does not disconnect a re-paired session", async () => {
    const input = await grant();
    const first = await auth.exchange(input);
    let renewed: DeviceCredentials | undefined;
    let intercepted = false;
    const delayed = createDeviceAuth(
      async (sql, values) => {
        if (
          !intercepted &&
          sql.startsWith(
            'UPDATE "extensionSession" SET connected = false, "revokedAt" =',
          )
        ) {
          intercepted = true;
          renewed = await auth.exchange(await grant("one", input.deviceId));
        }
        return query(sql, values);
      },
      secret,
      () => now,
    );
    await delayed.revoke(first.accessToken);
    expect(intercepted).toBe(true);
    expect((await auth.authenticate(renewed!.accessToken)).userId).toBe("one");
  });
  test("refresh replay from a previous pairing generation cannot revoke the new connection", async () => {
    const input = await grant();
    const first = await auth.exchange(input);
    await auth.refresh({ refreshToken: first.refreshToken });
    const renewed = await auth.exchange(await grant("one", input.deviceId));
    await expect(
      auth.refresh({ refreshToken: first.refreshToken }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    expect((await auth.authenticate(renewed.accessToken)).userId).toBe("one");
  });
  test("web consent, private extension RPC, SQL exchange and authenticated inference work together", async () => {
    const app = new Hono();
    app.route(
      "/user",
      createDeviceRouter(() => auth, settings),
    );
    app.use(
      "/openrouter/*",
      requireDevice(() => auth),
    );
    const inference = mock(() => ({
      message: { content: "Integrated answer" },
    }));
    app.post("/openrouter/describe", (c) => c.json(inference()));
    let stored: DeviceCredentials | undefined;
    const account = createAccountController({
      webOrigin: "https://asc.example",
      apiOrigin: "https://api.asc.example",
      redirectUri,
      readRefresh: async () => stored,
      readAccess: async () => stored,
      writeCredentials: async (credentials) => {
        stored = credentials;
      },
      clearCredentials: async () => {
        stored = undefined;
      },
      getDeviceId: async () => crypto.randomUUID(),
      authorize: async (url) => {
        const input = Object.fromEntries(new URL(url).searchParams);
        const result = await authorizeExtension(
          input,
          new Headers({ origin: "https://asc.example" }),
          {
            origin: "https://asc.example",
            extensionIds: extensionId,
            getUser: async () => ({ id: "one" }),
            issue: (userId, request, allowedIds) =>
              issuePairingGrant(query, userId, request, allowedIds, now),
          },
        );
        if (!result.ok) throw new Error("Consent rejected");
        return result.redirectUrl;
      },
      request: async (url, init) => app.request(new URL(url).pathname, init),
    });
    const router = createMessageRouter(
      { extensionId, webOrigin: "https://asc.example", version: "1" },
      {
        ready: Promise.resolve(), ...unusedByPairing,
        openConnection: async () => {},
        startPairing: account.startPairing,
        connectionStatus: account.status,
        disconnect: account.disconnect,
        capture: async () => "unused",
        describe: async (body) =>
          (
            await account.authenticatedRequest("/openrouter/describe", body)
          ).json() as Promise<DescribeResponse>,
        maintenance: async () => ({ maintenanceMode: false }),
      },
    );
    const privateRpc = createRpcClient((request, reply) => {
      void router
        .internal(request, {
          id: extensionId,
          url: `chrome-extension://${extensionId}/connect.html`,
          tab: { id: 1 },
          frameId: 0,
        })
        .then(reply);
    });
    const result = await privateRpc(RPC.START_PAIRING);
    expect(result).toEqual({
      connected: true,
      accountLabel: "one@example.com",
    });
    expect(JSON.stringify(result)).not.toContain(stored!.refreshToken);
    const contentRpc = createRpcClient((request, reply) => {
      void router
        .internal(request, {
          id: extensionId,
          url: `chrome-extension://${extensionId}/overlay.html`,
          tab: { id: 2, windowId: 1 },
          frameId: 1,
          documentId: "document",
        })
        .then(reply);
    });
    expect(
      await contentRpc(RPC.DESCRIBE, { query: "Question", imageUrls: [] }),
    ).toEqual({ message: { content: "Integrated answer" } });
    const token = stored!.accessToken;
    await privateRpc(RPC.DISCONNECT);
    expect(stored).toBeUndefined();
    await expect(auth.authenticate(token)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    await expect(
      contentRpc(RPC.DESCRIBE, { query: "Question", imageUrls: [] }),
    ).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect(inference).toHaveBeenCalledTimes(1);
  });
  test("stores only the code hash and binds the authenticated user, challenge and redirect", async () => {
    const input = await grant();
    const rows = await query('SELECT * FROM "extensionPairingGrant"', []);
    expect(rows.rows[0]).toMatchObject({
      codeHash: await hashProof(input.code),
      userId: "one",
      codeChallenge: await hashProof(input.codeVerifier),
      redirectUri,
    });
    expect(JSON.stringify(rows.rows)).not.toContain(input.code);
    expect(JSON.stringify(rows.rows)).not.toContain(input.codeVerifier);
    const credentials = await auth.exchange(input);
    expect(await auth.authenticate(credentials.accessToken)).toMatchObject({
      id: credentials.sessionId,
      userId: "one",
      accountLabel: "one@example.com",
    });
    expect(
      (await query('SELECT "refreshToken" FROM "extensionSession"', [])).rows[0]
        ?.refreshToken,
    ).toBe(await hashProof(credentials.refreshToken));
  });
  test("rejects unknown extensions, arbitrary identity fields and unsupported redirect URIs", async () => {
    const base = {
      state: randomProof(),
      codeChallenge: randomProof(),
      redirectUri,
    };
    for (const input of [
      { ...base, userId: "two" },
      {
        ...base,
        redirectUri: `https://${"b".repeat(32)}.chromiumapp.org/callback`,
      },
      { ...base, redirectUri: redirectUri + "?next=evil" },
      { ...base, redirectUri: "https://evil.example/callback" },
    ]) {
      await expect(
        issuePairingGrant(query, "one", input, [extensionId], now),
      ).rejects.toBeInstanceOf(AuthenticationError);
    }
    expect(
      (
        await query(
          'SELECT count(*)::int AS count FROM "extensionPairingGrant"',
          [],
        )
      ).rows[0]?.count,
    ).toBe(0);
  });
  test("Asc Desktop signs in through a loopback port bound to its own code", async () => {
    const origin = "https://asc.example";
    const codeVerifier = randomProof();
    const input = {
      state: randomProof(),
      codeChallenge: await hashProof(codeVerifier),
      redirectUri: "http://127.0.0.1:49152/callback",
    };
    const approve = (user: { id: string } | null) =>
      authorizeExtension(input, new Headers({ origin }), {
        origin,
        extensionIds: "",
        getUser: async () => user,
        issue: (userId, request, allowedIds) => issuePairingGrant(query, userId, request, allowedIds, now),
      });
    expect(await approve(null)).toMatchObject({ ok: false });
    const approved = await approve({ id: "one" });
    if (!approved.ok) throw new Error(approved.error);
    const redirect = new URL(approved.redirectUrl);
    expect(redirect.origin + redirect.pathname).toBe(input.redirectUri);
    expect(redirect.searchParams.get("state")).toBe(input.state);
    const request = {
      code: redirect.searchParams.get("code")!,
      codeVerifier,
      redirectUri: input.redirectUri,
      deviceId: crypto.randomUUID(),
      deviceLabel: "Asc Desktop on macOS",
    };
    await expect(auth.exchange({ ...request, redirectUri: "http://127.0.0.1:49153/callback" })).rejects.toBeInstanceOf(AuthenticationError);
    const credentials = await auth.exchange(request);
    expect(await auth.authenticate(credentials.accessToken)).toMatchObject({ userId: "one", accountLabel: "one@example.com" });
    await expect(auth.exchange(request)).rejects.toBeInstanceOf(AuthenticationError);
  });
  test("wrong verifier or redirect never consumes the code; a successful code cannot be reused", async () => {
    const input = await grant();
    await expect(
      auth.exchange({ ...input, codeVerifier: randomProof() }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    await expect(
      auth.exchange({
        ...input,
        redirectUri: `https://${"b".repeat(32)}.chromiumapp.org/callback`,
      }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    await auth.exchange(input);
    await expect(auth.exchange(input)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    expect(
      (await query('SELECT count(*)::int AS count FROM "extensionSession"', []))
        .rows[0]?.count,
    ).toBe(1);
  });
  test("exactly one competing exchange succeeds and expired grants fail", async () => {
    const input = await grant();
    const results = await Promise.allSettled([
      auth.exchange(input),
      auth.exchange(input),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const expired = await grant();
    now += 120_001;
    await expect(auth.exchange(expired)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
  });
  test("pending grant limit rejects repeated issuance", async () => {
    for (let attempt = 0; attempt < 5; attempt++) await grant();
    await expect(grant()).rejects.toThrow("Too many pending connections");
  });
  test("re-pairing invalidates old access while accounts remain isolated", async () => {
    const input = await grant();
    const old = await auth.exchange(input);
    const other = await auth.exchange(await grant("two", input.deviceId));
    const renewed = await auth.exchange(await grant("one", input.deviceId));
    expect(renewed.sessionId).toBe(old.sessionId);
    await expect(auth.authenticate(old.accessToken)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    expect((await auth.authenticate(renewed.accessToken)).userId).toBe("one");
    expect((await auth.authenticate(other.accessToken)).userId).toBe("two");
  });
  test("rejects altered JWT claims, wrong signatures and expired access tokens", async () => {
    const credentials = await auth.exchange(await grant());
    const original = jwt.decode(credentials.accessToken) as jwt.JwtPayload;
    const sign = (payload: jwt.JwtPayload, signingSecret = secret) =>
      jwt.sign(payload, signingSecret, { algorithm: "HS256" });
    for (const token of [
      sign({ ...original, sub: "two" }),
      sign({ ...original, aud: "website" }),
      sign({ ...original, iss: "other" }),
      sign(original, "different-secret"),
      sign({ ...original, generation: crypto.randomUUID() }),
    ]) {
      await expect(auth.authenticate(token)).rejects.toBeInstanceOf(
        AuthenticationError,
      );
    }
    now += 600_001;
    await expect(
      auth.authenticate(credentials.accessToken),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });
  test("refresh rotates once and reuse revokes only the affected session family", async () => {
    const first = await auth.exchange(await grant());
    const other = await auth.exchange(await grant("two"));
    const rotated = await auth.refresh({ refreshToken: first.refreshToken });
    expect(rotated.refreshToken).not.toBe(first.refreshToken);
    expect(rotated.sessionId).toBe(first.sessionId);
    await auth.authenticate(rotated.accessToken);
    await expect(
      auth.refresh({ refreshToken: first.refreshToken }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    await expect(auth.authenticate(rotated.accessToken)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    await expect(
      auth.refresh({ refreshToken: rotated.refreshToken }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    expect((await auth.authenticate(other.accessToken)).userId).toBe("two");
  });
  test("revocation blocks access and refresh; a session cannot outlive its deadline", async () => {
    const first = await auth.exchange(await grant());
    await auth.revoke(first.accessToken);
    await expect(auth.authenticate(first.accessToken)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    await expect(
      auth.refresh({ refreshToken: first.refreshToken }),
    ).rejects.toBeInstanceOf(AuthenticationError);
    const second = await auth.exchange(await grant());
    now += 31 * 86_400_000;
    await expect(
      auth.refresh({ refreshToken: second.refreshToken }),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });
  test("HTTP endpoints remove legacy setup, require credentials and redact errors", async () => {
    const router = createDeviceRouter(() => auth, settings);
    for (const path of [
      "/generateSetupToken",
      "/markDeviceAsConnected",
      "/isDeviceConnected",
    ]) {
      expect(
        (
          await router.request(path, {
            method: "POST",
            body: JSON.stringify({ userId: "one" }),
          })
        ).status,
      ).toBe(410);
    }
    expect((await router.request("/session")).status).toBe(401);
    expect(
      (
        await router.request("/setupConnection", {
          method: "POST",
          body: "not json",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await router.request("/setupConnection", {
          method: "POST",
          body: "x".repeat(4097),
        })
      ).status,
    ).toBe(413);
    const input = await grant();
    const paired = await router.request("/setupConnection", {
      method: "POST",
      body: JSON.stringify(input),
    });
    expect(paired.headers.get("cache-control")).toBe("no-store");
    const credentials = (await paired.json()) as { accessToken: string };
    const status = await router.request("/session", {
      headers: { Authorization: `Bearer ${credentials.accessToken}` },
    });
    expect(await status.json()).toEqual({
      connected: true,
      accountLabel: "one@example.com",
    });
    const broken = createDeviceRouter(() => {
      throw new Error("database secret");
    }, settings);
    const unavailable = await broken.request("/refresh", {
      method: "POST",
      body: "{}",
    });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("database secret");
  });
  test("settings follow the account, and devices can change different ones", async () => {
    const router = createDeviceRouter(() => auth, settings);
    const device = async (userId: string) => {
      const { accessToken } = await auth.exchange(await grant(userId));
      return async (change?: unknown) => {
        const response = await router.request("/settings", {
          method: change === undefined ? "GET" : "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          ...(change === undefined
            ? {}
            : { body: JSON.stringify({ settings: change }) }),
        });
        return response.ok ? ((await response.json()) as { settings: unknown }).settings : response.status;
      };
    };
    const [desktop, laptop, stranger] = [
      await device("one"),
      await device("one"),
      await device("two"),
    ];
    const model = { model: "gpt-6.1-sol", effort: "high" };
    expect(await desktop()).toEqual({});
    await desktop({ "model:codex": model, theme: "meadow" });
    // Only the theme changes, so the model from the other computer stays.
    expect(await laptop({ theme: "light" })).toEqual({
      "model:codex": model,
      theme: "light",
    });
    expect(await desktop({ "model:codex": null })).toEqual({
      "model:codex": null,
      theme: "light",
    });
    const places = { automatic: false, spots: [{ screen: 1, x: 0.3333, y: 1 }] };
    await laptop({ places, nextCapture: "window" });
    expect(await desktop()).toEqual({ "model:codex": null, theme: "light", places, nextCapture: "window" });
    expect(await stranger()).toEqual({});
    for (const wrong of [
      { shortcut: "Cmd+9" },
      { "model:codex": { model: "" } },
      { favorites: Array(51).fill("codex:x") },
      { nextCapture: "close" },
      { places: { automatic: false, spots: [] } },
      { places: { automatic: false, spots: Array(6).fill({ screen: 0, x: 0, y: 0 }) } },
      { places: { automatic: true, spots: [{ screen: 0, x: 2, y: 0 }] } },
      [],
    ])
      expect(await desktop(wrong)).toBe(400);
    expect(
      await desktop({ favorites: Array(50).fill("codex:" + "x".repeat(134)) }),
    ).toHaveProperty("favorites");
    expect((await router.request("/settings")).status).toBe(401);
  });
  test("model middleware rejects anonymous, revoked and forged access before inference", async () => {
    const inference = mock(() => "answer");
    const app = new Hono();
    app.onError((_error, c) => c.json({ error: "Unauthorized" }, 401));
    app.use(
      "/*",
      requireDevice(() => auth),
    );
    app.post("/describe", (c) => c.text(inference()));
    expect((await app.request("/describe", { method: "POST" })).status).toBe(
      401,
    );
    expect(
      (
        await app.request("/describe", {
          method: "POST",
          headers: { Authorization: "Bearer forged-token-long-enough" },
        })
      ).status,
    ).toBe(401);
    expect(inference).not.toHaveBeenCalled();
    const credentials = await auth.exchange(await grant());
    const init = {
      method: "POST",
      headers: { Authorization: `Bearer ${credentials.accessToken}` },
    };
    expect((await app.request("/describe", init)).status).toBe(200);
    await auth.revoke(credentials.accessToken);
    expect((await app.request("/describe", init)).status).toBe(401);
    expect(inference).toHaveBeenCalledTimes(1);
  });

  test("each account has a share of what costs money", async () => {
    const app = new Hono();
    app.use("/*", requireDevice(() => auth, { perMinute: 2, perDay: 100 }));
    app.post("/describe", (c) => c.text("answer"));
    const ask = async (token: string) => {
      const response = await app.request("/describe", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      return [response.status, response.headers.has("Retry-After")];
    };
    const { accessToken } = await auth.exchange(await grant());
    // Another device of the same account shares the limit.
    const { accessToken: second } = await auth.exchange(await grant());
    expect(await ask(accessToken)).toEqual([200, false]);
    expect(await ask(second)).toEqual([200, false]);
    expect(await ask(accessToken)).toEqual([429, true]);
    const other = await auth.exchange(await grant("two"));
    expect(await ask(other.accessToken)).toEqual([200, false]);
  });

  test("a new connection forgets old records and keeps the protection of live sessions", async () => {
    const count = async (table: string) =>
      (await query(`SELECT count(*)::int AS count FROM "${table}"`, [])).rows[0]!.count;
    const day = 24 * 60 * 60_000;
    const first = await auth.exchange(await grant());
    const renewed = await auth.refresh({ refreshToken: first.refreshToken });
    const gone = await auth.exchange(await grant("two"));
    await auth.refresh({ refreshToken: gone.refreshToken });
    await query(`UPDATE "extensionSession" SET connected = false WHERE "userId" = 'two'`, []);
    await query(
      `INSERT INTO "session" (id, "expiresAt", "userId", token) VALUES ('old', $1, 'one', 'a'), ('new', $2, 'one', 'b')`,
      [new Date(now - 2 * day), new Date(now + day)],
    );
    await query(
      `INSERT INTO "verification" (id, identifier, value, "expiresAt") VALUES ('old', 'x', 'x', $1), ('new', 'y', 'y', $2)`,
      [new Date(now - 2 * day), new Date(now + day)],
    );
    await query(
      `INSERT INTO "rateLimit" (id, key, count, "lastRequest") VALUES ('old', 'x', 1, $1), ('new', 'y', 1, $2)`,
      [now - 2 * day, now],
    );
    expect(await count("extensionUsedRefreshToken")).toBe(2);
    await forgetExpired(query, now);
    for (const table of ["session", "verification", "rateLimit", "extensionUsedRefreshToken"])
      expect([table, await count(table)]).toEqual([table, 1]);
    // Someone who stole the first token still ends the session.
    await expect(auth.refresh({ refreshToken: first.refreshToken })).rejects.toBeInstanceOf(AuthenticationError);
    await expect(auth.authenticate(renewed.accessToken)).rejects.toBeInstanceOf(AuthenticationError);

    now += 2 * day;
    await auth.exchange(await grant());
    expect(await count("extensionPairingGrant")).toBe(1);
  });

  test("an error in the cleaning does not stop a connection", async () => {
    const broken: SqlQuery = (sql, values) =>
      sql.includes('DELETE FROM "rateLimit"') ? Promise.reject(new Error("locked")) : query(sql, values);
    const credentials = await createDeviceAuth(broken, secret, () => now).exchange(await grant());
    expect((await auth.authenticate(credentials.accessToken)).userId).toBe("one");
  });
});
