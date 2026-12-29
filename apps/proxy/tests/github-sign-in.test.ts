import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { authConfiguration } from "../../website/utils/auth-config";
import { signInError, signInMethods } from "../../website/utils/sign-in-methods";

const website = fileURLToPath(new URL("../../website/", import.meta.url));
const { betterAuth } = await import(Bun.resolveSync("better-auth", website));
const migrations = new URL("../prisma/migrations/", import.meta.url);
const origin = "http://localhost:3000";
const returnTo = "/connect?state=abc";
const login = `/login?returnTo=${encodeURIComponent(returnTo)}`;
const keys = { GITHUB_CLIENT_ID: "github-id", GITHUB_CLIENT_SECRET: "github-secret" };
const realFetch = globalThis.fetch;
let database: PGlite;
let auth: { handler: (request: Request) => Promise<Response> };

beforeEach(async () => {
  database = new PGlite();
  for (const name of (await readdir(migrations)).filter((name) => /^\d/.test(name)).sort())
    await database.exec(await readFile(new URL(`${name}/migration.sql`, migrations), "utf8"));
  const query = async (sql: string, values?: unknown[]) => {
    const { rows, affectedRows } = await database.query(sql, values as never);
    return { rows, rowCount: affectedRows ?? rows.length, command: sql.trim().split(" ", 1).join().toUpperCase() };
  };
  auth = betterAuth({
    ...authConfiguration({
      ...keys,
      BETTER_AUTH_SECRET: "test-only-secret-with-at-least-32-bytes",
      GOOGLE_CLIENT_ID: "google-id",
      GOOGLE_CLIENT_SECRET: "google-secret",
    }),
    database: { connect: async () => ({ query, release() {} }), end: async () => {} },
  });
  // GitHub hides the email in the profile by default and lists it separately.
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://github.com/login/oauth/access_token")
      return Response.json({ access_token: "github-token", token_type: "bearer", scope: "read:user,user:email" });
    if (url === "https://api.github.com/user")
      return Response.json({ id: 42, login: "octo", name: null, email: null, avatar_url: "https://a.example/42" });
    if (url === "https://api.github.com/user/emails")
      return Response.json([{ email: "octo@example.com", primary: true, verified: true }]);
    throw new Error(`Unexpected request to ${url}`);
  }) as typeof fetch;
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  await database.close();
});

const cookies = (response: Response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

async function start() {
  const response = await auth.handler(
    new Request(`${origin}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify({
        provider: "github",
        callbackURL: `/auth/complete?returnTo=${encodeURIComponent(returnTo)}`,
        errorCallbackURL: login,
      }),
    }),
  );
  expect(response.status).toBe(200);
  const url = new URL(((await response.json()) as { url: string }).url);
  return { url, state: url.searchParams.get("state")!, cookie: cookies(response) };
}
const finish = (query: Record<string, string>, cookie: string) =>
  auth.handler(
    new Request(`${origin}/api/auth/callback/github?${new URLSearchParams(query)}`, { headers: { cookie } }),
  );
const destination = (response: Response) => new URL(response.headers.get("location")!, origin);

test("GitHub creates an account from a private email and returns to the app's request", async () => {
  const { url, state, cookie } = await start();
  expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
  expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/callback/github`);
  expect(url.searchParams.get("scope")).toContain("user:email");

  const response = await finish({ code: "code", state }, cookie);
  expect(destination(response).pathname).toBe("/auth/complete");
  expect(destination(response).searchParams.get("returnTo")).toBe(returnTo);
  const session = await auth.handler(
    new Request(`${origin}/api/auth/get-session`, { headers: { cookie: cookies(response) } }),
  );
  expect(((await session.json()) as { user: object }).user).toMatchObject({ email: "octo@example.com", name: "octo", emailVerified: true });
  const { rows } = await database.query<{ accessToken: string }>(`SELECT * FROM "account"`);
  expect(rows).toMatchObject([{ providerId: "github", accountId: "42" }]);
  expect(rows[0]?.accessToken).not.toContain("github-token");
});

test("GitHub does not take over an account made with Google, and a retry keeps the app's request", async () => {
  await database.exec(`
    INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('u', 'Octo', 'octo@example.com', true);
    INSERT INTO "account" (id, "accountId", "providerId", "userId") VALUES ('a', 'g', 'google', 'u');
  `);
  const { state, cookie } = await start();
  const response = await finish({ code: "code", state }, cookie);
  const target = destination(response);
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("returnTo")).toBe(returnTo);
  expect(target.searchParams.get("error")).toBe("account_not_linked");
  expect(signInError("account_not_linked")).toContain("already exists");
  expect((await database.query(`SELECT id FROM "session"`)).rows).toEqual([]);
});

test("cancelling on GitHub returns to the sign-in page of the same request", async () => {
  const { state, cookie } = await start();
  const target = destination(await finish({ error: "access_denied", state }, cookie));
  expect(target.pathname + target.search).toBe(`${login}&error=access_denied`);
});

test("GitHub is offered only with both keys", () => {
  expect(signInMethods(keys as never)).toEqual(["google", "github"]);
  expect(signInMethods({ GITHUB_CLIENT_ID: "github-id" } as never)).toEqual(["google"]);
});
